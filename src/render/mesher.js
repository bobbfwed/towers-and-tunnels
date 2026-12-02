// Turns one chunk of cells (16 by 16 tiles, all levels) into triangles for the graphics card.
// Pure: no WebGL, no DOM, so it runs (and is tested) in Node.
//
// How a world of cubes gets a faceted, sloped look:
// - The top of each column is a sloped quad. Each of its four corners gets the average surface
//   height of the columns meeting at that corner that are "connected" to this one: their top
//   differs from this column's top by at most one level. A staircase of one level per tile
//   becomes a 45-degree ramp; flat ground stays flat.
// - A difference of two or more is a cliff: the columns share no corner heights and a vertical
//   wall fills the gap. What looks like a slope can be walked, what looks like a wall cannot.
// - Everything else (tunnels, caverns, overhangs, the sides of the map) is plain cube faces.
// Two facts make the result watertight: neighbours whose tops are equal compute exactly the
// same corners, and of two neighbours the higher one is never lower at a shared corner. So a
// wall is only ever needed on the higher column's side, and it never twists.
//
// Every face is a quad of 4 vertices; the renderer draws them with one shared index list
// (0 1 2, 0 2 3, then the next quad). A vertex is 8 bytes:
//   x, y   position inside the chunk, in half tiles (0 to 32)
//   z      height in half levels (0 to 96)
//   dark   how much to darken this corner (0 to 255), interpolated across the face
//   r g b  colour; the shader takes it "flat" from the last vertex of each triangle, so the two
//          triangles of a quad can differ a little in shade and the facets show
//   spare  0, kept for later (the cutaway and fog may want a flag per face)
// There are no normals: the fragment shader gets the flat normal from the world position.

import {
  LEVELS, CHUNK, AIR, WATER, TOPSOIL, FLAG_PATH, OBJ_CROP,
} from '../sim/constants.js';
import { LOOK } from './palette.js';
import { groundTop, GROUND_SOLID } from './ground.js';

export const VERTEX_BYTES = 8;
export const QUAD_BYTES = 4 * VERTEX_BYTES;

const PTS = CHUNK + 1;        // corner points along a chunk side
const EXT = CHUNK + 2;        // columns along a side, counting the ring of neighbours
const COLUMN_ROOM = 4 * (LEVELS + 4) + LEVELS + 8; // most quads one column can make, rounded up

// Solid for the ground mesh: the cells of standing pieces (walls, towers, doors) count as open
// space, so the ground under and beside a wall is closed; pieces are drawn as models (pieces.js).
const SOLID = GROUND_SOLID;

// ---------------------------------------------------------------------------------------------
// Colour tables, built once from the look
// ---------------------------------------------------------------------------------------------

const TOP = new Uint8Array(256 * 3);
const SIDE = new Uint8Array(256 * 3);
const ALT = new Uint8Array(256 * 3);
const ALT_SHARE = new Uint8Array(256);
const CHECKER = new Uint8Array(256);   // 1: the alt colour on every other tile (fitted stones)
const TURF = 255; // a colour slot no material uses: short grass banks (see palette.js)
let GRASS_DARK = [0, 0, 0], GRASS_LIGHT = [0, 0, 0], ROAD = [0, 0, 0], FIELD = [0, 0, 0];
let SHALLOW = [0, 0, 0], DEEP = [0, 0, 0];
let VARIATION = 0, DARK_PER_HALF = 0, DARK_ALLOW = 0, DARK_MAX = 0;

/** Reads a look (see palette.js) into the tables the mesher uses. */
export function setMeshLook(look) {
  TOP.fill(255); SIDE.fill(255); ALT_SHARE.fill(0); CHECKER.fill(0);
  for (const [id, m] of Object.entries(look.materials)) {
    const i = Number(id) * 3;
    TOP.set(m.top, i);
    SIDE.set(m.side, i);
    if (m.alt) { ALT.set(m.alt, i); ALT_SHARE[Number(id)] = m.altShare; }
    if (m.checker) CHECKER[Number(id)] = 1;
  }
  SIDE.set(look.turf, TURF * 3);
  GRASS_DARK = look.grassDark; GRASS_LIGHT = look.grassLight; ROAD = look.road; FIELD = look.field;
  SHALLOW = look.water.shallow; DEEP = look.water.deep;
  VARIATION = look.shadeVariation / 7.5;
  // Darkness byte = (rim - height - allowance) * per-half-level, all in half levels.
  DARK_PER_HALF = (look.darkPerLevel * 255) / 2;
  DARK_ALLOW = look.darkAllowance * 2;
  DARK_MAX = Math.round(look.darkMax * 255);
}
setMeshLook(LOOK);

