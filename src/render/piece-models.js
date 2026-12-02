// Models of castle pieces (milestone 4): the keep, towers, wall sections, the door, palisade and
// stone wall segments, built from copies of the one solid of boxes.js (a box whose top may taper
// to a point), in the low-poly look of the chosen mockup: grey stone with lighter battlements,
// dark arrow slits, a wooden gate with iron bands, a banner in the owner's colour. Pure: no WebGL,
// so the models are tested in Node.
//
// A model fills the box the rules give the piece: its footprint is sx by sy tiles (east-west,
// north-south, as built, turned or not) and its body is sz levels tall; battlements, a lintel
// over the gate and banners stand above that, and a footing reaches down into the ground so no
// slope shows a gap under a wall. Coordinates are local to the piece: x east from its west edge,
// y south from its north edge, z up from its lowest level.
//
// Every model is written once, in its own frame: u along the piece (its length), v across it
// from its outer face (v = 0, the side away from the castle) inward, w up. The quarter turn
// `front` (0 north, 1 east, 2 south, 3 west: the way its outer face looks) maps that frame onto
// the map, so one description serves every side of every castle.
//
// Damage shows in three stages by health against normal health (damageStage): whole; cracked (a
// few dark cracks and a missing battlement); badly damaged (a bite out of the top, more cracks).
// A piece above its normal health (reinforced) wears a band of new stone or timber braces.
//
// A part is PART_FLOATS numbers: centre x, centre y, foot z, size x, y, z, taper, r, g, b.

import {
  PIECE_KEEP, PIECE_TOWER, PIECE_WALL, PIECE_DOOR, PIECE_PALISADE, PIECE_SEGMENT,
} from '../sim/constants.js';

export const PART_FLOATS = 10;
export const STAGE_WHOLE = 0, STAGE_CRACKED = 1, STAGE_BROKEN = 2;

/**
 * The damage stage of a piece with `health` of normal `full`: whole down to four fifths,
 * cracked down to two fifths, badly damaged below.
 */
export function damageStage(health, full) {
  if (health * 5 >= full * 4) return STAGE_WHOLE;
  if (health * 5 >= full * 2) return STAGE_CRACKED;
  return STAGE_BROKEN;
}

/** Is a piece with this health reinforced (above its normal full health)? */
export function isReinforced(health, full) {
  return health > full;
}

// Colours, 0..255, as they look fully lit.
export const PIECE_COLOURS = {
  body: [164, 164, 170],      // the wall's face
  stoneA: [174, 173, 176],    // single stones a shade apart from the face
  stoneB: [152, 152, 160],
  light: [200, 200, 205],     // battlements, tops
  dark: [124, 125, 134],      // footings, string courses, corbels
  walk: [150, 140, 124],      // the walkway on top of a wall
  slit: [44, 46, 56],         // arrow slits
  crack: [66, 64, 72],
  newStone: [204, 198, 186],  // a reinforcing band: fresh, a little warmer stone
  wood: [150, 104, 62],       // the gate's planks
  woodDark: [104, 70, 42],
  woodLight: [176, 128, 80],
  newWood: [206, 162, 104],   // timber braces of a reinforced wooden piece
  iron: [70, 72, 82],
  pole: [90, 80, 70],
  mound: [126, 98, 66],       // the earth bank a palisade stands in
  inside: [52, 46, 44],       // the dark of a gate's arch
};

// --- the model being written (module state: one model at a time, nothing created per part) ---
let OUT = null;          // { f: Float32Array, n }
let Q = 0, A = 1, B = 1; // the quarter turn, and the frame's length (u) and depth (v)
let SHADE = 1;           // a darkening of the stone for damage (soot and dust)
let SEED = 0;

function hash(a, b) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/** A number in 0..1, the same for the same piece and k. */
const rnd = (k) => hash(SEED, k);

