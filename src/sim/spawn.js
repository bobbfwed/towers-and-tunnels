// New workers come out of the castle gates (PLAN 4.2), when world.rules switch it on: every
// rules.spawnTicks ticks, each castle whose owner has fewer than rules.workerCap live workers
// lets one out at its gate tile, facing away from the keep. It follows the gate scroll
// (world.gateScroll[owner]) if there is one, otherwise it is idle. Food will pay for this in
// milestone 3. Called by stepWorld after the workers have been stepped.

import { W_NONE, DIR_E } from './constants.js';
import { spawnWorker } from './workers.js';
import { findScroll } from './scrolls.js';
import { assignScroll, compassDir } from './directives.js';

export function spawnFromGates(world) {
  const cap = world.rules.workerCap;
  const castles = world.castles;
  for (let k = 0; k < castles.length; k++) {
    const c = castles[k];
    const ws = world.workers; // read afresh: a spawn may have grown the arrays
    let alive = 0;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === c.owner) alive++;
    if (alive >= cap) continue;
    const i = spawnWorker(world, c.owner, c.gateX, c.gateY, compassDir(c.x, c.y, c.gateX, c.gateY, DIR_E));
    if (i < 0) continue;
    const id = world.gateScroll[c.owner];
    assignScroll(world, i, id >= 0 ? findScroll(world, c.owner, id) : -1);
  }
}
