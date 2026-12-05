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
// Milestone 4. The cells of a standing piece (a keep, a wall, a door: see PIECES) are filled with
// one of the three piece materials, so everything that already looks at cells (walking, headroom,
// knowledge, blasts) sees the piece. They cannot be dug or gathered, and a blast does not remove
// them (it damages the piece instead). The drawing code draws pieces as models and must not draw
// these cells as ground (pieces.js: isPieceMaterial). A broken piece leaves RUBBLE: ordinary soft
// ground that is drawn like any other ground material.
export const WALL_WOOD = 10, WALL_STONE = 11, DOOR = 12, RUBBLE = 13;
// Milestone 5b. Ground packed with stone around a keep (Reinforce castle, ground): a blast removes
// it only well inside its centre (see BLAST_PACKED in blast.js), workers dig it as slowly as stone,
// and it gives no resource. Drawn as ground.
export const PACKED_ROCK = 14;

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
  // Piece materials (piece: true). Never dug, never removed by a blast.
  { name: 'wooden wall', solid: true, liquid: false, hardness: HARDNESS_NEVER, digTicks: DIG_NEVER, piece: true },
  { name: 'stone wall', solid: true, liquid: false, hardness: HARDNESS_NEVER, digTicks: DIG_NEVER, piece: true },
  // A door: solid for everybody except its owner's workers, who pass as if it were air.
  { name: 'door', solid: true, liquid: false, hardness: HARDNESS_NEVER, digTicks: DIG_NEVER, piece: true },
  // What a broken piece leaves: ground, as soft and as quick to dig as dirt. It does not fall.
  { name: 'rubble', solid: true, liquid: false, hardness: 2, digTicks: 10 },
  // packed: a blast removes it only strictly within a quarter of its radius (rounded down), with
  // no ragged edge: a crater of radius 2 or 3 leaves it whole, one of 4 to 7 takes the centre cell.
  { name: 'packed rock', solid: true, liquid: false, hardness: 4, digTicks: 40, packed: true },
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
  OBJ_BUSH = 6, OBJ_KEEP = 7, OBJ_PILE = 8, OBJ_SITE = 9, OBJ_STORAGE = 10, OBJ_SMELTER = 11;

// `usedUp`: what the object becomes when a worker has taken its last unit (0: it is removed).
// `regrow` (economy that lasts, 2026-12-05): ticks between two units growing back, 0 for never.
// An object that regrows is not removed when its last unit is taken: it stands empty (amount 0:
// not in reach for Collect, not noticed) and grows one unit every `regrow` ticks (counted on the
// world's tick: every tick that is a multiple of it), up to its fresh `amount`. A field of 45
// crops and its bushes then feeds about six farmers for ever.
// Boulders hold three times what they did (40 until 2026-12-05): stone above ground lasts.
export const OBJECT_TYPES = [
  { name: 'none', resource: null, amount: 0, usedUp: 0, regrow: 0 },  // type 0 marks an empty (removed) slot
  { name: 'pine', resource: 'wood', amount: 30, usedUp: OBJ_STUMP, regrow: 0 },
  { name: 'leaf tree', resource: 'wood', amount: 40, usedUp: OBJ_STUMP, regrow: 0 },
  { name: 'stump', resource: null, amount: 0, usedUp: 0, regrow: 0 },
  { name: 'boulder', resource: 'stone', amount: 120, usedUp: 0, regrow: 0 },
  { name: 'crop', resource: 'food', amount: 15, usedUp: 0, regrow: 600 },
  { name: 'bush', resource: 'food', amount: 8, usedUp: 0, regrow: 600 },
  { name: 'keep', resource: null, amount: 0, usedUp: 0, regrow: 0 },   // variant = owner
  // A load a worker put down on the ground ("Drop here"): variant = the resource, amount = units.
  // Collect takes from piles before natural sources. Removed when emptied.
  { name: 'pile', resource: null, amount: 0, usedUp: 0, regrow: 0 },
  // Buildings (see BUILDINGS): variant = the owner; objects.kind = the building kind. A site is a
  // building whose materials are still being brought (objects.got holds what has arrived).
  { name: 'building site', resource: null, amount: 0, usedUp: 0, regrow: 0 },
  { name: 'storage hut', resource: null, amount: 0, usedUp: 0, regrow: 0 },
  { name: 'smelter', resource: null, amount: 0, usedUp: 0, regrow: 0 },
];

// ---------------------------------------------------------------------------------------------
// Resources. The id is the index. Each lists where a worker gets it: objects (their amount goes
// down one unit per gathering) and cells (a whole load at once, then the cell is gone).
// world.stock holds one counter per player per resource, at p * RESOURCES.length + id.
// ---------------------------------------------------------------------------------------------

export const RES_WOOD = 0, RES_STONE = 1, RES_IRON_ORE = 2, RES_FOOD = 3, RES_SULFUR = 4,
  RES_IRON = 5, RES_SHOT = 6, RES_FIREPOT = 7;
export const RESOURCES = [
  { name: 'wood', objects: [OBJ_PINE, OBJ_LEAF_TREE], cells: [] },
  { name: 'stone', objects: [OBJ_BOULDER], cells: [STONE] },
  { name: 'iron ore', objects: [], cells: [IRON_ORE] },
  { name: 'food', objects: [OBJ_CROP, OBJ_BUSH], cells: [] },
  { name: 'sulfur', objects: [], cells: [SULFUR] },
  { name: 'iron', objects: [], cells: [] },          // made at a smelter from iron ore and wood
  // Milestone 5b: ammunition for siege weapons, made at a store (Make ammunition, AMMUNITION).
  { name: 'shot', objects: [], cells: [] },
  { name: 'fire pots', objects: [], cells: [] },
];

