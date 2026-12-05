// The world in memory: a grid of tiles, each with a column of LEVELS cells, one byte per cell.
// setCell is the one function that changes a cell after the map is generated. It keeps three
// things right on the way: world.top (the highest solid cell of every column, so walking and
// drawing never search a column), the chunk versions (so the drawing half knows what to
// rebuild), and a running checksum (so browsers can compare their states over the network).
//
// The checksum is a sum, in unsigned 32-bit arithmetic, of a hashed value per non-air cell and
// per object. A sum does not care about the order of changes, so it can be kept up to date by
// adding the new value and taking away the old one.

import {
  LEVELS, CHUNK, CHUNK_SHIFT, AIR, BEDROCK, MATERIALS, OBJECT_TYPES, MAX_PLAYERS, RESOURCES,
  DEFAULT_RULES, OBJ_SITE, OBJ_STORAGE, FLAG_PATH, PATH_WEAR, BUILDINGS,
} from './constants.js';
import { hash32, createRng } from './rng.js';
import { createWorkers, cloneWorkers } from './workers.js';
import { cloneScrolls } from './scrolls.js';
import { createPieces, createRuins, clonePieces, cloneRuins } from './piece-store.js';
import { createEngines, createShots, cloneEngines, cloneShots } from './engine-store.js';
import { createSightFields } from './sight.js';
import { createArcherShots, cloneArcherShots } from './archers.js';
import { createEventLog, cloneEventLog } from './events.js';

// Lookup tables built once from MATERIALS, so the per-cell functions read a byte instead of
// an object property.
const MATERIAL_COUNT = MATERIALS.length;
const SOLID = new Uint8Array(256);
for (let m = 0; m < MATERIAL_COUNT; m++) SOLID[m] = MATERIALS[m].solid ? 1 : 0;

const CHUNK_LAST = CHUNK - 1;
const RES_COUNT = RESOURCES.length;
const OBJECTS_START = 1024; // first capacity of the object arrays; they double when full

