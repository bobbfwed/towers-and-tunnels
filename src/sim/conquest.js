// Taking a castle, beaten players and the end of the match (milestone 5a; the owner's rule: "a
// castle is beaten when its keep is destroyed or taken").
//
// A castle is beaten when its keep falls (bombardment, undermining, blows: pieces.js calls
// beatCastle when a keep breaks) or is taken: held by enemy FIGHTERS (workers holding a spear or a
// sword) for KEEP_HOLD_TICKS with none of its owner's fighters there. "There" is within KEEP_REACH
// tiles of the keep's footprint (the larger of the two differences to its nearest footprint
// tile), feet from one level below the keep's lowest level up to its top. Each tick, for each
// unbeaten castle whose keep stands, the hold counter goes up by one while at least one enemy
// fighter is there and no fighter of the owner is; otherwise it goes back to 0.
//
// From the tick a castle is beaten (world.beaten[owner] = 1): its gate lets nobody out
// (spawn.js), its player's commands are refused (commands.js), its workers stand where they are
// and take no further part except to defend themselves (step.js). Its pieces and buildings stay.
// When only one castle of two or more is left unbeaten, the match is over: world.over is set to
// { tick, winner }. After that nothing new is recorded on the castles, and the only command still
// accepted is the one from nobody (the development blast).
//
// The castle records (world.castles[k]) gain:
//   hold      ticks the keep has been held so far (0 when nobody holds it)
//   taken     -1, or the tick it was taken     takenBy   -1, or the player who took it
//   beaten    -1, or the tick it was beaten    beatenHow BEATEN_NONE, BEATEN_FALLEN, BEATEN_TAKEN
// Records made by hand without these fields count them as 0, -1, -1, -1 and BEATEN_NONE; the first
// tick fills them in.
//
// Keep archers (0.1.01, archers.js): while at least one of the owner's archers is inside the keep,
// the hold counter does not run (it stays 0): the keep cannot be taken by standing beside it.
//
// Whole numbers only; a tick creates nothing (the counts are kept in a scratch array).

import {
  MAX_PLAYERS, W_NONE, WEAPON_HANDS, KEEP_REACH, KEEP_HOLD_TICKS, BEATEN_NONE, BEATEN_TAKEN,
  BEATEN_FALLEN, EV_KEEP_HELD, EV_KEEP_TAKEN, WHY_NONE,
} from './constants.js';
import { P_STANDING } from './piece-store.js';
import { logEvent } from './events.js';

// Fighters of each player beside the keep being looked at (scratch, refilled per castle).
const near = new Int32Array(MAX_PLAYERS);

/** Fills in the fields a castle record made by hand may lack. Changes nothing that is there. */
function ensureFields(c) {
  if (c.hold === undefined) c.hold = 0;
  if (c.taken === undefined) c.taken = -1;
  if (c.takenBy === undefined) c.takenBy = -1;
  if (c.beaten === undefined) c.beaten = -1;
  if (c.beatenHow === undefined) c.beatenHow = BEATEN_NONE;
}

/** Has castle record c been beaten? */
export function castleBeaten(c) {
  return c.beaten !== undefined && c.beaten >= 0;
}

/** Is player p beaten (its castle's keep fell or was taken)? */
export function playerBeaten(world, p) {
  return world.beaten[p] === 1;
}

/**
 * Castle k is beaten, now (`how`: BEATEN_FALLEN or BEATEN_TAKEN). Does nothing if it already is,
 * or once the match is over. Ends the match when only one castle (of two or more) is left.
 */
export function beatCastle(world, k, how) {
  const castles = world.castles;
  const c = castles[k];
  if (!c || world.over !== null) return;
  ensureFields(c);
  if (c.beaten >= 0) return;
  c.beaten = world.tick;
  c.beatenHow = how;
  c.hold = 0;
  world.beaten[c.owner] = 1;
  if (castles.length < 2) return;
  let left = 0, winner = -1;
  for (let j = 0; j < castles.length; j++) {
    if (castleBeaten(castles[j])) continue;
    left++;
    winner = castles[j].owner;
  }
  if (left <= 1) world.over = { tick: world.tick, winner: left === 1 ? winner : -1 };
}

/**
 * One tick of the castles, after the workers and the pieces: a keep that fell (also one set by
 * hand) beats its castle; the hold counters run; a keep held long enough is taken.
 */
export function stepConquest(world) {
  if (world.over !== null) return;
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) {
    const c = castles[k];
    ensureFields(c);
    if (c.beaten >= 0) continue;
    if (c.fallen !== undefined && c.fallen >= 0) { beatCastle(world, k, BEATEN_FALLEN); continue; }
    holdKeep(world, k, c);
    if (world.over !== null) return;
  }
}

/** Counts the fighters at castle c's keep and runs its hold counter; takes it at the end. */
function holdKeep(world, k, c) {
  const s = c.keep === undefined ? -1 : c.keep;
  const pc = world.pieces;
  if (s < 0 || pc.state[s] !== P_STANDING) { c.hold = 0; return; }
  const x0 = pc.x[s] - KEEP_REACH, x1 = pc.x[s] + pc.sx[s] - 1 + KEEP_REACH;
  const y0 = pc.y[s] - KEEP_REACH, y1 = pc.y[s] + pc.sy[s] - 1 + KEEP_REACH;
  const z0 = pc.z[s] - 1, z1 = pc.z[s] + pc.sz[s];
  near.fill(0);
  const ws = world.workers, beaten = world.beaten, mark = k + 1;
  let archers = 0;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    // Keep archers (0.1.01) are inside, not beside it: they are counted apart.
    if (ws.inKeep[i] !== 0) { if (ws.inKeep[i] === mark) archers++; continue; }
    if (ws.weapon[i] === WEAPON_HANDS) continue;
    const x = ws.x[i], y = ws.y[i], z = ws.z[i];
    if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) continue;
    // The fighters of a beaten player take no further part.
    if (beaten[ws.owner[i]] === 1) continue;
    near[ws.owner[i]]++;
  }
  let enemy = 0, by = -1;
  for (let p = 0; p < MAX_PLAYERS; p++) {
    if (p === c.owner || near[p] === 0) continue;
    enemy += near[p];
    // Taken by the player with the most fighters there (ties: the lower player number).
    if (by < 0 || near[p] > near[by]) by = p;
  }
  // While an archer is inside, the keep cannot be held or taken: only siege overcomes them.
  if (enemy === 0 || near[c.owner] !== 0 || archers > 0) { c.hold = 0; return; }
  c.hold++;
  if (c.hold === 1) logEvent(world, EV_KEEP_HELD, WHY_NONE, -1, by, pc.x[s], pc.y[s], k, 0);
  if (c.hold < KEEP_HOLD_TICKS) return;
  c.taken = world.tick;
  c.takenBy = by;
  logEvent(world, EV_KEEP_TAKEN, WHY_NONE, -1, by, pc.x[s], pc.y[s], k, 0);
  beatCastle(world, k, BEATEN_TAKEN);
}
