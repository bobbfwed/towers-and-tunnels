// The map generator: a two-castle map from a seed. Same seed and size give the same world, byte
// for byte, on every device. Whole numbers and the seeded generator only.
//
// The owner, after the first play of 0.1 (PLAN section 2): "The map needs to be larger and it needs
// to be more difficult to find the other keep." So the castles are no longer mirror images: they
// stand where the seed puts them (120 to 170 tiles apart on the 256 map, in any direction), each
// door facing a direction of its own, and the roads form a network with forks and dead ends in which
// the way to the enemy has to be found. What lies near a castle is small ("significantly limited
// compared to what is on the map elsewhere") and away from the road an attacker comes by; the rich
// places lie further out.
//
// Fair by construction, not by mirror:
//   - Home. Everything around a castle comes from one layout (HOME_LAYOUT), written for a castle
//     whose door faces east and turned with the castle: the same field, wood, boulders and patch of
//     ore at the same walks from the home tile. The home ground is flat (one level per castle) and
//     its columns of cells are filled from the castle's own turned coordinates, so the two homes are
//     the same cell for cell, only turned.
//   - Further out. Each castle gets the same list of rich places (same kinds, same amounts), and
//     each place lies at the same distance band from its own home tile for both (closer than 60,
//     60 to 100, beyond 100 on the 256 map) and beyond 100 from the enemy's: so what lies within 60
//     and within 100 tiles of each home tile is the same. Two places in the middle lie on the line
//     halfway between the home tiles. Smaller things scattered over the map (a grove, a boulder,
//     pockets of stone, ore and sulfur underground) come in pairs: a spot and its reflection across
//     that halfway line, which is as far from the other home tile as the spot is from the first.
//   - The road from door to door is the same for both by nature; the middle fork lies where it
//     crosses the halfway line.
//
// Order of work: the plan first, on paper (castles, home layouts, the road network, the rich
// places; tried again with the next random numbers until every rule holds), then the surface is
// shaped around it (hills, the flat homes, the mounds of ore and sulfur, the roads smoothed, every
// slope made walkable), then the ravine along the halfway line, short cliffs and ponds, the columns
// of cells with their layers, pockets, the ore and sulfur of the rich places and of each home, the
// caverns. Objects come last, on the finished ground, after the castles' pieces.

import {
  LEVELS, AIR, TOPSOIL, DIRT, ROCK, WATER, BEDROCK, STONE, IRON_ORE, SULFUR, FLAG_PATH,
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, OBJ_SMELTER, BUILD_SMELTER, OBJECT_TYPES,
  PIECES, PIECE_KEEP, PIECE_TOWER, PIECE_WALL, PIECE_DOOR, PIECE_SEGMENT,
  DIR_DX, DIR_DY, DIR_N, DIR_E, DIR_S, DIR_W, DIR_NW,
  RES_WOOD, RES_STONE, RES_IRON_ORE, RES_FOOD, RES_SULFUR, LOAD_MAX,
  MAP_MIN_SIZE, MAP_REFERENCE_AREA, EDGE_MARGIN,
  SURFACE_BASE, SURFACE_MIN, SURFACE_MAX, HILL_AMPLITUDE, HILL_SCALE_LARGE, HILL_SCALE_SMALL,
  HILL_SMALL_WEIGHT, TOPSOIL_DEPTH, DIRT_MIN, DIRT_MAX, DIRT_SCALE,
  CASTLE_SLOPE_NUM, CASTLE_SLOPE_DEN, CASTLE_SLOPE_REACH, CASTLE_RISE,
  ROAD_HALF_WIDTH_X10,
  RAVINE_WIDTH_MIN, RAVINE_WIDTH_MAX, RAVINE_DEPTH, RAVINE_WANDER, RAVINE_WANDER_SCALE,
  RAVINE_END_MARGIN, RAVINE_NECK_HALF, RAVINE_POOL_DEPTH,
  MESAS_PER_SIDE, MESA_RADIUS_MIN, MESA_RADIUS_MAX, MESA_RAISE_MIN, MESA_RAISE_MAX,
  PONDS_PER_SIDE_MIN, PONDS_PER_SIDE_MAX, POND_RADIUS_MIN, POND_RADIUS_MAX,
  FOREST_PINE_SCALE, CASTLE_OBJECT_RANGE, GROVE_TREES_MIN, GROVE_TREES_MAX, GROVE_RADIUS,
  POCKET_KINDS, POCKET_CASTLE_RANGE, RAVINE_WALL_POCKETS, POCKET_RAGGEDNESS,
  CAVERNS_PER_SIDE, CAVERN_RADIUS_MIN, CAVERN_RADIUS_MAX, CAVERN_HEIGHT_MIN, CAVERN_HEIGHT_MAX,
  CAVERN_ROOF, STORE_REACH,
  MAP_SCALE_SIZE, CASTLE_DISTANCE_MIN, CASTLE_DISTANCE_MAX, CASTLE_EDGE, CASTLE_APART,
  CASTLE_DOOR_ROOM, HOME_FLAT_RADIUS, ROAD_FIRST_FORK_MIN, ROAD_FIRST_FORK_MAX, ROAD_CLEAR,
  ROAD_EDGE, ROAD_SUPPLY_CLEAR, ROAD_RAVINE_CLEAR, ROAD_BEND_COS2, RICH_PER_CASTLE, RICH_MIDDLE,
  RICH_RADIUS, RICH_MIN, RICH_MAX, FAIR_RADII, RICH_WOOD_TREES, RICH_FIELD_CROPS,
  RICH_FIELD_BUSHES, RICH_QUARRY_BOULDERS, RICH_MOUND, RICH_BODY_RADIUS, SCATTER_GROVES,
  SCATTER_BOULDERS, SCATTER_BUSHES,
} from './constants.js';
import { createRng, rngInt, rngRange, hash2, hash3, hash32 } from './rng.js';
import { valueNoise1, valueNoise2, isqrt } from './noise.js';
import { createWorld, finishBulk, addObject, addStore } from './world.js';
import { addPiece } from './pieces.js';

const RAVINE_DRY = 1, RAVINE_POOL = 2;     // values in g.ravine
const BIG = 1 << 20;
const PLAN_TRIES = 80;                     // plans tried before the best one is taken

// What the pockets in the ravine walls are made of, in turn.
const WALL_POCKET_MATERIALS = [STONE, IRON_ORE, SULFUR];

// Ground that pockets of stone and ore may replace (not air, water or bedrock).
const HOST = new Uint8Array(256);
HOST[TOPSOIL] = 1; HOST[DIRT] = 1; HOST[ROCK] = 1;
// Ground the body of a rich place may replace: plain ground and other pockets.
const ANY_GROUND = HOST.slice();
ANY_GROUND[STONE] = 1; ANY_GROUND[IRON_ORE] = 1; ANY_GROUND[SULFUR] = 1;

// ---------------------------------------------------------------------------------------------
// The home layout
// ---------------------------------------------------------------------------------------------

/**
 * What lies around every castle, written for a castle whose door faces east, in tiles from the
 * castle's centre (x grows east, y south); each castle turns it with its door (castle.turn). The
 * ring of walls runs from x -6 to 7 and y -7 to 6, the door in the east side on rows -1 and 0, the
 * home tile (where workers appear, unload and start their rounds) directly outside it at (8, 0),
 * and the road leaves eastward along rows -1 and 0.
 *
 * Small, as the owner asked: a field of 20 crops and 3 bushes (it feeds about three farmers for
 * good, as crops and bushes grow back), a wood of 9 trees (320 wood), 2 boulders (240 stone) and 8
 * cells of iron ore (40 iron) under the ground beside the castle, reached by a short ramp. No sulfur.
 * The field and the boulders lie to the left of the door (north, as written), the wood and the ore
 * to the right, all at least 12 tiles from the road out of the door, and every walk to them leaves
 * that road within 3 tiles (5 from the second round on, which starts 2 tiles out).
 *
 * `jobs`: the walks the ready-made jobs take (src/match.js), as [direction, tiles] legs written for
 * the east-facing castle, each ending where (nearly) everything of its kind lies within the 6 tiles
 * a worker looks around it, also from the second round on, which starts 2 tiles further along the
 * first leg (a Collect ends at once when nothing is left in that area, the owner's rule of 0.1.01);
 * the iron miner walks, then digs a ramp of `ramp` tiles down and a gallery
 * of up to `gallery` tiles until ore shows. Its first round digs along row 11, the later ones (which
 * start 2 tiles south) along row 13: the ore lies in row 12, in reach of both, at the level of the
 * gallery's floor and the one above (`depths`: levels under the home ground).
 */
const crops = [];
for (let y = -19; y <= -16; y++) for (let x = 7; x <= 11; x++) crops.push([x, y]);
export const HOME_LAYOUT = {
  home: [8, 0],
  ring: { west: -6, east: 7, north: -7, south: 6 },
  crops,
  bushes: [[6, -18], [12, -17], [12, -20]],
  trees: [[9, 15, OBJ_LEAF_TREE], [11, 15, OBJ_PINE], [13, 15, OBJ_LEAF_TREE], [10, 17, OBJ_PINE],
    [12, 17, OBJ_LEAF_TREE], [9, 19, OBJ_PINE], [11, 19, OBJ_LEAF_TREE], [13, 19, OBJ_PINE],
    [11, 21, OBJ_LEAF_TREE]],
  boulders: [[0, -22], [2, -24]],
  ore: { cells: [[-2, 12], [-3, 12], [-4, 12], [-5, 12]], depths: [5, 4] },
  smelter: [9, -3],
  jobs: {
    food: [[DIR_E, 3], [DIR_N, 15]],
    wood: [[DIR_E, 3], [DIR_S, 15]],
    stone: [[DIR_E, 3], [DIR_N, 13], [DIR_NW, 8]],
    ore: { walk: [[DIR_S, 11]], dig: DIR_W, ramp: 6, gallery: 8 },
    hut: [[DIR_E, 3], [DIR_S, 7]],        // halfway to the wood
    moat: { dir: DIR_N, from: 6 },         // along the front, away from the wood
  },
};

/** A direction of the east-facing layout, turned with a castle (turn: quarter turns clockwise). */
export function turnDir(d, turn) {
  return (d + 2 * turn) & 7;
}

/** The tile of castle c at (lx, ly) of the east-facing layout: [x, y]. */
export function layoutTile(c, lx, ly) {
  switch (c.turn & 3) {
    case 1: return [c.x - ly, c.y + lx];
    case 2: return [c.x - lx, c.y - ly];
    case 3: return [c.x + ly, c.y - lx];
    default: return [c.x + lx, c.y + ly];
  }
}

/** The layout coordinates of tile (x, y) for castle c (the reverse of layoutTile). */
export function layoutOf(c, x, y) {
  const dx = x - c.x, dy = y - c.y;
  switch (c.turn & 3) {
    case 1: return [dy, -dx];
    case 2: return [-dx, -dy];
    case 3: return [-dy, dx];
    default: return [dx, dy];
  }
}

/** A tile corner (roads are drawn between corners) of castle c's layout, turned: [x, y]. */
function layoutCorner(c, cx, cy) {
  switch (c.turn & 3) {
    case 1: return [c.x + 1 - cy, c.y + cx];
    case 2: return [c.x + 1 - cx, c.y + 1 - cy];
    case 3: return [c.x + cy, c.y + 1 - cx];
    default: return [c.x + cx, c.y + cy];
  }
}

// Rich places: what they hold. res: the resource; their radius is RICH_RADIUS.
const KIND_WOOD = 0, KIND_FIELD = 1, KIND_QUARRY = 2, KIND_ORE = 3, KIND_SULFUR = 4;
const KIND_RES = [RES_WOOD, RES_FOOD, RES_STONE, RES_IRON_ORE, RES_SULFUR];
const KIND_NAMES = ['wood', 'field', 'quarry', 'ore', 'sulfur'];
// The distance bands each kind tries first (0: closer than the first fair radius, 1: between, 2:
// beyond): wood, fields and quarries nearer, ore and sulfur further out.
const KIND_BANDS = [[0, 1, 2], [0, 1, 2], [0, 1, 2], [1, 0, 2], [1, 2, 0]];

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

