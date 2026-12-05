// The game's sound (milestone 9): sound effects made in code (synth.js), heard from where the
// camera looks.
//
// What is heard. Only what the page shows: the player's own workers and castle, and other players'
// things where the fog lets him see them (fog.js visibleTo). Loudness falls with the distance
// from the point the camera looks at and with zoom; a simple left-right pan by where the thing lies
// across the screen. Three warnings are heard wherever the camera is: the castle is under attack
// (at most once every 20 seconds), the keep is being held, a siege weapon was destroyed.
//
// Where it comes from. Nothing is added to the rules; frame() reads what the page already reads:
//   - the rules' event log (world.events: unloads, deaths, pieces damaged and fallen, weapons
//     fired and destroyed, keeps held and taken, new workers), straight from its typed arrays;
//   - the archer shots ring (world.archerShots);
//   - shots in flight (world.shots), noticing landings as render/effects.js does;
//   - the workers: a work sound on the strike of each work action (ws.action, the same action the
//     task poses of render/poses.js show), a blow when a worker loses health (as the figures' flash
//     does), a blow on wood or stone each time an attacker's blow timer starts again;
//   - the end of the match (world.over).
//
// Many at once. Never more than MAX_VOICES sounds, and at most PER_KIND_MAX of one kind within
// PER_KIND_MS. Each frame's wishes are gathered in a small fixed queue; the loudest (nearest) are
// played and the rest let go. While nothing sounds nothing is created: the queue and counters are
// typed arrays made once.
//
// It works without Web Audio (or when the browser refuses it): then nothing happens, no error.

import { SOUNDS, SOUND_NAMES, playRecipe, makeNoise } from './synth.js';
import {
  EVENT_LOG_MAX, EV_UNLOAD, EV_DIED, EV_PIECE_DAMAGED, EV_PIECE_FELL, EV_PIECE_BROKE, EV_ENGINE_FIRED,
  EV_ENGINE_GONE, EV_KEEP_HELD, EV_KEEP_TAKEN, EV_WORKER_MADE, EV_JOB, WHY_HANDOUT, WHY_DIED_DROWN, SHOT_FP,
  ENGINE_TREBUCHET, AMMO_FIREPOT, PIECES, PIECE_DOOR, RES_STONE, W_NONE, W_WALK, LEVELS,
  WEAPON_SPEAR, WEAPON_SWORD, ARCHER_EVENTS_MAX, OBJ_PINE, OBJ_LEAF_TREE, OBJ_STUMP, OBJ_BOULDER,
  OBJ_CROP, OBJ_BUSH, WALL_STONE, WALL_WOOD, DOOR, IRON_ORE, SULFUR, TICKS_PER_SECOND,
} from '../sim/constants.js';
import {
  ACT_NONE, ACT_GATHER, ACT_GATHER_CELL, ACT_BUILD, ACT_FOUND, ACT_DEFEND, ACT_REINFORCE, ACT_REPAIR,
  ACT_RUIN, ACT_ASSEMBLE, ACT_FOUND_ENGINE, ACT_MOAT, ACT_PACK, ACT_SMELT, ACT_MAKE_TOOL, ACT_MAKE_WEAPON,
  ACT_MAKE_AMMO, ACT_ATTACK, ACT_ATTACK_HUT, ACT_ATTACK_ENGINE, NO_FOE,
} from '../sim/workers.js';
import { SHOT_FLYING } from '../sim/engine-store.js';
import { visibleTo, SEE_WORKER, SEE_WEAPON, SEE_SHOT, SEE_PIECE } from '../render/fog.js';

export const MAX_VOICES = 16;
// The crowd's footsteps are one looping texture that is always the sixteenth voice; single sounds
// get the other fifteen.
const ONE_SHOTS = MAX_VOICES - 1;
export const PER_KIND_MAX = 3;      // at most this many of one sound...
export const PER_KIND_MS = 100;     // ...within this many milliseconds
export const WARN_GAP_TICKS = 20 * TICKS_PER_SECOND; // "under attack" at most once every 20 s
const WHISTLE_TICKS = 18;           // a shot whistles this long before it lands
const DRUM_TICKS = 30;              // a held keep's drum beats this often while the ring runs
export const WORK_GAP_MS = 180;    // work sounds: at most one this often (the nearest)
const QUEUE = 32;                  // wishes gathered in one frame (the loudest are played)
const QUIET = 0.02;                 // softer than this is not worth a voice
const PREFS_KEY = 'tt-sound';

