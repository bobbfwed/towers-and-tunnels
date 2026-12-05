// New workers come out of the castle gates (PLAN 4.2), when world.rules switch it on: every
// rules.spawnTicks ticks, each castle whose owner has fewer than rules.workerCap live workers
// (milestone 4: below its own cap, the rules' cap raised by the stone its keep was given; see
// workerCapOf in pieces.js) lets one out at its home tile (outside its door), facing away from the
// keep. Jobs and rounds (2026-12-04): it comes out with no scroll, at home, so on its first think
// it takes a job as every worker with no scroll at home does: the managed job shortest of workers
// by share of its wanted number, else the gate's scroll, else it waits there (directives.js). With
// rules.workerFood above 0, a worker costs that much food from its owner's stock: with too little
// food, none comes out. Economy that lasts (2026-12-05): with rules.workerFoodStep above 0 the price
// grows with the castle: workerFood + workerFoodStep x (its owner's live workers).
// Called by stepWorld after the workers have been stepped.

import {
  W_NONE, DIR_E, RES_FOOD, RESOURCES, MAX_PLAYERS, KEEP_WORKER_POINTS, KEEP_WORKERS_MAX, EV_WORKER_MADE,
  WHY_NONE,
} from './constants.js';
import { logEvent } from './events.js';
import { P_STANDING } from './piece-store.js';
import { spawnWorker } from './workers.js';
import { assignScroll, compassDir } from './directives.js';
import { workerCapOf } from './pieces.js';
import { castleBeaten } from './conquest.js';

export function spawnFromGates(world) {
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) {
    const c = castles[k];
    // A beaten castle lets out no more workers (milestone 5a).
    if (castleBeaten(c)) continue;
    const cap = workerCapOf(world, c);
    const ws = world.workers; // read afresh: a spawn may have grown the arrays
    let alive = 0;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === c.owner) alive++;
    if (alive >= cap) continue;
    const food = (world.rules.workerFood | 0) + (world.rules.workerFoodStep | 0) * alive;
    const store = c.owner * RESOURCES.length + RES_FOOD;
    if (food > 0 && world.stock[store] < food) continue;
    const i = spawnWorker(world, c.owner, c.gateX, c.gateY, compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E));
    if (i < 0) continue;
    if (food > 0) world.stock[store] -= food;
    assignScroll(world, i, -1);
    logEvent(world, EV_WORKER_MADE, WHY_NONE, i, 0, -1, -1, 0, food);
  }
}

// ---------------------------------------------------------------------------------------------
// Free workers from the keep (0.1.01; the owner: "A keep must always generate a worker ... it should
// scale ... If the player has 0 workers, the keep makes workers every 15 seconds. If they have 5
// workers, it's every 30 seconds. If they have 50, it's every 5 minutes, and if it's 99 it's every
// 30 minutes"). With rules.keepWorkers on (the default), every castle whose keep stands and whose
// player is not beaten counts the ticks since its keep last made a free worker (castle.keepTimer,
// from the start); when the count reaches keepWorkerTicks(n) for the player's live workers n now, a
// worker comes out at the home tile for nothing, exactly as a bought one does, and the count starts
// again. Losing workers shortens the wait at once. Food still buys workers (spawnFromGates), in
// addition; a bought worker does not reset the count.
// ---------------------------------------------------------------------------------------------

const POINTS_N = Int32Array.from(KEEP_WORKER_POINTS, (q) => q[0]);
const POINTS_T = Int32Array.from(KEEP_WORKER_POINTS, (q) => q[1]);
const MIN_TICKS = POINTS_T[0];
// Live workers per player (scratch, refilled when a keep's count is due).
const alive = new Int32Array(MAX_PLAYERS);

/**
 * The ticks between two free workers for a player with n live workers: straight lines between the
 * points of KEEP_WORKER_POINTS, rounded down; 0 (none) at KEEP_WORKERS_MAX or more.
 */
export function keepWorkerTicks(n) {
  if (n >= KEEP_WORKERS_MAX) return 0;
  if (n <= POINTS_N[0]) return POINTS_T[0];
  for (let k = 1; k < POINTS_N.length; k++) {
    if (n <= POINTS_N[k]) {
      const n0 = POINTS_N[k - 1], t0 = POINTS_T[k - 1];
      return t0 + (((POINTS_T[k] - t0) * (n - n0)) / (POINTS_N[k] - n0) | 0);
    }
  }
  return POINTS_T[POINTS_T.length - 1];
}

/** One tick of the keeps' free workers (step.js, after the workers, when rules.keepWorkers is on). */
export function freeWorkers(world) {
  const castles = world.castles;
  let counted = false;
  for (let k = 0; k < castles.length; k++) {
    const c = castles[k];
    c.keepTimer = (c.keepTimer | 0) + 1;
    // Nothing can be due before the shortest interval: the live workers are counted only then.
    if (c.keepTimer < MIN_TICKS || castleBeaten(c) || world.beaten[c.owner] === 1) continue;
    const s = c.keep === undefined ? -1 : c.keep;
    if (s < 0 || s >= world.pieces.count || world.pieces.state[s] !== P_STANDING) continue;
    if (!counted) {
      alive.fill(0);
      const ws = world.workers;
      for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE) alive[ws.owner[i]]++;
      counted = true;
    }
    const due = keepWorkerTicks(alive[c.owner]);
    if (due === 0 || c.keepTimer < due) continue;
    const i = spawnWorker(world, c.owner, c.gateX, c.gateY, compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E));
    if (i < 0) continue;
    c.keepTimer = 0;
    alive[c.owner]++;
    assignScroll(world, i, -1);
    logEvent(world, EV_WORKER_MADE, WHY_NONE, i, 0, -1, -1, 1, 0);
  }
}
