// The underground views' pure parts: which way the cut runs for each quarter of the camera's
// turn, the cut face (what each cell of the slice shows), and the X-ray layer of a chunk
// (hollows by depth, pockets, explored ground, nothing for unknown columns). All on small
// hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, AIR, TOPSOIL, DIRT, STONE, IRON_ORE } from '../src/sim/constants.js';
import { createWorld, finishBulk, setCell } from '../src/sim/world.js';
import { quarterForTurn, cutFor, createCut, CUT_HYSTERESIS, sliderToTile, sliderEnds } from '../src/render/cut.js';
import { buildCutFace, createCutFaceOutput, readCutQuad, KIND_UNKNOWN, KIND_RIM } from '../src/render/cutface.js';
import {
  buildXrayChunk, createXrayOutput, readXrayQuad, XR_HOLLOW, XR_ORE, XR_EXPLORED,
  XF_MORE, XF_EDGE_N, XF_EDGE_E, XF_EDGE_S, XF_EDGE_W,
} from '../src/render/xray.js';

const GROUND = 10; // level of the top solid cell

/** A size by size world of dirt up to GROUND with topsoil on top. Nothing known. */
function flatWorld(size = 32) {
  const w = createWorld(size, size);
  for (let t = 0; t < size * size; t++) {
    w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND);
    w.cells[t * LEVELS + GROUND] = TOPSOIL;
  }
  finishBulk(w);
  return w;
}

function know(w, player, x, y, ...zs) {
  for (const z of zs) w.known[(y * w.width + x) * LEVELS + z] |= 1 << player;
}

const Q = Math.PI / 2;

// ---------------------------------------------------------------------------------------------
// The cut's direction
// ---------------------------------------------------------------------------------------------

test('the cut faces the camera: direction and removed side for each quarter of the turn', () => {
  assert.equal(quarterForTurn(0), 0);
  assert.equal(quarterForTurn(Q), 1);
  assert.equal(quarterForTurn(2 * Q), 2);
  assert.equal(quarterForTurn(-Q), 3);
  assert.equal(quarterForTurn(3 * Q), 3);
  assert.equal(quarterForTurn(4 * Q + 0.1), 0);
  assert.equal(quarterForTurn(-2 * Q + 0.3), 2);
  // Near 45 degrees the cut keeps its direction until the turn is clearly past.
  assert.equal(quarterForTurn(Q / 2 + CUT_HYSTERESIS / 2, 0), 0);
  assert.equal(quarterForTurn(Q / 2 + CUT_HYSTERESIS * 2, 0), 1);
  assert.equal(quarterForTurn(Q / 2 - CUT_HYSTERESIS / 2, 1), 1);
  assert.equal(quarterForTurn(-Q / 2 - CUT_HYSTERESIS / 2, 0), 0);

  const w = flatWorld(32);
  const tx = 5, ty = 8;
  // Looking north: the cut runs east-west and the south side (y > c) goes.
  const n = cutFor(0, tx, ty, w, createCut());
  assert.deepEqual([n.axis, n.side, n.c, n.slice, n.length], [1, 1, 9, 8, 32]);
  // Looking east: north-south, the west side (x < c) goes.
  const e = cutFor(1, tx, ty, w, createCut());
  assert.deepEqual([e.axis, e.side, e.c, e.slice], [0, -1, 5, 5]);
  // Looking south: east-west, the north side goes.
  const s = cutFor(2, tx, ty, w, createCut());
  assert.deepEqual([s.axis, s.side, s.c, s.slice], [1, -1, 8, 8]);
  // Looking west: north-south, the east side goes.
  const wq = cutFor(3, tx, ty, w, createCut());
  assert.deepEqual([wq.axis, wq.side, wq.c, wq.slice], [0, 1, 6, 5]);

  // The plane removes exactly the camera's side; the cut tile itself is always kept.
  const removed = (cut, x, y) => cut.plane[0] * x + cut.plane[1] * y + cut.plane[2] * 5 > cut.plane[3];
  for (const cut of [n, e, s, wq]) assert.equal(removed(cut, tx + 0.5, ty + 0.5), false);
  assert.equal(removed(n, 5.5, 9.5), true);
  assert.equal(removed(n, 5.5, 7.5), false);
  assert.equal(removed(e, 4.5, 8.5), true);
  assert.equal(removed(s, 5.5, 7.5), true);
  assert.equal(removed(wq, 6.5, 8.5), true);

  // The slider runs from the camera's side (left) to the far side (right).
  assert.deepEqual(sliderEnds(0), ['S', 'N']);
  assert.equal(sliderToTile(0, 0, 32), 31);   // looking north: the left end is the south edge
  assert.equal(sliderToTile(1, 0, 32), 0);    // looking east: the left end is the west edge
});

