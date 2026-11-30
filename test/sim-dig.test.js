// Digging: ramps down (trench, then tunnel), level galleries, ramps up, time by material,
// bedrock and the map edge, breaking into caverns, and everything that interrupts a digger.
// All on small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, AIR, TOPSOIL, DIRT, ROCK, WATER, BEDROCK, MATERIALS, W_NONE, W_WALK, W_FALL, W_DROWN,
  W_DIG, DIG_NONE, DIG_DOWN, DIG_LEVEL, DIG_UP, DIG_NEVER, DIR_N, DIR_E, DIR_W, WALK_TICKS,
} from '../src/sim/constants.js';
import { createWorld, finishBulk, getCell, setCell, isSolid, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, killWorker, setWorkerDig } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { blast } from '../src/sim/blast.js';

// ---------------------------------------------------------------------------------------------
// Hand-built worlds, as in sim-workers.test.js (kept here: Node runs every .js file under test/
// as a test file, so a shared helper module would count as one).
// ---------------------------------------------------------------------------------------------

const GROUND = 10;       // level of the top solid cell of the flat ground
const FEET = GROUND + 1; // where a worker's feet are on it

/** A size by size world of `material` from level 1 up to `ground`, optionally a topsoil cap. */
function flatWorld(size = 32, ground = GROUND, material = DIRT, topsoil = false) {
  const w = createWorld(size, size);
  for (let t = 0; t < size * size; t++) {
    w.cells.fill(material, t * LEVELS + 1, t * LEVELS + ground + 1);
    if (topsoil) w.cells[t * LEVELS + ground] = TOPSOIL;
  }
  finishBulk(w);
  return w;
}

/** Makes tile (x, y) solid `material` up to level `top` and air above. */
function setHeight(w, x, y, top, material = DIRT) {
  for (let z = 1; z < LEVELS; z++) setCell(w, x, y, z, z <= top ? material : AIR);
}

function setHeights(w, x0, y0, x1, y1, top, material = DIRT) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setHeight(w, x, y, top, material);
}

/** Sets cells z0..z1 of every tile in the rectangle to `material`. */
function box(w, x0, y0, z0, x1, y1, z1, material) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
    setCell(w, x, y, z, material);
  }
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

/** Steps until cond() holds or `limit` ticks pass; returns the ticks stepped. */
function runUntil(w, cond, limit = 2000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}

/** Every cell that changed between two copies of the cells, as [x, y, z, oldMaterial]. */
function changedCells(w, before) {
  const out = [];
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== w.cells[i]) {
      const column = Math.floor(i / LEVELS);
      out.push([column % w.width, Math.floor(column / w.width), i % LEVELS, before[i]]);
    }
  }
  return out;
}

const digTicks = (m) => MATERIALS[m].digTicks;

// ---------------------------------------------------------------------------------------------

test('the material table gives digging times; bedrock cannot be dug', () => {
  assert.equal(digTicks(TOPSOIL), 8);
  assert.equal(digTicks(DIRT), 10);
  assert.equal(digTicks(ROCK), 30);
  assert.equal(digTicks(BEDROCK), DIG_NEVER);
  for (const m of MATERIALS) assert.ok(Number.isInteger(m.digTicks), `${m.name} has digTicks`);
});

test('DIG_DOWN on flat ground: N tiles on, N levels down, two cells per tile, time by the table', () => {
  const N = 6;
  const w = flatWorld(32, GROUND, DIRT, true); // a topsoil cap over dirt
  const before = w.cells.slice();
  const i = spawnWorker(w, 0, 5, 5, DIR_E);
  assert.ok(setWorkerDig(w, i, DIG_DOWN));
  const ws = w.workers;
  let dug = false;
  const ticks = runUntil(w, () => {
    if (ws.state[i] === W_DIG) dug = true;
    return ws.x[i] === 5 + N;
  });
  assert.ok(dug, 'it stood digging');
  assert.equal(ws.z[i], FEET - N, 'one level down per tile');
  assert.equal(ws.state[i], W_DIG, 'and on arrival it starts on the next tile at once');
  // Exactly the cells of the places it stood in: for tile k, feet FEET - k and head FEET - k + 1
  // (on the first tile the head cell was air already).
  const changed = changedCells(w, before);
  const expected = new Set();
  for (let k = 1; k <= N; k++) {
    for (const z of [FEET - k, FEET - k + 1]) if (z <= GROUND) expected.add(`${5 + k},5,${z}`);
  }
  assert.equal(changed.length, expected.size);
  assert.equal(changed.length, 2 * N - 1);
  let work = 0;
  for (const [x, y, z, old] of changed) {
    assert.ok(expected.has(`${x},${y},${z}`), `removed ${x},${y},${z}`);
    assert.equal(getCell(w, x, y, z), AIR, 'dug earth disappears');
    work += digTicks(old);
  }
  // The time: the digging of what was removed plus one plain step per tile.
  assert.equal(ticks, work + N * WALK_TICKS);
  assert.equal(work, digTicks(TOPSOIL) + digTicks(TOPSOIL) + digTicks(DIRT) * (2 * N - 3));
});

