// What the shelf, the editor and the roster ask of the world, as the commands they issue (PLAN
// 4.4). Every function takes ctx = { world, player, issue } and acts only through
// ctx.issue(command), the page's one door into the world; the world is only read (for names and
// the id a new scroll got). Kept free of the DOM so the whole exchange can be tested in Node.

import { W_NONE, WANT_UNMANAGED, WANT_MAX } from '../sim/constants.js';
import { findScroll } from '../sim/scrolls.js';
import { workerHandle } from '../sim/workers.js';
import { toDef, copyName, modelFromRecord } from './scroll-model.js';

/** The names of the player's named (shelf) scrolls. */
export function shelfNames(world, p) {
  const out = [];
  for (const rec of world.scrolls) if (rec !== null && rec.owner === p && !rec.custom) out.push(rec.name);
  return out;
}

/** The player's named scrolls, as slots, in the order they were made (by id). */
export function shelfSlots(world, p) {
  const out = [];
  world.scrolls.forEach((rec, s) => { if (rec !== null && rec.owner === p && !rec.custom) out.push(s); });
  return out.sort((a, b) => world.scrolls[a].id - world.scrolls[b].id);
}

/** Hands scroll `id` (-1: none) to the workers with these handles. */
export function handOut(ctx, id, handles) {
  if (!handles.length) return false;
  return ctx.issue({ t: 'assign', p: ctx.player, workers: handles, id });
}

/** Makes scroll `id` the one new workers get (-1: none). */
export function setGate(ctx, id) {
  return ctx.issue({ t: 'gate', p: ctx.player, id });
}

/**
 * Sets job `id`'s share, the rules' wanted number (jobs and rounds): n -1 (none, not managed) to
 * WANT_MAX, kept in that range. Workers are divided between jobs in proportion to their shares;
 * they change job when they come home.
 */
export function setWant(ctx, id, n) {
  const v = Math.max(WANT_UNMANAGED, Math.min(WANT_MAX, Math.round(Number(n)) || 0));
  return ctx.issue({ t: 'want', p: ctx.player, id, n: v });
}

/** Deletes scroll `id`; its followers walk home and wait there with no job. */
export function deleteScroll(ctx, id) {
  return ctx.issue({ t: 'deleteScroll', p: ctx.player, id });
}

/** Makes a copy of scroll `id` under a new name ("Woodcutter 2"). Returns the new id, or -1. */
export function copyScroll(ctx, id) {
  const slot = findScroll(ctx.world, ctx.player, id);
  if (slot < 0) return -1;
  const m = modelFromRecord(ctx.world.scrolls[slot]);
  m.custom = false;
  m.name = copyName(m.name || 'Custom orders', shelfNames(ctx.world, ctx.player));
  if (!ctx.issue({ t: 'createScroll', p: ctx.player, scroll: toDef(m) })) return -1;
  return ctx.world.lastScrollId;
}

/**
 * Saves the editor's model.
 *   how 'new'       a new scroll on the shelf
 *   how 'custom'    a one-off list (not on the shelf) handed to `handles` at once
 *   how 'all'       changes scroll `id` for every follower
 *   how 'selected'  a copy under a new name, handed to `handles` only (the others keep `id`)
 *   how 'named'     a new scroll on the shelf under the model's own name, handed to `handles`
 * A custom scroll that already has followers joins the shelf with how 'all' and a model whose
 * custom is false (the rules' editScroll turns it into a named scroll in place, followers kept).
 * Returns { ok, id } with the id of the scroll the change went to.
 */
export function saveScroll(ctx, model, { how, id = -1, handles = [] }) {
  const { world, player: p, issue } = ctx;
  const def = toDef(model);
  if (how === 'all') {
    def.custom = model.custom;
    return { ok: issue({ t: 'editScroll', p, id, scroll: def }), id };
  }
  if (how === 'custom') {
    def.custom = true;
    def.name = '';
    if (!handles.length || !issue({ t: 'createScroll', p, scroll: def })) return { ok: false, id: -1 };
    const nid = world.lastScrollId;
    return { ok: issue({ t: 'assign', p, workers: handles, id: nid }), id: nid };
  }
  if (how === 'selected' || how === 'named') {
    def.custom = false;
    // 'named': one-off orders given a name before they were handed out: a scroll on the shelf
    // under exactly that name, handed to `handles` at once.
    if (how === 'selected') def.name = copyName(def.name.trim() || 'Custom orders', shelfNames(world, p));
    else def.name = def.name.trim();
    if (!handles.length || !issue({ t: 'createScroll', p, scroll: def })) return { ok: false, id: -1 };
    const nid = world.lastScrollId;
    return { ok: issue({ t: 'assign', p, workers: handles, id: nid }), id: nid };
  }
  def.custom = false;
  if (!issue({ t: 'createScroll', p, scroll: def })) return { ok: false, id: -1 };
  return { ok: true, id: world.lastScrollId };
}

/**
 * The handles of player p's live workers for which want(i) is true (i: the worker's slot), for
 * selecting a group from the shelf or the roster.
 */
export function workersWhere(world, p, want) {
  const ws = world.workers, out = [];
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] !== W_NONE && ws.owner[i] === p && want(i, ws)) out.push(i);
  }
  return out;
}

/** The handles for a list of slots. */
export function handlesOf(world, slots) {
  return slots.map((i) => workerHandle(world, i));
}
