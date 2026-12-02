// A stand-in for a computer player until the real bot (milestone 7). It acts only through
// commands, as every player must, and reads the world as a player's page could:
//   - every so often it turns the player's gate scroll to the next of his named scrolls, so the
//     workers coming out are spread over the starter jobs;
//   - (milestone 5) after about four minutes it keeps a few gate guards: workers handed its "Gate
//     guard" scroll (a spear, a few tiles out of the gate, Guard here);
//   - after about eight minutes, and every few minutes after, it sends a small armed party down
//     the road toward the enemy gate: home first, a spear each, Move along the road, Fight (for at
//     most six seconds), then Attack the
//     door. When the door is down (or none is in reach) their list ends and they come home.

import { W_NONE, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, WEAPON_SPEAR, ATTACK_DOOR, TICKS_PER_SECOND } from '../sim/constants.js';
import { workerHandle } from '../sim/workers.js';
import { D_MAKE_WEAPON, D_MOVE, D_FIGHT, D_ATTACK, D_HOME } from '../sim/directive-table.js';

const EVERY_TICKS = 240; // 12 seconds: about six new workers per scroll while the castle fills
// Starter scrolls for trying things (src/match.js): never put on the gate. A second moat digger
// walks into the first one's ditch and drowns; guards and siege crews are handed out, not sent.
export const NOT_ON_GATE = ['Wall mender', 'Moat digger', 'Gate guard', 'Siege crew'];
// Jobs the bot leaves alone when it takes workers for guards and raids.
const KEEP_JOBS = ['Miner', 'Hut builder', 'Smelter crew', 'Gate guard', 'Raiders'];

export const GUARDS_FROM = 4 * 60 * TICKS_PER_SECOND;    // gate guards from about four minutes
export const GUARDS = 3;                                  // how many it keeps
export const RAID_FROM = 8 * 60 * TICKS_PER_SECOND;      // the first party at about eight minutes
export const RAID_EVERY = 4 * 60 * TICKS_PER_SECOND;     // and another this often
export const RAID_SIZE = 3;
const LOOK_EVERY = 30 * TICKS_PER_SECOND;                // how often it looks at its guards
const MIN_WORKERS = 12;                                   // it raids only with at least this many

/**
 * world: the match; player: whom it plays; issue(command): how it acts (the page's issue, or
 * applyCommand in tests). Call afterTick() after every tick. fight: false keeps it to the gate
 * rotation of earlier milestones.
 */
export function createDemoBot({ world, player, issue, every = EVERY_TICKS, skip = NOT_ON_GATE, fight = true }) {
  let raidId = -1;
  const own = () => world.castles.find((c) => c.owner === player) || null;
  const enemy = () => world.castles.find((c) => c.owner !== player) || null;
  const scrollId = (name) => {
    for (const s of world.scrolls) if (s && s.owner === player && !s.custom && s.name === name) return s.id;
    return -1;
  };
  const slotOfId = (id) => world.scrolls.findIndex((s) => s && s.owner === player && s.id === id);

  /** Up to n of its workers for a new job, nearest to the gate first (never miners and such). */
  function pickWorkers(n) {
    const c = own(), ws = world.workers, out = [];
    if (!c) return out;
    for (let i = 0; i < ws.count; i++) {
      if (ws.state[i] === W_NONE || ws.owner[i] !== player) continue;
      const s = ws.scroll[i];
      if (s >= 0 && KEEP_JOBS.includes(world.scrolls[s].name)) continue;
      out.push({ i, d: Math.max(Math.abs(ws.x[i] - c.gateX), Math.abs(ws.y[i] - c.gateY)) });
    }
    out.sort((a, b) => a.d - b.d || a.i - b.i);
    return out.slice(0, n).map((o) => workerHandle(world, o.i));
  }

  function followers(id) {
    const s = slotOfId(id);
    return s >= 0 ? world.scrolls[s].followers : 0;
  }
  function workersOf() {
    let n = 0;
    const ws = world.workers;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === player) n++;
    return n;
  }

  function guards() {
    const id = scrollId('Gate guard');
    if (id < 0) return;
    const need = GUARDS - followers(id);
    if (need <= 0) return;
    const hs = pickWorkers(need);
    if (hs.length) issue({ t: 'assign', p: player, workers: hs, id });
  }

  function raid() {
    const c = own(), e = enemy();
    if (!c || !e || workersOf() < MIN_WORKERS) return;
    if (raidId < 0 || slotOfId(raidId) < 0) {
      // Along the road toward the enemy gate, stopping just short of it (its door within the area
      // round the worker); then fight whoever is there, then the door.
      const dx = e.gateX - c.gateX, dy = e.gateY - c.gateY;
      const dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 2 : 6) : (dy > 0 ? 4 : 0);
      const tiles = Math.max(4, Math.min(250, Math.max(Math.abs(dx), Math.abs(dy)) - 1));
      // Home first: the walk along the road starts at the gate, where the road starts.
      const main = [
        [D_HOME, 0, 0, 0, LIMIT_NONE, 0],
        // (Making one takes two seconds at the store: the limit leaves room for walking to it.)
        [D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 6 * TICKS_PER_SECOND],
        [D_MOVE, dir, 1, 0, LIMIT_TILES, tiles],
        // A short fight (six seconds): whoever comes out of the gate meanwhile would keep it
        // going for ever.
        [D_FIGHT, 0, 0, 0, LIMIT_TICKS, 6 * TICKS_PER_SECOND],
        [D_ATTACK, ATTACK_DOOR, 0, 0, LIMIT_NONE, 0],
      ];
      if (!issue({ t: 'createScroll', p: player, scroll: { name: 'Raiders', colour: 5, custom: false, main, stuck: [], done: [] } })) return;
      raidId = world.lastScrollId;
    }
    const hs = pickWorkers(RAID_SIZE);
    if (hs.length) issue({ t: 'assign', p: player, workers: hs, id: raidId });
  }

  return {
    player,
    afterTick() {
      const t = world.tick;
      if (fight && t >= GUARDS_FROM && (t - GUARDS_FROM) % LOOK_EVERY === 0) guards();
      if (fight && t >= RAID_FROM && (t - RAID_FROM) % RAID_EVERY === 0) raid();
      if (t % every !== 0) return;
      const ids = [];
      for (const s of world.scrolls) if (s && s.owner === player && !s.custom && !skip.includes(s.name) && s.name !== 'Raiders') ids.push(s.id);
      if (ids.length === 0) return;
      ids.sort((a, b) => a - b);
      const k = ids.indexOf(world.gateScroll[player]);
      issue({ t: 'gate', p: player, id: ids[(k + 1) % ids.length] });
    },
  };
}