// ---------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------

/** Reusable output and scratch space for buildChunkMesh. Its arrays grow by doubling. */
export function createMeshOutput() {
  return {
    ground: new Uint8Array(QUAD_BYTES * 2048), groundQuads: 0,
    water: new Uint8Array(QUAD_BYTES * 256), waterQuads: 0,
    minZ: 0, maxZ: 0,                            // height range of the chunk's faces, in levels
    tops: new Int16Array(EXT * EXT),             // top of each column and its ring, -1 outside
    corner: new Uint8Array(PTS * PTS * 4),       // per corner point, the height each of the 4
                                                 // columns around it gives it (half levels)
    rim: new Uint8Array(PTS * PTS),              // highest surface touching each point
  };
}

// The chunk being built. Module state instead of a dozen arguments on every call; JavaScript
// runs one build at a time.
let G = null, gq = 0, Wt = null, wq = 0, rimArr = null, zMin = 0, zMax = 0;

function growGround(out, extra) {
  const need = (gq + extra) * QUAD_BYTES;
  if (need <= out.ground.length) return;
  let n = out.ground.length * 2;
  while (n < need) n *= 2;
  const bigger = new Uint8Array(n);
  bigger.set(out.ground.subarray(0, gq * QUAD_BYTES));
  out.ground = bigger;
  G = bigger;
}

function growWater(out, extra) {
  const need = (wq + extra) * QUAD_BYTES;
  if (need <= out.water.length) return;
  let n = out.water.length * 2;
  while (n < need) n *= 2;
  const bigger = new Uint8Array(n);
  bigger.set(out.water.subarray(0, wq * QUAD_BYTES));
  out.water = bigger;
  Wt = bigger;
}

/** A cheap well-mixed hash of a few small integers, for shade variation. */
function hash4(a, b, c, d) {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c, 0x9e3779b1) ^ Math.imul(d, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Darkness byte for a corner at height h (half levels) at corner point p of the chunk. */
function dark(p, h) {
  const d = (rimArr[p] - h - DARK_ALLOW) * DARK_PER_HALF;
  return d <= 0 ? 0 : d >= DARK_MAX ? DARK_MAX : d | 0;
}

function shade(c, f) {
  const v = (c * f) | 0;
  return v > 255 ? 255 : v;
}

/**
 * Writes one ground quad a b c d (counter-clockwise seen from outside, in x-east, y-south, z-up
 * coordinates taken as right-handed). The two triangles are a b c and a c d; each gets its own
 * shade of the colour from the hash h.
 */
function quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, ka, kb, kc, kd, r, g, b, h) {
  const i = gq * QUAD_BYTES;
  gq++;
  const f1 = 1 + VARIATION * ((h & 15) - 7.5);
  const f2 = 1 + VARIATION * (((h >>> 4) & 15) - 7.5);
  const r1 = shade(r, f1), g1 = shade(g, f1), b1 = shade(b, f1);
  const B = G;
  B[i] = ax; B[i + 1] = ay; B[i + 2] = az; B[i + 3] = ka; B[i + 4] = r1; B[i + 5] = g1; B[i + 6] = b1; B[i + 7] = 0;
  B[i + 8] = bx; B[i + 9] = by; B[i + 10] = bz; B[i + 11] = kb; B[i + 12] = r1; B[i + 13] = g1; B[i + 14] = b1; B[i + 15] = 0;
  B[i + 16] = cx; B[i + 17] = cy; B[i + 18] = cz; B[i + 19] = kc; B[i + 20] = r1; B[i + 21] = g1; B[i + 22] = b1; B[i + 23] = 0;
  B[i + 24] = dx; B[i + 25] = dy; B[i + 26] = dz; B[i + 27] = kd;
  B[i + 28] = shade(r, f2); B[i + 29] = shade(g, f2); B[i + 30] = shade(b, f2); B[i + 31] = 0;
  const lo = az < bz ? az : bz, lo2 = cz < dz ? cz : dz, hi = az > bz ? az : bz, hi2 = cz > dz ? cz : dz;
  const l = lo < lo2 ? lo : lo2, u = hi > hi2 ? hi : hi2;
  if (l < zMin) zMin = l;
  if (u > zMax) zMax = u;
}