export const MAX_PLAYERS = 8;   // players 0..7 (also the bits of world.known)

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
// Milestone 4: the forest centre lies this many tiles east of the gate (west for the east castle),
// so the wood stands in front of the wall with the door, never beside or behind the castle. At
// most 6, so the forest stays within 22.5 degrees of due north or south of the gate (the starter
// woodcutters' compass direction stays straight).
export const FOREST_SHIFT_MIN = 4;
export const FOREST_SHIFT_MAX = 6;
// Objects within this many tiles of a gate (the larger of the two differences) are placed only
// where the straight walk home to the gate passes no castle piece, nor a tile beside one.
export const CASTLE_OBJECT_RANGE = 30;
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
  // Tuned (milestone 3) so that from a gate a ramp of about 8 to 12 tiles reaches iron ore and
  // one of about 14 to 18 reaches sulfur: a match lasts 20 to 30 minutes.
  { material: IRON_ORE, perSide: 50, fromSurface: true, depthMin: 8, depthMax: 14,
    radiusMin: 2, radiusMax: 3, heightMin: 2, heightMax: 3, nearCastlePct: 50 },
  { material: SULFUR, perSide: 30, fromSurface: true, depthMin: 14, depthMax: 18,
    radiusMin: 2, radiusMax: 3, heightMin: 2, heightMax: 2, nearCastlePct: 75 },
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

// The larger map with a road network (0.1.01, the owner's points after the first play of 0.1).
// Distances marked "scaled" are for a 256 by 256 map and scale with the shorter side of others.
export const MAP_MATCH_SIZE = 256;       // the map a match is played on
export const MAP_SCALE_SIZE = 256;       // the size the scaled distances below are written for
export const CASTLE_DISTANCE_MIN = 120;  // scaled: straight line between the two castles
export const CASTLE_DISTANCE_MAX = 170;
export const CASTLE_EDGE = 30;           // a castle's centre at least this far from every edge
export const CASTLE_APART = 40;          // scaled: at least this far apart on both axes
export const CASTLE_DOOR_ROOM = 58;      // tiles from the centre to the edge the door must face
export const HOME_FLAT_RADIUS = 27;      // the flat ground around a castle holding its home supplies
export const ROAD_FIRST_FORK_MIN = 17;   // tiles from the home tile to the first fork
export const ROAD_FIRST_FORK_MAX = 25;
export const ROAD_CLEAR = 5;             // two roads keep this many tiles apart except at a fork
export const ROAD_EDGE = 8;              // roads keep this far from the map's edges
export const ROAD_SUPPLY_CLEAR = 13;     // roads keep this far from every home supply
export const ROAD_RAVINE_CLEAR = 12;     // side roads keep this far from the line between the castles
export const ROAD_BEND_COS2 = 59;        // a branch never strays more than 40 degrees from its
                                         //   compass direction (100 x cos^2 40 degrees)
export const RICH_PER_CASTLE = 5;        // rich places on each castle's side (scaled by area)
export const RICH_MIDDLE = 2;            // rich places on the line between the castles
export const RICH_RADIUS = 6;            // a rich place lies within this many tiles of its centre
export const RICH_MIN = 30;              // scaled: rich places this far from their castle...
export const RICH_MAX = 112;             // ...up to this far
export const FAIR_RADII = [60, 100];     // scaled: what lies within these of each home tile is equal
export const RICH_WOOD_TREES = [38, 44];
export const RICH_FIELD_CROPS = [90, 100];
export const RICH_FIELD_BUSHES = 6;
export const RICH_QUARRY_BOULDERS = [8, 10];
export const RICH_MOUND = 3;             // ore and sulfur places: a mound this many levels high...
export const RICH_BODY_RADIUS = 3;       // ...with a body of ore or sulfur this wide in it
export const SCATTER_GROVES = 1;         // per 160 by 160 of area, in pairs: small woods,
export const SCATTER_BOULDERS = 4;       //   lone boulders and bushes away from the homes
export const SCATTER_BUSHES = 6;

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
// Jobs and rounds (2026-12-04): Move's direction has a ninth value, "keep going": the worker does
// not turn, it keeps the way it faces (with "follow path" set: the owner's "then follow the path
// for 8 seconds"). Only Move takes it (argument kind 'heading', directive-table.js).
export const DIR_KEEP = 8;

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

// ---------------------------------------------------------------------------------------------
// What each player sees on the surface (milestone 6, sight.js): the fog of war
// ---------------------------------------------------------------------------------------------

// A player watches the square of tiles this far each way around each of his live workers, and
// around each of his standing castle pieces, huts, building sites and siege weapons. No line of
// sight: hills hide nothing (the owner asked for basic).
export const SIGHT_WORKER = 9;
export const SIGHT_PIECE = 12;
// Ticks between two rebuilds of what is watched (half a second): cheap, and a worker walks less
// than two tiles in that time.
export const SIGHT_TICKS = 10;

// ---------------------------------------------------------------------------------------------
// Scrolls, directives, loads and stores (the workers' brains: directives.js, scrolls.js)
// ---------------------------------------------------------------------------------------------

export const LOAD_MAX = 5;          // units a worker carries, all of one resource
export const GATHER_TICKS = 20;     // ticks to gather one unit
// Ticks to take a load from a store or a pile, or to put one into a store or on the ground.
export const HANDOVER_TICKS = 10;
// A worker is at a store (world.stores; for now the castle gate tile) when it is within
// STORE_REACH tiles of the store's tile in both directions and its feet are at most STORE_REACH
// levels above or below that tile's ground. "Home" is the castle gate, reached the same way.
export const STORE_REACH = 2;
export const STUCK_SHOW = 100;      // ticks a worker stays marked as stuck after its last trouble
export const MAX_STEPS = 16;        // steps per list; also the most steps that may end in one tick
export const MAX_SCROLLS = 32;      // named scrolls per player
export const MAX_CUSTOM_SCROLLS = 256; // one-off scrolls per player (they vanish with their last follower)
export const NAME_MAX = 24;         // characters in a scroll's name (after trimming)
export const SCROLL_COLOURS = 8;    // colour numbers 0..7
export const LIMIT_TICKS_MAX = 36000; // the longest time limit a step may carry (30 minutes)
export const LIMIT_TILES_MAX = 1000;  // the longest tile limit
export const REPEAT_TIMES_MAX = 999;  // Repeat's "times" (0 = for ever)
export const ASSIGN_MAX = 4096;       // most worker handles in one command
export const BLAST_RADIUS_MAX = 8;    // the development blast, as a command

