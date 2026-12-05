// "+5" over the door (the owner, after the first play of 0.1: "I never saw my stone count go up").
// When one of the player's workers puts its load into the stock at its castle, a small "+5" with
// the resource's icon rises from the home tile for a second, and that resource's number on the
// bar pulses once; "-2" the same way when a worker takes something out of the stock there.
//
// It watches the workers' loads (typed arrays, once a frame): a load that empties next to the
// door went into the stock; one that fills there came out of it. Only for the player's own
// castle, only when the door is on the screen. A small fixed pool of labels is reused: nothing
// is made per frame, and a label's words are written only when it starts.

import { W_NONE, RESOURCES } from '../sim/constants.js';
import { RESOURCE_ICONS } from '../render/markers.js';
import { projectPoint } from './labels.js';

const POOL = 6;              // labels at once at most
const LIFE_MS = 1100;        // how long one rises
const RISE_PX = 38;          // how far it rises
const NEAR_DOOR = 3;         // tiles from the home tile that count as "at the castle"

/**
 * Which change of a worker's load counts as the stock changing at the castle: returns the
 * amount the stock gained (positive), lost (negative) or 0. was/now: its load before and after;
 * nearDoor: it stands by its castle's door. Pure, for the tests.
 */
export function stockChange(was, now, nearDoor) {
  if (!nearDoor || was === now) return 0;
  return was - now; // emptied into the stock: +; filled from it: -
}

/**
 * root: the HUD. world, player, cam. bar: the resource bar (its `.res[data-r]` items pulse).
 * pic(name, px): an icon of the marker sheet as HTML.
 */
export function createStockEffects(root, { world, player, cam, bar, pic }) {
  const castle = world.castles.find((c) => c.owner === player) || null;
  let lastLoad = new Int16Array(0), lastRes = new Uint8Array(0), lastGen = new Uint16Array(0);
  const labels = [];
  for (let k = 0; k < POOL; k++) {
    const el = document.createElement('div');
    el.className = 'stock-fx';
    el.hidden = true;
    root.appendChild(el);
    labels.push({ el, t0: -1e9, x: 0, y: 0, z: 0, live: false });
  }
  const resEls = RESOURCES.map((_, r) => bar.querySelector(`.res[data-r="${r}"]`));
  const P = new Float64Array(2);
  let next = 0;
  // The stock as last seen: a change counts only when the stock of that resource moved the same
  // way (a load dropped as a pile by the door, or gathered beside it, is not the stock).
  const R = RESOURCES.length, lastStock = new Int32Array(R), moved = new Int32Array(R);
  for (let r = 0; r < R; r++) lastStock[r] = world.stock[player * R + r];
  const stats = { shown: 0 };

  function grow(n) {
    const a = new Int16Array(n), b = new Uint8Array(n), c = new Uint16Array(n);
    a.set(lastLoad); b.set(lastRes); c.set(lastGen);
    lastLoad = a; lastRes = b; lastGen = c;
  }

  /** Starts a label: amount n (signed) of resource r at world point (x, y, z), if on screen. */
  function show(n, r, x, y, z, cssW, cssH, now) {
    if (!projectPoint(cam.viewProj, x, y, z, cssW, cssH, P) || P[0] < 0 || P[1] < 0 || P[0] > cssW || P[1] > cssH) return false;
    const l = labels[next];
    next = (next + 1) % POOL;
    l.t0 = now; l.x = x; l.y = y; l.z = z; l.live = true;
    l.el.className = `stock-fx ${n > 0 ? 'gain' : 'loss'}`;
    l.el.innerHTML = `${pic(RESOURCE_ICONS[r] || 'basket', 15)}<b>${n > 0 ? '+' : '−'}${Math.abs(n)}</b>`;
    l.el.hidden = false;
    // The bar's number pulses once (the animation restarts by taking the class off first).
    const e = resEls[r];
    if (e) {
      e.classList.remove('pulse-gain', 'pulse-loss');
      void e.offsetWidth;
      e.classList.add(n > 0 ? 'pulse-gain' : 'pulse-loss');
    }
    stats.shown++;
    return true;
  }

  /** Once a frame. */
  function update(now, cssW, cssH) {
    const ws = world.workers;
    if (lastLoad.length < ws.capacity) grow(ws.capacity);
    for (let r = 0; r < R; r++) { const v = world.stock[player * R + r]; moved[r] = v - lastStock[r]; lastStock[r] = v; }
    if (castle) {
      const gx = castle.gateX, gy = castle.gateY;
      for (let i = 0; i < ws.count; i++) {
        if (ws.state[i] === W_NONE || ws.owner[i] !== player) { lastLoad[i] = 0; continue; }
        const now_ = ws.loadAmount[i], res = now_ > 0 ? ws.loadRes[i] : lastRes[i];
        if (lastGen[i] !== ws.gen[i]) { lastGen[i] = ws.gen[i]; lastLoad[i] = now_; lastRes[i] = res; continue; }
        const was = lastLoad[i];
        if (was !== now_) {
          const near = Math.abs(ws.x[i] - gx) <= NEAR_DOOR && Math.abs(ws.y[i] - gy) <= NEAR_DOOR;
          const n = stockChange(was, now_, near);
          const r = n > 0 ? lastRes[i] : ws.loadRes[i];
          if (n !== 0 && (n > 0 ? moved[r] > 0 : moved[r] < 0)) show(n, n > 0 ? lastRes[i] : ws.loadRes[i], gx + 0.5, gy + 0.5, world.top[gy * world.width + gx] + 2.2, cssW, cssH, now);
        }
        lastLoad[i] = now_; lastRes[i] = res;
      }
    }
    for (const l of labels) {
      if (!l.live) continue;
      const age = (now - l.t0) / LIFE_MS;
      if (age >= 1 || !projectPoint(cam.viewProj, l.x, l.y, l.z, cssW, cssH, P)) { l.live = false; l.el.hidden = true; continue; }
      l.el.style.transform = `translate(${Math.round(P[0])}px, ${Math.round(P[1] - age * RISE_PX)}px)`;
      l.el.style.opacity = String(age < 0.7 ? 1 : (1 - age) / 0.3);
    }
  }

  return { update, show, stats };
}
