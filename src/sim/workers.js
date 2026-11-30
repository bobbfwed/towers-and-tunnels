// The workers in memory: parallel typed arrays, one slot per worker, so hundreds of them cost a
// few kilobytes and stepping them creates no garbage. Slots of dead workers are reused, and the
// arrays double in size only when more workers live at once than ever before.
//
// Meaning of the position: (x, y, z) is the cell the worker's FEET are in. It stands on the
// solid cell (x, y, z - 1) and its head is in (x, y, z + 1). A worker belongs to the tile it
// stands on until a step is complete.
//
// Every move (a step to the next tile, or a fall of one level) is stored the same way, so the
// drawing code can glide any of them: it starts at (x, y, z), ends at (tx, ty, tz), takes
// `moveTicks` ticks in all, and `moveDone` of them are done. A worker that is not moving has
// moveTicks = 0 and (tx, ty, tz) equal to (x, y, z).
//
// A digger (dig !== DIG_NONE) that stands in state W_DIG is cutting away the place it will step
// to: the tile next to it in direction digDir, feet at level digZ (head at digZ + 1). It needs
// digTotal ticks in all and `timer` of them are left; then the cells go and it walks on.
//
// The rules that move workers are in step.js. This file only stores them.

import { LEVELS, W_NONE, W_WALK, W_DIG, DIG_NONE, DIG_UP } from './constants.js';
import { markKnownByWorker, KNOWN_NOWHERE } from './known.js';

const WORKERS_START = 256; // first capacity; doubles when full

/** An empty worker store with room for `capacity` workers. */
export function createWorkers(capacity = WORKERS_START) {
  return {
    count: 0,      // highest slot in use + 1: scan 0..count-1 and skip state W_NONE
    alive: 0,      // how many workers live
    used: 0,       // slots ever handed out (new slots are taken from here when none is free)
    capacity,
    state: new Uint8Array(capacity),   // W_NONE, W_WALK, W_FALL, W_DROWN, W_DIG
    owner: new Uint8Array(capacity),   // player number
    dir: new Uint8Array(capacity),     // 0..7, see DIR_DX / DIR_DY: the way it walks and faces
    x: new Uint16Array(capacity),      // tile it belongs to
    y: new Uint16Array(capacity),
    z: new Uint8Array(capacity),       // level of its feet cell
    tx: new Uint16Array(capacity),     // where the current move ends
    ty: new Uint16Array(capacity),
    tz: new Uint8Array(capacity),
    moveTicks: new Uint8Array(capacity), // ticks the current move takes; 0 = not moving
    moveDone: new Uint8Array(capacity),  // ticks of it already done
    fallen: new Uint8Array(capacity),    // levels fallen so far in the current fall
    timer: new Uint16Array(capacity),    // ticks left: until a drowning worker is gone, or
                                         //   until a dig (W_DIG) is done
    dig: new Uint8Array(capacity),       // digging mode: DIG_NONE, DIG_DOWN, DIG_LEVEL, DIG_UP
    digDir: new Uint8Array(capacity),    // W_DIG only: the direction of the tile being dug
    digZ: new Uint8Array(capacity),      // W_DIG only: feet level of the place being dug
    digTotal: new Uint16Array(capacity), // W_DIG only: ticks the whole dig takes
    // Feet cell index the worker last marked knowledge from (known.js). A cache to skip repeat
    // work, not part of the state.
    knownAt: new Uint32Array(capacity).fill(KNOWN_NOWHERE),
    free: new Uint32Array(capacity),     // freed slots waiting to be reused, used as a stack
    freeCount: 0,
  };
}

// The per-worker arrays, by name, so growing and copying cannot forget one.
const FIELDS = ['state', 'owner', 'dir', 'x', 'y', 'z', 'tx', 'ty', 'tz', 'moveTicks',
  'moveDone', 'fallen', 'timer', 'dig', 'digDir', 'digZ', 'digTotal', 'knownAt', 'free'];

/** A full independent copy of a worker store (for cloneWorld). */
export function cloneWorkers(ws) {
  const copy = createWorkers(ws.capacity);
  copy.count = ws.count;
  copy.alive = ws.alive;
  copy.used = ws.used;
  copy.freeCount = ws.freeCount;
  for (const f of FIELDS) copy[f].set(ws[f]);
  return copy;
}

/** Doubles the worker arrays. Rare: only when more workers live than ever before. */
function growWorkers(world) {
  const old = world.workers;
  const grown = createWorkers(old.capacity * 2);
  grown.count = old.count;
  grown.alive = old.alive;
  grown.used = old.used;
  grown.freeCount = old.freeCount;
  for (const f of FIELDS) grown[f].set(old[f]);
  world.workers = grown;
  return grown;
}

