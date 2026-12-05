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
//
// Workers with a brain (all but SCROLL_RAW ones, and raw ones halted or sent home:
// directives.js) are driven through a few fields, set by think() at the moment the body decides
// the next move:
//   - moving = 0: it stands still (a standing action, waiting, idle, halted);
//   - followPath (or homing): on a road tile it follows the road (roadStep below);
//   - pacing: it neither digs nor follows roads; homing: it never digs;
//   - where a brainless worker would turn around (wall, cliff, map edge, bedrock in a digger's
//     way), a brained one raises `blocked` and stands, and its brain decides what to do.
// A worker without a brain walks in its direction and turns around when blocked, as before.
// Jobs and rounds (2026-12-04): every step from tile to tile a worker with a brain completes goes
// into its trail (workers.js, trailStep), which it later retraces to walk home; only the compass
// stretch of a walk home, once the trail ran out, is not recorded.
//
// Fighting (milestone 5a, fight.js). Every worker that has a foe (it was struck, or its Fight or
// Guard step chose an enemy) asks the fight before its brain whenever it decides: it stands and
// strikes, or takes a step straight toward the foe (no digging, no roads; blocked, it gives the foe
// up), or forgets the foe and goes on. A digger that is struck abandons its dig. The workers of a
// beaten player (conquest.js) only defend themselves and otherwise stand still.
//
// 0.1.01: a keep archer (workers.inKeep, archers.js) is off the map: it has no body, only its turn
// at the window (directives.js keepTurn). Workers on endless steps are checked for a change of job
// every JOB_CHECK_TICKS of their step (directives.js jobCheck). With rules.paceSpread each worker
// walks at its own pace (paceOffset).
//
// After the workers, the siege weapons fire and the shots fly and land (engines.js, milestone 5b),
// then the pieces (pieces.js), then the castles (conquest.js: keeps held by enemy
// fighters, beaten castles, the end of the match); then new workers come out of the gates when
// world.rules switch that on.
// Workers are stepped in slot order and look at nothing but the world, so every device that
// runs the same ticks from the same state reaches the same state. Whole numbers only, and
// nothing is created per tick.

import {
  LEVELS, MATERIALS, AIR, BODY, W_NONE, W_WALK, W_FALL, W_DROWN, W_DIG, DIG_NONE, DIG_NEVER,
  DIR_DX, DIR_DY, DIR_OPPOSITE, WALK_TICKS, WALK_TICKS_DIAGONAL, SAFE_FALL,
  FALL_TICKS_PER_LEVEL, DROWN_DEPTH, DROWN_TICKS, PUSH_UP_LEVELS, FLAG_PATH, MAX_PLAYERS,
  RESOURCES, DOOR, JOB_CHECK_TICKS, WHY_DIED_CRUSHED, WHY_DIED_FALL, WHY_DIED_DROWN, WHY_EDGE, WHY_WALL,
  WHY_STEP_HIGH, WHY_HEADROOM, WHY_BEDROCK,
} from './constants.js';
import { setCell, wearTile, regrowObjects, REGROW_EVERY } from './world.js';
import {
  killWorker, NO_STEP, REPEAT_SLOTS, SCROLL_RAW, NO_FOE, FIGHT_NONE, FIGHT_STRIKE,
  FIGHT_CHASE, ACT_NONE, SEEK_NONE, HOME_NONE, trailStep, trailAt,
} from './workers.js';
import { markKnownByWorker } from './known.js';
import { hash32 } from './rng.js';
import { think, stepTimeUp, digSpeed, wearShovel, onFightStep, stepClockRuns, keepTurn, jobCheck } from './directives.js';
import { archersChecksum } from './archers.js';
import { spawnFromGates, freeWorkers } from './spawn.js';
import { scrollsChecksum } from './scrolls.js';
import { stepPieces } from './pieces.js';
import { doorBlocks, piecesChecksum } from './piece-store.js';
import { fightTurn, forgetFoe } from './fight.js';
import { stepConquest } from './conquest.js';
import { stepEngines, stepShots } from './engines.js';
import { enginesChecksum } from './engine-store.js';
import { stepSight } from './sight.js';

