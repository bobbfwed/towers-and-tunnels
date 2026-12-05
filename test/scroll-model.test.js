// The scroll editor's model (src/ui/scroll-model.js): adding, removing and moving steps, Repeat
// keeping its step, options kept in range, the check agreeing with the rules' checkScrollDef,
// seconds and ticks, steps in words, and the compass turned with the camera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DIRECTIVES, D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_DROP, D_REPEAT, DROP_HERE, LIMIT_RANGES,
} from '../src/sim/directive-table.js';
import {
  RES_WOOD, RES_IRON_ORE, IRON_ORE, DIG_DOWN, DIG_LEVEL, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES,
  MAX_STEPS, TICKS_PER_SECOND, LIMIT_TICKS_MAX, DIR_NE, DIR_E, DIR_N, DIR_W,
} from '../src/sim/constants.js';
import { checkScrollDef } from '../src/sim/scrolls.js';
import {
  createModel, addStep, insertStep, removeStep, moveStep, setArg, setLimit, checkModel, toDef,
  defaultStep, stepWords, secondsToTicks, ticksToSeconds, secondsText, upDir, screenAngle,
  copyName, newName, EDIT_STEPS_MAX, modelFromRecord, cloneModel,
} from '../src/ui/scroll-model.js';
import { hash32 } from '../src/sim/rng.js';

/** Seeded numbers 0..1 for the random edits. */
function rng(seed) {
  let s = seed;
  return () => { s = hash32((s + 0x9e3779b9) | 0); return s / 4294967296; };
}

const steps = (m, l = 0) => m.lists[l].map((s) => s[0]);

test('model: add, remove and move steps', () => {
  const m = createModel({ name: 'Test' });
  assert.equal(addStep(m, 0, D_MOVE), 0);
  assert.equal(addStep(m, 0, D_COLLECT), 1);
  assert.equal(addStep(m, 0, D_HOME), 2);
  assert.equal(addStep(m, 0, D_DROP, 1), 1, 'put in at a place');
  assert.deepEqual(steps(m), [D_MOVE, D_DROP, D_COLLECT, D_HOME]);
  moveStep(m, 0, 1, 3);
  assert.deepEqual(steps(m), [D_MOVE, D_COLLECT, D_HOME, D_DROP]);
  moveStep(m, 0, 3, 0);
  assert.deepEqual(steps(m), [D_DROP, D_MOVE, D_COLLECT, D_HOME]);
  removeStep(m, 0, 0);
  assert.deepEqual(steps(m), [D_MOVE, D_COLLECT, D_HOME]);
  assert.equal(removeStep(m, 0, 9), false, 'no such step');
  addStep(m, 2, D_WAIT);
  assert.deepEqual(steps(m, 2), [D_WAIT], 'the other lists are lists of the same kind');
  assert.equal(checkModel(m).ok, true);
});

test('model: a new step has every option in range, and a required limit', () => {
  for (const row of DIRECTIVES) {
    for (const at of [0, 3]) {
      const s = defaultStep(row.id, at, { up: DIR_NE });
      row.args.forEach((arg, k) => {
        const max = arg.kind === 'step' ? Math.max(0, at - 1) : arg.max;
        assert.ok(s[1 + k] >= arg.min && s[1 + k] <= max, `${row.name} ${arg.name}`);
      });
      if (row.limitRequired) assert.notEqual(s[4], LIMIT_NONE, `${row.name} gets a limit`);
      // 0.1.01: a new step starts with the table's limitDefault (a new Move walks 10 tiles,
      // Guard here stands a minute); the rest none.
      else if (row.limitDefault && row.limitDefault.kind !== LIMIT_NONE) assert.deepEqual([s[4], s[5]], [row.limitDefault.kind, row.limitDefault.value], row.name);
      else if (row.id === D_MOVE) assert.equal(s[4], LIMIT_TILES, 'Move goes a number of tiles');
      else assert.equal(s[4], LIMIT_NONE, row.name);
      if (at > 0 || row.id !== D_REPEAT) assert.equal(DIRECTIVES[s[0]].id, row.id);
    }
  }
  assert.equal(defaultStep(D_MOVE, 0, { up: DIR_NE })[1], DIR_NE, 'a direction starts as "up the screen"');
  assert.equal(defaultStep(D_WAIT)[4], LIMIT_TICKS);
});

