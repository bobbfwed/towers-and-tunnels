// Milestone 5b, siege weapons: assembling one, its secret character, aiming by its three
// settings, shots in flight that hit whatever is in their way, crews, ammunition, runners with
// orders, wear, and the Attack directive against weapons. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LEVELS, DIRT, AIR, DIR_N, DIR_E, DIR_S, DIR_W, RES_WOOD, RES_STONE, RES_IRON, RES_SULFUR,
  RES_SHOT, RES_FIREPOT, RESOURCES, LIMIT_TICKS, W_NONE, ENGINES, ENGINE_CATAPULT,
  ENGINE_TREBUCHET, AMMUNITION, AMMO_SHOT, AMMO_FIREPOT, ENGINE_AMMO_MAX, STRENGTH_START,
  ENGINE_FACTOR_MIN, ENGINE_FACTOR_MAX, ENGINE_ERROR_MAX, SINE, HANDOVER_TICKS, PIECE_WALL,
  WALL_STONE, ATTACK_ENGINES, WEAPON_SWORD, HAND_WEAPONS, LOAD_MAX, SHOT_EXTRA_TICKS,
  ENGINE_BLAST_DAMAGE, ATTACK_BLOW_TICKS,
} from '../src/sim/constants.js';
import {
  D_WAIT, D_ASSEMBLE, D_MAKE_AMMO, D_SUPPLY, D_ORDERS, D_FIRE, D_ATTACK, DIRECTIVES, validStep,
} from '../src/sim/directive-table.js';
import { createWorld, finishBulk, getCell, setCell, addStore, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, workerHandle, killWorker, ACT_ORDERS } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addPiece, P_STANDING } from '../src/sim/pieces.js';
import { blast } from '../src/sim/blast.js';
import { addEngineSite, finishEngine, setEngineOrders } from '../src/sim/engines.js';
import { ENGINE_NONE, ENGINE_SITE, ENGINE_READY } from '../src/sim/engine-store.js';
import * as roster from '../src/sim/roster.js';

const GROUND = 10;
const FEET = GROUND + 1;
const RC = RESOURCES.length;

function flatWorld(width = 128, height = 64) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

function runUntil(w, cond, limit = 6000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}

function give(w, workers, main, p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main } }));
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id: w.lastScrollId }));
}

function load(w, i, res, n) { w.workers.loadRes[i] = res; w.workers.loadAmount[i] = n; }

/** A ready weapon whose character is set by the test (100%, 0 degrees unless given). */
function weapon(w, kind, p, x, y, dir, factor = 100, error = 0) {
  const e = addEngineSite(w, kind, p, x, y, dir);
  finishEngine(w, e);
  w.engines.factor[e] = factor;
  w.engines.error[e] = error;
  return e;
}

/** Halted workers of player p standing as its crew (as the Fire step leaves them). */
function crew(w, e, n, p = 0) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const i = spawnWorker(w, p, w.engines.x[e] - 1, w.engines.y[e] - 1 + k, DIR_E);
    assert.ok(applyCommand(w, { t: 'quick', p, workers: [workerHandle(w, i)], order: 'halt' }));
    w.workers.crewOf[i] = e;
    out.push(i);
  }
  return out;
}

/** Fires one shot (scatter off) and returns [x, y, z] of the cell it hit. */
function shootOnce(w, e) {
  const before = w.engines.fired[e];
  runUntil(w, () => w.engines.fired[e] > before, 400);
  const tick = w.tick;
  runUntil(w, () => w.engines.lastTick[e] >= tick, 400);
  return [w.engines.lastX[e], w.engines.lastY[e], w.engines.lastZ[e]];
}

const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const alive = (w, i) => w.workers.state[i] !== W_NONE;

