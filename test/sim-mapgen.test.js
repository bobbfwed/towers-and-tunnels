// The map generator: repeatable, fair to both castles without being a mirror image, and holding
// what the owner asked for after the first play of 0.1 (PLAN section 2): a 256 map, castles placed
// by the seed, small supplies at home away from the road an attacker comes by, rich places further
// out. (The road network has its own file: test/sim-roads.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, AIR, WATER, STONE, IRON_ORE, SULFUR, FLAG_PATH, SURFACE_MIN, SURFACE_MAX, LOAD_MAX,
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_CROP, OBJ_BUSH, OBJ_BOULDER, PIECE_KEEP, PIECE_DOOR, MATERIALS,
  OBJECT_TYPES, RES_WOOD, RES_STONE, RES_FOOD, RES_IRON_ORE, RES_SULFUR, DIR_DX, DIR_DY,
  HOME_FLAT_RADIUS, FAIR_RADII,
} from '../src/sim/constants.js';
import { generateMap, HOME_LAYOUT, layoutTile, reflectTile } from '../src/sim/mapgen.js';
import { fullChecksum, isSolid } from '../src/sim/world.js';

const SEEDS = Array.from({ length: 30 }, (_, k) => k + 1);
const maps = new Map();
const mapOf = (seed) => {
  if (!maps.has(seed)) maps.set(seed, generateMap({ seed, width: 256, height: 256 }));
  return maps.get(seed);
};
const map = mapOf(1);
const W = map.width, H = map.height;

function sameObjects(a, b) {
  assert.equal(a.objects.count, b.objects.count);
  for (const field of ['type', 'x', 'y', 'amount', 'variant']) {
    assert.deepEqual(a.objects[field].subarray(0, a.objects.count), b.objects[field].subarray(0, b.objects.count));
  }
}

/** The tiles of castle c's home supplies, by layout entry: [{ x, y, list, index }]. */
function homeTiles(c) {
  const L = HOME_LAYOUT, out = [];
  for (const list of ['crops', 'bushes', 'trees', 'boulders']) L[list].forEach(([lx, ly], index) => out.push({ list, index, xy: layoutTile(c, lx, ly) }));
  return out;
}

test('the same seed gives the same world; another seed gives another', () => {
  const again = generateMap({ seed: 1, width: 256, height: 256 });
  assert.ok(Buffer.from(map.cells.buffer).equals(Buffer.from(again.cells.buffer)), 'cells differ');
  assert.deepEqual(map.flags, again.flags);
  assert.deepEqual(map.top, again.top);
  sameObjects(map, again);
  assert.deepEqual(map.castles, again.castles);
  assert.deepEqual(map.roads, again.roads);
  assert.deepEqual(map.supplies, again.supplies);
  assert.equal(map.checksum, again.checksum);
  assert.notEqual(mapOf(2).checksum, map.checksum);
});

test('the checksum and top of a generated map are right', () => {
  assert.equal(map.checksum, fullChecksum(map));
  for (let t = 0; t < W * H; t++) {
    let z = LEVELS - 1;
    while (!isSolid(map.cells[t * LEVELS + z])) z--;
    if (map.top[t] !== z) assert.fail(`top of tile ${t} is ${map.top[t]}, should be ${z}`);
  }
});

