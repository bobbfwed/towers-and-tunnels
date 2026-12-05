// Demand (jobs and rounds, 2026-12-04): each named scroll has a wanted number of workers; workers
// change job only when they come home at the end of a round, to the job shortest of workers by
// share of its wanted number ("to whichever is the shortest, by percentage, not by absolute
// number"); new and jobless workers are placed the same way. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_E, DIR_S, DIR_N, LIMIT_TICKS, LIMIT_TILES, WANT_UNMANAGED, WANT_MAX,
} from '../src/sim/constants.js';
import { D_MOVE, D_WAIT } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addStore } from '../src/sim/world.js';
import { spawnWorker, workerHandle } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { findScroll } from '../src/sim/scrolls.js';
import { createRoster, fillRoster } from '../src/sim/roster.js';

const GROUND = 10;

function flatWorld(width = 48, height = 48) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  w.castles.push({ x: 7, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(w, 0, 10, 20);
  return w;
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

const move = (dir, tiles) => [D_MOVE, dir, 0, 0, LIMIT_TILES, tiles];
const wait = (ticks) => [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks];

function job(w, name, main, p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name, colour: 0, main } }));
  return w.lastScrollId;
}
const want = (w, id, n, p = 0) => applyCommand(w, { t: 'want', p, id, n });
const slotOf = (w, id) => findScroll(w, 0, id);
const followers = (w, id) => w.scrolls[slotOf(w, id)].followers;

/** n workers at home, all handed job `id`. */
function crew(w, n, id) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(spawnWorker(w, 0, 10, 20, DIR_E));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id, workers: out.map((i) => workerHandle(w, i)) }));
  return out;
}

test('the want command: named scrolls only, -1 to 999, in the checksum and the roster', () => {
  const w = flatWorld();
  const a = job(w, 'A', [move(DIR_E, 3)]);
  assert.equal(w.scrolls[slotOf(w, a)].want, WANT_UNMANAGED, 'not managed by default');
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: '', colour: 0, custom: true, main: [wait(10)] } }));
  const custom = w.lastScrollId;
  const before = stateChecksum(w);
  assert.ok(want(w, a, 4));
  assert.notEqual(stateChecksum(w), before);
  assert.ok(want(w, a, 0));
  assert.ok(want(w, a, WANT_MAX));
  assert.ok(want(w, a, -1));
  assert.equal(want(w, a, WANT_MAX + 1), false, 'too many');
  assert.equal(want(w, a, -2), false);
  assert.equal(want(w, a, 1.5), false);
  assert.equal(want(w, 99, 1), false, 'no such scroll');
  assert.equal(want(w, custom, 1), false, 'a custom scroll is never managed');
  assert.equal(applyCommand(w, { t: 'want', p: 1, id: a, n: 3 }), false, 'another player\'s');
  assert.ok(want(w, a, 7));
  const roster = fillRoster(w, 0, createRoster());
  assert.equal(roster.want[slotOf(w, a)], 7);
  assert.equal(roster.want[slotOf(w, custom)], -1);
});

test('wants 4 and 4, four workers on the first job: two change to the second as they come home, and no more', () => {
  const w = flatWorld();
  const a = job(w, 'A', [move(DIR_E, 3)]);
  const b = job(w, 'B', [move(DIR_S, 3)]);
  want(w, a, 4); want(w, b, 4);
  crew(w, 4, a);
  let most = 0;
  for (let t = 0; t < 2000; t++) { stepWorld(w); most = Math.max(most, followers(w, b)); }
  assert.deepEqual([followers(w, a), followers(w, b)], [2, 2]);
  assert.equal(most, 2, 'never more than two went over');
});

test('wants 6 and 2 with four workers settle at three and one, whichever job they start on', () => {
  for (const start of ['A', 'B']) {
    const w = flatWorld();
    const a = job(w, 'A', [move(DIR_E, 3)]);
    const b = job(w, 'B', [move(DIR_S, 3)]);
    want(w, a, 6); want(w, b, 2);
    crew(w, 4, start === 'A' ? a : b);
    run(w, 2000);
    assert.deepEqual([followers(w, a), followers(w, b)], [3, 1], `starting on ${start}`);
  }
});

