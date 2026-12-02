// Pieces and ruins in memory (milestone 4). The rules that act on them are in pieces.js; this file
// only stores them, so that world.js (which marks pieces when a cell under them changes) and the
// rules can both use it without importing each other.
//
// world.pieces holds the pieces as parallel typed arrays, one slot per piece, slots of removed
// pieces reused (like workers and objects). A piece is an upright box: the tile (x, y) and level
// z of its lowest north-west corner, its size sx (east-west) by sy (north-south) by sz (levels).
// state: P_STANDING (its cells are filled with its material), P_FALLING (it has left its cells
// and drops one level a tick as one block), P_NONE (a free slot).
//
// The column index: which pieces have a footprint tile in each column, so pieceAtCell and the
// "something changed under me" mark cost a read or two. head[tile] is the first link of the
// tile's list (-1: none); a link is (linkPiece, linkNext). Links live in a pool that grows rarely.
// A piece keeps its links while it falls (its footprint does not change).
//
// world.ruins holds the ruin records: a broken piece of a castle's starting set, remembered so it
// can be rebuilt (Rebuild damage). Slots reused; used[slot] 0 marks a free one.

import { LEVELS } from './constants.js';
import { hash32 } from './rng.js';

export const P_NONE = 0, P_STANDING = 1, P_FALLING = 2;
/** pieces.castle of a piece that belongs to no castle's starting set (it leaves no ruin). */
export const NO_CASTLE = 255;

const PIECES_START = 64;
const LINKS_START = 512;
const RUINS_START = 16;

// The per-slot arrays, by name, so growing and copying cannot forget one.
const PIECE_FIELDS = ['kind', 'owner', 'x', 'y', 'z', 'sx', 'sy', 'sz', 'material', 'health',
  'full', 'state', 'fallen', 'drop', 'castle', 'dirty', 'free'];
const LINK_FIELDS = ['linkPiece', 'linkNext', 'linkFree'];
const RUIN_FIELDS = ['used', 'kind', 'owner', 'castle', 'x', 'y', 'z', 'sx', 'sy', 'sz', 'got', 'free'];

function pieceArrays(capacity) {
  return {
    kind: new Uint8Array(capacity),     // index in PIECES
    owner: new Uint8Array(capacity),    // player
    x: new Uint16Array(capacity),       // lowest north-west corner: tile and level
    y: new Uint16Array(capacity),
    z: new Uint8Array(capacity),
    sx: new Uint8Array(capacity),       // size east-west, north-south (as built, turned or not)
    sy: new Uint8Array(capacity),
    sz: new Uint8Array(capacity),       // height in levels
    material: new Uint8Array(capacity), // the resource it is made of (RES_WOOD or RES_STONE)
    health: new Int32Array(capacity),
    full: new Int32Array(capacity),     // its normal full health
    state: new Uint8Array(capacity),    // P_NONE, P_STANDING, P_FALLING
    fallen: new Uint8Array(capacity),   // falling: levels dropped so far
    drop: new Uint8Array(capacity),     // falling: levels dropped in the last tick (0 or 1), to glide it
    castle: new Uint8Array(capacity),   // index in world.castles of the starting set it belongs to, or NO_CASTLE
    dirty: new Uint8Array(capacity),    // 1: a cell in one of its columns changed; check its support
    free: new Uint32Array(capacity),    // freed slots waiting to be reused, used as a stack
  };
}

/** An empty piece store for a map of `tiles` tiles. */
export function createPieces(tiles) {
  const pc = {
    count: 0,            // highest slot in use + 1 (scan 0..count-1, skip P_NONE)
    used: 0,             // slots ever handed out
    capacity: PIECES_START,
    freeCount: 0,
    anyDirty: 0,         // 1: some piece is marked dirty
    head: new Int32Array(tiles).fill(-1),
    linkCapacity: LINKS_START,
    linkUsed: 0,
    linkFreeCount: 0,
    linkPiece: new Int32Array(LINKS_START),
    linkNext: new Int32Array(LINKS_START),
    linkFree: new Int32Array(LINKS_START),
  };
  Object.assign(pc, pieceArrays(PIECES_START));
  return pc;
}

