// The world store: setCell keeps world.top, the chunk versions and the checksum right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, CHUNK, AIR, DIRT, ROCK, STONE, WATER, BEDROCK, OBJ_PINE, OBJ_BOULDER, OBJECT_TYPES,
} from '../src/sim/constants.js';
import {
  createWorld, cellIndex, getCell, setCell, isSolid, finishBulk, fullChecksum,
  addObject, removeObject, objectAt, setObjectAmount, cloneWorld,
} from '../src/sim/world.js';
import { createRng, rngInt, rngNext } from '../src/sim/rng.js';

/** Highest solid level of a column, found the slow way. */
function slowTop(world, x, y) {
  for (let z = LEVELS - 1; z >= 0; z--) if (isSolid(getCell(world, x, y, z))) return z;
  return -1;
}

function assertTopsRight(world) {
  for (let y = 0; y < world.height; y++) {
    for (let x = 0; x < world.width; x++) {
      const want = slowTop(world, x, y);
      if (world.top[y * world.width + x] !== want) {
        assert.fail(`top of (${x}, ${y}) is ${world.top[y * world.width + x]}, should be ${want}`);
      }
    }
  }
}

test('a new world has a bedrock floor, top 0 everywhere and a correct checksum', () => {
  const w = createWorld(32, 48);
  assert.equal(w.width, 32);
  assert.equal(w.height, 48);
  assert.equal(w.cells.length, 32 * 48 * LEVELS);
  assert.equal(w.chunksX, 2);
  assert.equal(w.chunksY, 3);
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 32; x++) {
      assert.equal(getCell(w, x, y, 0), BEDROCK);
      assert.equal(getCell(w, x, y, 1), AIR);
      assert.equal(w.top[y * 32 + x], 0);
    }
  }
  assert.equal(w.checksum, fullChecksum(w));
  assert.equal(cellIndex(w, 3, 2, 5), (2 * 32 + 3) * LEVELS + 5);
});

test('getCell outside the map: bedrock sideways and below, air above', () => {
  const w = createWorld(16, 16);
  assert.equal(getCell(w, -1, 3, 10), BEDROCK);
  assert.equal(getCell(w, 16, 3, 10), BEDROCK);
  assert.equal(getCell(w, 3, -1, 10), BEDROCK);
  assert.equal(getCell(w, 3, 16, 10), BEDROCK);
  assert.equal(getCell(w, 3, 3, -1), BEDROCK);
  assert.equal(getCell(w, 3, 3, LEVELS), AIR);
});

test('createWorld refuses sizes that are not multiples of the chunk size', () => {
  assert.throws(() => createWorld(20, 16));
  assert.throws(() => createWorld(0, 16));
});

test('isSolid follows the material table', () => {
  assert.equal(isSolid(AIR), false);
  assert.equal(isSolid(WATER), false);
  assert.equal(isSolid(DIRT), true);
  assert.equal(isSolid(BEDROCK), true);
});

test('after thousands of random setCell calls, top and checksum still match a recomputation', () => {
  const w = createWorld(32, 32);
  const r = createRng(42);
  const materials = [AIR, DIRT, ROCK, STONE, WATER, AIR, AIR];
  for (let k = 0; k < 6000; k++) {
    const x = rngInt(r, 34) - 1;            // a few calls fall outside the map on purpose
    const y = rngInt(r, 34) - 1;
    const z = rngInt(r, LEVELS + 1);        // and a few hit z = 0 or above the top
    setCell(w, x, y, z, materials[rngInt(r, materials.length)]);
  }
  assertTopsRight(w);
  assert.equal(w.checksum, fullChecksum(w));
});

