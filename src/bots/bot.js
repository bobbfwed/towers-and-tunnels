// The computer opponent: a player that runs an economy and defends its castle, using nothing but
// the commands a person has (applyCommand: write scrolls, set wanted numbers). It plays by jobs and
// rounds like a person (PLAN section 2): the workers walk out by the steps of a job, work, walk home,
// unload and start again by themselves, and change job at the door by the wanted numbers it sets.
//
// 0.1.01, first stage of the rework for the new game (the 256 map, small home supplies, weaker hand
// weapons, keep archers, free workers from the keep). This stage plays without faults but does not
// attack yet:
//   - the economy uses the ready-made jobs every player finds on his shelf (Farmer, Woodcutter,
//     Stone miner, Iron miner: written in tiles and tried on every map by src/match.js), with
//     wanted numbers that grow with its crowd;
//   - its defence is keep archers (Shoot from the keep, up to ARCHERS_MAX, while it has wood for
//     arrows), gate guards with spears a few tiles out of its door, and menders for a damaged door.
// Scouting the road network, growing on rich places and the siege are the next stages (see
// .claude/briefs/m9-bot.md); none of that is in the code the page runs yet.
//
// What it looks at: only its own castle, its own workers, scrolls and stock. Nothing of the map or
// of the enemy (so the fog of war is kept trivially), and never a siege weapon's secret numbers.
//
// Use:
//   const memory = createBot(player, { world, seed });   // once, at the start of the match
//   every BOT_THINK_TICKS ticks: for (const c of botThink(world, memory)) issue(c);
// The memory is plain data, so JSON.parse(JSON.stringify(memory)) in the middle of a match changes
// nothing that follows. botThink is deterministic: the same world and memory give the same
// commands. No clock, no Math.random.

import {
  W_NONE, DIR_E, TICKS_PER_SECOND, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, RESOURCES, RES_WOOD,
  RES_STONE, RES_IRON_ORE, WEAPON_SPEAR, REPAIR_DOOR, ARCHERS_MAX, PIECE_DOOR,
} from '../sim/constants.js';
import {
  D_MOVE, D_TAKE, D_REBUILD, D_MAKE_WEAPON, D_GUARD, D_KEEP_ARCHER,
} from '../sim/directive-table.js';
import { findScroll } from '../sim/scrolls.js';
import { castleOf } from '../sim/directives.js';
import { P_STANDING } from '../sim/pieces.js';
import { playerBeaten } from '../sim/conquest.js';

/** How often the page (or a test) calls botThink, in ticks. */
export const BOT_THINK_TICKS = 20;

const MIN = 60 * TICKS_PER_SECOND;
const SEC = TICKS_PER_SECOND;

// ---------------------------------------------------------------------------------------------
// The plan: every number the bot plays by. One difficulty for now.
// ---------------------------------------------------------------------------------------------

export const BOT_PLAN = {
  normal: {
    // --- The economy (the ready-made jobs on the home supplies) ---
    farmMin: 1, farmMax: 4,            // farmers: the home field feeds about three to four for good
    farmShare: 0.5,                    // of the gatherers, this share farms (up to farmMax)
    woodShare: 0.5,                    // of the rest, this share cuts wood; the others mine stone
    oreFrom: 10,                       // one iron miner from this many workers
    oreEnough: 30,                     // ...while the stock holds less iron ore than this
    gatherMax: 14,                     // the home supplies keep about this many gatherers busy
    // --- Defence ---
    archersFrom: 6,                    // keep archers from this many workers...
    archerWood: 6,                     // ...while the stock holds this much wood (arrows cost wood)
    guardsFrom: 3 * MIN, guards: 2,    // gate guards from minute 3...
    guardsMoreFrom: 16, guardsMore: 4, // ...more from this many workers
    guardOut: 3, guardTicks: 60 * SEC, // tiles out of the door, and how long a guard stands there
    menders: 1, mendersHeavy: 2, heavyDamage: 300, // door menders (two when it has lost this much, or is broken)
  },
};

