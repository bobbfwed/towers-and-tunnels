// The balance of 2026-12-04 (the owner accepted open questions 23 to 27): each siege weapon's
// hidden character is wider; hands and hand weapons do nothing to stone and little to a door; a
// siege shot does several times more to the piece it hits. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_N, LIMIT_TICKS, TICKS_PER_SECOND, PIECES, PIECE_KEEP, PIECE_WALL, PIECE_DOOR,
  PIECE_SEGMENT, PIECE_TOWER, PIECE_PALISADE, HAND_WEAPONS, WEAPON_HANDS, WEAPON_SPEAR, WEAPON_SWORD,
  ATTACK_DOOR, ATTACK_WALLS, ATTACK_KEEP, ATTACK_ANY, ENGINES, ENGINE_CATAPULT, ENGINE_TREBUCHET,
  AMMUNITION, AMMO_SHOT, AMMO_FIREPOT, PIECE_HIT_WOOD_PCT, PIECE_BLAST_STONE, ENGINE_FACTOR_MIN,
  ENGINE_FACTOR_MAX, ENGINE_ERROR_MAX, BLOW_TICKS, ATTACK_BLOW_TICKS, WORKER_HEALTH, W_NONE, RESOURCES,
  RES_WOOD, LIMIT_TILES, DIR_S, DIR_E, DIR_W, REPAIR_DOOR,
} from '../src/sim/constants.js';
import { D_ATTACK, D_WAIT, D_FIGHT, D_TAKE, D_MOVE, D_REBUILD } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addStore } from '../src/sim/world.js';
import { spawnWorker, workerHandle, ACT_ATTACK } from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addPiece, damagePiece, P_STANDING } from '../src/sim/pieces.js';
import { blast } from '../src/sim/blast.js';
import { addEngineSite, finishEngine } from '../src/sim/engines.js';

const GROUND = 10;
const FEET = GROUND + 1;
const SEC = TICKS_PER_SECOND;

function flatWorld(width = 64, height = 48) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}

const attack = (what) => [D_ATTACK, what, 0, 0, 0, 0];
const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];

function give(w, workers, main, p) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main } }));
  assert.ok(applyCommand(w, { t: 'assign', p, id: w.lastScrollId, workers: workers.map((i) => workerHandle(w, i)) }));
}

/**
 * A line of stone segments of player 1 along row 20 with a door at (30, 20)-(31, 20), and ten
 * workers of player 0 in front of it holding `weapon`, on "Attack door". Returns the world, the door
 * and the crew.
 */
function doorSiege(weapon, n = 10) {
  const w = flatWorld();
  for (let x = 20; x < 42; x++) if (x !== 30 && x !== 31) addPiece(w, PIECE_SEGMENT, 1, x, 20, FEET);
  const door = addPiece(w, PIECE_DOOR, 1, 30, 20, FEET);
  const crew = [];
  for (let k = 0; k < n; k++) {
    const i = spawnWorker(w, 0, 28 + (k % 6), 23 + ((k / 6) | 0), DIR_N); // in front of the door
    w.workers.weapon[i] = weapon;
    w.workers.weaponBlows[i] = HAND_WEAPONS[weapon].blows;
    crew.push(i);
  }
  give(w, crew, [attack(ATTACK_DOOR), STAY], 0);
  return { w, door, crew };
}

/** Seconds ten workers holding `weapon` need to break a fresh door (limit in ticks). */
function doorSeconds(weapon, limit) {
  const { w, door } = doorSiege(weapon);
  let t = 0;
  while (w.pieces.state[door] === P_STANDING && t < limit) { stepWorld(w); t++; }
  assert.notEqual(w.pieces.state[door], P_STANDING, 'the door fell');
  return t / SEC;
}

