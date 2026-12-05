// The scroll editor's model, kept apart from the DOM so it can be tested in Node (PLAN 4.4).
//
// A model is a scroll being written: { name, colour, custom, lists: [main, stuck, done] }, each
// list an array of steps [directive, a, b, c, limitKind, limit] exactly as the rules store them.
// Everything about a step's options comes from the DIRECTIVES table (src/sim/directive-table.js):
// which options a directive has, their kinds and ranges, which limits it may carry. Nothing
// here is written per directive, so a directive added to the table appears in the editor by
// itself. The check that decides whether a scroll can be saved is the rules' own
// checkScrollDef, so the editor and the rules cannot disagree; the sentences that say what is
// wrong with a step are worked out from the same table.
//
// Also here: seconds and ticks, a step in plain words, and the compass turned with the camera.

import {
  RESOURCES, MATERIALS, BUILDINGS, TOOLS, PIECES, DEFENCES, REPAIR_GROUPS, LISTS, MAX_STEPS, NAME_MAX, SCROLL_COLOURS, TICKS_PER_SECOND,
  LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, LIMIT_TICKS_MAX, LIMIT_TILES_MAX, DIG_LEVEL, STEP_SIZE,
  HAND_WEAPONS, ATTACK_TARGETS, ENGINES, AMMUNITION, REINFORCE_WHAT, STRENGTH_START, DIR_KEEP,
} from '../sim/constants.js';
import { DIRECTIVES, LIMIT_RANGES, DROP_HERE, DROP_AT_STORE, D_MOVE, D_HOME, D_REPEAT, D_ORDERS } from '../sim/directive-table.js';
import { checkScrollDef, stepBase } from '../sim/scrolls.js';

export const DIR_NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const SLOPE_NAMES = ['', 'down', 'level', 'up'];
export const LIST_NAMES = ['The way out and the work', 'When stuck', 'When complete'];
/** Move's "direction" DIR_KEEP (8): the worker keeps the way it faces. */
export const KEEP_GOING = 'keep going';
// Jobs and rounds (PLAN section 2): what the rules do at the end of every list, in plain words.
export const ROUND_WORDS = 'then walks home the way it came, unloads, and starts again';
export const NOT_NEEDED = 'not needed: the round ends at the castle and starts again by itself';
export const NEVER_HOME = 'walks on for ever: this round never ends, so the worker never comes home';
export const GO_HOME_HINT = 'walk home, unload, and carry on with the list';
export const RUNNER_NOTE = 'carried again every round, until its job is changed';
export const LIST_KEYS = ['main', 'stuck', 'done'];
/** The categories of the table, in the order the palette shows them. */
export const CATEGORIES = ['move', 'gather', 'dig', 'carry', 'build', 'craft', 'fight', 'siege', 'flow'];
export const CATEGORY_NAMES = { move: 'Move', gather: 'Gather', dig: 'Dig', carry: 'Carry', build: 'Build', craft: 'Craft', fight: 'Fight', siege: 'Siege', flow: 'Flow' };
/** A list may be made longer than the rules allow, so the check can say so; never longer than this. */
export const EDIT_STEPS_MAX = MAX_STEPS + 4;

// Starting values of a new step's options, by kind (the table gives the ranges). A direction
// starts as the one pointing up the screen (ctx.up), so "Move" first means "away from me".
const ARG_DEFAULTS = {
  direction: 0, heading: 0, flag: 0, resource: 0, slope: DIG_LEVEL, material: 0, step: 0, count: 0, place: 0, building: 0, tool: 0, defence: 0, repair: 0,
  // Milestone 5: a spear, the door, a catapult, plain shot, straight on, half strength, the castle's pieces.
  weapon: 1, target: 0, engine: 0, ammo: 0, degrees: 0, strength: STRENGTH_START, reinforce: 0,
};
// Starting value of a limit when one is switched on: 10 seconds, 10 tiles.
export const LIMIT_DEFAULTS = [0, 10 * TICKS_PER_SECOND, 10];
// Jobs and rounds: a new Move walks for a time, as the owner writes a job ("move NE for 4
// seconds"); without one it only turns, or as the last step walks for ever. (Only used when the
// rules' table gives no limitDefault: since 0.1.01 a new Move walks a number of tiles.)
export const MOVE_SECONDS = 4;

