import * as THREE from 'three';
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
    description:
      'You on an empty field, and a row of people 6 m north of you, facing you: a man, a woman and a child, each standing and walking (ids man-standing, man-walking, woman-standing, woman-walking, child-standing, child-walking). The walking ones walk on the spot; nobody leaves their place except you.',
    city: 'empty',
  },
  {
    id: 'shooting-range',
    title: 'Shooting range',
    description:
      'First person with the handgun, people standing 5, 10, 20 and 40 m ahead (ids target-5, target-10, target-20, target-40) and one walking on the spot. Click to capture the mouse, left click shoots, right click reloads.',
    city: 'shooting-range',
    view: 'fps',
  },
  {
    id: 'wounds',
    title: 'Wounds',
    description:
      'First person with the handgun and a row of people 7 m ahead: man, woman, neutral adult, the classic man, another man and woman, and a child (ids man, woman, neutral, classic, man-2, woman-2, child). Head kills, two in the body kill, an arm or hand off: panic; a leg or foot off: crawl; two parts off: dead. The child cannot be wounded.',
    city: 'wounds',
    view: 'fps',
  },
  {
    id: 'man-styles',
    title: 'Man models',
    description:
      'The man in four models side by side, each standing (seen from the front) and walking on the spot (seen from the side): classic, A jointed, B soft, C cartoon. Ids man-<style>-standing and man-<style>-walking.',
    city: 'man-styles',
    setup: (game) => compare(game, ['classic', 'A \u00b7 jointed', 'B \u00b7 soft', 'C \u00b7 cartoon']),
  },
  {
    id: 'woman-styles',
    title: 'Woman options',
    description:
      'The woman is option 1. Three options for the woman next to man A for size, each standing (facing you) and walking on the spot (side-on): 1 casual, 2 dress, 3 sporty. Ids woman-<option>-standing and woman-<option>-walking, and man-standing / man-walking.',
    city: 'woman-styles',
    setup: (game) => compare(game, ['man A', '1 \u00b7 casual', '2 \u00b7 dress', '3 \u00b7 sporty']),
  },
  {
    id: 'neutral-styles',
    title: 'Neutral adult options',
    description:
      'Man A and the woman for size, then three options for the neutral adult, each standing (facing you) and walking on the spot (side-on): 1 hoodie, 2 tunic, 3 jacket. Ids neutral-<option>-standing and -walking.',
    city: 'neutral-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 hoodie', '2 \u00b7 tunic', '3 \u00b7 jacket']),
  },
  {
    id: 'boy-styles',
    title: 'Boy options',
    description:
      'Man A and the woman for size, then three options for the boy: 1 shorts, 2 cap, 3 sport. Ids boy-<option>-standing and -walking.',
    city: 'boy-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 shorts', '2 \u00b7 cap', '3 \u00b7 sport']),
  },
  {
    id: 'girl-styles',
    title: 'Girl options',
    description:
      'Man A and the woman for size, then three options for the girl: 1 dress, 2 ponytail, 3 dungarees. Ids girl-<option>-standing and -walking.',
    city: 'girl-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 dress', '2 \u00b7 ponytail', '3 \u00b7 dungarees']),
  },
  {
    id: 'child-styles',
    title: 'Neutral child options',
    description:
      'Man A and the woman for size, then three options for the neutral child: 1 bowl cut, 2 hoodie, 3 beanie. Ids kid-<option>-standing and -walking.',
    city: 'child-styles',
    setup: (game) => compare(game, ['size', '1 \u00b7 bowl', '2 \u00b7 hoodie', '3 \u00b7 beanie']),
  },
  {
    id: 'hair-and-hats',
    title: 'Hair and hats',
    description:
      'Each chosen model with every hair and hat it comes in, one row per kind, from the front row back: neutral child, girl, boy, woman, neutral adult, man. Ids <kind>-<hair>, for example female-sunhat.',
    city: 'hair-and-hats',
    setup: (game) => {
      game.rig.distance = 16;
      game.rig.pitch = (40 * Math.PI) / 180;
      game.rig.target.set(0, 0.5, -10.5);
      game.rig.placeTop();
    },
  },
  {
    id: 'town-voronoi',
    title: 'Old town streets',
    description:
      'A generated old town: streets with sidewalks, centre lines and zebra crossings, about 100 lots, a square and three parks. You start on a street beside the square. Add &seed=2 (or any number) for another town.',
    city: 'town-voronoi',
    setup: (game) => {
      game.ground.grid.visible = false;
      const spot = game.roads.viewpoint();
      if (spot) game.player.teleport(spot.x, spot.z, spot.facing);
      game.rig.distance = 420;
      game.rig.pitch = (72 * Math.PI) / 180;
      game.rig.target.set(0, 0, 0);
      game.rig.placeTop();
    },
  },
  {
    id: 'crowd-300',
    title: 'Crowd of 300',
    description: '225 adults (75 men, 75 women, 75 neutral) and 75 children (25 boys, 25 girls, 25 neutral) north of you, about half of them walking on the spot. A speed check.',
    city: 'crowd-300',
    setup: (game) => overview(game, -17, 38),
  },
  {
    id: 'crowd-600',
    title: 'Crowd of 600',
    description: '450 adults (150 men, 150 women, 150 neutral) and 150 children (50 boys, 50 girls, 50 neutral) north of you, about half of them walking on the spot. A speed check.',
    city: 'crowd-600',
    setup: (game) => overview(game, -27, 55),
  },
  {
    id: 'crowd-4000',
    title: 'Crowd of 4000',
    description:
      'The size the game aims for (4008, to split evenly): 3006 adults and 1002 children, genders equal, about half walking. Slow to load. A speed check: zoom, pan and turn.',
    city: 'crowd-4000',
    setup: (game) => overview(game, -30, 55),
  },
];

/** Look at a whole crowd: from `distance` metres, at the ground `z` metres south of the origin. */
function overview(game: Game, z: number, distance: number): void {
  game.rig.distance = distance;
  game.rig.pitch = (36 * Math.PI) / 180;
  game.rig.target.set(0, 0, z);
  game.rig.placeTop();
}

/** Name the four standing/walking pairs of a comparison city and frame them. */
function compare(game: Game, names: readonly string[]): void {
  [-5.15, -1.75, 1.65, 5.05].forEach((x, i) => game.world.scene.add(label(names[i], x, 2.35, -6)));
  game.rig.distance = 9;
  game.rig.pitch = (17 * Math.PI) / 180;
  game.rig.target.set(0, 0.9, -6);
  game.rig.placeTop();
}

/** A name floating above a spot in the world. */
function label(text: string, x: number, y: number, z: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const c = canvas.getContext('2d')!;
  c.fillStyle = 'rgba(0, 0, 0, 0.55)';
  c.fillRect(0, 0, 256, 64);
  c.fillStyle = '#fff';
  c.font = 'bold 34px system-ui, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, 128, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
  sprite.position.set(x, y, z);
  sprite.scale.set(1.6, 0.4, 1);
  return sprite;
}

export const DEFAULT_SCENARIO = 'empty';

export function getScenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown scenario "${id}". Known: ${SCENARIOS.map((x) => x.id).join(', ')}`);
  return s;
}