test('model: moving a step keeps every Repeat on the same step', () => {
  const m = createModel({ name: 'Loop' });
  for (const d of [D_MOVE, D_COLLECT, D_HOME, D_DROP]) addStep(m, 0, d);
  addStep(m, 0, D_REPEAT);
  setArg(m, 0, 4, 0, 1);                 // Repeat from step 2 (Collect)
  moveStep(m, 0, 0, 3);                   // Move goes after Drop: Collect is now step 1
  assert.deepEqual(steps(m), [D_COLLECT, D_HOME, D_DROP, D_MOVE, D_REPEAT]);
  assert.equal(m.lists[0][4][1], 0, 'still points at Collect');
  assert.equal(checkModel(m).ok, true);
  // Moving the Repeat itself up keeps its step too.
  moveStep(m, 0, 4, 2);
  assert.deepEqual(steps(m), [D_COLLECT, D_HOME, D_REPEAT, D_DROP, D_MOVE]);
  assert.equal(m.lists[0][2][1], 0);
  assert.equal(checkModel(m).ok, true);
  // Moving the step it points at below it: the Repeat is marked.
  moveStep(m, 0, 0, 4);
  assert.deepEqual(steps(m), [D_HOME, D_REPEAT, D_DROP, D_MOVE, D_COLLECT]);
  assert.equal(m.lists[0][1][1], 4, 'still points at Collect, which is now after it');
  const c = checkModel(m);
  assert.equal(c.ok, false);
  assert.match(c.steps[0][1], /earlier step/);
  // Putting a step in before the loop shifts the Repeat's step with it.
  const m2 = createModel({ name: 'Loop' });
  for (const d of [D_MOVE, D_COLLECT, D_REPEAT]) addStep(m2, 0, d);
  setArg(m2, 0, 2, 0, 1);
  insertStep(m2, 0, defaultStep(D_WAIT), 0);
  assert.equal(m2.lists[0][3][1], 2, 'Repeat now names Collect at its new place');
  // Taking out the step a Repeat names: it names the one that took its place.
  removeStep(m2, 0, 2);
  assert.deepEqual(steps(m2), [D_WAIT, D_MOVE, D_REPEAT]);
  assert.equal(m2.lists[0][2][1], 2);
  assert.equal(checkModel(m2).ok, false, 'that is the Repeat itself: marked');
});

test('model: options and limits stay in range', () => {
  const m = createModel({ name: 'Range' });
  addStep(m, 0, D_MOVE); addStep(m, 0, D_DIG); addStep(m, 0, D_REPEAT);
  assert.equal(setArg(m, 0, 0, 0, 12), 8, "Move's direction at most 8, keep going");
  assert.equal(setArg(m, 0, 1, 0, 12), 7, "Dig's direction at most 7");
  setArg(m, 0, 0, 0, 3);
  assert.equal(setArg(m, 0, 0, 1, 5), 1, 'flag at most 1');
  assert.equal(setArg(m, 0, 1, 1, 0), DIG_DOWN, 'slope at least down');
  assert.equal(setArg(m, 0, 1, 2, IRON_ORE), IRON_ORE);
  assert.equal(setArg(m, 0, 2, 0, 9), 1, 'Repeat goes back at most to the step before it');
  assert.equal(setArg(m, 0, 2, 1, 5000), 999);
  assert.equal(setLimit(m, 0, 0, LIMIT_TICKS, 999999), true);
  assert.equal(m.lists[0][0][5], LIMIT_TICKS_MAX);
  assert.equal(setLimit(m, 0, 0, LIMIT_TILES, 0), true);
  assert.equal(m.lists[0][0][5], LIMIT_RANGES[LIMIT_TILES].min);
  assert.equal(setLimit(m, 0, 2, LIMIT_TICKS, 100), false, 'Repeat takes no limit');
  assert.equal(m.lists[0][2][4], LIMIT_NONE);
  addStep(m, 0, D_WAIT);
  assert.equal(setLimit(m, 0, 3, LIMIT_NONE, 0), false, 'Wait must keep its time');
  assert.equal(checkModel(m).ok, true);
});

