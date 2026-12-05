// Milestone 4, the workers' castle directives: Build defence, Reinforce castle (and the bigger
// worker cap from stone given to the keep), Rebuild damage (mending, and raising ruins again) and
// Dig moat. Plus the reads for the drawing code. Small hand-built worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, AIR, WATER, RUBBLE, WALL_WOOD, WALL_STONE, OBJ_PILE, OBJ_PINE, DIR_N, DIR_E,
  DIR_S, DIR_W, RES_WOOD, RES_STONE, LIMIT_TICKS, LIMIT_TILES, W_NONE, PIECES, PIECE_KEEP,
  PIECE_TOWER, PIECE_WALL, PIECE_DOOR, PIECE_PALISADE, PIECE_SEGMENT, DEFENCE_PALISADE,
  DEFENCE_STONE_WALL, REPAIR_TOWERS, REPAIR_WALLS, REPAIR_DOOR, BUILD_TICKS, REINFORCE_HEALTH,
  REPAIR_HEALTH, FLAG_PATH, PIECE_CHECK_TICKS, WORKER_CAP_MAX, MATERIALS,
} from '../src/sim/constants.js';
import {
  D_MOVE, D_WAIT, D_TAKE, D_COLLECT, D_REPEAT, D_DEFEND, D_REINFORCE, D_REBUILD, D_MOAT, DIRECTIVES,
  validStep,
} from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, getCell, addObject, addStore } from '../src/sim/world.js';
import { spawnWorker, workerHandle, ACT_DEFEND, SEEK_PIECE, SEEK_RUIN } from '../src/sim/workers.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { addPiece, damagePiece, pieceAtCell, workerCapOf, P_STANDING, P_NONE, P_FALLING } from '../src/sim/pieces.js';
import { castleInfo, createCastleInfo, listRuins, sensedTarget } from '../src/sim/roster.js';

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

function runUntil(w, cond, limit = 6000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
  return t;
}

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

function load(w, i, res, amount) {
  w.workers.loadRes[i] = res;
  w.workers.loadAmount[i] = amount;
}

const STAY = [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30000];
const move = (dir, tiles) => [D_MOVE, dir, 0, 0, tiles ? LIMIT_TILES : 0, tiles || 0];
const defend = (kind) => [D_DEFEND, kind, 0, 0, 0, 0];
const reinforce = [D_REINFORCE, 0, 0, 0, 0, 0];
const rebuild = (first) => [D_REBUILD, first, 0, 0, 0, 0];
const moat = [D_MOAT, 0, 0, 0, 0, 0];

test('the four directives are rows of the table with their arguments and limits', () => {
  assert.equal(DIRECTIVES[D_DEFEND].key, 'defence');
  assert.equal(DIRECTIVES[D_DEFEND].args[0].kind, 'defence');
  assert.equal(DIRECTIVES[D_DEFEND].args[0].max, 1);
  assert.equal(DIRECTIVES[D_REINFORCE].args[0].kind, 'reinforce'); // milestone 5b: pieces or ground
  assert.equal(DIRECTIVES[D_REBUILD].args[0].kind, 'repair');
  assert.equal(DIRECTIVES[D_REBUILD].args[0].max, 3);
  assert.equal(DIRECTIVES[D_MOAT].args.length, 0);
  for (const d of [D_DEFEND, D_REINFORCE, D_REBUILD, D_MOAT]) assert.deepEqual(DIRECTIVES[d].limits, [0, 1]);
  assert.ok(validStep(defend(DEFENCE_STONE_WALL), 0));
  assert.ok(!validStep(defend(2), 0));
  assert.ok(validStep(rebuild(REPAIR_TOWERS), 0));
  assert.ok(!validStep([D_MOAT, 1, 0, 0, 0, 0], 0));
});

// ---------------------------------------------------------------------------------------------
// Build defence
// ---------------------------------------------------------------------------------------------

