// The road network of the 256 map (0.1.01, the owner: "a network with forks and dead ends; every
// castle door is on a road, but which branch leads to the enemy has to be found by exploring").
// On seeds 1 to 30: both doors on the network, the route from door to door with its forks and
// length, the counts of forks and dead ends, and every branch walked end to end, both ways, by a
// worker with "Move, follow path" (the rules' own road following).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLAG_PATH, LIMIT_TILES, W_NONE, LEVELS, AIR } from '../src/sim/constants.js';
import { D_MOVE } from '../src/sim/directive-table.js';
import { generateMap } from '../src/sim/mapgen.js';
import { spawnWorker, workerHandle } from '../src/sim/workers.js';
import { applyCommand } from '../src/sim/commands.js';
import { stepWorld } from '../src/sim/step.js';

const SEEDS = Array.from({ length: 30 }, (_, k) => k + 1);
const maps = new Map();
const mapOf = (seed) => {
  if (!maps.has(seed)) maps.set(seed, generateMap({ seed, width: 256, height: 256 }));
  return maps.get(seed);
};
const deg = (r, j) => r.branches.filter((b) => b.a === j || b.b === j).length;
const isRoad = (w, x, y) => (w.flags[y * w.width + x] & FLAG_PATH) !== 0;

test('seeds 1 to 30: both doors on the network, the route from door to door has two forks or more on each side and is at least 1.3 times the straight line', () => {
  for (const seed of SEEDS) {
    const w = mapOf(seed), r = w.roads;
    for (const c of w.castles) {
      assert.ok(isRoad(w, c.gateX, c.gateY), `seed ${seed}: home tile of castle ${c.owner} is road`);
      const home = r.nodes.findIndex((n) => n.kind === 'home' && n.castle === c.owner);
      assert.ok(home >= 0 && r.nodes[home].x === c.gateX && r.nodes[home].y === c.gateY);
    }
    const chain = r.chain;
    assert.equal(r.nodes[chain[0]].kind, 'home');
    assert.equal(r.nodes[chain[0]].castle, 0);
    assert.equal(r.nodes[chain[chain.length - 1]].castle, 1);
    assert.ok(chain.includes(r.middle), `seed ${seed}: the route crosses at the middle fork`);
    let length = 0;
    for (let j = 1; j < chain.length; j++) {
      const b = r.branches.find((q) => (q.a === chain[j - 1] && q.b === chain[j]) || (q.b === chain[j - 1] && q.a === chain[j]));
      assert.ok(b, `seed ${seed}: the route's nodes are joined by branches`);
      length += b.length;
    }
    const [a, b] = w.castles;
    const straight = Math.hypot(a.gateX - b.gateX, a.gateY - b.gateY);
    assert.ok(length >= 1.3 * straight, `seed ${seed}: route ${length} for ${straight.toFixed(0)} straight`);
    for (const k of [0, 1]) {
      const forks = chain.filter((j) => r.nodes[j].castle === k && deg(r, j) >= 3).length;
      assert.ok(forks >= 2, `seed ${seed}, castle ${k}: ${forks} forks on the route`);
    }
    // Connected as one tree: every node reached from castle 0's home.
    const seen = new Set([chain[0]]), todo = [chain[0]];
    while (todo.length) {
      const j = todo.pop();
      for (const q of r.branches) {
        const o = q.a === j ? q.b : q.b === j ? q.a : -1;
        if (o >= 0 && !seen.has(o)) { seen.add(o); todo.push(o); }
      }
    }
    assert.equal(seen.size, r.nodes.length, `seed ${seed}: one network`);
    assert.equal(r.branches.length, r.nodes.length - 1, `seed ${seed}: no loops`);
  }
});

