// Determinism and replay: on the generated 160 map with spawning on, a seeded script issues
// dozens of commands over 3,000 ticks (scrolls created, edited, deleted, handed out, gate
// scrolls, quick orders, blasts, and some invalid commands). The live run and replayCommands of
// its log on a fresh world give the same stateChecksum at several ticks, and so do two live runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, W_NONE, W_WALK, IRON_ORE, STONE, SULFUR, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES,
} from '../src/sim/constants.js';
import {
  D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_DROP, D_REPEAT, D_BUILD, D_SMELT, D_MAKE_TOOL,
} from '../src/sim/directive-table.js';
import { isSolid } from '../src/sim/world.js';
import { generateMap } from '../src/sim/mapgen.js';
import { workerHandle } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { createRng, rngInt } from '../src/sim/rng.js';
import { compassDir } from '../src/sim/directives.js';
import { OBJ_PINE, OBJ_LEAF_TREE, OBJ_SITE, TOOL_NONE } from '../src/sim/constants.js';

/** The compass direction from castle c's gate to the middle of the trees near it. */
function forestDir(w, c) {
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < w.objects.count; i++) {
    const t = w.objects.type[i];
    if (t !== OBJ_PINE && t !== OBJ_LEAF_TREE) continue;
    const dx = w.objects.x[i] - c.gateX, dy = w.objects.y[i] - c.gateY;
    if (dx * dx + dy * dy < 900) { sx += dx; sy += dy; n++; }
  }
  return compassDir(0, 0, Math.round(sx / n), Math.round(sy / n), 0);
}

const TICKS = 3000;
const CHECKS = [1000, 2000, 3000];

function freshWorld() {
  const w = generateMap({ seed: 7, width: 160, height: 160 });
  // Milestone 3: workers cost food, and the players start with a stock.
  w.rules = { spawnTicks: 40, workerCap: 60, workerFood: 3, startStock: [120, 60, 10, 400, 0, 4] };
  return w;
}

/** A random but valid step at position k of a list. */
function randomStep(r, k) {
  const pick = rngInt(r, k > 0 ? 11 : 10);
  const ticks = () => 10 + rngInt(r, 300);
  switch (pick) {
    case 0: {
      const kind = rngInt(r, 3);
      return [D_MOVE, rngInt(r, 8), rngInt(r, 2), 0, kind, kind === LIMIT_TICKS ? ticks() : kind === LIMIT_TILES ? 1 + rngInt(r, 30) : 0];
    }
    case 1: return [D_HOME, 0, 0, 0, 0, 0];
    case 2: return [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks()];
    case 3: return [D_COLLECT, rngInt(r, 5), 0, 0, rngInt(r, 3) === 0 ? LIMIT_TICKS : LIMIT_NONE, 0].map((v, j, s) => (j === 5 && s[4] ? ticks() : v));
    case 4: return [D_DIG, rngInt(r, 8), 1 + rngInt(r, 3), [0, IRON_ORE, STONE, SULFUR][rngInt(r, 4)], LIMIT_TILES, 1 + rngInt(r, 12)];
    case 5: return [D_TAKE, rngInt(r, 5), 0, 0, 0, 0];
    case 6: return [D_DROP, rngInt(r, 2), 0, 0, 0, 0];
    case 7: return [D_BUILD, rngInt(r, 2), 0, 0, 0, 0];
    case 8: return rngInt(r, 2) ? [D_SMELT, 0, 0, 0, LIMIT_TICKS, ticks()] : [D_SMELT, 0, 0, 0, 0, 0];
    case 9: return [D_MAKE_TOOL, rngInt(r, 2), 0, 0, 0, 0];
    default: return [D_REPEAT, rngInt(r, k), rngInt(r, 4), 0, 0, 0];
  }
}

function randomList(r, min, max) {
  const n = min + rngInt(r, max - min + 1);
  const list = [];
  for (let k = 0; k < n; k++) list.push(randomStep(r, k));
  return list;
}

function randomScroll(r) {
  return {
    name: `S${rngInt(r, 1000)}`, colour: rngInt(r, 8), custom: rngInt(r, 4) === 0,
    main: randomList(r, 1, 6), stuck: randomList(r, 0, 2), done: randomList(r, 0, 2),
  };
}

/** Live scroll ids and worker handles of player p, read from the world. */
function idsOf(w, p) {
  return w.scrolls.filter((s) => s && s.owner === p).map((s) => s.id);
}
function handlesOf(w, p, r) {
  const ws = w.workers, out = [];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p && rngInt(r, 3) === 0) out.push(workerHandle(w, i));
  return out;
}

