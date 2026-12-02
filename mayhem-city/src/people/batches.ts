import * as THREE from 'three';
import type { Pose } from '../core/city';
import { FarModel } from './farModel';
import type { PersonLook } from './look';
import { applyWalk } from './walk';

/**
 * Draws many people with few draw calls, with less detail further away.
 *
 * Each person's model (`mesh`: rig and named parts) stays the source of truth but is not in the
 * scene. Near people get a slot per part in an InstancedMesh shared by all parts with the same
 * shape (and face texture), with its own matrix and colour. Far people are a handful of boxes
 * (farModel.ts) in one more InstancedMesh. So the draw calls depend on how many different shapes
 * there are, not on how many people.
 *
 * Posing happens here, for drawing only: the simulation just advances each walker's `phase`.
 * Only people who change level are moved between batches, so a moving camera stays cheap.
 */
export interface Drawn {
  mesh: THREE.Group;
  look: PersonLook;
  pose: Pose;
  /** Where in the stride a walking person is. */
  phase: number;
}

interface Batch {
  mesh: THREE.InstancedMesh;
  /** Which slot each instance in use belongs to. */
  owners: Slot[];
}

interface Slot {
  part: THREE.Mesh;
  batch: Batch;
  /** Where it is in the batch while its person is near. */
  index: number;
}

interface Entry {
  person: Drawn;
  parts: Slot[];
  far: FarModel;
  /** The first of this person's instances in the far batch; they stay theirs. */
  farIndex: number;
  /** Not set until the person has been put in a batch. */
  near?: boolean;
  /** The walk phase the instances show now. */
  shown: number;
  /** The model's matrices have been computed (enough, once, for someone standing). */
  placed: boolean;
}

/** How far past the switch distance a person must be to change, so nobody flickers. */
const HYSTERESIS = 0.05;
const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);
const matrix = new THREE.Matrix4();
const colorOf = (part: THREE.Mesh): THREE.Color => (part.material as THREE.MeshStandardMaterial).color;

export class PeopleBatches {
  /** What goes in the scene. */
  readonly group = new THREE.Group();
  private readonly entries: Entry[] = [];
  private farBatch: THREE.InstancedMesh | null = null;
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private stale = false;
  private full = 0;

  constructor() {
    this.group.name = 'peopleBatches';
  }

  add(person: Drawn): void {
    this.entries.push({ person, parts: [], far: new FarModel(person.mesh, person.look), farIndex: 0, shown: NaN, placed: false });
    this.stale = true;
  }

  /** How many people are drawn in full and how many as boxes. */
  counts(): { full: number; simple: number } {
    return { full: this.full, simple: this.entries.length - this.full };
  }

