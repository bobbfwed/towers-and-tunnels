// Every tuning number and data table of the simulation lives here, so the rules can be read
// and tuned in one place. Things that will grow in number (materials, object types, pocket
// kinds) are tables: adding one is adding a row, not hunting for scattered ifs.
// Only whole numbers: every browser must reach exactly the same state.

// ---------------------------------------------------------------------------------------------
// The world grid
// ---------------------------------------------------------------------------------------------

export const LEVELS = 48;      // cells in every column, z = 0 (bedrock floor) to LEVELS - 1
export const CHUNK = 16;       // tiles along one side of a chunk; map sizes are multiples of it
export const CHUNK_SHIFT = 4;  // log2(CHUNK): tile >> CHUNK_SHIFT gives the chunk, without division

// ---------------------------------------------------------------------------------------------
// Materials. The id is the byte stored in world.cells. 0 must be AIR.
// ---------------------------------------------------------------------------------------------

export const AIR = 0, TOPSOIL = 1, DIRT = 2, ROCK = 3, STONE = 4, IRON_ORE = 5, SULFUR = 6,
  WATER = 7, BEDROCK = 8, BODY = 9;

// Hardness is what a blast must overcome. A blast of radius r reaches a cell of hardness h out
// to r * BLAST_SOFT_HARDNESS / h, so soft ground (2) goes out to the full radius, rock (3) to
// two thirds, stone and ores (4) to half. HARDNESS_NEVER means no blast ever removes it.
// Air and water have hardness 0: a blast clears them out to the full radius.
export const HARDNESS_NEVER = 255;
export const BLAST_SOFT_HARDNESS = 2;

// digTicks: how long a worker digging by hand takes to remove one cell of it (tools that speed
// this up come later). DIG_NEVER means it cannot be dug. Air and water are never dug (a digger
// only removes solid cells), so their 0 is never used.
export const DIG_NEVER = 65535;

// solid: holds a worker up and counts for world.top. liquid: water, which a worker can drown in.
export const MATERIALS = [
  { name: 'air', solid: false, liquid: false, hardness: 0, digTicks: 0 },
  { name: 'topsoil', solid: true, liquid: false, hardness: 2, digTicks: 8 },
  { name: 'dirt', solid: true, liquid: false, hardness: 2, digTicks: 10 },
  { name: 'rock', solid: true, liquid: false, hardness: 3, digTicks: 30 },
  { name: 'stone', solid: true, liquid: false, hardness: 4, digTicks: 40 },
  { name: 'iron ore', solid: true, liquid: false, hardness: 4, digTicks: 40 },
  { name: 'sulfur', solid: true, liquid: false, hardness: 4, digTicks: 40 },
  { name: 'water', solid: false, liquid: true, hardness: 0, digTicks: 0 },
  { name: 'bedrock', solid: true, liquid: false, hardness: HARDNESS_NEVER, digTicks: DIG_NEVER },
  // What a drowned worker leaves behind: solid, so a moat slowly fills and becomes a bridge,
  // and as soft as dirt, so a blast clears it as easily as the ground around it.
  { name: 'body', solid: true, liquid: false, hardness: 2, digTicks: 10 },
];

// ---------------------------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------------------------

export const FLAG_PATH = 1; // bit in world.flags: this tile is road

// ---------------------------------------------------------------------------------------------
// Objects: things standing on a tile that are not made of cells. One object per tile at most.
// `resource` is what a worker gets from it, `amount` what a fresh one holds (world.objects
// stores the amount left, at most 65535).
// ---------------------------------------------------------------------------------------------

export const OBJ_PINE = 1, OBJ_LEAF_TREE = 2, OBJ_STUMP = 3, OBJ_BOULDER = 4, OBJ_CROP = 5,
  OBJ_BUSH = 6, OBJ_KEEP = 7;

export const OBJECT_TYPES = [
  { name: 'none', resource: null, amount: 0 },        // type 0 marks an empty (removed) slot
  { name: 'pine', resource: 'wood', amount: 30 },
  { name: 'leaf tree', resource: 'wood', amount: 40 },
  { name: 'stump', resource: null, amount: 0 },
  { name: 'boulder', resource: 'stone', amount: 40 },
  { name: 'crop', resource: 'food', amount: 15 },
  { name: 'bush', resource: 'food', amount: 8 },
  { name: 'keep', resource: null, amount: 0 },         // variant = owner
];

// ---------------------------------------------------------------------------------------------
// Map generator. Sizes are in tiles, heights in levels. "Per side" counts are for one castle's
// half of a 160 by 160 map; bigger maps scale them by area so density stays the same.
// ---------------------------------------------------------------------------------------------

export const MAP_MIN_SIZE = 96;          // smaller maps leave no room for two castle rises
export const MAP_REFERENCE_AREA = 25600; // 160 * 160: the area the per-side counts are tuned for
export const EDGE_MARGIN = 2;            // outermost tiles that stay plain ground

