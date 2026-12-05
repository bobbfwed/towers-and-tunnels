// Things standing on tiles (trees, stumps, boulders, crops, piles, the keeps), drawn as copies of the solids in
// boxes.js using the models in models.js. The map is cut into regions of 4 by 4 chunks; each
// region has one batch of copies, rebuilt when a version of any chunk in it changes (a blast
// removes trees, or moves the ground they stand on). So the whole 160 map costs about nine
// draw calls for its objects, and a region is skipped when it is out of view.

import { CHUNK, OBJECT_TYPES, OBJ_SITE, OBJ_SMELTER, OBJ_PILE, BUILDINGS, RESOURCES, W_NONE } from '../sim/constants.js';
import { ACT_SMELT } from '../sim/workers.js';
import { createBoxes, addCopy, clearBatch } from './boxes.js';
import { MODELS, COLOURS, TEAM_COLOURS, OBJECT_LOOKS, RESOURCE_COLOURS, pileSize, siteModel } from './models.js';
import { surfaceCorners } from './mesher.js';
import { boxVisible, boxDistance } from './mat.js';
import { visibleTo, SEE_HUT, SEE_NATURE } from './fog.js';
import { sightVersionOf } from '../sim/sight.js';

const REGION_CHUNKS = 4;
const REGION = REGION_CHUNKS * CHUNK;  // tiles along a region side
const MARGIN = 7;                      // objects may reach this far out of their region (the keep)
const MODEL_HEIGHT = 15;               // tallest model, for the region's box
const DYNAMIC_EVERY = 6;               // frames between looks at sites and smelters (see update)
const RES_COUNT = RESOURCES.length;
const COST_SUM = BUILDINGS.map((b) => b.cost.reduce((a, v) => a + v, 0));

// Models turned into flat number arrays once, so building copies reads numbers, not objects.
const COMPILED = {};
for (const [name, parts] of Object.entries(MODELS)) {
  const a = new Float32Array(parts.length * 11);
  parts.forEach((p, i) => {
    a.set(p.slice(0, 8), i * 11);
    // Negative colours are filled in per copy: -1 the team colour, -2 the resource colour.
    const c = p[8] === 'team' ? [-1, -1, -1] : p[8] === 'res' ? [-2, -2, -2] : COLOURS[p[8]];
    a.set(c, i * 11 + 8);
  });
  COMPILED[name] = a;
}
const LOOK_BY_TYPE = OBJECT_TYPES.map((_, t) => OBJECT_LOOKS[t] || null);

