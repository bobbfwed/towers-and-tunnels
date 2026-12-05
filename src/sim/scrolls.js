// Scrolls: named lists of directives that players hand to workers (PLAN 4.4). A scroll belongs
// to one player and is stored once, however many workers follow it.
//
// world.scrolls is an array of slots, each a scroll record or null (a free slot, reused lowest
// first). A worker stores the SLOT of its scroll (workers.scroll), so stepping finds the steps
// with one read. Players and commands name a scroll by its id instead: ids are handed out per
// player in order (world.nextScrollId[p], starting at 1) and never reused in a match.
//
// A record:
//   { id, owner, name, colour, custom, followers,
//     len: Uint8Array(LISTS),                          steps in main, when stuck, when complete
//     steps: Int32Array(LISTS * MAX_STEPS * STEP_SIZE) step k of list l at (l * MAX_STEPS + k) * 6 }
// `followers` counts the live workers on it. A custom scroll (a one-off list, not on the shelf)
// is removed as soon as its follower count drops to zero. `want` (jobs and rounds, 2026-12-04):
// how many workers its player wants on this job, WANT_UNMANAGED (-1, the default) for "not
// managed"; custom scrolls are never managed (the 'want' command, demand in directives.js).
//
// Nothing here touches workers except through the follower count; the brain is directives.js.

import {
  LISTS, MAX_STEPS, STEP_SIZE, NAME_MAX, SCROLL_COLOURS, MAX_PLAYERS, WANT_UNMANAGED,
} from './constants.js';
import { validStep } from './directive-table.js';
import { hash32 } from './rng.js';

const LIST_KEYS = ['main', 'stuck', 'done'];

/** Index in record.steps of step k of list l. */
export function stepBase(list, k) {
  return (list * MAX_STEPS + k) * STEP_SIZE;
}

/**
 * Checks a scroll as a command carries it: { name, colour, custom, main, stuck, done }. Returns
 * a clean copy ({ name trimmed, colour, custom as true/false, lists: [main, stuck, done] }) or
 * null if anything is wrong. A named (not custom) scroll needs a name of 1 to NAME_MAX
 * characters after trimming; a custom one may have an empty name.
 */
export function checkScrollDef(def) {
  if (def === null || typeof def !== 'object') return null;
  if (typeof def.name !== 'string') return null;
  const name = def.name.trim();
  const custom = def.custom === true || def.custom === 1;
  if (!custom && def.custom !== undefined && def.custom !== false && def.custom !== 0) return null;
  if (name.length > NAME_MAX || (!custom && name.length === 0)) return null;
  const colour = def.colour;
  if (!Number.isInteger(colour) || colour < 0 || colour >= SCROLL_COLOURS) return null;
  const lists = [];
  for (let l = 0; l < LISTS; l++) {
    const list = def[LIST_KEYS[l]];
    if (list === undefined && l > 0) { lists.push([]); continue; }
    if (!Array.isArray(list) || list.length > MAX_STEPS) return null;
    for (let k = 0; k < list.length; k++) if (!validStep(list[k], k)) return null;
    lists.push(list.map((s) => s.slice()));
  }
  return { name, colour, custom, lists };
}

/** A new, empty scroll record. */
function createRecord(owner, id) {
  return {
    id, owner, name: '', colour: 0, custom: false, followers: 0, want: WANT_UNMANAGED,
    len: new Uint8Array(LISTS),
    steps: new Int32Array(LISTS * MAX_STEPS * STEP_SIZE),
  };
}

/** Writes a checked definition (from checkScrollDef) into a record. */
export function writeScroll(rec, clean) {
  rec.name = clean.name;
  rec.colour = clean.colour;
  rec.custom = clean.custom;
  if (clean.custom) rec.want = WANT_UNMANAGED; // one-off lists are never managed
  rec.steps.fill(0);
  for (let l = 0; l < LISTS; l++) {
    const list = clean.lists[l];
    rec.len[l] = list.length;
    for (let k = 0; k < list.length; k++) rec.steps.set(list[k], stepBase(l, k));
  }
}

