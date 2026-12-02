// The siege weapons' models (milestone 5), as data: a catapult, a trebuchet, and the assembly site
// of each at four stages of delivery. Pure (no WebGL), so the sizes are tested in Node; drawn by
// engines.js.
//
// Units: one tile across, one level up. A model faces +y, the way it throws; its foot is the
// middle of its tile on the ground. A part is an object:
//   at     [x, y, z] the middle of the part's foot (static parts), or, for parts on the arm,
//          relative to the arm's pivot along the arm's own axes (z along the arm)
//   size   [x, y, z]
//   pitch  a tilt about the x axis (radians; positive tips the top backward, toward -y)
//   taper  0 box .. 1 pyramid (the top shrinks)
//   colour a key of COLOURS in models.js, or 'team'
//   arm    1: part of the throwing arm (turns with it about `pivot`); 2: hangs from the arm at
//          `at` (moves with it but stays upright: a counterweight, a sling)
//   board  true: a board that goes missing when the weapon is nearly worn out
// Each model also gives `scale` (the whole model is drawn that much bigger), `pivot` (the arm's axle, from the foot), `rest` (the arm's tilt when
// cocked), `throw` (how far it swings when it fires: added to rest) and the arm's timing in ticks:
// `rise` (the swing), `hold`, `back` (winding it down again).

import { ENGINES } from '../sim/constants.js';

const Q = Math.PI / 4;

/** A drum (the winch): three boxes turned a third of a right angle apart (axle along x). */
function drum(x, y, z, r, w, colour) {
  const d = r * 2 * 0.8;
  return [0, 1, 2].map((k) => ({ at: [x, y, z - d / 2], size: [w, d, d], pitch: (k * Q * 2) / 3, colour }));
}

/**
 * A spoked wheel (axle along x) of radius r round (y, z): a rim of eight short boards, each
 * tangent to the circle, two crossed spokes and a hub. (Square boxes turned against each other
 * make a star, not a wheel.)
 */
function wheel(x, y, z, r, w, colour) {
  const parts = [], t = r * 0.24, len = 2 * r * Math.tan(Math.PI / 8) + t * 0.5;
  for (let k = 0; k < 8; k++) {
    const a = k * Q, my = y - r * Math.sin(a), mz = z + r * Math.cos(a);
    parts.push({ at: [x, my, mz - t / 2], size: [w, len, t], pitch: a, colour });
  }
  parts.push({ at: [x, y, z - r], size: [w * 0.6, t * 0.7, r * 2], pitch: Q, colour: 'plank' });
  parts.push({ at: [x, y, z - r], size: [w * 0.6, t * 0.7, r * 2], pitch: -Q, colour: 'plank' });
  parts.push({ at: [x, y, z - r * 0.22], size: [w * 1.4, r * 0.44, r * 0.44], colour: 'iron' });
  return parts;
}

