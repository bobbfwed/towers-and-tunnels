// The start of a match (page side): builds the world and sets it going as a game (PLAN section 2,
// "How a match is played: jobs and rounds"). A scroll is a job done in rounds: the worker walks
// out from the castle door by the steps of the list, does the work, walks home the way it came,
// unloads, and starts again by itself. So the jobs here are written the way the owner writes
// them: timed Moves out to the place, then the work; no Go home, Drop or Repeat at the end.
//
// Every player starts with five workers at the castle door: four waiting for a job and one
// Farmer already on its way to the field (the owner: "to show they can move"). New workers come
// out of the castle when the stock has the food for one (ECONOMY), and wait at the door until a
// job wants them (the wanted numbers on the shelf, or the gate's scroll).
//
// The ready-made jobs on every player's shelf (starterScrolls), worked out per castle from where
// the map generator put things:
//   Farmer        along the road toward the field, then across to it; Collect food
//   Woodcutter    along the road to where the forest road branches off, up it toward the trees;
//                 Collect wood
//   Stone miner   along the road to the branch, then the straight walk that passes the most
//                 boulders; Collect stone (with a time limit: walking on past the boulders would
//                 lead into the ravine)
//   Iron miner    beside the castle front, a ramp dug down, a level gallery until iron ore shows;
//                 Collect iron ore
//   Stone miner 2 as the Stone miner, toward other boulders (the first one's run dry in about ten
//                 minutes)
// Templates for "New scroll" (scrollTemplates): what used to be starter scrolls, adapted to
// rounds, for the player to change before saving: Hut builder, Smelter crew, Wall mender, Moat
// digger, Gate guard, Siege crew.
//
// Recording is on from the start, so the whole match is the seed, the rules and
// world.commandLog: buildMatchWorld builds the same world again for replayCommands.

import { generateMap } from './sim/mapgen.js';
import { applyCommand } from './sim/commands.js';
import {
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, DIR_DX, DIR_DY, IRON_ORE, WATER,
  LEVELS, RES_WOOD, RES_STONE, RES_IRON_ORE, RES_FOOD, DIG_DOWN, DIG_LEVEL, LIMIT_NONE,
  LIMIT_TILES, LIMIT_TICKS, DEFAULT_RULES, BUILD_STORAGE, DIR_E, TICKS_PER_SECOND, W_NONE,
  WALK_TICKS, WALK_TICKS_DIAGONAL, REPAIR_DOOR, REPAIR_WALLS, FLAG_PATH, LIMIT_TICKS_MAX,
  WEAPON_SPEAR, AMMO_SHOT,
} from './sim/constants.js';
import { isSolid } from './sim/world.js';
import { spawnWorker, workerHandle, ACT_UNLOAD_HOME } from './sim/workers.js';
import { cloneForPreview } from './sim/roster.js';
import { stepWorld } from './sim/step.js';
import { compassDir } from './sim/directives.js';
import { pieceAtCell } from './sim/pieces.js';
import { rebuildSight } from './sim/sight.js';
import {
  D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_REPEAT, D_BUILD, D_SMELT,
  D_REBUILD, D_MOAT, D_MAKE_WEAPON, D_GUARD, D_FIRE, D_MAKE_AMMO, D_SUPPLY,
} from './sim/directive-table.js';

export const DEFAULT_WORKERS_PER_CASTLE = 30;
// The economy of the page's match (tuned by running untouched matches on seeds 1 to 6): five
// workers at the start, and a new one whenever the stock has its price in food. The price grows
// with the castle (economy that lasts, 2026-12-05): workerFood + workerFoodStep x (live workers),
// 20 food with the five of the start, 40 with 15, 68 with 29. One farmer brings a load of 5 food
// about every 20 seconds, so on its own it brings a new worker about every 80 seconds at the
// start; the 25 workers from 5 to 30 cost 1,100 food (500 with the flat price of before), so a
// castle with a sensible mix of jobs has 30 after about 12 minutes rather than 6. Fields grow
// back, so food no longer runs out: what limits a crowd is the farmers it keeps on its field.
export const ECONOMY = {
  workerFood: 10,                    // food a castle takes from the stock for a new worker...
  workerFoodStep: 2,                 // ...plus this much for each worker its owner has alive
  startStock: [20, 20, 0, 10, 0, 0], // wood, stone, iron ore, food, sulfur, iron
  startWorkers: 5,                   // at the castle door at tick 0
  startFarmers: 1,                   // of them, this many start on the Farmer job; the rest wait
};
// Collect gives up after this long without a full load (and the round ends, the worker walks
// home): once the near trees, crops or boulders are used up, a worker walking on looking for more
// would sooner or later reach the ravine.
const FOOD_SECONDS = 15, WOOD_SECONDS = 15, STONE_SECONDS = 12, STONE_SECONDS_MIN = 6;
const LOOK_RADIUS = 30;          // tiles around a castle searched for wood, food and boulders
const JUNCTION = 3;              // the roads meet this many tiles out from the home tile
// The iron miner (planMine).
const MINER_WALK_MIN = 3;        // tiles beside the castle front before the ramp starts
const MINER_WALK_MAX = 8;
const MINER_WALK_DEFAULT = 4;
const MINER_RAMP_MIN = 6;        // tiles of ramp down (one level a tile) the plan may choose
const MINER_RAMP_MAX = 18;
const MINER_RAMP_DEFAULT = 10;   // when no plan reaches ore
const MINER_GALLERY_MAX = 30;    // the longest gallery a plan may need before the first ore
const MINER_GALLERY_MORE = 16;   // room for the gallery to go on once the first ore is used up
// A round ends within STORE_REACH (2) tiles of the home tile on the way back, so from the second
// round on the miner starts 2 tiles out along its first leg: the plan is made for that start.
const ROUND_OFFSET = 2;
// Trying the iron miner's plans (chooseMinerPlans): up to this many per castle, this long each,
// and a plan works when its worker brings this many loads home.
const MINER_TRIES = 4, MINER_TRY_TICKS = 11000, MINER_TRY_LOADS = 12;
const MINER_ORE_GOOD = 16;
const MINER_ROAD_LEGS = [0, 3, 5, 7, 9];  // tiles along the road before the miner turns off it       // ore cells in reach of the gallery: enough for many rounds
const MOAT_FROM = 6, MOAT_TILES = 5; // the moat digger: out this far beside the front, a ditch this long
const GUARD_OUT = 3;             // tiles out of the door a gate guard stands
const WEAPON_TRY_TICKS = 6 * TICKS_PER_SECOND; // making a spear takes two seconds at the store
const SMELT_REST_TICKS = 10 * TICKS_PER_SECOND;
const HUT_SHARE = 0.5;           // the hut builder walks this share of the way to the wood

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
 * The time a walk of `tiles` tiles in direction d takes, in ticks, rounded to half seconds (the
 * way a player writes it: "Move NE, 3.5 s"); at least half a second.
 */