/** A part from (u0, v0, w0) to (u1, v1, w1) in the frame, colour [r, g, b], taper 0..1. */
function put(u0, v0, w0, u1, v1, w1, c, taper = 0, shade = SHADE) {
  let x0, x1, y0, y1;
  if (Q === 0) { x0 = u0; x1 = u1; y0 = v0; y1 = v1; }
  else if (Q === 1) { x0 = B - v1; x1 = B - v0; y0 = u0; y1 = u1; }
  else if (Q === 2) { x0 = A - u1; x1 = A - u0; y0 = B - v1; y1 = B - v0; }
  else { x0 = v0; x1 = v1; y0 = A - u1; y1 = A - u0; }
  const o = OUT;
  if ((o.n + 1) * PART_FLOATS > o.f.length) {
    const bigger = new Float32Array(o.f.length * 2);
    bigger.set(o.f);
    o.f = bigger;
  }
  const f = o.f, i = o.n++ * PART_FLOATS;
  f[i] = (x0 + x1) / 2; f[i + 1] = (y0 + y1) / 2; f[i + 2] = w0;
  f[i + 3] = x1 - x0; f[i + 4] = y1 - y0; f[i + 5] = w1 - w0;
  f[i + 6] = taper;
  f[i + 7] = Math.min(255, c[0] * shade); f[i + 8] = Math.min(255, c[1] * shade); f[i + 9] = Math.min(255, c[2] * shade);
}

const C = PIECE_COLOURS;

/**
 * A crack on face `face` of a box (0 the outer face v = v0, 1 the end u = u1, 2 the inner face
 * v = v1, 3 the end u = u0), at `at` along the face (0..1) and height w, `len` levels long: two
 * thin dark strokes, the second set a little aside, so it reads as a jagged line.
 */
function crack(face, u0, v0, u1, v1, at, w, len, k) {
  // Three strokes stepping sideways, thinner toward the end, on a patch where the face has
  // spalled (a darker stone), so the crack reads from the default camera distance.
  const side = rnd(k) < 0.5 ? -1 : 1, step = 0.1 + 0.08 * rnd(k + 1);
  const p = 0.04; // how far it stands proud of the face
  const along = (a) => (face === 0 || face === 2 ? u0 + (u1 - u0) * a : v0 + (v1 - v0) * a);
  const lo = along(0) + 0.06, hi = along(1) - 0.06;  // kept on the face
  const c0 = Math.min(hi, Math.max(lo, along(at)));
  const patch = (a0, a1, wa, wb, col, depth) => {
    a0 = Math.max(lo - 0.04, a0); a1 = Math.min(hi + 0.04, a1);
    if (a1 <= a0) return;
    if (face === 0 || face === 2) { const v = face === 0 ? v0 : v1; put(a0, v - depth, wa, a1, v + depth, wb, col, 0, 1); }
    else { const u = face === 1 ? u1 : u0; put(u - depth, a0, wa, u + depth, a1, wb, col, 0, 1); }
  };
  patch(c0 - 0.24, c0 + 0.24, w + len * 0.25, w + len * 0.62, C.stoneB, 0.02);
  for (let s = 0; s < 3; s++) {
    const c = c0 + side * step * s, t = 0.055 - s * 0.012;
    const wa = w + (len / 3) * s - 0.03, wb = w + (len / 3) * (s + 1);
    patch(c - t, c + t, wa, wb, C.crack, p);
  }
}

/** Merlons along the outer edge of a wall top from u0 to u1, skipping those in [skip0, skip1) and number `missing`. */
function merlonsAlong(u0, u1, w, n, missing, skip0, skip1, inner = false) {
  const pitch = (u1 - u0) / n, half = pitch * 0.29;
  for (let k = 0; k < n; k++) {
    if (k === missing) continue;
    const c = u0 + (k + 0.5) * pitch;
    if (c > skip0 && c < skip1) continue;
    if (inner) put(c - half, B - 0.3, w, c + half, B - 0.02, w + 0.6, C.light);
    else put(c - half, 0.02, w, c + half, 0.3, w + 0.6, C.light);
  }
}

// ---------------------------------------------------------------------------------------------
// The models
// ---------------------------------------------------------------------------------------------

