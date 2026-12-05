// Runs the simulation at its fixed rate inside the page. Real time is collected frame by frame
// and the simulation steps once for every tick's worth of it (50 ms at 20 ticks a second), at
// most a few ticks per frame: after a long pause (a hidden tab, a stall) the backlog is dropped
// instead of raced through, so the game never freezes catching up. Each frame then draws with
// `alpha`, how far real time is between the last tick and the next, so movement is smooth at
// any frame rate.
//
// It also measures the time spent in stepWorld: a running average and the worst tick of the
// last second (for the statistics panel), and totals since the last reset (for the benchmark).

import { TICKS_PER_SECOND } from './sim/constants.js';
import { stepWorld } from './sim/step.js';

const TICK_MS = 1000 / TICKS_PER_SECOND;
const MAX_TICKS_PER_FRAME = 4;
const WINDOW_MS = 1000;

/**
 * world: the simulation; afterTick(bulk): called after every tick, with bulk true during
 * runTicks (a fast-forward) and false in a frame; beforeTick(): called before every tick (the
 * page runs a bot think still pending there). Returns { frame(dtMs) -> alpha, runTicks(n),
 * paused, held, stats, resetTotals() }. `paused` is the player's pause; `held` keeps the clock
 * standing as well, apart from it (the start screen: the match has not begun), so a key that
 * toggles the pause cannot start the match.
 */
export function createTicker(world, afterTick = null, beforeTick = null) {
  let backlog = 0;
  const stats = {
    tick: 0,
    avgMs: 0,        // stepWorld time per tick, averaged over the last second
    worstMs: 0,      // the slowest tick of the last second
    totalMs: 0,      // since resetTotals(): time in stepWorld,
    totalTicks: 0,   //   ticks,
    totalWorstMs: 0, //   and the slowest tick
  };
  let winMs = 0, winTicks = 0, winWorst = 0, winStart = performance.now();

  function tick(bulk) {
    if (beforeTick) beforeTick();
    const t0 = performance.now();
    stepWorld(world);
    const ms = performance.now() - t0;
    if (afterTick) afterTick(bulk);
    stats.tick = world.tick;
    winMs += ms; winTicks++;
    if (ms > winWorst) winWorst = ms;
    stats.totalMs += ms; stats.totalTicks++;
    if (ms > stats.totalWorstMs) stats.totalWorstMs = ms;
    const now = performance.now();
    if (now - winStart >= WINDOW_MS) {
      stats.avgMs = winTicks ? winMs / winTicks : 0;
      stats.worstMs = winWorst;
      winMs = 0; winTicks = 0; winWorst = 0; winStart = now;
    }
  }

  const api = {
    paused: false,
    held: false,
    stats,
    /** Adds dtMs of real time, steps as many ticks as are due, returns alpha (0 to 1). */
    frame(dtMs) {
      if (api.paused || api.held || (typeof document !== 'undefined' && document.hidden)) return backlog / TICK_MS;
      backlog += dtMs > 0 ? dtMs : 0;
      let n = 0;
      while (backlog >= TICK_MS && n < MAX_TICKS_PER_FRAME) {
        tick(false);
        backlog -= TICK_MS;
        n++;
      }
      // Still behind after the most a frame may do: forget the rest.
      if (backlog >= TICK_MS) backlog %= TICK_MS;
      return backlog / TICK_MS;
    },
    /** Steps n ticks at once (to show a later moment, or to fill the crowd before a benchmark). */
    runTicks(n) {
      for (let k = 0; k < n; k++) tick(true);
    },
    resetTotals() {
      stats.totalMs = 0; stats.totalTicks = 0; stats.totalWorstMs = 0;
    },
  };
  return api;
}
