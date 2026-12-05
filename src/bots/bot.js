// The computer opponent (milestone 7): a player that builds an economy, defends its castle and
// attacks, using nothing but the commands a person has (applyCommand: write scrolls, set wanted
// numbers, hand scrolls out). It plays by jobs and rounds like a person (PLAN section 2): every job
// is a scroll of timed Moves out to the work and the work itself; the workers walk home, unload and
// start again by themselves, and change job at the door by the wanted numbers the bot sets.
//
// Use:
//   const memory = createBot(player, { world, seed });   // once, at the start of the match
//   every BOT_THINK_TICKS ticks: for (const c of botThink(world, memory)) issue(c);
// The memory is plain data (numbers, strings, arrays, objects), so a match with a bot can be saved
// and replayed; JSON.parse(JSON.stringify(memory)) in the middle of a match changes nothing that
// follows. botThink is deterministic: the same world and memory give the same commands; its only
// randomness is a seeded number kept in the memory. No clock, no Math.random, no trigonometry
// (angles come from the rules' own SINE table).
//
// What it may look at. For now the bot sees the whole world (fog of war for bots is a later
// question): where its wood, field, boulders and ore are, the enemy's workers, door and keep. It
// never reads a siege weapon's two secret numbers (its strength factor and angle error): it aims as
// a player must, from where the shots landed (listEngines gives each weapon's last landing place).
//
// How it plans its jobs. createBot looks at the map once, before the first tick, the way a player
// looks before giving his first orders (it takes a few hundred milliseconds): for each job it writes
// a few candidate scrolls (timed Moves worked out from where the map generator put things relative
// to its door) and tries each with the real rules on a copy of the world (cloneForPreview: the same
// copy the page's path preview uses), a team of ghost workers per candidate; the candidate that
// brings most loads home without a worker dying or being trapped is the job. A ghost also walks the
// road to the enemy door, which gives the walks along it (as legs: see straightLegs), the tiles near
// the door from which those walks work (goodStarts), and the catapult's place. Mines are planned on
// the map (a ramp, a gallery to the ore or stone) and tried the same way. What playing taught: a
// worker's round starts wherever it stands within two tiles of the home tile, footpaths its own
// workers wear and craters change the ground, and a mine's ramp dug across another job's walk
// catches its workers (quarrymen collecting from the ramp's walls widen it into a pit); most of the
// planning code is there to keep the jobs working in spite of that.
//
// How it plays: a list of plain rules below (botThink), each "when this is true, issue these
// commands", with every number in BOT_PLAN. One difficulty, "normal", for now; easier and harder
// bots would differ only in that table.

import {
  W_NONE, DIR_DX, DIR_DY, LEVELS, WATER, FLAG_PATH, TICKS_PER_SECOND, WALK_TICKS, WALK_TICKS_DIAGONAL,
  LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, RES_WOOD, RES_STONE, RES_IRON_ORE, RES_FOOD, RES_IRON, RES_SHOT,
  RESOURCES, OBJ_PINE, OBJ_LEAF_TREE, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, OBJ_STORAGE, OBJ_SITE,
  BUILD_STORAGE, TOOL_AXE, TOOL_SHOVEL, WEAPON_SPEAR, WEAPON_SWORD, WEAPON_HANDS,
  ATTACK_DOOR, REPAIR_DOOR, REINFORCE_PIECES, REINFORCE_GROUND, ENGINE_CATAPULT, ENGINES,
  AMMO_SHOT, AIM_DEGREES_MAX, STRENGTH_MIN, STRENGTH_MAX, SINE, IRON_ORE, STONE, DIG_DOWN, DIG_LEVEL,
  KEEP_STONE_STEP, WORKER_CAP_MAX, PIECE_DOOR, TRAIL_MAX,
} from '../sim/constants.js';
import {
  D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_BUILD, D_SMELT, D_MAKE_TOOL, D_REINFORCE,
  D_REBUILD, D_MAKE_WEAPON, D_FIGHT, D_GUARD, D_ATTACK, D_ASSEMBLE, D_MAKE_AMMO, D_SUPPLY, D_ORDERS,
  D_FIRE,
} from '../sim/directive-table.js';
import { applyCommand } from '../sim/commands.js';
import { stepWorld } from '../sim/step.js';
import { findScroll } from '../sim/scrolls.js';
import { spawnWorker, workerHandle, ACT_UNLOAD_HOME, HOME_GAVE_UP } from '../sim/workers.js';
import { cloneForPreview, listEngines, trailTiles } from '../sim/roster.js';
import { castleOf } from '../sim/directives.js';
import { pieceAtCell, workerCapOf, P_STANDING } from '../sim/pieces.js';
import { playerBeaten } from '../sim/conquest.js';
import { isqrt } from '../sim/noise.js';
import { rngNext } from '../sim/rng.js';

/** How often the page (or a test) calls botThink, in ticks. */
export const BOT_THINK_TICKS = 20;

const MIN = 60 * TICKS_PER_SECOND;   // a game minute, in ticks
const SEC = TICKS_PER_SECOND;

// ---------------------------------------------------------------------------------------------
// The plan: every number the bot plays by. One difficulty for now.
// ---------------------------------------------------------------------------------------------

export const BOT_PLAN = {
  normal: {
    // --- The economy ---
    // The everyday jobs: shares of the workers left after guards, the party and the special jobs.
    // The field comes first, but no more farmers than it feeds: its crops and bushes grow back (one
    // unit each every 30 seconds), so a field feeds about one farmer for every 7 of them for ever,
    // and a few more while the food that stood at the start lasts. With no field at all, nobody farms.
    shares: { farm: 0.65, wood: 0.15, stone: 0.2 },
    sharesNoFood: { farm: 0, wood: 0.45, stone: 0.55 },
    farmMin: 2,                        // farmers it keeps while it has a field
    fieldsPerFarmer: 7,                // crops and bushes per farmer the field feeds for ever...
    standingPerFarmer: 200,            // ...and one more farmer for every this much food standing on it
    foodBuffer: 40,                    // food in stock that is enough while the castle is full
    woodPlenty: 150, stoneShort: 40,   // stock levels that shift workers between wood and stone
    boulderStonePerWorker: 40,         // quarrymen: one for every this much stone left in its boulders
    stoneMineFrom: 12, stoneMiners: 3, // stone mines: one miner from 12 workers, three per mine once the boulders are gone or the castle stops growing
    stonePlenty: 120,                  // stone in stock that is enough: one stone miner (none at twice it)
    mineMore: 8, mineCollect: 12 * SEC, // a mine's gallery goes on at most this far past its first find; its Collect's time limit
    ironFrom: 10, ironMiners: [1, 2], ironTwoFrom: 20, // iron miners from 10 workers, two from 20
    ironPlenty: 40,                    // iron and ore in stock that is enough: no iron miners
    smeltFromOre: 2,                   // a smelter crew while the stock holds this much iron ore
    hutFromWood: 30, hutFrom: 2 * MIN, // one storage hut, once this much wood is in
    capRoom: 3, capStoneSpare: 15, capTarget: 60, // stone to the keep (a bigger castle) when nearly full, up to this many workers
    packFrom: 9 * MIN, packFromStone: 60, // packing rock into the ground under the walls
    lateFrom: 8 * MIN, lateAfter: 3 * MIN, // "late": after this, the castle has not grown for this long
    // --- Defence ---
    guardsFrom: 4 * MIN, guards: 2, guardsLater: 3, guardsLaterFrom: 7 * MIN, // gate guards
    keepGuardsFrom: 6 * MIN, keepGuards: 2,
    attackedRange: 14,                 // enemy workers this close to its door count as an attack
    attackedExtra: 2, guardsMax: 6, attackedMemory: 3 * MIN, // more guards for a while after an attack
    lateGuardEvery: 5,                 // late in a match: a gate guard for every 5 workers (a keep guard for every 10)
    menders: 1, mendersHeavy: 2, heavyDamage: 300, // door menders (two when it has lost this much, or is broken)
    musterAt: 6, musterHold: 40 * SEC, musterRange: 30, // this many armed enemies near the door: everybody near home to the gate with a spear
    musterSee: 18,                     // ...counting armed enemies this far out (time to take a spear and stand at the gate first)
    lastStandKeep: 500,                // keep below this (or held, or enemies inside): everybody to the keep
    // --- Attack, way 1: the armed party that takes the keep ---
    assaultFrom: 13 * MIN, assaultJitter: 60 * SEC, // the first party about minute 13 (seeded, +-1 minute)
    partySize: 12, partyGrow: 4, partyMax: 26, partyRegroup: 60 * SEC, // and bigger after each party lost
    economyKeep: 10, economyKeepLate: 4, // workers it never takes from the everyday jobs for a party (late: fewer)
    partyMinLate: 4,                   // late, a party goes with this many if that is all it can spare
    partySpentBelow: 3,                // a party with fewer useful members than this is over
    partyStopShort: 9, partyFight: 15 * SEC, // where (tiles short of the enemy door) and how long it fights the guards
    partyHold: 120 * SEC,              // how long a member waits at the enemy keep before going home to re-arm
    partyStall: 45 * SEC,              // members at the enemy keep this long without taking it: they guard it instead (see partyRule)
    swordsFromIron: 1,                 // swords when the stock holds an iron a member, else spears
    // --- Attack, way 2: the catapult ---
    siegeFrom: 10 * MIN, siegeWood: 40, siegeRange: 25, engineers: 3, crew: 2, // when, the wood it wants first, tiles from the enemy keep
    rangingTiles: 12, rangingSamples: 2, // the first, ranging, throw: off to the side, this far; landings it waits for
    aimSamples: 3, onTarget: 2,        // landings it waits for before correcting; tiles from the keep's middle that count as on target
    aimBeyond: 10,                     // tenths of a tile beyond the keep's middle it aims at
    runnerTimeout: 120 * SEC,          // a runner not arrived by then is sent again
    siegeAfter: 4 * MIN,               // a party out this long at a door that still stands: the catapult may fire meanwhile
  },
};

