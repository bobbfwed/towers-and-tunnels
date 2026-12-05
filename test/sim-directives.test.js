// The workers' brains: every directive, time and tile limits, Repeat, the end of a list, and
// going home. All on small hand-built worlds; scrolls are handed out through applyCommand, as a
// player would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, STONE, IRON_ORE, AIR, OBJ_PINE, OBJ_LEAF_TREE, OBJ_STUMP, OBJ_PILE, DIR_N, DIR_E,
  DIR_S, DIR_W, DIG_DOWN, DIG_LEVEL, DIG_NONE, W_FALL, RES_WOOD, RES_STONE, RES_IRON_ORE,
  RESOURCES, LOAD_MAX, GATHER_TICKS, HANDOVER_TICKS, LIST_MAIN, LIST_DONE, LIMIT_NONE,
  LIMIT_TICKS, LIMIT_TILES, WALK_TICKS, ROUND_RETRY_TICKS, STUCK_SHOW,
} from '../src/sim/constants.js';
import { D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_DROP, D_REPEAT } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, getCell, addObject, objectAt, addStore, removeObject } from '../src/sim/world.js';
import { spawnWorker, workerHandle, HOME_RETRY, HOME_ROUND, HOME_NONE, ACT_GATHER_CELL } from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';

// ---------------------------------------------------------------------------------------------
// Hand-built worlds (kept in each test file: Node runs every .js file under test/ as a test).
// ---------------------------------------------------------------------------------------------

const GROUND = 10;
const FEET = GROUND + 1;

function flatWorld(width = 48, height = 32, ground = GROUND) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + ground + 1);
  finishBulk(w);
  return w;
}

function setHeight(w, x, y, top, material = DIRT) {
  for (let z = 1; z < LEVELS; z++) setCell(w, x, y, z, z <= top ? material : AIR);
}

function setHeights(w, x0, y0, x1, y1, top) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setHeight(w, x, y, top);
}

/** Gives player p a castle with its keep at (kx, ky) and its gate (and store) at (gx, gy). */
function castle(w, p, gx, gy, kx = gx - 3, ky = gy) {
  w.castles.push({ x: kx, y: ky, gateX: gx, gateY: gy, owner: p });
  addStore(w, p, gx, gy);
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

function runUntil(w, cond, limit = 3000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}

/** Steps. [directive, a, b, c, limitKind, limit] */
const move = (dir, follow = 0, kind = LIMIT_NONE, limit = 0) => [D_MOVE, dir, follow, 0, kind, limit];
const home = () => [D_HOME, 0, 0, 0, 0, 0];
const wait = (ticks) => [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks];
const collect = (res, ticks = 0) => [D_COLLECT, res, 0, 0, ticks ? LIMIT_TICKS : 0, ticks];
const dig = (dir, slope, until = 0, kind = LIMIT_NONE, limit = 0) => [D_DIG, dir, slope, until, kind, limit];
const take = (res) => [D_TAKE, res, 0, 0, 0, 0];
const drop = (here = 0) => [D_DROP, here, 0, 0, 0, 0];
const repeat = (first, times) => [D_REPEAT, first, times, 0, 0, 0];

/** Creates a scroll for player p (through the command) and hands it to the workers; its slot. */
function give(w, workers, main, stuck = [], done = [], p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main, stuck, done } }),
    'scroll accepted');
  const id = w.lastScrollId;
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id }));
  return w.workers.scroll[list[0] & 0xffff];
}

const stockOf = (w, p, res) => w.stock[p * RESOURCES.length + res];

// ---------------------------------------------------------------------------------------------
// Move
// ---------------------------------------------------------------------------------------------

test('Move with a time limit walks until the time is used up, then the next step runs', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TICKS, 35), wait(1000)]);
  run(w, 200);
  const ws = w.workers;
  // The step is checked on every tile: after 39 ticks in it (the 4th tile) its 35 were used up.
  assert.equal(ws.x[i], 14);
  assert.equal(ws.step[i], 1, 'on to Wait');
  assert.equal(ws.dir[i], DIR_E);
});

test('Move with a tile limit walks that many tiles', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 5), wait(1000)]);
  run(w, 200);
  assert.equal(w.workers.x[i], 15);
  assert.equal(w.workers.step[i], 1);
});

