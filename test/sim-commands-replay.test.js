// Determinism and replay: on the generated 160 map with spawning on, a seeded script issues
// dozens of commands over 3,000 ticks (scrolls created, edited, deleted, handed out, gate
// scrolls, quick orders, blasts, and some invalid commands). The live run and replayCommands of
// its log on a fresh world give the same stateChecksum at several ticks, and so do two live runs.
// Milestone 4: the castles' directives (Build defence, Reinforce castle, Rebuild damage, Dig moat)
// are in the random scrolls and in a castle crew per player, and blasts hit the castles' pieces.
// Milestone 5a: soldiers with spears sweep along the road and fight in the middle of the map,
// breakers attack whatever is in their way and then the enemy door, and the random scrolls hold
// Make weapon, Fight, Guard here and Attack. Blasts spare the keeps (a fallen keep ends the match).
// Milestone 5b: each side's engineers assemble a catapult in the middle of the map, suppliers make
// shot and carry it there, gunners crew it, and three runners carry it different orders; the random
// scrolls hold the five new directives, and the random commands leave those crews alone.
// Jobs and rounds (2026-12-04): every scroll is a job done in rounds from the castle, so the starter
// scrolls lose their Go home, Drop and final Repeat (two keep a Go home in the middle, to fetch a
// second load); the gate only gives jobs to workers with none; wanted numbers steer workers between
// jobs (scheduled, and among the random commands).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, W_NONE, W_WALK, IRON_ORE, STONE, SULFUR, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, DOOR,
} from '../src/sim/constants.js';
import {
  D_MOVE, D_HOME, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_DROP, D_REPEAT, D_BUILD, D_SMELT, D_MAKE_TOOL,
  D_DEFEND, D_REINFORCE, D_REBUILD, D_MOAT, D_MAKE_WEAPON, D_FIGHT, D_GUARD, D_ATTACK, D_ASSEMBLE,
  D_MAKE_AMMO, D_SUPPLY, D_ORDERS, D_FIRE,
} from '../src/sim/directive-table.js';
import { WEAPON_SPEAR, WEAPON_HANDS, ATTACK_DOOR, ATTACK_ANY, PIECE_KEEP, PIECE_DOOR, ENGINE_CATAPULT, AMMO_SHOT } from '../src/sim/constants.js';
import { pieceAtCell, P_STANDING, addPiece } from '../src/sim/pieces.js';
import { PIECE_PALISADE } from '../src/sim/constants.js';
import { isSolid } from '../src/sim/world.js';
import { generateMap } from '../src/sim/mapgen.js';
import { workerHandle, spawnWorker } from '../src/sim/workers.js';
import { WORKER_HEALTH, HAND_WEAPONS } from '../src/sim/constants.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { applyCommand, replayCommands } from '../src/sim/commands.js';
import { createRng, rngInt } from '../src/sim/rng.js';
import { compassDir } from '../src/sim/directives.js';
import { OBJ_PINE, OBJ_LEAF_TREE, OBJ_SITE, TOOL_NONE } from '../src/sim/constants.js';

/** The compass direction from castle c's gate to the middle of the trees near it. */
function forestDir(w, c) {
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < w.objects.count; i++) {
    const t = w.objects.type[i];
    if (t !== OBJ_PINE && t !== OBJ_LEAF_TREE) continue;
    const dx = w.objects.x[i] - c.gateX, dy = w.objects.y[i] - c.gateY;
    if (dx * dx + dy * dy < 900) { sx += dx; sy += dy; n++; }
  }
  return compassDir(0, 0, Math.round(sx / n), Math.round(sy / n), 0);
}

const TICKS = 3000;
const CHECKS = [1000, 2000, 3000];