// The jobs the bot writes itself (the ready-made ones are found on its shelf by name).
const OWN_JOBS = [['archer', 'Keep archers', 4], ['guard', 'Gate guards', 1], ['mend', 'Door menders', 7]];
const READY_JOBS = [['farm', 'Farmer'], ['wood', 'Woodcutter'], ['stone', 'Stone miner'], ['ore', 'Iron miner']];

const step = (d, a = 0, b = 0, c = 0, lk = LIMIT_NONE, l = 0) => [d, a, b, c, lk, l];

/** The scroll definitions of its own jobs, for castle c (the door faces c.facing). */
function ownJobDefs(c, cfg) {
  const out = c.facing === undefined ? DIR_E : c.facing;
  return {
    archer: [step(D_KEEP_ARCHER)],
    guard: [step(D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 3 * SEC), step(D_MOVE, out, 0, 0, LIMIT_TILES, cfg.guardOut),
      step(D_GUARD, 0, 0, 0, LIMIT_TICKS, cfg.guardTicks)],
    mend: [step(D_TAKE, RES_WOOD), step(D_REBUILD, REPAIR_DOOR)],
  };
}

/**
 * A new bot for player `player`. options: { world, seed, level ('normal'), attack (kept for the
 * tools; this stage never attacks) }. Returns the bot's memory: plain data.
 */
export function createBot(player, options = {}) {
  const world = options.world || null;
  const seed = options.seed !== undefined ? options.seed : (world ? world.seed : 0) * 31 + player * 7919 + 17;
  const mem = {
    version: 2, player, level: options.level || 'normal', attack: options.attack !== false,
    rng: (Math.abs(seed | 0) % 2147483647) || 1,
    ids: {},          // job key -> scroll id (-1: not found or not written yet)
    written: false,   // its own jobs have been written (once; never again)
    status: 'starting',
    thinks: 0,
  };
  for (const [k] of OWN_JOBS) mem.ids[k] = -1;
  for (const [k] of READY_JOBS) mem.ids[k] = -1;
  return mem;
}

const stockOf = (world, p, r) => world.stock[p * RESOURCES.length + r];

/**
 * One think of the bot: the commands it gives now (possibly none), in the order they are to be
 * applied. Changes only its memory. Call every BOT_THINK_TICKS ticks.
 */
