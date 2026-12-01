// Stuck workers (the "when stuck" list, pacing between barriers, the stuck mark), following
// roads, and the classic wood round. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, FLAG_PATH, OBJ_PINE, OBJ_LEAF_TREE, DIR_E, DIR_W, DIR_N, RES_WOOD, RES_STONE, RES_FOOD,
  RESOURCES, LOAD_MAX, STUCK_SHOW, LIST_MAIN, LIST_STUCK, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES,
} from '../src/sim/constants.js';
import { D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_TAKE, D_DROP, D_REPEAT } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, addObject, addStore } from '../src/sim/world.js';
import { spawnWorker, workerHandle } from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { generateMap } from '../src/sim/mapgen.js';
import { compassDir } from '../src/sim/directives.js';

const GROUND = 10;

function flatWorld(width = 48, height = 32, ground = GROUND) {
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

/** A wall three levels high along the whole column x. */
const wall = (w, x) => setHeights(w, x, 0, x, w.height - 1, GROUND + 3);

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
const drop = () => [D_DROP, 0, 0, 0, 0, 0];
const repeat = (first, times) => [D_REPEAT, first, times, 0, 0, 0];

function give(w, workers, main, stuck = [], done = [], p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main, stuck, done } }));
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id: w.lastScrollId }));
}

/** Steps n ticks and records where worker i turned around and which tiles it reached. */
function watchTurns(w, i, n) {
  const ws = w.workers;
  const turns = [];
  let last = ws.dir[i], minX = 99, maxX = 0;
  for (let t = 0; t < n; t++) {
    stepWorld(w);
    if (ws.dir[i] !== last) { turns.push(ws.x[i]); last = ws.dir[i]; }
    if (ws.x[i] < minX) minX = ws.x[i];
    if (ws.x[i] > maxX) maxX = ws.x[i];
  }
  return { turns, minX, maxX };
}

// ---------------------------------------------------------------------------------------------
// Stuck
// ---------------------------------------------------------------------------------------------

test('blocked with a "when stuck" list: the list runs, then the step is tried again', () => {
  const w = flatWorld();
  wall(w, 15);
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 20)], [wait(30)]);
  const ws = w.workers;
  runUntil(w, () => ws.list[i] === LIST_STUCK);
  assert.equal(ws.x[i], 14, 'blocked by the wall');
  assert.equal(ws.dir[i], DIR_E, 'it did not turn around');
  assert.ok(ws.stuckTimer[i] > 0, 'marked stuck');
  const stood = runUntil(w, () => ws.list[i] === LIST_MAIN);
  assert.ok(stood >= 29 && stood <= 31, `the "when stuck" list ran (${stood} ticks)`);
  assert.equal(ws.step[i], 0, 'back to the step it was on');
  runUntil(w, () => ws.list[i] === LIST_STUCK, 10);
  assert.equal(ws.x[i], 14, 'tried again, blocked again');
  assert.equal(ws.pacing[i], 0, 'a worker with a "when stuck" list does not pace');
});

test('blocked without one: it paces the whole way between two far walls, turning only at them', () => {
  const w = flatWorld();
  wall(w, 3);
  wall(w, 40);
  const i = spawnWorker(w, 0, 20, 8, DIR_N);
  give(w, i, [move(DIR_E), collect(RES_WOOD)]);   // there is no wood: it walks east for ever
  stepWorld(w);                                  // (the Move turns it east)
  const { turns, minX, maxX } = watchTurns(w, i, 2500);
  assert.equal(minX, 4);
  assert.equal(maxX, 39);
  assert.ok(turns.length >= 5, `turned ${turns.length} times`);
  for (const x of turns) assert.ok(x === 4 || x === 39, `turned only at a wall (at ${x})`);
  assert.notEqual(w.workers.pacing[i], 0, 'pacing');
  assert.equal(w.workers.step[i], 1, 'still on its step (Collect)');
  // The stuck mark is set at every wall and fades STUCK_SHOW ticks later.
  const ws = w.workers;
  runUntil(w, () => ws.stuckTimer[i] === STUCK_SHOW - 1);
  assert.ok(ws.x[i] === 4 || ws.x[i] === 39);
});

test('a pacing worker takes the work up as soon as it can: the wall goes, it reaches the wood', () => {
  const w = flatWorld();
  wall(w, 3);
  wall(w, 40);
  addObject(w, OBJ_PINE, 44, 8, 30);
  const i = spawnWorker(w, 0, 20, 8, DIR_N);
  give(w, i, [move(DIR_E), collect(RES_WOOD), wait(5000)]);
  const ws = w.workers;
  run(w, 1500);
  assert.equal(ws.loadAmount[i], 0);
  assert.notEqual(ws.pacing[i], 0);
  setHeights(w, 40, 0, 40, 31, GROUND);
  runUntil(w, () => ws.loadAmount[i] === LOAD_MAX);
  assert.equal(ws.x[i], 43, 'it collected at the tree');
  assert.equal(ws.pacing[i], 0, 'and is no longer pacing');
  runUntil(w, () => ws.step[i] === 2);
  assert.equal(ws.stuckTimer[i], 0, 'finishing a step clears the stuck mark');
});

