// Distances in tiles (the owner: "Walking/travel/digging distance should all be in tiles, not in
// time") and Collect that always fills the load (the owner: "it should always collect until full.
// If nothing is in the radius of where they are, they return immediately"), 0.1.01. Small
// hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_N, DIR_E, DIR_S, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, FLAG_PATH, OBJ_PINE,
  OBJ_PILE, RES_WOOD, RES_STONE, RES_FOOD, RES_IRON_ORE, RES_SULFUR, RES_IRON, RES_SHOT, RESOURCES,
  LOAD_MAX, DIG_DOWN, HAND_WEAPONS, WEAPON_SWORD, ROUND_RETRY_TICKS, STUCK_SHOW, OBJ_CROP, OBJ_BOULDER,
} from '../src/sim/constants.js';
import { D_MOVE, D_DIG, D_COLLECT, D_WAIT, D_MOAT, D_HOME, DIRECTIVES } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addObject, addStore } from '../src/sim/world.js';
import { spawnWorker, workerHandle, HOME_ROUND, HOME_GAVE_UP, HOME_RETRY, HOME_NONE, ACT_ROUND_WAIT } from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { strikeWorker } from '../src/sim/fight.js';

const GROUND = 10;
const RES = RESOURCES.length;

function flatWorld(width = 64, height = 48) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}
function run(w, n) { for (let k = 0; k < n; k++) stepWorld(w); }
function runUntil(w, cond, limit = 6000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}
function give(w, p, workers, main) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: `s${w.nextScrollId[p]}`, colour: 0, main } }));
  assert.ok(applyCommand(w, { t: 'assign', p, id: w.lastScrollId, workers: workers.map((i) => workerHandle(w, i)) }));
}
const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const collect = (res) => [D_COLLECT, res, 0, 0, 0, 0];

test('the table offers Move and Dig no limit or tiles only, Collect no limit only, every other directive what it allows', () => {
  for (const row of DIRECTIVES) {
    for (const k of row.limitsOffered) assert.ok(row.limits.includes(k), `${row.key} offers only what it allows`);
    if (row.id === D_MOVE || row.id === D_DIG) assert.deepEqual(row.limitsOffered, [LIMIT_NONE, LIMIT_TILES], row.key);
    else if (row.id === D_COLLECT) assert.deepEqual(row.limitsOffered, [LIMIT_NONE]);
    else assert.deepEqual(row.limitsOffered, row.limits, row.key);
  }
  // The rules still take a time limit on them (old scrolls, the bot).
  assert.ok(DIRECTIVES[D_MOVE].limits.includes(LIMIT_TICKS));
  assert.ok(DIRECTIVES[D_DIG].limits.includes(LIMIT_TICKS));
  assert.ok(DIRECTIVES[D_COLLECT].limits.includes(LIMIT_TICKS));
  assert.deepEqual(DIRECTIVES[D_MOAT].limitsOffered, [LIMIT_NONE, LIMIT_TICKS], 'Dig moat does not move the worker');
  assert.ok(D_HOME >= 0);
});

test('a Move of n tiles walks exactly n tiles, along a bending road too', () => {
  const w = flatWorld();
  // A road east along row 20 from x 10 to 15, then south along column 15.
  for (let x = 10; x <= 15; x++) w.flags[20 * w.width + x] |= FLAG_PATH;
  for (let y = 21; y <= 30; y++) w.flags[y * w.width + 15] |= FLAG_PATH;
  const i = spawnWorker(w, 0, 10, 20, DIR_E);
  give(w, 0, [i], [[D_MOVE, DIR_E, 1, 0, LIMIT_TILES, 9], STAY]);
  let steps = 0, px = 10, py = 20;
  runUntil(w, () => {
    if (w.workers.x[i] !== px || w.workers.y[i] !== py) { steps++; px = w.workers.x[i]; py = w.workers.y[i]; }
    return w.workers.step[i] === 1;
  }, 300);
  assert.equal(steps, 9, 'nine tiles walked');
  assert.deepEqual([w.workers.x[i], w.workers.y[i]], [15, 24], 'round the bend: 5 east, 4 south');
});

test('a Move counts only its own steps: walking toward a foe in self-defence does not count', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 20, DIR_E);
  w.workers.weapon[i] = WEAPON_SWORD; w.workers.weaponBlows[i] = HAND_WEAPONS[WEAPON_SWORD].blows;
  give(w, 0, [i], [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 10], STAY]);
  run(w, 25); // two tiles on its way
  const e = spawnWorker(w, 1, w.workers.tx[i], 17, DIR_N); // north of the tile it is stepping to
  assert.ok(applyCommand(w, { t: 'quick', p: 1, workers: [workerHandle(w, e)], order: 'halt' }));
  w.workers.health[e] = 6;
  strikeWorker(w, e, i); // struck from three tiles north: it walks up to the foe and fells it
  runUntil(w, () => w.workers.state[e] === 0, 200);
  runUntil(w, () => w.workers.step[i] === 1, 300);
  assert.equal(w.workers.x[i], 20, 'ten tiles east, whatever the detour');
  assert.ok(w.workers.y[i] < 20, 'it did walk north to the foe');
});

