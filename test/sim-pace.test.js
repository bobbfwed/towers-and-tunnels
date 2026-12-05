// Each worker its own pace (0.1.01; the owner: "It's frustrating to see what looks like one worker,
// just to discover it's 10 workers all in lockstep with each other"). rules.paceSpread: 0 (the
// default) keeps every step at WALK_TICKS; 1 gives 9, 10 or 11 ticks (13, 14, 15 diagonally) by the
// worker's slot. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_E, LIMIT_TICKS, LIMIT_TILES, FLAG_PATH, WALK_TICKS, WALK_TICKS_DIAGONAL, DEFAULT_RULES,
} from '../src/sim/constants.js';
import { D_MOVE, D_WAIT } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addStore } from '../src/sim/world.js';
import { spawnWorker, workerHandle, HOME_NONE, HOME_ROUND } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { workerInfo, createWorkerInfo } from '../src/sim/roster.js';

const GROUND = 10;

function world(spread) {
  const w = createWorld(128, 48);
  for (let t = 0; t < 128 * 48; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  w.rules = { ...w.rules, paceSpread: spread };
  w.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(w, 0, 10, 20);
  for (let x = 10; x < 126; x++) w.flags[20 * w.width + x] |= FLAG_PATH;
  return w;
}
function give(w, workers, main) {
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'job', colour: 0, main } }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: w.lastScrollId, workers: workers.map((i) => workerHandle(w, i)) }));
}
function runUntil(w, cond, limit = 6000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
}

test('the rule is 0 by default; with 1 a worker walks a step in 9, 10 or 11 ticks by its slot; the roster gives it', () => {
  assert.equal(DEFAULT_RULES.paceSpread, 0);
  const info = createWorkerInfo();
  const plain = world(0);
  const p = spawnWorker(plain, 0, 10, 20, DIR_E);
  assert.deepEqual([workerInfo(plain, p, info).pace, info.paceDiagonal], [WALK_TICKS, WALK_TICKS_DIAGONAL]);
  const w = world(1);
  const crew = [0, 1, 2, 3].map(() => spawnWorker(w, 0, 10, 20, DIR_E));
  assert.deepEqual(crew.map((i) => workerInfo(w, i, info).pace), [9, 10, 11, 9], 'evenly over consecutive slots');
  assert.deepEqual(crew.map((i) => workerInfo(w, i, info).paceDiagonal), [13, 14, 15, 13]);
  give(w, crew, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 3], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 5000]]);
  stepWorld(w);
  assert.deepEqual(crew.map((i) => w.workers.moveTicks[i]), [9, 10, 11, 9], 'the step it took');
});

test('ten workers leaving the door together on one job are spread over at least 4 tiles after 60 tiles', () => {
  const w = world(1);
  const crew = [];
  for (let k = 0; k < 10; k++) crew.push(spawnWorker(w, 0, 10, 20, DIR_E));
  give(w, crew, [[D_MOVE, DIR_E, 1, 0, LIMIT_TILES, 100], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 5000]]);
  runUntil(w, () => crew.some((i) => w.workers.x[i] >= 70), 2000);
  const xs = crew.map((i) => w.workers.x[i]);
  const spread = Math.max(...xs) - Math.min(...xs);
  console.log(`  after 60 tiles the ten are spread over ${spread} tiles (positions ${[...new Set(xs)].sort((a, b) => a - b).join(', ')})`);
  assert.ok(spread >= 4, `spread ${spread}`);
  // Without the rule they walk in lockstep.
  const v = world(0);
  const same = [];
  for (let k = 0; k < 10; k++) same.push(spawnWorker(v, 0, 10, 20, DIR_E));
  give(v, same, [[D_MOVE, DIR_E, 1, 0, LIMIT_TILES, 100], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 5000]]);
  runUntil(v, () => same.some((i) => v.workers.x[i] >= 70), 2000);
  assert.equal(new Set(same.map((i) => v.workers.x[i])).size, 1, 'paceSpread 0: lockstep, as before');
});

test('a Move with a tile limit ends on the same tile at every pace, and a round still comes home', () => {
  const w = world(1);
  const crew = [0, 1, 2].map(() => spawnWorker(w, 0, 10, 20, DIR_E));
  give(w, crew, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 12], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 5000]]);
  runUntil(w, () => crew.every((i) => w.workers.step[i] === 1), 300);
  assert.deepEqual(crew.map((i) => w.workers.x[i]), [22, 22, 22], 'twelve tiles each');
  // A round of only the Move: each walks out, comes home and starts again, at its own pace.
  const v = world(1);
  const two = [0, 1, 2].map(() => spawnWorker(v, 0, 10, 20, DIR_E));
  give(v, two, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 12]]);
  const out = [false, false, false], back = [false, false, false];
  runUntil(v, () => {
    two.forEach((i, k) => {
      if (v.workers.homeWhy[i] === HOME_ROUND) out[k] = true;
      if (out[k] && v.workers.homeWhy[i] === HOME_NONE && Math.abs(v.workers.x[i] - 10) <= 2) back[k] = true;
    });
    return back.every(Boolean);
  }, 600);
});

test('the same run twice gives the same checksum; the rule is in the checksum only when set', () => {
  const runOnce = () => {
    const w = world(1);
    const crew = [];
    for (let k = 0; k < 8; k++) crew.push(spawnWorker(w, 0, 10, 20, DIR_E));
    give(w, crew, [[D_MOVE, DIR_E, 1, 0, LIMIT_TILES, 30]]);
    for (let t = 0; t < 900; t++) stepWorld(w);
    return stateChecksum(w);
  };
  assert.equal(runOnce(), runOnce());
  const a = world(0), b = world(0);
  assert.equal(stateChecksum(a), stateChecksum(b));
  b.rules.paceSpread = 1;
  assert.notEqual(stateChecksum(a), stateChecksum(b));
});
