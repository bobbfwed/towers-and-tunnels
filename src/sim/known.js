// What each player knows underground (PLAN 4.9). The two underground views (cutaway and X-ray)
// may show a player only the cells he has discovered. The simulation keeps one byte per cell in
// world.known, bit p set when player p (0 to 7) knows the cell. Bits are only ever set, never
// cleared, so marking the same place twice changes nothing.
//
// A worker marks the block of cells within KNOW_RADIUS of its feet whenever it arrives in a new
// cell (step, landing, push-up, spawn, end of a dig). Cells open to the sky are known to every
// player anyway; isKnown answers both questions for the drawing code.
//
// Knowledge is part of the state that must be equal on every device: world.knownSum is a running
// checksum of the known bits, kept the same order-independent way as the cells' checksum (a sum
// of a hash per set bit, that is per cell and player), and stateChecksum folds it in.

import { LEVELS, CHUNK_SHIFT, KNOW_RADIUS } from './constants.js';
import { hash32 } from './rng.js';

/**
 * The checksum share of one known bit: player p knows cell `index`. Per bit rather than per
 * byte, so setting a bit adds one hash and never has to take an old share away.
 */
function mixKnown(index, p) {
  return hash32((Math.imul(index, 8) + p) ^ 0x6b0e1d);
}

/** knownAt of a worker that has not marked anything yet: no cell index is this large. */
export const KNOWN_NOWHERE = 0xffffffff;

// A previous position far enough away that its block overlaps nothing.
const FAR = -1000;

/**
 * Makes player `owner` know every cell within KNOW_RADIUS of cell (x, y, z) in all three
 * directions, cut off at the map's edges. Bumps world.knownVersion once for each chunk in which
 * a bit was newly set. Returns the number of cells that became known. Creates nothing.
 */
export function markKnown(world, owner, x, y, z) {
  return markBlock(world, owner, x, y, z, FAR, FAR, FAR);
}

/**
 * markKnown, skipping the cells of the block around (px, py, pz), which the same player is
 * known to have marked already. A worker moving one cell then looks at one face of new cells
 * (25 with a radius of 2) instead of all 125.
 */
function markBlock(world, owner, x, y, z, px, py, pz) {
  const width = world.width, height = world.height;
  const known = world.known;
  const p = owner & 7;
  const bit = 1 << p;
  const x0 = x - KNOW_RADIUS < 0 ? 0 : x - KNOW_RADIUS;
  const y0 = y - KNOW_RADIUS < 0 ? 0 : y - KNOW_RADIUS;
  const z0 = z - KNOW_RADIUS < 0 ? 0 : z - KNOW_RADIUS;
  const x1 = x + KNOW_RADIUS >= width ? width - 1 : x + KNOW_RADIUS;
  const y1 = y + KNOW_RADIUS >= height ? height - 1 : y + KNOW_RADIUS;
  const z1 = z + KNOW_RADIUS >= LEVELS ? LEVELS - 1 : z + KNOW_RADIUS;
  // The block is narrower than a chunk, so it touches at most 2 by 2 chunks: one bit each.
  const cx0 = x0 >> CHUNK_SHIFT, cy0 = y0 >> CHUNK_SHIFT;
  // The previous block's level range: inside a column it also covered, only the levels outside
  // that range can be new.
  const pz0 = pz - KNOW_RADIUS, pz1 = pz + KNOW_RADIUS;
  let chunksTouched = 0;
  let sum = world.knownSum;
  let added = 0;
  for (let ty = y0; ty <= y1; ty++) {
    const cyBit = ((ty >> CHUNK_SHIFT) - cy0) << 1;
    const rowOld = ty - py <= KNOW_RADIUS && py - ty <= KNOW_RADIUS;
    for (let tx = x0; tx <= x1; tx++) {
      const base = (ty * width + tx) * LEVELS;
      // Levels to look at: all of z0..z1, or, in a column the previous block covered, the part
      // below it (z0..lowEnd) and the part above it (highStart..z1).
      let lowEnd = z1, highStart = z1 + 1;
      if (rowOld && tx - px <= KNOW_RADIUS && px - tx <= KNOW_RADIUS) {
        lowEnd = pz0 - 1 < z1 ? pz0 - 1 : z1;
        highStart = pz1 + 1 > z0 ? pz1 + 1 : z0;
        if (lowEnd < z0 && highStart > z1) continue;
      }
      let columnAdded = 0;
      for (let tz = z0; tz <= z1; tz++) {
        if (tz > lowEnd && tz < highStart) { tz = highStart - 1; continue; }
        const index = base + tz;
        const old = known[index];
        if ((old & bit) !== 0) continue;
        known[index] = old | bit;
        sum = (sum + mixKnown(index, p)) >>> 0;
        columnAdded++;
      }
      if (columnAdded !== 0) {
        added += columnAdded;
        chunksTouched |= 1 << (((tx >> CHUNK_SHIFT) - cx0) | cyBit);
      }
    }
  }
  if (added === 0) return 0;
  world.knownSum = sum;
  const versions = world.knownVersion, chunksX = world.chunksX;
  const c = cy0 * chunksX + cx0;
  if (chunksTouched & 1) versions[c]++;
  if (chunksTouched & 2) versions[c + 1]++;
  if (chunksTouched & 4) versions[c + chunksX]++;
  if (chunksTouched & 8) versions[c + chunksX + 1]++;
  return added;
}

