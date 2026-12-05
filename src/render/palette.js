// The look of the world in one table: ground colours per material, road, field, water, haze and
// light. The mesher and the renderer read only this, so a second look (another season, the dusk
// look, a colour-blind palette) is a second table, not changes all over the drawing code.
// Colours are 0 to 255 per channel, as they should look on a face that the sun lights fully.

import {
  TOPSOIL, DIRT, ROCK, STONE, IRON_ORE, SULFUR, BEDROCK, BODY, RUBBLE, WALL_STONE, WALL_WOOD, DOOR, PACKED_ROCK,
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
    // What a broken piece leaves (one material whatever it was made of): broken grey stone with
    // splinters of timber here and there, darker and rougher than the plain stone of the map.
    // (Darker than the map's rock and speckled with pale broken blocks, so a heap reads as debris
    // in a crater of rock.)
    [RUBBLE]: { top: [108, 102, 98], side: [98, 92, 88], alt: [196, 192, 184], altShare: 6 },
    // Piece materials. The ground mesh never draws them (pieces are models, pieces.js); these are
    // the colours of their section on the cut face.
    // (Unlit on the cut face, so a shade darker than the lit models.)
    [WALL_STONE]: { top: [150, 150, 156], side: [136, 136, 144] },
    [WALL_WOOD]: { top: [130, 92, 56], side: [122, 86, 52] },
    [DOOR]: { top: [108, 74, 44], side: [100, 68, 40] },
    // Reinforced ground (milestone 5): fitted stones, set flat. Greyer and smoother than rubble, a
    // checker of lighter and darker stones tile by tile (`checker`: alt on every other tile).
    [PACKED_ROCK]: { top: [150, 151, 158], side: [132, 133, 140], alt: [178, 179, 186], altShare: 0, checker: true },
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

  // The cutaway (cutface.js and underground.js). The cut face shows materials in their side
  // colours, except these.
  cut: {
    topsoil: [150, 98, 58],       // topsoil in section: a darker earth under the grass rim
    unknown: [46, 49, 60],        // cells the player has not discovered
    water: [64, 142, 222],
    background: [34, 37, 47],     // the bottom of the empty space in front of the cut
    lantern: [1.0, 0.7, 0.4],     // the warm light inside tunnels behind the cut
  },
  // The overhead X-ray (xray.js and underground.js).
  xray: {
    ghost: [36, 39, 49],          // the dark the surface fades into
    ghostShare: 0.2,              // how much of the surface's own colour still shows
    background: [30, 33, 42],
    // The depth ramp of hollows, from just under the surface to deep: [depth, r, g, b].
    ramp: [[0, 236, 200, 140], [7, 214, 156, 150], [14, 150, 128, 206], [22, 86, 108, 214], [32, 52, 66, 170]],
    explored: [150, 146, 170, 0.16],      // r g b alpha: the slight tint of explored ground
    stone: [178, 182, 190],
    ore: [92, 64, 60], oreFleck: [236, 128, 48],
    sulfur: [222, 190, 64],
    water: [76, 156, 236],
    pieceOutline: [255, 236, 200, 0.55],   // r g b alpha: the faint outlines of castle pieces
    ruinOutline: [255, 255, 255, 0.5],     // the outline of a missing piece waiting to be rebuilt (any view)
    edge: [255, 244, 220],        // the outline around hollows
  },
  // The fog of war (milestone 6: cloud.js, gl.js, the minimap).
  fog: {
    cloudLight: [248, 250, 253],  // the bank of cloud over land never seen: tops in the sun
    cloudShade: [192, 201, 220],  // its flanks in their own shade
    ground: [222, 228, 238],      // ground never seen, where it shows at the cloud's foot
    // Ground (and what stands on it) seen before but not watched now: this share of its own
    // colour kept beside its brightness, times `dim`, plus a cool `tint`.
    keep: 0.3, dim: 0.82, tint: [10, 14, 26],
    // The minimap: land never seen, and how land seen before is dimmed (share of its colour kept).
    mapNever: [38, 42, 54], mapDim: 0.5,
  },
  haze: [224, 233, 238],          // the far distance and the background
  sunDirection: [-0.42, 0.5, 0.76], // toward the sun: from the south-west, high (y grows south)
  sunColour: [1.0, 0.97, 0.9],
  skyLight: [0.72, 0.75, 0.8],     // light from above on faces turned away from the sun
  groundLight: [0.56, 0.54, 0.5], // light bounced from below, for faces turned down
};

/** The look in use. One for now; later chosen by time of day or a setting. */
export const LOOK = DAY_LOOK;
