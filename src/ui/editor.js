// The scroll editor (PLAN 4.4, the owner's mockups 3 and 4): a panel at the side (most of the
// screen on a phone, leaving a strip of the game) for writing one scroll.
//   - at the top the name and a colour, the number of followers, Cancel and Save;
//   - the main list as rows: a grip to drag the row elsewhere (and up and down buttons for
//     fingers), the directive's icon and name, its options as chips, a remove button; a Repeat
//     shows as a bracket down the side of the rows it covers, whose top end can be dragged;
//   - jobs and rounds (PLAN section 2): the main list is "the way out and the work"; under it, in
//     grey, what the rules do next (walks home the way it came, unloads, starts again); a gentle
//     note on a last step that is not needed (Go home, a Repeat back to the first step) and on a
//     round that never ends (a last Move with no limit);
//   - the "when stuck" and "when complete" lists below;
//   - at the side, two tabs: the palette of directives by category (tap adds to the list that
//     has the focus, drag puts it at a place) and the options of the focused step (a compass
//     turned with the camera for a direction, the resources, on or off, a number in seconds or
//     tiles, "for ever" or a count for Repeat);
//   - every step the rules would refuse is marked with a sentence; Save waits until the scroll is
//     valid (checkModel, which is the rules' own checkScrollDef);
//   - while it is open, the path preview of one whole round: a dotted line on the ground where a
//     worker following the list as it stands walks out from the door and works, then the way home
//     in a lighter colour, and how the round ends (preview.js, on a copy of the world, up to 90
//     seconds of the worker's time), and an arrow on the ground for a focused direction.
// Everything the editor shows about a directive comes from the DIRECTIVES table. Saving goes
// through orders.js (commands), after the "all followers or only the selected" question.

import { DIRECTIVES } from '../sim/directive-table.js';
import {
  RESOURCES, MATERIALS, DIG_NEVER, DIR_DX, DIR_DY, LIMIT_NONE, LIMIT_TICKS, LIMIT_TILES, BUILDINGS, TOOLS,
  TOOL_TIERS, SENSE_RADIUS, PIECES, DEFENCES, REPAIR_GROUPS,
  SCROLL_COLOURS, NAME_MAX, MAX_SCROLLS, TICKS_PER_SECOND, DIR_KEEP,
  HAND_WEAPONS, ATTACK_TARGETS, ENGINES, AMMUNITION, REINFORCE_WHAT, AIM_DEGREES_MAX, STRENGTH_MIN, STRENGTH_MAX,
} from '../sim/constants.js';
import { listEngines } from '../sim/roster.js';
import { findScroll, countScrolls } from '../sim/scrolls.js';
import {
  stepIcon, RESOURCE_ICONS, BUILDING_ICONS, TOOL_ICONS, DEFENCE_ICONS, REPAIR_ICONS,
  WEAPON_ICONS, ENGINE_ICONS, AMMO_ICONS, TARGET_ICONS, REINFORCE_ICONS,
} from '../render/markers.js';
import { standHeight } from '../render/standing.js';
import { createMarkList, SHAPE_DOT, SHAPE_ARROW, SHAPE_RING, SHAPE_CROSS, SHAPE_SQUARE } from '../render/trail.js';
import {
  createModel, modelFromRecord, toDef, addStep, removeStep, moveStep, setArg, setLimit,
  checkModel, argMax, argWords, limitWords, stepWords, secondsText, secondsToTicks, ticksToSeconds,
  screenAngle, upDir, DIR_NAMES, SLOPE_NAMES, CATEGORIES, CATEGORY_NAMES, newName, copyName, stepLooks,
  defenceName, defenceCost, repairName, degreesText, reinforceName, roundNotes, ROUND_WORDS, KEEP_GOING,
  GO_HOME_HINT, LIST_NAMES, offeredLimits,
} from './scroll-model.js';
import { createAimView } from './aimview.js';
import { projectPoint } from './labels.js';
import { saveScroll, shelfNames } from './orders.js';
import { createPreviewRun, gateStart, sameStart, PV_WALK, PV_GATHER, PV_DIG, PV_STAND, END_WORDS, PREVIEW_TICKS } from './preview.js';
import { createWorldLabel } from './labels.js';
import { ask } from './ask.js';
import { esc } from './shelf.js';

const RES_ICONS = RESOURCE_ICONS;
const PREVIEW_DELAY_MS = 220;      // a pause in the editing before the preview is worked out
const PREVIEW_BUDGET_MS = 4;       // main-program time per frame for a preview in progress
const START_CHECK_MS = 400;        // how often the starting worker's place is looked at
const ARROWS_MAX = 24;             // direction arrows drawn at most (one per selected worker)
const DRAG_PX = 7;
// A short note under a step's options: how the step behaves under the rules of 0.1.01, in plain
// words (keyed by the directive's key, so a step added later simply has none).
const STEP_NOTES = {
  move: 'A wall, a cliff or the map\'s edge ends the walk there, and the next step goes on.',
  collect: 'Fills the load, then the next step. With nothing of it left within 6 tiles it comes home at once.',
  guard: 'Strikes enemy workers within 6 tiles of where it stands, and enemy siege weapons when no worker is near. It never chases further. With a time limit it walks home afterward and comes out again.',
  fight: 'Strikes the enemy workers near it, and enemy siege weapons when no worker is near.',
  keeparcher: 'Walks home and goes into the keep (room for 6). From there it shoots the nearest enemy within 10 tiles; every 5 arrows cost 1 wood from the stock. While an archer is inside, the keep cannot be taken; every direct siege hit on the keep fells one.',
  weapon: 'Skipped when the worker already holds one as good.',
  tool: 'Skipped when the worker already holds one.',
  ammo: 'Skipped when the worker already holds some and the stock cannot pay for more.',
  reinforce: 'Stone to the keep adds to its health. It no longer makes room for more workers: every castle has room for 100.',
};
const KIND_RGB = [[255, 255, 255], [96, 214, 96], [222, 140, 58], [255, 208, 64]]; // walk, gather, dig, stand
const BACK_RGB = [110, 185, 255];  // the way home: light blue, beside the way out
const ACCENT = [240, 166, 58];
const ARROW_SVG = '<svg class="arr" viewBox="-8 -8 16 16" aria-hidden="true"><path d="M0 -6.5 L5 -1 L1.8 -1 L1.8 6 L-1.8 6 L-1.8 -1 L-5 -1 Z"/></svg>';

/**
 * The pieces of Rebuild damage's group g, what they are made of and what raising one again costs,
 * from the table: "door: 20 wood to raise again".
 */
function repairWhat(g) {
  const short = (n) => n.replace(/^stone /, '').replace(/^palisade segment$/, 'palisade');
  return `raised again for ${PIECES.filter((p) => p.group === g)
    .map((p) => `${p.cost} ${RESOURCES[p.material].name} (${short(p.name)})`).join(', ')}`;
}

/** A cost by resource in words: "20 wood", "10 wood, 15 stone". */
function costWords(cost) {
  const parts = [];
  cost.forEach((n, r) => { if (n > 0) parts.push(`${n} ${RESOURCES[r].name}`); });
  return parts.join(', ') || 'free';
}

/**
 * root: the HUD element. ctx: { world, player, issue }. selection, cam, renderer (for the trail
 * layer and the drawn worker positions), pic(name, px). onClose(saved): the editor closed.
 */