function freshWorld() {
  const w = generateMap({ seed: 7, width: 160, height: 160 });
  // Milestone 3: workers cost food, and the players start with a stock.
  w.rules = { spawnTicks: 40, workerCap: 60, workerFood: 3, startStock: [160, 400, 10, 400, 0, 4, 0, 0] }; // (5b: more wood and stone, for a catapult and shot)
  // 0.1.01: on the new map the scripted soldiers, marching in fixed directions, never meet. Two
  // parties of four spearmen of players 2 and 3 (who have no castle, so their rounds start where
  // they stand) are put on either side of the middle fork of the door-to-door road; the script gives
  // them a Fight job at tick 0, so that fights happen whatever the map. (Part of the set-up, made
  // the same way for the replay.)
  const mid = w.roads.nodes[w.roads.middle];
  for (const [player, dx] of [[2, -2], [3, 2]]) {
    for (let k = 0; k < 4; k++) {
      const i = spawnWorker(w, player, mid.x + dx, mid.y - 1 + (k >> 1), dx < 0 ? 2 : 6);
      w.workers.weapon[i] = WEAPON_SPEAR; w.workers.weaponBlows[i] = HAND_WEAPONS[WEAPON_SPEAR].blows;
    }
  }
  // A palisade of each beside the other party, for the winners to attack once the fight is over.
  for (const [owner, dx] of [[3, -2], [2, 2]]) {
    const px = mid.x + dx, py = mid.y + 3;
    if (addPiece(w, PIECE_PALISADE, owner, px, py, w.top[py * w.width + px] + 1) < 0) throw new Error('palisade');
  }
  return w;
}

/** A random but valid step at position k of a list. */
function randomStep(r, k) {
  const pick = rngInt(r, k > 0 ? 24 : 23);
  const ticks = () => 10 + rngInt(r, 300);
  switch (pick) {
    case 0: {
      const kind = rngInt(r, 3);
      return [D_MOVE, rngInt(r, 8), rngInt(r, 2), 0, kind, kind === LIMIT_TICKS ? ticks() : kind === LIMIT_TILES ? 1 + rngInt(r, 30) : 0];
    }
    case 1: return [D_HOME, 0, 0, 0, 0, 0];
    case 2: return [D_WAIT, 0, 0, 0, LIMIT_TICKS, ticks()];
    case 3: return [D_COLLECT, rngInt(r, 5), 0, 0, rngInt(r, 3) === 0 ? LIMIT_TICKS : LIMIT_NONE, 0].map((v, j, s) => (j === 5 && s[4] ? ticks() : v));
    case 4: return [D_DIG, rngInt(r, 8), 1 + rngInt(r, 3), [0, IRON_ORE, STONE, SULFUR][rngInt(r, 4)], LIMIT_TILES, 1 + rngInt(r, 12)];
    case 5: return [D_TAKE, rngInt(r, 5), 0, 0, 0, 0];
    case 6: return [D_DROP, rngInt(r, 2), 0, 0, 0, 0];
    case 7: return [D_BUILD, rngInt(r, 2), 0, 0, 0, 0];
    case 8: return rngInt(r, 2) ? [D_SMELT, 0, 0, 0, LIMIT_TICKS, ticks()] : [D_SMELT, 0, 0, 0, 0, 0];
    case 9: return [D_MAKE_TOOL, rngInt(r, 2), 0, 0, 0, 0];
    case 10: return [D_DEFEND, rngInt(r, 2), 0, 0, 0, 0];
    case 11: return [D_REINFORCE, rngInt(r, 2), 0, 0, rngInt(r, 2) ? LIMIT_TICKS : 0, 0].map((v, j, st) => (j === 5 && st[4] ? ticks() : v));
    case 12: return [D_REBUILD, rngInt(r, 4), 0, 0, 0, 0];
    case 13: return [D_MOAT, 0, 0, 0, 0, 0];
    // Milestone 5a.
    case 14: return [D_MAKE_WEAPON, 1 + rngInt(r, 2), 0, 0, 0, 0];
    case 15: return [D_FIGHT, 0, 0, 0, rngInt(r, 2) ? LIMIT_TICKS : 0, 0].map((v, j, st) => (j === 5 && st[4] ? ticks() : v));
    case 16: return [D_GUARD, 0, 0, 0, LIMIT_TICKS, ticks()];
    case 17: return [D_ATTACK, rngInt(r, 6), 0, 0, 0, 0];
    // Milestone 5b.
    case 18: return [D_ASSEMBLE, rngInt(r, 2), 0, 0, 0, 0];
    case 19: return [D_MAKE_AMMO, rngInt(r, 2), 0, 0, 0, 0];
    case 20: return [D_SUPPLY, 0, 0, 0, LIMIT_TICKS, ticks()];
    case 21: return [D_ORDERS, rngInt(r, 8), rngInt(r, 45) - 22, 1 + rngInt(r, 100), 0, 0];
    case 22: return [D_FIRE, rngInt(r, 4), 0, 0, LIMIT_TICKS, ticks()];
    default: return [D_REPEAT, rngInt(r, k), rngInt(r, 4), 0, 0, 0];
  }
}

