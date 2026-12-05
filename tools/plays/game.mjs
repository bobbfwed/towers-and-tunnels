// Whole matches against the bot, played through the page's own controls (the first playable
// version), for tools/drive.mjs:
//   MODE=idle node tools/drive.mjs tools/plays/game.mjs "http://127.0.0.1:5174/?seed=1" --gpu --out=.claude/shots/m8
//   MODE=bad  ...      (an economy, but no guards and nothing for defence)
//   MODE=win  ...      (an economy, then an armed party down the road: the known early attack)
//   add --touch for a phone held sideways (844 by 390): every press is then a tap.
// The page is opened without play=1: the start screen's "Play" is pressed first. Time is run
// ahead with the page's own fast-forward (__tt.runTicks, in small steps with a frame drawn after
// each), and every two game minutes the page runs in real time for a few seconds to measure the
// frame rate (frames slower than 20 ms, i.e. under 50 a second, and the longest run of them).
// Every game minute one line: workers, shares, stock, armed workers, door and keep of both sides,
// the bot's status, and what the fog lets the player see (the castle line's enemy keep, enemy
// workers in sight, any enemy dot on the minimap where none may be).
// Then the end panel: its words, "Look around", and "New match" (back to the start screen).
// Env: MAXMIN (game minutes before giving up; default 3 for idle, 32 otherwise), PLAN (win: 'rush').
// 0.1.01: idle gives a few orders (shares), then checks the Log panel and "Save match record": the
// record is replayed in Node by tools/replay.mjs and must reach the same checksum. The bot of 0.1.01
// defends and does not attack yet, so an idle match has no winner: the script does not wait for one.
// The win mode's plan used the old bot's road measure; it stops with a line saying so until the
// winning plan is rewritten for the new map and bot.

