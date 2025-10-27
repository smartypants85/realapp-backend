import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";

const app = express();
const port = 8888;

app.use(cors());
app.listen(port, () => {
  console.log(`App is running on port ${port}`);
  // Log whether the YEXT_API_KEY env var is present at startup
  const present = !!process.env.YEXT_API_KEY;
  console.log(`YEXT_API_KEY present: ${present}`);
});

app.get("/", (req: Request, res: Response, next: NextFunction) =>
  res.status(200).json({ message: "api is live" })
);

import { ClinicAPIService } from "./clinics";
import type { clinic } from "./type";
app.get("/clinics", async (req, res) => {
  const data = await ClinicAPIService.find();
  return res.status(200).json(data);
});
app.get(
  "/clinics/count",
  async (req: Request, res: Response, next: NextFunction) => {
    const data: number = await ClinicAPIService.count();
    return res.status(200).json(data);
  }
);



app.get("/clinics/search", async (req, res) => {
  try {
    const input = req.query.input || req.query.query || "";
    const yextUrl = new URL(
      "https://sbx-cdn.us.yextapis.com/v2/accounts/me/search/query"
    );
    yextUrl.searchParams.set("version", "PRODUCTION");
    yextUrl.searchParams.set("locale", "en");
    yextUrl.searchParams.set("api_key", "18fb612d583a6e8877038150a9583ce8"); // 
    yextUrl.searchParams.set("experienceKey", "clinics");
    yextUrl.searchParams.set("v", "20230701");
    yextUrl.searchParams.set("input", String(input || ""));


    const response = await fetch(yextUrl.toString());
    const data = await response.json();

    res.json(data);
  } catch (err) {
    console.error("Error fetching clinics:", err);
    res.status(500).json({ error: "Error fetching clinics" });
  }
});

app.listen(port, () => console.log(`Server running on http://localhost:${port}`));

app.get(
  "/clinics/autocomplete",
  async (req: Request, res: Response, next: NextFunction) => {
    const data: string[] = await ClinicAPIService.autocomplete({
      query: req.query.query as string,
    });
    return res.status(200).json(data);
  }
);