/**
 * A vertical ground face along one side of a column, from L to R (as seen from outside),
 * bottom heights bl br and top heights tl tr, all in half units. pL pR: corner points.
 */
function side(Lx, Ly, Rx, Ry, pL, pR, bl, br, tr, tl, m, h) {
  let i = m * 3, r = SIDE[i], g = SIDE[i + 1], b = SIDE[i + 2];
  if (ALT_SHARE[m] > 0 && ((h >>> 8) & 15) < ALT_SHARE[m]) { r = ALT[i]; g = ALT[i + 1]; b = ALT[i + 2]; }
  quad(Lx, Ly, bl, Rx, Ry, br, Rx, Ry, tr, Lx, Ly, tl,
    dark(pL, bl), dark(pR, br), dark(pR, tr), dark(pL, tl), r, g, b, h);
}

/** A flat horizontal face of one cell (a tunnel floor if up, a ceiling if not). */
function flat(x0, y0, p0, z, up, m, h) {
  const x1 = x0 + 2, y1 = y0 + 2;
  const pNW = p0, pNE = p0 + 1, pSW = p0 + PTS, pSE = p0 + PTS + 1;
  let i = m * 3, r = SIDE[i], g = SIDE[i + 1], b = SIDE[i + 2];
  if (ALT_SHARE[m] > 0 && ((h >>> 8) & 15) < ALT_SHARE[m]) { r = ALT[i]; g = ALT[i + 1]; b = ALT[i + 2]; }
  const kNW = dark(pNW, z), kNE = dark(pNE, z), kSW = dark(pSW, z), kSE = dark(pSE, z);
  if (up) quad(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, kNW, kNE, kSE, kSW, r, g, b, h);
  else quad(x0, y0, z, x0, y1, z, x1, y1, z, x1, y0, z, kNW, kSW, kSE, kNE, r, g, b, h);
}

/**
 * The faces on one side of column A toward neighbour B.
 * hAL hAR: A's surface at the side's left and right corner; hBL hBR: B's (half levels).
 * nb: B's column start in world.cells, or -1 if B is outside the map (then drawn as open air,
 * so the map's edge shows its layers like a cut-away diorama).
 */
function sideFaces(cells, a, tA, nb, tB, Lx, Ly, Rx, Ry, pL, pR, hAL, hAR, hBL, hBR, hx, hy, dir) {
  // Lower faces: cells of A that face a hole in B (a tunnel, a cavern) below B's top.
  const lowEnd = tB < tA + 1 ? tB : tA + 1;
  for (let z = 1; z < lowEnd; z++) {
    const m = cells[a + z];
    if (SOLID[m] === 0 || SOLID[cells[nb + z]] === 1) continue;
    const z2 = z * 2, h = hash4(hx, hy, z, dir);
    if (z === tA) side(Lx, Ly, Rx, Ry, pL, pR, z2, z2, hAR, hAL, m, h);
    else side(Lx, Ly, Rx, Ry, pL, pR, z2, z2, z2 + 2, z2 + 2, m, h);
  }
  // The wall above B's surface, where A stands higher.
  if (hAL <= hBL && hAR <= hBR) return;
  const top = cells[a + tA];
  if (hAL < hBL || hAR < hBR) return; // cannot happen (see the top of this file); be safe
  const bMax = hBL > hBR ? hBL : hBR, aMin = hAL < hAR ? hAL : hAR;
  const zs = (bMax + 1) >> 1, ze = aMin >> 1; // first and last+1 whole level inside the wall
  if (zs > ze) {
    // A low wall with no whole level in it: one piece, in the top cell's colour (turf on grass).
    side(Lx, Ly, Rx, Ry, pL, pR, hBL, hBR, hAR, hAL, top === TOPSOIL ? TURF : top, hash4(hx, hy, 99, dir));
    return;
  }
  const Zs = zs * 2, Ze = ze * 2;
  if ((hBL < Zs || hBR < Zs) && zs > 0) {
    const m = cells[a + zs - 1];
    if (SOLID[m] === 1) side(Lx, Ly, Rx, Ry, pL, pR, hBL, hBR, Zs, Zs, m, hash4(hx, hy, zs - 1, dir));
  }
  for (let z = zs; z < ze; z++) {
    const m = cells[a + z];
    if (SOLID[m] === 0) continue;
    const z2 = z * 2;
    side(Lx, Ly, Rx, Ry, pL, pR, z2, z2, z2 + 2, z2 + 2, m, hash4(hx, hy, z, dir));
  }
  if (hAL > Ze || hAR > Ze) side(Lx, Ly, Rx, Ry, pL, pR, Ze, Ze, hAR, hAL, top, hash4(hx, hy, 98, dir));
}

