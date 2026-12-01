// Small DOM labels pinned to a point of the world (the gate's "new workers: Woodcutter", the end
// of the path preview). DOM keeps the words sharp; to cost nothing while nothing moves, a label
// is moved only when the point's place on the screen changes by a whole pixel, and its text is
// written only when it changes.

/** Projects world point (x, y, z) with matrix m into out: CSS pixels x, y; false if behind the eye. */
export function projectPoint(m, x, y, z, w, h, out) {
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= 0.001) return false;
  out[0] = (cx / cw * 0.5 + 0.5) * w;
  out[1] = (0.5 - cy / cw * 0.5) * h;
  return true;
}

/** A label in `root` with class `cls`. Its content is set with html(); place() pins it. */
export function createWorldLabel(root, cls) {
  const el = document.createElement('div');
  el.className = `world-label ${cls}`;
  el.hidden = true;
  // The outer box sits on the point; the inner one is centred above it by CSS.
  const inner = document.createElement('div');
  inner.className = 'wl-in';
  el.appendChild(inner);
  root.appendChild(el);
  let shownHtml = null, px = NaN, py = NaN, visible = false;
  const P = new Float64Array(2);
  return {
    el,
    /** Sets the content (HTML); written only when it changes. */
    html(h) { if (h !== shownHtml) { shownHtml = h; inner.innerHTML = h; } },
    /** Shows or hides it. */
    show(on) { if (on !== visible) { visible = on; el.hidden = !on; } },
    get visible() { return visible; },
    /** Pins it at world point (x, y, z) for camera `cam` on a canvas cssW by cssH. */
    place(cam, x, y, z, cssW, cssH) {
      if (!visible) return;
      const on = projectPoint(cam.viewProj, x, y, z, cssW, cssH, P) && P[0] > -200 && P[0] < cssW + 200 && P[1] > -100 && P[1] < cssH + 100;
      const nx = on ? Math.round(P[0]) : -9999, ny = on ? Math.round(P[1]) : -9999;
      if (nx === px && ny === py) return;
      px = nx; py = ny;
      el.style.transform = `translate(${nx}px, ${ny}px)`;
    },
  };
}