export function walkTime(tiles, d) {
  const t = tiles * (diagonal(d) ? WALK_TICKS_DIAGONAL : WALK_TICKS);
  const half = TICKS_PER_SECOND / 2;
  return Math.max(half, Math.round(t / half) * half);
}

/** The objects of the given types within LOOK_RADIUS of (gx, gy): [{ dx, dy }] relative to it. */
function objectsNear(world, gx, gy, types) {
  const o = world.objects, out = [];
  for (let i = 0; i < o.count; i++) {
    if (!types.includes(o.type[i])) continue;
    const dx = o.x[i] - gx, dy = o.y[i] - gy;
    if (dx * dx + dy * dy <= LOOK_RADIUS * LOOK_RADIUS) out.push({ dx, dy });
  }
  return out;
}

/** The middle of a list of { dx, dy }, or null. */
function middle(list) {
  if (!list.length) return null;
  let sx = 0, sy = 0;
  for (const p of list) { sx += p.dx; sy += p.dy; }
  return { dx: sx / list.length, dy: sy / list.length };
}

/**
 * Can a worker walk straight from (x, y) for `tiles` tiles in direction d without trouble: no
 * step up or down of more than one level, no water, no castle piece, inside the map? Returns how
 * many tiles it gets (tiles when all are fine).
 */
function safeWalk(world, x, y, d, tiles) {
  const W = world.width, H = world.height, top = world.top;
  let n = 0;
  for (; n < tiles; n++) {
    const nx = x + DIR_DX[d], ny = y + DIR_DY[d];
    if (nx < 3 || ny < 3 || nx >= W - 3 || ny >= H - 3) break;
    const a = top[y * W + x], b = top[ny * W + nx];
    if (Math.abs(a - b) > 1) break;
    if (world.cells[(ny * W + nx) * LEVELS + b + 1] === WATER) break;
    if (pieceAtCell(world, nx, ny, b) >= 0 || pieceAtCell(world, nx, ny, b + 1) >= 0) break;
    x = nx; y = ny;
  }
  return n;
}

/** Is tile (x, y) dangerous to walk near: water on it, or a drop of more than one level beside it? */
function dangerAt(world, x, y) {
  const W = world.width, H = world.height, top = world.top;
  if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return true;
  const g = top[y * W + x];
  if (world.cells[(y * W + x) * LEVELS + g + 1] === WATER) return true;
  for (let s = 0; s < 8; s++) if (Math.abs(top[(y + DIR_DY[s]) * W + x + DIR_DX[s]] - g) > 1) return true;
  return false;
}

/** Is any tile within r tiles of (x, y) dangerous (dangerAt)? */
function dangerNear(world, x, y, r) {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dangerAt(world, x + dx, y + dy)) return true;
  return false;
}

/**
 * How far a worker can walk straight from (x, y) in direction d, up to `tiles`, with nothing
 * dangerous within r tiles of its way (so the area rule, turning it toward something it noticed,
 * does not lead it to a pond or the ravine either).
 */
function wideSafeWalk(world, x, y, d, tiles, r) {
  let n = 0;
  for (; n < tiles; n++) {
    x += DIR_DX[d]; y += DIR_DY[d];
    if (dangerNear(world, x, y, r)) break;
  }
  return n;
}

/**
 * The compass direction from (gx, gy) whose straight walk passes within reach (the 8 tiles
 * around) of the most boulders within LOOK_RADIUS, nearest first on a tie, among `dirs`; with the
 * distance along it of the first boulder it passes; only rays for which accept(dir, first) says
 * yes. { dir: -1 } if none passes any.
 */