test('Take at a store with empty stock paces away and back, and takes a load once stock arrives', () => {
  const w = flatWorld();
  wall(w, 3);
  wall(w, 30);
  castle(w, 0, 10, 8);
  const i = spawnWorker(w, 0, 10, 8, DIR_E);
  give(w, i, [take(RES_WOOD), wait(5000)]);
  const ws = w.workers;
  const { turns, minX, maxX } = watchTurns(w, i, 1200);
  assert.equal(ws.loadAmount[i], 0);
  assert.equal(minX, 4);
  assert.equal(maxX, 29, 'it does not stand at the store: it paces between the walls');
  for (const x of turns) assert.ok(x === 4 || x === 29);
  w.stock[RES_WOOD] = 7;
  runUntil(w, () => ws.loadAmount[i] === LOAD_MAX);
  assert.ok(Math.abs(ws.x[i] - 10) <= 2, 'taken at the store');
  assert.equal(w.stock[RES_WOOD], 2);
  run(w, 2);
  assert.equal(ws.step[i], 1);
});

test('Take and Collect with the wrong load put it down as a pile first, then go on with the step', () => {
  // Milestone 3 changed this rule: a wrong load no longer strands the worker.
  const w = flatWorld();
  castle(w, 0, 10, 8);
  w.stock[RES_WOOD] = 50;
  addObject(w, OBJ_LEAF_TREE, 20, 9, 30);
  const a = spawnWorker(w, 0, 10, 8, DIR_E);
  const b = spawnWorker(w, 0, 19, 8, DIR_E);
  const ws = w.workers;
  for (const i of [a, b]) { ws.loadRes[i] = RES_STONE; ws.loadAmount[i] = 2; }
  give(w, a, [take(RES_WOOD), wait(5000)]);
  give(w, b, [collect(RES_WOOD), wait(5000)]);
  run(w, 11);
  assert.equal(ws.loadAmount[a], 0, 'the stone is put down');
  const pile = w.objectAtTile[8 * w.width + 10];
  assert.ok(pile >= 0 && w.objects.variant[pile] === RES_STONE && w.objects.amount[pile] === 2, 'as a pile');
  assert.equal(ws.stuckTimer[a], 0, 'not stuck');
  runUntil(w, () => ws.step[a] === 1 && ws.step[b] === 1);
  assert.equal(ws.loadRes[a], RES_WOOD);
  assert.equal(ws.loadAmount[a], LOAD_MAX, 'then took wood');
  assert.equal(ws.loadRes[b], RES_WOOD);
  assert.equal(ws.loadAmount[b], LOAD_MAX, 'then gathered wood');
  assert.equal(w.objects.amount[w.objectAtTile[8 * w.width + 19]], 2, 'the other pile');
});

test('a wrong load with no room for a pile: the step cannot be done', () => {
  const w = flatWorld();
  for (let y = 7; y <= 9; y++) for (let x = 9; x <= 11; x++) addObject(w, OBJ_PINE, x, y, 5);
  wall(w, 12);
  const i = spawnWorker(w, 0, 10, 8, DIR_E);
  w.workers.loadRes[i] = RES_STONE; w.workers.loadAmount[i] = 2;
  give(w, i, [collect(RES_FOOD)]);
  stepWorld(w);
  assert.equal(w.workers.stuckTimer[i], STUCK_SHOW, 'marked stuck');
  assert.equal(w.workers.loadAmount[i], 2);
});

test('trouble inside "when stuck" or "when complete" makes it pace, not start "when stuck" again', () => {
  const w = flatWorld();
  wall(w, 3);
  wall(w, 15);
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 20)], [move(DIR_E, 0, LIMIT_TILES, 30)]);
  const ws = w.workers;
  const seen = watchTurns(w, i, 600);
  assert.equal(ws.list[i], LIST_STUCK);
  assert.notEqual(ws.pacing[i], 0);
  assert.equal(seen.minX, 4);
  assert.equal(seen.maxX, 14);
});

test('a worker without a scroll keeps the old behaviour: turns at a wall, no stuck mark', () => {
  const w = flatWorld();
  wall(w, 15);
  const i = spawnWorker(w, 0, 10, 8, DIR_E);
  run(w, 100);
  assert.equal(w.workers.dir[i], DIR_W);
  assert.equal(w.workers.stuckTimer[i], 0);
  assert.equal(w.workers.pacing[i], 0);
  assert.equal(w.workers.blocked[i], 0);
});

