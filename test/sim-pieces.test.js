// Milestone 4, the rules of pieces: what castles are built of. Pieces fill their cells and are
// found by cell; the generated castle; doors only their owner passes; support, falling, landing
// and breaking into rubble; blasts that damage pieces instead of cutting them.
import { WHY_WALL } from '../src/sim/constants.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, RUBBLE, WALL_STONE, WALL_WOOD, DOOR, MATERIALS, DIG_NEVER, HARDNESS_NEVER,
  PIECES, PIECE_KEEP, PIECE_TOWER, PIECE_WALL, PIECE_DOOR, PIECE_PALISADE, PIECE_SEGMENT,
  RES_WOOD, RES_STONE, DIR_E, DIR_W, DIR_DX, DIR_DY, W_NONE, OBJ_SMELTER, PIECE_CHECK_TICKS, PIECE_LAND_DAMAGE,
  PIECE_BLAST_STONE, PIECE_BLAST_WOOD, LIMIT_TILES, LIMIT_TICKS, DIG_DOWN, DIG_LEVEL, FLAG_PATH, RESOURCES,
} from '../src/sim/constants.js';
import { D_MOVE, D_DIG, D_WAIT } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, getCell, addStore, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, workerHandle } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { blast } from '../src/sim/blast.js';
import { generateMap, layoutOf } from '../src/sim/mapgen.js';
import {
  addPiece, removePiece, pieceAtCell, isPieceMaterial, damagePiece, P_STANDING, P_FALLING, P_NONE,
  NO_CASTLE,
} from '../src/sim/pieces.js';

const GROUND = 10;
const FEET = GROUND + 1;

function flatWorld(width = 48, height = 32) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

/** Gives player p a castle record (as mapgen makes them) with its gate (and store) at (gx, gy). */
function castle(w, p, kx, ky, gx, gy) {
  w.castles.push({ x: kx, y: ky, gateX: gx, gateY: gy, owner: p, keep: -1, door: -1, fallen: -1, keepStone: 0 });
  addStore(w, p, gx, gy);
  return w.castles.length - 1;
}

function give(w, workers, main, p = 0) {
  assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'test', colour: 0, main } }));
  const list = (Array.isArray(workers) ? workers : [workers]).map((i) => workerHandle(w, i));
  assert.ok(applyCommand(w, { t: 'assign', p, workers: list, id: w.lastScrollId }));
}

function boxCells(w, x, y, z, sx, sy, sz) {
  const out = [];
  for (let ty = y; ty < y + sy; ty++) for (let tx = x; tx < x + sx; tx++) for (let tz = z; tz < z + sz; tz++) out.push(getCell(w, tx, ty, tz));
  return out;
}

// ---------------------------------------------------------------------------------------------
// 1. Pieces
// ---------------------------------------------------------------------------------------------

test('the piece table: sizes, materials and health as decided; piece materials cannot be dug or blasted', () => {
  const rows = [
    [PIECE_KEEP, [5, 5, 7], RES_STONE, 2000], [PIECE_TOWER, [2, 2, 6], RES_STONE, 600],
    // The door's 2500 (1000 from 2026-12-04, 500 before): after the first play of 0.1.
    [PIECE_WALL, [4, 1, 4], RES_STONE, 400], [PIECE_DOOR, [2, 1, 3], RES_WOOD, 2500],
    [PIECE_PALISADE, [1, 1, 3], RES_WOOD, 60], [PIECE_SEGMENT, [1, 1, 4], RES_STONE, 200],
  ];
  for (const [k, size, material, health] of rows) {
    assert.deepEqual(PIECES[k].size, size, PIECES[k].name);
    assert.equal(PIECES[k].material, material);
    assert.equal(PIECES[k].health, health);
  }
  assert.equal(PIECES[PIECE_DOOR].cell, DOOR);
  assert.equal(PIECES[PIECE_PALISADE].cell, WALL_WOOD);
  for (const m of [WALL_WOOD, WALL_STONE, DOOR]) {
    assert.ok(isPieceMaterial(m));
    assert.ok(MATERIALS[m].solid);
    assert.equal(MATERIALS[m].digTicks, DIG_NEVER);
    assert.equal(MATERIALS[m].hardness, HARDNESS_NEVER);
    for (const r of RESOURCES) assert.ok(!r.cells.includes(m), 'not gathered');
  }
  for (const m of [AIR, DIRT, RUBBLE]) assert.ok(!isPieceMaterial(m));
  // Rubble is ground: solid, as soft and as quick to dig as dirt.
  assert.ok(MATERIALS[RUBBLE].solid);
  assert.equal(MATERIALS[RUBBLE].digTicks, MATERIALS[DIRT].digTicks);
  assert.equal(MATERIALS[RUBBLE].hardness, MATERIALS[DIRT].hardness);
});