export function createEditor(root, { ctx, selection, cam, renderer, pic, onClose = null, onSaved = null, touch = false }) {
  const { world, player } = ctx;
  const el = document.createElement('div');
  el.className = 'panel editor';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Scroll editor');
  el.innerHTML = `
    <div class="ed-head">
      <span class="ed-badge" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M5 3h9a2 2 0 0 1 2 2v1h-2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1h2V5a2 2 0 0 1 2-2" /><path d="M7.5 7.5h4M7.5 10.5h4"/></svg></span>
      <div class="ed-title">
        <small class="ed-kind">Editing scroll</small>
        <div class="ed-name-row">
          <input class="ed-name" type="text" maxlength="40" spellcheck="false" autocomplete="off" aria-label="Name of the scroll">
          <span class="ed-custom-title"></span>
          <span class="ed-colours" role="radiogroup" aria-label="Colour">${Array.from({ length: SCROLL_COLOURS }, (_, c) => `<button type="button" class="sw" data-colour="${c}" style="--sc: var(--scroll-${c})" aria-label="Colour ${c + 1}"></button>`).join('')}</span>
        </div>
      </div>
      <span class="ed-followers"></span>
      <button type="button" class="ed-btn ed-cancel" title="Close without saving (Esc)">Cancel</button>
      <button type="button" class="ed-btn ed-save main" title="Save the scroll">Save</button>
    </div>
    <div class="ed-name-problem" hidden></div>
    <div class="ed-keep" hidden>
      <input class="ed-keep-name" type="text" maxlength="40" spellcheck="false" autocomplete="off" placeholder="Give it a name to keep it" aria-label="Name for these orders">
      <button type="button" class="ed-btn ed-keep-btn" title="Make these orders a named scroll with a card on the shelf; the workers on them stay on them">Add to my scrolls</button>
      <span class="ed-keep-problem"></span>
    </div>
    <div class="ed-body">
      <div class="ed-side">
        <div class="ed-tabs" role="tablist">
          <button type="button" data-tab="palette" role="tab">Directives</button>
          <button type="button" data-tab="options" role="tab">Step</button>
        </div>
        <div class="ed-palette"></div>
        <div class="ed-options" hidden></div>
      </div>
      <div class="ed-lists">
        <div class="ed-list main" data-list="0"><h3>The way out and the work <small class="ed-hint">drag the grip to reorder · × removes</small></h3><div class="rows"></div><p class="ed-round"></p></div>
        <div class="ed-subs">
          <div class="ed-list stuck" data-list="1"><h3><span class="tri">▲</span> When stuck</h3><div class="rows"></div></div>
          <div class="ed-list done" data-list="2"><h3><span class="flag">⚑</span> When complete</h3><div class="rows"></div></div>
        </div>
      </div>
    </div>
    <div class="ed-foot"><span class="ed-preview-note"></span><span class="ed-problems"></span></div>`;
  root.appendChild(el);

  const q = (s) => el.querySelector(s);
  const nameIn = q('.ed-name'), kindEl = q('.ed-kind'), customTitle = q('.ed-custom-title');
  const followersEl = q('.ed-followers'), saveBtn = q('.ed-save'), cancelBtn = q('.ed-cancel');
  const nameProblem = q('.ed-name-problem'), problemsEl = q('.ed-problems'), noteEl = q('.ed-preview-note');
  const paletteEl = q('.ed-palette'), optionsEl = q('.ed-options'), coloursEl = q('.ed-colours');
  const keepEl = q('.ed-keep'), keepIn = q('.ed-keep-name'), keepBtn = q('.ed-keep-btn'), keepProblem = q('.ed-keep-problem');
  const tabs = [...el.querySelectorAll('.ed-tabs button')];
  const listEls = [...el.querySelectorAll('.ed-list')];
  const rowsEls = listEls.map((l) => l.querySelector('.rows'));
  const listsBox = q('.ed-lists');
  // (The words above come from scroll-model.js; set here, since the template was written first.)
  q('.ed-list.main h3').firstChild.textContent = `${LIST_NAMES[0]} `;
  q('.ed-round').textContent = ROUND_WORDS;

  const endLabel = createWorldLabel(root, 'pv-end');
  const marks = createMarkList(256), arrows = createMarkList(32);
  const G = new Float64Array(3);

  // --- state ---
  let open = false, mode = 'new', editId = -1, model = createModel(), original = '';
  let focus = { list: 0, k: -1, arg: -1 };   // the focused row and option (-1: none)
  let tab = 'palette', check = checkModel(model);
  let preview = null, previewDue = 0, previewStart = null, lastStartCheck = 0, previewShown = false;
  let previewMs = 0, previewResult = null, arrowsOn = false, lastTurn = NaN;

  // --- the palette, built once from the table ---
  paletteEl.innerHTML = '<p class="ed-tip">Tap to add to the focused list, or drag into place.</p>' + CATEGORIES.map((cat) => {
    const rows = DIRECTIVES.filter((r) => r.category === cat);
    if (!rows.length) return '';
    return `<div class="pal-group cat-${cat}"><b>${CATEGORY_NAMES[cat] || cat}</b>${rows.map((r) => `<button type="button" class="pal cat-${r.category}" data-d="${r.id}" title="${esc(r.key === 'home' ? `${r.name}: ${GO_HOME_HINT}` : `Add ${r.name}`)}"><span class="ico">${pic(stepIcon(r.id, r.args[0] && r.args[0].kind === 'resource' ? 0 : 0, 2), 14)}</span>${esc(r.name)}</button>`).join('')}</div>`;
  }).join('');
  // Directives in the table but in a category the palette does not know still appear.
  const unknown = DIRECTIVES.filter((r) => !CATEGORIES.includes(r.category));
  if (unknown.length) paletteEl.insertAdjacentHTML('beforeend', `<div class="pal-group"><b>More</b>${unknown.map((r) => `<button type="button" class="pal" data-d="${r.id}">${esc(r.name)}</button>`).join('')}</div>`);

  // --- opening and closing ---
  /**
   * Opens the editor. mode 'new' (a new scroll on the shelf), 'edit' (scroll `id`), 'custom'
   * (one-off orders for the selection, starting from `id`'s steps if given).
   */
  function openEditor({ mode: m = 'new', id = -1, steps = null, name = null, colour = null } = {}) {
    mode = m;
    editId = id;
    const slot = id >= 0 ? findScroll(world, player, id) : -1;
    if (m === 'edit' && slot < 0) return false;
    if (m === 'edit') model = modelFromRecord(world.scrolls[slot]);
    else if (m === 'custom') {
      model = slot >= 0 ? modelFromRecord(world.scrolls[slot]) : createModel();
      model.custom = true;
      model.name = '';
    } else model = createModel({ name: newName(shelfNames(world, player)), colour: countScrolls(world, player, false) % SCROLL_COLOURS });
    // Steps to start from (a selected weapon's "Edit a runner's orders"); the scroll is new.
    if (steps) {
      model.lists[0] = steps.map((st) => st.slice());
      if (name) { const taken = shelfNames(world, player); model.name = taken.includes(name) ? copyName(name, taken) : name; }
      if (colour !== null && colour >= 0 && colour < SCROLL_COLOURS) model.colour = colour;
    }
    original = JSON.stringify(model);
    focus = { list: 0, k: model.lists[0].length ? 0 : -1, arg: -1 };
    tab = 'palette';
    if (steps) {
      const k = model.lists[0].findIndex((st) => DIRECTIVES[st[0]] && DIRECTIVES[st[0]].key === 'orders');
      if (k >= 0) { focus = { list: 0, k, arg: 2 }; tab = 'options'; }
    }
    open = true;
    el.hidden = false;
    root.classList.add('editing');
    kindEl.textContent = m === 'edit' ? (model.custom ? 'Editing custom orders' : 'Editing scroll') : m === 'custom' ? 'Custom orders' : 'New scroll';
    nameIn.hidden = model.custom;
    customTitle.hidden = !model.custom;
    coloursEl.hidden = model.custom;
    nameIn.value = model.name;
    // One-off orders join the shelf when they are given a name (the owner: "maybe I just need to
    // name it, then it will show").
    keepEl.hidden = !model.custom;
    keepIn.value = '';
    keepProblem.textContent = '';
    renderAll();
    schedulePreview(0);
    return true;
  }

  function close(saved = false) {
    if (!open) return;
    open = false;
    el.hidden = true;
    root.classList.remove('editing');
    preview = null; previewResult = null;
    renderer.trail.setFixed(null);
    renderer.trail.setMoving(null);
    aimView.hide();
    arrowsOn = false; previewShown = false;
    endLabel.show(false);
    if (document.activeElement && el.contains(document.activeElement)) document.activeElement.blur();
    if (onClose) onClose(saved);
  }

  const changed = () => JSON.stringify(model) !== original;

  // --- rendering ---
  function renderAll() {
    renderHead();
    renderLists();
    renderSide();
    renderChecks();
  }

  function renderHead() {
    for (const b of coloursEl.querySelectorAll('.sw')) b.classList.toggle('on', Number(b.dataset.colour) === model.colour);
    el.style.setProperty('--sc', `var(--scroll-${model.colour})`);
    const n = selection.size;
    customTitle.textContent = n ? `for ${n} selected` : 'select workers first';
    let text = '';
    if (mode === 'edit') {
      const slot = findScroll(world, player, editId);
      const f = slot >= 0 ? world.scrolls[slot].followers : 0;
      text = `${pic('hood', 13)}<b>${f}</b> ${f === 1 ? 'follower' : 'followers'}`;
    } else if (mode === 'custom') text = `${pic('hood', 13)}<b>${n}</b> selected`;
    if (followersEl.innerHTML !== text) followersEl.innerHTML = text;
    followersEl.hidden = !text;
  }

  function chipHtml(step, k, a, arg) {
    const v = step[1 + a];
    const cls = `chip kind-${arg.kind}${focus.k === k && focus.arg === a ? ' focus' : ''}`;
    switch (arg.kind) {
      case 'direction': return `<button type="button" class="${cls}" data-arg="${a}" data-dir="${v}" title="Direction">${ARROW_SVG}${DIR_NAMES[v]}</button>`;
      case 'heading': return v === DIR_KEEP
        ? `<button type="button" class="${cls} keep" data-arg="${a}" title="Keeps the way it faces">${KEEP_GOING}</button>`
        : `<button type="button" class="${cls}" data-arg="${a}" data-dir="${v}" title="Direction">${ARROW_SVG}${DIR_NAMES[v]}</button>`;
      case 'flag': return `<button type="button" class="${cls}${v ? ' on' : ' off'}" data-arg="${a}" title="${esc(arg.name)}: ${v ? 'on' : 'off'}">${esc(v ? arg.name : `no ${arg.name}`)}</button>`;
      case 'resource': return `<button type="button" class="${cls}" data-arg="${a}" title="${esc(arg.name)}"><i class="dot res-${v}"></i>${esc(RESOURCES[v] ? RESOURCES[v].name : '?')}</button>`;
      case 'step': return `<button type="button" class="${cls} loop" data-arg="${a}" title="Go back to this step">from ${v + 1}</button>`;
      case 'building': return `<button type="button" class="${cls}" data-arg="${a}" title="Which building">${pic(BUILDING_ICONS[v] || 'hut', 14)}${esc(BUILDINGS[v] ? BUILDINGS[v].name : '?')}</button>`;
      case 'tool': return `<button type="button" class="${cls}" data-arg="${a}" title="Which tool">${pic(TOOL_ICONS[v] || 'axe', 14)}${esc(TOOLS[v] ? TOOLS[v].name : '?')}</button>`;
      case 'count': return `<button type="button" class="${cls} loop" data-arg="${a}" title="How many times">${v ? `${v} times` : 'for ever'}</button>`;
      case 'defence': return `<button type="button" class="${cls}" data-arg="${a}" title="Which defence">${pic(DEFENCE_ICONS[v] || 'stoneWall', 14)}${esc(defenceName(v))}</button>`;
      case 'repair': return `<button type="button" class="${cls}" data-arg="${a}" title="What it mends first">${pic(REPAIR_ICONS[v] || 'stoneWall', 14)}${esc(repairName(v))} first</button>`;
      // Milestone 5.
      case 'weapon': return `<button type="button" class="${cls}" data-arg="${a}" title="Which weapon">${pic(WEAPON_ICONS[v] || 'spear', 14)}${esc(HAND_WEAPONS[v] ? HAND_WEAPONS[v].name : '?')}</button>`;
      case 'target': return `<button type="button" class="${cls}" data-arg="${a}" title="What it attacks">${pic(TARGET_ICONS[v] || 'attack', 14)}${esc(ATTACK_TARGETS[v] || '?')}</button>`;
      case 'engine': return `<button type="button" class="${cls}" data-arg="${a}" title="Which siege weapon">${pic(ENGINE_ICONS[v] || 'catapult', 14)}${esc(ENGINES[v] ? ENGINES[v].name : '?')}</button>`;
      case 'ammo': return `<button type="button" class="${cls}" data-arg="${a}" title="Which ammunition">${pic(AMMO_ICONS[v] || 'shot', 14)}${esc(AMMUNITION[v] ? AMMUNITION[v].name : '?')}</button>`;
      case 'reinforce': return `<button type="button" class="${cls}" data-arg="${a}" title="What it reinforces">${pic(REINFORCE_ICONS[v] || 'reinforce', 14)}${esc(REINFORCE_WHAT[v] || '?')}</button>`;
      case 'degrees': return `<button type="button" class="${cls} aim" data-arg="${a}" title="Degrees left or right of the direction">${esc(degreesText(v))}</button>`;
      case 'strength': return `<button type="button" class="${cls} aim" data-arg="${a}" title="How hard it throws">strength ${v}</button>`;
      default: {
        const [text] = argWords(arg, v);
        return `<button type="button" class="${cls}" data-arg="${a}" title="${esc(arg.name)}">${esc(text || `no ${arg.name}`)}</button>`;
      }
    }
  }

  function rowHtml(l, step, k, problem, roundNote = null) {
    const row = DIRECTIVES[step[0]];
    if (!row) return `<div class="row bad" data-k="${k}"><span class="grip">⋮⋮</span><span class="num">${k + 1}</span><span class="dname">?</span><span class="row-btns"><button type="button" class="rm" title="Remove">×</button></span><div class="problem">${esc(problem || '')}</div></div>`;
    const focused = focus.list === l && focus.k === k;
    let chips = row.args.map((arg, a) => chipHtml(step, k, a, arg)).join('');
    // The limit shows only when there is one (tap the row to add one in its options).
    if (step[4] !== LIMIT_NONE || row.limitRequired) {
      const lim = limitWords(step[4], step[5]);
      chips += `<button type="button" class="chip lim${step[4] === LIMIT_NONE ? ' off' : ''}${focused && focus.arg === 3 ? ' focus' : ''}" data-arg="3" title="Limit: time or distance">⏱ ${esc(lim || 'no limit')}</button>`;
    }
    return `<div class="row cat-${row.category}${focused ? ' focus' : ''}${problem ? ' bad' : ''}" data-k="${k}">
      <span class="grip" title="Drag to move">⋮⋮</span><span class="num">${k + 1}</span>
      <span class="ico">${pic(stepIcon(step[0], step[1], step[2]), 14)}</span><span class="dname">${esc(row.name)}</span>
      <span class="chips">${chips}</span>
      <span class="row-btns"><button type="button" class="mv up" title="Move up" aria-label="Move up"${k === 0 ? ' disabled' : ''}>▲</button><button type="button" class="mv down" title="Move down" aria-label="Move down">▼</button><button type="button" class="rm" title="Remove" aria-label="Remove">×</button></span>
      ${stepLooks(step) ? `<div class="note">notices one within ${SENSE_RADIUS} tiles</div>` : ''}
      ${roundNote ? `<div class="note round-note">${esc(roundNote)}</div>` : ''}
      ${problem ? `<div class="problem">${esc(problem)}</div>` : ''}</div>`;
  }

  function renderLists() {
    check = checkModel(model);
    const notes = roundNotes(model);
    for (let l = 0; l < 3; l++) {
      const list = model.lists[l];
      let html = list.map((s, k) => rowHtml(l, s, k, check.steps[l][k], l === 0 ? notes[k] : null)).join('');
      if (check.lists[l]) html += `<div class="list-problem">${esc(check.lists[l])}</div>`;
      if (!list.length) html += `<div class="empty">${l === 2 ? 'nothing more: it walks home' : l === 1 ? 'walks home and starts the round again' : 'no steps yet: add the way out, then the work'}</div>`;
      html += `<div class="add-here${focus.list === l ? ' focus' : ''}">+ ${focus.list === l ? 'tap a directive to add it here' : 'add here'}</div>`;
      rowsEls[l].innerHTML = html;
      listEls[l].classList.toggle('focus', focus.list === l);
    }
    drawBrackets();
    turnChips(true);
  }

  /** The Repeat brackets of the main list (and of the others), down the side of the rows they cover. */
  function drawBrackets() {
    for (let l = 0; l < 3; l++) {
      const box = rowsEls[l], list = model.lists[l];
      const rows = box.querySelectorAll('.row');
      const spans = [];
      list.forEach((s, k) => {
        const row = DIRECTIVES[s[0]];
        if (!row) return;
        row.args.forEach((arg, a) => {
          if (arg.kind !== 'step') return;
          const t = s[1 + a];
          if (t >= 0 && t < k && rows[t] && rows[k]) {
            const times = row.args.findIndex((x) => x.kind === 'count');
            spans.push({ k, t, a, times: times >= 0 ? s[1 + times] : 0 });
          }
        });
      });
      // Inner loops nearer the rows, outer ones further out.
      spans.sort((x, y) => (x.k - x.t) - (y.k - y.t));
      const depth = spans.map(() => 0);
      spans.forEach((sp, i) => {
        for (let j = 0; j < i; j++) if (spans[j].t <= sp.k && sp.t <= spans[j].k) depth[i] = Math.max(depth[i], depth[j] + 1);
      });
      const maxDepth = depth.length ? Math.max(...depth) + 1 : 0;
      box.style.setProperty('--gutter', `${maxDepth ? 14 + maxDepth * 9 : 4}px`);
      let html = '';
      spans.forEach((sp, i) => {
        const top = rows[sp.t].offsetTop + 4, bottom = rows[sp.k].offsetTop + rows[sp.k].offsetHeight - 4;
        const left = (maxDepth - 1 - depth[i]) * 9 + 3;
        html += `<div class="bracket" data-k="${sp.k}" data-a="${sp.a}" style="top:${top}px;height:${bottom - top}px;left:${left}px"><span class="b-grab" title="Drag to change the first step of the loop"></span><span class="b-label">${sp.times ? `×${sp.times}` : '∞'}</span></div>`;
      });
      box.querySelectorAll('.bracket').forEach((b) => b.remove());
      if (html) box.insertAdjacentHTML('beforeend', html);
    }
  }

  /** Turns the direction arrows on chips and the compass to the camera (only when it turned). */
  function turnChips(force = false) {
    const t = Math.round(cam.turn * 180 / Math.PI);
    if (!force && t === lastTurn) return;
    lastTurn = t;
    for (const c of el.querySelectorAll('[data-dir]')) {
      const a = screenAngle(Number(c.dataset.dir), cam.turn) * 180 / Math.PI;
      const svg = c.querySelector('.arr');
      if (svg) svg.style.transform = `rotate(${a.toFixed(1)}deg)`;
    }
    const rose = optionsEl.querySelector('.rose');
    if (rose) placeRose(rose);
  }

  function placeRose(rose) {
    for (const b of rose.querySelectorAll('.rose-dir')) {
      const a = screenAngle(Number(b.dataset.dir), cam.turn);
      b.style.left = `${(50 + Math.sin(a) * 37).toFixed(2)}%`;
      b.style.top = `${(50 - Math.cos(a) * 37).toFixed(2)}%`;
    }
    const up = rose.parentElement.querySelector('.rose-up');
    if (up) up.textContent = `Up the screen is ${DIR_NAMES[upDir(cam.turn)]}`;
  }

  function renderSide() {
    for (const b of tabs) {
      b.classList.toggle('on', b.dataset.tab === tab);
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    }
    const step = focusedStep();
    tabs[1].textContent = step ? `Step ${focus.k + 1}` : 'Step';
    tabs[1].disabled = !step;
    paletteEl.hidden = tab !== 'palette';
    optionsEl.hidden = tab !== 'options';
    if (tab === 'options') renderOptions();
  }

  function focusedStep() {
    const list = model.lists[focus.list];
    return focus.k >= 0 && focus.k < list.length ? list[focus.k] : null;
  }

  /** The options of the focused step: one chooser per option of its directive, then its limit. */
  function renderOptions() {
    const step = focusedStep();
    if (!step) { optionsEl.innerHTML = '<p class="ed-tip">Tap a step to see its options.</p>'; return; }
    const row = DIRECTIVES[step[0]];
    if (!row) { optionsEl.innerHTML = '<p class="ed-tip">This step is not known.</p>'; return; }
    const k = focus.k;
    let html = `<div class="opt-title cat-${row.category}"><span class="ico">${pic(stepIcon(step[0], step[1], step[2]), 14)}</span>Step ${k + 1} · ${esc(row.name)}</div>`;
    if (row.key === 'orders') html += aimHtml(step);
    else row.args.forEach((arg, a) => {
      const v = step[1 + a], f = focus.arg === a ? ' focus' : '';
      html += `<div class="opt${f}" data-arg="${a}"><h4>${esc(arg.name)}</h4>`;
      switch (arg.kind) {
        case 'direction':
          html += `<div class="rose" data-arg="${a}"><span class="rose-me">${pic('hood', 18)}</span>${DIR_NAMES.map((n, d) => `<button type="button" class="rose-dir${d === v ? ' on' : ''}" data-v="${d}" data-dir="${d}" title="${n}">${ARROW_SVG}<b>${n}</b></button>`).join('')}</div><small class="rose-up"></small>`;
          break;
        case 'heading':
          // The eight directions round a centre choice, "keep going": the worker does not turn.
          html += `<div class="rose" data-arg="${a}"><button type="button" class="rose-keep${v === DIR_KEEP ? ' on' : ''}" data-v="${DIR_KEEP}" title="Keep going: it does not turn">${pic('hood', 16)}<b>keep<br>going</b></button>${DIR_NAMES.map((n, d) => `<button type="button" class="rose-dir${d === v ? ' on' : ''}" data-v="${d}" data-dir="${d}" title="${n}">${ARROW_SVG}<b>${n}</b></button>`).join('')}</div><small class="rose-up"></small>`;
          break;
        case 'flag':
          html += `<button type="button" class="toggle${v ? ' on' : ''}" data-v="${v ? 0 : 1}"><span class="knob"></span>${v ? 'On' : 'Off'}</button>`;
          if (arg.name === 'follow path') html += '<small>keeps to roads where one goes the way it faces; with "keep going", along the road it is on</small>';
          break;
        case 'resource':
          html += `<div class="choices">${RESOURCES.map((r, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(RES_ICONS[i] || 'basket', 14)}${esc(r.name)}</button>`).join('')}</div>`;
          break;
        case 'slope':
          html += `<div class="choices">${[1, 2, 3].filter((s) => s >= arg.min && s <= arg.max).map((s) => `<button type="button" class="${s === v ? 'on' : ''}" data-v="${s}">${pic(stepIcon(step[0], step[1], s), 14)}${SLOPE_NAMES[s]}</button>`).join('')}</div>`;
          break;
        case 'material': {
          const mats = MATERIALS.map((m, i) => ({ m, i })).filter(({ m, i }) => i === 0 || (m.solid && m.digTicks < DIG_NEVER && i >= arg.min && i <= arg.max));
          html += `<div class="choices">${mats.map(({ m, i }) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${i === 0 ? 'nothing (no stop)' : esc(m.name)}</button>`).join('')}</div>`;
          break;
        }
        case 'step': {
          const list = model.lists[focus.list];
          const max = argMax(arg, k);
          html += k === 0 ? '<small>needs a step before it</small>' : `<div class="choices col">${list.slice(0, max + 1).map((s, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}"><b>${i + 1}</b> ${esc(stepWords(s))}</button>`).join('')}</div>`;
          break;
        }
        case 'count':
          html += `<div class="choices"><button type="button" class="${v === 0 ? 'on' : ''}" data-v="0">for ever</button></div>
            <div class="num-row"><button type="button" class="nb" data-step="-1">−</button><input type="number" class="num-in" data-num="arg" min="1" max="${arg.max}" value="${v || ''}" placeholder="times"><button type="button" class="nb" data-step="1">+</button><span>times</span></div>`;
          break;
        case 'building':
          html += `<div class="choices col">${BUILDINGS.map((b, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(BUILDING_ICONS[i] || 'hut', 16)}<span><b>${esc(b.name)}</b><small>${esc(costWords(b.cost))}</small></span></button>`).join('')}</div>`;
          html += '<small>it goes where the worker stands; others carrying what it needs join it</small>';
          break;
        case 'tool':
          html += `<div class="choices col">${TOOLS.map((t, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(TOOL_ICONS[i] || 'axe', 16)}<span><b>${esc(t.name)}</b><small>${esc(t.tiers.map((k) => `${TOOL_TIERS[k].name}: ${costWords(TOOL_TIERS[k].cost)}`).join(' · '))}</small></span></button>`).join('')}</div>`;
          html += '<small>made at a store, the best the stock can pay for</small>';
          break;
        case 'defence':
          html += `<div class="choices col">${DEFENCES.map((kind, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(DEFENCE_ICONS[i] || 'stoneWall', 16)}<span><b>${esc(defenceName(i))}</b><small>${esc(defenceCost(i))}, ${PIECES[kind].size[2]} levels tall</small></span></button>`).join('')}</div>`;
          html += '<small>raised on the tile the worker has just left, so a walk leaves a wall behind it; needs that much in its arms</small>';
          break;
        case 'repair':
          html += `<div class="choices col">${REPAIR_GROUPS.map((g, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(REPAIR_ICONS[i] || 'stoneWall', 16)}<span><b>${esc(repairName(i))} first</b><small>${esc(repairWhat(i))}</small></span></button>`).join('')}</div>`;
          html += '<small>mends what is made of what it carries (wood or stone) within 6 tiles; with nothing damaged, it brings the load to a fallen piece</small>';
          break;
        // Milestone 5.
        case 'weapon':
          html += `<div class="choices col">${HAND_WEAPONS.map((w, i) => ({ w, i })).filter(({ i }) => i >= arg.min && i <= arg.max).map(({ w, i }) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(WEAPON_ICONS[i] || 'spear', 16)}<span><b>${esc(w.name[0].toUpperCase() + w.name.slice(1))}</b><small>${esc(costWords(w.cost))} · ${w.damage} a blow · lasts ${w.blows} blows</small></span></button>`).join('')}</div>`;
          html += '<small>made at a store; the worker carries it in its other hand and fights with it</small>';
          break;
        case 'target':
          html += `<div class="choices col">${ATTACK_TARGETS.map((t, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(TARGET_ICONS[i] || 'attack', 16)}<span><b>${esc(t[0].toUpperCase() + t.slice(1))}</b></span></button>`).join('')}</div>`;
          html += `<small>the nearest enemy one within ${SENSE_RADIUS} tiles; the step ends when there is none. Spears, swords and bare hands harm only wooden pieces (doors, palisades), and slowly: a door takes ten swordsmen minutes. Stone needs siege weapons</small>`;
          break;
        case 'engine':
          html += `<div class="choices col">${ENGINES.map((e, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(ENGINE_ICONS[i] || 'catapult', 16)}<span><b>${esc(e.name[0].toUpperCase() + e.name.slice(1))}</b><small>${esc(costWords(e.cost))} · crew of ${e.crew}</small></span></button>`).join('')}</div>`;
          html += '<small>it goes where the worker stands; others carrying what it needs join it</small>';
          break;
        case 'ammo':
          html += `<div class="choices col">${AMMUNITION.map((m, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(AMMO_ICONS[i] || 'shot', 16)}<span><b>${esc(m.name[0].toUpperCase() + m.name.slice(1))}</b><small>${esc(costWords(m.cost))} each${m.crater ? ' · a bigger crater' : ''}</small></span></button>`).join('')}</div>`;
          html += '<small>made at a store, a load at a time</small>';
          break;
        case 'reinforce':
          html += `<div class="choices col">${REINFORCE_WHAT.map((w, i) => `<button type="button" class="${i === v ? 'on' : ''}" data-v="${i}">${pic(REINFORCE_ICONS[i] || 'reinforce', 16)}<span><b>${esc(reinforceName(i))}</b><small>${i ? 'stone packed into the ground near the keep: shots hardly dent it' : 'stone to the keep, walls and towers'}</small></span></button>`).join('')}</div>`;
          break;
        case 'place':
          html += `<div class="choices">${[0, 1].filter((p) => p >= arg.min && p <= arg.max).map((p) => `<button type="button" class="${p === v ? 'on' : ''}" data-v="${p}">${p ? 'here (a pile)' : 'at a store'}</button>`).join('')}</div>`;
          break;
        default:
          html += `<div class="num-row"><input type="number" class="num-in" data-num="arg" min="${arg.min}" max="${arg.max}" value="${v}"></div>`;
      }
      html += '</div>';
    });
    // The limits the editor offers (offeredLimits: Move and Dig in tiles, Collect none), and the
    // step's own if it carries another one (an old scroll's time limit on a Move): shown as it is,
    // and it can be changed to one offered or taken off.
    const kind = step[4];
    const offered = offeredLimits(row);
    const kinds = offered.includes(kind) ? offered : [...offered, kind].sort((a, b) => a - b);
    if (kinds.length > 1 || row.limitRequired) {
      const f = focus.arg === 3 ? ' focus' : '';
      const old = !offered.includes(kind);
      const label = (kd) => (kd === LIMIT_NONE ? (offered.length === 1 ? 'take it off' : 'none') : kd === LIMIT_TICKS ? (old && kd === kind ? 'time (old)' : 'time') : 'tiles');
      html += `<div class="opt lim${f}" data-arg="3"><h4>Limit</h4><div class="choices">${kinds.map((kd) => `<button type="button" class="${kd === kind ? 'on' : ''}" data-limit="${kd}">${label(kd)}</button>`).join('')}</div>`;
      if (old) html += `<small>${offered.includes(LIMIT_TILES) ? 'Walking and digging are measured in tiles now: this old time limit still works, or change it to tiles.' : 'This step no longer takes a limit: this old one still works, or take it off.'}</small>`;
      if (kind === LIMIT_TICKS) {
        html += `<div class="num-row"><button type="button" class="nb" data-step="-1">−</button><input type="number" class="num-in" data-num="limit" min="0.05" step="0.5" value="${ticksToSeconds(step[5])}"><button type="button" class="nb" data-step="1">+</button><span>seconds</span></div>
          <div class="choices presets">${[2, 4, 6, 10, 30].map((s) => `<button type="button" data-preset="${s * TICKS_PER_SECOND}">${s} s</button>`).join('')}</div>`;
      } else if (kind === LIMIT_TILES) {
        html += `<div class="num-row"><button type="button" class="nb" data-step="-1">−</button><input type="number" class="num-in" data-num="limit" min="1" step="1" value="${step[5]}"><button type="button" class="nb" data-step="1">+</button><span>tiles</span></div>
          <div class="choices presets">${[3, 5, 10, 20].map((s) => `<button type="button" data-preset="${s}">${s}</button>`).join('')}</div>`;
      } else html += `<small>${row.key === 'move' ? 'no limit: turns that way and the next step walks on; as the last step it walks on for ever' : row.key === 'home' ? 'ends at home' : 'ends by itself'}</small>`;
      html += '</div>';
    }
    if (row.key === 'home') html += `<div class="opt"><small>${esc(GO_HOME_HINT[0].toUpperCase() + GO_HOME_HINT.slice(1))}.</small></div>`;
    else if (STEP_NOTES[row.key]) html += `<div class="opt step-note"><small>${esc(STEP_NOTES[row.key])}</small></div>`;
    if (check.steps[focus.list][k]) html += `<div class="opt-problem">${esc(check.steps[focus.list][k])}</div>`;
    optionsEl.innerHTML = html;
    const rose = optionsEl.querySelector('.rose');
    if (rose) placeRose(rose);
    turnChips(true);
    const f = optionsEl.querySelector('.opt.focus');
    if (f) f.scrollIntoView({ block: 'nearest' });
  }

  /**
   * The aiming chooser of Carry orders (the owner's decision: a compass direction, degrees left or
   * right of it with broad and fine steps, and a strength): the compass turned with the camera, a
   * dial for the degrees (1 or 5 at a time, or drag the needle), a slider for the strength (1 or 10
   * at a time). While it is open the "as ordered" line shows from each of the player's ready
   * weapons in view.
   */
  function aimHtml(step) {
    const d = step[1], deg = step[2], str = step[3];
    const f = (a) => (focus.arg === a ? ' focus' : '');
    return `<div class="opt${f(0)}" data-arg="0"><h4>Direction</h4>
        <div class="rose" data-arg="0"><span class="rose-me">${pic('catapult', 18)}</span>${DIR_NAMES.map((n, k) => `<button type="button" class="rose-dir${k === d ? ' on' : ''}" data-v="${k}" data-dir="${k}" title="${n}">${ARROW_SVG}<b>${n}</b></button>`).join('')}</div><small class="rose-up"></small></div>
      <div class="opt aim-deg${f(1)}" data-arg="1"><h4>Degrees left or right <b class="aim-val">${esc(degreesText(deg))}</b></h4>
        ${dialSvg(deg)}
        <div class="num-row aim-steps"><button type="button" class="nb" data-step="-5" title="5° more to the left">«5</button><button type="button" class="nb" data-step="-1" title="1° more to the left">‹1</button><button type="button" class="nb zero" data-v="0" title="Straight along the direction">0°</button><button type="button" class="nb" data-step="1" title="1° more to the right">1›</button><button type="button" class="nb" data-step="5" title="5° more to the right">5»</button></div></div>
      <div class="opt aim-str${f(2)}" data-arg="2"><h4>Strength <b class="aim-val">${str}</b></h4>
        <input type="range" class="aim-range" min="${STRENGTH_MIN}" max="${STRENGTH_MAX}" step="1" value="${str}" aria-label="Strength">
        <div class="num-row aim-steps"><button type="button" class="nb" data-step="-10" title="10 weaker">−10</button><button type="button" class="nb" data-step="-1" title="1 weaker">−1</button><button type="button" class="nb" data-step="1" title="1 stronger">+1</button><button type="button" class="nb" data-step="10" title="10 stronger">+10</button></div>
        <small>Each weapon throws a little differently: watch where its shots land, and send new orders.</small></div>`;
  }

  /** The degrees dial: a fan from 22° left to 22° right (drawn three times as wide) and a needle. */
  function dialSvg(deg) {
    const R = 44, K = 3, cx = 60, cy = 56, ticks = [];
    for (let v = -AIM_DEGREES_MAX; v <= AIM_DEGREES_MAX; v++) {
      if (v % 5 !== 0 && Math.abs(v) !== AIM_DEGREES_MAX) continue;
      const a = (v * K * Math.PI) / 180, long = v % 10 === 0;
      const r0 = long ? R - 9 : R - 5;
      ticks.push(`<line x1="${(cx + Math.sin(a) * r0).toFixed(1)}" y1="${(cy - Math.cos(a) * r0).toFixed(1)}" x2="${(cx + Math.sin(a) * R).toFixed(1)}" y2="${(cy - Math.cos(a) * R).toFixed(1)}"/>`);
    }
    const a0 = (-AIM_DEGREES_MAX * K * Math.PI) / 180, a1 = -a0;
    const p0 = `${(cx + Math.sin(a0) * R).toFixed(1)} ${(cy - Math.cos(a0) * R).toFixed(1)}`, p1 = `${(cx + Math.sin(a1) * R).toFixed(1)} ${(cy - Math.cos(a1) * R).toFixed(1)}`;
    const na = (deg * K * Math.PI) / 180;
    return `<svg class="dial" viewBox="0 0 120 68" data-cx="${cx}" data-cy="${cy}" data-k="${K}" role="slider" aria-label="Degrees left or right" aria-valuemin="${-AIM_DEGREES_MAX}" aria-valuemax="${AIM_DEGREES_MAX}" aria-valuenow="${deg}">
      <path class="dial-fan" d="M${cx} ${cy} L${p0} A${R} ${R} 0 0 1 ${p1} Z"/><g class="dial-ticks">${ticks.join('')}</g>
      <line class="dial-zero" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - R - 4}"/>
      <line class="dial-needle" x1="${cx}" y1="${cy}" x2="${(cx + Math.sin(na) * (R + 4)).toFixed(1)}" y2="${(cy - Math.cos(na) * (R + 4)).toFixed(1)}"/><circle cx="${cx}" cy="${cy}" r="3.5" class="dial-hub"/>
      <text x="4" y="66" class="dial-l">left</text><text x="116" y="66" class="dial-r">right</text></svg>`;
  }

  /** The value of the dial at client point (x, y) (degrees, rounded), from its svg element. */
  function dialValue(svg, x, y) {
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    const sx = vb.width / r.width, sy = vb.height / r.height;
    const px = (x - r.left) * sx - Number(svg.dataset.cx), py = (y - r.top) * sy - Number(svg.dataset.cy);
    const a = Math.atan2(px, -py) * 180 / Math.PI / Number(svg.dataset.k);
    return Math.max(-AIM_DEGREES_MAX, Math.min(AIM_DEGREES_MAX, Math.round(a)));
  }

  /** While the dial or the slider is dragged: the model, the shown values and the lines; no rebuild. */
  function aimLive(a, v) {
    const { list, k } = focus;
    const got = setArg(model, list, k, a, v);
    const opt = optionsEl.querySelector(`.opt[data-arg="${a}"]`);
    if (opt) {
      const val = opt.querySelector('.aim-val');
      if (val) val.textContent = a === 1 ? degreesText(got) : String(got);
      if (a === 1) {
        const needle = opt.querySelector('.dial-needle'), svg = opt.querySelector('.dial');
        if (needle && svg) {
          const cx = Number(svg.dataset.cx), cy = Number(svg.dataset.cy), K = Number(svg.dataset.k), na = (got * K * Math.PI) / 180;
          needle.setAttribute('x2', (cx + Math.sin(na) * 48).toFixed(1));
          needle.setAttribute('y2', (cy - Math.cos(na) * 48).toFixed(1));
          svg.setAttribute('aria-valuenow', String(got));
        }
      }
      if (a === 2) { const r = opt.querySelector('.aim-range'); if (r && Number(r.value) !== got) r.value = String(got); }
    }
    aimCheck = 0; // the lines follow at once
    return got;
  }

  // --- the "as ordered" lines while the aiming chooser is open ---
  const aimView = createAimView({ world, renderer, part: 3, root, cam });
  const engineList = [], aimOrders = [], AP = new Float64Array(2);
  let aimCheck = 0;
  function updateAim(now, cssW, cssH) {
    const step = focusedStep();
    const row = step ? DIRECTIVES[step[0]] : null;
    const aiming = open && tab === 'options' && !!row && row.key === 'orders';
    // (On a phone the lists give way while aiming, so the lines on the ground can be seen: style.css.)
    if (el.classList.contains('aiming') !== aiming) el.classList.toggle('aiming', aiming);
    if (!aiming) { aimView.hide(); return; }
    if (now - aimCheck > 250 || !aimView.shown) {
      aimCheck = now;
      listEngines(world, player, engineList);
      aimOrders.length = 0;
      let key = `${step[1]},${step[2]},${step[3]}:`;
      for (const e of engineList) {
        if (!e.ready) continue;
        // In view: its tile on the canvas (with a margin).
        if (!projectPoint(cam.viewProj, e.x + 0.5, e.y + 0.5, e.z, cssW, cssH, AP) || AP[0] < -60 || AP[1] < -60 || AP[0] > cssW + 60 || AP[1] > cssH + 60) continue;
        aimOrders.push({ weapon: e, dir: step[1], deg: step[2], strength: step[3] });
        key += `${e.slot}@${e.x},${e.y};`;
      }
      if (aimOrders.length) aimView.show(aimOrders, key); else aimView.hide();
    }
    aimView.place(cssW, cssH);
  }

  // The dial and the slider: dragged live, saved into the lists when let go.
  let dialDrag = null;
  optionsEl.addEventListener('pointerdown', (e) => {
    const svg = e.target.closest('.dial');
    if (!svg || !focusedStep()) return;
    dialDrag = { id: e.pointerId, svg };
    aimLive(1, dialValue(svg, e.clientX, e.clientY));
    e.preventDefault();
  });
  window.addEventListener('pointermove', (e) => {
    if (!dialDrag || e.pointerId !== dialDrag.id) return;
    aimLive(1, dialValue(dialDrag.svg, e.clientX, e.clientY));
  });
  const endDial = (e) => {
    if (!dialDrag || e.pointerId !== dialDrag.id) return;
    dialDrag = null;
    focus.arg = 1;
    edited();
  };
  window.addEventListener('pointerup', endDial);
  window.addEventListener('pointercancel', endDial);
  optionsEl.addEventListener('input', (e) => {
    const r = e.target.closest('.aim-range');
    if (r && focusedStep()) aimLive(2, Number(r.value));
  });
  optionsEl.addEventListener('change', (e) => {
    if (!e.target.closest('.aim-range') || !focusedStep()) return;
    focus.arg = 2;
    edited();
  });

  function renderChecks() {
    check = checkModel(model);
    const n = check.count;
    let note = '';
    const roomless = mode === 'new' && countScrolls(world, player, false) >= MAX_SCROLLS;
    const needSel = mode === 'custom' && selection.size === 0;
    if (roomless) note = `The shelf is full (${MAX_SCROLLS} scrolls). Delete one first.`;
    else if (needSel) note = 'Select the workers these orders are for.';
    else if (n) note = n === 1 ? (check.other || 'One thing to fix before saving.') : `${n} things to fix before saving.`;
    problemsEl.textContent = note;
    problemsEl.classList.toggle('bad', !!note);
    saveBtn.disabled = !check.ok || roomless || needSel;
    nameProblem.hidden = !check.name;
    nameProblem.textContent = check.name || '';
    nameIn.classList.toggle('bad', !!check.name);
  }

  /** After any change of the model. */
  function edited({ lists = true, side = true } = {}) {
    if (lists) renderLists(); else check = checkModel(model);
    if (side) renderSide();
    renderChecks();
    schedulePreview(PREVIEW_DELAY_MS);
  }

  // --- editing actions (also used by the automated checks) ---
  function setFocus(list, k, arg = -1, toOptions = true) {
    focus = { list, k, arg };
    if (toOptions && k >= 0) tab = 'options';
    renderLists();
    renderSide();
  }
  function add(d, list = focus.list, at = model.lists[list].length) {
    const k = addStep(model, list, d, at, { up: upDir(cam.turn) });
    if (k < 0) return -1;
    focus = { list, k, arg: -1 };
    edited();
    const r = rowsEls[list].querySelectorAll('.row')[k];
    if (r) r.scrollIntoView({ block: 'nearest' });
    return k;
  }
  function remove(list, k) {
    removeStep(model, list, k);
    if (focus.list === list) {
      if (focus.k === k) focus = { list, k: Math.min(k, model.lists[list].length - 1), arg: -1 };
      else if (focus.k > k) focus.k--;
    }
    if (focus.k < 0 && tab === 'options') tab = 'palette';
    edited();
  }
  function move(list, from, to) {
    if (!moveStep(model, list, from, to)) return;
    if (focus.list === list && focus.k === from) focus.k = Math.max(0, Math.min(model.lists[list].length - 1, to));
    edited();
  }
  function setOption(list, k, a, v) {
    setArg(model, list, k, a, v);
    focus = { list, k, arg: a };
    edited();
  }
  function setStepLimit(list, k, kind, v) {
    setLimit(model, list, k, kind, v);
    focus = { list, k, arg: 3 };
    edited();
  }

  // --- events: header ---
  nameIn.addEventListener('input', () => { model.name = nameIn.value.slice(0, NAME_MAX + 8); renderChecks(); });
  nameIn.addEventListener('keydown', (e) => { if (e.code === 'Enter') nameIn.blur(); e.stopPropagation(); });
  coloursEl.addEventListener('click', (e) => {
    const b = e.target.closest('.sw');
    if (!b) return;
    model.colour = Number(b.dataset.colour);
    renderHead();
    renderChecks();
  });
  cancelBtn.addEventListener('click', () => close(false));
  saveBtn.addEventListener('click', () => { save(); });
  for (const b of tabs) b.addEventListener('click', () => { tab = b.dataset.tab; renderSide(); });

  // --- events: rows and chips ---
  listsBox.addEventListener('click', (e) => {
    const listEl = e.target.closest('.ed-list');
    if (!listEl) return;
    const l = Number(listEl.dataset.list);
    const rowEl = e.target.closest('.row');
    const btn = e.target.closest('button');
    if (!rowEl) {
      if (e.target.closest('.add-here') || e.target.closest('h3') || e.target.closest('.empty')) {
        focus = { list: l, k: -1, arg: -1 };
        tab = 'palette';
        renderLists(); renderSide();
      }
      return;
    }
    const k = Number(rowEl.dataset.k);
    if (btn && btn.classList.contains('rm')) { remove(l, k); return; }
    if (btn && btn.classList.contains('up')) { move(l, k, k - 1); return; }
    if (btn && btn.classList.contains('down')) { move(l, k, k + 1); return; }
    if (btn && btn.classList.contains('chip')) {
      const a = Number(btn.dataset.arg);
      const step = model.lists[l][k];
      const arg = DIRECTIVES[step[0]] && DIRECTIVES[step[0]].args[a];
      // A flag chip flips at once; every other chip opens its chooser.
      if (arg && arg.kind === 'flag') { setOption(l, k, a, step[1 + a] ? 0 : 1); return; }
      setFocus(l, k, a);
      return;
    }
    setFocus(l, k, -1);
  });

  // --- events: the options ---
  optionsEl.addEventListener('click', (e) => {
    const step = focusedStep();
    if (!step) return;
    const b = e.target.closest('button');
    if (!b) return;
    const opt = b.closest('.opt');
    const a = opt ? Number(opt.dataset.arg) : -1;
    const { list, k } = focus;
    if (b.dataset.limit !== undefined) { setStepLimit(list, k, Number(b.dataset.limit)); return; }
    if (b.dataset.preset !== undefined) { setStepLimit(list, k, step[4], Number(b.dataset.preset)); return; }
    if (b.dataset.step !== undefined) {
      const dir = Number(b.dataset.step);
      if (a === 3) {
        const unit = step[4] === LIMIT_TICKS ? TICKS_PER_SECOND : 1;
        setStepLimit(list, k, step[4], step[5] + dir * unit);
      } else setOption(list, k, a, step[1 + a] + dir);
      return;
    }
    if (b.dataset.v !== undefined && a >= 0) setOption(list, k, a, Number(b.dataset.v));
  });
  optionsEl.addEventListener('change', (e) => {
    const inp = e.target.closest('.num-in');
    const step = focusedStep();
    if (!inp || !step) return;
    const opt = inp.closest('.opt'), a = Number(opt.dataset.arg);
    if (inp.dataset.num === 'limit') {
      const v = step[4] === LIMIT_TICKS ? secondsToTicks(inp.value) : Math.round(Number(inp.value) || 1);
      setStepLimit(focus.list, focus.k, step[4], v);
    } else setOption(focus.list, focus.k, a, Number(inp.value) || 0);
  });
  optionsEl.addEventListener('keydown', (e) => { if (e.target.closest('.num-in')) e.stopPropagation(); });

  // --- dragging: rows by their grip, Repeat brackets by their top end, palette items into a list ---
  let drag = null;
  const indicator = document.createElement('div');
  indicator.className = 'drop-line';
  const paletteGhost = document.createElement('div');
  paletteGhost.className = 'pal-ghost';
  paletteGhost.hidden = true;
  root.appendChild(paletteGhost);

  /** Where in list element `listEl` a drop at clientY goes: the index before which it lands. */
  function dropIndex(listEl, y) {
    const rows = listEl.querySelectorAll('.row');
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k].getBoundingClientRect();
      if (y < r.top + r.height / 2) return k;
    }
    return rows.length;
  }
  function showIndicator(listEl, at) {
    const box = listEl.querySelector('.rows');
    const rows = box.querySelectorAll('.row');
    let y;
    if (rows.length === 0) y = 0;
    else if (at < rows.length) y = rows[at].offsetTop - 3;
    else y = rows[rows.length - 1].offsetTop + rows[rows.length - 1].offsetHeight + 1;
    indicator.style.top = `${y}px`;
    if (indicator.parentElement !== box) box.appendChild(indicator);
  }
  const hideIndicator = () => indicator.remove();

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const grip = e.target.closest('.grip');
    const grab = e.target.closest('.b-grab');
    const pal = e.target.closest('.pal');
    if (grip) {
      const rowEl = grip.closest('.row'), listEl = grip.closest('.ed-list');
      drag = { kind: 'row', list: Number(listEl.dataset.list), from: Number(rowEl.dataset.k), rowEl, listEl, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      e.preventDefault();
    } else if (grab) {
      const br = grab.closest('.bracket'), listEl = grab.closest('.ed-list');
      drag = { kind: 'bracket', list: Number(listEl.dataset.list), k: Number(br.dataset.k), a: Number(br.dataset.a), listEl, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      e.preventDefault();
    } else if (pal) {
      drag = { kind: 'pal', d: Number(pal.dataset.d), el: pal, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    }
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_PX) return;
      drag.moved = true;
      if (drag.kind === 'row') drag.rowEl.classList.add('lifted');
      if (drag.kind === 'pal') {
        paletteGhost.innerHTML = drag.el.innerHTML;
        paletteGhost.className = `pal-ghost ${drag.el.className.replace('pal ', '')}`;
        paletteGhost.hidden = false;
      }
    }
    if (drag.kind === 'row') {
      drag.at = dropIndex(drag.listEl, e.clientY);
      showIndicator(drag.listEl, drag.at);
    } else if (drag.kind === 'bracket') {
      const rows = drag.listEl.querySelectorAll('.row');
      // The row whose middle the pointer is nearest, among those above the Repeat.
      let best = 0, bestD = Infinity;
      for (let k = 0; k < drag.k; k++) {
        const r = rows[k].getBoundingClientRect(), d = Math.abs(e.clientY - (r.top + r.height / 2));
        if (d < bestD) { bestD = d; best = k; }
      }
      const step = model.lists[drag.list][drag.k];
      if (step && step[1 + drag.a] !== best) {
        setArg(model, drag.list, drag.k, drag.a, best);
        focus = { list: drag.list, k: drag.k, arg: drag.a };
        renderLists();
        renderChecks();
        if (tab === 'options') renderOptions();
        schedulePreview(PREVIEW_DELAY_MS);
        drag.listEl = listEls[drag.list];
      }
    } else if (drag.kind === 'pal') {
      paletteGhost.style.transform = `translate(${e.clientX + 10}px, ${e.clientY - 14}px)`;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const listEl = under && under.closest ? under.closest('.ed-list') : null;
      drag.target = listEl ? Number(listEl.dataset.list) : -1;
      if (listEl) { drag.at = dropIndex(listEl, e.clientY); showIndicator(listEl, drag.at); } else hideIndicator();
    }
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    hideIndicator();
    paletteGhost.hidden = true;
    if (!d.moved) {
      if (d.kind === 'pal' && e.type === 'pointerup') add(d.d);
      return;
    }
    if (e.type !== 'pointerup') { if (d.kind === 'row') renderLists(); return; }
    if (d.kind === 'row') {
      const to = d.at > d.from ? d.at - 1 : d.at;
      if (to !== d.from) move(d.list, d.from, to); else renderLists();
    } else if (d.kind === 'pal' && d.target >= 0) add(d.d, d.target, d.at);
    else if (d.kind === 'bracket') edited();
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  // A drag that went through a palette button must not also click it.
  paletteEl.addEventListener('click', (e) => { if (e.target.closest('.pal')) e.preventDefault(); });

  // --- saving ---
  async function save(answer = null) {
    if (!open) return { ok: false };
    renderChecks();
    if (saveBtn.disabled) return { ok: false };
    let how = mode === 'edit' ? 'all' : mode;
    const handles = selection.handles();
    if (mode === 'edit' && !model.custom && handles.length) {
      const slot = findScroll(world, player, editId);
      const rec = world.scrolls[slot];
      const copy = copyName(model.name.trim() || rec.name, shelfNames(world, player));
      const choice = answer || await ask(root, {
        title: 'Who gets these changes?',
        buttons: [
          { label: `All ${rec.followers} ${rec.followers === 1 ? 'follower' : 'followers'}`, note: `everyone on "${rec.name}" changes at once`, value: 'all', kind: 'main' },
          { label: `Only the ${handles.length} selected`, note: `they move to a copy, "${copy}"; the others keep "${rec.name}"`, value: 'selected' },
        ],
      });
      if (!choice) return { ok: false, asked: true };
      how = choice;
    }
    const r = saveScroll(ctx, model, { how, id: editId, handles });
    if (r.ok) {
      close(true);
      if (onSaved) onSaved(r, how);
    }
    return r;
  }

  /**
   * "Add to my scrolls": the one-off orders being edited become a named scroll on the shelf under
   * `name`, as the list stands. Orders that already have workers (editing a custom scroll) are
   * turned into a named scroll in place, so its workers stay on it (the rules' editScroll); new
   * one-off orders for the selection become a new named scroll handed to the selection.
   * Returns { ok, id, problem }.
   */
  function keepAs(name) {
    if (!open || !model.custom) return { ok: false, problem: 'not custom orders' };
    const n = String(name || '').trim().slice(0, NAME_MAX + 8);
    const say = (problem) => { keepProblem.textContent = problem; keepIn.focus(); return { ok: false, problem }; };
    if (!n) return say('Type a name first.');
    if (n.length > NAME_MAX) return say(`At most ${NAME_MAX} letters.`);
    if (countScrolls(world, player, false) >= MAX_SCROLLS) return say(`The shelf is full (${MAX_SCROLLS} scrolls).`);
    const handles = selection.handles();
    if (mode === 'custom' && !handles.length) return say('Select the workers these orders are for.');
    const named = cloneModelFor(n);
    if (!checkModel(named).ok) return say('Fix the marked steps first.');
    const r = mode === 'edit'
      ? saveScroll(ctx, named, { how: 'all', id: editId })
      : saveScroll(ctx, named, { how: 'named', handles });
    if (!r.ok) return say('That did not work.');
    close(true);
    if (onSaved) onSaved(r, 'named');
    return r;
  }
  function cloneModelFor(name) {
    return { name, colour: countScrolls(world, player, false) % SCROLL_COLOURS, custom: false, lists: model.lists.map((l) => l.map((s) => s.slice())) };
  }
  keepBtn.addEventListener('click', () => { keepAs(keepIn.value); keepBtn.blur(); });
  keepIn.addEventListener('keydown', (e) => { if (e.code === 'Enter') keepAs(keepIn.value); e.stopPropagation(); });
  keepIn.addEventListener('input', () => { keepProblem.textContent = ''; });

  // --- the preview ---
  function schedulePreview(delay) {
    previewDue = performance.now() + delay;
    preview = null;
  }

  // Every round starts at the door, so the preview does too (a worker given the list elsewhere
  // first walks home).
  function currentStart() {
    return gateStart(world, player);
  }

  function updatePreview(now) {
    if (now - lastStartCheck > START_CHECK_MS) {
      lastStartCheck = now;
      const s = currentStart();
      if (!sameStart(s, previewStart) && previewDue === 0 && !preview) schedulePreview(0);
    }
    if (previewDue && now >= previewDue) {
      previewDue = 0;
      previewStart = currentStart();
      const t0 = performance.now();
      preview = check.ok && previewStart ? createPreviewRun(world, previewStart, toDef(model)) : null;
      previewMs = performance.now() - t0;
      if (!preview) showPreview(null);
    }
    if (preview) {
      const t0 = performance.now();
      while (!preview.advance(30)) if (performance.now() - t0 > PREVIEW_BUDGET_MS) break;
      previewMs += performance.now() - t0;
      if (preview.done) {
        showPreview(preview.result);
        stats.lastMs = previewMs;
        stats.runs++;
        preview = null;
      }
    }
  }

  /**
   * Builds the dotted line of a preview round from its result and hands it to the trail layer
   * (null: none): the way out in white (gathering green, digging brown, standing yellow), the way
   * home lighter and thinner, a ring where it started, and a mark where it ended.
   */
  function showPreview(r) {
    previewResult = r;
    marks.clear();
    if (!r) {
      renderer.trail.setFixed(null);
      endLabel.show(false);
      previewShown = false;
      noteEl.textContent = check.ok ? '' : 'Fix the marked steps to see the path.';
      return;
    }
    const at = (k) => { standHeight(world, r.x[k] + 0.5, r.y[k] + 0.5, r.z[k], G); return G[0]; };
    const hs = new Float32Array(r.n);
    for (let k = 0; k < r.n; k++) hs[k] = at(k);
    marks.push(r.x[0] + 0.5, r.y[0] + 0.5, hs[0], 1, 0, 1.1, 1.1, SHAPE_RING, [255, 255, 255], 0.95);
    // The way home first, so the way out is drawn over it where they share tiles.
    for (let pass = 1; pass >= 0; pass--) {
      for (let k = 1; k < r.n; k++) {
        if (r.back[k] !== pass) continue;
        const dx = r.x[k] - r.x[k - 1], dy = r.y[k] - r.y[k - 1];
        const side = pass ? 0.3 : 0; // the way home a little to the side, so both show
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && (dx || dy)) {
          const kind = r.kind[k] === PV_DIG ? PV_DIG : PV_WALK;
          marks.push(r.x[k - 1] + 0.5 + dx / 2 - dy * side, r.y[k - 1] + 0.5 + dy / 2 + dx * side, (hs[k] + hs[k - 1]) / 2, 1, 0, pass ? 0.18 : 0.24, pass ? 0.18 : 0.24, SHAPE_DOT, pass ? BACK_RGB : KIND_RGB[kind], pass ? 0.75 : 0.9);
        }
        const kind = r.kind[k];
        const size = pass ? 0.26 : kind === PV_WALK ? 0.36 : 0.46 + Math.min(0.42, r.stood[k] / 240);
        marks.push(r.x[k] + 0.5 - dy * side, r.y[k] + 0.5 + dx * side, hs[k], 1, 0, size, size, SHAPE_DOT, pass && kind === PV_WALK ? BACK_RGB : KIND_RGB[kind], pass ? 0.8 : 1);
      }
    }
    const e = r.n - 1, ex = r.x[e] + 0.5, ey = r.y[e] + 0.5, ez = hs[e];
    if (r.gaveAt >= 0) marks.push(r.x[r.gaveAt] + 0.5, r.y[r.gaveAt] + 0.5, hs[r.gaveAt], 1, 0, 1.3, 1.3, SHAPE_RING, [255, 136, 48]);
    if (r.end === 'walking') marks.push(ex + DIR_DX[r.endDir] * 0.6, ey + DIR_DY[r.endDir] * 0.6, ez, DIR_DX[r.endDir], DIR_DY[r.endDir], 1.3, 1.0, SHAPE_ARROW, [255, 255, 255]);
    else if (r.end === 'stuck') marks.push(ex, ey, ez, 1, 0, 1.3, 1.3, SHAPE_RING, [255, 136, 48]);
    else if (r.end === 'home' || r.end === 'working' || r.end === 'gaveup') marks.push(ex, ey, ez, 1, 0, 1.0, 1.0, SHAPE_SQUARE, r.end === 'working' ? [255, 208, 64] : r.end === 'gaveup' ? [255, 136, 48] : [96, 200, 255]);
    else marks.push(ex, ey, ez, 1, 0, 1.3, 1.3, SHAPE_CROSS, [240, 64, 52]);
    renderer.trail.setFixed(marks);
    previewShown = true;
    const secs = secondsText(r.ticks || PREVIEW_TICKS);
    const gave = r.gaveStep >= 0 ? `step ${r.gaveStep + 1}${r.gaveList ? (r.gaveList === 1 ? ' of "when stuck"' : ' of "when complete"') : ''}` : '';
    const endWords = {
      home: r.carried > 0 ? `home, unloads ${r.carried} ${RESOURCES[r.carriedRes] ? RESOURCES[r.carriedRes].name : ''}` : 'home, nothing to unload',
      gaveup: `gave up at ${gave}, home`,
      stuck: 'stuck on the way home',
      working: `still at work after ${secs} s`, walking: `still walking after ${secs} s`,
      fell: 'falls to its death', drowned: 'drowns', lost: 'is lost',
    }[r.end] || END_WORDS[r.end];
    endLabel.html(`<span class="pv-${r.end}">${esc(r.end === 'home' ? END_WORDS.home : r.end === 'gaveup' ? 'gave up' : endWords)}</span>`);
    endLabel.show(true);
    endLabel.anchor = [ex, ey, ez + 0.9];
    // A line in the panel: the way out, the work, the way home, how the round ends.
    let gather = 0, dig = 0, stand = 0;
    for (let k = 0; k < r.n; k++) {
      if (r.kind[k] === PV_GATHER) gather += r.stood[k];
      else if (r.kind[k] === PV_DIG) dig += r.stood[k];
      else if (r.kind[k] === PV_STAND) stand += r.stood[k];
    }
    const parts = [`${r.outTiles} tiles out`];
    if (gather) parts.push(`gathers ${secondsText(gather)} s`);
    if (dig) parts.push(`digs ${secondsText(dig)} s`);
    if (stand > 40) parts.push(`stands ${secondsText(stand)} s`);
    if (r.homeTiles) parts.push(`${r.homeTiles} tiles home`);
    const round = r.end === 'home' || r.end === 'gaveup' ? ` · about ${Math.round(r.ticks / TICKS_PER_SECOND)} s a round` : '';
    noteEl.innerHTML = `<b>One round</b> from the door: ${esc(parts.join(' · '))} · <span class="pv-${r.end}">${esc(endWords)}</span>${round}`;
  }

  /** The direction arrow(s) on the ground for the focused step's direction (moving part). */
  function updateArrows() {
    const step = focusedStep();
    let dirArg = -1;
    if (step && DIRECTIVES[step[0]]) {
      const args = DIRECTIVES[step[0]].args;
      dirArg = args.findIndex((a) => a.kind === 'direction' || a.kind === 'heading');
      // The arrow shows while the direction chooser is open, or a row with a direction has the focus.
    }
    const want = dirArg >= 0 && step[1 + dirArg] < 8;
    if (!want) { if (arrowsOn) { renderer.trail.setMoving(null); arrowsOn = false; } return; }
    const d = step[1 + dirArg];
    arrows.clear();
    const slots = selection.liveSlots();
    const X = renderer.figures.drawnX, Y = renderer.figures.drawnY, Z = renderer.figures.drawnZ;
    const len = 3.2, ux = DIR_DX[d], uy = DIR_DY[d], ul = Math.hypot(ux, uy);
    const put = (x, y, z) => arrows.push(x + (ux / ul) * (len / 2 + 0.35), y + (uy / ul) * (len / 2 + 0.35), z, ux, uy, len, 1.7, SHAPE_ARROW, ACCENT, 0.95);
    if (slots.length) {
      for (let n = 0; n < slots.length && n < ARROWS_MAX; n++) {
        const i = slots[n];
        const ws = world.workers;
        let x = ws.x[i] + 0.5, y = ws.y[i] + 0.5, z;
        if (X && Z[i] === Z[i]) { x = X[i]; y = Y[i]; z = Z[i]; }
        if (z === undefined || z !== z) z = standHeight(world, x, y, ws.z[i], G);
        put(x, y, z);
      }
    } else {
      const s = gateStart(world, player);
      if (s) put(s.x + 0.5, s.y + 0.5, standHeight(world, s.x + 0.5, s.y + 0.5, s.z, G));
    }
    renderer.trail.setMoving(arrows);
    arrowsOn = true;
  }

  const stats = { lastMs: 0, runs: 0 };
  let lastSelVersion = -1;
  /** Once a frame while open: the preview, the arrows, the end label, the compass. */
  function update(now, cssW, cssH) {
    if (!open) return;
    if (selection.version !== lastSelVersion) {
      lastSelVersion = selection.version;
      renderHead();
      renderChecks();
    }
    updatePreview(now);
    updateArrows();
    updateAim(now, cssW, cssH);
    turnChips(false);
    if (endLabel.visible && endLabel.anchor) endLabel.place(cam, endLabel.anchor[0], endLabel.anchor[1], endLabel.anchor[2], cssW, cssH);
  }

  return {
    open: openEditor, close, save, update, element: el,
    get isOpen() { return open; },
    get model() { return model; },
    get check() { return check; },
    get mode() { return mode; },
    get editId() { return editId; },
    get preview() { return previewResult; },
    get previewPending() { return !!preview || previewDue !== 0; },
    get changed() { return changed(); },
    stats,
    // The editor's own actions, for the automated checks (the buttons call the same ones).
    add, remove, move, setOption, setLimit: setStepLimit, setFocus, keepAs,
    /** Puts the cursor in the name field of one-off orders ("Name this scroll"). */
    focusKeep() { if (open && !keepEl.hidden) keepIn.focus(); },
    setName(n) { nameIn.value = n; model.name = n; renderChecks(); },
    setColour(c) { model.colour = c; renderHead(); },
    showTab(t) { tab = t; renderSide(); },
  };
}

