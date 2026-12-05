// Commands: the one validated way players change anything. Every kind is accepted when valid
// and refused, with nothing changed, for each kind of invalid input. Also scrolls under edit,
// deletion, custom scrolls, the gate scroll and spawning, the quick orders and the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRAIL_MAX,
  LEVELS, DIRT, AIR, DIR_E, DIR_W, DIR_N, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, MAX_STEPS,
  MAX_SCROLLS, NAME_MAX, LIST_MAIN, RES_WOOD, W_NONE, STONE, DIG_DOWN, DIG_UP, MATERIALS, RESOURCES,
} from '../src/sim/constants.js';
import { D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_DROP, D_REPEAT, DIRECTIVES } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, setCell, getCell, addStore, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, killWorker, workerHandle, workerFromHandle, SCROLL_NONE, trailStep } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { findScroll } from '../src/sim/scrolls.js';

const GROUND = 10;

function flatWorld(width = 48, height = 32) {
  const w = createWorld(width, height);
  for (let t = 0; t < width * height; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}

function castle(w, p, gx, gy) {
  w.castles.push({ x: gx - 3, y: gy, gateX: gx, gateY: gy, owner: p });
  addStore(w, p, gx, gy);
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

function runUntil(w, cond, limit = 3000) {
  let t = 0;
  while (!cond() && t < limit) { stepWorld(w); t++; }
  assert.ok(cond(), `condition not reached in ${limit} ticks`);
}

const move = (dir, kind = LIMIT_NONE, limit = 0) => [D_MOVE, dir, 0, 0, kind, limit];
const wait = (ticks) => [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks];
const scroll = (main, extra = {}) => ({ name: 'Woodcutter', colour: 2, custom: false, main, stuck: [], done: [], ...extra });

/** Applies a command that must be refused, and checks that nothing changed. */
function refused(w, command, why) {
  const before = stateChecksum(w);
  const last = w.lastScrollId;
  assert.equal(applyCommand(w, command), false, why);
  assert.equal(stateChecksum(w), before, `${why}: nothing changed`);
  assert.equal(w.lastScrollId, last);
}

// ---------------------------------------------------------------------------------------------

test('the directive table: every row has an id equal to its index, a key, a category and limits', () => {
  DIRECTIVES.forEach((row, k) => {
    assert.equal(row.id, k);
    assert.ok(row.key && row.name && ['move', 'gather', 'dig', 'carry', 'flow', 'build', 'craft', 'fight', 'siege'].includes(row.category));
    assert.ok(row.args.length <= 3 && row.limits.length >= 1);
    for (const a of row.args) assert.ok(Number.isInteger(a.min) && Number.isInteger(a.max) && a.kind);
  });
});

test('createScroll: accepted when valid, ids per player in order, never reused', () => {
  const w = flatWorld();
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([move(DIR_E)]) }));
  assert.equal(w.lastScrollId, 1);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 1, scroll: scroll([wait(5)]) }));
  assert.equal(w.lastScrollId, 1, 'ids are per player');
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)], { name: '  Miner  ' }) }));
  assert.equal(w.lastScrollId, 2);
  const slot = findScroll(w, 0, 2);
  assert.equal(w.scrolls[slot].name, 'Miner', 'the name is trimmed');
  assert.ok(applyCommand(w, { t: 'deleteScroll', p: 0, id: 2 }));
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)]) }));
  assert.equal(w.lastScrollId, 3, 'a deleted id is not handed out again');
  // Every directive with in-range arguments, and every list.
  const all = [
    [D_MOVE, 7, 1, 0, LIMIT_TILES, 1000], [D_HOME, 0, 0, 0, LIMIT_TICKS, 1], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 36000],
    [D_COLLECT, 4, 0, 0, 0, 0], [D_DIG, 0, DIG_UP, STONE, LIMIT_TILES, 3], [D_DROP, 1, 0, 0, 0, 0],
    [D_REPEAT, 0, 999, 0, 0, 0],
  ];
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll(all, { stuck: [wait(1)], done: [move(DIR_W)] }) }));
});