test('a piece fills its cells and pieceAtCell finds it; turned, it swaps its sizes; removing it clears them', () => {
  const w = flatWorld();
  const s = addPiece(w, PIECE_WALL, 0, 10, 10, FEET);
  assert.ok(s >= 0);
  assert.ok(boxCells(w, 10, 10, FEET, 4, 1, 4).every((m) => m === WALL_STONE));
  assert.equal(w.top[10 * w.width + 12], FEET + 3, 'world.top sees the piece');
  for (let x = 10; x < 14; x++) for (let z = FEET; z < FEET + 4; z++) assert.equal(pieceAtCell(w, x, 10, z), s);
  assert.equal(pieceAtCell(w, 14, 10, FEET), -1);
  assert.equal(pieceAtCell(w, 10, 10, FEET + 4), -1);
  assert.equal(pieceAtCell(w, 10, 10, GROUND), -1, 'the ground under it is not the piece');
  // Turned by a quarter: 1 east-west by 4 north-south.
  const t = addPiece(w, PIECE_WALL, 1, 20, 5, FEET, true);
  assert.equal(w.pieces.sx[t], 1);
  assert.equal(w.pieces.sy[t], 4);
  assert.equal(pieceAtCell(w, 20, 8, FEET), t);
  assert.equal(pieceAtCell(w, 21, 5, FEET), -1);
  // Another piece standing on the first: both are found in the same column.
  const u = addPiece(w, PIECE_SEGMENT, 0, 11, 10, FEET + 4);
  assert.equal(pieceAtCell(w, 11, 10, FEET + 1), s);
  assert.equal(pieceAtCell(w, 11, 10, FEET + 5), u);
  // A piece cannot go where another piece is.
  assert.equal(addPiece(w, PIECE_SEGMENT, 0, 12, 10, FEET + 2), -1);
  // Removed: its cells are air again, nothing is found, and nothing is left behind.
  assert.ok(removePiece(w, s));
  assert.ok(boxCells(w, 10, 10, FEET, 4, 1, 4).every((m) => m === AIR || m === WALL_STONE));
  assert.ok(boxCells(w, 10, 10, FEET, 4, 1, 4).filter((m) => m === WALL_STONE).length === 0);
  assert.equal(pieceAtCell(w, 10, 10, FEET), -1);
  assert.equal(w.pieces.state[s], P_NONE);
  assert.equal(w.top[10 * w.width + 10], GROUND);
  assert.equal(w.ruins.count, 0);
});

test('a worker cannot dig through a piece: a digger in front of a wall is blocked', () => {
  const w = flatWorld();
  addPiece(w, PIECE_WALL, 0, 20, 8, FEET, true); // a wall across x = 20
  const i = spawnWorker(w, 0, 16, 10, DIR_E);
  give(w, i, [[D_DIG, DIR_E, DIG_LEVEL, 0, 0, 0]]);
  run(w, 300);
  assert.ok(w.workers.x[i] < 20, 'it never got into the wall');
  assert.ok(boxCells(w, 20, 8, FEET, 1, 4, 4).every((m) => m === WALL_STONE), 'the wall is whole');
});

