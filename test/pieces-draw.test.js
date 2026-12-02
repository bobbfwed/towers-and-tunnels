// Milestone 4, castles on screen: the piece models fill the box the rules give each piece (turned
// or not), the damage stage follows health, the piece layer rebuilds a castle's copies only when
// something about its pieces changed, glides falling pieces, bursts broken ones and reports both;
// the cut face shows a wall's section in its own colour; the X-ray measures depth from the ground.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, WALL_STONE, DOOR, PIECES, PIECE_KEEP, PIECE_WALL, PIECE_DOOR, PIECE_PALISADE,
  PIECE_SEGMENT, PIECE_TOWER, PIECE_CHECK_TICKS,
} from '../src/sim/constants.js';
import { createWorld, finishBulk, setCell } from '../src/sim/world.js';
import { addPiece, damagePiece, removePiece, P_FALLING, NO_CASTLE } from '../src/sim/pieces.js';
import { stepWorld } from '../src/sim/step.js';
import {
  buildPieceModel, createPartList, damageStage, isReinforced, frontAway, PART_FLOATS,
  STAGE_WHOLE, STAGE_CRACKED, STAGE_BROKEN,
} from '../src/render/piece-models.js';
import { createPieceLayer, pieceWords } from '../src/render/pieces.js';
import { LOOK } from '../src/render/palette.js';
import { COPY_BYTES } from '../src/render/boxes.js';
import { buildCutFace, createCutFaceOutput, readCutQuad } from '../src/render/cutface.js';
import { cutFor } from '../src/render/cut.js';
import { buildXrayChunk, createXrayOutput, readXrayQuad, XR_HOLLOW } from '../src/render/xray.js';
import { groundTop } from '../src/render/ground.js';

const GROUND = 10;

function flatWorld(width = 48, height = 48) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}

/** The bounding box of a model's parts: [x0, y0, z0, x1, y1, z1]. */
function extent(out) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let k = 0; k < out.n; k++) {
    const i = k * PART_FLOATS, f = out.f;
    const x0 = f[i] - f[i + 3] / 2, x1 = f[i] + f[i + 3] / 2, y0 = f[i + 1] - f[i + 4] / 2, y1 = f[i + 1] + f[i + 4] / 2;
    const za = Math.min(f[i + 2], f[i + 2] + f[i + 5]), zb = Math.max(f[i + 2], f[i + 2] + f[i + 5]); // a negative height hangs down
    b[0] = Math.min(b[0], x0); b[1] = Math.min(b[1], y0); b[2] = Math.min(b[2], za);
    b[3] = Math.max(b[3], x1); b[4] = Math.max(b[4], y1); b[5] = Math.max(b[5], zb);
  }
  return b;
}

test('every piece kind has a model filling the box the rules give it, turned or not, at every stage', () => {
  const out = createPartList(8);
  for (let kind = 0; kind < PIECES.length; kind++) {
    const [a, b, h] = PIECES[kind].size;
    for (const turned of [false, true]) {
      const sx = turned ? b : a, sy = turned ? a : b;
      for (let front = 0; front < 4; front++) {
        for (const stage of [STAGE_WHOLE, STAGE_CRACKED, STAGE_BROKEN]) {
          for (const reinforced of [false, true]) {
            const n = buildPieceModel(out, kind, sx, sy, h, { front, stage, reinforced, team: [10, 20, 200], seed: front * 7 + stage });
            const what = `${PIECES[kind].key} ${sx}x${sy} front ${front} stage ${stage}${reinforced ? ' reinforced' : ''}`;
            assert.ok(n > 3, `${what}: a few parts`);
            const [x0, y0, z0, x1, y1, z1] = extent(out);
            // The footprint is the box's, within a hair (battlements and footings stand a little proud).
            assert.ok(Math.abs(x0) <= 0.12 && Math.abs(x1 - sx) <= 0.12, `${what}: x from ${x0} to ${x1}, box ${sx}`);
            assert.ok(Math.abs(y0) <= 0.12 && Math.abs(y1 - sy) <= 0.12, `${what}: y from ${y0} to ${y1}, box ${sy}`);
            // Up to the box's height (battlements, a lintel and banners above it), a footing below.
            assert.ok(z1 >= h - 0.3 && z1 <= h + 5, `${what}: top ${z1}, box ${h}`);
            assert.ok(z0 >= -1.01 && z0 <= 0.01, `${what}: foot ${z0}`);
            for (let k = 0; k < n; k++) {
              const i = k * PART_FLOATS;
              assert.ok(out.f[i + 3] > 0 && out.f[i + 4] > 0 && out.f[i + 5] !== 0, `${what}: part ${k} has a size`);
              for (let c = 7; c < 10; c++) assert.ok(out.f[i + c] >= 0 && out.f[i + c] <= 255);
            }
          }
        }
      }
    }
  }
  // Damage changes the model; so does reinforcing it.
  const parts = (o) => { buildPieceModel(out, PIECE_WALL, 4, 1, 4, o); return Array.from(out.f.subarray(0, out.n * PART_FLOATS)).join(); };
  const whole = parts({ stage: STAGE_WHOLE }), cracked = parts({ stage: STAGE_CRACKED }), broken = parts({ stage: STAGE_BROKEN });
  assert.notEqual(whole, cracked);
  assert.notEqual(cracked, broken);
  assert.notEqual(parts({ stage: STAGE_WHOLE, reinforced: true }), whole);
  // A turned wall lies along y: wider than deep the other way round.
  buildPieceModel(out, PIECE_WALL, 1, 4, 4, { front: 1 });
  const [tx0, ty0, , tx1, ty1] = extent(out);
  assert.ok(ty1 - ty0 > 3.9 && tx1 - tx0 < 1.3);
});

