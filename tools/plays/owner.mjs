// The owner's example played through the page's own controls (jobs and rounds, PLAN section 2),
// for tools/drive.mjs:
//   node tools/drive.mjs tools/plays/owner.mjs "http://127.0.0.1:5174/?seed=1" --out=.claude/shots/m5c
// "You start off with only a few workers (5 or so). You instruct each to be a miner or a farmer or
// a woodchopper or whatever. [...] Example: I choose move NE for 4 seconds, then N for 6 seconds,
// then follow the path for 8 seconds. Then E for 3 seconds. Collect wood until full. Return to base
// and unload [...]. Since they are a woodcutter, once back at the castle, they will automatically
// repeat this full sequence."
// 1. A new job "Woodchopper" is written in the editor in that style: four timed Moves (one of them
//    "keep going, follow path"), then Collect wood. The Moves are got right with the preview of the
//    round: a few timings are tried, and the one whose round comes home with wood soonest is kept.
// 2. It is handed to two of the workers waiting at the castle (the waiting line, then the card's
//    Hand out).
// 3. Wanted numbers make new workers farmers and woodchoppers.
// 4. After three minutes the numbers change: woodchoppers become stone miners as they come home.
// Every minute for six minutes: the jobs, who walks home, the stock. Pictures on the way.