test('Build defence raises a segment on the tile behind the worker, takes BUILD_TICKS and uses 5 units', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 10, DIR_N);
  load(w, i, RES_STONE, 5);
  give(w, i, [defend(DEFENCE_STONE_WALL), STAY]);
  run(w, 2);
  assert.equal(w.workers.action[i], ACT_DEFEND);
  run(w, BUILD_TICKS - 5);
  assert.equal(getCell(w, 10, 11, FEET), AIR, 'not yet');
  run(w, 10);
  const s = pieceAtCell(w, 10, 11, FEET);
  assert.ok(s >= 0, 'a segment stands south of the worker, which faces north');
  assert.equal(w.pieces.kind[s], PIECE_SEGMENT);
  assert.equal(w.pieces.owner[s], 0);
  assert.equal(getCell(w, 10, 11, FEET + 3), WALL_STONE);
  assert.equal(getCell(w, 10, 11, FEET + 4), AIR, '4 high');
  assert.equal(w.workers.loadAmount[i], 0, 'its 5 stone are used');
  assert.equal(w.workers.step[i], 1, 'and the step ended');
  assert.equal(w.ruins.count, 0);
  // A palisade is wood.
  const j = spawnWorker(w, 0, 20, 10, DIR_E);
  load(w, j, RES_WOOD, 5);
  give(w, j, [defend(DEFENCE_PALISADE), STAY]);
  run(w, BUILD_TICKS + 5);
  const t = pieceAtCell(w, 19, 10, FEET);
  assert.equal(w.pieces.kind[t], PIECE_PALISADE);
  assert.equal(getCell(w, 19, 10, FEET + 2), WALL_WOOD);
  assert.equal(getCell(w, 19, 10, FEET + 3), AIR, '3 high');
});

test('Build defence cannot be done without 5 units of the right material, or with the tile behind taken', () => {
  const w = flatWorld();
  const few = spawnWorker(w, 0, 5, 5, DIR_N);
  load(w, few, RES_STONE, 4);
  const wrong = spawnWorker(w, 0, 10, 5, DIR_N);
  load(w, wrong, RES_WOOD, 5);
  // Behind: an object; a piece; a worker standing there.
  const obj = spawnWorker(w, 0, 15, 5, DIR_N);
  load(w, obj, RES_STONE, 5);
  addObject(w, OBJ_PINE, 15, 6);
  const wall = spawnWorker(w, 0, 20, 5, DIR_N);
  load(w, wall, RES_STONE, 5);
  addPiece(w, PIECE_SEGMENT, 0, 20, 6, FEET);
  const crowd = spawnWorker(w, 0, 25, 5, DIR_N);
  load(w, crowd, RES_STONE, 5);
  const stander = spawnWorker(w, 1, 25, 6, DIR_N);
  applyCommand(w, { t: 'quick', p: 1, workers: [workerHandle(w, stander)], order: 'halt' });
  const all = [few, wrong, obj, wall, crowd];
  // Halt them after the first look, so pacing does not carry them off.
  give(w, all, [[D_DEFEND, DEFENCE_STONE_WALL, 0, 0, 0, 0]]);
  run(w, 2);
  for (const i of all) assert.ok(w.workers.stuckTimer[i] > 0, `worker at x ${w.workers.x[i]} cannot do it`);
  assert.equal(w.pieces.count, 1, 'nothing was built');
});

test('the walk-and-build loop leaves a closed line of segments behind the worker', () => {
  const w = flatWorld();
  // Piles of wood along the way, one beside each tile it will stand on.
  for (let y = 4; y <= 20; y++) addObject(w, OBJ_PILE, 11, y, 5, RES_WOOD);
  const i = spawnWorker(w, 0, 10, 20, DIR_N);
  give(w, i, [[D_COLLECT, RES_WOOD, 0, 0, 0, 0], move(DIR_N, 1), defend(DEFENCE_PALISADE), [D_REPEAT, 0, 0, 0, 0, 0]]);
  runUntil(w, () => w.workers.y[i] <= 10, 5000);
  run(w, 100);
  const line = [];
  for (let y = 0; y < 32; y++) if (pieceAtCell(w, 10, y, FEET) >= 0) line.push(y);
  assert.ok(line.length >= 8, `segments: ${line.length}`);
  for (let k = 1; k < line.length; k++) assert.equal(line[k], line[k - 1] + 1, 'no gap in the line');
  assert.equal(line[line.length - 1], 20, 'starting from the tile it first left');
  for (const y of line) assert.equal(w.pieces.kind[pieceAtCell(w, 10, y, FEET)], PIECE_PALISADE);
});

