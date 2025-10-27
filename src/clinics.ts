import csv from "csvtojson";
import path from "path";
import type { clinic, clinicAPI } from "./type";
import "dotenv/config";
import { provideCore, Result } from "@yext/answers-core";

const { YEXT_API_KEY } = process.env;

/**
 * Validate the API key superficially and return a helpful message if it
 * appears missing or truncated.
 */
function validateApiKey(key?: string): { ok: boolean; message?: string } {
  if (!key) {
    return { ok: false, message: "YEXT_API_KEY is not set in the environment." };
  }
  if (key.includes("...") || key.length < 20) {
    return {
      ok: false,
      message:
        "YEXT_API_KEY looks truncated or too short. Make sure you paste the full API key (no ellipsis) into backend/.env as YEXT_API_KEY=YOUR_FULL_KEY.",
    };
  }
  return { ok: true };
}

const apiKeyCheck = validateApiKey(YEXT_API_KEY);
if (!apiKeyCheck.ok) {
  console.warn("Warning:", apiKeyCheck.message);
}

// ✅ Corrected: use production version and lowercase vertical key
const core = apiKeyCheck.ok
  ? provideCore({
      apiKey: YEXT_API_KEY as string,
      experienceKey: "clinics",
      locale: "en",
      experienceVersion: "PRODUCTION", // fixed
    })
  : undefined;

const getClinicData: () => Promise<clinic[]> = async () => {
  const filePath = path.resolve(__dirname, "../data/data.csv");
  console.log("Reading CSV from:", filePath);

  const result: clinic[] = await csv().fromFile(filePath);
  console.log(`Loaded ${result.length} records`);

  return result;
};

const ClinicAPIService: clinicAPI = {
  find: async () => {
    const data: clinic[] = await getClinicData();
    return data;
  },

  count: async () => {
    const data: clinic[] = await getClinicData();
    return data.length;
  },

  search: async ({ query }: { query: string; }): Promise<clinic[]> => {
    try {
      console.log("Searching for:", query);
      const maskedKey = YEXT_API_KEY ? `${YEXT_API_KEY.substring(0, 8)}...` : "(missing)";
      console.log("Using API key:", maskedKey);

      if (!core) {
        console.error(
          "Cannot perform search: Answers core is not initialized because the YEXT_API_KEY is missing or invalid."
        );
        return [];
      }

      // ✅ Fixed: verticalKey must be "clinics" (not "Clinic")
      const yextResponse = await core.verticalSearch({
        verticalKey: "clinics",
        query,
      });

      console.log("Yext Response:", JSON.stringify(yextResponse, null, 2));

      const results = yextResponse.verticalResults?.results ?? [];
      console.log("Number of results:", results.length);

      const searchResults: clinic[] = results.map((result: Result) => ({
        NPI: result.rawData.c_NPI as string,
        Ind_PAC_Id: result.rawData.c_Ind_Pac_id as string,
        Provider_Last_Name: result.rawData.c_Provider_Last_Name as string,
        cred: result.rawData.c_cred as string,
        pri_spec: result.rawData.c_pri_spec as string,
        sec_spec_all: result.rawData.c_sec_spec_all as string,
        org_pac_id: result.rawData.c_org_pac_id as string,
        Facility_Name: result.rawData.c_Facility_Name as string,
        adr_ln_1: result.rawData.c_adr_ln_1 as string,
        City: result.rawData.c_nc_city as string,
        ZIP_Code: result.rawData.c_ZIP_Code as string,
        Telephone: result.rawData.c_Telephone as string,
        sec_spec_1: result.rawData.c_sec_spec_1 as string,
        Provider_First_Name: result.rawData.c_Provider_First_Name as string,
        gndr: result.rawData.c_gndr as string,
      }));

      return searchResults;
    } catch (error) {
      const err = error as any;
      console.error("Error fetching clinics:", err?.message ?? err);

      if (err && err.response) {
        console.error("Yext API response status:", err.response.status);
        try {
          console.error("Yext API response body:", JSON.stringify(err.response.data, null, 2));
        } catch {
          console.error("Yext API response body (non-JSON):", err.response.data);
        }
      }

      if (!YEXT_API_KEY) {
        console.error("No YEXT_API_KEY found. Add it to backend/.env or export it before starting the server.");
      }
      return [];
    }
  },
  autocomplete: function ({ query }: { query: string; }): Promise<string[]> {
    throw new Error("Function not implemented.");
  }
};

export { ClinicAPIService };

