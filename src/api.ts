import { NextFunction, Request, Response, Router } from "express";
import { searchProviders } from "./clinics";
import * as db from "./db";

const LANGUAGES = ["en", "es", "fr", "ru", "ar", "zh"];
const OUTCOMES = ["seen", "turned_away", "did_not_go"];
const INFO_CORRECT = ["yes", "no", "not_sure"];
const WRONG_INFO = ["phone", "address", "hours", "insurance", "languages", "cost", "services"];
const MAX_FAILED_LOGINS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
const invalid = (message: string) => new ApiError(400, "VALIDATION_ERROR", message);

function text(value: unknown, field: string, max: number, min = 1): string {
  if (typeof value !== "string") throw invalid(`${field} is required`);
  const s = value.trim();
  if (s.length < min || s.length > max) throw invalid(`${field} must be ${min} to ${max} characters`);
  return s;
}

function newPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 200) {
    throw new ApiError(400, "WEAK_PASSWORD", "Password must be 8 to 200 characters");
  }
  return value;
}

function oneOf(value: unknown, field: string, allowed: string[]): string {
  if (!allowed.includes(value as string)) throw invalid(`${field} must be one of ${allowed.join(", ")}`);
  return value as string;
}

const language = (value: unknown) => oneOf(value, "language", LANGUAGES);

function appointment(body: any) {
  const date = text(body?.date, "date", 10);
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : undefined;
  if (!parsed || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw invalid("date must be a real date in YYYY-MM-DD format");
  }
  const time = text(body?.time, "time", 8);
  if (!/^(0?\d|1\d|2[0-3]):[0-5]\d(\s?(AM|PM))?$/i.test(time)) throw invalid("time must look like 10:00 AM");
  return { provider: text(body?.provider, "provider", 200), date, time };
}

function feedback(body: any): db.FeedbackInput {
  const outcome = oneOf(body?.outcome, "outcome", OUTCOMES);
  const comment = text(body?.comment ?? "", "comment", 1000, 0);
  if (outcome === "did_not_go") return { outcome, infoCorrect: null, wrongInfo: [], comment };
  const infoCorrect = oneOf(body?.infoCorrect, "infoCorrect", INFO_CORRECT);
  const listed = infoCorrect === "no" ? body?.wrongInfo ?? [] : [];
  if (!Array.isArray(listed)) throw invalid("wrongInfo must be a list");
  const wrongInfo = [...new Set(listed.map((item) => oneOf(item, "wrongInfo", WRONG_INFO)))];
  return { outcome, infoCorrect, wrongInfo, comment };
}

function positiveInt(value: unknown, field: string, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw invalid(`${field} must be a whole number from 1 to ${max}`);
  return n;
}

const query = (value: unknown) => (typeof value === "string" ? value.slice(0, 200) : "");

const failedLogins = new Map<string, { count: number; resetAt: number }>();

const bearer = (req: Request) => req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] ?? "";

function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = db.userForToken(bearer(req));
  if (!user) throw new ApiError(401, "UNAUTHORIZED", "Please log in again");
  res.locals.user = user;
  next();
}

export const api = Router();

api.get("/providers", async (req, res) => {
  res.json(
    await searchProviders({
      specialty: query(req.query.specialty),
      location: query(req.query.location),
      insurance: query(req.query.insurance),
      page: positiveInt(req.query.page, "page", 1, 100000),
      limit: positiveInt(req.query.limit, "limit", 20, 100),
    })
  );
});

api.post("/signup", async (req, res) => {
  const username = text(req.body?.username, "username", 50);
  const password = newPassword(req.body?.password);
  const user = await db.createUser(username, password, language(req.body?.language ?? "en"));
  if (!user) throw new ApiError(409, "USERNAME_TAKEN", "That username is already taken");
  res.status(201).json({ user, token: db.createSession(user.id) });
});

api.post("/login", async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== "string" || typeof password !== "string" || password.length > 200) {
    throw invalid("username and password are required");
  }
  const now = Date.now();
  for (const [k, v] of failedLogins) if (v.resetAt < now) failedLogins.delete(k);
  const key = `${req.ip} ${username.trim().toLowerCase()}`;
  const attempts = failedLogins.get(key) ?? { count: 0, resetAt: now + LOGIN_WINDOW_MS };
  if (attempts.count >= MAX_FAILED_LOGINS) {
    throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many failed logins. Try again in 15 minutes.");
  }
  // Counted before the slow password check so parallel guesses can't slip past the limit.
  attempts.count++;
  failedLogins.set(key, attempts);
  const user = await db.checkLogin(username.trim(), password);
  if (!user) throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid username/password");
  failedLogins.delete(key);
  res.json({ user, token: db.createSession(user.id) });
});

api.use(requireUser);

api.post("/logout", (req, res) => {
  db.deleteSession(bearer(req));
  res.sendStatus(204);
});

api.get("/user/me", (_req, res) => {
  res.json(res.locals.user);
});

api.put("/user/me", async (req, res) => {
  const user: db.User = { ...res.locals.user };
  const body = req.body ?? {};
  if (body.username !== undefined) user.username = text(body.username, "username", 50);
  if (body.language !== undefined) user.language = language(body.language);
  if (body.healthData !== undefined) user.healthData = text(body.healthData, "healthData", 5000, 0);
  const password = body.password ? newPassword(body.password) : undefined;
  if (!(await db.updateUser(user, password, bearer(req)))) {
    throw new ApiError(409, "USERNAME_TAKEN", "That username is already taken");
  }
  res.json(user);
});

api.delete("/user/me", (_req, res) => {
  db.deleteUser(res.locals.user.id);
  res.sendStatus(204);
});

const notFound = () => new ApiError(404, "NOT_FOUND", "Appointment not found");

api.get("/appointments", (_req, res) => {
  res.json(db.listAppointments(res.locals.user.id));
});

api.post("/appointments", (req, res) => {
  res.status(201).json(db.createAppointment(res.locals.user.id, appointment(req.body)));
});

api.put("/appointments/:id", (req, res) => {
  const updated = db.updateAppointment(res.locals.user.id, req.params.id, appointment(req.body));
  if (!updated) throw notFound();
  res.json(updated);
});

api.delete("/appointments/:id", (req, res) => {
  if (!db.deleteAppointment(res.locals.user.id, req.params.id)) throw notFound();
  res.sendStatus(204);
});

api.put("/appointments/:id/feedback", (req, res) => {
  const updated = db.saveFeedback(res.locals.user.id, req.params.id, feedback(req.body));
  if (!updated) throw notFound();
  res.json(updated);
});