// ---------------------------------------------------------------------------------------------
// Reinforce castle
// ---------------------------------------------------------------------------------------------

test('Reinforce castle raises health up to double and no further; the step ends when nothing can take the rest', () => {
  const w = flatWorld();
  const s = addPiece(w, PIECE_PALISADE, 0, 12, 10, FEET); // wood, 60: room for 12 units at 5 each
  const i = spawnWorker(w, 0, 8, 10, DIR_E);
  load(w, i, RES_WOOD, 5);
  give(w, i, [reinforce, STAY]);
  run(w, 3);
  assert.equal(w.workers.seekKind[i], SEEK_PIECE, 'it noticed the palisade and walks to it');
  const out = sensedTarget(w, i, {});
  assert.deepEqual([out.x, out.y], [12, 10]);
  runUntil(w, () => w.workers.step[i] === 1, 400);
  assert.equal(w.pieces.health[s], 60 + 5 * REINFORCE_HEALTH);
  for (let n = 0; n < 2; n++) {
    load(w, i, RES_WOOD, 5);
    give(w, i, [reinforce, STAY]);
    runUntil(w, () => w.workers.step[i] === 1, 400);
  }
  assert.equal(w.pieces.health[s], 120, 'twice its normal health');
  assert.equal(w.workers.loadAmount[i], 3, 'only 2 of the last 5 were taken');
});

test('Reinforce castle: stone handed to the keep raises the worker cap by 5 for every 25, up to 100', () => {
  const w = flatWorld();
  const k = castle(w, 0, 10, 10, 18, 10);
  const keep = addPiece(w, PIECE_KEEP, 0, 8, 8, FEET, false, k);
  w.castles[k].keep = keep;
  w.rules.workerCap = 30;
  w.stock[RES_STONE] = 1000;
  const i = spawnWorker(w, 0, 16, 10, DIR_W);
  // Take stone at the gate, reinforce the keep (it walks to it, 3 tiles), go back, repeat.
  give(w, i, [[D_TAKE, RES_STONE, 0, 0, 0, 0], reinforce, [D_REPEAT, 0, 0, 0, 0, 0]]);
  runUntil(w, () => w.castles[k].keepStone >= 25, 3000);
  assert.equal(w.castles[k].keepStone, 25);
  assert.equal(w.pieces.health[keep], 2000 + 25 * REINFORCE_HEALTH);
  assert.equal(workerCapOf(w, w.castles[k]), 35);
  const info = castleInfo(w, k, createCastleInfo());
  assert.equal(info.workerCap, 35);
  assert.equal(info.keep, keep);
  assert.equal(info.fallen, false);
  // The cap stops at 100; a rules cap of 0 still means no spawning; one above 100 stays.
  w.castles[k].keepStone = 10000;
  assert.equal(workerCapOf(w, w.castles[k]), WORKER_CAP_MAX);
  w.rules.workerCap = 0;
  assert.equal(workerCapOf(w, w.castles[k]), 0);
  w.rules.workerCap = 400;
  assert.equal(workerCapOf(w, w.castles[k]), 400);
});

test('the gate lets out workers up to the raised cap', () => {
  const w = flatWorld();
  const k = castle(w, 0, 5, 10, 12, 10);
  w.rules = { ...w.rules, workerCap: 2, spawnTicks: 5 };
  run(w, 60);
  assert.equal(w.workers.alive, 2);
  w.castles[k].keepStone = 50; // two steps of 25: +10
  run(w, 100);
  assert.equal(w.workers.alive, 12);
});

// ---------------------------------------------------------------------------------------------
// Rebuild damage
// ---------------------------------------------------------------------------------------------