function catapult() {
  const parts = [
    // The low frame: two rails, three cross beams.
    { at: [-0.42, 0, 0.14], size: [0.14, 1.8, 0.16], colour: 'plankDark' },
    { at: [0.42, 0, 0.14], size: [0.14, 1.8, 0.16], colour: 'plankDark' },
    { at: [0, -0.78, 0.15], size: [1.0, 0.13, 0.13], colour: 'plank', board: true },
    { at: [0, 0.12, 0.15], size: [1.0, 0.13, 0.13], colour: 'plank' },
    { at: [0, 0.78, 0.15], size: [1.0, 0.13, 0.13], colour: 'plank', board: true },
    // Planks laid over the back.
    { at: [-0.2, -0.55, 0.3], size: [0.2, 0.42, 0.04], colour: 'plank', board: true },
    { at: [0.2, -0.55, 0.3], size: [0.2, 0.42, 0.04], colour: 'plank', board: true },
    // The uprights and the padded crossbar the arm strikes.
    { at: [-0.32, 0.22, 0.28], size: [0.12, 0.12, 0.86], colour: 'plank' },
    { at: [0.32, 0.22, 0.28], size: [0.12, 0.12, 0.86], colour: 'plank' },
    { at: [-0.32, 0.46, 0.25], size: [0.1, 0.1, 0.75], pitch: 0.65, colour: 'plankDark' },   // braces
    { at: [0.32, 0.46, 0.25], size: [0.1, 0.1, 0.75], pitch: 0.65, colour: 'plankDark' },
    { at: [0, 0.22, 1.1], size: [0.78, 0.16, 0.16], colour: 'plankDark' },
    { at: [0, 0.22, 1.08], size: [0.36, 0.2, 0.2], colour: 'team' },                           // the pad
    // The axle the arm turns on, and the winch at the back.
    { at: [0, -0.3, 0.27], size: [0.9, 0.1, 0.1], colour: 'iron' },
    ...drum(0, -0.82, 0.42, 0.11, 0.62, 'plankDark'),
    // Four wheels.
    ...wheel(-0.56, -0.58, 0.24, 0.24, 0.08, 'wheel'), ...wheel(0.56, -0.58, 0.24, 0.24, 0.08, 'wheel'),
    ...wheel(-0.56, 0.58, 0.24, 0.24, 0.08, 'wheel'), ...wheel(0.56, 0.58, 0.24, 0.24, 0.08, 'wheel'),
    // A pennant in the owner's colour.
    { at: [0.42, -0.85, 0.22], size: [0.05, 0.05, 1.05], colour: 'pole' },
    { at: [0.42, -1.04, 0.98], size: [0.03, 0.34, 0.24], colour: 'team' },
    // The arm, cocked back: a beam and the cup at its end.
    { at: [0, 0, -0.08], size: [0.13, 0.13, 1.2], colour: 'plank', arm: 1 },
    { at: [0, 0, 0.98], size: [0.3, 0.3, 0.1], colour: 'plankDark', arm: 1 },
    { at: [0, 0, 1.06], size: [0.3, 0.06, 0.12], colour: 'plankDark', arm: 1 },
    { at: [0, 0, 0.32], size: [0.16, 0.16, 0.08], colour: 'rope', arm: 1 },
  ];
  return { parts, pivot: [0, -0.3, 0.32], rest: 1.2, throw: -1.72, rise: 5, hold: 10, back: 55, scale: 1.4 };
}

