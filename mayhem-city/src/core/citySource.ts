import { parseCity, type CityData } from './city';

/** Where city files come from. Today a JSON file; later an API can implement the same thing. */
export interface CitySource {
  load(name: string): Promise<CityData>;
}

/** Loads `public/cities/<name>.json`. */
export class JsonCitySource implements CitySource {
  constructor(private readonly base = import.meta.env.BASE_URL) {}

  async load(name: string): Promise<CityData> {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Bad city name "${name}"`);
    const res = await fetch(`${this.base}cities/${name}.json`);
    if (!res.ok) throw new Error(`City "${name}" not found (HTTP ${res.status})`);
    return parseCity(await res.json());
  }
}
