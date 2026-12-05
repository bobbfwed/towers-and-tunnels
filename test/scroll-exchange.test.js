// A whole exchange through commands, exactly as the shelf and the editor issue them
// (src/ui/orders.js): make a scroll, hand it out, edit it for all, edit it for the selected only
// (a copy is made and handed to them; the others keep the old one), put it on the gate, copy
// it, delete it. Also custom orders, and that the recorded log replays to the same state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, DIRT, DIR_E, DIR_W, RES_WOOD, RES_SULFUR, LIMIT_TILES } from '../src/sim/constants.js';
import { D_MOVE, D_COLLECT, D_HOME, D_DROP, D_REPEAT } from '../src/sim/directive-table.js';
import { createWorld, finishBulk, addStore, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, workerHandle, SCROLL_NONE } from '../src/sim/workers.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { findScroll } from '../src/sim/scrolls.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { createRoster, fillRoster } from '../src/sim/roster.js';
import { createModel, addStep, setArg, modelFromRecord, setLimit } from '../src/ui/scroll-model.js';
import {
  saveScroll, handOut, setGate, deleteScroll, copyScroll, shelfSlots, shelfNames, workersWhere, handlesOf,
} from '../src/ui/orders.js';

function world() {
  const w = createWorld(64, 32);
  for (let t = 0; t < 64 * 32; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + 11);
  finishBulk(w);
  w.castles.push({ x: 3, y: 16, gateX: 6, gateY: 16, owner: 0 });
  addStore(w, 0, 6, 16);
  for (let k = 0; k < 10; k++) spawnWorker(w, 0, 10 + k, 16, DIR_E);
  w.recording = true;
  return w;
}

test('exchange: make, hand out, edit for all, edit for the selected only, gate, copy, delete', () => {
  const w = world();
  const base = cloneWorld(w);
  const issued = [];
  const ctx = { world: w, player: 0, issue: (c) => { issued.push(c.t); return applyCommand(w, c); } };
  const all = handlesOf(w, workersWhere(w, 0, () => true));
  assert.equal(all.length, 10);

  // Make "Sulfur run".
  const m = createModel({ name: 'Sulfur run', colour: 4 });
  addStep(m, 0, D_MOVE, 0, { up: DIR_E });
  addStep(m, 0, D_COLLECT); setArg(m, 0, 1, 0, RES_SULFUR);
  addStep(m, 0, D_HOME); addStep(m, 0, D_DROP); addStep(m, 0, D_REPEAT);
  const made = saveScroll(ctx, m, { how: 'new' });
  assert.ok(made.ok);
  const id = made.id;
  assert.deepEqual(shelfNames(w, 0), ['Sulfur run']);

  // Hand it to six workers.
  const six = all.slice(0, 6);
  assert.ok(handOut(ctx, id, six));
  const slot = findScroll(w, 0, id);
  assert.equal(w.scrolls[slot].followers, 6);

  // Change one step for all followers.
  const edit = modelFromRecord(w.scrolls[slot]);
  setLimit(edit, 0, 0, LIMIT_TILES, 8);
  assert.ok(saveScroll(ctx, edit, { how: 'all', id }).ok);
  assert.equal(w.scrolls[slot].steps[4], LIMIT_TILES, 'the step changed in the scroll itself');
  assert.equal(w.scrolls[slot].followers, 6, 'every follower still on it');

  // Change it for two selected workers only: a copy, handed to them.
  const two = six.slice(0, 2);
  const only = modelFromRecord(w.scrolls[slot]);
  setArg(only, 0, 0, 0, DIR_W);
  const copy = saveScroll(ctx, only, { how: 'selected', id, handles: two });
  assert.ok(copy.ok);
  assert.notEqual(copy.id, id);
  const cslot = findScroll(w, 0, copy.id);
  assert.equal(w.scrolls[cslot].name, 'Sulfur run 2');
  assert.equal(w.scrolls[cslot].followers, 2);
  assert.equal(w.scrolls[slot].followers, 4, 'the others keep the old one');
  assert.equal(w.scrolls[slot].steps[1], DIR_E, 'and the old one is unchanged');
  for (const h of two) assert.equal(w.workers.scroll[h & 0xffff], cslot);

  // New workers get it.
  assert.ok(setGate(ctx, id));
  assert.equal(w.gateScroll[0], id);

  // A copy from the card menu.
  const c3 = copyScroll(ctx, id);
  assert.equal(w.scrolls[findScroll(w, 0, c3)].name, 'Sulfur run 3');
  assert.deepEqual(shelfSlots(w, 0).map((s) => w.scrolls[s].name), ['Sulfur run', 'Sulfur run 2', 'Sulfur run 3'], 'in the order they were made');

  // Counts as the shelf shows them.
  const roster = fillRoster(w, 0, createRoster());
  assert.equal(roster.followers[slot], 4);
  assert.equal(roster.followers[cslot], 2);

  // Delete it: its followers go home, the gate is cleared.
  assert.ok(deleteScroll(ctx, id));
  assert.equal(findScroll(w, 0, id), -1);
  assert.equal(w.gateScroll[0], -1);
  for (const h of six.slice(2)) assert.equal(w.workers.scroll[h & 0xffff], SCROLL_NONE);
  assert.deepEqual(issued, ['createScroll', 'assign', 'editScroll', 'createScroll', 'assign', 'gate', 'createScroll', 'deleteScroll']);

  // The match is the commands: a replay reaches the same state.
  for (let k = 0; k < 40; k++) stepWorld(w);
  const again = replayCommands(base, w.commandLog, w.tick);
  assert.equal(stateChecksum(again), stateChecksum(w));
});