function boulderRay(world, gx, gy, dirs, accept = () => true) {
  // (Boulders beside water or a drop are left out: a worker gathering there walks on into it.)
  const boulders = objectsNear(world, gx, gy, [OBJ_BOULDER]).filter((b) => !dangerNear(world, gx + b.dx, gy + b.dy, 2));
  let best = { dir: -1, count: 0, near: Infinity, first: 0 };
  for (const d of dirs) {
    const ux = DIR_DX[d], uy = DIR_DY[d];
    let count = 0, near = Infinity, first = Infinity;
    for (const { dx, dy } of boulders) {
      let reach, along;
      if (ux === 0 || uy === 0) {
        along = dx * ux + dy * uy;
        const side = dx * uy - dy * ux;
        reach = along >= 1 && side >= -1 && side <= 1;
      } else {
        const a = dx * ux, b = dy * uy; // tiles along each axis, as the walk counts them
        along = Math.min(a, b);
        reach = a >= 0 && b >= 0 && a + b >= 2 && Math.abs(a - b) <= 2;
      }
      if (!reach) continue;
      count++;
      near = Math.min(near, dx * dx + dy * dy);
      first = Math.min(first, along);
    }
    if (count === 0 || !accept(d, first)) continue;
    if (count > best.count || (count === best.count && near < best.near)) best = { dir: d, count, near, first };
  }
  return best;
}

/**
 * The nearest boulder to (gx, gy) at least 3 tiles away, relative to it, or null; with `avoid` (a
 * direction, or -1) none lying that way.
 */
function nearestBoulder(world, gx, gy, avoid = -1) {
  let best = null, bestD = Infinity;
  for (const b of objectsNear(world, gx, gy, [OBJ_BOULDER])) {
    const d = b.dx * b.dx + b.dy * b.dy;
    if (d < 9 || d >= bestD) continue;
    if (avoid >= 0 && DIR_DX[avoid] * b.dx + DIR_DY[avoid] * b.dy > 0) continue;
    best = b; bestD = d;
  }
  return best;
}

/**
 * Where the iron miner of `castle` could dig: its candidate plans. A plan is a first leg along the
 * road out of the door (`along` tiles, 0 for none), a walk of `walk` tiles in direction `dir`, a
 * ramp down and a level gallery at its foot until iron ore shows. Every walk, ramp length and
 * gallery is followed on the map, and plans are kept that reach ore while avoiding water, hollows
 * under the floor, galleries that break out into the open (the ravine), and roads, objects and
 * castle pieces where the ramp is still open to the sky.
 * Rounds: the first round starts on the home tile; every later round starts ROUND_OFFSET tiles
 * out along the first leg (a walk home ends as soon as the worker is within reach of the home
 * tile). With no road leg the later rounds' walk ends on the first round's ramp, ROUND_OFFSET
 * levels down, and their ramp goes that much further and deeper: the ramp line is
 * ramp + ROUND_OFFSET long. With a road leg the later rounds dig beside the first round's ramp,
 * ROUND_OFFSET tiles further along the road: their line is the one planned, and the first
 * round's must at least be fit for a ramp.
 * Returns the plans, cheapest first: [{ along, dir, walk, ramp (the Dig down step's tiles),
 * gallery (the level dig's tile limit, with room to go on once the first ore is used), cost, ore
 * (ore cells in reach of the gallery) }].
 */
