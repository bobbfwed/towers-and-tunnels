// Models built from copies of the one solid in boxes.js (a box whose top may taper to a point).
// A model is a list of parts; adding a model is adding a row. Units: one tile across, one level
// up. A part's place is relative to the foot of the model at the centre of its tile, before the
// model is turned. The same table will hold workers, buildings and siege weapons.
//
// Part: [dx, dy, dz, sizeX, sizeY, sizeZ, turn, taper, colour]
//   turn in radians (added to the model's own turn), taper 0 = box, 1 = pyramid,
//   a negative sizeZ hangs the part downward from dz. colour: a key of COLOURS, or 'team'.

import {
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_STUMP, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, OBJ_KEEP, OBJ_PILE,
} from '../sim/constants.js';

const Q = Math.PI / 4;

export const COLOURS = {
  trunk: [120, 82, 52],
  pine: [52, 128, 74],
  pineLight: [66, 146, 82],
  leaf: [104, 178, 70],
  leafLight: [128, 194, 80],
  bush: [70, 140, 62],
  berry: [206, 52, 60],
  wheat: [232, 196, 82],
  rock: [150, 150, 154],
  rockLight: [176, 176, 178],
  stone: [184, 186, 192],
  stoneMid: [158, 160, 168],
  stoneDark: [128, 130, 140],
  door: [96, 66, 42],
  slit: [52, 54, 62],
  pole: [90, 80, 70],
  cut: [214, 178, 122],
};

// The colour of each resource (by index in RESOURCES: wood, stone, iron ore, food, sulfur): the
// boxes a worker carries, piles on the ground, the icons of the resource bar.
export const RESOURCE_COLOURS = [[206, 150, 86], [172, 174, 180], [118, 86, 78], [222, 72, 66], [242, 208, 60]];

// Team colours by owner (the keep's variant): 0 blue, 1 red, then more for 8 players.
export const TEAM_COLOURS = [
  [52, 112, 220], [214, 64, 56], [236, 182, 40], [70, 170, 80],
  [150, 84, 200], [236, 120, 40], [60, 180, 190], [220, 90, 160],
];

function keepParts() {
  const parts = [
    [0, 0, -0.6, 10.6, 10.6, 1.5, 0, 0.05, 'stoneDark'],         // plinth
    [0, 0, 0, 9, 9, 7, 0, 0, 'stoneMid'],                        // main block
    [0, 0, 7, 4.6, 4.6, 3.6, 0, 0, 'stone'],                     // inner tower
    [0, 0, 10.6, 5.0, 5.0, 0.35, 0, 0, 'stoneDark'],
    [1.5, -1.5, 10.95, 0.14, 0.14, 3.2, 0, 0, 'pole'],           // flag
    [2.05, -1.5, 13.3, 1.0, 0.08, 0.75, 0, 0, 'team'],
    [0, 4.52, 0, 2.2, 0.14, 2.6, 0, 0, 'door'],                  // gate, facing +y
    [0, 4.52, 2.6, 2.2, 0.14, 0.9, 0, 1, 'door'],
    [-2.7, 4.56, 3.6, 1.0, 0.08, 2.6, 0, 0, 'team'],             // banners beside it
    [2.7, 4.56, 3.6, 1.0, 0.08, 2.6, 0, 0, 'team'],
    [-2.7, 4.56, 3.25, 1.0, 0.08, -0.5, 0, 1, 'team'],
    [2.7, 4.56, 3.25, 1.0, 0.08, -0.5, 0, 1, 'team'],
  ];
  // Battlements along the main block's edges, and arrow slits on each face.
  for (let side = 0; side < 4; side++) {
    const turn = side * 2 * Q, c = Math.cos(turn), s = Math.sin(turn);
    const at = (u, v) => [c * u - s * v, s * u + c * v];
    for (let k = -2; k <= 2; k++) {
      const [x, y] = at(k * 1.75, 4.05);
      parts.push([x, y, 7, 0.9, 0.9, 0.9, turn, 0, 'stoneMid']);
    }
    for (const u of side === 0 ? [] : [-1.8, 1.8]) {
      const [x, y] = at(u, 4.53);
      parts.push([x, y, 3.4, 0.4, 0.4, 1.2, turn, 0, 'slit']);
    }
    // Inner tower battlements.
    for (const u of [-1.8, 0, 1.8]) {
      const [x, y] = at(u, 2.1);
      parts.push([x, y, 10.95, 0.75, 0.75, 0.8, turn, 0, 'stone']);
    }
  }
  // Four corner turrets with a rim and battlements.
  for (const [tx, ty] of [[-4.5, -4.5], [4.5, -4.5], [4.5, 4.5], [-4.5, 4.5]]) {
    parts.push([tx, ty, 0, 3.2, 3.2, 9.4, 0, 0, 'stone']);
    parts.push([tx, ty, 9.4, 3.7, 3.7, 0.4, 0, 0, 'stoneDark']);
    for (const [mx, my] of [[-1.4, -1.4], [1.4, -1.4], [1.4, 1.4], [-1.4, 1.4], [0, -1.4], [1.4, 0], [0, 1.4], [-1.4, 0]]) {
      parts.push([tx + mx, ty + my, 9.8, 0.75, 0.75, 0.85, 0, 0, 'stone']);
    }
    parts.push([tx + Math.sign(tx) * 1.62, ty, 5.5, 0.1, 0.35, 1.1, 0, 0, 'slit']);
  }
  return parts;
}

