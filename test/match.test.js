// The match the page starts (src/match.js) and the stand-in bot (src/bots/demo.js): the starter
// scrolls really bring stock in on the generated map, the spawn rule fills both castles, and the
// recorded commands replay to the same state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { W_NONE, RES_WOOD, RES_STONE, RES_FOOD, RESOURCES, DIR_DX, DIR_DY, OBJ_SMELTER, OBJ_STORAGE, TOOL_NONE, TIER_IRON, LEVELS, WALL_STONE, WALL_WOOD } from '../src/sim/constants.js';
import { ACT_DROP } from '../src/sim/workers.js';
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
  // Deliveries: how often each player's stock of each resource went up.
  const R = RESOURCES.length, rises = new Int32Array(2 * R);
  let prev = world.stock.slice();
  for (let t = 0; t < ticks; t++) {
    stepWorld(world);
    for (const b of bots) b.afterTick();
    for (let k = 0; k < 2 * R; k++) if (world.stock[k] > prev[k]) rises[k]++;
    prev = world.stock.slice();
  }
  return { world, scrollIds, rises };
}

test('the match starts with ten valid starter scrolls per player, the first on the gate, recorded', () => {
  const { world, scrollIds } = createMatch({ seed: 1 });
  assert.equal(world.recording, true);
  assert.equal(world.rules.workerCap, 30);
  for (const c of world.castles) {
    const p = c.owner;
    assert.equal(scrollIds[p].length, 10);
    assert.deepEqual(world.scrolls.filter((s) => s && s.owner === p).map((s) => s.name),
      ['Woodcutter', 'Food gatherer', 'Stone hauler', 'Miner', 'Hut builder', 'Smelter crew', 'Wall mender', 'Moat digger', 'Gate guard', 'Siege crew']);
    assert.equal(world.gateScroll[p], scrollIds[p][0]);
    for (const def of starterScrolls(world, c)) assert.ok(checkScrollDef(def), def.name);
  }
  // Ten creations and one gate per player, all at tick 0.
  assert.equal(world.commandLog.length, 22);
  assert.ok(world.commandLog.every((e) => e.tick === 0));
  // ?workers=N: N in all, half per castle.
  assert.equal(buildMatchWorld({ seed: 1, workers: 200 }).rules.workerCap, 100);
  assert.equal(buildMatchWorld({ seed: 1, workers: 0 }).rules.workerCap, 0);
});

test('after 2,000 ticks both players have more than 20 workers and wood, food and stone coming in; the log replays', () => {
  const { world, rises } = run(2000);
  const ws = world.workers, alive = [0, 0];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE) alive[ws.owner[i]]++;
  for (const p of [0, 1]) {
    assert.ok(alive[p] > 20, `player ${p} has ${alive[p]} workers`);
    for (const r of [RES_WOOD, RES_FOOD, RES_STONE]) {
      // Wood is also spent (huts, axes), so what counts is that it keeps coming in.
      assert.ok(rises[p * RESOURCES.length + r] > 3, `player ${p}: no ${RESOURCES[r].name} coming in`);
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
    assert.deepEqual(followers.slice(0, ECONOMY.startJobs.length), ECONOMY.startJobs);
    assert.deepEqual(followers.slice(ECONOMY.startJobs.length), [0, 0, 0, 0], 'nobody on the wall mender, the moat digger, the gate guard and the siege crew');
    const smelters = listBuildings(world, p).filter((b) => b.type === OBJ_SMELTER && b.finished);
    // Milestone 4: the map generator puts one beside each gate; the match adds none of its own.
    assert.equal(smelters.length, 1, 'a finished smelter beside the gate');
    for (const sm of smelters) assert.ok(Math.max(Math.abs(sm.x - c.gateX), Math.abs(sm.y - c.gateY)) <= 5);
  }
  // The benchmark's match keeps its old settings: no food cost, no first workers.
  const plain = buildMatchWorld({ seed: 1 });
  assert.equal(plain.rules.workerFood || 0, 0);
  assert.equal(plain.workers.alive, 0);
});