/** An empty ruin store. */
export function createRuins() {
  return { count: 0, capacity: RUINS_START, freeCount: 0, ...ruinArrays(RUINS_START) };
}

function ruinArrays(capacity) {
  return {
    used: new Uint8Array(capacity),   // 1: a ruin record; 0: a free slot
    kind: new Uint8Array(capacity),   // the piece it was (index in PIECES)
    owner: new Uint8Array(capacity),
    castle: new Uint8Array(capacity), // index in world.castles
    x: new Uint16Array(capacity),     // where the piece stood: the same box it had
    y: new Uint16Array(capacity),
    z: new Uint8Array(capacity),
    sx: new Uint8Array(capacity),
    sy: new Uint8Array(capacity),
    sz: new Uint8Array(capacity),
    got: new Uint16Array(capacity),   // units of its material delivered toward rebuilding it
    free: new Uint32Array(capacity),
  };
}

function grown(old, capacity, fields, make) {
  const fresh = make(capacity);
  for (const f of fields) fresh[f].set(old[f]);
  return fresh;
}

/** A free piece slot (the store grows if it must: rare). */
export function takePieceSlot(pc) {
  if (pc.freeCount > 0) {
    const s = pc.free[--pc.freeCount];
    if (s >= pc.count) pc.count = s + 1;
    return s;
  }
  if (pc.used === pc.capacity) {
    Object.assign(pc, grown(pc, pc.capacity * 2, PIECE_FIELDS, pieceArrays));
    pc.capacity *= 2;
  }
  const s = pc.used++;
  pc.count = s + 1;
  return s;
}

/** Gives slot s back (its state must already be P_NONE). */
export function releasePieceSlot(pc, s) {
  pc.free[pc.freeCount++] = s;
  if (s === pc.count - 1) {
    let c = s;
    while (c > 0 && pc.state[c - 1] === P_NONE) c--;
    pc.count = c;
  }
}

/** Adds piece s to the list of column `tile`. */
export function linkPiece(pc, tile, s) {
  let l;
  if (pc.linkFreeCount > 0) l = pc.linkFree[--pc.linkFreeCount];
  else {
    if (pc.linkUsed === pc.linkCapacity) {
      const cap = pc.linkCapacity * 2;
      const a = new Int32Array(cap), b = new Int32Array(cap), c = new Int32Array(cap);
      a.set(pc.linkPiece); b.set(pc.linkNext); c.set(pc.linkFree);
      pc.linkPiece = a; pc.linkNext = b; pc.linkFree = c;
      pc.linkCapacity = cap;
    }
    l = pc.linkUsed++;
  }
  pc.linkPiece[l] = s;
  pc.linkNext[l] = pc.head[tile];
  pc.head[tile] = l;
}

/** Takes piece s off the list of column `tile`. */
export function unlinkPiece(pc, tile, s) {
  let prev = -1;
  for (let l = pc.head[tile]; l !== -1; l = pc.linkNext[l]) {
    if (pc.linkPiece[l] !== s) { prev = l; continue; }
    if (prev === -1) pc.head[tile] = pc.linkNext[l];
    else pc.linkNext[prev] = pc.linkNext[l];
    pc.linkPiece[l] = -1;
    pc.linkNext[l] = -1;
    pc.linkFree[pc.linkFreeCount++] = l;
    return;
  }
}

/**
 * The standing piece whose box holds level z of column `column` (y * width + x), or -1. Falling
 * pieces have no cells and are not found.
 */
export function pieceAtColumn(pc, column, z) {
  for (let l = pc.head[column]; l !== -1; l = pc.linkNext[l]) {
    const s = pc.linkPiece[l];
    if (pc.state[s] === P_STANDING && z >= pc.z[s] && z < pc.z[s] + pc.sz[s]) return s;
  }
  return -1;
}

/**
 * Does the door cell at index `b + z` (b: a column's level 0 in world.cells) stop a worker of
 * player `owner`? Only its owner's workers pass. A door cell with no piece found (cannot happen
 * in a consistent world) stops everybody.
 */