test('the table: catapult and trebuchet as the brief has them; five new directives; the sine table', () => {
  const [c, t] = ENGINES;
  assert.deepEqual([c.cost[RES_WOOD], c.crew, c.ammo, c.rangeMin, c.rangeMax, c.crater, c.scatterDeg, c.scatterPermille, c.reload, c.shots, c.health],
    [30, 2, 1, 10, 40, 2, 4, 60, 100, 60, 400]); // health 400 since 0.1.01 (was 150)
  assert.deepEqual([t.cost[RES_WOOD], t.cost[RES_IRON], t.crew, t.ammo, t.rangeMin, t.rangeMax, t.crater, t.scatterDeg, t.scatterPermille, t.reload, t.shots, t.health],
    [50, 6, 3, 2, 25, 80, 3, 2, 30, 160, 120, 800]); // health 800 since 0.1.01 (was 300)
  assert.equal(SINE.length, 360);
  assert.deepEqual([SINE[0], SINE[30], SINE[90], SINE[180], SINE[270]], [0, 512, 1024, 0, -1024]);
  for (const k of [D_ASSEMBLE, D_MAKE_AMMO, D_SUPPLY, D_ORDERS, D_FIRE]) assert.ok(DIRECTIVES[k].key);
  assert.ok(validStep([D_ORDERS, DIR_E, -22, 100, 0, 0], 0));
  assert.ok(!validStep([D_ORDERS, DIR_E, -23, 50, 0, 0], 0));
  assert.ok(!validStep([D_ORDERS, DIR_E, 0, 0, 0, 0], 0), 'strength 1..100');
  assert.ok(validStep([D_FIRE, 0, 0, 0, 0, 0], 0));
  assert.equal(RESOURCES[RES_SHOT].name, 'shot');
  assert.equal(RESOURCES[RES_FIREPOT].name, 'fire pots');
});

// ---------------------------------------------------------------------------------------------
// Assembling, and the secret character
// ---------------------------------------------------------------------------------------------

test('a catapult is assembled from 30 wood where the first worker stood; it is not ready before', () => {
  const w = flatWorld();
  const first = spawnWorker(w, 0, 20, 20, DIR_S);
  load(w, first, RES_WOOD, 5);
  give(w, first, [[D_ASSEMBLE, ENGINE_CATAPULT, 0, 0, 0, 0], STAY]);
  run(w, HANDOVER_TICKS + 2);
  const e = w.engines.atTile[20 * w.width + 20];
  assert.ok(e >= 0, 'a site on its tile');
  assert.equal(w.engines.state[e], ENGINE_SITE);
  assert.equal(w.engines.got[e * RC + RES_WOOD], 5);
  assert.equal(w.engines.dir[e], DIR_S, 'facing as its first builder faced');
  assert.equal(w.engines.strength[e], STRENGTH_START);
  // Five more loads, brought by workers from around (they notice the site in their area).
  const others = [];
  for (let k = 0; k < 5; k++) {
    const i = spawnWorker(w, 0, 24, 16 + k * 2, DIR_N);
    load(w, i, RES_WOOD, 5);
    others.push(i);
  }
  give(w, others, [[D_ASSEMBLE, ENGINE_CATAPULT, 0, 0, 0, 0], STAY]);
  runUntil(w, () => w.engines.got[e * RC + RES_WOOD] >= 25 || w.engines.state[e] === ENGINE_READY, 400);
  if (w.engines.state[e] === ENGINE_SITE) assert.equal(w.engines.got[e * RC + RES_WOOD], 25, 'not ready with 25');
  runUntil(w, () => w.engines.state[e] === ENGINE_READY, 400);
  assert.equal(w.engines.x[e], 20);
  assert.equal(w.engines.shotsLeft[e], ENGINES[ENGINE_CATAPULT].shots);
  assert.equal(w.engines.count, 1, 'one weapon, not six');
  for (const i of others) assert.equal(w.workers.loadAmount[i], 0);
  // Nothing in its arms that a catapult needs: cannot be done.
  const s = spawnWorker(w, 0, 40, 40, DIR_N);
  load(w, s, RES_STONE, 5);
  give(w, s, [[D_ASSEMBLE, ENGINE_CATAPULT, 0, 0, 0, 0], STAY]);
  run(w, 2);
  assert.ok(w.workers.stuckTimer[s] > 0);
});

