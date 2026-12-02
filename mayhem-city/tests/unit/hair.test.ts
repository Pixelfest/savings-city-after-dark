import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BODY_KINDS, DEFAULT_STYLE, HAIR_FOR, HAIR_STYLES, validateCity } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { buildPerson, randomLook } from '../../src/people/personModel';

/** Every mesh and joint that is not hair or a hat: name, place and size. */
function body(g: THREE.Object3D): string[] {
  const out: string[] = [];
  const walk = (o: THREE.Object3D) => {
    if (o.name === 'headgear') return;
    out.push(`${o.name} ${[...o.position.toArray(), ...o.scale.toArray()].map((v) => v.toFixed(4)).join()}`);
    o.children.forEach(walk);
  };
  walk(g);
  return out;
}

describe('hair and hats', () => {
  it('every kind has a few, and every one is used by some kind', () => {
    for (const kind of BODY_KINDS) expect(new Set(HAIR_FOR[kind]).size, kind).toBeGreaterThanOrEqual(5);
    expect(new Set(BODY_KINDS.flatMap((k) => HAIR_FOR[k]))).toEqual(new Set(HAIR_STYLES));
  });

  it.each(BODY_KINDS)('%s: the body is the same whatever is on the head', (kind) => {
    const look = randomLook(new Rng(29129), kind, DEFAULT_STYLE[kind]);
    const models = HAIR_FOR[kind].map((hairStyle) => buildPerson({ ...look, hairStyle }, 'walking'));
    for (const [i, g] of models.entries()) {
      expect(body(g), HAIR_FOR[kind][i]).toEqual(body(models[0]));
      expect(g.getObjectByName('headgear'), HAIR_FOR[kind][i]).toBeDefined();
      const top = new THREE.Box3().setFromObject(g, true).max.y;
      expect(Math.abs(top - look.height), HAIR_FOR[kind][i]).toBeLessThan(0.12);
    }
  });

  it('the seed picks different ones, and a city file can name one that suits the kind', () => {
    for (const kind of BODY_KINDS) {
      const drawn = new Set(Array.from({ length: 80 }, (_, i) => randomLook(new Rng(i), kind).hairStyle));
      expect(drawn.size, kind).toBeGreaterThanOrEqual(4);
    }
    const city = { format: 'mayhem-city', version: 1, name: 'x', seed: 1, ground: { size: 50 }, player: { x: 0, z: 0, facing: 0 } };
    expect(validateCity({ ...city, people: [{ id: 'a', x: 0, z: 0, facing: 0, hair: 'cap' }] })).toEqual([]);
    expect(validateCity({ ...city, people: [{ id: 'a', x: 0, z: 0, facing: 0, hair: 'pigtails' }] })).toEqual([
      'people[0].hair: "pigtails" is not a hair for male people',
    ]);
  });
});
