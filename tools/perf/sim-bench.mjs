// Node benchmark of the simulation core: map generation, setCell, blasts and stepping workers.
// Prints plain lines with the best time of a few runs (for workers: the average and the worst
// tick) and the final checksum of each run, so two machines can compare both speed and results
// (the checksums must be equal everywhere).
//
// Usage: node tools/perf/sim-bench.mjs

import { generateMap } from '../../src/sim/mapgen.js';
import { setCell, cloneWorld } from '../../src/sim/world.js';
import { blast } from '../../src/sim/blast.js';
import { spawnWorker, setWorkerDig } from '../../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../../src/sim/step.js';
import { markKnown } from '../../src/sim/known.js';
import { createRng, rngInt } from '../../src/sim/rng.js';
import { LEVELS, AIR, DIRT, ROCK, DIG_DOWN, W_DIG } from '../../src/sim/constants.js';

/** Runs fn `runs` times (after one warm-up) and returns the best time and the last result. */
function best(runs, fn) {
  let result = fn();
  let fastest = Infinity;
  for (let k = 0; k < runs; k++) {
    const t0 = performance.now();
    result = fn();
    fastest = Math.min(fastest, performance.now() - t0);
  }
  return { ms: fastest, result };
}

const line = (label, ms, extra = '') => console.log(`${label.padEnd(34)} ${ms.toFixed(1).padStart(8)} ms${extra}`);

console.log(`Simulation benchmark, Node ${process.version}, best of several runs`);

const gen160 = best(5, () => generateMap({ seed: 1, width: 160, height: 160 }));
line('generate 160 x 160 map', gen160.ms, `   checksum ${gen160.result.checksum}`);
const gen512 = best(3, () => generateMap({ seed: 1, width: 512, height: 512 }));
line('generate 512 x 512 map', gen512.ms, `   checksum ${gen512.result.checksum}`);

const mb = (bytes) => (bytes / 1048576).toFixed(2);
console.log(`cells memory, 160 map               ${mb(gen160.result.cells.byteLength)} MB`);
console.log(`cells memory, 512 map               ${mb(gen512.result.cells.byteLength)} MB`);

// One million setCell calls at seeded places on the 160 map, mixing digging and filling.
// Places are made beforehand so only setCell is timed. Each run starts from a fresh copy.
const CALLS = 1_000_000;
const base = gen160.result;
const xs = new Uint16Array(CALLS), ys = new Uint16Array(CALLS), zs = new Uint8Array(CALLS);
const ms = new Uint8Array(CALLS);
const r = createRng(2024);
const mats = [AIR, AIR, DIRT, ROCK];
for (let k = 0; k < CALLS; k++) {
  xs[k] = rngInt(r, base.width);
  ys[k] = rngInt(r, base.height);
  zs[k] = 1 + rngInt(r, LEVELS - 1);
  ms[k] = mats[rngInt(r, mats.length)];
}
const sets = best(3, () => {
  const w = cloneWorld(base);
  for (let k = 0; k < CALLS; k++) setCell(w, xs[k], ys[k], zs[k], ms[k]);
  return w;
});
line('1,000,000 setCell calls (160 map)', sets.ms, `   checksum ${sets.result.checksum}`);

// 1,000 blasts of radius 4 at seeded places on the surface of the 160 map.
const BLASTS = 1000;
const bx = new Uint16Array(BLASTS), by = new Uint16Array(BLASTS);
for (let k = 0; k < BLASTS; k++) { bx[k] = rngInt(r, base.width); by[k] = rngInt(r, base.height); }
let removed = 0;
const blasts = best(3, () => {
  const w = cloneWorld(base);
  removed = 0;
  for (let k = 0; k < BLASTS; k++) {
    removed += blast(w, bx[k], by[k], w.top[by[k] * w.width + bx[k]], 4);
  }
  return w;
});
line('1,000 blasts of radius 4 (160 map)', blasts.ms, `   checksum ${blasts.result.checksum}, ${removed} cells removed`);

