// Keep archers (0.1.01; the owner after the first play of 0.1: "the archers stay in the keep and
// shoot from its windows. They can't be attacked directly, and they are a passive defense for the
// castle that an enemy must overcome", and they are overcome only by siege).
//
// A worker on the step "Shoot from the keep" (directives.js: it walks home first, as Go home does)
// goes into its own castle's keep if there is room (ARCHERS_MAX). Inside it is OFF THE MAP:
// workers.inKeep is its castle's index + 1, and every rule that looks at workers on the map leaves
// it out (it cannot be struck, shot, crushed by a blast or a falling piece, chosen as a foe or a
// target, it blocks nobody and gives no sight). Its x, y, z are set to the keep's centre tile with
// its feet on the keep's top, so a page that does not yet know about archers draws them there; the
// rules never read them while it is inside. It still counts as a live worker (the worker cap, the
// price of a new worker) and keeps its scroll, load-free, its tool and its weapon.
//
// Shooting (archerTurn, from the archer's turn in the tick, slot order): every ARCHER_TICKS (the
// archer's workers.blowTimer counts them) it looks for the nearest enemy worker on the open
// surface (feet right on its column's ground, not in a tunnel) within ARCHER_RANGE tiles of the
// keep's centre tile (the larger of the two differences; nearest by the area rule's order: nearer
// rings first, each from north clockwise, then the lower slot) and hits it at once: ARCHER_DAMAGE,
// no flight, no defence. Arrows cost wood: a player's archers share one quiver (world.arrows[p]);
// when it is empty a shot first takes 1 wood from the stock and fills it with
// ARCHER_SHOTS_PER_WOOD arrows; with no wood in stock nobody shoots. Every shot is written to the
// event ring world.archerShots for the page (the keep, the target's position, whether it fell).
//
// While at least one archer is inside, the keep cannot be held or taken (conquest.js). Every
// siege shot that hits the keep piece directly fells the archer who went in first (blast.js);
// when the keep falls (or is removed), everyone inside dies with it (pieces.js, and archerTurn's
// caller notices a keep that is no longer standing).
//
// Whole numbers only; nothing is created per tick.

import {
  LEVELS, MAX_PLAYERS, RESOURCES, RES_WOOD, W_NONE, W_WALK, ARCHERS_MAX, ARCHER_TICKS, ARCHER_RANGE,
  ARCHER_DAMAGE, ARCHER_SHOTS_PER_WOOD, ARCHER_EVENTS_MAX, DIR_N, DIR_NE, DIR_E, DIR_SE, DIR_S,
  DIR_SW, DIR_W, DIR_NW, WHY_DIED_SIEGE, WHY_DIED_KEEP, WHY_DIED_ARROW, WHY_NONE, EV_ARCHER_FELLED,
  EV_KEEP_ENTER, EV_KEEP_LEAVE,
} from './constants.js';
import { logEvent } from './events.js';
import { P_STANDING } from './piece-store.js';
import {
  killWorker, workerHandle, NO_FOE, FIGHT_NONE, ACT_NONE, SEEK_NONE, NO_STEP, HOME_NONE, clearTrail,
} from './workers.js';
import { ringPlace } from './fight.js';
import { markKnownByWorker } from './known.js';
import { hash32 } from './rng.js';

const RES_COUNT = RESOURCES.length;
// Compass direction by the signs of (dx, dy): index (sy + 1) * 3 + (sx + 1).
const COMPASS = Uint8Array.of(DIR_NW, DIR_N, DIR_NE, DIR_W, 0, DIR_E, DIR_SW, DIR_S, DIR_SE);
// Ring places run up to 8 * ARCHER_RANGE - 1; the key leaves room for them.
const RING_SPAN = 8 * ARCHER_RANGE;

// ---------------------------------------------------------------------------------------------
// The event ring the page reads (world.archerShots)
// ---------------------------------------------------------------------------------------------

/**
 * An empty ring of archer shots. Shot number n (counting from 0, `total` written so far) is kept
 * at n % ARCHER_EVENTS_MAX until ARCHER_EVENTS_MAX newer ones overwrite it. Per entry: tick (when),
 * castle (index in world.castles), keep (its piece slot), owner (the archers' player), target (the
 * handle of the worker hit), x, y, z (where it stood: tile and feet level), felled (1: it died).
 */
export function createArcherShots() {
  const n = ARCHER_EVENTS_MAX;
  return {
    total: 0,
    tick: new Int32Array(n), castle: new Uint8Array(n), keep: new Int32Array(n), owner: new Uint8Array(n),
    target: new Int32Array(n), x: new Uint16Array(n), y: new Uint16Array(n), z: new Uint8Array(n),
    felled: new Uint8Array(n),
  };
}

const SHOT_FIELDS = ['tick', 'castle', 'keep', 'owner', 'target', 'x', 'y', 'z', 'felled'];

/** A full independent copy (for cloneWorld). */
export function cloneArcherShots(a) {
  const copy = { total: a.total };
  for (const f of SHOT_FIELDS) copy[f] = a[f].slice();
  return copy;
}