function randomList(r, min, max) {
  const n = min + rngInt(r, max - min + 1);
  const list = [];
  for (let k = 0; k < n; k++) list.push(randomStep(r, k));
  return list;
}

function randomScroll(r) {
  return {
    name: `S${rngInt(r, 1000)}`, colour: rngInt(r, 8), custom: rngInt(r, 4) === 0,
    main: randomList(r, 1, 6), stuck: randomList(r, 0, 2), done: randomList(r, 0, 2),
  };
}

/** Live scroll ids and worker handles of player p, read from the world. */
// (Milestones 5a and 5b: the soldiers', breakers' and siege crews' scrolls, ids 7 to 14, and their
// followers are left out of the random commands, so that the fights at the middle of the map, the
// attack on a door and the catapult happen whatever else the script does.)
const KEPT = (id) => id >= 7 && id <= 14;
function idsOf(w, p) {
  return w.scrolls.filter((s) => s && s.owner === p && !KEPT(s.id)).map((s) => s.id);
}
function handlesOf(w, p, r) {
  const ws = w.workers, out = [];
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== p) continue;
    if (ws.scroll[i] >= 0 && KEPT(w.scrolls[ws.scroll[i]].id)) continue;
    if (rngInt(r, 3) === 0) out.push(workerHandle(w, i));
  }
  return out;
}

