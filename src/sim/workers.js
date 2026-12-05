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
// The body (step.js) also reads `moving` (0: it stands still), `followPath` (follow roads) and
// `homing` (walking home: follows roads, never digs), and raises `blocked` instead of turning
// around by itself when a brain drives it. The brain (directives.js) reads and writes the rest:
// the scroll and the place in it, the load, the standing action and its timer, halted, idle,
// homeward, pacing and the stuck timer.
//
// workers.scroll is the slot of the scroll it follows, or one of two special values:
//   SCROLL_NONE (-1): no scroll. Such a worker walks home (homeward, homeWhy HOME_JOBLESS) and
//     there takes a job (the managed scroll shortest of workers, else the gate's scroll) or waits
//     (idle). Assigning "no scroll", deleting its scroll and a new worker at the gate give this.
//   SCROLL_RAW (-2): no brain at all, what spawnWorker gives: it walks in `dir` and turns around
//     when blocked, as workers always did (the page's crowds, and the milestone 1 tests). Only
//     the quick orders (halt, home) take hold of it.
//
// A worker is named outside the simulation by a HANDLE: its slot plus the slot's generation,
// which goes up whenever the slot is freed, so an order aimed at a dead worker can never hit the
// next worker to get the same slot.
//
// The rules that move workers are in step.js. This file only stores them.

import {
  LEVELS, MATERIALS, W_NONE, W_WALK, W_FALL, W_DIG, DIG_NONE, DIG_UP, FALL_TICKS_PER_LEVEL,
  MAX_STEPS, LISTS, TOOL_NONE, DOOR, PUSH_UP_LEVELS, WORKER_HEALTH, WEAPON_HANDS, TRAIL_MAX,
  DIR_OPPOSITE, EV_DIED, WHY_NONE, WHY_DIED_CRUSHED,
} from './constants.js';
import { markKnownByWorker, KNOWN_NOWHERE } from './known.js';
import { releaseScroll } from './scrolls.js';
import { doorBlocks } from './piece-store.js';
import { logEvent } from './events.js';

const WORKERS_START = 256; // first capacity; doubles when full
// Handles keep the slot in the low 16 bits, so there can be at most this many slots, and the
// generation in the 15 bits above, so a handle is a positive 31-bit number.
export const WORKER_SLOTS_MAX = 65536;
const GEN_MASK = 0x7fff;

export const SCROLL_NONE = -1, SCROLL_RAW = -2;

/** Value of lastStep before a worker has taken a step (or after it turned around). */
export const NO_STEP = 8;
/** Repeat counters per worker: one per step of each list. */
export const REPEAT_SLOTS = LISTS * MAX_STEPS;

