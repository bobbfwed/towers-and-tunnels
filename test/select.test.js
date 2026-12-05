// Selecting on the screen (src/ui/select.js) and what the markers show (src/render/markers.js):
// picking the nearest drawn worker, the selection box, the selection itself, the grouping of
// overlapping markers, and the step-to-icon table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIRECTIVES, D_MOVE, D_COLLECT, D_DIG, D_HOME, D_DROP, D_REPEAT, D_BUILD, D_SMELT, D_MAKE_TOOL } from '../src/sim/directive-table.js';
import { RESOURCES, DIG_DOWN, DIG_LEVEL, DIG_UP, LIMIT_TICKS } from '../src/sim/constants.js';
import { createWorld, finishBulk, addStore } from '../src/sim/world.js';
import { spawnWorker, killWorker, workerHandle } from '../src/sim/workers.js';
import { applyCommand } from '../src/sim/commands.js';
import { pickWorker, workersInBox, createSelection, PICK_RADIUS_MOUSE, PICK_RADIUS_TOUCH } from '../src/ui/select.js';
import { groupMarkers, createGroupScratch, stepIcon, ICON_BY_DIRECTIVE, BADGE_ICONS, workerIcon } from '../src/render/markers.js';

/** A flat world with live workers of player 0 in slots 0 to 14 and one of player 1 in slot 15. */
function crowdWorld() {
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let z = 1; z <= 10; z++) w.cells[(y * 32 + x) * 48 + z] = 2;
  finishBulk(w);
  for (let k = 0; k < 16; k++) spawnWorker(w, k === 15 ? 1 : 0, k, 3, 0);
  return w;
}
const W0 = crowdWorld();
const pick = (s, x, y, r) => pickWorker(s, x, y, r, W0, 0);
const inBox = (s, x0, y0, x1, y1, out) => workersInBox(s, x0, y0, x1, y1, out, W0, 0);

/** A screen list (as the marker layer fills it) from [slot, feetX, feetY, height, depth]. */
function screenOf(rows) {
  const n = rows.length;
  const s = { n, slot: new Int32Array(n), fx: new Float32Array(n), fy: new Float32Array(n), hx: new Float32Array(n), hy: new Float32Array(n), depth: new Float32Array(n) };
  rows.forEach(([slot, x, y, h, depth], k) => {
    s.slot[k] = slot; s.fx[k] = x; s.fy[k] = y; s.hx[k] = x; s.hy[k] = y - h; s.depth[k] = depth;
  });
  return s;
}

test('picking: the nearest drawn worker within the radius', () => {
  const s = screenOf([[10, 100, 100, 30, 50], [11, 200, 100, 30, 50], [12, 140, 100, 30, 50]]);
  assert.equal(s.slot[pick(s, 102, 90, PICK_RADIUS_MOUSE)], 10, 'on its body');
  assert.equal(s.slot[pick(s, 125, 90, PICK_RADIUS_MOUSE)], 12, 'nearer to the third than the first');
  assert.equal(s.slot[pick(s, 185, 85, PICK_RADIUS_MOUSE)], 11, 'beside it, within 24 pixels');
});

test('picking: nothing outside the radius; a finger reaches further than the mouse', () => {
  const s = screenOf([[3, 100, 100, 30, 50]]);
  assert.equal(pick(s, 100, 150, PICK_RADIUS_MOUSE), -1, '50 pixels below the feet');
  assert.equal(pick(s, 135, 85, PICK_RADIUS_MOUSE), -1, '35 pixels to the side, by mouse');
  assert.equal(pick(s, 135, 85, PICK_RADIUS_TOUCH), 0, 'the same point, by finger');
  assert.equal(pick(screenOf([]), 10, 10, PICK_RADIUS_TOUCH), -1, 'nobody drawn');
});

test('picking: where the point is on two workers, the one in front wins', () => {
  // Two workers drawn at the same place, one nearer the camera (smaller depth).
  const s = screenOf([[1, 300, 200, 40, 80], [2, 302, 205, 40, 30], [3, 298, 198, 40, 120]]);
  assert.equal(s.slot[pick(s, 300, 185, PICK_RADIUS_MOUSE)], 2);
});

