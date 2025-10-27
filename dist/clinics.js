"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ClinicAPIService = void 0;
const csvtojson_1 = __importDefault(require("csvtojson"));
const path_1 = __importDefault(require("path"));
require("dotenv/config");
const answers_core_1 = require("@yext/answers-core");
const { YEXT_API_KEY } = process.env;
/**
 * Validate the API key superficially and return a helpful message if it
 * appears missing or truncated.
 */
function validateApiKey(key) {
    if (!key) {
        return { ok: false, message: "YEXT_API_KEY is not set in the environment." };
    }
    if (key.includes("...") || key.length < 20) {
        return {
            ok: false,
            message: "YEXT_API_KEY looks truncated or too short. Make sure you paste the full API key (no ellipsis) into backend/.env as YEXT_API_KEY=YOUR_FULL_KEY.",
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
    ? (0, answers_core_1.provideCore)({
        apiKey: YEXT_API_KEY,
        experienceKey: "clinics",
        locale: "en",
        experienceVersion: "PRODUCTION", // fixed
    })
    : undefined;
const getClinicData = async () => {
    const filePath = path_1.default.resolve(__dirname, "../data/data.csv");
    console.log("Reading CSV from:", filePath);
    const result = await (0, csvtojson_1.default)().fromFile(filePath);
    console.log(`Loaded ${result.length} records`);
    return result;
};
const ClinicAPIService = {
    find: async () => {
        const data = await getClinicData();
        return data;
    },
    count: async () => {
        const data = await getClinicData();
        return data.length;
    },
    search: async ({ query }) => {
        try {
            console.log("Searching for:", query);
            const maskedKey = YEXT_API_KEY ? `${YEXT_API_KEY.substring(0, 8)}...` : "(missing)";
            console.log("Using API key:", maskedKey);
            if (!core) {
                console.error("Cannot perform search: Answers core is not initialized because the YEXT_API_KEY is missing or invalid.");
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
            const searchResults = results.map((result) => ({
                NPI: result.rawData.c_NPI,
                Ind_PAC_Id: result.rawData.c_Ind_Pac_id,
                Provider_Last_Name: result.rawData.c_Provider_Last_Name,
                cred: result.rawData.c_cred,
                pri_spec: result.rawData.c_pri_spec,
                sec_spec_all: result.rawData.c_sec_spec_all,
                org_pac_id: result.rawData.c_org_pac_id,
                Facility_Name: result.rawData.c_Facility_Name,
                adr_ln_1: result.rawData.c_adr_ln_1,
                City: result.rawData.c_nc_city,
                ZIP_Code: result.rawData.c_ZIP_Code,
                Telephone: result.rawData.c_Telephone,
                sec_spec_1: result.rawData.c_sec_spec_1,
                Provider_First_Name: result.rawData.c_Provider_First_Name,
                gndr: result.rawData.c_gndr,
            }));
            return searchResults;
        }
        catch (error) {
            const err = error;
            console.error("Error fetching clinics:", err?.message ?? err);
            if (err && err.response) {
                console.error("Yext API response status:", err.response.status);
                try {
                    console.error("Yext API response body:", JSON.stringify(err.response.data, null, 2));
                }
                catch {
                    console.error("Yext API response body (non-JSON):", err.response.data);
                }
            }
            if (!YEXT_API_KEY) {
                console.error("No YEXT_API_KEY found. Add it to backend/.env or export it before starting the server.");
            }
            return [];
        }
    },
    autocomplete: function ({ query }) {
        throw new Error("Function not implemented.");
    }
};
exports.ClinicAPIService = ClinicAPIService;