/** A new world: all air above a bedrock floor at z = 0. Sizes must be multiples of CHUNK. */
export function createWorld(width, height) {
  if (!(width > 0 && height > 0 && width % CHUNK === 0 && height % CHUNK === 0)) {
    throw new Error(`createWorld: sizes must be positive multiples of ${CHUNK}`);
  }
  if (width > 65535 || height > 65535) throw new Error('createWorld: map too large');
  const tiles = width * height;
  const chunksX = width / CHUNK, chunksY = height / CHUNK;
  const world = {
    width, height,
    cells: new Uint8Array(tiles * LEVELS),
    top: new Uint8Array(tiles),
    flags: new Uint8Array(tiles),
    chunksX, chunksY,
    chunkVersion: new Uint32Array(chunksX * chunksY),
    checksum: 0,
    objects: createObjects(OBJECTS_START),
    // Slot of the object standing on each tile, -1 for none: makes objectAt one read.
    objectAtTile: new Int32Array(tiles).fill(-1),
    castles: [],
    seed: 0,
    tick: 0,                   // ticks stepped so far (step.js)
    workers: createWorkers(),  // the workers' parallel arrays (workers.js)
    // What each player has discovered underground (known.js): one byte per cell, bit p for
    // player p; a version per chunk that goes up when a bit in it is newly set (for drawing);
    // and a running checksum of the known bytes (for stateChecksum).
    known: new Uint8Array(tiles * LEVELS),
    knownVersion: new Uint32Array(chunksX * chunksY),
    knownSum: 0,
    // The players' side (scrolls.js, commands.js): one stock counter per player per resource
    // (at p * RESOURCES.length + resource; a player's only store is his castle gate for now),
    // the scrolls, the next scroll id per player, the scroll each gate gives new workers (an id,
    // -1 for none) and the id the last accepted createScroll handed out.
    stock: new Int32Array(MAX_PLAYERS * RESOURCES.length),
    // Each player's stores, as [{ owner, x, y }]: the tiles where workers take from and put into
    // his stock. For now one per castle, its gate tile (mapgen adds them; see addStore). Storage
    // buildings will add more.
    stores: [],
    scrolls: [],
    nextScrollId: new Int32Array(MAX_PLAYERS).fill(1),
    gateScroll: new Int32Array(MAX_PLAYERS).fill(-1),
    lastScrollId: -1,
    // How often workers have crossed each tile's open surface (step.js); at PATH_WEAR the tile
    // becomes path. Cleared where a crater changes the ground.
    wear: new Uint8Array(tiles),
    // Set by whoever creates the match; workerCap 0 switches spawning off (step.js).
    rules: { ...DEFAULT_RULES, startStock: DEFAULT_RULES.startStock.slice() },
    // Milestone 4 (piece-store.js, pieces.js): the pieces castles are built of, with an index of
    // the pieces standing in each column, and the ruin records of broken starting pieces.
    pieces: createPieces(tiles),
    ruins: createRuins(),
    // Milestone 5a (conquest.js): 1 for a player whose castle is beaten (its keep fell or was
    // taken): its commands are refused, its gate lets nobody out, its workers stand. And the end
    // of the match: null while it runs, then { tick, winner } (winner: the player of the one
    // castle left unbeaten, -1 if none was).
    beaten: new Uint8Array(MAX_PLAYERS),
    over: null,
    // Milestone 5b (engine-store.js, engines.js): the siege weapons, the shots in flight, and the
    // world's own seeded generator (one 32-bit state), which draws each weapon's character and
    // each shot's scatter. mapgen seeds it from the map's seed.
    engines: createEngines(tiles),
    shots: createShots(),
    rng: createRng(0),
    // 0.1.01 (archers.js): each player's quiver (arrows left from the last wood his keep archers
    // took) and the ring of the archers' last shots, which the page reads for its effects.
    arrows: new Uint8Array(MAX_PLAYERS),
    archerShots: createArcherShots(),
    // 0.1.01 (events.js): the event log, the last EVENT_LOG_MAX events (never read by the rules,
    // not in the checksum).
    events: createEventLog(),
    // Milestone 6 (sight.js): what each player has seen on the surface and watches now (one
    // byte per tile, bit p for player p), a running checksum of the seen bits, a version per
    // chunk and player (for drawing), and scratch for the rebuilds.
    ...createSightFields(tiles, chunksX * chunksY),
    // When recording is true, every accepted command is appended as { tick, command }.
    recording: false,
    commandLog: [],
  };
  for (let t = 0; t < tiles; t++) world.cells[t * LEVELS] = BEDROCK;
  world.checksum = fullChecksum(world);
  return world;
}

function createObjects(capacity) {
  return {
    count: 0,            // slots in use, removed ones included: scan 0..count-1, skip type 0
    capacity,
    type: new Uint8Array(capacity),
    x: new Uint16Array(capacity),
    y: new Uint16Array(capacity),
    amount: new Uint16Array(capacity),
    variant: new Uint8Array(capacity),
    // Buildings only (types OBJ_SITE and up): the building kind (index in BUILDINGS), and for a
    // site the units of each resource delivered so far (RESOURCES.length per slot).
    kind: new Uint8Array(capacity),
    got: new Uint16Array(capacity * RES_COUNT),
    // Buildings only (milestone 5a): the health the Attack directive has taken off it so far; at
    // BUILDINGS[kind].health it is removed.
    damage: new Uint16Array(capacity),
    free: new Uint32Array(capacity), // removed slots waiting to be reused, used as a stack
    freeCount: 0,
  };
}

// The per-object arrays, by name, so growing and copying cannot forget one.
const OBJECT_FIELDS = ['type', 'x', 'y', 'amount', 'variant', 'kind', 'got', 'damage', 'free'];

/** Index of cell (x, y, z) in world.cells. A column is contiguous. */
export function cellIndex(world, x, y, z) {
  return (y * world.width + x) * LEVELS + z;
}