test('Rebuild damage mends the kind named first, then the others, up to normal health', () => {
  const w = flatWorld();
  const wall = addPiece(w, PIECE_WALL, 0, 10, 12, FEET);   // nearer
  const tower = addPiece(w, PIECE_TOWER, 0, 10, 4, FEET);  // further, named first
  damagePiece(w, wall, 50);
  damagePiece(w, tower, 150);
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  load(w, i, RES_STONE, 5);
  give(w, i, [rebuild(REPAIR_TOWERS), STAY]);
  runUntil(w, () => w.workers.step[i] === 1, 400);
  assert.equal(w.pieces.health[tower], 600 - 150 + 5 * REPAIR_HEALTH, 'the tower first');
  assert.equal(w.pieces.health[wall], 350);
  // Next load: the tower needs 50 (3 units), the rest goes to the wall (it needs 50: 3 units).
  load(w, i, RES_STONE, 5);
  give(w, i, [rebuild(REPAIR_TOWERS), STAY]);
  runUntil(w, () => w.workers.step[i] === 1, 600);
  assert.equal(w.pieces.health[tower], 600, 'normal health, no more');
  assert.equal(w.pieces.health[wall], 350 + 2 * REPAIR_HEALTH, 'then the wall');
  // A wooden door is not mended with stone.
  const door = addPiece(w, PIECE_DOOR, 0, 14, 9, FEET);
  damagePiece(w, door, 100);
  load(w, i, RES_STONE, 5);
  give(w, i, [rebuild(REPAIR_DOOR), STAY]);
  runUntil(w, () => w.workers.step[i] === 1, 600);
  assert.equal(w.pieces.health[door], PIECES[PIECE_DOOR].health - 100);
  assert.equal(w.pieces.health[wall], 400, 'the stone went to the wall');
});

test('Rebuild damage raises a ruin once its cost is delivered, clearing the rubble', () => {
  const w = flatWorld();
  const k = castle(w, 0, 5, 10, 16, 10);
  w.stock[RES_STONE] = 1000;
  const wall = addPiece(w, PIECE_WALL, 0, 10, 13, FEET, false, k);
  damagePiece(w, wall, 1000);
  assert.equal(getCell(w, 11, 13, FEET), RUBBLE);
  const ruins = listRuins(w, 0);
  assert.equal(ruins.length, 1);
  assert.deepEqual([ruins[0].kind, ruins[0].x, ruins[0].y, ruins[0].z, ruins[0].got, ruins[0].cost], [PIECE_WALL, 10, 13, FEET, 0, PIECES[PIECE_WALL].cost]);
  const i = spawnWorker(w, 0, 15, 10, DIR_W);
  give(w, i, [[D_TAKE, RES_STONE, 0, 0, 0, 0], rebuild(REPAIR_WALLS), [D_REPEAT, 0, 0, 0, 0, 0]]);
  run(w, 40);
  runUntil(w, () => pieceAtCell(w, 11, 13, FEET) >= 0, 3000);
  const s = pieceAtCell(w, 11, 13, FEET);
  assert.equal(w.pieces.kind[s], PIECE_WALL);
  assert.equal(w.pieces.health[s], 400);
  assert.equal(w.pieces.castle[s], k, 'still a starting piece: it can be a ruin again');
  for (let x = 10; x < 14; x++) for (let z = FEET; z < FEET + 4; z++) assert.equal(getCell(w, x, 13, z), WALL_STONE);
  assert.equal(listRuins(w, 0).length, 0);
  assert.equal(w.stock[RES_STONE], 1000 - PIECES[PIECE_WALL].cost - w.workers.loadAmount[i], 'exactly its cost went in');
});