export function botThink(world, mem) {
  const out = [];
  const p = mem.player;
  if (world.over !== null || playerBeaten(world, p)) { mem.status = world.over !== null ? 'match over' : 'beaten'; return out; }
  const c = castleOf(world, p);
  if (!c) { mem.status = 'no castle'; return out; }
  const cfg = BOT_PLAN[mem.level] || BOT_PLAN.normal;
  mem.thinks++;

  // Its shelf: the ready-made jobs by name (each looked up once), and its own jobs, written once.
  // A job that cannot be found is simply not used: a refused or repeated createScroll would be a fault.
  for (const [k, name] of READY_JOBS) {
    if (mem.ids[k] >= 0) continue;
    for (const rec of world.scrolls) if (rec && rec.owner === p && !rec.custom && rec.name === name) { mem.ids[k] = rec.id; break; }
  }
  if (!mem.written) {
    const defs = ownJobDefs(c, cfg);
    let next = world.nextScrollId[p];
    for (const [k, name, colour] of OWN_JOBS) {
      out.push({ t: 'createScroll', p, scroll: { name, colour, custom: false, main: defs[k], stuck: [], done: [] } });
      mem.ids[k] = next++;
    }
    mem.written = true;
    mem.status = 'writing its jobs';
    return out;   // wanted numbers next think, once the scrolls exist
  }

  // Its workers and its castle.
  const ws = world.workers;
  let workers = 0;
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) workers++;
  const pc = world.pieces;
  const door = c.door >= 0 && pc.state[c.door] === P_STANDING ? pc.health[c.door] : 0;
  const doorDamage = door > 0 ? Math.max(0, pc.full[c.door] - door) : 0;
  let doorRuin = false;
  if (!(c.door >= 0)) {
    const ru = world.ruins;
    for (let r = 0; r < ru.count; r++) if (ru.used[r] && ru.owner[r] === p && ru.kind[r] === PIECE_DOOR) doorRuin = true;
  }
  const wood = stockOf(world, p, RES_WOOD), stone = stockOf(world, p, RES_STONE), ore = stockOf(world, p, RES_IRON_ORE);

  // Defence first: menders for a damaged door, gate guards, keep archers.
  const mend = doorRuin || doorDamage >= cfg.heavyDamage ? cfg.mendersHeavy : doorDamage > 0 ? cfg.menders : 0;
  let guard = 0;
  if (world.tick >= cfg.guardsFrom) guard = workers >= cfg.guardsMoreFrom ? cfg.guardsMore : cfg.guards;
  if (stone < 1 && wood < 1) guard = Math.min(guard, onJob(world, mem, 'guard', ws));
  let left = Math.max(0, workers - mend - guard);
  const archer = workers >= cfg.archersFrom && wood >= cfg.archerWood ? Math.min(ARCHERS_MAX, Math.max(0, workers - cfg.archersFrom + 1)) : (wood > 0 ? onJob(world, mem, 'archer', ws) : 0);
  left = Math.max(0, left - archer);

  // The economy shares the rest: food first (it buys workers), an iron miner, wood and stone.
  const gather = Math.max(1, left);
  const farm = mem.ids.farm >= 0 ? Math.max(cfg.farmMin, Math.min(cfg.farmMax, Math.round(Math.min(gather, cfg.gatherMax) * cfg.farmShare))) : 0;
  const oreN = mem.ids.ore >= 0 && workers >= cfg.oreFrom && ore < cfg.oreEnough ? 1 : 0;
  const rest = Math.max(0, gather - farm - oreN);
  let woodN = mem.ids.wood >= 0 ? Math.round(rest * cfg.woodShare) : 0;
  let stoneN = mem.ids.stone >= 0 ? rest - woodN : 0;
  if (mem.ids.stone < 0) woodN = rest;
  if (mem.ids.wood < 0 && mem.ids.stone >= 0) stoneN = rest;

  const wants = { farm, wood: woodN, stone: stoneN, ore: oreN, archer, guard, mend };
  for (const k of Object.keys(wants)) setWant(world, mem, k, wants[k], out);
  const archersIn = countArchers(world, p);
  mem.status = `${workers} workers, archers ${archersIn}/${archer}, guards ${onJob(world, mem, 'guard', ws)}/${guard}` + (mend ? ', mending' : '') + ', no attack yet';
  return out;
}

/** Workers of player mem.player on job `key`. */
function onJob(world, mem, key, ws) {
  const id = mem.ids[key];
  if (id < 0) return 0;
  const s = findScroll(world, mem.player, id);
  if (s < 0) return 0;
  let n = 0;
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.scroll[i] === s) n++;
  return n;
}

/** Its workers inside its keep (archers). */
function countArchers(world, p) {
  const ws = world.workers;
  let n = 0;
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p && ws.inKeep[i] !== 0) n++;
  return n;
}

/** Sets job `key`'s wanted number to n (a command only when it changes and the scroll exists). */
function setWant(world, mem, key, n, out) {
  const id = mem.ids[key];
  if (id < 0) return;
  const s = findScroll(world, mem.player, id);
  if (s < 0 || world.scrolls[s].custom) return;
  if (world.scrolls[s].want !== n) out.push({ t: 'want', p: mem.player, id, n });
}

/** A one-line account of what the bot is doing, for tools. */
export function botStatus(mem) { return mem.status; }
