// Jobs and rounds (the owner's vision of 2026-12-04, PLAN section 2): a scroll is a job done in
// rounds that start and end at home; the trail of steps a worker walks home by; a scroll handed
// out in the field; Go home inside a list; giving a round up; pacing only on a closed way home;
// Move's "keep going"; the quick order home; the castle's home tile at its door. Small hand-built
// worlds unless said otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, FLAG_PATH, OBJ_PINE, DIR_N, DIR_NE, DIR_E, DIR_S, DIR_W, DIR_KEEP, DIR_OPPOSITE,
  RES_WOOD, RES_STONE, RESOURCES, LOAD_MAX, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, TRAIL_MAX,
  ROUND_RETRY_TICKS, HANDOVER_TICKS, STUCK_SHOW, LIST_MAIN, W_FALL, STORE_REACH, TICKS_PER_SECOND,
} from '../src/sim/constants.js';
import { D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_TAKE, D_REPEAT, validStep } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, addObject, addStore, cloneWorld } from '../src/sim/world.js';
import {
  spawnWorker, workerHandle, trailStep, trailLast, clearTrail, createWorkers, SEEK_OBJECT, HOME_NONE,
  HOME_ROUND, HOME_GAVE_UP, HOME_ORDERED, HOME_NEW_JOB, HOME_GO_STEP, HOME_JOBLESS, HOME_RETRY,
  HOME_ORDER, ACT_UNLOAD_HOME,
} from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { WHY_STEP_HIGH, EV_STEP_END } from '../src/sim/constants.js';
import { applyCommand } from '../src/sim/commands.js';
import { trailTiles, createWorkerInfo, workerInfo, createRoster, fillRoster } from '../src/sim/roster.js';

const GROUND = 10;
const FEET = GROUND + 1;
const SEC = TICKS_PER_SECOND;

function flatWorld(width = 64, height = 64, ground = GROUND) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + ground + 1);
  finishBulk(w);
  return w;
}

function setHeight(w, x, y, top) {
  for (let z = 1; z < LEVELS; z++) setCell(w, x, y, z, z <= top ? DIRT : AIR);
}

function setHeights(w, x0, y0, x1, y1, top) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setHeight(w, x, y, top);
}

/** Player p's castle: its keep at (gx - 3, gy), its home tile (and store) at (gx, gy). */
function castle(w, p, gx, gy) {
  w.castles.push({ x: gx - 3, y: gy, gateX: gx, gateY: gy, owner: p });
  addStore(w, p, gx, gy);
}

function road(w, x0, y0, x1, y1) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) w.flags[y * w.width + x] |= FLAG_PATH;
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

function runUntil(w, cond, limit = 5000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}

const move = (dir, follow = 0, kind = LIMIT_NONE, limit = 0) => [D_MOVE, dir, follow, 0, kind, limit];
const home = () => [D_HOME, 0, 0, 0, 0, 0];
const wait = (ticks) => [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks];
const collect = (res) => [D_COLLECT, res, 0, 0, 0, 0];
const take = (res) => [D_TAKE, res, 0, 0, 0, 0];
const repeat = (first, times) => [D_REPEAT, first, times, 0, 0, 0];

function scroll(w, main, stuck = [], done = [], p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main, stuck, done } }));
  return w.lastScrollId;
}

function assign(w, workers, id, p = 0) {
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id }));
}

const give = (w, workers, main, stuck = [], done = [], p = 0) => assign(w, workers, scroll(w, main, stuck, done, p), p);
const stock = (w, p, res) => w.stock[p * RESOURCES.length + res];
const key = (w, i) => `${w.workers.x[i]},${w.workers.y[i]}`;

// ---------------------------------------------------------------------------------------------
// The owner's example
// ---------------------------------------------------------------------------------------------

