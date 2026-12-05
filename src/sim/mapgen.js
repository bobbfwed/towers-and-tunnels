// The map generator: a small, dense two-castle map from a seed. Same seed and size give the
// same world, byte for byte, on every device.
//
// Fairness: the map must be the same for both castles. Everything is built so that tile (x, y)
// and its half-turn mirror (W-1-x, H-1-y) get the same treatment: noise is summed with its own
// mirror, and every feature placed from random numbers (a pond, a pocket of ore, a tree) is
// placed twice, once at its spot and once at the mirrored spot. A last pass copies the north
// half onto the south half, as a guarantee; on a correct build it changes nothing
// (world.mapInfo.mirrorFixes counts what it had to fix).
//
// Order of work: castles, forests and fields are chosen first, roads are laid between them,
// then the surface heights are shaped around those, then the ravine, short cliffs and ponds
// are cut, then the columns of cells are filled with layers, pockets of stone and ore, and
// caverns. Objects (trees, crops, boulders) come last, on the finished ground, then the castles'
// pieces (keep, walls, towers, door: milestone 4) and a smelter beside each gate.

import {
  LEVELS, AIR, TOPSOIL, DIRT, ROCK, WATER, BEDROCK, STONE, IRON_ORE, SULFUR, FLAG_PATH,
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, OBJ_SMELTER, BUILD_SMELTER,
  PIECES, PIECE_KEEP, PIECE_TOWER, PIECE_WALL, PIECE_DOOR, PIECE_SEGMENT,
  MAP_MIN_SIZE, MAP_REFERENCE_AREA, EDGE_MARGIN,
  SURFACE_BASE, SURFACE_MIN, SURFACE_MAX, HILL_AMPLITUDE, HILL_SCALE_LARGE, HILL_SCALE_SMALL,
  HILL_SMALL_WEIGHT, TOPSOIL_DEPTH, DIRT_MIN, DIRT_MAX, DIRT_SCALE,
  CASTLE_RADIUS, CASTLE_RISE, CASTLE_SLOPE_NUM, CASTLE_SLOPE_DEN, CASTLE_SLOPE_REACH,
  CASTLE_KEEP_CLEAR,
  ROAD_HALF_WIDTH_X10, ROAD_APPROACH, ROAD_WIGGLE,
  RAVINE_WIDTH_MIN, RAVINE_WIDTH_MAX, RAVINE_DEPTH, RAVINE_WANDER, RAVINE_WANDER_SCALE,
  RAVINE_END_MARGIN, RAVINE_NECK_HALF, RAVINE_POOL_DEPTH, RAVINE_POOL_KEEP_CLEAR,
  MESAS_PER_SIDE, MESA_RADIUS_MIN, MESA_RADIUS_MAX, MESA_RAISE_MIN, MESA_RAISE_MAX,
  PONDS_PER_SIDE_MIN, PONDS_PER_SIDE_MAX, POND_RADIUS_MIN, POND_RADIUS_MAX,
  FOREST_TREES_MIN, FOREST_TREES_MAX, FOREST_RADIUS, FOREST_DISTANCE_MIN, FOREST_DISTANCE_MAX,
  FOREST_PINE_SCALE, FOREST_SHIFT_MIN, FOREST_SHIFT_MAX, CASTLE_OBJECT_RANGE, FIELD_WIDTH, FIELD_HEIGHT, FIELD_OFFSET_X, FIELD_OFFSET_Y,
  BUSHES_MIN, BUSHES_MAX, BOULDERS_MIN, BOULDERS_MAX, BOULDER_RING_MIN, BOULDER_RING_MAX,
  GROVE_TREES_MIN, GROVE_TREES_MAX, GROVE_RADIUS,
  POCKET_KINDS, POCKET_CASTLE_RANGE, RAVINE_WALL_POCKETS, POCKET_RAGGEDNESS,
  CAVERNS_PER_SIDE, CAVERN_RADIUS_MIN, CAVERN_RADIUS_MAX, CAVERN_HEIGHT_MIN, CAVERN_HEIGHT_MAX,
  CAVERN_ROOF, STORE_REACH,
} from './constants.js';
import { createRng, rngInt, rngRange, hash2, hash3, hash32 } from './rng.js';
import { valueNoise1, valueNoise2, isqrt } from './noise.js';
import { createWorld, finishBulk, addObject, addStore } from './world.js';
import { addPiece } from './pieces.js';

const RAVINE_DRY = 1, RAVINE_POOL = 2;     // values in g.ravine
const BIG = 1 << 20;

// What the pockets in the ravine walls are made of, in turn.
const WALL_POCKET_MATERIALS = [STONE, IRON_ORE, SULFUR];

// Ground that pockets of stone and ore may replace (not air, water or bedrock).
const HOST = new Uint8Array(256);
HOST[TOPSOIL] = 1; HOST[DIRT] = 1; HOST[ROCK] = 1;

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

  placeCastles(g);
  chooseForestsAndFields(g);
  layRoads(g);
  shapeSurface(g);
  markRavine(g);
  addMesas(g);
  addPonds(g);
  fillColumns(g);
  paintPockets(g);
  carveRavine(g);
  carveCaverns(g);
  const mirrorFixes = mirrorSecondHalf(g);
  finishBulk(world);
  // The castles go up first, so that no object is placed where the walls would stand between
  // it and the gate (see clearWalkHome).
  buildCastles(g);
  placeObjects(g);
  placeSmelters(g);

  // Facts about the generated map, for tools and tests. Not part of the game state.
  world.mapInfo = {
    castleLevel: g.castleLevel, ravineFloor: g.ravineFloor, mirrorFixes, ...g.placed,
  };
  return world;
}