// Workers: stepWorld with a constant number of workers. They start at the castle gates with
// seeded directions; whenever some die, as many new ones come out of a gate, so the number
// stays the same. That respawning belongs to this benchmark, not to the simulation. Only
// stepWorld is timed; the average is over all ticks, the worst is the slowest single tick.
// With `diggerEvery` = n, every n-th worker let out is a digger with a seeded mode, set at spawn
// (with 8: 100 of 800 at the start, and the same share of the replacements).
const TICKS = 2000;
function workerRun(world, count, diggerEvery = 0) {
  const rr = createRng(77);
  const gates = world.castles;
  let next = 0;
  const topUp = () => {
    while (world.workers.alive < count) {
      const c = gates[next % gates.length];
      const i = spawnWorker(world, c.owner, c.gateX, c.gateY, rngInt(rr, 8));
      if (diggerEvery > 0 && next % diggerEvery === 0) setWorkerDig(world, i, DIG_DOWN + rngInt(rr, 3));
      next++;
    }
  };
  topUp();
  let total = 0, worst = 0, digging = 0, marks = 0;
  const knownAt = new Uint32Array(world.workers.capacity);
  for (let t = 0; t < TICKS; t++) {
    const ws = world.workers;
    // Outside the timing: remember where each worker last marked from, to count new marks.
    if (knownAt.length >= ws.count) knownAt.set(ws.knownAt.subarray(0, ws.count));
    const t0 = performance.now();
    stepWorld(world);
    const dt = performance.now() - t0;
    total += dt;
    if (dt > worst) worst = dt;
    const wsAfter = world.workers;
    for (let i = 0; i < wsAfter.count && i < knownAt.length; i++) {
      if (wsAfter.knownAt[i] !== knownAt[i] && wsAfter.state[i] !== 0) marks++;
      if (wsAfter.state[i] === W_DIG) digging++;
    }
    topUp();
  }
  return {
    avg: total / TICKS, worst, spawned: next, sum: stateChecksum(world),
    digging: digging / TICKS, marks: marks / TICKS,
  };
}
const ms3 = (v) => v.toFixed(3).padStart(8);
for (const [map, count, every] of [[gen160.result, 200, 0], [gen160.result, 800, 0],
  [gen512.result, 800, 0], [gen160.result, 800, 8]]) {
  const res = workerRun(cloneWorld(map), count, every);
  const label = `stepWorld, ${count} workers (${map.width} map)` + (every ? ', 1 in 8 digs' : '');
  console.log(`${label.padEnd(34)} ${ms3(res.avg)} ms average, worst ${res.worst.toFixed(3)} ms, ` +
    `${res.spawned} spawned in ${TICKS} ticks, state checksum ${res.sum}`);
  if (every) {
    console.log(`  of which digging (state W_DIG) on average: ${res.digging.toFixed(1)} workers; ` +
      `knowledge marks per tick: ${res.marks.toFixed(1)}`);
  }
}

// The knowledge marking alone: 100,000 calls of markKnown at seeded places on the 160 map, first
// on a fresh copy (every bit new: the most a call can cost) and again on the same places (every
// bit already set: the scan alone). A worker marks only when it has moved to another cell, so
// the cost per tick is about (marks per tick, printed above) times the cost per call.
const MARKS = 100_000;
const kx = new Uint16Array(MARKS), ky = new Uint16Array(MARKS), kz = new Uint8Array(MARKS);
const kp = new Uint8Array(MARKS);
for (let k = 0; k < MARKS; k++) {
  kx[k] = rngInt(r, base.width); ky[k] = rngInt(r, base.height);
  kz[k] = base.top[ky[k] * base.width + kx[k]] + 1; kp[k] = rngInt(r, 2);
}
// Timed by hand rather than with best(), so that copying the world is not counted.
let newMs = Infinity, oldMs = Infinity, markWorld = null;
for (let run = 0; run < 4; run++) {
  markWorld = cloneWorld(base);
  let t0 = performance.now();
  for (let k = 0; k < MARKS; k++) markKnown(markWorld, kp[k], kx[k], ky[k], kz[k]);
  if (run > 0) newMs = Math.min(newMs, performance.now() - t0); // run 0 warms up
  t0 = performance.now();
  for (let k = 0; k < MARKS; k++) markKnown(markWorld, kp[k], kx[k], ky[k], kz[k]);
  if (run > 0) oldMs = Math.min(oldMs, performance.now() - t0);
}
line('100,000 markKnown, new bits', newMs, `   ${(newMs * 1000 / MARKS).toFixed(3)} us a call, knownSum ${markWorld.knownSum}`);
line('100,000 markKnown, already known', oldMs, `   ${(oldMs * 1000 / MARKS).toFixed(3)} us a call`);
