// Milestone 5a, fighting between workers: health and blows, hand weapons that wear out,
// self-defence for every worker, and the directives Make weapon, Fight and Guard here. Small
// hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, OBJ_PINE, DIR_N, DIR_E, DIR_W, RES_WOOD, RES_STONE, RES_IRON, RESOURCES,
  LIMIT_TICKS, LIMIT_TILES, W_NONE, WORKER_HEALTH, BLOW_TICKS, HAND_WEAPONS, WEAPON_HANDS,
  WEAPON_SPEAR, WEAPON_SWORD, SENSE_RADIUS, HANDOVER_TICKS, WALL_STONE,
} from '../src/sim/constants.js';
import {
  D_MOVE, D_WAIT, D_COLLECT, D_FIGHT, D_GUARD, D_MAKE_WEAPON, DIRECTIVES, validStep,
} from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, addObject, addStore, cloneWorld } from '../src/sim/world.js';
import {
  spawnWorker, workerHandle, setWorkerDig, ACT_GATHER, ACT_NONE, ACT_MAKE_WEAPON, FIGHT_NONE,
  FIGHT_STRIKE, FIGHT_CHASE, NO_FOE, SCROLL_RAW,
  HOME_GAVE_UP, HOME_RETRY,
} from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { strikeWorker } from '../src/sim/fight.js';
import { createWorkerInfo, workerInfo, createRoster, fillRoster } from '../src/sim/roster.js';
import { W_DIG, DIG_DOWN } from '../src/sim/constants.js';

const GROUND = 10;
const FEET = GROUND + 1;
const RES = RESOURCES.length;

function flatWorld(width = 48, height = 32) {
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

function give(w, workers, main, p, extra = {}) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main, ...extra } }));
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id: w.lastScrollId }));
}

function arm(w, i, kind, blows = HAND_WEAPONS[kind].blows) {
  w.workers.weapon[i] = kind;
  w.workers.weaponBlows[i] = blows;
}

const alive = (w, i) => w.workers.state[i] !== W_NONE;
const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const FIGHT = [D_FIGHT, 0, 0, 0, 0, 0];
const GUARD = [D_GUARD, 0, 0, 0, 0, 0];

test('the table: three hand weapons, health and the pace of blows; the new directives are rows', () => {
  // After the first play of 0.1 (weaker hand weapons): health 40 (was 10), a spear 4 (was 3), a
  // sword lasts 150 blows (was 120).
  assert.equal(WORKER_HEALTH, 40);
  assert.equal(BLOW_TICKS, 10);
  assert.deepEqual(HAND_WEAPONS.map((h) => [h.key, h.damage, h.blows]), [['hands', 1, 0], ['spear', 4, 40], ['sword', 5, 150]]);
  assert.deepEqual(HAND_WEAPONS[WEAPON_SPEAR].cost, [1, 1, 0, 0, 0, 0]);
  assert.deepEqual(HAND_WEAPONS[WEAPON_SWORD].cost, [1, 0, 0, 0, 0, 1]);
  assert.equal(DIRECTIVES[D_MAKE_WEAPON].key, 'weapon');
  assert.equal(DIRECTIVES[D_MAKE_WEAPON].args[0].kind, 'weapon');
  assert.ok(!validStep([D_MAKE_WEAPON, WEAPON_HANDS, 0, 0, 0, 0], 0), 'bare hands cannot be made');
  assert.ok(validStep([D_MAKE_WEAPON, WEAPON_SWORD, 0, 0, 0, 0], 0));
  assert.ok(!validStep([D_MAKE_WEAPON, 3, 0, 0, 0, 0], 0));
  for (const d of [D_FIGHT, D_GUARD]) {
    assert.equal(DIRECTIVES[d].args.length, 0);
    assert.deepEqual(DIRECTIVES[d].limits, [0, 1]);
    assert.equal(DIRECTIVES[d].category, 'fight');
  }
  // A new worker has full health and bare hands.
  const w = flatWorld();
  const i = spawnWorker(w, 0, 5, 5, DIR_E);
  assert.equal(w.workers.health[i], WORKER_HEALTH);
  assert.equal(w.workers.weapon[i], WEAPON_HANDS);
  assert.equal(w.workers.foe[i], NO_FOE);
});