/**
 * Checksum share of the archers' state that is not in the workers: the shots in the ring and the
 * quivers. 0 while no archer has ever shot, so worlds without archers keep the checksum they had.
 */
export function archersChecksum(world) {
  const a = world.archerShots, q = world.arrows;
  let any = a.total;
  for (let p = 0; p < MAX_PLAYERS; p++) any |= q[p];
  if (any === 0) return 0;
  let h = hash32((0xa7c4e5 + a.total) | 0);
  const kept = a.total < ARCHER_EVENTS_MAX ? a.total : ARCHER_EVENTS_MAX;
  for (let n = a.total - kept; n < a.total; n++) {
    const e = n % ARCHER_EVENTS_MAX;
    h = hash32((h + a.tick[e]) | 0);
    h = hash32(h ^ (a.castle[e] | (a.owner[e] << 8) | (a.z[e] << 16) | (a.felled[e] << 24)));
    h = hash32((h + a.keep[e]) | 0);
    h = hash32((h + a.target[e]) | 0);
    h = hash32(h ^ (a.x[e] | (a.y[e] << 16)));
  }
  for (let p = 0; p < MAX_PLAYERS; p++) h = hash32((h + q[p]) | 0);
  return h;
}

// ---------------------------------------------------------------------------------------------
// Who is inside
// ---------------------------------------------------------------------------------------------

/** The index in world.castles of player p's castle, or -1. */
export function castleIndexOf(world, p) {
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) if (castles[k].owner === p) return k;
  return -1;
}

/** Does castle k's keep stand? */
export function keepStands(world, k) {
  const c = world.castles[k];
  const s = c === undefined || c.keep === undefined ? -1 : c.keep;
  return s >= 0 && s < world.pieces.count && world.pieces.state[s] === P_STANDING;
}

/** How many archers are inside castle k's keep. */
export function archersIn(world, k) {
  const ws = world.workers, mark = k + 1;
  let n = 0;
  for (let i = 0; i < ws.count; i++) if (ws.inKeep[i] === mark && ws.state[i] !== W_NONE) n++;
  return n;
}

/** Does worker j come before worker i in the order they went in (earlier tick, then lower slot)? */
function before(ws, j, i) {
  return ws.keepSince[j] < ws.keepSince[i] || (ws.keepSince[j] === ws.keepSince[i] && j < i);
}

/** The archer in castle k's keep who went in first, or -1. */
export function firstArcher(world, k) {
  const ws = world.workers, mark = k + 1;
  let best = -1;
  for (let i = 0; i < ws.count; i++) {
    if (ws.inKeep[i] !== mark || ws.state[i] === W_NONE) continue;
    if (best < 0 || before(ws, i, best)) best = i;
  }
  return best;
}

/**
 * The archers in castle k's keep, as worker slots in the order they went in (the first is the
 * next a siege hit fells), into `out` (an Int32Array of at least ARCHERS_MAX). Returns the count.
 * Creates nothing.
 */
export function keepArcherSlots(world, k, out) {
  const ws = world.workers, mark = k + 1;
  let n = 0;
  for (let i = 0; i < ws.count && n < out.length; i++) {
    if (ws.inKeep[i] !== mark || ws.state[i] === W_NONE) continue;
    let at = n++;
    while (at > 0 && before(ws, i, out[at - 1])) { out[at] = out[at - 1]; at--; }
    out[at] = i;
  }
  return n;
}

/** A siege shot hit castle k's keep directly: the archer who went in first falls. Returns its slot or -1. */
export function fellFirstArcher(world, k) {
  const i = firstArcher(world, k);
  if (i >= 0) {
    logEvent(world, EV_ARCHER_FELLED, WHY_NONE, i, 0, -1, -1, k, 0);
    killWorker(world, i, WHY_DIED_SIEGE);
  }
  return i;
}

/** Castle k's keep is gone: everyone inside dies with it. */
export function killArchers(world, k) {
  const ws = world.workers, mark = k + 1;
  for (let i = 0; i < ws.count; i++) if (ws.inKeep[i] === mark && ws.state[i] !== W_NONE) killWorker(world, i, WHY_DIED_KEEP);
}

// ---------------------------------------------------------------------------------------------
// Going in and coming out
// ---------------------------------------------------------------------------------------------

/**
 * Worker i goes into castle k's keep (the caller checked that it stands and has room): it leaves
 * the map, drops whatever it was busy with, and takes its place at a window; it first shoots
 * ARCHER_TICKS later.
 */