// Standing actions (workers.action): what a worker standing still is busy with, for
// workers.actTimer more ticks. actTarget names what it works on.
export const ACT_NONE = 0;
export const ACT_GATHER = 1;      // gathering one unit from an object; actTarget = object slot
export const ACT_GATHER_CELL = 2; // gathering a load from a cell; actTarget = cell index
export const ACT_TAKE = 3;        // taking a load from its store
export const ACT_DROP = 4;        // putting its load into its store
export const ACT_TAKE_PILE = 5;   // taking from a pile on the ground; actTarget = object slot
export const ACT_DROP_HERE = 6;   // putting its load on the ground as a pile
export const ACT_UNLOAD = 7;      // putting a wrong load down as a pile before Collect or Take
export const ACT_BUILD = 8;       // handing materials to a building site; actTarget = object slot
export const ACT_FOUND = 9;       // founding a site and handing over; actTarget = tile index
export const ACT_SMELT = 10;      // smelting at a smelter
export const ACT_MAKE_TOOL = 11;  // making a tool at a store
// Milestone 4.
export const ACT_DEFEND = 12;     // raising a palisade or wall segment; actTarget = tile index
export const ACT_REINFORCE = 13;  // reinforcing a piece; actTarget = piece slot
export const ACT_REPAIR = 14;     // mending a damaged piece; actTarget = piece slot
export const ACT_RUIN = 15;       // delivering to a ruin; actTarget = ruin slot
export const ACT_MOAT = 16;       // digging a moat; actTarget = tile index
// Milestone 5a.
export const ACT_MAKE_WEAPON = 17; // making a hand weapon at a store
export const ACT_ATTACK = 18;      // striking an enemy piece (Attack); actTarget = piece slot
export const ACT_ATTACK_HUT = 19;  // striking an enemy hut or site (Attack); actTarget = object slot
// Milestone 5b.
export const ACT_ASSEMBLE = 20;    // handing materials to a siege weapon site; actTarget = engine slot
export const ACT_FOUND_ENGINE = 21; // founding a siege weapon site; actTarget = tile index
export const ACT_MAKE_AMMO = 22;   // making ammunition at a store
export const ACT_SUPPLY = 23;      // handing ammunition to a weapon; actTarget = engine slot
export const ACT_ORDERS = 24;      // giving a weapon new settings (Carry orders); actTarget = engine slot
export const ACT_ATTACK_ENGINE = 25; // striking an enemy siege weapon (Attack); actTarget = engine slot
export const ACT_PACK = 26;        // packing ground with stone (Reinforce castle, ground); actTarget = tile index
// Jobs and rounds (2026-12-04): what a worker that has walked home stands busy with.
export const ACT_UNLOAD_HOME = 27; // putting what it carries into the stock on arriving home
export const ACT_ROUND_WAIT = 28;  // waiting ROUND_RETRY_TICKS at home before trying its round again

// Fighting (milestone 5a, fight.js): workers.fight says what a worker with an enemy (workers.foe,
// a worker HANDLE, NO_FOE for none) is doing about it. Stored as a flag beside the state, so a
// fighter still falls, drowns and is pushed up like anyone else.
export const FIGHT_NONE = 0;   // not fighting
export const FIGHT_STRIKE = 1; // standing, the enemy in blow range: trading blows
export const FIGHT_CHASE = 2;  // walking toward the enemy, which is in its area but out of reach
export const NO_FOE = -1;
// workers.crewOf of a crew member whose weapon is gone (milestone 5b): its Fire step ends.
export const CREW_GONE = -2;

// What a worker has noticed in the area around it and is walking toward (seekKind; seekAt is a
// tile index y * width + x for objects, stores, pieces and ruins (the footprint tile nearest to
// the worker), a cell index for cells).
export const SEEK_NONE = 0, SEEK_OBJECT = 1, SEEK_CELL = 2, SEEK_STORE = 3, SEEK_PIECE = 4,
  SEEK_RUIN = 5, SEEK_ENGINE = 6, SEEK_GROUND = 7; // milestone 5b: a siege weapon's tile; a tile to pack

// workers.homing, for the body: 1 while it walks home for any reason but the quick order, 2 while
// the quick order "home" drives it (it then follows roads in its compass stretch, never digs).
export const HOME_STEP = 1, HOME_ORDER = 2;

// Jobs and rounds (2026-12-04). workers.homeWhy: why the worker is walking home (0: it is not),
// read by the brain (directives.js) and shown by the interface. On arrival it unloads into the
// stock, its trail is emptied, and then, by the reason:
export const HOME_NONE = 0;
export const HOME_ROUND = 1;    // its round ended: the next round starts (it may change job first)
export const HOME_GAVE_UP = 2;  // a step failed with no "when stuck" list: it waits, then starts again
export const HOME_ORDERED = 3;  // the quick order: it is halted at home
export const HOME_NEW_JOB = 4;  // it was given a scroll away from home: its first round starts
export const HOME_GO_STEP = 5;  // the Go home directive: the list goes on with the next step
export const HOME_JOBLESS = 6;  // it has no scroll: at home it takes a job (demand, gate) or waits
export const HOME_RETRY = 7;    // at home after giving up, waiting ROUND_RETRY_TICKS (not walking)

// The trail (workers.trail): TRAIL_MAX directions per worker, a ring: trailLen steps remembered,
// the oldest at trailHead. Kept for every worker with a brain (not SCROLL_RAW) except while it walks
// home by compass (homeCompass: its trail ran out on this walk).

