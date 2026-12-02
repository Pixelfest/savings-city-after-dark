import * as THREE from 'three';
import type { Pose } from '../core/city';
import { FarModel, type FarBuffers } from './farModel';
import type { PersonLook } from './look';
import { BOX } from './parts';
import { stride, swingMaterials } from './swing';
import { applyWalk } from './walk';

/**
 * Draws many people with few draw calls: in full when near, as boxes when far, and not at all when
 * outside the view.
 *
 * Each person's model (`mesh`: rig and named parts) stays the source of truth but is not in the
 * scene. Near people get a slot per part in an InstancedMesh shared by all parts with the same
 * shape (and face texture), with its own matrix and colour. Far people are a block of boxes
 * (farModel.ts) in one more InstancedMesh, walked by the graphics card. So the draw calls depend on
 * how many different shapes there are, not on how many people.
 *
 * This is about drawing only: nothing in the simulation depends on who is seen. Only people who
 * change level are moved between batches, and only the instances in use are uploaded.
 */
export interface Drawn {
  mesh: THREE.Group;
  look: PersonLook;
  pose: Pose;
  /** Where in the stride a walking person is. */
  phase: number;
}

/** What is being looked from, for one drawn frame. */
export interface View {
  /** The camera's position. */
  eye: THREE.Vector3;
  /** Metres from the eye; people further away are drawn as boxes. */
  distance: number;
  /** What the camera sees; people outside it are not drawn. Without it, everyone is. */
  frustum?: THREE.Frustum;
  /** The stride all walkers share; each walker's phase is this plus a fixed offset. */
  stride?: number;
}

export type Level = 'full' | 'simple' | 'hidden';

interface Batch {
  mesh: THREE.InstancedMesh;
  /** Which slot each instance in use belongs to. */
  owners: Slot[];
}

interface Slot {
  part: THREE.Mesh;
  batch: Batch;
  /** Where it is in the batch while its person is drawn in full. */
  index: number;
}

interface Entry {
  person: Drawn;
  parts: Slot[];
  /** Everything in the model that is not a part (root and joints), parents before children. */
  joints: THREE.Object3D[];
  far: FarModel;
  /** Which block of the far batch is theirs while drawn as boxes. */
  block: number;
  level: Level;
  /** The walk phase their full instances show now. */
  shown: number;
  /** The model's matrices have been computed (enough, once, for someone standing). */
  placed: boolean;
}

/** How far past the switch distance a person must be to change, so nobody flickers. */
const HYSTERESIS = 0.05;
/** Metres of room around a person before they count as out of view: their shadow reaches in. */
const MARGIN = 2;
const matrix = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const colorOf = (part: THREE.Mesh): THREE.Color => (part.material as THREE.MeshStandardMaterial).color;

export class PeopleBatches {
  /** What goes in the scene. */
  readonly group = new THREE.Group();
  private readonly entries: Entry[] = [];
  private readonly byPerson = new Map<Drawn, Entry>();
  private far: FarBuffers | null = null;
  /** Who has which block of the far batch. */
  private readonly blocks: Entry[] = [];
  private readonly materials = new Map<string, THREE.Material>();
  private readonly farMaterials = swingMaterials();
  private stale = false;
  private full = 0;
  /** Instances written this sync: their batches need uploading. */
  private readonly moved = new Set<THREE.InstancedMesh>();
  private readonly recoloured = new Set<THREE.InstancedMesh>();

  constructor() {
    this.group.name = 'peopleBatches';
  }

  add(person: Drawn): void {
    const entry: Entry = { person, parts: [], joints: [], far: new FarModel(person.mesh, person.look), block: 0, level: 'hidden', shown: NaN, placed: false };
    this.entries.push(entry);
    this.byPerson.set(person, entry);
    this.stale = true;
  }

  /**
   * Call after moving, turning or re-posing someone's model from outside (an explosion, say), so
   * they are drawn where they are now on the next `sync`. Walking on the spot needs no call.
   */
  redraw(person: Drawn): void {
    const entry = this.byPerson.get(person);
    if (!entry || this.stale) return;
    this.leave(entry);
    entry.placed = false;
  }

