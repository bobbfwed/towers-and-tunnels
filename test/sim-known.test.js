// What each player knows underground: the block a spawned worker learns, how walking and
// digging extend it, that other players learn nothing from it, the per-chunk versions, isKnown
// for cells open to the sky, and the knowledge checksum.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, AIR, DIRT, KNOW_RADIUS, DIG_LEVEL, DIR_N, DIR_E, WALK_TICKS,
} from '../src/sim/constants.js';
import { createWorld, finishBulk, setCell, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, setWorkerDig } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { markKnown, isKnown, fullKnownChecksum } from '../src/sim/known.js';

const GROUND = 10;
const FEET = GROUND + 1;

function flatWorld(size = 32, ground = GROUND) {
  const w = createWorld(size, size);
  for (let t = 0; t < size * size; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + ground + 1);
  finishBulk(w);
  return w;
}

function setHeight(w, x, y, top) {
  for (let z = 1; z < LEVELS; z++) setCell(w, x, y, z, z <= top ? DIRT : AIR);
}

function setHeights(w, x0, y0, x1, y1, top) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setHeight(w, x, y, top);
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

/** Has player p discovered cell (x, y, z)? (The bit alone, without what the sky shows.) */
const bit = (w, p, x, y, z) => (w.known[(y * w.width + x) * LEVELS + z] >> p) & 1;

/** How many cells player p has discovered. */
function countKnown(w, p) {
  let n = 0;
  for (let i = 0; i < w.known.length; i++) n += (w.known[i] >> p) & 1;
  return n;
}

const SIDE = 2 * KNOW_RADIUS + 1;

test('a new world knows nothing; a spawned worker knows the 5 by 5 by 5 block around its feet', () => {
  const w = flatWorld();
  assert.equal(countKnown(w, 0), 0);
  assert.equal(w.knownSum, 0);
  spawnWorker(w, 0, 10, 10, DIR_N);
  assert.equal(countKnown(w, 0), SIDE * SIDE * SIDE);
  for (let x = 8; x <= 12; x++) for (let y = 8; y <= 12; y++) for (let z = FEET - 2; z <= FEET + 2; z++) {
    assert.equal(bit(w, 0, x, y, z), 1, `${x},${y},${z}`);
  }
  assert.equal(bit(w, 0, 7, 10, FEET), 0, 'nothing further');
  assert.equal(bit(w, 0, 10, 13, FEET), 0);
  assert.equal(bit(w, 0, 10, 10, FEET - 3), 0);
  assert.equal(bit(w, 0, 10, 10, FEET + 3), 0);
  assert.equal(countKnown(w, 1), 0, 'the other player knows none of it');
  // Cut off at the map's edges (and the bottom).
  const v = flatWorld(32, 1);
  spawnWorker(v, 3, 0, 0, DIR_N); // feet at level 2: levels 0 to 4
  assert.equal(countKnown(v, 3), 3 * 3 * 5);
  assert.equal(fullKnownChecksum(v), v.knownSum);
});

test('a walker extends what its owner knows tile by tile', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 5, 10, DIR_E);
  for (let k = 1; k <= 6; k++) {
    run(w, WALK_TICKS);
    assert.equal(w.workers.x[i], 5 + k);
    assert.equal(countKnown(w, 0), SIDE * SIDE * (SIDE + k), `after ${k} steps`);
  }
  assert.equal(bit(w, 0, 13, 10, FEET - 2), 1, 'the ground under where it has walked');
  assert.equal(bit(w, 0, 14, 10, FEET), 0, 'not yet ahead of it');
  assert.equal(countKnown(w, 1), 0);
  assert.equal(fullKnownChecksum(w), w.knownSum);
});

test('a digger knows the walls of its tunnel two cells deep; the other player knows none of it', () => {
  const w = flatWorld();
  setHeights(w, 12, 0, 31, 31, GROUND + 8);
  spawnWorker(w, 1, 4, 20, DIR_N); // a worker of player 1 far away
  const i = spawnWorker(w, 0, 8, 5, DIR_E);
  setWorkerDig(w, i, DIG_LEVEL);
  const ws = w.workers;
  while (ws.x[i] < 20) stepWorld(w);
  for (let x = 12; x <= 20; x++) {
    for (const z of [FEET, FEET + 1]) {
      for (const y of [3, 4, 6, 7]) assert.equal(bit(w, 0, x, y, z), 1, `wall ${x},${y},${z}`);
      for (const y of [2, 8]) assert.equal(bit(w, 0, x, y, z), 0, `beyond the wall ${x},${y},${z}`);
      assert.equal(bit(w, 1, x, 5, z), 0, 'player 1 knows nothing of the gallery');
    }
    assert.equal(bit(w, 0, x, 5, FEET + 2), 1, 'the roof');
    assert.equal(bit(w, 0, x, 5, FEET - 2), 1, 'the ground under the floor');
    // (x = 12 is the hillside face itself, open to the sky: everyone sees that.)
    assert.equal(isKnown(w, 1, x, 5, FEET), x === 12, 'isKnown shows him only the hillside face');
    assert.equal(isKnown(w, 0, x, 5, FEET), true);
  }
  assert.equal(fullKnownChecksum(w), w.knownSum);
});