/** An empty worker store with room for `capacity` workers. */
export function createWorkers(capacity = WORKERS_START) {
  return {
    count: 0,      // highest slot in use + 1: scan 0..count-1 and skip state W_NONE
    alive: 0,      // how many workers live
    used: 0,       // slots ever handed out (new slots are taken from here when none is free)
    capacity,
    state: new Uint8Array(capacity),   // W_NONE, W_WALK, W_FALL, W_DROWN, W_DIG
    owner: new Uint8Array(capacity),   // player number
    dir: new Uint8Array(capacity),     // 0..7, see DIR_DX / DIR_DY: the way it faces (and walks,
                                       //   unless it follows a road)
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

    // --- the body's new fields ---
    gen: new Uint16Array(capacity),      // generation of the slot (see workerHandle)
    moving: new Uint8Array(capacity),    // 0: stands still; 1: walks on
    followPath: new Uint8Array(capacity), // 1: follows roads while walking
    homing: new Uint8Array(capacity),    // 0, HOME_STEP or HOME_ORDER (follows roads, no digging)
    blocked: new Uint8Array(capacity),   // raised by the body for a brain: could not take a step
    lastStep: new Uint8Array(capacity),  // direction of the last step taken, NO_STEP for none
    action: new Uint8Array(capacity),    // standing action, ACT_*
    actTimer: new Uint16Array(capacity), // ticks left of it
    actTarget: new Int32Array(capacity).fill(-1), // what it works on (object slot or cell index)

    // --- the brain's fields ---
    scroll: new Int32Array(capacity).fill(SCROLL_RAW), // SLOT in world.scrolls of its scroll,
                                         //   or SCROLL_NONE, or SCROLL_RAW (see above)
    list: new Uint8Array(capacity),      // LIST_MAIN, LIST_STUCK or LIST_DONE
    step: new Uint8Array(capacity),      // step number in that list (= its length when finished)
    stepBegun: new Uint8Array(capacity), // 1 once the step's start (turning, digging mode) is done
    stepTicks: new Uint32Array(capacity), // ticks spent in the step
    stepTiles: new Uint16Array(capacity), // tiles walked in the step (not counting pacing)
    resumeStep: new Uint8Array(capacity), // main-list step to go back to after "when stuck"
    loadRes: new Uint8Array(capacity),   // resource carried (meaningless when loadAmount is 0)
    loadAmount: new Uint8Array(capacity), // units carried, 0..LOAD_MAX
    halted: new Uint8Array(capacity),    // 1: stands still, keeps its place in the scroll
    idle: new Uint8Array(capacity),      // 1: nothing to do, waiting at its gate
    homeward: new Uint8Array(capacity),  // 1: nothing to do, on its way home to wait there
    stuckTimer: new Uint16Array(capacity), // > 0: shown as stuck; counts down every tick
    pacing: new Uint8Array(capacity),    // 0 no; back and forth between barriers after trouble:
                                         //   1 facing away from where the trouble was, 2 toward it
    repeat: new Uint16Array(capacity * REPEAT_SLOTS), // Repeat counters, REPEAT_SLOTS per worker

    // --- milestone 3 ---
    toolKind: new Uint8Array(capacity).fill(TOOL_NONE), // TOOL_AXE, TOOL_SHOVEL or TOOL_NONE
    toolTier: new Uint8Array(capacity),  // TIER_WOOD, TIER_STONE or TIER_IRON
    toolUses: new Uint16Array(capacity), // uses left (a tool at 0 is gone)
    seekKind: new Uint8Array(capacity),  // SEEK_*: what it noticed and walks toward
    seekAt: new Int32Array(capacity).fill(-1), // where that is
    seekMiss: new Int32Array(capacity).fill(-1), // a thing it walked to but could not reach
                                         //   (same encoding as seekAt): ignored until the step ends
    aimDir: new Uint8Array(capacity).fill(NO_STEP), // its next step toward it (NO_STEP: none;
                                         //   the facing in dir does not change)

    // --- milestone 5a: fighting ---
    health: new Uint8Array(capacity),    // WORKER_HEALTH when new; at 0 it dies
    weapon: new Uint8Array(capacity),    // index in HAND_WEAPONS (WEAPON_HANDS: none)
    weaponBlows: new Uint16Array(capacity), // blows its weapon has left (0 for bare hands)
    foe: new Int32Array(capacity).fill(NO_FOE), // handle of the enemy it fights, NO_FOE for none
    fight: new Uint8Array(capacity),     // FIGHT_NONE, FIGHT_STRIKE or FIGHT_CHASE
    blowTimer: new Uint8Array(capacity), // ticks until it may strike again (0: it may now)
    post: new Int32Array(capacity).fill(-1), // Guard here: the tile (y * width + x) it guards, -1

    // --- milestone 5b: siege weapons ---
    crewOf: new Int32Array(capacity).fill(-1), // the weapon (engine slot) it serves as crew, -1
    crewShots: new Uint16Array(capacity), // shots that weapon fired while it served (Fire step)

    // --- jobs and rounds (2026-12-04) ---
    homeWhy: new Uint8Array(capacity),   // HOME_*: why it walks home (0: it does not)
    homeCompass: new Uint8Array(capacity), // 1: on this walk home its trail ran out (compass, roads)
    resumeList: new Uint8Array(capacity), // the list ("main" or "when complete") to go back to
                                         //   after "when stuck" (with resumeStep)
    trail: new Uint8Array(capacity * TRAIL_MAX), // the steps since it last stood at home (a ring)
    trailHead: new Uint16Array(capacity), // where the oldest remembered step is in its ring
    trailLen: new Uint16Array(capacity),  // how many steps it remembers (0..TRAIL_MAX)
    handBlows: new Uint8Array(capacity),  // blows with bare hands at wooden pieces since the last
                                          //   one that landed (one in HAND_WEAPONS[0].pieceEvery)

    // --- keep archers (0.1.01, archers.js) ---
    inKeep: new Uint8Array(capacity),     // 0: on the map; k + 1: inside the keep of world.castles[k]
                                          //   (off the map: nothing strikes, shoots, crushes it)
    keepSince: new Int32Array(capacity),  // the tick it went into the keep (the first in is the
                                          //   first a siege hit fells); 0 when not inside

    // --- the event log (0.1.01, events.js): its last trouble, for the selection line; never read
    // by the rules and not in the checksum ---
    // 0.1.01: the tile where the step it ran "when stuck" for failed (-1: none), so that the same step
    // failing there again gives the round up instead of running the list for ever. Part of the state.
    stuckTile: new Int32Array(capacity).fill(-1),
    troubleKind: new Uint8Array(capacity), // EV_STEP_END or EV_GAVE_UP; 0: none yet
    troubleWhy: new Uint8Array(capacity),  // WHY_*
    troubleAt: new Int32Array(capacity).fill(-1), // the tile (y * width + x), -1 for none
    troubleTick: new Int32Array(capacity).fill(-1), // when it was last written to the log
    troubleSeen: new Uint16Array(capacity), // the reasons last logged (low byte) and before (high byte)
    blockWhy: new Uint8Array(capacity),    // what blocked its last step (WHY_WALL, WHY_STEP_HIGH...)
  };
}