test('the checksum does not depend on the order of the changes', () => {
  const r = createRng(7);
  const changes = [];
  const seen = new Set();
  while (changes.length < 2000) {
    const x = rngInt(r, 32), y = rngInt(r, 32), z = 1 + rngInt(r, LEVELS - 1);
    const key = (y * 32 + x) * LEVELS + z;
    if (seen.has(key)) continue;
    seen.add(key);
    changes.push([x, y, z, 1 + rngInt(r, 7)]);
  }
  const a = createWorld(32, 32), b = createWorld(32, 32);
  for (const [x, y, z, m] of changes) setCell(a, x, y, z, m);
  for (let k = changes.length - 1; k >= 0; k--) {
    const [x, y, z, m] = changes[k];
    setCell(b, x, y, z, m);
  }
  assert.equal(a.checksum, b.checksum);
  assert.equal(a.checksum, fullChecksum(a));
  assert.notEqual(a.checksum, createWorld(32, 32).checksum);

  // Changing a cell and changing it back restores the checksum exactly.
  const before = a.checksum;
  const [x, y, z, m] = changes[0];
  setCell(a, x, y, z, m === DIRT ? ROCK : DIRT);
  assert.notEqual(a.checksum, before);
  setCell(a, x, y, z, m);
  assert.equal(a.checksum, before);
});

test('setCell bumps the neighbouring chunk on an edge, and all four on a corner', () => {
  const w = createWorld(CHUNK * 3, CHUNK * 3);
  const versions = () => Array.from(w.chunkVersion);
  const changed = (before) => versions().map((v, i) => (v !== before[i] ? i : -1)).filter((i) => i >= 0);

  // Inside a chunk: only that chunk.
  let before = versions();
  setCell(w, CHUNK + 5, CHUNK + 5, 3, DIRT);
  assert.deepEqual(changed(before), [4]);

  // East edge of the middle chunk: it and the chunk to the east.
  before = versions();
  setCell(w, 2 * CHUNK - 1, CHUNK + 5, 3, DIRT);
  assert.deepEqual(changed(before), [4, 5]);

  // West edge: it and the chunk to the west.
  before = versions();
  setCell(w, CHUNK, CHUNK + 5, 3, DIRT);
  assert.deepEqual(changed(before), [3, 4]);

  // North-west corner of the middle chunk: the four chunks around that corner.
  before = versions();
  setCell(w, CHUNK, CHUNK, 3, DIRT);
  assert.deepEqual(changed(before), [0, 1, 3, 4]);

  // South-east corner of the middle chunk.
  before = versions();
  setCell(w, 2 * CHUNK - 1, 2 * CHUNK - 1, 3, DIRT);
  assert.deepEqual(changed(before), [4, 5, 7, 8]);

  // On the map's own edge there is no neighbour to bump.
  before = versions();
  setCell(w, 0, 0, 3, DIRT);
  assert.deepEqual(changed(before), [0]);

  // No change, no bump.
  before = versions();
  setCell(w, 0, 0, 3, DIRT);
  assert.deepEqual(changed(before), []);
});

test('bedrock at z = 0 cannot be changed', () => {
  const w = createWorld(16, 16);
  const sum = w.checksum;
  assert.equal(setCell(w, 4, 4, 0, AIR), false);
  assert.equal(setCell(w, 4, 4, 0, DIRT), false);
  assert.equal(getCell(w, 4, 4, 0), BEDROCK);
  assert.equal(w.top[4 * 16 + 4], 0);
  assert.equal(w.checksum, sum);
  // Removing everything above leaves top at 0, never below.
  setCell(w, 4, 4, 1, DIRT);
  setCell(w, 4, 4, 1, AIR);
  assert.equal(w.top[4 * 16 + 4], 0);
});

test('setCell ignores cells outside the map and unknown materials', () => {
  const w = createWorld(16, 16);
  const sum = w.checksum;
  assert.equal(setCell(w, -1, 0, 3, DIRT), false);
  assert.equal(setCell(w, 0, 16, 3, DIRT), false);
  assert.equal(setCell(w, 0, 0, LEVELS, DIRT), false);
  assert.equal(setCell(w, 0, 0, 3, 200), false);
  assert.equal(w.checksum, sum);
});

test('top: adding above raises it, removing the top looks down the column', () => {
  const w = createWorld(16, 16);
  const top = () => w.top[2 * 16 + 1];
  setCell(w, 1, 2, 5, ROCK);
  assert.equal(top(), 5);
  setCell(w, 1, 2, 9, DIRT);
  assert.equal(top(), 9);
  setCell(w, 1, 2, 7, WATER);       // water is not solid: top stays
  assert.equal(top(), 9);
  setCell(w, 1, 2, 9, AIR);
  assert.equal(top(), 5);
  setCell(w, 1, 2, 5, WATER);
  assert.equal(top(), 0);
});