test('a Dig of n tiles advances exactly n tiles', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 20, DIR_E);
  const z0 = w.workers.z[i];
  give(w, 0, [i], [[D_DIG, DIR_E, DIG_DOWN, 0, LIMIT_TILES, 5], STAY]);
  runUntil(w, () => w.workers.step[i] === 1, 2000);
  assert.deepEqual([w.workers.x[i], w.workers.z[i]], [15, z0 - 5], 'five tiles east, five levels down');
});

/** Player 0's castle with its home tile at (10, 20). */
function homeWorld() {
  const w = flatWorld();
  w.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(w, 0, 10, 20);
  return w;
}

test('Collect fills the load, piles first, and ends only when full', () => {
  const w = homeWorld();
  addObject(w, OBJ_PILE, 23, 20, 2, RES_WOOD);
  addObject(w, OBJ_PINE, 25, 21, 30);
  const i = spawnWorker(w, 0, 10, 20, DIR_E);
  give(w, 0, [i], [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 10], collect(RES_WOOD), [D_MOVE, DIR_N, 0, 0, LIMIT_TILES, 2], STAY]);
  runUntil(w, () => w.workers.step[i] === 2, 600);
  assert.equal(w.workers.loadAmount[i], LOAD_MAX, 'a full load: the pile, then the tree');
  assert.equal(w.objects.amount[w.objectAtTile[21 * w.width + 25]], 27);
});

test('nothing of it left in the area: with something in its arms the round ends and it walks home with it', () => {
  const w = homeWorld();
  addObject(w, OBJ_PINE, 24, 20, 3); // three units only
  const i = spawnWorker(w, 0, 10, 20, DIR_E);
  give(w, 0, [i], [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 10], collect(RES_WOOD), [D_MOVE, DIR_N, 0, 0, LIMIT_TILES, 5], STAY]);
  runUntil(w, () => w.workers.loadAmount[i] === 3, 400);
  runUntil(w, () => w.workers.homeWhy[i] === HOME_ROUND, 30);
  assert.equal(w.workers.stuckTimer[i], 0, 'not stuck: it found something');
  runUntil(w, () => w.stock[RES_WOOD] === 3, 300);
  assert.ok(Math.abs(w.workers.x[i] - 10) <= 2, 'unloaded at home');
  assert.ok(w.workers.y[i] >= 19, 'the rest of the list was skipped');
});

test('nothing in the area and nothing in its arms: found nothing, marked stuck, it waits before the next round', () => {
  const w = homeWorld();
  const i = spawnWorker(w, 0, 10, 20, DIR_E);
  give(w, 0, [i], [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 4], collect(RES_WOOD)]);
  runUntil(w, () => w.workers.homeWhy[i] === HOME_GAVE_UP, 100);
  assert.equal(w.workers.stuckTimer[i] > STUCK_SHOW - 5, true, 'marked stuck');
  runUntil(w, () => w.workers.action[i] === ACT_ROUND_WAIT, 100);
  assert.equal(w.workers.homeWhy[i], HOME_RETRY);
  // Every resource with nothing about: the same, at once (stone, ore, sulfur, food, iron, shot).
  for (const res of [RES_STONE, RES_IRON_ORE, RES_SULFUR, RES_FOOD, RES_IRON, RES_SHOT]) {
    const v = homeWorld();
    const j = spawnWorker(v, 0, 10, 20, DIR_E);
    give(v, 0, [j], [collect(res), STAY]);
    run(v, 2);
    assert.ok(v.workers.stuckTimer[j] > 0, `resource ${res}: found nothing`);
    assert.ok([HOME_GAVE_UP, HOME_RETRY].includes(v.workers.homeWhy[j]));
    assert.equal(v.workers.x[j], 10, 'it does not walk on looking');
  }
  // Food and stone within the area are fetched, a boulder and a crop.
  for (const [res, type] of [[RES_FOOD, OBJ_CROP], [RES_STONE, OBJ_BOULDER]]) {
    const v = homeWorld();
    addObject(v, type, 15, 22);
    const j = spawnWorker(v, 0, 10, 20, DIR_E);
    give(v, 0, [j], [collect(res), STAY]);
    runUntil(v, () => v.workers.loadAmount[j] === LOAD_MAX, 400);
  }
});

test('a worker that arrives with a wrong load puts it down, then fills its load; with nothing about it found nothing', () => {
  const w = flatWorld(); // no castle: given a scroll it starts where it stands, with what it carries
  addObject(w, OBJ_PINE, 14, 20, 30);
  const i = spawnWorker(w, 0, 10, 20, DIR_E);
  w.workers.loadRes[i] = RES_STONE; w.workers.loadAmount[i] = 2;
  give(w, 0, [i], [collect(RES_WOOD), STAY]);
  runUntil(w, () => w.workers.loadRes[i] === RES_WOOD && w.workers.loadAmount[i] === LOAD_MAX, 400);
  assert.equal(w.objects.type[w.objectAtTile[20 * w.width + 10]], OBJ_PILE, 'the stone lies where it stood');
  const v = flatWorld();
  const j = spawnWorker(v, 0, 10, 20, DIR_E);
  v.workers.loadRes[j] = RES_STONE; v.workers.loadAmount[j] = 2;
  give(v, 0, [j], [collect(RES_WOOD), STAY]);
  runUntil(v, () => v.workers.stuckTimer[j] > 0, 40);
  assert.equal(v.workers.loadAmount[j], 0, 'put down first');
  assert.ok(DIR_N >= 0 && DIR_S >= 0 && HOME_NONE === 0 && ROUND_RETRY_TICKS > 0 && RES > 0);
});
