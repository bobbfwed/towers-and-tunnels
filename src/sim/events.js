// The event log (0.1.01; the owner: "Add a log that tracks recent activities and events so I can
// debug issues with you"). A ring of the last EVENT_LOG_MAX events, written by the rules as things
// happen: a round started, a step ended and why, a round given up, a worker home with what it
// unloaded, a change of job, a death and how, castle pieces damaged, fallen, broken, rebuilt, siege
// weapons assembled, fired, destroyed, keeps held and taken, archers felled, workers made.
//
// Event number n (counting from 0; world.events.total written so far) is kept at
// n % EVENT_LOG_MAX until newer ones overwrite it. Per event: tick, kind (EV_*), why (WHY_*: a
// sentence in REASONS), player, worker (its handle, -1 for none), scroll (the player's scroll id,
// -1 for none), step (list * MAX_STEPS + step, -1 for none), the tile (x, y), and two numbers a, b
// whose meaning depends on the kind:
//   EV_UNLOAD          a resource, b amount
//   EV_JOB             a the old scroll id, b the new one (-1: none)
//   EV_PIECE_*         a piece slot, b its kind; EV_PIECE_DAMAGED: b the kind, a the quarters of
//                      its full health left (3, 2, 1)
//   EV_ENGINE_*        a engine slot, b its kind
//   EV_KEEP_*          a castle index
//   EV_STEP_END        a the directive
// The log is part of the world (cloneWorld copies it), deterministic like everything else, never
// read by the rules and left out of the state checksum. Writing an event is a few stores into
// typed arrays: it creates nothing.
//
// Each worker also keeps its last trouble (workers.troubleKind, troubleWhy, troubleAt, troubleTick)
// for the selection line: set whenever a step ends without doing anything or the round is given up.

import { EVENT_LOG_MAX, MAX_STEPS, W_NONE } from './constants.js';

const FIELDS = ['tick', 'kind', 'why', 'player', 'worker', 'scroll', 'step', 'x', 'y', 'a', 'b'];

/** An empty event log. */
export function createEventLog() {
  const n = EVENT_LOG_MAX;
  return {
    total: 0,
    tick: new Int32Array(n), kind: new Uint8Array(n), why: new Uint8Array(n), player: new Uint8Array(n),
    worker: new Int32Array(n), scroll: new Int32Array(n), step: new Int16Array(n),
    x: new Uint16Array(n), y: new Uint16Array(n), a: new Int32Array(n), b: new Int32Array(n),
  };
}

/** A full independent copy (for cloneWorld). */
export function cloneEventLog(log) {
  const copy = { total: log.total };
  for (const f of FIELDS) copy[f] = log[f].slice();
  return copy;
}

/**
 * Writes one event. `i`: the worker it is about (its slot; -1 for none: then `p` is the player).
 * (x, y): the tile (for a worker, -1 takes the tile it stands on).
 */
export function logEvent(world, kind, why, i, p, x, y, a, b) {
  const log = world.events;
  if (!log) return;
  const e = log.total % EVENT_LOG_MAX;
  log.tick[e] = world.tick; log.kind[e] = kind; log.why[e] = why;
  const ws = world.workers;
  if (i >= 0 && i < ws.count && ws.state[i] !== W_NONE) {
    log.player[e] = ws.owner[i];
    log.worker[e] = ((ws.gen[i] << 16) | i) >>> 0;
    const s = ws.scroll[i];
    log.scroll[e] = s >= 0 && world.scrolls[s] ? world.scrolls[s].id : -1;
    log.step[e] = s >= 0 ? ws.list[i] * MAX_STEPS + ws.step[i] : -1;
    log.x[e] = x >= 0 ? x : ws.x[i]; log.y[e] = y >= 0 ? y : ws.y[i];
  } else {
    log.player[e] = p > 0 ? p : 0;
    log.worker[e] = -1; log.scroll[e] = -1; log.step[e] = -1;
    log.x[e] = x > 0 ? x : 0; log.y[e] = y > 0 ? y : 0;
  }
  log.a[e] = a; log.b[e] = b;
  log.total = (log.total + 1) >>> 0;
}

/** Worker i ran into trouble (`kind`, `why`) here, now: kept for the selection line, and logged. */
export function noteTrouble(world, i, kind, why, a = 0) {
  const ws = world.workers;
  const at = ws.y[i] * world.width + ws.x[i];
  // A worker trying the same thing again and again (every tick, or every round) at the same place is
  // written to the log once per TROUBLE_REPEAT_TICKS: a trouble whose reason is one of the last two
  // logged there is left out until then (two, so that two troubles taking turns are caught too).
  const seen = ws.troubleSeen[i];
  const again = ws.troubleAt[i] === at && world.tick - ws.troubleTick[i] < TROUBLE_REPEAT_TICKS &&
    ((seen & 0xff) === why || (seen >> 8) === why);
  ws.troubleKind[i] = kind; ws.troubleWhy[i] = why;
  if (again) return;
  if (ws.troubleAt[i] !== at || (seen & 0xff) !== why) ws.troubleSeen[i] = ((seen & 0xff) << 8) | why;
  ws.troubleAt[i] = at;
  ws.troubleTick[i] = world.tick;
  logEvent(world, kind, why, i, 0, -1, -1, a, 0);
}

// (troubleTick is the tick the trouble was last written to the log.)
const TROUBLE_REPEAT_TICKS = 200;
