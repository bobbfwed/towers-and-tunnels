// The match the page starts (src/match.js), under jobs and rounds (PLAN section 2): five workers
// at the start (four waiting, one farmer), the four ready-made jobs written in tiles (the owner,
// after the first play of 0.1: "Walking/travel/digging distance should all be in tiles, not in
// time"; Collect collects until full, with no time limit), every one of them working on every map
// (tried before the match starts), the economy growing the castle, the recorded commands replaying
// to the same state, and a hand-written job to a rich place further out paying round after round.
// (The match with the bot: test/game.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  W_NONE, RES_WOOD, RES_STONE, RES_FOOD, RES_IRON_ORE, RESOURCES, DIR_DX, DIR_DY, OBJ_SMELTER,
  LIMIT_TILES, LIMIT_NONE, WANT_UNMANAGED, LIMIT_TICKS,
} from '../src/sim/constants.js';
import { ACT_UNLOAD_HOME, spawnWorker, workerHandle } from '../src/sim/workers.js';
import { D_HOME, D_DROP, D_REPEAT, D_MOVE, D_DIG, D_COLLECT } from '../src/sim/directive-table.js';
import { listBuildings } from '../src/sim/roster.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { checkScrollDef } from '../src/sim/scrolls.js';
import { SEED_MAX } from '../src/options.js';
import { createMatch, buildMatchWorld, starterScrolls, twoLegs, nearestDir, walkTime, ECONOMY, DEFAULT_WORKERS_PER_CASTLE } from '../src/match.js';

const R = RESOURCES.length;
const JOBS = ['Farmer', 'Woodcutter', 'Stone miner', 'Iron miner'];
const WANTS = [RES_FOOD, RES_WOOD, RES_STONE, RES_IRON_ORE];
const handle = (w, i) => w.workers.gen[i] * 65536 + i;
const players = (w, p) => { const out = []; const ws = w.workers; for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) out.push(i); return out; };

test('the match starts with the four ready-made jobs per player, written in tiles, recorded', () => {
  const { world, scrollIds } = createMatch({ seed: 1, economy: true });
  assert.equal(world.recording, true);
  assert.equal(world.width, 256, 'the match map is 256 by 256');
  assert.equal(world.rules.workerCap, DEFAULT_WORKERS_PER_CASTLE);
  assert.deepEqual(world.startMessages, []);
  for (const c of world.castles) {
    const p = c.owner;
    assert.equal(scrollIds[p].length, 4);
    const own = world.scrolls.filter((s) => s && s.owner === p);
    assert.deepEqual(own.map((s) => s.name), JOBS);
    // Nothing is managed at the start: wanted numbers are the player's to set.
    assert.ok(own.every((s) => s.want === WANT_UNMANAGED));
    assert.equal(world.gateScroll[p], -1, 'no gate scroll');
    for (const def of starterScrolls(world, c)) {
      assert.ok(checkScrollDef(def), def.name);
      // The way out and the work: Moves first, never a Go home, Drop or Repeat at the end.
      assert.equal(def.main[0][0], D_MOVE, `${def.name} starts with a Move`);
      const last = def.main[def.main.length - 1][0];
      assert.ok(![D_HOME, D_DROP, D_REPEAT].includes(last), `${def.name} ends with the work`);
      for (const s of def.main) {
        if (s[0] === D_MOVE || s[0] === D_DIG) assert.equal(s[4], LIMIT_TILES, `${def.name}: walking and digging in tiles`);
        if (s[0] === D_COLLECT) assert.equal(s[4], LIMIT_NONE, `${def.name}: Collect until full`);
      }
    }
  }
  // Four creations and two assignments (the farmer, and no job for the others) per player, all at tick 0.
  assert.equal(world.commandLog.length, 12);
  assert.ok(world.commandLog.every((e) => e.tick === 0));
  // ?workers=N: N in all, half per castle; without the economy one is wanted on each job.
  assert.equal(buildMatchWorld({ seed: 1, workers: 200 }).rules.workerCap, 100);
  assert.equal(buildMatchWorld({ seed: 1, workers: 0 }).rules.workerCap, 0);
  const plain = createMatch({ seed: 1 }).world;
  assert.ok(plain.scrolls.filter(Boolean).every((s) => s.want === 1));
  assert.equal(plain.workers.alive, 0);
  assert.equal(plain.rules.workerFood || 0, 0);
  // The benchmark's 160 map still makes a match.
  assert.equal(createMatch({ seed: 1, size: 160 }).world.width, 160);
});