/** Builds a map. Only two castles for now; sizes are multiples of 16 from 96 up. */
export function generateMap({ seed = 1, width = 160, height = 160, castles = 2 } = {}) {
  if (castles !== 2) throw new Error('generateMap: only two castles are supported so far');
  if (width < MAP_MIN_SIZE || height < MAP_MIN_SIZE) {
    throw new Error(`generateMap: maps must be at least ${MAP_MIN_SIZE} tiles across`);
  }
  const world = createWorld(width, height);
  world.seed = seed >>> 0;
  // The world's own generator (milestone 5b: siege weapons' characters, scatter), from the seed.
  world.rng = createRng((world.seed ^ 0x5e1e9e) | 0);
  const g = createContext(world);

  commitPlan(g, makePlan(g));
  shapeSurface(g);
  markRavine(g);
  addMesas(g);
  addPonds(g);
  fillColumns(g);
  paintPockets(g);
  paintPlaceBodies(g);
  paintHomeOre(g);
  carveRavine(g);
  carveCaverns(g);
  finishBulk(world);
  // The castles go up first, so that no object is placed where the walls would stand between
  // it and the home tile (see clearWalkHome).
  buildCastles(g);
  placeHomeObjects(g);
  placeSmelters(g);
  placeRichObjects(g);
  placeScatter(g);

  // Facts about the generated map, for tools and tests. Not part of the game state.
  world.mapInfo = {
    castleLevel: g.levels[0], castleLevels: g.levels.slice(), ravineFloor: g.ravineFloor,
    plan: g.planScore, planTries: g.planTries, ...g.placed,
    castleDistance: g.castleDistance, roadLength: g.roadLength,
  };
  return world;
}

function createContext(world) {
  const W = world.width, H = world.height, N = W * H;
  return {
    world, W, H, N, seed: world.seed, M: Math.min(W, H),
    rng: createRng(world.seed),
    S: new Int16Array(N),          // surface: level of the top solid cell of each column
    water: new Uint8Array(N),      // ponds: level of the highest water cell, 0 for none
    reserved: new Uint8Array(N),   // 1: ponds and short cliffs must stay off this tile
    ravine: new Uint8Array(N),     // RAVINE_DRY or RAVINE_POOL where the ravine is cut
    homeZone: new Uint8Array(N),   // castle index + 1 on the flat home ground (and a little more)
    noRavine: new Uint8Array(N),   // 1: the ravine is not cut here (roads, places, homes)
    deep: new Uint8Array(N),       // 1: a cavern is already under this tile
    levels: [0, 0], ravineFloor: 0,
    placed: { mesas: 0, ponds: 0, caverns: 0 }, // counts, for tools and tests
    places: [],                    // the rich places (see makePlan)
  };
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** An independent seed for one part of the generator, so parts do not disturb each other. */
function partSeed(g, part) {
  return hash32((g.seed + Math.imul(part, 0x9e3779b9)) | 0);
}

/** A count for a 160 by 160 map scaled by area, so bigger maps keep the same density. */
function scaled(g, n) {
  return Math.max(n > 0 ? 1 : 0, Math.floor((n * g.N) / MAP_REFERENCE_AREA));
}

/** A distance written for the 256 map, scaled to this map's shorter side. */
function sc(g, v) {
  return Math.floor((v * g.M) / MAP_SCALE_SIZE);
}

/** True if (x, y) is at least m tiles from every edge. */
function inside(g, x, y, m) {
  return x >= m && y >= m && x < g.W - m && y < g.H - m;
}

/** Whole-tile distance (rounded down) between two points. */
function dist(ax, ay, bx, by) {
  return isqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
}

/** Rounds n / m to the nearest whole number (m > 0). */
function divRound(n, m) {
  return Math.floor((2 * n + m) / (2 * m));
}

/** The direction (0..7) of a unit step (sx, sy), each -1, 0 or 1. */
function dirOf(sx, sy) {
  for (let d = 0; d < 8; d++) if (DIR_DX[d] === sx && DIR_DY[d] === sy) return d;
  return 0;
}

/** The compass direction closest to (vx, vy), in whole numbers (tan 22.5 degrees = sqrt 2 - 1). */
export function compassOf(vx, vy) {
  const ax = Math.abs(vx), ay = Math.abs(vy), s = (ax + ay) * (ax + ay);
  if (s < 2 * ax * ax) return dirOf(Math.sign(vx), 0);
  if (s < 2 * ay * ay) return dirOf(0, Math.sign(vy));
  return dirOf(Math.sign(vx), Math.sign(vy));
}

/** Steps between two compass directions, the short way round (0..4). */
function turnBetween(a, b) {
  const t = (a - b) & 7;
  return t > 4 ? 8 - t : t;
}

/** Is the vector (vx, vy) within 40 degrees of compass direction d (and not empty)? */
function within(vx, vy, d) {
  const dot = vx * DIR_DX[d] + vy * DIR_DY[d];
  if (dot <= 0) return false;
  const u2 = DIR_DX[d] !== 0 && DIR_DY[d] !== 0 ? 2 : 1;
  return 100 * dot * dot >= ROAD_BEND_COS2 * (vx * vx + vy * vy) * u2;
}

/** True if no tile within radius r of (x, y) is marked in mask. */
function discClear(g, mask, x, y, r) {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const tx = x + dx, ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= g.W || ty >= g.H) return false;
      if (mask[ty * g.W + tx]) return false;
    }
  }
  return true;
}