// ---------------------------------------------------------------------------------------------
// The cut face
// ---------------------------------------------------------------------------------------------

/** The kind of the face quad covering cell (u, z) of the slice, or null if open. Rims are skipped. */
function kindAt(out, cut, u, z) {
  for (let q = 0; q < out.quads; q++) {
    const r = readCutQuad(out, cut, q);
    if (r.kind === KIND_RIM) continue;
    if (r.u0 <= u + 0.5 && r.u1 >= u + 0.5 && r.z0 <= z + 0.5 && r.z1 >= z + 0.5) return r.kind;
  }
  return null;
}

function quadsOfColumn(out, cut, u) {
  const list = [];
  for (let q = 0; q < out.quads; q++) {
    const r = readCutQuad(out, cut, q);
    if (r.u0 === u) list.push(r);
  }
  return list;
}

test('the cut face: known solid shows its material, unknown is dark, a known hollow is open', () => {
  const w = flatWorld(32);
  const tx = 5, ty = 8;
  // A tunnel two cells high at levels 7 and 8 in tile (5, 8), with stone under it.
  setCell(w, tx, ty, 7, AIR);
  setCell(w, tx, ty, 8, AIR);
  setCell(w, tx, ty, 6, STONE);
  know(w, 0, tx, ty, 5, 6, 7, 8);

  for (const quarter of [0, 1, 2, 3]) {
    const cut = cutFor(quarter, tx, ty, w, createCut());
    const out = buildCutFace(w, cut, 0, createCutFaceOutput());
    const u = cut.axis === 1 ? tx : ty;
    assert.equal(kindAt(out, cut, u, 3), KIND_UNKNOWN, `quarter ${quarter}: unknown dirt is dark`);
    assert.equal(kindAt(out, cut, u, 5), DIRT, `quarter ${quarter}: known dirt`);
    assert.equal(kindAt(out, cut, u, 6), STONE, `quarter ${quarter}: known stone`);
    assert.equal(kindAt(out, cut, u, 7), null, `quarter ${quarter}: the tunnel is open`);
    assert.equal(kindAt(out, cut, u, 8), null);
    assert.equal(kindAt(out, cut, u, 9), KIND_UNKNOWN, 'unknown dirt above the tunnel');
    assert.equal(kindAt(out, cut, u, GROUND), TOPSOIL, 'the top cell is always known');
    // Merged runs: unknown 0-4, dirt, stone, unknown 9, the top cell, its rim.
    const col = quadsOfColumn(out, cut, u);
    assert.equal(col.length, 6, `quarter ${quarter}: ${col.length} quads in the tunnel column`);
    // A plain column: one dark run, the top cell, the rim.
    assert.equal(quadsOfColumn(out, cut, u + 3).length, 3);
    assert.equal(out.quads, 31 * 3 + 6);
    // Every quad lies on the plane, and the top follows the surface (flat ground: GROUND + 1).
    for (let q = 0; q < out.quads; q++) assert.equal(readCutQuad(out, cut, q).plane, cut.c);
    const topQuad = col.find((r) => r.kind === TOPSOIL), rim = col.find((r) => r.kind === KIND_RIM);
    assert.equal(rim.z1, GROUND + 1);
    assert.ok(Math.abs(topQuad.z1 - rim.z0) < 1e-6, 'the rim sits on the top cell without overlapping it');
  }
  // A cell the player does not know shows dark even if it is a hollow.
  setCell(w, 20, ty, 4, AIR);
  const cut = cutFor(0, tx, ty, w, createCut());
  const out = buildCutFace(w, cut, 0, createCutFaceOutput());
  assert.equal(kindAt(out, cut, 20, 4), KIND_UNKNOWN);
  // Player 1 knows nothing of the tunnel.
  const other = buildCutFace(w, cut, 1, createCutFaceOutput());
  assert.equal(kindAt(other, cut, tx, 7), KIND_UNKNOWN);
  assert.equal(kindAt(other, cut, tx, 6), KIND_UNKNOWN);
  // With everything known, the hidden hollow opens and dirt shows.
  const all = buildCutFace(w, cut, 0, createCutFaceOutput(), true);
  assert.equal(kindAt(all, cut, 20, 4), null);
  assert.equal(kindAt(all, cut, 20, 3), DIRT);
});

