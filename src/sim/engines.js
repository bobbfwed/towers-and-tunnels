// Siege weapons (milestone 5b; the owner's words: "Direction (with broad and fine adjustments)
// and distance ... Every siege weapon has a random amount of strength ... a runner from the
// castle is who carries orders for how strongly to shoot ... it will likely take several tries of
// runners giving strength and angle adjustments until the castle starts getting hit. And each
// siege weapon requires different settings to actually make shots land.").
//
// A weapon (ENGINES: catapult, trebuchet) belongs to a player and stands on one tile. It is first
// a site, assembled from loads like a hut (Assemble siege weapon, directives.js), then ready. When
// its assembly is finished it draws its own character from the world's generator: a strength
// factor and an angle error, which never change and are never shown to the interface. Its three
// settings (a compass direction, degrees left or right of it, a strength) start as the direction
// its first builder faced, 0 degrees and STRENGTH_START, and change only when a runner arrives
// (Carry orders). It holds plain shot and fire pots, up to ENGINE_AMMO_MAX each (Supply weapon).
//
// Firing (stepEngines, every tick after the workers): a ready weapon fires when it has its full
// crew (workers whose Fire step made them its crew: workers.crewOf), ammunition for a shot (fire
// pots first) and its reload time has passed. Each shot wears it by one; at its last shot it
// breaks (is removed).
//
// A shot (stepShots): aimed at angle = direction * 45 + degrees + the weapon's angle error + this
// shot's scatter in degrees (0 = north, clockwise; sines from the SINE table), over a distance of
// rangeMin + (rangeMax - rangeMin) * strength / 100 tiles, times the weapon's strength factor,
// times this shot's scatter in distance. Scatter is drawn from the world's generator, evenly within
// the kind's limits (rules.noScatter = 1 switches it off, for tests). The shot starts
// SHOT_START_LEVELS levels above the weapon's ground cell and moves each tick along its line,
// taking SHOT_EXTRA_TICKS + (distance in tiles) ticks (its span) to cover the distance; its height
// is start + 4 * H * t * (span - t) / span^2 (H = distance / archDiv), which goes on falling past
// the span. Each tick the way from where it was to where it is now is looked at in steps of at most
// a cell: the first solid cell it enters (ground, a castle piece) is where it hits, and it blasts
// there (blast.js) with the weapon's crater radius (more for a fire pot). The castle piece whose cell
// it hit takes the weapon's pieceHit (times the ammunition's pieceHitPct, twice for wood) instead of
// the blast's damage: several times more (balance of 2026-12-04). The weapon remembers where and
// when its last shot landed. A shot that leaves the map is gone.
//
// Whole numbers only (positions in 1/SHOT_FP of a tile); a tick creates nothing (the stores grow,
// rarely, when more weapons or shots exist than ever before).

import {
  LEVELS, MATERIALS, RESOURCES, ENGINES, AMMUNITION, AMMO_SHOT, AMMO_FIREPOT, ENGINE_AMMO_MAX,
  STRENGTH_START, ENGINE_FACTOR_MIN, ENGINE_FACTOR_MAX, ENGINE_ERROR_MAX, SHOT_FP,
  SHOT_START_LEVELS, SHOT_EXTRA_TICKS, SHOT_TICKS_MAX, SINE, W_NONE, RES_SHOT, RES_FIREPOT,
  EV_ENGINE_READY, EV_ENGINE_FIRED, WHY_NONE, WHY_WORN,
} from './constants.js';
import { rngRange } from './rng.js';
import { logEvent } from './events.js';
import { blast } from './blast.js';
import {
  ENGINE_NONE, ENGINE_SITE, ENGINE_READY, SHOT_FLYING, takeEngineSlot, takeShotSlot,
  releaseShot, removeEngine,
} from './engine-store.js';

const RES_COUNT = RESOURCES.length;
const ENGINE_COST = new Uint16Array(ENGINES.length * RES_COUNT);
ENGINES.forEach((k, n) => { for (let r = 0; r < RES_COUNT; r++) ENGINE_COST[n * RES_COUNT + r] = k.cost[r] || 0; });
export const ENGINE_CREW = Uint8Array.from(ENGINES, (k) => k.crew);
export const ENGINE_AMMO = Uint8Array.from(ENGINES, (k) => k.ammo);
export const ENGINE_SHOTS = Uint16Array.from(ENGINES, (k) => k.shots);
const RANGE_MIN = Uint16Array.from(ENGINES, (k) => k.rangeMin);
const RANGE_MAX = Uint16Array.from(ENGINES, (k) => k.rangeMax);
const CRATER = Uint8Array.from(ENGINES, (k) => k.crater);
const SCATTER_DEG = Uint8Array.from(ENGINES, (k) => k.scatterDeg);
const SCATTER_PM = Uint16Array.from(ENGINES, (k) => k.scatterPermille);
const RELOAD = Uint16Array.from(ENGINES, (k) => k.reload);
const ARCH_DIV = Uint8Array.from(ENGINES, (k) => k.archDiv);
const AMMO_CRATER = Uint8Array.from(AMMUNITION, (a) => a.crater);
// Balance of 2026-12-04: what a shot does to the piece it hits directly (stone; see blast.js).
const PIECE_HIT = Uint16Array.from(ENGINES, (k) => k.pieceHit);
const AMMO_HIT_PCT = Uint16Array.from(AMMUNITION, (a) => a.pieceHitPct);
const SOLID = Uint8Array.from({ length: 256 }, (_, m) => (m < MATERIALS.length && MATERIALS[m].solid ? 1 : 0));
const FP_SHIFT = 8; // log2(SHOT_FP)
const SIN = Int16Array.from(SINE);

