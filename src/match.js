// The start of a match (page side): builds the world and sets it going as a game (PLAN section 2,
// "How a match is played: jobs and rounds"). A scroll is a job done in rounds: the worker walks
// out from the castle door by the steps of the list, does the work, walks home the way it came,
// unloads, and starts again by itself. So the jobs here are written the way the owner writes
// them: Moves out to the place, then the work; no Go home, Drop or Repeat at the end.
//
// Every player starts with five workers at the castle door: four waiting for a job and one
// Farmer already on its way to the field (the owner: "to show they can move"). New workers come
// out of the castle when the stock has the food for one (ECONOMY), and wait at the door until a
// job wants them (the wanted numbers on the shelf, or the gate's scroll).
//
// The ready-made jobs on every player's shelf lead to the small supplies around the castle, which
// the map generator lays out the same for every castle, turned with its door (HOME_LAYOUT in
// src/sim/mapgen.js): Farmer, Woodcutter, Stone miner, Iron miner. After the first play of 0.1 the
// owner decided that walking and digging are measured in tiles ("Walking/travel/digging distance
// should all be in tiles, not in time"), and that a worker collects until its load is full ("If
// nothing is in the radius of where they are, they return immediately to the keep"): so every Move
// and Dig carries a tile limit and no Collect has a limit. Richer supplies lie further out; the
// player explores and writes his own jobs for them.
//
// Every ready-made job is tried before the match starts (tryJobs): a ghost worker on a copy of the
// world (as the path preview does) must bring a load of the right resource home within its first
// two rounds; a job that does not is planned again another way, and only if no way works is it left
// out, with a line in world.startMessages saying so.
//
// Templates for "New scroll" (scrollTemplates): Hut builder, Smelter crew, Wall mender, Moat
// digger, Gate guard, Siege crew, for the player to change before saving.
//
// Recording is on from the start, so the whole match is the seed, the rules and
// world.commandLog: buildMatchWorld builds the same world again for replayCommands.

import { generateMap, HOME_LAYOUT, turnDir } from './sim/mapgen.js';
import { applyCommand } from './sim/commands.js';
import {
  DIR_DX, DIR_DY, DIR_N, DIR_E, DIR_S, DIR_W, DIR_NW, IRON_ORE, RES_WOOD, RES_STONE, RES_IRON_ORE,
  RES_FOOD, DIG_DOWN, DIG_LEVEL, LIMIT_NONE, LIMIT_TILES, LIMIT_TICKS, DEFAULT_RULES,
  BUILD_STORAGE, TICKS_PER_SECOND, W_NONE, WALK_TICKS, WALK_TICKS_DIAGONAL, REPAIR_DOOR,
  REPAIR_WALLS, LIMIT_TICKS_MAX, WEAPON_SPEAR, AMMO_SHOT, MAP_MATCH_SIZE,
} from './sim/constants.js';
import { spawnWorker, workerHandle, ACT_UNLOAD_HOME } from './sim/workers.js';
import { cloneForPreview } from './sim/roster.js';
import { stepWorld } from './sim/step.js';
import { compassDir } from './sim/directives.js';
import { rebuildSight } from './sim/sight.js';
import {
  D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_REPEAT, D_BUILD, D_SMELT,
  D_REBUILD, D_MOAT, D_MAKE_WEAPON, D_GUARD, D_FIRE, D_MAKE_AMMO, D_SUPPLY, D_KEEP_ARCHER,
} from './sim/directive-table.js';