test('the owner\'s example: out by NE, N, the path, E, collect wood; home over the same tiles; five rounds, five loads', () => {
  // "Move NE for 4 seconds, then N for 6 seconds, then follow the path for 8 seconds. Then E for 3
  // seconds. Collect wood until full. Return to base and unload (following the opposite
  // directions ...). Since they are a woodcutter, once back at the castle, they will automatically
  // repeat this full sequence."
  const w = flatWorld();
  castle(w, 0, 8, 50);
  road(w, 14, 24, 15, 34);                         // a road north, bending east at row 23-24
  road(w, 14, 23, 40, 24);
  for (let x = 31; x <= 34; x++) addObject(w, OBJ_PINE, x, 20, 200); // three rows north of the line
  const i = spawnWorker(w, 0, 8, 50, DIR_E);
  const main = [move(DIR_NE, 0, LIMIT_TICKS, 4 * SEC), move(DIR_N, 0, LIMIT_TICKS, 6 * SEC),
    move(DIR_KEEP, 1, LIMIT_TICKS, 8 * SEC), move(DIR_E, 0, LIMIT_TICKS, 3 * SEC), collect(RES_WOOD)];
  give(w, i, main);
  const ws = w.workers;
  let rounds = 0, noticed = false, last = HOME_NONE;
  let out = [key(w, i)], back = [];
  const loads = [];
  for (let t = 0; t < 8000 && rounds < 5; t++) {
    stepWorld(w);
    const why = ws.homeWhy[i], k = key(w, i);
    if (ws.seekKind[i] === SEEK_OBJECT) noticed = true;
    if (why === HOME_NONE && out[out.length - 1] !== k && last === HOME_NONE) out.push(k);
    if (why === HOME_ROUND && back[back.length - 1] !== k) back.push(k);
    if (last === HOME_ROUND && why === HOME_NONE) {
      // A round is over: home by exactly the tiles it came by, in reverse.
      rounds++;
      const expected = out.slice(0, -1).reverse().slice(0, back.length - 1);
      assert.deepEqual(back.slice(1), expected, `round ${rounds}: the way home is the way out, reversed`);
      assert.ok(Math.abs(ws.x[i] - 8) <= STORE_REACH && Math.abs(ws.y[i] - 50) <= STORE_REACH, 'and it is home');
      assert.ok(out.some((s) => Number(s.split(',')[1]) < 23), 'it turned aside to the trees');
      loads.push(stock(w, 0, RES_WOOD));
      assert.equal(ws.step[i], 0, 'the next round starts by itself');
      assert.equal(ws.list[i], LIST_MAIN);
      out = [k]; back = [];
    }
    last = why;
  }
  assert.equal(rounds, 5);
  assert.ok(noticed, 'it noticed a tree in its area');
  assert.deepEqual(loads, [5, 10, 15, 20, 25], 'a full load into the stock every round');
});

// ---------------------------------------------------------------------------------------------
// The trail
// ---------------------------------------------------------------------------------------------

test('the trail: a step back takes a step off; pacing to and fro does not grow it; full, the oldest go', () => {
  const ws = createWorkers(4);
  trailStep(ws, 0, DIR_E); trailStep(ws, 0, DIR_E); trailStep(ws, 0, DIR_N);
  assert.equal(ws.trailLen[0], 3);
  trailStep(ws, 0, DIR_S);
  assert.equal(ws.trailLen[0], 2, 'the opposite of the last step takes it off');
  assert.equal(trailLast(ws, 0), DIR_E);
  for (let k = 0; k < 10; k++) { trailStep(ws, 0, DIR_W); trailStep(ws, 0, DIR_E); }
  assert.equal(ws.trailLen[0], 2, 'to and fro: no growth');
  clearTrail(ws, 0);
  for (let k = 0; k < TRAIL_MAX + 5; k++) trailStep(ws, 0, k % 2 === 0 ? DIR_E : DIR_N);
  assert.equal(ws.trailLen[0], TRAIL_MAX, 'at most TRAIL_MAX');
  assert.equal(trailLast(ws, 0), (TRAIL_MAX + 4) % 2 === 0 ? DIR_E : DIR_N, 'the newest is kept');
  // Live: a worker going back and forth keeps a trail of at most one step.
  const w = flatWorld();
  castle(w, 0, 8, 8);
  const i = spawnWorker(w, 0, 8, 8, DIR_E);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 3), move(DIR_W, 0, LIMIT_TILES, 1), move(DIR_E, 0, LIMIT_TILES, 1), repeat(1, 0)]);
  let most = 0;
  for (let t = 0; t < 400; t++) { stepWorld(w); most = Math.max(most, w.workers.trailLen[i]); }
  assert.equal(most, 3, 'three steps out, then pacing to and fro adds nothing');
});

