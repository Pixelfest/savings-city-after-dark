import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BODY_KINDS, PERSON_STYLES, styleFits } from '../../src/core/city';
import { Rng } from '../../src/core/rng';
import { castModel, sever, zoneOf } from '../../src/people/anatomy';
import { ARM_ZONES, LEG_ZONES, ZONES, canBeWounded, condition, healthy, takeHit, type Zone } from '../../src/people/damage';
import { applyWalk, buildPerson, randomLook } from '../../src/people/personModel';
import { blend, capture, crawling, flinching, lyingDead, running } from '../../src/people/reactions';

describe('damage rules', () => {
  it('one in the head kills', () => {
    expect(takeHit(healthy(), 'head', 'L')).toBe('dead');
  });

  it('two in the torso kill; one only wounds', () => {
    const h = healthy();
    expect(takeHit(h, 'torso', 'L')).toBe('panic');
    expect(takeHit(h, 'torso', 'L')).toBe('dead');
  });

  it('losing an arm part is panic, a leg part is crawling, any two parts are death', () => {
    for (const zone of ARM_ZONES) expect(takeHit(healthy(), zone, 'R'), zone).toBe('panic');
    for (const zone of LEG_ZONES) expect(takeHit(healthy(), zone, 'L'), zone).toBe('crawl');
    for (const [a, b] of [['hand', 'hand'], ['hand', 'foot'], ['foot', 'shin']] as const) {
      const h = healthy();
      takeHit(h, a, 'L');
      expect(takeHit(h, b, 'R'), `${a}+${b}`).toBe('dead');
    }
  });

  it('a torso hit and a leg: still crawling, and the dead stay dead', () => {
    const h = healthy();
    takeHit(h, 'torso', 'L');
    expect(takeHit(h, 'shin', 'L')).toBe('crawl');
    takeHit(h, 'head', 'L');
    expect(condition(h)).toBe('dead');
  });

  it('children cannot be wounded', () => {
    expect(BODY_KINDS.filter(canBeWounded)).toEqual(['male', 'female', 'neutral']);
  });
});

/** Every adult model there is, built for the test. */
const MODELS = BODY_KINDS.filter(canBeWounded).flatMap((kind) =>
  PERSON_STYLES.filter((style) => styleFits(style, kind)).map((style) => ({ kind, style, name: `${kind}/${style}` })),
);

const build = ({ kind, style }: (typeof MODELS)[number]) => {
  const look = randomLook(new Rng(8), kind, style);
  const model = buildPerson(look);
  model.updateMatrixWorld(true);
  return { look, model };
};

const meshes = (model: THREE.Object3D) => {
  const found: THREE.Mesh[] = [];
  model.traverse((o) => void ((o as THREE.Mesh).isMesh && found.push(o as THREE.Mesh)));
  return found;
};

/** The `classic` model has no knees or elbows: its legs and arms come off whole. */
const zonesOf = (style: string): readonly Zone[] => (style === 'classic' ? ['head', 'torso', 'upperArm', 'hand', 'thigh', 'foot'] : ZONES);

describe('anatomy: one definition for every adult model', () => {
  it('each has every zone, on both sides', () => {
    expect(MODELS.length).toBeGreaterThan(9);
    for (const m of MODELS) {
      const where = meshes(build(m).model).map(zoneOf);
      for (const zone of zonesOf(m.style)) {
        const sides = new Set(where.filter((w) => w.zone === zone).map((w) => w.side));
        expect(sides.size, `${m.name} ${zone}`).toBe(zone === 'head' || zone === 'torso' ? 1 : 2);
      }
    }
  });

  it('each limb part comes off with everything below it, leaving a stump', () => {
    for (const m of MODELS)
      for (const zone of [...ARM_ZONES, ...LEG_ZONES].filter((z) => zonesOf(m.style).includes(z))) {
        const { look, model } = build(m);
        const before = meshes(model).length;
        const cut = sever(model, look, { zone, side: 'L' });
        expect(cut, `${m.name} ${zone}`).not.toBeNull();
        expect(meshes(cut!.piece).length).toBeGreaterThan(0);
        expect(meshes(model).length).toBe(before - meshes(cut!.piece).length + 1);
        // Everything below is gone with it.
        const below = ARM_ZONES.includes(zone) ? ARM_ZONES : LEG_ZONES;
        for (const lower of below.slice(below.indexOf(zone)))
          expect(meshes(model).some((p) => p.name !== 'stump' && zoneOf(p).zone === lower && zoneOf(p).side === 'L'), `${m.name} ${zone}: ${lower}`).toBe(false);
        expect(sever(model, look, { zone, side: 'L' }) === null || zone !== 'hand').toBe(true);
      }
  });

  it('what has come off no longer moves with the body', () => {
    /** How every part of the piece is placed within it. */
    const shape = (piece: THREE.Object3D) => {
      const found: number[] = [];
      piece.traverse((o) => void found.push(...o.position.toArray(), ...o.quaternion.toArray()));
      return found;
    };
    for (const m of MODELS)
      for (const zone of [...ARM_ZONES, ...LEG_ZONES].filter((z) => zonesOf(m.style).includes(z))) {
        const { look, model } = build(m);
        const { piece } = sever(model, look, { zone, side: 'L' })!;
        const lain = shape(piece);
        applyWalk(model, 2);
        for (const posture of [flinching(), running(1, healthy()), crawling(look, 1), lyingDead(look, true)]) {
          blend(model, capture(model), posture, 1);
          expect(shape(piece), `${m.name} ${zone}`).toEqual(lain);
        }
      }
  });

  it('a ray finds the part it points at', () => {
    for (const m of MODELS) {
      const { model } = build(m);
      const at = (name: string) => new THREE.Box3().setFromObject(model.getObjectByName(name)!).getCenter(new THREE.Vector3());
      // From the front (a model faces -z).
      for (const [name, zone] of [['head', 'head'], ['torso', 'torso'], ['handL', 'hand'], ['shoeR', 'foot']] as const) {
        const target = at(name);
        const from = new THREE.Vector3(target.x, target.y, -5);
        expect(castModel(model, from, new THREE.Vector3(0, 0, 1), 10)?.zone, `${m.name} ${name}`).toBe(zone);
      }
    }
  });
});
