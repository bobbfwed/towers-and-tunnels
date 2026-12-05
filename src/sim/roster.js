// Reads for the interface: counts for the scroll shelf and the roster, what one worker is doing,
// and a copy of the world for the path preview. Pure reads; the counting functions write into
// arrays the caller made once (createRoster, or an Int32Array of LISTS * MAX_STEPS), so calling
// them every frame creates nothing.
//
// Counted per player:
//   followers[slot], stuck[slot]  live workers on the scroll in world.scrolls[slot], and how
//                                 many of them are marked stuck (stuck timer running)
//   idle      waiting at home with nothing to do
//   homeward  on their way home with nothing to do (list finished, or no scroll)
//   halted    halted by the quick order (whatever else they are)
//   onCustom  following a custom (one-off) scroll
//   stuckTotal all of the player's workers marked stuck
//   raw       workers with no brain at all (SCROLL_RAW: the page's test crowds)
//   workers   all of the player's live workers
//   fighters  (milestone 5a) workers holding a spear or a sword
//   fighting  (milestone 5a) workers fighting now (striking or walking toward a foe)
//   want[slot]  (jobs and rounds) the scroll's wanted number of workers, -1: not managed
//   walkingHome (jobs and rounds) workers walking home for any reason (end of round, gave up,
//             ordered, new job, a Go home step, no job), unloading on arrival included
//   retrying  (jobs and rounds) workers at home waiting to try their round again
//   archers   (0.1.01) workers inside their keep (Shoot from the keep)

import {
  W_NONE, MAX_STEPS, LEVELS, RESOURCES, BUILDINGS, OBJ_SITE, TOOL_NONE, TOOL_TIERS,
  WORKER_HEALTH, WEAPON_HANDS, HAND_WEAPONS, KEEP_HOLD_TICKS, BEATEN_NONE, ENGINES, SHOT_FP,
  DIR_DX, DIR_DY, ARCHERS_MAX, ARCHER_EVENTS_MAX, WALK_TICKS, WALK_TICKS_DIAGONAL, EVENT_LOG_MAX,
  EVENT_KINDS, REASONS,
} from './constants.js';
import { keepArcherSlots } from './archers.js';
import { paceOffset } from './step.js';
import { ENGINE_NONE, ENGINE_READY, SHOT_NONE } from './engine-store.js';
import { cloneWorld } from './world.js';
import {
  createWorkers, workerHandle, workerFromHandle, SCROLL_RAW, HOME_ORDER, SEEK_NONE, SEEK_CELL,
  FIGHT_NONE, NO_FOE, HOME_NONE, HOME_RETRY, HOME_GO_STEP, trailAt,
} from './workers.js';
import { workerCapOf, pieceCost } from './pieces.js';

const RES_COUNT = RESOURCES.length;

/** The record fillRoster writes into. Make it once and keep it. */
export function createRoster(slots = 64) {
  return {
    slots: 0, // how many entries of followers/stuck/want are valid (world.scrolls.length)
    followers: new Int32Array(slots),
    stuck: new Int32Array(slots),
    want: new Int32Array(slots),
    idle: 0, homeward: 0, halted: 0, onCustom: 0, stuckTotal: 0, raw: 0, workers: 0,
    fighters: 0, fighting: 0, walkingHome: 0, retrying: 0, archers: 0,
  };
}

/**
 * Counts player p's workers into `roster` (from createRoster). Grows its arrays only when there
 * are more scroll slots than ever before. Returns roster.
 */
