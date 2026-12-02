// The start of a match (page side): builds the world and sets it going as a game. Workers come
// out of the castle gates by the game's own rule (world.rules), and every player gets eight
// starter scrolls, created by commands at tick 0, with the first one on the gate:
//   Woodcutter     walk toward the castle's wood (following the road), collect wood, go home,
//                  drop it, make an axe if the old one is worn and the stock can pay, repeat
//   Food gatherer  the same round for food, toward the field
//   Stone hauler   the same round for stone, toward the nearest boulder (by two straight legs,
//                  because a worker only walks the eight compass directions and only gathers
//                  from the tiles right beside it)
//   Miner          a few tiles along the castle front, a ramp down, a level gallery until iron
//                  ore shows, collect it, go home, drop it, repeat; a shovel made at the gate
//   Hut builder    take wood, walk part of the way to the wood, build a storage hut there, go
//                  home, repeat (the unfinished site draws the next loads in; then a new one)
//   Smelter crew   smelt iron at the smelter, wait a while, repeat
//   Wall mender    home first; then wood to mend the door, stone to mend the walls and towers
//                  near the gate, repeat (each load is put back before the next is taken). With
//                  nothing to mend it stays at the gate, taking and putting back.
//   Moat digger    from the gate: along the castle's front wall, on the side away from the wood,
//                  a ditch of five tiles, dug one tile at a time toward the road, then home. It
//                  is measured from the gate tile, so it is for a worker standing on the gate (a
//                  new one, or one waiting there); handed out twice, the second walks into the ditch
//   Gate guard     (milestone 5) a spear made at the gate, a few tiles out of the gate, Guard here
//   Siege crew     Fire siege weapon for as long as there is ammunition, Go home, Make ammunition
//                  (plain shot), Supply weapon, Repeat. Supply and Fire find a weapon within the
//                  area around the worker, so this suits a weapon standing near the castle (or a
//                  worker handed it beside one)
// (The last four are for trying the castle, fighting and siege directives at once; nobody follows
// them at the start, and the stand-in bot never puts them on the gate.)
//
// With the economy on (the page's match; the benchmark leaves it off) a new worker costs food,
// each player starts with some stock and ten workers, and the first workers are spread over the
// starter jobs by commands at tick 0, so an untouched castle grows on its own food (ECONOMY
// below). The map generator builds each castle (keep, walls, towers, door) and puts a smelter
// beside its gate.
//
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
  LIMIT_TILES, LIMIT_TICKS, DEFAULT_RULES, STORE_REACH, BUILD_STORAGE,
  TOOL_AXE, TOOL_SHOVEL, DIR_E, TICKS_PER_SECOND, W_NONE, WALK_TICKS, REPAIR_DOOR, REPAIR_WALLS,
} from './sim/constants.js';
import { isSolid } from './sim/world.js';
import { spawnWorker, workerHandle } from './sim/workers.js';
import { compassDir } from './sim/directives.js';
import {
  D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_DROP, D_REPEAT, D_BUILD, D_SMELT, D_MAKE_TOOL,
  D_REBUILD, D_MOAT, DROP_AT_STORE, D_MAKE_WEAPON, D_GUARD, D_FIRE, D_MAKE_AMMO, D_SUPPLY,
} from './sim/directive-table.js';
import { WEAPON_SPEAR, AMMO_SHOT } from './sim/constants.js';

