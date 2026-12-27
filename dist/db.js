"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteAppointment = exports.listAppointments = exports.deleteUser = exports.deleteSession = void 0;
exports.createUser = createUser;
exports.checkLogin = checkLogin;
exports.createSession = createSession;
exports.userForToken = userForToken;
exports.updateUser = updateUser;
exports.getAppointment = getAppointment;
exports.createAppointment = createAppointment;
exports.updateAppointment = updateAppointment;
exports.saveFeedback = saveFeedback;
const crypto_1 = require("crypto");
const node_sqlite_1 = require("node:sqlite");
const util_1 = require("util");
const scryptAsync = (0, util_1.promisify)(crypto_1.scrypt);
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const db = new node_sqlite_1.DatabaseSync(process.env.DB_PATH || "careconnect.db");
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
const PUBLIC_USER = "id, username, language, healthData";
const SELECT_APPT = `SELECT id, provider, date, time, createdAt, outcome, infoCorrect, wrongInfo, comment, submittedAt
  FROM appointments LEFT JOIN feedback ON appointmentId = id`;
const hashToken = (token) => (0, crypto_1.createHash)("sha256").update(token).digest("hex");
async function hashPassword(password) {
    const salt = (0, crypto_1.randomBytes)(16);
    return `${salt.toString("hex")}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}
const isUsernameTaken = (err) => String(err?.message).includes("UNIQUE constraint failed: users.username");
/** Returns undefined when the username is taken. */
async function createUser(username, password, language) {
    const user = { id: (0, crypto_1.randomUUID)(), username, language, healthData: "" };
    const hash = await hashPassword(password);
    try {
        db.prepare("INSERT INTO users (id, username, password, language) VALUES (?, ?, ?, ?)").run(user.id, username, hash, language);
    }
    catch (err) {
        if (isUsernameTaken(err))
            return undefined;
        throw err;
    }
    return user;
}
async function checkLogin(username, password) {
    const row = db.prepare(`SELECT ${PUBLIC_USER}, password FROM users WHERE username = ?`).get(username);
    // Hash even for unknown users so response time doesn't reveal which names exist.
    const [salt, expected] = (row?.password ?? `${"0".repeat(32)}:${"0".repeat(128)}`).split(":");
    const actual = await scryptAsync(password, Buffer.from(salt, "hex"), 64);
    if (!(0, crypto_1.timingSafeEqual)(actual, Buffer.from(expected, "hex")) || !row)
        return undefined;
    const { password: _, ...user } = row;
    return user;
}
function createSession(userId) {
    const token = (0, crypto_1.randomBytes)(32).toString("base64url");
    db.prepare("DELETE FROM sessions WHERE expiresAt < ?").run(Date.now());
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(hashToken(token), userId, Date.now() + SESSION_MS);
    return token;
}
function userForToken(token) {
    return db
        .prepare(`SELECT ${PUBLIC_USER} FROM users WHERE id = (SELECT userId FROM sessions WHERE tokenHash = ? AND expiresAt > ?)`)
        .get(hashToken(token), Date.now());
}
const deleteSession = (token) => {
    db.prepare("DELETE FROM sessions WHERE tokenHash = ?").run(hashToken(token));
};
exports.deleteSession = deleteSession;
/** Returns false when the new username is taken. A new password signs out every other device. */
async function updateUser(user, password, currentToken) {
    const hash = password ? await hashPassword(password) : null;
    try {
        db.prepare("UPDATE users SET username = ?, language = ?, healthData = ?, password = COALESCE(?, password) WHERE id = ?")
            .run(user.username, user.language, user.healthData, hash, user.id);
    }
    catch (err) {
        if (isUsernameTaken(err))
            return false;
        throw err;
    }
    if (hash)
        db.prepare("DELETE FROM sessions WHERE userId = ? AND tokenHash <> ?").run(user.id, hashToken(currentToken));
    return true;
}
const deleteUser = (id) => {
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
};
exports.deleteUser = deleteUser;
function toAppointment(row) {
    const { id, provider, date, time, createdAt, outcome, infoCorrect, wrongInfo, comment, submittedAt } = row;
    const feedback = submittedAt ? { outcome, infoCorrect, wrongInfo: JSON.parse(wrongInfo), comment, submittedAt } : null;
    return { id, provider, date, time, createdAt, feedback };
}
const listAppointments = (userId) => db.prepare(`${SELECT_APPT} WHERE userId = ? ORDER BY date, createdAt`).all(userId).map(toAppointment);
exports.listAppointments = listAppointments;
function getAppointment(userId, id) {
    const row = db.prepare(`${SELECT_APPT} WHERE id = ? AND userId = ?`).get(id, userId);
    return row && toAppointment(row);
}
function createAppointment(userId, a) {
    const appt = { id: (0, crypto_1.randomUUID)(), ...a, createdAt: new Date().toISOString(), feedback: null };
    db.prepare("INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?)").run(appt.id, userId, appt.provider, appt.date, appt.time, appt.createdAt);
    return appt;
}
function updateAppointment(userId, id, a) {
    db.prepare("UPDATE appointments SET provider = ?, date = ?, time = ? WHERE id = ? AND userId = ?").run(a.provider, a.date, a.time, id, userId);
    return getAppointment(userId, id);
}
const deleteAppointment = (userId, id) => Number(db.prepare("DELETE FROM appointments WHERE id = ? AND userId = ?").run(id, userId).changes) > 0;
exports.deleteAppointment = deleteAppointment;
/** Each appointment has one feedback entry; sending it again replaces the first. */
function saveFeedback(userId, appointmentId, f) {
    if (!getAppointment(userId, appointmentId))
        return undefined;
    db.prepare("INSERT OR REPLACE INTO feedback VALUES (?, ?, ?, ?, ?, ?)")
        .run(appointmentId, f.outcome, f.infoCorrect, JSON.stringify(f.wrongInfo), f.comment, new Date().toISOString());
    return getAppointment(userId, appointmentId);
}
