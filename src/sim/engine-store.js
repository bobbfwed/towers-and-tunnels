// Siege weapons and the shots they fire, in memory (milestone 5b). The rules are in engines.js;
// this file only stores them (and removes or damages a weapon), so that blast.js can damage
// weapons without importing the rules that fire shots through it.
//
// world.engines: parallel typed arrays, one slot per weapon (sites included), slots of removed
// weapons reused (a free stack); the arrays double only when more weapons exist than ever before.
// atTile[y * width + x] is the weapon standing on each tile, -1 for none (one per tile; a weapon
// does not block walking and may share its tile with an object).
//
// world.shots: one slot per shot in flight, the same way.
//
// Whole numbers only.

import { RESOURCES, ENGINES, EV_ENGINE_GONE, WHY_NONE, WHY_BLOWS } from './constants.js';
import { logEvent } from './events.js';
import { hash32 } from './rng.js';

export const ENGINE_NONE = 0, ENGINE_SITE = 1, ENGINE_READY = 2;
export const SHOT_NONE = 0, SHOT_FLYING = 1;

const RES_COUNT = RESOURCES.length;
const ENGINES_START = 16;
const SHOTS_START = 32;
const ENGINE_HEALTH = Uint16Array.from(ENGINES, (e) => e.health);

const ENGINE_FIELDS = ['state', 'kind', 'owner', 'x', 'y', 'got', 'damage', 'dir', 'deg', 'strength',
  'setTick', 'factor', 'error', 'shot', 'pots', 'shotsLeft', 'reload', 'crew', 'fired', 'lastX',
  'lastY', 'lastZ', 'lastTick', 'gen', 'free'];
const SHOT_FIELDS = ['state', 'owner', 'engine', 'engineGen', 'ammo', 'radius', 'hit', 'x0', 'y0', 'z0',
  'sin', 'cos', 'dist', 'span', 'arch', 't', 'x', 'y', 'z', 'px', 'py', 'pz', 'free'];

function engineArrays(capacity) {
  return {
    state: new Uint8Array(capacity),    // ENGINE_NONE, ENGINE_SITE (being assembled), ENGINE_READY
    kind: new Uint8Array(capacity),     // index in ENGINES
    owner: new Uint8Array(capacity),
    x: new Uint16Array(capacity),       // the tile it stands on
    y: new Uint16Array(capacity),
    got: new Uint16Array(capacity * RES_COUNT), // a site: units delivered, by resource
    damage: new Uint16Array(capacity),  // health taken off it so far (Attack, blasts)
    // Its three settings, which only a runner changes (Carry orders): a compass direction 0..7,
    // degrees left (negative) or right of it, a strength 1..100; and the tick they last changed.
    dir: new Uint8Array(capacity),
    deg: new Int8Array(capacity),
    strength: new Uint8Array(capacity),
    setTick: new Int32Array(capacity),
    // ITS SECRET CHARACTER, fixed when its assembly is finished: a strength factor in percent
    // (ENGINE_FACTOR_MIN..MAX) and an angle error in degrees (-ENGINE_ERROR_MAX..+). Part of the
    // state and the checksum, but never given to the interface: the player must find them out by
    // watching where the shots land. No function in roster.js reads them.
    factor: new Uint8Array(capacity),
    error: new Int8Array(capacity),
    shot: new Uint8Array(capacity),     // plain shot held (0..ENGINE_AMMO_MAX)
    pots: new Uint8Array(capacity),     // fire pots held
    shotsLeft: new Uint16Array(capacity), // shots before it is worn out
    reload: new Uint16Array(capacity),  // ticks until it may fire again
    crew: new Uint8Array(capacity),     // workers serving it now (counted every tick)
    fired: new Uint16Array(capacity),   // shots it has fired
    // Where its last shot landed (the cell hit) and when; -1 before any landed.
    lastX: new Int32Array(capacity).fill(-1),
    lastY: new Int32Array(capacity).fill(-1),
    lastZ: new Int32Array(capacity).fill(-1),
    lastTick: new Int32Array(capacity).fill(-1),
    gen: new Uint16Array(capacity),     // goes up when the slot is freed (a shot names its weapon by slot and gen)
    free: new Uint32Array(capacity),
  };
}