// ---------------------------------------------------------------------------------------------
// 2. The starting castle
// ---------------------------------------------------------------------------------------------

test('the generated castle: keep, 4 towers, walls and one door each, the same for both turned with its door', () => {
  const w = generateMap({ seed: 1 });
  const pc = w.pieces, W = w.width, H = w.height;
  const count = [new Map(), new Map()];
  for (let s = 0; s < pc.count; s++) {
    if (pc.state[s] !== P_STANDING) continue;
    count[pc.owner[s]].set(pc.kind[s], (count[pc.owner[s]].get(pc.kind[s]) || 0) + 1);
    assert.equal(pc.castle[s], pc.owner[s], 'each starting piece belongs to its castle');
    assert.equal(pc.health[s], PIECES[pc.kind[s]].health);
  }
  for (const p of [0, 1]) {
    assert.equal(count[p].get(PIECE_KEEP), 1);
    assert.equal(count[p].get(PIECE_TOWER), 4);
    assert.equal(count[p].get(PIECE_DOOR), 1);
    assert.equal(count[p].get(PIECE_WALL), 8);
    assert.equal(count[p].get(PIECE_SEGMENT), 6);
  }
  // Every piece of castle 0 has a twin of castle 1 (0.1.01: the castles are no longer half-turn
  // mirrors; each is the same layout turned with its door): the same box in each castle's own
  // turned coordinates, at the same height above its castle's ground.
  const box = (s) => {
    const c = w.castles[pc.owner[s]];
    const [ax, ay] = layoutOf(c, pc.x[s], pc.y[s]), [bx, by] = layoutOf(c, pc.x[s] + pc.sx[s] - 1, pc.y[s] + pc.sy[s] - 1);
    return `${pc.kind[s]},${Math.min(ax, bx)},${Math.min(ay, by)},${Math.abs(bx - ax)},${Math.abs(by - ay)},${pc.z[s] - pc.z[c.keep]},${pc.sz[s]}`;
  };
  const twins = new Set();
  for (let s = 0; s < pc.count; s++) if (pc.state[s] && pc.owner[s] === 1) twins.add(box(s));
  for (let s = 0; s < pc.count; s++) {
    if (!pc.state[s] || pc.owner[s] !== 0) continue;
    assert.ok(twins.has(box(s)), `no twin for ${box(s)}`);
  }
  void H;
  for (const c of w.castles) {
    assert.equal(pc.kind[c.keep], PIECE_KEEP);
    assert.equal(pc.kind[c.door], PIECE_DOOR);
    assert.equal(c.fallen, -1);
    assert.equal(c.keepStone, 0);
    // The door is on the road. Jobs and rounds (2026-12-04): the home tile (gateX, gateY) is
    // directly outside it. 0.1.01: the door faces the way the seed chose (c.facing).
    const ix = c.gateX - DIR_DX[c.facing], iy = c.gateY - DIR_DY[c.facing];
    assert.ok(ix >= pc.x[c.door] && ix < pc.x[c.door] + pc.sx[c.door] && iy >= pc.y[c.door] && iy < pc.y[c.door] + pc.sy[c.door], 'the home tile lies directly outside the door');
    assert.equal(pieceAtCell(w, c.gateX, c.gateY, w.top[c.gateY * W + c.gateX]), -1, 'no piece on the gate');
    assert.ok(w.flags[c.gateY * W + c.gateX] & FLAG_PATH, 'the gate is on the road');
    // A finished smelter of the owner beside the gate, outside the wall.
    let smelters = 0;
    for (let k = 0; k < w.objects.count; k++) {
      if (w.objects.type[k] !== OBJ_SMELTER || w.objects.variant[k] !== c.owner) continue;
      smelters++;
      const ox = w.objects.x[k], oy = w.objects.y[k];
      assert.ok(Math.max(Math.abs(ox - c.gateX), Math.abs(oy - c.gateY)) <= 5, 'beside the gate');
      assert.ok(Math.abs(ox - c.x) > 7 || Math.abs(oy - c.y) > 7, 'outside the wall');
    }
    assert.equal(smelters, 1);
  }
  // No road runs under a piece, on any of a few seeds.
  for (const seed of [1, 2, 3, 7, 11]) {
    const m = generateMap({ seed });
    for (let s = 0; s < m.pieces.count; s++) {
      for (let y = m.pieces.y[s]; y < m.pieces.y[s] + m.pieces.sy[s]; y++) {
        for (let x = m.pieces.x[s]; x < m.pieces.x[s] + m.pieces.sx[s]; x++) assert.equal(m.flags[y * W + x] & FLAG_PATH, 0, `seed ${seed}: road under a piece`);
      }
    }
  }
});

