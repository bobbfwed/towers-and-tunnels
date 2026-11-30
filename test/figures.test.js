// The drawing side of workers: where a drawn worker's feet go (on the drawn slope at the
// surface, on the cell floor underground), the figure model's limits, the page's crowd feed and
// its fixed-step clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, CHUNK, AIR, DIRT, ROCK, W_NONE, TICKS_PER_SECOND } from '../src/sim/constants.js';
import { createWorld, finishBulk, setCell } from '../src/sim/world.js';
import { generateMap } from '../src/sim/mapgen.js';
import { killWorker } from '../src/sim/workers.js';
import { buildChunkMesh, createMeshOutput, QUAD_BYTES, VERTEX_BYTES, surfaceCorners, surfaceHeight } from '../src/render/mesher.js';
import { standHeight, floorBelow } from '../src/render/standing.js';
import { FIGURE } from '../src/render/models.js';
import { buildFigureMesh, FIGURE_PARTS } from '../src/render/figure-mesh.js';
import { createCrowd } from '../src/crowd.js';
import { createTicker } from '../src/ticker.js';

/** A world whose column (x, y) is solid from level 1 up to heightAt(x, y). */
function worldFrom(size, heightAt) {
  const w = createWorld(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = heightAt(x, y), base = (y * size + x) * LEVELS;
      for (let z = 1; z <= t; z++) w.cells[base + z] = z === t ? 1 : z > t - 4 ? DIRT : ROCK;
    }
  }
  finishBulk(w);
  return w;
}