// The jobs the bot writes, by key: its name on the shelf, its colour, and whether its wanted number
// is managed (true) or the bot hands it to chosen workers (false).
const JOBS = [
  ['farm', 'Fields', 1, true], ['wood', 'Woods', 0, true], ['stone', 'Quarry', 2, true], ['smine', 'Stone mine', 2, true], ['smine2', 'Stone mine 2', 2, true],
  ['iron', 'Iron mine', 3, true], ['smelt', 'Smelting', 5, true], ['hut', 'Hut', 6, true],
  ['mend', 'Menders', 7, true], ['mason', 'Keep stone', 2, true], ['pack', 'Ground packing', 4, true],
  ['gguard', 'Gate guard', 1, true], ['kguard', 'Keep guard', 1, true], ['party', 'Assault', 5, false],
  ['eng', 'Engineers', 6, false], ['crew', 'Catapult crew', 3, false], ['runner', 'Runner', 0, true],
  ['stand', 'Last stand', 5, false], ['muster', 'Muster', 1, false],
];
const JOB_KEYS = JOBS.map((j) => j[0]);
// Jobs whose workers the bot never takes for a party or a last stand (they are needed where they are).
const KEEP_FROM_PARTY = ['gguard', 'kguard', 'iron', 'smine', 'smine2', 'smelt', 'mend', 'eng', 'crew', 'runner', 'party', 'stand', 'muster'];

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const step = (d, a = 0, b = 0, c = 0, lk = LIMIT_NONE, l = 0) => [d, a, b, c, lk, l];
const diagonal = (d) => (d & 1) === 1;
/** Ticks for a straight walk of n tiles in direction d, in whole half seconds (at least half a second). */
function walkTime(n, d) {
  const t = n * (diagonal(d) ? WALK_TICKS_DIAGONAL : WALK_TICKS);
  const half = SEC / 2;
  return Math.max(half, Math.round(t / half) * half);
}
const timedMove = (d, path, n) => step(D_MOVE, d, path, 0, LIMIT_TICKS, walkTime(n, d));
const tileMove = (d, path, n) => step(D_MOVE, d, path, 0, LIMIT_TILES, Math.max(1, n));
const cheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/** The one of the 8 directions closest in angle to (vx, vy), in whole numbers (a diagonal's length taken as 99/70). */
function nearestDir(vx, vy) {
  let best = 0, bestScore = -Infinity;
  for (let d = 0; d < 8; d++) {
    const dot = DIR_DX[d] * vx + DIR_DY[d] * vy;
    const score = diagonal(d) ? dot * 70 : dot * 99;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

/** Tiles along direction d of the offset (dx, dy). */
function along(d, dx, dy) {
  return diagonal(d) ? Math.min(DIR_DX[d] * dx, DIR_DY[d] * dy) : DIR_DX[d] * dx + DIR_DY[d] * dy;
}

/** The bearing (0..359, 0 north, clockwise) of (dx, dy), from the rules' SINE table (no trigonometry). */
function bearing(dx, dy) {
  let best = 0, bestDot = -Infinity;
  for (let a = 0; a < 360; a++) {
    const dot = dx * SINE[a] - dy * SINE[(a + 90) % 360];
    if (dot > bestDot) { bestDot = dot; best = a; }
  }
  return best;
}
const dist = (dx, dy) => isqrt(dx * dx + dy * dy);
const dist10 = (dx, dy) => isqrt(100 * (dx * dx + dy * dy)); // in tenths of a tile

/** The next number of the bot's own seeded generator (kept in its memory as a plain number). */
function rand(mem, n) {
  const r = Uint32Array.of(mem.rng);
  const v = rngNext(r);
  mem.rng = r[0];
  return Math.floor((v * n) / 4294967296);
}

function otherCastle(world, p) {
  for (const c of world.castles) if (c.owner !== p) return c;
  return null;
}

function stockOf(world, p, r) { return world.stock[p * RESOURCES.length + r]; }

// ---------------------------------------------------------------------------------------------
// Planning: candidate jobs from the map, tried with the real rules on a copy of the world
// ---------------------------------------------------------------------------------------------

/** Where things are around castle c (relative to its home tile), as the jobs need them. */
function layout(world, c) {
  const gx = c.gateX, gy = c.gateY;
  const out = nearestDir(gx - c.x, gy - c.y);
  const left = (out + 6) & 7, right = (out + 2) & 7, back = (out + 4) & 7;
  const jx = gx + DIR_DX[out] * 3, jy = gy + DIR_DY[out] * 3;   // where the roads meet
  const o = world.objects;
  const trees = [], crops = [], bushes = [], boulders = [];
  for (let k = 0; k < o.count; k++) {
    const t = o.type[k];
    const dx = o.x[k] - gx, dy = o.y[k] - gy;
    if (dx * dx + dy * dy > 30 * 30) continue;
    if (t === OBJ_PINE || t === OBJ_LEAF_TREE) trees.push({ dx, dy });
    else if (t === OBJ_CROP) crops.push({ dx, dy });
    else if (t === OBJ_BUSH) bushes.push({ dx, dy });
    else if (t === OBJ_BOULDER) boulders.push({ dx, dy });
  }
  const mid = (list) => {
    if (!list.length) return null;
    let sx = 0, sy = 0;
    for (const q of list) { sx += q.dx; sy += q.dy; }
    return { dx: Math.round(sx / list.length), dy: Math.round(sy / list.length) };
  };
  const wood = mid(trees), food = mid(crops.length ? crops : bushes);
  const woodSide = wood && along(left, wood.dx, wood.dy) > 0 ? left : right;
  const fieldSide = food ? (along(left, food.dx, food.dy) > 0 ? left : right) : (woodSide === left ? right : left);
  return { gx, gy, out, left, right, back, jx, jy, trees, crops, bushes, boulders, wood, food, woodSide, fieldSide };
}

/** Is tile (x, y) dangerous to walk near: water on it, a drop of more than one level beside it, or the map's edge? */
function dangerAt(world, x, y) {
  const W = world.width, H = world.height;
  if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) return true;
  const g = world.top[y * W + x];
  if (world.cells[(y * W + x) * LEVELS + g + 1] === WATER) return true;
  for (let s = 0; s < 8; s++) if (Math.abs(world.top[(y + DIR_DY[s]) * W + x + DIR_DX[s]] - g) > 1) return true;
  return false;
}

/** Is any tile within r tiles of (x, y) dangerous (dangerAt)? */
function dangerNear(world, x, y, r) {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dangerAt(world, x + dx, y + dy)) return true;
  return false;
}

/**
 * How many tiles a worker can walk straight on from (x, y) in direction d, up to max, with nothing
 * dangerous within r tiles of its way (the area rule may turn it aside toward something it
 * noticed, so the margin matters as much as the line).
 */
function safeWalkOn(world, x, y, d, max, r) {
  let n = 0;
  for (; n < max; n++) {
    x += DIR_DX[d]; y += DIR_DY[d];
    if (dangerNear(world, x, y, r)) break;
  }
  return n;
}

/** The candidate Farmer jobs: along the road toward the field, across to it, Collect food. */
function farmCandidates(L) {
  if (!L.food) return [];
  const fx = Math.round(along(L.out, L.food.dx, L.food.dy)), fy = Math.round(along(L.fieldSide, L.food.dx, L.food.dy));
  const out = [];
  for (const a of [fx - 4, fx - 2, fx]) for (const b of [fy - 4, fy - 2]) {
    out.push([timedMove(L.out, 1, Math.max(2, a)), timedMove(L.fieldSide, 0, Math.max(1, b)),
      step(D_COLLECT, RES_FOOD, 0, 0, LIMIT_TICKS, 15 * SEC)]);
  }
  return out;
}

/** The candidate Woodcutter jobs: "follow path" toward the wood from the door, up the forest road; Collect wood; an axe at home. */
function woodCandidates(L) {
  if (!L.wood) return [];
  let near = 12;
  for (const t of L.trees) {
    const a = along(L.woodSide, t.dx - (L.jx - L.gx), t.dy - (L.jy - L.gy));
    if (a > 0 && a < near) near = a;
  }
  const out = [];
  const tail = [step(D_COLLECT, RES_WOOD, 0, 0, LIMIT_TICKS, 15 * SEC), step(D_HOME), step(D_MAKE_TOOL, TOOL_AXE, 0, 0, LIMIT_TICKS, 2 * SEC)];
  for (const k of [-1, 0, 2]) out.push([timedMove(L.woodSide, 1, 3 + Math.max(2, near - 2 + k)), ...tail.map((q) => q.slice())]);
  // The same, but first out along the main road to where the roads meet: a worker then comes home
  // along the main road, so its rounds start on it (on some maps the forest road branches off within
  // two tiles of the door, and a worker coming home along it starts its rounds on the branch).
  for (const k of [-1, 0, 2]) out.push([timedMove(L.out, 1, 3), timedMove(L.woodSide, 1, Math.max(2, near - 2 + k)), ...tail.map((q) => q.slice())]);
  return out;
}

/**
 * The candidate Quarry jobs: along the road to where the roads meet, then the straight walk that
 * passes the most boulders (never back toward the castle, never along the road to the enemy), to
 * about two tiles short of the first; Collect stone; a shovel at home.
 */
function stoneCandidates(world, L) {
  const safe = L.boulders.filter((b) => !dangerNear(world, L.gx + b.dx, L.gy + b.dy, 2));
  const ox = L.jx - L.gx, oy = L.jy - L.gy;
  const rays = [];
  for (let d = 0; d < 8; d++) {
    if (d === L.back || d === ((L.back + 1) & 7) || d === ((L.back + 7) & 7) || d === L.out) continue;
    let count = 0, first = Infinity;
    for (const b of safe) {
      const dx = b.dx - ox, dy = b.dy - oy;
      const ux = DIR_DX[d], uy = DIR_DY[d];
      let reach, a;
      if (ux === 0 || uy === 0) {
        a = dx * ux + dy * uy;
        const side = dx * uy - dy * ux;
        reach = a >= 1 && side >= -1 && side <= 1;
      } else {
        const p = dx * ux, q = dy * uy;
        a = Math.min(p, q);
        reach = p >= 0 && q >= 0 && p + q >= 2 && Math.abs(p - q) <= 2;
      }
      if (!reach) continue;
      count++;
      if (a < first) first = a;
    }
    if (count > 0) rays.push({ d, count, first });
  }
  rays.sort((a, b) => b.count - a.count || a.first - b.first || a.d - b.d);
  const out = [];
  for (const r of rays.slice(0, 5)) {
    for (const short of [2, 0]) for (const ticks of [12 * SEC, 6 * SEC]) {
      out.push([timedMove(L.out, 1, 3), timedMove(r.d, 0, Math.max(1, r.first - short)),
        step(D_COLLECT, RES_STONE, 0, 0, LIMIT_TICKS, ticks), step(D_HOME), step(D_MAKE_TOOL, TOOL_SHOVEL, 0, 0, LIMIT_TICKS, 2 * SEC)]);
    }
  }
  // Two legs to each of the nearest boulders (a straight walk may pass only stone in the ground,
  // which gives little: the trials then choose the walk to a boulder).
  const near = safe.filter((q) => q.dx * q.dx + q.dy * q.dy >= 9).sort((q, r) => (q.dx * q.dx + q.dy * q.dy) - (r.dx * r.dx + r.dy * r.dy) || q.dx - r.dx || q.dy - r.dy);
  for (const b of near.slice(0, QUARRY_BOULDERS)) {
    const ax = Math.abs(b.dx), ay = Math.abs(b.dy), sx = Math.sign(b.dx), sy = Math.sign(b.dy);
    const straightDir = ax > ay ? nearestDir(sx, 0) : nearestDir(0, sy), diagDir = nearestDir(sx, sy);
    const steps = [];
    if (Math.abs(ax - ay) > 0) steps.push(timedMove(straightDir, 0, Math.abs(ax - ay)));
    steps.push(timedMove(diagDir, 0, Math.max(1, Math.min(ax, ay) - 2)));
    out.push([...steps, step(D_COLLECT, RES_STONE, 0, 0, LIMIT_TICKS, 10 * SEC), step(D_HOME), step(D_MAKE_TOOL, TOOL_SHOVEL, 0, 0, LIMIT_TICKS, 2 * SEC)]);
  }
  return out;
}

/**
 * The candidate mine jobs for a material (iron ore, or stone once the boulders are used up): a walk
 * from the door (perhaps along the road first), a ramp dug down, and a level gallery until the
 * material is in reach; Collect it; a shovel at home. Lines are checked on the map first (floor, no
 * water, a roof over the gallery, the material in reach of it, the ramp's mouth off roads and away
 * from things, no ore or stone in the floor under or beside the gallery, which a worker collecting
 * would dig out and leave a pit), for the line every round after the first digs (a round starts
 * where the walk home ended, two tiles out along the first leg).
 */