/** Height a corner gets from column top t, given the four tops around the point (-1: outside). */
function cornerHeight(t, t0, t1, t2, t3) {
  if (t < 0) return 0;
  let sum = 0, n = 0;
  if (t0 >= 0 && t0 - t <= 1 && t - t0 <= 1) { sum += t0 + 1; n++; }
  if (t1 >= 0 && t1 - t <= 1 && t - t1 <= 1) { sum += t1 + 1; n++; }
  if (t2 >= 0 && t2 - t <= 1 && t - t2 <= 1) { sum += t2 + 1; n++; }
  if (t3 >= 0 && t3 - t <= 1 && t - t3 <= 1) { sum += t3 + 1; n++; }
  // Average in half levels, rounded: round(2 * sum / n).
  return Math.floor((4 * sum + n) / (2 * n));
}

/** A smooth 0..255 noise over tiles, about 7 tiles across, for patches of lighter grass. */
function patch(x, y) {
  const gx = x >> 3, gy = y >> 3, fx = x & 7, fy = y & 7;
  const a = hash4(gx, gy, 7, 1) & 255, b = hash4(gx + 1, gy, 7, 1) & 255;
  const c = hash4(gx, gy + 1, 7, 1) & 255, d = hash4(gx + 1, gy + 1, 7, 1) & 255;
  const top = a * (8 - fx) + b * fx, bot = c * (8 - fx) + d * fx;
  return (top * (8 - fy) + bot * fy) >> 6;
}

/**
 * Fills out.ground and out.water with the faces of chunk (cx, cy). Returns out.
 * out.groundQuads / out.waterQuads: quads written; out.minZ / out.maxZ: height range in levels.
 */