test('a new worker with Move out of its door leaves the gate without touching the walls', () => {
  const w = generateMap({ seed: 1 });
  w.rules = { ...w.rules, workerCap: 1, spawnTicks: 1 };
  for (const c of w.castles) {
    const toward = c.facing; // 0.1.01: each door faces the way the seed chose
    assert.ok(applyCommand(w, { t: 'createScroll', p: c.owner, scroll: { name: 'out', colour: 0, main: [[D_MOVE, toward, 0, 0, LIMIT_TILES, 12], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 1000]] } }));
    assert.ok(applyCommand(w, { t: 'gate', p: c.owner, id: w.lastScrollId }));
  }
  stepWorld(w);
  const ws = w.workers, start = [];
  for (let i = 0; i < ws.count; i++) start[ws.owner[i]] = ws.x[i];
  let stuck = 0;
  for (let t = 0; t < 140; t++) {
    stepWorld(w);
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.stuckTimer[i] > 0) stuck++;
  }
  assert.equal(stuck, 0, 'never blocked');
  for (let i = 0; i < ws.count; i++) {
    const c = w.castles[ws.owner[i]];
    const moved = DIR_DX[c.facing] * (ws.x[i] - c.gateX) + DIR_DY[c.facing] * (ws.y[i] - c.gateY);
    assert.equal(moved, 12, `player ${c.owner}: walked 12 tiles away`);
  }
});

// ---------------------------------------------------------------------------------------------
// 3. Doors
// ---------------------------------------------------------------------------------------------

test("the owner's workers walk through his door; the other player's are stopped by it", () => {
  const w = flatWorld();
  // A wall across x = 20 from y = 6 to y = 13, with player 0's door at y = 9 and 10.
  addPiece(w, PIECE_WALL, 0, 20, 5, FEET, true);
  const door = addPiece(w, PIECE_DOOR, 0, 20, 9, FEET, true);
  addPiece(w, PIECE_WALL, 0, 20, 11, FEET, true);
  assert.equal(getCell(w, 20, 9, FEET), DOOR);
  assert.equal(pieceAtCell(w, 20, 10, FEET + 2), door);
  const own = spawnWorker(w, 0, 16, 9, DIR_E);
  const other = spawnWorker(w, 1, 16, 10, DIR_E);
  const stay = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 1000];
  give(w, own, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 8], stay], 0);
  give(w, other, [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 8], stay], 1);
  run(w, 200);
  assert.equal(w.workers.x[own], 24, 'the owner walked through');
  assert.ok(w.workers.x[other] < 20, 'the other player is still outside');
  // (0.1.01: a blocked Move is over, not failed: its last trouble says what stopped it.)
  assert.equal(w.workers.troubleWhy[other], WHY_WALL, 'and was blocked by the door');
  // A worker without a brain of the other player turns around at it, as at any wall.
  const raw = spawnWorker(w, 1, 18, 9, DIR_E);
  run(w, 40);
  assert.ok(w.workers.x[raw] < 20);
});

// ---------------------------------------------------------------------------------------------
// 4. Support, falling, breaking
// ---------------------------------------------------------------------------------------------