test('the ready-made jobs are the same for both castles, turned with each castle\'s door', () => {
  const { world } = createMatch({ seed: 2, economy: true });
  const [a, b] = world.castles.map((c) => starterScrolls(world, c));
  const turn = (world.castles[1].turn - world.castles[0].turn) & 3;
  a.forEach((def, j) => {
    def.main.forEach((s, k) => {
      const t = b[j].main[k];
      if (s[0] === D_MOVE || s[0] === D_DIG) assert.equal(t[1], (s[1] + 2 * turn) & 7);
      else assert.deepEqual(t, s);
      assert.deepEqual(t.slice(2), s.slice(2));
    });
  });
});

test('two straight legs reach any offset exactly; walks in half seconds', () => {
  for (let dx = -9; dx <= 9; dx++) {
    for (let dy = -9; dy <= 9; dy++) {
      if (dx === 0 && dy === 0) continue;
      const { first, straight, second } = twoLegs(dx, dy);
      let x = DIR_DX[first] * straight, y = DIR_DY[first] * straight, hit = x === dx && y === dy;
      for (let k = 0; k < 20 && !hit; k++) { x += DIR_DX[second]; y += DIR_DY[second]; hit = x === dx && y === dy; }
      assert.ok(hit, `${dx}, ${dy}`);
    }
  }
  assert.equal(nearestDir(-1.8, -19.3), 0, 'a little west of north is north');
  assert.equal(nearestDir(7, 7), 3);
  assert.equal(walkTime(3, 2), 30, 'three tiles east: 1.5 s');
  assert.equal(walkTime(5, 1), 70, 'five tiles north-east: 3.5 s');
  assert.equal(walkTime(0, 2), 10, 'at least half a second');
});

test('tick 0: four wait at the door, one farmer; untouched, the farmer brings food, new workers come out and wait, nobody else moves; the log replays', () => {
  const { world, scrollIds } = createMatch({ seed: 1, economy: true });
  assert.deepEqual(Array.from(world.rules.startStock), ECONOMY.startStock);
  const c = world.castles[0], ws = world.workers;
  const atHome = (i) => ws.x[i] === c.gateX && ws.y[i] === c.gateY;
  const first = players(world, 0);
  assert.equal(first.length, 5);
  const farmer = first.find((i) => ws.scroll[i] >= 0);
  assert.equal(world.scrolls[ws.scroll[farmer]].id, scrollIds[0][0], 'the farmer');
  assert.equal(first.filter((i) => ws.scroll[i] < 0 && atHome(i)).length, 4, 'four with no job at the door');
  const smelters = listBuildings(world, 0).filter((b) => b.type === OBJ_SMELTER && b.finished);
  assert.equal(smelters.length, 1, 'the smelter beside the door');
  let deliveries = 0, prev = 0;
  for (let t = 0; t < 3000; t++) {
    stepWorld(world);
    const food = world.stock[RES_FOOD];
    if (t > 0 && food > prev) deliveries++;
    prev = food;
    if (t % 100 === 99) for (const i of players(world, 0)) if (i !== farmer) assert.ok(atHome(i) && ws.idle[i], `tick ${t}: worker ${i} waits at the door`);
  }
  assert.ok(deliveries >= 2, `food came home ${deliveries} times`);
  const now = players(world, 0);
  assert.ok(now.length >= 6, `the castle let out ${now.length - 5} new workers`);
  const replay = replayCommands(buildMatchWorld({ seed: 1, economy: true }), JSON.parse(JSON.stringify(world.commandLog)), 3000);
  assert.equal(stateChecksum(replay), stateChecksum(world));
});

