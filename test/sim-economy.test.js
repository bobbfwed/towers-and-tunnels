// Milestone 3, part one: the gate's scroll for workers with no job (jobs and rounds), the area around a
// worker, a wrong load put down, the ore and sulfur within reach on the generated map, and food
// for new workers. Small hand-built worlds unless said otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, IRON_ORE, STONE, OBJ_PINE, OBJ_LEAF_TREE, OBJ_STUMP, DIR_N, DIR_E, DIR_S,
  RES_WOOD, RES_STONE, RES_IRON_ORE, RES_FOOD, RESOURCES, LOAD_MAX, LIMIT_NONE, LIMIT_TICKS,
  LIMIT_TILES, SENSE_RADIUS, SENSE_LEVELS, DIR_DX, DIR_DY, BEDROCK, SULFUR,
  OBJ_CROP, OBJ_BUSH, OBJ_BOULDER, OBJECT_TYPES, GATHER_TICKS,
} from '../src/sim/constants.js';
import { D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_TAKE, D_DROP, D_REPEAT, D_DIG } from '../src/sim/directive-table.js';
import { DIG_DOWN, DIG_LEVEL, W_DIG, RES_SULFUR } from '../src/sim/constants.js';
import { createWorld, finishBulk, setCell, addObject, objectAt, addStore, fullChecksum } from '../src/sim/world.js';
import { spawnWorker, workerHandle, SCROLL_NONE, SEEK_OBJECT, SEEK_CELL, SEEK_STORE, HOME_ROUND, HOME_NONE, HOME_JOBLESS, ACT_GATHER, ACT_GATHER_CELL } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { findScroll } from '../src/sim/scrolls.js';
import { generateMap, HOME_LAYOUT, turnDir } from '../src/sim/mapgen.js';
import { sensedTarget } from '../src/sim/roster.js';
import { compassDir } from '../src/sim/directives.js';

const GROUND = 10;
const FEET = GROUND + 1;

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

function castle(w, p, gx, gy) {
  w.castles.push({ x: gx - 3, y: gy, gateX: gx, gateY: gy, owner: p });
  addStore(w, p, gx, gy);
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

function runUntil(w, cond, limit = 4000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}

const move = (dir, kind = LIMIT_NONE, limit = 0) => [D_MOVE, dir, 0, 0, kind, limit];
const home = () => [D_HOME, 0, 0, 0, 0, 0];
const wait = (ticks) => [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks];
const collect = (res) => [D_COLLECT, res, 0, 0, 0, 0];
const take = (res) => [D_TAKE, res, 0, 0, 0, 0];
const drop = () => [D_DROP, 0, 0, 0, 0, 0];

/** Creates a scroll for player p and returns its id. */
function scroll(w, main, done = [], p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main, stuck: [], done } }));
  return w.lastScrollId;
}

function assign(w, workers, id, p = 0) {
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id }));
}

// ---------------------------------------------------------------------------------------------
// 1. The gate's scroll is for workers with no job (jobs and rounds, 2026-12-04: a finished
//    worker no longer takes the gate's scroll; it keeps its job and starts its next round)
// ---------------------------------------------------------------------------------------------

test('a finished worker keeps its job: home, then the same scroll again, not the gate\'s', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const a = scroll(w, [move(DIR_E, LIMIT_TILES, 3)], [wait(5)]);
  const gate = scroll(w, [move(DIR_S, LIMIT_TILES, 2), wait(5000)]);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: gate }));
  const i = spawnWorker(w, 0, 6, 8, DIR_N);
  assign(w, i, a);
  const ws = w.workers;
  runUntil(w, () => ws.homeWhy[i] === HOME_ROUND);
  assert.equal(ws.x[i], 9, 'it did its own list and its "when complete" first');
  runUntil(w, () => ws.homeWhy[i] === HOME_NONE);
  assert.equal(ws.scroll[i], findScroll(w, 0, a), 'still its own job');
  assert.equal(ws.step[i], 0);
  assert.equal(w.scrolls[findScroll(w, 0, gate)].followers, 0);
});

