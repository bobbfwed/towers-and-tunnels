// The drawing benchmark (tools/bench.html). Builds the map, then for 20 seconds flies the camera
// along a fixed route across the whole map while turning, and blasts a crater at a fixed list
// of places once a second. Every frame's time is recorded; the results are shown in large type
// and left in window.__bench for automated runs.
// URL options: size (160 or 512), seed (1), seconds (20), fixed=1 (keep the resolution at full
// instead of letting it adapt).

import { generateMap } from '../src/sim/mapgen.js';
import { blast } from '../src/sim/blast.js';
import { createRenderer } from '../src/render/renderer.js';
import { createCamera, placeCamera, updateCamera } from '../src/render/camera.js';
import { versionText } from '../src/version.js';

const DEG = Math.PI / 180;
const params = new URLSearchParams(location.search);
const size = (Number(params.get('size')) || 160) >= 400 ? 512 : 160;
const seed = Number(params.get('seed')) || 1;
const seconds = Math.max(5, Math.min(120, Number(params.get('seconds')) || 20));
const fixed = params.get('fixed') === '1';

const $ = (id) => document.getElementById(id);
const status = $('status'), results = $('results');
const canvas = $('view');

for (const b of document.querySelectorAll('[data-size]')) {
  b.addEventListener('click', () => {
    const q = new URLSearchParams(location.search);
    q.set('size', b.dataset.size);
    location.search = q.toString();
  });
}

window.__bench = { done: false };
status.textContent = `Building the ${size} by ${size} map…`;

// Let the page paint its text before the heavy work starts.
requestAnimationFrame(() => setTimeout(start, 50));

/** Where the camera is at fraction f (0 to 1) of the run. Crosses the whole map, turning. */
function route(f, out) {
  out.x = size * (0.1 + 0.8 * f);
  out.y = size * (0.5 + 0.32 * Math.sin(f * 2 * Math.PI));
  out.turn = f * 2 * Math.PI;
  return out;
}

function start() {
  const t0 = performance.now();
  const world = generateMap({ seed, width: size, height: size });
  const mapMs = performance.now() - t0;
  let renderer;
  try {
    renderer = createRenderer(canvas, world, { fixedScale: fixed ? 1 : 0, onContextLost: () => { status.textContent = 'The graphics were lost; reload the page.'; } });
  } catch (err) {
    status.textContent = `Cannot start: ${err.message}`;
    window.__bench = { done: true, error: err.message };
    return;
  }
  const cam = createCamera(world);
  const p = { x: 0, y: 0, turn: 0 };
  route(0, p);
  placeCamera(cam, { x: p.x, y: p.y, distance: 92, turn: p.turn, tilt: 50 * DEG });

  // The fixed list of craters: one a second, ahead of the camera, alternately left and right.
  const blasts = [];
  for (let k = 1; k < seconds; k++) {
    route(Math.min(1, (k + 1.5) / seconds), p);
    const side = k % 2 ? 7 : -7;
    blasts.push([Math.round(p.x + Math.cos(p.turn) * side), Math.round(p.y + Math.sin(p.turn) * side)]);
  }

  const maxFrames = seconds * 300;
  const frames = new Float32Array(maxFrames);
  let count = 0, runStart = 0, last = 0, nextBlast = 0, buildStart = performance.now();
  let triSum = 0, callSum = 0, cpuSum = 0, shown = -1, rebuilds0 = 0, rebuildMs0 = 0, buildMs = 0, warm = 0;

  status.textContent = 'Building the ground meshes…';

  function frame(now) {
    if (!runStart) {
      // Draw while the first build finishes, then start the clock.
      renderer.draw(cam, now / 1000);
      if (renderer.ready && !buildMs) buildMs = performance.now() - buildStart;
      // A second of drawing before the clock starts, so start-up work is not measured.
      if (renderer.ready && ++warm > 60) {
        runStart = now;
        last = now;
        rebuilds0 = renderer.stats.rebuilds;
        rebuildMs0 = renderer.stats.rebuildMs;
        status.textContent = `Running: ${seconds} s. Please do not touch the screen.`;
      }
      requestAnimationFrame(frame);
      return;
    }
    const elapsed = (now - runStart) / 1000;
    if (elapsed >= seconds) { finish(); return; }
    const dt = now - last;
    if (count < maxFrames) frames[count++] = dt;
    last = now;
    // Steer the camera's goal along the route; it eases after it as in the game.
    route(elapsed / seconds, p);
    cam.goal.x = p.x; cam.goal.y = p.y; cam.goal.turn = p.turn;
    updateCamera(cam, dt / 1000);
    while (nextBlast < blasts.length && elapsed >= nextBlast + 1) {
      const [bx, by] = blasts[nextBlast++];
      if (bx >= 0 && by >= 0 && bx < size && by < size) blast(world, bx, by, world.top[by * size + bx], 4);
    }
    renderer.draw(cam, now / 1000);
    triSum += renderer.stats.triangles;
    callSum += renderer.stats.drawCalls;
    cpuSum += renderer.stats.cpuMs;
    const left = Math.ceil(seconds - elapsed);
    if (left !== shown) { shown = left; status.textContent = `Running: ${left} s left. Please do not touch the screen.`; }
    requestAnimationFrame(frame);
  }

  function finish() {
    const s = renderer.stats;
    const times = Array.from(frames.subarray(0, count)).sort((a, b) => a - b);
    const pct = (q) => times[Math.min(count - 1, Math.floor(q * count))];
    const rebuilds = s.rebuilds - rebuilds0;
    const r = {
      done: true, size, seed, seconds, version: versionText(),
      frames: count,
      fps: count / seconds,
      typicalMs: pct(0.5),
      worst1Ms: pct(0.99),
      maxMs: times[count - 1],
      maxAtFrame: frames.subarray(0, count).indexOf(times[count - 1]),
      triangles: Math.round(triSum / count),
      drawCalls: Math.round(callSum / count),
      cpuMs: cpuSum / count,
      rebuilds,
      rebuildAvgMs: rebuilds ? (s.rebuildMs - rebuildMs0) / rebuilds : 0,
      scale: renderer.scale,
      canvas: `${canvas.width}x${canvas.height}`,
      device: s.device,
      mapMs, buildMs,
    };
    r.line = `Towers and Tunnels bench ${r.version} | map ${size} | ${r.fps.toFixed(1)} fps | typical ${r.typicalMs.toFixed(1)} ms`
      + ` | worst 1% ${r.worst1Ms.toFixed(1)} ms | longest ${r.maxMs.toFixed(1)} ms | ${(r.triangles / 1000).toFixed(0)}k triangles`
      + ` | ${r.drawCalls} draw calls | cpu ${r.cpuMs.toFixed(2)} ms | ${rebuilds} rebuilds at ${r.rebuildAvgMs.toFixed(2)} ms | scale ${Math.round(r.scale * 100)}%`
      + ` | ${r.canvas} | ${r.device}`;
    window.__bench = r;
    show(r);
  }

  requestAnimationFrame(frame);
}

