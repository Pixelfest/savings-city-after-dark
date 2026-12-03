import * as THREE from 'three';
import { DETAIL_LEVELS, isDetailLevel, type DetailLevel } from '../core/detail';
import { round } from '../core/math';
import type { Projection, ViewMode } from '../game/cameraRig';
import type { Game } from '../game/game';
import { zoneOf } from '../people/anatomy';
import type { Side, Zone } from '../people/damage';
import type { GoreModule } from '../people/gore';
import type { JointSnapshot, PersonSnapshot } from '../people/people';
import type { PlayerIntent } from '../player/player';
import { idleIntent } from '../player/player';
import { SCENARIOS } from '../scenarios';

/**
 * `window.mc`: how tests and agents drive the game. Open a scenario with `?paused=1`, then step
 * the simulation yourself so every run is the same:
 *
 *   mc.setInput({ forward: 1 }); mc.wait(2); mc.snapshot().player
 */
export interface MayhemTestApi {
  ready: true;
  scenario: string;
  seed: number;
  scenarios(): { id: string; title: string; description: string }[];
  pause(): void;
  resume(): void;
  setTimeScale(scale: number): void;
  /** Run n simulation steps now (also while paused). Returns the simulation time. */
  step(n?: number): number;
  /** Run steps until `seconds` of simulation time have passed. Returns the simulation time. */
  wait(seconds: number): number;
  /** Drive the player; the keyboard is ignored until clearInput(). `facing` in degrees. */
  setInput(input: Partial<PlayerIntent> & { facing?: number }): void;
  clearInput(): void;
  teleport(x: number, z: number, facing?: number): void;
  /** Look at this heading (degrees, 0 = north) and angle up (+) or down, in degrees. */
  aim(facing: number, pitch?: number): void;
  /** Pull the trigger once; the shot happens in the next simulation step. */
  fire(): void;
  reload(): void;
  /**
   * Aim at that part of someone, as they are now, and pull the trigger; step to let it happen.
   * Throws when they no longer have it.
   */
  shoot(id: string, zone: Zone, side?: Side): void;
  /** Ids of the people you can target, in the order of the city file. */
  targets(): string[];
  /** One person by id, as they are now (position, facing, kind, pose). Throws on an unknown id. */
  target(id: string): PersonSnapshot;
  /** Joint angles of one person (to check the walk animation). */
  joints(id: string): JointSnapshot;
  view(mode?: ViewMode): ViewMode;
  projection(p?: Projection): Projection;
  detail(level?: DetailLevel): DetailLevel;
  grid(on?: boolean): boolean;
  /** The derived town (blocks, lots, front doors), or null without streets. */
  town(): Game['roads']['town'];
  /** How the last frame was drawn: people in full, as boxes and outside the view, and the renderer's counts. */
  drawing(): { full: number; simple: number; hidden: number; drawCalls: number; triangles: number };
  /** Draw a frame now (before a screenshot while paused). */
  render(): void;
  snapshot(): WorldSnapshot;
  /** Errors caught in the frame loop. */
  errors: string[];
  /** The game itself, for debugging (scene, physics, modules). Tests should prefer the calls above. */
  game: Game;
}

export interface WorldSnapshot {
  scenario: string;
  seed: number;
  time: number;
  frame: number;
  timeScale: number;
  paused: boolean;
  detail: DetailLevel;
  camera: { mode: ViewMode; projection: Projection; x: number; y: number; z: number };
  player: ReturnType<Game['player']['snapshot']>;
  people: ReturnType<Game['people']['snapshot']>;
  pistol: ReturnType<Game['pistol']['snapshot']>;
  gore: ReturnType<GoreModule['snapshot']>;
  physics: { bodies: number; colliders: number };
  roads: ReturnType<Game['roads']['snapshot']>;
}

declare global {
  interface Window {
    mc?: MayhemTestApi;
    /** Set when the game failed to start. */
    mcFatal?: string;
  }
}