test('a Move without a limit ends at once and leaves the facing; as the last step it walks for ever', () => {
  const w = flatWorld(64, 16);
  const a = spawnWorker(w, 0, 30, 8, DIR_N);
  give(w, a, [move(DIR_W), wait(1000)]);
  const b = spawnWorker(w, 0, 2, 4, DIR_N);
  give(w, b, [move(DIR_E)]);
  run(w, 200);
  const ws = w.workers;
  assert.equal(ws.x[a], 30, 'the next step (Wait) did not walk');
  assert.equal(ws.dir[a], DIR_W, 'but it faces west');
  assert.equal(ws.step[a], 1);
  assert.equal(ws.x[b], 2 + 20, 'the last Move walks on: 20 tiles in 200 ticks');
  assert.equal(ws.step[b], 0, 'and never ends');
  run(w, 600);
  assert.equal(ws.homeward[b], 0, 'it never goes home');
});

// ---------------------------------------------------------------------------------------------
// Wait, time limits
// ---------------------------------------------------------------------------------------------

test('Wait stands still until its time is up', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 8, DIR_E);
  give(w, i, [wait(50), move(DIR_E, 0, LIMIT_TILES, 1), wait(1000)]);
  // A step's clock runs from the tick after it was entered: 50 ticks after the command.
  run(w, 49);
  assert.equal(w.workers.x[i], 10, 'still standing');
  assert.equal(w.workers.moveTicks[i], 0);
  run(w, WALK_TICKS);
  assert.equal(w.workers.x[i], 11, 'then walked one tile');
});

test('a time limit cuts a Collect short with what it has gathered so far', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 8, DIR_E);
  addObject(w, OBJ_PINE, 11, 8, 30);
  give(w, i, [collect(RES_WOOD, 30), wait(1000)]);
  run(w, 60);
  const ws = w.workers;
  assert.equal(ws.step[i], 1, 'the Collect ended');
  assert.equal(ws.loadAmount[i], 1, 'one unit in 20 ticks; the second was cut off');
  assert.equal(w.objects.amount[objectAt(w, 11, 8)], 29);
});

// ---------------------------------------------------------------------------------------------
// Collect
// ---------------------------------------------------------------------------------------------

test('Move west, Collect wood: walks to a tree, gathers, the tree becomes a stump, then on to the next', () => {
  // (0.1.01: Collect looks only within its area, so the worker starts 6 tiles from the first tree
  // and the second stands within 6 tiles of the first; they were 10 apart.)
  const w = flatWorld();
  const i = spawnWorker(w, 0, 36, 8, DIR_N);
  const near = addObject(w, OBJ_PINE, 30, 8, 3);
  const far = addObject(w, OBJ_LEAF_TREE, 26, 9, 30);
  give(w, i, [move(DIR_W), collect(RES_WOOD), wait(5000)]);
  const ws = w.workers;
  runUntil(w, () => ws.action[i] !== 0);
  assert.equal(ws.x[i], 31, 'it stops when the tree is in reach, on the tile beside it');
  assert.equal(ws.moveTicks[i], 0);
  run(w, GATHER_TICKS);
  assert.equal(ws.loadAmount[i], 1);
  assert.equal(ws.loadRes[i], RES_WOOD);
  assert.equal(w.objects.amount[near], 2, 'the tree holds one unit less');
  run(w, GATHER_TICKS * 2);
  assert.equal(ws.loadAmount[i], 3);
  assert.equal(w.objects.type[near], OBJ_STUMP, 'used up: a stump');
  runUntil(w, () => ws.step[i] === 2);
  assert.equal(ws.loadAmount[i], LOAD_MAX, 'a full load');
  assert.equal(ws.x[i], 27, 'from the next tree');
  assert.equal(w.objects.amount[far], 28);
});

