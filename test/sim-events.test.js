// The owner's fault in 0.1.00 (raiders on "Make weapon sword; Move east 62 tiles; Attack door" that
// walked to the enemy door, turned round and gave up) and the event log that records why steps end
// (0.1.01, brief section 9). Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_E, DIR_N, LIMIT_TICKS, LIMIT_TILES, PIECE_KEEP, PIECE_DOOR, PIECE_SEGMENT, PIECES,
  RESOURCES, RES_WOOD, RES_IRON, RES_STONE, RES_SHOT, WEAPON_SWORD, WEAPON_SPEAR, HAND_WEAPONS, TOOL_SHOVEL,
  TIER_WOOD, ATTACK_DOOR, ATTACK_KEEP, ATTACK_ANY, ENGINE_CATAPULT, EVENT_LOG_MAX, EVENT_KINDS, REASONS,
  EV_ROUND, EV_STEP_END, EV_GAVE_UP, EV_HOME, EV_UNLOAD, EV_JOB, EV_DIED, EV_PIECE_DAMAGED,
  EV_PIECE_BROKE, EV_ENGINE_READY, EV_ENGINE_GONE, EV_KEEP_HELD, EV_KEEP_TAKEN, EV_WORKER_MADE,
  WHY_WALL, WHY_DONE, WHY_LIMIT, WHY_NOTHING_NEAR, WHY_HAND_CANNOT, WHY_STOCK_NONE, WHY_ALREADY_HOLDS,
  WHY_HANDOUT, WHY_EDIT, WHY_SHARES, WHY_DIED_BLAST, WHY_DIED_BLOW, WHY_ROUND_END, WHY_BLOWS, KEEP_HOLD_TICKS,
  JOB_CHECK_TICKS, AMMO_SHOT, STUCK_SHOW,
} from '../src/sim/constants.js';
import {
  D_MOVE, D_WAIT, D_ATTACK, D_MAKE_WEAPON, D_MAKE_TOOL, D_MAKE_AMMO, D_COLLECT, D_TAKE, D_FIGHT,
} from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addStore, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, workerHandle, ACT_ATTACK, HOME_GAVE_UP, HOME_RETRY } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addPiece, damagePiece, P_STANDING } from '../src/sim/pieces.js';
import { blast } from '../src/sim/blast.js';
import { addEngineSite, deliverToEngine } from '../src/sim/engines.js';
import { eventsSince, workerInfo, createWorkerInfo } from '../src/sim/roster.js';
import { logEvent } from '../src/sim/events.js';

const GROUND = 10;
const FEET = GROUND + 1;
const RES = RESOURCES.length;

function flatWorld(width = 128, height = 48) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  w.rules = { ...w.rules, keepWorkers: 0 }; // these tests count workers and events exactly
  return w;
}
function run(w, n) { for (let k = 0; k < n; k++) stepWorld(w); }
function runUntil(w, cond, limit = 6000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}
function scroll(w, p, main, extra = {}) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: `s${w.nextScrollId[p]}`, colour: 0, main, ...extra } }));
  return w.lastScrollId;
}
function assign(w, p, workers, id) {
  assert.ok(applyCommand(w, { t: 'assign', p, id, workers: workers.map((i) => workerHandle(w, i)) }));
}
const events = (w, since = 0) => { const out = []; eventsSince(w, since, out); return out; };
const of = (w, i, kind) => events(w).filter((e) => e.slot === i && e.kind === kind);

/**
 * Player 0's castle with its home tile at (10, 20); player 1's castle: a keep at (70, 18) and a line
 * of stone segments along x = 66 with a door at (66, 19) .. (66, 20), its home tile at (65, 20).
 */