test('support: a wall with half its footprint dug away stands; with more than half it falls', () => {
  const w = flatWorld();
  const s = addPiece(w, PIECE_WALL, 0, 10, 10, FEET);
  setCell(w, 10, 10, GROUND, AIR);
  setCell(w, 11, 10, GROUND, AIR);
  run(w, PIECE_CHECK_TICKS + 5);
  assert.equal(w.pieces.state[s], P_STANDING, 'two of four still hold it');
  setCell(w, 12, 10, GROUND, AIR);
  stepWorld(w);
  assert.notEqual(w.pieces.state[s], P_STANDING, 'one of four does not');
  assert.equal(getCell(w, 13, 10, FEET + 3), AIR, 'it left its cells');
});

test('a falling wall drops to the bottom of the pit, kills a worker under it, and breaks into rubble half its height', () => {
  const w = flatWorld();
  // A pit five levels deep under the first three tiles of the wall; the fourth stays solid.
  for (let x = 10; x <= 12; x++) for (let z = 6; z <= GROUND; z++) setCell(w, x, 10, z, AIR);
  const under = spawnWorker(w, 0, 11, 10, DIR_E);
  const s = addPiece(w, PIECE_WALL, 0, 10, 10, FEET);
  assert.equal(w.workers.z[under], 6);
  applyCommand(w, { t: 'quick', p: 0, workers: [workerHandle(w, under)], order: 'halt' });
  // It is checked by the safety net (no cell under it changed since it was put up).
  let sawFalling = false;
  for (let t = 0; t < PIECE_CHECK_TICKS + 10; t++) {
    stepWorld(w);
    if (w.pieces.state[s] === P_FALLING) {
      sawFalling = true;
      assert.equal(w.pieces.drop[s], 1, 'dropped a level this tick');
    }
  }
  assert.ok(sawFalling);
  assert.equal(w.pieces.state[s], P_NONE, 'it broke on landing');
  assert.equal(w.workers.state[under], W_NONE, 'the worker under it died');
  // Rubble 2 high (half of 4) on the pit floor under the first three tiles...
  for (let x = 10; x <= 12; x++) {
    assert.equal(getCell(w, x, 10, 6), RUBBLE);
    assert.equal(getCell(w, x, 10, 7), RUBBLE);
    assert.equal(getCell(w, x, 10, 8), AIR);
  }
  // ...and on top of the ground the fourth tile still had.
  assert.equal(getCell(w, 13, 10, FEET), RUBBLE);
  assert.equal(getCell(w, 13, 10, FEET + 1), RUBBLE);
  assert.equal(getCell(w, 13, 10, FEET + 2), AIR);
  assert.equal(w.ruins.count, 0, 'not a starting piece: no ruin');
  // Rubble is ground: it does not fall again, even with the ground under it dug away.
  setCell(w, 13, 10, GROUND, AIR);
  run(w, 30);
  assert.equal(getCell(w, 13, 10, FEET), RUBBLE);
});

test('a worker digging a tunnel under a wall section brings it down', () => {
  const w = flatWorld();
  const s = addPiece(w, PIECE_WALL, 0, 20, 10, FEET);
  const i = spawnWorker(w, 0, 16, 10, DIR_E);
  // Two tiles of ramp down (feet at level 9, head at 10: right under the wall), then level.
  give(w, i, [[D_DIG, DIR_E, DIG_DOWN, 0, LIMIT_TILES, 2], [D_DIG, DIR_E, DIG_LEVEL, 0, LIMIT_TILES, 8]]);
  let t = 0;
  while (w.pieces.state[s] === P_STANDING && t < 2000) { stepWorld(w); t++; }
  assert.notEqual(w.pieces.state[s], P_STANDING, 'the wall came down');
  run(w, 20);
  assert.equal(w.pieces.state[s], P_NONE);
  let rubble = 0;
  for (let x = 20; x < 24; x++) for (let z = 1; z < LEVELS; z++) if (getCell(w, x, 10, z) === RUBBLE) rubble++;
  assert.equal(rubble, 8, 'two rubble cells on each of its four tiles');
});

