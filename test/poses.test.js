// Every task has a pose (src/render/poses.js), loads have a shape per resource (models.js), the
// "+5" over the door counts the right changes (src/ui/stockfx.js), and a worker whose Collect
// finds nothing walks home with the gave-up mark.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESOURCES, OBJ_PINE, OBJ_BOULDER, OBJ_CROP, LEVELS, DIRT, DIR_E, RES_STONE, LIMIT_TILES } from '../src/sim/constants.js';
import { DIRECTIVES, D_COLLECT, D_MOVE } from '../src/sim/directive-table.js';
import { ACT_NONE, ACT_GATHER, ACT_GATHER_CELL, ACT_UNLOAD_HOME, ACT_BUILD, ACT_SMELT, spawnWorker, workerHandle, HOME_GAVE_UP } from '../src/sim/workers.js';
import * as W from '../src/sim/workers.js';
import { createWorld, finishBulk, addStore } from '../src/sim/world.js';
import { applyCommand } from '../src/sim/commands.js';
import { stepWorld } from '../src/sim/step.js';
import {
  workerPose, DIRECTIVE_POSES, DEFAULT_POSES, ACTION_POSES, POSE_COUNT, POSE_NONE, POSE_CHOP, POSE_PICK, POSE_CUT, POSE_BEND,
  POSE_HAMMER, POSE_CRAFT, POSE_IDLE, POSE_GUARD, POSE_PULL, directivePoses,
} from '../src/render/poses.js';
import { PICK } from '../src/render/models.js';
import { buildFigureMesh } from '../src/render/figure-mesh.js';
import { stockChange } from '../src/ui/stockfx.js';

test('every directive of the rules has its poses; an unknown one falls back, never throws', () => {
  for (const row of DIRECTIVES) {
    assert.ok(row.key in DIRECTIVE_POSES, `no pose for ${row.name} (${row.key})`);
    const p = DIRECTIVE_POSES[row.key];
    assert.ok(p.work >= 0 && p.work < POSE_COUNT && p.stand >= 0 && p.stand < POSE_COUNT, row.key);
  }
  assert.equal(directivePoses('a-step-added-later'), DEFAULT_POSES);
  assert.equal(workerPose(ACT_NONE, 0, 'a-step-added-later', false, false), DEFAULT_POSES.stand);
  assert.equal(workerPose(250, 0, 'a-step-added-later', false, false), DEFAULT_POSES.work, 'an action not in the table');
});

test('every action of the rules has a pose or is drawn as fighting', () => {
  const acts = Object.entries(W).filter(([k]) => k.startsWith('ACT_') && k !== 'ACT_NONE');
  const fighting = new Set([W.ACT_ATTACK, W.ACT_ATTACK_HUT, W.ACT_ATTACK_ENGINE]);
  for (const [name, v] of acts) assert.ok(v in ACTION_POSES || fighting.has(v), `no pose for ${name}`);
});

test('the pose follows what the worker does: by the thing gathered, the work, standing, walking', () => {
  assert.equal(workerPose(ACT_GATHER, OBJ_PINE, 'collect', false, false), POSE_CHOP, 'an axe at a tree');
  assert.equal(workerPose(ACT_GATHER, OBJ_BOULDER, 'collect', false, false), POSE_PICK, 'a pick at a boulder');
  assert.equal(workerPose(ACT_GATHER, OBJ_CROP, 'collect', false, false), POSE_CUT, 'cutting at a crop');
  assert.equal(workerPose(ACT_GATHER_CELL, 0, 'collect', false, false), POSE_PICK, 'a pick at the wall');
  assert.equal(workerPose(ACT_UNLOAD_HOME, 0, '', false, false), POSE_BEND, 'unloading at home');
  assert.equal(workerPose(ACT_BUILD, 0, 'build', false, false), POSE_HAMMER);
  assert.equal(workerPose(ACT_SMELT, 0, 'smelt', false, false), POSE_CRAFT);
  assert.equal(workerPose(ACT_NONE, 0, 'guard', false, false), POSE_GUARD, 'standing guard');
  assert.equal(workerPose(ACT_NONE, 0, 'wait', false, false), POSE_IDLE);
  assert.equal(workerPose(ACT_NONE, 0, 'move', true, false), POSE_NONE, 'walking: the gait, no pose');
  assert.equal(workerPose(ACT_NONE, 0, '', false, true), POSE_PULL, 'a crew at its weapon');
});

test('a load has a shape for every resource, each held clear of the body', () => {
  const loads = PICK.boxes.filter((b) => b.colour === 'load');
  for (let r = 0; r < RESOURCES.length; r++) assert.ok(loads.some((b) => b.load === r), `no load shape for ${RESOURCES[r].name}`);
  assert.ok(RESOURCES.length <= 8, 'the band holds 8 resources at most');
  for (const b of loads) if (b.min) assert.ok(b.min[1] > 0.23, 'in front of the chest');
  const mesh = buildFigureMesh(PICK);
  assert.ok(mesh.triangles < 400, `${mesh.triangles} triangles in what a worker holds`);
});

test('"+5" over the door: a load emptied by the door went into the stock, one filled there came out', () => {
  assert.equal(stockChange(5, 0, true), 5);
  assert.equal(stockChange(0, 2, true), -2);
  assert.equal(stockChange(5, 0, false), 0, 'away from the door: not the stock');
  assert.equal(stockChange(3, 3, true), 0);
});

test('Collect with nothing of it around, out on its round: the worker walks home with the gave-up mark', () => {
  const w = createWorld(48, 16);
  for (let t = 0; t < 48 * 16; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + 11);
  finishBulk(w);
  w.castles.push({ x: 3, y: 8, gateX: 6, gateY: 8, owner: 0 });
  addStore(w, 0, 6, 8);
  const i = spawnWorker(w, 0, 6, 8, DIR_E);
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll: { name: 'Stone', colour: 0, main: [[D_MOVE, DIR_E, 0, 0, LIMIT_TILES, 6], [D_COLLECT, RES_STONE, 0, 0, 0, 0]] } }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, workers: [workerHandle(w, i)], id: w.lastScrollId }));
  let gaveUp = false;
  for (let k = 0; k < 2400 && !gaveUp; k++) { stepWorld(w); if (w.workers.homeWhy[i] === HOME_GAVE_UP) gaveUp = true; }
  assert.ok(gaveUp, 'it gave its round up (the markers show "?" while it walks home: markers.js)');
  assert.equal(w.workers.loadAmount[i], 0, 'empty-handed');
});
