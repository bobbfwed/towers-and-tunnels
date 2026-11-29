// Prints a generated map as text: the surface seen from above, one character per tile, and a
// vertical slice through both castles with materials by letter. A development tool for
// checking the map generator by eye (is the ravine there, do the roads reach both gates, are
// pockets plentiful?).
//
// Usage: node tools/mapview.mjs [--seed=N] [--size=160] [--shrink=1|2|4] [--slice=Y]
//   --shrink=2  one character per 2 by 2 tiles (the most interesting tile of the block wins)
//   --slice=Y   take the slice along row Y instead of through the first castle

import { generateMap } from '../src/sim/mapgen.js';
import {
  LEVELS, MATERIALS, AIR, TOPSOIL, DIRT, ROCK, STONE, IRON_ORE, SULFUR, WATER, BEDROCK, FLAG_PATH,
  OBJ_PINE, OBJ_LEAF_TREE, OBJ_STUMP, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, OBJ_KEEP, OBJECT_TYPES,
} from '../src/sim/constants.js';

const arg = (name, fallback) => {
  const a = process.argv.find((s) => s.startsWith(`--${name}=`));
  return a ? Number(a.slice(name.length + 3)) : fallback;
};
const seed = arg('seed', 1);
const size = arg('size', 160);
const shrink = arg('shrink', 1);

const t0 = performance.now();
const world = generateMap({ seed, width: size, height: size });
const ms = performance.now() - t0;
const { width: W, height: H, cells, top, flags, objects } = world;

// Surface characters, most important first (the block shows its highest-priority tile).
const OBJECT_CHAR = {
  [OBJ_KEEP]: 'K', [OBJ_PINE]: '^', [OBJ_LEAF_TREE]: 'T', [OBJ_STUMP]: 't',
  [OBJ_BOULDER]: 'o', [OBJ_CROP]: '"', [OBJ_BUSH]: '%',
};
const PRIORITY = 'KG^T"%o=~';
const HEIGHTS = '0123456789abcdefghijklmnopqrstuvwxyz'; // level - 20, so '0' is level 20

const objectAtTile = new Map();
for (let i = 0; i < objects.count; i++) {
  if (objects.type[i]) objectAtTile.set(objects.y[i] * W + objects.x[i], objects.type[i]);
}
const gates = new Set(world.castles.map((c) => c.gateY * W + c.gateX));

function tileChar(x, y) {
  const i = y * W + x;
  if (gates.has(i)) return 'G';
  const obj = objectAtTile.get(i);
  if (obj) return OBJECT_CHAR[obj] || '?';
  if (cells[i * LEVELS + top[i] + 1] === WATER) return '~';
  if (flags[i] & FLAG_PATH) return '=';
  const h = top[i] - 20;
  return h < 0 ? '_' : HEIGHTS[Math.min(h, HEIGHTS.length - 1)];
}

console.log(`Map seed ${seed}, ${W} by ${H}, generated in ${ms.toFixed(1)} ms; checksum ${world.checksum}`);
console.log(`Castle level ${world.mapInfo.castleLevel}, ravine floor ${world.mapInfo.ravineFloor}, `
  + `mirror fixes ${world.mapInfo.mirrorFixes}; short cliffs ${world.mapInfo.mesas}, `
  + `ponds ${world.mapInfo.ponds}, caverns ${world.mapInfo.caverns}`);
console.log('Legend: digits/letters = surface level minus 20 (so 9 is level 29, a is 30), '
  + '~ water, = road, G gate, K keep, ^ pine, T leaf tree, " crop, % bush, o boulder');
console.log('');

for (let y = 0; y < H; y += shrink) {
  let line = '';
  for (let x = 0; x < W; x += shrink) {
    let best = null, bestRank = 99, sum = 0, n = 0;
    for (let dy = 0; dy < shrink; dy++) {
      for (let dx = 0; dx < shrink; dx++) {
        const ch = tileChar(x + dx, y + dy);
        const rank = PRIORITY.indexOf(ch);
        if (rank >= 0 && rank < bestRank) { best = ch; bestRank = rank; }
        sum += top[(y + dy) * W + x + dx]; n++;
      }
    }
    if (best === null) {
      const h = Math.floor(sum / n) - 20;
      best = h < 0 ? '_' : HEIGHTS[Math.min(h, HEIGHTS.length - 1)];
    }
    line += best;
  }
  console.log(line);
}

// Vertical slice through the castles: row of the first castle unless --slice is given.
const sliceY = arg('slice', world.castles[0].y);
const MATERIAL_CHAR = {
  [AIR]: ' ', [TOPSOIL]: 't', [DIRT]: 'd', [ROCK]: '.', [STONE]: 'S', [IRON_ORE]: 'I',
  [SULFUR]: 'Y', [WATER]: '~', [BEDROCK]: '#',
};
let highest = 0;
for (let x = 0; x < W; x++) highest = Math.max(highest, top[sliceY * W + x]);
console.log('');
console.log(`Slice along row ${sliceY} (west on the left), levels ${highest + 1} down to 0. `
  + 'Legend: t topsoil, d dirt, . rock, S stone, I iron ore, Y sulfur, ~ water, # bedrock');
const step = W > 200 ? 2 : 1; // wide maps: every other column, so the slice fits a screen
for (let z = highest + 1; z >= 0; z--) {
  let line = '';
  for (let x = 0; x < W; x += step) line += MATERIAL_CHAR[cells[(sliceY * W + x) * LEVELS + z]] ?? '?';
  console.log(`${String(z).padStart(2)} ${line}`);
}

// Counts, to judge density.
const materialCount = new Array(MATERIALS.length).fill(0);
for (let i = 0; i < cells.length; i++) materialCount[cells[i]]++;
const objectCount = new Array(OBJECT_TYPES.length).fill(0);
for (let i = 0; i < objects.count; i++) objectCount[objects.type[i]]++;
let underground = 0;
for (let t = 0; t < W * H; t++) {
  for (let z = 1; z < top[t]; z++) if (cells[t * LEVELS + z] === AIR) underground++;
}
console.log('');
console.log('Cells: ' + MATERIALS.map((m, i) => `${m.name} ${materialCount[i]}`).join(', '));
console.log(`Air cells under the surface (caverns): ${underground}`);
console.log('Objects: ' + OBJECT_TYPES.slice(1).map((o, i) => `${o.name} ${objectCount[i + 1]}`).join(', '));