/**
 * Marks for worker i if it is in a different cell from the one it last marked from, skipping the
 * cells that last mark covered. Marking is idempotent (bits are only set, and the worker's owner
 * never changes while it lives), so skipping changes nothing but the time it takes:
 * workers.knownAt is a cache, not part of the state.
 */
export function markKnownByWorker(world, i) {
  const ws = world.workers;
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const width = world.width;
  const at = (y * width + x) * LEVELS + z;
  const last = ws.knownAt[i];
  if (last === at) return;
  ws.knownAt[i] = at;
  let px = FAR, py = FAR, pz = FAR;
  if (last !== KNOWN_NOWHERE) {
    // Back from the cell index to (x, y, z). Exact: whole numbers far below 2^31.
    const column = (last / LEVELS) | 0;
    pz = last - column * LEVELS;
    py = (column / width) | 0;
    px = column - py * width;
  }
  markBlock(world, ws.owner[i], x, y, z, px, py, pz);
}

/**
 * For the drawing code: may player `player` see cell (x, y, z)? Yes if he has discovered it, or
 * if it can be seen from the open surface anyway: it is the top solid cell of its column or
 * above it, or a side neighbour's column is lower than it (it is part of a cliff or ravine wall,
 * open to the sky on that side). Outside the map: no. Columns outside the map do not count as
 * open neighbours (the map's edge is not a cliff face).
 */
export function isKnown(world, player, x, y, z) {
  const width = world.width, height = world.height;
  if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= LEVELS) return false;
  const column = y * width + x;
  if ((world.known[column * LEVELS + z] & (1 << (player & 7))) !== 0) return true;
  const top = world.top;
  if (z >= top[column]) return true;
  if (x > 0 && top[column - 1] < z) return true;
  if (x < width - 1 && top[column + 1] < z) return true;
  if (y > 0 && top[column - width] < z) return true;
  if (y < height - 1 && top[column + width] < z) return true;
  return false;
}

/** Recomputes the knowledge checksum from scratch (for tests). */
export function fullKnownChecksum(world) {
  const known = world.known;
  let sum = 0;
  for (let i = 0, n = known.length; i < n; i++) {
    const bits = known[i];
    if (bits === 0) continue;
    for (let p = 0; p < 8; p++) if ((bits >> p) & 1) sum = (sum + mixKnown(i, p)) >>> 0;
  }
  return sum;
}