test('createScroll is refused, with nothing changed, for each kind of invalid input', () => {
  const w = flatWorld();
  const ok = scroll([move(DIR_E)]);
  refused(w, { t: 'createScroll', p: 8, scroll: ok }, 'player out of range');
  refused(w, { t: 'createScroll', p: -1, scroll: ok }, 'negative player');
  refused(w, { t: 'createScroll', p: '0', scroll: ok }, 'player not a number');
  refused(w, { t: 'createScroll', p: 0 }, 'no scroll');
  refused(w, { t: 'nonsense', p: 0 }, 'unknown command');
  refused(w, { t: 'toString', p: 0 }, 'not a command of the table');
  refused(w, null, 'not an object');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[99, 0, 0, 0, 0, 0]]) }, 'unknown directive');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[-1, 0, 0, 0, 0, 0]]) }, 'negative directive');
  // Jobs and rounds: Move's direction 8 is "keep going" (DIR_KEEP); 9 is out of range.
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([move(9)]) }, 'direction out of range');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_DIG, 8, 2, 0, 0, 0]]) }, 'Dig has no "keep going"');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_MOVE, 0, 2, 0, 0, 0]]) }, 'follow path out of range');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_COLLECT, RESOURCES.length, 0, 0, 0, 0]]) }, 'resource out of range');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_DIG, 0, 0, 0, 0, 0]]) }, 'slope DIG_NONE');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_DIG, 0, DIG_DOWN, MATERIALS.length, 0, 0]]) }, 'unknown material');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_HOME, 1, 0, 0, 0, 0]]) }, 'an unused argument not 0');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_WAIT, 0, 0, 0, 0, 0]]) }, 'Wait without its time');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_WAIT, 0, 0, 0, LIMIT_TICKS, 0]]) }, 'a time limit of 0');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_WAIT, 0, 0, 0, LIMIT_TICKS, 36001]]) }, 'too long');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_HOME, 0, 0, 0, LIMIT_TILES, 4]]) }, 'a tile limit on Go home');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_MOVE, 0, 0, 0, LIMIT_NONE, 5]]) }, 'no limit but a number');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_MOVE, 0.5, 0, 0, 0, 0]]) }, 'not a whole number');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_MOVE, 0, 0, 0, 0]]) }, 'a step of five numbers');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5), [D_REPEAT, 1, 0, 0, 0, 0]]) }, 'Repeat at itself');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([[D_REPEAT, 1, 0, 0, 0, 0], wait(5)]) }, 'Repeat pointing forward');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5), [D_REPEAT, 0, 0, 0, LIMIT_TICKS, 5]]) }, 'a limit on Repeat');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5), [D_REPEAT, 0, 1000, 0, 0, 0]]) }, 'times out of range');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll(new Array(MAX_STEPS + 1).fill(wait(5))) }, 'too many steps');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)], { stuck: new Array(MAX_STEPS + 1).fill(wait(5)) }) }, 'too many in "when stuck"');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)], { name: 'x'.repeat(NAME_MAX + 1) }) }, 'name too long');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)], { name: '   ' }) }, 'a named scroll needs a name');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)], { colour: 8 }) }, 'colour out of range');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)], { custom: 'yes' }) }, 'custom not a flag');
  refused(w, { t: 'createScroll', p: 0, scroll: scroll('wait') }, 'main not a list');
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5)], { name: '', custom: true }) }),
    'a custom scroll may have no name');
  for (let k = 0; k < MAX_SCROLLS; k++) assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: ok }));
  refused(w, { t: 'createScroll', p: 0, scroll: ok }, 'too many named scrolls');
  assert.ok(applyCommand(w, { t: 'createScroll', p: 1, scroll: ok }), 'the other player still may');
});

