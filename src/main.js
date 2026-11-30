// The page: starts a match (src/match.js), runs the simulation at its fixed rate, draws it, and
// lets the player at this screen (player 0) look around, look underground (the "Underground"
// panel), select his workers, give them the quick orders, and direct them with order scrolls:
// the shelf along the bottom (hand out, gate, select by scroll), the editor (with the path
// preview) and the roster. Player 1 is the stand-in bot.
//
// Every player action is a command passed to issue() below, the one door into the world: the
// interface never writes to the world itself. Online play will hook in there (send to the host
// instead of applying here). Commands apply at once, also while the game is paused; the match
// records them (world.commandLog), so a match can be replayed.
//
// URL options: seed (default 1), size (160 by default; 512 is the stress map), workers (in all,
// half per castle; 30 per castle by default), view (surface, cut or xray: the view to start in),
// known=all (every cell counts as discovered), debug=1 (the statistics panel), dev=1 (the
// development tools: a "Blast" toggle; while it is on a tap blasts a crater). For automated checks
// it exposes window.__tt (see the end).

import { applyCommand } from './sim/commands.js';
import { W_NONE, W_DIG, DIG_NONE, BLAST_RADIUS_MAX } from './sim/constants.js';
import { workerHandle, workerFromHandle } from './sim/workers.js';
import { createTicker } from './ticker.js';
import { createMatch } from './match.js';
import { createDemoBot } from './bots/demo.js';
import { createRenderer, VIEW_CUT } from './render/renderer.js';
import { createCamera, placeCamera, updateCamera, screenRay } from './render/camera.js';
import { pickCell, createPick } from './render/pick.js';
import { createInput } from './ui/input.js';
import { createHud } from './ui/hud.js';
import { createUndergroundControl } from './ui/underground.js';
import { createSelection, pickWorker, workersInBox, PICK_RADIUS_MOUSE, PICK_RADIUS_TOUCH } from './ui/select.js';
import { createPanels } from './ui/panels.js';
import { createShelf, GATE_SVG, esc } from './ui/shelf.js';
import { createEditor } from './ui/editor.js';
import { createRosterPanel } from './ui/roster.js';
import { createWorldLabel } from './ui/labels.js';
import { handOut, setGate } from './ui/orders.js';
import { findScroll } from './sim/scrolls.js';
import { versionText } from './version.js';

const BLAST_RADIUS = Math.min(4, BLAST_RADIUS_MAX);
const DEG = Math.PI / 180;

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || 1;
const size = Math.max(96, Math.min(1024, Math.round((Number(params.get('size')) || 160) / 16) * 16));
const debug = params.get('debug') === '1';
const dev = params.get('dev') === '1';
const workerParam = params.get('workers');
const workers = workerParam === null ? null : Math.max(0, Math.min(5000, Math.round(Number(workerParam)) || 0));
const allKnown = params.get('known') === 'all';
const startView = params.get('view');
const touch = matchMedia('(pointer: coarse)').matches;
const PLAYER = 0; // the player at this screen
const BOT = 1;

const canvas = document.getElementById('view');
const hudRoot = document.getElementById('hud');

function fail(message) {
  hudRoot.innerHTML = `<div class="panel lost"><p>${message}</p></div>`;
}

let world, renderer;
try {
  ({ world } = createMatch({ seed, size, workers }));
  renderer = createRenderer(canvas, world, { onContextLost: () => hud.showLost(), markerScale: touch ? 1.15 : 1 });
} catch (err) {
  fail(`This page cannot start here: ${err.message}`);
  throw err;
}

/**
 * THE way the interface acts on the world: every player action is a command, validated and
 * applied by the rules (and recorded). Returns whether it was accepted.
 */
function issue(command) {
  return applyCommand(world, command);
}

const cam = createCamera(world);
// Start looking at the first castle from the side of the map's middle, as in the chosen look.
const home = world.castles[0] || { x: size / 2, y: size / 2 };
placeCamera(cam, { x: home.x + 22, y: home.y + 6, distance: 92, turn: 0, tilt: 50 * DEG });

const bot = createDemoBot({ world, player: BOT, issue });
const ticker = createTicker(world, () => bot.afterTick());
renderer.setView({ player: PLAYER, allKnown });