export function createTestApi(game: Game): MayhemTestApi {
  const clock = game.world.clock;
  return {
    ready: true,
    scenario: game.scenario.id,
    seed: game.world.seed,
    errors: game.errors,
    game,
    scenarios: () => SCENARIOS.map(({ id, title, description }) => ({ id, title, description })),
    pause: () => void (clock.paused = true),
    resume: () => void (clock.paused = false),
    setTimeScale: (s) => clock.setTimeScale(s),
    step(n = 1) {
      game.step(Math.max(0, Math.floor(n)));
      return clock.time;
    },
    wait(seconds) {
      game.step(Math.max(0, Math.round(seconds / clock.step)));
      return clock.time;
    },
    setInput(input) {
      game.inputOverride = true;
      const { facing, ...intent } = input;
      game.player.intent = { ...game.player.intent, ...intent };
      if (facing !== undefined) game.player.yaw = (-facing * Math.PI) / 180;
    },
    clearInput() {
      game.inputOverride = false;
      game.player.intent = idleIntent();
    },
    teleport(x, z, facing) {
      game.player.teleport(x, z, facing);
      game.render();
    },
    aim(facing, pitch = 0) {
      game.player.yaw = (-facing * Math.PI) / 180;
      game.rig.fpsPitch = (pitch * Math.PI) / 180;
      game.render();
    },
    fire: () => game.pistol.pull(),
    reload: () => game.pistol.reload(),
    shoot(id, zone, side = 'L') {
      const model = game.people.posed(game.people.byId(id));
      // The biggest part of that zone is the easiest to hit.
      let best: THREE.Mesh | null = null;
      const size = (m: THREE.Mesh) => m.scale.x * m.scale.y * m.scale.z;
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.name === 'stump' || mesh.name === 'skirt' || mesh.name === 'hem') return;
        const at = zoneOf(mesh);
        if (at.zone !== zone || (zone !== 'head' && zone !== 'torso' && at.side !== side)) return;
        if (!best || size(mesh) > size(best)) best = mesh;
      });
      if (!best) throw new Error(`"${id}" has no ${zone} ${side}`);
      const target = new THREE.Box3().setFromObject(best).getCenter(new THREE.Vector3());
      const way = target.sub(game.player.eyePosition(new THREE.Vector3()));
      game.player.yaw = Math.atan2(-way.x, -way.z);
      game.rig.fpsPitch = Math.atan2(way.y, Math.hypot(way.x, way.z));
      game.pistol.pull();
    },
    targets: () => game.people.people.map((p) => p.id),
    target: (id) => game.people.describe(game.people.byId(id)),
    joints: (id) => game.people.joints(id),
    view(mode) {
      if (mode) game.setView(mode);
      return game.rig.mode;
    },
    projection(p) {
      if (p) {
        game.rig.projection = p;
        game.render();
      }
      return game.rig.projection;
    },
    detail(level) {
      if (level !== undefined) {
        if (!isDetailLevel(level)) throw new Error(`Detail must be one of ${DETAIL_LEVELS.join(', ')}`);
        game.setDetail(level);
      }
      return game.detail;
    },
    grid(on) {
      if (on !== undefined) game.ground.grid.visible = on;
      return game.ground.grid.visible;
    },
    drawing: () => ({ ...game.people.batches.counts(), drawCalls: game.renderer.gl.info.render.calls, triangles: game.renderer.gl.info.render.triangles }),
    town: () => game.roads.town,
    render: () => game.render(),
    snapshot() {
      const cam = game.rig.state();
      return {
        scenario: game.scenario.id,
        seed: game.world.seed,
        time: round(clock.time),
        frame: clock.frame,
        timeScale: clock.timeScale,
        paused: clock.paused,
        detail: game.detail,
        camera: { ...cam, x: round(cam.x, 2), y: round(cam.y, 2), z: round(cam.z, 2) },
        player: game.player.snapshot(),
        people: game.people.snapshot(),
        roads: game.roads.snapshot(),
        pistol: game.pistol.snapshot(),
        gore: game.world.get<GoreModule>('gore').snapshot(),
        physics: { bodies: game.world.physics.bodies.len(), colliders: game.world.physics.colliders.len() },
      };
    },
  };
}
