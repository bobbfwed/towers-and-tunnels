// The small menu button beside the pause button (the first playable version): Pause (or Go on),
// How to play (the start screen's points; the clock stands still while they are read), the Log
// panel and Save match record (0.1.01), and New match (after a question: this match is left). Plain DOM; it changes nothing in the world.

import { ask } from './ask.js';
import { soundPrefs } from '../audio/sound.js'; // sound

/**
 * root: the HUD. tools: the row of buttons at the top right (the pause button's row).
 * paused() / setPaused(on): the player's pause. howTo(): show the points. newMatch(): leave this
 * match for a new one.
 */
export function createMenu(root, { tools, paused, setPaused, howTo, newMatch, openLog = null, saveRecord = null }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'panel menu-btn';
  btn.title = 'Menu: pause, how to play, new match';
  btn.setAttribute('aria-label', 'Menu');
  btn.setAttribute('aria-haspopup', 'menu');
  btn.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14v2H3zM3 9h14v2H3zM3 13h14v2H3z"/></svg>';
  tools.prepend(btn);

  const pop = document.createElement('div');
  pop.className = 'panel menu-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'menu');
  root.appendChild(pop);

  function render() {
    pop.innerHTML = `
      <button type="button" data-do="pause">${paused() ? 'Go on' : 'Pause'}</button>
      <button type="button" data-do="howto">How to play</button>
      ${openLog ? '<button type="button" data-do="log">Log <kbd>L</kbd></button>' : ''}
      ${saveRecord ? '<button type="button" data-do="record" title="A file of the whole match so far: send it with a fault report">Save match record</button>' : ''}
      <button type="button" data-do="new">New match</button>`;
  }
  function open() {
    render();
    pop.hidden = false;
    btn.classList.add('on');
    const r = btn.getBoundingClientRect();
    pop.style.top = `${Math.round(r.bottom + 6)}px`;
    pop.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
  }
  function close() { pop.hidden = true; btn.classList.remove('on'); }

  // --- sound: start ---
  // The sound switch and volume (src/audio/sound.js), kept in localStorage. They are added under
  // the menu's buttons each time it is drawn; changing them leaves the menu open.
  const soundBox = document.createElement('div');
  soundBox.className = 'menu-sound';
  soundBox.innerHTML = `
    <label class="menu-sound-on"><input type="checkbox" class="sound-on"> Sound</label>
    <label class="menu-sound-vol"><span>Volume</span><input type="range" class="sound-vol" min="0" max="100" step="5" aria-label="Volume"></label>`;
  const soundOn = soundBox.querySelector('.sound-on'), soundVol = soundBox.querySelector('.sound-vol');
  soundOn.addEventListener('change', () => { soundPrefs.setOn(soundOn.checked); soundVol.disabled = !soundOn.checked; });
  soundVol.addEventListener('input', () => soundPrefs.setVolume(soundVol.value / 100, false));
  soundVol.addEventListener('change', () => soundPrefs.setVolume(soundVol.value / 100));
  const renderButtons = render;
  render = () => {
    renderButtons();
    if (!soundPrefs.enabled) return;
    soundOn.checked = soundPrefs.on;
    soundVol.value = String(Math.round(soundPrefs.volume * 100));
    soundVol.disabled = !soundPrefs.on;
    pop.appendChild(soundBox);
  };
  // --- sound: end ---

  btn.addEventListener('click', () => { if (pop.hidden) open(); else close(); btn.blur(); });
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-do]');
    if (b) run(b.dataset.do);
  });
  window.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) close();
  }, true);
  window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && !pop.hidden) { e.stopPropagation(); close(); } }, true);

  async function run(what) {
    close();
    if (what === 'pause') { setPaused(!paused()); return true; }
    if (what === 'howto') { howTo(); return true; }
    if (what === 'log' && openLog) { openLog(); return true; }
    if (what === 'record' && saveRecord) { saveRecord(); return true; }
    if (what === 'new') {
      const v = await ask(root, { title: 'Start a new match?', text: 'This match ends here.', buttons: [{ label: 'New match', value: 'yes', kind: 'main' }] });
      if (v === 'yes') newMatch();
      return v === 'yes';
    }
    return false;
  }

  return {
    button: btn, element: pop, open, close,
    /** For the automated checks: run an entry ('pause', 'howto', 'new'). */
    run,
    get isOpen() { return !pop.hidden; },
  };
}