export const DEFAULT_WORKERS_PER_CASTLE = 30;
// The economy of the page's match. Tuned (by running untouched matches on seeds 1 to 6) so that a
// castle starts with about 10 workers, has about 20 after five minutes on the food its own food
// gatherers bring, and has its first tools and storage hut by then.
export const ECONOMY = {
  workerFood: 35,                    // food a castle takes from the stock for each new worker
  startStock: [20, 10, 0, 20, 0, 0], // wood, stone, iron ore, food, sulfur, iron
  startWorkers: 10,                  // out of the gate at tick 0
  // How the first workers are spread, by starter scroll (in the order of starterScrolls; the wall
  // mender and the moat digger get nobody).
  startJobs: [3, 3, 1, 1, 1, 1],
};
const TOOL_TRY_TICKS = 2 * TICKS_PER_SECOND; // Make tool gives up after this when the stock cannot pay
const SMELT_REST_TICKS = 10 * TICKS_PER_SECOND;
const SMELT_START_TICKS = 6 * 60 * TICKS_PER_SECOND; // the smelter crew starts after six minutes
const HOMEWARD_TICKS = 3 * TICKS_PER_SECOND;     // the woodcutter's first stretch home, before it looks for a store
const DROP_TICKS = 10 * TICKS_PER_SECOND;        // then on toward a store (the gate is never further)
const HUT_SHORT = 9;                             // the hut stands this many tiles short of the wood's middle (forests reach 8 out)
// The hut builder carries this many loads (one hut's wood), then is done and takes the gate's scroll.
const HUT_ROUNDS = 4;
// Collect stone (and food) give up after this: once the boulders near the road are used up, a hauler would
// walk on toward stone it notices in the ravine wall, and fall in.
const STONE_TICKS = 12 * TICKS_PER_SECOND;
const STONE_TICKS_MIN = 6 * TICKS_PER_SECOND; // (stoneLimit) gathering a load from a boulder by hand
const FOOD_TICKS = 15 * TICKS_PER_SECOND; // the same for food, once the field is bare
const WOOD_TICKS = 10 * TICKS_PER_SECOND; // and for wood, once the near trees are gone (the forests lie 17 to 19 tiles out)
const ORE_TICKS = 20 * TICKS_PER_SECOND;  // and for ore, so a miner whose gallery missed comes back
// ... but never longer than walking back out of its own gallery and ramp takes (and never shorter
// than gathering a load by hand). A miner whose gallery found nothing turns at the gallery's end
// and walks back the way it came; with more time it would walk on past the gate, and a miner
// digging diagonally away from the castle would walk on into the castle's corner and pace there.
const ORE_TICKS_MIN = 7 * TICKS_PER_SECOND;
const LOOK_RADIUS = 30;          // tiles around a gate searched for wood, food and boulders
const MINER_WALK_MIN = 3;        // tiles along the castle front before the ramp starts
const MINER_WALK_MAX = 8;
const MINER_WALK_DEFAULT = 4;
const MINER_RAMP_MIN = 8;        // tiles of ramp down (one level a tile) the plan may choose
const MINER_RAMP_MAX = 18;
const MINER_RAMP_DEFAULT = 12;   // when no plan reaches ore
const MINER_GALLERY_MAX = 34;    // the longest gallery a plan may need before the first ore
const MINER_GALLERY_MORE = 16;   // room for the gallery to go on once the first ore is used up
// The moat digger. The castle's front wall stands FRONT_WALL tiles out from its centre, the gate
// GATE_OUT (map generator): the ditch runs one tile in front of the wall, from MOAT_FROM tiles to
// one side of the road back toward it, MOAT_TILES long. Every tile of it lies beside the wall or
// a tower, where the map generator puts no tree, crop or boulder, so Dig moat always can dig.
const FRONT_WALL = 7, GATE_OUT = 11;
const MOAT_FROM = 6, MOAT_TILES = 5;
const GUARD_OUT = 3;             // tiles out of the gate a gate guard stands
const WEAPON_TRY_TICKS = 6 * TICKS_PER_SECOND; // making a spear takes two seconds at the store; room to walk to it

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
      // Room to go on once the first ore is used up, but only as far as the gallery stays safe
      // (no water, a floor, a roof): past that a miner would dig into a flooded cavern.
      let more = 0;
      for (let k = ramp + found + 1; k <= ramp + found + MINER_GALLERY_MORE; k++) {
        const x = sx + ddx * k, y = sy + ddy * k, f = z0 - ramp;
        if (!inside(x, y) || !isSolid(at(x, y, f - 1)) || top[y * W + x] < f + 2) break;
        let wet = false;
        for (let z = f; z <= f + 3; z++) if (at(x, y, z) === WATER) wet = true;
        for (let sd = 0; sd < 8 && !wet; sd += 2) if (at(x + DIR_DX[sd], y + DIR_DY[sd], f) === WATER || at(x + DIR_DX[sd], y + DIR_DY[sd], f + 1) === WATER) wet = true;
        if (wet) break;
        more++;
      }
      const cost = ramp + found + walk / 4; // tiles dug; walking on the surface is cheap
      if (!best || cost < best.cost) best = { dir, walk, ramp, gallery: found + Math.max(0, more - 1), cost };
    }
  }
  return best || { dir: dirs[0], walk: MINER_WALK_DEFAULT, ramp: MINER_RAMP_DEFAULT, gallery: MINER_GALLERY_MAX, cost: -1 };
}

