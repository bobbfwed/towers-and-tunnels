// The start screen and "How to play" (the first playable version): opening the page shows the
// world of a new match behind a small panel with the game's name, one line saying what it is,
// "Play" and "How to play". The match's clock stands still (the ticker is held) until "Play".
// "How to play" turns the same panel into ten short points of plain text. During a match the
// menu (menu.js) opens the same points; closing them goes back to the match.
//
// While the panel is up a see-through layer covers the whole screen, so a tap meant for a button
// never reaches the world behind it.

import { esc } from './shelf.js';

export const TAGLINE = 'Give your workers jobs. Break the red castle before it breaks yours.';

/** The ten points of "How to play", as [title, text]. Plain words; no secret numbers. */
export const HOW_TO = [
  ['Jobs', 'Your castle is blue, the enemy\'s is red, somewhere out along the roads. The roads fork and some end nowhere: explore to find the enemy. Your workers do nothing by themselves: each follows a job, a list of steps on a card on the shelf.'],
  ['Rounds', 'A worker walks out by the steps of its job, does the work, walks back the way it came, unloads at the door and starts again. A Move that meets a wall ends there, and the next step goes on.'],
  ['Shares', 'Each job has a share (minus and plus on its card). Workers are divided between jobs in proportion to their shares, and change job when they come home; guards and archers change too, without coming home first. While no job has a share they wait at the door.'],
  ['More workers', 'The keep sends out a worker for free: every 15 seconds while you have none, slower as your crowd grows. Food buys more besides; each costs a little more than the last. A castle has at most 100 workers.'],
  ['The editor', '"New scroll", or Edit on a card, opens the editor: Move and Dig in tiles, Collect, Build and more. Collect fills the load, and comes home at once when nothing is left within 6 tiles. The supplies near home are small; richer places lie further out. The dotted line on the map shows one round as it will go.'],
  ['Your workers', 'Tap a worker to select it, or draw a box. Halt stops it where it is; Go home ends the round now: the worker walks home, unloads and starts again. A "?" over a worker means it gave up its round; the line at the bottom says why, and the Log (menu, or L) lists what happened. Something odd? Menu, Save match record, and send the file. Sound and its volume are in the menu too.'],
  ['Underground', 'The Cutaway and X-ray buttons show the tunnels, ore and stone you have found. Miners dig with the Dig step.'],
  ['Guards', 'The red castle may attack. The Gate guard template makes a spear and guards near your door for a minute, then walks home and comes out again; it never chases beyond 6 tiles of its post. Guards and fighters also smash enemy siege weapons. Hand weapons are weak against the castle and useless against stone.'],
  ['Siege weapons', 'Assemble siege weapon builds a catapult where the worker stands; a crew fires it. Its aim changes only when a runner carries new orders to it: watch where the shots land, then correct the direction and strength.'],
  ['Winning', 'Break the enemy keep with siege weapons or by digging under it, or take it: fighters standing by it for 30 seconds with no defender there. Archers in a keep (the step Shoot from the keep) shoot at enemies near it, and while one is inside the keep cannot be taken; every direct siege hit on the keep fells one. If your own keep falls or is taken, the match is lost.'],
];

/**
 * root: the HUD. version: the version text. mapText: a few words about the map ("Map 4821").
 * onPlay(): "Play" pressed. onClose(): the points closed during a match (menu.js).
 */
export function createStartScreen(root, { version, mapText = '', onPlay, onClose = null }) {
  const back = document.createElement('div');
  back.className = 'start-back';
  back.hidden = true;
  const el = document.createElement('div');
  el.className = 'panel start';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Towers and Tunnels');
  back.appendChild(el);
  root.appendChild(back);

  // 'start' (the title page), 'howto' (the points, from the title page) or 'match' (the points,
  // from the menu during a match).
  let mode = 'start';
  function render() {
    if (mode === 'start') {
      el.classList.remove('howto');
      el.innerHTML = `
        <h1>Towers and Tunnels</h1>
        <p class="start-line">${esc(TAGLINE)}</p>
        <div class="start-btns">
          <button type="button" class="start-play main">Play</button>
          <button type="button" class="start-how">How to play</button>
        </div>
        <p class="start-foot"><span>${esc(version)}</span>${mapText ? `<span>${esc(mapText)}</span>` : ''}</p>`;
      el.querySelector('.start-play').addEventListener('click', play);
      el.querySelector('.start-how').addEventListener('click', () => { mode = 'howto'; render(); });
      el.querySelector('.start-play').focus({ preventScroll: true });
    } else {
      el.classList.add('howto');
      el.innerHTML = `
        <h2>How to play</h2>
        <ol class="how-list">${HOW_TO.map(([t, x]) => `<li><b>${esc(t)}.</b> ${esc(x)}</li>`).join('')}</ol>
        <div class="start-btns">
          <button type="button" class="start-back-btn main">${mode === 'match' ? 'Back to the match' : 'Back'}</button>
        </div>`;
      el.querySelector('.start-back-btn').addEventListener('click', () => {
        if (mode === 'match') close(); else { mode = 'start'; render(); }
      });
      el.querySelector('.how-list').scrollTop = 0;
      el.querySelector('.start-back-btn').focus({ preventScroll: true });
    }
  }

  function play() {
    back.hidden = true;
    root.classList.remove('starting');
    onPlay();
  }
  function close() {
    const was = !back.hidden;
    back.hidden = true;
    root.classList.remove('reading');
    if (was && onClose) onClose();
  }

  // Escape closes the points read during a match (and goes back from them to the title page).
  window.addEventListener('keydown', (e) => {
    if (back.hidden || e.code !== 'Escape') return;
    e.stopPropagation();
    if (mode === 'match') close();
    else if (mode === 'howto') { mode = 'start'; render(); }
  }, true);

  return {
    element: el,
    /** Shows the title page (the match has not begun). */
    showStart() { mode = 'start'; render(); back.hidden = false; root.classList.add('starting'); },
    /** Shows the points during a match; closing them calls onClose. */
    showHowTo() { mode = 'match'; render(); back.hidden = false; root.classList.add('reading'); },
    close,
    /** For the automated checks: press 'play', 'how' or 'back'. */
    press(which) {
      const b = el.querySelector(which === 'play' ? '.start-play' : which === 'how' ? '.start-how' : '.start-back-btn');
      if (b) b.click();
      return !!b;
    },
    get open() { return !back.hidden; },
    get mode() { return back.hidden ? 'closed' : mode; },
  };
}
