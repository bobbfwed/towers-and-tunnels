// Fighting between workers (milestone 5a; the owner's rule: "everyone defends himself: a worker
// hit by an enemy hits back until one of them is dead, then goes on with its list").
//
// Every worker has health (WORKER_HEALTH) and a hand weapon (HAND_WEAPONS: bare hands, a spear, a
// sword). A blow lands on an enemy worker on the same tile or one of the 8 around it with feet at
// most one level above or below ("blow range"), takes the weapon's damage off its health and uses
// the weapon once (bare hands never wear out; a weapon at zero blows is gone). A worker strikes at
// most once every BLOW_TICKS (workers.blowTimer counts down). At zero health the struck worker
// dies: its slot is freed as for any death and what it carried is lost.
//
// Self-defence. A worker that is struck remembers who struck it (workers.foe, a handle), unless it
// is already trading blows with an enemy in front of it. The body (step.js) asks fightTurn at every
// free moment of a worker that has a foe, before the brain: when the worker stands on a tile (a
// walker finishes the step between tiles it is in first; a standing action is dropped and the
// step is looked at afresh once the fight is over; a dig in progress is abandoned):
//   - the foe dead (its handle no longer names a live worker): forgotten;
//   - the foe in blow range: it stands and strikes when it may (FIGHT_STRIKE);
//   - the foe out of reach but in its area (SENSE_RADIUS tiles, SENSE_LEVELS levels, not on its
//     own tile): it takes its next step straight toward it, as the area rule walks toward a thing,
//     never digging or following roads (FIGHT_CHASE); blocked on the way, it gives up;
//   - otherwise (gone from the area): forgotten.
// A worker that forgets its foe goes on with its list where it was. While it fights in
// self-defence the clock of its step stands still and tiles walked do not count. Raw walkers,
// halted workers, idle ones and the workers of a beaten player defend themselves too. Workers of
// the same player never strike each other.
//
// The Fight and Guard directives (directives.js) choose a foe themselves with seekEnemy; the same
// machinery then does the fighting.
//
// Whole numbers only; nothing is created per tick.

import {
  HAND_WEAPONS, WEAPON_HANDS, BLOW_TICKS, SENSE_RADIUS, SENSE_LEVELS, W_NONE, DIR_N, DIR_NE,
  DIR_E, DIR_SE, DIR_S, DIR_SW, DIR_W, DIR_NW, WHY_DIED_BLOW,
} from './constants.js';
import {
  workerFromHandle, workerHandle, killWorker, FIGHT_NONE, FIGHT_STRIKE, FIGHT_CHASE, NO_FOE,
  NO_STEP, ACT_NONE, SEEK_NONE,
} from './workers.js';

/** Damage of one blow, and blows a new one lasts, by weapon kind (index in HAND_WEAPONS). */
export const WEAPON_DAMAGE = Uint8Array.from(HAND_WEAPONS, (w) => w.damage);
export const WEAPON_BLOWS = Uint16Array.from(HAND_WEAPONS, (w) => w.blows);

// Compass direction by the signs of (dx, dy): index (sy + 1) * 3 + (sx + 1).
const COMPASS = Uint8Array.of(DIR_NW, DIR_N, DIR_NE, DIR_W, 0, DIR_E, DIR_SW, DIR_S, DIR_SE);

/**
 * Where an offset (dx, dy) at ring d (the larger of |dx| and |dy|) comes in the ring, going
 * clockwise from north (0 is straight north). Rings have 8 * d places. (The area rule's order:
 * nearer rings first, each from north clockwise.)
 */
export function ringPlace(dx, dy, d) {
  if (dy === -d && dx >= 0) return dx;
  if (dx === d) return 2 * d + dy;
  if (dy === d) return 4 * d - dx;
  if (dx === -d) return 6 * d - dy;
  return 8 * d + dx; // dy === -d, dx < 0
}

/** The weapon worker i holds is used once; a spear or sword at zero blows is gone. */
export function wearWeapon(ws, i) {
  if (ws.weapon[i] === WEAPON_HANDS) return;
  const left = ws.weaponBlows[i] - 1;
  if (left > 0) { ws.weaponBlows[i] = left; return; }
  ws.weapon[i] = WEAPON_HANDS;
  ws.weaponBlows[i] = 0;
}

/** Worker i forgets its foe and stops fighting. */
export function forgetFoe(ws, i) {
  ws.foe[i] = NO_FOE;
  ws.fight[i] = FIGHT_NONE;
  ws.aimDir[i] = NO_STEP;
}

/** Is worker j in blow range of worker i (same tile or one of the 8 around, feet within a level)? */
function inBlowRange(ws, i, j) {
  const dx = ws.x[j] - ws.x[i], dy = ws.y[j] - ws.y[i], dz = ws.z[j] - ws.z[i];
  return dx >= -1 && dx <= 1 && dy >= -1 && dy <= 1 && dz >= -1 && dz <= 1;
}

/**
 * Worker i strikes worker j (an enemy in blow range): j loses the weapon's damage, i's weapon is
 * used once and i may strike again after BLOW_TICKS. j dies at zero health; otherwise it
 * remembers i as its foe, unless it is trading blows with a live foe in front of it. Returns true
 * if j died.
 */
