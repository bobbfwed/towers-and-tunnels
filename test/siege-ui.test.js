// Milestone 5, the page side: icons and models for everything new, the editor's model for the new
// option kinds and their words, the "as ordered" line (which must never read a weapon's secret
// character), the words for where a shot landed, a runner's scroll, and the end of a match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RESOURCES, HAND_WEAPONS, ENGINES, AMMUNITION, ATTACK_TARGETS, REINFORCE_WHAT, AIM_DEGREES_MAX,
  STRENGTH_MIN, STRENGTH_MAX, LIMIT_TICKS, BEATEN_TAKEN, BEATEN_FALLEN,
} from '../src/sim/constants.js';
import { DIRECTIVES, D_ORDERS, D_FIRE, D_MAKE_WEAPON, D_ATTACK, D_ASSEMBLE, D_MAKE_AMMO, D_GUARD, D_FIGHT, D_SUPPLY } from '../src/sim/directive-table.js';
import { checkScrollDef } from '../src/sim/scrolls.js';
import {
  stepIcon, BADGE_ICONS, RESOURCE_ICONS, WEAPON_ICONS, ENGINE_ICONS, AMMO_ICONS, TARGET_ICONS, REINFORCE_ICONS,
} from '../src/render/markers.js';
import { ENGINE_MODELS, SITE_MODELS, modelBounds, armSwing, siteStage } from '../src/render/engine-models.js';
import { PICK } from '../src/render/models.js';
import { BANDS } from '../src/render/figure-mesh.js';
import { createModel, addStep, setArg, stepWords, checkModel, CATEGORIES, CATEGORY_NAMES } from '../src/ui/scroll-model.js';
import { orderedLine, orderedDistance, landingWords, settingsWords, agoWords, durationWords } from '../src/ui/aim.js';
import { runnerSteps, weaponName } from '../src/ui/siege.js';
import { endWords } from '../src/ui/endpanel.js';

const src = readFileSync(new URL('../src/render/markers.js', import.meta.url), 'utf8');
const painted = (name) => src.includes(`icon('${name}'`) || src.includes(`cell('${name}'`);

test('every directive, resource, hand weapon, siege weapon, ammunition, target and reinforce choice has a painted icon', () => {
  for (const row of DIRECTIVES) {
    for (let a = row.args[0] ? Math.max(0, row.args[0].min) : 0; a <= (row.args[0] && row.args[0].kind !== 'count' ? row.args[0].max : 0); a++) {
      const icon = stepIcon(row.id, a, 2);
      assert.ok(BADGE_ICONS.includes(icon), `${row.name} (${a}): ${icon}`);
      assert.ok(painted(icon), `${icon} is painted`);
    }
  }
  const lists = [[RESOURCE_ICONS, RESOURCES], [WEAPON_ICONS, HAND_WEAPONS], [ENGINE_ICONS, ENGINES], [AMMO_ICONS, AMMUNITION], [TARGET_ICONS, ATTACK_TARGETS], [REINFORCE_ICONS, REINFORCE_WHAT]];
  for (const [icons, table] of lists) {
    assert.equal(icons.length, table.length);
    for (const name of icons) assert.ok(painted(name), `${name} is painted`);
  }
  assert.ok(painted('blades'), 'the crossed blades of a worker defending itself');
  assert.ok(painted('barBack') && painted('barFill'), 'the health bar');
  assert.equal(stepIcon(D_MAKE_WEAPON, 2), 'sword');
  assert.equal(stepIcon(D_ASSEMBLE, 1), 'trebuchet');
  assert.equal(stepIcon(D_MAKE_AMMO, 1), 'firepot');
});

test('the siege weapon models: sane sizes, an arm that swings over and comes back, sites that fill up', () => {
  const [cat, treb] = ENGINE_MODELS.map(modelBounds);
  const size = (b, k) => b.max[k] - b.min[k];
  // A catapult is about the size of two workers side by side; a trebuchet a tall frame.
  assert.ok(size(cat, 0) > 1 && size(cat, 0) < 2.5 && size(cat, 1) > 1.5 && size(cat, 1) < 4, `catapult ${cat.min} ${cat.max}`);
  assert.ok(cat.max[2] > 1.2 && cat.max[2] < 3, 'catapult height');
  assert.ok(treb.max[2] > 3 && treb.max[2] < 6, 'trebuchet height');
  assert.ok(size(treb, 0) < 2.5 && size(treb, 1) < 5, 'trebuchet footprint');
  for (const m of ENGINE_MODELS) {
    assert.ok(m.parts.some((p) => p.colour === 'team'), 'the owner\'s colour on it');
    assert.ok(m.parts.some((p) => p.arm === 1), 'an arm');
    assert.equal(armSwing(m, -1), 0, 'at rest before a shot');
    assert.equal(armSwing(m, m.rise + 1), m.throw, 'swung over');
    assert.ok(Math.abs(armSwing(m, m.rise + m.hold + m.back + 1)) < 1e-9, 'wound back');
  }
  for (let k = 0; k < ENGINES.length; k++) {
    const n = SITE_MODELS[k].map((s) => s.parts.length);
    for (let s = 1; s < n.length; s++) assert.ok(n[s] > n[s - 1], 'each stage shows more');
  }
  assert.deepEqual([siteStage(0, 30), siteStage(5, 30), siteStage(15, 30), siteStage(29, 30)], [0, 1, 2, 3]);
});

