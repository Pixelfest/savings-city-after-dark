import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PERSON_STYLES, STYLE_KIND, type PersonStyle } from '../../src/core/city';
import { faceMaterial } from '../../src/people/face';
import { Rng } from '../../src/core/rng';
import { applyPose, applyWalk, buildPerson, personDims, randomLook, rigOf } from '../../src/people/personModel';

const PHASES = Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2);
const WOMEN = ['casual', 'dress', 'sporty'] as const;
const kindOf = (style: PersonStyle) => STYLE_KIND[style] ?? 'male';
const OTHERS = PERSON_STYLES.slice(PERSON_STYLES.indexOf('hoodie'));
const model = (style: PersonStyle) => buildPerson(randomLook(new Rng(2426), kindOf(style), style));

function triangles(g: THREE.Object3D): number {
  let n = 0;
  g.traverse((o) => {
    const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (geo) n += (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
  });
  return n;
}

/** Height of the lowest point of either shoe above the ground. */
function lowestShoe(g: THREE.Object3D): number {
  g.updateMatrixWorld(true);
  return Math.min(...['shoeL', 'shoeR'].map((n) => new THREE.Box3().setFromObject(g.getObjectByName(n)!, true).min.y));
}

describe('person models', () => {
  it.each(PERSON_STYLES)('%s: named parts, about as tall as its look, within the triangle budget', (style) => {
    const g = model(style);
    for (const n of ['head', 'torso', 'armL', 'armR', 'legL', 'legR', 'handL', 'shoeR']) expect(g.getObjectByName(n), n).toBeDefined();
    const height = new THREE.Box3().setFromObject(g, true).max.y;
    const look = g.userData.look as { height: number };
    expect(Math.abs(height - look.height)).toBeLessThan(0.12); // hair and caps may stick out
    expect(triangles(g)).toBeLessThan(2000);
  });

  it.each(['short', 'long', 'cap', 'bald'] as const)('jointed with %s hair: box head and box hair, no ears', (hairStyle) => {
    const look = { ...randomLook(new Rng(2426), 'male', 'jointed'), hairStyle };
    const g = buildPerson(look);
    expect(g.getObjectByName('ear')).toBeUndefined();
    expect(g.getObjectByName('jaw')).toBeUndefined();

    const head = g.getObjectByName('head') as THREE.Mesh;
    const geo = head.geometry as THREE.BoxGeometry;
    expect(geo.type).toBe('BoxGeometry');
    const around = ['hairBack', 'hairSideL', 'hairSideR'];
    const parts: string[] = { short: ['hair', ...around], long: ['hair', ...around], cap: ['cap', 'capBrim', ...around], bald: [] }[hairStyle];
    for (const n of ['hair', ...around, 'cap', 'capBrim']) {
      const m = g.getObjectByName(n) as THREE.Mesh | undefined;
      expect(!!m, n).toBe(parts.includes(n));
      if (m) expect(m.geometry.type).toBe('BoxGeometry');
    }
    if (hairStyle !== 'bald') {
      // Outside the head at the back and at both sides, but never reaching the face.
      const back = g.getObjectByName('hairBack')!;
      expect(back.position.z + back.scale.z / 2).toBeGreaterThan(head.scale.z / 2);
      for (const n of ['hairSideL', 'hairSideR']) {
        const side = g.getObjectByName(n)!;
        expect(Math.abs(side.position.x) + side.scale.x / 2, n).toBeGreaterThan(head.scale.x / 2);
        expect(side.position.z - side.scale.z / 2, n).toBeGreaterThan(-head.scale.z / 4);
      }
    }
    expect(Math.abs(new THREE.Box3().setFromObject(g, true).max.y - look.height)).toBeLessThan(0.12);
  });

  it('jointed: the face is a pixel texture on the front of a one-material head', () => {
    const g = model('jointed');
    for (const n of ['nose', 'eye', 'brow']) expect(g.getObjectByName(n), n).toBeUndefined();

    const head = g.getObjectByName('head') as THREE.Mesh;
    const material = head.material as THREE.MeshStandardMaterial;
    expect(Array.isArray(material)).toBe(false);
    expect(material.map!.magFilter).toBe(THREE.NearestFilter);
    expect(material.map!.minFilter).toBe(THREE.NearestFilter);

    const geo = head.geometry;
    expect(geo.groups).toEqual([]); // one draw call
    const uv = geo.getAttribute('uv');
    const normal = geo.getAttribute('normal');
    for (let i = 0; i < uv.count; i++) {
      if (normal.getZ(i) === -1) expect(uv.getX(i)).toBeLessThanOrEqual(0.5); // the face half
      else expect(uv.getX(i)).toBeGreaterThan(0.5); // plain white
    }

    // Same skin, same material: that is what keeps thousands of heads cheap.
    const other = model('jointed').getObjectByName('head') as THREE.Mesh;
    expect(other.material).toBe(material);
  });

  it.each(['jointed', 'soft', 'cartoon', ...WOMEN] as const)('%s: knees and elbows bend while walking, standing is straight', (style) => {
    const g = model(style);
    const rig = rigOf(g)!;
    expect([rig.hipL, rig.kneeL!, rig.elbowL!].map((j) => Math.abs(j.rotation.x))).toEqual([0, 0, 0]);
    const knees = PHASES.map((p) => {
      applyWalk(g, p);
      return rig.kneeL!.rotation.x;
    });
    expect(Math.min(...knees)).toBeLessThan(-0.6); // bends back, never forward
    expect(Math.max(...knees)).toBeLessThanOrEqual(0);
    applyPose(g, 'standing');
    expect(Math.abs(rig.kneeL!.rotation.x) + Math.abs(rig.body.position.y)).toBe(0);
  });

  it.each(['jointed', 'soft', 'cartoon', ...WOMEN, ...OTHERS] as const)('%s: a foot stays on the ground through the whole stride', (style) => {
    const g = model(style);
    for (const phase of PHASES) {
      applyWalk(g, phase);
      expect(Math.abs(lowestShoe(g)), `phase ${phase.toFixed(2)}`).toBeLessThan(0.035);
    }
  });

  it.each(WOMEN)('%s: a box head with her own pixel face and square hair, and a woman\'s frame', (style) => {
    const look = randomLook(new Rng(2426), 'female', style);
    const g = buildPerson(look);
    const head = g.getObjectByName('head') as THREE.Mesh;
    expect(head.geometry.groups).toEqual([]);
    expect(head.material).toBe(faceMaterial(style, look.skin));
    for (const n of ['hair', 'hairBack', 'hairSideL', 'hairSideR']) expect(g.getObjectByName(n), n).toBeDefined();
    expect(g.getObjectByName('ear')).toBeUndefined();
    // Narrower shoulders than man A, and hips wider relative to them.
    const d = personDims(look);
    const man = personDims({ ...look, kind: 'male', style: 'jointed' });
    expect(d.torsoW).toBeLessThan(man.torsoW);
    expect(d.hipW / d.torsoW).toBeGreaterThan(man.hipW / man.torsoW);
  });

  it.each(OTHERS)('%s: a box head with a pixel face and no ears', (style) => {
    const g = model(style);
    const head = g.getObjectByName('head') as THREE.Mesh;
    expect(head.geometry.groups).toEqual([]);
    expect((head.material as THREE.MeshStandardMaterial).map).toBeTruthy();
    expect(g.getObjectByName('ear')).toBeUndefined();
  });

  it('a face material is shared by face and skin together', () => {
    expect(faceMaterial('man', 0xffdbac)).toBe(faceMaterial('man', 0xffdbac));
    expect(faceMaterial('casual', 0xffdbac)).not.toBe(faceMaterial('man', 0xffdbac));
    expect(faceMaterial('casual', 0xffdbac).map).not.toBe(faceMaterial('man', 0xffdbac).map);
  });
});
