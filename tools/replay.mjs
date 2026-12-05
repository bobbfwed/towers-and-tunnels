// Replays a match record in Node and prints what happened (0.1.01; the owner: "Add a log that tracks
// recent activities and events so I can debug issues with you"). This is how the owner's reports are
// reproduced: the page saves a match record, the tool replays it exactly (the rules are
// deterministic) and prints the event log with reasons in plain words, each worker's scroll as text,
// and the final checksum.
//
// Usage: node tools/replay.mjs <record.json> [--until=TICK] [--worker=ID] [--player=N] [--quiet]
//   --worker  a worker's slot number or its handle (as the log prints them)
//   --player  only events of that player
//   --quiet   no event lines (the scrolls and the checksum only)
//
// The match record (written by the page's "Save match record"; format in
// .claude/briefs/m9-rules-contract.md, "The match record"):
//   { format: 'towers-and-tunnels-match', version: 1, game: '0.1.01',
//     match: { seed, size, economy: true },   the options buildMatchWorld was given
//     rules: { ... },                         world.rules as the match ran (all of it)
//     ticks: N,                               the tick it was saved at
//     checksum: C,                            stateChecksum(world) at that tick (optional)
//     commands: [ { tick, command } ... ] }   world.commandLog: every accepted command of every
//                                             player, the bot's and the match's own included

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildMatchWorld } from '../src/match.js';
import { applyCommand } from '../src/sim/commands.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { eventsSince } from '../src/sim/roster.js';
import { workerHandle } from '../src/sim/workers.js';
import { DIRECTIVES } from '../src/sim/directive-table.js';
import {
  TICKS_PER_SECOND, RESOURCES, HAND_WEAPONS, ATTACK_TARGETS, TOOLS, BUILDINGS, ENGINES, AMMUNITION,
  DEFENCES, PIECES, REPAIR_GROUPS, REINFORCE_WHAT, MATERIALS, LIMIT_TICKS, LIMIT_TILES, MAX_STEPS, W_NONE,
  EV_UNLOAD, EV_JOB, EV_PIECE_DAMAGED, EV_PIECE_FELL, EV_PIECE_BROKE, EV_PIECE_REBUILT,
  EV_ENGINE_READY, EV_ENGINE_FIRED, EV_ENGINE_GONE, EV_KEEP_HELD, EV_KEEP_TAKEN, EV_STEP_END,
  EV_WORKER_MADE, EV_ARCHER_FELLED,
} from '../src/sim/constants.js';

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'keep going'];
const SLOPES = ['', 'down', 'level', 'up'];

/** A step [directive, a, b, c, limitKind, limit] in words. */
export function stepText(step) {
  const row = DIRECTIVES[step[0]];
  if (!row) return `unknown step ${JSON.stringify(step)}`;
  const parts = [row.name];
  row.args.forEach((arg, k) => {
    const v = step[1 + k];
    let t;
    switch (arg.kind) {
      case 'direction': case 'heading': t = COMPASS[v]; break;
      case 'flag': t = v ? arg.name : ''; break;
      case 'resource': t = RESOURCES[v] ? RESOURCES[v].name : v; break;
      case 'slope': t = SLOPES[v]; break;
      case 'material': t = v > 0 ? `until ${MATERIALS[v].name}` : ''; break;
      case 'step': t = `from step ${v + 1}`; break;
      case 'count': t = arg.name === 'times' ? (v === 0 ? 'for ever' : `${v} times`) : (v === 0 ? '' : `${v} ${arg.name}`); break;
      case 'place': t = v ? 'here' : 'at a store'; break;
      case 'building': t = BUILDINGS[v].name; break;
      case 'tool': t = TOOLS[v].name; break;
      case 'defence': t = PIECES[DEFENCES[v]].name; break;
      case 'repair': t = `${REPAIR_GROUPS[v]} first`; break;
      case 'weapon': t = HAND_WEAPONS[v].name; break;
      case 'target': t = ATTACK_TARGETS[v]; break;
      case 'reinforce': t = REINFORCE_WHAT[v]; break;
      case 'engine': t = ENGINES[v].name; break;
      case 'ammo': t = AMMUNITION[v].name; break;
      case 'degrees': t = `${v} degrees`; break;
      case 'strength': t = `strength ${v}`; break;
      default: t = String(v);
    }
    if (t) parts.push(t);
  });
  if (step[4] === LIMIT_TICKS) parts.push(`${(step[5] / TICKS_PER_SECOND).toFixed(1).replace(/\.0$/, '')} s`);
  if (step[4] === LIMIT_TILES) parts.push(`${step[5]} tiles`);
  return parts.join(', ');
}

const clock = (tick) => {
  const s = tick / TICKS_PER_SECOND, m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
};