test('a ruin is not raised while the ground under it is missing, and is once the ground is back', () => {
  const w = flatWorld();
  const k = castle(w, 0, 5, 10, 16, 10);
  const door = addPiece(w, PIECE_DOOR, 0, 10, 10, FEET, false, k);
  w.castles[k].door = door;
  damagePiece(w, door, PIECES[PIECE_DOOR].health);
  assert.equal(w.castles[k].door, -1);
  // The rubble and the ground under where it stood are dug away.
  for (const x of [10, 11]) for (let z = GROUND - 2; z <= FEET + 1; z++) setCell(w, x, 10, z, AIR);
  // Jobs and rounds: a worker handed a scroll with a load walks home and unloads first, so this one
  // fetches the wood itself, a load a round, from its castle's store (5 tiles from the ruin).
  w.stock[RES_WOOD] = 100;
  const i = spawnWorker(w, 0, 16, 10, DIR_W);
  give(w, i, [[D_TAKE, RES_WOOD, 0, 0, 0, 0], rebuild(REPAIR_DOOR)]);
  runUntil(w, () => listRuins(w, 0)[0].got === PIECES[PIECE_DOOR].cost, 2000);
  run(w, PIECE_CHECK_TICKS * 2);
  assert.equal(pieceAtCell(w, 10, 10, FEET), -1, 'no ground, no door');
  // Ground back under it: the next check raises it.
  for (const x of [10, 11]) for (let z = GROUND - 2; z <= GROUND; z++) setCell(w, x, 10, z, DIRT);
  run(w, PIECE_CHECK_TICKS + 1);
  const s = pieceAtCell(w, 10, 10, FEET);
  assert.equal(w.pieces.kind[s], PIECE_DOOR);
  assert.equal(w.castles[k].door, s, 'the castle has its door again');
});

// ---------------------------------------------------------------------------------------------
// Dig moat
// ---------------------------------------------------------------------------------------------

test('Dig moat leaves two cells of water behind the worker; it cannot be done underground or on a road', () => {
  const w = flatWorld();
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  give(w, i, [move(DIR_E, 1), moat, [D_REPEAT, 0, 4, 0, 0, 0], STAY]);
  run(w, 600);
  // Moved 5 times, dug behind each time: tiles 10 to 14.
  for (let x = 10; x <= 14; x++) {
    assert.equal(getCell(w, x, 10, GROUND), WATER, `x ${x}`);
    assert.equal(getCell(w, x, 10, GROUND - 1), WATER);
    assert.equal(getCell(w, x, 10, GROUND - 2), DIRT);
    assert.equal(w.top[10 * w.width + x], GROUND - 2);
  }
  assert.equal(getCell(w, 15, 10, GROUND), DIRT, 'not under itself');
  assert.equal(w.workers.x[i], 15);
  // On a road: cannot.
  const r = spawnWorker(w, 0, 30, 20, DIR_E);
  w.flags[20 * w.width + 29] |= FLAG_PATH;
  give(w, r, [moat]);
  run(w, 2);
  assert.ok(w.workers.stuckTimer[r] > 0);
  assert.equal(getCell(w, 29, 20, GROUND), DIRT);
  // Underground (in a pit dug under the surface, a roof over it): cannot.
  const u = flatWorld();
  for (let x = 5; x <= 8; x++) for (let z = 7; z <= 8; z++) setCell(u, x, 5, z, AIR);
  const v = spawnWorker(u, 0, 6, 5, DIR_E);
  u.workers.z[v] = 7; u.workers.tz[v] = 7;
  give(u, v, [moat]);
  run(u, 2);
  assert.ok(u.workers.stuckTimer[v] > 0);
});

test('a worker of either side that walks into the moat drowns; enough bodies let the next one cross', () => {
  const w = flatWorld();
  // A moat across the way: tiles (20, y) for y 8..12, two deep.
  for (let y = 8; y <= 12; y++) for (const z of [GROUND, GROUND - 1]) setCell(w, 20, y, z, WATER);
  const goEast = [move(DIR_E, 8), STAY];
  const first = spawnWorker(w, 1, 17, 10, DIR_E);
  give(w, first, goEast, 1);
  run(w, 200);
  assert.equal(w.workers.state[first], W_NONE, 'it drowned');
  assert.equal(getCell(w, 20, 10, GROUND - 1), MATERIALS.findIndex((m) => m.name === 'body'), 'its body lies at the bottom');
  const next = spawnWorker(w, 0, 17, 10, DIR_E);
  give(w, next, goEast, 0);
  run(w, 200);
  assert.notEqual(w.workers.state[next], W_NONE, 'the next one waded across');
  assert.equal(w.workers.x[next], 25);
});

