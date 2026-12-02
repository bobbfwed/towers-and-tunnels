// Node benchmark of the simulation core: map generation, setCell, blasts, stepping workers,
// (milestone 4) castles of pieces under work and bombardment, and (milestone 5a) fighting.
// Prints plain lines with the best time of a few runs (for workers: the average and the worst
// tick) and the final checksum of each run, so two machines can compare both speed and results
// (the checksums must be equal everywhere).
//
// Usage: node tools/perf/sim-bench.mjs

import { generateMap } from '../../src/sim/mapgen.js';
import { setCell, cloneWorld } from '../../src/sim/world.js';
import { blast } from '../../src/sim/blast.js';
import { spawnWorker, setWorkerDig } from '../../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../../src/sim/step.js';
import { markKnown } from '../../src/sim/known.js';
import { createRng, rngInt } from '../../src/sim/rng.js';
import {
  LEVELS, AIR, DIRT, ROCK, DIG_DOWN, DIG_LEVEL, W_DIG, IRON_ORE, OBJ_PINE, OBJ_LEAF_TREE, RES_WOOD,
  RES_IRON_ORE, RESOURCES, LIMIT_TILES, LIMIT_TICKS, TOOL_AXE, TOOL_SHOVEL, BUILD_STORAGE,
  BUILD_SMELTER, OBJ_SITE, PATH_WEAR, RES_STONE, WATER, REPAIR_WALLS, DEFENCE_PALISADE,
} from '../../src/sim/constants.js';
import { pieceSupported } from '../../src/sim/pieces.js';
import { applyCommand } from '../../src/sim/commands.js';
import { compassDir } from '../../src/sim/directives.js';
import {
  D_MOVE, D_HOME, D_COLLECT, D_DIG, D_DROP, D_REPEAT, D_TAKE, D_BUILD, D_SMELT, D_MAKE_TOOL,
  D_DEFEND, D_REINFORCE, D_REBUILD, D_MOAT, D_MAKE_WEAPON, D_FIGHT,
} from '../../src/sim/directive-table.js';
import { WEAPON_SPEAR } from '../../src/sim/constants.js';

/** Runs fn `runs` times (after one warm-up) and returns the best time and the last result. */
function best(runs, fn) {
  let result = fn();
  let fastest = Infinity;
  for (let k = 0; k < runs; k++) {
    const t0 = performance.now();
    result = fn();
    fastest = Math.min(fastest, performance.now() - t0);
  }
  return { ms: fastest, result };
}

const line = (label, ms, extra = '') => console.log(`${label.padEnd(34)} ${ms.toFixed(1).padStart(8)} ms${extra}`);

console.log(`Simulation benchmark, Node ${process.version}, best of several runs`);

const gen160 = best(5, () => generateMap({ seed: 1, width: 160, height: 160 }));
line('generate 160 x 160 map', gen160.ms, `   checksum ${gen160.result.checksum}`);
const gen512 = best(3, () => generateMap({ seed: 1, width: 512, height: 512 }));
line('generate 512 x 512 map', gen512.ms, `   checksum ${gen512.result.checksum}`);

const mb = (bytes) => (bytes / 1048576).toFixed(2);
console.log(`cells memory, 160 map               ${mb(gen160.result.cells.byteLength)} MB`);
console.log(`cells memory, 512 map               ${mb(gen512.result.cells.byteLength)} MB`);

// One million setCell calls at seeded places on the 160 map, mixing digging and filling.
// Places are made beforehand so only setCell is timed. Each run starts from a fresh copy.
const CALLS = 1_000_000;
const base = gen160.result;
const xs = new Uint16Array(CALLS), ys = new Uint16Array(CALLS), zs = new Uint8Array(CALLS);
const ms = new Uint8Array(CALLS);
const r = createRng(2024);
const mats = [AIR, AIR, DIRT, ROCK];
for (let k = 0; k < CALLS; k++) {
  xs[k] = rngInt(r, base.width);
  ys[k] = rngInt(r, base.height);
  zs[k] = 1 + rngInt(r, LEVELS - 1);
  ms[k] = mats[rngInt(r, mats.length)];
}
const sets = best(3, () => {
  const w = cloneWorld(base);
  for (let k = 0; k < CALLS; k++) setCell(w, xs[k], ys[k], zs[k], ms[k]);
  return w;
});
line('1,000,000 setCell calls (160 map)', sets.ms, `   checksum ${sets.result.checksum}`);