/** Slot of player p's scroll with this id, or -1. */
export function findScroll(world, p, id) {
  const scrolls = world.scrolls;
  for (let s = 0; s < scrolls.length; s++) {
    const rec = scrolls[s];
    if (rec !== null && rec.owner === p && rec.id === id) return s;
  }
  return -1;
}

/** How many named (custom = false) or custom scrolls player p has. */
export function countScrolls(world, p, custom) {
  let n = 0;
  for (const rec of world.scrolls) if (rec !== null && rec.owner === p && rec.custom === custom) n++;
  return n;
}

/** Adds a checked scroll for player p under the next id. Returns its slot. */
export function addScroll(world, p, clean) {
  const id = world.nextScrollId[p]++;
  const rec = createRecord(p, id);
  writeScroll(rec, clean);
  const scrolls = world.scrolls;
  let slot = scrolls.indexOf(null);
  if (slot === -1) { slot = scrolls.length; scrolls.push(rec); } else scrolls[slot] = rec;
  return slot;
}

/** Removes the scroll in `slot`. A gate that used it is set to none. Followers must be gone. */
export function removeScroll(world, slot) {
  const rec = world.scrolls[slot];
  if (!rec) return;
  if (world.gateScroll[rec.owner] === rec.id) world.gateScroll[rec.owner] = -1;
  world.scrolls[slot] = null;
}

/** A worker joins the scroll in `slot`. */
export function holdScroll(world, slot) {
  world.scrolls[slot].followers++;
}

/**
 * A worker leaves the scroll in `slot` (reassigned, or dead). A custom scroll with no follower
 * left is removed. Creates nothing, so it may run during a tick.
 */
export function releaseScroll(world, slot) {
  const rec = world.scrolls[slot];
  if (!rec) return;
  rec.followers--;
  if (rec.followers <= 0) {
    rec.followers = 0;
    if (rec.custom) removeScroll(world, slot);
  }
}

/** A full independent copy of world.scrolls (for cloneWorld). */
export function cloneScrolls(scrolls) {
  return scrolls.map((rec) => (rec === null ? null : {
    ...rec, len: rec.len.slice(), steps: rec.steps.slice(),
  }));
}

/**
 * Checksum share of everything about scrolls that must be equal on every device: each slot's
 * record (names included), the next ids, the gate scrolls and the last id handed out.
 */
export function scrollsChecksum(world) {
  let h = hash32(0x5c2011 ^ world.scrolls.length);
  const scrolls = world.scrolls;
  for (let s = 0; s < scrolls.length; s++) {
    const rec = scrolls[s];
    if (rec === null) { h = hash32((h + 0x9e3779b9) | 0); continue; }
    h = hash32(h ^ (s | (rec.owner << 16) | (rec.colour << 20) | (rec.custom ? 1 << 24 : 0)));
    h = hash32((h + rec.id) | 0);
    h = hash32((h + rec.followers) | 0);
    h = hash32((h + rec.want + 0x3e7) | 0); // jobs and rounds: the wanted number (-1: not managed)
    h = hash32(h ^ rec.name.length);
    for (let c = 0; c < rec.name.length; c++) h = hash32((h + rec.name.charCodeAt(c)) | 0);
    for (let l = 0; l < LISTS; l++) {
      const n = rec.len[l];
      h = hash32(h ^ (n | (l << 8)));
      const end = stepBase(l, n);
      for (let k = stepBase(l, 0); k < end; k++) h = hash32((h + rec.steps[k]) | 0);
    }
  }
  for (let p = 0; p < MAX_PLAYERS; p++) {
    h = hash32((h + world.nextScrollId[p]) | 0);
    h = hash32((h + world.gateScroll[p]) | 0);
  }
  return hash32((h + world.lastScrollId) | 0);
}
