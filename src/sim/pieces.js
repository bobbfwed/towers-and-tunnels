// Pieces: what castles are built of (milestone 4, PLAN 4.7). A piece is an upright box of cells
// (a keep, a tower, a wall section, a door; palisade and stone wall segments that workers build)
// with an owner, a material, and health. Kinds are rows of PIECES (constants.js). The storage is
// in piece-store.js; this file holds the rules.
//
// A standing piece fills its cells with its material (WALL_WOOD, WALL_STONE or DOOR) through
// setCell, so walking, headroom, knowledge and blasts all see it without knowing about pieces.
//
// Support (the owner's rule: each wall is one solid piece that falls when its supports are
// destroyed; no rotation, no stress, jank welcome). A footprint tile supports a piece when the
// cell right under the piece there is solid (ground, rubble, another standing piece). A piece
// stays up while at least half of its footprint tiles support it. It is checked when a cell in
// one of its columns changed (setCell marks it dirty), and every PIECE_CHECK_TICKS ticks anyway.
//
// Falling. A piece that lost its support leaves its cells and drops as one block, one level a
// tick, until at least half its footprint is supported again. Workers in the cells it passes or
// lands in die. It then breaks: it lands on another piece, that piece takes PIECE_LAND_DAMAGE per
// cell of the faller first.
//
// Breaking (a landing, or health down to zero where it stands). The piece is gone and each
// footprint tile gets a heap of RUBBLE as high as its row of PIECES says (`rubble`: half the
// piece's height rounded up, except a door, whose heap of 1 can be climbed over), standing on
// whatever solid is below. Rubble is ground: it never falls. A piece of a castle's starting set
// leaves a ruin record, so that Rebuild damage can raise it again; a keep that breaks marks its
// castle as fallen (world.castles[k].fallen = the tick), which beats that castle (conquest.js).
//
// Whole numbers only. Stepping creates nothing (the stores grow, rarely, when more pieces or
// ruins exist than ever before).

import {
  LEVELS, MATERIALS, AIR, RUBBLE, PIECES, PIECE_KEEP, PIECE_DOOR, PIECE_CHECK_TICKS,
  PIECE_LAND_DAMAGE, PIECE_BLAST_STONE, PIECE_BLAST_WOOD, RES_WOOD, KEEP_STONE_STEP,
  WORKER_CAP_STEP, WORKER_CAP_MAX, W_NONE, BEATEN_FALLEN, WHY_DIED_CRUSHED, WHY_NONE, WHY_BLOWS,
  EV_PIECE_DAMAGED, EV_PIECE_FELL, EV_PIECE_BROKE, EV_PIECE_REBUILT,
} from './constants.js';
import { logEvent } from './events.js';
import { setCell } from './world.js';
import { beatCastle } from './conquest.js';
import { killWorker, settleWorkersAt } from './workers.js';
import { killArchers } from './archers.js';
import {
  P_NONE, P_STANDING, P_FALLING, NO_CASTLE, takePieceSlot, releasePieceSlot, linkPiece,
  unlinkPiece, pieceAtColumn, takeRuinSlot, releaseRuinSlot,
} from './piece-store.js';

export { P_NONE, P_STANDING, P_FALLING, NO_CASTLE } from './piece-store.js';

const SOLID = new Uint8Array(256);
const PIECE_MAT = new Uint8Array(256);
for (let m = 0; m < MATERIALS.length; m++) {
  SOLID[m] = MATERIALS[m].solid ? 1 : 0;
  PIECE_MAT[m] = MATERIALS[m].piece ? 1 : 0;
}
const KIND_CELL = Uint8Array.from(PIECES, (p) => p.cell);
const KIND_COST = Uint16Array.from(PIECES, (p) => p.cost);
const KIND_RUBBLE = Uint8Array.from(PIECES, (p) => p.rubble);

// Pieces hit by one landing, gathered without creating anything (grown if ever too small).
let hits = new Int32Array(64);