test('a piece landing on another damages it by its weight before it breaks', () => {
  const w = flatWorld();
  const low = addPiece(w, PIECE_WALL, 0, 10, 10, FEET);
  const high = addPiece(w, PIECE_SEGMENT, 0, 11, 10, FEET + 10); // floating: falls at the next check
  run(w, PIECE_CHECK_TICKS + 12);
  assert.equal(w.pieces.state[high], P_NONE, 'the faller broke');
  assert.equal(w.pieces.state[low], P_STANDING);
  assert.equal(w.pieces.health[low], 400 - 4 * PIECE_LAND_DAMAGE, 'its 4 cells times the weight');
  assert.equal(getCell(w, 11, 10, FEET + 4), RUBBLE, 'its rubble lies on top of the wall');
  assert.equal(getCell(w, 11, 10, FEET + 5), RUBBLE);
});

test('a piece whose health runs out breaks where it stands; a starting piece leaves a ruin; a broken keep is the fall of its castle', () => {
  const w = flatWorld();
  const k = castle(w, 0, 10, 10, 20, 10);
  const keep = addPiece(w, PIECE_KEEP, 0, 8, 8, FEET, false, k);
  w.castles[k].keep = keep;
  const wall = addPiece(w, PIECE_WALL, 0, 30, 10, FEET, false, k);
  run(w, 5);
  assert.equal(damagePiece(w, wall, 399), false);
  assert.equal(w.pieces.health[wall], 1);
  assert.equal(damagePiece(w, wall, 1), true);
  assert.equal(w.pieces.state[wall], P_NONE);
  for (let x = 30; x < 34; x++) {
    assert.equal(getCell(w, x, 10, FEET), RUBBLE);
    assert.equal(getCell(w, x, 10, FEET + 1), RUBBLE);
    assert.equal(getCell(w, x, 10, FEET + 2), AIR);
  }
  assert.equal(w.ruins.used[0], 1);
  assert.deepEqual([w.ruins.kind[0], w.ruins.x[0], w.ruins.y[0], w.ruins.z[0], w.ruins.sx[0], w.ruins.sy[0], w.ruins.sz[0]],
    [PIECE_WALL, 30, 10, FEET, 4, 1, 4]);
  assert.equal(w.castles[k].fallen, -1);
  damagePiece(w, keep, 5000);
  assert.equal(w.castles[k].fallen, w.tick, 'the keep fell this tick');
  assert.equal(w.castles[k].keep, -1);
  assert.equal(getCell(w, 10, 10, FEET + 3), RUBBLE, 'keep rubble: 4 high (half of 7, rounded up)');
  assert.equal(getCell(w, 10, 10, FEET + 4), AIR);
});

// ---------------------------------------------------------------------------------------------
// 5. Blasts
// ---------------------------------------------------------------------------------------------

test('a blast damages a piece once however many of its cells are in the bowl, wood twice as much as stone, and cuts none of them', () => {
  const w = flatWorld();
  const stone = addPiece(w, PIECE_WALL, 0, 10, 10, FEET);
  const wood = addPiece(w, PIECE_DOOR, 0, 30, 10, FEET);
  const removed = blast(w, 11, 9, FEET + 1, 3);
  assert.ok(removed > 0);
  assert.equal(w.pieces.health[stone], 400 - 3 * PIECE_BLAST_STONE);
  assert.ok(boxCells(w, 10, 10, FEET, 4, 1, 4).every((m) => m === WALL_STONE), 'no wall cell removed');
  blast(w, 30, 9, FEET + 1, 3);
  assert.equal(w.pieces.health[wood], 2500 - 3 * PIECE_BLAST_WOOD); // the door's 2500 (0.1.01)
  assert.equal(PIECE_BLAST_WOOD, 2 * PIECE_BLAST_STONE);
  assert.ok(boxCells(w, 30, 10, FEET, 2, 1, 3).every((m) => m === DOOR));
  // Out of reach of the bowl: no damage.
  blast(w, 20, 20, FEET, 3);
  assert.equal(w.pieces.health[stone], 400 - 3 * PIECE_BLAST_STONE);
});

