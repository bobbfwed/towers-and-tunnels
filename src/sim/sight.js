// What each player sees on the surface: the fog of war (milestone 6, PLAN 4.9). The owner: "where
// a player has no workers, he does not see changes to the map or other players' workers passing
// through." Three states per tile and player: never seen, seen before, watched now.
//
// Two byte arrays, one byte per tile, bit p for player p (0 to 7):
//   world.seen   the player has seen the tile at some time. Bits are only ever set. Part of the
//                checked state: world.seenSum is a running checksum of its bits (a sum of a hash
//                per set bit, so setting a bit only adds), and stateChecksum folds it in.
//   world.watch  the player watches the tile now: it lies within SIGHT_WORKER tiles (a square, no
//                line of sight) of one of his live workers, or within SIGHT_PIECE tiles of one of
//                his standing castle pieces, huts, building sites or siege weapons. Derived from the
//                state, so not summed; rebuilt from scratch every SIGHT_TICKS ticks (rebuildSight,
//                called by stepWorld at the end of ticks 1, 11, 21 ...), and everything watched is
//                then seen.
// world.sightVersion[p * chunks + c] goes up whenever a tile of chunk c changes its seen or
// watched state for player p, so the page redraws only then.
//
// The page uses this to hide what a player cannot see. The rules themselves never read it, so it
// changes nothing in how the game plays. Whole numbers only; nothing is created per tick (the
// scratch arrays are made with the world).

import {
  W_NONE, MAX_PLAYERS, CHUNK_SHIFT, OBJ_SITE, SIGHT_WORKER, SIGHT_PIECE, SIGHT_TICKS,
} from './constants.js';
import { P_STANDING } from './piece-store.js';
import { ENGINE_NONE } from './engine-store.js';
import { hash32 } from './rng.js';

/** The checksum share of one seen bit: player p has seen tile t. */
function mixSeen(t, p) {
  return hash32((Math.imul(t, 8) + p) ^ 0x5ee17);
}

/**
 * The fields sight adds to a new world of `tiles` tiles and `chunks` chunks (world.js spreads them
 * into the world). sightPrev, sightStamp and sightChunk are scratch for rebuildSight: their
 * contents mean nothing between two rebuilds, so copies of a world may share them.
 */
export function createSightFields(tiles, chunks) {
  return {
    seen: new Uint8Array(tiles),
    watch: new Uint8Array(tiles),
    seenSum: 0,
    sightVersion: new Uint32Array(chunks * MAX_PLAYERS),
    // false switches the rebuilds off (the path preview's copy of the world, which needs none).
    sightOn: true,
    sightPrev: new Uint8Array(tiles),
    sightStamp: new Uint8Array(tiles),
    sightChunk: new Uint8Array(chunks),
  };
}

/** For stepWorld, at the end of every tick: rebuilds what is watched every SIGHT_TICKS ticks. */
export function stepSight(world) {
  if (world.sightOn !== false && (world.tick - 1) % SIGHT_TICKS === 0) rebuildSight(world);
}

/**
 * ORs `bit` into world.watch over the square from (x0 - r, y0 - r) to (x1 + r, y1 + r), cut off at
 * the map's edges.
 */
function stamp(watch, width, height, x0, y0, x1, y1, r, bit) {
  const ax = x0 - r < 0 ? 0 : x0 - r, ay = y0 - r < 0 ? 0 : y0 - r;
  const bx = x1 + r >= width ? width - 1 : x1 + r, by = y1 + r >= height ? height - 1 : y1 + r;
  for (let y = ay; y <= by; y++) {
    const row = y * width;
    for (let t = row + ax, end = row + bx; t <= end; t++) watch[t] |= bit;
  }
}

/**
 * Rebuilds world.watch for every player from the things that see, ORs it into world.seen (and
 * world.seenSum), and bumps world.sightVersion for each chunk and player whose tiles changed.
 * Returns the number of (tile, player) pairs newly seen.
 */