function mineCandidates(world, L, material, res, rampMin, rampMax, corridor) {
  const W = world.width, H = world.height, cells = world.cells, top = world.top;
  const at = (x, y, z) => cells[(y * W + x) * LEVELS + z];
  const inside = (x, y) => x >= 3 && y >= 3 && x < W - 3 && y < H - 3;
  const solid = (m) => m !== 0 && m !== WATER;
  const oreNear = (x, y, f) => {
    if (at(x, y, f + 2) === material) return true;
    for (let s = 0; s < 8; s += 2) {
      if (at(x + DIR_DX[s], y + DIR_DY[s], f) === material || at(x + DIR_DX[s], y + DIR_DY[s], f + 1) === material) return true;
    }
    return false;
  };
  const floorClean = (x, y, f) => {
    if (at(x, y, f - 1) === material) return false;
    for (let s = 0; s < 8; s += 2) if (at(x + DIR_DX[s], y + DIR_DY[s], f - 1) === material) return false;
    return true;
  };
  const busy = new Uint8Array(W * H);
  const o = world.objects;
  for (let k = 0; k < o.count; k++) if (o.type[k]) busy[o.y[k] * W + o.x[k]] = 1;
  // No road, and none of the walks along it (the corridor its parties and runners take), within two
  // tiles where the ground over the miner is thin (less than five cells): a miner collecting from
  // the walls beside it widens the gallery sideways, and a walk cut there sends the walkers off
  // across the country, or stops them.
  const roadNear = (x, y) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const t = (y + dy) * W + x + dx;
      if ((world.flags[t] & FLAG_PATH) || (corridor && corridor[t])) return true;
    }
    return false;
  };
  const mouthOk = (x, y, f) => {
    if (top[y * W + x] < f + 5 && roadNear(x, y)) return false;
    if (top[y * W + x] >= f + 3) return true;
    if ((world.flags[y * W + x] & FLAG_PATH) || busy[y * W + x]) return false;
    for (let s = 0; s < 8; s++) {
      const nx = x + DIR_DX[s], ny = y + DIR_DY[s], g = top[ny * W + nx];
      if (pieceAtCell(world, nx, ny, g) >= 0 || pieceAtCell(world, nx, ny, g + 1) >= 0) return false;
      if ((world.flags[ny * W + nx] & FLAG_PATH) && top[y * W + x] < f + 2) return false;
    }
    return true;
  };
  // A straight walk of n tiles from (x, y) in direction d: a step up or down of at most one level
  // each tile, no water, no castle piece.
  const walkOk = (x, y, d, n) => {
    for (let k = 1; k <= n; k++) {
      const nx = x + DIR_DX[d], ny = y + DIR_DY[d];
      if (!inside(nx, ny) || Math.abs(top[ny * W + nx] - top[y * W + x]) > 1) return false;
      if (at(nx, ny, top[ny * W + nx] + 1) === WATER || pieceAtCell(world, nx, ny, top[ny * W + nx]) >= 0) return false;
      x = nx; y = ny;
    }
    return true;
  };
  // A ramp of `ramp` tiles from (sx, sy) in direction d, then a level gallery: returns the gallery
  // tile where ore first comes in reach (1..), 0 if the line is fit but finds none (or `needOre`
  // is false and the ramp is fit), -1 if it is not fit (no floor, water, no roof over the gallery,
  // the ramp's open mouth on a road or beside a piece, ore already at the ramp's foot).
  const line = (sx, sy, d, ramp, needOre) => {
    const z0 = top[sy * W + sx] + 1;
    const last = needOre ? ramp + 36 : ramp;
    for (let k = 1; k <= last; k++) {
      const x = sx + DIR_DX[d] * k, y = sy + DIR_DY[d] * k;
      if (!inside(x, y)) return -1;
      const f = k <= ramp ? z0 - k : z0 - ramp;
      if (f < 3 || !solid(at(x, y, f - 1))) return -1;
      for (let z = f - 1; z <= f + 2; z++) if (at(x, y, z) === WATER) return -1;
      if (k > ramp && top[y * W + x] < f + 3) return -1;
      if (!mouthOk(x, y, f)) return -1;
      if (k === ramp && oreNear(x, y, f)) return -1;
      if (k >= ramp && !floorClean(x, y, f)) return -1;
      if (k > ramp && oreNear(x, y, f)) return k - ramp;
    }
    return 0;
  };
  // How many tiles the gallery of that line can go on safely beyond its first find (a floor, a roof,
  // no water or hollow beside it), up to BOT_PLAN's mineMore: once the near ore or stone is used up,
  // later rounds dig on that far and no further (past it a miner would break into a cavern or the
  // ravine). The floor may hold ore here: the pocket is what the gallery goes through.
  const more = (sx, sy, d, ramp, found) => {
    const z0 = top[sy * W + sx] + 1, f = z0 - ramp;
    let n = 0;
    for (let k = ramp + found + 1; k <= ramp + found + BOT_PLAN.normal.mineMore; k++) {
      const x = sx + DIR_DX[d] * k, y = sy + DIR_DY[d] * k;
      if (!inside(x, y) || !solid(at(x, y, f - 1)) || top[y * W + x] < f + 3) break;
      let wet = false;
      for (let z = f - 1; z <= f + 3; z++) if (at(x, y, z) === WATER) wet = true;
      for (let q = 0; q < 8 && !wet; q += 2) {
        if (at(x + DIR_DX[q], y + DIR_DY[q], f) === WATER || at(x + DIR_DX[q], y + DIR_DY[q], f + 1) === WATER) wet = true;
        if (!solid(at(x + DIR_DX[q], y + DIR_DY[q], f - 1)) && at(x + DIR_DX[q], y + DIR_DY[q], f) === 0) wet = true; // an opening beside
      }
      if (wet) break;
      n++;
    }
    return n;
  };
  const plans = [];
  for (const first of [0, 3, 5, 7, 9]) {
    // With a first leg along the road out of the door, every round after the first starts two
    // tiles further out along it; without one, two tiles out along the walk itself.
    if (first > 0 && !walkOk(L.gx, L.gy, L.out, first + 2)) continue;
    for (let dir = 0; dir < 8; dir++) {
      if (dir === L.back || dir === ((L.back + 1) & 7) || dir === ((L.back + 7) & 7) || dir === L.out) continue;
      for (let walk = 3; walk <= 8; walk++) {
        const fx = L.gx + DIR_DX[L.out] * first, fy = L.gy + DIR_DY[L.out] * first;  // the first round's walk starts here
        const lx = first > 0 ? fx + DIR_DX[L.out] * 2 : fx + DIR_DX[dir] * 2;          // the later rounds'
        const ly = first > 0 ? fy + DIR_DY[L.out] * 2 : fy + DIR_DY[dir] * 2;
        if (!walkOk(fx, fy, dir, walk + (first > 0 ? 0 : 2)) || !walkOk(lx, ly, dir, walk)) continue;
        const sx = lx + DIR_DX[dir] * walk, sy = ly + DIR_DY[dir] * walk;
        for (let ramp = rampMin; ramp <= rampMax; ramp++) {
          const found = line(sx, sy, dir, ramp, true);
          if (found <= 0) continue;
          // The first round's own ramp, beside the later ones' when there is a first leg.
          if (first > 0 && line(fx + DIR_DX[dir] * walk, fy + DIR_DY[dir] * walk, dir, ramp, false) < 0) continue;
          const m = more(sx, sy, dir, ramp, found);
          plans.push({ first, dir, walk, ramp, gallery: found + Math.max(0, m - 1), cost: ramp + found + (first > 0 ? ramp : 0) + (walk + first) / 4 });
        }
      }
    }
  }
  plans.sort((a, b) => a.cost - b.cost || a.first - b.first || a.dir - b.dir || a.walk - b.walk || a.ramp - b.ramp);
  const out = [];
  for (const p of plans) {
    if (out.some((q) => q.dir === p.dir && Math.abs(q.first - p.first) <= 2 && Math.abs(q.walk - p.walk) <= 1 && Math.abs(q.ramp - p.ramp) <= 2)) continue;
    out.push(p);
    if (out.length >= 6) break;
  }
  return out.map((p) => [
    ...(p.first > 0 ? [tileMove(L.out, 0, p.first)] : []),
    tileMove(p.dir, 0, p.walk), step(D_DIG, p.dir, DIG_DOWN, 0, LIMIT_TILES, p.ramp),
    step(D_DIG, p.dir, DIG_LEVEL, material, LIMIT_TILES, p.gallery), step(D_COLLECT, res, 0, 0, LIMIT_TICKS, BOT_PLAN.normal.mineCollect),
    step(D_HOME), step(D_MAKE_TOOL, TOOL_SHOVEL, 0, 0, LIMIT_TICKS, 2 * SEC),
  ]);
}

/**
 * Tries candidate jobs with the real rules: one ghost worker per candidate on a copy of the world,
 * for `ticks` ticks. res[k]: the resource candidate k brings home (-1: none). Returns per candidate
 * { loads, gaveUp, failed } (loads brought home; rounds given up; failed: it died, or it was trapped:
 * pacing on a way home that is closed for TRAPPED_TICKS on end).
 * `watch(copy, ghosts, tick)` may look at the ghosts after every tick.
 */
function trial(world, p, c, candidates, res, ticks, watch = null) {
  const copy = cloneForPreview(world);
  const facing = nearestDir(c.gateX - c.x, c.gateY - c.y);
  const ghosts = [];
  for (let k = 0; k < candidates.length; k++) {
    const main = candidates[k];
    const i = spawnWorker(copy, p, c.gateX, c.gateY, facing);
    // work: the index of its Collect step; workAt: where it stood, and which way it faced, the first
    // time it began that step.
    const work = main.findIndex((s) => s[0] === D_COLLECT);
    const g = { i, gen: -1, res: res[k], loads: 0, gaveUp: 0, giving: false, paced: 0, failed: false, unloading: false, x: -1, y: -1, work, workAt: null, starts: [], home: true, tiles: new Set() };
    ghosts.push(g);
    if (i < 0) { g.failed = true; continue; }
    g.gen = copy.workers.gen[i];
    if (!applyCommand(copy, { t: 'createScroll', p, scroll: { name: '', colour: 0, custom: true, main } }) ||
      !applyCommand(copy, { t: 'assign', p, workers: [workerHandle(copy, i)], id: copy.lastScrollId })) g.failed = true;
  }
  for (let t = 0; t < ticks; t++) {
    stepWorld(copy);
    const ws = copy.workers;
    for (const g of ghosts) {
      if (g.failed) continue;
      if (ws.state[g.i] === W_NONE || ws.gen[g.i] !== g.gen) { g.failed = true; g.why = `died at ${g.x},${g.y} tick ${t}`; continue; }
      const giving = ws.homeWhy[g.i] === HOME_GAVE_UP;
      if (giving && !g.giving) g.gaveUp++;
      g.giving = giving;
      g.paced = ws.pacing[g.i] !== 0 ? g.paced + 1 : 0;
      if (g.paced >= TRAPPED_TICKS) { g.failed = true; g.why = `trapped at ${ws.x[g.i]},${ws.y[g.i]} tick ${t}`; continue; }
      const unloading = ws.action[g.i] === ACT_UNLOAD_HOME;
      if (unloading && !g.unloading && ws.loadAmount[g.i] > 0 && ws.loadRes[g.i] === g.res) g.loads++;
      g.unloading = unloading;
      g.x = ws.x[g.i]; g.y = ws.y[g.i];
      g.tiles.add(g.y * copy.width + g.x);
      // A round starts when a ghost that was walking home stands at home with no reason left to go.
      const homeNow = ws.homeWhy[g.i] !== 0;
      if (g.home && !homeNow && ws.step[g.i] === 0 && ws.list[g.i] === 0) {
        const at = ws.y[g.i] * copy.width + ws.x[g.i];
        if (!g.starts.includes(at)) g.starts.push(at);
      }
      g.home = homeNow;
      if (!g.workAt && g.work >= 0 && ws.list[g.i] === 0 && ws.step[g.i] === g.work && ws.homeWhy[g.i] === 0) {
        g.workAt = [ws.x[g.i], ws.y[g.i], ws.dir[g.i]];
      }
    }
    if (watch) watch(copy, ghosts, t);
  }
  return ghosts;
}

const TRAPPED_TICKS = 200;  // pacing this long on end: the worker is trapped (in a pit, behind a wall)
const QUARRY_BOULDERS = 3;  // quarry candidates that walk to each of this many nearest boulders

/**
 * A candidate tried by a team: `team` ghosts on the same job at once on one copy of the world
 * (several workers on one job dig pits faster where they collect from the ground, and get in one
 * another's way). Returns one result for the team: loads added up, rounds given up added up, failed
 * if any ghost failed; workAt (for boundCollect) is the first ghost's.
 */
function trialTeam(world, p, c, main, res, team, ticks) {
  const gs = trial(world, p, c, new Array(team).fill(main), new Array(team).fill(res), ticks);
  const r = { loads: 0, gaveUp: 0, failed: false, why: undefined, work: gs[0].work, workAt: gs[0].workAt, x: gs[0].x, y: gs[0].y, starts: [], tiles: new Set() };
  for (const g of gs) {
    r.loads += g.loads; r.gaveUp += g.gaveUp;
    for (const t of g.tiles) r.tiles.add(t);
    if (g.failed) { r.failed = true; r.why = g.why; }
    for (const t of g.starts) if (!r.starts.includes(t)) r.starts.push(t);
  }
  return r;
}

/**
 * Collect walks on the way the worker faces while nothing is in reach: once the near trees, crops or
 * boulders are used up, a worker looking for more would sooner or later walk into the ravine or a
 * pond. So each candidate's Collect gets a time limit no longer than the safe walk on from where the
 * ghost began it (and from two tiles further on, where the later rounds, which start a little out
 * from the door, begin it). A candidate with less than two safe tiles there fails.
 */
