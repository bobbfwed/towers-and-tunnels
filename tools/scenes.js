// Staged moments for pictures and measurements (milestone 5): loaded into the running page by
// tools/realshot.mjs --eval, e.g.
//   --eval="import('/tools/scenes.js').then((m) => m.scene('fight'))"
// A scene places workers, weapons and siege weapons straight into the world (spawnWorker and the
// engine store, as the tests do), then gives the workers their scrolls through the page's own
// command door (window.__tt.issue). It is a development tool: the game never does this.
// Each scene returns a short note of what it set up; the camera is placed on it.

import { spawnWorker, workerHandle } from '/src/sim/workers.js';
import { addEngineSite, finishEngine, supplyEngine, setEngineOrders } from '/src/sim/engines.js';
import { setCell } from '/src/sim/world.js';
import {
  WEAPON_SPEAR, WEAPON_SWORD, HAND_WEAPONS, RES_SHOT, RES_FIREPOT, LIMIT_NONE, LIMIT_TICKS, RES_WOOD,
  RES_STONE, ATTACK_DOOR, ENGINE_CATAPULT, ENGINE_TREBUCHET, RESOURCES,
} from '/src/sim/constants.js';
import { D_FIGHT, D_GUARD, D_ATTACK, D_FIRE, D_COLLECT, D_HOME, D_DROP, D_REPEAT, D_MOVE, D_WAIT, D_REINFORCE } from '/src/sim/directive-table.js';

const T = () => window.__tt;
const step = (d, a = 0, b = 0, c = 0, k = LIMIT_NONE, l = 0) => [d, a, b, c, k, l];

/** Spawns a worker of player p at (x, y) facing dir, with weapon w (0 none). Returns its slot. */
export function man(p, x, y, dir, w = 0) {
  const W = T().world, i = spawnWorker(W, p, x, y, dir);
  if (i >= 0 && w) { W.workers.weapon[i] = w; W.workers.weaponBlows[i] = HAND_WEAPONS[w].blows; }
  return i;
}

/** A named scroll for player p (through the command door), handed to these slots. Returns its id. */
export function give(p, name, main, slots) {
  const t = T();
  t.issue({ t: 'createScroll', p, scroll: { name, colour: (name.length * 3) & 7, custom: false, main, stuck: [], done: [] } });
  const id = t.world.lastScrollId;
  if (slots.length) t.issue({ t: 'assign', p, workers: slots.map((i) => workerHandle(t.world, i)), id });
  return id;
}

/** A ready siege weapon of player p at (x, y), ordered (dir, deg, strength), with ammunition. */
export function weapon(p, kind, x, y, dir, deg = 0, strength = 50, shot = 20, pots = 0) {
  const W = T().world, e = addEngineSite(W, kind, p, x, y, dir);
  if (e < 0) return -1;
  finishEngine(W, e);
  setEngineOrders(W, e, dir, deg, strength);
  if (shot) supplyEngine(W, e, RES_SHOT, shot);
  if (pots) supplyEngine(W, e, RES_FIREPOT, pots);
  return e;
}

/** Crew for weapon e: n workers of its player beside it, on a "Fire siege weapon" scroll. */
export function crew(p, x, y, n, name = 'Crew') {
  const slots = [];
  const around = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]];
  for (let k = 0; k < n; k++) slots.push(man(p, x + around[k][0], y + around[k][1], 2));
  give(p, name, [step(D_FIRE, 0)], slots);
  return slots;
}

function look(x, y, distance = 22, turn = 0, tilt = 42) { T().setCamera({ x, y, distance, turn, tilt }); }

/**
 * Puts point (x, y, z) (z: levels) in the middle of the screen: the camera's target is where the
 * line of sight through the point meets the ground under it. turn, tilt in degrees.
 */
export async function lookAt(x, y, z, distance = 24, turn = 0, tilt = 35) {
  // The eye sits at a fixed offset from the camera's target (whose height is the ground's there)
  // and looks along a fixed direction; find the target whose line of sight passes through the
  // point. (Three rounds: the target's ground height changes as it moves.)
  // `distance` is from the eye to the point; the camera's own distance runs on to its target.
  let tx = x, ty = y, d = distance;
  for (let k = 0; k < 3; k++) {
    T().setCamera({ x: tx, y: ty, distance: d, turn, tilt });
    await T().frames(2);
    const c = T().camera, f = c.forward;
    if (Math.abs(f[2]) < 1e-3) return;
    // The target is the point moved on along the line of sight down to the ground there.
    const s = (c.z - z) / f[2];
    tx = x + f[0] * s; ty = y + f[1] * s; d = distance + s;
  }
  T().setCamera({ x: tx, y: ty, distance: d, turn, tilt });
  await T().frames(3);
}

