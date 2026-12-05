// Milestone 5b, reinforced ground: packed rock that blasts barely touch, and Reinforce castle's new
// choice "ground", which packs the tiles round its keep (under its walls first). Small hand-built
// worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, STONE, PACKED_ROCK, MATERIALS, DIR_E, DIR_N, RES_STONE, RES_WOOD, LIMIT_TICKS, LIMIT_TILES,
  PIECE_WALL, PIECE_KEEP, PIECE_SEGMENT, REINFORCE_PIECES, REINFORCE_GROUND, REINFORCE_WHAT,
  GROUND_REINFORCE_RANGE, FLAG_PATH, OBJ_PILE, OBJ_PINE, W_DIG, DIG_LEVEL, HANDOVER_TICKS,
} from '../src/sim/constants.js';
import { D_WAIT, D_MOVE, D_REINFORCE, DIRECTIVES, validStep } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, getCell, addObject } from '../src/sim/world.js';
import { spawnWorker, workerHandle, ACT_PACK, SEEK_GROUND } from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addPiece, P_STANDING } from '../src/sim/pieces.js';
import { blast } from '../src/sim/blast.js';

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

function give(w, workers, main, p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main } }));
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id: w.lastScrollId }));
}

/** Packs the top `depth` cells of every tile in the box. */
function pack(w, x0, y0, x1, y1, depth = 2) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = GROUND - depth + 1; z <= GROUND; z++) setCell(w, x, y, z, PACKED_ROCK);
}

const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const GROUND_STEP = [D_REINFORCE, REINFORCE_GROUND, 0, 0, 0, 0];

test('packed rock: solid, dug as slowly as stone, gives nothing; Reinforce castle has a choice of what', () => {
  const m = MATERIALS[PACKED_ROCK];
  assert.equal(m.solid, true);
  assert.equal(m.digTicks, MATERIALS[STONE].digTicks);
  assert.equal(m.packed, true);
  assert.deepEqual(REINFORCE_WHAT, ['castle', 'ground']);
  assert.equal(DIRECTIVES[D_REINFORCE].args[0].max, 1);
  assert.ok(validStep([D_REINFORCE, REINFORCE_PIECES, 0, 0, 0, 0], 0), 'old scrolls stay valid');
  assert.ok(!validStep([D_REINFORCE, 2, 0, 0, 0, 0], 0));
  assert.equal(GROUND_REINFORCE_RANGE, 12);
});

test('a blast of radius 3 on packed rock removes nothing; beside it the same blast digs its usual crater', () => {
  const w = flatWorld();
  pack(w, 5, 5, 15, 15, 4);
  const onPacked = blast(w, 10, 10, GROUND, 3);
  assert.equal(onPacked, 0);
  for (let z = GROUND - 3; z <= GROUND; z++) assert.equal(getCell(w, 10, 10, z), PACKED_ROCK);
  const onDirt = blast(w, 30, 30, GROUND, 3);
  assert.ok(onDirt > 20, `dirt: ${onDirt} cells`);
  assert.equal(getCell(w, 30, 30, GROUND), AIR);
  // Radius 2 too.
  assert.equal(blast(w, 10, 10, GROUND, 2), 0);
});

test('a fire pot\'s larger crater still takes the centre cell, and only that', () => {
  const w = flatWorld();
  pack(w, 5, 5, 15, 15, 4);
  assert.equal(blast(w, 10, 10, GROUND, 4), 1, 'radius 4 (a catapult\'s fire pot): the very centre');
  assert.equal(getCell(w, 10, 10, GROUND), AIR);
  assert.equal(getCell(w, 11, 10, GROUND), PACKED_ROCK);
  const u = flatWorld();
  pack(u, 0, 0, 40, 40, 9);
  assert.equal(blast(u, 20, 20, GROUND - 2, 5), 1, 'radius 5 (a trebuchet\'s): the centre too');
});

test('a wall on packed footing survives the blasts that bring down the same wall on dirt', () => {
  const run2 = (packed) => {
    const w = flatWorld();
    if (packed) pack(w, 18, 18, 25, 23, 2);
    const s = addPiece(w, PIECE_WALL, 0, 20, 20, FEET);
    for (const [x, y] of [[21, 21], [22, 19], [21, 21]]) {
      blast(w, x, y, GROUND, 3);
      run(w, 25);
    }
    return w.pieces.state[s] === P_STANDING;
  };
  assert.equal(run2(false), false, 'on dirt it is undermined and falls');
  assert.equal(run2(true), true, 'on packed rock it stands');
});

test('a digger gets through packed rock at stone\'s pace', () => {
  const w = flatWorld();
  for (let y = 0; y < 48; y++) for (let z = FEET; z <= FEET + 1; z++) setCell(w, 12, y, z, PACKED_ROCK);
  for (let y = 0; y < 48; y++) for (let z = FEET; z <= FEET + 1; z++) setCell(w, 22, y, z, STONE);
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  const b = spawnWorker(w, 0, 20, 30, DIR_E);
  give(w, [a, b], [[4, DIR_E, DIG_LEVEL, 0, 0, 0]]);
  runUntil(w, () => w.workers.state[a] === W_DIG && w.workers.state[b] === W_DIG, 100);
  assert.equal(w.workers.digTotal[a], 2 * MATERIALS[STONE].digTicks);
  assert.equal(w.workers.digTotal[b], w.workers.digTotal[a]);
  runUntil(w, () => w.workers.x[a] >= 13, 200);
});

