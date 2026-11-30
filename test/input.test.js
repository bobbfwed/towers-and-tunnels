// The movement keys once stopped the whole game: the "player moved the view by hand" callback
// had the same name as the pointer handler inside createInput, so a key press called the pointer
// handler with no event and every following frame threw. These tests press keys and drag with a
// stand-in for the browser's canvas and window, and check that nothing throws and that the
// callback is the one that gets called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.js';
import { createCamera } from '../src/render/camera.js';
import { createInput } from '../src/ui/input.js';

function makeStage() {
  const listeners = { canvas: {}, window: {} };
  const canvas = {
    addEventListener: (type, fn) => { listeners.canvas[type] = fn; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 450 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  };
  globalThis.window = { addEventListener: (type, fn) => { listeners.window[type] = fn; } };
  const world = createWorld(32, 32);
  const cam = createCamera(world);
  let moved = 0, tapped = 0;
  const input = createInput(canvas, cam, {
    heightAt: () => 1, onTap: () => { tapped++; }, onUserMove: () => { moved++; },
  });
  const key = (code) => ({ code, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
  const pointer = (x, y, extra = {}) => ({
    pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: x, clientY: y,
    preventDefault() {}, ...extra,
  });
  return { listeners, cam, input, key, pointer, counts: () => ({ moved, tapped }) };
}

test('holding a movement key moves the view, tells the page, and does not throw', () => {
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft']) {
    const s = makeStage();
    const x0 = s.cam.goal.x, y0 = s.cam.goal.y;
    s.listeners.window.keydown(s.key(code));
    for (let frame = 0; frame < 5; frame++) s.input.update(1 / 60);
    s.listeners.window.keyup(s.key(code));
    assert.ok(s.cam.goal.x !== x0 || s.cam.goal.y !== y0, `${code} moved the view`);
    assert.ok(s.counts().moved > 0, `${code} reported a move by hand`);
  }
});

test('turn, tilt and zoom keys do not throw and do not count as moving over the ground', () => {
  for (const code of ['KeyQ', 'KeyE', 'KeyR', 'KeyF', 'Equal', 'Minus']) {
    const s = makeStage();
    s.listeners.window.keydown(s.key(code));
    for (let frame = 0; frame < 5; frame++) s.input.update(1 / 60);
    assert.equal(s.counts().moved, 0, code);
  }
});

test('dragging with the mouse does not throw and reports a move by hand', () => {
  const s = makeStage();
  s.listeners.canvas.pointerdown(s.pointer(400, 225));
  s.listeners.canvas.pointermove(s.pointer(430, 250));
  s.listeners.canvas.pointermove(s.pointer(460, 270));
  s.listeners.canvas.pointerup(s.pointer(460, 270, { buttons: 0 }));
  assert.ok(s.counts().moved > 0);
  assert.equal(s.counts().tapped, 0, 'a drag is not a tap');
});