// Jobs and rounds (the owner's vision of 2026-12-04, PLAN section 2). A scroll is a job done in
// rounds: a round starts at home (the tile outside the castle door), runs the list, and ends with
// the worker walking home by retracing the steps it took, unloading, and starting again.
// TRAIL_MAX: the steps a worker remembers since it last stood at home (one byte each, the compass
// direction); when full, the oldest are forgotten and the last stretch home is walked by compass.
export const TRAIL_MAX = 1024;
// A worker that gave its round up (a step failed, no "when stuck" list) waits this long at home,
// after unloading, before it starts the round again: a Take at an empty store does not spin.
export const ROUND_RETRY_TICKS = 40;
// Demand: each named scroll's wanted number of workers (scroll.want). WANT_UNMANAGED (-1, the
// default) leaves the job alone; 0..WANT_MAX steers workers arriving home between jobs.
export const WANT_UNMANAGED = -1;
export const WANT_MAX = 999;

// The three lists of a scroll.
export const LIST_MAIN = 0, LIST_STUCK = 1, LIST_DONE = 2;
export const LISTS = 3;

// A step is STEP_SIZE whole numbers: [directive, a, b, c, limitKind, limit].
export const STEP_SIZE = 6;
export const LIMIT_NONE = 0, LIMIT_TICKS = 1, LIMIT_TILES = 2;

// New workers (step.js): every spawnTicks ticks each castle whose owner has fewer than
// workerCap live workers lets one out at its gate. workerCap 0 switches this off (the default).
// workerFood: food a castle takes from its owner's stock for each new worker (0: free; with
// too little food, no worker comes out). workerFoodStep (economy that lasts, 2026-12-05): the
// price grows with the castle: a new worker costs workerFood + workerFoodStep x (its owner's live
// workers); 0 keeps the price flat. startStock: what each player with a castle finds in his
// stock when the match starts (given on the first tick), one number per resource.
// noScatter (milestone 5b, for tests): 1 switches off the random scatter of siege weapon shots.
export const DEFAULT_RULES = {
  spawnTicks: 40, workerCap: 0, workerFood: 0, workerFoodStep: 0, startStock: [0, 0, 0, 0, 0, 0, 0, 0], noScatter: 0,
  paceSpread: 0, keepWorkers: 1,
};
// keepWorkers (0.1.01; the owner: "A keep must always generate a worker ... So if all workers are
// killed off, the player can keep playing"): 1 (the default) lets every standing keep of an unbeaten
// player make a worker for nothing on a timer (KEEP_WORKER_POINTS, spawn.js); 0 switches that off.
// paceSpread (0.1.01; the owner: workers "all in lockstep with each other" look like one): 0 keeps
// every step at WALK_TICKS (WALK_TICKS_DIAGONAL); n > 0 gives each worker its own pace for its life,
// from its slot: slot % 3 = 0, 1, 2 walks a step n ticks faster, at the normal pace, n ticks slower
// (with 1: 9, 10 or 11 ticks, 13, 14 or 15 diagonally). Digging, work and fighting keep their times.

// ---------------------------------------------------------------------------------------------
// Noticing things around a worker (directives.js). A worker in a step that looks for something
// (Collect, Drop at a store, Take, Build, Smelt iron, Make tool) that has nothing in reach looks
// over a square of SENSE_RADIUS tiles each way for the nearest right thing whose ground lies at
// most SENSE_LEVELS levels above or below its feet, and walks straight toward it.
// ---------------------------------------------------------------------------------------------

export const SENSE_RADIUS = 6;
export const SENSE_LEVELS = 3;

// ---------------------------------------------------------------------------------------------
// Buildings of one piece, built where the worker stands. The id is the index (the "kind" of a
// Build step). cost: units of each resource, by resource id. A finished storage hut is a store.
// ---------------------------------------------------------------------------------------------

// health (milestone 5a): what the Attack directive must take off it before it is removed, the
// same for the building site and the finished building (world.objects.damage counts what it
// has taken).
export const BUILD_STORAGE = 0, BUILD_SMELTER = 1;
export const BUILDINGS = [
  { key: 'storage', name: 'storage hut', type: OBJ_STORAGE, store: true, cost: [20, 0, 0, 0, 0, 0], health: 150 },
  { key: 'smelter', name: 'smelter', type: OBJ_SMELTER, store: false, cost: [10, 15, 0, 0, 0, 0], health: 250 },
];

// Smelting: every SMELT_TICKS a worker at a smelter turns one iron ore and one wood from its
// player's stock into one iron.
export const SMELT_TICKS = 60;

// ---------------------------------------------------------------------------------------------
// Tools. A worker holds at most one. TOOLS: the kinds (an axe speeds up gathering wood, a shovel
// digging and gathering stone, iron ore and sulfur) and the tiers each exists in. TOOL_TIERS:
// the tiers, with what one costs (by resource id), how many uses it lasts and how much faster it
// makes the work (the time is divided by speed, rounded up, never below 1 tick). Every unit
// gathered or cell dug with a tool's help uses it once; at zero it is gone.
// ---------------------------------------------------------------------------------------------

