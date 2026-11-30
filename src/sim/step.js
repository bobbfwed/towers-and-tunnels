// One tick of the simulation, and the whole-state checksum.
//
// For now only workers move. A worker has one walking direction and keeps it; it obeys a few
// physical rules (PLAN 4.2), checked in this order every tick:
//   1. if its feet or head cell has turned solid, it is pushed up (or crushed);
//   2. if the cell under its feet is not solid, it falls (also in the middle of a step: it then
//      falls from the tile it belongs to);
//   3. if its feet and head are both in water, it drowns;
//   4. otherwise it goes on with its step, or, standing on a tile, decides the next one:
//      level ground first, then one level down, then one level up; a drop it walks off (at its
//      own level, or one level down under an overhang); anything else turns it around.
// A digger (a worker with a digging mode) decides differently only when the place it wants to
// stand in next holds solid cells: it first cuts them away, standing still in state W_DIG, then
// decides again by the walking rules above, which take it into the space it made. Rules 1 to 3
// interrupt a digger exactly as they interrupt a walker.
// Whenever a worker comes to be in a new cell (a step done, a landing, a push-up, a dig done),
// its owner learns the cells around it (known.js).
// Workers are stepped in slot order and look at nothing but the world, so every device that
// runs the same ticks from the same state reaches the same state. Whole numbers only, and
// nothing is created per tick.

import {
  LEVELS, MATERIALS, AIR, BODY, W_NONE, W_WALK, W_FALL, W_DROWN, W_DIG, DIG_NONE, DIG_NEVER,
  DIR_DX, DIR_DY, DIR_OPPOSITE, WALK_TICKS, WALK_TICKS_DIAGONAL, SAFE_FALL,
  FALL_TICKS_PER_LEVEL, DROWN_DEPTH, DROWN_TICKS, PUSH_UP_LEVELS,
} from './constants.js';
import { setCell } from './world.js';
import { killWorker } from './workers.js';
import { markKnownByWorker } from './known.js';
import { hash32 } from './rng.js';

// Lookup tables built once, so the rules read a byte instead of an object property.
const SOLID = new Uint8Array(256);
const LIQUID = new Uint8Array(256);
const DIG_TICKS = new Uint16Array(256);
for (let m = 0; m < MATERIALS.length; m++) {
  SOLID[m] = MATERIALS[m].solid ? 1 : 0;
  LIQUID[m] = MATERIALS[m].liquid ? 1 : 0;
  DIG_TICKS[m] = MATERIALS[m].digTicks;
}
// Feet level of the place a digger wants to stand in next, relative to its own, by mode.
const DIG_RISE = Int8Array.from([0, -1, 0, 1]);
const DX = Int8Array.from(DIR_DX);
const DY = Int8Array.from(DIR_DY);
const OPPOSITE = Uint8Array.from(DIR_OPPOSITE);
// Even directions are side steps, odd ones diagonals.
const STEP_TICKS = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7],
  (d) => ((d & 1) === 0 ? WALK_TICKS : WALK_TICKS_DIAGONAL));

/** Advances the whole simulation by one tick. */
export function stepWorld(world) {
  world.tick++;
  const ws = world.workers;
  // ws.count can shrink during the loop (a worker dies); reading it each time is right.
  for (let i = 0; i < ws.count; i++) {
    const s = ws.state[i];
    if (s === W_WALK) stepWalker(world, ws, i);
    else if (s === W_FALL) stepFaller(world, ws, i);
    else if (s === W_DROWN) stepDrowner(world, ws, i);
    else if (s === W_DIG) stepDigger(world, ws, i);
  }
}

// ---------------------------------------------------------------------------------------------
// Cell tests. `b` is the index of a column's level 0 in world.cells. Above the top level is air.
// ---------------------------------------------------------------------------------------------

function solidAt(cells, b, z) {
  return z < LEVELS && SOLID[cells[b + z]] === 1;
}

/** A worker can stand with its feet at level f: solid below, feet and head cells not solid. */
function standable(cells, b, f) {
  return f >= 1 && f < LEVELS && SOLID[cells[b + f - 1]] === 1 && !solidAt(cells, b, f) &&
    !solidAt(cells, b, f + 1);
}

