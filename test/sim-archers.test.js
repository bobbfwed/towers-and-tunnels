// Keep archers (0.1.01; the owner after the first play of 0.1: "the archers stay in the keep and
// shoot from its windows. They can't be attacked directly, and they are a passive defense for the
// castle that an enemy must overcome", only by siege). The step "Shoot from the keep", the archers'
// arrows, the keep that cannot be taken while one is inside, siege hits that fell them, and how they
// come out. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_N, DIR_E, DIR_W, RES_WOOD, RESOURCES, LIMIT_TICKS, LIMIT_TILES, W_NONE,
  WORKER_HEALTH, HAND_WEAPONS, WEAPON_SPEAR, WEAPON_SWORD, PIECE_KEEP, KEEP_HOLD_TICKS, ARCHERS_MAX,
  ARCHER_TICKS, ARCHER_RANGE, ARCHER_DAMAGE, ARCHER_SHOTS_PER_WOOD, ARCHER_EVENTS_MAX, JOB_CHECK_TICKS,
  ROUND_RETRY_TICKS, ENGINE_CATAPULT, BEATEN_TAKEN, LIMIT_NONE,
} from '../src/sim/constants.js';
import { D_KEEP_ARCHER, D_WAIT, D_MOVE, D_FIGHT, D_GUARD, DIRECTIVES, validStep } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addStore, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, workerHandle, HOME_GAVE_UP, HOME_RETRY, NO_FOE } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { addPiece, damagePiece, P_STANDING } from '../src/sim/pieces.js';
import { blast } from '../src/sim/blast.js';
import { addEngineSite, finishEngine } from '../src/sim/engines.js';
import { ENGINE_NONE } from '../src/sim/engine-store.js';
import { seekEnemy } from '../src/sim/fight.js';
import { firstArcher, archersIn } from '../src/sim/archers.js';
import {
  castleInfo, createCastleInfo, workerInfo, createWorkerInfo, fillRoster, createRoster, archerShotsSince,
} from '../src/sim/roster.js';

const GROUND = 10;
const FEET = GROUND + 1;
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

/** A new scroll for player p; returns its id. */
function scroll(w, p, main, extra = {}) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: `s${w.nextScrollId[p]}`, colour: 0, main, ...extra } }));
  return w.lastScrollId;
}
function assign(w, p, workers, id) {
  assert.ok(applyCommand(w, { t: 'assign', p, id, workers: workers.map((i) => workerHandle(w, i)) }));
}
const halt = (w, p, i) => assert.ok(applyCommand(w, { t: 'quick', p, workers: [workerHandle(w, i)], order: 'halt' }));