export function doorBlocks(world, b, z, owner) {
  const s = pieceAtColumn(world.pieces, (b / LEVELS) | 0, z);
  return s < 0 || world.pieces.owner[s] !== owner;
}

/** A free ruin slot (the store grows if it must: rare). */
export function takeRuinSlot(ru) {
  if (ru.freeCount > 0) return ru.free[--ru.freeCount];
  if (ru.count === ru.capacity) {
    Object.assign(ru, grown(ru, ru.capacity * 2, RUIN_FIELDS, ruinArrays));
    ru.capacity *= 2;
  }
  return ru.count++;
}

export function releaseRuinSlot(ru, r) {
  ru.used[r] = 0;
  ru.kind[r] = 0; ru.owner[r] = 0; ru.castle[r] = 0;
  ru.x[r] = 0; ru.y[r] = 0; ru.z[r] = 0; ru.sx[r] = 0; ru.sy[r] = 0; ru.sz[r] = 0; ru.got[r] = 0;
  ru.free[ru.freeCount++] = r;
}

/** Full independent copies (for cloneWorld). */
export function clonePieces(pc) {
  const copy = {
    count: pc.count, used: pc.used, capacity: pc.capacity, freeCount: pc.freeCount, anyDirty: pc.anyDirty,
    head: pc.head.slice(),
    linkCapacity: pc.linkCapacity, linkUsed: pc.linkUsed, linkFreeCount: pc.linkFreeCount,
    linkPiece: pc.linkPiece.slice(), linkNext: pc.linkNext.slice(), linkFree: pc.linkFree.slice(),
  };
  for (const f of PIECE_FIELDS) copy[f] = pc[f].slice();
  return copy;
}

export function cloneRuins(ru) {
  const copy = { count: ru.count, capacity: ru.capacity, freeCount: ru.freeCount };
  for (const f of RUIN_FIELDS) copy[f] = ru[f].slice();
  return copy;
}

/**
 * Checksum share of the pieces and the ruins: every field of every live slot, the order free
 * slots will be reused in, and the dirty marks (they decide when a support check runs).
 */
export function piecesChecksum(world) {
  const pc = world.pieces;
  let h = hash32((0x91ece5 + pc.count + Math.imul(pc.used, 65536)) | 0);
  for (let s = 0; s < pc.count; s++) {
    if (pc.state[s] === P_NONE) continue;
    h = hash32(h ^ (s | (pc.kind[s] << 16) | (pc.owner[s] << 24)));
    h = hash32(h ^ (pc.x[s] | (pc.y[s] << 16)));
    h = hash32(h ^ (pc.z[s] | (pc.sx[s] << 8) | (pc.sy[s] << 16) | (pc.sz[s] << 24)));
    h = hash32(h ^ (pc.material[s] | (pc.state[s] << 8) | (pc.fallen[s] << 16) | (pc.drop[s] << 24)));
    h = hash32((h + pc.health[s]) | 0);
    h = hash32((h + pc.full[s]) | 0);
    h = hash32(h ^ (pc.castle[s] | (pc.dirty[s] << 8)));
  }
  for (let k = 0; k < pc.freeCount; k++) h = hash32((h + pc.free[k]) | 0);
  const ru = world.ruins;
  h = hash32((h + ru.count) | 0);
  for (let r = 0; r < ru.count; r++) {
    if (ru.used[r] === 0) continue;
    h = hash32(h ^ (r | (ru.kind[r] << 16) | (ru.owner[r] << 24)));
    h = hash32(h ^ (ru.x[r] | (ru.y[r] << 16)));
    h = hash32(h ^ (ru.z[r] | (ru.sx[r] << 8) | (ru.sy[r] << 16) | (ru.sz[r] << 24)));
    h = hash32(h ^ (ru.castle[r] | (ru.got[r] << 8)));
  }
  for (let k = 0; k < ru.freeCount; k++) h = hash32((h + ru.free[k]) | 0);
  return h;
}