/** Sets every tile within radius r of (x, y) in mask to v. */
function markDisc(g, mask, x, y, r, v = 1) {
  const { W, H } = g;
  for (let dy = -r; dy <= r; dy++) {
    const ty = y + dy;
    if (ty < 0 || ty >= H) continue;
    for (let dx = -r; dx <= r; dx++) {
      const tx = x + dx;
      if (tx < 0 || tx >= W || dx * dx + dy * dy > r * r) continue;
      mask[ty * W + tx] = v;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The halfway line: geometry shared by the plan, the ravine and the pairs
// ---------------------------------------------------------------------------------------------

/** The line halfway between the two home tiles (A and B), for the functions below. */
function makeLine(a, b) {
  const dx = b.gateX - a.gateX, dy = b.gateY - a.gateY, len2 = dx * dx + dy * dy;
  return { ax: a.gateX, ay: a.gateY, bx: b.gateX, by: b.gateY, dx, dy, len2, len16: isqrt(256 * len2) };
}

/** Signed distance of tile (x, y) from the halfway line, in half tiles; positive toward B. */
function sideOf(L, x, y) {
  return Math.trunc((((2 * x - L.ax - L.bx) * L.dx + (2 * y - L.ay - L.by) * L.dy) * 16) / L.len16);
}

/** Position of tile (x, y) along the halfway line, in half tiles (0 halfway between A and B). */
function alongOf(L, x, y) {
  return Math.trunc((((2 * x - L.ax - L.bx) * -L.dy + (2 * y - L.ay - L.by) * L.dx) * 16) / L.len16);
}

/**
 * The reflection of tile (x, y) across the halfway line: as far from B as (x, y) is from A, and as
 * far from A as it is from B (to the nearest tile).
 */
export function reflectTile(L, x, y) {
  const num = (2 * x - L.ax - L.bx) * L.dx + (2 * y - L.ay - L.by) * L.dy;
  return [x - divRound(num * L.dx, L.len2), y - divRound(num * L.dy, L.len2)];
}

/** The tile of the halfway line nearest to (x, y). */
function ontoLine(L, x, y) {
  const [rx, ry] = reflectTile(L, x, y);
  return [Math.floor((x + rx + 1) / 2), Math.floor((y + ry + 1) / 2)];
}

/** A tile on the halfway line, t tiles along it from the point between A and B. */
function linePoint(L, t) {
  const x = Math.floor((L.ax + L.bx + 1) / 2) + Math.trunc((t * -L.dy * 16) / L.len16);
  const y = Math.floor((L.ay + L.by + 1) / 2) + Math.trunc((t * L.dx * 16) / L.len16);
  return ontoLine(L, x, y);
}

// ---------------------------------------------------------------------------------------------
// The plan: castles, home layouts, roads, rich places (geometry only, before any ground exists)
// ---------------------------------------------------------------------------------------------

/**
 * Tries plans until one keeps every rule (or PLAN_TRIES are used up, which only happens on maps
 * too small for all of it: then the plan with the fewest shortfalls is taken).
 */
function makePlan(g) {
  let best = null;
  g.planTries = 0;
  for (let t = 0; t < PLAN_TRIES; t++) {
    g.planTries++;
    // After half the tries the rules for the road from door to door are eased step by step (only
    // small maps need it): shorter legs, then no second and third fork, then a straight road.
    const p = tryPlan(g, t < PLAN_TRIES / 2 ? 0 : t < (PLAN_TRIES * 3) / 4 ? 1 : t < PLAN_TRIES - 2 ? 2 : 3);
    if (!p) continue;
    if (!best || p.short < best.short) best = p;
    if (p.short === 0) break;
  }
  if (!best) throw new Error('generateMap: no plan for this map');
  g.planScore = best.short;
  return best;
}

/** One plan, with `short` counting the rules it does not keep (0: all kept). Null if hopeless. */
function tryPlan(g, relax) {
  const rng = g.rng;
  const p = {
    castles: null, road: new Uint8Array(g.N), near: new Uint8Array(g.N), keepOff: new Uint8Array(g.N),
    stamp: new Int32Array(g.N), stampNow: 0,
    nodes: [], branches: [], places: [], short: 0, L: null, X: -1,
  };
  p.castles = placeCastles(g, rng);
  if (!p.castles) return null;
  for (const c of p.castles) markHomeKeepOff(g, p, c);
  p.L = makeLine(p.castles[0], p.castles[1]);

  // The middle fork: on the halfway line, somewhere along it, where the road crosses.
  const L = p.L;
  const [xx, xy] = linePoint(L, rngRange(rng, -sc(g, 26), sc(g, 26)));
  const n0 = compassOf(L.dx, L.dy);                 // castle 0's chain arrives at X going this way
  if (!inside(g, xx, xy, relax >= 3 ? EDGE_MARGIN + 2 : relax >= 2 ? ROAD_EDGE + 2 : ROAD_EDGE + 20)) return null;
  p.X = addNode(p, xx, xy, 'middle', -1);
  if (relax > 0) p.short++;

  // Both chains (the road from each door to the middle fork), then the middle branch, then the
  // side branches of each castle.
  for (let k = 0; k < 2; k++) if (!buildChain(g, p, k, k === 0 ? n0 : (n0 + 4) & 7, relax)) return null;
  buildMiddleBranch(g, p, n0);
  for (let k = 0; k < 2; k++) buildSides(g, p, k);

  // The route from door to door: long enough, with enough forks on it.
  const chain = chainNodes(p);
  p.chain = chain;
  let length = 0;
  for (let j = 1; j < chain.length; j++) length += branchBetween(p, chain[j - 1], chain[j]).length;
  const a = p.castles[0], b = p.castles[1];
  const straight = dist(a.gateX, a.gateY, b.gateX, b.gateY);
  p.roadLength = length; p.straight = straight;
  if (length * 10 < straight * 13) p.short++;
  for (let k = 0; k < 2; k++) {
    let chainForks = 0, forks = 0, ends = 0;
    for (const j of chain) if (p.nodes[j].castle === k && degree(p, j) >= 3) chainForks++;
    for (let j = 0; j < p.nodes.length; j++) {
      if (p.nodes[j].castle !== k) continue;
      if (p.nodes[j].kind === 'end') ends++;
      else if (degree(p, j) >= 3) forks++;
    }
    if (chainForks < 2) p.short++;
    if (forks < 4) p.short++;
    if (ends < 4) p.short++;
  }
  planPlaces(g, p);
  return p;
}

/**
 * The two castles: centres CASTLE_EDGE from every edge, CASTLE_DISTANCE_MIN to MAX apart and
 * CASTLE_APART apart on both axes (scaled), so the enemy may lie in any direction; each turned so
 * that its door faces a direction with room for the road (CASTLE_DOOR_ROOM to the edge).
 */
function placeCastles(g, rng) {
  const { W, H } = g;
  const edge = Math.min(CASTLE_EDGE, Math.floor((g.M - 1) / 2) - 8);
  const dmin = sc(g, CASTLE_DISTANCE_MIN), dmax = sc(g, CASTLE_DISTANCE_MAX), apart = sc(g, CASTLE_APART);
  let pos = null;
  for (let t = 0; t < 300 && !pos; t++) {
    const ax = rngRange(rng, edge, W - 1 - edge), ay = rngRange(rng, edge, H - 1 - edge);
    const bx = rngRange(rng, edge, W - 1 - edge), by = rngRange(rng, edge, H - 1 - edge);
    const d2 = (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
    if (d2 < dmin * dmin || d2 > dmax * dmax) continue;
    if (Math.abs(ax - bx) < apart || Math.abs(ay - by) < apart) continue;
    pos = [ax, ay, bx, by];
  }
  if (!pos) {
    // Too small a map for the rules: opposite corners.
    const flip = rngInt(rng, 2);
    pos = [edge, flip ? H - 1 - edge : edge, W - 1 - edge, flip ? edge : H - 1 - edge];
  }
  const out = [];
  for (let k = 0; k < 2; k++) {
    const x = pos[2 * k], y = pos[2 * k + 1];
    // Room in front of the door for each turn (0: east, 1: south, 2: west, 3: north).
    const room = [W - 1 - x, H - 1 - y, x, y];
    const ok = [];
    let bestTurn = 0;
    for (let t = 0; t < 4; t++) {
      if (room[t] >= Math.min(CASTLE_DOOR_ROOM, g.M >> 1)) ok.push(t);
      if (room[t] > room[bestTurn]) bestTurn = t;
    }
    const turn = ok.length ? ok[rngInt(rng, ok.length)] : bestTurn;
    const c = { x, y, turn, owner: k };
    const [gx, gy] = layoutTile(c, HOME_LAYOUT.home[0], HOME_LAYOUT.home[1]);
    c.gateX = gx; c.gateY = gy;
    c.facing = turnDir(DIR_E, turn);
    c.firstFork = rngRange(rng, ROAD_FIRST_FORK_MIN, ROAD_FIRST_FORK_MAX);
    out.push(c);
  }
  return out;
}

/** Every tile of castle c's home layout that holds a supply (for keeping roads off): [[x, y]]. */
function homeSupplyTiles(c) {
  const L = HOME_LAYOUT, out = [];
  for (const [x, y] of L.crops) out.push(layoutTile(c, x, y));
  for (const [x, y] of L.bushes) out.push(layoutTile(c, x, y));
  for (const [x, y] of L.trees) out.push(layoutTile(c, x, y));
  for (const [x, y] of L.boulders) out.push(layoutTile(c, x, y));
  for (const [x, y] of L.ore.cells) out.push(layoutTile(c, x, y));
  out.push(layoutTile(c, L.smelter[0], L.smelter[1]));
  return out;
}

/** Roads keep ROAD_SUPPLY_CLEAR tiles from castle c's home supplies and off its ring of walls. */
function markHomeKeepOff(g, p, c) {
  for (const [x, y] of homeSupplyTiles(c)) markDisc(g, p.keepOff, x, y, ROAD_SUPPLY_CLEAR);
  markDisc(g, p.keepOff, c.x, c.y, 13);
}

function addNode(p, x, y, kind, castle) {
  p.nodes.push({ x, y, kind, castle, used: [] });
  return p.nodes.length - 1;
}

function degree(p, j) {
  return p.nodes[j].used.length;
}

/** Can a branch leave node j in direction d (90 degrees or more from every branch there)? */
function slotFree(p, j, d) {
  for (const e of p.nodes[j].used) if (turnBetween(d, e) < 2) return false;
  return true;
}

function branchBetween(p, a, b) {
  for (const br of p.branches) if ((br.a === a && br.b === b) || (br.a === b && br.b === a)) return br;
  return null;
}

/**
 * A branch's corner points from P to Q, leaving P in direction d: five tiles straight along d (so
 * a worker standing at the fork facing d takes it), then one bend at most, every part within 40
 * degrees of d (so "Move d, follow path" walks it end to end), and with `endStub` four tiles
 * straight along d into Q (Q is a fork too). Null if Q does not lie that way.
 */
function shapeBranch(rng, px, py, d, qx, qy, endStub) {
  const ux = DIR_DX[d], uy = DIR_DY[d];
  const s0 = 5, s1 = endStub ? 4 : 0;
  const p1x = px + ux * s0, p1y = py + uy * s0, q1x = qx - ux * s1, q1y = qy - uy * s1;
  const vx = q1x - p1x, vy = q1y - p1y;
  if (Math.max(Math.abs(vx), Math.abs(vy)) < 4 || !within(vx, vy, d)) return null;
  const pts = [[px, py], [p1x, p1y]];
  const span = Math.floor(Math.max(Math.abs(vx), Math.abs(vy)) / 5);
  const o = span > 0 ? rngRange(rng, -span, span) : 0;
  if (o !== 0) {
    const bx = Math.floor((p1x + q1x) / 2) - uy * o, by = Math.floor((p1y + q1y) / 2) + ux * o;
    if (within(bx - p1x, by - p1y, d) && within(q1x - bx, q1y - by, d)) pts.push([bx, by]);
  }
  if (endStub) pts.push([q1x, q1y]);
  pts.push([qx, qy]);
  return pts;
}

/** The road tiles of a list of corner points (each once), into p.list; returns the count. */
function branchTiles(g, p, pts) {
  const { W, H } = g;
  p.stampNow++;
  const list = p.list || (p.list = []);
  let n = 0;
  for (let k = 1; k < pts.length; k++) {
    const [x0, y0] = pts[k - 1], [x1, y1] = pts[k];
    const minX = Math.max(0, Math.min(x0, x1) - 2), maxX = Math.min(W - 1, Math.max(x0, x1) + 2);
    const minY = Math.max(0, Math.min(y0, y1) - 2), maxY = Math.min(H - 1, Math.max(y0, y1) + 2);
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        const t = ty * W + tx;
        if (p.stamp[t] === p.stampNow || !roadHits(x0, y0, x1, y1, tx, ty)) continue;
        p.stamp[t] = p.stampNow;
        list[n++] = t;
      }
    }
  }
  return n;
}

/**
 * May a branch with these corner points be laid? Its tiles keep ROAD_EDGE from the edges, off the
 * homes' keep-off tiles, ROAD_CLEAR from other roads (except within 7 tiles of its own two nodes),
 * and with `side` set, on castle k's side of the halfway line by that many tiles.
 */
function branchFits(g, p, pts, k, side) {
  const W = g.W, n = branchTiles(g, p, pts);
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  for (let j = 0; j < n; j++) {
    const t = p.list[j], x = t % W, y = (t - x) / W;
    if (!inside(g, x, y, ROAD_EDGE) || p.keepOff[t]) return false;
    if (p.near[t] && (x - ax) * (x - ax) + (y - ay) * (y - ay) > 49 && (x - bx) * (x - bx) + (y - by) * (y - by) > 49) return false;
    if (side > 0) {
      const s = sideOf(p.L, x, y);
      if ((k === 0 ? -s : s) < 2 * side) return false;
    }
  }
  return true;
}

/** Lays a branch in the plan (its tiles are road, and the tiles around them are taken). */
function addBranch(g, p, a, b, d, pts, castle, chain) {
  const n = branchTiles(g, p, pts), W = g.W;
  for (let j = 0; j < n; j++) {
    const t = p.list[j];
    p.road[t] = 1;
    markDisc(g, p.near, t % W, (t - (t % W)) / W, ROAD_CLEAR);
  }
  let length = 0;
  for (let k = 1; k < pts.length; k++) { const dx = pts[k][0] - pts[k - 1][0], dy = pts[k][1] - pts[k - 1][1]; length += isqrt(16 * (dx * dx + dy * dy)); }
  p.branches.push({ a, b, dir: d, castle, chain, points: pts, length: Math.round(length / 4), tiles: n });
  p.nodes[a].used.push(d);
  p.nodes[b].used.push((d + 4) & 7);
}

/**
 * Castle k's chain: the road from its home tile out of the door to the first fork (F1), then two
 * more forks (F2, F3) on the way to the middle fork X, which it reaches going in direction n
 * (across the halfway line). Every turn at a fork is 90 degrees or less.
 */
function buildChain(g, p, k, n, relax) {
  const rng = g.rng, c = p.castles[k];
  const home = addNode(p, c.gateX, c.gateY, 'home', k);
  const [s0x, s0y] = layoutCorner(c, 9, 0);
  const [f1x, f1y] = layoutCorner(c, 8 + (relax >= 2 ? ROAD_FIRST_FORK_MIN : c.firstFork), 0);
  const f1 = addNode(p, f1x, f1y, 'fork', k);
  if (!inside(g, f1x, f1y, relax >= 3 ? EDGE_MARGIN + 1 : ROAD_EDGE + 4)) return false;
  addBranch(g, p, home, f1, c.facing, [[s0x, s0y], [f1x, f1y]], k, true);
  p.nodes[home].used.length = 0; p.nodes[home].used.push(c.facing);
  // The home node's road starts one tile out (the door's column is not road); its corner is s0.
  p.nodes[home].cx = s0x; p.nodes[home].cy = s0y;

  const X = p.nodes[p.X];
  const ux = DIR_DX[n], uy = DIR_DY[n];
  if (relax >= 3) {
    // The last resort (maps too small for the rest): straight from the first fork to the middle.
    addBranch(g, p, f1, p.X, compassOf(X.x - f1x, X.y - f1y), [[f1x, f1y], [X.x, X.y]], k, true);
    p.castles[k].forks = [f1, f1, f1];
    return true;
  }
  for (let t = 0; t < 160; t++) {
    const l3 = relax ? rngRange(rng, 6, 14) : rngRange(rng, 10, 18);
    const f3x = X.x - ux * l3, f3y = X.y - uy * l3;
    const a1 = (c.facing + rngRange(rng, -2, 2)) & 7;
    const l1 = relax ? rngRange(rng, 8, 30) : rngRange(rng, 18, 40), lat = rngRange(rng, -Math.floor(l1 / 3), Math.floor(l1 / 3));
    const f2x = f1x + DIR_DX[a1] * l1 - DIR_DY[a1] * lat, f2y = f1y + DIR_DY[a1] * l1 + DIR_DX[a1] * lat;
    if (relax >= 2) {
      // Eased: one leg from the first fork to F3, then into the middle.
      const a = compassOf(f3x - f1x, f3y - f1y);
      if (turnBetween(a, c.facing) > 2 || turnBetween(n, a) > 2) continue;
      const leg = shapeBranch(rng, f1x, f1y, a, f3x, f3y, true);
      const leg3 = [[f3x, f3y], [X.x, X.y]];
      if (!leg || !branchFits(g, p, leg, k, 0) || !branchFits(g, p, leg3, k, 0)) continue;
      const f3 = addNode(p, f3x, f3y, 'fork', k);
      addBranch(g, p, f1, f3, a, leg, k, true);
      addBranch(g, p, f3, p.X, n, leg3, k, true);
      p.castles[k].forks = [f1, f3, f3];
      return true;
    }
    if (!inside(g, f2x, f2y, ROAD_EDGE + 6) || compassOf(f2x - f1x, f2y - f1y) !== a1) continue;
    if (Math.max(Math.abs(f3x - f2x), Math.abs(f3y - f2y)) < (relax ? 8 : 16)) continue;
    const a2 = compassOf(f3x - f2x, f3y - f2y);
    if (turnBetween(a2, a1) > 2 || turnBetween(n, a2) > 2) continue;
    // Room for a side branch at each fork.
    if (!sideSlot(c.facing, a1) || !sideSlot(a1, a2) || !sideSlot(a2, n)) continue;
    const leg1 = shapeBranch(rng, f1x, f1y, a1, f2x, f2y, true);
    const leg2 = leg1 && shapeBranch(rng, f2x, f2y, a2, f3x, f3y, true);
    if (!leg2) continue;
    const leg3 = [[f3x, f3y], [X.x, X.y]];
    if (!branchFits(g, p, leg1, k, relax ? 2 : 6) || !branchFits(g, p, leg2, k, relax ? 1 : 4) || !branchFits(g, p, leg3, k, 0)) continue;
    const f2 = addNode(p, f2x, f2y, 'fork', k), f3 = addNode(p, f3x, f3y, 'fork', k);
    addBranch(g, p, f1, f2, a1, leg1, k, true);
    addBranch(g, p, f2, f3, a2, leg2, k, true);
    addBranch(g, p, f3, p.X, n, leg3, k, true);
    p.castles[k].forks = [f1, f2, f3];
    return true;
  }
  return false;
}

/** Is there a direction 90 degrees or more from both the way in (arriving going `inDir`) and `outDir`? */
function sideSlot(inDir, outDir) {
  const back = (inDir + 4) & 7;
  for (let d = 0; d < 8; d++) if (turnBetween(d, back) >= 2 && turnBetween(d, outDir) >= 2) return true;
  return false;
}

/** The middle branch: from X along the halfway line (either way) to a dead end, for a middle place. */
function buildMiddleBranch(g, p, n) {
  const rng = g.rng, X = p.nodes[p.X];
  const first = rngInt(rng, 2);
  for (let s = 0; s < 2; s++) {
    const d = (n + ((s ^ first) ? 2 : 6)) & 7;
    for (let t = 0; t < 6; t++) {
      const l = rngRange(rng, 16, 24), lat = rngRange(rng, -3, 3);
      const qx = X.x + DIR_DX[d] * l - DIR_DY[d] * lat, qy = X.y + DIR_DY[d] * l + DIR_DX[d] * lat;
      const pts = shapeBranch(rng, X.x, X.y, d, qx, qy, false);
      if (!pts || !branchFits(g, p, pts, -1, 0)) continue;
      const e = addNode(p, qx, qy, 'end', -1);
      addBranch(g, p, p.X, e, d, pts, -1, false);
      p.middleEnd = e;
      return;
    }
  }
}

/**
 * Castle k's side branches: from F1 a branch to a fourth fork (F4) that splits into two or three dead
 * ends, perhaps a second dead end from F1, and a dead end from F2 and from F3. Branches prefer
 * directions away from the enemy (where its rich places may lie).
 */
function buildSides(g, p, k) {
  const c = p.castles[k];
  if (!c.forks) return;
  const [f1, f2, f3] = c.forks;
  const f4 = sideBranch(g, p, k, f1, 16, 26, 'fork');
  if (f4 >= 0) {
    const n = 2 + rngInt(g.rng, 2);
    for (let j = 0; j < n; j++) sideBranch(g, p, k, f4, 12, 26, 'end');
  }
  sideBranch(g, p, k, f2, 14, 30, 'end');
  sideBranch(g, p, k, f3, 12, 24, 'end');
  if (rngInt(g.rng, 2) === 0) sideBranch(g, p, k, f1, 14, 28, 'end');
}

/** One side branch from node j, ending in a new node of `kind`; returns it, or -1. */
function sideBranch(g, p, k, j, lmin, lmax, kind) {
  const rng = g.rng, node = p.nodes[j], c = p.castles[k], e = p.castles[1 - k];
  const awayX = c.gateX - e.gateX, awayY = c.gateY - e.gateY;
  const slots = [];
  for (let d = 0; d < 8; d++) {
    if (!slotFree(p, j, d)) continue;
    const away = (DIR_DX[d] * awayX + DIR_DY[d] * awayY) * 1000 / (Math.abs(awayX) + Math.abs(awayY) + 1);
    slots.push({ d, score: away + rngInt(rng, 700) });
  }
  slots.sort((a, b) => b.score - a.score || a.d - b.d);
  // A dead end is best where a rich place fits just beyond it: of the branches that fit, one
  // whose end has such a spot is taken first.
  let fallback = null;
  for (const { d } of slots) {
    for (let t = 0; t < 8; t++) {
      const l = rngRange(rng, lmin, lmax), lat = rngRange(rng, -Math.floor(l / 4), Math.floor(l / 4));
      const qx = node.x + DIR_DX[d] * l - DIR_DY[d] * lat, qy = node.y + DIR_DY[d] * l + DIR_DX[d] * lat;
      if (compassOf(qx - node.x, qy - node.y) !== d) continue;
      const pts = shapeBranch(rng, node.x, node.y, d, qx, qy, kind === 'fork');
      if (!pts || !branchFits(g, p, pts, k, ROAD_RAVINE_CLEAR)) continue;
      const option = { d, qx, qy, pts };
      if (kind !== 'end' || endHasSpot(g, p, k, qx, qy, d)) return commitSide(g, p, k, j, kind, option);
      if (!fallback) fallback = option;
    }
  }
  return fallback ? commitSide(g, p, k, j, kind, fallback) : -1;
}

function commitSide(g, p, k, j, kind, { d, qx, qy, pts }) {
  const q = addNode(p, qx, qy, kind, k);
  addBranch(g, p, j, q, d, pts, k, false);
  return q;
}

/** Would a rich place of castle k fit just beyond a dead end at (x, y) reached going d? */
function endHasSpot(g, p, k, x, y, d) {
  for (let s = RICH_RADIUS + 2; s <= RICH_RADIUS + 9; s++) {
    if (placeBand(g, p, k, x + DIR_DX[d] * s, y + DIR_DY[d] * s) >= 0) return true;
  }
  return false;
}

/** The chain's nodes from castle 0's home to castle 1's home. */
function chainNodes(p) {
  const out = [];
  const homes = [0, 1].map((k) => p.nodes.findIndex((n) => n.kind === 'home' && n.castle === k));
  let at = homes[0], prev = -1;
  out.push(at);
  while (at !== p.X && out.length < 20) {
    const br = p.branches.find((b) => b.chain && b.castle === 0 && b.a === at && b.b !== prev);
    if (!br) break;
    prev = at; at = br.b; out.push(at);
  }
  const back = [];
  at = homes[1]; prev = -1;
  while (at !== p.X && back.length < 20) {
    back.push(at);
    const br = p.branches.find((b) => b.chain && b.castle === 1 && b.a === at && b.b !== prev);
    if (!br) break;
    prev = at; at = br.b;
  }
  return out.concat(back.reverse());
}

// ---------------------------------------------------------------------------------------------
// Rich places (in the plan)
// ---------------------------------------------------------------------------------------------

/**
 * The distance band of a place centred d tiles from a home tile: 0 inside the first fair radius,
 * 1 between the two, 2 beyond the second; -1 when the place (RICH_RADIUS around its centre, with a
 * margin) would straddle one, so that what lies within each radius is the same for both castles.
 */
function bandOf(g, d) {
  const r1 = sc(g, FAIR_RADII[0]), r2 = sc(g, FAIR_RADII[1]), m = RICH_RADIUS + 2;
  if (d <= r1 - m) return 0;
  if (d >= r1 + m && d <= r2 - m) return 1;
  if (d >= r2 + m) return 2;
  return -1;
}

/**
 * Can a rich place of castle k (-1: the middle) be centred on tile (x, y)? Returns its band (for
 * the middle: the band of its distance from both home tiles, which is the same), or -1.
 */
function placeBand(g, p, k, x, y) {
  const r = RICH_RADIUS, W = g.W;
  if (!inside(g, x, y, r + 5)) return -1;
  for (const c of p.castles) if (dist(x, y, c.x, c.y) < HOME_FLAT_RADIUS + r + 4) return -1;
  for (const q of p.places) if (dist(x, y, q.x, q.y) < 2 * r + 5) return -1;
  for (let dy = -r - 1; dy <= r + 1; dy++) {
    for (let dx = -r - 1; dx <= r + 1; dx++) {
      if (dx * dx + dy * dy <= (r + 1) * (r + 1) && p.road[(y + dy) * W + x + dx]) return -1;
    }
  }
  const a = p.castles[0], b = p.castles[1];
  const da = dist(x, y, a.gateX, a.gateY), db = dist(x, y, b.gateX, b.gateY);
  if (k < 0) {
    const ba = bandOf(g, da);
    return ba >= 0 && ba === bandOf(g, db) && Math.abs(da - db) <= 2 ? ba : -1;
  }
  const own = k === 0 ? da : db, enemy = k === 0 ? db : da;
  const s = sideOf(p.L, x, y);
  if ((k === 0 ? -s : s) < 2 * (r + ROAD_RAVINE_CLEAR)) return -1;
  if (own < sc(g, RICH_MIN) || own > sc(g, RICH_MAX)) return -1;
  if (enemy < sc(g, FAIR_RADII[1]) + r + 3) return -1;
  return bandOf(g, own);
}

/** A spot just beyond one of castle k's unused dead ends in band b: { x, y, node } or null. */
function deadEndSpot(g, p, k, b, used) {
  for (let j = 0; j < p.nodes.length; j++) {
    const n = p.nodes[j];
    if (n.kind !== 'end' || n.castle !== k || used.has(j)) continue;
    const d = (n.used[0] + 4) & 7;    // the way the branch arrived
    for (let s = RICH_RADIUS + 2; s <= RICH_RADIUS + 9; s++) {
      const x = n.x + DIR_DX[d] * s, y = n.y + DIR_DY[d] * s;
      if (placeBand(g, p, k, x, y) === b) return { x, y, node: j };
    }
  }
  return null;
}

/** A spot off the roads for castle k in band b: { x, y, node: -1 } or null. */
function offRoadSpot(g, p, k, b) {
  const c = p.castles[k], R = sc(g, RICH_MAX), rng = g.rng;
  for (let t = 0; t < 300; t++) {
    const x = c.gateX + rngRange(rng, -R, R), y = c.gateY + rngRange(rng, -R, R);
    if (placeBand(g, p, k, x, y) === b) return { x, y, node: -1 };
  }
  return null;
}

/**
 * The rich places: first the middle ones (on the halfway line: one at the end of the middle branch,
 * one beside the middle fork), then each castle's: the same kinds for both, each kind in the same
 * band for both, at dead ends where both castles have one in that band (at most four of each
 * castle's), the rest off the roads. Each place gets its numbers (trees, crops, boulders) here, the
 * same for both copies.
 */
function planPlaces(g, p) {
  const rng = g.rng, L = p.L;
  const add = (kind, k, spot, band, spec) => {
    p.places.push({ kind, castle: k, x: spot.x, y: spot.y, node: spot.node, band, spec });
  };
  // Middle places.
  const middleKinds = [KIND_QUARRY, KIND_ORE, KIND_SULFUR, KIND_WOOD];
  for (let j = middleKinds.length - 1; j > 0; j--) {
    const s = rngInt(rng, j + 1);
    [middleKinds[j], middleKinds[s]] = [middleKinds[s], middleKinds[j]];
  }
  const middleSpots = [];
  if (p.middleEnd !== undefined) {
    const e = p.nodes[p.middleEnd], d = (e.used[0] + 4) & 7;
    for (let s = RICH_RADIUS + 2; s <= RICH_RADIUS + 8; s++) {
      const [x, y] = ontoLine(L, e.x + DIR_DX[d] * s, e.y + DIR_DY[d] * s);
      middleSpots.push({ x, y, node: p.middleEnd });
    }
  }
  const X = p.nodes[p.X];
  for (let s = 0; s < 40; s++) {
    const t = (s & 1 ? 1 : -1) * (12 + (s >> 1));
    const [x, y] = ontoLine(L, X.x + Math.trunc((t * -L.dy * 16) / L.len16), X.y + Math.trunc((t * L.dx * 16) / L.len16));
    middleSpots.push({ x, y, node: -1 });
  }
  let middle = 0;
  for (const spot of middleSpots) {
    if (middle >= RICH_MIDDLE) break;
    const band = placeBand(g, p, -1, spot.x, spot.y);
    if (band < 0) continue;
    const kind = middleKinds[middle++];
    add(kind, -1, spot, band, placeSpec(rng, kind, 100 + middle));
  }
  if (middle < RICH_MIDDLE) p.short++;

  // Each castle's places.
  const count = Math.max(RICH_PER_CASTLE, Math.floor((RICH_PER_CASTLE * g.N) / 65536));
  const kinds = [];
  for (let j = 0; j < count; j++) kinds.push(j % 5);
  for (let j = kinds.length - 1; j > 0; j--) {
    const s = rngInt(rng, j + 1);
    [kinds[j], kinds[s]] = [kinds[s], kinds[j]];
  }
  const used = [new Set(), new Set()];
  let atEnds = 0;
  for (let j = 0; j < kinds.length; j++) {
    const kind = kinds[j], spec = placeSpec(rng, kind, j);
    let done = false;
    if (atEnds < 4 * Math.max(1, Math.floor(count / RICH_PER_CASTLE))) {
      for (const b of KIND_BANDS[kind]) {
        const sa = deadEndSpot(g, p, 0, b, used[0]);
        if (!sa) continue;
        p.places.push({ kind, castle: 0, x: sa.x, y: sa.y, node: sa.node, band: b, spec });
        const sb = deadEndSpot(g, p, 1, b, used[1]);
        p.places.pop();
        if (!sb) continue;
        add(kind, 0, sa, b, spec); add(kind, 1, sb, b, spec);
        used[0].add(sa.node); used[1].add(sb.node);
        atEnds++; done = true;
        break;
      }
    }
    if (!done) {
      for (const b of KIND_BANDS[kind]) {
        const sa = offRoadSpot(g, p, 0, b);
        if (!sa) continue;
        p.places.push({ kind, castle: 0, x: sa.x, y: sa.y, node: -1, band: b, spec });
        const sb = offRoadSpot(g, p, 1, b);
        p.places.pop();
        if (!sb) continue;
        add(kind, 0, sa, b, spec); add(kind, 1, sb, b, spec);
        done = true;
        break;
      }
    }
    if (!done) p.short++;
  }
  // Most of a castle's places lie at dead ends (three of five on the 256 map).
  if (atEnds < 3) p.short++;
}

/** The numbers of a rich place of `kind`, drawn once and used for both castles' copies. */
function placeSpec(rng, kind, id) {
  switch (kind) {
    case KIND_WOOD: return { id, trees: rngRange(rng, RICH_WOOD_TREES[0], RICH_WOOD_TREES[1]) };
    case KIND_FIELD: return { id, crops: rngRange(rng, RICH_FIELD_CROPS[0], RICH_FIELD_CROPS[1]), bushes: RICH_FIELD_BUSHES };
    case KIND_QUARRY: return { id, boulders: rngRange(rng, RICH_QUARRY_BOULDERS[0], RICH_QUARRY_BOULDERS[1]) };
    default: return { id };
  }
}

/** Makes the chosen plan the world's: castles, road flags, the road graph, the masks. */
function commitPlan(g, p) {
  const { world, W } = g;
  world.castles = p.castles.map((c) => ({
    x: c.x, y: c.y, gateX: c.gateX, gateY: c.gateY, owner: c.owner, turn: c.turn, facing: c.facing,
  }));
  // Milestone 4: the slots of each castle's keep and door in world.pieces (filled by
  // buildCastles; -1 while there is none), the tick its keep broke (-1: standing), and the stone
  // its keep has been given (which raises the worker cap: pieces.js, workerCapOf).
  for (const c of world.castles) {
    c.keep = -1; c.door = -1; c.fallen = -1; c.keepStone = 0;
    // Milestone 5a (conquest.js): the hold counter, taken and beaten.
    c.hold = 0; c.taken = -1; c.takenBy = -1; c.beaten = -1; c.beatenHow = 0;
  }
  // Each castle's home tile is its owner's store (where workers take and drop loads).
  for (const c of world.castles) addStore(world, c.owner, c.gateX, c.gateY);
  g.L = p.L;
  g.castles = world.castles;
  // Roads.
  for (const br of p.branches) {
    for (let k = 1; k < br.points.length; k++) {
      const [x0, y0] = br.points[k - 1], [x1, y1] = br.points[k];
      laySegment(g, x0, y0, x1, y1);
    }
  }
  // The road graph, as the world keeps it (see the contract): nodes by tile, branches with their
  // compass direction from a to b, length in tiles and corner points.
  world.roads = {
    nodes: p.nodes.map((n) => ({ x: n.kind === 'home' ? world.castles[n.castle].gateX : n.x,
      y: n.kind === 'home' ? world.castles[n.castle].gateY : n.y, kind: n.kind, castle: n.castle })),
    branches: p.branches.map((b) => ({ a: b.a, b: b.b, dir: b.dir, length: b.length, castle: b.castle,
      chain: b.chain, points: b.points.map((q) => q.slice()) })),
    chain: p.chain.slice(),
    middle: p.X,
  };
  g.castleDistance = p.straight; g.roadLength = p.roadLength;
  g.places = p.places;
  // Home zones: flat ground, filled from each castle's own turned coordinates.
  const R = HOME_FLAT_RADIUS + 2;
  for (let k = 0; k < 2; k++) markDisc(g, g.homeZone, world.castles[k].x, world.castles[k].y, R, k + 1);
  // Ponds and short cliffs keep off roads (2 tiles), homes, places and the middle.
  for (let t = 0; t < g.N; t++) if (p.road[t]) markDisc(g, g.reserved, t % W, (t - (t % W)) / W, 2);
  for (const c of world.castles) markDisc(g, g.reserved, c.x, c.y, HOME_FLAT_RADIUS + CASTLE_SLOPE_REACH);
  for (const q of p.places) markDisc(g, g.reserved, q.x, q.y, RICH_RADIUS + 4);
  // The ravine leaves a neck of land around every road, and spares homes and places.
  for (let t = 0; t < g.N; t++) if (p.road[t]) markDisc(g, g.noRavine, t % W, (t - (t % W)) / W, RAVINE_NECK_HALF + 2);
  for (const c of world.castles) markDisc(g, g.noRavine, c.x, c.y, HOME_FLAT_RADIUS + CASTLE_SLOPE_REACH);
  for (const q of p.places) markDisc(g, g.noRavine, q.x, q.y, RICH_RADIUS + 4);
  const X = p.nodes[p.X];
  markDisc(g, g.noRavine, X.x, X.y, 7);
}

// ---------------------------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------------------------

/** Marks road tiles along one segment between corner points (a band two tiles wide). */
function laySegment(g, x0, y0, x1, y1) {
  const { W, H } = g;
  const flags = g.world.flags;
  const minX = Math.max(EDGE_MARGIN, Math.min(x0, x1) - 2), maxX = Math.min(W - 1 - EDGE_MARGIN, Math.max(x0, x1) + 2);
  const minY = Math.max(EDGE_MARGIN, Math.min(y0, y1) - 2), maxY = Math.min(H - 1 - EDGE_MARGIN, Math.max(y0, y1) + 2);
  for (let ty = minY; ty <= maxY; ty++) {
    for (let tx = minX; tx <= maxX; tx++) {
      if (roadHits(x0, y0, x1, y1, tx, ty)) flags[ty * W + tx] |= FLAG_PATH;
    }
  }
}

/** Is tile (tx, ty) road for the segment from corner point (x0, y0) to (x1, y1)? */
function roadHits(x0, y0, x1, y1, tx, ty) {
  // Works in half tiles so tile centres are whole numbers. Half width 1.1 tiles = 2.2 half
  // tiles; compare squares times 100 to stay whole.
  const ax = 2 * x0, ay = 2 * y0, dx = 2 * (x1 - x0), dy = 2 * (y1 - y0);
  const len2 = dx * dx + dy * dy;
  const hw2x100 = 4 * ROAD_HALF_WIDTH_X10 * ROAD_HALF_WIDTH_X10;
  const px = 2 * tx + 1 - ax, py = 2 * ty + 1 - ay;
  const dot = px * dx + py * dy;
  if (dot <= 0 || len2 === 0) return (px * px + py * py) * 100 < hw2x100;
  if (dot >= len2) {
    const qx = px - dx, qy = py - dy;
    return (qx * qx + qy * qy) * 100 < hw2x100;
  }
  const cross = px * dy - py * dx;
  return cross * cross * 100 < hw2x100 * len2;
}

// ---------------------------------------------------------------------------------------------
// Surface heights
// ---------------------------------------------------------------------------------------------

function shapeSurface(g) {
  const { W, H, S } = g;
  const seeds = [partSeed(g, 1), partSeed(g, 2), partSeed(g, 11), partSeed(g, 12)];
  const largeWeight = 8 - HILL_SMALL_WEIGHT;

  // Gentle hills: two octaves of noise, two of each averaged so the heights spread as before. On a
  // small map the noise has few grid points, so its average wanders from seed to seed; it is
  // measured and taken away, so every map's land sits around SURFACE_BASE.
  const v = new Int32Array(g.N);
  let total = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const a = valueNoise2(seeds[0], x, y, HILL_SCALE_LARGE) * largeWeight
        + valueNoise2(seeds[1], x, y, HILL_SCALE_SMALL) * HILL_SMALL_WEIGHT;
      const b = valueNoise2(seeds[2], x, y, HILL_SCALE_LARGE) * largeWeight
        + valueNoise2(seeds[3], x, y, HILL_SCALE_SMALL) * HILL_SMALL_WEIGHT;
      v[y * W + x] = (a + b) >> 4; // 0..1023
      total += v[y * W + x];
    }
  }
  const mean = Math.floor(total / g.N);
  for (let i = 0; i < g.N; i++) {
    const h = SURFACE_BASE + (((v[i] - mean) * HILL_AMPLITUDE) >> 8);
    S[i] = Math.min(SURFACE_MAX, Math.max(SURFACE_MIN, h));
  }

  // Ore and sulfur places stand on a mound (its core is the ore), so a worker beside it reaches the
  // ore without digging: RICH_MOUND levels at the middle, one less per tile out.
  for (const q of g.places) {
    if (q.kind !== KIND_ORE && q.kind !== KIND_SULFUR) continue;
    for (let dy = -RICH_MOUND; dy <= RICH_MOUND; dy++) {
      for (let dx = -RICH_MOUND; dx <= RICH_MOUND; dx++) {
        const add = RICH_MOUND - isqrt(dx * dx + dy * dy);
        if (add > 0) S[(q.y + dy) * W + q.x + dx] += add;
      }
    }
  }

  // Each castle's home: flat ground HOME_FLAT_RADIUS around its centre, a little above the land it
  // replaces, and the land around pulled toward it at a walkable slope (both up and down).
  const castles = g.castles;
  const R = HOME_FLAT_RADIUS, R2 = R * R;
  for (let k = 0; k < castles.length; k++) {
    const c = castles[k];
    let sum = 0, count = 0;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R2 || !inside(g, c.x + dx, c.y + dy, 0)) continue;
        sum += S[(c.y + dy) * W + c.x + dx];
        count++;
      }
    }
    g.levels[k] = Math.min(SURFACE_MAX, Math.max(SURFACE_MIN + 1, Math.floor((sum + (count >> 1)) / count) + CASTLE_RISE - 1));
  }
  const reach = R + CASTLE_SLOPE_REACH;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let lo = -BIG, hi = BIG, flat = -1;
      for (let k = 0; k < castles.length; k++) {
        const dx = x - castles[k].x, dy = y - castles[k].y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= R2) { flat = g.levels[k]; continue; }
        const d = isqrt(d2);
        if (d > reach) continue;
        const e = Math.floor(((d - R) * CASTLE_SLOPE_NUM) / CASTLE_SLOPE_DEN);
        lo = Math.max(lo, g.levels[k] - e);
        hi = Math.min(hi, g.levels[k] + e);
      }
      const i = y * W + x;
      if (flat >= 0) S[i] = flat;
      else if (lo > -BIG) S[i] = Math.min(Math.max(S[i], lo), Math.max(hi, lo));
    }
  }

  // Smooth the ground under the road a little (each road tile takes its neighbourhood's mean),
  // except on the flat homes.
  const flags = g.world.flags;
  const smooth = S.slice();
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!(flags[i] & FLAG_PATH) || g.homeZone[i]) continue;
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += S[i + dy * W + dx];
      smooth[i] = Math.floor((s + 4) / 9);
    }
  }
  S.set(smooth);

  // Finally no tile may stand more than one level above any of its eight neighbours: the
  // whole surface (and so every road) becomes walkable. Cliffs are added after this, on purpose.
  limitSlopes(S, W, H);
}

