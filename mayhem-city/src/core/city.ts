/**
 * The city file: everything that is placed in the world, as plain JSON. It's the base the world
 * is built from; today it comes from `public/cities/<name>.json`, later from an API (see
 * `citySource.ts`).
 *
 * Units are metres. x points east, z points south (so north is -z), y is up.
 * `facing` is in degrees: 0 = north, 90 = east, 180 = south, 270 = west.
 */
export const CITY_FORMAT = 'mayhem-city';
export const CITY_VERSION = 1;

export interface Spawn {
  x: number;
  z: number;
  facing: number;
}

export interface PersonSpec extends Spawn {
  id: string;
  /** Fixes this person's looks; defaults to one derived from the city seed and the id. */
  seed?: number;
}

export interface CityData {
  format: typeof CITY_FORMAT;
  version: typeof CITY_VERSION;
  name: string;
  /** Seed for everything random in the world. A `?seed=` in the URL overrides it. */
  seed: number;
  ground: { size: number };
  player: Spawn;
  people: PersonSpec[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkSpawn(v: unknown, where: string, errors: string[]): void {
  if (!isObj(v)) {
    errors.push(`${where}: expected an object`);
    return;
  }
  for (const k of ['x', 'z', 'facing']) if (!isNum(v[k])) errors.push(`${where}.${k}: expected a number`);
}

/** All problems with a city file; empty when it's valid. */
export function validateCity(data: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(data)) return ['city: expected an object'];
  if (data.format !== CITY_FORMAT) errors.push(`format: expected "${CITY_FORMAT}"`);
  if (data.version !== CITY_VERSION) errors.push(`version: expected ${CITY_VERSION}`);
  if (typeof data.name !== 'string') errors.push('name: expected a string');
  if (!isNum(data.seed)) errors.push('seed: expected a number');
  if (!isObj(data.ground) || !isNum(data.ground.size) || data.ground.size < 10 || data.ground.size > 5000)
    errors.push('ground.size: expected a number from 10 to 5000');
  checkSpawn(data.player, 'player', errors);
  if (!Array.isArray(data.people)) errors.push('people: expected an array');
  else {
    const ids = new Set<string>();
    data.people.forEach((p, i) => {
      checkSpawn(p, `people[${i}]`, errors);
      if (!isObj(p)) return;
      if (typeof p.id !== 'string' || !p.id) errors.push(`people[${i}].id: expected a string`);
      else if (ids.has(p.id)) errors.push(`people[${i}].id: duplicate "${p.id}"`);
      else ids.add(p.id);
      if (p.seed !== undefined && !isNum(p.seed)) errors.push(`people[${i}].seed: expected a number`);
    });
  }
  return errors;
}

/** Validates and returns the city; throws with every problem listed when it's invalid. */
export function parseCity(data: unknown): CityData {
  const errors = validateCity(data);
  if (errors.length) throw new Error(`Invalid city file:\n- ${errors.join('\n- ')}`);
  return data as CityData;
}