function boundCollect(world, candidates, results, out) {
  for (let k = 0; k < candidates.length; k++) {
    const r = results[k], main = candidates[k];
    if (r.failed || !r.workAt || r.work < 0) continue;
    const [x, y, d] = r.workAt;
    const safe = Math.min(safeWalkOn(world, x, y, d, 40, 2),
      safeWalkOn(world, x + 2 * DIR_DX[d], y + 2 * DIR_DY[d], d, 40, 2) + 2,
      safeWalkOn(world, x + 2 * DIR_DX[out], y + 2 * DIR_DY[out], d, 40, 2));
    if (safe < 2) { r.failed = true; r.why = `unsafe ${safe}`; continue; }
    const s = main[r.work];
    s[5] = Math.max(SEC, Math.min(s[5], walkTime(safe - 1, d)));
    // (A quarry no longer keeps away from stone lying open at the surface: Collect never takes the
    // floor of the next tile since 2026-12-05, so gathering there digs no pits.)
  }
}

/**
 * The route walked by the road ghost, as legs of at most LEG_TILES tiles: [direction, tiles], the
 * direction of each leg the one of the 8 nearest to where that stretch of the road goes. Long walks
 * along the road are written as these legs, each a Move with "follow path" in its own direction:
 * on the road the worker keeps to it, and where a footpath worn by its own workers branches off at
 * a bend, the leg's direction (the road's) wins the choice (one Move for the whole road would take
 * whichever branch lies clockwise).
 */
const LEG_TILES = 10;
function routeLegs(route, tiles, out) {
  const legs = [];
  let k = 0;
  while (k < tiles) {
    const n = Math.min(LEG_TILES, tiles - k);
    const a = route[Math.min(k, route.length - 1)], b = route[Math.min(k + n, route.length - 1)];
    const d = a && b && (a[0] !== b[0] || a[1] !== b[1]) ? nearestDir(b[0] - a[0], b[1] - a[1]) : out;
    legs.push([d, n]);
    k += n;
  }
  return legs;
}

/**
 * The route as straight legs of at most STRAIGHT_TILES tiles, each aimed (from where the legs before
 * it end) at the tile of the route that many tiles further on, so the walk keeps within a tile or
 * two of the road without following it.
 */
const STRAIGHT_TILES = 7, STRAIGHT_STARTS = 6;
function straightLegs(route, tiles, out) {
  const legs = [];
  if (!route.length) return [[out, tiles]];
  let x = route[0][0], y = route[0][1], k = 0;
  while (k < tiles) {
    const n = Math.min(STRAIGHT_TILES, tiles - k);
    const t = route[Math.min(k + n, route.length - 1)];
    const d = t[0] !== x || t[1] !== y ? nearestDir(t[0] - x, t[1] - y) : out;
    legs.push([d, n]);
    x += DIR_DX[d] * n; y += DIR_DY[d] * n;
    k += n;
  }
  return legs;
}

/**
 * The Moves that walk tiles from..to of the road (from the door), cut from the plan's legs; `path`
 * (when given) overrides whether they follow the road.
 */
function roadSteps(plan, from, to, path = plan.legPath) {
  const steps = [];
  let k = 0;
  for (const [d, n] of plan.legs) {
    const a = Math.max(from, k), b = Math.min(to, k + n);
    if (b > a) steps.push(tileMove(d, path, b - a));
    k += n;
  }
  return steps;
}

/**
 * The tiles within two of castle c's home tile from which the road walk (`walk`) reaches enemy
 * castle e's door. With `corridor` (a byte per tile), every tile the ghosts that got there stood
 * on is marked in it.
 */
function goodStarts(world, p, c, e, walk, corridor = null) {
  const copy = cloneForPreview(world);
  const ghosts = [];
  const out = nearestDir(c.gateX - c.x, c.gateY - c.y);
  const tiles = walk.reduce((n, q) => n + q[5], 0);
  if (!applyCommand(copy, { t: 'createScroll', p, scroll: { name: '', colour: 0, custom: true, main: [...walk, tileMove(out, 1, 4)] } })) return [];
  const id = copy.lastScrollId;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const x = c.gateX + dx, y = c.gateY + dy;
    const t = y * world.width + x;
    if (Math.abs(world.top[t] - world.top[c.gateY * world.width + c.gateX]) > 2) continue; // a castle piece, or no floor
    const i = spawnWorker(copy, p, x, y, out);
    if (i < 0) continue;
    applyCommand(copy, { t: 'assign', p, workers: [workerHandle(copy, i)], id });
    ghosts.push({ t, i, gen: copy.workers.gen[i], ok: false, tiles: [] });
  }
  for (let k = 0; k < tiles * 15 + 200; k++) {
    stepWorld(copy);
    const ws = copy.workers;
    let open = 0;
    for (const g of ghosts) {
      if (g.ok || ws.state[g.i] === W_NONE || ws.gen[g.i] !== g.gen) continue;
      g.tiles.push(ws.y[g.i] * world.width + ws.x[g.i]);
      if (cheb(ws.x[g.i], ws.y[g.i], e.gateX, e.gateY) <= 1) g.ok = true; else open++;
    }
    if (!open) break;
  }
  const good = ghosts.filter((g) => g.ok);
  if (corridor) for (const g of good) for (const t of g.tiles) corridor[t] = 1;
  return good.map((g) => g.t).sort((a, b) => a - b);
}

/**
 * The best candidate by loads brought home, less two for every round given up (never one whose
 * worker failed, nor one below minLoads), or null.
 */
function pick(candidates, results, minLoads) {
  let best = -1;
  const score = (r) => r.loads - 2 * (r.gaveUp | 0) - (r.offRoad ? 1000 : 0);
  for (let k = 0; k < candidates.length; k++) {
    const r = results[k];
    if (r.failed || r.loads < minLoads) continue;
    if (best < 0 || score(r) > score(results[best])) best = k;
  }
  return best < 0 ? null : candidates[best];
}

/**
 * Plans castle c's jobs for player p: the economy jobs tried on a copy of the world, the road to the
 * enemy door measured, the catapult's place found. Returns the plan (plain data).
 */
function makePlan(world, p) {
  const c = castleOf(world, p), e = otherCastle(world, p);
  if (!c || !e) return null;
  const L = layout(world, c);
  const plan = { home: [c.gateX, c.gateY], out: L.out, back: L.back, left: L.left, right: L.right, jobs: {} };

  // The road: a ghost following it from the door toward the enemy door; the tiles it walked when it
  // got there (within a tile of the enemy's home tile).
  const road = [tileMove(L.out, 1, 250)];
  const route = [];
  let arrive = -1;
  trial(world, p, c, [road], [-1], 1500, (copy, gs) => {
    const ws = copy.workers, i = gs[0].i;
    if (arrive >= 0 || i < 0 || ws.state[i] === W_NONE) return;
    const last = route[route.length - 1];
    if (!last || last[0] !== ws.x[i] || last[1] !== ws.y[i]) route.push([ws.x[i], ws.y[i], ws.stepTiles[i]]);
    if (cheb(ws.x[i], ws.y[i], e.gateX, e.gateY) <= 1) arrive = ws.stepTiles[i];
  });
  plan.roadTiles = arrive > 0 ? Math.max(1, arrive - 1) : Math.max(4, cheb(c.gateX, c.gateY, e.gateX, e.gateY) - 1);
  plan.route = route.map((q) => [q[0], q[1], q[2]]);
  // Which tiles near the door a round may start on for a job that walks the road (goodStarts): a
  // ghost starts on each tile within two of the home tile (where rounds start) and walks it; the
  // tiles from which it gets to the enemy door are good. Elsewhere a worker may be on the forest
  // road that branches off near the door, or two rows beside the road, and walk off into the country
  // (or the ravine). The tiles those walks cross are the corridor that mines keep away from.
  // Two ways to write the walk along the road: straight legs that keep close to it (no road
  // following: footpaths that its own workers wear during the match cannot lead them astray), or
  // legs that follow it. The straight ones are used when they get to the enemy door from the home
  // tile and from at least STRAIGHT_STARTS of the tiles around it.
  plan.legs = straightLegs(plan.route, plan.roadTiles, L.out);
  plan.legPath = 0;
  const corridor = new Uint8Array(world.width * world.height);
  plan.goodStarts = goodStarts(world, p, c, e, roadSteps(plan, 0, plan.roadTiles), corridor);
  const homeTile = c.gateY * world.width + c.gateX;
  if (!plan.goodStarts.includes(homeTile) || plan.goodStarts.length < STRAIGHT_STARTS) {
    plan.legs = routeLegs(plan.route, plan.roadTiles, L.out);
    plan.legPath = 1;
    corridor.fill(0);
    plan.goodStarts = goodStarts(world, p, c, e, roadSteps(plan, 0, plan.roadTiles), corridor);
  }
  // Farm, wood and stone candidates, each tried by a team of ghosts on its own copy of the world (so
  // that candidates do not use up one another's trees, crops and boulders).
  const farm = farmCandidates(L), wood = woodCandidates(L), stone = stoneCandidates(world, L);
  const all = [...farm, ...wood, ...stone];
  const res = [...farm.map(() => RES_FOOD), ...wood.map(() => RES_WOOD), ...stone.map(() => RES_STONE)];
  const results = all.map((main, k) => trialTeam(world, p, c, main, res[k], k >= farm.length + wood.length ? 4 : 3, 5000));
  // A job whose rounds start off the good tiles cannot lend its workers to the road jobs (parties,
  // engineers, crews, runners): it is chosen only when no candidate starts its rounds on them.
  for (const r of results) r.offRoad = r.starts.some((t) => !plan.goodStarts.includes(t));
  boundCollect(world, all, results, L.out);
  const split = (list, from) => results.slice(from, from + list.length);
  plan.jobs.farm = pick(farm, split(farm, 0), 6);
  plan.jobs.wood = pick(wood, split(wood, farm.length), 6);
  plan.jobs.stone = pick(stone, split(stone, farm.length + wood.length), 4);
  // The mines keep away from the tiles its farmers and quarrymen walk, as from the road walks: a
  // ramp dug across their walk would catch them, and quarrymen collecting stone from its walls widen
  // it into a pit (the trials try each job alone, so they cannot see that). The stone mine keeps
  // away from the iron mine's ramp too.
  const keepOff = corridor.slice();
  const walked = (list, from, job) => { if (job) for (const t of results[from + list.indexOf(job)].tiles) keepOff[t] = 1; };
  walked(farm, 0, plan.jobs.farm);
  walked(stone, farm.length + wood.length, plan.jobs.stone);

  // The enemy keep's middle.
  const pc = world.pieces;
  const ek = e.keep >= 0 ? e.keep : -1;
  plan.enemyKeep = ek >= 0 ? [pc.x[ek] + (pc.sx[ek] >> 1), pc.y[ek] + (pc.sy[ek] >> 1)] : [e.x, e.y];
  plan.enemyHome = [e.gateX, e.gateY];
  plan.enemyIn = (nearestDir(e.gateX - e.x, e.gateY - e.y) + 4) & 7;

  // The catapult's place: the first tile of the road within siegeRange of the enemy keep, then two
  // tiles off the road to the side (on firm ground, no drop or water beside).
  plan.site = null;
  const range = BOT_PLAN.normal.siegeRange;
  for (const q of route) {
    if (dist(q[0] - plan.enemyKeep[0], q[1] - plan.enemyKeep[1]) <= range) {
      for (const side of [L.left, L.right]) {
        let ok = true;
        for (let k = 1; k <= 2; k++) if (dangerAt(world, q[0] + DIR_DX[side] * k, q[1] + DIR_DY[side] * k)) ok = false;
        if (ok) { plan.site = { tiles: q[2], side, x: q[0] + DIR_DX[side] * 2, y: q[1] + DIR_DY[side] * 2 }; break; }
      }
      if (plan.site) break;
    }
  }

  // The iron mine and the stone mine (longer trials: the first round digs the ramp and gallery).
  for (const [key, material, r, lo, hi] of [['iron', IRON_ORE, RES_IRON_ORE, 6, 16], ['smine', STONE, RES_STONE, 3, 10]]) {
    plan.jobs[key] = null;
    let list = mineCandidates(world, L, material, r, lo, hi, keepOff);
    let results = list.map((main) => trialTeam(world, p, c, main, r, 3, 10000));
    plan.jobs[key] = pick(list, results, 8);
    if (key === 'iron' && plan.jobs.iron) for (const t of results[list.indexOf(plan.jobs.iron)].tiles) keepOff[t] = 1;
    // Stone it must have (spears, shot, a bigger castle): with no mine clear of the walks along the
    // road (and no quarry), one that only keeps clear of the road itself, then one that brings less.
    if (key === 'smine' && !plan.jobs.smine && !plan.jobs.stone) {
      list = mineCandidates(world, L, material, r, lo, hi, null);
      results = list.map((main) => trialTeam(world, p, c, main, r, 3, 10000));
      plan.jobs[key] = pick(list, results, 8) || pick(list, results, 4);
      // That mine may cut the straight walks, which leave the road where it bends: the walks along
      // the road then follow it instead (the mine keeps clear of the road itself).
      if (plan.jobs.smine && plan.legPath === 0) {
        plan.legs = routeLegs(plan.route, plan.roadTiles, L.out);
        plan.legPath = 1;
        plan.goodStarts = goodStarts(world, p, c, e, roadSteps(plan, 0, plan.roadTiles));
      }
    }
    // A second stone mine, on another line (its own gallery: miners sharing one get in each other's
    // way less, and it doubles what can be mined once the boulders are gone).
    if (key === 'smine' && plan.jobs.smine) {
      const line = (m) => JSON.stringify(m.filter((q) => q[0] === D_MOVE || q[0] === D_DIG).map((q) => q[1]));
      const first = line(plan.jobs.smine);
      const others = list.map((m, k) => (line(m) === first ? { failed: true, loads: 0 } : results[k]));
      plan.jobs.smine2 = pick(list, others, 8);
    }
  }

  // Jobs at the castle, written from its layout. A round starts wherever its worker stood when it
  // came within reach of the door (up to two tiles from the home tile), so a walk counted in tiles
  // ends in a different place from round to round. The walks into the castle therefore go further
  // than needed, straight in through the door, and end against the keep: being blocked there is
  // what the "when stuck" list answers (the keep's mason hands over its stone, the packer packs, a
  // guard stands guard there).
  plan.stuck = {};
  plan.jobs.smelt = [step(D_SMELT), step(D_WAIT, 0, 0, 0, LIMIT_TICKS, 10 * SEC)];
  const hutWalk = L.wood ? Math.max(3, Math.round(along(L.woodSide, L.wood.dx, L.wood.dy) / 2)) : 6;
  plan.jobs.hut = [step(D_TAKE, RES_WOOD), timedMove(L.out, 1, 3), timedMove(L.woodSide, 1, hutWalk), step(D_BUILD, BUILD_STORAGE)];
  // Menders mend the door (and raise it again from its ruin) with wood, of which there is plenty.
  // Not the stone walls: a siege weapon knocking at them would swallow every stone the castle has,
  // and its spears and shot need it more (walls do not decide a siege; the door and the keep do).
  plan.jobs.mend = [step(D_TAKE, RES_WOOD), step(D_REBUILD, REPAIR_DOOR)];
  plan.jobs.mason = [step(D_TAKE, RES_STONE), tileMove(L.back, 0, 9), step(D_REINFORCE, REINFORCE_PIECES)];
  plan.stuck.mason = [step(D_REINFORCE, REINFORCE_PIECES)];
  plan.jobs.pack = [step(D_TAKE, RES_STONE), tileMove(L.back, 0, 9), step(D_REINFORCE, REINFORCE_GROUND)];
  plan.stuck.pack = [step(D_REINFORCE, REINFORCE_GROUND)];
  plan.jobs.gguard = [step(D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 3 * SEC), tileMove(L.out, 0, 3), step(D_GUARD)];
  // A keep guard (and everybody in a last stand): a spear, in through the door to the keep, guard.
  // Stuck (blocked by the keep, or no spear to be had): guard there for a minute, then try again.
  plan.jobs.kguard = [step(D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 3 * SEC), tileMove(L.back, 0, 9), step(D_GUARD)];
  plan.stuck.kguard = [step(D_GUARD, 0, 0, 0, LIMIT_TICKS, 60 * SEC)];
  plan.jobs.stand = plan.jobs.kguard.map((s) => s.slice());
  // Mustered against a mass attack: a spear at the door, two tiles out, guard there (a worker standing
  // still strikes first at anyone who walks up to it).
  plan.jobs.muster = [step(D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 3 * SEC), tileMove(L.out, 0, 2), step(D_GUARD)];
  plan.stuck.stand = plan.stuck.kguard.map((s) => s.slice());
  plan.jobs.party = partySteps(plan, WEAPON_SPEAR);
  if (plan.site) {
    const s = plan.site;
    const to = [...roadSteps(plan, 0, s.tiles), tileMove(s.side, 0, 2)];
    plan.jobs.eng = [step(D_TAKE, RES_WOOD), ...to, step(D_ASSEMBLE, ENGINE_CATAPULT)];
    // The crew carry the shot themselves (five each), hand it over and fire until it is gone; a
    // time limit sends home one whose mate never came (a catapult needs two to fire).
    plan.jobs.crew = [step(D_MAKE_AMMO, AMMO_SHOT), ...to, step(D_SUPPLY, 0, 0, 0, LIMIT_TICKS, 10 * SEC), step(D_FIRE, 0, 0, 0, LIMIT_TICKS, 70 * SEC)];
    // A weapon still loaded (its crew was called off while it held shot, when its party went in) has
    // no room for more, and Supply fails: then the crew fire what it holds and supply again after.
    plan.stuck.crew = [step(D_FIRE, 0, 0, 0, LIMIT_TICKS, 70 * SEC)];
    plan.jobs.runner = [...to, step(D_ORDERS, L.out, 0, 50, LIMIT_TICKS, 30 * SEC)];
  }
  return plan;
}