function show(r) {
  status.textContent = 'Done.';
  const row = (label, value, note = '') => `<div class="row"><span>${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  results.innerHTML = `
    <h2>Result: ${r.size} by ${r.size} map</h2>
    <div class="grid">
    ${row('Frames per second', r.fps.toFixed(1), 'average over the run')}
    ${row('Typical frame', `${r.typicalMs.toFixed(1)} ms`, 'half the frames were quicker')}
    ${row('Worst 1% of frames', `${r.worst1Ms.toFixed(1)} ms`)}
    ${row('Longest frame', `${r.maxMs.toFixed(1)} ms`)}
    ${row('Triangles', `${(r.triangles / 1000).toFixed(0)} k`, 'average per frame')}
    ${row('Draw calls', r.drawCalls, 'average per frame')}
    ${row('Drawing work', `${r.cpuMs.toFixed(2)} ms`, 'main-thread time per frame to prepare and send the drawing')}
    ${row('Chunk rebuilds', `${r.rebuilds}`, `${r.rebuildAvgMs.toFixed(2)} ms each`)}
    ${row('Resolution scale', `${Math.round(r.scale * 100)} %`, `canvas ${r.canvas}`)}
    </div>
    ${row('Graphics', `<span class="device">${r.device}</span>`)}
    <p class="line" id="line">${r.line}</p>
    <div class="buttons">
      <button type="button" id="copy">Copy result</button>
      <button type="button" data-size="160">Run the 160 map</button>
      <button type="button" data-size="512">Run the 512 map</button>
    </div>`;
  results.hidden = false;
  document.querySelector('.intro').hidden = true;
  status.hidden = true;
  for (const b of results.querySelectorAll('[data-size]')) {
    b.addEventListener('click', () => {
      const q = new URLSearchParams(location.search);
      q.set('size', b.dataset.size);
      location.search = q.toString();
    });
  }
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(r.line); $('copy').textContent = 'Copied'; } catch { /* select it instead */ }
    getSelection().selectAllChildren($('line'));
  });
}