test('Collect from a stone cell in a tunnel wall removes the cell and fills the load at once', () => {
  const w = flatWorld();
  setHeight(w, 5, 8, 4);                            // a shaft down to level 4: feet at 5
  for (let x = 6; x <= 20; x++) { setCell(w, x, 8, 5, AIR); setCell(w, x, 8, 6, AIR); }
  setCell(w, 12, 9, 5, STONE);                      // in the south wall, beside the feet
  const i = spawnWorker(w, 0, 5, 8, DIR_N);
  assert.equal(w.workers.z[i], 5);
  // (0.1.01: it walks 6 tiles first, to where the stone is within its area and known; Collect no
  // longer walks on looking.)
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 6), collect(RES_STONE), wait(5000)]);
  const ws = w.workers;
  runUntil(w, () => ws.action[i] !== 0);
  assert.equal(ws.x[i], 12);
  const ticks = runUntil(w, () => ws.loadAmount[i] > 0);
  assert.equal(ticks, GATHER_TICKS * LOAD_MAX, 'GATHER_TICKS for every unit missing');
  assert.equal(ws.loadAmount[i], LOAD_MAX);
  assert.equal(ws.loadRes[i], RES_STONE);
  assert.equal(getCell(w, 12, 9, 5), AIR, 'the cell is gone');
  run(w, 2);
  assert.equal(ws.step[i], 2);
});

test('Collect reaches objects on ground one level up or down, cells above the head, not the floor', () => {
  const w = flatWorld();
  setHeight(w, 11, 8, GROUND + 2);                  // a tree on a two-level block: out of reach
  addObject(w, OBJ_PINE, 11, 8, 10);
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [collect(RES_WOOD), wait(1000)]);
  stepWorld(w);
  assert.equal(w.workers.action[i], 0, 'two levels up: not in reach');
  assert.equal(w.workers.moving[i], 1, 'it walks on');
  const v = flatWorld();
  setHeight(v, 11, 8, GROUND + 1);
  addObject(v, OBJ_PINE, 11, 8, 10);
  setCell(v, 20, 8, GROUND, STONE);                 // the cell under its feet
  const j = spawnWorker(v, 0, 10, 8, DIR_N);
  const k = spawnWorker(v, 0, 20, 8, DIR_N);
  const m = spawnWorker(v, 0, 5, 8, DIR_N);
  setCell(v, 5, 8, FEET + 2, STONE);                // the cell above its head
  give(v, j, [collect(RES_WOOD), wait(1000)]);
  give(v, [k, m], [collect(RES_STONE), wait(1000)]);
  stepWorld(v);
  assert.notEqual(v.workers.action[j], 0, 'one level up: in reach');
  assert.notEqual(v.workers.action[k], ACT_GATHER_CELL, 'never the cell it stands on');
  assert.equal(getCell(v, 20, 8, GROUND), STONE);
  assert.notEqual(v.workers.action[m], 0, 'the cell above its head');
});

test('Collect takes from a pile first, all that fits, and an emptied pile is removed', () => {
  const w = flatWorld();
  const pile = addObject(w, OBJ_PILE, 11, 8, 3, RES_WOOD);
  const tree = addObject(w, OBJ_PINE, 9, 8, 30);
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [collect(RES_WOOD), wait(1000)]);
  run(w, HANDOVER_TICKS + 1);
  const ws = w.workers;
  assert.equal(ws.loadAmount[i], 3, 'the whole pile in HANDOVER_TICKS');
  assert.equal(w.objects.type[pile], 0, 'the pile is gone');
  assert.equal(objectAt(w, 11, 8), -1);
  assert.equal(w.objects.amount[tree], 30, 'the tree was left alone so far');
  run(w, GATHER_TICKS * 2);
  assert.equal(ws.loadAmount[i], LOAD_MAX, 'then the tree tops the load up');
  assert.equal(w.objects.amount[tree], 28);
  // A big pile gives only what fits.
  const v = flatWorld();
  const big = addObject(v, OBJ_PILE, 10, 8, 12, RES_WOOD);
  addObject(v, OBJ_PILE, 11, 8, 12, RES_STONE);
  const j = spawnWorker(v, 0, 10, 8, DIR_N);
  give(v, j, [collect(RES_WOOD), wait(1000)]);
  run(v, HANDOVER_TICKS + 2);
  assert.equal(v.workers.loadAmount[j], LOAD_MAX);
  assert.equal(v.objects.amount[big], 12 - LOAD_MAX);
  assert.equal(v.workers.step[j], 1);
});

// ---------------------------------------------------------------------------------------------
// Dig
// ---------------------------------------------------------------------------------------------

