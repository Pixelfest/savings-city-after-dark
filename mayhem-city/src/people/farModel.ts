import * as THREE from 'three';
import { personDims, type PersonLook } from './look';
import { rigOf } from './walk';

/**
 * The same person from far away: two legs, a torso, two arms, a head, hair and for some a skirt,
 * all plain boxes in the colours of the full model. No face, knees or elbows. The boxes are written
 * standing; walkers' arms and legs are swung by the graphics card (swing.ts).
 */
interface Box {
  color: THREE.Color;
  /** Where the box turns, from the person's feet. */
  x: number;
  y: number;
  /** The box's centre, relative to that point. */
  drop: number;
  z: number;
  size: THREE.Vector3;
  /** How far it swings while walking, in radians at the top of the stride; 0 stays still. */
  swing: number;
}

/** The instance data of the distant people. */
export interface FarBuffers {
  mesh: THREE.InstancedMesh;
  pivot: THREE.InstancedBufferAttribute;
  axis: THREE.InstancedBufferAttribute;
}

const matrix = new THREE.Matrix4();
const root = new THREE.Matrix4();
const place = new THREE.Matrix4();
const point = new THREE.Vector3();
const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);

export class FarModel {
  /** Instances per person; whoever needs fewer boxes leaves the rest empty. */
  static readonly BOXES = 8;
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

  /** How many of the instances show a box. */
  get count(): number {
    return this.boxes.length;
  }

  /**
   * Write the person where they are now, into the `BOXES` instances from `first`. `phase` is where
   * they are in the stride relative to the shared one, or null when they stand still.
   */
  write(out: FarBuffers, first: number, phase: number | null): void {
    const m = this.model;
    const yaw = m.rotation.y;
    root.makeRotationY(yaw).setPosition(m.position);
    for (let i = 0; i < FarModel.BOXES; i++) {
      const b = this.boxes[i];
      const at = first + i;
      if (!b) {
        out.mesh.setMatrixAt(at, NOTHING);
        out.pivot.setXYZW(at, 0, 0, 0, 0);
        continue;
      }
      matrix.copy(root).multiply(place.makeTranslation(b.x, b.y + b.drop, b.z)).scale(b.size);
      out.mesh.setMatrixAt(at, matrix);
      out.mesh.setColorAt(at, b.color);
      point.set(b.x, b.y, b.z).applyMatrix4(root);
      out.pivot.setXYZW(at, point.x, point.y, point.z, phase === null ? 0 : b.swing);
      out.axis.setXYZ(at, Math.cos(yaw), -Math.sin(yaw), phase ?? 0);
    }
  }
}
