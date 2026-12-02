/**
 * The one simulation clock. Everything that happens in the world (physics, people, cars,
 * explosions, particles) advances in its steps, so pausing, slow motion and tests work for all
 * of it at once.
 *
 * Rule: game code never reads real time (performance.now, Date.now) or Math.random. It gets `dt`
 * from the clock and random numbers from `world.rng`. Only `src/game/loop.ts` reads real time.
 *
 * Slow motion uses smaller steps (baseStep × timeScale) instead of fewer steps, so it stays
 * smooth. Tests use `step()` / `tick()` directly and never depend on real time.
 */
export const BASE_STEP = 1 / 60;
export const MAX_TIME_SCALE = 4;
/** The [ / ] keys walk through these. */
export const TIME_SCALES = [0.05, 0.1, 0.25, 0.5, 1, 2, 4] as const;
/** Longest real frame the clock catches up on (a hidden tab, a breakpoint). */
const MAX_REAL_DT = 0.1;
/** Smallest step size, relative to the base step. */
const MIN_STEP_FACTOR = 1 / 64;

export class SimClock {
  /** Simulation seconds since the start. */
  time = 0;
  /** Steps since the start. */
  frame = 0;
  paused = false;
  private scale = 1;
  private acc = 0;

  constructor(
    readonly baseStep = BASE_STEP,
    readonly maxStepsPerFrame = 8,
  ) {}

  get timeScale(): number {
    return this.scale;
  }

  setTimeScale(scale: number): void {
    if (!Number.isFinite(scale)) return;
    this.scale = Math.min(MAX_TIME_SCALE, Math.max(0, scale));
  }

  /** Size of the next step in simulation seconds. */
  get step(): number {
    return this.baseStep * Math.min(1, Math.max(this.scale, MIN_STEP_FACTOR));
  }

  /** Feed the real seconds since the last frame; returns how many steps to run now. */
  advance(realDt: number): number {
    if (this.paused || this.scale === 0) {
      this.acc = 0;
      return 0;
    }
    this.acc += Math.min(Math.max(realDt, 0), MAX_REAL_DT) * this.scale;
    const step = this.step;
    let n = Math.floor(this.acc / step + 1e-9);
    if (n > this.maxStepsPerFrame) {
      // Too slow to keep up: drop the backlog instead of spiralling.
      n = this.maxStepsPerFrame;
      this.acc = 0;
    } else {
      this.acc = Math.max(0, this.acc - n * step);
    }
    return n;
  }

  /** Advance the clock by one step; returns that step's dt. */
  tick(): number {
    const dt = this.step;
    this.time += dt;
    this.frame++;
    return dt;
  }
}

/** The next time scale on the ladder, slower (dir -1) or faster (dir +1). */
export function nextTimeScale(current: number, dir: 1 | -1): number {
  const list = TIME_SCALES as readonly number[];
  if (dir > 0) return list.find((s) => s > current + 1e-9) ?? list[list.length - 1];
  for (let i = list.length - 1; i >= 0; i--) if (list[i] < current - 1e-9) return list[i];
  return list[0];
}