test('model: the check says what is wrong, in plain words', () => {
  const m = createModel({ name: '' });
  addStep(m, 0, D_REPEAT);
  const c = checkModel(m);
  assert.equal(c.ok, false);
  assert.match(c.name, /name/);
  assert.match(c.steps[0][0], /steps before it/);
  m.name = 'x'.repeat(25);
  assert.match(checkModel(m).name, /too long/);
  m.name = '  Fine  ';
  m.lists[0] = [[D_WAIT, 0, 0, 0, LIMIT_NONE, 0]];
  assert.match(checkModel(m).steps[0][0], /needs a time/);
  m.lists[0] = [];
  for (let k = 0; k < MAX_STEPS + 2; k++) addStep(m, 0, D_HOME);
  const c2 = checkModel(m);
  assert.equal(c2.ok, false);
  assert.match(c2.lists[0], /At most 16/);
  assert.match(c2.steps[0][MAX_STEPS], /too many/);
  assert.equal(c2.steps[0][0], null);
  while (m.lists[0].length < EDIT_STEPS_MAX) addStep(m, 0, D_HOME);
  assert.equal(addStep(m, 0, D_HOME), -1, 'the editor stops a little past the limit');
  const custom = createModel({ name: '', custom: true });
  assert.equal(checkModel(custom).ok, true, 'a custom list needs no name');
});

test('model: the check passes or fails exactly as checkScrollDef does (random edits)', () => {
  const r = rng(12345);
  const pick = (n) => Math.floor(r() * n);
  for (let round = 0; round < 400; round++) {
    const m = createModel({ name: pick(6) === 0 ? '' : 'Scroll', custom: pick(5) === 0 });
    for (let e = 0; e < 25; e++) {
      const l = pick(3), list = m.lists[l];
      const op = pick(7);
      if (op <= 1) addStep(m, l, pick(DIRECTIVES.length), pick(list.length + 1));
      else if (op === 2 && list.length) removeStep(m, l, pick(list.length));
      else if (op === 3 && list.length) moveStep(m, l, pick(list.length), pick(list.length));
      else if (op === 4 && list.length) setArg(m, l, pick(list.length), pick(3), pick(1200) - 100);
      else if (op === 5 && list.length) setLimit(m, l, pick(list.length), pick(3), pick(40000) - 10);
      else if (op === 6 && list.length) list[pick(list.length)][pick(6)] = pick(20) - 2; // a broken step
      const c = checkModel(m);
      assert.equal(c.ok, checkScrollDef(toDef(m)) !== null, `round ${round}, edit ${e}`);
      if (!c.ok) assert.ok(c.count > 0, 'a scroll that cannot be saved says why');
      else assert.equal(c.count, 0);
    }
  }
});

test('model: copies from a record, and names for copies', () => {
  const rec = {
    name: 'Woodcutter', colour: 2, custom: false, len: Uint8Array.from([2, 0, 1]),
    steps: new Int32Array(3 * 16 * 6),
  };
  rec.steps.set([D_MOVE, DIR_E, 1, 0, 0, 0], 0);
  rec.steps.set([D_COLLECT, RES_WOOD, 0, 0, 0, 0], 6);
  rec.steps.set([D_HOME, 0, 0, 0, 0, 0], 2 * 16 * 6);
  const m = modelFromRecord(rec);
  assert.deepEqual(m.lists, [[[D_MOVE, DIR_E, 1, 0, 0, 0], [D_COLLECT, RES_WOOD, 0, 0, 0, 0]], [], [[D_HOME, 0, 0, 0, 0, 0]]]);
  const c = cloneModel(m);
  c.lists[0][0][1] = 0;
  assert.equal(m.lists[0][0][1], DIR_E, 'a clone is a copy');
  assert.equal(copyName('Woodcutter', ['Woodcutter']), 'Woodcutter 2');
  assert.equal(copyName('Woodcutter', ['Woodcutter', 'Woodcutter 2']), 'Woodcutter 3');
  assert.equal(copyName('Iron run 2', ['Iron run', 'Iron run 2']), 'Iron run 3');
  assert.equal(copyName('A very long scroll name x', []).length <= 24, true);
  assert.equal(newName([]), 'New scroll');
  assert.equal(newName(['New scroll']), 'New scroll 2');
});