test('seeds 1 to 30: two castles placed by the seed, 120 to 170 apart, 30 from the edges, 40 apart on both axes, doors facing seed-chosen ways; not mirror images', () => {
  const facings = new Set();
  let mirrored = 0;
  for (const seed of SEEDS) {
    const w = mapOf(seed);
    assert.equal(w.castles.length, 2);
    const [a, b] = w.castles;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    assert.ok(d >= 120 && d <= 170, `seed ${seed}: ${d.toFixed(0)} apart`);
    assert.ok(Math.abs(a.x - b.x) >= 40 && Math.abs(a.y - b.y) >= 40, `seed ${seed}: in one band`);
    for (const c of w.castles) {
      assert.ok(c.x >= 30 && c.y >= 30 && c.x <= w.width - 31 && c.y <= w.height - 31, `seed ${seed}: near an edge`);
      facings.add(c.facing);
      // The home tile lies directly outside the door, in the way the door faces.
      const pc = w.pieces, door = c.door;
      assert.equal(pc.kind[door], PIECE_DOOR);
      const tx = c.gateX - DIR_DX[c.facing], ty = c.gateY - DIR_DY[c.facing];
      assert.ok(tx >= pc.x[door] && tx < pc.x[door] + pc.sx[door] && ty >= pc.y[door] && ty < pc.y[door] + pc.sy[door], `seed ${seed}: the home tile is outside the door`);
      assert.ok(w.flags[c.gateY * w.width + c.gateX] & FLAG_PATH, 'the home tile is road');
      // The keep is a piece, centred on the castle; the home is flat around it.
      const k = c.keep;
      assert.equal(pc.kind[k], PIECE_KEEP);
      assert.equal(pc.x[k] + 2, c.x);
      assert.equal(pc.y[k] + 2, c.y);
      const ground = (t) => { let z = w.top[t]; while (MATERIALS[w.cells[t * LEVELS + z]].piece) z--; return z; };
      const level = ground(c.y * w.width + c.x);
      for (let dy = -HOME_FLAT_RADIUS + 1; dy < HOME_FLAT_RADIUS; dy++) {
        for (let dx = -HOME_FLAT_RADIUS + 1; dx < HOME_FLAT_RADIUS; dx++) {
          if (dx * dx + dy * dy > (HOME_FLAT_RADIUS - 1) ** 2) continue;
          if (ground((c.y + dy) * w.width + c.x + dx) !== level) assert.fail(`seed ${seed}: the home of castle ${c.owner} is not flat at ${dx},${dy}`);
        }
      }
    }
    if (b.x === w.width - 1 - a.x && b.y === w.height - 1 - a.y) mirrored++;
  }
  assert.ok(facings.size >= 3, `doors face ${facings.size} different ways over 30 seeds`);
  assert.ok(mirrored <= 1, 'castles are not half-turn mirrors');
});

test('seeds 1 to 30: the two homes are the same cell for cell, turned with the castle: same supplies, same amounts, same ore', () => {
  for (const seed of SEEDS) {
    const w = mapOf(seed), Wd = w.width;
    const [a, b] = w.castles;
    const la = w.mapInfo.castleLevels[0], lb = w.mapInfo.castleLevels[1];
    const R = HOME_FLAT_RADIUS - 2;
    for (let ly = -R; ly <= R; ly++) {
      for (let lx = -R; lx <= R; lx++) {
        if (lx * lx + ly * ly > R * R) continue;
        const [ax, ay] = layoutTile(a, lx, ly), [bx, by] = layoutTile(b, lx, ly);
        for (let dz = -9; dz <= 9; dz++) {
          const ca = w.cells[(ay * Wd + ax) * LEVELS + la + dz], cb = w.cells[(by * Wd + bx) * LEVELS + lb + dz];
          if (ca !== cb) assert.fail(`seed ${seed}: the homes differ at ${lx},${ly}, ${dz} levels from the ground (${ca} and ${cb})`);
        }
        const oa = w.objectAtTile[ay * Wd + ax], ob = w.objectAtTile[by * Wd + bx];
        const ta = oa < 0 ? 0 : w.objects.type[oa], tb = ob < 0 ? 0 : w.objects.type[ob];
        assert.equal(ta, tb, `seed ${seed}: objects differ at ${lx},${ly}`);
      }
    }
    const homes = w.supplies.filter((s) => s.kind === 'home');
    assert.equal(homes.length, 8);
    for (const res of [RES_FOOD, RES_WOOD, RES_STONE, RES_IRON_ORE]) {
      const [s0, s1] = [0, 1].map((k) => homes.find((s) => s.castle === k && s.res === res));
      assert.equal(s0.amount, s1.amount, `seed ${seed}: home amounts of resource ${res}`);
    }
  }
});

test('seed 1: the home supplies are small: a field of 20 crops and 3 bushes, a wood of 320, 240 stone, ore for 40 iron, no sulfur near home', () => {
  const homes = map.supplies.filter((s) => s.kind === 'home' && s.castle === 0);
  const amount = (res) => homes.find((s) => s.res === res).amount;
  assert.equal(amount(RES_FOOD), 20 * OBJECT_TYPES[OBJ_CROP].amount + 3 * OBJECT_TYPES[OBJ_BUSH].amount);
  assert.equal(amount(RES_WOOD), 320);
  assert.equal(amount(RES_STONE), 240);
  assert.equal(amount(RES_IRON_ORE), 40);
  for (const seed of SEEDS) {
    const w = mapOf(seed);
    for (const c of w.castles) {
      for (let dy = -25; dy <= 25; dy++) {
        for (let dx = -25; dx <= 25; dx++) {
          const x = c.gateX + dx, y = c.gateY + dy;
          if (dx * dx + dy * dy > 625) continue;
          for (let z = 1; z < LEVELS; z++) if (w.cells[(y * w.width + x) * LEVELS + z] === SULFUR) assert.fail(`seed ${seed}: sulfur ${dx},${dy} from a home tile`);
        }
      }
    }
  }
});