/**
 * Lowers tiles until no tile is more than one level above any of its eight neighbours. The
 * result is the largest such surface under the original (each tile ends at the minimum over
 * all tiles of their height plus the distance in king moves), so it does not depend on the
 * order of the sweeps.
 */
function limitSlopes(S, W, H) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let m = S[i];
        if (x > 0) m = Math.min(m, S[i - 1] + 1);
        if (y > 0) {
          m = Math.min(m, S[i - W] + 1);
          if (x > 0) m = Math.min(m, S[i - W - 1] + 1);
          if (x < W - 1) m = Math.min(m, S[i - W + 1] + 1);
        }
        if (m < S[i]) { S[i] = m; changed = true; }
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        let m = S[i];
        if (x < W - 1) m = Math.min(m, S[i + 1] + 1);
        if (y < H - 1) {
          m = Math.min(m, S[i + W] + 1);
          if (x < W - 1) m = Math.min(m, S[i + W + 1] + 1);
          if (x > 0) m = Math.min(m, S[i + W - 1] + 1);
        }
        if (m < S[i]) { S[i] = m; changed = true; }
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Ravine
// ---------------------------------------------------------------------------------------------

/**
 * Marks the ravine: along the halfway line between the home tiles, with wander, its width varying
 * along it. It is not cut near roads (the road from door to door crosses at the middle fork on a
 * neck of land), near homes or rich places, nor within RAVINE_END_MARGIN of the edges. Its floor is
 * one level for the whole ravine; parts of it hold shallow pools.
 */
