// Where a drawn worker's feet go. The simulation thinks in whole cells: a worker's soles are at
// the height of its feet cell. The ground is drawn with sloped tops, though, so a worker on the
// surface must stand on the drawn slope, or it floats over the low half of a tile and sinks into
// the high half. Underground (tunnels, cavern floors) every floor is flat, so the cell height is
// right there. Pure: no WebGL, so it is tested in Node.

import { LEVELS, MATERIALS } from '../sim/constants.js';
import { surfaceHeight } from './mesher.js';
import { groundTop } from './ground.js';

const SOLID = new Uint8Array(256);
for (let m = 0; m < MATERIALS.length; m++) SOLID[m] = MATERIALS[m].solid ? 1 : 0;

/**
 * Height of the soles of a worker drawn at (x, y) (tile units) whose height from the simulation
 * is simZ (its feet cell level, a fraction in the middle of a move).
 * A worker counts as on the surface when simZ is within one level of the level just above the
 * column's top: no other floor can be that close, because a worker needs two free cells. Then
 * the answer is the height of the drawn surface under (x, y), with its slope in out[1] and
 * out[2]. Anywhere else (a tunnel, a ledge under an overhang, the air over a ravine) it is simZ
 * itself, with no slope. out[0] gets the height, which is also returned.
 */
export function standHeight(world, x, y, simZ, out) {
  const W = world.width, H = world.height;
  let tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0) tx = 0; else if (tx >= W) tx = W - 1;
  if (ty < 0) ty = 0; else if (ty >= H) ty = H - 1;
  const above = groundTop(world, ty * W + tx) + 1;
  const d = simZ - above;
  if (d > -1 && d < 1) return surfaceHeight(world, x, y, out);
  out[0] = simZ; out[1] = 0; out[2] = 0;
  return simZ;
}

/**
 * The floor under a point in the air (for the shadow of a falling worker): the first solid cell
 * below level z in column floor(x), floor(y). If that is the column's top, the drawn sloped
 * surface; otherwise the flat top of that cell. Same out[] as standHeight.
 */
export function floorBelow(world, x, y, z, out) {
  const W = world.width, H = world.height;
  let tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0) tx = 0; else if (tx >= W) tx = W - 1;
  if (ty < 0) ty = 0; else if (ty >= H) ty = H - 1;
  const column = ty * W + tx, top = groundTop(world, column);
  let c = Math.floor(z) - 1;
  if (c >= LEVELS) c = LEVELS - 1;
  // A piece's top (a wall walk) is a floor too, so the cells are looked at even above the ground.
  if (c >= world.top[column]) c = world.top[column];
  else {
    const cells = world.cells, b = column * LEVELS;
    while (c > 0 && SOLID[cells[b + c]] === 0) c--;
    if (c < 0) c = 0;
  }
  if (c === top) return surfaceHeight(world, x, y, out);
  out[0] = c + 1; out[1] = 0; out[2] = 0;
  return c + 1;
}
