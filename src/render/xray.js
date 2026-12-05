// The overhead X-ray's layer for one chunk: per tile, what the viewing player knows lies under
// it, as flat quads drawn over the ghosted surface. Pure: no WebGL, no DOM, so it runs (and is
// tested) in Node.
//
// Per column, from the known cells (isKnown's rule: a discovered cell, or one open to the sky):
//   - a HOLLOW: the first known air or water cell under a roof (below the column's top solid
//     cell; an open trench is not under a roof, so it is not one). Its depth is how far its
//     floor lies below the surface; a ramp shows as a run of shades. If another known hollow
//     lies further down the same column, the tile is marked "more below". Edges toward tiles
//     with no hollow, or one whose floor is more than a level higher or lower, are marked for
//     an outline, so the tunnels read as a plan.
//   - a POCKET: the first known cell of stone, iron ore or sulfur, as a patch in its colour.
//   - EXPLORED: any other known cell under the top: a slight tint that says "looked at".
//   - unknown columns get nothing.
// Ground quads (pocket or explored) come first in the buffer and hollows after, so that in one
// draw call, without depth testing, a hollow is drawn over the patch of the same tile.
//
// A vertex is 8 bytes:
//   x y    tile corner inside the chunk (0 to 16)
//   z      the column's surface height, in quarter levels (the quad lies on the surface)
//   kind   XR_EXPLORED, XR_STONE, XR_ORE, XR_SULFUR or XR_HOLLOW
//   depth  levels below the surface (0 to 255), for the colour and the "show down to" limit
//   flags  hollows: XF_EDGE_N/E/S/W, XF_MORE, XF_WATER; patches: XF_EXPLORED (show the explored
//          tint instead when the patch is deeper than the limit)
//   u v    0 or 1: the corner of the tile, for the outline and patterns

import { LEVELS, CHUNK, STONE, IRON_ORE, SULFUR, WATER } from '../sim/constants.js';
import { groundTop, GROUND_SOLID } from './ground.js';
import { isSeen } from '../sim/roster.js';

export const XRAY_VERTEX_BYTES = 8;
const QUAD_BYTES = 4 * XRAY_VERTEX_BYTES;

export const XR_EXPLORED = 1, XR_STONE = 2, XR_ORE = 3, XR_SULFUR = 4, XR_HOLLOW = 5;
export const XF_EDGE_N = 1, XF_EDGE_E = 2, XF_EDGE_S = 4, XF_EDGE_W = 8;
export const XF_MORE = 16, XF_WATER = 32, XF_EXPLORED = 64;

// Ground only: a piece cell (a palisade standing in a tunnel) counts as hollow here.
const SOLID = GROUND_SOLID;
const POCKET_KIND = new Uint8Array(256);
POCKET_KIND[STONE] = XR_STONE; POCKET_KIND[IRON_ORE] = XR_ORE; POCKET_KIND[SULFUR] = XR_SULFUR;

const EXT = CHUNK + 2; // columns along a side, with the ring of neighbours

/** Reusable output and scratch for buildXrayChunk. */
export function createXrayOutput() {
  return {
    data: new Uint8Array(QUAD_BYTES * 512), quads: 0,
    hollows: new Uint8Array(QUAD_BYTES * 256),   // hollow quads, copied after the patches
    floor: new Int16Array(EXT * EXT),            // hollow floor level per column of chunk and
                                                 // ring (-1: none), for the outline
    depth: new Uint8Array(CHUNK * CHUNK),        // hollow depth per column of the chunk
    more: new Uint8Array(CHUNK * CHUNK),         // per column: XF_MORE and XF_WATER
    z4: new Uint8Array(CHUNK * CHUNK),           // per column: surface height, quarter levels
    hollowFirst: 0,                              // index of the first hollow quad
  };
}

function grow(arr, need) {
  if (need <= arr.length) return arr;
  let n = arr.length * 2;
  while (n < need) n *= 2;
  const bigger = new Uint8Array(n);
  bigger.set(arr);
  return bigger;
}

