// Distances in tiles in the editor (0.1.01, src/ui/scroll-model.js): which limits the editor
// offers per directive, what a new step starts with, and that an old time limit on a Move is
// still a valid step that can be changed to tiles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, TICKS_PER_SECOND } from '../src/sim/constants.js';
import { DIRECTIVES, D_MOVE, D_DIG, D_COLLECT, D_WAIT } from '../src/sim/directive-table.js';
import { offeredLimits, newStepLimit, defaultStep, createModel, addStep, setLimit, stepProblem, stepWords } from '../src/ui/scroll-model.js';

test('Move and Dig offer no limit or tiles, never time; Collect offers no limit only', () => {
  assert.deepEqual(offeredLimits(DIRECTIVES[D_MOVE]).filter((k) => k === LIMIT_TICKS), []);
  assert.ok(offeredLimits(DIRECTIVES[D_MOVE]).includes(LIMIT_TILES));
  assert.ok(offeredLimits(DIRECTIVES[D_DIG]).includes(LIMIT_TILES));
  assert.ok(!offeredLimits(DIRECTIVES[D_DIG]).includes(LIMIT_TICKS));
  assert.ok(offeredLimits(DIRECTIVES[D_WAIT]).includes(LIMIT_TICKS), 'other steps keep their time');
  // Collect: the rules' table offers no limit only (when it says so).
  if (DIRECTIVES[D_COLLECT].limitsOffered) assert.deepEqual(offeredLimits(DIRECTIVES[D_COLLECT]), [LIMIT_NONE]);
});

test('the page-side stand-in, for a table without limitsOffered or limitDefault', () => {
  const move = { ...DIRECTIVES[D_MOVE], limitsOffered: undefined, limitDefault: undefined };
  assert.deepEqual(offeredLimits(move), [LIMIT_NONE, LIMIT_TILES]);
  assert.deepEqual(newStepLimit(move), [LIMIT_TILES, 10], 'a new Move walks tiles');
  const wait = { ...DIRECTIVES[D_WAIT], limitsOffered: undefined, limitDefault: undefined };
  assert.deepEqual(newStepLimit(wait), [LIMIT_TICKS, 10 * TICKS_PER_SECOND], 'a required time, as before');
  assert.equal(offeredLimits(undefined)[0], LIMIT_NONE, 'an unknown directive: no limit, no throw');
});

test('a new Move goes a number of tiles: "north-east for N tiles"', () => {
  const st = defaultStep(D_MOVE, 0, { up: 1 });
  assert.equal(st[4], LIMIT_TILES);
  assert.ok(st[5] > 0);
  assert.match(stepWords(st), /NE.*tiles/);
});

test('an old Move with a time limit stays valid and can be changed to tiles', () => {
  const m = createModel({ name: 'Old' });
  addStep(m, 0, D_MOVE);
  m.lists[0][0][4] = LIMIT_TICKS; m.lists[0][0][5] = 4 * TICKS_PER_SECOND;
  assert.equal(stepProblem(m.lists[0][0], 0), null, 'the rules still accept it');
  assert.ok(setLimit(m, 0, 0, LIMIT_TILES));
  assert.equal(m.lists[0][0][4], LIMIT_TILES);
  assert.equal(m.lists[0][0][5], 10);
});
