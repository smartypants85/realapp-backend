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
  ZIP_Code: string;
  Telephone: string;
  sec_spec_1?: string;
  Provider_First_Name?: string;
  gndr?: string;
  
}

export interface clinicAPI {
  find: () => Promise<clinic[]>;
  count: () => Promise<number>;
  search: ({ query }: { query: string }) => Promise<clinic[]>;
  autocomplete: ({ query }: { query: string }) => Promise<string[]>;
}