// 1,000 blasts of radius 4 at seeded places on the surface of the 160 map.
const BLASTS = 1000;
const bx = new Uint16Array(BLASTS), by = new Uint16Array(BLASTS);
for (let k = 0; k < BLASTS; k++) { bx[k] = rngInt(r, base.width); by[k] = rngInt(r, base.height); }
let removed = 0;
const blasts = best(3, () => {
  const w = cloneWorld(base);
  removed = 0;
  for (let k = 0; k < BLASTS; k++) {
    removed += blast(w, bx[k], by[k], w.top[by[k] * w.width + bx[k]], 4);
  }
  return w;
});
line('1,000 blasts of radius 4 (160 map)', blasts.ms, `   checksum ${blasts.result.checksum}, ${removed} cells removed`);

// Workers: stepWorld with a constant number of workers. They start at the castle gates with
// seeded directions; whenever some die, as many new ones come out of a gate, so the number
// stays the same. That respawning belongs to this benchmark, not to the simulation. Only
// stepWorld is timed; the average is over all ticks, the worst is the slowest single tick.
// With `diggerEvery` = n, every n-th worker let out is a digger with a seeded mode, set at spawn
// (with 8: 100 of 800 at the start, and the same share of the replacements).
const TICKS = 2000;
function workerRun(world, count, diggerEvery = 0) {
  const rr = createRng(77);
  const gates = world.castles;
  let next = 0;
  const topUp = () => {
    while (world.workers.alive < count) {
      const c = gates[next % gates.length];
      const i = spawnWorker(world, c.owner, c.gateX, c.gateY, rngInt(rr, 8));
      if (diggerEvery > 0 && next % diggerEvery === 0) setWorkerDig(world, i, DIG_DOWN + rngInt(rr, 3));
      next++;
    }
  };
  topUp();
  let total = 0, worst = 0, digging = 0, marks = 0;
  const knownAt = new Uint32Array(world.workers.capacity);
  for (let t = 0; t < TICKS; t++) {
    const ws = world.workers;
    // Outside the timing: remember where each worker last marked from, to count new marks.
    if (knownAt.length >= ws.count) knownAt.set(ws.knownAt.subarray(0, ws.count));
    const t0 = performance.now();
    stepWorld(world);
    const dt = performance.now() - t0;
    total += dt;
    if (dt > worst) worst = dt;
    const wsAfter = world.workers;
    for (let i = 0; i < wsAfter.count && i < knownAt.length; i++) {
      if (wsAfter.knownAt[i] !== knownAt[i] && wsAfter.state[i] !== 0) marks++;
      if (wsAfter.state[i] === W_DIG) digging++;
    }
    topUp();
  }
  return {
    avg: total / TICKS, worst, spawned: next, sum: stateChecksum(world),
    digging: digging / TICKS, marks: marks / TICKS,
  };
}
const ms3 = (v) => v.toFixed(3).padStart(8);
for (const [map, count, every] of [[gen160.result, 200, 0], [gen160.result, 800, 0],
  [gen512.result, 800, 0], [gen160.result, 800, 8]]) {
  const res = workerRun(cloneWorld(map), count, every);
  const label = `stepWorld, ${count} workers (${map.width} map)` + (every ? ', 1 in 8 digs' : '');
  console.log(`${label.padEnd(34)} ${ms3(res.avg)} ms average, worst ${res.worst.toFixed(3)} ms, ` +
    `${res.spawned} spawned in ${TICKS} ticks, state checksum ${res.sum}`);
  if (every) {
    console.log(`  of which digging (state W_DIG) on average: ${res.digging.toFixed(1)} workers; ` +
      `knowledge marks per tick: ${res.marks.toFixed(1)}`);
  }
}