// What scanColumn found (module state: one column at a time, no objects per column).
let hDepth = -1, hFloor = -1, hMore = 0, hWater = 0, pKind = 0, pDepth = 0, explored = 0;
// With the fog of war on: the viewing player, whose never-seen columns show nothing (-1: off).
let fogPlayer = -1;

/**
 * Looks down column (x, y) for the hollow, pocket and explored marks (see the top of the file).
 * bit: the viewing player's bit in world.known, or 0 for "everything is known".
 */
function scanColumn(world, x, y, bit, wantAll) {
  const W = world.width, H = world.height, cells = world.cells, known = world.known;
  // The fog of war: a column never seen on the surface shows nothing (every cell unknown).
  if (fogPlayer >= 0 && !isSeen(world, fogPlayer, x, y)) {
    hDepth = -1; hFloor = -1; hMore = 0; hWater = 0; pKind = 0; pDepth = 0; explored = 0;
    return;
  }
  // Ground tops (ground.js): a wall is not ground, and its cells are not looked at here (the
  // pieces get their own faint outlines over the plan, pieces.js).
  const column = y * W + x, b = column * LEVELS, T = groundTop(world, column);
  // Cells above this level are open to the sky on a side (a cliff or ravine wall).
  let open = T;
  if (x > 0 && groundTop(world, column - 1) < open) open = groundTop(world, column - 1);
  if (x < W - 1 && groundTop(world, column + 1) < open) open = groundTop(world, column + 1);
  if (y > 0 && groundTop(world, column - W) < open) open = groundTop(world, column - W);
  if (y < H - 1 && groundTop(world, column + W) < open) open = groundTop(world, column + W);
  hDepth = -1; hFloor = -1; hMore = 0; hWater = 0; pKind = 0; pDepth = 0; explored = 0;
  // The top cell itself may be a pocket (an outcrop); it is known (open to the sky).
  if (wantAll && POCKET_KIND[cells[b + T]] !== 0) { pKind = POCKET_KIND[cells[b + T]]; pDepth = 0; }
  for (let z = T - 1; z >= 1; z--) {
    const m = cells[b + z];
    const isKnown = bit === 0 || z > open || (known[b + z] & bit) !== 0;
    if (SOLID[m] === 0) {
      if (!isKnown) continue;
      if (hDepth < 0) {
        // The first known hollow: follow it down to its floor, and go on below that.
        let f = z;
        while (f > 1 && SOLID[cells[b + f - 1]] === 0) f--;
        const d = T + 1 - f;
        hDepth = d > 255 ? 255 : d;
        hFloor = f;
        hWater = cells[b + f] === WATER ? 1 : 0;
        if (!wantAll) return; // the ring around the chunk only needs the floor
        explored = 1;
        z = f;
      } else {
        hMore = 1;
        if (pKind !== 0) return; // nothing more to learn
      }
      continue;
    }
    if (!wantAll || !isKnown) continue;
    explored = 1;
    if (pKind === 0 && POCKET_KIND[m] !== 0) {
      pKind = POCKET_KIND[m];
      pDepth = T - z;
      if (hMore) return;
    }
  }
}

/** Writes one tile quad at (lx, ly) of the chunk into arr at quad index q. */
function tileQuad(arr, q, lx, ly, z4, kind, depth, flags) {
  let o = q * QUAD_BYTES;
  for (let v = 0; v < 4; v++, o += XRAY_VERTEX_BYTES) {
    const u = v === 1 || v === 2 ? 1 : 0, w = v >= 2 ? 1 : 0;
    arr[o] = lx + u; arr[o + 1] = ly + w; arr[o + 2] = z4;
    arr[o + 3] = kind; arr[o + 4] = depth; arr[o + 5] = flags; arr[o + 6] = u; arr[o + 7] = w;
  }
}

/**
 * Builds the X-ray layer of chunk (cx, cy) as player `player` knows the world (allKnown: every
 * cell counts as known). fog: the fog of war is on, so columns the player has never seen on the
 * surface (isSeen) show nothing, whatever is known in them (a decision made for the owner,
 * 2026-12-05). Returns out, with out.quads quads in out.data.
 */