const step = (directive, a = 0, b = 0, c = 0, limitKind = LIMIT_NONE, limit = 0) => [directive, a, b, c, limitKind, limit];
const HOME = step(D_HOME);
const DROP = step(D_DROP, DROP_AT_STORE);
const REPEAT = step(D_REPEAT, 0, 0);
// Make a tool at the gate, with a time limit: a stock that cannot pay costs a moment, not the job.
const MAKE = (kind) => step(D_MAKE_TOOL, kind, 0, 0, LIMIT_TICKS, TOOL_TRY_TICKS);

/** One round of the miner: six steps. */
function minerRound(front, walk, plan) {
  return [
    step(D_MOVE, front, 0, 0, LIMIT_TILES, walk),
    step(D_DIG, front, DIG_DOWN, 0, LIMIT_TILES, plan.ramp),
    step(D_DIG, front, DIG_LEVEL, IRON_ORE, LIMIT_TILES, plan.gallery),
    step(D_COLLECT, RES_IRON_ORE, 0, 0, LIMIT_TICKS, Math.max(ORE_TICKS_MIN, Math.min(ORE_TICKS, (plan.ramp + plan.gallery) * WALK_TICKS))), HOME, DROP,
  ];
}

/**
 * The eight starter scrolls of the castle `castle` (from world.castles), as scroll definitions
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
  // (The two diagonals away from the keep work the same way: Go home walks straight back. Never
  // straight out along the road to the enemy (milestone 5): its ramp is an open trench in the road,
  // and everyone walking the road toward the enemy, a siege weapon's builders and crew included,
  // fell in and was stuck there.)
  // The stone haulers' best straight walk is kept for them (the miners keep off it).
  const bestStone = boulderRay(world, gx, gy);
  const sides = [woodSide > 0 ? right : left, woodSide > 0 ? left : right, (out + 1) & 7, (out + 7) & 7]
    .filter((d) => d !== woodDir && d !== foodDir && d !== bestStone);
  const plan = planMine(world, castle, sides.length ? sides : [left, right]);
  // The moat goes on the side away from the wood, so no woodcutter walks into it.
  const moatSide = woodSide > 0 ? right : left;
  const front = plan.dir;
  // Stone: the straight walk that passes the most boulders (not down the miners' line); if none
  // passes any, two legs to the nearest boulder, the straight leg never along the miners' line.
  const ray = boulderRay(world, gx, gy, front);
  const stoneTicks = (moves) => stoneLimit(world, gx, gy, moves);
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
    // Every round starts and ends at the gate, so a round that finds no tree cannot drift away.
    // Homeward a few seconds (facing the gate), then into the first store it notices: the storage
    // hut at the forest edge when there is one, else on into the gate. An axe at that store, then
    // home before the next round, so a round that found no tree cannot drift away from the gate.
    { name: 'Woodcutter', colour: 0, main: [step(D_MOVE, woodDir, 1), step(D_COLLECT, RES_WOOD, 0, 0, LIMIT_TICKS, WOOD_TICKS), step(D_HOME, 0, 0, 0, LIMIT_TICKS, HOMEWARD_TICKS), step(D_DROP, DROP_AT_STORE, 0, 0, LIMIT_TICKS, DROP_TICKS), MAKE(TOOL_AXE), HOME, REPEAT] },
    { name: 'Food gatherer', colour: 1, main: [step(D_MOVE, foodDir, 0), step(D_COLLECT, RES_FOOD, 0, 0, LIMIT_TICKS, FOOD_TICKS), HOME, DROP, REPEAT] },
    { name: 'Stone hauler', colour: 2, main: [...stoneMoves, step(D_COLLECT, RES_STONE, 0, 0, LIMIT_TICKS, stoneTicks(stoneMoves)), HOME, DROP, REPEAT] },
    // The miner's round is written out twice. A new worker starts on the gate tile; one coming
    // back up the tunnel stops at the first tile within reach of the gate, STORE_REACH tiles
    // along the same line. The second round walks that much less before the ramp, so every
    // round starts the ramp on the same tile: a ramp started further on would cut a second,
    // deeper ramp into the gallery floor.
    // A shovel first (at the gate), and again after every second round.
    { name: 'Miner', colour: 3, main: [MAKE(TOOL_SHOVEL), ...minerRound(front, plan.walk, plan), ...minerRound(front, plan.walk - STORE_REACH, plan), MAKE(TOOL_SHOVEL), step(D_REPEAT, 7, 0)] },
    // The hut goes where the builder stands after its walk: part of the way to the wood, where
    // woodcutters pass with their loads.
    { name: 'Hut builder', colour: 6, main: [step(D_TAKE, RES_WOOD), step(D_MOVE, woodDir, 0, 0, LIMIT_TILES, hutWalk(wood)), step(D_BUILD, BUILD_STORAGE), HOME, step(D_REPEAT, 0, HUT_ROUNDS - 1)] },
    // The crew lets the miner's ore pile up first, so the first iron comes after some minutes.
    { name: 'Smelter crew', colour: 5, main: [step(D_WAIT, 0, 0, 0, LIMIT_TICKS, SMELT_START_TICKS), step(D_SMELT), step(D_WAIT, 0, 0, 0, LIMIT_TICKS, SMELT_REST_TICKS), step(D_REPEAT, 1, 0)] },
    // The door is wood and the walls stone, so a round takes each in turn: wood for the door (or
    // any wooden piece near the gate), then stone for the walls (then the towers, the keep). A
    // load left over is put back first (Drop at store), or Take would put it down as a pile on
    // the ground. Rebuild damage ends at once when nothing within reach needs it, so with
    // nothing to mend it stays at the gate. Home first, so the round starts at the store.
    { name: 'Wall mender', colour: 7, main: [
      HOME, DROP, step(D_TAKE, RES_WOOD), step(D_REBUILD, REPAIR_DOOR),
      DROP, step(D_TAKE, RES_STONE), step(D_REBUILD, REPAIR_WALLS), step(D_REPEAT, 1, 0),
    ] },
    // Out along the side away from the wood, back to the tile in front of the wall, then toward
    // the road: a step, a ditch dug behind it (Dig moat digs the tile just left), and again. It
    // ends beside the road and walks home away from the ditch, never across it.
    { name: 'Moat digger', colour: 4, main: [
      step(D_MOVE, moatSide, 0, 0, LIMIT_TILES, MOAT_FROM),
      step(D_MOVE, (out + 4) & 7, 0, 0, LIMIT_TILES, GATE_OUT - FRONT_WALL - 1),
      step(D_MOVE, (moatSide + 4) & 7, 0, 0, LIMIT_TILES, 1), step(D_MOAT), step(D_REPEAT, 2, MOAT_TILES - 1),
      HOME,
    ] },
    // Milestone 5. A spear at the gate (a moment's try: a stock that cannot pay costs a moment),
    // a few tiles out, then it stands guard there for good.
    { name: 'Gate guard', colour: 1, main: [
      step(D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, WEAPON_TRY_TICKS),
      step(D_MOVE, out, 0, 0, LIMIT_TILES, GUARD_OUT),
      step(D_GUARD),
    ] },
    { name: 'Siege crew', colour: 3, main: [
      step(D_FIRE, 0), HOME, step(D_MAKE_AMMO, AMMO_SHOT), step(D_SUPPLY), step(D_REPEAT, 0, 0),
    ] },
  ];
}

/**
 * How long the stone hauler's Collect may look for stone: no longer than walking on from the end
 * of its moves over ground that stays within a level of itself takes. Past a drop or water (the
 * ravine), a hauler that found no boulder would walk on and fall in or drown, so it gives up
 * before; never longer than STONE_TICKS, never shorter than gathering a load.
 */