/**
 * Puts a new worker on the ground of tile (x, y), facing `dir`: its feet go in the first cell
 * above world.top. It starts standing and decides its first step on its next tick. Returns its
 * slot, or -1 if the tile is outside the map.
 */
export function spawnWorker(world, owner, x, y, dir) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return -1;
  let ws = world.workers;
  let i;
  if (ws.freeCount > 0) {
    i = ws.free[--ws.freeCount];
  } else {
    if (ws.used === ws.capacity) ws = growWorkers(world);
    i = ws.used++;
  }
  let z = world.top[y * world.width + x] + 1;
  if (z > LEVELS - 1) z = LEVELS - 1; // a column solid to the very top: stand on the top cell
  ws.state[i] = W_WALK;
  ws.owner[i] = owner;
  ws.dir[i] = dir & 7;
  ws.x[i] = x; ws.y[i] = y; ws.z[i] = z;
  ws.tx[i] = x; ws.ty[i] = y; ws.tz[i] = z;
  ws.moveTicks[i] = 0;
  ws.moveDone[i] = 0;
  ws.fallen[i] = 0;
  ws.timer[i] = 0;
  ws.dig[i] = DIG_NONE;
  ws.digDir[i] = 0; ws.digZ[i] = 0; ws.digTotal[i] = 0;
  ws.knownAt[i] = KNOWN_NOWHERE;
  if (i >= ws.count) ws.count = i + 1;
  ws.alive++;
  // A new worker sees the ground around where it comes out.
  markKnownByWorker(world, i);
  return i;
}

/**
 * Sets the digging mode of worker i (DIG_NONE, DIG_DOWN, DIG_LEVEL or DIG_UP). A dig in
 * progress under another mode is abandoned: the worker stands and decides again on its next
 * tick. Returns false for a free slot or an unknown mode.
 */
export function setWorkerDig(world, i, mode) {
  const ws = world.workers;
  if (i < 0 || i >= ws.count || ws.state[i] === W_NONE) return false;
  if (!(mode >= DIG_NONE && mode <= DIG_UP) || (mode | 0) !== mode) return false;
  if (ws.dig[i] === mode) return true;
  ws.dig[i] = mode;
  if (ws.state[i] === W_DIG) {
    ws.state[i] = W_WALK;
    ws.timer[i] = 0;
    ws.digDir[i] = 0; ws.digZ[i] = 0; ws.digTotal[i] = 0;
  }
  return true;
}

/** Frees the slot of worker i. Returns true if it was alive. */
export function killWorker(world, i) {
  const ws = world.workers;
  if (i < 0 || i >= ws.count || ws.state[i] === W_NONE) return false;
  ws.state[i] = W_NONE;
  // Clear the rest, so a free slot holds nothing that could differ between devices.
  ws.owner[i] = 0; ws.dir[i] = 0;
  ws.x[i] = 0; ws.y[i] = 0; ws.z[i] = 0;
  ws.tx[i] = 0; ws.ty[i] = 0; ws.tz[i] = 0;
  ws.moveTicks[i] = 0; ws.moveDone[i] = 0; ws.fallen[i] = 0; ws.timer[i] = 0;
  ws.dig[i] = 0; ws.digDir[i] = 0; ws.digZ[i] = 0; ws.digTotal[i] = 0;
  ws.knownAt[i] = KNOWN_NOWHERE;
  ws.free[ws.freeCount++] = i;
  ws.alive--;
  if (i === ws.count - 1) {
    let c = i;
    while (c > 0 && ws.state[c - 1] === W_NONE) c--;
    ws.count = c;
  }
  return true;
}

/**
 * Where worker i is to be drawn, in tile units as fractions: out[0] east (x), out[1] south (y),
 * out[2] the height of the soles of its feet. The tile centre is at x + 0.5, y + 0.5. `alpha`
 * (0 to 1) is how far the page is between the current tick and the next: the current move is
 * moveDone ticks along, and alpha adds part of one more. Heights are cell heights; standing on a
 * sloped surface is the drawing code's business. Returns out. Creates nothing.
 * This is the one place in src/sim/ with fractions: it only reads the state, for drawing, and
 * nothing it returns may ever be fed back into the simulation.
 */
export function workerPosition(world, i, alpha, out) {
  const ws = world.workers;
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const total = ws.moveTicks[i];
  if (total === 0) {
    out[0] = x + 0.5; out[1] = y + 0.5; out[2] = z;
    return out;
  }
  let f = (ws.moveDone[i] + alpha) / total;
  if (f > 1) f = 1; else if (f < 0) f = 0;
  out[0] = x + 0.5 + (ws.tx[i] - x) * f;
  out[1] = y + 0.5 + (ws.ty[i] - y) * f;
  out[2] = z + (ws.tz[i] - z) * f;
  return out;
}
