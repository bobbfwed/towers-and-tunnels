// The workers' brains, such as they are (PLAN 4.2 to 4.4). A worker with a scroll follows it step
// by step, blindly. The brain never moves a worker itself: whenever the body (step.js) is about
// to decide the next move, that is whenever the worker stands on a tile, it calls think(), which
// looks at the current step and sets the fields the body obeys: the facing (dir), moving,
// followPath, homing, the digging mode, a step toward something it noticed (aimDir), and a
// standing action with its timer. When the body could not take the step it wanted (a wall, a
// cliff, the map's edge), it raises `blocked` instead of turning around, and the next think()
// deals with it.
//
// Every directive is one row in directive-table.js and two functions here, found by the row's
// key: begin (once, when the step starts: turn to a direction, set a digging mode) and run
// (whenever the worker stands on a tile while in the step), which answers with one of:
//   R_WALK   walk on (the way it faces, or toward something it noticed; see "the area")
//   R_STAND  stand still (it started a standing action, or waits)
//   R_END    the step is done: go on to the next
//   R_GOTO   the step pointer was moved (Repeat): go on from there
//   R_CANNOT trouble: the step cannot be done (empty stock, no room, nothing the building needs)
// A time limit on a step ends it whatever it was doing; it is checked here, not by each run.
//
// The area (the owner's rule: "an area around each character counts towards finding the thing
// that was instructed"). A step that looks for something (Collect, Drop at a store, Take, Build,
// Smelt iron, Make tool; Reinforce castle and Rebuild damage, which look for pieces and ruins)
// with nothing in reach looks over the square of SENSE_RADIUS tiles around
// the worker for the nearest right thing (nearer rings first, each ring from north clockwise)
// and takes its next step straight toward it, without following roads. The facing does not
// change: with the work done or the thing gone, it walks on the way it faced. It finds no way
// round anything.
//
// Jobs and rounds (the owner's vision of 2026-12-04, PLAN section 2). A scroll is a job done in
// rounds. A round starts at home (within STORE_REACH of the castle's home tile, outside its
// door), facing out of the castle; the main list runs from its first step, then "when complete"
// if the scroll has one; then the worker walks home, arrives, and the next round starts. For
// ever, for every scroll. Every worker with a brain remembers the steps it took since it last
// stood at home (its trail, workers.js); walking home means retracing them, last first, each as
// the opposite compass step (the body's normal rules; no roads, no digging). When the trail is
// used up short of home (steps were forgotten, or it started far from home) it walks the rest by
// compass toward the home tile, following roads, as Go home always did. Arriving home it puts
// what it carries into the stock (HANDOVER_TICKS, only if it carries something), forgets its
// trail, and goes on by the reason it walked home (workers.homeWhy): the next round (and, if
// its job is managed, perhaps another job: demand, below), halted (the quick order), the list
// goes on (the Go home directive), a wait of ROUND_RETRY_TICKS and the round again (it gave up),
// the first round (it was given a scroll away from home), a job or a wait (it had no scroll).
// A player with no castle has no home: its workers count as home wherever they are and unload
// nothing (hand-built test worlds).
//
// Trouble is the body reporting `blocked`, or a step answering R_CANNOT. In the main or "when
// complete" list, a scroll with a "when stuck" list runs that list, then goes back to the step and
// tries it again. Otherwise the worker gives its round up and walks home (HOME_GAVE_UP). Only
// trouble on the way home (its way back is closed, it fell where it cannot climb out) makes it
// pace, back and forth in a straight line between barriers (the owner's rule): blocked, it turns
// around and walks on (pacing 1, away from the trouble, not looking for home), and at the next
// barrier turns again (pacing 2) and tries its way home afresh. While pacing it neither follows
// roads nor digs. Every trouble sets the stuck timer to STUCK_SHOW; finishing a step of the main
// or "when complete" list clears it.
//
// Demand. A named scroll has a wanted number (scroll.want, -1: not managed). A worker on a
// managed job that arrives home at the end of a round (or after giving up) changes to the managed
// job with the smallest share followers / want (want > 0; ties to the lower id) when that does not
// overshoot: (f_J + 1) * want_S <= (f_S - 1) * want_J, or at once when its own job's want is 0.
// A worker with no scroll at home takes the managed job with the smallest share (if any has a
// want above 0), else the gate's scroll, else waits there (idle), looking again on every tick.
//
// A Move without a limit that is the last step to run never ends, so that worker walks for ever
// instead of ending its round (as an endless Repeat never ends it).
//
// Fighting (milestone 5a). Make weapon is like Make tool. Fight and Guard here choose an enemy
// worker in the area as the worker's foe (workers.foe) and stand; fight.js then does the fighting
// before the brain is asked again, and while it lasts the step's clock runs (it is the step's own
// work). Attack walks to the nearest enemy piece or hut of the kind named and strikes it, one blow
// every BLOW_TICKS. A worker struck during any other step defends itself (fight.js) with that step's
// clock standing still, then takes the step up where it was.
//
// Whole numbers only, and nothing is created: this runs inside every tick (except when a pile or
// a building site is put on the ground and the object arrays happen to be full, which grows them).

import {
  LEVELS, LOAD_MAX, GATHER_TICKS, HANDOVER_TICKS, STORE_REACH, STUCK_SHOW, MAX_STEPS,
  LIST_MAIN, LIST_STUCK, LIST_DONE, LIMIT_TICKS, LIMIT_TILES, DIG_NONE,
  DIR_N, DIR_NE, DIR_E, DIR_SE, DIR_S, DIR_SW, DIR_W, DIR_NW, DIR_OPPOSITE,
  OBJECT_TYPES, OBJ_PILE, OBJ_SITE, OBJ_SMELTER, RESOURCES, MATERIALS, AIR, WATER,
  RES_WOOD, RES_STONE, RES_IRON_ORE, RES_SULFUR, RES_IRON, SENSE_RADIUS, SENSE_LEVELS,
  BUILDINGS, SMELT_TICKS, TOOLS, TOOL_TIERS, TOOL_AXE, TOOL_SHOVEL, TOOL_NONE,
  DIR_DX, DIR_DY, FLAG_PATH, DIG_NEVER, PIECES, PIECE_KEEP, DEFENCES, BUILD_TICKS,
  REINFORCE_HEALTH, REPAIR_HEALTH, W_NONE, HAND_WEAPONS, WEAPON_HANDS, BLOW_TICKS, ATTACK_ANY,
  ATTACK_HUTS, ATTACK_ENGINES, AMMUNITION, REINFORCE_GROUND, GROUND_REINFORCE_RANGE, TOPSOIL, DIRT,
  RUBBLE, PACKED_ROCK, RES_SHOT, RES_FIREPOT, DIR_KEEP, ROUND_RETRY_TICKS,
  PIECE_HAND_MATERIALS, ATTACK_BLOW_TICKS, ARCHERS_MAX, JOB_CHECK_TICKS,
  EV_ROUND, EV_STEP_END, EV_GAVE_UP, EV_HOME, EV_UNLOAD, EV_JOB, WHY_DONE, WHY_LIMIT, WHY_NOTHING_NEAR,
  WHY_HAND_CANNOT, WHY_STOCK_NONE, WHY_KEEP_FULL, WHY_NO_KEEP, WHY_ALREADY_HOLDS, WHY_CANNOT,
  WHY_NO_LOAD, WHY_NO_ROOM, WHY_FULL_LOAD, WHY_ROUND_END, WHY_SHARES, WHY_HANDOUT, WHY_EDIT, WHY_ORDER,
  WHY_NO_WEAPON, WHY_NOTHING_TO_DO, WHY_GAVE_UP, WHY_NEW_JOB, WHY_NO_JOB, WHY_BLOCKED, WHY_NONE,
} from './constants.js';
import { logEvent, noteTrouble } from './events.js';
import { DIRECTIVES, DROP_HERE, D_KEEP_ARCHER, D_MOVE } from './directive-table.js';
import { stepBase, holdScroll, releaseScroll, findScroll } from './scrolls.js';
import {
  setCell, setObjectAmount, setObjectType, removeObject, addObject, setObjectGot, addStore,
  clearPath, damageObject,
} from './world.js';
import { addPiece, deliverToRuin, pieceCost, damagePiece, P_STANDING, NO_CASTLE } from './pieces.js';
import { isKnown } from './known.js';
import {
  ACT_NONE, ACT_GATHER, ACT_GATHER_CELL, ACT_TAKE, ACT_DROP, ACT_TAKE_PILE, ACT_DROP_HERE,
  ACT_UNLOAD, ACT_BUILD, ACT_FOUND, ACT_SMELT, ACT_MAKE_TOOL, SEEK_NONE, SEEK_OBJECT, SEEK_CELL,
  SEEK_STORE, ACT_DEFEND, ACT_REINFORCE, ACT_REPAIR, ACT_RUIN, ACT_MOAT, SEEK_PIECE, SEEK_RUIN, HOME_STEP, HOME_ORDER, NO_STEP, REPEAT_SLOTS, SCROLL_NONE, SCROLL_RAW,
  ACT_MAKE_WEAPON, ACT_ATTACK, ACT_ATTACK_HUT, workerHandle, ACT_ASSEMBLE, ACT_FOUND_ENGINE,
  ACT_MAKE_AMMO, ACT_SUPPLY, ACT_ORDERS, ACT_ATTACK_ENGINE, ACT_PACK, SEEK_ENGINE, SEEK_GROUND, CREW_GONE,
  abandonWorkerDig, dropUnsupported, ACT_UNLOAD_HOME, ACT_ROUND_WAIT, HOME_NONE, HOME_ROUND,
  HOME_GAVE_UP, HOME_ORDERED, HOME_NEW_JOB, HOME_GO_STEP, HOME_JOBLESS, HOME_RETRY, trailLast,
  clearTrail, killWorker,
} from './workers.js';
import { ringPlace, seekEnemy, wearWeapon, forgetFoe, nearTile, WEAPON_DAMAGE, WEAPON_BLOWS } from './fight.js';
import { ENGINE_NONE, ENGINE_SITE, ENGINE_READY, damageEngine } from './engine-store.js';
import {
  engineCost, engineNeeds, addEngineSite, deliverToEngine, setEngineOrders, ammoRoom, supplyEngine,
  engineArmed, ENGINE_CREW,
} from './engines.js';
import { pieceAtColumn } from './piece-store.js';
import {
  castleIndexOf, keepStands, archersIn, enterKeep, leaveKeep, archerTurn,
} from './archers.js';

const R_WALK = 0, R_STAND = 1, R_END = 2, R_GOTO = 3, R_CANNOT = 4;
// 0.1.01, the event log: why the step that just answered R_END or R_CANNOT ended (WHY_*; 0: the
// plain reason, WHY_DONE or WHY_CANNOT). Set by the run functions before they answer. Scratch.
let stepWhy = 0;
// Reasons that mean a step ended without doing anything: they are kept as the worker's last trouble.
const D_COLLECT_ID = DIRECTIVES.findIndex((row) => row.key === 'collect');
const NOTHING_DONE = new Uint8Array(64);
NOTHING_DONE[WHY_NOTHING_NEAR] = 1; NOTHING_DONE[WHY_HAND_CANNOT] = 1; NOTHING_DONE[WHY_NOTHING_TO_DO] = 1;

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
const OBJ_REGROWS = Uint8Array.from(OBJECT_TYPES, (t) => (t.regrow > 0 ? 1 : 0));
const MATERIAL_COUNT = MATERIALS.length;
// Air and water: a cell beside one of these is open (can be seen, and noticed).
const OPEN = new Uint8Array(256);
OPEN[AIR] = 1; OPEN[WATER] = 1;
const SOLID = Uint8Array.from({ length: 256 }, (_, m) => (m < MATERIAL_COUNT && MATERIALS[m].solid ? 1 : 0));

// Buildings: cost per kind and resource, and the finished object type per kind.
const BUILD_COST = new Uint16Array(BUILDINGS.length * RES_COUNT);
const BUILD_TYPE = Uint8Array.from(BUILDINGS, (b) => b.type);
const BUILD_STORE = Uint8Array.from(BUILDINGS, (b) => (b.store ? 1 : 0));
BUILDINGS.forEach((b, k) => { for (let r = 0; r < RES_COUNT; r++) BUILD_COST[k * RES_COUNT + r] = b.cost[r] || 0; });

// Tools: which tool helps gathering each resource, and each tier's cost, durability and speed.
const TOOL_FOR_RES = new Uint8Array(RES_COUNT).fill(TOOL_NONE);
TOOL_FOR_RES[RES_WOOD] = TOOL_AXE;
TOOL_FOR_RES[RES_STONE] = TOOL_SHOVEL;
TOOL_FOR_RES[RES_IRON_ORE] = TOOL_SHOVEL;
TOOL_FOR_RES[RES_SULFUR] = TOOL_SHOVEL;
const TIER_COST = new Uint16Array(TOOL_TIERS.length * RES_COUNT);
TOOL_TIERS.forEach((t, k) => { for (let r = 0; r < RES_COUNT; r++) TIER_COST[k * RES_COUNT + r] = t.cost[r] || 0; });
export const TIER_SPEED = Uint8Array.from(TOOL_TIERS, (t) => t.speed);
export const TIER_DURABILITY = Uint16Array.from(TOOL_TIERS, (t) => t.durability);

const OPPOSITE = Uint8Array.from(DIR_OPPOSITE);
// Compass direction by the signs of (dx, dy): index (sy + 1) * 3 + (sx + 1).
const COMPASS = Uint8Array.of(DIR_NW, DIR_N, DIR_NE, DIR_W, 0, DIR_E, DIR_SW, DIR_S, DIR_SE);
// Tiles where an object is in reach: its own, then the 8 around it from north clockwise.
const REACH_DX = Int8Array.of(0, 0, 1, 1, 1, 0, -1, -1, -1);
const REACH_DY = Int8Array.of(0, -1, -1, 0, 1, 1, 1, 0, -1);
// The four sides of a cell, for cells in reach: north, east, south, west.
const SIDE_DX = Int8Array.of(0, 1, 0, -1);
const SIDE_DY = Int8Array.of(-1, 0, 1, 0);

// The area as a list of offsets (ringPlace, in fight.js, gives the place in a ring), nearer rings first, each ring from north clockwise: scanning
// it in order finds the nearest thing first, with ties going the documented way.
const AREA = [];
for (let d = 1; d <= SENSE_RADIUS; d++) {
  const ring = [];
  for (let dy = -d; dy <= d; dy++) {
    for (let dx = -d; dx <= d; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) === d) ring.push([ringPlace(dx, dy, d), dx, dy]);
    }
  }
  ring.sort((a, b) => a[0] - b[0]);
  for (const [, dx, dy] of ring) AREA.push([dx, dy]);
}
const AREA_DX = Int8Array.from(AREA, (a) => a[0]);
const AREA_DY = Int8Array.from(AREA, (a) => a[1]);
const AREA_SIZE = AREA.length;

// What a step looks for in the area (seekObject's `mode`).
const LOOK_COLLECT = 0, LOOK_SITE = 1, LOOK_SMELTER = 2;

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