test('seconds and ticks', () => {
  assert.equal(secondsToTicks(10), 10 * TICKS_PER_SECOND);
  assert.equal(secondsToTicks(1.5), 30);
  assert.equal(secondsToTicks(0), 1, 'at least one tick');
  assert.equal(secondsToTicks(99999), LIMIT_TICKS_MAX);
  assert.equal(secondsToTicks('abc'), 1);
  assert.equal(ticksToSeconds(30), 1.5);
  assert.equal(secondsText(200), '10');
  assert.equal(secondsText(30), '1.5');
  assert.equal(secondsText(1), '0.05');
  assert.equal(secondsText(3000), '2 min 30');
  for (const s of [0.05, 0.5, 1, 7.25, 60, 1800]) assert.equal(ticksToSeconds(secondsToTicks(s)), s, `${s} s round trip`);
});

test('a step in short words', () => {
  assert.equal(stepWords([D_MOVE, DIR_NE, 1, 0, 0, 0]), 'Move NE, follow path');
  assert.equal(stepWords([D_MOVE, DIR_W, 0, 0, LIMIT_TILES, 12]), 'Move W, 12 tiles');
  assert.equal(stepWords([D_MOVE, 8, 1, 0, LIMIT_TICKS, 160]), 'Move, keep going, follow path, 8 s', 'keep going (jobs and rounds)');
  assert.equal(stepWords([D_MOVE, DIR_NE, 0, 0, LIMIT_TICKS, 80]), 'Move NE, 4 s');
  assert.equal(stepWords([D_COLLECT, RES_WOOD, 0, 0, 0, 0]), 'Collect wood');
  assert.equal(stepWords([D_DIG, DIR_E, DIG_DOWN, IRON_ORE, LIMIT_TILES, 12]), 'Dig E down, until iron ore, 12 tiles');
  assert.equal(stepWords([D_DIG, DIR_N, DIG_LEVEL, 0, 0, 0]), 'Dig N level');
  assert.equal(stepWords([D_WAIT, 0, 0, 0, LIMIT_TICKS, 100]), 'Wait, 5 s');
  assert.equal(stepWords([D_WAIT, 0, 0, 0, LIMIT_TICKS, 7200]), 'Wait, 6 min', 'minutes take no "s"');
  assert.equal(stepWords([D_WAIT, 0, 0, 0, LIMIT_TICKS, 3000]), 'Wait, 2 min 30');
  assert.equal(stepWords([D_HOME, 0, 0, 0, 0, 0]), 'Go home');
  assert.equal(stepWords([D_TAKE, RES_IRON_ORE, 0, 0, 0, 0]), 'Take iron ore');
  assert.equal(stepWords([D_DROP, DROP_HERE, 0, 0, 0, 0]), 'Drop here');
  assert.equal(stepWords([D_DROP, 0, 0, 0, 0, 0]), 'Drop at store');
  assert.equal(stepWords([D_REPEAT, 0, 0, 0, 0, 0]), 'Repeat from step 1, for ever');
  assert.equal(stepWords([D_REPEAT, 2, 8, 0, 0, 0]), 'Repeat from step 3, 8 times');
});

test('the compass turned with the camera: which arrow is up', () => {
  const deg = Math.PI / 180;
  const cases = [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW'],
    [360, 'N'], [-90, 'W'], [-45, 'NW'], [120, 'SE'], [100, 'E'], [720 + 90, 'E']];
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  for (const [t, want] of cases) assert.equal(names[upDir(t * deg)], want, `${t} degrees`);
  // The arrow of the direction that is up is drawn (nearly) straight up.
  for (let t = 0; t < 360; t += 45) {
    const d = upDir(t * deg);
    assert.ok(Math.abs(screenAngle(d, t * deg)) < 1e-9, `${t}: up is drawn up`);
    // East is a quarter turn clockwise from it.
    assert.ok(Math.abs(screenAngle((d + 2) & 7, t * deg) - Math.PI / 2) < 1e-9);
  }
});

