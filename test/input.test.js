// The movement keys once stopped the whole game: the "player moved the view by hand" callback
// had the same name as the pointer handler inside createInput, so a key press called the pointer
// handler with no event and every following frame threw. These tests press keys and drag with a
// stand-in for the browser's canvas and window, and check that nothing throws and that the
// callback is the one that gets called. They also check the selection gestures: a click is a
// tap, Shift is passed on, two quick clicks are a double tap, Shift + drag draws a box (and does
// not move the camera), and on a touch screen a finger held a third of a second then dragged
// draws a box while a plain drag still moves the camera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/sim/world.js';
import { createCamera } from '../src/render/camera.js';
import { createInput, HOLD_MS } from '../src/ui/input.js';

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
  const log = { moved: 0, taps: [], doubles: [], boxes: [], hovers: [] };
  let clock = 1000;
  const input = createInput(canvas, cam, {
    heightAt: () => 1,
    onTap: (x, y, info) => log.taps.push({ x, y, ...info }),
    onDoubleTap: (x, y, info) => log.doubles.push({ x, y, ...info }),
    onBox: (phase, x0, y0, x1, y1, info) => log.boxes.push({ phase, x0, y0, x1, y1, ...info }),
    onHover: (x, y) => log.hovers.push([x, y]),
    onUserMove: () => { log.moved++; },
    now: () => clock,
  });
  const key = (code) => ({ code, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
  const pointer = (x, y, extra = {}) => ({
    pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: x, clientY: y, shiftKey: false,
    type: 'pointermove', preventDefault() {}, ...extra,
  });
  const c = listeners.canvas;
  const down = (x, y, extra) => c.pointerdown(pointer(x, y, { type: 'pointerdown', ...extra }));
  const move = (x, y, extra) => c.pointermove(pointer(x, y, extra));
  const up = (x, y, extra) => c.pointerup(pointer(x, y, { type: 'pointerup', buttons: 0, ...extra }));
  const wait = (ms) => { clock += ms; };
  return { listeners, cam, input, key, down, move, up, wait, log };
}

test('holding a movement key moves the view, tells the page, and does not throw', () => {
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft']) {
    const s = makeStage();
    const x0 = s.cam.goal.x, y0 = s.cam.goal.y;
    s.listeners.window.keydown(s.key(code));
    for (let frame = 0; frame < 5; frame++) s.input.update(1 / 60);
    s.listeners.window.keyup(s.key(code));
    assert.ok(s.cam.goal.x !== x0 || s.cam.goal.y !== y0, `${code} moved the view`);
    assert.ok(s.log.moved > 0, `${code} reported a move by hand`);
  }
});

test('turn, tilt and zoom keys do not throw and do not count as moving over the ground', () => {
  for (const code of ['KeyQ', 'KeyE', 'KeyR', 'KeyF', 'Equal', 'Minus']) {
    const s = makeStage();
    s.listeners.window.keydown(s.key(code));
    for (let frame = 0; frame < 5; frame++) s.input.update(1 / 60);
    assert.equal(s.log.moved, 0, code);
  }
});

test('the selection keys (H, G, Space, Escape) and the unused T are left to the page: no camera move, nothing thrown', () => {
  const s = makeStage();
  const g0 = { ...s.cam.goal };
  for (const code of ['KeyH', 'KeyT', 'KeyG', 'Space', 'Escape']) {
    s.listeners.window.keydown(s.key(code));
    s.input.update(1 / 60);
    s.listeners.window.keyup(s.key(code));
  }
  assert.deepEqual({ ...s.cam.goal }, g0);
});

test('dragging with the mouse does not throw and reports a move by hand', () => {
  const s = makeStage();
  s.down(400, 225);
  s.move(430, 250);
  s.move(460, 270);
  s.up(460, 270);
  assert.ok(s.log.moved > 0);
  assert.equal(s.log.taps.length, 0, 'a drag is not a tap');
  assert.equal(s.log.boxes.length, 0, 'a plain drag draws no box');
});