/** Is worker i at one of its owner's stores (world.stores: the gate, finished storage huts)? */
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

/** The slot of the scroll on player p's gate, or -1. */
function gateSlot(world, p) {
  const id = world.gateScroll[p];
  return id < 0 ? -1 : findScroll(world, p, id);
}

/** Does the object in `slot` (on tile t) match what a step looks for (see LOOK_*)? */
function objectMatches(world, slot, mode, arg, owner, carried) {
  const objects = world.objects;
  const type = objects.type[slot];
  if (mode === LOOK_COLLECT) {
    if (objects.amount[slot] === 0) return false;
    return type === OBJ_PILE ? objects.variant[slot] === arg : OBJ_RES[type] === arg;
  }
  if (objects.variant[slot] !== owner) return false;
  if (mode === LOOK_SMELTER) return type === OBJ_SMELTER;
  // LOOK_SITE: an unfinished site of kind `arg` that still needs what the worker carries.
  return type === OBJ_SITE && objects.kind[slot] === arg &&
    objects.got[slot * RES_COUNT + carried] < BUILD_COST[arg * RES_COUNT + carried];
}

/**
 * An object in reach of worker i (its own tile or one of the 8 around it, standing on ground at
 * most one level above or below its feet) that matches (see objectMatches), or -1. For Collect,
 * `pile` chooses piles of the resource (true) or natural sources (false).
 */
function objectInReach(world, ws, i, mode, arg, pile) {
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const width = world.width, height = world.height;
  const objects = world.objects;
  const owner = ws.owner[i], carried = ws.loadRes[i];
  for (let n = 0; n < 9; n++) {
    const tx = x + REACH_DX[n], ty = y + REACH_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    const t = ty * width + tx;
    const slot = world.objectAtTile[t];
    if (slot < 0) continue;
    if (mode === LOOK_COLLECT && (objects.type[slot] === OBJ_PILE) !== pile) continue;
    if (!objectMatches(world, slot, mode, arg, owner, carried)) continue;
    const dz = world.top[t] + 1 - z;
    if (dz <= 1 && dz >= -1) return slot;
  }
  return -1;
}

/**
 * Index of a cell in reach of worker i that gives resource `res` (or, with `material` > 0, is
 * of that material), or -1: beside its feet or its head on the four sides, or directly above its
 * head. Never the cell it stands on, nor (economy that lasts, 2026-12-05) the floor of the tile
 * beside it: taking that dug pits that trapped the gatherers.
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

/** Is cell (x, y, z) open: is one of its four sides or the cell above it air or water? */
function openCell(world, x, y, z) {
  const width = world.width, height = world.height, cells = world.cells;
  if (z + 1 < LEVELS && OPEN[cells[(y * width + x) * LEVELS + z + 1]] === 1) return true;
  for (let n = 0; n < 4; n++) {
    const tx = x + SIDE_DX[n], ty = y + SIDE_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    if (OPEN[cells[(ty * width + tx) * LEVELS + z]] === 1) return true;
  }
  return false;
}

/**
 * The tile (y * width + x) to stand on to reach the cell (x, y, cz) from: of its four side tiles,
 * the one nearest to (wx, wy) (by the larger of the two distances; ties north, east, south,
 * west), preferring those open at the cell's level (the cell is in the wall beside their feet).
 * A cell open only at its top has no such place (it would be the floor of the next tile, which
 * Collect no longer takes): -1, so it is not noticed.
 */
function cellApproach(world, x, y, cz, wx, wy) {
  const width = world.width, height = world.height, cells = world.cells;
  let best = -1, bestKey = 0;
  for (let n = 0; n < 4; n++) {
    const tx = x + SIDE_DX[n], ty = y + SIDE_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    // A place to stand on that side from which the cell is in reach: feet level with it, or the
    // head level with it.
    const b = (ty * width + tx) * LEVELS;
    if (!standsAt(cells, b, cz) && !standsAt(cells, b, cz - 1)) continue;
    const ax = tx > wx ? tx - wx : wx - tx, ay = ty > wy ? ty - wy : wy - ty;
    const open = OPEN[cells[(ty * width + tx) * LEVELS + cz]] === 1 ? 0 : 1;
    const key = open * 4096 + (ax > ay ? ax : ay) * 4 + n;
    if (best < 0 || key < bestKey) { best = ty * width + tx; bestKey = key; }
  }
  return best;
}

/** Can a worker stand with its feet at level f in the column at b (solid below, two free)? */
function standsAt(cells, b, f) {
  return f >= 1 && f + 1 < LEVELS && SOLID[cells[b + f - 1]] === 1 && SOLID[cells[b + f]] === 0 &&
    SOLID[cells[b + f + 1]] === 0;
}

/** Remembers what worker i noticed and sets its next step toward (tx, ty). */
function aimAt(ws, i, kind, at, tx, ty) {
  ws.seekKind[i] = kind;
  ws.seekAt[i] = at;
  ws.aimDir[i] = compassDir(ws.x[i], ws.y[i], tx, ty, NO_STEP);
}

/**
 * Looks over the area around worker i for the nearest object that matches (see objectMatches)
 * and, for Collect with `cells` set, the nearest known open cell giving the resource; ground or
 * cell at most SENSE_LEVELS levels above or below its feet. Aims at the first found. Returns
 * true if it found one.
 */
function seekObject(world, ws, i, mode, arg, cells) {
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const width = world.width, height = world.height;
  const owner = ws.owner[i], carried = ws.loadRes[i];
  const z0 = z - SENSE_LEVELS < 1 ? 1 : z - SENSE_LEVELS;
  const z1 = z + SENSE_LEVELS >= LEVELS ? LEVELS - 1 : z + SENSE_LEVELS;
  const all = world.cells;
  for (let n = 0; n < AREA_SIZE; n++) {
    const tx = x + AREA_DX[n], ty = y + AREA_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    const t = ty * width + tx;
    const slot = world.objectAtTile[t];
    if (slot >= 0 && objectMatches(world, slot, mode, arg, owner, carried)) {
      const dz = world.top[t] + 1 - z;
      if (dz <= SENSE_LEVELS && dz >= -SENSE_LEVELS) { aimAt(ws, i, SEEK_OBJECT, t, tx, ty); return true; }
    }
    if (!cells) continue;
    const b = t * LEVELS;
    for (let cz = z0; cz <= z1; cz++) {
      if (CELL_RES[all[b + cz]] !== arg) continue;
      if (!openCell(world, tx, ty, cz) || !isKnown(world, owner, tx, ty, cz)) continue;
      // Walk to the tile beside it from which it is in reach (not onto the cell's own tile).
      const side = cellApproach(world, tx, ty, cz, x, y);
      if (side < 0 || b + cz === ws.seekMiss[i]) continue;
      // Standing there already, yet not in reach (it is at another level): missed.
      if (side === y * width + x) { ws.seekMiss[i] = b + cz; continue; }
      ws.seekKind[i] = SEEK_CELL;
      ws.seekAt[i] = b + cz;
      ws.aimDir[i] = compassDir(x, y, side % width, (side / width) | 0, NO_STEP);
      return true;
    }
  }
  return false;
}

/**
 * Looks for the nearest of its player's stores within the area (by the larger of the two
 * distances; ties: the earlier in the ring from north clockwise, then the earlier in the list)
 * whose ground is at most SENSE_LEVELS levels above or below its feet. Aims at it. Returns true
 * if it found one.
 */
function seekStore(world, ws, i) {
  const x = ws.x[i], y = ws.y[i], z = ws.z[i], p = ws.owner[i];
  const stores = world.stores;
  let best = -1, bestKey = 0;
  for (let k = 0; k < stores.length; k++) {
    const s = stores[k];
    if (s.owner !== p) continue;
    const dx = s.x - x, dy = s.y - y;
    const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
    const d = ax > ay ? ax : ay;
    if (d === 0 || d > SENSE_RADIUS) continue;
    const dz = world.top[s.y * world.width + s.x] + 1 - z;
    if (dz > SENSE_LEVELS || dz < -SENSE_LEVELS) continue;
    const at = s.y * world.width + s.x;
    if (at === ws.seekMiss[i]) continue;
    // Near enough, yet not at it (at another level, in a tunnel under it): missed.
    if (d <= STORE_REACH) { ws.seekMiss[i] = at; continue; }
    const key = d * 64 + ringPlace(dx, dy, d);
    if (best < 0 || key < bestKey) { best = k; bestKey = key; }
  }
  if (best < 0) return false;
  const s = stores[best];
  aimAt(ws, i, SEEK_STORE, s.y * world.width + s.x, s.x, s.y);
  return true;
}

/**
 * The tile (as y * width + x) where worker i can put something down (a pile of `res`, or a new
 * building site when `res` is NO_RES), or -1: its own tile if that holds nothing (or, for a pile,
 * a pile of the same resource with room); if it holds anything else, the first of the 8 tiles
 * around it (north clockwise) that holds nothing. Either way the tile's ground must be at most one
 * level above or below the worker's feet (so nothing put down in a tunnel turns up on the
 * surface above it).
 */
function freeTile(world, ws, i, res, amount) {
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
    if (n === 0 && res !== NO_RES && objects.type[slot] === OBJ_PILE && objects.variant[slot] === res &&
      objects.amount[slot] + amount <= PILE_MAX) return t;
  }
  return -1;
}

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

/** How many times faster worker i works with tool kind `kind` (1 without one). */
function toolSpeed(ws, i, kind) {
  if (kind === TOOL_NONE || ws.toolKind[i] !== kind || ws.toolUses[i] === 0) return 1;
  return TIER_SPEED[ws.toolTier[i]];
}

/** The tool of kind `kind` worker i holds (if it does) is used n times; at zero it is gone. */
function wearTool(ws, i, kind, n) {
  if (kind === TOOL_NONE || ws.toolKind[i] !== kind || n <= 0) return;
  const left = ws.toolUses[i] > n ? ws.toolUses[i] - n : 0;
  ws.toolUses[i] = left;
  if (left === 0) { ws.toolKind[i] = TOOL_NONE; ws.toolTier[i] = 0; }
}

/** Ticks to gather `units` units with `speed`, of which the first `helped` have the tool's help. */
function gatherTicks(units, helped, speed) {
  const fast = ((GATHER_TICKS + speed - 1) / speed) | 0;
  return helped * fast + (units - helped) * GATHER_TICKS;
}

/** The best tier of tool kind `kind` player p's stock can pay for, or -1. */
function bestTier(world, p, kind) {
  const tiers = TOOLS[kind].tiers;
  const stock = world.stock, base = p * RES_COUNT;
  for (let k = tiers.length - 1; k >= 0; k--) {
    const t = tiers[k];
    let ok = true;
    for (let r = 0; r < RES_COUNT; r++) if (stock[base + r] < TIER_COST[t * RES_COUNT + r]) { ok = false; break; }
    if (ok) return t;
  }
  return -1;
}

// ---------------------------------------------------------------------------------------------
// Pieces, ruins, the tile behind (milestone 4)
// ---------------------------------------------------------------------------------------------

const DX = Int8Array.from(DIR_DX);
const DY = Int8Array.from(DIR_DY);
const DIG_TICKS = Uint16Array.from({ length: 256 }, (_, m) => (m < MATERIAL_COUNT ? MATERIALS[m].digTicks : DIG_NEVER));
const KIND_GROUP = Uint8Array.from(PIECES, (p) => p.group);
const KIND_MATERIAL = Uint8Array.from(PIECES, (p) => p.material);
const KIND_HEIGHT = Uint8Array.from(PIECES, (p) => p.size[2]);
const DEFENCE_KIND = Uint8Array.from(DEFENCES);
// Milestone 5a: what Attack group each piece kind is in; hand weapon costs by kind and resource;
// which directives are fighting steps (Fight, Guard here: their clock runs while they fight).
const KIND_ATTACK = Uint8Array.from(PIECES, (p) => p.attack);
// Balance of 2026-12-04: hand damage to pieces only for these materials (wood), and how much a
// blow of each hand weapon does to them (one blow in WEAPON_PIECE_EVERY lands).
const HAND_MATERIAL = new Uint8Array(256);
for (const m of PIECE_HAND_MATERIALS) HAND_MATERIAL[m] = 1;
const WEAPON_PIECE_DAMAGE = Uint8Array.from(HAND_WEAPONS, (w) => w.pieceDamage);
const WEAPON_PIECE_EVERY = Uint8Array.from(HAND_WEAPONS, (w) => (w.pieceEvery > 0 ? w.pieceEvery : 1));
const WEAPON_COST = new Uint16Array(HAND_WEAPONS.length * RES_COUNT);
HAND_WEAPONS.forEach((w, k) => { for (let r = 0; r < RES_COUNT; r++) WEAPON_COST[k * RES_COUNT + r] = w.cost[r] || 0; });
const FIGHTING = Uint8Array.from(DIRECTIVES, (row) => (row.key === 'fight' || row.key === 'guard' ? 1 : 0));
// 0.1.01: the steps that do not end by themselves (the table's `endless`): see jobCheck.
const ENDLESS = Uint8Array.from(DIRECTIVES, (row) => (row.endless ? 1 : 0));
// Milestone 5b: ammunition by kind (the resource it is carried as, its cost by resource); piece
// cells (skipped to find a tile's ground); the ground that can be packed.
const AMMO_RES = Uint8Array.from(AMMUNITION, (a) => a.res);
const AMMO_COST = new Uint16Array(AMMUNITION.length * RES_COUNT);
AMMUNITION.forEach((a, k) => { for (let r = 0; r < RES_COUNT; r++) AMMO_COST[k * RES_COUNT + r] = a.cost[r] || 0; });
const PIECE_CELL = Uint8Array.from({ length: 256 }, (_, m) => (m < MATERIAL_COUNT && MATERIALS[m].piece ? 1 : 0));
const SOFT_GROUND = new Uint8Array(256);
SOFT_GROUND[TOPSOIL] = 1; SOFT_GROUND[DIRT] = 1; SOFT_GROUND[RUBBLE] = 1;
// What seekPiece looks for: a piece below twice its normal health (Reinforce castle), or below
// its normal health (Rebuild damage).
const FIND_REINFORCE = 0, FIND_REPAIR = 1;

// The footprint tile of the box last measured by boxNear that is nearest to the worker, and its
// distance (the larger of the two differences; 0 when the worker stands on the footprint).
// Scratch for the caller of boxNear, not state.
let nearX = 0, nearY = 0, nearD = 0;

/**
 * Measures the box (bx, by, sx by sy tiles) from worker i: sets nearX, nearY and nearD, and
 * returns a key that orders boxes as the area rule does (nearer first, then by the place of the
 * nearest tile in its ring, from north clockwise).
 */
function boxNear(ws, i, bx, by, sx, sy) {
  const x = ws.x[i], y = ws.y[i];
  const cx = x < bx ? bx : x >= bx + sx ? bx + sx - 1 : x;
  const cy = y < by ? by : y >= by + sy ? by + sy - 1 : y;
  nearX = cx; nearY = cy;
  const dx = cx - x, dy = cy - y;
  const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
  const d = ax > ay ? ax : ay;
  nearD = d;
  return d === 0 ? 0 : d * 64 + ringPlace(dx, dy, d);
}

