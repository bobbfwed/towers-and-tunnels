// Workers: walking, steps up and down, turning, falls, headroom, water, craters and blasts, and
// the position helper for drawing. All on small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, AIR, DIRT, WATER, BODY, W_NONE, W_WALK, W_FALL, W_DROWN, DIR_E, DIR_W, DIR_SE, DIR_N,
  WALK_TICKS, WALK_TICKS_DIAGONAL, SAFE_FALL, DROWN_TICKS,
} from '../src/sim/constants.js';
import { createWorld, finishBulk, getCell, setCell, isSolid, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, killWorker, workerPosition } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { blast } from '../src/sim/blast.js';

// ---------------------------------------------------------------------------------------------
// Hand-built worlds: flat ground that a test can raise, lower, flood or roof over, tile by tile.
// All changes go through setCell, so world.top stays right. (Kept in this file: Node runs every
// .js file under test/ as a test file, so a separate helper module would count as one.)
// ---------------------------------------------------------------------------------------------

const GROUND = 10;       // level of the top solid cell of the flat ground
const FEET = GROUND + 1; // where a worker's feet are on it

/** A size by size world of dirt from level 1 up to `ground`, air above. */
function flatWorld(size = 32, ground = GROUND) {
  const w = createWorld(size, size);
  for (let t = 0; t < size * size; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + ground + 1);
  finishBulk(w);
  return w;
}

/** Makes tile (x, y) solid dirt up to level `top` and air above. */
function setHeight(w, x, y, top) {
  for (let z = 1; z < LEVELS; z++) setCell(w, x, y, z, z <= top ? DIRT : AIR);
}

/** Sets the height of every tile in the rectangle x0..x1, y0..y1 (both included). */
function setHeights(w, x0, y0, x1, y1, top) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setHeight(w, x, y, top);
}

/** Puts `depth` cells of water on top of the ground of tile (x, y). */
function flood(w, x, y, depth) {
  const top = w.top[y * w.width + x];
  for (let k = 1; k <= depth; k++) setCell(w, x, y, top + k, WATER);
}

/** Puts one cell of `material` at level z in every tile of the rectangle. */
function fill(w, x0, y0, x1, y1, z, material) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setCell(w, x, y, z, material);
}

/** Steps the world n ticks. */
function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

test('spawn puts a worker on the ground; kill frees the slot for reuse; count and alive follow', () => {
  const w = flatWorld();
  setHeight(w, 3, 3, 15);
  const a = spawnWorker(w, 0, 5, 5, DIR_E);
  const b = spawnWorker(w, 1, 3, 3, DIR_N);
  const ws = w.workers;
  assert.equal(a, 0);
  assert.equal(b, 1);
  assert.equal(ws.z[a], FEET);
  assert.equal(ws.z[b], 16, 'feet in the first cell above the top');
  assert.equal(ws.state[a], W_WALK);
  assert.equal(ws.owner[b], 1);
  assert.equal(ws.count, 2);
  assert.equal(ws.alive, 2);
  assert.equal(spawnWorker(w, 0, -1, 5, DIR_E), -1, 'outside the map');
  assert.equal(spawnWorker(w, 0, 5, 32, DIR_E), -1);
  assert.ok(killWorker(w, b));
  assert.equal(ws.state[b], W_NONE);
  assert.equal(ws.count, 1, 'count is the highest slot in use + 1');
  assert.equal(ws.alive, 1);
  assert.ok(!killWorker(w, b), 'a free slot cannot die twice');
  assert.equal(spawnWorker(w, 0, 6, 6, DIR_E), b, 'the freed slot is reused');
  assert.equal(ws.count, 2);
  // Many workers: the arrays grow and keep what they hold.
  for (let k = 0; k < 600; k++) spawnWorker(w, 0, k % 32, (k >> 5) % 32, k & 7);
  assert.equal(w.workers.alive, 602);
  assert.ok(w.workers.capacity >= 602);
  assert.equal(w.workers.z[a], FEET);
  assert.equal(w.workers.x[b], 6);
});

