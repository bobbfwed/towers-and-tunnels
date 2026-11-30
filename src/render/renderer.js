// Ties the drawing together: ground, objects and worker figures, then the blended layers (blob
// shadows, water, far-away worker pins). Keeps the counters
// shown in the statistics panel and the benchmark, and adapts the resolution to the frame time:
// the canvas is drawn at min(devicePixelRatio, 2) times a scale between 0.5 and 1 that goes down
// when frames run slow and creeps back up when there is room. The panels stay sharp because
// they are DOM.

import { createTerrain } from './terrain.js';
import { createObjectLayer } from './objects.js';
import { createFigureLayer } from './figures.js';
import { setAspect } from './camera.js';
import { deviceName } from './gl.js';
import { LOOK } from './palette.js';

const SCALE_MIN = 0.5, SCALE_MAX = 1;
const WINDOW = 30;            // frames per judgement of the frame time
const REBUILD_BUDGET_MS = 3;  // chunk rebuilds per frame, once the world is drawn
const START_BUDGET_MS = 12;   // while the first build is still going

export function createRenderer(canvas, world, { fixedScale = 0, onContextLost = null } = {}) {
  const gl = canvas.getContext('webgl2', {
    antialias: true, alpha: false, depth: true, stencil: false,
    powerPreference: 'high-performance', preserveDrawingBuffer: false,
  });
  if (!gl) throw new Error('This browser cannot draw WebGL 2.');

  let lost = false;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
    if (onContextLost) onContextLost();
  });

  const look = LOOK;
  const terrain = createTerrain(gl, world, look);
  const objects = createObjectLayer(gl, world, look);
  const figures = createFigureLayer(gl, world, look);
  const haze = look.haze;

  const stats = {
    fps: 0, frameMs: 0, cpuMs: 0, chunksDrawn: 0, triangles: 0, drawCalls: 0,
    rebuilds: 0, rebuildMs: 0, objectRebuilds: 0, scale: fixedScale || 1,
    width: 0, height: 0, device: deviceName(gl), chunks: terrain.chunkCount,
    figures: 0, figureMs: 0,
  };

  // Resolution scale state.
  let scale = fixedScale || 1;
  let ceiling = SCALE_MAX, ceilingFrames = 0, cooldown = 0;
  const intervals = new Float32Array(WINDOW), sorted = new Float32Array(WINDOW);
  let intervalCount = 0, refreshMs = 1000 / 60, lastTime = 0, smoothMs = 16.7;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr * scale));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    stats.width = w;
    stats.height = h;
  }

  /** Judges the last frames' times and nudges the scale. Gentle, to avoid flicker. */
  function adaptScale(intervalMs) {
    if (intervalMs > 0 && intervalMs < 250) {
      intervals[intervalCount++] = intervalMs;
      smoothMs += (intervalMs - smoothMs) * 0.1;
    }
    if (ceilingFrames > 0 && --ceilingFrames === 0) ceiling = SCALE_MAX;
    if (cooldown > 0) cooldown--;
    if (intervalCount < WINDOW) return;
    intervalCount = 0;
    sorted.set(intervals);
    sorted.sort(); // typed arrays sort as numbers
    const median = sorted[WINDOW >> 1];
    // The screen's refresh interval: the quickest steady frame time seen (browsers wait for
    // the screen, so a frame never comes sooner than that).
    if (median < refreshMs) refreshMs = Math.max(median, 6);
    if (fixedScale) return;
    if (median > refreshMs * 1.25 && scale > SCALE_MIN) {
      // Too slow: step down, and do not climb back above this for a while.
      ceiling = scale - 0.05;
      ceilingFrames = 900;
      scale = Math.max(SCALE_MIN, Math.round((scale - 0.1) * 100) / 100);
      cooldown = 60;
    } else if (median < refreshMs * 1.08 && scale < Math.min(SCALE_MAX, ceiling) && cooldown === 0) {
      scale = Math.min(SCALE_MAX, ceiling, Math.round((scale + 0.05) * 100) / 100);
      cooldown = 120;
    }
    stats.scale = scale;
  }

  /**
   * Draws one frame. time in seconds (the water's ripple, the figures' flailing); alpha: how far
   * the simulation is between its last tick and the next (0 to 1); dt: seconds since the last
   * frame (for the figures' smoothing).
   */
  function draw(cam, time, alpha = 0, dt = 1 / 60) {
    if (lost) return;
    const now = performance.now();
    // The first build makes slow frames on purpose: judge the frame time only after it.
    if (lastTime && terrain.ready) adaptScale(now - lastTime);
    lastTime = now;
    resize();
    setAspect(cam, canvas.width, canvas.height);

    stats.chunksDrawn = 0; stats.triangles = 0; stats.drawCalls = 0;
    terrain.update(cam.x, cam.y, terrain.ready ? REBUILD_BUDGET_MS : START_BUDGET_MS, stats);
    objects.update(stats);
    figures.update(cam, alpha, dt, canvas.clientHeight || 1);
    stats.figures = figures.stats.drawn;
    stats.figureMs = figures.stats.ms;

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(haze[0] / 255, haze[1] / 255, haze[2] / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Ground faces are wound counter-clockwise in map coordinates; the view flips handedness
    // (y grows to the south), so on screen their fronts are clockwise.
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CW);
    gl.cullFace(gl.BACK);
    terrain.cull(cam);
    terrain.drawGround(cam, stats);

    gl.disable(gl.CULL_FACE); // models may hang parts upside down
    objects.draw(cam, stats);

    // Figure faces are wound like the ground's.
    gl.enable(gl.CULL_FACE);
    figures.drawFigures(cam, time, stats);
    gl.disable(gl.CULL_FACE);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    figures.drawShadows(cam, stats);
    gl.enable(gl.CULL_FACE);
    terrain.drawWater(cam, time, stats);
    gl.disable(gl.CULL_FACE);
    figures.drawPins(cam, canvas.clientWidth || 1, canvas.clientHeight || 1, stats);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    stats.cpuMs = performance.now() - now;
    stats.frameMs = smoothMs;
    stats.fps = 1000 / smoothMs;
  }

  return {
    gl, stats, draw, figures,
    get ready() { return terrain.ready && objects.ready; },
    get lost() { return lost; },
    get scale() { return scale; },
    get builtChunks() { return terrain.builtCount; },
  };
}