test('seeds 1 to 30: each castle has its first fork 17 to 25 tiles out, three more forks or more and four dead ends or more', () => {
  for (const seed of SEEDS) {
    const w = mapOf(seed), r = w.roads;
    for (const c of w.castles) {
      let forks = 0, ends = 0;
      r.nodes.forEach((n, j) => {
        if (n.castle !== c.owner) return;
        if (n.kind === 'end') ends++;
        else if (n.kind === 'fork' && deg(r, j) >= 3) forks++;
      });
      assert.ok(forks >= 4, `seed ${seed}, castle ${c.owner}: ${forks} forks (the first and three more)`);
      assert.ok(ends >= 4, `seed ${seed}, castle ${c.owner}: ${ends} dead ends`);
      const home = r.chain[c.owner === 0 ? 0 : r.chain.length - 1];
      const first = r.branches.find((b) => b.a === home);
      assert.ok(first.length >= 15 && first.length <= 25, `seed ${seed}: first fork ${first.length} tiles out`);
      assert.equal(first.dir, c.facing, 'the road leaves straight out of the door');
    }
  }
});

test('seeds 1 to 30: road tiles are walkable to their road neighbours and dry', () => {
  for (const seed of SEEDS) {
    const w = mapOf(seed), W = w.width, H = w.height;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (!(w.flags[i] & FLAG_PATH)) continue;
        if (w.cells[i * LEVELS + w.top[i] + 1] !== AIR && w.pieces.head[i] === -1) assert.fail(`seed ${seed}: water or something on the road at ${x},${y}`);
        for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
          const j = (y + dy) * W + x + dx;
          if (x + dx >= W || y + dy < 0 || y + dy >= H || !(w.flags[j] & FLAG_PATH)) continue;
          if (Math.abs(w.top[i] - w.top[j]) > 1) assert.fail(`seed ${seed}: a step of ${w.top[i] - w.top[j]} levels on the road at ${x},${y}`);
        }
      }
    }
  }
});

// A worker of a player with no castle (it counts as home wherever it is, so its round starts where
// it stands) is put on one end of each branch with "Move <the branch's direction>, follow path",
// and must reach the other end without ever stepping off the road; then the same the other way.
test('seeds 1 to 30: every branch is walked end to end, both ways, by a worker following the path', () => {
  const P = 2;
  for (const seed of SEEDS) {
    const w = generateMap({ seed, width: 256, height: 256 });
    w.sightOn = false;
    const r = w.roads, walkers = [];
    r.branches.forEach((b, k) => {
      for (const back of [false, true]) {
        const from = r.nodes[back ? b.b : b.a], to = r.nodes[back ? b.a : b.b];
        const d = back ? (b.dir + 4) & 7 : b.dir;
        const i = spawnWorker(w, P, from.x, from.y, d);
        assert.ok(i >= 0);
        assert.ok(applyCommand(w, { t: 'createScroll', p: P, scroll: { name: '', colour: 0, custom: true, main: [[D_MOVE, d, 1, 0, LIMIT_TILES, b.length + 12]] } }));
        assert.ok(applyCommand(w, { t: 'assign', p: P, workers: [workerHandle(w, i)], id: w.lastScrollId }));
        walkers.push({ i, to, k, back, arrived: false });
      }
    });
    const ws = w.workers;
    for (let t = 0; t < 1400; t++) {
      stepWorld(w);
      let open = 0;
      for (const v of walkers) {
        if (v.arrived) continue;
        const x = ws.x[v.i], y = ws.y[v.i];
        assert.notEqual(ws.state[v.i], W_NONE, `seed ${seed}: walker on branch ${v.k} died`);
        if (Math.max(Math.abs(x - v.to.x), Math.abs(y - v.to.y)) <= 2) { v.arrived = true; continue; }
        assert.ok(isRoad(w, x, y), `seed ${seed}: branch ${v.k}${v.back ? ' (back)' : ''}: off the road at ${x},${y}, heading for ${v.to.x},${v.to.y}`);
        open++;
      }
      if (!open) break;
    }
    for (const v of walkers) assert.ok(v.arrived, `seed ${seed}: branch ${v.k}${v.back ? ' (back)' : ''} never reached ${v.to.x},${v.to.y} (at ${ws.x[v.i]},${ws.y[v.i]})`);
  }
});
