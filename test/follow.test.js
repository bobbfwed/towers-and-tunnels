// "Follow the diggers" (src/ui/follow.js) and the gliding cut (src/render/cut.js): which worker is
// followed as the selection changes in any way, and that the camera's point glides evenly after
// a digger's stop and go instead of jumping from tile to tile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { W_DIG, DIG_DOWN } from '../src/sim/constants.js';
import { createWorld, finishBulk } from '../src/sim/world.js';
import { spawnWorker, killWorker } from '../src/sim/workers.js';
import { createSelection } from '../src/ui/select.js';
import { chooseFollowed, createFollower, createGlide, CAMERA_GLIDE, CAMERA_PACE_SECONDS, CAMERA_FAR, CUT_GLIDE } from '../src/ui/follow.js';
import { glidingCut, cutFor } from '../src/render/cut.js';

/** Ground 10 high over a 32 by 32 map; player 0's workers in slots 0 to 5, player 1's in 6. */
function world() {
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let z = 1; z <= 10; z++) w.cells[(y * 32 + x) * 48 + z] = 2;
  finishBulk(w);
  for (let k = 0; k < 7; k++) spawnWorker(w, k === 6 ? 1 : 0, 2 + k * 4, 5, 0);
  return w;
}
/** Worker i digs, standing `depth` levels below the surface. */
function dig(w, i, depth) { w.workers.state[i] = W_DIG; w.workers.dig[i] = DIG_DOWN; w.workers.z[i] = 11 - depth; }

test('following: the deepest digger of the selection, else the first selected', () => {
  const w = world();
  dig(w, 1, 2); dig(w, 3, 6); dig(w, 4, 1);
  assert.equal(chooseFollowed(w, 0, [0, 1, 3, 4], 0, 0), 3, 'the deepest of the diggers selected');
  assert.equal(chooseFollowed(w, 0, [0, 2, 5], 0, 0), 0, 'nobody selected digs: the first');
  assert.equal(chooseFollowed(w, 0, [6, 2], 0, 0), 2, 'another player\'s worker is passed over');
});

test('following with nothing selected: the digger nearest to the view, as before', () => {
  const w = world();
  dig(w, 1, 2); dig(w, 4, 2);
  assert.equal(chooseFollowed(w, 0, [], 18, 5), 4);
  assert.equal(chooseFollowed(w, 0, [], 0, 5), 1);
  assert.equal(chooseFollowed(world(), 0, [], 0, 0), -1, 'no digger: nobody');
});

test('the fault of 0.1.00: a new selection made another way changes who is followed', () => {
  const w = world(), sel = createSelection(w, 0);
  dig(w, 1, 3); dig(w, 4, 5);
  // The owner clicked a miner and followed it ...
  sel.set([1]);
  const f = createFollower(w, 0, sel);
  assert.ok(f.start(0, 0));
  assert.equal(f.update(), 1);
  // ... then selected a scroll's workers from its card (not a click on a worker): the follow
  // moves to them, the deepest digger among them.
  sel.set([2, 4, 5]);
  assert.equal(f.update(), 4, 'the new selection\'s digger, not the one clicked before');
  // A selection of workers none of whom digs: the first of them.
  sel.set([5, 2]);
  assert.equal(f.update(), 5);
  // Box, double tap, roster, badges: all change the selection the same way; add and toggle too.
  sel.add([4]);
  assert.equal(f.update(), 4);
  sel.toggle(4);
  assert.equal(f.update(), 5);
  // The selection emptied: following ends.
  sel.clear();
  assert.equal(f.update(), -1);
  assert.equal(f.active, false);
});

test('following started with nothing selected keeps its digger until a selection is made; a death passes it on', () => {
  const w = world(), sel = createSelection(w, 0);
  dig(w, 1, 3); dig(w, 2, 1);
  const f = createFollower(w, 0, sel);
  assert.ok(f.start(6, 5));
  assert.equal(f.update(), 1, 'nearest digger to the view');
  sel.set([]); // an empty selection set again: nothing to change
  assert.equal(f.update(), 1);
  killWorker(w, 1);
  assert.equal(f.update(), 2, 'its digger died: the next digger');
  sel.set([3]);
  assert.equal(f.update(), 3, 'a selection is made: it is followed');
});

