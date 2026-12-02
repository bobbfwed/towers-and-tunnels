// The scroll shelf (PLAN 4.4, the owner's mockup 3): the strip along the bottom of the screen with
// one card per named scroll of the player, in the order they were made, a "Roster" button at the
// start and a "New scroll" card at the end. A card shows the scroll's name, its main steps as
// small squares in the colours of their categories, how many workers follow it, an orange badge
// with how many of them are stuck, and a gate mark on the scroll new workers get.
//   - tap the count: its followers become the selection;
//   - tap the stuck badge: the stuck ones become the selection and the camera goes to them;
//   - with workers selected, "Hand out" gives them the scroll;
//   - with a mouse, a card can be dragged onto the 3D view: onto a worker (that worker), onto the
//     player's own keep or gate (new workers get it), anywhere else (the selection);
//   - tap the card (or its menu button): Edit, Copy, New workers get this, Delete.
// Every action is a command through orders.js; counts come from fillRoster, a few times a second.
// Cards are kept by scroll id and only the parts that changed are rewritten, so a tap is never
// lost to a refresh and nothing is written while nothing changes.

import { DIRECTIVES } from '../sim/directive-table.js';
import { STEP_SIZE } from '../sim/constants.js';
import { stepBase } from '../sim/scrolls.js';
import { createRoster, fillRoster } from '../sim/roster.js';
import { shelfSlots, handOut, setGate, deleteScroll, copyScroll, workersWhere } from './orders.js';
import { stepWords } from './scroll-model.js';
import { ask } from './ask.js';

const REFRESH_MS = 250;
const DRAG_START_PX = 6;
export const GATE_SVG = '<svg class="gate-svg" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 14.5V3h2.2v1.8h1.8V3h5v1.8h1.8V3h2.2v11.5H10V11a2 2 0 0 0-4 0v3.5z"/></svg>';
export const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/**
 * root: the HUD element. ctx: { world, player, issue }. selection (ui/select.js). pic(name, px):
 * an icon of the marker sheet as HTML. Callbacks to the page:
 *   edit({ mode: 'new' | 'edit', id })   open the editor
 *   roster()                             open or close the roster
 *   select(slots, focus)                 make these slots the selection (focus: move the camera)
 *   dropTarget(sx, sy, id)               while a card is dragged over the view: { kind, text } or null
 *   drop(sx, sy, id)                     a card was dropped on the view
 *   changed()                            a command was issued (the page refreshes what shows it)
 */