function trebuchet() {
  const lean = Math.atan2(0.85, 2.3), leg = Math.hypot(0.85, 2.3);
  const parts = [
    // The base: two long beams and cross beams.
    { at: [-0.58, 0, 0.12], size: [0.17, 2.5, 0.2], colour: 'plankDark' },
    { at: [0.58, 0, 0.12], size: [0.17, 2.5, 0.2], colour: 'plankDark' },
    { at: [0, -1.12, 0.14], size: [1.34, 0.16, 0.16], colour: 'plank', board: true },
    { at: [0, 1.12, 0.14], size: [1.34, 0.16, 0.16], colour: 'plank', board: true },
    { at: [0, 0, 0.14], size: [1.34, 0.16, 0.16], colour: 'plank' },
    // The A-frames, one each side, and the axle on top.
    { at: [-0.58, -0.425, 0.11], size: [0.14, 0.14, leg], pitch: -lean, colour: 'plank' },
    { at: [-0.58, 0.425, 0.11], size: [0.14, 0.14, leg], pitch: lean, colour: 'plank' },
    { at: [0.58, -0.425, 0.11], size: [0.14, 0.14, leg], pitch: -lean, colour: 'plank' },
    { at: [0.58, 0.425, 0.11], size: [0.14, 0.14, leg], pitch: lean, colour: 'plank' },
    { at: [-0.58, 0, 1.15], size: [0.12, 1.0, 0.1], colour: 'plankDark', board: true },        // braces
    { at: [0.58, 0, 1.15], size: [0.12, 1.0, 0.1], colour: 'plankDark', board: true },
    { at: [0, 0, 2.34], size: [1.36, 0.13, 0.13], colour: 'iron' },
    // Iron bands where the legs meet.
    { at: [-0.58, 0, 2.26], size: [0.2, 0.24, 0.16], colour: 'iron' },
    { at: [0.58, 0, 2.26], size: [0.2, 0.24, 0.16], colour: 'iron' },
    // The winch at the back, and the trough the sling lies in.
    ...drum(0, -1.0, 0.48, 0.13, 0.9, 'plankDark'),
    { at: [0, -1.28, 0.26], size: [0.32, 0.6, 0.06], colour: 'plankDark' },
    // A pennant on top in the owner's colour.
    { at: [0.58, 0, 2.4], size: [0.05, 0.05, 0.75], colour: 'pole' },
    { at: [0.58, -0.2, 2.86], size: [0.03, 0.38, 0.26], colour: 'team' },
    { at: [-0.58, 0.02, 0.55], size: [0.02, 0.5, 0.36], colour: 'team' },                      // a painted board
    // The arm: a long beam through the axle, the short end toward the counterweight.
    { at: [0, 0, -0.78], size: [0.15, 0.15, 3.45], colour: 'plank', arm: 1 },
    { at: [0, 0, -0.1], size: [0.2, 0.2, 0.22], colour: 'iron', arm: 1 },
    { at: [0, 0, 2.55], size: [0.18, 0.18, 0.1], colour: 'iron', arm: 1 },
    // The counterweight: a box of stones hanging from the short end.
    { at: [0, 0, -0.78], size: [0.5, 0.5, 0.56], colour: 'stoneMid', arm: 2, hang: 0.1 },
    { at: [0, 0, -0.78], size: [0.56, 0.56, 0.1], colour: 'plankDark', arm: 2, hang: 0.1 },
    // The sling: a rope and its pouch, hanging from the long end.
    { at: [0, 0, 2.62], size: [0.04, 0.04, 0.55], colour: 'rope', arm: 2, hang: 0 },
    { at: [0, 0, 2.62], size: [0.22, 0.14, 0.12], colour: 'rope', arm: 2, hang: 0.55 },
  ];
  return { parts, pivot: [0, 0, 2.34], rest: 2.4, throw: -2.95, rise: 9, hold: 8, back: 75, scale: 1.25 };
}

export const SITE_STAGES = 4;

/**
 * The assembly site of weapon kind `kind` at stage 0..3: a staked plot, timber stacking up (and
 * iron for a trebuchet), and at the last stage the base frame already laid.
 */
function siteModel(kind, stage) {
  const big = kind === 1, half = big ? 0.85 : 0.7;
  const parts = [{ at: [0, 0, -1.2], size: [half * 2, half * 2.4, 1.24], taper: 0.02, colour: 'plot' }];
  for (const [x, y] of [[-half, -half * 1.2], [half, -half * 1.2], [half, half * 1.2], [-half, half * 1.2]]) {
    parts.push({ at: [x, y, -0.1], size: [0.1, 0.1, 0.8], taper: 0.25, colour: 'stake' });
  }
  parts.push({ at: [0, -half * 1.2, 0.5], size: [half * 2, 0.05, 0.05], colour: 'rope' }, { at: [0, half * 1.2, 0.5], size: [half * 2, 0.05, 0.05], colour: 'rope' });
  parts.push({ at: [-half, 0, 0.5], size: [0.05, half * 2.4, 0.05], colour: 'rope' }, { at: [half, 0, 0.5], size: [0.05, half * 2.4, 0.05], colour: 'rope' });
  // Timber, in layers, more at each stage.
  const beams = [
    [-0.28, -0.3, 0.02, 0.0], [0.0, -0.3, 0.02, 0.0], [0.28, -0.3, 0.02, 0.0],
    [-0.14, -0.3, 0.16, 0.0], [0.14, -0.3, 0.16, 0.0], [0.0, -0.3, 0.3, 0.0],
  ];
  const n = [0, 3, 5, 6][stage];
  for (let k = 0; k < n; k++) {
    const [x, y, z] = beams[k];
    parts.push({ at: [x, y * (big ? 1.2 : 1), z], size: [0.13, big ? 1.4 : 1.1, 0.13], colour: k % 2 ? 'plankDark' : 'plank' });
  }
  if (big && stage >= 2) parts.push({ at: [0.3, 0.55, 0.02], size: [0.3, 0.16, 0.1], colour: 'iron' }, { at: [0.3, 0.55, 0.12], size: [0.24, 0.14, 0.08], colour: 'iron' });
  if (stage >= 3) {
    // The base frame laid out.
    parts.push({ at: [-half * 0.7, 0.2, 0.02], size: [0.14, half * 1.8, 0.14], colour: 'plankDark' });
    parts.push({ at: [half * 0.7, 0.2, 0.02], size: [0.14, half * 1.8, 0.14], colour: 'plankDark' });
    parts.push({ at: [0, 0.2 + half * 0.8, 0.04], size: [half * 1.4, 0.13, 0.13], colour: 'plank' });
  }
  return { parts, pivot: [0, 0, 0], rest: 0, throw: 0, rise: 1, hold: 0, back: 1 };
}