export const TOOL_AXE = 0, TOOL_SHOVEL = 1;
export const TIER_WOOD = 0, TIER_STONE = 1, TIER_IRON = 2;
export const TOOL_TIERS = [
  { name: 'wooden', cost: [2, 0, 0, 0, 0, 0], durability: 30, speed: 2 },
  { name: 'stone', cost: [1, 1, 0, 0, 0, 0], durability: 80, speed: 3 },
  { name: 'iron', cost: [1, 0, 0, 0, 0, 1], durability: 200, speed: 5 },
];
export const TOOLS = [
  { key: 'axe', name: 'axe', tiers: [TIER_STONE, TIER_IRON] },  // the owner's list: no wooden axe
  { key: 'shovel', name: 'shovel', tiers: [TIER_WOOD, TIER_STONE, TIER_IRON] },
];
export const TOOL_NONE = 255;   // workers.toolKind of a worker holding no tool

// ---------------------------------------------------------------------------------------------
// Worn paths: every time a worker arrives on a tile and stands on its open surface, the tile's
// wear counter goes up by one; at PATH_WEAR the tile becomes path (FLAG_PATH).
// ---------------------------------------------------------------------------------------------

export const PATH_WEAR = 60;

// ---------------------------------------------------------------------------------------------
// Pieces (milestone 4: pieces.js). A castle is built of pieces: upright boxes of cells that stand
// on the ground, take damage, lose their footing and fall. The id is the index (a piece's
// `kind`). size: east-west by north-south by height, in tiles and levels, as built facing the
// usual way; a piece built turned by a quarter swaps the first two. material: the resource it is
// made of and mended with (wood or stone). cell: the material its cells are filled with.
// health: its normal full health. cost: units of its material that build it (Build defence) or
// raise it again from its ruin (Rebuild damage). group: which choice of Rebuild damage's "what to
// mend first" it belongs to (REPAIR_*).
// ---------------------------------------------------------------------------------------------

export const PIECE_KEEP = 0, PIECE_TOWER = 1, PIECE_WALL = 2, PIECE_DOOR = 3, PIECE_PALISADE = 4,
  PIECE_SEGMENT = 5;
// Rebuild damage's argument: the group of pieces mended first.
export const REPAIR_DOOR = 0, REPAIR_WALLS = 1, REPAIR_TOWERS = 2, REPAIR_KEEP = 3;
export const REPAIR_GROUPS = ['door', 'walls', 'towers', 'keep'];

// Milestone 5a. What the Attack directive goes for (its argument): the door, walls and towers
// (wall sections, towers, palisades and stone wall segments), the keep, huts (building sites,
// storage huts, smelters), or the nearest of anything. `attack` in each PIECES row says which
// group a piece belongs to; every building belongs to ATTACK_HUTS.
// Milestone 5b adds ATTACK_ENGINES: siege weapons (built or still being assembled).
export const ATTACK_DOOR = 0, ATTACK_WALLS = 1, ATTACK_KEEP = 2, ATTACK_HUTS = 3, ATTACK_ANY = 4,
  ATTACK_ENGINES = 5;
export const ATTACK_TARGETS = ['door', 'walls and towers', 'keep', 'huts', 'anything', 'siege weapons'];

// rubble (milestone 5a): the height of the heap of RUBBLE a broken piece leaves on each footprint
// tile (until 5a always half its height, rounded up). A door leaves a heap of 1, so that a broken
// door is a step anyone can climb over (a heap of 2 would be a cliff).
export const PIECES = [
  { key: 'keep', name: 'keep', size: [5, 5, 7], material: RES_STONE, cell: WALL_STONE, health: 2000, cost: 150, group: REPAIR_KEEP, attack: ATTACK_KEEP, rubble: 4 },
  { key: 'tower', name: 'tower', size: [2, 2, 6], material: RES_STONE, cell: WALL_STONE, health: 600, cost: 50, group: REPAIR_TOWERS, attack: ATTACK_WALLS, rubble: 3 },
  { key: 'wall', name: 'stone wall section', size: [4, 1, 4], material: RES_STONE, cell: WALL_STONE, health: 400, cost: 30, group: REPAIR_WALLS, attack: ATTACK_WALLS, rubble: 2 },
  // Health 2500 (1000 on 2026-12-04, 500 before; the owner after the first play of 0.1: "the door
  // is stronger", so that an attack on it can be answered): ten spearmen wear their spears out
  // long before it falls (400 of 2500), ten swordsmen need about four minutes, a catapult 28
  // direct hits, a trebuchet 16 (see HAND_WEAPONS, ATTACK_BLOW_TICKS and ENGINES' pieceHit).
  { key: 'door', name: 'door', size: [2, 1, 3], material: RES_WOOD, cell: DOOR, health: 2500, cost: 20, group: REPAIR_DOOR, attack: ATTACK_DOOR, rubble: 1 },
  // Built by workers (Build defence), one tile at a time.
  { key: 'palisade', name: 'palisade segment', size: [1, 1, 3], material: RES_WOOD, cell: WALL_WOOD, health: 60, cost: 5, group: REPAIR_WALLS, attack: ATTACK_WALLS, rubble: 2 },
  { key: 'segment', name: 'stone wall segment', size: [1, 1, 4], material: RES_STONE, cell: WALL_STONE, health: 200, cost: 5, group: REPAIR_WALLS, attack: ATTACK_WALLS, rubble: 2 },
];

// Build defence's argument, by index: which piece it raises.
export const DEFENCE_PALISADE = 0, DEFENCE_STONE_WALL = 1;
export const DEFENCES = [PIECE_PALISADE, PIECE_SEGMENT];
export const BUILD_TICKS = 60;          // a worker stands this long raising a segment