test('the new option kinds (building, tool): defaults, limits, words', async () => {
  const { D_BUILD, D_SMELT, D_MAKE_TOOL } = await import('../src/sim/directive-table.js');
  const { BUILDINGS, TOOLS, BUILD_SMELTER, TOOL_SHOVEL } = await import('../src/sim/constants.js');
  const { stepLooks, CATEGORIES } = await import('../src/ui/scroll-model.js');
  const m = createModel({ name: 'Craft' });
  addStep(m, 0, D_BUILD); addStep(m, 0, D_SMELT); addStep(m, 0, D_MAKE_TOOL);
  assert.deepEqual(m.lists[0].map((s) => s[1]), [0, 0, 0], 'first building, no option, first tool');
  assert.equal(setArg(m, 0, 0, 0, 9), BUILDINGS.length - 1, 'a building kind is kept in range');
  assert.equal(setArg(m, 0, 2, 0, -3), 0, 'a tool kind too');
  assert.equal(setArg(m, 0, 2, 0, TOOL_SHOVEL), TOOL_SHOVEL);
  assert.equal(checkModel(m).ok, true);
  assert.equal(stepWords([D_BUILD, 0, 0, 0, 0, 0]), 'Build storage hut');
  assert.equal(stepWords([D_BUILD, BUILD_SMELTER, 0, 0, 0, 0]), 'Build smelter');
  assert.equal(stepWords([D_SMELT, 0, 0, 0, 0, 0]), 'Smelt iron');
  assert.equal(stepWords([D_MAKE_TOOL, 0, 0, 0, 0, 0]), 'Make axe');
  assert.equal(stepWords([D_MAKE_TOOL, TOOL_SHOVEL, 0, 0, LIMIT_TICKS, 40]), 'Make shovel, 2 s');
  assert.equal(TOOLS.length, 2);
  // Every category of the table has a place in the palette.
  for (const row of DIRECTIVES) assert.ok(CATEGORIES.includes(row.category), row.category);
  // The steps that look over the area around the worker.
  assert.equal(stepLooks([D_BUILD, 0, 0, 0, 0, 0]), true);
  assert.equal(stepLooks([D_COLLECT, 0, 0, 0, 0, 0]), true);
  assert.equal(stepLooks([D_DROP, 0, 0, 0, 0, 0]), true, 'Drop at a store');
  assert.equal(stepLooks([D_DROP, DROP_HERE, 0, 0, 0, 0]), false, 'Drop here does not look');
  assert.equal(stepLooks([D_HOME, 0, 0, 0, 0, 0]), false, 'Go home does not look');
});

test('the castle option kinds (defence, repair): defaults, limits, words, the area', async () => {
  const { D_DEFEND, D_REINFORCE, D_REBUILD, D_MOAT } = await import('../src/sim/directive-table.js');
  const { DEFENCES, REPAIR_GROUPS, REPAIR_DOOR, REPAIR_KEEP, DEFENCE_STONE_WALL } = await import('../src/sim/constants.js');
  const { stepLooks, defenceName, defenceCost, repairName } = await import('../src/ui/scroll-model.js');
  const m = createModel({ name: 'Castle' });
  addStep(m, 0, D_DEFEND); addStep(m, 0, D_REINFORCE); addStep(m, 0, D_REBUILD); addStep(m, 0, D_MOAT);
  assert.deepEqual(m.lists[0].map((s) => s[1]), [0, 0, REPAIR_DOOR, 0], 'a palisade, no option, the door first, no option');
  assert.equal(setArg(m, 0, 0, 0, 7), DEFENCES.length - 1, 'a defence is kept in range');
  assert.equal(setArg(m, 0, 0, 0, -1), 0);
  assert.equal(setArg(m, 0, 2, 0, 99), REPAIR_GROUPS.length - 1, 'what to mend first is kept in range');
  assert.equal(setArg(m, 0, 2, 0, -5), 0);
  assert.equal(setArg(m, 0, 2, 0, REPAIR_KEEP), REPAIR_KEEP);
  assert.equal(setArg(m, 0, 1, 0, 3), 1, 'Reinforce castle: what (milestone 5b), kept in range');
  assert.equal(checkModel(m).ok, true);
  setLimit(m, 0, 3, LIMIT_TICKS, 200);
  assert.equal(checkModel(m).ok, true);
  assert.equal(setLimit(m, 0, 3, LIMIT_TILES, 5), false, 'Dig moat takes no distance');
  assert.equal(stepWords([D_DEFEND, 0, 0, 0, 0, 0]), 'Build palisade segment');
  assert.equal(stepWords([D_DEFEND, DEFENCE_STONE_WALL, 0, 0, LIMIT_TICKS, 600]), 'Build stone wall segment, 30 s');
  assert.equal(stepWords([D_REINFORCE, 0, 0, 0, 0, 0]), 'Reinforce castle');
  assert.equal(stepWords([D_REINFORCE, 1, 0, 0, LIMIT_TICKS, 200]), 'Reinforce ground, 10 s');
  assert.equal(stepWords([D_REBUILD, REPAIR_DOOR, 0, 0, 0, 0]), 'Rebuild damage, door first');
  assert.equal(stepWords([D_REBUILD, REPAIR_KEEP, 0, 0, 0, 0]), 'Rebuild damage, keep first');
  assert.equal(stepWords([D_MOAT, 0, 0, 0, 0, 0]), 'Dig moat');
  assert.equal(defenceName(0), 'palisade segment');
  assert.equal(defenceCost(0), '5 wood');
  assert.equal(defenceCost(DEFENCE_STONE_WALL), '5 stone');
  assert.equal(repairName(REPAIR_DOOR), 'Door');
  // Reinforce and Rebuild look over the area for a piece; Build defence and Dig moat work where the worker is.
  assert.equal(stepLooks([D_REINFORCE, 0, 0, 0, 0, 0]), true);
  assert.equal(stepLooks([D_REBUILD, 0, 0, 0, 0, 0]), true);
  assert.equal(stepLooks([D_DEFEND, 0, 0, 0, 0, 0]), false);
  assert.equal(stepLooks([D_MOAT, 0, 0, 0, 0, 0]), false);
});