const IDX = Object.create(null);
SOUND_NAMES.forEach((n, i) => { IDX[n] = i; });
const KINDS = SOUND_NAMES.length;

// The work sound of each action, by the strike's period in ticks (the task poses swing about
// twice a second). Gathering from an object: by the object.
const WORK = new Int16Array(64).fill(-1), WORK_PERIOD = new Uint8Array(64);
function work(act, name, period) { WORK[act] = IDX[name]; WORK_PERIOD[act] = period; }
for (const a of [ACT_BUILD, ACT_FOUND, ACT_DEFEND, ACT_REINFORCE, ACT_REPAIR, ACT_RUIN, ACT_ASSEMBLE, ACT_FOUND_ENGINE]) work(a, 'hammer', 10);
work(ACT_MOAT, 'shovel', 14); work(ACT_PACK, 'shovel', 14);
work(ACT_SMELT, 'smelter', 30);
for (const a of [ACT_MAKE_TOOL, ACT_MAKE_WEAPON, ACT_MAKE_AMMO]) work(a, 'hammer', 12);
work(ACT_GATHER_CELL, 'pickStone', 12);
work(ACT_GATHER, 'axe', 12);
const GATHER_SOUND = new Int16Array(32).fill(-1);
GATHER_SOUND[OBJ_PINE] = GATHER_SOUND[OBJ_LEAF_TREE] = GATHER_SOUND[OBJ_STUMP] = IDX.axe;
GATHER_SOUND[OBJ_BOULDER] = IDX.pickStone;
GATHER_SOUND[OBJ_CROP] = GATHER_SOUND[OBJ_BUSH] = IDX.cutCrop;

// ----- the settings, kept in localStorage (on by default, volume 60%) -----

function readPrefs() {
  try {
    const p = JSON.parse(globalThis.localStorage.getItem(PREFS_KEY));
    if (p && typeof p.on === 'boolean' && typeof p.volume === 'number') return { on: p.on, volume: Math.min(1, Math.max(0, p.volume)) };
  } catch { /* no storage, or nothing kept yet */ }
  return { on: true, volume: 0.6 };
}

/**
 * The sound settings shared by the menu and the sound object: { on, volume, setOn(on, keep),
 * setVolume(v, keep), onChange(fn) }. keep (default true) writes them to localStorage; ?sound=0
 * mutes this page only (keep false).
 */
export const soundPrefs = (() => {
  const p = readPrefs();
  const fns = [];
  const save = () => { try { globalThis.localStorage.setItem(PREFS_KEY, JSON.stringify({ on: p.on, volume: p.volume })); } catch { /* ignore */ } };
  return {
    /** false: the page has its sound switched off (main.js SOUND_ON); the menu shows no entries. */
    enabled: true,
    get on() { return p.on; },
    get volume() { return p.volume; },
    setOn(on, keep = true) { p.on = !!on; if (keep) save(); for (const f of fns) f(); },
    setVolume(v, keep = true) { p.volume = Math.min(1, Math.max(0, +v || 0)); if (keep) save(); for (const f of fns) f(); },
    onChange(fn) { fns.push(fn); },
  };
})();

/**
 * The sound object. options: fogView (fog.js; null: everything heard), player (the player at this
 * screen), AudioContext (the constructor to use; default the browser's; tests pass a fake one),
 * prefs (default soundPrefs).
 */
