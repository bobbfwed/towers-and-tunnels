// A match as the page plays it: the match's world (src/match.js) with the computer opponent
// (src/bots/bot.js) playing the red castle. No DOM, no clock of its own, so it runs in Node too
// (the tests, the tools).
//
// The bot is a player like any other: every BOT_THINK_TICKS ticks it thinks (botThink) and its
// commands go through the same door as the player's (issue: applyCommand, recorded in
// world.commandLog), so a match against it replays from its seed and the log alone. Its memory is
// plain data kept here, with the match: a new match is a new game, with a fresh bot.
//
// When the bot thinks. A think is due on every tick that is a multiple of BOT_THINK_TICKS (before
// the next tick is stepped), tick 0 included. The page does not run it inside the frame that
// draws: thinking usually takes a few hundredths of a millisecond, but now and then over a
// millisecond (it plans a catapult's place, or a party), so the page marks the think as pending and
// runs it in a task of its own right after the frame (deferThink). A think still pending when the
// next tick is due runs first (flush), so the bot never misses one and always sees the tick it was
// due at. Fast-forwards (runTicks) think at once.

import { createMatch } from './match.js';
import { applyCommand } from './sim/commands.js';
import { createBot, botThink, BOT_THINK_TICKS } from './bots/bot.js';

/** The player the bot plays (the red castle); the player at the screen is 0. */
export const BOT_PLAYER = 1;

/**
 * A new match. options: { seed, size, workers } as createMatch takes them (the economy is always
 * on), bot (default true: the bot plays BOT_PLAYER), issue (how commands reach the world; default
 * applyCommand on this world). Returns { world, scrollIds, bot (its memory, or null), stats,
 * thinkDue(), think(), deferThink(schedule), flush(), pending }.
 */
export function createGame({ seed = 1, size = 160, workers = null, bot = true, issue = null } = {}) {
  const { world, scrollIds } = createMatch({ seed, size, workers, economy: true });
  const apply = issue || ((c) => applyCommand(world, c));
  const memory = bot ? createBot(BOT_PLAYER, { world }) : null;
  // The bot's time per think (for the statistics panel) and its commands the rules refused (none
  // should be: the bot only gives commands a person could).
  const stats = { thinks: 0, lastMs: 0, avgMs: 0, maxMs: 0, totalMs: 0, commands: 0, refused: 0, deferred: 0 };
  let pending = false, scheduled = false, lastThought = -1;

  /** Is a think due now (this tick is a multiple of BOT_THINK_TICKS and the bot has not thought at it)? */
  function thinkDue() {
    return !!memory && world.tick % BOT_THINK_TICKS === 0 && lastThought !== world.tick;
  }

  /** The bot thinks now and its commands are issued, in order. */
  function think() {
    pending = false;
    if (!memory || lastThought === world.tick) return 0;
    lastThought = world.tick;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const cmds = botThink(world, memory);
    const ms = typeof performance !== 'undefined' ? performance.now() - t0 : 0;
    stats.thinks++;
    stats.lastMs = ms;
    stats.totalMs += ms;
    stats.avgMs = stats.totalMs / stats.thinks;
    if (ms > stats.maxMs) stats.maxMs = ms;
    for (const c of cmds) {
      stats.commands++;
      if (!apply(c)) stats.refused++;
    }
    return cmds.length;
  }

  /**
   * After a tick in a frame: if a think is due, mark it pending and ask `schedule(fn)` to run it
   * after the frame (the page passes setTimeout). Returns whether one was marked.
   */
  function deferThink(schedule) {
    if (!thinkDue()) return false;
    pending = true;
    stats.deferred++;
    if (!scheduled) {
      scheduled = true;
      schedule(() => { scheduled = false; if (pending) think(); });
    }
    return true;
  }

  /** Before a tick: a think still pending runs now (the bot sees the tick it was due at). */
  function flush() {
    if (pending) think();
  }

  return {
    world, scrollIds, bot: memory, stats, thinkDue, think, deferThink, flush,
    get pending() { return pending; },
  };
}

export { BOT_THINK_TICKS };