/** Water at least DROWN_DEPTH deep from the feet cell up (with 2, that is feet and head). */
function deepWater(cells, b, z) {
  for (let k = 0; k < DROWN_DEPTH; k++) {
    if (z + k >= LEVELS || LIQUID[cells[b + z + k]] === 0) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// State changes
// ---------------------------------------------------------------------------------------------

/** Ends any move: the worker stands where it belongs. */
function stopMove(ws, i) {
  ws.tx[i] = ws.x[i]; ws.ty[i] = ws.y[i]; ws.tz[i] = ws.z[i];
  ws.moveTicks[i] = 0;
  ws.moveDone[i] = 0;
}

/** Starts a fall of one level from where the worker stands. */
function startFallLevel(ws, i) {
  ws.tx[i] = ws.x[i]; ws.ty[i] = ws.y[i]; ws.tz[i] = ws.z[i] - 1;
  ws.moveTicks[i] = FALL_TICKS_PER_LEVEL;
  ws.moveDone[i] = 0;
}

/** Forgets a dig in progress (the digging mode stays). */
function clearDig(ws, i) {
  ws.digDir[i] = 0; ws.digZ[i] = 0; ws.digTotal[i] = 0;
  ws.timer[i] = 0;
}

/** A digger stops digging and stands, a plain walker again until it decides its next move. */
function abandonDig(ws, i) {
  ws.state[i] = W_WALK;
  clearDig(ws, i);
}

function startFall(ws, i) {
  if (ws.state[i] === W_DIG) clearDig(ws, i);
  ws.state[i] = W_FALL;
  ws.fallen[i] = 0;
  startFallLevel(ws, i);
}

function startDrown(ws, i) {
  if (ws.state[i] === W_DIG) clearDig(ws, i);
  ws.state[i] = W_DROWN;
  ws.timer[i] = DROWN_TICKS;
  stopMove(ws, i);
}

/**
 * Starts digging out the place in direction d with feet at level g, which takes `work` ticks.
 * `advance` counts the current tick as the first (for a worker that was standing still), as for
 * a step.
 */
function startDig(ws, i, d, g, work, advance) {
  stopMove(ws, i);
  ws.state[i] = W_DIG;
  ws.digDir[i] = d;
  ws.digZ[i] = g;
  ws.digTotal[i] = work;
  ws.timer[i] = advance && work > 1 ? work - 1 : work;
}

/**
 * Ticks needed to dig out the place with feet at level g in the column at b: the sum of the
 * digTicks of its solid cells (feet and head). 0 if neither is solid; DIG_NEVER if one of them
 * cannot be dug (bedrock, also the floor at level 0 under a ramp at the bottom of the map).
 */
function digWork(cells, b, g) {
  let work = 0;
  for (let z = g; z <= g + 1 && z < LEVELS; z++) {
    const m = cells[b + z];
    if (SOLID[m] === 0) continue;
    const t = DIG_TICKS[m];
    if (t === DIG_NEVER) return DIG_NEVER;
    work += t;
  }
  return work;
}

/**
 * Rule 7: if the worker's feet or head cell is solid, pushes it up to the lowest place within
 * PUSH_UP_LEVELS whose two cells are free (the cell under that place is then solid), or kills it.
 * Returns false if it died.
 */
function unstick(world, ws, i) {
  const cells = world.cells;
  const b = (ws.y[i] * world.width + ws.x[i]) * LEVELS;
  const z = ws.z[i];
  if (!solidAt(cells, b, z) && !solidAt(cells, b, z + 1)) return true;
  for (let f = z + 1; f <= z + PUSH_UP_LEVELS && f < LEVELS; f++) {
    if (!solidAt(cells, b, f) && !solidAt(cells, b, f + 1)) {
      ws.z[i] = f;
      stopMove(ws, i);
      // The place it was digging out was measured from its old level: start again.
      if (ws.state[i] === W_DIG) abandonDig(ws, i);
      markKnownByWorker(world, i);
      return true;
    }
  }
  killWorker(world, i);
  return false;
}

/**
 * Rules 2 and 3 for a worker on its tile: starts a fall if nothing holds it up, a drowning if it
 * is in deep water. Returns true if neither happened, so it may walk.
 */
function mayWalk(world, ws, i) {
  const cells = world.cells;
  const b = (ws.y[i] * world.width + ws.x[i]) * LEVELS;
  const z = ws.z[i];
  if (SOLID[cells[b + z - 1]] === 0) { startFall(ws, i); return false; }
  if (deepWater(cells, b, z)) { startDrown(ws, i); return false; }
  return true;
}

/**
 * Rules 1 to 4: a worker standing on its tile looks at the next tile in its direction and
 * starts a step there, or turns around. `advance` counts the current tick as the step's first
 * (for a worker that was standing still); a step decided on arrival starts on the next tick.
 * A digger first digs out the place it wants to stand in, if that holds solid cells.
 */
function decide(world, ws, i, advance) {
  const d = ws.dir[i];
  const nx = ws.x[i] + DX[d], ny = ws.y[i] + DY[d];
  const z = ws.z[i];
  let f = -1;
  if (nx >= 0 && ny >= 0 && nx < world.width && ny < world.height) {
    const cells = world.cells;
    const b = (ny * world.width + nx) * LEVELS;
    const mode = ws.dig[i];
    if (mode !== DIG_NONE) {
      // The place it wants: feet one lower, level or one higher. Only its two cells count; with
      // nothing solid in them it simply walks by the rules below, like anyone else.
      const g = z + DIG_RISE[mode];
      const work = digWork(cells, b, g);
      if (work === DIG_NEVER) {
        ws.dir[i] = OPPOSITE[d];
        stopMove(ws, i);
        return;
      }
      if (work !== 0) {
        startDig(ws, i, d, g, work, advance);
        return;
      }
    }
    if (standable(cells, b, z)) f = z;              // level
    else if (standable(cells, b, z - 1)) f = z - 1; // one down
    else if (standable(cells, b, z + 1)) f = z + 1; // one up
    // A drop: feet and head fit at its own level, yet no standing place one level down either
    // (that would have been taken above), so it walks in and falls.
    else if (!solidAt(cells, b, z) && !solidAt(cells, b, z + 1)) f = z;
    // A drop under an overhang: the place one level down has room for feet and head but no
    // floor (for example where a ramp dug down broke into a cavern). It steps down into it and
    // falls.
    else if (z >= 2 && !solidAt(cells, b, z - 1) && !solidAt(cells, b, z)) f = z - 1;
  }
  if (f < 0) {
    // A wall, a cliff, too little headroom, bedrock in a digger's way or the map edge: turn
    // around, try again next tick.
    ws.dir[i] = OPPOSITE[d];
    stopMove(ws, i);
    return;
  }
  ws.tx[i] = nx; ws.ty[i] = ny; ws.tz[i] = f;
  ws.moveTicks[i] = STEP_TICKS[d];
  ws.moveDone[i] = advance ? 1 : 0;
}

/** A falling worker has come to rest: it drowns, dies of the height, or walks on. */
function land(world, ws, i) {
  const fallen = ws.fallen[i];
  ws.fallen[i] = 0;
  ws.state[i] = W_WALK;
  stopMove(ws, i);
  markKnownByWorker(world, i);
  const b = (ws.y[i] * world.width + ws.x[i]) * LEVELS;
  // A fall into deep water does not kill by height: the worker drowns instead.
  if (deepWater(world.cells, b, ws.z[i])) { startDrown(ws, i); return; }
  if (fallen > SAFE_FALL) { killWorker(world, i); return; }
  decide(world, ws, i, false);
}

// ---------------------------------------------------------------------------------------------
// One tick of one worker, per state
// ---------------------------------------------------------------------------------------------

function stepWalker(world, ws, i) {
  if (!unstick(world, ws, i)) return;
  if (!mayWalk(world, ws, i)) return;
  const total = ws.moveTicks[i];
  if (total === 0) { decide(world, ws, i, true); return; }
  if (++ws.moveDone[i] < total) return;
  // The step is complete: the worker now belongs to the new tile, looks at it at once and
  // decides its next step in the same tick, so it walks on without a pause.
  ws.x[i] = ws.tx[i]; ws.y[i] = ws.ty[i]; ws.z[i] = ws.tz[i];
  stopMove(ws, i);
  markKnownByWorker(world, i);
  if (!unstick(world, ws, i)) return;
  if (!mayWalk(world, ws, i)) return;
  decide(world, ws, i, false);
}

function stepDigger(world, ws, i) {
  // Everything that stops a walker stops a digger: pushed up or crushed, the floor gone (it
  // falls), deep water (it drowns). Falling and drowning forget the dig.
  if (!unstick(world, ws, i)) return;
  if (!mayWalk(world, ws, i)) return;
  if (ws.state[i] !== W_DIG || ws.dir[i] !== ws.digDir[i]) {
    // Pushed up, or turned around while digging: the dig is abandoned, and it decides again as
    // a walker standing still would.
    abandonDig(ws, i);
    decide(world, ws, i, true);
    return;
  }
  if (--ws.timer[i] > 0) return;
  finishDig(world, ws, i);
}

/**
 * The dig is done: the solid cells of the place go (dug earth disappears), and the worker goes
 * on by the walking rules from its own tile, which take it into the space it made.
 */
function finishDig(world, ws, i) {
  const d = ws.digDir[i], g = ws.digZ[i];
  const nx = ws.x[i] + DX[d], ny = ws.y[i] + DY[d];
  const cells = world.cells;
  const b = (ny * world.width + nx) * LEVELS;
  // Whatever is solid there now goes, even if it changed during the dig (a body fell in, say);
  // only what can never be dug stays.
  for (let z = g; z <= g + 1 && z < LEVELS; z++) {
    const m = cells[b + z];
    if (SOLID[m] === 1 && DIG_TICKS[m] !== DIG_NEVER) setCell(world, nx, ny, z, AIR);
  }
  abandonDig(ws, i);
  // Workers already stepped this tick that stood on a cell that just went start falling now,
  // so no worker is left walking on air at the end of a tick. Later slots see it themselves.
  for (let j = 0; j < i; j++) {
    const s = ws.state[j];
    if (s === W_NONE || s === W_FALL || ws.x[j] !== nx || ws.y[j] !== ny) continue;
    if (SOLID[cells[b + ws.z[j] - 1]] === 0) startFall(ws, j);
  }
  markKnownByWorker(world, i);
  decide(world, ws, i, false);
}

function stepFaller(world, ws, i) {
  if (!unstick(world, ws, i)) return;
  const cells = world.cells;
  const b = (ws.y[i] * world.width + ws.x[i]) * LEVELS;
  // Something solid appeared under it (or it was pushed up onto something): it has landed.
  if (SOLID[cells[b + ws.z[i] - 1]] === 1) { land(world, ws, i); return; }
  if (ws.moveTicks[i] === 0) startFallLevel(ws, i);
  if (++ws.moveDone[i] < ws.moveTicks[i]) return;
  const z = ws.z[i] - 1;
  ws.z[i] = z;
  if (ws.fallen[i] < 255) ws.fallen[i]++;
  // The bedrock floor at level 0 is always solid, so every fall ends.
  if (SOLID[cells[b + z - 1]] === 1) land(world, ws, i);
  else startFallLevel(ws, i);
}

function stepDrowner(world, ws, i) {
  if (!unstick(world, ws, i)) return;
  const cells = world.cells;
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const b = (y * world.width + x) * LEVELS;
  if (SOLID[cells[b + z - 1]] === 0) { startFall(ws, i); return; }
  // The water went (blasted away) or a body pushed it up into the shallows: it walks on.
  if (!deepWater(cells, b, z)) { ws.state[i] = W_WALK; return; }
  if (--ws.timer[i] > 0) return;
  // Gone. The body goes into the lowest water cell of the column under the worker (with a solid
  // floor under its feet, that is the feet cell).
  let bz = z;
  while (bz > 1 && LIQUID[cells[b + bz - 1]] === 1) bz--;
  killWorker(world, i);
  setCell(world, x, y, bz, BODY);
  // Workers already stepped this tick may now stand in the new body: push them up now, so no
  // worker is ever left inside a solid cell at the end of a tick.
  for (let j = 0; j < ws.count; j++) {
    if (ws.state[j] === W_NONE || ws.x[j] !== x || ws.y[j] !== y) continue;
    const zj = ws.z[j];
    if (zj === bz || zj + 1 === bz) unstick(world, ws, j);
  }
}

// ---------------------------------------------------------------------------------------------
// Whole-state checksum
// ---------------------------------------------------------------------------------------------

/** The checksum share of worker slot i: every field that must be equal on every device. */
function mixWorker(ws, i) {
  let h = hash32((i + 0x3a1c0de) | 0);
  h = hash32(h ^ (ws.state[i] | (ws.owner[i] << 8) | (ws.dir[i] << 16) | (ws.z[i] << 24)));
  h = hash32(h ^ (ws.x[i] | (ws.y[i] << 16)));
  h = hash32(h ^ (ws.tx[i] | (ws.ty[i] << 16)));
  h = hash32(h ^ (ws.tz[i] | (ws.moveTicks[i] << 8) | (ws.moveDone[i] << 16) | (ws.fallen[i] << 24)));
  h = hash32(h ^ (ws.timer[i] | (ws.digTotal[i] << 16)));
  return hash32(h ^ (ws.dig[i] | (ws.digDir[i] << 8) | (ws.digZ[i] << 16)));
}

/**
 * One unsigned 32-bit number over everything that must be equal on every device: the cells and
 * objects (world.checksum covers both), what each player knows (world.knownSum), the tiles'
 * flags, the tick, and every live worker, including the order free slots will be reused in.
 * Computed on demand, not kept running (except the parts named, which are).
 */
export function stateChecksum(world) {
  let h = hash32((world.checksum ^ 0x57a7e5) | 0);
  h = hash32((h + world.tick) | 0);
  h = hash32(h ^ world.knownSum);

  const flags = world.flags;
  let flagSum = 0;
  for (let t = 0, n = flags.length; t < n; t++) {
    if (flags[t] !== 0) flagSum = (flagSum + hash32((Math.imul(t, 256) + flags[t]) | 0)) >>> 0;
  }
  h = hash32(h ^ flagSum);

  const ws = world.workers;
  let workerSum = 0;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] !== W_NONE) workerSum = (workerSum + mixWorker(ws, i)) >>> 0;
  }
  h = hash32(h ^ workerSum);
  h = hash32((h + ws.alive + Math.imul(ws.used, 65536)) | 0);
  for (let k = 0; k < ws.freeCount; k++) h = hash32((h + ws.free[k]) | 0);
  return h;
}