test('on flat ground: one side step takes WALK_TICKS, one diagonal step WALK_TICKS_DIAGONAL', () => {
  const w = flatWorld();
  const e = spawnWorker(w, 0, 5, 5, DIR_E);
  const d = spawnWorker(w, 0, 5, 20, DIR_SE);
  const ws = w.workers;
  run(w, WALK_TICKS - 1);
  assert.equal(ws.x[e], 5, 'still on the old tile one tick before the step is complete');
  run(w, 1);
  assert.equal(ws.x[e], 6);
  assert.equal(ws.y[e], 5);
  assert.equal(ws.z[e], FEET);
  run(w, WALK_TICKS);
  assert.equal(ws.x[e], 7, 'and on without a pause');
  // The diagonal walker, WALK_TICKS * 2 = 20 ticks in: one diagonal step (14) done.
  assert.equal(ws.x[d], 6);
  assert.equal(ws.y[d], 21);
  const w2 = flatWorld();
  const d2 = spawnWorker(w2, 0, 5, 5, DIR_SE);
  run(w2, WALK_TICKS_DIAGONAL - 1);
  assert.equal(w2.workers.x[d2], 5);
  run(w2, 1);
  assert.equal(w2.workers.x[d2], 6);
  assert.equal(w2.workers.y[d2], 6);
  assert.equal(w2.tick, WALK_TICKS_DIAGONAL);
});

test('it walks up and down a staircase of one level per tile', () => {
  const w = flatWorld();
  // Heights along x: flat 10, then up to 14 one level per tile, then down to 10 again.
  const heights = [10, 10, 10, 10, 11, 12, 13, 14, 13, 12, 11, 10];
  for (let x = 0; x < heights.length; x++) setHeights(w, x, 0, x, 31, heights[x]);
  const i = spawnWorker(w, 0, 1, 8, DIR_E);
  const ws = w.workers;
  let maxX = 0, maxZ = 0;
  for (let t = 0; t < 200; t++) {
    stepWorld(w);
    assert.equal(ws.state[i], W_WALK);
    // No overhangs here: the feet are always just above the top of the tile it belongs to.
    assert.equal(ws.z[i], w.top[ws.y[i] * w.width + ws.x[i]] + 1);
    if (ws.x[i] > maxX) maxX = ws.x[i];
    if (ws.z[i] > maxZ) maxZ = ws.z[i];
  }
  assert.equal(maxZ, 15, 'it reached the top of the stairs');
  assert.ok(maxX >= 13, 'and came down the other side');
});

test('it turns around at a two-level wall and at the map edge', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 10, 31, GROUND + 2);
  const i = spawnWorker(w, 0, 6, 5, DIR_E);
  const j = spawnWorker(w, 0, 2, 20, DIR_W);
  const ws = w.workers;
  let maxX = 0, minX = 99;
  for (let t = 0; t < 100; t++) {
    stepWorld(w);
    if (ws.x[i] > maxX) maxX = ws.x[i];
    if (ws.x[j] < minX) minX = ws.x[j];
  }
  assert.equal(maxX, 9, 'stopped short of the wall');
  assert.equal(ws.dir[i], DIR_W, 'and walks back');
  assert.ok(ws.x[i] < 9);
  assert.equal(minX, 0, 'walked to the edge');
  assert.equal(ws.dir[j], DIR_E, 'and turned');
  assert.ok(ws.x[j] > 0);
});

test('between two walls it goes back and forth for ever', () => {
  const w = flatWorld();
  setHeights(w, 4, 0, 4, 31, GROUND + 2);
  setHeights(w, 10, 0, 10, 31, GROUND + 3);
  const i = spawnWorker(w, 0, 6, 5, DIR_E);
  const ws = w.workers;
  let turns = 0, last = ws.dir[i], atWest = 0, atEast = 0;
  for (let t = 0; t < 5000; t++) {
    stepWorld(w);
    assert.equal(ws.state[i], W_WALK);
    assert.ok(ws.x[i] >= 5 && ws.x[i] <= 9, `stays between the walls (x ${ws.x[i]})`);
    if (ws.dir[i] !== last) { turns++; last = ws.dir[i]; }
    if (ws.x[i] === 5) atWest++;
    if (ws.x[i] === 9) atEast++;
  }
  // Each crossing: 4 steps of 10 ticks plus a tick to turn round. 5000 ticks: about 120 turns.
  assert.ok(turns > 100, `turned ${turns} times`);
  assert.ok(atWest > 0 && atEast > 0);
});