/** A stone wall section, or a stone wall segment (one tile): footing, face, battlements on the outer edge, a walk. */
function wallModel(H, stage, reinforced) {
  const T = B;
  put(-0.04, -0.06, -1.0, A + 0.04, T + 0.06, 0.32, C.dark);
  // The face, with a bite out of its top when badly damaged.
  let b0 = A + 1, b1 = A + 1;
  const depth = Math.min(1.5, H * 0.38);
  if (stage === STAGE_BROKEN) {
    const width = Math.max(0.7, A * 0.4);
    b0 = A <= 1 ? 0.15 : (A - width) * (0.15 + 0.7 * rnd(3));
    b1 = Math.min(A, b0 + width);
    if (b0 > 0) put(0, 0.05, 0.32, b0, T - 0.05, H, C.body);
    put(b0, 0.05, 0.32, b1, T - 0.05, H - depth, C.body);
    put(b0, 0.05, H - depth, b0 + Math.min(0.3, (b1 - b0) / 3), T - 0.05, H - depth * 0.45, C.body);
    put(b1 - Math.min(0.25, (b1 - b0) / 3), 0.05, H - depth, b1, T - 0.05, H - depth * 0.7, C.body);
    if (b1 < A) put(b1, 0.05, 0.32, A, T - 0.05, H, C.body);
    // Broken blocks lying in the bite.
    put(b0 + 0.3, 0.2, H - depth, b0 + 0.62, T - 0.25, H - depth + 0.22, C.light, 0.2);
  } else put(0, 0.05, 0.32, A, T - 0.05, H, C.body);
  // A string course halfway up, both faces.
  put(-0.02, 0.025, H * 0.48, A + 0.02, T - 0.025, H * 0.48 + 0.14, C.dark);
  // The walk along the top, a low parapet on the inner edge, battlements on the outer edge.
  const walk = (a, b) => { if (b > a) { put(a, 0.3, H, b, T - 0.22, H + 0.03, C.walk); put(a, T - 0.22, H, b, T - 0.04, H + 0.3, C.light); } };
  walk(0, Math.min(A, b0)); walk(b1, A);
  const n = Math.max(2, Math.round(A / 0.8));
  merlonsAlong(0, A, H, n, stage >= STAGE_CRACKED ? Math.floor(rnd(5) * n) : -1, b0 - 0.1, b1 + 0.1);
  // A few stones a shade lighter or darker on the faces, so the wall is not one flat grey.
  if (A >= 2) for (let k = 0; k < 3; k++) {
    const u = 0.3 + (A - 0.9) * rnd(20 + k), w = 0.6 + (H - 1.6) * rnd(30 + k);
    const c = k === 1 ? C.stoneB : C.stoneA, face = k === 2 ? T - 0.03 : 0.03;
    put(u, face - 0.03, w, u + 0.55, face + 0.03, w + 0.3, c);
  }
  if (stage >= STAGE_CRACKED) {
    crack(0, 0, 0.05, A, T - 0.05, 0.15 + 0.3 * rnd(7), 0.5 + rnd(8), 1.4, 9);
    if (A > 1) {
      crack(0, 0, 0.05, A, T - 0.05, 0.6 + 0.3 * rnd(16), H - 1.8, 1.4, 17);
      crack(2, 0, 0.05, A, T - 0.05, 0.2 + 0.6 * rnd(10), 0.8, 1.4, 11);
    }
  }
  if (stage === STAGE_BROKEN) {
    crack(0, 0, 0.05, A, T - 0.05, Math.min(0.95, b0 / A + 0.02), H - depth - 1.3, 1.3, 12);
    crack(0, 0, 0.05, A, T - 0.05, 0.1 + 0.3 * rnd(13), 0.4, 1.4, 14);
    crack(2, 0, 0.05, A, T - 0.05, Math.min(0.95, b1 / A), H - depth - 1.1, 1.1, 15);
  }
  if (reinforced) {
    put(-0.07, -0.08, H * 0.22, A + 0.07, T + 0.08, H * 0.22 + 0.5, C.newStone, 0, 1);
    put(0.06, -0.11, 0.3, 0.42, 0.05, H * 0.6, C.newStone, 0.35, 1);
    if (A > 1) put(A - 0.42, -0.11, 0.3, A - 0.06, 0.05, H * 0.6, C.newStone, 0.35, 1);
  }
}