// Lookup tables built once, so the rules read a byte instead of an object property.
const SOLID = new Uint8Array(256);
const LIQUID = new Uint8Array(256);
const DIG_TICKS = new Uint16Array(256);
for (let m = 0; m < MATERIALS.length; m++) {
  SOLID[m] = MATERIALS[m].solid ? 1 : 0;
  LIQUID[m] = MATERIALS[m].liquid ? 1 : 0;
  DIG_TICKS[m] = MATERIALS[m].digTicks;
}
const PIECE_CELL = Uint8Array.from({ length: 256 }, (_, m) => (m < MATERIALS.length && MATERIALS[m].piece ? 1 : 0));
// Feet level of the place a digger wants to stand in next, relative to its own, by mode.
const DIG_RISE = Int8Array.from([0, -1, 0, 1]);
const DX = Int8Array.from(DIR_DX);
const DY = Int8Array.from(DIR_DY);
const OPPOSITE = Uint8Array.from(DIR_OPPOSITE);
// Even directions are side steps, odd ones diagonals.
const STEP_TICKS = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7],
  (d) => ((d & 1) === 0 ? WALK_TICKS : WALK_TICKS_DIAGONAL));
const STEP_TICKS_MAX = 0xffffffff;
const RES_COUNT = RESOURCES.length;
// Compass direction by the signs of (dx, dy) of a step: index (sy + 1) * 3 + (sx + 1).
const COMPASS = Uint8Array.of(7, 0, 1, 6, 0, 2, 5, 4, 3);
const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);

/** Advances the whole simulation by one tick. */
export function stepWorld(world) {
  if (world.tick === 0) giveStartStock(world);
  world.tick++;
  const ws = world.workers;
  const beaten = world.beaten;
  // ws.count can shrink during the loop (a worker dies); reading it each time is right.
  for (let i = 0; i < ws.count; i++) {
    const s = ws.state[i];
    if (s === W_NONE) continue;
    // The brain's clocks: the stuck mark fades; the time in the current step runs (not while
    // halted or sent home, when the step is put aside, nor once the list has finished, nor for a
    // beaten player's workers; milestone 5a: nor while it fights in self-defence, outside a
    // Fight or Guard step).
    if (ws.stuckTimer[i] !== 0) ws.stuckTimer[i]--;
    if (ws.blowTimer[i] !== 0) ws.blowTimer[i]--;
    if (ws.scroll[i] >= 0 && ws.stepTicks[i] !== STEP_TICKS_MAX && beaten[ws.owner[i]] === 0 &&
      stepClockRuns(world, i) && (ws.fight[i] === FIGHT_NONE || onFightStep(world, i))) {
      ws.stepTicks[i]++;
      // 0.1.01: the shares reach workers on endless steps (Guard here, Fight, Wait, Shoot from the
      // keep) every JOB_CHECK_TICKS of the step, as if they had just come home (directives.js).
      if (ws.stepTicks[i] % JOB_CHECK_TICKS === 0) jobCheck(world, i);
    }
    // 0.1.01: an archer inside its keep is off the map: no body, only its turn at the window.
    if (ws.inKeep[i] !== 0) { keepTurn(world, i); continue; }
    if (s === W_WALK) stepWalker(world, ws, i);
    else if (s === W_FALL) stepFaller(world, ws, i);
    else if (s === W_DROWN) stepDrowner(world, ws, i);
    else if (s === W_DIG) stepDigger(world, ws, i);
  }
  // Economy that lasts: crops and bushes grow back (world.js).
  if (world.tick % REGROW_EVERY === 0) regrowObjects(world);
  // Milestone 5b: siege weapons fire, then the shots in flight move and land (engines.js).
  stepEngines(world);
  stepShots(world);
  // Pieces after the workers: a wall undermined (or a shot) this tick drops now (pieces.js).
  stepPieces(world);
  // Then the castles: keeps held by enemy fighters, beaten castles, the end of the match.
  stepConquest(world);
  const rules = world.rules;
  // 0.1.01: every standing keep makes free workers on a timer (spawn.js); rules without the field
  // count as on.
  if (rules.keepWorkers === undefined || rules.keepWorkers > 0) freeWorkers(world);
  if (rules.workerCap > 0 && rules.spawnTicks > 0 && world.tick % rules.spawnTicks === 0) {
    spawnFromGates(world);
  }
  // Last, what each player watches and has seen (milestone 6, sight.js): every SIGHT_TICKS ticks,
  // from the state as this tick leaves it. The rules never read it.
  stepSight(world);
}