test('Dig down 6 tiles, then Dig level until iron ore is found, then Collect the ore', () => {
  const w = flatWorld();
  setCell(w, 18, 8, FEET - 6, IRON_ORE);
  const i = spawnWorker(w, 0, 5, 8, DIR_N);
  give(w, i, [
    dig(DIR_E, DIG_DOWN, 0, LIMIT_TILES, 6),
    dig(DIR_E, DIG_LEVEL, IRON_ORE),
    collect(RES_IRON_ORE),
    wait(5000),
  ]);
  const ws = w.workers;
  runUntil(w, () => ws.step[i] === 1);
  assert.equal(ws.x[i], 11);
  assert.equal(ws.z[i], FEET - 6, 'six tiles down, one level per tile');
  runUntil(w, () => ws.step[i] === 2);
  assert.equal(ws.x[i], 17, 'stopped with the ore beside its feet');
  assert.equal(ws.dig[i], DIG_NONE, 'digging switched off when the step ended');
  assert.equal(getCell(w, 18, 8, FEET - 6), IRON_ORE, 'the ore was not dug away');
  runUntil(w, () => ws.step[i] === 3);
  assert.equal(ws.loadAmount[i], LOAD_MAX);
  assert.equal(ws.loadRes[i], RES_IRON_ORE);
  assert.equal(getCell(w, 18, 8, FEET - 6), AIR);
});

test('Dig with a time limit stops in the middle of a dig and switches digging off', () => {
  const w = flatWorld();
  setHeights(w, 6, 0, 31, 31, GROUND + 3);          // a bank to dig into: 20 ticks a tile
  const i = spawnWorker(w, 0, 5, 8, DIR_N);
  give(w, i, [dig(DIR_E, DIG_LEVEL, 0, LIMIT_TICKS, 15), wait(1000)]);
  const ws = w.workers;
  run(w, 10);
  assert.equal(ws.state[i], 4, 'digging (W_DIG)');
  run(w, 6);
  assert.equal(ws.step[i], 1, 'ended after 15 ticks though the dig takes 20');
  assert.equal(getCell(w, 6, 8, FEET), DIRT, 'the cell it was cutting stays');
  assert.equal(ws.dig[i], DIG_NONE);
  assert.equal(ws.state[i], 1);
});

// ---------------------------------------------------------------------------------------------
// Take, Drop, Go home, stores
// ---------------------------------------------------------------------------------------------

test('Take at the store with stock takes up to a full load; Drop puts it back', () => {
  const w = flatWorld();
  castle(w, 0, 10, 8);
  w.stock[RES_WOOD] = 12;
  const i = spawnWorker(w, 0, 11, 8, DIR_E);
  give(w, i, [take(RES_WOOD), wait(20), drop(), wait(1000)]);
  run(w, HANDOVER_TICKS + 1);
  assert.equal(w.workers.loadAmount[i], LOAD_MAX);
  assert.equal(stockOf(w, 0, RES_WOOD), 7);
  run(w, 20 + HANDOVER_TICKS + 2);
  assert.equal(w.workers.loadAmount[i], 0);
  assert.equal(stockOf(w, 0, RES_WOOD), 12);
  assert.equal(w.workers.step[i], 3);
});

test('Drop and Take walk on until they reach a store, then hand over', () => {
  const w = flatWorld();
  castle(w, 0, 10, 8);
  const i = spawnWorker(w, 0, 30, 8, DIR_W);
  w.workers.loadRes[i] = RES_STONE; w.workers.loadAmount[i] = 4;
  give(w, i, [drop(), wait(1000)]);
  runUntil(w, () => w.workers.step[i] === 1);
  assert.equal(w.workers.x[i], 12, 'two tiles from the gate is at the store');
  assert.equal(stockOf(w, 0, RES_STONE), 4);
});