test('a worker with no scroll walks home first, then takes the gate\'s scroll there', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const gate = scroll(w, [wait(5000)]);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: gate }));
  const i = spawnWorker(w, 0, 20, 8, DIR_N);
  assign(w, i, -1);
  const ws = w.workers;
  assert.equal(ws.homeward[i], 1, 'on its way home');
  assert.equal(ws.homeWhy[i], HOME_JOBLESS);
  runUntil(w, () => ws.scroll[i] === findScroll(w, 0, gate));
  assert.equal(ws.x[i], 7, 'it walked home, then took the gate scroll');
  assert.equal(ws.idle[i], 0);
  assert.equal(ws.homeward[i], 0);
});

test('every round starts at home: a round does not walk on from where the last one ended', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const id = scroll(w, [move(DIR_E, LIMIT_TILES, 4)], [move(DIR_N, LIMIT_TILES, 1)]);
  const i = spawnWorker(w, 0, 6, 8, DIR_N);
  assign(w, i, id);
  const ws = w.workers;
  let rounds = 0, last = ws.list[i], maxX = 0;
  for (let t = 0; t < 600; t++) {
    stepWorld(w);
    if (ws.list[i] === 0 && last === 2) rounds++;  // from "when complete" back to the main list
    last = ws.list[i];
    maxX = Math.max(maxX, ws.x[i]);
  }
  assert.ok(rounds >= 2, `started again ${rounds} times`);
  assert.equal(ws.scroll[i], findScroll(w, 0, id));
  assert.ok(maxX <= 11, `every round within four tiles of home (${maxX})`);
});

test('with no gate scroll a worker with no job waits at home, idle, and takes the gate scroll once set', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 12, 8, DIR_N);
  assign(w, i, -1);
  const ws = w.workers;
  runUntil(w, () => ws.idle[i] === 1);
  assert.equal(ws.x[i], 7, 'at home');
  run(w, 50);
  assert.equal(ws.idle[i], 1, 'waits');
  assert.equal(ws.x[i], 7);
  const gate = scroll(w, [move(DIR_S, LIMIT_TILES, 3), wait(5000)]);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: gate }));
  stepWorld(w);
  assert.equal(ws.idle[i], 0);
  assert.equal(ws.scroll[i], findScroll(w, 0, gate), 'started it');
  runUntil(w, () => ws.step[i] === 1);
  assert.equal(ws.y[i], 11);
});

test('a worker with no scroll takes the gate scroll at home; halted workers are left alone, ordered-home ones keep their job', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const gate = scroll(w, [wait(5000)]);
  const other = scroll(w, [move(DIR_E)]);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: gate }));
  const a = spawnWorker(w, 0, 20, 8, DIR_N);
  const b = spawnWorker(w, 0, 20, 12, DIR_N);
  const c = spawnWorker(w, 0, 20, 16, DIR_N);
  assign(w, [a, b, c], -1);
  assign(w, c, other);
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'halt', workers: [workerHandle(w, b)] }));
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'home', workers: [workerHandle(w, c)] }));
  const ws = w.workers;
  runUntil(w, () => ws.scroll[a] === findScroll(w, 0, gate));
  assert.ok(Math.abs(ws.x[a] - 5) <= 2, 'no scroll: home, then the gate scroll');
  assert.equal(ws.scroll[b], SCROLL_NONE, 'halted: left as it is');
  assert.equal(ws.halted[b], 1);
  assert.equal(ws.x[b], 20);
  // 0.1.01: sent home it is not halted there; its round starts again (it kept its scroll).
  let nearest = 99;
  runUntil(w, () => { nearest = Math.min(nearest, Math.abs(ws.x[c] - 5)); return nearest <= 2 && ws.homeWhy[c] === HOME_NONE; });
  assert.equal(ws.scroll[c], findScroll(w, 0, other), 'its scroll kept');
  assert.equal(ws.halted[c], 0);
});

// ---------------------------------------------------------------------------------------------
// 1b. The area around a worker
// ---------------------------------------------------------------------------------------------