// ---------------------------------------------------------------------------------------------
// Blows
// ---------------------------------------------------------------------------------------------

test('Fight: the other defends itself; a sword beats bare hands in health / damage blows, one every BLOW_TICKS', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 11, 10, DIR_W);
  arm(w, a, WEAPON_SWORD);
  give(w, a, [FIGHT, STAY], 0);
  give(w, b, [STAY], 1);
  stepWorld(w);
  // Tick 1: a strikes (5), b strikes back at once with bare hands (1).
  assert.equal(w.workers.health[b], WORKER_HEALTH - 5);
  assert.equal(w.workers.health[a], WORKER_HEALTH - 1, 'b defended itself');
  assert.equal(w.workers.fight[a], FIGHT_STRIKE);
  assert.equal(w.workers.fight[b], FIGHT_STRIKE);
  assert.equal(w.workers.foe[b], workerHandle(w, a), 'b remembers who struck it');
  const full = HAND_WEAPONS[WEAPON_SWORD].blows;
  assert.equal(w.workers.weaponBlows[a], full - 1, 'one blow used');
  run(w, BLOW_TICKS - 1);
  assert.equal(w.workers.health[b], WORKER_HEALTH - 5, 'no second blow before BLOW_TICKS');
  stepWorld(w);
  assert.equal(w.workers.health[b], WORKER_HEALTH - 10, 'the second blow');
  const blows = Math.ceil(WORKER_HEALTH / 5); // 8: three and a half seconds
  run(w, (blows - 3) * BLOW_TICKS + BLOW_TICKS - 1);
  assert.ok(alive(w, b), `alive after ${blows - 1} blows`);
  stepWorld(w);
  assert.ok(!alive(w, b), `dead after ${blows} blows`);
  assert.equal(w.workers.weaponBlows[a], full - blows);
  assert.equal(w.workers.health[a], WORKER_HEALTH - (blows - 1), 'b struck back until it fell');
  // With no enemy left, Fight ends and the list goes on.
  stepWorld(w);
  assert.equal(w.workers.step[a], 1);
  assert.equal(w.workers.fight[a], FIGHT_NONE);
  assert.equal(w.workers.foe[a], NO_FOE);
  run(w, 200);
  assert.equal(w.workers.health[a], WORKER_HEALTH - (blows - 1), 'health does not come back');
});

test('bare hands against bare hands take 40 blows (almost 20 seconds); whoever strikes first wins', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 11, 11, DIR_W); // diagonal neighbour: in blow range
  give(w, a, [FIGHT, STAY], 0);
  give(w, b, [STAY], 1);
  run(w, 1 + (WORKER_HEALTH - 1) * BLOW_TICKS - 1);
  assert.ok(alive(w, b) && w.workers.health[b] === 1);
  stepWorld(w);
  assert.ok(!alive(w, b), '40 blows of 1');
  assert.equal(w.workers.health[a], 1, 'b struck back 39 times');
  assert.equal(w.tick, 1 + (WORKER_HEALTH - 1) * BLOW_TICKS, 'the fight lasted 391 ticks');
});

test('a weapon loses a blow per strike and is gone at zero: then bare hands', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 11, 10, DIR_W);
  arm(w, a, WEAPON_SPEAR, 2);
  arm(w, b, WEAPON_SWORD); // b is stronger, but give it more health to watch a's blows
  give(w, a, [FIGHT, STAY], 0);
  give(w, b, [STAY], 1);
  w.workers.health[a] = 200; w.workers.health[b] = 200;
  stepWorld(w);
  assert.equal(w.workers.health[b], 196);
  assert.equal(w.workers.weaponBlows[a], 1);
  run(w, BLOW_TICKS);
  assert.equal(w.workers.health[b], 192);
  assert.equal(w.workers.weapon[a], WEAPON_HANDS, 'the spear is gone');
  assert.equal(w.workers.weaponBlows[a], 0);
  run(w, BLOW_TICKS);
  assert.equal(w.workers.health[b], 191, 'now 1 a blow');
  assert.equal(w.workers.weaponBlows[b], HAND_WEAPONS[WEAPON_SWORD].blows - 3, 'b used its sword three times');
});