function shotArrays(capacity) {
  return {
    state: new Uint8Array(capacity),    // SHOT_NONE, SHOT_FLYING
    owner: new Uint8Array(capacity),
    engine: new Int32Array(capacity),   // the weapon that fired it (slot) and that slot's gen then
    engineGen: new Uint16Array(capacity),
    ammo: new Uint8Array(capacity),     // index in AMMUNITION
    radius: new Uint8Array(capacity),   // the blast it makes where it hits
    // What it does to the castle piece it hits directly, if stone (wood: PIECE_HIT_WOOD_PCT percent
    // of it), instead of the blast's damage (balance of 2026-12-04: its weapon's pieceHit times its
    // ammunition's pieceHitPct / 100).
    hit: new Uint16Array(capacity),
    // The line: start (in 1/SHOT_FP of a tile and of a level), its direction (SINE values of the
    // angle and of the angle + 90), its distance (1/SHOT_FP tile), the ticks it takes (span), the
    // arch's height (1/SHOT_FP level) and the ticks flown.
    x0: new Int32Array(capacity),
    y0: new Int32Array(capacity),
    z0: new Int32Array(capacity),
    sin: new Int16Array(capacity),
    cos: new Int16Array(capacity),
    dist: new Int32Array(capacity),
    span: new Uint16Array(capacity),
    arch: new Int32Array(capacity),
    t: new Uint16Array(capacity),
    // Where it is now and where it was a tick ago (1/SHOT_FP), for drawing it gliding.
    x: new Int32Array(capacity),
    y: new Int32Array(capacity),
    z: new Int32Array(capacity),
    px: new Int32Array(capacity),
    py: new Int32Array(capacity),
    pz: new Int32Array(capacity),
    free: new Uint32Array(capacity),
  };
}

/** An empty weapon store for a map of `tiles` tiles. */
export function createEngines(tiles) {
  return {
    count: 0, used: 0, capacity: ENGINES_START, freeCount: 0,
    atTile: new Int32Array(tiles).fill(-1),
    ...engineArrays(ENGINES_START),
  };
}

/** An empty store of shots. */
export function createShots() {
  return { count: 0, used: 0, capacity: SHOTS_START, freeCount: 0, ...shotArrays(SHOTS_START) };
}

function grow(store, fields, make) {
  const fresh = make(store.capacity * 2);
  for (const f of fields) fresh[f].set(store[f]);
  Object.assign(store, fresh);
  store.capacity *= 2;
}

/** A free slot (the store grows if it must: rare). */
function takeSlot(store, fields, make) {
  if (store.freeCount > 0) {
    const s = store.free[--store.freeCount];
    if (s >= store.count) store.count = s + 1;
    return s;
  }
  if (store.used === store.capacity) grow(store, fields, make);
  const s = store.used++;
  store.count = s + 1;
  return s;
}

function releaseSlot(store, s) {
  store.free[store.freeCount++] = s;
  if (s === store.count - 1) {
    let c = s;
    while (c > 0 && store.state[c - 1] === 0) c--;
    store.count = c;
  }
}

export function takeEngineSlot(en) { return takeSlot(en, ENGINE_FIELDS, engineArrays); }
export function takeShotSlot(sh) { return takeSlot(sh, SHOT_FIELDS, shotArrays); }

/** Shot s is gone. */
export function releaseShot(sh, s) {
  for (let k = 0; k < SHOT_FIELDS.length; k++) if (SHOT_FIELDS[k] !== 'free') sh[SHOT_FIELDS[k]][s] = 0;
  releaseSlot(sh, s);
}

/** The weapon (or site) standing on tile (x, y), or -1. */
export function engineAt(world, x, y) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return -1;
  return world.engines.atTile[y * world.width + x];
}

/** The health weapon e has left. */
export function engineHealth(world, e) {
  const en = world.engines;
  return ENGINE_HEALTH[en.kind[e]] - en.damage[e];
}

/**
 * Weapon e is gone (worn out, broken, blasted away): its tile is free, its crew stands down,
 * its slot is freed under a new generation. Returns true if there was one.
 */
export function removeEngine(world, e, why = WHY_NONE) {
  const en = world.engines;
  if (e < 0 || e >= en.count || en.state[e] === ENGINE_NONE) return false;
  logEvent(world, EV_ENGINE_GONE, why, -1, en.owner[e], en.x[e], en.y[e], e, en.kind[e]);
  en.atTile[en.y[e] * world.width + en.x[e]] = -1;
  const ws = world.workers;
  // Its crew learn it is gone (CREW_GONE, -2): their Fire step ends.
  for (let i = 0; i < ws.count; i++) if (ws.crewOf[i] === e) ws.crewOf[i] = -2;
  for (let k = 0; k < ENGINE_FIELDS.length; k++) {
    const f = ENGINE_FIELDS[k];
    if (f === 'gen' || f === 'free') continue;
    if (f === 'got') en.got.fill(0, e * RES_COUNT, (e + 1) * RES_COUNT);
    else en[f][e] = f === 'lastX' || f === 'lastY' || f === 'lastZ' || f === 'lastTick' ? -1 : 0;
  }
  en.gen[e] = (en.gen[e] + 1) & 0xffff;
  releaseSlot(en, e);
  return true;
}