  /** How many people are drawn in full, as boxes, and not at all (outside the view). */
  counts(): { full: number; simple: number; hidden: number } {
    const simple = this.blocks.length;
    return { full: this.full, simple, hidden: this.entries.length - this.full - simple };
  }

  /** Bring the instances up to date for this view. Cheap when nothing changed; call before drawing. */
  sync(view: View): void {
    if (this.stale) this.build();
    stride.value = view.stride ?? 0;
    for (const e of this.entries) {
      const level = this.levelFor(e, view);
      if (level !== e.level) {
        this.leave(e);
        if (level === 'full') this.enterFull(e);
        else if (level === 'simple') this.enterSimple(e, view);
      } else if (level === 'full' && e.person.pose === 'walking' && e.shown !== e.person.phase) {
        this.writeParts(e);
      }
    }
    this.upload();
  }

  dispose(): void {
    this.clear();
    this.entries.length = 0;
    this.byPerson.clear();
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
    this.farMaterials.material.dispose();
    this.farMaterials.depth.dispose();
  }

  private levelFor(e: Entry, view: View): Level {
    const { position } = e.person.mesh;
    const half = e.person.look.height / 2;
    sphere.center.set(position.x, position.y + half, position.z);
    sphere.radius = half + MARGIN;
    if (view.frustum && !view.frustum.intersectsSphere(sphere)) return 'hidden';
    const room = e.level === 'full' ? 1 + HYSTERESIS : e.level === 'simple' ? 1 - HYSTERESIS : 1;
    return sphere.center.distanceTo(view.eye) <= view.distance * room ? 'full' : 'simple';
  }

  /** Take someone out of whatever draws them; the last instances fill the gaps. */
  private leave(e: Entry): void {
    if (e.level === 'full') {
      for (const { batch, index } of e.parts) {
        const last = --batch.mesh.count;
        if (index !== last) {
          const other = batch.owners[last];
          batch.mesh.getMatrixAt(last, matrix);
          batch.mesh.setMatrixAt(index, matrix);
          batch.mesh.setColorAt(index, colorOf(other.part));
          batch.owners[index] = other;
          other.index = index;
          this.moved.add(batch.mesh);
          this.recoloured.add(batch.mesh);
        }
        batch.owners.length = last;
      }
      this.full--;
    } else if (e.level === 'simple' && this.far) {
      const last = this.blocks.pop()!;
      if (last !== e) {
        const size = FarModel.BOXES;
        const from = last.block * size;
        const to = e.block * size;
        const { mesh, pivot, axis } = this.far;
        mesh.instanceMatrix.array.copyWithin(to * 16, from * 16, (from + size) * 16);
        mesh.instanceColor?.array.copyWithin(to * 3, from * 3, (from + size) * 3);
        pivot.array.copyWithin(to * 4, from * 4, (from + size) * 4);
        axis.array.copyWithin(to * 3, from * 3, (from + size) * 3);
        last.block = e.block;
        this.blocks[e.block] = last;
        this.moved.add(mesh);
        this.recoloured.add(mesh);
      }
      this.far.mesh.count = this.blocks.length * FarModel.BOXES;
    }
    e.level = 'hidden';
  }

  private enterFull(e: Entry): void {
    for (const slot of e.parts) {
      slot.index = slot.batch.mesh.count++;
      slot.batch.owners[slot.index] = slot;
      slot.batch.mesh.setColorAt(slot.index, colorOf(slot.part));
      this.recoloured.add(slot.batch.mesh);
    }
    e.level = 'full';
    this.full++;
    this.writeParts(e);
  }

  private enterSimple(e: Entry, view: View): void {
    if (!this.far) return;
    e.block = this.blocks.length;
    this.blocks.push(e);
    this.far.mesh.count = this.blocks.length * FarModel.BOXES;
    // Written once: from here the graphics card walks them.
    const phase = e.person.pose === 'walking' ? e.person.phase - (view.stride ?? 0) : null;
    e.far.write(this.far, e.block * FarModel.BOXES, phase);
    e.level = 'simple';
    this.moved.add(this.far.mesh);
    this.recoloured.add(this.far.mesh);
  }

