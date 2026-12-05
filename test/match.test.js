// The match the page starts (src/match.js) and the stand-in bot (src/bots/demo.js), under jobs and
// rounds (PLAN section 2): five workers at the start (four waiting, one farmer), the four
// ready-made jobs written as timed Moves out and the work, wanted numbers by commands, the
// economy growing the castle, and the recorded commands replaying to the same state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { W_NONE, RES_WOOD, RES_STONE, RES_FOOD, RES_IRON_ORE, RESOURCES, DIR_DX, DIR_DY, OBJ_SMELTER, LIMIT_TILES, WANT_UNMANAGED } from '../src/sim/constants.js';
import { ACT_UNLOAD_HOME } from '../src/sim/workers.js';
import { D_HOME, D_DROP, D_REPEAT, D_MOVE } from '../src/sim/directive-table.js';
import { listBuildings } from '../src/sim/roster.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { checkScrollDef } from '../src/sim/scrolls.js';
import { createMatch, buildMatchWorld, starterScrolls, twoLegs, nearestDir, walkTime, ECONOMY } from '../src/match.js';
import { createDemoBot } from '../src/bots/demo.js';

const R = RESOURCES.length;
const JOBS = ['Farmer', 'Woodcutter', 'Stone miner', 'Iron miner'];
const handle = (w, i) => w.workers.gen[i] * 65536 + i;
const players = (w, p) => { const out = []; const ws = w.workers; for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) out.push(i); return out; };

test('the match starts with the four ready-made jobs per player, written as Moves out and the work, recorded', () => {
  const { world, scrollIds } = createMatch({ seed: 1, economy: true });
  assert.equal(world.recording, true);
  assert.equal(world.rules.workerCap, 30);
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
      for (const s of def.main) if (s[0] === D_MOVE && def.name !== 'Iron miner') assert.notEqual(s[4], LIMIT_TILES, `${def.name}: Moves are timed`);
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
  const firstDelivery = [];
  for (let t = 0; t < 3000; t++) {
    stepWorld(world);
    const food = world.stock[RES_FOOD];
    if (t > 0 && food > prev) { deliveries++; if (firstDelivery.length < 2) firstDelivery.push(t); }
    prev = food;
    if (t % 100 === 99) for (const i of players(world, 0)) if (i !== farmer) assert.ok(atHome(i) && ws.idle[i], `tick ${t}: worker ${i} waits at the door`);
  }
  assert.ok(deliveries >= 2, `food came home ${deliveries} times`);
  const now = players(world, 0);
  assert.ok(now.length >= 6, `the castle let out ${now.length - 5} new workers`);
  const replay = replayCommands(buildMatchWorld({ seed: 1, economy: true }), JSON.parse(JSON.stringify(world.commandLog)), 3000);
  assert.equal(stateChecksum(replay), stateChecksum(world));
});

for (const seed of [1, 2, 3]) {
  test(`seed ${seed}: each ready-made job brings its load home at least twice in 3,000 ticks`, () => {
    const { world, scrollIds } = createMatch({ seed, economy: true });
    world.rules.workerCap = 5; // only the five: one on each job (and the farmer)
    const ws = world.workers;
    const waiting = players(world, 0).filter((i) => ws.scroll[i] < 0);
    const on = [1, 2, 3].map((j, k) => { assert.ok(applyCommand(world, { t: 'assign', p: 0, workers: [handle(world, waiting[k])], id: scrollIds[0][j] })); return waiting[k]; });
    const farmer = players(world, 0).find((i) => ws.scroll[i] >= 0 && !on.includes(i));
    const workers = [farmer, ...on], wants = [RES_FOOD, RES_WOOD, RES_STONE, RES_IRON_ORE];
    const loads = [0, 0, 0, 0], was = [0, 0, 0, 0];
    for (let t = 0; t < 3000; t++) {
      stepWorld(world);
      workers.forEach((i, k) => {
        assert.notEqual(ws.state[i], W_NONE, `${JOBS[k]} is alive`);
        const unloading = ws.action[i] === ACT_UNLOAD_HOME;
        if (unloading && !was[k] && ws.loadRes[i] === wants[k] && ws.loadAmount[i] > 0) loads[k]++;
        was[k] = unloading;
      });
    }
    JOBS.forEach((name, k) => assert.ok(loads[k] >= 2, `${name}: ${loads[k]} loads`));
  });
}

