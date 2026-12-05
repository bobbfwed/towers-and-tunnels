// Free workers from the keep (0.1.01; the owner: "A keep must always generate a worker ... it should
// scale ... If the player has 0 workers, the keep makes workers every 15 seconds. If they have 5
// workers, it's every 30 seconds. If they have 50, it's every 5 minutes, and if it's 99 it's every
// 30 minutes"). Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_E, PIECE_KEEP, KEEP_WORKER_POINTS, KEEP_WORKERS_MAX, DEFAULT_RULES, RES_FOOD,
  RESOURCES, W_NONE, TICKS_PER_SECOND, EV_WORKER_MADE,
} from '../src/sim/constants.js';
import { createWorld, finishBulk, addStore } from '../src/sim/world.js';
import { spawnWorker } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { addPiece, damagePiece } from '../src/sim/pieces.js';
import { keepWorkerTicks } from '../src/sim/spawn.js';
import { eventsSince } from '../src/sim/roster.js';

const GROUND = 10;
const FEET = GROUND + 1;
const MIN = 60 * TICKS_PER_SECOND;

/** A castle of player 0 with a keep at (5, 20) and its home tile at (14, 22); optionally player 1's. */
function world(two = false) {
  const w = createWorld(64, 48);
  for (let t = 0; t < 64 * 48; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  const add = (p, kx, gx) => {
    w.castles.push({ x: kx + 2, y: 22, gateX: gx, gateY: 22, owner: p, keep: -1, door: -1, fallen: -1, keepStone: 0 });
    const k = w.castles.length - 1;
    addStore(w, p, gx, 22);
    w.castles[k].keep = addPiece(w, PIECE_KEEP, p, kx, 20, FEET, false, k);
  };
  add(0, 5, 14);
  if (two) add(1, 54, 50);
  return w;
}
const evs = (w) => { const out = []; eventsSince(w, 0, out); return out; };
const count = (w, p) => { let n = 0; for (let i = 0; i < w.workers.count; i++) if (w.workers.state[i] !== W_NONE && w.workers.owner[i] === p) n++; return n; };

test('the interval: the four points and the straight lines between them; none at 100', () => {
  assert.deepEqual(KEEP_WORKER_POINTS, [[0, 300], [5, 600], [50, 6000], [99, 36000]]);
  assert.equal(DEFAULT_RULES.keepWorkers, 1, 'on by default');
  assert.deepEqual([0, 5, 50, 99].map(keepWorkerTicks), [300, 600, 6000, 36000]);
  assert.deepEqual([1, 2, 3, 4].map(keepWorkerTicks), [360, 420, 480, 540], '18, 21, 24, 27 seconds');
  assert.equal(keepWorkerTicks(27), 3240, '600 + 5400 x 22 / 45');
  assert.equal(keepWorkerTicks(75), 21306, '6000 + 30000 x 25 / 49, rounded down');
  assert.equal(keepWorkerTicks(KEEP_WORKERS_MAX), 0);
  assert.equal(keepWorkerTicks(150), 0);
});

test('a castle with no workers has one after 15 seconds and five after 15 + 18 + 21 + 24 + 27 seconds', () => {
  const w = world();
  const at = [];
  for (let t = 1; t <= 2200; t++) { stepWorld(w); if (count(w, 0) > at.length) at.push(w.tick); }
  assert.deepEqual(at.slice(0, 5), [300, 660, 1080, 1560, 2100]);
  const ev = evs(w).filter((e) => e.kind === EV_WORKER_MADE);
  assert.equal(ev.length, 5);
  assert.equal(ev[0].a, 1, 'logged as a free worker');
  // The new workers come out at the home tile and wait there with no job.
  assert.ok(w.workers.x[0] >= 12 && w.workers.x[0] <= 16);
  assert.equal(w.workers.idle[0], 1);
});

test('losing workers shortens the wait at once; none at 100 workers; switched off by the rule', () => {
  const w = world();
  for (let k = 0; k < 10; k++) spawnWorker(w, 0, 30, 10, DIR_E); // 10 workers: 1200 ticks
  for (let t = 0; t < 700; t++) stepWorld(w);
  assert.equal(count(w, 0), 10, 'not yet');
  w.workers.state.fill(W_NONE, 0, 10); w.workers.alive = 0; w.workers.count = 0; w.workers.freeCount = 0; w.workers.used = 0;
  stepWorld(w);
  assert.equal(count(w, 0), 1, 'with none left, 700 ticks are past the 300: one at once');
  const full = world();
  for (let k = 0; k < KEEP_WORKERS_MAX; k++) spawnWorker(full, 0, 10 + (k % 40), 30 + ((k / 40) | 0), DIR_E);
  for (let t = 0; t < 40000; t++) stepWorld(full);
  assert.equal(count(full, 0), KEEP_WORKERS_MAX, 'none at 100');
  const off = world();
  off.rules = { ...off.rules, keepWorkers: 0 };
  for (let t = 0; t < 1000; t++) stepWorld(off);
  assert.equal(count(off, 0), 0);
});

test('a beaten player\'s keep and a fallen keep make none', () => {
  const w = world(true);
  damagePiece(w, w.castles[1].keep, 100000); // player 1's keep falls: beaten
  for (let t = 0; t < 1000; t++) stepWorld(w);
  assert.equal(count(w, 1), 0, 'a fallen keep makes none');
  assert.ok(count(w, 0) >= 2, 'the other keeps on');
  const v = world(true);
  v.beaten[1] = 1; // beaten some other way (by hand, for the test), its keep still standing
  for (let t = 0; t < 1000; t++) stepWorld(v);
  assert.equal(count(v, 1), 0, 'a beaten player\'s keep makes none');
});

test('bought workers still come, and do not reset the free count; the same run twice and its replay agree', () => {
  const build = () => {
    const w = world();
    w.rules = { ...w.rules, workerCap: 100, spawnTicks: 40, workerFood: 10, workerFoodStep: 0 };
    w.stock[0 * RESOURCES.length + RES_FOOD] = 30; // three bought workers
    return w;
  };
  const w = build();
  w.recording = true;
  for (let t = 0; t < 130; t++) stepWorld(w);
  assert.equal(count(w, 0), 3, 'three bought (ticks 40, 80, 120)');
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'x', colour: 0, main: [[2, 0, 0, 0, 1, 50]] } }));
  for (let t = 130; t < 900; t++) stepWorld(w);
  // Free: due at 300 with 3 workers? 3 workers: 480 ticks; the count ran from the start: at 480.
  const ev = evs(w).filter((e) => e.kind === EV_WORKER_MADE);
  assert.deepEqual(ev.map((e) => [e.tick, e.a]).slice(0, 4), [[40, 0], [80, 0], [120, 0], [480, 1]]);
  const again = build();
  for (let t = 0; t < 900; t++) stepWorld(again);
  const replay = replayCommands(build(), w.commandLog, 900);
  assert.equal(stateChecksum(replay), stateChecksum(w));
  assert.equal(count(again, 0), count(w, 0));
});

test('an untouched castle from the free workers alone: its worker count after 5, 10, 20 and 30 minutes', () => {
  const w = world();
  const at = {};
  for (let m = 1; m <= 30; m++) {
    for (let t = 0; t < MIN; t++) stepWorld(w);
    if ([5, 10, 20, 30].includes(m)) at[m] = count(w, 0);
  }
  console.log(`  an untouched castle (free workers only): ${at[5]} after 5 min, ${at[10]} after 10, ${at[20]} after 20, ${at[30]} after 30`);
  assert.ok(at[5] < at[10] && at[10] < at[20] && at[20] <= at[30]);
});
