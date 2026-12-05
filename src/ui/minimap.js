// The minimap (milestone 6): the whole map from above in a small canvas at the top right, under
// the compass. It shows the ground by height, water, roads, woods and fields, the castles in their
// team colours, the fog of war in its three states (never seen dark, seen before dimmed), the
// player's workers as dots (other players' only where he watches), siege weapons as small squares
// and the camera's view as a frame that turns with the camera. A tap or a drag on it moves the
// camera there; a small button folds it away (and back).
//
// Cost: the ground picture is a canvas of one pixel per tile, kept aside and rewritten only for the
// chunks whose ground or whose fog changed (it is looked at when the minimap repaints, never per
// frame). The minimap repaints at most five times a second: the ground picture scaled in, then the
// dots and the frame. Nothing here changes the world.
//
// The pure parts are exported for the tests: minimapColours (the ground picture's pixels for a
// part of the map) and cameraFrame (where the corners of the screen meet the ground).

import { LEVELS, WATER, FLAG_PATH, MATERIALS, TOPSOIL, OBJ_PINE, OBJ_LEAF_TREE, OBJ_CROP, OBJ_BUSH, W_NONE, CHUNK } from '../sim/constants.js';
import { pieceAtColumn } from '../sim/piece-store.js';
import { ENGINE_NONE } from '../sim/engine-store.js';
import { sightVersionOf } from '../sim/sight.js';
import { groundTop } from '../render/ground.js';
import { LOOK } from '../render/palette.js';
import { TEAM_COLOURS } from '../render/models.js';
import { fogStateAt, FOG_NEVER, FOG_SEEN, visibleTo, SEE_WORKER, SEE_WEAPON } from '../render/fog.js';
import { planePoint } from '../render/camera.js';

const REPAINT_MS = 200;    // five times a second at most
const LOW = 6, HIGH = 26;  // ground heights mapped from the darkest to the lightest grass

const WOOD = [62, 118, 52];
const PIECE_SOLID = new Uint8Array(256);
for (let m = 0; m < MATERIALS.length; m++) PIECE_SOLID[m] = MATERIALS[m].piece ? 1 : 0;

/**
 * The ground picture's pixels for the tiles from (x0, y0) up to but not including (x1, y1), into
 * `rgba` (width * height * 4 bytes, one pixel per tile, row by row from the north): ground by
 * height (grass from dark low to light high, other ground in its own colour), water, roads, woods
 * and fields, castle pieces in their owner's colour; with the fog on, land player `player` has
 * never seen in the dark of mapNever and land seen before but not watched now dimmed. `look`: the
 * palette (LOOK by default).
 */
export function minimapColours(world, player, fogOn, rgba, x0, y0, x1, y1, look = LOOK) {
  const W = world.width, cells = world.cells, top = world.top, flags = world.flags;
  const atTile = world.objectAtTile, type = world.objects.type, pc = world.pieces;
  const mats = look.materials, never = look.fog.mapNever, keep = look.fog.mapDim;
  const gd = look.grassDark, gl = look.grassLight, road = look.road, field = look.field, water = look.water.shallow;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const t = y * W + x, o = t * 4;
      rgba[o + 3] = 255;
      const state = fogOn ? fogStateAt(world, player, t) : 2;
      if (state === FOG_NEVER) { rgba[o] = never[0]; rgba[o + 1] = never[1]; rgba[o + 2] = never[2]; continue; }
      const g = groundTop(world, t), b = t * LEVELS;
      let c;
      const tp = top[t];
      if (PIECE_SOLID[cells[b + tp]] === 1) {
        const s = pieceAtColumn(pc, t, tp);
        c = s >= 0 ? TEAM_COLOURS[pc.owner[s] % TEAM_COLOURS.length] : mats[cells[b + tp]].top;
      } else if (g + 1 < LEVELS && cells[b + g + 1] === WATER) c = water;
      else if ((flags[t] & FLAG_PATH) !== 0) c = road;
      else {
        const slot = atTile[t], ot = slot >= 0 ? type[slot] : 0;
        if (ot === OBJ_PINE || ot === OBJ_LEAF_TREE) c = WOOD;
        else if (ot === OBJ_CROP || ot === OBJ_BUSH) c = field;
        else if (cells[b + g] === TOPSOIL) {
          const k = Math.max(0, Math.min(1, (g - LOW) / (HIGH - LOW)));
          rgba[o] = gd[0] + (gl[0] - gd[0]) * k; rgba[o + 1] = gd[1] + (gl[1] - gd[1]) * k; rgba[o + 2] = gd[2] + (gl[2] - gd[2]) * k;
          c = null;
        } else c = (mats[cells[b + g]] || mats[TOPSOIL]).top;
      }
      if (c) { rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; }
      if (state === FOG_SEEN) {
        // Seen before: its brightness with a little of its colour, darker.
        const l = rgba[o] * 0.3 + rgba[o + 1] * 0.59 + rgba[o + 2] * 0.11;
        rgba[o] = (l + (rgba[o] - l) * keep) * 0.62; rgba[o + 1] = (l + (rgba[o + 1] - l) * keep) * 0.62; rgba[o + 2] = (l + (rgba[o + 2] - l) * keep) * 0.66;
      }
    }
  }
}

