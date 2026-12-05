// tools/replay.mjs (0.1.01): a match record replays in Node to the same checksum, and the event log
// it prints says what each worker did and why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMatch } from '../src/match.js';
import { applyCommand } from '../src/sim/commands.js';
import { stepWorld } from '../src/sim/step.js';
import { workerHandle } from '../src/sim/workers.js';
import { D_MOVE, D_COLLECT, D_WAIT } from '../src/sim/directive-table.js';
import { LIMIT_TILES, LIMIT_TICKS, RES_WOOD, W_NONE } from '../src/sim/constants.js';
import { replayRecord, matchRecord, stepText, eventLine } from '../tools/replay.mjs';

test('a match record replays to the same checksum, and the log names each worker\'s steps and reasons', () => {
  const match = { seed: 3, economy: true };
  const { world } = createMatch(match);
  // The player's commands: a job of his own handed to two waiting workers.
  assert.ok(applyCommand(world, { t: 'createScroll', p: 0, scroll: { name: 'Look', colour: 2, main: [[D_MOVE, 2, 0, 0, LIMIT_TILES, 5], [D_COLLECT, RES_WOOD, 0, 0, 0, 0]] } }));
  const id = world.lastScrollId;
  const crew = [];
  for (let i = 0; i < world.workers.count && crew.length < 2; i++) if (world.workers.state[i] !== W_NONE && world.workers.owner[i] === 0 && world.workers.scroll[i] < 0) crew.push(workerHandle(world, i));
  assert.ok(applyCommand(world, { t: 'assign', p: 0, id, workers: crew }));
  for (let t = 0; t < 600; t++) {
    if (t === 300) applyCommand(world, { t: 'createScroll', p: 1, scroll: { name: 'Rest', colour: 1, main: [[D_WAIT, 0, 0, 0, LIMIT_TICKS, 100]] } });
    stepWorld(world);
  }
  const record = JSON.parse(JSON.stringify(matchRecord(world, match, '0.1.01')));
  assert.equal(record.format, 'towers-and-tunnels-match');
  assert.equal(record.ticks, 600);
  const res = replayRecord(record);
  assert.equal(res.matches, true, 'the replay reached the recorded checksum');
  assert.ok(res.lines.some((l) => l.includes('started a round')), 'rounds in the log');
  assert.ok(res.lines.some((l) => l.includes('scroll') && l.includes('Look')), 'the scrolls as text');
  // Filtered by one worker.
  const one = replayRecord(record, { worker: crew[0] & 0xffff });
  assert.ok(one.lines.filter((l) => l.startsWith('tick ')).every((l) => l.includes(`worker ${crew[0] & 0xffff} `)));
  // Words.
  assert.equal(stepText([D_MOVE, 2, 0, 0, LIMIT_TILES, 62]), 'Move, east, 62 tiles');
  assert.ok(eventLine({ tick: 20, player: 0, worker: -1, slot: -1, scroll: -1, list: 0, step: -1, kind: 1, kindText: 'started a round', why: 0, whyText: '', x: 1, y: 2, a: 0, b: 0 }).includes('started a round'));
});
