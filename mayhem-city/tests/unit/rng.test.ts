import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';

const seq = (r: Rng, n = 5) => Array.from({ length: n }, () => r.next());

describe('Rng', () => {
  it('gives the same sequence for the same seed', () => {
    expect(seq(new Rng(42))).toEqual(seq(new Rng(42)));
    expect(seq(new Rng(42))).not.toEqual(seq(new Rng(43)));
  });

  it('stays in range', () => {
    const r = new Rng(1);
    for (let i = 0; i < 1000; i++) {
      const f = r.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const n = r.int(3, 5);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(5);
    }
  });

  it('forks independent, repeatable streams', () => {
    const a = new Rng(7).fork('person:1');
    const b = new Rng(7).fork('person:1');
    const c = new Rng(7).fork('person:2');
    expect(seq(a)).toEqual(seq(b));
    expect(seq(new Rng(7).fork('person:1'))).not.toEqual(seq(c));
  });

  it('a fork does not use up numbers from its parent', () => {
    const a = new Rng(9);
    const b = new Rng(9);
    a.fork('x');
    expect(a.next()).toBe(b.next());
  });
});