test('Drop here makes a pile, a second drop grows it, and a tree on the tile sends it next door', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 8, DIR_E);
  addObject(w, OBJ_PINE, 20, 8, 30);
  const ws = w.workers;
  ws.loadRes[a] = RES_WOOD; ws.loadAmount[a] = 5;
  give(w, a, [drop(1), wait(1000)]);
  run(w, HANDOVER_TICKS + 1);
  const pile = objectAt(w, 10, 8);
  assert.equal(w.objects.type[pile], OBJ_PILE);
  assert.equal(w.objects.variant[pile], RES_WOOD, 'variant is the resource');
  assert.equal(w.objects.amount[pile], 5, 'amount is the units');
  assert.equal(ws.loadAmount[a], 0);
  const b = spawnWorker(w, 0, 10, 8, DIR_E);
  ws.loadRes[b] = RES_WOOD; ws.loadAmount[b] = 3;
  give(w, b, [drop(1), wait(1000)]);
  run(w, HANDOVER_TICKS + 1);
  assert.equal(w.objects.amount[pile], 8, 'the pile grew');
  const c = spawnWorker(w, 0, 20, 8, DIR_E);
  ws.loadRes[c] = RES_STONE; ws.loadAmount[c] = 2;
  give(w, c, [drop(1), wait(1000)]);
  run(w, HANDOVER_TICKS + 1);
  const next = objectAt(w, 20, 7);
  assert.equal(w.objects.type[next], OBJ_PILE, 'the first free tile clockwise from north');
  assert.equal(w.objects.variant[next], RES_STONE);
  assert.equal(w.objects.amount[next], 2);
  assert.equal(w.objects.type[objectAt(w, 20, 8)], OBJ_PINE);
});

// Jobs and rounds (2026-12-04) changed this: a step that cannot be done, with no "when stuck"
// list, gives the round up (it used to walk on). Here the player has no castle, so the worker is
// home where it stands: it waits ROUND_RETRY_TICKS and tries its round again, until there is room.
test('Drop here with no room anywhere cannot be done: the round is given up and tried again after the wait', () => {
  const w = flatWorld();
  for (let y = 7; y <= 9; y++) for (let x = 9; x <= 11; x++) addObject(w, OBJ_PINE, x, y, 5);
  const i = spawnWorker(w, 0, 10, 8, DIR_E);
  const ws = w.workers;
  ws.loadRes[i] = RES_WOOD; ws.loadAmount[i] = 2;
  give(w, i, [drop(1), wait(1000)]);
  let tries = 0;
  for (let t = 0; t < 5 * ROUND_RETRY_TICKS + 2; t++) {
    stepWorld(w);
    if (ws.stuckTimer[i] === STUCK_SHOW) tries++;
    assert.equal(ws.moving[i], 0, 'it never walks');
  }
  assert.ok(tries >= 5 && tries <= 6, `one try per ROUND_RETRY_TICKS (${tries} tries)`);
  assert.equal(ws.homeWhy[i], HOME_RETRY, 'waiting at home to try again');
  removeObject(w, objectAt(w, 11, 8));
  runUntil(w, () => ws.step[i] === 1, ROUND_RETRY_TICKS + HANDOVER_TICKS + 2);
  assert.equal(w.objects.type[objectAt(w, 11, 8)], OBJ_PILE, 'the first free tile clockwise from north');
  assert.equal(ws.x[i], 10);
});

test('Go home across open ground faces the gate afresh on every tile and reaches it', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 30, 20, DIR_E);
  give(w, i, [home(), wait(1000)]);
  const ws = w.workers;
  let diagonal = 0;
  runUntil(w, () => {
    if (ws.moveTicks[i] !== 0 && ws.dir[i] === 7) diagonal++;
    return ws.step[i] === 1;
  });
  assert.ok(diagonal > 0, 'it went north-west while both distances were not zero');
  assert.ok(Math.abs(ws.x[i] - 5) <= 2 && Math.abs(ws.y[i] - 8) <= 2, `at the gate (${ws.x[i]}, ${ws.y[i]})`);
  assert.equal(ws.y[i], 8, 'and straight west after that');
});

test('Go home finds no way round anything: a pit in between is walked into', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  setHeights(w, 12, 0, 14, 31, GROUND - 3);
  const i = spawnWorker(w, 0, 30, 8, DIR_E);
  give(w, i, [home(), wait(1000)]);
  const ws = w.workers;
  let fell = false;
  for (let t = 0; t < 600; t++) { stepWorld(w); if (ws.state[i] === W_FALL) fell = true; }
  assert.ok(fell, 'it fell in');
  assert.ok(ws.x[i] >= 12 && ws.x[i] <= 14, 'and is still in the pit');
  assert.equal(ws.z[i], FEET - 3);
  assert.equal(ws.step[i], 0, 'not home');
});

