process.env.DB_PATH = ":memory:";
process.env.YEXT_API_KEY = "";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, test } from "node:test";

let server: Server;
let base: string;

before(() => {
  const { app } = require("../src/app");
  return new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      base = `http://localhost:${(server.address() as AddressInfo).port}`;
      resolve();
    });
  });
});
after(() => { server.close(); server.closeAllConnections(); });

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await res.text();
  let data: any = raw;
  try { data = JSON.parse(raw); } catch {}
  return { status: res.status, data };
}
const signup = async (username: string) =>
  (await call("POST", "/api/signup", { username, password: "correct horse", language: "es" })).data;
const search = async (q: Record<string, string>) => (await call("GET", `/api/providers?${new URLSearchParams(q)}`)).data;

test("signup, login, and logout", async () => {
  const { user, token } = await signup("alice");
  assert.equal(user.language, "es");
  assert.equal(user.password, undefined);
  assert.equal((await call("POST", "/api/signup", { username: "ALICE", password: "another pass" })).data.code, "USERNAME_TAKEN");
  assert.equal((await call("POST", "/api/signup", { username: "bob", password: "short" })).data.code, "WEAK_PASSWORD");
  const bad = await call("POST", "/api/login", { username: "alice", password: "wrong" });
  assert.deepEqual([bad.status, bad.data.code], [401, "INVALID_CREDENTIALS"]);
  assert.equal((await call("POST", "/api/login", { username: "alice", password: "correct horse" })).status, 200);
  assert.equal((await call("GET", "/api/user/me", undefined, token)).data.username, "alice");
  assert.equal((await call("POST", "/api/logout", {}, token)).status, 204);
  assert.equal((await call("GET", "/api/user/me", undefined, token)).status, 401);
});

test("profile update, password change, and account deletion", async () => {
  const a = await signup("carol");
  await signup("dave");
  const other = (await call("POST", "/api/login", { username: "carol", password: "correct horse" })).data.token;
  assert.equal((await call("PUT", "/api/user/me", { username: "dave" }, a.token)).status, 409);
  const put = await call("PUT", "/api/user/me", { healthData: "peanut allergy", password: "brand new pass" }, a.token);
  assert.equal(put.data.healthData, "peanut allergy");
  assert.equal((await call("GET", "/api/user/me", undefined, other)).status, 401);
  assert.equal((await call("GET", "/api/user/me", undefined, a.token)).status, 200);
  assert.equal((await call("POST", "/api/login", { username: "carol", password: "brand new pass" })).status, 200);
  assert.equal((await call("DELETE", "/api/user/me", undefined, a.token)).status, 204);
  assert.equal((await call("POST", "/api/login", { username: "carol", password: "brand new pass" })).status, 401);
});

test("appointments are private to their owner", async () => {
  const a = await signup("erin");
  const b = await signup("frank");
  const appt = { provider: "Dr. Kim", date: "2027-02-05", time: "10:00 AM" };
  const made = await call("POST", "/api/appointments", appt, a.token);
  assert.equal(made.status, 201);
  const path = `/api/appointments/${made.data.id}`;
  assert.deepEqual((await call("GET", "/api/appointments", undefined, b.token)).data, []);
  assert.equal((await call("PUT", path, appt, b.token)).status, 404);
  assert.equal((await call("DELETE", path, undefined, b.token)).status, 404);
  assert.equal((await call("PUT", path, { ...appt, time: "11:30 AM" }, a.token)).data.time, "11:30 AM");
  assert.equal((await call("POST", "/api/appointments", { ...appt, date: "2027-02-30" }, a.token)).status, 400);
  assert.equal((await call("DELETE", path, undefined, a.token)).status, 204);
  assert.equal((await call("GET", "/api/appointments")).status, 401);
});