test('a want of 0 empties a job as its workers come home; unmanaged jobs keep their workers', () => {
  const w = flatWorld();
  const a = job(w, 'A', [move(DIR_E, 3)]);
  const b = job(w, 'B', [move(DIR_S, 3)]);
  const c = job(w, 'C', [move(DIR_N, 3)]);
  want(w, a, 5); want(w, b, 1);
  const onA = crew(w, 3, a);
  crew(w, 2, c);
  run(w, 300);
  assert.equal(followers(w, a), 3, 'A is short of its 5: nobody leaves it');
  want(w, a, 0);
  const left = [];
  for (let t = 0; t < 1000; t++) {
    stepWorld(w);
    for (const i of onA) if (!left.includes(i) && w.scrolls[w.workers.scroll[i]].id !== a) {
      left.push(i);
      assert.ok(Math.abs(w.workers.x[i] - 10) <= 2 && Math.abs(w.workers.y[i] - 20) <= 2, 'it changed job at home');
    }
  }
  assert.equal(followers(w, a), 0, 'emptied');
  assert.equal(followers(w, b), 3, 'to the only other managed job, though it wants 1');
  assert.equal(followers(w, c), 2, 'the unmanaged job keeps its workers');
});

test('new workers go to the managed job with the smallest share (ties to the lower id), even when all are full', () => {
  const w = flatWorld();
  const gate = job(w, 'Gate', [wait(5000)]);
  const a = job(w, 'A', [wait(5000)]);
  const b = job(w, 'B', [wait(5000)]);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: gate }));
  want(w, a, 1); want(w, b, 2);
  w.rules = { ...w.rules, workerCap: 6, spawnTicks: 10 };
  const order = [];
  for (let t = 0; t < 80; t++) {
    stepWorld(w);
    const ws = w.workers;
    for (let i = order.length; i < ws.count; i++) if (ws.scroll[i] >= 0) order.push(w.scrolls[ws.scroll[i]].id);
  }
  // Shares before each: A 0/1 = B 0/2 (A, the lower id); A 1/1 > B 0/2; A 1/1 > B 1/2; A 1/1 = B 2/2
  // (A); A 2/1 > B 2/2; A 2/1 > B 3/2.
  assert.deepEqual(order, [a, b, b, a, b, b]);
  assert.equal(followers(w, gate), 0, 'managed jobs come before the gate');
});

test('changing a want places the workers waiting at home on the next tick', () => {
  const w = flatWorld();
  const a = job(w, 'A', [wait(5000)]);
  const idle = spawnWorker(w, 0, 10, 20, DIR_E);
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: -1, workers: [workerHandle(w, idle)] }));
  run(w, 20);
  assert.equal(w.workers.idle[idle], 1, 'no job, no gate: waiting');
  assert.ok(want(w, a, 0));
  run(w, 5);
  assert.equal(w.workers.idle[idle], 1, 'a want of 0 asks for nobody');
  assert.ok(want(w, a, 1));
  stepWorld(w);
  assert.equal(w.workers.idle[idle], 0);
  assert.equal(w.scrolls[w.workers.scroll[idle]].id, a);
});

test('a Go home in the middle of a list is not the end of a round: no change of job there', () => {
  const w = flatWorld();
  const a = job(w, 'A', [move(DIR_E, 3), [1, 0, 0, 0, 0, 0], move(DIR_E, 5), wait(400)]);
  const b = job(w, 'B', [move(DIR_S, 3)]);
  want(w, a, 1); want(w, b, 5);
  const [i] = crew(w, 1, a);
  let maxX = 0;
  for (let t = 0; t < 150; t++) { stepWorld(w); maxX = Math.max(maxX, w.workers.x[i]); }
  assert.equal(w.scrolls[w.workers.scroll[i]].id, a, 'still on A after its Go home');
  assert.ok(maxX >= 13, 'and went on with its list');
  run(w, 600);
  assert.equal(w.scrolls[w.workers.scroll[i]].id, a, 'A wants 1 and has 1: (0 + 1) * 1 > (1 - 1) * 5');
});
