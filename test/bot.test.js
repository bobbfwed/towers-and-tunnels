// The computer opponent (src/bots/bot.js), played through whole matches with tools/botmatch.mjs.
//
// 0.1.01, first stage of the rework for the new game: the bot runs its economy on the ready-made
// jobs and defends with keep archers, gate guards and menders; it does not attack yet (scouting
// and the siege are the next stage). What is checked here is what must hold already: no command of
// the bot refused (a refused command is a fault), every think quick, deterministic, plain-data
// memory, never a look at a siege weapon's secret numbers, a growing castle with archers and
// guards, and that neither an idle player nor the hand-weapon rush beats it.
//
// Seeds: the economy on 1 to 3, the idle player on 1 to 5 (both sides), the rush on 1 to 3; all
// five are played with tools/botmatch.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playMatch, replayChecksum } from '../tools/botmatch.mjs';
import { createBot, BOT_THINK_TICKS, BOT_PLAN } from '../src/bots/bot.js';
import { createMatch } from '../src/match.js';
import { TICKS_PER_SECOND, MAX_STEPS, ARCHERS_MAX } from '../src/sim/constants.js';

const MIN = 60 * TICKS_PER_SECOND;
const THINK_MS = 2;

/**
 * The secret numbers of a siege weapon (world.engines.factor and .error) made to throw when read
 * while a bot thinks: accessor properties replace the two arrays on the store (the rules read and
 * write them through the accessors as before); a flag set around every think makes reading throw.
 */
function guardSecrets() {
  const flag = { on: false, installed: null };
  const install = (world) => {
    if (flag.installed === world) return;
    flag.installed = world;
    const en = world.engines;
    for (const key of ['factor', 'error']) {
      let real = en[key];
      Object.defineProperty(en, key, {
        configurable: true, enumerable: true,
        get() { if (flag.on) throw new Error(`a bot read the siege weapons' secret "${key}"`); return real; },
        set(v) { real = v; },
      });
    }
  };
  return {
    beforeThink: (world) => { install(world); flag.on = true; },
    afterThink: () => { flag.on = false; },
  };
}

/** One match with the bot's rules checked: no command refused, no think over THINK_MS, no secret read. */
function play(options) {
  const r = playMatch({ ...guardSecrets(), retimeOver: THINK_MS, ...options });
  assert.equal(r.refused, 0, `${r.endText}: the rules refused ${r.refused} of the bot's commands, first ${JSON.stringify(r.refusedList[0])}`);
  assert.ok(r.maxThinkMs < THINK_MS, `${r.endText}: a think took ${r.maxThinkMs.toFixed(2)} ms`);
  return r;
}

test('the bot\'s memory is plain data, the same from the same start, and its jobs fit in scrolls', () => {
  const { world } = createMatch({ seed: 1, economy: true });
  const a = createBot(1, { world }), b = createBot(1, { world });
  assert.deepEqual(a, b, 'deterministic');
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a, 'plain data');
  assert.ok(BOT_PLAN.normal, 'its numbers live in BOT_PLAN');
  // Its first commands: its own jobs, each within MAX_STEPS, written once only.
  const r = play({ seed: 1, minutes: 2, a: 'bot', b: 'idle' });
  // (The match's own ready-made jobs are in the log at tick 0 too: left out.)
  const ready = new Set(r.world.readyJobs[0].map((s) => s.name));
  const creates = r.world.commandLog.filter((e) => e.command.p === 0 && e.command.t === 'createScroll' && !ready.has(e.command.scroll.name));
  assert.ok(creates.length >= 1 && creates.length <= 4, `${creates.length} scrolls written`);
  for (const e of creates) assert.ok(e.command.scroll.main.length <= MAX_STEPS);
  assert.equal(new Set(creates.map((e) => e.command.scroll.name)).size, creates.length, 'no scroll written twice');
});

test('economy and defence, seeds 1 to 3, fifteen minutes: the castle grows, the keep is manned, guards stand', () => {
  for (const seed of [1, 2, 3]) {
    const r = play({ seed, minutes: 15, a: 'calm', b: 'idle' });
    assert.equal(r.winner, -1);
    const ws = r.world.workers;
    let workers = 0, archers = 0, armed = 0;
    for (let i = 0; i < ws.count; i++) {
      if (!ws.state[i] || ws.owner[i] !== 0) continue;
      workers++;
      if (ws.inKeep[i]) archers++;
      if (ws.weapon[i]) armed++;
    }
    assert.ok(workers >= 18, `seed ${seed}: ${workers} workers after fifteen minutes`);
    assert.equal(archers, ARCHERS_MAX, `seed ${seed}: ${archers} archers in the keep`);
    assert.ok(armed >= 2, `seed ${seed}: ${armed} armed gate guards`);
  }
});

test('an idle player, seeds 1 to 5, on either side, twenty minutes: the bot is never beaten and never refused', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    for (const [a, b, p] of [['bot', 'idle', 0], ['idle', 'bot', 1]]) {
      const r = play({ seed, minutes: 20, a, b });
      assert.notEqual(r.winner, 1 - p, r.endText);
    }
  }
});

test('the hand-weapon rush, seeds 1 to 3, twenty-five minutes: it does not beat the bot', () => {
  for (const seed of [1, 2, 3]) {
    const r = play({ seed, minutes: 25, a: 'rush', b: 'bot' });
    assert.notEqual(r.winner, 0, r.endText);
  }
});

test('determinism: the same seed gives the same match, and its recorded commands replay to it', () => {
  const a = play({ seed: 2, minutes: 10, a: 'bot', b: 'bot' });
  const b = play({ seed: 2, minutes: 10, a: 'bot', b: 'bot' });
  assert.deepEqual(a.lines, b.lines);
  assert.equal(a.checksum, b.checksum);
  assert.equal(replayChecksum(a), a.checksum, 'replaying the command log on a fresh world');
});

test('the memory survives JSON in the middle of a match with no change in what follows', () => {
  const plain = play({ seed: 3, minutes: 10, a: 'bot', b: 'bot' });
  const roundTrip = play({ seed: 3, minutes: 10, a: 'bot', b: 'bot', roundTripAt: 5 * MIN + 3 * BOT_THINK_TICKS });
  assert.deepEqual(roundTrip.lines, plain.lines);
  assert.equal(roundTrip.checksum, plain.checksum);
});
