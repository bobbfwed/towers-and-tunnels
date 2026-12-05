// Milestone 3, part two: huts built where the worker stands, storage huts as stores, smelting,
// tools that speed work up and wear out, and paths worn by walking. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, ROCK, OBJ_PINE, OBJ_SITE, OBJ_STORAGE, OBJ_SMELTER, DIR_N, DIR_E, DIR_W,
  RES_WOOD, RES_STONE, RES_IRON_ORE, RES_IRON, LOAD_MAX, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES,
  BUILD_STORAGE, BUILD_SMELTER, BUILDINGS, SMELT_TICKS, TOOL_AXE, TOOL_SHOVEL, TOOL_NONE,
  TIER_WOOD, TIER_STONE, TIER_IRON, TOOL_TIERS, TOOLS, HANDOVER_TICKS, GATHER_TICKS, PATH_WEAR,
  FLAG_PATH, DIG_LEVEL, STUCK_SHOW,
} from '../src/sim/constants.js';
import {
  D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_DROP, D_REPEAT, D_BUILD, D_SMELT, D_MAKE_TOOL,
} from '../src/sim/directive-table.js';
import {
  createWorld, finishBulk, setCell, getCell, addObject, objectAt, addStore, wearTile, cloneWorld,
} from '../src/sim/world.js';
import { spawnWorker, workerHandle } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { listBuildings, createWorkerInfo, workerInfo } from '../src/sim/roster.js';
import { atStore } from '../src/sim/directives.js';

const GROUND = 10;
const FEET = GROUND + 1;

function flatWorld(width = 48, height = 32) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}

function setHeights(w, x0, y0, x1, y1, top) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) for (let z = 1; z < LEVELS; z++) setCell(w, x, y, z, z <= top ? DIRT : AIR);
  }
}

function castle(w, p, gx, gy) {
  w.castles.push({ x: gx - 3, y: gy, gateX: gx, gateY: gy, owner: p });
  addStore(w, p, gx, gy);
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

function runUntil(w, cond, limit = 6000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}

const move = (dir, kind = LIMIT_NONE, limit = 0) => [D_MOVE, dir, 0, 0, kind, limit];
const wait = (ticks) => [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks];
const build = (kind) => [D_BUILD, kind, 0, 0, 0, 0];
const smelt = (ticks = 0) => [D_SMELT, 0, 0, 0, ticks ? LIMIT_TICKS : 0, ticks];
const makeTool = (kind) => [D_MAKE_TOOL, kind, 0, 0, 0, 0];
const collect = (res) => [D_COLLECT, res, 0, 0, 0, 0];
const STOCK = (w, p, r) => w.stock[p * 6 + r];

function give(w, workers, main, p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main } }));
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id: w.lastScrollId }));
  return w.lastScrollId;
}

/** A finished building of player p on tile (x, y) (as if built), for the tests that use one. */
function finished(w, p, x, y, kind) {
  const slot = addObject(w, BUILDINGS[kind].type, x, y, 0, p, kind);
  if (BUILDINGS[kind].store) addStore(w, p, x, y);
  return slot;
}

// ---------------------------------------------------------------------------------------------
// 3. Huts
// ---------------------------------------------------------------------------------------------

test('the building table: costs by resource, a storage hut is a store, a smelter is not', () => {
  assert.equal(BUILDINGS[BUILD_STORAGE].cost[RES_WOOD], 20);
  assert.equal(BUILDINGS[BUILD_SMELTER].cost[RES_STONE], 15);
  assert.equal(BUILDINGS[BUILD_SMELTER].cost[RES_WOOD], 10);
  assert.equal(BUILDINGS[BUILD_STORAGE].store, true);
  assert.equal(BUILDINGS[BUILD_SMELTER].store, false);
  for (const b of BUILDINGS) assert.equal(b.cost.length, 6);
});

