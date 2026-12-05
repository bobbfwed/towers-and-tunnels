// Castle pieces on screen (milestone 4): every standing piece of world.pieces as a model
// (piece-models.js) made of copies of the solid in boxes.js, falling pieces gliding down between
// ticks and tilting a little for show, a short burst of debris and a puff of dust where a piece
// breaks, and thin outlines: of the pieces in the X-ray (so tunnels under a wall can be judged),
// and of a missing piece where its ruin waits to be rebuilt (for its owner, in every view).
//
// Draw calls, so a castle costs little:
//   - one batch of copies per castle (a piece belongs to the castle whose centre is nearest),
//     rebuilt only when one of its pieces appears, goes, moves or changes its damage stage (a
//     small signature per castle is compared every frame; the copies are not touched otherwise);
//   - one batch for what moves: falling pieces and debris, rebuilt every frame only while
//     something falls or flies, empty and not drawn otherwise;
//   - one draw of lines (ruin outlines, and in the X-ray the pieces' outlines), only when there
//     is something to outline.
// The rules do not rotate pieces; the tilt of a falling one and the debris are the picture's own.
//
// The layer also notices pieces that start to fall or break (comparing each slot with what it
// held last frame) and keeps them in `events` for the page's message line.

import { PIECES, PIECE_PALISADE, PIECE_KEEP, PIECE_DOOR, RES_WOOD } from '../sim/constants.js';
import { P_NONE, P_STANDING, P_FALLING } from '../sim/piece-store.js';
import { addCopy, clearBatch } from './boxes.js';
import { createVariants, VIEW_GLSL } from './gl.js';
import { boxVisible, boxDistance } from './mat.js';
import { TEAM_COLOURS } from './models.js';
import { visibleTo, SEE_PIECE, SEE_INFO } from './fog.js';
import {
  buildPieceModel, createPartList, damageStage, isReinforced, frontAway, frontToward, PART_FLOATS,
  PIECE_COLOURS,
} from './piece-models.js';

const MAX_DEBRIS = 160;          // boxes in flight at most (the oldest give way)
const DEBRIS_LIFE = 0.85;        // seconds
const DUST_LIFE = 0.7;
const GRAVITY = 15;              // levels per second per second
const DECOR_HEIGHT = 5;          // banners and battlements reach this far above a piece's box
const TILT_PER_LEVEL = 0.035;    // radians of lean per level fallen (for show)
const TILT_MAX = 0.16;

function hash(a, b) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}
const mix = (h, v) => (Math.imul(h ^ (v | 0), 0x01000193) + 0x9e3779b1) | 0;

/**
 * gl: the WebGL 2 context (null in tests: then no lines are drawn). boxes: the solids (boxes.js,
 * shared with the objects layer). look: the palette.
 */