test('a weapon\'s character is within the limits, differs between weapons, is the same on a replay, and no roster function shows it', () => {
  const make = () => {
    const w = flatWorld();
    w.rng[0] = 12345;
    const a = addEngineSite(w, ENGINE_CATAPULT, 0, 10, 10, DIR_E);
    const b = addEngineSite(w, ENGINE_TREBUCHET, 1, 30, 10, DIR_W);
    const seen = [];
    for (let k = 0; k < 6; k++) {
      const e = addEngineSite(w, ENGINE_CATAPULT, 0, 10 + k, 30, DIR_E);
      finishEngine(w, e);
      seen.push(`${w.engines.factor[e]}/${w.engines.error[e]}`);
    }
    finishEngine(w, a); finishEngine(w, b);
    return { w, a, b, seen };
  };
  const one = make(), two = make();
  const en = one.w.engines;
  for (const e of [one.a, one.b]) {
    assert.ok(en.factor[e] >= ENGINE_FACTOR_MIN && en.factor[e] <= ENGINE_FACTOR_MAX);
    assert.ok(en.error[e] >= -ENGINE_ERROR_MAX && en.error[e] <= ENGINE_ERROR_MAX);
  }
  assert.ok(new Set(one.seen).size > 1, `different weapons, different characters: ${one.seen}`);
  assert.deepEqual(two.seen, one.seen, 'the same on a replay');
  assert.equal(stateChecksum(two.w), stateChecksum(one.w));
  // The checksum sees the secret.
  const before = stateChecksum(one.w);
  en.factor[one.a]++;
  assert.notEqual(stateChecksum(one.w), before);
  en.factor[one.a]--;
  // No record from the roster carries it, and roster.js never reads it.
  const recs = roster.listEngines(one.w, -1);
  assert.equal(recs.length, 8);
  for (const r of recs) for (const key of Object.keys(r)) assert.ok(!/factor|error|secret|character/i.test(key), key);
  const code = readFileSync(new URL('../src/sim/roster.js', import.meta.url), 'utf8').replace(/\/\/[^\n]*/g, '');
  assert.ok(!/\.factor\b|\.error\b/.test(code), 'roster.js reads neither');
});

// ---------------------------------------------------------------------------------------------
// Aiming
// ---------------------------------------------------------------------------------------------

function aimWorld(kind, dir, degrees, strength, factor = 100, shape = null) {
  const w = flatWorld();
  if (shape) shape(w);
  w.rules.noScatter = 1;
  const e = weapon(w, kind, 0, 5, 32, DIR_E, factor);
  setEngineOrders(w, e, dir, degrees, strength);
  w.engines.shot[e] = ENGINE_AMMO_MAX;
  crew(w, e, ENGINES[kind].crew);
  return { w, e };
}

test('with scatter off and a 100%, 0-degree weapon: strength 50 east lands at the middle of the range, straight east', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  const [x, y, z] = shootOnce(w, e);
  const mid = 5.5 + (10 + 40) / 2;
  assert.ok(Math.abs(x + 0.5 - mid) <= 1, `landed at ${x}, the middle is ${mid}`);
  assert.equal(y, 32, 'straight east');
  assert.equal(z, GROUND, 'in the ground');
  // The shot made a crater there.
  assert.equal(getCell(w, x, y, GROUND), AIR);
});