/** A corner tower: footing, a tall face with slits, a team band, a corbelled top with battlements, a pennant. */
function towerModel(H, stage, reinforced, team) {
  put(-0.06, -0.06, -1.0, A + 0.06, B + 0.06, 0.4, C.dark);
  const broken = stage === STAGE_BROKEN;
  const top = H - 0.6;
  if (broken) {
    // A bite out of one half: that half ends low and jagged, the battlements over it are gone.
    put(0.04, 0.04, 0.4, A - 0.04, B / 2, top, C.body);
    put(0.04, B / 2, 0.4, A - 0.04, B - 0.04, top - 1.7, C.body);
    put(0.04, B / 2, top - 1.7, A * 0.4, B * 0.72, top - 1.1, C.body);
    put(A * 0.55, B / 2 + 0.2, top - 1.7, A * 0.85, B * 0.7, top - 1.45, C.light, 0.2);
  } else put(0.04, 0.04, 0.4, A - 0.04, B - 0.04, top, C.body);
  put(0, 0, H - 1.6, A, broken ? B / 2 : B, H - 1.38, team, 0, 1);  // the owner's band
  const half = broken ? B / 2 : B;
  put(-0.08, -0.08, top, A + 0.08, half + (broken ? 0 : 0.08), top + 0.25, C.dark);
  put(-0.04, -0.04, top + 0.25, A + 0.04, half + (broken ? 0 : 0.04), H, C.light);
  // Battlements: corners and middles of the four edges.
  const m = 0.42, ms = [[0, 0], [A / 2, 0], [A, 0], [A, B / 2], [A, B], [A / 2, B], [0, B], [0, B / 2]];
  const missing = stage >= STAGE_CRACKED ? Math.floor(rnd(5) * 3) : -1;
  ms.forEach(([u, v], k) => {
    if (k === missing || (broken && v > B / 2 - 0.01)) return;
    const cu = Math.min(A - m / 2 + 0.04, Math.max(m / 2 - 0.04, u)), cv = Math.min(B - m / 2 + 0.04, Math.max(m / 2 - 0.04, v));
    put(cu - m / 2, cv - m / 2, H, cu + m / 2, cv + m / 2, H + 0.55, C.light);
  });
  // Arrow slits on the four faces.
  put(A / 2 - 0.08, 0.0, 2.3, A / 2 + 0.08, 0.06, 3.2, C.slit, 0, 1);
  put(A / 2 - 0.08, B - 0.06, 2.3, A / 2 + 0.08, B, 3.2, C.slit, 0, 1);
  put(A - 0.06, B / 2 - 0.08, 2.3, A, B / 2 + 0.08, 3.2, C.slit, 0, 1);
  put(0, B / 2 - 0.08, 2.3, 0.06, B / 2 + 0.08, 3.2, C.slit, 0, 1);
  // A pennant in the owner's colour (gone with the top when badly damaged).
  if (!broken) {
    put(A / 2 - 0.05, B / 4 - 0.05, H, A / 2 + 0.05, B / 4 + 0.05, H + 1.5, C.pole, 0, 1);
    put(A / 2 + 0.05, B / 4 - 0.03, H + 1.0, A / 2 + 0.75, B / 4 + 0.03, H + 1.45, team, 0, 1);
  }
  if (stage >= STAGE_CRACKED) {
    crack(0, 0.04, 0.04, A - 0.04, B - 0.04, 0.25 + 0.2 * rnd(7), 0.8 + rnd(8), 1.4, 9);
    crack(1, 0.04, 0.04, A - 0.04, B - 0.04, 0.6, 1.6 + rnd(10), 1.2, 11);
  }
  if (broken) {
    crack(3, 0.04, 0.04, A - 0.04, B - 0.04, 0.3, 1.0, 1.6, 12);
    crack(2, 0.04, 0.04, A - 0.04, B - 0.04, 0.7, top - 3.4, 1.5, 13);
  }
  if (reinforced) {
    put(-0.08, -0.08, 0.9, A + 0.08, B + 0.08, 1.45, C.newStone, 0, 1);
    // Buttresses at the four corners.
    for (const [u, v] of [[0, 0], [A, 0], [A, B], [0, B]]) {
      const u0 = u === 0 ? -0.1 : A - 0.3, v0 = v === 0 ? -0.1 : B - 0.3;
      put(u0, v0, 0.4, u0 + 0.4, v0 + 0.4, 2.6, C.newStone, 0.4, 1);
    }
  }
}