test('picking: other players\' workers are never picked, nor boxed, nor selected', () => {
  // Slot 15 is player 1's: right under the point, and in front, it is passed over for player 0's.
  const s = screenOf([[15, 100, 100, 30, 10], [4, 104, 100, 30, 60]]);
  assert.equal(s.slot[pick(s, 100, 90, PICK_RADIUS_MOUSE)], 4);
  assert.equal(pick(screenOf([[15, 100, 100, 30, 10]]), 100, 90, PICK_RADIUS_TOUCH), -1);
  assert.equal(inBox(screenOf([[15, 100, 100, 30, 10]]), 0, 0, 200, 200, []), 0);
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let z = 1; z <= 10; z++) w.cells[(y * 32 + x) * 48 + z] = 2;
  finishBulk(w);
  const theirs = spawnWorker(w, 1, 5, 5, 0);
  const sel = createSelection(w, 0);
  sel.set([theirs]);
  assert.equal(sel.size, 0, 'another player\'s worker cannot be selected');
  sel.toggle(theirs);
  assert.equal(sel.size, 0);
});

test('the box: workers whose drawn middle is inside the rectangle, corners in any order', () => {
  const s = screenOf([[1, 100, 100, 20, 9], [2, 150, 100, 20, 9], [3, 300, 300, 20, 9], [4, 160, 85, 20, 9]]);
  const out = [];
  let n = inBox(s, 90, 80, 155, 110, out);
  assert.deepEqual(out.slice(0, n).map((k) => s.slot[k]).sort(), [1, 2]);
  n = inBox(s, 170, 120, 90, 60, out); // dragged up and to the left
  assert.deepEqual(out.slice(0, n).map((k) => s.slot[k]).sort(), [1, 2, 4]);
  assert.equal(inBox(s, 0, 0, 10, 10, out), 0);
});

test('the selection: set, toggle, same scroll, and dead workers drop out', () => {
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let z = 1; z <= 10; z++) w.cells[(y * 32 + x) * 48 + z] = 2;
  finishBulk(w);
  addStore(w, 0, 2, 2);
  w.castles.push({ owner: 0, x: 1, y: 1, gateX: 2, gateY: 2 });
  const a = spawnWorker(w, 0, 10, 10, 2), b = spawnWorker(w, 0, 12, 10, 2), c = spawnWorker(w, 0, 14, 10, 2);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'Wait', colour: 0, main: [[2, 0, 0, 0, LIMIT_TICKS, 100]] } }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: w.lastScrollId, workers: [workerHandle(w, a), workerHandle(w, c)] }));
  const sel = createSelection(w, 0);
  sel.set([a]);
  assert.deepEqual(sel.liveSlots(), [a]);
  sel.toggle(b);
  assert.deepEqual(sel.liveSlots().sort(), [a, b]);
  sel.toggle(a);
  assert.deepEqual(sel.liveSlots(), [b]);
  sel.sameScroll(a);
  assert.deepEqual(sel.liveSlots().sort(), [a, c], 'everyone on the scroll of a');
  sel.refresh();
  assert.ok(sel.has(a) && sel.has(c) && !sel.has(b));
  const v = sel.version;
  killWorker(w, c);
  spawnWorker(w, 0, 20, 20, 0); // takes c's slot: its old handle must not select the newcomer
  sel.refresh();
  assert.deepEqual(sel.liveSlots(), [a]);
  assert.ok(!sel.has(c));
  assert.ok(sel.version > v, 'a dead worker leaving counts as a change');
  sel.clear();
  assert.equal(sel.size, 0);
});