/** Units of resource `res` a weapon of kind `kind` costs. */
export function engineCost(kind, res) {
  return ENGINE_COST[kind * RES_COUNT + res];
}

/** Does site e still need units of resource `res`? */
export function engineNeeds(world, e, res) {
  const en = world.engines;
  return en.state[e] === ENGINE_SITE && en.got[e * RES_COUNT + res] < ENGINE_COST[en.kind[e] * RES_COUNT + res];
}

/**
 * Founds a site of a weapon of kind `kind` for player `owner` on tile (x, y); its settings start
 * as direction `dir`, 0 degrees, strength STRENGTH_START. Returns the slot, or -1 (outside the map,
 * or a weapon stands there already).
 */
export function addEngineSite(world, kind, owner, x, y, dir) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height || !ENGINES[kind]) return -1;
  const en = world.engines;
  const t = y * world.width + x;
  if (en.atTile[t] !== -1) return -1;
  const e = takeEngineSlot(en);
  en.state[e] = ENGINE_SITE; en.kind[e] = kind; en.owner[e] = owner; en.x[e] = x; en.y[e] = y;
  en.got.fill(0, e * RES_COUNT, (e + 1) * RES_COUNT);
  en.damage[e] = 0;
  en.dir[e] = dir & 7; en.deg[e] = 0; en.strength[e] = STRENGTH_START; en.setTick[e] = world.tick;
  en.factor[e] = 100; en.error[e] = 0;
  en.shot[e] = 0; en.pots[e] = 0; en.shotsLeft[e] = 0; en.reload[e] = 0; en.crew[e] = 0; en.fired[e] = 0;
  en.lastX[e] = -1; en.lastY[e] = -1; en.lastZ[e] = -1; en.lastTick[e] = -1;
  en.atTile[t] = e;
  return e;
}

/**
 * Site e receives up to n units of resource `res` (as many as it still needs). When it has
 * everything, it is finished (finishEngine). Returns the units it took.
 */
export function deliverToEngine(world, e, res, n) {
  const en = world.engines;
  if (en.state[e] !== ENGINE_SITE) return 0;
  const kind = en.kind[e], k = e * RES_COUNT;
  const need = ENGINE_COST[kind * RES_COUNT + res] - en.got[k + res];
  const take = need < n ? need : n;
  if (take <= 0) return 0;
  en.got[k + res] += take;
  for (let r = 0; r < RES_COUNT; r++) if (en.got[k + r] < ENGINE_COST[kind * RES_COUNT + r]) return take;
  finishEngine(world, e);
  return take;
}

/**
 * Site e is finished: it is ready, with full shots, and draws its secret character from the
 * world's generator (strength factor ENGINE_FACTOR_MIN..MAX percent, angle error within
 * ENGINE_ERROR_MAX degrees either way).
 */
export function finishEngine(world, e) {
  const en = world.engines;
  en.state[e] = ENGINE_READY;
  en.got.fill(0, e * RES_COUNT, (e + 1) * RES_COUNT);
  en.factor[e] = rngRange(world.rng, ENGINE_FACTOR_MIN, ENGINE_FACTOR_MAX);
  en.error[e] = rngRange(world.rng, -ENGINE_ERROR_MAX, ENGINE_ERROR_MAX);
  en.shotsLeft[e] = ENGINE_SHOTS[en.kind[e]];
  en.reload[e] = 0;
  logEvent(world, EV_ENGINE_READY, WHY_NONE, -1, en.owner[e], en.x[e], en.y[e], e, en.kind[e]);
}

/** A runner has arrived: weapon e's three settings become these. */
export function setEngineOrders(world, e, dir, deg, strength) {
  const en = world.engines;
  en.dir[e] = dir & 7; en.deg[e] = deg; en.strength[e] = strength;
  en.setTick[e] = world.tick;
}

