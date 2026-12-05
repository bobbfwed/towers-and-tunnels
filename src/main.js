// The page: starts a match against the computer opponent (src/game.js: the match of src/match.js
// and the bot of src/bots/bot.js, which plays the red castle), shows the start screen over it
// (the clock stands still until "Play"), runs the simulation at its fixed rate, draws it, and
// lets the player at this screen (player 0) look around, look underground (the "Underground"
// panel), select his workers, give them the quick orders, and direct them with order scrolls:
// the shelf along the bottom (hand out, gate, shares, select by scroll), the editor (with the path
// preview) and the roster. The menu button and the end panel's "New match" lead back to the start
// screen with a new match.
//
// Every player action is a command passed to issue() below, the one door into the world: the
// interface never writes to the world itself. Online play will hook in there (send to the host
// instead of applying here). The bot's commands go through the same door. Commands apply at once,
// also while the game is paused; the match records them (world.commandLog), so a match can be
// replayed.
//
// URL options: seed (fixes the map; without it every match gets a new one), play=1 (skip the start
// screen: the checking tools and the benchmark use it), size (256 by default; 512 is the stress
// map), workers (in all, half per castle; 100 per castle by default), view (surface, cut or xray:
// the view to start in), known=all (every cell counts as discovered), fog=0 (no fog of war),
// debug=1 (the statistics panel), dev=1 (the development tools: a "Blast" toggle; while it is on a
// tap blasts a crater). For automated checks it exposes window.__tt (see the end).

import { applyCommand } from './sim/commands.js';
import { W_NONE, BLAST_RADIUS_MAX, DIR_DX, DIR_DY } from './sim/constants.js';
import { workerHandle, workerFromHandle } from './sim/workers.js';
import { createTicker } from './ticker.js';
import { scrollTemplates } from './match.js';
import { createGame, BOT_PLAYER } from './game.js';
import { readPageOptions, newMatchUrl } from './options.js';
import { createStartScreen } from './ui/start.js';
import { createMenu } from './ui/menu.js';
import { createRenderer, VIEW_CUT } from './render/renderer.js';
import { createCamera, placeCamera, updateCamera, screenRay } from './render/camera.js';
import { pickCell, createPick } from './render/pick.js';
import { createInput } from './ui/input.js';
import { createHud } from './ui/hud.js';
import { createUndergroundControl } from './ui/underground.js';
import { createSelection, pickWorker, workersInBox, tapReach, PICK_RADIUS_MOUSE, PICK_RADIUS_TOUCH } from './ui/select.js';
import { createPanels, stepText as panelStepText } from './ui/panels.js';
import { stepBase } from './sim/scrolls.js';
import { createShelf, GATE_SVG, esc } from './ui/shelf.js';
import { createEditor } from './ui/editor.js';
import { createRosterPanel } from './ui/roster.js';
import { createWorldLabel, projectPoint } from './ui/labels.js';
import { createAreaView } from './ui/area.js';
import { createSiteLabels } from './ui/sites.js';
import { createCastlePanels } from './ui/castle.js';
import { createSiegePanel } from './ui/siege.js';
import { createEndPanel } from './ui/endpanel.js';
import { createTemplateChooser } from './ui/templates.js';
import { createMinimap } from './ui/minimap.js';
import { createStockEffects } from './ui/stockfx.js';
import { createLogBook, createLogPanel, buildMatchRecord, recordFileName, clockText } from './ui/log.js';
import { visibleTo, SEE_WORKER } from './render/fog.js';
import { groundTop } from './render/ground.js';
import { handOut, setGate, shelfSlots } from './ui/orders.js';
import { runPreview, workerStart, gateStart } from './ui/preview.js';
import { toDef } from './ui/scroll-model.js';
import { findScroll } from './sim/scrolls.js';
import { createRoster, fillRoster } from './sim/roster.js';
import { versionText } from './version.js';
import { createSound, soundPrefs } from './audio/sound.js'; // sound