function createContext(world) {
  const W = world.width, H = world.height, N = W * H;
  return {
    world, W, H, N, seed: world.seed,
    rng: createRng(world.seed),
    S: new Int16Array(N),          // surface: level of the top solid cell of each column
    water: new Uint8Array(N),      // ponds: level of the highest water cell, 0 for none
    reserved: new Uint8Array(N),   // 1: ponds and short cliffs must stay off this tile
    ravine: new Uint8Array(N),     // RAVINE_DRY or RAVINE_POOL where the ravine is cut
    castleZone: new Uint8Array(N), // 1: no trees, crops or boulders (near a keep)
    deep: new Uint8Array(N),       // 1: a cavern is already under this tile
    castleLevel: 0, ravineFloor: 0,
    placed: { mesas: 0, ponds: 0, caverns: 0 }, // counts, for tools and tests
    forests: [], fields: [],
  };
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/** An independent seed for one part of the generator, so parts do not disturb each other. */
function partSeed(g, part) {
  return hash32((g.seed + Math.imul(part, 0x9e3779b9)) | 0);
}

/** A per-side count scaled by map area, so bigger maps keep the same density. */
function scaled(g, n) {
  return Math.max(n > 0 ? 1 : 0, Math.floor((n * g.N) / MAP_REFERENCE_AREA));
}

/** True if (x, y) is at least m tiles from every edge. */
function inside(g, x, y, m) {
  return x >= m && y >= m && x < g.W - m && y < g.H - m;
}

/** Distance in tiles between a spot and its own mirror, squared. */
function mirrorDistance2(g, x, y) {
  const dx = g.W - 1 - 2 * x, dy = g.H - 1 - 2 * y;
  return dx * dx + dy * dy;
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

/** Marks every tile within radius r of (x, y), and of its mirror, in mask. */
function markDisc(g, mask, x, y, r) {
  const { W, H, N } = g;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const tx = x + dx, ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const i = ty * W + tx;
      mask[i] = 1;
      mask[N - 1 - i] = 1;
    }
  }
}

/** Sum of a noise value and its value at the mirrored tile: the same at both spots. */
function mirroredNoise(g, seed, x, y, size) {
  return valueNoise2(seed, x, y, size) + valueNoise2(seed, g.W - 1 - x, g.H - 1 - y, size);
}

// ---------------------------------------------------------------------------------------------
// Castles, forests, fields
// ---------------------------------------------------------------------------------------------

/**
 * Castle 0 a quarter of the width in from the west edge, halfway down; castle 1 its mirror.
 * Jobs and rounds (2026-12-04): the castle's home tile (gateX, gateY: where workers appear, its
 * store, where rounds start and end) is the tile directly outside its door, and the road runs to
 * it. The roads still meet on the edge of the rise (g.junction, where the gate used to be, three
 * tiles further out); the wood, the field and the boulders are placed from there as before.
 */
function placeCastles(g) {
  const { W, H, N } = g;
  const x = W >> 2, y = H >> 1;
  const gateX = x + RING_EAST + 1, gateY = y;   // outside the door, on the side facing the map centre
  g.junction = { x: x + CASTLE_RADIUS, y };
  g.world.castles = [
    { x, y, gateX, gateY, owner: 0 },
    { x: W - 1 - x, y: H - 1 - y, gateX: W - 1 - gateX, gateY: H - 1 - gateY, owner: 1 },
  ];
  // Milestone 4: the slots of each castle's keep and door in world.pieces (filled by
  // buildCastles; -1 while there is none), the tick its keep broke (-1: standing), and the stone
  // its keep has been given (which raises the worker cap: pieces.js, workerCapOf).
  for (const c of g.world.castles) {
    c.keep = -1; c.door = -1; c.fallen = -1; c.keepStone = 0;
    // Milestone 5a (conquest.js): the hold counter, taken and beaten.
    c.hold = 0; c.taken = -1; c.takenBy = -1; c.beaten = -1; c.beatenHow = 0;
  }
  // Each castle's gate is its owner's store (where workers take and drop loads).
  for (const c of g.world.castles) addStore(g.world, c.owner, c.gateX, c.gateY);
  const clear2 = CASTLE_KEEP_CLEAR * CASTLE_KEEP_CLEAR;
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      const dx = tx - x, dy = ty - y;
      if (dx * dx + dy * dy <= clear2) {
        g.castleZone[ty * W + tx] = 1;
        g.castleZone[N - 1 - (ty * W + tx)] = 1;
      }
    }
  }
  markDisc(g, g.reserved, x, y, CASTLE_RADIUS + 4);
}

/**
 * The wood lies north or south of the gate, the field on the other side of the road, both
 * toward the map centre, so a worker reaches wood and food within a few steps of the gate.
 */
