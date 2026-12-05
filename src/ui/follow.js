// "Follow the diggers" (the cutaway's button, PLAN 4.9): which worker to follow, and the gliding
// point the camera and the cut move along. Pure: no DOM, no WebGL, so it is tested in Node.
//
// Which worker: following always concerns the current selection (the owner found it following a
// worker clicked earlier, after he had selected a whole scroll's workers another way). With
// workers selected it follows, among those digging (or about to: a Dig step under way), the one
// deepest underground, and when none of them digs, the first selected. With nothing selected the
// button keeps its old meaning: the digging worker nearest to the point looked at.
//
// The gliding point: the camera does not jump to the followed worker's tile; it follows the
// place where the worker's figure is drawn (between ticks, already smoothed by figures.js) through
// a critically damped spring, so a digger's stop and go between cells, and a change of the worker
// followed, become an even glide. The cut plane uses a quicker spring of the same kind, so it
// stays at the worker (who must not fall on the removed side of the cut) while still gliding.

import { W_NONE, W_DIG, DIG_NONE } from '../sim/constants.js';
import { groundTop } from '../render/ground.js';

/** The camera's spring (per second): slow enough to smooth a digger's stop and go between cells. */
export const CAMERA_GLIDE = 0.8;
/** The cut plane's spring (per second): quick, so the followed worker stays at the cut. */
export const CUT_GLIDE = 9;

/** Is worker i digging, or on a Dig step that will dig? */
function digs(ws, i) {
  return ws.state[i] === W_DIG || ws.dig[i] !== DIG_NONE;
}

/**
 * The worker slot to follow, or -1. slots: the selected slots (an array; may hold dead or foreign
 * slots, which are passed over). With none usable: the digging worker of `player` nearest to
 * (nearX, nearY) (those digging now before those about to), else -1.
 */
export function chooseFollowed(world, player, slots, nearX, nearY) {
  const ws = world.workers, W = world.width;
  let first = -1, best = -1, bestDepth = -Infinity;
  for (let k = 0; k < slots.length; k++) {
    const i = slots[k];
    if (i < 0 || i >= ws.count || ws.state[i] === W_NONE || ws.owner[i] !== player) continue;
    if (first < 0) first = i;
    if (!digs(ws, i)) continue;
    const depth = groundTop(world, ws.y[i] * W + ws.x[i]) - ws.z[i];
    if (depth > bestDepth) { best = i; bestDepth = depth; }
  }
  if (first >= 0) return best >= 0 ? best : first;
  // Nothing selected: the nearest digger, as the button always did.
  let near = -1, nearD = Infinity, nearRank = 9;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== player || !digs(ws, i)) continue;
    const rank = ws.state[i] === W_DIG ? 0 : 1;
    const dx = ws.x[i] + 0.5 - nearX, dy = ws.y[i] + 0.5 - nearY, d = dx * dx + dy * dy;
    if (rank < nearRank || (rank === nearRank && d < nearD)) { near = i; nearD = d; nearRank = rank; }
  }
  return near;
}

/**
 * Who is followed, kept in step with the selection (ui/select.js) whichever way it changes: a
 * click, a box, a double tap, a shelf card, the roster, the stuck badge, the waiting button all
 * go through the selection, which bumps its version. The fault this replaces: the worker chosen
 * when following began was kept, so a selection made another way was ignored.
 *   start(x, y)  begins following; false if there is nobody to follow
 *   update()     once a frame: the slot followed now, or -1 when following has ended
 * When the selection empties, following ends (the camera stays where it is): the player has let
 * go of the workers it concerned, and moving the camera to some other digger he did not choose
 * would be the very surprise the owner reported. With nothing selected when it starts, it follows
 * the nearest digger (the button's old meaning) until a selection is made.
 */
