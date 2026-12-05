// The Log panel and the match record (0.1.01; the owner: "Add a log that tracks recent activities and
// events so I can debug issues with you").
//   - The log: the rules keep a ring of recent events (src/sim/events.js); this reads the new ones
//     every frame (eventsSince, a few stores each), keeps the last LINES_MAX the player may see as
//     plain lines ("12:40 Gate guard, worker 17: Move ended: blocked by a castle wall or door at
//     141, 87"), and shows them newest first in a panel (menu, or the key L) with three filters:
//     the selected workers only, one job, troubles only. A tap on a line selects its worker and
//     moves the camera there. The player's own workers and castle only, plus what the fog lets him
//     see of the enemy happening in front of him (deaths, pieces, siege weapons, keeps), never the
//     enemy's jobs, steps or reasons.
//   - Each worker's last trouble with the step it happened at, kept until its next round starts,
//     for the selection line ("gave up at step 3: nothing here a hand weapon can damage...").
//   - "Save match record": the match as the rules contract defines it (the same object
//     tools/replay.mjs's matchRecord builds; that file cannot be loaded in a browser), downloaded
//     as a JSON file, so `node tools/replay.mjs <file>` replays it to the same checksum.
//   - "Copy log": the visible lines with a header (version, map, tick, the selected workers'
//     scrolls as text) to the clipboard, or into a text box to copy by hand when that is refused.
// The panel is rewritten only when its lines or filters changed, never while pressed.

import {
  EV_ROUND, EV_STEP_END, EV_GAVE_UP, EV_DIED, EV_PIECE_DAMAGED, EV_PIECE_FELL, EV_PIECE_BROKE,
  EV_PIECE_REBUILT, EV_ENGINE_READY, EV_ENGINE_FIRED, EV_ENGINE_GONE, EV_KEEP_HELD, EV_KEEP_TAKEN,
  EV_ARCHER_FELLED, EV_UNLOAD, EV_HOME, EV_WORKER_MADE, WHY_NONE, WHY_DONE, WHY_LIMIT, WHY_FULL_LOAD,
  WHY_ROUND_END, TICKS_PER_SECOND, RESOURCES, PIECES, ENGINES, W_NONE,
} from '../sim/constants.js';
import { DIRECTIVES } from '../sim/directive-table.js';
import { eventsSince } from '../sim/roster.js';
import { stateChecksum } from '../sim/step.js';
import { workerFromHandle } from '../sim/workers.js';
import { visibleTo, SEE_INFO } from '../render/fog.js';

export const LINES_MAX = 400;
const REFRESH_MS = 400;
const LIST_NAMES = ['', ' of "when stuck"', ' of "when complete"'];
// Things of the enemy's the player may read about when they happen where he watches: what he would
// see happen on the screen anyway.
const SEEN_KINDS = new Set([EV_DIED, EV_PIECE_DAMAGED, EV_PIECE_FELL, EV_PIECE_BROKE, EV_PIECE_REBUILT,
  EV_ENGINE_READY, EV_ENGINE_FIRED, EV_ENGINE_GONE, EV_KEEP_HELD, EV_KEEP_TAKEN, EV_ARCHER_FELLED]);
const NOT_TROUBLE = new Set([WHY_NONE, WHY_DONE, WHY_LIMIT, WHY_FULL_LOAD, WHY_ROUND_END]);

/** The game time of a tick as m:ss. */
export function clockText(tick) {
  const s = Math.floor(tick / TICKS_PER_SECOND), m = Math.floor(s / 60);
  return `${m}:${String(s - m * 60).padStart(2, '0')}`;
}

/** Is this event record (from eventsSince) a trouble: a step that ended doing nothing, a round given up, a death? */
export function isTrouble(e) {
  return e.kind === EV_GAVE_UP || e.kind === EV_DIED || (e.kind === EV_STEP_END && !NOT_TROUBLE.has(e.why));
}