test('a trail that overflowed: the oldest steps are forgotten, and the rest of the way home is walked by compass', () => {
  const w = flatWorld();
  castle(w, 0, 8, 8);
  const i = spawnWorker(w, 0, 8, 8, DIR_E);
  // 15 tiles east, then 27 laps of a square of side 10 (1080 steps that never cancel each other).
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 15), move(DIR_S, 0, LIMIT_TILES, 10), move(DIR_E, 0, LIMIT_TILES, 10),
    move(DIR_N, 0, LIMIT_TILES, 10), move(DIR_W, 0, LIMIT_TILES, 10), repeat(1, 26)]);
  const ws = w.workers;
  runUntil(w, () => ws.homeWhy[i] === HOME_ROUND, 20000);
  assert.equal(ws.trailLen[i], TRAIL_MAX, 'the trail is full');
  assert.equal(key(w, i), '23,8', 'the end of the last lap, 15 tiles from home');
  let compass = false;
  runUntil(w, () => { if (ws.homeCompass[i]) compass = true; return ws.homeWhy[i] === HOME_NONE; }, 20000);
  assert.ok(compass, 'the last stretch by compass');
  assert.ok(Math.abs(ws.x[i] - 8) <= STORE_REACH && Math.abs(ws.y[i] - 8) <= STORE_REACH, 'home all the same');
  assert.equal(ws.trailLen[i], 0);
});

test('trailTiles reads the tiles of the trail in order, from where the walk began to where the worker stands', () => {
  const w = flatWorld();
  castle(w, 0, 8, 8);
  const i = spawnWorker(w, 0, 8, 8, DIR_E);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 3), move(DIR_S, 0, LIMIT_TILES, 2), wait(5000)]);
  const seen = [8 * 64 + 8];
  runUntil(w, () => {
    const t = w.workers.y[i] * 64 + w.workers.x[i];
    if (seen[seen.length - 1] !== t) seen.push(t);
    return w.workers.step[i] === 2;
  });
  const out = new Int32Array(TRAIL_MAX + 1);
  const n = trailTiles(w, i, out);
  assert.equal(n, 6);
  assert.deepEqual([...out.subarray(0, n)], seen);
  const info = workerInfo(w, i, createWorkerInfo());
  assert.equal(info.trailLength, 5);
  assert.equal(info.walkingHome, false);
});

// ---------------------------------------------------------------------------------------------
// Getting a scroll, Go home in a list, the quick order
// ---------------------------------------------------------------------------------------------

test('a worker handed a scroll in the field walks home, unloads, and only then starts its first round', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 30, 20, DIR_E);
  const ws = w.workers;
  ws.loadRes[i] = RES_STONE; ws.loadAmount[i] = 3;
  give(w, i, [move(DIR_S, 0, LIMIT_TILES, 2), wait(5000)]);
  assert.equal(ws.homeWhy[i], HOME_NEW_JOB);
  assert.equal(workerInfo(w, i, createWorkerInfo()).walkingHome, true);
  let compass = false;
  runUntil(w, () => { if (ws.homeCompass[i]) compass = true; return ws.action[i] === ACT_UNLOAD_HOME; });
  assert.ok(compass, 'no trail yet: by compass');
  assert.ok(Math.abs(ws.x[i] - 5) <= 2 && Math.abs(ws.y[i] - 8) <= 2, 'at home');
  assert.equal(ws.step[i], 0);
  run(w, HANDOVER_TICKS);
  assert.equal(stock(w, 0, RES_STONE), 3, 'unloaded');
  assert.equal(ws.loadAmount[i], 0);
  runUntil(w, () => ws.step[i] === 1);
  assert.equal(ws.homeWhy[i], HOME_NONE);
  // A worker with a trail retraces it when it is handed another scroll.
  const v = flatWorld();
  castle(v, 0, 5, 8);
  const j = spawnWorker(v, 0, 5, 8, DIR_E);
  give(v, j, [move(DIR_E, 0, LIMIT_TILES, 4), move(DIR_S, 0, LIMIT_TILES, 3), wait(5000)]);
  runUntil(v, () => v.workers.step[j] === 2);
  assert.equal(key(v, j), '9,11');
  give(v, j, [wait(5000)]);
  const back = [];
  runUntil(v, () => { const k = key(v, j); if (back[back.length - 1] !== k) back.push(k); return v.workers.homeWhy[j] === HOME_NONE; });
  assert.deepEqual(back, ['9,11', '9,10', '9,9', '9,8', '8,8', '7,8'], 'back the way it came');
});

