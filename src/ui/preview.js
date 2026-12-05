// The path preview (PLAN 4.4), for jobs and rounds (PLAN section 2): one whole round of a list as
// it now stands, for a worker starting at the castle door: the way out, the work, and the way home
// (the worker retraces its steps), up to PREVIEW_TICKS of the worker's time. It is worked out with
// the real rules on a copy of the world (cloneForPreview): one ghost worker is put in the copy at
// the home tile, given the list as a custom scroll by commands on the copy, and the copy is
// stepped. Nothing done there reaches the real world. No DOM here, so it is tested in Node; the
// page spreads a run over a few frames (advance).
//
// The result is the tiles the ghost stood on, in order, each with what it mostly did there (walk,
// gather, dig, stand) and for how long, whether it was on its way home there (`back`), and how the
// run ended:
//   home     the round is over: home, unloading what it carries (`carried`, `carriedRes`)
//   gaveup   a step failed (`gaveStep`: which, -1 none): it gives the round up and walks home
//   stuck    pacing on its way home (the way home is closed)
//   fell     killed by a fall               drowned  in deep water
//   lost     gone some other way (crushed)
//   walking  still walking at the end       working  busy on the spot at the end

import { W_NONE, W_FALL, W_DROWN, W_DIG, DIR_E, TICKS_PER_SECOND } from '../sim/constants.js';
import { cloneForPreview } from '../sim/roster.js';
import {
  spawnWorker, workerHandle, ACT_GATHER, ACT_GATHER_CELL, ACT_TAKE_PILE, HOME_NONE, HOME_ROUND,
  HOME_GAVE_UP, HOME_RETRY,
} from '../sim/workers.js';
import { applyCommand } from '../sim/commands.js';
import { stepWorld } from '../sim/step.js';
import { castleOf, compassDir } from '../sim/directives.js';

export const PREVIEW_TICKS = 90 * TICKS_PER_SECOND;
export const PV_WALK = 0, PV_GATHER = 1, PV_DIG = 2, PV_STAND = 3;
export const END_WORDS = {
  walking: 'walks on', working: 'still at work', stuck: 'stuck on the way home', fell: 'falls', drowned: 'drowns',
  home: 'home, unloads', gaveup: 'gives up', lost: 'lost', none: '',
};
// Which kind wins for a tile where the ghost did several things.
const KIND_RANK = [0, 3, 2, 1];

/** Where worker `slot` of the real world stands: its tile, facing, load (for automated checks). */
export function workerStart(world, slot) {
  const ws = world.workers;
  if (slot < 0 || slot >= ws.count || ws.state[slot] === W_NONE) return null;
  return {
    owner: ws.owner[slot], x: ws.x[slot], y: ws.y[slot], z: ws.z[slot], dir: ws.dir[slot],
    loadRes: ws.loadRes[slot], loadAmount: ws.loadAmount[slot],
  };
}

/**
 * Where a round of player p starts: on the home tile outside its door, facing away from the keep
 * (as every round does), carrying nothing. Every round starts there, so the preview always does.
 */
export function gateStart(world, p) {
  const c = castleOf(world, p);
  if (!c) return null;
  return {
    owner: p, x: c.gateX, y: c.gateY, z: world.top[c.gateY * world.width + c.gateX] + 1,
    dir: compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E), loadRes: 0, loadAmount: 0,
  };
}

/** Two starts are the same place, facing and load. */
export function sameStart(a, b) {
  return !!a && !!b && a.owner === b.owner && a.x === b.x && a.y === b.y && a.z === b.z && a.dir === b.dir &&
    a.loadAmount === b.loadAmount && (a.loadAmount === 0 || a.loadRes === b.loadRes);
}

/**
 * Sets up a preview of scroll definition `def` ({ main, stuck, done }) for a worker starting at
 * `start` (gateStart, or any place: away from home the ghost first walks home, as a worker given a
 * job there does). Returns a run: call run.advance(n) until it returns true; then run.result holds
 * { n, x, y, z, kind, stood, back (n tiles), end, endDir, ticks, outTiles, homeTiles, carried,
 * carriedRes, gaveStep, gaveList, gaveAt }. Returns null if the copy refuses the list.
 */
