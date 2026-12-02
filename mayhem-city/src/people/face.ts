import * as THREE from 'three';

/**
 * Faces for the box-headed models: pixel art on a texture, no modeled eyes, nose or mouth. Each
 * face is one 16×8 image: the left half is the face, the right half plain white for the other
 * five sides of the head, so a head is one material and one draw call. (A separate material for
 * the front would make the head draw six times.)
 */

/** The faces, top row first. Edit these to redraw them; `.` is bare skin. */
export const FACES = {
  man: [
    '........',
    '........', // the hair or cap covers part of the top
    '.bb..bb.',
    '..e..e..',
    '...nn...',
    '........',
    '..mmmm..',
    '........',
  ],
  // Sits a row lower: the fringe covers the top two rows.
  casual: [
    '........',
    '........',
    '........',
    '.bb..bb.',
    '.le..el.',
    '...nn...',
    '.c.rr.c.',
    '........',
  ],
  dress: [
    '........',
    '........',
    '.bb..bb.',
    '.ll..ll.',
    '.ie..ei.',
    '...nn...',
    '..rrrr..',
    '........',
  ],
  sporty: [
    '........',
    '........',
    '.bb..bb.',
    '..e..e..',
    '.c.nn.c.',
    '........',
    '...mm...',
    '........',
  ],
  // Neutral adults: no lashes, lipstick or heavy brows.
  calm: [
    '........',
    '........',
    '..b..b..',
    '..e..e..',
    '...nn...',
    '........',
    '...mm...',
    '........',
  ],
  open: [
    '........',
    '........',
    '.bb..bb.',
    '.ie..ei.',
    '...nn...',
    '........',
    '..mmmm..',
    '........',
  ],
  // Children: no brows to speak of, eyes low on a big head.
  kid: [
    '........',
    '........',
    '........',
    '.ee..ee.',
    '.ee..ee.',
    '...nn...',
    '...mm...',
    '........',
  ],
  freckles: [
    '........',
    '........',
    '........',
    '..e..e..',
    '..e..e..',
    '.f.nn.f.',
    '..mmmm..',
    '........',
  ],
  cheeks: [
    '........',
    '........',
    '........',
    '.ie..ei.',
    '........',
    '.c.nn.c.',
    '...mm...',
    '........',
  ],
  girl: [
    '........',
    '........',
    '........',
    '.ll..ll.',
    '..e..e..',
    '.c.nn.c.',
    '...rr...',
    '........',
  ],
} as const satisfies Record<string, readonly string[]>;

export type FaceName = keyof typeof FACES;

/** Pixel colours. They multiply the skin colour, so white would be bare skin. */
const INK: Record<string, readonly [number, number, number]> = {
  '.': [255, 255, 255],
  b: [110, 80, 60], // brow
  e: [30, 30, 42], // eye
  n: [205, 188, 182], // nose, a slightly darker patch of skin
  m: [195, 100, 100], // mouth
  l: [45, 32, 34], // lashes
  i: [95, 140, 205], // iris
  r: [220, 60, 90], // lipstick
  c: [255, 175, 170], // rosy cheek
  f: [205, 150, 110], // freckle
};

const SIZE = 8;

function faceTexture(rows: readonly string[]): THREE.DataTexture {
  const width = SIZE * 2;
  const data = new Uint8Array(width * SIZE * 4).fill(255);
  rows.forEach((row, fromTop) => {
    // Texture rows start at the bottom.
    const y = SIZE - 1 - fromTop;
    for (let x = 0; x < SIZE; x++) data.set([...INK[row[x]], 255], (y * width + x) * 4);
  });
  const t = new THREE.DataTexture(data, width, SIZE);
  // Hard pixels, no filtering.
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** A unit box whose front (-z) shows the face half of the texture and the rest plain white. */
function faceHead(): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const uv = g.getAttribute('uv');
  const normal = g.getAttribute('normal');
  for (let i = 0; i < uv.count; i++) {
    if (normal.getZ(i) < -0.5) uv.setX(i, uv.getX(i) * 0.5);
    else uv.setXY(i, 0.75, 0.5);
  }
  g.clearGroups(); // one material, one draw call
  return g;
}

export const FACE_HEAD = faceHead();

const textures = new Map<FaceName, THREE.DataTexture>();
const materials = new Map<string, THREE.MeshStandardMaterial>();

/** One shared head material per face and skin colour. */
export function faceMaterial(face: FaceName, skin: number): THREE.MeshStandardMaterial {
  const key = `${face}:${skin}`;
  let m = materials.get(key);
  if (!m) {
    let map = textures.get(face);
    if (!map) {
      map = faceTexture(FACES[face]);
      textures.set(face, map);
    }
    m = new THREE.MeshStandardMaterial({ color: skin, map, flatShading: true, roughness: 0.85 });
    materials.set(key, m);
  }
  return m;
}
