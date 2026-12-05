// The match as the page plays it (src/game.js): the bot plays the red castle through the same
// door as the player (recorded commands), a think in a task after the frame gives the same match
// as a think at once, and the whole match replays from the log; the page's options and the start
// screen's hold on the clock (src/options.js, src/ticker.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, BOT_PLAYER, BOT_THINK_TICKS } from '../src/game.js';
import { buildMatchWorld } from '../src/match.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { createTicker } from '../src/ticker.js';
import { readPageOptions, newMatchUrl } from '../src/options.js';
import { W_NONE } from '../src/sim/constants.js';

const TICKS = 3000;

/** Player 0 plays a little, as a person would: shares on its ready-made jobs. */
function playerZero(game, t) {
  const [farmer, wood, stone] = game.scrollIds[0];
  const want = (id, n) => applyCommand(game.world, { t: 'want', p: 0, id, n });
  if (t === 0) { want(farmer, 3); want(wood, 1); want(stone, 1); }
  if (t === 1200) want(wood, 2);
}

for (const seed of [1, 2, 3]) {
  test(`seed ${seed}: ${TICKS} ticks against the bot; every bot command accepted; the log of both players replays to the same state`, () => {
    const game = createGame({ seed });
    const { world } = game;
    assert.ok(game.bot, 'the bot plays');
    for (let t = 0; t < TICKS; t++) {
      playerZero(game, t);
      if (game.thinkDue()) game.think();
      stepWorld(world);
    }
    assert.equal(game.stats.refused, 0, 'no bot command refused');
    assert.equal(game.stats.thinks, TICKS / BOT_THINK_TICKS, 'a think every BOT_THINK_TICKS ticks');
    assert.ok(game.stats.commands > 10, `the bot gave ${game.stats.commands} commands`);
    const log = world.commandLog;
    assert.ok(log.some((e) => e.command.p === BOT_PLAYER && e.command.t === 'createScroll'), 'the bot wrote its jobs');
    assert.ok(log.some((e) => e.command.p === 0 && e.command.t === 'want'), 'player 0 is in the log too');
    let bots = 0;
    for (let i = 0; i < world.workers.count; i++) if (world.workers.state[i] !== W_NONE && world.workers.owner[i] === BOT_PLAYER) bots++;
    assert.ok(bots > 8, `the bot's castle grew to ${bots} workers`);
    const replay = replayCommands(buildMatchWorld({ seed, economy: true }), JSON.parse(JSON.stringify(log)), TICKS);
    assert.equal(stateChecksum(replay), stateChecksum(world));
  });
}

test('a think deferred to after the frame (as the page does it) gives the same match as a think at once', () => {
  const now = createGame({ seed: 2 });
  const later = createGame({ seed: 2 });
  // The page: a think due after a tick is put off to a task; the task runs after some frames, or the
  // next tick comes first and flushes it.
  const queue = [];
  const schedule = (fn) => queue.push(fn);
  if (later.thinkDue()) later.think();
  for (let t = 0; t < 1600; t++) {
    playerZero(now, t); playerZero(later, t);
    if (now.thinkDue()) now.think();
    stepWorld(now.world);
    later.flush();
    stepWorld(later.world);
    later.deferThink(schedule);
    // Every third tick the task gets its turn before the next tick.
    if (t % 3 === 0) while (queue.length) queue.shift()();
  }
  later.flush();
  if (now.thinkDue()) now.think();
  assert.ok(later.stats.deferred > 0, 'thinks were put off');
  assert.equal(later.stats.thinks, now.stats.thinks);
  assert.equal(stateChecksum(later.world), stateChecksum(now.world));
});

test('the page\'s options: a fixed seed, a new one without it; play=1 skips the start screen; a new match keeps the options but play', () => {
  const a = readPageOptions('?seed=7');
  assert.equal(a.seed, 7); assert.equal(a.seedFixed, true);
  assert.equal(a.play, false); assert.equal(a.startHeld, true, 'the start screen holds the clock');
  const b = readPageOptions('', () => 0.5);
  assert.equal(b.seedFixed, false); assert.ok(b.seed >= 1);
  assert.notEqual(readPageOptions('', () => 0.1).seed, readPageOptions('', () => 0.9).seed, 'a new seed each time');
  const c = readPageOptions('?play=1&seed=3&dev=1');
  assert.equal(c.play, true); assert.equal(c.startHeld, false);
  assert.equal(c.dev, true);
  assert.equal(newMatchUrl('http://x.test/?seed=3&play=1&dev=1'), 'http://x.test/?seed=3&dev=1');
  assert.equal(newMatchUrl('http://x.test/?play=1'), 'http://x.test/');
});

test('the start screen holds the clock: no tick while held (whatever the pause says), ticks once let go', () => {
  const game = createGame({ seed: 1, bot: false });
  const ticker = createTicker(game.world);
  ticker.held = readPageOptions('').startHeld;
  ticker.frame(500); ticker.frame(500);
  assert.equal(game.world.tick, 0, 'held: the clock stands still');
  ticker.paused = true; ticker.paused = false; // a key that toggles the pause cannot start it
  ticker.frame(500);
  assert.equal(game.world.tick, 0);
  ticker.held = false; // "Play"
  for (let k = 0; k < 10; k++) ticker.frame(50);
  assert.ok(game.world.tick >= 8, `ticking: ${game.world.tick}`);
  const w2 = createGame({ seed: 1, bot: false }).world;
  const skip = createTicker(w2);
  skip.held = readPageOptions('?play=1').startHeld; // ?play=1: not held
  skip.frame(50); skip.frame(50);
  assert.equal(w2.tick, 2, 'play=1: the clock runs from the first frame');
});
