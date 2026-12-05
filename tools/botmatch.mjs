// Plays whole matches in Node, without the page: the page's own match start (src/match.js,
// createMatch with the economy on), two players, and the rules stepped tick by tick. Prints a
// line every game minute (workers, armed workers, archers in the keep (k), stock, door and keep
// health of both sides, what each bot is doing) and how the match ended.
//
// Usage: node tools/botmatch.mjs [--seed=N] [--minutes=40] [--a=bot|calm|idle|rush] [--b=...]
//                                [--quiet]
//   a plays castle 0 (player 0), b castle 1 (player 1). Defaults: seed 1, 40 minutes, bot against idle.
//
// The players:
//   idle  gives no commands at all (the match's own start still sets one farmer going, so its
//         castle grows a little and its new workers wait at the door);
//   bot   src/bots/bot.js, thinking every BOT_THINK_TICKS ticks;
//   calm  the same bot with its attacks switched off (economy and defence only; 0.1.01: the bot
//         does not attack yet in this stage of its rework, so the two play alike);
//   rush  a small scripted player that lives only here (not in src/bots/): it runs the economy with
//         the ready-made jobs every player finds on his shelf, then at minute 6.5 arms nearly
//         everybody with spears and sends them down the road, branch by branch (Moves in tiles that
//         follow the road along the map's chain of roads), to break the door and hold the keep,
//         sending every new worker after them. Since 0.1.01 hand weapons are too weak for that: it
//         is there to show that a hand-weapon rush no longer beats the bot.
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
import { D_MAKE_WEAPON, D_MOVE, D_ATTACK, D_WAIT } from '../src/sim/directive-table.js';
import { workerHandle } from '../src/sim/workers.js';
import { P_STANDING } from '../src/sim/pieces.js';
import { createBot, botThink, BOT_THINK_TICKS } from '../src/bots/bot.js';

const MIN = 60 * TICKS_PER_SECOND;

// ---------------------------------------------------------------------------------------------
// The rush: a scripted early attack, as a good human attacker might play it
// ---------------------------------------------------------------------------------------------

export const RUSH = {
  from: 6.5 * MIN,         // when the rush goes
  keepFarmers: 3,          // workers left on the economy when it goes (they keep food and stone coming)
  every: 20 * TICKS_PER_SECOND, // how often it sends new workers after the first wave
};

function createRush(world, p, ids) {
  // The way to the enemy door as Moves that follow the road, branch by branch along the chain of
  // roads between the two home tiles. (0.1.01 stand-in: the rush reads the map's record of the
  // roads, as a person who had already explored them would know them; the siege player of the
  // next stage is to find them by sight.)
  const R = world.roads, moves = [];
  const k = world.castles.findIndex((c) => c.owner === p);
  const chain = k === 0 ? R.chain.slice() : R.chain.slice().reverse();
  for (let n = 0; n + 1 < chain.length; n++) {
    const a = chain[n], b = chain[n + 1];
    const br = R.branches.find((q) => (q.a === a && q.b === b) || (q.a === b && q.b === a));
    if (!br) continue;
    const dir = br.a === a ? br.dir : (br.dir + 4) & 7;
    moves.push([D_MOVE, dir, 1, 0, LIMIT_TILES, Math.min(1000, Math.max(1, Math.round(br.length)))]);
  }
  const e = world.castles.find((c) => c.owner !== p);
  return { p, ids, moves, enemyIn: (e.facing + 4) & 7, rushId: -1, launched: false };
}

function rushThink(world, r) {
  const cmds = [];
  const p = r.p, ws = world.workers;
  const mine = [];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) mine.push(i);
  const W = mine.length;
  const t = world.tick;
  const want = (id, n) => {
    const s = world.scrolls.findIndex((q) => q && q.owner === p && q.id === id);
    if (s >= 0 && world.scrolls[s].want !== n) cmds.push({ t: 'want', p, id, n });
  };
  const [farmer, wood, stone] = r.ids;
  if (t < RUSH.from) {
    // The economy on the ready-made jobs: food first, then stone (spears) and wood.
    const f = Math.min(4, Math.max(2, Math.round(W * 0.4))), w = Math.max(1, Math.round((W - f) / 2));
    want(farmer, f);
    want(wood, w);
    want(stone, Math.max(1, W - f - w));
    return cmds;
  }
  if (r.rushId < 0) {
    // Spears, the road branch by branch to the enemy door, the door, in to the keep, and wait there.
    // (A scroll holds 16 steps: the walk is cut to fit, which only a very long chain would need.)
    const main = [
      [D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 3 * TICKS_PER_SECOND],
      ...r.moves.slice(0, 12),
      [D_ATTACK, ATTACK_DOOR, 0, 0, LIMIT_TICKS, 20 * TICKS_PER_SECOND],
      [D_MOVE, r.enemyIn, 0, 0, LIMIT_TILES, 5],
      [D_WAIT, 0, 0, 0, LIMIT_TICKS, LIMIT_TICKS_MAX],
    ];
    cmds.push({ t: 'createScroll', p, scroll: { name: 'Rush', colour: 5, custom: false, main, stuck: [], done: [] } });
    r.rushId = world.nextScrollId[p];
    // From now on the economy is a few workers: food, and stone for more spears.
    want(farmer, 1); want(wood, 1); want(stone, 1);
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
  let workers = 0, armed = 0, archers = 0;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== p) continue;
    workers++;
    if (ws.weapon[i] !== WEAPON_HANDS) armed++;
    if (ws.inKeep[i] !== 0) archers++;
  }
  const c = world.castles.find((q) => q.owner === p);
  const pc = world.pieces;
  const hp = (s) => (s >= 0 && pc.state[s] === P_STANDING ? pc.health[s] : 0);
  const st = (r) => world.stock[p * RESOURCES.length + r];
  return { workers, armed, archers, door: c ? hp(c.door) : 0, keep: c ? hp(c.keep) : 0, hold: c ? c.hold : 0,
    wood: st(RES_WOOD), stone: st(RES_STONE), ore: st(RES_IRON_ORE), food: st(RES_FOOD), iron: st(RES_IRON), shot: st(RES_SHOT) };
}

function sideText(world, pl) {
  const s = side(world, pl.p);
  const kind = pl.kind.padEnd(4);
  let t = `P${pl.p} ${kind} ${String(s.workers).padStart(3)}w ${String(s.armed).padStart(2)}a ${s.archers}k ` +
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