function markRavine(g) {
  const { W, H, S } = g;
  const L = g.L;
  const wanderSeed = partSeed(g, 3), widthSeed = partSeed(g, 4), poolSeed = partSeed(g, 5);
  const widthSpan = RAVINE_WIDTH_MAX - RAVINE_WIDTH_MIN + 1;
  const m = Math.max(RAVINE_END_MARGIN, EDGE_MARGIN);
  const OFF = 8192;   // keeps positions along the line positive for the noise
  let lowest = BIG;
  for (let y = m; y < H - m; y++) {
    for (let x = m; x < W - m; x++) {
      const s = sideOf(L, x, y);
      if (s > 40 || s < -40) continue;
      const i = y * W + x;
      if (g.noRavine[i]) continue;
      const t = (alongOf(L, x, y) >> 1) + OFF;
      const wander = Math.trunc(((valueNoise1(wanderSeed, t, RAVINE_WANDER_SCALE) - 512) * RAVINE_WANDER) / 512);
      const width = RAVINE_WIDTH_MIN + Math.floor((valueNoise1(widthSeed, t, 11) * widthSpan) / 1024);
      if (Math.abs(s - wander) >= width) continue;
      const pool = valueNoise1(poolSeed, t, 9) > 640;
      g.ravine[i] = pool ? RAVINE_POOL : RAVINE_DRY;
      if (S[i] < lowest) lowest = S[i];
    }
  }
  g.ravineFloor = lowest === BIG ? 4 : Math.max(4, lowest - RAVINE_DEPTH);
  // Keep ponds and short cliffs three tiles away from the ravine's edge.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) if (g.ravine[y * W + x]) markDisc(g, g.reserved, x, y, 3);
  }
}

