import * as THREE from 'three';

/**
 * The walk of distant people, done on the graphics card: their boxes are written once, standing,
 * and the vertex shader swings arms and legs from one shared stride value. Per instance:
 *   aSwingPivot  the world point the box turns around, and how far (radians; 0 stays still)
 *   aSwingAxis   the person's sideways axis (x, z) and where in the stride they are
 */
export const stride = { value: 0 };

const HEAD = /* glsl */ `
attribute vec4 aSwingPivot;
attribute vec3 aSwingAxis;
uniform float uStride;
vec4 walkSwing( vec4 p ) {
  if ( aSwingPivot.w == 0.0 ) return p;
  float angle = aSwingPivot.w * sin( uStride + aSwingAxis.z );
  vec3 k = vec3( aSwingAxis.x, 0.0, aSwingAxis.y );
  vec3 v = p.xyz - aSwingPivot.xyz;
  v = v * cos( angle ) + cross( k, v ) * sin( angle ) + k * dot( k, v ) * ( 1.0 - cos( angle ) );
  return vec4( aSwingPivot.xyz + v, p.w );
}
`;

/** The two places three.js applies an instance's matrix to a vertex. */
export const SWING_PATCHES = [
  { chunk: 'project_vertex', line: 'mvPosition = instanceMatrix * mvPosition;', swung: 'mvPosition = walkSwing( instanceMatrix * mvPosition );' },
  { chunk: 'worldpos_vertex', line: 'worldPosition = instanceMatrix * worldPosition;', swung: 'worldPosition = walkSwing( instanceMatrix * worldPosition );' },
] as const;

function patch(material: THREE.Material): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStride = stride;
    let code = shader.vertexShader.replace('#include <common>', `#include <common>\n${HEAD}`);
    for (const { chunk, line, swung } of SWING_PATCHES) code = code.replace(`#include <${chunk}>`, THREE.ShaderChunk[chunk].replace(line, swung));
    shader.vertexShader = code;
  };
  material.customProgramCacheKey = () => 'walk-swing';
}

/** The material for the boxes, and the one their shadows need to swing along. */
export function swingMaterials(): { material: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.85 });
  const depth = new THREE.MeshDepthMaterial();
  patch(material);
  patch(depth);
  return { material, depth };
}