test('the trench becomes a tunnel: from the third tile on there is ground above its head', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 5, 5, DIR_E);
  setWorkerDig(w, i, DIG_DOWN);
  const ws = w.workers;
  runUntil(w, () => ws.x[i] === 12);
  for (let k = 1; k <= 7; k++) {
    const x = 5 + k, feet = FEET - k;
    assert.ok(isSolid(getCell(w, x, 5, feet - 1)), `floor under tile ${k}`);
    assert.equal(getCell(w, x, 5, feet), AIR);
    assert.equal(getCell(w, x, 5, feet + 1), AIR);
    const above = isSolid(getCell(w, x, 5, feet + 2));
    assert.equal(above, k >= 3, `tile ${k}: ${above ? 'roofed' : 'open'}`);
    // One tile wide: the tiles beside it are untouched.
    assert.ok(isSolid(getCell(w, x, 4, Math.min(feet, GROUND))));
    assert.ok(isSolid(getCell(w, x, 6, Math.min(feet, GROUND))));
  }
});

test('a plain walker walks down the dug ramp and back up it', () => {
  const N = 6;
  const w = flatWorld();
  const d = spawnWorker(w, 0, 5, 5, DIR_E);
  setWorkerDig(w, d, DIG_DOWN);
  runUntil(w, () => w.workers.x[d] === 5 + N);
  killWorker(w, d); // the ramp ends at x = 5 + N, against undug ground
  const i = spawnWorker(w, 0, 2, 5, DIR_E);
  const ws = w.workers;
  let bottom = false, backUp = false;
  for (let t = 0; t < 400 && !backUp; t++) {
    stepWorld(w);
    assert.equal(ws.state[i], W_WALK, 'it never falls or gets stuck');
    if (ws.x[i] === 5 + N && ws.z[i] === FEET - N) bottom = true;
    if (bottom && ws.x[i] === 4 && ws.z[i] === FEET) backUp = true;
  }
  assert.ok(bottom, 'reached the bottom of the ramp');
  assert.ok(backUp, 'turned at its end and came back up to the surface');
});

test('DIG_LEVEL into a hillside makes a gallery two cells high and one wide', () => {
  const w = flatWorld();
  setHeights(w, 12, 0, 31, 31, GROUND + 6);
  const i = spawnWorker(w, 0, 8, 5, DIR_E);
  setWorkerDig(w, i, DIG_LEVEL);
  const ws = w.workers;
  runUntil(w, () => ws.x[i] === 20);
  assert.equal(ws.z[i], FEET, 'on the level');
  for (let x = 12; x <= 20; x++) {
    assert.ok(isSolid(getCell(w, x, 5, FEET - 1)), 'floor');
    assert.equal(getCell(w, x, 5, FEET), AIR);
    assert.equal(getCell(w, x, 5, FEET + 1), AIR);
    assert.ok(isSolid(getCell(w, x, 5, FEET + 2)), 'roof');
    for (const y of [4, 6]) for (const z of [FEET, FEET + 1]) {
      assert.ok(isSolid(getCell(w, x, y, z)), `wall at ${x},${y},${z}`);
    }
  }
  // On flat open ground before the hill it walked at walking pace without digging.
  assert.equal(getCell(w, 21, 5, FEET), DIRT, 'not beyond where it is');
});