test('marker grouping: overlapping markers share one, with the count; apart they stay apart', () => {
  const scratch = createGroupScratch();
  const xs = new Float32Array([100, 108, 300, 104, 500, 515]);
  const ys = new Float32Array([100, 104, 100, 96, 100, 100]);
  const leader = new Int32Array(6), count = new Int32Array(6);
  const leaders = groupMarkers(6, xs, ys, 16, leader, count, scratch);
  assert.equal(leaders, 3);
  assert.deepEqual(Array.from(leader), [0, 0, 2, 0, 4, 4]);
  assert.equal(count[0], 3);
  assert.equal(count[2], 1);
  assert.equal(count[4], 2);
  // The first in the list leads its group (the caller puts the most important first).
  const l2 = new Int32Array(2), c2 = new Int32Array(2);
  groupMarkers(2, new Float32Array([5, 0]), new Float32Array([0, 0]), 16, l2, c2, scratch);
  assert.deepEqual(Array.from(l2), [0, 0]);
  // Exactly the radius apart is apart.
  assert.equal(groupMarkers(2, new Float32Array([0, 16]), new Float32Array([0, 0]), 16, l2, c2, scratch), 2);
  // Many markers: linear, and every one is in some group.
  const n = 2000, bx = new Float32Array(n), by = new Float32Array(n), bl = new Int32Array(n), bc = new Int32Array(n);
  for (let k = 0; k < n; k++) { bx[k] = (k * 37) % 1600; by[k] = (k * 91) % 900; }
  const g = groupMarkers(n, bx, by, 18, bl, bc, scratch);
  let total = 0;
  for (let k = 0; k < n; k++) if (bl[k] === k) total += bc[k];
  assert.equal(total, n);
  assert.ok(g > 100 && g <= n);
});

test('every directive gets an icon from the sheet; one the table does not know yet gets its category\'s', () => {
  // (A directive the rules add before its picture is painted, such as "Shoot from the keep",
  // falls back to its category's icon instead of breaking.)
  for (const row of DIRECTIVES) {
    const args = row.args.map((a) => a.kind === 'step' ? 0 : a.min);
    const icon = stepIcon(row.id, args[0] || 0, args[1] || 0);
    assert.ok(BADGE_ICONS.includes(icon), `${row.name}: ${icon}`);
  }
  // Collect shows what it gathers, Dig which way it slopes.
  const collect = RESOURCES.map((_, r) => stepIcon(D_COLLECT, r));
  assert.equal(new Set(collect).size, RESOURCES.length);
  assert.deepEqual([DIG_DOWN, DIG_LEVEL, DIG_UP].map((s) => stepIcon(D_DIG, 2, s)), ['pickDown', 'pickLevel', 'pickUp']);
  assert.equal(stepIcon(D_MOVE, 3), 'arrow');
  assert.equal(stepIcon(D_HOME), 'house');
  assert.equal(stepIcon(D_DROP), 'give');
  assert.equal(stepIcon(D_REPEAT), 'loop');
  // The milestone 2 to 5 directives all have their own entry.
  for (const key of ['move', 'home', 'wait', 'collect', 'dig', 'take', 'drop', 'repeat', 'build', 'smelt', 'tool', 'defence', 'reinforce', 'rebuild', 'moat', 'weapon', 'fight', 'guard', 'attack', 'assemble', 'ammo', 'supply', 'orders', 'fire']) {
    assert.ok(key in ICON_BY_DIRECTIVE, `no icon for ${key}`);
  }
  // A directive not in the table, and one not in the rules at all: no throw, a sheet icon.
  DIRECTIVES.push({ id: DIRECTIVES.length, key: 'not-painted-yet', name: 'New step', category: 'fight', args: [], limits: [0] });
  try {
    assert.equal(stepIcon(DIRECTIVES.length - 1), 'fight');
  } finally { DIRECTIVES.pop(); }
  assert.ok(BADGE_ICONS.includes(stepIcon(999)));
});