function chooseForestsAndFields(g) {
  const { W, H, rng } = g;
  const c = { gateX: g.junction.x, gateY: g.junction.y }; // measured from where the roads meet
  const dir = rngInt(rng, 2) === 0 ? -1 : 1; // -1: forest to the north
  // In front of the wall with the door (east of it), so the wood never lies beside or behind
  // the castle, where its walls would stand between the trees and the gate.
  const fx = c.gateX + rngRange(rng, FOREST_SHIFT_MIN, FOREST_SHIFT_MAX);
  const fy = c.gateY + dir * rngRange(rng, FOREST_DISTANCE_MIN, FOREST_DISTANCE_MAX);
  const forest = { x: fx, y: fy, r: FOREST_RADIUS };
  g.forests = [forest, { x: W - 1 - fx, y: H - 1 - fy, r: FOREST_RADIUS }];

  const x0 = c.gateX + FIELD_OFFSET_X, x1 = x0 + FIELD_WIDTH - 1;
  let y0, y1;
  if (dir < 0) { y0 = c.gateY + FIELD_OFFSET_Y; y1 = y0 + FIELD_HEIGHT - 1; }
  else { y1 = c.gateY - 1 - FIELD_OFFSET_Y; y0 = y1 - FIELD_HEIGHT + 1; }
  const field = { x0, y0, x1, y1 };
  g.fields = [field, { x0: W - 1 - x1, y0: H - 1 - y1, x1: W - 1 - x0, y1: H - 1 - y0 }];

  markDisc(g, g.reserved, fx, fy, FOREST_RADIUS + 1);
  for (let y = y0 - 2; y <= y1 + 2; y++) {
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      if (inside(g, x, y, 0)) markDisc(g, g.reserved, x, y, 0);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------------------------

/**
 * Roads are polylines between whole-tile corner points. A tile is road if its centre lies
 * within 1.1 tiles of a segment, which gives a band two tiles wide. Each segment is laid with
 * its mirror, and the test is symmetric, so both castles get the same road.
 */
function layRoads(g) {
  const { W, H, rng } = g;
  const home = g.world.castles[0];
  // The roads meet where the gate used to be (g.junction); from there a short straight piece
  // runs on to the home tile outside the door (its corner point one tile beyond the home tile,
  // so the home tile's two rows are road and the door's column is not).
  const c = { x: home.x, y: home.y, gateX: g.junction.x, gateY: g.junction.y };
  laySegmentPair(g, home.gateX + 1, home.gateY, c.gateX, c.gateY);
  const cx = W >> 1, cy = H >> 1;            // map centre: the road crosses the ravine here
  const points = [[c.gateX, c.gateY]];
  const approachX = cx - ROAD_APPROACH;
  const span = approachX - c.gateX;
  if (span >= 8) {
    // A few bends between the gate and the straight run to the neck.
    const bends = Math.max(1, Math.floor(span / 20));
    const wiggle = Math.min(ROAD_WIGGLE, Math.floor(span / 4));
    for (let j = 1; j <= bends; j++) {
      points.push([c.gateX + Math.floor((span * j) / (bends + 1)), cy + rngRange(rng, -wiggle, wiggle)]);
    }
  }
  if (span > 0) points.push([approachX, cy]);
  points.push([cx, cy]);
  for (let k = 1; k < points.length; k++) {
    laySegmentPair(g, points[k - 1][0], points[k - 1][1], points[k][0], points[k][1]);
  }

  // Branch from the gate into the wood, with one bend.
  const f = g.forests[0];
  let mx = ((c.gateX + f.x) >> 1) + rngRange(rng, -3, 3);
  const my = (c.gateY + f.y) >> 1;
  // Milestone 4: the branch must not run under the castle's ring of walls (it hugs the east
  // wall on some seeds); its bend moves east until neither leg crosses the ring.
  for (let k = 0; k < 16 && (crossesRing(g, c, c.gateX, c.gateY, mx, my) || crossesRing(g, c, mx, my, f.x, f.y)); k++) mx++;
  laySegmentPair(g, c.gateX, c.gateY, mx, my);
  laySegmentPair(g, mx, my, f.x, f.y);

  // Keep ponds and short cliffs two tiles away from any road.
  const flags = g.world.flags;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (flags[y * W + x] & FLAG_PATH) markDisc(g, g.reserved, x, y, 2);
    }
  }
}

/** Would the road segment from (x0, y0) to (x1, y1) make a tile of castle c's wall ring road? */
function crossesRing(g, c, x0, y0, x1, y1) {
  for (let ty = c.y + RING_NORTH; ty <= c.y + RING_SOUTH; ty++) {
    for (let tx = c.x + RING_WEST; tx <= c.x + RING_EAST; tx++) {
      if (roadHits(x0, y0, x1, y1, tx, ty)) return true;
    }
  }
  return false;
}

function laySegmentPair(g, x0, y0, x1, y1) {
  laySegment(g, x0, y0, x1, y1);
  laySegment(g, g.W - x0, g.H - y0, g.W - x1, g.H - y1);
}

