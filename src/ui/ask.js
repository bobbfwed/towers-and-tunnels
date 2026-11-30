// A small question in the middle of the screen, in the panels' style: a title, a sentence and a
// few buttons (the editor's "all followers or only the selected", the shelf's "delete?").
// Returns a promise of the chosen button's value, or null for Cancel, Escape or a tap outside.
// Only one question at a time: a new one answers the old one with null.

let open = null;

/**
 * root: the HUD element. buttons: [{ label, note?, value, kind? ('main', 'danger') }]. A Cancel
 * button is added at the end.
 */
export function ask(root, { title, text = '', buttons }) {
  if (open) open(null);
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'ask-back';
    const box = document.createElement('div');
    box.className = 'panel ask';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.innerHTML = `<h2></h2>${text ? '<p></p>' : ''}<div class="ask-buttons"></div>`;
    box.querySelector('h2').textContent = title;
    if (text) box.querySelector('p').textContent = text;
    const row = box.querySelector('.ask-buttons');
    for (const b of [...buttons, { label: 'Cancel', value: null, kind: 'cancel' }]) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `ask-btn ${b.kind || ''}`;
      el.innerHTML = '<b></b>';
      el.querySelector('b').textContent = b.label;
      if (b.note) { const s = document.createElement('small'); s.textContent = b.note; el.appendChild(s); }
      el.addEventListener('click', () => done(b.value));
      row.appendChild(el);
    }
    back.appendChild(box);
    root.appendChild(back);
    const onKey = (e) => { if (e.code === 'Escape') { e.stopPropagation(); done(null); } };
    back.addEventListener('pointerdown', (e) => { if (e.target === back) done(null); });
    window.addEventListener('keydown', onKey, true);
    function done(v) {
      if (open !== done) return;
      open = null;
      window.removeEventListener('keydown', onKey, true);
      back.remove();
      resolve(v);
    }
    open = done;
    const first = row.querySelector('button');
    if (first) first.focus({ preventScroll: true });
  });
}

/** Is a question showing? */
export function asking() {
  return open !== null;
}