export function createSound({ fogView = null, player = 0, AudioContext: Ctor, prefs = soundPrefs } = {}) {
  const Audio = Ctor !== undefined ? Ctor : (globalThis.AudioContext || globalThis.webkitAudioContext || null);
  let ctx = null, master = null, noise = null;
  let muted = !prefs.on, volume = prefs.volume, hidden = false;

  // Voices: when each of the MAX_VOICES ends (context seconds).
  const voiceEnd = new Float64Array(ONE_SHOTS);
  // The footsteps texture: its gain node (made at unlock), the level it was last set to, the
  // walkers counted this tick.
  let bedGain = null, bedLevel = 0, walkers = 0;
  // Per kind: the start times of its last PER_KIND_MAX sounds (a ring), in ms.
  const kindTimes = new Float64Array(KINDS * PER_KIND_MAX).fill(-1e9), kindNext = new Uint8Array(KINDS);
  // This frame's wishes: sound, gain, pan.
  const qSound = new Int16Array(QUEUE), qGain = new Float32Array(QUEUE), qPan = new Float32Array(QUEUE);
  let qn = 0;

  const stats = { voices: 0, started: 0, dropped: 0, frames: 0, ms: 0, byName: Object.create(null), unlocked: false, available: !!Audio };
  for (const n of SOUND_NAMES) stats.byName[n] = 0;

  // What the page saw last frame.
  let eventsSeen = -1, archerSeen = -1, lastTick = -1, wasPaused = false, overHeard = false;
  let lastWarn = -1e9, lastWork = -1e9;
  let health = new Int16Array(0), gen = new Uint16Array(0), actT = new Int16Array(0);
  let shotKnown = new Int8Array(0), shotX0 = new Int32Array(0), shotDist = new Int32Array(0);
  let shotX = new Float32Array(0), shotY = new Float32Array(0), shotZ = new Float32Array(0), shotAmmo = new Uint8Array(0), shotOwner = new Uint8Array(0);
  // The listener this frame: the point looked at, the screen's right on the ground, the reach.
  let lx = 0, ly = 0, rx = 1, ry = 0, reach = 30, zoomGain = 1;

  function nowMs() { return ctx ? ctx.currentTime * 1000 : 0; }

  function applyGain() {
    if (!master) return;
    const v = muted || hidden ? 0 : volume * volume; // a square: the slider's middle is not too loud
    master.gain.setTargetAtTime(v, ctx.currentTime, 0.03);
  }

  /** Allowed only after a tap or a key: makes the context (once) and wakes it. */
  function unlock() {
    if (!Audio) return false;
    try {
      if (!ctx) {
        ctx = new Audio();
        master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);
        noise = makeNoise(ctx);
        startSteps();
        applyGain();
      }
      if (ctx.state === 'suspended' && ctx.resume) { const r = ctx.resume(); if (r && r.catch) r.catch(() => {}); }
      stats.unlocked = true;
      return true;
    } catch {
      ctx = null; master = null;
      return false;
    }
  }

  /**
   * The footsteps: two seconds of soft, uneven scuffs, looped through a filter, silent until
   * walkers are in view. One voice for the whole crowd, never one sound per step per worker.
   */
  function startSteps() {
    const rate = ctx.sampleRate || 44100, n = Math.floor(rate * 2);
    const buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0);
    for (let s = 0; s < 34; s++) {
      const at0 = Math.floor(Math.random() * (n - rate * 0.05)), len = Math.floor(rate * (0.02 + Math.random() * 0.03));
      const amp = 0.4 + Math.random() * 0.6;
      for (let k = 0; k < len; k++) d[at0 + k] += (Math.random() * 2 - 1) * amp * (1 - k / len) * (1 - k / len);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 700;
    f.Q.value = 0.8;
    bedGain = ctx.createGain();
    bedGain.gain.value = 0;
    src.connect(f); f.connect(bedGain); bedGain.connect(master);
    src.start(ctx.currentTime);
  }

  /** The footsteps' loudness from the walkers counted this tick (set only when it changes). */
  function setSteps(paused) {
    if (!bedGain) return;
    const want = paused || walkers === 0 ? 0 : Math.min(0.5, 0.07 * Math.sqrt(walkers)) * zoomGain;
    if (Math.abs(want - bedLevel) < 0.01) return;
    bedLevel = want < 0.01 ? 0 : want;
    bedGain.gain.setTargetAtTime(bedLevel, ctx.currentTime, 0.25);
  }

  function ready() { return ctx !== null && !muted && !hidden && volume > 0; }

  /** Gain and pan of a thing at (x, y) for this frame's listener. */
  function place(x, y, out) {
    const dx = x - lx, dy = y - ly;
    const d2 = dx * dx + dy * dy, r2 = reach * reach;
    const g = zoomGain / (1 + (d2 * 4) / r2);
    let pan = (dx * rx + dy * ry) / reach;
    if (pan > 1) pan = 1; else if (pan < -1) pan = -1;
    out[0] = d2 > r2 * 6 ? 0 : g; out[1] = pan;
    return out;
  }
  const GP = new Float32Array(2);

  /** A wish for sound k at gain g, pan p this frame; the loudest QUEUE are kept. */
  function wish(k, g, p) {
    if (g < QUIET || k < 0) return;
    if (qn < QUEUE) { qSound[qn] = k; qGain[qn] = g; qPan[qn] = p; qn++; return; }
    let lo = 0;
    for (let j = 1; j < QUEUE; j++) if (qGain[j] < qGain[lo]) lo = j;
    if (qGain[lo] < g) { qSound[lo] = k; qGain[lo] = g; qPan[lo] = p; }
    stats.dropped++;
  }
  /** A sound from a thing at (x, y). */
  function at(k, x, y, mul = 1) {
    place(x, y, GP);
    wish(k, GP[0] * mul, GP[1]);
  }

  /** Starts sound k now at gain g, pan p, if a voice is free and its kind has room. */
  function start(k, g, p) {
    const t = ctx.currentTime, ms = t * 1000;
    let v = -1, busy = 0;
    for (let j = 0; j < ONE_SHOTS; j++) { if (voiceEnd[j] > t) busy++; else if (v < 0) v = j; }
    stats.voices = busy;
    if (v < 0) { stats.dropped++; return false; }
    const kb = k * PER_KIND_MAX, oldest = kindTimes[kb + kindNext[k]];
    if (ms - oldest < PER_KIND_MS) { stats.dropped++; return false; }
    kindTimes[kb + kindNext[k]] = ms;
    kindNext[k] = (kindNext[k] + 1) % PER_KIND_MAX;
    const g0 = ctx.createGain();
    g0.gain.value = g;
    let out = g0;
    if (ctx.createStereoPanner && p !== 0) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = p;
      g0.connect(pn);
      out = pn;
    }
    out.connect(master);
    const end = playRecipe(ctx, SOUNDS[SOUND_NAMES[k]], g0, t + 0.005, noise);
    voiceEnd[v] = end + 0.03;
    stats.voices = busy + 1;
    stats.started++;
    stats.byName[SOUND_NAMES[k]]++;
    return true;
  }

  /** Plays this frame's wishes, loudest first, as far as voices allow. */
  function flush() {
    while (qn > 0) {
      let best = 0;
      for (let j = 1; j < qn; j++) if (qGain[j] > qGain[best]) best = j;
      start(qSound[best], Math.min(1, qGain[best]), qPan[best]);
      qn--;
      qSound[best] = qSound[qn]; qGain[best] = qGain[qn]; qPan[best] = qPan[qn];
    }
  }

  /**
   * An interface sound now ('tap', 'select', 'handout', 'save', 'refuse', 'pause', 'won', 'lost'
   * or any other name). where: optional { x, y } in the world (then heard from there).
   */
  function play(name, where = null) {
    if (!ready()) return false;
    const k = IDX[name];
    if (k === undefined) return false;
    if (where) { place(where.x, where.y, GP); if (GP[0] < QUIET) return false; return start(k, Math.min(1, GP[0]), GP[1]); }
    return start(k, 0.8, 0);
  }

  function grow(n) {
    if (health.length >= n) return;
    const m = Math.max(n, health.length * 2, 64);
    const h = new Int16Array(m).fill(-1); h.set(health); health = h;
    const g = new Uint16Array(m); g.set(gen); gen = g;
    const a = new Int16Array(m); a.set(actT); actT = a;
  }
  function growShots(n) {
    if (shotKnown.length >= n) return;
    const m = Math.max(n, 64);
    const grow1 = (Old, T) => { const b = new T(m); b.set(Old); return b; };
    shotKnown = grow1(shotKnown, Int8Array); shotX0 = grow1(shotX0, Int32Array); shotDist = grow1(shotDist, Int32Array);
    shotX = grow1(shotX, Float32Array); shotY = grow1(shotY, Float32Array); shotZ = grow1(shotZ, Float32Array);
    shotAmmo = grow1(shotAmmo, Uint8Array); shotOwner = grow1(shotOwner, Uint8Array);
  }

  const seeAt = (kind, owner, x, y) => visibleTo(fogView, kind, owner, x, y);
  const myCastleIndex = (world) => { for (let c = 0; c < world.castles.length; c++) if (world.castles[c].owner === player) return c; return -1; };

  /** A warning, heard wherever the camera is. */
  function warn(name) { wish(IDX[name], 0.9, 0); }

  /** The new events of the rules' log since the last frame. */
  function readEvents(world) {
    const log = world.events;
    if (!log) return;
    const total = log.total;
    if (eventsSeen < 0 || total - eventsSeen > EVENT_LOG_MAX) eventsSeen = Math.max(0, total - (eventsSeen < 0 ? 0 : EVENT_LOG_MAX));
    const mine = myCastleIndex(world);
    let handedOut = false;
    for (let n = eventsSeen; n < total; n++) {
      const e = n % EVENT_LOG_MAX, kind = log.kind[e], p = log.player[e], x = log.x[e] + 0.5, y = log.y[e] + 0.5;
      switch (kind) {
        case EV_UNLOAD:
          if (seeAt(SEE_WORKER, p, x, y)) { at(IDX.unload, x, y); if (p === player) at(IDX.coin, x, y, 0.8); }
          break;
        case EV_DIED:
          if (seeAt(SEE_WORKER, p, x, y)) at(log.why[e] === WHY_DIED_DROWN ? IDX.splash : IDX.felled, x, y);
          break;
        case EV_PIECE_DAMAGED:
          if (seeAt(SEE_PIECE, p, x, y)) at(IDX.crack, x, y);
          if (p === player) underAttack(world);
          break;
        case EV_PIECE_FELL: case EV_PIECE_BROKE:
          if (seeAt(SEE_PIECE, p, x, y)) at(log.b[e] === PIECE_DOOR ? IDX.doorBreak : IDX.rumble, x, y, 1.2);
          break;
        case EV_ENGINE_FIRED:
          if (seeAt(SEE_WEAPON, p, x, y)) at(log.b[e] === ENGINE_TREBUCHET ? IDX.trebuchet : IDX.catapult, x, y);
          break;
        case EV_ENGINE_GONE:
          if (seeAt(SEE_WEAPON, p, x, y)) at(IDX.engineGone, x, y);
          if (p === player) warn('warnEngine');
          break;
        case EV_KEEP_HELD:
          if (log.a[e] === mine) warn('warnKeep');
          else if (seeAt(SEE_PIECE, -1, x, y)) at(IDX.keepHeld, x, y);
          break;
        case EV_KEEP_TAKEN:
          at(IDX.keepTaken, x, y, 2);
          break;
        case EV_JOB:
          // A scroll handed out by the player: one small chime for the whole hand-out.
          if (p === player && log.why[e] === WHY_HANDOUT && !handedOut) { handedOut = true; wish(IDX.handout, 0.6, 0); }
          break;
        case EV_WORKER_MADE:
          if (seeAt(SEE_WORKER, p, x, y)) at(IDX.newWorker, x, y);
          break;
        default: break;
      }
    }
    eventsSeen = total;
  }

  function underAttack(world) {
    if (world.tick - lastWarn < WARN_GAP_TICKS) return;
    lastWarn = world.tick;
    warn('warnAttack');
  }

  /** Keep archers' arrows: loosed at the keep, landing at the target. */
  function readArrows(world) {
    const r = world.archerShots;
    if (!r) return;
    const total = r.total;
    if (archerSeen < 0 || total - archerSeen > ARCHER_EVENTS_MAX) archerSeen = Math.max(0, total - (archerSeen < 0 ? 0 : ARCHER_EVENTS_MAX));
    for (let n = archerSeen; n < total; n++) {
      const e = n % ARCHER_EVENTS_MAX, x = r.x[e] + 0.5, y = r.y[e] + 0.5, owner = r.owner[e];
      const c = world.castles[r.castle[e]];
      if (c && seeAt(SEE_PIECE, owner, c.x, c.y)) at(IDX.arrowLoose, c.x + 0.5, c.y + 0.5, 0.7);
      if (seeAt(SEE_WORKER, owner, x, y)) at(IDX.arrowLand, x, y);
    }
    archerSeen = total;
  }

  /** Shots in flight: a landing is a shot seen last frame that is gone now. */
  function readShots(world) {
    const sh = world.shots;
    if (!sh) return;
    growShots(sh.capacity || sh.count);
    for (let s = 0; s < shotKnown.length; s++) {
      if (!shotKnown[s]) continue;
      if (s < sh.count && sh.state[s] === SHOT_FLYING && sh.x0[s] === shotX0[s] && sh.dist[s] === shotDist[s]) continue;
      shotKnown[s] = 0;
      const x = shotX[s], y = shotY[s];
      if (x <= 0 || y <= 0 || x >= world.width || y >= world.height) continue;
      if (!seeAt(SEE_SHOT, shotOwner[s], x, y)) continue;
      if (shotAmmo[s] === AMMO_FIREPOT) { at(IDX.firepot, x, y); continue; }
      // What it struck: the solid cell at or below where it was last seen.
      const W = world.width, b = ((y | 0) * W + (x | 0)) * LEVELS;
      let z = Math.min(LEVELS - 1, Math.max(0, shotZ[s] | 0));
      while (z > 0 && world.cells[b + z] === 0) z--;
      const m = world.cells[b + z];
      at(m === WALL_STONE ? IDX.impactStone : m === WALL_WOOD || m === DOOR ? IDX.impactWood : IDX.impactGround, x, y, 1.3);
    }
    for (let s = 0; s < sh.count; s++) {
      if (sh.state[s] !== SHOT_FLYING) continue;
      if (!shotKnown[s]) { shotKnown[s] = 1; shotX0[s] = sh.x0[s]; shotDist[s] = sh.dist[s]; shotAmmo[s] = sh.ammo[s]; shotOwner[s] = sh.owner[s]; }
      // The whistle, a little before it lands, for a listener near where it will land.
      if (shotKnown[s] === 1 && sh.span[s] - sh.t[s] <= WHISTLE_TICKS) {
        shotKnown[s] = 2;
        const span = sh.span[s];
        const ex = (sh.x0[s] + (sh.dist[s] * sh.sin[s]) / 1024) / SHOT_FP, ey = (sh.y0[s] + (-sh.dist[s] * sh.cos[s]) / 1024) / SHOT_FP;
        if (span > WHISTLE_TICKS && seeAt(SEE_SHOT, sh.owner[s], ex, ey)) at(IDX.whistle, ex, ey);
      }
      // Where it will be a tick from now (where it lands, if it lands before the next frame).
      const span = sh.span[s], dist = sh.dist[s], t = Math.min(span, sh.t[s] + 1), FP = SHOT_FP;
      shotX[s] = (sh.x0[s] + (dist * sh.sin[s] * t) / (1024 * span)) / FP;
      shotY[s] = (sh.y0[s] + (-dist * sh.cos[s] * t) / (1024 * span)) / FP;
      shotZ[s] = (sh.z0[s] + (4 * sh.arch[s] * t * (span - t)) / (span * span)) / FP;
    }
  }

  /** The workers: work strikes, blows taken, blows at pieces, huts and weapons. */
  function readWorkers(world, ticked) {
    const ws = world.workers, count = ws.count;
    grow(count);
    const tick = world.tick, prev = lastTick < 0 ? tick : lastTick;
    const r2 = reach * reach * 2.5;
    let workSound = -1, workGain = 0, workPan = 0;
    if (ticked) walkers = 0;
    const near2 = reach * reach * 0.5;
    for (let i = 0; i < count; i++) {
      if (ws.state[i] === W_NONE) { health[i] = -1; continue; }
      const h = ws.health[i], g = ws.gen[i];
      const fresh = gen[i] !== g || health[i] < 0;
      const hurt = !fresh && h < health[i];
      health[i] = h; gen[i] = g;
      const act = ws.action[i];
      const timer = ws.actTimer[i];
      const restarted = !fresh && timer > actT[i];
      actT[i] = timer;
      if (!ticked) continue;
      const x = ws.x[i] + 0.5, y = ws.y[i] + 0.5;
      const dx = x - lx, dy = y - ly;
      if (dx * dx + dy * dy > r2) continue;
      const own = ws.owner[i];
      if (own !== player && !seeAt(SEE_WORKER, own, x, y)) continue;
      if (ws.state[i] === W_WALK && ws.moveTicks[i] > 0 && dx * dx + dy * dy < near2) walkers++;
      if (hurt) {
        // Struck: by the weapon of its foe (an arrow has its own sound).
        const f = ws.foe[i];
        let wpn = 0;
        if (f !== NO_FOE) { const j = f & 0xffff; if (j < count && ws.state[j] !== W_NONE) wpn = ws.weapon[j]; }
        at(wpn === WEAPON_SWORD ? IDX.blowSword : wpn === WEAPON_SPEAR ? IDX.blowSpear : IDX.blowHands, x, y);
        if (own === player && nearOwnCastle(world, x, y)) underAttack(world);
      }
      if (act === ACT_NONE) continue;
      if (act === ACT_ATTACK || act === ACT_ATTACK_HUT || act === ACT_ATTACK_ENGINE) {
        if (restarted) {
          let stone = false;
          if (act === ACT_ATTACK && world.pieces) { const ps = ws.actTarget[i]; if (ps >= 0 && ps < world.pieces.count) { const d = PIECES[world.pieces.kind[ps]]; stone = !!d && d.material === RES_STONE; } }
          at(stone ? IDX.blowStone : IDX.blowWood, x, y);
        }
        continue;
      }
      let k = WORK[act];
      if (k < 0) continue;
      const per = WORK_PERIOD[act];
      // The strike comes once a period, spread over the crowd by the slot so ten workers do not
      // strike together.
      const off = (i * 7) % per;
      if (Math.floor((tick + off) / per) === Math.floor((prev + off) / per)) continue;
      if (act === ACT_GATHER) {
        const o = ws.actTarget[i];
        const ot = o >= 0 && o < world.objects.count ? world.objects.type[o] : 0;
        k = GATHER_SOUND[ot];
        if (k < 0) continue;
      } else if (act === ACT_GATHER_CELL) {
        const c = ws.actTarget[i];
        const m = c >= 0 && c < world.cells.length ? world.cells[c] : 0;
        if (m === IRON_ORE || m === SULFUR) k = IDX.pickOre;
      }
      // Only the nearest strike of this tick is a candidate (see below).
      place(x, y, GP);
      const wg = GP[0] * 0.7;
      if (wg > workGain) { workGain = wg; workPan = GP[1]; workSound = k; }
    }
    // Work is a texture, not a count: at most one work sound every WORK_GAP_MS, the nearest.
    if (workSound >= 0 && nowMs() - lastWork >= WORK_GAP_MS && workGain >= QUIET) {
      lastWork = nowMs();
      wish(workSound, workGain, workPan);
    }
  }

  /** A slow drum at every keep being held, while its ring runs (castle.hold counts the ticks). */
  function readKeeps(world) {
    for (let c = 0; c < world.castles.length; c++) {
      const k = world.castles[c], h = k.hold | 0;
      if (h <= 0 || h % DRUM_TICKS !== 0) continue;
      if (k.owner === player || seeAt(SEE_PIECE, -1, k.x, k.y)) at(IDX.keepHeld, k.x + 0.5, k.y + 0.5, k.owner === player ? 1.5 : 1);
    }
  }

  function nearOwnCastle(world, x, y) {
    for (const c of world.castles) if (c.owner === player && Math.abs(c.x - x) < 14 && Math.abs(c.y - y) < 14) return true;
    return false;
  }

  /**
   * Once per drawn frame. cam: the camera (x, y, distance, right); paused: the player's pause (work
   * sounds stop; the clock stands still anyway).
   */
  function frame(world, cam, paused = false) {
    if (!ready()) {
      // Keep up with the logs, so nothing old bursts out when the sound comes on.
      if (world.events) eventsSeen = world.events.total;
      if (world.archerShots) archerSeen = world.archerShots.total;
      lastTick = world.tick;
      wasPaused = paused;
      return;
    }
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    if (cam) {
      lx = cam.x; ly = cam.y;
      const r = cam.right; const rl = Math.hypot(r[0], r[1]) || 1;
      rx = r[0] / rl; ry = r[1] / rl;
      reach = 12 + cam.distance * 0.35;
      zoomGain = Math.min(1, Math.max(0.2, 45 / cam.distance));
    }
    if (paused !== wasPaused) { wasPaused = paused; wish(IDX.pause, 0.6, 0); }
    // A jump of many ticks (a fast-forward): what happened on the way is not played back.
    if (lastTick >= 0 && world.tick - lastTick > 8) {
      if (world.events) eventsSeen = world.events.total;
      if (world.archerShots) archerSeen = world.archerShots.total;
      readWorkers(world, false); // takes the healths and timers as they are now, silently
      shotKnown.fill(0);
      lastTick = world.tick;
    }
    // Only a new tick can bring anything new (a paused or held game sounds no work).
    if (world.tick !== lastTick) {
      readEvents(world);
      readArrows(world);
      readShots(world);
      readWorkers(world, !paused);
      readKeeps(world);
    }
    setSteps(paused);
    if (world.over && !overHeard) {
      overHeard = true;
      wish(world.over.winner === player ? IDX.won : IDX.lost, 1, 0);
    }
    lastTick = world.tick;
    if (qn) flush();
    stats.frames++;
    if (t0) stats.ms += performance.now() - t0;
  }

  prefs.onChange(() => { muted = !prefs.on; volume = prefs.volume; applyGain(); });

  return {
    unlock, frame, play, stats,
    setVolume(v) { volume = Math.min(1, Math.max(0, +v || 0)); applyGain(); },
    setMuted(on) { muted = !!on; applyGain(); },
    /** The page hidden (a tab in the background) silences everything. */
    setHidden(on) {
      hidden = !!on;
      applyGain();
      if (ctx) {
        try { const r = hidden ? ctx.suspend && ctx.suspend() : ctx.resume && ctx.resume(); if (r && r.catch) r.catch(() => {}); } catch { /* ignore */ }
      }
    },
    get muted() { return muted; },
    get volume() { return volume; },
    get context() { return ctx; },
    /** Gain and pan of a point for the current listener (for the tests and the tuning page). */
    gainAt(x, y) { place(x, y, GP); return [GP[0], GP[1]]; },
    /** Sets the listener without a frame (tests). */
    listen(cam) { lx = cam.x; ly = cam.y; const r = cam.right; const rl = Math.hypot(r[0], r[1]) || 1; rx = r[0] / rl; ry = r[1] / rl; reach = 12 + cam.distance * 0.35; zoomGain = Math.min(1, Math.max(0.2, 45 / cam.distance)); },
    /** Voices sounding now. */
    get voices() { if (!ctx) return 0; const t = ctx.currentTime; let n = bedLevel > 0 ? 1 : 0; for (let j = 0; j < ONE_SHOTS; j++) if (voiceEnd[j] > t) n++; return n; },
    /** Walkers heard in the footsteps texture last tick. */
    get walkers() { return walkers; },
  };
}