test('it walks off a ledge; a fall of SAFE_FALL is survived, one more level kills', () => {
  for (const drop of [SAFE_FALL, SAFE_FALL + 1]) {
    const w = flatWorld();
    setHeights(w, 10, 0, 31, 31, GROUND - drop);
    const i = spawnWorker(w, 0, 7, 5, DIR_E);
    const ws = w.workers;
    let fell = false;
    for (let t = 0; t < 60; t++) {
      stepWorld(w);
      if (ws.state[i] === W_FALL) fell = true;
    }
    assert.ok(fell, `it fell from the ${drop}-level ledge`);
    if (drop <= SAFE_FALL) {
      assert.equal(ws.alive, 1, 'survived');
      assert.equal(ws.state[i], W_WALK);
      assert.equal(ws.z[i], FEET - drop);
      assert.equal(ws.dir[i], DIR_E, 'walks on the same way');
      assert.ok(ws.x[i] > 10);
    } else {
      assert.equal(ws.alive, 0, 'died');
      assert.equal(ws.state[i], W_NONE);
    }
  }
});

test('a cliff of two levels down is a drop too, and a fall into the next tile lands there', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 31, 31, GROUND - 2);
  const i = spawnWorker(w, 0, 8, 5, DIR_E);
  const ws = w.workers;
  run(w, WALK_TICKS * 2);  // two steps: onto the drop tile
  assert.equal(ws.x[i], 10);
  assert.equal(ws.z[i], FEET, 'it walked in at its own level');
  run(w, 2);               // two levels at one tick each
  assert.equal(ws.z[i], FEET - 2);
  run(w, 1);
  assert.equal(ws.state[i], W_WALK);
});

test('it does not enter a place with one cell of headroom, and walks through a tunnel two high', () => {
  for (const ceiling of [FEET + 1, FEET + 2]) {
    const w = flatWorld();
    fill(w, 10, 0, 14, 31, ceiling, DIRT); // a roof over x = 10..14
    const i = spawnWorker(w, 0, 7, 5, DIR_E);
    const ws = w.workers;
    let maxX = 0;
    for (let t = 0; t < 120; t++) {
      stepWorld(w);
      if (ws.x[i] > maxX) maxX = ws.x[i];
    }
    if (ceiling === FEET + 1) {
      assert.equal(maxX, 9, 'one cell of headroom: it turned back');
    } else {
      assert.ok(maxX >= 15, 'two cells of headroom: it walked through');
      assert.equal(ws.z[i], FEET);
    }
  }
});

test('headroom is counted at the place it steps to: a roof blocks a step up, not a step down', () => {
  // A one-level block with a roof two cells above it: the step up would leave one cell of
  // headroom, so the worker turns.
  const w = flatWorld();
  setHeight(w, 10, 5, GROUND + 1);
  setCell(w, 10, 5, FEET + 2, DIRT);
  const i = spawnWorker(w, 0, 8, 5, DIR_E);
  run(w, WALK_TICKS * 3);
  assert.equal(w.workers.dir[i], DIR_W, 'turned at the low step up');
  // A one-level hole with a roof just above ground level: the place in the hole has its two
  // cells free, so the worker steps down into it (and up and out again on the far side).
  const v = flatWorld();
  setCell(v, 10, 5, GROUND, AIR);
  setCell(v, 10, 5, FEET + 1, DIRT);
  const k = spawnWorker(v, 0, 9, 5, DIR_E);
  run(v, WALK_TICKS);
  assert.equal(v.workers.x[k], 10);
  assert.equal(v.workers.z[k], FEET - 1, 'stepped down under the roof');
  run(v, WALK_TICKS);
  assert.equal(v.workers.x[k], 11);
  assert.equal(v.workers.z[k], FEET);
});