/** The models: ENGINE_MODELS[kind] the ready weapon, SITE_MODELS[kind][stage] its site. */
export const ENGINE_MODELS = [catapult(), trebuchet()];
export const SITE_MODELS = ENGINES.map((_, k) => Array.from({ length: SITE_STAGES }, (_, s) => siteModel(k, s)));

/** The stage (0..3) of a site with `got` of `cost` units delivered. */
export function siteStage(got, cost) {
  const share = cost > 0 ? got / cost : 0;
  return got <= 0 ? 0 : share < 0.4 ? 1 : share < 0.75 ? 2 : 3;
}

/**
 * The arm's extra tilt `age` ticks after a shot (0 before any): it swings over quickly, rests a
 * moment against its stop, and is wound back down.
 */
export function armSwing(model, age) {
  if (!(age >= 0)) return 0;
  const { rise, hold, back } = model;
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  if (age < rise) return model.throw * smooth(0, rise, age);
  if (age < rise + hold) return model.throw;
  return model.throw * (1 - smooth(rise + hold, rise + hold + back, age));
}

/**
 * The bounds of a model at rest, arm cocked: { min: [x, y, z], max: [x, y, z] } (for the tests and
 * for culling). Turns are worked out as the shader does.
 */
export function modelBounds(model) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of model.parts) {
    if (p.colour === 'plot') continue; // the plot reaches down into the slope
    const [sx, sy, sz] = p.size;
    for (const cx of [-0.5, 0.5]) for (const cy of [-0.5, 0.5]) for (const cz of [0, 1]) {
      let x = cx * sx, y = cy * sy, z = cz * sz;
      let pivot, a;
      if (p.arm === 1) { y += p.at[1]; z += p.at[2]; x += p.at[0]; pivot = model.pivot; a = model.rest; }
      else if (p.arm === 2) {
        // The attach point turns with the arm; the part hangs below it.
        const c = Math.cos(model.rest), s = Math.sin(model.rest);
        const ay = p.at[1] * c - p.at[2] * s, az = p.at[1] * s + p.at[2] * c;
        x += p.at[0] + model.pivot[0]; y += ay + model.pivot[1]; z += az + model.pivot[2] - sz - (p.hang || 0);
        pivot = null;
      } else {
        // Static: tilted about its own middle.
        const mz = sz / 2;
        z -= mz;
        a = p.pitch || 0;
        const c = Math.cos(a), s = Math.sin(a);
        const ny = y * c - z * s, nz = y * s + z * c;
        x += p.at[0]; y = ny + p.at[1]; z = nz + p.at[2] + mz;
        pivot = null;
      }
      if (pivot) {
        const c = Math.cos(a), s = Math.sin(a);
        const ny = y * c - z * s, nz = y * s + z * c;
        x += pivot[0]; y = ny + pivot[1]; z = nz + pivot[2];
      }
      const k0 = model.scale || 1;
      const v = [x * k0, y * k0, z * k0];
      for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
    }
  }
  return { min, max };
}