/** The seeded script: a command every 50 ticks or so, chosen from the world as it is. */
function runLive() {
  const w = freshWorld();
  w.recording = true;
  const r = createRng(2026);
  const sums = [];
  let accepted = 0, refusedCount = 0;
  // A useful start: a wood round and a mining list for each player, on the gate.
  for (const p of [0, 1]) {
    const east = p === 0 ? 2 : 6;
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Wood', colour: 1, main: [[D_MOVE, forestDir(w, w.castles[p]), 1, 0, 0, 0], [D_COLLECT, 0, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]] } }));
    assert.ok(applyCommand(w, { t: 'gate', p, id: w.lastScrollId }));
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Iron', colour: 3, main: [[D_DIG, east, 1, 0, LIMIT_TILES, 6], [D_DIG, east, 2, IRON_ORE, LIMIT_TILES, 25], [D_COLLECT, 2, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]] } }));
    // Milestone 3: a builder (a storage hut, then a smelter), a smelting crew with tools.
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Builder', colour: 4, main: [[D_TAKE, 0, 0, 0, 0, 0], [D_MOVE, east, 0, 0, LIMIT_TILES, 6], [D_BUILD, 0, 0, 0, 0, 0], [D_TAKE, 1, 0, 0, 0, 0], [D_MOVE, east, 0, 0, LIMIT_TILES, 6], [D_BUILD, 1, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]] } }));
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Smith', colour: 5, main: [[D_MAKE_TOOL, 1, 0, 0, 0, 0], [D_MOVE, east, 0, 0, LIMIT_TILES, 6], [D_SMELT, 0, 0, 0, LIMIT_TICKS, 400], [D_HOME, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]] } }));
  }
  for (let t = 1; t <= TICKS; t++) {
    if (t % 500 === 225) {
      // Malformed on purpose: refused and not logged.
      assert.equal(applyCommand(w, { t: 'assign', p: 0, id: 1, workers: 'all' }), false);
      refusedCount++;
    }
    if (t % 50 === 0) {
      const p = rngInt(r, 2);
      const ids = idsOf(w, p);
      const anyId = ids.length ? ids[rngInt(r, ids.length)] : -1;
      let cmd;
      switch (rngInt(r, 9)) {
        case 0: cmd = { t: 'createScroll', p, scroll: randomScroll(r) }; break;
        case 1: cmd = { t: 'editScroll', p, id: anyId, scroll: randomScroll(r) }; break;
        case 2: case 3: cmd = { t: 'assign', p, id: rngInt(r, 5) === 0 ? -1 : anyId, workers: handlesOf(w, p, r) }; break;
        case 4: cmd = { t: 'gate', p, id: rngInt(r, 4) === 0 ? -1 : anyId }; break;
        case 5: cmd = { t: 'quick', p, order: ['halt', 'resume', 'turn', 'home'][rngInt(r, 4)], workers: handlesOf(w, p, r) }; break;
        case 6: { const x = rngInt(r, 160), y = rngInt(r, 160); cmd = { t: 'blast', x, y, z: w.top[y * 160 + x], radius: 1 + rngInt(r, 4) }; break; }
        case 7: cmd = rngInt(r, 3) === 0 ? { t: 'deleteScroll', p, id: anyId } : { t: 'assign', p, id: anyId, workers: handlesOf(w, p, r) }; break;
        default: cmd = { t: 'createScroll', p, scroll: { ...randomScroll(r), colour: 99 } }; // refused
      }
      if (applyCommand(w, cmd)) accepted++; else refusedCount++;
    }
    stepWorld(w);
    if (CHECKS.includes(w.tick)) sums.push(stateChecksum(w));
  }
  return { w, sums, accepted, refusedCount };
}

test('a seeded script of commands: two live runs and the replay of the log agree at 1,000, 2,000 and 3,000 ticks', () => {
  const a = runLive();
  const b = runLive();
  assert.deepEqual(a.sums, b.sums, 'two live runs');
  assert.ok(a.accepted >= 40, `accepted ${a.accepted}`);
  assert.ok(a.refusedCount >= 3, `refused ${a.refusedCount}`);
  assert.equal(a.w.commandLog.length, a.accepted + 10, 'every accepted command, and only those, in the log');
  const log = JSON.parse(JSON.stringify(a.w.commandLog));
  for (let k = 0; k < CHECKS.length; k++) {
    const r = replayCommands(freshWorld(), log, CHECKS[k]);
    assert.equal(r.tick, CHECKS[k]);
    assert.equal(stateChecksum(r), a.sums[k], `replay to ${CHECKS[k]}`);
  }

  // Things happened: workers came out, work was done, stock went in.
  const w = a.w, ws = w.workers;
  assert.ok(ws.alive > 40, `alive ${ws.alive}`);
  assert.ok(w.stock.some((v) => v > 0), 'something reached a stock');
  assert.ok(w.scrolls.filter(Boolean).length >= 4);
  // The economy of milestone 3 was in play: buildings or sites, tools, food spent on workers.
  let buildings = 0, tools = 0;
  for (let k = 0; k < w.objects.count; k++) if (w.objects.type[k] >= OBJ_SITE) buildings++;
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.toolKind[i] !== TOOL_NONE) tools++;
  assert.ok(buildings > 0, 'buildings');
  assert.ok(tools > 0, 'tools');
  // No live worker inside solid cells, none walking on air.
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    const b0 = (ws.y[i] * w.width + ws.x[i]) * LEVELS;
    const z = ws.z[i];
    assert.ok(!isSolid(w.cells[b0 + z]), `worker ${i} has its feet in a solid cell`);
    if (z + 1 < LEVELS) assert.ok(!isSolid(w.cells[b0 + z + 1]), `worker ${i} has its head in a solid cell`);
    if (ws.state[i] === W_WALK) assert.ok(isSolid(w.cells[b0 + z - 1]), `walking worker ${i} hangs in the air`);
  }
  // Follower counts match the workers.
  for (let s = 0; s < w.scrolls.length; s++) {
    if (!w.scrolls[s]) continue;
    let n = 0;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.scroll[i] === s) n++;
    assert.equal(w.scrolls[s].followers, n, `followers of slot ${s}`);
  }
});
