// Where the cutaway's cut goes. Pure: no WebGL, no DOM, so it is tested in Node.
//
// The cut is a vertical plane along the tile grid: either "x = c" (it runs north-south) or
// "y = c" (it runs east-west), c a whole number, a boundary between two rows or columns of tiles.
// Everything on one side of it (the camera's side) is not drawn; the cut face is drawn on the
// plane, showing the slice of cells just behind it.
//
// The cut always faces the camera: of the four ways it can run, the one taken is the one whose
// face the camera looks at most squarely, which follows from the camera's turn. Turn 0 looks
// north, so the camera stands to the south: the cut runs east-west and the south side goes.
//
// The cut is kept through one tile of the map, the "cut tile": when the camera turns far enough
// for the cut to change over, the new cut still has that tile in its slice, so the picture does
// not jump to another part of the map.

const QUARTER = Math.PI / 2;
// How far past the half-way mark (45 degrees) the turn must go before the cut changes over:
// without it a camera resting near 45 degrees would flicker between two cuts.
export const CUT_HYSTERESIS = 8 * Math.PI / 180;

// Per quarter of the turn (0: looking north, 1: east, 2: south, 3: west):
//   axis: 0 for a plane x = c, 1 for a plane y = c;
//   side: +1 if the removed side is where that coordinate is greater than c, -1 if smaller.
const AXIS = [1, 0, 1, 0];
const SIDE = [1, -1, -1, 1];
// The compass letter of the far side (away from the camera) and of the near side.
const AWAY = ['N', 'E', 'S', 'W'];
const NEAR = ['S', 'W', 'N', 'E'];

/** The turn brought into -PI..PI. */
function wrap(a) {
  a %= 2 * Math.PI;
  if (a > Math.PI) a -= 2 * Math.PI;
  else if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/**
 * The quarter (0 north, 1 east, 2 south, 3 west: the way the camera looks) for a camera turn in
 * radians. With `previous` (a quarter, or -1 for none) the answer stays the same until the turn
 * is CUT_HYSTERESIS past the half-way mark.
 */
export function quarterForTurn(turn, previous = -1) {
  if (previous >= 0) {
    const off = wrap(turn - previous * QUARTER);
    if (Math.abs(off) <= QUARTER / 2 + CUT_HYSTERESIS) return previous;
  }
  const q = Math.round(wrap(turn) / QUARTER);
  return ((q % 4) + 4) % 4;
}

/**
 * The cut for a quarter through tile (tx, ty), written into `out` (also returned):
 *   axis, side   as above
 *   c            the plane's coordinate (a tile boundary)
 *   slice        the row (axis 1) or column (axis 0) of cells just behind the plane: always the
 *                cut tile's own row or column
 *   length       how many tiles the cut runs across the map
 *   plane        Float32Array(4) (a, b, c, d): a fragment at world point p is removed when
 *                a*p.x + b*p.y + c*p.z > d. eps keeps faces lying on the plane itself.
 */
export function cutFor(quarter, tx, ty, world, out = createCut(), eps = 0.001) {
  const axis = AXIS[quarter], side = SIDE[quarter];
  const t = axis === 1 ? ty : tx;
  out.quarter = quarter;
  out.axis = axis;
  out.side = side;
  out.c = side > 0 ? t + 1 : t;
  out.slice = t;
  out.length = axis === 1 ? world.width : world.height;
  out.plane[0] = axis === 0 ? side : 0;
  out.plane[1] = axis === 1 ? side : 0;
  out.plane[2] = 0;
  out.plane[3] = side * out.c + eps;
  return out;
}

/**
 * A cut that glides with a point (a followed worker, drawn between tiles) instead of jumping from
 * row to row: the plane stands half a tile in front of the point (toward the camera), so the
 * worker's figure is never cut, and moves on smoothly. Its slice is still a whole row or column,
 * the one the plane now runs through, so the cut face is rebuilt only when that changes; the face
 * is drawn shifted along the plane's normal by `shift` (cutface.js builds it at the row's edge).
 * Writes { tile, shift } into out: tile the slice's row (axis 1) or column (axis 0), shift what is
 * added to the plane's coordinate c of cutFor (between -1 and 0 when the removed side is the
 * greater coordinate, between 0 and 1 otherwise). rows: the map's size along the normal.
 */
export function glidingCut(quarter, px, py, rows, out) {
  const axis = AXIS[quarter], side = SIDE[quarter];
  const p = (axis === 1 ? py : px) + 0.5 * side;
  let t = side > 0 ? Math.ceil(p) - 1 : Math.floor(p);
  if (t < 0) t = 0; else if (t > rows - 1) t = rows - 1;
  const c = side > 0 ? t + 1 : t;
  let shift = p - c;
  // Keep the plane within its slice's row (only off the map's edge would it leave it).
  if (side > 0) shift = Math.min(0, Math.max(-0.999, shift));
  else shift = Math.max(0, Math.min(0.999, shift));
  out.tile = t;
  out.shift = shift;
  out.axis = axis;
  return out;
}

export function createCut() {
  return { quarter: 0, axis: 1, side: 1, c: 0, slice: 0, length: 0, plane: new Float32Array(4) };
}

/**
 * For the slider: which way is "away from the camera" along the cut's normal. Returns +1 if away
 * is the growing coordinate (east, south), -1 if it is the shrinking one (north, west).
 */
export function awaySign(quarter) {
  return quarter === 1 || quarter === 2 ? 1 : -1;
}

/** Compass letters for the slider's ends: [near (left), far (right)]. */
export function sliderEnds(quarter) {
  return [NEAR[quarter], AWAY[quarter]];
}

/** Slider position (0 = nearest the camera) to the cut tile's coordinate, and back. */
export function sliderToTile(quarter, v, length) {
  return awaySign(quarter) > 0 ? v : length - 1 - v;
}
export const tileToSlider = sliderToTile; // the same mapping both ways
