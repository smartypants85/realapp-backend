declare module "zipcodes" {
  interface Zip {
    zip: string;
    latitude: number;
    longitude: number;
    city: string;
    state: string;
  }
  export function lookup(zip: string | number): Zip | undefined;
}
