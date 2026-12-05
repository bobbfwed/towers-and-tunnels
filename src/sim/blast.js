// A blast removes a rough bowl of cells. How far it reaches depends on the hardness of each
// cell: soft ground goes out to the full radius, rock to about two thirds, stone and ores to
// about half, bedrock never. A hash of the cell's position makes the edge ragged, so craters
// are not perfect spheres, yet the same on every device.
//
// Pieces (milestone 4) are not cut: a blast damages every piece that has a cell inside its radius,
// once however many of its cells are there, by the radius times a number by material (wood takes
// twice what stone takes). A piece whose health runs out breaks into rubble where it stands.
// Balance of 2026-12-04: a siege shot passes `hit`, and the piece whose cell the shot landed in
// takes that (twice for wood) instead of the blast's damage; the others in the radius as before.
//
// Milestone 5b. Packed rock (a material with `packed`: ground reinforced round a keep) goes only
// strictly within a quarter of the radius (rounded down), with no ragged edge: a crater of radius
// 2 or 3 leaves it whole, radius 4 to 7 takes only the centre cell. A siege weapon (or its site)
// whose foot is in the blast takes ENGINE_BLAST_DAMAGE per unit of radius; one whose ground went is
// removed, as objects are.

import {
  LEVELS, AIR, MATERIALS, HARDNESS_NEVER, BLAST_SOFT_HARDNESS, BLAST_RAGGEDNESS, BLAST_SALT,
  W_NONE, ENGINE_BLAST_DAMAGE, RES_WOOD, PIECE_HIT_WOOD_PCT, WHY_DIED_BLAST, WHY_BLASTED, WHY_GROUND_GONE,
} from './constants.js';
import { hash3 } from './rng.js';
import { setCell, objectAt, removeObject, clearPath } from './world.js';
import { killWorker } from './workers.js';
import { isPieceMaterial, pieceAtCell, damagePiece, blastDamage } from './pieces.js';
import { removeEngine, damageEngine } from './engine-store.js';
import { fellFirstArcher } from './archers.js';

// Hardness per material id, with air and water counted as soft, so the bowl test is one
// lookup. (Air is skipped anyway; water inside the bowl goes with the ground.)
const REACH_HARDNESS = new Uint16Array(256);
for (let m = 0; m < MATERIALS.length; m++) {
  REACH_HARDNESS[m] = Math.max(MATERIALS[m].hardness, BLAST_SOFT_HARDNESS);
}
const SOFT2 = BLAST_SOFT_HARDNESS * BLAST_SOFT_HARDNESS;
const PACKED = Uint8Array.from({ length: 256 }, (_, m) => (m < MATERIALS.length && MATERIALS[m].packed ? 1 : 0));
const JITTER_SPAN = BLAST_RAGGEDNESS * 2 + 1;
// The pieces one blast has hit so far, so each is damaged once (grown if ever too small).
let hitList = new Int32Array(32);

/**
 * Removes a rough bowl of cells around (x, y, z). Objects standing on tiles whose ground was
 * removed, or whose foot is within the radius, are removed too, and so are workers whose feet or
 * head is within the radius. Returns the number of cells removed.
 */
