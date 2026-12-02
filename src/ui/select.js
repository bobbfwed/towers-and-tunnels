// Selecting workers (PLAN 2 and 4.4). The selection is page state, not game state: a set of
// worker handles of the player at this screen. It drops workers that die (their handles go
// stale), and it changes nothing in the world; orders to the selection go through commands.
//
// Picking happens on the screen, from where the workers were drawn this frame (the marker layer
// keeps each one's feet and head in CSS pixels, `screen`): the pure functions below take that
// list and are tested in Node.

import { W_NONE } from '../sim/constants.js';
import { workerHandle, workerFromHandle } from '../sim/workers.js';
import { pieceAtCell } from '../sim/pieces.js';
import { pickCell } from '../render/pick.js';

export const PICK_RADIUS_MOUSE = 24;   // CSS pixels around the pointer
export const PICK_RADIUS_TOUCH = 36;   // around a finger

/**
 * Distance in CSS pixels from point (px, py) to worker k's drawn body in `screen` (the line from
 * its feet to its head, made a little fat): 0 on the body.
 */
export function bodyDistance(screen, k, px, py) {
  const ax = screen.fx[k], ay = screen.fy[k], bx = screen.hx[k], by = screen.hy[k];
  const vx = bx - ax, vy = by - ay, len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / len2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const dx = px - (ax + vx * t), dy = py - (ay + vy * t);
  const halfWidth = Math.max(2, Math.sqrt(len2) * 0.2);
  return Math.max(0, Math.sqrt(dx * dx + dy * dy) - halfWidth);
}

/**
 * The worker nearest to point (px, py) within `radius` CSS pixels, as an index into `screen`
 * (-1 for none). Nearest means nearest to the drawn body; where the point is on (or equally near
 * to) several bodies, the one in front wins. Only player `player`'s live workers count (the
 * marker layer lists only them anyway; this makes sure). maxDepth: workers further from the
 * eye than this are left out (behind a castle wall the tap landed on).
 */
export function pickWorker(screen, px, py, radius, world, player, maxDepth = Infinity) {
  let best = -1, bestD = Infinity, bestDepth = Infinity;
  const ws = world.workers;
  for (let k = 0; k < screen.n; k++) {
    const i = screen.slot[k];
    if (i >= ws.count || ws.state[i] === W_NONE || ws.owner[i] !== player) continue;
    const depth = screen.depth[k];
    if (depth > maxDepth) continue;
    const d = bodyDistance(screen, k, px, py);
    if (d > radius) continue;
    if (d < bestD - 1e-6 || (Math.abs(d - bestD) <= 1e-6 && depth < bestDepth)) {
      best = k; bestD = d; bestDepth = depth;
    }
  }
  return best;
}

/**
 * How far from the eye (along `forward`, as the marker layer measures a worker's depth) a tap
 * may still reach a worker: where the ray o + t * d hits a cell of a castle piece (a wall, a
 * tower, the keep, a door), a little past that point; Infinity when it hits ground or nothing,
 * so the see-through outlines of workers behind hills stay selectable. `pick` is a reusable
 * record from createPick.
 */
export function tapReach(world, o, d, eye, forward, pick) {
  if (!pickCell(world, o[0], o[1], o[2], d[0], d[1], d[2], pick)) return Infinity;
  if (pieceAtCell(world, pick.x, pick.y, pick.z) < 0) return Infinity;
  const t = pick.t;
  return forward[0] * (o[0] + d[0] * t - eye[0]) + forward[1] * (o[1] + d[1] * t - eye[1]) + forward[2] * (o[2] + d[2] * t - eye[2]) + 0.8;
}

/**
 * The workers whose drawn middle (halfway from feet to head) lies inside the screen rectangle
 * between corners (x0, y0) and (x1, y1), in any order, of player `player`'s live workers.
 * Writes their indices into `screen` to `out` (an array) and returns how many.
 */
export function workersInBox(screen, x0, y0, x1, y1, out, world, player) {
  const ws = world.workers;
  const left = Math.min(x0, x1), right = Math.max(x0, x1), top = Math.min(y0, y1), bottom = Math.max(y0, y1);
  let n = 0;
  for (let k = 0; k < screen.n; k++) {
    const i = screen.slot[k];
    if (i >= ws.count || ws.state[i] === W_NONE || ws.owner[i] !== player) continue;
    const mx = (screen.fx[k] + screen.hx[k]) / 2, my = (screen.fy[k] + screen.hy[k]) / 2;
    if (mx >= left && mx <= right && my >= top && my <= bottom) out[n++] = k;
  }
  return n;
}

/**
 * The selection of player `player`'s workers. Changes bump `version`, so panels redraw only when
 * something changed; `slots` marks the selected worker slots for the markers (call refresh()
 * once a frame: it also drops workers that died).
 */
export function createSelection(world, player) {
  const handles = new Set();
  let slots = new Uint8Array(256);
  const marked = [];        // slots marked in `slots`, to clear them cheaply
  const sel = {
    player,
    version: 0,
    get size() { return handles.size; },
    get slots() { return slots; },
    /** The handles, as an array (for commands). */
    handles() { return [...handles]; },
    /** The live slots, as an array. */
    liveSlots() {
      const out = [];
      for (const h of handles) { const i = workerFromHandle(world, h); if (i >= 0) out.push(i); }
      return out;
    },
    has(slot) { return slot < slots.length && slots[slot] !== 0; },
    clear() { if (handles.size) { handles.clear(); sel.version++; } },
    /** Makes these slots the selection (only the player's own live workers count). */
    set(list) {
      handles.clear();
      for (const i of list) if (own(i)) handles.add(workerHandle(world, i));
      sel.version++;
    },
    /** Adds these slots to the selection. */
    add(list) {
      let changed = false;
      for (const i of list) {
        if (!own(i)) continue;
        const h = workerHandle(world, i);
        if (!handles.has(h)) { handles.add(h); changed = true; }
      }
      if (changed) sel.version++;
    },
    /** Adds slot i, or takes it out if it was selected. */
    toggle(i) {
      if (!own(i)) return;
      const h = workerHandle(world, i);
      if (handles.has(h)) handles.delete(h); else handles.add(h);
      sel.version++;
    },
    /** Selects every worker of the player on the same scroll as slot i (or, like it, on none). */
    sameScroll(i) {
      if (!own(i)) return;
      const ws = world.workers, s = ws.scroll[i], list = [];
      for (let j = 0; j < ws.count; j++) if (ws.state[j] !== W_NONE && ws.owner[j] === player && ws.scroll[j] === s) list.push(j);
      sel.set(list);
    },
    /** Drops dead workers and rebuilds `slots`. Call once a frame. */
    refresh() {
      const ws = world.workers;
      if (slots.length < ws.capacity) slots = new Uint8Array(ws.capacity);
      for (const i of marked) if (i < slots.length) slots[i] = 0;
      marked.length = 0;
      let dropped = false;
      for (const h of handles) {
        const i = workerFromHandle(world, h);
        if (i < 0) { handles.delete(h); dropped = true; continue; }
        slots[i] = 1;
        marked.push(i);
      }
      if (dropped) sel.version++;
    },
  };
  function own(i) {
    const ws = world.workers;
    return i >= 0 && i < ws.count && ws.state[i] !== W_NONE && ws.owner[i] === player;
  }
  return sel;
}