test('Go home in the middle of a list unloads, and the list goes on with the next step', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  addObject(w, OBJ_PINE, 14, 8, 50);
  const i = spawnWorker(w, 0, 5, 8, DIR_E);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 4), collect(RES_WOOD), home(), move(DIR_S, 0, LIMIT_TILES, 2), wait(5000)]);
  const ws = w.workers;
  runUntil(w, () => ws.homeWhy[i] === HOME_GO_STEP);
  assert.equal(ws.loadAmount[i], LOAD_MAX);
  assert.equal(ws.step[i], 2, 'on its Go home step');
  runUntil(w, () => ws.step[i] === 3);
  assert.equal(stock(w, 0, RES_WOOD), LOAD_MAX, 'unloaded at home');
  assert.equal(ws.trailLen[i], 0);
  runUntil(w, () => ws.step[i] === 4);
  assert.equal(ws.y[i], 10, 'then the list went on');
  assert.equal(ws.homeWhy[i], HOME_NONE);
});

// 0.1.01 (the owner: "I don't want to have to click 'go home' then later choose 'resume'"): the
// order ends the round; the worker is not halted at home (until 0.1.01 it was, and Resume restarted it).
test('the quick order "home": it gives its round up, walks home, unloads, and the next round starts by itself', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  addObject(w, OBJ_PINE, 16, 8, 50);
  const i = spawnWorker(w, 0, 5, 8, DIR_E);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 6), collect(RES_WOOD), move(DIR_E, 0, LIMIT_TILES, 4), wait(5000)]);
  const ws = w.workers;
  runUntil(w, () => ws.step[i] === 3);
  assert.ok(applyCommand(w, { t: 'quick', p: 0, workers: [workerHandle(w, i)], order: 'home' }));
  assert.equal(ws.homeWhy[i], HOME_ROUND, 'as at the end of a round');
  assert.notEqual(ws.homing[i], HOME_ORDER);
  runUntil(w, () => stock(w, 0, RES_WOOD) === LOAD_MAX);
  assert.ok(Math.abs(ws.x[i] - 5) <= 2, 'unloaded at home');
  runUntil(w, () => ws.homeWhy[i] === HOME_NONE, 20);
  assert.equal(ws.halted[i], 0, 'not halted');
  assert.equal(ws.step[i], 0, 'its next round starts from the first step');
  runUntil(w, () => ws.step[i] === 1, 200);
  // A halted worker told to go home is no longer halted; the share rule applies on arrival.
  const v = flatWorld();
  castle(v, 0, 5, 8);
  const j = spawnWorker(v, 0, 5, 8, DIR_E);
  const A = scroll(v, [move(DIR_E, 0, LIMIT_TILES, 8), wait(5000)]);
  assign(v, j, A);
  runUntil(v, () => v.workers.step[j] === 1, 200);
  assert.ok(applyCommand(v, { t: 'createScroll', p: 0, scroll: { name: 'other', colour: 0, main: [move(DIR_S, 0, LIMIT_TILES, 3), wait(5000)] } }));
  const B = v.lastScrollId;
  assert.ok(applyCommand(v, { t: 'want', p: 0, id: A, n: 0 }));
  assert.ok(applyCommand(v, { t: 'want', p: 0, id: B, n: 1 }));
  assert.ok(applyCommand(v, { t: 'quick', p: 0, workers: [workerHandle(v, j)], order: 'halt' }));
  assert.ok(applyCommand(v, { t: 'quick', p: 0, workers: [workerHandle(v, j)], order: 'home' }));
  assert.equal(v.workers.halted[j], 0);
  runUntil(v, () => v.workers.scroll[j] === v.scrolls.findIndex((s) => s && s.id === B && s.owner === 0), 300);
  runUntil(v, () => v.workers.y[j] >= 10, 100);
  assert.ok(HOME_ORDERED > 0);
});

test('editing a scroll: a follower whose step is gone walks home and starts the round afresh', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 5, 8, DIR_E);
  const id = scroll(w, [move(DIR_E, 0, LIMIT_TILES, 6), move(DIR_S, 0, LIMIT_TILES, 3), wait(5000)]);
  assign(w, i, id);
  const ws = w.workers;
  runUntil(w, () => ws.step[i] === 2);
  assert.ok(applyCommand(w, { t: 'editScroll', p: 0, id, scroll: { name: 'test', colour: 0, main: [move(DIR_N, 0, LIMIT_TILES, 2), wait(5000)] } }));
  assert.equal(ws.homeWhy[i], HOME_NEW_JOB, 'its step 3 is gone');
  runUntil(w, () => ws.homeWhy[i] === HOME_NONE);
  runUntil(w, () => ws.step[i] === 1);
  assert.equal(ws.y[i], 6, 'the new list, from home');
});