export function strikeWorker(world, i, j) {
  const ws = world.workers;
  const damage = WEAPON_DAMAGE[ws.weapon[i]];
  wearWeapon(ws, i);
  ws.blowTimer[i] = BLOW_TICKS;
  const left = ws.health[j] - damage;
  if (left <= 0) { killWorker(world, j, WHY_DIED_BLOW); return true; }
  ws.health[j] = left;
  const cur = ws.foe[j] === NO_FOE ? -1 : workerFromHandle(world, ws.foe[j]);
  if (cur < 0 || ws.fight[j] !== FIGHT_STRIKE || !inBlowRange(ws, j, cur)) ws.foe[j] = workerHandle(world, i);
  return false;
}

/** Worker i takes up a fight: whatever it stood busy with is dropped, and it looks at nothing else. */
function engage(ws, i) {
  if (ws.action[i] !== ACT_NONE) { ws.action[i] = ACT_NONE; ws.actTimer[i] = 0; ws.actTarget[i] = -1; }
  ws.seekKind[i] = SEEK_NONE; ws.seekAt[i] = -1;
  ws.crewOf[i] = -1; // a crew member that goes off to defend itself frees its place (milestone 5b)
}

/**
 * For the body, at a free moment of worker i that has a foe: what the fight makes it do now.
 * Returns FIGHT_STRIKE (it stands; it struck if it could), FIGHT_CHASE (it steps toward the foe:
 * workers.aimDir is set) or FIGHT_NONE (the foe is forgotten: it goes on with its list).
 */
export function fightTurn(world, ws, i) {
  if (ws.foe[i] === NO_FOE) return FIGHT_NONE;
  const j = workerFromHandle(world, ws.foe[i]);
  // A foe that went into its keep (0.1.01) is off the map: as good as gone.
  if (j < 0 || ws.owner[j] === ws.owner[i] || ws.inKeep[j] !== 0) { forgetFoe(ws, i); return FIGHT_NONE; }
  const dx = ws.x[j] - ws.x[i], dy = ws.y[j] - ws.y[i], dz = ws.z[j] - ws.z[i];
  const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy, az = dz < 0 ? -dz : dz;
  const d = ax > ay ? ax : ay;
  if (d <= 1 && az <= 1) {
    engage(ws, i);
    ws.fight[i] = FIGHT_STRIKE;
    ws.aimDir[i] = NO_STEP;
    if (ws.blowTimer[i] === 0 && strikeWorker(world, i, j)) forgetFoe(ws, i);
    return FIGHT_STRIKE;
  }
  if (d === 0 || d > SENSE_RADIUS || az > SENSE_LEVELS) { forgetFoe(ws, i); return FIGHT_NONE; }
  // 0.1.01 (the owner: "Guards should not pursue beyond their 6-block radius"): a worker on Guard
  // here (its post set) does not follow a foe that is further than SENSE_RADIUS from its post; it
  // still strikes back at one in blow range (above).
  if (ws.post[i] >= 0 && !nearTile(world, ws.post[i], ws.x[j], ws.y[j])) { forgetFoe(ws, i); return FIGHT_NONE; }
  engage(ws, i);
  ws.fight[i] = FIGHT_CHASE;
  ws.aimDir[i] = COMPASS[((dy > 0 ? 1 : dy < 0 ? -1 : 0) + 1) * 3 + (dx > 0 ? 1 : dx < 0 ? -1 : 0) + 1];
  return FIGHT_CHASE;
}

/** Is tile (x, y) within SENSE_RADIUS of the tile `t` (y * width + x), by the larger difference? */
export function nearTile(world, t, x, y) {
  const width = world.width;
  const py = (t / width) | 0, px = t - py * width;
  const dx = x - px, dy = y - py;
  return dx <= SENSE_RADIUS && dx >= -SENSE_RADIUS && dy <= SENSE_RADIUS && dy >= -SENSE_RADIUS;
}

/**
 * The nearest enemy worker in worker i's area, or -1: within SENSE_RADIUS tiles (the larger of
 * the two differences) and SENSE_LEVELS levels; on its own tile only when in blow range (one
 * right above or below it in the ground cannot be reached). Nearest as the area rule orders
 * things (nearer rings first, each from north clockwise); ties go to the lower slot. With `post`
 * (a tile, 0.1.01: Guard here) only enemies also within SENSE_RADIUS of that tile count. Archers
 * inside a keep are off the map.
 */
export function seekEnemy(world, i, post = -1) {
  const ws = world.workers;
  const x = ws.x[i], y = ws.y[i], z = ws.z[i], p = ws.owner[i];
  let best = -1, bestKey = 0;
  for (let j = 0; j < ws.count; j++) {
    if (ws.state[j] === W_NONE || ws.owner[j] === p || ws.inKeep[j] !== 0) continue; // archers inside: off the map
    const dx = ws.x[j] - x, dy = ws.y[j] - y, dz = ws.z[j] - z;
    const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy, az = dz < 0 ? -dz : dz;
    const d = ax > ay ? ax : ay;
    if (d > SENSE_RADIUS || az > SENSE_LEVELS || (d === 0 && az > 1)) continue;
    if (post >= 0 && !nearTile(world, post, ws.x[j], ws.y[j])) continue;
    const key = d === 0 ? 0 : d * 64 + ringPlace(dx, dy, d);
    if (best < 0 || key < bestKey) { best = j; bestKey = key; }
  }
  return best;
}