export const DEFAULT_WORKERS_PER_CASTLE = 100;
// The economy of the page's match: five workers at the start, and a new one whenever the stock
// has its price in food. The price grows with the castle (economy that lasts, 2026-12-05):
// workerFood + workerFoodStep x (live workers): 15 food with the five of the start, 45 with 15, 90
// with 30. One farmer on the home field brings a load of 5 food about every 25 seconds (0.1.01: the
// field lies 16 to 19 tiles from the door, away from the road), so on its own it pays for a new
// worker about every 75 seconds at the start (with the old 10 + 2 per worker it took over two
// minutes, the field being further out than it was). The steeper step slows a crowd fed from the
// small home field alone; the field feeds about three farmers for good (crops and bushes grow back).
export const ECONOMY = {
  workerFood: 0,                     // food a castle takes from the stock for a new worker...
  workerFoodStep: 3,                 // ...plus this much for each worker its owner has alive
  startStock: [20, 20, 0, 10, 0, 0], // wood, stone, iron ore, food, sulfur, iron
  startWorkers: 5,                   // at the castle door at tick 0
  startFarmers: 1,                   // of them, this many start on the Farmer job; the rest wait
};
const MOAT_TILES = 5;            // the moat digger's ditch
const GUARD_OUT = 3;             // tiles out of the door a gate guard stands
const GUARD_TICKS = 60 * TICKS_PER_SECOND; // a guard stands a minute, walks home, comes out again
const WEAPON_TRY_TICKS = 6 * TICKS_PER_SECOND; // making a spear takes two seconds at the store
const SMELT_REST_TICKS = 10 * TICKS_PER_SECOND;
// Trying the ready-made jobs (tryJobs): a ghost has this long for its first two rounds.
const TRY_TICKS = 5000, TRY_ROUNDS = 2;

/** The one of the 8 compass directions closest in angle to the vector (vx, vy). */
export function nearestDir(vx, vy) {
  let best = 0, bestDot = -Infinity;
  for (let d = 0; d < 8; d++) {
    const len = DIR_DX[d] !== 0 && DIR_DY[d] !== 0 ? Math.SQRT2 : 1;
    const dot = (DIR_DX[d] * vx + DIR_DY[d] * vy) / len;
    if (dot > bestDot) { bestDot = dot; best = d; }
  }
  return best;
}

/** The direction (0..7) of a unit step (sx, sy), each -1, 0 or 1. */
function dirOf(sx, sy) {
  for (let d = 0; d < 8; d++) if (DIR_DX[d] === sx && DIR_DY[d] === sy) return d;
  return 0;
}

const diagonal = (d) => DIR_DX[d] !== 0 && DIR_DY[d] !== 0;

/**
 * Two straight legs that lead from (0, 0) exactly to (dx, dy) with compass moves: first
 * `straight` tiles in direction `first`, then on in the diagonal direction `second` (or the
 * same straight direction when the target lies on a straight line or a diagonal).
 */
export function twoLegs(dx, dy) {
  const ax = Math.abs(dx), ay = Math.abs(dy), sx = Math.sign(dx), sy = Math.sign(dy);
  if (ax === 0 || ay === 0 || ax === ay) return { first: dirOf(sx, sy), straight: 0, second: dirOf(sx, sy) };
  const straight = Math.abs(ax - ay);
  const first = ax > ay ? dirOf(sx, 0) : dirOf(0, sy);
  return { first, straight, second: dirOf(sx, sy) };
}

/**
 * The time a walk of `tiles` tiles in direction d takes, in ticks, rounded to half seconds; at
 * least half a second. (Jobs are written in tiles now; this stays for the interface's estimates.)
 */
export function walkTime(tiles, d) {
  const t = tiles * (diagonal(d) ? WALK_TICKS_DIAGONAL : WALK_TICKS);
  const half = TICKS_PER_SECOND / 2;
  return Math.max(half, Math.round(t / half) * half);
}

const step = (directive, a = 0, b = 0, c = 0, limitKind = LIMIT_NONE, limit = 0) => [directive, a, b, c, limitKind, limit];
const tiles = (dir, n, path = 0) => step(D_MOVE, dir, path, 0, LIMIT_TILES, n);
const timed = (ticks) => [LIMIT_TICKS, ticks];

// ---------------------------------------------------------------------------------------------
// The ready-made jobs, written for a castle whose door faces east (HOME_LAYOUT), with other ways
// to try when a way does not work on some map
// ---------------------------------------------------------------------------------------------

const J = HOME_LAYOUT.jobs;
const legs = (list) => list.map(([d, n]) => tiles(d, n));
const nearer = (list, k, by) => list.map(([d, n], j) => [d, j === k ? n + by : n]);

