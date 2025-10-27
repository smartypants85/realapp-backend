"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const app = (0, express_1.default)();
const port = 8888;
app.use((0, cors_1.default)());
app.listen(port, () => {
    console.log(`App is running on port ${port}`);
    
    const present = !!process.env.YEXT_API_KEY;
    console.log(`YEXT_API_KEY present: ${present}`);
});
app.get("/", (req, res, next) => res.status(200).json({ message: "api is live" }));
const clinics_1 = require("./clinics");
app.get("/clinics", async (req, res) => {
    const data = await clinics_1.ClinicAPIService.find();
    return res.status(200).json(data);
});
app.get("/clinics/count", async (req, res, next) => {
    const data = await clinics_1.ClinicAPIService.count();
    return res.status(200).json(data);
});
app.get("/clinics/search", async (req, res) => {
    try {
        const input = req.query.input || req.query.query || "";
        const yextUrl = new URL("https://sbx-cdn.us.yextapis.com/v2/accounts/me/search/query");
        yextUrl.searchParams.set("version", "PRODUCTION");
        yextUrl.searchParams.set("locale", "en");
        yextUrl.searchParams.set("api_key", "18fb612d583a6e8877038150a9583ce8"); // 
        yextUrl.searchParams.set("experienceKey", "clinics");
        yextUrl.searchParams.set("v", "20230701");
        yextUrl.searchParams.set("input", String(input || ""));
        const response = await fetch(yextUrl.toString());
        const data = await response.json();
        res.json(data);
    }
    catch (err) {
        console.error("Error fetching clinics:", err);
        res.status(500).json({ error: "Error fetching clinics" });
    }
});
app.listen(port, () => console.log(`Server running on http://localhost:${port}`));
app.get("/clinics/autocomplete", async (req, res, next) => {
    const data = await clinics_1.ClinicAPIService.autocomplete({
        query: req.query.query,
    });
    return res.status(200).json(data);
});
