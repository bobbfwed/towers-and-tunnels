// Plays whole matches in Node, without the page: the page's own match start (src/match.js,
// createMatch with the economy on), two players, and the rules stepped tick by tick. Prints a
// line every game minute (workers, stock, armed workers, door and keep health of both sides, what
// each bot is doing) and how the match ended.
//
// Usage: node tools/botmatch.mjs [--seed=N] [--minutes=40] [--a=bot|calm|idle|rush] [--b=...]
//                                [--quiet]
//   a plays castle 0 (player 0), b castle 1 (player 1). Defaults: seed 1, 40 minutes, bot against idle.
//
// The players:
//   idle  gives no commands at all (the match's own start still sets one farmer going, so its
//         castle grows a little and its new workers wait at the door);
//   bot   src/bots/bot.js, thinking every BOT_THINK_TICKS ticks;
//   calm  the same bot with its attacks switched off (economy and defence only);
//   rush  a small scripted player that lives only here (not in src/bots/): it runs the economy with
//         the ready-made jobs every player finds on his shelf, setting their wanted numbers as a
//         person would, then at about minute 6 arms nearly everybody with spears and sends them
//         down the road to break the door and hold the keep, sending every new worker after them.
//         It is there to show that a well-played early attack beats the bot.
//
// playMatch is exported for the tests (test/bot*.test.js).

import { fileURLToPath } from 'node:url';
import { createMatch, buildMatchWorld } from '../src/match.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import {
  W_NONE, TICKS_PER_SECOND, RESOURCES, RES_WOOD, RES_STONE, RES_IRON_ORE, RES_FOOD, RES_IRON, RES_SHOT,
  WEAPON_HANDS, WEAPON_SPEAR, LIMIT_TICKS, LIMIT_TILES, LIMIT_TICKS_MAX, ATTACK_DOOR,
} from '../src/sim/constants.js';
import { D_MAKE_WEAPON, D_MOVE, D_ATTACK, D_WAIT, D_FIGHT } from '../src/sim/directive-table.js';
import { workerHandle } from '../src/sim/workers.js';
import { P_STANDING, workerCapOf } from '../src/sim/pieces.js';
import { createBot, botThink, BOT_THINK_TICKS } from '../src/bots/bot.js';

const MIN = 60 * TICKS_PER_SECOND;

// ---------------------------------------------------------------------------------------------
// The rush: a scripted early attack, as a good human attacker might play it
// ---------------------------------------------------------------------------------------------

export const RUSH = {
  from: 7 * MIN,           // when the rush goes
  keepFarmers: 3,          // workers left on the economy when it goes (they keep food and stone coming)
  every: 20 * TICKS_PER_SECOND, // how often it sends new workers after the first wave
  capTo: 45,               // it gives its keep stone (Keep stone job) until its castle holds this many
  stopShort: 11,           // it stops this many tiles short of the enemy door to fight the guards there
  fight: 15 * TICKS_PER_SECOND,
};

function createRush(world, p, ids) {
  // The road to the enemy door and the walk into the castle, measured the way the bot measures
  // them (a ghost on a copy of the world): a person would find them with the path preview.
  const plan = createBot(p, { world }).plan;
  return { p, ids, plan, rushId: -1, keepId: -1, quarryId: -1, mineId: -1, launched: false };
}

/** Moves (follow path) for tiles from..to of the road, from the bot's measured legs (as the bot walks it). */
function roadMoves(plan, from, to, path = plan.legPath) {
  const out = [];
  let k = 0;
  for (const [d, n] of plan.legs) {
    const a = Math.max(from, k), b = Math.min(to, k + n);
    if (b > a) out.push([D_MOVE, d, path, 0, LIMIT_TILES, b - a]);
    k += n;
  }
  return out;
}