export const MODELS = {
  pine: [
    [0, 0, -0.1, 0.28, 0.28, 0.8, 0, 0.2, 'trunk'],
    [0, 0, 0.45, 1.55, 1.55, 1.4, 0, 1, 'pine'],
    [0, 0, 1.15, 1.2, 1.2, 1.2, Q, 1, 'pineLight'],
    [0, 0, 1.85, 0.8, 0.8, 1.0, 0, 1, 'pine'],
  ],
  leafTree: [
    [0, 0, -0.1, 0.3, 0.3, 1.3, 0, 0.25, 'trunk'],
    [0, 0, 1.3, 1.6, 1.6, -0.6, 0, 0.5, 'leaf'],
    [0, 0, 1.3, 1.6, 1.6, 0.85, 0, 0.45, 'leafLight'],
    [0.15, 0.08, 1.95, 0.85, 0.85, 0.5, Q, 0.5, 'leaf'],
  ],
  stump: [
    [0, 0, -0.1, 0.45, 0.45, 0.45, 0, 0.12, 'trunk'],
    [0, 0, 0.35, 0.36, 0.36, 0.035, 0, 0, 'cut'],                // the light cut face
  ],
  // Piles of a dropped resource (colour 'res': the resource's colour), in three sizes: a couple
  // of flat bundles crossed, then a low heap, then a heap with a second layer. Flat and crossed,
  // so a pile does not read as a stump.
  pile1: [
    [-0.02, -0.08, -0.02, 0.5, 0.2, 0.14, 0.2, 0.05, 'res'],
    [0.02, 0.1, -0.02, 0.46, 0.2, 0.14, -0.15, 0.05, 'res'],
  ],
  pile2: [
    [-0.04, -0.14, -0.02, 0.52, 0.2, 0.15, 0.2, 0.05, 'res'],
    [0.0, 0.06, -0.02, 0.5, 0.2, 0.15, -0.1, 0.05, 'res'],
    [0.04, 0.24, -0.02, 0.44, 0.18, 0.14, 0.15, 0.05, 'res'],
    [0.0, 0.04, 0.12, 0.2, 0.46, 0.14, 0.1, 0.05, 'res'],
  ],
  pile3: [
    [-0.06, -0.24, -0.02, 0.56, 0.2, 0.16, 0.2, 0.05, 'res'],
    [-0.02, -0.04, -0.02, 0.58, 0.2, 0.16, -0.1, 0.05, 'res'],
    [0.02, 0.16, -0.02, 0.56, 0.2, 0.16, 0.12, 0.05, 'res'],
    [0.04, 0.34, -0.02, 0.48, 0.18, 0.15, -0.2, 0.05, 'res'],
    [-0.12, 0.04, 0.13, 0.2, 0.52, 0.15, 0.1, 0.05, 'res'],
    [0.12, 0.06, 0.13, 0.2, 0.5, 0.15, -0.1, 0.05, 'res'],
    [0.0, 0.04, 0.27, 0.44, 0.2, 0.14, 0.3, 0.08, 'res'],
  ],
  boulder: [
    [0, 0, -0.2, 1.2, 1.0, 0.85, 0, 0.38, 'rock'],
    [0.3, 0.25, -0.15, 0.7, 0.62, 0.6, 1.1, 0.42, 'rockLight'],
  ],
  crop: [
    [-0.25, -0.22, -0.05, 0.24, 0.24, 0.5, 0, 0.55, 'wheat'],
    [0.05, -0.25, -0.05, 0.24, 0.24, 0.45, 0.4, 0.55, 'wheat'],
    [0.3, -0.18, -0.05, 0.24, 0.24, 0.52, 0.8, 0.55, 'wheat'],
    [-0.28, 0.2, -0.05, 0.24, 0.24, 0.47, 0.2, 0.55, 'wheat'],
    [0.02, 0.24, -0.05, 0.24, 0.24, 0.53, 0.6, 0.55, 'wheat'],
    [0.28, 0.22, -0.05, 0.24, 0.24, 0.46, 1.0, 0.55, 'wheat'],
  ],
  bush: [
    [0, 0, -0.1, 1.0, 1.0, 0.75, 0.4, 0.4, 'bush'],
    [0.28, 0.1, 0.48, 0.15, 0.15, 0.15, 0, 0, 'berry'],
    [-0.22, 0.27, 0.38, 0.15, 0.15, 0.15, 0, 0, 'berry'],
    [0.05, -0.3, 0.42, 0.15, 0.15, 0.15, 0, 0, 'berry'],
  ],
  keep: keepParts(),
};

