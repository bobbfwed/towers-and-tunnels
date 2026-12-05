// The map generator: repeatable, fair to both sides, and holding what the first maps need.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, AIR, WATER, STONE, IRON_ORE, SULFUR, FLAG_PATH, SURFACE_MIN, SURFACE_MAX,
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_CROP, OBJ_BOULDER, CASTLE_RADIUS, PIECE_KEEP, MATERIALS,
} from '../src/sim/constants.js';
import { generateMap } from '../src/sim/mapgen.js';
import { fullChecksum, isSolid } from '../src/sim/world.js';

const map = generateMap({ seed: 1 });
const W = map.width, H = map.height;

function sameObjects(a, b) {
  assert.equal(a.objects.count, b.objects.count);
  for (const field of ['type', 'x', 'y', 'amount', 'variant']) {
    assert.deepEqual(a.objects[field].subarray(0, a.objects.count), b.objects[field].subarray(0, b.objects.count));
  }
}

test('the same seed gives the same world; another seed gives another', () => {
  const again = generateMap({ seed: 1 });
  assert.ok(Buffer.from(map.cells.buffer).equals(Buffer.from(again.cells.buffer)), 'cells differ');
  assert.deepEqual(map.flags, again.flags);
  assert.deepEqual(map.top, again.top);
  sameObjects(map, again);
  assert.deepEqual(map.castles, again.castles);
  assert.equal(map.checksum, again.checksum);
  assert.notEqual(generateMap({ seed: 2 }).checksum, map.checksum);
});

test('the checksum and top of a generated map are right', () => {
  assert.equal(map.checksum, fullChecksum(map));
  for (let t = 0; t < W * H; t++) {
    let z = LEVELS - 1;
    while (!isSolid(map.cells[t * LEVELS + z])) z--;
    if (map.top[t] !== z) assert.fail(`top of tile ${t} is ${map.top[t]}, should be ${z}`);
  }
});

test('the map is its own half-turn mirror (cells and flags), so both castles get the same land', () => {
  const N = W * H;
  for (let i = 0; i < N; i++) {
    const j = N - 1 - i;
    if (map.flags[i] !== map.flags[j]) assert.fail(`flags differ at tile ${i}`);
    for (let z = 0; z < LEVELS; z++) {
      if (map.cells[i * LEVELS + z] !== map.cells[j * LEVELS + z]) assert.fail(`cells differ at tile ${i}, level ${z}`);
    }
  }
  assert.equal(map.mapInfo.mirrorFixes, 0, 'the generator itself should build a symmetric map');
  // Objects too: every object has a twin of the same type on the mirrored tile (keeps differ
  // only by owner).
  const at = new Map();
  for (let i = 0; i < map.objects.count; i++) {
    if (map.objects.type[i]) at.set(map.objects.y[i] * W + map.objects.x[i], map.objects.type[i]);
  }
  for (const [tile, type] of at) assert.equal(at.get(N - 1 - tile), type, `object at ${tile} has no twin`);
});

test('castles: two, a quarter in from the west and east, on a flat rise, gate facing the centre', () => {
  assert.equal(map.castles.length, 2);
  const [a, b] = map.castles;
  assert.equal(a.x, W / 4);
  assert.equal(a.y, H / 2);
  assert.equal(b.x, W - 1 - a.x);
  assert.ok(Math.abs(b.x - a.x - 80) <= 2, 'about 80 tiles apart on the 160 map');
  assert.ok(a.gateX > a.x && b.gateX < b.x, 'gates face the map centre');
  assert.deepEqual([a.owner, b.owner], [0, 1]);
  for (const c of map.castles) {
    // Milestone 4: the castle's pieces stand on the rise; the ground under them is what is flat.
    const ground = (t) => { let z = map.top[t]; while (MATERIALS[map.cells[t * LEVELS + z]].piece) z--; return z; };
    const level = ground(c.y * W + c.x);
    for (let dy = -CASTLE_RADIUS + 1; dy < CASTLE_RADIUS; dy++) {
      for (let dx = -CASTLE_RADIUS + 1; dx < CASTLE_RADIUS; dx++) {
        if (dx * dx + dy * dy > (CASTLE_RADIUS - 1) ** 2) continue;
        assert.equal(ground((c.y + dy) * W + c.x + dx), level, 'the rise is flat');
      }
    }
    // The keep is a piece now (was an object): 5 by 5, centred on the castle, of its owner.
    const pc = map.pieces, k = c.keep;
    assert.equal(pc.kind[k], PIECE_KEEP);
    assert.equal(pc.owner[k], c.owner);
    assert.equal(pc.x[k] + 2, c.x);
    assert.equal(pc.y[k] + 2, c.y);
    assert.equal(pc.z[k], level + 1);
  }
});