test('it wades through water one deep', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 12, 31, GROUND - 1);
  for (let x = 10; x <= 12; x++) flood(w, x, 5, 1);
  const i = spawnWorker(w, 0, 7, 5, DIR_E);
  const ws = w.workers;
  let maxX = 0, wet = false;
  for (let t = 0; t < 120; t++) {
    stepWorld(w);
    assert.notEqual(ws.state[i], W_DROWN);
    if (ws.x[i] > maxX) maxX = ws.x[i];
    if (ws.x[i] === 11) { wet = true; assert.equal(ws.z[i], FEET - 1, 'on the bottom'); }
  }
  assert.ok(wet && maxX >= 14, 'it crossed');
});

test('it drowns in water two deep after DROWN_TICKS and leaves a BODY cell at the bottom', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 10, 31, GROUND - 2);
  flood(w, 10, 5, 2);
  const i = spawnWorker(w, 0, 8, 5, DIR_E);
  const ws = w.workers;
  let t = 0;
  while (ws.state[i] !== W_DROWN && t < 100) { stepWorld(w); t++; }
  assert.equal(ws.state[i], W_DROWN, 'it went in and drowns');
  assert.equal(ws.x[i], 10);
  assert.equal(ws.z[i], FEET - 2, 'on the bottom of the ditch');
  run(w, DROWN_TICKS - 1);
  assert.equal(ws.state[i], W_DROWN, 'still flailing');
  run(w, 1);
  assert.equal(ws.state[i], W_NONE, 'gone after DROWN_TICKS');
  assert.equal(ws.alive, 0);
  assert.equal(getCell(w, 10, 5, FEET - 2), BODY, 'the body fills the lowest water cell');
  assert.equal(w.top[5 * w.width + 10], FEET - 2, 'and counts as solid ground');
});

test('a fall into deep water does not kill by height: the worker drowns instead', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 10, 31, GROUND - 8);
  flood(w, 10, 5, 2);                           // 8 levels down, the last two water
  const i = spawnWorker(w, 0, 9, 5, DIR_E);
  run(w, WALK_TICKS + 10);
  assert.equal(w.workers.state[i], W_DROWN);
});

test('drowned workers fill a two-deep, one-tile-wide ditch until the next one crosses', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 10, 31, GROUND - 2);
  for (let y = 0; y < 32; y++) flood(w, 10, y, 2);
  const ws = w.workers;
  let drowned = 0, crossed = false;
  for (let n = 0; n < 4 && !crossed; n++) {
    const i = spawnWorker(w, 0, 7, 5, DIR_E);
    for (let t = 0; t < 200; t++) {
      stepWorld(w);
      if (ws.state[i] === W_NONE) { drowned++; break; }
      if (ws.x[i] >= 12) { crossed = true; break; }
    }
  }
  assert.ok(crossed, 'a worker crossed the ditch');
  assert.equal(drowned, 1, 'over the body of the first');
  assert.equal(getCell(w, 10, 5, FEET - 2), BODY);
});

test('a new body pushes up a worker drowning on the same spot at once, even one stepped earlier', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 10, 31, GROUND - 2);
  flood(w, 10, 5, 2);
  const late = spawnWorker(w, 0, 6, 5, DIR_E);  // slot 0: stepped first every tick
  const early = spawnWorker(w, 0, 8, 5, DIR_E); // slot 1: reaches the water 20 ticks sooner
  const ws = w.workers;
  let t = 0;
  while (ws.state[early] !== W_NONE && t < 200) { stepWorld(w); t++; }
  assert.equal(ws.state[early], W_NONE, 'the first one drowned');
  assert.equal(getCell(w, 10, 5, FEET - 2), BODY);
  // In the very tick the body appeared, the other was lifted onto it: never inside it.
  assert.notEqual(ws.state[late], W_NONE);
  assert.equal(ws.x[late], 10);
  assert.equal(ws.z[late], FEET - 1);
  run(w, WALK_TICKS * 3);
  assert.ok(ws.x[late] >= 12, 'and, now only knee-deep, it walks on out of the ditch');
});

