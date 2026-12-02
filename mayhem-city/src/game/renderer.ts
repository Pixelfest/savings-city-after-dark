import * as THREE from 'three';
import type { DetailSettings } from '../core/detail';

const SKY = 0xbfd8ee;
const SUN_OFFSET = new THREE.Vector3(30, 55, 20);
/** Half size of the area around the focus point that gets shadows. */
const SHADOW_RANGE = 45;

/** The WebGL renderer, sky, fog and lights, set up for a detail level. */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
  readonly hemi = new THREE.HemisphereLight(0xdcecff, 0x5d6b40, 1.1);
  private detail: DetailSettings;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly scene: THREE.Scene,
    detail: DetailSettings,
  ) {
    this.detail = detail;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: detail.antialias, powerPreference: 'high-performance' });
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    // Counted per frame, not per pass (the view model is a second pass).
    this.gl.info.autoReset = false;
    scene.background = new THREE.Color(SKY);
    scene.fog = new THREE.Fog(SKY, detail.viewDistance * 0.45, detail.viewDistance);
    const cam = this.sun.shadow.camera;
    cam.left = -SHADOW_RANGE;
    cam.right = SHADOW_RANGE;
    cam.top = SHADOW_RANGE;
    cam.bottom = -SHADOW_RANGE;
    cam.near = 1;
    cam.far = 200;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    scene.add(this.sun, this.sun.target, this.hemi);
    this.applyDetail(detail);
  }

  /** Where the sun shines from. */
  readonly sunDirection = SUN_OFFSET.clone().normalize();

  applyDetail(detail: DetailSettings): void {
    const shadowsChanged = detail.shadows !== this.detail.shadows || detail.shadowMapSize !== this.detail.shadowMapSize;
    this.detail = detail;
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, detail.maxPixelRatio));
    this.gl.shadowMap.enabled = detail.shadows;
    this.sun.castShadow = detail.shadows;
    this.sun.shadow.mapSize.set(detail.shadowMapSize, detail.shadowMapSize);
    if (this.sun.shadow.map) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    const fog = this.scene.fog as THREE.Fog;
    fog.near = detail.viewDistance * 0.45;
    fog.far = detail.viewDistance;
    if (shadowsChanged)
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
      });
  }

  resize(width: number, height: number): void {
    this.gl.setSize(width, height, false);
  }

  /**
   * Fog and the camera's near and far planes for this frame, with the haze starting `haze` metres
   * further out. Call before anything asks the camera what it sees.
   */
  prepare(camera: THREE.Camera, haze = 0): void {
    const fog = this.scene.fog as THREE.Fog;
    fog.near = this.detail.viewDistance * 0.45 + haze;
    fog.far = this.detail.viewDistance + haze;
    if (camera instanceof THREE.PerspectiveCamera) {
      // Seen from above, a further near plane keeps road surfaces from flickering into each other.
      const near = Math.max(0.1, haze / 20);
      const far = this.detail.viewDistance * 1.2 + haze;
      if (camera.near !== near || camera.far !== far) {
        camera.near = near;
        camera.far = far;
        camera.updateProjectionMatrix();
      }
    }
  }

  /** Draw the world, then `overlay` (the gun in your hands) on top of all of it. */
  render(camera: THREE.Camera, focus: THREE.Vector3, overlay?: { scene: THREE.Scene; camera: THREE.Camera }): void {
    this.sun.position.copy(focus).add(SUN_OFFSET);
    this.sun.target.position.copy(focus);
    this.gl.info.reset();
    this.gl.render(this.scene, camera);
    if (!overlay) return;
    this.gl.autoClear = false;
    this.gl.clearDepth();
    this.gl.render(overlay.scene, overlay.camera);
    this.gl.autoClear = true;
  }

  dispose(): void {
    this.gl.dispose();
  }
}
