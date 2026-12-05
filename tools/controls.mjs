// The check of every control on the running page, with real input: drives headless Edge over its
// debugging port and sends mouse, wheel, key and touch events through the browser (so the page's
// own hit testing, focus and handlers run as for a player), then reads the result from
// window.__tt. Prints one line per control, PASS or FAIL, and the page's errors.
// Usage: node tools/controls.mjs [url] [--touch]     (the page must be served: tools/serve.mjs)
//   default url: http://127.0.0.1:5174/?dev=1&seed=1 (the start screen shows first: its buttons
//   are checked, then "Play"); --touch: a phone held sideways (844 by 390), touch gestures instead
//   of the mouse.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const touch = args.includes('--touch');
const url = args.find((a) => !a.startsWith('--')) || 'http://127.0.0.1:5174/?dev=1&seed=1';
const W = touch ? 844 : 1600, H = touch ? 390 : 900;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const port = 9800 + Math.floor(Math.random() * 150);
const profile = mkdtempSync(join(tmpdir(), 'edge-controls-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--mute-audio', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });

let ws, nextId = 1;
const waiting = new Map(), errors = [];
function send(method, params = {}) {
  return new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
}
async function js(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(`page: ${r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text}`);
  return r.result?.result?.value;
}
const frames = (n = 3) => js(`__tt.frames(${n})`);
const results = [];
async function check(name, fn) {
  try {
    const r = await fn();
    const ok = r === true || (r && r.ok);
    results.push({ name, ok, note: r && r.note ? r.note : '' });
  } catch (err) { results.push({ name, ok: false, note: err.message }); }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1, y: 1, button: 'left' }).catch(() => {});
}

// --- input ---
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
async function click(x, y, { button = 'left', modifiers = 0, count = 1 } = {}) {
  if (touch) return tap(x, y);
  await mouse('mouseMoved', x, y, { modifiers });
  await mouse('mousePressed', x, y, { button, buttons: button === 'left' ? 1 : 2, clickCount: count, modifiers });
  await mouse('mouseReleased', x, y, { button, clickCount: count, modifiers });
  await frames(2);
}
async function drag(x0, y0, x1, y1, { button = 'left', modifiers = 0, steps = 10 } = {}) {
  const buttons = button === 'left' ? 1 : 2;
  await mouse('mouseMoved', x0, y0, { modifiers });
  await mouse('mousePressed', x0, y0, { button, buttons, clickCount: 1, modifiers });
  for (let k = 1; k <= steps; k++) { await mouse('mouseMoved', x0 + (x1 - x0) * k / steps, y0 + (y1 - y0) * k / steps, { button, buttons, modifiers }); await frames(1); }
  await mouse('mouseReleased', x1, y1, { button, clickCount: 1, modifiers });
  await frames(2);
}
async function key(code, keyName = code, { hold = 0, modifiers = 0 } = {}) {
  const text = keyName.length === 1 ? keyName : undefined;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: keyName, text, modifiers, windowsVirtualKeyCode: vk(code) });
  if (hold) await sleep(hold);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: keyName, modifiers, windowsVirtualKeyCode: vk(code) });
  await frames(2);
}
function vk(code) {
  if (code.startsWith('Key')) return code.charCodeAt(3);
  if (code.startsWith('Digit')) return code.charCodeAt(5);
  return { Space: 32, Escape: 27, Equal: 187, Minus: 189, F3: 114, ArrowUp: 38 }[code] || 0;
}
const touchPoint = (x, y, id = 0) => ({ x, y, id, radiusX: 4, radiusY: 4, force: 1 });
async function tap(x, y) {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPoint(x, y)] });
  await sleep(40);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await frames(2);
}
async function swipe(pts0, pts1, { steps = 10, holdMs = 0 } = {}) {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts0.map(([x, y], i) => touchPoint(x, y, i)) });
  if (holdMs) { await sleep(holdMs); await frames(2); }
  for (let k = 1; k <= steps; k++) {
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts0.map(([x, y], i) => touchPoint(x + (pts1[i][0] - x) * k / steps, y + (pts1[i][1] - y) * k / steps, i)) });
    await frames(1);
  }
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await frames(2);
}
/** The middle of the first element matching a selector, or null. */
const centre = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); if (!e || e.offsetParent === null && getComputedStyle(e).position !== 'fixed') return null; const r = e.getBoundingClientRect(); return r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
async function press(sel) {
  const c = await centre(sel);
  if (!c) throw new Error(`no ${sel} on screen`);
  await click(c[0], c[1]);
  return c;
}
const camera = () => js('({ x: __tt.camera.goal.x, y: __tt.camera.goal.y, d: __tt.camera.goal.distance, turn: __tt.camera.goal.turn, tilt: __tt.camera.goal.tilt })');
const moved = (a, b, f = ['x', 'y', 'd', 'turn', 'tilt']) => f.some((k) => Math.abs(a[k] - b[k]) > 1e-3);

/** A player-0 worker on the surface and on screen, after placing the camera over the gate: [slot, x, y]. */
async function workerOnScreen() {
  return js(`(async () => {
    const c = __tt.world.castles[0];
    // Look round the gate until a worker stands apart from the others on screen (several on one
    // tile would make which one a tap takes a guess).
    for (const [dx, dy] of [[4, 3], [6, -6], [8, 8], [0, 12], [12, 0], [-2, -12]]) {
      __tt.setCamera({ x: c.gateX + dx, y: c.gateY + dy, distance: ${touch ? 30 : 40}, turn: 0, tilt: 55 });
      await __tt.frames(6);
      const all = __tt.list().filter((w) => !w.under).map((w) => ({ w, s: __tt.screenOf(w.slot) })).filter((o) => o.s);
      for (const { w, s } of all) {
        if (all.some((o) => o.w !== w && Math.hypot(o.s.fx - s.fx, o.s.fy - s.fy) < ${touch ? 36 : 50})) continue;
        if (s.fx > 150 && s.fx < ${W - 300} && s.hy > 90 && s.fy < ${H - (touch ? 90 : 160)}) return [w.slot, (s.fx + s.hx) / 2, (s.fy + s.hy) / 2];
      }
    }
    return null;
  })()`);
}