export default async function play(page) {
  const { js, shot, press, log, sleep } = page;
  const run = (ticks, chunk = 10) => js(`(async () => { for (let k = 0; k < ${ticks}; k += ${chunk}) { __tt.runTicks(${chunk}); await __tt.frames(1); } return __tt.world.tick; })()`);
  const stock = () => js('(() => { const s = __tt.world.stock; return { wood: s[0], stone: s[1], food: s[3] }; })()');
  const jobs = () => js(`(() => { const m = {}; for (const w of __tt.list()) { const k = w.idle ? 'waiting' : (w.scroll || 'none'); m[k] = (m[k] || 0) + 1; } return m; })()`);
  const wants = () => js('Object.fromEntries(__tt.scrolls.filter((s) => s.want >= 0).map((s) => [s.name, s.want]))');
  const home = () => js('(() => { const ws = __tt.world.workers; let n = 0; for (const w of __tt.list()) { const why = ws.homeWhy[w.slot]; if (why && why !== 7) n++; } return n; })()');
  await js('__tt.pause(true)');
  const c = await js('(() => { const c = __tt.world.castles[0]; return { x: c.gateX, y: c.gateY, kx: c.x, ky: c.y }; })()');
  log(`Start: ${await js('__tt.list().length')} workers: ${JSON.stringify(await jobs())}; door label "${await js('__tt.doorLabel')}"; stock ${JSON.stringify(await stock())}`);
  await js(`__tt.setCamera({ x: ${c.x + 7}, y: ${c.y - 1}, distance: 34, turn: 0, tilt: 52 })`); await js('__tt.frames(10)');
  await shot('owner-0-start');

  // --- 1. The job, written in the editor, the Moves got right with the preview ---
  await press('.card-new');
  await press('.tpl-pop [data-k="-1"]'); // "Empty"
  await js('__tt.editor.setName("Woodchopper")');
  // NE, N, keep going with "follow path", E; then Collect wood. Directions as the compass shows them.
  const NE = 1, N = 0, E = 2, KEEP = 8;
  const write = async (t) => js(`(async () => {
    const e = __tt.editor;
    while (e.model.lists[0].length) e.remove(0, 0);
    const moves = [[${NE}, 0, ${t[0]}], [${N}, 0, ${t[1]}], [${KEEP}, 1, ${t[2]}], [${E}, 0, ${t[3]}]];
    for (const [d, path, s] of moves) { const k = e.add(0); e.setOption(0, k, 0, d); if (path) e.setOption(0, k, 1, 1); e.setLimit(0, k, 1, Math.round(s * 20)); }
    const k = e.add(3); e.setOption(0, k, 0, 0);
    for (let n = 0; n < 400 && (e.previewPending || !e.preview); n++) await __tt.frames(1);
    const r = e.preview;
    return r ? { end: r.end, carried: r.carried, res: r.carriedRes, ticks: r.ticks, out: r.outTiles, home: r.homeTiles } : null;
  })()`);
  // The owner's own numbers first (4, 6, 8, 3 s), then shorter ones: this map is small and dense.
  const tries = [[4, 6, 8, 3], [2, 3, 4, 1], [1, 2, 4, 1], [1, 3, 3, 0.5], [1.5, 2, 3, 1], [1, 1, 4, 1]];
  let best = null;
  for (const t of tries) {
    const r = await write(t);
    log(`   preview of NE ${t[0]} s, N ${t[1]} s, keep going (path) ${t[2]} s, E ${t[3]} s, Collect wood: ${JSON.stringify(r)}`);
    // The first that comes home with a full load of wood is kept (closest to the owner's numbers).
    if (!best && r && r.end === 'home' && r.carried === 5 && r.res === 0) best = { t, r };
  }
  if (!best) { log('   no timing came home with wood'); best = { t: tries[1] }; }
  await write(best.t);
  log(`1. Woodchopper: ${await js('__tt.editor.model.lists[0].map((s) => s.join(",")).join(" ; ")')}`);
  log(`   in words: ${await js('[...document.querySelectorAll(".ed-list.main .row")].map((r) => r.querySelector(".dname").textContent + " " + [...r.querySelectorAll(".chip")].map((c) => c.textContent.trim()).join(" ")).join(" | ")')}`);
  log(`   the preview says: ${await js('document.querySelector(".ed-preview-note").textContent')}`);
  await js(`__tt.setCamera({ x: ${c.x + 8}, y: ${c.y - 8}, distance: 40, turn: 0, tilt: 55 })`); await js('__tt.frames(20)');
  await shot('owner-1-editor-preview');
  await press('.ed-save');
  const woodId = await js('__tt.scrollId("Woodchopper")');

  // --- 2. Handed to two waiting workers ---
  await press('.shelf-waiting');
  const waitingSel = await js('__tt.selected.length');
  await js('__tt.select(__tt.selected.slice(0, 2))'); await js('__tt.frames(3)');
  await press(`.card[data-id="${woodId}"] .hand`);
  await js('__tt.select([])');
  log(`2. The waiting line selected ${waitingSel}; two of them were handed "Woodchopper": ${JSON.stringify(await jobs())}`);

  // --- 3. Wanted numbers: new workers become farmers and woodchoppers ---
  const farmerId = await js('__tt.scrollId("Farmer")');
  const stoneId = await js('__tt.scrollId("Stone miner")');
  const plus = async (id, n) => { for (let k = 0; k < n; k++) await press(`.card[data-id="${id}"] .want-plus`); };
  const minus = async (id, n) => { for (let k = 0; k < n; k++) await press(`.card[data-id="${id}"] .want-minus`); };
  await plus(farmerId, 2);   // not managed -> 1 (its one farmer) -> 2 ... then 3
  await plus(farmerId, 1);
  await plus(woodId, 3);     // not managed -> 2 (its two) -> 3 -> 4
  log(`3. Wanted: ${JSON.stringify(await wants())}; help shown: ${await js('__tt.shelf.helpShown')}`);
  await js('__tt.frames(10)');
  await shot('owner-2-shelf-wanted');

  // --- 4. Six minutes, the numbers changed after three ---
  const minute = 60 * 20;
  let prevJobs = await jobs();
  for (let m = 1; m <= 6; m++) {
    await run(minute, 20);
    const j = await jobs();
    log(`   minute ${m}: ${await js('__tt.list().length')} workers ${JSON.stringify(j)}; walking home ${await home()}; stock ${JSON.stringify(await stock())}; wanted ${JSON.stringify(await wants())}`);
    if (m === 2) {
      await js(`__tt.setCamera({ x: ${c.x + 8}, y: ${c.y - 6}, distance: 36, turn: 0, tilt: 52 })`);
      await js('__tt.selectWhere((w) => w.scroll === "Woodchopper" && __tt.world.workers.homeWhy[w.slot] === 1, 1)');
      await js('__tt.frames(10)');
      await shot('owner-3-walking-home');
      await js('__tt.select([])');
    }
    if (m === 3) {
      // Woodchoppers become stone miners: the woodchoppers want one, the stone miners four.
      const before = (await wants()).Woodchopper;
      await minus(woodId, before - 1);
      await plus(stoneId, 5); // not managed -> its count (at least 1) -> ... up to 4 or more
      const sw = (await wants())['Stone miner'];
      if (sw > 4) await minus(stoneId, sw - 4);
      log(`   at three minutes the wanted numbers change to ${JSON.stringify(await wants())}`);
      prevJobs = await jobs();
      // Watch them switch as they come home: 20 seconds in 5-second steps.
      for (let k = 0; k < 4; k++) {
        await run(100, 10);
        log(`     +${(k + 1) * 5} s: ${JSON.stringify(await jobs())}`);
      }
      await js('__tt.frames(10)');
      await shot('owner-4-switching');
    }
    prevJobs = j;
  }
  void prevJobs; void sleep;
  await press('.shelf-roster'); await js('__tt.frames(10)');
  log(`Roster: ${await js('document.querySelector(".roster").textContent.replace(/\\s+/g, " ").slice(0, 900)')}`);
  await shot('owner-5-roster');
  await press('.ro-close');
}