/**
 * True for the materials of piece cells (WALL_WOOD, WALL_STONE, DOOR). The ground mesher must not
 * draw these cells: pieces are drawn as models.
 */
export function isPieceMaterial(material) {
  return PIECE_MAT[material] === 1;
}

/** The standing piece filling cell (x, y, z), or -1. */
export function pieceAtCell(world, x, y, z) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height || z < 0 || z >= LEVELS) return -1;
  return pieceAtColumn(world.pieces, y * world.width + x, z);
}

/** The cost of a piece kind: units of its material that build it, or raise its ruin again. */
export function pieceCost(kind) {
  return KIND_COST[kind];
}

// ---------------------------------------------------------------------------------------------
// Putting pieces up and taking them away
// ---------------------------------------------------------------------------------------------

/**
 * Puts up a piece of kind `kind` for player `owner` with its lowest north-west corner at tile
 * (x, y), level z, turned by a quarter (east-west and north-south sizes swapped) if `turned`.
 * `castle`: index in world.castles of the starting set it belongs to (a ruin is left when it
 * breaks), or NO_CASTLE. Its cells are filled with its material, replacing whatever was there.
 * Returns the slot, or -1 if the box leaves the map or holds a cell of another piece. Workers
 * standing where it goes are the caller's business (see settleWorkersAt).
 */
export function addPiece(world, kind, owner, x, y, z, turned = false, castle = NO_CASTLE) {
  const row = PIECES[kind];
  if (!row) return -1;
  const sx = turned ? row.size[1] : row.size[0];
  const sy = turned ? row.size[0] : row.size[1];
  return placePiece(world, kind, owner, x, y, z, sx, sy, row.size[2], castle);
}

function placePiece(world, kind, owner, x, y, z, sx, sy, sz, castle) {
  if (x < 0 || y < 0 || z < 1 || x + sx > world.width || y + sy > world.height || z + sz > LEVELS) return -1;
  if (boxHoldsPiece(world, x, y, z, sx, sy, sz)) return -1;
  const pc = world.pieces;
  const s = takePieceSlot(pc);
  const row = PIECES[kind];
  pc.kind[s] = kind; pc.owner[s] = owner;
  pc.x[s] = x; pc.y[s] = y; pc.z[s] = z;
  pc.sx[s] = sx; pc.sy[s] = sy; pc.sz[s] = sz;
  pc.material[s] = row.material;
  pc.health[s] = row.health; pc.full[s] = row.health;
  pc.state[s] = P_STANDING;
  pc.fallen[s] = 0; pc.drop[s] = 0;
  pc.castle[s] = castle;
  const width = world.width;
  for (let ty = y; ty < y + sy; ty++) for (let tx = x; tx < x + sx; tx++) linkPiece(pc, ty * width + tx, s);
  fillCells(world, s, KIND_CELL[kind]);
  pc.dirty[s] = 0;
  return s;
}

/** Does the box hold any cell of a piece? */
function boxHoldsPiece(world, x, y, z, sx, sy, sz) {
  const cells = world.cells, width = world.width;
  for (let ty = y; ty < y + sy; ty++) {
    for (let tx = x; tx < x + sx; tx++) {
      const b = (ty * width + tx) * LEVELS;
      for (let tz = z; tz < z + sz; tz++) if (PIECE_MAT[cells[b + tz]] === 1) return true;
    }
  }
  return false;
}

/** Writes `material` into every cell of piece s's box. */
function fillCells(world, s, material) {
  const pc = world.pieces;
  const x = pc.x[s], y = pc.y[s], z = pc.z[s], sx = pc.sx[s], sy = pc.sy[s], sz = pc.sz[s];
  for (let ty = y; ty < y + sy; ty++) {
    for (let tx = x; tx < x + sx; tx++) {
      for (let tz = z; tz < z + sz; tz++) setCell(world, tx, ty, tz, material);
    }
  }
}