/** The keep: footing, a great block with string courses, four corner turrets, battlements, an inner tower with the banner, a door. */
function keepModel(H, stage, reinforced, team) {
  const S = A; // square
  const roof = H;  // the flat roof is the box's top
  put(-0.08, -0.08, -1.0, S + 0.08, S + 0.08, 0.5, C.dark);
  put(0.12, 0.12, 0.5, S - 0.12, S - 0.12, roof - 0.7, C.body);
  put(0.06, 0.06, roof - 0.7, S - 0.06, S - 0.06, roof, C.light);
  put(0.08, 0.08, 2.4, S - 0.08, S - 0.08, 2.56, C.dark);
  put(0.08, 0.08, 4.5, S - 0.08, S - 0.08, 4.66, C.dark);
  const broken = stage === STAGE_BROKEN;
  // Corner turrets, a little taller than the roof; the one at the back right loses its top when badly damaged.
  const t = 1.3;
  [[0, 0], [S - t, 0], [S - t, S - t], [0, S - t]].forEach(([u, v], k) => {
    const ruined = broken && k === 2;
    const tt = ruined ? roof - 1.2 : roof + 0.7;
    put(u - 0.04, v - 0.04, 0.5, u + t, v + t, tt, C.body);
    if (ruined) { put(u + 0.2, v + 0.3, tt, u + 0.7, v + 0.9, tt + 0.35, C.body); return; }
    put(u - 0.1, v - 0.1, tt, u + t + 0.06, v + t + 0.06, tt + 0.22, C.dark);
    for (const [a, b] of [[0, 0], [t - 0.36, 0], [t - 0.36, t - 0.36], [0, t - 0.36]]) {
      if (stage >= STAGE_CRACKED && k === 1 && a === 0 && b === 0) continue;
      put(u + a - 0.06, v + b - 0.06, tt + 0.22, u + a + 0.36, v + b + 0.36, tt + 0.75, C.light);
    }
    put(u + t / 2 - 0.07, v - 0.06, tt - 2.2, u + t / 2 + 0.07, v, tt - 1.4, C.slit, 0, 1);
  });
  // Battlements along the roof's edges between the turrets.
  for (let side = 0; side < 4; side++) {
    for (let k = 0; k < 3; k++) {
      if (stage >= STAGE_CRACKED && side === 2 && k === 1) continue;
      if (broken && side === 1 && k === 2) continue;
      const c = t + 0.4 + k * (S - 2 * t - 0.8) / 2, h = 0.22;
      let u0 = c - h, u1 = c + h, v0 = 0.06, v1 = 0.4;
      if (side === 1) { [u0, u1, v0, v1] = [S - 0.4, S - 0.06, c - h, c + h]; }
      else if (side === 2) { [v0, v1] = [S - 0.4, S - 0.06]; }
      else if (side === 3) { [u0, u1, v0, v1] = [0.06, 0.4, c - h, c + h]; }
      put(u0, v0, roof, u1, v1, roof + 0.5, C.light);
    }
  }
  // The inner tower with the owner's banner (broken off when badly damaged).
  const it0 = S / 2 - 1.0, it1 = S / 2 + 1.0;
  const itTop = broken ? roof + 1.0 : roof + 2.2;
  put(it0, it0, roof, it1, it1, itTop, C.body);
  if (broken) {
    put(it0, it0, itTop, it0 + 0.9, it1, itTop + 0.5, C.body);
    put(it0 + 0.3, it0 + 0.3, itTop + 0.5, it0 + 0.7, it0 + 1.0, itTop + 0.8, C.body);
  } else {
    put(it0 - 0.08, it0 - 0.08, itTop, it1 + 0.08, it1 + 0.08, itTop + 0.2, C.dark);
    for (const [a, b] of [[it0, it0], [S / 2 - 0.18, it0], [it1 - 0.36, it0], [it1 - 0.36, S / 2 - 0.18], [it1 - 0.36, it1 - 0.36], [S / 2 - 0.18, it1 - 0.36], [it0, it1 - 0.36], [it0, S / 2 - 0.18]]) {
      put(a - 0.04, b - 0.04, itTop + 0.2, a + 0.36, b + 0.36, itTop + 0.66, C.light);
    }
    put(S / 2 - 0.06, S / 2 - 0.06, itTop + 0.2, S / 2 + 0.06, S / 2 + 0.06, itTop + 2.4, C.pole, 0, 1);
    put(S / 2 + 0.06, S / 2 - 0.04, itTop + 1.5, S / 2 + 1.25, S / 2 + 0.04, itTop + 2.3, team, 0, 1);
  }
  // The door on the front (the outer face looks toward the castle's gate), banners beside it.
  put(S / 2 - 0.55, -0.02, 0.5, S / 2 + 0.55, 0.14, 2.1, C.wood, 0, 1);
  put(S / 2 - 0.55, -0.02, 2.1, S / 2 + 0.55, 0.14, 2.55, C.wood, 1, 1);
  put(S / 2 - 0.03, -0.04, 0.5, S / 2 + 0.03, 0.12, 2.2, C.woodDark, 0, 1);
  for (const u of [S / 2 - 1.15, S / 2 + 0.75]) {
    put(u, 0.02, 2.95, u + 0.4, 0.1, 4.2, team, 0, 1);
    put(u, 0.02, 2.95, u + 0.4, 0.1, 2.6, team, 1, 1);
  }
  // Arrow slits on the other faces.
  for (const [u0, v0, u1, v1] of [[S / 2 - 0.08, S - 0.1, S / 2 + 0.08, S], [S - 0.1, S / 2 - 0.08, S, S / 2 + 0.08], [0, S / 2 - 0.08, 0.1, S / 2 + 0.08]]) {
    put(u0, v0, 3.0, u1, v1, 4.1, C.slit, 0, 1);
    put(u0, v0, 5.0, u1, v1, 5.8, C.slit, 0, 1);
  }
  if (stage >= STAGE_CRACKED) {
    crack(0, 0.12, 0.12, S - 0.12, S - 0.12, 0.72, 1.0, 1.5, 7);
    crack(1, 0.12, 0.12, S - 0.12, S - 0.12, 0.35, 3.0, 1.4, 9);
  }
  if (broken) {
    crack(2, 0.12, 0.12, S - 0.12, S - 0.12, 0.4, 2.0, 2.0, 11);
    crack(3, 0.12, 0.12, S - 0.12, S - 0.12, 0.6, 0.9, 1.8, 13);
    crack(0, 0.12, 0.12, S - 0.12, S - 0.12, 0.25, 4.0, 1.6, 15);
  }
  if (reinforced) put(-0.08, -0.08, 1.0, S + 0.08, S + 0.08, 1.7, C.newStone, 0, 1);
}

