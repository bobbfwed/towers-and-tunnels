// The markers around workers (PLAN 4.5, the owner's choice from mockup E): a double white ring
// on the ground under a selected worker; a small rounded square badge above the head, white with
// a team-colour border and a dark icon for its current step; a round white bubble with "?" over
// a stuck worker and "!" over one in danger; and, in the surface view, a pill with an up arrow and
// a count over each cluster of the player's workers that are underground.
//
// Who gets what, so a hundred workers do not bury the screen: "?" and "!" always; rings on the
// selection; badges on the selection, on the worker under the mouse pointer, and on everyone
// once the camera is close (figures taller than BADGE_ALL_PX on screen). Markers that would
// overlap share one, with a small count on it (groupMarkers).
//
// Milestone 5: "!" also marks a worker being struck; a worker defending itself shows crossed
// blades in place of its badge; a small health bar shows over a worker below full health (never
// at full health): the player's own always, an enemy's only when the camera is close or the
// pointer is near it. Bars that would overlap share one (the most wounded shows).
//
// Everything is drawn in ONE instanced draw call of small quads from one sheet of icons that is
// painted here at start-up into a 2D canvas (no image files). Rings lie on the ground (in world
// units, depth-tested, so a figure standing on its ring hides part of it); everything else faces
// the screen at a fixed size in CSS pixels and is drawn over everything. Not DOM elements: a few
// hundred moving DOM elements would be slow.
//
// Per frame the main program walks the player's workers once: it projects each one's drawn feet
// and head to the screen (kept in `screen`, which picking and the selection box use too), and
// writes a 48-byte record per quad:
//   x y z      the anchor in the world (float32)
//   a b c d    sprite: offset x, y and size w, h in CSS pixels (y down); ring: radius, the
//              ground's slope east and south, unused
//   e          sprite: turn in radians (the Move arrow)
//   u0 v0 u1 v1 the picture in the sheet (uint16, normalised)
//   r g b a    tint (bytes); then mode (0 sprite, 1 ring) and three spare bytes.
// The pure parts (the step-to-icon table, the grouping) are exported for the tests.

import {
  W_NONE, W_FALL, W_DROWN, LEVELS, MATERIALS, SAFE_FALL, DIR_DX, DIR_DY, RESOURCES, WORKER_HEALTH,
} from '../sim/constants.js';
import { onFightStep } from '../sim/directives.js';
import { DIRECTIVES } from '../sim/directive-table.js';
import { stepBase, findScroll } from '../sim/scrolls.js';
import { HOME_ORDER, SCROLL_RAW, FIGHT_NONE, HOME_NONE, HOME_RETRY, HOME_GAVE_UP } from '../sim/workers.js';
import { createProgram, createBuffer, uniformLocations } from './gl.js';
import { standHeight } from './standing.js';
import { groundTop } from './ground.js';
import { FIGURE_HEIGHT } from './figures.js';
import { TEAM_COLOURS } from './models.js';
import { visibleTo, SEE_WORKER } from './fog.js';

// ---------------------------------------------------------------------------------------------
// What the badge shows
// ---------------------------------------------------------------------------------------------

/** Every icon in the sheet that a badge can show. */
export const BADGE_ICONS = [
  'arrow', 'house', 'hourglass', 'axe', 'rock', 'ore', 'basket', 'crystal',
  'pickDown', 'pickLevel', 'pickUp', 'take', 'give', 'pause', 'loop',
  'hammer', 'furnace', 'toolMake', 'ironBar',
  'palisade', 'stoneWall', 'reinforce', 'rebuild', 'moat',
  // Milestone 5: fighting and siege.
  'spear', 'sword', 'fight', 'blades', 'guard', 'attack', 'catapult', 'trebuchet', 'shot', 'firepot',
  'supply', 'orders', 'fire', 'cobbles',
];
// Pictures of buildings and tools for the panels (chips, the roster), painted on the same sheet.
export const BUILDING_ICONS = ['hut', 'smelterIcon'];       // by index in BUILDINGS
export const TOOL_ICONS = ['axe', 'shovel'];                // by index in TOOLS
// Milestone 4: castle pieces (by index in PIECES), Build defence's choices (by index in
// DEFENCES), and what Rebuild damage mends first (by REPAIR_*: door, walls, towers, keep).
export const PIECE_ICONS = ['keep', 'tower', 'stoneWall', 'door', 'palisade', 'stoneWall'];
export const DEFENCE_ICONS = ['palisade', 'stoneWall'];
export const REPAIR_ICONS = ['door', 'stoneWall', 'tower', 'keep'];
export const RESOURCE_ICONS = ['log', 'rock', 'ore', 'basket', 'crystal', 'ironBar', 'shot', 'firepot']; // by resource
// Milestone 5: hand weapons (by index in HAND_WEAPONS: bare hands, spear, sword), siege weapons
// (by index in ENGINES), ammunition (by index in AMMUNITION), what Attack goes for (by ATTACK_*:
// door, walls and towers, keep, huts, anything, siege weapons) and what Reinforce castle
// reinforces (by REINFORCE_*: the pieces, the ground).
export const WEAPON_ICONS = ['fist', 'spear', 'sword'];
export const ENGINE_ICONS = ['catapult', 'trebuchet'];
export const AMMO_ICONS = ['shot', 'firepot'];
export const TARGET_ICONS = ['door', 'stoneWall', 'keep', 'hut', 'attack', 'catapult'];
export const REINFORCE_ICONS = ['reinforce', 'cobbles'];

// The icon of each directive, by its key in DIRECTIVES. A function gets the step's arguments
// (a, b): Collect shows what it gathers, Dig which way it slopes. Adding a directive: add a row.
// Iron is smelted, never collected from the ground; it borrows the ore picture until it has its own.
const COLLECT_ICONS = ['axe', 'rock', 'ore', 'basket', 'crystal', 'ironBar', 'shot', 'firepot']; // by resource index
const DIG_ICONS = [null, 'pickDown', 'pickLevel', 'pickUp'];      // by slope (DIG_DOWN..DIG_UP)
export const ICON_BY_DIRECTIVE = {
  move: 'arrow',
  home: 'house',
  wait: 'hourglass',
  collect: (a) => COLLECT_ICONS[a] || 'basket',
  dig: (a, b) => DIG_ICONS[b] || 'pickLevel',
  take: 'take',
  drop: 'give',
  repeat: 'loop',
  build: 'hammer',
  smelt: 'furnace',
  tool: 'toolMake',
  defence: (a) => DEFENCE_ICONS[a] || 'stoneWall',
  reinforce: (a) => REINFORCE_ICONS[a] || 'reinforce',
  rebuild: 'rebuild',
  moat: 'moat',
  // Milestone 5a: fighting.
  weapon: (a) => WEAPON_ICONS[a] || 'spear',
  fight: 'fight',
  guard: 'guard',
  attack: 'attack',
  // Milestone 5b: siege weapons.
  assemble: (a) => ENGINE_ICONS[a] || 'catapult',
  ammo: (a) => AMMO_ICONS[a] || 'shot',
  supply: 'supply',
  orders: 'orders',
  fire: 'fire',
  // 0.1.01: keep archers (the guard's picture until one of their own is painted).
  keeparcher: 'guard',
};
if (COLLECT_ICONS.length !== RESOURCES.length) throw new Error('markers: a resource has no Collect icon');

// A directive the table above does not know yet (the rules may add one before its picture is
// painted): the plain icon of its category, so it shows and nothing throws.
export const CATEGORY_ICONS = {
  move: 'arrow', gather: 'basket', dig: 'pickLevel', carry: 'take', build: 'hammer', craft: 'toolMake',
  fight: 'fight', siege: 'catapult', flow: 'loop',
};

/** The icon for a step [directive, a, b, ...]: a name from BADGE_ICONS. */
export function stepIcon(directive, a = 0, b = 0) {
  const row = DIRECTIVES[directive];
  const v = row ? ICON_BY_DIRECTIVE[row.key] : null;
  const icon = typeof v === 'function' ? v(a, b) : v;
  return icon || (row && CATEGORY_ICONS[row.category]) || 'loop';
}

const ICON_INDEX = Object.fromEntries(BADGE_ICONS.map((n, k) => [n, k]));
const NO_ICON = -1;

/**
 * The badge icon of worker i (an index in BADGE_ICONS), or NO_ICON: waiting at the castle with no
 * job, or a worker with no brain. Halted beats everything. Jobs and rounds (PLAN section 2): a
 * worker walking home for any reason (the end of its round, giving its round up, the quick order,
 * a Go home step, a new job, no job) shows the house; one at home waiting to try its round again
 * the hourglass. A worker with no scroll at home takes the gate's scroll on its next tick, so it
 * already shows that scroll's first step.
 */
export function workerIcon(world, i) {
  const ws = world.workers;
  if (ws.halted[i] !== 0) return ICON_INDEX.pause;
  const why = ws.homeWhy[i];
  if (why === HOME_RETRY) return ICON_INDEX.hourglass;
  if (why !== HOME_NONE || ws.homing[i] === HOME_ORDER || ws.homeward[i] !== 0) return ICON_INDEX.house;
  if (ws.idle[i] !== 0) return NO_ICON;
  let slot = ws.scroll[i];
  if (slot === SCROLL_RAW) return NO_ICON;
  if (slot < 0) {
    const id = world.gateScroll[ws.owner[i]];
    slot = id >= 0 ? findScroll(world, ws.owner[i], id) : -1;
    if (slot < 0) return ICON_INDEX.house;
    const g = world.scrolls[slot];
    if (g.len[0] === 0) return ICON_INDEX.house;
    const st = g.steps;
    return ICON_INDEX[stepIcon(st[0], st[1], st[2])];
  }
  const sc = world.scrolls[slot];
  const list = ws.list[i], k = ws.step[i];
  if (!sc || k >= sc.len[list]) return ICON_INDEX.house;
  const b = stepBase(list, k), st = sc.steps;
  return ICON_INDEX[stepIcon(st[b], st[b + 1], st[b + 2])];
}

