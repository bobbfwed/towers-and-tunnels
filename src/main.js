// The page: builds the map, runs the simulation at its fixed rate, draws it, and lets the player
// look around, look underground (the "Underground" panel), and blast craters (which also kill
// the workers caught in them).
// URL options: seed (default 1), size (160 by default; 512 is the stress map), workers (how
// many the page keeps walking out of the castle gates, 200 by default, 0 for none), diggers
// (the mining crew among them, per castle, 6 by default, 0 for none), view (surface, cut or
// xray: the view to start in), known=all (a development switch: every cell counts as
// discovered), debug=1 (show the statistics panel). For automated checks it exposes
// window.__tt (see the end). The player looking is player 0.

import { generateMap } from './sim/mapgen.js';
import { blast } from './sim/blast.js';
import { spawnWorker } from './sim/workers.js';
import { W_NONE, W_DIG, DIG_NONE } from './sim/constants.js';
import { createTicker } from './ticker.js';
import { createCrowd } from './crowd.js';
import { createRenderer, VIEW_CUT } from './render/renderer.js';
import { createCamera, placeCamera, updateCamera, screenRay } from './render/camera.js';
import { pickCell, createPick } from './render/pick.js';
import { createInput } from './ui/input.js';
import { createHud } from './ui/hud.js';
import { createUndergroundControl } from './ui/underground.js';
import { versionText } from './version.js';

const BLAST_RADIUS = 4;
const DEG = Math.PI / 180;

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || 1;
const size = Math.max(96, Math.min(1024, Math.round((Number(params.get('size')) || 160) / 16) * 16));
const debug = params.get('debug') === '1';
const workerParam = params.get('workers');
const workerCount = Math.max(0, Math.min(5000, workerParam === null ? 200 : Math.round(Number(workerParam)) || 0));
const diggerParam = params.get('diggers');
const diggerCount = Math.max(0, Math.min(50, diggerParam === null ? 6 : Math.round(Number(diggerParam)) || 0));
const allKnown = params.get('known') === 'all';
const startView = params.get('view');
const touch = matchMedia('(pointer: coarse)').matches;
const PLAYER = 0; // the player at this screen

const canvas = document.getElementById('view');
const hudRoot = document.getElementById('hud');

function fail(message) {
  hudRoot.innerHTML = `<div class="panel lost"><p>${message}</p></div>`;
}

let world, renderer;
try {
  world = generateMap({ seed, width: size, height: size });
  renderer = createRenderer(canvas, world, { onContextLost: () => hud.showLost() });
} catch (err) {
  fail(`This page cannot start here: ${err.message}`);
  throw err;
}

const cam = createCamera(world);
// Start looking at the first castle from the side of the map's middle, as in the chosen look.
const home = world.castles[0] || { x: size / 2, y: size / 2 };
placeCamera(cam, { x: home.x + 22, y: home.y + 6, distance: 92, turn: 0, tilt: 50 * DEG });

const crowd = createCrowd(world, {
  total: workerCount, seed, diggers: diggerCount, onSpawn: (i) => renderer.figures.resetSlot(i),
});
const ticker = createTicker(world, crowd.afterTick);
renderer.setView({ player: PLAYER, allKnown });

const hud = createHud(hudRoot, { cam, renderer, ticker, world, version: versionText(), debug, touch });

/**
 * The worker of this player to put the cut through, nearest to (x, y): one digging now if any,
 * else one with a digging mode (on its way to dig), else none (-1).
 */
function findDigger(x, y) {
  const ws = world.workers;
  let best = -1, bestD = Infinity, bestRank = 3;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== PLAYER) continue;
    const rank = ws.state[i] === W_DIG ? 0 : ws.dig[i] !== DIG_NONE ? 1 : 3;
    if (rank > 1) continue;
    const dx = ws.x[i] + 0.5 - x, dy = ws.y[i] + 0.5 - y, d = dx * dx + dy * dy;
    if (rank < bestRank || (rank === bestRank && d < bestD)) { best = i; bestD = d; bestRank = rank; }
  }
  return best;
}
const underground = createUndergroundControl(hudRoot, { cam, renderer, world, findDigger, player: PLAYER });
if (startView) underground.setMode(startView);

const o = new Float64Array(3), d = new Float64Array(3), hit = createPick();
/**
 * The solid cell under a CSS-pixel point of the canvas, in `hit`; false if none. In the
 * cutaway the ray starts at the cut plane, so it finds what is drawn, not the land taken away.
 */
