// Reads for the interface: the roster counts match a slow recount, the per-step counts, one
// worker's details, and the preview copy of the world.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { W_NONE, MAX_STEPS, LISTS, LIMIT_TILES, LIMIT_TICKS, DIR_E } from '../src/sim/constants.js';
import { D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_DROP, D_REPEAT } from '../src/sim/directive-table.js';
import { generateMap } from '../src/sim/mapgen.js';
import { spawnWorker, workerHandle, SCROLL_RAW, HOME_NONE, HOME_GO_STEP, HOME_RETRY, HOME_GAVE_UP, HOME_ROUND } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import {
  createRoster, fillRoster, scrollStepCounts, createWorkerInfo, workerInfo, cloneForPreview,
} from '../src/sim/roster.js';

/** A busy world: spawning, two scrolls per player, a custom one, halted and raw workers. */
function busyWorld() {
  const w = generateMap({ seed: 3, width: 160, height: 160 });
  w.rules = { spawnTicks: 20, workerCap: 50 };
  for (const p of [0, 1]) {
    const east = p === 0 ? 2 : 6;
    applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Wander', colour: 0, main: [[D_MOVE, east, 1, 0, LIMIT_TILES, 8], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 30], [D_REPEAT, 0, 3, 0, 0, 0]], stuck: [[D_WAIT, 0, 0, 0, LIMIT_TICKS, 15]] } });
    applyCommand(w, { t: 'gate', p, id: w.lastScrollId });
    applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Dig', colour: 1, main: [[D_DIG, east, 1, 0, LIMIT_TILES, 5], [D_COLLECT, 1, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_DROP, 0, 0, 0, 0, 0]] } });
  }
  for (let t = 0; t < 600; t++) {
    stepWorld(w);
    if (t % 100 === 50) {
      const ws = w.workers;
      for (const p of [0, 1]) {
        const mine = [];
        for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === p) mine.push(workerHandle(w, i));
        applyCommand(w, { t: 'assign', p, id: p === 0 ? 2 : 4, workers: mine.filter((_, k) => k % 3 === 0) });
        applyCommand(w, { t: 'quick', p, order: 'halt', workers: mine.filter((_, k) => k % 7 === 1) });
        applyCommand(w, { t: 'assign', p, id: -1, workers: mine.filter((_, k) => k % 11 === 2) });
        applyCommand(w, { t: 'createScroll', p, scroll: { name: '', colour: 5, custom: true, main: [[D_MOVE, 4, 0, 0, 0, 0]] } });
        applyCommand(w, { t: 'assign', p, id: w.lastScrollId, workers: mine.filter((_, k) => k % 13 === 3) });
      }
    }
  }
  spawnWorker(w, 0, 30, 30, DIR_E); // a raw walker of the old kind
  for (let t = 0; t < 300; t++) stepWorld(w);
  return w;
}

test('the roster counts match a slow recount, and filling it again creates nothing new', () => {
  const w = busyWorld();
  const ws = w.workers;
  const roster = createRoster();
  for (const p of [0, 1]) {
    fillRoster(w, p, roster);
    const followers = new Array(w.scrolls.length).fill(0), stuck = new Array(w.scrolls.length).fill(0);
    let idle = 0, homeward = 0, halted = 0, onCustom = 0, stuckTotal = 0, raw = 0, workers = 0;
    for (let i = 0; i < ws.count; i++) {
      if (ws.state[i] === W_NONE || ws.owner[i] !== p) continue;
      workers++;
      if (ws.scroll[i] >= 0) {
        followers[ws.scroll[i]]++;
        if (ws.stuckTimer[i] > 0) stuck[ws.scroll[i]]++;
        if (w.scrolls[ws.scroll[i]].custom) onCustom++;
      }
      if (ws.scroll[i] === SCROLL_RAW) raw++;
      if (ws.stuckTimer[i] > 0) stuckTotal++;
      if (ws.idle[i]) idle++;
      if (ws.homeward[i]) homeward++;
      if (ws.halted[i]) halted++;
    }
    assert.equal(roster.slots, w.scrolls.length);
    assert.deepEqual([...roster.followers.subarray(0, roster.slots)], followers);
    assert.deepEqual([...roster.stuck.subarray(0, roster.slots)], stuck);
    assert.deepEqual(
      [roster.idle, roster.homeward, roster.halted, roster.onCustom, roster.stuckTotal, roster.raw, roster.workers],
      [idle, homeward, halted, onCustom, stuckTotal, raw, workers]);
    assert.ok(workers > 20 && halted > 0 && onCustom > 0, `a busy roster (${workers}, ${halted}, ${onCustom})`);
    for (let s = 0; s < w.scrolls.length; s++) {
      if (w.scrolls[s] && w.scrolls[s].owner === p) assert.equal(roster.followers[s], w.scrolls[s].followers);
    }
  }
  assert.ok(roster.raw === 0 || roster.raw === 1);
  const arrays = roster.followers;
  fillRoster(w, 0, roster);
  assert.equal(roster.followers, arrays, 'the same arrays are reused');
  const before = stateChecksum(w);
  fillRoster(w, 1, roster);
  assert.equal(stateChecksum(w), before, 'pure reads');
});