function hash(a, b, c) {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * fv: the fog view (fog.js), or null for none: objects the player may not see are left out
 * (others' huts, sites and piles outside the watched area; trees, boulders and crops on land never
 * seen), and a region is rebuilt when the player's sight in it changes.
 */
export function createObjectLayer(gl, world, look, fv = null) {
  const boxes = createBoxes(gl, look);
  const rx = Math.ceil(world.chunksX / REGION_CHUNKS), ry = Math.ceil(world.chunksY / REGION_CHUNKS);
  const n = rx * ry;
  const batches = [], builtSum = new Float64Array(n).fill(-1), maxZ = new Float32Array(n);
  for (let i = 0; i < n; i++) batches.push(boxes.createBatch(64));
  const corners = [0, 0, 0, 0];
  const fogged = !!(fv && fv.on);

  function versionSum(r) {
    const cx0 = (r % rx) * REGION_CHUNKS, cy0 = Math.floor(r / rx) * REGION_CHUNKS;
    let s = 0;
    for (let cy = cy0; cy < Math.min(cy0 + REGION_CHUNKS, world.chunksY); cy++) {
      for (let cx = cx0; cx < Math.min(cx0 + REGION_CHUNKS, world.chunksX); cx++) {
        s += world.chunkVersion[cy * world.chunksX + cx];
      }
    }
    return s;
  }

  // The fog: the player's sight versions summed over a region, and a hash of which of its objects
  // are visible. When only the sight changed (every half second where workers walk), the hash is
  // worked out again (a quick look at the region's tiles) and the region rebuilt only if it moved.
  const builtSight = new Float64Array(n).fill(-1), builtVis = new Int32Array(n);
  function sightSum(r) {
    const cx0 = (r % rx) * REGION_CHUNKS, cy0 = Math.floor(r / rx) * REGION_CHUNKS;
    let s = fv.player * 0.5;
    for (let cy = cy0; cy < Math.min(cy0 + REGION_CHUNKS, world.chunksY); cy++) {
      for (let cx = cx0; cx < Math.min(cx0 + REGION_CHUNKS, world.chunksX); cx++) {
        s += sightVersionOf(world, fv.player, cy * world.chunksX + cx);
      }
    }
    return s;
  }
  /** May the player see the object in `slot` on tile (x, y)? */
  function objectVisible(slot, t, x, y) {
    if (!fogged) return true;
    // Buildings and sites belong to the player in `variant`; piles to nobody.
    const kind = t >= OBJ_SITE || t === OBJ_PILE ? SEE_HUT : SEE_NATURE;
    return visibleTo(fv, kind, t >= OBJ_SITE ? world.objects.variant[slot] : -1, x, y);
  }
  /** A hash of which objects of region r are visible now. */
  function visHash(r) {
    const x0 = (r % rx) * REGION, y0 = Math.floor(r / rx) * REGION;
    const x1 = Math.min(x0 + REGION, world.width), y1 = Math.min(y0 + REGION, world.height);
    const W = world.width, atTile = world.objectAtTile, type = world.objects.type;
    let h = 0x2545f491;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const slot = atTile[y * W + x];
        if (slot === -1 || !LOOK_BY_TYPE[type[slot]]) continue;
        if (objectVisible(slot, type[slot], x, y)) h = Math.imul(h ^ (slot + 1), 0x01000193);
      }
    }
    return h;
  }

  function buildRegion(r) {
    const batch = batches[r];
    clearBatch(batch);
    const x0 = (r % rx) * REGION, y0 = Math.floor(r / rx) * REGION;
    const x1 = Math.min(x0 + REGION, world.width), y1 = Math.min(y0 + REGION, world.height);
    const W = world.width, atTile = world.objectAtTile;
    // Read the object arrays fresh: they are replaced by bigger ones when they fill up.
    const type = world.objects.type, variant = world.objects.variant, amount = world.objects.amount;
    let top = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const slot = atTile[y * W + x];
        if (slot === -1) continue;
        const t = type[slot], lk = LOOK_BY_TYPE[t];
        if (!lk || !objectVisible(slot, t, x, y)) continue;
        surfaceCorners(world, x, y, corners);
        // Stand on the lowest corner of the tile, so nothing floats on a slope; buildings stand on
        // the highest, their footing reaching down, so none sinks into a slope.
        const z = lk.stand === 'high' ? Math.max(corners[0], corners[1], corners[2], corners[3]) : Math.min(corners[0], corners[1], corners[2], corners[3]);
        if (z > top) top = z;
        addModel(batch, lk, x, y, z, variant[slot], amount[slot], slot);
      }
    }
    maxZ[r] = top + MODEL_HEIGHT;
    boxes.upload(batch);
  }

  function addModel(batch, lk, x, y, z, v, amount, slot) {
    const h = hash(x, y, 77);
    let name = lk.bySize ? lk.bySize[pileSize(amount)] : lk.model;
    if (lk.site) name = siteModel(world.objects.kind[slot], siteGot(slot), COST_SUM[world.objects.kind[slot]] || 0);
    else if (lk.lit && litSlot(slot)) name = lk.lit;
    const parts = COMPILED[name];
    const scale = lk.scale[0] + (lk.scale[1] - lk.scale[0]) * ((h & 255) / 255);
    let turn = 0;
    if (lk.turn === 'free') turn = ((h >>> 8) & 1023) / 1024 * Math.PI * 2;
    else if (lk.turn === 'gate') turn = gateTurn(x, y, v);
    const jx = lk.jitter * (((h >>> 18) & 63) / 31.5 - 1), jy = lk.jitter * (((h >>> 24) & 63) / 31.5 - 1);
    const cx = x + 0.5 + jx, cy = y + 0.5 + jy;
    const c = Math.cos(turn), s = Math.sin(turn);
    const shade = 1 + lk.vary * ((((h >>> 4) & 15) - 7.5) / 7.5);
    const team = TEAM_COLOURS[v % TEAM_COLOURS.length], res = RESOURCE_COLOURS[v % RESOURCE_COLOURS.length];
    for (let i = 0; i < parts.length; i += 11) {
      const dx = parts[i] * scale, dy = parts[i + 1] * scale;
      let r = parts[i + 8], g = parts[i + 9], b = parts[i + 10];
      if (r === -1) { r = team[0]; g = team[1]; b = team[2]; } else if (r === -2) { r = Math.min(255, res[0] * shade); g = Math.min(255, res[1] * shade); b = Math.min(255, res[2] * shade); } else { r = Math.min(255, r * shade); g = Math.min(255, g * shade); b = Math.min(255, b * shade); }
      addCopy(batch, cx + c * dx - s * dy, cy + s * dx + c * dy, z + parts[i + 2] * scale,
        parts[i + 3] * scale, parts[i + 4] * scale, parts[i + 5] * scale,
        turn + parts[i + 6], r, g, b, parts[i + 7]);
    }
  }

  /** The keep's gate side faces its castle's gate, turned to the nearest quarter. */
  function gateTurn(x, y, owner) {
    const castle = world.castles.find((k) => k.owner === owner) || world.castles[0];
    if (!castle) return 0;
    const gx = castle.gateX - x, gy = castle.gateY - y;
    const a = Math.atan2(-gx, gy);
    return Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
  }

  // What the chunk versions do not tell: how far each building site has got (deliveries do not
  // change the ground) and which smelters are being worked (the mouth glows). Every few frames a
  // small key per region is worked out from the sites, the smelters and the smelting workers;
  // a region whose key changed is rebuilt like one whose ground changed.
  const dynKey = new Int32Array(n), dynBuilt = new Int32Array(n);
  let lit = new Int32Array(16), litN = 0, frames = 0;

  /** Units delivered so far to the site in `slot`. */
  function siteGot(slot) {
    const got = world.objects.got;
    let sum = 0;
    for (let r = 0; r < RES_COUNT; r++) sum += got[slot * RES_COUNT + r];
    return sum;
  }
  /** Is the smelter in `slot` being worked by one of its owner's workers? */
  function litSlot(slot) {
    for (let k = 0; k < litN; k++) if (lit[k] === slot) return true;
    return false;
  }
  function regionOf(x, y) {
    return Math.floor(y / REGION) * rx + Math.floor(x / REGION);
  }
  function computeDynamic() {
    const ws = world.workers, o = world.objects;
    litN = 0;
    for (let i = 0; i < ws.count; i++) {
      if (ws.state[i] === W_NONE || ws.action[i] !== ACT_SMELT) continue;
      const t = ws.actTarget[i];
      if (t < 0 || t >= o.count || o.type[t] !== OBJ_SMELTER || o.variant[t] !== ws.owner[i] || litSlot(t)) continue;
      if (litN === lit.length) { const b = new Int32Array(lit.length * 2); b.set(lit); lit = b; }
      lit[litN++] = t;
    }
    dynKey.fill(0);
    for (let k = 0; k < o.count; k++) {
      const t = o.type[k];
      if (t === OBJ_SITE) {
        const kind = o.kind[k];
        const name = siteModel(kind, siteGot(k), COST_SUM[kind] || 0);
        const r = regionOf(o.x[k], o.y[k]);
        dynKey[r] = (Math.imul(dynKey[r], 31) + k * 8 + name.charCodeAt(name.length - 1)) | 0;
      } else if (t === OBJ_SMELTER && litSlot(k)) {
        const r = regionOf(o.x[k], o.y[k]);
        dynKey[r] = (Math.imul(dynKey[r], 31) + k * 8 + 7) | 0;
      }
    }
  }

  /** Rebuilds regions whose chunks changed. Cheap: a region is a few hundred tile reads. */
  function update(stats) {
    if (frames++ % DYNAMIC_EVERY === 0) computeDynamic();
    for (let r = 0; r < n; r++) {
      const s = versionSum(r);
      const same = s === builtSum[r] && dynKey[r] === dynBuilt[r];
      if (fogged) {
        const sv = sightSum(r);
        if (same && sv === builtSight[r]) continue;
        builtSight[r] = sv;
        const vh = visHash(r);
        if (same && vh === builtVis[r]) continue;
        builtVis[r] = vh;
      } else if (same) continue;
      buildRegion(r);
      builtSum[r] = s;
      dynBuilt[r] = dynKey[r];
      stats.objectRebuilds++;
    }
  }

  /** view: the frame's view (renderer.js), or nothing for the surface view. */
  function draw(cam, stats, view = null) {
    boxes.begin(cam, view);
    const e = cam.eye;
    const plane = view && view.variant === 1 ? view.plane : null;
    for (let r = 0; r < n; r++) {
      if (batches[r].count === 0) continue;
      const x0 = (r % rx) * REGION - MARGIN, y0 = Math.floor(r / rx) * REGION - MARGIN;
      const x1 = x0 + REGION + 2 * MARGIN, y1 = y0 + REGION + 2 * MARGIN;
      if (!boxVisible(cam.planes, x0, y0, 0, x1, y1, maxZ[r])) continue;
      if (boxDistance(e[0], e[1], e[2], x0, y0, 0, x1, y1, maxZ[r]) > cam.fogEnd) continue;
      if (plane && (plane[0] >= 0 ? plane[0] * x0 : plane[0] * x1) + (plane[1] >= 0 ? plane[1] * y0 : plane[1] * y1) > plane[3]) continue;
      boxes.draw(batches[r], stats);
    }
  }

  return {
    update, draw, boxes,
    get ready() { for (let r = 0; r < n; r++) if (builtSum[r] !== versionSum(r)) return false; return true; },
  };
}