test('DIG_UP from underground cuts a ramp up to the surface and the worker walks out', () => {
  const w = flatWorld();
  // A closed chamber: a shaft down to level 3 at x = 3, roofed over again from level 8 up.
  setHeight(w, 3, 5, 3);
  const i = spawnWorker(w, 0, 3, 5, DIR_E);
  box(w, 3, 5, 8, 3, 5, GROUND, DIRT);
  const ws = w.workers;
  assert.equal(ws.z[i], 4);
  setWorkerDig(w, i, DIG_UP);
  runUntil(w, () => ws.z[i] === FEET && ws.x[i] >= 12);
  assert.equal(ws.state[i], W_WALK);
  for (let k = 1; k <= 6; k++) {
    const x = 3 + k, feet = 4 + k;
    assert.equal(getCell(w, x, 5, feet), AIR, `ramp tile ${k}`);
    assert.equal(getCell(w, x, 5, feet + 1), AIR);
    assert.ok(isSolid(getCell(w, x, 5, feet - 1)), 'with a floor one level up from the last');
  }
  // On the surface nothing is in the way of the place one level up, so it walks on.
  run(w, WALK_TICKS * 3);
  assert.equal(ws.z[i], FEET);
  assert.equal(ws.state[i], W_WALK);
});

test('rock takes longer than dirt, by the table', () => {
  const times = {};
  for (const m of [DIRT, ROCK]) {
    const w = flatWorld();
    setHeights(w, 12, 0, 31, 31, GROUND + 6, m);
    const i = spawnWorker(w, 0, 8, 5, DIR_E);
    setWorkerDig(w, i, DIG_LEVEL);
    times[m] = runUntil(w, () => w.workers.x[i] === 14);
  }
  // Six steps, of which the last three (x = 12, 13, 14) into the hill, two cells each.
  assert.equal(times[ROCK] - times[DIRT], 6 * (digTicks(ROCK) - digTicks(DIRT)));
  assert.equal(times[DIRT], 6 * WALK_TICKS + 6 * digTicks(DIRT));
});

test('a digger turns around at bedrock and at the map edge', () => {
  // A bedrock wall across a gallery's path.
  const w = flatWorld();
  setHeights(w, 12, 0, 31, 31, GROUND + 6);
  box(w, 15, 0, FEET, 15, 31, FEET, BEDROCK);
  const i = spawnWorker(w, 0, 8, 5, DIR_E);
  setWorkerDig(w, i, DIG_LEVEL);
  const ws = w.workers;
  runUntil(w, () => ws.dir[i] === DIR_W);
  assert.equal(ws.x[i], 14, 'turned in front of the bedrock');
  assert.equal(getCell(w, 15, 5, FEET), BEDROCK);
  assert.equal(getCell(w, 15, 5, FEET + 1), DIRT, 'and dug nothing of that place');

  // The bedrock floor at level 0 under a ramp down.
  const v = flatWorld(32, 2);
  const j = spawnWorker(v, 0, 5, 5, DIR_E);
  setWorkerDig(v, j, DIG_DOWN);
  runUntil(v, () => v.workers.dir[j] === DIR_W);
  assert.equal(v.workers.z[j], 1, 'reached the bottom');
  assert.equal(v.workers.x[j], 7);
  for (let x = 0; x < 32; x++) assert.equal(getCell(v, x, 5, 0), BEDROCK);

  // The map edge.
  const u = flatWorld();
  const k = spawnWorker(u, 0, 2, 5, DIR_W);
  setWorkerDig(u, k, DIG_DOWN);
  runUntil(u, () => u.workers.dir[k] === DIR_E);
  assert.equal(u.workers.x[k], 0);
  assert.equal(u.workers.z[k], FEET - 2, 'dug two tiles, then turned at the edge');
});