// Support: a piece is checked when a cell in one of its columns changed, and every piece every
// PIECE_CHECK_TICKS ticks as a safety net (also ruins waiting for their ground to come back).
export const PIECE_CHECK_TICKS = 20;
// Damage. A blast of radius r takes r * PIECE_BLAST_STONE from a stone piece with a cell in its
// bowl (once, however many cells), r * PIECE_BLAST_WOOD from a wooden one. A falling piece that
// lands on another takes PIECE_LAND_DAMAGE per cell of its own from it before it breaks.
export const PIECE_BLAST_STONE = 15;
export const PIECE_BLAST_WOOD = 30;
export const PIECE_LAND_DAMAGE = 2;
// Health added per unit of material: Reinforce castle (up to twice the normal full health) and
// Rebuild damage (up to the normal full health).
export const REINFORCE_HEALTH = 5;
export const REPAIR_HEALTH = 20;
// Enlarging the castle: every KEEP_STONE_STEP units of stone handed to the keep (Reinforce
// castle) raise that player's worker cap by WORKER_CAP_STEP, up to WORKER_CAP_MAX (a cap set
// higher than that by the rules is left as it is).
export const KEEP_STONE_STEP = 25;
export const WORKER_CAP_STEP = 5;
export const WORKER_CAP_MAX = 100;

// ---------------------------------------------------------------------------------------------
// Fighting (milestone 5a: fight.js, conquest.js). Every worker has health; at zero it dies (its
// slot is freed as for any death, and what it carried is lost). Health does not come back.
// A blow lands on an enemy worker on the same tile or one of the 8 around it, with feet at most
// one level above or below; a worker strikes at most once every BLOW_TICKS. Blows against a piece
// or a hut (the Attack directive) come at the same pace.
// ---------------------------------------------------------------------------------------------

// After the first play of 0.1 (the owner: "Handheld weapons should be less effective, so it allows
// players more time to respond to an attack"): fights last four times as long, by giving workers
// four times the health (10 until 0.1.01) rather than slowing the blows: health is read only by
// blows (and the keep archers' arrows), while falls, blasts, shots, crushing and drowning kill
// outright, and the pace of blows also drives the strike animation. With the weapons below: two
// spearmen fight for 4.5 seconds (10 blows of 4), a swordsman fells an unarmed worker in 3.5 (8 of
// 5), an unarmed worker needs 19.5 seconds (40 of 1).
export const WORKER_HEALTH = 40;
export const BLOW_TICKS = 10;
// A blow at anything that is not a worker (a castle piece, a hut or site, a siege weapon: the
// Attack step, and Fight and Guard here going for siege weapons) takes this long: a heavy swing
// every two seconds. With it ten swordsmen need about four minutes for a door, ten armed workers
// about 20 seconds for a catapult (see ENGINES' health).
export const ATTACK_BLOW_TICKS = 40;

// Hand weapons. A worker holds at most one, beside its tool (workers.weapon, workers.weaponBlows).
// The id is the index (Make weapon's argument; bare hands cannot be made). cost: by resource id.
// damage: health taken off by one blow (from a worker, a hut or a siege weapon). blows: how many blows a
// new one lasts; each blow uses one, and at zero it is gone (back to bare hands). Bare hands
// (blows 0) never wear out. A worker holding a spear or a sword is a FIGHTER (taking a keep).
// Against pieces: hands and hand weapons do nothing to stone pieces (the Attack step does not even
// choose them); against wooden pieces (door, palisade) a blow takes pieceDamage, but only every
// pieceEvery-th blow lands. Huts, building sites and siege weapons take `damage`. After the first
// play of 0.1 (weaker against the castle): bare hands 1 every eighth blow (was every fourth), a
// spear 1 a blow (was 2), a sword 2 (was 4), every blow ATTACK_BLOW_TICKS apart (was BLOW_TICKS).
// Ten spearmen do 400 to a door (2500) before their spears wear out; ten swordsmen break it in
// about four minutes, which is why a sword now lasts 150 blows (120 until 0.1.01: 1200 blows of 2
// fall short of 2500). Against workers a spear does 4 (was 3), a sword 5.
export const WEAPON_HANDS = 0, WEAPON_SPEAR = 1, WEAPON_SWORD = 2;
// The piece materials (resource ids, PIECES' `material`) that hands and hand weapons can damage
// at all. Pieces of any other material are never chosen by the Attack step.
export const PIECE_HAND_MATERIALS = [RES_WOOD];
export const HAND_WEAPONS = [
  { key: 'hands', name: 'bare hands', cost: [0, 0, 0, 0, 0, 0], damage: 1, blows: 0, pieceDamage: 1, pieceEvery: 8 },
  { key: 'spear', name: 'spear', cost: [1, 1, 0, 0, 0, 0], damage: 4, blows: 40, pieceDamage: 1, pieceEvery: 1 },
  { key: 'sword', name: 'sword', cost: [1, 0, 0, 0, 0, 1], damage: 5, blows: 150, pieceDamage: 2, pieceEvery: 1 },
];

// Taking a keep: while at least one enemy fighter is within KEEP_REACH tiles of a standing keep's
// footprint (feet from one level below its lowest level up to its top) and no fighter of its
// owner is, the castle's hold counter runs; at KEEP_HOLD_TICKS (30 seconds) the castle is taken.
export const KEEP_REACH = 3;
export const KEEP_HOLD_TICKS = 600;
// How a castle was beaten (world.castles[k].beatenHow).
export const BEATEN_NONE = 0, BEATEN_FALLEN = 1, BEATEN_TAKEN = 2;