// Workers with brains: the 160 map with the gates letting workers out (cap 400 per castle), and
// two scrolls per player handed out by commands: a wood round (Move toward the forest following
// the road, Collect wood, Go home, Drop, Repeat) and a mining list (Dig down 12 tiles, Dig level
// until iron ore, Collect iron ore, Go home, Drop, Repeat). The gate scroll alternates between
// the two at every spawn, so about half the workers do each. Only stepWorld is timed. Run once
// with the default spawning rate (every 40 ticks: about 75 workers per castle after 3,000
// ticks) and once letting one out every 4 ticks (the cap of 400 per castle is reached).
const BRAIN_TICKS = 3000;
function forestDir(world, c) {
  let sx = 0, sy = 0, n = 0;
  const o = world.objects;
  for (let k = 0; k < o.count; k++) {
    if (o.type[k] !== OBJ_PINE && o.type[k] !== OBJ_LEAF_TREE) continue;
    const dx = o.x[k] - c.gateX, dy = o.y[k] - c.gateY;
    if (dx * dx + dy * dy < 900) { sx += dx; sy += dy; n++; }
  }
  // The nearest of the 8 directions by angle (as the page's starter woodcutters choose), not
  // compassDir, which goes diagonal whenever the east-west offset is not exactly 0: with the wood a
  // few tiles east of the gate (milestone 4) that walk would pass the forest by.
  const ax = Math.abs(sx), ay = Math.abs(sy);
  const ux = ax * 5 < ay * 2 ? 0 : Math.sign(sx), uy = ay * 5 < ax * 2 ? 0 : Math.sign(sy);
  return compassDir(0, 0, ux, uy, 0);
}
function brainRun(map, spawnTicks) {
  const world = cloneWorld(map);
  world.rules = { spawnTicks, workerCap: 400 };
  const ids = [];
  for (const c of world.castles) {
    const away = compassDir(c.x, c.y, c.gateX, c.gateY, 2);
    applyCommand(world, { t: 'createScroll', p: c.owner, scroll: { name: 'Wood round', colour: 1, main: [
      [D_MOVE, forestDir(world, c), 1, 0, 0, 0], [D_COLLECT, RES_WOOD, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0],
      [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]] } });
    const wood = world.lastScrollId;
    applyCommand(world, { t: 'createScroll', p: c.owner, scroll: { name: 'Iron mine', colour: 3, main: [
      [D_DIG, away, DIG_DOWN, 0, LIMIT_TILES, 12], [D_DIG, away, DIG_LEVEL, IRON_ORE, LIMIT_TILES, 30],
      [D_COLLECT, RES_IRON_ORE, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0],
      [D_REPEAT, 0, 0, 0, 0, 0]] } });
    ids.push([c.owner, wood, world.lastScrollId]);
  }
  let total = 0, worst = 0;
  for (let t = 1; t <= BRAIN_TICKS; t++) {
    if (t % spawnTicks === 0) {
      for (const [p, wood, iron] of ids) applyCommand(world, { t: 'gate', p, id: (t / spawnTicks) % 2 ? wood : iron });
    }
    const t0 = performance.now();
    stepWorld(world);
    const dt = performance.now() - t0;
    total += dt;
    if (dt > worst) worst = dt;
  }
  const stock = (p) => RESOURCES.map((r, k) => `${r.name} ${world.stock[p * RESOURCES.length + k]}`).join(', ');
  console.log(`${`stepWorld, brains, spawn every ${spawnTicks}`.padEnd(34)} ${ms3(total / BRAIN_TICKS)} ms average, worst ${worst.toFixed(3)} ms, ` +
    `${world.workers.alive} workers at the end, state checksum ${stateChecksum(world)}`);
  console.log(`  final stock: player 0: ${stock(0)}; player 1: ${stock(1)}`);
}
brainRun(gen160.result, 40);
brainRun(gen160.result, 4);

