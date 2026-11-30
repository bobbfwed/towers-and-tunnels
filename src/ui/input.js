// Turns mouse, touch and keys into camera moves, and a click or tap that did not move into a
// "tapped here" callback. It knows nothing about the world beyond one helper it is given: the
// height of the ground under a screen point, so a drag keeps that very point under the finger.
//
//   mouse: left-drag moves over the ground, wheel zooms toward the pointer, right-drag turns
//          (sideways) and tilts (up and down)
//   touch: one finger moves, two fingers pinch to zoom and twist to turn, two fingers dragged
//          up or down together tilt
//   keys:  W A S D or arrows move, Q and E turn, R and F tilt, + and - zoom

import { placeCamera, settleCamera, clampGoal, planePoint } from '../render/camera.js';

const TAP_SLOP = 8;          // CSS pixels a tap may wander and still be a tap
const TAP_MS = 700;
const TURN_PER_PIXEL = 0.006;
const TILT_PER_PIXEL = 0.005;

/**
 * cam: the camera; heightAt(sx, sy): ground height under a CSS-pixel point of the canvas, or
 * null; onTap(sx, sy): called for a click or tap that did not move; onUserMove(): called when
 * the player moves the view over the ground by hand (a drag or the movement keys). It must not
 * be called onMove: that name belongs to the pointer handler below, and sharing it once made
 * every key press call the pointer handler with no event, which stopped the game.
 */
