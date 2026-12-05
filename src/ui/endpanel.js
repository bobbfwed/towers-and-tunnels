// The end of a match (milestone 5): when the rules say the match is over (world.over), a panel over
// the middle of the screen: "You won" or "You lost", how it ended (the keep destroyed or taken), how
// long it lasted, the workers lost on each side, and two buttons: "Look around" (the panel closes;
// the world keeps running, but no orders are taken: the rules refuse them after the end, and the
// order controls are dimmed) and "New match" (starts again with another seed). The camera stays
// usable behind it.
//
// The workers lost are counted here, after every tick, from the worker slots: a slot that held a
// live worker and is free (or holds a new one) lost that worker.

import { W_NONE, BEATEN_TAKEN } from '../sim/constants.js';
import { durationWords } from './aim.js';
import { esc } from './shelf.js';

/** The words of an ended match for player `player`: { title, how, won }. Pure. */
export function endWords(world, player) {
  const over = world.over;
  if (!over) return null;
  const won = over.winner === player;
  // How it ended: the loser's castle (ours if we lost, the other's if we won).
  const lost = world.castles.find((c) => (won ? c.owner !== player : c.owner === player) && c.beaten >= 0);
  const how = !lost ? 'every castle fell' : lost.beatenHow === BEATEN_TAKEN
    ? (won ? 'you took the enemy keep' : 'your keep was taken')
    : (won ? 'the enemy keep was destroyed' : 'your keep was destroyed');
  return { won, title: over.winner < 0 ? 'Nobody won' : won ? 'You won' : 'You lost', how, time: durationWords(over.tick) };
}

/**
 * root: the HUD. world, player. newMatch(): start again with another seed.
 */
export function createEndPanel(root, { world, player, newMatch, saveRecord = null }) {
  const el = document.createElement('div');
  el.className = 'panel end-panel';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'The match is over');
  root.appendChild(el);

  // Workers lost, by player.
  const lost = new Int32Array(8);
  let liveGen = new Int32Array(0), liveOwner = new Uint8Array(0), lastCount = 0;
  /** After every tick: count the workers that died. */
  function afterTick() {
    const ws = world.workers;
    if (liveGen.length < ws.capacity) {
      const g = new Int32Array(ws.capacity).fill(-1); g.set(liveGen); liveGen = g;
      const o = new Uint8Array(ws.capacity); o.set(liveOwner); liveOwner = o;
      for (let i = lastCount; i < ws.capacity; i++) liveGen[i] = -1;
    }
    const end = Math.max(ws.count, lastCount);
    for (let i = 0; i < end; i++) {
      const alive = ws.state[i] !== W_NONE;
      if (liveGen[i] >= 0 && (!alive || ws.gen[i] !== liveGen[i])) lost[liveOwner[i] & 7]++;
      if (alive) { liveGen[i] = ws.gen[i]; liveOwner[i] = ws.owner[i]; } else liveGen[i] = -1;
    }
    lastCount = ws.count;
  }

  let shown = false, closed = false;
  function render() {
    const w = endWords(world, player);
    const other = world.castles.find((c) => c.owner !== player);
    const them = other ? other.owner : 1 - player;
    el.classList.toggle('won', w.won);
    el.innerHTML = `
      <h2>${esc(w.title)}</h2>
      <p class="end-how">${esc(w.how[0].toUpperCase() + w.how.slice(1))}, after ${esc(w.time)}.</p>
      <div class="end-lost"><span>Workers lost</span><b class="mine">You: ${lost[player]}</b><b class="theirs">Enemy: ${lost[them]}</b></div>
      <div class="end-btns"><button type="button" class="end-look">Look around</button><button type="button" class="end-new main">New match</button></div>
      ${saveRecord ? '<button type="button" class="end-record" title="A file of the whole match: send it with a fault report">Save match record</button>' : ''}`;
    el.querySelector('.end-look').addEventListener('click', () => { close(); });
    if (saveRecord) el.querySelector('.end-record').addEventListener('click', (e) => { saveRecord(); e.currentTarget.blur(); });
    el.querySelector('.end-new').addEventListener('click', () => newMatch());
  }
  function close() { closed = true; el.hidden = true; }

  /** Once a frame: shows the panel the first time the match is over. */
  function update() {
    if (shown || world.over === null) return;
    shown = true;
    root.classList.add('match-over');
    render();
    if (!closed) el.hidden = false;
  }

  return {
    update, afterTick, close, element: el, lost,
    get open() { return !el.hidden; },
    get over() { return shown; },
    /** For the automated checks: press a button ('look' or 'new'). */
    press(which) { const b = el.querySelector(which === 'new' ? '.end-new' : which === 'record' ? '.end-record' : '.end-look'); if (b) b.click(); return !!b; },
  };
}