export function minePlans(world, castle, dirs, keepOff = null) {
  const W = world.width, H = world.height, cells = world.cells, top = world.top, flags = world.flags;
  const at = (x, y, z) => cells[(y * W + x) * LEVELS + z];
  const inside = (x, y) => x >= 3 && y >= 3 && x < W - 3 && y < H - 3;
  const out = nearestDir(castle.gateX - castle.x, castle.gateY - castle.y);
  // Ore in reach of a worker standing at (x, y) with its feet at level f: beside its feet or head
  // on the four sides, or above its head.
  const oreInReach = (x, y, f) => {
    if (at(x, y, f + 2) === IRON_ORE) return true;
    for (let s = 0; s < 8; s += 2) {
      const nx = x + DIR_DX[s], ny = y + DIR_DY[s];
      if (at(nx, ny, f) === IRON_ORE || at(nx, ny, f + 1) === IRON_ORE) return true;
    }
    return false;
  };
  // No ore in the floor under a gallery tile or its four neighbours. Collect no longer takes the
  // floor of the next tile (the economy that lasts, 2026-12-05), so such ore is simply out of
  // reach; the check stays because, measured on seeds 1 to 3, the galleries it picks bring more ore
  // and their first load sooner (without it the seed 2 miner brought one load in 3,000 ticks).
  const floorClean = (x, y, f) => {
    if (at(x, y, f - 1) === IRON_ORE) return false;
    for (let s = 0; s < 8; s += 2) if (at(x + DIR_DX[s], y + DIR_DY[s], f - 1) === IRON_ORE) return false;
    return true;
  };
  const objectAt = new Uint8Array(W * H);
  const o = world.objects;
  for (let i = 0; i < o.count; i++) if (o.type[i]) objectAt[o.y[i] * W + o.x[i]] = 1;
  /** Is tile (x, y), where the floor of a ramp is at level f - 1, fit for a ramp open to the sky? */
  const mouthOk = (x, y, f) => {
    if (top[y * W + x] >= f + 3) return true; // under a roof already
    if (flags[y * W + x] & FLAG_PATH || objectAt[y * W + x] || (keepOff && keepOff[y * W + x])) return false;
    for (let s = 0; s < 8; s++) {
      const nx = x + DIR_DX[s], ny = y + DIR_DY[s], g = top[ny * W + nx];
      if (pieceAtCell(world, nx, ny, g) >= 0 || pieceAtCell(world, nx, ny, g + 1) >= 0) return false;
    }
    return true;
  };
  const plans = [];
  for (const along of MINER_ROAD_LEGS) for (const dir of dirs) for (let walk = MINER_WALK_MIN; walk <= MINER_WALK_MAX; walk++) {
    const ddx = DIR_DX[dir], ddy = DIR_DY[dir];
    // Where the later rounds' walk starts, and the first round's.
    const shift = along > 0 ? ROUND_OFFSET : 0;
    const ox = castle.gateX + DIR_DX[out] * (along + shift), oy = castle.gateY + DIR_DY[out] * (along + shift);
    const fx = castle.gateX + DIR_DX[out] * along, fy = castle.gateY + DIR_DY[out] * along;
    if (along > 0 && safeWalk(world, castle.gateX, castle.gateY, out, along + shift) < along + shift) continue;
    if (safeWalk(world, ox, oy, dir, walk) < walk || safeWalk(world, fx, fy, dir, walk) < walk) continue;
    const sx = ox + ddx * walk, sy = oy + ddy * walk;
    if (!inside(sx, sy)) continue;
    const z0 = top[sy * W + sx] + 1;
    const z1 = top[(fy + ddy * walk) * W + fx + ddx * walk] + 1;
    for (let ramp = MINER_RAMP_MIN; ramp <= MINER_RAMP_MAX; ramp++) {
      const line = along > 0 ? ramp : ramp + ROUND_OFFSET; // the ramp the later rounds dig
      let ok = true, found = -1;
      // The first round's ramp (a road leg puts it beside the later ones'): fit for a ramp.
      if (along > 0) {
        for (let k = 1; k <= ramp && ok; k++) {
          const x = fx + ddx * (walk + k), y = fy + ddy * (walk + k), f = z1 - k;
          if (!inside(x, y) || f < 2 || !isSolid(at(x, y, f - 1)) || !mouthOk(x, y, f)) ok = false;
          for (let z = f; z <= f + 2 && ok; z++) if (at(x, y, z) === WATER) ok = false;
          if (k === ramp && oreInReach(x, y, f)) ok = false;
        }
      }
      for (let k = 1; k <= line + MINER_GALLERY_MAX && ok; k++) {
        const x = sx + ddx * k, y = sy + ddy * k;
        if (!inside(x, y)) { ok = false; break; }
        const f = k <= line ? z0 - k : z0 - line;
        if (f < 2) { ok = false; break; }
        if (!isSolid(at(x, y, f - 1))) ok = false;                     // a floor to stand on
        for (let z = f; z <= f + 2; z++) if (at(x, y, z) === WATER) ok = false;
        if (k > line && top[y * W + x] < f + 2) ok = false;             // stays under a roof
        // Open to the sky (the ramp's mouth): no road (others walk there), no tree, crop or
        // boulder, no castle piece beside it.
        if (ok && !mouthOk(x, y, f)) ok = false;
        // Ore in reach at the foot of a ramp (the first round's or the later ones') would end the
        // level dig at once, and Collect could take the ramp's own floor behind the worker: the
        // way home would then have a step two levels high.
        if ((k === line || (along === 0 && k === line - ROUND_OFFSET)) && oreInReach(x, y, f)) ok = false;
        if (!ok || k <= line) continue;
        if (!floorClean(x, y, f)) { ok = false; break; }
        if (oreInReach(x, y, f)) { found = k - line; break; }
      }
      if (!ok || found < 0) continue;
      // Room to go on once the first ore is used up, but only as far as the gallery stays safe
      // (no water, a floor, a roof): past that a miner would dig into a flooded cavern.
      let more = 0;
      for (let k = line + found + 1; k <= line + found + MINER_GALLERY_MORE; k++) {
        const x = sx + ddx * k, y = sy + ddy * k, f = z0 - line;
        if (!inside(x, y) || !isSolid(at(x, y, f - 1)) || top[y * W + x] < f + 2 || !floorClean(x, y, f)) break;
        let wet = false;
        for (let z = f; z <= f + 3; z++) if (at(x, y, z) === WATER) wet = true;
        for (let sd = 0; sd < 8 && !wet; sd += 2) if (at(x + DIR_DX[sd], y + DIR_DY[sd], f) === WATER || at(x + DIR_DX[sd], y + DIR_DY[sd], f + 1) === WATER) wet = true;
        if (wet) break;
        more++;
      }
      // Tiles dug (the first round's own ramp too, with a road leg); walking is cheap.
      const cost = line + found + (along > 0 ? ramp : 0) + (walk + along) / 4;
      const gallery = found + Math.max(0, more - 1);
      // The ore the gallery can give: the ore cells in reach of its tiles (one load each).
      const seen = new Set();
      const add = (cx, cy, cz) => { if (at(cx, cy, cz) === IRON_ORE) seen.add((cy * W + cx) * LEVELS + cz); };
      for (let k = line + found; k <= line + gallery; k++) {
        const x = sx + ddx * k, y = sy + ddy * k, f = z0 - line;
        add(x, y, f + 2);
        for (let sd = 0; sd < 8; sd += 2) { add(x + DIR_DX[sd], y + DIR_DY[sd], f); add(x + DIR_DX[sd], y + DIR_DY[sd], f + 1); }
      }
      plans.push({ along, dir, walk, ramp, gallery, cost, ore: seen.size });
    }
  }
  return plans.sort((a, b) => a.cost - b.cost || a.along - b.along || a.dir - b.dir || a.walk - b.walk || a.ramp - b.ramp);
}