// 0.1.01: Collect looks only within the area of where it begins (the owner: "If nothing is in the
// radius of where they are, they return immediately"); the walk is a Move of 6 tiles (it was a Move
// with no limit, Collect walking on until it noticed the tree), and with the tree used up the round
// ends (no castle here: the next round starts where it stands, east again).
test('a walk that ends four tiles beside a tree turns in, gathers, and with nothing left ends its round', () => {
  const w = flatWorld();
  const tree = addObject(w, OBJ_PINE, 15, 6, 3);
  const i = spawnWorker(w, 0, 3, 10, DIR_N);
  assign(w, i, scroll(w, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 6], collect(RES_WOOD), wait(5000)]));
  const ws = w.workers;
  const seen = { kind: 0, x: 0, y: 0, z: 0 };
  let noticedAt = -1;
  runUntil(w, () => {
    if (noticedAt < 0 && sensedTarget(w, i, seen)) noticedAt = ws.x[i];
    return ws.action[i] !== 0;
  });
  assert.equal(noticedAt, 15 - SENSE_RADIUS, 'noticed at the edge of the area');
  assert.deepEqual([seen.kind, seen.x, seen.y], [SEEK_OBJECT, 15, 6]);
  assert.ok(Math.abs(ws.x[i] - 15) <= 1 && Math.abs(ws.y[i] - 6) <= 1, 'gathering beside the tree');
  assert.equal(ws.dir[i], DIR_E, 'its facing never changed');
  runUntil(w, () => w.objects.type[tree] === OBJ_STUMP);
  const y = ws.y[i], x = ws.x[i];
  run(w, 3 * 10 + 2);
  assert.equal(ws.loadAmount[i], 3);
  assert.ok(ws.x[i] >= x + 3 && ws.y[i] === y, 'then on east, the way it faced');
});

test('a tree outside the area is missed; of two, the nearest is taken', () => {
  const w = flatWorld();
  const far = addObject(w, OBJ_PINE, 15, 10 - SENSE_RADIUS - 1, 30);
  const i = spawnWorker(w, 0, 3, 10, DIR_E);
  assign(w, i, scroll(w, [move(DIR_E), collect(RES_WOOD)]));
  run(w, 300);
  assert.equal(w.objects.amount[far], 30, 'seven tiles to the side: missed');
  assert.equal(w.workers.y[i], 10);
  const v = flatWorld();
  const a = addObject(v, OBJ_PINE, 11, 7, 30);  // 6 tiles away from (5, 10)
  const b = addObject(v, OBJ_PINE, 10, 14, 30); // 5 tiles away
  const j = spawnWorker(v, 0, 5, 10, DIR_E);
  assign(v, j, scroll(v, [move(DIR_E), collect(RES_WOOD), wait(5000)]));
  runUntil(v, () => v.workers.loadAmount[j] === LOAD_MAX);
  assert.equal(v.objects.amount[b], 25, 'the nearer one');
  assert.equal(v.objects.amount[a], 30);
});

test('a store four tiles off the line is used by Drop and by Take', () => {
  const w = flatWorld();
  castle(w, 0, 20, 6);
  w.stock[RES_WOOD] = 10;
  const a = spawnWorker(w, 0, 3, 10, DIR_E);
  w.workers.loadRes[a] = RES_STONE; w.workers.loadAmount[a] = 3;
  assign(w, a, scroll(w, [move(DIR_E), drop(), wait(5000)]));
  const b = spawnWorker(w, 0, 3, 11, DIR_E);
  assign(w, b, scroll(w, [move(DIR_E), take(RES_WOOD), wait(5000)]));
  const ws = w.workers;
  runUntil(w, () => ws.step[a] === 2 && ws.step[b] === 2);
  assert.equal(w.stock[RES_STONE], 3, 'dropped at the store');
  assert.equal(ws.loadAmount[b], LOAD_MAX, 'taken at the store');
  assert.equal(w.stock[RES_WOOD], 5);
  assert.ok(ws.x[a] <= 22 && ws.y[a] <= 8);
});

/** A world with a trench along x = 20..22, its floor at level 4 (feet at 5). */
function trenchWorld() {
  const w = flatWorld();
  setHeights(w, 20, 0, 22, 31, 4);
  return w;
}