/** Walking distances from (sx, sy) over the ground a worker can walk (no pieces, water or cliffs). */
function walkDistances(w, sx, sy) {
  const Wd = w.width, N = Wd * w.height, dist = new Int32Array(N).fill(-1);
  const q = new Int32Array(N);
  let h = 0, t = 0;
  dist[sy * Wd + sx] = 0; q[t++] = sy * Wd + sx;
  while (h < t) {
    const i = q[h++], x = i % Wd, y = (i - x) / Wd;
    for (let d = 0; d < 8; d++) {
      const nx = x + DIR_DX[d], ny = y + DIR_DY[d];
      if (nx < 0 || ny < 0 || nx >= Wd || ny >= w.height) continue;
      const j = ny * Wd + nx;
      if (dist[j] >= 0 || w.pieces.head[j] !== -1 || Math.abs(w.top[j] - w.top[i]) > 1) continue;
      if (w.cells[j * LEVELS + w.top[j] + 1] === WATER) continue;
      dist[j] = dist[i] + 1;
      q[t++] = j;
    }
  }
  return dist;
}

test('seeds 1 to 30: every home supply is the same walk from its home tile for both castles (within 2 tiles), within 25 tiles, at least 12 tiles from any road, and its ready-made walk uses the road for 6 tiles at most', () => {
  for (const seed of SEEDS) {
    const w = mapOf(seed), Wd = w.width;
    const dists = w.castles.map((c) => walkDistances(w, c.gateX, c.gateY));
    const tiles = w.castles.map(homeTiles);
    tiles[0].forEach((e, j) => {
      const [ax, ay] = e.xy, [bx, by] = tiles[1][j].xy;
      const da = dists[0][ay * Wd + ax], db = dists[1][by * Wd + bx];
      assert.ok(da > 0 && db > 0, `seed ${seed}: ${e.list} ${e.index} reached`);
      assert.ok(Math.abs(da - db) <= 2, `seed ${seed}: ${e.list} ${e.index}: walks of ${da} and ${db}`);
      assert.ok(da <= 30, `seed ${seed}: ${e.list} ${e.index} is a walk of ${da}`);
    });
    for (const [k, c] of w.castles.entries()) {
      for (const e of tiles[k]) {
        const [x, y] = e.xy;
        assert.ok(Math.max(Math.abs(x - c.gateX), Math.abs(y - c.gateY)) <= 25, `seed ${seed}: ${e.list} within 25 tiles`);
        for (let dy = -11; dy <= 11; dy++) {
          for (let dx = -11; dx <= 11; dx++) {
            if (dx * dx + dy * dy >= 144) continue;
            if (w.flags[(y + dy) * Wd + x + dx] & FLAG_PATH) assert.fail(`seed ${seed}: road ${Math.hypot(dx, dy).toFixed(1)} tiles from a home ${e.list}`);
          }
        }
      }
      // The ready-made walks: from the home tile, and from where the later rounds start (two tiles
      // along the first leg), the tiles of road stepped on.
      for (const s of w.supplies.filter((q) => q.kind === 'home' && q.castle === k)) {
        for (const shift of [0, 2]) {
          let x = c.gateX + DIR_DX[s.route[0][0]] * shift, y = c.gateY + DIR_DY[s.route[0][0]] * shift, road = shift;
          for (const [d, n] of s.route) {
            for (let m = 0; m < n; m++) { x += DIR_DX[d]; y += DIR_DY[d]; if (w.flags[y * Wd + x] & FLAG_PATH) road++; }
          }
          assert.ok(road <= 6, `seed ${seed}: the walk to resource ${s.res} uses ${road} tiles of road`);
        }
      }
    }
  }
});