test('assign: own live workers start the scroll; stale, dead and other players\' handles are skipped', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 8, DIR_N);
  const b = spawnWorker(w, 1, 12, 8, DIR_N);
  const dead = spawnWorker(w, 0, 14, 8, DIR_N);
  const deadHandle = workerHandle(w, dead);
  killWorker(w, dead);
  const reborn = spawnWorker(w, 0, 16, 8, DIR_N);
  assert.equal(reborn, dead, 'the slot was reused');
  assert.notEqual(workerHandle(w, reborn), deadHandle, 'with a new generation');
  assert.equal(workerFromHandle(w, deadHandle), -1);
  assert.equal(workerFromHandle(w, workerHandle(w, reborn)), reborn);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([move(DIR_E)]) }));
  const id = w.lastScrollId, slot = findScroll(w, 0, id);
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id, workers: [workerHandle(w, a), workerHandle(w, b), deadHandle, 99999] }));
  const ws = w.workers;
  assert.equal(ws.scroll[a], slot);
  assert.equal(ws.scroll[b], -2, "the other player's worker is untouched");
  assert.equal(ws.scroll[reborn], -2, 'the stale handle did not hit the new worker');
  assert.equal(w.scrolls[slot].followers, 1);
  refused(w, { t: 'assign', p: 0, id: 77, workers: [workerHandle(w, a)] }, 'unknown scroll');
  refused(w, { t: 'assign', p: 1, id, workers: [workerHandle(w, b)] }, "another player's scroll");
  refused(w, { t: 'assign', p: 0, id, workers: 'all' }, 'workers not a list');
  refused(w, { t: 'assign', p: 0, id, workers: [1.5] }, 'a handle not a whole number');
  // Halting is lifted by an assign.
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'halt', workers: [workerHandle(w, a)] }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id, workers: [workerHandle(w, a)] }));
  assert.equal(ws.halted[a], 0);
  assert.equal(w.scrolls[slot].followers, 1, 'reassigning to the same scroll keeps the count right');
});

test('assign -1 sends a worker home, where it waits, idle', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 25, 8, DIR_E);
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: -1, workers: [workerHandle(w, i)] }));
  const ws = w.workers;
  assert.equal(ws.scroll[i], SCROLL_NONE);
  stepWorld(w);
  assert.equal(ws.homeward[i], 1, 'with no gate scroll it heads home at once');
  runUntil(w, () => ws.idle[i] === 1);
  assert.equal(ws.x[i], 7);
  assert.equal(ws.homeward[i], 0);
  run(w, 100);
  assert.equal(ws.x[i], 7, 'it stays');
});

// 0.1.01 (the owner: guards "get stuck with whatever orders they were given last"): an edit makes
// every follower give its round up and start the new lists (it used to stay on the same step number
// if that still existed). No castle here, so home is wherever they stand: the new round starts at once.
test('editing a scroll under its followers: every follower starts the new lists afresh', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 8, DIR_N);
  const b = spawnWorker(w, 0, 10, 12, DIR_N);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([wait(5), wait(5), wait(500)]) }));
  const id = w.lastScrollId;
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id, workers: [workerHandle(w, a)] }));
  run(w, 30);
  const ws = w.workers;
  assert.equal(ws.step[a], 2);
  assert.ok(ws.stepTicks[a] > 0);
  assert.ok(applyCommand(w, { t: 'editScroll', p: 0, id, scroll: scroll([wait(5), wait(5), move(DIR_E, LIMIT_TILES, 3), wait(50)]) }));
  assert.equal(ws.step[a], 0, 'the new lists from their first step');
  assert.equal(ws.stepTicks[a], 0, 'its timer was cleared');
  run(w, 30);
  assert.ok(ws.x[a] > 10, 'and it does what they say');
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id, workers: [workerHandle(w, b)] }));
  // (b was a raw walker, maybe in the middle of a step: it finishes that step first.)
  runUntil(w, () => ws.step[b] === 2, 30);
  assert.ok(applyCommand(w, { t: 'editScroll', p: 0, id, scroll: scroll([wait(40), wait(5)]) }));
  assert.equal(ws.step[b], 0, 'step 2 is gone: the main list again');
  assert.equal(ws.list[b], LIST_MAIN);
  assert.equal(w.scrolls[findScroll(w, 0, id)].len[0], 2);
  refused(w, { t: 'editScroll', p: 1, id, scroll: scroll([wait(5)]) }, "another player's scroll");
  refused(w, { t: 'editScroll', p: 0, id, scroll: scroll([move(9)]) }, 'an invalid scroll');
  refused(w, { t: 'editScroll', p: 0, id: 55, scroll: scroll([wait(5)]) }, 'unknown id');
});