// ---------------------------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------------------------

/** Steps n ticks and returns the tiles worker i stood on, as "x,y". */
function trace(w, i, n) {
  const ws = w.workers;
  const seen = [];
  for (let t = 0; t < n; t++) {
    stepWorld(w);
    const key = `${ws.x[i]},${ws.y[i]}`;
    if (seen[seen.length - 1] !== key) seen.push(key);
  }
  return seen;
}

test('following a road round a bend and off its end; the facing never changes', () => {
  const w = flatWorld();
  road(w, 5, 8, 12, 8);
  road(w, 12, 9, 12, 14);
  const i = spawnWorker(w, 0, 5, 8, DIR_N);
  give(w, i, [move(DIR_E, 1)]);
  const seen = trace(w, i, 220);
  const want = ['5,8', '6,8', '7,8', '8,8', '9,8', '10,8', '11,8', '12,8', '12,9', '12,10', '12,11', '12,12',
    '12,13', '12,14', '13,14', '14,14'];
  assert.deepEqual(seen.slice(0, want.length), want);
  assert.equal(w.workers.dir[i], DIR_E);
});

test('at a fork the road closest to the facing wins; a tie goes to the first found clockwise', () => {
  // Straight on against a 90-degree turn: straight on.
  const w = flatWorld();
  road(w, 5, 8, 15, 8);
  road(w, 10, 9, 10, 14);
  const i = spawnWorker(w, 0, 5, 8, DIR_N);
  give(w, i, [move(DIR_E, 1, LIMIT_TILES, 8), wait(1000)]);
  run(w, 200);
  assert.equal(w.workers.y[i], 8);
  assert.equal(w.workers.x[i], 13);
  // North-east and south-east, both 45 degrees off east: south-east (clockwise from east) wins.
  const v = flatWorld();
  road(v, 5, 8, 10, 8);
  for (let k = 1; k <= 4; k++) { road(v, 10 + k, 8 - k, 10 + k, 8 - k); road(v, 10 + k, 8 + k, 10 + k, 8 + k); }
  const j = spawnWorker(v, 0, 5, 8, DIR_N);
  give(v, j, [move(DIR_E, 1, LIMIT_TILES, 9), wait(1000)]);
  run(v, 300);
  assert.equal(v.workers.x[j], 14);
  assert.equal(v.workers.y[j], 12, 'it took the south-east branch');
});

test('a road more than 90 degrees off is not followed; off the road it walks straight', () => {
  const w = flatWorld();
  road(w, 5, 8, 10, 8);
  road(w, 6, 9, 9, 9);                       // runs back west-south-west from the end
  const i = spawnWorker(w, 0, 5, 8, DIR_N);
  give(w, i, [move(DIR_E, 1, LIMIT_TILES, 10), wait(1000)]);
  run(w, 300);
  assert.equal(w.workers.x[i], 15);
  assert.equal(w.workers.y[i], 8, 'straight on east');
});

test('a worker not on a road walks straight and starts following when it steps onto one', () => {
  const w = flatWorld();
  road(w, 10, 8, 12, 8);
  road(w, 12, 9, 12, 20);
  const i = spawnWorker(w, 0, 4, 8, DIR_N);
  give(w, i, [move(DIR_E, 1, LIMIT_TILES, 14), wait(1000)]);
  run(w, 400);
  assert.equal(w.workers.x[i], 12);
  assert.equal(w.workers.y[i], 14, 'turned south with the road');
});

// ---------------------------------------------------------------------------------------------
// The classic round
// ---------------------------------------------------------------------------------------------

test('the classic round: Move (follow path), Collect, Go home, Drop, Repeat; a load more each round', () => {
  const w = flatWorld(64, 32);
  castle(w, 0, 5, 16);
  road(w, 5, 15, 40, 16);                    // a road two tiles wide from the gate
  for (let y = 14; y <= 17; y++) addObject(w, OBJ_LEAF_TREE, 46, y, 200);
  const i = spawnWorker(w, 0, 5, 16, DIR_E);
  give(w, i, [move(DIR_E, 1), collect(RES_WOOD), home(), drop(), repeat(0, 0)]);
  const stock = () => w.stock[0 * RESOURCES.length + RES_WOOD];
  const rounds = [];
  let last = 0;
  for (let t = 0; t < 4000; t++) {
    stepWorld(w);
    if (stock() !== last) { rounds.push(w.tick); assert.equal(stock() - last, LOAD_MAX, 'a full load each time'); last = stock(); }
  }
  assert.ok(rounds.length >= 3, `rounds: ${rounds.length}`);
  assert.equal(w.workers.stuckTimer[i] > 0 ? 1 : 0, 0, 'never stuck');
  // Every round takes about the same time.
  const gaps = rounds.slice(1).map((t, k) => t - rounds[k]);
  for (const g of gaps) assert.ok(Math.abs(g - gaps[0]) <= 30, `round times ${gaps}`);
});