/** Cuts the marked ravine out of the filled columns: air above the floor, water in pools. */
function carveRavine(g) {
  const cells = g.world.cells;
  const floor = g.ravineFloor;
  for (let i = 0; i < g.N; i++) {
    const r = g.ravine[i];
    if (!r) continue;
    const base = i * LEVELS;
    cells.fill(AIR, base + floor + 1, base + LEVELS);
    if (r === RAVINE_POOL) cells.fill(WATER, base + floor - RAVINE_POOL_DEPTH + 1, base + floor + 1);
  }
}

// ---------------------------------------------------------------------------------------------
// Short cliffs and ponds
// ---------------------------------------------------------------------------------------------

/** Small raised tables: a cliff on the front half, a walkable ramp at the back. */
function addMesas(g) {
  const { W, H, S, rng } = g;
  const count = 2 * scaled(g, MESAS_PER_SIDE);
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  for (let k = 0; k < count; k++) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const r = rngRange(rng, MESA_RADIUS_MIN, MESA_RADIUS_MAX);
      const raise = rngRange(rng, MESA_RAISE_MIN, MESA_RAISE_MAX);
      const [ux, uy] = dirs[rngInt(rng, 4)];
      const reach = r + raise, foot = reach + 2;
      const m = EDGE_MARGIN + foot;
      const x = rngRange(rng, m, W - 1 - m), y = rngRange(rng, m, H - 1 - m);
      if (!discClear(g, g.reserved, x, y, foot)) continue;
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const d2 = dx * dx + dy * dy;
          let add = 0;
          if (d2 <= r * r) add = raise;
          else if (dx * ux + dy * uy > 0) add = raise - (isqrt(d2) - r);
          if (add > 0) S[(y + dy) * W + x + dx] += add;
        }
      }
      markDisc(g, g.reserved, x, y, foot);
      g.placed.mesas++;
      break;
    }
  }
}

/** Ponds: a bowl 2 to 3 levels deep, filled with water up to the lowest point of its rim. */
function addPonds(g) {
  const { W, H, S, rng } = g;
  const pondSeed = partSeed(g, 7);
  const count = 2 * scaled(g, rngRange(rng, PONDS_PER_SIDE_MIN, PONDS_PER_SIDE_MAX));
  for (let k = 0; k < count; k++) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const r = rngRange(rng, POND_RADIUS_MIN, POND_RADIUS_MAX);
      const foot = r + 3, m = EDGE_MARGIN + foot;
      const x = rngRange(rng, m, W - 1 - m), y = rngRange(rng, m, H - 1 - m);
      if (!discClear(g, g.reserved, x, y, foot)) continue;
      // The rim is the lowest ground on and just outside the bowl's edge, so the banks hold
      // the water in (water does not flow yet, but it must not stand in the air either).
      let rim = BIG;
      const r1 = (r + 1) * (r + 1);
      for (let dy = -r - 1; dy <= r + 1; dy++) {
        for (let dx = -r - 1; dx <= r + 1; dx++) {
          if (dx * dx + dy * dy <= r1) rim = Math.min(rim, S[(y + dy) * W + x + dx]);
        }
      }
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const d2 = dx * dx + dy * dy;
          const ragged = (hash3(pondSeed, k, dx, dy) % (2 * r + 1)) - r;
          if (d2 > r * r + ragged) continue;
          const depth = d2 * 100 <= r * r * 36 ? 3 : 2;
          const i = (y + dy) * W + x + dx;
          S[i] = rim - depth;
          g.water[i] = rim;
        }
      }
      markDisc(g, g.reserved, x, y, foot);
      g.placed.ponds++;
      break;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Columns: layers, pockets, caverns
// ---------------------------------------------------------------------------------------------

/**
 * Bedrock at 0, rock up to the dirt, 4 to 6 levels of dirt, one of topsoil, pond water. The dirt's
 * thickness comes from noise; on a home it is read at the castle's own turned coordinates, so both
 * homes have the same columns.
 */
function fillColumns(g) {
  const { W, H, S } = g;
  const cells = g.world.cells;
  const dirtSeed = partSeed(g, 6);
  const dirtSpan = DIRT_MAX - DIRT_MIN + 1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const s = Math.min(LEVELS - 2, Math.max(1, S[i]));
      S[i] = s;
      const home = g.homeZone[i];
      let nx = x + 512, ny = y + 512;
      if (home) { const [lx, ly] = layoutOf(g.castles[home - 1], x, y); nx = lx + 64; ny = ly + 64; }
      const dirt = DIRT_MIN + Math.floor((valueNoise2(dirtSeed, nx, ny, DIRT_SCALE) * dirtSpan) / 1024);
      const base = i * LEVELS;
      const soilBottom = Math.max(1, s - TOPSOIL_DEPTH + 1);
      const dirtBottom = Math.max(1, soilBottom - dirt);
      cells[base] = BEDROCK;
      cells.fill(ROCK, base + 1, base + dirtBottom);
      cells.fill(DIRT, base + dirtBottom, base + soilBottom);
      cells.fill(TOPSOIL, base + soilBottom, base + s + 1);
      if (g.water[i] > s) cells.fill(WATER, base + s + 1, base + g.water[i] + 1);
    }
  }
}

/** Is a pocket of radius r at (x, y) clear of both homes (no pockets under the home supplies)? */
function pocketAllowed(g, x, y, r) {
  if (!inside(g, x, y, EDGE_MARGIN + r)) return false;
  for (const c of g.castles) {
    if (dist(x, y, c.x, c.y) < HOME_FLAT_RADIUS + r + 3 || dist(x, y, c.gateX, c.gateY) < HOME_POCKET_CLEAR + r) return false;
  }
  return true;
}

// No pocket comes within this many tiles of a home tile ("no sulfur at home"; the home's own ore is
// HOME_LAYOUT's).
const HOME_POCKET_CLEAR = 27;

/**
 * Pockets of stone, iron ore and sulfur, as ragged ellipsoids, in pairs: each at its spot and at
 * the spot's reflection across the halfway line (the same shape), so the ground holds the same
 * near each home tile. A share of each kind lies in a ring just outside castle 0's home (and so,
 * reflected, outside castle 1's). None lies under a home.
 */
function paintPockets(g) {
  const { W, H, S, rng } = g;
  const c = g.castles[0];
  const ringMin = HOME_FLAT_RADIUS + 6, ringMax = HOME_FLAT_RADIUS + POCKET_CASTLE_RANGE;
  let id = 0;
  for (const kind of POCKET_KINDS) {
    const count = scaled(g, kind.perSide);
    for (let k = 0; k < count; k++) {
      id++;
      const r = rngRange(rng, kind.radiusMin, kind.radiusMax);
      const rz = rngRange(rng, kind.heightMin, kind.heightMax);
      const near = rngInt(rng, 100) < kind.nearCastlePct;
      const depth = rngRange(rng, kind.depthMin, kind.depthMax);
      for (let attempt = 0; attempt < 12; attempt++) {
        let x, y;
        if (near) {
          const ox = rngRange(rng, -ringMax, ringMax), oy = rngRange(rng, -ringMax, ringMax);
          const d2 = ox * ox + oy * oy;
          if (d2 > ringMax * ringMax || d2 < ringMin * ringMin) continue;
          x = c.x + ox; y = c.y + oy;
        } else {
          x = rngRange(rng, EDGE_MARGIN + r, W - 1 - EDGE_MARGIN - r);
          y = rngRange(rng, EDGE_MARGIN + r, H - 1 - EDGE_MARGIN - r);
        }
        const [tx, ty] = reflectTile(g.L, x, y);
        if (!pocketAllowed(g, x, y, r) || !pocketAllowed(g, tx, ty, r)) continue;
        paintBlob(g, x, y, kind.fromSurface ? S[y * W + x] - depth : depth, r, rz, kind.material, id);
        if (tx !== x || ty !== y) paintBlob(g, tx, ty, kind.fromSurface ? S[ty * W + tx] - depth : depth, r, rz, kind.material, id);
        break;
      }
    }
  }

  // A few pockets centred in the ravine walls, so the cut shows them (each with its reflection).
  const floor = g.ravineFloor;
  const wallCount = scaled(g, RAVINE_WALL_POCKETS);
  for (let k = 0; k < wallCount; k++) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const x = rngRange(rng, EDGE_MARGIN + 3, W - EDGE_MARGIN - 4);
      const y = rngRange(rng, EDGE_MARGIN + 3, H - EDGE_MARGIN - 4);
      const i = y * W + x;
      if (g.ravine[i] || !(g.ravine[i - 1] || g.ravine[i + 1] || g.ravine[i - W] || g.ravine[i + W])) continue;
      const s = S[i];
      if (s - 3 < floor + 2) continue;
      const cz = rngRange(rng, floor + 2, s - 3);
      id++;
      // Stone, iron ore and sulfur in turn, so each shows in the walls.
      const r = rngRange(rng, 2, 3);
      paintBlob(g, x, y, cz, r, 2, WALL_POCKET_MATERIALS[k % 3], id);
      const [tx, ty] = reflectTile(g.L, x, y);
      if (inside(g, tx, ty, EDGE_MARGIN + 3)) paintBlob(g, tx, ty, cz, r, 2, WALL_POCKET_MATERIALS[k % 3], id);
      break;
    }
  }
}