/**
 * The armed party's scroll: a weapon at home, the road to a few tiles short of the enemy's gate
 * guards, a fight there all together (a guard standing still strikes first at whoever walks up to
 * it; walking past one by one, a party loses three for one), the rest of the road, the door (for as
 * long as a weapon lasts), then in through the broken door to the keep, where it waits: armed workers
 * standing at a keep with none of its owner's fighters there hold it. The walk in is five tiles: a
 * member ends the door step on the enemy's home tile or up to two tiles further out, so it ends one
 * to three tiles from the keep (within reach to hold it). It waits rather than fights or guards:
 * those steps give the round up when a chase is blocked by a wall, while a waiting worker still
 * fights whoever strikes it (and every defender on guard does). Every scroll repeats: a party whose
 * door still stands when the weapons are worn finds the way in closed, walks home, takes new
 * weapons and comes back, which is what a siege needs. (No "when stuck" list: being blocked by a
 * door that still stands must send it home for new weapons.)
 */
function partySteps(plan, weapon, arm = true, fight = true, guardKeep = false) {
  return [
    // A weapon at home; while the stock cannot pay for one, a one-tick wait instead, so that the
    // members go back out with what they hold (a Make weapon the stock cannot pay for would keep
    // them retrying at home).
    arm ? step(D_MAKE_WEAPON, weapon, 0, 0, LIMIT_TICKS, 3 * SEC) : step(D_WAIT, 0, 0, 0, LIMIT_TICKS, 1),
    ...roadSteps(plan, 0, plan.roadTiles - BOT_PLAN.normal.partyStopShort),
    // (When the enemy has few armed workers left, a one-tick wait instead: the fight scatters the
    // party, and some then come to the door off its rows.)
    fight ? step(D_FIGHT, 0, 0, 0, LIMIT_TICKS, BOT_PLAN.normal.partyFight) : step(D_WAIT, 0, 0, 0, LIMIT_TICKS, 1),
    // The last stretch follows the road, which ends on the rows of the enemy door (straight legs
    // carry a start two rows off the road all the way, and a walk in from there hits the wall).
    ...roadSteps(plan, plan.roadTiles - BOT_PLAN.normal.partyStopShort, plan.roadTiles, 1),
    step(D_ATTACK, ATTACK_DOOR, 0, 0, LIMIT_TICKS, weapon === WEAPON_SWORD ? 50 * SEC : 20 * SEC),
    tileMove(plan.enemyIn, 0, 5),
    // Two minutes at the keep (holding it takes half a minute), then home for new weapons and back:
    // one that ended up somewhere useless does not stand there for ever. A hold that has stalled (an
    // armed defender keeps coming within reach of the keep and the waiting members never strike
    // it): they guard the keep instead, striking whoever comes near, for the same time.
    step(guardKeep ? D_GUARD : D_WAIT, 0, 0, 0, LIMIT_TICKS, BOT_PLAN.normal.partyHold),
  ];
}

// ---------------------------------------------------------------------------------------------
// The bot's memory
// ---------------------------------------------------------------------------------------------

/**
 * A new bot for player `player`. options: { world (the match at its start: the bot plans its jobs
 * from it), seed (for its own generator; default from the world's seed and the player),
 * level ('normal'), attack (false: economy and defence only, no parties and no catapult; for tests
 * and quiet games) }. Returns the bot's memory: plain data.
 */
export function createBot(player, options = {}) {
  const world = options.world || null;
  const seed = options.seed !== undefined ? options.seed : (world ? world.seed : 0) * 31 + player * 7919 + 17;
  const mem = {
    version: 1, player, level: options.level || 'normal', attack: options.attack !== false,
    rng: (Math.abs(seed | 0) % 2147483647) || 1,
    plan: null,
    ids: {},
    jitter: 0,
    attacked: -1,           // the tick enemies were last seen near its door
    party: { wave: 0, size: 0, members: [], launched: -1, lost: -1, weapon: WEAPON_SPEAR, arm: true, fight: true, atKeep: -1, guardKeep: false },
    siege: { stage: 0, slot: -1, phase: 0, x: -1, y: -1, set: null, sent: -1, samples: [], seen: -1, runners: 0, onTarget: 0, fired: 0, factor: 0, error: 0 },
    stand: false,
    mustered: -1,           // the tick a mass of armed enemies was last seen near its door (-1: none lately)
    hutWanted: 0,
    food: -1,               // food standing on its field (counted every few thinks; -1: not yet)
    fields: 0,              // crops and bushes on its field (counted with the food)
    boulders: -1,           // stone in boulders near its quarry (counted with the food)
    most: 0, grown: 0,      // the most workers it has had, and when it last had more than before
    late: false,            // the castle has stopped growing (see botThink)
    status: 'planning',
    thinks: 0,
  };
  for (const k of JOB_KEYS) mem.ids[k] = -1;
  mem.jitter = rand(mem, 2 * BOT_PLAN.normal.assaultJitter + 1) - BOT_PLAN.normal.assaultJitter;
  if (world) mem.plan = makePlan(world, player);
  return mem;
}

// ---------------------------------------------------------------------------------------------
// Looking at the world (once per think)
// ---------------------------------------------------------------------------------------------