test('deleting a scroll sends its followers home and clears a gate that used it', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 20, 8, DIR_N);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([move(DIR_E)]) }));
  const id = w.lastScrollId;
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id, workers: [workerHandle(w, i)] }));
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id }));
  assert.equal(w.gateScroll[0], id);
  run(w, 50);
  refused(w, { t: 'deleteScroll', p: 1, id }, "another player's scroll");
  assert.ok(applyCommand(w, { t: 'deleteScroll', p: 0, id }));
  assert.equal(findScroll(w, 0, id), -1);
  assert.equal(w.gateScroll[0], -1);
  const ws = w.workers;
  assert.equal(ws.scroll[i], SCROLL_NONE);
  runUntil(w, () => ws.idle[i] === 1);
  assert.ok(Math.abs(ws.x[i] - 5) <= 2, 'home');
  refused(w, { t: 'deleteScroll', p: 0, id }, 'already gone');
});

test('a custom scroll disappears when its last follower dies or is reassigned', () => {
  const w = flatWorld();
  const a = spawnWorker(w, 0, 10, 8, DIR_N);
  const b = spawnWorker(w, 0, 12, 8, DIR_N);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([wait(500)]) }));
  const named = w.lastScrollId;
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([wait(500)], { custom: true, name: '' }) }));
  const custom = w.lastScrollId;
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: custom }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: custom, workers: [workerHandle(w, a), workerHandle(w, b)] }));
  killWorker(w, a);
  assert.notEqual(findScroll(w, 0, custom), -1, 'one follower left');
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: named, workers: [workerHandle(w, b)] }));
  assert.equal(findScroll(w, 0, custom), -1, 'gone with its last follower');
  assert.equal(w.gateScroll[0], -1, 'and off the gate');
  // The same through death.
  const c = spawnWorker(w, 0, 14, 8, DIR_N);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([wait(500)], { custom: true }) }));
  const other = w.lastScrollId;
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: other, workers: [workerHandle(w, c)] }));
  assert.ok(applyCommand(w, { t: 'blast', x: 14, y: 8, z: GROUND, radius: 3 }));
  assert.equal(w.workers.state[c], W_NONE);
  assert.equal(findScroll(w, 0, other), -1);
  assert.notEqual(findScroll(w, 0, named), -1, 'a named scroll stays with no followers');
});

test('the gate scroll and spawning with a cap: new workers come out every spawnTicks', () => {
  const w = flatWorld();
  castle(w, 0, 10, 8);
  castle(w, 1, 30, 20);
  w.rules = { spawnTicks: 40, workerCap: 3 };
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([move(DIR_N, LIMIT_TILES, 2), wait(5000)]) }));
  const id = w.lastScrollId;
  refused(w, { t: 'gate', p: 0, id: 99 }, 'unknown scroll');
  refused(w, { t: 'gate', p: 1, id }, "another player's scroll");
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id }));
  run(w, 39);
  assert.equal(w.workers.alive, 0);
  run(w, 1);
  assert.equal(w.workers.alive, 2, 'one from each gate');
  const ws = w.workers;
  assert.equal(ws.x[0], 10);
  assert.equal(ws.dir[0] === DIR_E || ws.dir[0] === DIR_N, true);
  run(w, 400);
  assert.equal(w.workers.alive, 6, 'no more than the cap per castle');
  let following = 0, idle = 0;
  for (let i = 0; i < ws.count; i++) {
    if (ws.owner[i] === 0 && ws.scroll[i] === findScroll(w, 0, id)) following++;
    if (ws.owner[i] === 1 && ws.idle[i] === 1) idle++;
  }
  assert.equal(following, 3, "player 0's follow the gate scroll");
  assert.equal(idle, 3, "player 1's, with no gate scroll, wait at their gate");
  // Facing away from the keep (the keep is west of the gate here).
  const v = flatWorld();
  castle(v, 0, 10, 8);
  v.rules.workerCap = 1;
  assert.ok(applyCommand(v, { t: 'createScroll', p: 0, scroll: scroll([move(DIR_N, LIMIT_TILES, 1), wait(5000)]) }));
  run(v, 40);
  assert.equal(v.workers.alive, 1);
  assert.equal(v.workers.dir[0], DIR_E, 'it comes out facing away from the keep');
  // With the cap at 0 (the default) nothing comes out.
  const z = flatWorld();
  castle(z, 0, 10, 8);
  run(z, 200);
  assert.equal(z.workers.alive, 0);
});