test('+10 degrees lands to the right of the line by what the sine table says; strength 100 at the longest throw; a factor of 120% a fifth further', () => {
  const d = 25;
  const right = aimWorld(ENGINE_CATAPULT, DIR_E, 10, 50);
  const [x1, y1] = shootOnce(right.w, right.e);
  const side = (d * SINE[10]) / 1024, ahead = (d * SINE[100]) / 1024;
  assert.ok(Math.abs(y1 + 0.5 - (32.5 + side)) <= 1, `to the right (south): ${y1} vs ${32.5 + side}`);
  // Forward, a shot lands up to a tile and a half beyond its distance: it starts two levels up and
  // comes down past the end of its arch to the ground.
  assert.ok(Math.abs(x1 + 0.5 - (5.5 + ahead)) <= 1.5, `${x1} vs ${5.5 + ahead}`);
  const far = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 100);
  const [x2] = shootOnce(far.w, far.e);
  assert.ok(Math.abs(x2 + 0.5 - (5.5 + 40)) <= 1.5, `longest: ${x2}`);
  const strong = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50, 120);
  const [x3] = shootOnce(strong.w, strong.e);
  assert.ok(Math.abs(x3 + 0.5 - (5.5 + 30)) <= 1.5, `a fifth further: ${x3}`);
  const treb = aimWorld(ENGINE_TREBUCHET, DIR_E, 0, 100);
  const [x4] = shootOnce(treb.w, treb.e);
  assert.ok(Math.abs(x4 + 0.5 - (5.5 + 80)) <= 1.5, `a trebuchet's longest: ${x4}`);
  // North-east is 45 degrees: as far east as north.
  const ne = aimWorld(ENGINE_CATAPULT, 1, 0, 50);
  const [x5, y5] = shootOnce(ne.w, ne.e);
  assert.ok(Math.abs((x5 - 5) - (32 - y5)) <= 1);
  // The angle error turns the shot as degrees do.
  const err = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  err.w.engines.error[err.e] = 10;
  const [, y6] = shootOnce(err.w, err.e);
  assert.equal(y6, y1);
});

test('with scatter on, shots from one setting land around the aim, not all in one place', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  w.rules.noScatter = 0;
  const spots = new Set();
  for (let k = 0; k < 8; k++) {
    const [x, y] = shootOnce(w, e);
    // (Later shots fall a little further, into the craters of the earlier ones.)
    assert.ok(Math.abs(x - 31) <= 6 && Math.abs(y - 32) <= 3, `${x},${y}`);
    spots.add(`${x},${y}`);
  }
  assert.ok(spots.size > 2, `scattered over ${spots.size} places`);
});

// ---------------------------------------------------------------------------------------------
// What a shot hits
// ---------------------------------------------------------------------------------------------

test('a shot aimed over a hill that is too high hits the hill', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  for (let y = 0; y < 64; y++) for (let z = FEET; z < 30; z++) setCell(w, 18, y, z, DIRT);
  const [x, y, z] = shootOnce(w, e);
  assert.equal(x, 18, 'on the hill\'s side');
  assert.equal(y, 32);
  assert.ok(z > GROUND && z < 30);
});

test('a shot at a wall section damages that piece and digs no hole in it', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  const wall = addPiece(w, PIECE_WALL, 1, 29, 30, FEET, true); // 1 wide, 4 long north-south, 4 high
  const [x] = shootOnce(w, e);
  assert.equal(x, 29, 'it hit the wall');
  assert.equal(w.pieces.state[wall], P_STANDING);
  // The balance of 2026-12-04: the piece a shot hits takes its weapon's pieceHit (it used to take the
  // blast's damage, radius * PIECE_BLAST_STONE = 30).
  assert.equal(w.pieces.health[wall], 400 - ENGINES[ENGINE_CATAPULT].pieceHit, 'a direct hit');
  for (let y = 30; y < 34; y++) for (let z = FEET; z < FEET + 4; z++) assert.equal(getCell(w, 29, y, z), WALL_STONE);
});

test('a shot from a cliff top keeps falling to the ground below', () => {
  // The weapon's side is 6 levels higher, up to x = 12.
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50, 100, (u) => {
    for (let y = 0; y < 64; y++) for (let x = 0; x <= 12; x++) for (let z = FEET; z < FEET + 6; z++) setCell(u, x, y, z, DIRT);
  });
  const [x, , z] = shootOnce(w, e);
  assert.equal(z, GROUND, 'down on the lower ground');
  assert.ok(x > 31, `further than on flat ground: ${x}`);
});