/** What the bot needs to know this think, counted in one pass over the workers. */
function look(world, mem) {
  const p = mem.player, ws = world.workers;
  const c = castleOf(world, p), e = otherCastle(world, p);
  const v = {
    c, e, tick: world.tick, workers: 0, trapped: 0, armed: 0, onJob: {}, handles: [], enemyNear: 0, enemyInside: 0, ownAtEnemy: 0, ownAtEnemyDoor: 0,
    enemyArmed: 0, enemyArmedNear: 0, enemyArmedComing: 0, stock: {},
  };
  for (const k of JOB_KEYS) v.onJob[k] = 0;
  const slotKey = {};
  for (const k of JOB_KEYS) {
    const id = mem.ids[k];
    if (id >= 0) { const s = findScroll(world, p, id); if (s >= 0) slotKey[s] = k; }
  }
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    if (ws.owner[i] !== p) {
      if (ws.weapon[i] !== WEAPON_HANDS) v.enemyArmed++;
      if (c && ws.weapon[i] !== WEAPON_HANDS && cheb(ws.x[i], ws.y[i], c.gateX, c.gateY) <= BOT_PLAN.normal.musterSee) v.enemyArmedComing++;
      if (c && cheb(ws.x[i], ws.y[i], c.gateX, c.gateY) <= BOT_PLAN.normal.attackedRange) {
        v.enemyNear++;
        if (ws.weapon[i] !== WEAPON_HANDS) v.enemyArmedNear++;
      }
      if (c && cheb(ws.x[i], ws.y[i], c.x, c.y) <= 7) v.enemyInside++;
      continue;
    }
    v.workers++;
    if (ws.weapon[i] !== WEAPON_HANDS) v.armed++;
    // Its own workers inside the enemy's walls, or near its door, not counting trapped ones (pacing on
    // a way home that is closed, as in a crater): those are lost to it, and must not stop its catapult
    // for ever.
    const trapped = ws.homeWhy[i] !== 0 && ws.pacing[i] !== 0;
    if (trapped) v.trapped++;
    if (e && !trapped && cheb(ws.x[i], ws.y[i], e.x, e.y) <= 6) v.ownAtEnemy++;   // inside its walls
    if (e && !trapped && cheb(ws.x[i], ws.y[i], e.gateX, e.gateY) <= 12) v.ownAtEnemyDoor++;
    const s = ws.scroll[i];
    const key = s >= 0 && slotKey[s] !== undefined ? slotKey[s] : null;
    if (key) v.onJob[key]++;
    v.handles.push({ i, h: workerHandle(world, i), job: key, d: c ? cheb(ws.x[i], ws.y[i], c.gateX, c.gateY) : 0, trapped });
  }
  for (const r of [RES_WOOD, RES_STONE, RES_IRON_ORE, RES_FOOD, RES_IRON, RES_SHOT]) v.stock[r] = stockOf(world, p, r);
  v.cap = c ? workerCapOf(world, c) : 0;
  const pc = world.pieces;
  v.door = c && c.door >= 0 && pc.state[c.door] === P_STANDING ? pc.health[c.door] : 0;
  v.doorDamage = v.door > 0 ? Math.max(0, pc.full[c.door] - v.door) : 0;
  v.keep = c && c.keep >= 0 && pc.state[c.keep] === P_STANDING ? pc.health[c.keep] : 0;
  v.hold = c ? c.hold | 0 : 0;
  v.enemyDoorDown = !!e && !(e.door >= 0 && pc.state[e.door] === P_STANDING);
  // A broken door leaves a ruin, which menders can raise again.
  v.doorRuin = false;
  if (c && c.door < 0) {
    const ru = world.ruins;
    for (let r = 0; r < ru.count; r++) if (ru.used[r] && ru.owner[r] === p && ru.kind[r] === PIECE_DOOR) v.doorRuin = true;
  }
  return v;
}

/**
 * Its field, counted every so often: the crops and bushes within reach of it (fields: they stay when
 * used up and grow back) and the food standing on them now (standing).
 */
function foodLeft(world, mem) {
  const plan = mem.plan, o = world.objects;
  let standing = 0, fields = 0;
  for (let k = 0; k < o.count; k++) {
    const t = o.type[k];
    if (t !== OBJ_CROP && t !== OBJ_BUSH) continue;
    if (cheb(o.x[k], o.y[k], plan.home[0], plan.home[1]) <= 24) { standing += o.amount[k]; fields++; }
  }
  return { standing, fields };
}

/** Stone still lying in boulders within reach of its quarry's walk (around where the roads meet). */
function bouldersLeft(world, mem) {
  const plan = mem.plan, o = world.objects;
  const jx = plan.home[0] + DIR_DX[plan.out] * 3, jy = plan.home[1] + DIR_DY[plan.out] * 3;
  let n = 0;
  for (let k = 0; k < o.count; k++) if (o.type[k] === OBJ_BOULDER && cheb(o.x[k], o.y[k], jx, jy) <= 26) n += o.amount[k];
  return n;
}

/** Its storage huts: { built, site }. */
function huts(world, p) {
  const o = world.objects;
  let built = 0, site = 0;
  for (let k = 0; k < o.count; k++) {
    if (o.variant[k] !== p) continue;
    if (o.type[k] === OBJ_STORAGE) built++;
    else if (o.type[k] === OBJ_SITE && o.kind[k] === BUILD_STORAGE) site++;
  }
  return { built, site };
}

// ---------------------------------------------------------------------------------------------
// Thinking: the rules, in order
// ---------------------------------------------------------------------------------------------

/**
 * One think of the bot: the commands it gives now (possibly none), in the order they are to be
 * applied. Changes only its memory. Call every BOT_THINK_TICKS ticks.
 */
export function botThink(world, mem) {
  const out = [];
  const p = mem.player;
  if (world.over !== null || playerBeaten(world, p)) { mem.status = world.over !== null ? 'match over' : 'beaten'; return out; }
  if (!mem.plan) mem.plan = makePlan(world, p);   // (only when createBot was not given the world)
  const plan = mem.plan;
  if (!plan) { mem.status = 'no castle'; return out; }
  const cfg = BOT_PLAN[mem.level] || BOT_PLAN.normal;
  mem.thinks++;
  const v = look(world, mem);
  if (mem.thinks % 10 === 1 || mem.food < 0) {
    const f = foodLeft(world, mem);
    mem.food = f.standing; mem.fields = f.fields; mem.boulders = bouldersLeft(world, mem);
  }
  // Late: the castle has not grown for a while (it is as big as it gets, or its losses keep up with
  // its growth): parties go with whatever can be spared. Fields grow back, so food never runs out.
  if (v.workers > mem.most) { mem.most = v.workers; mem.grown = v.tick; }
  mem.late = v.tick >= cfg.lateFrom && v.tick - mem.grown >= cfg.lateAfter;
  const noFood = mem.fields === 0;
  const notes = [];

  // Rule 1. Its jobs exist: any job that is missing is written (the first think writes them all).
  ensureJobs(world, mem, out);

  // Rule 2. Workers it did not place itself (the match's first farmer, workers on other scrolls)
  // join its jobs: they are handed no scroll, so they take the job shortest of workers.
  if (mem.thinks === 1) {
    const ws = world.workers, loose = [];
    for (const w of v.handles) if (w.job === null && ws.scroll[w.i] >= 0) loose.push(w.h);
    if (loose.length) out.push({ t: 'assign', p, workers: loose, id: -1 });
  }

  // Rule 3. Attacked: enemy workers near its door (or inside its walls) are remembered for a while.
  if (v.enemyNear > 0 || v.enemyInside > 0) mem.attacked = v.tick;
  const underAttack = mem.attacked >= 0 && v.tick - mem.attacked < cfg.attackedMemory;

  // Rule 4. Losing well: its keep held by enemy fighters, or nearly broken: everybody it can spare
  // takes a weapon and goes to the keep.
  const standNow = v.keep > 0 && (v.hold > 0 || v.keep < cfg.lastStandKeep || v.enemyInside >= 3);
  if (standNow && !mem.stand) {
    const hs = v.handles.filter((w) => w.job !== 'stand' && w.job !== 'kguard' && w.job !== 'party').map((w) => w.h);
    if (hs.length && mem.ids.stand >= 0) out.push({ t: 'assign', p, workers: hs, id: mem.ids.stand });
    mem.stand = true;
  } else if (!standNow && mem.stand && v.enemyInside === 0 && v.hold === 0) {
    const hs = v.handles.filter((w) => w.job === 'stand').map((w) => w.h);
    if (hs.length) out.push({ t: 'assign', p, workers: hs, id: -1 });
    mem.stand = false;
  }
  if (mem.stand) notes.push('last stand');

  // Rule 4b. Muster: many armed enemies near its door: every worker near home that the everyday jobs
  // can spare takes a spear and stands at the gate, until the door has been clear of them a while.
  if (!mem.stand && v.enemyArmedComing >= cfg.musterAt) mem.mustered = v.tick;
  const musterNow = !mem.stand && mem.mustered >= 0 && v.tick - mem.mustered < cfg.musterHold;
  if (musterNow) {
    const hs = v.handles.filter((w) => !KEEP_FROM_PARTY.includes(w.job) && w.d <= cfg.musterRange).map((w) => w.h);
    if (hs.length && mem.ids.muster >= 0) {
      out.push({ t: 'assign', p, workers: hs, id: mem.ids.muster });
      for (const w of v.handles) if (hs.includes(w.h)) w.job = 'muster';
    }
    notes.push(`mustered ${v.handles.filter((w) => w.job === 'muster').length}`);
  } else if (mem.mustered >= 0) {
    const hs = v.handles.filter((w) => w.job === 'muster').map((w) => w.h);
    if (hs.length) out.push({ t: 'assign', p, workers: hs, id: -1 });
    for (const w of v.handles) if (w.job === 'muster') w.job = null;
    mem.mustered = -1;
  }

  // Rule 5. Defence: gate guards from about minute 4, keep guards from about minute 6, more for a
  // while after an attack; menders when the door is damaged or broken.
  let gguard = 0, kguard = 0;
  if (v.tick >= cfg.guardsFrom) gguard = v.tick >= cfg.guardsLaterFrom ? cfg.guardsLater : cfg.guards;
  if (v.tick >= cfg.keepGuardsFrom) kguard = cfg.keepGuards;
  if (underAttack && v.tick >= cfg.guardsFrom / 2) { gguard = Math.min(cfg.guardsMax, gguard + cfg.attackedExtra); kguard = Math.max(kguard, 1); }
  // Late, with few workers left: guards in proportion (the rest are wanted for the parties).
  if (mem.late) { gguard = Math.min(gguard, Math.floor(v.workers / cfg.lateGuardEvery)); kguard = Math.min(kguard, Math.floor(v.workers / (cfg.lateGuardEvery * 2))); }
  const mend = v.doorDamage > 0 || v.doorRuin ? (v.doorDamage >= cfg.heavyDamage || v.doorRuin ? cfg.mendersHeavy : cfg.menders) : 0;
  if (gguard + kguard) notes.push(`guards ${v.onJob.gguard + v.onJob.kguard}/${gguard + kguard}`);
  if (mend) notes.push('mending');

  // Rule 6. The special economy jobs: an iron miner and smelting, one storage hut, stone to the
  // keep for a bigger castle, packed ground under the walls.
  // (Trapped workers cannot work: the jobs are shared among the others.)
  const W = v.workers - v.trapped;
  const iron = plan.jobs.iron && v.stock[RES_IRON] + v.stock[RES_IRON_ORE] < cfg.ironPlenty
    ? (W >= cfg.ironTwoFrom ? cfg.ironMiners[1] : W >= cfg.ironFrom ? cfg.ironMiners[0] : 0) : 0;
  const smelt = v.stock[RES_IRON_ORE] >= cfg.smeltFromOre || (v.onJob.smelt > 0 && v.stock[RES_IRON_ORE] > 0) ? 1 : 0;
  const hut = huts(world, p);
  if (!hut.built && (hut.site || (v.tick >= cfg.hutFrom && v.stock[RES_WOOD] >= cfg.hutFromWood))) mem.hutWanted = 1;
  if (hut.built) mem.hutWanted = 0;
  const mason = W >= v.cap - cfg.capRoom && v.cap < Math.min(WORKER_CAP_MAX, cfg.capTarget) &&
    v.stock[RES_STONE] >= cfg.capStoneSpare + KEEP_STONE_STEP / 5 ? 1 : 0;
  const pack = v.tick >= cfg.packFrom && v.stock[RES_STONE] >= cfg.packFromStone ? 1 : 0;

  // Rule 7. Attack, way 1: the armed party (rules in partyRule).
  if (mem.attack) partyRule(world, mem, v, cfg, out, notes);

  // Rule 8. Attack, way 2: the catapult (rules in siegeRule). Its engineers and crew follow the road
  // to the weapon, so the bot hands those jobs to chosen workers that will start on the road (as it
  // does the party), and takes them off again when they are not needed.
  const siege = mem.attack ? siegeRule(world, mem, v, cfg, out, notes) : { eng: 0, crew: 0, runner: 0 };
  staff(world, mem, v, 'eng', siege.eng, out);
  staff(world, mem, v, 'crew', siege.crew, out);

  // Rule 9. The everyday jobs share whoever is left: food first (but no more than the field feeds,
  // nor than the castle has room to turn into workers), the rest wood and stone. The wanted numbers add up
  // to the workers it has, so no job is left "fuller than the rest" and new workers go where wanted.
  const shares = noFood ? cfg.sharesNoFood : cfg.shares;
  const fixed = gguard + kguard + mend + iron + smelt + mem.hutWanted + mason + pack + v.onJob.eng + v.onJob.crew + v.onJob.runner +
    v.onJob.party + v.onJob.stand + v.onJob.muster;
  const free = Math.max(0, W - fixed);
  const full = W >= v.cap - 1 && v.stock[RES_FOOD] >= cfg.foodBuffer;
  const feeds = Math.max(cfg.farmMin, Math.round(mem.fields / cfg.fieldsPerFarmer) + Math.floor(mem.food / cfg.standingPerFarmer));
  let farm = noFood ? 0 : Math.max(full ? 1 : cfg.farmMin, Math.min(feeds, Math.round(free * (full ? shares.farm / 4 : shares.farm))));
  // Wood and stone by what the stock holds: less wood once plenty is in, more stone while short.
  const ww = shares.wood * (v.stock[RES_WOOD] >= cfg.woodPlenty * 2 ? 0.3 : v.stock[RES_WOOD] >= cfg.woodPlenty ? 0.6 : 1);
  const sw = shares.stone * (v.stock[RES_STONE] < cfg.stoneShort ? 1.5 : 1);
  const rest = Math.max(0, free - farm);
  let wood = Math.max(1, Math.round((rest * ww) / (ww + sw)));
  let stone = Math.max(1, rest - wood);
  // Stone from the boulders while they last (no more quarrymen than the stone left in them keeps
  // busy), and from the stone mines (the first starts early: its first round digs the ramp and the
  // gallery). Workers left over once the food is gone stay on wood and the quarry as placeholders:
  // they are the ones the next armed party takes.
  let smine = 0, smine2 = 0;
  if (plan.jobs.smine && (W >= cfg.stoneMineFrom || mem.late)) {
    smine = !mem.late && mem.boulders > 0 ? 1 : Math.min(cfg.stoneMiners, Math.max(1, Math.floor(W / 4)));
    if (plan.jobs.smine2 && smine > 1) smine2 = smine;
    // Plenty of stone in stock: fewer miners (late in a match their hands are wanted elsewhere).
    if (v.stock[RES_STONE] >= cfg.stonePlenty * 2) { smine = 0; smine2 = 0; } else if (v.stock[RES_STONE] >= cfg.stonePlenty) { smine = Math.min(smine, 1); smine2 = 0; }
  }
  const quarry = plan.jobs.stone ? Math.min(stone, Math.max(mem.boulders > 0 ? 1 : 0, Math.ceil(mem.boulders / cfg.boulderStonePerWorker))) : 0;
  stone = Math.max(0, stone - smine - smine2);
  if (plan.jobs.stone) { wood += Math.max(0, stone - quarry); stone = quarry; } else { wood += stone; stone = 0; }
  if (mem.stand) { farm = 0; wood = 0; stone = 0; smine = 0; smine2 = 0; }

  // Rule 10. Guards' rounds never end (Guard here does not), so a guard job that got more workers
  // than it wants keeps them: the extra ones are handed back to the everyday jobs.
  for (const [key, n] of [['gguard', gguard], ['kguard', kguard]]) {
    if (mem.stand || v.onJob[key] <= n) continue;
    const extra = v.handles.filter((w) => w.job === key).sort((a, b) => b.i - a.i).slice(0, v.onJob[key] - n).map((w) => w.h);
    out.push({ t: 'assign', p, workers: extra, id: -1 });
  }
  const wants = {
    farm, wood, stone, smine, smine2, iron, smelt, hut: mem.hutWanted, mend, mason, pack, gguard, kguard,
    runner: 0,
  };
  for (const k of Object.keys(wants)) setWant(world, mem, k, wants[k], out);

  mem.status = [`${W} workers`, ...notes].join(', ');
  return out;
}