/** Ticks until one of two adjacent workers, a (on Fight) and b (standing), falls. */
function fightTicks(weaponA, weaponB) {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 1, 11, 10, DIR_W);
  for (const [i, k] of [[a, weaponA], [b, weaponB]]) { w.workers.weapon[i] = k; w.workers.weaponBlows[i] = HAND_WEAPONS[k].blows; }
  give(w, [a], [[D_FIGHT, 0, 0, 0, 0, 0], STAY], 0);
  give(w, [b], [STAY], 1);
  let t = 0;
  while (w.workers.state[a] !== W_NONE && w.workers.state[b] !== W_NONE && t < 2000) { stepWorld(w); t++; }
  assert.ok(t < 2000, 'one of them fell');
  return t;
}

test('hands do nothing to stone: the Attack step does not choose stone pieces, and with only stone about it ends', () => {
  const w = flatWorld();
  const wall = addPiece(w, PIECE_WALL, 1, 20, 20, FEET);
  const tower = addPiece(w, PIECE_TOWER, 1, 26, 19, FEET);
  const keep = addPiece(w, PIECE_KEEP, 1, 12, 14, FEET);
  const crew = [];
  for (const weapon of [WEAPON_HANDS, WEAPON_SPEAR, WEAPON_SWORD]) {
    const i = spawnWorker(w, 0, 21 + weapon, 21, DIR_N);
    w.workers.weapon[i] = weapon; w.workers.weaponBlows[i] = HAND_WEAPONS[weapon].blows;
    crew.push(i);
  }
  give(w, crew, [attack(ATTACK_WALLS), attack(ATTACK_KEEP), attack(ATTACK_ANY), STAY], 0);
  let struck = false;
  for (let t = 0; t < 200; t++) {
    stepWorld(w);
    for (const i of crew) if (w.workers.action[i] === ACT_ATTACK) struck = true;
  }
  assert.equal(struck, false, 'no blow was started');
  for (const i of crew) assert.equal(w.workers.step[i], 3, 'all three Attack steps found nothing');
  assert.equal(w.pieces.health[wall], PIECES[PIECE_WALL].health);
  assert.equal(w.pieces.health[tower], PIECES[PIECE_TOWER].health);
  assert.equal(w.pieces.health[keep], PIECES[PIECE_KEEP].health);
});

test('fights last longer (0.1.01): two spearmen about 5 seconds, a swordsman against bare hands about 4, bare hands about 20', () => {
  assert.equal(WORKER_HEALTH, 40);
  const spears = fightTicks(WEAPON_SPEAR, WEAPON_SPEAR) / SEC;
  const sword = fightTicks(WEAPON_SWORD, WEAPON_HANDS) / SEC;
  const bare = fightTicks(WEAPON_HANDS, WEAPON_HANDS) / SEC;
  console.log(`  fights: two spearmen ${spears} s, sword against bare hands ${sword} s, bare hands ${bare} s`);
  assert.ok(spears >= 4 && spears <= 6, `two spearmen: ${spears} s (2 before 0.1.01)`);
  assert.ok(sword >= 3 && sword <= 5, `a swordsman fells an unarmed worker: ${sword} s`);
  assert.ok(bare >= 17 && bare <= 23, `bare hands: ${bare} s`);
});

test('the door (2500): ten spearmen wear their spears out long before it falls', () => {
  assert.equal(PIECES[PIECE_DOOR].health, 2500);
  assert.deepEqual(HAND_WEAPONS.map((h) => [h.pieceDamage, h.pieceEvery]), [[1, 8], [1, 1], [2, 1]]);
  const { w, door, crew } = doorSiege(WEAPON_SPEAR);
  let t = 0;
  while (crew.some((i) => w.workers.weapon[i] !== WEAPON_HANDS) && t < 20000) { stepWorld(w); t++; }
  assert.ok(t < 20000, 'every spear wore out');
  assert.equal(w.pieces.state[door], P_STANDING, 'the door stands');
  const left = w.pieces.health[door];
  console.log(`  door: ten spearmen wore out after ${(t / SEC).toFixed(1)} s, the door at ${left} of 2500`);
  assert.ok(left >= 2500 - 10 * HAND_WEAPONS[WEAPON_SPEAR].blows, `at most 400 taken (${left} left)`);
});

