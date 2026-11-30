// A crowd to look at, until there are directives: the page lets workers out of the castle
// gates by itself, half the total from each, and sends out a new one whenever one dies, so the
// number stays the same. Each walks off in a seeded direction: mostly the three facing away
// from its keep, sometimes along the castle front. This is page code, a development tool like
// the click that blasts a crater; real workers will come from commands in a later milestone.

import { TICKS_PER_SECOND, DIR_DX, DIR_DY, W_NONE } from './sim/constants.js';
import { spawnWorker } from './sim/workers.js';
import { createRng, rngInt } from './sim/rng.js';

const BASE_RATE = 4;     // workers a second per gate
const FILL_SECONDS = 25; // a big crowd may come out faster, so it fills in about this long
// Direction weights, as offsets from "straight away from the keep": ahead 4, half left or right
// 2 each, along the castle front 1 each (out of 10).
const OFFSETS = [0, 0, 0, 0, 1, 1, -1, -1, 2, -2];

/** The one of the 8 directions nearest to the vector (vx, vy). */
function nearestDir(vx, vy) {
  let best = 0, bestDot = -Infinity;
  for (let d = 0; d < 8; d++) {
    const len = DIR_DX[d] !== 0 && DIR_DY[d] !== 0 ? Math.SQRT2 : 1;
    const dot = (DIR_DX[d] * vx + DIR_DY[d] * vy) / len;
    if (dot > bestDot) { bestDot = dot; best = d; }
  }
  return best;
}

/**
 * world: the simulation; total: how many workers to keep alive (0 turns the feed off); seed:
 * for the directions; onSpawn(slot): told about every new worker (the figures forget whatever
 * they drew in that slot before).
 */
export function createCrowd(world, { total = 200, seed = 1, onSpawn = null } = {}) {
  const rng = createRng((seed * 7919) ^ 0xc20bd);
  const gates = world.castles.map((c) => ({
    owner: c.owner, x: c.gateX, y: c.gateY,
    away: nearestDir(c.gateX - c.x, c.gateY - c.y),
    credit: 0,
  }));
  const alive = new Int32Array(8);
  const crowd = {
    total,
    get perGate() { return gates.length ? crowd.total / gates.length : 0; },
    /** Call after every tick: lets workers out where some are missing. */
    afterTick() {
      if (crowd.total <= 0 || gates.length === 0) return;
      const perGate = crowd.perGate;
      const perTick = Math.max(BASE_RATE, perGate / FILL_SECONDS) / TICKS_PER_SECOND;
      alive.fill(0);
      const ws = world.workers;
      for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE) alive[ws.owner[i] & 7]++;
      for (const g of gates) {
        // Credit builds up at the gate's pace, and a gate never saves up more than a few.
        g.credit = Math.min(g.credit + perTick, 3);
        while (g.credit >= 1 && alive[g.owner & 7] < perGate) {
          const dir = (g.away + OFFSETS[rngInt(rng, OFFSETS.length)] + 8) & 7;
          const slot = spawnWorker(world, g.owner, g.x, g.y, dir);
          if (slot < 0) break;
          if (onSpawn) onSpawn(slot);
          alive[g.owner & 7]++;
          g.credit -= 1;
        }
      }
    },
  };
  return crowd;
}