// The worker: the small hooded peasant of the approved character sheet, about ten flat-shaded
// boxes. It is drawn by figures.js, not by boxes.js: every worker is a copy of one mesh built
// from this table, and its limbs are swung on the graphics card, so a box here has eight
// corners of its own (a tunic flared at the bottom, a hood point slanting back) rather than a
// place, a size and a turn.
//
// Units before `scale`: x to the figure's left, y forward (the way it faces), z up from the
// soles. `scale` brings the tip of the hood to about 1.7 levels, so it fits two cells of
// headroom with room to spare.
//   part:   which joint moves the box: body, head, legL, legR, armL, armR
//   colour: a key of `colours`, or 'team' (tunic) or 'hood' (the team colour, lighter)
//   band:   painted bands done by the fragment shader: 'boot' (the lowest part of a leg is a
//           boot), 'hand' (the lowest part of an arm is a hand), 'face' (eyes painted on)
//   min/max: the box; `top` [half x, half y] narrows its top face (a flared tunic)
//   spike:  instead of a box, a four-sided point from `from` to `to`, `width` across its base
//   faces:  which faces to keep; default all six. Faces nobody can see (inside the body, or
//           underneath on a figure always seen from above) are left out to save triangles.
export const FIGURE = {
  scale: 0.895,
  colours: {
    skin: [242, 196, 154],
    linen: [226, 206, 164],
    legs: [110, 76, 52],
    boot: [64, 44, 32],
    belt: [78, 50, 30],
    eye: [44, 30, 30],
  },
  // Joints, before scale: the legs turn at the hips, the arms at the shoulders, the head at the
  // neck, the upper body leans about the middle of the hips.
  joints: {
    hip: [0, 0, 0.6], legL: [0.145, 0, 0.6], legR: [-0.145, 0, 0.6],
    armL: [0.34, 0, 1.14], armR: [-0.34, 0, 1.14], neck: [0, 0, 1.2],
  },
  bands: { boot: 0.13, hand: 0.72, eyeX: 0.09, eyeHalf: 0.038, eyeLow: 1.42, eyeHigh: 1.51 },
  boxes: [
    { part: 'legL', colour: 'legs', band: 'boot', min: [0.03, -0.12, 0], max: [0.26, 0.12, 0.62] },
    { part: 'legR', colour: 'legs', band: 'boot', min: [-0.26, -0.12, 0], max: [-0.03, 0.12, 0.62] },
    { part: 'body', colour: 'team', min: [-0.33, -0.23, 0.52], max: [0.33, 0.23, 1.2], top: [0.27, 0.2],
      faces: 'top front back left right' },                                       // tunic, flared
    { part: 'body', colour: 'belt', min: [-0.325, -0.226, 0.72], max: [0.325, 0.226, 0.8],
      faces: 'top front back left right' },
    { part: 'body', colour: 'hood', min: [-0.33, -0.23, 1.11], max: [0.33, 0.23, 1.24],
      faces: 'top front back left right' },                                       // hood collar
    { part: 'armL', colour: 'linen', band: 'hand', min: [0.26, -0.085, 0.62], max: [0.42, 0.085, 1.18] },
    { part: 'armR', colour: 'linen', band: 'hand', min: [-0.42, -0.085, 0.62], max: [-0.26, 0.085, 1.18] },
    { part: 'head', colour: 'hood', min: [-0.25, -0.24, 1.2], max: [0.25, 0.24, 1.72],
      faces: 'top front back left right' },                                       // head in the hood
    { part: 'head', colour: 'hood', spike: { from: [0, -0.1, 1.6], to: [0, -0.66, 1.9], width: 0.42 } },
    { part: 'head', colour: 'skin', min: [-0.05, 0.24, 1.34], max: [0.05, 0.31, 1.44],
      faces: 'top bottom front left right' },                                      // nose
    { part: 'head', colour: 'skin', band: 'face', min: [-0.19, 0.241, 1.2], max: [0.19, 0.243, 1.6],
      faces: 'front' },                                                           // face
  ],
};