// Keep archers (after the first play of 0.1; the owner: "the archers stay in the keep and shoot
// from its windows. They can't be attacked directly, and they are a passive defense for the castle
// that an enemy must overcome", only by siege). The step "Shoot from the keep" (archers.js) puts a
// worker inside its own keep, off the map: nothing can strike, shoot, crush or see it there. Room
// for ARCHERS_MAX in a keep. Every ARCHER_TICKS each archer shoots the nearest enemy worker on the
// open surface within ARCHER_RANGE tiles of the keep's centre tile (the larger of the two
// differences), taking ARCHER_DAMAGE at once: one archer fells an unarmed worker (40) in 30
// seconds, six in 5. Every ARCHER_SHOTS_PER_WOOD shots of a player's archers cost 1 wood from his
// stock; with none they do not shoot. While one archer is inside, the keep cannot be held or taken;
// every siege shot that hits the keep directly fells the archer who entered first.
export const ARCHERS_MAX = 6;
export const ARCHER_TICKS = 30;
export const ARCHER_RANGE = 10;
export const ARCHER_DAMAGE = 2;
export const ARCHER_SHOTS_PER_WOOD = 5;
// Shares reach workers that never come home (the owner, 0.1.01: guards "get stuck with whatever
// orders they were given last"): a worker on an endless step (Guard here, Fight, Wait, Shoot from
// the keep: DIRECTIVES' `endless`) is checked for a change of job every this many ticks of its step,
// exactly as if it had just arrived home; moved, it ends its round, walks home (an archer comes out
// of the keep) and takes the new job there. So lowering a job's wanted number brings guards home
// and archers out, and raising it fills the keep.
export const JOB_CHECK_TICKS = ROUND_RETRY_TICKS * 5;
// The archers' shots kept for the page's effects (world.archerShots, a ring: the newest this many).
export const ARCHER_EVENTS_MAX = 64;

// ---------------------------------------------------------------------------------------------
// The event log (0.1.01, events.js; the owner: "Add a log that tracks recent activities and events
// so I can debug issues with you"). The rules keep the last EVENT_LOG_MAX events in a ring: what
// happened (EVENT_KINDS, by index: the EV_* numbers) and why (REASONS: the WHY_* numbers), each
// with a plain sentence for the page and the tools. The log is never read by the rules and is not
// part of the state checksum.
// ---------------------------------------------------------------------------------------------

// Free workers from the keep (spawn.js): the ticks between two of them, by the player's live workers
// n, as points [n, ticks] with straight lines between (whole numbers, rounded down): 0 workers 15 s,
// 5 workers 30 s, 50 workers 5 minutes, 99 workers 30 minutes; none at KEEP_WORKERS_MAX or more.
export const KEEP_WORKER_POINTS = [[0, 300], [5, 600], [50, 6000], [99, 36000]];
export const KEEP_WORKERS_MAX = 100;

export const EVENT_LOG_MAX = 2048;
export const EV_NONE = 0, EV_ROUND = 1, EV_STEP_END = 2, EV_GAVE_UP = 3, EV_HOME = 4, EV_UNLOAD = 5,
  EV_JOB = 6, EV_DIED = 7, EV_PIECE_DAMAGED = 8, EV_PIECE_FELL = 9, EV_PIECE_BROKE = 10,
  EV_PIECE_REBUILT = 11, EV_ENGINE_READY = 12, EV_ENGINE_FIRED = 13, EV_ENGINE_GONE = 14,
  EV_KEEP_HELD = 15, EV_KEEP_TAKEN = 16, EV_ARCHER_FELLED = 17, EV_WORKER_MADE = 18,
  EV_KEEP_ENTER = 19, EV_KEEP_LEAVE = 20;
// a and b are two numbers whose meaning depends on the kind (see events.js).
export const EVENT_KINDS = [
  { key: 'none', text: '' },
  { key: 'round', text: 'started a round' },
  { key: 'stepEnd', text: 'ended a step' },
  { key: 'gaveUp', text: 'gave its round up' },
  { key: 'home', text: 'arrived home' },
  { key: 'unload', text: 'unloaded at home' },
  { key: 'job', text: 'changed job' },
  { key: 'died', text: 'died' },
  { key: 'pieceDamaged', text: 'a castle piece is damaged' },
  { key: 'pieceFell', text: 'a castle piece lost its footing and fell' },
  { key: 'pieceBroke', text: 'a castle piece broke' },
  { key: 'pieceRebuilt', text: 'a castle piece was rebuilt' },
  { key: 'engineReady', text: 'a siege weapon was assembled' },
  { key: 'engineFired', text: 'a siege weapon fired' },
  { key: 'engineGone', text: 'a siege weapon was destroyed' },
  { key: 'keepHeld', text: 'enemy fighters began to hold the keep' },
  { key: 'keepTaken', text: 'the keep was taken' },
  { key: 'archerFelled', text: 'a siege hit felled an archer in the keep' },
  { key: 'workerMade', text: 'a new worker came out' },
  { key: 'keepEnter', text: 'went into the keep to shoot' },
  { key: 'keepLeave', text: 'came out of the keep' },
];
export const WHY_NONE = 0, WHY_DONE = 1, WHY_LIMIT = 2, WHY_NOTHING_NEAR = 3, WHY_HAND_CANNOT = 4,
  WHY_WALL = 5, WHY_STEP_HIGH = 6, WHY_EDGE = 7, WHY_HEADROOM = 8, WHY_BEDROCK = 9,
  WHY_STOCK_NONE = 10, WHY_KEEP_FULL = 11, WHY_NO_KEEP = 12, WHY_NO_CREW_WEAPON = 13,
  WHY_ALREADY_HOLDS = 14, WHY_CANNOT = 15, WHY_NO_LOAD = 16, WHY_NO_ROOM = 17, WHY_FULL_LOAD = 18,
  WHY_ROUND_END = 19, WHY_SHARES = 20, WHY_HANDOUT = 21, WHY_EDIT = 22, WHY_ORDER = 23,
  WHY_DIED_BLOW = 24, WHY_DIED_ARROW = 25, WHY_DIED_BLAST = 26, WHY_DIED_FALL = 27,
  WHY_DIED_DROWN = 28, WHY_DIED_CRUSHED = 29, WHY_DIED_KEEP = 30, WHY_DIED_SIEGE = 31, WHY_WORN = 32,
  WHY_BLOWS = 33, WHY_BLASTED = 34, WHY_GROUND_GONE = 35, WHY_NO_WEAPON = 36,
  WHY_NOTHING_TO_DO = 37, WHY_GAVE_UP = 38, WHY_NEW_JOB = 39, WHY_NO_JOB = 40, WHY_NO_STORE = 41,
  WHY_BLOCKED = 42;
