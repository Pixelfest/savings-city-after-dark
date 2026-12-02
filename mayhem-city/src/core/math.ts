/** Small helpers shared by everything. */

export const DEG = Math.PI / 180;

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/**
 * City-file facing (degrees, 0 = north, 90 = east) → three.js rotation.y (radians).
 * A model faces -z at rotation 0; turning it to the east (+x) is a rotation of -90°.
 */
export const facingToYaw = (facing: number): number => -facing * DEG;

/** three.js rotation.y → facing in degrees, 0…360. */
export const yawToFacing = (yaw: number): number => {
  const f = (-yaw / DEG) % 360;
  return f < 0 ? f + 360 : f;
};

/** Round for snapshots, so they read well and compare cleanly. */
export const round = (v: number, digits = 4): number => {
  const m = 10 ** digits;
  return Math.round(v * m) / m + 0; // + 0 turns -0 into 0
};
