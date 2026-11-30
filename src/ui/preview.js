// The path preview (PLAN 4.4): where one worker following a list as it now stands would walk in
// the next 30 seconds. It is worked out with the real rules on a copy of the world
// (cloneForPreview): one ghost worker is put in the copy, given the list as a custom scroll by
// commands on the copy, and the copy is stepped. Nothing done there reaches the real world.
// No DOM here, so it is tested in Node; the page spreads a run over a few frames (advance).
//
// The result is the tiles the ghost stood on, in order, each with what it mostly did there
// (walk, gather, dig, stand) and for how long, and how the run ended:
//   walking  still walking at the end       working  busy on the spot at the end
//   stuck    marked stuck, or pacing        fell     killed by a fall
//   drowned  in deep water                  home     came home with nothing left to do
//   lost     gone some other way (crushed)

import { W_NONE, W_FALL, W_DROWN, W_DIG, DIR_E, TICKS_PER_SECOND } from '../sim/constants.js';
import { cloneForPreview } from '../sim/roster.js';
import { spawnWorker, workerHandle, ACT_GATHER, ACT_GATHER_CELL, ACT_TAKE_PILE } from '../sim/workers.js';
import { applyCommand } from '../sim/commands.js';
import { stepWorld } from '../sim/step.js';
import { castleOf, compassDir } from '../sim/directives.js';

export const PREVIEW_TICKS = 30 * TICKS_PER_SECOND;
export const PV_WALK = 0, PV_GATHER = 1, PV_DIG = 2, PV_STAND = 3;
export const END_WORDS = {
  walking: 'walks on', working: 'still at work', stuck: 'stuck', fell: 'falls', drowned: 'drowns',
  home: 'home', lost: 'lost', none: '',
};
// Which kind wins for a tile where the ghost did several things.
const KIND_RANK = [0, 3, 2, 1];

/** Where worker `slot` of the real world would start a preview: its tile, facing, load. */
export function workerStart(world, slot) {
  const ws = world.workers;
  if (slot < 0 || slot >= ws.count || ws.state[slot] === W_NONE) return null;
  return {
    owner: ws.owner[slot], x: ws.x[slot], y: ws.y[slot], z: ws.z[slot], dir: ws.dir[slot],
    loadRes: ws.loadRes[slot], loadAmount: ws.loadAmount[slot],
  };
}

/** Where a new worker of player p starts: on its gate tile, facing away from the keep (as spawn.js does). */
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
 * `start` (workerStart or gateStart). Returns a run: call run.advance(n) until it returns true;
 * then run.result holds { n, x, y, z, kind, stood (Int32Arrays, n tiles), end, endDir, ticks }.
 * Returns null if the copy refuses the list.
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
    stood: new Int32Array(cap), end: 'walking', endDir: start.dir, ticks: 0,
  };
  const push = (x, y, z) => { const k = out.n++; out.x[k] = x; out.y[k] = y; out.z[k] = z; out.kind[k] = PV_WALK; out.stood[k] = 0; };
  push(ws.x[i], ws.y[i], ws.z[i]);
  let lastState = ws.state[i], done = false, t = 0;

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
          const stuck = ws.stuckTimer[i] > 0 || ws.pacing[i] !== 0;
          const walking = ws.moving[i] !== 0 || ws.moveTicks[i] > 0;
          finish(stuck ? 'stuck' : walking ? 'walking' : 'working');
          break;
        }
        stepWorld(copy);
        t++;
        const st = ws.state[i];
        if (st === W_NONE) { finish(lastState === W_DROWN ? 'drowned' : lastState === W_FALL ? 'fell' : 'lost'); break; }
        lastState = st;
        const k = out.n - 1;
        if (ws.x[i] !== out.x[k] || ws.y[i] !== out.y[k] || ws.z[i] !== out.z[k]) push(ws.x[i], ws.y[i], ws.z[i]);
        const m = out.n - 1;
        const a = ws.action[i];
        let kind = PV_WALK;
        if (st === W_DIG) kind = PV_DIG;
        else if (a === ACT_GATHER || a === ACT_GATHER_CELL || a === ACT_TAKE_PILE) kind = PV_GATHER;
        else if (st !== W_FALL && ws.moveTicks[i] === 0 && ws.moving[i] === 0) kind = PV_STAND;
        if (kind !== PV_WALK) out.stood[m]++;
        if (KIND_RANK[kind] > KIND_RANK[out.kind[m]]) out.kind[m] = kind;
        if (st === W_DROWN) { finish('drowned'); break; }
        if (ws.idle[i] !== 0) { finish('home'); break; }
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
