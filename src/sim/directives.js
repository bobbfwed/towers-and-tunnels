// The workers' brains, such as they are (PLAN 4.2 to 4.4). A worker with a scroll follows it step
// by step, blindly. The brain never moves a worker itself: whenever the body (step.js) is about
// to decide the next move, that is whenever the worker stands on a tile, it calls think(), which
// looks at the current step and sets the fields the body obeys: the facing (dir), moving,
// followPath, homing, the digging mode, and a standing action with its timer. When the body
// could not take the step it wanted (a wall, a cliff, the map's edge), it raises `blocked`
// instead of turning around, and the next think() deals with it.
//
// Every directive is one row in directive-table.js and two functions here, found by the row's
// key: begin (once, when the step starts: turn to a direction, set a digging mode) and run
// (whenever the worker stands on a tile while in the step), which answers with one of:
//   R_WALK   walk on in the facing direction (following roads if followPath is set)
//   R_STAND  stand still (it started a standing action, or waits)
//   R_END    the step is done: go on to the next
//   R_GOTO   the step pointer was moved (Repeat): go on from there
//   R_CANNOT trouble: the step cannot be done (wrong load, empty stock, no room for a pile)
// A time limit on a step ends it whatever it was doing; it is checked here, not by each run.
//
// Stuck. Trouble is the body reporting `blocked`, or a step answering R_CANNOT. In the main list,
// a scroll with a "when stuck" list runs that list, then goes back to the step and tries it
// again. Otherwise the worker paces, back and forth in a straight line between barriers, for
// ever (the owner's rule, no fixed distance): blocked, it turns around and carries on with the
// same step the other way (a Collect keeps looking for its resource, a Drop or Take for the
// store), turning again at the next barrier; a step that cannot be done makes it walk on the way
// it faces. Either way it looks at its step afresh on every tile, and takes the work up as soon
// as it can (starting a standing action, or the step ending, ends the pacing). While pacing it
// neither follows roads nor digs. Every trouble sets the stuck timer to STUCK_SHOW; finishing a
// step of the main or "when complete" list clears it.
//
// Nothing to do. "An empty scroll is the same as Go home": a worker whose list has finished, or
// that has no scroll (SCROLL_NONE), goes home as Go home does (homeward), then waits at its gate
// (idle) until it is given something. A Move without a limit that is the last step to run never
// ends, so that worker walks for ever instead.
//
// Whole numbers only, and nothing is created: this runs inside every tick (except when a pile
// is put on the ground and the object arrays happen to be full, which grows them).

import {
  LEVELS, LOAD_MAX, GATHER_TICKS, HANDOVER_TICKS, STORE_REACH, STUCK_SHOW, MAX_STEPS,
  LIST_MAIN, LIST_STUCK, LIST_DONE, LIMIT_TICKS, LIMIT_TILES, DIG_NONE,
  DIR_N, DIR_NE, DIR_E, DIR_SE, DIR_S, DIR_SW, DIR_W, DIR_NW, DIR_OPPOSITE,
  OBJECT_TYPES, OBJ_PILE, RESOURCES, MATERIALS, AIR,
} from './constants.js';
import { DIRECTIVES, DROP_HERE } from './directive-table.js';
import { stepBase, holdScroll, releaseScroll } from './scrolls.js';
import { setCell, setObjectAmount, setObjectType, removeObject, addObject } from './world.js';
import {
  ACT_NONE, ACT_GATHER, ACT_GATHER_CELL, ACT_TAKE, ACT_DROP, ACT_TAKE_PILE, ACT_DROP_HERE,
  HOME_STEP, HOME_ORDER, NO_STEP, REPEAT_SLOTS, SCROLL_NONE, SCROLL_RAW, abandonWorkerDig,
  dropUnsupported,
} from './workers.js';

const R_WALK = 0, R_STAND = 1, R_END = 2, R_GOTO = 3, R_CANNOT = 4;