test('hand weapons are on the left hand of the holding mesh', () => {
  assert.equal(BANDS.spear, 1);
  assert.equal(BANDS.sword, 2);
  assert.ok(PICK.boxes.some((b) => b.band === 'spear' && b.part === 'armL'));
  assert.ok(PICK.boxes.some((b) => b.band === 'sword' && b.part === 'armL'));
  assert.equal(PICK.handL.length, 3);
});

test('the editor\'s model: the fight and siege categories, the new option kinds kept in range, their words', () => {
  assert.ok(CATEGORIES.includes('fight') && CATEGORIES.includes('siege'));
  assert.equal(CATEGORY_NAMES.siege, 'Siege');
  const m = createModel({ name: 'Siege' });
  for (const d of [D_ORDERS, D_FIRE, D_MAKE_WEAPON, D_ATTACK, D_ASSEMBLE, D_MAKE_AMMO, D_GUARD, D_FIGHT, D_SUPPLY]) addStep(m, 0, d, undefined, { up: 2 });
  assert.deepEqual(m.lists[0][0].slice(0, 4), [D_ORDERS, 2, 0, 50], 'Carry orders starts up the screen, straight on, half strength');
  assert.equal(setArg(m, 0, 0, 1, 40), AIM_DEGREES_MAX, 'degrees kept to 22 right');
  assert.equal(setArg(m, 0, 0, 1, -99), -AIM_DEGREES_MAX, 'and 22 left');
  assert.equal(setArg(m, 0, 0, 2, 0), STRENGTH_MIN, 'strength at least 1');
  assert.equal(setArg(m, 0, 0, 2, 500), STRENGTH_MAX, 'at most 100');
  assert.equal(setArg(m, 0, 2, 0, 0), 1, 'Make weapon: never bare hands');
  assert.equal(setArg(m, 0, 2, 0, 9), HAND_WEAPONS.length - 1);
  assert.equal(setArg(m, 0, 3, 0, 9), ATTACK_TARGETS.length - 1, 'Attack: what, in range');
  assert.equal(setArg(m, 0, 4, 0, 5), ENGINES.length - 1, 'Assemble: a weapon kind');
  assert.equal(setArg(m, 0, 5, 0, -2), 0, 'Make ammunition: a kind');
  assert.equal(checkModel(m).ok, true);
  assert.equal(stepWords([D_ORDERS, 2, 5, 60, 0, 0]), 'Carry orders: E, 5° right, strength 60');
  assert.equal(stepWords([D_ORDERS, 7, -12, 1, 0, 0]), 'Carry orders: NW, 12° left, strength 1');
  assert.equal(stepWords([D_ORDERS, 0, 0, 100, LIMIT_TICKS, 600]), 'Carry orders: N, 0°, strength 100, 30 s');
  assert.equal(stepWords([D_FIRE, 10, 0, 0, 0, 0]), 'Fire siege weapon, 10 shots');
  assert.equal(stepWords([D_FIRE, 1, 0, 0, 0, 0]), 'Fire siege weapon, 1 shot');
  assert.equal(stepWords([D_FIRE, 0, 0, 0, 0, 0]), 'Fire siege weapon, while there is ammunition');
  assert.equal(stepWords([D_MAKE_WEAPON, 1, 0, 0, 0, 0]), 'Make spear');
  assert.equal(stepWords([D_MAKE_WEAPON, 2, 0, 0, 0, 0]), 'Make sword');
  assert.equal(stepWords([D_ATTACK, 0, 0, 0, 0, 0]), 'Attack door');
  assert.equal(stepWords([D_ATTACK, 5, 0, 0, 0, 0]), 'Attack siege weapons');
  assert.equal(stepWords([D_ASSEMBLE, 1, 0, 0, 0, 0]), 'Assemble trebuchet');
  assert.equal(stepWords([D_MAKE_AMMO, 1, 0, 0, 0, 0]), 'Make fire pots');
  assert.equal(stepWords([D_GUARD, 0, 0, 0, 0, 0]), 'Guard here');
});

