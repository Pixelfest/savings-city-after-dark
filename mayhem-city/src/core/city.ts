/**
 * The city file: everything that is placed in the world, as plain JSON. It's the base the world
 * is built from; today it comes from `public/cities/<name>.json`, later from an API (see
 * `citySource.ts`).
 *
 * Units are metres. x points east, z points south (so north is -z), y is up.
 * `facing` is in degrees: 0 = north, 90 = east, 180 = south, 270 = west.
 */
import { validateRoads, validateTown, type RoadGraph, type TownSpec } from './roads';

export const CITY_FORMAT = 'mayhem-city';
export const CITY_VERSION = 1;

export interface Spawn {
  x: number;
  z: number;
  facing: number;
}

/** Body types a person can have: proportions and height range (see people/personModel.ts). */
export const BODY_KINDS = ['male', 'female', 'neutral', 'boy', 'girl', 'child'] as const;
export type BodyKind = (typeof BODY_KINDS)[number];

/** `standing`: upright. `walking`: a walk cycle on the spot (the people do not move). */
export const POSES = ['standing', 'walking'] as const;
export type Pose = (typeof POSES)[number];

/**
 * Models to choose between. `classic` is the first, all-box model (any kind). The others have
 * knees and elbows: `jointed` (the chosen man), `soft` and `cartoon` for men (people/styles.ts),
 * `casual` (the chosen woman), `dress` and `sporty` for women (people/women.ts). Three options
 * each for the neutral adult, the boy, the girl and the neutral child (people/others.ts).
 */
export const PERSON_STYLES = [
  'classic',
  'jointed', 'soft', 'cartoon',
  'casual', 'dress', 'sporty',
  'hoodie', 'tunic', 'jacket',
  'boy-shorts', 'boy-cap', 'boy-sport',
  'girl-dress', 'girl-ponytail', 'girl-dungarees',
  'kid-bowl', 'kid-hoodie', 'kid-beanie',
] as const;
export type PersonStyle = (typeof PERSON_STYLES)[number];
export const isPersonStyle = (v: unknown): v is PersonStyle => (PERSON_STYLES as readonly unknown[]).includes(v);

/** The one kind each style is made for; `null` fits every kind. */
export const STYLE_KIND: Record<PersonStyle, BodyKind | null> = {
  classic: null,
  jointed: 'male',
  soft: 'male',
  cartoon: 'male',
  casual: 'female',
  dress: 'female',
  sporty: 'female',
  hoodie: 'neutral',
  tunic: 'neutral',
  jacket: 'neutral',
  'boy-shorts': 'boy',
  'boy-cap': 'boy',
  'boy-sport': 'boy',
  'girl-dress': 'girl',
  'girl-ponytail': 'girl',
  'girl-dungarees': 'girl',
  'kid-bowl': 'child',
  'kid-hoodie': 'child',
  'kid-beanie': 'child',
};
export const styleFits = (style: PersonStyle, kind: BodyKind): boolean => STYLE_KIND[style] === null || STYLE_KIND[style] === kind;

/** The model a person gets when the city file does not name one. */
export const DEFAULT_STYLE: Record<BodyKind, PersonStyle> = {
  male: 'jointed',
  female: 'casual',
  neutral: 'tunic',
  boy: 'boy-shorts',
  girl: 'girl-dress',
  child: 'kid-bowl',
};

/** Hair and hats (people/hair.ts). An option on top of any model; nothing else depends on it. */
export const HAIR_STYLES = [
  'short', 'long', 'quiff', 'cropped', 'spikes', 'messy', 'bowl', 'jaw', 'bob', 'clip', 'flowing', 'ponytail', 'pigtails', 'bun',
  'cap', 'beanie', 'sunhat',
  'bald',
] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

/** The variants each kind comes in; one is drawn from the seed when the city file names none. */
export const HAIR_FOR: Record<BodyKind, readonly HairStyle[]> = {
  male: ['short', 'quiff', 'long', 'cap', 'beanie', 'bald'],
  female: ['bob', 'flowing', 'ponytail', 'bun', 'cap', 'sunhat'],
  neutral: ['bowl', 'jaw', 'quiff', 'cap', 'beanie'],
  boy: ['cropped', 'spikes', 'messy', 'cap', 'beanie'],
  girl: ['pigtails', 'ponytail', 'clip', 'flowing', 'sunhat'],
  child: ['bowl', 'messy', 'cropped', 'cap', 'beanie'],
};

export interface PersonSpec extends Spawn {
  id: string;
  /** Fixes this person's looks; defaults to one derived from the city seed and the id. */
  seed?: number;
  /** Hair or hat; default one of `HAIR_FOR` for the kind, drawn from the seed. */
  hair?: HairStyle;
  /** Default `male`. */
  kind?: BodyKind;
  /** Default `standing`. */
  pose?: Pose;
  /** Default `DEFAULT_STYLE` for the kind. Most styles fit one kind only. */
  style?: PersonStyle;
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
  /** The streets. When absent, `town` may generate them; with neither there are none. */
  roads?: RoadGraph;
  town?: TownSpec;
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
  if (data.roads !== undefined) errors.push(...validateRoads(data.roads));
  if (data.town !== undefined) errors.push(...validateTown(data.town));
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
      if (p.kind !== undefined && !(BODY_KINDS as readonly unknown[]).includes(p.kind))
        errors.push(`people[${i}].kind: expected one of ${BODY_KINDS.join(', ')}`);
      if (p.pose !== undefined && !(POSES as readonly unknown[]).includes(p.pose))
        errors.push(`people[${i}].pose: expected one of ${POSES.join(', ')}`);
      if (p.style !== undefined && !isPersonStyle(p.style)) errors.push(`people[${i}].style: expected one of ${PERSON_STYLES.join(', ')}`);
      else if (p.style !== undefined && (BODY_KINDS as readonly unknown[]).includes(p.kind ?? 'male') && !styleFits(p.style, (p.kind ?? 'male') as BodyKind))
        errors.push(`people[${i}].style: "${p.style}" is not a style for ${p.kind ?? 'male'} people`);
      if (p.hair !== undefined && !(HAIR_STYLES as readonly unknown[]).includes(p.hair)) errors.push(`people[${i}].hair: expected one of ${HAIR_STYLES.join(', ')}`);
      else if (p.hair !== undefined && (BODY_KINDS as readonly unknown[]).includes(p.kind ?? 'male') && !HAIR_FOR[(p.kind ?? 'male') as BodyKind].includes(p.hair as HairStyle))
        errors.push(`people[${i}].hair: "${p.hair}" is not a hair for ${p.kind ?? 'male'} people`);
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