export const REASONS = [
  { key: 'none', text: '' },
  { key: 'done', text: 'done' },
  { key: 'limit', text: 'its limit was reached' },
  { key: 'nothingNear', text: 'nothing of that kind within 6 tiles' },
  { key: 'handCannot', text: 'nothing here a hand weapon can damage: stone needs siege weapons' },
  { key: 'wall', text: 'blocked by a castle wall or door' },
  { key: 'stepHigh', text: 'blocked by a step too high' },
  { key: 'edge', text: 'blocked by the edge of the map' },
  { key: 'headroom', text: 'blocked: too little headroom' },
  { key: 'bedrock', text: 'blocked by ground that cannot be dug' },
  { key: 'stockNone', text: 'the stock has none' },
  { key: 'keepFull', text: 'the keep is full' },
  { key: 'noKeep', text: 'its castle has no keep standing' },
  { key: 'noCrewWeapon', text: 'no weapon to crew within 6 tiles' },
  { key: 'alreadyHolds', text: 'already holds one' },
  { key: 'cannot', text: 'the step cannot be done here' },
  { key: 'noLoad', text: 'carries nothing this step can use' },
  { key: 'noRoom', text: 'no room to put it down here' },
  { key: 'fullLoad', text: 'a full load' },
  { key: 'roundEnd', text: 'the end of its round' },
  { key: 'shares', text: 'the shares' },
  { key: 'handout', text: 'a scroll was handed to it' },
  { key: 'edit', text: 'its scroll was edited' },
  { key: 'order', text: 'the quick order Go home' },
  { key: 'diedBlow', text: 'struck down in a fight' },
  { key: 'diedArrow', text: 'shot by archers from a keep' },
  { key: 'diedBlast', text: 'caught in a blast' },
  { key: 'diedFall', text: 'fell too far' },
  { key: 'diedDrown', text: 'drowned' },
  { key: 'diedCrushed', text: 'crushed' },
  { key: 'diedKeep', text: 'inside its keep when the keep fell' },
  { key: 'diedSiege', text: 'felled in its keep by a siege hit' },
  { key: 'worn', text: 'worn out' },
  { key: 'blows', text: 'destroyed by blows' },
  { key: 'blasted', text: 'destroyed by a blast' },
  { key: 'groundGone', text: 'the ground under it went' },
  { key: 'noWeapon', text: 'no weapon of its player within 6 tiles' },
  { key: 'nothingToDo', text: 'nothing left to do here' },
  { key: 'gaveUp', text: 'it had given its round up' },
  { key: 'newJob', text: 'it was given a new job' },
  { key: 'noJob', text: 'it has no job' },
  { key: 'noStore', text: 'no store within 6 tiles' },
  { key: 'blocked', text: 'blocked' },
];

// ---------------------------------------------------------------------------------------------
// Siege weapons (milestone 5b: engines.js). A weapon is assembled where a worker stands, like a
// hut, then crewed and fired. Its aim is three settings the player sends by a runner (a compass
// direction, degrees left or right of it, a strength), and each weapon throws a little
// differently in a way the player only learns by watching where its shots land (its own strength
// factor and angle error, drawn when it is finished and kept secret from the interface).
// ENGINES: the kinds, by index (Assemble siege weapon's argument). cost: by resource id. crew:
// workers needed to fire. ammo: units of one ammunition used per shot. rangeMin, rangeMax: the
// throw at strength 0 and 100, in tiles. crater: blast radius of a plain shot. scatterDeg: up to
// this many whole degrees either way per shot; scatterPermille: up to this many thousandths of the
// distance either way. reload: ticks between shots. shots: shots before it is worn out (and
// breaks). health: what Attack and blasts must take off it. archDiv: the arch's height is the
// distance divided by this (4: a quarter, a catapult; 2: half, a trebuchet). pieceHit (balance of
// 2026-12-04): what a shot does to the castle piece it hits directly (the piece whose cell it
// landed in), instead of the blast's own damage: this much to stone, PIECE_HIT_WOOD_PCT percent
// of it to wood, and the ammunition's pieceHitPct on top (a fire pot: half again). A keep (2000)
// falls to about 45 catapult or 25 trebuchet hits, a stone wall section (400) to about 9 catapult
// hits. Other pieces inside the blast take the blast's damage as before (PIECE_BLAST_*).
// After the first play of 0.1 guards and fighters destroy enemy weapons by hand: health 400 and
// 800 (were 150 and 300) give ten armed workers (spears: 4 every ATTACK_BLOW_TICKS) about 20 and
// 40 seconds; ENGINE_BLAST_DAMAGE grew with it, so shots destroy weapons in as many hits as before.
// ---------------------------------------------------------------------------------------------

export const ENGINE_CATAPULT = 0, ENGINE_TREBUCHET = 1;
export const ENGINES = [
  { key: 'catapult', name: 'catapult', cost: [30, 0, 0, 0, 0, 0, 0, 0], crew: 2, ammo: 1,
    rangeMin: 10, rangeMax: 40, crater: 2, scatterDeg: 4, scatterPermille: 60, reload: 100,
    shots: 60, health: 400, archDiv: 4, pieceHit: 45 },
  { key: 'trebuchet', name: 'trebuchet', cost: [50, 0, 0, 0, 0, 6, 0, 0], crew: 3, ammo: 2,
    rangeMin: 25, rangeMax: 80, crater: 3, scatterDeg: 2, scatterPermille: 30, reload: 160,
    shots: 120, health: 800, archDiv: 2, pieceHit: 80 },
];
export const PIECE_HIT_WOOD_PCT = 200;    // wood takes twice what stone takes, as blasts do
export const ENGINE_AMMO_MAX = 20;        // plain shot, and fire pots, a weapon holds (each)
export const AIM_DEGREES_MAX = 22;        // the degrees setting runs -22..22
export const STRENGTH_MIN = 1, STRENGTH_MAX = 100, STRENGTH_START = 50;
// A weapon's own character, drawn evenly from the world's generator when it is finished: its
// strength factor in percent, and its angle error in whole degrees (either way). Widened on
// 2026-12-04 (was 80 to 120 and 6) so that every weapon needs its own settings.
export const ENGINE_FACTOR_MIN = 70, ENGINE_FACTOR_MAX = 130, ENGINE_ERROR_MAX = 10;
// A blast takes this much health per unit of radius from a weapon whose foot is inside it (and
// removes it outright if the ground under it went). 100 since 0.1.01 (was 40, with weapons of 150
// and 300 health): a catapult's plain shot (radius 2) still destroys a catapult in 2 hits and a
// trebuchet in 4, a trebuchet's (radius 3) a catapult in 2 and a trebuchet in 3.
export const ENGINE_BLAST_DAMAGE = 100;