test('a digger breaking into a cavern walks in and falls, or walks, by the normal rules', () => {
  // Ramp down from the surface; a cavern from level 3 to 6 ahead, under x = 9..14.
  const w = flatWorld();
  box(w, 9, 3, 3, 14, 7, 6, AIR);
  const i = spawnWorker(w, 0, 5, 5, DIR_E);
  setWorkerDig(w, i, DIG_DOWN);
  const ws = w.workers;
  let fell = false;
  runUntil(w, () => {
    if (ws.state[i] === W_FALL) { fell = true; assert.equal(ws.x[i], 9); }
    return fell && ws.state[i] !== W_FALL;
  });
  assert.equal(w.workers.alive, 1, 'survived a fall of four levels');
  assert.equal(ws.x[i], 9);
  assert.equal(ws.z[i], 3, 'on the cavern floor');
  assert.equal(ws.state[i], W_DIG, 'and at once digs on down from there');

  // A level gallery breaking into the side of a cavern with its floor at the same level: it
  // digs through the wall and walks straight in.
  const v = flatWorld();
  setHeights(v, 12, 0, 31, 31, GROUND + 6);
  box(v, 15, 3, FEET, 20, 7, FEET + 2, AIR);
  const j = spawnWorker(v, 0, 8, 5, DIR_E);
  setWorkerDig(v, j, DIG_LEVEL);
  runUntil(v, () => v.workers.x[j] === 18);
  assert.equal(v.workers.z[j], FEET);
  assert.equal(v.workers.state[j], W_WALK);
});

test('a digger with nothing solid in its way moves exactly like a walker', () => {
  // A staircase up and down, a ledge it walks off, and the map edge: nothing ever fills the
  // place one level up, so a DIG_UP worker never digs.
  const make = () => {
    const w = flatWorld();
    const heights = [10, 10, 10, 10, 11, 12, 13, 14, 13, 12, 11, 10, 7, 7, 7, 7];
    for (let x = 0; x < heights.length; x++) setHeights(w, x, 0, x, 31, heights[x]);
    setHeights(w, 16, 0, 31, 31, 7);
    return w;
  };
  const a = make(), b = make();
  const wa = spawnWorker(a, 0, 1, 8, DIR_E);
  const wb = spawnWorker(b, 0, 1, 8, DIR_E);
  setWorkerDig(b, wb, DIG_UP);
  const before = b.cells.slice();
  let fell = false;
  // 450 ticks: out to the east edge and most of the way back (at the drop, coming back, the
  // place one level up is in the cliff and it would dig).
  for (let t = 0; t < 450; t++) {
    stepWorld(a);
    stepWorld(b);
    const A = a.workers, B = b.workers;
    if (A.state[wa] === W_FALL) fell = true;
    assert.deepEqual(
      [B.state[wb], B.dir[wb], B.x[wb], B.y[wb], B.z[wb], B.tx[wb], B.tz[wb], B.moveDone[wb]],
      [A.state[wa], A.dir[wa], A.x[wa], A.y[wa], A.z[wa], A.tx[wa], A.tz[wa], A.moveDone[wa]],
      `tick ${t}`);
  }
  assert.ok(fell, 'the route includes a drop');
  assert.equal(changedCells(b, before).length, 0, 'and nothing was dug');
});

test('a crater under a digger makes it fall and abandons the dig; a blast kills it', () => {
  const w = flatWorld();
  setHeights(w, 12, 0, 31, 31, GROUND + 6);
  const i = spawnWorker(w, 0, 10, 5, DIR_E);
  setWorkerDig(w, i, DIG_LEVEL);
  const ws = w.workers;
  runUntil(w, () => ws.state[i] === W_DIG);
  assert.equal(ws.x[i], 11);
  assert.ok(ws.digTotal[i] > 0 && ws.timer[i] > 0);
  setCell(w, 11, 5, GROUND, AIR);
  setCell(w, 11, 5, GROUND - 1, AIR);
  stepWorld(w);
  assert.equal(ws.state[i], W_FALL);
  assert.equal(ws.digTotal[i], 0, 'the dig is forgotten');
  run(w, 3);
  assert.notEqual(ws.state[i], W_FALL, 'landed');
  assert.equal(ws.z[i], FEET - 2);
  assert.equal(getCell(w, 12, 5, FEET), DIRT, 'the place it was digging is still there');
  assert.equal(getCell(w, 12, 5, FEET + 1), DIRT);
  assert.equal(ws.dig[i], DIG_LEVEL, 'it keeps its mode');

  const v = flatWorld();
  setHeights(v, 12, 0, 31, 31, GROUND + 6);
  const j = spawnWorker(v, 0, 10, 5, DIR_E);
  setWorkerDig(v, j, DIG_LEVEL);
  runUntil(v, () => v.workers.state[j] === W_DIG);
  blast(v, 11, 5, FEET, 2);
  assert.equal(v.workers.state[j], W_NONE, 'killed by the blast');
  assert.equal(v.workers.alive, 0);
});