// Surface: gentle hills from two octaves of value noise.
export const SURFACE_BASE = 30;          // average surface level (level of the top solid cell)
export const SURFACE_MIN = 26;           // the hills are clamped into this range
export const SURFACE_MAX = 34;
export const HILL_AMPLITUDE = 4;         // (noise - its map average) * this >> 8 = levels offset
export const HILL_SCALE_LARGE = 36;      // tiles between noise grid points, broad hills
export const HILL_SCALE_SMALL = 13;      // tiles between noise grid points, small bumps
export const HILL_SMALL_WEIGHT = 3;      // small bumps count 3/8 against the broad hills' 5/8

// Ground layers under the surface.
export const TOPSOIL_DEPTH = 1;          // one cell of topsoil at the surface
export const DIRT_MIN = 4;               // then this many levels of dirt (varies by noise)
export const DIRT_MAX = 6;
export const DIRT_SCALE = 20;            // tiles between noise points for the dirt thickness

// Castle sites: a flat round rise, a quarter of the width in from the west and east edges.
export const CASTLE_RADIUS = 11;         // plateau radius; the gate sits on its edge
export const CASTLE_RISE = 2;            // plateau stands this much above the land it replaces
export const CASTLE_SLOPE_NUM = 2;       // the land around falls (or climbs) 2 levels per 3 tiles
export const CASTLE_SLOPE_DEN = 3;       //   away from the plateau: walkable even on diagonals
export const CASTLE_SLOPE_REACH = 16;    // tiles beyond the plateau the slope rule shapes
export const CASTLE_KEEP_CLEAR = 13;     // no trees, crops or boulders this close to a keep

// Roads: 2 tiles wide, from gate to gate through the ravine neck, and gate to forest.
export const ROAD_HALF_WIDTH_X10 = 11;   // a tile is road if its centre is within 1.1 tiles
export const ROAD_APPROACH = 10;         // the road runs straight for this many tiles to the neck
export const ROAD_WIGGLE = 5;            // most a bend may push the road sideways, in tiles

// Ravine: north to south between the castles, crossed by one neck of land.
export const RAVINE_WIDTH_MIN = 5;
export const RAVINE_WIDTH_MAX = 8;
export const RAVINE_DEPTH = 6;           // floor lies this far below the lowest ground it cuts
export const RAVINE_WANDER = 12;         // most the centre line strays, in half tiles
export const RAVINE_WANDER_SCALE = 22;   // tiles between noise points along the ravine
export const RAVINE_END_MARGIN = 5;      // the ravine stops this far from the north/south edges
export const RAVINE_NECK_HALF = 3;       // rows of land on each side of the centre line (6 total)
export const RAVINE_POOL_DEPTH = 2;      // water depth where the floor holds a pool
export const RAVINE_POOL_KEEP_CLEAR = 6; // no pools this many rows from the neck

// Short cliffs for character: small raised tables with a cliff on one side, a ramp behind.
export const MESAS_PER_SIDE = 2;
export const MESA_RADIUS_MIN = 3;
export const MESA_RADIUS_MAX = 5;
export const MESA_RAISE_MIN = 2;
export const MESA_RAISE_MAX = 3;

// Ponds: a bowl of water about a dozen tiles across.
export const PONDS_PER_SIDE_MIN = 1;
export const PONDS_PER_SIDE_MAX = 2;
export const POND_RADIUS_MIN = 5;
export const POND_RADIUS_MAX = 6;

// Forest, field, bushes and boulders near each gate.
export const FOREST_TREES_MIN = 60;
export const FOREST_TREES_MAX = 100;
export const FOREST_RADIUS = 8;          // the wood fills the best spots within this radius
export const FOREST_DISTANCE_MIN = 17;   // forest centre this far north or south of the gate
export const FOREST_DISTANCE_MAX = 19;
export const FOREST_PINE_SCALE = 6;      // tiles between noise points deciding pine or leaf tree
export const FIELD_WIDTH = 9;
export const FIELD_HEIGHT = 5;
export const FIELD_OFFSET_X = 3;         // field starts this far east of the gate (west for east)
export const FIELD_OFFSET_Y = 5;         // and this far north or south of it
export const BUSHES_MIN = 4;
export const BUSHES_MAX = 6;
export const BOULDERS_MIN = 8;
export const BOULDERS_MAX = 12;
export const BOULDER_RING_MIN = 6;       // boulders lie between these distances from the gate
export const BOULDER_RING_MAX = 26;
export const GROVE_TREES_MIN = 15;       // extra small woods on maps bigger than 160 by 160
export const GROVE_TREES_MAX = 35;
export const GROVE_RADIUS = 6;

