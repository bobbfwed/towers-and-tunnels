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
  OBJ_SITE, OBJ_STORAGE, OBJ_SMELTER, BUILDINGS,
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
  plank: [176, 124, 74],
  plankDark: [138, 94, 56],
  roof: [168, 74, 52],
  roofDark: [134, 58, 42],
  rope: [236, 214, 150],
  plot: [150, 112, 74],
  stake: [112, 80, 52],
  mouth: [40, 30, 28],
  glow: [255, 168, 60],
  glowHot: [255, 232, 140],
  soot: [76, 74, 78],
  // Milestone 5: siege weapons (engine-models.js).
  iron: [104, 108, 120],
  wheel: [110, 76, 46],
};

// The colour of each resource (by index in RESOURCES: wood, stone, iron ore, food, sulfur, iron,
// shot, fire pots): the
// boxes a worker carries, piles on the ground, the icons of the resource bar.
export const RESOURCE_COLOURS = [[206, 150, 86], [172, 174, 180], [118, 86, 78], [222, 72, 66], [242, 208, 60], [196, 204, 216], [128, 130, 138], [96, 62, 50]];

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

// Buildings (milestone 3). They face +y like the keep's gate, and are turned toward their owner's
// castle gate, so their door faces home. Both are about one tile across, so they read from the
// default view next to workers 1.7 levels tall.

/** The storage hut: log walls, a hipped roof, a door, logs stacked against one side, a flag. */
function storageParts() {
  const parts = [
    [0, 0, -1.2, 1.02, 0.88, 1.22, 0, 0, 'stoneDark'],          // footing, down into a slope
    [0, 0, -0.1, 0.92, 0.78, 0.82, 0, 0, 'plank'],               // walls
    [0, 0, 0.18, 0.93, 0.79, 0.05, 0, 0, 'plankDark'],           // log courses
    [0, 0, 0.42, 0.93, 0.79, 0.05, 0, 0, 'plankDark'],
    [0, 0, 0.72, 1.12, 0.98, 0.1, 0, 0, 'roofDark'],             // eaves
    [0, 0, 0.82, 1.08, 0.94, 0.5, 0, 0.72, 'roof'],              // hipped roof
    [0, 0.395, -0.05, 0.28, 0.04, 0.55, 0, 0, 'door'],           // door, facing +y
    [0.38, -0.3, 1.0, 0.05, 0.05, 0.75, 0, 0, 'pole'],           // flag
    [0.53, -0.3, 1.5, 0.28, 0.03, 0.2, 0, 0, 'team'],
    [0, 0.4, 0.62, 0.5, 0.03, 0.08, 0, 0, 'team'],               // a band over the door
  ];
  // Logs stacked against the left wall, ends showing.
  for (const [dz, dy] of [[-0.05, -0.18], [-0.05, 0.02], [-0.05, 0.22], [0.13, -0.08], [0.13, 0.12], [0.31, 0.02]]) {
    parts.push([-0.56, dy, dz, 0.18, 0.18, 0.18, 0, 0, 'trunk']);
    parts.push([-0.56, dy + 0.095, dz + 0.02, 0.15, 0.01, 0.14, 0, 0, 'cut']);
  }
  return parts;
}

/** The smelter: a squat stone furnace, a chimney, a dark mouth (glowing while smelting). */
function smelterParts(lit) {
  return [
    [0, 0, -1.2, 1.0, 0.95, 1.1, 0, 0, 'stoneDark'],             // footing, down into a slope
    [0, 0, -0.15, 0.95, 0.9, 0.85, 0, 0.22, 'stoneMid'],          // the body, narrowing upward
    [0, 0, 0.68, 0.74, 0.7, 0.12, 0, 0, 'stoneDark'],             // rim
    [0.2, -0.16, 0.7, 0.28, 0.28, 0.95, 0, 0.12, 'stone'],        // chimney
    [0.2, -0.16, 1.63, 0.31, 0.31, 0.08, 0, 0, 'soot'],
    [0, 0.42, -0.05, 0.42, 0.08, 0.38, 0, 0, lit ? 'glow' : 'mouth'],   // the mouth, facing +y
    [0, 0.45, 0.02, 0.24, 0.04, 0.2, 0, 0, lit ? 'glowHot' : 'mouth'],
    [-0.32, 0.41, 0.45, 0.16, 0.04, 0.22, 0, 0, 'team'],          // a team plaque
    [0.32, 0.41, 0.45, 0.16, 0.04, 0.22, 0, 0, 'team'],
  ];
}

