import { describe, expect, it } from 'vitest';
import { MAG_SIZE, Magazine, RELOAD_TIME, SHOT_INTERVAL } from '../../src/weapon/magazine';

const wait = (m: Magazine, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) m.update(1 / 60);
};

describe('the pistol magazine', () => {
  it('fires 15 rounds, then reloads by itself', () => {
    const m = new Magazine();
    expect(MAG_SIZE).toBe(15);
    for (let i = 0; i < 15; i++) {
      expect(m.reloading).toBe(false);
      expect(m.fire()).toBe(true);
      wait(m, SHOT_INTERVAL + 0.05);
    }
    expect(m.rounds).toBe(0);
    expect(m.reloading).toBe(true);
    expect(m.fire()).toBe(false);
    wait(m, RELOAD_TIME);
    expect(m.reloading).toBe(false);
    expect(m.rounds).toBe(15);
  });

  it('does not fire faster than the shot interval', () => {
    const m = new Magazine();
    expect(m.fire()).toBe(true);
    expect(m.fire()).toBe(false);
    wait(m, SHOT_INTERVAL + 0.02);
    expect(m.fire()).toBe(true);
    expect(m.rounds).toBe(13);
  });

  it('reloads on request, even when full, but not when already reloading', () => {
    const m = new Magazine();
    expect(m.reload()).toBe(true);
    wait(m, RELOAD_TIME);
    m.fire();
    expect(m.reload()).toBe(true);
    wait(m, RELOAD_TIME / 2);
    expect(m.reload()).toBe(false);
    expect(m.progress).toBeCloseTo(0.5, 1);
    wait(m, RELOAD_TIME / 2);
    expect(m.rounds).toBe(15);
  });
});