test('the damage stage for a given health; reinforced above the normal health', () => {
  assert.equal(damageStage(400, 400), STAGE_WHOLE);
  assert.equal(damageStage(320, 400), STAGE_WHOLE);
  assert.equal(damageStage(319, 400), STAGE_CRACKED);
  assert.equal(damageStage(280, 400), STAGE_CRACKED, 'two blasts of radius 4 crack a wall section');
  assert.equal(damageStage(160, 400), STAGE_CRACKED);
  assert.equal(damageStage(159, 400), STAGE_BROKEN);
  assert.equal(damageStage(1, 400), STAGE_BROKEN);
  assert.equal(damageStage(800, 400), STAGE_WHOLE);
  assert.equal(isReinforced(401, 400), true);
  assert.equal(isReinforced(400, 400), false);
});

test('outer faces look away from the castle', () => {
  // A castle centred at (20, 20): the north wall looks north, the east one east, a corner tower
  // by the larger difference.
  assert.equal(frontAway(16, 13, 4, 1, 20, 20), 0);
  assert.equal(frontAway(16, 26, 4, 1, 20, 20), 2);
  assert.equal(frontAway(27, 15, 1, 4, 20, 20), 1);
  assert.equal(frontAway(14, 15, 1, 4, 20, 20), 3);
  assert.equal(frontAway(26, 13, 2, 2, 20, 20), 1);
  assert.equal(pieceWords(PIECE_KEEP), 'The keep');
  assert.equal(pieceWords(PIECE_WALL), 'A stone wall section');
  assert.equal(pieceWords(PIECE_PALISADE), 'A palisade segment');
});

/** Stand-ins for boxes.js's WebGL half: batches hold copies on the CPU only. */
function fakeBoxes() {
  const uploads = [];
  return {
    uploads,
    createBatch(capacity = 16) {
      const buf = new ArrayBuffer(capacity * COPY_BYTES);
      return { count: 0, capacity, f32: new Float32Array(buf), u8: new Uint8Array(buf) };
    },
    upload(batch) { uploads.push(batch); },
    begin() {},
    draw() {},
  };
}

function castleWorld() {
  const w = flatWorld();
  w.castles.push({ x: 20, y: 20, gateX: 30, gateY: 20, owner: 0, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  const z = GROUND + 1;
  const keep = addPiece(w, PIECE_KEEP, 0, 18, 18, z, false, 0);
  const wall = addPiece(w, PIECE_WALL, 0, 16, 12, z, false, 0);
  const door = addPiece(w, PIECE_DOOR, 0, 27, 19, z, true, 0);
  const pal = addPiece(w, PIECE_PALISADE, 0, 10, 30, z, false, NO_CASTLE);
  addPiece(w, PIECE_PALISADE, 0, 11, 30, z, false, NO_CASTLE);
  w.castles[0].keep = keep; w.castles[0].door = door;
  return { w, keep, wall, door, pal };
}

test('the piece layer builds a castle\'s copies once and again only when a piece changes stage, goes or comes', () => {
  const { w, wall, pal } = castleWorld();
  const boxes = fakeBoxes();
  const layer = createPieceLayer(null, w, LOOK, boxes);
  layer.update(0, 0, 0);
  assert.equal(layer.stats.rebuilds, 1);
  assert.ok(layer.ready);
  assert.ok(layer.batches[0].count > 60, 'the castle\'s copies');
  assert.equal(layer.moving.count, 0);
  const copies = layer.batches[0].count;
  // Nothing changes: nothing is rebuilt, nothing uploaded, frame after frame.
  const uploads = boxes.uploads.length;
  for (let f = 1; f < 30; f++) layer.update(f / 60, 0.5, 0);
  assert.equal(layer.stats.rebuilds, 1);
  assert.equal(boxes.uploads.length, uploads);
  // Damage that stays within a stage: no rebuild. Into the next stage: one.
  damagePiece(w, wall, 40);
  layer.update(1, 0, 0);
  assert.equal(layer.stats.rebuilds, 1);
  damagePiece(w, wall, 60);
  layer.update(1.1, 0, 0);
  assert.equal(layer.stats.rebuilds, 2);
  // A piece goes: a rebuild, a burst of debris in the moving batch, and an event.
  layer.takeEvents();
  removePiece(w, pal);
  layer.update(1.2, 0, 0);
  assert.equal(layer.stats.rebuilds, 3);
  assert.ok(layer.moving.count > 6, 'debris flies');
  const ev = layer.takeEvents();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].kind, PIECE_PALISADE);
  assert.equal(ev[0].what, 'broke');
  // The debris is gone within a second or so, and then nothing moves.
  layer.update(3.5, 0, 0);
  assert.equal(layer.moving.count, 0);
  layer.update(3.6, 0, 0);
  assert.equal(layer.stats.rebuilds, 3);
  // The viewer changes: the door is someone else's now, so the castle is drawn again.
  layer.update(3.7, 0, 1);
  assert.equal(layer.stats.rebuilds, 4);
  assert.ok(Math.abs(layer.batches[0].count - copies) < 20);
});