/** Empties the cells of standing piece s's box that still hold its material. */
function clearCells(world, s) {
  const pc = world.pieces;
  const cell = KIND_CELL[pc.kind[s]];
  const x = pc.x[s], y = pc.y[s], z = pc.z[s], sx = pc.sx[s], sy = pc.sy[s], sz = pc.sz[s];
  const cells = world.cells, width = world.width;
  for (let ty = y; ty < y + sy; ty++) {
    for (let tx = x; tx < x + sx; tx++) {
      const b = (ty * width + tx) * LEVELS;
      for (let tz = z; tz < z + sz; tz++) if (cells[b + tz] === cell) setCell(world, tx, ty, tz, AIR);
    }
  }
}

/** Takes piece s off the index and frees its slot (its cells must already be gone). */
function freePiece(world, s) {
  const pc = world.pieces, width = world.width;
  const x = pc.x[s], y = pc.y[s], sx = pc.sx[s], sy = pc.sy[s];
  for (let ty = y; ty < y + sy; ty++) for (let tx = x; tx < x + sx; tx++) unlinkPiece(pc, ty * width + tx, s);
  pc.state[s] = P_NONE;
  pc.kind[s] = 0; pc.owner[s] = 0; pc.x[s] = 0; pc.y[s] = 0; pc.z[s] = 0;
  pc.sx[s] = 0; pc.sy[s] = 0; pc.sz[s] = 0; pc.material[s] = 0;
  pc.health[s] = 0; pc.full[s] = 0; pc.fallen[s] = 0; pc.drop[s] = 0;
  pc.castle[s] = 0; pc.dirty[s] = 0;
  releasePieceSlot(pc, s);
}

/**
 * Removes piece s outright: its cells become air, nothing is left behind (no rubble, no ruin).
 * For tools and tests; the game breaks pieces instead. Returns true if there was one.
 */
export function removePiece(world, s) {
  const pc = world.pieces;
  if (s < 0 || s >= pc.count || pc.state[s] === P_NONE) return false;
  if (pc.state[s] === P_STANDING) clearCells(world, s);
  const x = pc.x[s], y = pc.y[s], sx = pc.sx[s], sy = pc.sy[s];
  archersGo(world, s);
  forgetInCastle(world, s);
  freePiece(world, s);
  for (let ty = y; ty < y + sy; ty++) for (let tx = x; tx < x + sx; tx++) settleWorkersAt(world, tx, ty);
  return true;
}

/** A castle's keep that goes takes the archers inside with it (0.1.01, archers.js). */
function archersGo(world, s) {
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) if (castles[k].keep === s) killArchers(world, k);
}

/** A castle's keep or door that goes is no longer its keep or door. */
function forgetInCastle(world, s) {
  const c = castleOfPiece(world, s);
  if (c === null) return;
  if (c.keep === s) c.keep = -1;
  if (c.door === s) c.door = -1;
}

function castleOfPiece(world, s) {
  const k = world.pieces.castle[s];
  return k !== NO_CASTLE && k < world.castles.length ? world.castles[k] : null;
}

// ---------------------------------------------------------------------------------------------
// Damage and breaking
// ---------------------------------------------------------------------------------------------

/**
 * Takes `amount` health from standing piece s. At zero it breaks where it stands. Returns true if
 * it broke.
 */
export function damagePiece(world, s, amount) {
  const pc = world.pieces;
  if (s < 0 || s >= pc.count || pc.state[s] !== P_STANDING || amount <= 0) return false;
  const before = pc.health[s];
  const left = before - amount;
  pc.health[s] = left > 0 ? left : 0;
  if (left > 0) {
    // The event log: once each time it drops below a quarter of its full health (3, 2, 1 left).
    const full = pc.full[s];
    const qa = ((before * 4) / full) | 0, qb = ((left * 4) / full) | 0;
    if (qb < qa && qb < 4) logEvent(world, EV_PIECE_DAMAGED, WHY_NONE, -1, pc.owner[s], pc.x[s], pc.y[s], qb, pc.kind[s]);
    return false;
  }
  breakPiece(world, s);
  return true;
}