test('a worker that dies in a fight frees its slot, and what it carried is lost', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 11, 10, DIR_W);
  arm(w, a, WEAPON_SWORD);
  w.workers.loadRes[b] = RES_WOOD; w.workers.loadAmount[b] = 5;
  const h = workerHandle(w, b);
  give(w, a, [FIGHT, STAY], 0);
  give(w, b, [STAY], 1);
  run(w, (Math.ceil(WORKER_HEALTH / 5) - 1) * BLOW_TICKS + 1);
  assert.ok(!alive(w, b));
  assert.equal(w.objects.count, 0, 'no pile left');
  assert.equal(w.workers.alive, 1);
  const again = spawnWorker(w, 1, 30, 20, DIR_E);
  assert.equal(again, b, 'the slot is reused');
  assert.notEqual(workerHandle(w, again), h, 'under a new handle');
  assert.equal(w.workers.health[again], WORKER_HEALTH);
});

// ---------------------------------------------------------------------------------------------
// Self-defence
// ---------------------------------------------------------------------------------------------

test('a woodcutter struck from behind drops its gathering, fights, and goes back to Collect with its clock where it was', () => {
  const w = flatWorld();
  addObject(w, OBJ_PINE, 10, 9);
  const cutter = spawnWorker(w, 0, 10, 10, DIR_N);
  arm(w, cutter, WEAPON_SWORD);
  give(w, cutter, [[D_COLLECT, RES_WOOD, 0, 0, LIMIT_TICKS, 2000], STAY], 0);
  run(w, 5);
  assert.equal(w.workers.action[cutter], ACT_GATHER, 'gathering');
  const enemy = spawnWorker(w, 1, 10, 11, DIR_N); // right behind it
  give(w, enemy, [FIGHT], 1);
  const before = w.workers.stepTicks[cutter];
  stepWorld(w); // the enemy strikes
  assert.equal(w.workers.health[cutter], WORKER_HEALTH - 1);
  stepWorld(w); // the cutter's next free moment: it drops the gathering and strikes back
  assert.equal(w.workers.action[cutter], ACT_NONE);
  assert.equal(w.workers.fight[cutter], FIGHT_STRIKE);
  assert.equal(w.workers.health[enemy], WORKER_HEALTH - 5);
  runUntil(w, () => !alive(w, enemy), 100);
  const during = w.workers.stepTicks[cutter];
  assert.ok(during - before <= 2, `the clock stood still while it fought (${before} -> ${during})`);
  assert.equal(w.workers.step[cutter], 0, 'still on its Collect step');
  assert.equal(w.workers.list[cutter], 0);
  run(w, 2);
  assert.equal(w.workers.action[cutter], ACT_GATHER, 'gathering again');
  assert.equal(w.workers.stepTicks[cutter], during + 2, 'and its clock runs again');
  runUntil(w, () => w.workers.loadAmount[cutter] >= 2, 200);
});

