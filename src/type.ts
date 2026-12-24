export interface clinic {
  NPI: string;
  Ind_PAC_Id: string;
  Provider_Last_Name: string;
  cred: string;
  pri_spec: string;
  sec_spec_all: string;
  org_pac_id: string;
  Facility_Name: string;
  adr_ln_1: string;
  City: string;
  State: string;
  ZIP_Code: string;
  Telephone: string;
  sec_spec_1?: string;
  Provider_First_Name?: string;
  gndr?: string;
  adrs_id?: string;
  telehealth?: boolean;
  acceptsMedicare?: boolean;
}

export interface clinicAPI {
  find: () => Promise<clinic[]>;
  count: () => Promise<number>;
  search: ({ query }: { query: string }) => Promise<clinic[]>;
  autocomplete: ({ query }: { query: string }) => Promise<string[]>;
}

/** Provider as the CareConnect app displays it. */
export interface Provider {
  id: string;
  name: string;
  specialty: string;
  conditions: string[];
  facility: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone?: string;
  telehealth: boolean;
  acceptsMedicare: boolean;
  distanceMiles?: number;
}

export interface ProviderSearch {
  specialty?: string;
  location?: string;
  insurance?: string;
  page?: number;
  limit?: number;
}

export interface ProviderSearchResult {
  total: number;
  page: number;
  limit: number;
  /** False when the user asked for a plan the dataset has no information about. */
  insuranceVerified: boolean;
  providers: Provider[];
}