/** Material at (x, y, z). Outside the map sideways or below: BEDROCK. Above the top level: AIR. */
export function getCell(world, x, y, z) {
  if (z >= LEVELS) return AIR;
  if (x < 0 || y < 0 || z < 0 || x >= world.width || y >= world.height) return BEDROCK;
  return world.cells[(y * world.width + x) * LEVELS + z];
}

/** True for materials that hold things up (not air, not water). */
export function isSolid(material) {
  return SOLID[material] === 1;
}

/** The checksum share of one cell. Air counts as 0, so empty space costs nothing to sum. */
function mixCell(index, material) {
  return material === AIR ? 0 : hash32((Math.imul(index, 16) + material) | 0);
}

/** The checksum share of one object slot. */
function mixObject(objects, i) {
  let h = hash32((i + 0x0b7ec7) | 0);
  h = hash32(h ^ objects.type[i]);
  h = hash32(h ^ (objects.x[i] | (objects.y[i] << 16)));
  h = hash32(h ^ objects.amount[i]);
  h = hash32(h ^ objects.variant[i]);
  if (objects.type[i] < OBJ_SITE) return h;
  // A building: its kind and what has been delivered to it.
  h = hash32(h ^ objects.kind[i]);
  const base = i * RES_COUNT;
  for (let r = 0; r < RES_COUNT; r++) h = hash32((h + objects.got[base + r]) | 0);
  // Damage (milestone 5a) is mixed in only when there is some, so undamaged buildings keep the
  // checksum they had before.
  if (objects.damage[i] !== 0) h = hash32(h ^ (objects.damage[i] | 0x10000));
  return h;
}

/**
 * THE one function that changes a cell after generation. Ignores cells outside the map, unknown
 * materials and the bedrock floor at z = 0. Returns true if the cell changed.
 */
export function setCell(world, x, y, z, material) {
  const width = world.width;
  if (x < 0 || y < 0 || z <= 0 || x >= width || y >= world.height || z >= LEVELS) return false;
  if (material < 0 || material >= MATERIAL_COUNT) return false;
  const column = y * width + x;
  const index = column * LEVELS + z;
  const cells = world.cells;
  const old = cells[index];
  if (old === material) return false;
  cells[index] = material;
  world.checksum = (world.checksum + mixCell(index, material) - mixCell(index, old)) >>> 0;

  const top = world.top;
  if (SOLID[material] === 1) {
    if (z > top[column]) top[column] = z;
  } else if (z === top[column]) {
    // The top solid cell went: look down the column for the next one. Bedrock at z = 0 is
    // always there, so the search ends.
    let t = z - 1;
    const base = column * LEVELS;
    while (SOLID[cells[base + t]] === 0) t--;
    top[column] = t;
  }
  bumpChunksAround(world, x, y);
  // Pieces with a footprint tile in this column must look at their support again (pieces.js).
  const pc = world.pieces;
  for (let l = pc.head[column]; l !== -1; l = pc.linkNext[l]) {
    pc.dirty[pc.linkPiece[l]] = 1;
    pc.anyDirty = 1;
  }
  return true;
}

/**
 * Bumps the version of the chunk holding tile (x, y) and of every neighbouring chunk the tile
 * touches: a cell on a chunk edge changes which faces the neighbour must draw.
 */
function bumpChunksAround(world, x, y) {
  const versions = world.chunkVersion;
  const chunksX = world.chunksX;
  const cx = x >> CHUNK_SHIFT, cy = y >> CHUNK_SHIFT;
  const lx = x & CHUNK_LAST, ly = y & CHUNK_LAST;
  // -1, 0 or +1: which neighbour column/row of chunks the tile touches, if any.
  const sx = lx === 0 && cx > 0 ? -1 : lx === CHUNK_LAST && cx < chunksX - 1 ? 1 : 0;
  const sy = ly === 0 && cy > 0 ? -1 : ly === CHUNK_LAST && cy < world.chunksY - 1 ? 1 : 0;
  const c = cy * chunksX + cx;
  versions[c]++;
  if (sx !== 0) versions[c + sx]++;
  if (sy !== 0) {
    versions[c + sy * chunksX]++;
    if (sx !== 0) versions[c + sy * chunksX + sx]++;
  }
}