/**
 * One ragged ellipsoid of `material` centred at (cx, cy, cz); its shape comes from `id`. With
 * `list`, the cells painted are pushed onto it and any ground but bedrock is taken (the body of a
 * rich place); without, only plain ground (HOST) is. Returns the cells painted.
 */
function paintBlob(g, cx, cy, cz, r, rz, material, id, list = null) {
  const { W } = g;
  const cells = g.world.cells;
  const blobSeed = partSeed(g, 1000 + id);
  const rr = r * r, zz = rz * rz, whole = rr * zz;
  const span = 2 * POCKET_RAGGEDNESS + 1;
  let n = 0;
  for (let dz = -rz; dz <= rz; dz++) {
    const z = cz + dz;
    if (z < 1 || z >= LEVELS) continue;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const v = (dx * dx + dy * dy) * zz + dz * dz * rr;
        const ragged = (hash3(blobSeed, dx, dy, dz) % span) - POCKET_RAGGEDNESS;
        if (v * 16 > whole * (16 + ragged)) continue;
        const x = cx + dx, y = cy + dy;
        if (!inside(g, x, y, EDGE_MARGIN)) continue;
        const i = (y * W + x) * LEVELS + z;
        if (list ? ANY_GROUND[cells[i]] : HOST[cells[i]]) {
          cells[i] = material; n++;
          if (list) list.push(i);
        }
      }
    }
  }
  return n;
}

/**
 * The ore and sulfur of the rich places: a body in each mound, the same shape for both castles'
 * copies. The ground under two mounds is never quite the same, so the copy that came out with more
 * cells gives the extra back (its last cells become rock again): both hold exactly the same.
 */
function paintPlaceBodies(g) {
  const cells = g.world.cells;
  const groups = new Map();
  for (const q of g.places) {
    if (q.kind !== KIND_ORE && q.kind !== KIND_SULFUR) continue;
    const top = g.S[q.y * g.W + q.x];
    q.list = [];
    paintBlob(g, q.x, q.y, top - 1, RICH_BODY_RADIUS, 2, q.kind === KIND_ORE ? IRON_ORE : SULFUR, 5000 + q.spec.id, q.list);
    const key = `${q.castle < 0 ? 'm' : 'c'}${q.spec.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(q);
  }
  for (const list of groups.values()) {
    const n = Math.min(...list.map((q) => q.list.length));
    for (const q of list) {
      for (let j = q.list.length - 1; j >= n; j--) cells[q.list[j]] = ROCK;
      q.cells = n;
    }
  }
}

/** Each home's patch of iron ore (HOME_LAYOUT.ore), the same cells for both castles. */
function paintHomeOre(g) {
  const cells = g.world.cells;
  for (let k = 0; k < g.castles.length; k++) {
    const c = g.castles[k];
    for (const [lx, ly] of HOME_LAYOUT.ore.cells) {
      const [x, y] = layoutTile(c, lx, ly);
      if (!inside(g, x, y, EDGE_MARGIN)) continue;
      for (const d of HOME_LAYOUT.ore.depths) cells[(y * g.W + x) * LEVELS + g.levels[k] - d] = IRON_ORE;
    }
  }
}

/** Caverns: flat-floored air pockets with a solid roof; the first two hold a pool. */
function carveCaverns(g) {
  const { W, H, S, rng } = g;
  const cells = g.world.cells;
  const count = 2 * scaled(g, CAVERNS_PER_SIDE);
  for (let k = 0; k < count; k++) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const r = rngRange(rng, CAVERN_RADIUS_MIN, CAVERN_RADIUS_MAX);
      const rz = rngRange(rng, CAVERN_HEIGHT_MIN, CAVERN_HEIGHT_MAX);
      const foot = r + 2, m = EDGE_MARGIN + foot;
      const x = rngRange(rng, m, W - 1 - m), y = rngRange(rng, m, H - 1 - m);
      let ok = true;
      for (const c of g.castles) if (dist(x, y, c.x, c.y) < HOME_FLAT_RADIUS + foot + 6) ok = false;
      for (const q of g.places) if (dist(x, y, q.x, q.y) < RICH_RADIUS + foot + 2) ok = false;
      if (!ok) continue;
      if (!discClear(g, g.ravine, x, y, foot + 1) || !discClear(g, g.water, x, y, foot)
        || !discClear(g, g.deep, x, y, foot)) continue;
      let lowest = BIG;
      for (let dy = -foot; dy <= foot; dy++) {
        for (let dx = -foot; dx <= foot; dx++) lowest = Math.min(lowest, S[(y + dy) * W + x + dx]);
      }
      const cz = lowest - CAVERN_ROOF - rz;
      const floorZ = cz - 1;       // cut flat a level below the middle: a wide, level floor
      if (floorZ < 2) continue;
      const rr = r * r, zz = rz * rz, whole = rr * zz;
      const withWater = k < 2;
      for (let dz = floorZ - cz; dz <= rz; dz++) {
        const z = cz + dz;
        const fill = withWater && z === floorZ ? WATER : AIR;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const v = (dx * dx + dy * dy) * zz + dz * dz * rr;
            if (v > whole) continue;
            cells[((y + dy) * W + x + dx) * LEVELS + z] = fill;
          }
        }
      }
      markDisc(g, g.deep, x, y, foot);
      g.placed.caverns++;
      break;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------------------------

/** Firm, dry, open ground for a generated object: not road, water, ravine, a home, or taken. */
function canStand(g, x, y) {
  const { W, world } = g;
  if (!inside(g, x, y, EDGE_MARGIN)) return false;
  const i = y * W + x;
  if ((world.flags[i] & FLAG_PATH) || g.homeZone[i] || g.ravine[i] || world.objectAtTile[i] !== -1) return false;
  return world.cells[i * LEVELS + world.top[i] + 1] === AIR && clearWalkHome(g, x, y);
}

/**
 * Each home's supplies from HOME_LAYOUT: crops, bushes, trees (of the layout's kinds, so both woods
 * hold the same), boulders. Recorded in world.supplies with the castle and the amount.
 */
function placeHomeObjects(g) {
  const { world, W } = g;
  world.supplies = [];
  const put = (c, type, lx, ly) => {
    const [x, y] = layoutTile(c, lx, ly);
    if (!inside(g, x, y, EDGE_MARGIN) || world.pieces.head[y * W + x] !== -1) return 0;
    if (world.cells[(y * W + x) * LEVELS + world.top[y * W + x] + 1] !== AIR) return 0;
    return addObject(world, type, x, y, undefined, hash2(partSeed(g, 8), lx, ly) & 3) >= 0 ? OBJECT_TYPES[type].amount : 0;
  };
  const L = HOME_LAYOUT;
  for (let k = 0; k < g.castles.length; k++) {
    const c = g.castles[k];
    let food = 0, wood = 0, stone = 0;
    for (const [x, y] of L.crops) food += put(c, OBJ_CROP, x, y);
    for (const [x, y] of L.bushes) food += put(c, OBJ_BUSH, x, y);
    for (const [x, y, type] of L.trees) wood += put(c, type, x, y);
    for (const [x, y] of L.boulders) stone += put(c, OBJ_BOULDER, x, y);
    const centre = (list) => {
      let sx = 0, sy = 0;
      for (const [x, y] of list) { sx += x; sy += y; }
      return layoutTile(c, Math.round(sx / list.length), Math.round(sy / list.length));
    };
    const rec = (res, list, amount, route) => {
      const [x, y] = centre(list);
      world.supplies.push({ kind: 'home', castle: k, res, x, y, amount, node: -1,
        route: route.map(([d, n]) => [turnDir(d, c.turn), n]) });
    };
    rec(RES_FOOD, L.crops, food, L.jobs.food);
    rec(RES_WOOD, L.trees, wood, L.jobs.wood);
    rec(RES_STONE, L.boulders, stone, L.jobs.stone);
    let ore = 0;
    for (const [lx, ly] of L.ore.cells) {
      const [x, y] = layoutTile(c, lx, ly);
      if (!inside(g, x, y, EDGE_MARGIN)) continue;
      for (const d of L.ore.depths) if (world.cells[(y * W + x) * LEVELS + g.levels[k] - d] === IRON_ORE) ore += LOAD_MAX;
    }
    rec(RES_IRON_ORE, L.ore.cells, ore, L.ore.walk || L.jobs.ore.walk);
  }
}

/**
 * The rich places' objects: woods (trees in the best spots of the disc, pines and leaf trees in
 * turn, so both copies hold the same wood), fields (the crops nearest the middle, bushes around)
 * and quarries (boulders a tile apart). Both copies of a place get as many as the poorer one has
 * room for. Ore and sulfur places are their mounds (painted earlier).
 */
function placeRichObjects(g) {
  const { world } = g;
  const groups = new Map();
  for (const q of g.places) {
    const key = q.castle < 0 ? `m${q.spec.id}` : `c${q.spec.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(q);
  }
  for (const list of groups.values()) {
    const q0 = list[0];
    const plans = list.map((q) => spotsFor(g, q));
    let n = 0;
    if (q0.kind === KIND_WOOD) n = Math.min(q0.spec.trees, ...plans.map((s) => s.main.length));
    else if (q0.kind === KIND_FIELD) n = Math.min(q0.spec.crops, ...plans.map((s) => s.main.length));
    else if (q0.kind === KIND_QUARRY) n = Math.min(q0.spec.boulders, ...plans.map((s) => s.main.length));
    const nb = q0.kind === KIND_FIELD ? Math.min(q0.spec.bushes, ...plans.map((s) => s.extra.length)) : 0;
    list.forEach((q, j) => {
      const s = plans[j];
      let amount = 0;
      for (let k = 0; k < n; k++) {
        const [x, y] = s.main[k];
        const type = q.kind === KIND_WOOD ? (k & 1 ? OBJ_PINE : OBJ_LEAF_TREE) : q.kind === KIND_FIELD ? OBJ_CROP : OBJ_BOULDER;
        if (addObject(world, type, x, y, undefined, hash2(partSeed(g, 8), x, y) & 3) >= 0) amount += OBJECT_TYPES[type].amount;
      }
      for (let k = 0; k < nb; k++) {
        const [x, y] = s.extra[k];
        if (addObject(world, OBJ_BUSH, x, y, undefined, hash2(partSeed(g, 8), x, y) & 3) >= 0) amount += OBJECT_TYPES[OBJ_BUSH].amount;
      }
      if (q.kind === KIND_ORE || q.kind === KIND_SULFUR) amount = (q.cells || 0) * LOAD_MAX;
      world.supplies.push({ kind: q.castle < 0 ? 'middle' : 'rich', castle: q.castle, res: KIND_RES[q.kind],
        place: KIND_NAMES[q.kind], x: q.x, y: q.y, amount, node: q.node, band: q.band });
    });
  }
}

/** Where a place's objects may go, best first: { main: [[x, y]], extra: [[x, y]] }. */
function spotsFor(g, q) {
  const r = RICH_RADIUS, seed = partSeed(g, 10 + q.kind);
  const all = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r) continue;
      const x = q.x + dx, y = q.y + dy;
      if (!canStand(g, x, y)) continue;
      // Woods: denser toward the middle with gaps; fields: the nearest tiles (a round field).
      const score = q.kind === KIND_FIELD ? -d2 * 64 + (hash2(seed, dx, dy) & 31)
        : (hash2(seed, dx, dy) & 1023) - Math.floor((d2 * 700) / (r * r));
      all.push({ score, x, y, d2 });
    }
  }
  all.sort((a, b) => (b.score - a.score) || (a.y - b.y) || (a.x - b.x));
  const main = [], extra = [];
  if (q.kind === KIND_QUARRY) {
    for (const s of all) {
      if (s.d2 > (r - 1) * (r - 1)) continue;
      if (main.some(([x, y]) => Math.abs(x - s.x) <= 1 && Math.abs(y - s.y) <= 1)) continue;
      main.push([s.x, s.y]);
    }
  } else {
    for (const s of all) main.push([s.x, s.y]);
  }
  if (q.kind === KIND_FIELD) {
    // Bushes on the ring just outside the field.
    const R = r + 2;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= (r + 1) * (r + 1) || d2 > R * R) continue;
        const x = q.x + dx, y = q.y + dy;
        if (canStand(g, x, y) && (hash2(seed, dy, dx) & 3) === 0) extra.push([x, y]);
      }
    }
  }
  return { main, extra };
}

