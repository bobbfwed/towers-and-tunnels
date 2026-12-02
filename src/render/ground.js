// The ground as the drawing sees it. The rules count the cells of a standing piece (a wall, a
// tower, a door) as solid, so world.top over a wall is the wall's top. The drawing shows pieces
// as models (pieces.js), so for the ground mesh, the cut face, the X-ray, where a worker's feet
// go and whether a worker is underground, the top of a column is the highest solid cell that is
// not part of a piece: the ground under and beside a wall is drawn as ground. Pure: no WebGL.

import { LEVELS, MATERIALS } from '../sim/constants.js';

/** 1 for materials that are ground: solid and not a piece's (isPieceMaterial). */
export const GROUND_SOLID = new Uint8Array(256);
/** 1 for the materials of piece cells. */
export const PIECE_CELL = new Uint8Array(256);
for (let m = 0; m < MATERIALS.length; m++) {
  GROUND_SOLID[m] = MATERIALS[m].solid && !MATERIALS[m].piece ? 1 : 0;
  PIECE_CELL[m] = MATERIALS[m].piece ? 1 : 0;
}

/**
 * The top of column `column` (y * width + x) for drawing: world.top, except where a piece stands
 * on the column's top, then the highest ground cell under it (0 if none). Costs one extra read
 * for columns no piece has ever stood on (the pieces' column index).
 */
export function groundTop(world, column) {
  const t = world.top[column];
  const pc = world.pieces;
  if (pc === undefined || pc.head[column] === -1) return t;
  const cells = world.cells, b = column * LEVELS;
  if (GROUND_SOLID[cells[b + t]] === 1) return t;
  let z = t - 1;
  while (z > 0 && GROUND_SOLID[cells[b + z]] === 0) z--;
  return z < 0 ? 0 : z;
}