test('a struck worker follows its attacker within its area and gives up outside it', () => {
  const w = flatWorld();
  const v = spawnWorker(w, 0, 10, 10, DIR_E);
  give(w, v, [STAY], 0);
  const a = spawnWorker(w, 1, 14, 10, DIR_W);
  assert.ok(applyCommand(w, { t: 'quick', p: 1, workers: [workerHandle(w, a)], order: 'halt' }));
  strikeWorker(w, a, v); // struck from 4 tiles away (as if it had just stepped back)
  assert.equal(w.workers.foe[v], workerHandle(w, a));
  stepWorld(w);
  assert.equal(w.workers.fight[v], FIGHT_CHASE, 'it walks toward its attacker');
  runUntil(w, () => w.workers.fight[v] === FIGHT_STRIKE, 60);
  assert.equal(w.workers.x[v], 13, 'it caught up');
  // The attacker now defends itself too, halted as it is.
  runUntil(w, () => w.workers.fight[a] === FIGHT_STRIKE, 20);
  // Out of the area: given up.
  const u = spawnWorker(w, 0, 30, 20, DIR_E);
  give(w, u, [STAY], 0);
  const far = spawnWorker(w, 1, 30 + SENSE_RADIUS + 1, 20, DIR_W);
  applyCommand(w, { t: 'quick', p: 1, workers: [workerHandle(w, far)], order: 'halt' });
  strikeWorker(w, far, u);
  stepWorld(w);
  assert.equal(w.workers.foe[u], NO_FOE, 'forgotten');
  assert.equal(w.workers.fight[u], FIGHT_NONE);
  assert.equal(w.workers.x[u], 30, 'it stayed with its list');
  // Within the area at first, then gone from it: it gives up on the way.
  const s = spawnWorker(w, 0, 10, 25, DIR_E);
  give(w, s, [STAY], 0);
  const runner = spawnWorker(w, 1, 15, 25, DIR_E);
  applyCommand(w, { t: 'quick', p: 1, workers: [workerHandle(w, runner)], order: 'halt' });
  strikeWorker(w, runner, s);
  run(w, 12);
  assert.equal(w.workers.fight[s], FIGHT_CHASE);
  // The runner is carried off (as by a fall far away).
  w.workers.x[runner] = 40; w.workers.tx[runner] = 40;
  runUntil(w, () => w.workers.fight[s] === FIGHT_NONE, 20);
  assert.equal(w.workers.foe[s], NO_FOE);
  const x = w.workers.x[s];
  run(w, 50);
  assert.equal(w.workers.x[s], x, 'back to its Wait: it stands');
});

test('workers of one player never strike each other', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 0, 11, 10, DIR_W);
  arm(w, a, WEAPON_SWORD);
  give(w, [a, b], [FIGHT, STAY], 0);
  run(w, 50);
  assert.equal(w.workers.health[a], WORKER_HEALTH);
  assert.equal(w.workers.health[b], WORKER_HEALTH);
  assert.equal(w.workers.step[a], 1, 'Fight found no enemy and ended');
  // Even a foe set to a team mate is forgotten at once.
  w.workers.foe[a] = workerHandle(w, b);
  stepWorld(w);
  assert.equal(w.workers.foe[a], NO_FOE);
  assert.equal(w.workers.health[b], WORKER_HEALTH);
});

test('a halted worker, a raw walker and an idle one still defend themselves', () => {
  const w = flatWorld();
  // Halted.
  const h = spawnWorker(w, 0, 10, 10, DIR_E);
  arm(w, h, WEAPON_SWORD);
  give(w, h, [STAY], 0);
  applyCommand(w, { t: 'quick', p: 0, workers: [workerHandle(w, h)], order: 'halt' });
  const e1 = spawnWorker(w, 1, 11, 10, DIR_W);
  give(w, e1, [FIGHT], 1);
  // Raw walker (no brain), walking east into an enemy that attacks it.
  const r = spawnWorker(w, 0, 10, 20, DIR_E);
  arm(w, r, WEAPON_SWORD);
  assert.equal(w.workers.scroll[r], SCROLL_RAW);
  const e2 = spawnWorker(w, 1, 12, 20, DIR_W);
  give(w, e2, [FIGHT], 1);
  run(w, 90);
  assert.ok(!alive(w, e1), 'the halted worker won');
  assert.equal(w.workers.halted[h], 1, 'and is still halted');
  assert.equal(w.workers.x[h], 10);
  assert.ok(!alive(w, e2), 'the raw walker won');
  assert.ok(w.workers.health[r] < WORKER_HEALTH);
  // Idle at its gate, waiting with nothing to do.
  w.castles.push({ x: 25, y: 28, gateX: 30, gateY: 28, owner: 0 });
  const idle = spawnWorker(w, 0, 30, 28, DIR_E);
  arm(w, idle, WEAPON_SWORD);
  assert.ok(applyCommand(w, { t: 'assign', p: 0, workers: [workerHandle(w, idle)], id: -1 }));
  run(w, 2);
  assert.equal(w.workers.idle[idle], 1);
  const e3 = spawnWorker(w, 1, 31, 28, DIR_W);
  give(w, e3, [FIGHT], 1);
  run(w, 90);
  assert.ok(!alive(w, e3), 'the idle worker won');
  assert.equal(w.workers.idle[idle], 1, 'and waits on');
  // The raw walker walks on east as before.
  const x = w.workers.x[r];
  run(w, 30);
  assert.ok(w.workers.x[r] > x, 'walking on');
  assert.equal(w.workers.dir[r], DIR_E);
});