// ---------------------------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------------------------

const GRID_SIZE = 1024; // hash buckets for the grouping grid (a power of two)

/**
 * Groups markers that would overlap on screen. The n candidates are in priority order (the first
 * that wins a place keeps it); candidate k is at (xs[k], ys[k]) in CSS pixels. A candidate closer
 * than `radius` in both directions to an earlier leader joins it; otherwise it becomes a leader.
 * Writes leader[k] (the index of k's leader; k itself for a leader) and count[k] (members of k's
 * group, valid for leaders). `scratch` comes from createGroupScratch. Returns how many leaders.
 * Pure; linear in n (a hashed grid of radius-sized cells, each leader checked against the 3 by 3
 * cells around it).
 */
export function groupMarkers(n, xs, ys, radius, leader, count, scratch) {
  if (scratch.next.length < n) {
    scratch.next = new Int32Array(n * 2);
  }
  const head = scratch.head, next = scratch.next;
  head.fill(-1);
  let leaders = 0;
  const inv = 1 / radius;
  for (let k = 0; k < n; k++) {
    const x = xs[k], y = ys[k];
    const cx = Math.floor(x * inv), cy = Math.floor(y * inv);
    let found = -1;
    for (let gy = cy - 1; gy <= cy + 1 && found < 0; gy++) {
      for (let gx = cx - 1; gx <= cx + 1 && found < 0; gx++) {
        for (let m = head[hashCell(gx, gy)]; m >= 0; m = next[m]) {
          if (Math.abs(xs[m] - x) < radius && Math.abs(ys[m] - y) < radius) { found = m; break; }
        }
      }
    }
    if (found >= 0) {
      leader[k] = found;
      count[found]++;
    } else {
      leader[k] = k;
      count[k] = 1;
      const h = hashCell(cx, cy);
      next[k] = head[h];
      head[h] = k;
      leaders++;
    }
  }
  return leaders;
}

function hashCell(gx, gy) {
  return (Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663)) & (GRID_SIZE - 1);
}

/** Reusable memory for groupMarkers. */
export function createGroupScratch() {
  return { head: new Int32Array(GRID_SIZE), next: new Int32Array(256) };
}

// ---------------------------------------------------------------------------------------------
// The sheet of pictures
// ---------------------------------------------------------------------------------------------

const K = 3;                   // sheet pixels per CSS pixel: sharp up to 3x screens
const SHEET_W = 512, SHEET_H = 512;
const PAD = 2;                 // empty sheet pixels around every picture (no bleeding)

// Sizes in CSS pixels.
const BADGE = 18, BADGE_TAIL = 4, ICON = 14;
const BUBBLE = 19, BUBBLE_TAIL = 6;
const CHIP_H = 12, DIGIT_W = 6.5, DIGIT_H = 10;
const PILL_H = 19, PILL_TAIL = 5;
const RING_PX = 96;            // the ring's picture (it is drawn at a size in world units)

const INK = '#2a2f3a';

