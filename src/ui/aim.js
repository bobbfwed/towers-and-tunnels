// Aiming a siege weapon, in the interface (the owner's decision, PLAN section 2: a weapon is aimed
// by a compass direction, degrees left or right of it and a strength, carried to it by a runner;
// each weapon throws a little differently, which the player finds out only by watching where its
// shots land). Pure, so it is tested in Node.
//
// What the interface may show is what was ORDERED and where shots really LANDED. A weapon's own
// strength and angle error are kept secret by the rules (roster.js never gives them); nothing here
// reads them or works anything out from them: orderedLine takes only the weapon's kind and tile.

import { ENGINES, STRENGTH_MIN, STRENGTH_MAX, TICKS_PER_SECOND } from '../sim/constants.js';
import { DIR_NAMES, degreesText } from './scroll-model.js';

const DEG = Math.PI / 180;

/** The distance in tiles that weapon kind `kind`'s range gives for a strength (no weapon's own character). */
export function orderedDistance(kind, strength) {
  const k = ENGINES[kind];
  if (!k) return 0;
  return k.rangeMin + ((k.rangeMax - k.rangeMin) * strength) / 100;
}

/**
 * The "as ordered" line of a weapon: from the middle of its tile along what the orders say
 * (direction plus degrees: 0 is north, clockwise), with the kind's shortest and longest throw and
 * the distance the strength says. `weapon` needs only { kind, x, y } (a listEngines record will do;
 * nothing else of it is read). Returns { x0, y0, ux, uy (a unit step on the map: east, south),
 * angle (degrees), min, max, dist (tiles), endX, endY (where the strength says, on the map) }.
 */
export function orderedLine(weapon, dir, deg, strength, out = {}) {
  const kind = weapon.kind, x = weapon.x, y = weapon.y;
  const angle = (((dir * 45 + deg) % 360) + 360) % 360;
  const ux = Math.sin(angle * DEG), uy = -Math.cos(angle * DEG);
  out.x0 = x + 0.5; out.y0 = y + 0.5;
  out.ux = ux; out.uy = uy; out.angle = angle;
  out.min = orderedDistance(kind, STRENGTH_MIN);
  out.max = orderedDistance(kind, STRENGTH_MAX);
  out.dist = orderedDistance(kind, strength);
  out.endX = out.x0 + ux * out.dist;
  out.endY = out.y0 + uy * out.dist;
  return out;
}

const WORDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
// Of each of the eight directions, the side a little anticlockwise and a little clockwise of it.
const SIDE_LOWER = ['west', 'north', 'north', 'east', 'east', 'south', 'south', 'west'];
const SIDE_HIGHER = ['east', 'east', 'south', 'south', 'west', 'west', 'north', 'north'];

/**
 * Where a shot landed, seen from its weapon, in plain words: "34 tiles away, a little north of
 * east". dx, dy: tiles east and south from the weapon's tile to the tile hit.
 */
export function landingWords(dx, dy) {
  const d = Math.hypot(dx, dy);
  const n = Math.round(d);
  if (n === 0) return 'right at the weapon';
  let a = Math.atan2(dx, -dy) / DEG;         // 0 north, clockwise
  if (a < 0) a += 360;
  const k = Math.round(a / 45) % 8;
  let off = a - k * 45;
  if (off > 180) off -= 360;
  const dist = `${n} ${n === 1 ? 'tile' : 'tiles'} away`;
  if (Math.abs(off) <= 4) return `${dist}, ${WORDS[k]}`;
  return `${dist}, a little ${off < 0 ? SIDE_LOWER[k] : SIDE_HIGHER[k]} of ${WORDS[k]}`;
}

/** A weapon's three settings in short words: "E, 5° right, strength 60". */
export function settingsWords(dir, deg, strength) {
  return `${DIR_NAMES[dir] ?? '?'}, ${degreesText(deg)}, strength ${strength}`;
}

/** How long ago `ticks` ticks were, in plain words: "just now", "12 s ago", "3 min ago". */
export function agoWords(ticks) {
  const s = Math.max(0, Math.floor(ticks / TICKS_PER_SECOND));
  if (s < 3) return 'just now';
  if (s < 90) return `${s} s ago`;
  return `${Math.round(s / 60)} min ago`;
}

/** A length of time in ticks as "12 min 30 s" (or "45 s"). */
export function durationWords(ticks) {
  const s = Math.max(0, Math.round(ticks / TICKS_PER_SECOND));
  const m = Math.floor(s / 60), r = s - m * 60;
  if (!m) return `${r} s`;
  return r ? `${m} min ${r} s` : `${m} min`;
}