export function blast(world, x, y, z, radius, hit = 0) {
  x |= 0; y |= 0; z |= 0; radius |= 0;
  if (radius <= 0) return 0;
  // A siege shot (hit > 0): the piece whose cell it landed in takes `hit` (wood: more) instead of
  // the blast's damage.
  const direct = hit > 0 && z > 0 && z < LEVELS && x >= 0 && y >= 0 && x < world.width && y < world.height
    ? pieceAtCell(world, x, y, z) : -1;
  const width = world.width, height = world.height;
  const cells = world.cells, top = world.top;
  const r2 = radius * radius;
  const salt = (world.seed ^ BLAST_SALT) | 0;
  const quarter = radius >> 2, packed2 = quarter * quarter;
  let removed = 0;
  let hits = 0;

  for (let dy = -radius; dy <= radius; dy++) {
    const ty = y + dy;
    if (ty < 0 || ty >= height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const tx = x + dx;
      const flat2 = dx * dx + dy * dy;
      if (tx < 0 || tx >= width || flat2 > r2) continue;
      const column = ty * width + tx;
      const base = column * LEVELS;
      const topBefore = top[column];
      for (let dz = -radius; dz <= radius; dz++) {
        const tz = z + dz;
        const d2 = flat2 + dz * dz;
        // z = 0 is the bedrock floor: never removed.
        if (tz <= 0 || tz >= LEVELS || d2 > r2) continue;
        const m = cells[base + tz];
        if (m === AIR) continue;
        if (PACKED[m] === 1) {
          if (d2 < packed2 && setCell(world, tx, ty, tz, AIR)) removed++;
          continue;
        }
        const h = REACH_HARDNESS[m];
        if (h >= HARDNESS_NEVER) {
          // A piece's cell inside the radius: the piece is hit (once).
          if (isPieceMaterial(m)) hits = notePiece(pieceAtCell(world, tx, ty, tz), hits);
          continue;
        }
        // Reach for hardness h is radius * SOFT / h, so the cell goes when
        // d2 * h^2 <= r2 * SOFT^2, with the right side scaled by (16 + jitter) / 16.
        const jitter = (hash3(salt, tx, ty, tz) % JITTER_SPAN) - BLAST_RAGGEDNESS;
        if (d2 * h * h * 16 <= r2 * SOFT2 * (16 + jitter)) {
          if (setCell(world, tx, ty, tz, AIR)) removed++;
        }
      }
      // Ground whose top changed is no longer a path (a blasted road is no longer a road).
      if (top[column] !== topBefore) clearPath(world, tx, ty);
      // An object goes if the ground under it went, or if its foot (the cell above the old
      // top) was inside the blast.
      const slot = objectAt(world, tx, ty);
      if (slot !== -1) {
        const footDz = topBefore + 1 - z;
        if (top[column] !== topBefore || flat2 + footDz * footDz <= r2) removeObject(world, slot);
      }
      // A siege weapon: removed if its ground went, damaged if its foot was in the blast.
      const e = world.engines.atTile[column];
      if (e !== -1) {
        const footDz = topBefore + 1 - z;
        if (top[column] !== topBefore) removeEngine(world, e, WHY_GROUND_GONE);
        else if (flat2 + footDz * footDz <= r2) damageEngine(world, e, radius * ENGINE_BLAST_DAMAGE, WHY_BLASTED);
      }
    }
  }
  // 0.1.01: a siege shot that hits a keep directly fells the archer inside who went in first
  // (the attacker's only answer to keep archers), besides its damage.
  if (direct >= 0) {
    const castles = world.castles;
    for (let k = 0; k < castles.length; k++) if (castles[k].keep === direct) fellFirstArcher(world, k);
  }
  for (let k = 0; k < hits; k++) {
    const s = hitList[k];
    damagePiece(world, s, s === direct ? directDamage(world, s, hit) : blastDamage(world, s, radius));
  }
  killWorkersInBowl(world, x, y, z, r2);
  return removed;
}

/** What a siege shot's `hit` does to piece s, the one it landed in (wood takes PIECE_HIT_WOOD_PCT). */
function directDamage(world, s, hit) {
  return world.pieces.material[s] === RES_WOOD ? ((hit * PIECE_HIT_WOOD_PCT) / 100) | 0 : hit;
}

/** Adds piece s to the blast's list unless it is there already. Returns the new count. */
function notePiece(s, n) {
  if (s < 0) return n;
  for (let k = 0; k < n; k++) if (hitList[k] === s) return n;
  if (n === hitList.length) { const more = new Int32Array(n * 2); more.set(hitList); hitList = more; }
  hitList[n] = s;
  return n + 1;
}

/**
 * Every worker whose feet or head cell lies within the blast radius dies, whatever the ground
 * there is made of. A worker belongs to the tile it stands on, also in the middle of a step.
 */
function killWorkersInBowl(world, x, y, z, r2) {
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.inKeep[i] !== 0) continue; // archers inside are off the map
    const dx = ws.x[i] - x, dy = ws.y[i] - y, dz = ws.z[i] - z;
    const flat2 = dx * dx + dy * dy;
    if (flat2 + dz * dz <= r2 || flat2 + (dz + 1) * (dz + 1) <= r2) killWorker(world, i, WHY_DIED_BLAST);
  }
}
