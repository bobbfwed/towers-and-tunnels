// NO LONGER RUNS (0.1.01): written for the old map, the old bot and the old rules; kept for reference.
// Use tools/plays/game.mjs instead.
// A whole short match to its end, by the page's own controls (milestone 5), for tools/drive.mjs:
//   MODE=win  node tools/drive.mjs tools/plays/match.mjs "http://127.0.0.1:5174/?seed=1"
//   MODE=lose node tools/drive.mjs tools/plays/match.mjs "http://127.0.0.1:5174/?seed=1"
// win: after five minutes of economy (wanted numbers set on the shelf), an assault party of
//   spearmen walks the road, fights the enemy's gate guards, breaks the enemy door, walks in and
//   stands guard by the keep: standing there 30 seconds with no enemy fighter left takes it.
//   (Jobs and rounds: hand weapons do nothing to the stone keep, so the party guards it instead of
//   striking it; Guard here holds its place for good, so that round never ends.)
// lose: the stand-in opponent only raids the door, so the player loses his own way: a catapult set
//   up outside his own gate and aimed back at his own keep (a player may do that; nothing in the
//   rules stops it) until the keep falls.
// Then the end panel: its words, "Look around" (closed, the camera still moves, orders refused),
// "New match" (another seed). Every action goes through the page: the editor, the shelf's Hand out,
// selecting, taps on the weapon and its buttons.