test('jobs and rounds: keep going, the note on an unneeded last step, a round that never ends, short texts', async () => {
  const { roundNotes, NOT_NEEDED, NEVER_HOME, ROUND_WORDS, LIST_NAMES, KEEP_GOING, GO_HOME_HINT } = await import('../src/ui/scroll-model.js');
  const { DIR_KEEP } = await import('../src/sim/constants.js');
  const m = createModel({ name: 'Woodchopper' });
  // The owner's example: four timed Moves, one of them "keep going, follow path", then Collect.
  addStep(m, 0, D_MOVE, 0, { up: DIR_NE });
  addStep(m, 0, D_MOVE, 1, { up: DIR_N });
  addStep(m, 0, D_MOVE, 2, { up: DIR_N });
  setArg(m, 0, 2, 0, DIR_KEEP); setArg(m, 0, 2, 1, 1);
  addStep(m, 0, D_MOVE, 3, { up: DIR_E });
  addStep(m, 0, D_COLLECT);
  assert.equal(checkModel(m).ok, true);
  assert.equal(stepWords(m.lists[0][2]), `Move, ${KEEP_GOING}, follow path, 10 tiles`);
  assert.deepEqual(roundNotes(m), [null, null, null, null, null], 'the way out and the work: nothing to say');
  // A last Go home, or a Repeat back to the first step, is not needed.
  addStep(m, 0, D_HOME);
  assert.equal(roundNotes(m)[5], NOT_NEEDED);
  removeStep(m, 0, 5);
  addStep(m, 0, D_REPEAT); setArg(m, 0, 5, 0, 0); setArg(m, 0, 5, 1, 3);
  assert.equal(roundNotes(m)[5], NOT_NEEDED);
  setArg(m, 0, 5, 1, 0);
  assert.ok(roundNotes(m)[5].startsWith(NOT_NEEDED) && roundNotes(m)[5].includes('never'), 'for ever: it never comes home');
  // A last Move with no limit walks for ever: the round never ends.
  const w = createModel({ name: 'Away' });
  addStep(w, 0, D_MOVE); setLimit(w, 0, 0, LIMIT_NONE);
  assert.equal(roundNotes(w)[0], NEVER_HOME);
  addStep(w, 2, D_WAIT);
  assert.equal(roundNotes(w)[0], null, 'with a "when complete" list it ends at once');
  // Short, plain texts.
  for (const t of [NOT_NEEDED, NEVER_HOME, ROUND_WORDS, GO_HOME_HINT, LIST_NAMES[0]]) assert.ok(t.length < 80, t);
  assert.equal(ROUND_WORDS, 'then walks home the way it came, unloads, and starts again');
});
