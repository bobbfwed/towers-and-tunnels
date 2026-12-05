// The fog of war on the page (milestone 6): the fog texture's bytes in the three states, the one
// visibility test every layer uses (for a worker, a weapon, a shot, a hut and a piece in each
// state), that every layer showing other players' things really uses it, the minimap's picture
// for a small world, and the camera frame's corners for two turns of the camera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LEVELS, DIRT, TOPSOIL, WATER, FLAG_PATH, PIECE_KEEP, PIECES, DIR_N, SIGHT_WORKER,
} from '../src/sim/constants.js';
import { createWorld, finishBulk } from '../src/sim/world.js';
import { spawnWorker } from '../src/sim/workers.js';
import { addPiece } from '../src/sim/pieces.js';
import { rebuildSight } from '../src/sim/sight.js';
import {
  createFogView, visibleTo, writeFogTexels, fogStateAt, FOG_NEVER, FOG_SEEN, FOG_WATCHED,
  SEE_WORKER, SEE_WEAPON, SEE_SHOT, SEE_HUT, SEE_PIECE, SEE_NATURE, SEE_INFO,
} from '../src/render/fog.js';
import { minimapColours, cameraFrame } from '../src/ui/minimap.js';
import { createCamera, placeCamera, setAspect } from '../src/render/camera.js';
import { LOOK } from '../src/render/palette.js';
import { TEAM_COLOURS } from '../src/render/models.js';

const GROUND = 10;

function flatWorld(size = 64) {
  const w = createWorld(size, size);
  for (let t = 0; t < size * size; t++) {
    w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND);
    w.cells[t * LEVELS + GROUND] = TOPSOIL;
  }
  finishBulk(w);
  return w;
}

/**
 * A world where player 0 watches the square around (10, 10) now, has seen (but no longer watches)
 * the square around (30, 10), and has never seen (50, 50).
 */
function threeStates() {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 30, 10, DIR_N);
  rebuildSight(w);
  w.workers.x[i] = 10; w.workers.tx[i] = 10;
  rebuildSight(w);
  return w;
}