/**
 * Small things scattered over the map in pairs (a spot and its reflection across the halfway
 * line): groves, lone boulders and bushes, away from the homes and the rich places.
 */
function placeScatter(g) {
  const { W, H, rng, world } = g;
  const looks = partSeed(g, 8), pineSeed = partSeed(g, 9);
  const clearOf = (x, y, r) => {
    for (const c of g.castles) if (dist(x, y, c.x, c.y) < HOME_FLAT_RADIUS + r + 6) return false;
    for (const q of g.places) if (dist(x, y, q.x, q.y) < RICH_RADIUS + r + 3) return false;
    for (const c of g.castles) {
      const d = dist(x, y, c.gateX, c.gateY);
      for (const f of FAIR_RADII) if (Math.abs(d - sc(g, f)) <= r + 2) return false;
    }
    return true;
  };
  const pair = (type, x, y, variant) => {
    const [tx, ty] = reflectTile(g.L, x, y);
    if (!canStand(g, x, y) || !canStand(g, tx, ty) || (tx === x && ty === y)) return false;
    addObject(world, type, x, y, undefined, variant);
    addObject(world, type, tx, ty, undefined, variant);
    return true;
  };
  const groves = scaled(g, SCATTER_GROVES);
  for (let k = 0; k < groves; k++) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const m = EDGE_MARGIN + GROVE_RADIUS;
      const cx = rngRange(rng, m, W - 1 - m), cy = rngRange(rng, m, H - 1 - m);
      const [tx, ty] = reflectTile(g.L, cx, cy);
      if (!clearOf(cx, cy, GROVE_RADIUS) || !clearOf(tx, ty, GROVE_RADIUS) || !inside(g, tx, ty, m)) continue;
      const target = rngRange(rng, GROVE_TREES_MIN, GROVE_TREES_MAX);
      const spots = [];
      const R = GROVE_RADIUS;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 > R * R) continue;
          spots.push({ score: (hash2(looks, dx + 64, dy) & 1023) - Math.floor((d2 * 700) / (R * R)), dx, dy });
        }
      }
      spots.sort((a, b) => (b.score - a.score) || (a.dy - b.dy) || (a.dx - b.dx));
      let planted = 0;
      for (let j = 0; j < spots.length && planted < target; j++) {
        const x = cx + spots[j].dx, y = cy + spots[j].dy;
        const patch = (valueNoise2(pineSeed, x, y, FOREST_PINE_SCALE) >> 1) + (hash2(looks, y, x) & 511);
        if (pair(patch < 512 ? OBJ_PINE : OBJ_LEAF_TREE, x, y, hash2(looks, x, y) & 3)) planted++;
      }
      break;
    }
  }
  const boulders = scaled(g, SCATTER_BOULDERS), bushes = scaled(g, SCATTER_BUSHES);
  for (let k = 0; k < boulders + bushes; k++) {
    const type = k < boulders ? OBJ_BOULDER : OBJ_BUSH;
    for (let attempt = 0; attempt < 30; attempt++) {
      const x = rngRange(rng, 0, W - 1), y = rngRange(rng, 0, H - 1);
      const [tx, ty] = reflectTile(g.L, x, y);
      if (!clearOf(x, y, 1) || !clearOf(tx, ty, 1)) continue;
      if (pair(type, x, y, hash2(looks, x, y) & 3)) break;
    }
  }
}

/**
 * Milestone 4: workers walk in straight compass lines, to a tree they noticed and (when their
 * trail runs out) home. For an object within CASTLE_OBJECT_RANGE tiles (the larger of the two
 * differences) of a home tile, the walk home by compass from its tile (step by step the compass
 * direction that brings it closest, as compassDir does: diagonal while both differences are not
 * zero, then straight) must not pass through a castle piece before it is home (within
 * STORE_REACH of the home tile). Objects further from every home tile are not checked. The
 * castles must already stand. (The home layout is drawn so that its own supplies pass.)
 */
function clearWalkHome(g, x, y) {
  const { W, world } = g;
  const head = world.pieces.head;
  for (const c of world.castles) {
    const gx = c.gateX, gy = c.gateY;
    if (Math.abs(x - gx) > CASTLE_OBJECT_RANGE || Math.abs(y - gy) > CASTLE_OBJECT_RANGE) continue;
    let px = x, py = y;
    for (;;) {
      if (head[py * W + px] !== -1) return false;
      if (Math.abs(gx - px) <= STORE_REACH && Math.abs(gy - py) <= STORE_REACH) break;
      px += Math.sign(gx - px);
      py += Math.sign(gy - py);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// The starting castles (milestone 4): pieces, and a smelter beside each home tile
// ---------------------------------------------------------------------------------------------

/**
 * The pieces of a castle facing east, from its centre: { kind, x, y, turned }: the keep at the
 * centre, a tower (2 by 2) at each corner, and on each side 10 tiles between the towers: two wall
 * sections of 4 with two one-tile stone wall segments between them, or on the east side the door
 * (2 tiles, on rows -1 and 0, the two rows of the road) between the sections. The ring runs from
 * x -6 to 7 and y -7 to 6 (HOME_LAYOUT.ring).
 */
function castleLayout() {
  const { west: x0, east: x1, north: y0, south: y1 } = HOME_LAYOUT.ring;
  const out = [{ kind: PIECE_KEEP, x: -2, y: -2, turned: false }];
  for (const [tx, ty] of [[x0, y0], [x1 - 1, y0], [x0, y1 - 1], [x1 - 1, y1 - 1]]) {
    out.push({ kind: PIECE_TOWER, x: tx, y: ty, turned: false });
  }
  for (const wy of [y0, y1]) {
    out.push({ kind: PIECE_WALL, x: x0 + 2, y: wy, turned: false });
    out.push({ kind: PIECE_SEGMENT, x: x0 + 6, y: wy, turned: false });
    out.push({ kind: PIECE_SEGMENT, x: x0 + 7, y: wy, turned: false });
    out.push({ kind: PIECE_WALL, x: x0 + 8, y: wy, turned: false });
  }
  out.push({ kind: PIECE_WALL, x: x0, y: y0 + 2, turned: true });
  out.push({ kind: PIECE_SEGMENT, x: x0, y: y0 + 6, turned: false });
  out.push({ kind: PIECE_SEGMENT, x: x0, y: y0 + 7, turned: false });
  out.push({ kind: PIECE_WALL, x: x0, y: y0 + 8, turned: true });
  out.push({ kind: PIECE_WALL, x: x1, y: y0 + 2, turned: true });
  out.push({ kind: PIECE_DOOR, x: x1, y: y0 + 6, turned: true });
  out.push({ kind: PIECE_WALL, x: x1, y: y0 + 8, turned: true });
  return out;
}

/**
 * Puts up both castles, each the east-facing layout turned with its door. Each piece stands on the
 * highest ground under its footprint (the home is flat, so that is the home's level). Road under a
 * piece stops being road. Records each castle's keep and door.
 */
function buildCastles(g) {
  const { W, world } = g;
  const layout = castleLayout();
  for (let k = 0; k < world.castles.length; k++) {
    const c = world.castles[k];
    for (const p of layout) {
      const size = PIECES[p.kind].size;
      const sx = p.turned ? size[1] : size[0], sy = p.turned ? size[0] : size[1];
      // The turned box: the tiles of its two far corners, turned, give the new box.
      const [ax, ay] = layoutTile(c, p.x, p.y), [bx, by] = layoutTile(c, p.x + sx - 1, p.y + sy - 1);
      const px = Math.min(ax, bx), py = Math.min(ay, by);
      const turned = (c.turn & 1) ? !p.turned : p.turned;
      const wx = Math.abs(bx - ax) + 1, wy = Math.abs(by - ay) + 1;
      let ground = 0;
      for (let ty = py; ty < py + wy; ty++) {
        for (let tx = px; tx < px + wx; tx++) {
          const t = ty * W + tx;
          if (world.top[t] > ground) ground = world.top[t];
          world.flags[t] &= ~FLAG_PATH;
        }
      }
      const s = addPiece(world, p.kind, c.owner, px, py, ground + 1, turned, k);
      if (p.kind === PIECE_KEEP) c.keep = s;
      if (p.kind === PIECE_DOOR) c.door = s;
    }
  }
}

/**
 * The owner's decision: a castle starts whole, with a finished smelter beside the door: on the
 * home layout's smelter tile (HOME_LAYOUT.smelter), or failing that the first free tile in the
 * rings 2 to 5 around the home tile (in the layout's own order, so both castles agree).
 */
function placeSmelters(g) {
  const { W, world } = g;
  const ring = HOME_LAYOUT.ring;
  for (let k = 0; k < world.castles.length; k++) {
    const c = world.castles[k];
    const gz = world.top[c.gateY * W + c.gateX];
    const free = (lx, ly) => {
      if (lx >= ring.west && lx <= ring.east && ly >= ring.north && ly <= ring.south) return false;
      const [x, y] = layoutTile(c, lx, ly);
      if (!inside(g, x, y, EDGE_MARGIN)) return false;
      const t = y * W + x;
      if ((world.flags[t] & FLAG_PATH) || world.objectAtTile[t] !== -1 || world.pieces.head[t] !== -1) return false;
      return Math.abs(world.top[t] - gz) <= 1;
    };
    const tiles = [HOME_LAYOUT.smelter];
    const [hx, hy] = HOME_LAYOUT.home;
    for (let r = 2; r <= 5; r++) {
      for (let j = 0; j < 8 * r; j++) {
        let dx, dy;
        if (j <= r) { dx = j; dy = -r; } else if (j <= 3 * r) { dx = r; dy = j - 2 * r; } else if (j <= 5 * r) { dx = 4 * r - j; dy = r; } else if (j <= 7 * r) { dx = -r; dy = 6 * r - j; } else { dx = j - 8 * r; dy = -r; }
        tiles.push([hx + dx, hy + dy]);
      }
    }
    for (const [lx, ly] of tiles) {
      if (!free(lx, ly)) continue;
      const [x, y] = layoutTile(c, lx, ly);
      addObject(world, OBJ_SMELTER, x, y, 0, c.owner, BUILD_SMELTER);
      break;
    }
  }
}