/** The damage a blast of radius r does to piece s (by its material: wood takes twice). */
export function blastDamage(world, s, radius) {
  return radius * (world.pieces.material[s] === RES_WOOD ? PIECE_BLAST_WOOD : PIECE_BLAST_STONE);
}

/**
 * Piece s breaks: it is gone, a heap of rubble (its kind's `rubble` height) is left on each of
 * its footprint tiles, standing on whatever solid is below its lowest level, and a piece of a
 * castle's starting set leaves a ruin record where it stood. A keep marks its castle as fallen
 * (and so beaten).
 */
export function breakPiece(world, s) {
  const pc = world.pieces;
  if (pc.state[s] === P_NONE) return;
  logEvent(world, EV_PIECE_BROKE, WHY_NONE, -1, pc.owner[s], pc.x[s], pc.y[s], s, pc.kind[s]);
  if (pc.state[s] === P_STANDING) clearCells(world, s);
  const kind = pc.kind[s], x = pc.x[s], y = pc.y[s], z = pc.z[s];
  const sx = pc.sx[s], sy = pc.sy[s], sz = pc.sz[s];
  const castle = pc.castle[s];
  // When the keep falls, everyone inside dies with it (0.1.01).
  if (kind === PIECE_KEEP) archersGo(world, s);
  if (castle !== NO_CASTLE) {
    addRuin(world, kind, pc.owner[s], castle, x, y, z + pc.fallen[s], sx, sy, sz);
    const c = castleOfPiece(world, s);
    if (c !== null && kind === PIECE_KEEP && !(c.fallen >= 0)) {
      c.fallen = world.tick;
      // A castle whose keep has fallen is beaten (milestone 5a), from this very tick.
      beatCastle(world, castle, BEATEN_FALLEN);
    }
  }
  forgetInCastle(world, s);
  freePiece(world, s);
  const h = KIND_RUBBLE[kind];
  for (let ty = y; ty < y + sy; ty++) {
    for (let tx = x; tx < x + sx; tx++) {
      heapRubble(world, tx, ty, z, h);
      settleWorkersAt(world, tx, ty);
    }
  }
}

/**
 * Puts a heap of h rubble cells on column (x, y): from level z, or the first free level above it
 * if z is in solid ground, down to whatever solid is below; it stops at anything solid above.
 */
function heapRubble(world, x, y, z, h) {
  const cells = world.cells;
  const b = (y * world.width + x) * LEVELS;
  let f = z;
  while (f < LEVELS && SOLID[cells[b + f]] === 1) f++;
  while (f > 1 && SOLID[cells[b + f - 1]] === 0) f--;
  for (let k = 0; k < h && f + k < LEVELS; k++) {
    if (SOLID[cells[b + f + k]] === 1) break;
    setCell(world, x, y, f + k, RUBBLE);
  }
}

function addRuin(world, kind, owner, castle, x, y, z, sx, sy, sz) {
  const ru = world.ruins;
  const r = takeRuinSlot(ru);
  ru.used[r] = 1;
  ru.kind[r] = kind; ru.owner[r] = owner; ru.castle[r] = castle;
  ru.x[r] = x; ru.y[r] = y; ru.z[r] = z; ru.sx[r] = sx; ru.sy[r] = sy; ru.sz[r] = sz;
  ru.got[r] = 0;
  return r;
}

// ---------------------------------------------------------------------------------------------
// Support and falling
// ---------------------------------------------------------------------------------------------

