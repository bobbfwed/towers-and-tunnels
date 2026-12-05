// The player's castle on the page (milestone 4):
//   - the castle line at the top, beside the resource bar: the keep's health and the door's
//     health as small bars (a warning colour below half, "fallen" or "broken" once gone);
//   - a short message at the top when one of the player's pieces falls or breaks ("A stone wall
//     section has fallen"), which fades; a tap on it moves the camera there;
//   - labels over the player's ruins waiting to be rebuilt: what it was and what has been
//     delivered ("Wall section 12/30 stone"), shown when the camera is near.
//   - (milestone 5) while enemy fighters hold the player's keep, "Keep held: 22 s" in the warning
//     colour on the castle line, a message, and a red countdown ring round the keep in the 3D view;
//     the same in a friendly colour while the player's fighters hold an enemy keep;
//   - "Your door has fallen" when the door breaks.
//   - (milestone 6) the enemy keep's health on the castle line, only while the player watches one
//     of its tiles (the fog of war); otherwise "not in sight".
// Nothing here changes the world. Everything is written to the page only when it changed.

import { PIECES, RESOURCES, PIECE_DOOR, PIECE_KEEP, TICKS_PER_SECOND } from '../sim/constants.js';
import { FX_ARC } from '../render/effects.js';
import { castleInfo, createCastleInfo, listRuins } from '../sim/roster.js';
import { P_STANDING } from '../sim/piece-store.js';
import { pieceWords } from '../render/pieces.js';
import { createWorldLabel } from './labels.js';
import { esc } from './shelf.js';
import { visibleTo, SEE_INFO, SEE_PIECE } from '../render/fog.js';

const REFRESH_MS = 250;
const MESSAGE_MS = 5000;       // a message stays this long, then fades
const MESSAGES_MAX = 3;
const RUIN_FAR = 70;           // tiles from the eye beyond which a ruin's label is hidden
const RUIN_REFRESH_MS = 500;

/** A piece kind's name with a capital, short for labels: "Wall section", "Door". */
export function pieceName(kind) {
  const n = PIECES[kind] ? PIECES[kind].name.replace(/^stone /, '') : 'piece';
  return n[0].toUpperCase() + n.slice(1);
}

/** The message for a piece of the player that fell or broke: "A stone wall section has fallen". */
export function pieceMessage(ev) {
  return `${pieceWords(ev.kind)} has ${ev.what === 'fell' ? 'fallen' : 'been broken'}`;
}

/** Health as a share 0..1 and the words for a bar. */
export function healthShare(health, full) {
  return full > 0 ? Math.max(0, Math.min(2, health / full)) : 0;
}

/**
 * root: the HUD; bar: the resource bar's element (the castle line goes beside it). world, player,
 * pic(name, px). focus(x, y): move the camera there. cam: for the ruin labels.
 */