/** The cheapest plan of minePlans, or a default one (cost -1) when no plan reaches ore. */
export function planMine(world, castle, dirs) {
  return minePlans(world, castle, dirs)[0] || { along: 0, dir: dirs[0], walk: MINER_WALK_DEFAULT, ramp: MINER_RAMP_DEFAULT, gallery: MINER_GALLERY_MAX, cost: -1 };
}

/** The iron miner's steps for a plan of castle `castle`. */
function minerSteps(castle, plan) {
  const d = plan.dir, out = nearestDir(castle.gateX - castle.x, castle.gateY - castle.y);
  return [
    // (Tiles, not seconds: the ramp must start on the same tile every round.)
    ...(plan.along > 0 ? [step(D_MOVE, out, 0, 0, LIMIT_TILES, plan.along)] : []),
    step(D_MOVE, d, 0, 0, LIMIT_TILES, plan.walk),
    step(D_DIG, d, DIG_DOWN, 0, LIMIT_TILES, plan.ramp),
    step(D_DIG, d, DIG_LEVEL, IRON_ORE, LIMIT_TILES, plan.gallery),
    step(D_COLLECT, RES_IRON_ORE),
  ];
}

/**
 * The plan each castle's iron miner gets: the cheapest of its candidate plans that works when
 * tried. A gallery that looks fine on the map may still fail (a floor that gives way, a cave
 * the worker falls into, ore it cannot reach after all); whether it works is found out by trying: one worker per
 * castle on a copy of the world (cloneForPreview), MINER_TRY_TICKS ticks. A plan works when its
 * worker brings MINER_TRY_LOADS loads of ore home and is never stuck on its way home. Up to
 * MINER_TRIES plans per castle are tried, all castles at once; with none working, the one that
 * brought most. candidates[k]: castle k's plans, cheapest first. Returns a plan per castle.
 */
export function chooseMinerPlans(world, candidates) {
  const n = candidates.length;
  const chosen = new Array(n).fill(null), best = new Array(n).fill(null), bestLoads = new Array(n).fill(-1);
  for (let attempt = 0; attempt < MINER_TRIES; attempt++) {
    const todo = [];
    for (let k = 0; k < n; k++) if (!chosen[k] && candidates[k][attempt]) todo.push(k);
    if (!todo.length) break;
    const copy = cloneForPreview(world);
    const ghosts = [];
    for (const k of todo) {
      const c = world.castles[k], plan = candidates[k][attempt];
      const i = spawnWorker(copy, c.owner, c.gateX, c.gateY, compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E));
      if (i < 0 || !applyCommand(copy, { t: 'createScroll', p: c.owner, scroll: { name: '', colour: 0, custom: true, main: minerSteps(c, plan) } }) ||
        !applyCommand(copy, { t: 'assign', p: c.owner, workers: [workerHandle(copy, i)], id: copy.lastScrollId })) continue;
      ghosts.push({ k, i, gen: copy.workers.gen[i], plan, loads: 0, failed: false, unloading: false });
    }
    const ws = copy.workers;
    for (let t = 0; t < MINER_TRY_TICKS; t++) {
      stepWorld(copy);
      let open = 0;
      for (const g of ghosts) {
        if (g.failed || g.loads >= MINER_TRY_LOADS) continue;
        if (ws.state[g.i] === W_NONE || ws.gen[g.i] !== g.gen || ws.pacing[g.i] !== 0) { g.failed = true; continue; }
        const unloading = ws.action[g.i] === ACT_UNLOAD_HOME;
        if (unloading && !g.unloading && ws.loadRes[g.i] === RES_IRON_ORE && ws.loadAmount[g.i] > 0) g.loads++;
        g.unloading = unloading;
        if (g.loads < MINER_TRY_LOADS) open++;
      }
      if (!open) break;
    }
    for (const g of ghosts) {
      if (!g.failed && g.loads >= MINER_TRY_LOADS) chosen[g.k] = g.plan;
      else if (g.loads > bestLoads[g.k]) { bestLoads[g.k] = g.loads; best[g.k] = g.plan; }
    }
  }
  return chosen.map((p, k) => p || best[k] || candidates[k][0] || null);
}

const step = (directive, a = 0, b = 0, c = 0, limitKind = LIMIT_NONE, limit = 0) => [directive, a, b, c, limitKind, limit];
const timed = (ticks) => [LIMIT_TICKS, ticks];
const move = (dir, path, ticks) => step(D_MOVE, dir, path, 0, ...timed(ticks));

