// The path preview (src/ui/preview.js): one whole round (jobs and rounds, PLAN section 2), out,
// work and home, by the real rules on a copy of the world; the real world is left exactly as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, OBJ_PINE, DIR_E, DIR_W, RES_WOOD, GATHER_TICKS, LOAD_MAX, WALK_TICKS,
  LIMIT_TILES, LIMIT_TICKS, WATER,
} from '../src/sim/constants.js';
import { D_MOVE, D_COLLECT, D_HOME, D_DROP, D_REPEAT, D_TAKE } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, addObject, addStore } from '../src/sim/world.js';
import { spawnWorker, workerHandle } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import {
  runPreview, createPreviewRun, workerStart, gateStart, sameStart, PV_GATHER, PV_WALK, PREVIEW_TICKS, END_WORDS,
} from '../src/ui/preview.js';

const GROUND = 10;

function flatWorld(width = 96, height = 32) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  w.castles.push({ x: 3, y: 12, gateX: 6, gateY: 12, owner: 0 });
  addStore(w, 0, 6, 12);
  return w;
}

/** A pit of ground level `floor` over the tiles x0..x1, across the whole map. */
function pit(w, x0, x1, floor) {
  for (let y = 0; y < w.height; y++) for (let x = x0; x <= x1; x++) for (let z = floor + 1; z <= GROUND; z++) setCell(w, x, y, z, AIR);
}

const move = (dir, follow = 0) => [D_MOVE, dir, follow, 0, 0, 0];
const start = (x, y, dir) => ({ owner: 0, x, y, z: GROUND + 1, dir, loadRes: 0, loadAmount: 0 });

test('preview: "Move east" from the door walks a straight line of the right length and ends still walking (a last Move with no limit never ends the round)', () => {
  const w = flatWorld();
  const ticks = 30 * 20;
  const r = runPreview(w, gateStart(w, 0), { main: [move(DIR_E)] }, ticks);
  assert.equal(r.end, 'walking');
  // 30 seconds at one tile per WALK_TICKS: about 60 tiles east, never off the row.
  const tiles = ticks / WALK_TICKS;
  assert.ok(Math.abs(r.n - 1 - tiles) <= 1, `${r.n - 1} tiles walked`);
  for (let k = 0; k < r.n; k++) {
    assert.equal(r.y[k], 12);
    assert.equal(r.x[k], 6 + k, 'one tile east each time, from the home tile');
    assert.equal(r.kind[k], PV_WALK);
    assert.equal(r.back[k], 0, 'all of it on the way out');
  }
  assert.equal(r.endDir, DIR_E);
  assert.ok(PREVIEW_TICKS >= 90 * 20, 'up to 90 seconds of the worker time');
});

test('preview: walking into a deep pit ends "fell"; a shallow one with a wall ends "stuck"', () => {
  const w = flatWorld();
  pit(w, 20, 30, GROUND - 7);            // 7 levels down: more than a safe fall
  const r = runPreview(w, start(10, 12, DIR_E), { main: [move(DIR_E)] });
  assert.equal(r.end, 'fell');
  assert.ok(r.x[r.n - 1] >= 20 && r.x[r.n - 1] <= 21, 'it ends where it went over the edge');

  const w2 = flatWorld();
  pit(w2, 20, 30, GROUND - 3);           // 3 down: survived, but the far wall is a cliff
  const r2 = runPreview(w2, start(10, 12, DIR_E), { main: [move(DIR_E)] });
  assert.equal(r2.end, 'stuck');
  for (let k = 0; k < r2.n; k++) assert.ok(r2.x[k] <= 30, 'never climbs out of the pit');
});

test('preview: drowning in deep water ends "drowned"', () => {
  const w = flatWorld();
  pit(w, 20, 30, GROUND - 4);
  for (let y = 0; y < w.height; y++) for (let x = 20; x <= 30; x++) for (let z = GROUND - 3; z <= GROUND - 1; z++) setCell(w, x, y, z, WATER);
  const r = runPreview(w, start(10, 12, DIR_E), { main: [move(DIR_E)] });
  assert.equal(r.end, 'drowned');
});