test('the gliding cut stands half a tile in front of the worker and keeps a whole slice', () => {
  const w = { width: 40, height: 30 };
  const g = {};
  // Looking north (quarter 0): the cut runs along a row, the south side (greater y) goes.
  glidingCut(0, 7.5, 10.5, w.height, g);
  assert.deepEqual([g.tile, g.shift, g.axis], [10, 0, 1], 'at the tile middle: exactly the old cut');
  // Between rows 10 and 11 (both open: it walks from one to the other), the plane is at 11.3,
  // half a tile in front of it, and the slice is the row the plane runs through.
  glidingCut(0, 7.5, 10.8, w.height, g);
  assert.equal(g.tile, 11);
  const cut = cutFor(0, 7, g.tile, w);
  assert.ok(Math.abs(cut.c + g.shift - 11.3) < 1e-9, `plane ${cut.c + g.shift}`);
  assert.ok(g.shift <= 0 && g.shift > -1, 'within the slice');
  // Looking south (quarter 2): the north side goes; the plane is half a tile north of the worker.
  glidingCut(2, 7.5, 10.2, w.height, g);
  assert.equal(g.tile, 9);
  assert.ok(Math.abs(9 + g.shift - 9.7) < 1e-9, `plane ${9 + g.shift}`);
  // Looking east (quarter 1): a column, the west side goes.
  glidingCut(1, 3.5, 2.5, w.width, g);
  assert.deepEqual([g.tile, g.shift, g.axis], [3, 0, 0]);
  // Moving smoothly, the plane moves smoothly: no step bigger than the move.
  let last = null;
  for (let y = 5; y < 15; y += 0.01) {
    glidingCut(0, 7.5, y, w.height, g);
    const p = g.tile + 1 + g.shift;
    if (last !== null) assert.ok(Math.abs(p - last) < 0.0101, `jump at y ${y.toFixed(2)}: ${last} to ${p}`);
    last = p;
  }
});

test('the camera glides: after a digger\'s stop and go its moves per frame stay near their average', () => {
  // A digger as figures.js draws it: 1.2 s cutting a cell, then a step of one tile at the drawn
  // speed cap (2.7 tiles a second); frames of 1/60 s.
  const dt = 1 / 60, cam = createGlide(CAMERA_GLIDE, CAMERA_PACE_SECONDS, CAMERA_FAR);
  let x = 0, t = 0, phase = 0;
  const moves = [];
  cam.jump(0, 0);
  let lastX = 0;
  for (let k = 0; k < 60 * 14; k++) {
    t += dt;
    phase += dt;
    if (phase > 1.2) { x = Math.min(x + 2.7 * dt, Math.ceil(x - 1e-9 + 1e-6)); if (phase > 1.2 + 1 / 2.7) phase = 0; }
    cam.to(x, 0, dt);
    if (k >= 60 * 4) moves.push(Math.abs(cam.x - lastX)); // after it has settled into the rhythm
    lastX = cam.x;
  }
  const avg = moves.reduce((a, b) => a + b, 0) / moves.length, max = Math.max(...moves);
  assert.ok(avg > 0, 'it moves');
  assert.ok(max <= 2 * avg, `largest frame move ${max.toFixed(4)} against an average ${avg.toFixed(4)}`);
  // The worker stays near the middle of the view: the glide lags it by little.
  assert.ok(Math.abs(cam.x - x) < 1.5, `lag ${Math.abs(cam.x - x)}`);
});

test('a change of the worker followed is a short glide, not a jump', () => {
  const g = createGlide(CAMERA_GLIDE, CAMERA_PACE_SECONDS, CAMERA_FAR), c = createGlide(CUT_GLIDE);
  g.jump(10, 10); c.jump(10, 10);
  let maxG = 0, maxC = 0, lg = 10, lc = 10;
  for (let k = 0; k < 240; k++) {
    g.to(16, 10, 1 / 60); c.to(16, 10, 1 / 60);
    maxG = Math.max(maxG, g.x - lg); maxC = Math.max(maxC, c.x - lc); lg = g.x; lc = c.x;
  }
  assert.ok(maxG < 0.25, `camera moves at most ${maxG} a frame`);
  assert.ok(maxC < 0.7, `cut moves at most ${maxC} a frame`);
  assert.ok(Math.abs(g.x - 16) < 0.5 && Math.abs(c.x - 16) < 0.01, 'and arrives');
  assert.ok(g.x <= 16.15, `hardly any overshoot (${(g.x - 16).toFixed(3)})`);
});