export function buildChunkMesh(world, cx, cy, out) {
  const W = world.width, H = world.height, cells = world.cells;
  const flags = world.flags, objType = world.objects.type, objectAtTile = world.objectAtTile;
  const x0 = cx * CHUNK, y0 = cy * CHUNK;
  const tops = out.tops, corner = out.corner, rim = out.rim;
  G = out.ground; gq = 0; Wt = out.water; wq = 0; rimArr = rim; zMin = 255; zMax = 0;

  // Tops of the chunk's columns and of the ring around it.
  for (let j = 0; j < EXT; j++) {
    const y = y0 + j - 1;
    for (let i = 0; i < EXT; i++) {
      const x = x0 + i - 1;
      tops[j * EXT + i] = x < 0 || y < 0 || x >= W || y >= H ? -1 : groundTop(world, y * W + x);
    }
  }
  // Corner heights, and the highest surface touching each corner point (for darkening). The
  // four columns around point (px, py) are, in the ring grid, (px, py) (px+1, py) (px, py+1)
  // (px+1, py+1): north-west, north-east, south-west, south-east of the point.
  for (let py = 0; py < PTS; py++) {
    for (let px = 0; px < PTS; px++) {
      const k = py * EXT + px;
      const t0 = tops[k], t1 = tops[k + 1], t2 = tops[k + EXT], t3 = tops[k + EXT + 1];
      const p = py * PTS + px, q = p * 4;
      corner[q] = cornerHeight(t0, t0, t1, t2, t3);
      corner[q + 1] = cornerHeight(t1, t0, t1, t2, t3);
      corner[q + 2] = cornerHeight(t2, t0, t1, t2, t3);
      corner[q + 3] = cornerHeight(t3, t0, t1, t2, t3);
      let r = t0 > t1 ? t0 : t1;
      if (t2 > r) r = t2;
      if (t3 > r) r = t3;
      rim[p] = (r + 1) * 2;
    }
  }

  for (let ly = 0; ly < CHUNK; ly++) {
    const y = y0 + ly, yh = ly * 2;
    for (let lx = 0; lx < CHUNK; lx++) {
      growGround(out, COLUMN_ROOM);
      const x = x0 + lx, xh = lx * 2;
      const column = y * W + x, a = column * LEVELS;
      const e = (ly + 1) * EXT + lx + 1; // this column in the ring grid
      const tA = tops[e];
      const pNW = ly * PTS + lx, pNE = pNW + 1, pSW = pNW + PTS, pSE = pSW + 1;
      const hNW = corner[pNW * 4 + 3], hNE = corner[pNE * 4 + 2];
      const hSW = corner[pSW * 4 + 1], hSE = corner[pSE * 4];

      // --- The sloped top. ---
      const m = cells[a + tA];
      let r, g, b;
      const slot = objectAtTile[column];
      if ((flags[column] & FLAG_PATH) !== 0 && m === TOPSOIL) { // a blasted road is just dirt
        r = ROAD[0]; g = ROAD[1]; b = ROAD[2];
      } else if (slot !== -1 && objType[slot] === OBJ_CROP) {
        r = FIELD[0]; g = FIELD[1]; b = FIELD[2];
      } else if (m === TOPSOIL) {
        // Patches: darker grass where the noise is low, lighter where it is high.
        const n = patch(x, y), i = m * 3;
        const other = n < 128 ? GRASS_DARK : GRASS_LIGHT, k = n < 128 ? (128 - n) * 2 : (n - 128) * 2;
        r = (TOP[i] * (256 - k) + other[0] * k) >> 8;
        g = (TOP[i + 1] * (256 - k) + other[1] * k) >> 8;
        b = (TOP[i + 2] * (256 - k) + other[2] * k) >> 8;
      } else {
        const i = m * 3;
        r = TOP[i]; g = TOP[i + 1]; b = TOP[i + 2];
        if (ALT_SHARE[m] > 0 && (hash4(x, y, tA, 7) & 15) < ALT_SHARE[m]) { r = ALT[i]; g = ALT[i + 1]; b = ALT[i + 2]; }
        else if (CHECKER[m] && ((x + y) & 1)) { r = ALT[i]; g = ALT[i + 1]; b = ALT[i + 2]; }
      }
      const kNW = dark(pNW, hNW), kNE = dark(pNE, hNE), kSW = dark(pSW, hSW), kSE = dark(pSE, hSE);
      const ht = hash4(x, y, tA, 0);
      // Split along the diagonal whose ends differ less, so one raised corner makes one sloped
      // triangle and one flat one. Ties go by the hash, which varies the facets.
      const d1 = hNW > hSE ? hNW - hSE : hSE - hNW, d2 = hNE > hSW ? hNE - hSW : hSW - hNE;
      if (d1 < d2 || (d1 === d2 && (ht & 0x10000) === 0)) {
        quad(xh, yh, hNW, xh + 2, yh, hNE, xh + 2, yh + 2, hSE, xh, yh + 2, hSW, kNW, kNE, kSE, kSW, r, g, b, ht);
      } else {
        quad(xh + 2, yh, hNE, xh + 2, yh + 2, hSE, xh, yh + 2, hSW, xh, yh, hNW, kNE, kSE, kSW, kNW, r, g, b, ht);
      }

      // --- The four sides. Corner points and the quadrant each column has at them: see
      // buildChunkMesh's corner loop (0 NW, 1 NE, 2 SW, 3 SE of the point). ---
      // North: neighbour (x, y-1); left NW, right NE.
      {
        const t = tops[e - EXT], nb = t < 0 ? -1 : (column - W) * LEVELS;
        sideFaces(cells, a, tA, nb, t, xh, yh, xh + 2, yh, pNW, pNE,
          hNW, hNE, corner[pNW * 4 + 1], corner[pNE * 4], x, y, 0);
      }
      // East: neighbour (x+1, y); left NE, right SE.
      {
        const t = tops[e + 1], nb = t < 0 ? -1 : (column + 1) * LEVELS;
        sideFaces(cells, a, tA, nb, t, xh + 2, yh, xh + 2, yh + 2, pNE, pSE,
          hNE, hSE, corner[pNE * 4 + 3], corner[pSE * 4 + 1], x, y, 1);
      }
      // South: neighbour (x, y+1); left SE, right SW.
      {
        const t = tops[e + EXT], nb = t < 0 ? -1 : (column + W) * LEVELS;
        sideFaces(cells, a, tA, nb, t, xh + 2, yh + 2, xh, yh + 2, pSE, pSW,
          hSE, hSW, corner[pSE * 4 + 2], corner[pSW * 4 + 3], x, y, 2);
      }
      // West: neighbour (x-1, y); left SW, right NW.
      {
        const t = tops[e - 1], nb = t < 0 ? -1 : (column - 1) * LEVELS;
        sideFaces(cells, a, tA, nb, t, xh, yh + 2, xh, yh, pSW, pNW,
          hSW, hNW, corner[pSW * 4], corner[pNW * 4 + 2], x, y, 3);
      }

      // --- Floors and ceilings of holes inside the column, and water. ---
      for (let z = 1; z < tA; z++) {
        const c = cells[a + z];
        if (SOLID[c] === 1) {
          if (SOLID[cells[a + z + 1]] === 0) flat(xh, yh, pNW, z * 2 + 2, true, c, hash4(x, y, z, 4));
          if (SOLID[cells[a + z - 1]] === 0) flat(xh, yh, pNW, z * 2, false, c, hash4(x, y, z, 5));
        } else if (c === WATER) {
          waterCell(out, world, x, y, z, a, xh, yh);
        }
      }
      if (tA > 0 && SOLID[cells[a + tA - 1]] === 0) flat(xh, yh, pNW, tA * 2, false, m, hash4(x, y, tA, 5));
      // Water above the top (ponds, ravine pools): at most a few cells.
      for (let z = tA + 1; z < LEVELS && cells[a + z] === WATER; z++) waterCell(out, world, x, y, z, a, xh, yh);
    }
  }

  out.groundQuads = gq;
  out.waterQuads = wq;
  out.minZ = gq + wq > 0 ? zMin / 2 : 0;
  out.maxZ = gq + wq > 0 ? zMax / 2 : 0;
  G = null; Wt = null; rimArr = null;
  return out;
}