/** The seeded script: a command every 50 ticks or so, chosen from the world as it is. */
function runLive() {
  const w = freshWorld();
  w.recording = true;
  const r = createRng(2026);
  const sums = [];
  let accepted = 0, refusedCount = 0, toolSeen = false;
  const fights = { armed: 0, fighting: 0, wounded: 0, deaths: 0 };
  let buildingsSeen = 0;
  const siege = { ready: 0, fired: 0, landed: 0, orders: 0, doorHit: 0, attacks: 0 };
  // A useful start: a wood round and a mining list for each player, on the gate.
  for (const p of [0, 1]) {
    const east = p === 0 ? 2 : 6;
    // (0.1.01: the walk to the wood is 14 tiles; Collect no longer walks on until it notices a tree.)
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Wood', colour: 1, main: [[D_MOVE, forestDir(w, w.castles[p]), 1, 0, LIMIT_TILES, 14], [D_COLLECT, 0, 0, 0, 0, 0]] } }));
    assert.ok(applyCommand(w, { t: 'gate', p, id: w.lastScrollId }));
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Iron', colour: 3, main: [[D_DIG, east, 1, 0, LIMIT_TILES, 6], [D_DIG, east, 2, IRON_ORE, LIMIT_TILES, 25], [D_COLLECT, 2, 0, 0, 0, 0]] } }));
    // Milestone 3: a builder (a storage hut, then a smelter), a smelting crew with tools.
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Builder', colour: 4, main: [[D_TAKE, 0, 0, 0, 0, 0], [D_MOVE, east, 0, 0, LIMIT_TILES, 6], [D_BUILD, 0, 0, 0, 0, 0], [D_HOME, 0, 0, 0, 0, 0], [D_TAKE, 1, 0, 0, 0, 0], [D_MOVE, east, 0, 0, LIMIT_TILES, 6], [D_BUILD, 1, 0, 0, 0, 0]] } }));
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Smith', colour: 5, main: [[D_MAKE_TOOL, 1, 0, 0, 0, 0], [D_MOVE, east, 0, 0, LIMIT_TILES, 6], [D_SMELT, 0, 0, 0, LIMIT_TICKS, 400]] } }));
    // Milestone 4: a castle crew. Stone to the door side of the castle (Reinforce, Rebuild walls),
    // wood into a palisade line along the castle front, and a moat dug along it.
    const west = p === 0 ? 6 : 2, north = p === 0 ? 0 : 4, south = p === 0 ? 4 : 0;
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Mason', colour: 6, main: [[D_TAKE, 1, 0, 0, 0, 0], [D_MOVE, west, 0, 0, LIMIT_TILES, 2], [D_REINFORCE, 0, 0, 0, LIMIT_TICKS, 300], [D_HOME, 0, 0, 0, 0, 0], [D_TAKE, 1, 0, 0, 0, 0], [D_REBUILD, 1, 0, 0, LIMIT_TICKS, 300]] } }));
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Fencer', colour: 7, main: [[D_MAKE_TOOL, 1, 0, 0, LIMIT_TICKS, 40], [D_TAKE, 0, 0, 0, 0, 0], [D_MOVE, north, 0, 0, LIMIT_TILES, 3], [D_MOVE, north, 0, 0, LIMIT_TILES, 1], [D_DEFEND, 0, 0, 0, 0, 0], [D_MOVE, south, 0, 0, LIMIT_TILES, 1], [D_MOAT, 0, 0, 0, LIMIT_TICKS, 200]] } }));
    // Milestone 5a: soldiers with spears sweep along the road toward the other castle, fighting
    // whoever they meet (in the middle of the map); breakers take a spear to the enemy door.
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Soldier', colour: 2, main: [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 40], [D_MOVE, east, 1, 0, LIMIT_TILES, 4], [D_FIGHT, 0, 0, 0, 0, 0], [D_REPEAT, 1, 0, 0, 0, 0]] } }));
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Breaker', colour: 0, main: [[D_MAKE_WEAPON, WEAPON_SPEAR, 0, 0, LIMIT_TICKS, 40], [D_MOVE, east, 1, 0, LIMIT_TILES, 2], [D_ATTACK, ATTACK_ANY, 0, 0, LIMIT_TICKS, 300], [D_ATTACK, ATTACK_DOOR, 0, 0, 0, 0], [D_REPEAT, 1, 0, 0, 0, 0]] } }));
    // Milestone 5b: engineers take wood to the middle of the map and assemble a catapult there,
    // then crew it; suppliers make shot and carry it there; runners (handed out below) carry three
    // different orders to it; gunners crew it. Ids: Engineer 9, Supplier 10, Runner A 11, B 12, C 13,
    // Gunner 14.
    const side = p === 0 ? 2 : 6, slant = p === 0 ? 1 : 5;
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Engineer', colour: 3, main: [[D_TAKE, 0, 0, 0, 0, 0], [D_MOVE, side, 1, 0, LIMIT_TILES, 24], [D_ASSEMBLE, ENGINE_CATAPULT, 0, 0, 0, 0]] } }));
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Supplier', colour: 4, main: [[D_MAKE_AMMO, AMMO_SHOT, 0, 0, LIMIT_TICKS, 60], [D_MOVE, side, 1, 0, LIMIT_TILES, 23], [D_SUPPLY, 0, 0, 0, LIMIT_TICKS, 200]] } }));
    for (const [name, dir, deg, str] of [['Runner A', side, 0, 60], ['Runner B', side, 6, 75], ['Runner C', slant, -10, 90]]) {
      assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name, colour: 5, main: [[D_MOVE, side, 1, 0, LIMIT_TILES, 22], [D_ORDERS, dir, deg, str, LIMIT_TICKS, 300]] } }));
    }
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Gunner', colour: 6, main: [[D_MOVE, side, 1, 0, LIMIT_TILES, 23], [D_FIRE, 0, 0, 0, LIMIT_TICKS, 600]] } }));
  }
  // The two parties at the middle fork (see freshWorld) fight each other.
  for (const p of [2, 3]) {
    assert.ok(applyCommand(w, { t: 'createScroll', p, scroll: { name: 'Party', colour: 2, main: [[D_FIGHT, 0, 0, 0, 0, 0], [D_ATTACK, ATTACK_ANY, 0, 0, LIMIT_TICKS, 400], [D_WAIT, 0, 0, 0, LIMIT_TICKS, 40]] } }));
    const party = [];
    for (let i = 0; i < w.workers.count; i++) if (w.workers.state[i] !== W_NONE && w.workers.owner[i] === p) party.push(workerHandle(w, i));
    assert.ok(applyCommand(w, { t: 'assign', p, id: w.lastScrollId, workers: party }));
  }
  for (let t = 1; t <= TICKS; t++) {
    // The gate gives the castle crews for a while (ids: Wood 1, Iron 2, Builder 3, Smith 4, Mason 5,
    // Fencer 6, Soldier 7, Breaker 8), so new workers do the castle work, then fight, then wood again.
    const gateAt = { 20: 9, 340: 5, 500: 10, 600: 14, 700: 6, 1000: 7, 1300: 8, 1700: 1 }[t];
    // Jobs and rounds: wanted numbers (scroll id, want). Managed jobs take new and jobless workers
    // before the gate does, and workers arriving home move between them.
    const wants = { 1100: [[7, 6], [8, 3]], 1500: [[1, 6], [2, 2]], 2200: [[7, 2], [1, 10]], 2600: [[8, 0], [2, -1]] }[t];
    if (wants) for (const p of [0, 1]) for (const [id, n] of wants) { if (applyCommand(w, { t: 'want', p, id, n })) accepted++; else refusedCount++; }
    // Milestone 5b: a runner with new orders for the catapult, three times, by hand (the first
    // worker of the player on the Wood scroll).
    const runner = { 900: 11, 1400: 12, 1900: 13 }[t];
    if (runner) {
      for (const p of [0, 1]) {
        let h = -1;
        for (let i = 0; i < w.workers.count && h < 0; i++) if (w.workers.state[i] !== W_NONE && w.workers.owner[i] === p && w.workers.scroll[i] >= 0 && w.scrolls[w.workers.scroll[i]].id === 1) h = workerHandle(w, i);
        if (h >= 0 && applyCommand(w, { t: 'assign', p, id: runner, workers: [h] })) accepted++;
      }
    }
    // (A random command may have deleted that scroll: then the gate command is refused.)
    if (gateAt) for (const p of [0, 1]) { if (applyCommand(w, { t: "gate", p, id: gateAt })) accepted++; else refusedCount++; }
    if (t % 500 === 225) {
      // Malformed on purpose: refused and not logged.
      assert.equal(applyCommand(w, { t: 'assign', p: 0, id: 1, workers: 'all' }), false);
      refusedCount++;
    }
    if (t % 50 === 0) {
      const p = rngInt(r, 2);
      const ids = idsOf(w, p);
      const anyId = ids.length ? ids[rngInt(r, ids.length)] : -1;
      let cmd;
      switch (rngInt(r, 11)) {
        case 0: cmd = { t: 'createScroll', p, scroll: randomScroll(r) }; break;
        case 1: cmd = { t: 'editScroll', p, id: anyId, scroll: randomScroll(r) }; break;
        case 2: case 3: cmd = { t: 'assign', p, id: rngInt(r, 5) === 0 ? -1 : anyId, workers: handlesOf(w, p, r) }; break;
        case 4: cmd = { t: 'gate', p, id: rngInt(r, 4) === 0 ? -1 : anyId }; break;
        case 5: cmd = { t: 'quick', p, order: ['halt', 'resume', 'turn', 'home'][rngInt(r, 4)], workers: handlesOf(w, p, r) }; break;
        case 6: { const x = rngInt(r, 160), y = rngInt(r, 160); cmd = { t: 'blast', x, y, z: w.top[y * 160 + x], radius: 1 + rngInt(r, 4) }; break; }
        case 9: { // A blast on a piece of a castle (milestone 4).
          // Milestone 5a: not on a keep, and smaller: a fallen keep beats its castle and ends the
          // match, which would refuse every later command (before 5a, radius 2 to 8 undermined a keep).
          const pc = w.pieces, live = [];
          for (let s = 0; s < pc.count; s++) if (pc.state[s] === P_STANDING && pc.kind[s] !== PIECE_KEEP) live.push(s);
          const s = live[rngInt(r, live.length)];
          cmd = { t: 'blast', x: pc.x[s], y: pc.y[s], z: pc.z[s] + rngInt(r, pc.sz[s]), radius: 2 + rngInt(r, 3) };
          break;
        }
        case 7: cmd = rngInt(r, 3) === 0 ? { t: 'deleteScroll', p, id: anyId } : { t: 'assign', p, id: anyId, workers: handlesOf(w, p, r) }; break;
        case 10: cmd = { t: 'want', p, id: anyId, n: rngInt(r, 10) - 1 }; break; // jobs and rounds (refused for custom scrolls)
        default: cmd = { t: 'createScroll', p, scroll: { ...randomScroll(r), colour: 99 } }; // refused
      }
      if (applyCommand(w, cmd)) accepted++; else refusedCount++;
    }
    const aliveBefore = w.workers.alive;
    stepWorld(w);
    // Whether a tool was ever made (one made early may be worn out by the end).
    if (!toolSeen) for (let i = 0; i < w.workers.count; i++) if (w.workers.state[i] !== W_NONE && w.workers.toolKind[i] !== TOOL_NONE) toolSeen = true;
    // Milestone 5a: weapons held, fights, workers wounded.
    for (let i = 0; i < w.workers.count; i++) {
      if (w.workers.state[i] === W_NONE) continue;
      if (w.workers.weapon[i] !== WEAPON_HANDS) fights.armed++;
      if (w.workers.fight[i] !== 0) fights.fighting++;
      if (w.workers.health[i] < WORKER_HEALTH) fights.wounded++; // (0.1.01: health 40; was < 10 of 10)
    }
    if (w.workers.alive < aliveBefore) fights.deaths += aliveBefore - w.workers.alive;
    // Milestone 5b: weapons standing, shots fired, shots landed within the map.
    for (let e = 0; e < w.engines.count; e++) {
      if (w.engines.state[e] === 2) siege.ready = Math.max(siege.ready, 1);
      if (w.engines.lastTick[e] === w.tick) siege.landed++;
    }
    for (const c of w.castles) if (c.door >= 0 && w.pieces.health[c.door] < w.pieces.full[c.door]) siege.doorHit = 1;
    for (let i = 0; i < w.workers.count; i++) if (w.workers.state[i] !== W_NONE && (w.workers.action[i] === 18 || w.workers.action[i] === 25)) siege.attacks++;
    for (let s = 0; s < w.shots.count; s++) if (w.shots.state[s] !== 0 && w.shots.t[s] === 1) siege.fired++;
    for (let e = 0; e < w.engines.count; e++) if (w.engines.state[e] === 2 && w.engines.setTick[e] === w.tick) siege.orders++;
    if (CHECKS.includes(w.tick)) {
      sums.push(stateChecksum(w));
      // Buildings and sites (milestone 5a: huts can now be attacked away, so counted on the way).
      for (let k = 0; k < w.objects.count; k++) if (w.objects.type[k] >= OBJ_SITE) buildingsSeen++;
    }
  }
  return { w, sums, accepted, refusedCount, toolSeen, fights, buildingsSeen, siege };
}

