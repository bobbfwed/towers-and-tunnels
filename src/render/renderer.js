// Ties the drawing together: ground, objects and worker figures, then the blended layers (blob
// shadows, water, the player's workers seen through what hides them, far-away worker pins, the
// scroll editor's marks on the ground (trail.js), and the markers around workers last, over
// everything). Keeps the counters
// shown in the statistics panel and the benchmark, and adapts the resolution to the frame time:
// the canvas is drawn at min(devicePixelRatio, 2) times a scale between 0.5 and 1 that goes down
// when frames run slow and creeps back up when there is room. The panels stay sharp because
// they are DOM.

import { createTerrain } from './terrain.js';
import { createObjectLayer } from './objects.js';
import { createPieceLayer } from './pieces.js';
import { createFigureLayer } from './figures.js';
import { createMarkerLayer } from './markers.js';
import { createTrailLayer } from './trail.js';
import { createEngineLayer } from './engines.js';
import { createEffectsLayer } from './effects.js';
import { createUnderground } from './underground.js';
import { setAspect } from './camera.js';
import { deviceName, VARIANT_PLAIN, VARIANT_CUT, VARIANT_GHOST, setShaderDefines } from './gl.js';
import { createFogView } from './fog.js';
import { createCloudLayer, fogDefines } from './cloud.js';
import { quarterForTurn, cutFor, createCut, glidingCut } from './cut.js';
import { LOOK } from './palette.js';

// How the world is seen (setView): the surface, the cutaway, the overhead X-ray.
export const VIEW_SURFACE = 0, VIEW_CUT = 1, VIEW_XRAY = 2;
const XRAY_BUDGET_MS = 3;      // X-ray layer rebuilds per frame
const XRAY_START_BUDGET_MS = 12; // the first frame after switching it on

const SCALE_MIN = 0.5, SCALE_MAX = 1;
const WINDOW = 30;            // frames per judgement of the frame time
const REBUILD_BUDGET_MS = 3;  // chunk rebuilds per frame, once the world is drawn
const START_BUDGET_MS = 12;   // while the first build is still going

/**
 * fixedScale: keep the resolution scale (0: adapt); onContextLost(): the graphics card was taken
 * back; markerScale: size factor of the markers (a little bigger on touch screens); fog: the fog
 * of war (milestone 6) on or off, fixed for the renderer's life (the shaders are made with it).
 */