test('every road tile is walkable to its road neighbours, and the gates are joined by road', () => {
  let roads = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!(map.flags[i] & FLAG_PATH)) continue;
      roads++;
      assert.equal(map.cells[i * LEVELS + map.top[i] + 1], AIR, 'no water on a road');
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (!(map.flags[j] & FLAG_PATH)) continue;
          if (Math.abs(map.top[i] - map.top[j]) > 1) {
            assert.fail(`road step from (${x}, ${y}) to (${nx}, ${ny}) is ${map.top[i] - map.top[j]} levels`);
          }
        }
      }
    }
  }
  assert.ok(roads > 100);

  // Walk the road from one gate (side steps only, no diagonals) and reach the other.
  const [a, b] = map.castles;
  const start = a.gateY * W + a.gateX, goal = b.gateY * W + b.gateX;
  assert.ok(map.flags[start] & FLAG_PATH && map.flags[goal] & FLAG_PATH, 'gates are road tiles');
  const seen = new Uint8Array(W * H);
  const queue = [start];
  seen[start] = 1;
  while (queue.length) {
    const t = queue.pop();
    const x = t % W, y = (t - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (!seen[n] && map.flags[n] & FLAG_PATH) { seen[n] = 1; queue.push(n); }
    }
  }
  assert.equal(seen[goal], 1, 'the gates are connected along road tiles');
});

test('each castle has trees, crops and boulders near its gate, and stone, ore and sulfur under it', () => {
  for (const c of map.castles) {
    const near = (x, y, r) => (x - c.gateX) ** 2 + (y - c.gateY) ** 2 <= r * r;
    const count = {};
    for (let i = 0; i < map.objects.count; i++) {
      const t = map.objects.type[i];
      if (t && near(map.objects.x[i], map.objects.y[i], 30)) count[t] = (count[t] || 0) + 1;
    }
    const trees = (count[OBJ_PINE] || 0) + (count[OBJ_LEAF_TREE] || 0);
    assert.ok(trees >= 60, `trees near gate: ${trees}`);
    assert.ok(count[OBJ_PINE] > 0 && count[OBJ_LEAF_TREE] > 0, 'both kinds of tree');
    assert.ok(count[OBJ_CROP] >= 20, `crops near gate: ${count[OBJ_CROP]}`);
    assert.ok(count[OBJ_BOULDER] >= 5, `boulders near gate: ${count[OBJ_BOULDER]}`);
    // Economy that lasts (2026-12-05): boulders hold 120 stone each (40 before), so the stone
    // above ground near a gate is at least 600.
    let stone = 0;
    for (let i = 0; i < map.objects.count; i++) {
      if (map.objects.type[i] !== OBJ_BOULDER) continue;
      assert.equal(map.objects.amount[i], 120, 'a fresh boulder holds 120 stone');
      if (near(map.objects.x[i], map.objects.y[i], 30)) stone += map.objects.amount[i];
    }
    assert.ok(stone >= 600, `stone in boulders near gate: ${stone}`);

    const cells = {};
    for (let y = Math.max(0, c.y - 40); y <= Math.min(H - 1, c.y + 40); y++) {
      for (let x = Math.max(0, c.x - 40); x <= Math.min(W - 1, c.x + 40); x++) {
        if ((x - c.x) ** 2 + (y - c.y) ** 2 > 1600) continue;
        const base = (y * W + x) * LEVELS;
        for (let z = 1; z < LEVELS; z++) {
          const m = map.cells[base + z];
          cells[m] = (cells[m] || 0) + 1;
        }
      }
    }
    assert.ok(cells[STONE] > 500, `stone cells: ${cells[STONE]}`);
    assert.ok(cells[IRON_ORE] > 300, `iron ore cells: ${cells[IRON_ORE]}`);
    assert.ok(cells[SULFUR] > 50, `sulfur cells: ${cells[SULFUR]}`);
  }
});