function stoneLimit(world, gx, gy, moves) {
  const W = world.width, H = world.height, top = world.top;
  let ex = 0, ey = 0, dir = 0;
  for (const m of moves) {
    dir = m[1];
    if (m[4] === LIMIT_TILES) { ex += DIR_DX[dir] * m[5]; ey += DIR_DY[dir] * m[5]; }
  }
  const diagonal = DIR_DX[dir] !== 0 && DIR_DY[dir] !== 0;
  // A round starts wherever the last one's Drop ended: anywhere within STORE_REACH of the gate.
  // The shortest safe walk from any of those starts counts.
  let tiles = 40;
  for (let oy = -STORE_REACH; oy <= STORE_REACH; oy++) for (let ox = -STORE_REACH; ox <= STORE_REACH; ox++) {
    let x = gx + ox + ex, y = gy + oy + ey, n = 0;
    for (; n < tiles; n++) {
      const nx = x + DIR_DX[dir], ny = y + DIR_DY[dir];
      if (nx < 2 || ny < 2 || nx >= W - 2 || ny >= H - 2) break;
      const a = top[y * W + x], b = top[ny * W + nx];
      if (a - b > 1 || world.cells[(ny * W + nx) * LEVELS + b + 1] === WATER) break;
      x = nx; y = ny;
    }
    tiles = n;
  }
  const ticks = Math.round(tiles * WALK_TICKS * (diagonal ? 1.4 : 1));
  return Math.max(STONE_TICKS_MIN, Math.min(STONE_TICKS, ticks));
}