const OPP = Uint8Array.from(DIR_OPPOSITE);
const TRAIL_MASK = TRAIL_MAX - 1; // TRAIL_MAX is a power of two

/**
 * Worker i took a step from tile to tile in direction d: its trail remembers it. A step that is
 * the exact opposite of the last remembered one takes that one off instead (pacing to and fro
 * does not grow the trail, and walking home by retracing empties it). Full: the oldest goes.
 */
export function trailStep(ws, i, d) {
  const len = ws.trailLen[i], head = ws.trailHead[i], base = i * TRAIL_MAX;
  if (len > 0 && ws.trail[base + ((head + len - 1) & TRAIL_MASK)] === OPP[d]) { ws.trailLen[i] = len - 1; return; }
  if (len < TRAIL_MAX) { ws.trail[base + ((head + len) & TRAIL_MASK)] = d; ws.trailLen[i] = len + 1; return; }
  ws.trail[base + head] = d;
  ws.trailHead[i] = (head + 1) & TRAIL_MASK;
}

/** The last step worker i remembers (its trail must not be empty). */
export function trailLast(ws, i) {
  return ws.trail[i * TRAIL_MAX + ((ws.trailHead[i] + ws.trailLen[i] - 1) & TRAIL_MASK)];
}

/** Step k of worker i's trail, 0 being the oldest remembered. */
export function trailAt(ws, i, k) {
  return ws.trail[i * TRAIL_MAX + ((ws.trailHead[i] + k) & TRAIL_MASK)];
}

