// The directives a step can hold, as data. The interface builds its palette and option chips
// from this table, and validation of a scroll (scrolls.js) is one loop over it. What each
// directive does is one function per row in directives.js, found by the row's `key`.
// Adding a directive: add a row here (with the next id) and its function there.
//
// A step is [directive, a, b, c, limitKind, limit]: `args` names what a, b and c mean (unused
// ones must be 0), `limits` lists the limit kinds the step may carry (LIMIT_NONE, LIMIT_TICKS,
// LIMIT_TILES), and `limitRequired` says it must carry one. `limitsOffered` (0.1.01) lists the kinds
// the editor offers for a new or edited step: the owner decided that "walking/travel/digging
// distance should all be in tiles, not in time", so Move and Dig offer no limit or tiles only; the
// rules still accept a time limit on them (`limits`) for scrolls written before and for the bot.
// Collect offers no limit only (the owner: "it should always collect until full"). `limitDefault`
// ({ kind, value }) is the limit the editor gives a new step: Move 10 tiles, Wait 10 seconds (as the
// editor did), Guard here 60 seconds (the owner's patrol: out to the post, a minute there, home,
// where shares apply, and out again; no limit stays possible), none for the rest. `endless` marks
// the steps that do not end by themselves (Guard here, Fight, Wait, Shoot from the keep): their
// workers are checked for a change of job every JOB_CHECK_TICKS (directives.js, jobCheck).
//
// Argument kinds, so the interface knows which chips to show:
//   'direction' 0..7 (DIR_N clockwise), 'heading' 0..8 (the 8 directions, or DIR_KEEP: keep the
//   way it faces; Move only), 'flag' 0 or 1, 'resource' an index in RESOURCES,
//   'slope' DIG_DOWN, DIG_LEVEL or DIG_UP, 'material' a material id (0: none),
//   'step' an earlier step of the same list (0 to the step's own index - 1), 'count' a number,
//   'place' DROP_AT_STORE (0) or DROP_HERE (1, a pile on the ground),
//   'building' an index in BUILDINGS, 'tool' an index in TOOLS,
//   'defence' an index in DEFENCES (DEFENCE_PALISADE, DEFENCE_STONE_WALL),
//   'repair' what Rebuild damage mends first (REPAIR_DOOR, REPAIR_WALLS, REPAIR_TOWERS, REPAIR_KEEP),
//   'weapon' an index in HAND_WEAPONS that can be made (WEAPON_SPEAR, WEAPON_SWORD: not 0, bare hands),
//   'target' what Attack goes for (ATTACK_DOOR, ATTACK_WALLS, ATTACK_KEEP, ATTACK_HUTS, ATTACK_ANY,
//     ATTACK_ENGINES),
//   'reinforce' what Reinforce castle reinforces (REINFORCE_PIECES, REINFORCE_GROUND),
//   'engine' an index in ENGINES, 'ammo' an index in AMMUNITION,
//   'degrees' -22..22 (left of the direction is negative), 'strength' 1..100.

import {
  MATERIALS, RESOURCES, BUILDINGS, TOOLS, DIG_DOWN, DIG_UP, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, LIMIT_TICKS_MAX,
  LIMIT_TILES_MAX, REPEAT_TIMES_MAX, TICKS_PER_SECOND, DEFENCES, REPAIR_GROUPS, HAND_WEAPONS, ATTACK_TARGETS,
  ENGINES, AMMUNITION, AIM_DEGREES_MAX, STRENGTH_MIN, STRENGTH_MAX, REINFORCE_WHAT, DIR_KEEP,
} from './constants.js';

export const D_MOVE = 0, D_HOME = 1, D_WAIT = 2, D_COLLECT = 3, D_DIG = 4, D_TAKE = 5, D_DROP = 6,
  D_REPEAT = 7, D_BUILD = 8, D_SMELT = 9, D_MAKE_TOOL = 10, D_DEFEND = 11, D_REINFORCE = 12,
  D_REBUILD = 13, D_MOAT = 14, D_MAKE_WEAPON = 15, D_FIGHT = 16, D_GUARD = 17, D_ATTACK = 18,
  D_ASSEMBLE = 19, D_MAKE_AMMO = 20, D_SUPPLY = 21, D_ORDERS = 22, D_FIRE = 23, D_KEEP_ARCHER = 24;
