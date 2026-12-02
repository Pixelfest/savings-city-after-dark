import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { BODY_KINDS, PERSON_STYLES, STYLE_KIND, type BodyKind } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { applyPose, buildPerson, personDims, randomLook } from '../../src/people/personModel';

const child: [number, number] = [1.05, 1.35];
const HEIGHTS: Record<BodyKind, [number, number]> = { male: [1.66, 1.94], female: [1.5, 1.82], neutral: [1.58, 1.88], boy: child, girl: child, child };
const kinds = BODY_KINDS;

/** Rotation.x of a named joint, e.g. the left hip. */
function jointX(g: THREE.Object3D, name: string): number {
  const found = g.getObjectByName(name);
  if (!found) throw new Error(`no ${name}`);
  return found.rotation.x;
}

describe('people', () => {
  it('looks are repeatable per seed and vary between seeds', () => {
    expect(randomLook(new Rng(5))).toEqual(randomLook(new Rng(5)));
    const looks = Array.from({ length: 20 }, (_, i) => JSON.stringify(randomLook(new Rng(i))));
    expect(new Set(looks).size).toBe(20);
  });

  it('heights and builds stay human, per body kind', () => {
    for (const kind of kinds) {
      const r = new Rng(3);
      const [lo, hi] = HEIGHTS[kind];
      for (let i = 0; i < 200; i++) {
        const l = randomLook(r, kind);
        expect(l.kind).toBe(kind);
        expect(l.height).toBeGreaterThanOrEqual(lo);
        expect(l.height).toBeLessThan(hi);
        expect(l.build).toBeGreaterThanOrEqual(0.85);
        expect(l.build).toBeLessThan(1.25);
      }
    }
  });

  it('a model is made of named parts that can come apart later, and is as tall as its look', () => {
    for (const kind of kinds) {
      const look = randomLook(new Rng(11), kind);
      const g = buildPerson(look);
      for (const n of ['head', 'torso', 'armL', 'armR', 'legL', 'legR', 'handL', 'shoeR']) expect(g.getObjectByName(n)).toBeDefined();
      const d = personDims(look);
      expect(d.headY + d.headR * 1.1).toBeCloseTo(look.height, 1);
      expect(d.eyeY).toBeLessThan(look.height);
    }
  });

  it('the classic woman has a skirt, a child has a bigger head for its height', () => {
    expect(buildPerson(randomLook(new Rng(2), 'female')).getObjectByName('skirt')).toBeDefined();
    expect(buildPerson(randomLook(new Rng(2), 'male')).getObjectByName('skirt')).toBeUndefined();
    const child = randomLook(new Rng(2), 'child');
    const adult = randomLook(new Rng(2), 'male');
    expect(personDims(child).headR / child.height).toBeGreaterThan(personDims(adult).headR / adult.height);
  });

  it('with the same seed, the neutral adult is shorter than the man and taller than the woman', () => {
    for (let seed = 0; seed < 100; seed++) {
      const height = (kind: BodyKind) => randomLook(new Rng(seed), kind).height;
      expect(height('neutral')).toBeLessThan(height('male'));
      expect(height('neutral')).toBeGreaterThan(height('female'));
    }
  });

  it('every child option has child proportions, not those of a small adult', () => {
    const adult = randomLook(new Rng(2), 'male', 'jointed');
    const man = personDims(adult);
    for (const style of PERSON_STYLES) {
      const kind = STYLE_KIND[style];
      if (kind !== 'boy' && kind !== 'girl' && kind !== 'child') continue;
      const look = randomLook(new Rng(2), kind, style);
      const d = personDims(look);
      expect(d.headR / look.height, style).toBeGreaterThan((man.headR / adult.height) * 1.2);
      expect(d.legH / look.height, style).toBeLessThan(man.legH / adult.height);
    }
  });

  it('standing keeps the limbs straight; walking swings the legs and opposite arms', () => {
    const look = randomLook(new Rng(4), 'female');
    const stand = buildPerson(look, 'standing');
    expect(jointX(stand, 'hipL')).toBe(0);
    expect(jointX(stand, 'shoulderR')).toBe(0);
    const walk = buildPerson(look, 'walking');
    expect(jointX(walk, 'hipL')).toBeGreaterThan(0.2);
    expect(jointX(walk, 'hipR')).toBeLessThan(-0.2);
    expect(jointX(walk, 'shoulderL')).toBeLessThan(-0.2); // left arm back while the left leg is forward
    applyPose(walk, 'standing');
    expect(jointX(walk, 'hipL')).toBe(0);
  });
});
