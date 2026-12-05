// Milestone 5a, fighting against castles: the Attack directive (doors, walls and towers, the keep,
// huts, anything), taking a keep with fighters, beaten players and the end of the match. Small
// hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, RUBBLE, DIR_N, DIR_E, DIR_S, DIR_W, RES_WOOD, LIMIT_TICKS, LIMIT_TILES, W_NONE,
  WORKER_HEALTH, BLOW_TICKS, ATTACK_BLOW_TICKS, HAND_WEAPONS, WEAPON_SPEAR, WEAPON_SWORD, PIECES, PIECE_KEEP,
  PIECE_DOOR, PIECE_SEGMENT, PIECE_TOWER, PIECE_WALL, PIECE_PALISADE, OBJ_STORAGE, OBJ_SITE, BUILD_STORAGE, BUILDINGS,
  ATTACK_DOOR, ATTACK_WALLS, ATTACK_KEEP, ATTACK_HUTS, ATTACK_ANY, ATTACK_TARGETS, REPAIR_DOOR,
  KEEP_REACH, KEEP_HOLD_TICKS, BEATEN_NONE, BEATEN_FALLEN, BEATEN_TAKEN, MATERIALS, RESOURCES,
} from '../src/sim/constants.js';
import {
  D_WAIT, D_MOVE, D_TAKE, D_REPEAT, D_REBUILD, D_ATTACK, D_FIGHT, DIRECTIVES, validStep,
} from '../src/sim/directive-table.js';
import { createWorld, finishBulk, getCell, addObject, addStore, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, workerHandle, ACT_ATTACK, ACT_ATTACK_HUT, FIGHT_STRIKE, SEEK_PIECE } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addPiece, damagePiece, pieceAtCell, P_STANDING } from '../src/sim/pieces.js';
import { castleInfo, createCastleInfo, matchInfo, createMatchInfo } from '../src/sim/roster.js';

const GROUND = 10;
const FEET = GROUND + 1;

function flatWorld(width = 64, height = 48) {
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

function give(w, workers, main, p) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main } }));
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id: w.lastScrollId }));
}

function arm(w, i, kind, blows = HAND_WEAPONS[kind].blows) {
  w.workers.weapon[i] = kind;
  w.workers.weaponBlows[i] = blows;
}

