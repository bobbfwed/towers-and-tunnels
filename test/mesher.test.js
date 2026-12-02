// The ground mesher: flat ground is two triangles per tile, a one-level step is a slope, a
// two-level step is a wall, holes get their inner faces, faces point outward, and the surface
// has no holes (checked by shooting rays through it and counting crossings).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, CHUNK, AIR, DIRT, ROCK, WATER } from '../src/sim/constants.js';
import { createWorld, finishBulk, setCell, isSolid, cloneWorld } from '../src/sim/world.js';
import { generateMap } from '../src/sim/mapgen.js';
import { blast } from '../src/sim/blast.js';
import { buildChunkMesh, createMeshOutput, QUAD_BYTES, VERTEX_BYTES, surfaceCorners } from '../src/render/mesher.js';
import { groundTop } from '../src/render/ground.js';
import { addPiece, isPieceMaterial, NO_CASTLE } from '../src/sim/pieces.js';
import { PIECE_WALL, PIECE_TOWER, PIECE_DOOR, PIECE_PALISADE } from '../src/sim/constants.js';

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

/** All quads of one chunk as arrays of 4 world-space points [x, y, z]. */
function chunkQuads(world, cx, cy, kind = 'ground') {
  const out = buildChunkMesh(world, cx, cy, createMeshOutput());
  const buf = kind === 'ground' ? out.ground : out.water;
  const n = kind === 'ground' ? out.groundQuads : out.waterQuads;
  const quads = [];
  for (let q = 0; q < n; q++) {
    const pts = [];
    for (let v = 0; v < 4; v++) {
      const i = q * QUAD_BYTES + v * VERTEX_BYTES;
      pts.push([cx * CHUNK + buf[i] / 2, cy * CHUNK + buf[i + 1] / 2, buf[i + 2] / 2]);
    }
    quads.push(pts);
  }
  return quads;
}