export function createRenderer(canvas, world, { fixedScale = 0, onContextLost = null, markerScale = 1, fog = false } = {}) {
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
  // The fog of war (milestone 6): what the player at this screen may see (fog.js; every layer
  // asks it), and with the fog on, every program made with the fog's defines and the cloud layer.
  const fogView = createFogView(world, 0, fog);
  setShaderDefines(fog ? fogDefines(look) : '');
  const terrain = createTerrain(gl, world, look);
  const objects = createObjectLayer(gl, world, look, fogView);
  const pieces = createPieceLayer(gl, world, look, objects.boxes, fogView); // castles, sharing the objects' solids
  const figures = createFigureLayer(gl, world, look, fogView);
  const markers = createMarkerLayer(gl, world, { scale: markerScale, fogView });
  const trail = createTrailLayer(gl); // the scroll editor's marks on the ground (empty otherwise)
  const engines = createEngineLayer(gl, world, look, fogView); // siege weapons and their sites (milestone 5)
  const effects = createEffectsLayer(gl, world, fogView);      // shots, hits, landing rings, keep rings
  const cloud = fog ? createCloudLayer(gl, world, fogView, look) : null;
  let underground = null; // made the first time a view needs it
  const haze = look.haze;

  const stats = {
    fps: 0, frameMs: 0, cpuMs: 0, chunksDrawn: 0, triangles: 0, drawCalls: 0,
    rebuilds: 0, rebuildMs: 0, objectRebuilds: 0, scale: fixedScale || 1,
    width: 0, height: 0, device: deviceName(gl), chunks: terrain.chunkCount,
    figures: 0, figureMs: 0, markerMs: 0, markerQuads: 0,
  };

  // The view, as the page sets it (setView), and what each frame works out from it: the
  // program variant, the cut (it follows the camera's turn) and the ghost colours.
  const view = {
    mode: VIEW_SURFACE, variant: VARIANT_PLAIN,
    cutX: 0, cutY: 0,          // the tile the cut goes through
    depthLimit: 255,           // X-ray: show down to this many levels below the surface
    player: 0, allKnown: false,
    quarter: -1, cut: createCut(), plane: new Float32Array([0, 0, 0, 1]),
    // While the cut follows a worker: the point it glides with (NaN when not following), and the
    // shift of the plane from its slice's edge worked out from it (cut.js, glidingCut).
    cutFx: NaN, cutFy: NaN, cutShift: 0,
    // The ghost row (0.1.01): the row of tiles in front of the cut, drawn see-through. Workers in
    // it are drawn (the figures, their pins and markers use this plane, one tile nearer the
    // camera); the ground, objects and pieces keep the cut's own plane.
    figurePlane: new Float32Array([0, 0, 0, 1]), ghostRow: false,
    ghost: new Float32Array(look.xray.ghost.map((v) => v / 255)), ghostMix: look.xray.ghostShare,
    xrayFresh: false,
  };
  const xrayBg = look.xray.background, cutBg = look.cut.background;
  const glide = { tile: 0, shift: 0, axis: 1 }; // scratch for glidingCut

  /** Changes the view; fields left out stay as they are. */
  function setView({ mode, cutX, cutY, cutFx, cutFy, depthLimit, player, allKnown } = {}) {
    if (cutFx !== undefined) view.cutFx = cutFx;
    if (cutFy !== undefined) view.cutFy = cutFy;
    if (mode !== undefined && mode !== view.mode) {
      view.mode = mode;
      view.variant = mode === VIEW_CUT ? VARIANT_CUT : mode === VIEW_XRAY ? VARIANT_GHOST : VARIANT_PLAIN;
      if (mode === VIEW_XRAY) view.xrayFresh = true;
      if (mode !== VIEW_SURFACE && !underground) underground = createUnderground(gl, world, look, terrain, fogView);
    }
    if (cutX !== undefined) view.cutX = Math.max(0, Math.min(world.width - 1, cutX | 0));
    if (cutY !== undefined) view.cutY = Math.max(0, Math.min(world.height - 1, cutY | 0));
    if (depthLimit !== undefined) view.depthLimit = depthLimit;
    if ((player !== undefined && player !== view.player) || (allKnown !== undefined && allKnown !== view.allKnown)) {
      if (player !== undefined) { view.player = player; fogView.player = player; }
      if (allKnown !== undefined) view.allKnown = allKnown;
      if (underground) underground.invalidate();
    }
  }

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
   * frame (for the figures' smoothing). overlay: what the markers show, or null for none:
   * { player, selected (Uint8Array by worker slot, 1 = selected, or null), hover (a slot or -1) };
   * with an overlay the player's hidden workers also show through what hides them.
   */
  function draw(cam, time, alpha = 0, dt = 1 / 60, overlay = null) {
    if (lost) return;
    const now = performance.now();
    // The first build makes slow frames on purpose: judge the frame time only after it.
    if (lastTime && terrain.ready) adaptScale(now - lastTime);
    lastTime = now;
    resize();
    setAspect(cam, canvas.width, canvas.height);

    stats.chunksDrawn = 0; stats.triangles = 0; stats.drawCalls = 0;
    if (cloud) cloud.update(now);
    terrain.update(cam.x, cam.y, terrain.ready ? REBUILD_BUDGET_MS : START_BUDGET_MS, stats);
    objects.update(stats);
    pieces.update(time, alpha, view.player);
    engines.update();
    effects.update(alpha);
    figures.update(cam, alpha, dt, canvas.clientHeight || 1);
    stats.figures = figures.stats.drawn;
    stats.figureMs = figures.stats.ms;
    const cssW = canvas.clientWidth || 1, cssH = canvas.clientHeight || 1;

    const mode = view.mode;
    if (mode === VIEW_CUT) {
      // The cut faces the camera: its direction follows the turn (with a little hysteresis), and
      // it stays through the same tile of the map.
      view.quarter = quarterForTurn(cam.turn, view.quarter);
      let shift = 0;
      if (view.cutFx === view.cutFx && view.cutFy === view.cutFy) {
        // Following a worker: the plane glides with it; the slice is the row it runs through.
        // (Quarters 0 and 2 cut along a row, so they move along y.)
        const rows = view.quarter % 2 === 0 ? world.height : world.width;
        glidingCut(view.quarter, view.cutFx, view.cutFy, rows, glide);
        if (glide.axis === 1) view.cutY = glide.tile; else view.cutX = glide.tile;
        shift = glide.shift;
      }
      cutFor(view.quarter, view.cutX, view.cutY, world, view.cut);
      view.plane.set(view.cut.plane);
      view.plane[3] += view.cut.side * shift;
      view.cutShift = shift;
      // The ghost row exists unless the cut's slice is the map's last row toward the camera.
      const near = view.cut.slice + view.cut.side, rows = view.cut.axis === 1 ? world.height : world.width;
      view.ghostRow = near >= 0 && near < rows;
      view.figurePlane.set(view.plane);
      if (view.ghostRow) view.figurePlane[3] += view.cut.side;
    }
    if (overlay) markers.update(cam, cssW, cssH, figures, overlay, view);
    stats.markerMs = overlay ? markers.stats.ms : 0;
    stats.markerQuads = overlay ? markers.stats.quads : 0;

    gl.viewport(0, 0, canvas.width, canvas.height);
    const bg = mode === VIEW_XRAY ? xrayBg : haze;
    gl.clearColor(bg[0] / 255, bg[1] / 255, bg[2] / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // The cutaway leaves an empty space where the land was taken away: dark at the bottom of
    // the screen, so the cut face stands out, fading into the haze at the top.
    if (mode === VIEW_CUT) underground.drawBackground(haze, cutBg, 0.2, 0.75);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Ground faces are wound counter-clockwise in map coordinates; the view flips handedness
    // (y grows to the south), so on screen their fronts are clockwise.
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CW);
    gl.cullFace(gl.BACK);
    terrain.cull(cam, mode === VIEW_CUT ? view.plane : null);
    terrain.drawGround(cam, stats, view);

    gl.disable(gl.CULL_FACE); // models may hang parts upside down
    objects.draw(cam, stats, view);
    pieces.draw(cam, stats, view);
    engines.draw(cam, alpha, stats, view);
    if (mode === VIEW_CUT) underground.drawCutFace(cam, stats, view);

    if (mode !== VIEW_XRAY) {
      // Figure faces are wound like the ground's.
      gl.enable(gl.CULL_FACE);
      if (overlay) {
        // The player's workers behind a wall, a tree or a hill: a faint shape through it. Drawn
        // before the figures, so only the ground and the objects can hide a worker (one worker
        // standing behind another does not count), and the figures then cover it wherever they
        // are seen.
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        figures.drawSeeThrough(cam, stats, view, overlay.player);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      figures.drawFigures(cam, time, stats, view);
      gl.disable(gl.CULL_FACE);
    }
    // The bank of cloud over land never seen, last of the solid things (one draw call).
    if (cloud) cloud.draw(cam, time, stats, view);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (mode !== VIEW_XRAY) figures.drawShadows(cam, stats, view);
    gl.enable(gl.CULL_FACE);
    terrain.drawWater(cam, time, stats, view);
    gl.disable(gl.CULL_FACE);
    effects.draw(cam, alpha, stats, view);
    // The ghost row in front of the cut face, see-through over everything behind it (one draw).
    if (mode === VIEW_CUT && view.ghostRow) underground.drawGhostRow(cam, stats, view);
    if (mode === VIEW_XRAY) {
      // The plan of what is known underground, over the ghost; then the workers on top of
      // everything (bright underground, faint on the surface), so the depth starts afresh.
      gl.disable(gl.DEPTH_TEST);
      underground.drawXray(cam, stats, view, view.xrayFresh ? XRAY_START_BUDGET_MS : XRAY_BUDGET_MS);
      view.xrayFresh = false;
      pieces.drawLines(cam, stats, view, true); // the castle's outlines over the plan
      figures.drawShadows(cam, stats, view); // in the X-ray: a glow under workers underground
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
      figures.drawFigures(cam, time, stats, view);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
    }
    figures.drawPins(cam, cssW, cssH, stats, view);
    if (mode !== VIEW_XRAY) pieces.drawLines(cam, stats, view, false); // ruins waiting to be rebuilt
    if (trail.count) trail.draw(cam, stats);
    if (overlay) markers.draw(cam, cssW, cssH, stats);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    stats.cpuMs = performance.now() - now;
    stats.frameMs = smoothMs;
    stats.fps = 1000 / smoothMs;
  }

  return {
    gl, stats, draw, figures, markers, trail, pieces, engines, effects, setView, view, fogView, cloud,
    get underground() { return underground; },
    get ready() { return terrain.ready && objects.ready && pieces.ready; },
    get lost() { return lost; },
    get scale() { return scale; },
    get builtChunks() { return terrain.builtCount; },
  };
}