function raidWorld() {
  const w = flatWorld();
  w.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  addStore(w, 0, 10, 20);
  w.castles.push({ x: 72, y: 20, gateX: 65, gateY: 20, owner: 1, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  addStore(w, 1, 65, 20);
  w.castles[1].keep = addPiece(w, PIECE_KEEP, 1, 70, 18, FEET, false, 1);
  for (let y = 10; y < 30; y++) if (y !== 19 && y !== 20) addPiece(w, PIECE_SEGMENT, 1, 66, y, FEET);
  w.castles[1].door = addPiece(w, PIECE_DOOR, 1, 66, 19, FEET, true, 1);
  w.stock[0 * RES + RES_IRON] = 10; w.stock[0 * RES + RES_WOOD] = 10;
  return w;
}

// ---------------------------------------------------------------------------------------------
// 9a. The fault
// ---------------------------------------------------------------------------------------------

test('the owner\'s raiders: a Move blocked by the enemy door ends, and the Attack that follows strikes the door, from either start', () => {
  // The Move is 56 tiles: from the home tile (10) it ends at 66 = the door; from two tiles out
  // (where a worker's round starts after it walked home) the door stops it after 54. Until 0.1.01
  // both cases counted as a failed step: home, wait, again, for ever (reproduced on the 0.1.00 code
  // on seeds 1 to 4: the worker starting off the home tile turned round at the door every round).
  for (const startX of [10, 12]) {
    for (const what of [ATTACK_DOOR, ATTACK_ANY]) {
      const w = raidWorld();
      const i = spawnWorker(w, 0, startX, 20, DIR_E);
      assign(w, 0, [i], scroll(w, 0, [[D_MAKE_WEAPON, WEAPON_SWORD, 0, 0, LIMIT_TICKS, 120], [D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 56], [D_ATTACK, what, 0, 0, 0, 0]]));
      runUntil(w, () => w.workers.action[i] === ACT_ATTACK, 1200);
      assert.equal(w.workers.actTarget[i], w.castles[1].door, `start ${startX}, target ${what}: the door`);
      assert.equal(w.workers.x[i], 65, 'beside it');
      assert.equal(w.workers.stuckTimer[i], 0, 'never marked stuck');
      const ends = of(w, i, EV_STEP_END).filter((e) => e.a === D_MOVE);
      assert.equal(ends.length, 1);
      assert.equal(ends[0].why, WHY_WALL, 'the Move ended: blocked by a castle wall or door');
      run(w, 200);
      assert.ok(w.pieces.health[w.castles[1].door] < PIECES[PIECE_DOOR].health, 'and the door takes blows');
    }
  }
});

test('Attack keep with hand weapons: the step ends at once and says why (stone needs siege weapons)', () => {
  const w = raidWorld();
  const i = spawnWorker(w, 0, 66, 17, DIR_E); // inside the line, beside the keep
  w.workers.weapon[i] = WEAPON_SWORD; w.workers.weaponBlows[i] = HAND_WEAPONS[WEAPON_SWORD].blows;
  assign(w, 0, [i], scroll(w, 0, [[D_ATTACK, ATTACK_KEEP, 0, 0, 0, 0], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 3000]]));
  // (No castle near for player 0's worker? It has one: it walks home first. Halt it there instead.)
  run(w, 1);
  const w2 = flatWorld();
  w2.castles.push({ x: 72, y: 20, gateX: 65, gateY: 20, owner: 1, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  w2.castles[0].keep = addPiece(w2, PIECE_KEEP, 1, 70, 18, FEET, false, 0);
  const j = spawnWorker(w2, 0, 68, 20, DIR_E); // player 0 has no castle here: its round starts at once
  w2.workers.weapon[j] = WEAPON_SWORD; w2.workers.weaponBlows[j] = HAND_WEAPONS[WEAPON_SWORD].blows;
  assign(w2, 0, [j], scroll(w2, 0, [[D_ATTACK, ATTACK_KEEP, 0, 0, 0, 0], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 3000]]));
  run(w2, 2);
  assert.equal(w2.workers.step[j], 1, 'the Attack ended at once');
  const info = workerInfo(w2, j, createWorkerInfo());
  assert.equal(info.troubleWhy, WHY_HAND_CANNOT);
  assert.equal(info.troubleText, 'nothing here a hand weapon can damage: stone needs siege weapons');
  assert.deepEqual([info.troubleX, info.troubleY], [68, 20]);
  assert.ok(i >= 0);
});

test('Make weapon, Make tool and Make ammunition succeed at once when the worker already holds the thing (round after round)', () => {
  const w = raidWorld();
  w.stock[0 * RES + RES_IRON] = 0; w.stock[0 * RES + RES_WOOD] = 0; w.stock[0 * RES + RES_STONE] = 0;
  const a = spawnWorker(w, 0, 10, 20, DIR_E);
  w.workers.weapon[a] = WEAPON_SWORD; w.workers.weaponBlows[a] = 10; // worn: well under half
  const b = spawnWorker(w, 0, 10, 21, DIR_E);
  w.workers.toolKind[b] = TOOL_SHOVEL; w.workers.toolTier[b] = TIER_WOOD; w.workers.toolUses[b] = 3;
  const c = spawnWorker(w, 0, 10, 19, DIR_E);
  w.workers.loadRes[c] = RES_SHOT; w.workers.loadAmount[c] = 2;
  const wait = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 20];
  assign(w, 0, [a], scroll(w, 0, [[D_MAKE_WEAPON, WEAPON_SWORD, 0, 0, 0, 0], wait]));
  assign(w, 0, [b], scroll(w, 0, [[D_MAKE_TOOL, TOOL_SHOVEL, 0, 0, 0, 0], wait]));
  run(w, 3);
  for (const i of [a, b]) {
    assert.equal(w.workers.step[i], 1, 'done at once, though the stock cannot pay');
    assert.equal(w.workers.stuckTimer[i], 0);
    assert.equal(of(w, i, EV_STEP_END)[0].why, WHY_ALREADY_HOLDS);
  }
  // Several rounds: never stuck, the same weapon kept.
  run(w, 300);
  assert.ok(of(w, a, EV_ROUND).length >= 3, 'round after round');
  assert.equal(of(w, a, EV_GAVE_UP).length, 0);
  assert.equal(w.workers.weapon[a], WEAPON_SWORD);
  // Ammunition: some of it in its arms, the stock cannot pay for more (no castle: starts here).
  const v = flatWorld();
  v.castles.push({ x: 5, y: 20, gateX: 10, gateY: 20, owner: 0 });
  addStore(v, 0, 10, 20);
  const d = spawnWorker(v, 0, 10, 20, DIR_E);
  assign(v, 0, [d], scroll(v, 0, [[D_MAKE_AMMO, AMMO_SHOT, 0, 0, 0, 0], wait]));
  v.workers.loadRes[d] = RES_SHOT; v.workers.loadAmount[d] = 2; // (as if made last round)
  run(v, 2);
  assert.equal(v.workers.step[d], 1);
  assert.equal(v.workers.stuckTimer[d], 0);
  // With nothing held and nothing in stock: cannot (stuck, and the reason).
  const e = spawnWorker(v, 0, 10, 21, DIR_E);
  assign(v, 0, [e], scroll(v, 0, [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, 0, 0], wait]));
  run(v, 2);
  assert.ok(v.workers.stuckTimer[e] > 0);
  assert.equal(v.workers.troubleWhy[e], WHY_STOCK_NONE);
  assert.ok(c >= 0);
});