/** The castle door: two wooden leaves with planks and iron bands under a stone lintel with battlements. */
function doorModel(H, stage, reinforced, team, enemy) {
  const wood = enemy ? C.woodDark : C.wood, plank = enemy ? [70, 48, 30] : C.woodDark;
  // The lintel over the gateway, carrying the wall's walk and battlements across.
  put(-0.02, 0, H, A + 0.02, B, H + 1.0, C.body);
  put(-0.02, 0.025, H + 0.1, A + 0.02, B - 0.025, H + 0.24, C.dark);
  put(0, 0.3, H + 1.0, A, B - 0.22, H + 1.03, C.walk);
  put(0, B - 0.22, H + 1.0, A, B - 0.04, H + 1.3, C.light);
  merlonsAlong(0, A, H + 1.0, 2, -1, -1, -1);
  // The pointed arch: dark under the lintel's edge.
  put(0.08, 0.1, H - 0.4, A - 0.08, B - 0.1, H + 0.35, C.inside, 0.75, 1);
  // The shield of the owner over the arch, on both faces.
  put(A / 2 - 0.26, -0.04, H + 0.36, A / 2 + 0.26, 0.02, H + 0.86, team, 0, 1);
  put(A / 2 - 0.26, B - 0.02, H + 0.36, A / 2 + 0.26, B + 0.04, H + 0.86, team, 0, 1);
  // The two leaves, a hole broken in one when badly damaged.
  const broken = stage === STAGE_BROKEN;
  put(0.03, 0.22, -0.3, A / 2, B - 0.22, H - 0.05, wood, 0, 1);
  if (broken) {
    put(A / 2, 0.22, -0.3, A - 0.03, B - 0.22, H - 1.35, wood, 0, 1);
    put(A / 2, 0.22, H - 1.35, A / 2 + 0.25, B - 0.22, H - 0.6, wood, 0, 1);
    put(A - 0.3, 0.22, H - 1.35, A - 0.03, B - 0.22, H - 0.95, wood, 0, 1);
  } else put(A / 2, 0.22, -0.3, A - 0.03, B - 0.22, H - 0.05, wood, 0, 1);
  // Planks (lines through both faces), the split between the leaves, iron bands.
  for (const u of [A * 0.25, A * 0.75]) put(u - 0.025, 0.19, 0, u + 0.025, B - 0.19, broken && u > A / 2 ? H - 1.35 : H - 0.1, plank, 0, 1);
  put(A / 2 - 0.04, 0.18, 0, A / 2 + 0.04, B - 0.18, H - 0.05, plank, 0, 1);
  put(0.03, 0.17, 0.55, A - 0.03, B - 0.17, 0.75, C.iron, 0, 1);
  put(0.03, 0.17, H - 0.95, broken ? A / 2 + 0.1 : A - 0.03, B - 0.17, H - 0.75, C.iron, 0, 1);
  if (stage >= STAGE_CRACKED) {
    // Splintered gashes in the planks.
    put(A * 0.32, 0.18, 1.2, A * 0.42, B - 0.18, 1.75, C.inside, 0.3, 1);
    put(A * 0.6, 0.18, 0.3, A * 0.66, B - 0.18, 0.9, C.inside, 0, 1);
  }
  if (broken) put(A * 0.12, 0.18, 1.6, A * 0.2, B - 0.18, 2.4, C.inside, 0, 1);
  if (reinforced) {
    put(-0.02, 0.12, 1.15, A + 0.02, B - 0.12, 1.4, C.newWood, 0, 1);
    put(-0.02, 0.12, 2.35, A + 0.02, B - 0.12, 2.58, C.newWood, 0, 1);
    put(A / 2 - 0.12, 0.13, 0.1, A / 2 + 0.12, B - 0.13, H - 0.3, C.newWood, 0, 1);
  }
}