/** What lies within r of (x, y), by resource: objects (except home supplies) and cells (5 units each). */
function sums(w, x, y, r, skip) {
  const out = [0, 0, 0, 0, 0, 0];
  const o = w.objects;
  for (let k = 0; k < o.count; k++) {
    const t = o.type[k];
    if (!t || skip.has(o.y[k] * w.width + o.x[k])) continue;
    if ((o.x[k] - x) ** 2 + (o.y[k] - y) ** 2 > r * r) continue;
    const res = OBJECT_TYPES[t].resource;
    if (res === 'wood') out[RES_WOOD] += o.amount[k];
    else if (res === 'food') out[RES_FOOD] += o.amount[k];
    else if (res === 'stone') out[RES_STONE] += o.amount[k];
  }
  for (let ty = Math.max(0, y - r); ty <= Math.min(w.height - 1, y + r); ty++) {
    for (let tx = Math.max(0, x - r); tx <= Math.min(w.width - 1, x + r); tx++) {
      if ((tx - x) ** 2 + (ty - y) ** 2 > r * r || skip.has(-(ty * w.width + tx) - 1)) continue;
      const base = (ty * w.width + tx) * LEVELS;
      for (let z = 1; z < LEVELS; z++) {
        const m = w.cells[base + z];
        if (m === STONE) out[RES_STONE] += LOAD_MAX;
        else if (m === IRON_ORE) out[RES_IRON_ORE] += LOAD_MAX;
        else if (m === SULFUR) out[RES_SULFUR] += LOAD_MAX;
      }
    }
  }
  return out;
}

test('seeds 1 to 30: away from the homes, what lies within 60 and within 100 tiles of each home tile differs by 15% at most, for every resource', () => {
  const names = ['wood', 'stone', 'iron ore', 'food', 'sulfur'];
  for (const seed of SEEDS) {
    const w = mapOf(seed);
    // The home supplies (objects, and the home ore's columns) are left out: they are the same by
    // construction (test above), only turned.
    const skip = new Set();
    for (const c of w.castles) {
      for (const e of homeTiles(c)) skip.add(e.xy[1] * w.width + e.xy[0]);
      for (const [lx, ly] of HOME_LAYOUT.ore.cells) { const [x, y] = layoutTile(c, lx, ly); skip.add(-(y * w.width + x) - 1); }
    }
    for (const r of FAIR_RADII) {
      const [a, b] = w.castles.map((c) => sums(w, c.gateX, c.gateY, r, skip));
      for (let res = 0; res < 5; res++) {
        const hi = Math.max(a[res], b[res]), lo = Math.min(a[res], b[res]);
        assert.ok(hi - lo <= 0.15 * hi, `seed ${seed}, within ${r}: ${names[res]} ${a[res]} and ${b[res]}`);
      }
    }
  }
});

test('seeds 1 to 30: rich places: five per castle (each kind once, the same amounts for both) and two in the middle, each holding four times the home supply or more; most at dead ends', () => {
  for (const seed of SEEDS) {
    const w = mapOf(seed);
    const home = (res) => w.supplies.find((s) => s.kind === 'home' && s.castle === 0 && s.res === res).amount;
    const rich = w.supplies.filter((s) => s.kind !== 'home');
    for (const k of [0, 1]) {
      const own = rich.filter((s) => s.castle === k);
      assert.equal(own.length, 5, `seed ${seed}: castle ${k} has ${own.length} rich places`);
      assert.deepEqual(own.map((s) => s.res).sort(), [0, 1, 2, 3, 4], 'one of each kind');
      assert.ok(own.filter((s) => s.node >= 0).length >= 3, `seed ${seed}: most at dead ends`);
      for (const s of own) {
        assert.equal(w.roads.nodes[s.node] ? w.roads.nodes[s.node].kind : 'end', 'end');
        const d = Math.hypot(s.x - w.castles[k].gateX, s.y - w.castles[k].gateY);
        assert.ok(d >= 30 && d <= 115, `seed ${seed}: a rich place ${d.toFixed(0)} tiles out`);
      }
    }
    for (const s of rich.filter((q) => q.castle === 0)) {
      const twin = rich.find((q) => q.castle === 1 && q.res === s.res);
      assert.equal(twin.amount, s.amount, `seed ${seed}: ${s.place} amounts`);
    }
    assert.equal(rich.filter((s) => s.castle < 0).length, 2, `seed ${seed}: two in the middle`);
    for (const s of rich) {
      const need = s.res === RES_SULFUR ? 1 : 4 * home(s.res);
      assert.ok(s.amount >= need, `seed ${seed}: ${s.place} holds ${s.amount}, needs ${need}`);
    }
  }
});