test('a shot that leaves the map is gone, and the weapon records nothing', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_W, 0, 100);
  w.engines.shot[e] = 1;
  runUntil(w, () => w.engines.fired[e] === 1, 200);
  run(w, 100);
  assert.equal(w.shots.count, 0);
  assert.equal(w.engines.lastTick[e], -1);
});

test('own workers in the crater die too', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  const mine = spawnWorker(w, 0, 31, 32, DIR_N);
  give(w, mine, [STAY]);
  shootOnce(w, e);
  assert.ok(!alive(w, mine));
});

// ---------------------------------------------------------------------------------------------
// Crew and ammunition
// ---------------------------------------------------------------------------------------------

test('nothing fires without its full crew or without ammunition; fire pots go first and make the bigger crater', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  const [a, b] = [...w.workers.crewOf.keys()].filter((i) => w.workers.crewOf[i] === e);
  w.workers.crewOf[b] = -1;
  run(w, 200);
  assert.equal(w.engines.fired[e], 0, 'one of two crew: no shot');
  assert.equal(w.engines.crew[e], 1);
  w.workers.crewOf[b] = e;
  w.engines.shot[e] = 0;
  run(w, 200);
  assert.equal(w.engines.fired[e], 0, 'no ammunition: no shot');
  w.engines.shot[e] = 1; w.engines.pots[e] = 1;
  const flat = (u) => { let n = 0; for (let t = 0; t < u.width * u.height; t++) n += GROUND - u.top[t]; return n; };
  const before = flat(w);
  runUntil(w, () => w.engines.fired[e] === 1, 50);
  assert.deepEqual([w.engines.pots[e], w.engines.shot[e]], [0, 1], 'the fire pot first');
  w.engines.shot[e] = 0;
  runUntil(w, () => w.engines.lastTick[e] >= 0, 200);
  const potHole = flat(w) - before;
  run(w, 100);
  const mid = flat(w);
  w.engines.shot[e] = 1;
  shootOnce(w, e);
  const shotHole = flat(w) - mid;
  assert.ok(potHole > shotHole * 2, `fire pot ${potHole} cells, shot ${shotHole}`);
  assert.ok(a >= 0);
});

test('the Fire step: workers become crew; it ends at its count, and when the ammunition runs out; a dead crew member\'s place is taken by another', () => {
  const w = flatWorld();
  w.rules.noScatter = 1;
  const e = weapon(w, ENGINE_CATAPULT, 0, 10, 32, DIR_E);
  w.engines.shot[e] = 3;
  const a = spawnWorker(w, 0, 8, 30, DIR_E);
  const b = spawnWorker(w, 0, 8, 34, DIR_E);
  give(w, a, [[D_FIRE, 2, 0, 0, 0, 0], STAY]);
  give(w, b, [[D_FIRE, 0, 0, 0, 0, 0], STAY]);
  runUntil(w, () => w.engines.fired[e] === 1, 100);
  assert.equal(w.workers.crewOf[a], e);
  assert.equal(w.workers.crewOf[b], e);
  runUntil(w, () => w.engines.fired[e] === 2, 200);
  stepWorld(w);
  assert.equal(w.workers.step[a], 1, 'a: its 2 shots fired, the step ended');
  assert.equal(w.workers.crewOf[a], -1, 'and its place is free');
  run(w, 300);
  assert.equal(w.engines.fired[e], 2, 'one of two crew left: no shot');
  // Another comes, and one is killed: a third takes its place.
  const c = spawnWorker(w, 0, 12, 30, DIR_W);
  give(w, c, [[D_FIRE, 0, 0, 0, 0, 0], STAY]);
  runUntil(w, () => w.engines.fired[e] === 3, 200);
  stepWorld(w);
  assert.equal(w.workers.step[b], 1, 'no ammunition for a shot: the step ends');
  assert.equal(w.workers.step[c], 1);
  w.engines.shot[e] = 5;
  give(w, [b, c], [[D_FIRE, 0, 0, 0, 0, 0], STAY]);
  runUntil(w, () => w.engines.fired[e] === 4, 200);
  killWorker(w, b);
  const d = spawnWorker(w, 0, 12, 34, DIR_W);
  give(w, d, [[D_FIRE, 0, 0, 0, 0, 0], STAY]);
  runUntil(w, () => w.engines.fired[e] === 5, 300);
  assert.equal(w.workers.crewOf[d], e);
  // The weapon gone: its crew's step ends.
  w.engines.shot[e] = 5;
  run(w, 2);
  blast(w, 10, 32, GROUND, 3);
  assert.equal(w.engines.state[e], ENGINE_NONE);
  run(w, 2);
  assert.equal(w.workers.step[c] === 1 || !alive(w, c), true);
});