export function enterKeep(world, i, k) {
  const ws = world.workers, pc = world.pieces, s = world.castles[k].keep;
  logEvent(world, EV_KEEP_ENTER, WHY_NONE, i, 0, -1, -1, k, 0);
  ws.inKeep[i] = k + 1;
  ws.keepSince[i] = world.tick;
  ws.foe[i] = NO_FOE; ws.fight[i] = FIGHT_NONE;
  ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1;
  ws.seekKind[i] = SEEK_NONE; ws.seekAt[i] = -1; ws.aimDir[i] = NO_STEP;
  ws.crewOf[i] = -1; ws.post[i] = -1; ws.blocked[i] = 0; ws.moving[i] = 0; ws.pacing[i] = 0;
  ws.blowTimer[i] = ARCHER_TICKS;
  clearTrail(ws, i);
  // Where a page that does not know about archers draws it: on the keep's top, at its centre.
  const x = pc.x[s] + (pc.sx[s] >> 1), y = pc.y[s] + (pc.sy[s] >> 1);
  let z = pc.z[s] + pc.sz[s];
  if (z > LEVELS - 1) z = LEVELS - 1;
  ws.state[i] = W_WALK;
  ws.x[i] = x; ws.y[i] = y; ws.z[i] = z;
  ws.tx[i] = x; ws.ty[i] = y; ws.tz[i] = z;
  ws.moveTicks[i] = 0; ws.moveDone[i] = 0; ws.fallen[i] = 0;
}

/**
 * Worker i comes out of its keep at its castle's home tile (outside the door), standing, facing
 * out of the castle, with nothing remembered of a trail; its step is the caller's business.
 */
export function leaveKeep(world, i) {
  const ws = world.workers;
  const k = ws.inKeep[i] - 1;
  if (k < 0) return;
  const c = world.castles[k];
  ws.inKeep[i] = 0;
  ws.keepSince[i] = 0;
  ws.blowTimer[i] = 0;
  const x = c.gateX, y = c.gateY;
  let z = world.top[y * world.width + x] + 1;
  if (z > LEVELS - 1) z = LEVELS - 1;
  ws.state[i] = W_WALK;
  ws.x[i] = x; ws.y[i] = y; ws.z[i] = z;
  ws.tx[i] = x; ws.ty[i] = y; ws.tz[i] = z;
  ws.moveTicks[i] = 0; ws.moveDone[i] = 0; ws.fallen[i] = 0;
  const sx = x > c.x ? 1 : x < c.x ? -1 : 0, sy = y > c.y ? 1 : y < c.y ? -1 : 0;
  if (sx !== 0 || sy !== 0) ws.dir[i] = COMPASS[(sy + 1) * 3 + sx + 1];
  ws.lastStep[i] = NO_STEP;
  ws.homeWhy[i] = HOME_NONE;
  clearTrail(ws, i);
  markKnownByWorker(world, i);
  logEvent(world, EV_KEEP_LEAVE, WHY_NONE, i, 0, -1, -1, k, 0);
}

// ---------------------------------------------------------------------------------------------
// Shooting
// ---------------------------------------------------------------------------------------------

/**
 * Archer i's turn at the window (inside castle k's standing keep, its player not beaten): every
 * ARCHER_TICKS it shoots the nearest enemy worker in range, if its player's quiver or stock has an
 * arrow for it. Returns true if it shot.
 */
export function archerTurn(world, i) {
  const ws = world.workers;
  if (ws.blowTimer[i] !== 0) return false;
  ws.blowTimer[i] = ARCHER_TICKS;
  const k = ws.inKeep[i] - 1, p = ws.owner[i];
  const pc = world.pieces, s = world.castles[k].keep;
  const cx = pc.x[s] + (pc.sx[s] >> 1), cy = pc.y[s] + (pc.sy[s] >> 1);
  const width = world.width, top = world.top;
  let best = -1, bestKey = 0;
  for (let j = 0; j < ws.count; j++) {
    if (ws.state[j] === W_NONE || ws.owner[j] === p || ws.inKeep[j] !== 0) continue;
    const dx = ws.x[j] - cx, dy = ws.y[j] - cy;
    const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
    const d = ax > ay ? ax : ay;
    if (d > ARCHER_RANGE) continue;
    // Only out in the open: feet on the ground of its column (not in a tunnel under it).
    if (ws.z[j] !== top[ws.y[j] * width + ws.x[j]] + 1) continue;
    const key = d === 0 ? 0 : d * RING_SPAN + ringPlace(dx, dy, d);
    if (best < 0 || key < bestKey) { best = j; bestKey = key; }
  }
  if (best < 0) return false;
  // Arrows: one wood fills the player's quiver with ARCHER_SHOTS_PER_WOOD.
  const q = world.arrows;
  if (q[p] === 0) {
    const at = p * RES_COUNT + RES_WOOD;
    if (world.stock[at] < 1) return false;
    world.stock[at]--;
    q[p] = ARCHER_SHOTS_PER_WOOD;
  }
  q[p]--;
  const left = ws.health[best] - ARCHER_DAMAGE;
  const a = world.archerShots, e = a.total % ARCHER_EVENTS_MAX;
  a.tick[e] = world.tick; a.castle[e] = k; a.keep[e] = s; a.owner[e] = p;
  a.target[e] = workerHandle(world, best);
  a.x[e] = ws.x[best]; a.y[e] = ws.y[best]; a.z[e] = ws.z[best];
  a.felled[e] = left <= 0 ? 1 : 0;
  a.total = (a.total + 1) >>> 0;
  if (left <= 0) killWorker(world, best, WHY_DIED_ARROW);
  else ws.health[best] = left;
  return true;
}