/**
 * Where things are around castle `castle`, as its jobs need them: the home tile (gx, gy), the way
 * out of the door (out), the junction where the roads meet, the wood, the field and the side
 * each lies on. Pure: reads the map only.
 */
export function castleLayout(world, castle) {
  const gx = castle.gateX, gy = castle.gateY;
  const out = nearestDir(gx - castle.x, gy - castle.y);       // away from the keep
  const jx = gx + DIR_DX[out] * JUNCTION, jy = gy + DIR_DY[out] * JUNCTION;
  const trees = objectsNear(world, gx, gy, [OBJ_PINE, OBJ_LEAF_TREE]);
  const crops = objectsNear(world, gx, gy, [OBJ_CROP]);
  const wood = middle(trees), food = middle(crops.length ? crops : objectsNear(world, gx, gy, [OBJ_BUSH]));
  // The wood lies on one side of the road (north or south), the field on the other.
  const left = (out + 6) & 7, right = (out + 2) & 7;
  const woodSide = wood && DIR_DX[left] * wood.dx + DIR_DY[left] * wood.dy > 0 ? left : right;
  const fieldSide = food ? (DIR_DX[left] * food.dx + DIR_DY[left] * food.dy > 0 ? left : right) : (woodSide === left ? right : left);
  return { gx, gy, out, jx, jy, trees, crops, wood, food, left, right, woodSide, fieldSide };
}

/** Tiles along direction d (0..7) of the offset (dx, dy): how far it lies that way. */
function along(d, dx, dy) {
  return diagonal(d) ? Math.min(DIR_DX[d] * dx, DIR_DY[d] * dy) : DIR_DX[d] * dx + DIR_DY[d] * dy;
}

/** The Farmer: along the road toward the field, across to it, Collect food. */
function farmerJob(L) {
  const fx = L.food ? along(L.out, L.food.dx, L.food.dy) : 8;
  const fy = L.food ? along(L.fieldSide, L.food.dx, L.food.dy) : 6;
  const first = Math.max(2, Math.round(fx) - 4), second = Math.max(1, Math.round(fy) - 4);
  return { name: 'Farmer', colour: 1, main: [
    move(L.out, 1, walkTime(first, L.out)),
    move(L.fieldSide, 0, walkTime(second, L.fieldSide)),
    step(D_COLLECT, RES_FOOD, 0, 0, ...timed(FOOD_SECONDS * TICKS_PER_SECOND)),
  ] };
}

/**
 * The Woodcutter: toward the wood with "follow path" from the door, which takes it along the road
 * and up the forest road where it branches off (one Move, so a round starting two tiles out finds
 * the same branch), until the nearest trees are about two tiles off; Collect wood.
 */
function woodcutterJob(L) {
  let near = 12;
  for (const t of L.trees) {
    const a = along(L.woodSide, t.dx - (L.jx - L.gx), t.dy - (L.jy - L.gy));
    if (a > 0 && a < near) near = a;
  }
  return { name: 'Woodcutter', colour: 0, main: [
    move(L.woodSide, 1, walkTime(JUNCTION + Math.max(2, Math.round(near) - 2), L.woodSide)),
    step(D_COLLECT, RES_WOOD, 0, 0, ...timed(WOOD_SECONDS * TICKS_PER_SECOND)),
  ] };
}

/**
 * The Stone miner: along the road to the junction, then the straight walk from there that passes
 * the most boulders (never back toward the castle, never along the road to the enemy), to about
 * two tiles short of the first; Collect stone, giving up before walking on would reach a drop or
 * water. With no boulder on any straight walk: two legs to the nearest boulder.
 * avoid (a direction, or -1): the second stone job (Stone miner 2) walks none of the directions
 * within one step of the first one's, so it goes to other boulders (a boulder holds 24 loads, and
 * two miners empty one in about four minutes: the first job's run dry in the first ten minutes).
 */