export function createInput(canvas, cam, { heightAt, onTap, onUserMove = null }) {
  const pointers = new Map();     // pointerId -> { x, y, startX, startY, startTime }
  let mode = null;                // 'pan', 'turn' or 'pinch'
  let panId = -1, planeZ = 0, tapId = -1;
  let twoKind = null;             // with two fingers: null (not decided yet), 'tilt' or 'pinch'
  const anchor = new Float64Array(3), p = new Float64Array(3), q = new Float64Array(3);
  const keys = new Set();

  const size = () => canvas.getBoundingClientRect();
  const local = (e) => { const r = size(); return [e.clientX - r.left, e.clientY - r.top]; };

  /** Moves the camera now (goal and current together), so the ground follows the pointer. */
  function moveNow(dx, dy) {
    if (onUserMove && (dx !== 0 || dy !== 0)) onUserMove();
    cam.goal.x += dx; cam.goal.y += dy;
    clampGoal(cam);
    placeCamera(cam, {}, true);
  }

  function startPan(id, x, y) {
    settleCamera(cam);
    const r = size();
    const h = heightAt(x, y);
    planeZ = h ?? cam.z;
    if (!planePoint(cam, x, y, r.width, r.height, planeZ, anchor)) {
      planeZ = cam.z;
      if (!planePoint(cam, x, y, r.width, r.height, planeZ, anchor)) { mode = null; return; }
    }
    mode = 'pan';
    panId = id;
  }

  function pan(x, y) {
    const r = size();
    if (!planePoint(cam, x, y, r.width, r.height, planeZ, p)) return;
    moveNow(anchor[0] - p[0], anchor[1] - p[1]);
  }

  function startPinch() {
    settleCamera(cam);
    mode = 'pinch';
    twoKind = null;
    tapId = -1;
    const [a, b] = [...pointers.values()];
    for (const f of [a, b]) { f.gx = f.x; f.gy = f.y; }
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    planeZ = heightAt(mx, my) ?? cam.z;
  }

  /**
   * Decides what two fingers are doing, once both have moved a little: both sliding the same
   * way up or down is a tilt, anything else a pinch (zoom, twist and move together). The choice
   * holds until a finger lifts, so a tilt does not wobble into a zoom. Browsers report each
   * finger in its own event, which is why this looks at the movement since the gesture began.
   */
  function decideTwo(a, b) {
    const ax = a.x - a.gx, ay = a.y - a.gy, bx = b.x - b.gx, by = b.y - b.gy;
    if (Math.hypot(ax, ay) < TAP_SLOP || Math.hypot(bx, by) < TAP_SLOP) return null;
    const vertical = (dx, dy) => Math.abs(dy) > 1.5 * Math.abs(dx);
    return ay * by > 0 && vertical(ax, ay) && vertical(bx, by) ? 'tilt' : 'pinch';
  }

  /** Two fingers moved from (a0, b0) to (a1, b1) (in one event only one of them moves). */
  function pinch(a0x, a0y, b0x, b0y, a1x, a1y, b1x, b1y) {
    const r = size(), w = r.width, h = r.height;
    const d0 = Math.hypot(b0x - a0x, b0y - a0y), d1 = Math.hypot(b1x - a1x, b1y - a1y);
    if (twoKind === 'tilt') {
      // Each finger's event brings half of the tilt: together, the average of the two.
      cam.goal.tilt += ((a1y - a0y + b1y - b0y) / 2) * TILT_PER_PIXEL;
      clampGoal(cam);
      cam.tilt = cam.goal.tilt;
      placeCamera(cam, {}, true);
      return;
    }
    const m0x = (a0x + b0x) / 2, m0y = (a0y + b0y) / 2, m1x = (a1x + b1x) / 2, m1y = (a1y + b1y) / 2;
    // Pan: the ground under the old midpoint goes to the new midpoint.
    if (planePoint(cam, m0x, m0y, w, h, planeZ, p) && planePoint(cam, m1x, m1y, w, h, planeZ, q)) {
      moveNow(p[0] - q[0], p[1] - q[1]);
    }
    if (!planePoint(cam, m1x, m1y, w, h, planeZ, p)) return;
    const g = cam.goal;
    // Zoom about the point between the fingers.
    if (d0 > 10 && d1 > 10) {
      const before = g.distance;
      g.distance *= d0 / d1;
      clampGoal(cam);
      const f = g.distance / before;
      g.x = p[0] + (g.x - p[0]) * f;
      g.y = p[1] + (g.y - p[1]) * f;
    }
    // Twist about the same point. Turning the fingers clockwise turns the map clockwise,
    // which turns the view's heading the other way.
    let da = Math.atan2(b1y - a1y, b1x - a1x) - Math.atan2(b0y - a0y, b0x - a0x);
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    rotateAbout(p[0], p[1], -da);
    clampGoal(cam);
    placeCamera(cam, {}, true);
  }

  /** Turns the view's heading by `a` while keeping ground point (px, py) where it is. */
  function rotateAbout(px, py, a) {
    const g = cam.goal, c = Math.cos(a), s = Math.sin(a);
    const ox = g.x - px, oy = g.y - py;
    g.x = px + c * ox - s * oy;
    g.y = py + s * ox + c * oy;
    g.turn += a;
  }

  function onDown(e) {
    try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer (tests) cannot be captured */ }
    const [x, y] = local(e);
    pointers.set(e.pointerId, { x, y, startX: x, startY: y, startTime: performance.now() });
    if (e.pointerType === 'mouse') {
      if (e.button === 0) { startPan(e.pointerId, x, y); tapId = e.pointerId; }
      else { settleCamera(cam); mode = 'turn'; tapId = -1; }
    } else if (pointers.size === 1) {
      startPan(e.pointerId, x, y);
      tapId = e.pointerId;
    } else if (pointers.size === 2) {
      startPinch();
    }
    e.preventDefault();
  }

  function onMove(e) {
    const pt = pointers.get(e.pointerId);
    if (!pt) return;
    const [x, y] = local(e);
    const ox = pt.x, oy = pt.y;
    if (tapId === e.pointerId && Math.hypot(x - pt.startX, y - pt.startY) > TAP_SLOP) tapId = -1;
    if (mode === 'pan' && e.pointerId === panId) {
      pt.x = x; pt.y = y;
      pan(x, y);
    } else if (mode === 'turn') {
      pt.x = x; pt.y = y;
      cam.goal.turn -= (x - ox) * TURN_PER_PIXEL;
      cam.goal.tilt += (y - oy) * TILT_PER_PIXEL;
      clampGoal(cam);
    } else if (mode === 'pinch' && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const a0x = a.x, a0y = a.y, b0x = b.x, b0y = b.y;
      pt.x = x; pt.y = y;
      if (!twoKind) twoKind = decideTwo(a, b);
      if (twoKind) pinch(a0x, a0y, b0x, b0y, a.x, a.y, b.x, b.y);
    } else {
      pt.x = x; pt.y = y;
    }
  }

  function onUp(e) {
    const pt = pointers.get(e.pointerId);
    if (!pt) return;
    pointers.delete(e.pointerId);
    if (e.type === 'pointerup' && tapId === e.pointerId && performance.now() - pt.startTime < TAP_MS) {
      onTap(pt.x, pt.y);
    }
    if (tapId === e.pointerId) tapId = -1;
    if (pointers.size === 1 && mode === 'pinch') {
      // One finger left: carry on moving with it.
      const [[id, rest]] = [...pointers.entries()];
      startPan(id, rest.x, rest.y);
    } else if (pointers.size === 0) {
      mode = null;
      panId = -1;
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const [x, y] = local(e);
    const r = size();
    const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    const g = cam.goal, before = g.distance;
    g.distance *= Math.exp(e.deltaY * lines * 0.0012);
    clampGoal(cam);
    const f = g.distance / before;
    const z = heightAt(x, y) ?? cam.z;
    if (planePoint(cam, x, y, r.width, r.height, z, p)) {
      g.x = p[0] + (g.x - p[0]) * f;
      g.y = p[1] + (g.y - p[1]) * f;
      clampGoal(cam);
    }
  }

  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (MOVE_KEYS.has(e.code)) { keys.add(e.code); e.preventDefault(); }
  };
  const onKeyUp = (e) => keys.delete(e.code);
  const onBlur = () => keys.clear();

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  /** Applies held keys; call once per frame with the time since the last frame in seconds. */
  function update(dt) {
    if (keys.size === 0) return;
    const g = cam.goal;
    const step = g.distance * 0.9 * dt;
    const fx = Math.sin(g.turn), fy = -Math.cos(g.turn);   // forward on the ground
    const has = (a, b) => keys.has(a) || (b && keys.has(b));
    let mx = 0, my = 0;
    if (has('KeyW', 'ArrowUp')) my += 1;
    if (has('KeyS', 'ArrowDown')) my -= 1;
    if (has('KeyD', 'ArrowRight')) mx += 1;
    if (has('KeyA', 'ArrowLeft')) mx -= 1;
    if (onUserMove && (mx !== 0 || my !== 0)) onUserMove();
    g.x += (fx * my - fy * mx) * step;
    g.y += (fy * my + fx * mx) * step;
    if (has('KeyQ')) g.turn -= 1.6 * dt;
    if (has('KeyE')) g.turn += 1.6 * dt;
    if (has('KeyR')) g.tilt += 0.9 * dt;
    if (has('KeyF')) g.tilt -= 0.9 * dt;
    if (has('Equal', 'NumpadAdd')) g.distance *= Math.exp(-1.6 * dt);
    if (has('Minus', 'NumpadSubtract')) g.distance *= Math.exp(1.6 * dt);
    clampGoal(cam);
  }

  return { update };
}

const MOVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract',
]);