function rushThink(world, r) {
  const cmds = [];
  const p = r.p, ws = world.workers, plan = r.plan;
  const mine = [];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) mine.push(i);
  const W = mine.length;
  const t = world.tick;
  const want = (id, n) => {
    const s = world.scrolls.findIndex((q) => q && q.owner === p && q.id === id);
    if (s >= 0 && world.scrolls[s].want !== n) cmds.push({ t: 'want', p, id, n });
  };
  const stock = (res) => world.stock[p * RESOURCES.length + res];
  const [farmer, wood, starterStone] = r.ids;
  if (r.keepId < 0) {
    // Jobs of its own: stone to the keep, so that its castle holds more workers, and stone from the
    // boulders and from a mine (the bot's own checked jobs; the starter stone job brings little on
    // some maps).
    let next = world.nextScrollId[p];
    const make = (name, main, stuck = []) => {
      cmds.push({ t: 'createScroll', p, scroll: { name, colour: 2, custom: false, main, stuck, done: [] } });
      cmds.push({ t: 'want', p, id: next, n: 0 });
      return next++;
    };
    r.keepId = make('Keep stone', plan.jobs.mason, plan.stuck.mason);
    r.quarryId = plan.jobs.stone ? make('Boulders', plan.jobs.stone) : starterStone;
    r.mineId = plan.jobs.smine ? make('Stone pit', plan.jobs.smine) : -1;
    return cmds;
  }
  const stone = r.quarryId;
  const c = world.castles.find((q) => q.owner === p);
  const cap = c ? workerCapOf(world, c) : 0;
  const keep = W >= cap - 2 && cap < RUSH.capTo && stock(RES_STONE) >= 40 ? 1 : 0;
  if (t < RUSH.from) {
    // The economy: food first, then stone (spears and a bigger castle) and wood.
    want(r.keepId, keep);
    const mine = r.mineId >= 0 && W >= 10 ? 2 : 0;
    if (r.mineId >= 0) want(r.mineId, mine);
    const free = Math.max(0, W - keep - mine);
    const f = Math.max(2, Math.round(free * 0.5)), w = Math.max(1, Math.round(free * 0.15));
    want(farmer, f);
    want(wood, w);
    want(stone, Math.max(1, free - f - w));
    return cmds;
  }
  if (r.rushId < 0) {
    // Spears, the road to a few tiles short of the enemy's gate guards, a fight there all
    // together (so that a guard, who strikes first at anyone walking up to it, is struck by several
    // at once), the rest of the road, the door, in to the keep, and wait there.
    const main = [
      [D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 3 * TICKS_PER_SECOND],
      ...roadMoves(plan, 0, plan.roadTiles - RUSH.stopShort),
      [D_FIGHT, 0, 0, 0, LIMIT_TICKS, RUSH.fight],
      ...roadMoves(plan, plan.roadTiles - RUSH.stopShort, plan.roadTiles, 1),
      [D_ATTACK, ATTACK_DOOR, 0, 0, LIMIT_TICKS, 20 * TICKS_PER_SECOND],
      [D_MOVE, plan.enemyIn, 0, 0, LIMIT_TILES, 5],
      [D_WAIT, 0, 0, 0, LIMIT_TICKS, LIMIT_TICKS_MAX],
    ];
    cmds.push({ t: 'createScroll', p, scroll: { name: 'Rush', colour: 5, custom: false, main, stuck: [], done: [] } });
    r.rushId = world.nextScrollId[p];
    // From now on the economy is a few workers: food, and stone for more spears.
    want(farmer, 1); want(wood, 1); want(stone, 1); want(r.keepId, 0);
    if (r.mineId >= 0) want(r.mineId, 0);
  }
  if (!r.launched || (t - RUSH.from) % RUSH.every === 0) {
    // Everybody but the economy's few goes (the rush's own scroll is not managed: they stay on it).
    const rushSlot = world.scrolls.findIndex((q) => q && q.owner === p && q.id === r.rushId);
    const econ = [], send = [];
    for (const i of mine) {
      if (rushSlot >= 0 && ws.scroll[i] === rushSlot) continue;
      econ.push(i);
    }
    econ.sort((a, b) => a - b);
    for (const i of econ.slice(RUSH.keepFarmers)) send.push(workerHandle(world, i));
    if (send.length) cmds.push({ t: 'assign', p, workers: send, id: r.rushId });
    r.launched = true;
  }
  return cmds;
}

// ---------------------------------------------------------------------------------------------
// A match
// ---------------------------------------------------------------------------------------------

function makePlayer(kind, p, world, ids) {
  if (kind === 'bot') return { kind, p, mem: createBot(p, { world }) };
  if (kind === 'calm') return { kind, p, mem: createBot(p, { world, attack: false }) };
  if (kind === 'rush') return { kind, p, rush: createRush(world, p, ids) };
  if (kind === 'idle') return { kind, p };
  throw new Error(`botmatch: unknown player "${kind}" (bot, calm, idle or rush)`);
}

function side(world, p) {
  const ws = world.workers;
  let workers = 0, armed = 0;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== p) continue;
    workers++;
    if (ws.weapon[i] !== WEAPON_HANDS) armed++;
  }
  const c = world.castles.find((q) => q.owner === p);
  const pc = world.pieces;
  const hp = (s) => (s >= 0 && pc.state[s] === P_STANDING ? pc.health[s] : 0);
  const st = (r) => world.stock[p * RESOURCES.length + r];
  return { workers, armed, door: c ? hp(c.door) : 0, keep: c ? hp(c.keep) : 0, hold: c ? c.hold : 0,
    wood: st(RES_WOOD), stone: st(RES_STONE), ore: st(RES_IRON_ORE), food: st(RES_FOOD), iron: st(RES_IRON), shot: st(RES_SHOT) };
}

function sideText(world, pl) {
  const s = side(world, pl.p);
  const kind = pl.kind.padEnd(4);
  let t = `P${pl.p} ${kind} ${String(s.workers).padStart(3)}w ${String(s.armed).padStart(2)}a ` +
    `W${s.wood} S${s.stone} O${s.ore} F${s.food} I${s.iron} | door ${s.door} keep ${s.keep}`;
  if (s.hold) t += ` HELD ${Math.round(s.hold / TICKS_PER_SECOND)}s`;
  return t;
}