export function rebuildSight(world) {
  const width = world.width, height = world.height;
  const watch = world.watch, prev = world.sightPrev, seen = world.seen;
  prev.set(watch);
  watch.fill(0);

  // Workers. Several of a player's workers on one tile (a crowd at the door) stamp it once.
  const done = world.sightStamp;
  done.fill(0);
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    // An archer inside its keep (0.1.01) gives no sight beyond the keep's own.
    if (ws.state[i] === W_NONE || ws.inKeep[i] !== 0) continue;
    const x = ws.x[i], y = ws.y[i], t = y * width + x, bit = 1 << (ws.owner[i] & 7);
    if ((done[t] & bit) !== 0) continue;
    done[t] |= bit;
    stamp(watch, width, height, x, y, x, y, SIGHT_WORKER, bit);
  }
  // Standing castle pieces: the square around the whole box.
  const pc = world.pieces;
  for (let s = 0; s < pc.count; s++) {
    if (pc.state[s] !== P_STANDING) continue;
    const x = pc.x[s], y = pc.y[s];
    stamp(watch, width, height, x, y, x + pc.sx[s] - 1, y + pc.sy[s] - 1, SIGHT_PIECE, 1 << (pc.owner[s] & 7));
  }
  // Huts, smelters and building sites (variant: the owner).
  const ob = world.objects;
  for (let k = 0; k < ob.count; k++) {
    if (ob.type[k] < OBJ_SITE) continue;
    const x = ob.x[k], y = ob.y[k];
    stamp(watch, width, height, x, y, x, y, SIGHT_PIECE, 1 << (ob.variant[k] & 7));
  }
  // Siege weapons and their sites.
  const en = world.engines;
  for (let e = 0; e < en.count; e++) {
    if (en.state[e] === ENGINE_NONE) continue;
    const x = en.x[e], y = en.y[e];
    stamp(watch, width, height, x, y, x, y, SIGHT_PIECE, 1 << (en.owner[e] & 7));
  }

  // Everything watched is seen; note the chunks whose state changed, and for which players.
  const chunkBits = world.sightChunk;
  chunkBits.fill(0);
  const chunksX = world.chunksX;
  let sum = world.seenSum, added = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width, crow = (y >> CHUNK_SHIFT) * chunksX;
    for (let x = 0; x < width; x++) {
      const t = row + x;
      const w = watch[t], s = seen[t];
      const ns = s | w;
      const diff = (w ^ prev[t]) | (ns ^ s);
      if (diff === 0) continue;
      chunkBits[crow + (x >> CHUNK_SHIFT)] |= diff;
      if (ns === s) continue;
      seen[t] = ns;
      let fresh = ns & ~s;
      for (let p = 0; fresh !== 0; p++, fresh >>= 1) {
        if ((fresh & 1) === 0) continue;
        sum = (sum + mixSeen(t, p)) >>> 0;
        added++;
      }
    }
  }
  world.seenSum = sum;
  const versions = world.sightVersion, chunks = chunkBits.length;
  for (let c = 0; c < chunks; c++) {
    let bits = chunkBits[c];
    for (let p = 0; bits !== 0; p++, bits >>= 1) if ((bits & 1) !== 0) versions[p * chunks + c]++;
  }
  return added;
}

/** Does player `player` watch tile (x, y) now? Outside the map: no. */
export function isWatched(world, player, x, y) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return false;
  return (world.watch[y * world.width + x] & (1 << (player & 7))) !== 0;
}

/** Has player `player` ever seen tile (x, y)? Outside the map: no. */
export function isSeen(world, player, x, y) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return false;
  return (world.seen[y * world.width + x] & (1 << (player & 7))) !== 0;
}

/** The version of chunk c's sight for player `player` (goes up when its tiles change state). */
export function sightVersionOf(world, player, c) {
  return world.sightVersion[(player & 7) * world.chunksX * world.chunksY + c];
}

/** Recomputes the seen checksum from scratch (for tests). */
export function fullSeenChecksum(world) {
  const seen = world.seen;
  let sum = 0;
  for (let t = 0, n = seen.length; t < n; t++) {
    const bits = seen[t];
    if (bits === 0) continue;
    for (let p = 0; p < 8; p++) if ((bits >> p) & 1) sum = (sum + mixSeen(t, p)) >>> 0;
  }
  return sum;
}