// What a worker holds, drawn as a second copy over the figures (PLAN 5.4: tools and loads are a
// second call), with the same per-worker records: the pick of a digger, and the box of a worker
// carrying a load (colour 'load': the resource's colour; it hangs on the body in front of the
// chest, where the carrying pose holds the hands, and shrinks to loadAnchor when nothing is
// carried). Its boxes are on the right arm, so they swing
// with it; the shader shrinks it to nothing when the worker is not digging. In the rest pose
// (arms hanging) the handle points forward from the hands and the head stands upright at its
// end, so a stroke brings the head down in front of the worker. Same units as FIGURE.
export const PICK = {
  scale: FIGURE.scale,
  colours: { wood: [150, 104, 62], iron: [132, 136, 146] },
  boxes: [
    { part: 'armR', colour: 'wood', min: [-0.235, -0.06, 0.63], max: [-0.165, 0.8, 0.7],
      faces: 'top bottom front left right' },                                       // handle
    { part: 'armR', colour: 'iron', min: [-0.25, 0.72, 0.38], max: [-0.15, 0.82, 0.98], top: [0.025, 0.03] }, // head
    { part: 'body', colour: 'load', min: [-0.21, 0.27, 0.7], max: [0.21, 0.6, 1.0] },          // the load
  ],
  loadAnchor: [0, 0.43, 0.85],
};

// Team colours for figures, from the team colour of the banners: as on the character sheet, the
// tunic a deeper shade and the hood a lighter one, so the two read apart. The far-away pin uses
// the plain team colour.
export function figureTeamColours(team) {
  const c = TEAM_COLOURS[team % TEAM_COLOURS.length];
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return {
    tunic: c.map((v) => clamp(v * 0.9 - 10)),
    hood: c.map((v) => clamp(v * 1.1 + 22)),
    pin: c,
  };
}

// How each object type is shown. scale: size range; jitter: how far from the tile centre it may
// stand; turn: 'free' (any angle), 'gate' (faces its castle's gate), or 'none'; vary: how much
// its colours may vary from copy to copy (0 to 1).
export const OBJECT_LOOKS = {
  [OBJ_PINE]: { model: 'pine', scale: [0.8, 1.2], jitter: 0.18, turn: 'free', vary: 0.12 },
  [OBJ_LEAF_TREE]: { model: 'leafTree', scale: [0.85, 1.15], jitter: 0.15, turn: 'free', vary: 0.12 },
  [OBJ_STUMP]: { model: 'stump', scale: [0.9, 1.1], jitter: 0.15, turn: 'free', vary: 0.08 },
  [OBJ_BOULDER]: { model: 'boulder', scale: [0.8, 1.25], jitter: 0.1, turn: 'free', vary: 0.08 },
  [OBJ_CROP]: { model: 'crop', scale: [0.95, 1.05], jitter: 0, turn: 'none', vary: 0.06 },
  [OBJ_BUSH]: { model: 'bush', scale: [0.85, 1.1], jitter: 0.12, turn: 'free', vary: 0.1 },
  [OBJ_KEEP]: { model: 'keep', scale: [1, 1], jitter: 0, turn: 'gate', vary: 0 },
  // A pile: the model by its amount (bySize, see pileSize), coloured by its resource (the
  // variant). A pile is not turned to its gate: 'res' parts take RESOURCE_COLOURS[variant].
  [OBJ_PILE]: { model: 'pile1', bySize: ['pile1', 'pile2', 'pile3'], scale: [1.1, 1.25], jitter: 0.12, turn: 'free', vary: 0.1 },
};

/** Which of the three pile sizes a pile of `amount` units shows (0, 1 or 2): one load or less, up to three, more. */
export function pileSize(amount) {
  return amount <= 5 ? 0 : amount <= 15 ? 1 : 2;
}