const hud = createHud(hudRoot, { cam, renderer, ticker, world, version: versionText(), debug, touch });
const selection = createSelection(world, PLAYER);
const panels = createPanels(hudRoot, {
  world, player: PLAYER, selection, issue, ticker, dev, touch,
  sheet: { canvas: renderer.markers.sheet, cells: renderer.markers.cells },
  onLine: (slots, scrollSlot) => { if (scrollUi) scrollUi.refreshScrollButtons(scrollSlot); },
});
const pic = panels.pic;
const ctx = { world, player: PLAYER, issue };

// The order-scroll interface (shelf, editor, path preview, roster) is part built: its wiring
// below is complete, but it has no CSS yet and is not called from the frame loop. Switched off
// until that is done (see .claude/briefs/m2c-handover.md).
const SCROLL_UI = false;
let scrollUi = null;
if (SCROLL_UI) scrollUi = setUpScrollUi();

function setUpScrollUi() {

/** Makes these slots the selection; with focus, the camera goes to them too. */
function selectSlots(slots, focus = false) {
  selection.set(slots);
  selection.refresh();
  if (focus && slots.length) focusOn(slots);
  panels.refreshSoon();
}

/** Moves the camera (smoothly) to the middle of these workers, a little closer if far out. */
function focusOn(slots) {
  const ws = world.workers;
  let sx = 0, sy = 0, n = 0;
  for (const i of slots) { sx += ws.x[i] + 0.5; sy += ws.y[i] + 0.5; n++; }
  if (!n) return;
  cam.goal.x = sx / n;
  cam.goal.y = sy / n;
  cam.goal.distance = Math.min(cam.goal.distance, 70);
  underground.userMoved();
}

// --- the scroll shelf, the editor, the roster ---
const editor = createEditor(hudRoot, {
  ctx, selection, cam, renderer, pic, touch,
  onSaved: () => { shelf.refreshSoon(); panels.refreshSoon(); },
});
const roster = createRosterPanel(hudRoot, {
  ctx, pic, select: selectSlots,
  edit: (o) => openEditor(o),
});
const shelf = createShelf(hudRoot, {
  ctx, selection, pic,
  edit: (o) => openEditor(o),
  roster: () => { if (editor.isOpen) editor.close(); roster.toggle(); },
  select: selectSlots,
  dropTarget: cardTarget,
  drop: cardDrop,
});

function openEditor(o) {
  roster.setOpen(false);
  return editor.open(o);
}

/** "Edit scroll" and "Custom orders" at the right end of the selection line. */
const scrollButtons = panels.extra;
scrollButtons.innerHTML = `
  <button type="button" class="sel-edit" title="Edit the scroll these workers follow"><span class="long">Edit scroll</span><span class="short">Edit</span></button>
  <button type="button" class="sel-custom" title="A one-off list for the selection, not kept on the shelf"><span class="long">+ Custom orders</span><span class="short">+ Custom</span></button>`;
const editBtn = scrollButtons.querySelector('.sel-edit');
let lineScroll = -1;
function refreshScrollButtons(scrollSlot) {
  lineScroll = scrollSlot >= 0 && world.scrolls[scrollSlot] ? scrollSlot : -1;
  editBtn.hidden = lineScroll < 0;
}
editBtn.addEventListener('click', () => {
  if (lineScroll >= 0 && world.scrolls[lineScroll]) openEditor({ mode: 'edit', id: world.scrolls[lineScroll].id });
  editBtn.blur();
});
scrollButtons.querySelector('.sel-custom').addEventListener('click', (e) => {
  openEditor({ mode: 'custom', id: lineScroll >= 0 && world.scrolls[lineScroll] ? world.scrolls[lineScroll].id : -1 });
  e.currentTarget.blur();
});

// The label over player 0's gate: the scroll new workers get.
const myCastle = world.castles.find((c) => c.owner === PLAYER) || null;
const gateLabel = createWorldLabel(hudRoot, 'gate-label');
gateLabel.show(!!myCastle);
let gateShown = null;
function updateGateLabel(cssW, cssH) {
  if (!myCastle) return;
  const id = world.gateScroll[PLAYER];
  const slot = id >= 0 ? findScroll(world, PLAYER, id) : -1;
  const name = slot >= 0 ? world.scrolls[slot].name : null;
  if (name !== gateShown) {
    gateShown = name;
    gateLabel.html(`${GATE_SVG}<span>new workers: <b>${name === null ? 'go home' : esc(name)}</b></span>`);
    gateLabel.el.classList.toggle('none', name === null);
  }
  const gx = myCastle.gateX, gy = myCastle.gateY;
  gateLabel.place(cam, gx + 0.5, gy + 0.5, world.top[gy * world.width + gx] + 4.2, cssW, cssH);
}

/** Is tile (x, y) the player's own keep or gate (for dropping a card on it)? */
function onOwnCastle(x, y) {
  if (!myCastle) return false;
  const near = (cx, cy, r) => Math.abs(x - cx) <= r && Math.abs(y - cy) <= r;
  return near(myCastle.gateX, myCastle.gateY, 4) || near(myCastle.x, myCastle.y, 7);
}

/**
 * What a card dragged to client point (sx, sy) would do: { kind, text, slot } (kind 'worker',
 * 'gate', 'sel' or 'none'). NaN ends the drag.
 */
function cardTarget(sx, sy, id) {
  gateLabel.el.classList.remove('target');
  if (Number.isNaN(sx)) return null;
  const s = findScroll(world, PLAYER, id);
  if (s < 0) return null;
  const name = world.scrolls[s].name;
  const r = canvas.getBoundingClientRect(), x = sx - r.left, y = sy - r.top;
  const i = workerAt(x, y, false);
  if (i >= 0) return { kind: 'worker', text: `Give "${name}" to this worker`, slot: i };
  if (pickAt(x, y) && onOwnCastle(hit.x, hit.y)) {
    gateLabel.el.classList.add('target');
    return { kind: 'gate', text: `New workers get "${name}"` };
  }
  if (selection.size) return { kind: 'sel', text: `Give "${name}" to the ${selection.size} selected` };
  return { kind: 'none', text: 'Drop it on a worker or on the gate, or select workers first' };
}

/** A card dropped on the view: to the worker under it, the gate, or the selection. */
function cardDrop(sx, sy, id) {
  const t = cardTarget(sx, sy, id);
  gateLabel.el.classList.remove('target');
  if (!t) return false;
  let ok = false;
  if (t.kind === 'worker') ok = handOut(ctx, id, [workerHandle(world, t.slot)]);
  else if (t.kind === 'gate') ok = setGate(ctx, id);
  else if (t.kind === 'sel') ok = handOut(ctx, id, selection.handles());
  panels.refreshSoon();
  return ok;
}

// Still to do when this is switched on: call shelf.update(now), editor.update(now, cssW, cssH),
// roster.update(now) and updateGateLabel(cssW, cssH) from frame(); Escape closes the editor or
// roster before clearing the selection; a tap on an underground pill selects
// renderer.markers.pillMembers(); window.__tt helpers.
return { shelf, editor, roster, refreshScrollButtons, updateGateLabel, selectSlots, focusOn, openEditor };
}