/** How far the hut builder walks toward the wood: to the forest edge, a few tiles short of its middle. */
function hutWalk(wood) {
  if (!wood) return 6;
  const d = Math.max(Math.abs(wood.dx), Math.abs(wood.dy));
  return Math.max(4, Math.min(16, Math.round(d - HUT_SHORT)));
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
    world.rules.startStock = ECONOMY.startStock.slice();
    for (const c of world.castles) {
      // (The map generator has put a smelter beside the gate.) The first workers, out of the gate at once, facing away from the keep (as spawn.js does).
      const n = Math.min(ECONOMY.startWorkers, cap);
      const dir = compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E);
      for (let k = 0; k < n; k++) spawnWorker(world, c.owner, c.gateX, c.gateY, dir);
    }
  }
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
    // The first workers (economy on), spread over the jobs by commands, like any player's.
    const ws = world.workers, first = [];
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) first.push(workerHandle(world, i));
    let k = 0;
    ECONOMY.startJobs.forEach((count, job) => {
      const hs = first.slice(k, k + count);
      k += count;
      if (hs.length && ids[job] !== undefined) applyCommand(world, { t: 'assign', p, workers: hs, id: ids[job] });
    });
    if (k < first.length && ids.length) applyCommand(world, { t: 'assign', p, workers: first.slice(k), id: ids[0] });
  }
  return { world, scrollIds };
}