async function main() {
  const pages = async () => { for (let i = 0; i < 60; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) return p.webSocketDebuggerUrl; } catch { /* starting */ } await sleep(250); } throw new Error('Edge did not start'); };
  ws = new WebSocket(await pages());
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: touch, ...(touch ? { screenOrientation: { type: 'landscapePrimary', angle: 90 } } : {}) });
  if (touch) { await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' }); }
  await send('Page.navigate', { url });
  for (let i = 0; i < 120; i++) { await sleep(250); try { if (await js('!!(window.__tt && __tt.ready)')) break; } catch { /* loading */ } }
  await check('page ready', () => js('__tt.ready'));
  // --- the start screen (the first playable version) ---
  await check('the start screen shows over the world and holds the clock', async () => {
    await sleep(600); await frames(10);
    const st = await js('({ open: __tt.start.open, mode: __tt.start.mode, held: __tt.held, tick: __tt.world.tick, title: document.querySelector(".start h1")?.textContent })');
    return { ok: st.open && st.mode === 'start' && st.held && st.tick === 0 && st.title === 'Towers and Tunnels', note: JSON.stringify(st) };
  });
  await check('"How to play" shows the ten points; "Back" goes back', async () => {
    await press('.start-how');
    const n = await js('document.querySelectorAll(".how-list li").length');
    await press('.start-back-btn');
    const mode = await js('__tt.start.mode');
    return { ok: n === 10 && mode === 'start', note: `${n} points, then ${mode}` };
  });
  if (!touch) await check('Space on the start screen (no button focused) neither pauses nor starts the clock', async () => { await js('document.activeElement && document.activeElement.blur()'); await key('Space', ' '); await frames(6); return { ok: (await js('__tt.world.tick')) === 0 && !(await js('__tt.ticker.paused')) && (await js('__tt.start.open')) }; });
  await check('"Play" closes the start screen and starts the clock', async () => {
    await press('.start-play');
    await sleep(400); await frames(6);
    const st = await js('({ open: __tt.start.open, held: __tt.held, tick: __tt.world.tick })');
    return { ok: !st.open && !st.held && st.tick > 0, note: JSON.stringify(st) };
  });
  // Jobs and rounds: four wait at the door and one farmer walks out; the door's label says so.
  await check('the start: four waiting at the castle, the door label says so', async () => {
    await frames(8);
    const label = await js('__tt.doorLabel'), waiting = await js('document.querySelector(".shelf-waiting b").textContent');
    return { ok: label === '4 waiting' && waiting === '4', note: `${label} / ${waiting}` };
  });
  await check('the waiting line selects the workers waiting at the castle', async () => {
    await js('__tt.select([])'); await frames(3);
    await press('.shelf-waiting');
    const n = await js('__tt.selected.length'), idle = await js('__tt.list().filter((w) => w.idle).length');
    return { ok: n === 4 && idle === 4, note: `${n} selected, ${idle} waiting` };
  });
  await check('a card\'s plus and minus set the wanted number (want command), with the help line', async () => {
    await js('__tt.select([])'); await frames(3);
    const id = await js('__tt.scrollId("Woodcutter")');
    await press(`.card[data-id="${id}"] .want-plus`);
    const a = await js('__tt.scrolls.find((s) => s.name === "Woodcutter").want');
    // (The four waiting go to the job at once and the "waiting" button leaves the shelf, so the
    // cards move left: wait for that, as a person's eye does, before the next press.)
    await sleep(500); await frames(4);
    await press(`.card[data-id="${id}"] .want-plus`);
    await press(`.card[data-id="${id}"] .want-plus`);
    const b = await js('__tt.scrolls.find((s) => s.name === "Woodcutter").want');
    await press(`.card[data-id="${id}"] .want-minus`);
    const c = await js('__tt.scrolls.find((s) => s.name === "Woodcutter").want');
    const help = await js('__tt.shelf.helpShown');
    const text = await js(`document.querySelector('.card[data-id="${id}"] .count').textContent.trim()`);
    return { ok: a === 1 && b === 3 && c === 2 && help, note: `${a}, ${b}, ${c}; help ${help}; card "${text}"` };
  });
  await check('the help line closes with its ×', async () => { await press('.want-help-x'); return !(await js('__tt.shelf.helpShown')); });
  await check('minus below 0 is "not managed"', async () => {
    const id = await js('__tt.scrollId("Iron miner")');
    await press(`.card[data-id="${id}"] .want-plus`);
    const a = await js('__tt.scrolls.find((s) => s.name === "Iron miner").want');
    await press(`.card[data-id="${id}"] .want-minus`); await press(`.card[data-id="${id}"] .want-minus`);
    const b = await js('__tt.scrolls.find((s) => s.name === "Iron miner").want');
    const words = await js(`document.querySelector('.card[data-id="${id}"] .want').textContent.trim()`);
    return { ok: a === 1 && b === -1 && words.includes('none') && words.includes('share'), note: `${a} then ${b}: "${words}"` };
  });
  await js('__tt.setWant("Farmer", 2); __tt.setWant("Woodcutter", 2); __tt.setWant("Stone miner", 1)');
  await js('__tt.runTicks(1200)'); // the workers spread out over their jobs
  await js('__tt.pause(true)'); // a still world: workers stay where they were found
  const mx = W * 0.45, my = H * 0.45;

  // --- camera ---
  if (!touch) {
    await check('left-drag moves the view', async () => { const a = await camera(); await drag(mx, my, mx + 120, my + 60); return moved(a, await camera(), ['x', 'y']); });
    await check('wheel zooms', async () => { const a = await camera(); await mouse('mouseWheel', mx, my, { deltaX: 0, deltaY: 300 }); await frames(2); return (await camera()).d > a.d; });
    await check('right-drag turns and tilts', async () => { const a = await camera(); await drag(mx, my, mx + 90, my + 40, { button: 'right' }); const b = await camera(); return moved(a, b, ['turn']) && moved(a, b, ['tilt']); });
    for (const [code, k, field] of [['KeyW', 'w', 'y'], ['KeyA', 'a', 'x'], ['KeyS', 's', 'y'], ['KeyD', 'd', 'x'], ['ArrowUp', 'ArrowUp', 'y'], ['KeyQ', 'q', 'turn'], ['KeyE', 'e', 'turn'], ['KeyR', 'r', 'tilt'], ['KeyF', 'f', 'tilt'], ['Equal', '=', 'd'], ['Minus', '-', 'd']]) {
      await check(`key ${k} moves the view (${field})`, async () => { await js('__tt.setCamera({ turn: 0, tilt: 50, distance: 70 })'); const a = await camera(); await key(code, k, { hold: 150 }); return moved(a, await camera(), [field]); });
    }
  } else {
    await check('one finger moves the view', async () => { const a = await camera(); await swipe([[mx, my]], [[mx + 120, my + 40]]); return moved(a, await camera(), ['x', 'y']); });
    await check('pinch zooms and twists', async () => { const a = await camera(); await swipe([[mx - 60, my], [mx + 60, my]], [[mx - 140, my - 30], [mx + 140, my + 30]]); const b = await camera(); return b.d < a.d && moved(a, b, ['turn']); });
    await check('two fingers up or down tilt', async () => { const a = await camera(); await swipe([[mx - 60, my], [mx + 60, my]], [[mx - 60, my + 70], [mx + 60, my + 70]]); return moved(a, await camera(), ['tilt']); });
  }
  await check('compass turns north-up', async () => { await js('__tt.setCamera({ turn: 70 })'); await press('.compass'); await sleep(600); return Math.abs((await camera()).turn) < 0.05; });

  // --- milestone 6: the minimap and the fog ---
  const mmPoint = (x, y) => js(`__tt.minimap.clientPoint(${x}, ${y})`);
  await check('a tap on the minimap moves the view there', async () => {
    await js('__tt.setCamera({ x: 80, y: 80 })');
    const p = await mmPoint(30, 120);
    const under = await js(`document.elementFromPoint(${p[0]}, ${p[1]}).className`);
    await click(p[0], p[1]);
    const c = await camera();
    return { ok: Math.hypot(c.x - 30, c.y - 120) < 3, note: `goal ${c.x.toFixed(1)}, ${c.y.toFixed(1)}; under the point: ${under}` };
  });
  await check('a drag on the minimap moves the view along', async () => {
    const a = await mmPoint(40, 40), b = await mmPoint(120, 60);
    if (touch) await swipe([a], [b], { steps: 8 }); else await drag(a[0], a[1], b[0], b[1], { steps: 8 });
    const c = await camera();
    return { ok: Math.hypot(c.x - 120, c.y - 60) < 3, note: `goal ${c.x.toFixed(1)}, ${c.y.toFixed(1)}` };
  });
  await check('the minimap\'s button folds it away and back', async () => {
    await press('.mm-fold');
    const a = await js('__tt.minimap.folded && getComputedStyle(document.querySelector(".mm-map")).display === "none"');
    await press('.mm-fold');
    const b = await js('!__tt.minimap.folded && getComputedStyle(document.querySelector(".mm-map")).display !== "none"');
    return { ok: a && b, note: `folded ${a}, back ${b}` };
  });
  await check('the castle line: the enemy keep is "not in sight", and a tap does not show the way', async () => {
    await js('__tt.setCamera({ x: 40, y: 40 })');
    const words = await js('__tt.castlePanels.enemyKeep');
    const a = await camera();
    await press('.cl-item[data-part="enemy"]');
    const c = await camera();
    return { ok: words === 'not in sight' && !moved(a, c, ['x', 'y']), note: `"${words}"` };
  });

  // --- selecting ---
  const w = await workerOnScreen();
  await check('a tap on a worker selects it', async () => { if (!w) throw new Error('no worker on screen'); await js('__tt.select([])'); const under = await js(`(() => { const e = document.elementFromPoint(${w[1]}, ${w[2]}); return e ? e.tagName + '.' + e.className : ''; })()`); await click(w[1], w[2]); return { ok: await js(`__tt.selected.includes(${w[0]})`), note: `at ${w.map(Math.round)}, under the point: ${under}` }; });
  if (!touch) {
    await check('Shift-click adds and takes out', async () => { await js('__tt.select([])'); await sleep(450); /* (out of the double-click time of the tap before) */ await click(w[1], w[2], { modifiers: 8 }); const a = await js('__tt.selected.length'); await sleep(450); await click(w[1], w[2], { modifiers: 8 }); const b = await js('__tt.selected.length'); return { ok: a === 1 && b === 0, note: `after the first ${a}, after the second ${b}; worker ${w[0]} at ${w.slice(1).map(Math.round)}` }; });
    await check('Shift-drag draws a selection box', async () => { await js('__tt.select([])'); await drag(w[1] - 60, w[2] - 60, w[1] + 60, w[2] + 60, { modifiers: 8 }); return js(`__tt.selected.includes(${w[0]})`); });
    await check('double-click selects the same scroll', async () => {
      await js('__tt.select([])');
      await mouse('mouseMoved', w[1], w[2]);
      await mouse('mousePressed', w[1], w[2], { button: 'left', buttons: 1, clickCount: 1 }); await mouse('mouseReleased', w[1], w[2], { button: 'left', clickCount: 1 });
      await mouse('mousePressed', w[1], w[2], { button: 'left', buttons: 1, clickCount: 2 }); await mouse('mouseReleased', w[1], w[2], { button: 'left', clickCount: 2 });
      await frames(2);
      return js(`(() => { const s = __tt.world.workers.scroll[${w[0]}]; let n = 0; for (const x of __tt.list()) if (__tt.world.workers.scroll[x.slot] === s) n++; return __tt.selected.length === n && n > 0; })()`);
    });
  } else {
    await check('hold, then drag draws a selection box', async () => {
      await js('__tt.select([])');
      const under = await js(`(() => { const e = document.elementFromPoint(${w[1] - 50}, ${w[2] - 50}); return e ? e.tagName + '.' + e.className : ''; })()`);
      await swipe([[w[1] - 50, w[2] - 50]], [[w[1] + 50, w[2] + 50]], { holdMs: 450 });
      return { ok: await js(`__tt.selected.includes(${w[0]})`), note: `worker ${w[0]} at ${w.slice(1).map(Math.round)}; ${await js('__tt.selected.length')} selected; under the start: ${under}; now at ${JSON.stringify(await js(`__tt.screenOf(${w[0]})`))}` };
    });
    await check('double tap selects the same scroll', async () => { await js('__tt.select([])'); await tap(w[1], w[2]); await tap(w[1], w[2]); return js('__tt.selected.length >= 1'); });
  }
  await check('a tap on a castle wall does not select a worker behind it', async () => js(`(async () => {
    const T = __tt, W = T.world, c = W.castles[0], wk = await import('/src/sim/workers.js');
    // A worker of ours just inside a wall away from the gate, the camera outside looking at the
    // wall's face. (Castles are no longer mirror images, so the wall is found, not assumed.)
    const pc = W.pieces; let s = -1;
    for (let k = 0; k < pc.count; k++) {
      if (pc.castle[k] !== 0 || pc.kind[k] !== 2 || pc.state[k] !== 1) continue;
      const mx = pc.x[k] + pc.sx[k] / 2, my = pc.y[k] + pc.sy[k] / 2;
      if (Math.hypot(mx - c.gateX, my - c.gateY) < 7) continue;
      s = k; break;
    }
    const mx = pc.x[s] + pc.sx[s] / 2, my = pc.y[s] + pc.sy[s] / 2;
    const along = pc.sx[s] >= pc.sy[s];          // the wall runs east-west
    const ox = along ? 0 : Math.sign(mx - c.x), oy = along ? Math.sign(my - c.y) : 0; // outward
    const x = Math.floor(mx - ox * 1.5), y = Math.floor(my - oy * 1.5);
    const i = wk.spawnWorker(W, 0, x, y, 2);
    const turn = Math.atan2(-ox, oy) * 180 / Math.PI;
    T.setCamera({ x: x + 0.5 + ox * 4, y: y + 0.5 + oy * 4, distance: 18, turn, tilt: 25 }); await T.frames(4);
    window.__wallWorker = i;
    return true;
  })()`).then(async () => {
    await js('__tt.select([])');
    const p = await js('(() => { const s = __tt.screenOf(window.__wallWorker); return s ? [(s.fx + s.hx) / 2, (s.fy + s.hy) / 2] : null; })()');
    const hidden = p === null;
    if (p) await click(p[0], p[1]);
    const ok = !(await js('__tt.selected.includes(window.__wallWorker)'));
    // (It goes again: later checks look for a worker standing apart on screen, and this one,
    // behind a wall, cannot take a card dropped on it.)
    await js('(async () => { const wk = await import("/src/sim/workers.js"); wk.killWorker(__tt.world, window.__wallWorker); await __tt.frames(2); })()');
    return { ok, note: hidden ? 'worker not drawn on screen at all' : '' };
  }));
  await check('a tap on empty ground clears the selection', async () => {
    await workerOnScreen(); await js(`__tt.select([${w ? w[0] : 0}])`);
    // A point of open ground: no worker drawn within 70 pixels of it (more workers walk about now).
    const p = await js(`(() => { const all = __tt.list().map((x) => __tt.screenOf(x.slot)).filter(Boolean); for (const fy of [0.3, 0.25, 0.4, 0.2, 0.5]) for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) { const x = ${W} * fx, y = ${H} * fy; if (all.every((s) => Math.hypot(s.fx - x, s.fy - y) > 70 && Math.hypot(s.hx - x, s.hy - y) > 70)) return [x, y]; } return [${W} * 0.5, ${H} * 0.3]; })()`);
    const under = await js(`document.elementFromPoint(${p[0]}, ${p[1]}).tagName`);
    await click(p[0], p[1]);
    return { ok: (await js('__tt.selected.length')) === 0, note: `${under} at ${p.map(Math.round)}` };
  });
  if (!touch) await check('Escape clears the selection', async () => { await js(`__tt.select([${w[0]}])`); await key('Escape', 'Escape'); return (await js('__tt.selected.length')) === 0; });

  // --- quick orders ---
  const halted = () => js(`!!__tt.world.workers.halted[${w[0]}]`);
  if (!touch) {
    await check('key H halts, H again resumes', async () => { await js(`__tt.select([${w[0]}])`); await key('KeyH', 'h'); const a = await halted(); await key('KeyH', 'h'); return a && !(await halted()); });
    // "Turn around" is no longer offered (the owner, 2026-12-05): T does nothing to a worker.
    await check('key T gives no order (Turn around was removed)', async () => { const d = await js(`[__tt.world.workers.dir[${w[0]}], __tt.world.workers.homing[${w[0]}]].join()`); await key('KeyT', 't'); return (await js(`[__tt.world.workers.dir[${w[0]}], __tt.world.workers.homing[${w[0]}]].join()`)) === d; });
    // (0.1.01: Go home ends the round: the worker walks home as at the end of a round, not halted.)
    await check('key G sends home', async () => { await key('KeyG', 'g'); const r = await js(`[__tt.world.workers.homeWhy[${w[0]}], __tt.world.workers.halted[${w[0]}]]`); return { ok: r[0] !== 0 && r[1] === 0, note: `walking home for reason ${r[0]}, halted ${r[1]}` }; });
  }
  await check('the Halt button halts, Resume resumes', async () => { await js(`__tt.select([${w[0]}])`); await frames(3); await press('.sel-orders [data-order="halt"]'); const a = await halted(); await press('.sel-orders [data-order="halt"]'); return a && !(await halted()); });
  await check('the quick orders are Halt and Home only, on one line', async () => {
    const o = await js('(() => { const bs = [...document.querySelectorAll(".sel-orders button")].filter((b) => b.offsetParent); const tops = new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))); return { orders: bs.map((b) => b.dataset.order).join(), rows: tops.size }; })()');
    return { ok: o.orders === 'halt,home' && o.rows === 1, note: JSON.stringify(o) };
  });
  // 0.1.01: Go home ends the round; the worker walks home, unloads and starts again by itself
  // (it is not left halted at home). Its hint says so.
  await check('Go home: its hint, and the worker is not left halted at home', async () => {
    const hint = await js('document.querySelector(".sel-orders [data-order=home]").title');
    await js(`__tt.select([${w[0]}])`); await frames(2);
    await press('.sel-orders [data-order="home"]');
    await js('__tt.runTicks(900)'); await frames(2);
    const st = await js(`({ halted: !!__tt.world.workers.halted[${w[0]}], homing: __tt.world.workers.homing[${w[0]}], alive: __tt.list().some((x) => x.slot === ${w[0]}) })`);
    return { ok: hint.startsWith('Go home: ends the round now.') && st.alive && !st.halted, note: `${JSON.stringify(st)} "${hint}"` };
  });
  await check('the Home button sends home', async () => { await js(`__tt.select([${w[0]}])`); await frames(2); await press('.sel-orders [data-order="home"]'); const r = await js(`[__tt.world.workers.homeWhy[${w[0]}], __tt.world.workers.halted[${w[0]}]]`); return { ok: r[0] !== 0 && r[1] === 0, note: `walking home for reason ${r[0]}, halted ${r[1]}` }; });

  // --- pause ---
  await check('the pause button stops and restarts the clock', async () => { await js('__tt.pause(false)'); await press('.tools .pause'); const a = await js('__tt.ticker.paused'); await press('.tools .pause'); const b = await js('__tt.ticker.paused'); return a && !b; });
  if (!touch) await check('Space pauses and goes on', async () => { await key('Space', ' '); const a = await js('__tt.ticker.paused'); await key('Space', ' '); return a && !(await js('__tt.ticker.paused')); });
  // --- the menu (the first playable version) ---
  await check('the menu button opens the menu; "Pause" pauses, "Go on" goes on', async () => {
    await js('__tt.pause(false)');
    await press('.menu-btn');
    const items = await js('[...document.querySelectorAll(".menu-pop button")].map((b) => b.textContent)');
    await press('.menu-pop [data-do="pause"]');
    const a = await js('__tt.ticker.paused');
    await press('.menu-btn'); await press('.menu-pop [data-do="pause"]');
    const b = await js('__tt.ticker.paused');
    return { ok: items.join() === 'Pause,How to play,Log L,Save match record,New match' && a && !b && !(await js('__tt.menu.isOpen')), note: items.join(', ') };
  });
  await check('the menu\'s "How to play" stops the clock; "Back to the match" lets it go on', async () => {
    await press('.menu-btn'); await press('.menu-pop [data-do="howto"]');
    const a = await js('({ open: __tt.start.open, mode: __tt.start.mode, paused: __tt.ticker.paused, n: document.querySelectorAll(".how-list li").length })');
    await press('.start-back-btn');
    const b = await js('({ open: __tt.start.open, paused: __tt.ticker.paused })');
    return { ok: a.open && a.mode === 'match' && a.paused && a.n === 10 && !b.open && !b.paused, note: `${JSON.stringify(a)} ${JSON.stringify(b)}` };
  });
  await check('the menu\'s "New match" asks first; Cancel keeps the match', async () => {
    await press('.menu-btn'); await press('.menu-pop [data-do="new"]');
    const asked = await js('document.querySelector(".ask h2")?.textContent || ""');
    await press('.ask-btn.cancel');
    return { ok: asked === 'Start a new match?' && !(await js('!!document.querySelector(".ask")')) && (await js('__tt.world.tick')) > 0, note: asked };
  });
  if (!touch) await check('Escape closes the menu', async () => { await press('.menu-btn'); const a = await js('__tt.menu.isOpen'); await key('Escape', 'Escape'); return a && !(await js('__tt.menu.isOpen')); });
  // --- the sound switch and the volume slider in the menu (src/audio, 0.1.01) ---
  await check('the menu\'s sound switch mutes and unmutes; the menu stays open', async () => {
    await press('.menu-btn');
    await press('.menu-pop .sound-on');
    const a = await js('({ muted: __tt.sound.muted, open: __tt.menu.isOpen, kept: localStorage.getItem("tt-sound") })');
    await press('.menu-pop .sound-on');
    const b = await js('({ muted: __tt.sound.muted, open: __tt.menu.isOpen })');
    await press('.menu-btn');
    return { ok: a.muted && a.open && !b.muted && b.open && /"on":false/.test(a.kept || ''), note: `${JSON.stringify(a)} ${JSON.stringify(b)}` };
  });
  await check('the menu\'s volume slider sets the volume and keeps it', async () => {
    await press('.menu-btn');
    const r = await js('(() => { const e = document.querySelector(".menu-pop .sound-vol"); const b = e.getBoundingClientRect(); return [b.left, b.top + b.height / 2, b.width]; })()');
    await click(r[0] + r[2] * 0.2, r[1]);
    const a = await js('({ v: __tt.soundObject.volume, kept: localStorage.getItem("tt-sound") })');
    await click(r[0] + r[2] * 0.6, r[1]);
    const b = await js('__tt.soundObject.volume');
    await press('.menu-btn');
    return { ok: a.v > 0.05 && a.v < 0.4 && b > 0.45 && b < 0.75 && (a.kept || '').includes('"volume"'), note: `${a.v} then ${b}` };
  });
  // --- the Log panel and the match record (0.1.01) ---
  await check('the menu\'s "Log" opens the Log panel with lines; its × closes it', async () => {
    await press('.menu-btn'); await press('.menu-pop [data-do="log"]'); await sleep(500);
    const a = await js('({ open: __tt.logPanel.isOpen, n: document.querySelectorAll(".lg-line").length })');
    await press('.lg-close');
    return { ok: a.open && a.n > 0 && !(await js('__tt.logPanel.isOpen')), note: `${a.n} lines` };
  });
  if (!touch) await check('key L opens and closes the Log panel', async () => { await key('KeyL', 'l'); const a = await js('__tt.logPanel.isOpen'); await key('KeyL', 'l'); return a && !(await js('__tt.logPanel.isOpen')); });
  await check('the Log filters: Troubles, Selected, one job', async () => {
    await js('__tt.logPanel.setOpen(true)'); await sleep(450);
    await press('.lg-f[data-f="trouble"]'); const a = await js('__tt.logPanel.filter.trouble');
    await press('.lg-f[data-f="trouble"]'); const b = await js('__tt.logPanel.filter.trouble');
    await press('.lg-f[data-f="sel"]'); const c = await js('__tt.logPanel.filter.sel');
    await press('.lg-f[data-f="sel"]');
    const job = await js('(() => { const s = document.querySelector(".lg-job"); const o = s.options[1]; if (!o) return null; s.value = o.value; s.dispatchEvent(new Event("change")); return Number(o.value); })()');
    const d = await js('__tt.logPanel.filter.job');
    await js('(() => { const s = document.querySelector(".lg-job"); s.value = "-1"; s.dispatchEvent(new Event("change")); })()');
    return { ok: a && !b && c && job !== null && d === job, note: `job ${job}` };
  });
  await check('a tap on a Log line selects its worker and moves the camera there', async () => {
    await js('__tt.select([])'); await js('__tt.logPanel.setOpen(true)'); await sleep(450); await frames(2);
    const k = await js(`(() => { const ls = [...document.querySelectorAll(".lg-line")]; return ls.findIndex((b) => / worker \\d+:/.test(b.textContent) && !b.classList.contains("enemy")); })()`);
    if (k < 0) throw new Error('no line about a worker');
    const goal0 = await js('[__tt.camera.goal.x, __tt.camera.goal.y].join()');
    await press(`.lg-line[data-k="${k}"]`); await frames(2);
    const sel = await js('__tt.selected.length'), goal1 = await js('[__tt.camera.goal.x, __tt.camera.goal.y].join()');
    return { ok: sel <= 1 && goal1 !== goal0, note: `selected ${sel}, camera ${goal0} -> ${goal1}` };
  });
  await check('"Copy log" gives the lines with a header (clipboard, or the text box when refused)', async () => {
    await press('.lg-copy-btn'); await sleep(300);
    const r = await js('({ text: __tt.logPanel.copyText(), box: !document.querySelector(".lg-copy").hidden })');
    await js('__tt.logPanel.setOpen(false)');
    return { ok: r.text.startsWith('Towers and Tunnels ') && r.text.split('\n').length > 3, note: r.box ? 'clipboard refused: text box shown' : 'clipboard' };
  });
  // (This page's world was changed outside the rules by the wall check above, which spawns and
  // kills a worker directly, so its checksum cannot be replayed exactly here; the play script
  // tools/plays/game.mjs checks the checksum round trip on an untouched match.)
  await check('the menu\'s "Save match record" saves a record that tools/replay.mjs replays with no command refused', async () => {
    await js('__tt.lastRecord = null');
    await press('.menu-btn'); await press('.menu-pop [data-do="record"]'); await sleep(200);
    const rec = await js('__tt.lastRecord ? JSON.parse(JSON.stringify(__tt.lastRecord)) : null');
    if (!rec) throw new Error('no record');
    const { replayRecord } = await import('./replay.mjs');
    const res = replayRecord(rec);
    const last = res.lines[res.lines.length - 1];
    return { ok: rec.format === 'towers-and-tunnels-match' && res.world.tick === rec.ticks && / \(0 refused on replay\)/.test(last), note: `${rec.commands.length} commands, tick ${rec.ticks}: ${last}` };
  });
  await check('keep archers: the castle line counts them, the roster\'s "Archers in the keep" selects them', async () => {
    const i = await js(`(async () => {
      const T = __tt, W = T.world, d = await import('/src/sim/directive-table.js'), wk = await import('/src/sim/workers.js');
      const w = T.list().find((x) => !x.stuck);
      if (!w || !T.issue({ t: 'createScroll', p: 0, scroll: { name: 'Archer test', colour: 1, main: [[d.D_KEEP_ARCHER, 0, 0, 0, 0, 0]] } })) return -1;
      T.issue({ t: 'assign', p: 0, workers: [w.handle], id: W.lastScrollId });
      for (let k = 0; k < 120 && !W.workers.inKeep[w.slot]; k++) { T.runTicks(20); await T.frames(1); }
      return W.workers.inKeep[w.slot] ? w.slot : -2;
    })()`);
    if (i < 0) throw new Error(i === -1 ? 'no scroll' : 'it did not go into the keep');
    await sleep(400);
    const line = await js('(() => { const b = document.querySelector(".cl-arch"); return b && !b.hidden ? b.textContent.trim() : ""; })()');
    const drawn = await js(`!!__tt.screenOf(${i})`);
    await js('__tt.select([])'); await js('__tt.showRoster(true)'); await sleep(600);
    await press('.ro-group[data-group="archers"]');
    const sel = await js(`__tt.selected.includes(${i})`);
    await js('__tt.showRoster(false)'); await js('__tt.select([])');
    // (The test job goes again; deleting it brings the archer out, so later checks find the same crowd.)
    await js('__tt.issue({ t: "deleteScroll", p: 0, id: __tt.scrollId("Archer test") })');
    return { ok: /^archers \d\/6$/.test(line) && sel && !drawn, note: `"${line}", drawn ${drawn}, selected ${sel}` };
  });
  await js('__tt.pause(true)');

  // --- the shelf ---
  await check('a card\'s count selects its workers', async () => { await js('__tt.select([])'); await sleep(500); await frames(3); await press('.card:not(.card-new) .count'); return (await js('__tt.selected.length')) > 0; });
  await check('a card\'s Hand out gives the scroll to the selection', async () => {
    await js(`__tt.select([${w[0]}])`); await frames(2);
    // (A card whose job the worker does not have yet: the card of its own job shows no Hand out.)
    const id = await js(`(() => { const own = __tt.world.scrolls[__tt.world.workers.scroll[${w[0]}]]?.id; const c = [...document.querySelectorAll(".shelf-cards .card")].find((e) => Number(e.dataset.id) !== own); return c ? c.dataset.id : null; })()`);
    const name = await js(`document.querySelector('.shelf-cards .card[data-id="${id}"] .card-name').textContent`);
    await press(`.shelf-cards .card[data-id="${id}"] .hand`);
    const s = await js(`__tt.world.scrolls[__tt.world.workers.scroll[${w[0]}]]?.name`);
    return { ok: s === name, note: `${s} / ${name}` };
  });
  await check('a card\'s menu opens and closes', async () => { await press('.card:not(.card-new) .card-more'); const a = await js('!document.querySelector(".card-menu, .menu")?.hidden'); await key('Escape', 'Escape'); return a; });
  await check('dragging a card onto a worker hands the scroll out', async () => {
    if (touch) return { ok: true, note: 'not a touch gesture' };
    const p = await workerOnScreen();
    const c = await centre('.shelf-cards .card:nth-child(3) .card-name');
    const name = await js('document.querySelectorAll(".shelf-cards .card")[2].querySelector(".card-name").textContent');
    await drag(c[0], c[1], p[1], p[2], { steps: 14 });
    const s = await js(`__tt.world.scrolls[__tt.world.workers.scroll[${p[0]}]]?.name`);
    return { ok: s === name, note: `${s} / ${name}` };
  });

  // --- 0.1.01: a tap on a card selects its workers; shares in the roster; naming custom orders ---
  await check('a tap on a card selects its workers; a second tap clears them', async () => {
    await key('Escape', 'Escape').catch(() => {}); await js('__tt.select([])'); await sleep(450); await frames(3);
    const id = await js('__tt.scrollId("Farmer")');
    const want = await js(`__tt.list().filter((w) => w.scroll === "Farmer").length`);
    await press(`.card[data-id="${id}"] .card-name`);
    const a = await js('__tt.selected.length');
    const current = await js(`document.querySelector('.card[data-id="${id}"]').classList.contains('current')`);
    await sleep(450);
    await press(`.card[data-id="${id}"] .card-name`);
    const b = await js('__tt.selected.length');
    const ts = await js('JSON.stringify(__tt.shelf.tapStats)');
    return { ok: a === want && a > 0 && current && b === 0, note: `${a} of ${want} selected (card marked ${current}), then ${b}; taps ${ts}` };
  });
  await check('the card\'s plus does not select; Hand out gives the job to the workers chosen first', async () => {
    // (With workers selected the share control gives way to Hand out: plus is pressed with none.)
    await js('__tt.select([])'); await frames(3);
    const id = await js('__tt.scrollId("Stone miner")');
    const before = await js('__tt.scrolls.find((s) => s.name === "Stone miner").want');
    await press(`.card[data-id="${id}"] .want-plus`);
    const selAfterPlus = await js('__tt.selected.length');
    const after = await js('__tt.scrolls.find((s) => s.name === "Stone miner").want');
    const w0 = await js('__tt.list().find((x) => x.scroll === "Woodcutter")?.slot ?? -1');
    await js(`__tt.select([${w0}])`); await frames(3);
    await press(`.card[data-id="${id}"] .hand`);
    const s = await js(`__tt.world.scrolls[__tt.world.workers.scroll[${w0}]]?.name`);
    const sel = await js('__tt.selected.join()');
    return { ok: selAfterPlus === 0 && after > before && s === 'Stone miner' && sel === String(w0), note: `after plus ${selAfterPlus} selected, share ${before} -> ${after}; worker now on ${s}, selection ${sel}` };
  });
  await check('the roster\'s share plus and minus change the share, and the card shows it', async () => {
    await js('__tt.select([])');
    await press('.shelf-roster'); await sleep(600); await frames(3);
    const id = await js('__tt.scrollId("Woodcutter")');
    const a = await js('__tt.scrolls.find((s) => s.name === "Woodcutter").want');
    await press(`.ro-row[data-id="${id}"] .want-plus`);
    await press(`.ro-row[data-id="${id}"] .want-plus`);
    await press(`.ro-row[data-id="${id}"] .want-minus`);
    await frames(4);
    const b = await js('__tt.scrolls.find((s) => s.name === "Woodcutter").want');
    const card = await js(`document.querySelector('.card[data-id="${id}"] .want-v b').textContent`);
    const row = await js(`document.querySelector('.ro-row[data-id="${id}"] .want-v b').textContent`);
    return { ok: b === a + 1 && card === String(b) && row === String(b), note: `${a} -> ${b}; card ${card}, roster ${row}` };
  });
  await check('a share changed on a card shows in the open roster at once', async () => {
    const id = await js('__tt.scrollId("Farmer")');
    const a = await js('__tt.scrolls.find((s) => s.name === "Farmer").want');
    // As the card's own control does it (shelf.setWant), with the roster open.
    await js(`__tt.setWant("Farmer", ${a < 0 ? 2 : a + 2})`);
    await frames(3);
    const row = await js(`document.querySelector('.ro-row[data-id="${id}"] .want-v b').textContent`);
    await press('.ro-close');
    return { ok: row === String(a < 0 ? 2 : a + 2), note: `roster shows ${row}` };
  });
  await check('custom orders: the name field and "Add to my scrolls" put them on the shelf, workers kept', async () => {
    // (Not the farmers: a later check makes runners of two of them.)
    await js('__tt.selectWhere((w) => w.scroll && w.scroll !== "Farmer", 2)'); await frames(3);
    const handles = await js('__tt.selected.map((i) => __tt.world.workers.gen[i] * 65536 + i)');
    await press('.sel-custom');
    await press('.ed-tabs [data-tab="palette"]'); await press('.pal[data-d="0"]');
    await press('.ed-save');
    await frames(3);
    const onCustom = await js('__tt.selected.every((i) => __tt.world.scrolls[__tt.world.workers.scroll[i]].custom)');
    const nameBtn = await js('!document.querySelector(".sel-name").hidden');
    await press('.sel-name');
    const field = await centre('.ed-keep-name');
    if (!field) throw new Error('no name field');
    await click(field[0], field[1]);
    await js('document.querySelector(".ed-keep-name").value = ""');
    for (const ch of 'Kept list') await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}` }).then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}` }));
    const typed = await js('document.querySelector(".ed-keep-name").value');
    await press('.ed-keep-btn');
    await frames(4);
    const card = await js('__tt.scrollId("Kept list") >= 0');
    const kept = await js(`${JSON.stringify(handles)}.map((h) => __tt.slotOf(h)).every((i) => i >= 0 && __tt.world.scrolls[__tt.world.workers.scroll[i]].name === "Kept list")`);
    return { ok: onCustom && nameBtn && typed === 'Kept list' && card && kept && !(await js('__tt.editor.isOpen')), note: `custom ${onCustom}, "Name this scroll" ${nameBtn}, typed "${typed}", card ${card}, workers kept ${kept}` };
  });
  await check('Move offers no limit or tiles (never time); a preset sets the tiles', async () => {
    await js('__tt.select([])');
    await press('.card-new'); await press('.tpl-pop [data-k="-1"]');
    await press('.pal[data-d="0"]');
    await press(`.ed-list.main .row:nth-last-child(1 of .row) .chip.lim`);
    const kinds = await js('[...document.querySelectorAll(".ed-options .opt.lim .choices:not(.presets) button")].map((b) => b.textContent).join()');
    await press('.ed-options .opt.lim .presets button[data-preset="5"]');
    const st = await js('__tt.editor.model.lists[0].at(-1)');
    await press('.ed-cancel');
    return { ok: kinds === 'none,tiles' && st[4] === 2 && st[5] === 5, note: `${kinds}; step ${st}` };
  });

  // --- the editor with the castle choosers ---
  await check('New scroll offers the templates; "Empty" opens the editor', async () => {
    await key('Escape', 'Escape'); await press('.card-new');
    const names = await js('[...document.querySelectorAll(".tpl-pop button b")].map((b) => b.textContent)');
    await press('.tpl-pop [data-k="-1"]');
    return { ok: (await js('__tt.editor.isOpen')) && names.length === 8 && names[0] === 'Empty' && names.includes('Keep archer'), note: names.join(', ') };
  });
  await check('the palette adds Build defence; its chooser picks a stone wall', async () => {
    await press('.pal[data-d="11"]');
    await press('.ed-list.main .row:nth-last-child(1 of .row) .chip[data-arg="0"]');
    const n = await js('document.querySelectorAll(".ed-options .opt[data-arg=\\"0\\"] .choices button").length');
    await press('.ed-options .opt[data-arg="0"] .choices button[data-v="1"]');
    const m = await js('__tt.editor.model.lists[0].at(-1)');
    return { ok: n === 2 && m[0] === 11 && m[1] === 1, note: `${n} choices, step ${m}` };
  });
  await check('the palette adds Rebuild damage; its chooser picks keep first', async () => {
    await press('.ed-tabs [data-tab="palette"]');
    await press('.pal[data-d="13"]');
    await press('.ed-list.main .row:nth-last-child(1 of .row) .chip[data-arg="0"]');
    const n = await js('document.querySelectorAll(".ed-options .opt[data-arg=\\"0\\"] .choices button").length');
    await press('.ed-options .opt[data-arg="0"] .choices button[data-v="3"]');
    const m = await js('__tt.editor.model.lists[0].at(-1)');
    return { ok: n === 4 && m[0] === 13 && m[1] === 3, note: `${n} choices, step ${m}` };
  });
  await check('the palette adds Reinforce castle and Dig moat', async () => {
    await press('.ed-tabs [data-tab="palette"]');
    await press('.pal[data-d="12"]'); await press('.ed-tabs [data-tab="palette"]'); await press('.pal[data-d="14"]');
    const l = await js('__tt.editor.model.lists[0].map((s) => s[0])');
    return { ok: l.slice(-2).join() === '12,14', note: l.join() };
  });
  await check('a step moves down and is removed with its buttons', async () => {
    const before = await js('__tt.editor.model.lists[0].length');
    await press('.ed-list.main .row:nth-child(1 of .row) .mv.down');
    const moved = await js('__tt.editor.model.lists[0][1][0]') === 11;
    await press('.ed-list.main .row:nth-last-child(1 of .row) .rm');
    return moved && (await js('__tt.editor.model.lists[0].length')) === before - 1;
  });
  await check('Save keeps the scroll on the shelf', async () => {
    await press('.ed-save');
    const ok = !(await js('__tt.editor.isOpen')) && (await js('__tt.scrolls.length')) === 6;
    return { ok, note: `${await js('__tt.scrolls.length')} jobs` };
  });
  await check('a template fills the editor (Hut builder); Cancel closes it unsaved', async () => {
    await press('.card-new'); await press('.tpl-pop [data-k="0"]');
    const m = await js('__tt.editor.isOpen && __tt.editor.model.name + ":" + __tt.editor.model.lists[0].map((st) => st[0]).join(",")');
    await press('.ed-cancel');
    return { ok: !!m && m.startsWith('Hut builder:5,') && (await js('__tt.scrolls.length')) === 6, note: m };
  });
  await check('Move\'s compass: "keep going" in the middle, a direction around it', async () => {
    await press('.card-new'); await press('.tpl-pop [data-k="-1"]');
    await press('.pal[data-d="0"]');
    await press(`.ed-list.main .row:nth-last-child(1 of .row) .chip[data-arg="0"]`);
    await press('.ed-options .rose-keep');
    const a = await js('__tt.editor.model.lists[0].at(-1)');
    const chip = await js('(() => { const r = [...document.querySelectorAll(".ed-list.main .row")].at(-1); return r.querySelector(".chip.kind-heading").textContent.trim(); })()');
    await press('.ed-options .rose-dir[data-v="2"]');
    const b = await js('__tt.editor.model.lists[0].at(-1)');
    return { ok: a[1] === 8 && chip === 'keep going' && b[1] === 2 && a[4] === 2, note: `${a} "${chip}" then ${b}` };
  });
  await check('a last Go home gets the gentle note; the grey line says what follows', async () => {
    await press('.ed-tabs [data-tab="palette"]'); await press('.pal[data-d="1"]');
    const note = await js('document.querySelector(".ed-list.main .row:nth-last-child(1 of .row) .round-note")?.textContent || ""');
    const grey = await js('document.querySelector(".ed-round").textContent');
    await press('.ed-cancel');
    return { ok: note.startsWith('not needed') && grey.startsWith('then walks home'), note: `${note} / ${grey}` };
  });
  await check('Cancel and Escape close the editor', async () => { await press('.card-new'); await press('.tpl-pop [data-k="-1"]'); await press('.ed-cancel'); const a = !(await js('__tt.editor.isOpen')); await press('.card-new'); await press('.tpl-pop [data-k="-1"]'); await key('Escape', 'Escape'); return a && !(await js('__tt.editor.isOpen')); });
  await check('Escape closes the template menu', async () => { await press('.card-new'); const a = await js('__tt.chooser.isOpen'); await key('Escape', 'Escape'); return a && !(await js('__tt.chooser.isOpen')); });

  // --- the castle: damage, the line, the roster, the message ---
  await check('blasting the door turns the castle line\'s door bar to a warning', async () => {
    await js(`(async () => {
      const W = __tt.world, c = W.castles[0], pc = W.pieces, d = c.door;
      __tt.setCamera({ x: pc.x[d] + 3, y: pc.y[d] + 1, distance: 30, turn: -90, tilt: 45 });
      __tt.pause(false);
      // (The door has 1000 health since jobs and rounds: a dozen blasts to bring it below half.)
      // (0.1.01: the door is stronger again: blast until the bar warns, at most 60 times.)
      const warn = () => document.querySelector('.cl-item[data-part=door]').classList.contains('warn');
      for (let k = 0; k < 60 && !warn(); k++, await __tt.frames(2)) __tt.issue({ t: 'blast', x: pc.x[d] + 2, y: pc.y[d], z: W.top[pc.y[d] * W.width + pc.x[d]] - 1, radius: 2 });
      await __tt.frames(20);
    })()`);
    return js('(() => { const e = document.querySelector(".cl-item[data-part=door]"); return { ok: e.classList.contains("warn"), note: e.textContent.trim() }; })()');
  });
  await check('the Blast toggle blasts a crater where tapped', async () => {
    await js(`(async () => { const c = __tt.world.castles[0]; __tt.setCamera({ x: c.gateX + 8, y: c.gateY + 8, distance: 40, turn: 0, tilt: 55 }); await __tt.frames(6); })()`);
    const sum = () => js('Array.from(__tt.world.top).reduce((a, b) => a + b, 0)');
    const before = await sum();
    await press('.tools .blast');
    await click(W * 0.45, H * 0.5);
    await press('.tools .blast');
    const off = !(await js('__tt.panels.blast'));
    return { ok: (await sum()) < before && off };
  });
  await check('a wall section undermined falls, and a message says so', async () => {
    await js(`(async () => {
      const W = __tt.world, c = W.castles[0], pc = W.pieces;
      let s = -1; for (let k = 0; k < pc.count; k++) if (pc.castle[k] === 0 && pc.kind[k] === 2 && pc.sx[k] === 4 && pc.y[k] > c.y && pc.state[k] === 1) { s = k; break; }
      __tt.setCamera({ x: pc.x[s] + 2, y: pc.y[s] + 6, distance: 30, turn: 0, tilt: 45 });
      for (let k = 0; k < 4; k++) __tt.issue({ t: 'blast', x: pc.x[s] + k, y: pc.y[s] + 1, z: pc.z[s] - 2, radius: 3 });
      __tt.runTicks(40); await __tt.frames(6);
    })()`);
    const msgs = await js('[...document.querySelectorAll(".message span")].map((e) => e.textContent)');
    return { ok: msgs.length > 0, note: msgs.join(' / ') || 'no message' };
  });
  await check('a tap on the message moves the camera there', async () => {
    const a = await camera(); await js('__tt.setCamera({ x: 20, y: 20 })'); const b = await camera();
    await press('.message'); await sleep(300);
    return moved(b, await camera(), ['x', 'y']) || !a;
  });
  await check('the castle line\'s keep moves the camera to the keep', async () => { await js('__tt.setCamera({ x: 100, y: 100 })'); await press('.cl-item[data-part="keep"]'); const c = await camera(); const k = await js('__tt.world.castles[0]'); return Math.hypot(c.x - k.x, c.y - k.y) < 6; });
  await check('the roster opens with its Castle part; a damaged piece moves the camera', async () => {
    await press('.shelf-roster');
    const open = await js('__tt.roster.isOpen');
    const items = await js('document.querySelectorAll(".ro-piece, .ro-ruin").length');
    await js('__tt.setCamera({ x: 100, y: 100 })');
    if (items) await press('.ro-piece, .ro-ruin');
    const c = await camera();
    await press('.ro-close');
    return { ok: open && items > 0 && Math.hypot(c.x - 100, c.y - 100) > 10 && !(await js('__tt.roster.isOpen')), note: `${items} castle items` };
  });
  await check('the roster\'s "Walking home" selects the workers walking home', async () => {
    // (The world stands still between reading the count and the selection: it used to move on
    // in between, now and then, and the check failed.)
    await js('__tt.pause(true)');
    await press('.shelf-roster'); await js('__tt.select([])'); await sleep(600); await frames(3);
    const b = await js('(() => { const e = document.querySelector(".ro-group[data-group=walking]"); return e ? Number(e.querySelector("b").textContent) : -1; })()');
    await press('.ro-group[data-group="walking"]');
    const n = await js('__tt.selected.length');
    await press('.ro-close');
    return { ok: b >= 0 && n === b, note: `${b} walking home, ${n} selected` };
  });
  await check('the roster selects the workers on a scroll', async () => { await press('.shelf-roster'); await js('__tt.select([])'); await js('(() => { const b = [...document.querySelectorAll(".ro-count")].sort((x, y) => Number(y.textContent) - Number(x.textContent))[0]; b.dataset.pick = "1"; })()'); await press('.ro-count[data-pick]'); const n = await js('__tt.selected.length'); await press('.ro-close'); return n > 0; });

  // --- milestone 5: fighting and siege ---
  const lastRow = '.ed-list.main .row:nth-last-child(1 of .row)';
  /** Adds directive d from the palette and opens the chooser of its option `arg`. */
  let lastOpen = '', lastUnder = '';
  async function addAndOpen(d, arg = 0) {
    await press('.ed-tabs [data-tab="palette"]');
    await press(`.pal[data-d="${d}"]`);
    const cc = await centre(`${lastRow} .chip[data-arg="${arg}"]`);
    const under = cc ? await js(`(() => { const e = document.elementFromPoint(${cc[0]}, ${cc[1]}); return e ? e.tagName + '.' + e.className : ''; })()`) : 'none';
    await press(`${lastRow} .chip[data-arg="${arg}"]`);
    lastUnder = under + ' at ' + (cc || []).map(Math.round);
    // What the editor shows now (for the note of a check that fails).
    lastOpen = await js('JSON.stringify({ open: __tt.editor.isOpen, focus: [...document.querySelectorAll(".ed-tabs button")].map((b) => b.className + ":" + b.textContent).join("|"), opts: !document.querySelector(".ed-options").hidden, last: __tt.editor.model.lists[0].at(-1), title: document.querySelector(".opt-title") ? document.querySelector(".opt-title").textContent : "" })');
  }
  const lastStep = () => js('__tt.editor.model.lists[0].at(-1)');
  await check('the palette has Fight and Siege groups', async () => {
    await key('Escape', 'Escape'); await press('.card-new'); await press('.tpl-pop [data-k="-1"]');
    const g = await js('[...document.querySelectorAll(".pal-group > b")].map((b) => b.textContent)');
    return { ok: g.includes('Fight') && g.includes('Siege') && !g.includes('More'), note: g.join(', ') };
  });
  await check('Make weapon\'s chooser picks a sword', async () => { await addAndOpen(15); await press('.ed-options .opt[data-arg="0"] .choices button[data-v="2"]'); const s = await lastStep(); return { ok: s[0] === 15 && s[1] === 2, note: s[1] === 2 ? String(s) : `${s}; under the chip: ${lastUnder}; ${lastOpen}` }; });
  await check('Attack\'s chooser picks siege weapons', async () => { await addAndOpen(18); const n = await js('document.querySelectorAll(".ed-options .opt[data-arg=\\"0\\"] .choices button").length'); await press('.ed-options .opt[data-arg="0"] .choices button[data-v="5"]'); const s = await lastStep(); return { ok: n === 6 && s[1] === 5, note: `${n} choices, ${s}` }; });
  await check('Assemble\'s chooser picks a trebuchet', async () => { await addAndOpen(19); await press('.ed-options .opt[data-arg="0"] .choices button[data-v="1"]'); return (await lastStep())[1] === 1; });
  await check('Make ammunition\'s chooser picks fire pots', async () => { await addAndOpen(20); await press('.ed-options .opt[data-arg="0"] .choices button[data-v="1"]'); return (await lastStep())[1] === 1; });
  await check('Reinforce castle\'s chooser picks the ground', async () => { await addAndOpen(12); await press('.ed-options .opt[data-arg="0"] .choices button[data-v="1"]'); return (await lastStep())[1] === 1; });
  await check('Carry orders: the compass picks E', async () => { await addAndOpen(22, 0); await press('.ed-options .rose-dir[data-v="2"]'); return (await lastStep())[1] === 2; });
  await check('Carry orders: the degree buttons step by 5 and by 1', async () => {
    await press('.ed-options .aim-deg .nb[data-step="5"]'); await press('.ed-options .aim-deg .nb[data-step="5"]'); await press('.ed-options .aim-deg .nb[data-step="-1"]');
    const s = await lastStep(); return { ok: s[2] === 9, note: String(s) };
  });
  await check('Carry orders: dragging the dial sets the degrees', async () => {
    const r = await js('(() => { const e = document.querySelector(".ed-options .dial"); const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()');
    const x0 = r[0] + r[2] * 0.5, y0 = r[1] + r[3] * 0.3, x1 = r[0] + r[2] * 0.12, y1 = r[1] + r[3] * 0.55;
    if (touch) await swipe([[x0, y0]], [[x1, y1]], { steps: 6 }); else await drag(x0, y0, x1, y1, { steps: 6 });
    const s = await lastStep(); return { ok: s[2] < -10, note: String(s) };
  });
  await check('Carry orders: the 0° button and the strength buttons and slider', async () => {
    await press('.ed-options .aim-deg .nb.zero');
    await press('.ed-options .aim-str .nb[data-step="10"]'); await press('.ed-options .aim-str .nb[data-step="-1"]');
    const a = await lastStep();
    const r = await js('(() => { const e = document.querySelector(".ed-options .aim-range"); const b = e.getBoundingClientRect(); return [b.left, b.top + b.height / 2, b.width]; })()');
    await (touch ? tap(r[0] + r[2] * 0.9, r[1]) : click(r[0] + r[2] * 0.9, r[1]));
    const b = await lastStep();
    return { ok: a[2] === 0 && a[3] === 59 && b[3] > 80, note: `${a} then ${b}` };
  });
  await check('Carry orders: the "as ordered" line shows from a weapon in view', async () => {
    await js(`(async () => { const m = await import('/tools/scenes.js'); window.__cat = m.weapon(0, 0, 70, 73, 2, 0, 50, 6, 0); __tt.setCamera({ x: 80, y: 74, distance: 60, turn: 0, tilt: 55 }); await __tt.frames(30); })()`);
    const n = await js('document.querySelectorAll(".aim-label:not([hidden])").length');
    await press('.ed-cancel');
    return { ok: n >= 1, note: `${n} lines` };
  });
  await check('a tap on a siege weapon selects it and shows its line', async () => {
    await js('__tt.select([]); __tt.setCamera({ x: 74, y: 76, distance: 26, turn: 0, tilt: 50 })'); await frames(8);
    const p = await js('__tt.engineScreen(window.__cat)');
    if (!p) throw new Error('weapon not on screen');
    await click(p[0], p[1]);
    const sel = await js('__tt.siege.selected'), text = await js('__tt.siege.lineText');
    return { ok: sel === (await js('window.__cat')) && text.includes('Orders'), note: text.slice(0, 80) };
  });
  await check('"Edit a runner\'s orders" opens the editor with the weapon\'s orders', async () => {
    await press('.en-runner');
    const m = await js('__tt.editor.isOpen && __tt.editor.model.lists[0].some((s) => s[0] === 22)');
    await press('.ed-cancel');
    return m;
  });
  await check('The crew scroll button opens the editor with a walk to the weapon and Fire', async () => {
    await js('__tt.selectEngine(window.__cat)'); await frames(3);
    await press('.en-crew-btn');
    const m = await js('__tt.editor.isOpen && JSON.stringify(__tt.editor.model.lists[0].map((s) => s[0]))');
    await press('.ed-cancel');
    return { ok: !!m && m.includes('23') && m.includes('21') && m.startsWith('[20,0'), note: m };
  });
  await check('"Send runners back to waiting" gives the workers carrying orders no job', async () => {
    await js('__tt.selectEngine(window.__cat)'); await frames(3);
    await press('.en-runner');
    await js('__tt.editor.setName("Runner test")');
    await press('.ed-save');
    await js('__tt.select(__tt.list().filter((w) => w.scroll === "Farmer").slice(0, 2).map((w) => w.slot))'); await frames(2);
    await js('__tt.handOut("Runner test")');
    await js('__tt.select([]); __tt.selectEngine(window.__cat)'); await frames(8);
    const before = await js('__tt.list().filter((w) => w.scroll === "Runner test").length');
    await press('.en-back');
    const after = await js('__tt.list().filter((w) => w.scroll === "Runner test").length');
    return { ok: before === 2 && after === 0, note: `${before} runners, then ${after}` };
  });
  await check('Escape deselects the weapon', async () => {
    if (touch) { await js('__tt.selectEngine(window.__cat)'); await click(W * 0.5, H * 0.3); return (await js('__tt.siege.selected')) === -1; }
    await js('__tt.selectEngine(window.__cat)'); await frames(2); await key('Escape', 'Escape'); return (await js('__tt.siege.selected')) === -1;
  });
  await check('the roster\'s Siege part selects a weapon', async () => {
    await press('.shelf-roster');
    const n = await js('document.querySelectorAll(".ro-engine").length');
    if (n) await press('.ro-engine');
    return { ok: n > 0 && (await js('__tt.siege.selected')) >= 0 && !(await js('__tt.roster.isOpen')), note: `${n} weapons` };
  });
  await check('a weapon ready gives a message', async () => {
    await js(`(async () => { const { addEngineSite, deliverToEngine } = await import('/src/sim/engines.js'); const W = __tt.world; const e = addEngineSite(W, 0, 0, 66, 72, 2); __tt.pause(false); await __tt.frames(20); deliverToEngine(W, e, 0, 30); await __tt.frames(30); __tt.pause(true); })()`);
    const msgs = await js('[...document.querySelectorAll(".message span")].map((e) => e.textContent)');
    return { ok: msgs.some((t) => t.includes('is ready')), note: msgs.join(' / ') };
  });
  await check('a keep being held shows on the castle line; a tap goes there', async () => {
    await js(`(async () => { const m = await import('/tools/scenes.js'); m.scene('hold'); __tt.pause(false); for (let k = 0; k < 60; k++) { __tt.runTicks(2); await __tt.frames(1); } __tt.pause(true); __tt.setCamera({ x: 120, y: 120 }); await __tt.frames(4); })()`);
    const t = await js('document.querySelector(".cl-hold[data-part=held]").hidden ? "" : document.querySelector(".cl-hold[data-part=held]").textContent.trim()');
    if (t) await press('.cl-hold[data-part="held"]');
    const c = await camera(), k = await js('__tt.world.castles[0]');
    return { ok: t.startsWith('Keep held') && Math.hypot(c.x - k.x, c.y - k.y) < 6, note: t };
  });
  await check('the end panel: Look around closes it, the view still moves', async () => {
    await js(`(async () => { const c = await import('/src/sim/conquest.js'); c.beatCastle(__tt.world, 1, 2); await __tt.frames(6); })()`);
    const open = await js('__tt.endPanel.open');
    await press('.end-look');
    const a = await camera();
    if (touch) await swipe([[mx, my]], [[mx + 100, my + 30]]); else await drag(mx, my, mx + 100, my + 30);
    return { ok: open && !(await js('__tt.endPanel.open')) && moved(a, await camera(), ['x', 'y']) };
  });

  // --- underground ---
  if (!touch) for (const [code, k, mode] of [['Digit2', '2', 1], ['Digit3', '3', 2], ['Digit1', '1', 0]]) await check(`key ${k} switches the view`, async () => { await key(code, k); return (await js('__tt.view.mode')) === ['surface', 'cut', 'xray'][mode]; });
  for (const [m, mode] of [['1', 1], ['2', 2], ['0', 0]]) await check(`the ${['Surface', 'Cutaway', 'X-ray'][mode]} button`, async () => { await press(`.ug-switch [data-mode="${m}"]`); await frames(4); return (await js('__tt.view.mode')) === ['surface', 'cut', 'xray'][mode]; });
  await check('the cutaway slider moves the cut', async () => {
    await press('.ug-switch [data-mode="1"]'); await frames(3);
    const a = await js('JSON.stringify(__tt.view.cut)');
    const r = await js('(() => { const e = document.querySelector(".ug-slider input"); const b = e.getBoundingClientRect(); return [b.left, b.top + b.height / 2, b.width]; })()');
    await (touch ? tap(r[0] + r[2] * 0.8, r[1]) : click(r[0] + r[2] * 0.8, r[1]));
    const b = await js('JSON.stringify(__tt.view.cut)');
    await press('.ug-switch [data-mode="0"]');
    return { ok: a !== b, note: `${a} -> ${b}` };
  });
  await check('"Follow the diggers" follows the selected worker, and a new selection moves it', async () => {
    const two = await js('__tt.list().slice(0, 2).map((w) => w.slot)');
    await js(`__tt.select([${two[0]}])`); await frames(2);
    await press('.ug-switch [data-mode="1"]'); await frames(3);
    await press('.ug-follow');
    const a = await js('__tt.view.followSlot');
    await js(`__tt.select([${two[1]}])`); await frames(4); // (as the roster or a card would change it)
    const b = await js('__tt.view.followSlot');
    await press('.ug-follow');
    const off = !(await js('__tt.view.following'));
    await press('.ug-switch [data-mode="0"]');
    return { ok: a === two[0] && b === two[1] && off, note: `followed ${a}, then ${b} (selected ${two.join(', ')}); off ${off}` };
  });
  if (!touch) await check('F3 shows the statistics', async () => { const a = await js('document.querySelector(".stats").hidden'); await key('F3', 'F3'); const b = await js('document.querySelector(".stats").hidden'); await key('F3', 'F3'); return a !== b; });
  await check('the statistics button shows them', async () => { const a = await js('document.querySelector(".stats").hidden'); await press('.stats-toggle'); const b = await js('document.querySelector(".stats").hidden'); await press('.stats-toggle'); return a !== b; });

  await check('the end panel: New match leads back to the start screen with a fresh match (the fixed seed kept)', async () => {
    await js('__tt.endPanel.element.hidden = false; window.__oldPage = 1');
    // (No frames waited for after the press: the page goes away.)
    const c = await centre('.end-new');
    if (!c) throw new Error('no New match button');
    if (touch) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPoint(c[0], c[1])] }); await sleep(40); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    else { await mouse('mouseMoved', c[0], c[1]); await mouse('mousePressed', c[0], c[1], { button: 'left', buttons: 1, clickCount: 1 }); await mouse('mouseReleased', c[0], c[1], { button: 'left', clickCount: 1 }); }
    for (let i = 0; i < 80; i++) {
      await sleep(250);
      try { if (await js('!window.__oldPage && !!(window.__tt && __tt.ready)')) break; } catch { /* loading */ }
    }
    const st = await js('({ start: __tt.start.open, held: __tt.held, tick: __tt.world.tick, over: __tt.world.over, seed: __tt.seed, search: location.search, bot: __tt.bot.thinks })').catch((e) => ({ error: e.message }));
    return { ok: st.start && st.held && st.tick === 0 && st.over === null && st.seed === 1 && !st.search.includes('play'), note: JSON.stringify(st) };
  });

  let fail = 0;
  for (const r of results) { if (!r.ok) fail++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.note ? `  (${r.note})` : ''}`); }
  console.log(`${results.length - fail} of ${results.length} controls work${touch ? ' (touch, 844 by 390)' : ' (mouse and keys, 1600 by 900)'}.`);
  console.log(errors.length ? `Page errors (${errors.length}):\n${[...new Set(errors)].slice(0, 10).join('\n')}` : 'No page errors.');
  return fail;
}

let code = 0;
try { code = (await main()) ? 1 : 0; } catch (err) { console.error(`FAILED: ${err.message}`); code = 2; }
finally { try { ws.close(); } catch { /* closed */ } browser.kill(); await sleep(500); try { rmSync(profile, { recursive: true, force: true }); } catch { /* Edge may hold a file */ } }
process.exit(code);