test('every step that ends without doing anything records why', () => {
  const w = raidWorld();
  const a = spawnWorker(w, 0, 10, 20, DIR_E);
  assign(w, 0, [a], scroll(w, 0, [[D_COLLECT, RES_WOOD, 0, 0, 0, 0]])); // no trees anywhere
  const b = spawnWorker(w, 0, 10, 21, DIR_E);
  assign(w, 0, [b], scroll(w, 0, [[D_TAKE, RES_STONE, 0, 0, 0, 0]])); // the stock has no stone
  run(w, 3);
  assert.equal(of(w, a, EV_GAVE_UP)[0].why, WHY_NOTHING_NEAR);
  assert.equal(of(w, b, EV_GAVE_UP)[0].why, WHY_STOCK_NONE);
  assert.equal(workerInfo(w, a, createWorkerInfo()).troubleText, 'nothing of that kind within 6 tiles');
  assert.equal(REASONS[WHY_STOCK_NONE].text, 'the stock has none');
  // A time limit, a done step.
  const c = spawnWorker(w, 0, 10, 19, DIR_E);
  assign(w, 0, [c], scroll(w, 0, [[D_WAIT, 0, 0, 0, LIMIT_TICKS, 5], [D_MOVE, DIR_N, 0, 0, LIMIT_TILES, 1]]));
  run(w, 30);
  const ends = of(w, c, EV_STEP_END);
  assert.deepEqual(ends.slice(0, 2).map((e) => e.why), [WHY_LIMIT, WHY_LIMIT]);
  assert.ok(STUCK_SHOW > 0 && WHY_DONE > 0 && HOME_GAVE_UP > 0 && HOME_RETRY > 0);
});