const out = new Float64Array(3);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} is not ${b}`);

test('flat ground: a worker on the surface stands at the level above the top', () => {
  const w = worldFrom(32, () => 20);
  for (const [x, y] of [[5.5, 5.5], [10.1, 3.9], [7, 7], [12.99, 4.01]]) {
    near(standHeight(w, x, y, 21, out), 21, `at ${x}, ${y}`);
    near(out[1], 0, 'no slope east');
    near(out[2], 0, 'no slope south');
  }
  // In the middle of a step the simulation's height is a fraction; on flat ground it is 21 too.
  near(standHeight(w, 5.5, 5.5, 21.4, out), 21, 'mid-step');
});

test('a ramp of one level per tile: the feet follow the slope, not the cell steps', () => {
  // Tops rise by one level per tile to the east: a 45-degree ramp.
  const w = worldFrom(32, (x) => 10 + x);
  // Tile 8 has top 18; its middle is at level 19, its west edge 18.5, its east edge 19.5.
  near(standHeight(w, 8.5, 6.5, 19, out), 19, 'middle of the tile');
  near(standHeight(w, 8.0, 6.5, 19, out), 18.5, 'west edge');
  near(standHeight(w, 8.999, 6.5, 19, out), 19.499, 'east edge');
  near(out[1], 1, 'one level per tile to the east');
  near(out[2], 0, 'flat to the south');
  // A worker halfway between tiles 8 and 9 (simulation height 19.5) stands where the ramp is.
  near(standHeight(w, 9.0, 6.5, 19.5, out), 19.5, 'between two tiles');
});

test('the height under any point matches the drawn mesh, triangle split included', () => {
  // A generated map has every kind of corner: slopes, single raised corners, saddles, cliffs.
  const w = generateMap({ seed: 3, width: 96, height: 96 });
  const mesh = buildChunkMesh(w, 2, 2, createMeshOutput());
  const ox = 2 * CHUNK, oy = 2 * CHUNK;
  const corners = [0, 0, 0, 0];
  let checked = 0;
  for (let q = 0; q < mesh.groundQuads; q++) {
    const p = [];
    for (let v = 0; v < 4; v++) {
      const i = q * QUAD_BYTES + v * VERTEX_BYTES;
      p.push([ox + mesh.ground[i] / 2, oy + mesh.ground[i + 1] / 2, mesh.ground[i + 2] / 2]);
    }
    // Only the sloped tops: quads that span a whole tile across.
    const xs = p.map((a) => a[0]), ys = p.map((a) => a[1]);
    if (Math.max(...xs) - Math.min(...xs) !== 1 || Math.max(...ys) - Math.min(...ys) !== 1) continue;
    const tx = Math.min(...xs), ty = Math.min(...ys);
    surfaceCorners(w, tx, ty, corners);
    const top = w.top[ty * w.width + tx];
    // The two triangles a b c and a c d; test a few points inside each against the plane.
    for (const tri of [[p[0], p[1], p[2]], [p[0], p[2], p[3]]]) {
      for (const [l1, l2] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.1, 0.1]]) {
        const [a, b, c] = tri;
        const x = a[0] + (b[0] - a[0]) * l1 + (c[0] - a[0]) * l2;
        const y = a[1] + (b[1] - a[1]) * l1 + (c[1] - a[1]) * l2;
        const z = a[2] + (b[2] - a[2]) * l1 + (c[2] - a[2]) * l2;
        near(surfaceHeight(w, x, y, out), z, `tile ${tx}, ${ty} at ${x.toFixed(2)}, ${y.toFixed(2)}`);
        near(standHeight(w, x, y, top + 1, out), z, 'standHeight on the surface');
        checked++;
      }
    }
  }
  assert.ok(checked > 1000, `checked ${checked} points`);
});

test('in a tunnel the feet are on the cell floor, and the surface above does not matter', () => {
  const w = worldFrom(32, (x) => 20 + (x % 3)); // a bumpy surface overhead
  for (let x = 4; x < 12; x++) { setCell(w, x, 6, 12, AIR); setCell(w, x, 6, 13, AIR); }
  for (const x of [4.5, 6.2, 8.0, 11.9]) {
    near(standHeight(w, x, 6.5, 12, out), 12, `tunnel at x ${x}`);
    near(out[1], 0, 'no slope in a tunnel');
  }
  near(standHeight(w, 6.5, 6.5, 12.6, out), 12.6, 'in the middle of a move, the simulation height');
  // The floor under a worker falling down a shaft is the shaft's floor, not the surface.
  near(floorBelow(w, 6.5, 6.5, 13, out), 12, 'floor of the tunnel below');
  near(floorBelow(w, 6.5, 2.5, 30, out), surfaceHeight(w, 6.5, 2.5, new Float64Array(3)), 'surface below a point in the air');
});

test('the figure: at most 12 boxes, each with a part, about 1.7 tall and 0.6 wide', () => {
  assert.ok(FIGURE.boxes.length <= 12, `${FIGURE.boxes.length} boxes`);
  for (const b of FIGURE.boxes) assert.ok(FIGURE_PARTS.includes(b.part), `part ${b.part}`);
  for (const p of FIGURE_PARTS) assert.ok(FIGURE.boxes.some((b) => b.part === p), `no box for ${p}`);
  const mesh = buildFigureMesh(FIGURE);
  const height = mesh.max[2] - mesh.min[2];
  assert.ok(mesh.min[2] === 0, 'the soles are at 0');
  assert.ok(height >= 1.6 && height <= 1.8, `height ${height}`);
  assert.ok(height < 2, 'fits in two cells of headroom');
  const width = mesh.max[0] - mesh.min[0];
  assert.ok(width >= 0.5 && width <= 0.8, `width with the arms ${width}`);
  // The body (tunic) itself is about 0.6 across.
  const tunic = FIGURE.boxes.find((b) => b.colour === 'team');
  const body = (tunic.max[0] - tunic.min[0]) * FIGURE.scale;
  assert.ok(body >= 0.5 && body <= 0.7, `body width ${body}`);
  assert.ok(mesh.triangles <= 150, `${mesh.triangles} triangles`);
  // Every index points at a vertex.
  for (const i of mesh.indices) assert.ok(i < mesh.vertexCount);
});

test('the crowd feed keeps the number of workers, half from each gate', () => {
  const w = generateMap({ seed: 1, width: 128, height: 128 });
  const spawned = [];
  const crowd = createCrowd(w, { total: 40, seed: 5, onSpawn: (i) => spawned.push(i) });
  const ticker = createTicker(w, crowd.afterTick);
  ticker.runTicks(TICKS_PER_SECOND * 8);
  const ws = w.workers;
  const byOwner = [0, 0];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE) byOwner[ws.owner[i]]++;
  assert.equal(ws.alive, 40);
  assert.deepEqual(byOwner, [20, 20]);
  assert.ok(spawned.length >= 40);
  // Kill ten: within a few seconds they are replaced.
  let killed = 0;
  for (let i = 0; i < ws.count && killed < 10; i++) if (ws.state[i] !== W_NONE && killWorker(w, i)) killed++;
  assert.equal(w.workers.alive, 30);
  ticker.runTicks(TICKS_PER_SECOND * 3);
  assert.equal(w.workers.alive, 40);
  // Off: nobody comes out.
  const w2 = generateMap({ seed: 1, width: 128, height: 128 });
  const off = createCrowd(w2, { total: 0 });
  createTicker(w2, off.afterTick).runTicks(100);
  assert.equal(w2.workers.alive, 0);
});

test('the clock steps once per 50 ms of real time and drops a long backlog', () => {
  const w = createWorld(32, 32);
  finishBulk(w);
  const ticker = createTicker(w);
  let alpha = ticker.frame(16);
  assert.equal(w.tick, 0);
  near(alpha, 16 / 50, 'alpha after 16 ms');
  alpha = ticker.frame(40);              // 56 ms in all: one tick, 6 ms over
  assert.equal(w.tick, 1);
  near(alpha, 6 / 50, 'alpha after the tick');
  ticker.frame(10_000);                  // a long pause: a few ticks, not two hundred
  assert.ok(w.tick <= 5, `tick ${w.tick}`);
  alpha = ticker.frame(0);
  assert.ok(alpha >= 0 && alpha < 1);
  ticker.paused = true;
  ticker.frame(500);
  const t = w.tick;
  ticker.paused = false;
  assert.equal(t, w.tick);
  assert.ok(ticker.stats.totalTicks === w.tick);
});