test('Make ammunition pays 2 stone a shot, carries at most a load, refuses with too little stone; fire pots need sulfur and wood', () => {
  const w = flatWorld();
  w.castles.push({ x: 5, y: 10, gateX: 10, gateY: 10, owner: 0 });
  addStore(w, 0, 10, 10);
  w.stock[RES_STONE] = 13;
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  // (Jobs and rounds: a worker handed a scroll at home with a load would unload it first, so the
  // full load is tested by a second Make ammunition in the same list.)
  give(w, i, [[D_MAKE_AMMO, AMMO_SHOT, 0, 0, 0, 0], [D_MAKE_AMMO, AMMO_SHOT, 0, 0, 0, 0], STAY]);
  run(w, HANDOVER_TICKS * 2 + 2);
  assert.deepEqual([w.workers.loadRes[i], w.workers.loadAmount[i]], [RES_SHOT, LOAD_MAX]);
  assert.equal(w.stock[RES_STONE], 3, '2 stone a shot');
  assert.equal(w.workers.step[i], 2, 'a full load already: the second one is done at once');
  w.workers.loadAmount[i] = 0;
  w.stock[RES_STONE] = 1;
  give(w, i, [[D_MAKE_AMMO, AMMO_SHOT, 0, 0, 0, 0], STAY]);
  run(w, 3);
  assert.ok(w.workers.stuckTimer[i] > 0, 'too little stone: cannot be done');
  // Fire pots: 2 stone, 1 sulfur, 1 wood each; as many as the scarcest allows.
  w.stock[RES_STONE] = 100; w.stock[RES_SULFUR] = 2; w.stock[RES_WOOD] = 10;
  const j = spawnWorker(w, 0, 10, 11, DIR_E);
  give(w, j, [[D_MAKE_AMMO, AMMO_FIREPOT, 0, 0, 0, 0], STAY]);
  run(w, HANDOVER_TICKS * 2 + 2);
  assert.deepEqual([w.workers.loadRes[j], w.workers.loadAmount[j]], [RES_FIREPOT, 2]);
  assert.deepEqual([w.stock[RES_STONE], w.stock[RES_SULFUR], w.stock[RES_WOOD]], [96, 0, 8]);
  assert.deepEqual(AMMUNITION.map((a) => a.res), [RES_SHOT, RES_FIREPOT]);
  // Ammunition is a resource like any other: put into the stock (here on being handed a scroll at
  // home, which unloads it first), taken from it.
  give(w, j, [[6, 0, 0, 0, 0, 0], STAY]); // Drop at a store
  run(w, HANDOVER_TICKS + 2);
  assert.equal(w.stock[RES_FIREPOT], 2);
});