// ---------------------------------------------------------------------------------------------
// 9b. The log
// ---------------------------------------------------------------------------------------------

test('the log: rounds, arrivals with what was unloaded, job changes (hand-out, edit, shares), deaths and how', () => {
  const w = raidWorld();
  const i = spawnWorker(w, 0, 20, 20, DIR_E);
  w.workers.loadRes[i] = RES_WOOD; w.workers.loadAmount[i] = 3;
  const id = scroll(w, 0, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 2]]);
  assign(w, 0, [i], id);
  runUntil(w, () => of(w, i, EV_ROUND).length >= 2, 400);
  const job = of(w, i, EV_JOB)[0];
  assert.deepEqual([job.why, job.a, job.b], [WHY_HANDOUT, -1, id]);
  const unload = of(w, i, EV_UNLOAD)[0];
  assert.deepEqual([unload.a, unload.b], [RES_WOOD, 3]);
  const home = of(w, i, EV_HOME);
  assert.ok(home.some((e) => e.why === WHY_ROUND_END));
  assert.ok(applyCommand(w, { t: 'editScroll', p: 0, id, scroll: { name: 'e', colour: 0, main: [[D_MOVE, DIR_N, 0, 0, LIMIT_TILES, 2]] } }));
  assert.equal(of(w, i, EV_JOB).pop().why, WHY_EDIT);
  // Shares on an endless step.
  const other = scroll(w, 0, [[D_WAIT, 0, 0, 0, LIMIT_TICKS, 50]]);
  const guard = scroll(w, 0, [[D_FIGHT, 0, 0, 0, 0, 0], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 5000]]);
  assign(w, 0, [i], guard);
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: guard, n: 0 }));
  assert.ok(applyCommand(w, { t: 'want', p: 0, id: other, n: 1 }));
  run(w, JOB_CHECK_TICKS + 50);
  assert.equal(of(w, i, EV_JOB).pop().why, WHY_SHARES);
  // Deaths: a blast, a blow.
  const v = raidWorld();
  const x = spawnWorker(v, 0, 30, 30, DIR_E);
  blast(v, 30, 30, FEET, 2);
  const died = events(v).filter((e) => e.kind === EV_DIED);
  assert.equal(died.length, 1);
  assert.deepEqual([died[0].why, died[0].slot, died[0].x, died[0].y], [WHY_DIED_BLAST, x, 30, 30]);
  const u = flatWorld(); // (no castles: rounds start where the workers stand)
  const s = spawnWorker(u, 1, 40, 30, DIR_E), t = spawnWorker(u, 0, 41, 30, DIR_E);
  u.workers.weapon[s] = WEAPON_SWORD; u.workers.weaponBlows[s] = 150;
  assign(u, 1, [s], scroll(u, 1, [[D_FIGHT, 0, 0, 0, 0, 0]]));
  runUntil(u, () => u.workers.state[t] === 0, 200);
  assert.equal(events(u).filter((e) => e.kind === EV_DIED).pop().why, WHY_DIED_BLOW);
});