test('the three states, and the fog texture bytes for them', () => {
  const w = threeStates();
  const W = w.width;
  assert.equal(fogStateAt(w, 0, 10 * W + 10), FOG_WATCHED);
  assert.equal(fogStateAt(w, 0, 10 * W + 30), FOG_SEEN);
  assert.equal(fogStateAt(w, 0, 50 * W + 50), FOG_NEVER);
  assert.equal(fogStateAt(w, 1, 10 * W + 10), FOG_NEVER, 'player 1 saw nothing');
  const rgba = new Uint8Array(W * w.height * 4);
  writeFogTexels(w, 0, rgba, 0, 0, W, w.height, 1);
  const texel = (x, y) => Array.from(rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
  // The state now in B (seen) and A (watched); the first write eases from nothing.
  assert.deepEqual(texel(10, 10), [0, 0, 255, 255]);
  assert.deepEqual(texel(30, 10), [0, 0, 255, 0]);
  assert.deepEqual(texel(50, 50), [0, 0, 0, 0]);
  // The next write after an easing ran to its end: what was shown (the old state) moves to R and G.
  writeFogTexels(w, 0, rgba, 0, 0, W, w.height, 1);
  assert.deepEqual(texel(10, 10), [255, 255, 255, 255]);
  assert.deepEqual(texel(30, 10), [255, 0, 255, 0]);
  // Half way through an easing, the starting point is half way: nothing jumps.
  w.watch.fill(0);
  writeFogTexels(w, 0, rgba, 10, 10, 11, 11, 1);
  assert.deepEqual(texel(10, 10), [255, 255, 255, 0]);
  writeFogTexels(w, 0, rgba, 10, 10, 11, 11, 0.5);
  assert.deepEqual(texel(10, 10), [255, 128, 255, 0]);
  // Only the rectangle asked for is written.
  assert.deepEqual(texel(11, 10), [255, 255, 255, 255]);
});

test('visibleTo: workers, weapons, shots, huts and pieces in each state', () => {
  const w = threeStates();
  const fv = createFogView(w, 0, true);
  const other = 1;
  const at = { watched: [10, 10], seen: [30, 10], never: [50, 50] };
  // Things that move and act need the tile watched now.
  for (const kind of [SEE_WORKER, SEE_WEAPON, SEE_SHOT, SEE_HUT, SEE_INFO]) {
    assert.equal(visibleTo(fv, kind, other, ...at.watched), true, `kind ${kind} watched`);
    assert.equal(visibleTo(fv, kind, other, ...at.seen), false, `kind ${kind} seen before`);
    assert.equal(visibleTo(fv, kind, other, ...at.never), false, `kind ${kind} never seen`);
  }
  // Pieces and nature show wherever the tile was ever seen.
  for (const kind of [SEE_PIECE, SEE_NATURE]) {
    const owner = kind === SEE_NATURE ? -1 : other;
    assert.equal(visibleTo(fv, kind, owner, ...at.watched), true);
    assert.equal(visibleTo(fv, kind, owner, ...at.seen), true);
    assert.equal(visibleTo(fv, kind, owner, ...at.never), false);
  }
  // A piece covering several tiles shows when any of them was seen.
  const R = SIGHT_WORKER;
  assert.equal(visibleTo(fv, SEE_PIECE, other, 30 + R, 10, 30 + R + 4, 14), true);
  assert.equal(visibleTo(fv, SEE_PIECE, other, 30 + R + 1, 10, 30 + R + 4, 14), false);
  // The player's own things always show, even never seen; nature is nobody's.
  for (const kind of [SEE_WORKER, SEE_WEAPON, SEE_SHOT, SEE_HUT, SEE_PIECE, SEE_INFO]) {
    assert.equal(visibleTo(fv, kind, 0, ...at.never), true, `own kind ${kind}`);
  }
  assert.equal(visibleTo(fv, SEE_NATURE, 0, ...at.never), false);
  // A shot in flight: fractions are rounded down; outside the map is not visible.
  assert.equal(visibleTo(fv, SEE_SHOT, other, 10.9, 10.2), true);
  assert.equal(visibleTo(fv, SEE_SHOT, other, -3, 10), false);
  // With the fog off, or with no fog view, everything shows.
  const off = createFogView(w, 0, false);
  for (const kind of [SEE_WORKER, SEE_WEAPON, SEE_SHOT, SEE_HUT, SEE_PIECE, SEE_NATURE, SEE_INFO]) {
    assert.equal(visibleTo(off, kind, other, ...at.never), true);
    assert.equal(visibleTo(null, kind, other, ...at.never), true);
  }
  // Another viewer sees by his own sight.
  fv.player = 1;
  assert.equal(visibleTo(fv, SEE_WORKER, 0, ...at.watched), false);
});

test('every layer that shows other players\' things asks visibleTo', () => {
  const files = ['render/figures.js', 'render/objects.js', 'render/pieces.js', 'render/engines.js',
    'render/effects.js', 'render/markers.js', 'ui/minimap.js', 'ui/castle.js'];
  for (const f of files) {
    const src = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.match(src, /import \{[^}]*\bvisibleTo\b[^}]*\} from '\.\.?\/(render\/)?fog\.js'/, `${f} imports visibleTo`);
    assert.ok((src.match(/visibleTo\(/g) || []).length >= 1, `${f} calls visibleTo`);
  }
});