test('the cut face: a ravine wall is known from the open side', () => {
  const w = flatWorld(32);
  // A trench three levels deep along row 9, next to the slice row 8 of a north-looking cut.
  for (let x = 0; x < 32; x++) for (let z = GROUND - 2; z <= GROUND; z++) setCell(w, x, 9, z, AIR);
  const cut = cutFor(0, 4, 8, w, createCut());
  const out = buildCutFace(w, cut, 0, createCutFaceOutput());
  // Row 8's cells above row 9's new top (GROUND - 3) are open to the sky on that side.
  assert.equal(kindAt(out, cut, 4, GROUND - 1), DIRT);
  assert.equal(kindAt(out, cut, 4, GROUND - 2), DIRT);
  assert.equal(kindAt(out, cut, 4, GROUND - 3), KIND_UNKNOWN);
});

// ---------------------------------------------------------------------------------------------
// The X-ray
// ---------------------------------------------------------------------------------------------

function xrayQuads(w, cx, cy, player = 0, all = false) {
  const out = buildXrayChunk(w, cx, cy, player, createXrayOutput(), all);
  const list = [];
  for (let q = 0; q < out.quads; q++) list.push(readXrayQuad(out, q));
  return { out, list, at: (x, y, kind) => list.filter((r) => r.x === x && r.y === y && (kind === undefined || r.kind === kind)) };
}

test('the X-ray layer: hollows by depth, ore patches, nothing for unknown columns', () => {
  const w = flatWorld(32);
  // A two-cell tunnel under a roof at (3, 3), floor at level 6: 5 levels below the surface (11).
  setCell(w, 3, 3, 6, AIR); setCell(w, 3, 3, 7, AIR);
  know(w, 0, 3, 3, 6, 7);
  // An open trench at (8, 3): its cells are above the column's new top.
  setCell(w, 8, 3, GROUND, AIR); setCell(w, 8, 3, GROUND - 1, AIR);
  know(w, 0, 8, 3, GROUND, GROUND - 1);
  // Known iron ore at (5, 5), level 4.
  setCell(w, 5, 5, 4, IRON_ORE);
  know(w, 0, 5, 5, 4);
  // An unknown cave at (10, 10).
  setCell(w, 10, 10, 6, AIR); setCell(w, 10, 10, 7, AIR);
  // Two hollows in one column at (12, 3): one cell at level 8, and levels 4-5 further down.
  setCell(w, 12, 3, 8, AIR); setCell(w, 12, 3, 4, AIR); setCell(w, 12, 3, 5, AIR);
  know(w, 0, 12, 3, 8, 5, 4);

  const { list, at, out } = xrayQuads(w, 0, 0);
  const tunnel = at(3, 3, XR_HOLLOW);
  assert.equal(tunnel.length, 1);
  assert.equal(tunnel[0].depth, 5);
  assert.equal(tunnel[0].z, GROUND + 1, 'the quad lies on the surface');
  assert.equal(tunnel[0].flags & (XF_EDGE_N | XF_EDGE_E | XF_EDGE_S | XF_EDGE_W), 15, 'alone: outlined all round');
  assert.equal(tunnel[0].flags & XF_MORE, 0);
  assert.equal(at(8, 3, XR_HOLLOW).length, 0, 'an open trench is not a hollow');
  const ore = at(5, 5);
  assert.equal(ore.length, 1);
  assert.equal(ore[0].kind, XR_ORE);
  assert.equal(ore[0].depth, GROUND - 4);
  assert.equal(at(10, 10).length, 0, 'an unknown column gives nothing');
  const two = at(12, 3, XR_HOLLOW);
  assert.equal(two.length, 1);
  assert.equal(two[0].depth, GROUND + 1 - 8, 'the upper hollow is shown');
  assert.ok(two[0].flags & XF_MORE, 'marked as having more below');
  // Patches come before hollows, so a hollow is drawn over a patch of the same tile.
  for (let q = 0; q < out.quads; q++) assert.equal(list[q].kind === XR_HOLLOW, q >= out.hollowFirst);
  // Only tiles with something known appear: the ones above, and the trench's walls (open to the
  // sky, so known, and explored).
  const expected = [[3, 3], [5, 5], [12, 3], [7, 3], [9, 3], [8, 2], [8, 4]];
  for (const r of list) assert.ok(expected.some(([x, y]) => r.x === x && r.y === y), `stray quad at ${r.x},${r.y}`);
  assert.equal(at(7, 3, XR_EXPLORED).length, 1);
  // The tunnel's column is explored, and gets the tint under its hollow.
  assert.equal(at(3, 3, XR_EXPLORED).length, 1);
  // Player 1 discovered nothing: he sees only the trench walls, which are open to every eye.
  const p1 = xrayQuads(w, 0, 0, 1).list;
  assert.equal(p1.length, 4);
  assert.ok(p1.every((r) => r.kind === XR_EXPLORED));
  // With everything known, the cave appears.
  assert.equal(xrayQuads(w, 0, 0, 0, true).at(10, 10, XR_HOLLOW).length, 1);
});

