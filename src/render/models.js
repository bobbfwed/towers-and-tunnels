// Models built from copies of the one solid in boxes.js (a box whose top may taper to a point).
// A model is a list of parts; adding a model is adding a row. Units: one tile across, one level
// up. A part's place is relative to the foot of the model at the centre of its tile, before the
// model is turned. The same table will hold workers, buildings and siege weapons.
//
// Part: [dx, dy, dz, sizeX, sizeY, sizeZ, turn, taper, colour]
//   turn in radians (added to the model's own turn), taper 0 = box, 1 = pyramid,
//   a negative sizeZ hangs the part downward from dz. colour: a key of COLOURS, or 'team'.

import {
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_STUMP, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, OBJ_KEEP,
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
};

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
};
