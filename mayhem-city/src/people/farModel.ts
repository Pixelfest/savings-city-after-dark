import * as THREE from 'three';
import { personDims, type PersonLook } from './look';
import { BOX } from './parts';
import { rigOf } from './walk';

/**
 * The same person from far away: two legs, a torso, two arms, a head, hair and for some a skirt,
 * all plain boxes in the colours of the full model. No face, knees or elbows; walkers swing their
 * arms and legs.
 */
interface Box {
  color: THREE.Color;
  /** Where the box turns, from the person's feet. */
  x: number;
  y: number;
  z: number;
  /** The box's centre, below or above that point. */
  drop: number;
  size: THREE.Vector3;
  /** Which way it swings while walking: 0 stays still. In radians at the top of the stride. */
  swing: number;
}

const matrix = new THREE.Matrix4();
const root = new THREE.Matrix4();
const turn = new THREE.Matrix4();
const place = new THREE.Matrix4();

export class FarModel {
  static readonly GEOMETRY = BOX;
  private readonly boxes: Box[] = [];

  constructor(
    private readonly model: THREE.Object3D,
    look: PersonLook,
  ) {
    const d = personDims(look);
    const gait = rigOf(model)?.gait;
    const colorOf = (...names: string[]): THREE.Color | undefined => {
      for (const name of names) {
        const part = model.getObjectByName(name) as THREE.Mesh | undefined;
        if (part) return (part.material as THREE.MeshStandardMaterial).color;
      }
      return undefined;
    };
    const skin = colorOf('handL')!;
    const add = (color: THREE.Color, x: number, y: number, drop: number, w: number, h: number, depth: number, swing = 0, z = 0) =>
      this.boxes.push({ color, x, y, z, drop, size: new THREE.Vector3(w, h, depth), swing });

    for (const [side, sx] of [['L', -1], ['R', 1]] as const) {
      add(colorOf(`leg${side}`)!, sx * d.hipW * 0.27, d.legH, -d.legH / 2, d.legW * 0.85, d.legH, d.legW * 0.9, -sx * (gait?.hip ?? 0));
      const armH = d.armL + d.handL;
      add(colorOf(`arm${side}`)!, sx * (d.torsoW / 2 + d.armW * 0.45), d.torsoTop - d.armW * 0.6, -armH / 2, d.armW * 0.8, armH, d.armW * 0.8, sx * (gait?.arm ?? 0));
    }
    add(colorOf('torso')!, 0, d.legH, d.torsoH / 2, d.torsoW * 0.9, d.torsoH, d.torsoD);
    add(skin, 0, d.headY, -d.headR * 0.1, d.headR * 1.7, d.headR * 1.9, d.headR * 1.8);
    // Hair or a hat: a slab over the top and back of the head. Bald heads stay bare.
    const worn = model.getObjectByName('headgear')?.children[0] as THREE.Mesh | undefined;
    add(colorOf('cap', 'beanie', 'sunhat') ?? (worn && (worn.material as THREE.MeshStandardMaterial).color) ?? skin, 0, d.headY, d.headR * 0.65, d.headR * 1.86, d.headR * 0.9, d.headR * 1.96, 0, d.headR * 0.1);
    const skirt = colorOf('skirt', 'hem');
    if (skirt) add(skirt, 0, d.legH, -d.legH * 0.12, d.hipW * 1.2, d.legH * 0.32, d.torsoD * 1.3);
  }

  get count(): number {
    return this.boxes.length;
  }

  /**
   * Write the instances, starting at `first`. `phase` is the walk's (null when standing);
   * `all` also writes the colours and the boxes that never move.
   */
  write(batch: THREE.InstancedMesh, first: number, phase: number | null, all: boolean): void {
    const m = this.model;
    root.makeRotationY(m.rotation.y).setPosition(m.position);
    const stride = phase === null ? 0 : Math.sin(phase);
    this.boxes.forEach((b, i) => {
      if (!all && b.swing === 0) return;
      matrix.copy(root).multiply(place.makeTranslation(b.x, b.y, b.z));
      if (b.swing !== 0) matrix.multiply(turn.makeRotationX(b.swing * stride));
      matrix.multiply(place.makeTranslation(0, b.drop, 0)).scale(b.size);
      batch.setMatrixAt(first + i, matrix);
      if (all) batch.setColorAt(first + i, b.color);
    });
  }
}