/** Writes one water quad (same layout; the dark byte holds the water depth below, 0 to 255). */
function waterQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, depth) {
  const i = wq * QUAD_BYTES;
  wq++;
  const k = depth > 3 ? 3 : depth;
  const r = (SHALLOW[0] * (3 - k) + DEEP[0] * k) / 3 | 0;
  const g = (SHALLOW[1] * (3 - k) + DEEP[1] * k) / 3 | 0;
  const b = (SHALLOW[2] * (3 - k) + DEEP[2] * k) / 3 | 0;
  const B = Wt, d = k * 85;
  B[i] = ax; B[i + 1] = ay; B[i + 2] = az;
  B[i + 8] = bx; B[i + 9] = by; B[i + 10] = bz;
  B[i + 16] = cx; B[i + 17] = cy; B[i + 18] = cz;
  B[i + 24] = dx; B[i + 25] = dy; B[i + 26] = dz;
  for (let v = i; v < i + QUAD_BYTES; v += VERTEX_BYTES) {
    B[v + 3] = d; B[v + 4] = r; B[v + 5] = g; B[v + 6] = b; B[v + 7] = 0;
  }
  if (az > zMax) zMax = az;
  if (az < zMin) zMin = az;
}

/** The faces of one water cell: its surface where air is above, its sides where air is beside. */
function waterCell(out, world, x, y, z, a, xh, yh) {
  growWater(out, 6);
  const cells = world.cells, W = world.width, H = world.height;
  let depth = 1;
  while (depth < 3 && cells[a + z - depth] === WATER) depth++;
  const z0 = z * 2, z1 = z0 + 2, x1 = xh + 2, y1 = yh + 2;
  if (z + 1 >= LEVELS || cells[a + z + 1] === AIR) {
    waterQuad(xh, yh, z1, x1, yh, z1, x1, y1, z1, xh, y1, z1, depth);
  }
  // Sides toward air (a crater dug next to a pond). Outside the map counts as air.
  if (y === 0 || cells[a - W * LEVELS + z] === AIR) waterQuad(xh, yh, z0, x1, yh, z0, x1, yh, z1, xh, yh, z1, depth);
  if (x === W - 1 || cells[a + LEVELS + z] === AIR) waterQuad(x1, yh, z0, x1, y1, z0, x1, y1, z1, x1, yh, z1, depth);
  if (y === H - 1 || cells[a + W * LEVELS + z] === AIR) waterQuad(x1, y1, z0, xh, y1, z0, xh, y1, z1, x1, y1, z1, depth);
  if (x === 0 || cells[a - LEVELS + z] === AIR) waterQuad(xh, y1, z0, xh, yh, z0, xh, yh, z1, xh, y1, z1, depth);
}

