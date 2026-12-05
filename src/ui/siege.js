// The player's siege weapons on the page (milestone 5):
//   - tapping one of the player's weapons selects it (and the workers are deselected): a ring on
//     the ground round it, and a line at the bottom with its kind, its three settings and how long
//     ago they arrived, its crew, its ammunition, its wear, where its last shot landed in plain
//     words, and its helper jobs (jobs and rounds: every job repeats by itself, round after round):
//     "Edit a runner's orders" (the editor, on a new job holding the walk from the door toward it
//     and a Carry orders step with its present settings: a runner carries the same orders again
//     every round until its job is changed), "Crew's scroll" (Make ammunition at the castle, the
//     walk to the weapon, Supply weapon, Fire until the ammunition is gone), and "Send back to
//     waiting" for the workers carrying orders (they walk home and wait with no job);
//   - while it is selected, the "as ordered" line of its settings (aimview.js);
//   - for each of the player's weapons, a ring on the ground where its last shot landed, fading
//     over about 20 seconds (always shown for the selected one); numbered, on the ring and on the
//     weapon, when several weapons are in view. This is what the player aims by;
//   - messages: a weapon is ready, out of ammunition, worn out (or destroyed).
// Nothing here changes the world; the runner's scroll is saved by the editor, through commands.
// What is shown comes from listEngines (roster.js), which never gives a weapon's secret character.

import { ENGINES, AMMUNITION, RESOURCES, TICKS_PER_SECOND, AMMO_SHOT } from '../sim/constants.js';
import { listEngines } from '../sim/roster.js';
import { D_MOVE, D_ORDERS, D_FIRE, D_MAKE_AMMO, D_SUPPLY } from '../sim/directive-table.js';
import { W_NONE } from '../sim/constants.js';
import { stepBase } from '../sim/scrolls.js';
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
const EMPTY_TICKS = 5 * TICKS_PER_SECOND;  // empty this long before "out of ammunition" is said

/** A weapon's name with a capital and its number: "Catapult 2". */
export function weaponName(kind, number) {
  const n = ENGINES[kind] ? ENGINES[kind].name : 'weapon';
  return `${n[0].toUpperCase()}${n.slice(1)} ${number}`;
}

/**
 * The walk from the door (gx, gy: the home tile) toward weapon `e` (a listEngines record), worked
 * out from where it stands: two straight compass legs, the last one with no limit (the next step
 * walks on that way until the weapon is within the area round the worker, and then straight to
 * it).
 */
export function walkToward(e, gx, gy) {
  const dx = e.x - gx, dy = e.y - gy, steps = [];
  if (!dx && !dy) return steps;
  const legs = twoLegs(dx, dy);
  if (legs.straight > 0) steps.push([D_MOVE, legs.first, 0, 0, LIMIT_TILES, Math.min(legs.straight, 60)]);
  steps.push([D_MOVE, legs.second, 0, 0, LIMIT_NONE, 0]);
  return steps;
}

/**
 * A runner's job for weapon `e` (jobs and rounds): the walk to it from the door, Carry orders with
 * its present settings (for the player to change). The rules bring it home and send it again, so
 * it carries the same orders every round until its job is changed.
 */
export function runnerSteps(e, gx, gy) {
  return [...walkToward(e, gx, gy), [D_ORDERS, e.dir, e.degrees, e.strength, LIMIT_NONE, 0]];
}

/**
 * A crew's job for weapon `e` (the template "Siege crew" finds a weapon only within the area round
 * the worker, so it suits one near the castle; this one is worked out from where the weapon
 * stands): Make ammunition (plain shot, at the castle, where every round starts), the walk to the
 * weapon, Supply weapon, Fire for as long as it has ammunition. Then home, and again.
 */
export function crewSteps(e, gx, gy) {
  return [
    [D_MAKE_AMMO, AMMO_SHOT, 0, 0, LIMIT_NONE, 0], ...walkToward(e, gx, gy),
    [D_SUPPLY, 0, 0, 0, LIMIT_NONE, 0], [D_FIRE, 0, 0, 0, LIMIT_NONE, 0],
  ];
}

/** The slots of player p's workers on a job that carries orders (a Carry orders step in its main list). */
export function runnerSlots(world, p) {
  const ws = world.workers, out = [];
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== p || ws.scroll[i] < 0) continue;
    const sc = world.scrolls[ws.scroll[i]];
    for (let k = 0; k < sc.len[0]; k++) if (sc.steps[stepBase(0, k)] === D_ORDERS) { out.push(i); break; }
  }
  return out;
}

/**
 * root: the HUD. world, player, cam, renderer, pic(name, px), say(text, x, y) (a message),
 * focus(x, y), openRunner({ steps, name }) (the editor), selection (the workers', to clear it),
 * issue(command) (the page's one door into the world: "Send back to waiting"), touch.
 */
