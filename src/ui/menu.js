// The small menu button beside the pause button (the first playable version): Pause (or Go on),
// How to play (the start screen's points; the clock stands still while they are read) and New
// match (after a question: this match is left). Plain DOM; it changes nothing in the world.

import { ask } from './ask.js';

/**
 * root: the HUD. tools: the row of buttons at the top right (the pause button's row).
 * paused() / setPaused(on): the player's pause. howTo(): show the points. newMatch(): leave this
 * match for a new one.
 */
export function createMenu(root, { tools, paused, setPaused, howTo, newMatch }) {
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