test('quick orders: halt keeps its place, resume goes on, turn faces back, home ends the round (0.1.01: not halted)', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  const i = spawnWorker(w, 0, 10, 8, DIR_N);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([move(DIR_E, LIMIT_TILES, 20), wait(5000)]) }));
  const id = w.lastScrollId;
  const h = [workerHandle(w, i)];
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id, workers: h }));
  run(w, 30);
  const ws = w.workers;
  const x = ws.x[i];
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'halt', workers: h }));
  run(w, 50);
  assert.ok(ws.x[i] <= x + 1, 'it stops (after the tile it was stepping to)');
  const stopped = ws.x[i];
  run(w, 50);
  assert.equal(ws.x[i], stopped);
  assert.equal(ws.step[i], 0, 'its place in the scroll is kept');
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'resume', workers: h }));
  run(w, 25);
  assert.ok(ws.x[i] > stopped, 'it walks on');
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'turn', workers: h }));
  assert.equal(ws.dir[i], DIR_W, 'faces the other way');
  assert.equal(ws.step[i], 0, 'the step goes on');
  const before = ws.x[i];
  run(w, 25);
  assert.ok(ws.x[i] < before, 'walking west now');
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'home', workers: h }));
  let nearest = 99;
  runUntil(w, () => { nearest = Math.min(nearest, Math.abs(ws.x[i] - 5)); return nearest <= 2 && ws.homeWhy[i] === 0; });
  assert.equal(ws.halted[i], 0, 'not halted at the gate');
  assert.equal(ws.step[i], 0, 'its scroll kept, a new round from the first step');
  assert.equal(ws.scroll[i], findScroll(w, 0, id));
  const atHome = ws.x[i];
  run(w, 30);
  assert.ok(ws.x[i] > atHome, 'and out again');
  refused(w, { t: 'quick', p: 0, order: 'dance', workers: h }, 'unknown order');
  refused(w, { t: 'quick', p: 0, order: 'constructor', workers: h }, 'not an order of the table');
  // An order to another player's worker is skipped (accepted, nothing changes).
  const before2 = stateChecksum(w);
  assert.ok(applyCommand(w, { t: 'quick', p: 1, order: 'resume', workers: h }));
  assert.equal(stateChecksum(w), before2);
  // A worker with no brain can be halted and resumed too, and walks on as before.
  const raw = spawnWorker(w, 0, 30, 20, DIR_E);
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'halt', workers: [workerHandle(w, raw)] }));
  run(w, 30);
  assert.ok(ws.x[raw] <= 31);
  assert.ok(applyCommand(w, { t: 'quick', p: 0, order: 'resume', workers: [workerHandle(w, raw)] }));
  run(w, 30);
  assert.ok(ws.x[raw] >= 33);
});

test('blast as a command: accepted in range, refused out of range', () => {
  const w = flatWorld();
  assert.ok(applyCommand(w, { t: 'blast', x: 10, y: 10, z: GROUND, radius: 3 }));
  assert.equal(getCell(w, 10, 10, GROUND), AIR);
  refused(w, { t: 'blast', x: 48, y: 10, z: GROUND, radius: 3 }, 'outside the map');
  refused(w, { t: 'blast', x: 10, y: 10, z: GROUND, radius: 0 }, 'radius 0');
  refused(w, { t: 'blast', x: 10, y: 10, z: GROUND, radius: 9 }, 'radius too big');
  refused(w, { t: 'blast', x: 10, y: 10, z: LEVELS, radius: 2 }, 'above the top');
  refused(w, { t: 'blast', x: '10', y: 10, z: GROUND, radius: 2 }, 'not a number');
});

