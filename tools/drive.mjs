// Drives the running page through a script of steps and takes pictures on the way: for the
// played-through siege and whole matches (milestone 5). Like tools/realshot.mjs it runs headless
// Edge over its debugging port; the script is a module whose default export is
//   async (page) => { ... }
// with page = { js(expr), shot(name), click(x, y), tap(x, y), press(selector), log(...), sleep(ms),
// goto(url) (loads a page afresh and waits for it), url, touch, W, H }.
// Usage: node tools/drive.mjs <script.mjs> [url] [--touch] [--gpu] [--out=dir]
//   default url http://127.0.0.1:5174/ ; pictures go to --out (default .claude/shots/m5).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const [scriptPath, urlArg] = args.filter((a) => !a.startsWith('--'));
const touch = flags.includes('--touch'), gpu = flags.includes('--gpu');
const outDir = (flags.find((f) => f.startsWith('--out=')) || '--out=.claude/shots/m5').slice(6);
const url = urlArg || 'http://127.0.0.1:5174/';
const W = touch ? 844 : 1600, H = touch ? 390 : 900, dpr = touch ? 2 : 1;
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const port = 9100 + Math.floor(Math.random() * 150);
const profile = mkdtempSync(join(tmpdir(), 'edge-drive-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = spawn(edge, ['--headless=new', ...(gpu ? ['--ignore-gpu-blocklist', '--enable-gpu'] : ['--disable-gpu']), '--no-first-run', '--mute-audio', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });

let ws, nextId = 1;
const waiting = new Map(), errors = [];
const send = (method, params = {}) => new Promise((res) => { const id = nextId++; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
async function js(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(`page: ${r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text}`);
  return r.result?.result?.value;
}
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
async function click(x, y) {
  if (touch) return tap(x, y);
  await mouse('mouseMoved', x, y);
  await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
  await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
  await js('__tt.frames(2)');
}
async function tap(x, y) {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0, radiusX: 4, radiusY: 4, force: 1 }] });
  await sleep(40);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await js('__tt.frames(2)');
}
async function press(sel) {
  const c = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); return r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
  if (!c) throw new Error(`no ${sel} on screen`);
  await click(c[0], c[1]);
}
async function shot(name) {
  mkdirSync(outDir, { recursive: true });
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const file = join(outDir, `${name}.png`);
  writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  console.log(`PICTURE ${file}`);
}

async function main() {
  for (let i = 0; i < 60; i++) { try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch { /* starting */ } await sleep(250); }
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: dpr, mobile: touch, ...(touch ? { screenOrientation: { type: 'landscapePrimary', angle: 90 } } : {}) });
  if (touch) { await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' }); }
  async function goto(u) {
    await send('Page.navigate', { url: u });
    await sleep(500);
    for (let i = 0; i < 160; i++) { await sleep(250); try { if (await js('!!(window.__tt && __tt.ready)')) break; } catch { /* loading */ } }
  }
  await goto(url);
  const script = (await import(pathToFileURL(resolve(scriptPath)).href)).default;
  await script({ js, shot, click, tap, press, sleep, goto, url, log: (...a) => console.log(...a), touch, W, H, send });
}

let code = 0;
try { await main(); } catch (err) { console.error(`FAILED: ${err.stack || err.message}`); code = 1; }
finally {
  console.log(errors.length ? `Page errors (${errors.length}):\n${[...new Set(errors)].slice(0, 10).join('\n')}` : 'No page errors.');
  try { ws.close(); } catch { /* closed */ }
  browser.kill(); await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Edge may hold a file */ }
}
process.exit(code);
