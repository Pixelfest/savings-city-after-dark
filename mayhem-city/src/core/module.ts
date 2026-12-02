import type { World } from './world';

/**
 * A feature of the game: ground, people, player, later buildings, cars, rockets, cops…
 * Every feature is a module with this same small shape, so they can all be added, stepped,
 * tested and removed the same way.
 */
export interface GameModule {
  readonly id: string;
  /** Build meshes and physics bodies. Runs once, when the module is added. */
  init?(world: World): void | Promise<void>;
  /** One simulation step, before physics: decide what to do, set forces and targets. */
  update?(dt: number, world: World): void;
  /** One simulation step, after physics: copy physics results to meshes. */
  afterPhysics?(dt: number, world: World): void;
  /** Plain data describing this module's state, for tests (`mc.snapshot()`). */
  snapshot?(): unknown;
  dispose?(world: World): void;
}
