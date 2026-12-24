import csv from "csvtojson";
import path from "path";
import * as zipcodes from "zipcodes";
import type { clinic, clinicAPI, Provider, ProviderSearch, ProviderSearchResult } from "./type";

const DATA_FILE = path.resolve(__dirname, "../data/data.csv");
const NEARBY_MILES = 50;

// The CSV's headers differ from the field names the API exposes.
const toClinic = (row: Record<string, string>): clinic => ({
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

interface Indexed {
  clinic: clinic;
  specialties: string;
  text: string;
  zip: string;
}

let cache: Promise<{ clinics: clinic[]; index: Indexed[] }> | undefined;

/** Reads the CSV once; every later request reuses the result. */
export const loadClinics = () => {
  cache ??= (async () => {
    const rows = await csv({ flatKeys: true }).fromFile(DATA_FILE);
    const clinics = rows.map(toClinic);
    // One provider can be listed at the same address under several organisations.
    const seen = new Set<string>();
    const index: Indexed[] = [];
    for (const c of clinics) {
      const key = `${c.NPI}-${c.adrs_id}`;
      if (seen.has(key)) continue;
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
  });
  return cache;
};

// Everyday words mapped to the specialty names used in the dataset.
const SPECIALTY_WORDS: [RegExp, RegExp][] = [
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

function textMatcher(input: string): (r: Indexed) => boolean {
  const q = input.trim().toLowerCase();
  if (!q) return () => true;
  if (PHYSICAL_THERAPY.test(q)) return (r) => r.specialties.includes("physical therapist");
  if (OCCUPATIONAL_THERAPY.test(q)) return (r) => r.specialties.includes("occupational therapist");
  // Titles and filler words are dropped so "Dr. Smith" matches SMITH.
  const words = q.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(dr|doctor|doctors|md|specialist|surgeon|the|a|for|and|of|in|near|me)$/.test(w));
  const literal = (r: Indexed) => words.length > 0 && words.every((w) => r.text.includes(w));
  const mapped = SPECIALTY_WORDS.filter(([word]) => word.test(q)).map(([, spec]) => spec);
  // Literal matches still count, so clinics with "heart" in their name are found.
  return (r) => mapped.some((spec) => spec.test(r.specialties)) || literal(r);
}

const STATES: Record<string, string> = { "north carolina": "nc" };

export function milesBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Returns a function giving distance (0 when unknown), or undefined to reject the row. */
function locationMatcher(input: string): { near: boolean; test: (r: Indexed) => number | undefined } {
  const loc = input.trim().toLowerCase();
  const coords = loc.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coords) {
    const [lat, lon] = [Number(coords[1]), Number(coords[2])];
    const byZip = new Map<string, number | undefined>();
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
  if (zip) return { near: false, test: (r) => (r.zip === zip ? 0 : undefined) };
  const parts = loc.split(",").map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean);
  // Also accept "Raleigh NC" without a comma.
  const last = parts[parts.length - 1]?.match(/^(.+) (nc|north carolina)$/);
  if (last) parts.splice(-1, 1, last[1], last[2]);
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

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s\-/('])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());

const formatPhone = (s: string) =>
  /^\d{10}$/.test(s) ? `(${s.slice(0, 3)}) ${s.slice(3, 6)}-${s.slice(6)}` : s || undefined;

function toProvider({ clinic: c, zip }: Indexed, distance?: number): Provider {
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

export async function searchProviders(params: ProviderSearch): Promise<ProviderSearchResult> {
  const { index } = await loadClinics();
  const page = params.page ?? 1;
  const limit = params.limit ?? 20;
  const matchesText = textMatcher(params.specialty ?? "");
  const location = locationMatcher(params.location ?? "");
  const insurance = (params.insurance ?? "").trim().toLowerCase();
  // Medicare is the only coverage the CMS dataset records.
  const medicare = insurance.includes("medicare");

  const hits: { row: Indexed; distance: number }[] = [];
  for (const row of index) {
    if (medicare && !row.clinic.acceptsMedicare) continue;
    const distance = location.test(row);
    if (distance === undefined || !matchesText(row)) continue;
    hits.push({ row, distance });
  }
  if (location.near) hits.sort((a, b) => a.distance - b.distance);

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

const ClinicAPIService: clinicAPI = {
  find: async () => (await loadClinics()).clinics,
  count: async () => (await loadClinics()).clinics.length,
  search: async ({ query }) => {
    const { index } = await loadClinics();
    return index.filter(textMatcher(query)).slice(0, 50).map((r) => r.clinic);
  },
  autocomplete: async ({ query }) => {
    const q = (query ?? "").trim().toLowerCase();
    if (!q) return [];
    const { index } = await loadClinics();
    const found = new Set<string>();
    for (const pick of [(c: clinic) => c.pri_spec, (c: clinic) => c.Facility_Name]) {
      for (const { clinic: c } of index) {
        const value = pick(c);
        if (value.toLowerCase().includes(q)) found.add(titleCase(value));
        if (found.size >= 10) return [...found];
      }
    }
    return [...found];
  },
};

export { ClinicAPIService };
