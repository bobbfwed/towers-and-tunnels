// The small on-screen pieces, in plain DOM so they stay sharp whatever the 3D resolution: a
// compass that turns with the camera (press it to turn north-up), the version in a corner, one
// line of help that fades, and a statistics panel (shown with ?debug=1, F3 or the corner button).

const STATS_EVERY_MS = 250; // the panel is rewritten a few times a second, not every frame

export function createHud(root, { cam, renderer, ticker = null, world = null, version, debug = false, touch = false, player = 0, bot = null }) {
  root.innerHTML = `
    <button class="panel compass" type="button" title="North up" aria-label="Turn the view north-up">
      <svg viewBox="-30 -30 60 60" aria-hidden="true">
        <circle r="26" class="ring"/>
        <g class="needle">
          <path d="M0 -21 L6 0 L0 3 L-6 0 Z" class="north"/>
          <path d="M0 21 L6 0 L0 -3 L-6 0 Z" class="south"/>
          <text y="-9" class="n">N</text>
        </g>
      </svg>
    </button>
    <button class="panel stats-toggle" type="button" title="Statistics (F3)" aria-label="Show statistics">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 16V9M8 16V4M13 16v-6M18 16V7" /></svg>
    </button>
    <pre class="panel stats" hidden></pre>
    <div class="panel help">${touch
      ? 'Tap: select · hold, then drag: box · double tap: same scroll · drag, pinch, twist: look'
      : 'Click: select · Shift-drag: box · double-click: same scroll · H G: halt, home · Space: pause · drag, wheel, right-drag: look · 1 2 3: underground'}</div>
    <div class="version">${version}</div>
    <div class="panel lost" hidden>
      <p>The picture stopped working: the browser took back the graphics card. Reload the page to carry on.</p>
      <button type="button">Reload</button>
    </div>`;

  const compass = root.querySelector('.compass');
  const needle = root.querySelector('.needle');
  const stats = root.querySelector('.stats');
  const toggle = root.querySelector('.stats-toggle');
  const help = root.querySelector('.help');
  const lost = root.querySelector('.lost');

  compass.addEventListener('click', () => {
    // The nearest heading equal to north, so the turn goes the short way round.
    cam.goal.turn = Math.round(cam.goal.turn / (2 * Math.PI)) * 2 * Math.PI;
  });
  const setStats = (on) => { stats.hidden = !on; toggle.classList.toggle('on', on); };
  setStats(debug);
  toggle.addEventListener('click', () => setStats(stats.hidden));
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F3') { e.preventDefault(); setStats(stats.hidden); }
  });
  lost.querySelector('button').addEventListener('click', () => location.reload());
  setTimeout(() => help.classList.add('faded'), 7000);

  let lastStats = 0, lastTurn = NaN;

  function update(now) {
    if (cam.turn !== lastTurn) {
      lastTurn = cam.turn;
      // North on the screen is the heading turned back.
      needle.setAttribute('transform', `rotate(${(-cam.turn * 180) / Math.PI})`);
    }
    if (stats.hidden || now - lastStats < STATS_EVERY_MS) return;
    lastStats = now;
    const s = renderer.stats;
    stats.textContent = [
      `fps         ${s.fps.toFixed(0)}`,
      `frame       ${s.frameMs.toFixed(1)} ms  (cpu ${s.cpuMs.toFixed(1)})`,
      `chunks      ${s.chunksDrawn} / ${s.chunks}`,
      `triangles   ${(s.triangles / 1000).toFixed(1)} k`,
      `draw calls  ${s.drawCalls}`,
      `resolution  ${(s.scale * 100).toFixed(0)} %  ${s.width}×${s.height}`,
      `rebuilds    ${s.rebuilds}  (${s.rebuilds ? (s.rebuildMs / s.rebuilds).toFixed(2) : '0'} ms each)`,
      // (Only the player's own workers are counted: the enemy's numbers are hidden by the fog.)
      ...(world ? [`workers     ${ownWorkers(world, player)} yours  (${s.figures} drawn, ${s.figureMs.toFixed(2)} ms)`] : []),
      `markers     ${s.markerQuads} quads  (${s.markerMs.toFixed(3)} ms)`,
      ...(ticker ? [`sim tick    ${ticker.stats.avgMs.toFixed(3)} ms  (worst ${ticker.stats.worstMs.toFixed(2)})`] : []),
      ...(bot && bot.thinks ? [`bot think   ${bot.avgMs.toFixed(3)} ms  (longest ${bot.maxMs.toFixed(2)}, ${bot.deferred} after the frame)`] : []),
      ...undergroundLines(renderer),
    ].join('\n');
  }

  return {
    update,
    showLost() { lost.hidden = false; },
  };
}

/** Player p's live workers (counted only while the statistics are shown). */
function ownWorkers(world, p) {
  const ws = world.workers;
  let n = 0;
  for (let i = 0; i < ws.count; i++) if (ws.state[i] !== 0 && ws.owner[i] === p) n++;
  return n;
}

/** Statistics lines for the underground views, once one has been used. */
function undergroundLines(renderer) {
  const u = renderer.underground;
  if (!u) return [];
  const s = u.stats;
  return [
    `cut face    ${s.cutQuads} quads, ${s.cutRebuilds} builds (last ${s.cutLastMs.toFixed(2)} ms)`,
    `x-ray       ${s.xrayQuads} quads, ${s.xrayRebuilds} chunk builds (${s.xrayRebuilds ? (s.xrayMs / s.xrayRebuilds).toFixed(2) : '0'} ms each)`,
  ];
}