export default async function play(page) {
  const { js, shot, press, log, sleep, touch, W, H } = page;
  const mode = process.env.MODE || 'idle';
  const maxMin = Number(process.env.MAXMIN || (mode === 'idle' ? 3 : 32));
  const tag = `${mode}${touch ? '-phone' : ''}`;
  const MIN = 1200;
  const t0 = Date.now();

  // --- helpers in the page ---
  await js(`(() => {
    window.__play = {
      state() {
        const W = __tt.world, ws = W.workers, pc = W.pieces, R = W.stock.length / 8;
        const side = (p) => {
          let n = 0, armed = 0;
          for (let i = 0; i < ws.count; i++) if (ws.state[i] && ws.owner[i] === p) { n++; if (ws.weapon[i]) armed++; }
          const c = W.castles.find((k) => k.owner === p), hp = (s) => s >= 0 && pc.state[s] === 1 ? pc.health[s] : 0;
          const st = (r) => W.stock[p * R + r];
          return { n, armed, door: c ? hp(c.door) : 0, keep: c ? hp(c.keep) : 0, hold: c ? c.hold : 0, wood: st(0), stone: st(1), ore: st(2), food: st(3), iron: st(5) };
        };
        return { t: W.tick, over: W.over, me: side(0), bot: side(1), status: __tt.bot.status, refused: __tt.bot.refused,
          shares: __tt.scrolls.filter((s) => s.want >= 0 || s.followers).map((s) => s.name.replace(/ /g, '') + ':' + s.followers + '/' + (s.want < 0 ? '-' : s.want)).join(' ') };
      },
      fog() {
        const W = __tt.world, ws = W.workers;
        let enemy = 0, seen = 0, dots = 0;
        const mm = document.querySelector('.mm-map'), ctx = mm && mm.getContext('2d');
        const data = ctx && mm.width ? ctx.getImageData(0, 0, mm.width, mm.height).data : null;
        for (let i = 0; i < ws.count; i++) {
          if (!ws.state[i] || ws.owner[i] === 0) continue;
          enemy++;
          if (__tt.canSeeWorker(i)) { seen++; continue; }
          if (!data || __tt.minimap.folded) continue;
          // (A dot of an enemy in sight close by covers the same pixels: not a leak.)
          let near = false;
          for (let j = 0; j < ws.count && !near; j++) if (j !== i && ws.state[j] && ws.owner[j] !== 0 && Math.abs(ws.x[j] - ws.x[i]) <= 3 && Math.abs(ws.y[j] - ws.y[i]) <= 3 && __tt.canSeeWorker(j)) near = true;
          if (near) continue;
          // An enemy worker out of sight: no red dot on the minimap where it stands.
          const x = Math.floor((ws.x[i] + 0.5) / W.width * mm.width), y = Math.floor((ws.y[i] + 0.5) / W.height * mm.height);
          const o = (y * mm.width + x) * 4;
          if (data[o] > 170 && data[o + 1] < 110 && data[o + 2] < 110) dots++;
        }
        return { enemy, seen, minimapLeaks: dots, enemyKeep: __tt.castlePanels.enemyKeep, messages: __tt.castlePanels.messages.join(' / '),
          roster: (document.querySelector('.roster') && !document.querySelector('.roster').hidden) ? document.querySelector('.ro-sum').textContent : '' };
      },
      /** Real time for ms: frames, their rate, and the longest run of frames slower than 20 ms. */
      fps(ms) {
        return new Promise((resolve) => {
          const iv = []; let last = performance.now(); const end = last + ms;
          const step = (now) => { iv.push(now - last); last = now; if (now < end) requestAnimationFrame(step); else {
            let run = 0, longest = 0, slow = 0;
            for (const d of iv) { if (d > 20) { run += d; slow++; if (run > longest) longest = run; } else run = 0; }
            resolve({ frames: iv.length, fps: Math.round(iv.length / (ms / 1000) * 10) / 10, slow, longestSlowMs: Math.round(longest), worstMs: Math.round(Math.max(...iv)) });
          } };
          requestAnimationFrame(step);
        });
      },
    };
    return true;
  })()`);
  const state = () => js('__play.state()');
  const run = (ticks) => js(`(async () => { for (let k = 0; k < ${ticks} && !__tt.world.over; k += 20) { __tt.runTicks(20); await __tt.frames(1); } return __tt.world.tick; })()`);

  /** Sets job `name`'s share with the card's own minus and plus buttons. */
  async function share(name, n) {
    for (let k = 0; k < 40; k++) {
      const s = await js(`(() => { const s = __tt.scrolls.find((q) => q.name === ${JSON.stringify(name)}); return s ? [s.id, s.want] : null; })()`);
      if (!s || s[1] === n) return !!s;
      await press(`.card[data-id="${s[0]}"] .want-${s[1] < n ? 'plus' : 'minus'}`);
      await sleep(80);
    }
    return false;
  }
  /** "New scroll" from template `key` (its name on the menu), saved as it is. */
  async function fromTemplate(label) {
    await press('.card-new');
    const k = await js(`[...document.querySelectorAll('.tpl-pop button')].findIndex((b) => b.querySelector('b') && b.querySelector('b').textContent === ${JSON.stringify(label)})`);
    if (k < 0) throw new Error(`no template ${label}`);
    await press(`.tpl-pop button:nth-child(${k + 2})`); // (the menu's title is its first child)
    await press('.ed-save');
  }
  /** A new scroll from an empty list: steps put in with the editor's own functions, then Save. */
  async function writeScroll(name, steps) {
    await press('.card-new');
    await press('.tpl-pop [data-k="-1"]');
    await js(`(() => { const e = __tt.editor; e.setName(${JSON.stringify(name)}); for (const s of ${JSON.stringify(steps)}) { const k = e.add(s[0]); for (let a = 0; a < 3; a++) if (s[1 + a]) e.setOption(0, k, a, s[1 + a]); if (s[4]) e.setLimit(0, k, s[4], s[5]); else if (e.model.lists[0][k][4]) e.setLimit(0, k, 0, 0); } })()`);
    await press('.ed-save');
    return js(`__tt.scrollId(${JSON.stringify(name)})`);
  }

  // --- the start screen ---
  const start = await js('({ open: __tt.start.open, held: __tt.held, tick: __tt.world.tick, seed: __tt.seed })');
  log(`Start screen: ${JSON.stringify(start)}`);
  await shot(`game-${tag}-0-start`);
  await press('.start-play');
  await sleep(300);
  log(`After Play: held ${await js('__tt.held')}, start screen open ${await js('__tt.start.open')}`);

  const fpsLog = [];
  let lastMin = 0, launched = false, rushId = -1, shotFight = false, stopped = false, ordered = false;
  const line = async () => {
    const s = await state(), f = await js('__play.fog()');
    const m = (s.t / MIN).toFixed(0);
    log(`min ${m.padStart(2)} | me ${s.me.n}w ${s.me.armed}a W${s.me.wood} S${s.me.stone} F${s.me.food} I${s.me.iron} door ${s.me.door} keep ${s.me.keep}${s.me.hold ? ` HELD ${Math.round(s.me.hold / 20)}s` : ''}`
      + ` | bot ${s.bot.n}w ${s.bot.armed}a W${s.bot.wood} S${s.bot.stone} F${s.bot.food} door ${s.bot.door} keep ${s.bot.keep}${s.bot.hold ? ` HELD ${Math.round(s.bot.hold / 20)}s` : ''}`
      + ` | ${s.status} | shares ${s.shares} | fog: enemy keep "${f.enemyKeep}", enemy in sight ${f.seen}/${f.enemy}, minimap leaks ${f.minimapLeaks}${f.messages ? `, messages "${f.messages}"` : ''}`);
    return s;
  };

  // --- the player's plan ---
  async function decide(t) {
    if (mode === 'idle') {
      // A few orders through the cards, so the record holds the player's commands too.
      if (!ordered) { ordered = true; await share('Farmer', 2); await share('Woodcutter', 1); await share('Stone miner', 1); }
      return;
    }
    const n = await js('__tt.list().length');
    if (t < 6.5 * MIN || mode === 'bad') {
      // The economy: food first, then wood and stone; a little iron.
      const free = n;
      const f = Math.max(2, Math.round(free * 0.45)), w = Math.max(1, Math.round(free * 0.2));
      const st = Math.max(1, free - f - w);
      await share('Farmer', f); await share('Woodcutter', w);
      await share('Stone miner', st);
      if (n >= 10) await share('Iron miner', 1);
      return;
    }
    if (mode !== 'win') return;
    if (!launched) {
      // (0.1.01: the bot was rewritten and no longer measures the road; the winning plan below waits
      // for its rewrite for the new map and bot.)
      const hasPlan = await js(`(async () => { const b = await import('/src/bots/bot.js'); const p = b.createBot(0, { world: __tt.world }).plan; return !!(p && p.legs); })()`);
      if (!hasPlan) { log('  The winning plan is being rewritten for the new map and bot: the win mode stops here.'); stopped = true; return; }
      // The armed party: spears, the road to a few tiles short of the enemy's gate guards, a fight
      // there all together, the rest of the road, the door, in to the keep, and wait there. The
      // road's legs are measured as the bot measures them (a person finds them with the preview).
      const plan = await js(`(async () => { const b = await import('/src/bots/bot.js'); const p = b.createBot(0, { world: __tt.world }).plan; return { legs: p.legs, legPath: p.legPath, roadTiles: p.roadTiles, enemyIn: p.enemyIn }; })()`);
      const stopShort = 11;
      const roadMoves = (from, to, path) => { const out = []; let k = 0; for (const [d, len] of plan.legs) { const a = Math.max(from, k), b = Math.min(to, k + len); if (b > a) out.push([0, d, path, 0, 2, b - a]); k += len; } return out; };
      rushId = await writeScroll('Assault', [
        [15, 1, 0, 0, 1, 60],                         // Make weapon: spear, 3 s
        ...roadMoves(0, plan.roadTiles - stopShort, plan.legPath),
        [16, 0, 0, 0, 1, 300],                        // Fight, 15 s
        ...roadMoves(plan.roadTiles - stopShort, plan.roadTiles, 1),
        [18, 0, 0, 0, 1, 400],                        // Attack door, 20 s
        [0, plan.enemyIn, 0, 0, 2, 5],                // in through the broken door
        [2, 0, 0, 0, 1, 36000],                       // Wait there (holding the keep)
      ]);
      // Everybody but three farmers: selected by job (the card counts), handed the Assault.
      await js(`(() => { const all = __tt.list().filter((w) => w.scroll !== 'Assault'); const keep = all.filter((w) => w.scroll === 'Farmer').slice(0, 3).map((w) => w.slot); return __tt.select(all.filter((w) => !keep.includes(w.slot)).map((w) => w.slot)); })()`);
      await js('__tt.frames(3)');
      const sel = await js('__tt.selected.length');
      await press(`.card[data-id="${rushId}"] .hand`);
      await js('__tt.select([])'); await js('__tt.frames(3)'); // (the share controls show again once nobody is selected)
      // New workers go after them: the Assault's share is far above the others'.
      await share('Woodcutter', 0); await share('Stone miner', 0); await share('Iron miner', 0);
      await share('Farmer', 1); await share('Assault', 12);
      launched = true;
      log(`  min ${(t / MIN).toFixed(1)}: Assault written (${plan.roadTiles} tiles of road), handed to ${sel} workers; shares Farmer 1, Assault 12`);
    }
  }

  // --- the match ---
  while (true) {
    const s = await state();
    if (s.over || s.t >= maxMin * MIN) break;
    const m = Math.floor(s.t / MIN);
    await decide(s.t);
    if (stopped) break;
    if (m > lastMin) { lastMin = m; await line(); }
    if (m % 2 === 0 && !fpsLog.some((x) => x.m === m)) {
      const f = await js('__play.fps(3000)');
      fpsLog.push({ m, ...f });
    }
    // A picture of the fight when the party reaches the enemy door (or the bot's reaches ours).
    if (!shotFight && s.t > 8 * MIN) {
      const fight = await js(`(() => { const ws = __tt.world.workers; let f = 0; for (let i = 0; i < ws.count; i++) if (ws.state[i] && ws.fight[i] && __tt.canSeeWorker(i)) f++; return f; })()`);
      if (fight >= 3) {
        shotFight = true;
        await js(`(() => { const ws = __tt.world.workers; for (let i = 0; i < ws.count; i++) if (ws.state[i] && ws.fight[i] && ws.owner[i] === 1 && __tt.canSeeWorker(i)) { __tt.setCamera({ x: ws.x[i] + 0.5, y: ws.y[i] + 4, distance: 30, tilt: 50 }); break; } })()`);
        await js('__tt.frames(10)');
        const f = await js('__play.fps(2000)');
        fpsLog.push({ m: `fight ${m}`, ...f });
        await shot(`game-${tag}-fight`);
      }
    }
    await run(mode === 'idle' ? 600 : 200);
  }
  const end = await line();
  // The Log panel and the match record (0.1.01).
  await js('__tt.logPanel.setOpen(true)'); await sleep(500);
  const logLines = await js('__tt.logPanel.shown.length'), troubles = await js('__tt.logBook.lines.filter((l) => l.trouble).length');
  log(`Log: ${logLines} lines shown, ${troubles} troubles; newest: ${JSON.stringify(await js('__tt.logPanel.shown.slice(0, 3)'))}`);
  await shot(`game-${tag}-log`);
  await js('__tt.logPanel.setOpen(false)');
  const rec = await js('JSON.parse(JSON.stringify(__tt.matchRecord()))');
  const { replayRecord } = await import('../replay.mjs');
  const rr = replayRecord(rec);
  log(`Match record: ${rec.commands.length} commands, tick ${rec.ticks}, checksum ${rec.checksum}; replayed in Node: ${rr.checksum} (${rr.matches ? 'THE SAME' : 'DIFFERENT'})`);
  log(`Match over: ${JSON.stringify(end.over)} at ${(end.t / MIN).toFixed(1)} min; bot commands refused ${end.refused}`);
  log(`Frame rate (real-time windows): ${fpsLog.map((f) => `${f.m}: ${f.fps} fps, ${f.slow} slow, longest slow run ${f.longestSlowMs} ms, worst ${f.worstMs} ms`).join(' | ')}`);
  await js('__tt.frames(10)');
  const words = await js('document.querySelector(".end-panel") && !document.querySelector(".end-panel").hidden ? document.querySelector(".end-panel").textContent.replace(/\\s+/g, " ").trim() : "NO PANEL"');
  log(`End panel: ${words}`);
  await shot(`game-${tag}-end`);
  if (words === 'NO PANEL') { log(`(${((Date.now() - t0) / 60000).toFixed(1)} min of wall time)`); return; }
  await press('.end-look');
  const before = await js('JSON.stringify([__tt.camera.goal.x.toFixed(1), __tt.camera.goal.y.toFixed(1)])');
  if (touch) {
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: W * 0.4, y: H * 0.45, id: 0, radiusX: 4, radiusY: 4, force: 1 }] });
    for (let k = 1; k <= 8; k++) { await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: W * 0.4 + k * 12, y: H * 0.45 + k * 4, id: 0, radiusX: 4, radiusY: 4, force: 1 }] }); await js('__tt.frames(1)'); }
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: W * 0.4, y: H * 0.45, button: 'none' });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: W * 0.4, y: H * 0.45, button: 'left', buttons: 1, clickCount: 1 });
    for (let k = 1; k <= 8; k++) { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: W * 0.4 + k * 15, y: H * 0.45 + k * 5, button: 'left', buttons: 1 }); await js('__tt.frames(1)'); }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: W * 0.4 + 120, y: H * 0.45 + 40, button: 'left', clickCount: 1 });
  }
  await js('__tt.frames(3)');
  const after = await js('JSON.stringify([__tt.camera.goal.x.toFixed(1), __tt.camera.goal.y.toFixed(1)])');
  log(`Look around: panel ${await js('__tt.endPanel.open') ? 'still open' : 'closed'}; camera ${before} -> ${after}; an order after the end refused: ${await js('!__tt.issue({ t: "gate", p: 0, id: -1 })')}`);
  await js('__tt.endPanel.element.hidden = false; window.__oldPage = 1'); await js('__tt.frames(3)');
  const nb = await js('(() => { const r = document.querySelector(".end-new").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()');
  if (touch) {
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: nb[0], y: nb[1], id: 0, radiusX: 4, radiusY: 4, force: 1 }] });
    await sleep(40);
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nb[0], y: nb[1], button: 'none' });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: nb[0], y: nb[1], button: 'left', buttons: 1, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: nb[0], y: nb[1], button: 'left', clickCount: 1 });
  }
  for (let i = 0; i < 80; i++) { await sleep(250); try { if (await js('!window.__oldPage && !!(window.__tt && __tt.ready)')) break; } catch { /* loading */ } }
  log(`New match: ${JSON.stringify(await js('({ search: location.search, start: __tt.start.open, held: __tt.held, tick: __tt.world.tick, over: __tt.world.over, seed: __tt.seed })'))}`);
  log(`(${((Date.now() - t0) / 60000).toFixed(1)} min of wall time)`);
}