test('known ore open to the air in a trench wall is noticed and gathered; ore behind rock is not', () => {
  const w = trenchWorld();
  setCell(w, 19, 14, 6, IRON_ORE);     // in the west wall, its east side open to the trench
  setCell(w, 18, 22, 6, IRON_ORE);     // one tile into the wall, behind dirt: hidden
  const i = spawnWorker(w, 0, 21, 2, DIR_N);
  assert.equal(w.workers.z[i], 5);
  assign(w, i, scroll(w, [[D_MOVE, DIR_S, 0, 0, LIMIT_TILES, 8], collect(RES_IRON_ORE), wait(3000)]));
  const ws = w.workers;
  const seen = { kind: 0, x: 0, y: 0, z: 0 };
  let noticed = null;
  runUntil(w, () => {
    if (!noticed && sensedTarget(w, i, seen)) noticed = { ...seen };
    return ws.loadAmount[i] === LOAD_MAX;
  });
  assert.deepEqual([noticed.kind, noticed.x, noticed.y, noticed.z], [SEEK_CELL, 19, 14, 6]);
  assert.equal(ws.x[i], 20, 'it walked over to the wall');
  assert.equal(w.cells[(14 * w.width + 19) * LEVELS + 6], AIR, 'and took the ore');
  // A second worker with only hidden ore around walks on past it.
  // A second worker that stops beside hidden ore only: nothing noticed, nothing taken, and (0.1.01)
  // it found nothing: marked stuck, it does not walk on looking.
  const v = trenchWorld();
  setCell(v, 18, 14, 6, IRON_ORE);
  const j = spawnWorker(v, 0, 21, 2, DIR_N);
  assign(v, j, scroll(v, [[D_MOVE, DIR_S, 0, 0, LIMIT_TILES, 12], collect(RES_IRON_ORE)]));
  let ever = false, stuck = false;
  for (let t = 0; t < 400; t++) {
    stepWorld(v);
    if (v.workers.seekKind[j] !== 0) ever = true;
    if (v.workers.stuckTimer[j] > 0) stuck = true;
  }
  assert.equal(ever, false, 'never noticed');
  assert.equal(v.workers.loadAmount[j], 0);
  assert.equal(stuck, true, 'found nothing: marked stuck');
});

test('something across a cliff leaves the worker stuck (it finds no way round)', () => {
  const w = flatWorld();
  setHeights(w, 8, 2, 12, 6, GROUND + 3);   // a plateau three levels up
  const tree = addObject(w, OBJ_PINE, 10, 6, 30);
  const i = spawnWorker(w, 0, 3, 10, DIR_E);
  assign(w, i, scroll(w, [move(DIR_E), collect(RES_WOOD)]));
  const ws = w.workers;
  let stuck = 0;
  for (let t = 0; t < 600; t++) { stepWorld(w); if (ws.stuckTimer[i] > 0) stuck++; }
  assert.ok(stuck > 0, 'marked stuck');
  assert.equal(w.objects.amount[tree], 30, 'and never got there');
  assert.ok(SENSE_LEVELS >= 3);
});

test('the area: the same seed gives the same result twice', () => {
  const runOnce = () => {
    const w = generateMap({ seed: 3, width: 160, height: 160 });
    w.rules = { ...w.rules, workerCap: 40, spawnTicks: 10 };
    for (const c of w.castles) {
      const p = c.owner;
      // (0.1.01: the walk to the home wood is its ready-made route from world.supplies, in tiles;
      // the old diagonal walk no longer ends near the wood on the new map.)
      const wood = w.supplies.find((sp) => sp.kind === 'home' && sp.castle === w.castles.indexOf(c) && sp.res === RES_WOOD);
      assert.ok(wood && wood.route.length > 0, 'the home wood has a route');
      const walk = wood.route.map(([dir, tiles]) => [D_MOVE, dir, 0, 0, LIMIT_TILES, tiles]);
      const id = scroll(w, [...walk, collect(RES_WOOD), home(), drop(), [D_REPEAT, 0, 0, 0, 0, 0]], [], p);
      assert.ok(applyCommand(w, { t: 'gate', p, id }));
    }
    run(w, 1500);
    return { sum: stateChecksum(w), stock: [...w.stock] };
  };
  const a = runOnce(), b = runOnce();
  assert.equal(a.sum, b.sum);
  assert.deepEqual(a.stock, b.stock);
  assert.ok(a.stock[RES_WOOD] > 0, 'wood came in');
});