test('a digger that is struck stops digging and fights', () => {
  const w = flatWorld();
  const d = spawnWorker(w, 0, 10, 10, DIR_E);
  arm(w, d, WEAPON_SWORD);
  give(w, d, [[4, DIR_E, DIG_DOWN, 0, LIMIT_TILES, 10], STAY], 0); // Dig east, sloping down
  run(w, 3);
  assert.equal(w.workers.state[d], W_DIG);
  const e = spawnWorker(w, 1, 9, 10, DIR_E);
  give(w, e, [FIGHT], 1);
  run(w, 3);
  assert.notEqual(w.workers.state[d], W_DIG);
  runUntil(w, () => !alive(w, e), 100);
  runUntil(w, () => w.workers.state[d] === W_DIG, 10); // back to digging
});

test('a time limit ends a Fight step even in the middle of a fight', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 11, 10, DIR_W);
  w.workers.health[a] = 200; w.workers.health[b] = 200;
  give(w, a, [[D_FIGHT, 0, 0, 0, LIMIT_TICKS, 35], [D_MOVE, DIR_W, 0, 0, LIMIT_TILES, 10], STAY], 0);
  give(w, b, [STAY], 1);
  run(w, 34);
  assert.equal(w.workers.step[a], 0);
  run(w, 3);
  assert.equal(w.workers.step[a], 1, 'the time limit ended it');
  // b still fights back; a defends itself in its Move step: both keep fighting (nobody flees).
  run(w, 30);
  assert.ok(alive(w, b) && w.workers.health[b] < 200 - 4);
});

// ---------------------------------------------------------------------------------------------
// Fight and Guard here
// ---------------------------------------------------------------------------------------------

test('Fight walks to the nearest enemy in its area, then looks again; it ends when the area is empty', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  arm(w, a, WEAPON_SWORD);
  w.workers.health[a] = 100;
  const near = spawnWorker(w, 1, 13, 10, DIR_W);
  const next = spawnWorker(w, 1, 15, 12, DIR_W);
  const far = spawnWorker(w, 1, 10 + SENSE_RADIUS + 2, 20, DIR_W);
  for (const e of [near, next, far]) give(w, e, [STAY], 1);
  give(w, a, [FIGHT, STAY], 0);
  stepWorld(w);
  assert.equal(w.workers.foe[a], workerHandle(w, near), 'the nearest first');
  assert.equal(w.workers.fight[a], FIGHT_CHASE);
  runUntil(w, () => !alive(w, near), 100);
  runUntil(w, () => !alive(w, next), 100);
  runUntil(w, () => w.workers.step[a] === 1, 20);
  assert.ok(alive(w, far), 'out of the area: left alone');
  // An enemy behind a wall too high to climb: trouble, the stuck rules apply.
  const u = flatWorld();
  for (let y = 0; y < 32; y++) for (let z = FEET; z < FEET + 3; z++) setCell(u, 14, y, z, WALL_STONE);
  const f = spawnWorker(u, 0, 12, 10, DIR_E);
  const g = spawnWorker(u, 1, 16, 10, DIR_W);
  give(u, g, [STAY], 1);
  give(u, f, [FIGHT], 0);
  run(u, 30);
  assert.ok(u.workers.stuckTimer[f] > 0, 'blocked: marked stuck');
  // Jobs and rounds: trouble with no "when stuck" list gives the round up (it used to pace).
  assert.ok(u.workers.homeWhy[f] === HOME_GAVE_UP || u.workers.homeWhy[f] === HOME_RETRY, 'and gives its round up');
  assert.equal(u.workers.health[g], WORKER_HEALTH);
});