test('Take wood, Move east 20, Build storage, Go home, Repeat: the hut rises where the first load arrived', () => {
  const w = flatWorld();
  castle(w, 0, 5, 16);
  w.stock[RES_WOOD] = 40;
  const i = spawnWorker(w, 0, 5, 16, DIR_N);
  give(w, i, [[D_TAKE, RES_WOOD, 0, 0, 0, 0], move(DIR_E, LIMIT_TILES, 20), build(BUILD_STORAGE),
    [D_HOME, 0, 0, 0, 0, 0], [D_REPEAT, 0, 0, 0, 0, 0]]);
  const ws = w.workers;
  runUntil(w, () => objectAt(w, 25, 16) >= 0);
  const site = objectAt(w, 25, 16);
  assert.equal(w.objects.type[site], OBJ_SITE, 'a site on the tile the first load reached');
  assert.equal(w.objects.variant[site], 0, 'owned by the player');
  assert.equal(w.objects.kind[site], BUILD_STORAGE);
  assert.equal(w.objects.got[site * 6 + RES_WOOD], 5);
  const sites = listBuildings(w, 0);
  assert.equal(sites.length, 1);
  assert.deepEqual([sites[0].x, sites[0].y, sites[0].finished, sites[0].got[RES_WOOD], sites[0].missing[RES_WOOD]], [25, 16, false, 5, 15]);
  runUntil(w, () => w.objects.type[site] === OBJ_STORAGE);
  assert.equal(w.stock[RES_WOOD], 20, 'four loads');
  let count = 0;
  for (let k = 0; k < w.objects.count; k++) if (w.objects.type[k] >= OBJ_SITE) count++;
  assert.equal(count, 1, 'later loads were added to it, not to new sites');
  assert.ok(w.stores.some((s) => s.x === 25 && s.y === 16 && s.owner === 0), 'a store now');
  assert.equal(listBuildings(w, 0)[0].finished, true);
  assert.ok(ws.x[i] >= 0);
});

test('a second worker arriving beside a site adds to it; one carrying the wrong thing is stuck', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  w.workers.loadRes[a] = RES_STONE; w.workers.loadAmount[a] = 5;
  give(w, a, [build(BUILD_SMELTER), wait(5000)]);
  run(w, HANDOVER_TICKS + 1);
  const site = objectAt(w, 10, 10);
  assert.equal(w.objects.type[site], OBJ_SITE);
  assert.equal(w.objects.got[site * 6 + RES_STONE], 5);
  // Four tiles away: it notices the site and walks over instead of founding another.
  const b = spawnWorker(w, 0, 14, 12, DIR_E);
  w.workers.loadRes[b] = RES_STONE; w.workers.loadAmount[b] = 5;
  give(w, b, [build(BUILD_SMELTER), wait(5000)]);
  runUntil(w, () => w.workers.step[b] === 1);
  assert.equal(w.objects.got[site * 6 + RES_STONE], 10);
  let sites = 0;
  for (let k = 0; k < w.objects.count; k++) if (w.objects.type[k] === OBJ_SITE) sites++;
  assert.equal(sites, 1);
  // Seven stone left to bring: a load of five is taken, nothing is left over...
  const c = spawnWorker(w, 0, 11, 10, DIR_E);
  w.workers.loadRes[c] = RES_STONE; w.workers.loadAmount[c] = 5;
  give(w, c, [build(BUILD_SMELTER), wait(5000)]);
  run(w, HANDOVER_TICKS + 1);
  assert.equal(w.objects.got[site * 6 + RES_STONE], 15);
  assert.equal(w.workers.loadAmount[c], 0);
  // ...and a load the site no longer needs makes a new site: here, one of stone.
  const d = spawnWorker(w, 0, 11, 11, DIR_E);
  w.workers.loadRes[d] = RES_WOOD; w.workers.loadAmount[d] = 3;
  const e = spawnWorker(w, 0, 30, 20, DIR_E);
  w.workers.loadRes[e] = RES_IRON_ORE; w.workers.loadAmount[e] = 2;
  give(w, d, [build(BUILD_SMELTER), wait(5000)]);
  give(w, e, [build(BUILD_STORAGE), wait(5000)]);
  run(w, HANDOVER_TICKS + 1);
  assert.equal(w.objects.got[site * 6 + RES_WOOD], 3, 'wood goes to the site that still needs it');
  assert.equal(w.workers.loadAmount[e], 2, 'iron ore is no use for a storage hut');
  assert.ok(w.workers.stuckTimer[e] > 0, 'stuck');
});

