// After the first play of 0.1: guards and fighters destroy enemy siege weapons (section 2 of the
// work package); a guard is never stuck with its last orders (an assign or an edit takes it at once,
// and shares reach it on its post); a guard never chases beyond its area (6a, 6b). Small hand-built
// worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_N, DIR_E, DIR_W, DIR_S, LIMIT_TICKS, LIMIT_TILES, LIMIT_NONE, W_NONE,
  HAND_WEAPONS, WEAPON_SPEAR, WEAPON_SWORD, ENGINES, ENGINE_CATAPULT, ENGINE_TREBUCHET,
  ATTACK_ENGINES, ATTACK_ANY, ATTACK_BLOW_TICKS, ATTACK_TARGETS, SENSE_RADIUS, JOB_CHECK_TICKS,
  TICKS_PER_SECOND, ENGINE_AMMO_MAX,
} from '../src/sim/constants.js';
import { D_WAIT, D_MOVE, D_FIGHT, D_GUARD, D_ATTACK, D_FIRE, DIRECTIVES } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addStore } from '../src/sim/world.js';
import {
  spawnWorker, workerHandle, ACT_ATTACK_ENGINE, HOME_NEW_JOB, HOME_NONE, HOME_ROUND, NO_FOE,
} from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addEngineSite, finishEngine } from '../src/sim/engines.js';
import { ENGINE_NONE, ENGINE_READY } from '../src/sim/engine-store.js';

const GROUND = 10;
const SEC = TICKS_PER_SECOND;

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
function scroll(w, p, main) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: `s${w.nextScrollId[p]}`, colour: 0, main } }));
  return w.lastScrollId;
}
function assign(w, p, workers, id) {
  assert.ok(applyCommand(w, { t: 'assign', p, id, workers: workers.map((i) => workerHandle(w, i)) }));
}
function arm(w, i, kind) { w.workers.weapon[i] = kind; w.workers.weaponBlows[i] = HAND_WEAPONS[kind].blows; }
function weapon(w, kind, p, x, y) { const e = addEngineSite(w, kind, p, x, y, DIR_E); finishEngine(w, e); return e; }
const alive = (w, i) => w.workers.state[i] !== W_NONE;
const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const GUARD = [D_GUARD, 0, 0, 0, 0, 0];
const FIGHT = [D_FIGHT, 0, 0, 0, 0, 0];

// ---------------------------------------------------------------------------------------------
// Section 2: siege weapons destroyed by hand
// ---------------------------------------------------------------------------------------------