test('preview: a round, out, work and home: "Move east 2 s, Collect wood" beside a tree ends "home, unloads"', () => {
  const w = flatWorld();
  addObject(w, OBJ_PINE, 15, 12, 30);
  const before = stateChecksum(w);
  const r = runPreview(w, gateStart(w, 0), { main: [[D_MOVE, DIR_E, 0, 0, LIMIT_TICKS, 40], [D_COLLECT, RES_WOOD, 0, 0, 0, 0]] });
  const kinds = Array.from(r.kind.subarray(0, r.n));
  const k = kinds.indexOf(PV_GATHER);
  assert.ok(k >= 0, 'a gathering stretch');
  assert.equal(r.x[k], 14, 'beside the tree');
  assert.ok(r.stood[k] >= GATHER_TICKS * LOAD_MAX, `stood ${r.stood[k]} ticks`);
  // Out to the tree, then home over the same tiles, marked as the way home.
  assert.ok(r.outTiles >= 8 && r.homeTiles >= 6, `${r.outTiles} tiles out, ${r.homeTiles} home`);
  for (let j = 1; j < r.n; j++) if (j > k) assert.equal(r.back[j], 1, 'after the work, the way home');
  assert.ok(Math.abs(r.x[r.n - 1] - 6) <= 2, 'it ends at home');
  assert.equal(r.end, 'home');
  assert.equal(END_WORDS.home, 'home, unloads');
  assert.equal(r.carried, LOAD_MAX, 'a full load to unload');
  assert.equal(r.carriedRes, RES_WOOD);
  assert.equal(stateChecksum(w), before, 'the real world is unchanged');
});

test('preview: a step that fails ends "gives up", naming the step', () => {
  const w = flatWorld();
  // Take wood at the castle with an empty stock: it cannot be done.
  const r = runPreview(w, gateStart(w, 0), { main: [[D_TAKE, RES_WOOD, 0, 0, 0, 0], move(DIR_E)] });
  assert.equal(r.end, 'gaveup');
  assert.equal(r.gaveStep, 0);
});

test('preview: the real world is unchanged (same checksum), also with workers and a loop', () => {
  const w = flatWorld();
  addObject(w, OBJ_PINE, 30, 12, 30);
  const a = spawnWorker(w, 0, 8, 12, DIR_E), b = spawnWorker(w, 0, 9, 13, DIR_E);
  // (Since 0.1.01 Collect no longer walks on looking: the Move must end within 6 tiles of the tree.)
  const main = [[D_MOVE, DIR_E, 1, 0, LIMIT_TILES, 18], [D_COLLECT, RES_WOOD, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]];
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'Wood', colour: 0, main } }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, workers: [workerHandle(w, a), workerHandle(w, b)], id: w.lastScrollId }));
  w.recording = true;
  for (let k = 0; k < 50; k++) stepWorld(w);
  const before = stateChecksum(w), log = w.commandLog.length, scrolls = w.scrolls.length, alive = w.workers.alive;
  const r1 = runPreview(w, workerStart(w, a), { main });
  const r2 = runPreview(w, gateStart(w, 0), { main: [move(DIR_E), [D_MOVE, DIR_W, 0, 0, LIMIT_TILES, 3]] });
  assert.ok(r1.n > 10 && r2.n > 2);
  assert.equal(stateChecksum(w), before);
  assert.equal(w.commandLog.length, log, 'nothing recorded');
  assert.equal(w.scrolls.length, scrolls);
  assert.equal(w.workers.alive, alive);
  assert.equal(w.scrolls[w.workers.scroll[a]].followers, 2);
});

test('preview: a run can be spread over several calls and gives the same result', () => {
  const w = flatWorld();
  const def = { main: [move(DIR_E)] };
  const whole = runPreview(w, start(10, 12, DIR_E), def);
  const run = createPreviewRun(w, start(10, 12, DIR_E), def);
  let calls = 0;
  while (!run.advance(70)) calls++;
  assert.ok(calls >= 8);
  assert.equal(run.result.n, whole.n);
  assert.deepEqual(Array.from(run.result.x.subarray(0, run.result.n)), Array.from(whole.x.subarray(0, whole.n)));
  assert.equal(createPreviewRun(w, start(10, 12, DIR_E), { main: [[D_REPEAT, 0, 0, 0, 0, 0]] }), null, 'an invalid list gives no run');
  assert.ok(sameStart(start(1, 2, 3), start(1, 2, 3)));
  assert.ok(!sameStart(start(1, 2, 3), start(1, 2, 4)));
});