for (const seed of [1, 2, 3]) {
  test(`the economy, seed ${seed}: five untouched minutes grow both castles, bring stock in, make tools and a hut, nobody dies or is stuck against a wall; the log replays`, () => {
    const { world } = createMatch({ seed, economy: true });
    const bot = createDemoBot({ world, player: 1, issue: (c) => applyCommand(world, c) });
    const R = RESOURCES.length, rises = [new Int32Array(R), new Int32Array(R)];
    let prev = world.stock.slice();
    const hutDrops = [0, 0], ironTools = [0, 0];
    const o = world.objects, wk = world.workers;
    // Milestone 4: nobody dies, and nobody is stuck or pacing against a castle wall (a piece's
    // cell beside its feet or head), looked at every 100 ticks.
    const deaths = [], against = [];
    let liveGen = new Int32Array(0);
    const nextToWall = (i) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (let dz = 0; dz <= 1; dz++) {
        const x = wk.x[i] + dx, y = wk.y[i] + dy;
        if (x < 0 || y < 0 || x >= world.width || y >= world.height) continue;
        const m = world.cells[(y * world.width + x) * LEVELS + wk.z[i] + dz];
        if (m === WALL_STONE || m === WALL_WOOD) return true;
      }
      return false;
    };
    for (let t = 0; t < 6000; t++) {
      if (liveGen.length < wk.capacity) liveGen = new Int32Array(wk.capacity);
      for (let i = 0; i < wk.count; i++) liveGen[i] = wk.state[i] === W_NONE ? -1 : wk.gen[i];
      stepWorld(world);
      bot.afterTick();
      for (let i = 0; i < wk.count; i++) if (liveGen[i] >= 0 && (wk.state[i] === W_NONE || wk.gen[i] !== liveGen[i])) deaths.push(`tick ${t}: worker ${i}`);
      if (t % 100 === 99) for (let i = 0; i < wk.count; i++) {
        if (wk.state[i] !== W_NONE && (wk.stuckTimer[i] > 0 || wk.pacing[i] > 0) && nextToWall(i)) against.push(`tick ${t}: worker ${i} of player ${wk.owner[i]} at ${wk.x[i]}, ${wk.y[i]}`);
      }
      // Loads put into a storage hut (the starter woodcutters use the one the hut builder puts up),
      // and iron tools (the smelter crew starts late, so there is none in the first five minutes).
      for (let i = 0; i < wk.count; i++) {
        if (wk.state[i] === W_NONE) continue;
        if (wk.toolKind[i] !== TOOL_NONE && wk.toolTier[i] === TIER_IRON) ironTools[wk.owner[i]]++;
        if (wk.action[i] !== ACT_DROP || wk.actTimer[i] !== 1) continue;
        for (let k = 0; k < o.count; k++) if (o.type[k] === OBJ_STORAGE && o.variant[k] === wk.owner[i] && Math.abs(o.x[k] - wk.x[i]) <= 2 && Math.abs(o.y[k] - wk.y[i]) <= 2) { hutDrops[wk.owner[i]]++; break; }
      }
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
      assert.ok(hutDrops[p] >= 10, `player ${p}: the hut is not used (${hutDrops[p]} loads)`);
      assert.equal(ironTools[p], 0, `player ${p}: an iron tool in the first five minutes`);
    }
    assert.deepEqual(deaths, [], 'no worker dies');
    assert.deepEqual(against, [], 'no worker stuck against a castle wall');
    const replay = replayCommands(buildMatchWorld({ seed, economy: true }), JSON.parse(JSON.stringify(world.commandLog)), 6000);
    assert.equal(stateChecksum(replay), stateChecksum(world));
  });
}

test('the wall mender mends a damaged door with wood and a damaged wall section with stone', async () => {
  const { damagePiece } = await import('../src/sim/pieces.js');
  const { PIECE_WALL } = await import('../src/sim/constants.js');
  const { world, scrollIds } = createMatch({ seed: 1, economy: true });
  const c = world.castles[0], pc = world.pieces;
  // The door, and the wall section of the front nearest the gate.
  let wall = -1;
  for (let s = 0; s < pc.count; s++) {
    if (pc.castle[s] !== 0 || pc.kind[s] !== PIECE_WALL || pc.x[s] !== c.x + 7) continue;
    if (wall < 0 || Math.abs(pc.y[s] - c.y) < Math.abs(pc.y[wall] - c.y)) wall = s;
  }
  damagePiece(world, c.door, 200);
  damagePiece(world, wall, 150);
  // Two of the first workers (still at the gate at tick 0) get the Wall mender.
  const ws = world.workers, first = [];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === 0) first.push(i);
  assert.ok(applyCommand(world, { t: 'assign', p: 0, workers: first.slice(0, 2).map((i) => ws.gen[i] * 65536 + i), id: scrollIds[0][6] }));
  for (let t = 0; t < 2400 && (pc.health[c.door] < pc.full[c.door] || pc.health[wall] < pc.full[wall]); t++) stepWorld(world);
  assert.equal(pc.health[c.door], pc.full[c.door], 'the door is mended');
  assert.equal(pc.health[wall], pc.full[wall], 'the wall section is mended');
});

// ---------------------------------------------------------------------------------------------
// Milestone 5: ten untouched minutes, with the stand-in opponent's guards and raiders.
// ---------------------------------------------------------------------------------------------

for (const seed of [1, 2, 3]) {
  test(`the economy, seed ${seed}: ten untouched minutes still grow player 0's castle; the stand-in opponent posts guards and sends raiders; the log replays`, async () => {
    const { GUARDS_FROM, RAID_FROM } = await import('../src/bots/demo.js');
    const { world } = createMatch({ seed, economy: true });
    const bot = createDemoBot({ world, player: 1, issue: (c) => applyCommand(world, c) });
    const R = RESOURCES.length, rises = new Int32Array(R);
    let prev = world.stock.slice(0, R);
    for (let t = 0; t < 12000; t++) {
      stepWorld(world);
      bot.afterTick();
      for (let r = 0; r < R; r++) if (world.stock[r] > prev[r]) rises[r]++;
      prev = world.stock.slice(0, R);
    }
    let alive = 0;
    const ws = world.workers;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === 0) alive++;
    // (The raiders may kill a few at the gate: on seed 2 they kill nine and break the door.)
    assert.ok(alive >= 15, `player 0: ${alive} workers after ten minutes`);
    for (const r of [RES_WOOD, RES_FOOD, RES_STONE]) assert.ok(rises[r] > 6, `player 0: no ${RESOURCES[r].name} coming in`);
    assert.equal(world.over, null, 'the match runs on');
    // The opponent's commands: guards from about four minutes, a party from about eight.
    const log = world.commandLog;
    assert.ok(log.some((e) => e.tick >= GUARDS_FROM && e.command.t === 'assign' && e.command.p === 1), 'gate guards handed out');
    const raid = log.find((e) => e.command.t === 'createScroll' && e.command.p === 1 && e.command.scroll.name === 'Raiders');
    assert.ok(raid && raid.tick >= RAID_FROM, 'a raiding party written');
    assert.ok(log.some((e) => e.tick >= RAID_FROM && e.command.t === 'assign' && e.command.p === 1 && e.command.workers.length > 1), 'and sent');
    const replay = replayCommands(buildMatchWorld({ seed, economy: true }), JSON.parse(JSON.stringify(log)), 12000);
    assert.equal(stateChecksum(replay), stateChecksum(world));
  });
}