test('a crater under a standing worker makes it fall, also in the middle of a step', () => {
  const w = flatWorld();
  setHeights(w, 4, 0, 4, 31, GROUND + 2);
  setHeights(w, 6, 0, 6, 31, GROUND + 2);
  const i = spawnWorker(w, 0, 5, 5, DIR_E); // boxed in: it only turns on its tile
  const ws = w.workers;
  run(w, 3);
  setCell(w, 5, 5, GROUND, AIR);
  setCell(w, 5, 5, GROUND - 1, AIR);
  stepWorld(w);
  assert.equal(ws.state[i], W_FALL);
  run(w, 3);
  assert.equal(ws.state[i], W_WALK, 'landed');
  assert.equal(ws.z[i], FEET - 2);

  const v = flatWorld();
  const j = spawnWorker(v, 0, 5, 5, DIR_E);
  run(v, WALK_TICKS / 2);                    // halfway to x = 6
  setCell(v, 5, 5, GROUND, AIR);             // the ground it is leaving goes
  stepWorld(v);
  assert.equal(v.workers.state[j], W_FALL);
  assert.equal(v.workers.x[j], 5, 'it falls from the tile it belonged to');
  run(v, 2);
  assert.equal(v.workers.z[j], FEET - 1);
});

test('a blast kills the workers in its bowl and not the ones outside', () => {
  const w = flatWorld();
  const ws = w.workers;
  const centre = spawnWorker(w, 0, 10, 10, DIR_N);
  const near = spawnWorker(w, 0, 12, 10, DIR_N);   // feet 2 tiles off, 1 level up: inside r = 3
  const head = spawnWorker(w, 0, 10, 10, DIR_N);
  const far = spawnWorker(w, 0, 14, 10, DIR_N);    // 4 tiles off: outside
  const corner = spawnWorker(w, 0, 13, 13, DIR_N); // 3, 3 off: outside
  blast(w, 10, 10, GROUND, 3);
  assert.equal(ws.state[centre], W_NONE);
  assert.equal(ws.state[near], W_NONE);
  assert.equal(ws.state[head], W_NONE);
  assert.equal(ws.state[far], W_WALK);
  assert.equal(ws.state[corner], W_WALK);
  assert.equal(ws.alive, 2);
  // Only the head inside: a blast centred two levels above the feet, radius 1.
  const v = flatWorld();
  const k = spawnWorker(v, 0, 5, 5, DIR_N);
  blast(v, 5, 5, FEET + 2, 1);
  assert.equal(v.workers.state[k], W_NONE, 'its head was in the bowl');
  const m = spawnWorker(v, 0, 20, 20, DIR_N);
  blast(v, 20, 20, FEET + 3, 1);
  assert.equal(v.workers.state[m], W_WALK, 'the bowl stopped above its head');
});

test('a worker whose cells turn solid is pushed up, or crushed if there is no room', () => {
  const w = flatWorld();
  setHeights(w, 4, 0, 4, 31, GROUND + 2);
  setHeights(w, 6, 0, 6, 31, GROUND + 2);
  const i = spawnWorker(w, 0, 5, 5, DIR_E);
  setCell(w, 5, 5, FEET, DIRT);
  stepWorld(w);
  assert.equal(w.workers.z[i], FEET + 1, 'pushed up onto the new cell');
  assert.equal(w.workers.state[i], W_WALK);
  const v = flatWorld();
  const j = spawnWorker(v, 0, 5, 5, DIR_E);
  for (let z = FEET; z <= FEET + 4; z++) setCell(v, 5, 5, z, DIRT);
  stepWorld(v);
  assert.equal(v.workers.state[j], W_NONE, 'no room within 3 levels: crushed');
});

