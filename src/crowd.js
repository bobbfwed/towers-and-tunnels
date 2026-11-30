// A crowd to look at, until there are directives: the page lets workers out of the castle
// gates by itself, half the total from each, and sends out a new one whenever one dies, so the
// number stays the same. Each walks off in a seeded direction: mostly the three facing away
// from its keep, sometimes along the castle front. This is page code, a development tool like
// the click that blasts a crater; real workers will come from commands in a later milestone.
//
// The first workers out of each gate can be a mining crew (`diggers` per gate). They all walk
// the same line along the castle front, and this script sets their digging mode by how far
// along that line they are: a few tiles on the surface, then a ramp down for CREW_DOWN tiles,
// a level gallery for CREW_LEVEL tiles, then a ramp up until they come out at the surface, after
// which they are plain walkers. Because the mode depends only on the place, every member digs
// the same tunnel: the first ones cut it, the later ones walk through it and extend it. A member
// that turns around (bedrock, the map's edge) stops digging for good.

import {
  TICKS_PER_SECOND, DIR_DX, DIR_DY, W_NONE, W_DIG, DIG_NONE, DIG_DOWN, DIG_LEVEL, DIG_UP,
} from './sim/constants.js';
import { spawnWorker, setWorkerDig } from './sim/workers.js';
import { createRng, rngInt } from './sim/rng.js';

const BASE_RATE = 4;     // workers a second per gate
const FILL_SECONDS = 25; // a big crowd may come out faster, so it fills in about this long
// Direction weights, as offsets from "straight away from the keep": ahead 4, half left or right
// 2 each, along the castle front 1 each (out of 10).
const OFFSETS = [0, 0, 0, 0, 1, 1, -1, -1, 2, -2];

// The crew's plan, in tiles along its line from the gate.
const CREW_WALK = 4;     // on the surface first
const CREW_DOWN = 8;     // a ramp down, one level a tile
const CREW_LEVEL = 25;   // a level gallery; then a ramp up to the surface
const CREW_TURN = 2;     // the crew's line: the gate's "away" direction turned right a quarter

const ROLE_NONE = 0, ROLE_CREW = 1, ROLE_DONE = 2;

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

/** The digging mode the crew plan gives for the place `p` tiles along the line. */
export function crewMode(p) {
  if (p <= CREW_WALK) return DIG_NONE;
  if (p <= CREW_WALK + CREW_DOWN) return DIG_DOWN;
  if (p <= CREW_WALK + CREW_DOWN + CREW_LEVEL) return DIG_LEVEL;
  return DIG_UP;
}

/**
 * world: the simulation; total: how many workers to keep alive (0 turns the feed off); seed:
 * for the directions; diggers: the size of each gate's mining crew (0 for none); onSpawn(slot):
 * told about every new worker (the figures forget whatever they drew in that slot before).
 */
export function createCrowd(world, { total = 200, seed = 1, diggers = 0, onSpawn = null } = {}) {
  const rng = createRng((seed * 7919) ^ 0xc20bd);
  const gates = world.castles.map((c) => {
    const away = nearestDir(c.gateX - c.x, c.gateY - c.y);
    return { owner: c.owner, x: c.gateX, y: c.gateY, away, crewDir: (away + CREW_TURN) & 7, credit: 0, crew: 0 };
  });
  const alive = new Int32Array(8);
  let role = new Uint8Array(256), roleGate = new Uint8Array(256);

  function ensureRoles(n) {
    if (n <= role.length) return;
    const r = new Uint8Array(Math.max(n, role.length * 2)), g = new Uint8Array(r.length);
    r.set(role); g.set(roleGate);
    role = r; roleGate = g;
  }

  /** Sets crew member i's digging mode from where it is on the crew's line. */
  function steer(i, g) {
    const ws = world.workers;
    if (ws.state[i] === W_DIG) return; // never change a dig under way: it would be abandoned
    const d = g.crewDir;
    if (ws.dir[i] !== d) { finish(i); return; }
    // A worker belongs to its tile until a step is done, and decides its next step the moment
    // it arrives; so the mode set now is used when it reaches the next tile, to dig the one
    // after that: two tiles on.
    const p = (ws.x[i] - g.x) * DIR_DX[d] + (ws.y[i] - g.y) * DIR_DY[d];
    const mode = crewMode(p + 2);
    if (mode === DIG_UP && crewMode(p) === DIG_UP && ws.z[i] === world.top[ws.y[i] * world.width + ws.x[i]] + 1) {
      finish(i); // out in the open again at the far end
      return;
    }
    if (ws.dig[i] !== mode) setWorkerDig(world, i, mode);
  }

  function finish(i) {
    setWorkerDig(world, i, DIG_NONE);
    role[i] = ROLE_DONE;
  }

  const crowd = {
    total,
    diggers,
    get perGate() { return gates.length ? crowd.total / gates.length : 0; },
    /** Call after every tick: steers the crews and lets workers out where some are missing. */
    afterTick() {
      if ((crowd.total <= 0 && crowd.diggers <= 0) || gates.length === 0) return;
      const perGate = crowd.perGate;
      const want = Math.max(perGate, crowd.diggers);
      const perTick = Math.max(BASE_RATE, want / FILL_SECONDS) / TICKS_PER_SECOND;
      alive.fill(0);
      for (const g of gates) g.crew = 0;
      const ws = world.workers;
      ensureRoles(ws.capacity);
      for (let i = 0; i < ws.count; i++) {
        if (ws.state[i] === W_NONE) { role[i] = ROLE_NONE; continue; }
        alive[ws.owner[i] & 7]++;
        if (role[i] === ROLE_NONE) continue;
        const g = gates[roleGate[i]];
        g.crew++;
        if (role[i] === ROLE_CREW) steer(i, g);
      }
      for (let k = 0; k < gates.length; k++) {
        const g = gates[k];
        // Credit builds up at the gate's pace, and a gate never saves up more than a few.
        g.credit = Math.min(g.credit + perTick, 3);
        while (g.credit >= 1 && alive[g.owner & 7] < want) {
          const isCrew = g.crew < crowd.diggers;
          const dir = isCrew ? g.crewDir : (g.away + OFFSETS[rngInt(rng, OFFSETS.length)] + 8) & 7;
          const slot = spawnWorker(world, g.owner, g.x, g.y, dir);
          if (slot < 0) break;
          ensureRoles(world.workers.capacity);
          role[slot] = isCrew ? ROLE_CREW : ROLE_NONE;
          roleGate[slot] = k;
          if (isCrew) g.crew++;
          if (onSpawn) onSpawn(slot);
          alive[g.owner & 7]++;
          g.credit -= 1;
        }
      }
    },
    /** Forget slot i's role (something other than the feed put a worker there). */
    release(i) { if (i >= 0 && i < role.length) role[i] = ROLE_NONE; },
    /** The crew members alive now: [{ slot, owner, digging (still on the plan) }]. */
    crew() {
      const ws = world.workers, list = [];
      for (let i = 0; i < ws.count && i < role.length; i++) {
        if (ws.state[i] !== W_NONE && role[i] !== ROLE_NONE) list.push({ slot: i, owner: ws.owner[i], digging: role[i] === ROLE_CREW });
      }
      return list;
    },
  };
  return crowd;
}