// Jobs and rounds (2026-12-04): a worker given a scroll away from home walks home and unloads
// first, so the worker here starts at home and fetches its stone from the castle on the way out.
test('a finished storage hut is a store for Drop and Take, with the one shared stock; a blast ends it', () => {
  const w = flatWorld();
  castle(w, 0, 5, 16);
  w.stock[RES_WOOD] = 10;
  w.stock[RES_STONE] = 4;
  const hut = finished(w, 0, 30, 16, BUILD_STORAGE);
  const a = spawnWorker(w, 0, 5, 16, DIR_E);
  give(w, a, [[D_TAKE, RES_STONE, 0, 0, 0, 0], [D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 12],
    [D_DROP, 0, 0, 0, 0, 0], [D_TAKE, RES_WOOD, 0, 0, 0, 0], wait(5000)]);
  runUntil(w, () => w.workers.step[a] === 2);
  assert.equal(STOCK(w, 0, RES_STONE), 0, 'took the stone at the castle');
  runUntil(w, () => w.workers.step[a] === 4);
  assert.ok(w.workers.x[a] >= 28, `at the hut, far from the gate (x ${w.workers.x[a]})`);
  assert.equal(STOCK(w, 0, RES_STONE), 4, 'dropped into the shared stock');
  assert.equal(STOCK(w, 0, RES_WOOD), 5, 'and taken from it');
  assert.ok(atStore(w, a), 'at a store');
  assert.ok(applyCommand(w, { t: 'blast', x: 30, y: 16, z: GROUND, radius: 2 }));
  assert.equal(w.objects.type[hut], 0, 'the blast took the hut');
  assert.equal(w.stores.length, 1, 'no longer a store');
  assert.equal(atStore(w, a), false, 'standing where it was is no longer at a store');
  assert.equal(listBuildings(w, 0).length, 0);
});

// ---------------------------------------------------------------------------------------------
// 4. Smelting
// ---------------------------------------------------------------------------------------------

test('smelting turns one iron ore and one wood into one iron every SMELT_TICKS, until either runs out', () => {
  const w = flatWorld();
  finished(w, 0, 11, 10, BUILD_SMELTER);
  w.stock[RES_IRON_ORE] = 3; w.stock[RES_WOOD] = 10;
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  give(w, i, [smelt(), wait(5000)]);
  run(w, SMELT_TICKS);
  assert.equal(STOCK(w, 0, RES_IRON), 0, 'not yet: the work started on the first tick');
  stepWorld(w);
  assert.equal(STOCK(w, 0, RES_IRON), 1, 'one iron SMELT_TICKS later');
  assert.equal(STOCK(w, 0, RES_IRON_ORE), 2);
  assert.equal(STOCK(w, 0, RES_WOOD), 9);
  runUntil(w, () => w.workers.step[i] === 1);
  assert.equal(STOCK(w, 0, RES_IRON), 3);
  assert.equal(STOCK(w, 0, RES_IRON_ORE), 0, 'ended when the ore ran out');
  assert.equal(STOCK(w, 0, RES_WOOD), 7);
  // Out of fuel.
  const v = flatWorld();
  finished(v, 0, 11, 10, BUILD_SMELTER);
  v.stock[RES_IRON_ORE] = 5; v.stock[RES_WOOD] = 2;
  const j = spawnWorker(v, 0, 10, 10, DIR_E);
  const k = spawnWorker(v, 0, 12, 11, DIR_E);
  give(v, [j, k], [smelt(), wait(5000)]);
  runUntil(v, () => v.workers.step[j] === 1 && v.workers.step[k] === 1);
  assert.equal(STOCK(v, 0, RES_IRON), 2, 'two workers at one smelter, then out of wood');
  assert.equal(STOCK(v, 0, RES_IRON_ORE), 3);
});