/** The candidate step lists of each job, best first (directions as for the east-facing castle). */
const JOB_WAYS = {
  food: [J.food, nearer(J.food, 1, 1), nearer(J.food, 1, -1), nearer(J.food, 1, 2), [[DIR_E, 2], [DIR_N, 15]]]
    .map((w) => [...legs(w), step(D_COLLECT, RES_FOOD)]),
  wood: [J.wood, nearer(J.wood, 1, 1), nearer(J.wood, 1, -1), nearer(J.wood, 1, 2), [[DIR_E, 4], [DIR_S, 14]]]
    .map((w) => [...legs(w), step(D_COLLECT, RES_WOOD)]),
  stone: [J.stone, nearer(J.stone, 2, 1), nearer(J.stone, 2, -1), nearer(J.stone, 1, 2), [[DIR_E, 3], [DIR_N, 13], [DIR_W, 9]],
    [[DIR_E, 3], [DIR_N, 15], [DIR_NW, 7]]]
    .map((w) => [...legs(w), step(D_COLLECT, RES_STONE)]),
  ore: [J.ore, { ...J.ore, gallery: J.ore.gallery + 2 }, { ...J.ore, ramp: J.ore.ramp + 1 }, { ...J.ore, ramp: J.ore.ramp - 1, gallery: J.ore.gallery + 2 }]
    .map((w) => [...legs(w.walk), step(D_DIG, w.dig, DIG_DOWN, 0, LIMIT_TILES, w.ramp),
      step(D_DIG, w.dig, DIG_LEVEL, IRON_ORE, LIMIT_TILES, w.gallery), step(D_COLLECT, RES_IRON_ORE)]),
};

/** The ready-made jobs, in shelf order. */
const JOBS = [
  { key: 'food', name: 'Farmer', colour: 1, res: RES_FOOD },
  { key: 'wood', name: 'Woodcutter', colour: 0, res: RES_WOOD },
  { key: 'stone', name: 'Stone miner', colour: 2, res: RES_STONE },
  { key: 'ore', name: 'Iron miner', colour: 3, res: RES_IRON_ORE },
];

/** A list of steps written for the east-facing castle, turned for castle c (Move and Dig turn). */
function turnSteps(steps, c) {
  const turn = c.turn | 0;
  return steps.map((s) => ((s[0] === D_MOVE && s[1] < 8) || s[0] === D_DIG ? [s[0], turnDir(s[1], turn), ...s.slice(2)] : s.slice()));
}

/** The scroll definition of job j (an entry of JOBS) for castle c, the way numbered `way`. */
function jobDef(j, c, way = 0) {
  return { name: j.name, colour: j.colour, main: turnSteps(JOB_WAYS[j.key][way], c) };
}

/**
 * Tries jobs on a copy of the world: `tries` is a list of { k (castle index), def (a scroll
 * definition), res }, all at once, a ghost worker each, starting at its castle's home tile. Returns
 * for each whether its ghost brought a load of `res` home within its first TRY_ROUNDS rounds.
 */
export function tryJobs(world, tries) {
  const copy = cloneForPreview(world);
  const ghosts = [];
  for (const t of tries) {
    const c = world.castles[t.k];
    const i = spawnWorker(copy, c.owner, c.gateX, c.gateY, compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E));
    const ok = i >= 0 && applyCommand(copy, { t: 'createScroll', p: c.owner, scroll: { ...t.def, name: '', custom: true } })
      && applyCommand(copy, { t: 'assign', p: c.owner, workers: [workerHandle(copy, i)], id: copy.lastScrollId });
    ghosts.push({ i, gen: ok ? copy.workers.gen[i] : -1, res: t.res, done: !ok, ok: false, rounds: 0, was: false, away: false });
  }
  const ws = copy.workers;
  for (let tick = 0; tick < TRY_TICKS; tick++) {
    stepWorld(copy);
    let open = 0;
    for (const g of ghosts) {
      if (g.done) continue;
      if (ws.state[g.i] === W_NONE || ws.gen[g.i] !== g.gen) { g.done = true; continue; }
      const unloading = ws.action[g.i] === ACT_UNLOAD_HOME;
      if (unloading && !g.was && ws.loadRes[g.i] === g.res && ws.loadAmount[g.i] > 0) { g.ok = true; g.done = true; continue; }
      g.was = unloading;
      // A round ends when it is home again (its walk home is over).
      const away = ws.homeWhy[g.i] !== 0;
      if (g.away && !away && ++g.rounds >= TRY_ROUNDS) { g.done = true; continue; }
      g.away = away;
      open++;
    }
    if (!open) break;
  }
  return ghosts.map((g) => g.ok);
}

/**
 * Every castle's ready-made jobs, each tried (tryJobs) and planned again another way while it
 * fails. Returns { jobs: [per castle: [scroll definitions]], left: [{ k, name }] } (jobs no way
 * made work, left out).
 */