// The economy of milestone 3: the 160 map, 400 workers per castle (one let out every 4 ticks),
// each costing 2 food from a generous start stock, and four scrolls per player that use every
// directive: a wood round that makes an axe first, a storage builder, a miner (with a shovel)
// and a smelting crew that builds its smelter. The gate scroll cycles through the four.
function economyRun(map) {
  const world = cloneWorld(map);
  world.rules = { spawnTicks: 4, workerCap: 400, workerFood: 2, startStock: [400, 200, 40, 2000, 0, 10] };
  const ids = [];
  for (const c of world.castles) {
    const away = compassDir(c.x, c.y, c.gateX, c.gateY, 2);
    const side = (away + 2) & 7;
    const make = (name, main) => {
      applyCommand(world, { t: 'createScroll', p: c.owner, scroll: { name, colour: 0, main } });
      return world.lastScrollId;
    };
    ids.push([c.owner, [
      make('Wood round', [[D_MAKE_TOOL, TOOL_AXE, 0, 0, 0, 0], [D_MOVE, forestDir(world, c), 1, 0, 0, 0],
        [D_COLLECT, RES_WOOD, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]]),
      make('Hut builder', [[D_TAKE, RES_WOOD, 0, 0, 0, 0], [D_MOVE, side, 0, 0, LIMIT_TILES, 12],
        [D_BUILD, BUILD_STORAGE, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]]),
      make('Miner', [[D_MAKE_TOOL, TOOL_SHOVEL, 0, 0, 0, 0], [D_DIG, away, DIG_DOWN, 0, LIMIT_TILES, 12],
        [D_DIG, away, DIG_LEVEL, IRON_ORE, LIMIT_TILES, 30], [D_COLLECT, RES_IRON_ORE, 0, 0, 0, 0],
        [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]]),
      make('Smelter crew', [[D_TAKE, RES_STONE, 0, 0, 0, 0], [D_MOVE, (side + 4) & 7, 0, 0, LIMIT_TILES, 8],
        [D_BUILD, BUILD_SMELTER, 0, 0, 0, 0], [D_TAKE, RES_WOOD, 0, 0, 0, 0], [D_MOVE, (side + 4) & 7, 0, 0, LIMIT_TILES, 8],
        [D_BUILD, BUILD_SMELTER, 0, 0, 0, 0], [D_SMELT, 0, 0, 0, LIMIT_TICKS, 600], [D_HOME, 0, 0, 0, 0, 0],
        [D_REPEAT, 0, 0, 0, 0, 0]]),
    ]]);
  }
  let total = 0, worst = 0;
  for (let t = 1; t <= BRAIN_TICKS; t++) {
    if (t % 4 === 0) for (const [p, list] of ids) applyCommand(world, { t: 'gate', p, id: list[(t / 4) % 4] });
    const t0 = performance.now();
    stepWorld(world);
    const dt = performance.now() - t0;
    total += dt;
    if (dt > worst) worst = dt;
  }
  const o = world.objects;
  let finished = 0, sites = 0, worn = 0;
  for (let k = 0; k < o.count; k++) {
    if (o.type[k] === OBJ_SITE) sites++;
    else if (o.type[k] > OBJ_SITE) finished++;
  }
  for (let t = 0; t < world.wear.length; t++) if (world.wear[t] >= PATH_WEAR) worn++;
  const stock = (p) => RESOURCES.map((r, k) => `${r.name} ${world.stock[p * RESOURCES.length + k]}`).join(', ');
  console.log(`${'stepWorld, economy, 400 a castle'.padEnd(34)} ${ms3(total / BRAIN_TICKS)} ms average, worst ${worst.toFixed(3)} ms, ` +
    `${world.workers.alive} workers at the end, state checksum ${stateChecksum(world)}`);
  console.log(`  final stock: player 0: ${stock(0)}; player 1: ${stock(1)}`);
  console.log(`  buildings finished ${finished}, sites unfinished ${sites}, tiles worn into path ${worn}`);
}
economyRun(gen160.result);