// Underground pockets, as rounded blobs. perSide: how many on one castle's side. depthMin/
// depthMax: where the centre lies, in levels under the local surface (fromSurface) or as an
// absolute level (not fromSurface). radius: across, in tiles; height: up and down, in levels
// (both measured from the centre). nearCastlePct: share placed within POCKET_CASTLE_RANGE of the
// castle, so the ground under and between the castles is rich.
export const POCKET_CASTLE_RANGE = 34;
export const POCKET_KINDS = [
  { material: STONE, perSide: 60, fromSurface: true, depthMin: 3, depthMax: 8,
    radiusMin: 2, radiusMax: 4, heightMin: 2, heightMax: 2, nearCastlePct: 40 },
  { material: STONE, perSide: 4, fromSurface: true, depthMin: 0, depthMax: 1,  // outcrops
    radiusMin: 2, radiusMax: 3, heightMin: 2, heightMax: 2, nearCastlePct: 30 },
  { material: IRON_ORE, perSide: 50, fromSurface: true, depthMin: 9, depthMax: 17,
    radiusMin: 2, radiusMax: 3, heightMin: 2, heightMax: 3, nearCastlePct: 40 },
  { material: SULFUR, perSide: 20, fromSurface: false, depthMin: 3, depthMax: 9,
    radiusMin: 2, radiusMax: 3, heightMin: 2, heightMax: 2, nearCastlePct: 40 },
];
export const RAVINE_WALL_POCKETS = 6;    // per side, centred in the ravine walls so they show
export const POCKET_RAGGEDNESS = 3;      // blob edges vary by up to 3/16 of the radius squared

// Caverns: air pockets fully underground; the first on each side has water on its floor.
export const CAVERNS_PER_SIDE = 2;
export const CAVERN_RADIUS_MIN = 4;
export const CAVERN_RADIUS_MAX = 6;
export const CAVERN_HEIGHT_MIN = 2;      // vertical radius
export const CAVERN_HEIGHT_MAX = 3;
export const CAVERN_ROOF = 4;            // at least this many solid cells above a cavern

// ---------------------------------------------------------------------------------------------
// Blasts
// ---------------------------------------------------------------------------------------------

export const BLAST_RAGGEDNESS = 3;       // the reach varies by up to 3/16 per cell, by a hash
export const BLAST_SALT = 0x0b1a57;      // mixed into the raggedness hash

// ---------------------------------------------------------------------------------------------
// Time and workers
// ---------------------------------------------------------------------------------------------

// The simulation advances in fixed ticks. Every duration below is counted in ticks.
export const TICKS_PER_SECOND = 20;

// Walking pace: a step to a side neighbour takes 10 ticks (2 tiles a second). A diagonal step
// is about 1.4 times as long, so a worker covers the same ground per second in every direction.
export const WALK_TICKS = 10;
export const WALK_TICKS_DIAGONAL = 14;

// Falling: one level per tick, counted. Landing after more than SAFE_FALL levels kills; a fall
// of exactly SAFE_FALL is survived.
export const SAFE_FALL = 4;
export const FALL_TICKS_PER_LEVEL = 1;

// Water: a worker whose feet cell and head cell are both water (water DROWN_DEPTH deep or more
// where it stands) drowns. It flails for DROWN_TICKS, then is gone and leaves a BODY cell.
// Water one cell deep only reaches its knees: it wades through.
export const DROWN_DEPTH = 2;
export const DROWN_TICKS = 40;

// A worker whose feet or head cell turns solid is pushed up to the first free place at most this
// many levels higher; if there is none, it is crushed.
export const PUSH_UP_LEVELS = 3;

// The 8 walking directions. Index 0 is north (y - 1), then clockwise: NE, E, SE, S, SW, W, NW.
// Even indices are side steps, odd ones diagonals.
export const DIR_N = 0, DIR_NE = 1, DIR_E = 2, DIR_SE = 3, DIR_S = 4, DIR_SW = 5, DIR_W = 6,
  DIR_NW = 7;
export const DIR_DX = [0, 1, 1, 1, 0, -1, -1, -1];
export const DIR_DY = [-1, -1, 0, 1, 1, 1, 0, -1];
export const DIR_OPPOSITE = [4, 5, 6, 7, 0, 1, 2, 3];

// Worker states, stored per worker. A dead worker's slot simply becomes free (W_NONE).
export const W_NONE = 0;   // free slot
export const W_WALK = 1;   // standing on solid ground, or in the middle of a step
export const W_FALL = 2;   // dropping one level at a time
export const W_DROWN = 3;  // flailing in deep water; gone after DROWN_TICKS
export const W_DIG = 4;    // standing on its tile, cutting away the place it will step to next

// Digging modes, stored per worker (workers.dig). A digger cuts its way one tile at a time in
// its walking direction, making the place it wants to stand in next: feet one level lower
// (a ramp down, 45 degrees), the same level (a gallery), or one level higher (a ramp up).
export const DIG_NONE = 0, DIG_DOWN = 1, DIG_LEVEL = 2, DIG_UP = 3;

// ---------------------------------------------------------------------------------------------
// What each player knows underground
// ---------------------------------------------------------------------------------------------

// A worker arriving in a cell makes its owner know every cell up to this many cells away in all
// three directions (a block of 5 by 5 by 5 with 2): the walls of its tunnels a couple of cells
// deep, and the ground just under where it walks.
export const KNOW_RADIUS = 2;