export const DROP_AT_STORE = 0, DROP_HERE = 1;

const ARG_DIRECTION = { name: 'direction', kind: 'direction', min: 0, max: 7 };
const ARG_RESOURCE = { name: 'resource', kind: 'resource', min: 0, max: RESOURCES.length - 1 };

export const DIRECTIVES = [
  {
    // Jobs and rounds: the direction may also be DIR_KEEP (8), "keep going" (argument kind
    // 'heading': the 8 compass directions and keep going).
    id: D_MOVE, key: 'move', name: 'Move', category: 'move',
    args: [{ name: 'direction', kind: 'heading', min: 0, max: DIR_KEEP }, { name: 'follow path', kind: 'flag', min: 0, max: 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES], limitRequired: false,
    limitsOffered: [LIMIT_NONE, LIMIT_TILES], limitDefault: { kind: LIMIT_TILES, value: 10 },
  },
  {
    id: D_HOME, key: 'home', name: 'Go home', category: 'move',
    args: [], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_WAIT, key: 'wait', name: 'Wait', category: 'move',
    args: [], limits: [LIMIT_TICKS], limitRequired: true,
    limitDefault: { kind: LIMIT_TICKS, value: 10 * TICKS_PER_SECOND }, endless: true,
  },
  {
    // 0.1.01: Collect fills the load; with nothing left in its area the round ends (directives.js).
    id: D_COLLECT, key: 'collect', name: 'Collect', category: 'gather',
    args: [ARG_RESOURCE], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
    limitsOffered: [LIMIT_NONE],
  },
  {
    id: D_DIG, key: 'dig', name: 'Dig', category: 'dig',
    args: [
      ARG_DIRECTION,
      { name: 'slope', kind: 'slope', min: DIG_DOWN, max: DIG_UP },
      { name: 'until found', kind: 'material', min: 0, max: MATERIALS.length - 1 },
    ],
    limits: [LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES], limitRequired: false,
    limitsOffered: [LIMIT_NONE, LIMIT_TILES],
  },
  {
    id: D_TAKE, key: 'take', name: 'Take', category: 'carry',
    args: [ARG_RESOURCE], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_DROP, key: 'drop', name: 'Drop', category: 'carry',
    args: [{ name: 'where', kind: 'place', min: DROP_AT_STORE, max: DROP_HERE }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_REPEAT, key: 'repeat', name: 'Repeat', category: 'flow',
    args: [
      { name: 'first step', kind: 'step', min: 0, max: 0 }, // max: the step's own index - 1
      { name: 'times', kind: 'count', min: 0, max: REPEAT_TIMES_MAX },  // 0 = for ever
    ],
    limits: [LIMIT_NONE], limitRequired: false,
  },
  {
    id: D_BUILD, key: 'build', name: 'Build', category: 'build',
    args: [{ name: 'building', kind: 'building', min: 0, max: BUILDINGS.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_SMELT, key: 'smelt', name: 'Smelt iron', category: 'craft',
    args: [], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_MAKE_TOOL, key: 'tool', name: 'Make tool', category: 'craft',
    args: [{ name: 'tool', kind: 'tool', min: 0, max: TOOLS.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  // Milestone 4: castles.
  {
    id: D_DEFEND, key: 'defence', name: 'Build defence', category: 'build',
    args: [{ name: 'defence', kind: 'defence', min: 0, max: DEFENCES.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_REINFORCE, key: 'reinforce', name: 'Reinforce castle', category: 'build',
    args: [{ name: 'what', kind: 'reinforce', min: 0, max: REINFORCE_WHAT.length - 1 }], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_REBUILD, key: 'rebuild', name: 'Rebuild damage', category: 'build',
    args: [{ name: 'mend first', kind: 'repair', min: 0, max: REPAIR_GROUPS.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_MOAT, key: 'moat', name: 'Dig moat', category: 'dig',
    args: [], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  // Milestone 5a: fighting.
  {
    id: D_MAKE_WEAPON, key: 'weapon', name: 'Make weapon', category: 'craft',
    args: [{ name: 'weapon', kind: 'weapon', min: 1, max: HAND_WEAPONS.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_FIGHT, key: 'fight', name: 'Fight', category: 'fight',
    args: [], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false, endless: true,
  },
  {
    id: D_GUARD, key: 'guard', name: 'Guard here', category: 'fight',
    args: [], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
    limitDefault: { kind: LIMIT_TICKS, value: 60 * TICKS_PER_SECOND }, endless: true,
  },
  {
    id: D_ATTACK, key: 'attack', name: 'Attack', category: 'fight',
    args: [{ name: 'what', kind: 'target', min: 0, max: ATTACK_TARGETS.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  // Milestone 5b: siege weapons.
  {
    id: D_ASSEMBLE, key: 'assemble', name: 'Assemble siege weapon', category: 'siege',
    args: [{ name: 'weapon', kind: 'engine', min: 0, max: ENGINES.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_MAKE_AMMO, key: 'ammo', name: 'Make ammunition', category: 'craft',
    args: [{ name: 'ammunition', kind: 'ammo', min: 0, max: AMMUNITION.length - 1 }],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_SUPPLY, key: 'supply', name: 'Supply weapon', category: 'siege',
    args: [], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_ORDERS, key: 'orders', name: 'Carry orders', category: 'siege',
    args: [
      ARG_DIRECTION,
      { name: 'degrees', kind: 'degrees', min: -AIM_DEGREES_MAX, max: AIM_DEGREES_MAX },
      { name: 'strength', kind: 'strength', min: STRENGTH_MIN, max: STRENGTH_MAX },
    ],
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  {
    id: D_FIRE, key: 'fire', name: 'Fire siege weapon', category: 'siege',
    args: [{ name: 'shots', kind: 'count', min: 0, max: REPEAT_TIMES_MAX }],  // 0: while there is ammunition
    limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false,
  },
  // 0.1.01: keep archers (archers.js). The worker walks home, goes into its own keep and stays
  // there, shooting from the windows, until a time limit, a quick order, a new scroll or a change
  // of job by shares brings it out at the home tile.
  {
    id: D_KEEP_ARCHER, key: 'keeparcher', name: 'Shoot from the keep', category: 'fight',
    args: [], limits: [LIMIT_NONE, LIMIT_TICKS], limitRequired: false, endless: true,
  },
];
// Every directive but Move and Dig offers exactly the limits it allows. (Dig moat does not move
// the worker, so it keeps its time limit.)
for (const row of DIRECTIVES) {
  if (!row.limitsOffered) row.limitsOffered = row.limits.slice();
  if (!row.limitDefault) row.limitDefault = { kind: LIMIT_NONE, value: 0 };
  row.endless = row.endless === true;
}

/** Allowed range of a limit, by kind. */
export const LIMIT_RANGES = [
  { min: 0, max: 0 },                     // LIMIT_NONE: the limit must be 0
  { min: 1, max: LIMIT_TICKS_MAX },       // LIMIT_TICKS
  { min: 1, max: LIMIT_TILES_MAX },       // LIMIT_TILES
];

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

/**
 * Checks one step at position `index` of its list. Returns true if it is valid: a known
 * directive, every argument in range, unused arguments 0, an allowed limit kind with a limit in
 * range, and for Repeat a first step that comes before it.
 */
export function validStep(step, index) {
  if (!Array.isArray(step) || step.length !== 6) return false;
  for (let k = 0; k < 6; k++) if (!isInt(step[k])) return false;
  const row = DIRECTIVES[step[0]];
  if (!row || step[0] < 0) return false;
  for (let k = 0; k < 3; k++) {
    const v = step[1 + k];
    const arg = row.args[k];
    if (!arg) { if (v !== 0) return false; continue; }
    const max = arg.kind === 'step' ? index - 1 : arg.max;
    if (v < arg.min || v > max) return false;
  }
  const kind = step[4], limit = step[5];
  if (!row.limits.includes(kind)) return false;
  const range = LIMIT_RANGES[kind];
  return limit >= range.min && limit <= range.max;
}
