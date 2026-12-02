// The player's siege weapons on the page (milestone 5):
//   - tapping one of the player's weapons selects it (and the workers are deselected): a ring on
//     the ground round it, and a line at the bottom with its kind, its three settings and how long
//     ago they arrived, its crew, its ammunition, its wear, where its last shot landed in plain
//     words, and "Edit a runner's orders" (the editor, on a new scroll holding a walk from the gate
//     toward it and a Carry orders step with its present settings);
//   - while it is selected, the "as ordered" line of its settings (aimview.js);
//   - for each of the player's weapons, a ring on the ground where its last shot landed, fading
//     over about 20 seconds (always shown for the selected one); numbered, on the ring and on the
//     weapon, when several weapons are in view. This is what the player aims by;
//   - messages: a weapon is ready, out of ammunition, worn out (or destroyed).
// Nothing here changes the world; the runner's scroll is saved by the editor, through commands.
// What is shown comes from listEngines (roster.js), which never gives a weapon's secret character.

import { ENGINES, AMMUNITION, RESOURCES, TICKS_PER_SECOND } from '../sim/constants.js';
import { listEngines } from '../sim/roster.js';
import { D_MOVE, D_ORDERS, D_HOME } from '../sim/directive-table.js';
import { LIMIT_NONE, LIMIT_TILES } from '../sim/constants.js';
import { ENGINE_ICONS, AMMO_ICONS } from '../render/markers.js';
import { FX_LANDING, FX_ARC } from '../render/effects.js';
import { surfaceHeight } from '../render/mesher.js';
import { twoLegs } from '../match.js';
import { createAimView } from './aimview.js';
import { createWorldLabel, projectPoint } from './labels.js';
import { settingsWords, landingWords, agoWords } from './aim.js';
import { esc } from './shelf.js';

const REFRESH_MS = 250;
const RING_TICKS = 20 * TICKS_PER_SECOND;   // a landing ring fades over this long
const PICK_PX = 34, PICK_PX_TOUCH = 46;     // a tap this near a weapon's middle selects it
const RING_RGB = [255, 214, 92], SEL_RGB = [255, 255, 255];

/** A weapon's name with a capital and its number: "Catapult 2". */
export function weaponName(kind, number) {
  const n = ENGINES[kind] ? ENGINES[kind].name : 'weapon';
  return `${n[0].toUpperCase()}${n.slice(1)} ${number}`;
}

/**
 * The steps of a runner's scroll for weapon `e` (a listEngines record) from gate (gx, gy): two
 * straight legs toward it (it notices a weapon within 6 tiles anyway), Carry orders with its
 * present settings, Go home.
 */
export function runnerSteps(e, gx, gy) {
  const dx = e.x - gx, dy = e.y - gy;
  const steps = [];
  if (dx || dy) {
    const legs = twoLegs(dx, dy);
    if (legs.straight > 0) steps.push([D_MOVE, legs.first, 0, 0, LIMIT_TILES, Math.min(legs.straight, 60)]);
    steps.push([D_MOVE, legs.second, 0, 0, LIMIT_NONE, 0]);
  }
  steps.push([D_ORDERS, e.dir, e.degrees, e.strength, LIMIT_NONE, 0]);
  steps.push([D_HOME, 0, 0, 0, LIMIT_NONE, 0]);
  return steps;
}

/**
 * root: the HUD. world, player, cam, renderer, pic(name, px), say(text, x, y) (a message),
 * focus(x, y), openRunner({ steps, name }) (the editor), selection (the workers', to clear it),
 * touch.
 */