test('with no smelter in reach the smelter walks on; one in the area draws it in', () => {
  const w = flatWorld();
  w.stock[RES_IRON_ORE] = 3; w.stock[RES_WOOD] = 3;
  const i = spawnWorker(w, 0, 5, 10, DIR_E);
  give(w, i, [smelt(), wait(5000)]);
  run(w, 100);
  assert.equal(w.workers.x[i], 15, 'walked on');
  assert.equal(STOCK(w, 0, RES_IRON), 0);
  const smelterAt = finished(w, 0, 25, 6, BUILD_SMELTER);
  runUntil(w, () => STOCK(w, 0, RES_IRON) === 1);
  assert.ok(Math.abs(w.workers.x[i] - 25) <= 1 && Math.abs(w.workers.y[i] - 6) <= 1, 'beside the smelter');
  assert.equal(w.objects.type[smelterAt], OBJ_SMELTER);
  // Another player's smelter is no use.
  const v = flatWorld();
  finished(v, 1, 11, 10, BUILD_SMELTER);
  v.stock[RES_IRON_ORE] = 3; v.stock[RES_WOOD] = 3;
  const j = spawnWorker(v, 0, 10, 10, DIR_E);
  give(v, j, [smelt(), wait(5000)]);
  run(v, 100);
  assert.equal(STOCK(v, 0, RES_IRON), 0);
});

// ---------------------------------------------------------------------------------------------
// 5. Tools
// ---------------------------------------------------------------------------------------------

test('the tool table: axes in stone and iron, shovels in three tiers, with costs and durability', () => {
  assert.deepEqual(TOOLS[TOOL_AXE].tiers, [TIER_STONE, TIER_IRON]);
  assert.deepEqual(TOOLS[TOOL_SHOVEL].tiers, [TIER_WOOD, TIER_STONE, TIER_IRON]);
  assert.deepEqual(TOOL_TIERS.map((t) => [t.durability, t.speed]), [[30, 2], [80, 3], [200, 5]]);
  assert.equal(TOOL_TIERS[TIER_WOOD].cost[RES_WOOD], 2);
  assert.equal(TOOL_TIERS[TIER_IRON].cost[RES_IRON], 1);
});

test('Make tool takes the best tier the stock pays for and its cost; refuses with none; skips a good tool', () => {
  const w = flatWorld();
  castle(w, 0, 10, 10);
  w.stock[RES_WOOD] = 5; w.stock[RES_STONE] = 3; w.stock[RES_IRON] = 1;
  const a = spawnWorker(w, 0, 10, 10, DIR_E);
  give(w, a, [makeTool(TOOL_AXE), wait(5000)]);
  run(w, HANDOVER_TICKS * 2 + 1);
  const ws = w.workers;
  assert.deepEqual([ws.toolKind[a], ws.toolTier[a], ws.toolUses[a]], [TOOL_AXE, TIER_IRON, 200]);
  assert.deepEqual([STOCK(w, 0, RES_IRON), STOCK(w, 0, RES_WOOD)], [0, 4], 'iron and wood paid');
  const info = workerInfo(w, a, createWorkerInfo());
  assert.deepEqual([info.toolKind, info.toolTier, info.toolUses, info.toolDurability], [TOOL_AXE, TIER_IRON, 200, 200]);
  // Next best: stone, for the next worker.
  const b = spawnWorker(w, 0, 11, 10, DIR_E);
  give(w, b, [makeTool(TOOL_AXE), wait(5000)]);
  run(w, HANDOVER_TICKS * 2 + 1);
  assert.deepEqual([ws.toolKind[b], ws.toolTier[b]], [TOOL_AXE, TIER_STONE]);
  // The axe's holder asks again: still good, so the step ends at once and nothing is paid.
  const before = [...w.stock];
  give(w, a, [makeTool(TOOL_AXE), wait(5000)]);
  run(w, 2);
  assert.equal(ws.step[a], 1);
  assert.deepEqual([...w.stock], before);
  // A shovel from wood alone is wooden; with nothing to pay with, the step cannot be done.
  w.stock.fill(0);
  w.stock[RES_WOOD] = 2;
  const c = spawnWorker(w, 0, 9, 10, DIR_E);
  give(w, c, [makeTool(TOOL_SHOVEL), wait(5000)]);
  run(w, HANDOVER_TICKS * 2 + 1);
  assert.deepEqual([ws.toolKind[c], ws.toolTier[c], ws.toolUses[c]], [TOOL_SHOVEL, TIER_WOOD, 30]);
  const d = spawnWorker(w, 0, 10, 11, DIR_E);
  give(w, d, [makeTool(TOOL_AXE), wait(5000)]);
  stepWorld(w);
  assert.equal(ws.toolKind[d], TOOL_NONE);
  assert.equal(ws.stuckTimer[d], STUCK_SHOW, 'nothing to pay with: stuck');
});