test('the X-ray layer: a ramp is a run of shades with no outline between its steps', () => {
  const w = flatWorld(32);
  // A ramp going east from x = 14 to x = 18, one level down per tile, then on into chunk (1, 0),
  // with feet at 8, 7, 6, 5, 4 (a roof everywhere: the column top stays at GROUND).
  for (let k = 0; k < 5; k++) {
    const x = 14 + k, f = 8 - k;
    setCell(w, x, 6, f, AIR); setCell(w, x, 6, f + 1, AIR);
    know(w, 0, x, 6, f, f + 1);
  }
  const left = xrayQuads(w, 0, 0), right = xrayQuads(w, 1, 0);
  const d = (q, x) => q.at(x, 6, XR_HOLLOW)[0];
  assert.deepEqual([d(left, 14).depth, d(left, 15).depth, d(right, 0).depth, d(right, 1).depth, d(right, 2).depth], [3, 4, 5, 6, 7]);
  // Steps of one level join without an outline, also across the chunk border.
  assert.equal(d(left, 15).flags & XF_EDGE_E, 0);
  assert.equal(d(right, 0).flags & XF_EDGE_W, 0);
  assert.equal(d(right, 0).flags & XF_EDGE_E, 0);
  // The ends and the sides are outlined.
  assert.ok(d(left, 14).flags & XF_EDGE_W);
  assert.ok(d(right, 2).flags & XF_EDGE_E);
  assert.ok(d(right, 1).flags & XF_EDGE_N);
  assert.ok(d(right, 1).flags & XF_EDGE_S);

  // A level gallery under ground that rises two levels: the depth jumps, but the floor is level,
  // so no outline cuts across it.
  for (let x = 2; x <= 5; x++) {
    setCell(w, x, 12, 5, AIR); setCell(w, x, 12, 6, AIR);
    know(w, 0, x, 12, 5, 6);
  }
  for (let x = 4; x <= 5; x++) { setCell(w, x, 12, GROUND + 1, DIRT); setCell(w, x, 12, GROUND + 2, DIRT); }
  const g = xrayQuads(w, 0, 0);
  const at3 = g.at(3, 12, XR_HOLLOW)[0], at4 = g.at(4, 12, XR_HOLLOW)[0];
  assert.equal(at4.depth - at3.depth, 2);
  assert.equal(at3.flags & XF_EDGE_E, 0);
  assert.equal(at4.flags & XF_EDGE_W, 0);
});

// ---------------------------------------------------------------------------------------------
// The fog of war in the underground views (a decision made for the owner, 2026-12-05)
// ---------------------------------------------------------------------------------------------

/** Marks tiles x0..x1, y0..y1 as seen by player p (what the rules' sight does). */
function see(w, p, x0, y0, x1, y1) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) w.seen[y * w.width + x] |= 1 << p;
}