export function fillRoster(world, p, roster) {
  const scrolls = world.scrolls;
  const n = scrolls.length;
  if (roster.followers.length < n || !roster.want || roster.want.length < n) {
    roster.followers = new Int32Array(n * 2);
    roster.stuck = new Int32Array(n * 2);
    roster.want = new Int32Array(n * 2);
  }
  roster.slots = n;
  roster.followers.fill(0);
  roster.stuck.fill(0);
  roster.want.fill(-1);
  for (let s = 0; s < n; s++) if (scrolls[s] !== null) roster.want[s] = scrolls[s].want;
  let idle = 0, homeward = 0, halted = 0, onCustom = 0, stuck = 0, raw = 0, workers = 0;
  let fighters = 0, fighting = 0, walkingHome = 0, retrying = 0, archers = 0;
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== p) continue;
    workers++;
    if (ws.weapon[i] !== WEAPON_HANDS) fighters++;
    if (ws.fight[i] !== FIGHT_NONE) fighting++;
    const isStuck = ws.stuckTimer[i] > 0;
    if (isStuck) stuck++;
    const s = ws.scroll[i];
    if (s >= 0) {
      roster.followers[s]++;
      if (isStuck) roster.stuck[s]++;
      if (scrolls[s].custom) onCustom++;
    } else if (s === SCROLL_RAW) raw++;
    if (ws.idle[i] !== 0) idle++;
    if (ws.homeward[i] !== 0) homeward++;
    if (ws.halted[i] !== 0) halted++;
    if (ws.inKeep[i] !== 0) archers++;
    const why = ws.homeWhy[i];
    if (why === HOME_RETRY) retrying++;
    else if (why !== HOME_NONE) walkingHome++;
  }
  roster.idle = idle; roster.homeward = homeward; roster.halted = halted;
  roster.onCustom = onCustom; roster.stuckTotal = stuck; roster.raw = raw; roster.workers = workers;
  roster.fighters = fighters; roster.fighting = fighting;
  roster.walkingHome = walkingHome; roster.retrying = retrying;
  roster.archers = archers;
  return roster;
}

/**
 * For the scroll in `slot`: the number of followers on each step of each list, into `out`
 * (Int32Array of LISTS * MAX_STEPS, entry list * MAX_STEPS + step). Followers walking home (for
 * any reason) or waiting at home before trying again are not on any step. Returns out.
 */
export function scrollStepCounts(world, slot, out) {
  out.fill(0);
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.scroll[i] !== slot) continue;
    if (ws.idle[i] !== 0 || ws.homeward[i] !== 0 || (ws.homeWhy[i] !== HOME_NONE && ws.homeWhy[i] !== HOME_GO_STEP)) continue;
    const k = ws.step[i];
    if (k < MAX_STEPS) out[ws.list[i] * MAX_STEPS + k]++;
  }
  return out;
}

/** A record for workerInfo. Make it once and keep it. */
export function createWorkerInfo() {
  return {
    handle: 0, owner: 0, scrollSlot: -1, scrollId: -1, list: 0, step: 0, loadRes: 0,
    loadAmount: 0, action: 0, stuck: false, idle: false, homeward: false, halted: false,
    pacing: false, goingHome: false, raw: false,
    toolKind: -1, toolTier: 0, toolUses: 0, toolDurability: 0,
    health: 0, healthMax: WORKER_HEALTH, weapon: WEAPON_HANDS, weaponBlows: 0, weaponFull: 0,
    fighter: false, fight: FIGHT_NONE, foe: NO_FOE, foeSlot: -1,
    homeWhy: HOME_NONE, walkingHome: false, trailLength: 0,
    inKeep: false, keepCastle: -1, pace: WALK_TICKS, paceDiagonal: WALK_TICKS_DIAGONAL,
    troubleKind: 0, troubleWhy: 0, troubleText: '', troubleX: -1, troubleY: -1, troubleTick: -1,
  };
}

/**
 * What worker i is doing, into `out` (from createWorkerInfo). Returns out, or null for a free
 * slot. scrollId is the player's id of its scroll (-1 for none); goingHome is the quick order.
 */
