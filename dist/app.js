"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.app = void 0;
require("./env");
const cors_1 = __importDefault(require("cors"));
const express_1 = __importDefault(require("express"));
const api_1 = require("./api");
const clinics_1 = require("./clinics");
exports.app = (0, express_1.default)();
exports.app.use((0, cors_1.default)());
exports.app.use(express_1.default.json({ limit: "50kb" }));
exports.app.get("/", (_req, res) => {
    res.json({ message: "api is live" });
});
exports.app.get("/clinics", async (_req, res) => {
    res.json(await clinics_1.ClinicAPIService.find());
});
exports.app.get("/clinics/count", async (_req, res) => {
    res.json(await clinics_1.ClinicAPIService.count());
});
exports.app.get("/clinics/search", async (req, res) => {
    const input = String(req.query.input || req.query.query || "");
    const apiKey = process.env.YEXT_API_KEY;
    if (!apiKey) {
        res.json(await clinics_1.ClinicAPIService.search({ query: input }));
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
    if (!response.ok)
        throw new api_1.ApiError(502, "UPSTREAM_ERROR", "Clinic search is unavailable");
    res.json(await response.json());
});
exports.app.get("/clinics/autocomplete", async (req, res) => {
    res.json(await clinics_1.ClinicAPIService.autocomplete({ query: String(req.query.query ?? "") }));
});
exports.app.use("/api", api_1.api);
exports.app.use((_req, _res) => {
    throw new api_1.ApiError(404, "NOT_FOUND", "Not found");
});
exports.app.use((err, _req, res, next) => {
    if (res.headersSent)
        return next(err);
    if (err instanceof api_1.ApiError) {
        res.status(err.status).json({ code: err.code, message: err.message });
    }
    else if (err?.status >= 400 && err.status < 500) {
        // Raised by express.json() for malformed or oversized bodies.
        res.status(err.status).json({ code: "BAD_REQUEST", message: "Invalid request body" });
    }
    else {
        console.error(err);
        res.status(500).json({ code: "SERVER_ERROR", message: "Something went wrong" });
    }
});
if (require.main === module) {
    const port = Number(process.env.PORT) || 8888;
    exports.app.listen(port, (err) => {
        if (err)
            throw err;
        console.log(`Server running on http://localhost:${port}`);
        // Load the dataset now so the first search isn't slow.
        (0, clinics_1.loadClinics)().catch((e) => console.error("Could not load clinic data:", e));
    });
}