test('a worker\'s badge: its step, the house going home, the pause sign when halted, none idle', () => {
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let z = 1; z <= 10; z++) w.cells[(y * 32 + x) * 48 + z] = 2;
  finishBulk(w);
  addStore(w, 0, 2, 2);
  w.castles.push({ owner: 0, x: 1, y: 1, gateX: 2, gateY: 2 });
  const i = spawnWorker(w, 0, 20, 20, 2);
  assert.equal(workerIcon(w, i), -1, 'a worker with no brain has no badge');
  applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'Wood', colour: 0, main: [[D_COLLECT, 0, 0, 0, 0, 0]] } });
  const h = workerHandle(w, i);
  applyCommand(w, { t: 'assign', p: 0, id: w.lastScrollId, workers: [h] });
  // Jobs and rounds: given a job away from home, it walks home first (the house), then starts.
  assert.equal(BADGE_ICONS[workerIcon(w, i)], 'house', 'a new job away from home: walking home first');
  w.workers.homeWhy[i] = 0; // (as the rules leave it once home and on its first step)
  assert.equal(BADGE_ICONS[workerIcon(w, i)], 'axe');
  applyCommand(w, { t: 'quick', p: 0, workers: [h], order: 'halt' });
  assert.equal(BADGE_ICONS[workerIcon(w, i)], 'pause');
  applyCommand(w, { t: 'quick', p: 0, workers: [h], order: 'home' });
  assert.equal(BADGE_ICONS[workerIcon(w, i)], 'house');
  applyCommand(w, { t: 'assign', p: 0, id: -1, workers: [h] });
  assert.equal(BADGE_ICONS[workerIcon(w, i)], 'house', 'no scroll: on its way home');
  w.workers.homeward[i] = 0; w.workers.idle[i] = 1; w.workers.homeWhy[i] = 0; // (as the rules leave it once home)
  assert.equal(workerIcon(w, i), -1, 'idle at home: no badge');
});

// ---------------------------------------------------------------------------------------------
// Milestone 3: pictures for every resource, building and tool; the badge under the new rules.
// ---------------------------------------------------------------------------------------------

test('every resource, building and tool has a picture on the sheet', async () => {
  const { RESOURCE_ICONS, BUILDING_ICONS, TOOL_ICONS } = await import('../src/render/markers.js');
  const { BUILDINGS, TOOLS } = await import('../src/sim/constants.js');
  const { readFileSync } = await import('node:fs');
  // The sheet is painted in the browser; the names it paints are read from the source.
  const src = readFileSync(new URL('../src/render/markers.js', import.meta.url), 'utf8');
  const painted = (name) => src.includes(`icon('${name}'`) || src.includes(`cell('${name}'`);
  assert.equal(RESOURCE_ICONS.length, RESOURCES.length);
  assert.equal(BUILDING_ICONS.length, BUILDINGS.length);
  assert.equal(TOOL_ICONS.length, TOOLS.length);
  for (const name of [...RESOURCE_ICONS, ...BUILDING_ICONS, ...TOOL_ICONS, ...BADGE_ICONS]) assert.ok(painted(name), `${name} is painted`);
  assert.equal(new Set(RESOURCE_ICONS).size, RESOURCES.length, 'each resource its own picture');
});