// ---------------------------------------------------------------------------------------------
// When part of a job fails
// ---------------------------------------------------------------------------------------------

// 0.1.01 (the owner's raiders that turned round at the enemy door): a Move that cannot go on is
// over, not failed. The list goes on; as the last step the round ends and it walks home. No stuck
// mark, no "when stuck" list, no wait; its last trouble says what stopped it. (Until 0.1.01 a blocked
// Move gave the round up, or ran "when stuck".)
test('a blocked Move ends its step: the list goes on; as the last step the round ends; no stuck mark', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  setHeights(w, 15, 0, 15, 63, GROUND + 3);          // a cliff three levels high at x = 15
  const i = spawnWorker(w, 0, 5, 8, DIR_E);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 20), move(DIR_N, 0, LIMIT_TILES, 2), wait(5000)], [wait(30)]);
  const ws = w.workers;
  runUntil(w, () => ws.step[i] === 1);
  assert.equal(ws.x[i], 14, 'stopped by the cliff after 9 tiles');
  assert.equal(ws.list[i], LIST_MAIN, 'not "when stuck"');
  assert.equal(ws.stuckTimer[i], 0, 'no stuck mark');
  const info = workerInfo(w, i, createWorkerInfo());
  assert.equal(info.troubleWhy, WHY_STEP_HIGH, 'its last trouble: a step too high');
  assert.equal(info.troubleKind, EV_STEP_END);
  runUntil(w, () => ws.step[i] === 2, 100);
  assert.equal(ws.y[i], 6, 'and the list went on');
  // As the last step: the round ends and it walks home, then out again (no wait).
  const v = flatWorld();
  castle(v, 0, 5, 8);
  setHeights(v, 15, 0, 15, 63, GROUND + 3);
  const j = spawnWorker(v, 0, 5, 8, DIR_E);
  give(v, j, [move(DIR_E, 0, LIMIT_TILES, 20)]);
  runUntil(v, () => v.workers.homeWhy[j] === HOME_ROUND, 300);
  assert.equal(v.workers.x[j], 14);
  assert.equal(v.workers.stuckTimer[j], 0);
  runUntil(v, () => v.workers.homeWhy[j] === HOME_NONE, 300);
  assert.notEqual(v.workers.homeWhy[j], HOME_RETRY);
  assert.ok(ROUND_RETRY_TICKS > 0 && HOME_GAVE_UP > 0 && STUCK_SHOW > 0);
});

test('a worker that fell into a pit it cannot climb out of paces there, marked stuck, trying its way home at every turn', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  setHeights(w, 12, 0, 16, 63, GROUND - 3);         // a pit three deep: no way out
  const i = spawnWorker(w, 0, 5, 8, DIR_E);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 30)]);
  const ws = w.workers;
  let fell = false, pacing = false, minX = 99, maxX = 0;
  for (let t = 0; t < 1500; t++) {
    stepWorld(w);
    if (ws.state[i] === W_FALL) fell = true;
    if (ws.pacing[i] !== 0) pacing = true;
    if (t > 400) { minX = Math.min(minX, ws.x[i]); maxX = Math.max(maxX, ws.x[i]); }
  }
  assert.ok(fell, 'it walked off the edge into the pit');
  assert.ok(pacing, 'it paced');
  // (0.1.01: blocked in the pit its Move ended, so its round ended: it walks home and paces.)
  assert.equal(ws.homeWhy[i], HOME_ROUND, 'still trying to get home');
  assert.equal(ws.z[i], FEET - 3);
  assert.deepEqual([minX, maxX], [12, 16], 'back and forth between the walls of the pit');
  assert.ok(ws.stuckTimer[i] > 0, 'marked stuck');
  // The way out is made: it gets home.
  setHeights(w, 12, 0, 16, 63, GROUND);
  runUntil(w, () => ws.homeWhy[i] !== HOME_ROUND, 3000);
  assert.ok(Math.abs(ws.x[i] - 5) <= 2, 'home at last');
});

// ---------------------------------------------------------------------------------------------
// Move: keep going
// ---------------------------------------------------------------------------------------------