const RES_COUNT = RESOURCES.length;
const NO_RES = 255;
const PILE_MAX = 65535; // object amounts are 16-bit
// Lookup tables built once from the data tables: which resource a natural object type or a
// material gives (NO_RES for none), and what an object becomes when used up.
const OBJ_RES = new Uint8Array(256).fill(NO_RES);
const CELL_RES = new Uint8Array(256).fill(NO_RES);
const OBJ_USED_UP = new Uint8Array(256);
for (let r = 0; r < RES_COUNT; r++) {
  for (const t of RESOURCES[r].objects) OBJ_RES[t] = r;
  for (const m of RESOURCES[r].cells) CELL_RES[m] = r;
}
for (let t = 0; t < OBJECT_TYPES.length; t++) OBJ_USED_UP[t] = OBJECT_TYPES[t].usedUp;
const MATERIAL_COUNT = MATERIALS.length;

const OPPOSITE = Uint8Array.from(DIR_OPPOSITE);
// Compass direction by the signs of (dx, dy): index (sy + 1) * 3 + (sx + 1).
const COMPASS = Uint8Array.of(DIR_NW, DIR_N, DIR_NE, DIR_W, 0, DIR_E, DIR_SW, DIR_S, DIR_SE);
// Tiles where an object is in reach: its own, then the 8 around it from north clockwise.
const REACH_DX = Int8Array.of(0, 0, 1, 1, 1, 0, -1, -1, -1);
const REACH_DY = Int8Array.of(0, -1, -1, 0, 1, 1, 1, 0, -1);
// The four sides of a cell, for cells in reach: north, east, south, west.
const SIDE_DX = Int8Array.of(0, 1, 0, -1);
const SIDE_DY = Int8Array.of(-1, 0, 1, 0);

// ---------------------------------------------------------------------------------------------
// Things a worker can sense
// ---------------------------------------------------------------------------------------------

/** Player p's castle, or null. */
export function castleOf(world, p) {
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) if (castles[k].owner === p) return castles[k];
  return null;
}

/**
 * The compass direction from (fx, fy) that brings a walker closest to (tx, ty): diagonal while
 * both distances are not zero, then straight. `fallback` when the two are the same tile.
 */
export function compassDir(fx, fy, tx, ty, fallback) {
  const sx = tx > fx ? 1 : tx < fx ? -1 : 0;
  const sy = ty > fy ? 1 : ty < fy ? -1 : 0;
  if (sx === 0 && sy === 0) return fallback;
  return COMPASS[(sy + 1) * 3 + sx + 1];
}

/**
 * Is worker i at the place (x, y)? Within STORE_REACH tiles in both directions, feet at most
 * STORE_REACH levels above or below that tile's ground.
 */
function nearPlace(world, ws, i, x, y) {
  const dx = ws.x[i] - x, dy = ws.y[i] - y;
  if (dx > STORE_REACH || dx < -STORE_REACH || dy > STORE_REACH || dy < -STORE_REACH) return false;
  const dz = ws.z[i] - (world.top[y * world.width + x] + 1);
  return dz <= STORE_REACH && dz >= -STORE_REACH;
}

/** Is worker i at one of its owner's stores (world.stores)? */
export function atStore(world, i) {
  const ws = world.workers;
  const p = ws.owner[i];
  const stores = world.stores;
  for (let k = 0; k < stores.length; k++) {
    const s = stores[k];
    if (s.owner === p && nearPlace(world, ws, i, s.x, s.y)) return true;
  }
  return false;
}

/** Is worker i home, at its own castle gate? */
export function atHome(world, i) {
  const ws = world.workers;
  const c = castleOf(world, ws.owner[i]);
  return c !== null && nearPlace(world, ws, i, c.gateX, c.gateY);
}

/**
 * Slot of an object in reach of worker i that gives resource `res`, or -1: on its own tile or
 * one of the 8 around it, with something left, standing on ground at most one level above or
 * below the worker's feet. With `pile` set, only piles of that resource count; otherwise only
 * natural sources. The first found in a fixed order (own tile, then north clockwise).
 */