/** Paints the sheet; returns { canvas, cells } with cells[name] = { u0, v0, u1, v1, w, h }. */
function paintSheet() {
  const canvas = document.createElement('canvas');
  canvas.width = SHEET_W; canvas.height = SHEET_H;
  const g = canvas.getContext('2d');
  const cells = {};
  let x = PAD, y = PAD, rowH = 0;
  /** A picture w by h CSS pixels; paint(g) draws it with (0, 0) at its centre, in CSS pixels. */
  function cell(name, w, h, paint) {
    const pw = Math.ceil(w * K), ph = Math.ceil(h * K);
    if (x + pw + PAD > SHEET_W) { x = PAD; y += rowH + PAD * 2; rowH = 0; }
    if (y + ph + PAD > SHEET_H) throw new Error('markers: the sheet is full');
    g.save();
    g.translate(x + pw / 2, y + ph / 2);
    g.scale(K, K);
    g.lineCap = 'round'; g.lineJoin = 'round';
    paint(g);
    g.restore();
    cells[name] = { u0: x / SHEET_W, v0: y / SHEET_H, u1: (x + pw) / SHEET_W, v1: (y + ph) / SHEET_H, w, h };
    x += pw + PAD * 2;
    rowH = Math.max(rowH, ph);
  }
  const font = (px, weight = 800) => `${weight} ${px}px "Segoe UI", system-ui, -apple-system, Roboto, sans-serif`;
  const rr = (x0, y0, w, h, r) => { g.beginPath(); g.roundRect(x0, y0, w, h, r); };
  const line = (x1, y1, x2, y2, colour, width) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.strokeStyle = colour; g.lineWidth = width; g.stroke(); };
  const poly = (pts, fill, stroke = null, width = 1) => {
    g.beginPath(); g.moveTo(pts[0], pts[1]);
    for (let k = 2; k < pts.length; k += 2) g.lineTo(pts[k], pts[k + 1]);
    g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.stroke(); }
  };

  // The badge: a soft shadow and a white face (one picture), the border and its pointer (another,
  // painted white and tinted with the team colour when drawn).
  const bh = BADGE + BADGE_TAIL + 2, half = BADGE / 2 - 0.75;
  cell('badgeFace', BADGE + 2, bh, () => {
    const oy = -BADGE_TAIL / 2 - 1;
    g.fillStyle = 'rgba(10, 20, 40, 0.3)'; rr(-half + 0.6, oy - half + 1.4, 2 * half, 2 * half, 4); g.fill();
    g.fillStyle = '#fffdf7'; rr(-half, oy - half, 2 * half, 2 * half, 4); g.fill();
  });
  cell('badgeEdge', BADGE + 2, bh, () => {
    const oy = -BADGE_TAIL / 2 - 1;
    g.strokeStyle = '#fff'; g.lineWidth = 1.7; rr(-half, oy - half, 2 * half, 2 * half, 4); g.stroke();
    poly([-3, oy + half + 0.4, 0, oy + half + BADGE_TAIL, 3, oy + half + 0.4], '#fff');
  });

  // Icons, about 12 pixels across inside a 14-pixel square.
  const icon = (name, paint) => cell(name, ICON, ICON, paint);
  icon('arrow', () => poly([0, -5.6, 5, -0.6, 1.8, -0.6, 1.8, 5.4, -1.8, 5.4, -1.8, -0.6, -5, -0.6], '#2457d6'));
  icon('house', () => {
    poly([-5.6, -0.6, 0, -5.8, 5.6, -0.6], '#b8452e');
    g.fillStyle = '#8a6a4a'; g.fillRect(-4, -0.8, 8, 6);
    g.fillStyle = '#3a2a1c'; g.fillRect(-1.3, 1.6, 2.6, 3.6);
  });
  icon('hourglass', () => {
    line(-4.5, -5.3, 4.5, -5.3, INK, 1.6); line(-4.5, 5.3, 4.5, 5.3, INK, 1.6);
    poly([-3.5, -4.6, 3.5, -4.6, 0.6, 0, 3.5, 4.6, -3.5, 4.6, -0.6, 0], null, INK, 1.3);
    poly([-2.2, -3.4, 2.2, -3.4, 0, -0.8], '#d8a43a');
    poly([0, 1.2, 2.6, 4.2, -2.6, 4.2], '#d8a43a');
  });
  icon('axe', () => {
    line(-3.4, 5.2, 2.6, -4.6, '#7a4f28', 1.9);
    poly([0.6, -5.2, -4, -5.2, -5.4, -1.6, -3.2, 0.8, 1.8, -2], '#3e4854');
  });
  icon('rock', () => {
    poly([-5.2, 3.6, -3.6, -1.8, 0, -4.4, 4.2, -2.6, 5.4, 2.4, 2.6, 4.8, -3, 4.8], '#a6a39e', '#3a3836', 1);
    poly([-3.4, -1.6, 0, -4, 3.8, -2.4, -0.4, -0.4], '#d2cfc9');
  });
  icon('ore', () => {
    poly([-5.2, 3.2, -3.4, -2.4, 0.6, -4.6, 4.4, -2, 5.2, 2.8, 1.6, 5, -3, 5], '#584a46', '#211a18', 1);
    g.fillStyle = '#ff8a2e'; g.fillRect(-2.6, -1.4, 2, 2); g.fillRect(1.4, 0.8, 2, 2); g.fillRect(-1.4, 2.4, 1.6, 1.6);
  });
  icon('basket', () => {
    g.fillStyle = '#d8304c';
    for (const [a, b] of [[-2.4, -2.4], [0.6, -3.4], [3, -2]]) { g.beginPath(); g.arc(a, b, 1.9, 0, 7); g.fill(); }
    poly([-5.4, -0.8, 5.4, -0.8, 3.8, 5, -3.8, 5], '#a8743c', '#5a3a1a', 0.9);
    line(-4.4, 1.6, 4.4, 1.6, '#7a5226', 0.8);
  });
  icon('crystal', () => {
    poly([0, -5.8, 4.2, -1.2, 2.4, 5.4, -2.4, 5.4, -4.2, -1.2], '#f2cf34', '#5a4608', 1);
    poly([0, -5.8, 1.2, -1.2, 4.2, -1.2], '#fff3a8');
  });
  const pick = () => {
    line(-4.6, 4.6, 1.6, -1.6, '#7a4f28', 1.7);
    g.beginPath(); g.moveTo(-2.6, -4.6); g.quadraticCurveTo(1.8, -4.8, 4, -0.6);
    g.strokeStyle = '#3e4854'; g.lineWidth = 1.8; g.stroke();
  };
  const slopeArrow = (dy) => {
    // A small arrow in the lower right: down a slope, level, or up a slope.
    const x0 = 0.6, y0 = 3.6 - dy * 1.6, x1 = 5.6, y1 = 3.6 + dy * 1.6;
    line(x0, y0, x1, y1, '#2457d6', 1.4);
    const a = Math.atan2(y1 - y0, x1 - x0), c = Math.cos(a), s = Math.sin(a);
    poly([x1 + c * 0.8, y1 + s * 0.8, x1 - c * 2.4 - s * 1.7, y1 - s * 2.4 + c * 1.7, x1 - c * 2.4 + s * 1.7, y1 - s * 2.4 - c * 1.7], '#2457d6');
  };
  icon('pickDown', () => { g.translate(-1, -0.6); pick(); g.translate(1, 0.6); slopeArrow(1); });
  icon('pickLevel', () => { g.translate(-1, -0.6); pick(); g.translate(1, 0.6); slopeArrow(0); });
  icon('pickUp', () => { g.translate(-1, -0.6); pick(); g.translate(1, 0.6); slopeArrow(-1); });
  const hand = (y0) => {
    // An open hand, palm toward the viewer.
    g.fillStyle = '#e9b98c'; g.strokeStyle = '#6a4630'; g.lineWidth = 0.8;
    rr(-3.2, y0, 6.4, 4, 1.6); g.fill(); g.stroke();
    for (const fx of [-2.6, -0.9, 0.8, 2.5]) { rr(fx - 0.7, y0 - 2.6, 1.4, 3.2, 0.7); g.fill(); g.stroke(); }
  };
  const box = (cx, cy) => { g.fillStyle = '#b07a42'; g.strokeStyle = '#4a3018'; g.lineWidth = 0.8; g.fillRect(cx - 2.4, cy - 2, 4.8, 4); g.strokeRect(cx - 2.4, cy - 2, 4.8, 4); };
  icon('take', () => {
    hand(-3); box(-2.6, 3.6);
    line(2.8, 5.6, 2.8, 1.6, '#2a8a3a', 1.4); poly([2.8, 0.4, 4.6, 2.4, 1, 2.4], '#2a8a3a');
  });
  icon('give', () => {
    hand(-3); box(-2.6, 3.6);
    line(2.8, 1.2, 2.8, 4.6, '#c0392b', 1.4); poly([2.8, 5.8, 4.6, 3.8, 1, 3.8], '#c0392b');
  });
  icon('pause', () => { g.fillStyle = INK; rr(-4, -4.6, 2.8, 9.2, 0.8); g.fill(); rr(1.2, -4.6, 2.8, 9.2, 0.8); g.fill(); });
  icon('loop', () => {
    g.beginPath(); g.arc(0, 0.4, 4, -Math.PI * 0.3, Math.PI * 1.45); g.strokeStyle = '#7a4fb0'; g.lineWidth = 1.7; g.stroke();
    poly([2.2, -5, 5.2, -2.6, 1.6, -1.2], '#7a4fb0');
  });
  // Milestone 3: building, smelting, making tools, iron.
  icon('hammer', () => {
    line(-4.2, 5, 1.6, -0.8, '#7a4f28', 2);                               // handle
    g.save(); g.translate(2.4, -2.6); g.rotate(Math.PI / 4);
    g.fillStyle = '#4a5260'; rr(-4, -1.7, 8, 3.4, 0.7); g.fill();          // head
    g.fillStyle = '#6c7584'; g.fillRect(-4, -1.7, 8, 1.1);
    g.restore();
  });
  icon('furnace', () => {
    g.fillStyle = '#8c8d94'; g.strokeStyle = '#33343a'; g.lineWidth = 0.9;
    rr(-5.4, -2.2, 10.8, 7.6, 1.6); g.fill(); g.stroke();                 // the squat body
    g.fillRect(1.6, -5.8, 2.6, 4); g.strokeRect(1.6, -5.8, 2.6, 4);       // chimney
    g.fillStyle = '#2a1c18'; rr(-3, 0.4, 6, 5, 2.6); g.fill();              // the mouth
    poly([-1.8, 5.2, -0.4, 1.4, 0.4, 3.2, 1.2, 1.0, 2.0, 5.2], '#ff9a2e');  // flame
    poly([-0.8, 5.2, 0.2, 2.8, 1.0, 5.2], '#ffe27a');
  });
  const shovelAt = (rot) => {
    g.save(); g.rotate(rot);
    line(0, 5.6, 0, -1.4, '#8a5a30', 1.5);
    g.fillStyle = '#7f8794'; g.strokeStyle = '#363b44'; g.lineWidth = 0.7;
    g.beginPath(); g.moveTo(-2.4, -1.4); g.lineTo(2.4, -1.4); g.lineTo(2.1, -4.6); g.quadraticCurveTo(0, -6.6, -2.1, -4.6); g.closePath(); g.fill(); g.stroke();
    g.restore();
  };
  const axeAt = (rot) => {
    g.save(); g.rotate(rot);
    line(0, 5.6, 0, -4.8, '#8a5a30', 1.5);
    poly([0.4, -5.4, 4.2, -5.6, 4.6, -2.0, 0.4, -2.4], '#4a5260', '#22262e', 0.6);
    g.restore();
  };
  icon('toolMake', () => { shovelAt(-0.5); axeAt(0.5); });
  icon('shovel', () => shovelAt(0.35));
  icon('ironBar', () => {
    poly([-5.6, 2.6, -3.4, -2.2, 5.6, -2.2, 3.4, 2.6], '#c3cad4', '#3c424c', 0.9);  // top
    poly([-5.6, 2.6, 3.4, 2.6, 3.4, 4.6, -5.6, 4.6], '#8b939f', '#3c424c', 0.9);    // front
    poly([3.4, 2.6, 5.6, -2.2, 5.6, -0.2, 3.4, 4.6], '#6d7480', '#3c424c', 0.9);    // side
    line(-3, -0.4, 2.4, -0.4, '#eef2f7', 0.8);
  });
  icon('hut', () => {
    g.fillStyle = '#9c6a3c'; g.strokeStyle = '#3e2814'; g.lineWidth = 0.8;
    g.fillRect(-4.6, -0.6, 9.2, 6); g.strokeRect(-4.6, -0.6, 9.2, 6);      // log walls
    line(-4.6, 1.4, 4.6, 1.4, '#5e3c1e', 0.6); line(-4.6, 3.4, 4.6, 3.4, '#5e3c1e', 0.6);
    poly([-6, -0.4, 0, -5.8, 6, -0.4], '#b8452e', '#4a1a10', 0.8);          // roof
    g.fillStyle = '#3a2a1c'; g.fillRect(-1.2, 1.6, 2.4, 3.8);              // door
  });
  icon('smelterIcon', () => {
    g.fillStyle = '#9a9ba2'; g.strokeStyle = '#33343a'; g.lineWidth = 0.9;
    poly([-5.6, 5.4, -4.4, -1.6, 4.4, -1.6, 5.6, 5.4], '#9a9ba2', '#33343a', 0.9);  // tapered stone body
    g.fillRect(-1.4, -6, 2.8, 4.6); g.strokeRect(-1.4, -6, 2.8, 4.6);      // chimney
    g.fillStyle = '#ff8a2a'; rr(-2.2, 1.2, 4.4, 4.2, 2); g.fill();          // the glowing mouth
    g.fillStyle = '#ffd36a'; rr(-1.1, 2.8, 2.2, 2.6, 1); g.fill();
  });

  // Milestone 4: castles. Build defence (a palisade, a stone wall), Reinforce castle, Rebuild
  // damage, Dig moat, and the pieces Rebuild damage can mend first (door, tower, keep).
  const STONE = '#a9aab2', STONE_LIGHT = '#d4d5da', STONE_INK = '#3a3c46';
  const stakes = () => {
    for (const [x, h] of [[-4.4, 4.6], [-1.5, 5.6], [1.5, 5], [4.4, 5.8]]) {
      poly([x - 1.3, 5.6, x - 1.3, 5.6 - h + 2.2, x, 5.6 - h, x + 1.3, 5.6 - h + 2.2, x + 1.3, 5.6], '#b07a42', '#4a2e14', 0.8);
    }
    line(-6, 2.2, 6, 2.2, '#5e3c1e', 1.1);
  };
  icon('palisade', stakes);
  const wallShape = (y0) => {
    // A crenellated wall: three merlons on a block, brick courses on it.
    poly([-6, 5.6, -6, y0, -4.4, y0, -4.4, y0 + 1.8, -1.6, y0 + 1.8, -1.6, y0, 1.6, y0, 1.6, y0 + 1.8, 4.4, y0 + 1.8, 4.4, y0, 6, y0, 6, 5.6], STONE, STONE_INK, 0.9);
    line(-5.6, y0 + 4.4, 5.6, y0 + 4.4, '#7d7f8a', 0.7);
    line(-5.6, y0 + 7.2, 5.6, y0 + 7.2, '#7d7f8a', 0.7);
    line(-1.8, y0 + 1.9, -1.8, y0 + 4.4, '#7d7f8a', 0.7); line(2.6, y0 + 4.4, 2.6, y0 + 7.2, '#7d7f8a', 0.7);
    line(-3.6, y0 + 7.2, -3.6, 5.4, '#7d7f8a', 0.7); line(0.8, y0 + 1.9, 0.8, y0 + 4.4, '#7d7f8a', 0.6);
  };
  icon('stoneWall', () => wallShape(-4.6));
  icon('reinforce', () => {
    wallShape(-3.2);
    // Fresh timber braces across it, and a green plus.
    line(-5, 4.6, 1.6, -1.6, '#c8955a', 1.6); line(-5, -1.2, 1.6, 4.8, '#c8955a', 1.6);
    g.fillStyle = '#2f9a44'; g.beginPath(); g.arc(4.2, -4.2, 2.9, 0, 7); g.fill();
    line(4.2, -5.8, 4.2, -2.6, '#fff', 1.2); line(2.6, -4.2, 5.8, -4.2, '#fff', 1.2);
  });
  icon('rebuild', () => {
    // A wall with a bite out of it, a brick going back in, and a trowel.
    poly([-6, 5.6, -6, -1.8, -3.4, -1.8, -3.4, 0.6, 0.4, 0.6, 0.4, 2.2, 6, 2.2, 6, 5.6], STONE, STONE_INK, 0.9);
    line(-5.6, 3.8, 5.6, 3.8, '#7d7f8a', 0.7);
    g.fillStyle = '#e0a05a'; g.strokeStyle = '#5a3416'; g.lineWidth = 0.8;
    g.fillRect(-2.6, -2.4, 3.6, 2.2); g.strokeRect(-2.6, -2.4, 3.6, 2.2);
    poly([2.4, -1.2, 6.2, -5.6, 6.6, -1.8], '#cfd5de', '#3c424c', 0.8);         // trowel blade
    line(2.6, -1.4, 1.4, -0.2, '#7a4f28', 1.5);                                  // its handle
  });
  icon('moat', () => {
    // A ditch between grass banks, filled with water, and a spade at its edge.
    poly([-6.4, 0, -3.6, 0, -2.6, 5.4, 2.6, 5.4, 3.6, 0, 6.4, 0, 6.4, 5.8, -6.4, 5.8], '#7fb24a', '#2f4a1a', 0.8);
    poly([-3.3, 1.4, 3.3, 1.4, 2.5, 5.2, -2.5, 5.2], '#3d8fe0');
    g.beginPath(); g.moveTo(-2.4, 2.8); g.quadraticCurveTo(-1.2, 2.0, 0, 2.8); g.quadraticCurveTo(1.2, 3.6, 2.4, 2.8);
    g.strokeStyle = '#cfe8ff'; g.lineWidth = 0.8; g.stroke();
    g.save(); g.translate(3.4, -2.6); g.rotate(0.5);
    line(0, 3.2, 0, -3.6, '#8a5a30', 1.3);
    poly([-1.6, -3.4, 1.6, -3.4, 1.4, -5.6, 0, -6.6, -1.4, -5.6], '#7f8794', '#363b44', 0.6);
    g.restore();
  });
  icon('door', () => {
    g.fillStyle = STONE; g.strokeStyle = STONE_INK; g.lineWidth = 0.9;
    g.fillRect(-6, -5.6, 12, 11.2); g.strokeRect(-6, -5.6, 12, 11.2);
    g.beginPath(); g.moveTo(-3.6, 5.6); g.lineTo(-3.6, -1); g.quadraticCurveTo(0, -5.6, 3.6, -1); g.lineTo(3.6, 5.6); g.closePath();
    g.fillStyle = '#9c6a3c'; g.fill(); g.strokeStyle = '#3e2814'; g.stroke();
    line(0, -3.2, 0, 5.4, '#5e3c1e', 0.8);
    line(-3.4, 0.6, 3.4, 0.6, '#3c3e48', 1.1); line(-3.4, 3.4, 3.4, 3.4, '#3c3e48', 1.1);
  });
  icon('tower', () => {
    poly([-3.6, 5.8, -3.6, -3.4, -4.4, -3.4, -4.4, -6.2, -2.4, -6.2, -2.4, -4.6, -1, -4.6, -1, -6.2, 1, -6.2, 1, -4.6, 2.4, -4.6, 2.4, -6.2, 4.4, -6.2, 4.4, -3.4, 3.6, -3.4, 3.6, 5.8], STONE, STONE_INK, 0.9);
    g.fillStyle = '#3768d6'; g.fillRect(-3.5, -2.6, 7, 1.3);
    g.fillStyle = '#2a2c36'; g.fillRect(-0.5, 0.2, 1, 2.8);
  });
  icon('keep', () => {
    poly([-6.2, 5.8, -6.2, -1.6, -4.6, -1.6, -4.6, -0.4, -3.2, -0.4, -3.2, -1.6, 3.2, -1.6, 3.2, -0.4, 4.6, -0.4, 4.6, -1.6, 6.2, -1.6, 6.2, 5.8], STONE, STONE_INK, 0.9);
    poly([-2.6, -1.6, -2.6, -4.4, -1.4, -4.4, -1.4, -3.4, 1.4, -3.4, 1.4, -4.4, 2.6, -4.4, 2.6, -1.6], STONE_LIGHT, STONE_INK, 0.9);
    line(0.2, -4.4, 0.2, -6.9, '#4a3a2a', 0.8);
    poly([0.4, -6.9, 3.6, -6.2, 0.4, -5.4], '#3768d6');
    g.beginPath(); g.moveTo(-1.4, 5.8); g.lineTo(-1.4, 3); g.quadraticCurveTo(0, 1.4, 1.4, 3); g.lineTo(1.4, 5.8); g.closePath();
    g.fillStyle = '#7a5230'; g.fill();
  });

  // Pictures for the panels only (the resource bar): logs for wood, a worker's hooded head.
  icon('log', () => {
    g.fillStyle = '#a8703e'; g.strokeStyle = '#3a2618'; g.lineWidth = 0.9;
    rr(-5.4, -3.6, 9.4, 3.6, 1.8); g.fill(); g.stroke();
    rr(-4.4, 0.6, 9.4, 3.6, 1.8); g.fillStyle = '#8e5a30'; g.fill(); g.stroke();
    g.fillStyle = '#ecc68e';
    g.beginPath(); g.ellipse(4, -1.8, 1.5, 1.8, 0, 0, 7); g.fill(); g.stroke();
    g.beginPath(); g.ellipse(5, 2.4, 1.5, 1.8, 0, 0, 7); g.fill(); g.stroke();
  });
  icon('hood', () => {
    poly([-5.2, 6, -4.6, -0.6, -1.4, -5, 1.2, -6.2, 0.4, -4.4, 4.6, -0.6, 5.2, 6], '#4d84ea', '#1f2a44', 0.9);
    g.fillStyle = '#f1c49b'; rr(-2.8, -1.8, 5.6, 5.2, 1.6); g.fill();
    g.fillStyle = '#2a1e1e'; g.fillRect(-1.6, 0, 0.9, 1.2); g.fillRect(0.7, 0, 0.9, 1.2);
  });

  // Milestone 5: fighting and siege. Steel is pale with a dark edge, timber brown; the red of a
  // fight and the orange of fire are kept for those two ideas only.
  const STEEL = '#dfe5ee', STEEL_INK = '#39404c', WOOD = '#9c6a3c', WOOD_INK = '#3e2814';
  /** A sword from the pommel at (x0, y0) to the tip at (x1, y1). */
  const swordAt = (x0, y0, x1, y1, w = 1) => {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, px = -uy, py = ux;
    const gx = x0 + ux * 3.2, gy = y0 + uy * 3.2;                  // the crossguard
    const bw = 1.05 * w;
    poly([gx + px * bw, gy + py * bw, x1 - ux * 1.6 + px * bw * 0.9, y1 - uy * 1.6 + py * bw * 0.9, x1, y1,
      x1 - ux * 1.6 - px * bw * 0.9, y1 - uy * 1.6 - py * bw * 0.9, gx - px * bw, gy - py * bw], STEEL, STEEL_INK, 0.75);
    line(gx - px * 2.6 * w, gy - py * 2.6 * w, gx + px * 2.6 * w, gy + py * 2.6 * w, '#8a6a2a', 1.5);
    line(x0 + ux * 0.6, y0 + uy * 0.6, gx, gy, '#5a3a1e', 1.5);
    g.fillStyle = '#c9a23c'; g.beginPath(); g.arc(x0, y0, 0.95, 0, 7); g.fill();
  };
  /** A spear from its butt at (x0, y0) to its point at (x1, y1). */
  const spearAt = (x0, y0, x1, y1) => {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, px = -uy, py = ux;
    line(x0, y0, x1 - ux * 2.4, y1 - uy * 2.4, '#8a5a30', 1.5);
    const bx = x1 - ux * 3.4, by = y1 - uy * 3.4;
    poly([bx + px * 1.5, by + py * 1.5, x1, y1, bx - px * 1.5, by - py * 1.5, bx + ux * 0.6, by + uy * 0.6], STEEL, STEEL_INK, 0.75);
  };
  icon('spear', () => spearAt(-5.2, 5.2, 5.4, -5.4));
  icon('sword', () => swordAt(-5, 5, 5.2, -5.2));
  icon('fist', () => {
    g.fillStyle = '#e9b98c'; g.strokeStyle = '#6a4630'; g.lineWidth = 0.85;
    rr(-4.6, -3.6, 8.4, 7.4, 2.4); g.fill(); g.stroke();
    for (const fx of [-2.4, -0.2, 2]) line(fx, -3.4, fx, -0.4, '#6a4630', 0.7);
    rr(-5.4, -0.6, 3.6, 3.2, 1.4); g.fill(); g.stroke();                 // the thumb
    g.fillStyle = '#b07a52'; g.fillRect(-3.6, 3.6, 6, 2.2);                // the wrist
  });
  icon('fight', () => {
    // A sword raised in a swing, with the arc it cuts.
    g.beginPath(); g.arc(-1.2, 2.6, 7.6, -Math.PI * 0.98, -Math.PI * 0.55);
    g.strokeStyle = '#e8352b'; g.lineWidth = 1.5; g.stroke();
    swordAt(-4.6, 5, 4.4, -4.8);
  });
  icon('blades', () => {
    swordAt(-5, 5, 5, -5, 0.9);
    swordAt(5, 5, -5, -5, 0.9);
    // A spark where they cross.
    poly([0, -3.6, 0.9, -1.4, 3, -1.6, 1.2, 0, 2.4, 2.2, 0, 1, -2.4, 2.2, -1.2, 0, -3, -1.6, -0.9, -1.4], '#ffcf3a', '#b5321e', 0.6);
  });
  icon('guard', () => {
    // A shield: a steel rim, a red field, a pale band.
    const shield = (inset) => { g.beginPath(); g.moveTo(-5 + inset, -5.4 + inset); g.lineTo(5 - inset, -5.4 + inset); g.lineTo(5 - inset, -0.6); g.quadraticCurveTo(4.6 - inset, 3.8 - inset * 0.6, 0, 6 - inset); g.quadraticCurveTo(-4.6 + inset, 3.8 - inset * 0.6, -5 + inset, -0.6); g.closePath(); };
    shield(0); g.fillStyle = '#c3cad4'; g.fill(); g.strokeStyle = STEEL_INK; g.lineWidth = 0.9; g.stroke();
    shield(1.3); g.fillStyle = '#b8332a'; g.fill();
    line(0, -3.8, 0, 4, '#f3e2c0', 1.6); line(-3.4, -1.4, 3.4, -1.4, '#f3e2c0', 1.6);
  });
  icon('attack', () => {
    // A sword striking a wall, chips flying.
    poly([-6, 5.8, -6, 0.4, 2.4, 0.4, 2.4, 5.8], STONE, STONE_INK, 0.9);
    line(-5.6, 3, 2, 3, '#7d7f8a', 0.7); line(-2.4, 0.6, -2.4, 3, '#7d7f8a', 0.7); line(-0.2, 3, -0.2, 5.6, '#7d7f8a', 0.7);
    line(0.6, 0.6, -0.8, 2.6, '#3a3c46', 0.8);                                // a crack
    swordAt(6, -5.6, 0.8, -0.2, 0.85);
    for (const [a, b, c, d] of [[-1.6, -0.6, -3.6, -2.4], [-0.4, -1.4, -0.8, -4], [3.4, 0.2, 5.4, 0.6]]) line(a, b, c, d, '#e8352b', 0.9);
  });
  const wheel = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = '#6e4a2a'; g.fill(); g.strokeStyle = WOOD_INK; g.lineWidth = 0.7; g.stroke(); g.fillStyle = '#c99a5e'; g.beginPath(); g.arc(x, y, r * 0.35, 0, 7); g.fill(); };
  icon('catapult', () => {
    // A low frame on two wheels, the arm thrown up against its crossbar, a stone in the cup.
    poly([-5.8, 2, 5.6, 2, 5.6, 3.4, -5.8, 3.4], WOOD, WOOD_INK, 0.7);       // the frame
    poly([0.4, 2, 1.6, -3.8, 2.8, -3.8, 2.2, 2], '#b07a42', WOOD_INK, 0.7);  // the upright
    line(-0.6, 1.4, -4.2, -4.2, '#7a4f28', 1.6);                              // the arm
    g.beginPath(); g.arc(-4.6, -4.4, 1.5, Math.PI * 0.1, Math.PI * 1.1); g.strokeStyle = '#5a3a1e'; g.lineWidth = 1.1; g.stroke();
    g.fillStyle = '#9a9690'; g.beginPath(); g.arc(-4.6, -5, 1.25, 0, 7); g.fill(); g.strokeStyle = '#3a3836'; g.lineWidth = 0.6; g.stroke();
    wheel(-3.4, 3.8, 2); wheel(3.4, 3.8, 2);
  });
  icon('trebuchet', () => {
    // An A-frame, the long arm across it, the counterweight box at the short end, a sling.
    poly([-4.6, 5.6, -0.3, -2.6, 0.3, -2.6, 4.6, 5.6, 3.2, 5.6, 0, -0.2, -3.2, 5.6], WOOD, WOOD_INK, 0.7);
    line(-5.8, 5.4, 5.8, 5.4, '#6e4a2a', 1.4);
    line(-5.6, -5.4, 4, 0.4, '#7a4f28', 1.4);                                 // the arm
    g.fillStyle = '#7d7f8a'; g.strokeStyle = STONE_INK; g.lineWidth = 0.7;
    g.fillRect(2.4, 0.6, 3.4, 3.2); g.strokeRect(2.4, 0.6, 3.4, 3.2);         // counterweight
    line(-5.6, -5.4, -5.2, -1.8, '#4a3018', 0.6);                             // the sling
    g.fillStyle = '#9a9690'; g.beginPath(); g.arc(-5.1, -1.2, 1.1, 0, 7); g.fill();
    g.fillStyle = '#3a3c46'; g.beginPath(); g.arc(0, -2.6, 0.8, 0, 7); g.fill();
  });
  const ball = (x, y, r, fill = '#9a9690', ink = '#3a3836') => {
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = fill; g.fill(); g.strokeStyle = ink; g.lineWidth = 0.8; g.stroke();
    g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.32, 0, 7); g.fillStyle = 'rgba(255,255,255,0.55)'; g.fill();
  };
  icon('shot', () => { ball(-2.8, 2.6, 2.7); ball(2.8, 2.6, 2.7); ball(0, -2.2, 2.7); });
  const pot = (x, y, k) => {
    g.save(); g.translate(x, y); g.scale(k, k);
    g.beginPath(); g.moveTo(-1.6, -3.4); g.lineTo(1.6, -3.4); g.lineTo(1.3, -2.2);
    g.quadraticCurveTo(4.8, -1.2, 4.2, 2.2); g.quadraticCurveTo(3.4, 5.4, 0, 5.4); g.quadraticCurveTo(-3.4, 5.4, -4.2, 2.2);
    g.quadraticCurveTo(-4.8, -1.2, -1.3, -2.2); g.closePath();
    g.fillStyle = '#4a3a34'; g.fill(); g.strokeStyle = '#1e1614'; g.lineWidth = 0.8; g.stroke();
    line(-3.6, 1, 3.6, 1, '#8a5a3a', 0.7);
    poly([-1.4, -3.4, -0.6, -6.2, 0.2, -4.6, 0.9, -6.8, 1.6, -3.4], '#ff8a1e', '#b8401a', 0.5);
    g.restore();
  };
  icon('firepot', () => pot(0, 0.4, 1));
  icon('supply', () => {
    // A basket of shot and an arrow toward the weapon.
    poly([-5.6, 0.6, 1.6, 0.6, 0.6, 5.6, -4.6, 5.6], '#a8743c', '#5a3a1a', 0.8);
    ball(-3.4, -0.6, 1.7); ball(-0.6, -0.4, 1.7);
    line(1, -2.6, 4.8, -2.6, '#2a8a3a', 1.4); poly([6, -2.6, 3.8, -4.8, 3.8, -0.4], '#2a8a3a');
    line(3.6, 1.4, 3.6, 5.6, '#6e4a2a', 1.4); line(2, 5.6, 6, 5.6, '#6e4a2a', 1.4);
  });
  icon('orders', () => {
    // A rolled letter with a red aiming arrow on it.
    g.fillStyle = '#f3e2b8'; g.strokeStyle = '#7a5a2a'; g.lineWidth = 0.8;
    rr(-4.6, -4.4, 9.2, 8.8, 1); g.fill(); g.stroke();
    g.fillStyle = '#d9c08a'; rr(-5.6, -5.4, 11.2, 2, 1); g.fill(); g.stroke(); rr(-5.6, 3.4, 11.2, 2, 1); g.fill(); g.stroke();
    line(-2.6, 2, 2, -1.8, '#c0392b', 1.3); poly([3.4, -3, 0.4, -2.4, 2.6, -0.2], '#c0392b');
    g.beginPath(); g.arc(-2.6, 2, 1.1, 0, 7); g.strokeStyle = '#c0392b'; g.lineWidth = 0.8; g.stroke();
  });
  icon('fire', () => {
    // A stone on its arch, dots behind it, and the burst where it lands.
    for (const [x, y] of [[-5.4, 4.4], [-4.4, 1.6], [-2.8, -0.8], [-0.8, -2.4]]) { g.fillStyle = '#5a6070'; g.beginPath(); g.arc(x, y, 0.6, 0, 7); g.fill(); }
    ball(1.8, -3.2, 1.8);
    poly([4, 1.2, 4.8, 3, 6.4, 2.6, 5.4, 4, 6.4, 5.6, 4.6, 5, 3.6, 6.2, 3.2, 4.8, 1.6, 4.6, 3, 3.6], '#ff9a2e', '#b8401a', 0.6);
  });
  icon('cobbles', () => {
    // Fitted stones, set tight in rows (reinforced ground).
    g.fillStyle = '#7d7f8a'; g.fillRect(-6, -5.6, 12, 11.2);
    const stones = [[-6, -5.6, 4, 3.4], [-1.8, -5.6, 3.6, 3.4], [2, -5.6, 4, 3.4], [-6, -2, 2.6, 3.6], [-3.2, -2, 4.2, 3.6], [1.2, -2, 4.8, 3.6], [-6, 1.8, 4.6, 3.8], [-1.2, 1.8, 3.2, 3.8], [2.2, 1.8, 3.8, 3.8]];
    for (const [x, y, w, h] of stones) { g.fillStyle = '#b4b6bd'; g.strokeStyle = '#4a4c56'; g.lineWidth = 0.6; rr(x + 0.2, y + 0.2, w - 0.4, h - 0.4, 1); g.fill(); g.stroke(); }
  });

  // The health bar over a wounded worker: a dark back and a fill stretched to the health left.
  cell('barBack', 26, 6, () => { g.fillStyle = 'rgba(20, 22, 30, 0.85)'; rr(-12.5, -2.5, 25, 5, 2.5); g.fill(); });
  cell('barFill', 6, 6, () => { g.fillStyle = '#fff'; g.fillRect(-3, -3, 6, 6); });

  // The "?" and "!" bubbles: round, white, dark rim, a tail down to the left, red mark.
  for (const [name, mark] of [['stuck', '?'], ['danger', '!']]) {
    cell(name, BUBBLE + 4, BUBBLE + BUBBLE_TAIL + 2, () => {
      const r = BUBBLE / 2 - 0.8, oy = -BUBBLE_TAIL / 2;
      g.fillStyle = 'rgba(10, 20, 40, 0.3)'; g.beginPath(); g.arc(0.6, oy + 1.4, r, 0, 7); g.fill();
      poly([-3.2, oy + r - 1.8, -5.4, oy + r + BUBBLE_TAIL - 0.6, 2.2, oy + r - 1], '#fff', '#3b2a1c', 1.3);
      g.beginPath(); g.arc(0, oy, r, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#3b2a1c'; g.lineWidth = 1.3; g.stroke();
      poly([-2.6, oy + r - 2.6, -4.4, oy + r + 2.4, 1.6, oy + r - 2.2], '#fff');
      g.fillStyle = mark === '!' ? '#e8352b' : '#c51f17';
      g.font = font(14, 900); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(mark, 0, oy + 1);
    });
  }

  // Count chips (one, two or three digits wide) and the digits on them.
  for (let d = 1; d <= 3; d++) {
    const w = CHIP_H + (d - 1) * DIGIT_W;
    cell(`chip${d}`, w + 2, CHIP_H + 2, () => {
      g.fillStyle = '#1d2433'; rr(-w / 2, -CHIP_H / 2, w, CHIP_H, CHIP_H / 2); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 1.1; g.stroke();
    });
  }
  for (let n = 0; n <= 9; n++) {
    cell(`digit${n}`, DIGIT_W, DIGIT_H + 1, () => {
      g.fillStyle = '#fff'; g.font = font(DIGIT_H + 0.5, 800); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(n), 0, 0.6);
    });
  }

  // The pill over workers underground: deep blue, white rim, up arrow, room for 1 to 3 digits,
  // and a white pointer below.
  for (let d = 1; d <= 3; d++) {
    const w = 22 + d * DIGIT_W;
    cell(`pill${d}`, w + 2, PILL_H + PILL_TAIL + 2, () => {
      const oy = -PILL_TAIL / 2;
      g.fillStyle = 'rgba(10, 20, 40, 0.3)'; rr(-w / 2 + 0.6, oy - PILL_H / 2 + 1.4, w, PILL_H, PILL_H / 2); g.fill();
      poly([-4, oy + PILL_H / 2 - 0.5, 0, oy + PILL_H / 2 + PILL_TAIL, 4, oy + PILL_H / 2 - 0.5], '#fff');
      g.fillStyle = 'rgba(27, 63, 156, 0.96)'; rr(-w / 2, oy - PILL_H / 2, w, PILL_H, PILL_H / 2); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
      const ax = -w / 2 + 9;
      line(ax, oy + 4.2, ax, oy - 3, '#fff', 1.8);
      poly([ax, oy - 5.4, ax + 3.4, oy - 1.6, ax - 3.4, oy - 1.6], '#fff');
    });
  }

  // The selection ring: two white rings with a dark halo, and a faint light fill.
  cell('ring', RING_PX / K * 1, RING_PX / K * 1, () => {
    const R = RING_PX / K / 2;
    const ringAt = (r, halo, width) => {
      g.beginPath(); g.arc(0, 0, r, 0, 7);
      g.strokeStyle = 'rgba(12, 30, 90, 0.55)'; g.lineWidth = halo; g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = width; g.stroke();
    };
    g.beginPath(); g.arc(0, 0, R * 0.86, 0, 7); g.fillStyle = 'rgba(255, 255, 255, 0.16)'; g.fill();
    ringAt(R * 0.86, 3.2, 1.7);
    ringAt(R * 0.6, 2.6, 1.2);
  });
  return { canvas, cells };
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