/** What happened, in plain words, without who and where: "Move ended: blocked by a castle wall or door". */
export function eventWords(e) {
  let what;
  switch (e.kind) {
    case EV_STEP_END: what = `${DIRECTIVES[e.a] ? DIRECTIVES[e.a].name : 'a step'} ended`; break;
    case EV_GAVE_UP: what = e.step >= 0 ? `gave its round up at step ${e.step + 1}${LIST_NAMES[e.list] || ''}` : e.kindText; break;
    case EV_UNLOAD: what = `unloaded ${e.b} ${RESOURCES[e.a] ? RESOURCES[e.a].name : ''}`; break;
    case EV_PIECE_DAMAGED: what = `${PIECES[e.b] ? PIECES[e.b].name : 'a piece'} down to ${e.a} quarter${e.a === 1 ? '' : 's'} of its health`; break;
    case EV_PIECE_FELL: what = `${PIECES[e.b] ? PIECES[e.b].name : 'a piece'} fell`; break;
    case EV_PIECE_BROKE: what = `${PIECES[e.b] ? PIECES[e.b].name : 'a piece'} broke`; break;
    case EV_PIECE_REBUILT: what = `${PIECES[e.b] ? PIECES[e.b].name : 'a piece'} was rebuilt`; break;
    case EV_ENGINE_READY: what = `${ENGINES[e.b] ? ENGINES[e.b].name : 'a siege weapon'} assembled`; break;
    case EV_ENGINE_FIRED: what = `${ENGINES[e.b] ? ENGINES[e.b].name : 'a siege weapon'} fired`; break;
    case EV_ENGINE_GONE: what = `${ENGINES[e.b] ? ENGINES[e.b].name : 'a siege weapon'} destroyed`; break;
    case EV_WORKER_MADE: what = e.a ? 'a new worker came out (free, from the keep)' : `a new worker came out (${e.b} food)`; break;
    default: what = e.kindText;
  }
  return e.whyText && e.kind !== EV_UNLOAD ? `${what}: ${e.whyText}` : what;
}

/**
 * The match record (the rules contract's format; the same object tools/replay.mjs matchRecord
 * builds): match = the options buildMatchWorld was given, game = the version text, page = the
 * page's options (for the reader; the replay ignores them).
 */
export function buildMatchRecord(world, match, game = '', page = null) {
  const rec = {
    format: 'towers-and-tunnels-match', version: 1, game,
    match: { ...match },
    rules: { ...world.rules, startStock: world.rules.startStock ? world.rules.startStock.slice() : undefined },
    ticks: world.tick, checksum: stateChecksum(world),
    commands: world.commandLog.map((e) => ({ tick: e.tick, command: e.command })),
  };
  if (page) rec.page = { ...page };
  return rec;
}

/** The file name of a match record: version, map and game time. */
export function recordFileName(game, seed, tick) {
  const s = Math.floor(tick / TICKS_PER_SECOND), m = Math.floor(s / 60);
  return `towers-and-tunnels-${String(game).replace(/[^0-9a-z.]+/gi, '')}-map${seed}-${m}m${String(s - m * 60).padStart(2, '0')}s.json`;
}

/**
 * The log's memory, with no page (testable in Node): read() takes the new events; lines are kept
 * newest last. fv: the fog view. scrollName(id): the player's scroll name for an id ('' if none).
 */