/**
 * Can a worker with its feet at level zw work on a box from level z, sz levels high? Its feet
 * at most one level below the box's lowest level and at most on its top. (The same test decides
 * whether it is noticed in the area, so that a piece walked up to is always in reach.)
 */
function levelsFit(zw, z, sz) {
  return zw >= z - 1 && zw <= z + sz;
}

/**
 * The nearest standing piece of worker i's player made of resource `res` that can take more
 * health (mode FIND_REINFORCE: below twice its normal full health; FIND_REPAIR: below its normal
 * full health) within the area, or -1. With FIND_REPAIR the nearest of `group` (REPAIR_*) wins
 * over any other when there is one. Ties go to the lower slot.
 */
function seekPiece(world, ws, i, mode, res, group) {
  const pc = world.pieces, p = ws.owner[i], zw = ws.z[i];
  let best = -1, bestKey = 0, bestG = -1, bestGKey = 0;
  for (let s = 0; s < pc.count; s++) {
    if (pc.state[s] !== P_STANDING || pc.owner[s] !== p || pc.material[s] !== res) continue;
    const limit = mode === FIND_REINFORCE ? 2 * pc.full[s] : pc.full[s];
    if (pc.health[s] >= limit || !levelsFit(zw, pc.z[s], pc.sz[s])) continue;
    const key = boxNear(ws, i, pc.x[s], pc.y[s], pc.sx[s], pc.sy[s]);
    if (nearD > SENSE_RADIUS) continue;
    if (best < 0 || key < bestKey) { best = s; bestKey = key; }
    if (mode === FIND_REPAIR && KIND_GROUP[pc.kind[s]] === group && (bestG < 0 || key < bestGKey)) {
      bestG = s; bestGKey = key;
    }
  }
  return bestG >= 0 ? bestG : best;
}

/** The nearest ruin of worker i's player in the area that still needs `res`, or -1. */
function seekRuin(world, ws, i, res) {
  const ru = world.ruins, p = ws.owner[i], zw = ws.z[i];
  let best = -1, bestKey = 0;
  for (let r = 0; r < ru.count; r++) {
    if (ru.used[r] === 0 || ru.owner[r] !== p || KIND_MATERIAL[ru.kind[r]] !== res) continue;
    if (ru.got[r] >= pieceCost(ru.kind[r]) || !levelsFit(zw, ru.z[r], ru.sz[r])) continue;
    const key = boxNear(ws, i, ru.x[r], ru.y[r], ru.sx[r], ru.sy[r]);
    if (nearD > SENSE_RADIUS) continue;
    if (best < 0 || key < bestKey) { best = r; bestKey = key; }
  }
  return best;
}

// What the last thing seekAttack found is: a piece, a hut (an object slot) or a siege weapon
// (an engine slot, milestone 5b). Scratch.
const TARGET_PIECE = 0, TARGET_HUT = 1, TARGET_ENGINE = 2;
let targetKind = TARGET_PIECE;

/** Is the object in `slot` a building or building site of a player other than p? */
function enemyHut(world, slot, p) {
  const objects = world.objects;
  return objects.type[slot] >= OBJ_SITE && objects.variant[slot] !== p;
}

/**
 * Attack (milestone 5a): the nearest enemy thing of group `what` (ATTACK_*) in worker i's area,
 * or -1. Pieces as for Reinforce castle (standing, the nearest footprint tile within the area, the
 * worker's feet from one level below the piece's lowest level up to its top); huts and building
 * sites on its own tile or in the area, their ground within one level of its feet (so one walked
 * up to is always in reach); milestone 5b: siege weapons and their sites the same way as huts.
 * Nearest by the area rule's order; on a tie a piece wins, then a hut, then a weapon, then the
 * lower slot. Leaves nearX, nearY, nearD measured to it and targetKind set.
 */
function seekAttack(world, ws, i, what) {
  const pc = world.pieces, p = ws.owner[i], zw = ws.z[i];
  let best = -1, bestKey = 0, bx = 0, by = 0, bd = 0, kind = TARGET_PIECE;
  if (what !== ATTACK_HUTS && what !== ATTACK_ENGINES) {
    for (let s = 0; s < pc.count; s++) {
      if (pc.state[s] !== P_STANDING || pc.owner[s] === p) continue;
      // Hands and hand weapons do nothing to stone: such pieces are not even chosen.
      if (HAND_MATERIAL[pc.material[s]] === 0) continue;
      if (what !== ATTACK_ANY && KIND_ATTACK[pc.kind[s]] !== what) continue;
      if (!levelsFit(zw, pc.z[s], pc.sz[s])) continue;
      const key = boxNear(ws, i, pc.x[s], pc.y[s], pc.sx[s], pc.sy[s]);
      if (nearD > SENSE_RADIUS) continue;
      if (best < 0 || key < bestKey) { best = s; bestKey = key; bx = nearX; by = nearY; bd = nearD; }
    }
  }
  if (what === ATTACK_HUTS || what === ATTACK_ANY) {
    // Its own tile, then the area ring by ring: the first hut found is the nearest.
    const x = ws.x[i], y = ws.y[i], width = world.width, height = world.height;
    for (let n = -1; n < AREA_SIZE; n++) {
      const dx = n < 0 ? 0 : AREA_DX[n], dy = n < 0 ? 0 : AREA_DY[n];
      const tx = x + dx, ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const t = ty * width + tx;
      const slot = world.objectAtTile[t];
      if (slot < 0 || !enemyHut(world, slot, p)) continue;
      const dz = world.top[t] + 1 - zw;
      if (dz > 1 || dz < -1) continue;
      const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
      const d = ax > ay ? ax : ay;
      const key = d === 0 ? 0 : d * 64 + ringPlace(dx, dy, d);
      if (best < 0 || key < bestKey) { best = slot; kind = TARGET_HUT; bestKey = key; bx = tx; by = ty; bd = d; }
      break;
    }
  }
  if (what === ATTACK_ENGINES || what === ATTACK_ANY) {
    const e = seekEngine(world, ws, i, FIND_ENEMY, 0, 0);
    if (e >= 0 && (best < 0 || engineKey < bestKey)) { best = e; kind = TARGET_ENGINE; bx = nearX; by = nearY; bd = nearD; }
  }
  nearX = bx; nearY = by; nearD = bd; targetKind = kind;
  return best;
}

/**
 * Is a standing piece of another player that hands cannot hurt (stone) within worker i's area?
 * Only asked when Attack finds nothing, for the reason it records.
 */