test('a guard with no enemy worker near strikes an enemy catapult; it turns to an enemy worker that walks in, then back to the weapon', () => {
  const w = flatWorld();
  const g = spawnWorker(w, 1, 20, 20, DIR_N);
  arm(w, g, WEAPON_SWORD);
  assign(w, 1, [g], scroll(w, 1, [GUARD])); // no castle: its round starts where it stands
  const cat = weapon(w, ENGINE_CATAPULT, 0, 23, 21);
  runUntil(w, () => w.workers.action[g] === ACT_ATTACK_ENGINE, 60);
  runUntil(w, () => w.engines.damage[cat] > 0, ATTACK_BLOW_TICKS + 2);
  assert.equal(w.engines.damage[cat], HAND_WEAPONS[WEAPON_SWORD].damage, 'a sword\'s damage a blow');
  // An enemy worker walks into its area: enemy workers come first, at once.
  const e = spawnWorker(w, 0, 26, 18, DIR_W);
  assert.ok(applyCommand(w, { t: 'quick', p: 0, workers: [workerHandle(w, e)], order: 'halt' }));
  const before = w.engines.damage[cat];
  run(w, 2);
  assert.equal(w.workers.foe[g], workerHandle(w, e), 'it turned to the worker');
  runUntil(w, () => !alive(w, e), 300);
  // Back to the weapon, and on until it is destroyed.
  runUntil(w, () => w.engines.state[cat] === ENGINE_NONE, 100 * ATTACK_BLOW_TICKS);
  assert.ok(before > 0);
  run(w, 100);
  assert.deepEqual([w.workers.x[g], w.workers.y[g]], [20, 20], 'then back to its post');
  // Fight does the same, and ends when neither is left in its area.
  const f = spawnWorker(w, 1, 40, 30, DIR_N);
  arm(w, f, WEAPON_SWORD);
  const site = addEngineSite(w, ENGINE_TREBUCHET, 0, 42, 32, DIR_E); // a site counts too
  assign(w, 1, [f], scroll(w, 1, [FIGHT, STAY]));
  runUntil(w, () => w.workers.action[f] === ACT_ATTACK_ENGINE, 60);
  assert.equal(w.workers.step[f], 0, 'still on its Fight step');
  w.engines.damage[site] = ENGINES[ENGINE_TREBUCHET].health - 1;
  runUntil(w, () => w.engines.state[site] === ENGINE_NONE, ATTACK_BLOW_TICKS + 2);
  run(w, 2);
  assert.equal(w.workers.step[f], 1, 'nothing left: the step ended');
  // Attack still offers "siege weapons", and "anything" includes them.
  assert.equal(ATTACK_TARGETS[ATTACK_ENGINES], 'siege weapons');
  const a = spawnWorker(w, 1, 50, 10, DIR_N);
  const c2 = weapon(w, ENGINE_CATAPULT, 0, 52, 10);
  assign(w, 1, [a], scroll(w, 1, [[D_ATTACK, ATTACK_ANY, 0, 0, 0, 0], STAY]));
  runUntil(w, () => w.workers.action[a] === ACT_ATTACK_ENGINE && w.workers.actTarget[a] === c2, 60);
});

test('ten armed workers destroy a catapult in about 20 seconds and a trebuchet in about 40', () => {
  const secs = (kind) => {
    const w = flatWorld();
    const e = weapon(w, kind, 0, 30, 20);
    const crew = [];
    for (let k = 0; k < 10; k++) { const i = spawnWorker(w, 1, 28 + (k % 5), 22 + ((k / 5) | 0), DIR_N); arm(w, i, WEAPON_SPEAR); crew.push(i); }
    assign(w, 1, crew, scroll(w, 1, [[D_ATTACK, ATTACK_ENGINES, 0, 0, 0, 0], STAY]));
    return runUntil(w, () => w.engines.state[e] === ENGINE_NONE, 3000) / SEC;
  };
  const cat = secs(ENGINE_CATAPULT), treb = secs(ENGINE_TREBUCHET);
  console.log(`  ten spearmen: a catapult in ${cat} s, a trebuchet in ${treb} s`);
  assert.ok(cat >= 15 && cat <= 25, `catapult ${cat} s`);
  assert.ok(treb >= 32 && treb <= 48, `trebuchet ${treb} s`);
});

test('a destroyed weapon is gone with its ammunition; its crew\'s Fire step ends and the crew walks home', () => {
  const w = flatWorld();
  w.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(w, 0, 10, 20);
  const cat = weapon(w, ENGINE_CATAPULT, 0, 14, 20);
  w.engines.shot[cat] = ENGINE_AMMO_MAX;
  const crew = [spawnWorker(w, 0, 10, 20, DIR_E), spawnWorker(w, 0, 10, 20, DIR_E)];
  assign(w, 0, crew, scroll(w, 0, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 3], [D_FIRE, 1, 0, 0, 0, 0]]));
  runUntil(w, () => w.engines.crew[cat] === 2, 100);
  // Enemy guards beside it, out of the crew's area? No: the crew defend themselves; give the enemy
  // a quick kill of the weapon instead (its last blow), then watch the crew.
  w.engines.damage[cat] = ENGINES[ENGINE_CATAPULT].health - 1;
  const g = spawnWorker(w, 1, 15, 22, DIR_N);
  arm(w, g, WEAPON_SWORD);
  w.workers.health[g] = 255;
  assign(w, 1, [g], scroll(w, 1, [[D_ATTACK, ATTACK_ENGINES, 0, 0, 0, 0], STAY]));
  runUntil(w, () => w.engines.state[cat] === ENGINE_NONE, ATTACK_BLOW_TICKS + 20);
  assert.equal(w.engines.shot[cat], 0, 'its ammunition went with it');
  run(w, 3);
  for (const i of crew) if (alive(w, i)) assert.ok(w.workers.homeWhy[i] === HOME_ROUND || w.workers.fight[i] !== 0, 'the crew walks home (or defends itself)');
});