function pickAt(sx, sy) {
  const r = canvas.getBoundingClientRect();
  screenRay(cam, sx, sy, r.width, r.height, o, d);
  if (renderer.view.mode === VIEW_CUT) {
    const p = renderer.view.plane;
    const no = p[0] * o[0] + p[1] * o[1] + p[2] * o[2], nd = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
    if (no > p[3] && nd < 0) {
      const t = (p[3] - no) / nd + 1e-4;
      o[0] += d[0] * t; o[1] += d[1] * t; o[2] += d[2] * t;
    }
  }
  return pickCell(world, o[0], o[1], o[2], d[0], d[1], d[2], hit);
}

const input = createInput(canvas, cam, {
  heightAt: (sx, sy) => (pickAt(sx, sy) ? hit.z + 1 : null),
  onTap: (sx, sy) => { if (pickAt(sx, sy)) blast(world, hit.x, hit.y, hit.z, BLAST_RADIUS); },
  onUserMove: () => underground.userMoved(),
});

let last = performance.now();
function frame(now) {
  const ms = now - last;
  const dt = Math.min(0.1, ms / 1000);
  last = now;
  input.update(dt);
  underground.update();
  updateCamera(cam, dt);
  const alpha = ticker.frame(ms);
  renderer.draw(cam, now / 1000, alpha, dt);
  hud.update(now);
  if (!api.ready && renderer.ready) api.ready = true;
  requestAnimationFrame(frame);
}

// For automated checks (screenshots, the benchmark). Angles in degrees.
const api = {
  ready: false,
  stats: renderer.stats,
  renderer,
  world,
  camera: cam,
  /** The solid cell under a CSS-pixel point of the canvas, or null. */
  pick(sx, sy) {
    return pickAt(sx, sy) ? { x: hit.x, y: hit.y, z: hit.z, face: hit.face } : null;
  },
  setCamera({ x, y, distance, turn, tilt } = {}) {
    placeCamera(cam, {
      x, y, distance,
      turn: turn === undefined ? undefined : turn * DEG,
      tilt: tilt === undefined ? undefined : tilt * DEG,
    });
    return true;
  },
  blastAt(x, y) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= world.width || y >= world.height) return 0;
    return blast(world, x, y, world.top[y * world.width + x], BLAST_RADIUS);
  },
  ticker,
  crowd,
  /** Runs n ticks at once (with the crowd feed), to show a later moment. */
  runTicks(n) { ticker.runTicks(n | 0); return world.workers.alive; },
  /** Stops or restarts the simulation's clock (drawing goes on). */
  pause(on = true) { ticker.paused = !!on; return ticker.paused; },
  /** Changes how many workers the feed keeps alive (0: no more come out). */
  setCrowd(n) { crowd.total = Math.max(0, n | 0); return crowd.total; },
  /** Puts one worker on tile (x, y) facing dir (0 north, clockwise). Returns its slot. */
  spawn(owner, x, y, dir) {
    const i = spawnWorker(world, owner | 0, x | 0, y | 0, dir | 0);
    if (i >= 0) { renderer.figures.resetSlot(i); crowd.release(i); }
    return i;
  },
  get workers() { return world.workers.alive; },

  // The underground views.
  /** 'surface', 'cut' or 'xray' (or 0, 1, 2). Returns the mode now. */
  setView(mode) { underground.setMode(mode); return underground.mode; },
  /** The slider, as if moved by hand: cutaway 0 = the camera's edge of the map; X-ray levels. */
  setSlider(v) { return underground.setSlider(v); },
  /** Puts the cut through tile (x, y). */
  setCut(x, y) { underground.setCut(x, y); return true; },
  /** Puts the cut through the nearest digging worker and follows it. Returns whether one was found. */
  followDiggers(on = true) { return underground.setFollow(on); },
  /** The mining crew: [{ slot, owner, digging, x, y, z, state }]. */
  crew() {
    const ws = world.workers;
    return crowd.crew().map((c) => ({ ...c, x: ws.x[c.slot], y: ws.y[c.slot], z: ws.z[c.slot], state: ws.state[c.slot], top: world.top[ws.y[c.slot] * world.width + ws.x[c.slot]] }));
  },
  get view() { return { mode: underground.mode, cut: underground.cut, following: underground.following, quarter: renderer.view.quarter }; },
  get undergroundStats() { return renderer.underground ? { ...renderer.underground.stats } : null; },
  /** A promise that resolves after n frames have been drawn (for automated pictures). */
  frames(n = 1) {
    return new Promise((resolve) => {
      let k = 0;
      const step = () => { if (++k >= n) resolve(k); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  },
};
window.__tt = api;
requestAnimationFrame(frame);