// --- Which limits the editor offers, and a new step's limit (0.1.01) ---
// The owner: "walking/travel/digging distance should all be in tiles, not in time". The rules'
// table says per directive which limits the editor offers (limitsOffered) and what a new step
// starts with (limitDefault). Until every copy of the table has them, this one place stands in
// for them: Move and Dig offer no limit or tiles. (Remove TILES_ONLY once the fields are there
// for good.)
const TILES_ONLY = { move: true, dig: true };

/** The limit kinds the editor offers for directive row `row` (the rules may accept more). */
export function offeredLimits(row) {
  if (!row) return [LIMIT_NONE];
  if (Array.isArray(row.limitsOffered)) return row.limitsOffered;
  if (TILES_ONLY[row.key]) return row.limits.filter((k) => k !== LIMIT_TICKS);
  return row.limits;
}

/**
 * The limit a new step of directive row `row` starts with: [kind, value]. The table's
 * limitDefault when it has one; else what the editor always did (a required limit at its
 * starting value; Move for MOVE_SECONDS).
 */
export function newStepLimit(row) {
  const ld = row.limitDefault;
  if (ld && (ld.kind !== LIMIT_NONE || !row.limitRequired) && row.limits.includes(ld.kind)) return [ld.kind, ld.kind === LIMIT_NONE ? 0 : ld.value];
  if (row.limitRequired) { const kind = row.limits.find((x) => x !== LIMIT_NONE); return [kind, LIMIT_DEFAULTS[kind]]; }
  if (row.id === D_MOVE) return TILES_ONLY.move && row.limits.includes(LIMIT_TILES) ? [LIMIT_TILES, LIMIT_DEFAULTS[LIMIT_TILES]] : [LIMIT_TICKS, MOVE_SECONDS * TICKS_PER_SECOND];
  return [LIMIT_NONE, 0];
}

// ---------------------------------------------------------------------------------------------
// Seconds and ticks
// ---------------------------------------------------------------------------------------------

/** Seconds (as typed) to ticks, rounded, within the range a time limit allows. */
export function secondsToTicks(s) {
  const t = Math.round(Number(s) * TICKS_PER_SECOND);
  if (!Number.isFinite(t)) return LIMIT_RANGES[LIMIT_TICKS].min;
  return Math.max(LIMIT_RANGES[LIMIT_TICKS].min, Math.min(LIMIT_TICKS_MAX, t));
}

/** Ticks to seconds (a number). */
export function ticksToSeconds(t) {
  return t / TICKS_PER_SECOND;
}

/** Ticks as short text in seconds: 200 -> "10", 30 -> "1.5", 1 -> "0.05"; over a minute "2 min 5". */
export function secondsText(t) {
  const s = Math.round(ticksToSeconds(t) * 100) / 100;
  if (s >= 120) {
    const m = Math.floor(s / 60), r = Math.round(s - m * 60);
    return r ? `${m} min ${r}` : `${m} min`;
  }
  return String(s);
}

// ---------------------------------------------------------------------------------------------
// Steps in words
// ---------------------------------------------------------------------------------------------

/** One option of a step in words, by its kind: [text, joined with a space (true) or a comma]. */
export function argWords(arg, v) {
  switch (arg.kind) {
    case 'direction': return [DIR_NAMES[v] ?? '?', true];
    case 'heading': return v === DIR_KEEP ? [KEEP_GOING, false] : [DIR_NAMES[v] ?? '?', true];
    case 'flag': return [v ? arg.name : '', false];
    case 'resource': return [RESOURCES[v] ? RESOURCES[v].name : '?', true];
    case 'slope': return [SLOPE_NAMES[v] || '?', true];
    case 'material': return [v ? `until ${MATERIALS[v] ? MATERIALS[v].name : '?'}` : '', false];
    case 'step': return [`from step ${v + 1}`, true];
    // Fire siege weapon counts shots ("10 shots"; 0: as long as there is ammunition).
    case 'count': return arg.name === 'shots' ? [v ? `${v} ${v === 1 ? 'shot' : 'shots'}` : 'while there is ammunition', false] : [v ? `${v} times` : 'for ever', false];
    case 'place': return [v === DROP_HERE ? 'here' : 'at store', true];
    case 'building': return [BUILDINGS[v] ? BUILDINGS[v].name : '?', true];
    case 'tool': return [TOOLS[v] ? TOOLS[v].name : '?', true];
    case 'defence': return [defenceName(v), true];
    case 'repair': return [REPAIR_GROUPS[v] ? `${REPAIR_GROUPS[v]} first` : '?', false];
    // Milestone 5.
    case 'weapon': return [HAND_WEAPONS[v] ? HAND_WEAPONS[v].name : '?', true];
    case 'target': return [ATTACK_TARGETS[v] || '?', true];
    case 'engine': return [ENGINES[v] ? ENGINES[v].name : '?', true];
    case 'ammo': return [AMMUNITION[v] ? AMMUNITION[v].name : '?', true];
    case 'degrees': return [degreesText(v), false];
    case 'strength': return [`strength ${v}`, false];
    case 'reinforce': return [v ? 'ground' : '', false];
    default: return [String(v), false];
  }
}