const RECORD = 48;
const MODE_SPRITE = 0, MODE_RING = 1;
export const BADGE_ALL_PX = 40;   // figures this tall on screen (CSS pixels) all get badges
const BADGE_GROUP = 20;            // badges closer than this (both ways) share one
const BUBBLE_GROUP = 22;
const PILL_GROUP = 44;
const RING_RADIUS = 0.62;          // in tiles
const BAR_W = 22, BAR_H = 4;       // the health bar, CSS pixels
const BAR_GROUP = 13;              // bars closer than this (both ways) share one
const STRUCK = 0.08;               // a worker whose blow flash is above this is being struck ("!")
const ENEMY_BAR_PX = 32;           // enemy bars show on figures at least this tall on screen...
const ENEMY_HOVER_PX = 34;         // ...or this near the pointer
const RING_MIN_PX = 9;             // the smallest radius on screen, CSS pixels

const VS = `#version 300 es
layout(location = 0) in vec2 aCorner;   // -0.5..0.5, y down
layout(location = 1) in vec3 iAnchor;
layout(location = 2) in vec4 iA;
layout(location = 3) in float iE;
layout(location = 4) in vec4 iUv;
layout(location = 5) in vec4 iTint;
layout(location = 6) in float iMode;
uniform mat4 uViewProj;
uniform vec2 uPxToNdc;                  // 2 / CSS width, 2 / CSS height
out vec2 vUv;
out vec4 vTint;
void main() {
  vUv = mix(iUv.xy, iUv.zw, aCorner + 0.5);
  vTint = vec4(iTint.rgb * iTint.a, iTint.a); // premultiplied
  if (iMode > 0.5) {
    // A ring on the ground: a square of 2 radii, tilted with the ground's slope, a hair above it.
    vec2 l = aCorner * 2.0 * iA.x;
    vec3 w = iAnchor + vec3(l.x, l.y, iA.y * l.x + iA.z * l.y + 0.08);
    gl_Position = uViewProj * vec4(w, 1.0);
    return;
  }
  vec4 c = uViewProj * vec4(iAnchor, 1.0);
  if (c.w <= 0.001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float cs = cos(iE), sn = sin(iE);
  vec2 q = aCorner * iA.zw;
  q = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y) + iA.xy;
  // Over everything: the nearest depth there is.
  gl_Position = vec4(c.xy / c.w + vec2(q.x, -q.y) * uPxToNdc, -0.9999, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUv;
in vec4 vTint;
uniform sampler2D uSheet;
out vec4 outColour;
void main() {
  vec4 t = texture(uSheet, vUv) * vTint;
  if (t.a < 0.004) discard;
  outColour = t;
}`;