for (const seed of [1, 2, 3]) {
  test(`the economy, seed ${seed}: with wanted numbers (2 farmers, 2 woodcutters, 1 stone miner) the castle reaches 12 workers in 6,000 ticks, stock coming in, nobody dead; the log replays`, () => {
    const { world, scrollIds } = createMatch({ seed, economy: true });
    const ids = scrollIds[0];
    assert.ok(applyCommand(world, { t: 'want', p: 0, id: ids[0], n: 2 }));
    assert.ok(applyCommand(world, { t: 'want', p: 0, id: ids[1], n: 2 }));
    assert.ok(applyCommand(world, { t: 'want', p: 0, id: ids[2], n: 1 }));
    const ws = world.workers, rises = new Int32Array(R), deaths = [];
    let prev = world.stock.slice(0, R), liveGen = new Int32Array(0);
    for (let t = 0; t < 6000; t++) {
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
    // The new workers went to the jobs, by share of the wanted numbers.
    const on = (k) => world.scrolls.find((s) => s && s.owner === 0 && s.id === ids[k]).followers;
    assert.ok(on(0) >= 2 && on(1) >= 2 && on(2) >= 1, `farmers ${on(0)}, woodcutters ${on(1)}, stone miners ${on(2)}`);
    const replay = replayCommands(buildMatchWorld({ seed, economy: true }), JSON.parse(JSON.stringify(world.commandLog)), 6000);
    assert.equal(stateChecksum(replay), stateChecksum(world));
  });
}

// ---------------------------------------------------------------------------------------------
// Ten minutes with the stand-in opponent (player 1); player 0 untouched.
// ---------------------------------------------------------------------------------------------

for (const seed of [1, 2, 3]) {
  test(`seed ${seed}: ten minutes; the stand-in opponent sets wanted numbers, grows, posts guards and sends raiders; player 0's farmer goes on; the log replays`, async () => {
    const { GUARDS_FROM, RAID_FROM } = await import('../src/bots/demo.js');
    const { world } = createMatch({ seed, economy: true });
    const bot = createDemoBot({ world, player: 1, issue: (c) => applyCommand(world, c) });
    const rises = new Int32Array(2 * R);
    let prev = world.stock.slice(0, 2 * R);
    for (let t = 0; t < 12000; t++) {
      stepWorld(world);
      bot.afterTick();
      for (let k = 0; k < 2 * R; k++) if (world.stock[k] > prev[k]) rises[k]++;
      prev = world.stock.slice(0, 2 * R);
    }
    assert.ok(players(world, 1).length >= 15, `player 1: ${players(world, 1).length} workers`);
    for (const r of [RES_WOOD, RES_FOOD, RES_STONE]) assert.ok(rises[R + r] > 6, `player 1: no ${RESOURCES[r].name} coming in`);
    assert.ok(rises[RES_FOOD] > 6, 'player 0: its farmer brings food');
    assert.equal(world.over, null, 'the match runs on');
    const log = world.commandLog;
    assert.ok(log.some((e) => e.tick <= 1 && e.command.t === 'want' && e.command.p === 1), 'wanted numbers from the start');
    const guard = log.find((e) => e.command.t === 'createScroll' && e.command.p === 1 && e.command.scroll.name === 'Gate guard');
    assert.ok(guard && guard.tick >= GUARDS_FROM, 'a guard job written after four minutes');
    assert.ok(world.scrolls.find((s) => s && s.owner === 1 && s.name === 'Gate guard').followers >= 1, 'and guards on it');
    const raid = log.find((e) => e.command.t === 'createScroll' && e.command.p === 1 && e.command.scroll.name === 'Raiders');
    assert.ok(raid && raid.tick >= RAID_FROM, 'a raiding party written');
    assert.ok(log.some((e) => e.tick >= RAID_FROM && e.command.t === 'assign' && e.command.p === 1 && e.command.workers.length > 1), 'and sent');
    const replay = replayCommands(buildMatchWorld({ seed, economy: true }), JSON.parse(JSON.stringify(log)), 12000);
    assert.equal(stateChecksum(replay), stateChecksum(world));
  });
}