/**
 * The worker of this player to put the cut through, nearest to (x, y): one of the selection if
 * any is digging or about to, else one digging now, else one with a digging mode, else none (-1).
 */
function findDigger(x, y) {
  const ws = world.workers;
  let best = -1, bestD = Infinity, bestRank = 9;
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== PLAYER) continue;
    let rank = ws.state[i] === W_DIG ? 0 : ws.dig[i] !== DIG_NONE ? 1 : 3;
    if (rank > 1) continue;
    if (!selection.has(i)) rank += 2;
    const dx = ws.x[i] + 0.5 - x, dy = ws.y[i] + 0.5 - y, d = dx * dx + dy * dy;
    if (rank < bestRank || (rank === bestRank && d < bestD)) { best = i; bestD = d; bestRank = rank; }
  }
  return best;
}
const underground = createUndergroundControl(hudRoot, { cam, renderer, world, findDigger, player: PLAYER });
if (startView) underground.setMode(startView);

const o = new Float64Array(3), d = new Float64Array(3), hit = createPick();
/**
 * The solid cell under a CSS-pixel point of the canvas, in `hit`; false if none. In the
 * cutaway the ray starts at the cut plane, so it finds what is drawn, not the land taken away.
 */
function pickAt(sx, sy) {
  const r = canvas.getBoundingClientRect();
  screenRay(cam, sx, sy, r.width, r.height, o, d);
  if (renderer.view.mode === VIEW_CUT) {
    const p = renderer.view.plane;
    const no = p[0] * o[0] + p[1] * o[1] + p[2] * o[2], nd = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
    if (no > p[3] && nd < 0) {
      const t = (p[3] - no) / nd + 1e-4;
      o[0] += d[0] * t; o[1] += d[1] * t; o[2] += d[2] * t;
    }
  }
  return pickCell(world, o[0], o[1], o[2], d[0], d[1], d[2], hit);
}