export function createSiegePanel(root, { world, player, cam, renderer, pic, say, focus, openRunner, selection, issue = () => false, touch = false }) {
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
    <div class="sel-extra"><button type="button" class="en-runner" title="Write a runner's job: walk to this weapon and give it new orders. A runner carries the same orders again every round, until its job is changed."><span class="long">Edit a runner's orders</span><span class="short">Runner…</span></button><button type="button" class="en-crew-btn" title="Write a crew's job for this weapon: shot made at the castle, the walk to it, supply it, fire until the shot is gone; then again"><span class="long">Crew's scroll</span><span class="short">Crew…</span></button><button type="button" class="en-back" title="The workers carrying orders walk home and wait there with no job" hidden><span class="long">Send runners back to waiting</span><span class="short">Runners back</span> <b class="en-back-n"></b></button></div>`;
  root.appendChild(line);
  const q = (s) => line.querySelector(s);
  const parts = { pic: q('.en-pic'), name: q('.en-name'), state: q('.en-state'), orders: q('.en-orders'), stats: q('.en-stats'), last: q('.en-last') };
  const shown = new Map();
  const put = (el, html) => { if (shown.get(el) !== html) { shown.set(el, html); el.innerHTML = html; } };
  q('.en-runner').addEventListener('click', (e) => { runner(); e.currentTarget.blur(); });
  q('.en-crew-btn').addEventListener('click', (e) => { crew(); e.currentTarget.blur(); });
  const backBtn = q('.en-back'), backN = q('.en-back-n');
  backBtn.addEventListener('click', (e) => { sendBack(); e.currentTarget.blur(); });

  /** The workers carrying orders get no job: they walk home and wait there. */
  function sendBack() {
    const slots = runnerSlots(world, player);
    if (!slots.length) return false;
    const ok = issue({ t: 'assign', p: player, workers: slots.map((i) => world.workers.gen[i] * 65536 + i), id: -1 });
    last = -1;
    return ok;
  }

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

  function crew() {
    const e = selected();
    const c = world.castles.find((k) => k.owner === player);
    if (!e || !c) return false;
    return openRunner({ steps: crewSteps(e, c.gateX, c.gateY), name: `Crew for ${weaponName(e.kind, numberOf(e)).toLowerCase()}` });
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
      q('.en-runner').disabled = true; q('.en-crew-btn').disabled = true;
      return;
    }
    q('.en-runner').disabled = false; q('.en-crew-btn').disabled = false;
    const runners = runnerSlots(world, player).length;
    if (backBtn.hidden !== (runners === 0)) backBtn.hidden = runners === 0;
    put(backN, runners ? String(runners) : '');
    put(parts.state, e.fired ? `fired ${e.fired} ${e.fired === 1 ? 'shot' : 'shots'}` : 'ready');
    const ago = agoWords(world.tick - e.settingsTick);
    put(parts.orders, `<span class="en-k">Orders</span> <b>${esc(settingsWords(e.dir, e.degrees, e.strength))}</b> <small class="en-ago">${e.fired || e.settingsTick > 0 ? `arrived ${ago}` : ''}</small>`);
    const crewWarn = e.crew < e.crewNeeded ? ' warn' : '';
    const per = row.ammo;
    const ammo = AMMUNITION.map((a, k) => `<span class="en-ammo" title="${esc(a.name)}">${pic(AMMO_ICONS[k], 13)}${k ? e.firePots : e.shot}<span class="long"> ${esc(a.name)}</span></span>`).join(' ');
    const empty = e.shot < per && e.firePots < per ? ' <span class="en-warn">no ammunition</span>' : '';
    const pct = e.shotsLeftPct;
    put(parts.stats, `<span class="en-crew${crewWarn}">crew ${e.crew}<span class="long"> of </span><span class="short">/</span>${e.crewNeeded}</span> · ${ammo}${empty} · <span class="long">wear </span><span class="tool-bar en-wear${pct < 25 ? ' low' : ''}" title="${e.shotsLeft} of ${e.shotsFull} shots left"><i style="width:${pct}%"></i></span> ${e.shotsLeft}<span class="long"> shots</span> left`);
    put(parts.last, e.lastTick >= 0
      ? `<span class="en-k">Last shot</span> ${esc(landingWords(e.lastX - e.x, e.lastY - e.y))} <small class="en-ago">${esc(agoWords(world.tick - e.lastTick))}</small>`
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
    // In the cutaway, nothing on the side taken away is labelled.
    const v = renderer.view;
    if (v.mode === 1 && v.plane[0] * x + v.plane[1] * y + v.plane[2] * z > v.plane[3]) return k;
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
      // Out of ammunition: said once it has stayed empty a few seconds (a crew bringing the next
      // load at once would make it say so after every load), and again only after it was armed.
      let emptySince = was && was.gen === gen ? was.emptySince : -1, told = was && was.gen === gen ? was.told : false;
      if (armed || !e.ready || e.fired === 0) { emptySince = -1; told = false; }
      else if (emptySince < 0) emptySince = world.tick;
      if (was && was.gen === gen) {
        if (!was.ready && e.ready) say(`Your ${name} is ready`, e.x + 0.5, e.y + 0.5);
        if (emptySince >= 0 && !told && world.tick - emptySince >= EMPTY_TICKS) { say(`Your ${name} is out of ammunition`, e.x + 0.5, e.y + 0.5); told = true; }
      }
      seen.set(e.slot, { gen, ready: e.ready, armed, shotsLeft: e.shotsLeft, kind: e.kind, x: e.x, y: e.y, emptySince, told });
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
    update, pick, select, runner, crew, sendBack, element: line,
    get selected() { const e = selected(); return e ? e.slot : -1; },
    /** For the automated checks: the words on the line now. */
    get lineText() { return line.hidden ? '' : line.textContent.replace(/\s+/g, ' ').trim(); },
    get numbersShown() { return numbers.filter((l) => l.visible).length; },
    get list() { return list; },
    /** Weapon slot e's number on the page (1, 2...), or 0. */
    numberOf(slot) { const e = list.find((r) => r.slot === slot); return e ? numberOf(e) : 0; },
  };
}