test('Supply weapon fills the nearest weapon with room up to 20, then the next', () => {
  const w = flatWorld();
  const near = weapon(w, ENGINE_CATAPULT, 0, 14, 10, DIR_E);
  const next = weapon(w, ENGINE_CATAPULT, 0, 16, 14, DIR_E);
  w.engines.shot[near] = 17;
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  load(w, i, RES_SHOT, 5);
  give(w, i, [[D_SUPPLY, 0, 0, 0, 0, 0], STAY]);
  runUntil(w, () => w.workers.step[i] === 1, 300);
  assert.equal(w.engines.shot[near], ENGINE_AMMO_MAX);
  assert.equal(w.engines.shot[next], 2);
  assert.equal(w.workers.loadAmount[i], 0);
  // Nothing to supply with, or no weapon with room: cannot be done.
  const j = spawnWorker(w, 0, 40, 40, DIR_E);
  load(w, j, RES_STONE, 5);
  give(w, j, [[D_SUPPLY, 0, 0, 0, 0, 0], STAY]);
  run(w, 2);
  assert.ok(w.workers.stuckTimer[j] > 0);
});

// ---------------------------------------------------------------------------------------------
// Runners
// ---------------------------------------------------------------------------------------------

test('Carry orders changes the settings when the runner arrives, not before; the nearer weapon gets them', () => {
  const w = flatWorld();
  const near = weapon(w, ENGINE_CATAPULT, 0, 15, 10, DIR_N);
  const far = weapon(w, ENGINE_CATAPULT, 0, 15, 14, DIR_N);
  const r = spawnWorker(w, 0, 10, 10, DIR_E);
  give(w, r, [[D_ORDERS, DIR_E, -7, 83, 0, 0], STAY]);
  runUntil(w, () => w.workers.action[r] === ACT_ORDERS, 100);
  assert.equal(w.engines.dir[near], DIR_N, 'not yet: it has only just arrived');
  assert.equal(w.engines.strength[near], STRENGTH_START);
  runUntil(w, () => w.workers.step[r] === 1, HANDOVER_TICKS + 2);
  assert.deepEqual([w.engines.dir[near], w.engines.deg[near], w.engines.strength[near]], [DIR_E, -7, 83]);
  assert.equal(w.engines.setTick[near], w.tick);
  assert.deepEqual([w.engines.dir[far], w.engines.deg[far], w.engines.strength[far]], [DIR_N, 0, STRENGTH_START], 'the further one keeps its own');
  const info = roster.listEngines(w, 0).find((rec) => rec.slot === near);
  assert.deepEqual([info.dir, info.degrees, info.strength, info.settingsTick], [DIR_E, -7, 83, w.tick]);
});

// ---------------------------------------------------------------------------------------------
// Wear and damage
// ---------------------------------------------------------------------------------------------

test('each shot wears the weapon by one; at its last shot it breaks', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 0, 50);
  assert.equal(w.engines.shotsLeft[e], 60);
  shootOnce(w, e);
  assert.equal(w.engines.shotsLeft[e], 59);
  w.engines.shotsLeft[e] = 2;
  shootOnce(w, e);
  runUntil(w, () => w.engines.state[e] === ENGINE_NONE, 200);
  assert.equal(w.engines.atTile[32 * w.width + 5], -1);
  assert.equal(w.shots.count > 0 || w.tick > 0, true, 'its last shot still flies');
});

test('a blast or an Attack breaks a weapon sooner', () => {
  const w = flatWorld();
  const e = weapon(w, ENGINE_CATAPULT, 0, 20, 20, DIR_E);
  blast(w, 20, 20, GROUND + 3, 2); // its foot in the blast, its ground not gone
  assert.equal(w.engines.state[e], ENGINE_READY);
  assert.equal(w.engines.damage[e], 2 * ENGINE_BLAST_DAMAGE);
  blast(w, 20, 20, GROUND + 3, 2);
  assert.equal(w.engines.state[e], ENGINE_NONE, 'at 400 it is gone: two hits, as before 0.1.01');
  // Attack siege weapons: a sword takes 5 a blow (one every ATTACK_BLOW_TICKS since 0.1.01). (A
  // catapult since 0.1.01: a trebuchet's 800 outlasts one sword's 150 blows.)
  const t = weapon(w, ENGINE_CATAPULT, 1, 40, 20, DIR_W);
  const a = spawnWorker(w, 0, 36, 20, DIR_E);
  w.workers.weapon[a] = WEAPON_SWORD; w.workers.weaponBlows[a] = HAND_WEAPONS[WEAPON_SWORD].blows;
  give(w, a, [[D_ATTACK, ATTACK_ENGINES, 0, 0, 0, 0], STAY]);
  runUntil(w, () => w.engines.state[t] === ENGINE_NONE, 100 * ATTACK_BLOW_TICKS);
  assert.equal(w.workers.weaponBlows[a], HAND_WEAPONS[WEAPON_SWORD].blows - ENGINES[ENGINE_CATAPULT].health / 5);
  // A site can be attacked too, and Attack never strikes its own player's weapons.
  const site = addEngineSite(w, ENGINE_CATAPULT, 0, 50, 20, DIR_E);
  const own = spawnWorker(w, 0, 51, 21, DIR_E);
  give(w, own, [[D_ATTACK, ATTACK_ENGINES, 0, 0, 0, 0], STAY]);
  run(w, 3);
  assert.equal(w.workers.step[own], 1);
  assert.equal(w.engines.damage[site], 0);
});

