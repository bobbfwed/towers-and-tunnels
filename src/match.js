// The start of a match (page side): builds the world and sets it going as a game. Workers come
// out of the castle gates by the game's own rule (world.rules), and every player gets four
// starter scrolls, created by commands at tick 0, with the first one on the gate:
//   Woodcutter     walk toward the castle's wood (following the road), collect wood, go home,
//                  drop it, repeat
//   Food gatherer  the same round for food, toward the field
//   Stone hauler   the same round for stone, toward the nearest boulder (by two straight legs,
//                  because a worker only walks the eight compass directions and only gathers
//                  from the tiles right beside it)
//   Miner          a few tiles along the castle front, a ramp down, a level gallery until iron
//                  ore shows, collect it, go home, drop it, repeat
// The directions and distances are worked out from where the map generator put things around
// each castle, so the lists work for both castles of any generated map.
//
// Recording is on from the start, so the whole match is the seed, the rules and
// world.commandLog: buildMatchWorld builds the same world again for replayCommands.

import { generateMap } from './sim/mapgen.js';
import { applyCommand } from './sim/commands.js';
import {
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, DIR_DX, DIR_DY, IRON_ORE, WATER,
  LEVELS, RES_WOOD, RES_STONE, RES_IRON_ORE, RES_FOOD, DIG_DOWN, DIG_LEVEL, LIMIT_NONE,
  LIMIT_TILES, DEFAULT_RULES, STORE_REACH,
} from './sim/constants.js';
import { isSolid } from './sim/world.js';
import { D_MOVE, D_HOME, D_COLLECT, D_DIG, D_DROP, D_REPEAT, DROP_AT_STORE } from './sim/directive-table.js';

export const DEFAULT_WORKERS_PER_CASTLE = 30;
const LOOK_RADIUS = 30;          // tiles around a gate searched for wood, food and boulders
const MINER_WALK_MIN = 3;        // tiles along the castle front before the ramp starts
const MINER_WALK_MAX = 8;
const MINER_WALK_DEFAULT = 4;
const MINER_RAMP_MIN = 8;        // tiles of ramp down (one level a tile) the plan may choose
const MINER_RAMP_MAX = 18;
const MINER_RAMP_DEFAULT = 12;   // when no plan reaches ore
const MINER_GALLERY_MAX = 34;    // the longest gallery a plan may need before the first ore
const MINER_GALLERY_MORE = 16;   // room for the gallery to go on once the first ore is used up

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

/** The middle of the objects of the given types within LOOK_RADIUS of (gx, gy), relative to it. */
function centreOf(world, gx, gy, types) {
  const o = world.objects;
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < o.count; i++) {
    if (!types.includes(o.type[i])) continue;
    const dx = o.x[i] - gx, dy = o.y[i] - gy;
    if (dx * dx + dy * dy > LOOK_RADIUS * LOOK_RADIUS) continue;
    sx += dx; sy += dy; n++;
  }
  return n ? { dx: sx / n, dy: sy / n, n } : null;
}

/**
 * The compass direction from (gx, gy) whose straight walk passes within reach (the 8 tiles
 * around) of the most boulders within LOOK_RADIUS, nearest first on a tie; -1 if none does.
 */
function boulderRay(world, gx, gy, avoid = -1) {
  const o = world.objects;
  let best = -1, bestCount = 0, bestNear = Infinity;
  for (let d = 0; d < 8; d++) {
    if (d === avoid) continue;
    const ux = DIR_DX[d], uy = DIR_DY[d];
    let count = 0, near = Infinity;
    for (let i = 0; i < o.count; i++) {
      if (o.type[i] !== OBJ_BOULDER) continue;
      const dx = o.x[i] - gx, dy = o.y[i] - gy;
      if (dx * dx + dy * dy > LOOK_RADIUS * LOOK_RADIUS) continue;
      let reach;
      if (ux === 0 || uy === 0) {
        const along = dx * ux + dy * uy, side = dx * uy - dy * ux;
        reach = along >= 1 && side >= -1 && side <= 1;
      } else {
        const a = dx * ux, b = dy * uy; // tiles along each axis, as the walk counts them
        reach = a >= 0 && b >= 0 && a + b >= 2 && Math.abs(a - b) <= 2;
      }
      if (!reach) continue;
      count++;
      near = Math.min(near, dx * dx + dy * dy);
    }
    if (count > bestCount || (count === bestCount && count > 0 && near < bestNear)) {
      best = d; bestCount = count; bestNear = near;
    }
  }
  return best;
}

