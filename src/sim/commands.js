// Players' actions. applyCommand is the ONLY way a player or a bot changes anything: it
// validates the command and returns true (done) or false (refused, nothing changed). Commands
// are plain objects that survive JSON.stringify, so a match is a seed plus a list of commands:
// when world.recording is true, every accepted command is appended to world.commandLog as
// { tick, command } (tick: world.tick when it was applied, that is before the next stepWorld),
// and replayCommands steps a fresh world through such a log.
//
// The commands (p: player 0..7; workers: an array of worker handles, see workerHandle):
//   { t: 'createScroll', p, scroll }      new id left in world.lastScrollId
//   { t: 'editScroll', p, id, scroll }
//   { t: 'deleteScroll', p, id }
//   { t: 'assign', p, workers, id }        they walk home, then start its rounds (id -1: no
//                                          scroll: home, then a job by demand or the gate, or wait)
//   { t: 'gate', p, id }                   the scroll workers with no job take (-1: none)
//   { t: 'want', p, id, n }                the wanted number on a named scroll, 0..999 (-1: not managed)
//   { t: 'quick', p, workers, order }      order 'halt' | 'resume' | 'turn' | 'home'
//   { t: 'blast', x, y, z, radius }        the development tool
// scroll = { name, colour, custom, main, stuck, done }, each list an array of steps
// [directive, a, b, c, limitKind, limit] (directive-table.js). Handles that are dead, stale or
// not the player's are skipped silently; a command that is malformed is refused whole.
// Milestone 5a: a beaten player's commands are refused, and once the match is over (world.over)
// all are, except the blast, which comes from no player.
// Commands may create objects (they are not part of the per-tick stepping).

import {
  MAX_PLAYERS, MAX_SCROLLS, MAX_CUSTOM_SCROLLS, ASSIGN_MAX, BLAST_RADIUS_MAX, LEVELS, W_NONE,
  WANT_UNMANAGED, WANT_MAX,
} from './constants.js';
import {
  checkScrollDef, findScroll, countScrolls, addScroll, writeScroll, removeScroll,
} from './scrolls.js';
import { workerFromHandle } from './workers.js';
import {
  assignScroll, refreshFollower, orderHalt, orderResume, orderTurn, orderHome,
} from './directives.js';
import { blast } from './blast.js';
import { stepWorld } from './step.js';
import { playerBeaten } from './conquest.js';

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const validPlayer = (p) => isInt(p) && p >= 0 && p < MAX_PLAYERS;

/** Validates and applies one command. Returns true if it was accepted. */
export function applyCommand(world, command) {
  if (command === null || typeof command !== 'object') return false;
  const fn = HANDLERS[command.t];
  if (typeof fn !== 'function' || !Object.prototype.hasOwnProperty.call(HANDLERS, command.t)) return false;
  // Milestone 5a: a beaten player's commands are refused, and once the match is over every
  // command is, except one from nobody (the development blast has no player).
  if (!FROM_NOBODY[command.t] && (world.over !== null || (validPlayer(command.p) && playerBeaten(world, command.p)))) return false;
  // A copy taken first, so the log holds the command exactly as it was applied.
  const copy = world.recording ? JSON.parse(JSON.stringify(command)) : null;
  if (!fn(world, command)) return false;
  if (copy !== null) world.commandLog.push({ tick: world.tick, command: copy });
  return true;
}

/** The live workers of player p named by `handles`, as slots; null if the list is malformed. */
function ownWorkers(world, p, handles) {
  if (!Array.isArray(handles) || handles.length > ASSIGN_MAX) return null;
  const out = [];
  for (const h of handles) {
    if (!isInt(h)) return null;
    const i = workerFromHandle(world, h);
    if (i >= 0 && world.workers.owner[i] === p && !out.includes(i)) out.push(i);
  }
  return out;
}

/** May player p have one more scroll of this kind (custom or named)? */
function roomFor(world, p, custom) {
  return countScrolls(world, p, custom) < (custom ? MAX_CUSTOM_SCROLLS : MAX_SCROLLS);
}

