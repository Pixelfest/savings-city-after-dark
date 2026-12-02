import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { PeopleBatches, type Drawn, type View } from '../../src/people/batches';
import { applyWalk, buildPerson, randomLook } from '../../src/people/personModel';
import { SWING_PATCHES } from '../../src/people/swing';

/** A row of people `gap` metres apart going north from the origin, every third one walking. */
function crowd(n: number, gap = 1): Drawn[] {
  return Array.from({ length: n }, (_, i): Drawn => {
    const look = randomLook(new Rng(i + 1), i % 2 ? 'female' : 'male', i % 2 ? 'casual' : 'jointed');
    const pose = i % 3 === 0 ? 'walking' : 'standing';
    const mesh = buildPerson(look, pose);
    mesh.position.set(0, 0, -i * gap);
    mesh.rotation.y = i * 0.7;
    return { mesh, look, pose, phase: 0.9 };
  });
}

function drawn(people: Drawn[]): PeopleBatches {
  const batches = new PeopleBatches();
  for (const p of people) batches.add(p);
  return batches;
}

const view = (z: number, distance: number, more: Partial<View> = {}): View => ({ eye: new THREE.Vector3(0, 2, z), distance, ...more });

/** What a camera at `from` looking towards `to` sees. */
function frustum(from: THREE.Vector3, to: THREE.Vector3): THREE.Frustum {
  const camera = new THREE.PerspectiveCamera(55, 1.5, 0.1, 500);
  camera.position.copy(from);
  camera.lookAt(to);
  camera.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
}

/** What swing.ts does to a vertex, here in JavaScript. */
function swung(p: THREE.Vector3, pivot: THREE.Vector4, axis: THREE.Vector3, stride: number): THREE.Vector3 {
  if (pivot.w === 0) return p;
  const angle = pivot.w * Math.sin(stride + axis.z);
  const at = new THREE.Vector3(pivot.x, pivot.y, pivot.z);
  return p.sub(at).applyAxisAngle(new THREE.Vector3(axis.x, 0, axis.y), angle).add(at);
}

/**
 * Where every drawn box and part ends up on screen: its colour and two opposite corners, after the
 * graphics card's swing. In a fixed order, so two drawings can be compared.
 */
function instances(batches: PeopleBatches, stride = 0): string[] {
  const out: string[] = [];
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  for (const mesh of batches.group.children as THREE.InstancedMesh[]) {
    const pivots = mesh.geometry.getAttribute('aSwingPivot') as THREE.InstancedBufferAttribute | undefined;
    const axes = mesh.geometry.getAttribute('aSwingAxis') as THREE.InstancedBufferAttribute | undefined;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      if (m.determinant() === 0) continue;
      mesh.getColorAt(i, c);
      const corners = [-0.5, 0.5].map((h) => {
        let p = new THREE.Vector3(h, h, h).applyMatrix4(m);
        if (pivots && axes) p = swung(p, new THREE.Vector4().fromBufferAttribute(pivots, i), new THREE.Vector3().fromBufferAttribute(axes, i), stride);
        return p.toArray().map((v) => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3));
      });
      out.push(`${mesh.name} ${corners.join()} ${c.getHexString()}`);
    }
  }
  return out.sort();
}

const meshes = (p: Drawn) => {
  let n = 0;
  p.mesh.traverse((o) => void (n += (o as THREE.Mesh).isMesh ? 1 : 0));
  return n;
};
const boxes = (shown: string[]) => shown.filter((s) => s.startsWith('far')).length;

/** Walk everyone on, as the simulation would. */
function walk(people: Drawn[], by: number): void {
  for (const p of people) if (p.pose === 'walking') p.phase += by;
}

