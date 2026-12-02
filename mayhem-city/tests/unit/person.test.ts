import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { buildPerson, personDims, randomLook } from '../../src/people/personModel';

describe('people', () => {
  it('looks are repeatable per seed and vary between seeds', () => {
    expect(randomLook(new Rng(5))).toEqual(randomLook(new Rng(5)));
    const looks = Array.from({ length: 20 }, (_, i) => JSON.stringify(randomLook(new Rng(i))));
    expect(new Set(looks).size).toBe(20);
  });

  it('heights and builds stay human', () => {
    const r = new Rng(3);
    for (let i = 0; i < 200; i++) {
      const l = randomLook(r);
      expect(l.height).toBeGreaterThanOrEqual(1.58);
      expect(l.height).toBeLessThan(1.96);
      expect(l.build).toBeGreaterThanOrEqual(0.85);
      expect(l.build).toBeLessThan(1.25);
    }
  });

  it('a model is made of named parts that can come apart later, and is as tall as its look', () => {
    const look = randomLook(new Rng(11));
    const g = buildPerson(look);
    const names = g.children.map((c) => c.name);
    for (const n of ['head', 'torso', 'armL', 'armR', 'legL', 'legR']) expect(names).toContain(n);
    const d = personDims(look);
    expect(d.headY + d.headR * 1.1).toBeCloseTo(look.height, 1);
    expect(d.eyeY).toBeLessThan(look.height);
  });
});
