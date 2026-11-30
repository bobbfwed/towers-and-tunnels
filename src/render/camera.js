// The camera looks at a point on the ground from a distance, turned freely all the way round
// and tilted between nearly level and straight down, in perspective. Input changes the `goal`;
// each frame the camera eases toward it, so movement is smooth rather than jumpy. Dragging sets
// both at once, so the ground stays under the finger.
//
// Turn is a compass heading of the view: 0 looks north (north is up on the screen), a quarter
// turn looks east. Tilt is the angle below level: 90 degrees is straight down.

import { LEVELS } from '../sim/constants.js';
import { perspective, viewFromBasis, multiply, frustumPlanes } from './mat.js';

const DEG = Math.PI / 180;
export const TILT_MIN = 25 * DEG;
export const TILT_MAX = 89 * DEG;
export const TILT_DEFAULT = 50 * DEG;
export const DISTANCE_MIN = 10;
const FOV = 36 * DEG;          // vertical field of view
const EASE_RATE = 12;          // per second: how quickly the camera catches up with its goal

export function createCamera(world) {
  const cam = {
    world,
    x: world.width / 2, y: world.height / 2, z: 30, distance: 80, turn: 0, tilt: TILT_DEFAULT,
    goal: { x: world.width / 2, y: world.height / 2, distance: 80, turn: 0, tilt: TILT_DEFAULT },
    distanceMax: Math.max(world.width, world.height) * 1.5,
    fov: FOV, aspect: 1, near: 1, far: 1000, fogStart: 200, fogEnd: 400,
    // The allowed tilt; the overhead X-ray holds the camera at straight down by narrowing it.
    tiltMin: TILT_MIN, tiltMax: TILT_MAX,
    eye: new Float64Array(3), forward: new Float64Array(3), right: new Float64Array(3), up: new Float64Array(3),
    view: new Float32Array(16), proj: new Float32Array(16), viewProj: new Float32Array(16),
    planes: new Float32Array(24),
  };
  cam.z = groundHeight(world, cam.x, cam.y);
  computeMatrices(cam);
  return cam;
}

/**
 * Puts the camera (and its goal) at once where asked; fields left out stay as they are. The
 * height looked at jumps to the ground there too, unless keepHeight (a drag in progress, which
 * should not jolt over a ravine).
 */
export function placeCamera(cam, { x, y, distance, turn, tilt } = {}, keepHeight = false) {
  const g = cam.goal;
  if (x !== undefined) g.x = x;
  if (y !== undefined) g.y = y;
  if (distance !== undefined) g.distance = distance;
  if (turn !== undefined) g.turn = turn;
  if (tilt !== undefined) g.tilt = tilt;
  clampGoal(cam);
  cam.x = g.x; cam.y = g.y; cam.distance = g.distance; cam.turn = g.turn; cam.tilt = g.tilt;
  if (!keepHeight) cam.z = groundHeight(cam.world, cam.x, cam.y);
  computeMatrices(cam);
}

/** Keeps the goal inside the map and the allowed ranges. */
export function clampGoal(cam) {
  const g = cam.goal, w = cam.world;
  g.x = Math.min(Math.max(g.x, 0), w.width);
  g.y = Math.min(Math.max(g.y, 0), w.height);
  g.distance = Math.min(Math.max(g.distance, DISTANCE_MIN), cam.distanceMax);
  g.tilt = Math.min(Math.max(g.tilt, cam.tiltMin), cam.tiltMax);
}

/** Straight down: the tilt the overhead X-ray holds. */
export const TILT_OVERHEAD = 90 * DEG;

/** Stops easing: the goal becomes where the camera is now (before a drag takes over). */
export function settleCamera(cam) {
  const g = cam.goal;
  g.x = cam.x; g.y = cam.y; g.distance = cam.distance; g.turn = cam.turn; g.tilt = cam.tilt;
}