export function createPieceLayer(gl, world, look, boxes, fv = null) {
  /**
   * The fog of war (fog.js): a piece shows once any of its tiles has been seen (the ground's
   * shader greys it where it is not watched); debris and dust only where its tiles are watched.
   */
  const pieceVisible = (s, kind = SEE_PIECE) => {
    const pc = world.pieces;
    return visibleTo(fv, kind, pc.owner[s], pc.x[s], pc.y[s], pc.x[s] + pc.sx[s] - 1, pc.y[s] + pc.sy[s] - 1);
  };
  const castles = world.castles;
  const groups = Math.max(1, castles.length);
  const batches = [], sig = new Int32Array(groups), built = new Uint8Array(groups);
  const bounds = new Float32Array(groups * 6);
  for (let g = 0; g < groups; g++) batches.push(boxes.createBatch(256));
  const moving = boxes.createBatch(256);
  const parts = createPartList(160);
  const stats = { rebuilds: 0, standing: 0, falling: 0, debris: 0, copies: 0, lines: 0 };
  let player = 0;

  // --- what each slot held last frame, to notice falls and breaks ---
  let cap = 0, seenState = null, seenKind, seenOwner, seenX, seenY, seenZ, seenSx, seenSy, seenSz, seenMat, seenDrawZ;
  let seenCount = 0;
  function growSeen(n) {
    const c = Math.max(64, n, cap * 2);
    const grow = (a, T) => { const b = new T(c); if (a) b.set(a); return b; };
    seenState = grow(seenState, Uint8Array); seenKind = grow(seenKind, Uint8Array); seenOwner = grow(seenOwner, Uint8Array);
    seenX = grow(seenX, Uint16Array); seenY = grow(seenY, Uint16Array); seenZ = grow(seenZ, Uint8Array);
    seenSx = grow(seenSx, Uint8Array); seenSy = grow(seenSy, Uint8Array); seenSz = grow(seenSz, Uint8Array);
    seenMat = grow(seenMat, Uint8Array); seenDrawZ = grow(seenDrawZ, Float32Array);
    cap = c;
  }
  growSeen(world.pieces.capacity);
  let primed = false;
  /** Pieces that started to fall or broke since the page last took them: { kind, owner, x, y, z, what }. */
  const events = [];

  // --- debris ---
  const dx0 = new Float32Array(MAX_DEBRIS), dy0 = new Float32Array(MAX_DEBRIS), dz0 = new Float32Array(MAX_DEBRIS);
  const dvx = new Float32Array(MAX_DEBRIS), dvy = new Float32Array(MAX_DEBRIS), dvz = new Float32Array(MAX_DEBRIS);
  const dsize = new Float32Array(MAX_DEBRIS), dborn = new Float64Array(MAX_DEBRIS), dlife = new Float32Array(MAX_DEBRIS);
  const dfloor = new Float32Array(MAX_DEBRIS), dturn = new Float32Array(MAX_DEBRIS), dkind = new Uint8Array(MAX_DEBRIS);
  const dcol = new Uint8Array(MAX_DEBRIS * 3);
  let nextDebris = 0, debrisAlive = 0;

  /** The castle (group) a piece is drawn with: its own, else the nearest. */
  function groupOf(s) {
    const pc = world.pieces;
    const k = pc.castle[s];
    if (k < castles.length) return k;
    let best = 0, bestD = Infinity;
    for (let c = 0; c < castles.length; c++) {
      const ddx = castles[c].x - pc.x[s], ddy = castles[c].y - pc.y[s], d = ddx * ddx + ddy * ddy;
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  /** Does a palisade stand beside piece s (east or west: 1, north or south: 2)? For the row's direction. */
  function palisadeRow(s) {
    const pc = world.pieces, W = world.width, x = pc.x[s], y = pc.y[s], z = pc.z[s];
    const is = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= W || ty >= world.height) return false;
      for (let l = pc.head[ty * W + tx]; l !== -1; l = pc.linkNext[l]) {
        const o = pc.linkPiece[l];
        if (o !== s && pc.state[o] === P_STANDING && pc.kind[o] === PIECE_PALISADE && Math.abs(pc.z[o] - z) <= 1) return true;
      }
      return false;
    };
    if (is(x - 1, y) || is(x + 1, y)) return 1;
    if (is(x, y - 1) || is(x, y + 1)) return 2;
    return 0;
  }

  /** Model options of piece s: its outer face, stage, reinforcement, team, the viewer's door. */
  const opts = { front: 0, stage: 0, reinforced: false, team: null, enemy: false, cluster: false, seed: 0 };
  function optionsOf(s) {
    const pc = world.pieces;
    const kind = pc.kind[s], g = groupOf(s), c = castles[g];
    const x = pc.x[s], y = pc.y[s], sx = pc.sx[s], sy = pc.sy[s];
    opts.stage = damageStage(pc.health[s], pc.full[s]);
    opts.reinforced = isReinforced(pc.health[s], pc.full[s]);
    opts.team = TEAM_COLOURS[pc.owner[s] % TEAM_COLOURS.length];
    opts.enemy = pc.owner[s] !== player;
    opts.seed = hash(s * 977 + x, y * 131 + kind);
    opts.cluster = false;
    if (!c) opts.front = 0;
    else if (kind === PIECE_KEEP) opts.front = frontToward(x, y, sx, sy, c.gateX + 0.5, c.gateY + 0.5);
    else opts.front = frontAway(x, y, sx, sy, c.x + 0.5, c.y + 0.5);
    if (kind === PIECE_PALISADE) {
      const row = palisadeRow(s);
      opts.cluster = row === 0;
      opts.front = row === 2 ? 1 : 0;
    }
    return opts;
  }

  /** The signature of a standing piece: what its model depends on. */
  function pieceSig(h, s) {
    const pc = world.pieces;
    h = mix(h, s | (pc.kind[s] << 16) | (pc.owner[s] << 24));
    h = mix(h, pc.x[s] | (pc.y[s] << 16));
    h = mix(h, pc.z[s] | (pc.sx[s] << 8) | (pc.sy[s] << 16) | (pc.sz[s] << 24));
    h = mix(h, damageStage(pc.health[s], pc.full[s]) | (isReinforced(pc.health[s], pc.full[s]) ? 4 : 0)
      | (pc.kind[s] === PIECE_PALISADE ? palisadeRow(s) << 3 : 0) | (pc.kind[s] === PIECE_DOOR && pc.owner[s] !== player ? 32 : 0)
      | (pieceVisible(s) ? 64 : 0));
    return h;
  }

  /** Adds piece s's model to `batch`, its foot at height z, leaning by `tilt` toward (tx, ty) and turned by `spin`. */
  function addPiece(batch, s, z, tilt = 0, tx = 0, ty = 0, spin = 0) {
    const pc = world.pieces;
    const n = buildPieceModel(parts, pc.kind[s], pc.sx[s], pc.sy[s], pc.sz[s], optionsOf(s));
    const f = parts.f, ox = pc.x[s], oy = pc.y[s], hx = pc.sx[s] / 2, hy = pc.sy[s] / 2;
    const c = Math.cos(spin), sn = Math.sin(spin);
    for (let k = 0; k < n; k++) {
      const i = k * PART_FLOATS;
      let px = f[i], py = f[i + 1];
      if (tilt !== 0 || spin !== 0) {
        const lean = tilt * (f[i + 2] + f[i + 5] * 0.5);
        const rx = px - hx, ry = py - hy;
        px = hx + c * rx - sn * ry + tx * lean;
        py = hy + sn * rx + c * ry + ty * lean;
      }
      addCopy(batch, ox + px, oy + py, z + f[i + 2], f[i + 3], f[i + 4], f[i + 5], spin, f[i + 7], f[i + 8], f[i + 9], f[i + 6]);
    }
  }

  function buildGroup(g) {
    const pc = world.pieces, batch = batches[g];
    clearBatch(batch);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let s = 0; s < pc.count; s++) {
      if (pc.state[s] !== P_STANDING || groupOf(s) !== g || !pieceVisible(s)) continue;
      addPiece(batch, s, pc.z[s]);
      x0 = Math.min(x0, pc.x[s] - 1); y0 = Math.min(y0, pc.y[s] - 1); z0 = Math.min(z0, pc.z[s] - 1);
      x1 = Math.max(x1, pc.x[s] + pc.sx[s] + 1); y1 = Math.max(y1, pc.y[s] + pc.sy[s] + 1);
      z1 = Math.max(z1, pc.z[s] + pc.sz[s] + DECOR_HEIGHT);
    }
    bounds.set([x0, y0, z0, x1, y1, z1], g * 6);
    boxes.upload(batch);
    stats.rebuilds++;
  }

  // --- debris and dust ---
  function spawnDebris(x, y, z, sx, sy, sz, material, kind) {
    const cells = sx * sy * sz;
    const n = Math.max(6, Math.min(22, Math.round(6 + cells * 0.1)));
    const seed = hash(x * 31 + y, z * 7 + kind + (nextDebris << 8));
    const r = (k) => hash(seed, k) / 4294967296;
    const wood = material === RES_WOOD;
    const cols = wood ? [PIECE_COLOURS.wood, PIECE_COLOURS.woodDark, PIECE_COLOURS.woodLight] : [PIECE_COLOURS.body, PIECE_COLOURS.light, PIECE_COLOURS.dark];
    const cx = x + sx / 2, cy = y + sy / 2, now = clock;
    for (let k = 0; k < n + 6; k++) {
      const d = nextDebris;
      nextDebris = (nextDebris + 1) % MAX_DEBRIS;
      const dust = k >= n;
      const px = x + sx * r(k * 7), py = y + sy * r(k * 7 + 1);
      dx0[d] = dust ? x + sx * (0.2 + 0.6 * r(k * 7)) : px;
      dy0[d] = dust ? y + sy * (0.2 + 0.6 * r(k * 7 + 1)) : py;
      dz0[d] = z + (dust ? 0.2 : sz * (0.3 + 0.7 * r(k * 7 + 2)));
      const ox = px - cx, oy = py - cy, len = Math.hypot(ox, oy) || 1, speed = dust ? 0.6 : 1.6 + 2.4 * r(k * 7 + 3);
      dvx[d] = (ox / len) * speed + (r(k * 7 + 4) - 0.5);
      dvy[d] = (oy / len) * speed + (r(k * 7 + 5) - 0.5);
      dvz[d] = dust ? 0.7 : 2 + 3 * r(k * 7 + 6);
      // Dust: small puffs (opaque boxes, so kept small and short-lived, or they read as rocks).
      dsize[d] = dust ? 0.45 + 0.25 * r(k + 90) + Math.min(0.4, Math.max(sx, sy) * 0.08) : 0.16 + 0.26 * r(k + 90);
      dborn[d] = now;
      dlife[d] = (dust ? DUST_LIFE : DEBRIS_LIFE) * (0.75 + 0.25 * r(k + 60));
      dfloor[d] = z;
      dturn[d] = r(k + 70) * 6.28;
      dkind[d] = dust ? 1 : 0;
      const c = dust ? [222, 214, 198] : cols[k % 3];
      dcol[d * 3] = c[0]; dcol[d * 3 + 1] = c[1]; dcol[d * 3 + 2] = c[2];
    }
    debrisAlive = MAX_DEBRIS; // looked at again next frame
  }

  function addDebris(batch, now) {
    let alive = 0;
    for (let d = 0; d < MAX_DEBRIS; d++) {
      if (dlife[d] <= 0) continue;
      const t = now - dborn[d];
      if (t >= dlife[d] || t < 0) { dlife[d] = 0; continue; }
      alive++;
      const k = t / dlife[d];
      let s, z;
      const x = dx0[d] + dvx[d] * t, y = dy0[d] + dvy[d] * t;
      if (dkind[d] === 1) {
        // Dust swells, rises a little and shrinks away.
        s = dsize[d] * (0.6 + 0.8 * Math.sqrt(k)) * (1 - k * k);
        z = dz0[d] + dvz[d] * t;
      } else {
        s = dsize[d] * (1 - k * k);
        z = dz0[d] + dvz[d] * t - 0.5 * GRAVITY * t * t;
        if (z < dfloor[d]) z = dfloor[d];
      }
      if (s < 0.02) continue;
      addCopy(batch, x, y, z, s, s, dkind[d] === 1 ? s * 0.7 : s * 0.8, dturn[d] + t * 3, dcol[d * 3], dcol[d * 3 + 1], dcol[d * 3 + 2], dkind[d] === 1 ? 0.45 : 0.15);
    }
    debrisAlive = alive;
    stats.debris = alive;
  }

  // --- watching the slots ---
  let clock = 0;
  function watch(alpha) {
    const pc = world.pieces;
    if (pc.capacity > cap) growSeen(pc.capacity);
    const end = Math.max(seenCount, pc.count);
    for (let s = 0; s < end; s++) {
      const st = s < pc.count ? pc.state[s] : P_NONE;
      const was = seenState[s];
      const same = st !== P_NONE && was !== P_NONE && pc.kind[s] === seenKind[s] && pc.x[s] === seenX[s] && pc.y[s] === seenY[s] && pc.owner[s] === seenOwner[s];
      if (primed && was !== P_NONE && !same) {
        // It broke (or the slot was reused at once): a burst where it was last drawn (if the
        // player watches the place).
        if (visibleTo(fv, SEE_INFO, seenOwner[s], seenX[s], seenY[s], seenX[s] + seenSx[s] - 1, seenY[s] + seenSy[s] - 1)) {
          spawnDebris(seenX[s], seenY[s], seenDrawZ[s], seenSx[s], seenSy[s], seenSz[s], seenMat[s], seenKind[s]);
        }
        if (was === P_STANDING) events.push({ kind: seenKind[s], owner: seenOwner[s], x: seenX[s], y: seenY[s], z: seenZ[s], sx: seenSx[s], sy: seenSy[s], what: 'broke' });
      }
      if (primed && st === P_FALLING && !(was === P_FALLING && same)) {
        events.push({ kind: pc.kind[s], owner: pc.owner[s], x: pc.x[s], y: pc.y[s], z: pc.z[s] + pc.fallen[s], sx: pc.sx[s], sy: pc.sy[s], what: 'fell' });
      }
      seenState[s] = st;
      if (st !== P_NONE) {
        seenKind[s] = pc.kind[s]; seenOwner[s] = pc.owner[s]; seenX[s] = pc.x[s]; seenY[s] = pc.y[s];
        seenZ[s] = pc.z[s]; seenSx[s] = pc.sx[s]; seenSy[s] = pc.sy[s]; seenSz[s] = pc.sz[s]; seenMat[s] = pc.material[s];
        seenDrawZ[s] = st === P_FALLING ? pc.z[s] + pc.drop[s] * (1 - alpha) : pc.z[s];
      }
    }
    seenCount = pc.count;
    primed = true;
    if (events.length > 64) events.splice(0, events.length - 64);
  }

  /**
   * Once a frame, before drawing: notices falls and breaks, rebuilds the castles whose pieces
   * changed, and lays out what moves. time: seconds; alpha: how far between ticks (0..1);
   * viewer: the player looking (the door of anyone else is drawn darker).
   */
  function update(time, alpha, viewer = 0) {
    clock = time;
    if (viewer !== player) { player = viewer; built.fill(0); }
    watch(alpha);
    const pc = world.pieces;
    // Signatures per castle.
    const fresh = scratchSig;
    for (let g = 0; g < groups; g++) fresh[g] = 0x811c9dc5;
    let standing = 0, falling = 0;
    for (let s = 0; s < pc.count; s++) {
      const st = pc.state[s];
      if (st === P_STANDING) { const g = groupOf(s); fresh[g] = pieceSig(fresh[g], s); standing++; }
      else if (st === P_FALLING) falling++;
    }
    for (let g = 0; g < groups; g++) {
      if (built[g] && fresh[g] === sig[g]) continue;
      buildGroup(g);
      sig[g] = fresh[g];
      built[g] = 1;
      linesDirty = true;
    }
    stats.standing = standing;
    stats.falling = falling;
    // What moves: falling pieces gliding between ticks, and debris.
    clearBatch(moving);
    if (falling > 0) {
      for (let s = 0; s < pc.count; s++) {
        if (pc.state[s] !== P_FALLING || !pieceVisible(s)) continue;
        const glide = pc.drop[s] * (1 - alpha);
        const fallen = Math.max(0, pc.fallen[s] - glide);
        const tilt = Math.min(TILT_MAX, TILT_PER_LEVEL * (fallen + 0.5));
        const h = hash(s, pc.x[s] * 7 + pc.y[s]);
        const a = (h & 7) * (Math.PI / 4);
        addPiece(moving, s, pc.z[s] + glide, tilt, Math.cos(a), Math.sin(a), ((h >>> 3) & 1 ? 1 : -1) * tilt * 0.5);
      }
    }
    if (debrisAlive > 0) addDebris(moving, time);
    if (moving.count > 0 || movingShown) boxes.upload(moving);
    movingShown = moving.count > 0;
    let copies = moving.count;
    for (let g = 0; g < groups; g++) copies += batches[g].count;
    stats.copies = copies;
    updateRuinLines();
  }
  const scratchSig = new Int32Array(groups);
  let movingShown = false;

  /** Draws the pieces (and what moves) with the frame's view (renderer.js). */
  function draw(cam, rstats, view = null) {
    let any = moving.count > 0;
    for (let g = 0; g < groups && !any; g++) any = batches[g].count > 0;
    if (!any) return;
    boxes.begin(cam, view);
    const e = cam.eye, plane = view && view.variant === 1 ? view.plane : null;
    for (let g = 0; g < groups; g++) {
      if (batches[g].count === 0) continue;
      const o = g * 6, x0 = bounds[o], y0 = bounds[o + 1], z0 = bounds[o + 2], x1 = bounds[o + 3], y1 = bounds[o + 4], z1 = bounds[o + 5];
      if (!boxVisible(cam.planes, x0, y0, z0, x1, y1, z1)) continue;
      if (boxDistance(e[0], e[1], e[2], x0, y0, z0, x1, y1, z1) > cam.fogEnd) continue;
      if (plane && (plane[0] >= 0 ? plane[0] * x0 : plane[0] * x1) + (plane[1] >= 0 ? plane[1] * y0 : plane[1] * y1) > plane[3]) continue;
      boxes.draw(batches[g], rstats);
    }
    if (moving.count > 0) boxes.draw(moving, rstats);
  }

  // --- lines: ruin outlines (the viewer's), and the pieces' outlines for the X-ray ---
  let lines = null, linesDirty = true, ruinSig = 0, ruinVerts = 0, pieceVerts = 0;
  const LINE_BYTES = 16;
  let lineBuf = new ArrayBuffer(LINE_BYTES * 1024), lf = new Float32Array(lineBuf), lu = new Uint8Array(lineBuf), lineN = 0;
  function lineVertex(x, y, z, c, alpha) {
    if ((lineN + 1) * LINE_BYTES > lineBuf.byteLength) {
      const b = new ArrayBuffer(lineBuf.byteLength * 2);
      new Uint8Array(b).set(lu);
      lineBuf = b; lf = new Float32Array(b); lu = new Uint8Array(b);
    }
    const o = lineN * 4, ob = lineN * LINE_BYTES + 12;
    lf[o] = x; lf[o + 1] = y; lf[o + 2] = z;
    lu[ob] = c[0]; lu[ob + 1] = c[1]; lu[ob + 2] = c[2]; lu[ob + 3] = Math.round(alpha * 255);
    lineN++;
  }
  /** The 12 edges of a box, a little outside it so they are not lost in its faces. */
  function boxLines(x, y, z, sx, sy, sz, c, alpha) {
    const e = 0.04, x0 = x - e, y0 = y - e, z0 = z, x1 = x + sx + e, y1 = y + sy + e, z1 = z + sz + e;
    const P = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    for (let k = 0; k < 4; k++) {
      const [ax, ay] = P[k], [bx, by] = P[(k + 1) & 3];
      lineVertex(ax, ay, z0, c, alpha); lineVertex(bx, by, z0, c, alpha);
      lineVertex(ax, ay, z1, c, alpha); lineVertex(bx, by, z1, c, alpha);
      lineVertex(ax, ay, z0, c, alpha); lineVertex(ax, ay, z1, c, alpha);
    }
  }
  /** The viewer's ruins, outlined; the pieces after them (drawn only in the X-ray). */
  function updateRuinLines() {
    const ru = world.ruins;
    let h = 0x2545f491 + player;
    for (let r = 0; r < ru.count; r++) {
      if (ru.used[r] === 0 || ru.owner[r] !== player) continue;
      h = mix(mix(mix(h, r), ru.x[r] | (ru.y[r] << 16)), ru.z[r] | (ru.sx[r] << 8) | (ru.sy[r] << 16) | (ru.sz[r] << 24));
    }
    if (h === ruinSig && !linesDirty) return;
    ruinSig = h;
    linesDirty = false;
    lineN = 0;
    const rc = look.xray.ruinOutline, pcol = look.xray.pieceOutline;
    for (let r = 0; r < ru.count; r++) {
      if (ru.used[r] === 0 || ru.owner[r] !== player) continue;
      boxLines(ru.x[r], ru.y[r], ru.z[r], ru.sx[r], ru.sy[r], ru.sz[r], rc, rc[3]);
    }
    ruinVerts = lineN;
    const pc = world.pieces;
    for (let s = 0; s < pc.count; s++) {
      if (pc.state[s] !== P_STANDING || !pieceVisible(s)) continue;
      boxLines(pc.x[s], pc.y[s], pc.z[s], pc.sx[s], pc.sy[s], pc.sz[s], pcol, pcol[3]);
    }
    pieceVerts = lineN - ruinVerts;
    if (lines) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, lines.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, lu.subarray(0, Math.max(1, lineN) * LINE_BYTES), gl.DYNAMIC_DRAW);
    }
  }

  if (gl) {
    const VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColour;
uniform mat4 uViewProj;
out vec3 vWorld;
out vec4 vColour;
void main() {
  vWorld = aPos;
  vColour = aColour;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;
    const FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec4 vColour;
out vec4 outColour;
${VIEW_GLSL}
void main() {
  CUT_AWAY(vWorld);
  outColour = vColour;
}`;
    const programs = createVariants(gl, VS, FS, ['uViewProj']);
    const vbo = gl.createBuffer(), vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, LINE_BYTES, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, LINE_BYTES, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, LINE_BYTES, 12);
    gl.bindVertexArray(null);
    lines = { programs, vbo, vao };
  }

  /**
   * The outlines: the viewer's ruins in every view, and with `allPieces` (the X-ray) every
   * standing piece too. Blended, over everything (no depth test), in one draw call.
   */
  function drawLines(cam, rstats, view, allPieces) {
    const n = allPieces ? ruinVerts + pieceVerts : ruinVerts;
    stats.lines = n / 2;
    if (!lines || n === 0) return;
    const variant = view && view.variant === 1 ? 1 : 0;
    const { program, u } = lines.programs.get(variant);
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.uViewProj, false, cam.viewProj);
    if (variant === 1) gl.uniform4fv(u.uCut, view.plane);
    const depth = gl.isEnabled(gl.DEPTH_TEST);
    if (depth) gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(lines.vao);
    gl.drawArrays(gl.LINES, 0, n);
    gl.bindVertexArray(null);
    if (depth) gl.enable(gl.DEPTH_TEST);
    rstats.drawCalls++;
  }

  return {
    update, draw, drawLines, stats, events,
    /** Takes the events gathered so far (and empties the list). */
    takeEvents() { return events.splice(0, events.length); },
    get ready() { return built.every((b) => b === 1); },
    /** The batches, for tests. */
    batches, moving,
  };
}

/** A name for a piece in a sentence: "The keep", "The door", "A tower", "A stone wall section". */
export function pieceWords(kind) {
  const row = PIECES[kind];
  if (!row) return 'A piece of the castle';
  if (kind === PIECE_KEEP || kind === PIECE_DOOR) return `The ${row.name}`;
  return `A ${row.name}`;
}
