import type { Game } from '../game/game';
import type { Projection, ViewMode } from '../game/cameraRig';

/**
 * Test scenarios: a city file plus optional setup. Open one with `?scenario=<id>`. Every feature
 * adds the scenarios that show it working (and breaking), so agents and people can test it
 * without playing the whole game.
 */
export interface Scenario {
  id: string;
  title: string;
  description: string;
  /** Name of the file in public/cities/ (without .json). */
  city: string;
  view?: ViewMode;
  projection?: Projection;
  /** Runs after the world is built, before the first frame. */
  setup?(game: Game): void | Promise<void>;
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'empty',
    title: 'Empty field',
    description: 'You and one other person on an empty field, 6 m apart, facing each other. Nothing moves except you.',
    city: 'empty',
  },
];

export const DEFAULT_SCENARIO = 'empty';

export function getScenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown scenario "${id}". Known: ${SCENARIOS.map((x) => x.id).join(', ')}`);
  return s;
}