test('turning a digger around, changing its mode, deep water: each ends the dig', () => {
  const make = () => {
    const w = flatWorld();
    setHeights(w, 12, 0, 31, 31, GROUND + 6);
    const i = spawnWorker(w, 0, 10, 5, DIR_E);
    setWorkerDig(w, i, DIG_LEVEL);
    runUntil(w, () => w.workers.state[i] === W_DIG);
    return { w, i, ws: w.workers };
  };
  {
    const { w, i, ws } = make();
    ws.dir[i] = DIR_W;
    stepWorld(w);
    assert.notEqual(ws.state[i], W_DIG);
    assert.equal(ws.tx[i], 10, 'it walks back the other way at once');
    assert.equal(getCell(w, 12, 5, FEET), DIRT);
  }
  {
    const { w, i, ws } = make();
    assert.ok(setWorkerDig(w, i, DIG_NONE));
    assert.equal(ws.state[i], W_WALK);
    assert.equal(ws.timer[i], 0);
    run(w, 5);
    assert.equal(ws.dir[i], DIR_W, 'a plain walker turns at the hillside');
    assert.ok(!setWorkerDig(w, i, 7), 'unknown mode refused');
    assert.ok(!setWorkerDig(w, 99, DIG_UP), 'free slot refused');
  }
  {
    const { w, i, ws } = make();
    setCell(w, 11, 5, FEET, WATER);
    setCell(w, 11, 5, FEET + 1, WATER);
    stepWorld(w);
    assert.equal(ws.state[i], W_DROWN, 'a digger in deep water drowns like anyone else');
    assert.equal(ws.digTotal[i], 0);
  }
});

test('a worker standing on ground that a digger removes falls at once, whatever its slot', () => {
  // A DIG_DOWN digger removes the floor cell of the next tile, where another worker paces north
  // and south between two walls without leaving its tile. Whether it was stepped before or after
  // the digger in that tick, it must not be left walking on air at the end of the tick.
  for (const diggerFirst of [true, false]) {
    const w = flatWorld();
    setHeight(w, 6, 4, GROUND + 2);
    setHeight(w, 6, 6, GROUND + 2);
    let d, s;
    if (diggerFirst) { d = spawnWorker(w, 0, 5, 5, DIR_E); s = spawnWorker(w, 1, 6, 5, DIR_N); }
    else { s = spawnWorker(w, 1, 6, 5, DIR_N); d = spawnWorker(w, 0, 5, 5, DIR_E); }
    setWorkerDig(w, d, DIG_DOWN);
    const ws = w.workers;
    runUntil(w, () => getCell(w, 6, 5, GROUND) === AIR, 100);
    assert.equal(ws.x[s], 6);
    assert.equal(ws.state[s], W_FALL, `the bystander falls in that very tick (digger first: ${diggerFirst})`);
    run(w, 2);
    assert.equal(ws.z[s], FEET - 1, 'and lands in the dug place');
  }
});

test('digging is deterministic and part of the state checksum', () => {
  const make = (mode) => {
    const w = flatWorld();
    setHeights(w, 14, 0, 31, 31, GROUND + 6);
    for (let k = 0; k < 12; k++) {
      const i = spawnWorker(w, k & 1, 4 + k, 3 + 2 * k, k & 1 ? DIR_E : DIR_W);
      setWorkerDig(w, i, k === 0 ? mode : 1 + (k % 3));
    }
    run(w, 600);
    return w;
  };
  const a = make(DIG_DOWN), b = make(DIG_DOWN), c = make(DIG_LEVEL);
  assert.equal(stateChecksum(a), stateChecksum(b));
  assert.notEqual(stateChecksum(a), stateChecksum(c));
  const k = cloneWorld(a);
  run(a, 300); run(k, 300);
  assert.equal(stateChecksum(k), stateChecksum(a), 'a copy goes on identically');
  let alive = 0;
  while (k.workers.state[alive] === W_NONE) alive++;
  k.workers.digZ[alive] ^= 1;
  assert.notEqual(stateChecksum(k), stateChecksum(a), 'dig fields are covered');
});