/** Worker i forgets its trail (it is home). */
export function clearTrail(ws, i) {
  ws.trailLen[i] = 0;
  ws.trailHead[i] = 0;
}

// The per-worker arrays, by name, so growing and copying cannot forget one. `repeat` holds
// REPEAT_SLOTS entries per worker and `trail` TRAIL_MAX; they are copied the same way (set copies
// the whole array).
const FIELDS = ['state', 'owner', 'dir', 'x', 'y', 'z', 'tx', 'ty', 'tz', 'moveTicks',
  'moveDone', 'fallen', 'timer', 'dig', 'digDir', 'digZ', 'digTotal', 'knownAt', 'free',
  'gen', 'moving', 'followPath', 'homing', 'blocked', 'lastStep', 'action', 'actTimer',
  'actTarget', 'scroll', 'list', 'step', 'stepBegun', 'stepTicks', 'stepTiles', 'resumeStep',
  'loadRes', 'loadAmount', 'halted', 'idle', 'homeward', 'stuckTimer', 'pacing', 'repeat',
  'toolKind', 'toolTier', 'toolUses', 'seekKind', 'seekAt', 'seekMiss', 'aimDir',
  'health', 'weapon', 'weaponBlows', 'foe', 'fight', 'blowTimer', 'post', 'crewOf', 'crewShots',
  'homeWhy', 'homeCompass', 'resumeList', 'trail', 'trailHead', 'trailLen', 'handBlows',
  'inKeep', 'keepSince', 'stuckTile', 'troubleKind', 'troubleWhy', 'troubleAt', 'troubleTick', 'troubleSeen', 'blockWhy'];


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

/** Puts the brain and body fields of slot i in their starting state: no brain, walking on. */
function resetMind(ws, i) {
  ws.moving[i] = 1; ws.followPath[i] = 0; ws.homing[i] = 0; ws.blocked[i] = 0;
  ws.lastStep[i] = NO_STEP;
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  ws.scroll[i] = SCROLL_RAW; ws.list[i] = 0; ws.step[i] = 0; ws.stepBegun[i] = 0;
  ws.stepTicks[i] = 0; ws.stepTiles[i] = 0; ws.resumeStep[i] = 0;
  ws.loadRes[i] = 0; ws.loadAmount[i] = 0;
  ws.halted[i] = 0; ws.idle[i] = 0; ws.homeward[i] = 0; ws.stuckTimer[i] = 0; ws.pacing[i] = 0;
  ws.toolKind[i] = TOOL_NONE; ws.toolTier[i] = 0; ws.toolUses[i] = 0;
  ws.seekKind[i] = SEEK_NONE; ws.seekAt[i] = -1; ws.seekMiss[i] = -1; ws.aimDir[i] = NO_STEP;
  ws.repeat.fill(0, i * REPEAT_SLOTS, (i + 1) * REPEAT_SLOTS);
  ws.weapon[i] = WEAPON_HANDS; ws.weaponBlows[i] = 0;
  ws.foe[i] = NO_FOE; ws.fight[i] = FIGHT_NONE; ws.blowTimer[i] = 0; ws.post[i] = -1;
  ws.crewOf[i] = -1; ws.crewShots[i] = 0;
  ws.homeWhy[i] = HOME_NONE; ws.homeCompass[i] = 0; ws.resumeList[i] = 0; ws.handBlows[i] = 0;
  ws.inKeep[i] = 0; ws.keepSince[i] = 0;
  ws.stuckTile[i] = -1;
  ws.troubleKind[i] = 0; ws.troubleWhy[i] = 0; ws.troubleAt[i] = -1; ws.troubleTick[i] = -1; ws.troubleSeen[i] = 0; ws.blockWhy[i] = 0;
  clearTrail(ws, i);
}

