import * as THREE from 'three';
import type { GameModule } from '../core/module';
import type { Rng } from '../core/rng';
import { GRAVITY, type World } from '../core/world';

/**
 * Blood and the parts that come off: drops in the air, splats and pools on the ground, and severed
 * limbs that fly and land. Everything is capped; the oldest goes first.
 */
const MAX_DROPS = 900;
const MAX_SPLATS = 900;
/** Kept apart from the splats, so a lot of dripping never wipes the pool under a body. */
const MAX_POOLS = 150;
const MAX_PIECES = 80;
const POOL_TIME = 4;
const BLOOD = 0x8c0b0b;
/** Splats lie this far above the ground, each a hair apart so they do not flicker. */
const LIFT = 0.014;

interface Drop {
  p: THREE.Vector3;
  v: THREE.Vector3;
  ground: number;
  size: number;
}

interface Piece {
  object: THREE.Object3D;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  ground: number;
  landed: boolean;
}

interface Pool {
  slot: number;
  at: THREE.Vector3;
  radius: number;
  age: number;
}

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const scale = new THREE.Vector3();
const position = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class GoreModule implements GameModule {
  readonly id = 'gore';
  private readonly group = new THREE.Group();
  private readonly drops: Drop[] = [];
  private readonly pieces: Piece[] = [];
  private pools: Pool[] = [];
  private dropMesh!: THREE.InstancedMesh;
  private splatMesh!: THREE.InstancedMesh;
  private splats = 0;
  private poolMesh!: THREE.InstancedMesh;
  private poolCount = 0;
  private rng!: Rng;

  init(world: World): void {
    this.rng = world.rng.fork('gore');
    this.group.name = 'gore';
    this.dropMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), new THREE.MeshStandardMaterial({ color: BLOOD, roughness: 0.4 }), MAX_DROPS);
    const circle = new THREE.CircleGeometry(1, 9).rotateX(-Math.PI / 2);
    this.splatMesh = new THREE.InstancedMesh(circle, new THREE.MeshStandardMaterial({ color: 0x6e0707, roughness: 0.35 }), MAX_SPLATS);
    this.splatMesh.receiveShadow = true;
    this.poolMesh = new THREE.InstancedMesh(circle, this.splatMesh.material, MAX_POOLS);
    this.poolMesh.receiveShadow = true;
    for (const mesh of [this.dropMesh, this.splatMesh, this.poolMesh]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    world.scene.add(this.group);
  }

  /** Blood thrown out of a wound, mostly the way the bullet went. */
  spray(at: THREE.Vector3, direction: THREE.Vector3, ground: number, count: number): void {
    for (let i = 0; i < count; i++) {
      // A third comes back out of the way in.
      const along = i % 3 === 0 ? -this.rng.range(0.3, 1.5) : this.rng.range(0.8, 4);
      const v = direction.clone().multiplyScalar(along);
      v.x += this.rng.range(-0.9, 0.9);
      v.y += this.rng.range(-0.2, 1.8);
      v.z += this.rng.range(-0.9, 0.9);
      this.addDrop(at, v, ground, this.rng.range(0.012, 0.032));
    }
  }

  /** A drop or two falling from a wound; `spurt` throws them upwards. */
  drip(at: THREE.Vector3, ground: number, spurt = 0): void {
    const v = new THREE.Vector3(this.rng.range(-0.3, 0.3), spurt * this.rng.range(0.4, 1), this.rng.range(-0.3, 0.3));
    this.addDrop(at, v, ground, this.rng.range(0.01, 0.022));
  }

  private addDrop(at: THREE.Vector3, v: THREE.Vector3, ground: number, size: number): void {
    if (this.drops.length >= MAX_DROPS) this.drops.shift();
    this.drops.push({ p: at.clone(), v, ground, size });
  }

  /** A spot of blood on the ground. */
  splat(x: number, ground: number, z: number, radius: number): void {
    const slot = this.splats++ % MAX_SPLATS;
    this.place(this.splatMesh, slot, position.set(x, ground + LIFT + (slot % 7) * 0.0006, z), radius);
    this.splatMesh.count = Math.min(this.splats, MAX_SPLATS);
  }

  /** A pool that spreads out under someone. */
  pool(x: number, ground: number, z: number, radius: number): void {
    const slot = this.poolCount++ % MAX_POOLS;
    this.pools = this.pools.filter((p) => p.slot !== slot);
    const at = new THREE.Vector3(x, ground + LIFT + 0.005, z);
    this.pools.push({ slot, at, radius, age: 0 });
    this.place(this.poolMesh, slot, at, 0.05);
    this.poolMesh.count = Math.min(this.poolCount, MAX_POOLS);
  }

  private place(mesh: THREE.InstancedMesh, slot: number, at: THREE.Vector3, radius: number): void {
    // Not quite round, and turned differently each time.
    quaternion.setFromAxisAngle(UP, slot * 2.4);
    mesh.setMatrixAt(slot, matrix.compose(at, quaternion, scale.set(radius, 1, radius * (0.7 + (slot % 5) * 0.08))));
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Send a severed part flying. It lies where it lands. */
  fling(object: THREE.Object3D, at: THREE.Vector3, turned: THREE.Quaternion, direction: THREE.Vector3, ground: number): void {
    object.position.copy(at);
    object.quaternion.copy(turned);
    this.group.add(object);
    const v = direction.clone().multiplyScalar(this.rng.range(1.5, 3));
    v.x += this.rng.range(-0.8, 0.8);
    v.y = this.rng.range(1.2, 2.6);
    v.z += this.rng.range(-0.8, 0.8);
    const spin = new THREE.Vector3(this.rng.range(-9, 9), this.rng.range(-5, 5), this.rng.range(-9, 9));
    this.pieces.push({ object, v, spin, ground, landed: false });
    if (this.pieces.length > MAX_PIECES) this.group.remove(this.pieces.shift()!.object);
  }

  afterPhysics(dt: number): void {
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.v.y += GRAVITY * dt;
      d.p.addScaledVector(d.v, dt);
      if (d.p.y > d.ground) continue;
      this.splat(d.p.x, d.ground, d.p.z, d.size * this.rng.range(1.5, 3.5));
      this.drops.splice(i, 1);
    }
    this.drops.forEach((d, i) => this.dropMesh.setMatrixAt(i, matrix.makeScale(d.size, d.size, d.size).setPosition(d.p)));
    this.dropMesh.count = this.drops.length;
    this.dropMesh.instanceMatrix.needsUpdate = true;

    for (const piece of this.pieces) if (!piece.landed) this.flyPiece(piece, dt);

    for (let i = this.pools.length - 1; i >= 0; i--) {
      const p = this.pools[i];
      p.age += dt;
      const t = Math.min(1, p.age / POOL_TIME);
      this.place(this.poolMesh, p.slot, p.at, p.radius * (0.1 + 0.9 * Math.sqrt(t)));
      if (t === 1) this.pools.splice(i, 1);
    }
  }

  private flyPiece(piece: Piece, dt: number): void {
    const { object, v, spin } = piece;
    v.y += GRAVITY * dt;
    object.position.addScaledVector(v, dt);
    object.rotation.x += spin.x * dt;
    object.rotation.y += spin.y * dt;
    object.rotation.z += spin.z * dt;
    if (object.position.y > piece.ground + 0.05 || v.y > 0) return;
    piece.landed = true;
    // Flat on the ground, whichever way round it came down.
    object.position.y = piece.ground + 0.05;
    object.rotation.set(Math.PI / 2, 0, object.rotation.z, 'ZXY');
    this.splat(object.position.x, piece.ground, object.position.z, 0.1);
  }

  snapshot() {
    return { drops: this.drops.length, splats: this.splatMesh.count, pools: this.poolMesh.count, pieces: this.pieces.length };
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
    this.poolMesh.dispose();
    for (const mesh of [this.dropMesh, this.splatMesh]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}