/** Writes any of its jobs that does not exist yet (or was deleted). */
function ensureJobs(world, mem, out) {
  const p = mem.player;
  let next = world.nextScrollId[p];
  for (const [key, name, colour] of JOBS) {
    const main = mem.plan.jobs[key];
    if (!main) continue;
    const id = mem.ids[key];
    if (id >= 0) {
      const s = findScroll(world, p, id);
      if (s >= 0 && world.scrolls[s].name === name) continue;
    }
    const stuck = (mem.plan.stuck && mem.plan.stuck[key]) || [];
    out.push({ t: 'createScroll', p, scroll: { name, colour, custom: false, main, stuck, done: [] } });
    mem.ids[key] = next++;
  }
}

/** Sets job `key`'s wanted number to n (a command only when it changes). */
function setWant(world, mem, key, n, out) {
  const id = mem.ids[key];
  if (id < 0 || !mem.plan.jobs[key]) return;
  const s = findScroll(world, mem.player, id);
  // A job written this think has no record yet: its wanted number starts unmanaged (-1).
  const now = s >= 0 ? world.scrolls[s].want : -1;
  if (now !== n) out.push({ t: 'want', p: mem.player, id, n });
}

// ---------------------------------------------------------------------------------------------
// Attack, way 1: the armed party
// ---------------------------------------------------------------------------------------------

function partyRule(world, mem, v, cfg, out, notes) {
  const party = mem.party, p = mem.player;
  if (mem.ids.party < 0 || !v.e) return;
  // Members still alive (by handle), and of those the ones still of use: not trapped (pacing back
  // and forth on a way home that is closed, as in a crater it cannot climb out of).
  const ws = world.workers;
  const byHandle = {};
  for (const w of v.handles) byHandle[w.h] = w.i;
  party.members = party.members.filter((h) => byHandle[h] !== undefined);
  const trapped = party.members.filter((h) => ws.homeWhy[byHandle[h]] !== 0 && ws.pacing[byHandle[h]] !== 0);
  if (party.launched >= 0 && party.members.length - trapped.length < cfg.partySpentBelow) {
    // Wiped out (or all but a few, or trapped): come back bigger, after a while. Those left are let
    // go (they walk home, if they can, and take an everyday job there).
    if (party.members.length) out.push({ t: 'assign', p, workers: party.members, id: -1 });
    party.members = [];
    party.launched = -1;
    party.lost = v.tick;
  }
  if (party.launched >= 0) {
    // While a party is out: if the stock can no longer pay for its weapons, its first step becomes
    // a wait (see partySteps), and a Make weapon again once it can (with some to spare, so that it
    // does not flip back and forth).
    const need = party.weapon === WEAPON_SWORD ? RES_IRON : RES_STONE;
    const canArm = party.arm ? v.stock[need] > 0 && v.stock[RES_WOOD] > 0 : v.stock[need] >= party.members.length && v.stock[RES_WOOD] >= party.members.length;
    // Members at the enemy keep this long without taking it (an armed defender keeps coming within
    // reach, and waiting members do not strike it): from then on they guard the keep.
    if (v.ownAtEnemy >= cfg.partySpentBelow) { if (party.atKeep < 0) party.atKeep = v.tick; } else party.atKeep = -1;
    const guardKeep = party.guardKeep || (party.atKeep >= 0 && v.tick - party.atKeep >= cfg.partyStall);
    if (canArm !== party.arm || guardKeep !== party.guardKeep) {
      party.arm = canArm;
      party.guardKeep = guardKeep;
      mem.plan.jobs.party = partySteps(mem.plan, party.weapon, canArm, party.fight, guardKeep);
      out.push({ t: 'editScroll', p, id: mem.ids.party, scroll: { name: 'Assault', colour: 5, custom: false, main: mem.plan.jobs.party, stuck: [], done: [] } });
    }
    // A party with hardly anyone armed left (no stone for weapons) facing an enemy with nobody armed:
    // its own armed workers (guards included) are not needed at home; they join the party, whose
    // holders must be armed to hold the keep.
    const armedMembers = party.members.filter((h) => ws.weapon[byHandle[h]] !== WEAPON_HANDS).length;
    if (v.enemyArmed === 0 && armedMembers < cfg.partySpentBelow) {
      const join = v.handles.filter((w) => w.job !== 'party' && ws.weapon[w.i] !== WEAPON_HANDS && startsOnRoad(world, mem, w.i)).map((w) => w.h);
      if (join.length) {
        out.push({ t: 'assign', p, workers: join, id: mem.ids.party });
        for (const h of join) party.members.push(h);
      }
    }
    notes.push(`assault ${party.members.length} out (wave ${party.wave})${party.arm ? '' : ', no weapons left'}`);
    return;
  }
  const first = cfg.assaultFrom + mem.jitter;
  if (v.tick < first) return;
  if (party.lost >= 0 && v.tick - party.lost < cfg.partyRegroup) { notes.push('regrouping'); return; }
  if (mem.stand) return;
  // The party it wants: bigger after every wave that was wiped out. It goes when that many can be
  // spared from the economy, or, once the food is gone (no more workers will come), with what it
  // has if that is at least the first party's size.
  const late = mem.late;
  // Late, with more armed workers than the enemy: the gate guards but one may go too; late, with
  // the enemy door down: every armed worker but one (the last blow of a siege).
  const guardsGo = late && v.armed > v.enemyArmed;
  const allArmedGo = late && v.enemyDoorDown;
  let keptGuard = false;
  const spare = v.handles.filter((w) => {
    if (w.trapped) return false;
    if (guardsGo && w.job === 'gguard') { if (keptGuard) return true; keptGuard = true; return false; }
    if (allArmedGo && ws.weapon[w.i] !== WEAPON_HANDS && w.job !== 'party') { if (keptGuard) return true; keptGuard = true; return false; }
    return !KEEP_FROM_PARTY.includes(w.job);
  });
  const ready = spare.filter((w) => startsOnRoad(world, mem, w.i));
  const available = Math.min(spare.length - (allArmedGo ? 0 : late ? cfg.economyKeepLate : cfg.economyKeep), ready.length);
  let size = Math.min(cfg.partyMax, cfg.partySize + party.wave * cfg.partyGrow);
  if (available < size && late && available >= cfg.partyMinLate) size = available;
  if (available < size) { notes.push(`party ${Math.max(0, available)}/${size}`); return; }
  const weapon = v.stock[RES_IRON] >= size * cfg.swordsFromIron ? WEAPON_SWORD : WEAPON_SPEAR;
  const need = weapon === WEAPON_SWORD ? [RES_WOOD, RES_IRON] : [RES_WOOD, RES_STONE];
  // The workers nearest to its door, from the everyday jobs (those that will start on the road);
  // armed ones first when the stock cannot pay a weapon for everybody.
  ready.sort((a, b) => a.d - b.d || a.i - b.i);
  const canPay = v.stock[need[0]] >= size && v.stock[need[1]] >= size;
  if (!canPay) ready.sort((a, b) => (ws.weapon[b.i] !== WEAPON_HANDS) - (ws.weapon[a.i] !== WEAPON_HANDS) || a.d - b.d || a.i - b.i);
  const armedReady = ready.slice(0, size).filter((w) => ws.weapon[w.i] !== WEAPON_HANDS).length;
  // Weapons for all from the stock; or, late, with the weapons they hold if enough hold one.
  const arm = canPay;
  if (!canPay && !(late && armedReady >= cfg.partyMinLate)) { notes.push('party waits for weapons'); return; }
  // Rewrite the party's scroll for the weapon of this wave (nobody follows it now).
  const fight = v.enemyArmed * 2 >= size;
  if (weapon !== party.weapon || arm !== party.arm || fight !== party.fight || party.guardKeep) {
    party.weapon = weapon;
    party.arm = arm;
    party.fight = fight;
    party.guardKeep = false;
    mem.plan.jobs.party = partySteps(mem.plan, weapon, arm, fight);
    out.push({ t: 'editScroll', p, id: mem.ids.party, scroll: { name: 'Assault', colour: 5, custom: false, main: mem.plan.jobs.party, stuck: [], done: [] } });
  }
  const chosen = ready.slice(0, size).map((w) => w.h);
  out.push({ t: 'assign', p, workers: chosen, id: mem.ids.party });
  party.members = chosen;
  party.size = size;
  party.launched = v.tick;
  party.atKeep = -1;
  party.wave++;
  notes.push(`assault of ${size} sent (wave ${party.wave})`);
}

// ---------------------------------------------------------------------------------------------
// Attack, way 2: the catapult
// ---------------------------------------------------------------------------------------------