function allQuads(world) {
  const quads = [];
  for (let cy = 0; cy < world.chunksY; cy++) {
    for (let cx = 0; cx < world.chunksX; cx++) quads.push(...chunkQuads(world, cx, cy));
  }
  return quads;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Outward normal of a quad (not normalised), from its first triangle or, if flat, its second. */
function normal(q) {
  const n = cross(sub(q[1], q[0]), sub(q[2], q[0]));
  return dot(n, n) > 1e-12 ? n : cross(sub(q[2], q[0]), sub(q[3], q[0]));
}
const isVertical = (q) => Math.abs(normal(q)[2]) < 1e-9;
const triangles = (quads) => quads.flatMap((q) => [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]);

test('flat ground: exactly two triangles per tile on top, all facing up, nothing else inside', () => {
  const w = worldFrom(48, () => 10);
  const quads = chunkQuads(w, 1, 1); // the middle chunk touches no map edge
  assert.equal(quads.length, CHUNK * CHUNK);
  for (const q of quads) {
    for (const p of q) assert.equal(p[2], 11);
    assert.ok(normal(q)[2] > 0, 'top faces face up');
  }
  // An edge chunk adds the map's side wall (the layers show at the edge), still 256 tops.
  const edge = chunkQuads(w, 0, 0);
  assert.equal(edge.filter((q) => !isVertical(q)).length, CHUNK * CHUNK);
  assert.ok(edge.some(isVertical));
});

test('a one-level step is a slope with no wall', () => {
  const w = worldFrom(48, (x) => (x < 24 ? 10 : 11));
  const quads = chunkQuads(w, 1, 1);
  assert.equal(quads.filter(isVertical).length, 0);
  // Column 23's top rises toward the step and column 24's top keeps rising from there.
  const topOf = (x, y) => quads.find((q) => !isVertical(q) && q.every((p) => p[0] >= x && p[0] <= x + 1 && p[1] >= y && p[1] <= y + 1));
  const west = topOf(23, 20), east = topOf(24, 20);
  const zAt = (q, x) => q.filter((p) => p[0] === x).map((p) => p[2]);
  assert.deepEqual(zAt(west, 23), [11, 11]);
  assert.deepEqual(zAt(west, 24), [11.5, 11.5]);
  assert.deepEqual(zAt(east, 25), [12, 12]);
  // A staircase of one level per tile is a 45-degree ramp: one level per tile.
  const stair = worldFrom(48, (x) => 10 + Math.max(0, Math.min(10, x - 18)));
  const top20 = chunkQuads(stair, 1, 1).find((q) => q.every((p) => p[0] >= 22 && p[0] <= 23 && p[1] >= 20 && p[1] <= 21));
  assert.deepEqual(zAt(top20, 22), [14.5, 14.5]);
  assert.deepEqual(zAt(top20, 23), [15.5, 15.5]);
});

test('a two-level step is a wall facing the low side', () => {
  const w = worldFrom(48, (x) => (x < 24 ? 10 : 12));
  const quads = chunkQuads(w, 1, 1);
  const walls = quads.filter(isVertical);
  assert.ok(walls.length > 0);
  for (const q of walls) {
    for (const p of q) assert.equal(p[0], 24);
    assert.ok(normal(q)[0] < 0, 'the wall faces west, toward the low side');
  }
  // Per tile along the step the wall reaches from the low surface (11) to the high one (13).
  const row = walls.filter((q) => q.every((p) => p[1] >= 20 && p[1] <= 21));
  const zs = row.flatMap((q) => q.map((p) => p[2]));
  assert.equal(Math.min(...zs), 11);
  assert.equal(Math.max(...zs), 13);
  // Both tops stay flat: a cliff shares no corner heights.
  for (const q of quads.filter((q) => !isVertical(q))) {
    const z = q[0][2];
    assert.ok(q.every((p) => p[2] === z));
  }
});

test('a removed cell inside solid ground gives the six inner faces, facing into the hole', () => {
  const w = worldFrom(48, () => 10);
  const before = chunkQuads(w, 1, 1).length;
  setCell(w, 20, 21, 5, AIR);
  const quads = chunkQuads(w, 1, 1);
  assert.equal(quads.length, before + 6);
  const inner = quads.filter((q) => q.every((p) => p[0] >= 20 && p[0] <= 21 && p[1] >= 21 && p[1] <= 22 && p[2] >= 5 && p[2] <= 6));
  assert.equal(inner.length, 6);
  const centre = [20.5, 21.5, 5.5];
  for (const q of inner) {
    const mid = [0, 1, 2].map((k) => (q[0][k] + q[1][k] + q[2][k] + q[3][k]) / 4);
    assert.ok(dot(normal(q), sub(centre, mid)) > 0, 'inner faces face into the hole');
  }
});

test('water: a surface where air is above, at the top of the water', () => {
  const w = worldFrom(48, () => 10);
  for (let y = 20; y < 23; y++) for (let x = 20; x < 23; x++) { setCell(w, x, y, 10, WATER); setCell(w, x, y, 9, WATER); }
  const water = chunkQuads(w, 1, 1, 'water');
  assert.equal(water.length, 9);
  for (const q of water) for (const p of q) assert.equal(p[2], 11);
});

test('every vertex is inside its chunk and the level range; same input gives the same bytes', () => {
  const w = generateMap({ seed: 3, width: 96, height: 96 });
  for (let k = 0; k < 20; k++) {
    const x = 5 + k * 4, y = 10 + ((k * 37) % 70);
    blast(w, x, y, w.top[y * 96 + x], 4);
  }
  const a = createMeshOutput(), b = createMeshOutput();
  for (let cy = 0; cy < w.chunksY; cy++) {
    for (let cx = 0; cx < w.chunksX; cx++) {
      buildChunkMesh(w, cx, cy, a);
      for (const [buf, n] of [[a.ground, a.groundQuads], [a.water, a.waterQuads]]) {
        for (let v = 0; v < n * 4; v++) {
          const i = v * VERTEX_BYTES;
          assert.ok(buf[i] <= 2 * CHUNK && buf[i + 1] <= 2 * CHUNK && buf[i + 2] <= 2 * LEVELS);
        }
      }
      buildChunkMesh(w, cx, cy, b);
      assert.equal(a.groundQuads, b.groundQuads);
      assert.deepEqual(a.ground.subarray(0, a.groundQuads * QUAD_BYTES), b.ground.subarray(0, b.groundQuads * QUAD_BYTES));
      assert.deepEqual(a.water.subarray(0, a.waterQuads * QUAD_BYTES), b.water.subarray(0, b.waterQuads * QUAD_BYTES));
    }
  }
});

// ---------------------------------------------------------------------------------------------
// No holes: from a point inside solid ground, a ray must cross the surface an odd number of
// times on its way out; from a point in the air, an even number. A hole anywhere along the way
// breaks the count. Rays go up (tops, floors, ceilings) and sideways (walls, the map's edge).
// ---------------------------------------------------------------------------------------------

/** Number of triangles the ray from o along d (t > 0) crosses. */
function crossings(tris, o, d) {
  let n = 0;
  // The rays run along an axis: skip triangles whose box misses the ray's line.
  const k1 = d[0] !== 0 ? 1 : 0, k2 = d[2] !== 0 ? 1 : 2;
  for (const t of tris) {
    const [a, b, c] = t;
    if (!t.box) t.box = [0, 1, 2].map((k) => [Math.min(a[k], b[k], c[k]), Math.max(a[k], b[k], c[k])]);
    if (o[k1] < t.box[k1][0] || o[k1] > t.box[k1][1] || o[k2] < t.box[k2][0] || o[k2] > t.box[k2][1]) continue;
    const e1 = sub(b, a), e2 = sub(c, a);
    const p = cross(d, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub(o, a), u = dot(s, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1), v = dot(d, q) / det;
    if (v < 0 || u + v > 1) continue;
    if (dot(e2, q) / det > 1e-9) n++;
  }
  return n;
}

function roughWorld() {
  // Rolling ground with one-level steps, a raised table with cliffs of 2 to 4, a pit.
  const w = worldFrom(48, (x, y) => {
    let h = 12 + ((x * 3 + y * 5) >> 4) % 3 + ((x >> 3) & 1);
    if (x > 26 && x < 36 && y > 8 && y < 20) h += 2 + (x & 1) + (y > 14 ? 1 : 0);
    if (x > 6 && x < 12 && y > 30 && y < 36) h -= 3;
    return h;
  });
  blast(w, 17, 17, w.top[17 * 48 + 17], 4);          // a crater on a chunk corner
  blast(w, 31, 12, w.top[12 * 48 + 31] - 1, 3);       // one in the table's edge
  for (let x = 30; x < 48; x++) setCell(w, x, 40, 6, AIR); // a tunnel out of the map's side
  for (let x = 30; x < 34; x++) for (let y = 38; y < 42; y++) setCell(w, x, y, 7, AIR);
  setCell(w, 10, 10, 13, AIR);                         // a hole just under the surface
  setCell(w, 40, 25, w.top[25 * 48 + 40] - 1, AIR);    // an overhang: top cell over air
  return w;
}

test('the surface has no holes (ray crossing counts match solid and air)', () => {
  const w = roughWorld();
  const tris = triangles(allQuads(w));
  let checked = 0;
  for (let y = 1; y < 48; y += 3) {
    for (let x = 1; x < 48; x += 3) {
      const t = w.top[y * 48 + x];
      for (let z = 1; z < LEVELS - 1; z += 2) {
        // Skip the top cell and the two above: the sloped surface may cross those.
        if (z >= t && z <= t + 1) continue;
        const solid = isSolid(w.cells[(y * 48 + x) * LEVELS + z]);
        const o = [x + 0.5137, y + 0.4291, z + 0.5731];
        for (const d of [[0, 0, 1], [1, 0, 0], [0, -1, 0]]) {
          const n = crossings(tris, o, d);
          if ((n & 1) !== (solid ? 1 : 0)) {
            assert.fail(`ray from (${o}) along (${d}): ${n} crossings, but the cell is ${solid ? 'solid' : 'air'}`);
          }
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 1000);
});

// ---------------------------------------------------------------------------------------------
// Milestone 4: castle pieces are drawn as models (src/render/pieces.js), never by the mesher. Their
// cells count as open space for the ground beside and under them.
// ---------------------------------------------------------------------------------------------

test('the mesher skips piece cells: a wall on flat ground leaves the ground mesh exactly as it was', () => {
  const bare = worldFrom(48, () => 10), walled = worldFrom(48, () => 10);
  assert.ok(addPiece(walled, PIECE_WALL, 0, 20, 21, 11) >= 0);
  assert.ok(addPiece(walled, PIECE_TOWER, 1, 24, 24, 11, false, NO_CASTLE) >= 0);
  assert.ok(addPiece(walled, PIECE_DOOR, 0, 18, 26, 11, true) >= 0);
  assert.equal(walled.top[21 * 48 + 20], 14, 'the rules see the wall as the top');
  const a = buildChunkMesh(bare, 1, 1, createMeshOutput()), b = buildChunkMesh(walled, 1, 1, createMeshOutput());
  assert.equal(b.groundQuads, a.groundQuads);
  assert.deepEqual(b.ground.subarray(0, b.groundQuads * QUAD_BYTES), a.ground.subarray(0, a.groundQuads * QUAD_BYTES));
  assert.equal(b.maxZ, a.maxZ, 'no face reaches up into the wall');
  // The drawn surface under a wall is the ground's.
  assert.deepEqual(surfaceCorners(walled, 21, 21, [0, 0, 0, 0]), [11, 11, 11, 11]);
});

test('the ground under and beside pieces has no holes (pieces count as air; also a palisade in a tunnel, a wall over a crater)', () => {
  const w = roughWorld();
  // A wall on the table's edge, a tower half over the crater, a wall section over the hole just
  // under the surface, a palisade standing in the tunnel, a door on the rolling ground.
  const onTop = (x, y) => w.top[y * 48 + x] + 1;
  addPiece(w, PIECE_WALL, 0, 30, 9, onTop(30, 9));
  addPiece(w, PIECE_TOWER, 0, 15, 16, onTop(14, 16));
  addPiece(w, PIECE_WALL, 0, 8, 10, onTop(10, 10), false);
  addPiece(w, PIECE_PALISADE, 0, 32, 40, 6);
  addPiece(w, PIECE_DOOR, 1, 4, 20, onTop(4, 20), true);
  const tris = triangles(allQuads(w));
  let checked = 0, inPieces = 0;
  // Every fourth column, and every column of a piece and the ring around it.
  const columns = new Set();
  for (let y = 1; y < 48; y += 4) for (let x = 1; x < 48; x += 4) columns.add(y * 48 + x);
  for (let t = 0; t < 48 * 48; t++) {
    if (w.pieces.head[t] === -1) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) columns.add(t + dy * 48 + dx);
  }
  for (const column of columns) {
    {
      const x = column % 48, y = (column - x) / 48;
      if (x < 1 || y < 1 || x > 46 || y > 46) continue;
      const t = groundTop(w, y * 48 + x);
      for (let z = 1; z < LEVELS - 1; z += 2) {
        if (z >= t && z <= t + 1) continue;
        const m = w.cells[(y * 48 + x) * LEVELS + z];
        if (isPieceMaterial(m)) inPieces++;
        const solid = isSolid(m) && !isPieceMaterial(m);
        const o = [x + 0.5137, y + 0.4291, z + 0.5731];
        for (const d of [[0, 0, 1], [1, 0, 0], [0, -1, 0]]) {
          const n = crossings(tris, o, d);
          if ((n & 1) !== (solid ? 1 : 0)) {
            assert.fail(`ray from (${o}) along (${d}): ${n} crossings, but the cell is ${solid ? 'ground' : 'open'}`);
          }
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 1000);
  assert.ok(inPieces > 5, 'some rays start inside pieces');
});

test('surfaceCorners matches the mesh corners', () => {
  const w = worldFrom(48, (x) => 10 + Math.max(0, Math.min(10, x - 18)));
  assert.deepEqual(surfaceCorners(w, 22, 20, [0, 0, 0, 0]), [14.5, 15.5, 15.5, 14.5]);
  const c = cloneWorld(w);
  assert.deepEqual(surfaceCorners(c, 5, 5, [0, 0, 0, 0]), [11, 11, 11, 11]);
});
