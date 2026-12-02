// The "as ordered" line on the ground (milestone 5): from a weapon of the player, a thin dotted line
// along what its orders SAY (direction plus degrees), short bars at the kind's shortest and longest
// throw, and a ring at the distance the strength says (the kind's range, no weapon's own
// character), with a label "as ordered". It never shows where a shot will really land: nobody
// knows that (aim.js). Marks go into one part of the trail layer (no draw call of their own) and
// are rebuilt only when what they show changes; the labels are DOM, moved only when they move.

import { surfaceHeight } from '../render/mesher.js';
import { createMarkList, SHAPE_DOT, SHAPE_RING, SHAPE_SQUARE } from '../render/trail.js';
import { orderedLine } from './aim.js';
import { createWorldLabel } from './labels.js';

const SPACING = 0.7;              // tiles between the dots of the line
const LINE_RGB = [255, 255, 255], END_RGB = [255, 196, 72], BAR_RGB = [255, 236, 200];

/**
 * world; renderer (its trail layer); part: the trail part to fill (3 or 4); root: the HUD (for
 * the labels); cam.
 */
export function createAimView({ world, renderer, part, root, cam }) {
  const marks = createMarkList(512);
  const G = new Float64Array(3), L = {};
  const labels = [], anchors = [];
  let shownKey = '', count = 0;
  const at = (x, y) => surfaceHeight(world, Math.max(0, Math.min(world.width - 0.01, x)), Math.max(0, Math.min(world.height - 0.01, y)), G);

  /**
   * Shows the lines of these orders: a list of { weapon ({ kind, x, y }), dir, deg, strength }
   * (empty or null hides them). key: a string that changes when what is shown changes (nothing is
   * rebuilt while it stays the same).
   */
  function show(list, key) {
    if (!list || !list.length) { hide(); return; }
    if (key === shownKey) return;
    shownKey = key;
    marks.clear();
    count = 0;
    for (const o of list) {
      const l = orderedLine(o.weapon, o.dir, o.deg, o.strength, L);
      const reach = l.max + 2;
      for (let d = 0.9; d <= reach; d += SPACING) {
        const x = l.x0 + l.ux * d, y = l.y0 + l.uy * d;
        if (x < 0 || y < 0 || x > world.width || y > world.height) break;
        const inside = d >= l.min && d <= l.max;
        marks.push(x, y, at(x, y), 1, 0, inside ? 0.3 : 0.2, inside ? 0.3 : 0.2, SHAPE_DOT, LINE_RGB, inside ? 0.95 : 0.6);
      }
      // Bars across the line at the shortest and longest throw.
      for (const d of [l.min, l.max]) {
        const x = l.x0 + l.ux * d, y = l.y0 + l.uy * d;
        marks.push(x, y, at(x, y), -l.uy, l.ux, 1.5, 0.3, SHAPE_SQUARE, BAR_RGB, 0.95);
      }
      // A ring and a dot where the strength says.
      const ex = l.endX, ey = l.endY, ez = at(ex, ey);
      marks.push(ex, ey, ez, 1, 0, 2.2, 2.2, SHAPE_RING, END_RGB, 0.95);
      marks.push(ex, ey, ez, 1, 0, 0.42, 0.42, SHAPE_DOT, END_RGB, 1);
      if (!labels[count]) { labels.push(createWorldLabel(root, 'aim-label')); anchors.push([0, 0, 0]); }
      labels[count].html('as ordered');
      labels[count].show(true);
      const a = anchors[count];
      a[0] = ex; a[1] = ey; a[2] = ez + 1.1;
      count++;
    }
    for (let k = count; k < labels.length; k++) labels[k].show(false);
    renderer.trail.setPart(part, marks);
  }

  function hide() {
    if (shownKey === '') return;
    shownKey = '';
    renderer.trail.setPart(part, null);
    for (const lab of labels) lab.show(false);
    count = 0;
  }

  /** Once a frame: keeps the labels on their points. */
  function place(cssW, cssH) {
    for (let k = 0; k < count; k++) labels[k].place(cam, anchors[k][0], anchors[k][1], anchors[k][2], cssW, cssH);
  }

  return { show, hide, place, get shown() { return shownKey !== ''; }, get lines() { return count; } };
}