test('the minimap picture: fog states, ground, water, road, castle', () => {
  const w = threeStates();
  const W = w.width;
  // A road tile and a pond in the watched square; a keep of player 1 seen before.
  w.flags[12 * W + 12] |= FLAG_PATH;
  w.cells[(8 * W + 8) * LEVELS + GROUND + 1] = WATER;
  const s = addPiece(w, PIECE_KEEP, 1, 28, 6, GROUND + 1);
  assert.ok(s >= 0);
  const rgba = new Uint8ClampedArray(W * w.height * 4);
  minimapColours(w, 0, true, rgba, 0, 0, W, w.height);
  const px = (x, y) => Array.from(rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 3));
  assert.deepEqual(px(50, 50), LOOK.fog.mapNever, 'never seen: dark');
  // Watched grass at level 10: between the dark and light grass by height.
  const k = (GROUND - 6) / 20, g = LOOK.grassDark.map((v, j) => Math.round(v + (LOOK.grassLight[j] - v) * k));
  assert.deepEqual(px(10, 10), g, 'watched grass');
  assert.deepEqual(px(12, 12), LOOK.road, 'road');
  assert.deepEqual(px(8, 8), LOOK.water.shallow, 'water');
  // Seen before: dimmer and greyer than the same grass watched.
  const seen = px(35, 10);
  assert.ok(seen[1] < g[1] * 0.75 && seen[0] < g[0], `dimmed ${seen}`);
  // The keep, seen before: its team colour, dimmed the same way.
  const keep = px(28 + 1, 6 + 1), team = TEAM_COLOURS[1];
  const l = team[0] * 0.3 + team[1] * 0.59 + team[2] * 0.11;
  assert.deepEqual(keep, [Math.round((l + (team[0] - l) * LOOK.fog.mapDim) * 0.62),
    Math.round((l + (team[1] - l) * LOOK.fog.mapDim) * 0.62), Math.round((l + (team[2] - l) * LOOK.fog.mapDim) * 0.66)]);
  // With the fog off everything is in its own colours.
  minimapColours(w, 0, false, rgba, 0, 0, W, w.height);
  assert.deepEqual(px(50, 50), g);
  assert.deepEqual(px(29, 7), team);
  assert.equal(PIECES[PIECE_KEEP].size[0] >= 2, true);
});

test('the camera frame on the minimap turns with the camera', () => {
  const w = flatWorld();
  const cam = createCamera(w);
  setAspect(cam, 1600, 900);
  const out = new Float64Array(8);
  const corner = (k) => [out[k * 2], out[k * 2 + 1]];
  // Looking north: the far (top) edge lies north of the near one and is wider; symmetric.
  placeCamera(cam, { x: 32, y: 32, distance: 40, turn: 0, tilt: (50 * Math.PI) / 180 });
  cameraFrame(cam, 1600, 900, out);
  let [tl, tr, br, bl] = [0, 1, 2, 3].map(corner);
  assert.ok(tl[1] < bl[1] && tr[1] < br[1], 'top edge to the north');
  assert.ok(tr[0] - tl[0] > br[0] - bl[0], 'the far edge is wider');
  assert.ok(Math.abs((tl[0] + tr[0]) / 2 - 32) < 1e-6 && Math.abs((bl[0] + br[0]) / 2 - 32) < 1e-6, 'centred');
  assert.ok(bl[1] > 32 && tl[1] < 32, 'the point looked at is inside');
  // A quarter turn: looking east, the far edge lies east, the screen's right is south.
  placeCamera(cam, { turn: Math.PI / 2 });
  cameraFrame(cam, 1600, 900, out);
  [tl, tr, br, bl] = [0, 1, 2, 3].map(corner);
  assert.ok(tl[0] > bl[0] && tr[0] > br[0], 'top edge to the east');
  assert.ok(tr[1] > tl[1] && br[1] > bl[1], 'right side to the south');
  assert.ok(Math.abs((tl[1] + tr[1]) / 2 - 32) < 1e-6, 'centred');
  // Nearly level: the top corners would meet the ground far off, so they stop at the haze.
  placeCamera(cam, { turn: 0, tilt: (25 * Math.PI) / 180 });
  cameraFrame(cam, 1600, 900, out);
  const far = Math.hypot(out[0] - cam.eye[0], out[1] - cam.eye[1]);
  assert.ok(far <= cam.fogEnd + 1e-6, `${far} within the haze ${cam.fogEnd}`);
});
