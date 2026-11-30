// The page: builds the map, draws it, and lets the player look around and blast craters.
// URL options: seed (default 1), size (160 by default; 512 is the stress map), debug=1 (show
// the statistics panel). For automated checks it exposes window.__tt (see the end).

import { generateMap } from './sim/mapgen.js';
import { blast } from './sim/blast.js';
import { createRenderer } from './render/renderer.js';
import { createCamera, placeCamera, updateCamera, screenRay } from './render/camera.js';
import { pickCell, createPick } from './render/pick.js';
import { createInput } from './ui/input.js';
import { createHud } from './ui/hud.js';
import { versionText } from './version.js';

const BLAST_RADIUS = 4;
const DEG = Math.PI / 180;

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || 1;
const size = Math.max(96, Math.min(1024, Math.round((Number(params.get('size')) || 160) / 16) * 16));
const debug = params.get('debug') === '1';
const touch = matchMedia('(pointer: coarse)').matches;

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

const hud = createHud(hudRoot, { cam, renderer, version: versionText(), debug, touch });

const o = new Float64Array(3), d = new Float64Array(3), hit = createPick();
/** The solid cell under a CSS-pixel point of the canvas, in `hit`; false if none. */
function pickAt(sx, sy) {
  const r = canvas.getBoundingClientRect();
  screenRay(cam, sx, sy, r.width, r.height, o, d);
  return pickCell(world, o[0], o[1], o[2], d[0], d[1], d[2], hit);
}

const input = createInput(canvas, cam, {
  heightAt: (sx, sy) => (pickAt(sx, sy) ? hit.z + 1 : null),
  onTap: (sx, sy) => { if (pickAt(sx, sy)) blast(world, hit.x, hit.y, hit.z, BLAST_RADIUS); },
});

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  input.update(dt);
  updateCamera(cam, dt);
  renderer.draw(cam, now / 1000);
  hud.update(now);
  if (!api.ready && renderer.ready) api.ready = true;
  requestAnimationFrame(frame);
}

// For automated checks (screenshots, the benchmark). Angles in degrees.
const api = {
  ready: false,
  stats: renderer.stats,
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
};
window.__tt = api;
requestAnimationFrame(frame);
