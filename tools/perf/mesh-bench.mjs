// Node benchmark of the ground mesher: builds every chunk of the 160 map and of the 512 map and
// prints total and per-chunk time (average and worst), triangles and bytes; then the time to
// rebuild the chunks touched by 200 blasts. Times are the best of a few passes, after a warm-up.
//
// Usage: node tools/perf/mesh-bench.mjs

import { generateMap } from '../../src/sim/mapgen.js';
import { cloneWorld } from '../../src/sim/world.js';
import { blast } from '../../src/sim/blast.js';
import { createRng, rngInt } from '../../src/sim/rng.js';
import { buildChunkMesh, createMeshOutput, QUAD_BYTES } from '../../src/render/mesher.js';

const out = createMeshOutput();

function buildAll(world) {
  const n = world.chunksX * world.chunksY;
  const times = new Float64Array(n);
  let quads = 0, water = 0;
  for (let i = 0; i < n; i++) {
    const cx = i % world.chunksX, cy = (i - cx) / world.chunksX;
    const t0 = performance.now();
    buildChunkMesh(world, cx, cy, out);
    times[i] = performance.now() - t0;
    quads += out.groundQuads;
    water += out.waterQuads;
  }
  return { n, times, quads, water };
}

const ms = (v) => `${v.toFixed(2)} ms`;
console.log(`Mesh benchmark, Node ${process.version}`);

for (const size of [160, 256, 512]) { // (256: the match map since 0.1.01)
  const world = generateMap({ seed: 1, width: size, height: size });
  buildAll(world); // warm-up: lets the engine compile the mesher
  let best = null;
  for (let pass = 0; pass < 3; pass++) {
    const r = buildAll(world);
    const total = r.times.reduce((a, b) => a + b, 0);
    if (!best || total < best.total) best = { ...r, total };
  }
  const worst = Math.max(...best.times);
  const tris = (best.quads + best.water) * 2;
  const bytes = (best.quads + best.water) * QUAD_BYTES;
  console.log(`\n${size} x ${size} map, ${best.n} chunks`);
  console.log(`  build all       ${ms(best.total)}`);
  console.log(`  per chunk       average ${ms(best.total / best.n)}, worst ${ms(worst)}`);
  console.log(`  triangles       ${tris.toLocaleString('en')} (ground ${(best.quads * 2).toLocaleString('en')}, water ${(best.water * 2).toLocaleString('en')}); ${Math.round(tris / best.n)} per chunk`);
  console.log(`  vertex bytes    ${(bytes / 1048576).toFixed(2)} MB (${Math.round(bytes / best.n / 1024)} KB per chunk)`);
}

// 200 blasts of radius 4 at seeded places on the 160 map. After each, rebuild the chunks whose
// version changed, as the renderer would.
const base = generateMap({ seed: 1, width: 160, height: 160 });
const world = cloneWorld(base);
const r = createRng(99);
const seen = world.chunkVersion.slice();
let rebuilds = 0, total = 0, worst = 0, worstBlast = 0;
for (let k = 0; k < 200; k++) {
  const x = 4 + rngInt(r, 152), y = 4 + rngInt(r, 152);
  blast(world, x, y, world.top[y * 160 + x], 4);
  let blastMs = 0;
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] === world.chunkVersion[i]) continue;
    seen[i] = world.chunkVersion[i];
    const cx = i % world.chunksX, cy = (i - cx) / world.chunksX;
    const t0 = performance.now();
    buildChunkMesh(world, cx, cy, out);
    const t = performance.now() - t0;
    rebuilds++; total += t; blastMs += t;
    if (t > worst) worst = t;
  }
  if (blastMs > worstBlast) worstBlast = blastMs;
}
console.log('\n200 blasts of radius 4 on the 160 map, rebuilding the chunks each one touched');
console.log(`  chunks rebuilt  ${rebuilds} (${(rebuilds / 200).toFixed(1)} per blast)`);
console.log(`  time            total ${ms(total)}, per blast ${ms(total / 200)} (worst ${ms(worstBlast)}), per chunk ${ms(total / rebuilds)} (worst ${ms(worst)})`);