test('workerPosition glides from the start of a move to its end', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 5, 5, DIR_E);
  const ws = w.workers;
  const out = new Float64Array(3);
  run(w, WALK_TICKS); // arrived at x = 6; the next step (to x = 7) is decided, none of it done
  assert.equal(ws.x[i], 6);
  assert.equal(ws.tx[i], 7);
  assert.equal(ws.moveTicks[i], WALK_TICKS);
  assert.equal(ws.moveDone[i], 0);
  assert.deepEqual([...workerPosition(w, i, 0, out)], [6.5, 5.5, FEET], 'alpha 0: the start');
  run(w, WALK_TICKS / 2);
  assert.deepEqual([...workerPosition(w, i, 0, out)], [7, 5.5, FEET], 'half the ticks: halfway');
  run(w, WALK_TICKS / 2 - 1);
  assert.deepEqual([...workerPosition(w, i, 1, out)], [7.5, 5.5, FEET], 'alpha 1 on the last tick: the end');
  run(w, 1);
  assert.deepEqual([...workerPosition(w, i, 0, out)], [7.5, 5.5, FEET], 'which is where the next starts');

  // A step up and a diagonal step glide in height and both directions.
  const v = flatWorld();
  setHeight(v, 7, 7, GROUND + 1);
  const j = spawnWorker(v, 0, 5, 5, DIR_SE);
  run(v, WALK_TICKS_DIAGONAL); // at (6, 6), now stepping to (7, 7), one up
  assert.equal(v.workers.tz[j], FEET + 1);
  run(v, WALK_TICKS_DIAGONAL / 2);
  assert.deepEqual([...workerPosition(v, j, 0, out)], [7, 7, FEET + 0.5]);

  // A falling worker glides down one level per FALL_TICKS_PER_LEVEL.
  const f = flatWorld();
  const k = spawnWorker(f, 0, 5, 5, DIR_E);
  for (let z = GROUND; z > GROUND - 6; z--) setCell(f, 5, 5, z, AIR);
  stepWorld(f);
  assert.equal(f.workers.state[k], W_FALL);
  assert.deepEqual([...workerPosition(f, k, 0.5, out)], [5.5, 5.5, FEET - 0.5]);
  // A standing worker is where it stands, whatever alpha.
  killWorker(f, k);
  const s = spawnWorker(f, 0, 9, 9, DIR_E);
  assert.deepEqual([...workerPosition(f, s, 0.7, out)], [9.5, 9.5, FEET]);
});

test('cloneWorld copies the workers too, and both copies go on identically', () => {
  const w = flatWorld();
  setHeights(w, 10, 0, 10, 31, GROUND - 2);
  for (let y = 0; y < 32; y++) flood(w, 10, y, 2);
  for (let k = 0; k < 40; k++) spawnWorker(w, k & 1, 3 + (k % 20), k % 32, k & 7);
  run(w, 50);
  const c = cloneWorld(w);
  assert.equal(stateChecksum(c), stateChecksum(w));
  run(w, 300);
  run(c, 300);
  assert.equal(stateChecksum(c), stateChecksum(w));
  killWorker(c, c.workers.count - 1);
  assert.notEqual(stateChecksum(c), stateChecksum(w), 'independent');
});

test('stateChecksum covers the tick, the road flags and every worker field', () => {
  const w = flatWorld();
  spawnWorker(w, 0, 5, 5, DIR_E);
  const base = stateChecksum(w);
  const c1 = cloneWorld(w); c1.tick++;
  const c2 = cloneWorld(w); c2.flags[100] = 1;
  const c3 = cloneWorld(w); c3.workers.dir[0] = DIR_W;
  const c4 = cloneWorld(w); c4.workers.owner[0] = 1;
  const c5 = cloneWorld(w); setCell(c5, 20, 20, FEET, DIRT);
  const sums = new Set([base, ...[c1, c2, c3, c4, c5].map(stateChecksum)]);
  assert.equal(sums.size, 6);
  assert.equal(stateChecksum(cloneWorld(w)), base);
  assert.ok(isSolid(BODY));
  assert.ok(LEVELS > FEET + 4 && getCell(w, 0, 0, FEET) === AIR);
});