/** Marks road tiles along one segment. Works in half tiles so tile centres are whole numbers. */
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
  const large = partSeed(g, 1), small = partSeed(g, 2);
  const largeWeight = 8 - HILL_SMALL_WEIGHT;

  // Gentle hills: two octaves of noise, summed with their mirror so both sides match. On a
  // small map the noise has few grid points, so its average wanders from seed to seed; it is
  // measured and taken away, so every map's land sits around SURFACE_BASE.
  const v = new Int32Array(g.N);
  let total = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const mx = W - 1 - x, my = H - 1 - y;
      const a = valueNoise2(large, x, y, HILL_SCALE_LARGE) * largeWeight
        + valueNoise2(small, x, y, HILL_SCALE_SMALL) * HILL_SMALL_WEIGHT;
      const b = valueNoise2(large, mx, my, HILL_SCALE_LARGE) * largeWeight
        + valueNoise2(small, mx, my, HILL_SCALE_SMALL) * HILL_SMALL_WEIGHT;
      v[y * W + x] = (a + b) >> 4; // 0..1023
      total += v[y * W + x];
    }
  }
  const mean = Math.floor(total / g.N);
  for (let i = 0; i < g.N; i++) {
    const h = SURFACE_BASE + (((v[i] - mean) * HILL_AMPLITUDE) >> 8);
    S[i] = Math.min(SURFACE_MAX, Math.max(SURFACE_MIN, h));
  }

  // Castle rises: a flat plateau a little above the land it replaces, with the land around
  // pulled toward the plateau level at a walkable slope (both up and down). Bounds from both
  // castles are combined before use, so the result does not depend on which castle comes first.
  const castles = g.world.castles;
  const c0 = castles[0];
  const R = CASTLE_RADIUS, R2 = R * R;
  let sum = 0, count = 0;
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R2) continue;
      sum += S[(c0.y + dy) * W + c0.x + dx];
      count++;
    }
  }
  const level = Math.min(SURFACE_MAX, Math.max(SURFACE_MIN + 1, Math.floor((sum + (count >> 1)) / count) + CASTLE_RISE));
  g.castleLevel = level;
  const reach = R + CASTLE_SLOPE_REACH;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let lo = -BIG, hi = BIG, plateau = false;
      for (let k = 0; k < castles.length; k++) {
        const dx = x - castles[k].x, dy = y - castles[k].y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= R2) { plateau = true; continue; }
        const d = isqrt(d2);
        if (d > reach) continue;
        const e = Math.floor(((d - R) * CASTLE_SLOPE_NUM) / CASTLE_SLOPE_DEN);
        lo = Math.max(lo, level - e);
        hi = Math.min(hi, level + e);
      }
      const i = y * W + x;
      if (plateau) S[i] = level;
      else if (lo > -BIG) S[i] = Math.min(Math.max(S[i], lo), Math.max(hi, lo));
    }
  }

  // Smooth the ground under the road a little (each road tile takes its neighbourhood's mean).
  const flags = g.world.flags;
  const smooth = S.slice();
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!(flags[i] & FLAG_PATH)) continue;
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
 * order of the sweeps, and a symmetric surface stays symmetric.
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
 * Marks the ravine: north to south through the middle, with wander, its centre line and width
 * computed per row. The wander is (noise at row y) minus (noise at the mirrored row), so the
 * line is its own half-turn mirror. A neck of rows around the centre is left standing for the
 * road. Its floor is one level for the whole ravine; parts of it hold shallow pools.
 */
function markRavine(g) {
  const { W, H, S } = g;
  const flags = g.world.flags;
  const wanderSeed = partSeed(g, 3), widthSeed = partSeed(g, 4), poolSeed = partSeed(g, 5);
  const widthSpan = RAVINE_WIDTH_MAX - RAVINE_WIDTH_MIN + 1;
  const yMin = Math.max(RAVINE_END_MARGIN, EDGE_MARGIN), yMax = H - 1 - yMin;
  let lowest = BIG;
  for (let y = yMin; y <= yMax; y++) {
    const my = H - 1 - y;
    const fromNeck = Math.abs(2 * y + 1 - H);       // in half rows, symmetric
    if (fromNeck < 2 * RAVINE_NECK_HALF) continue;  // the neck of land
    const wander = Math.trunc(((valueNoise1(wanderSeed, y, RAVINE_WANDER_SCALE)
      - valueNoise1(wanderSeed, my, RAVINE_WANDER_SCALE)) * RAVINE_WANDER) / 1024);
    const centre2 = W + wander;                     // centre line in half tiles
    const width = RAVINE_WIDTH_MIN + Math.floor(((valueNoise1(widthSeed, y, 11)
      + valueNoise1(widthSeed, my, 11)) * widthSpan) / 2048);
    const pool = fromNeck > 2 * (RAVINE_NECK_HALF + RAVINE_POOL_KEEP_CLEAR)
      && valueNoise1(poolSeed, y, 9) + valueNoise1(poolSeed, my, 9) > 1150;
    for (let x = EDGE_MARGIN; x < W - EDGE_MARGIN; x++) {
      if (Math.abs(2 * x + 1 - centre2) >= width) continue;
      const i = y * W + x;
      if (flags[i] & FLAG_PATH) continue;
      g.ravine[i] = pool ? RAVINE_POOL : RAVINE_DRY;
      if (S[i] < lowest) lowest = S[i];
    }
  }
  g.ravineFloor = Math.max(4, lowest - RAVINE_DEPTH);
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
    if (r === RAVINE_POOL) {
      cells.fill(AIR, base + floor + 1, base + LEVELS);
      cells.fill(WATER, base + floor - RAVINE_POOL_DEPTH + 1, base + floor + 1);
    } else {
      cells.fill(AIR, base + floor + 1, base + LEVELS);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Short cliffs and ponds
// ---------------------------------------------------------------------------------------------

/** Small raised tables: a cliff on the front half, a walkable ramp at the back. */
function addMesas(g) {
  const { W, H, N, S, rng } = g;
  const count = scaled(g, MESAS_PER_SIDE);
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  for (let k = 0; k < count; k++) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const r = rngRange(rng, MESA_RADIUS_MIN, MESA_RADIUS_MAX);
      const raise = rngRange(rng, MESA_RAISE_MIN, MESA_RAISE_MAX);
      const [ux, uy] = dirs[rngInt(rng, 4)];
      const reach = r + raise, foot = reach + 2;
      const m = EDGE_MARGIN + foot;
      const x = rngRange(rng, m, W - 1 - m), y = rngRange(rng, m, H - 1 - m);
      if (mirrorDistance2(g, x, y) < (2 * foot + 1) * (2 * foot + 1)) continue;
      if (!discClear(g, g.reserved, x, y, foot)) continue;
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const d2 = dx * dx + dy * dy;
          let add = 0;
          if (d2 <= r * r) add = raise;
          else if (dx * ux + dy * uy > 0) add = raise - (isqrt(d2) - r);
          if (add <= 0) continue;
          const i = (y + dy) * W + x + dx;
          S[i] += add;
          S[N - 1 - i] += add;   // the mirrored mesa: offsets and direction both turn around
        }
      }
      markDisc(g, g.reserved, x, y, foot);
      g.placed.mesas += 2;
      break;
    }
  }
}