test('scrollStepCounts counts the followers on each step of each list', () => {
  const w = busyWorld();
  const ws = w.workers;
  const out = new Int32Array(LISTS * MAX_STEPS);
  let total = 0;
  for (let s = 0; s < w.scrolls.length; s++) {
    if (!w.scrolls[s]) continue;
    scrollStepCounts(w, s, out);
    const slow = new Array(LISTS * MAX_STEPS).fill(0);
    for (let i = 0; i < ws.count; i++) {
      // Jobs and rounds: walking home (for any reason but a Go home step) is on no step.
      if (ws.state[i] === W_NONE || ws.scroll[i] !== s || ws.idle[i] || ws.homeward[i]) continue;
      if (ws.homeWhy[i] !== HOME_NONE && ws.homeWhy[i] !== HOME_GO_STEP) continue;
      slow[ws.list[i] * MAX_STEPS + ws.step[i]]++;
    }
    assert.deepEqual([...out], slow, `slot ${s}`);
    total += slow.reduce((a, b) => a + b, 0);
  }
  assert.ok(total > 20);
});

test('workerInfo tells what one worker is doing', () => {
  const w = busyWorld();
  const ws = w.workers;
  const info = createWorkerInfo();
  let seen = 0;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) { assert.equal(workerInfo(w, i, info), null); continue; }
    assert.equal(workerInfo(w, i, info), info);
    assert.equal(info.handle, workerHandle(w, i));
    assert.equal(info.scrollId, ws.scroll[i] >= 0 ? w.scrolls[ws.scroll[i]].id : -1);
    assert.equal(info.list, ws.list[i]);
    assert.equal(info.step, ws.step[i]);
    assert.equal(info.loadAmount, ws.loadAmount[i]);
    assert.equal(info.stuck, ws.stuckTimer[i] > 0);
    assert.equal(info.idle, ws.idle[i] === 1);
    assert.equal(info.halted, ws.halted[i] === 1);
    assert.equal(info.pacing, ws.pacing[i] !== 0);
    assert.equal(info.raw, ws.scroll[i] === SCROLL_RAW);
    assert.equal(info.homeWhy, ws.homeWhy[i]);
    assert.equal(info.walkingHome, ws.homeWhy[i] !== HOME_NONE && ws.homeWhy[i] !== HOME_RETRY);
    assert.equal(info.trailLength, ws.trailLen[i]);
    seen++;
  }
  assert.ok(seen > 40);
});

test('cloneForPreview: no workers, no spawning, no recording, and nothing done there reaches the world', () => {
  const w = busyWorld();
  w.recording = true;
  applyCommand(w, { t: 'gate', p: 0, id: 1 });
  const before = stateChecksum(w);
  const copy = cloneForPreview(w);
  assert.equal(copy.workers.alive, 0);
  assert.equal(copy.workers.count, 0);
  assert.equal(copy.rules.workerCap, 0);
  assert.equal(copy.recording, false);
  assert.equal(copy.commandLog.length, 0);
  assert.equal(copy.scrolls.filter(Boolean).length, w.scrolls.filter(Boolean).length, 'the scrolls are there');
  // A ghost worker walks a scroll in the copy.
  const c = copy.castles[0];
  const ghost = spawnWorker(copy, 0, c.gateX, c.gateY, DIR_E);
  assert.ok(applyCommand(copy, { t: 'createScroll', p: 0, scroll: { name: '', colour: 0, custom: true, main: [[D_DIG, DIR_E, 1, 0, LIMIT_TILES, 4], [D_MOVE, DIR_E, 0, 0, 0, 0]] } }));
  assert.ok(applyCommand(copy, { t: 'assign', p: 0, id: copy.lastScrollId, workers: [workerHandle(copy, ghost)] }));
  const path = [];
  let home = false;
  for (let t = 0; t < 400; t++) { stepWorld(copy); path.push(copy.workers.x[ghost]); if (copy.workers.homeWhy[ghost] === HOME_ROUND) home = true; }
  assert.ok(Math.max(...path) >= c.gateX + 3, 'the ghost dug its way east');
  // 0.1.01: blocked at the end of its ramp, its last Move is over (not failed): the round ends and
  // it walks home (it gave the round up until 0.1.01, and paced before that).
  assert.ok(home, 'then, blocked at the end of its ramp, its round ends');
  assert.ok(HOME_GAVE_UP > 0);
  assert.equal(copy.workers.alive, 1, 'and nothing spawned');
  assert.equal(stateChecksum(w), before, 'the real world is untouched');
});
