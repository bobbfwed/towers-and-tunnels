// Reads for the interface: counts for the scroll shelf and the roster, what one worker is doing,
// and a copy of the world for the path preview. Pure reads; the counting functions write into
// arrays the caller made once (createRoster, or an Int32Array of LISTS * MAX_STEPS), so calling
// them every frame creates nothing.
//
// Counted per player:
//   followers[slot], stuck[slot]  live workers on the scroll in world.scrolls[slot], and how
//                                 many of them are marked stuck (stuck timer running)
//   idle      waiting at home with nothing to do
//   homeward  on their way home with nothing to do (list finished, or no scroll)
//   halted    halted by the quick order (whatever else they are)
//   onCustom  following a custom (one-off) scroll
//   stuckTotal all of the player's workers marked stuck
//   raw       workers with no brain at all (SCROLL_RAW: the page's test crowds)
//   workers   all of the player's live workers

import { W_NONE, MAX_STEPS } from './constants.js';
import { cloneWorld } from './world.js';
import { createWorkers, workerHandle, SCROLL_RAW, HOME_ORDER } from './workers.js';

/** The record fillRoster writes into. Make it once and keep it. */
export function createRoster(slots = 64) {
  return {
    slots: 0, // how many entries of followers/stuck are valid (world.scrolls.length)
    followers: new Int32Array(slots),
    stuck: new Int32Array(slots),
    idle: 0, homeward: 0, halted: 0, onCustom: 0, stuckTotal: 0, raw: 0, workers: 0,
  };
}

/**
 * Counts player p's workers into `roster` (from createRoster). Grows its arrays only when there
 * are more scroll slots than ever before. Returns roster.
 */
export function fillRoster(world, p, roster) {
  const scrolls = world.scrolls;
  const n = scrolls.length;
  if (roster.followers.length < n) {
    roster.followers = new Int32Array(n * 2);
    roster.stuck = new Int32Array(n * 2);
  }
  roster.slots = n;
  roster.followers.fill(0);
  roster.stuck.fill(0);
  let idle = 0, homeward = 0, halted = 0, onCustom = 0, stuck = 0, raw = 0, workers = 0;
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== p) continue;
    workers++;
    const isStuck = ws.stuckTimer[i] > 0;
    if (isStuck) stuck++;
    const s = ws.scroll[i];
    if (s >= 0) {
      roster.followers[s]++;
      if (isStuck) roster.stuck[s]++;
      if (scrolls[s].custom) onCustom++;
    } else if (s === SCROLL_RAW) raw++;
    if (ws.idle[i] !== 0) idle++;
    if (ws.homeward[i] !== 0) homeward++;
    if (ws.halted[i] !== 0) halted++;
  }
  roster.idle = idle; roster.homeward = homeward; roster.halted = halted;
  roster.onCustom = onCustom; roster.stuckTotal = stuck; roster.raw = raw; roster.workers = workers;
  return roster;
}

/**
 * For the scroll in `slot`: the number of followers on each step of each list, into `out`
 * (Int32Array of LISTS * MAX_STEPS, entry list * MAX_STEPS + step). Followers that finished
 * their list (homeward or idle) are not on any step. Returns out.
 */
export function scrollStepCounts(world, slot, out) {
  out.fill(0);
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.scroll[i] !== slot) continue;
    if (ws.idle[i] !== 0 || ws.homeward[i] !== 0) continue;
    const k = ws.step[i];
    if (k < MAX_STEPS) out[ws.list[i] * MAX_STEPS + k]++;
  }
  return out;
}

/** A record for workerInfo. Make it once and keep it. */
export function createWorkerInfo() {
  return {
    handle: 0, owner: 0, scrollSlot: -1, scrollId: -1, list: 0, step: 0, loadRes: 0,
    loadAmount: 0, action: 0, stuck: false, idle: false, homeward: false, halted: false,
    pacing: false, goingHome: false, raw: false,
  };
}

/**
 * What worker i is doing, into `out` (from createWorkerInfo). Returns out, or null for a free
 * slot. scrollId is the player's id of its scroll (-1 for none); goingHome is the quick order.
 */
export function workerInfo(world, i, out) {
  const ws = world.workers;
  if (i < 0 || i >= ws.count || ws.state[i] === W_NONE) return null;
  const s = ws.scroll[i];
  out.handle = workerHandle(world, i);
  out.owner = ws.owner[i];
  out.scrollSlot = s >= 0 ? s : -1;
  out.scrollId = s >= 0 ? world.scrolls[s].id : -1;
  out.list = ws.list[i];
  out.step = ws.step[i];
  out.loadRes = ws.loadRes[i];
  out.loadAmount = ws.loadAmount[i];
  out.action = ws.action[i];
  out.stuck = ws.stuckTimer[i] > 0;
  out.idle = ws.idle[i] !== 0;
  out.homeward = ws.homeward[i] !== 0;
  out.halted = ws.halted[i] !== 0;
  out.pacing = ws.pacing[i] !== 0;
  out.goingHome = ws.homing[i] === HOME_ORDER;
  out.raw = s === SCROLL_RAW;
  return out;
}

/**
 * A copy of the world for the interface's path preview: everything (ground, objects, scrolls,
 * stock, what is known) but no workers, spawning off and recording off. The interface puts one
 * ghost worker in (spawnWorker, then a createScroll and assign command on the copy) and steps
 * the copy; nothing it does there reaches the real world.
 */
export function cloneForPreview(world) {
  const copy = cloneWorld(world);
  copy.workers = createWorkers();
  copy.rules.workerCap = 0;
  copy.recording = false;
  copy.commandLog = [];
  // Every follower count belongs to workers the copy does not have.
  for (const rec of copy.scrolls) if (rec !== null) rec.followers = 0;
  return copy;
}