/** The nearest boulder to (gx, gy) at least 3 tiles away, relative to it, or null. */
function nearestBoulder(world, gx, gy) {
  const o = world.objects;
  let best = null, bestD = Infinity;
  for (let i = 0; i < o.count; i++) {
    if (o.type[i] !== OBJ_BOULDER) continue;
    const dx = o.x[i] - gx, dy = o.y[i] - gy, d = dx * dx + dy * dy;
    if (d < 9 || d > LOOK_RADIUS * LOOK_RADIUS || d >= bestD) continue;
    best = { dx, dy }; bestD = d;
  }
  return best;
}

/**
 * Where the miner of `castle` should dig: tries each direction in `dirs` (along the castle
 * front), each walk before the ramp and each ramp length, follows the gallery that would be dug
 * at the bottom, and keeps the plan that reaches iron ore with the fewest tiles dug, avoiding
 * water, hollows under the floor and galleries that break out into the open (the ravine).
 * Returns { dir, walk, ramp, gallery }
 * (gallery: the tile limit of the level dig, with room to go on once the first ore is used).
 */
export function planMine(world, castle, dirs) {
  const W = world.width, H = world.height, cells = world.cells, top = world.top;
  const at = (x, y, z) => cells[(y * W + x) * LEVELS + z];
  const inside = (x, y) => x >= 3 && y >= 3 && x < W - 3 && y < H - 3;
  let best = null;
  for (const dir of dirs) for (let walk = MINER_WALK_MIN; walk <= MINER_WALK_MAX; walk++) {
    const ddx = DIR_DX[dir], ddy = DIR_DY[dir];
    const sx = castle.gateX + ddx * walk, sy = castle.gateY + ddy * walk;
    if (!inside(sx, sy)) continue;
    const z0 = top[sy * W + sx] + 1;
    for (let ramp = MINER_RAMP_MIN; ramp <= MINER_RAMP_MAX; ramp++) {
      let ok = true, found = -1;
      for (let k = 1; k <= ramp + MINER_GALLERY_MAX && ok; k++) {
        const x = sx + ddx * k, y = sy + ddy * k;
        if (!inside(x, y)) { ok = false; break; }
        const f = k <= ramp ? z0 - k : z0 - ramp;
        if (f < 2) { ok = false; break; }
        if (!isSolid(at(x, y, f - 1))) ok = false;                     // a floor to stand on
        for (let z = f; z <= f + 2; z++) if (at(x, y, z) === WATER) ok = false;
        if (k > ramp && top[y * W + x] < f + 2) ok = false;             // stays under a roof
        if (!ok || k <= ramp) continue;
        // Standing here, is ore in reach (beside the feet or head, or above the head)?
        let ore = at(x, y, f + 2) === IRON_ORE;
        for (let s = 0; s < 8 && !ore; s += 2) {
          const nx = x + DIR_DX[s], ny = y + DIR_DY[s];
          if (at(nx, ny, f) === IRON_ORE || at(nx, ny, f + 1) === IRON_ORE) ore = true;
        }
        if (ore) { found = k - ramp; break; }
      }
      if (!ok || found < 0) continue;
      const cost = ramp + found + walk / 4; // tiles dug; walking on the surface is cheap
      if (!best || cost < best.cost) best = { dir, walk, ramp, gallery: found + MINER_GALLERY_MORE, cost };
    }
  }
  return best || { dir: dirs[0], walk: MINER_WALK_DEFAULT, ramp: MINER_RAMP_DEFAULT, gallery: MINER_GALLERY_MAX, cost: -1 };
}

const step = (directive, a = 0, b = 0, c = 0, limitKind = LIMIT_NONE, limit = 0) => [directive, a, b, c, limitKind, limit];
const HOME = step(D_HOME);
const DROP = step(D_DROP, DROP_AT_STORE);
const REPEAT = step(D_REPEAT, 0, 0);

/** One round of the miner: six steps. */
function minerRound(front, walk, plan) {
  return [
    step(D_MOVE, front, 0, 0, LIMIT_TILES, walk),
    step(D_DIG, front, DIG_DOWN, 0, LIMIT_TILES, plan.ramp),
    step(D_DIG, front, DIG_LEVEL, IRON_ORE, LIMIT_TILES, plan.gallery),
    step(D_COLLECT, RES_IRON_ORE), HOME, DROP,
  ];
}

/**
 * The four starter scrolls of the castle `castle` (from world.castles), as scroll definitions
 * for createScroll. Pure: reads the map only.
 */
