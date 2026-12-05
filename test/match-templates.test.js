// The templates "New scroll" offers (src/match.js, scrollTemplates): what used to be starter
// scrolls, adapted to jobs and rounds. Each passes the rules' own check and, on seeds 1 to 3, does
// what its name says once given what it needs, handed to workers waiting at the castle door.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMIT_TICKS, W_NONE, RES_WOOD, RES_STONE, RES_IRON_ORE, RES_IRON, RESOURCES, OBJ_STORAGE, PIECE_WALL, WEAPON_SPEAR, DIR_DX, DIR_DY } from '../src/sim/constants.js';
import { D_GUARD, D_MOVE } from '../src/sim/directive-table.js';
import { listBuildings } from '../src/sim/roster.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { checkScrollDef } from '../src/sim/scrolls.js';
import { damagePiece } from '../src/sim/pieces.js';
import { addEngineSite, deliverToEngine } from '../src/sim/engines.js';
import { createMatch, scrollTemplates, nearestDir } from '../src/match.js';

const R = RESOURCES.length;
const handle = (w, i) => w.workers.gen[i] * 65536 + i;

/** A match on `seed` with player 0's template `key` saved as a scroll and handed to n waiting workers. */
function withTemplate(seed, key, n, stock = {}) {
  const { world } = createMatch({ seed, economy: true });
  world.rules.workerCap = 5; // no new workers come in the way
  for (const [r, v] of Object.entries(stock)) world.stock[Number(r)] += v;
  const c = world.castles[0];
  const t = scrollTemplates(world, c).find((x) => x.key === key);
  assert.ok(applyCommand(world, { t: 'createScroll', p: 0, scroll: t.scroll }));
  const id = world.lastScrollId, ws = world.workers, waiting = [];
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === 0 && ws.scroll[i] < 0) waiting.push(i);
  const hands = waiting.slice(0, n);
  assert.ok(applyCommand(world, { t: 'assign', p: 0, workers: hands.map((i) => handle(world, i)), id }));
  return { world, c, hands };
}

const run = (world, ticks, until = () => false) => { for (let t = 0; t < ticks && !until(); t++) stepWorld(world); };

test('the templates: six, each valid, with a note, for both castles', () => {
  const { world } = createMatch({ seed: 1, economy: true });
  for (const c of world.castles) {
    const list = scrollTemplates(world, c);
    assert.deepEqual(list.map((t) => t.name), ['Hut builder', 'Smelter crew', 'Wall mender', 'Moat digger', 'Gate guard', 'Keep archer', 'Siege crew']);
    for (const t of list) {
      assert.ok(checkScrollDef(t.scroll), t.name);
      assert.ok(t.note.length > 20 && t.note.length < 220, `${t.name}: a short plain note`);
    }
  }
});