test('a stone axe gathers wood in a third of the time; the tool wears out and the work goes on by hand', () => {
  const ticksFor = (tier, uses) => {
    const w = flatWorld();
    addObject(w, OBJ_PINE, 11, 10, 30);
    const i = spawnWorker(w, 0, 10, 10, DIR_E);
    if (tier >= 0) { w.workers.toolKind[i] = TOOL_AXE; w.workers.toolTier[i] = tier; w.workers.toolUses[i] = uses; }
    give(w, i, [collect(RES_WOOD), wait(5000)]);
    return { t: runUntil(w, () => w.workers.step[i] === 1), w, i };
  };
  const hand = ticksFor(-1, 0).t;
  const stone = ticksFor(TIER_STONE, 80);
  assert.equal(hand, LOAD_MAX * GATHER_TICKS + 1);
  assert.equal(stone.t, LOAD_MAX * Math.ceil(GATHER_TICKS / 3) + 1, 'a third, rounded up');
  assert.equal(stone.w.workers.toolUses[stone.i], 80 - LOAD_MAX, 'one use per unit');
  const worn = ticksFor(TIER_STONE, 2);
  assert.equal(worn.t, 2 * Math.ceil(GATHER_TICKS / 3) + 3 * GATHER_TICKS + 1, 'two units with the axe, three by hand');
  assert.equal(worn.w.workers.toolKind[worn.i], TOOL_NONE, 'the axe is gone');
});

test('an iron shovel digs rock in a fifth of the time and wears one use per cell', () => {
  const ticksFor = (tier) => {
    const w = flatWorld();
    for (let x = 11; x <= 20; x++) for (let z = FEET; z <= FEET + 2; z++) setCell(w, x, 10, z, ROCK);
    const i = spawnWorker(w, 0, 10, 10, DIR_E);
    if (tier >= 0) { w.workers.toolKind[i] = TOOL_SHOVEL; w.workers.toolTier[i] = tier; w.workers.toolUses[i] = 200; }
    give(w, i, [[D_DIG, DIR_E, DIG_LEVEL, 0, LIMIT_TILES, 1], wait(5000)]);
    return { t: runUntil(w, () => w.workers.step[i] === 1), w, i };
  };
  const hand = ticksFor(-1), iron = ticksFor(TIER_IRON);
  assert.equal(hand.t, 2 * 30 + 10, 'two rock cells, then the step onto the tile');
  assert.equal(iron.t, 2 * 6 + 10);
  assert.equal(iron.w.workers.toolUses[iron.i], 198);
  assert.equal(getCell(iron.w, 11, 10, FEET), AIR);
});

// ---------------------------------------------------------------------------------------------
// 6. Worn paths
// ---------------------------------------------------------------------------------------------