// Shots in flight. Positions are kept in 1/SHOT_FP of a tile (and of a level). A shot starts
// SHOT_START_LEVELS levels above the weapon's ground cell, flies SHOT_EXTRA_TICKS + (distance in
// whole tiles) ticks to cover its distance on one arch, goes on falling past that, and is given up
// after SHOT_TICKS_MAX ticks (it cannot get that far: bedrock stops it first).
export const SHOT_FP = 256;
export const SHOT_START_LEVELS = 2;
export const SHOT_EXTRA_TICKS = 20;
export const SHOT_TICKS_MAX = 2000;

// Ammunition, by index (Make ammunition's argument). res: the resource it is carried and stocked
// as. cost: by resource id, for one. crater: added to the weapon's crater radius. Fire pots are
// fired first. pieceHitPct: percent of the weapon's pieceHit done to the piece it hits directly.
export const AMMO_SHOT = 0, AMMO_FIREPOT = 1;
export const AMMUNITION = [
  { key: 'shot', name: 'plain shot', res: RES_SHOT, cost: [0, 2, 0, 0, 0, 0, 0, 0], crater: 0, pieceHitPct: 100 },
  { key: 'firepot', name: 'fire pots', res: RES_FIREPOT, cost: [1, 2, 0, 0, 1, 0, 0, 0], crater: 2, pieceHitPct: 150 },
];

// Reinforce castle's argument (milestone 5b): the pieces (as in milestone 4), or the ground
// round the keep: tiles within GROUND_REINFORCE_RANGE tiles of the keep's footprint get their top
// two ground cells packed (PACKED_ROCK) for 1 stone a tile.
export const REINFORCE_PIECES = 0, REINFORCE_GROUND = 1;
export const REINFORCE_WHAT = ['castle', 'ground'];
export const GROUND_REINFORCE_RANGE = 12;

// The sine of 0..359 whole degrees, times 1024, rounded (written out once; the cosine of a is
// SINE[(a + 90) % 360]). Angles: 0 is north, clockwise, so a direction a goes east by sin a and
// north by cos a.
export const SINE = [
  0, 18, 36, 54, 71, 89, 107, 125, 143, 160, 178, 195, 213, 230, 248,
  265, 282, 299, 316, 333, 350, 367, 384, 400, 416, 433, 449, 465, 481, 496,
  512, 527, 543, 558, 573, 587, 602, 616, 630, 644, 658, 672, 685, 698, 711,
  724, 737, 749, 761, 773, 784, 796, 807, 818, 828, 839, 849, 859, 868, 878,
  887, 896, 904, 912, 920, 928, 935, 943, 949, 956, 962, 968, 974, 979, 984,
  989, 994, 998, 1002, 1005, 1008, 1011, 1014, 1016, 1018, 1020, 1022, 1023, 1023, 1024,
  1024, 1024, 1023, 1023, 1022, 1020, 1018, 1016, 1014, 1011, 1008, 1005, 1002, 998, 994,
  989, 984, 979, 974, 968, 962, 956, 949, 943, 935, 928, 920, 912, 904, 896,
  887, 878, 868, 859, 849, 839, 828, 818, 807, 796, 784, 773, 761, 749, 737,
  724, 711, 698, 685, 672, 658, 644, 630, 616, 602, 587, 573, 558, 543, 527,
  512, 496, 481, 465, 449, 433, 416, 400, 384, 367, 350, 333, 316, 299, 282,
  265, 248, 230, 213, 195, 178, 160, 143, 125, 107, 89, 71, 54, 36, 18,
  0, -18, -36, -54, -71, -89, -107, -125, -143, -160, -178, -195, -213, -230, -248,
  -265, -282, -299, -316, -333, -350, -367, -384, -400, -416, -433, -449, -465, -481, -496,
  -512, -527, -543, -558, -573, -587, -602, -616, -630, -644, -658, -672, -685, -698, -711,
  -724, -737, -749, -761, -773, -784, -796, -807, -818, -828, -839, -849, -859, -868, -878,
  -887, -896, -904, -912, -920, -928, -935, -943, -949, -956, -962, -968, -974, -979, -984,
  -989, -994, -998, -1002, -1005, -1008, -1011, -1014, -1016, -1018, -1020, -1022, -1023, -1023, -1024,
  -1024, -1024, -1023, -1023, -1022, -1020, -1018, -1016, -1014, -1011, -1008, -1005, -1002, -998, -994,
  -989, -984, -979, -974, -968, -962, -956, -949, -943, -935, -928, -920, -912, -904, -896,
  -887, -878, -868, -859, -849, -839, -828, -818, -807, -796, -784, -773, -761, -749, -737,
  -724, -711, -698, -685, -672, -658, -644, -630, -616, -602, -587, -573, -558, -543, -527,
  -512, -496, -481, -465, -449, -433, -416, -400, -384, -367, -350, -333, -316, -299, -282,
  -265, -248, -230, -213, -195, -178, -160, -143, -125, -107, -89, -71, -54, -36, -18,
];