test('the log: pieces damaged below each quarter and broken, weapons assembled and destroyed, keeps held and taken', () => {
  const w = raidWorld();
  const door = w.castles[1].door;
  const full = PIECES[PIECE_DOOR].health;
  damagePiece(w, door, full / 4 + 1);
  damagePiece(w, door, full / 4);
  const dmg = events(w).filter((e) => e.kind === EV_PIECE_DAMAGED);
  assert.deepEqual(dmg.map((e) => e.a), [2, 1], 'below three quarters, then below half... once each');
  damagePiece(w, door, full);
  assert.equal(events(w).filter((e) => e.kind === EV_PIECE_BROKE).length, 1);
  const u = flatWorld(); // (no castles: rounds start where the workers stand)
  const e = addEngineSite(u, ENGINE_CATAPULT, 0, 40, 40, DIR_E);
  deliverToEngine(u, e, RES_WOOD, 30);
  assert.equal(events(u).filter((x) => x.kind === EV_ENGINE_READY).length, 1);
  const a = spawnWorker(u, 1, 41, 40, DIR_E);
  u.workers.weapon[a] = WEAPON_SWORD; u.workers.weaponBlows[a] = 150;
  u.engines.damage[e] = 399;
  assign(u, 1, [a], scroll(u, 1, [[D_ATTACK, 5, 0, 0, 0, 0]]));
  runUntil(u, () => u.engines.state[e] === 0, 200);
  const gone = events(u).filter((x) => x.kind === EV_ENGINE_GONE);
  assert.deepEqual([gone.length, gone[0].why, gone[0].a], [1, WHY_BLOWS, e]);
  // A keep held and taken (player 0's spearman beside player 1's keep, halted).
  const sp = spawnWorker(w, 0, 68, 18, DIR_E);
  w.workers.weapon[sp] = WEAPON_SPEAR; w.workers.weaponBlows[sp] = 40;
  assert.ok(applyCommand(w, { t: 'quick', p: 0, workers: [workerHandle(w, sp)], order: 'halt' }));
  run(w, KEEP_HOLD_TICKS + 2);
  assert.equal(events(w).filter((x) => x.kind === EV_KEEP_HELD).length, 1);
  assert.equal(events(w).filter((x) => x.kind === EV_KEEP_TAKEN).length, 1);
  assert.equal(w.pieces.state[w.castles[1].keep], P_STANDING);
});

test('the log is a ring of EVENT_LOG_MAX, read with eventsSince; copied by cloneWorld; outside the checksum', () => {
  const w = flatWorld();
  assert.equal(EVENT_LOG_MAX, 2048);
  for (let k = 0; k < EVENT_LOG_MAX + 10; k++) logEvent(w, EV_WORKER_MADE, 0, -1, 1, k % 100, 2, k, 0);
  const out = [];
  const total = eventsSince(w, 0, out);
  assert.equal(total, EVENT_LOG_MAX + 10);
  assert.equal(out.length, EVENT_LOG_MAX, 'only the last EVENT_LOG_MAX');
  assert.equal(out[0].n, 10);
  assert.equal(out[0].a, 10);
  assert.equal(out[0].kindText, EVENT_KINDS[EV_WORKER_MADE].text);
  assert.equal(eventsSince(w, total - 3, out), total);
  assert.equal(out.length, 3);
  const sum = stateChecksum(w);
  logEvent(w, EV_WORKER_MADE, 0, -1, 1, 0, 0, 0, 0);
  assert.equal(stateChecksum(w), sum, 'not in the checksum');
  const copy = cloneWorld(w);
  assert.equal(copy.events.total, w.events.total);
  logEvent(copy, EV_WORKER_MADE, 0, -1, 1, 0, 0, 0, 0);
  assert.notEqual(copy.events.total, w.events.total, 'an independent copy');
  assert.ok(EV_PIECE_BROKE > 0 && ATTACK_KEEP >= 0);
});