test('a click is a tap; with Shift it says so; a quick second click on the spot is a double tap', () => {
  const s = makeStage();
  s.down(300, 200); s.up(300, 200);
  assert.equal(s.log.taps.length, 1);
  assert.deepEqual([s.log.taps[0].x, s.log.taps[0].y, s.log.taps[0].shift, s.log.taps[0].touch], [300, 200, false, false]);
  s.wait(150);
  s.down(303, 201); s.up(303, 201);
  assert.equal(s.log.doubles.length, 1, 'double tap');
  assert.equal(s.log.taps.length, 1, 'the second click is not also a plain tap');
  s.wait(1000);
  s.down(500, 300, { shiftKey: true }); s.up(500, 300, { shiftKey: true });
  assert.equal(s.log.taps.length, 2);
  assert.equal(s.log.taps[1].shift, true, 'Shift-click');
  s.wait(1000);
  s.down(100, 100); s.up(100, 100);
  s.wait(600);
  s.down(100, 100); s.up(100, 100);
  assert.equal(s.log.doubles.length, 1, 'too slow for a double tap');
  assert.equal(s.log.taps.length, 4);
});

test('Shift + left-drag draws a box and does not move the camera', () => {
  const s = makeStage();
  const g0 = { ...s.cam.goal };
  s.down(100, 100, { shiftKey: true });
  s.move(150, 140, { shiftKey: true });
  s.move(220, 180, { shiftKey: true });
  s.up(220, 180, { shiftKey: true });
  const phases = s.log.boxes.map((b) => b.phase);
  assert.deepEqual(phases, ['move', 'move', 'end']);
  const end = s.log.boxes.at(-1);
  assert.deepEqual([end.x0, end.y0, end.x1, end.y1, end.shift], [100, 100, 220, 180, true]);
  assert.equal(s.log.taps.length, 0, 'a box is not a tap');
  assert.equal(s.log.moved, 0);
  assert.deepEqual({ ...s.cam.goal }, g0);
});

test('touch: hold a third of a second then drag draws a box; a plain drag moves the camera; a tap is a tap', () => {
  const finger = { pointerType: 'touch', pointerId: 7 };
  let s = makeStage();
  s.down(200, 200, finger);
  s.wait(HOLD_MS + 10);
  s.input.update(1 / 60);                    // the hold arms the box with no move needed
  assert.equal(s.log.boxes.at(-1).phase, 'arm');
  s.move(260, 250, finger);
  s.move(320, 300, finger);
  s.up(320, 300, finger);
  assert.deepEqual(s.log.boxes.map((b) => b.phase), ['arm', 'move', 'move', 'end']);
  assert.deepEqual([s.log.boxes.at(-1).x0, s.log.boxes.at(-1).y0, s.log.boxes.at(-1).touch], [200, 200, true]);
  assert.equal(s.log.moved, 0, 'the box did not move the camera');
  assert.equal(s.log.taps.length, 0);

  s = makeStage();
  s.down(200, 200, finger);
  s.wait(60);
  s.move(240, 230, finger);
  s.move(280, 260, finger);
  s.up(280, 260, finger);
  assert.equal(s.log.boxes.length, 0, 'moved before the hold time: no box');
  assert.ok(s.log.moved > 0, 'a plain drag moves the camera');

  s = makeStage();
  s.down(200, 200, finger); s.wait(80); s.up(200, 200, finger);
  assert.equal(s.log.taps.length, 1);
  assert.equal(s.log.taps[0].touch, true);
  s.wait(120);
  s.down(205, 198, finger); s.up(205, 198, finger);
  assert.equal(s.log.doubles.length, 1, 'double tap by finger');

  // A second finger during a hold cancels the box and pinches.
  s = makeStage();
  s.down(200, 200, finger);
  s.wait(HOLD_MS + 10);
  s.input.update(1 / 60);
  s.down(400, 200, { pointerType: 'touch', pointerId: 8 });
  assert.equal(s.log.boxes.at(-1).phase, 'cancel');
});

test('the mouse moving with no button down reports where it hovers; leaving the canvas clears it', () => {
  const s = makeStage();
  s.move(120, 80, { buttons: 0 });
  assert.deepEqual(s.log.hovers.at(-1), [120, 80]);
  s.listeners.canvas.pointerleave({ pointerType: 'mouse' });
  assert.deepEqual(s.log.hovers.at(-1), [null, null]);
});