test('the door: ten swordsmen break it in about four minutes; a catapult needs 28 direct hits, a trebuchet 16', () => {
  assert.equal(ATTACK_BLOW_TICKS, 40);
  const swords = doorSeconds(WEAPON_SWORD, 8000);
  console.log(`  door: ten swordsmen ${swords.toFixed(1)} s`);
  assert.ok(swords >= 200 && swords <= 290, `ten swordsmen: ${swords} s`);
  // Direct siege hits (plain shot), as a shot that lands in the door's cells does them.
  const hits = (kind) => {
    const w = flatWorld();
    const door = addPiece(w, PIECE_DOOR, 1, 30, 20, FEET);
    const radius = ENGINES[kind].crater + AMMUNITION[AMMO_SHOT].crater;
    const hit = ((ENGINES[kind].pieceHit * AMMUNITION[AMMO_SHOT].pieceHitPct) / 100) | 0;
    let n = 0;
    while (w.pieces.state[door] === P_STANDING && n < 100) { blast(w, 30, 20, FEET + 2, radius, hit); n++; }
    return n;
  };
  const cat = hits(ENGINE_CATAPULT), treb = hits(ENGINE_TREBUCHET);
  console.log(`  door: ${cat} catapult hits, ${treb} trebuchet hits`);
  assert.ok(cat >= 25 && cat <= 30, `catapult: ${cat}`);
  assert.ok(treb >= 14 && treb <= 17, `trebuchet: ${treb}`);
});

test('a mender with wood out-mends two spearmen at the door', () => {
  const { w, door, crew } = doorSiege(WEAPON_SPEAR, 2);
  damagePiece(w, door, 500);
  // Player 1's castle is north of the door; its mender fetches wood and mends from inside.
  w.castles.push({ x: 30, y: 10, gateX: 30, gateY: 14, owner: 1 });
  addStore(w, 1, 30, 14);
  w.stock[1 * RESOURCES.length + RES_WOOD] = 1000;
  const d = spawnWorker(w, 1, 31, 15, DIR_S);
  give(w, [d], [[D_TAKE, RES_WOOD, 0, 0, 0, 0], [D_MOVE, DIR_S, 0, 0, LIMIT_TILES, 4], [D_REBUILD, REPAIR_DOOR, 0, 0, 0, 0]], 1);
  let low = 2000;
  for (let t = 0; t < 1500; t++) { stepWorld(w); low = Math.min(low, w.pieces.health[door]); }
  assert.ok(crew.every((i) => w.workers.weapon[i] === WEAPON_SPEAR), 'the spearmen were armed throughout');
  assert.ok(w.pieces.health[door] > 2000, `the door gained (${w.pieces.health[door]}, lowest ${low})`);
  assert.ok(w.workers.state[d] !== W_NONE, 'the mender lives');
});