for (const seed of [1, 2, 3]) {
  test(`seed ${seed}: the Hut builder builds a storage hut with wood from the stock`, () => {
    const { world } = withTemplate(seed, 'hut', 2, { [RES_WOOD]: 40 });
    const huts = () => listBuildings(world, 0).filter((b) => b.type === OBJ_STORAGE);
    run(world, 4000, () => huts().length > 0);
    assert.ok(huts().length >= 1, 'a storage hut stands');
  });

  test(`seed ${seed}: the Smelter crew smelts iron at the smelter beside the door`, () => {
    const { world } = withTemplate(seed, 'smelter', 1, { [RES_IRON_ORE]: 10, [RES_WOOD]: 20 });
    run(world, 1500, () => world.stock[RES_IRON] > 0);
    assert.ok(world.stock[RES_IRON] > 0, 'iron in the stock');
  });

  test(`seed ${seed}: the Wall mender mends the door with wood and a wall section with stone`, () => {
    const { world, c } = withTemplate(seed, 'mender', 2, { [RES_WOOD]: 30, [RES_STONE]: 30 });
    const pc = world.pieces;
    let wall = -1;
    // The wall section nearest the home tile (the door's side, whichever way the door faces).
    const far = (s) => Math.max(Math.abs(pc.x[s] + (pc.sx[s] >> 1) - c.gateX), Math.abs(pc.y[s] + (pc.sy[s] >> 1) - c.gateY));
    for (let s = 0; s < pc.count; s++) {
      if (pc.castle[s] !== 0 || pc.kind[s] !== PIECE_WALL) continue;
      if (wall < 0 || far(s) < far(wall)) wall = s;
    }
    damagePiece(world, c.door, 200);
    damagePiece(world, wall, 150);
    run(world, 3000, () => pc.health[c.door] >= pc.full[c.door] && pc.health[wall] >= pc.full[wall]);
    assert.equal(pc.health[c.door], pc.full[c.door], 'the door is mended');
    assert.equal(pc.health[wall], pc.full[wall], 'the wall section is mended');
  });

  test(`seed ${seed}: the Moat digger digs a ditch in front of the wall and waits at the door, alive`, () => {
    const { world, c, hands } = withTemplate(seed, 'moat', 1);
    const W = world.width, before = world.top.slice();
    run(world, 2500);
    let dug = 0;
    // In front of the wall with the door: within 8 tiles of the home tile, whichever way the door faces.
    for (let y = c.gateY - 8; y <= c.gateY + 8; y++) for (let x = c.gateX - 8; x <= c.gateX + 8; x++) if (world.top[y * W + x] < before[y * W + x]) dug++;
    assert.ok(dug >= 4, `${dug} tiles of ditch`);
    const i = hands[0], ws = world.workers;
    assert.notEqual(ws.state[i], W_NONE, 'it did not walk into its ditch');
    assert.ok(Math.abs(ws.x[i] - c.gateX) <= 2 && Math.abs(ws.y[i] - c.gateY) <= 2, 'it waits by the door');
  });

  test(`seed ${seed}: the Gate guard makes a spear and stands guard a few tiles out of the door`, () => {
    const { world, c, hands } = withTemplate(seed, 'guard', 1);
    const i = hands[0], ws = world.workers;
    const def = scrollTemplates(world, c).find((x) => x.key === 'guard').scroll;
    const guardStep = def.main.findIndex((s) => s[0] === D_GUARD);
    run(world, 600);
    assert.equal(ws.weapon[i], WEAPON_SPEAR, 'a spear');
    assert.equal(ws.step[i], guardStep, 'on Guard here');
    const out = nearestDir(c.gateX - c.x, c.gateY - c.y);
    assert.ok(DIR_DX[out] * (ws.x[i] - c.gateX) + DIR_DY[out] * (ws.y[i] - c.gateY) >= 2, 'out of the door');
    assert.equal(def.main.filter((s) => s[0] === D_MOVE).length, 1);
    // A guard stands a minute, then walks home (so shares reach it), the owner's wish (0.1.01).
    assert.deepEqual(def.main[guardStep].slice(4), [LIMIT_TICKS, 60 * 20]);
  });

  test(`seed ${seed}: the Siege crew makes shot and fires a weapon standing near the door`, () => {
    const { world, c } = withTemplate(seed, 'crew', 2, { [RES_STONE]: 40 });
    const out = nearestDir(c.gateX - c.x, c.gateY - c.y);
    const ex = c.gateX + DIR_DX[out] * 3 + DIR_DY[out] * 3, ey = c.gateY + DIR_DY[out] * 3 - DIR_DX[out] * 3;
    const e = addEngineSite(world, 0, 0, ex, ey, out);
    assert.ok(e >= 0);
    for (let r = 0; r < R; r++) deliverToEngine(world, e, r, 100);
    run(world, 3000, () => world.engines.fired[e] > 0);
    assert.ok(world.engines.fired[e] > 0, 'it fired');
  });
}