function objectInReach(world, ws, i, res, pile) {
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const width = world.width, height = world.height;
  const objects = world.objects;
  for (let n = 0; n < 9; n++) {
    const tx = x + REACH_DX[n], ty = y + REACH_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    const t = ty * width + tx;
    const slot = world.objectAtTile[t];
    if (slot < 0 || objects.amount[slot] === 0) continue;
    const type = objects.type[slot];
    if (pile ? type !== OBJ_PILE || objects.variant[slot] !== res : OBJ_RES[type] !== res) continue;
    const dz = world.top[t] + 1 - z;
    if (dz <= 1 && dz >= -1) return slot;
  }
  return -1;
}

/**
 * Index of a cell in reach of worker i that gives resource `res` (or, with `material` > 0, is
 * of that material), or -1: beside its feet or its head on the four sides, or directly above its
 * head. Never the cell it stands on.
 */
function cellInReach(world, ws, i, res, material) {
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const width = world.width, height = world.height;
  const cells = world.cells;
  for (let n = 0; n < 4; n++) {
    const tx = x + SIDE_DX[n], ty = y + SIDE_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    const b = (ty * width + tx) * LEVELS;
    for (let k = 0; k < 2; k++) {
      if (z + k >= LEVELS) break;
      const m = cells[b + z + k];
      if (material > 0 ? m === material : CELL_RES[m] === res) return b + z + k;
    }
  }
  if (z + 2 < LEVELS) {
    const index = (y * width + x) * LEVELS + z + 2;
    const m = cells[index];
    if (material > 0 ? m === material : CELL_RES[m] === res) return index;
  }
  return -1;
}

/**
 * The tile (as y * width + x) where worker i can put down `amount` units of `res` as a pile, or
 * -1: its own tile if that holds nothing or a pile of the same resource with room; if it holds
 * anything else, the first of the 8 tiles around it (north clockwise) that holds nothing. Either
 * way the tile's ground must be at most one level above or below the worker's feet (so nothing
 * dropped in a tunnel turns up on the surface above it).
 */
function pilePlace(world, ws, i, res, amount) {
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const width = world.width, height = world.height;
  const objects = world.objects;
  for (let n = 0; n < 9; n++) {
    const tx = x + REACH_DX[n], ty = y + REACH_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    const t = ty * width + tx;
    const dz = world.top[t] + 1 - z;
    if (dz > 1 || dz < -1) continue;
    const slot = world.objectAtTile[t];
    if (slot < 0) return t;
    if (n === 0 && objects.type[slot] === OBJ_PILE && objects.variant[slot] === res &&
      objects.amount[slot] + amount <= PILE_MAX) return t;
  }
  return -1;
}

// ---------------------------------------------------------------------------------------------
// Moving through a scroll
// ---------------------------------------------------------------------------------------------

/** Clears everything that belongs to the step being left. */
function leaveStep(ws, i) {
  ws.stepBegun[i] = 0; ws.stepTicks[i] = 0; ws.stepTiles[i] = 0;
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  ws.pacing[i] = 0; ws.blocked[i] = 0;
  ws.dig[i] = DIG_NONE;
  if (ws.homing[i] === HOME_STEP) ws.homing[i] = 0;
}

/** Puts worker i on step k of a list; the step begins the next time it thinks. */
function enterStep(ws, i, list, k) {
  leaveStep(ws, i);
  ws.list[i] = list;
  ws.step[i] = k;
}

/** Starts a list from its first step, with its Repeat counters cleared (it runs afresh). */
function enterList(ws, i, list) {
  const row = i * REPEAT_SLOTS + list * MAX_STEPS;
  ws.repeat.fill(0, row, row + MAX_STEPS);
  enterStep(ws, i, list, 0);
}

/** The current step is done: on to the next. */
function finishStep(ws, i) {
  const list = ws.list[i];
  enterStep(ws, i, list, ws.step[i] + 1);
  if (list !== LIST_STUCK) ws.stuckTimer[i] = 0;
}