export function createFollower(world, player, selection) {
  let slot = -1, version = -1, bySelection = false, nearX = 0, nearY = 0;
  function choose() {
    const slots = selection.liveSlots();
    bySelection = slots.length > 0;
    slot = chooseFollowed(world, player, slots, nearX, nearY);
    version = selection.version;
    return slot;
  }
  const f = {
    get slot() { return slot; },
    get active() { return slot >= 0; },
    start(x, y) { nearX = x; nearY = y; return choose() >= 0; },
    stop() { slot = -1; },
    update() {
      if (slot < 0) return -1;
      const ws = world.workers;
      if (selection.version !== version) {
        if (selection.size === 0 && bySelection) { version = selection.version; slot = -1; return -1; }
        if (selection.size > 0) return choose();
        version = selection.version; // emptied, but following did not come from a selection
      }
      if (slot >= ws.count || ws.state[slot] === W_NONE || ws.owner[slot] !== player) {
        // The worker followed died: the next one by the same rule, from where the view is.
        nearX = ws.x[slot] + 0.5; nearY = ws.y[slot] + 0.5;
        return choose();
      }
      return slot;
    },
  };
  return f;
}

/** The camera's sense of the followed worker's pace: its speed averaged over this many seconds. */
export const CAMERA_PACE_SECONDS = 4;
const PACE_MAX = 4; // tiles a second: a faster jump of the target (another worker) is not a pace
/** The camera's spring stiffens by this much per tile beyond FAR_FROM tiles behind. */
export const CAMERA_FAR = 0.8;
const FAR_FROM = 1.2;
const DAMP_HOLD = 1; // seconds

/**
 * A point that glides after a moving target: a critically damped spring of `rate` per second
 * (no overshoot, and its speed never jumps). With `paceSeconds`, the spring is pulled along at
 * the target's speed averaged over that many seconds: a digger's stop and go between cells (a
 * second or three cutting, then a quick step) becomes an even drift at its average pace instead
 * of a glide that starts and stops with every cell, and a walker is followed without lagging far
 * behind. With far, the spring stiffens when the point is far behind (a change of the worker
 * followed). jump(x, y) puts it there at once (the first frame).
 */
export function createGlide(rate, paceSeconds = 0, far = 0) {
  const g = {
    x: 0, y: 0, vx: 0, vy: 0, rate, started: false,
    // The target's last place and its averaged speed.
    lx: 0, ly: 0, px: 0, py: 0, wd: rate,
    jump(x, y) { g.x = x; g.y = y; g.vx = 0; g.vy = 0; g.lx = x; g.ly = y; g.px = 0; g.py = 0; g.started = true; },
    /** One frame of dt seconds toward (tx, ty). */
    to(tx, ty, dt) {
      if (!g.started) { g.jump(tx, ty); return; }
      if (!(dt > 0)) return;
      dt = Math.min(dt, 0.25);
      if (paceSeconds > 0) {
        let sx = (tx - g.lx) / dt, sy = (ty - g.ly) / dt;
        const s = Math.hypot(sx, sy);
        if (s > PACE_MAX) { sx = 0; sy = 0; } // a jump, not a walk
        const k = Math.min(1, dt / paceSeconds);
        g.px += (sx - g.px) * k; g.py += (sy - g.py) * k;
      }
      g.lx = tx; g.ly = ty;
      // With far, the spring stiffens the further the point is behind (beyond FAR_FROM tiles): a
      // change of the worker followed takes a second or two, not several. Its damping keeps the
      // stiffest value for about a second, so it does not overshoot as it arrives.
      const off = Math.hypot(tx - g.x, ty - g.y);
      const w = g.rate * (1 + (far > 0 && off > FAR_FROM ? (off - FAR_FROM) * far : 0));
      g.wd = Math.max(w, g.rate, g.wd * Math.exp(-dt / DAMP_HOLD));
      const wd = g.wd;
      // Small sub-steps keep the spring steady when a frame comes late.
      const steps = Math.max(1, Math.ceil(dt / 0.02)), h = dt / steps;
      for (let k = 0; k < steps; k++) {
        g.vx += (w * w * (tx - g.x) - 2 * wd * (g.vx - g.px)) * h;
        g.vy += (w * w * (ty - g.y) - 2 * wd * (g.vy - g.py)) * h;
        g.x += g.vx * h;
        g.y += g.vy * h;
      }
    },
    stop() { g.started = false; g.vx = 0; g.vy = 0; g.px = 0; g.py = 0; },
  };
  return g;
}