/** The slot of this player's drawn worker at a screen point (within the pick radius), or -1. */
function workerAt(sx, sy, isTouch) {
  const screen = renderer.markers.screen;
  const k = pickWorker(screen, sx, sy, isTouch ? PICK_RADIUS_TOUCH : PICK_RADIUS_MOUSE, world, PLAYER);
  return k >= 0 ? screen.slot[k] : -1;
}

let hoverX = null, hoverY = null;
const boxList = [];
const input = createInput(canvas, cam, {
  heightAt: (sx, sy) => (pickAt(sx, sy) ? hit.z + 1 : null),
  onTap(sx, sy, { shift, touch: isTouch }) {
    if (panels.blast) {
      // The development tool: a crater where the tap lands, as a command like any other.
      if (pickAt(sx, sy)) issue({ t: 'blast', x: hit.x, y: hit.y, z: hit.z, radius: BLAST_RADIUS });
      return;
    }
    const i = workerAt(sx, sy, isTouch);
    if (i >= 0) { if (shift) selection.toggle(i); else selection.set([i]); }
    else if (!shift) selection.clear();
  },
  onDoubleTap(sx, sy, { touch: isTouch }) {
    if (panels.blast) return;
    const i = workerAt(sx, sy, isTouch);
    if (i >= 0) selection.sameScroll(i);
  },
  onBox(phase, x0, y0, x1, y1, { shift }) {
    if (phase === 'arm') { panels.showHold(x0, y0); return; }
    panels.endHold();
    if (phase === 'move') { panels.showBox(x0, y0, x1, y1); return; }
    panels.showBox(null);
    if (phase !== 'end') return;
    const screen = renderer.markers.screen;
    const n = workersInBox(screen, x0, y0, x1, y1, boxList, world, PLAYER);
    const slots = [];
    for (let k = 0; k < n; k++) slots.push(screen.slot[boxList[k]]);
    if (shift) selection.add(slots); else selection.set(slots);
  },
  onHover(sx, sy) { hoverX = sx; hoverY = sy; },
  onUserMove: () => underground.userMoved(),
});

// Keys for the selection and the clock. (The camera's keys are in input.js, the views' in
// underground.js.)
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') && e.target.type !== 'range') return;
  if (e.code === 'Escape') selection.clear();
  else if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) panels.setPaused(!panels.paused); }
  else if (e.repeat) return;
  else if (e.code === 'KeyH') panels.quick('halt');
  else if (e.code === 'KeyT') panels.quick('turn');
  else if (e.code === 'KeyG') panels.quick('home');
});

const overlay = { player: PLAYER, selected: null, hover: -1 };
let last = performance.now();
function frame(now) {
  const ms = now - last;
  const dt = Math.min(0.1, ms / 1000);
  last = now;
  input.update(dt);
  underground.update();
  updateCamera(cam, dt);
  const alpha = ticker.frame(ms);
  selection.refresh();
  overlay.selected = selection.slots;
  overlay.hover = hoverX !== null && !touch ? workerAt(hoverX, hoverY, false) : -1;
  renderer.draw(cam, now / 1000, alpha, dt, overlay);
  hud.update(now);
  panels.update(now);
  if (!api.ready && renderer.ready) api.ready = true;
  requestAnimationFrame(frame);
}

/** This player's live workers, for automated checks: [{ slot, handle, x, y, z, ... }]. */
function listWorkers(owner = PLAYER) {
  const ws = world.workers, out = [];
  for (let i = 0; i < ws.count; i++) {
    if (ws.state[i] === W_NONE || ws.owner[i] !== owner) continue;
    const s = ws.scroll[i];
    out.push({
      slot: i, handle: workerHandle(world, i), x: ws.x[i], y: ws.y[i], z: ws.z[i], state: ws.state[i],
      scroll: s >= 0 ? world.scrolls[s].name : null, list: ws.list[i], step: ws.step[i],
      stuck: ws.stuckTimer[i] > 0, halted: !!ws.halted[i], idle: !!ws.idle[i], dir: ws.dir[i],
      load: ws.loadAmount[i], loadRes: ws.loadRes[i], dig: ws.dig[i],
      under: world.top[ws.y[i] * world.width + ws.x[i]] > ws.z[i],
    });
  }
  return out;
}