/** The first shot in flight: { s, x, y, z } in tiles and levels, or null. */
export function firstShot() {
  const sh = T().world.shots;
  for (let s = 0; s < sh.count; s++) if (sh.state[s]) return { s, x: sh.x[s] / 256, y: sh.y[s] / 256, z: sh.z[s] / 256 };
  return null;
}

/**
 * Runs the world a tick a frame until no shot is in flight (at most `max` ticks), then `extra` more
 * ticks. Resolves to where the last one was. (A frame between ticks, so the drawing sees the shots.)
 */
export async function untilLanded(extra = 3, max = 400) {
  let last = null;
  for (let k = 0; k < max; k++) {
    const s = firstShot();
    if (!s) break;
    last = s;
    T().runTicks(1);
    await T().frames(1);
  }
  for (let k = 0; k < extra; k++) { T().runTicks(1); await T().frames(1); }
  return last;
}

const mid = () => { const W = T().world; return { x: W.width >> 1, y: W.height >> 1 }; };
const castle = (k) => T().world.castles[k];

export const SCENES = {
  /** Two armed groups meeting on the road in the middle of the map. */
  fight() {
    const { x, y } = mid();
    const a = [], b = [];
    for (let k = 0; k < 8; k++) {
      a.push(man(0, x - 3 - (k & 1), y - 3 + (k >> 1) * 2, 2, k % 3 === 0 ? WEAPON_SWORD : WEAPON_SPEAR));
      b.push(man(1, x + 3 + (k & 1), y - 3 + (k >> 1) * 2, 6, k % 3 === 1 ? WEAPON_SWORD : WEAPON_SPEAR));
    }
    give(0, 'Soldiers', [step(D_FIGHT), step(D_GUARD)], a);
    give(1, 'Raiders', [step(D_FIGHT), step(D_GUARD)], b);
    look(x + 0.5, y + 1, 18, 0, 38);
    return `16 fighters at ${x}, ${y}`;
  },
  /** For measuring: 20 fighters a side on the road, and two weapons of player 0 firing over them. */
  bigfight() {
    const { x, y } = mid();
    const a = [], b = [];
    for (let k = 0; k < 20; k++) {
      a.push(man(0, x - 3 - (k % 3), y - 5 + (k / 3 | 0) * 2, 2, k % 3 === 0 ? WEAPON_SWORD : WEAPON_SPEAR));
      b.push(man(1, x + 3 + (k % 3), y - 5 + (k / 3 | 0) * 2, 6, k % 3 === 1 ? WEAPON_SWORD : WEAPON_SPEAR));
    }
    give(0, 'Soldiers', [step(D_FIGHT), step(D_GUARD)], a);
    give(1, 'Raiders', [step(D_FIGHT), step(D_GUARD)], b);
    SCENES.battery();
    look(x + 0.5, y + 1, 40, 0, 45);
    return `40 fighters at ${x}, ${y}, two weapons`;
  },
  /** A woodcutter of player 0 at the forest edge, set on by an enemy spearman. */
  woodcutter() {
    const W = T().world, c = castle(0);
    // A player-0 worker on its way, with an enemy beside it.
    const list = T().list(0).filter((w) => !w.under && w.scroll === 'Woodcutter');
    const w = list[0];
    const x = w ? w.x : c.gateX + 6, y = w ? w.y : c.gateY;
    const e = man(1, x + 1, y, 6, WEAPON_SPEAR);
    give(1, 'Lone raider', [step(D_FIGHT)], [e]);
    look(x + 0.5, y + 0.5, 12, 20, 34);
    return `woodcutter at ${x}, ${y}`;
  },
  /** Six player-0 guards with spears outside the gate, and three enemies walking up. */
  guards() {
    const c = castle(0), gx = c.gateX, gy = c.gateY;
    const g = [];
    for (let k = 0; k < 6; k++) g.push(man(0, gx + 2 + (k % 2), gy - 2 + (k >> 1) * 2, 2, WEAPON_SPEAR));
    give(0, 'Gate guard here', [step(D_GUARD)], g);
    const e = [];
    for (let k = 0; k < 3; k++) e.push(man(1, gx + 10, gy - 1 + k, 6, WEAPON_SWORD));
    give(1, 'Attackers', [step(D_MOVE, 6, 1), step(D_FIGHT), step(D_REPEAT, 0, 0)], e);
    look(gx + 4, gy + 1, 20, 10, 40);
    return `guards at ${gx}, ${gy}`;
  },
  /** Enemy attackers at player 0's door (nobody defends). */
  door() {
    const W = T().world, c = castle(0), pc = W.pieces, d = c.door;
    const x = pc.x[d] + pc.sx[d], y = pc.y[d] + (pc.sy[d] >> 1);
    const e = [];
    for (let k = 0; k < 6; k++) e.push(man(1, x + 1 + (k >> 1), y - 1 + (k % 3), 6, k & 1 ? WEAPON_SWORD : WEAPON_SPEAR));
    give(1, 'Breakers', [step(D_ATTACK, ATTACK_DOOR), step(D_GUARD)], e);
    look(x + 2, y + 0.5, 20, -70, 34);
    return `door ${d} at ${x}, ${y}, health ${pc.health[d]}`;
  },
  /** Enemy fighters standing by player 0's keep (the hold countdown runs). */
  hold() {
    const W = T().world, c = castle(0), pc = W.pieces, k = c.keep;
    const x = pc.x[k] + pc.sx[k] + 1, y = pc.y[k] + (pc.sy[k] >> 1);
    const e = [];
    for (let n = 0; n < 4; n++) e.push(man(1, x, y - 2 + n, 6, WEAPON_SWORD));
    give(1, 'Holders', [step(D_GUARD)], e);
    look(c.x + 0.5, c.y + 3, 34, 0, 50);
    return `keep ${k} held from ${x}, ${y}`;
  },
  /** A catapult of player 0 beside the road in the middle of the map, with crew and shot. */
  catapult() {
    const { x, y } = mid();
    const ex = x - 8, ey = y - 3;
    const e = weapon(0, ENGINE_CATAPULT, ex, ey, 2, 3, 70, 20, 4);
    crew(0, ex, ey, 2, 'Catapult crew');
    look(ex + 0.5, ey + 0.5, 11, 25, 30);
    return `catapult ${e} at ${ex}, ${ey}`;
  },
  /** A trebuchet of player 0, with crew and shot. */
  trebuchet() {
    const { x, y } = mid();
    const ex = x - 10, ey = y + 4;
    const e = weapon(0, ENGINE_TREBUCHET, ex, ey, 2, -4, 40, 20, 0);
    crew(0, ex, ey, 3, 'Trebuchet crew');
    look(ex + 0.5, ey + 0.5, 13, 30, 28);
    return `trebuchet ${e} at ${ex}, ${ey}`;
  },
  /** A catapult of player 0 close to the enemy front wall, ordered short: its shots strike the wall. */
  wallshot() {
    const c1 = castle(1);
    const ex = c1.x - 19, ey = c1.y;
    const e = weapon(0, ENGINE_CATAPULT, ex, ey, 2, 0, 18, 10, 0);
    crew(0, ex, ey, 2, 'Wall crew');
    return `catapult ${e} at ${ex}, ${ey}; enemy front wall at x ${c1.x - 7}`;
  },
  /** Two weapons of player 0 firing at the enemy castle (no scatter off): for the landing rings. */
  battery() {
    const W = T().world, c1 = castle(1), { x, y } = mid();
    const a = weapon(0, ENGINE_CATAPULT, x - 10, y - 7, 2, 4, 85, 20, 6);
    const b = weapon(0, ENGINE_TREBUCHET, x - 12, y + 5, 2, -2, 45, 20, 0);
    crew(0, x - 10, y - 7, 2, 'Crew A');
    crew(0, x - 12, y + 5, 3, 'Crew B');
    look((x + c1.x) / 2, (y + c1.y) / 2, 70, 0, 55);
    return `weapons ${a}, ${b}`;
  },
  /** A strip of reinforced ground (as Reinforce ground packs it) outside player 0's wall, and a blast at its edge. */
  packed() {
    const W = T().world, c = castle(0);
    const cx = c.x, cy = c.y + 10;
    for (let dy = -1; dy <= 2; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, top = W.top[y * W.width + x];
      setCell(W, x, y, top, 14);
      setCell(W, x, y, top - 1, 14);
    }
    T().issue({ t: 'blast', x: cx, y: cy + 4, z: W.top[(cy + 4) * W.width + cx], radius: 4 });
    look(cx + 0.5, cy + 2, 18, 0, 45);
    return `packed at ${cx}, ${cy}`;
  },
};

/** Sets up scene `name`; returns its note. */
export function scene(name) {
  const f = SCENES[name];
  if (!f) throw new Error(`no scene ${name}`);
  return f();
}

/** Every resource set to n in player p's stock (for trying things by hand). */
export function stock(p, n) {
  const W = T().world, R = RESOURCES.length;
  for (let r = 0; r < R; r++) W.stock[p * R + r] = n;
}