const HANDLERS = {
  createScroll(world, c) {
    if (!validPlayer(c.p)) return false;
    const clean = checkScrollDef(c.scroll);
    if (clean === null || !roomFor(world, c.p, clean.custom)) return false;
    const slot = addScroll(world, c.p, clean);
    world.lastScrollId = world.scrolls[slot].id;
    return true;
  },

  editScroll(world, c) {
    if (!validPlayer(c.p) || !isInt(c.id)) return false;
    const slot = findScroll(world, c.p, c.id);
    if (slot < 0) return false;
    const clean = checkScrollDef(c.scroll);
    if (clean === null) return false;
    const rec = world.scrolls[slot];
    if (clean.custom !== rec.custom && !roomFor(world, c.p, clean.custom)) return false;
    writeScroll(rec, clean);
    const ws = world.workers;
    for (let i = 0; i < ws.count; i++) {
      if (ws.state[i] !== W_NONE && ws.scroll[i] === slot) refreshFollower(world, i);
    }
    return true;
  },

  deleteScroll(world, c) {
    if (!validPlayer(c.p) || !isInt(c.id)) return false;
    const slot = findScroll(world, c.p, c.id);
    if (slot < 0) return false;
    const ws = world.workers;
    // Its followers are left with no scroll: they go home and wait (assignScroll with -1; the
    // last of them would remove a custom scroll, which is going anyway).
    for (let i = 0; i < ws.count; i++) {
      if (ws.state[i] !== W_NONE && ws.scroll[i] === slot) assignScroll(world, i, -1);
    }
    removeScroll(world, slot);
    return true;
  },

  assign(world, c) {
    if (!validPlayer(c.p) || !isInt(c.id)) return false;
    let slot = -1;
    if (c.id !== -1) {
      slot = findScroll(world, c.p, c.id);
      if (slot < 0) return false;
    }
    const list = ownWorkers(world, c.p, c.workers);
    if (list === null) return false;
    for (const i of list) assignScroll(world, i, slot);
    return true;
  },

  gate(world, c) {
    if (!validPlayer(c.p) || !isInt(c.id)) return false;
    if (c.id !== -1 && findScroll(world, c.p, c.id) < 0) return false;
    world.gateScroll[c.p] = c.id;
    return true;
  },

  // Jobs and rounds: the wanted number of workers on a named scroll (-1: not managed). Workers
  // waiting at home look for a job on every tick, so they are placed on the next tick.
  want(world, c) {
    if (!validPlayer(c.p) || !isInt(c.id) || !isInt(c.n)) return false;
    if (c.n < WANT_UNMANAGED || c.n > WANT_MAX) return false;
    const slot = findScroll(world, c.p, c.id);
    if (slot < 0 || world.scrolls[slot].custom) return false;
    world.scrolls[slot].want = c.n;
    return true;
  },

  quick(world, c) {
    if (!validPlayer(c.p)) return false;
    const order = ORDERS[c.order];
    if (typeof order !== 'function' || !Object.prototype.hasOwnProperty.call(ORDERS, c.order)) return false;
    const list = ownWorkers(world, c.p, c.workers);
    if (list === null) return false;
    for (const i of list) order(world, i);
    return true;
  },

  blast(world, c) {
    const { x, y, z, radius } = c;
    if (!isInt(x) || !isInt(y) || !isInt(z) || !isInt(radius)) return false;
    if (x < 0 || y < 0 || x >= world.width || y >= world.height || z < 0 || z >= LEVELS) return false;
    if (radius < 1 || radius > BLAST_RADIUS_MAX) return false;
    blast(world, x, y, z, radius);
    return true;
  },
};

const ORDERS = { halt: orderHalt, resume: orderResume, turn: orderTurn, home: orderHome };
// Commands that come from no player: still accepted from beaten players' pages and after the end.
const FROM_NOBODY = { blast: true };

/**
 * Steps `world` (a fresh world, built the same way as the recorded one: same seed, same rules)
 * up to tick `untilTick`, applying each logged command when the world reaches its tick (before
 * the step that follows). Returns the world.
 */
export function replayCommands(world, log, untilTick) {
  let k = 0;
  while (true) {
    while (k < log.length && log[k].tick <= world.tick) {
      if (log[k].tick === world.tick) applyCommand(world, log[k].command);
      k++;
    }
    if (world.tick >= untilTick) break;
    stepWorld(world);
  }
  return world;
}
