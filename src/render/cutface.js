// The cut face of the cutaway: one flat picture, on the cut plane, of the slice of cells just
// behind it (see cut.js). Pure: no WebGL, no DOM, so it runs (and is tested) in Node.
//
// What each cell of the slice shows, for the viewing player:
//   - a known solid cell: its material (the palette's side colour; the fragment shader adds the
//     cell grid, a little shade per cell and the flecks of ore and sulfur);
//   - an unknown cell, solid or not: plain dark (KIND_UNKNOWN);
//   - a known hollow (air): nothing, so the player looks into the tunnel or cavern, whose walls
//     are the normal ground mesh behind;
//   - known water: a water-blue quad (a cavern pool, or a pond the cut passes through).
// The top cell of each column is cut to the drawn surface: its upper edge follows the same
// corner heights as the sloped ground quad there, so the face meets the land without a step,
// and a thin strip of the surface colour (grass, road) runs along it, like a rim of turf.
//
// Cells of one column in a row with the same look are merged into one quad: the shader draws the
// cell grid from the world position, so nothing is lost and the mesh stays small (a few quads
// per column).
//
// A vertex is 16 bytes: x y z as float32 (world units), then r g b and the kind as bytes.

import { LEVELS, WATER, TOPSOIL, FLAG_PATH, OBJ_CROP } from '../sim/constants.js';
import { LOOK } from './palette.js';
import { surfaceCorners } from './mesher.js';
import { groundTop, GROUND_SOLID, PIECE_CELL } from './ground.js';
import { isSeen } from '../sim/roster.js';

export const CUT_VERTEX_BYTES = 16;
const QUAD_BYTES = 4 * CUT_VERTEX_BYTES;

export const KIND_UNKNOWN = 0;   // dark: not discovered
export const KIND_RIM = 254;     // the strip of surface colour along the top
// Any other kind is the material id of the cell (WATER for water).

const RIM_HEIGHT = 0.22;         // levels
const DEFAULT_RIM = [128, 128, 128];

// Ground only: a piece cell (a palisade in a tunnel, a wall on the surface) shows in its own
// colour, as the section of the piece (PIECE_CELL), never as ground.
const SOLID = GROUND_SOLID;

// Colours per kind, from the look.
const COLOUR = new Uint8Array(256 * 3);
const RIM_COLOUR = [];           // per material: the colour of its sloped top (grass on topsoil)
function setColours(look) {
  COLOUR.fill(128);
  for (const [id, m] of Object.entries(look.materials)) {
    COLOUR.set(m.side, Number(id) * 3);
    RIM_COLOUR[Number(id)] = m.top;
  }
  // Topsoil in section is a darker earth than its grassy top.
  COLOUR.set(look.cut.topsoil, TOPSOIL * 3);
  COLOUR.set(look.cut.unknown, KIND_UNKNOWN * 3);
  COLOUR.set(look.cut.water, WATER * 3);
}
setColours(LOOK);

/** Reusable output for buildCutFace; its buffer grows by doubling. */
export function createCutFaceOutput() {
  const out = { buffer: null, f32: null, u8: null, quads: 0, capacity: 0, corners: [0, 0, 0, 0] };
  growTo(out, 1024);
  return out;
}

function growTo(out, quads) {
  if (quads <= out.capacity) return;
  let cap = Math.max(out.capacity * 2, 1024);
  while (cap < quads) cap *= 2;
  const buffer = new ArrayBuffer(cap * QUAD_BYTES);
  const u8 = new Uint8Array(buffer);
  if (out.u8) u8.set(out.u8.subarray(0, out.quads * QUAD_BYTES));
  out.buffer = buffer; out.u8 = u8; out.f32 = new Float32Array(buffer); out.capacity = cap;
}

// The face being built: module state rather than a dozen arguments on every quad.
let O = null, AX = 1, PC = 0;

/** One corner of the current quad: vertex v at (u, z). */
function corner(fo, bo, v, u, z, r, g, b, k) {
  const f = O.f32, o = fo + v * 4, ob = bo + v * CUT_VERTEX_BYTES + 12;
  if (AX === 1) { f[o] = u; f[o + 1] = PC; } else { f[o] = PC; f[o + 1] = u; }
  f[o + 2] = z;
  const c = O.u8;
  c[ob] = r; c[ob + 1] = g; c[ob + 2] = b; c[ob + 3] = k;
}

/**
 * One quad on the plane from u0 to u1 along the cut: bottom heights bl (at u0) and br (at u1),
 * top heights tr and tl. Colour r g b, kind k.
 */
function quad(u0, u1, bl, br, tr, tl, r, g, b, k) {
  const q = O.quads++;
  const fo = q * (QUAD_BYTES / 4), bo = q * QUAD_BYTES;
  corner(fo, bo, 0, u0, bl, r, g, b, k);
  corner(fo, bo, 1, u1, br, r, g, b, k);
  corner(fo, bo, 2, u1, tr, r, g, b, k);
  corner(fo, bo, 3, u0, tl, r, g, b, k);
}

function quadKind(u0, u1, z0, zl, zr, k) {
  const i = k * 3;
  quad(u0, u1, z0, z0, zr, zl, COLOUR[i], COLOUR[i + 1], COLOUR[i + 2], k);
}

/**
 * Builds the cut face for `cut` (from cut.js: axis, side, c, slice) as player `player` knows
 * the world. allKnown: treat every cell as known (a development switch). fog: the fog of war is
 * on, so a column the player has never seen on the surface (isSeen) shows nothing of what is in
 * it: one dark quad up to the surface, no materials, no rim, no water, no castle pieces (a
 * decision made for the owner, 2026-12-05). Returns out, with out.quads quads in out.buffer.
 */
