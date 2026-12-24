"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ClinicAPIService = exports.loadClinics = void 0;
exports.milesBetween = milesBetween;
exports.searchProviders = searchProviders;
const csvtojson_1 = __importDefault(require("csvtojson"));
const path_1 = __importDefault(require("path"));
const zipcodes = __importStar(require("zipcodes"));
const DATA_FILE = path_1.default.resolve(__dirname, "../data/data.csv");
const NEARBY_MILES = 50;
// The CSV's headers differ from the field names the API exposes.
const toClinic = (row) => ({
    NPI: row["NPI"],
    Ind_PAC_Id: row["Ind_PAC_ID"],
    Provider_Last_Name: row["Provider Last Name"],
    Provider_First_Name: row["Provider First Name"],
    cred: row["Cred"],
    gndr: row["gndr"],
    pri_spec: row["pri_spec"],
    sec_spec_1: row["sec_spec_1"],
    sec_spec_all: row["sec_spec_all"],
    org_pac_id: row["org_pac_id"],
    Facility_Name: row["Facility Name"],
    adr_ln_1: row["adr_ln_1"],
    City: row["City/Town"],
    State: row["State"],
    ZIP_Code: row["ZIP Code"],
    Telephone: row["Telephone Number"],
    adrs_id: row["adrs_id"],
    telehealth: row["Telehlth"] === "Y",
    acceptsMedicare: row["ind_assgn"] === "Y",
});
let cache;
/** Reads the CSV once; every later request reuses the result. */
const loadClinics = () => {
    cache ?? (cache = (async () => {
        const rows = await (0, csvtojson_1.default)({ flatKeys: true }).fromFile(DATA_FILE);
        const clinics = rows.map(toClinic);
        // One provider can be listed at the same address under several organisations.
        const seen = new Set();
        const index = [];
        for (const c of clinics) {
            const key = `${c.NPI}-${c.adrs_id}`;
            if (seen.has(key))
                continue;
            seen.add(key);
            const specialties = `${c.pri_spec} ${c.sec_spec_all}`.toLowerCase();
            index.push({
                clinic: c,
                specialties,
                text: `${c.Provider_First_Name} ${c.Provider_Last_Name} ${c.Facility_Name} ${specialties}`.toLowerCase(),
                zip: c.ZIP_Code.slice(0, 5),
            });
        }
        console.log(`Loaded ${clinics.length} clinic records`);
        return { clinics, index };
    })().catch((err) => {
        cache = undefined; // let the next request retry
        throw err;
    }));
    return cache;
};
exports.loadClinics = loadClinics;
// Everyday words mapped to the specialty names used in the dataset.
const SPECIALTY_WORDS = [
    [/\b(ob\W*gyn|gyn(a)?ecolog\w*|obstetric\w*|women'?s health|pregnan\w*)\b/, /obstetrics\/gynecology/],
    [/\b(midwi\w+)\b/, /midwife/],
    [/\b(heart|cardio\w*|cardiac)\b/, /cardiology|cardiac/],
    [/\b(brain|neurologist|neurology|migraines?|epilepsy|seizures?)\b/, /neurology|neurosurgery|epileptolog/],
    [/\b(dentists?|dental|teeth|tooth)\b/, /dentist|oral surgery|maxillofacial/],
    [/\b(therapists?|therapy|counsel\w*|psycholog\w*|psychotherap\w*|mental health|depression|anxiety)\b/, /mental health counselor|clinical social worker|psycholog|marriage and family|psychiatry/],
    [/\b(psychiatr\w*)\b/, /psychiatry/],
    [/\b(p(a)?ediatric\w*|child(ren)?('s)?|kids?)\b/, /pediatric/],
    [/\b(primary care|family (doctor|medicine|practice)|general practi\w*|gp|pcp)\b/, /family practice|general practice|internal medicine/],
    [/\b(eyes?|vision|optometr\w*|ophthalmolog\w*)\b/, /optometry|ophthalmology/],
    [/\b(skin|dermatolog\w*|acne|eczema)\b/, /dermatolog/],
    [/\b(bones?|orthop(a)?edic\w*|joints?)\b/, /orthopedic/],
    [/\b(diabetes|diabetic|thyroid|endocrin\w*)\b/, /endocrinology/],
    [/\b(cancer|oncolog\w*|tumou?r)\b/, /oncology/],
    [/\b(lungs?|asthma|pulmon\w*|copd)\b/, /pulmonary/],
    [/\b(kidneys?|nephrolog\w*)\b/, /nephrology/],
    [/\b(stomach|digestive|gastro\w*)\b/, /gastroenterology/],
    [/\b(allerg\w+|immunolog\w*)\b/, /allergy/],
    [/\b(arthritis|rheumatolog\w*)\b/, /rheumatology/],
    [/\b(ent|ear nose( and)? throat|otolaryngolog\w*)\b/, /otolaryngology/],
    [/\b(foot|feet|podiatr\w*)\b/, /podiatry/],
    [/\b(bladder|prostate|urolog\w*)\b/, /urology/],
    [/\b(chiropract\w*|back pain)\b/, /chiropractic/],
    [/\b(nutrition\w*|dietiti?an\w*|dietici?an\w*)\b/, /dietitian/],
    [/\b(hearing|audiolog\w*)\b/, /audiologist/],
];
const PHYSICAL_THERAPY = /\b(physical|physio)\s*therap\w*\b/;
const OCCUPATIONAL_THERAPY = /\boccupational therap\w*\b/;
function textMatcher(input) {
    const q = input.trim().toLowerCase();
    if (!q)
        return () => true;
    if (PHYSICAL_THERAPY.test(q))
        return (r) => r.specialties.includes("physical therapist");
    if (OCCUPATIONAL_THERAPY.test(q))
        return (r) => r.specialties.includes("occupational therapist");
    // Titles and filler words are dropped so "Dr. Smith" matches SMITH.
    const words = q.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(dr|doctor|doctors|md|specialist|surgeon|the|a|for|and|of|in|near|me)$/.test(w));
    const literal = (r) => words.length > 0 && words.every((w) => r.text.includes(w));
    const mapped = SPECIALTY_WORDS.filter(([word]) => word.test(q)).map(([, spec]) => spec);
    // Literal matches still count, so clinics with "heart" in their name are found.
    return (r) => mapped.some((spec) => spec.test(r.specialties)) || literal(r);
}
const STATES = { "north carolina": "nc" };
function milesBetween(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
        Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}
/** Returns a function giving distance (0 when unknown), or undefined to reject the row. */
function locationMatcher(input) {
    const loc = input.trim().toLowerCase();
    const coords = loc.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coords) {
        const [lat, lon] = [Number(coords[1]), Number(coords[2])];
        const byZip = new Map();
        return {
            near: true,
            test: (r) => {
                if (!byZip.has(r.zip)) {
                    const z = zipcodes.lookup(r.zip);
                    const d = z && milesBetween(lat, lon, z.latitude, z.longitude);
                    byZip.set(r.zip, d !== undefined && d <= NEARBY_MILES ? d : undefined);
                }
                return byZip.get(r.zip);
            },
        };
    }
    const zip = loc.match(/\b\d{5}\b/)?.[0];
    if (zip)
        return { near: false, test: (r) => (r.zip === zip ? 0 : undefined) };
    const parts = loc.split(",").map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean);
    // Also accept "Raleigh NC" without a comma.
    const last = parts[parts.length - 1]?.match(/^(.+) (nc|north carolina)$/);
    if (last)
        parts.splice(-1, 1, last[1], last[2]);
    const wanted = parts.map((p) => STATES[p] ?? p);
    return {
        near: false,
        test: (r) => {
            const city = r.clinic.City.toLowerCase();
            const state = r.clinic.State.toLowerCase();
            const ok = wanted.every((p) => (p.length === 2 ? state === p : city.startsWith(p)));
            return ok ? 0 : undefined;
        },
    };
}
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s\-/('])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
const formatPhone = (s) => /^\d{10}$/.test(s) ? `(${s.slice(0, 3)}) ${s.slice(3, 6)}-${s.slice(6)}` : s || undefined;
function toProvider({ clinic: c, zip }, distance) {
    const name = titleCase(`${c.Provider_First_Name ?? ""} ${c.Provider_Last_Name}`.trim());
    return {
        id: `${c.NPI}-${c.adrs_id}`,
        name: c.cred ? `${name}, ${c.cred}` : name,
        specialty: titleCase(c.pri_spec),
        conditions: [],
        facility: titleCase(c.Facility_Name),
        address: titleCase(c.adr_ln_1),
        city: titleCase(c.City),
        state: c.State,
        zip,
        phone: formatPhone(c.Telephone),
        telehealth: !!c.telehealth,
        acceptsMedicare: !!c.acceptsMedicare,
        ...(distance === undefined ? {} : { distanceMiles: Math.round(distance * 10) / 10 }),
    };
}
async function searchProviders(params) {
    const { index } = await (0, exports.loadClinics)();
    const page = params.page ?? 1;
    const limit = params.limit ?? 20;
    const matchesText = textMatcher(params.specialty ?? "");
    const location = locationMatcher(params.location ?? "");
    const insurance = (params.insurance ?? "").trim().toLowerCase();
    // Medicare is the only coverage the CMS dataset records.
    const medicare = insurance.includes("medicare");
    const hits = [];
    for (const row of index) {
        if (medicare && !row.clinic.acceptsMedicare)
            continue;
        const distance = location.test(row);
        if (distance === undefined || !matchesText(row))
            continue;
        hits.push({ row, distance });
    }
    if (location.near)
        hits.sort((a, b) => a.distance - b.distance);
    return {
        total: hits.length,
        page,
        limit,
        insuranceVerified: !insurance || medicare,
        providers: hits
            .slice((page - 1) * limit, page * limit)
            .map((h) => toProvider(h.row, location.near ? h.distance : undefined)),
    };
}
const ClinicAPIService = {
    find: async () => (await (0, exports.loadClinics)()).clinics,
    count: async () => (await (0, exports.loadClinics)()).clinics.length,
    search: async ({ query }) => {
        const { index } = await (0, exports.loadClinics)();
        return index.filter(textMatcher(query)).slice(0, 50).map((r) => r.clinic);
    },
    autocomplete: async ({ query }) => {
        const q = (query ?? "").trim().toLowerCase();
        if (!q)
            return [];
        const { index } = await (0, exports.loadClinics)();
        const found = new Set();
        for (const pick of [(c) => c.pri_spec, (c) => c.Facility_Name]) {
            for (const { clinic: c } of index) {
                const value = pick(c);
                if (value.toLowerCase().includes(q))
                    found.add(titleCase(value));
                if (found.size >= 10)
                    return [...found];
            }
        }
        return [...found];
    },
};
exports.ClinicAPIService = ClinicAPIService;