export function workerInfo(world, i, out) {
  const ws = world.workers;
  if (i < 0 || i >= ws.count || ws.state[i] === W_NONE) return null;
  const s = ws.scroll[i];
  out.handle = workerHandle(world, i);
  out.owner = ws.owner[i];
  out.scrollSlot = s >= 0 ? s : -1;
  out.scrollId = s >= 0 ? world.scrolls[s].id : -1;
  out.list = ws.list[i];
  out.step = ws.step[i];
  out.loadRes = ws.loadRes[i];
  out.loadAmount = ws.loadAmount[i];
  out.action = ws.action[i];
  out.stuck = ws.stuckTimer[i] > 0;
  out.idle = ws.idle[i] !== 0;
  out.homeward = ws.homeward[i] !== 0;
  out.halted = ws.halted[i] !== 0;
  out.pacing = ws.pacing[i] !== 0;
  out.goingHome = ws.homing[i] === HOME_ORDER;
  out.raw = s === SCROLL_RAW;
  // Its tool: toolKind -1 for none (else TOOL_AXE or TOOL_SHOVEL), the tier, uses left, and how
  // many uses a new one of that tier has.
  const kind = ws.toolKind[i];
  out.toolKind = kind === TOOL_NONE ? -1 : kind;
  out.toolTier = kind === TOOL_NONE ? 0 : ws.toolTier[i];
  out.toolUses = kind === TOOL_NONE ? 0 : ws.toolUses[i];
  out.toolDurability = kind === TOOL_NONE ? 0 : TOOL_TIERS[ws.toolTier[i]].durability;
  // Milestone 5a: health (of healthMax), the hand weapon (WEAPON_HANDS for none), its blows left
  // and how many a new one has, whether it is a fighter (holds a spear or a sword), what it does
  // about its foe (FIGHT_NONE, FIGHT_STRIKE, FIGHT_CHASE) and the foe: its handle (NO_FOE for
  // none) and its slot (-1 when none or dead).
  out.health = ws.health[i];
  out.healthMax = WORKER_HEALTH;
  out.weapon = ws.weapon[i];
  out.weaponBlows = ws.weaponBlows[i];
  out.weaponFull = HAND_WEAPONS[ws.weapon[i]].blows;
  out.fighter = ws.weapon[i] !== WEAPON_HANDS;
  out.fight = ws.fight[i];
  out.foe = ws.foe[i];
  out.foeSlot = ws.foe[i] === NO_FOE ? -1 : workerFromHandle(world, ws.foe[i]);
  // Jobs and rounds: why it walks home (HOME_*: HOME_ROUND end of round, HOME_GAVE_UP gave up,
  // HOME_ORDERED the quick order, HOME_NEW_JOB given a scroll away from home, HOME_GO_STEP a Go
  // home step, HOME_JOBLESS no job; HOME_RETRY: at home, waiting to try again; HOME_NONE: none),
  // whether it is walking home now (any of those but HOME_RETRY), and how many steps its trail
  // holds (read the tiles with trailTiles).
  out.homeWhy = ws.homeWhy[i];
  out.walkingHome = out.homeWhy !== HOME_NONE && out.homeWhy !== HOME_RETRY;
  out.trailLength = ws.trailLen[i];
  // 0.1.01: inside its keep (Shoot from the keep): off the map, not to be drawn or picked; its
  // x, y, z are the keep's top centre. keepCastle: the index in world.castles, -1 when not inside.
  out.inKeep = ws.inKeep[i] !== 0;
  out.keepCastle = ws.inKeep[i] - 1;
  // 0.1.01: its own walking pace (rules.paceSpread): ticks a step to a side neighbour and a
  // diagonal step take, for the speed of the walking animation.
  const off = paceOffset(world, i);
  out.pace = Math.max(1, WALK_TICKS + off);
  out.paceDiagonal = Math.max(1, WALK_TICKS_DIAGONAL + off);
  // 0.1.01, the event log: its last trouble (a step that ended without doing anything, or a round
  // given up): kind (EV_STEP_END, EV_GAVE_UP; 0 none yet), why (WHY_*) and its sentence, the tile
  // and the tick, for the selection line.
  out.troubleKind = ws.troubleKind[i];
  out.troubleWhy = ws.troubleWhy[i];
  out.troubleText = REASONS[ws.troubleWhy[i]] ? REASONS[ws.troubleWhy[i]].text : '';
  const at = ws.troubleAt[i];
  out.troubleX = at < 0 ? -1 : at % world.width;
  out.troubleY = at < 0 ? -1 : (at / world.width) | 0;
  out.troubleTick = ws.troubleTick[i];
  return out;
}