/** Room in weapon e for ammunition carried as resource `res` (RES_SHOT or RES_FIREPOT), else 0. */
export function ammoRoom(world, e, res) {
  const en = world.engines;
  if (en.state[e] !== ENGINE_READY) return 0;
  if (res === RES_SHOT) return ENGINE_AMMO_MAX - en.shot[e];
  if (res === RES_FIREPOT) return ENGINE_AMMO_MAX - en.pots[e];
  return 0;
}

/** Weapon e takes up to n units of ammunition `res`. Returns the units taken. */
export function supplyEngine(world, e, res, n) {
  const room = ammoRoom(world, e, res);
  const take = room < n ? room : n;
  if (take <= 0) return 0;
  if (res === RES_SHOT) world.engines.shot[e] += take;
  else world.engines.pots[e] += take;
  return take;
}

/** Has weapon e ammunition for a shot? */
export function engineArmed(world, e) {
  const en = world.engines, per = ENGINE_AMMO[en.kind[e]];
  return en.pots[e] >= per || en.shot[e] >= per;
}

// ---------------------------------------------------------------------------------------------
// Firing
// ---------------------------------------------------------------------------------------------

/**
 * One tick of the weapons, after the workers: the crews are counted, reload times run down, and
 * every ready weapon with its full crew, ammunition for a shot and no reload left fires.
 */
export function stepEngines(world) {
  const en = world.engines;
  if (en.count === 0) return;
  for (let e = 0; e < en.count; e++) en.crew[e] = 0;
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    const c = ws.crewOf[i];
    if (c >= 0 && ws.state[i] !== W_NONE && c < en.count && en.state[c] === ENGINE_READY) en.crew[c]++;
  }
  // en.count can shrink during the loop (a weapon breaks at its last shot).
  for (let e = 0; e < en.count; e++) {
    if (en.state[e] !== ENGINE_READY) continue;
    if (en.reload[e] > 0) { en.reload[e]--; if (en.reload[e] > 0) continue; }
    if (en.crew[e] < ENGINE_CREW[en.kind[e]] || !engineArmed(world, e)) continue;
    fire(world, e);
  }
}

/** Weapon e fires one shot: fire pots first. Its crew count it; at its last shot it breaks. */
function fire(world, e) {
  const en = world.engines, kind = en.kind[e], per = ENGINE_AMMO[kind];
  let ammo;
  if (en.pots[e] >= per) { ammo = AMMO_FIREPOT; en.pots[e] -= per; } else { ammo = AMMO_SHOT; en.shot[e] -= per; }
  launchShot(world, e, ammo);
  logEvent(world, EV_ENGINE_FIRED, WHY_NONE, -1, en.owner[e], en.x[e], en.y[e], e, kind);
  en.reload[e] = RELOAD[kind];
  if (en.fired[e] < 65535) en.fired[e]++;
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) if (ws.crewOf[i] === e && ws.crewShots[i] < 65535) ws.crewShots[i]++;
  en.shotsLeft[e]--;
  if (en.shotsLeft[e] === 0) removeEngine(world, e, WHY_WORN); // worn out: it breaks
}

/** Puts a shot from weapon e in the air, aimed by its settings, its character and the scatter. */
function launchShot(world, e, ammo) {
  const en = world.engines, sh = world.shots, kind = en.kind[e];
  let scDeg = 0, scPm = 0;
  if (!(world.rules.noScatter > 0)) {
    scDeg = rngRange(world.rng, -SCATTER_DEG[kind], SCATTER_DEG[kind]);
    scPm = rngRange(world.rng, -SCATTER_PM[kind], SCATTER_PM[kind]);
  }
  const angle = (((en.dir[e] * 45 + en.deg[e] + en.error[e] + scDeg) % 360) + 360) % 360;
  // The distance in 1/SHOT_FP tile: (min + (max - min) * strength / 100) * factor / 100 *
  // (1000 + scatter) / 1000, all in one exact whole-number expression.
  const lo = RANGE_MIN[kind], hi = RANGE_MAX[kind];
  const base = lo * SHOT_FP * 100 + (hi - lo) * SHOT_FP * en.strength[e];
  const dist = Math.floor((base * en.factor[e] * (1000 + scPm)) / 10000000);
  const s = takeShotSlot(sh);
  const tile = en.y[e] * world.width + en.x[e];
  sh.state[s] = SHOT_FLYING;
  sh.owner[s] = en.owner[e];
  sh.engine[s] = e; sh.engineGen[s] = en.gen[e];
  sh.ammo[s] = ammo;
  sh.radius[s] = CRATER[kind] + AMMO_CRATER[ammo];
  sh.hit[s] = ((PIECE_HIT[kind] * AMMO_HIT_PCT[ammo]) / 100) | 0;
  sh.x0[s] = en.x[e] * SHOT_FP + (SHOT_FP >> 1);
  sh.y0[s] = en.y[e] * SHOT_FP + (SHOT_FP >> 1);
  sh.z0[s] = (world.top[tile] + SHOT_START_LEVELS) * SHOT_FP;
  sh.sin[s] = SIN[angle];
  sh.cos[s] = SIN[(angle + 90) % 360];
  sh.dist[s] = dist;
  sh.span[s] = SHOT_EXTRA_TICKS + (dist >> FP_SHIFT);
  sh.arch[s] = Math.floor(dist / ARCH_DIV[kind]);
  sh.t[s] = 0;
  sh.x[s] = sh.px[s] = sh.x0[s];
  sh.y[s] = sh.py[s] = sh.y0[s];
  sh.z[s] = sh.pz[s] = sh.z0[s];
}