/** Eases toward the goal, follows the ground height, and rebuilds the matrices. dt in seconds. */
export function updateCamera(cam, dt) {
  clampGoal(cam);
  const k = 1 - Math.exp(-EASE_RATE * Math.min(dt, 0.1));
  const g = cam.goal;
  cam.x += (g.x - cam.x) * k;
  cam.y += (g.y - cam.y) * k;
  cam.distance += (g.distance - cam.distance) * k;
  cam.turn += (g.turn - cam.turn) * k;
  cam.tilt += (g.tilt - cam.tilt) * k;
  // The height looked at follows the ground slowly, so crossing a ravine does not jolt.
  cam.z += (groundHeight(cam.world, cam.x, cam.y) - cam.z) * (1 - Math.exp(-4 * Math.min(dt, 0.1)));
  computeMatrices(cam);
}

/** Average surface height around (x, y), from a few samples: smooth enough to follow. */
export function groundHeight(world, x, y) {
  const W = world.width, H = world.height, top = world.top;
  let sum = 0, n = 0;
  for (let j = -6; j <= 6; j += 3) {
    for (let i = -6; i <= 6; i += 3) {
      const tx = Math.floor(x + i), ty = Math.floor(y + j);
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      sum += top[ty * W + tx] + 1;
      n++;
    }
  }
  return n ? sum / n : LEVELS / 2;
}

export function setAspect(cam, width, height) {
  cam.aspect = width / Math.max(1, height);
}

function computeMatrices(cam) {
  const ct = Math.cos(cam.tilt), st = Math.sin(cam.tilt);
  const hx = Math.sin(cam.turn), hy = -Math.cos(cam.turn); // heading on the ground
  const f = cam.forward, s = cam.right, u = cam.up, e = cam.eye;
  f[0] = hx * ct; f[1] = hy * ct; f[2] = -st;
  // Right = up x forward (not forward x up): y grows to the south, so this is what puts east on
  // the right when looking north. u = forward x right.
  s[0] = -hy; s[1] = hx; s[2] = 0;
  u[0] = f[1] * s[2] - f[2] * s[1]; u[1] = f[2] * s[0] - f[0] * s[2]; u[2] = f[0] * s[1] - f[1] * s[0];
  e[0] = cam.x - f[0] * cam.distance; e[1] = cam.y - f[1] * cam.distance; e[2] = cam.z - f[2] * cam.distance;
  // Haze: starts a little beyond the point looked at and is complete well behind it, so
  // nothing pops in at the edge. Zoomed far out, the whole map fits before the haze.
  const d = cam.distance;
  cam.fogStart = d * 0.65 + 5;
  cam.fogEnd = d * 1.9 + 50;
  cam.near = Math.max(0.5, d * 0.05);
  cam.far = cam.fogEnd + 20;
  perspective(cam.proj, cam.fov, cam.aspect, cam.near, cam.far);
  viewFromBasis(cam.view, e, s, u, f);
  multiply(cam.viewProj, cam.proj, cam.view);
  frustumPlanes(cam.planes, cam.viewProj);
}

/**
 * The ray through screen point (sx, sy) of a view `width` by `height` (any unit, as long as it
 * matches): origin in o, direction (not unit length) in d.
 */
export function screenRay(cam, sx, sy, width, height, o, d) {
  const t = Math.tan(cam.fov / 2);
  const nx = (2 * sx / width - 1) * t * cam.aspect, ny = (1 - 2 * sy / height) * t;
  const f = cam.forward, s = cam.right, u = cam.up;
  o[0] = cam.eye[0]; o[1] = cam.eye[1]; o[2] = cam.eye[2];
  d[0] = f[0] + s[0] * nx + u[0] * ny;
  d[1] = f[1] + s[1] * nx + u[1] * ny;
  d[2] = f[2] + s[2] * nx + u[2] * ny;
}

/** Where the ray through a screen point meets the level plane at height z. False if never. */
export function planePoint(cam, sx, sy, width, height, z, out, o = scratchO, d = scratchD) {
  screenRay(cam, sx, sy, width, height, o, d);
  if (d[2] > -1e-4) return false; // looking at or above the horizon
  const t = (z - o[2]) / d[2];
  if (t <= 0) return false;
  out[0] = o[0] + d[0] * t;
  out[1] = o[1] + d[1] * t;
  out[2] = z;
  return true;
}
const scratchO = new Float64Array(3), scratchD = new Float64Array(3);