/**
 * The tiles of worker i's trail in order, for the path preview and the way home: into `out` (an
 * Int32Array of at least TRAIL_MAX + 1 entries; make it once), tile indices y * width + x, from
 * the tile where its remembered walk begins (home, unless steps were forgotten) to the tile it
 * stands on now (the last entry). Returns how many were written (trail length + 1), 0 for a free
 * slot. Creates nothing.
 */
export function trailTiles(world, i, out) {
  const ws = world.workers;
  if (i < 0 || i >= ws.count || ws.state[i] === W_NONE) return 0;
  const len = ws.trailLen[i], width = world.width;
  let x = ws.x[i], y = ws.y[i];
  out[len] = y * width + x;
  for (let k = len - 1; k >= 0; k--) {
    const d = trailAt(ws, i, k);
    x -= DIR_DX[d]; y -= DIR_DY[d];
    out[k] = y * width + x;
  }
  return len + 1;
}

/**
 * What worker i is walking toward now, having noticed it in the area around it, into `out`
 * ({ kind, x, y, z }: kind SEEK_OBJECT, SEEK_CELL, SEEK_STORE, or (milestone 4) SEEK_PIECE or
 * SEEK_RUIN, whose x, y are the footprint tile nearest to the worker; for a cell its level, for
 * anything else the level above the top of its tile's column). Returns out, or null when
 * it is walking toward nothing (or the slot is free).
 */
export function sensedTarget(world, i, out) {
  const ws = world.workers;
  if (i < 0 || i >= ws.count || ws.state[i] === W_NONE || ws.seekKind[i] === SEEK_NONE) return null;
  const at = ws.seekAt[i];
  out.kind = ws.seekKind[i];
  if (out.kind === SEEK_CELL) {
    const column = (at / LEVELS) | 0;
    out.z = at - column * LEVELS;
    out.y = (column / world.width) | 0;
    out.x = column - out.y * world.width;
  } else {
    out.y = (at / world.width) | 0;
    out.x = at - out.y * world.width;
    out.z = world.top[at] + 1;
  }
  return out;
}

/**
 * Player p's buildings and building sites, into the array `out` (its records are reused; new
 * ones are made only when there are more buildings than before). Each record:
 * { slot, kind (index in BUILDINGS), type (object type), x, y, finished,
 *   got: Int32Array (units delivered, by resource), missing: Int32Array (still needed) }.
 * For a finished building got and missing are all 0. Returns out, its length set to the count.
 */
export function listBuildings(world, p, out = []) {
  const objects = world.objects;
  let n = 0;
  for (let k = 0; k < objects.count; k++) {
    const type = objects.type[k];
    if (type < OBJ_SITE || objects.variant[k] !== p) continue;
    let rec = out[n];
    if (!rec) {
      rec = { slot: 0, kind: 0, type: 0, x: 0, y: 0, finished: false,
        got: new Int32Array(RES_COUNT), missing: new Int32Array(RES_COUNT) };
      out[n] = rec;
    }
    const kind = objects.kind[k];
    rec.slot = k; rec.kind = kind; rec.type = type; rec.x = objects.x[k]; rec.y = objects.y[k];
    rec.finished = type !== OBJ_SITE;
    for (let r = 0; r < RES_COUNT; r++) {
      const got = rec.finished ? 0 : objects.got[k * RES_COUNT + r];
      const cost = rec.finished ? 0 : BUILDINGS[kind].cost[r] || 0;
      rec.got[r] = got;
      rec.missing[r] = cost > got ? cost - got : 0;
    }
    n++;
  }
  out.length = n;
  return out;
}

