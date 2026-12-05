// The area around a worker (the owner's rule, PLAN section 2): a worker whose step looks for
// something (Collect, Drop at a store, Take, Build, Smelt iron, Make tool) notices the nearest
// right thing within SENSE_RADIUS tiles each way and walks straight to it. When exactly one worker
// is selected and its current step looks, the edge of that square is drawn faintly on the ground,
// with a thin line from the worker to what it walks toward (sensedTarget). Both go into the
// trail layer's area part: no draw call of their own. They are rebuilt only when the worker's
// tile, its step or its target changes.
// Jobs and rounds (PLAN section 2): for that one selected worker, also its way home: the steps it
// remembers since it left the castle (trailTiles), as light dots, the way it will walk back.

import { SENSE_RADIUS, W_NONE, TRAIL_MAX } from '../sim/constants.js';
import { stepBase } from '../sim/scrolls.js';
import { sensedTarget, trailTiles } from '../sim/roster.js';
import { HOME_GO_STEP } from '../sim/workers.js';
import { STEP_SIZE } from '../sim/constants.js';
import { standHeight } from '../render/standing.js';
import { createMarkList, SHAPE_DOT, SHAPE_RING } from '../render/trail.js';
import { stepLooks } from './scroll-model.js';

const EDGE_SPACING = 0.5;   // tiles between the dots of the outline
const LINE_SPACING = 0.45;  // tiles between the dots of the line to the target
const EDGE_RGB = [255, 255, 255], LINE_RGB = [255, 214, 90], HOME_RGB = [150, 205, 255];
const TRAIL_SHOWN = 300;    // the last this many tiles of the way home are drawn

/**
 * world, selection, renderer (its trail layer). Call update() once a frame; it writes to the
 * trail layer only when what it shows changes.
 */
export function createAreaView({ world, selection, renderer }) {
  const marks = createMarkList(160 + TRAIL_SHOWN);
  const tiles = new Int32Array(TRAIL_MAX + 1);
  const G = new Float64Array(3), target = { kind: 0, x: 0, y: 0, z: 0 };
  let shownKey = '', shown = false;

  /** The step worker i is on, as an array, if it looks over the area; else null. */
  function lookingStep(i) {
    const ws = world.workers;
    const s = ws.scroll[i];
    // (Walking home, or waiting to try again: on no step, whatever step number it keeps.)
    if (s < 0 || ws.idle[i] || ws.homeward[i] || ws.halted[i] || (ws.homeWhy[i] !== 0 && ws.homeWhy[i] !== HOME_GO_STEP)) return null;
    const sc = world.scrolls[s], l = ws.list[i], k = ws.step[i];
    if (!sc || k >= sc.len[l]) return null;
    const b = stepBase(l, k);
    const step = sc.steps.subarray(b, b + STEP_SIZE);
    return stepLooks(step) ? step : null;
  }

  function clear() {
    if (!shown) return;
    renderer.trail.setArea(null);
    shown = false;
    shownKey = '';
  }

  /** The height to draw at on (x, y) for a worker whose feet are at level z. */
  function heightAt(x, y, z) {
    return standHeight(world, x, y, z, G);
  }

  function update() {
    if (selection.size !== 1) { clear(); return; }
    const i = selection.liveSlots()[0];
    const ws = world.workers;
    if (i === undefined || ws.state[i] === W_NONE) { clear(); return; }
    const looks = !!lookingStep(i), trail = ws.trailLen[i];
    if (!looks && trail === 0) { clear(); return; }
    const t = looks ? sensedTarget(world, i, target) : null;
    const key = `${i}:${ws.x[i]},${ws.y[i]},${ws.z[i]}:${ws.list[i]}.${ws.step[i]}:${looks}:${trail}:${t ? `${t.kind}@${t.x},${t.y},${t.z}` : '-'}`;
    if (key === shownKey) return;
    shownKey = key;
    marks.clear();
    // The way home: the remembered steps, from the worker back toward the castle (on the ground's
    // top; a tunnel's way shows on the ground above it).
    if (trail > 0) {
      const n = trailTiles(world, i, tiles), W = world.width, top = world.top;
      for (let k = n - 2; k >= Math.max(0, n - 1 - TRAIL_SHOWN); k--) {
        const tx = tiles[k] % W, ty = (tiles[k] / W) | 0;
        marks.push(tx + 0.5, ty + 0.5, heightAt(tx + 0.5, ty + 0.5, top[tiles[k]] + 1), 1, 0, 0.2, 0.2, SHAPE_DOT, HOME_RGB, 0.7);
      }
    }
    if (!looks) { renderer.trail.setArea(marks); shown = true; return; }
    const x0 = ws.x[i] - SENSE_RADIUS, y0 = ws.y[i] - SENSE_RADIUS, side = 2 * SENSE_RADIUS + 1, z = ws.z[i];
    // The outline: the edge of the square of tiles the worker looks over.
    for (let d = 0; d <= side; d += EDGE_SPACING) {
      for (const [px, py] of [[x0 + d, y0], [x0 + d, y0 + side], [x0, y0 + d], [x0 + side, y0 + d]]) {
        if (px < 0 || py < 0 || px > world.width || py > world.height) continue;
        marks.push(px, py, heightAt(px, py, z), 1, 0, 0.16, 0.16, SHAPE_DOT, EDGE_RGB, 0.55);
      }
    }
    // The line to what it walks toward, and a ring on it.
    if (t) {
      const ax = ws.x[i] + 0.5, ay = ws.y[i] + 0.5, az = heightAt(ax, ay, z);
      const bx = t.x + 0.5, by = t.y + 0.5, bz = t.kind === 2 ? t.z : heightAt(bx, by, t.z);
      const len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(len / LINE_SPACING));
      for (let k = 1; k < n; k++) {
        const f = k / n;
        marks.push(ax + (bx - ax) * f, ay + (by - ay) * f, az + (bz - az) * f, 1, 0, 0.2, 0.2, SHAPE_DOT, LINE_RGB, 0.95);
      }
      marks.push(bx, by, bz, 1, 0, 1.1, 1.1, SHAPE_RING, LINE_RGB, 0.95);
    }
    renderer.trail.setArea(marks);
    shown = true;
  }

  return { update, get shown() { return shown; } };
}