export function planReadyJobs(world) {
  const n = world.castles.length;
  const chosen = world.castles.map(() => JOBS.map(() => null));
  const way = world.castles.map(() => JOBS.map(() => 0));
  for (;;) {
    const tries = [];
    for (let k = 0; k < n; k++) {
      JOBS.forEach((j, q) => {
        if (chosen[k][q] === null && way[k][q] < JOB_WAYS[j.key].length) tries.push({ k, q, def: jobDef(j, world.castles[k], way[k][q]), res: j.res });
      });
    }
    if (!tries.length) break;
    const ok = tryJobs(world, tries);
    tries.forEach((t, m) => { if (ok[m]) chosen[t.k][t.q] = t.def; else way[t.k][t.q]++; });
  }
  const left = [];
  const jobs = chosen.map((list, k) => list.filter((def, q) => {
    if (!def) left.push({ k, name: JOBS[q].name });
    return def !== null;
  }));
  return { jobs, left };
}

/**
 * The ready-made jobs of castle `castle` (from world.castles), as scroll definitions for
 * createScroll, untried: Farmer, Woodcutter, Stone miner, Iron miner (each its first way).
 */
export function starterScrolls(world, castle) {
  return JOBS.map((j) => jobDef(j, castle));
}

/** Every castle's ready-made jobs, tried and planned again where needed (planReadyJobs). */
export function allStarterScrolls(world) {
  return planReadyJobs(world).jobs;
}

/**
 * The templates "New scroll" offers for castle `castle`: [{ key, name, note, scroll }], the
 * scroll a definition for the editor to start from. Walks are in tiles (the owner's rule after the
 * first play of 0.1); Collect has no limit; a guard stands a minute and walks home, so that it can
 * be moved to another job like any worker. Pure: reads the map only.
 */
export function scrollTemplates(world, castle) {
  const turn = castle.turn | 0;
  const T = (d) => turnDir(d, turn);
  const out = T(DIR_E);
  const t = (key, name, note, colour, main) => ({ key, name, note, scroll: { name, colour, main } });
  const moat = J.moat;
  return [
    t('hut', 'Hut builder', 'Takes wood at the door and carries it halfway to the wood beside the castle, where it builds a storage hut, a load each round. Give it another job when the hut stands.', 6, [
      step(D_TAKE, RES_WOOD),
      ...J.hut.map(([d, n]) => tiles(T(d), n)),
      step(D_BUILD, BUILD_STORAGE),
    ]),
    t('smelter', 'Smelter crew', 'Smelts iron at the smelter beside the door (it uses iron ore and wood from the stock), then rests a while.', 5, [
      step(D_SMELT),
      step(D_WAIT, 0, 0, 0, ...timed(SMELT_REST_TICKS)),
    ]),
    t('mender', 'Wall mender', 'Wood to mend the door, home, then stone to mend the walls and towers. With nothing to mend it stays at the door.', 7, [
      step(D_TAKE, RES_WOOD), step(D_REBUILD, REPAIR_DOOR),
      step(D_HOME),
      step(D_TAKE, RES_STONE), step(D_REBUILD, REPAIR_WALLS),
    ]),
    t('moat', 'Moat digger', `Digs a ditch of ${MOAT_TILES} tiles in front of the wall, beside the door, walking back toward it; then waits at the door. Its next round would walk into the ditch: give it another job.`, 4, [
      tiles(T(moat.dir), moat.from),
      tiles(T((moat.dir + 4) & 7), 1), step(D_MOAT), step(D_REPEAT, 1, MOAT_TILES - 1),
      step(D_WAIT, 0, 0, 0, ...timed(LIMIT_TICKS_MAX)),
    ]),
    t('guard', 'Gate guard', `A spear at the door (1 wood, 1 stone), then ${GUARD_OUT} tiles out along the road, where it stands guard for a minute before it walks home and comes out again.`, 1, [
      step(D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, ...timed(WEAPON_TRY_TICKS)),
      tiles(out, GUARD_OUT),
      step(D_GUARD, 0, 0, 0, ...timed(GUARD_TICKS)),
    ]),
    t('archer', 'Keep archer', 'Goes into the keep and shoots at enemies within 10 tiles (room for 6; every 5 arrows cost 1 wood). While one is inside, the keep cannot be taken.', 1, [
      step(D_KEEP_ARCHER),
    ]),
    t('crew', 'Siege crew', 'Makes plain shot at the door (2 stone each), supplies a siege weapon within 6 tiles of the door and fires it until the shot is gone. For a weapon further out, select it and use its "Crew" button.', 3, [
      step(D_MAKE_AMMO, AMMO_SHOT),
      step(D_SUPPLY),
      step(D_FIRE, 0),
    ]),
  ];
}