export function starterScrolls(world, castle) {
  const gx = castle.gateX, gy = castle.gateY;
  const out = nearestDir(gx - castle.x, gy - castle.y);       // away from the keep
  const wood = centreOf(world, gx, gy, [OBJ_PINE, OBJ_LEAF_TREE]);
  const food = centreOf(world, gx, gy, [OBJ_CROP, OBJ_BUSH]);
  const woodDir = wood ? nearestDir(wood.dx, wood.dy) : out;
  // Crops lie in a block beside the road: the diagonal toward its middle crosses it.
  const foodDir = food ? nearestDir(food.dx, food.dy) : out;
  // The miner digs along the castle front, so its tunnel stays on the gate's own row or
  // column: Go home then faces straight back along the tunnel and walks out of it and up the
  // ramp. Which side, how long a ramp and how long a gallery come from where the ore lies;
  // never the side the woodcutters walk to, or they would walk into the mouth of the ramp.
  const left = (out + 6) & 7, right = (out + 2) & 7;
  const woodSide = wood ? DIR_DX[left] * wood.dx + DIR_DY[left] * wood.dy : 0;
  // (The two diagonals away from the keep, and straight away from it along the road to the
  // enemy, work the same way: Go home walks straight back.)
  const sides = [woodSide > 0 ? right : left, woodSide > 0 ? left : right, (out + 1) & 7, (out + 7) & 7, out]
    .filter((d) => d !== woodDir && d !== foodDir);
  const plan = planMine(world, castle, sides);
  const front = plan.dir;
  // Stone: the straight walk that passes the most boulders (not down the miners' line); if none
  // passes any, two legs to the nearest boulder, the straight leg never along the miners' line.
  const ray = boulderRay(world, gx, gy, front);
  const boulder = ray < 0 ? nearestBoulder(world, gx, gy) : null;
  const stoneMoves = [];
  if (ray >= 0) stoneMoves.push(step(D_MOVE, ray, 0));
  else if (boulder) {
    const legs = twoLegs(boulder.dx, boulder.dy);
    if (legs.straight === 0) stoneMoves.push(step(D_MOVE, legs.second, 0));
    else if (legs.first !== front) {
      stoneMoves.push(step(D_MOVE, legs.first, 0, 0, LIMIT_TILES, legs.straight));
      stoneMoves.push(step(D_MOVE, legs.second, 0));
    } else {
      const diagonal = Math.min(Math.abs(boulder.dx), Math.abs(boulder.dy));
      stoneMoves.push(step(D_MOVE, legs.second, 0, 0, LIMIT_TILES, diagonal));
      stoneMoves.push(step(D_MOVE, legs.first, 0));
    }
  } else stoneMoves.push(step(D_MOVE, out, 0));
  return [
    { name: 'Woodcutter', colour: 0, main: [step(D_MOVE, woodDir, 1), step(D_COLLECT, RES_WOOD), HOME, DROP, REPEAT] },
    { name: 'Food gatherer', colour: 1, main: [step(D_MOVE, foodDir, 0), step(D_COLLECT, RES_FOOD), HOME, DROP, REPEAT] },
    { name: 'Stone hauler', colour: 2, main: [...stoneMoves, step(D_COLLECT, RES_STONE), HOME, DROP, REPEAT] },
    // The miner's round is written out twice. A new worker starts on the gate tile; one coming
    // back up the tunnel stops at the first tile within reach of the gate, STORE_REACH tiles
    // along the same line. The second round walks that much less before the ramp, so every
    // round starts the ramp on the same tile: a ramp started further on would cut a second,
    // deeper ramp into the gallery floor.
    { name: 'Miner', colour: 3, main: [...minerRound(front, plan.walk, plan), ...minerRound(front, plan.walk - STORE_REACH, plan), step(D_REPEAT, 6, 0)] },
  ];
}

/**
 * The world of a match, before any command: the generated map with the spawning rule set and
 * recording on. `workers`: how many in all (half per castle); default 30 per castle. Build a
 * fresh one with the same options to replay a match's log.
 */
export function buildMatchWorld({ seed = 1, size = 160, workers = null } = {}) {
  const world = generateMap({ seed, width: size, height: size });
  const castles = Math.max(1, world.castles.length);
  const cap = workers === null || workers === undefined
    ? DEFAULT_WORKERS_PER_CASTLE
    : Math.max(0, Math.ceil(workers / castles));
  world.rules = { ...DEFAULT_RULES, workerCap: cap };
  world.recording = true;
  return world;
}

/**
 * Builds and starts a match. Returns { world, scrollIds } with scrollIds[p] the ids of player
 * p's starter scrolls in the order above.
 */
export function createMatch(options = {}) {
  const world = buildMatchWorld(options);
  const scrollIds = [];
  for (const castle of world.castles) {
    const p = castle.owner, ids = [];
    for (const scroll of starterScrolls(world, castle)) {
      if (applyCommand(world, { t: 'createScroll', p, scroll })) ids.push(world.lastScrollId);
    }
    if (ids.length) applyCommand(world, { t: 'gate', p, id: ids[0] });
    scrollIds[p] = ids;
  }
  return { world, scrollIds };
}