const QUAD = new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);

// Solid materials, for the height of a fall.
const SOLID = new Uint8Array(256);
for (let m = 0; m < MATERIALS.length; m++) SOLID[m] = MATERIALS[m].solid ? 1 : 0;

/** Would worker i's fall, if it goes on to the floor below, be more than is safe? */
function fallsTooFar(world, ws, i) {
  const b = (ws.y[i] * world.width + ws.x[i]) * LEVELS;
  let z = ws.z[i] - 1;
  while (z > 0 && SOLID[world.cells[b + z]] === 0) z--;
  return ws.fallen[i] + (ws.z[i] - 1 - z) > SAFE_FALL;
}

/**
 * The marker layer. scale: CSS-pixel size factor (a little bigger on touch screens). fogView: the
 * fog of war (fog.js): an enemy's health bar shows only where the player watches it.
 */
export function createMarkerLayer(gl, world, { scale = 1, fogView = null } = {}) {
  const { canvas: sheetCanvas, cells } = paintSheet();
  const iconCells = BADGE_ICONS.map((n) => cells[n]);
  const digitCells = Array.from({ length: 10 }, (_, n) => cells[`digit${n}`]);

  const program = createProgram(gl, VS, FS);
  const u = uniformLocations(gl, program, ['uViewProj', 'uPxToNdc', 'uSheet']);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheetCanvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);

  gl.bindVertexArray(null);
  const quadVbo = createBuffer(gl, gl.ARRAY_BUFFER, QUAD);
  const quadIbo = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, QUAD_INDICES);
  const instances = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  const attr = (loc, size, type, norm, offset) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, type, norm, RECORD, offset);
    gl.vertexAttribDivisor(loc, 1);
  };
  attr(1, 3, gl.FLOAT, false, 0);
  attr(2, 4, gl.FLOAT, false, 12);
  attr(3, 1, gl.FLOAT, false, 28);
  attr(4, 4, gl.UNSIGNED_SHORT, true, 32);
  attr(5, 4, gl.UNSIGNED_BYTE, true, 40);
  attr(6, 1, gl.UNSIGNED_BYTE, false, 44);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadIbo);
  gl.bindVertexArray(null);

  // Quad records.
  let capacity = 0, f32 = null, u16 = null, u8 = null, gpuBytes = 0, count = 0;
  function grow(n) {
    capacity = Math.max(512, n, capacity * 2);
    const buf = new ArrayBuffer(capacity * RECORD), old = u8;
    f32 = new Float32Array(buf); u16 = new Uint16Array(buf); u8 = new Uint8Array(buf);
    if (old) u8.set(old.subarray(0, count * RECORD));
  }
  grow(512);

  /** One quad. */
  function quad(x, y, z, a, b, c, d, e, cellRec, r, g, bl, alpha, mode) {
    if (count === capacity) grow(count + 1);
    const k = count++, o = k * (RECORD / 4), o16 = k * (RECORD / 2) + 16, o8 = k * RECORD + 40;
    f32[o] = x; f32[o + 1] = y; f32[o + 2] = z;
    f32[o + 3] = a; f32[o + 4] = b; f32[o + 5] = c; f32[o + 6] = d; f32[o + 7] = e;
    u16[o16] = cellRec.u0 * 65535; u16[o16 + 1] = cellRec.v0 * 65535;
    u16[o16 + 2] = cellRec.u1 * 65535; u16[o16 + 3] = cellRec.v1 * 65535;
    u8[o8] = r; u8[o8 + 1] = g; u8[o8 + 2] = bl; u8[o8 + 3] = alpha; u8[o8 + 4] = mode;
  }
  const sprite = (x, y, z, ox, oy, cellRec, turn = 0, r = 255, g = 255, b = 255, a = 255) =>
    quad(x, y, z, ox * scale, oy * scale, cellRec.w * scale, cellRec.h * scale, turn, cellRec, r, g, b, a, MODE_SPRITE);

  /** A number on a chip, centred at (ox, oy) from the anchor. */
  function chipNumber(x, y, z, ox, oy, n) {
    const digits = n >= 100 ? 3 : n >= 10 ? 2 : 1;
    sprite(x, y, z, ox, oy, cells[`chip${digits}`]);
    numberAt(x, y, z, ox, oy, n, digits);
  }
  function numberAt(x, y, z, ox, oy, n, digits) {
    let v = Math.min(n, 999);
    for (let k = digits - 1; k >= 0; k--) {
      sprite(x, y, z, ox + (k - (digits - 1) / 2) * DIGIT_W * 0.92, oy, digitCells[v % 10]);
      v = Math.floor(v / 10);
    }
  }

  // The screen positions of the player's workers this frame (for picking and the box).
  const screen = {
    n: 0, slot: new Int32Array(256), fx: new Float32Array(256), fy: new Float32Array(256),
    hx: new Float32Array(256), hy: new Float32Array(256), depth: new Float32Array(256),
  };
  function growScreen(n) {
    const cap = Math.max(n, screen.slot.length * 2);
    for (const key of ['slot', 'fx', 'fy', 'hx', 'hy', 'depth']) {
      const a = new screen[key].constructor(cap); a.set(screen[key]); screen[key] = a;
    }
  }

  // Candidates for badges, bubbles and pills (reused arrays).
  const makeList = (n) => ({
    n: 0, slot: new Int32Array(n), x: new Float32Array(n), y: new Float32Array(n), depth: new Float32Array(n),
    kind: new Int32Array(n), flag: new Int32Array(n), order: new Int32Array(n), sx: new Float32Array(n), sy: new Float32Array(n),
    leader: new Int32Array(n), count: new Int32Array(n), ax: new Float32Array(n), ay: new Float32Array(n), az: new Float32Array(n),
  });
  let badges = makeList(256), bubbles = makeList(256), pills = makeList(256), bars = makeList(256);
  const scratch = createGroupScratch();
  const G = new Float64Array(3);
  const stats = { ms: 0, quads: 0, badges: 0, bubbles: 0, pills: 0, rings: 0, bars: 0 };
  const teamRgb = TEAM_COLOURS.map((c) => c.map((v) => Math.round(v * 0.82)));

  function push(list, slot, sx, sy, depth, kind, flag, ax, ay, az) {
    if (list.n === list.slot.length) {
      const bigger = makeList(list.n * 2);
      for (const key of Object.keys(bigger)) if (key !== 'n') bigger[key].set(list[key]);
      bigger.n = list.n;
      if (list === badges) badges = bigger; else if (list === bubbles) bubbles = bigger; else if (list === bars) bars = bigger; else pills = bigger;
      list = bigger;
    }
    const k = list.n++;
    list.slot[k] = slot; list.x[k] = sx; list.y[k] = sy; list.depth[k] = depth; list.kind[k] = kind; list.flag[k] = flag;
    list.ax[k] = ax; list.ay[k] = ay; list.az[k] = az;
    return list;
  }

  /** Puts the candidates of a list in order (by kind, then front first) and groups them. */
  function sortAndGroup(list, radius) {
    const n = list.n, ord = list.order;
    for (let k = 0; k < n; k++) ord[k] = k;
    // Insertion sort: the lists are short (tens), and this allocates nothing.
    for (let k = 1; k < n; k++) {
      const v = ord[k], kv = list.kind[v], dv = list.depth[v];
      let j = k - 1;
      while (j >= 0 && (list.kind[ord[j]] > kv || (list.kind[ord[j]] === kv && list.depth[ord[j]] > dv))) { ord[j + 1] = ord[j]; j--; }
      ord[j + 1] = v;
    }
    for (let k = 0; k < n; k++) { list.sx[k] = list.x[ord[k]]; list.sy[k] = list.y[ord[k]]; }
    return groupMarkers(n, list.sx, list.sy, radius * scale, list.leader, list.count, scratch);
  }

  const P = new Float32Array(4);
  /** Projects (x, y, z) with the camera into P: CSS pixels x, y and clip w (0 if behind). */
  function project(m, x, y, z, w, h) {
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0.001) { P[2] = 0; return false; }
    P[0] = (cx / cw * 0.5 + 0.5) * w;
    P[1] = (0.5 - cy / cw * 0.5) * h;
    P[2] = cw;
    return true;
  }

  /**
   * Builds this frame's quads. Call after the figures' update (it reads their drawn places).
   * cssW, cssH: the canvas in CSS pixels. o: { player, selected (Uint8Array by slot, 1 =
   * selected), hover (a slot or -1) }. view: the renderer's view (mode, cut plane).
   */
  function update(cam, cssW, cssH, figures, o, view) {
    const t0 = performance.now();
    count = 0;
    badges.n = 0; bubbles.n = 0; pills.n = 0; bars.n = 0;
    screen.n = 0;
    let rings = 0;
    const ws = world.workers, m = cam.viewProj;
    const X = figures.drawnX, Y = figures.drawnY, Z = figures.drawnZ;
    if (!X) { stats.ms = performance.now() - t0; return; }
    const player = o.player, selected = o.selected, hover = o.hover;
    const hit = figures.hitFlash, health = ws.health;
    const px = o.px === undefined ? -1e9 : o.px, py = o.py === undefined ? -1e9 : o.py;
    const surface = view.mode === 0, cut = view.mode === 1;
    // (The figures' plane: workers in the ghost row in front of the cut have markers too.)
    const plane = view.figurePlane || view.plane, W = world.width;
    const pxUnit = figures.pxPerUnit;
    if (screen.slot.length < ws.count) growScreen(ws.count);

    for (let i = 0, end = ws.count; i < end; i++) {
      if (ws.state[i] === W_NONE || ws.owner[i] !== player) continue;
      const z = Z[i];
      if (z !== z) continue;                       // out of view (NaN)
      const x = X[i], y = Y[i];
      if (cut && plane[0] * x + plane[1] * y + plane[2] * (z + 0.85) > plane[3]) continue;
      // Ground only (ground.js): a worker in its own doorway is not underground.
      const gt = groundTop(world, ws.y[i] * W + ws.x[i]);
      const under = gt > ws.z[i];
      if (surface && under) {
        // Out of sight underground: counted in a pill over the ground above.
        const gz = gt + 1;
        if (project(m, x, y, gz, cssW, cssH)) pills = push(pills, i, P[0], P[1], P[2], 0, 0, x, y, gz);
        continue;
      }
      if (!project(m, x, y, z, cssW, cssH)) continue;
      const fx = P[0], fy = P[1], depth = P[2];
      const hz = z + FIGURE_HEIGHT + 0.12;
      project(m, x, y, hz, cssW, cssH);
      const hx = P[0], hy = P[1];
      // Off screen (with a margin): nothing to draw or pick.
      if (hx < -40 || hx > cssW + 40 || Math.max(hy, fy) < -40 || Math.min(hy, fy) > cssH + 40) continue;
      const k = screen.n++;
      screen.slot[k] = i; screen.fx[k] = fx; screen.fy[k] = fy; screen.hx[k] = hx; screen.hy[k] = hy; screen.depth[k] = depth;

      const st = ws.state[i];
      const struck = hit !== null && hit[i] > STRUCK;
      const danger = st === W_DROWN || struck || (st === W_FALL && fallsTooFar(world, ws, i));
      // A worker walking home after giving its round up (Collect that found nothing too) keeps its
      // "?" all the way home, not only for the few seconds of the rules' stuck timer (0.1.01).
      const stuck = !danger && (ws.stuckTimer[i] > 0 || ws.homeWhy[i] === HOME_GAVE_UP);
      const figurePx = FIGURE_HEIGHT * pxUnit / depth;
      const sel = selected !== null && i < selected.length && selected[i] !== 0;
      // Close up everyone gets a badge, except a worker already showing "?" or "!"; one walking
      // home after giving its round up shows the house beside its "?" (jobs and rounds).
      let icon = NO_ICON;
      const gaveUp = stuck && ws.homeWhy[i] === HOME_GAVE_UP;
      if (sel || i === hover || gaveUp || (figurePx > BADGE_ALL_PX && !danger && !stuck)) {
        // Defending itself (fighting, not on a Fight or Guard step): crossed blades.
        icon = ws.fight[i] !== FIGHT_NONE && !onFightStep(world, i) ? ICON_INDEX.blades : workerIcon(world, i);
      }
      if (icon !== NO_ICON) badges = push(badges, i, hx, hy, depth, 0, icon, x, y, hz);
      if (health[i] < WORKER_HEALTH) bars = push(bars, i, hx, hy, depth, health[i], icon !== NO_ICON ? 1 : 0, x, y, hz);
      if (danger || stuck) {
        // Beside the badge if there is one, else straight above the head.
        const beside = icon !== NO_ICON ? 1 : 0;
        bubbles = push(bubbles, i, hx + beside * 15 * scale, hy - beside * 8 * scale, depth, danger ? 0 : 1, beside, x, y, hz);
      }
      if (sel) {
        // The ring, tilted with the ground under it.
        standHeight(world, x, y, ws.z[i], G);
        // At least RING_MIN_PX across on screen, so a selected worker far off still shows one.
        const radius = Math.max(RING_RADIUS, RING_MIN_PX * scale * depth / pxUnit);
        quad(x, y, z, radius, G[1], G[2], 0, 0, cells.ring, 255, 255, 255, 255, MODE_RING);
        rings++;
      }
    }

    // Enemy workers: only their health bars, and only close up or near the pointer.
    for (let i = 0, end = ws.count; i < end; i++) {
      if (ws.state[i] === W_NONE || ws.owner[i] === player || health[i] >= WORKER_HEALTH) continue;
      const z = Z[i];
      if (z !== z || !visibleTo(fogView, SEE_WORKER, ws.owner[i], ws.x[i], ws.y[i])) continue;
      const x = X[i], y = Y[i];
      if (cut && plane[0] * x + plane[1] * y + plane[2] * (z + 0.85) > plane[3]) continue;
      if (surface && groundTop(world, ws.y[i] * W + ws.x[i]) > ws.z[i]) continue;
      const hz = z + FIGURE_HEIGHT + 0.12;
      if (!project(m, x, y, hz, cssW, cssH)) continue;
      const hx = P[0], hy = P[1], depth = P[2];
      if (hx < -40 || hx > cssW + 40 || hy < -40 || hy > cssH + 40) continue;
      const near = Math.abs(hx - px) < ENEMY_HOVER_PX && Math.abs(hy + 14 - py) < ENEMY_HOVER_PX * 1.4;
      if (!near && FIGURE_HEIGHT * pxUnit / depth < ENEMY_BAR_PX) continue;
      bars = push(bars, i, hx, hy, depth, health[i], 0, x, y, hz);
    }

    // Badges, then health bars, then bubbles, then pills, each grouped; drawn far to near within a kind.
    const nb = sortAndGroup(badges, BADGE_GROUP);
    for (let k = badges.n - 1; k >= 0; k--) {
      if (badges.leader[k] !== k) continue;
      const c = badges.order[k], slot = badges.slot[c];
      const ax = badges.ax[c], ay = badges.ay[c], az = badges.az[c];
      const icon = badges.flag[c];
      // The square's middle sits above the head, its pointer just touching the hood.
      const oy = -(BADGE / 2 + BADGE_TAIL + 1), cellOy = oy + BADGE_TAIL / 2 + 1;
      const team = teamRgb[ws.owner[slot] & 7];
      sprite(ax, ay, az, 0, cellOy, cells.badgeFace);
      sprite(ax, ay, az, 0, cellOy, cells.badgeEdge, 0, team[0], team[1], team[2]);
      let turn = 0;
      if (icon === ICON_INDEX.arrow) {
        // Turned to where the worker heads on screen: project a point a tile ahead.
        const d = ws.dir[slot];
        project(m, ax, ay, az, cssW, cssH);
        const sx0 = P[0], sy0 = P[1];
        project(m, ax + DIR_DX[d], ay + DIR_DY[d], az, cssW, cssH);
        turn = Math.atan2(P[0] - sx0, -(P[1] - sy0));
      }
      sprite(ax, ay, az, 0, oy, iconCells[icon], turn);
      if (badges.count[k] > 1) chipNumber(ax, ay, az, BADGE / 2 + 1, oy - BADGE / 2 + 1, badges.count[k]);
    }
    // Health bars: the most wounded first (kind = health left), over the head or over its badge.
    const nh = sortAndGroup(bars, BAR_GROUP);
    for (let k = bars.n - 1; k >= 0; k--) {
      if (bars.leader[k] !== k) continue;
      const c = bars.order[k];
      const ax = bars.ax[c], ay = bars.ay[c], az = bars.az[c];
      const share = Math.max(0, Math.min(1, bars.kind[c] / WORKER_HEALTH));
      const oy = bars.flag[c] ? -(BADGE + BADGE_TAIL + 6) : -5;
      const enemy = ws.owner[bars.slot[c]] !== player;
      const w = BAR_W * (enemy ? 0.85 : 1);
      quad(ax, ay, az, 0, oy * scale, (w + 3) * scale, (BAR_H + 3) * scale, 0, cells.barBack, 255, 255, 255, 255, MODE_SPRITE);
      const fw = w * share;
      const [r, g, b] = share > 0.55 ? [118, 214, 120] : share > 0.3 ? [244, 200, 64] : [255, 84, 60];
      if (fw > 0.5) quad(ax, ay, az, (-w / 2 + fw / 2) * scale, oy * scale, fw * scale, BAR_H * scale, 0, cells.barFill, r, g, b, 255, MODE_SPRITE);
    }
    const nu = sortAndGroup(bubbles, BUBBLE_GROUP);
    for (let k = bubbles.n - 1; k >= 0; k--) {
      if (bubbles.leader[k] !== k) continue;
      const c = bubbles.order[k];
      const ax = bubbles.ax[c], ay = bubbles.ay[c], az = bubbles.az[c];
      const beside = bubbles.flag[c] !== 0;
      const ox = beside ? 15 : 0, oy = -(BUBBLE / 2 + BUBBLE_TAIL) - (beside ? 8 : 0);
      sprite(ax, ay, az, ox, oy + BUBBLE_TAIL / 2, bubbles.kind[c] === 0 ? cells.danger : cells.stuck);
      if (bubbles.count[k] > 1) chipNumber(ax, ay, az, ox + BUBBLE / 2, oy - BUBBLE / 2 + 2, bubbles.count[k]);
    }
    const np = sortAndGroup(pills, PILL_GROUP);
    for (let k = pills.n - 1; k >= 0; k--) {
      if (pills.leader[k] !== k) continue;
      const c = pills.order[k], n = pills.count[k];
      const digits = n >= 100 ? 3 : n >= 10 ? 2 : 1;
      const cellRec = cells[`pill${digits}`];
      const oy = -(PILL_H / 2 + PILL_TAIL) - 6;
      sprite(pills.ax[c], pills.ay[c], pills.az[c], 0, oy + PILL_TAIL / 2, cellRec);
      numberAt(pills.ax[c], pills.ay[c], pills.az[c], 4, oy, n, digits); // right of the arrow
    }

    if (count > 0) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      if (count * RECORD > gpuBytes) {
        gpuBytes = capacity * RECORD;
        gl.bufferData(gl.ARRAY_BUFFER, gpuBytes, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, u8, 0, count * RECORD);
    }
    stats.quads = count; stats.badges = nb; stats.bubbles = nu; stats.pills = np; stats.rings = rings; stats.bars = nh;
    // Smoothed: the browser's clock is coarse (often a tenth of a millisecond).
    stats.ms += (performance.now() - t0 - stats.ms) * 0.05;
  }

  /** Draws the quads: blended, depth-tested (only rings can fail it), no depth writes. */
  function draw(cam, cssW, cssH, rstats) {
    if (count === 0) return;
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.uViewProj, false, cam.viewProj);
    gl.uniform2f(u.uPxToNdc, 2 / cssW, 2 / cssH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(u.uSheet, 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);
    gl.bindVertexArray(null);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D, null);
    rstats.drawCalls++;
    rstats.triangles += count * 2;
  }

  /**
   * The workers counted by the underground pill drawn at CSS-pixel point (sx, sy) last frame:
   * their slots pushed to `out` (an array). Returns how many (0: no pill there).
   */
  function pillMembers(sx, sy, out) {
    const n = pills.n;
    let hit = -1;
    for (let k = 0; k < n && hit < 0; k++) {
      if (pills.leader[k] !== k) continue;
      const c = pills.order[k], cnt = pills.count[k];
      const digits = cnt >= 100 ? 3 : cnt >= 10 ? 2 : 1;
      const halfW = ((22 + digits * DIGIT_W) / 2 + 6) * scale;
      const cy = pills.y[c] - (PILL_H / 2 + PILL_TAIL + 6) * scale;
      if (Math.abs(sx - pills.x[c]) <= halfW && Math.abs(sy - cy) <= (PILL_H / 2 + 6) * scale) hit = k;
    }
    if (hit < 0) return 0;
    let found = 0;
    for (let m = 0; m < n; m++) if (pills.leader[m] === hit) { out.push(pills.slot[pills.order[m]]); found++; }
    return found;
  }

  return { update, draw, screen, stats, sheet: sheetCanvas, cells, pillMembers };
}
