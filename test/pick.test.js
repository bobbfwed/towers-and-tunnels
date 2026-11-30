// Picking: a ray from the camera finds the first solid cell and the face it came in by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, DIRT, AIR } from '../src/sim/constants.js';
import { createWorld, finishBulk, setCell } from '../src/sim/world.js';
import {
  pickCell, createPick, FACE_TOP, FACE_WEST, FACE_EAST, FACE_NORTH, FACE_BOTTOM, FACE_NONE,
} from '../src/render/pick.js';

/** 32 by 32, solid up to level 10, with a block rising to level 14 at x 20..23. */
function testWorld() {
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const t = x >= 20 && x < 24 ? 14 : 10;
      w.cells.fill(DIRT, (y * 32 + x) * LEVELS + 1, (y * 32 + x) * LEVELS + t + 1);
    }
  }
  finishBulk(w);
  return w;
}

test('a ray from above hits the top cell through its top face', () => {
  const w = testWorld(), p = createPick();
  assert.ok(pickCell(w, 5.5, 7.5, 40, 0, 0, -1, p));
  assert.deepEqual([p.x, p.y, p.z, p.face], [5, 7, 10, FACE_TOP]);
  assert.ok(Math.abs(p.t - 29) < 1e-9); // from 40 down to the top of level 10 (height 11)
  // A slanted ray from high above, like a camera's.
  assert.ok(pickCell(w, 2.5, 30.5, 60, 0.1, -0.5, -0.86, p));
  assert.equal(p.face, FACE_TOP);
  assert.equal(p.z, 10);
});

test('a ray from the side hits the raised block through its west face', () => {
  const w = testWorld(), p = createPick();
  assert.ok(pickCell(w, 1.5, 9.5, 12.5, 1, 0, 0, p));
  assert.deepEqual([p.x, p.y, p.z, p.face], [20, 9, 12, FACE_WEST]);
  assert.ok(pickCell(w, 30.5, 9.5, 13.5, -1, 0, 0, p));
  assert.deepEqual([p.x, p.y, p.z, p.face], [23, 9, 13, FACE_EAST]);
  // Coming from outside the map, the side of the map is entered.
  assert.ok(pickCell(w, 5.5, -10, 4.5, 0, 1, 0, p));
  assert.deepEqual([p.x, p.y, p.z, p.face], [5, 0, 4, FACE_NORTH]);
});

test('a ray finds a hollow: it passes through air and stops at the far wall or ceiling', () => {
  const w = testWorld(), p = createPick();
  setCell(w, 8, 8, 10, AIR);
  setCell(w, 8, 8, 9, AIR);
  assert.ok(pickCell(w, 8.5, 8.5, 30, 0, 0, -1, p));
  assert.deepEqual([p.x, p.y, p.z, p.face], [8, 8, 8, FACE_TOP]);
  // From inside the hollow, looking up: nothing above (the hole is open), so a miss.
  assert.equal(pickCell(w, 8.5, 8.5, 9.5, 0, 0, 1, p), false);
  // Inside solid ground the ray starts in a solid cell: hit at once, no face.
  assert.ok(pickCell(w, 3.5, 3.5, 5.5, 0, 0, 1, p));
  assert.deepEqual([p.x, p.y, p.z, p.face], [3, 3, 5, FACE_NONE]);
  // Under an overhang: the ceiling is hit from below.
  setCell(w, 12, 12, 5, AIR); setCell(w, 13, 12, 5, AIR);
  assert.ok(pickCell(w, 13.5, 12.5, 5.2, -1, 0, 0.1, p));
  assert.equal(p.face === FACE_BOTTOM || p.face === FACE_EAST, true);
});

test('rays that miss the map report a miss', () => {
  const w = testWorld(), p = createPick();
  assert.equal(pickCell(w, -5, -5, 30, -1, 0, -0.2, p), false);      // away from the map
  assert.equal(pickCell(w, 16, 16, 40, 0, 0, 1, p), false);          // straight up
  assert.equal(pickCell(w, 16, 16, 40, 1, 0, 0, p), false);          // level, above everything
  assert.equal(pickCell(w, 50, 16, 5, 0, 1, 0, p), false);           // beside the map
  assert.equal(pickCell(w, 16, 16, 40, 0.3, 0.1, -1, p), true);      // but down and across hits
  assert.equal(pickCell(w, 16, 16, 40, 1, 0.3, -0.3, p), false);     // too shallow: leaves first
});