/** Ponds: a bowl 2 to 3 levels deep, filled with water up to the lowest point of its rim. */
function addPonds(g) {
  const { W, H, N, S, rng } = g;
  const pondSeed = partSeed(g, 7);
  const count = scaled(g, rngRange(rng, PONDS_PER_SIDE_MIN, PONDS_PER_SIDE_MAX));
  for (let k = 0; k < count; k++) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const r = rngRange(rng, POND_RADIUS_MIN, POND_RADIUS_MAX);
      const foot = r + 3, m = EDGE_MARGIN + foot;
      const x = rngRange(rng, m, W - 1 - m), y = rngRange(rng, m, H - 1 - m);
      if (mirrorDistance2(g, x, y) < (2 * foot + 1) * (2 * foot + 1)) continue;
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
          S[i] = S[N - 1 - i] = rim - depth;
          g.water[i] = g.water[N - 1 - i] = rim;
        }
      }
      markDisc(g, g.reserved, x, y, foot);
      g.placed.ponds += 2;
      break;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Columns: layers, pockets, caverns
// ---------------------------------------------------------------------------------------------

/** Bedrock at 0, rock up to the dirt, 4 to 6 levels of dirt, one of topsoil, pond water. */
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
      const dirt = DIRT_MIN + Math.floor((mirroredNoise(g, dirtSeed, x, y, DIRT_SCALE) * dirtSpan) / 2048);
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

/**
 * Pockets of stone, iron ore and sulfur, as ragged ellipsoids. Each is painted at its spot and
 * at the mirrored spot in one go (the raggedness comes from the offset inside the pocket, so
 * both copies match). A share of each kind is placed near the castle.
 */
function paintPockets(g) {
  const { W, H, S, rng } = g;
  const c = g.world.castles[0];
  const range2 = POCKET_CASTLE_RANGE * POCKET_CASTLE_RANGE;
  let id = 0;
  for (const kind of POCKET_KINDS) {
    const count = scaled(g, kind.perSide);
    for (let k = 0; k < count; k++) {
      id++;
      const r = rngRange(rng, kind.radiusMin, kind.radiusMax);
      const rz = rngRange(rng, kind.heightMin, kind.heightMax);
      const m = EDGE_MARGIN + r;
      let x, y;
      if (rngInt(rng, 100) < kind.nearCastlePct) {
        let ox, oy;
        do {
          ox = rngRange(rng, -POCKET_CASTLE_RANGE, POCKET_CASTLE_RANGE);
          oy = rngRange(rng, -POCKET_CASTLE_RANGE, POCKET_CASTLE_RANGE);
        } while (ox * ox + oy * oy > range2);
        x = Math.min(W - 1 - m, Math.max(m, c.x + ox));
        y = Math.min(H - 1 - m, Math.max(m, c.y + oy));
      } else {
        x = rngRange(rng, m, W - 1 - m);
        y = rngRange(rng, m, H - 1 - m);
      }
      const depth = rngRange(rng, kind.depthMin, kind.depthMax);
      const cz = kind.fromSurface ? S[y * W + x] - depth : depth;
      paintBlob(g, x, y, cz, r, rz, kind.material, id);
    }
  }

  // A few pockets centred in the ravine walls, so the cut shows them.
  const floor = g.ravineFloor;
  const wallCount = scaled(g, RAVINE_WALL_POCKETS);
  for (let k = 0; k < wallCount; k++) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const y = rngRange(rng, EDGE_MARGIN + 3, H - EDGE_MARGIN - 4);
      let first = -1, last = -1;
      for (let x = 0; x < W; x++) {
        if (g.ravine[y * W + x]) { if (first < 0) first = x; last = x; }
      }
      if (first < 0) continue;
      const x = rngInt(rng, 2) === 0 ? first - 1 : last + 1;
      const s = S[y * W + x];
      if (s - 3 < floor + 2) continue;
      const cz = rngRange(rng, floor + 2, s - 3);
      id++;
      // Stone, iron ore and sulfur in turn, so each shows in the walls (and, mirrored, on both
      // sides).
      paintBlob(g, x, y, cz, rngRange(rng, 2, 3), 2, WALL_POCKET_MATERIALS[k % 3], id);
      break;
    }
  }
}

