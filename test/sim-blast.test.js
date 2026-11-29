// Blasts: hardness decides how far a blast reaches; bedrock never goes; top and checksum stay right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, AIR, DIRT, ROCK, STONE, WATER, BEDROCK, OBJ_PINE } from '../src/sim/constants.js';
import { createWorld, cellIndex, finishBulk, fullChecksum, isSolid, getCell, addObject, objectAt } from '../src/sim/world.js';
import { blast } from '../src/sim/blast.js';
import { generateMap } from '../src/sim/mapgen.js';
import { createRng, rngInt } from '../src/sim/rng.js';

/** A 64 by 64 world filled from level 1 to 30 with one material. */
function filledWorld(material) {
  const w = createWorld(64, 64);
  for (let t = 0; t < 64 * 64; t++) w.cells.fill(material, t * LEVELS + 1, t * LEVELS + 31);
  finishBulk(w);
  return w;
}

/** Farthest removed cell from (x, y, z), squared, and how many went. */
function crater(w, before, x, y, z) {
  let far = 0, count = 0;
  for (let i = 0; i < w.cells.length; i++) {
    if (before[i] !== AIR && w.cells[i] === AIR) {
      count++;
      const cz = i % LEVELS, col = (i - cz) / LEVELS;
      const cx = col % w.width, cy = (col - cx) / w.width;
      far = Math.max(far, (cx - x) ** 2 + (cy - y) ** 2 + (cz - z) ** 2);
    }
  }
  return { far, count };
}

function assertTopsRight(w) {
  for (let t = 0; t < w.width * w.height; t++) {
    let z = LEVELS - 1;
    while (!isSolid(w.cells[t * LEVELS + z])) z--;
    if (w.top[t] !== z) assert.fail(`top of tile ${t} is ${w.top[t]}, should be ${z}`);
  }
}

test('soft ground goes further than rock, and rock further than stone', () => {
  const r = 6;
  const results = {};
  for (const m of [DIRT, ROCK, STONE]) {
    const w = filledWorld(m);
    const before = w.cells.slice();
    const removed = blast(w, 32, 32, 20, r);
    const c = crater(w, before, 32, 32, 20);
    assert.equal(removed, c.count);
    results[m] = c;
  }
  assert.ok(results[DIRT].far > results[ROCK].far, 'dirt reaches further than rock');
  assert.ok(results[ROCK].far > results[STONE].far, 'rock reaches further than stone');
  assert.ok(results[DIRT].count > results[ROCK].count && results[ROCK].count > results[STONE].count);
  assert.ok(results[DIRT].far <= r * r, 'never beyond the radius');
  assert.ok(results[DIRT].far >= (r - 1) ** 2, 'soft ground goes out to about the full radius');
  assert.ok(results[ROCK].far <= 5 * 5, 'rock about two thirds of the radius');
  assert.ok(results[STONE].far <= 4 * 4, 'stone and ore about half');
});

test('a blast never removes bedrock', () => {
  const w = filledWorld(DIRT);
  blast(w, 10, 10, 1, 8);
  blast(w, 0, 0, 0, 8);
  for (let t = 0; t < 64 * 64; t++) assert.equal(w.cells[t * LEVELS], BEDROCK);
  // Bedrock placed higher up is not removed either.
  const v = createWorld(16, 16);
  v.cells[cellIndex(v, 8, 8, 10)] = BEDROCK;
  finishBulk(v);
  blast(v, 8, 8, 10, 4);
  assert.equal(getCell(v, 8, 8, 10), BEDROCK);
});

test('water in the bowl goes too, and objects on blasted ground are removed', () => {
  const w = filledWorld(DIRT);
  for (let z = 31; z <= 32; z++) w.cells[cellIndex(w, 20, 20, z)] = WATER;
  finishBulk(w);
  addObject(w, OBJ_PINE, 21, 21);
  addObject(w, OBJ_PINE, 50, 50);
  blast(w, 20, 20, 30, 4);
  assert.equal(getCell(w, 20, 20, 31), AIR);
  assert.equal(objectAt(w, 21, 21), -1, 'tree on the crater is gone');
  assert.notEqual(objectAt(w, 50, 50), -1, 'tree far away stays');
  assert.equal(w.checksum, fullChecksum(w));
});

test('blasts keep top and the checksum right, and repeat exactly on a fresh copy', () => {
  const run = () => {
    const w = generateMap({ seed: 11 });
    const r = createRng(5);
    for (let k = 0; k < 300; k++) {
      const x = rngInt(r, w.width), y = rngInt(r, w.height);
      blast(w, x, y, w.top[y * w.width + x] - rngInt(r, 3), 2 + rngInt(r, 5));
    }
    return w;
  };
  const a = run();
  assertTopsRight(a);
  assert.equal(a.checksum, fullChecksum(a));
  const b = run();
  assert.equal(a.checksum, b.checksum);
  assert.ok(Buffer.from(a.cells.buffer).equals(Buffer.from(b.cells.buffer)));
  assert.deepEqual(a.objects.type, b.objects.type);
});

test('a blast with no radius or far outside the map changes nothing', () => {
  const w = filledWorld(DIRT);
  const sum = w.checksum;
  assert.equal(blast(w, 10, 10, 20, 0), 0);
  assert.equal(blast(w, -50, -50, 20, 5), 0);
  assert.equal(w.checksum, sum);
});