test('finishBulk rebuilds top and the checksum after direct writes, and bumps every chunk', () => {
  const w = createWorld(32, 32);
  for (let z = 1; z <= 10; z++) w.cells[cellIndex(w, 3, 4, z)] = DIRT;
  w.cells[cellIndex(w, 5, 5, 20)] = STONE;
  const before = Array.from(w.chunkVersion);
  finishBulk(w);
  assert.equal(w.top[4 * 32 + 3], 10);
  assert.equal(w.top[5 * 32 + 5], 20);
  assert.equal(w.checksum, fullChecksum(w));
  w.chunkVersion.forEach((v, i) => assert.ok(v > before[i]));
});

test('objects: add, find, change, remove; checksum and chunk versions follow', () => {
  const w = createWorld(32, 32);
  const empty = w.checksum;
  const v0 = w.chunkVersion[1];
  const a = addObject(w, OBJ_PINE, 20, 3, 25, 2);
  assert.ok(a >= 0);
  assert.equal(objectAt(w, 20, 3), a);
  assert.equal(w.objects.type[a], OBJ_PINE);
  assert.equal(w.objects.amount[a], 25);
  assert.equal(w.objects.variant[a], 2);
  assert.ok(w.chunkVersion[1] > v0);
  assert.notEqual(w.checksum, empty);
  assert.equal(w.checksum, fullChecksum(w));

  assert.equal(addObject(w, OBJ_BOULDER, 20, 3), -1, 'one object per tile');
  assert.equal(addObject(w, OBJ_BOULDER, 40, 3), -1, 'not outside the map');
  const b = addObject(w, OBJ_BOULDER, 1, 1);
  assert.equal(w.objects.amount[b], OBJECT_TYPES[OBJ_BOULDER].amount, 'default amount from the table');

  assert.equal(setObjectAmount(w, a, 10), true);
  assert.equal(w.objects.amount[a], 10);
  assert.equal(w.checksum, fullChecksum(w));

  assert.equal(removeObject(w, a), true);
  assert.equal(removeObject(w, a), false);
  assert.equal(objectAt(w, 20, 3), -1);
  assert.equal(w.objects.type[a], 0);
  assert.equal(w.checksum, fullChecksum(w));
  assert.equal(removeObject(w, b), true);
  assert.equal(w.checksum, empty);

  // A freed slot is reused; many objects grow the arrays.
  const c = addObject(w, OBJ_PINE, 5, 5);
  assert.ok(c === a || c === b);
  for (let k = 0; k < 1000; k++) addObject(w, OBJ_PINE, k % 32, (k >> 5) % 32);
  assert.ok(w.objects.capacity >= w.objects.count);
  assert.equal(w.checksum, fullChecksum(w));
});

test('cloneWorld makes an independent copy', () => {
  const w = createWorld(16, 16);
  setCell(w, 1, 1, 3, DIRT);
  addObject(w, OBJ_PINE, 2, 2);
  const c = cloneWorld(w);
  assert.equal(c.checksum, w.checksum);
  setCell(c, 1, 1, 3, AIR);
  removeObject(c, 0);
  assert.equal(getCell(w, 1, 1, 3), DIRT);
  assert.equal(objectAt(w, 2, 2), 0);
  assert.equal(w.checksum, fullChecksum(w));
  assert.equal(c.checksum, fullChecksum(c));
});

test('the seeded generator repeats from the same seed and can be copied', () => {
  const a = createRng(99), b = createRng(99);
  for (let k = 0; k < 100; k++) assert.equal(rngNext(a), rngNext(b));
  const copy = a.slice();
  assert.equal(rngNext(a), rngNext(copy));
  const c = createRng(100);
  assert.notEqual(rngNext(createRng(99)), rngNext(c));
  for (let k = 0; k < 1000; k++) {
    const n = rngInt(a, 7);
    assert.ok(n >= 0 && n < 7 && Number.isInteger(n));
  }
});