test('surface: mostly between levels 26 and 34 and mostly walkable', () => {
  let inRange = 0, pairs = 0, gentle = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = map.top[y * W + x];
      if (t >= SURFACE_MIN && t <= SURFACE_MAX) inRange++;
      if (x + 1 < W) { pairs++; if (Math.abs(t - map.top[y * W + x + 1]) <= 1) gentle++; }
      if (y + 1 < H) { pairs++; if (Math.abs(t - map.top[(y + 1) * W + x]) <= 1) gentle++; }
    }
  }
  assert.ok(inRange > 0.85 * W * H, `tiles in range: ${inRange}`);
  assert.ok(gentle > 0.95 * pairs, `walkable neighbour pairs: ${gentle} of ${pairs}`);
  // But a few short cliffs exist outside the ravine.
  assert.ok(map.mapInfo.mesas >= 2);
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

test('a ravine 6 or more levels deep lies between the castles, except at the neck', () => {
  const [a, b] = map.castles;
  const floor = map.mapInfo.ravineFloor;
  // Rows away from the neck: between the castles one run of tiles lies on the ravine floor
  // (or lower, in a pool), 5 to 8 wide, with walls at least 6 levels high on both sides.
  for (const y of [a.y - 20, a.y + 20, 20, H - 21]) {
    const run = [];
    for (let x = a.gateX + 1; x < b.gateX; x++) if (map.top[y * W + x] <= floor) run.push(x);
    assert.ok(run.length >= 4 && run.length <= 8, `row ${y}: ravine ${run.length} wide`);
    const west = run[0] - 1, east = run[run.length - 1] + 1;
    assert.equal(east - west - 1, run.length, `row ${y}: one ravine, not several`);
    assert.ok(map.top[y * W + west] >= floor + 6, `row ${y}: west wall`);
    assert.ok(map.top[y * W + east] >= floor + 6, `row ${y}: east wall`);
  }
  // At the neck the road crosses at ground level.
  for (let x = a.gateX; x <= b.gateX; x++) {
    assert.ok(map.top[(H / 2) * W + x] > floor || map.top[(H / 2 - 1) * W + x] > floor, 'the neck stands');
  }
  // Water on parts of the floor.
  let floorWater = 0;
  for (let y = 0; y < H; y++) {
    for (let x = a.gateX + 1; x < b.gateX; x++) {
      const i = y * W + x;
      if (map.top[i] < map.mapInfo.ravineFloor && map.cells[i * LEVELS + map.top[i] + 1] === WATER) floorWater++;
    }
  }
  assert.ok(floorWater > 10, `ravine pool tiles: ${floorWater}`);
});

test('ponds and caverns exist; one cavern holds water under a solid roof', () => {
  assert.ok(map.mapInfo.ponds >= 2);
  assert.ok(map.mapInfo.caverns >= 2);
  let hollow = 0, coveredWater = 0;
  for (let t = 0; t < W * H; t++) {
    const base = t * LEVELS;
    for (let z = 1; z < map.top[t]; z++) {
      const m = map.cells[base + z];
      if (m === AIR) hollow++;
      if (m === WATER) coveredWater++;
    }
  }
  assert.ok(hollow > 200, `air cells under the surface: ${hollow}`);
  assert.ok(coveredWater > 10, `water cells under the surface: ${coveredWater}`);
});

test('other sizes: a non-square map in between and the 512 stress map', () => {
  const m = generateMap({ seed: 5, width: 224, height: 176 });
  assert.equal(m.checksum, fullChecksum(m));
  assert.equal(m.mapInfo.mirrorFixes, 0);
  const big = generateMap({ seed: 3, width: 512, height: 512 });
  assert.equal(big.checksum, fullChecksum(big));
  assert.equal(big.mapInfo.mirrorFixes, 0);
  assert.equal(big.cells.length, 512 * 512 * LEVELS);
  assert.throws(() => generateMap({ seed: 1, castles: 3 }));
});