describe('people batches', () => {
  it('needs no more batches for 200 people than for 20', () => {
    const batchesFor = (n: number) => {
      const b = drawn(crowd(n));
      b.sync(view(0, 1000));
      return b.group.children.length;
    };
    expect(batchesFor(200)).toBeLessThanOrEqual(batchesFor(20) + 15); // only more shapes of hair
    expect(batchesFor(400)).toBe(batchesFor(200));
  });

  it('draws every part of a near person, and a few boxes for a far one', () => {
    const people = crowd(10, 10); // at 0, 10 … 90 m
    const b = drawn(people);
    b.sync(view(0, 35));
    expect(b.counts()).toEqual({ full: 4, simple: 6, hidden: 0 });
    const shown = instances(b);
    expect(shown.filter((s) => s.startsWith('near'))).toHaveLength(people.slice(0, 4).reduce((n, p) => n + meshes(p), 0));
    expect(boxes(shown)).toBeGreaterThanOrEqual(6 * 7);
    expect(boxes(shown)).toBeLessThanOrEqual(6 * 8);
  });

  it('leaves out people outside the view, with no empty instances behind them', () => {
    const people = crowd(20, 5); // at 0, -5 … -95 m
    const b = drawn(people);
    const southward = frustum(new THREE.Vector3(0, 3, -40), new THREE.Vector3(0, 1, 0));
    b.sync(view(-40, 20, { frustum: southward }));
    const counts = b.counts();
    expect(counts.hidden).toBeGreaterThan(8); // the ones behind the camera
    expect(counts.full).toBeGreaterThan(0);
    expect(counts.simple).toBeGreaterThan(0);
    const far = (b.group.children as THREE.InstancedMesh[]).find((m) => m.name === 'far')!;
    expect(far.count).toBe(counts.simple * 8);
    // Looking away from all of them draws nothing at all.
    b.sync(view(50, 20, { frustum: frustum(new THREE.Vector3(0, 3, 50), new THREE.Vector3(0, 3, 90)) }));
    expect(b.counts()).toEqual({ full: 0, simple: 0, hidden: 20 });
    expect(instances(b)).toEqual([]);
  });

  it('keeps someone just outside the view, whose shadow would reach into it', () => {
    const camera = frustum(new THREE.Vector3(0, 1, 10), new THREE.Vector3(0, 1, 0));
    // At 10 m the view is about 7.8 m to either side.
    const people = [8.5, 14].map((x) => {
      const [p] = crowd(1);
      p.mesh.position.set(x, 0, 0);
      return p;
    });
    const b = drawn(people);
    b.sync(view(10, 100, { frustum: camera }));
    expect(b.counts()).toEqual({ full: 1, simple: 0, hidden: 1 });
  });

  it('after the camera has moved and turned, shows the same as drawn from scratch', () => {
    const people = crowd(30, 4);
    const moved = drawn(people);
    let stride = 0;
    const look = (z: number, to: number) => view(z, 25, { stride, frustum: frustum(new THREE.Vector3(0, 8, z), new THREE.Vector3(0, 0, to)) });
    for (const [z, to] of [[0, -30], [-40, -80], [-90, -60], [-20, 0], [-110, -50], [-55, -90]]) {
      stride += 0.3;
      walk(people, 0.3);
      moved.sync(look(z, to));
    }
    const fresh = drawn(people);
    fresh.sync(look(-55, -90));
    expect(moved.counts()).toEqual(fresh.counts());
    expect(instances(moved, stride)).toEqual(instances(fresh, stride));
  });

  it('moves walkers in full when their phase changes, and far ones with the shared stride alone', () => {
    const people = crowd(6);
    const b = drawn(people);
    b.sync(view(0, 1000));
    const before = instances(b);
    walk(people, 1.5);
    b.sync(view(0, 1000));
    expect(instances(b)).not.toEqual(before);

    b.sync(view(0, 0, { stride: 0 }));
    const standing = instances(b, 0);
    const far = (b.group.children as THREE.InstancedMesh[]).find((m) => m.name === 'far')!;
    const version = far.instanceMatrix.version;
    walk(people, 1.5);
    b.sync(view(0, 0, { stride: 1.5 }));
    expect(far.instanceMatrix.version).toBe(version); // nothing uploaded
    expect(instances(b, 1.5)).not.toEqual(standing);
    // The same as writing them anew at this moment.
    const fresh = drawn(people);
    fresh.sync(view(0, 0, { stride: 1.5 }));
    expect(instances(b, 1.5)).toEqual(instances(fresh, 1.5));
  });

  it('redraws someone who was moved from outside, standing or far away', () => {
    for (const distance of [1000, 0]) {
      const people = crowd(6);
      const b = drawn(people);
      b.sync(view(0, distance));
      const thrown = people[1]; // standing
      thrown.mesh.position.set(7, 3, -2);
      thrown.mesh.rotation.z = 1.2;
      b.redraw(thrown);
      b.sync(view(0, distance));
      const fresh = drawn(people);
      fresh.sync(view(0, distance));
      // A box person only turns about the upright axis.
      if (distance) expect(instances(b)).toEqual(instances(fresh));
      expect(instances(b).some((s) => s.includes(',3.'))).toBe(true);
    }
  });

  it('poses a near walker the way applyWalk does', () => {
    const [walker] = crowd(1);
    const b = drawn([walker]);
    walker.phase = 2.4;
    b.sync(view(0, 1000));
    const same = buildPerson(walker.look, 'walking');
    applyWalk(same, 2.4);
    expect(walker.mesh.getObjectByName('hipL')!.rotation.x).toBeCloseTo(same.getObjectByName('hipL')!.rotation.x, 6);
  });

  it('the swing shader finds the lines of three.js it changes', () => {
    for (const { chunk, line } of SWING_PATCHES) expect(THREE.ShaderChunk[chunk], chunk).toContain(line);
  });
});