test('a seeded script of commands: two live runs and the replay of the log agree at 1,000, 2,000 and 3,000 ticks', () => {
  const a = runLive();
  const b = runLive();
  assert.deepEqual(a.sums, b.sums, 'two live runs');
  assert.ok(a.accepted >= 40, `accepted ${a.accepted}`);
  assert.ok(a.refusedCount >= 3, `refused ${a.refusedCount}`);
  // (30 set-up commands, 34 since 0.1.01: the two parties' scrolls and hand-outs)
  assert.equal(a.w.commandLog.length, a.accepted + 34, 'every accepted command, and only those, in the log');
  const log = JSON.parse(JSON.stringify(a.w.commandLog));
  for (let k = 0; k < CHECKS.length; k++) {
    const r = replayCommands(freshWorld(), log, CHECKS[k]);
    assert.equal(r.tick, CHECKS[k]);
    assert.equal(stateChecksum(r), a.sums[k], `replay to ${CHECKS[k]}`);
  }

  // Things happened: workers came out, work was done, stock went in.
  const w = a.w, ws = w.workers;
  assert.ok(ws.alive > 40, `alive ${ws.alive}`);
  assert.ok(w.stock.some((v) => v > 0), 'something reached a stock');
  assert.ok(w.scrolls.filter(Boolean).length >= 4);
  // The economy of milestone 3 was in play: buildings or sites, tools, food spent on workers.
  let buildings = 0, tools = 0;
  for (let k = 0; k < w.objects.count; k++) if (w.objects.type[k] >= OBJ_SITE) buildings++;
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.toolKind[i] !== TOOL_NONE) tools++;
  assert.ok(buildings > 0 || a.buildingsSeen > 0, 'buildings');
  assert.ok(tools > 0 || a.toolSeen, 'tools');
  // Milestone 4: the castles were hit and worked on.
  const pc = w.pieces;
  let damaged = 0, built = 0, standing = 0;
  for (let s = 0; s < pc.count; s++) {
    if (pc.state[s] !== P_STANDING) continue;
    standing++;
    if (pc.health[s] !== pc.full[s]) damaged++;
    if (pc.castle[s] === 255) built++;
  }
  let ruins = 0;
  for (let r = 0; r < w.ruins.count; r++) ruins += w.ruins.used[r];
  assert.ok(damaged + ruins > 0, 'castle pieces were blasted or worked on');
  assert.ok(built > 0, 'workers built palisade segments');
  // Milestone 5a: weapons were made and fights fought; an enemy door was struck.
  assert.ok(a.fights.armed > 0, 'weapons');
  assert.ok(a.fights.fighting > 0 && a.fights.wounded > 0, `fights ${JSON.stringify(a.fights)}`);
  let doorHit = false;
  for (const c of w.castles) {
    if (c.door < 0) doorHit = true;
    else if (pc.kind[c.door] === PIECE_DOOR && pc.health[c.door] < pc.full[c.door]) doorHit = true;
  }
  console.log(`  replay match, siege: ${JSON.stringify(a.siege)} (shots fired, landed; orders delivered)`);
  console.log(`  replay match: ${JSON.stringify(a.fights)} (worker-ticks armed, fighting, wounded; deaths), ` +
    `doors ${w.castles.map((c) => (c.door < 0 ? 'broken' : pc.health[c.door])).join(' / ')}, over ${JSON.stringify(w.over)}`);
  // (Milestone 5b: with a catapult's craters on the road the breakers do not always get to the
  // door any more; what is checked is that they attacked: a door, a wall or a weapon.)
  assert.ok(doorHit || a.siege.doorHit > 0 || a.siege.attacks > 0, 'a door, a piece or a weapon was attacked');
  // Milestone 5b: a catapult was assembled in the middle, fired, a runner changed its aim, and at
  // least one shot landed within the map.
  assert.ok(a.siege.ready > 0 && a.siege.fired > 0 && a.siege.landed > 0 && a.siege.orders > 0, `siege ${JSON.stringify(a.siege)}`);
  // No live worker inside solid cells, none walking on air.
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE) continue;
    const b0 = (ws.y[i] * w.width + ws.x[i]) * LEVELS;
    const z = ws.z[i];
    // (Milestone 4: a worker may stand in its own player's door, which it passes as air.)
    const inside = (m, zz) => isSolid(m) && !(m === DOOR && w.pieces.owner[pieceAtCell(w, ws.x[i], ws.y[i], zz)] === ws.owner[i]);
    assert.ok(!inside(w.cells[b0 + z], z), `worker ${i} has its feet in a solid cell`);
    if (z + 1 < LEVELS) assert.ok(!inside(w.cells[b0 + z + 1], z + 1), `worker ${i} has its head in a solid cell`);
    if (ws.state[i] === W_WALK) assert.ok(isSolid(w.cells[b0 + z - 1]), `walking worker ${i} hangs in the air`);
  }
  // Follower counts match the workers.
  for (let s = 0; s < w.scrolls.length; s++) {
    if (!w.scrolls[s]) continue;
    let n = 0;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.scroll[i] === s) n++;
    assert.equal(w.scrolls[s].followers, n, `followers of slot ${s}`);
  }
});