// ---------------------------------------------------------------------------------------------
// Reads for the drawing code
// ---------------------------------------------------------------------------------------------

test('the roster: a falling piece shows how far it dropped; castles and ruins are listed', () => {
  const w = flatWorld();
  const k = castle(w, 0, 10, 10, 20, 10);
  const tower = addPiece(w, PIECE_TOWER, 0, 4, 4, FEET + 6, false, k); // floating
  let seen = false;
  for (let t = 0; t < PIECE_CHECK_TICKS + 10; t++) {
    stepWorld(w);
    if (w.pieces.state[tower] === P_FALLING) {
      seen = true;
      assert.equal(w.pieces.drop[tower], 1);
      assert.ok(w.pieces.fallen[tower] >= 1);
    }
  }
  assert.ok(seen);
  assert.equal(w.pieces.state[tower], P_NONE);
  const ruins = listRuins(w, -1);
  assert.equal(ruins.length, 1);
  assert.equal(ruins[0].kind, PIECE_TOWER);
  assert.equal(ruins[0].z, FEET + 6, 'where it stood, before it fell');
  assert.equal(ruins[0].castle, k);
  assert.equal(listRuins(w, 1).length, 0);
  const { archerSlots, archerHandles, ...info } = castleInfo(w, k, createCastleInfo());
  assert.deepEqual(info, { owner: 0, keep: -1, door: -1, workerCap: 0, fallen: false, fallenTick: -1, keepStone: 0,
    // Milestone 5a: the hold counter, taken and beaten.
    hold: 0, holdTicks: 600, taken: false, takenTick: -1, takenBy: -1, beaten: false, beatenTick: -1, beatenHow: 0,
    // 0.1.01: the keep archers inside (none; their slots and handles in the two arrays).
    archers: 0, archersMax: 6 });
  assert.equal(archerSlots.length, 6);
  assert.equal(archerHandles.length, 6);
  assert.equal(castleInfo(w, 5, createCastleInfo()), null);
  assert.equal(P_STANDING, 1);
});

test('the castle directives follow the stuck rules and time limits; segments built by workers leave no ruin', () => {
  const w = flatWorld();
  // Reinforce with nothing in its arms cannot be done: its "when stuck" list runs.
  const i = spawnWorker(w, 0, 10, 10, DIR_E);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 's', colour: 0, main: [reinforce, STAY], stuck: [[D_WAIT, 0, 0, 0, LIMIT_TICKS, 50]] } }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, workers: [workerHandle(w, i)], id: w.lastScrollId }));
  run(w, 3);
  assert.equal(w.workers.list[i], 1, 'it went into its "when stuck" list');
  assert.ok(w.workers.stuckTimer[i] > 0);
  // A time limit shorter than BUILD_TICKS ends Build defence with nothing built.
  const j = spawnWorker(w, 0, 20, 10, DIR_N);
  load(w, j, RES_STONE, 5);
  give(w, j, [[D_DEFEND, DEFENCE_STONE_WALL, 0, 0, LIMIT_TICKS, 20], STAY]);
  run(w, BUILD_TICKS + 10);
  assert.equal(w.workers.step[j], 1);
  assert.equal(pieceAtCell(w, 20, 11, FEET), -1);
  assert.equal(w.workers.loadAmount[j], 5);
  // Built without a limit, then broken: no ruin record.
  give(w, j, [defend(DEFENCE_STONE_WALL), STAY]);
  run(w, BUILD_TICKS + 5);
  const s = pieceAtCell(w, 20, 11, FEET);
  assert.ok(s >= 0);
  damagePiece(w, s, 1000);
  assert.equal(getCell(w, 20, 11, FEET), RUBBLE);
  assert.equal(listRuins(w, -1).length, 0);
});