export function createCastlePanels(root, bar, { world, player, pic, focus, cam, renderer = null }) {
  // --- the castle line ---
  const row = document.createElement('div');
  row.className = 'top-row';
  bar.replaceWith(row);
  row.appendChild(bar);
  const line = document.createElement('div');
  line.className = 'panel castle-line';
  line.setAttribute('role', 'status');
  line.innerHTML = `
    <button type="button" class="cl-item" data-part="keep" title="The keep: tap to look at it">${pic('keep', 18)}<span class="cl-name">Keep</span><span class="cl-bar"><i></i></span><b class="cl-text"></b></button>
    <button type="button" class="cl-item" data-part="door" title="The door: tap to look at it">${pic('door', 18)}<span class="cl-name">Door</span><span class="cl-bar"><i></i></span><b class="cl-text"></b></button>
    <button type="button" class="cl-item cl-arch" data-part="archers" hidden title="Keep archers: they shoot enemies near the keep, and while one is inside the keep cannot be taken. Tap to look.">${pic('keep', 18)}<b class="cl-text"></b></button>
    <button type="button" class="cl-item cl-enemy" data-part="enemy" hidden title="The enemy keep">${pic('keep', 18)}<span class="cl-name">Enemy keep</span><span class="cl-bar"><i></i></span><b class="cl-text"></b></button>
    <button type="button" class="cl-item cl-hold" data-part="held" hidden title="Enemy fighters stand by your keep: drive them off before the time runs out. Tap to look.">${pic('blades', 18)}<b class="cl-text"></b></button>
    <button type="button" class="cl-item cl-hold friend" data-part="theirs" hidden title="Your fighters hold the enemy keep. Tap to look.">${pic('blades', 18)}<b class="cl-text"></b></button>`;
  row.appendChild(line);
  const parts = ['keep', 'door'].map((key) => {
    const el = line.querySelector(`[data-part="${key}"]`);
    return { key, el, fill: el.querySelector('.cl-bar i'), text: el.querySelector('.cl-text'), shown: '' };
  });
  const k = world.castles.findIndex((c) => c.owner === player);
  const info = createCastleInfo();
  line.hidden = k < 0;

  /** Where a part of the castle is, for the camera: its piece, else its ruin, else the castle. */
  function partAt(key) {
    const c = world.castles[k];
    if (!c) return null;
    castleInfo(world, k, info);
    const s = key === 'keep' ? info.keep : info.door;
    const pc = world.pieces;
    if (s >= 0) return { x: pc.x[s] + pc.sx[s] / 2, y: pc.y[s] + pc.sy[s] / 2 };
    const want = key === 'keep' ? 0 : 3;
    for (const r of listRuins(world, player, ruinList)) if (r.castle === k && r.kind === want) return { x: r.x + r.sx / 2, y: r.y + r.sy / 2 };
    return { x: c.x + 0.5, y: c.y + 0.5 };
  }
  line.addEventListener('click', (e) => {
    const b = e.target.closest('.cl-item');
    if (!b) return;
    if (b.dataset.part === 'enemy') {
      // Only once the player has seen it: the line must not show him the way.
      if (enemySeen) focus(enemyAt[0], enemyAt[1]);
      b.blur();
      return;
    }
    if (b.dataset.part === 'held' || b.dataset.part === 'theirs') {
      const c = world.castles[b.dataset.part === 'held' ? k : enemyHeld];
      if (c) focus(c.x + 0.5, c.y + 0.5);
      b.blur();
      return;
    }
    const at = partAt(b.dataset.part === 'archers' ? 'keep' : b.dataset.part);
    if (at) focus(at.x, at.y);
    b.blur();
  });

  function refreshLine() {
    if (k < 0) return;
    castleInfo(world, k, info);
    const pc = world.pieces;
    for (const p of parts) {
      const s = p.key === 'keep' ? info.keep : info.door;
      const alive = s >= 0 && pc.state[s] === P_STANDING;
      const share = alive ? healthShare(pc.health[s], pc.full[s]) : 0;
      const pct = Math.round(share * 100);
      const words = alive ? `${pct}%` : p.key === 'keep' ? 'fallen' : 'broken';
      const key = `${words}|${Math.min(100, pct)}`;
      if (key === p.shown) continue;
      p.shown = key;
      p.fill.style.width = `${Math.min(100, pct)}%`;
      p.text.textContent = words;
      p.el.classList.toggle('warn', !alive || share < 0.5);
      p.el.classList.toggle('gone', !alive);
      p.el.classList.toggle('strong', alive && share > 1);
      p.el.title = alive
        ? `The ${p.key}: ${pc.health[s]} of ${pc.full[s]} health${share > 1 ? ' (reinforced)' : ''}. Tap to look at it.`
        : `The ${p.key} is gone. Rebuild damage can raise it again. Tap to look.`;
    }
    // The archers in the keep (0.1.01): "archers 4/6", only while there are any.
    const at = info.archers > 0 ? `archers ${info.archers}/${info.archersMax}` : '';
    if (at !== archShown) {
      archShown = at;
      archEl.hidden = !at;
      archEl.querySelector('.cl-text').textContent = at;
    }
    refreshEnemy();
  }
  const archEl = line.querySelector('[data-part="archers"]');
  let archShown = '';

  // --- the enemy keep (milestone 6): its health only while the player watches one of its tiles ---
  const enemyEl = line.querySelector('[data-part="enemy"]');
  const enemyPart = { fill: enemyEl.querySelector('.cl-bar i'), text: enemyEl.querySelector('.cl-text'), shown: '' };
  const enemyInfo = createCastleInfo(), enemyAt = [0, 0];
  let enemySeen = false;
  function refreshEnemy() {
    const e = world.castles.findIndex((c) => c.owner !== player);
    if (enemyEl.hidden !== (e < 0)) enemyEl.hidden = e < 0;
    if (e < 0) return;
    castleInfo(world, e, enemyInfo);
    const pc = world.pieces, s = enemyInfo.keep;
    const alive = s >= 0 && pc.state[s] === P_STANDING;
    const fv = renderer ? renderer.fogView : null;
    let watched, seen;
    if (alive) {
      const x0 = pc.x[s], y0 = pc.y[s], x1 = x0 + pc.sx[s] - 1, y1 = y0 + pc.sy[s] - 1;
      watched = visibleTo(fv, SEE_INFO, pc.owner[s], x0, y0, x1, y1);
      seen = visibleTo(fv, SEE_PIECE, pc.owner[s], x0, y0, x1, y1);
      enemyAt[0] = x0 + pc.sx[s] / 2; enemyAt[1] = y0 + pc.sy[s] / 2;
    } else {
      const c = world.castles[e];
      watched = visibleTo(fv, SEE_INFO, c.owner, c.x, c.y);
      seen = visibleTo(fv, SEE_PIECE, c.owner, c.x, c.y);
      enemyAt[0] = c.x + 0.5; enemyAt[1] = c.y + 0.5;
    }
    enemySeen = seen;
    const share = alive && watched ? healthShare(pc.health[s], pc.full[s]) : 0;
    const pct = Math.round(share * 100);
    const words = !watched ? 'not in sight' : alive ? `${pct}%` : 'fallen';
    const key = `${words}|${Math.min(100, pct)}`;
    if (key === enemyPart.shown) return;
    enemyPart.shown = key;
    enemyPart.fill.style.width = watched ? `${Math.min(100, pct)}%` : '0%';
    enemyPart.text.textContent = words;
    enemyEl.classList.toggle('unseen', !watched);
    enemyEl.title = !watched
      ? (seen ? 'The enemy keep: not in sight now. Tap to look where it stands.' : 'The enemy keep: not found yet. Send workers to look for it.')
      : alive ? `The enemy keep: ${pc.health[s]} of ${pc.full[s]} health. Tap to look at it.` : 'The enemy keep has fallen.';
  }

  // --- keeps being held (milestone 5) ---
  const heldEl = line.querySelector('[data-part="held"]'), theirsEl = line.querySelector('[data-part="theirs"]');
  const holdInfo = createCastleInfo();
  let ringKey = '', enemyHeld = -1;
  const wasHeld = [];
  /** The hold counters of every castle: the line, the messages, the rings round the keeps. */
  function refreshHolds() {
    const rings = [];
    let key = '', mine = 0, theirs = 0;
    enemyHeld = -1;
    for (let c = 0; c < world.castles.length; c++) {
      castleInfo(world, c, holdInfo);
      const hold = holdInfo.beaten ? 0 : holdInfo.hold;
      const own = holdInfo.owner === player;
      if (hold > 0) {
        const left = Math.max(0, Math.ceil((holdInfo.holdTicks - hold) / TICKS_PER_SECOND));
        if (own) mine = left; else { theirs = left; enemyHeld = c; }
        const start = world.tick - hold;
        key += `${c}:${start};`;
        const pc = world.pieces, kp = holdInfo.keep;
        if (kp >= 0) {
          const x = pc.x[kp] + pc.sx[kp] / 2, y = pc.y[kp] + pc.sy[kp] / 2;
          const r = Math.max(pc.sx[kp], pc.sy[kp]) / 2 + 2.6;
          rings.push({ x, y, z: pc.z[kp] + 0.12, size: r / 0.86, rgb: own ? [255, 70, 48] : [120, 226, 130], alpha: 0.95, t0: start, life: holdInfo.holdTicks, shape: FX_ARC });
        }
        if (!wasHeld[c]) {
          const cc = world.castles[c];
          if (own) say('Your keep is being held', cc.x + 0.5, cc.y + 0.5);
          else say('Your fighters hold the enemy keep', cc.x + 0.5, cc.y + 0.5, true);
        }
      }
      wasHeld[c] = hold > 0;
    }
    const show = (el, secs, words) => {
      const on = secs > 0;
      if (el.hidden === on) el.hidden = !on;
      if (on) { const t = `${words}: ${secs} s`; const b = el.querySelector('.cl-text'); if (b.textContent !== t) b.textContent = t; }
    };
    show(heldEl, mine, 'Keep held');
    show(theirsEl, theirs, 'Enemy keep held');
    if (key !== ringKey && renderer) { ringKey = key; renderer.effects.setMarks('keep', rings); }
  }

  // --- messages ---
  const box = document.createElement('div');
  box.className = 'messages';
  box.setAttribute('aria-live', 'polite');
  root.appendChild(box);
  const shownMsgs = [];   // { el, until, x, y }
  /** Shows a message; a tap on it calls focus(x, y). good: good news (a friendly colour). */
  function say(text, x, y, good = false) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `panel message${good ? ' good' : ''}`;
    el.innerHTML = `<span>${esc(text)}</span><small>tap to look</small>`;
    el.addEventListener('click', () => { focus(x, y); el.blur(); });
    box.prepend(el);
    shownMsgs.unshift({ el, until: performance.now() + MESSAGE_MS });
    while (shownMsgs.length > MESSAGES_MAX) shownMsgs.pop().el.remove();
  }
  function ageMessages(now) {
    for (let i = shownMsgs.length - 1; i >= 0; i--) {
      const m = shownMsgs[i];
      if (now > m.until + 700) { m.el.remove(); shownMsgs.splice(i, 1); }
      else if (now > m.until && !m.el.classList.contains('fade')) m.el.classList.add('fade');
    }
  }
  /** Events from the piece layer (renderer.pieces.takeEvents()): the player's own pieces only. */
  function onEvents(events) {
    let mine = 0, first = null;
    for (const ev of events) {
      if (ev.owner !== player) continue;
      mine++;
      if (!first) first = ev;
    }
    if (!mine) return;
    const at = (ev) => [ev.x + ev.sx / 2, ev.y + ev.sy / 2];
    if (mine === 1) { const [x, y] = at(first); say(first.kind === PIECE_DOOR ? 'Your door has fallen' : first.kind === PIECE_KEEP ? 'Your keep has fallen' : pieceMessage(first), x, y); return; }
    const [x, y] = at(first);
    say(`${mine} pieces of your castle have fallen`, x, y);
  }

  // --- ruin labels ---
  const ruinList = [], labels = [], anchors = [];
  let ruinCount = 0, lastRuins = -1;
  function refreshRuins() {
    listRuins(world, player, ruinList);
    ruinCount = 0;
    for (const r of ruinList) {
      if (!labels[ruinCount]) { labels.push(createWorldLabel(root, 'site-label ruin-label')); anchors.push([0, 0, 0]); }
      const row = PIECES[r.kind];
      labels[ruinCount].html(`<b>${esc(pieceName(r.kind))}</b> ${r.got}/${r.cost} ${esc(RESOURCES[row.material].name)}`);
      const a = anchors[ruinCount];
      a[0] = r.x + r.sx / 2; a[1] = r.y + r.sy / 2; a[2] = r.z + r.sz + 0.6;
      ruinCount++;
    }
    for (let i = ruinCount; i < labels.length; i++) labels[i].show(false);
  }
  function placeRuins(cssW, cssH) {
    const e = cam.eye;
    for (let i = 0; i < ruinCount; i++) {
      const a = anchors[i], lab = labels[i];
      const near = Math.hypot(a[0] - e[0], a[1] - e[1], a[2] - e[2]) < RUIN_FAR;
      lab.show(near);
      if (near) lab.place(cam, a[0], a[1], a[2], cssW, cssH);
    }
  }

  let last = -1;
  /** Once a frame. events: what the piece layer noticed since the last frame. */
  function update(now, cssW, cssH, events) {
    if (events && events.length) onEvents(events);
    if (shownMsgs.length) ageMessages(now);
    if (last < 0 || now - last >= REFRESH_MS) { last = now; refreshLine(); refreshHolds(); }
    if (lastRuins < 0 || now - lastRuins >= RUIN_REFRESH_MS) { lastRuins = now; refreshRuins(); }
    placeRuins(cssW, cssH);
  }

  return {
    update, say, element: line,
    get messages() { return shownMsgs.map((m) => m.el.querySelector('span').textContent); },
    get ruinLabels() { return ruinCount; },
    /** Presses the keep's or the door's part of the line (for the automated checks). */
    press(key) { if (key === 'enemy') { enemyEl.click(); return true; } const p = parts.find((q) => q.key === key); if (p) p.el.click(); return !!p; },
    /** The words shown for the enemy keep ("85%", "not in sight"). */
    get enemyKeep() { return enemyPart.shown.split('|')[0]; },
    /** Taps the newest message (for the automated checks). */
    tapMessage() { if (!shownMsgs.length) return false; shownMsgs[0].el.click(); return true; },
  };
}
