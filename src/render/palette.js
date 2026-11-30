// The look of the world in one table: ground colours per material, road, field, water, haze and
// light. The mesher and the renderer read only this, so a second look (another season, the dusk
// look, a colour-blind palette) is a second table, not changes all over the drawing code.
// Colours are 0 to 255 per channel, as they should look on a face that the sun lights fully.

import {
  TOPSOIL, DIRT, ROCK, STONE, IRON_ORE, SULFUR, BEDROCK, BODY,
} from '../sim/constants.js';

export const DAY_LOOK = {
  // Per material id: `top` for the sloped surface of a column whose top cell is this material,
  // `side` for every other face (walls, tunnel floors and ceilings). `alt`, if given, replaces
  // the colour on about `altShare` sixteenths of the faces (the rust in iron ore).
  materials: {
    [TOPSOIL]: { top: [124, 188, 82], side: [176, 122, 74] },
    [DIRT]: { top: [178, 128, 80], side: [190, 136, 84] },
    [ROCK]: { top: [146, 142, 138], side: [150, 145, 140] },
    [STONE]: { top: [168, 172, 176], side: [176, 180, 186] },
    [IRON_ORE]: { top: [92, 82, 80], side: [86, 76, 74], alt: [206, 108, 46], altShare: 6 },
    [SULFUR]: { top: [240, 206, 64], side: [236, 200, 58] },
    [BEDROCK]: { top: [70, 68, 76], side: [64, 62, 70] },
    [BODY]: { top: [128, 104, 112], side: [118, 96, 104] }, // a drowned worker: a dull mauve heap
  },
  // Grass is mixed toward a darker or a lighter green by a slow noise, so meadows have patches.
  grassDark: [92, 160, 70],
  grassLight: [158, 204, 94],
  // A wall less than one level tall on grass (where two slopes nearly meet) is a steep bank of
  // turf, not bare earth: earth there would make a saw-tooth of brown slivers.
  turf: [100, 152, 68],
  road: [222, 186, 128],          // tiles with FLAG_PATH
  field: [214, 178, 84],          // tilled ground under a crop
  shadeVariation: 0.045,          // each triangle a few % lighter or darker, so facets show
  // Faces low in a pit or hole are darkened: by `darkPerLevel` (0 to 1) for every level they lie
  // below the highest ground touching their corner, after a free `darkAllowance` in levels, at
  // most `darkMax`. A cheap stand-in for shadow, worked out when the mesh is built.
  darkPerLevel: 0.07,
  darkAllowance: 0.5,
  darkMax: 0.26,

  water: { shallow: [96, 186, 238], deep: [40, 118, 206], alpha: 0.82 },
  haze: [224, 233, 238],          // the far distance and the background
  sunDirection: [-0.42, 0.5, 0.76], // toward the sun: from the south-west, high (y grows south)
  sunColour: [1.0, 0.97, 0.9],
  skyLight: [0.72, 0.75, 0.8],     // light from above on faces turned away from the sun
  groundLight: [0.56, 0.54, 0.5], // light bounced from below, for faces turned down
};

/** The look in use. One for now; later chosen by time of day or a setting. */
export const LOOK = DAY_LOOK;