/**
 * Where the four corners of a `cssW` by `cssH` view meet the ground (the level plane at the height
 * the camera looks at), into `out` (8 numbers: x, y of the top left, top right, bottom right and
 * bottom left corners, in tiles). A corner above the horizon, or beyond the haze, is pulled in
 * along the ground to the end of the haze, so the frame stays a closed shape. Returns out.
 */
export function cameraFrame(cam, cssW, cssH, out) {
  const corners = [0, 0, cssW, 0, cssW, cssH, 0, cssH];
  const reach = cam.fogEnd;
  for (let k = 0; k < 4; k++) {
    const sx = corners[k * 2], sy = corners[k * 2 + 1];
    let ok = planePoint(cam, sx, sy, cssW, cssH, cam.z, P, O, D);
    const ex = cam.eye[0], ey = cam.eye[1];
    if (ok) {
      const dx = P[0] - ex, dy = P[1] - ey, d = Math.hypot(dx, dy);
      if (d > reach) { P[0] = ex + (dx / d) * reach; P[1] = ey + (dy / d) * reach; }
    } else {
      // Above the horizon: straight out along the ray's heading, as far as the haze.
      const dx = D[0], dy = D[1], d = Math.hypot(dx, dy) || 1;
      P[0] = ex + (dx / d) * reach; P[1] = ey + (dy / d) * reach;
      ok = true;
    }
    out[k * 2] = P[0]; out[k * 2 + 1] = P[1];
  }
  return out;
}
const P = new Float64Array(3), O = new Float64Array(3), D = new Float64Array(3);

/**
 * root: the HUD. world, player, cam; fogView (fog.js) for what may be shown; view(): the 3D view's
 * size in CSS pixels as [w, h]; onMove(): called when the minimap moves the camera.
 */