export function createLogBook(world, player, fv = null, scrollName = () => '') {
  const evs = [];
  const lines = [];
  const roundAt = new Map();     // worker handle -> tick its latest round started
  const trouble = new Map();     // worker handle -> { tick, kind, step, list, text }
  let seen = 0, version = 0;
  function read() {
    if (!world.events) return false;
    const total = world.events.total;
    if (total === seen) return false;
    seen = eventsSince(world, seen, evs);
    let added = false;
    for (const e of evs) {
      const own = e.player === player;
      if (own && e.worker >= 0) {
        if (e.kind === EV_ROUND) roundAt.set(e.worker, e.tick);
        else if ((e.kind === EV_GAVE_UP || e.kind === EV_STEP_END) && isTrouble(e)) trouble.set(e.worker, { tick: e.tick, kind: e.kind, step: e.step, list: e.list, text: e.whyText });
        else if (e.kind === EV_DIED) { roundAt.delete(e.worker); trouble.delete(e.worker); }
      }
      if (!own && !(SEEN_KINDS.has(e.kind) && visibleTo(fv, SEE_INFO, e.player, e.x, e.y))) continue;
      // Rounds starting and arriving home are many and say little: left out of the lines.
      if (e.kind === EV_ROUND || e.kind === EV_HOME) continue;
      let who = own ? '' : 'Enemy';
      if (own && e.scroll >= 0) who = scrollName(e.scroll) || 'custom orders';
      if (e.worker >= 0) who += `${who ? ', ' : ''}worker ${e.slot}`;
      const text = `${clockText(e.tick)} ${who ? `${who}: ` : ''}${eventWords(e)} at ${e.x}, ${e.y}`;
      lines.push({ n: e.n, tick: e.tick, own, handle: e.worker, slot: e.slot, scroll: own ? e.scroll : -1, trouble: isTrouble(e), x: e.x, y: e.y, text });
      added = true;
    }
    if (lines.length > LINES_MAX) lines.splice(0, lines.length - LINES_MAX);
    if (added) version++;
    return added;
  }
  /**
   * Worker slot i's last trouble while its round lasts, in words ("gave up at step 3: ..."), or ''.
   */
  function troubleWords(i) {
    const ws = world.workers;
    if (i < 0 || i >= ws.count || ws.state[i] === W_NONE) return '';
    const h = ((ws.gen[i] << 16) | i) >>> 0;
    const t = trouble.get(h);
    if (!t) return '';
    const r = roundAt.get(h);
    if (r !== undefined && r > t.tick) return '';
    const at = `step ${t.step + 1}${LIST_NAMES[t.list] || ''}`;
    return t.kind === EV_GAVE_UP ? `gave up at ${at}: ${t.text}` : `${at} ended: ${t.text}`;
  }
  return { read, lines, troubleWords, get version() { return version; } };
}

/**
 * The panel. root: the HUD. book: from createLogBook. selection (ui/select.js). select(slots):
 * select these and look at them. focus(x, y). jobs(): [{ id, name }] the player's named jobs.
 * header(): the first lines of "Copy log". saveRecord(): downloads the match record.
 */