function stoneNear(world, ws, i) {
  const pc = world.pieces, p = ws.owner[i], zw = ws.z[i];
  for (let s = 0; s < pc.count; s++) {
    if (pc.state[s] !== P_STANDING || pc.owner[s] === p || HAND_MATERIAL[pc.material[s]] === 1) continue;
    if (!levelsFit(zw, pc.z[s], pc.sz[s])) continue;
    boxNear(ws, i, pc.x[s], pc.y[s], pc.sx[s], pc.sy[s]);
    if (nearD <= SENSE_RADIUS) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Siege weapons and packed ground (milestone 5b)
// ---------------------------------------------------------------------------------------------

// What seekEngine looks for: a site of kind `arg` of its player that still needs what it carries;
// a ready weapon of its player with room for the ammunition it carries; any ready weapon of its
// player (for orders); one that still lacks crew; any weapon or site of another player (Attack).
const FIND_SITE = 0, FIND_SUPPLY = 1, FIND_ORDERS = 2, FIND_CREW = 3, FIND_ENEMY = 4;
// The key (area order) of the last weapon seekEngine found. Scratch.
let engineKey = 0;

function engineFits(world, e, mode, arg, p, res) {
  const en = world.engines;
  const st = en.state[e];
  if (st === ENGINE_NONE) return false;
  if (mode === FIND_ENEMY) return en.owner[e] !== p;
  if (en.owner[e] !== p) return false;
  if (mode === FIND_SITE) return en.kind[e] === arg && engineNeeds(world, e, res);
  if (st !== ENGINE_READY) return false;
  if (mode === FIND_SUPPLY) return ammoRoom(world, e, res) > 0;
  if (mode === FIND_CREW) return en.crew[e] < ENGINE_CREW[en.kind[e]];
  return true;
}

/**
 * The nearest siege weapon (or site) that fits `mode` in worker i's area, its ground within one
 * level of the worker's feet (so one walked up to is always in reach), or -1. Nearest by the area
 * rule's order, ties to the lower slot. With `post` (a tile; Guard here, 0.1.01) only weapons also
 * within SENSE_RADIUS of it. Leaves nearX, nearY, nearD measured to it, and engineKey.
 */
function seekEngine(world, ws, i, mode, arg, res, post = -1) {
  const en = world.engines, x = ws.x[i], y = ws.y[i], z = ws.z[i], p = ws.owner[i];
  let best = -1, bestKey = 0;
  for (let e = 0; e < en.count; e++) {
    if (!engineFits(world, e, mode, arg, p, res)) continue;
    const dx = en.x[e] - x, dy = en.y[e] - y;
    const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
    const d = ax > ay ? ax : ay;
    if (d > SENSE_RADIUS) continue;
    const dz = world.top[en.y[e] * world.width + en.x[e]] + 1 - z;
    if (dz > 1 || dz < -1) continue;
    if (post >= 0 && !nearTile(world, post, en.x[e], en.y[e])) continue;
    const key = d === 0 ? 0 : d * 64 + ringPlace(dx, dy, d);
    if (best < 0 || key < bestKey) { best = e; bestKey = key; nearX = en.x[e]; nearY = en.y[e]; nearD = d; }
  }
  engineKey = bestKey;
  return best;
}

/** Is siege weapon e still in reach of worker i (its tile own or one of the 8 around, ground within a level)? */
function engineInReach(world, ws, i, e) {
  const en = world.engines;
  const dx = en.x[e] - ws.x[i], dy = en.y[e] - ws.y[i];
  if (dx > 1 || dx < -1 || dy > 1 || dy < -1) return false;
  const dz = world.top[en.y[e] * world.width + en.x[e]] + 1 - ws.z[i];
  return dz <= 1 && dz >= -1;
}

/**
 * Where worker i may found a siege weapon site, as y * width + x: its own tile if no weapon stands
 * there, else the first of the 8 around (north clockwise) with none, its ground within one level of
 * the worker's feet. -1 for none. (A weapon may share its tile with an object.)
 */
function engineFreeTile(world, ws, i) {
  const x = ws.x[i], y = ws.y[i], z = ws.z[i], width = world.width, height = world.height;
  for (let n = 0; n < 9; n++) {
    const tx = x + REACH_DX[n], ty = y + REACH_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    const t = ty * width + tx;
    const dz = world.top[t] + 1 - z;
    if (dz > 1 || dz < -1 || world.engines.atTile[t] !== -1) continue;
    return t;
  }
  return -1;
}

/** How many of ammunition `a` player p's stock can pay for. */
function ammoAffordable(world, p, a) {
  const stock = world.stock, base = p * RES_COUNT;
  let n = 65535;
  for (let r = 0; r < RES_COUNT; r++) {
    const c = AMMO_COST[a * RES_COUNT + r];
    if (c === 0) continue;
    const k = (stock[base + r] / c) | 0;
    if (k < n) n = k;
  }
  return n;
}

/** The ground cell of tile t: the highest solid cell that is not a piece's (-1 if none above bedrock). */
function groundOf(world, t) {
  const b = t * LEVELS, cells = world.cells;
  let g = world.top[t];
  while (g > 0 && PIECE_CELL[cells[b + g]] === 1) g--;
  return g;
}

/** Can tile t be packed: its ground cell is topsoil, dirt or rubble, and no object but a pile stands on it? */
function packable(world, t, g) {
  if (g < 1 || SOFT_GROUND[world.cells[t * LEVELS + g]] === 0) return false;
  const slot = world.objectAtTile[t];
  return slot < 0 || world.objects.type[slot] === OBJ_PILE;
}

/**
 * Reinforce castle, ground: the nearest tile in worker i's area, within GROUND_REINFORCE_RANGE
 * tiles of its own keep's footprint (of its castle's centre if no keep stands), that can be packed
 * and whose ground lies within one level of the worker's feet. A tile under a standing piece of
 * its player wins over any other (it holds that piece up), but only one beside open ground (a
 * worker cannot reach the middle of a keep). Leaves nearX, nearY, nearD measured to it; -1 for none.
 */
function seekPackTile(world, ws, i) {
  const c = castleOf(world, ws.owner[i]);
  if (c === null) return -1;
  const pc = world.pieces, p = ws.owner[i];
  let kx = c.x, ky = c.y, ksx = 1, ksy = 1;
  const keep = c.keep === undefined ? -1 : c.keep;
  if (keep >= 0 && pc.state[keep] === P_STANDING) { kx = pc.x[keep]; ky = pc.y[keep]; ksx = pc.sx[keep]; ksy = pc.sy[keep]; }
  const x = ws.x[i], y = ws.y[i], z = ws.z[i], width = world.width, height = world.height;
  let first = -1, fx = 0, fy = 0, fd = 0;
  for (let n = -1; n < AREA_SIZE; n++) {
    const dx = n < 0 ? 0 : AREA_DX[n], dy = n < 0 ? 0 : AREA_DY[n];
    const tx = x + dx, ty = y + dy;
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    const ox = tx < kx ? kx - tx : tx >= kx + ksx ? tx - (kx + ksx - 1) : 0;
    const oy = ty < ky ? ky - ty : ty >= ky + ksy ? ty - (ky + ksy - 1) : 0;
    if (ox > GROUND_REINFORCE_RANGE || oy > GROUND_REINFORCE_RANGE) continue;
    const t = ty * width + tx;
    const g = groundOf(world, t);
    if (!packable(world, t, g)) continue;
    const dz = g + 1 - z;
    if (dz > 1 || dz < -1) continue;
    const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
    const d = ax > ay ? ax : ay;
    const under = pieceAtColumn(pc, t, g + 1);
    if (under >= 0 && pc.owner[under] === p) {
      if (!openBeside(world, tx, ty)) continue;
      nearX = tx; nearY = ty; nearD = d;
      return t;
    }
    if (under < 0 && first < 0) { first = t; fx = tx; fy = ty; fd = d; }
  }
  if (first >= 0) { nearX = fx; nearY = fy; nearD = fd; }
  return first;
}

/** Has tile (x, y) a neighbour (of the 8) with no piece in its column: somewhere to stand beside it? */
function openBeside(world, x, y) {
  const width = world.width, height = world.height, head = world.pieces.head;
  for (let n = 1; n < 9; n++) {
    const tx = x + REACH_DX[n], ty = y + REACH_DY[n];
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
    if (head[ty * width + tx] === -1) return true;
  }
  return false;
}

/** Can player p's stock pay for a hand weapon of kind `kind`? */
function canPayWeapon(world, p, kind) {
  const stock = world.stock, base = p * RES_COUNT;
  for (let r = 0; r < RES_COUNT; r++) if (stock[base + r] < WEAPON_COST[kind * RES_COUNT + r]) return false;
  return true;
}

/**
 * After boxNear measured the target: in reach (its footprint is the worker's own tile or one of
 * the 8 around it), start `action` on it; otherwise walk on, toward it (unless on the pacing leg
 * away from trouble).
 */
function approach(world, ws, i, action, target, seek, ticks = HANDOVER_TICKS) {
  if (nearD <= 1) { startAction(ws, i, action, ticks, target); return R_STAND; }
  if (mayLook(ws, i)) aimAt(ws, i, seek, nearY * world.width + nearX, nearX, nearY);
  return R_WALK;
}

/**
 * The tile worker i has just left (the one behind it, opposite its facing) as y * width + x, if
 * a segment of piece kind `kind` may be raised there: inside the map, ground within one level of
 * the worker's feet, no object, no piece in its column, nothing solid where the segment goes,
 * and no worker in that space (or stepping into it). Otherwise -1.
 */
function defenceTile(world, ws, i, kind) {
  const d = ws.dir[i];
  const bx = ws.x[i] - DX[d], by = ws.y[i] - DY[d];
  if (bx < 0 || by < 0 || bx >= world.width || by >= world.height) return -1;
  const t = by * world.width + bx;
  if (world.objectAtTile[t] !== -1 || world.pieces.head[t] !== -1) return -1;
  const base = world.top[t] + 1, sz = KIND_HEIGHT[kind];
  const dz = base - ws.z[i];
  if (dz > 1 || dz < -1 || base + sz > LEVELS) return -1;
  const b = t * LEVELS, cells = world.cells;
  for (let z = base; z < base + sz; z++) if (SOLID[cells[b + z]] === 1) return -1;
  const all = world.workers;
  for (let j = 0; j < all.count; j++) {
    if (all.state[j] === W_NONE || all.inKeep[j] !== 0) continue;
    const here = all.x[j] === bx && all.y[j] === by, into = all.tx[j] === bx && all.ty[j] === by;
    if (!here && !into) continue;
    const zj = here ? all.z[j] : all.tz[j];
    if (zj + 1 >= base && zj < base + sz) return -1;
  }
  return t;
}

/**
 * The tile worker i has just left, as y * width + x, if a moat may be dug there: the worker on
 * the open surface (not underground), the tile inside the map, not road, no object, no piece in
 * its column, ground within one level of the worker's feet with air above it, and its top two
 * cells solid ground that can be dug. Otherwise -1.
 */
function moatTile(world, ws, i) {
  const x = ws.x[i], y = ws.y[i], width = world.width;
  if (ws.z[i] !== world.top[y * width + x] + 1) return -1;
  const d = ws.dir[i];
  const bx = x - DX[d], by = y - DY[d];
  if (bx < 0 || by < 0 || bx >= width || by >= world.height) return -1;
  const t = by * width + bx;
  if ((world.flags[t] & FLAG_PATH) !== 0 || world.objectAtTile[t] !== -1 || world.pieces.head[t] !== -1) return -1;
  const g = world.top[t];
  const dz = g + 1 - ws.z[i];
  if (dz > 1 || dz < -1 || g < 2 || g + 1 >= LEVELS) return -1;
  const b = t * LEVELS, cells = world.cells;
  if (cells[b + g + 1] !== AIR) return -1;
  for (let z = g - 1; z <= g; z++) {
    const m = cells[b + z];
    if (SOLID[m] === 0 || DIG_TICKS[m] === DIG_NEVER) return -1;
  }
  return t;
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
  ws.seekKind[i] = SEEK_NONE; ws.seekAt[i] = -1; ws.aimDir[i] = NO_STEP; ws.seekMiss[i] = -1;
  if (ws.homing[i] === HOME_STEP) ws.homing[i] = 0;
  ws.post[i] = -1;
  ws.crewOf[i] = -1; ws.crewShots[i] = 0; // a crew member whose step ends frees its place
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
  if (list !== LIST_STUCK) { ws.stuckTimer[i] = 0; ws.stuckTile[i] = -1; }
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

/**
 * Is worker i busy with a step of its scroll (not halted, idle, or walking home for any reason
 * but its own Go home step, whose clock runs)? The body's step clock runs exactly then (step.js).
 */
function onStep(ws, i) {
  const why = ws.homeWhy[i];
  return ws.scroll[i] >= 0 && ws.halted[i] === 0 && ws.homing[i] !== HOME_ORDER &&
    ws.idle[i] === 0 && (why === HOME_NONE || why === HOME_GO_STEP);
}

/** For the body: does worker i's step clock run now (see onStep)? */
export function stepClockRuns(world, i) {
  return onStep(world.workers, i);
}

/**
 * For the body (milestone 5a): is worker i busy with a Fight or Guard step? Fighting is then the
 * step itself, so its clock runs and a time limit ends it; any other fight is self-defence.
 */
export function onFightStep(world, i) {
  const ws = world.workers;
  if (!onStep(ws, i)) return false;
  const sc = world.scrolls[ws.scroll[i]];
  const list = ws.list[i], k = ws.step[i];
  return k < sc.len[list] && FIGHTING[sc.steps[stepBase(list, k)]] === 1;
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

/** May worker i look over the area now? Not on the pacing leg that leads away from trouble. */
function mayLook(ws, i) {
  return ws.pacing[i] !== 1;
}

/**
 * A wrong load before Collect or Take: put it down as a pile (as "Drop here" does), then go on
 * with the step. No room for the pile: the step cannot be done.
 */
function unload(world, ws, i) {
  if (freeTile(world, ws, i, ws.loadRes[i], ws.loadAmount[i]) < 0) { stepWhy = WHY_NO_ROOM; return R_CANNOT; }
  startAction(ws, i, ACT_UNLOAD, HANDOVER_TICKS, -1);
  return R_STAND;
}

// ---------------------------------------------------------------------------------------------
// The directives: begin and run, one pair per row of the table
// ---------------------------------------------------------------------------------------------

function noBegin() {}

// A step that sets a new facing starts road following afresh: otherwise a worker told to go
// back the way it came would leave out the road tile straight ahead, as the one it came from.
// "Keep going" (DIR_KEEP) does not turn the worker, so the road it came along stays behind it.
function beginMove(world, ws, i, steps, base) {
  ws.followPath[i] = steps[base + 2];
  const d = steps[base + 1];
  if (d === DIR_KEEP) return;
  ws.dir[i] = d;
  ws.lastStep[i] = NO_STEP;
}

function runMove(world, ws, i, steps, base, sc) {
  const kind = steps[base + 4];
  if (kind === LIMIT_TILES) {
    if (ws.stepTiles[i] < steps[base + 5]) return R_WALK;
    stepWhy = WHY_LIMIT;
    return R_END;
  }
  if (kind === LIMIT_TICKS) return R_WALK;
  // No limit: the step only sets the way to face, so the next step walks that way. The last
  // step of all walks that way for ever.
  return lastToRun(ws, i, sc) ? R_WALK : R_END;
}

/**
 * Go home in a list (jobs and rounds): the worker walks home as at the end of a round, unloads,
 * and the list goes on with the next step (HOME_GO_STEP; see walkHome). Its clock runs on the
 * way, so a time limit can cut the walk short.
 */
function runHome(world, ws, i) {
  startWalkHome(ws, i, HOME_GO_STEP);
  return R_GOTO;
}

function runWait() {
  return R_STAND; // its required time limit ends it
}

/**
 * Collect: a wrong load is put down first; piles first, then natural objects, then cells in reach;
 * else the nearest in its area, walked to; a full load ends the step; nothing left in its area ends
 * the round (0.1.01, below).
 */
function runCollect(world, ws, i, steps, base) {
  const res = steps[base + 1];
  const amount = ws.loadAmount[i];
  if (amount > 0 && ws.loadRes[i] !== res) return unload(world, ws, i);
  if (amount >= LOAD_MAX) { stepWhy = WHY_FULL_LOAD; return R_END; }
  // Piles first (quick to take from), then natural objects, then cells.
  let t = objectInReach(world, ws, i, LOOK_COLLECT, res, true);
  if (t >= 0) { startAction(ws, i, ACT_TAKE_PILE, HANDOVER_TICKS, t); return R_STAND; }
  const tool = TOOL_FOR_RES[res];
  const speed = toolSpeed(ws, i, tool);
  t = objectInReach(world, ws, i, LOOK_COLLECT, res, false);
  if (t >= 0) {
    startAction(ws, i, ACT_GATHER, gatherTicks(1, speed > 1 ? 1 : 0, speed), t);
    return R_STAND;
  }
  t = cellInReach(world, ws, i, res, 0);
  if (t >= 0) {
    const units = LOAD_MAX - amount;
    const helped = speed > 1 ? (ws.toolUses[i] < units ? ws.toolUses[i] : units) : 0;
    startAction(ws, i, ACT_GATHER_CELL, gatherTicks(units, helped, speed), t);
    return R_STAND;
  }
  if (seekObject(world, ws, i, LOOK_COLLECT, res, RESOURCES[res].cells.length > 0)) return R_WALK;
  // 0.1.01 (the owner: "it should always collect until full. If nothing is in the radius of where
  // they are, they return immediately"): nothing of it left in its area. With something in its arms
  // the round ends here and it walks home with it; with nothing, it found nothing: the step cannot
  // be done (the stuck mark, "when stuck" or home and the wait before the next round). Until 0.1.01
  // it walked on, looking, until its time limit (or for ever).
  if (amount > 0) {
    logEvent(world, EV_STEP_END, WHY_NOTHING_NEAR, i, 0, -1, -1, D_COLLECT_ID, 0);
    leaveStep(ws, i); startWalkHome(ws, i, HOME_ROUND); return R_GOTO;
  }
  stepWhy = WHY_NOTHING_NEAR;
  return R_CANNOT;
}

function beginDig(world, ws, i, steps, base) {
  ws.dir[i] = steps[base + 1];
  ws.dig[i] = steps[base + 2];
  ws.lastStep[i] = NO_STEP;
}

function runDig(world, ws, i, steps, base) {
  if (steps[base + 4] === LIMIT_TILES && ws.stepTiles[i] >= steps[base + 5]) { stepWhy = WHY_LIMIT; return R_END; }
  const until = steps[base + 3];
  if (until > 0 && until < MATERIAL_COUNT && cellInReach(world, ws, i, NO_RES, until) >= 0) return R_END;
  return R_WALK;
}

function runTake(world, ws, i, steps, base) {
  const res = steps[base + 1];
  const amount = ws.loadAmount[i];
  if (amount > 0 && ws.loadRes[i] !== res) return unload(world, ws, i);
  if (amount >= LOAD_MAX) return R_END;
  if (!atStore(world, i)) {
    if (mayLook(ws, i)) seekStore(world, ws, i);
    return R_WALK;
  }
  if (world.stock[ws.owner[i] * RES_COUNT + res] <= 0) { stepWhy = WHY_STOCK_NONE; return R_CANNOT; }
  startAction(ws, i, ACT_TAKE, HANDOVER_TICKS, -1);
  return R_STAND;
}

function runDrop(world, ws, i, steps, base) {
  const amount = ws.loadAmount[i];
  if (amount === 0) return R_END;
  if (steps[base + 1] === DROP_HERE) {
    if (freeTile(world, ws, i, ws.loadRes[i], amount) < 0) { stepWhy = WHY_NO_ROOM; return R_CANNOT; }
    startAction(ws, i, ACT_DROP_HERE, HANDOVER_TICKS, -1);
    return R_STAND;
  }
  if (!atStore(world, i)) {
    if (mayLook(ws, i)) seekStore(world, ws, i);
    return R_WALK;
  }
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

/**
 * Build: hand what it carries to a site of that kind of its player in reach that still needs it;
 * else walk toward such a site in the area; else found a new site where it stands.
 */
function runBuild(world, ws, i, steps, base) {
  const kind = steps[base + 1];
  const res = ws.loadRes[i];
  if (ws.loadAmount[i] === 0 || BUILD_COST[kind * RES_COUNT + res] === 0) { stepWhy = WHY_NO_LOAD; return R_CANNOT; }
  const site = objectInReach(world, ws, i, LOOK_SITE, kind, false);
  if (site >= 0) { startAction(ws, i, ACT_BUILD, HANDOVER_TICKS, site); return R_STAND; }
  if (mayLook(ws, i) && seekObject(world, ws, i, LOOK_SITE, kind, false)) return R_WALK;
  const t = freeTile(world, ws, i, NO_RES, 0);
  if (t < 0) { stepWhy = WHY_NO_ROOM; return R_CANNOT; }
  startAction(ws, i, ACT_FOUND, HANDOVER_TICKS, t);
  return R_STAND;
}

/** Smelt iron: at a smelter of its player, smelt while the stock has iron ore and wood. */
function runSmelt(world, ws, i) {
  const smelter = objectInReach(world, ws, i, LOOK_SMELTER, 0, false);
  if (smelter < 0) {
    if (mayLook(ws, i)) seekObject(world, ws, i, LOOK_SMELTER, 0, false);
    return R_WALK;
  }
  const base = ws.owner[i] * RES_COUNT;
  if (world.stock[base + RES_IRON_ORE] < 1 || world.stock[base + RES_WOOD] < 1) { stepWhy = WHY_STOCK_NONE; return R_END; }
  startAction(ws, i, ACT_SMELT, SMELT_TICKS, smelter);
  return R_STAND;
}

/** Make tool: at one of its stores, the best tier of that kind the stock can pay for. */
function runMakeTool(world, ws, i, steps, base) {
  const kind = steps[base + 1];
  if (!atStore(world, i)) {
    if (mayLook(ws, i)) seekStore(world, ws, i);
    return R_WALK;
  }
  const best = bestTier(world, ws.owner[i], kind);
  // A tool of this kind still good (more than half its uses left, and no worse than what the
  // stock could pay for): nothing to do.
  if (ws.toolKind[i] === kind && ws.toolUses[i] * 2 > TIER_DURABILITY[ws.toolTier[i]] &&
    ws.toolTier[i] >= best) { stepWhy = WHY_ALREADY_HOLDS; return R_END; }
  // 0.1.01: holding one of that kind (worn or not) and the stock cannot pay: it goes on with it, so
  // a job that begins with Make tool works round after round.
  if (best < 0 && ws.toolKind[i] === kind && ws.toolUses[i] > 0) { stepWhy = WHY_ALREADY_HOLDS; return R_END; }
  if (best < 0) { stepWhy = WHY_STOCK_NONE; return R_CANNOT; }
  startAction(ws, i, ACT_MAKE_TOOL, HANDOVER_TICKS * 2, -1);
  return R_STAND;
}

/**
 * Build defence: with at least the segment's cost of its material in its arms, raise a palisade
 * or stone wall segment on the tile it has just left (behind it), so that "Move north 1 tile,
 * Build defence, Repeat" leaves a wall behind it and never walls it in.
 */
function runDefend(world, ws, i, steps, base) {
  const kind = DEFENCE_KIND[steps[base + 1]];
  if (ws.loadAmount[i] < pieceCost(kind) || ws.loadRes[i] !== KIND_MATERIAL[kind]) { stepWhy = WHY_NO_LOAD; return R_CANNOT; }
  const t = defenceTile(world, ws, i, kind);
  if (t < 0) { stepWhy = WHY_NO_ROOM; return R_CANNOT; }
  startAction(ws, i, ACT_DEFEND, BUILD_TICKS, t);
  return R_STAND;
}

/**
 * Reinforce castle: with wood or stone in its arms, hand it to the nearest piece of its player
 * made of that, below twice its normal health, walking to it if it is in the area. Ends when the
 * load is used or nothing in the area can take it.
 */
function runReinforce(world, ws, i, steps, base) {
  if (steps[base + 1] === REINFORCE_GROUND) return runPackGround(world, ws, i);
  const res = ws.loadRes[i];
  if (ws.loadAmount[i] === 0 || (res !== RES_WOOD && res !== RES_STONE)) { stepWhy = WHY_NO_LOAD; return R_CANNOT; }
  const s = seekPiece(world, ws, i, FIND_REINFORCE, res, 0);
  if (s < 0) { stepWhy = WHY_NOTHING_TO_DO; return R_END; }
  const pc = world.pieces;
  boxNear(ws, i, pc.x[s], pc.y[s], pc.sx[s], pc.sy[s]);
  return approach(world, ws, i, ACT_REINFORCE, s, SEEK_PIECE);
}

/**
 * Rebuild damage: with wood or stone in its arms, mend the nearest damaged piece of its player
 * made of that (the group named first wins when one is in the area); with none damaged, deliver
 * to the nearest ruin of its player that needs it. Ends when nothing in the area needs it.
 */
function runRebuild(world, ws, i, steps, base) {
  const res = ws.loadRes[i];
  if (ws.loadAmount[i] === 0 || (res !== RES_WOOD && res !== RES_STONE)) { stepWhy = WHY_NO_LOAD; return R_CANNOT; }
  const s = seekPiece(world, ws, i, FIND_REPAIR, res, steps[base + 1]);
  if (s >= 0) {
    const pc = world.pieces;
    boxNear(ws, i, pc.x[s], pc.y[s], pc.sx[s], pc.sy[s]);
    return approach(world, ws, i, ACT_REPAIR, s, SEEK_PIECE);
  }
  const r = seekRuin(world, ws, i, res);
  if (r < 0) { stepWhy = WHY_NOTHING_TO_DO; return R_END; }
  const ru = world.ruins;
  boxNear(ws, i, ru.x[r], ru.y[r], ru.sx[r], ru.sy[r]);
  return approach(world, ws, i, ACT_RUIN, r, SEEK_RUIN);
}

/**
 * Dig moat: on the open surface, dig the tile it has just left two levels down and fill both
 * cells with water, taking the digging time of the two cells (a shovel helps).
 */
function runMoat(world, ws, i) {
  const t = moatTile(world, ws, i);
  if (t < 0) return R_CANNOT;
  const speed = toolSpeed(ws, i, TOOL_SHOVEL);
  const b = t * LEVELS, g = world.top[t];
  let ticks = 0;
  for (let z = g - 1; z <= g; z++) ticks += ((DIG_TICKS[world.cells[b + z]] + speed - 1) / speed) | 0;
  startAction(ws, i, ACT_MOAT, ticks, t);
  return R_STAND;
}

/**
 * Make weapon (milestone 5a), like Make tool: at one of its stores the stock pays and the worker
 * holds a new weapon of exactly the kind named (the old one is thrown away). Already holding that
 * kind or a better one (more damage) with more than half its blows left: nothing to do.
 */
function runMakeWeapon(world, ws, i, steps, base) {
  const kind = steps[base + 1];
  if (!atStore(world, i)) {
    if (mayLook(ws, i)) seekStore(world, ws, i);
    return R_WALK;
  }
  const held = ws.weapon[i];
  const holds = held !== WEAPON_HANDS && WEAPON_DAMAGE[held] >= WEAPON_DAMAGE[kind];
  if (holds && ws.weaponBlows[i] * 2 > WEAPON_BLOWS[held]) { stepWhy = WHY_ALREADY_HOLDS; return R_END; }
  const pay = canPayWeapon(world, ws.owner[i], kind);
  // 0.1.01: holding one that good (worn or not) and the stock cannot pay for a new one: it goes on
  // with what it holds (a job that begins with Make weapon works round after round).
  if (holds && !pay) { stepWhy = WHY_ALREADY_HOLDS; return R_END; }
  if (!pay) { stepWhy = WHY_STOCK_NONE; return R_CANNOT; }
  startAction(ws, i, ACT_MAKE_WEAPON, HANDOVER_TICKS * 2, -1);
  return R_STAND;
}

/**
 * Fight (milestone 5a): the nearest enemy worker in the area becomes its foe, and fight.js does
 * the rest (walks to it, trades blows until one is dead or the foe leaves the area; then this
 * looks again). 0.1.01 (the owner: "guards and fighters can attack and destroy enemy siege
 * weapons"): with no enemy worker in the area it goes for the nearest enemy siege weapon or site
 * there and strikes it as Attack does (see enemyFirst: a worker coming into the area is fought
 * first). Neither in the area: the step ends. On the pacing leg away from trouble it does not
 * look, and walks on.
 */
function runFight(world, ws, i) {
  if (!mayLook(ws, i)) return R_WALK;
  const j = seekEnemy(world, i);
  if (j >= 0) { ws.foe[i] = workerHandle(world, j); return R_STAND; }
  const e = seekEngine(world, ws, i, FIND_ENEMY, 0, 0);
  if (e < 0) return R_END; // nobody left in its area: the plain end of a Fight
  return approach(world, ws, i, ACT_ATTACK_ENGINE, e, SEEK_ENGINE, ATTACK_BLOW_TICKS);
}

/** Guard here: the tile where the step begins is its post. */
function beginGuard(world, ws, i) {
  ws.post[i] = ws.y[i] * world.width + ws.x[i];
}

/**
 * Guard here (milestone 5a): an enemy worker in the area is fought as by Fight; with none, an enemy
 * siege weapon or site in the area is struck until it is destroyed (0.1.01, as by Fight); with
 * neither, the worker walks straight back to its post (no roads) and stands there. 0.1.01 (the
 * owner: "Guards should not pursue beyond their 6-block radius"): only enemies and weapons within
 * SENSE_RADIUS of its post count, and it never follows a foe further than that (fight.js). Never
 * ends by itself (a time limit ends it; the editor gives it 60 seconds).
 */
function runGuard(world, ws, i) {
  if (mayLook(ws, i)) {
    const post = ws.post[i];
    const j = seekEnemy(world, i, post);
    if (j >= 0) { ws.foe[i] = workerHandle(world, j); return R_STAND; }
    const e = seekEngine(world, ws, i, FIND_ENEMY, 0, 0, post);
    if (e >= 0) return approach(world, ws, i, ACT_ATTACK_ENGINE, e, SEEK_ENGINE, ATTACK_BLOW_TICKS);
  }
  const post = ws.post[i], width = world.width;
  const px = post % width, py = (post / width) | 0;
  if (ws.x[i] === px && ws.y[i] === py) return R_STAND;
  if (ws.pacing[i] !== 1) ws.aimDir[i] = compassDir(ws.x[i], ws.y[i], px, py, NO_STEP);
  return R_WALK;
}

/**
 * Attack what (milestone 5a): the nearest enemy piece or hut of that kind in the area; the worker
 * walks up to it and strikes it every ATTACK_BLOW_TICKS (0.1.01; BLOW_TICKS before) with its
 * weapon's damage (a piece at zero health
 * breaks into rubble, a hut or site at zero is removed), then looks again. None in the area: the
 * step ends.
 */
function runAttack(world, ws, i, steps, base) {
  const t = seekAttack(world, ws, i, steps[base + 1]);
  if (t < 0) {
    // 0.1.01: why it found nothing, for the log: only stone pieces about (hands cannot hurt them).
    stepWhy = stoneNear(world, ws, i) ? WHY_HAND_CANNOT : WHY_NOTHING_NEAR;
    return R_END;
  }
  if (targetKind === TARGET_HUT) return approach(world, ws, i, ACT_ATTACK_HUT, t, SEEK_OBJECT, ATTACK_BLOW_TICKS);
  if (targetKind === TARGET_ENGINE) return approach(world, ws, i, ACT_ATTACK_ENGINE, t, SEEK_ENGINE, ATTACK_BLOW_TICKS);
  return approach(world, ws, i, ACT_ATTACK, t, SEEK_PIECE, ATTACK_BLOW_TICKS);
}

/**
 * Reinforce castle, ground (milestone 5b): with stone in its arms, pack the nearest tile that can
 * be packed (seekPackTile), 1 stone a tile, standing beside it HANDOVER_TICKS; on to the next while
 * stone is left. Ends when the stone is used up or nothing in the area is left to pack.
 */
function runPackGround(world, ws, i) {
  if (ws.loadAmount[i] === 0 || ws.loadRes[i] !== RES_STONE) { stepWhy = WHY_NO_LOAD; return R_CANNOT; }
  const t = seekPackTile(world, ws, i);
  if (t < 0) { stepWhy = WHY_NOTHING_TO_DO; return R_END; }
  return approach(world, ws, i, ACT_PACK, t, SEEK_GROUND);
}

/**
 * Assemble siege weapon k: exactly like Build for huts. Hand what it carries to a site of kind k
 * of its player in reach that still needs it; else walk toward such a site in the area; else found
 * a new site where it stands (or the first tile around with no weapon), facing as it faces.
 */
function runAssemble(world, ws, i, steps, base) {
  const kind = steps[base + 1], res = ws.loadRes[i];
  if (ws.loadAmount[i] === 0 || engineCost(kind, res) === 0) { stepWhy = WHY_NO_LOAD; return R_CANNOT; }
  const e = seekEngine(world, ws, i, FIND_SITE, kind, res);
  if (e >= 0 && nearD <= 1) { startAction(ws, i, ACT_ASSEMBLE, HANDOVER_TICKS, e); return R_STAND; }
  if (e >= 0 && mayLook(ws, i)) { aimAt(ws, i, SEEK_ENGINE, nearY * world.width + nearX, nearX, nearY); return R_WALK; }
  const t = engineFreeTile(world, ws, i);
  if (t < 0) { stepWhy = WHY_NO_ROOM; return R_CANNOT; }
  startAction(ws, i, ACT_FOUND_ENGINE, HANDOVER_TICKS, t);
  return R_STAND;
}

/**
 * Make ammunition a: at one of its stores, the stock pays for as many as it can carry (at least
 * one, else it cannot be done) and it carries them as its load. Another load in its arms is put
 * down first, as for Collect; a full load of it already: the step ends.
 */
function runMakeAmmo(world, ws, i, steps, base) {
  const a = steps[base + 1], res = AMMO_RES[a];
  const amount = ws.loadAmount[i];
  if (amount > 0 && ws.loadRes[i] !== res) return unload(world, ws, i);
  if (amount >= LOAD_MAX) { stepWhy = WHY_ALREADY_HOLDS; return R_END; }
  if (!atStore(world, i)) {
    if (mayLook(ws, i)) seekStore(world, ws, i);
    return R_WALK;
  }
  if (ammoAffordable(world, ws.owner[i], a) < 1) {
    // 0.1.01: some of it in its arms already and the stock cannot pay for more: it goes on with it.
    if (amount > 0) { stepWhy = WHY_ALREADY_HOLDS; return R_END; }
    stepWhy = WHY_STOCK_NONE;
    return R_CANNOT;
  }
  startAction(ws, i, ACT_MAKE_AMMO, HANDOVER_TICKS * 2, -1);
  return R_STAND;
}

/**
 * Supply weapon: with shot or fire pots in its arms, the nearest ready weapon of its player in the
 * area with room for them; walk there and hand them over. Nothing of the kind, or no such weapon:
 * it cannot be done.
 */
function runSupply(world, ws, i) {
  const res = ws.loadRes[i];
  if (ws.loadAmount[i] === 0 || (res !== RES_SHOT && res !== RES_FIREPOT)) { stepWhy = WHY_NO_LOAD; return R_CANNOT; }
  const e = seekEngine(world, ws, i, FIND_SUPPLY, 0, res);
  if (e < 0) { stepWhy = WHY_NO_WEAPON; return R_CANNOT; }
  return approach(world, ws, i, ACT_SUPPLY, e, SEEK_ENGINE);
}

/**
 * Carry orders (the runner): the nearest ready weapon of its player in the area; walk there, stand
 * HANDOVER_TICKS, and its three settings become this step's. With none in the area it walks on.
 */
function runOrders(world, ws, i) {
  const e = seekEngine(world, ws, i, FIND_ORDERS, 0, 0);
  if (e < 0) return R_WALK;
  return approach(world, ws, i, ACT_ORDERS, e, SEEK_ENGINE);
}

/**
 * Fire siege weapon [shots]: the nearest ready weapon of its player in the area that still lacks
 * crew; walk there and become one of its crew, standing beside it (stepEngines fires it). Ends
 * when the shots fired while it served reach the count (0: no count), when the weapon has no
 * ammunition for a shot, or when the weapon is gone. With no such weapon in the area it walks on.
 */
function runFire(world, ws, i, steps, base) {
  const count = steps[base + 1];
  const en = world.engines;
  let e = ws.crewOf[i];
  if (e === CREW_GONE) { ws.crewOf[i] = -1; return R_END; }
  if (count > 0 && ws.crewShots[i] >= count) { ws.crewOf[i] = -1; return R_END; }
  if (e >= 0) {
    if (e >= en.count || en.state[e] !== ENGINE_READY) { ws.crewOf[i] = -1; return R_END; }
    if (!engineArmed(world, e)) { ws.crewOf[i] = -1; return R_END; }
    if (engineInReach(world, ws, i, e)) return R_STAND;
    ws.crewOf[i] = -1; // carried away from it: its place is free, it looks again
  }
  e = seekEngine(world, ws, i, FIND_CREW, 0, 0);
  if (e < 0) return R_WALK;
  if (nearD <= 1) {
    if (!engineArmed(world, e)) return R_END;
    ws.crewOf[i] = e;
    en.crew[e]++;
    return R_STAND;
  }
  if (mayLook(ws, i)) aimAt(ws, i, SEEK_ENGINE, nearY * world.width + nearX, nearX, nearY);
  return R_WALK;
}

/**
 * Shoot from the keep (0.1.01, archers.js): away from home, or carrying something, the worker walks
 * home as Go home does (HOME_GO_STEP; arriving, it unloads and this step runs again instead of the
 * next). At home it goes into its own keep if the keep stands and has room for it (ARCHERS_MAX):
 * from then on it is off the map and keepTurn runs it. No keep, a fallen one or a full one: the step
 * cannot be done (it gives its round up, waits at home, and tries again).
 */
function runKeepArcher(world, ws, i) {
  const c = castleOf(world, ws.owner[i]);
  if (c !== null && (ws.loadAmount[i] > 0 || !nearPlace(world, ws, i, c.gateX, c.gateY))) {
    startWalkHome(ws, i, HOME_GO_STEP);
    return R_GOTO;
  }
  const k = castleIndexOf(world, ws.owner[i]);
  if (k < 0 || !keepStands(world, k)) { stepWhy = WHY_NO_KEEP; return R_CANNOT; }
  if (archersIn(world, k) >= ARCHERS_MAX) { stepWhy = WHY_KEEP_FULL; return R_CANNOT; }
  enterKeep(world, i, k);
  return R_STAND;
}

const FUNCTIONS = {
  move: [beginMove, runMove],
  home: [noBegin, runHome],
  wait: [noBegin, runWait],
  collect: [noBegin, runCollect],
  dig: [beginDig, runDig],
  take: [noBegin, runTake],
  drop: [noBegin, runDrop],
  repeat: [noBegin, runRepeat],
  build: [noBegin, runBuild],
  smelt: [noBegin, runSmelt],
  tool: [noBegin, runMakeTool],
  defence: [noBegin, runDefend],
  reinforce: [noBegin, runReinforce],
  rebuild: [noBegin, runRebuild],
  moat: [noBegin, runMoat],
  weapon: [noBegin, runMakeWeapon],
  fight: [noBegin, runFight],
  guard: [beginGuard, runGuard],
  attack: [noBegin, runAttack],
  assemble: [noBegin, runAssemble],
  ammo: [noBegin, runMakeAmmo],
  supply: [noBegin, runSupply],
  orders: [noBegin, runOrders],
  fire: [noBegin, runFire],
  keeparcher: [noBegin, runKeepArcher],
};
const BEGIN = DIRECTIVES.map((row) => FUNCTIONS[row.key][0]);
const RUN = DIRECTIVES.map((row) => FUNCTIONS[row.key][1]);

// ---------------------------------------------------------------------------------------------
// Standing actions
// ---------------------------------------------------------------------------------------------

/** Puts worker i's load down as a pile at the place freeTile gives. Returns false if no room. */
function putDownLoad(world, ws, i) {
  const amount = ws.loadAmount[i];
  if (amount === 0) return true;
  const t = freeTile(world, ws, i, ws.loadRes[i], amount);
  if (t < 0) return false;
  const slot = world.objectAtTile[t];
  if (slot >= 0) setObjectAmount(world, slot, world.objects.amount[slot] + amount);
  else addObject(world, OBJ_PILE, t % world.width, (t / world.width) | 0, amount, ws.loadRes[i]);
  ws.loadAmount[i] = 0;
  ws.loadRes[i] = 0;
  return true;
}

/**
 * Hands what worker i carries to the site in `slot`: as much as the site still needs of it (the
 * rest stays in its arms). A site with everything delivered becomes the building.
 */
function deliver(world, ws, i, slot) {
  const objects = world.objects;
  const kind = objects.kind[slot], res = ws.loadRes[i];
  const k = slot * RES_COUNT + res;
  const need = BUILD_COST[kind * RES_COUNT + res] - objects.got[k];
  const n = need < ws.loadAmount[i] ? need : ws.loadAmount[i];
  if (n <= 0) return;
  setObjectGot(world, slot, res, objects.got[k] + n);
  ws.loadAmount[i] -= n;
  if (ws.loadAmount[i] === 0) ws.loadRes[i] = 0;
  for (let r = 0; r < RES_COUNT; r++) {
    if (objects.got[slot * RES_COUNT + r] < BUILD_COST[kind * RES_COUNT + r]) return;
  }
  // Complete: the site becomes the building; a storage hut becomes one of the owner's stores.
  for (let r = 0; r < RES_COUNT; r++) setObjectGot(world, slot, r, 0);
  setObjectType(world, slot, BUILD_TYPE[kind]);
  if (BUILD_STORE[kind] === 1) addStore(world, objects.variant[slot], objects.x[slot], objects.y[slot]);
}

/**
 * A standing action has run its time: does what it was for. Returns true if that ends the step
 * (a handover at a store, a load put down, a delivery to a site, a tool made); gathering,
 * smelting and unloading do not (the step looks again). Whatever it worked on may have changed
 * meanwhile (a tree used up by another worker, a blast), so everything is checked again.
 */
function finishAction(world, ws, i, sc) {
  const action = ws.action[i], target = ws.actTarget[i];
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  if (sc === null) return false;
  if (action === ACT_UNLOAD) { putDownLoad(world, ws, i); return false; }
  const arg = sc.steps[stepBase(ws.list[i], ws.step[i]) + 1];
  const res = arg;
  const amount = ws.loadAmount[i];
  const room = amount === 0 || ws.loadRes[i] === res ? LOAD_MAX - amount : 0;
  const objects = world.objects;
  const p = ws.owner[i], base = p * RES_COUNT;
  switch (action) {
    case ACT_GATHER: {
      if (room <= 0 || target >= objects.count || OBJ_RES[objects.type[target]] !== res ||
        objects.amount[target] === 0) return false;
      wearTool(ws, i, TOOL_FOR_RES[res], 1);
      ws.loadRes[i] = res;
      ws.loadAmount[i] = amount + 1;
      const left = objects.amount[target] - 1;
      // Economy that lasts: an object that regrows (crops, bushes) stands empty instead of going.
      if (left > 0 || OBJ_REGROWS[objects.type[target]] === 1) setObjectAmount(world, target, left);
      else if (OBJ_USED_UP[objects.type[target]] !== 0) {
        setObjectAmount(world, target, 0);
        setObjectType(world, target, OBJ_USED_UP[objects.type[target]]);
      } else removeObject(world, target);
      return false;
    }
    case ACT_TAKE_PILE: {
      if (room <= 0 || target >= objects.count || objects.type[target] !== OBJ_PILE ||
        objects.variant[target] !== res || objects.amount[target] === 0) return false;
      const n = room < objects.amount[target] ? room : objects.amount[target];
      ws.loadRes[i] = res;
      ws.loadAmount[i] = amount + n;
      if (objects.amount[target] > n) setObjectAmount(world, target, objects.amount[target] - n);
      else removeObject(world, target);
      return false;
    }
    case ACT_GATHER_CELL: {
      if (room <= 0 || CELL_RES[world.cells[target]] !== res) return false;
      const column = (target / LEVELS) | 0;
      const z = target - column * LEVELS;
      const y = (column / world.width) | 0;
      const x = column - y * world.width;
      setCell(world, x, y, z, AIR);
      dropUnsupported(world, x, y, i);
      wearTool(ws, i, TOOL_FOR_RES[res], room);
      ws.loadRes[i] = res;
      ws.loadAmount[i] = LOAD_MAX;
      return false;
    }
    case ACT_TAKE: {
      const n = room < world.stock[base + res] ? room : world.stock[base + res];
      if (n <= 0) return false;
      world.stock[base + res] -= n;
      ws.loadRes[i] = res;
      ws.loadAmount[i] = amount + n;
      return true;
    }
    case ACT_DROP:
      if (amount > 0) world.stock[base + ws.loadRes[i]] += amount;
      ws.loadAmount[i] = 0;
      ws.loadRes[i] = 0;
      return true;
    case ACT_DROP_HERE:
      return putDownLoad(world, ws, i);
    case ACT_BUILD: {
      // The site may have been finished or destroyed meanwhile, or need no more of this.
      if (target >= objects.count || !objectMatches(world, target, LOOK_SITE, arg, p, ws.loadRes[i]) ||
        amount === 0) return false;
      deliver(world, ws, i, target);
      return true;
    }
    case ACT_FOUND: {
      if (amount === 0 || BUILD_COST[arg * RES_COUNT + ws.loadRes[i]] === 0) return false;
      if (world.objectAtTile[target] >= 0) return false; // somebody put something there first
      const dz = world.top[target] + 1 - ws.z[i];
      if (dz > 1 || dz < -1) return false;
      const slot = addObject(world, OBJ_SITE, target % world.width, (target / world.width) | 0, 0, p, arg);
      if (slot < 0) return false;
      deliver(world, ws, i, slot);
      return true;
    }
    case ACT_SMELT:
      if (target < objects.count && objects.type[target] === OBJ_SMELTER &&
        world.stock[base + RES_IRON_ORE] >= 1 && world.stock[base + RES_WOOD] >= 1) {
        world.stock[base + RES_IRON_ORE]--;
        world.stock[base + RES_WOOD]--;
        world.stock[base + RES_IRON]++;
      }
      return false;
    case ACT_MAKE_TOOL: {
      const tier = bestTier(world, p, arg);
      if (tier < 0) return false;
      for (let r = 0; r < RES_COUNT; r++) world.stock[base + r] -= TIER_COST[tier * RES_COUNT + r];
      ws.toolKind[i] = arg;
      ws.toolTier[i] = tier;
      ws.toolUses[i] = TIER_DURABILITY[tier];
      return true;
    }
    case ACT_DEFEND: {
      // Everything is checked again: the load, and the tile behind (somebody may have stepped in).
      const kind = DEFENCE_KIND[arg], cost = pieceCost(kind);
      if (amount < cost || ws.loadRes[i] !== KIND_MATERIAL[kind]) return false;
      if (defenceTile(world, ws, i, kind) !== target) return false;
      const width = world.width;
      if (addPiece(world, kind, p, target % width, (target / width) | 0, world.top[target] + 1, false, NO_CASTLE) < 0) return false;
      ws.loadAmount[i] = amount - cost;
      if (ws.loadAmount[i] === 0) ws.loadRes[i] = 0;
      return true;
    }
    case ACT_REINFORCE:
    case ACT_REPAIR: {
      const pc = world.pieces;
      if (amount === 0 || target >= pc.count || pc.state[target] !== P_STANDING || pc.owner[target] !== p ||
        pc.material[target] !== ws.loadRes[i]) return false;
      const per = action === ACT_REINFORCE ? REINFORCE_HEALTH : REPAIR_HEALTH;
      const limit = action === ACT_REINFORCE ? 2 * pc.full[target] : pc.full[target];
      const room = limit - pc.health[target];
      if (room <= 0) return false;
      let units = ((room + per - 1) / per) | 0;
      if (units > amount) units = amount;
      const health = pc.health[target] + units * per;
      pc.health[target] = health < limit ? health : limit;
      // Stone given to a keep enlarges its castle (more workers: pieces.js, workerCapOf).
      if (action === ACT_REINFORCE && pc.kind[target] === PIECE_KEEP && ws.loadRes[i] === RES_STONE) {
        const castles = world.castles;
        for (let k = 0; k < castles.length; k++) if (castles[k].keep === target) castles[k].keepStone += units;
      }
      ws.loadAmount[i] = amount - units;
      if (ws.loadAmount[i] > 0) return false; // the rest goes to the next piece that can take it
      ws.loadRes[i] = 0;
      return true;
    }
    case ACT_RUIN: {
      const ru = world.ruins;
      if (amount === 0 || target >= ru.count || ru.used[target] === 0 || ru.owner[target] !== p ||
        KIND_MATERIAL[ru.kind[target]] !== ws.loadRes[i]) return false;
      const units = deliverToRuin(world, target, amount);
      ws.loadAmount[i] = amount - units;
      if (ws.loadAmount[i] > 0) return false;
      ws.loadRes[i] = 0;
      return true;
    }
    case ACT_MOAT: {
      if (moatTile(world, ws, i) !== target) return false;
      const width = world.width;
      const x = target % width, y = (target / width) | 0, g = world.top[target];
      setCell(world, x, y, g, WATER);
      setCell(world, x, y, g - 1, WATER);
      clearPath(world, x, y);
      wearTool(ws, i, TOOL_SHOVEL, 2);
      // Workers already stepped this tick standing there now stand in water over nothing.
      dropUnsupported(world, x, y, i);
      return true;
    }
    case ACT_MAKE_WEAPON: {
      if (!canPayWeapon(world, p, arg)) return false;
      for (let r = 0; r < RES_COUNT; r++) world.stock[base + r] -= WEAPON_COST[arg * RES_COUNT + r];
      ws.weapon[i] = arg;
      ws.weaponBlows[i] = WEAPON_BLOWS[arg];
      return true;
    }
    case ACT_ATTACK: {
      // The piece may have broken, fallen or been taken over meanwhile, or be out of reach now.
      const pc = world.pieces;
      if (target >= pc.count || pc.state[target] !== P_STANDING || pc.owner[target] === p) return false;
      boxNear(ws, i, pc.x[target], pc.y[target], pc.sx[target], pc.sy[target]);
      if (nearD > 1 || !levelsFit(ws.z[i], pc.z[target], pc.sz[target])) return false;
      if (HAND_MATERIAL[pc.material[target]] === 0) return false;
      // Against a wooden piece a blow takes the weapon's pieceDamage, but only one blow in
      // pieceEvery lands (bare hands: every fourth).
      const w = ws.weapon[i], every = WEAPON_PIECE_EVERY[w];
      wearWeapon(ws, i);
      if (every > 1) {
        if (ws.handBlows[i] + 1 < every) { ws.handBlows[i]++; return false; }
        ws.handBlows[i] = 0;
      }
      damagePiece(world, target, WEAPON_PIECE_DAMAGE[w]);
      return false; // the step looks again: the next blow, or the next thing
    }
    case ACT_ATTACK_HUT: {
      if (target >= objects.count || !enemyHut(world, target, p)) return false;
      const ox = objects.x[target] - ws.x[i], oy = objects.y[target] - ws.y[i];
      if (ox > 1 || ox < -1 || oy > 1 || oy < -1) return false;
      const dz = world.top[objects.y[target] * world.width + objects.x[target]] + 1 - ws.z[i];
      if (dz > 1 || dz < -1) return false;
      const damage = WEAPON_DAMAGE[ws.weapon[i]];
      wearWeapon(ws, i);
      damageObject(world, target, damage);
      return false;
    }
    // Milestone 5b.
    case ACT_ATTACK_ENGINE: {
      const en = world.engines;
      if (target >= en.count || en.state[target] === ENGINE_NONE || en.owner[target] === p ||
        !engineInReach(world, ws, i, target)) return false;
      const damage = WEAPON_DAMAGE[ws.weapon[i]];
      wearWeapon(ws, i);
      damageEngine(world, target, damage);
      return false;
    }
    case ACT_ASSEMBLE: {
      const en = world.engines, res = ws.loadRes[i];
      if (amount === 0 || target >= en.count || en.owner[target] !== p || en.kind[target] !== arg ||
        !engineNeeds(world, target, res) || !engineInReach(world, ws, i, target)) return false;
      ws.loadAmount[i] = amount - deliverToEngine(world, target, res, amount);
      if (ws.loadAmount[i] === 0) ws.loadRes[i] = 0;
      return true;
    }
    case ACT_FOUND_ENGINE: {
      const res = ws.loadRes[i];
      if (amount === 0 || engineCost(arg, res) === 0 || world.engines.atTile[target] !== -1) return false;
      const dz = world.top[target] + 1 - ws.z[i];
      if (dz > 1 || dz < -1) return false;
      const width = world.width;
      const e = addEngineSite(world, arg, p, target % width, (target / width) | 0, ws.dir[i]);
      if (e < 0) return false;
      ws.loadAmount[i] = amount - deliverToEngine(world, e, res, amount);
      if (ws.loadAmount[i] === 0) ws.loadRes[i] = 0;
      return true;
    }
    case ACT_MAKE_AMMO: {
      const res = AMMO_RES[arg];
      const left = amount === 0 || ws.loadRes[i] === res ? LOAD_MAX - amount : 0;
      const can = ammoAffordable(world, p, arg);
      const n = left < can ? left : can;
      if (n < 1) return false;
      for (let r = 0; r < RES_COUNT; r++) world.stock[base + r] -= n * AMMO_COST[arg * RES_COUNT + r];
      ws.loadRes[i] = res;
      ws.loadAmount[i] = amount + n;
      return true;
    }
    case ACT_SUPPLY: {
      const en = world.engines, res = ws.loadRes[i];
      if (amount === 0 || target >= en.count || en.owner[target] !== p || !engineInReach(world, ws, i, target)) return false;
      const n = supplyEngine(world, target, res, amount);
      if (n === 0) return false;
      ws.loadAmount[i] = amount - n;
      if (ws.loadAmount[i] > 0) return false; // the rest to the next weapon with room
      ws.loadRes[i] = 0;
      return true;
    }
    case ACT_ORDERS: {
      const en = world.engines;
      if (target >= en.count || en.state[target] !== ENGINE_READY || en.owner[target] !== p ||
        !engineInReach(world, ws, i, target)) return false;
      const sb = stepBase(ws.list[i], ws.step[i]);
      setEngineOrders(world, target, sc.steps[sb + 1], sc.steps[sb + 2], sc.steps[sb + 3]);
      return true;
    }
    case ACT_PACK: {
      if (amount === 0 || ws.loadRes[i] !== RES_STONE) return false;
      const width = world.width, tx = target % width, ty = (target / width) | 0;
      const dx = tx - ws.x[i], dy = ty - ws.y[i];
      if (dx > 1 || dx < -1 || dy > 1 || dy < -1) return false;
      const g = groundOf(world, target);
      if (!packable(world, target, g) || g + 1 - ws.z[i] > 1 || g + 1 - ws.z[i] < -1) return false;
      setCell(world, tx, ty, g, PACKED_ROCK);
      if (g - 1 >= 1 && SOFT_GROUND[world.cells[target * LEVELS + g - 1]] === 1) setCell(world, tx, ty, g - 1, PACKED_ROCK);
      ws.loadAmount[i] = amount - 1;
      if (ws.loadAmount[i] > 0) return false; // on to the next tile
      ws.loadRes[i] = 0;
      return true;
    }
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Walking home, arriving, demand (jobs and rounds, 2026-12-04)
// ---------------------------------------------------------------------------------------------

/** Worker i sets off home, for reason `why` (HOME_*). Its step is put aside (not cleared). */
function startWalkHome(ws, i, why) {
  ws.homeWhy[i] = why;
  ws.homing[i] = why === HOME_ORDERED ? HOME_ORDER : HOME_STEP;
  ws.homeCompass[i] = 0;
  ws.pacing[i] = 0;
  ws.idle[i] = 0;
  ws.homeward[i] = why === HOME_JOBLESS ? 1 : 0;
}

/** Is worker i at home (a player with no castle has no home: anywhere counts)? */
function homeHere(world, ws, i) {
  const c = castleOf(world, ws.owner[i]);
  return c === null || nearPlace(world, ws, i, c.gateX, c.gateY);
}

/**
 * A round starts at home: the main list from its first step, every Repeat counter cleared, no
 * road following, facing out of the castle (from the keep toward the home tile), so that every
 * round begins the same way whatever the walk home left it facing.
 */
function startRound(world, ws, i) {
  enterStep(ws, i, LIST_MAIN, 0);
  ws.stuckTile[i] = -1;
  logEvent(world, EV_ROUND, WHY_NONE, i, 0, -1, -1, 0, 0);
  ws.repeat.fill(0, i * REPEAT_SLOTS, (i + 1) * REPEAT_SLOTS);
  ws.resumeStep[i] = 0;
  ws.resumeList[i] = LIST_MAIN;
  ws.followPath[i] = 0;
  ws.lastStep[i] = NO_STEP;
  const c = castleOf(world, ws.owner[i]);
  if (c !== null) ws.dir[i] = compassDir(c.x, c.y, c.gateX, c.gateY, ws.dir[i]);
}

/** Worker i moves from its scroll to the scroll in `slot` (follower counts kept right). */
function switchScroll(world, i, slot, why = WHY_SHARES) {
  const ws = world.workers;
  const old = ws.scroll[i];
  logEvent(world, EV_JOB, why, i, 0, -1, -1, old >= 0 ? world.scrolls[old].id : -1, world.scrolls[slot].id);
  holdScroll(world, slot);
  if (old >= 0) releaseScroll(world, old);
  ws.scroll[i] = slot;
}

/** Worker i, at home with nothing to do, takes the job in `slot` and starts its first round. */
function takeJob(world, i, slot) {
  const ws = world.workers;
  switchScroll(world, i, slot, WHY_NEW_JOB);
  ws.idle[i] = 0;
  ws.homeward[i] = 0;
  ws.homeWhy[i] = HOME_NONE;
  ws.stuckTimer[i] = 0;
  startRound(world, ws, i);
}

/**
 * Player p's managed job (a named scroll with want > 0, not `except`) with the smallest share of
 * its wanted number (followers / want, compared by cross-multiplying; ties to the lower id), or -1.
 */
function shortestJob(world, p, except) {
  const scrolls = world.scrolls;
  let best = -1, bf = 0, bw = 1, bid = 0;
  for (let s = 0; s < scrolls.length; s++) {
    const rec = scrolls[s];
    if (rec === null || rec.owner !== p || rec.custom || rec.want <= 0 || s === except) continue;
    const f = rec.followers, w = rec.want;
    const a = f * bw, b = bf * w;
    if (best < 0 || a < b || (a === b && rec.id < bid)) { best = s; bf = f; bw = w; bid = rec.id; }
  }
  return best;
}

/**
 * The job a worker of player p with no scroll takes at home: the managed job shortest of workers
 * by share (even if all are full), else the gate's scroll, else none (-1).
 */
function jobFor(world, p) {
  const s = shortestJob(world, p, -1);
  return s >= 0 ? s : gateSlot(world, p);
}

/**
 * Demand, when worker i arrives home at the end of a round: on a managed job S it changes to the
 * managed job J with the smallest share, if that does not overshoot
 * ((f_J + 1) * want_S <= (f_S - 1) * want_J), or whenever such a J exists when want_S is 0. The
 * caller starts the round (of whichever job it now has).
 */
function changeJob(world, i) {
  const ws = world.workers;
  const s = ws.scroll[i];
  if (s < 0) return;
  const rec = world.scrolls[s];
  if (rec.custom || rec.want < 0) return;
  const j = shortestJob(world, rec.owner, s);
  if (j < 0) return;
  const to = world.scrolls[j];
  if (rec.want === 0 || (to.followers + 1) * rec.want <= (rec.followers - 1) * to.want) switchScroll(world, i, j);
}

/**
 * Worker i walking home: one step of the way (R_WALK: retracing its trail, last step first; with
 * the trail used up, by compass toward the home tile, following roads; on the pacing leg away from
 * a barrier, straight on), or, at home, the arrival (see arrive).
 */
function walkHome(world, ws, i) {
  const c = castleOf(world, ws.owner[i]);
  if (c === null || nearPlace(world, ws, i, c.gateX, c.gateY)) return arrive(world, ws, i, c);
  if (ws.pacing[i] !== 1) {
    if (ws.homeCompass[i] === 0 && ws.trailLen[i] > 0) {
      const d = OPPOSITE[trailLast(ws, i)];
      ws.dir[i] = d;
      ws.aimDir[i] = d;      // exactly that step: no roads
    } else {
      ws.homeCompass[i] = 1; // from here on by compass, and nothing more is remembered
      ws.dir[i] = compassDir(ws.x[i], ws.y[i], c.gateX, c.gateY, ws.dir[i]);
    }
  }
  ws.moving[i] = 1;
  return R_WALK;
}

/**
 * Worker i is home. What it carries goes into the stock first (a standing action; none without a
 * castle). Then its trail is forgotten and it goes on by the reason it walked home. Returns
 * R_STAND (it stands: unloading, waiting, halted, idle) or R_END (it goes on with its list).
 */
function arrive(world, ws, i, c) {
  if (c !== null && ws.loadAmount[i] > 0) { startAction(ws, i, ACT_UNLOAD_HOME, HANDOVER_TICKS, -1); return R_STAND; }
  clearTrail(ws, i);
  ws.pacing[i] = 0;
  ws.homeCompass[i] = 0;
  ws.homing[i] = 0;
  ws.homeward[i] = 0;
  const why = ws.homeWhy[i];
  logEvent(world, EV_HOME, HOME_REASON[why], i, 0, -1, -1, why, 0);
  ws.homeWhy[i] = HOME_NONE;
  switch (why) {
    case HOME_ORDERED:
      // Halted at home; on Resume its round starts afresh (a round starts at home).
      ws.halted[i] = 1;
      if (ws.scroll[i] >= 0) startRound(world, ws, i);
      return R_STAND;
    case HOME_GO_STEP:
      // Shoot from the keep walks home this way too; at home that step goes on (into the keep).
      if (currentDirective(world, ws, i) !== D_KEEP_ARCHER) finishStep(ws, i);
      return R_END;
    case HOME_GAVE_UP:
      changeJob(world, i);
      // falls through: it waits before it tries again
    case HOME_RETRY:
      ws.homeWhy[i] = HOME_RETRY;
      startAction(ws, i, ACT_ROUND_WAIT, ROUND_RETRY_TICKS, -1);
      return R_STAND;
    case HOME_ROUND: {
      changeJob(world, i);
      startRound(world, ws, i);
      // A job with nothing in it ends its round at once: one round a tick, not MAX_STEPS.
      const sc = world.scrolls[ws.scroll[i]];
      return sc.len[LIST_MAIN] === 0 && sc.len[LIST_DONE] === 0 ? R_STAND : R_END;
    }
    case HOME_JOBLESS: {
      const slot = jobFor(world, ws.owner[i]);
      if (slot < 0) { ws.idle[i] = 1; return R_STAND; }
      takeJob(world, i, slot);
      return R_END;
    }
    default: // HOME_NEW_JOB
      startRound(world, ws, i);
      return R_END;
  }
}

/** The directive of worker i's current step, or -1 (no scroll, or past the end of its list). */
function currentDirective(world, ws, i) {
  const s = ws.scroll[i];
  if (s < 0) return -1;
  const sc = world.scrolls[s];
  const list = ws.list[i], k = ws.step[i];
  return k < sc.len[list] ? sc.steps[stepBase(list, k)] : -1;
}

// The reason an arrival home is logged with, by homeWhy (HOME_*).
const HOME_REASON = Uint8Array.of(WHY_NONE, WHY_ROUND_END, WHY_GAVE_UP, WHY_ORDER, WHY_NEW_JOB, WHY_DONE,
  WHY_NO_JOB, WHY_GAVE_UP);

/** A standing action of the walk home has run its time. */
function finishHomeAction(world, ws, i) {
  const action = ws.action[i];
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  if (action === ACT_UNLOAD_HOME) {
    const amount = ws.loadAmount[i];
    if (amount > 0) {
      world.stock[ws.owner[i] * RES_COUNT + ws.loadRes[i]] += amount;
      logEvent(world, EV_UNLOAD, WHY_NONE, i, 0, -1, -1, ws.loadRes[i], amount);
    }
    ws.loadAmount[i] = 0;
    ws.loadRes[i] = 0;
    return; // the arrival goes on (walkHome finds it home)
  }
  // ACT_ROUND_WAIT: the wait after giving up is over; the round starts again.
  ws.homeWhy[i] = HOME_NONE;
  startRound(world, ws, i);
}

// ---------------------------------------------------------------------------------------------
// Thinking
// ---------------------------------------------------------------------------------------------

/**
 * Trouble (blocked, or the step cannot be done). Walking home: it paces (blocked, it turns around).
 * In the main or "when complete" list with a "when stuck" list: that list runs, and the step is
 * tried again afterwards. Otherwise it gives its round up and walks home.
 */
function trouble(world, ws, i, sc, blocked) {
  // 0.1.01 (the owner's raiders that turned round at the enemy door): a Move that cannot go on is
  // over, not failed. The step ends and the list goes on (the last step: the round ends and it
  // walks home); no stuck mark, but the reason is kept as its last trouble and logged.
  if (blocked && sc !== null && ws.homeWhy[i] === HOME_NONE && currentDirective(world, ws, i) === D_MOVE) {
    noteTrouble(world, i, EV_STEP_END, ws.blockWhy[i] || WHY_BLOCKED, D_MOVE);
    finishStep(ws, i);
    return;
  }
  ws.stuckTimer[i] = STUCK_SHOW;
  const why = blocked ? (ws.blockWhy[i] || WHY_BLOCKED) : (stepWhy || WHY_CANNOT);
  if (ws.homeWhy[i] !== HOME_NONE || sc === null) {
    if (blocked) {
      turnAround(ws, i);
      ws.pacing[i] = ws.pacing[i] === 1 ? 2 : 1;
    } else {
      ws.pacing[i] = 1;
    }
    return;
  }
  const list = ws.list[i];
  const here = ws.y[i] * world.width + ws.x[i];
  // 0.1.01: "when stuck" must not spin. The step it ran "when stuck" for failing again on the very
  // tile where it failed before (the list achieved nothing) gives the round up, as with no list.
  const again = ws.stuckTile[i] === here && ws.resumeList[i] === list && ws.resumeStep[i] === ws.step[i];
  if (list !== LIST_STUCK && sc.len[LIST_STUCK] > 0 && !again) {
    noteTrouble(world, i, EV_STEP_END, why, currentDirective(world, ws, i));
    ws.resumeList[i] = list;
    ws.resumeStep[i] = ws.step[i];
    ws.stuckTile[i] = here;
    enterList(ws, i, LIST_STUCK);
    return;
  }
  noteTrouble(world, i, EV_GAVE_UP, why, currentDirective(world, ws, i));
  ws.stuckTile[i] = -1;
  leaveStep(ws, i);
  startWalkHome(ws, i, HOME_GAVE_UP);
}

/**
 * Runs steps (and the walk home) until the worker walks or stands, at most MAX_STEPS step-ends in
 * all (`ends` already used); after that it stands until the next tick.
 */
function evaluate(world, ws, i, ends) {
  for (;;) {
    if (ends >= MAX_STEPS) return;
    if (ws.homeWhy[i] !== HOME_NONE) {
      if (walkHome(world, ws, i) !== R_END) return;
      ends++;
      continue;
    }
    const s = ws.scroll[i];
    if (s === SCROLL_RAW) return;
    if (s < 0) {
      // No scroll: home first; at home a job (demand, the gate's scroll), else wait there.
      if (ws.idle[i] === 0 || !homeHere(world, ws, i)) { startWalkHome(ws, i, HOME_JOBLESS); continue; }
      const slot = jobFor(world, ws.owner[i]);
      if (slot < 0) return;
      takeJob(world, i, slot);
      ends++;
      continue;
    }
    const sc = world.scrolls[s];
    const list = ws.list[i], k = ws.step[i];
    if (k >= sc.len[list]) {
      // The end of a list: "when stuck" goes back to the step it came from, main goes on to
      // "when complete" (if the scroll has one); after that the round is over: home.
      if (list === LIST_STUCK) { enterStep(ws, i, ws.resumeList[i], ws.resumeStep[i]); ends++; continue; }
      if (list === LIST_MAIN && sc.len[LIST_DONE] > 0) { enterList(ws, i, LIST_DONE); ends++; continue; }
      startWalkHome(ws, i, HOME_ROUND);
      ends++;
      continue;
    }
    const steps = sc.steps, base = stepBase(list, k), d = steps[base];
    if (ws.stepBegun[i] === 0) { ws.stepBegun[i] = 1; BEGIN[d](world, ws, i, steps, base); }
    if (steps[base + 4] === LIMIT_TICKS && ws.stepTicks[i] >= steps[base + 5]) {
      logEvent(world, EV_STEP_END, WHY_LIMIT, i, 0, -1, -1, d, 0);
      finishStep(ws, i); ends++; continue;
    }
    stepWhy = 0;
    const r = RUN[d](world, ws, i, steps, base, sc);
    if (r === R_WALK) { ws.moving[i] = 1; return; }
    if (r === R_STAND) return;
    if (r === R_END) {
      const why = stepWhy || WHY_DONE;
      if (NOTHING_DONE[why] === 1) noteTrouble(world, i, EV_STEP_END, why, d);
      else logEvent(world, EV_STEP_END, why, i, 0, -1, -1, d, 0);
      finishStep(ws, i); ends++; continue;
    }
    if (r === R_GOTO) { ends++; continue; }
    // R_CANNOT: "when stuck" if the scroll has one, otherwise the round is given up.
    if (stepWhy === 0) stepWhy = WHY_CANNOT;
    trouble(world, ws, i, sc, false);
    ends++;
  }
}

/**
 * Is worker i, busy striking a siege weapon, on a Fight or Guard step with an enemy worker now in
 * its area (enemy workers come first)? Only workers striking a weapon pay for the look.
 */
function enemyFirst(world, ws, i, sc) {
  if (sc === null || ws.homeWhy[i] !== HOME_NONE || ws.pacing[i] === 1) return false;
  const list = ws.list[i], k = ws.step[i];
  if (k >= sc.len[list] || FIGHTING[sc.steps[stepBase(list, k)]] !== 1) return false;
  return seekEnemy(world, i, ws.post[i]) >= 0;
}

/**
 * The brain of worker i, called by the body whenever the worker stands on a tile and is about
 * to decide its next move (only for workers with a brain: any but SCROLL_RAW, and raw ones
 * halted or sent home). Sets dir, moving, followPath, homing, dig, aimDir and the standing
 * action; never moves the worker.
 */
export function think(world, i) {
  const ws = world.workers;
  ws.moving[i] = 0;
  ws.aimDir[i] = NO_STEP; ws.seekKind[i] = SEEK_NONE; ws.seekAt[i] = -1;
  if (ws.halted[i] !== 0) { ws.blocked[i] = 0; return; }
  const why = ws.homeWhy[i];
  const sc = ws.scroll[i] >= 0 ? world.scrolls[ws.scroll[i]] : null;
  let ends = 0;
  if (sc !== null && (why === HOME_NONE || why === HOME_GO_STEP) && ws.stepBegun[i] !== 0 && timeUp(sc, ws, i)) {
    // A time limit ends the step, whatever it was doing (also a Go home on its way).
    if (why === HOME_GO_STEP) { ws.homeWhy[i] = HOME_NONE; ws.homeCompass[i] = 0; ws.pacing[i] = 0; }
    logEvent(world, EV_STEP_END, WHY_LIMIT, i, 0, -1, -1, currentDirective(world, ws, i), 0);
    finishStep(ws, i);
    ends = 1;
  } else if (ws.action[i] !== ACT_NONE) {
    if (ws.action[i] === ACT_ATTACK_ENGINE && enemyFirst(world, ws, i, sc)) {
      // 0.1.01: a Fight or Guard step striking a siege weapon turns to an enemy worker that came
      // into its area: the blow is dropped and the step looks again (and finds the worker).
      ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
    } else {
      if (--ws.actTimer[i] > 0) return;  // still busy, standing
      const action = ws.action[i];
      if (action === ACT_UNLOAD_HOME || action === ACT_ROUND_WAIT) { finishHomeAction(world, ws, i); ends = 1; }
      else if (finishAction(world, ws, i, sc)) { finishStep(ws, i); ends = 1; }
    }
  } else if (ws.blocked[i] !== 0) {
    trouble(world, ws, i, sc, true);
    ends = 1;
  }
  ws.blocked[i] = 0;
  evaluate(world, ws, i, ends);
}

/**
 * The turn of worker i inside its keep (0.1.01; step.js calls it instead of the body). The keep
 * gone: it dies with it. Its player beaten: it stops. Its step not Shoot from the keep any more
 * (cannot happen through the rules; a safety net): it comes out. A time limit on the step: it comes
 * out at the home tile and the list goes on. Otherwise it shoots when its time comes (archerTurn).
 * (The shares reach it through jobCheck, as every worker on an endless step.)
 */
export function keepTurn(world, i) {
  const ws = world.workers;
  const k = ws.inKeep[i] - 1;
  if (!keepStands(world, k)) { killWorker(world, i); return; }
  if (world.beaten[ws.owner[i]] === 1) return;
  const s = ws.scroll[i];
  if (s < 0 || currentDirective(world, ws, i) !== D_KEEP_ARCHER) { leaveKeep(world, i); return; }
  const sc = world.scrolls[s];
  if (timeUp(sc, ws, i)) { leaveKeep(world, i); finishStep(ws, i); return; }
  archerTurn(world, i);
}

// ---------------------------------------------------------------------------------------------
// For commands, spawning and the end of lists
// ---------------------------------------------------------------------------------------------

/**
 * Worker i is given the scroll in `slot` (SCROLL_NONE: no scroll). It first walks home (retracing
 * what trail it has, then by compass), unloads, and then starts its first round; with no scroll
 * it takes a job at home or waits there. Halting and any order to go home are lifted; the load
 * and the tool stay until it is home. Creates nothing, so it may run during a tick.
 */
export function assignScroll(world, i, slot) {
  const ws = world.workers;
  if (ws.inKeep[i] !== 0) leaveKeep(world, i); // a new scroll brings an archer out at the home tile
  // 0.1.01: whatever it was busy fighting by its old step is forgotten (struck again, it defends
  // itself); it leaves its step at once.
  forgetFoe(ws, i);
  const old = ws.scroll[i];
  logEvent(world, EV_JOB, WHY_HANDOUT, i, 0, -1, -1, old >= 0 ? world.scrolls[old].id : -1, slot >= 0 ? world.scrolls[slot].id : -1);
  if (slot >= 0) holdScroll(world, slot);
  if (old >= 0) releaseScroll(world, old);
  abandonWorkerDig(world, i);
  ws.scroll[i] = slot >= 0 ? slot : SCROLL_NONE;
  enterStep(ws, i, LIST_MAIN, 0);
  ws.repeat.fill(0, i * REPEAT_SLOTS, (i + 1) * REPEAT_SLOTS);
  ws.resumeStep[i] = 0;
  ws.resumeList[i] = LIST_MAIN;
  ws.stuckTile[i] = -1;
  ws.halted[i] = 0;
  ws.stuckTimer[i] = 0;
  ws.followPath[i] = 0;
  ws.moving[i] = 0;
  // Already home with nothing to unload (or no castle, so no home to walk to): the first round
  // starts at once (so a Wait 50 handed out by a command ends 50 ticks later), or with no scroll
  // it waits there and takes a job on its next think.
  if (homeHere(world, ws, i) && (ws.loadAmount[i] === 0 || castleOf(world, ws.owner[i]) === null)) {
    clearTrail(ws, i);
    ws.homeWhy[i] = HOME_NONE; ws.homing[i] = 0; ws.homeward[i] = 0; ws.pacing[i] = 0; ws.homeCompass[i] = 0;
    if (slot >= 0) { ws.idle[i] = 0; startRound(world, ws, i); } else ws.idle[i] = 1;
    return;
  }
  startWalkHome(ws, i, slot >= 0 ? HOME_NEW_JOB : HOME_JOBLESS);
}

/**
 * Worker i follows a scroll that was just edited. 0.1.01 (the owner: guards "get stuck with
 * whatever orders they were given last"): on a step, it gives its current round up (whatever the
 * step, endless ones such as Guard here included; an archer comes out of its keep, a fight it chose
 * is forgotten) and starts the new lists: at once if it is home with nothing to unload, else after
 * walking home. Walking home (or waiting there) it goes on doing so and starts the new lists on
 * arrival; a Go home step on its way becomes a walk home before a fresh round. Until 0.1.01 a
 * worker on a step stayed on the same step number of the new lists, so a guard went on guarding
 * where it stood whatever the edit said.
 */
export function refreshFollower(world, i) {
  const ws = world.workers;
  const sc = world.scrolls[ws.scroll[i]];
  const list = ws.list[i], k = ws.step[i];
  abandonWorkerDig(world, i);
  ws.repeat.fill(0, i * REPEAT_SLOTS, (i + 1) * REPEAT_SLOTS);
  if (ws.resumeStep[i] >= sc.len[ws.resumeList[i]]) { ws.resumeStep[i] = 0; ws.resumeList[i] = LIST_MAIN; }
  if (ws.inKeep[i] !== 0) leaveKeep(world, i);
  logEvent(world, EV_JOB, WHY_EDIT, i, 0, -1, -1, sc.id, sc.id);
  const why = ws.homeWhy[i];
  if (why === HOME_NONE) {
    giveRoundUp(world, ws, i);
    return;
  }
  if (why === HOME_GO_STEP) ws.homeWhy[i] = HOME_NEW_JOB;
  if (k >= sc.len[list]) { ws.list[i] = LIST_MAIN; ws.step[i] = 0; }
  ws.stepBegun[i] = 0; ws.stepTicks[i] = 0; ws.stepTiles[i] = 0;
}

/**
 * Worker i, on a step, gives its round up for a fresh one (an edit of its scroll, or a new job by
 * the shares): what it chose to fight is forgotten, and the main list starts from its first step,
 * at once if it is home with nothing to unload, else when it has walked home and unloaded.
 */
function giveRoundUp(world, ws, i) {
  forgetFoe(ws, i);
  enterStep(ws, i, LIST_MAIN, 0);
  if (homeHere(world, ws, i) && (ws.loadAmount[i] === 0 || castleOf(world, ws.owner[i]) === null)) {
    clearTrail(ws, i);
    startRound(world, ws, i);
    return;
  }
  startWalkHome(ws, i, HOME_NEW_JOB);
}

/**
 * The shares reach workers that never come home (0.1.01; step.js calls this when the clock of
 * worker i's step reaches a multiple of JOB_CHECK_TICKS): on an endless step (Guard here, Fight,
 * Wait, Shoot from the keep) it is checked for a change of job exactly as if it had just arrived
 * home (changeJob). Moved, it ends its round: an archer comes out of its keep and starts the new
 * job at the home tile; any other walks home and takes it up there.
 */
export function jobCheck(world, i) {
  const ws = world.workers;
  const s = ws.scroll[i];
  if (s < 0 || ws.homeWhy[i] !== HOME_NONE || ws.halted[i] !== 0) return;
  const d = currentDirective(world, ws, i);
  if (d < 0 || ENDLESS[d] !== 1) return;
  changeJob(world, i);
  if (ws.scroll[i] === s) return;
  abandonWorkerDig(world, i);
  if (ws.inKeep[i] !== 0) leaveKeep(world, i);
  giveRoundUp(world, ws, i);
}

/** The quick orders, for commands.js. The worker must be alive. */
export function orderHalt(world, i) {
  const ws = world.workers;
  if (ws.inKeep[i] !== 0) leaveKeep(world, i); // every quick order brings an archer out first
  ws.halted[i] = 1;
  ws.blocked[i] = 0;
  abandonWorkerDig(world, i);
}

/**
 * Resume lifts a halt, and an order to go home still on its way: the worker goes on with its step
 * where it was (at the end of its list, that is walking home for the next round).
 */
export function orderResume(world, i) {
  const ws = world.workers;
  if (ws.inKeep[i] !== 0) leaveKeep(world, i);
  ws.halted[i] = 0;
  if (ws.homing[i] === HOME_ORDER) {
    ws.homing[i] = 0; ws.pacing[i] = 0; ws.homeWhy[i] = HOME_NONE; ws.homeCompass[i] = 0;
  }
  // A worker with no brain walks on as it always did.
  if (ws.scroll[i] === SCROLL_RAW) ws.moving[i] = 1;
}

export function orderTurn(world, i) {
  const ws = world.workers;
  if (ws.inKeep[i] !== 0) leaveKeep(world, i);
  turnAround(ws, i);
  if (ws.pacing[i] !== 0) ws.pacing[i] = 3 - ws.pacing[i];
}

/**
 * Go home, the quick order (0.1.01; the owner: "When 'go home' is chosen, the workers should
 * automatically resume, or whatever they would normally do on their return trip"): the worker
 * gives its current round up and walks home exactly as at the end of a round (HOME_ROUND); on
 * arriving it unloads, the share rule may change its job, and the next round starts. It is not
 * halted there (until 0.1.01 it was, and needed a Resume); a halted worker told to go home is no
 * longer halted. A worker with no job walks home and waits there (HOME_JOBLESS). A worker with no
 * brain (SCROLL_RAW, the page's test crowds) has no rounds: it walks home and is halted there, as
 * before (HOME_ORDERED).
 */
export function orderHome(world, i) {
  const ws = world.workers;
  if (ws.inKeep[i] !== 0) leaveKeep(world, i);
  abandonWorkerDig(world, i);
  ws.halted[i] = 0;
  ws.blocked[i] = 0;
  ws.crewOf[i] = -1; // it leaves the weapon it served
  if (ws.scroll[i] === SCROLL_RAW) {
    ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
    ws.stepBegun[i] = 0;
    startWalkHome(ws, i, HOME_ORDERED);
    return;
  }
  // Its round is given up: the step, its standing action and a fight it chose.
  logEvent(world, EV_GAVE_UP, WHY_ORDER, i, 0, -1, -1, currentDirective(world, ws, i), 0);
  forgetFoe(ws, i);
  leaveStep(ws, i);
  startWalkHome(ws, i, ws.scroll[i] >= 0 ? HOME_ROUND : HOME_JOBLESS);
}

/** For the body: how much faster worker i digs (its shovel's speed, or 1). */
export function digSpeed(ws, i) {
  return toolSpeed(ws, i, TOOL_SHOVEL);
}

/** For the body: worker i dug out `cells` cells; its shovel is used that many times. */
export function wearShovel(ws, i, cells) {
  wearTool(ws, i, TOOL_SHOVEL, cells);
}