/** How many footprint tiles of the box (x, y, sx, sy) have a solid cell at level z - 1. */
function supportCount(world, x, y, sx, sy, z) {
  const cells = world.cells, width = world.width;
  let n = 0;
  for (let ty = y; ty < y + sy; ty++) {
    for (let tx = x; tx < x + sx; tx++) if (SOLID[cells[(ty * width + tx) * LEVELS + z - 1]] === 1) n++;
  }
  return n;
}

/** Does piece s (or a box like it) stand at level z: are at least half its footprint tiles supporting it? */
export function pieceSupported(world, s) {
  const pc = world.pieces;
  return supportCount(world, pc.x[s], pc.y[s], pc.sx[s], pc.sy[s], pc.z[s]) * 2 >= pc.sx[s] * pc.sy[s];
}

/**
 * One tick of the pieces, after the workers: falling pieces drop a level, and standing pieces
 * whose columns changed (or all of them, every PIECE_CHECK_TICKS ticks) are checked for support;
 * one that lost it leaves its cells and drops its first level at once. Every PIECE_CHECK_TICKS
 * ticks, ruins that have received their cost try to stand again.
 */
export function stepPieces(world) {
  const pc = world.pieces;
  const all = world.tick % PIECE_CHECK_TICKS === 0;
  pc.anyDirty = 0;
  // pc.count can change during the loop (a piece breaks, a ruin rises); reading it each time is right.
  for (let s = 0; s < pc.count; s++) {
    const st = pc.state[s];
    if (st === P_FALLING) { fallStep(world, s); continue; }
    if (st !== P_STANDING || (!all && pc.dirty[s] === 0)) continue;
    pc.dirty[s] = 0;
    if (pieceSupported(world, s)) continue;
    clearCells(world, s);
    pc.state[s] = P_FALLING;
    pc.fallen[s] = 0;
    logEvent(world, EV_PIECE_FELL, WHY_NONE, -1, pc.owner[s], pc.x[s], pc.y[s], s, pc.kind[s]);
    // Workers standing on it start falling too.
    const x = pc.x[s], y = pc.y[s], sx = pc.sx[s], sy = pc.sy[s];
    for (let ty = y; ty < y + sy; ty++) for (let tx = x; tx < x + sx; tx++) settleWorkersAt(world, tx, ty);
    fallStep(world, s);
  }
  if (all) {
    const ru = world.ruins;
    for (let r = 0; r < ru.count; r++) {
      if (ru.used[r] === 1 && ru.got[r] >= KIND_COST[ru.kind[r]]) tryRebuild(world, r);
    }
  }
}

/** Falling piece s drops one level; workers in its box die; with its footing back, it lands. */
function fallStep(world, s) {
  const pc = world.pieces;
  const z = pc.z[s] - 1;
  pc.z[s] = z;
  if (pc.fallen[s] < 255) pc.fallen[s]++;
  pc.drop[s] = 1;
  killWorkersInBox(world, pc.x[s], pc.y[s], pc.sx[s], pc.sy[s], z, pc.sz[s]);
  if (pieceSupported(world, s)) land(world, s);
}

/**
 * Falling piece s has its footing again: every standing piece right under it takes
 * PIECE_LAND_DAMAGE per cell of s, then s breaks (it always fell at least one level).
 */
function land(world, s) {
  const pc = world.pieces;
  const x = pc.x[s], y = pc.y[s], z = pc.z[s], sx = pc.sx[s], sy = pc.sy[s];
  const width = world.width;
  let n = 0;
  for (let ty = y; ty < y + sy; ty++) {
    for (let tx = x; tx < x + sx; tx++) {
      const under = pieceAtColumn(pc, ty * width + tx, z - 1);
      if (under < 0) continue;
      let seen = false;
      for (let k = 0; k < n; k++) if (hits[k] === under) { seen = true; break; }
      if (seen) continue;
      if (n === hits.length) { const more = new Int32Array(n * 2); more.set(hits); hits = more; }
      hits[n++] = under;
    }
  }
  const weight = sx * sy * pc.sz[s] * PIECE_LAND_DAMAGE;
  // (Breaking a piece here never lands another one at once: a piece left without support is
  // only marked, and falls in a later pass, so `hits` is not reused meanwhile.)
  for (let k = 0; k < n; k++) damagePiece(world, hits[k], weight);
  breakPiece(world, s);
}

