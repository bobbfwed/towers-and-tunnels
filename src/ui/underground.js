// The "Underground" panel (PLAN 4.9): a three-way switch, Surface / Cutaway / X-ray (keys 1, 2,
// 3), and one slider under it whose meaning follows the mode:
//   - Cutaway: where the cut is. Left is the camera's side of the map, right the far side, so
//     the slider moves the cut away from or toward the camera whichever way it is turned. A
//     button puts the cut through the nearest digging worker of the player and keeps it there
//     as that worker moves (the camera goes along); moving the view by hand lets go.
//   - X-ray: how deep to look ("show down to level N"); its track is the depth key, the colours
//     of hollows from shallow to deep, with numbers under it.
// Switching the X-ray on eases the camera to straight overhead and holds it there; switching it
// off gives back the tilt it had.
//
// It keeps the view's state and hands it to the renderer (renderer.setView).

import { TILT_MIN, TILT_MAX, TILT_OVERHEAD } from '../render/camera.js';
import { VIEW_SURFACE, VIEW_CUT, VIEW_XRAY } from '../render/renderer.js';
import { sliderEnds, sliderToTile, tileToSlider } from '../render/cut.js';
import { W_NONE } from '../sim/constants.js';
import { LOOK } from '../render/palette.js';

const XRAY_DEEPEST = 30;            // the slider's deep end; there it shows every level
const XRAY_TICKS = [0, 8, 16, 24, 30];
const MODES = ['surface', 'cut', 'xray'];

/**
 * root: the HUD element to add the panel to. cam, renderer, world: the page's. findDigger(x, y):
 * the slot of the digging worker to follow nearest to (x, y), or -1. touch: a phone or tablet.
 */