/**
 * The match starts: each player with a castle finds rules.startStock in his stock. Done on the
 * first tick, because whoever creates the match sets the rules after creating the world.
 */
function giveStartStock(world) {
  const start = world.rules.startStock;
  if (!start) return;
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) {
    const base = castles[k].owner * RES_COUNT;
    for (let r = 0; r < RES_COUNT && r < start.length; r++) world.stock[base + r] += start[r] | 0;
  }
}

/**
 * The ticks worker i's walking steps take more or less than the normal pace (0.1.01, rules.paceSpread:
 * 0 for everybody while it is 0): fixed by its slot, so the three paces are spread evenly over
 * consecutive workers and stay the same for its life, on every device.
 */
export function paceOffset(world, i) {
  const spread = world.rules.paceSpread | 0;
  return spread === 0 ? 0 : ((i % 3) - 1) * spread;
}

/**
 * What stops a step to tile (nx, ny) with feet at level z (0.1.01, for the event log only): the map's
 * edge, a castle piece (wall, door, palisade) in the way, ground two or more levels higher, or too
 * little headroom.
 */
function blockReason(world, nx, ny, z) {
  if (nx < 0 || ny < 0 || nx >= world.width || ny >= world.height) return WHY_EDGE;
  const b = (ny * world.width + nx) * LEVELS, cells = world.cells;
  for (let k = 0; k < 3 && z + k < LEVELS; k++) if (PIECE_CELL[cells[b + z + k]] === 1) return WHY_WALL;
  if (z + 1 < LEVELS && SOLID[cells[b + z]] === 1 && SOLID[cells[b + z + 1]] === 1) return WHY_STEP_HIGH;
  return WHY_HEADROOM;
}

/** Does worker i have a brain (directives.js) that decides its moves? */
function hasBrain(ws, i) {
  return ws.scroll[i] !== SCROLL_RAW || ws.halted[i] !== 0 || ws.homing[i] !== 0;
}

// ---------------------------------------------------------------------------------------------
// Cell tests. `b` is the index of a column's level 0 in world.cells. Above the top level is air.
// ---------------------------------------------------------------------------------------------

// A door (milestone 4) is solid for everybody except its owner's workers, who pass as if it were
// air: for walking, headroom and falling. Its owner is looked up only for a DOOR cell, so the
// common path costs one more comparison. `ow` is the worker's owner.
function solidAt(world, cells, b, z, ow) {
  if (z >= LEVELS) return false;
  const m = cells[b + z];
  return SOLID[m] === 1 && (m !== DOOR || doorBlocks(world, b, z, ow));
}