/**
 * A copy of the world for the interface's path preview: everything (ground, objects, scrolls,
 * stock, what is known) but no workers, spawning off and recording off. The interface puts one
 * ghost worker in (spawnWorker, then a createScroll and assign command on the copy) and steps
 * the copy; nothing it does there reaches the real world.
 */
export function cloneForPreview(world) {
  const copy = cloneWorld(world);
  copy.workers = createWorkers();
  copy.rules.workerCap = 0;
  copy.rules.keepWorkers = 0; // 0.1.01: no free workers from the keeps in the copy either
  copy.recording = false;
  copy.commandLog = [];
  // No sight rebuilds in the copy (milestone 6): the preview needs none, and they would cost.
  copy.sightOn = false;
  // Every follower count belongs to workers the copy does not have.
  for (const rec of copy.scrolls) if (rec !== null) rec.followers = 0;
  return copy;
}


// ---------------------------------------------------------------------------------------------
// Castles, pieces and ruins (milestone 4)
//
// The pieces are read straight from world.pieces (piece-store.js): for slot s < pieces.count with
// state[s] !== P_NONE: kind (index in PIECES), owner, the box (x, y, z: lowest north-west corner;
// sx east-west, sy north-south, sz levels), material (RES_WOOD or RES_STONE), health, full (its
// normal full health), state (P_STANDING or P_FALLING), and for a falling piece fallen (levels so
// far) and drop (levels dropped in the last tick, 0 or 1: draw it gliding from z + drop down to
// z). A standing piece's cells hold WALL_WOOD, WALL_STONE or DOOR (isPieceMaterial in pieces.js);
// the ground mesher must leave them out. pieces.count only grows when more pieces exist than ever.
// ---------------------------------------------------------------------------------------------

/** A record for castleInfo. Make it once and keep it. */
export function createCastleInfo() {
  return {
    owner: 0, keep: -1, door: -1, workerCap: 0, fallen: false, fallenTick: -1, keepStone: 0,
    hold: 0, holdTicks: KEEP_HOLD_TICKS, taken: false, takenTick: -1, takenBy: -1,
    beaten: false, beatenTick: -1, beatenHow: BEATEN_NONE,
    archers: 0, archersMax: ARCHERS_MAX, archerSlots: new Int32Array(ARCHERS_MAX),
    archerHandles: new Int32Array(ARCHERS_MAX),
  };
}

/**
 * Castle k (index in world.castles), into out (from createCastleInfo): its owner, the piece slots
 * of its keep and its door (-1: none standing), its worker cap now, whether its keep has fallen
 * (and the tick it fell, -1 if not), and the stone its keep has been given. Milestone 5a: `hold`,
 * the ticks enemy fighters have held its keep so far (0 when nobody does; it is taken at
 * holdTicks: a warning and a countdown), whether it was taken (the tick, by which player), and
 * whether it is beaten (the tick; beatenHow BEATEN_FALLEN or BEATEN_TAKEN). 0.1.01: `archers`, how
 * many of its keep archers are inside (of archersMax; while any are, the keep cannot be taken), and
 * their worker slots and handles in the order they went in (archerSlots, archerHandles: the first
 * `archers` entries; the first is the next a direct siege hit fells). Returns out, or null for no
 * such castle.
 */
