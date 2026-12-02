import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { GameModule } from '../core/module';
import type { World } from '../core/world';

const GRASS = new THREE.Color(0x7da453);
const WALL_HEIGHT = 6;

/** A flat, low-poly ground with a 1 m grid and invisible walls at the edges. */
export class GroundModule implements GameModule {
  readonly id = 'ground';
  readonly group = new THREE.Group();
  grid!: THREE.GridHelper;

  init(world: World): void {
    const size = world.city.ground.size;
    const rng = world.rng.fork('ground');

    // Flat triangles, each with its own slightly different shade of green.
    const segments = Math.max(1, Math.min(100, Math.round(size / 4)));
    const geo = new THREE.PlaneGeometry(size, size, segments, segments).toNonIndexed();
    geo.rotateX(-Math.PI / 2);
    const count = geo.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    const c = new THREE.Color();
    for (let tri = 0; tri < count / 3; tri++) {
      c.copy(GRASS).offsetHSL(rng.range(-0.012, 0.012), rng.range(-0.04, 0.04), rng.range(-0.035, 0.035));
      for (let v = 0; v < 3; v++) c.toArray(colors, (tri * 3 + v) * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // Real normals (all up) rather than flatShading: big triangles clipped by the camera's near
    // plane got black derived normals in software WebGL.
    const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    ground.name = 'ground';
    ground.receiveShadow = true;
    this.group.add(ground);

    this.grid = new THREE.GridHelper(size, size, 0x2f4a22, 0x2f4a22);
    const gm = this.grid.material as THREE.Material;
    gm.transparent = true;
    gm.opacity = 0.18;
    gm.depthWrite = false;
    this.grid.position.y = 0.01;
    this.group.add(this.grid);
    world.scene.add(this.group);

    // Physics: a thick slab with its top at y = 0, and walls so nothing leaves the field.
    const half = size / 2;
    const body = world.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.physics.createCollider(RAPIER.ColliderDesc.cuboid(half, 1, half).setTranslation(0, -1, 0), body);
    const t = 0.5;
    const walls: [number, number, number, number][] = [
      [0, -half - t, half + t, t],
      [0, half + t, half + t, t],
      [-half - t, 0, t, half + t],
      [half + t, 0, t, half + t],
    ];
    for (const [x, z, hx, hz] of walls)
      world.physics.createCollider(RAPIER.ColliderDesc.cuboid(hx, WALL_HEIGHT / 2, hz).setTranslation(x, WALL_HEIGHT / 2, z), body);
  }

  dispose(world: World): void {
    world.scene.remove(this.group);
  }
}