function paintBlob(g, cx, cy, cz, r, rz, material, id) {
  const { W, H } = g;
  const cells = g.world.cells;
  const blobSeed = partSeed(g, 1000 + id);
  const rr = r * r, zz = rz * rz, whole = rr * zz;
  const span = 2 * POCKET_RAGGEDNESS + 1;
  const mx = W - 1 - cx, my = H - 1 - cy;
  for (let dz = -rz; dz <= rz; dz++) {
    const z = cz + dz;
    if (z < 1 || z >= LEVELS) continue;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const v = (dx * dx + dy * dy) * zz + dz * dz * rr;
        const ragged = (hash3(blobSeed, dx, dy, dz) % span) - POCKET_RAGGEDNESS;
        if (v * 16 > whole * (16 + ragged)) continue;
        let x = cx + dx, y = cy + dy;
        if (inside(g, x, y, EDGE_MARGIN)) {
          const i = (y * W + x) * LEVELS + z;
          if (HOST[cells[i]]) cells[i] = material;
        }
        x = mx - dx; y = my - dy;
        if (inside(g, x, y, EDGE_MARGIN)) {
          const i = (y * W + x) * LEVELS + z;
          if (HOST[cells[i]]) cells[i] = material;
        }
      }
    }
  }
}

/** Caverns: flat-floored air pockets with a solid roof; the first per side holds a pool. */
function carveCaverns(g) {
  const { W, H, N, S, rng } = g;
  const cells = g.world.cells;
  const castles = g.world.castles;
  const count = scaled(g, CAVERNS_PER_SIDE);
  for (let k = 0; k < count; k++) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const r = rngRange(rng, CAVERN_RADIUS_MIN, CAVERN_RADIUS_MAX);
      const rz = rngRange(rng, CAVERN_HEIGHT_MIN, CAVERN_HEIGHT_MAX);
      const foot = r + 2, m = EDGE_MARGIN + foot;
      const x = rngRange(rng, m, W - 1 - m), y = rngRange(rng, m, H - 1 - m);
      if (mirrorDistance2(g, x, y) < (2 * foot + 1) * (2 * foot + 1)) continue;
      const away = CASTLE_RADIUS + foot;
      const dx0 = x - castles[0].x, dy0 = y - castles[0].y;
      const dx1 = x - castles[1].x, dy1 = y - castles[1].y;
      if (dx0 * dx0 + dy0 * dy0 < away * away || dx1 * dx1 + dy1 * dy1 < away * away) continue;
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
      const withWater = k === 0;
      for (let dz = floorZ - cz; dz <= rz; dz++) {
        const z = cz + dz;
        const fill = withWater && z === floorZ ? WATER : AIR;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const v = (dx * dx + dy * dy) * zz + dz * dz * rr;
            if (v > whole) continue;
            const i = (y + dy) * W + x + dx;
            cells[i * LEVELS + z] = fill;
            cells[(N - 1 - i) * LEVELS + z] = fill;
          }
        }
      }
      markDisc(g, g.deep, x, y, foot);
      g.placed.caverns += 2;
      break;
    }
  }
}

/** Copies the north half onto the south half, mirrored. Returns how many cells it changed. */
function mirrorSecondHalf(g) {
  const { N } = g;
  const cells = g.world.cells, flags = g.world.flags;
  let fixes = 0;
  for (let i = N >> 1; i < N; i++) {
    const j = N - 1 - i;
    const a = i * LEVELS, b = j * LEVELS;
    for (let z = 0; z < LEVELS; z++) {
      if (cells[a + z] !== cells[b + z]) { cells[a + z] = cells[b + z]; fixes++; }
    }
    if (flags[i] !== flags[j]) { flags[i] = flags[j]; fixes++; }
  }
  return fixes;
}

// ---------------------------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------------------------