const BLAST_RADIUS = Math.min(4, BLAST_RADIUS_MAX);
const DEG = Math.PI / 180;

const opts = readPageOptions(location.search);
const { seed, size, workers, debug, dev, allKnown, fogOn, startView } = opts;
const touch = matchMedia('(pointer: coarse)').matches;
const PLAYER = 0; // the player at this screen; the bot plays BOT_PLAYER (the red castle)

const canvas = document.getElementById('view');
const hudRoot = document.getElementById('hud');

function fail(message) {
  hudRoot.innerHTML = `<div class="panel lost"><p>${message}</p></div>`;
}

let world, renderer, game;
try {
  // The bot looks at the map once here, before the first tick (a few hundred milliseconds).
  game = createGame({ seed, size, workers, issue: (c) => issue(c) });
  world = game.world;
  renderer = createRenderer(canvas, world, { onContextLost: () => hud.showLost(), markerScale: touch ? 1.15 : 1, fog: fogOn });
} catch (err) {
  fail(`This page cannot start here: ${err.message}`);
  throw err;
}

/**
 * THE way the interface acts on the world: every player action is a command, validated and
 * applied by the rules (and recorded). Returns whether it was accepted. The bot's commands come
 * through here too.
 */
function issue(command) {
  return applyCommand(world, command);
}

const cam = createCamera(world);
// Start looking at the player's castle with its door to the right and the road leaving it, as in
// the chosen look. Castles face a direction chosen by the seed (castle.facing, castle.turn quarter
// turns clockwise of the east-facing layout), so the offsets and the camera's heading turn with it:
// the first view always shows the door, the road and the home supplies, never the castle's back.
const home = world.castles.find((c) => c.owner === PLAYER) || world.castles[0] || { x: size / 2, y: size / 2, facing: 2, turn: 0 };
const FACE = home.facing === undefined ? 2 : home.facing, FDX = DIR_DX[FACE], FDY = DIR_DY[FACE];
/** A point `along` tiles out of the door's side and `side` tiles to its right, from the castle. */
const fromCastle = (along, side) => ({ x: home.x + along * FDX - side * FDY, y: home.y + along * FDY + side * FDX });
const HOME_TURN = ((home.turn | 0) * 90) * DEG;
const PLAY_VIEW = { ...fromCastle(22, 6), distance: 92, turn: HOME_TURN, tilt: 50 * DEG };
// Behind the start screen: the castle in the upper half of the screen, above the panel.
if (opts.startHeld) placeCamera(cam, { ...fromCastle(3, 14), distance: 70, turn: HOME_TURN, tilt: 46 * DEG });
else placeCamera(cam, PLAY_VIEW);

// The bot thinks at tick 0 (it writes its jobs), then every BOT_THINK_TICKS ticks: in a task of
// its own after the frame, or at once during a fast-forward (game.js says why).
const later = (fn) => setTimeout(fn, 0);
const ticker = createTicker(world, (bulk) => {
  if (bulk) { if (game.thinkDue()) game.think(); } else game.deferThink(later);
  endPanel.afterTick();
}, () => game.flush());
if (game.thinkDue()) game.think();
// The start screen holds the clock until "Play" (?play=1 skips it).
ticker.held = opts.startHeld;
renderer.setView({ player: PLAYER, allKnown });

const hud = createHud(hudRoot, { cam, renderer, ticker, world, version: versionText(), debug, touch, player: PLAYER, bot: game.stats });
const selection = createSelection(world, PLAYER);
// The event log as the player may read it (ui/log.js): the Log panel's lines and each worker's last
// trouble for the selection line.
const logBook = createLogBook(world, PLAYER, renderer.fogView, (id) => { const s = findScroll(world, PLAYER, id); return s >= 0 ? world.scrolls[s].name : ''; });
const panels = createPanels(hudRoot, {
  world, player: PLAYER, selection, issue, ticker, dev, touch, troubleOf: (i) => logBook.troubleWords(i),
  sheet: { canvas: renderer.markers.sheet, cells: renderer.markers.cells },
  onLine: (slots, scrollSlot) => refreshScrollButtons(scrollSlot),
});
const pic = panels.pic;
const ctx = { world, player: PLAYER, issue };

