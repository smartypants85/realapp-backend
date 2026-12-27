import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "crypto";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "util";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

const db = new DatabaseSync(process.env.DB_PATH || "careconnect.db");
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password TEXT NOT NULL,
    language TEXT NOT NULL,
    healthData TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS sessions (
    tokenHash TEXT PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expiresAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS appointments_user ON appointments(userId);
  CREATE TABLE IF NOT EXISTS feedback (
    appointmentId TEXT PRIMARY KEY REFERENCES appointments(id) ON DELETE CASCADE,
    outcome TEXT NOT NULL,
    infoCorrect TEXT,
    wrongInfo TEXT NOT NULL,
    comment TEXT NOT NULL,
    submittedAt TEXT NOT NULL
  );
`);

export interface User { id: string; username: string; language: string; healthData: string }
export interface Appointment { id: string; provider: string; date: string; time: string; createdAt: string; feedback: Feedback | null }
export interface FeedbackInput {
  outcome: string;
  /** Whether the clinic's website was right. Null when the patient didn't go. */
  infoCorrect: string | null;
  wrongInfo: string[];
  comment: string;
}
export interface Feedback extends FeedbackInput { submittedAt: string }

const PUBLIC_USER = "id, username, language, healthData";
const SELECT_APPT = `SELECT id, provider, date, time, createdAt, outcome, infoCorrect, wrongInfo, comment, submittedAt
  FROM appointments LEFT JOIN feedback ON appointmentId = id`;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}

const isUsernameTaken = (err: unknown) => String((err as Error)?.message).includes("UNIQUE constraint failed: users.username");

/** Returns undefined when the username is taken. */
export async function createUser(username: string, password: string, language: string): Promise<User | undefined> {
  const user = { id: randomUUID(), username, language, healthData: "" };
  const hash = await hashPassword(password);
  try {
    db.prepare("INSERT INTO users (id, username, password, language) VALUES (?, ?, ?, ?)").run(user.id, username, hash, language);
  } catch (err) {
    if (isUsernameTaken(err)) return undefined;
    throw err;
  }
  return user;
}

export async function checkLogin(username: string, password: string): Promise<User | undefined> {
  const row = db.prepare(`SELECT ${PUBLIC_USER}, password FROM users WHERE username = ?`).get(username) as
    | (User & { password: string })
    | undefined;
  // Hash even for unknown users so response time doesn't reveal which names exist.
  const [salt, expected] = (row?.password ?? `${"0".repeat(32)}:${"0".repeat(128)}`).split(":");
  const actual = await scryptAsync(password, Buffer.from(salt, "hex"), 64);
  if (!timingSafeEqual(actual, Buffer.from(expected, "hex")) || !row) return undefined;
  const { password: _, ...user } = row;
  return user;
}

export function createSession(userId: string): string {
  const token = randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM sessions WHERE expiresAt < ?").run(Date.now());
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(hashToken(token), userId, Date.now() + SESSION_MS);
  return token;
}

export function userForToken(token: string): User | undefined {
  return db
    .prepare(`SELECT ${PUBLIC_USER} FROM users WHERE id = (SELECT userId FROM sessions WHERE tokenHash = ? AND expiresAt > ?)`)
    .get(hashToken(token), Date.now()) as User | undefined;
}

export const deleteSession = (token: string) => {
  db.prepare("DELETE FROM sessions WHERE tokenHash = ?").run(hashToken(token));
};

/** Returns false when the new username is taken. A new password signs out every other device. */
export async function updateUser(user: User, password: string | undefined, currentToken: string): Promise<boolean> {
  const hash = password ? await hashPassword(password) : null;
  try {
    db.prepare("UPDATE users SET username = ?, language = ?, healthData = ?, password = COALESCE(?, password) WHERE id = ?")
      .run(user.username, user.language, user.healthData, hash, user.id);
  } catch (err) {
    if (isUsernameTaken(err)) return false;
    throw err;
  }
  if (hash) db.prepare("DELETE FROM sessions WHERE userId = ? AND tokenHash <> ?").run(user.id, hashToken(currentToken));
  return true;
}

export const deleteUser = (id: string) => {
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
};

function toAppointment(row: any): Appointment {
  const { id, provider, date, time, createdAt, outcome, infoCorrect, wrongInfo, comment, submittedAt } = row;
  const feedback = submittedAt ? { outcome, infoCorrect, wrongInfo: JSON.parse(wrongInfo), comment, submittedAt } : null;
  return { id, provider, date, time, createdAt, feedback };
}

export const listAppointments = (userId: string): Appointment[] =>
  db.prepare(`${SELECT_APPT} WHERE userId = ? ORDER BY date, createdAt`).all(userId).map(toAppointment);

export function getAppointment(userId: string, id: string): Appointment | undefined {
  const row = db.prepare(`${SELECT_APPT} WHERE id = ? AND userId = ?`).get(id, userId);
  return row && toAppointment(row);
}

export function createAppointment(userId: string, a: Pick<Appointment, "provider" | "date" | "time">): Appointment {
  const appt = { id: randomUUID(), ...a, createdAt: new Date().toISOString(), feedback: null };
  db.prepare("INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?)").run(appt.id, userId, appt.provider, appt.date, appt.time, appt.createdAt);
  return appt;
}

export function updateAppointment(userId: string, id: string, a: Pick<Appointment, "provider" | "date" | "time">): Appointment | undefined {
  db.prepare("UPDATE appointments SET provider = ?, date = ?, time = ? WHERE id = ? AND userId = ?").run(a.provider, a.date, a.time, id, userId);
  return getAppointment(userId, id);
}

export const deleteAppointment = (userId: string, id: string): boolean =>
  Number(db.prepare("DELETE FROM appointments WHERE id = ? AND userId = ?").run(id, userId).changes) > 0;

/** Each appointment has one feedback entry; sending it again replaces the first. */
export function saveFeedback(userId: string, appointmentId: string, f: FeedbackInput): Appointment | undefined {
  if (!getAppointment(userId, appointmentId)) return undefined;
  db.prepare("INSERT OR REPLACE INTO feedback VALUES (?, ?, ?, ?, ?, ?)")
    .run(appointmentId, f.outcome, f.infoCorrect, JSON.stringify(f.wrongInfo), f.comment, new Date().toISOString());
  return getAppointment(userId, appointmentId);
}