/** Bumps only the chunk holding tile (x, y): for objects, which do not change cell faces. */
function bumpChunk(world, x, y) {
  world.chunkVersion[(y >> CHUNK_SHIFT) * world.chunksX + (x >> CHUNK_SHIFT)]++;
}

/**
 * After a generator wrote world.cells directly: rebuilds world.top and the checksum and bumps
 * every chunk version, so the drawing half rebuilds everything.
 */
export function finishBulk(world) {
  const cells = world.cells, top = world.top;
  const tiles = world.width * world.height;
  for (let column = 0; column < tiles; column++) {
    const base = column * LEVELS;
    cells[base] = BEDROCK; // the floor is not optional
    let t = LEVELS - 1;
    while (SOLID[cells[base + t]] === 0) t--;
    top[column] = t;
  }
  world.checksum = fullChecksum(world);
  const versions = world.chunkVersion;
  for (let c = 0; c < versions.length; c++) versions[c]++;
}

/** Recomputes the checksum from scratch: every non-air cell and every object. */
export function fullChecksum(world) {
  const cells = world.cells;
  let sum = 0;
  for (let i = 0, n = cells.length; i < n; i++) {
    const m = cells[i];
    if (m !== AIR) sum = (sum + mixCell(i, m)) >>> 0;
  }
  const objects = world.objects;
  for (let i = 0; i < objects.count; i++) {
    if (objects.type[i] !== 0) sum = (sum + mixObject(objects, i)) >>> 0;
  }
  return sum;
}

// ---------------------------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------------------------

/**
 * Puts an object on tile (x, y). amount defaults to the type's fresh amount. Returns the slot,
 * or -1 if the tile is outside the map or already holds an object.
 */
export function addObject(world, type, x, y, amount, variant = 0, kind = 0) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return -1;
  if (!(type > 0 && type < OBJECT_TYPES.length)) return -1;
  const tile = y * world.width + x;
  if (world.objectAtTile[tile] !== -1) return -1;
  let objects = world.objects;
  let i;
  if (objects.freeCount > 0) {
    i = objects.free[--objects.freeCount];
  } else {
    if (objects.count === objects.capacity) objects = growObjects(world);
    i = objects.count++;
  }
  objects.type[i] = type;
  objects.x[i] = x;
  objects.y[i] = y;
  objects.amount[i] = amount === undefined ? OBJECT_TYPES[type].amount : amount;
  objects.variant[i] = variant;
  objects.kind[i] = kind;
  objects.got.fill(0, i * RES_COUNT, (i + 1) * RES_COUNT);
  objects.damage[i] = 0;
  world.objectAtTile[tile] = i;
  world.checksum = (world.checksum + mixObject(objects, i)) >>> 0;
  bumpChunk(world, x, y);
  return i;
}

/** Removes the object in slot i. Returns true if there was one. */
export function removeObject(world, i) {
  const objects = world.objects;
  if (i < 0 || i >= objects.count || objects.type[i] === 0) return false;
  world.checksum = (world.checksum - mixObject(objects, i)) >>> 0;
  const x = objects.x[i], y = objects.y[i];
  // A destroyed storage hut stops being a store (what was delivered to a site is simply lost).
  if (objects.type[i] === OBJ_STORAGE) removeStore(world, objects.variant[i], x, y);
  objects.type[i] = 0;
  objects.amount[i] = 0;
  objects.variant[i] = 0;
  objects.kind[i] = 0;
  objects.got.fill(0, i * RES_COUNT, (i + 1) * RES_COUNT);
  objects.damage[i] = 0;
  world.objectAtTile[y * world.width + x] = -1;
  objects.free[objects.freeCount++] = i;
  bumpChunk(world, x, y);
  return true;
}

/** Changes how much resource the object in slot i holds. Returns true if it changed. */
export function setObjectAmount(world, i, amount) {
  const objects = world.objects;
  if (i < 0 || i >= objects.count || objects.type[i] === 0 || objects.amount[i] === amount) {
    return false;
  }
  world.checksum = (world.checksum - mixObject(objects, i)) >>> 0;
  objects.amount[i] = amount;
  world.checksum = (world.checksum + mixObject(objects, i)) >>> 0;
  bumpChunk(world, objects.x[i], objects.y[i]);
  return true;
}