  /**
   * Bring the instances up to date for a camera at `eye`: people further than `distance` metres
   * are drawn simple. Cheap when nothing changed; call before drawing.
   */
  sync(eye: THREE.Vector3, distance: number): void {
    if (this.stale) this.build();
    const changed = new Set<THREE.InstancedMesh>();
    for (const e of this.entries) {
      const p = e.person.mesh.position;
      const away = Math.hypot(p.x - eye.x, p.y + e.person.look.height / 2 - eye.y, p.z - eye.z);
      const near = away <= distance * (e.near === undefined ? 1 : e.near ? 1 + HYSTERESIS : 1 - HYSTERESIS);
      if (near !== e.near) {
        if (near) this.showFull(e, changed);
        else this.showSimple(e, changed);
      } else if (e.person.pose === 'walking' && e.shown !== e.person.phase) {
        if (near) this.writeParts(e, changed, false);
        else this.writeBoxes(e, changed, false);
      }
    }
    if (this.farBatch) this.farBatch.visible = this.full < this.entries.length;
    for (const mesh of changed) {
      // Upload only the instances in use.
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.clear();
    this.entries.length = 0;
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
  }

  /** Give a person a slot per part, and blank their boxes. */
  private showFull(e: Entry, changed: Set<THREE.InstancedMesh>): void {
    if (this.farBatch) {
      for (let i = 0; i < e.far.count; i++) this.farBatch.setMatrixAt(e.farIndex + i, NOTHING);
      changed.add(this.farBatch);
    }
    for (const slot of e.parts) {
      slot.index = slot.batch.mesh.count++;
      slot.batch.owners[slot.index] = slot;
    }
    e.near = true;
    this.full++;
    this.writeParts(e, changed, true);
  }

  /** Take a person out of the part batches (the last instance fills each gap) and show boxes. */
  private showSimple(e: Entry, changed: Set<THREE.InstancedMesh>): void {
    if (e.near) {
      for (const slot of e.parts) {
        const { batch, index } = slot;
        const last = --batch.mesh.count;
        if (index !== last) {
          const moved = batch.owners[last];
          batch.mesh.getMatrixAt(last, matrix);
          batch.mesh.setMatrixAt(index, matrix);
          batch.mesh.setColorAt(index, colorOf(moved.part));
          batch.owners[index] = moved;
          moved.index = index;
          changed.add(batch.mesh);
        }
        batch.owners.length = last;
      }
      this.full--;
    }
    e.near = false;
    this.writeBoxes(e, changed, true);
  }

  private writeParts(e: Entry, changed: Set<THREE.InstancedMesh>, all: boolean): void {
    const walking = e.person.pose === 'walking';
    if (walking) applyWalk(e.person.mesh, e.person.phase);
    if (walking || !e.placed) {
      e.person.mesh.updateMatrixWorld(true);
      e.placed = true;
    }
    for (const { part, batch, index } of e.parts) {
      batch.mesh.setMatrixAt(index, part.matrixWorld);
      if (all) batch.mesh.setColorAt(index, colorOf(part));
      changed.add(batch.mesh);
    }
    e.shown = e.person.phase;
  }

  private writeBoxes(e: Entry, changed: Set<THREE.InstancedMesh>, all: boolean): void {
    if (!this.farBatch) return;
    e.far.write(this.farBatch, e.farIndex, e.person.pose === 'walking' ? e.person.phase : null, all);
    changed.add(this.farBatch);
    e.shown = e.person.phase;
  }

  private clear(): void {
    for (const batch of this.group.children as THREE.InstancedMesh[]) batch.dispose();
    this.group.clear();
    this.farBatch = null;
    this.full = 0;
  }

  /** Sort every part of every model into batches (after people were added). */
  private build(): void {
    this.clear();
    const byKey = new Map<string, { geometry: THREE.BufferGeometry; map: THREE.Texture | null; parts: [Entry, THREE.Mesh][] }>();
    let boxes = 0;
    for (const entry of this.entries) {
      entry.parts = [];
      entry.near = undefined;
      entry.farIndex = boxes;
      boxes += entry.far.count;
      entry.person.mesh.traverse((o) => {
        const part = o as THREE.Mesh;
        if (!part.isMesh) return;
        const map = (part.material as THREE.MeshStandardMaterial).map;
        const key = `${part.geometry.uuid}:${map?.uuid ?? ''}`;
        let group = byKey.get(key);
        if (!group) byKey.set(key, (group = { geometry: part.geometry, map, parts: [] }));
        group.parts.push([entry, part]);
      });
    }

    for (const [key, { geometry, map, parts }] of byKey) {
      const batch: Batch = { mesh: this.instanced('near', key, geometry, map, parts.length), owners: [] };
      batch.mesh.count = 0;
      for (const [entry, part] of parts) entry.parts.push({ part, batch, index: 0 });
    }
    if (boxes) this.farBatch = this.instanced('far', 'far', FarModel.GEOMETRY, null, boxes);
    this.stale = false;
  }

  private instanced(name: string, key: string, geometry: THREE.BufferGeometry, map: THREE.Texture | null, size: number): THREE.InstancedMesh {
    let material = this.materials.get(key);
    // White: each instance brings its own colour.
    if (!material) this.materials.set(key, (material = new THREE.MeshStandardMaterial({ color: 0xffffff, map, flatShading: true, roughness: 0.85 })));
    const mesh = new THREE.InstancedMesh(geometry, material, size);
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // People spread over the whole city, so culling a batch as a whole never helps.
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }
}