/**
 * The four surface corner heights of column (x, y), in levels: [north-west, north-east,
 * south-east, south-west]. Same rule as the mesh; for placing objects on the ground.
 */
export function surfaceCorners(world, x, y, out4) {
  const me = groundTop(world, y * world.width + x);
  out4[0] = cornerAt(world, me, x, y);
  out4[1] = cornerAt(world, me, x + 1, y);
  out4[2] = cornerAt(world, me, x + 1, y + 1);
  out4[3] = cornerAt(world, me, x, y + 1);
  return out4;
}

/**
 * The height of the drawn ground surface at the point (x, y) (tile units, fractions allowed) of
 * column floor(x), floor(y), in levels: exactly the sloped top quad the mesh draws there, split
 * along the same diagonal, so something placed at this height neither floats nor sinks. The
 * slope of that triangle goes in out[1] (height change per tile east) and out[2] (per tile
 * south); out[0] gets the height, which is also returned. Points outside the map use the
 * nearest edge column.
 */
export function surfaceHeight(world, x, y, out) {
  const W = world.width, H = world.height;
  let tx = Math.floor(x), ty = Math.floor(y);
  if (tx < 0) tx = 0; else if (tx >= W) tx = W - 1;
  if (ty < 0) ty = 0; else if (ty >= H) ty = H - 1;
  let u = x - tx, v = y - ty;
  if (u < 0) u = 0; else if (u > 1) u = 1;
  if (v < 0) v = 0; else if (v > 1) v = 1;
  // The tops of the column and its eight neighbours (-1 outside the map), read once: this runs
  // for every worker in view every frame.
  // Ground tops (ground.js): a wall beside a worker is not ground.
  const c = ty * W + tx, me = groundTop(world, c);
  const hasN = ty > 0, hasS = ty < H - 1, hasW = tx > 0, hasE = tx < W - 1;
  const tN = hasN ? groundTop(world, c - W) : -1, tS = hasS ? groundTop(world, c + W) : -1;
  const tW = hasW ? groundTop(world, c - 1) : -1, tE = hasE ? groundTop(world, c + 1) : -1;
  const tNW = hasN && hasW ? groundTop(world, c - W - 1) : -1, tNE = hasN && hasE ? groundTop(world, c - W + 1) : -1;
  const tSW = hasS && hasW ? groundTop(world, c + W - 1) : -1, tSE = hasS && hasE ? groundTop(world, c + W + 1) : -1;
  const nw = cornerHeight(me, tNW, tN, tW, me) / 2, ne = cornerHeight(me, tN, tNE, me, tE) / 2;
  const se = cornerHeight(me, me, tE, tS, tSE) / 2, sw = cornerHeight(me, tW, me, tSW, tS) / 2;
  // The same choice of diagonal as buildChunkMesh (heights here are halved, which keeps the
  // comparison the same).
  const d1 = nw > se ? nw - se : se - nw, d2 = ne > sw ? ne - sw : sw - ne;
  let h, gx, gy;
  if (d1 < d2 || (d1 === d2 && (hash4(tx, ty, me, 0) & 0x10000) === 0)) {
    // Diagonal north-west to south-east.
    if (u >= v) { gx = ne - nw; gy = se - ne; h = nw + u * gx + v * gy; }
    else { gx = se - sw; gy = sw - nw; h = nw + v * gy + u * gx; }
  } else if (u + v <= 1) {
    // Diagonal north-east to south-west, north-west half.
    gx = ne - nw; gy = sw - nw; h = nw + u * gx + v * gy;
  } else {
    gx = se - sw; gy = se - ne; h = se + (1 - u) * -gx + (1 - v) * -gy;
  }
  out[0] = h; out[1] = gx; out[2] = gy;
  return h;
}

function topAt(world, x, y) {
  return x < 0 || y < 0 || x >= world.width || y >= world.height ? -1 : groundTop(world, y * world.width + x);
}

function cornerAt(world, me, px, py) {
  return cornerHeight(me, topAt(world, px - 1, py - 1), topAt(world, px, py - 1),
    topAt(world, px - 1, py), topAt(world, px, py)) / 2;
}