function stoneJob(world, L, avoid = -1, name = 'Stone miner') {
  const back = (L.out + 4) & 7;
  const dirs = [];
  const near = (d) => avoid >= 0 && (((d - avoid) & 7) <= 1 || ((avoid - d) & 7) <= 1);
  for (let d = 0; d < 8; d++) if (d !== back && d !== ((back + 1) & 7) && d !== ((back + 7) & 7) && d !== L.out && !near(d)) dirs.push(d);
  // Collect walks on the way it faces while nothing is in reach: it must be safe to walk on that
  // way for as long as Collect looks, from where the moves end in the first round or (starting a
  // little further out) in the later ones.
  const ox = DIR_DX[L.out] * (ROUND_OFFSET + 1), oy = DIR_DY[L.out] * (ROUND_OFFSET + 1);
  const walkOn = (ex, ey, d) => Math.min(wideSafeWalk(world, ex, ey, d, 40, 2), wideSafeWalk(world, ex + ox, ey + oy, d, 40, 2)) - 1;
  const stop = (first) => Math.max(1, Math.round(first) - 2);
  const enough = (d) => Math.ceil(STONE_SECONDS_MIN * TICKS_PER_SECOND / (diagonal(d) ? WALK_TICKS_DIAGONAL : WALK_TICKS));
  const ray = boulderRay(world, L.jx, L.jy, dirs, (d, first) => {
    const n = stop(first);
    return safeWalk(world, L.jx, L.jy, d, n) >= n && walkOn(L.jx + DIR_DX[d] * n, L.jy + DIR_DY[d] * n, d) >= enough(d);
  });
  const moves = [move(L.out, 1, walkTime(JUNCTION, L.out))];
  let ex = L.jx, ey = L.jy, dir = L.out;
  if (ray.dir >= 0) {
    const n = stop(ray.first);
    dir = ray.dir;
    moves.push(move(dir, 0, walkTime(n, dir)));
    ex += DIR_DX[dir] * n; ey += DIR_DY[dir] * n;
  } else {
    const b = nearestBoulder(world, L.jx, L.jy, avoid);
    if (b) {
      const legs = twoLegs(b.dx, b.dy);
      if (legs.straight > 0) { moves.push(move(legs.first, 0, walkTime(legs.straight, legs.first))); ex += DIR_DX[legs.first] * legs.straight; ey += DIR_DY[legs.first] * legs.straight; }
      dir = legs.second;
      const n = Math.max(1, Math.min(Math.abs(b.dx), Math.abs(b.dy)) - 2);
      moves.push(move(dir, 0, walkTime(n, dir)));
      ex += DIR_DX[dir] * n; ey += DIR_DY[dir] * n;
    }
  }
  const safe = Math.max(0, walkOn(ex, ey, dir));
  const ticks = Math.max(TICKS_PER_SECOND, Math.min(STONE_SECONDS * TICKS_PER_SECOND, walkTime(safe, dir)));
  return { name, colour: 2, dir, main: [...moves, step(D_COLLECT, RES_STONE, 0, 0, ...timed(ticks))] };
}

/** Stone miner 2: the stone job toward other boulders than the first one's (see stoneJob). */
function stoneJob2(world, L) {
  const first = stoneJob(world, L);
  const avoid = first.dir === L.out ? (L.out + 2) & 7 : first.dir;
  return stoneJob(world, L, avoid, 'Stone miner 2');
}

/**
 * The iron miner's candidate plans: from the door along the castle front (or diagonally away from
 * it), on the side away from the forest road and the field where it can. Its first leg is the
 * dig's own line, so every round's ramp lies on the first round's (the rounds after the first
 * start two tiles further out).
 */
export function minerCandidates(world, castle, L) {
  const fronts = [L.left, L.right, (L.out + 1) & 7, (L.out + 7) & 7];
  // Not toward the wood (the woodcutters' road) nor across the field, where it can be helped.
  const awayFromWood = fronts.filter((d) => d !== L.woodSide && d !== ((L.woodSide === L.left ? L.out + 7 : L.out + 1) & 7));
  // Nor where the farmer and the stone miner walk: they would walk into the ramp.
  const keepOff = new Uint8Array(world.width * world.height);
  for (const def of [farmerJob(L), stoneJob(world, L)]) markWalks(world, castle, def, keepOff);
  let plans = minePlans(world, castle, awayFromWood, keepOff);
  if (plans.filter((q) => q.ore >= MINER_ORE_GOOD).length < MINER_TRIES) plans = plans.concat(minePlans(world, castle, fronts.filter((d) => !awayFromWood.includes(d)), keepOff));
  // Galleries with ore for many rounds first (cheapest first), then the others, most ore first.
  plans.sort((a, b) => ((b.ore >= MINER_ORE_GOOD) - (a.ore >= MINER_ORE_GOOD)) || (a.ore >= MINER_ORE_GOOD ? a.cost - b.cost : b.ore - a.ore) || a.cost - b.cost);
  // Plans that differ: not the same line with a ramp a tile or two longer or shorter.
  const out = [];
  for (const p of plans) {
    if (out.some((q) => q.dir === p.dir && Math.abs(q.along - p.along) <= 1 && Math.abs(q.walk - p.walk) <= 1 && Math.abs(q.ramp - p.ramp) <= 2)) continue;
    out.push(p);
    if (out.length >= MINER_TRIES) break;
  }
  if (!out.length) out.push(planMine(world, castle, awayFromWood.length ? awayFromWood : fronts));
  return out;
}

/**
 * Marks in `mask` (a byte per tile) the tiles within one of where a job's straight walks lead, from
 * the home tile and from where the later rounds start: its timed or counted Moves, then the way it
 * faces for as long as a timed Collect may walk on. Stops at a Dig.
 */
function markWalks(world, castle, def, mask) {
  const W = world.width, H = world.height;
  const out = nearestDir(castle.gateX - castle.x, castle.gateY - castle.y);
  for (const k of [0, ROUND_OFFSET + 1]) {
    let x = castle.gateX + DIR_DX[out] * k, y = castle.gateY + DIR_DY[out] * k, dir = out;
    const walk = (d, n) => {
      for (let t = 0; t < n; t++) {
        x += DIR_DX[d]; y += DIR_DY[d];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const tx = x + dx, ty = y + dy;
          if (tx >= 0 && ty >= 0 && tx < W && ty < H) mask[ty * W + tx] = 1;
        }
      }
    };
    const per = (d) => (diagonal(d) ? WALK_TICKS_DIAGONAL : WALK_TICKS);
    for (const st of def.main) {
      if (st[0] === D_MOVE && st[1] < 8) { dir = st[1]; walk(dir, st[4] === LIMIT_TILES ? st[5] : st[4] === LIMIT_TICKS ? Math.ceil(st[5] / per(dir)) + 1 : 0); }
      else if (st[0] === D_COLLECT && st[4] === LIMIT_TICKS) walk(dir, Math.ceil(st[5] / per(dir)));
      else if (st[0] === D_DIG) break;
    }
  }
}