// ---------------------------------------------------------------------------------------------
// 1c. The generated map: iron ore and sulfur within reach of a ramp from the gate
// ---------------------------------------------------------------------------------------------

/** The shortest ramp down (walking up to 4 tiles first) from castle c's gate that reaches mat. */
function rampTo(w, c, mat) {
  const W = w.width;
  const at = (x, y, z) => (x < 0 || y < 0 || x >= W || y >= w.height ? BEDROCK : w.cells[(y * W + x) * LEVELS + z]);
  let best = 99;
  for (let d = 0; d < 8; d++) {
    for (let walk = 0; walk <= 4; walk++) {
      const sx = c.gateX + DIR_DX[d] * walk, sy = c.gateY + DIR_DY[d] * walk;
      const z0 = w.top[sy * W + sx] + 1;
      for (let k = 1; k <= 30 && k + walk < best; k++) {
        const x = sx + DIR_DX[d] * k, y = sy + DIR_DY[d] * k, f = z0 - k;
        if (f < 2) break;
        let hit = at(x, y, f + 2) === mat;
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
          if (at(x + dx, y + dy, f) === mat || at(x + dx, y + dy, f + 1) === mat) hit = true;
        }
        if (hit) { best = k + walk; break; }
      }
    }
  }
  return best;
}

// 0.1.01 (the owner: no sulfur at home any more, and the ravine is no longer at fixed columns): the
// iron half follows the home ore's ready-made job (world.supplies' route, then the ramp and gallery
// of HOME_LAYOUT.jobs.ore, turned for the castle) for both castles; the sulfur half checks that a
// worker beside a sulfur place further out collects from it without digging (map contract: ore and
// sulfur places are mounds whose core a worker beside them reaches).
test('on the generated map the home ore is reached by its ramp, for both castles; a sulfur place further out can be collected from', () => {
  for (const seed of [1, 2, 3, 4]) {
    const w = generateMap({ seed, width: 160, height: 160 });
    w.rules = { ...w.rules, keepWorkers: 0 };
    const job = HOME_LAYOUT.jobs.ore;
    const miners = w.castles.map((c, k) => {
      const ore = w.supplies.find((sp) => sp.kind === 'home' && sp.castle === k && sp.res === RES_IRON_ORE);
      assert.ok(ore && ore.route.length > 0, `seed ${seed}, castle ${k}: the home ore has a route`);
      const dig = turnDir(job.dig, c.turn);
      const i = spawnWorker(w, c.owner, c.gateX, c.gateY, DIR_N);
      assign(w, i, scroll(w, [...ore.route.map(([d, n]) => [D_MOVE, d, 0, 0, LIMIT_TILES, n]),
        [D_DIG, dig, DIG_DOWN, 0, LIMIT_TILES, job.ramp], [D_DIG, dig, DIG_LEVEL, IRON_ORE, LIMIT_TILES, job.gallery],
        collect(RES_IRON_ORE)], [], c.owner), c.owner);
      return i;
    });
    run(w, 4000);
    for (const [k, i] of miners.entries()) {
      assert.ok(w.stock[w.castles[k].owner * RESOURCES.length + RES_IRON_ORE] >= LOAD_MAX ||
        (w.workers.loadRes[i] === RES_IRON_ORE && w.workers.loadAmount[i] === LOAD_MAX),
        `seed ${seed}, castle ${k}: a load of iron ore from home`);
    }
    // Sulfur: a worker of a player with no castle (its round starts where it stands) put beside
    // each castle's sulfur place gathers a full load there, without digging.
    for (const sp of w.supplies.filter((x) => x.place === 'sulfur' && x.kind === 'rich')) {
      let spot = null;
      for (let r = 0; r <= 8 && !spot; r++) {
        for (let dy = -r; dy <= r && !spot; dy++) {
          for (let dx = -r; dx <= r && !spot; dx++) {
            const x = sp.x + dx, y = sp.y + dy, z = w.top[y * w.width + x] + 1;
            for (const [ex, ey] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
              const b = ((y + ey) * w.width + x + ex) * LEVELS;
              if (w.cells[b + z] === SULFUR || w.cells[b + z + 1] === SULFUR) { spot = [x, y]; break; }
            }
          }
        }
      }
      assert.ok(spot, `seed ${seed}: a place to stand beside the sulfur of castle ${sp.castle}`);
      const i = spawnWorker(w, 5, spot[0], spot[1], DIR_N);
      assign(w, i, scroll(w, [collect(RES_SULFUR), wait(5000)], [], 5), 5);
      run(w, 200);
      assert.equal(w.workers.loadRes[i], RES_SULFUR, `seed ${seed}: sulfur of castle ${sp.castle}`);
      assert.equal(w.workers.loadAmount[i], LOAD_MAX);
      assert.equal(w.workers.state[i] !== W_DIG, true);
    }
  }
  assert.ok(typeof rampTo === 'function' && STONE > 0 && AIR === 0);
});

