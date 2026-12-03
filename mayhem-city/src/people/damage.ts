import type { BodyKind } from '../core/city';

/**
 * What a bullet does to a person. This is the only place the rules are written down: every model
 * and style goes through it. No three.js, so it is easy to read and test.
 *
 *   head              dead
 *   torso (with hips) the first hit wounds, the second kills
 *   arm or leg part   blown off from there down
 *   two parts off     dead
 *   a leg part off    falls and crawls away
 *   an arm part off,
 *   or a torso hit    panics and runs
 *
 * Children are never wounded; shooting near them only makes them run.
 */
export const ZONES = ['head', 'torso', 'upperArm', 'forearm', 'hand', 'thigh', 'shin', 'foot'] as const;
export type Zone = (typeof ZONES)[number];
export type Side = 'L' | 'R';

export const ARM_ZONES: readonly Zone[] = ['upperArm', 'forearm', 'hand'];
export const LEG_ZONES: readonly Zone[] = ['thigh', 'shin', 'foot'];

export const TORSO_HITS_TO_KILL = 2;
export const PARTS_LOST_TO_KILL = 2;

/** A part that was shot off: from that point of that limb down. */
export interface Loss {
  zone: Zone;
  side: Side;
}

export interface Health {
  torsoHits: number;
  lost: Loss[];
  dead: boolean;
}

/** How someone is doing: `panic` runs, `crawl` drags themselves away. */
export type Condition = 'fine' | 'panic' | 'crawl' | 'dead';

export const healthy = (): Health => ({ torsoHits: 0, lost: [], dead: false });

const CHILDREN: readonly BodyKind[] = ['boy', 'girl', 'child'];
export const canBeWounded = (kind: BodyKind): boolean => !CHILDREN.includes(kind);

export const severs = (zone: Zone): boolean => ARM_ZONES.includes(zone) || LEG_ZONES.includes(zone);

/**
 * Take one bullet in `zone`; changes `health`. `side` matters for limbs only. The caller removes
 * the part from the model (anatomy.ts) and only passes zones that are still there.
 */
export function takeHit(health: Health, zone: Zone, side: Side): Condition {
  if (zone === 'head') health.dead = true;
  else if (zone === 'torso') health.torsoHits++;
  else health.lost.push({ zone, side });
  if (health.torsoHits >= TORSO_HITS_TO_KILL || health.lost.length >= PARTS_LOST_TO_KILL) health.dead = true;
  return condition(health);
}

export function condition(health: Health): Condition {
  if (health.dead) return 'dead';
  if (health.lost.some((l) => LEG_ZONES.includes(l.zone))) return 'crawl';
  return health.lost.length || health.torsoHits ? 'panic' : 'fine';
}