/** A palisade segment: pointed stakes in a bank of earth, bound by two rails (a row along `row`, or a cluster). */
function palisadeModel(H, stage, reinforced, cluster) {
  put(0, 0, -0.6, A, B, 0.12, C.mound, 0.15, 1);
  const stakes = cluster ? [[0.28, 0.28], [0.72, 0.3], [0.7, 0.72], [0.3, 0.7]] : [[0.18, 0.5], [0.5, 0.5], [0.82, 0.5]];
  const w = cluster ? 0.13 : 0.15;
  stakes.forEach(([u, v], k) => {
    let h = H - 0.55 + 0.25 * (rnd(40 + k) - 0.5);
    const snapped = (stage >= STAGE_CRACKED && k === 1) || (stage === STAGE_BROKEN && k === 2);
    if (snapped) h -= 0.9 + 0.3 * rnd(50 + k);
    const c = k % 2 ? C.woodLight : C.wood;
    put(u - w, v - w * 0.92, -0.3, u + w, v + w * 0.92, h, c, 0, 1);
    if (snapped) put(u - w, v - w * 0.92, h, u + w * 0.2, v + w * 0.92, h + 0.22, c, 0.6, 1);
    else put(u - w, v - w * 0.92, h, u + w, v + w * 0.92, h + 0.5, c, 1, 1);
  });
  if (!cluster) {
    put(0, 0.3, 1.65, A, 0.36, 1.82, C.woodDark, 0, 1);
    if (stage < STAGE_BROKEN) put(0, 0.64, 1.65, A, 0.7, 1.82, C.woodDark, 0, 1);
  } else put(0.12, 0.12, 1.6, 0.88, 0.88, 1.76, C.woodDark, 0, 1);
  if (reinforced) {
    put(0, 0.27, 0.85, A, 0.33, 1.02, C.newWood, 0, 1);
    put(0, 0.67, 0.85, A, 0.73, 1.02, C.newWood, 0, 1);
  }
}