  /**
   * Copy a person's parts into their slots. Once placed, only joints can have moved (a walk), so only
   * they are recomputed; parts hang still from them. A part's own `matrixWorld` is then left behind:
   * `PeopleModule.posed` brings the whole model up to date.
   */
  private writeParts(e: Entry): void {
    const walking = e.person.pose === 'walking';
    if (walking) applyWalk(e.person.mesh, e.person.phase);
    if (!e.placed) {
      e.person.mesh.updateMatrixWorld(true);
      e.placed = true;
    } else if (walking) {
      for (const j of e.joints) {
        j.updateMatrix();
        if (j.parent) j.matrixWorld.multiplyMatrices(j.parent.matrixWorld, j.matrix);
        else j.matrixWorld.copy(j.matrix);
      }
    }
    for (const { part, batch, index } of e.parts) {
      matrix.multiplyMatrices(part.parent!.matrixWorld, part.matrix).toArray(batch.mesh.instanceMatrix.array, index * 16);
      this.moved.add(batch.mesh);
    }
    e.shown = e.person.phase;
  }

  /** Mark what was written for upload, only as far as the batch is in use. */
  private upload(): void {
    const mark = (attribute: THREE.BufferAttribute, used: number) => {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, used * attribute.itemSize);
      attribute.needsUpdate = true;
    };
    for (const mesh of this.moved) if (mesh.count) mark(mesh.instanceMatrix, mesh.count);
    for (const mesh of this.recoloured) {
      if (!mesh.count) continue;
      if (mesh.instanceColor) mark(mesh.instanceColor, mesh.count);
      if (mesh === this.far?.mesh) {
        mark(this.far.pivot, mesh.count);
        mark(this.far.axis, mesh.count);
      }
    }
    this.moved.clear();
    this.recoloured.clear();
  }

  private clear(): void {
    for (const batch of this.group.children as THREE.InstancedMesh[]) batch.dispose();
    this.far?.mesh.geometry.dispose();
    this.group.clear();
    this.far = null;
    this.blocks.length = 0;
    this.full = 0;
    this.moved.clear();
    this.recoloured.clear();
  }

  /** Sort every part of every model into batches (after people were added). */
  private build(): void {
    this.clear();
    const byKey = new Map<string, { geometry: THREE.BufferGeometry; map: THREE.Texture | null; parts: [Entry, THREE.Mesh][] }>();
    for (const entry of this.entries) {
      entry.parts = [];
      entry.joints = [];
      entry.level = 'hidden';
      entry.person.mesh.traverse((o) => {
        const part = o as THREE.Mesh;
        if (!part.isMesh) {
          entry.joints.push(o);
          return;
        }
        const map = (part.material as THREE.MeshStandardMaterial).map;
        const key = `${part.geometry.uuid}:${map?.uuid ?? ''}`;
        let group = byKey.get(key);
        if (!group) byKey.set(key, (group = { geometry: part.geometry, map, parts: [] }));
        group.parts.push([entry, part]);
      });
    }

    for (const [key, { geometry, map, parts }] of byKey) {
      let material = this.materials.get(key);
      // White: each instance brings its own colour.
      if (!material) this.materials.set(key, (material = new THREE.MeshStandardMaterial({ color: 0xffffff, map, flatShading: true, roughness: 0.85 })));
      const batch: Batch = { mesh: this.instanced('near', geometry, material, parts.length), owners: [] };
      for (const [entry, part] of parts) entry.parts.push({ part, batch, index: 0 });
    }
    if (this.entries.length) this.far = this.farBuffers(this.entries.length * FarModel.BOXES);
    this.stale = false;
  }

  private farBuffers(size: number): FarBuffers {
    // Its own copy of the box: the swing data hangs on the geometry.
    const geometry = BOX.clone();
    const pivot = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4);
    const axis = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3);
    pivot.setUsage(THREE.DynamicDrawUsage);
    axis.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aSwingPivot', pivot);
    geometry.setAttribute('aSwingAxis', axis);
    const mesh = this.instanced('far', geometry, this.farMaterials.material, size);
    // Shadows swing along.
    mesh.customDepthMaterial = this.farMaterials.depth;
    return { mesh, pivot, axis };
  }

  private instanced(name: string, geometry: THREE.BufferGeometry, material: THREE.Material, size: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, size);
    mesh.name = name;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Who is in view is decided per person, not per batch.
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }
}
