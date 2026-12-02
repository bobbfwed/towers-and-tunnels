// New workers come out of the castle gates (PLAN 4.2), when world.rules switch it on: every
// rules.spawnTicks ticks, each castle whose owner has fewer than rules.workerCap live workers
// (milestone 4: below its own cap, the rules' cap raised by the stone its keep was given; see
// workerCapOf in pieces.js) lets one out at its gate tile, facing away from the keep. It follows the gate scroll
// (world.gateScroll[owner]) if there is one, otherwise it goes home and waits (it is let out
// at home, so it waits at once). With rules.workerFood above 0, a worker costs that much food
// from its owner's stock: with too little food, none comes out. Called by stepWorld after the
// workers have been stepped.

import { W_NONE, DIR_E, RES_FOOD, RESOURCES } from './constants.js';
import { spawnWorker } from './workers.js';
import { findScroll } from './scrolls.js';
import { assignScroll, compassDir } from './directives.js';
import { workerCapOf } from './pieces.js';
import { castleBeaten } from './conquest.js';

export function spawnFromGates(world) {
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) {
    const c = castles[k];
    // A beaten castle lets out no more workers (milestone 5a).
    if (castleBeaten(c)) continue;
    const cap = workerCapOf(world, c);
    const ws = world.workers; // read afresh: a spawn may have grown the arrays
    let alive = 0;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === c.owner) alive++;
    if (alive >= cap) continue;
    const food = world.rules.workerFood | 0;
    const store = c.owner * RESOURCES.length + RES_FOOD;
    if (food > 0 && world.stock[store] < food) continue;
    const i = spawnWorker(world, c.owner, c.gateX, c.gateY, compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E));
    if (i < 0) continue;
    if (food > 0) world.stock[store] -= food;
    const id = world.gateScroll[c.owner];
    assignScroll(world, i, id >= 0 ? findScroll(world, c.owner, id) : -1);
  }
}