/** A worker can stand with its feet at level f: solid below, feet and head cells not solid. */
function standable(world, cells, b, f, ow) {
  return f >= 1 && f < LEVELS && solidAt(world, cells, b, f - 1, ow) && !solidAt(world, cells, b, f, ow) &&
    !solidAt(world, cells, b, f + 1, ow);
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
function digWork(world, cells, b, g, speed, ow) {
  let work = 0;
  for (let z = g; z <= g + 1 && z < LEVELS; z++) {
    const m = cells[b + z];
    if (!solidAt(world, cells, b, z, ow)) continue;
    const t = DIG_TICKS[m];
    if (t === DIG_NEVER) return DIG_NEVER;
    // A shovel divides the time for each cell, rounded up (speed 1: bare hands).
    work += ((t + speed - 1) / speed) | 0;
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
  const z = ws.z[i], ow = ws.owner[i];
  if (!solidAt(world, cells, b, z, ow) && !solidAt(world, cells, b, z + 1, ow)) return true;
  for (let f = z + 1; f <= z + PUSH_UP_LEVELS && f < LEVELS; f++) {
    if (!solidAt(world, cells, b, f, ow) && !solidAt(world, cells, b, f + 1, ow)) {
      ws.z[i] = f;
      stopMove(ws, i);
      // The place it was digging out was measured from its old level: start again.
      if (ws.state[i] === W_DIG) abandonDig(ws, i);
      markKnownByWorker(world, i);
      return true;
    }
  }
  killWorker(world, i, WHY_DIED_CRUSHED);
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
  if (!solidAt(world, cells, b, z - 1, ws.owner[i])) { startFall(ws, i); return false; }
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
  const brain = hasBrain(ws, i);
  // Milestone 5a: a worker with a foe fights first (fight.js), whatever its list says; the brain
  // only thinks when it does not. A time limit on a Fight or Guard step still ends that step.
  let fight = FIGHT_NONE;
  if (ws.foe[i] !== NO_FOE) {
    if (ws.scroll[i] >= 0 && onFightStep(world, i) && stepTimeUp(world, i)) forgetFoe(ws, i);
    else fight = fightTurn(world, ws, i);
  }
  if (fight === FIGHT_NONE) {
    // A beaten player's workers drop what they are doing and stand where they are.
    if (world.beaten[ws.owner[i]] === 1) { standBeaten(ws, i); return; }
    if (brain) think(world, i);
    // The step chose an enemy (Fight, Guard here): the fight starts now.
    if (ws.foe[i] !== NO_FOE) fight = fightTurn(world, ws, i);
  }
  if (fight === FIGHT_STRIKE || (fight === FIGHT_NONE && ws.moving[i] === 0)) { stopMove(ws, i); return; }
  const chase = fight === FIGHT_CHASE;
  const pacing = !chase && ws.pacing[i] !== 0, homing = !chase && ws.homing[i] !== 0;
  // A pacing worker walks straight to and fro; one going home never digs, nor one chasing a foe.
  const mode = chase || pacing || homing ? DIG_NONE : ws.dig[i];
  // A brain that noticed something nearby (or a foe) steps straight toward it (no roads);
  // otherwise the worker walks the way it faces.
  const aim = ws.aimDir[i];
  let d = aim !== NO_STEP ? aim : ws.dir[i];
  if (aim === NO_STEP && !pacing && mode === DIG_NONE && (ws.followPath[i] !== 0 || homing) &&
    (world.flags[ws.y[i] * world.width + ws.x[i]] & FLAG_PATH) !== 0) {
    d = roadStep(world, ws, i, d);
  }
  const nx = ws.x[i] + DX[d], ny = ws.y[i] + DY[d];
  const z = ws.z[i], ow = ws.owner[i];
  let f = -1;
  if (nx >= 0 && ny >= 0 && nx < world.width && ny < world.height) {
    const cells = world.cells;
    const b = (ny * world.width + nx) * LEVELS;
    if (mode !== DIG_NONE) {
      // The place it wants: feet one lower, level or one higher. Only its two cells count; with
      // nothing solid in them it simply walks by the rules below, like anyone else.
      const g = z + DIG_RISE[mode];
      const work = digWork(world, cells, b, g, digSpeed(ws, i), ow);
      if (work === DIG_NEVER) {
        if (brain) { ws.blocked[i] = 1; ws.blockWhy[i] = WHY_BEDROCK; }
        else ws.dir[i] = OPPOSITE[d];
        stopMove(ws, i);
        return;
      }
      if (work !== 0) {
        startDig(ws, i, d, g, work, advance);
        return;
      }
    }
    if (standable(world, cells, b, z, ow)) f = z;              // level
    else if (standable(world, cells, b, z - 1, ow)) f = z - 1; // one down
    else if (standable(world, cells, b, z + 1, ow)) f = z + 1; // one up
    // A drop: feet and head fit at its own level, yet no standing place one level down either
    // (that would have been taken above), so it walks in and falls.
    else if (!solidAt(world, cells, b, z, ow) && !solidAt(world, cells, b, z + 1, ow)) f = z;
    // A drop under an overhang: the place one level down has room for feet and head but no
    // floor (for example where a ramp dug down broke into a cavern). It steps down into it and
    // falls.
    else if (z >= 2 && !solidAt(world, cells, b, z - 1, ow) && !solidAt(world, cells, b, z, ow)) f = z - 1;
  }
  if (f < 0) {
    // Chasing a foe and blocked: it finds no way round, and gives the foe up. On a Fight or Guard
    // step that is trouble like any other (the brain sees `blocked`); in self-defence it simply
    // goes on with its list. A raw walker does not turn: the chase was not its own way.
    if (chase) {
      forgetFoe(ws, i);
      if (brain && onFightStep(world, i)) ws.blocked[i] = 1;
      stopMove(ws, i);
      return;
    }
    // A wall, a cliff, too little headroom, bedrock in a digger's way or the map edge: turn
    // around, try again next tick. A worker with a brain stands and reports it instead (and what
    // blocked it, for the event log).
    if (brain) { ws.blocked[i] = 1; ws.blockWhy[i] = blockReason(world, nx, ny, z); }
    else ws.dir[i] = OPPOSITE[d];
    stopMove(ws, i);
    return;
  }
  ws.tx[i] = nx; ws.ty[i] = ny; ws.tz[i] = f;
  const ticks = STEP_TICKS[d] + paceOffset(world, i);
  ws.moveTicks[i] = ticks < 1 ? 1 : ticks > 255 ? 255 : ticks;
  ws.moveDone[i] = advance ? 1 : 0;
  ws.lastStep[i] = d;
}

/**
 * A worker of a beaten player (milestone 5a): whatever it was doing is dropped, and it stands
 * where it is. It still defends itself (decide asks the fight first).
 */
function standBeaten(ws, i) {
  ws.crewOf[i] = -1;
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  ws.aimDir[i] = NO_STEP; ws.seekKind[i] = SEEK_NONE; ws.seekAt[i] = -1;
  ws.blocked[i] = 0;
  stopMove(ws, i);
}

/**
 * Following a road, for a worker standing on a road tile: among the 8 tiles around it, leaving
 * out the one it just came from, the road tiles it can step to (level, one down or one up), the
 * one whose direction is closest to the way it faces. When two are equally close (45 degrees or
 * 90 degrees either side), the one where the road goes on (the tile one more step the same way is
 * road too) wins, so a worker gets round a bend of a two-wide road instead of stepping onto the
 * lane's last tile; if that does not decide, the one first found going clockwise from the facing.
 * Nothing within 90 degrees: straight on (off the road). Returns the direction of the step to
 * take; the facing itself does not change.
 */
function roadStep(world, ws, i, d) {
  const last = ws.lastStep[i];
  const back = last === NO_STEP ? NO_STEP : OPPOSITE[last];
  if (roadCandidate(world, ws, i, d, back)) return d;
  for (let k = 1; k <= 2; k++) {
    const cw = (d + k) & 7, ccw = (d - k) & 7;  // clockwise first
    const a = roadCandidate(world, ws, i, cw, back);
    const b = roadCandidate(world, ws, i, ccw, back);
    if (a && b) return roadGoesOn(world, ws, i, ccw) && !roadGoesOn(world, ws, i, cw) ? ccw : cw;
    if (a) return cw;
    if (b) return ccw;
  }
  return d;
}

/** Is the tile in direction s a road tile worker i can step to (and not the one it came from)? */
function roadCandidate(world, ws, i, s, back) {
  if (s === back) return false;
  const nx = ws.x[i] + DX[s], ny = ws.y[i] + DY[s];
  if (nx < 0 || ny < 0 || nx >= world.width || ny >= world.height) return false;
  const t = ny * world.width + nx;
  if ((world.flags[t] & FLAG_PATH) === 0) return false;
  const b = t * LEVELS, z = ws.z[i], cells = world.cells, ow = ws.owner[i];
  return standable(world, cells, b, z, ow) || standable(world, cells, b, z - 1, ow) ||
    standable(world, cells, b, z + 1, ow);
}

/** Is the tile two steps from worker i in direction s road (the road goes on that way)? */
function roadGoesOn(world, ws, i, s) {
  const nx = ws.x[i] + 2 * DX[s], ny = ws.y[i] + 2 * DY[s];
  if (nx < 0 || ny < 0 || nx >= world.width || ny >= world.height) return false;
  return (world.flags[ny * world.width + nx] & FLAG_PATH) !== 0;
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
  if (fallen > SAFE_FALL) { killWorker(world, i, WHY_DIED_FALL); return; }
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
  const ox = ws.x[i], oy = ws.y[i];
  ws.x[i] = ws.tx[i]; ws.y[i] = ws.ty[i]; ws.z[i] = ws.tz[i];
  stopMove(ws, i);
  // Jobs and rounds: a worker with a brain remembers the step (its trail), whatever caused it,
  // except on the stretch of a walk home it makes by compass once its trail ran out.
  if (ws.scroll[i] !== SCROLL_RAW && (ws.homeWhy[i] === HOME_NONE || ws.homeCompass[i] === 0)) {
    trailStep(ws, i, COMPASS[(sign(ws.y[i] - oy) + 1) * 3 + sign(ws.x[i] - ox) + 1]);
  }
  // The brain counts the tiles walked in its step (for tile limits); pacing does not count, nor
  // walking toward a foe, nor walking home.
  if (ws.pacing[i] === 0 && ws.fight[i] === FIGHT_NONE && ws.scroll[i] >= 0 && ws.homeWhy[i] === HOME_NONE &&
    ws.stepTiles[i] < 65535) ws.stepTiles[i]++;
  // Feet on the open surface (not in a tunnel under it): the tile wears toward a path.
  if (ws.z[i] === world.top[ws.y[i] * world.width + ws.x[i]] + 1) wearTile(world, ws.x[i], ws.y[i]);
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
  // A step's time limit ends it whatever the worker was doing, also in the middle of a dig.
  if (ws.scroll[i] >= 0 && stepTimeUp(world, i)) {
    abandonDig(ws, i);
    decide(world, ws, i, true);
    return;
  }
  // A digger that was struck (it has a foe) or whose player is beaten stops digging at once and
  // decides as a walker standing still would: it fights, or stands.
  if (ws.state[i] !== W_DIG || ws.dir[i] !== ws.digDir[i] || ws.foe[i] !== NO_FOE ||
    world.beaten[ws.owner[i]] === 1) {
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
  let dug = 0;
  for (let z = g; z <= g + 1 && z < LEVELS; z++) {
    const m = cells[b + z];
    if (SOLID[m] === 1 && DIG_TICKS[m] !== DIG_NEVER && setCell(world, nx, ny, z, AIR)) dug++;
  }
  // Each cell dug with a shovel's help uses it once.
  wearShovel(ws, i, dug);
  abandonDig(ws, i);
  // Workers already stepped this tick that stood on a cell that just went start falling now,
  // so no worker is left walking on air at the end of a tick. Later slots see it themselves.
  for (let j = 0; j < i; j++) {
    const s = ws.state[j];
    if (s === W_NONE || s === W_FALL || ws.x[j] !== nx || ws.y[j] !== ny || ws.inKeep[j] !== 0) continue;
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
  const ow = ws.owner[i];
  if (solidAt(world, cells, b, ws.z[i] - 1, ow)) { land(world, ws, i); return; }
  if (ws.moveTicks[i] === 0) startFallLevel(ws, i);
  if (++ws.moveDone[i] < ws.moveTicks[i]) return;
  const z = ws.z[i] - 1;
  ws.z[i] = z;
  if (ws.fallen[i] < 255) ws.fallen[i]++;
  // The bedrock floor at level 0 is always solid, so every fall ends.
  if (solidAt(world, cells, b, z - 1, ow)) land(world, ws, i);
  else startFallLevel(ws, i);
}

function stepDrowner(world, ws, i) {
  if (!unstick(world, ws, i)) return;
  const cells = world.cells;
  const x = ws.x[i], y = ws.y[i], z = ws.z[i];
  const b = (y * world.width + x) * LEVELS;
  if (!solidAt(world, cells, b, z - 1, ws.owner[i])) { startFall(ws, i); return; }
  // The water went (blasted away) or a body pushed it up into the shallows: it walks on.
  if (!deepWater(cells, b, z)) { ws.state[i] = W_WALK; return; }
  if (--ws.timer[i] > 0) return;
  // Gone. The body goes into the lowest water cell of the column under the worker (with a solid
  // floor under its feet, that is the feet cell).
  let bz = z;
  while (bz > 1 && LIQUID[cells[b + bz - 1]] === 1) bz--;
  killWorker(world, i, WHY_DIED_DROWN);
  setCell(world, x, y, bz, BODY);
  // Workers already stepped this tick may now stand in the new body: push them up now, so no
  // worker is ever left inside a solid cell at the end of a tick.
  for (let j = 0; j < ws.count; j++) {
    if (ws.state[j] === W_NONE || ws.x[j] !== x || ws.y[j] !== y || ws.inKeep[j] !== 0) continue;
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
  h = hash32(h ^ (ws.dig[i] | (ws.digDir[i] << 8) | (ws.digZ[i] << 16)));
  // The body's new fields and the brain's.
  h = hash32(h ^ (ws.gen[i] | (ws.moving[i] << 16) | (ws.followPath[i] << 17) |
    (ws.homing[i] << 18) | (ws.blocked[i] << 20) | (ws.lastStep[i] << 21) | (ws.action[i] << 25)));
  h = hash32(h ^ (ws.actTimer[i] | (ws.loadRes[i] << 16) | (ws.loadAmount[i] << 24)));
  h = hash32((h + ws.actTarget[i]) | 0);
  h = hash32((h + ws.scroll[i]) | 0);
  h = hash32(h ^ (ws.list[i] | (ws.step[i] << 8) | (ws.stepBegun[i] << 16) | (ws.resumeStep[i] << 24)));
  h = hash32((h + ws.stepTicks[i]) | 0);
  h = hash32(h ^ (ws.stepTiles[i] | (ws.stuckTimer[i] << 16)));
  h = hash32(h ^ (ws.halted[i] | (ws.idle[i] << 8) | (ws.pacing[i] << 16) | (ws.homeward[i] << 24)));
  h = hash32(h ^ (ws.toolKind[i] | (ws.toolTier[i] << 8) | (ws.toolUses[i] << 16)));
  h = hash32(h ^ (ws.seekKind[i] | (ws.aimDir[i] << 8)));
  h = hash32((h + ws.seekAt[i]) | 0);
  // Milestone 5a: health, the hand weapon, the fight.
  h = hash32(h ^ (ws.health[i] | (ws.weapon[i] << 8) | (ws.weaponBlows[i] << 16)));
  h = hash32((h + ws.foe[i]) | 0);
  h = hash32(h ^ (ws.fight[i] | (ws.blowTimer[i] << 8)));
  h = hash32((h + ws.post[i]) | 0);
  h = hash32((h + ws.crewOf[i]) | 0);
  h = hash32((h + ws.crewShots[i]) | 0);
  // Jobs and rounds: why it walks home, the compass stretch, the list to resume, the bare-hand
  // blow count, and the trail (its ring position and every remembered step, oldest first).
  h = hash32(h ^ (ws.homeWhy[i] | (ws.homeCompass[i] << 8) | (ws.resumeList[i] << 16) | (ws.handBlows[i] << 24)));
  const len = ws.trailLen[i];
  h = hash32(h ^ (ws.trailHead[i] | (len << 16)));
  for (let k = 0; k < len; k++) h = hash32((h + trailAt(ws, i, k) + 1) | 0);
  // 0.1.01: inside a keep (mixed only then, so other workers keep the share they had).
  if (ws.inKeep[i] !== 0) h = hash32((hash32(h ^ (ws.inKeep[i] + 0x4ee9)) + ws.keepSince[i]) | 0);
  // (and where "when stuck" last ran for a failed step, mixed in only while set)
  if (ws.stuckTile[i] !== -1) h = hash32((h + ws.stuckTile[i] + 0x57c4) | 0);
  const base = i * REPEAT_SLOTS;
  for (let r = 0; r < REPEAT_SLOTS; r++) {
    const v = ws.repeat[base + r];
    if (v !== 0) h = hash32(h ^ (r | (v << 8)));
  }
  return h;
}

/**
 * One unsigned 32-bit number over everything that must be equal on every device: the cells and
 * objects (world.checksum covers both), what each player knows (world.knownSum), the tiles'
 * flags, the tick, every live worker, the order free slots will be reused in and the
 * generation of every slot, the stock, the scrolls (names included), the gate scrolls and the
 * rules; the pieces, ruins and castles (milestone 4); health, weapons, fights, guard posts, the
 * castles' hold counters, taken and beaten, the beaten players and the end of the match
 * (milestone 5a). Computed on demand, not kept running (except the parts named, which are).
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
  for (let k = 0; k < ws.used; k++) h = hash32((h + ws.gen[k]) | 0);

  const stock = world.stock;
  for (let k = 0; k < MAX_PLAYERS * RESOURCES.length; k++) h = hash32((h + stock[k]) | 0);
  h = hash32(h ^ scrollsChecksum(world));
  const stores = world.stores;
  for (let k = 0; k < stores.length; k++) {
    h = hash32(h ^ (stores[k].owner | (stores[k].x << 4) | (stores[k].y << 18)));
  }
  h = hash32((h + world.rules.spawnTicks) | 0);
  h = hash32((h + world.rules.workerCap) | 0);
  h = hash32((h + (world.rules.workerFood | 0)) | 0);
  // (Mixed in only when set, so that worlds without it keep the checksum they had.)
  if (world.rules.workerFoodStep | 0) h = hash32((h + (world.rules.workerFoodStep | 0) + 0x5f00d) | 0);
  // 0.1.01: each worker's own pace (mixed in only when set, as above).
  // keepWorkers: mixed in only when switched off (the default is on).
  if (world.rules.keepWorkers !== undefined && !(world.rules.keepWorkers > 0)) h = hash32((h + 0x6ee90ff) | 0);
  if (world.rules.paceSpread | 0) h = hash32((h + (world.rules.paceSpread | 0) + 0x9ace5) | 0);
  const start = world.rules.startStock;
  if (start) for (let r = 0; r < start.length; r++) h = hash32((h + (start[r] | 0)) | 0);
  // How worn each tile is (flags, which hold the paths, are summed above).
  const wear = world.wear;
  let wearSum = 0;
  for (let t = 0, n = wear.length; t < n; t++) {
    if (wear[t] !== 0) wearSum = (wearSum + hash32((Math.imul(t, 256) + wear[t]) ^ 0x3ea7)) >>> 0;
  }
  h = hash32(h ^ wearSum);
  // Milestone 4: the pieces and ruins, and each castle's keep, door, fall and keep stone.
  h = hash32(h ^ piecesChecksum(world));
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) {
    const c = castles[k];
    h = hash32((h + (c.keep === undefined ? -1 : c.keep)) | 0);
    h = hash32((h + (c.door === undefined ? -1 : c.door)) | 0);
    h = hash32((h + (c.fallen === undefined ? -1 : c.fallen)) | 0);
    h = hash32((h + (c.keepStone | 0)) | 0);
    // Milestone 5a: the hold counter, taken, beaten.
    h = hash32((h + (c.hold | 0)) | 0);
    h = hash32((h + (c.taken === undefined ? -1 : c.taken)) | 0);
    h = hash32((h + (c.takenBy === undefined ? -1 : c.takenBy)) | 0);
    h = hash32((h + (c.beaten === undefined ? -1 : c.beaten)) | 0);
    h = hash32((h + (c.beatenHow | 0)) | 0);
    // 0.1.01: the keep's free-worker count (mixed in only when not 0).
    if (c.keepTimer | 0) h = hash32((h + (c.keepTimer | 0) + 0x6ee9) | 0);
  }
  // Milestone 5a: beaten players and the end of the match.
  const beaten = world.beaten;
  for (let p = 0; p < MAX_PLAYERS; p++) h = hash32((h + beaten[p]) | 0);
  // (Jobs and rounds: each scroll's wanted number is in scrollsChecksum, the trails and the walk
  // home in each worker's share.)
  // Milestone 5b: siege weapons, shots in flight, the world's generator, the scatter switch.
  h = hash32(h ^ enginesChecksum(world));
  h = hash32((h + world.rng[0]) | 0);
  h = hash32((h + (world.rules.noScatter | 0)) | 0);
  const over = world.over;
  h = hash32((h + (over === null ? -2 : over.tick)) | 0);
  h = hash32((h + (over === null ? -2 : over.winner)) | 0);
  // Milestone 6: the tiles each player has seen (world.seenSum; what is watched now is derived).
  h = hash32(h ^ world.seenSum);
  // 0.1.01: the keep archers' quivers and their last shots (0, and so left out, before any shot).
  const arch = archersChecksum(world);
  if (arch !== 0) h = hash32(h ^ arch);
  return h;
}