function placeObjects(g) {
  const { W, H, N, rng, world } = g;
  const top = world.top, cells = world.cells, flags = world.flags;
  const looks = partSeed(g, 8), pineSeed = partSeed(g, 9), woodSeed = partSeed(g, 10);

  // Firm, dry, open ground: not road, not water, not the ravine, not next to a keep.
  const canStand = (x, y) => {
    if (!inside(g, x, y, EDGE_MARGIN)) return false;
    const i = y * W + x;
    if ((flags[i] & FLAG_PATH) || g.castleZone[i] || g.ravine[i] || world.objectAtTile[i] !== -1) {
      return false;
    }
    return cells[i * LEVELS + top[i] + 1] === AIR && clearWalkHome(g, x, y);
  };
  // Every object is placed with its mirror, or not at all.
  const pair = (type, x, y) => {
    const mx = W - 1 - x, my = H - 1 - y;
    if (!canStand(x, y) || !canStand(mx, my)) return false;
    const variant = hash2(looks, x, y) & 3;
    addObject(world, type, x, y, undefined, variant);
    addObject(world, type, mx, my, undefined, variant);
    return true;
  };
  // A wood: the best-scoring open tiles in a disc, denser toward the middle.
  const plantWood = (cx, cy, R, target) => {
    const spots = [];
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const d2 = dx * dx + dy * dy;
        const x = cx + dx, y = cy + dy;
        if (d2 > R * R || !canStand(x, y) || !canStand(W - 1 - x, H - 1 - y)) continue;
        const score = (hash2(woodSeed, x, y) & 1023) - Math.floor((d2 * 700) / (R * R));
        spots.push({ score, x, y });
      }
    }
    // Best score first; ties go to the more northern, then more western tile (a fixed order).
    spots.sort((a, b) => (b.score - a.score) || (a.y - b.y) || (a.x - b.x));
    let planted = 0;
    for (let k = 0; k < spots.length && planted < target; k++) {
      const { x, y } = spots[k];
      // Pines and leaf trees grow in patches, with a few strays mixed in.
      const patch = (valueNoise2(pineSeed, x, y, FOREST_PINE_SCALE) >> 1) + (hash2(looks, y, x) & 511);
      const type = patch < 512 ? OBJ_PINE : OBJ_LEAF_TREE;
      if (pair(type, x, y)) planted++;
    }
    return planted;
  };

  const c = { gateX: g.junction.x, gateY: g.junction.y }; // boulders lie around where the roads meet
  const f = g.forests[0];
  plantWood(f.x, f.y, f.r, rngRange(rng, FOREST_TREES_MIN, FOREST_TREES_MAX));

  const field = g.fields[0];
  for (let y = field.y0; y <= field.y1; y++) {
    for (let x = field.x0; x <= field.x1; x++) pair(OBJ_CROP, x, y);
  }
  const bushes = rngRange(rng, BUSHES_MIN, BUSHES_MAX);
  for (let k = 0, attempt = 0; k < bushes && attempt < 200; attempt++) {
    const x = rngRange(rng, field.x0 - 3, field.x1 + 3), y = rngRange(rng, field.y0 - 3, field.y1 + 3);
    if (x >= field.x0 && x <= field.x1 && y >= field.y0 && y <= field.y1) continue;
    if (pair(OBJ_BUSH, x, y)) k++;
  }
  const boulders = rngRange(rng, BOULDERS_MIN, BOULDERS_MAX);
  const ringMin2 = BOULDER_RING_MIN * BOULDER_RING_MIN, ringMax2 = BOULDER_RING_MAX * BOULDER_RING_MAX;
  for (let k = 0, attempt = 0; k < boulders && attempt < 400; attempt++) {
    const ox = rngRange(rng, -BOULDER_RING_MAX, BOULDER_RING_MAX);
    const oy = rngRange(rng, -BOULDER_RING_MAX, BOULDER_RING_MAX);
    const d2 = ox * ox + oy * oy;
    if (d2 < ringMin2 || d2 > ringMax2) continue;
    if (pair(OBJ_BOULDER, c.gateX + ox, c.gateY + oy)) k++;
  }

  // Bigger maps: more small woods, boulders and bushes anywhere, at the same density.
  const groves = scaled(g, 1) - 1;
  for (let k = 0; k < groves; k++) {
    const m = EDGE_MARGIN + GROVE_RADIUS;
    plantWood(rngRange(rng, m, W - 1 - m), rngRange(rng, m, H - 1 - m), GROVE_RADIUS,
      rngRange(rng, GROVE_TREES_MIN, GROVE_TREES_MAX));
  }
  const extraBoulders = scaled(g, BOULDERS_MAX) - BOULDERS_MAX;
  const extraBushes = scaled(g, BUSHES_MAX) - BUSHES_MAX;
  for (let k = 0; k < extraBoulders + extraBushes; k++) {
    const type = k < extraBoulders ? OBJ_BOULDER : OBJ_BUSH;
    for (let attempt = 0; attempt < 20; attempt++) {
      if (pair(type, rngRange(rng, 0, W - 1), rngRange(rng, 0, H - 1))) break;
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
 * castles must already stand.
 * Jobs and rounds (2026-12-04): the home tile is now beside the door, so a walk home may run
 * along the outside of the walls; until then the tiles beside the walk had to be free of pieces
 * too, which every walk to a tile beside the door would fail.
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
// The starting castles (milestone 4): pieces, and a smelter beside each gate
// ---------------------------------------------------------------------------------------------

// The ring of walls of castle 0, from its centre (x, y): a square 14 tiles across, from x - 6 to
// x + 7 and from y - 7 to y + 6, so that the door in the middle of the east side covers the rows
// y - 1 and y, the two rows of the road. The home tile (gateX = x + RING_EAST + 1) is directly
// outside the door; the roads meet three tiles further out. Every corner lies inside the flat rise.
const RING_WEST = -6, RING_EAST = 7, RING_NORTH = -7, RING_SOUTH = 6;

/**
 * The pieces of castle 0, as { kind, x, y, turned }: the keep at the centre, a tower (2 by 2) at
 * each corner, and on each side 10 tiles between the towers: two wall sections of 4 with two
 * one-tile stone wall segments between them, or on the side facing the map centre (east) the
 * door (2 tiles) between the sections. A square ring cannot be closed with sections of 4 alone
 * and a door of 2 in the middle of one side, so the segments fill the gaps.
 */
function castleLayout(x, y) {
  const x0 = x + RING_WEST, x1 = x + RING_EAST, y0 = y + RING_NORTH, y1 = y + RING_SOUTH;
  const out = [{ kind: PIECE_KEEP, x: x - 2, y: y - 2, turned: false }];
  for (const [tx, ty] of [[x0, y0], [x1 - 1, y0], [x0, y1 - 1], [x1 - 1, y1 - 1]]) {
    out.push({ kind: PIECE_TOWER, x: tx, y: ty, turned: false });
  }
  // North and south: section, two segments, section, along x0 + 2 .. x1 - 2.
  for (const wy of [y0, y1]) {
    out.push({ kind: PIECE_WALL, x: x0 + 2, y: wy, turned: false });
    out.push({ kind: PIECE_SEGMENT, x: x0 + 6, y: wy, turned: false });
    out.push({ kind: PIECE_SEGMENT, x: x0 + 7, y: wy, turned: false });
    out.push({ kind: PIECE_WALL, x: x0 + 8, y: wy, turned: false });
  }
  // West (the back): the same, turned. East (facing the map centre): the door between.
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
 * Puts up both castles: castle 0's layout, and the same pieces turned half a turn for castle 1.
 * Each piece stands on the highest ground under its footprint (the rise is flat, so that is the
 * rise). Road under a piece stops being road. Records each castle's keep and door.
 */
function buildCastles(g) {
  const { W, H, world } = g;
  const c0 = world.castles[0];
  const layout = castleLayout(c0.x, c0.y);
  for (let k = 0; k < world.castles.length; k++) {
    const c = world.castles[k];
    for (const p of layout) {
      const size = PIECES[p.kind].size;
      const sx = p.turned ? size[1] : size[0], sy = p.turned ? size[0] : size[1];
      // Castle 1's copy of the box: the half-turn of every tile of castle 0's box.
      const px = k === 0 ? p.x : W - p.x - sx, py = k === 0 ? p.y : H - p.y - sy;
      let ground = 0;
      for (let ty = py; ty < py + sy; ty++) {
        for (let tx = px; tx < px + sx; tx++) {
          const t = ty * W + tx;
          if (world.top[t] > ground) ground = world.top[t];
          world.flags[t] &= ~FLAG_PATH;
        }
      }
      const s = addPiece(world, p.kind, c.owner, px, py, ground + 1, p.turned, k);
      if (p.kind === PIECE_KEEP) c.keep = s;
      if (p.kind === PIECE_DOOR) c.door = s;
    }
  }
}

/**
 * The owner's decision: a castle starts whole, with a finished smelter beside the gate. It goes
 * on the first free tile in the rings 2 to 5 tiles from castle 0's home tile (outside the door
 * since 2026-12-04; nearest ring first, each
 * from north clockwise) that is not road, holds no object or piece, has ground within one level
 * of the gate's and lies outside the ring of walls, and whose half-turn twin near castle 1's gate
 * is free the same way.
 */
function placeSmelters(g) {
  const { W, H, world } = g;
  const c = world.castles[0];
  const gz = world.top[c.gateY * W + c.gateX];
  const free = (x, y, cx, cy) => {
    if (!inside(g, x, y, EDGE_MARGIN)) return false;
    const t = y * W + x;
    if ((world.flags[t] & FLAG_PATH) || world.objectAtTile[t] !== -1 || world.pieces.head[t] !== -1) return false;
    if (Math.abs(world.top[t] - gz) > 1) return false;
    // Outside the ring of walls (castle (cx, cy) has its ring turned with it).
    const dx = x - cx, dy = y - cy;
    const ring = cx === c.x
      ? dx >= RING_WEST && dx <= RING_EAST && dy >= RING_NORTH && dy <= RING_SOUTH
      : -dx >= RING_WEST && -dx <= RING_EAST && -dy >= RING_NORTH && -dy <= RING_SOUTH;
    return !ring;
  };
  const c1 = world.castles[1];
  for (let r = 2; r <= 5; r++) {
    for (let k = 0; k < 8 * r; k++) {
      // Place k of ring r, clockwise from straight north.
      let dx, dy;
      if (k <= r) { dx = k; dy = -r; }
      else if (k <= 3 * r) { dx = r; dy = k - 2 * r; }
      else if (k <= 5 * r) { dx = 4 * r - k; dy = r; }
      else if (k <= 7 * r) { dx = -r; dy = 6 * r - k; }
      else { dx = k - 8 * r; dy = -r; }
      const x = c.gateX + dx, y = c.gateY + dy;
      if (!free(x, y, c.x, c.y) || !free(W - 1 - x, H - 1 - y, c1.x, c1.y)) continue;
      addObject(world, OBJ_SMELTER, x, y, 0, c.owner, BUILD_SMELTER);
      addObject(world, OBJ_SMELTER, W - 1 - x, H - 1 - y, 0, c1.owner, BUILD_SMELTER);
      return;
    }
  }
}