/**
 * Puts a new worker on the ground of tile (x, y), facing `dir`: its feet go in the first cell
 * above world.top. It starts standing and decides its first step on its next tick. It has no
 * brain (SCROLL_RAW): it walks in `dir` and turns around when blocked; assignScroll
 * (directives.js) gives it one. Returns its slot, or -1 if the tile
 * is outside the map (or every one of the WORKER_SLOTS_MAX slots is taken).
 */
export function spawnWorker(world, owner, x, y, dir) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return -1;
  let ws = world.workers;
  let i;
  if (ws.freeCount > 0) {
    i = ws.free[--ws.freeCount];
  } else {
    if (ws.used >= WORKER_SLOTS_MAX) return -1;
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
  resetMind(ws, i);
  ws.health[i] = WORKER_HEALTH;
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
  if (ws.state[i] === W_DIG) abandonWorkerDig(world, i);
  return true;
}

/**
 * A worker cutting at a place (W_DIG) stops and stands, a walker again until it decides its next
 * move. The digging mode stays. Does nothing to a worker that is not digging.
 */
export function abandonWorkerDig(world, i) {
  const ws = world.workers;
  if (ws.state[i] !== W_DIG) return;
  ws.state[i] = W_WALK;
  ws.timer[i] = 0;
  ws.digDir[i] = 0; ws.digZ[i] = 0; ws.digTotal[i] = 0;
}

/**
 * After a cell under tile (x, y) was removed in the middle of a tick: every worker with a slot
 * below `before` (already stepped this tick) standing there with nothing under its feet starts
 * falling now, so no worker is left walking on air at the end of a tick. Later slots see it
 * themselves.
 */
export function dropUnsupported(world, x, y, before) {
  const ws = world.workers;
  const cells = world.cells;
  const b = (y * world.width + x) * LEVELS;
  for (let j = 0; j < before; j++) {
    const s = ws.state[j];
    if (s === W_NONE || s === W_FALL || ws.x[j] !== x || ws.y[j] !== y || ws.inKeep[j] !== 0) continue;
    if (isSolidCell(cells[b + ws.z[j] - 1])) continue;
    if (s === W_DIG) abandonWorkerDig(world, j);
    ws.state[j] = W_FALL;
    ws.fallen[j] = 0;
    ws.tx[j] = ws.x[j]; ws.ty[j] = ws.y[j]; ws.tz[j] = ws.z[j] - 1;
    ws.moveTicks[j] = FALL_TICKS_PER_LEVEL;
    ws.moveDone[j] = 0;
  }
}

// Solid materials, for dropUnsupported.
const SOLID = new Uint8Array(256);
for (let m = 0; m < MATERIALS.length; m++) SOLID[m] = MATERIALS[m].solid ? 1 : 0;
function isSolidCell(m) { return SOLID[m] === 1; }

/** Is level z of the column at b solid for a worker of player `owner` (its own door is not)? */
function solidFor(world, b, z, owner) {
  if (z >= LEVELS) return false;
  const m = world.cells[b + z];
  return SOLID[m] === 1 && (m !== DOOR || doorBlocks(world, b, z, owner));
}

/**
 * After cells of column (x, y) changed outside a worker's own step (a piece put up, broken or
 * gone, rubble heaped): every worker there whose feet or head is now in a solid cell is pushed
 * up to the lowest free place within PUSH_UP_LEVELS (or crushed), and every one left standing on
 * air starts falling, so no worker ends a tick inside a cell or walking on air.
 */