export function createPreviewRun(world, start, def, ticks = PREVIEW_TICKS) {
  const copy = cloneForPreview(world);
  const p = start.owner;
  const i = spawnWorker(copy, p, start.x, start.y, start.dir);
  if (i < 0) return null;
  const ws = copy.workers;
  // The ghost stands where the worker stands, also underground (spawnWorker puts it on top of
  // the column), and carries what it carries. This writes only to the copy.
  ws.z[i] = start.z; ws.tz[i] = start.z;
  ws.loadRes[i] = start.loadRes; ws.loadAmount[i] = start.loadAmount;
  const scroll = { name: '', colour: 0, custom: true, main: def.main, stuck: def.stuck || [], done: def.done || [] };
  if (!applyCommand(copy, { t: 'createScroll', p, scroll })) return null;
  if (!applyCommand(copy, { t: 'assign', p, workers: [workerHandle(copy, i)], id: copy.lastScrollId })) return null;

  const cap = ticks + 2;
  const out = {
    n: 0, x: new Int32Array(cap), y: new Int32Array(cap), z: new Int32Array(cap), kind: new Uint8Array(cap),
    stood: new Int32Array(cap), back: new Uint8Array(cap), end: 'walking', endDir: start.dir, ticks: 0,
    outTiles: 0, homeTiles: 0, carried: 0, carriedRes: 0, gaveStep: -1, gaveList: 0, gaveAt: -1,
  };
  const push = (x, y, z, back) => {
    const k = out.n++;
    out.x[k] = x; out.y[k] = y; out.z[k] = z; out.kind[k] = PV_WALK; out.stood[k] = 0; out.back[k] = back;
    if (k > 0) { if (back) out.homeTiles++; else out.outTiles++; }
  };
  push(ws.x[i], ws.y[i], ws.z[i], 0);
  // The round begins once the ghost is on its list (a ghost started away from home walks home first).
  let lastState = ws.state[i], done = false, t = 0, begun = ws.homeWhy[i] === HOME_NONE;
  let lastWhy = ws.homeWhy[i], lastStep = ws.step[i], lastList = ws.list[i];

  function finish(end) {
    out.end = end;
    out.ticks = t;
    if (ws.state[i] !== W_NONE) out.endDir = ws.dir[i];
    done = true;
  }

  return {
    get done() { return done; },
    result: out,
    world: copy,
    /** Steps the copy up to n more ticks. Returns true when the run is complete. */
    advance(n = ticks) {
      for (let s = 0; s < n && !done; s++) {
        if (t >= ticks) {
          const walking = ws.moving[i] !== 0 || ws.moveTicks[i] > 0;
          finish(walking ? 'walking' : 'working');
          break;
        }
        stepWorld(copy);
        t++;
        const st = ws.state[i];
        if (st === W_NONE) { finish(lastState === W_DROWN ? 'drowned' : lastState === W_FALL ? 'fell' : 'lost'); break; }
        lastState = st;
        const why = ws.homeWhy[i];
        if (!begun) begun = why === HOME_NONE;
        // Gave the round up: a step failed. Which step, and where; then it walks home (shown).
        if (begun && out.gaveStep < 0 && (why === HOME_GAVE_UP || why === HOME_RETRY)) {
          out.gaveStep = lastStep; out.gaveList = lastList; out.gaveAt = out.n - 1;
        }
        // Home after giving up: it waits a moment there, then tries the round again.
        if (begun && why === HOME_RETRY) { finish('gaveup'); break; }
        // The round is over: home, unloading (or with nothing to unload, straight on).
        if (begun && lastWhy === HOME_ROUND && why !== HOME_ROUND) {
          finish('home');
          break;
        }
        // What it carries home (read until the load goes into the stock at the door).
        if (why === HOME_ROUND && (lastWhy !== HOME_ROUND || ws.loadAmount[i] > 0)) { out.carried = ws.loadAmount[i]; out.carriedRes = ws.loadRes[i]; }
        lastWhy = why; lastStep = ws.step[i]; lastList = ws.list[i];
        const back = why !== HOME_NONE && why !== HOME_RETRY ? 1 : 0;
        const k = out.n - 1;
        if (ws.x[i] !== out.x[k] || ws.y[i] !== out.y[k] || ws.z[i] !== out.z[k]) push(ws.x[i], ws.y[i], ws.z[i], back);
        const m = out.n - 1;
        const a = ws.action[i];
        let kind = PV_WALK;
        if (st === W_DIG) kind = PV_DIG;
        else if (a === ACT_GATHER || a === ACT_GATHER_CELL || a === ACT_TAKE_PILE) kind = PV_GATHER;
        else if (st !== W_FALL && ws.moveTicks[i] === 0 && ws.moving[i] === 0) kind = PV_STAND;
        if (kind !== PV_WALK) out.stood[m]++;
        if (KIND_RANK[kind] > KIND_RANK[out.kind[m]]) out.kind[m] = kind;
        if (st === W_DROWN) { finish('drowned'); break; }
        if (ws.pacing[i] !== 0) { finish('stuck'); break; }
      }
      return done;
    },
  };
}

/** Runs a whole preview at once (for tests and measurements). Returns the result, or null. */
export function runPreview(world, start, def, ticks = PREVIEW_TICKS) {
  const run = createPreviewRun(world, start, def, ticks);
  if (!run) return null;
  run.advance(ticks + 1);
  return run.result;
}
