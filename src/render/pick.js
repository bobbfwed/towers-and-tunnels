// Finds what a ray from the camera hits: the first solid cell along it, and the face it entered
// by. It steps from cell to cell (a 3D grid walk), so it costs a few dozen cell reads and never
// looks at triangles. The ground is drawn with sloped tops, so a tap near the edge of a slope
// may pick the cell beside the one drawn there; for blasting and choosing a tile that is fine.

import { LEVELS, MATERIALS } from '../sim/constants.js';

// The face a ray entered a cell by.
export const FACE_NONE = -1;  // the ray started inside the cell
export const FACE_TOP = 0;    // came down through the top
export const FACE_BOTTOM = 1;
export const FACE_EAST = 2;   // came in through the east side (the ray was going west)
export const FACE_WEST = 3;
export const FACE_SOUTH = 4;
export const FACE_NORTH = 5;

const SOLID = new Uint8Array(256);
for (let m = 0; m < MATERIALS.length; m++) SOLID[m] = MATERIALS[m].solid ? 1 : 0;

/** A reusable result for pickCell. */
export function createPick() {
  return { x: 0, y: 0, z: 0, face: FACE_NONE, t: 0 };
}

/**
 * Walks the ray o + t * d (t >= 0) through the map. On a hit fills `out` (cell, face entered,
 * distance t along d) and returns true; returns false if the ray leaves the map without
 * touching a solid cell. Outside the map there is nothing to hit.
 */
export function pickCell(world, ox, oy, oz, dx, dy, dz, out) {
  const W = world.width, H = world.height, cells = world.cells;
  // Clip the ray to the map's box [0, W] x [0, H] x [0, LEVELS].
  let t0 = 0, t1 = Infinity, axis = -1;
  const lo = [0, 0, 0], hi = [W, H, LEVELS], o = [ox, oy, oz], d = [dx, dy, dz];
  for (let k = 0; k < 3; k++) {
    if (d[k] === 0) {
      if (o[k] < lo[k] || o[k] > hi[k]) return false;
      continue;
    }
    let a = (lo[k] - o[k]) / d[k], b = (hi[k] - o[k]) / d[k];
    if (a > b) { const s = a; a = b; b = s; }
    if (a > t0) { t0 = a; axis = k; }
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }
  // Start a hair inside the box so the first cell is the one entered.
  const ts = t0 + 1e-7;
  let x = Math.floor(ox + dx * ts), y = Math.floor(oy + dy * ts), z = Math.floor(oz + dz * ts);
  if (x < 0) x = 0; if (x >= W) x = W - 1;
  if (y < 0) y = 0; if (y >= H) y = H - 1;
  if (z < 0) z = 0; if (z >= LEVELS) z = LEVELS - 1;
  let face = axis === -1 ? FACE_NONE : entered(axis, d[axis]);

  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  // Distance along the ray to the next cell boundary on each axis, and between boundaries.
  const ddx = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const ddy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  const ddz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
  let nx = dx !== 0 ? ((dx > 0 ? x + 1 : x) - ox) / dx : Infinity;
  let ny = dy !== 0 ? ((dy > 0 ? y + 1 : y) - oy) / dy : Infinity;
  let nz = dz !== 0 ? ((dz > 0 ? z + 1 : z) - oz) / dz : Infinity;
  let t = t0;

  for (;;) {
    if (SOLID[cells[(y * W + x) * LEVELS + z]] === 1) {
      out.x = x; out.y = y; out.z = z; out.face = face; out.t = t;
      return true;
    }
    if (nx <= ny && nx <= nz) {
      t = nx; nx += ddx; x += sx; face = sx > 0 ? FACE_WEST : FACE_EAST;
      if (x < 0 || x >= W) return false;
    } else if (ny <= nz) {
      t = ny; ny += ddy; y += sy; face = sy > 0 ? FACE_NORTH : FACE_SOUTH;
      if (y < 0 || y >= H) return false;
    } else {
      t = nz; nz += ddz; z += sz; face = sz > 0 ? FACE_BOTTOM : FACE_TOP;
      if (z < 0 || z >= LEVELS) return false;
    }
    if (t > t1 + 1e-6) return false;
  }
}

function entered(axis, dir) {
  if (axis === 0) return dir > 0 ? FACE_WEST : FACE_EAST;
  if (axis === 1) return dir > 0 ? FACE_NORTH : FACE_SOUTH;
  return dir > 0 ? FACE_BOTTOM : FACE_TOP;
}