/** Degrees left or right of a direction: "5° right", "12° left", "0°". */
export function degreesText(v) {
  return v === 0 ? '0°' : `${Math.abs(v)}° ${v < 0 ? 'left' : 'right'}`;
}

/** Reinforce castle's choice v (REINFORCE_*), as a capitalised name. */
export function reinforceName(v) {
  return REINFORCE_WHAT[v] === 'ground' ? 'Ground round the keep' : REINFORCE_WHAT[v] === 'castle' ? 'Castle pieces' : '?';
}

// Directives whose words are not "name, options" (by key): the whole text before the limit.
// Carry orders reads as the order it carries; Assemble names the weapon; Reinforce castle names
// what it reinforces.
const WORDS = {
  orders: (s) => `Carry orders: ${DIR_NAMES[s[1]] ?? '?'}, ${degreesText(s[2])}, strength ${s[3]}`,
  assemble: (s) => `Assemble ${ENGINES[s[1]] ? ENGINES[s[1]].name : 'siege weapon'}`,
  reinforce: (s) => (s[1] ? 'Reinforce ground' : 'Reinforce castle'),
};

/** The name of Build defence's choice v: "palisade segment", "stone wall segment". */
export function defenceName(v) {
  const kind = DEFENCES[v];
  return kind !== undefined && PIECES[kind] ? PIECES[kind].name : '?';
}

/** What Build defence's choice v costs, in words: "5 wood". */
export function defenceCost(v) {
  const kind = DEFENCES[v];
  if (kind === undefined || !PIECES[kind]) return '';
  return `${PIECES[kind].cost} ${RESOURCES[PIECES[kind].material].name}`;
}

/** What Rebuild damage's choice v mends first, as a capitalised word: "Door", "Walls". */
export function repairName(v) {
  const g = REPAIR_GROUPS[v];
  return g ? g[0].toUpperCase() + g.slice(1) : '?';
}

/** A limit in words: "10 s", "12 tiles", or '' for none. */
export function limitWords(kind, limit) {
  if (kind === LIMIT_TICKS) { const s = secondsText(limit); return s.includes('min') ? s : `${s} s`; }
  if (kind === LIMIT_TILES) return `${limit} ${limit === 1 ? 'tile' : 'tiles'}`;
  return '';
}

/**
 * A step in short plain words, built from the table: "Move NE, follow path", "Collect wood",
 * "Dig E down, until iron ore, 12 tiles", "Repeat from step 1, for ever", "Wait, 5 s".
 */
export function stepWords(step) {
  const row = DIRECTIVES[step[0]];
  if (!row) return 'Unknown step';
  if (WORDS[row.key]) {
    const lim = limitWords(step[4], step[5]);
    const text = WORDS[row.key](step);
    return lim ? `${text}, ${lim}` : text;
  }
  let head = row.name;
  const tail = [];
  row.args.forEach((arg, k) => {
    const [text, spaced] = argWords(arg, step[1 + k]);
    if (!text) return;
    // A name that ends in the option's own name takes its value instead: Make tool + axe = Make axe.
    if (spaced && tail.length === 0 && head.endsWith(` ${arg.name}`)) head = `${head.slice(0, -arg.name.length)}${text}`;
    else if (spaced && tail.length === 0) head += ` ${text}`; else tail.push(text);
  });
  const lim = limitWords(step[4], step[5]);
  if (lim) tail.push(lim);
  return tail.length ? `${head}, ${tail.join(', ')}` : head;
}

// ---------------------------------------------------------------------------------------------
// The compass turned with the camera
// ---------------------------------------------------------------------------------------------