/**
 * The world of a match, before any command: the generated map with the spawning rule set and
 * recording on, and each castle's ready-made jobs tried and planned (world.readyJobs, one list of
 * scroll definitions per castle; world.startMessages says which, if any, had to be left out).
 * `size`: the map (MAP_MATCH_SIZE, 256, by default). `workers`: how many in all (half per castle);
 * default 30 per castle. Build a fresh one with the same options to replay a match's log.
 */
export function buildMatchWorld({ seed = 1, size = MAP_MATCH_SIZE, workers = null, economy = false } = {}) {
  const world = generateMap({ seed, width: size, height: size });
  const castles = Math.max(1, world.castles.length);
  const cap = workers === null || workers === undefined
    ? DEFAULT_WORKERS_PER_CASTLE
    : Math.max(0, Math.ceil(workers / castles));
  world.rules = { ...DEFAULT_RULES, workerCap: cap };
  if (economy) {
    world.rules.workerFood = ECONOMY.workerFood;
    world.rules.workerFoodStep = ECONOMY.workerFoodStep;
    world.rules.startStock = ECONOMY.startStock.slice();
    world.rules.paceSpread = 1; // 0.1.01: every worker its own walking pace (jobs walk in tiles)
  }
  // The ready-made jobs, tried on a copy of the world before anyone is in it.
  const planned = planReadyJobs(world);
  world.readyJobs = planned.jobs;
  world.startMessages = planned.left.map(({ k, name }) => `The ready-made ${name} job could not be made to work on this map for castle ${k + 1} and was left out.`);
  if (economy) {
    for (const c of world.castles) {
      // The first workers, at the door, facing away from the keep (as spawn.js does).
      const n = Math.min(ECONOMY.startWorkers, cap);
      const dir = compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E);
      for (let k = 0; k < n; k++) spawnWorker(world, c.owner, c.gateX, c.gateY, dir);
    }
  }
  // What each player sees from the start (the fog of war): the rules first work it out at the end
  // of tick 1, and the page shows the world before that (the start screen).
  rebuildSight(world);
  world.recording = true;
  return world;
}

/**
 * Builds and starts a match. Returns { world, scrollIds } with scrollIds[p] the ids of player
 * p's ready-made jobs in shelf order (Farmer, Woodcutter, Stone miner, Iron miner; one left out on
 * some map is missing). Each player's first workers wait at the door with no job (economy on),
 * except ECONOMY.startFarmers of them, who are handed the Farmer job; no job is managed (wanted
 * numbers are the player's to set), so new workers wait at the door too. All by commands, like
 * any player's.
 */
export function createMatch(options = {}) {
  const world = buildMatchWorld(options);
  const scrollIds = [];
  for (const [k, castle] of world.castles.entries()) {
    const p = castle.owner, ids = [];
    for (const scroll of world.readyJobs[k]) {
      if (applyCommand(world, { t: 'createScroll', p, scroll })) ids.push(world.lastScrollId);
    }
    scrollIds[p] = ids;
    const ws = world.workers, first = [];
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) first.push(workerHandle(world, i));
    const farmer = world.readyJobs[k].findIndex((s) => s.name === 'Farmer');
    const farmers = farmer >= 0 ? first.slice(0, ECONOMY.startFarmers) : [];
    if (farmers.length) applyCommand(world, { t: 'assign', p, workers: farmers, id: ids[farmer] });
    // The others wait at the door with no job (spawnWorker gives a worker with no brain at all).
    const waiting = first.slice(farmers.length);
    if (waiting.length) applyCommand(world, { t: 'assign', p, workers: waiting, id: -1 });
    // Without the economy (the benchmark's match) workers come out free and wait for a job: one
    // wanted on each job spreads them evenly over the four.
    if (!options.economy) for (const id of ids) applyCommand(world, { t: 'want', p, id, n: 1 });
  }
  return { world, scrollIds };
}