// For automated checks (screenshots, the benchmark, the control check). Angles in degrees.
const api = {
  ready: false,
  stats: renderer.stats,
  renderer,
  world,
  camera: cam,
  ticker,
  selection,
  panels,
  issue,
  /** The solid cell under a CSS-pixel point of the canvas, or null. */
  pick(sx, sy) {
    return pickAt(sx, sy) ? { x: hit.x, y: hit.y, z: hit.z, face: hit.face } : null;
  },
  setCamera({ x, y, distance, turn, tilt } = {}) {
    placeCamera(cam, {
      x, y, distance,
      turn: turn === undefined ? undefined : turn * DEG,
      tilt: tilt === undefined ? undefined : tilt * DEG,
    });
    return true;
  },
  /** A crater at tile (x, y), through the blast command. */
  blastAt(x, y) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= world.width || y >= world.height) return false;
    return issue({ t: 'blast', x, y, z: world.top[y * world.width + x], radius: BLAST_RADIUS });
  },
  /** Runs n ticks at once (with the bot), to show a later moment. */
  runTicks(n) { ticker.runTicks(n | 0); return world.workers.alive; },
  /** Stops or restarts the game's clock, as the pause button does (drawing goes on). */
  pause(on = true) { return panels.setPaused(on); },
  get workers() { return world.workers.alive; },
  /** Player p's live workers (default this player), with what each is doing. */
  list: listWorkers,
  /** Selects these slots (this player's only). Returns the selection's size. */
  select(slots) { selection.set(slots); selection.refresh(); return selection.size; },
  /** Selects this player's workers for which filter(worker from list()) is true, at most max. */
  selectWhere(filter, max = Infinity) {
    const slots = listWorkers().filter(filter).slice(0, max).map((w) => w.slot);
    return api.select(slots);
  },
  /** Selects the n workers of this player nearest to tile (x, y). */
  selectNear(x, y, n = 1) {
    const all = listWorkers().sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    return api.select(all.slice(0, n).map((w) => w.slot));
  },
  get selected() { return selection.liveSlots(); },
  /** A quick order to the selection, as the buttons give it ('halt', 'turn', 'home'). */
  quick(order) { return panels.quick(order); },
  /** Where worker `slot` was drawn last frame: { fx, fy, hx, hy } in CSS pixels, or null. */
  screenOf(slot) {
    const s = renderer.markers.screen;
    for (let k = 0; k < s.n; k++) if (s.slot[k] === slot) return { fx: s.fx[k], fy: s.fy[k], hx: s.hx[k], hy: s.hy[k] };
    return null;
  },
  slotOf(handle) { return workerFromHandle(world, handle); },
  setBlast(on) { return panels.setBlast(on); },
  get markerStats() { return { ...renderer.markers.stats }; },
  /**
   * The main program's time for the markers of one frame, in ms, averaged over n runs of the
   * marker layer's update on the current frame (the browser's clock is too coarse for one).
   */
  timeMarkers(n = 300) {
    const r = canvas.getBoundingClientRect();
    const t0 = performance.now();
    for (let k = 0; k < n; k++) renderer.markers.update(cam, r.width, r.height, renderer.figures, overlay, renderer.view);
    return (performance.now() - t0) / n;
  },

  // The underground views.
  /** 'surface', 'cut' or 'xray' (or 0, 1, 2). Returns the mode now. */
  setView(mode) { underground.setMode(mode); return underground.mode; },
  /** The slider, as if moved by hand: cutaway 0 = the camera's edge of the map; X-ray levels. */
  setSlider(v) { return underground.setSlider(v); },
  /** Puts the cut through tile (x, y). */
  setCut(x, y) { underground.setCut(x, y); return true; },
  /** Puts the cut through the nearest digging worker and follows it. Returns whether one was found. */
  followDiggers(on = true) { return underground.setFollow(on); },
  get view() { return { mode: underground.mode, cut: underground.cut, following: underground.following, quarter: renderer.view.quarter }; },
  get undergroundStats() { return renderer.underground ? { ...renderer.underground.stats } : null; },
  /** A promise that resolves after n frames have been drawn (for automated pictures). */
  frames(n = 1) {
    return new Promise((resolve) => {
      let k = 0;
      const step = () => { if (++k >= n) resolve(k); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  },
};
window.__tt = api;
requestAnimationFrame(frame);