test('exchange: custom orders make a one-off list handed out at once, not on the shelf', () => {
  const w = world();
  const ctx = { world: w, player: 0, issue: (c) => applyCommand(w, c) };
  const sel = handlesOf(w, [0, 1, 2]);
  const m = createModel({ name: 'ignored', custom: true });
  addStep(m, 0, D_MOVE); addStep(m, 0, D_COLLECT); setArg(m, 0, 1, 0, RES_WOOD);
  const r = saveScroll(ctx, m, { how: 'custom', handles: sel });
  assert.ok(r.ok);
  const s = findScroll(w, 0, r.id);
  assert.equal(w.scrolls[s].custom, true);
  assert.equal(w.scrolls[s].followers, 3);
  assert.deepEqual(shelfNames(w, 0), [], 'not on the shelf');
  // Handing the three something else removes the one-off list.
  const named = saveScroll(ctx, createModel({ name: 'Idle' }), { how: 'new' });
  handOut(ctx, named.id, sel);
  assert.equal(findScroll(w, 0, r.id), -1);
  assert.equal(saveScroll(ctx, m, { how: 'custom', handles: [] }).ok, false, 'custom orders need workers');
});

test('naming one-off orders puts them on the shelf: in place with their workers, or new for the selection', () => {
  const w = world();
  const ctx = { world: w, player: 0, issue: (c) => applyCommand(w, c) };
  const all = handlesOf(w, workersWhere(w, 0, () => true));
  // Custom orders for three workers (no card).
  const m = createModel({ custom: true });
  addStep(m, 0, D_MOVE, 0, { up: DIR_W });
  addStep(m, 0, D_COLLECT); setArg(m, 0, 1, 0, RES_WOOD);
  const c = saveScroll(ctx, m, { how: 'custom', handles: all.slice(0, 3) });
  assert.ok(c.ok);
  assert.equal(shelfSlots(w, 0).length, 0, 'one-off orders have no card');
  // "Add to my scrolls" with a name, from the editor of those orders: the same scroll, now named.
  const slot = findScroll(w, 0, c.id);
  const named = modelFromRecord(w.scrolls[slot]);
  named.custom = false; named.name = 'West wood';
  assert.ok(saveScroll(ctx, named, { how: 'all', id: c.id }).ok);
  assert.deepEqual(shelfNames(w, 0), ['West wood']);
  assert.equal(w.scrolls[slot].id, c.id, 'the same scroll');
  assert.equal(w.scrolls[slot].followers, 3, 'its workers kept');
  // New one-off orders named before they are handed out: a new card under exactly that name.
  const m2 = createModel({ custom: true });
  addStep(m2, 0, D_MOVE, 0, { up: DIR_E });
  m2.custom = false; m2.name = 'West wood';
  const n = saveScroll(ctx, m2, { how: 'named', handles: all.slice(3, 5) });
  assert.ok(n.ok);
  assert.deepEqual(shelfNames(w, 0), ['West wood', 'West wood'], 'the name as typed');
  assert.equal(w.scrolls[findScroll(w, 0, n.id)].followers, 2);
});
