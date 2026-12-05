// The match's panels, plain DOM in the dark rounded style of the chosen look:
//   - the resource bar (top left): the player's stock of each resource with a small painted
//     icon, and "workers n / cap"; a resource at 0 shows as a warning; on a phone only icons
//     and numbers;
//   - the selection line (bottom left, above the strip kept free for the scroll shelf): how many
//     are selected, their scroll, what they are doing in the round when they agree ("on the way
//     out, step 2 of 5", "at work", "walking home", "walking home: gave up at step 3", "waiting at
//     the castle": roundWords below), the scroll's steps in
//     short form with the current one marked, what they carry, and the quick orders Halt (or
//     Resume when every selected worker is halted) and Go home (keys H and G). Its
//     right end (`.sel-extra`) holds the page's "Edit scroll" and "Custom orders" (main.js);
//   - the pause button (and Space), and with ?dev=1 the "Blast" toggle.
// Panels never change the world: the quick orders go through issue(), like every player action.
// They are rewritten a few times a second, or at once when the selection changes.

import { RESOURCES, W_NONE } from '../sim/constants.js';
import { DIRECTIVES, D_MOVE, D_WAIT, D_COLLECT, D_DIG, D_TAKE, D_DROP, D_REPEAT, DROP_HERE } from '../sim/directive-table.js';
import { MATERIALS, LIMIT_TICKS, LIMIT_TILES, TICKS_PER_SECOND, STEP_SIZE, TOOL_NONE, TOOL_TIERS, TOOLS, DIR_KEEP, LIST_MAIN, LIST_STUCK } from '../sim/constants.js';
import {
  HOME_NONE, HOME_ROUND, HOME_GAVE_UP, HOME_ORDERED, HOME_NEW_JOB, HOME_GO_STEP, HOME_JOBLESS, HOME_RETRY, SCROLL_RAW,
} from '../sim/workers.js';
import { stepBase } from '../sim/scrolls.js';
import { stepIcon, RESOURCE_ICONS, TOOL_ICONS } from '../render/markers.js';
import { stepWords } from './scroll-model.js';
import { workerCapOf } from '../sim/pieces.js';

const REFRESH_MS = 250;
export const DIR_NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const SLOPE_NAMES = ['', 'down', 'level', 'up'];
const RES_ICONS = RESOURCE_ICONS;   // sheet pictures by resource (markers.js)
const ORDERS = [
  // (The rules still know a "turn around" order; the page no longer offers it: with rounds it
  // did the same as Go home, the owner's decision of 2026-12-05.)
  { order: 'halt', key: 'H', label: 'Halt', short: 'Halt', hint: 'Halt: stand still, keeping its place in the list. Press again to go on.' },
  { order: 'home', key: 'G', label: 'Go home', short: 'Home', hint: 'Go home: ends the round now. The worker walks home, unloads and starts again.' },
];

