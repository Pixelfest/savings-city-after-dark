/** The pistol's ammunition and timing, on simulation time. No DOM, no three.js. */
export const MAG_SIZE = 15;
/** Shortest time between two shots, in seconds. */
export const SHOT_INTERVAL = 0.12;
export const RELOAD_TIME = 1.6;

export class Magazine {
  rounds = MAG_SIZE;
  /** Seconds until the next shot is possible. */
  cooldown = 0;
  /** Seconds left of the running reload; 0 when not reloading. */
  reloadLeft = 0;

  get reloading(): boolean {
    return this.reloadLeft > 0;
  }

  /** How far the running reload is, 0…1 (0 when not reloading). */
  get progress(): number {
    return this.reloading ? 1 - this.reloadLeft / RELOAD_TIME : 0;
  }

  get ready(): boolean {
    return !this.reloading && this.cooldown <= 0 && this.rounds > 0;
  }

  update(dt: number): void {
    // The epsilon keeps rounding from adding a step to an interval that is a whole number of steps.
    this.cooldown = this.cooldown - dt > 1e-9 ? this.cooldown - dt : 0;
    if (!this.reloading) return;
    this.reloadLeft -= dt;
    if (this.reloadLeft > 1e-9) return;
    this.reloadLeft = 0;
    this.rounds = MAG_SIZE;
  }

  /** Take one round, if a shot is possible. The last one starts a reload. */
  fire(): boolean {
    if (!this.ready) return false;
    this.rounds--;
    this.cooldown = SHOT_INTERVAL;
    if (this.rounds === 0) this.reload();
    return true;
  }

  /** Start a reload, also with rounds left or a full magazine. Not when one is running. */
  reload(): boolean {
    if (this.reloading) return false;
    this.reloadLeft = RELOAD_TIME;
    return true;
  }
}
