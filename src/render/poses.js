// What a worker's body does, by what it is doing (the owner, after the first play of 0.1: "all of
// the tasks need animations"). Pure: no WebGL, so it is tested in Node.
//
// figures.js asks workerPose() once a frame for each worker in view and writes the answer into
// one byte of the worker's record; the figure's vertex shader turns that pose into limb angles
// with a little arithmetic (figures.js, FIGURE_VS). Walking, digging, falling, drowning and
// fighting have their own smoothed weights as before; these poses are for everything else.
//
// The phase of a step decides: walking to it (the walking gait, no pose), working (the worker has
// an action under way: the rules' ws.action, which says exactly what it does, such as cutting a
// tree or handing stone to a site), or standing on the step without an action (waiting, guarding,
// serving a weapon as crew). So there are two tables:
//   - ACTION_POSES: per action of the rules, the pose while it is under way (a gathering action
//     looks at what it gathers from: an axe at a tree, a sickle at a crop, a pick at a boulder);
//   - DIRECTIVE_POSES: per directive key, { work, stand }: `work` for an action with no entry of
//     its own, `stand` for standing on that step. A new directive is one line here; one missing
//     falls back to DEFAULT_POSES (a test checks that every directive of the rules has a line).

import { OBJ_PINE, OBJ_LEAF_TREE, OBJ_STUMP, OBJ_BOULDER, OBJ_CROP, OBJ_BUSH, OBJ_PILE } from '../sim/constants.js';
import {
  ACT_NONE, ACT_GATHER, ACT_GATHER_CELL, ACT_TAKE, ACT_DROP, ACT_TAKE_PILE, ACT_DROP_HERE, ACT_UNLOAD, ACT_BUILD,
  ACT_FOUND, ACT_SMELT, ACT_MAKE_TOOL, ACT_DEFEND, ACT_REINFORCE, ACT_REPAIR, ACT_RUIN, ACT_MOAT, ACT_MAKE_WEAPON,
  ACT_ASSEMBLE, ACT_FOUND_ENGINE, ACT_MAKE_AMMO, ACT_SUPPLY, ACT_ORDERS, ACT_PACK, ACT_UNLOAD_HOME, ACT_ROUND_WAIT,
} from '../sim/workers.js';

// The poses the figure shader knows (one byte in the record). 0 is none: the body as walking,
// digging and fighting leave it.
export const POSE_NONE = 0;
export const POSE_CHOP = 1;     // an axe swung at a tree, from the shoulder, across
export const POSE_PICK = 2;     // a pick at a boulder or a wall: over the head and down
export const POSE_CUT = 3;      // bent low, cutting at a crop or a bush
export const POSE_BEND = 4;     // bending down and up: taking, dropping, unloading
export const POSE_HAMMER = 5;   // one arm hammering, the other holding: building, mending
export const POSE_KNEEL = 6;    // kneeling, pounding the ground: packing rock, a moat's edge
export const POSE_CRAFT = 7;    // hammering at a bench, with a spark on each blow
export const POSE_LOAD = 8;     // lifting a load up into something: supplying a weapon
export const POSE_PULL = 9;     // leaning back, pulling: a crew at its weapon
export const POSE_HANDOVER = 10; // an arm held out: a runner handing over its orders
export const POSE_IDLE = 11;    // a small shift of weight from foot to foot: waiting
export const POSE_GUARD = 12;   // standing ready, weapon up, looking about now and then
export const POSE_SHOVEL = 13;  // a spade driven in and thrown back: digging a moat
export const POSE_COUNT = 14;

/** Words for each pose (for the tests and the statistics). */
export const POSE_NAMES = ['none', 'chop', 'pick', 'cut', 'bend', 'hammer', 'kneel', 'craft', 'load', 'pull', 'handover', 'idle', 'guard', 'shovel'];

// Gathering from an object: by what the object is. A pile is picked up (bend).
export const GATHER_POSES = {
  [OBJ_PINE]: POSE_CHOP, [OBJ_LEAF_TREE]: POSE_CHOP, [OBJ_STUMP]: POSE_CHOP, [OBJ_BOULDER]: POSE_PICK,
  [OBJ_CROP]: POSE_CUT, [OBJ_BUSH]: POSE_CUT, [OBJ_PILE]: POSE_BEND,
};