/**
 * Where map direction d (0 = N, clockwise) points on the screen when the camera's heading is
 * `turn` (radians; 0 looks north, a quarter turn looks east): radians clockwise from "up".
 */
export function screenAngle(d, turn) {
  let a = (d * (Math.PI / 4) - turn) % (2 * Math.PI);
  if (a <= -Math.PI) a += 2 * Math.PI;
  else if (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

/** The map direction that points up the screen (nearest of the 8) for camera heading `turn`. */
export function upDir(turn) {
  const k = Math.round(turn / (Math.PI / 4));
  return ((k % 8) + 8) % 8;
}

// ---------------------------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------------------------

/** A new, empty model. */
export function createModel({ name = '', colour = 0, custom = false } = {}) {
  return { name, colour, custom: !!custom, lists: [[], [], []] };
}

/** A model holding a copy of a scroll record from world.scrolls. */
export function modelFromRecord(rec) {
  const m = createModel({ name: rec.name, colour: rec.colour, custom: rec.custom });
  for (let l = 0; l < LISTS; l++) {
    for (let k = 0; k < rec.len[l]; k++) {
      const b = stepBase(l, k);
      m.lists[l].push(Array.from(rec.steps.subarray(b, b + STEP_SIZE)));
    }
  }
  return m;
}

/** A deep copy of a model. */
export function cloneModel(m) {
  return { name: m.name, colour: m.colour, custom: m.custom, lists: m.lists.map((l) => l.map((s) => s.slice())) };
}

/** The scroll as a command carries it ({ name, colour, custom, main, stuck, done }). */
export function toDef(m) {
  return {
    name: m.name, colour: m.colour, custom: m.custom,
    main: m.lists[0].map((s) => s.slice()), stuck: m.lists[1].map((s) => s.slice()), done: m.lists[2].map((s) => s.slice()),
  };
}

/** The highest value option k of a step at `index` may take (a Repeat's "first step" depends on where it is). */
export function argMax(arg, index) {
  return arg.kind === 'step' ? Math.max(0, index - 1) : arg.max;
}

/** A new step for directive d at position `index` of its list. ctx.up: the direction up the screen. */
export function defaultStep(d, index = 0, ctx = {}) {
  const row = DIRECTIVES[d];
  const step = [d, 0, 0, 0, LIMIT_NONE, 0];
  row.args.forEach((arg, k) => {
    let v = (arg.kind === 'direction' || arg.kind === 'heading') && ctx.up !== undefined ? ctx.up : ARG_DEFAULTS[arg.kind] ?? arg.min;
    v = Math.max(arg.min, Math.min(argMax(arg, index), v));
    step[1 + k] = v;
  });
  const [kind, value] = newStepLimit(row);
  step[4] = kind; step[5] = value;
  return step;
}

/** Shifts every "step" option in `list` through map(old index) -> new index. */
function remapSteps(list, map) {
  for (const s of list) {
    const row = DIRECTIVES[s[0]];
    if (!row) continue;
    row.args.forEach((arg, k) => { if (arg.kind === 'step') s[1 + k] = map(s[1 + k]); });
  }
}

/**
 * Puts `step` into list l at position `at` (the end if left out). Repeats that pointed at a step
 * from `at` on keep pointing at the same step. Returns the position, or -1 if the list is full.
 */
export function insertStep(m, l, step, at = m.lists[l].length) {
  const list = m.lists[l];
  if (list.length >= EDIT_STEPS_MAX) return -1;
  at = Math.max(0, Math.min(list.length, at));
  remapSteps(list, (v) => (v >= at ? v + 1 : v));
  list.splice(at, 0, step.slice());
  return at;
}

/** Adds a new step of directive d to list l (at the end, or at `at`). Returns its position or -1. */
export function addStep(m, l, d, at = m.lists[l].length, ctx = {}) {
  at = Math.max(0, Math.min(m.lists[l].length, at));
  return insertStep(m, l, defaultStep(d, at, ctx), at);
}

/**
 * Takes step k out of list l. Repeats pointing past it keep their step; one pointing at the
 * removed step points at the step that took its place (the check marks it if that is no longer
 * before the Repeat).
 */
export function removeStep(m, l, k) {
  const list = m.lists[l];
  if (k < 0 || k >= list.length) return false;
  list.splice(k, 1);
  remapSteps(list, (v) => (v > k ? v - 1 : v));
  return true;
}

/**
 * Moves step `from` of list l so that it ends up at position `to`. Every Repeat keeps pointing
 * at the same step it pointed at (also a Repeat that is itself moved); where that step is no
 * longer before the Repeat, the check marks the Repeat as invalid.
 */
export function moveStep(m, l, from, to) {
  const list = m.lists[l];
  if (from < 0 || from >= list.length) return false;
  to = Math.max(0, Math.min(list.length - 1, to));
  if (from === to) return true;
  const order = list.map((_, k) => k);
  order.splice(to, 0, order.splice(from, 1)[0]);
  const where = new Int32Array(list.length);
  order.forEach((old, now) => { where[old] = now; });
  const moved = order.map((old) => list[old]);
  list.length = 0;
  list.push(...moved);
  remapSteps(list, (v) => (v >= 0 && v < where.length ? where[v] : v));
  return true;
}

/** Sets option `arg` (0..2) of step k in list l, kept within the table's range. Returns the value set. */
export function setArg(m, l, k, arg, value) {
  const s = m.lists[l][k];
  const a = DIRECTIVES[s[0]] && DIRECTIVES[s[0]].args[arg];
  if (!a) return 0;
  const v = Math.max(a.min, Math.min(argMax(a, k), Math.round(Number(value)) || 0));
  s[1 + arg] = v;
  return v;
}

/**
 * Sets the limit of step k in list l. `kind` must be one the directive allows (else nothing
 * changes); `value` is kept within that kind's range (default: the kind's starting value).
 */
export function setLimit(m, l, k, kind, value) {
  const s = m.lists[l][k];
  const row = DIRECTIVES[s[0]];
  if (!row || !row.limits.includes(kind)) return false;
  const r = LIMIT_RANGES[kind];
  const v = value === undefined ? (s[4] === kind ? s[5] : LIMIT_DEFAULTS[kind]) : Math.round(Number(value)) || 0;
  s[4] = kind;
  s[5] = Math.max(r.min, Math.min(r.max, v));
  return true;
}

// ---------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------

/** What is wrong with a step at position `index`, in a plain sentence; null if nothing. */
export function stepProblem(step, index) {
  const row = DIRECTIVES[step[0]];
  if (!row) return 'This directive does not exist.';
  for (let k = 0; k < 3; k++) {
    const arg = row.args[k], v = step[1 + k];
    if (!arg) { if (v !== 0) return 'This step has an option it should not have.'; continue; }
    if (arg.kind === 'step') {
      if (index === 0) return `${row.name} needs steps before it to go back to.`;
      if (v >= index) return `${row.name} must go back to an earlier step.`;
      if (v < 0) return `${row.name} must go back to a step of this list.`;
      continue;
    }
    if (v < arg.min || v > arg.max) return `The ${arg.name} must be ${arg.min} to ${arg.max}.`;
  }
  const kind = step[4], limit = step[5];
  if (!row.limits.includes(kind)) {
    if (kind === LIMIT_NONE && row.limitRequired) {
      return row.limits.length === 1 && row.limits[0] === LIMIT_TICKS ? `${row.name} needs a time.` : `${row.name} needs a limit.`;
    }
    return `${row.name} cannot have that kind of limit.`;
  }
  const r = LIMIT_RANGES[kind];
  if (limit < r.min || limit > r.max) {
    if (kind === LIMIT_TICKS) return `The time must be ${secondsText(r.min)} s to ${secondsText(LIMIT_TICKS_MAX)}.`;
    if (kind === LIMIT_TILES) return `The distance must be ${r.min} to ${LIMIT_TILES_MAX} tiles.`;
    return 'This limit is out of range.';
  }
  return null;
}

/**
 * Checks a model. Returns { ok, steps: [[sentence or null per step] per list], lists: [sentence or
 * null per list], name: sentence or null, other: sentence or null, count }. `ok` is exactly
 * whether the rules' checkScrollDef accepts the scroll; `count` is how many things are marked.
 */
export function checkModel(m) {
  const steps = m.lists.map((list) => list.map((s, k) => (k >= MAX_STEPS ? `One step too many: a list holds at most ${MAX_STEPS}.` : stepProblem(s, k))));
  const lists = m.lists.map((list) => (list.length > MAX_STEPS ? `At most ${MAX_STEPS} steps in a list; take out ${list.length - MAX_STEPS}.` : null));
  const trimmed = typeof m.name === 'string' ? m.name.trim() : '';
  let name = null;
  if (!m.custom && trimmed.length === 0) name = 'Give the scroll a name.';
  else if (trimmed.length > NAME_MAX) name = `The name is too long: ${NAME_MAX} letters at most.`;
  const ok = checkScrollDef(toDef(m)) !== null;
  let count = (name ? 1 : 0) + lists.filter(Boolean).length;
  for (const l of steps) for (const s of l) if (s) count++;
  let other = null;
  if (!ok && count === 0) { other = 'This scroll cannot be saved.'; count = 1; }
  if (!Number.isInteger(m.colour) || m.colour < 0 || m.colour >= SCROLL_COLOURS) other = other || 'Pick a colour.';
  return { ok, steps, lists, name, other, count };
}

/**
 * Gentle notes on a model's main list under jobs and rounds (they never stop a save): a last step
 * that is not needed because the rules end every round at the castle (Go home, or a Repeat back to
 * the first step), and a list whose round never ends (its last step a Move with no limit, or a
 * Repeat for ever); and on Carry orders, that a runner carries the same orders every round.
 * Returns [note or null per step of the main list].
 */
export function roundNotes(m) {
  const list = m.lists[0], notes = list.map((st) => (st[0] === D_ORDERS ? RUNNER_NOTE : null));
  const n = list.length;
  if (!n) return notes;
  const last = list[n - 1];
  const done = m.lists[2] ? m.lists[2].length : 0;
  if (last[0] === D_HOME) notes[n - 1] = NOT_NEEDED;
  else if (last[0] === D_REPEAT && last[1] === 0) notes[n - 1] = last[2] === 0 ? `${NOT_NEEDED}; as it is, ${NEVER_HOME.replace(/^walks on for ever: /, '')}` : NOT_NEEDED;
  else if (last[0] === D_MOVE && last[4] === LIMIT_NONE && !done) notes[n - 1] = NEVER_HOME;
  return notes;
}

// ---------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------

/**
 * A name for a copy of a scroll called `base` that none of `taken` has: "Woodcutter 2",
 * "Woodcutter 3"..., cut to fit NAME_MAX. A base that already ends in a number counts on from it.
 */
export function copyName(base, taken) {
  const used = new Set(taken.map((n) => n.trim()));
  const mm = /^(.*?)\s+(\d+)$/.exec(base.trim());
  const stem = (mm ? mm[1] : base.trim()) || 'Scroll';
  for (let n = mm ? Number(mm[2]) + 1 : 2; n < 1000; n++) {
    const suffix = ` ${n}`;
    const name = stem.slice(0, NAME_MAX - suffix.length).trimEnd() + suffix;
    if (!used.has(name)) return name;
  }
  return stem.slice(0, NAME_MAX);
}

/** A name for a new scroll none of `taken` has: "New scroll", "New scroll 2"... */
export function newName(taken) {
  return taken.includes('New scroll') ? copyName('New scroll', taken) : 'New scroll';
}

// ---------------------------------------------------------------------------------------------
// The area around a worker (the owner's rule, PLAN section 2)
// ---------------------------------------------------------------------------------------------

// Which steps look over the area around the worker for what they need (the rules' list, in
// src/sim/directives.js: Collect, Drop at a store, Take, Build, Smelt iron, Make tool), by the
// directive's key. A function decides from the step's first option.
// Milestone 4: Reinforce castle and Rebuild damage look for a piece (or a ruin) the same way.
// Milestone 5: Make weapon and Make ammunition look for a store, Fight and Guard here for an
// enemy, Attack for what it attacks, Assemble for a site, Supply, Carry orders and Fire for a weapon.
const LOOKING = {
  collect: true, take: true, build: true, smelt: true, tool: true, drop: (a) => a === DROP_AT_STORE, reinforce: true, rebuild: true,
  weapon: true, fight: true, guard: true, attack: true, assemble: true, ammo: true, supply: true, orders: true, fire: true,
};

/** Does this step look over the area around the worker for what it needs? */
export function stepLooks(step) {
  const row = DIRECTIVES[step[0]];
  const v = row ? LOOKING[row.key] : false;
  return typeof v === 'function' ? v(step[1]) : !!v;
}