export function createMinimap(root, { world, player, cam, fogView, view, onMove = null }) {
  const W = world.width, H = world.height, chunks = world.chunksX * world.chunksY;
  const fogOn = !!(fogView && fogView.on);
  const box = document.createElement('div');
  box.className = 'minimap';
  box.innerHTML = `
    <canvas class="mm-map" aria-label="The map from above: tap or drag to look there"></canvas>
    <button type="button" class="mm-fold" title="Fold the map away" aria-label="Fold the map away">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path class="mm-i-fold" d="M5 8l5 5 5-5"/><path class="mm-i-map" d="M3 5l4.5-2 5 2L17 3v12l-4.5 2-5-2L3 17zM7.5 3v12M12.5 5v12"/></svg>
    </button>`;
  root.appendChild(box);
  const canvas = box.querySelector('.mm-map'), foldBtn = box.querySelector('.mm-fold');
  const ctx = canvas.getContext('2d');

  // The ground picture: one pixel per tile.
  const ground = document.createElement('canvas');
  ground.width = W; ground.height = H;
  const gctx = ground.getContext('2d');
  const rgba = new Uint8ClampedArray(W * H * 4);
  const chunkImage = gctx.createImageData(CHUNK, CHUNK);
  const groundVer = new Uint32Array(chunks), sightVer = new Uint32Array(chunks);
  let groundMade = false;
  const stats = { repaints: 0, chunkPaints: 0 };

  function refreshGround() {
    const cxs = world.chunksX;
    for (let c = 0; c < chunks; c++) {
      const gv = world.chunkVersion[c], sv = fogOn ? sightVersionOf(world, fogView.player, c) : 0;
      if (groundMade && gv === groundVer[c] && sv === sightVer[c]) continue;
      groundVer[c] = gv; sightVer[c] = sv;
      const cx = c % cxs, cy = (c - cx) / cxs, x0 = cx * CHUNK, y0 = cy * CHUNK;
      minimapColours(world, fogView ? fogView.player : player, fogOn, rgba, x0, y0, x0 + CHUNK, y0 + CHUNK);
      const d = chunkImage.data;
      for (let j = 0; j < CHUNK; j++) d.set(rgba.subarray(((y0 + j) * W + x0) * 4, ((y0 + j) * W + x0 + CHUNK) * 4), j * CHUNK * 4);
      gctx.putImageData(chunkImage, x0, y0);
      stats.chunkPaints++;
    }
    groundMade = true;
  }

  let folded = false, last = -1e9, pxW = 0, pxH = 0;
  const frame = new Float64Array(8);
  /** Repaints the minimap (at most five times a second unless forced). */
  function update(now, force = false) {
    if (folded || (!force && now - last < REPAINT_MS)) return false;
    last = now;
    const r = canvas.getBoundingClientRect();
    if (r.width < 2) return false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (w !== pxW || h !== pxH) { canvas.width = pxW = w; canvas.height = pxH = h; }
    refreshGround();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(ground, 0, 0, w, h);
    const sx = w / W, sy = h / H;
    // Workers: the player's, and others' only where he watches them.
    const ws = world.workers, dot = Math.max(2, Math.round(1.6 * dpr));
    for (let i = 0; i < ws.count; i++) {
      if (ws.state[i] === W_NONE) continue;
      const own = ws.owner[i] === player;
      if (!own && !visibleTo(fogView, SEE_WORKER, ws.owner[i], ws.x[i], ws.y[i])) continue;
      const c = TEAM_COLOURS[ws.owner[i] % TEAM_COLOURS.length];
      ctx.fillStyle = own ? `rgb(${c[0] + 60},${c[1] + 60},${Math.min(255, c[2] + 35)})` : `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.fillRect(Math.round((ws.x[i] + 0.5) * sx - dot / 2), Math.round((ws.y[i] + 0.5) * sy - dot / 2), dot, dot);
    }
    // Siege weapons: small squares with a dark rim.
    const en = world.engines, sq = Math.max(4, Math.round(3.2 * dpr));
    for (let e = 0; e < en.count; e++) {
      if (en.state[e] === ENGINE_NONE || !visibleTo(fogView, SEE_WEAPON, en.owner[e], en.x[e], en.y[e])) continue;
      const c = TEAM_COLOURS[en.owner[e] % TEAM_COLOURS.length];
      const px = Math.round((en.x[e] + 0.5) * sx - sq / 2), py = Math.round((en.y[e] + 0.5) * sy - sq / 2);
      ctx.fillStyle = 'rgba(20,22,28,0.9)';
      ctx.fillRect(px - 1, py - 1, sq + 2, sq + 2);
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.fillRect(px, py, sq, sq);
    }
    // The camera's view.
    const [vw, vh] = view();
    cameraFrame(cam, vw, vh, frame);
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const x = frame[k * 2] * sx, y = frame[k * 2 + 1] * sy;
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(20,22,28,0.55)';
    ctx.lineWidth = 3 * dpr;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 1.3 * dpr;
    ctx.stroke();
    stats.repaints++;
    return true;
  }

  // --- tap and drag: the camera goes there ---
  let dragging = -1;
  /** The map point under client point (cx, cy). */
  function mapPoint(cx, cy) {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(W, ((cx - r.left) / r.width) * W)), Math.max(0, Math.min(H, ((cy - r.top) / r.height) * H))];
  }
  function lookAt(cx, cy) {
    const [x, y] = mapPoint(cx, cy);
    cam.goal.x = x; cam.goal.y = y;
    if (onMove) onMove(x, y);
    // (The frame follows at the next repaint: still at most five a second, also while dragging.)
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button > 0) return;
    e.preventDefault();
    dragging = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not every pointer can be captured */ }
    lookAt(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointermove', (e) => { if (e.pointerId === dragging) lookAt(e.clientX, e.clientY); });
  const end = (e) => { if (e.pointerId === dragging) dragging = -1; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });

  function setFolded(on) {
    folded = !!on;
    box.classList.toggle('folded', folded);
    foldBtn.title = folded ? 'Show the map' : 'Fold the map away';
    foldBtn.setAttribute('aria-label', foldBtn.title);
    if (!folded) { last = -1e9; }
    return folded;
  }
  foldBtn.addEventListener('click', () => { setFolded(!folded); foldBtn.blur(); });

  return {
    update, element: box, canvas, stats,
    get folded() { return folded; },
    setFolded,
    /** Where a map point is on the page (client pixels), for the automated checks. */
    clientPoint(x, y) { const r = canvas.getBoundingClientRect(); return [r.left + (x / W) * r.width, r.top + (y / H) * r.height]; },
  };
}