/** The pose while each action of the rules is under way. */
export const ACTION_POSES = {
  [ACT_GATHER]: POSE_CHOP, // (by the object gathered from: GATHER_POSES)
  [ACT_GATHER_CELL]: POSE_PICK,
  [ACT_TAKE]: POSE_BEND, [ACT_DROP]: POSE_BEND, [ACT_TAKE_PILE]: POSE_BEND, [ACT_DROP_HERE]: POSE_BEND,
  [ACT_UNLOAD]: POSE_BEND, [ACT_UNLOAD_HOME]: POSE_BEND,
  [ACT_BUILD]: POSE_HAMMER, [ACT_FOUND]: POSE_HAMMER, [ACT_DEFEND]: POSE_HAMMER, [ACT_REINFORCE]: POSE_HAMMER,
  [ACT_REPAIR]: POSE_HAMMER, [ACT_RUIN]: POSE_HAMMER, [ACT_ASSEMBLE]: POSE_HAMMER, [ACT_FOUND_ENGINE]: POSE_HAMMER,
  [ACT_PACK]: POSE_KNEEL, [ACT_MOAT]: POSE_SHOVEL,
  [ACT_SMELT]: POSE_CRAFT, [ACT_MAKE_TOOL]: POSE_CRAFT, [ACT_MAKE_WEAPON]: POSE_CRAFT, [ACT_MAKE_AMMO]: POSE_CRAFT,
  [ACT_SUPPLY]: POSE_LOAD, [ACT_ORDERS]: POSE_HANDOVER,
  [ACT_ROUND_WAIT]: POSE_IDLE,
  // (Striking a piece, a hut or a weapon is drawn as fighting: figures.js.)
};

/** Per directive key: the pose for an action with no entry above (work) and for standing on it. */
export const DIRECTIVE_POSES = {
  move: { work: POSE_NONE, stand: POSE_IDLE },
  home: { work: POSE_BEND, stand: POSE_IDLE },
  wait: { work: POSE_IDLE, stand: POSE_IDLE },
  collect: { work: POSE_PICK, stand: POSE_IDLE },
  dig: { work: POSE_PICK, stand: POSE_NONE },
  take: { work: POSE_BEND, stand: POSE_IDLE },
  drop: { work: POSE_BEND, stand: POSE_IDLE },
  repeat: { work: POSE_NONE, stand: POSE_IDLE },
  build: { work: POSE_HAMMER, stand: POSE_IDLE },
  smelt: { work: POSE_CRAFT, stand: POSE_IDLE },
  tool: { work: POSE_CRAFT, stand: POSE_IDLE },
  defence: { work: POSE_HAMMER, stand: POSE_IDLE },
  reinforce: { work: POSE_HAMMER, stand: POSE_IDLE },
  rebuild: { work: POSE_HAMMER, stand: POSE_IDLE },
  moat: { work: POSE_SHOVEL, stand: POSE_IDLE },
  weapon: { work: POSE_CRAFT, stand: POSE_IDLE },
  fight: { work: POSE_NONE, stand: POSE_GUARD },
  guard: { work: POSE_NONE, stand: POSE_GUARD },
  attack: { work: POSE_NONE, stand: POSE_GUARD },
  assemble: { work: POSE_HAMMER, stand: POSE_IDLE },
  ammo: { work: POSE_CRAFT, stand: POSE_IDLE },
  supply: { work: POSE_LOAD, stand: POSE_IDLE },
  orders: { work: POSE_HANDOVER, stand: POSE_IDLE },
  fire: { work: POSE_PULL, stand: POSE_PULL },
  keeparcher: { work: POSE_GUARD, stand: POSE_GUARD },
};
/** For a directive the table above does not know yet: plain standing and working. */
export const DEFAULT_POSES = { work: POSE_HAMMER, stand: POSE_IDLE };

/** The poses of directive key `key`, or the default. */
export function directivePoses(key) {
  return DIRECTIVE_POSES[key] || DEFAULT_POSES;
}

/**
 * The pose of a worker. action: its ws.action; objType: the type of the object the action is
 * aimed at (for gathering; 0 if none); key: its current step's directive key ('' for none);
 * moving: it is walking now; crew: it serves a ready siege weapon. Cheap: a few lookups.
 */
export function workerPose(action, objType, key, moving, crew) {
  if (action !== ACT_NONE) {
    if (action === ACT_GATHER) return GATHER_POSES[objType] || POSE_CHOP;
    const p = ACTION_POSES[action];
    return p !== undefined ? p : directivePoses(key).work;
  }
  if (moving) return POSE_NONE;
  if (crew) return POSE_PULL;
  return key ? directivePoses(key).stand : POSE_NONE;
}