/**
 * Turns the object in slot i into another type (a used-up tree becomes a stump), keeping its
 * place, amount and variant. Returns true if it changed.
 */
export function setObjectType(world, i, type) {
  const objects = world.objects;
  if (i < 0 || i >= objects.count || objects.type[i] === 0 || objects.type[i] === type) return false;
  if (!(type > 0 && type < OBJECT_TYPES.length)) return false;
  world.checksum = (world.checksum - mixObject(objects, i)) >>> 0;
  objects.type[i] = type;
  world.checksum = (world.checksum + mixObject(objects, i)) >>> 0;
  bumpChunk(world, objects.x[i], objects.y[i]);
  return true;
}

/**
 * Sets how many units of resource `res` have been delivered to the building site in slot i.
 * Returns true if it changed.
 */
export function setObjectGot(world, i, res, units) {
  const objects = world.objects;
  if (i < 0 || i >= objects.count || objects.type[i] === 0) return false;
  const k = i * RES_COUNT + res;
  if (objects.got[k] === units) return false;
  world.checksum = (world.checksum - mixObject(objects, i)) >>> 0;
  objects.got[k] = units;
  world.checksum = (world.checksum + mixObject(objects, i)) >>> 0;
  return true;
}

/**
 * The building or building site in slot i takes `amount` damage (the Attack directive). At its
 * kind's health (BUILDINGS[kind].health) it is removed, as a blast would remove it (a storage hut
 * stops being a store; what was delivered is lost). Returns true if it was removed.
 */
export function damageObject(world, i, amount) {
  const objects = world.objects;
  if (i < 0 || i >= objects.count || objects.type[i] < OBJ_SITE || amount <= 0) return false;
  const health = BUILDINGS[objects.kind[i]].health;
  const taken = objects.damage[i] + amount;
  if (taken >= health) return removeObject(world, i);
  world.checksum = (world.checksum - mixObject(objects, i)) >>> 0;
  objects.damage[i] = taken;
  world.checksum = (world.checksum + mixObject(objects, i)) >>> 0;
  return false;
}

// Economy that lasts (2026-12-05): objects that grow back (OBJECT_TYPES' regrow). REGROW_TICKS by
// type; REGROW_EVERY, the greatest common divisor of them, is how often regrowObjects looks.
const REGROW_TICKS = Uint16Array.from(OBJECT_TYPES, (t) => t.regrow | 0);
const FRESH_AMOUNT = Uint16Array.from(OBJECT_TYPES, (t) => t.amount | 0);
const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
export const REGROW_EVERY = OBJECT_TYPES.reduce((g, t) => (t.regrow > 0 ? gcd(g, t.regrow) : g), 0) || 65535;

/**
 * Every object whose type regrows and whose regrow period divides the world's tick grows one unit,
 * up to its fresh amount (called by stepWorld when the tick is a multiple of REGROW_EVERY). Its
 * chunk's version goes up only when it goes from empty to one unit (that is when its look may
 * change). Creates nothing.
 */
export function regrowObjects(world) {
  const objects = world.objects, tick = world.tick;
  for (let i = 0; i < objects.count; i++) {
    const t = objects.type[i], every = REGROW_TICKS[t];
    if (every === 0 || tick % every !== 0 || objects.amount[i] >= FRESH_AMOUNT[t]) continue;
    world.checksum = (world.checksum - mixObject(objects, i)) >>> 0;
    objects.amount[i]++;
    world.checksum = (world.checksum + mixObject(objects, i)) >>> 0;
    if (objects.amount[i] === 1) bumpChunk(world, objects.x[i], objects.y[i]);
  }
}

/** Makes tile (x, y) a store of player `owner` (where his workers take and drop loads). */
export function addStore(world, owner, x, y) {
  world.stores.push({ owner, x, y });
}