export function buildCutFace(world, cut, player, out, allKnown = false, fog = false) {
  const W = world.width, H = world.height, cells = world.cells;
  const known = world.known, flags = world.flags, objType = world.objects.type, atTile = world.objectAtTile;
  const bit = allKnown ? 0 : 1 << (player & 7);
  const axis = cut.axis, side = cut.side, s = cut.slice;
  const length = axis === 1 ? W : H;
  O = out; AX = axis; PC = cut.c;
  out.quads = 0;
  // The two surface corners of a column on the plane, as indices into surfaceCorners' answer
  // [north-west, north-east, south-east, south-west], first the one at the lower coordinate.
  let cl, cr;
  if (axis === 1) { if (side > 0) { cl = 3; cr = 2; } else { cl = 0; cr = 1; } }
  else if (side > 0) { cl = 1; cr = 2; } else { cl = 0; cr = 3; }
  const corners = out.corners;

  for (let u = 0; u < length; u++) {
    growTo(out, out.quads + 2 * LEVELS + 4);
    const x = axis === 1 ? u : s, y = axis === 1 ? s : u;
    // The ground's top (ground.js): the cells of a wall standing on it are drawn above it, in
    // their own colours, as the section of the wall.
    const column = y * W + x, b = column * LEVELS, T = groundTop(world, column);
    if (fog && bit !== 0 && !isSeen(world, player, x, y)) {
      // Never seen: every cell unknown, up to where the surface is drawn.
      surfaceCorners(world, x, y, corners);
      quadKind(u, u + 1, 0, corners[cl], corners[cr], KIND_UNKNOWN);
      continue;
    }
    // A cell below the top is open to the sky on a side (a cliff or ravine wall) when it is
    // above that side neighbour's top: isKnown's rule, worked out once per column.
    let open = T;
    if (x > 0 && groundTop(world, column - 1) < open) open = groundTop(world, column - 1);
    if (x < W - 1 && groundTop(world, column + 1) < open) open = groundTop(world, column + 1);
    if (y > 0 && groundTop(world, column - W) < open) open = groundTop(world, column - W);
    if (y < H - 1 && groundTop(world, column + W) < open) open = groundTop(world, column + W);

    // Runs of equal kind from the bottom up to the cell under the top. -1: open (no quad).
    let runKind = -2, runStart = 0;
    for (let z = 0; z < T; z++) {
      const m = cells[b + z];
      const isKnown = bit === 0 || (known[b + z] & bit) !== 0 || z > open;
      const k = !isKnown ? KIND_UNKNOWN : SOLID[m] === 1 || PIECE_CELL[m] === 1 ? m : m === WATER ? WATER : -1;
      if (k !== runKind) {
        if (runKind >= 0) quadKind(u, u + 1, runStart, z, z, runKind);
        runKind = k; runStart = z;
      }
    }
    if (runKind >= 0) quadKind(u, u + 1, runStart, T, T, runKind);

    // The top cell, its upper edge on the drawn surface, and the rim of surface colour above it.
    // The two meet without overlapping: two quads on one plane would flicker against each other.
    surfaceCorners(world, x, y, corners);
    const zl = corners[cl], zr = corners[cr];
    const ml = zl - RIM_HEIGHT > T ? zl - RIM_HEIGHT : T, mr = zr - RIM_HEIGHT > T ? zr - RIM_HEIGHT : T;
    const m = cells[b + T];
    quadKind(u, u + 1, T, ml, mr, m);
    if (T > 0) {
      const slot = atTile[column];
      const rc = (flags[column] & FLAG_PATH) !== 0 && m === TOPSOIL ? LOOK.road
        : slot !== -1 && objType[slot] === OBJ_CROP ? LOOK.field
          : RIM_COLOUR[m] || DEFAULT_RIM;
      quad(u, u + 1, ml, mr, zr, zl, rc[0], rc[1], rc[2], KIND_RIM);
    }
    // Water above the top: a pond or a pool in the ravine the cut passes through.
    let z = T + 1;
    while (z < LEVELS && cells[b + z] === WATER) z++;
    if (z > T + 1) quadKind(u, u + 1, T + 1, z, z, WATER);
    // Pieces standing on the ground (or on each other): the section of a wall, a tower, a door,
    // in runs of one material. Always known: they stand in the open.
    if (world.pieces && world.pieces.head[column] !== -1) {
      const top = world.top[column];
      let run = -1, from = 0;
      for (let zz = T + 1; zz <= top + 1; zz++) {
        const m = zz <= top ? cells[b + zz] : 0;
        const k = PIECE_CELL[m] === 1 ? m : -1;
        if (k === run) continue;
        if (run >= 0) quadKind(u, u + 1, from, zz, zz, run);
        run = k; from = zz;
      }
    }
  }
  O = null;
  return out;
}

/** Reads quad q back (for tests): { kind, u0, u1, z0, z1 } with z1 the higher top corner. */
export function readCutQuad(out, cut, q) {
  const fo = q * (QUAD_BYTES / 4), bo = q * QUAD_BYTES;
  const f = out.f32, a = cut.axis === 1 ? 0 : 1;
  return {
    kind: out.u8[bo + 15],
    u0: f[fo + a], u1: f[fo + 4 + a],
    z0: Math.min(f[fo + 2], f[fo + 6]),
    z1: Math.max(f[fo + 10], f[fo + 14]),
    plane: f[fo + (1 - a)],
  };
}