// Section 6 of the map package (the owner played a map where the ready-made stone miners "walked
// back to the castle, but I never saw my stone count go up"): every ready-made job, on seeds 1 to 60
// and twenty seeds spread over the range the page picks from, for both castles: a worker on it
// brings a load of its resource into the stock within its first two rounds.
const SPREAD = Array.from({ length: 20 }, (_, k) => 1 + Math.floor(((k + 0.5) * SEED_MAX) / 20));
test('seeds 1 to 60 and twenty seeds across the page\'s range: every ready-made job of both castles brings a load home within its first two rounds', () => {
  const seeds = [...Array.from({ length: 60 }, (_, k) => k + 1), ...SPREAD];
  const failed = [];
  for (const seed of seeds) {
    const { world } = createMatch({ seed, economy: true });
    assert.deepEqual(world.startMessages, [], `seed ${seed}: no job left out`);
    world.rules.workerCap = 0;
    world.sightOn = false;
    const ws = world.workers, watch = [];
    for (const c of world.castles) {
      const p = c.owner, own = world.scrolls.filter((s) => s && s.owner === p);
      assert.equal(own.length, 4, `seed ${seed}: four jobs`);
      const free = players(world, p);
      own.forEach((s, j) => {
        const i = free[j];
        assert.ok(applyCommand(world, { t: 'assign', p, workers: [handle(world, i)], id: s.id }));
        watch.push({ seed, p, i, gen: ws.gen[i], name: s.name, res: WANTS[JOBS.indexOf(s.name)], ok: false, rounds: 0, was: false, away: false, done: false });
      });
    }
    for (let t = 0; t < 6000; t++) {
      stepWorld(world);
      let open = 0;
      for (const v of watch) {
        if (v.done) continue;
        if (ws.state[v.i] === W_NONE || ws.gen[v.i] !== v.gen) { v.done = true; continue; }
        const unloading = ws.action[v.i] === ACT_UNLOAD_HOME;
        if (unloading && !v.was && ws.loadRes[v.i] === v.res && ws.loadAmount[v.i] > 0) { v.ok = true; v.done = true; continue; }
        v.was = unloading;
        const away = ws.homeWhy[v.i] !== 0;
        if (v.away && !away && ++v.rounds >= 2) { v.done = true; continue; }
        v.away = away;
        open++;
      }
      if (!open) break;
    }
    for (const v of watch) if (!v.ok) failed.push(`seed ${seed}, castle ${v.p}: ${v.name}`);
  }
  assert.deepEqual(failed, []);
});

for (const seed of [1, 2, 3]) {
  test(`the economy, seed ${seed}: with wanted numbers (2 farmers, 2 woodcutters, 1 stone miner) the castle reaches 12 workers in 9,000 ticks, stock coming in, nobody dead; the log replays`, () => {
    const { world, scrollIds } = createMatch({ seed, economy: true });
    const ids = scrollIds[0];
    assert.ok(applyCommand(world, { t: 'want', p: 0, id: ids[0], n: 2 }));
    assert.ok(applyCommand(world, { t: 'want', p: 0, id: ids[1], n: 2 }));
    assert.ok(applyCommand(world, { t: 'want', p: 0, id: ids[2], n: 1 }));
    const ws = world.workers, rises = new Int32Array(R), deaths = [];
    let prev = world.stock.slice(0, R), liveGen = new Int32Array(0);
    for (let t = 0; t < 9000; t++) {
      if (liveGen.length < ws.capacity) liveGen = new Int32Array(ws.capacity);
      for (let i = 0; i < ws.count; i++) liveGen[i] = ws.state[i] === W_NONE || ws.owner[i] !== 0 ? -1 : ws.gen[i];
      stepWorld(world);
      for (let i = 0; i < ws.count; i++) if (liveGen[i] >= 0 && (ws.state[i] === W_NONE || ws.gen[i] !== liveGen[i])) deaths.push(`tick ${t}: worker ${i}`);
      for (let r = 0; r < R; r++) if (t > 0 && world.stock[r] > prev[r]) rises[r]++;
      prev = world.stock.slice(0, R);
    }
    const alive = players(world, 0).length;
    assert.ok(alive >= 12, `${alive} workers`);
    for (const r of [RES_WOOD, RES_FOOD, RES_STONE]) assert.ok(rises[r] > 5, `${RESOURCES[r].name} came in ${rises[r]} times`);
    assert.deepEqual(deaths, [], 'nobody dies');
    const on = (k) => world.scrolls.find((s) => s && s.owner === 0 && s.id === ids[k]).followers;
    assert.ok(on(0) >= 2 && on(1) >= 2 && on(2) >= 1, `farmers ${on(0)}, woodcutters ${on(1)}, stone miners ${on(2)}`);
    const replay = replayCommands(buildMatchWorld({ seed, economy: true }), JSON.parse(JSON.stringify(world.commandLog)), 9000);
    assert.equal(stateChecksum(replay), stateChecksum(world));
  });
}

/**
 * The tiles a worker walks with "Move d, follow path" from node a until it is within one tile of
 * node b (the way a player would find the count with the path preview), on a copy of the roads.
 */