export function createShelf(root, { ctx, selection, pic, edit, roster: openRoster, select, dropTarget, drop, changed = null }) {
  const { world, player } = ctx;
  const el = document.createElement('div');
  el.className = 'panel shelf';
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', 'Scroll shelf');
  el.innerHTML = `
    <button type="button" class="shelf-roster" title="Roster: every scroll and who is on each step">
      <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M2.5 8h15M2.5 12.5h15M8 3v14"/></svg>
      <span>Roster</span>
    </button>
    <div class="shelf-cards"></div>
    <button type="button" class="card card-new" title="Write a new scroll"><span class="plus">+</span><span>New scroll</span></button>`;
  root.appendChild(el);
  const rosterBtn = el.querySelector('.shelf-roster');
  const cardsEl = el.querySelector('.shelf-cards');
  const newCard = el.querySelector('.card-new');

  const menu = document.createElement('div');
  menu.className = 'panel card-menu-pop';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  root.appendChild(menu);

  const ghost = document.createElement('div');
  ghost.className = 'card-ghost';
  ghost.hidden = true;
  root.appendChild(ghost);
  const hint = document.createElement('div');
  hint.className = 'drop-hint';
  hint.hidden = true;
  root.appendChild(hint);

  const counts = createRoster();
  const cards = new Map(); // id -> { el, parts..., shown: {} }
  let lastRefresh = -1, lastVersion = -1, menuFor = -1;

  // --- building and refreshing cards ---
  function makeCard(id) {
    const c = document.createElement('div');
    c.className = 'card';
    c.dataset.id = String(id);
    c.innerHTML = `
      <div class="card-top"><span class="squares"></span><span class="gate-mark" title="New workers get this scroll">${GATE_SVG}</span>
        <button type="button" class="card-more" aria-label="Scroll menu" title="Edit, copy, gate, delete">⋯</button></div>
      <div class="card-name"></div>
      <div class="card-foot">
        <button type="button" class="count" title="Select the workers on this scroll">${pic('hood', 13)}<b>0</b></button>
        <button type="button" class="stuck" title="Select the stuck ones and go to them" hidden>▲ <b>0</b><span class="long"> stuck</span></button>
        <button type="button" class="hand" title="Give this scroll to the selected workers">Hand out</button>
      </div>`;
    const rec = {
      el: c, squares: c.querySelector('.squares'), name: c.querySelector('.card-name'),
      count: c.querySelector('.count b'), stuck: c.querySelector('.stuck'), stuckN: c.querySelector('.stuck b'),
      shown: { steps: null, name: null, count: null, stuck: null, gate: null, sel: null, colour: null },
    };
    cards.set(id, rec);
    return rec;
  }

  function stepsKey(sc) {
    return Array.from(sc.steps.subarray(0, sc.len[0] * STEP_SIZE)).join(',');
  }

  /** The scroll slot all selected workers follow, or -1. */
  function selectedScroll() {
    const slots = selection.liveSlots();
    if (!slots.length) return -1;
    const s = world.workers.scroll[slots[0]];
    return slots.every((i) => world.workers.scroll[i] === s) ? s : -1;
  }

  function refresh() {
    fillRoster(world, player, counts);
    const slots = shelfSlots(world, player);
    const seen = new Set();
    const selSlot = selectedScroll();
    let prev = null;
    for (const s of slots) {
      const sc = world.scrolls[s];
      seen.add(sc.id);
      const c = cards.get(sc.id) || makeCard(sc.id);
      // Keep the order: each card right after the one before it. (The "New scroll" card stands
      // outside the scrolling row, so it is always in reach however many scrolls there are.)
      const want = prev ? prev.nextSibling : cardsEl.firstChild;
      if (want !== c.el) cardsEl.insertBefore(c.el, want);
      prev = c.el;
      const sh = c.shown;
      const key = stepsKey(sc);
      if (sh.steps !== key) {
        sh.steps = key;
        let html = '';
        for (let k = 0; k < sc.len[0]; k++) {
          const b = stepBase(0, k), row = DIRECTIVES[sc.steps[b]];
          html += `<i class="sq cat-${row ? row.category : 'move'}" title="${esc(stepWords(Array.from(sc.steps.subarray(b, b + STEP_SIZE))))}"></i>`;
        }
        c.squares.innerHTML = html;
      }
      if (sh.name !== sc.name) { sh.name = sc.name; c.name.textContent = sc.name; c.el.title = sc.name; }
      if (sh.colour !== sc.colour) { sh.colour = sc.colour; c.el.style.setProperty('--sc', `var(--scroll-${sc.colour})`); }
      const n = counts.followers[s], st = counts.stuck[s];
      if (sh.count !== n) { sh.count = n; c.count.textContent = String(n); c.el.classList.toggle('unfollowed', n === 0); }
      if (sh.stuck !== st) { sh.stuck = st; c.stuckN.textContent = String(st); c.stuck.hidden = st === 0; }
      const gate = world.gateScroll[player] === sc.id;
      if (sh.gate !== gate) { sh.gate = gate; c.el.classList.toggle('gate', gate); }
      const sel = s === selSlot;
      if (sh.sel !== sel) { sh.sel = sel; c.el.classList.toggle('current', sel); }
    }
    for (const [id, c] of cards) if (!seen.has(id)) { c.el.remove(); cards.delete(id); }
    el.classList.toggle('has-sel', selection.size > 0);
    if (menuFor >= 0 && !cards.has(menuFor)) closeMenu();
  }

  function update(now) {
    if (selection.version !== lastVersion || now - lastRefresh >= REFRESH_MS || lastRefresh < 0) {
      lastVersion = selection.version;
      lastRefresh = now;
      refresh();
    }
  }
  /** Refresh at the next update (after a command). */
  const soon = () => { lastRefresh = -1; if (changed) changed(); };

  const slotOfId = (id) => shelfSlots(world, player).find((s) => world.scrolls[s].id === id) ?? -1;

  // --- actions ---
  function selectFollowers(id, stuckOnly) {
    const s = slotOfId(id);
    if (s < 0) return [];
    const list = workersWhere(world, player, (i, ws) => ws.scroll[i] === s && (!stuckOnly || ws.stuckTimer[i] > 0));
    select(list, stuckOnly);
    return list;
  }

  function giveToSelection(id) {
    const ok = handOut(ctx, id, selection.handles());
    soon();
    return ok;
  }

  async function confirmDelete(id) {
    const s = slotOfId(id);
    if (s < 0) return false;
    const sc = world.scrolls[s], n = counts.followers[s];
    const gate = world.gateScroll[player] === id;
    const parts = [];
    parts.push(n === 0 ? 'No worker follows it.' : n === 1 ? 'The worker on it will go home and wait.' : `The ${n} workers on it will go home and wait.`);
    if (gate) parts.push('New workers will go home too, until another scroll is put on the gate.');
    const v = await ask(root, { title: `Delete "${sc.name}"?`, text: parts.join(' '), buttons: [{ label: 'Delete', value: 'yes', kind: 'danger' }] });
    if (v !== 'yes') return false;
    const ok = deleteScroll(ctx, id);
    soon();
    return ok;
  }

  // --- the card menu ---
  function openMenu(id, anchor) {
    const s = slotOfId(id);
    if (s < 0) return;
    menuFor = id;
    const gate = world.gateScroll[player] === id;
    menu.innerHTML = `
      <div class="menu-title"></div>
      <button type="button" data-do="edit">Edit</button>
      <button type="button" data-do="copy">Copy</button>
      <button type="button" data-do="gate">${GATE_SVG}${gate ? 'New workers go home instead' : 'New workers get this'}</button>
      ${selection.size ? `<button type="button" data-do="hand">Hand out to ${selection.size} selected</button>` : ''}
      <button type="button" data-do="followers">Select its workers</button>
      <button type="button" data-do="delete" class="danger">Delete…</button>`;
    menu.querySelector('.menu-title').textContent = world.scrolls[s].name;
    menu.hidden = false;
    const r = anchor.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.left));
    const top = Math.max(8, r.top - mh - 6);
    menu.style.left = `${left}px`; menu.style.top = `${top}px`;
    const first = menu.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  }
  function closeMenu() { menu.hidden = true; menuFor = -1; }

  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-do]');
    if (!b) return;
    const id = menuFor;
    closeMenu();
    runMenu(b.dataset.do, id);
  });
  function runMenu(what, id) {
    if (what === 'edit') edit({ mode: 'edit', id });
    else if (what === 'copy') { copyScroll(ctx, id); soon(); }
    else if (what === 'gate') { setGate(ctx, world.gateScroll[player] === id ? -1 : id); soon(); }
    else if (what === 'hand') giveToSelection(id);
    else if (what === 'followers') selectFollowers(id, false);
    else if (what === 'delete') return confirmDelete(id);
    return true;
  }
  window.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('.card')) closeMenu();
  }, true);
  window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && !menu.hidden) { e.stopPropagation(); closeMenu(); } }, true);

  rosterBtn.addEventListener('click', () => { openRoster(); rosterBtn.blur(); });
  newCard.addEventListener('click', () => { edit({ mode: 'new' }); newCard.blur(); });

  cardsEl.addEventListener('click', (e) => {
    if (suppressClick) { suppressClick = false; return; }
    const cardEl = e.target.closest('.card');
    if (!cardEl || cardEl === newCard) return;
    const id = Number(cardEl.dataset.id);
    const b = e.target.closest('button');
    if (b && b.classList.contains('count')) selectFollowers(id, false);
    else if (b && b.classList.contains('stuck')) selectFollowers(id, true);
    else if (b && b.classList.contains('hand')) giveToSelection(id);
    else if (menuFor === id) closeMenu();
    else openMenu(id, cardEl);
    if (b) b.blur();
  });

  // --- dragging a card onto the 3D view (mouse) ---
  let press = null, dragging = false, suppressClick = false;
  cardsEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const cardEl = e.target.closest('.card');
    if (!cardEl || cardEl === newCard || e.target.closest('.card-more')) return;
    press = { id: Number(cardEl.dataset.id), x: e.clientX, y: e.clientY, el: cardEl, pointerId: e.pointerId };
  });
  window.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.pointerId) return;
    if (!dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_START_PX) return;
      dragging = true;
      closeMenu();
      const s = slotOfId(press.id);
      ghost.innerHTML = `<span class="squares">${press.el.querySelector('.squares').innerHTML}</span><b></b>`;
      ghost.querySelector('b').textContent = s >= 0 ? world.scrolls[s].name : '';
      ghost.hidden = false;
      press.el.classList.add('picked');
      document.body.classList.add('dragging-card');
    }
    ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 10}px) rotate(-3deg)`;
    const overView = !e.target.closest || !e.target.closest('.panel');
    const t = overView ? dropTarget(e.clientX, e.clientY, press.id) : null;
    hint.hidden = !t;
    if (t) {
      hint.textContent = t.text;
      hint.className = `drop-hint ${t.kind}`;
      hint.style.transform = `translate(${e.clientX}px, ${e.clientY - 34}px)`;
    }
  });
  const endDrag = (e) => {
    if (!press || e.pointerId !== press.pointerId) return;
    if (dragging) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (e.type === 'pointerup' && target && target.id === 'view') { drop(e.clientX, e.clientY, press.id); soon(); }
      press.el.classList.remove('picked');
      ghost.hidden = true; hint.hidden = true;
      document.body.classList.remove('dragging-card');
      dropTarget(NaN, NaN, -1); // tells the page the drag is over
    }
    press = null; dragging = false;
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  return {
    update, element: el, refreshSoon: soon,
    /** For automated checks: the shelf's own actions, by scroll id. */
    selectFollowers, giveToSelection, confirmDelete, runMenu, openMenu: (id) => { const c = cards.get(id); if (c) openMenu(id, c.el); }, closeMenu,
    cardOf: (id) => (cards.get(id) ? cards.get(id).el : null),
    get counts() { return counts; },
  };
}