/** A castle record for player p with a 5 by 5 keep at (kx, ky) and its home tile at (gx, gy). */
function castle(w, p, kx, ky, gx, gy) {
  w.castles.push({ x: kx + 2, y: ky + 2, gateX: gx, gateY: gy, owner: p, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  const k = w.castles.length - 1;
  addStore(w, p, gx, gy);
  w.castles[k].keep = addPiece(w, PIECE_KEEP, p, kx, ky, FEET, false, k);
  return k;
}

const ARCHER = [D_KEEP_ARCHER, 0, 0, 0, 0, 0];
const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const alive = (w, i) => w.workers.state[i] !== W_NONE;
// Player 0's keep at (5, 20) .. (9, 24), its centre tile (7, 22), its home tile (14, 22).
const CX = 7, CY = 22;

/** Player 0's castle and `n` archers of its, inside its keep. */
function archerWorld(n = 1, wood = 0) {
  const w = flatWorld();
  const k = castle(w, 0, 5, 20, 14, 22);
  w.stock[0 * RES + RES_WOOD] = wood;
  const archers = [];
  for (let m = 0; m < n; m++) archers.push(spawnWorker(w, 0, 14, 22, DIR_E));
  const id = scroll(w, 0, [ARCHER]);
  assign(w, 0, archers, id);
  runUntil(w, () => archers.every((i) => w.workers.inKeep[i] !== 0), 200);
  return { w, k, archers, id };
}

test('the table: Shoot from the keep is a row; the archers\' numbers', () => {
  const row = DIRECTIVES[D_KEEP_ARCHER];
  assert.deepEqual([row.key, row.name, row.category, row.args.length], ['keeparcher', 'Shoot from the keep', 'fight', 0]);
  assert.deepEqual(row.limits, [LIMIT_NONE, LIMIT_TICKS]);
  assert.equal(row.endless, true);
  assert.ok(validStep(ARCHER, 0));
  assert.ok(!validStep([D_KEEP_ARCHER, 0, 0, 0, LIMIT_TILES, 5], 0));
  assert.deepEqual([ARCHERS_MAX, ARCHER_TICKS, ARCHER_RANGE, ARCHER_DAMAGE, ARCHER_SHOTS_PER_WOOD], [6, 30, 10, 2, 5]);
  assert.equal(JOB_CHECK_TICKS, ROUND_RETRY_TICKS * 5);
});

test('an archer walks home, goes into its keep and leaves the map: nothing strikes, chooses or blasts it there', () => {
  const w = flatWorld();
  const k = castle(w, 0, 5, 20, 14, 22);
  const a = spawnWorker(w, 0, 20, 22, DIR_E); // six tiles east of home: it walks home first
  assign(w, 0, [a], scroll(w, 0, [ARCHER]));
  const t = runUntil(w, () => w.workers.inKeep[a] !== 0, 300);
  assert.ok(t >= 30, 'it walked home first');
  assert.equal(w.workers.inKeep[a], k + 1);
  const pc = w.pieces, keep = w.castles[k].keep;
  assert.deepEqual([w.workers.x[a], w.workers.y[a], w.workers.z[a]], [CX, CY, pc.z[keep] + pc.sz[keep]], 'drawn on the keep\'s top');
  const info = workerInfo(w, a, createWorkerInfo());
  assert.equal(info.inKeep, true);
  assert.equal(info.keepCastle, k);
  // Enemies right at the keep, on Fight and Guard here: they never choose it, and it takes nothing.
  const enemies = [];
  for (const [x, y] of [[4, 22], [10, 22], [7, 19], [7, 25]]) {
    const e = spawnWorker(w, 1, x, y, DIR_N);
    w.workers.weapon[e] = WEAPON_SWORD; w.workers.weaponBlows[e] = HAND_WEAPONS[WEAPON_SWORD].blows;
    enemies.push(e);
  }
  assert.equal(seekEnemy(w, enemies[0]), -1, 'not in anybody\'s area');
  const fightId = scroll(w, 1, [[D_FIGHT, 0, 0, 0, 0, 0], STAY]);
  const guardId = scroll(w, 1, [[D_GUARD, 0, 0, 0, 0, 0]]);
  // (Without a castle player 1 has no home: they start where they stand.)
  assign(w, 1, enemies.slice(0, 2), fightId);
  assign(w, 1, enemies.slice(2), guardId);
  run(w, 400);
  assert.ok(alive(w, a));
  assert.equal(w.workers.health[a], WORKER_HEALTH, 'struck by nobody');
  for (const e of enemies) assert.equal(w.workers.foe[e], NO_FOE);
  // A blast right where it is drawn (not a siege shot) kills nobody inside.
  blast(w, CX, CY, w.workers.z[a], 3);
  assert.ok(alive(w, a), 'a blast does not reach inside');
  assert.equal(w.pieces.state[keep], P_STANDING);
});

test('archers fell an unarmed crowd at the range and not beyond; every five shots cost a wood; the page reads each shot', () => {
  const { w, k, archers } = archerWorld(1, 10);
  const near = spawnWorker(w, 1, CX + ARCHER_RANGE, CY, DIR_N);   // 10 tiles from the centre
  const far = spawnWorker(w, 1, CX + ARCHER_RANGE + 1, CY + 3, DIR_N);
  halt(w, 1, near); halt(w, 1, far);
  const t = runUntil(w, () => !alive(w, near), 2000);
  const shots = WORKER_HEALTH / ARCHER_DAMAGE;
  console.log(`  one archer felled an unarmed worker in ${(t / 20).toFixed(1)} s (${shots} shots)`);
  assert.ok(t >= (shots - 1) * ARCHER_TICKS && t <= (shots + 1) * ARCHER_TICKS, `${t} ticks`);
  assert.equal(w.workers.health[far], WORKER_HEALTH, 'one tile further: never hit');
  assert.equal(w.stock[RES_WOOD], 10 - shots / ARCHER_SHOTS_PER_WOOD, '4 wood for 20 arrows');
  assert.equal(w.arrows[0], 0, 'the quiver is empty after a multiple of five');
  const out = [];
  const total = archerShotsSince(w, 0, out);
  assert.equal(total, shots);
  assert.equal(out.length, shots);
  assert.deepEqual([out[0].castle, out[0].keep, out[0].owner, out[0].x, out[0].y, out[0].felled], [k, w.castles[k].keep, 0, CX + ARCHER_RANGE, CY, false]);
  assert.equal(out[shots - 1].felled, true, 'the last one felled it');
  assert.equal(archerShotsSince(w, total, out), total);
  assert.equal(out.length, 0, 'nothing new');
  run(w, 300);
  assert.equal(w.workers.health[far], WORKER_HEALTH);
  // Six archers: one unarmed worker every five seconds.
  const six = archerWorld(6, 100);
  const crowd = [];
  for (let m = 0; m < 4; m++) { const e = spawnWorker(six.w, 1, CX + 4 + m, CY + 4, DIR_N); halt(six.w, 1, e); crowd.push(e); }
  const t6 = runUntil(six.w, () => crowd.every((e) => !alive(six.w, e)), 3000);
  console.log(`  six archers felled four unarmed workers in ${(t6 / 20).toFixed(1)} s`);
  assert.ok(t6 <= 4 * 5 * 20 + 2 * ARCHER_TICKS, `${t6} ticks`);
  assert.ok(archerShotsSince(six.w, 0, out) >= 4 * shots);
  assert.equal(out.length, ARCHER_EVENTS_MAX, 'the ring keeps the last ARCHER_EVENTS_MAX');
  assert.ok(archers.length === 1);
});

test('no wood, no shots; a wood gives five', () => {
  const { w } = archerWorld(1, 0);
  const e = spawnWorker(w, 1, CX + 5, CY, DIR_N);
  halt(w, 1, e);
  run(w, 10 * ARCHER_TICKS);
  assert.equal(w.workers.health[e], WORKER_HEALTH, 'no wood: not a single arrow');
  assert.equal(archerShotsSince(w, 0, []), 0);
  w.stock[RES_WOOD] = 1;
  run(w, 10 * ARCHER_TICKS);
  assert.equal(w.workers.health[e], WORKER_HEALTH - ARCHER_SHOTS_PER_WOOD * ARCHER_DAMAGE, 'five arrows from one wood');
  assert.equal(w.stock[RES_WOOD], 0);
});

test('the keep cannot be taken while an archer is inside; a direct siege hit fells the first in, and then it can', () => {
  const { w, k, archers } = archerWorld(2, 0);
  // The two went in on the same tick: the lower slot first. Make the second the earlier.
  w.workers.keepSince[archers[1]] -= 5;
  assert.equal(firstArcher(w, k), archers[1]);
  const info = castleInfo(w, k, createCastleInfo());
  assert.equal(info.archers, 2);
  assert.deepEqual([...info.archerSlots.slice(0, 2)], [archers[1], archers[0]], 'in the order they went in');
  assert.equal(info.archerHandles[0], workerHandle(w, archers[1]));
  assert.equal(fillRoster(w, 0, createRoster()).archers, 2);
  const s = spawnWorker(w, 1, 3, 22, DIR_E); // two tiles west of the keep: within KEEP_REACH
  w.workers.weapon[s] = WEAPON_SPEAR; w.workers.weaponBlows[s] = HAND_WEAPONS[WEAPON_SPEAR].blows;
  halt(w, 1, s);
  run(w, KEEP_HOLD_TICKS + 50);
  assert.equal(w.castles[k].hold, 0, 'the hold counter never ran');
  assert.equal(w.castles[k].taken, -1);
  // A siege shot hits the keep's west face: the one who went in first falls; the other stays.
  const keep = w.castles[k].keep, health = w.pieces.health[keep];
  blast(w, 5, 22, FEET + 4, 2, 45);
  assert.ok(!alive(w, archers[1]), 'the first in fell');
  assert.ok(alive(w, archers[0]));
  assert.equal(w.pieces.health[keep], health - 45, 'and the keep took its damage');
  run(w, 100);
  assert.equal(w.castles[k].hold, 0, 'one archer still inside');
  // A shot that misses the keep (the ground beside it) fells nobody.
  blast(w, 7, 28, GROUND, 2, 45);
  assert.equal(archersIn(w, k), 1);
  blast(w, 5, 21, FEET + 4, 2, 45);
  assert.equal(archersIn(w, k), 0);
  run(w, KEEP_HOLD_TICKS + 1);
  assert.equal(w.castles[k].beatenHow, BEATEN_TAKEN, 'now it is taken');
  assert.equal(w.castles[k].takenBy, 1);
});

test('when the keep falls, everyone inside dies with it', () => {
  const { w, k, archers } = archerWorld(3, 0);
  damagePiece(w, w.castles[k].keep, 100000);
  for (const a of archers) assert.ok(!alive(w, a));
  assert.equal(archersIn(w, k), 0);
});

test('the seventh archer is turned away: it gives its round up, waits at home and tries again', () => {
  const w = flatWorld();
  castle(w, 0, 5, 20, 14, 22);
  const crowd = [];
  for (let m = 0; m < ARCHERS_MAX + 1; m++) crowd.push(spawnWorker(w, 0, 14, 22, DIR_E));
  assign(w, 0, crowd, scroll(w, 0, [ARCHER]));
  run(w, 5);
  const inside = crowd.filter((i) => w.workers.inKeep[i] !== 0);
  const out = crowd.filter((i) => w.workers.inKeep[i] === 0);
  assert.equal(inside.length, ARCHERS_MAX);
  assert.equal(out.length, 1);
  assert.ok(w.workers.stuckTimer[out[0]] > 0, 'marked stuck');
  assert.ok([HOME_GAVE_UP, HOME_RETRY].includes(w.workers.homeWhy[out[0]]));
  // One inside comes out (a quick order): the seventh gets in on its next try.
  halt(w, 0, inside[0]);
  assert.equal(w.workers.inKeep[inside[0]], 0);
  runUntil(w, () => w.workers.inKeep[out[0]] !== 0, ROUND_RETRY_TICKS + 10);
});

test('a quick order, a new scroll or a time limit brings an archer out at the home tile', () => {
  const { w, archers } = archerWorld(3, 0);
  const [a, b, c] = archers;
  halt(w, 0, a);
  assert.deepEqual([w.workers.inKeep[a], w.workers.x[a], w.workers.y[a], w.workers.z[a]], [0, 14, 22, FEET], 'out at home');
  assert.equal(w.workers.halted[a], 1);
  run(w, 50);
  assert.equal(w.workers.inKeep[a], 0, 'halted: it stays out');
  assign(w, 0, [b], scroll(w, 0, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 3], STAY]));
  assert.equal(w.workers.inKeep[b], 0);
  runUntil(w, () => w.workers.x[b] === 17, 60);
  // A time limit on the step: out after it, and the list goes on.
  assign(w, 0, [c], scroll(w, 0, [[D_KEEP_ARCHER, 0, 0, 0, LIMIT_TICKS, 100], [D_MOVE, DIR_N, 0, 0, LIMIT_TILES, 2], STAY]));
  runUntil(w, () => w.workers.inKeep[c] !== 0, 10);
  run(w, 90);
  assert.notEqual(w.workers.inKeep[c], 0);
  runUntil(w, () => w.workers.inKeep[c] === 0, 20);
  runUntil(w, () => w.workers.y[c] === 20, 60);
});