// ---------------------------------------------------------------------------------------------
// 2. Food makes workers
// ---------------------------------------------------------------------------------------------

test('with a food cost a castle lets a worker out only for that much food, and takes it', () => {
  const w = flatWorld();
  castle(w, 0, 10, 8);
  w.rules = { spawnTicks: 40, workerCap: 10, workerFood: 5, startStock: [0, 0, 0, 12, 0, 0] };
  stepWorld(w);
  assert.equal(w.stock[RES_FOOD], 12, 'the start stock is given on the first tick');
  run(w, 39);
  assert.equal(w.workers.alive, 1);
  assert.equal(w.stock[RES_FOOD], 7, 'food is taken per worker');
  run(w, 40);
  assert.equal(w.workers.alive, 2);
  assert.equal(w.stock[RES_FOOD], 2);
  run(w, 200);
  assert.equal(w.workers.alive, 2, 'no food, no worker');
  w.stock[RES_FOOD] = 5;
  run(w, 40);
  assert.equal(w.workers.alive, 3);
  // The default costs nothing.
  const v = flatWorld();
  castle(v, 0, 10, 8);
  v.rules.workerCap = 2;
  run(v, 80);
  assert.equal(v.workers.alive, 2);
  assert.equal(RESOURCES.length, 8); // milestone 5b: shot and fire pots
  assert.equal(RESOURCES[5].name, 'iron');
  assert.ok(DIR_S && OBJ_LEAF_TREE && STONE && SEEK_STORE && objectAt && RES_IRON_ORE >= 0);
});

// ---------------------------------------------------------------------------------------------
// Economy that lasts (2026-12-05): crops and bushes grow back, Collect never takes the floor
// beside, each further worker costs more food (boulders' stone: test/sim-mapgen.test.js)
// ---------------------------------------------------------------------------------------------

test('a crop gathered empty stays, is neither taken nor noticed while empty, and grows back to full', () => {
  const w = flatWorld();
  const crop = addObject(w, OBJ_CROP, 11, 8, 2);
  const tree = addObject(w, OBJ_PINE, 30, 20, 1);
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  assign(w, i, scroll(w, [collect(RES_FOOD), wait(5000)]));
  run(w, GATHER_TICKS * 2 + 2);
  const ws = w.workers, o = w.objects;
  assert.equal(ws.loadAmount[i], 2, 'it took both units');
  assert.equal(o.type[crop], OBJ_CROP, 'the empty crop is still there');
  assert.equal(o.amount[crop], 0);
  assert.equal(objectAt(w, 11, 8), crop);
  // Another worker beside the empty crop: not in reach, not noticed; it walks on.
  const j = spawnWorker(w, 0, 12, 9, DIR_S);
  assign(w, j, scroll(w, [collect(RES_FOOD)]));
  let noticed = false;
  for (let t = 0; t < 100; t++) { stepWorld(w); if (ws.seekKind[j] !== 0 || ws.action[j] === ACT_GATHER) noticed = true; }
  assert.equal(noticed, false, 'an empty crop is ignored');
  // (0.1.01: having found nothing it no longer walks away but retries from where it stands; it is
  // halted so that it does not take the units that grow back below.)
  assert.ok(applyCommand(w, { t: 'quick', p: 0, workers: [workerHandle(w, j)], order: 'halt' }));
  // It grows a unit every `regrow` ticks of the world's clock, up to its fresh amount, and the
  // incremental checksum keeps up.
  const every = OBJECT_TYPES[OBJ_CROP].regrow;
  assert.ok(every > 0 && OBJECT_TYPES[OBJ_BUSH].regrow > 0, 'crops and bushes regrow');
  assert.equal(OBJECT_TYPES[OBJ_PINE].regrow, 0, 'trees do not');
  assert.equal(OBJECT_TYPES[OBJ_BOULDER].regrow, 0, 'boulders do not');
  while (w.tick % every !== every - 1) stepWorld(w);
  assert.equal(o.amount[crop], 0);
  stepWorld(w);
  assert.equal(o.amount[crop], 1, 'one unit at the next multiple of the period');
  run(w, every * 20);
  assert.equal(o.amount[crop], OBJECT_TYPES[OBJ_CROP].amount, 'never beyond its fresh amount');
  assert.equal(w.checksum, fullChecksum(w));
  // A tree that is used up still becomes a stump, and stumps do not grow.
  const k = spawnWorker(w, 0, 29, 20, DIR_N);
  assign(w, k, scroll(w, [collect(RES_WOOD), wait(5000)]));
  run(w, GATHER_TICKS + 2);
  assert.equal(o.type[tree], OBJ_STUMP);
  run(w, every * 2);
  assert.equal(o.amount[tree], 0);
});