test('knownVersion goes up only for chunks where a bit was newly set', () => {
  const w = flatWorld(64);
  const versions = () => Array.from(w.knownVersion);
  const chunk = (cx, cy) => cy * w.chunksX + cx;
  const v0 = versions();
  assert.ok(v0.every((v) => v === 0));
  spawnWorker(w, 0, 20, 20, DIR_N); // block 18..22: inside chunk (1, 1)
  const v1 = versions();
  v1.forEach((v, c) => assert.equal(v, c === chunk(1, 1) ? 1 : 0, `chunk ${c}`));
  spawnWorker(w, 0, 20, 20, DIR_N); // the same block again: nothing new
  assert.deepEqual(versions(), v1);
  spawnWorker(w, 2, 20, 20, DIR_N); // another player: new bits
  assert.equal(w.knownVersion[chunk(1, 1)], 2);
  // A block across a chunk corner: four chunks, once each.
  spawnWorker(w, 0, 16, 32, DIR_N); // x 14..18 and y 30..34
  const v2 = versions();
  for (const [cx, cy] of [[0, 1], [1, 1], [0, 2], [1, 2]]) {
    assert.equal(v2[chunk(cx, cy)], v1[chunk(cx, cy)] + (cx === 1 && cy === 1 ? 2 : 1));
  }
  assert.equal(v2.filter((v, c) => v !== v1[c]).length, 4);
  // markKnown on its own reports what it added.
  assert.equal(markKnown(w, 0, 20, 20, FEET), 0);
  assert.equal(markKnown(w, 5, 20, 20, FEET), SIDE * SIDE * SIDE);
});

test('isKnown: surface cells and cliff faces are known without any worker; the inside of a hill is not', () => {
  const w = flatWorld();
  setHeights(w, 16, 0, 31, 31, GROUND + 8); // a cliff of 8 facing west at x = 16
  for (let p = 0; p < 8; p++) {
    assert.equal(isKnown(w, p, 5, 5, GROUND), true, 'the top solid cell');
    assert.equal(isKnown(w, p, 5, 5, FEET + 4), true, 'the air above it');
    assert.equal(isKnown(w, p, 5, 5, GROUND - 1), false, 'just under the surface');
    assert.equal(isKnown(w, p, 16, 5, GROUND + 4), true, 'a cell of the cliff face');
    assert.equal(isKnown(w, p, 16, 5, GROUND + 1), true, 'the foot of the cliff face');
    assert.equal(isKnown(w, p, 16, 5, GROUND), false, 'level with the ground in front: hidden');
    assert.equal(isKnown(w, p, 17, 5, GROUND + 4), false, 'one cell behind the face');
    assert.equal(isKnown(w, p, 24, 10, GROUND + 4), false, 'deep inside the hill');
    assert.equal(isKnown(w, p, 24, 10, GROUND + 8), true, 'the hilltop');
    assert.equal(isKnown(w, p, 31, 10, GROUND + 4), false, 'the map edge is no cliff face');
  }
  assert.equal(isKnown(w, 0, -1, 5, FEET), false, 'outside the map');
  assert.equal(isKnown(w, 0, 5, 32, FEET), false);
  assert.equal(isKnown(w, 0, 5, 5, LEVELS), false);
  assert.equal(isKnown(w, 0, 5, 5, -1), false);
  // A worker deep inside makes it known to its owner only.
  markKnown(w, 3, 24, 10, GROUND + 4);
  assert.equal(isKnown(w, 3, 24, 10, GROUND + 4), true);
  assert.equal(isKnown(w, 2, 24, 10, GROUND + 4), false);
});

test('knowledge is part of the state: checksum, copies, and the same run gives the same bits', () => {
  const w = flatWorld();
  const base = stateChecksum(w);
  const c = cloneWorld(w);
  markKnown(c, 0, 5, 5, 3);
  assert.notEqual(stateChecksum(c), base, 'a new known bit changes the state checksum');
  assert.equal(w.knownSum, 0, 'the copy is independent');
  assert.equal(countKnown(w, 0), 0);
  // The same bits by a different player give a different checksum.
  const d = cloneWorld(w);
  markKnown(d, 1, 5, 5, 3);
  assert.notEqual(stateChecksum(d), stateChecksum(c));
  // Order does not matter: the same marks in another order give the same sum.
  const e = cloneWorld(w), f = cloneWorld(w);
  markKnown(e, 0, 5, 5, 3); markKnown(e, 1, 6, 5, 3); markKnown(e, 0, 9, 9, 9);
  markKnown(f, 0, 9, 9, 9); markKnown(f, 1, 6, 5, 3); markKnown(f, 0, 5, 5, 3);
  assert.equal(e.knownSum, f.knownSum);
  assert.equal(e.knownSum, fullKnownChecksum(e));
  assert.deepEqual(e.known, f.known);
  // cloneWorld copies the bits and the versions.
  const g = cloneWorld(e);
  assert.deepEqual(g.known, e.known);
  assert.deepEqual(g.knownVersion, e.knownVersion);
  assert.equal(stateChecksum(g), stateChecksum(e));
});