// Milestone 4, the castles: the 160 map with its castles, 400 workers per castle (one let out
// every 4 ticks) on scrolls that use the new directives, and a blast of radius 2 to 4 on a random
// standing castle piece every 100 ticks (seeded). The gate scroll cycles through: a mason (Take
// stone, in through the door, Reinforce castle, Take stone, Rebuild damage walls), a fencer (Take wood, walk out, Build defence and Dig
// moat along a line, repeat) and a wood round to keep wood coming in. Prints the time per tick,
// the pieces standing and broken at the end and the final checksum, then the time of one full
// support check of every piece.
function castleRun(map) {
  const world = cloneWorld(map);
  world.rules = { spawnTicks: 4, workerCap: 400, workerFood: 0, startStock: [2000, 2000, 0, 0, 0, 0] };
  const rb = createRng(4242);
  const ids = [];
  for (const c of world.castles) {
    const away = compassDir(c.x, c.y, c.gateX, c.gateY, 2);
    const back = (away + 4) & 7, side = (away + 2) & 7, other = (away + 6) & 7;
    const make = (name, main) => {
      applyCommand(world, { t: 'createScroll', p: c.owner, scroll: { name, colour: 0, main } });
      return world.lastScrollId;
    };
    ids.push([c.owner, [
      make('Mason', [[D_TAKE, RES_STONE, 0, 0, 0, 0], [D_MOVE, back, 0, 0, LIMIT_TILES, 6],
        [D_REINFORCE, 0, 0, 0, LIMIT_TICKS, 400], [D_TAKE, RES_STONE, 0, 0, 0, 0],
        [D_REBUILD, REPAIR_WALLS, 0, 0, LIMIT_TICKS, 400], [D_HOME, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]]),
      make('Fencer', [[D_TAKE, RES_WOOD, 0, 0, 0, 0], [D_MOVE, away, 0, 0, LIMIT_TILES, 4],
        [D_MOVE, side, 0, 0, LIMIT_TILES, 1], [D_DEFEND, DEFENCE_PALISADE, 0, 0, LIMIT_TICKS, 200],
        [D_MOVE, other, 0, 0, LIMIT_TILES, 1], [D_MOAT, 0, 0, 0, LIMIT_TICKS, 200], [D_HOME, 0, 0, 0, 0, 0],
        [D_REPEAT, 0, 0, 0, 0, 0]]),
      make('Wood round', [[D_MOVE, forestDir(world, c), 1, 0, 0, 0], [D_COLLECT, RES_WOOD, 0, 0, 0, 0],
        [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]]),
    ]]);
  }
  let total = 0, worst = 0, blasts = 0;
  for (let t = 1; t <= BRAIN_TICKS; t++) {
    if (t % 4 === 0) for (const [p, list] of ids) applyCommand(world, { t: 'gate', p, id: list[(t / 4) % 3] });
    if (t % 100 === 0) {
      const pc = world.pieces, live = [];
      for (let s = 0; s < pc.count; s++) if (pc.state[s] === 1) live.push(s);
      if (live.length) {
        const s = live[rngInt(rb, live.length)];
        blasts++;
        applyCommand(world, { t: 'blast', x: pc.x[s] + rngInt(rb, pc.sx[s]), y: pc.y[s] + rngInt(rb, pc.sy[s]),
          z: pc.z[s] + rngInt(rb, pc.sz[s]), radius: 2 + rngInt(rb, 3) });
      }
    }
    const t0 = performance.now();
    stepWorld(world);
    const dt = performance.now() - t0;
    total += dt;
    if (dt > worst) worst = dt;
  }
  const pc = world.pieces;
  let standing = 0, falling = 0, byWorkers = 0, ruins = 0, water = 0;
  for (let s = 0; s < pc.count; s++) {
    if (pc.state[s] === 1) { standing++; if (pc.castle[s] === 255) byWorkers++; } else if (pc.state[s] === 2) falling++;
  }
  for (let r = 0; r < world.ruins.count; r++) ruins += world.ruins.used[r];
  for (let k = 0; k < world.cells.length; k++) if (world.cells[k] === WATER) water++;
  console.log(`${'stepWorld, castles, 400 a castle'.padEnd(34)} ${ms3(total / BRAIN_TICKS)} ms average, worst ${worst.toFixed(3)} ms, ` +
    `${world.workers.alive} workers at the end, state checksum ${stateChecksum(world)}`);
  const caps = world.castles.map((c) => `${c.keepStone} stone in keep ${c.owner}`).join(', ');
  console.log(`  ${blasts} blasts; pieces standing ${standing} (built by workers ${byWorkers}), falling ${falling}, ` +
    `broken starting pieces (ruins) ${ruins}; water cells ${water}; ${caps}`);
  // One full support check of every standing piece, timed: what the safety net costs.
  const REPS = 2000;
  const t0 = performance.now();
  let held = 0;
  for (let k = 0; k < REPS; k++) {
    for (let s = 0; s < pc.count; s++) if (pc.state[s] === 1 && pieceSupported(world, s)) held++;
  }
  const each = (performance.now() - t0) / REPS;
  console.log(`  one support check of all ${standing} standing pieces: ${(each * 1000).toFixed(2)} us`);
}
castleRun(gen160.result);