export function settleWorkersAt(world, x, y) {
  const ws = world.workers;
  const b = (y * world.width + x) * LEVELS;
  for (let j = 0; j < ws.count; j++) {
    const s = ws.state[j];
    // An archer inside a keep is off the map: cells changing there do not touch it.
    if (s === W_NONE || ws.x[j] !== x || ws.y[j] !== y || ws.inKeep[j] !== 0) continue;
    const owner = ws.owner[j];
    let z = ws.z[j];
    if (solidFor(world, b, z, owner) || solidFor(world, b, z + 1, owner)) {
      let f = z + 1;
      while (f <= z + PUSH_UP_LEVELS && f < LEVELS && (solidFor(world, b, f, owner) || solidFor(world, b, f + 1, owner))) f++;
      if (f > z + PUSH_UP_LEVELS || f >= LEVELS) { killWorker(world, j, WHY_DIED_CRUSHED); continue; }
      if (s === W_DIG) abandonWorkerDig(world, j);
      ws.z[j] = f;
      ws.tx[j] = x; ws.ty[j] = y; ws.tz[j] = f;
      ws.moveTicks[j] = 0; ws.moveDone[j] = 0;
      markKnownByWorker(world, j);
      z = f;
    }
    if (ws.state[j] === W_FALL || solidFor(world, b, z - 1, owner)) continue;
    if (ws.state[j] === W_DIG) abandonWorkerDig(world, j);
    ws.state[j] = W_FALL;
    ws.fallen[j] = 0;
    ws.tx[j] = x; ws.ty[j] = y; ws.tz[j] = z - 1;
    ws.moveTicks[j] = FALL_TICKS_PER_LEVEL;
    ws.moveDone[j] = 0;
  }
}

/** Frees the slot of worker i (how: WHY_DIED_*, for the event log). Returns true if it was alive. */
export function killWorker(world, i, how = WHY_NONE) {
  const ws = world.workers;
  if (i < 0 || i >= ws.count || ws.state[i] === W_NONE) return false;
  logEvent(world, EV_DIED, how, i, 0, -1, -1, 0, 0);
  // Its scroll loses a follower (a custom scroll with none left goes).
  if (ws.scroll[i] >= 0) releaseScroll(world, ws.scroll[i]);
  ws.state[i] = W_NONE;
  // Clear the rest, so a free slot holds nothing that could differ between devices.
  ws.owner[i] = 0; ws.dir[i] = 0;
  ws.x[i] = 0; ws.y[i] = 0; ws.z[i] = 0;
  ws.tx[i] = 0; ws.ty[i] = 0; ws.tz[i] = 0;
  ws.moveTicks[i] = 0; ws.moveDone[i] = 0; ws.fallen[i] = 0; ws.timer[i] = 0;
  ws.dig[i] = 0; ws.digDir[i] = 0; ws.digZ[i] = 0; ws.digTotal[i] = 0;
  ws.knownAt[i] = KNOWN_NOWHERE;
  resetMind(ws, i);
  ws.moving[i] = 0; ws.lastStep[i] = 0; ws.health[i] = 0;
  // A new generation: handles to the dead worker no longer match this slot.
  ws.gen[i] = (ws.gen[i] + 1) & GEN_MASK;
  ws.free[ws.freeCount++] = i;
  ws.alive--;
  if (i === ws.count - 1) {
    let c = i;
    while (c > 0 && ws.state[c - 1] === W_NONE) c--;
    ws.count = c;
  }
  return true;
}

/** The handle of the worker in slot i: slot and generation in one positive whole number. */
export function workerHandle(world, i) {
  return ((world.workers.gen[i] << 16) | i) >>> 0;
}

/** The slot of the live worker a handle names, or -1 if it is dead, stale or malformed. */
export function workerFromHandle(world, handle) {
  if (!Number.isInteger(handle) || handle < 0 || handle > 0x7fffffff) return -1;
  const ws = world.workers;
  const i = handle & 0xffff;
  if (i >= ws.count || ws.state[i] === W_NONE || ws.gen[i] !== handle >>> 16) return -1;
  return i;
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