/** Weapon e takes `amount` damage; at its kind's health it is removed. Returns true if removed. */
export function damageEngine(world, e, amount, why = WHY_BLOWS) {
  const en = world.engines;
  if (e < 0 || e >= en.count || en.state[e] === ENGINE_NONE || amount <= 0) return false;
  const taken = en.damage[e] + amount;
  if (taken >= ENGINE_HEALTH[en.kind[e]]) return removeEngine(world, e, why);
  en.damage[e] = taken;
  return false;
}

/** Full independent copies (for cloneWorld). */
export function cloneEngines(en) {
  const copy = { count: en.count, used: en.used, capacity: en.capacity, freeCount: en.freeCount, atTile: en.atTile.slice() };
  for (const f of ENGINE_FIELDS) copy[f] = en[f].slice();
  return copy;
}

export function cloneShots(sh) {
  const copy = { count: sh.count, used: sh.used, capacity: sh.capacity, freeCount: sh.freeCount };
  for (const f of SHOT_FIELDS) copy[f] = sh[f].slice();
  return copy;
}

/**
 * Checksum share of the weapons and the shots: every field of every live slot (the secret
 * character included), the generations, and the order free slots will be reused in.
 */
export function enginesChecksum(world) {
  const en = world.engines;
  let h = hash32((0xe461e5 + en.count + Math.imul(en.used, 65536)) | 0);
  for (let e = 0; e < en.used; e++) h = hash32((h + en.gen[e]) | 0);
  for (let e = 0; e < en.count; e++) {
    if (en.state[e] === ENGINE_NONE) continue;
    h = hash32(h ^ (e | (en.state[e] << 16) | (en.kind[e] << 20) | (en.owner[e] << 24)));
    h = hash32(h ^ (en.x[e] | (en.y[e] << 16)));
    for (let r = 0; r < RES_COUNT; r++) h = hash32((h + en.got[e * RES_COUNT + r]) | 0);
    h = hash32(h ^ (en.damage[e] | (en.dir[e] << 16) | ((en.deg[e] & 0xff) << 24)));
    h = hash32(h ^ (en.strength[e] | (en.factor[e] << 8) | ((en.error[e] & 0xff) << 16)));
    h = hash32((h + en.setTick[e]) | 0);
    h = hash32(h ^ (en.shot[e] | (en.pots[e] << 8) | (en.crew[e] << 16)));
    h = hash32(h ^ (en.shotsLeft[e] | (en.reload[e] << 16)));
    h = hash32((h + en.fired[e]) | 0);
    h = hash32((h + en.lastX[e]) | 0);
    h = hash32((h + en.lastY[e]) | 0);
    h = hash32((h + en.lastZ[e]) | 0);
    h = hash32((h + en.lastTick[e]) | 0);
  }
  for (let k = 0; k < en.freeCount; k++) h = hash32((h + en.free[k]) | 0);
  const sh = world.shots;
  h = hash32((h + sh.count + Math.imul(sh.used, 65536)) | 0);
  for (let s = 0; s < sh.count; s++) {
    if (sh.state[s] === SHOT_NONE) continue;
    h = hash32(h ^ (s | (sh.owner[s] << 16) | (sh.ammo[s] << 20) | (sh.radius[s] << 24)));
    h = hash32((h + sh.engine[s]) | 0);
    h = hash32((h + sh.engineGen[s]) | 0);
    h = hash32((h + sh.hit[s]) | 0);
    h = hash32((h + sh.x0[s]) | 0); h = hash32((h + sh.y0[s]) | 0); h = hash32((h + sh.z0[s]) | 0);
    h = hash32(h ^ ((sh.sin[s] & 0xffff) | ((sh.cos[s] & 0xffff) << 16)));
    h = hash32((h + sh.dist[s]) | 0);
    h = hash32(h ^ (sh.span[s] | (sh.t[s] << 16)));
    h = hash32((h + sh.arch[s]) | 0);
    h = hash32((h + sh.x[s]) | 0); h = hash32((h + sh.y[s]) | 0); h = hash32((h + sh.z[s]) | 0);
    h = hash32((h + sh.px[s]) | 0); h = hash32((h + sh.py[s]) | 0); h = hash32((h + sh.pz[s]) | 0);
  }
  for (let k = 0; k < sh.freeCount; k++) h = hash32((h + sh.free[k]) | 0);
  return h;
}