/**
 * Writes the model of a piece into `out` ({ f: Float32Array, n }: out.n parts after the call;
 * f grows by doubling). kind: index in PIECES; sx, sy, sz: its box (as built, turned or not).
 * o: { front (0..3: the way its outer face looks; a long piece takes the nearer of its two
 * long sides), stage (damageStage), reinforced, team [r, g, b], enemy (a door darker for
 * whoever does not own it), cluster (a palisade with no palisade beside it), seed }.
 * Returns out.n.
 */
export function buildPieceModel(out, kind, sx, sy, sz, o = {}) {
  OUT = out;
  out.n = 0;
  const stage = o.stage || 0, reinforced = !!o.reinforced, team = o.team || [200, 200, 200];
  SEED = o.seed | 0;
  let front = (o.front | 0) & 3;
  // A long piece only looks out of one of its long sides.
  if (sx > sy && (front === 1 || front === 3)) front = 0;
  if (sy > sx && (front === 0 || front === 2)) front = 1;
  Q = front;
  A = Q === 1 || Q === 3 ? sy : sx;
  B = Q === 1 || Q === 3 ? sx : sy;
  SHADE = stage === STAGE_BROKEN ? 0.9 : stage === STAGE_CRACKED ? 0.96 : 1;
  switch (kind) {
    case PIECE_KEEP: keepModel(sz, stage, reinforced, team); break;
    case PIECE_TOWER: towerModel(sz, stage, reinforced, team); break;
    case PIECE_DOOR: doorModel(sz, stage, reinforced, team, !!o.enemy); break;
    case PIECE_PALISADE: palisadeModel(sz, stage, reinforced, !!o.cluster); break;
    case PIECE_WALL: case PIECE_SEGMENT: default: wallModel(sz, stage, reinforced); break;
  }
  OUT = null;
  return out.n;
}

/** A reusable output for buildPieceModel. */
export function createPartList(capacity = 128) {
  return { f: new Float32Array(capacity * PART_FLOATS), n: 0 };
}

/**
 * The quarter turn a piece's outer face looks toward (0 N, 1 E, 2 S, 3 W), away from the point
 * (cx, cy) (its castle's centre): for a long piece the nearer of its long sides, for a square
 * one the larger of the two differences.
 */
export function frontAway(x, y, sx, sy, cx, cy) {
  const dx = x + sx / 2 - cx, dy = y + sy / 2 - cy;
  if (sx > sy) return dy < 0 ? 0 : 2;
  if (sy > sx) return dx > 0 ? 1 : 3;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy < 0 ? 0 : 2;
}

/** The quarter turn toward a point (tx, ty) from the middle of a box (for the keep's door: toward the gate). */
export function frontToward(x, y, sx, sy, tx, ty) {
  const dx = tx - (x + sx / 2), dy = ty - (y + sy / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy < 0 ? 0 : 2;
}