/** The Iron miner job of castle `castle` for a plan. */
function minerJob(castle, plan) {
  return { name: 'Iron miner', colour: 3, main: minerSteps(castle, plan) };
}

/**
 * The ready-made jobs of the castle `castle` (from world.castles), as scroll definitions for
 * createScroll: Farmer, Woodcutter, Stone miner, Iron miner, Stone miner 2. Pure: reads the map only.
 */
export function starterScrolls(world, castle, minerPlan = null) {
  const L = castleLayout(world, castle);
  const plan = minerPlan || chooseMinerPlans(world, [minerCandidates(world, castle, L)])[0];
  return [farmerJob(L), woodcutterJob(L), stoneJob(world, L), minerJob(castle, plan), stoneJob2(world, L)].map(({ dir, ...def }) => def);
}

/** Every castle's ready-made jobs (as starterScrolls), the iron miners' plans tried all at once. */
export function allStarterScrolls(world) {
  const plans = chooseMinerPlans(world, world.castles.map((c) => minerCandidates(world, c, castleLayout(world, c))));
  return world.castles.map((c, k) => starterScrolls(world, c, plans[k]));
}

/**
 * The templates "New scroll" offers for castle `castle`: [{ key, name, note, scroll }], the
 * scroll a definition for the editor to start from. What used to be starter scrolls, adapted to
 * rounds. Pure: reads the map only.
 */
export function scrollTemplates(world, castle) {
  const L = castleLayout(world, castle);
  const away = L.woodSide === L.left ? L.right : L.left; // along the front, away from the wood
  let woodNear = 10;
  if (L.wood) woodNear = Math.max(3, Math.round(along(L.woodSide, L.wood.dx, L.wood.dy) * HUT_SHARE));
  const t = (key, name, note, colour, main) => ({ key, name, note, scroll: { name, colour, main } });
  return [
    t('hut', 'Hut builder', 'Takes wood at the door and carries it halfway to the forest, where it builds a storage hut, a load each round. Give it another job when the hut stands.', 6, [
      step(D_TAKE, RES_WOOD),
      move(L.out, 1, walkTime(JUNCTION, L.out)),
      move(L.woodSide, 1, walkTime(woodNear, L.woodSide)),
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
      move(away, 0, walkTime(MOAT_FROM, away)),
      step(D_MOVE, (away + 4) & 7, 0, 0, LIMIT_TILES, 1), step(D_MOAT), step(D_REPEAT, 1, MOAT_TILES - 1),
      step(D_WAIT, 0, 0, 0, ...timed(LIMIT_TICKS_MAX)),
    ]),
    t('guard', 'Gate guard', `A spear at the door (1 wood, 1 stone), then ${GUARD_OUT} tiles out along the road, where it stands guard.`, 1, [
      step(D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, ...timed(WEAPON_TRY_TICKS)),
      step(D_MOVE, L.out, 0, 0, LIMIT_TILES, GUARD_OUT),
      step(D_GUARD),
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
 * recording on. `workers`: how many in all (half per castle); default 30 per castle. Build a
 * fresh one with the same options to replay a match's log.
 */
export function buildMatchWorld({ seed = 1, size = 160, workers = null, economy = false } = {}) {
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
 * p's ready-made jobs in the order above. Each player's first workers wait at the door with no
 * job (economy on), except ECONOMY.startFarmers of them, who are handed the Farmer job; no job is
 * managed (wanted numbers are the player's to set), so new workers wait at the door too. All by
 * commands, like any player's.
 */
export function createMatch(options = {}) {
  const world = buildMatchWorld(options);
  const scrollIds = [];
  const jobs = allStarterScrolls(world);
  for (const [k, castle] of world.castles.entries()) {
    const p = castle.owner, ids = [];
    for (const scroll of jobs[k]) {
      if (applyCommand(world, { t: 'createScroll', p, scroll })) ids.push(world.lastScrollId);
    }
    scrollIds[p] = ids;
    const ws = world.workers, first = [];
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) first.push(workerHandle(world, i));
    const farmers = first.slice(0, ECONOMY.startFarmers);
    if (farmers.length && ids.length) applyCommand(world, { t: 'assign', p, workers: farmers, id: ids[0] });
    // The others wait at the door with no job (spawnWorker gives a worker with no brain at all).
    const waiting = first.slice(farmers.length);
    if (waiting.length) applyCommand(world, { t: 'assign', p, workers: waiting, id: -1 });
    // Without the economy (the benchmark's match) workers come out free and wait for a job: one
    // wanted on each job spreads them evenly over the four.
    if (!options.economy) for (const id of ids) applyCommand(world, { t: 'want', p, id, n: 1 });
  }
  return { world, scrollIds };
}