export function createUndergroundControl(root, { cam, renderer, world, findDigger, player = 0 }) {
  const el = document.createElement('div');
  el.className = 'panel underground';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Underground');
  const rampCss = LOOK.xray.ramp.map((r) => `rgb(${r[1]}, ${r[2]}, ${r[3]}) ${(100 * Math.min(r[0], XRAY_DEEPEST) / XRAY_DEEPEST).toFixed(0)}%`).join(', ');
  el.innerHTML = `
    <div class="ug-head">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 7l8-4 8 4-8 4z" class="lid"/><path d="M2 7v6l8 4 8-4V7" class="box"/><path d="M10 11v6" class="box"/></svg>
      <span>Underground</span>
    </div>
    <div class="ug-switch" role="radiogroup" aria-label="View">
      <button type="button" role="radio" data-mode="0" title="Surface (1)">Surface</button>
      <button type="button" role="radio" data-mode="1" title="Cutaway (2)">Cutaway</button>
      <button type="button" role="radio" data-mode="2" title="X-ray from above (3)">X-ray</button>
    </div>
    <div class="ug-more" hidden>
      <div class="ug-slider">
        <span class="ug-end ug-lo"></span>
        <input type="range" min="0" max="10" step="1" value="0" aria-label="">
        <span class="ug-end ug-hi"></span>
      </div>
      <div class="ug-ticks" hidden>${XRAY_TICKS.map((t) => `<span style="left:${(100 * t / XRAY_DEEPEST).toFixed(1)}%">${t ? `−${t}` : '0'}</span>`).join('')}</div>
      <div class="ug-row">
        <span class="ug-caption"></span>
        <button type="button" class="ug-follow" aria-pressed="false" title="Put the cut through the nearest digging worker and follow it">Follow the diggers</button>
      </div>
    </div>`;
  root.appendChild(el);
  el.style.setProperty('--ramp', `linear-gradient(90deg, ${rampCss})`);

  const buttons = [...el.querySelectorAll('.ug-switch button')];
  const more = el.querySelector('.ug-more');
  const slider = el.querySelector('input');
  const lo = el.querySelector('.ug-lo'), hi = el.querySelector('.ug-hi');
  const ticks = el.querySelector('.ug-ticks');
  const caption = el.querySelector('.ug-caption');
  const follow = el.querySelector('.ug-follow');

  let mode = VIEW_SURFACE;
  let cutX = Math.floor(cam.x), cutY = Math.floor(cam.y), cutSet = false;
  let depth = XRAY_DEEPEST;
  let followSlot = -1, following = false;
  let savedTilt = cam.goal.tilt;
  let shownQuarter = -1;

  function setMode(m) {
    m = typeof m === 'string' ? MODES.indexOf(m) : m | 0;
    if (m < 0 || m > 2 || m === mode) return mode;
    const was = mode;
    mode = m;
    if (was === VIEW_XRAY) {
      cam.tiltMin = TILT_MIN; cam.tiltMax = TILT_MAX;
      cam.goal.tilt = savedTilt;
    }
    if (m === VIEW_XRAY) {
      savedTilt = cam.goal.tilt;
      cam.tiltMin = TILT_OVERHEAD; cam.tiltMax = TILT_OVERHEAD;
      cam.goal.tilt = TILT_OVERHEAD;
    }
    if (m === VIEW_CUT && !following) {
      // The cut starts through the point the camera looks at.
      cutX = Math.floor(cam.goal.x); cutY = Math.floor(cam.goal.y); cutSet = true;
    }
    if (m !== VIEW_CUT) setFollow(false);
    renderer.setView({ mode: m, cutX, cutY, depthLimit: depthLimit() });
    shownQuarter = -1;
    refresh();
    return mode;
  }

  function depthLimit() { return depth >= XRAY_DEEPEST ? 255 : depth; }

  function setFollow(on) {
    following = !!on;
    followSlot = -1;
    if (following) {
      followSlot = findDigger(cam.goal.x, cam.goal.y);
      if (followSlot < 0) following = false;
    }
    follow.setAttribute('aria-pressed', following ? 'true' : 'false');
    follow.classList.toggle('on', following);
    refreshCaption();
    return following;
  }

  /** The slider: moved by hand or by setSlider. */
  function onSlider(v) {
    if (mode === VIEW_CUT) {
      setFollow(false);
      const q = renderer.view.quarter < 0 ? 0 : renderer.view.quarter;
      const axis = q === 0 || q === 2 ? 1 : 0;
      const length = axis === 1 ? world.height : world.width;
      const t = sliderToTile(q, Math.max(0, Math.min(length - 1, v | 0)), length);
      if (axis === 1) cutY = t; else cutX = t;
      renderer.setView({ cutX, cutY });
    } else if (mode === VIEW_XRAY) {
      depth = Math.max(1, Math.min(XRAY_DEEPEST, v | 0));
      renderer.setView({ depthLimit: depthLimit() });
    }
    refreshCaption();
  }

  function refresh() {
    buttons.forEach((b, i) => {
      b.classList.toggle('on', i === mode);
      b.setAttribute('aria-checked', i === mode ? 'true' : 'false');
    });
    more.hidden = mode === VIEW_SURFACE;
    el.classList.toggle('xray', mode === VIEW_XRAY);
    el.classList.toggle('cut', mode === VIEW_CUT);
    ticks.hidden = mode !== VIEW_XRAY;
    follow.hidden = mode !== VIEW_CUT;
    if (mode === VIEW_XRAY) {
      slider.min = '1'; slider.max = String(XRAY_DEEPEST); slider.value = String(depth);
      slider.setAttribute('aria-label', 'Show down to level');
      lo.textContent = '0'; hi.textContent = `−${XRAY_DEEPEST}`;
    }
    refreshCut();
    refreshCaption();
  }

  /** In the cutaway, the slider follows the cut's direction, which follows the camera's turn. */
  function refreshCut() {
    if (mode !== VIEW_CUT) return;
    const q = renderer.view.quarter < 0 ? 0 : renderer.view.quarter;
    const axis = q === 0 || q === 2 ? 1 : 0;
    const length = axis === 1 ? world.height : world.width;
    if (q !== shownQuarter) {
      shownQuarter = q;
      const [near, far] = sliderEnds(q);
      lo.textContent = near; hi.textContent = far;
      slider.min = '0'; slider.max = String(length - 1);
      slider.setAttribute('aria-label', axis === 1 ? 'Row of the cut' : 'Column of the cut');
    }
    const v = String(tileToSlider(q, axis === 1 ? cutY : cutX, length));
    if (slider.value !== v) slider.value = v;
  }

  let lastCaption = '';
  function refreshCaption() {
    let text = '';
    if (mode === VIEW_CUT) {
      const q = renderer.view.quarter < 0 ? 0 : renderer.view.quarter;
      // (While following, the lit button says so.)
      text = q === 0 || q === 2 ? `Cut along row ${cutY}` : `Cut along column ${cutX}`;
    } else if (mode === VIEW_XRAY) {
      text = depth >= XRAY_DEEPEST ? 'Showing every level · deeper is darker' : `Down to level −${depth} · deeper is darker`;
    }
    if (text !== lastCaption) { caption.textContent = text; lastCaption = text; }
  }

  buttons.forEach((b) => b.addEventListener('click', () => setMode(Number(b.dataset.mode))));
  slider.addEventListener('input', () => onSlider(Number(slider.value)));
  // Let go of the slider's focus, so the arrow keys move the camera again.
  slider.addEventListener('change', () => slider.blur());
  follow.addEventListener('click', () => { setFollow(!following); follow.blur(); });
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target && e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    if (e.code === 'Digit1' || e.code === 'Numpad1') setMode(VIEW_SURFACE);
    else if (e.code === 'Digit2' || e.code === 'Numpad2') setMode(VIEW_CUT);
    else if (e.code === 'Digit3' || e.code === 'Numpad3') setMode(VIEW_XRAY);
  });

  refresh(); // show the starting state (Surface lit)

  /** Every frame: follow the digger, keep the slider in step with the cut. */
  function update() {
    if (mode !== VIEW_CUT) return;
    if (following) {
      const ws = world.workers;
      if (followSlot < 0 || followSlot >= ws.count || ws.state[followSlot] === W_NONE || ws.owner[followSlot] !== player) {
        followSlot = findDigger(cam.goal.x, cam.goal.y);
        if (followSlot < 0) setFollow(false);
      }
      if (followSlot >= 0) {
        const x = ws.x[followSlot], y = ws.y[followSlot];
        if (x !== cutX || y !== cutY) {
          cutX = x; cutY = y;
          renderer.setView({ cutX, cutY });
          refreshCaption();
        }
        // The camera goes along, easing as it does after any move.
        cam.goal.x = x + 0.5; cam.goal.y = y + 0.5;
      }
    }
    refreshCut();
    refreshCaption(); // cheap: it writes only when the text changes
  }

  return {
    update,
    setMode,
    setFollow,
    /** Sets the slider as if moved by hand (cutaway: 0 = the camera's edge; X-ray: levels). */
    setSlider(v) { slider.value = String(v); onSlider(Number(v)); return Number(slider.value); },
    /** Puts the cut through tile (x, y). */
    setCut(x, y) { setFollow(false); cutX = x | 0; cutY = y | 0; renderer.setView({ cutX, cutY }); refreshCut(); refreshCaption(); },
    /** The user moved the view by hand: stop following. */
    userMoved() { if (following) setFollow(false); },
    get mode() { return MODES[mode]; },
    get following() { return following; },
    get followSlot() { return followSlot; },
    get cut() { return { x: cutX, y: cutY, set: cutSet }; },
  };
}