export function castleInfo(world, k, out) {
  const c = world.castles[k];
  if (!c) return null;
  out.owner = c.owner;
  out.keep = c.keep === undefined ? -1 : c.keep;
  out.door = c.door === undefined ? -1 : c.door;
  out.workerCap = workerCapOf(world, c);
  out.fallenTick = c.fallen === undefined ? -1 : c.fallen;
  out.fallen = out.fallenTick >= 0;
  out.keepStone = c.keepStone | 0;
  out.hold = c.hold | 0;
  out.holdTicks = KEEP_HOLD_TICKS;
  out.takenTick = c.taken === undefined ? -1 : c.taken;
  out.taken = out.takenTick >= 0;
  out.takenBy = c.takenBy === undefined ? -1 : c.takenBy;
  out.beatenTick = c.beaten === undefined ? -1 : c.beaten;
  out.beaten = out.beatenTick >= 0;
  out.beatenHow = c.beatenHow | 0;
  if (!out.archerSlots) { out.archerSlots = new Int32Array(ARCHERS_MAX); out.archerHandles = new Int32Array(ARCHERS_MAX); }
  out.archersMax = ARCHERS_MAX;
  out.archers = keepArcherSlots(world, k, out.archerSlots);
  for (let n = 0; n < out.archers; n++) out.archerHandles[n] = workerHandle(world, out.archerSlots[n]);
  return out;
}

/**
 * The keep archers' shots since `since` (a count of shots, 0 at the start: keep the `total` this
 * returns and pass it next time), into the array out (records reused; out.length set). Each record:
 * { n (the shot's number), tick, castle (index in world.castles), keep (its piece slot), owner (the
 * archers' player), target (the handle of the worker hit; it may be dead now), x, y, z (where that
 * worker stood: tile and feet level), felled (true: the arrow killed it) }. Only the last
 * ARCHER_EVENTS_MAX shots are kept; older ones are skipped. Returns the total number of shots so far.
 * For effects: an arrow from the keep (its top centre) to the target.
 */
export function archerShotsSince(world, since, out) {
  const a = world.archerShots;
  const total = a.total;
  let from = since > total - ARCHER_EVENTS_MAX ? since : total - ARCHER_EVENTS_MAX;
  if (from < 0) from = 0;
  let n = 0;
  for (let k = from; k < total; k++) {
    const e = k % ARCHER_EVENTS_MAX;
    let rec = out[n];
    if (!rec) { rec = { n: 0, tick: 0, castle: 0, keep: -1, owner: 0, target: 0, x: 0, y: 0, z: 0, felled: false }; out[n] = rec; }
    rec.n = k; rec.tick = a.tick[e]; rec.castle = a.castle[e]; rec.keep = a.keep[e]; rec.owner = a.owner[e];
    rec.target = a.target[e]; rec.x = a.x[e]; rec.y = a.y[e]; rec.z = a.z[e]; rec.felled = a.felled[e] === 1;
    n++;
  }
  out.length = n;
  return total;
}

/** A record for matchInfo. Make it once and keep it. */
export function createMatchInfo() {
  return { over: false, winner: -1, overTick: -1, castlesLeft: 0 };
}

/**
 * The match (milestone 5a), into out (from createMatchInfo): whether it is over, the winner (the
 * player of the one castle left unbeaten; -1 while it runs, or when no castle was left), the tick
 * it ended (-1 while it runs) and how many castles are still unbeaten. Returns out.
 */
export function matchInfo(world, out) {
  const over = world.over;
  out.over = over !== null;
  out.winner = over === null ? -1 : over.winner;
  out.overTick = over === null ? -1 : over.tick;
  let left = 0;
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) if (!(castles[k].beaten >= 0)) left++;
  out.castlesLeft = left;
  return out;
}

/**
 * The ruin records (broken pieces of a castle's starting set that can be rebuilt), into the array
 * out (its records are reused; set to the count). Each record: { slot, kind (index in PIECES),
 * owner, castle (index in world.castles), x, y, z, sx, sy, sz (the box the piece had), got (units
 * of its material delivered), cost (units it needs) }. Player p only, or all with p = -1.
 * Returns out.
 */