test('a tile crossed PATH_WEAR times becomes path and is redrawn; tunnels do not wear the surface', () => {
  const w = flatWorld();
  setHeights(w, 4, 0, 4, 31, GROUND + 3);
  setHeights(w, 9, 0, 9, 31, GROUND + 3);
  const i = spawnWorker(w, 0, 6, 8, DIR_E);   // a raw walker between two walls
  const t = 8 * w.width + 7;
  const versionBefore = w.chunkVersion[0];
  let ticks = 0;
  while (!(w.flags[t] & FLAG_PATH) && ticks < 10000) { stepWorld(w); ticks++; }
  assert.ok(w.flags[t] & FLAG_PATH, 'worn into a path');
  assert.equal(w.wear[t], PATH_WEAR);
  assert.ok(w.chunkVersion[0] > versionBefore, 'its chunk is redrawn');
  assert.equal(w.wear[9 * w.width + 7], 0, 'only where feet went');
  // A tunnel under the surface: no wear above it.
  const v = flatWorld();
  for (let x = 5; x <= 15; x++) { setCell(v, x, 8, 5, AIR); setCell(v, x, 8, 6, AIR); }
  setHeights(v, 5, 8, 5, 8, 4);
  setCell(v, 16, 8, 5, DIRT);
  const j = spawnWorker(v, 0, 5, 8, DIR_E);
  assert.equal(v.workers.z[j], 5);
  run(v, 3000);
  for (let x = 6; x <= 15; x++) assert.equal(v.wear[8 * v.width + x], 0, `no wear at ${x}`);
  assert.ok(i >= 0);
});

test('a worker with "follow path" follows a worn path; a crater clears the path', () => {
  const w = flatWorld();
  // Wear an L-shaped track: east along row 8, then south along column 14.
  const track = [];
  for (let x = 5; x <= 14; x++) track.push([x, 8]);
  for (let y = 9; y <= 16; y++) track.push([14, y]);
  for (const [x, y] of track) for (let k = 0; k < PATH_WEAR; k++) wearTile(w, x, y);
  for (const [x, y] of track) assert.ok(w.flags[y * w.width + x] & FLAG_PATH);
  const i = spawnWorker(w, 0, 5, 8, DIR_N);
  give(w, i, [[D_MOVE, DIR_E, 1, 0, LIMIT_TILES, 14], wait(5000)]);
  runUntil(w, () => w.workers.step[i] === 1);
  assert.deepEqual([w.workers.x[i], w.workers.y[i]], [14, 13], 'round the bend of the worn path');
  assert.ok(applyCommand(w, { t: 'blast', x: 14, y: 12, z: GROUND, radius: 2 }));
  assert.equal(w.flags[12 * w.width + 14] & FLAG_PATH, 0, 'the crater cleared the path');
  assert.equal(w.wear[12 * w.width + 14], 0);
  assert.ok(w.flags[8 * w.width + 5] & FLAG_PATH, 'away from the crater it stays');
});

test('cloneWorld and stateChecksum cover buildings, tools, wear and the new rules', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  w.workers.loadRes[i] = RES_WOOD; w.workers.loadAmount[i] = 5;
  give(w, i, [build(BUILD_STORAGE), wait(5000)]);
  run(w, HANDOVER_TICKS + 1);
  const site = objectAt(w, 10, 10);
  const base = stateChecksum(w);
  const changes = [
    (c) => { c.objects.got[site * 6 + RES_WOOD] = 4; c.checksum = (c.checksum + 1) >>> 0; },
    (c) => { c.workers.toolKind[i] = TOOL_AXE; },
    (c) => { c.workers.toolUses[i] = 3; },
    (c) => { c.wear[5] = 1; },
    (c) => { c.rules.workerFood = 2; },
    (c) => { c.rules.startStock[3] = 9; },
    (c) => { c.workers.seekAt[i] = 7; },
  ];
  const sums = new Set([base]);
  for (const change of changes) {
    const c = cloneWorld(w);
    assert.equal(stateChecksum(c), base);
    change(c);
    sums.add(stateChecksum(c));
  }
  assert.equal(sums.size, changes.length + 1);
  assert.equal(stateChecksum(w), base, 'the copies were independent');
  assert.ok(DIR_W >= 0 && OBJ_STORAGE && RES_IRON);
});