// ---------------------------------------------------------------------------------------------
// 6a. A guard is not stuck with its last orders
// ---------------------------------------------------------------------------------------------

/** Player 0's castle (home tile (10, 20)) and a guard of its standing at its post (20, 20). */
function guardWorld() {
  const w = flatWorld();
  w.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(w, 0, 10, 20);
  const g = spawnWorker(w, 0, 10, 20, DIR_E);
  arm(w, g, WEAPON_SWORD);
  const id = scroll(w, 0, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 10], GUARD]);
  assign(w, 0, [g], id);
  runUntil(w, () => w.workers.step[g] === 1 && w.workers.x[g] === 20, 200);
  return { w, g, id };
}

test('a guard handed another scroll leaves its post at once (a fight it chose included), walks home and starts the new job', () => {
  const { w, g } = guardWorld();
  const e = spawnWorker(w, 1, 24, 20, DIR_W);
  assert.ok(applyCommand(w, { t: 'quick', p: 1, workers: [workerHandle(w, e)], order: 'halt' }));
  run(w, 2);
  assert.equal(w.workers.foe[g], workerHandle(w, e), 'it went for the enemy');
  const job = scroll(w, 0, [[D_MOVE, DIR_S, 0, 0, LIMIT_TILES, 3], STAY]);
  assign(w, 0, [g], job);
  assert.equal(w.workers.homeWhy[g], HOME_NEW_JOB, 'at once on its way home');
  assert.equal(w.workers.foe[g], NO_FOE, 'the fight it chose is forgotten');
  runUntil(w, () => w.workers.homeWhy[g] === HOME_NONE, 300);
  runUntil(w, () => w.workers.y[g] >= 23, 100);
  assert.ok(Math.abs(w.workers.x[g] - 10) <= 2, 'the new job, from home');
});

test('editing a guard\'s scroll: the guard gives its round up, walks home and starts the new lists', () => {
  const { w, g, id } = guardWorld();
  run(w, 300);
  assert.equal(w.workers.step[g], 1, 'guarding');
  assert.ok(applyCommand(w, { t: 'editScroll', p: 0, id, scroll: { name: 'g', colour: 0, main: [[D_MOVE, DIR_N, 0, 0, LIMIT_TILES, 4], GUARD] } }));
  assert.equal(w.workers.homeWhy[g], HOME_NEW_JOB, 'it leaves its post at once');
  assert.equal(w.workers.step[g], 0);
  runUntil(w, () => w.workers.homeWhy[g] === HOME_NONE, 300);
  runUntil(w, () => w.workers.step[g] === 1, 100);
  assert.ok(w.workers.y[g] <= 17, 'guarding where the new lists say');
});

test('shares reach guards on their posts: lowering a job\'s share sends guards home to the other job within JOB_CHECK_TICKS', () => {
  const w = flatWorld();
  w.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(w, 0, 10, 20);
  const A = scroll(w, 0, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 10], GUARD]);
  const B = scroll(w, 0, [[D_MOVE, DIR_S, 0, 0, LIMIT_TILES, 3], STAY]);
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: A, n: 3 }));
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: B, n: 0 }));
  const crew = [0, 1, 2].map(() => spawnWorker(w, 0, 10, 20, DIR_E));
  assign(w, 0, crew, -1);
  runUntil(w, () => crew.every((i) => w.workers.x[i] === 20 && w.workers.step[i] === 1), 300);
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: A, n: 1 }));
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: B, n: 2 }));
  const slotB = w.scrolls.findIndex((s) => s && s.id === B && s.owner === 0);
  runUntil(w, () => w.scrolls[slotB].followers === 2, JOB_CHECK_TICKS + 5);
  const leaving = crew.filter((i) => w.workers.scroll[i] === slotB);
  for (const i of leaving) assert.equal(w.workers.homeWhy[i], HOME_NEW_JOB, 'it ends its round and walks home');
  runUntil(w, () => leaving.every((i) => w.workers.y[i] >= 23), 400);
  run(w, 2 * JOB_CHECK_TICKS);
  assert.equal(crew.filter((i) => w.workers.x[i] === 20).length, 1, 'one guard stays');
});

