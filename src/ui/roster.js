// The roster (PLAN 4.4, the owner's mockup 5): a panel over the game listing the player's jobs,
// each with how many workers are on it and its share, how many are on each of its steps
// right now (scrollStepCounts), how many of them walk home (jobs and rounds: at the end of a round
// or after giving it up), its stuck workers, and an Edit button; below, how many workers are
// waiting at the castle with no job, walking home, halted, on custom orders and stuck. Tapping a number selects those
// workers (the stuck ones also bring the camera to them). A Buildings part lists the player's
// storage huts, smelters and building sites, a site with what has been delivered and what is
// missing; tapping one brings the camera there. A Castle part (milestone 4) lists the player's
// damaged pieces, most damaged first, and the fallen ones waiting to be rebuilt, with what has
// been delivered; tapping one goes there too. A Siege part (milestone 5) lists the player's siege
// weapons with their orders, crew, ammunition and wear (tapping one selects it), and the foot
// counts the armed workers. It is rewritten twice a second while open, and only where a number
// changed.

import { DIRECTIVES } from '../sim/directive-table.js';
import { LISTS, MAX_STEPS, STEP_SIZE, W_NONE, PIECES, RESOURCES } from '../sim/constants.js';
import { HOME_NONE, HOME_RETRY, HOME_GO_STEP } from '../sim/workers.js';
import { stepBase } from '../sim/scrolls.js';
import { createRoster, fillRoster, scrollStepCounts, listBuildings, listRuins, listEngines } from '../sim/roster.js';
import { ENGINES, AMMUNITION, WEAPON_HANDS } from '../sim/constants.js';
import { ENGINE_ICONS, AMMO_ICONS } from '../render/markers.js';
import { settingsWords } from './aim.js';
import { weaponName } from './siege.js';
import { P_STANDING } from '../sim/piece-store.js';
import { BUILDING_ICONS, PIECE_ICONS } from '../render/markers.js';
import { pieceName } from './castle.js';
import { buildingName, siteLong } from './sites.js';
import { stepIcon } from '../render/markers.js';
import { shelfSlots, workersWhere, setWant } from './orders.js';
import { stepWords } from './scroll-model.js';
import { esc, GATE_SVG, shareTitle, nextShare } from './shelf.js';

const REFRESH_MS = 500;
const LIST_MARKS = ['', '▲', '⚑'];

/**
 * root: the HUD element. ctx: { world, player, issue }. pic(name, px). select(slots, focus): make
 * these the selection. edit({ mode, id }): open the editor. changed(): a share was changed here
 * (the page refreshes the shelf).
 */
