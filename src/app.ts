import "./env";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import { api, ApiError } from "./api";
import { ClinicAPIService, loadClinics } from "./clinics";

export const app = express();

app.use(cors());
app.use(express.json({ limit: "50kb" }));

app.get("/", (_req, res) => {
  res.json({ message: "api is live" });
});

app.get("/clinics", async (_req, res) => {
  res.json(await ClinicAPIService.find());
});

app.get("/clinics/count", async (_req, res) => {
  res.json(await ClinicAPIService.count());
});

app.get("/clinics/search", async (req, res) => {
  const input = String(req.query.input || req.query.query || "");
  const apiKey = process.env.YEXT_API_KEY;
  if (!apiKey) {
    res.json(await ClinicAPIService.search({ query: input }));
    return;
  }
  const url = new URL("https://sbx-cdn.us.yextapis.com/v2/accounts/me/search/query");
  url.search = new URLSearchParams({
    version: "PRODUCTION",
    locale: "en",
    api_key: apiKey,
    experienceKey: "clinics",
    v: "20230701",
    input,
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new ApiError(502, "UPSTREAM_ERROR", "Clinic search is unavailable");
  res.json(await response.json());
});

app.get("/clinics/autocomplete", async (req, res) => {
  res.json(await ClinicAPIService.autocomplete({ query: String(req.query.query ?? "") }));
});

app.use("/api", api);

app.use((_req, _res) => {
  throw new ApiError(404, "NOT_FOUND", "Not found");
});

app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err instanceof ApiError) {
    res.status(err.status).json({ code: err.code, message: err.message });
  } else if (err?.status >= 400 && err.status < 500) {
    // Raised by express.json() for malformed or oversized bodies.
    res.status(err.status).json({ code: "BAD_REQUEST", message: "Invalid request body" });
  } else {
    console.error(err);
    res.status(500).json({ code: "SERVER_ERROR", message: "Something went wrong" });
  }
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 8888;
  app.listen(port, (err?: Error) => {
    if (err) throw err;
    console.log(`Server running on http://localhost:${port}`);
    // Load the dataset now so the first search isn't slow.
    loadClinics().catch((e) => console.error("Could not load clinic data:", e));
  });
}