test('the stuck mark is set by trouble and fades after STUCK_SHOW ticks', () => {
  // Take at a store with an empty stock cannot be done: stuck, and it walks on the way it faces.
  const w = flatWorld();
  castle(w, 0, 10, 8);
  const i = spawnWorker(w, 0, 10, 8, DIR_E);
  give(w, i, [take(RES_WOOD), wait(1000)]);
  stepWorld(w);
  assert.equal(w.workers.stuckTimer[i], STUCK_SHOW);
  // It meets the same trouble on the two more tiles it walks within the store's reach; after
  // that, on open ground, the mark fades.
  run(w, 2 * 10 + STUCK_SHOW + 5);
  assert.equal(w.workers.stuckTimer[i], 0);
  assert.equal(DIR_N, 0);
});

// ---------------------------------------------------------------------------------------------
// Bends of two-wide roads (the generated roads are two tiles wide)
// ---------------------------------------------------------------------------------------------

/**
 * A two-wide road east along rows 14 and 15 (x 4..20) that turns north (left) or south (right)
 * along columns 19 and 20. A worker enters it on one lane, facing east, following the road.
 * Returns whether it stayed on road tiles until it was `past` tiles beyond the bend, and how far
 * past the bend it got.
 */
function twoWideBend(turn, lane) {
  const w = flatWorld(32, 32);
  road(w, 4, 14, 20, 15);
  if (turn === 'left') road(w, 19, 2, 20, 15); else road(w, 19, 14, 20, 29);
  const i = spawnWorker(w, 0, 4, lane, DIR_N);
  give(w, i, [move(DIR_E, 1)]);
  const ws = w.workers;
  let px = 4, py = lane, past = 0;
  for (let t = 0; t < 600 && past < 8; t++) {
    stepWorld(w);
    if (ws.x[i] === px && ws.y[i] === py) continue;
    px = ws.x[i]; py = ws.y[i];
    assert.ok((w.flags[py * w.width + px] & FLAG_PATH) !== 0, `${turn} bend, lane ${lane}: off the road at ${px},${py}`);
    past = turn === 'left' ? 14 - py : py - 15;
  }
  assert.equal(ws.dir[i], DIR_E, 'its facing never changed');
  return past;
}

test('a two-wide road bending left: from either lane the worker gets round and stays on it', () => {
  assert.ok(twoWideBend('left', 14) >= 8, 'inner lane');
  assert.ok(twoWideBend('left', 15) >= 8, 'outer lane');
});

test('a two-wide road bending right: from either lane the worker gets round and stays on it', () => {
  assert.ok(twoWideBend('right', 15) >= 8, 'inner lane');
  assert.ok(twoWideBend('right', 14) >= 8, 'outer lane');
});

test('a tie between two road tiles goes to the one where the road goes on, then clockwise', () => {
  // At the corner of the inner lane of a left bend, south (clockwise first) and north are both
  // road and both 90 degrees off east; only north leads on.
  const w = flatWorld(32, 32);
  road(w, 4, 14, 20, 15);
  road(w, 19, 2, 20, 15);
  const i = spawnWorker(w, 0, 20, 14, DIR_N);
  give(w, i, [move(DIR_E, 1, LIMIT_TILES, 1), wait(1000)]);
  run(w, 30);
  assert.equal(w.workers.x[i], 20);
  assert.equal(w.workers.y[i], 13, 'north, where the road goes on');
});

test('on the generated map a worker following the road to the other castle never leaves it', () => {
  for (const seed of [1, 2, 5]) {
    const w = generateMap({ seed, width: 160, height: 160 });
    const [c0, c1] = w.castles;
    const d = compassDir(c0.gateX, c0.gateY, c1.gateX, c1.gateY, DIR_E);
    const i = spawnWorker(w, 0, c0.gateX, c0.gateY, d);
    give(w, i, [move(d, 1)]);
    const ws = w.workers;
    let px = c0.gateX, py = c0.gateY, steps = 0, arrived = false;
    for (let t = 0; t < 3000 && !arrived; t++) {
      stepWorld(w);
      if (ws.x[i] === px && ws.y[i] === py) continue;
      px = ws.x[i]; py = ws.y[i]; steps++;
      if (Math.abs(px - c1.gateX) <= 3 && Math.abs(py - c1.gateY) <= 3) { arrived = true; break; }
      assert.ok((w.flags[py * w.width + px] & FLAG_PATH) !== 0, `seed ${seed}: off the road at ${px},${py} after ${steps} steps`);
    }
    assert.ok(arrived, `seed ${seed}: it reached the other castle's gate`);
  }
});