export function buildXrayChunk(world, cx, cy, player, out, allKnown = false, fog = false) {
  const W = world.width, H = world.height;
  const bit = allKnown ? 0 : 1 << (player & 7);
  fogPlayer = fog && !allKnown ? player : -1;
  const x0 = cx * CHUNK, y0 = cy * CHUNK;
  const floor = out.floor, depth = out.depth;
  // Hollow floors of the chunk's columns and of the ring around it (for the outline).
  for (let j = 0; j < EXT; j++) {
    const y = y0 + j - 1;
    for (let i = 0; i < EXT; i++) {
      const x = x0 + i - 1;
      if (x < 0 || y < 0 || x >= W || y >= H) { floor[j * EXT + i] = -1; continue; }
      if (i > 0 && j > 0 && i <= CHUNK && j <= CHUNK) continue; // done in the main pass below
      scanColumn(world, x, y, bit, false);
      floor[j * EXT + i] = hFloor;
    }
  }
  // Scan the chunk's own columns fully; patches go straight out, hollows wait for the outline.
  let gq = 0;
  out.data = grow(out.data, 2 * CHUNK * CHUNK * QUAD_BYTES); // a patch and a hollow per tile
  const data = out.data;
  // What the main pass found per column, for writing the hollows once the outline is known.
  const more = out.more, z4s = out.z4;
  for (let ly = 0; ly < CHUNK; ly++) {
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = x0 + lx, y = y0 + ly;
      scanColumn(world, x, y, bit, true);
      const k = ly * CHUNK + lx;
      floor[(ly + 1) * EXT + lx + 1] = hFloor;
      depth[k] = hDepth < 0 ? 0 : hDepth;
      more[k] = (hMore ? XF_MORE : 0) | (hWater ? XF_WATER : 0);
      const z4 = (groundTop(world, y * W + x) + 1) * 4;
      z4s[k] = z4 > 255 ? 255 : z4;
      if (pKind !== 0) {
        tileQuad(data, gq++, lx, ly, z4s[k], pKind, pDepth > 255 ? 255 : pDepth, explored ? XF_EXPLORED : 0);
      } else if (explored) {
        tileQuad(data, gq++, lx, ly, z4s[k], XR_EXPLORED, 0, 0);
      }
    }
  }
  // Hollows, with their outline.
  let hq = 0;
  out.hollows = grow(out.hollows, CHUNK * CHUNK * QUAD_BYTES);
  const hollows = out.hollows;
  for (let ly = 0; ly < CHUNK; ly++) {
    for (let lx = 0; lx < CHUNK; lx++) {
      const e = (ly + 1) * EXT + lx + 1, f = floor[e];
      if (f < 0) continue;
      let flags = more[ly * CHUNK + lx];
      if (apart(f, floor[e - EXT])) flags |= XF_EDGE_N;
      if (apart(f, floor[e + 1])) flags |= XF_EDGE_E;
      if (apart(f, floor[e + EXT])) flags |= XF_EDGE_S;
      if (apart(f, floor[e - 1])) flags |= XF_EDGE_W;
      tileQuad(hollows, hq++, lx, ly, z4s[ly * CHUNK + lx], XR_HOLLOW, depth[ly * CHUNK + lx], flags);
    }
  }
  data.set(hollows.subarray(0, hq * QUAD_BYTES), gq * QUAD_BYTES);
  out.quads = gq + hq;
  out.hollowFirst = gq;
  return out;
}

/**
 * An outline goes between a hollow whose floor is at level f and a neighbour with none, or one
 * whose floor is more than a level higher or lower (a step nobody walks: a ramp's steps are one
 * level each). Floors, not depths: the surface above a level gallery may rise and fall.
 */
function apart(f, n) {
  return n < 0 || n - f > 1 || f - n > 1;
}

/** Reads quad q back (for tests): { x, y, kind, depth, flags } with x y the tile in the chunk. */
export function readXrayQuad(out, q) {
  const o = q * QUAD_BYTES, a = out.data;
  return { x: a[o], y: a[o + 1], z: a[o + 2] / 4, kind: a[o + 3], depth: a[o + 4], flags: a[o + 5] };
}
