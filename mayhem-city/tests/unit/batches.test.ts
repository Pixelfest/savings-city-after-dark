import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { PeopleBatches, type Drawn } from '../../src/people/batches';
import { applyWalk, buildPerson, randomLook } from '../../src/people/personModel';

/** A row of people `gap` metres apart going north from the origin, every third one walking. */
function crowd(n: number, gap = 1): Drawn[] {
  return Array.from({ length: n }, (_, i): Drawn => {
    const look = randomLook(new Rng(i + 1), i % 2 ? 'female' : 'male', i % 2 ? 'casual' : 'jointed');
    const pose = i % 3 === 0 ? 'walking' : 'standing';
    const mesh = buildPerson(look, pose);
    mesh.position.set(0, 0, -i * gap);
    return { mesh, look, pose, phase: 0.9 };
  });
}

function drawn(people: Drawn[]): PeopleBatches {
  const batches = new PeopleBatches();
  for (const p of people) batches.add(p);
  return batches;
}

/** Every instance that shows something, as a rounded matrix and colour, in a fixed order. */
function instances(batches: PeopleBatches): string[] {
  const out: string[] = [];
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  for (const mesh of batches.group.children as THREE.InstancedMesh[]) {
    if (!mesh.visible) continue;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      if (m.determinant() === 0) continue;
      mesh.getColorAt(i, c);
      out.push(`${mesh.name} ${m.elements.map((v) => v.toFixed(3)).join()} ${c.getHexString()}`);
    }
  }
  return out.sort();
}

const meshes = (p: Drawn) => {
  let n = 0;
  p.mesh.traverse((o) => void (n += (o as THREE.Mesh).isMesh ? 1 : 0));
  return n;
};
const at = (z: number) => new THREE.Vector3(0, 2, z);
const NEAR = at(0);

describe('people batches', () => {
  it('needs no more batches for 200 people than for 20', () => {
    const batchesFor = (n: number) => {
      const b = drawn(crowd(n));
      b.sync(NEAR, 1000);
      return b.group.children.length;
    };
    expect(batchesFor(200)).toBe(batchesFor(20));
    expect(batchesFor(200)).toBeLessThan(40);
  });

  it('draws every part of a near person, and a few boxes for a far one', () => {
    const people = crowd(10, 10); // at 0, 10 … 90 m
    const b = drawn(people);
    b.sync(NEAR, 35);
    expect(b.counts()).toEqual({ full: 4, simple: 6 });
    const shown = instances(b);
    expect(shown.filter((s) => s.startsWith('near'))).toHaveLength(people.slice(0, 4).reduce((n, p) => n + meshes(p), 0));
    const far = shown.filter((s) => s.startsWith('far')).length;
    expect(far).toBeGreaterThanOrEqual(6 * 7);
    expect(far).toBeLessThanOrEqual(6 * 8);
  });

  it('after the camera has moved around, shows the same as drawn from scratch', () => {
    const people = crowd(30, 4);
    const moved = drawn(people);
    for (const z of [0, -40, -90, -20, -110, -55]) {
      for (const p of people) if (p.pose === 'walking') p.phase += 0.3;
      moved.sync(at(z), 25);
    }
    const fresh = drawn(people);
    fresh.sync(at(-55), 25);
    expect(moved.counts()).toEqual(fresh.counts());
    expect(instances(moved)).toEqual(instances(fresh));
  });

  it('moves walkers when their phase changes, near and far', () => {
    for (const distance of [1000, 0]) {
      const people = crowd(6);
      const b = drawn(people);
      b.sync(NEAR, distance);
      const before = instances(b);
      b.sync(NEAR, distance);
      expect(instances(b)).toEqual(before);
      for (const p of people) if (p.pose === 'walking') p.phase += 1.5;
      b.sync(NEAR, distance);
      expect(instances(b)).not.toEqual(before);
    }
  });

  it('poses a near walker the way applyWalk does', () => {
    const [walker] = crowd(1);
    const b = drawn([walker]);
    walker.phase = 2.4;
    b.sync(NEAR, 1000);
    const same = buildPerson(walker.look, 'walking');
    applyWalk(same, 2.4);
    expect(walker.mesh.getObjectByName('hipL')!.rotation.x).toBeCloseTo(same.getObjectByName('hipL')!.rotation.x, 6);
  });
});
