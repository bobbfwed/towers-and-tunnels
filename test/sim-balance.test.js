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
  ENGINE_FACTOR_MAX, ENGINE_ERROR_MAX, BLOW_TICKS,
} from '../src/sim/constants.js';
import { D_ATTACK, D_WAIT } from '../src/sim/directive-table.js';
import { createWorld, finishBulk } from '../src/sim/world.js';
import { spawnWorker, workerHandle, ACT_ATTACK } from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addPiece, P_STANDING } from '../src/sim/pieces.js';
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

/** Seconds ten workers holding `weapon` need to break a fresh door in a line of stone segments. */
function doorSeconds(weapon) {
  const w = flatWorld();
  for (let x = 20; x < 42; x++) if (x !== 30 && x !== 31) addPiece(w, PIECE_SEGMENT, 1, x, 20, FEET);
  const door = addPiece(w, PIECE_DOOR, 1, 30, 20, FEET);
  const crew = [];
  for (let k = 0; k < 10; k++) {
    const i = spawnWorker(w, 0, 28 + (k % 6), 23 + ((k / 6) | 0), DIR_N); // in front of the door
    w.workers.weapon[i] = weapon;
    w.workers.weaponBlows[i] = HAND_WEAPONS[weapon].blows;
    crew.push(i);
  }
  give(w, crew, [attack(ATTACK_DOOR), STAY], 0);
  let t = 0;
  while (w.pieces.state[door] === P_STANDING && t < 20000) { stepWorld(w); t++; }
  assert.notEqual(w.pieces.state[door], P_STANDING, 'the door fell');
  return t / SEC;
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

test('the door (1000) falls to ten spearmen in about a minute, and to ten bare-handed workers in about three', () => {
  assert.equal(PIECES[PIECE_DOOR].health, 1000);
  assert.deepEqual(HAND_WEAPONS.map((h) => [h.pieceDamage, h.pieceEvery]), [[1, 4], [2, 1], [4, 1]]);
  const spears = doorSeconds(WEAPON_SPEAR);
  const hands = doorSeconds(WEAPON_HANDS);
  console.log(`  door: ten spearmen ${spears.toFixed(1)} s, ten bare hands ${hands.toFixed(1)} s`);
  assert.ok(spears >= 45 && spears <= 80, `ten spearmen: ${spears} s`);
  assert.ok(hands >= 150 && hands <= 230, `ten bare hands: ${hands} s`);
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
  assert.equal(v.pieces.health[door], 1000 - pot, 'wood twice, a fire pot half again');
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