export function createRosterPanel(root, { ctx, pic, select, edit, focus = () => {}, selectEngine = () => {}, changed = () => {} }) {
  const { world, player } = ctx;
  const el = document.createElement('div');
  el.className = 'panel roster';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Roster');
  el.innerHTML = `
    <div class="ro-head"><h2>Roster</h2><span class="ro-sum"></span><span class="ro-gate"></span>
      <button type="button" class="ro-close" aria-label="Close" title="Close (Esc)">×</button></div>
    <div class="ro-table"></div>
    <div class="ro-foot"></div>
    <div class="ro-blds"></div>
    <p class="ro-tip">Tap a number to select those workers. ▲ = in "when stuck", ⚑ = in "when complete", ↩ = walking home. Workers are divided between jobs in proportion to their shares; they change job when they come home.</p>`;
  root.appendChild(el);
  const table = el.querySelector('.ro-table'), foot = el.querySelector('.ro-foot'), bldEl = el.querySelector('.ro-blds');
  const blds = [];
  const sum = el.querySelector('.ro-sum'), gateEl = el.querySelector('.ro-gate');
  const counts = createRoster(), perStep = new Int32Array(LISTS * MAX_STEPS);
  let homeBy = new Int32Array(64);
  // Walking home (any reason but its own Go home step, which is a step) or waiting to try again.
  const walkingHome = (i, ws) => ws.homeWhy[i] !== HOME_NONE && ws.homeWhy[i] !== HOME_RETRY && ws.homeWhy[i] !== HOME_GO_STEP;
  let open = false, last = -1;
  // What each part shows now: a part is rewritten only when its own words change, so a tap on
  // one part is not lost to a rewrite caused by another.
  const shown = new Map();
  const put = (el, html, text = false) => {
    if (shown.get(el) === html) return;
    shown.set(el, html);
    if (text) el.textContent = html; else el.innerHTML = html;
  };

  function cell(l, k, sc, n) {
    const b = stepBase(l, k), st = sc.steps, row = DIRECTIVES[st[b]];
    const words = stepWords(Array.from(st.subarray(b, b + STEP_SIZE)));
    return `<button type="button" class="ro-step cat-${row ? row.category : 'move'}${n ? '' : ' zero'}" data-sel="step" data-l="${l}" data-k="${k}" title="${esc(words)}: ${n} now">
      <span class="ico">${pic(stepIcon(st[b], st[b + 1], st[b + 2]), 13)}</span><span class="w">${LIST_MARKS[l]}${esc(words)}</span><b>${n}</b></button>`;
  }

  // One row per job, kept by scroll id; each part of a row (name, count, share, steps, end) is
  // rewritten only when its own words change, so a tap on the share's plus is never lost to a
  // rewrite of the step counts beside it (the fault of milestone 3).
  const rows = new Map();
  const empty = document.createElement('p');
  empty.className = 'ro-none';
  empty.textContent = 'No jobs yet. "New scroll" on the shelf writes one.';
  function rowFor(id) {
    let r = rows.get(id);
    if (r) return r;
    const row = document.createElement('div');
    row.className = 'ro-row';
    row.dataset.id = String(id);
    row.innerHTML = `<div class="ro-name"></div>
      <div class="ro-mid"><button type="button" class="ro-count" data-sel="all"></button>
        <span class="want ro-want" title="This job's share of the workers"><button type="button" class="want-minus" aria-label="Smaller share">−</button><span class="want-v"></span><button type="button" class="want-plus" aria-label="Bigger share">+</button></span></div>
      <div class="ro-steps"></div>
      <div class="ro-end"></div>`;
    r = {
      el: row, name: row.querySelector('.ro-name'), count: row.querySelector('.ro-count'), want: row.querySelector('.ro-want'),
      wantV: row.querySelector('.want-v'), steps: row.querySelector('.ro-steps'), end: row.querySelector('.ro-end'), cls: '', style: '',
    };
    rows.set(id, r);
    return r;
  }

  function build() {
    fillRoster(world, player, counts);
    const slots = shelfSlots(world, player);
    const gate = world.gateScroll[player];
    // Per job, its workers walking home now.
    if (homeBy.length < world.scrolls.length) homeBy = new Int32Array(world.scrolls.length * 2);
    homeBy.fill(0);
    const ws = world.workers;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === player && ws.scroll[i] >= 0 && walkingHome(i, ws)) homeBy[ws.scroll[i]]++;
    const seen = new Set();
    let prev = null;
    for (const s of slots) {
      const sc = world.scrolls[s];
      seen.add(sc.id);
      const r = rowFor(sc.id);
      // In the order of the shelf.
      const want = prev ? prev.nextSibling : table.firstChild;
      if (want !== r.el) table.insertBefore(r.el, want);
      prev = r.el;
      r.el.dataset.slot = String(s);
      const cls = `ro-row${sc.id === gate ? ' gate' : ''}`;
      if (r.cls !== cls) { r.cls = cls; r.el.className = cls; }
      const style = `var(--scroll-${sc.colour})`;
      if (r.style !== style) { r.style = style; r.el.style.setProperty('--sc', style); }
      scrollStepCounts(world, s, perStep);
      let cells = '';
      for (let l = 0; l < LISTS; l++) for (let k = 0; k < sc.len[l]; k++) {
        const n = perStep[l * MAX_STEPS + k];
        if (l > 0 && n === 0) continue; // the extra lists only when someone is in them
        cells += cell(l, k, sc, n);
      }
      const stuck = counts.stuck[s], home = homeBy[s];
      if (home) cells += `<button type="button" class="ro-step ro-home" data-sel="home" title="Walking home: ${home} now">↩ <span class="w">walking home</span><b>${home}</b></button>`;
      put(r.name, `<b>${esc(sc.name)}</b>${sc.id === gate ? `<span class="gate-mark" title="New workers get this">${GATE_SVG}</span>` : ''}`);
      const n = counts.followers[s];
      put(r.count, `${pic('hood', 13)}<b>${n}</b>`);
      r.count.title = `${n} on it: select everyone on it`;
      put(r.wantV, sc.want >= 0 ? `<b>${sc.want}</b><small>share</small>` : '<b class="none">none</b><small>share</small>');
      if (r.want.classList.contains('off') !== (sc.want < 0)) { r.want.classList.toggle('off', sc.want < 0); r.want.title = shareTitle(sc.want); }
      put(r.steps, cells || '<span class="ro-none">no steps: its workers walk home and wait</span>');
      put(r.end, `${stuck ? `<button type="button" class="ro-stuck" data-sel="stuck" title="Select the stuck ones and go to them">▲ ${stuck} · go</button>` : ''}
        <button type="button" class="ro-edit" title="Edit this scroll">Edit</button>`);
    }
    for (const [id, r] of rows) if (!seen.has(id)) { r.el.remove(); rows.delete(id); }
    if (!slots.length) { if (empty.parentNode !== table) table.appendChild(empty); } else if (empty.parentNode === table) empty.remove();
    const f = [
      ['idle', 'Waiting at the castle', counts.idle], ['walking', 'Walking home', counts.walkingHome], ['halted', 'Halted', counts.halted],
      ['custom', 'On custom orders', counts.onCustom], ['stuckAll', 'Stuck', counts.stuckTotal],
    ];
    if (counts.raw) f.push(['raw', 'Without orders', counts.raw]);
    f.push(['armed', 'Armed', counts.fighters], ['fighting', 'Fighting now', counts.fighting]);
    // Keep archers (0.1.01): inside the keep, off the map; a tap selects them for other orders.
    if (counts.archers) f.push(['archers', 'Archers in the keep', counts.archers]);
    const footHtml = f.map(([key, label, n]) => `<button type="button" class="ro-group${key === 'stuckAll' && n ? ' warn' : ''}${n ? '' : ' zero'}" data-group="${key}">${label} <b>${n}</b></button>`).join('');
    const gateSc = slots.find((s) => world.scrolls[s].id === gate);
    const gateHtml = gateSc !== undefined ? `${GATE_SVG}new workers: <b>${esc(world.scrolls[gateSc].name)}</b>` : '';
    const sumText = `${counts.workers} workers · ${slots.length} ${slots.length === 1 ? 'job' : 'jobs'}`;
    // Buildings: finished ones first, then sites.
    listBuildings(world, player, blds);
    const order = blds.slice().sort((a, b) => (b.finished - a.finished) || (a.kind - b.kind));
    const bldHtml = order.length
      ? `<h3>Buildings</h3><div class="ro-bld-list">${order.map((b) => `<button type="button" class="ro-bld${b.finished ? '' : ' site'}" data-x="${b.x}" data-y="${b.y}" title="Go there">${pic(BUILDING_ICONS[b.kind] || 'hut', 15)}<b>${esc(buildingName(b.kind))}</b>${b.finished ? '' : `<span>${esc(siteLong(b))}</span>`}</button>`).join('')}</div>`
      : '<h3>Buildings</h3><p class="ro-none">None yet. A Build step puts one where the worker stands.</p>';
    put(foot, footHtml);
    put(gateEl, gateHtml);
    put(sum, sumText, true);
    put(bldEl, bldHtml + castleHtml() + siegeHtml());
  }

  /**
   * The castle (milestone 4): the player's damaged pieces, most damaged first, and the pieces
   * that fell and wait to be rebuilt, with what has been delivered. Tapping one goes there.
   */
  const ruins = [];
  function castleHtml() {
    const pc = world.pieces, items = [];
    for (let s = 0; s < pc.count; s++) {
      if (pc.state[s] !== P_STANDING || pc.owner[s] !== player || pc.health[s] >= pc.full[s]) continue;
      items.push({ s, share: pc.health[s] / pc.full[s] });
    }
    items.sort((a, b) => a.share - b.share || a.s - b.s);
    listRuins(world, player, ruins);
    if (!items.length && !ruins.length) return '<h3>Castle</h3><p class="ro-none">Every piece of the castle is whole.</p>';
    const at = (x, y, sx, sy) => `data-x="${x + sx / 2 - 0.5}" data-y="${y + sy / 2 - 0.5}"`;
    const damaged = items.map(({ s, share }) => {
      const pct = Math.round(share * 100);
      return `<button type="button" class="ro-bld ro-piece${share < 0.5 ? ' warn' : ''}" ${at(pc.x[s], pc.y[s], pc.sx[s], pc.sy[s])} title="Go there">${pic(PIECE_ICONS[pc.kind[s]] || 'stoneWall', 15)}<b>${esc(pieceName(pc.kind[s]))}</b><span class="ro-health"><i style="width:${pct}%"></i></span><span>${pct}%</span></button>`;
    });
    const fallen = ruins.map((r) => `<button type="button" class="ro-bld ro-ruin" ${at(r.x, r.y, r.sx, r.sy)} title="Go there">${pic(PIECE_ICONS[r.kind] || 'stoneWall', 15)}<b>${esc(pieceName(r.kind))}</b><span>fallen · ${r.got} of ${r.cost} ${esc(RESOURCES[PIECES[r.kind].material].name)} to raise it</span></button>`);
    return `<h3>Castle</h3><div class="ro-bld-list">${damaged.join('')}${fallen.join('')}</div>`;
  }

  /** The player's siege weapons (milestone 5): orders, crew, ammunition, wear. Tapping one selects it. */
  const engines = [];
  function siegeHtml() {
    listEngines(world, player, engines);
    if (!engines.length) return '<h3>Siege</h3><p class="ro-none">No siege weapons yet. "Assemble siege weapon" builds one where the worker stands.</p>';
    return `<h3>Siege</h3><div class="ro-bld-list">${engines.map((e, k) => {
      const name = esc(weaponName(e.kind, k + 1));
      if (!e.ready) {
        const parts = [];
        ENGINES[e.kind].cost.forEach((c, r) => { if (c) parts.push(`${e.got[r]}/${c}`); });
        return `<button type="button" class="ro-bld site ro-engine" data-engine="${e.slot}" title="Select it">${pic(ENGINE_ICONS[e.kind], 15)}<b>${name}</b><span>being assembled · ${parts.join(', ')}</span></button>`;
      }
      const ammo = AMMUNITION.map((a, j) => `${pic(AMMO_ICONS[j], 12)}${j ? e.firePots : e.shot}`).join(' ');
      const crew = e.crew < e.crewNeeded ? `<span class="warn-t">crew ${e.crew}/${e.crewNeeded}</span>` : `crew ${e.crew}/${e.crewNeeded}`;
      return `<button type="button" class="ro-bld ro-engine${e.shotsLeftPct < 25 ? ' warn' : ''}" data-engine="${e.slot}" title="Select it">${pic(ENGINE_ICONS[e.kind], 15)}<b>${name}</b><span>${esc(settingsWords(e.dir, e.degrees, e.strength))} · ${crew} · ${ammo}</span><span class="ro-health" title="${e.shotsLeft} shots left"><i style="width:${e.shotsLeftPct}%"></i></span></button>`;
    }).join('')}</div>`;
  }

  // While a finger or the mouse is held down on the roster nothing is rewritten, so the button
  // under it is still there when it lifts (a click needs the same element at both ends).
  let holding = false;
  el.addEventListener('pointerdown', () => { holding = true; });
  window.addEventListener('pointerup', () => { holding = false; });
  window.addEventListener('pointercancel', () => { holding = false; });

  function update(now) {
    if (!open || holding || now - last < REFRESH_MS) return;
    last = now;
    build();
  }

  function setOpen(on) {
    open = !!on;
    el.hidden = !open;
    root.classList.toggle('roster-open', open);
    if (open) { last = -1; shown.clear(); build(); last = performance.now(); }
    return open;
  }

  /** Selects a group: from a row ('all', 'stuck', 'step' with list l and step k) or the foot. */
  function selectGroup(kind, slot = -1, l = 0, k = 0) {
    let list;
    const stuckOf = (i, ws) => ws.stuckTimer[i] > 0;
    if (kind === 'all') list = workersWhere(world, player, (i, ws) => ws.scroll[i] === slot);
    else if (kind === 'stuck') list = workersWhere(world, player, (i, ws) => ws.scroll[i] === slot && stuckOf(i, ws));
    else if (kind === 'step') list = workersWhere(world, player, (i, ws) => ws.scroll[i] === slot && ws.list[i] === l && ws.step[i] === k && !ws.idle[i] && !ws.homeward[i] && !walkingHome(i, ws) && ws.homeWhy[i] !== HOME_RETRY);
    else if (kind === 'home') list = workersWhere(world, player, (i, ws) => ws.scroll[i] === slot && walkingHome(i, ws));
    else if (kind === 'idle') list = workersWhere(world, player, (i, ws) => ws.idle[i] !== 0);
    else if (kind === 'walking' || kind === 'homeward') list = workersWhere(world, player, (i, ws) => walkingHome(i, ws));
    else if (kind === 'halted') list = workersWhere(world, player, (i, ws) => ws.halted[i] !== 0);
    else if (kind === 'custom') list = workersWhere(world, player, (i, ws) => ws.scroll[i] >= 0 && world.scrolls[ws.scroll[i]].custom);
    else if (kind === 'stuckAll') list = workersWhere(world, player, stuckOf);
    else if (kind === 'raw') list = workersWhere(world, player, (i, ws) => ws.scroll[i] === -2 && ws.state[i] !== W_NONE);
    else if (kind === 'armed') list = workersWhere(world, player, (i, ws) => ws.weapon[i] !== WEAPON_HANDS);
    else if (kind === 'fighting') list = workersWhere(world, player, (i, ws) => ws.fight[i] !== 0);
    else if (kind === 'archers') list = workersWhere(world, player, (i, ws) => ws.inKeep[i] !== 0);
    else list = [];
    select(list, kind === 'stuck' || kind === 'stuckAll');
    return list.length;
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('ro-close')) { setOpen(false); return; }
    if (b.dataset.group) { selectGroup(b.dataset.group); b.blur(); return; }
    if (b.dataset.engine !== undefined) { setOpen(false); selectEngine(Number(b.dataset.engine)); b.blur(); return; }
    if (b.classList.contains('ro-bld')) { focus(Number(b.dataset.x) + 0.5, Number(b.dataset.y) + 0.5); b.blur(); return; }
    const row = b.closest('.ro-row');
    if (!row) return;
    const slot = Number(row.dataset.slot);
    if (b.classList.contains('ro-edit')) { setOpen(false); edit({ mode: 'edit', id: Number(row.dataset.id) }); return; }
    if (b.classList.contains('want-minus') || b.classList.contains('want-plus')) {
      stepShare(Number(row.dataset.id), b.classList.contains('want-plus') ? 1 : -1);
      b.blur();
      return;
    }
    if (b.dataset.sel) selectGroup(b.dataset.sel, slot, Number(b.dataset.l || 0), Number(b.dataset.k || 0));
    b.blur();
  });

  /**
   * A bigger (+1) or smaller (-1) share for job `id`, as the card's minus and plus give it (the
   * same `want` command, the same steps: from none, plus starts at its workers now).
   */
  function stepShare(id, d) {
    const s = shelfSlots(world, player).find((k) => world.scrolls[k].id === id);
    if (s === undefined) return false;
    fillRoster(world, player, counts);
    const next = nextShare(world.scrolls[s].want, counts.followers[s] || 0, d);
    if (next === null) return false;
    const ok = setWant(ctx, id, next);
    refreshSoon();
    changed();
    return ok;
  }

  /** Rewrite what changed at the next update (a share was changed on a card). */
  function refreshSoon() { last = -1e9; }

  return {
    update, setOpen, toggle: () => setOpen(!open), selectGroup, stepShare, refreshSoon, element: el,
    get isOpen() { return open; },
  };
}
