// Determinism with digging and knowledge on the generated map: the same start, ticks, blasts and
// digging modes give the same state checksum; one digger with another mode gives a different
// one. After the run no worker is inside solid cells or walking on air, and the running
// knowledge checksum matches a full recount.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, W_NONE, W_WALK, W_DIG, DIG_DOWN, DIG_UP } from '../src/sim/constants.js';
import { isSolid, fullChecksum, cloneWorld } from '../src/sim/world.js';
import { generateMap } from '../src/sim/mapgen.js';
import { blast } from '../src/sim/blast.js';
import { spawnWorker, setWorkerDig } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { fullKnownChecksum, markKnown } from '../src/sim/known.js';
import { createRng, rngInt } from '../src/sim/rng.js';

const TICKS = 2000;
const CHECKS = [500, 1000, 2000];

/**
 * The generated 160 map, 300 seeded workers of which the first 80 dig (seeded mode), a seeded
 * blast every 50 ticks. `otherMode` gives digger 0 the next mode round instead.
 */
function runScenario(otherMode = false) {
  const w = generateMap({ seed: 11, width: 160, height: 160 });
  const r = createRng(9090);
  for (let k = 0; k < 300; k++) {
    const i = spawnWorker(w, rngInt(r, 2), rngInt(r, w.width), rngInt(r, w.height), rngInt(r, 8));
    if (k < 80) {
      let mode = DIG_DOWN + rngInt(r, 3);
      if (k === 0 && otherMode) mode = mode === DIG_UP ? DIG_DOWN : mode + 1;
      setWorkerDig(w, i, mode);
    }
  }
  const sums = [];
  let digging = 0;
  for (let t = 1; t <= TICKS; t++) {
    if (t % 50 === 0) {
      const x = rngInt(r, w.width), y = rngInt(r, w.height);
      blast(w, x, y, w.top[y * w.width + x], 2 + rngInt(r, 4));
    }
    stepWorld(w);
    if (t % 100 === 0) {
      for (let i = 0; i < w.workers.count; i++) if (w.workers.state[i] === W_DIG) digging++;
    }
    if (CHECKS.includes(w.tick)) sums.push(stateChecksum(w));
  }
  return { w, sums, digging };
}

test('a run with diggers is repeatable; one digger with another mode changes the result', () => {
  const a = runScenario();
  const b = runScenario();
  assert.equal(a.sums.length, 3);
  assert.deepEqual(a.sums, b.sums);
  assert.ok(a.digging > 100, `workers were digging (${a.digging} samples)`);
  const c = runScenario(true);
  assert.notEqual(c.sums[0], a.sums[0]);
  assert.notEqual(c.sums[2], a.sums[2]);

  const w = a.w, ws = w.workers;
  assert.equal(w.knownSum, fullKnownChecksum(w), 'running knowledge checksum is right');
  // Marking skips what the previous mark covered; a full mark around every live worker must
  // find nothing left to add (on a copy, so the checks below see the run's own state).
  const copy = cloneWorld(w);
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    assert.equal(markKnown(copy, ws.owner[i], ws.x[i], ws.y[i], ws.z[i]), 0, `worker ${i}'s block is all known`);
  }
  assert.equal(w.checksum, fullChecksum(w), 'running cell checksum is right');
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    const b0 = (ws.y[i] * w.width + ws.x[i]) * LEVELS;
    const z = ws.z[i];
    assert.ok(!isSolid(w.cells[b0 + z]), `worker ${i} has its feet in a solid cell`);
    if (z + 1 < LEVELS) assert.ok(!isSolid(w.cells[b0 + z + 1]), `worker ${i} has its head in a solid cell`);
    if (ws.state[i] === W_WALK || ws.state[i] === W_DIG) {
      assert.ok(isSolid(w.cells[b0 + z - 1]), `standing worker ${i} hangs in the air`);
    }
  }
});