function startAction(ws, i, action, ticks, target) {
  ws.action[i] = action;
  ws.actTimer[i] = ticks > 0 ? ticks : 1;
  ws.actTarget[i] = target;
}

/** Has the current step's time limit run out? */
function timeUp(sc, ws, i) {
  const list = ws.list[i], k = ws.step[i];
  if (k >= sc.len[list]) return false;
  const base = stepBase(list, k);
  return sc.steps[base + 4] === LIMIT_TICKS && ws.stepTicks[i] >= sc.steps[base + 5];
}

/** Is worker i busy with a step of its scroll (not halted, homeward, idle or sent home)? */
function onStep(ws, i) {
  return ws.scroll[i] >= 0 && ws.halted[i] === 0 && ws.homing[i] !== HOME_ORDER &&
    ws.idle[i] === 0 && ws.homeward[i] === 0;
}

/** For the body: should worker i stop the dig it is busy with because its step's time is up? */
export function stepTimeUp(world, i) {
  const ws = world.workers;
  if (!onStep(ws, i) || ws.stepBegun[i] === 0) return false;
  return timeUp(world.scrolls[ws.scroll[i]], ws, i);
}

/** Is the current step the last one that will ever run (nothing follows it)? */
function lastToRun(ws, i, sc) {
  const list = ws.list[i];
  if (ws.step[i] + 1 < sc.len[list]) return false;
  if (list === LIST_DONE) return true;
  return list === LIST_MAIN && sc.len[LIST_DONE] === 0; // after "when stuck" comes the main list
}

/** Turns around where it stands (pacing, or the quick order). */
function turnAround(ws, i) {
  ws.dir[i] = OPPOSITE[ws.dir[i]];
  ws.lastStep[i] = NO_STEP; // the road it came along is now ahead of it
}

// ---------------------------------------------------------------------------------------------
// The directives: begin and run, one pair per row of the table
// ---------------------------------------------------------------------------------------------

function noBegin() {}

// A step that sets a new facing starts road following afresh: otherwise a worker told to go
// back the way it came would leave out the road tile straight ahead, as the one it came from.
function beginMove(world, ws, i, steps, base) {
  ws.dir[i] = steps[base + 1];
  ws.followPath[i] = steps[base + 2];
  ws.lastStep[i] = NO_STEP;
}

function runMove(world, ws, i, steps, base, sc) {
  const kind = steps[base + 4];
  if (kind === LIMIT_TILES) return ws.stepTiles[i] >= steps[base + 5] ? R_END : R_WALK;
  if (kind === LIMIT_TICKS) return R_WALK;
  // No limit: the step only sets the way to face, so the next step walks that way. The last
  // step of all walks that way for ever.
  return lastToRun(ws, i, sc) ? R_WALK : R_END;
}

function beginHome(world, ws, i) {
  ws.homing[i] = HOME_STEP;
}

/**
 * Go home, for the step, the quick order and a worker with nothing to do: done at its gate;
 * otherwise face the gate (afresh on every tile, except while pacing away from a barrier) and
 * walk on. It finds no way round anything.
 */
function goHome(world, ws, i) {
  const c = castleOf(world, ws.owner[i]);
  if (c === null) return R_CANNOT;
  if (nearPlace(world, ws, i, c.gateX, c.gateY)) return R_END;
  if (ws.pacing[i] !== 1) ws.dir[i] = compassDir(ws.x[i], ws.y[i], c.gateX, c.gateY, ws.dir[i]);
  return R_WALK;
}

function runHome(world, ws, i) {
  return goHome(world, ws, i);
}

function runWait() {
  return R_STAND; // its required time limit ends it
}