test('a falling piece glides between ticks, leans a little, then breaks with a burst', () => {
  const { w, wall } = castleWorld();
  const layer = createPieceLayer(null, w, LOOK, fakeBoxes());
  layer.update(0, 0, 0);
  // Take the ground from under the wall section (rows below its footprint).
  for (let x = 16; x < 20; x++) for (let z = 5; z <= GROUND; z++) setCell(w, x, 12, z, AIR);
  stepWorld(w);
  assert.equal(w.pieces.state[wall], P_FALLING);
  layer.update(0.05, 0, 0);
  const ev = layer.takeEvents();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].what, 'fell');
  // Drawn between z + 1 (just after the tick) and z (at the next one).
  const zAt = (alpha) => {
    layer.update(0.1, alpha, 0);
    const m = layer.moving;
    let low = Infinity;
    for (let k = 0; k < m.count; k++) low = Math.min(low, m.f32[k * 8 + 2]);
    return low;
  };
  const z = w.pieces.z[wall];
  assert.ok(Math.abs(zAt(0) - (z + 1 - 1.0)) < 1e-4, 'the footing starts one level up');
  assert.ok(Math.abs(zAt(0.5) - (z + 0.5 - 1.0)) < 1e-4, 'half way');
  // Turned a little (the copies of a falling piece are not all axis-aligned).
  let turned = 0;
  for (let k = 0; k < layer.moving.count; k++) if (layer.moving.f32[k * 8 + 6] !== 0) turned++;
  assert.ok(turned > 0);
  // It lands and breaks.
  for (let t = 0; t < 10 && w.pieces.state[wall] === P_FALLING; t++) stepWorld(w);
  layer.update(0.2, 0, 0);
  assert.ok(layer.takeEvents().length === 0, 'a piece already reported as falling is not reported again');
  assert.ok(layer.stats.debris > 6);
});

test('the cut face shows a wall\'s section in its own material, the ground under it as ground', () => {
  const w = flatWorld();
  addPiece(w, PIECE_WALL, 0, 16, 12, GROUND + 1);
  const cut = cutFor(0, 17, 12, w);
  const out = buildCutFace(w, cut, 0, createCutFaceOutput(), true);
  const quads = [];
  for (let q = 0; q < out.quads; q++) quads.push(readCutQuad(out, cut, q));
  const wall = quads.filter((q) => q.kind === WALL_STONE);
  assert.equal(wall.length, 4, 'one run per column of the wall');
  for (const q of wall) {
    assert.ok(q.u0 >= 16 && q.u1 <= 20);
    assert.equal(q.z0, GROUND + 1);
    assert.equal(q.z1, GROUND + 5);
  }
  // Under the wall, the ground's own top cell and rim as anywhere else.
  assert.ok(quads.some((q) => q.u0 === 17 && q.kind === DIRT && q.z1 > GROUND));
  assert.equal(groundTop(w, 12 * 48 + 17), GROUND);
});

test('the X-ray measures a tunnel under a wall from the ground, not from the wall\'s top', () => {
  const w = flatWorld();
  addPiece(w, PIECE_WALL, 0, 16, 12, GROUND + 1);
  setCell(w, 17, 12, GROUND - 3, AIR);
  setCell(w, 17, 12, GROUND - 2, AIR);
  const out = buildXrayChunk(w, 1, 0, 0, createXrayOutput(), true);
  let found = null;
  for (let q = 0; q < out.quads; q++) {
    const r = readXrayQuad(out, q);
    if (r.kind === XR_HOLLOW && r.x === 1 && r.y === 12) found = r;
  }
  assert.ok(found, 'the hollow under the wall');
  assert.equal(found.depth, GROUND + 1 - (GROUND - 3));
  assert.equal(found.z, GROUND + 1, 'drawn on the ground, under the wall');
});

test('a door piece is named, and its cells are never ground', () => {
  const w = flatWorld();
  addPiece(w, PIECE_DOOR, 0, 10, 10, GROUND + 1);
  assert.equal(w.cells[(10 * 48 + 10) * LEVELS + GROUND + 1], DOOR);
  assert.equal(groundTop(w, 10 * 48 + 10), GROUND);
  assert.equal(pieceWords(PIECE_DOOR), 'The door');
  assert.equal(pieceWords(PIECE_SEGMENT), 'A stone wall segment');
  assert.equal(pieceWords(PIECE_TOWER), 'A tower');
  assert.ok(PIECE_CHECK_TICKS > 0);
});