/** One event record (from eventsSince) as a line of plain words. */
export function eventLine(e) {
  let who = `P${e.player}`;
  if (e.worker >= 0) who += ` worker ${e.slot} (handle ${e.worker})`;
  if (e.scroll >= 0) who += `, scroll ${e.scroll}`;
  if (e.step >= 0) who += ` ${['main', 'when stuck', 'when complete'][e.list]} step ${e.step + 1}`;
  let what = e.kindText;
  switch (e.kind) {
    case EV_STEP_END: what += DIRECTIVES[e.a] ? ` (${DIRECTIVES[e.a].name})` : ''; break;
    case EV_UNLOAD: what += `: ${e.b} ${RESOURCES[e.a] ? RESOURCES[e.a].name : ''}`; break;
    case EV_JOB: what += `: scroll ${e.a} -> ${e.b}`; break;
    case EV_PIECE_DAMAGED: what += `: ${PIECES[e.b].name}, below ${e.a + 1} quarter(s) of its health`; break;
    case EV_PIECE_FELL: case EV_PIECE_BROKE: case EV_PIECE_REBUILT: what += `: ${PIECES[e.b] ? PIECES[e.b].name : ''} (piece ${e.a})`; break;
    case EV_ENGINE_READY: case EV_ENGINE_FIRED: case EV_ENGINE_GONE: what += `: ${ENGINES[e.b] ? ENGINES[e.b].name : ''} (weapon ${e.a})`; break;
    case EV_KEEP_HELD: case EV_KEEP_TAKEN: case EV_ARCHER_FELLED: what += ` (castle ${e.a})`; break;
    case EV_WORKER_MADE: what += e.a ? ' (free, from the keep)' : ` (bought for ${e.b} food)`; break;
    default:
  }
  if (e.whyText) what += `: ${e.whyText}`;
  return `tick ${String(e.tick).padStart(6)} (${clock(e.tick)})  ${who}: ${what} at (${e.x}, ${e.y})`;
}

/**
 * Replays `record` (see above). options: { until (tick; default record.ticks), worker (slot or
 * handle), player, onLine(text) }. Returns { world, checksum, lines, matches (true/false/null: the
 * record's checksum agreed, did not, or there was none to compare) }.
 */
export function replayRecord(record, options = {}) {
  if (!record || record.format !== 'towers-and-tunnels-match') throw new Error('not a match record');
  const until = options.until ?? record.ticks;
  const out = options.onLine || (() => {});
  const lines = [];
  const say = (t) => { lines.push(t); out(t); };
  const world = buildMatchWorld(record.match);
  world.rules = { ...world.rules, ...record.rules };
  if (record.rules && record.rules.startStock) world.rules.startStock = record.rules.startStock.slice();
  world.recording = false;
  const log = record.commands || [];
  const wantWorker = options.worker ?? null, wantPlayer = options.player ?? null;
  const evs = [];
  let seen = 0, k = 0, refused = 0;
  const flush = () => {
    seen = eventsSince(world, seen, evs);
    for (const e of evs) {
      if (wantPlayer !== null && e.player !== wantPlayer) continue;
      if (wantWorker !== null && e.slot !== wantWorker && e.worker !== wantWorker) continue;
      say(eventLine(e));
    }
  };
  for (;;) {
    while (k < log.length && log[k].tick <= world.tick) {
      if (log[k].tick === world.tick && !applyCommand(world, log[k].command)) refused++;
      k++;
    }
    flush();
    if (world.tick >= until) break;
    stepWorld(world);
  }
  flush();
  // Each live worker's scroll, as text.
  say('');
  say(`At tick ${world.tick} (${clock(world.tick)}):`);
  const ws = world.workers;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    if (wantPlayer !== null && ws.owner[i] !== wantPlayer) continue;
    const h = workerHandle(world, i);
    if (wantWorker !== null && i !== wantWorker && h !== wantWorker) continue;
    const s = ws.scroll[i];
    const rec = s >= 0 ? world.scrolls[s] : null;
    say(`  P${ws.owner[i]} worker ${i} (handle ${h}) at (${ws.x[i]}, ${ws.y[i]}, ${ws.z[i]}): ` +
      (rec ? `scroll ${rec.id} "${rec.name}", ${['main', 'when stuck', 'when complete'][ws.list[i]]} step ${ws.step[i] + 1}${ws.homeWhy[i] ? `, walking home (${ws.homeWhy[i]})` : ''}${ws.inKeep[i] ? ', in its keep' : ''}` : 'no scroll'));
    if (rec) {
      for (let list = 0; list < 3; list++) {
        const n = rec.len[list];
        if (n === 0) continue;
        const steps = [];
        for (let q = 0; q < n; q++) steps.push(`${q + 1}. ${stepText(Array.from(rec.steps.subarray((list * MAX_STEPS + q) * 6, (list * MAX_STEPS + q) * 6 + 6)))}`);
        say(`      ${['main', 'when stuck', 'when complete'][list]}: ${steps.join('; ')}`);
      }
    }
  }
  const checksum = stateChecksum(world);
  const matches = record.checksum !== undefined && until === record.ticks ? checksum === record.checksum : null;
  say(`commands: ${log.length} (${refused} refused on replay); final checksum ${checksum}` +
    (matches === null ? '' : matches ? ' (matches the record)' : ` (the record says ${record.checksum}: DIFFERENT)`));
  return { world, checksum, lines, matches };
}

/** A match record of `world` (built by buildMatchWorld(match) with recording on), as saved. */
export function matchRecord(world, match, game = '') {
  return {
    format: 'towers-and-tunnels-match', version: 1, game,
    match: { ...match },
    rules: { ...world.rules, startStock: world.rules.startStock ? world.rules.startStock.slice() : undefined },
    ticks: world.tick, checksum: stateChecksum(world),
    commands: world.commandLog.map((e) => ({ tick: e.tick, command: e.command })),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.log('Usage: node tools/replay.mjs <record.json> [--until=TICK] [--worker=ID] [--player=N] [--quiet]');
    process.exit(1);
  }
  const opt = (name) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? Number(a.split('=')[1]) : null; };
  const record = JSON.parse(readFileSync(file, 'utf8'));
  const quiet = args.includes('--quiet');
  const options = { worker: opt('worker'), player: opt('player') };
  if (opt('until') !== null) options.until = opt('until');
  const res = replayRecord(record, { ...options, onLine: (t) => { if (!quiet || !t.startsWith('tick ')) console.log(t); } });
  process.exit(res.matches === false ? 2 : 0);
}