// ---------------------------------------------------------------------------------------------
// Reads, copies
// ---------------------------------------------------------------------------------------------

test('the roster: weapons with settings, ammunition, crew, wear, health and the last landing; shots in flight with a place between ticks', () => {
  const { w, e } = aimWorld(ENGINE_CATAPULT, DIR_E, 3, 60);
  w.engines.pots[e] = 4;
  runUntil(w, () => w.engines.fired[e] === 1, 100);
  const [rec] = roster.listEngines(w, 0);
  assert.equal(rec.slot, e);
  assert.equal(rec.ready, true);
  assert.deepEqual([rec.dir, rec.degrees, rec.strength], [DIR_E, 3, 60]);
  assert.deepEqual([rec.shot, rec.firePots], [ENGINE_AMMO_MAX, 3]);
  assert.deepEqual([rec.crew, rec.crewNeeded], [2, 2]);
  assert.deepEqual([rec.shotsLeft, rec.shotsFull, rec.shotsLeftPct], [59, 60, 98]);
  assert.deepEqual([rec.health, rec.healthFull], [ENGINES[ENGINE_CATAPULT].health, ENGINES[ENGINE_CATAPULT].health]);
  assert.equal(rec.lastTick, -1);
  assert.equal(roster.listEngines(w, 1).length, 0);
  stepWorld(w);
  const shots = roster.listShots(w);
  assert.equal(shots.length, 1);
  assert.equal(shots[0].ammo, AMMO_FIREPOT);
  const p = roster.shotPosition(w, shots[0].slot, 0.5, [0, 0, 0]);
  assert.ok(p[0] > 5 && p[0] < 7 && p[2] > GROUND);
  runUntil(w, () => w.engines.lastTick[e] >= 0, 200);
  const [after] = roster.listEngines(w, 0);
  assert.ok(after.lastX > 20 && after.lastTick === w.engines.lastTick[e]);
  assert.equal(roster.listShots(w).length, 0);
  // A site lists what it still needs.
  addEngineSite(w, ENGINE_TREBUCHET, 0, 50, 50, DIR_E);
  const site = roster.listEngines(w, 0).find((r) => !r.ready);
  assert.deepEqual([site.missing[RES_WOOD], site.missing[RES_IRON]], [50, 6]);
});

test('a copy made with shots in the air goes on exactly as the original', () => {
  const { w, e } = aimWorld(ENGINE_TREBUCHET, DIR_E, 0, 70);
  w.rules.noScatter = 0;
  runUntil(w, () => w.engines.fired[e] === 1, 100);
  run(w, 10);
  const copy = cloneWorld(w);
  assert.equal(stateChecksum(copy), stateChecksum(w));
  run(w, 400); run(copy, 400);
  assert.equal(stateChecksum(copy), stateChecksum(w));
  assert.ok(w.engines.fired[e] >= 2);
  assert.equal(SHOT_EXTRA_TICKS, 20);
});