test('lowering the share brings archers out; raising it fills the keep again', () => {
  const w = flatWorld();
  const k = castle(w, 0, 5, 20, 14, 22);
  const crowd = [];
  for (let m = 0; m < 6; m++) crowd.push(spawnWorker(w, 0, 14, 22, DIR_E));
  const A = scroll(w, 0, [ARCHER]);
  const B = scroll(w, 0, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 2], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 4000]]);
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: A, n: 6 }));
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: B, n: 0 }));
  assign(w, 0, crowd, -1); // jobless at home: they take the managed job
  runUntil(w, () => archersIn(w, k) === 6, 100);
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: A, n: 2 }));
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: B, n: 4 }));
  const t = runUntil(w, () => archersIn(w, k) === 2, JOB_CHECK_TICKS + 20);
  console.log(`  four archers came out ${t} ticks after the share was lowered`);
  run(w, 100);
  assert.equal(archersIn(w, k), 2, 'two stay');
  assert.equal(crowd.filter((i) => w.workers.x[i] === 16).length, 4, 'four went to the other job');
  // Raised again: those on the other (endless) job change at their next check and go in.
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: A, n: 6 }));
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: B, n: 0 }));
  runUntil(w, () => archersIn(w, k) === 6, JOB_CHECK_TICKS + 100);
});