function runCollect(world, ws, i, steps, base) {
  const res = steps[base + 1];
  const amount = ws.loadAmount[i];
  if (amount > 0 && ws.loadRes[i] !== res) return R_CANNOT;
  if (amount >= LOAD_MAX) return R_END;
  // Piles first (quick to take from), then natural objects, then cells.
  let t = objectInReach(world, ws, i, res, true);
  if (t >= 0) { startAction(ws, i, ACT_TAKE_PILE, HANDOVER_TICKS, t); return R_STAND; }
  t = objectInReach(world, ws, i, res, false);
  if (t >= 0) { startAction(ws, i, ACT_GATHER, GATHER_TICKS, t); return R_STAND; }
  t = cellInReach(world, ws, i, res, 0);
  if (t >= 0) {
    startAction(ws, i, ACT_GATHER_CELL, GATHER_TICKS * (LOAD_MAX - amount), t);
    return R_STAND;
  }
  return R_WALK;
}

function beginDig(world, ws, i, steps, base) {
  ws.dir[i] = steps[base + 1];
  ws.dig[i] = steps[base + 2];
  ws.lastStep[i] = NO_STEP;
}

function runDig(world, ws, i, steps, base) {
  if (steps[base + 4] === LIMIT_TILES && ws.stepTiles[i] >= steps[base + 5]) return R_END;
  const until = steps[base + 3];
  if (until > 0 && until < MATERIAL_COUNT && cellInReach(world, ws, i, NO_RES, until) >= 0) return R_END;
  return R_WALK;
}

function runTake(world, ws, i, steps, base) {
  const res = steps[base + 1];
  const amount = ws.loadAmount[i];
  if (amount > 0 && ws.loadRes[i] !== res) return R_CANNOT;
  if (amount >= LOAD_MAX) return R_END;
  if (!atStore(world, i)) return R_WALK;
  if (world.stock[ws.owner[i] * RES_COUNT + res] <= 0) return R_CANNOT;
  startAction(ws, i, ACT_TAKE, HANDOVER_TICKS, -1);
  return R_STAND;
}

function runDrop(world, ws, i, steps, base) {
  const amount = ws.loadAmount[i];
  if (amount === 0) return R_END;
  if (steps[base + 1] === DROP_HERE) {
    if (pilePlace(world, ws, i, ws.loadRes[i], amount) < 0) return R_CANNOT;
    startAction(ws, i, ACT_DROP_HERE, HANDOVER_TICKS, -1);
    return R_STAND;
  }
  if (!atStore(world, i)) return R_WALK;
  startAction(ws, i, ACT_DROP, HANDOVER_TICKS, -1);
  return R_STAND;
}

function runRepeat(world, ws, i, steps, base) {
  const list = ws.list[i], k = ws.step[i];
  const first = steps[base + 1], times = steps[base + 2];
  const row = i * REPEAT_SLOTS + list * MAX_STEPS;
  if (times === 0 || ws.repeat[row + k] < times) {
    if (times !== 0) ws.repeat[row + k]++;
    // Any Repeat inside the range starts counting afresh on this pass.
    ws.repeat.fill(0, row + first, row + k);
    enterStep(ws, i, list, first);
    return R_GOTO;
  }
  ws.repeat[row + k] = 0;
  return R_END;
}

const FUNCTIONS = {
  move: [beginMove, runMove],
  home: [beginHome, runHome],
  wait: [noBegin, runWait],
  collect: [noBegin, runCollect],
  dig: [beginDig, runDig],
  take: [noBegin, runTake],
  drop: [noBegin, runDrop],
  repeat: [noBegin, runRepeat],
};
const BEGIN = DIRECTIVES.map((row) => FUNCTIONS[row.key][0]);
const RUN = DIRECTIVES.map((row) => FUNCTIONS[row.key][1]);

/**
 * A standing action has run its time: does what it was for. Returns true if that ends the step
 * (a handover at a store, a load put down); gathering does not (the step looks again: full,
 * more in reach, or walk on). Whatever it worked on may have changed meanwhile (a tree used up
 * by another worker, a blast), so everything is checked again.
 */