test('a blast breaks a piece when its health runs out', () => {
  const w = flatWorld();
  const s = addPiece(w, PIECE_PALISADE, 0, 10, 10, FEET); // wood, 60
  blast(w, 10, 11, FEET + 1, 1);
  assert.equal(w.pieces.health[s], 60 - PIECE_BLAST_WOOD);
  blast(w, 10, 11, FEET + 1, 1);
  assert.equal(w.pieces.state[s], P_NONE);
  assert.equal(getCell(w, 10, 10, FEET), RUBBLE);
  assert.equal(getCell(w, 10, 10, FEET + 1), RUBBLE);
});

test('pieces are in the checksum and in copies', () => {
  const w = flatWorld();
  const s = addPiece(w, PIECE_WALL, 0, 10, 10, FEET);
  const copy = cloneWorld(w);
  assert.equal(stateChecksum(copy), stateChecksum(w));
  damagePiece(copy, s, 10);
  assert.notEqual(stateChecksum(copy), stateChecksum(w));
  assert.equal(w.pieces.health[s], 400, 'the copy is independent');
  const again = cloneWorld(w);
  setCell(again, 10, 10, GROUND, AIR); // marks the piece for a check
  assert.notEqual(stateChecksum(again), stateChecksum(w));
  assert.equal(pieceAtCell(again, 12, 10, FEET), s, 'the copy has its own index');
  removePiece(again, s);
  assert.equal(pieceAtCell(w, 12, 10, FEET), s);
  assert.equal(NO_CASTLE, 255);
});

// Jobs and rounds (2026-12-04): the home tile is beside the door, so the walk home is measured to
// it and ends within STORE_REACH (2) of it; it may run along the outside of a wall (it used to have
// to keep a tile away from every piece, which no walk to a tile beside the door can).
test('seeds 1 to 30: from every tree, crop, bush and boulder near a home tile, the straight walk home never crosses a castle piece', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const w = generateMap({ seed });
    const W = w.width, o = w.objects, head = w.pieces.head;
    const near = (x, y) => head[y * W + x] !== -1;
    let checked = 0;
    for (let k = 0; k < o.count; k++) {
      if (o.type[k] === 0 || o.type[k] === OBJ_SMELTER) continue;
      for (const c of w.castles) {
        if (Math.max(Math.abs(o.x[k] - c.gateX), Math.abs(o.y[k] - c.gateY)) > 30) continue;
        checked++;
        // The walk Go home takes: the compass direction that brings it closest, on every tile.
        let x = o.x[k], y = o.y[k];
        for (;;) {
          assert.ok(!near(x, y), `seed ${seed}: the walk home from (${o.x[k]}, ${o.y[k]}) passes (${x}, ${y}), by a piece`);
          if (Math.abs(x - c.gateX) <= 2 && Math.abs(y - c.gateY) <= 2) break;
          x += Math.sign(c.gateX - x);
          y += Math.sign(c.gateY - y);
        }
      }
    }
    // (0.1.01: the home supplies are small, about 34 objects a castle.)
    assert.ok(checked > 60, `seed ${seed}: ${checked} objects near the gates`);
    // The wood stands in front of the wall with the door (in castle 0's own turned coordinates,
    // the door's wall is at x 7).
    for (let k = 0; k < o.count; k++) {
      if (o.type[k] !== 1 && o.type[k] !== 2) continue;
      const c = w.castles[0];
      if (Math.max(Math.abs(o.x[k] - c.gateX), Math.abs(o.y[k] - c.gateY)) <= 30) assert.ok(layoutOf(c, o.x[k], o.y[k])[0] >= 7 - 3, `seed ${seed}: a tree behind the door wall`);
    }
  }
});