// Siege stages: 0 not yet, 1 assembling, 2 aiming (runners and corrections), 3 on target.
function siegeRule(world, mem, v, cfg, out, notes) {
  const r = { eng: 0, crew: 0, runner: 0 };
  const plan = mem.plan, sg = mem.siege, p = mem.player;
  if (!plan.site || mem.ids.eng < 0 || mem.stand) return r;
  if (v.tick < cfg.siegeFrom) return r;
  const mine = listEngines(world, p, ENGINE_SCRATCH);
  let e = null;
  for (const rec of mine) {
    if (cheb(rec.x, rec.y, plan.site.x, plan.site.y) <= 3 && (!e || (rec.ready && !e.ready))) e = rec;
  }
  if (!e || !e.ready) {
    // Assembling: engineers carry wood while the stock can spare it, no more of them than the
    // site still needs loads (an engineer arriving at a finished weapon would found a second one).
    if (sg.stage > 1) { sg.set = null; sg.samples = []; sg.onTarget = 0; }
    sg.stage = 1;
    const missing = e ? e.missing[RES_WOOD] : ENGINES[ENGINE_CATAPULT].cost[RES_WOOD];
    if (v.stock[RES_WOOD] >= cfg.siegeWood || e) r.eng = Math.min(cfg.engineers, Math.ceil(missing / 5));
    notes.push(e ? `catapult being assembled (${missing} wood to go)` : 'catapult planned');
    return r;
  }
  if (sg.stage < 2) { sg.stage = 2; sg.x = e.x; sg.y = e.y; }
  // Hold fire while its own men are inside the enemy's walls, or at its door when the door is down
  // (they are about to go in): a shot kills whoever is where it lands, and its craters would leave
  // the party standing too low to hold the keep. The crew leave the weapon (handed back to the
  // everyday jobs); they come back when the way is clear.
  if (v.ownAtEnemy > 0 || (v.enemyDoorDown && v.ownAtEnemyDoor > 0)) {
    notes.push('catapult holds fire (own men inside)');
    return r;
  }
  // Its turn: the party comes first (the catapult's craters by the keep, from shots that fall short
  // while it is being aimed, would leave a party standing too low to hold the keep). So it fires only
  // once a party has gone and none is out, or one has been knocking at a door that still stands for
  // a long while (a siege: then the catapult helps).
  const party = mem.party;
  const siegeLong = party.launched >= 0 && v.tick - party.launched >= cfg.siegeAfter && !v.enemyDoorDown;
  if (party.wave < 1 || (party.launched >= 0 && !siegeLong)) {
    notes.push('catapult ready, waiting for its turn');
    return r;
  }
  r.crew = v.stock[RES_STONE] >= 10 || e.shot > 0 ? cfg.crew : 0;
  aim(world, mem, e, cfg, out, notes);
  return r;
}

/**
 * Puts n workers on job `key` (one the bot hands out itself): more from the everyday jobs, those
 * nearest the door that will start on the road, or the extra ones back to the everyday jobs.
 */
function staff(world, mem, v, key, n, out) {
  const p = mem.player, ws = world.workers;
  if (mem.ids[key] < 0) return;
  const on = v.handles.filter((w) => w.job === key);
  if (on.length > n) {
    const extra = on.sort((a, b) => b.i - a.i).slice(0, on.length - n).map((w) => w.h);
    out.push({ t: 'assign', p, workers: extra, id: -1 });
    for (const w of on) if (extra.includes(w.h)) w.job = null;
    return;
  }
  if (on.length === n) return;
  const ready = v.handles.filter((w) => !w.trapped && (w.job === null || ROAD_JOBS.includes(w.job)) && startsOnRoad(world, mem, w.i));
  ready.sort((a, b) => a.d - b.d || a.i - b.i);
  const chosen = ready.slice(0, n - on.length);
  if (!chosen.length) return;
  out.push({ t: 'assign', p, workers: chosen.map((w) => w.h), id: mem.ids[key] });
  for (const w of chosen) w.job = key;   // (so that no other rule this think takes them too)
}

// "Orders written, no runner sent yet" (a tick no match reaches; plain data, unlike Infinity).
const Infinity_TICK = 2147483647;

// Records listEngines fills (reused between thinks; not part of any bot's memory).
const ENGINE_SCRATCH = [];

/**
 * Aiming, as a player must: the bot knows where it wants the shots and sees where each shot of its
 * weapon lands (listEngines: lastX, lastY, lastTick), never the weapon's own strength factor and
 * angle error. It works in three stages:
 *   ranging: a runner sets a short throw off to the side of the road (into open country, where a
 *     shot harms nobody and cuts no road its parties walk); from where those shots land it works
 *     out how much further or shorter than the table this weapon throws (its factor, in percent)
 *     and how many degrees off (its error);
 *   aiming: a runner sets the throw that, with that factor and error, lands just beyond the middle
 *     of the enemy keep (a shot a little short then still hits the keep, and one a little long falls
 *     behind it, away from the side its party comes in by);
 *   correcting: after a few more landings it works the factor and error out again from those and
 *     sends a runner with new orders, until the landings are on the keep; then it stops.
 * It waits for each runner to arrive (the weapon's settings tick changes) and only counts shots
 * that landed after that.
 */
function aim(world, mem, e, cfg, out, notes) {
  const sg = mem.siege, plan = mem.plan;
  const row = ENGINES[ENGINE_CATAPULT];
  if (sg.slot !== e.slot) {
    // A new weapon (the first, or one built after the last broke): it throws in its own way.
    sg.slot = e.slot; sg.set = null; sg.samples = []; sg.seen = -1; sg.phase = 0; sg.fired = e.fired;
  }
  // A landing after the last orders arrived: remember it.
  if (sg.set && e.settingsTick >= sg.sent && e.lastTick > Math.max(sg.seen, e.settingsTick)) {
    sg.seen = e.lastTick;
    sg.samples.push([e.lastX, e.lastY]);
    if (sg.samples.length > 8) sg.samples.shift();
  }
  const tx = plan.enemyKeep[0] - e.x, ty = plan.enemyKeep[1] - e.y;
  const ta = bearing(tx, ty), td = dist10(tx, ty) + cfg.aimBeyond;
  if (!sg.set) {
    // Ranging: a short throw to the side the weapon stands on, as the table says it would go.
    sg.phase = 1;
    sg.set = settingsFor(plan.site.side * 45, cfg.rangingTiles * 10, 100, 0, row);
    sg.sent = Infinity_TICK;
    notes.push('catapult: ranging orders written');
    return;
  }
  if (sg.sent === Infinity_TICK) {
    // Orders written, no runner yet (nobody stood on the road when they were written).
    if (sendRunner(world, mem, out)) notes.push(`catapult: runner sent (${sg.runners})`);
    else notes.push('catapult: waiting for a runner');
    return;
  }
  if (e.settingsTick < sg.sent) {
    // A runner lost on the way (killed, or it never set off): send another with the same orders.
    if (world.tick - sg.sent > cfg.runnerTimeout) { sg.sent = Infinity_TICK; notes.push('catapult: runner lost'); return; }
    notes.push(`catapult: runner on the way (${sg.runners} sent)`);
    return;
  }
  const need = sg.phase === 1 ? cfg.rangingSamples : cfg.aimSamples;
  if (sg.samples.length < need) {
    const what = sg.phase === 1 ? 'ranging' : sg.phase === 3 ? 'on target' : 'firing';
    notes.push(`catapult ${what} (${e.fired} shots, ${sg.runners} runners)`);
    return;
  }
  // Where the shots land on average.
  let sx = 0, sy = 0;
  for (const q of sg.samples) { sx += q[0]; sy += q[1]; }
  const n = sg.samples.length;
  const mx = Math.round(sx / n), my = Math.round(sy / n);
  sg.samples = [];
  if (sg.phase >= 2 && cheb(mx - plan.enemyKeep[0], my - plan.enemyKeep[1], 0, 0) <= cfg.onTarget) {
    sg.phase = 3; sg.onTarget++;
    notes.push(`catapult on target (${e.fired} shots, ${sg.runners} runners)`);
    return;
  }
  // The weapon's own throw, as a player works it out: how far it threw for the strength it was
  // given (its factor, in percent), and how many degrees off its shots went (its error).
  const set = sg.set;
  const seenDir = bearing(mx - e.x, my - e.y), seenDist = dist10(mx - e.x, my - e.y);
  const off = ((seenDir - (set.dir * 45 + set.deg) + 540) % 360) - 180;
  const nominal = row.rangeMin * 10 + ((row.rangeMax - row.rangeMin) * 10 * set.strength) / 100;
  const factor = Math.max(50, Math.min(160, Math.round((seenDist * 100) / nominal)));
  sg.factor = factor; sg.error = off;
  sg.set = settingsFor(ta, td, factor, off, row);
  sg.phase = 2;
  sg.sent = Infinity_TICK;
  notes.push('catapult: corrected orders written');
}

/** Settings (compass direction, degrees, strength) that throw `d10` tenths of a tile on bearing `a`, for a weapon with that factor and error. */
function settingsFor(a, d10, factor, error, row) {
  const want = ((a - error) % 360 + 360) % 360;
  let dir = Math.round(want / 45) % 8;
  let deg = ((want - dir * 45 + 540) % 360) - 180;
  deg = Math.max(-AIM_DEGREES_MAX, Math.min(AIM_DEGREES_MAX, deg));
  const base = (d10 * 100) / factor;    // the throw it needs as the table counts it, tenths
  const strength = Math.round(((base - row.rangeMin * 10) * 100) / ((row.rangeMax - row.rangeMin) * 10));
  return { dir, deg, strength: Math.max(STRENGTH_MIN, Math.min(STRENGTH_MAX, strength)) };
}

/**
 * Writes the runner's orders into its scroll and sends the worker nearest the door with them (one
 * of the everyday jobs that will start its round on the road). Returns false, and does nothing,
 * when there is nobody to send just now.
 */
function sendRunner(world, mem, out) {
  const p = mem.player, plan = mem.plan, sg = mem.siege;
  const c = castleOf(world, p), ws = world.workers;
  let best = -1, bd = Infinity;
  const slotKey = {}, keyOfSlot = {};
  for (const k of ROAD_JOBS) {
    const s = mem.ids[k] >= 0 ? findScroll(world, p, mem.ids[k]) : -1;
    if (s >= 0) { slotKey[s] = true; keyOfSlot[s] = k; }
  }
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== p || !slotKey[ws.scroll[i]]) continue;
    if (!startsOnRoad(world, mem, i)) continue;
    const d = cheb(ws.x[i], ws.y[i], c.gateX, c.gateY);
    if (d < bd) { bd = d; best = i; }
  }
  if (best < 0) return false;   // nobody on the road just now: it tries again next think
  const main = plan.jobs.runner.slice(0, plan.jobs.runner.length - 1);
  main.push(step(D_ORDERS, sg.set.dir, sg.set.deg, sg.set.strength, LIMIT_TICKS, 30 * SEC));
  out.push({ t: 'editScroll', p, id: mem.ids.runner, scroll: { name: 'Runner', colour: 0, custom: false, main, stuck: [], done: [] } });
  out.push({ t: 'assign', p, workers: [workerHandle(world, best)], id: mem.ids.runner });
  sg.sent = world.tick + 1;
  sg.runners++;
  return true;
}

// The everyday jobs whose workers go out along the road and come home along it.
const ROAD_JOBS = ['farm', 'wood', 'stone', 'hut'];

/**
 * Will worker i, given a job that follows the road from the door, start on the road? A round starts
 * where the worker stands once it is within two tiles of the home tile: one already there starts
 * where it stands, which must be one of the good start tiles (see goodStarts); one further out first
 * walks home over its trail (trailTiles: the same read the path preview uses), which tells where.
 */
function startsOnRoad(world, mem, i) {
  const plan = mem.plan, ws = world.workers, width = world.width;
  const hx = plan.home[0], hy = plan.home[1];
  if (cheb(ws.x[i], ws.y[i], hx, hy) <= 2) return plan.goodStarts.includes(ws.y[i] * width + ws.x[i]);
  // Further out: it walks home over its trail, last step first, and stops on the first tile within
  // two of the home tile, which is the last tile of that stretch its walk out crossed before
  // leaving it. (A trail that does not begin near home, steps forgotten, is no help: no.)
  const n = trailTiles(world, i, TRAIL_SCRATCH);
  if (n < 2) return false;
  const t0 = TRAIL_SCRATCH[0];
  if (cheb(t0 % width, (t0 / width) | 0, hx, hy) > 2) return false;
  let end = t0;
  for (let k = 1; k < n; k++) {
    const t = TRAIL_SCRATCH[k];
    if (cheb(t % width, (t / width) | 0, hx, hy) > 2) break;
    end = t;
  }
  return plan.goodStarts.includes(end);
}

// The tiles of a worker's trail (trailTiles writes them here; not part of any bot's memory).
const TRAIL_SCRATCH = new Int32Array(TRAIL_MAX + 1);

/** A one-line account of what the bot is doing, for tools. */
export function botStatus(mem) { return mem.status; }