/** Makes these slots the selection; with focus, the camera goes to them too. */
function selectSlots(slots, focus = false) {
  selection.set(slots);
  selection.refresh();
  // While the cutaway follows, it goes on following the new selection and glides there itself
  // (moving the camera here would count as a move by hand and stop it).
  if (focus && slots.length && !underground.following) focusOn(slots);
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
/** Moves the camera (smoothly) to look at point (x, y), a little closer if far out. */
function focusAt(x, y) {
  cam.goal.x = x; cam.goal.y = y; cam.goal.distance = Math.min(cam.goal.distance, 45); underground.userMoved();
}
const roster = createRosterPanel(hudRoot, {
  ctx, pic, select: selectSlots,
  edit: (o) => openEditor(o),
  focus: focusAt,
  selectEngine: (slot) => { siege.select(slot); const en = world.engines; if (slot >= 0) focusAt(en.x[slot] + 0.5, en.y[slot] + 0.5); },
  // A share changed in the roster shows on its card at once.
  changed: () => shelf.refreshSoon(),
});
// The castle line beside the resource bar, messages when a piece falls, labels over ruins.
const castlePanels = createCastlePanels(hudRoot, panels.bar, { world, player: PLAYER, pic, focus: focusAt, cam, renderer });
// The player's siege weapons: selecting one, its line, landing rings, messages (milestone 5).
const siege = createSiegePanel(hudRoot, {
  world, player: PLAYER, cam, renderer, pic, touch, selection, issue,
  say: (text, x, y) => castlePanels.say(text, x, y),
  focus: focusAt,
  openRunner: ({ steps, name }) => openEditor({ mode: 'new', steps, name }),
});
// "New scroll": start from nothing or from a template worked out for this castle.
const chooser = createTemplateChooser(hudRoot, {
  templates: () => { const c = world.castles.find((k) => k.owner === PLAYER); return c ? scrollTemplates(world, c) : []; },
  open: ({ steps, name, colour }) => openEditor({ mode: 'new', steps, name, colour }),
});
const shelf = createShelf(hudRoot, {
  ctx, selection, pic,
  edit: (o) => openEditor(o),
  newScroll: (anchor) => { if (chooser.isOpen) chooser.close(); else chooser.show(anchor); },
  roster: () => { if (editor.isOpen) editor.close(); roster.toggle(); },
  select: selectSlots,
  dropTarget: cardTarget,
  drop: cardDrop,
  // A share changed on a card shows in the open roster at once.
  changed: () => { panels.refreshSoon(); roster.refreshSoon(); },
});

function openEditor(o) {
  roster.setOpen(false);
  return editor.open(o);
}

/** "Edit scroll" and "Custom orders" at the right end of the selection line. */
const scrollButtons = panels.extra;
scrollButtons.innerHTML = `
  <button type="button" class="sel-edit" title="Edit the scroll these workers follow"><span class="long">Edit scroll</span><span class="short">Edit</span></button>
  <button type="button" class="sel-name" hidden title="These workers follow one-off orders: give them a name, and they join the shelf as a scroll"><span class="long">Name this scroll</span><span class="short">Name it</span></button>
  <button type="button" class="sel-custom" title="A one-off list for the selection, not kept on the shelf"><span class="long">+ Custom orders</span><span class="short">+ Custom</span></button>`;
const editBtn = scrollButtons.querySelector('.sel-edit');
const nameBtn = scrollButtons.querySelector('.sel-name');
let lineScroll = -1;
function refreshScrollButtons(scrollSlot) {
  lineScroll = scrollSlot >= 0 && world.scrolls[scrollSlot] ? scrollSlot : -1;
  editBtn.hidden = lineScroll < 0;
  const custom = lineScroll >= 0 && world.scrolls[lineScroll].custom;
  if (nameBtn.hidden === custom) nameBtn.hidden = !custom;
}
// "Name this scroll": the editor on the selection's one-off orders, the cursor in its name field.
nameBtn.addEventListener('click', () => {
  const s = selectedScrollSlot();
  if (s >= 0 && world.scrolls[s].custom && openEditor({ mode: 'edit', id: world.scrolls[s].id })) editor.focusKeep();
  nameBtn.blur();
});
/** The scroll slot every selected worker follows now, or -1 (worked out when a button is pressed,
 * not taken from the line, which is rewritten only a few times a second). */
function selectedScrollSlot() {
  const slots = selection.liveSlots();
  if (!slots.length) return -1;
  const s = world.workers.scroll[slots[0]];
  return s >= 0 && world.scrolls[s] && slots.every((i) => world.workers.scroll[i] === s) ? s : -1;
}
editBtn.addEventListener('click', () => {
  const s = selectedScrollSlot();
  if (s >= 0) openEditor({ mode: 'edit', id: world.scrolls[s].id });
  editBtn.blur();
});
scrollButtons.querySelector('.sel-custom').addEventListener('click', (e) => {
  const s = selectedScrollSlot();
  openEditor({ mode: 'custom', id: s >= 0 ? world.scrolls[s].id : -1 });
  e.currentTarget.blur();
});

// The end of the match: a panel with who won, how, how long, the workers lost (milestone 5).
const endPanel = createEndPanel(hudRoot, { world, player: PLAYER, newMatch: goNewMatch, saveRecord: () => saveRecord() });

// The Log panel (menu, key L) and the match record (ui/log.js).
const logPanel = createLogPanel(hudRoot, {
  world, player: PLAYER, book: logBook, selection,
  select: (slots) => selectSlots(slots, false),
  focus: focusAt,
  jobs: () => shelfSlots(world, PLAYER).map((s) => ({ id: world.scrolls[s].id, name: world.scrolls[s].name })),
  header: logHeader,
  saveRecord: () => saveRecord(),
});
/** The options the match was built with (createGame: createMatch with the economy on). */
function matchOptions() {
  const m = { seed, economy: true };
  if (size) m.size = size;
  if (workers !== null && workers !== undefined) m.workers = workers;
  return m;
}
/** The match record as a JSON file download: `node tools/replay.mjs <file>` replays it. */
function saveRecord() {
  const rec = buildMatchRecord(world, matchOptions(), versionText(), { search: location.search, touch });
  const blob = new Blob([JSON.stringify(rec)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = recordFileName(versionText(), seed, world.tick);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  api.lastRecord = rec;
  return rec;
}
/** The first lines of "Copy log": version, map, time, and the selected workers' scrolls as text. */
function logHeader() {
  const out = [`Towers and Tunnels ${versionText()}, map ${seed}${size ? ` (size ${size})` : ''}, tick ${world.tick} (${clockText(world.tick)})`];
  const slots = selection.liveSlots(), done = new Set();
  if (slots.length) out.push(`Selected: ${slots.length} worker${slots.length === 1 ? '' : 's'} (${slots.slice(0, 12).join(', ')}${slots.length > 12 ? ', ...' : ''})`);
  for (const i of slots) {
    const s = world.workers.scroll[i];
    if (s < 0 || done.has(s) || !world.scrolls[s]) continue;
    done.add(s);
    const sc = world.scrolls[s];
    out.push(`  ${sc.name || 'custom orders'}: ${Array.from({ length: sc.len[0] }, (_, k) => `${k + 1}. ${panelStepText(world, sc.steps, stepBase(0, k))}`).join('; ')}`);
  }
  return out;
}

/**
 * A new match: the page starts afresh at the start screen (a new world and a fresh bot; a fixed
 * ?seed= gives the same map again, otherwise a new one is picked).
 */
function goNewMatch() {
  const next = newMatchUrl(location.href);
  if (next === location.href) location.reload(); else location.assign(next);
}

// The start screen over the world of the new match, and the menu beside the pause button.
let pausedBeforeReading = false;
const start = createStartScreen(hudRoot, {
  version: versionText(), mapText: `Map ${seed}`,
  // The clock starts; the view glides out to where the match is played from.
  onPlay: () => { ticker.held = false; Object.assign(cam.goal, PLAY_VIEW); sayStartMessages(); },
  onClose: () => { panels.setPaused(pausedBeforeReading); },
});
const menu = createMenu(hudRoot, {
  tools: hudRoot.querySelector('.tools'),
  paused: () => panels.paused,
  setPaused: (on) => panels.setPaused(on),
  // The clock stands still while the points are read; it goes on as it was when they close.
  howTo: () => { pausedBeforeReading = panels.paused; panels.setPaused(true); start.showHowTo(); },
  newMatch: goNewMatch,
  openLog: () => logPanel.setOpen(true),
  saveRecord: () => saveRecord(),
});
if (opts.startHeld) start.showStart(); else sayStartMessages();

/** What the match's set-up has to tell the player (a ready-made job left out on this map), once. */
function sayStartMessages() {
  for (const text of world.startMessages || []) castlePanels.say(text, home.x + 0.5, home.y + 0.5);
}

// The area around one selected worker, and the labels over unfinished building sites.
const area = createAreaView({ world, selection, renderer });
// '+5' over the door when a load goes into the stock, and the bar's number pulsing (0.1.01).
const stockFx = createStockEffects(hudRoot, { world, player: PLAYER, cam, bar: panels.bar, pic });
const siteLabels = createSiteLabels(hudRoot, { world, player: PLAYER, cam });

// The label over player 0's door (its home tile, where workers come out, unload and wait): how
// many wait there with no job; with nobody waiting, the job new workers get if one is set on the
// gate; else nothing. Counted a few times a second; written only when the words change.
const myCastle = world.castles.find((c) => c.owner === PLAYER) || null;
const gateLabel = createWorldLabel(hudRoot, 'gate-label');
const gateCounts = createRoster();
let gateShown = null, gateCounted = -1e9;
function updateGateLabel(now, cssW, cssH) {
  if (!myCastle) return;
  if (now - gateCounted > 250) {
    gateCounted = now;
    fillRoster(world, PLAYER, gateCounts);
    const id = world.gateScroll[PLAYER];
    const slot = id >= 0 ? findScroll(world, PLAYER, id) : -1;
    const name = slot >= 0 ? world.scrolls[slot].name : null;
    const n = gateCounts.idle;
    const text = n > 0 ? `${n} waiting` : name !== null ? `new workers: ${name}` : '';
    if (text !== gateShown) {
      gateShown = text;
      if (n > 0) gateLabel.html(`${pic('hood', 13)}<span><b>${n}</b> waiting</span>`);
      else if (text) gateLabel.html(`${GATE_SVG}<span>new workers: <b>${esc(name)}</b></span>`);
      gateLabel.el.classList.toggle('waiting', n > 0);
      gateLabel.show(!!text);
    }
  }
  if (!gateShown) return;
  const gx = myCastle.gateX, gy = myCastle.gateY;
  gateLabel.place(cam, gx + 0.5, gy + 0.5, world.top[gy * world.width + gx] + 3.2, cssW, cssH);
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
  return { kind: 'none', text: 'Drop it on a worker or on the castle, or select workers first' };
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
  sound.play(ok ? 'handout' : 'refuse'); // sound
  panels.refreshSoon();
  return ok;
}

// "Follow the diggers" follows the current selection, however it was made (ui/follow.js).
const underground = createUndergroundControl(hudRoot, { cam, renderer, world, selection, player: PLAYER });
if (startView) underground.setMode(startView);

// The minimap under the compass (milestone 6): a tap or a drag moves the camera there; its small
// button folds it away (and back).
const minimap = createMinimap(hudRoot, {
  world, player: PLAYER, cam, fogView: renderer.fogView,
  view: () => [canvas.clientWidth || 1, canvas.clientHeight || 1],
  onMove: () => underground.userMoved(),
});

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
  // A tap on a castle piece (a wall, a tower, the keep) does not reach the workers behind it:
  // only workers nearer than the point it hits count.
  pickAt(sx, sy); // sets the ray o, d (from the cut plane in the cutaway)
  const maxDepth = tapReach(world, o, d, cam.eye, cam.forward, hit);
  const k = pickWorker(screen, sx, sy, isTouch ? PICK_RADIUS_TOUCH : PICK_RADIUS_MOUSE, world, PLAYER, maxDepth);
  return k >= 0 ? screen.slot[k] : -1;
}

let hoverX = null, hoverY = null;
const boxList = [], pillList = [];
const input = createInput(canvas, cam, {
  heightAt: (sx, sy) => (pickAt(sx, sy) ? hit.z + 1 : null),
  onTap(sx, sy, { shift, touch: isTouch }) {
    if (panels.blast) {
      // The development tool: a crater where the tap lands, as a command like any other.
      if (pickAt(sx, sy)) issue({ t: 'blast', x: hit.x, y: hit.y, z: hit.z, radius: BLAST_RADIUS });
      return;
    }
    // A siege weapon of the player's: right on it, it wins over its crew beside it.
    const r = canvas.getBoundingClientRect();
    const close = siege.pick(sx, sy, isTouch, r.width, r.height, isTouch ? 22 : 16);
    if (close >= 0 && !shift) { siege.select(close); return; }
    const i = workerAt(sx, sy, isTouch);
    if (i >= 0) sound.play('select'); // sound
    if (i >= 0) { siege.select(-1); if (shift) selection.toggle(i); else selection.set([i]); return; }
    const e = siege.pick(sx, sy, isTouch, r.width, r.height);
    if (e >= 0 && !shift) { siege.select(e); return; }
    // A count pill over workers underground: those workers.
    pillList.length = 0;
    if (renderer.markers.pillMembers(sx, sy, pillList) > 0) {
      if (shift) selection.add(pillList); else selection.set(pillList);
      return;
    }
    if (!shift) { selection.clear(); siege.select(-1); }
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
  // The start screen (and "How to play") has its own buttons; Space and Enter press them.
  if (start.open) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') && e.target.type !== 'range') return;
  if (e.code === 'Escape') {
    // The topmost thing goes first: the editor, then the roster, then the selection.
    if (chooser.isOpen) chooser.close();
    else if (editor.isOpen) editor.close();
    else if (logPanel.isOpen) logPanel.setOpen(false);
    else if (roster.isOpen) roster.setOpen(false);
    else if (siege.selected >= 0) siege.select(-1);
    else selection.clear();
  }
  else if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) panels.setPaused(!panels.paused); }
  else if (e.repeat) return;
  else if (e.code === 'KeyH') panels.quick('halt');
  else if (e.code === 'KeyG') panels.quick('home');
  else if (e.code === 'KeyL') logPanel.toggle();
});

const overlay = { player: PLAYER, selected: null, hover: -1, px: -1e9, py: -1e9 };
let last = performance.now();
function frame(now) {
  const ms = now - last;
  const dt = Math.min(0.1, ms / 1000);
  last = now;
  input.update(dt);
  underground.update(dt);
  updateCamera(cam, dt);
  const alpha = ticker.frame(ms);
  selection.refresh();
  overlay.selected = selection.slots;
  overlay.hover = hoverX !== null && !touch ? workerAt(hoverX, hoverY, false) : -1;
  overlay.px = hoverX !== null && !touch ? hoverX : -1e9;
  overlay.py = hoverY !== null && !touch ? hoverY : -1e9;
  renderer.draw(cam, now / 1000, alpha, dt, overlay);
  sound.frame(world, cam, panels.paused); // sound
  hud.update(now);
  panels.update(now);
  // The scroll interface: each part writes to the page only when something it shows changed.
  const cssW = canvas.clientWidth || 1, cssH = canvas.clientHeight || 1;
  shelf.update(now);
  area.update();
  siteLabels.update(now, cssW, cssH);
  editor.update(now, cssW, cssH);
  roster.update(now);
  castlePanels.update(now, cssW, cssH, renderer.pieces.takeEvents());
  siege.update(now, cssW, cssH);
  endPanel.update();
  updateGateLabel(now, cssW, cssH);
  stockFx.update(now, cssW, cssH);
  minimap.update(now);
  logPanel.update(now);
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
      under: groundTop(world, ws.y[i] * world.width + ws.x[i]) > ws.z[i],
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
  /** Runs n ticks at once (the bot thinks on the way), to show a later moment. */
  runTicks(n) { ticker.runTicks(n | 0); return world.workers.alive; },
  /** The match against the bot: its memory, its think times, refused commands (game.js). */
  game,
  get bot() { return { status: game.bot ? game.bot.status : null, ...game.stats }; },
  /** The start screen and the menu (their own buttons, for the checks). */
  start, menu,
  /** Whether the clock stands still for the start screen. */
  get held() { return ticker.held; },
  seed,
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
  /** A quick order to the selection, as the buttons give it ('halt' or 'home'). */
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
  get view() { return { mode: underground.mode, cut: underground.cut, following: underground.following, followSlot: underground.followSlot, followPoint: underground.followPoint, shift: renderer.view.cutShift, quarter: renderer.view.quarter }; },
  get undergroundStats() { return renderer.underground ? { ...renderer.underground.stats } : null; },
  // The order scrolls. These go through the interface's own functions (the ones its buttons
  // call), never the rules directly.
  shelf, editor, roster, siege, castlePanels, endPanel, minimap, stockFx,
  /** The Log panel and the event log as the player reads it (ui/log.js). */
  logPanel, logBook,
  /** "Save match record" as the menu gives it (downloads; returns the record). */
  saveRecord: () => saveRecord(),
  /** The match record now, without downloading it. */
  matchRecord: () => buildMatchRecord(world, matchOptions(), versionText()),
  /** The last record "Save match record" made (for the checks). */
  lastRecord: null,
  /** The fog of war: whether it is on, and how many tiles player 0 has seen, watches and has never seen. */
  get fog() {
    const bit = 1 << PLAYER, seen = world.seen, watch = world.watch;
    let s = 0, w = 0;
    for (let t = 0; t < seen.length; t++) { if (seen[t] & bit) s++; if (watch[t] & bit) w++; }
    return { on: renderer.fogView.on, seen: s, watched: w, never: seen.length - s, cloudUnseen: renderer.cloud ? renderer.cloud.unseen : -1 };
  },
  /** Can player 0 see enemy worker slot i now (the one test every layer uses)? */
  canSeeWorker(i) { const ws = world.workers; return visibleTo(renderer.fogView, SEE_WORKER, ws.owner[i], ws.x[i], ws.y[i]); },
  /** Selects player 0's siege weapon in slot e (-1: none), as a tap on it does. */
  selectEngine(e) { return siege.select(e); },
  /** Where weapon slot e is drawn on the screen (its middle), in CSS pixels, or null. */
  engineScreen(e) {
    const en = world.engines, r = canvas.getBoundingClientRect(), P = new Float64Array(2);
    if (e < 0 || e >= en.count || !en.state[e]) return null;
    return projectPoint(cam.viewProj, en.x[e] + 0.5, en.y[e] + 0.5, world.top[en.y[e] * world.width + en.x[e]] + 1.9, r.width, r.height, P) ? [P[0], P[1]] : null;
  },
  /** Player 0's named scrolls: [{ id, name, followers, stuck, want, gate }]. */
  get scrolls() {
    const c = shelf.counts;
    return shelfSlots(world, PLAYER).map((s) => ({
      id: world.scrolls[s].id, name: world.scrolls[s].name, followers: c.followers[s] || 0,
      stuck: c.stuck[s] || 0, want: world.scrolls[s].want, gate: world.gateScroll[PLAYER] === world.scrolls[s].id,
    }));
  },
  /** Sets how many workers job `name` wants (-1: not managed), as the card's control does. */
  setWant(name, n) { return shelf.setWant(api.scrollId(name), n); },
  /** "New scroll" from a template (its name; '' for an empty one), as the chooser does. */
  newScroll(template = '') { chooser.show(shelf.element.querySelector('.card-new')); const k = chooser.names.indexOf(template); return chooser.choose(k); },
  chooser,
  /** The words on the label over the door. */
  get doorLabel() { return gateShown; },
  /** The id of player 0's named scroll called `name`, or -1. */
  scrollId(name) {
    const s = shelfSlots(world, PLAYER).find((k) => world.scrolls[k].name === name);
    return s === undefined ? -1 : world.scrolls[s].id;
  },
  /** Opens the editor: ('new'), ('edit', name or id), ('custom'). */
  openEditor(mode = 'new', which = -1) {
    const id = typeof which === 'string' ? api.scrollId(which) : which;
    return openEditor({ mode, id });
  },
  /** Presses a card's "Hand out" for the selection. */
  handOut(name) { return shelf.giveToSelection(api.scrollId(name)); },
  /** A card menu entry ('edit', 'copy', 'gate', 'hand', 'followers', 'delete') for scroll `name`. */
  cardMenu(name, what) { return shelf.runMenu(what, api.scrollId(name)); },
  /** Drops scroll `name` on the view at CSS point (x, y), as a card dragged there would. */
  dropCard(name, x, y) { return cardDrop(x, y, api.scrollId(name)); },
  /** Opens or closes the roster. */
  showRoster(on = true) { return roster.setOpen(on); },
  /** Works out n previews of the editor's list at once: { ms (each, average), result }. */
  timePreview(n = 5) {
    const slots = selection.liveSlots();
    const start = gateStart(world, PLAYER); void slots;
    const def = toDef(editor.model);
    let r = null;
    const t0 = performance.now();
    for (let k = 0; k < n; k++) r = runPreview(world, start, def);
    return { ms: (performance.now() - t0) / n, end: r && r.end, tiles: r ? r.n - 1 : 0 };
  },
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
// --- sound: start ---
// Sound effects (src/audio/sound.js), made in code. Browsers allow sound only after a tap or a
// key, so the sound wakes at the first one (the start screen's "Play" on a phone). frame() is
// called once per drawn frame (in frame() above); interface sounds are single lines marked
// "// sound". The page hidden silences everything. ?sound=0 starts muted (not kept).
// SOUND_ON false keeps the page silent and hides the menu's sound entries.
const SOUND_ON = true;
soundPrefs.enabled = SOUND_ON;
if (new URLSearchParams(location.search).get('sound') === '0') soundPrefs.setOn(false, false);
const sound = SOUND_ON ? createSound({ fogView: renderer.fogView, player: PLAYER })
  : { unlock() {}, frame() {}, play() { return false; }, setHidden() {}, stats: {}, voices: 0, muted: true };
const wakeSound = () => { const c = sound.context; if (!c || c.state !== 'running') sound.unlock(); };
for (const type of ['pointerdown', 'pointerup', 'keydown', 'click']) window.addEventListener(type, wakeSound, true);
document.addEventListener('visibilitychange', () => sound.setHidden(document.hidden));
// A small tap for every button of the interface.
hudRoot.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('button')) sound.play('tap'); }, true);
// For the checks: voices sounding, sounds started by name, the time frame() takes.
Object.defineProperty(api, 'sound', {
  get: () => ({ ...sound.stats, byName: { ...sound.stats.byName }, voices: sound.voices, muted: sound.muted, avgMs: sound.stats.frames ? sound.stats.ms / sound.stats.frames : 0 }),
});
api.soundObject = sound;
// --- sound: end ---
requestAnimationFrame(frame);
