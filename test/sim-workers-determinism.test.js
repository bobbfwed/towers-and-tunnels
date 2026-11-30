// Determinism of the whole simulation with workers: the same start, the same ticks and the same
// blasts give the same state checksum; one blast more gives a different one. And after a long
// run no worker is left inside solid cells or walking on air.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, W_NONE, W_WALK } from '../src/sim/constants.js';
import { isSolid } from '../src/sim/world.js';
import { generateMap } from '../src/sim/mapgen.js';
import { blast } from '../src/sim/blast.js';
import { spawnWorker } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { createRng, rngInt } from '../src/sim/rng.js';

const TICKS = 2000;
const CHECKS = [500, 1000, 2000];

/** The generated 160 map, 400 seeded workers, a seeded blast every 50 ticks. */
function runScenario(extraBlastAt = -1) {
  const w = generateMap({ seed: 7, width: 160, height: 160 });
  const r = createRng(4242);
  for (let k = 0; k < 400; k++) {
    spawnWorker(w, rngInt(r, 2), rngInt(r, w.width), rngInt(r, w.height), rngInt(r, 8));
  }
  const sums = [];
  for (let t = 1; t <= TICKS; t++) {
    if (t % 50 === 0 || t === extraBlastAt) {
      const x = rngInt(r, w.width), y = rngInt(r, w.height);
      blast(w, x, y, w.top[y * w.width + x], 2 + rngInt(r, 4));
    }
    stepWorld(w);
    if (CHECKS.includes(w.tick)) sums.push(stateChecksum(w));
  }
  return { w, sums };
}

test('the same run twice from scratch gives the same state checksum at 500, 1,000 and 2,000 ticks', () => {
  const a = runScenario();
  const b = runScenario();
  assert.equal(a.sums.length, 3);
  assert.deepEqual(a.sums, b.sums);
  assert.ok(a.w.workers.alive > 100, `many workers still alive (${a.w.workers.alive})`);
  assert.ok(a.w.workers.alive < 400, 'and some died');
  // A run with one blast more differs from then on.
  const c = runScenario(777);
  assert.equal(c.sums[0], a.sums[0], 'equal before the extra blast');
  assert.notEqual(c.sums[1], a.sums[1]);
  assert.notEqual(c.sums[2], a.sums[2]);

  // After the run: no live worker inside solid cells, and none walking on air.
  const w = a.w, ws = w.workers;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    const b0 = (ws.y[i] * w.width + ws.x[i]) * LEVELS;
    const z = ws.z[i];
    assert.ok(!isSolid(w.cells[b0 + z]), `worker ${i} has its feet in a solid cell`);
    if (z + 1 < LEVELS) assert.ok(!isSolid(w.cells[b0 + z + 1]), `worker ${i} has its head in a solid cell`);
    if (ws.state[i] === W_WALK) assert.ok(isSolid(w.cells[b0 + z - 1]), `walking worker ${i} hangs in the air`);
  }
});