export function createLogPanel(root, { world, player, book, selection, select, focus, jobs, header, saveRecord }) {
  const el = document.createElement('div');
  el.className = 'panel log-panel';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Log');
  el.innerHTML = `
    <div class="lg-head"><h2>Log</h2>
      <button type="button" class="lg-close" aria-label="Close" title="Close (L or Esc)">×</button></div>
    <div class="lg-filters">
      <button type="button" class="lg-f" data-f="sel" aria-pressed="false" title="Only the selected workers">Selected</button>
      <button type="button" class="lg-f" data-f="trouble" aria-pressed="false" title="Only steps that did nothing, rounds given up and deaths">Troubles</button>
      <select class="lg-job" title="Only one job"><option value="-1">All jobs</option></select>
    </div>
    <ol class="lg-list"></ol>
    <textarea class="lg-copy" hidden readonly aria-label="The log as text: copy it from here"></textarea>
    <div class="lg-foot">
      <button type="button" class="lg-copy-btn" title="The lines shown, with the map and the selected workers' scrolls, to the clipboard">Copy log</button>
      <button type="button" class="lg-save" title="A file of the whole match so far: send it with a fault report">Save match record</button>
    </div>`;
  root.appendChild(el);
  const list = el.querySelector('.lg-list'), jobSel = el.querySelector('.lg-job'), copyBox = el.querySelector('.lg-copy');
  const filter = { sel: false, trouble: false, job: -1 };
  let open = false, holding = false, last = -1, shownKey = '', jobsKey = '';
  let visible = [];

  el.addEventListener('pointerdown', () => { holding = true; });
  window.addEventListener('pointerup', () => { holding = false; });
  window.addEventListener('pointercancel', () => { holding = false; });

  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  function pick() {
    const sel = filter.sel ? new Set(selection.handles()) : null;
    const out = [];
    for (let k = book.lines.length - 1; k >= 0; k--) {
      const l = book.lines[k];
      if (filter.trouble && !l.trouble) continue;
      if (filter.job >= 0 && l.scroll !== filter.job) continue;
      if (sel && !sel.has(l.handle)) continue;
      out.push(l);
    }
    return out;
  }

  function refreshJobs() {
    const js = jobs();
    const key = js.map((j) => `${j.id}:${j.name}`).join('|');
    if (key === jobsKey) return;
    jobsKey = key;
    jobSel.innerHTML = `<option value="-1">All jobs</option>${js.map((j) => `<option value="${j.id}">${esc(j.name)}</option>`).join('')}`;
    if (!js.some((j) => j.id === filter.job)) filter.job = -1;
    jobSel.value = String(filter.job);
  }

  function build() {
    refreshJobs();
    visible = pick();
    const key = `${book.version}|${filter.sel ? selection.version : ''}|${filter.trouble}|${filter.job}`;
    if (key === shownKey) return;
    shownKey = key;
    list.innerHTML = visible.length
      ? visible.map((l, k) => `<li><button type="button" class="lg-line${l.trouble ? ' trouble' : ''}${l.own ? '' : ' enemy'}" data-k="${k}">${esc(l.text)}</button></li>`).join('')
      : '<li class="lg-none">Nothing to show.</li>';
  }

  function update(now) {
    book.read();
    if (!open || holding || now - last < REFRESH_MS) return;
    last = now;
    build();
  }

  function setOpen(on) {
    open = !!on;
    el.hidden = !open;
    root.classList.toggle('log-open', open);
    if (open) { book.read(); shownKey = ''; copyBox.hidden = true; build(); last = performance.now(); }
    return open;
  }

  function setFilter(name, value) {
    if (name === 'job') filter.job = Number(value);
    else filter[name] = value === undefined ? !filter[name] : !!value;
    for (const b of el.querySelectorAll('.lg-f')) {
      const on = !!filter[b.dataset.f];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    shownKey = '';
    build();
    return filter;
  }

  /** The text "Copy log" puts on the clipboard. */
  function copyText() {
    const lines = open ? visible : pick();
    return `${header().join('\n')}\n\n${lines.map((l) => l.text).join('\n')}\n`;
  }
  async function copy() {
    const text = copyText();
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; } } catch { ok = false; }
    if (!ok) {
      // Refused (no permission, or not a secure page): the text in a box, selected, to copy by hand.
      copyBox.hidden = false;
      copyBox.value = text;
      copyBox.focus();
      copyBox.select();
    }
    return ok;
  }

  /** A tap on line k (of those shown): its worker selected, the camera there. */
  function tapLine(k) {
    const l = visible[k];
    if (!l) return false;
    const i = l.own && l.handle >= 0 ? workerFromHandle(world, l.handle) : -1;
    if (i >= 0 && !world.workers.inKeep[i]) select([i]);
    else if (i >= 0) select([i], false);
    focus(l.x + 0.5, l.y + 0.5);
    return true;
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('lg-close')) setOpen(false);
    else if (b.dataset.f) setFilter(b.dataset.f);
    else if (b.classList.contains('lg-copy-btn')) copy();
    else if (b.classList.contains('lg-save')) saveRecord();
    else if (b.dataset.k !== undefined) tapLine(Number(b.dataset.k));
    b.blur();
  });
  jobSel.addEventListener('change', () => setFilter('job', jobSel.value));

  return {
    update, setOpen, toggle: () => setOpen(!open), setFilter, tapLine, copy, copyText, element: el,
    get isOpen() { return open; },
    get shown() { return visible.map((l) => l.text); },
    get filter() { return { ...filter }; },
  };
}