function finishAction(world, ws, i, sc) {
  const action = ws.action[i], target = ws.actTarget[i];
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  if (sc === null) return false;
  const res = sc.steps[stepBase(ws.list[i], ws.step[i]) + 1];
  const amount = ws.loadAmount[i];
  const room = amount === 0 || ws.loadRes[i] === res ? LOAD_MAX - amount : 0;
  const objects = world.objects;
  if (action === ACT_GATHER) {
    if (room <= 0 || target >= objects.count || OBJ_RES[objects.type[target]] !== res ||
      objects.amount[target] === 0) return false;
    ws.loadRes[i] = res;
    ws.loadAmount[i] = amount + 1;
    const left = objects.amount[target] - 1;
    if (left > 0) setObjectAmount(world, target, left);
    else if (OBJ_USED_UP[objects.type[target]] !== 0) {
      setObjectAmount(world, target, 0);
      setObjectType(world, target, OBJ_USED_UP[objects.type[target]]);
    } else removeObject(world, target);
    return false;
  }
  if (action === ACT_TAKE_PILE) {
    if (room <= 0 || target >= objects.count || objects.type[target] !== OBJ_PILE ||
      objects.variant[target] !== res || objects.amount[target] === 0) return false;
    const n = room < objects.amount[target] ? room : objects.amount[target];
    ws.loadRes[i] = res;
    ws.loadAmount[i] = amount + n;
    if (objects.amount[target] > n) setObjectAmount(world, target, objects.amount[target] - n);
    else removeObject(world, target);
    return false;
  }
  if (action === ACT_GATHER_CELL) {
    if (room <= 0 || CELL_RES[world.cells[target]] !== res) return false;
    const column = (target / LEVELS) | 0;
    const z = target - column * LEVELS;
    const y = (column / world.width) | 0;
    const x = column - y * world.width;
    setCell(world, x, y, z, AIR);
    dropUnsupported(world, x, y, i);
    ws.loadRes[i] = res;
    ws.loadAmount[i] = LOAD_MAX;
    return false;
  }
  if (action === ACT_TAKE) {
    const s = ws.owner[i] * RES_COUNT + res;
    const n = room < world.stock[s] ? room : world.stock[s];
    if (n <= 0) return false;
    world.stock[s] -= n;
    ws.loadRes[i] = res;
    ws.loadAmount[i] = amount + n;
    return true;
  }
  if (action === ACT_DROP) {
    if (amount > 0) world.stock[ws.owner[i] * RES_COUNT + ws.loadRes[i]] += amount;
    ws.loadAmount[i] = 0;
    ws.loadRes[i] = 0;
    return true;
  }
  if (action === ACT_DROP_HERE) {
    if (amount === 0) return true;
    const t = pilePlace(world, ws, i, ws.loadRes[i], amount);
    if (t < 0) return false; // no room any more: the step looks again (and cannot be done)
    const slot = world.objectAtTile[t];
    if (slot >= 0) setObjectAmount(world, slot, world.objects.amount[slot] + amount);
    else addObject(world, OBJ_PILE, t % world.width, (t / world.width) | 0, amount, ws.loadRes[i]);
    ws.loadAmount[i] = 0;
    ws.loadRes[i] = 0;
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Thinking
// ---------------------------------------------------------------------------------------------

/**
 * The answer of Go home for a worker on the quick order "home" (halted on arrival) or with
 * nothing to do (idle on arrival).
 */
function homeResult(world, ws, i, r) {
  if (r === R_WALK) {
    if (ws.homing[i] !== HOME_ORDER) ws.homing[i] = HOME_STEP; // roads, no digging
    ws.moving[i] = 1;
    return;
  }
  if (r === R_END) {
    ws.pacing[i] = 0;
    if (ws.homing[i] === HOME_ORDER) ws.halted[i] = 1;
    else { ws.homeward[i] = 0; ws.idle[i] = 1; }
    ws.homing[i] = 0;
    return;
  }
  // No castle to go to: wander between barriers, like any worker in trouble.
  ws.stuckTimer[i] = STUCK_SHOW;
  if (ws.pacing[i] === 0) ws.pacing[i] = 2;
  ws.moving[i] = 1;
}

/**
 * Runs steps until one says walk or stand, at most MAX_STEPS step-ends in all (`ends` already
 * used); after that the worker stands until the next tick. sc null: going home.
 */
function evaluate(world, ws, i, sc, ends) {
  if (sc === null) { homeResult(world, ws, i, goHome(world, ws, i)); return; }
  for (;;) {
    if (ends >= MAX_STEPS) return;
    const list = ws.list[i], k = ws.step[i];
    if (k >= sc.len[list]) {
      // The end of a list: main goes on to "when complete" (once), "when stuck" back to the
      // step it came from; after that there is nothing left to do but go home.
      if (list === LIST_MAIN && sc.len[LIST_DONE] > 0) { enterList(ws, i, LIST_DONE); ends++; continue; }
      if (list === LIST_STUCK) { enterStep(ws, i, LIST_MAIN, ws.resumeStep[i]); ends++; continue; }
      ws.homeward[i] = 1;
      homeResult(world, ws, i, goHome(world, ws, i));
      return;
    }
    const steps = sc.steps, base = stepBase(list, k), d = steps[base];
    if (ws.stepBegun[i] === 0) { ws.stepBegun[i] = 1; BEGIN[d](world, ws, i, steps, base); }
    if (steps[base + 4] === LIMIT_TICKS && ws.stepTicks[i] >= steps[base + 5]) {
      finishStep(ws, i); ends++; continue;
    }
    const r = RUN[d](world, ws, i, steps, base, sc);
    if (r === R_WALK) { ws.moving[i] = 1; return; }
    if (r === R_STAND) { ws.pacing[i] = 0; return; }   // work taken up: no longer pacing
    if (r === R_END) { finishStep(ws, i); ends++; continue; }
    if (r === R_GOTO) { ends++; continue; }
    // R_CANNOT: trouble. "When stuck" if it applies; otherwise walk on the way it faces,
    // looking at the step again on every tile.
    ws.stuckTimer[i] = STUCK_SHOW;
    if (ws.pacing[i] === 0 && list === LIST_MAIN && sc.len[LIST_STUCK] > 0) {
      ws.resumeStep[i] = k;
      enterList(ws, i, LIST_STUCK);
      ends++;
      continue;
    }
    if (ws.pacing[i] === 0) ws.pacing[i] = 2;
    ws.moving[i] = 1;
    return;
  }
}

/**
 * The brain of worker i, called by the body whenever the worker stands on a tile and is about
 * to decide its next move (only for workers with a brain: any but SCROLL_RAW, and raw ones
 * halted or sent home). Sets dir, moving, followPath, homing, dig and the standing action;
 * never moves the worker.
 */
export function think(world, i) {
  const ws = world.workers;
  ws.moving[i] = 0;
  if (ws.halted[i] !== 0) { ws.blocked[i] = 0; return; }
  const order = ws.homing[i] === HOME_ORDER;
  if (!order) {
    if (ws.idle[i] !== 0) {
      // Waiting at home; one carried away (a fall, a push) walks back.
      if (atHome(world, i)) { ws.blocked[i] = 0; return; }
      ws.idle[i] = 0;
      ws.homeward[i] = 1;
    } else if (ws.scroll[i] < 0 && ws.homeward[i] === 0) {
      ws.homeward[i] = 1;
    }
  }
  const sc = order || ws.homeward[i] !== 0 ? null : world.scrolls[ws.scroll[i]];
  let ends = 0;
  if (sc !== null && ws.stepBegun[i] !== 0 && timeUp(sc, ws, i)) {
    finishStep(ws, i);           // a time limit ends the step, whatever it was doing
    ends = 1;
  } else if (ws.action[i] !== ACT_NONE) {
    if (--ws.actTimer[i] > 0) return;  // still busy, standing
    if (finishAction(world, ws, i, sc)) { finishStep(ws, i); ends = 1; }
  } else if (ws.blocked[i] !== 0) {
    ws.stuckTimer[i] = STUCK_SHOW;
    if (ws.pacing[i] !== 0) {
      turnAround(ws, i);
      ws.pacing[i] = 3 - ws.pacing[i];
    } else if (sc !== null && ws.list[i] === LIST_MAIN && sc.len[LIST_STUCK] > 0) {
      ws.resumeStep[i] = ws.step[i];
      enterList(ws, i, LIST_STUCK);
      ends = 1;
    } else {
      turnAround(ws, i);
      ws.pacing[i] = 1;
    }
  }
  ws.blocked[i] = 0;
  evaluate(world, ws, i, sc, ends);
}

// ---------------------------------------------------------------------------------------------
// For commands and spawning (not called during the stepping of workers)
// ---------------------------------------------------------------------------------------------

/**
 * Worker i starts the scroll in `slot` from its first step (SCROLL_NONE: no scroll; it goes
 * home and waits there). Halting and any order to go home are lifted; the load stays.
 */
export function assignScroll(world, i, slot) {
  const ws = world.workers;
  const old = ws.scroll[i];
  if (slot >= 0) holdScroll(world, slot);
  if (old >= 0) releaseScroll(world, old);
  abandonWorkerDig(world, i);
  ws.scroll[i] = slot >= 0 ? slot : SCROLL_NONE;
  enterStep(ws, i, LIST_MAIN, 0);
  ws.repeat.fill(0, i * REPEAT_SLOTS, (i + 1) * REPEAT_SLOTS);
  ws.resumeStep[i] = 0;
  ws.halted[i] = 0;
  ws.homing[i] = 0;
  ws.idle[i] = 0;
  ws.homeward[i] = slot >= 0 ? 0 : 1;
  ws.stuckTimer[i] = 0;
  ws.followPath[i] = 0;
  ws.moving[i] = 0;
}

/**
 * Worker i follows a scroll that was just edited: it stays on its step if that step number
 * still exists in its list, otherwise (also when it had finished) starts the main list again.
 * Step timers and Repeat counters are cleared, and the step begins afresh.
 */
export function refreshFollower(world, i) {
  const ws = world.workers;
  const sc = world.scrolls[ws.scroll[i]];
  const list = ws.list[i], k = ws.step[i];
  const finished = ws.idle[i] !== 0 || ws.homeward[i] !== 0;
  abandonWorkerDig(world, i);
  if (!finished && k < sc.len[list]) enterStep(ws, i, list, k);
  else enterStep(ws, i, LIST_MAIN, 0);
  ws.idle[i] = 0;
  ws.homeward[i] = 0;
  if (ws.homing[i] !== HOME_ORDER) ws.homing[i] = 0;
  ws.repeat.fill(0, i * REPEAT_SLOTS, (i + 1) * REPEAT_SLOTS);
  if (ws.resumeStep[i] >= sc.len[LIST_MAIN]) ws.resumeStep[i] = 0;
}

/** The quick orders, for commands.js. The worker must be alive. */
export function orderHalt(world, i) {
  const ws = world.workers;
  ws.halted[i] = 1;
  ws.blocked[i] = 0;
  abandonWorkerDig(world, i);
}

export function orderResume(world, i) {
  const ws = world.workers;
  ws.halted[i] = 0;
  if (ws.homing[i] === HOME_ORDER) { ws.homing[i] = 0; ws.pacing[i] = 0; }
  // A worker with no brain walks on as it always did.
  if (ws.scroll[i] === SCROLL_RAW) ws.moving[i] = 1;
}

export function orderTurn(world, i) {
  const ws = world.workers;
  turnAround(ws, i);
  if (ws.pacing[i] !== 0) ws.pacing[i] = 3 - ws.pacing[i];
}

export function orderHome(world, i) {
  const ws = world.workers;
  abandonWorkerDig(world, i);
  ws.homing[i] = HOME_ORDER;
  ws.halted[i] = 0;
  ws.blocked[i] = 0;
  ws.pacing[i] = 0;
  // A standing action is dropped; the step itself is kept and begins afresh afterwards.
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  ws.stepBegun[i] = 0;
}