/** Where shot s is at tick t of its flight: sets shotX, shotY, shotZ (1/SHOT_FP). */
let shotX = 0, shotY = 0, shotZ = 0;
function shotAt(sh, s, t) {
  const span = sh.span[s], dist = sh.dist[s];
  shotX = sh.x0[s] + Math.floor((dist * sh.sin[s] * t) / (1024 * span));
  shotY = sh.y0[s] + Math.floor((-dist * sh.cos[s] * t) / (1024 * span));
  shotZ = sh.z0[s] + Math.floor((4 * sh.arch[s] * t * (span - t)) / (span * span));
}

/**
 * One tick of the shots in flight: each moves one tick along its arch, looking at every cell on
 * the way; the first solid one is where it hits.
 */
export function stepShots(world) {
  const sh = world.shots;
  if (sh.count === 0) return;
  const width = world.width, height = world.height, cells = world.cells;
  // sh.count can shrink during the loop (a shot lands).
  for (let s = 0; s < sh.count; s++) {
    if (sh.state[s] !== SHOT_FLYING) continue;
    const t = sh.t[s] + 1;
    shotAt(sh, s, t);
    const ox = sh.x[s], oy = sh.y[s], oz = sh.z[s];
    const nx = shotX, ny = shotY, nz = shotZ;
    // Steps of at most one cell each way, so nothing solid is jumped over.
    const ax = nx > ox ? nx - ox : ox - nx, ay = ny > oy ? ny - oy : oy - ny, az = nz > oz ? nz - oz : oz - nz;
    const most = ax > ay ? (ax > az ? ax : az) : (ay > az ? ay : az);
    let n = (most + SHOT_FP - 1) >> FP_SHIFT;
    if (n < 1) n = 1;
    let done = false;
    for (let k = 1; k <= n; k++) {
      const qx = ox + Math.floor(((nx - ox) * k) / n);
      const qy = oy + Math.floor(((ny - oy) * k) / n);
      const qz = oz + Math.floor(((nz - oz) * k) / n);
      const cx = qx >> FP_SHIFT, cy = qy >> FP_SHIFT, cz = qz >> FP_SHIFT;
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) { releaseShot(sh, s); done = true; break; }
      if (cz >= LEVELS) continue;
      if (cz <= 0 || SOLID[cells[(cy * width + cx) * LEVELS + cz]] === 1) {
        land(world, s, cx, cy, cz > 0 ? cz : 0);
        done = true;
        break;
      }
    }
    if (done) continue;
    sh.px[s] = ox; sh.py[s] = oy; sh.pz[s] = oz;
    sh.x[s] = nx; sh.y[s] = ny; sh.z[s] = nz;
    sh.t[s] = t;
    if (t >= SHOT_TICKS_MAX) releaseShot(sh, s);
  }
}

/** Shot s hits cell (x, y, z): its weapon (if still there) remembers it, and it blasts there. */
function land(world, s, x, y, z) {
  const sh = world.shots, en = world.engines;
  const e = sh.engine[s];
  if (e < en.count && en.state[e] !== ENGINE_NONE && en.gen[e] === sh.engineGen[s]) {
    en.lastX[e] = x; en.lastY[e] = y; en.lastZ[e] = z; en.lastTick[e] = world.tick;
  }
  const radius = sh.radius[s], hit = sh.hit[s];
  releaseShot(sh, s);
  blast(world, x, y, z, radius, hit);
}

/**
 * For the drawing code (and roster.js): where shot s is to be drawn, as fractions of a tile, `alpha`
 * of the way from its place a tick ago to its place now. out[0] east, out[1] south, out[2] height
 * in levels. Returns out. The only fractions here: read for drawing, never fed back.
 */
export function shotPosition(world, s, alpha, out) {
  const sh = world.shots;
  out[0] = (sh.px[s] + (sh.x[s] - sh.px[s]) * alpha) / SHOT_FP;
  out[1] = (sh.py[s] + (sh.y[s] - sh.py[s]) * alpha) / SHOT_FP;
  out[2] = (sh.pz[s] + (sh.z[s] - sh.pz[s]) * alpha) / SHOT_FP;
  return out;
}