/** A step in a few words: "Move NE, path", "Collect wood", "Dig E down, 12 tiles". */
export function stepText(world, st, b) {
  const d = st[b], a = st[b + 1], bb = st[b + 2], c = st[b + 3], kind = st[b + 4], limit = st[b + 5];
  let text;
  switch (d) {
    case D_MOVE: text = `${a === DIR_KEEP ? 'Keep going' : `Move ${DIR_NAMES[a]}`}${bb ? ', path' : ''}`; break;
    case D_WAIT: text = 'Wait'; break;
    case D_COLLECT: text = `Collect ${RESOURCES[a].name}`; break;
    case D_DIG: text = `Dig ${DIR_NAMES[a]} ${SLOPE_NAMES[bb]}${c ? ` to ${MATERIALS[c].name}` : ''}`; break;
    case D_TAKE: text = `Take ${RESOURCES[a].name}`; break;
    case D_DROP: text = a === DROP_HERE ? 'Drop here' : 'Drop'; break;
    case D_REPEAT: text = bb ? `Repeat ×${bb}` : 'Repeat'; break;
    // Any other step in the editor's words, from the table ("Build palisade segment",
    // "Rebuild damage, door first"); the limit follows below.
    default: text = DIRECTIVES[d] ? stepWords([d, a, bb, c, 0, 0]) : '?';
  }
  if (kind === LIMIT_TICKS) text += `, ${Math.round(limit / TICKS_PER_SECOND)} s`;
  else if (kind === LIMIT_TILES) text += `, ${limit} tiles`;
  return text;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/**
 * What worker i is doing in its round, in a few plain words (jobs and rounds, PLAN section 2):
 * "on the way out, step 2 of 5", "at work, step 3 of 4", "walking home", "walking home: gave up at
 * step 3", "stuck on the way home", "waiting at the castle", "trying again soon", "halted"...
 * '' for a worker with no brain. Pure, for the tests.
 */
export function roundWords(world, i) {
  const ws = world.workers;
  if (ws.halted[i]) return 'halted';
  const why = ws.homeWhy[i], s = ws.scroll[i];
  if (s === SCROLL_RAW) return '';
  if (ws.idle[i]) return 'waiting at the castle';
  if (why === HOME_RETRY) return 'gave up; tries again soon';
  if (why !== HOME_NONE && ws.pacing[i]) return 'stuck on the way home';
  const sc = s >= 0 ? world.scrolls[s] : null;
  const n = sc ? sc.len[LIST_MAIN] : 0, k = ws.step[i];
  switch (why) {
    case HOME_ROUND: return 'walking home';
    case HOME_GAVE_UP: return `walking home: gave up at step ${k + 1}${ws.list[i] === LIST_STUCK ? ' of "when stuck"' : ''}`;
    case HOME_ORDERED: return 'walking home (ordered)';
    case HOME_NEW_JOB: return 'walking home for its new job';
    case HOME_GO_STEP: return `walking home, step ${k + 1} of ${n}`;
    case HOME_JOBLESS: return 'walking home, no job';
    default: break;
  }
  if (!sc) return 'no job';
  const list = ws.list[i];
  if (list !== LIST_MAIN) return `${list === LIST_STUCK ? 'when stuck' : 'when complete'}, step ${k + 1}`;
  if (k >= n) return 'walking home';
  const d = sc.steps[stepBase(LIST_MAIN, k)];
  const row = DIRECTIVES[d];
  return row && row.category === 'move' && row.key !== 'wait' ? `on the way out, step ${k + 1} of ${n}` : `at work, step ${k + 1} of ${n}`;
}

/**
 * root: the HUD element. world, player, selection (ui/select.js), issue(command), ticker,
 * sheet: { canvas, cells } of the marker layer (its icons are reused here), dev: show the Blast
 * toggle, touch. onPauseChange(paused) and onBlastChange(on) tell the page.
 */
export function createPanels(root, { world, player, selection, issue, ticker, sheet, dev = false, touch = false, onBlastChange = null, onLine = null, troubleOf = null }) {
  const sheetUrl = sheet.canvas.toDataURL();
  const sheetW = sheet.canvas.width / 3, sheetH = sheet.canvas.height / 3;
  /** A <span> showing a picture of the marker sheet at `size` CSS pixels. */
  const pic = (name, size, cls = 'pic') => {
    const c = sheet.cells[name];
    const k = size / c.w, bw = sheetW * k, bh = sheetH * k;
    return `<span class="${cls}" aria-hidden="true" style="width:${size}px;height:${(c.h * k).toFixed(1)}px;background-image:url(${sheetUrl});background-size:${bw.toFixed(1)}px ${bh.toFixed(1)}px;background-position:${(-c.u0 * bw).toFixed(1)}px ${(-c.v0 * bh).toFixed(1)}px"></span>`;
  };

  // --- the resource bar ---
  const bar = document.createElement('div');
  bar.className = 'panel resources';
  bar.setAttribute('role', 'status');
  bar.innerHTML = RESOURCES.map((r, k) => `<div class="res" data-r="${k}" title="${esc(r.name)}">${pic(RES_ICONS[k], 20)}<b>0</b><span class="res-name">${esc(r.name[0].toUpperCase() + r.name.slice(1))}</span></div>`).join('')
    + `<div class="res workers" title="Workers">${pic('hood', 20)}<b>0</b><span class="res-name">Workers</span></div>`;
  root.appendChild(bar);
  const resEls = [...bar.querySelectorAll('.res[data-r]')].map((el) => ({ el, b: el.querySelector('b'), shown: '' }));
  const workersB = bar.querySelector('.workers b');

  // --- the top-right buttons: pause, and the development blast ---
  const tools = document.createElement('div');
  tools.className = 'tools';
  tools.innerHTML = `
    <button class="panel pause" type="button" title="Pause (Space)" aria-label="Pause" aria-pressed="false">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path class="i-pause" d="M6 4h3v12H6zM11 4h3v12h-3z"/><path class="i-play" d="M6 4l10 6-10 6z"/></svg>
    </button>
    ${dev ? '<button class="panel blast" type="button" title="Development tool: a tap blasts a crater" aria-pressed="false">Blast</button>' : ''}`;
  root.appendChild(tools);
  const pauseBtn = tools.querySelector('.pause');
  const blastBtn = tools.querySelector('.blast');
  const pausedNote = document.createElement('div');
  pausedNote.className = 'panel paused';
  pausedNote.hidden = true;
  pausedNote.textContent = 'Paused · Space to go on';
  root.appendChild(pausedNote);

  // --- the selection line ---
  const line = document.createElement('div');
  line.className = 'panel selection';
  line.hidden = true;
  line.setAttribute('role', 'region');
  line.setAttribute('aria-label', 'Selected workers');
  line.innerHTML = `
    <div class="sel-head">${pic('hood', 16)}<b class="sel-count"></b><span class="sel-scroll"></span><small class="sel-step"></small></div>
    <div class="sel-mid">
      <div class="sel-steps"></div>
      <div class="sel-carry"></div>
      <div class="sel-why" hidden></div>
    </div>
    <div class="sel-orders">${ORDERS.map((o) => `<button type="button" data-order="${o.order}" title="${o.hint} (${o.key})"><kbd>${o.key}</kbd><span class="long">${o.label}</span><span class="short">${o.short}</span></button>`).join('')}</div>
    <div class="sel-extra" data-hook="scroll-buttons"></div>`;
  root.appendChild(line);
  const selCount = line.querySelector('.sel-count');
  const selScroll = line.querySelector('.sel-scroll');
  const selStep = line.querySelector('.sel-step');
  const selSteps = line.querySelector('.sel-steps');
  const selCarry = line.querySelector('.sel-carry');
  const selWhy = line.querySelector('.sel-why');
  const haltBtn = line.querySelector('[data-order="halt"]');

  // The box drawn while selecting.
  const box = document.createElement('div');
  box.className = 'select-box';
  box.hidden = true;
  root.appendChild(box);

  let paused = false, blast = false;
  function setPaused(on) {
    paused = !!on;
    ticker.paused = paused;
    pauseBtn.classList.toggle('on', paused);
    pauseBtn.setAttribute('aria-pressed', String(paused));
    pauseBtn.title = paused ? 'Go on (Space)' : 'Pause (Space)';
    pausedNote.hidden = !paused;
    return paused;
  }
  function setBlast(on) {
    blast = !!on && !!blastBtn;
    if (blastBtn) { blastBtn.classList.toggle('on', blast); blastBtn.setAttribute('aria-pressed', String(blast)); }
    if (onBlastChange) onBlastChange(blast);
    return blast;
  }
  pauseBtn.addEventListener('click', () => { setPaused(!paused); pauseBtn.blur(); });
  if (blastBtn) blastBtn.addEventListener('click', () => { setBlast(!blast); blastBtn.blur(); });

  /** Gives a quick order to the selection; Halt becomes Resume when all are halted. */
  function quick(order) {
    if (selection.size === 0) return false;
    if (order === 'halt' && allHalted()) order = 'resume';
    const ok = issue({ t: 'quick', p: player, workers: selection.handles(), order });
    lastBuilt = -1; // show the result at once
    return ok;
  }
  function allHalted() {
    const ws = world.workers, slots = selection.liveSlots();
    return slots.length > 0 && slots.every((i) => ws.halted[i] !== 0);
  }
  line.querySelector('.sel-orders').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-order]');
    if (!b) return;
    quick(b.dataset.order);
    b.blur();
  });

  // --- refreshing ---
  // Writes to the page only when the text changes (a rewrite of the same text still costs).
  const shown = new WeakMap();
  const setHtml = (el, h) => { if (shown.get(el) !== h) { shown.set(el, h); el.innerHTML = h; } };
  const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
  let lastBuilt = -1, lastVersion = -1, lastStepsKey = '';
  const loadSum = new Int32Array(RESOURCES.length), loadWorkers = new Int32Array(RESOURCES.length);

  function update(now) {
    if (selection.version !== lastVersion || now - lastBuilt >= REFRESH_MS || lastBuilt < 0) {
      lastBuilt = now;
      lastVersion = selection.version;
      refreshBar();
      refreshLine();
    }
  }

  function refreshBar() {
    const R = RESOURCES.length;
    for (let r = 0; r < R; r++) {
      const v = String(world.stock[player * R + r]);
      const e = resEls[r];
      if (e.shown !== v) { e.b.textContent = v; e.shown = v; e.el.classList.toggle('warn', v === '0'); }
    }
    const ws = world.workers;
    let n = 0;
    for (let i = 0; i < ws.count; i++) if (ws.state[i] !== W_NONE && ws.owner[i] === player) n++;
    // The cap of the player's castle (100 since 0.1.01; stone given to the keep no longer raises it).
    const castle = world.castles.find((c) => c.owner === player);
    const cap = castle ? workerCapOf(world, castle) : world.rules.workerCap;
    const t = cap > 0 ? `${n}/${cap}` : String(n);
    if (workersB.textContent !== t) workersB.textContent = t;
  }

  function refreshLine() {
    const slots = selection.liveSlots();
    // Only when it changes: setting the attribute again is still a write to the page.
    if (line.hidden !== (slots.length === 0)) line.hidden = slots.length === 0;
    root.classList.toggle('selecting', slots.length > 0); // the help line gives way to it
    if (slots.length === 0) return;
    const ws = world.workers;
    setHtml(selCount, `<span class="long">${slots.length} selected</span><span class="short">${slots.length}</span>`);
    // Their scroll, and their step when they agree.
    const s0 = ws.scroll[slots[0]];
    const same = slots.every((i) => ws.scroll[i] === s0);
    const sc = same && s0 >= 0 ? world.scrolls[s0] : null;
    setText(selScroll, !same ? 'several scrolls' : sc ? sc.name || 'custom orders' : 'no scroll');
    selScroll.classList.toggle('none', !sc);
    let current = -1;
    if (sc) {
      // (Walking home, waiting or trying again soon: on no step.)
      const at = (i) => (ws.idle[i] || ws.homeward[i] || (ws.homeWhy[i] !== HOME_NONE && ws.homeWhy[i] !== HOME_GO_STEP) ? -2 : ws.list[i] * 100 + ws.step[i]);
      const a0 = at(slots[0]);
      if (slots.every((i) => at(i) === a0) && a0 >= 0 && a0 < 100) current = a0;
    }
    const n = sc ? sc.len[0] : 0;
    // What they are doing in the round, when they agree.
    const w0 = roundWords(world, slots[0]);
    const words = slots.every((i) => roundWords(world, i) === w0) ? w0 : 'doing different things';
    const short = words.replace(/^on the way out, step (\d+) of (\d+)$/, 'out $1/$2').replace(/^at work, step (\d+) of (\d+)$/, 'work $1/$2').replace(/^walking home: gave up.*/, 'gave up, home').replace(/^waiting at the castle$/, 'waiting');
    setHtml(selStep, words ? `<span class="long">${esc(words)}</span><span class="short">${esc(short)}</span>` : '');
    selStep.classList.toggle('gaveup', /gave up|stuck/.test(words));
    selStep.classList.toggle('home', /^walking home/.test(words) && !/gave up/.test(words));
    // The steps of the main list, the current one marked.
    const key = sc ? `${s0}:${sc.id}:${current}:${Array.from(sc.steps.subarray(0, n * STEP_SIZE)).join(',')}` : '';
    if (key !== lastStepsKey) {
      lastStepsKey = key;
      selSteps.innerHTML = sc ? Array.from({ length: n }, (_, k) => {
        const b = stepBase(0, k), st = sc.steps;
        return `${k ? '<span class="arr">›</span>' : ''}<span class="st${k === current ? ' now' : ''}">${pic(stepIcon(st[b], st[b + 1], st[b + 2]), 14)}${esc(stepText(world, st, b))}</span>`;
      }).join('') : '';
      selSteps.hidden = !sc;
    }
    // What they carry.
    loadSum.fill(0); loadWorkers.fill(0);
    for (const i of slots) if (ws.loadAmount[i] > 0) { loadSum[ws.loadRes[i]] += ws.loadAmount[i]; loadWorkers[ws.loadRes[i]]++; }
    const parts = [];
    for (let r = 0; r < RESOURCES.length; r++) if (loadSum[r] > 0) parts.push(`${pic(RES_ICONS[r], 13)}${loadSum[r]} ${esc(RESOURCES[r].name)}`);
    const halted = slots.filter((i) => ws.halted[i]).length, stuck = slots.filter((i) => ws.stuckTimer[i] > 0).length;
    const notes = [];
    if (halted) notes.push(`${halted} halted`);
    if (stuck) notes.push(`<span class="stuck">${stuck} stuck</span>`);
    setHtml(selCarry, (parts.length ? `carrying ${parts.join(', ')}` : 'carrying nothing') + toolText(slots) + (notes.length ? ` · ${notes.join(' · ')}` : ''));
    // The last trouble of the selected workers, with its reason (the event log, 0.1.01), until
    // their next round starts: shown when they all have the same one.
    let why = troubleOf ? troubleOf(slots[0]) : '';
    if (why && slots.length > 1 && !slots.every((i) => troubleOf(i) === why)) why = '';
    setText(selWhy, why);
    if (selWhy.title !== why) selWhy.title = why;
    if (selWhy.hidden !== !why) selWhy.hidden = !why;
    // Halt or Resume.
    const resume = allHalted();
    setText(haltBtn.querySelector('.long'), resume ? 'Resume' : 'Halt');
    setText(haltBtn.querySelector('.short'), resume ? 'Resume' : 'Halt');
    haltBtn.classList.toggle('resume', resume);
    // The page's buttons at the right end ("Edit scroll", "Custom orders").
    if (onLine) onLine(slots, same ? s0 : -2);
  }

  /**
   * The tool the selected workers hold, when they agree: " · stone axe" with a small bar of the
   * uses left (their average, against a new tool's); " · various tools" when they differ;
   * nothing when none holds one.
   */
  function toolText(slots) {
    const ws = world.workers;
    const k0 = ws.toolKind[slots[0]], t0 = ws.toolTier[slots[0]];
    let same = true, any = false, uses = 0;
    for (const i of slots) {
      if (ws.toolKind[i] !== TOOL_NONE) any = true;
      if (ws.toolKind[i] !== k0 || (k0 !== TOOL_NONE && ws.toolTier[i] !== t0)) same = false;
      uses += ws.toolUses[i];
    }
    if (!any) return '';
    if (!same) return ' · various tools';
    const full = TOOL_TIERS[t0].durability, share = Math.max(0, Math.min(1, uses / slots.length / full));
    return ` · ${pic(TOOL_ICONS[k0] || 'axe', 13)}${esc(TOOL_TIERS[t0].name)} ${esc(TOOLS[k0].name)}<span class="tool-bar" title="${Math.round(share * 100)}% of its uses left"><i style="width:${Math.round(share * 100)}%"></i></span>`;
  }

  /** The selection box, in CSS pixels of the canvas (null hides it). */
  function showBox(x0, y0, x1, y1) {
    if (x0 === null) { box.hidden = true; return; }
    box.hidden = false;
    box.style.left = `${Math.min(x0, x1)}px`; box.style.top = `${Math.min(y0, y1)}px`;
    box.style.width = `${Math.abs(x1 - x0)}px`; box.style.height = `${Math.abs(y1 - y0)}px`;
  }
  function showHold(x, y) {
    box.hidden = false;
    box.classList.add('hold');
    box.style.left = `${x - 14}px`; box.style.top = `${y - 14}px`; box.style.width = '28px'; box.style.height = '28px';
  }

  return {
    update, quick, setPaused, setBlast, showBox, showHold, pic,
    /** Rewrite the selection line at the next update (after an order). */
    refreshSoon() { lastBuilt = -1; },
    endHold() { box.classList.remove('hold'); },
    get paused() { return paused; },
    get blast() { return blast; },
    /** The empty slot at the right of the selection line (for "Edit scroll", "Custom orders"). */
    get extra() { return line.querySelector('.sel-extra'); },
    element: line,
    /** The resource bar (the castle line goes beside it). */
    bar,
  };
}