test('Collect never takes the floor of the tile beside it, and stone open only on top is not noticed', () => {
  const w = flatWorld();
  setCell(w, 11, 8, GROUND, STONE);      // the ground of the next tile east: open only on top
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  assign(w, i, scroll(w, [collect(RES_STONE), wait(5000)]));
  stepWorld(w);
  assert.notEqual(w.workers.action[i], ACT_GATHER_CELL, 'not in reach');
  // Stone at the surface two tiles off a walk (known: the walker sees two cells around it).
  const v = flatWorld();
  setCell(v, 20, 10, GROUND, STONE);
  const j = spawnWorker(v, 0, 18, 2, DIR_S);
  assign(v, j, scroll(v, [move(DIR_S), collect(RES_STONE)]));
  let ever = false;
  for (let t = 0; t < 400; t++) { stepWorld(v); if (v.workers.seekKind[j] !== 0) ever = true; }
  assert.equal(ever, false, 'never noticed');
  assert.equal(v.cells[(10 * v.width + 20) * LEVELS + GROUND], STONE, 'and never taken: no pit');
  // Stone in the wall beside its feet is still in reach.
  const u = flatWorld();
  setHeight(u, 11, 8, GROUND + 1);
  setCell(u, 11, 8, FEET, STONE);
  const k = spawnWorker(u, 0, 10, 8, DIR_N);
  assign(u, k, scroll(u, [collect(RES_STONE), wait(5000)]));
  stepWorld(u);
  assert.notEqual(u.workers.action[k], 0, 'the wall beside its feet');
});

test('with a food step each further worker costs more: workerFood + workerFoodStep x live workers', () => {
  const w = flatWorld();
  castle(w, 0, 10, 8);
  w.rules = { spawnTicks: 40, workerCap: 10, workerFood: 5, workerFoodStep: 2, startStock: [0, 0, 0, 100, 0, 0] };
  run(w, 40);
  assert.equal(w.workers.alive, 1);
  assert.equal(w.stock[RES_FOOD], 95, 'the first: 5 + 2 x 0');
  run(w, 40);
  assert.equal(w.stock[RES_FOOD], 88, 'the second: 5 + 2 x 1');
  run(w, 40);
  assert.equal(w.stock[RES_FOOD], 79, 'the third: 5 + 2 x 2');
  w.stock[RES_FOOD] = 10;
  run(w, 40);
  assert.equal(w.workers.alive, 3, 'the fourth would cost 11: none comes out');
  // The step is part of the state's checksum only when it is set.
  const a = flatWorld(), b = flatWorld();
  b.rules = { ...b.rules, workerFoodStep: 0 };
  assert.equal(stateChecksum(a), stateChecksum(b));
  b.rules.workerFoodStep = 1;
  assert.notEqual(stateChecksum(a), stateChecksum(b));
});
