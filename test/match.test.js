// The match the page starts (src/match.js) and the stand-in bot (src/bots/demo.js): the starter
// scrolls really bring stock in on the generated map, the spawn rule fills both castles, and the
// recorded commands replay to the same state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { W_NONE, RES_WOOD, RES_STONE, RES_FOOD, RESOURCES, DIR_DX, DIR_DY, OBJ_SMELTER, OBJ_STORAGE, TOOL_NONE } from '../src/sim/constants.js';
import { listBuildings } from '../src/sim/roster.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { checkScrollDef } from '../src/sim/scrolls.js';
import { createMatch, buildMatchWorld, starterScrolls, twoLegs, nearestDir, ECONOMY } from '../src/match.js';
import { createDemoBot } from '../src/bots/demo.js';

/** Runs a match with the demo bot playing both players. */
function run(ticks, options = { seed: 1 }) {
  const { world, scrollIds } = createMatch(options);
  const bots = [0, 1].map((p) => createDemoBot({ world, player: p, issue: (c) => applyCommand(world, c) }));
  for (let t = 0; t < ticks; t++) {
    stepWorld(world);
    for (const b of bots) b.afterTick();
  }
  return { world, scrollIds };
}

test('the match starts with six valid starter scrolls per player, the first on the gate, recorded', () => {
  const { world, scrollIds } = createMatch({ seed: 1 });
  assert.equal(world.recording, true);
  assert.equal(world.rules.workerCap, 30);
  for (const c of world.castles) {
    const p = c.owner;
    assert.equal(scrollIds[p].length, 6);
    assert.deepEqual(world.scrolls.filter((s) => s && s.owner === p).map((s) => s.name),
      ['Woodcutter', 'Food gatherer', 'Stone hauler', 'Miner', 'Hut builder', 'Smelter crew']);
    assert.equal(world.gateScroll[p], scrollIds[p][0]);
    for (const def of starterScrolls(world, c)) assert.ok(checkScrollDef(def), def.name);
  }
  // Six creations and one gate per player, all at tick 0.
  assert.equal(world.commandLog.length, 14);
  assert.ok(world.commandLog.every((e) => e.tick === 0));
  // ?workers=N: N in all, half per castle.
  assert.equal(buildMatchWorld({ seed: 1, workers: 200 }).rules.workerCap, 100);
  assert.equal(buildMatchWorld({ seed: 1, workers: 0 }).rules.workerCap, 0);
});

test('after 2,000 ticks both players have more than 20 workers and wood, food and stone in stock; the log replays', () => {
  const { world } = run(2000);
  const ws = world.workers, alive = [0, 0];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE) alive[ws.owner[i]]++;
  for (const p of [0, 1]) {
    assert.ok(alive[p] > 20, `player ${p} has ${alive[p]} workers`);
    for (const r of [RES_WOOD, RES_FOOD, RES_STONE]) {
      assert.ok(world.stock[p * RESOURCES.length + r] > 0, `player ${p} has no ${RESOURCES[r].name}`);
    }
  }
  // The bot's gate changes are in the log too, and a replay on a fresh world agrees.
  assert.ok(world.commandLog.some((e) => e.tick > 0 && e.command.t === 'gate'));
  const log = JSON.parse(JSON.stringify(world.commandLog));
  const replay = replayCommands(buildMatchWorld({ seed: 1 }), log, 2000);
  assert.equal(stateChecksum(replay), stateChecksum(world));
});

test('two straight legs reach any offset exactly', () => {
  for (let dx = -9; dx <= 9; dx++) {
    for (let dy = -9; dy <= 9; dy++) {
      if (dx === 0 && dy === 0) continue;
      const { first, straight, second } = twoLegs(dx, dy);
      // Walk the first leg for `straight` tiles, then the second until the target is passed.
      let x = DIR_DX[first] * straight, y = DIR_DY[first] * straight, hit = x === dx && y === dy;
      for (let k = 0; k < 20 && !hit; k++) { x += DIR_DX[second]; y += DIR_DY[second]; hit = x === dx && y === dy; }
      assert.ok(hit, `${dx}, ${dy}`);
    }
  }
  assert.equal(nearestDir(-1.8, -19.3), 0, 'a little west of north is north');
  assert.equal(nearestDir(7, 7), 3);
});

// ---------------------------------------------------------------------------------------------
// The economy, as the page's match runs it: player 0 untouched, the stand-in bot on player 1.
// ---------------------------------------------------------------------------------------------

test('the economy match starts with ten workers spread over the jobs, a smelter and the start stock', () => {
  const { world, scrollIds } = createMatch({ seed: 1, economy: true });
  assert.equal(world.rules.workerFood, ECONOMY.workerFood);
  assert.deepEqual(Array.from(world.rules.startStock), ECONOMY.startStock);
  for (const c of world.castles) {
    const p = c.owner;
    const followers = scrollIds[p].map((id) => world.scrolls.find((s) => s && s.owner === p && s.id === id).followers);
    assert.deepEqual(followers, ECONOMY.startJobs);
    const smelters = listBuildings(world, p).filter((b) => b.type === OBJ_SMELTER && b.finished);
    assert.equal(smelters.length, 1, 'a finished smelter beside the gate');
    assert.ok(Math.max(Math.abs(smelters[0].x - c.gateX), Math.abs(smelters[0].y - c.gateY)) <= 5);
  }
  // The benchmark's match keeps its old settings: no food cost, no first workers.
  const plain = buildMatchWorld({ seed: 1 });
  assert.equal(plain.rules.workerFood || 0, 0);
  assert.equal(plain.workers.alive, 0);
});

for (const seed of [1, 2, 3]) {
  test(`the economy, seed ${seed}: five untouched minutes grow both castles, bring stock in, make tools and a hut; the log replays`, () => {
    const { world } = createMatch({ seed, economy: true });
    const bot = createDemoBot({ world, player: 1, issue: (c) => applyCommand(world, c) });
    const R = RESOURCES.length, rises = [new Int32Array(R), new Int32Array(R)];
    let prev = world.stock.slice();
    for (let t = 0; t < 6000; t++) {
      stepWorld(world);
      bot.afterTick();
      // Deliveries: a resource's stock going up (food goes down again as workers come out).
      for (let k = 0; k < 2 * R; k++) if (world.stock[k] > prev[k] && t > 0) rises[(k / R) | 0][k % R]++;
      prev = world.stock.slice();
    }
    const ws = world.workers;
    for (const p of [0, 1]) {
      let alive = 0, tools = 0;
      for (let i = 0; i < ws.count; i++) {
        if (ws.state[i] === W_NONE || ws.owner[i] !== p) continue;
        alive++;
        if (ws.toolKind[i] !== TOOL_NONE) tools++;
      }
      assert.ok(alive >= 15 && alive <= 30, `player ${p}: ${alive} workers`);
      for (const r of [RES_WOOD, RES_FOOD, RES_STONE]) assert.ok(rises[p][r] > 3, `player ${p}: no ${RESOURCES[r].name} coming in`);
      assert.ok(tools >= 1, `player ${p}: no tool made`);
      const huts = listBuildings(world, p).filter((b) => b.type === OBJ_STORAGE && b.finished);
      assert.ok(huts.length >= 1, `player ${p}: no storage hut finished`);
    }
    const replay = replayCommands(buildMatchWorld({ seed, economy: true }), JSON.parse(JSON.stringify(world.commandLog)), 6000);
    assert.equal(stateChecksum(replay), stateChecksum(world));
  });
}