test('the command log records accepted commands only, with their tick, and replays to the same state', () => {
  const make = () => {
    const w = flatWorld();
    castle(w, 0, 5, 8);
    w.rules.workerCap = 4;
    return w;
  };
  const w = make();
  w.recording = true;
  run(w, 10);
  const cmd = { t: 'createScroll', p: 0, scroll: scroll([move(DIR_E, LIMIT_TILES, 6), wait(30)]) };
  assert.ok(applyCommand(w, cmd));
  cmd.scroll.name = 'changed afterwards';
  assert.equal(applyCommand(w, { t: 'createScroll', p: 9, scroll: scroll([wait(5)]) }), false);
  run(w, 40);
  assert.ok(applyCommand(w, { t: 'gate', p: 0, id: 1 }));
  run(w, 200);
  assert.ok(applyCommand(w, { t: 'blast', x: 8, y: 8, z: GROUND, radius: 2 }));
  run(w, 100);
  assert.equal(w.commandLog.length, 3);
  assert.deepEqual(w.commandLog.map((e) => e.tick), [10, 50, 250]);
  assert.equal(w.commandLog[0].command.scroll.name, 'Woodcutter', 'the log keeps the command as applied');
  const json = JSON.parse(JSON.stringify(w.commandLog));
  const r = replayCommands(make(), json, w.tick);
  assert.equal(r.tick, w.tick);
  assert.equal(stateChecksum(r), stateChecksum(w));
  const c = cloneWorld(w);
  assert.equal(stateChecksum(c), stateChecksum(w), 'cloneWorld copies the new state too');
  assert.equal(DIR_N, 0);
  assert.equal(RES_WOOD, 0);
  assert.ok(setCell);
});

test('stateChecksum covers stock, stores, scrolls (names too), gate scrolls, rules and the new worker fields', () => {
  const w = flatWorld();
  castle(w, 0, 5, 8);
  // At home (jobs and rounds: a worker away from home would walk home first).
  const i = spawnWorker(w, 0, 6, 8, DIR_N);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: scroll([move(DIR_E), wait(50)]) }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, id: 1, workers: [workerHandle(w, i)] }));
  run(w, 5);
  const base = stateChecksum(w);
  const changes = [
    (c) => { c.stock[3] = 1; },
    (c) => { c.stores[0].x = 6; },
    (c) => { c.scrolls[0].name = 'Woodcuttes'; },
    (c) => { c.scrolls[0].steps[1] = 3; },
    (c) => { c.scrolls[0].colour = 3; },
    (c) => { c.gateScroll[0] = 1; },
    (c) => { c.rules.workerCap = 5; },
    (c) => { c.nextScrollId[1] = 4; },
    (c) => { c.workers.loadAmount[i] = 1; },
    (c) => { c.workers.step[i] = 0; },
    (c) => { c.workers.stepTicks[i]++; },
    (c) => { c.workers.gen[i] = 1; },
    (c) => { c.workers.gen[c.workers.used] = 1; c.workers.used++; },
    (c) => { c.workers.halted[i] = 1; },
    (c) => { c.workers.homeward[i] = 1; },
    (c) => { c.workers.pacing[i] = 1; },
    (c) => { c.workers.stuckTimer[i] = 3; },
    (c) => { c.workers.repeat[i * 48 + 5] = 2; },
    (c) => { c.workers.action[i] = 1; },
    (c) => { c.workers.followPath[i] = 1; },
    // Jobs and rounds.
    (c) => { c.scrolls[0].want = 3; },
    (c) => { c.workers.homeWhy[i] = 1; },
    (c) => { c.workers.homeCompass[i] = 1; },
    (c) => { c.workers.resumeList[i] = 2; },
    (c) => { c.workers.handBlows[i] = 2; },
    (c) => { trailStep(c.workers, i, 2); },
    (c) => { trailStep(c.workers, i, 3); },
    (c) => { trailStep(c.workers, i, 2); c.workers.trail[i * TRAIL_MAX] = 5; },
  ];
  const sums = new Set([base]);
  for (const change of changes) {
    const c = cloneWorld(w);
    assert.equal(stateChecksum(c), base, 'a copy has the same checksum');
    change(c);
    sums.add(stateChecksum(c));
  }
  assert.equal(sums.size, changes.length + 1, 'every change shows');
  assert.equal(stateChecksum(w), base, 'and the copies were independent');
});