test("feedback is saved with the owner's appointment", async () => {
  const a = await signup("heidi");
  const b = await signup("ivan");
  const appt = { provider: "Open Door Clinic", date: "2026-12-01", time: "9:00 AM" };
  const made = (await call("POST", "/api/appointments", appt, a.token)).data;
  assert.equal(made.feedback, null);
  const path = `/api/appointments/${made.id}/feedback`;
  const body = { outcome: "turned_away", infoCorrect: "no", wrongInfo: ["insurance", "hours", "hours"], comment: " Closed early " };
  assert.equal((await call("PUT", path, body, b.token)).status, 404);
  const saved = await call("PUT", path, body, a.token);
  assert.equal(saved.status, 200);
  const { submittedAt, ...rest } = saved.data.feedback;
  assert.ok(submittedAt);
  assert.deepEqual(rest, { ...body, wrongInfo: ["insurance", "hours"], comment: "Closed early" });

  for (const bad of [{}, { outcome: "maybe" }, { outcome: "seen" }, { ...body, wrongInfo: ["x"] }, { ...body, wrongInfo: "hours" }, { ...body, comment: "x".repeat(1001) }]) {
    assert.equal((await call("PUT", path, bad, a.token)).status, 400);
  }
  // Sending again replaces it, and answers that no longer apply are dropped.
  await call("PUT", path, { ...body, outcome: "seen", infoCorrect: "yes" }, a.token);
  const listed = (await call("GET", "/api/appointments", undefined, a.token)).data;
  assert.equal(listed.length, 1);
  assert.deepEqual([listed[0].feedback.outcome, listed[0].feedback.wrongInfo], ["seen", []]);
  const none = (await call("PUT", path, { outcome: "did_not_go" }, a.token)).data.feedback;
  assert.deepEqual([none.outcome, none.infoCorrect, none.comment], ["did_not_go", null, ""]);
  // Editing the appointment keeps its feedback; deleting it removes both.
  assert.equal((await call("PUT", `/api/appointments/${made.id}`, appt, a.token)).data.feedback.outcome, "did_not_go");
  assert.equal((await call("DELETE", `/api/appointments/${made.id}`, undefined, a.token)).status, 204);
  assert.equal((await call("PUT", path, body, a.token)).status, 404);
});

test("repeated failed logins are blocked", async () => {
  await signup("grace");
  const tries = await Promise.all(Array.from({ length: 12 }, () => call("POST", "/api/login", { username: "grace", password: "nope" })));
  assert.equal(tries.filter((t) => t.status === 429).length, 2);
});

test("provider search", async () => {
  const heart = await search({ specialty: "heart doctor", location: "Raleigh, NC" });
  assert.ok(heart.total > 0);
  assert.ok(heart.providers.every((p: any) => p.city === "Raleigh"));
  assert.ok(heart.providers.some((p: any) => /cardiology/i.test(p.specialty)));
  assert.equal((await search({ specialty: "heart doctor", location: "raleigh nc" })).total, heart.total);

  const pt = await search({ specialty: "physical therapy" });
  assert.ok(pt.providers.every((p: any) => /physical therapist/i.test(p.specialty)));

  const named = await search({ specialty: "Dr. Walnoha" });
  assert.match(named.providers[0].name, /Wade Walnoha, PA/);

  const near = await search({ specialty: "dentist", location: "35.7796, -78.6382" });
  const miles = near.providers.map((p: any) => p.distanceMiles);
  assert.ok(miles.length > 0 && miles.every((m: number) => m <= 50));
  assert.deepEqual(miles, [...miles].sort((x, y) => x - y));

  assert.ok((await search({ location: "27610" })).providers.every((p: any) => p.zip === "27610"));
  assert.equal((await search({ location: "Houston" })).total, 0);
  assert.equal((await search({ insurance: "Aetna" })).insuranceVerified, false);
  assert.equal((await search({ insurance: "Medicare" })).insuranceVerified, true);
  const p2 = await search({ page: "2", limit: "5" });
  assert.equal(p2.providers.length, 5);
  assert.equal((await call("GET", "/api/providers?limit=9999")).status, 400);
});

test("clinic routes and errors", async () => {
  assert.equal((await call("GET", "/clinics/count")).data, 93684);
  assert.equal((await call("GET", "/clinics/search?input=walnoha")).data[0].Provider_Last_Name, "WALNOHA");
  assert.ok((await call("GET", "/clinics/autocomplete?query=cardio")).data.length > 0);
  assert.equal((await call("GET", "/nope")).data.code, "NOT_FOUND");
  const res = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad" });
  assert.deepEqual([res.status, (await res.json() as any).code], [400, "BAD_REQUEST"]);
});