test('a worker\'s badge under the rules of milestone 3 and of jobs and rounds', async () => {
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let z = 1; z <= 10; z++) w.cells[(y * 32 + x) * 48 + z] = 2;
  finishBulk(w);
  addStore(w, 0, 2, 2);
  w.castles.push({ owner: 0, x: 1, y: 1, gateX: 2, gateY: 2 });
  const i = spawnWorker(w, 0, 20, 20, 2), h = workerHandle(w, i);
  const icon = () => BADGE_ICONS[workerIcon(w, i)];
  applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'Build', colour: 0, main: [[D_BUILD, 0, 0, 0, 0, 0]] } });
  const build = w.lastScrollId;
  applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'Smelt', colour: 0, main: [[D_SMELT, 0, 0, 0, 0, 0], [D_MAKE_TOOL, 1, 0, 0, 0, 0]] } });
  const smelt = w.lastScrollId;
  applyCommand(w, { t: 'assign', p: 0, id: build, workers: [h] });
  assert.equal(icon(), 'house', 'walking home to start it');
  w.workers.homeWhy[i] = 0; // (as the rules leave it once home)
  assert.equal(icon(), 'hammer', 'Build');
  applyCommand(w, { t: 'assign', p: 0, id: smelt, workers: [h] });
  w.workers.homeWhy[i] = 0;
  assert.equal(icon(), 'furnace', 'Smelt iron');
  w.workers.step[i] = 1;
  assert.equal(icon(), 'toolMake', 'Make tool');
  // No scroll and no gate scroll: on its way home.
  applyCommand(w, { t: 'assign', p: 0, id: -1, workers: [h] });
  assert.equal(icon(), 'house');
  // No scroll but a gate scroll (jobs and rounds): it walks home first, then takes that scroll
  // and shows its first step.
  applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'Walk', colour: 0, main: [[D_MOVE, 0, 0, 0, LIMIT_TICKS, 80]] } });
  applyCommand(w, { t: 'gate', p: 0, id: w.lastScrollId });
  assert.equal(icon(), 'house', 'walking home first');
  const { stepWorld } = await import('../src/sim/step.js');
  const { HOME_RETRY, HOME_GAVE_UP } = await import('../src/sim/workers.js');
  for (let t = 0; t < 1000 && w.workers.scroll[i] < 0; t++) stepWorld(w);
  assert.equal(icon(), 'arrow', 'home, on the gate scroll: its first step');
  // Walking home at the end of a round, or after giving up: the house; waiting to try again: the hourglass.
  w.workers.homeWhy[i] = HOME_GAVE_UP;
  assert.equal(icon(), 'house');
  w.workers.homeWhy[i] = HOME_RETRY;
  assert.equal(icon(), 'hourglass');
  w.workers.homeWhy[i] = 0;
  // Walking home after an empty "when complete" (homeward), halted, waiting at the gate.
  w.workers.homeward[i] = 1;
  assert.equal(icon(), 'house');
  w.workers.homeward[i] = 0;
  applyCommand(w, { t: 'quick', p: 0, workers: [h], order: 'halt' });
  assert.equal(icon(), 'pause');
  applyCommand(w, { t: 'quick', p: 0, workers: [h], order: 'resume' });
  w.workers.scroll[i] = -1; w.workers.idle[i] = 1;
  assert.equal(workerIcon(w, i), -1, 'waiting at the gate: no badge');
});

test('a tap on a castle wall does not select a worker behind it; a tap on open ground still can', async () => {
  const { tapReach } = await import('../src/ui/select.js');
  const { createPick } = await import('../src/render/pick.js');
  const { addPiece } = await import('../src/sim/pieces.js');
  const { PIECE_WALL } = await import('../src/sim/constants.js');
  // Ground up to level 10; a wall section along x = 10..13 at y = 16, levels 11..14.
  const w = createWorld(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let z = 1; z <= 10; z++) w.cells[(y * 32 + x) * 48 + z] = 2;
  finishBulk(w);
  assert.ok(addPiece(w, PIECE_WALL, 0, 10, 16, 11) >= 0);
  // An eye to the south looking north, level, at the wall's middle; a worker behind the wall.
  const eye = [12.5, 26, 13], forward = [0, -1, 0], p = createPick();
  const reach = tapReach(w, eye, forward, eye, forward, p);
  assert.ok(Math.abs(reach - (26 - 17 + 0.8)) < 1e-6, 'the wall\'s face, 9 tiles off, and a hair');
  const s = screenOf([[3, 100, 100, 30, 9.2], [4, 104, 100, 30, 12]]); // one in front of the wall's face, one behind
  assert.equal(s.slot[pickWorker(s, 104, 90, PICK_RADIUS_MOUSE, W0, 0, reach)], 3, 'the one behind the wall is passed over');
  assert.equal(pickWorker(screenOf([[4, 104, 100, 30, 12]]), 104, 90, PICK_RADIUS_MOUSE, W0, 0, reach), -1, 'nobody, rather than the one behind');
  // Over the wall, on the ground: no limit (workers behind a hill keep their see-through outline and can be picked).
  assert.equal(tapReach(w, [20.5, 26, 15], [0, -0.6, -0.8], eye, forward, p), Infinity);
  assert.equal(tapReach(w, [12.5, 26, 40], [0, 0, 1], eye, forward, p), Infinity, 'a ray into the sky');
});