test('Guard here fights whoever comes into its area, then walks back to its post; it never ends by itself', () => {
  const w = flatWorld();
  const g = spawnWorker(w, 0, 10, 10, DIR_E);
  arm(w, g, WEAPON_SWORD);
  give(w, g, [GUARD, STAY], 0);
  run(w, 20);
  assert.equal(w.workers.post[g], 10 * w.width + 10);
  assert.equal(w.workers.step[g], 0);
  const e = spawnWorker(w, 1, 14, 12, DIR_W);
  give(w, e, [STAY], 1);
  stepWorld(w);
  assert.equal(w.workers.foe[g], workerHandle(w, e));
  runUntil(w, () => !alive(w, e), 200);
  assert.notEqual(w.workers.x[g], 10, 'it went out to fight');
  runUntil(w, () => w.workers.x[g] === 10 && w.workers.y[g] === 10, 100);
  run(w, 500);
  assert.deepEqual([w.workers.x[g], w.workers.y[g], w.workers.step[g]], [10, 10, 0], 'at its post, still guarding');
  // A time limit ends it.
  const t = spawnWorker(w, 0, 20, 20, DIR_E);
  give(w, t, [[D_GUARD, 0, 0, 0, LIMIT_TICKS, 50], STAY], 0);
  run(w, 52);
  assert.equal(w.workers.step[t], 1);
  assert.equal(w.workers.post[t], -1);
});

test('"Move east 4 tiles, Fight, Repeat" sweeps: each enemy met on the way is fought', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 2, 10, DIR_E);
  arm(w, a, WEAPON_SWORD);
  w.workers.health[a] = 100;
  const enemies = [12, 22, 32, 42].map((x) => spawnWorker(w, 1, x, 10, DIR_E));
  for (const e of enemies) give(w, e, [STAY], 1);
  give(w, a, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 4], FIGHT, [7, 0, 0, 0, 0, 0]], 0);
  runUntil(w, () => enemies.every((e) => !alive(w, e)), 2000);
});

// ---------------------------------------------------------------------------------------------
// Make weapon
// ---------------------------------------------------------------------------------------------

function storeWorld() {
  const w = flatWorld();
  w.castles.push({ x: 5, y: 10, gateX: 10, gateY: 10, owner: 0 });
  addStore(w, 0, 10, 10);
  return w;
}

test('Make weapon gives exactly the kind named and pays for it at a store', () => {
  const w = storeWorld();
  w.stock[RES_WOOD] = 5; w.stock[RES_STONE] = 5; w.stock[RES_IRON] = 1;
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  give(w, i, [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, 0, 0], STAY], 0);
  stepWorld(w);
  assert.equal(w.workers.action[i], ACT_MAKE_WEAPON);
  run(w, HANDOVER_TICKS * 2);
  assert.equal(w.workers.weapon[i], WEAPON_SPEAR, 'a spear, though the stock could pay for a sword');
  assert.equal(w.workers.weaponBlows[i], 40);
  assert.equal(w.workers.step[i], 1);
  assert.deepEqual([w.stock[RES_WOOD], w.stock[RES_STONE], w.stock[RES_IRON]], [4, 4, 1]);
  give(w, i, [[D_MAKE_WEAPON, WEAPON_SWORD, 0, 0, 0, 0], STAY], 0);
  run(w, HANDOVER_TICKS * 2 + 2);
  assert.equal(w.workers.weapon[i], WEAPON_SWORD, 'the spear is thrown away');
  assert.equal(w.workers.weaponBlows[i], HAND_WEAPONS[WEAPON_SWORD].blows);
  assert.deepEqual([w.stock[RES_WOOD], w.stock[RES_STONE], w.stock[RES_IRON]], [3, 4, 0]);
  // Not at a store: it walks on (toward one in its area).
  const j = spawnWorker(w, 0, 14, 10, DIR_E);
  give(w, j, [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, 0, 0], STAY], 0);
  runUntil(w, () => w.workers.weapon[j] === WEAPON_SPEAR, 200);
  assert.ok(w.workers.x[j] <= 12);
});