test('a siege shot does its weapon\'s pieceHit to the piece it hits: a keep survives 40 catapult hits and has fallen after 60', () => {
  const hit = (kind, ammo) => ((ENGINES[kind].pieceHit * AMMUNITION[ammo].pieceHitPct) / 100) | 0;
  const radius = ENGINES[ENGINE_CATAPULT].crater + AMMUNITION[AMMO_SHOT].crater;
  assert.ok(hit(ENGINE_CATAPULT, AMMO_SHOT) > radius * PIECE_BLAST_STONE, 'more than the blast did before (30)');
  const w = flatWorld();
  const keep = addPiece(w, PIECE_KEEP, 1, 30, 20, FEET);   // 5 by 5, 7 high
  const wall = addPiece(w, PIECE_WALL, 1, 30, 26, FEET);   // nearby, out of the blast
  // Shots land on the keep's west face, high up, where the blast reaches no ground.
  const shoot = () => blast(w, 30, 22, FEET + 5, radius, hit(ENGINE_CATAPULT, AMMO_SHOT));
  for (let k = 0; k < 40; k++) shoot();
  assert.equal(w.pieces.state[keep], P_STANDING, 'standing after 40 hits');
  assert.equal(w.pieces.health[keep], PIECES[PIECE_KEEP].health - 40 * ENGINES[ENGINE_CATAPULT].pieceHit);
  let n = 40;
  while (w.pieces.state[keep] === P_STANDING && n < 60) { shoot(); n++; }
  assert.notEqual(w.pieces.state[keep], P_STANDING, `fallen after ${n} hits`);
  console.log(`  keep: falls to catapult hit ${n} (trebuchet: ${Math.ceil(2000 / hit(ENGINE_TREBUCHET, AMMO_SHOT))}); ` +
    `stone wall section: ${Math.ceil(400 / hit(ENGINE_CATAPULT, AMMO_SHOT))} catapult hits`);
  assert.equal(w.pieces.health[wall], PIECES[PIECE_WALL].health, 'pieces outside the blast take nothing');
  // The aims: a keep to about 50 catapult or 25 trebuchet hits, a wall section to about 8 catapult hits.
  assert.ok(Math.abs(Math.ceil(2000 / hit(ENGINE_TREBUCHET, AMMO_SHOT)) - 25) <= 3);
  assert.ok(Math.abs(Math.ceil(400 / hit(ENGINE_CATAPULT, AMMO_SHOT)) - 8) <= 2);
  // Other pieces inside the blast take the blast's damage as before; wood takes twice; a fire pot
  // half again.
  const v = flatWorld();
  const a = addPiece(v, PIECE_WALL, 1, 10, 10, FEET);
  const b = addPiece(v, PIECE_WALL, 1, 10, 11, FEET);      // right behind it
  const fence = addPiece(v, PIECE_PALISADE, 1, 20, 10, FEET);
  blast(v, 11, 10, FEET + 1, radius, hit(ENGINE_CATAPULT, AMMO_SHOT));
  assert.equal(v.pieces.health[a], 400 - ENGINES[ENGINE_CATAPULT].pieceHit, 'the one hit');
  assert.equal(v.pieces.health[b], 400 - radius * PIECE_BLAST_STONE, 'the one behind it: the blast');
  // A fire pot on a wooden piece: half again, and twice for wood (67 * 2 = 134): a palisade
  // (60) breaks at once; a door (1000) takes 134.
  blast(v, 20, 10, FEET + 1, radius + 2, hit(ENGINE_CATAPULT, AMMO_FIREPOT));
  assert.notEqual(v.pieces.state[fence], P_STANDING, 'a palisade breaks at once');
  const door = addPiece(v, PIECE_DOOR, 1, 40, 10, FEET);
  blast(v, 40, 10, FEET + 2, radius + 2, hit(ENGINE_CATAPULT, AMMO_FIREPOT));
  const pot = (((ENGINES[ENGINE_CATAPULT].pieceHit * AMMUNITION[AMMO_FIREPOT].pieceHitPct) / 100) | 0) * PIECE_HIT_WOOD_PCT / 100;
  assert.equal(v.pieces.health[door], PIECES[PIECE_DOOR].health - pot, 'wood twice, a fire pot half again');
});

test('a siege weapon\'s character stays within 70% to 130% strength and 10 degrees either way, and uses the width', () => {
  assert.deepEqual([ENGINE_FACTOR_MIN, ENGINE_FACTOR_MAX, ENGINE_ERROR_MAX], [70, 130, 10]);
  const w = flatWorld(64, 64);
  let lo = 999, hi = 0, elo = 99, ehi = -99;
  for (let k = 0; k < 400; k++) {
    const x = k % 64, y = (k / 64) | 0;
    const e = addEngineSite(w, ENGINE_CATAPULT, 0, x, y, 0);
    finishEngine(w, e);
    const f = w.engines.factor[e], err = w.engines.error[e];
    assert.ok(f >= 70 && f <= 130, `factor ${f}`);
    assert.ok(err >= -10 && err <= 10, `error ${err}`);
    lo = Math.min(lo, f); hi = Math.max(hi, f); elo = Math.min(elo, err); ehi = Math.max(ehi, err);
  }
  assert.ok(lo < 80 && hi > 120, `factors from ${lo} to ${hi}: wider than the old 80 to 120`);
  assert.ok(elo < -6 && ehi > 6, `errors from ${elo} to ${ehi}: wider than the old 6`);
  assert.equal(BLOW_TICKS > 0, true);
});