// ---------------------------------------------------------------------------------------------
// Reinforce castle, ground
// ---------------------------------------------------------------------------------------------

/**
 * Player 0's keep at (5, 5); its home tile at (gx, gy). Jobs and rounds (2026-12-04): a worker
 * handed a scroll away from home walks home first, and one handed it at home with a load unloads
 * it first; so these tests put the worker at the home tile, hand it the scroll (its round starts at
 * once) and only then give it its load.
 */
function keepWorld(gx = 14, gy = 7) {
  const w = flatWorld();
  w.castles.push({ x: 7, y: 7, gateX: gx, gateY: gy, owner: 0, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  w.castles[0].keep = addPiece(w, PIECE_KEEP, 0, 5, 5, FEET, false, 0);
  return w;
}

test('Reinforce ground packs the tiles under its walls first, 1 stone a tile, and ends when the stone is gone', () => {
  const w = keepWorld(13, 14);
  for (let x = 12; x <= 15; x++) addPiece(w, PIECE_SEGMENT, 0, x, 12, FEET);
  const i = spawnWorker(w, 0, 13, 14, DIR_N);
  give(w, i, [GROUND_STEP, STAY]);
  w.workers.loadRes[i] = RES_STONE; w.workers.loadAmount[i] = 3;
  run(w, 2);
  assert.equal(w.workers.seekKind[i], SEEK_GROUND, 'it walks to a tile under a wall, not the one it stands on');
  runUntil(w, () => w.workers.action[i] === ACT_PACK, 40);
  runUntil(w, () => w.workers.step[i] === 1, 200);
  let under = 0, other = 0;
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 64; x++) {
      if (getCell(w, x, y, GROUND) !== PACKED_ROCK) continue;
      assert.equal(getCell(w, x, y, GROUND - 1), PACKED_ROCK, 'the top two ground cells');
      assert.equal(getCell(w, x, y, GROUND - 2), DIRT);
      if (y === 12 && x >= 12 && x <= 15) under++; else other++;
    }
  }
  assert.deepEqual([under, other], [3, 0], 'three tiles under the wall, nothing else');
  assert.equal(w.workers.loadAmount[i], 0, '1 stone a tile');
  // The walls still stand (their ground changed under them, it did not go).
  run(w, 25);
  for (let x = 12; x <= 15; x++) assert.ok(w.pieces.head[12 * w.width + x] !== -1);
});

test('Reinforce ground: then the open tiles nearest, never beyond the range of its keep, never under a tree; a road stays a road', () => {
  const w = keepWorld(20, 12);
  const road = 12 * w.width + 20;
  w.flags[road] |= FLAG_PATH;
  addObject(w, OBJ_PINE, 21, 12);
  addObject(w, OBJ_PILE, 19, 12, 5, RES_WOOD);
  const i = spawnWorker(w, 0, 20, 12, DIR_N);
  give(w, i, [GROUND_STEP, STAY]);
  w.workers.loadRes[i] = RES_STONE; w.workers.loadAmount[i] = 1;
  runUntil(w, () => w.workers.step[i] === 1, 200);
  assert.equal(getCell(w, 20, 12, GROUND), PACKED_ROCK, 'its own tile first (the nearest)');
  assert.equal(getCell(w, 20, 11, GROUND), DIRT, 'one stone, one tile');
  give(w, i, [GROUND_STEP, STAY]);
  w.workers.loadRes[i] = RES_STONE; w.workers.loadAmount[i] = 8;
  runUntil(w, () => w.workers.step[i] === 1, 400);
  assert.ok((w.flags[road] & FLAG_PATH) !== 0, 'still a road');
  assert.equal(getCell(w, 21, 12, GROUND), DIRT, 'not under the tree');
  assert.equal(getCell(w, 19, 12, GROUND), PACKED_ROCK, 'a pile is no hindrance');
  // Too far from the keep (more than 12 tiles from its footprint): nothing to do, the step ends.
  // (It walks out there first: 14 tiles east of home, all of its area is out of range.)
  const far = spawnWorker(w, 0, 20, 12, DIR_N);
  give(w, far, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 14], GROUND_STEP, STAY]);
  w.workers.loadRes[far] = RES_STONE; w.workers.loadAmount[far] = 5;
  runUntil(w, () => w.workers.step[far] === 2, 300);
  assert.equal(w.workers.x[far], 34);
  assert.equal(w.workers.loadAmount[far], 5);
  // Without stone it cannot be done.
  const wood = spawnWorker(w, 0, 20, 12, DIR_N);
  give(w, wood, [GROUND_STEP, STAY]);
  w.workers.loadRes[wood] = RES_WOOD; w.workers.loadAmount[wood] = 5;
  run(w, 2);
  assert.ok(w.workers.stuckTimer[wood] > 0);
  assert.equal(HANDOVER_TICKS > 0, true);
});