/**
 * Takes player `owner`'s store at tile (x, y) off the list. Moves the later entries down
 * rather than splicing, so it creates nothing.
 */
export function removeStore(world, owner, x, y) {
  const stores = world.stores;
  for (let k = 0; k < stores.length; k++) {
    const s = stores[k];
    if (s.owner !== owner || s.x !== x || s.y !== y) continue;
    for (let j = k + 1; j < stores.length; j++) stores[j - 1] = stores[j];
    stores.pop();
    return true;
  }
  return false;
}

/**
 * A worker arrived on the open surface of tile (x, y): its wear goes up by one, and at
 * PATH_WEAR the tile becomes path (redrawn: its chunk's version goes up). Road already: nothing.
 */
export function wearTile(world, x, y) {
  const t = y * world.width + x;
  if ((world.flags[t] & FLAG_PATH) !== 0) return;
  const w = world.wear[t] + 1;
  world.wear[t] = w;
  if (w >= PATH_WEAR) {
    world.flags[t] |= FLAG_PATH;
    bumpChunk(world, x, y);
  }
}

/** The ground of tile (x, y) was changed by a crater: it is no longer path, and its wear is gone. */
export function clearPath(world, x, y) {
  const t = y * world.width + x;
  world.wear[t] = 0;
  if ((world.flags[t] & FLAG_PATH) !== 0) {
    world.flags[t] &= ~FLAG_PATH;
    bumpChunk(world, x, y);
  }
}

/** Slot of the object on tile (x, y), or -1 for none (or outside the map). */
export function objectAt(world, x, y) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return -1;
  return world.objectAtTile[y * world.width + x];
}

/** Doubles the object arrays. Rare (only when more objects exist than ever before). */
function growObjects(world) {
  const old = world.objects;
  const grown = createObjects(old.capacity * 2);
  grown.count = old.count;
  grown.freeCount = old.freeCount;
  for (const f of OBJECT_FIELDS) grown[f].set(old[f]);
  world.objects = grown;
  return grown;
}

/** A full independent copy of a world (for tests, and later for saves and replays). */
export function cloneWorld(world) {
  const o = world.objects;
  const objects = createObjects(o.capacity);
  objects.count = o.count;
  objects.freeCount = o.freeCount;
  for (const f of OBJECT_FIELDS) objects[f].set(o[f]);
  return {
    ...world,
    cells: world.cells.slice(),
    top: world.top.slice(),
    flags: world.flags.slice(),
    chunkVersion: world.chunkVersion.slice(),
    objects,
    objectAtTile: world.objectAtTile.slice(),
    workers: cloneWorkers(world.workers),
    known: world.known.slice(),
    knownVersion: world.knownVersion.slice(),
    castles: world.castles.map((c) => ({ ...c })),
    mapInfo: world.mapInfo ? { ...world.mapInfo } : undefined,
    stock: world.stock.slice(),
    stores: world.stores.map((s) => ({ ...s })),
    scrolls: cloneScrolls(world.scrolls),
    nextScrollId: world.nextScrollId.slice(),
    gateScroll: world.gateScroll.slice(),
    wear: world.wear.slice(),
    pieces: clonePieces(world.pieces),
    ruins: cloneRuins(world.ruins),
    beaten: world.beaten.slice(),
    engines: cloneEngines(world.engines),
    shots: cloneShots(world.shots),
    rng: world.rng.slice(),
    arrows: world.arrows.slice(),
    archerShots: cloneArcherShots(world.archerShots),
    events: world.events ? cloneEventLog(world.events) : createEventLog(),
    // Sight (seenSum and sightOn come with the spread; the scratch arrays may be shared).
    seen: world.seen.slice(),
    watch: world.watch.slice(),
    sightVersion: world.sightVersion.slice(),
    over: world.over ? { ...world.over } : null,
    rules: { ...world.rules, startStock: world.rules.startStock ? world.rules.startStock.slice() : undefined },
    // Log entries are never changed once written, so the copy may share them.
    commandLog: world.commandLog.slice(),
  };
}