test('the "as ordered" line goes where the kind\'s range says, and never reads a weapon\'s secret character', () => {
  // A record with only what the line may use; any other field read throws.
  const weapon = (kind, x, y) => new Proxy({ kind, x, y }, {
    get(t, k) { if (!(k in t)) throw new Error(`read ${String(k)}`); return t[k]; },
    has(t, k) { return k in t; },
  });
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  // A catapult at (10, 20) ordered E, 0°, strength 50: 10 + 30 * 0.5 = 25 tiles east of its middle.
  let l = orderedLine(weapon(0, 10, 20), 2, 0, 50);
  assert.ok(close(l.endX, 10.5 + 25) && close(l.endY, 20.5), `${l.endX}, ${l.endY}`);
  assert.ok(close(l.min, 10 + 30 * STRENGTH_MIN / 100) && close(l.max, 40));
  // A trebuchet ordered N, 0°, strength 100: 80 tiles north (y goes south).
  l = orderedLine(weapon(1, 50, 90), 0, 0, 100);
  assert.ok(close(l.endX, 50.5) && close(l.endY, 90.5 - 80));
  // S, 10° right: clockwise from south, so a little west.
  l = orderedLine(weapon(0, 0, 0), 4, 10, 0);
  assert.equal(l.angle, 190);
  assert.ok(l.endX < 0.5 && l.endY > 0.5);
  assert.ok(close(Math.hypot(l.endX - 0.5, l.endY - 0.5), orderedDistance(0, 0)));
  // A weapon record the rules' roster would give has no secret either.
  assert.throws(() => weapon(0, 0, 0).factor);
});

test('where a shot landed, in words: the eight directions and in between', () => {
  const at = (deg, d) => [Math.sin((deg * Math.PI) / 180) * d, -Math.cos((deg * Math.PI) / 180) * d];
  const names = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  names.forEach((n, k) => assert.equal(landingWords(...at(k * 45, 20)), `20 tiles away, ${n}`));
  assert.equal(landingWords(...at(80, 34)), '34 tiles away, a little north of east');
  assert.equal(landingWords(...at(100, 34)), '34 tiles away, a little south of east');
  assert.equal(landingWords(...at(10, 12)), '12 tiles away, a little east of north');
  assert.equal(landingWords(...at(350, 12)), '12 tiles away, a little west of north');
  assert.equal(landingWords(...at(30, 9)), '9 tiles away, a little north of north-east');
  assert.equal(landingWords(...at(200, 50)), '50 tiles away, a little west of south');
  assert.equal(landingWords(...at(250, 1)), '1 tile away, a little south of west');
  assert.equal(landingWords(0, 0), 'right at the weapon');
  assert.equal(settingsWords(2, 5, 60), 'E, 5° right, strength 60');
  assert.equal(agoWords(30), '1 s ago'.replace('1 s ago', 'just now'));
  assert.equal(agoWords(400), '20 s ago');
  assert.equal(agoWords(2400), '2 min ago');
  assert.equal(durationWords(15000), '12 min 30 s');
});

test('a runner\'s job (jobs and rounds): two legs from the door toward the weapon, then its present orders; valid', () => {
  const e = { kind: 0, x: 80, y: 70, dir: 2, degrees: -3, strength: 72 };
  const steps = runnerSteps(e, 51, 80);
  assert.ok(checkScrollDef({ name: 'Runner', colour: 0, custom: false, main: steps, stuck: [], done: [] }));
  assert.ok(steps.slice(0, -1).every((st) => DIRECTIVES[st[0]].key === 'move'), 'the way out');
  assert.deepEqual(steps.at(-1).slice(0, 4), [D_ORDERS, 2, -3, 72], 'and the work: no Go home at the end');
  assert.equal(weaponName(1, 2), 'Trebuchet 2');
});

test('the end of a match in words', () => {
  const world = { over: { tick: 15000, winner: 0 }, castles: [{ owner: 0, beaten: -1 }, { owner: 1, beaten: 14990, beatenHow: BEATEN_TAKEN }] };
  assert.deepEqual(endWords(world, 0), { won: true, title: 'You won', how: 'you took the enemy keep', time: '12 min 30 s' });
  const lost = { over: { tick: 1200, winner: 1 }, castles: [{ owner: 0, beaten: 1200, beatenHow: BEATEN_FALLEN }, { owner: 1, beaten: -1 }] };
  assert.equal(endWords(lost, 0).title, 'You lost');
  assert.equal(endWords(lost, 0).how, 'your keep was destroyed');
  assert.equal(endWords({ over: null, castles: [] }, 0), null);
});

test('a crew\'s job for a weapon in the field (jobs and rounds): shot made at the castle, the walk to it, supply, fire; valid', async () => {
  const { crewSteps, runnerSlots } = await import('../src/ui/siege.js');
  const { D_FIRE, D_SUPPLY, D_MAKE_AMMO, D_MOVE, D_HOME, D_REPEAT } = await import('../src/sim/directive-table.js');
  const e = { kind: 0, x: 72, y: 77, dir: 2, degrees: 0, strength: 50 };
  const steps = crewSteps(e, 51, 80);
  assert.ok(checkScrollDef({ name: 'Crew', colour: 0, custom: false, main: steps, stuck: [], done: [] }));
  assert.equal(steps[0][0], D_MAKE_AMMO, 'shot made at the castle, where every round starts');
  const supply = steps.findIndex((st) => st[0] === D_SUPPLY);
  assert.ok(steps.slice(1, supply).every((st) => st[0] === D_MOVE) && supply > 1, 'the walk comes before Supply');
  assert.equal(steps.at(-1)[0], D_FIRE, 'Fire until the ammunition is gone, last');
  assert.ok(!steps.some((st) => st[0] === D_HOME || st[0] === D_REPEAT), 'no Go home, no Repeat: the rounds do that');
  assert.equal(typeof runnerSlots, 'function');
});