test('Make weapon refuses when the stock cannot pay, and skips when a good one is held', () => {
  const w = storeWorld();
  w.stock[RES_WOOD] = 10; w.stock[RES_STONE] = 10;
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  give(w, i, [[D_MAKE_WEAPON, WEAPON_SWORD, 0, 0, 0, 0], STAY], 0);
  run(w, 3);
  assert.ok(w.workers.stuckTimer[i] > 0, 'no iron: cannot be done');
  assert.equal(w.workers.weapon[i], WEAPON_HANDS);
  assert.equal(w.stock[RES_WOOD], 10);
  // A sword held, more than half its blows left: a spear (or a sword) is not made.
  const k = spawnWorker(w, 0, 10, 11, DIR_E);
  arm(w, k, WEAPON_SWORD, (HAND_WEAPONS[WEAPON_SWORD].blows >> 1) + 1);
  give(w, k, [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, 0, 0], STAY], 0);
  stepWorld(w);
  assert.equal(w.workers.step[k], 1, 'skipped at once');
  assert.equal(w.workers.weapon[k], WEAPON_SWORD);
  assert.equal(w.stock[RES_WOOD], 10);
  // A spear held with half its blows or fewer: a new one.
  arm(w, k, WEAPON_SPEAR, 20);
  give(w, k, [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, 0, 0], STAY], 0);
  run(w, HANDOVER_TICKS * 2 + 2);
  assert.equal(w.workers.weaponBlows[k], 40);
  assert.deepEqual([w.stock[RES_WOOD], w.stock[RES_STONE]], [9, 9]);
  // A good spear held, a sword wanted: a sword is better, so it is made (when it can be paid).
  arm(w, k, WEAPON_SPEAR, 40);
  w.stock[RES_IRON] = 1;
  give(w, k, [[D_MAKE_WEAPON, WEAPON_SWORD, 0, 0, 0, 0], STAY], 0);
  run(w, HANDOVER_TICKS * 2 + 2);
  assert.equal(w.workers.weapon[k], WEAPON_SWORD);
});

// ---------------------------------------------------------------------------------------------
// Reads, copies and the checksum
// ---------------------------------------------------------------------------------------------

test('the roster: health, weapon, fighting and the foe per worker; fighters per player', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 11, 10, DIR_W);
  arm(w, a, WEAPON_SPEAR);
  w.workers.health[b] = 100;
  give(w, a, [FIGHT, STAY], 0);
  give(w, b, [STAY], 1);
  stepWorld(w);
  const info = workerInfo(w, a, createWorkerInfo());
  assert.equal(info.health, WORKER_HEALTH - 1);
  assert.equal(info.healthMax, WORKER_HEALTH);
  assert.equal(info.weapon, WEAPON_SPEAR);
  assert.equal(info.weaponBlows, 39);
  assert.equal(info.weaponFull, 40);
  assert.equal(info.fighter, true);
  assert.equal(info.fight, FIGHT_STRIKE);
  assert.equal(info.foe, workerHandle(w, b));
  assert.equal(info.foeSlot, b);
  const ib = workerInfo(w, b, createWorkerInfo());
  assert.equal(ib.fighter, false);
  assert.equal(ib.weaponFull, 0);
  const roster = createRoster();
  assert.equal(fillRoster(w, 0, roster).fighters, 1);
  assert.equal(roster.fighting, 1);
  assert.equal(fillRoster(w, 1, roster).fighters, 0);
  assert.equal(roster.fighting, 1);
});

test('a copy made in the middle of a fight goes on exactly as the original; the checksum sees health and weapons', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 12, 10, DIR_W);
  arm(w, a, WEAPON_SPEAR);
  w.workers.health[a] = 60; w.workers.health[b] = 60;
  give(w, a, [FIGHT, STAY], 0);
  give(w, b, [GUARD], 1);
  run(w, 25);
  const copy = cloneWorld(w);
  assert.equal(stateChecksum(copy), stateChecksum(w));
  run(w, 100); run(copy, 100);
  assert.equal(stateChecksum(copy), stateChecksum(w));
  const before = stateChecksum(w);
  w.workers.health[a]--;
  assert.notEqual(stateChecksum(w), before, 'health');
  w.workers.health[a]++;
  w.workers.weaponBlows[a]--;
  assert.notEqual(stateChecksum(w), before, 'weapon blows');
  w.workers.weaponBlows[a]++;
  assert.equal(stateChecksum(w), before);
});
