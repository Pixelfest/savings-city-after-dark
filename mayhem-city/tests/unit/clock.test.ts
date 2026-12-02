import { describe, expect, it } from 'vitest';
import { BASE_STEP, SimClock, nextTimeScale } from '../../src/core/clock';

describe('SimClock', () => {
  it('runs one base step per 1/60 s of real time', () => {
    const c = new SimClock();
    expect(c.advance(1 / 60)).toBe(1);
    expect(c.tick()).toBeCloseTo(BASE_STEP);
    expect(c.frame).toBe(1);
  });

  it('runs several steps when real time is faster than the steps (fast forward)', () => {
    const c = new SimClock();
    c.setTimeScale(2);
    expect(c.advance(1 / 60)).toBe(2);
  });

  it('uses smaller steps in slow motion, so it stays smooth', () => {
    const c = new SimClock();
    c.setTimeScale(0.25);
    expect(c.step).toBeCloseTo(BASE_STEP * 0.25);
    expect(c.advance(1 / 60)).toBe(1);
    let t = 0;
    for (let i = 0; i < 60; i++) {
      const n = c.advance(1 / 60);
      for (let k = 0; k < n; k++) t += c.tick();
    }
    expect(t).toBeCloseTo(0.25, 2); // one real second → a quarter simulated second
  });

  it('does nothing while paused or at time scale 0', () => {
    const c = new SimClock();
    c.paused = true;
    expect(c.advance(1)).toBe(0);
    c.paused = false;
    c.setTimeScale(0);
    expect(c.advance(1)).toBe(0);
  });

  it('caps the steps per frame and drops the backlog', () => {
    const c = new SimClock(BASE_STEP, 8);
    c.setTimeScale(4);
    expect(c.advance(10)).toBe(8);
    expect(c.advance(0)).toBe(0);
  });

  it('clamps the time scale', () => {
    const c = new SimClock();
    c.setTimeScale(100);
    expect(c.timeScale).toBe(4);
    c.setTimeScale(-1);
    expect(c.timeScale).toBe(0);
    c.setTimeScale(Number.NaN);
    expect(c.timeScale).toBe(0);
  });

  it('walks the time-scale ladder', () => {
    expect(nextTimeScale(1, -1)).toBe(0.5);
    expect(nextTimeScale(1, 1)).toBe(2);
    expect(nextTimeScale(0.05, -1)).toBe(0.05);
    expect(nextTimeScale(4, 1)).toBe(4);
    expect(nextTimeScale(0.2, 1)).toBe(0.25);
  });
});