export const SITE_STAGES = 4;   // empty, a third, two thirds, nearly all delivered

/**
 * A building site of building kind `kind` at delivery stage `stage` (0..3): four stakes and a
 * rope round the tile, and the delivered material lying inside, more of it at each stage (planks
 * for a storage hut; planks and stone blocks for a smelter).
 */
function siteParts(kind, stage) {
  // A cleared plot of earth, so the site reads from afar; stakes and a rope round it.
  const parts = [[0, 0, -1.2, 1.0, 1.0, 1.26, 0, 0.02, 'plot']];   // reaches down into a slope
  for (const [x, y] of [[-0.46, -0.46], [0.46, -0.46], [0.46, 0.46], [-0.46, 0.46]]) {
    parts.push([x, y, -0.1, 0.1, 0.1, 0.78, 0, 0.25, 'stake']);
  }
  parts.push([0, -0.46, 0.5, 0.92, 0.05, 0.05, 0, 0, 'rope'], [0, 0.46, 0.5, 0.92, 0.05, 0.05, 0, 0, 'rope']);
  parts.push([-0.46, 0, 0.5, 0.05, 0.92, 0.05, 0, 0, 'rope'], [0.46, 0, 0.5, 0.05, 0.92, 0.05, 0, 0, 'rope']);
  const stone = BUILDINGS[kind] && BUILDINGS[kind].cost[1] > 0;
  // Planks in a crossed stack, growing by layers.
  const planks = [
    [-0.08, -0.16, 0.02, 0.72, 0.16, 0.12, 0.1], [-0.06, 0.06, 0.02, 0.72, 0.16, 0.12, -0.05],
    [-0.14, -0.04, 0.14, 0.16, 0.68, 0.12, 0.05], [0.1, -0.06, 0.14, 0.16, 0.68, 0.12, -0.1],
    [-0.06, -0.12, 0.26, 0.7, 0.16, 0.12, 0.15], [-0.04, 0.1, 0.26, 0.7, 0.16, 0.12, -0.08],
  ];
  const blocks = [[0.22, 0.22, 0.02], [0.22, -0.04, 0.02], [-0.04, 0.24, 0.02], [0.22, 0.09, 0.2], [0.06, 0.22, 0.2], [0.16, 0.16, 0.38]];
  const nPlanks = stone ? [0, 2, 3, 4][stage] : [0, 2, 4, 6][stage];
  const nBlocks = stone ? [0, 2, 4, 6][stage] : 0;
  for (let k = 0; k < nPlanks; k++) {
    const [x, y, z, sx, sy, sz, t] = planks[k];
    parts.push([stone ? x - 0.12 : x, stone ? y - 0.12 : y, z, stone ? sx * 0.7 : sx, stone ? sy * 0.7 : sy, sz, t, 0, k % 2 ? 'plankDark' : 'plank']);
  }
  for (let k = 0; k < nBlocks; k++) {
    const [x, y, z] = blocks[k];
    parts.push([x, y, z, 0.24, 0.22, 0.2, k * 0.4, 0.08, k % 2 ? 'stoneMid' : 'stone']);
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
  storage: storageParts(),
  smelter: smelterParts(false),
  smelterLit: smelterParts(true),
};
// One site model per building kind and stage: site0_0 .. site1_3.
for (let k = 0; k < BUILDINGS.length; k++) {
  for (let s = 0; s < SITE_STAGES; s++) MODELS[`site${k}_${s}`] = siteParts(k, s);
}

/** The model name of a building site: kind `kind` with `got` units delivered of `cost` in all. */
export function siteModel(kind, got, cost) {
  const share = cost > 0 ? got / cost : 0;
  const stage = got <= 0 ? 0 : share < 0.4 ? 1 : share < 0.75 ? 2 : 3;
  return `site${Math.min(kind, BUILDINGS.length - 1)}_${stage}`;
}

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
// second call), with the same per-worker records: its tool, the pick of a digger with no tool,
// and the box of a worker carrying a load (colour 'load': the resource's colour; it hangs on the
// body in front of the chest, where the carrying pose holds the hands, and shrinks to loadAnchor
// when nothing is carried). The tool boxes are on the right arm, so they swing with it. In the
// rest pose (arms hanging) the handle points forward from the hands with the head at its end, so
// a stroke brings the head down in front of the worker; a worker that is not digging holds its
// tool upright (the shader turns it about `hand`). Bands tell the shader which part is which
// (figure-mesh.js): it shows the axe head or the shovel blade by the tool held, coloured by its
// tier, and the bare pick head only when a worker with no tool digs. Same units as FIGURE.
const LOAD_GROW = 1.35;
// The loads by resource (index in RESOURCES): wood, stone, iron ore, food, sulfur, iron, shot,
// fire pots. Each part: { load, colour (fixed, its own), min/max or spike }.
const LOAD_SHAPES = [
  // Wood: three logs across the arms, lighter cut ends.
  { load: 0, rgb: [146, 96, 52], min: [-0.36, 0.27, 0.7], max: [0.36, 0.43, 0.84] },
  { load: 0, rgb: [128, 82, 44], min: [-0.34, 0.41, 0.72], max: [0.34, 0.58, 0.86] },
  { load: 0, rgb: [160, 108, 60], min: [-0.38, 0.33, 0.84], max: [0.38, 0.5, 0.99] },
  { load: 0, rgb: [226, 190, 130], min: [0.38, 0.35, 0.86], max: [0.4, 0.48, 0.97] },
  // Stone: a grey block, bevelled on top.
  { load: 1, rgb: [176, 178, 184], min: [-0.25, 0.26, 0.68], max: [0.25, 0.64, 1.06], top: [0.2, 0.15] },
  // Iron ore: a dark lump with rusty flecks.
  { load: 2, rgb: [88, 66, 60], min: [-0.23, 0.27, 0.69], max: [0.23, 0.62, 1.02], top: [0.15, 0.13] },
  { load: 2, rgb: [196, 104, 58], min: [0.06, 0.6, 0.8], max: [0.16, 0.65, 0.92] },
  { load: 2, rgb: [196, 104, 58], min: [-0.18, 0.5, 1.0], max: [-0.06, 0.58, 1.04] },
  // Food: a wicker basket heaped with red and green.
  { load: 3, rgb: [176, 128, 66], min: [-0.27, 0.26, 0.68], max: [0.27, 0.64, 0.9], top: [0.29, 0.21] },
  { load: 3, rgb: [222, 64, 56], min: [-0.2, 0.31, 0.9], max: [0.06, 0.55, 1.03] },
  { load: 3, rgb: [96, 170, 64], min: [0.02, 0.36, 0.9], max: [0.22, 0.6, 1.0] },
  // Sulfur: a yellow lump and a crystal standing out of it.
  { load: 4, rgb: [242, 208, 60], min: [-0.22, 0.28, 0.7], max: [0.22, 0.6, 0.96], top: [0.15, 0.12] },
  { load: 4, rgb: [255, 232, 110], spike: { from: [0.02, 0.44, 0.9], to: [0.08, 0.46, 1.24], width: 0.2 } },
  // Iron: two bars.
  { load: 5, rgb: [200, 208, 220], min: [-0.34, 0.3, 0.76], max: [0.34, 0.45, 0.85] },
  { load: 5, rgb: [176, 184, 198], min: [-0.32, 0.36, 0.85], max: [0.32, 0.51, 0.94] },
  // Shot: two dark balls (boxes cut to an octagon's look by their narrowed tops).
  { load: 6, rgb: [104, 106, 114], min: [-0.22, 0.28, 0.7], max: [0.04, 0.56, 0.96], top: [0.08, 0.08] },
  { load: 6, rgb: [90, 92, 100], min: [-0.02, 0.32, 0.7], max: [0.24, 0.6, 0.96], top: [0.08, 0.08] },
  // A fire pot: a clay pot with a flame at its mouth.
  { load: 7, rgb: [158, 84, 52], min: [-0.19, 0.28, 0.68], max: [0.19, 0.6, 1.0], top: [0.12, 0.1] },
  { load: 7, rgb: [255, 168, 40], spike: { from: [0, 0.44, 0.98], to: [0, 0.44, 1.26], width: 0.16 } },
].map(({ load, rgb, ...box }) => ({ part: 'body', colour: 'load', loadColour: rgb, load, ...grownLoad(box) }));

/**
 * A load part made LOAD_GROW times bigger about the point it is held at (the loads were too
 * small to read from the usual camera height, the owner found), its back kept clear of the chest.
 */
function grownLoad(box) {
  const o = [0, 0.43, 0.85], g = LOAD_GROW;
  const at = (p) => [o[0] + (p[0] - o[0]) * g, o[1] + 0.05 + (p[1] - o[1]) * g, o[2] + (p[2] - o[2]) * g];
  if (box.spike) return { spike: { from: at(box.spike.from), to: at(box.spike.to), width: box.spike.width * g } };
  return { min: at(box.min), max: at(box.max), ...(box.top ? { top: [box.top[0] * g, box.top[1] * g] } : {}) };
}

export const PICK = {
  scale: FIGURE.scale,
  colours: {
    wood: [150, 104, 62], iron: [132, 136, 146],
    shaft: [128, 88, 52], steel: [218, 226, 236], grip: [70, 46, 30], gold: [196, 160, 66],
  },
  boxes: [
    { part: 'armR', colour: 'wood', band: 'handle', min: [-0.235, -0.06, 0.63], max: [-0.165, 0.8, 0.7],
      faces: 'top bottom front left right' },                                       // handle
    { part: 'armR', colour: 'iron', band: 'pickHead', min: [-0.25, 0.72, 0.38], max: [-0.15, 0.82, 0.98], top: [0.025, 0.03] }, // pick head
    { part: 'armR', colour: 'iron', band: 'axeHead', min: [-0.23, 0.54, 0.36], max: [-0.17, 0.8, 0.66], top: [0.03, 0.06] },   // axe blade
    { part: 'armR', colour: 'iron', band: 'shovelHead', min: [-0.33, 0.78, 0.62], max: [-0.07, 1.12, 0.7], top: [0.1, 0.17] }, // shovel blade
    // The load (0.1.01, the owner: "make it more obvious when a worker is carrying something"):
    // a shape of its own per resource (load: the RESOURCES index; the shader shows only the one
    // carried), held in front of the chest where the carrying arms hold it, wider than the body so
    // it shows from above and from the side.
    ...LOAD_SHAPES,
    // Milestone 5: the hand weapon, in the left hand (the tool is in the right). In the rest pose
    // both point forward from the hand; the shader turns them about `handL`: a spear carried
    // upright and levelled at the foe in a fight, a sword carried point down and swung.
    { part: 'armL', colour: 'shaft', band: 'spear', min: [0.335, -0.62, 0.64], max: [0.395, 1.3, 0.7] },       // spear shaft
    { part: 'armL', colour: 'steel', band: 'spear', spike: { from: [0.365, 1.22, 0.67], to: [0.365, 1.66, 0.67], width: 0.17 } }, // its point
    { part: 'armL', colour: 'grip', band: 'sword', min: [0.335, -0.1, 0.635], max: [0.395, 0.13, 0.705] },     // sword grip
    { part: 'armL', colour: 'gold', band: 'sword', min: [0.3, 0.13, 0.565], max: [0.43, 0.19, 0.775] },        // crossguard
    { part: 'armL', colour: 'steel', band: 'sword', min: [0.342, 0.19, 0.615], max: [0.388, 0.98, 0.725] },  // blade
  ],
  loadAnchor: [0, 0.43, 0.85],
  hand: [-0.2, 0, 0.665],
  handL: [0.365, 0, 0.67],
  holdShift: [-0.27, 0.14, 0.05],   // where a held tool goes from there: out beside the arm, a little forward
  // Tool heads by tier (wooden, stone, iron): wood brown, stone grey, pale steel.
  tierColours: [[150, 104, 62], [146, 148, 154], [204, 212, 224]],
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
  // Buildings: variant is the owner ('team' parts take his colour). A site's model follows its
  // kind and how much has been delivered (siteModel); a smelter glows while it is worked
  // (objects.js decides, from the workers smelting at it).
  // They stand on the highest corner of their tile (stand: 'high'), a footing reaching down.
  [OBJ_SITE]: { model: 'site0_0', site: true, stand: 'high', scale: [1, 1], jitter: 0, turn: 'none', vary: 0 },
  [OBJ_STORAGE]: { model: 'storage', stand: 'high', scale: [1.2, 1.2], jitter: 0, turn: 'gate', vary: 0.05 },
  [OBJ_SMELTER]: { model: 'smelter', lit: 'smelterLit', stand: 'high', scale: [1.2, 1.2], jitter: 0, turn: 'gate', vary: 0.04 },
};

/** Which of the three pile sizes a pile of `amount` units shows (0, 1 or 2): one load or less, up to three, more. */
export function pileSize(amount) {
  return amount <= 5 ? 0 : amount <= 15 ? 1 : 2;
}