export function createSiegePanel(root, { world, player, cam, renderer, pic, say, focus, openRunner, selection, touch = false }) {
  const list = [];
  let sel = -1, selGen = -1, selVersion = -1;

  // --- the weapon's line ---
  const line = document.createElement('div');
  line.className = 'panel selection engine-line';
  line.hidden = true;
  line.setAttribute('role', 'region');
  line.setAttribute('aria-label', 'Selected siege weapon');
  line.innerHTML = `
    <div class="sel-head"><span class="en-pic"></span><b class="en-name"></b><small class="en-state"></small></div>
    <div class="sel-mid">
      <div class="en-orders"></div>
      <div class="en-stats"></div>
      <div class="en-last"></div>
    </div>
    <div class="sel-extra"><button type="button" class="en-runner" title="Write a runner's scroll: walk to this weapon and give it new orders"><span class="long">Edit a runner's orders</span><span class="short">Runner…</span></button></div>`;
  root.appendChild(line);
  const q = (s) => line.querySelector(s);
  const parts = { pic: q('.en-pic'), name: q('.en-name'), state: q('.en-state'), orders: q('.en-orders'), stats: q('.en-stats'), last: q('.en-last') };
  const shown = new Map();
  const put = (el, html) => { if (shown.get(el) !== html) { shown.set(el, html); el.innerHTML = html; } };
  q('.en-runner').addEventListener('click', (e) => { runner(); e.currentTarget.blur(); });

  const aimView = createAimView({ world, renderer, part: 4, root, cam });
  const numbers = [];     // labels with weapon numbers: { label, x, y, z }
  const P = new Float64Array(2), G = new Float64Array(3);

  /** The record of the selected weapon in `list`, or null (it is gone). */
  function selected() {
    if (sel < 0) return null;
    const en = world.engines;
    if (sel >= en.count || en.state[sel] === 0 || en.gen[sel] !== selGen || en.owner[sel] !== player) return null;
    return list.find((e) => e.slot === sel) || null;
  }
  const numberOf = (e) => list.indexOf(e) + 1;

  /** Selects weapon slot e (-1: none). The workers' selection is cleared. */
  function select(e) {
    if (e >= 0) {
      sel = e; selGen = world.engines.gen[e];
      if (selection.size) selection.clear();
      selVersion = selection.version;
    } else sel = -1;
    last = -1;
    listEngines(world, player, list);
    refresh(performance.now());
    return sel;
  }

  /**
   * The player's weapon drawn nearest to CSS point (sx, sy), within the tap radius (or within
   * `radius` CSS pixels when given); or -1.
   */
  function pick(sx, sy, isTouch, cssW, cssH, radius = 0) {
    listEngines(world, player, list);
    const r = radius || (isTouch ? PICK_PX_TOUCH : PICK_PX);
    let best = -1, bestD = r;
    for (const e of list) {
      if (!projectPoint(cam.viewProj, e.x + 0.5, e.y + 0.5, e.z + (e.ready ? 0.9 : 0.3), cssW, cssH, P)) continue;
      const d = Math.hypot(P[0] - sx, P[1] - sy);
      if (d < bestD) { bestD = d; best = e.slot; }
    }
    return best;
  }

  function runner() {
    const e = selected();
    const c = world.castles.find((k) => k.owner === player);
    if (!e || !c || !e.ready) return false;
    return openRunner({ steps: runnerSteps(e, c.gateX, c.gateY), name: `Runner to ${weaponName(e.kind, numberOf(e)).toLowerCase()}` });
  }

  // --- refreshing the line ---
  function refresh(now) {
    const e = selected();
    if (!e) {
      if (sel >= 0) sel = -1;
      if (!line.hidden) line.hidden = true;
      root.classList.toggle('engine-selected', false);
      return;
    }
    if (line.hidden) line.hidden = false;
    root.classList.toggle('engine-selected', true);
    const row = ENGINES[e.kind];
    put(parts.pic, pic(ENGINE_ICONS[e.kind] || 'catapult', 18));
    put(parts.name, esc(weaponName(e.kind, numberOf(e))));
    if (!e.ready) {
      const need = [];
      for (let r = 0; r < e.missing.length; r++) if (row.cost[r]) need.push(`${e.got[r]} of ${row.cost[r]} ${esc(RESOURCES[r].name)}`);
      put(parts.state, 'being assembled');
      put(parts.orders, `Delivered: ${need.join(', ')}`);
      put(parts.stats, `crew of ${row.crew} once it is ready`);
      put(parts.last, '');
      q('.en-runner').disabled = true;
      return;
    }
    q('.en-runner').disabled = false;
    put(parts.state, e.fired ? `fired ${e.fired} ${e.fired === 1 ? 'shot' : 'shots'}` : 'ready');
    const ago = agoWords(world.tick - e.settingsTick);
    put(parts.orders, `<span class="en-k">Orders</span> <b>${esc(settingsWords(e.dir, e.degrees, e.strength))}</b> <small>${e.fired || e.settingsTick > 0 ? `arrived ${ago}` : ''}</small>`);
    const crewWarn = e.crew < e.crewNeeded ? ' warn' : '';
    const per = row.ammo;
    const ammo = AMMUNITION.map((a, k) => `${pic(AMMO_ICONS[k], 13)}${k ? e.firePots : e.shot} ${esc(a.name)}`).join(' ');
    const empty = e.shot < per && e.firePots < per ? ' <span class="en-warn">no ammunition</span>' : '';
    const pct = e.shotsLeftPct;
    put(parts.stats, `<span class="en-crew${crewWarn}">crew ${e.crew} of ${e.crewNeeded}</span> · ${ammo}${empty} · wear <span class="tool-bar en-wear${pct < 25 ? ' low' : ''}" title="${e.shotsLeft} of ${e.shotsFull} shots left"><i style="width:${pct}%"></i></span> ${e.shotsLeft} shots left`);
    put(parts.last, e.lastTick >= 0
      ? `<span class="en-k">Last shot</span> ${esc(landingWords(e.lastX - e.x, e.lastY - e.y))} <small>${esc(agoWords(world.tick - e.lastTick))}</small>`
      : '<span class="en-k">Last shot</span> none yet');
  }

  // --- the rings where shots landed, the selected weapon's ring, the numbers ---
  let ringKey = '';
  const rings = [];
  function updateRings(cssW, cssH) {
    const tick = world.tick, s = selected();
    let key = `${s ? s.slot : -1}`;
    let inView = 0;
    for (const e of list) {
      const fresh = e.lastTick >= 0 && (tick - e.lastTick < RING_TICKS || e === s);
      if (fresh) key += `|${e.slot}:${e.lastTick}`;
      if (projectPoint(cam.viewProj, e.x + 0.5, e.y + 0.5, e.z, cssW, cssH, P) && P[0] > 0 && P[1] > 0 && P[0] < cssW && P[1] < cssH) inView++;
    }
    if (key !== ringKey) {
      ringKey = key;
      rings.length = 0;
      for (const e of list) {
        if (!(e.lastTick >= 0 && (tick - e.lastTick < RING_TICKS || e === s))) continue;
        const x = e.lastX + 0.5, y = e.lastY + 0.5;
        // On the highest ground under the ring, so a crater's sides do not hide it.
        let z = 0;
        for (const [ox, oy] of [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) z = Math.max(z, surfaceHeight(world, Math.max(0, Math.min(world.width - 0.01, x + ox)), Math.max(0, Math.min(world.height - 0.01, y + oy)), G));
        rings.push({ x, y, z: z + 0.05, size: 1.9, rgb: e === s ? SEL_RGB : RING_RGB, alpha: 1, t0: e === s ? 0 : e.lastTick, life: e === s ? 0 : RING_TICKS, shape: FX_LANDING });
      }
      if (s) {
        const z = surfaceHeight(world, s.x + 0.5, s.y + 0.5, G);
        rings.push({ x: s.x + 0.5, y: s.y + 0.5, z: z + 0.05, size: 1.7, rgb: SEL_RGB, alpha: 0.9, t0: 0, life: 0, shape: FX_ARC });
      }
      renderer.effects.setMarks('landing', rings);
    }
    // Numbers, when several of the player's weapons are in view: on each weapon and its ring.
    let k = 0;
    if (inView >= 2) {
      for (const e of list) {
        if (!e.ready) continue;
        const n = numberOf(e);
        k = placeNumber(k, n, e.x + 0.5, e.y + 0.5, e.z + 3.2, false, cssW, cssH);
        if (e.lastTick >= 0 && (tick - e.lastTick < RING_TICKS || e === s)) {
          k = placeNumber(k, n, e.lastX + 0.5, e.lastY + 0.5, surfaceHeight(world, e.lastX + 0.5, e.lastY + 0.5, G) + 1.4, true, cssW, cssH);
        }
      }
    }
    for (let j = k; j < numbers.length; j++) numbers[j].show(false);
  }
  function placeNumber(k, n, x, y, z, ring, cssW, cssH) {
    if (!numbers[k]) numbers.push(createWorldLabel(root, 'en-num'));
    const lab = numbers[k];
    lab.html(`<b>${n}</b>`);
    lab.el.classList.toggle('ring', ring);
    lab.show(true);
    lab.place(cam, x, y, z, cssW, cssH);
    return k + 1;
  }

  // --- the selected weapon's "as ordered" line ---
  function updateAim(cssW, cssH) {
    const s = selected();
    if (!s || !s.ready) { aimView.hide(); return; }
    aimView.show([{ weapon: s, dir: s.dir, deg: s.degrees, strength: s.strength }], `${s.slot}:${s.x},${s.y}:${s.dir},${s.degrees},${s.strength}`);
    aimView.place(cssW, cssH);
  }

  // --- messages ---
  const seen = new Map();    // slot -> { gen, ready, armed, shotsLeft, kind, x, y }
  function messages() {
    const en = world.engines;
    const alive = new Set();
    for (const e of list) {
      alive.add(e.slot);
      const per = ENGINES[e.kind].ammo;
      const armed = e.shot >= per || e.firePots >= per;
      const was = seen.get(e.slot);
      const gen = en.gen[e.slot];
      const name = ENGINES[e.kind].name;
      if (was && was.gen === gen) {
        if (!was.ready && e.ready) say(`Your ${name} is ready`, e.x + 0.5, e.y + 0.5);
        if (e.ready && was.armed && !armed && e.fired > 0) say(`Your ${name} is out of ammunition`, e.x + 0.5, e.y + 0.5);
      }
      seen.set(e.slot, { gen, ready: e.ready, armed, shotsLeft: e.shotsLeft, kind: e.kind, x: e.x, y: e.y });
    }
    for (const [slot, was] of seen) {
      if (alive.has(slot) && seen.get(slot).gen === en.gen[slot]) continue;
      if (alive.has(slot)) continue;
      const name = ENGINES[was.kind].name;
      if (was.ready && was.shotsLeft <= 1) say(`Your ${name} is worn out`, was.x + 0.5, was.y + 0.5);
      else say(`Your ${name} was destroyed`, was.x + 0.5, was.y + 0.5);
      seen.delete(slot);
    }
  }

  let last = -1;
  /** Once a frame. */
  function update(now, cssW, cssH) {
    // Workers selected: the weapon is no longer.
    if (sel >= 0 && selection.version !== selVersion && selection.size) sel = -1;
    selVersion = selection.version;
    if (last < 0 || now - last >= REFRESH_MS) {
      last = now;
      listEngines(world, player, list);
      messages();
      refresh(now);
    }
    updateRings(cssW, cssH);
    updateAim(cssW, cssH);
  }

  return {
    update, pick, select, runner, element: line,
    get selected() { const e = selected(); return e ? e.slot : -1; },
    /** For the automated checks: the words on the line now. */
    get lineText() { return line.hidden ? '' : line.textContent.replace(/\s+/g, ' ').trim(); },
    get numbersShown() { return numbers.filter((l) => l.visible).length; },
    get list() { return list; },
    /** Weapon slot e's number on the page (1, 2...), or 0. */
    numberOf(slot) { const e = list.find((r) => r.slot === slot); return e ? numberOf(e) : 0; },
  };
}
