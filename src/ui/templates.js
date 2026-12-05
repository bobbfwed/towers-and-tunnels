// "New scroll" (jobs and rounds): a small menu over the shelf's "New scroll" card that offers to
// start from an empty list or from one of the templates (src/match.js, scrollTemplates: what
// used to be starter scrolls, adapted to rounds and worked out for the player's own castle). The
// choice opens the editor on a new scroll filled with it, for the player to change before saving;
// nothing is saved until then. Plain DOM; it never changes the world.

import { esc } from './shelf.js';

/**
 * root: the HUD element. templates(): the list to offer, [{ key, name, note, scroll }].
 * open({ steps, name, colour }): open the editor on a new scroll (steps null: an empty one).
 */
export function createTemplateChooser(root, { templates, open }) {
  const el = document.createElement('div');
  el.className = 'panel tpl-pop';
  el.hidden = true;
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', 'Start a new job from');
  root.appendChild(el);
  let list = [];

  function show(anchor) {
    list = templates();
    el.innerHTML = `<div class="menu-title">New job: start from</div>
      <button type="button" data-k="-1"><span class="sw2" style="--sc: rgba(255,255,255,0.3)"></span><b>Empty</b><small>Write the way out and the work yourself.</small></button>
      ${list.map((t, k) => `<button type="button" data-k="${k}"><span class="sw2" style="--sc: var(--scroll-${t.scroll.colour})"></span><b>${esc(t.name)}</b><small>${esc(t.note)}</small></button>`).join('')}`;
    el.hidden = false;
    const r = anchor.getBoundingClientRect(), mw = el.offsetWidth, mh = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw))}px`;
    el.style.top = `${Math.max(8, r.top - mh - 6)}px`;
    const first = el.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  }
  function close() { el.hidden = true; }

  /** Starts from choice k (-1: empty), as a tap on it does. */
  function choose(k) {
    close();
    const t = list[k];
    if (!t) return open({ steps: null, name: null, colour: null });
    return open({ steps: t.scroll.main.map((s) => s.slice()), name: t.name, colour: t.scroll.colour });
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (b) choose(Number(b.dataset.k));
  });
  window.addEventListener('pointerdown', (e) => {
    if (!el.hidden && !el.contains(e.target) && !e.target.closest('.card-new')) close();
  }, true);
  window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && !el.hidden) { e.stopPropagation(); close(); } }, true);

  return {
    show, close, choose, element: el,
    get isOpen() { return !el.hidden; },
    /** The names offered (for automated checks). */
    get names() { return templates().map((t) => t.name); },
  };
}