function tilesAlong(world, from, to, d) {
  const w = buildMatchWorld({ seed: world.seed });
  w.sightOn = false;
  const i = spawnWorker(w, 2, from.x, from.y, d);
  applyCommand(w, { t: 'createScroll', p: 2, scroll: { name: '', colour: 0, custom: true, main: [[D_MOVE, d, 1, 0, LIMIT_TILES, 300]] } });
  applyCommand(w, { t: 'assign', p: 2, workers: [workerHandle(w, i)], id: w.lastScrollId });
  const ws = w.workers;
  for (let t = 0; t < 4000; t++) {
    stepWorld(w);
    if (Math.max(Math.abs(ws.x[i] - to.x), Math.abs(ws.y[i] - to.y)) <= 1) return ws.stepTiles[i];
  }
  return -1;
}

// The owner: the ready-made jobs lead to small supplies, "forcing the player to explore and build
// their own scrolls to gather resources further from their castle". A job written by hand to the
// nearest rich wood or quarry at a dead end, as Moves along the road branch by branch (each counted
// in tiles), then a short walk off the road's end and Collect, brings loads home round after round.
test('exploring pays: a hand-written job along the roads to a rich wood or quarry at a dead end brings loads home round after round', () => {
  let done = false;
  for (let seed = 1; seed <= 12 && !done; seed++) {
    const { world } = createMatch({ seed, economy: true });
    const r = world.roads;
    const places = world.supplies.filter((s) => s.kind === 'rich' && s.castle === 0 && s.node >= 0 && (s.res === RES_WOOD || s.res === RES_STONE));
    if (!places.length) continue;
    const c = world.castles[0];
    const home = r.nodes.findIndex((n) => n.kind === 'home' && n.castle === 0);
    // The branches from home to the place's dead end.
    const pathTo = (target) => {
      const prev = new Map([[home, null]]), todo = [home];
      while (todo.length) {
        const j = todo.shift();
        for (const b of r.branches) {
          const o = b.a === j ? b.b : b.b === j ? b.a : -1;
          if (o >= 0 && !prev.has(o)) { prev.set(o, { j, b }); todo.push(o); }
        }
      }
      const out = [];
      for (let j = target; prev.get(j); j = prev.get(j).j) out.unshift({ ...prev.get(j), to: j });
      return out;
    };
    const place = places.sort((p, q) => Math.hypot(p.x - c.gateX, p.y - c.gateY) - Math.hypot(q.x - c.gateX, q.y - c.gateY))[0];
    const steps = [];
    for (const { j, b, to } of pathTo(place.node)) {
      const d = b.a === j ? b.dir : (b.dir + 4) & 7;
      const n = tilesAlong(world, r.nodes[j], r.nodes[to], d);
      assert.ok(n > 0, `seed ${seed}: the branch can be walked`);
      steps.push([D_MOVE, d, 1, 0, LIMIT_TILES, n]);
    }
    const end = r.nodes[place.node], last = steps[steps.length - 1][1];
    const off = Math.max(1, Math.max(Math.abs(place.x - end.x), Math.abs(place.y - end.y)) - 3);
    steps.push([D_MOVE, last, 0, 0, LIMIT_TILES, off]);
    steps.push([D_COLLECT, place.res, 0, 0, LIMIT_NONE, 0]);
    world.rules.workerCap = 0;
    assert.ok(applyCommand(world, { t: 'createScroll', p: 0, scroll: { name: 'Explorer', colour: 4, main: steps } }));
    const ws = world.workers, i = players(world, 0).find((k) => ws.scroll[k] < 0);
    assert.ok(applyCommand(world, { t: 'assign', p: 0, workers: [handle(world, i)], id: world.lastScrollId }));
    let loads = 0, was = false;
    for (let t = 0; t < 12000 && loads < 3; t++) {
      stepWorld(world);
      const u = ws.action[i] === ACT_UNLOAD_HOME;
      if (u && !was && ws.loadRes[i] === place.res && ws.loadAmount[i] > 0) loads++;
      was = u;
    }
    assert.ok(loads >= 3, `seed ${seed}: ${loads} loads from the ${place.place} ${Math.round(Math.hypot(place.x - c.gateX, place.y - c.gateY))} tiles out`);
    done = true;
  }
  assert.ok(done, 'a seed with a rich wood or quarry at a dead end');
});

test('the templates and jobs carry no time limit on Move, Dig or Collect', async () => {
  const { scrollTemplates } = await import('../src/match.js');
  const { world } = createMatch({ seed: 4, economy: true });
  for (const t of scrollTemplates(world, world.castles[0])) {
    for (const s of t.scroll.main) {
      if (s[0] === D_MOVE || s[0] === D_DIG || s[0] === D_COLLECT) assert.notEqual(s[4], LIMIT_TICKS, `${t.name}: no time limit`);
    }
  }
});