export function listRuins(world, p, out = []) {
  const ru = world.ruins;
  let n = 0;
  for (let r = 0; r < ru.count; r++) {
    if (ru.used[r] === 0 || (p >= 0 && ru.owner[r] !== p)) continue;
    let rec = out[n];
    if (!rec) {
      rec = { slot: 0, kind: 0, owner: 0, castle: 0, x: 0, y: 0, z: 0, sx: 0, sy: 0, sz: 0, got: 0, cost: 0 };
      out[n] = rec;
    }
    rec.slot = r; rec.kind = ru.kind[r]; rec.owner = ru.owner[r]; rec.castle = ru.castle[r];
    rec.x = ru.x[r]; rec.y = ru.y[r]; rec.z = ru.z[r];
    rec.sx = ru.sx[r]; rec.sy = ru.sy[r]; rec.sz = ru.sz[r];
    rec.got = ru.got[r]; rec.cost = pieceCost(ru.kind[r]);
    n++;
  }
  out.length = n;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Siege weapons and shots (milestone 5b)
//
// A weapon's secret character (its strength factor and angle error: world.engines.factor and
// .error) is deliberately NOT given here: the player must find it out by watching where the shots
// land. The interface must not read those two arrays either.
// ---------------------------------------------------------------------------------------------

/**
 * Player p's siege weapons and sites (p = -1: everybody's), into the array out (its records are
 * reused; out.length is set). Each record: { slot, kind (index in ENGINES), owner, x, y, z (the
 * level above its tile's ground), ready (false: still a site), dir (0..7), degrees (-22..22),
 * strength (1..100), settingsTick (when the settings last changed: its founding or the last
 * runner), shot, firePots (ammunition held), crew (serving now), crewNeeded, shotsLeft,
 * shotsFull, shotsLeftPct (0..100), health, healthFull, fired (shots fired), lastX, lastY, lastZ,
 * lastTick (the cell its last shot hit, and when; -1 before any), got and missing (Int32Array by
 * resource, for a site; zero for a ready weapon) }. Returns out.
 */
export function listEngines(world, p, out = []) {
  const en = world.engines;
  let n = 0;
  for (let e = 0; e < en.count; e++) {
    if (en.state[e] === ENGINE_NONE || (p >= 0 && en.owner[e] !== p)) continue;
    let rec = out[n];
    if (!rec) {
      rec = {
        slot: 0, kind: 0, owner: 0, x: 0, y: 0, z: 0, ready: false, dir: 0, degrees: 0, strength: 0,
        settingsTick: 0, shot: 0, firePots: 0, crew: 0, crewNeeded: 0, shotsLeft: 0, shotsFull: 0,
        shotsLeftPct: 0, health: 0, healthFull: 0, fired: 0, lastX: -1, lastY: -1, lastZ: -1,
        lastTick: -1, got: new Int32Array(RES_COUNT), missing: new Int32Array(RES_COUNT),
      };
      out[n] = rec;
    }
    const kind = en.kind[e], row = ENGINES[kind], ready = en.state[e] === ENGINE_READY;
    rec.slot = e; rec.kind = kind; rec.owner = en.owner[e]; rec.x = en.x[e]; rec.y = en.y[e];
    rec.z = world.top[en.y[e] * world.width + en.x[e]] + 1;
    rec.ready = ready;
    rec.dir = en.dir[e]; rec.degrees = en.deg[e]; rec.strength = en.strength[e];
    rec.settingsTick = en.setTick[e];
    rec.shot = en.shot[e]; rec.firePots = en.pots[e];
    rec.crew = ready ? en.crew[e] : 0; rec.crewNeeded = row.crew;
    rec.shotsFull = row.shots;
    rec.shotsLeft = ready ? en.shotsLeft[e] : row.shots;
    rec.shotsLeftPct = ((rec.shotsLeft * 100) / row.shots) | 0;
    rec.healthFull = row.health; rec.health = row.health - en.damage[e];
    rec.fired = en.fired[e];
    rec.lastX = en.lastX[e]; rec.lastY = en.lastY[e]; rec.lastZ = en.lastZ[e]; rec.lastTick = en.lastTick[e];
    for (let r = 0; r < RES_COUNT; r++) {
      const got = ready ? 0 : en.got[e * RES_COUNT + r];
      const cost = ready ? 0 : row.cost[r] || 0;
      rec.got[r] = got;
      rec.missing[r] = cost > got ? cost - got : 0;
    }
    n++;
  }
  out.length = n;
  return out;
}

/**
 * The shots in flight, into the array out (records reused; out.length set). Each record:
 * { slot, owner, ammo (index in AMMUNITION), x, y, z } with the place now in tiles and levels
 * (fractions: for drawing only). For a place between two ticks use shotPosition(world, slot,
 * alpha, out) (from engines.js, re-exported here). Returns out.
 */
export function listShots(world, out = []) {
  const sh = world.shots;
  let n = 0;
  for (let s = 0; s < sh.count; s++) {
    if (sh.state[s] === SHOT_NONE) continue;
    let rec = out[n];
    if (!rec) { rec = { slot: 0, owner: 0, ammo: 0, x: 0, y: 0, z: 0 }; out[n] = rec; }
    rec.slot = s; rec.owner = sh.owner[s]; rec.ammo = sh.ammo[s];
    rec.x = sh.x[s] / SHOT_FP; rec.y = sh.y[s] / SHOT_FP; rec.z = sh.z[s] / SHOT_FP;
    n++;
  }
  out.length = n;
  return out;
}

export { shotPosition } from './engines.js';

/**
 * The event log (0.1.01, events.js): the events numbered `since` .. total - 1 (at most the last
 * EVENT_LOG_MAX; older ones are skipped), into the array out (records reused; out.length set).
 * Each record: { n (its number), tick, kind (EV_*), kindText, why (WHY_*), whyText, player,
 * worker (handle, -1 none), slot (-1 none), scroll (id, -1 none), list, step (-1 none), x, y, a, b }
 * (a and b by kind: see events.js). Keep the total it returns and pass it next time.
 */
export function eventsSince(world, since, out = []) {
  const log = world.events;
  const total = log.total;
  let from = since > total - EVENT_LOG_MAX ? since : total - EVENT_LOG_MAX;
  if (from < 0) from = 0;
  let n = 0;
  for (let k = from; k < total; k++) {
    const e = k % EVENT_LOG_MAX;
    let rec = out[n];
    if (!rec) {
      rec = { n: 0, tick: 0, kind: 0, kindText: '', why: 0, whyText: '', player: 0, worker: -1, slot: -1, scroll: -1, list: 0, step: -1, x: 0, y: 0, a: 0, b: 0 };
      out[n] = rec;
    }
    rec.n = k; rec.tick = log.tick[e]; rec.kind = log.kind[e]; rec.kindText = EVENT_KINDS[log.kind[e]].text;
    rec.why = log.why[e]; rec.whyText = REASONS[log.why[e]] ? REASONS[log.why[e]].text : '';
    rec.player = log.player[e]; rec.worker = log.worker[e]; rec.slot = rec.worker < 0 ? -1 : rec.worker & 0xffff;
    rec.scroll = log.scroll[e];
    const st = log.step[e];
    rec.list = st < 0 ? 0 : (st / MAX_STEPS) | 0; rec.step = st < 0 ? -1 : st % MAX_STEPS;
    rec.x = log.x[e]; rec.y = log.y[e]; rec.a = log.a[e]; rec.b = log.b[e];
    n++;
  }
  out.length = n;
  return total;
}

// What a player sees on the surface (milestone 6): isWatched(world, p, x, y) (within sight of his
// workers, pieces, huts or weapons now) and isSeen(world, p, x, y) (ever seen). See sight.js.
export { isWatched, isSeen } from './sight.js';