test('a beaten player\'s archers stop; archers are live workers for the cap and the price of a worker', () => {
  const { w, archers } = archerWorld(2, 50);
  // Player 0 is beaten some other way than its keep (a hand-made mark, for the test).
  w.beaten[0] = 1;
  const e = spawnWorker(w, 1, CX + 5, CY, DIR_N);
  halt(w, 1, e);
  run(w, 5 * ARCHER_TICKS);
  assert.equal(w.workers.health[e], WORKER_HEALTH, 'no arrows');
  w.beaten[0] = 0;
  assert.equal(w.workers.alive, 3);
  // The worker cap counts them: with a cap of 2 no new worker comes out.
  w.rules = { ...w.rules, workerCap: 2, spawnTicks: 5 };
  w.stock[0 * RES + 3] = 100;
  run(w, 20);
  let mine = 0;
  for (let i = 0; i < w.workers.count; i++) if (alive(w, i) && w.workers.owner[i] === 0) mine++;
  assert.equal(mine, archers.length, 'no new worker: the archers fill the cap');
});

test('the checksum and copies cover the archers; a match with archers and a destroyed weapon replays exactly', () => {
  const build = () => {
    const w = flatWorld();
    castle(w, 0, 5, 20, 14, 22);
    castle(w, 1, 52, 20, 44, 22);
    w.stock[0 * RES + RES_WOOD] = 40;
    for (let m = 0; m < 3; m++) spawnWorker(w, 0, 14, 22, DIR_E);
    for (let m = 0; m < 6; m++) {
      const e = spawnWorker(w, 1, 44, 22, DIR_W);
      w.workers.weapon[e] = WEAPON_SPEAR; w.workers.weaponBlows[e] = HAND_WEAPONS[WEAPON_SPEAR].blows;
    }
    const cat = addEngineSite(w, ENGINE_CATAPULT, 0, 30, 30, DIR_E);
    finishEngine(w, cat);
    return w;
  };
  const w = build();
  w.recording = true;
  const archers = [0, 1, 2], raiders = [3, 4, 5], guards = [6, 7, 8];
  assign(w, 0, archers, scroll(w, 0, [ARCHER]));
  assign(w, 1, raiders, scroll(w, 1, [[D_MOVE, DIR_W, 0, 0, LIMIT_TILES, 31], [D_FIGHT, 0, 0, 0, 0, 0], STAY]));
  assign(w, 1, guards, scroll(w, 1, [[D_MOVE, DIR_W, 0, 0, LIMIT_TILES, 14], [D_MOVE, 4, 0, 0, LIMIT_TILES, 8], [D_GUARD, 0, 0, 0, 0, 0]]));
  const before = stateChecksum(w);
  run(w, 400);
  assert.notEqual(stateChecksum(w), before);
  const copy = cloneWorld(w);
  assert.equal(stateChecksum(copy), stateChecksum(w));
  run(w, 2000); run(copy, 2000);
  assert.equal(stateChecksum(copy), stateChecksum(w), 'the copy went on exactly as the original');
  assert.equal(w.engines.state[0], ENGINE_NONE, 'the guards destroyed the catapult');
  assert.ok(archerShotsSince(w, 0, []) > 0, 'the archers shot');
  let raidersDead = 0;
  for (const i of raiders) if (!alive(w, i)) raidersDead++;
  console.log(`  replay match: ${archerShotsSince(w, 0, [])} arrows, ${raidersDead} of 3 raiders felled, catapult destroyed`);
  const again = replayCommands(build(), w.commandLog, 2400);
  assert.equal(stateChecksum(again), stateChecksum(w), 'the replay reached the same state');
  // The checksum sees the new fields.
  const sum = stateChecksum(w);
  const inside = archers.find((i) => alive(w, i) && w.workers.inKeep[i] !== 0);
  w.workers.keepSince[inside]++;
  assert.notEqual(stateChecksum(w), sum, 'keepSince');
  w.workers.keepSince[inside]--;
  w.arrows[0] ^= 1;
  assert.notEqual(stateChecksum(w), sum, 'the quiver');
  w.arrows[0] ^= 1;
  w.archerShots.x[0]++;
  assert.notEqual(stateChecksum(w), sum, 'the shots ring');
  w.archerShots.x[0]--;
  assert.equal(stateChecksum(w), sum);
  // A world where nobody ever went into a keep keeps the checksum it had (the new parts are 0).
  const plain = flatWorld();
  const p2 = cloneWorld(plain);
  assert.equal(stateChecksum(plain), stateChecksum(p2));
  assert.ok(DIR_W >= 0 && DIR_N >= 0);
});