/**
 * Plays one match. options: { seed, minutes, a, b (player kinds), onLine(text) (each minute's
 * line), roundTripAt (a tick: the bots' memories go through JSON there), beforeThink/afterThink
 * (called around every bot think, for tests), onTick(world, players) (after every tick, for
 * tracing), retimeOver (ms: a think that took longer is timed again, three times on a copy of the
 * memory it started from, against the same world, and counts with its fastest time; a pause of
 * the JavaScript engine's garbage collector during a think is then not taken for a slow think) }.
 * Returns { winner (-1: none), overTick, how, lines, checksum, refused (commands of the bots the
 * rules refused), refusedList, thinks, maxThinkMs, avgThinkMs, slowThinks, world, players, endText }.
 */
export function playMatch(options = {}) {
  const { seed = 1, minutes = 40, a = 'bot', b = 'idle', onLine = null, roundTripAt = -1,
    beforeThink = null, afterThink = null, onTick = null, retimeOver = 0 } = options;
  const { world, scrollIds } = createMatch({ seed, economy: true });
  const players = [makePlayer(a, 0, world, scrollIds[0]), makePlayer(b, 1, world, scrollIds[1])];
  const lines = [];
  let refused = 0, thinks = 0, maxThinkMs = 0, totalThinkMs = 0, slowThinks = 0;
  const refusedList = [];
  const end = minutes * MIN;
  while (world.tick < end && world.over === null) {
    if (world.tick === roundTripAt) for (const pl of players) if (pl.mem) pl.mem = JSON.parse(JSON.stringify(pl.mem));
    if (world.tick % BOT_THINK_TICKS === 0) {
      for (const pl of players) {
        let cmds = [];
        if (pl.mem) {
          const before = retimeOver > 0 ? JSON.stringify(pl.mem) : null;
          if (beforeThink) beforeThink(world, pl.p);
          const t0 = performance.now();
          cmds = botThink(world, pl.mem);
          let dt = performance.now() - t0;
          if (before !== null && dt > retimeOver) {
            slowThinks++;
            for (let k = 0; k < 3; k++) {
              const copy = JSON.parse(before);
              const t1 = performance.now();
              botThink(world, copy);
              dt = Math.min(dt, performance.now() - t1);
            }
          }
          if (afterThink) afterThink(world, pl.p);
          thinks++;
          totalThinkMs += dt;
          if (dt > maxThinkMs) maxThinkMs = dt;
        } else if (pl.kind === 'rush') cmds = rushThink(world, pl.rush);
        for (const c of cmds) {
          if (!applyCommand(world, c) && pl.mem) {
            refused++;
            if (refusedList.length < 10) refusedList.push({ tick: world.tick, c });
          }
        }
      }
    }
    stepWorld(world);
    if (onTick) onTick(world, players);
    if (world.tick % MIN === 0) {
      const m = world.tick / MIN;
      const status = players.filter((pl) => pl.mem).map((pl) => `bot${pl.p}: ${pl.mem.status}`).join(' | ');
      const line = `min ${String(m).padStart(2)} | ${sideText(world, players[0])} | ${sideText(world, players[1])}` + (status ? ` | ${status}` : '');
      lines.push(line);
      if (onLine) onLine(line);
    }
  }
  const winner = world.over ? world.over.winner : -1;
  const overTick = world.over ? world.over.tick : -1;
  const how = world.over ? world.castles.filter((c) => c.beaten >= 0).map((c) => `castle of P${c.owner} ${c.beatenHow === 2 ? `taken by P${c.takenBy}` : 'keep fell'}`).join(', ') : '';
  const result = {
    seed, a, b, winner, overTick, how, lines, checksum: stateChecksum(world), refused, refusedList, thinks,
    maxThinkMs, avgThinkMs: thinks ? totalThinkMs / thinks : 0, slowThinks, world, players,
    endText: world.over
      ? `seed ${seed}: ${a} (P0) against ${b} (P1): won by P${winner} (${players[winner] ? players[winner].kind : 'nobody'}) at ${(overTick / MIN).toFixed(1)} min: ${how}`
      : `seed ${seed}: ${a} (P0) against ${b} (P1): no winner after ${minutes} min`,
  };
  return result;
}

/** Replays a finished match's recorded commands on a fresh world; returns its checksum at the same tick. */
export function replayChecksum(result) {
  const fresh = buildMatchWorld({ seed: result.seed, economy: true });
  replayCommands(fresh, result.world.commandLog, result.world.tick);
  return stateChecksum(fresh);
}

// ---------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name, def) => {
    const hit = process.argv.find((s) => s.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : def;
  };
  const quiet = process.argv.includes('--quiet');
  const t0 = performance.now();
  const r = playMatch({
    seed: Number(arg('seed', 1)), minutes: Number(arg('minutes', 40)), a: arg('a', 'bot'), b: arg('b', 'idle'),
    onLine: quiet ? null : (line) => console.log(line),
  });
  console.log(r.endText);
  console.log(`bot thinks ${r.thinks}, average ${r.avgThinkMs.toFixed(3)} ms, longest ${r.maxThinkMs.toFixed(3)} ms; ` +
    `bot commands refused ${r.refused}; state checksum ${r.checksum}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const q of r.refusedList) console.log('  refused at tick', q.tick, JSON.stringify(q.c));
}