test('the reflection across the halfway line swaps the home tiles and keeps distances', () => {
  const [a, b] = map.castles;
  const L = { ax: a.gateX, ay: a.gateY, bx: b.gateX, by: b.gateY, dx: b.gateX - a.gateX, dy: b.gateY - a.gateY };
  L.len2 = L.dx * L.dx + L.dy * L.dy;
  assert.deepEqual(reflectTile(L, a.gateX, a.gateY), [b.gateX, b.gateY]);
  assert.deepEqual(reflectTile(L, b.gateX, b.gateY), [a.gateX, a.gateY]);
  for (const [x, y] of [[40, 200], [128, 128], [10, 10]]) {
    const [rx, ry] = reflectTile(L, x, y);
    assert.ok(Math.abs(Math.hypot(x - a.gateX, y - a.gateY) - Math.hypot(rx - b.gateX, ry - b.gateY)) <= 1.5);
  }
});

test('surface: mostly between levels 26 and 34 and mostly walkable, with short cliffs, ponds, caverns and a ravine', () => {
  let inRange = 0, pairs = 0, gentle = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = map.top[y * W + x];
      if (t >= SURFACE_MIN && t <= SURFACE_MAX + 1) inRange++;
      if (x + 1 < W) { pairs++; if (Math.abs(t - map.top[y * W + x + 1]) <= 1) gentle++; }
      if (y + 1 < H) { pairs++; if (Math.abs(t - map.top[(y + 1) * W + x]) <= 1) gentle++; }
    }
  }
  assert.ok(inRange > 0.85 * W * H, `tiles in range: ${inRange}`);
  assert.ok(gentle > 0.95 * pairs, `walkable neighbour pairs: ${gentle} of ${pairs}`);
  assert.ok(map.mapInfo.mesas >= 2 && map.mapInfo.ponds >= 2 && map.mapInfo.caverns >= 2);
  let hollow = 0, coveredWater = 0, ravine = 0;
  for (let t = 0; t < W * H; t++) {
    const base = t * LEVELS;
    for (let z = 1; z < map.top[t]; z++) {
      if (map.cells[base + z] === AIR) hollow++;
      if (map.cells[base + z] === WATER) coveredWater++;
    }
    if (map.top[t] <= map.mapInfo.ravineFloor) ravine++;
  }
  assert.ok(hollow > 200, `air cells under the surface: ${hollow}`);
  assert.ok(coveredWater > 10, `water cells under the surface: ${coveredWater}`);
  assert.ok(ravine > 300, `ravine floor tiles: ${ravine}`);
});

test('the outermost two tiles are plain ground: no road, objects or water', () => {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x >= 2 && y >= 2 && x < W - 2 && y < H - 2) continue;
      const i = y * W + x;
      assert.equal(map.flags[i], 0);
      assert.equal(map.objectAtTile[i], -1);
      assert.notEqual(map.cells[i * LEVELS + map.top[i] + 1], WATER);
    }
  }
});

test('other sizes: 160 (the benchmark), a non-square map, the 512 stress map and the smallest', () => {
  for (const [w, h, seed] of [[160, 160, 1], [224, 176, 5], [96, 96, 3]]) {
    const m = generateMap({ seed, width: w, height: h });
    assert.equal(m.checksum, fullChecksum(m));
    assert.equal(m.castles.length, 2);
    for (const c of m.castles) assert.ok(m.flags[c.gateY * w + c.gateX] & FLAG_PATH, `${w} by ${h}: home tile on the road`);
  }
  const big = generateMap({ seed: 3, width: 512, height: 512 });
  assert.equal(big.checksum, fullChecksum(big));
  assert.equal(big.cells.length, 512 * 512 * LEVELS);
  assert.equal(big.mapInfo.plan, 0, 'the 512 map keeps every rule');
  assert.throws(() => generateMap({ seed: 1, castles: 3 }));
});

test('trees of both kinds, crops and boulders exist; every boulder holds 120 stone', () => {
  const count = {};
  for (let i = 0; i < map.objects.count; i++) count[map.objects.type[i]] = (count[map.objects.type[i]] || 0) + 1;
  assert.ok(count[OBJ_PINE] > 20 && count[OBJ_LEAF_TREE] > 20 && count[OBJ_CROP] > 100 && count[OBJ_BOULDER] > 20);
  for (let i = 0; i < map.objects.count; i++) if (map.objects.type[i] === OBJ_BOULDER) assert.equal(map.objects.amount[i], 120);
});