// Milestone 5a, fighting: the 160 map, 400 workers per castle (one let out every 4 ticks), the
// gate scroll alternating between a soldier (Make weapon spear, then Move 4 tiles toward the other
// castle following the road, Fight, repeat from the Move) and a wood round. So about half of each
// side carries a spear and sweeps toward the enemy, fighting whoever it meets; the rest work.
// Prints the time per tick (average, worst), the deaths (every freed slot raises its generation,
// so the sum of the generations counts every death: fights, falls, drownings) and the checksum.
function fightRun(map) {
  const world = cloneWorld(map);
  world.rules = { spawnTicks: 4, workerCap: 400, workerFood: 0, startStock: [3000, 3000, 0, 0, 0, 0] };
  const ids = [];
  for (const c of world.castles) {
    const other = world.castles.find((o) => o !== c);
    const toward = compassDir(c.gateX, c.gateY, other.gateX, other.gateY, 2);
    const make = (name, main) => {
      applyCommand(world, { t: 'createScroll', p: c.owner, scroll: { name, colour: 0, main } });
      return world.lastScrollId;
    };
    ids.push([c.owner, [
      make('Soldier', [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 60], [D_MOVE, toward, 1, 0, LIMIT_TILES, 4],
        [D_FIGHT, 0, 0, 0, 0, 0], [D_REPEAT, 1, 0, 0, 0, 0]]),
      make('Wood round', [[D_MOVE, forestDir(world, c), 1, 0, 0, 0], [D_COLLECT, RES_WOOD, 0, 0, 0, 0],
        [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]]),
    ]]);
  }
  let total = 0, worst = 0, fightingMost = 0;
  for (let t = 1; t <= BRAIN_TICKS; t++) {
    if (t % 4 === 0) for (const [p, list] of ids) applyCommand(world, { t: 'gate', p, id: list[(t / 4) % 2] });
    const t0 = performance.now();
    stepWorld(world);
    const dt = performance.now() - t0;
    total += dt;
    if (dt > worst) worst = dt;
    if (t % 100 === 0) {
      const ws = world.workers;
      let n = 0;
      for (let i = 0; i < ws.count; i++) if (ws.state[i] !== 0 && ws.fight[i] !== 0) n++;
      if (n > fightingMost) fightingMost = n;
    }
  }
  const ws = world.workers;
  let deaths = 0, armed = 0;
  for (let k = 0; k < ws.used; k++) deaths += ws.gen[k];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== 0 && ws.weapon[i] !== 0) armed++;
  console.log(`${'stepWorld, fighting, 400 a castle'.padEnd(34)} ${ms3(total / BRAIN_TICKS)} ms average, worst ${worst.toFixed(3)} ms, ` +
    `${ws.alive} workers at the end, state checksum ${stateChecksum(world)}`);
  console.log(`  ${deaths} deaths in ${BRAIN_TICKS} ticks; ${armed} holding a weapon at the end; at most ${fightingMost} fighting at once (sampled every 100 ticks); ` +
    `doors ${world.castles.map((c) => (c.door < 0 ? 'broken' : world.pieces.health[c.door])).join(' / ')}; match ${world.over ? `over, won by ${world.over.winner}` : 'running'}`);
}
fightRun(gen160.result);

// The knowledge marking alone: 100,000 calls of markKnown at seeded places on the 160 map, first
// on a fresh copy (every bit new: the most a call can cost) and again on the same places (every
// bit already set: the scan alone). A worker marks only when it has moved to another cell, so
// the cost per tick is about (marks per tick, printed above) times the cost per call.
const MARKS = 100_000;
const kx = new Uint16Array(MARKS), ky = new Uint16Array(MARKS), kz = new Uint8Array(MARKS);
const kp = new Uint8Array(MARKS);
for (let k = 0; k < MARKS; k++) {
  kx[k] = rngInt(r, base.width); ky[k] = rngInt(r, base.height);
  kz[k] = base.top[ky[k] * base.width + kx[k]] + 1; kp[k] = rngInt(r, 2);
}
// Timed by hand rather than with best(), so that copying the world is not counted.
let newMs = Infinity, oldMs = Infinity, markWorld = null;
for (let run = 0; run < 4; run++) {
  markWorld = cloneWorld(base);
  let t0 = performance.now();
  for (let k = 0; k < MARKS; k++) markKnown(markWorld, kp[k], kx[k], ky[k], kz[k]);
  if (run > 0) newMs = Math.min(newMs, performance.now() - t0); // run 0 warms up
  t0 = performance.now();
  for (let k = 0; k < MARKS; k++) markKnown(markWorld, kp[k], kx[k], ky[k], kz[k]);
  if (run > 0) oldMs = Math.min(oldMs, performance.now() - t0);
}
line('100,000 markKnown, new bits', newMs, `   ${(newMs * 1000 / MARKS).toFixed(3)} us a call, knownSum ${markWorld.knownSum}`);
line('100,000 markKnown, already known', oldMs, `   ${(oldMs * 1000 / MARKS).toFixed(3)} us a call`);
