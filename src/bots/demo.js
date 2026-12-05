// A stand-in for a computer player until the real bot (milestone 7). It acts only through
// commands, as every player must, and reads the world as a player's page could. Jobs and rounds
// (PLAN section 2): it steers its castle with wanted numbers, as a player would on the shelf.
//   - every few seconds it sets the wanted numbers of its Farmer, Woodcutter and Stone miner jobs
//     from how many workers it has, so they grow as its castle grows (workers change job when they
//     come home; new ones go to the job that is shortest);
//   - (milestone 5) after about four minutes it keeps a few gate guards: a "Gate guard" job (the
//     template: a spear, a few tiles out of the door, Guard here) with a wanted number;
//   - after about eight minutes, and every few minutes after, it sends a small armed party down
//     the road toward the enemy door: a spear each, Move along the road, Fight (for at most six
//     seconds), then Attack the door. The party's job wants nobody, so after one round (the raid)
//     its workers go back to the other jobs when they come home.

import { W_NONE, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, WEAPON_SPEAR, ATTACK_DOOR, TICKS_PER_SECOND } from '../sim/constants.js';
import { workerHandle } from '../sim/workers.js';
import { D_MAKE_WEAPON, D_MOVE, D_FIGHT, D_ATTACK } from '../sim/directive-table.js';
import { scrollTemplates } from '../match.js';

export const LOOK_TICKS = 10 * TICKS_PER_SECOND;          // how often it looks at its wanted numbers
// Shares of its workers it wants on each everyday job (the rest stay where they are: guards,
// raiders, and the iron miner it never manages).
export const SHARES = [['Farmer', 0.45], ['Woodcutter', 0.3], ['Stone miner', 0.25]];
// Jobs the bot leaves alone when it takes workers for a raid.
const KEEP_JOBS = ['Iron miner', 'Gate guard', 'Raiders'];

export const GUARDS_FROM = 4 * 60 * TICKS_PER_SECOND;    // gate guards from about four minutes
export const GUARDS = 3;                                  // how many it keeps
export const RAID_FROM = 8 * 60 * TICKS_PER_SECOND;      // the first party at about eight minutes
export const RAID_EVERY = 4 * 60 * TICKS_PER_SECOND;     // and another this often
export const RAID_SIZE = 3;
const MIN_WORKERS = 12;                                   // it raids only with at least this many

/**
 * world: the match; player: whom it plays; issue(command): how it acts (the page's issue, or
 * applyCommand in tests). Call afterTick() after every tick. fight: false keeps it to the
 * economy.
 */
export function createDemoBot({ world, player, issue, fight = true }) {
  let raidId = -1;
  const own = () => world.castles.find((c) => c.owner === player) || null;
  const enemy = () => world.castles.find((c) => c.owner !== player) || null;
  const slotOf = (name) => world.scrolls.findIndex((s) => s && s.owner === player && !s.custom && s.name === name);
  const slotOfId = (id) => world.scrolls.findIndex((s) => s && s.owner === player && s.id === id);

  function workersOf() {
    let n = 0;
    const ws = world.workers;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === player) n++;
    return n;
  }

  /** Sets job `name`'s wanted number to n (a command only when it changes). */
  function want(name, n) {
    const s = slotOf(name);
    if (s < 0 || world.scrolls[s].want === n) return;
    issue({ t: 'want', p: player, id: world.scrolls[s].id, n });
  }

  function economy() {
    const n = workersOf() - (slotOf('Gate guard') >= 0 ? world.scrolls[slotOf('Gate guard')].followers : 0);
    for (const [name, share] of SHARES) want(name, Math.max(1, Math.round(n * share)));
  }

  /** A job written from the castle's template `key`, made once; returns its slot or -1. */
  function fromTemplate(key) {
    const c = own();
    if (!c) return -1;
    const t = scrollTemplates(world, c).find((x) => x.key === key);
    if (!t) return -1;
    let s = slotOf(t.name);
    if (s >= 0) return s;
    if (!issue({ t: 'createScroll', p: player, scroll: { ...t.scroll, custom: false, stuck: [], done: [] } })) return -1;
    return slotOfId(world.lastScrollId);
  }

  function guards() {
    if (fromTemplate('guard') >= 0) want('Gate guard', GUARDS);
  }

  /** Up to n of its workers for the raid, nearest to the door first (never miners or guards). */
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

  function raid() {
    const c = own(), e = enemy();
    if (!c || !e || workersOf() < MIN_WORKERS) return;
    if (raidId < 0 || slotOfId(raidId) < 0) {
      // Along the road toward the enemy door, stopping just short of it (its door within the area
      // round the worker); then fight whoever is there, then the door.
      const dx = e.gateX - c.gateX, dy = e.gateY - c.gateY;
      const dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 2 : 6) : (dy > 0 ? 4 : 0);
      const tiles = Math.max(4, Math.min(250, Math.max(Math.abs(dx), Math.abs(dy)) - 1));
      const main = [
        // (Making one takes two seconds at the store: the limit leaves room for walking to it.)
        [D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 6 * TICKS_PER_SECOND],
        [D_MOVE, dir, 1, 0, LIMIT_TILES, tiles],
        // A short fight (six seconds): whoever comes out of the door meanwhile would keep it going
        // for ever.
        [D_FIGHT, 0, 0, 0, LIMIT_TICKS, 6 * TICKS_PER_SECOND],
        [D_ATTACK, ATTACK_DOOR, 0, 0, LIMIT_NONE, 0],
      ];
      if (!issue({ t: 'createScroll', p: player, scroll: { name: 'Raiders', colour: 5, custom: false, main, stuck: [], done: [] } })) return;
      raidId = world.lastScrollId;
      // Wanting nobody: after the raid its workers go back to the other jobs.
      issue({ t: 'want', p: player, id: raidId, n: 0 });
    }
    const hs = pickWorkers(RAID_SIZE);
    if (hs.length) issue({ t: 'assign', p: player, workers: hs, id: raidId });
  }

  return {
    player,
    afterTick() {
      const t = world.tick;
      if (t % LOOK_TICKS === 1) economy(); // (the first look right after the first tick)
      if (fight && t >= GUARDS_FROM && (t - GUARDS_FROM) % LOOK_TICKS === 0) guards();
      if (fight && t >= RAID_FROM && (t - RAID_FROM) % RAID_EVERY === 0) raid();
    },
  };
}