/** Every worker whose feet or head cell lies in the box dies. */
function killWorkersInBox(world, x, y, sx, sy, z, sz) {
  const ws = world.workers;
  for (let j = 0; j < ws.count; j++) {
    if (ws.state[j] === W_NONE || ws.inKeep[j] !== 0) continue; // archers inside are off the map
    const wx = ws.x[j], wy = ws.y[j], wz = ws.z[j];
    if (wx < x || wx >= x + sx || wy < y || wy >= y + sy) continue;
    if ((wz >= z && wz < z + sz) || (wz + 1 >= z && wz + 1 < z + sz)) killWorker(world, j, WHY_DIED_CRUSHED);
  }
}

// ---------------------------------------------------------------------------------------------
// Ruins
// ---------------------------------------------------------------------------------------------

/**
 * Ruin r has received units of its material: counted up to the piece's cost. Once the cost is
 * there it tries to stand again (see tryRebuild). Returns the units it took.
 */
export function deliverToRuin(world, r, units) {
  const ru = world.ruins;
  const cost = KIND_COST[ru.kind[r]];
  const need = cost - ru.got[r];
  const n = units < need ? units : need;
  if (n <= 0) return 0;
  ru.got[r] += n;
  if (ru.got[r] >= cost) tryRebuild(world, r);
  return n;
}

/**
 * Ruin r has its cost: if the ground where the piece stood still supports it (at least half its
 * footprint tiles solid right under it) and no other piece is in its box, the piece stands again
 * at its normal full health, replacing the rubble in its cells; workers in its box are pushed up
 * or crushed. Returns true if it stands.
 */
export function tryRebuild(world, r) {
  const ru = world.ruins;
  if (ru.used[r] === 0 || ru.got[r] < KIND_COST[ru.kind[r]]) return false;
  const x = ru.x[r], y = ru.y[r], z = ru.z[r], sx = ru.sx[r], sy = ru.sy[r], sz = ru.sz[r];
  if (supportCount(world, x, y, sx, sy, z) * 2 < sx * sy) return false;
  const kind = ru.kind[r], castle = ru.castle[r];
  const s = placePiece(world, kind, ru.owner[r], x, y, z, sx, sy, sz, castle);
  if (s < 0) return false;
  releaseRuinSlot(ru, r);
  logEvent(world, EV_PIECE_REBUILT, WHY_NONE, -1, world.pieces.owner[s], x, y, s, kind);
  const c = castleOfPiece(world, s);
  if (c !== null) {
    if (kind === PIECE_KEEP) c.keep = s;
    if (kind === PIECE_DOOR) c.door = s;
  }
  for (let ty = y; ty < y + sy; ty++) for (let tx = x; tx < x + sx; tx++) settleWorkersAt(world, tx, ty);
  return true;
}

// ---------------------------------------------------------------------------------------------
// Castles
// ---------------------------------------------------------------------------------------------

/**
 * The worker cap of castle `c` (an entry of world.castles): the rules' cap (the starting cap),
 * raised by WORKER_CAP_STEP for every KEEP_STONE_STEP units of stone its keep was given, up to
 * WORKER_CAP_MAX. A rules cap of 0 (spawning off) stays 0; one above the maximum stays as it is.
 */
export function workerCapOf(world, c) {
  const cap = world.rules.workerCap | 0;
  if (cap <= 0 || cap >= WORKER_CAP_MAX) return cap;
  const raised = cap + (((c.keepStone | 0) / KEEP_STONE_STEP) | 0) * WORKER_CAP_STEP;
  return raised < WORKER_CAP_MAX ? raised : WORKER_CAP_MAX;
}