test('the editor\'s default limits: Guard here 60 seconds, Move 10 tiles, Wait 10 seconds, none for the rest; no limit stays possible', () => {
  assert.deepEqual(DIRECTIVES[D_GUARD].limitDefault, { kind: LIMIT_TICKS, value: 60 * SEC });
  assert.deepEqual(DIRECTIVES[D_MOVE].limitDefault, { kind: LIMIT_TILES, value: 10 });
  assert.deepEqual(DIRECTIVES[D_WAIT].limitDefault, { kind: LIMIT_TICKS, value: 10 * SEC });
  for (const row of DIRECTIVES) {
    assert.ok(row.limits.includes(row.limitDefault.kind), `${row.key}: its default is allowed`);
    assert.ok(row.limitsOffered.includes(row.limitDefault.kind), `${row.key}: and offered`);
    if (![D_GUARD, D_MOVE, D_WAIT].includes(row.id)) assert.deepEqual(row.limitDefault, { kind: LIMIT_NONE, value: 0 }, row.key);
  }
  assert.ok(DIRECTIVES[D_GUARD].limits.includes(LIMIT_NONE), 'a guard can still hold its place for good');
  assert.deepEqual(DIRECTIVES.filter((r) => r.endless).map((r) => r.key), ['wait', 'fight', 'guard', 'keeparcher']);
  // A guard with the default limit: out, a minute at its post, home, and out again.
  const w = flatWorld();
  w.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(w, 0, 10, 20);
  const g = spawnWorker(w, 0, 10, 20, DIR_E);
  assign(w, 0, [g], scroll(w, 0, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 6], [D_GUARD, 0, 0, 0, LIMIT_TICKS, 60 * SEC]]));
  runUntil(w, () => w.workers.x[g] === 16, 200);
  runUntil(w, () => w.workers.homeWhy[g] === HOME_ROUND, 60 * SEC + 50);
  runUntil(w, () => w.workers.homeWhy[g] === HOME_NONE && w.workers.step[g] === 1 && w.workers.x[g] >= 15, 400); // (a round starts within 2 tiles of home)
});

// ---------------------------------------------------------------------------------------------
// 6b. A guard does not chase beyond its area
// ---------------------------------------------------------------------------------------------

test('a guard never follows an enemy further than SENSE_RADIUS from its post, and walks back; Fight follows on', () => {
  const chase = (step) => {
    const w = flatWorld(96, 48);
    const g = spawnWorker(w, 0, 20, 20, DIR_E);
    arm(w, g, WEAPON_SWORD);
    assign(w, 0, [g], scroll(w, 0, [step, STAY]));
    const e = spawnWorker(w, 1, 24, 20, DIR_E);
    w.workers.health[e] = 255;
    assign(w, 1, [e], scroll(w, 1, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 60], STAY])); // it runs east
    let far = 0;
    for (let t = 0; t < 500; t++) { stepWorld(w); far = Math.max(far, w.workers.x[g] - 20); }
    return { w, g, far };
  };
  const guard = chase(GUARD);
  assert.ok(guard.far <= SENSE_RADIUS, `the guard went ${guard.far} tiles from its post`);
  assert.ok(guard.far >= 2, 'it did go after the enemy');
  assert.deepEqual([guard.w.workers.x[guard.g], guard.w.workers.y[guard.g]], [20, 20], 'back at its post');
  const fight = chase(FIGHT);
  assert.ok(fight.far > SENSE_RADIUS, `Fight followed ${fight.far} tiles`);
  assert.ok(DIR_W >= 0 && DIR_S >= 0 && ENGINE_READY > 0 && HOME_NONE === 0);
});