/** A castle record for player p with a keep at (kx, ky) (5 by 5) and its gate at (gx, gy). */
function castle(w, p, kx, ky, gx, gy) {
  w.castles.push({ x: kx + 2, y: ky + 2, gateX: gx, gateY: gy, owner: p, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  const k = w.castles.length - 1;
  addStore(w, p, gx, gy);
  w.castles[k].keep = addPiece(w, PIECE_KEEP, p, kx, ky, FEET, false, k);
  return k;
}

const alive = (w, i) => w.workers.state[i] !== W_NONE;
const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const attack = (what, limit = 0) => [D_ATTACK, what, 0, 0, limit ? LIMIT_TICKS : 0, limit];
const halt = (w, p, i) => assert.ok(applyCommand(w, { t: 'quick', p, workers: [workerHandle(w, i)], order: 'halt' }));

test('Attack is a row of the table with five kinds of target; huts have a health', () => {
  assert.equal(DIRECTIVES[D_ATTACK].key, 'attack');
  assert.equal(DIRECTIVES[D_ATTACK].args[0].kind, 'target');
  assert.deepEqual(ATTACK_TARGETS, ['door', 'walls and towers', 'keep', 'huts', 'anything', 'siege weapons']);
  assert.ok(validStep(attack(ATTACK_ANY), 0));
  assert.ok(!validStep(attack(6), 0));
  assert.deepEqual(PIECES.map((p) => p.attack), [ATTACK_KEEP, ATTACK_WALLS, ATTACK_WALLS, ATTACK_DOOR, ATTACK_WALLS, ATTACK_WALLS]);
  for (const b of BUILDINGS) assert.ok(b.health > 0);
  assert.equal(PIECES[PIECE_DOOR].rubble, 1, 'a broken door can be climbed over');
});

/**
 * A line of stone wall segments along row 20 for player 1 with a door at (30, 20)-(31, 20), and
 * player 0's attacker south of it at (30, 23) on [Attack door, Move north 8 tiles, Wait]. The door
 * starts with `health` (since 0.1.01 a fresh door takes 1250 sword blows, one every
 * ATTACK_BLOW_TICKS; these tests are about what happens, not how long it takes: see
 * test/sim-balance.test.js).
 */
function doorWorld(health = 20) {
  const w = flatWorld();
  for (let x = 20; x < 42; x++) if (x !== 30 && x !== 31) addPiece(w, PIECE_SEGMENT, 1, x, 20, FEET);
  const door = addPiece(w, PIECE_DOOR, 1, 30, 20, FEET);
  damagePiece(w, door, PIECES[PIECE_DOOR].health - health);
  const a = spawnWorker(w, 0, 30, 23, DIR_N);
  arm(w, a, WEAPON_SWORD);
  give(w, a, [attack(ATTACK_DOOR), [D_MOVE, DIR_N, 0, 0, LIMIT_TILES, 8], STAY], 0);
  return { w, door, a };
}

test('Attack door breaks a door after health / pieceDamage blows; then the attackers walk in over its rubble', () => {
  const { w, door, a } = doorWorld();
  run(w, 3);
  assert.equal(w.workers.seekKind[a], SEEK_PIECE, 'it noticed the door and walks to it');
  runUntil(w, () => w.workers.action[a] === ACT_ATTACK, 100);
  assert.equal(w.workers.y[a], 21, 'beside the door');
  const per = HAND_WEAPONS[WEAPON_SWORD].pieceDamage;
  const full = HAND_WEAPONS[WEAPON_SWORD].blows;
  const blows = Math.ceil(20 / per);
  runUntil(w, () => w.workers.weaponBlows[a] === full - (blows - 1), 2000);
  assert.equal(w.pieces.state[door], P_STANDING, `still standing after ${blows - 1} blows`);
  assert.equal(w.pieces.health[door], per);
  runUntil(w, () => w.pieces.state[door] !== P_STANDING, ATTACK_BLOW_TICKS + 2);
  assert.equal(w.workers.weaponBlows[a], full - blows, `broken by blow ${blows}`);
  assert.equal(getCell(w, 30, 20, FEET), RUBBLE);
  assert.equal(getCell(w, 30, 20, FEET + 1) === RUBBLE, false, 'a heap of one');
  // The step ends (no door left in the area); the Move takes it in over the rubble.
  runUntil(w, () => w.workers.y[a] <= 15, 200);
  assert.ok(alive(w, a));
});

test('a defender on "Rebuild damage, door first" with wood in hand slows the door\'s fall', () => {
  // How long the door holds with nobody mending it.
  const alone = doorWorld(200);
  const tAlone = runUntil(alone.w, () => alone.w.pieces.state[alone.door] !== P_STANDING, 6000);
  const { w, door } = doorWorld(200);
  w.castles.push({ x: 30, y: 10, gateX: 30, gateY: 14, owner: 1 });
  addStore(w, 1, 30, 14);
  w.stock[1 * RESOURCES.length + RES_WOOD] = 1000;
  const d = spawnWorker(w, 1, 31, 15, DIR_S);
  give(w, d, [[D_TAKE, RES_WOOD, 0, 0, 0, 0], [D_MOVE, DIR_S, 0, 0, LIMIT_TILES, 4], [D_REBUILD, REPAIR_DOOR, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]], 1);
  run(w, tAlone);
  assert.equal(w.pieces.state[door], P_STANDING, `still standing after ${tAlone} ticks`);
  assert.ok(w.pieces.health[door] > 0);
  assert.ok(alive(w, d), 'the mender is not in blow range of the attacker');
});

// The balance of 2026-12-04: hands and hand weapons do nothing to stone, so stone pieces (keep,
// towers, stone walls) are never chosen; wooden ones (door, palisade) take 1 every eighth bare-hand
// blow (every fourth until 0.1.01), one every ATTACK_BLOW_TICKS. (This test used a tower as the wall
// to attack; it is now a palisade, the tower is ignored.)
test('Attack walls and towers leaves the door and stone alone; Attack anything goes for the nearest wooden piece', () => {
  const w = flatWorld();
  const door = addPiece(w, PIECE_DOOR, 1, 20, 20, FEET);      // nearest
  const tower = addPiece(w, PIECE_TOWER, 1, 16, 19, FEET);    // nearer than the palisade, but stone
  const fence = addPiece(w, PIECE_PALISADE, 1, 24, 20, FEET); // further
  const a = spawnWorker(w, 0, 20, 22, DIR_N);
  give(w, a, [attack(ATTACK_WALLS), STAY], 0);
  runUntil(w, () => w.workers.action[a] === ACT_ATTACK, 100);
  assert.equal(w.workers.actTarget[a], fence, 'the palisade, not the stone tower');
  run(w, 7 * ATTACK_BLOW_TICKS);
  assert.equal(w.pieces.health[fence], PIECES[PIECE_PALISADE].health, 'seven bare-hand blows: nothing yet');
  run(w, ATTACK_BLOW_TICKS);
  assert.equal(w.pieces.health[fence], PIECES[PIECE_PALISADE].health - 1, 'the eighth lands: 1');
  assert.equal(w.pieces.health[tower], PIECES[PIECE_TOWER].health);
  assert.equal(w.pieces.health[door], PIECES[PIECE_DOOR].health);
  const b = spawnWorker(w, 0, 20, 22, DIR_N);
  give(w, b, [attack(ATTACK_ANY), STAY], 0);
  runUntil(w, () => w.workers.action[b] === ACT_ATTACK, 100);
  assert.equal(w.workers.actTarget[b], door);
  // Its own player's pieces are never attacked; with nothing in the area the step ends.
  const c = spawnWorker(w, 1, 20, 22, DIR_N);
  give(w, c, [attack(ATTACK_ANY), STAY], 1);
  run(w, 2);
  assert.equal(w.workers.step[c], 1);
  const e = spawnWorker(w, 0, 50, 40, DIR_N);
  give(w, e, [attack(ATTACK_KEEP), STAY], 0);
  run(w, 2);
  assert.equal(w.workers.step[e], 1);
  // Only stone in its area: nothing is found, and the step ends at once.
  const v = flatWorld();
  addPiece(v, PIECE_TOWER, 1, 22, 19, FEET);
  addPiece(v, PIECE_KEEP, 1, 26, 17, FEET);
  const g = spawnWorker(v, 0, 22, 22, DIR_N);
  arm(v, g, WEAPON_SWORD);
  give(v, g, [attack(ATTACK_WALLS), attack(ATTACK_KEEP), attack(ATTACK_ANY), STAY], 0);
  run(v, 2);
  assert.equal(v.workers.step[g], 3, 'walls, keep and anything: all three ended, nothing chosen');
  assert.equal(v.workers.seekKind[g], 0);
});

test('Attack huts: a storage hut is removed after health / damage blows and stops being a store', () => {
  const w = flatWorld();
  const hut = addObject(w, OBJ_STORAGE, 20, 20, 0, 1, BUILD_STORAGE);
  addStore(w, 1, 20, 20);
  const site = addObject(w, OBJ_SITE, 40, 20, 0, 1, BUILD_STORAGE);
  const a = spawnWorker(w, 0, 23, 20, DIR_W);
  arm(w, a, WEAPON_SWORD);
  give(w, a, [attack(ATTACK_HUTS), STAY], 0);
  runUntil(w, () => w.workers.action[a] === ACT_ATTACK_HUT, 100);
  const blows = Math.ceil(BUILDINGS[BUILD_STORAGE].health / 5);
  runUntil(w, () => w.objects.type[hut] !== OBJ_STORAGE, blows * ATTACK_BLOW_TICKS + 20);
  assert.equal(w.workers.weaponBlows[a], HAND_WEAPONS[WEAPON_SWORD].blows - blows);
  assert.equal(w.objectAtTile[20 * w.width + 20], -1, 'removed');
  assert.equal(w.stores.length, 0, 'no longer a store');
  run(w, 3);
  assert.equal(w.workers.step[a], 1, 'the site at 17 tiles is out of its area');
  assert.equal(w.objects.type[site], OBJ_SITE);
  // A site takes damage the same way (and the checksum sees it).
  const b = spawnWorker(w, 0, 41, 21, DIR_W);
  give(w, b, [attack(ATTACK_ANY), STAY], 0);
  const before = stateChecksum(w);
  run(w, ATTACK_BLOW_TICKS + 2);
  assert.equal(w.objects.damage[site], 1);
  assert.notEqual(stateChecksum(w), before);
});

test('a worker struck while attacking a wall defends itself first, then goes back to the wall', () => {
  const w = flatWorld();
  // A palisade: stone walls are no longer attacked by hand (balance of 2026-12-04).
  const wall = addPiece(w, PIECE_PALISADE, 1, 21, 20, FEET);
  const a = spawnWorker(w, 0, 21, 22, DIR_N);
  arm(w, a, WEAPON_SWORD);
  give(w, a, [attack(ATTACK_WALLS), STAY], 0);
  runUntil(w, () => w.workers.action[a] === ACT_ATTACK, 100);
  run(w, 3 * BLOW_TICKS);
  const health = w.pieces.health[wall];
  const e = spawnWorker(w, 1, 22, 22, DIR_N); // beside it
  give(w, e, [[D_FIGHT, 0, 0, 0, 0, 0]], 1);
  run(w, 2);
  assert.equal(w.workers.fight[a], FIGHT_STRIKE);
  runUntil(w, () => !alive(w, e), 120);
  assert.equal(w.pieces.health[wall], health, 'no blow at the wall while it fought');
  runUntil(w, () => w.workers.action[a] === ACT_ATTACK, 5);
  run(w, ATTACK_BLOW_TICKS + 1);
  assert.equal(w.pieces.health[wall], health - HAND_WEAPONS[WEAPON_SWORD].pieceDamage, 'back at the wall');
});

// ---------------------------------------------------------------------------------------------
// Taking a keep
// ---------------------------------------------------------------------------------------------

/** Two castles: player 0's keep at (5, 20), player 1's at (40, 20). */
function twoCastles() {
  const w = flatWorld();
  const k0 = castle(w, 0, 5, 20, 14, 22);
  const k1 = castle(w, 1, 40, 20, 34, 22);
  return { w, k0, k1 };
}

test('a keep is taken after KEEP_HOLD_TICKS of an enemy fighter beside it with no defending fighter; the match is over', () => {
  const { w, k1 } = twoCastles();
  const a = spawnWorker(w, 0, 40 - KEEP_REACH, 22, DIR_E); // 3 tiles west of the keep's footprint
  arm(w, a, WEAPON_SPEAR);
  halt(w, 0, a); // (jobs and rounds: given a scroll here it would first walk home)
  run(w, 1);
  assert.equal(w.castles[k1].hold, 1);
  const info = castleInfo(w, k1, createCastleInfo());
  assert.equal(info.hold, 1);
  assert.equal(info.holdTicks, KEEP_HOLD_TICKS);
  run(w, KEEP_HOLD_TICKS - 2);
  assert.equal(w.castles[k1].taken, -1, 'not yet');
  assert.equal(w.over, null);
  stepWorld(w);
  const c = w.castles[k1];
  assert.deepEqual([c.taken, c.takenBy, c.beaten, c.beatenHow], [KEEP_HOLD_TICKS, 0, KEEP_HOLD_TICKS, BEATEN_TAKEN]);
  assert.equal(w.pieces.state[c.keep], P_STANDING, 'taken, not broken');
  assert.deepEqual(w.over, { tick: KEEP_HOLD_TICKS, winner: 0 });
  const m = matchInfo(w, createMatchInfo());
  assert.deepEqual({ ...m }, { over: true, winner: 0, overTick: KEEP_HOLD_TICKS, castlesLeft: 1 });
  const ci = castleInfo(w, k1, createCastleInfo());
  assert.deepEqual([ci.taken, ci.takenTick, ci.takenBy, ci.beaten, ci.beatenHow], [true, KEEP_HOLD_TICKS, 0, true, BEATEN_TAKEN]);
  // Stepping after the end still works.
  run(w, 20);
  assert.equal(w.tick, KEEP_HOLD_TICKS + 20);
});

test('a defending fighter at the keep resets the counter; an enemy without a weapon, or out of reach, does not count', () => {
  const { w, k1 } = twoCastles();
  // Halted where they stand (jobs and rounds: given a scroll here they would first walk home).
  const bare = spawnWorker(w, 0, 39, 22, DIR_E);
  halt(w, 0, bare);
  const outside = spawnWorker(w, 0, 40 - KEEP_REACH - 1, 25, DIR_E);
  arm(w, outside, WEAPON_SWORD);
  halt(w, 0, outside);
  run(w, 50);
  assert.equal(w.castles[k1].hold, 0, 'bare hands and 4 tiles away do not count');
  // A fighter at its keep (on the east side), and the defender arriving on the west side, far
  // from each other (more than the area: they do not fight).
  const a = spawnWorker(w, 0, 44 + KEEP_REACH, 22, DIR_W);
  arm(w, a, WEAPON_SPEAR);
  halt(w, 0, a);
  run(w, 300);
  assert.equal(w.castles[k1].hold, 300);
  const d = spawnWorker(w, 1, 39, 20, DIR_E);
  arm(w, d, WEAPON_SPEAR);
  halt(w, 1, d);
  stepWorld(w);
  assert.equal(w.castles[k1].hold, 0, 'a defending fighter: back to zero');
  run(w, 100);
  assert.equal(w.castles[k1].hold, 0);
  // The defender loses its spear: the counter runs again from zero.
  w.workers.weapon[d] = 0; w.workers.weaponBlows[d] = 0;
  run(w, KEEP_HOLD_TICKS - 1);
  assert.equal(w.castles[k1].taken, -1);
  stepWorld(w);
  assert.ok(w.castles[k1].taken > 0);
  assert.equal(w.over.winner, 0);
});

test('a fallen keep beats its castle at once; with two castles the other player wins', () => {
  const { w, k0, k1 } = twoCastles();
  run(w, 5);
  damagePiece(w, w.castles[k0].keep, 100000);
  assert.equal(w.castles[k0].fallen, 5);
  assert.deepEqual([w.castles[k0].beaten, w.castles[k0].beatenHow], [5, BEATEN_FALLEN]);
  assert.deepEqual(w.over, { tick: 5, winner: 1 });
  assert.equal(w.castles[k1].beaten, -1);
  assert.equal(w.castles[k1].beatenHow, BEATEN_NONE);
  // A keep set as fallen by hand is noticed on the next tick (copies included).
  const u = twoCastles();
  u.w.castles[u.k1].fallen = 0;
  const copy = cloneWorld(u.w);
  stepWorld(u.w); stepWorld(copy);
  assert.deepEqual(u.w.over, { tick: 1, winner: 0 });
  assert.equal(stateChecksum(copy), stateChecksum(u.w));
});

// ---------------------------------------------------------------------------------------------
// Beaten players
// ---------------------------------------------------------------------------------------------

test('a beaten player: its workers stand but defend themselves, its commands are refused, its gate lets nobody out', () => {
  const w = flatWorld();
  castle(w, 0, 5, 5, 14, 7);
  const k1 = castle(w, 1, 40, 5, 34, 7);
  castle(w, 2, 20, 35, 26, 30);
  w.rules = { ...w.rules, workerCap: 10, spawnTicks: 5 };
  w.stock[1 * RESOURCES.length + RES_WOOD] = 100;
  // Player 1: a walker, a worker standing at its store busy taking wood, and a swordsman.
  const walker = spawnWorker(w, 1, 30, 20, DIR_W);
  give(w, walker, [[D_MOVE, DIR_W, 0, 0, 0, 0]], 1);
  const taker = spawnWorker(w, 1, 34, 7, DIR_W);
  give(w, taker, [[D_TAKE, RES_WOOD, 0, 0, 0, 0], STAY], 1);
  const guard = spawnWorker(w, 1, 30, 25, DIR_W);
  arm(w, guard, WEAPON_SWORD);
  give(w, guard, [[D_MOVE, DIR_N, 0, 0, 0, 0]], 1);
  run(w, 3);
  const scrollsBefore = w.nextScrollId[1];
  damagePiece(w, w.castles[k1].keep, 100000);
  assert.equal(w.beaten[1], 1);
  assert.equal(w.over, null, 'two castles left: the match goes on');
  run(w, 12);
  const at = (i) => [w.workers.x[i], w.workers.y[i]];
  const pos = [at(walker), at(taker), at(guard)];
  const p1 = () => { let n = 0; for (let i = 0; i < w.workers.count; i++) if (alive(w, i) && w.workers.owner[i] === 1) n++; return n; };
  const count = p1();
  run(w, 100);
  assert.deepEqual([at(walker), at(taker), at(guard)], pos, 'they stand where they are');
  assert.equal(w.workers.loadAmount[taker], 0, 'the handover was dropped');
  assert.equal(p1(), count, 'its gate lets nobody out');
  // Its commands are refused; the others' and the blast are not.
  assert.equal(applyCommand(w, { t: 'createScroll', p: 1, scroll: { name: 'x', colour: 0, main: [STAY] } }), false);
  assert.equal(applyCommand(w, { t: 'quick', p: 1, workers: [workerHandle(w, walker)], order: 'resume' }), false);
  assert.equal(w.nextScrollId[1], scrollsBefore);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'x', colour: 0, main: [STAY] } }));
  assert.ok(applyCommand(w, { t: 'blast', x: 60, y: 45, z: GROUND, radius: 1 }));
  // Mopping up: an enemy that attacks the swordsman is fought. (Player 2's worker starts at its
  // own home tile, so its round starts at once; the swordsman is in its area.)
  const e = spawnWorker(w, 2, 26, 30, DIR_W);
  give(w, e, [[D_FIGHT, 0, 0, 0, 0, 0], STAY], 2);
  runUntil(w, () => !alive(w, e), 150);
  assert.deepEqual(at(guard), pos[2], 'and stands again');
  // The last other castle falls: the match is over, player 0 wins; every command is refused
  // except the blast.
  damagePiece(w, w.castles[2].keep, 100000);
  assert.deepEqual(w.over, { tick: w.tick, winner: 0 });
  assert.equal(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'y', colour: 0, main: [STAY] } }), false);
  assert.ok(applyCommand(w, { t: 'blast', x: 60, y: 45, z: GROUND, radius: 1 }));
  const ci = castleInfo(w, k1, createCastleInfo());
  assert.deepEqual([ci.beaten, ci.beatenHow, ci.taken], [true, BEATEN_FALLEN, false]);
});

test('the fighters of a beaten player do not hold another keep', () => {
  const w = flatWorld();
  castle(w, 0, 5, 5, 14, 7);
  const k1 = castle(w, 1, 40, 5, 34, 7);
  const k2 = castle(w, 2, 20, 35, 26, 30);
  const a = spawnWorker(w, 0, 18, 37, DIR_E); // beside player 2's keep
  arm(w, a, WEAPON_SPEAR);
  halt(w, 0, a);
  run(w, 10);
  assert.equal(w.castles[k2].hold, 10);
  damagePiece(w, w.castles[0].keep, 100000); // player 0 is beaten
  stepWorld(w);
  assert.equal(w.castles[k2].hold, 0);
  assert.equal(w.castles[k1].hold, 0);
  assert.equal(MATERIALS.length > 0, true);
});