test('the fog: in columns never seen the cut face shows every cell unknown, no rim, no castle piece; seen columns as before', async () => {
  const { WALL_STONE } = await import('../src/sim/constants.js');
  const w = flatWorld(32);
  const ty = 8;
  // Ore on a ravine wall at (20, 8): open to the sky beside a trench along row 9, so known to all.
  for (let x = 16; x < 32; x++) for (let z = GROUND - 2; z <= GROUND; z++) setCell(w, x, 9, z, AIR);
  setCell(w, 20, ty, GROUND - 1, IRON_ORE);
  // A stone wall cell standing on (24, 8): the section of an enemy's wall.
  setCell(w, 24, ty, GROUND + 1, WALL_STONE);
  // A known tunnel at (5, 8), levels 7 and 8.
  setCell(w, 5, ty, 7, AIR); setCell(w, 5, ty, 8, AIR); know(w, 0, 5, ty, 6, 7, 8);
  see(w, 0, 0, 0, 12, 31); // the player has seen the west part only
  const cut = cutFor(0, 5, ty, w, createCut());
  const fogged = buildCutFace(w, cut, 0, createCutFaceOutput(), false, true);
  // Seen: as before.
  assert.equal(kindAt(fogged, cut, 5, 7), null, 'the known tunnel is open');
  assert.equal(kindAt(fogged, cut, 5, GROUND), TOPSOIL);
  assert.equal(quadsOfColumn(fogged, cut, 5).some((r) => r.kind === KIND_RIM), true);
  // Never seen: one dark quad up to the surface; no ore, no rim, no wall.
  for (const u of [20, 24, 28]) {
    const col = quadsOfColumn(fogged, cut, u);
    assert.equal(col.length, 1, `column ${u}: ${col.length} quads`);
    assert.equal(col[0].kind, KIND_UNKNOWN);
    assert.equal(col[0].z0, 0);
  }
  assert.equal(kindAt(fogged, cut, 20, GROUND - 1), KIND_UNKNOWN, 'the ore on the ravine wall is hidden');
  assert.ok(!quadsOfColumn(fogged, cut, 24).some((r) => r.kind === WALL_STONE), 'no section of the wall');
  // Without the fog (or with everything known) the ore and the wall show, as before.
  const open = buildCutFace(w, cut, 0, createCutFaceOutput());
  assert.equal(kindAt(open, cut, 20, GROUND - 1), IRON_ORE);
  assert.ok(quadsOfColumn(open, cut, 24).some((r) => r.kind === WALL_STONE), 'the wall cell shows');
  const all = buildCutFace(w, cut, 0, createCutFaceOutput(), true, true);
  assert.equal(kindAt(all, cut, 20, GROUND - 1), IRON_ORE);
  // Once seen, the column shows what is known in it.
  see(w, 0, 13, 0, 31, 31);
  const later = buildCutFace(w, cut, 0, createCutFaceOutput(), false, true);
  assert.equal(kindAt(later, cut, 20, GROUND - 1), IRON_ORE);
  assert.ok(quadsOfColumn(later, cut, 24).some((r) => r.kind === WALL_STONE));
});

test('the fog: in columns never seen the X-ray layer gives nothing, whatever is known there', () => {
  const w = flatWorld(32);
  // A known tunnel at (3, 3) and known ore at (5, 5), and an open trench at (8, 3) (known to all).
  setCell(w, 3, 3, 6, AIR); setCell(w, 3, 3, 7, AIR); know(w, 0, 3, 3, 6, 7);
  setCell(w, 5, 5, 4, IRON_ORE); know(w, 0, 5, 5, 4);
  setCell(w, 8, 3, GROUND, AIR); setCell(w, 8, 3, GROUND - 1, AIR);
  const fog = (p = 0) => {
    const out = buildXrayChunk(w, 0, 0, p, createXrayOutput(), false, true);
    const list = [];
    for (let q = 0; q < out.quads; q++) list.push(readXrayQuad(out, q));
    return list;
  };
  assert.equal(fog().length, 0, 'nothing seen: nothing shown');
  see(w, 0, 0, 0, 4, 15); // the tunnel's side of the chunk
  const half = fog();
  assert.ok(half.some((r) => r.x === 3 && r.y === 3 && r.kind === XR_HOLLOW), 'the tunnel shows');
  const tunnel = half.find((r) => r.x === 3 && r.y === 3 && r.kind === XR_HOLLOW);
  assert.equal(tunnel.flags & (XF_EDGE_N | XF_EDGE_E | XF_EDGE_S | XF_EDGE_W), 15);
  assert.ok(half.every((r) => r.x <= 4), 'nothing from the columns never seen (the ore, the trench walls)');
  // Without the fog the ore shows.
  assert.ok(xrayQuads(w, 0, 0).at(5, 5).length === 1);
});