// ---------------------------------------------------------------------------------------------
// Repeat, the end of the lists
// ---------------------------------------------------------------------------------------------

test('Repeat 3 times goes back three times, then the list goes on', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 1), repeat(0, 3), wait(1000)]);
  run(w, 300);
  assert.equal(w.workers.x[i], 14, 'four tiles: once, then three times again');
  assert.equal(w.workers.step[i], 2);
  assert.equal(w.workers.repeat[i * 48 + 1], 0, 'its counter is cleared for next time');
});

test('Repeat for ever never ends', () => {
  const w = flatWorld(64, 16);
  const i = spawnWorker(w, 0, 2, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 1), repeat(0, 0)]);
  run(w, 400);
  assert.equal(w.workers.x[i], 2 + 40);
  assert.ok(w.workers.step[i] <= 1);
});

test('a Repeat inside the range of another runs its full count on every pass of the outer one', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 4, DIR_N);
  give(w, i, [
    move(DIR_E, 0, LIMIT_TILES, 1),  // 0
    repeat(0, 2),                    // 1: three tiles east
    move(DIR_S, 0, LIMIT_TILES, 1),  // 2
    repeat(0, 1),                    // 3: the whole thing twice
    wait(5000),
  ]);
  run(w, 600);
  assert.equal(w.workers.x[i], 16);
  assert.equal(w.workers.y[i], 6);
  assert.equal(w.workers.step[i], 4);
});

test('steps that all end at once cannot hang the game: at most MAX_STEPS end in one tick', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  give(w, i, [move(DIR_E), move(DIR_W), repeat(0, 0)]);
  run(w, 50);
  assert.equal(w.workers.x[i], 10, 'it never walks, and the game goes on');
});

// Jobs and rounds (2026-12-04) changed these two: a finished list ends the round; the worker walks
// home the way it came and starts the list again (it used to go home and wait, idle).
test('"when complete" runs once a round; then the worker walks home over its trail and the next round starts', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 6, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 3)], [], [move(DIR_E, 0, LIMIT_TILES, 4)]);
  const ws = w.workers;
  let maxX = 0;
  runUntil(w, () => { if (ws.x[i] > maxX) maxX = ws.x[i]; return ws.homeWhy[i] === HOME_ROUND; });
  assert.equal(maxX, 13, '3 tiles, then 4 in "when complete" (a round starts facing out of the castle)');
  assert.equal(ws.list[i], LIST_DONE);
  assert.equal(ws.trailLen[i], 7);
  runUntil(w, () => ws.homeWhy[i] === HOME_NONE);
  assert.equal(ws.x[i], 7, 'home: within STORE_REACH of the gate');
  assert.equal(ws.trailLen[i], 0, 'the trail is emptied');
  assert.equal(ws.list[i], LIST_MAIN);
  assert.equal(ws.step[i], 0, 'the next round starts from the first step');
  maxX = 0;
  runUntil(w, () => { if (ws.x[i] > maxX) maxX = ws.x[i]; return ws.homeWhy[i] === HOME_ROUND; });
  assert.equal(maxX, 14, 'the same seven tiles again, from where it stood');
  assert.equal(ws.idle[i], 0);
});

test('a finished list with an empty "when complete" walks home the way it came and starts again; never idle', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 6, 8, DIR_N);
  give(w, i, [move(DIR_E, 0, LIMIT_TILES, 10)]);
  const ws = w.workers;
  runUntil(w, () => ws.homeWhy[i] === HOME_ROUND);
  assert.equal(ws.x[i], 16);
  runUntil(w, () => ws.homeWhy[i] === HOME_NONE);
  assert.equal(ws.x[i], 7);
  assert.equal(ws.homeward[i], 0);
  assert.notEqual(ws.scroll[i], -1, 'it still follows its scroll');
  let idle = 0, rounds = 0, last = ws.homeWhy[i];
  for (let t = 0; t < 1000; t++) {
    stepWorld(w);
    if (ws.idle[i] !== 0) idle++;
    if (ws.homeWhy[i] === HOME_ROUND && last !== HOME_ROUND) rounds++;
    last = ws.homeWhy[i];
  }
  assert.equal(idle, 0, 'never idle');
  assert.ok(rounds >= 3, `round after round (${rounds})`);
});