export default async function play(page) {
  const { js, shot, press, click, log, goto, url, sleep } = page;
  const mode = process.env.MODE || 'win';
  const run = (ticks, chunk = 10) => js(`(async () => { for (let k = 0; k < ${ticks} && !__tt.world.over; k += ${chunk}) { __tt.runTicks(${chunk}); await __tt.frames(1); } return __tt.world.tick; })()`);
  const stock = () => js('(() => { const s = __tt.world.stock; return { wood: s[0], stone: s[1], food: s[3] }; })()');
  const gate = await js('(() => { const c = __tt.world.castles[0]; return [c.gateX, c.gateY]; })()');
  await js('__tt.pause(true)');

  async function writeScroll(name, steps) {
    await press('.card-new');
    await press('.tpl-pop [data-k="-1"]'); // "New scroll": start from an empty list
    await js(`(() => { const e = __tt.editor; e.setName(${JSON.stringify(name)}); for (const s of ${JSON.stringify(steps)}) { const k = e.add(s[0]); for (let a = 0; a < 3; a++) if (s[1 + a]) e.setOption(0, k, a, s[1 + a]); if (s[4]) e.setLimit(0, k, s[4], s[5]); else if (e.model.lists[0][k][4]) e.setLimit(0, k, 0, 0); } })()`);
    await press('.ed-save');
    return js(`__tt.scrollId(${JSON.stringify(name)})`);
  }
  async function handOut(id, n) {
    await js(`(() => { const jobs = ['Woodcutter', 'Farmer', 'Stone miner']; const all = __tt.list().filter((w) => jobs.includes(w.scroll) && !w.under).sort((a, b) => Math.hypot(a.x - ${gate[0]}, a.y - ${gate[1]}) - Math.hypot(b.x - ${gate[0]}, b.y - ${gate[1]})); return __tt.select(all.slice(0, ${n}).map((w) => w.slot)); })()`);
    await js('__tt.frames(3)');
    const got = await js('__tt.selected.length');
    await press(`.card[data-id="${id}"] .hand`);
    await js('__tt.select([])');
    return got;
  }

  for (const [job, n] of [['Farmer', 4], ['Woodcutter', 3], ['Stone miner', 2]]) await js(`__tt.setWant(${JSON.stringify(job)}, ${n})`);
  await run(6000, 20);
  log(`After five minutes (tick ${await js('__tt.world.tick')}): ${await js('__tt.list().length')} workers, stock ${JSON.stringify(await stock())}`);

  if (mode === 'win') {
    const e = await js('(() => { const c = __tt.world.castles[1]; return [c.gateX, c.gateY, c.x, c.y]; })()');
    const along = e[0] - gate[0] - 1;
    const id = await writeScroll('Assault', [
      [15, 1, 0, 0, 1, 120],            // Make spear, 6 s (at the castle, where every round starts)
      [0, 2, 1, 0, 2, along],           // Move E along the road to the enemy door
      [16, 0, 0, 0, 1, 200],            // Fight, 10 s
      [18, 0, 0, 0, 0, 0],              // Attack door
      [0, 2, 0, 0, 2, 4],               // Move E 4 tiles: through the broken door
      [17, 0, 0, 0, 0, 0],              // Guard here, by the keep: holding it
    ]);
    const n = await handOut(id, 16);
    // Jobs and rounds: the assault is a job like any other. Wanting 20 on it, workers coming home
    // from the other jobs join it, and survivors go again, round after round.
    await js('__tt.setWant("Assault", 20)');
    log(`Assault: ${n} workers; enemy gate at ${e[0]},${e[1]}, keep ${e[2]},${e[3]}`);
    let shown = false;
    for (let k = 0; k < 120 && !(await js('!!__tt.world.over')); k++) {
      await run(100, 10);
      const st = await js(`(() => { const W = __tt.world, c1 = W.castles[1], pc = W.pieces, ws = W.workers; let a = 0, armed = 0; const xs = []; for (const w of __tt.list()) if (w.scroll === 'Assault') { a++; if (ws.weapon[w.slot]) armed++; xs.push(w.x); } return { t: W.tick, alive: a, armed, x: xs.length ? Math.round(xs.reduce((p, q) => p + q, 0) / xs.length) : -1, door: pc.state[c1.door] ? pc.health[c1.door] : 'broken', keep: pc.health[c1.keep], hold: c1.hold, lost: Array.from(__tt.endPanel.lost.slice(0, 2)) }; })()`);
      if (k % 3 === 0 || st.hold) log(`  ${JSON.stringify(st)}`);
      if (st.hold > 200 && !shown) {
        shown = true;
        await js(`__tt.setCamera({ x: ${e[2] + 0.5}, y: ${e[3] + 3}, distance: 34, turn: 0, tilt: 52 })`); await js('__tt.frames(8)');
        await shot('match-win-holding');
        log(`  castle line: ${await js('[...document.querySelectorAll(".cl-hold:not([hidden])")].map((b) => b.textContent.trim()).join(" / ")')}; messages: ${await js('__tt.castlePanels.messages.join(" / ")')}`);
      }
    }
  } else {
    // The own keep brought down. A catapult aimed back at it works (tried: 37 shots took it from
    // 2000 to 1670 health, about 9 a shot), but far too slowly for a short match; the ?dev=1 Blast
    // tool makes the same craters a shot makes, so it stands in for the bombardment here: taps
    // round the keep's foot until it falls.
    await js(`(() => { const W = __tt.world, c = W.castles[0], k = c.keep, pc = W.pieces; __tt.setCamera({ x: pc.x[k] + pc.sx[k] / 2, y: pc.y[k] + pc.sy[k] + 6, distance: 40, turn: 0, tilt: 50 }); })()`);
    await js('__tt.frames(6)');
    await press('.tools .blast');
    const pts = await js(`(() => { const W = __tt.world, c = W.castles[0], k = c.keep, pc = W.pieces, out = []; const P = new Float64Array(2); for (let dy = 0; dy < pc.sy[k]; dy += 2) for (let dx = 0; dx < pc.sx[k]; dx += 2) out.push([pc.x[k] + dx + 0.5, pc.y[k] + dy + 0.5, pc.z[k]]); return out; })()`);
    let taps = 0;
    for (const [x, y, z] of pts) {
      if (await js('!!__tt.world.over')) break;
      const sp = await js(`(() => { const c = __tt.camera, M = c.viewProj, r = document.getElementById('view').getBoundingClientRect(); const cx = M[0] * ${x} + M[4] * ${y} + M[8] * ${z} + M[12], cy = M[1] * ${x} + M[5] * ${y} + M[9] * ${z} + M[13], cw = M[3] * ${x} + M[7] * ${y} + M[11] * ${z} + M[15]; return [(cx / cw * 0.5 + 0.5) * r.width, (0.5 - cy / cw * 0.5) * r.height]; })()`);
      await click(sp[0], sp[1]);
      taps++;
      await js('(async () => { for (let k = 0; k < 6; k++) { __tt.runTicks(5); await __tt.frames(1); } })()');
      if (taps % 4 === 0) log(`  ${taps} taps: own keep ${await js('(() => { const W = __tt.world, k = W.castles[0].keep; return W.pieces.state[k] ? W.pieces.health[k] : "fallen"; })()')}`);
    }
    await press('.tools .blast');
    await run(200, 10);
    log(`  ${taps} taps in all`);
  }

  // The end.
  const over = await js('JSON.stringify(__tt.world.over)');
  log(`Match over: ${over} at tick ${await js('__tt.world.tick')}`);
  await js('__tt.frames(10)');
  const words = await js('document.querySelector(".end-panel") && !document.querySelector(".end-panel").hidden ? document.querySelector(".end-panel").textContent.replace(/\\s+/g, " ").trim() : "NO PANEL"');
  log(`End panel: ${words}`);
  await shot(`match-${mode}-end`);
  await press('.end-look');
  const before = await js('JSON.stringify([__tt.camera.goal.x, __tt.camera.goal.y])');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 400, button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 400, button: 'left', buttons: 1, clickCount: 1 });
  for (let k = 1; k <= 8; k++) { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700 + k * 15, y: 400 + k * 5, button: 'left', buttons: 1 }); await js('__tt.frames(1)'); }
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 820, y: 440, button: 'left', clickCount: 1 });
  await js('__tt.frames(3)');
  const after = await js('JSON.stringify([__tt.camera.goal.x, __tt.camera.goal.y])');
  const refused = await js('!__tt.issue({ t: "gate", p: 0, id: -1 })');
  log(`Look around: panel ${await js('__tt.endPanel.open') ? 'still open' : 'closed'}; camera ${before} -> ${after}; an order after the end refused: ${refused}`);
  await js('(async () => { for (let k = 0; k < 20; k++) { __tt.runTicks(10); await __tt.frames(1); } })()');
  log(`The world keeps running: tick ${await js('__tt.world.tick')}`);
  await js('__tt.endPanel.element.hidden = false');
  // (A plain click: the page goes away, so nothing is waited for on it.)
  const nb = await js('(() => { const r = document.querySelector(".end-new").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nb[0], y: nb[1], button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: nb[0], y: nb[1], button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: nb[0], y: nb[1], button: 'left', clickCount: 1 });
  await sleep(1500);
  for (let i = 0; i < 60; i++) { await sleep(250); try { if (await js('!!(window.__tt && __tt.ready)')) break; } catch { /* loading */ } }
  log(`New match: ${await js('location.search')}, tick ${await js('__tt.world.tick')}, over ${await js('JSON.stringify(__tt.world.over)')}`);
  void goto; void url;
}