test('Move "keep going" does not turn the worker; with follow path it follows the road the way it faces', () => {
  assert.ok(validStep(move(DIR_KEEP, 1, LIMIT_TICKS, 100), 0));
  assert.ok(!validStep(move(DIR_KEEP + 1), 0));
  const w = flatWorld();
  road(w, 10, 20, 10, 30);                          // north along column 10, then east along row 19
  road(w, 10, 19, 30, 19);
  const i = spawnWorker(w, 0, 10, 32, DIR_E);
  give(w, i, [move(DIR_N, 0, LIMIT_TILES, 2), move(DIR_KEEP, 1, LIMIT_TILES, 16), wait(5000)]);
  const ws = w.workers;
  runUntil(w, () => ws.step[i] === 2);
  assert.equal(key(w, i), '15,19', 'up the road and round its bend');
  assert.equal(ws.dir[i], DIR_N, 'still facing north');
  // Without follow path it just walks on the way it faces.
  const v = flatWorld();
  const j = spawnWorker(v, 0, 10, 10, DIR_N);
  give(v, j, [move(DIR_W, 0, LIMIT_TILES, 2), move(DIR_KEEP, 0, LIMIT_TILES, 3), wait(5000)]);
  runUntil(v, () => v.workers.step[j] === 2);
  assert.equal(key(v, j), '5,10');
});

// ---------------------------------------------------------------------------------------------
// New workers, jobless workers, the roster
// ---------------------------------------------------------------------------------------------

test('a new worker comes out at the home tile and takes the gate\'s scroll there; with none it waits, idle', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  w.rules = { ...w.rules, workerCap: 2, spawnTicks: 10 };
  run(w, 11);
  const ws = w.workers;
  assert.equal(ws.alive, 1);
  const a = 0;
  assert.equal(key(w, a), '5,8');
  assert.equal(ws.idle[a], 1, 'no job to take: waiting at home');
  const roster = fillRoster(w, 0, createRoster());
  assert.equal(roster.idle, 1);
  const id = scroll(w, [move(DIR_S, 0, LIMIT_TILES, 2), wait(5000)]);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id }));
  stepWorld(w);
  assert.equal(ws.idle[a], 0);
  assert.equal(w.scrolls[ws.scroll[a]].id, id, 'the gate scroll, once there is one');
  run(w, 10);
  const b = 1;
  assert.equal(w.scrolls[ws.scroll[b]].id, id, 'the next new worker takes it at once');
});

test('deleting a scroll sends its followers home, where they take a job or wait', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 5, 8, DIR_E);
  const id = scroll(w, [move(DIR_E, 0, LIMIT_TILES, 8), wait(5000)]);
  const gate = scroll(w, [wait(5000)]);
  assign(w, i, id);
  const ws = w.workers;
  runUntil(w, () => ws.step[i] === 1);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: gate }));
  assert.ok(applyCommand(w, { t: 'deleteScroll', p: 0, id }));
  assert.equal(ws.homeWhy[i], HOME_JOBLESS);
  assert.equal(ws.homeward[i], 1);
  const roster = fillRoster(w, 0, createRoster());
  assert.equal(roster.walkingHome, 1);
  runUntil(w, () => ws.scroll[i] >= 0);
  assert.equal(w.scrolls[ws.scroll[i]].id, gate);
  assert.ok(Math.abs(ws.x[i] - 5) <= 2, 'at home');
});

test('determinism: copies stepped alike stay alike, trails and all', () => {
  const w = flatWorld();
  castle(w, 0, 8, 50);
  road(w, 14, 24, 15, 34);
  road(w, 14, 23, 40, 24);
  for (let x = 31; x <= 34; x++) addObject(w, OBJ_PINE, x, 20, 200);
  const ws = [0, 1, 2].map((k) => spawnWorker(w, 0, 8 + k, 50, DIR_E));
  give(w, ws, [move(DIR_NE, 0, LIMIT_TICKS, 4 * SEC), move(DIR_N, 0, LIMIT_TICKS, 6 * SEC),
    move(DIR_KEEP, 1, LIMIT_TICKS, 8 * SEC), move(DIR_E, 0, LIMIT_TICKS, 3 * SEC), collect(RES_WOOD)]);
  run(w, 300);
  const c = cloneWorld(w);
  assert.equal(stateChecksum(c), stateChecksum(w));
  for (let t = 0; t < 1500; t++) { stepWorld(w); stepWorld(c); }
  assert.equal(stateChecksum(c), stateChecksum(w));
  assert.ok(w.workers.trailLen[ws[0]] > 0 || stock(w, 0, RES_WOOD) > 0);
  assert.equal(DIR_OPPOSITE[DIR_E], DIR_W);
});
