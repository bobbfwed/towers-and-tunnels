// NO LONGER RUNS (0.1.01): written for the old map, the old bot and the old rules; kept for reference.
// Use tools/plays/game.mjs instead.
// The siege played through (milestone 5 brief, part 7), for tools/drive.mjs:
//   node tools/drive.mjs tools/plays/siege.mjs "http://127.0.0.1:5174/?seed=1"
// Player 0 arms six workers and posts them as guards; has a catapult assembled beside the road
// east of the ravine; gives it a crew (the weapon line's "Crew's scroll"), which makes and brings
// the shot; sends a runner with orders; watches the shots land and corrects the orders with new
// runners, reading only what the page shows: the orders it sent and where each shot landed.
// Every action is the page's own: the editor's actions, the shelf's Hand out and wanted numbers,
// selecting workers, clicks on the weapon and its buttons. The clock is run forward a few ticks a
// frame. Jobs and rounds (PLAN section 2): every job repeats by itself, so the builders get another
// job once the catapult stands, and an old runner is sent back to waiting before a new one goes
// (a runner carries the same orders every round).

export default async function play(page) {
  const { js, shot, press, click, log } = page;
  const run = (ticks, chunk = 5) => js(`(async () => { for (let k = 0; k < ${ticks}; k += ${chunk}) { __tt.runTicks(${chunk}); await __tt.frames(1); } return __tt.world.tick; })()`);
  const say = async () => js('__tt.castlePanels.messages.join(" / ")');
  const stock = () => js('(() => { const R = 8, s = __tt.world.stock; return { wood: s[0], stone: s[1], shot: s[6] }; })()');
  await js('__tt.pause(true)');
  const gate = await js('(() => { const c = __tt.world.castles[0]; return [c.gateX, c.gateY]; })()');

  /** Writes a scroll in the editor: name, steps [[d, a, b, c, limitKind, limit]...]; saves it. Returns its id. */
  async function writeScroll(name, steps) {
    await press('.card-new');
    await press('.tpl-pop [data-k="-1"]'); // "New scroll": start from an empty list
    await js(`(() => { const e = __tt.editor; e.setName(${JSON.stringify(name)}); for (const s of ${JSON.stringify(steps)}) { const k = e.add(s[0]); for (let a = 0; a < 3; a++) if (s[1 + a]) e.setOption(0, k, a, s[1 + a]); if (s[4]) e.setLimit(0, k, s[4], s[5]); else if (e.model.lists[0][k][4]) e.setLimit(0, k, 0, 0); } })()`);
    await press('.ed-save');
    return js(`__tt.scrollId(${JSON.stringify(name)})`);
  }
  /** Selects the n workers nearest the gate (as a box drawn round them would) and hands scroll `id` out with its card's button. */
  async function handOut(id, n) {
    // Workers on the everyday jobs only (not guards, builders, crews or runners), nearest the door.
    await js(`(() => { const jobs = ['Woodcutter', 'Farmer', 'Stone miner']; const all = __tt.list().filter((w) => jobs.includes(w.scroll) && !w.under).sort((a, b) => Math.hypot(a.x - ${gate[0]}, a.y - ${gate[1]}) - Math.hypot(b.x - ${gate[0]}, b.y - ${gate[1]})); return __tt.select(all.slice(0, ${n}).map((w) => w.slot)); })()`);
    await js('__tt.frames(3)');
    const got = await js('__tt.selected.length');
    if (got < n) log(`   (only ${got} of ${n} workers to hand it to; jobs now: ${await js('JSON.stringify(__tt.list().reduce((m, w) => { m[w.scroll] = (m[w.scroll] || 0) + 1; return m; }, {}))')})`);
    await press(`.card[data-id="${id}"] .hand`);
    await js('__tt.select([])');
  }

  // 0. The castle grows for five minutes first: wanted numbers on the shelf put the waiting workers
  //    and every new one to work (workers cost food: the farmers must stay on).
  for (const [job, n] of [['Farmer', 3], ['Woodcutter', 3], ['Stone miner', 2]]) await js(`__tt.setWant(${JSON.stringify(job)}, ${n})`);
  await run(6000, 20);
  log(`0. After five minutes: ${await js('__tt.list().length')} workers, stock ${JSON.stringify(await stock())}`);

  // 1. Six guards: a spear each, three tiles out of the gate, Guard here.
  let s0 = await stock();
  const guards = await writeScroll('Guards', [[15, 1, 0, 0, 0, 0], [0, 2, 0, 0, 2, 3], [17, 0, 0, 0, 0, 0]]);
  await handOut(guards, 6);
  await run(400);
  const armed = await js('__tt.list().filter((w) => __tt.world.workers.weapon[w.slot] > 0).length');
  log(`1. Guards: ${armed} of 6 hold a spear (stock before ${JSON.stringify(s0)}, now ${JSON.stringify(await stock())})`);
  await js(`__tt.setCamera({ x: ${gate[0] + 4}, y: ${gate[1] + 2}, distance: 20, turn: 10, tilt: 42 })`); await js('__tt.frames(6)');
  await shot('play-1-guards');

  // 2. The catapult: 30 wood. Wait for the wood.
  for (let k = 0; k < 40 && (await stock()).wood < 32; k++) await run(200, 10);
  log(`2. Stock for the catapult at tick ${await js('__tt.world.tick')}: ${JSON.stringify(await stock())}`);
  // A round: wood from the castle, along the road, beside it, Assemble; then home and again.
  const builders = await writeScroll('Catapult builders', [
    [5, 0, 0, 0, 0, 0],               // Take wood (every round starts at the castle)
    [0, 2, 1, 0, 2, 40],              // Move E along the road, 40 tiles
    [0, 0, 0, 0, 2, 3],               // Move N 3 tiles: beside the road, not on it
    [19, 0, 0, 0, 0, 0],              // Assemble catapult
  ]);
  await handOut(builders, 3);
  let ready = false;
  for (let k = 0; k < 60 && !ready; k++) {
    await run(100, 10); ready = await js('__tt.siege.list.some((e) => e.ready)');
    if (k % 5 === 0) log(`   t${await js('__tt.world.tick')}: builders ${await js(`JSON.stringify(__tt.list().filter((w) => w.scroll === 'Catapult builders').map((w) => [w.x, w.y, w.z, w.step, w.stuck ? 'STUCK' : '', w.load, w.loadRes]))`)} sites ${await js('JSON.stringify(__tt.siege.list.map((e) => [e.x, e.y, e.ready, Array.from(e.got).join(",")]))')}`);
  }
  const eng = await js('__tt.siege.list[0] && { slot: __tt.siege.list[0].slot, x: __tt.siege.list[0].x, y: __tt.siege.list[0].y, ready: __tt.siege.list[0].ready }');
  log(`   catapult ${JSON.stringify(eng)} at tick ${await js('__tt.world.tick')}; messages: ${await say()}`);
  if (!ready) { log('   the catapult was not finished'); return; }
  // The builders' job would go on for ever: they become woodcutters (their card's count selects
  // them, the Woodcutter card's Hand out gives it; they walk home first).
  await js('__tt.shelf.selectFollowers(__tt.scrollId("Catapult builders"), false)'); await js('__tt.frames(3)');
  await press(`.card[data-id="${await js('__tt.scrollId("Woodcutter")')}"] .hand`);
  await js('__tt.select([])');

  // 3. Its crew: the weapon's line, "Crew's scroll", saved and handed to two workers.
  await js(`__tt.setCamera({ x: ${eng.x + 0.5}, y: ${eng.y + 2}, distance: 24, turn: 0, tilt: 45 })`); await js('__tt.frames(6)');
  const p = await js(`__tt.engineScreen(${eng.slot})`);
  await click(p[0], p[1]);
  log(`3. Tapped the weapon: "${await js('__tt.siege.lineText')}"`);
  await shot('play-2-catapult-selected');
  await press('.en-crew-btn');
  const crewName = await js('__tt.editor.model.name');
  log(`   crew's scroll "${crewName}": ${await js('__tt.editor.model.lists[0].map((s) => s.join(",")).join(" ; ")')}`);
  await press('.ed-save');
  const crewId = await js(`__tt.scrollId(${JSON.stringify(crewName)})`);
  await handOut(crewId, 2);

  // 4. A runner with the first orders: toward the middle of the enemy keep, by compass and the
  //    kind's range (what the player can work out; the weapon's own strength is unknown).
  const keep = await js('(() => { const W = __tt.world, k = W.castles[1].keep, pc = W.pieces; return [pc.x[k] + pc.sx[k] / 2, pc.y[k] + pc.sy[k] / 2]; })()');
  const plan = (tx, ty) => {
    const dx = tx - (eng.x + 0.5), dy = ty - (eng.y + 0.5);
    let a = Math.atan2(dx, -dy) * 180 / Math.PI; if (a < 0) a += 360;
    const dir = Math.round(a / 45) % 8, deg = Math.max(-22, Math.min(22, Math.round(a - dir * 45 > 180 ? a - dir * 45 - 360 : a - dir * 45)));
    const strength = Math.max(1, Math.min(100, Math.round((Math.hypot(dx, dy) - 10) / 30 * 100)));
    return { dir, deg, strength, dist: Math.hypot(dx, dy) };
  };
  let order = plan(keep[0], keep[1]);
  const sendRunner = async (o, n) => {
    await js(`__tt.selectEngine(${eng.slot})`); await js('__tt.frames(3)');
    // The runner before carries its orders every round: back to waiting first.
    if (n > 1 && await js('!document.querySelector(".en-back").hidden')) { await press('.en-back'); log(`   the old runner sent back to waiting`); }
    await press('.en-runner');
    await js(`(() => { const e = __tt.editor, k = e.model.lists[0].findIndex((s) => s[0] === 22); e.setOption(0, k, 0, ${o.dir}); e.setOption(0, k, 1, ${o.deg}); e.setOption(0, k, 2, ${o.strength}); e.setName('Runner ${n}'); })()`);
    if (n === 1) { await js('__tt.frames(10)'); await shot('play-3-runner-orders'); }
    await press('.ed-save');
    await handOut(await js(`__tt.scrollId('Runner ${n}')`), 1);
  };
  log(`4. Keep middle at ${keep.map((v) => v.toFixed(1))}; first orders ${JSON.stringify(order)}`);
  await sendRunner(order, 1);

  // 5. Shots: wait for each landing; read it from the line (and the ring's tile), correct twice.
  let lastTick = -1, shotN = 0, runner = 1;
  const underOrders = [];
  const hits = [];
  for (let k = 0; k < 600 && shotN < 12; k++) {
    await run(20, 5);
    if (k % 25 === 0 && shotN === 0) log(`   t${await js('__tt.world.tick')}: crew ${await js(`JSON.stringify(__tt.list().filter((w) => /^Crew|^Runner/.test(w.scroll || '')).map((w) => [w.scroll.slice(0, 6), w.x, w.y, w.z, w.step, w.stuck ? 'STUCK' : '', w.load, w.loadRes, __tt.world.workers.crewOf[w.slot]]))`)} weapon ${await js(`JSON.stringify(__tt.siege.list.map((e) => [e.dir, e.degrees, e.strength, e.crew, e.shot, e.firePots]))`)} stock ${JSON.stringify(await stock())}`);
    const e = await js(`__tt.siege.list.find((r) => r.slot === ${eng.slot})`);
    if (!e) { log('   the catapult is gone'); break; }
    if (e.lastTick !== lastTick && e.lastTick >= 0) {
      lastTick = e.lastTick; shotN++;
      await js(`__tt.selectEngine(${eng.slot})`); await js('__tt.frames(3)');
      const words = await js('__tt.siege.lineText');
      const struck = await js(`(() => { const W = __tt.world, pc = W.pieces; let n = 0; for (let k = 0; k < pc.count; k++) if (pc.state[k] && pc.owner[k] === 1 && pc.health[k] < pc.full[k]) n++; return n; })()`);
      const piece = await js(`(() => { const { pieceAtCell } = window.__pieceAt || {}; const W = __tt.world, i = (${e.lastY} * W.width + ${e.lastX}); return W.castles[1] && Math.abs(${e.lastX} - W.castles[1].x) <= 8 && Math.abs(${e.lastY} - W.castles[1].y) <= 8; })()`);
      const orders = `${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][e.dir]} ${e.degrees}° str ${e.strength}`;
      const off = [e.lastX + 0.5 - keep[0], e.lastY + 0.5 - keep[1]];
      hits.push({ n: shotN, orders, at: [e.lastX, e.lastY, e.lastZ], castle: piece, off });
      log(`   shot ${shotN} (tick ${e.lastTick}), orders ${orders}: landed at ${e.lastX},${e.lastY} level ${e.lastZ}, ${piece ? 'within the enemy castle' : 'outside the castle'} (enemy pieces damaged so far: ${struck}); from the keep's middle ${off.map((v) => v.toFixed(1))}; line: ${words.match(/Last shot.*?ago|Last shot.*?now/)?.[0] || words}`);
      if (shotN === 1) { await js(`__tt.setCamera({ x: ${(eng.x + e.lastX) / 2}, y: ${(eng.y + e.lastY) / 2 + 4}, distance: 50, turn: 0, tilt: 55 })`); await js('__tt.frames(8)'); await shot('play-4-first-shot'); }
      // Correct once two shots have flown under the latest orders (a runner takes a while to walk
      // there). A shot stopped by the front wall says nothing about the range: the furthest of the
      // two is used, aimed back by how far it fell from where the orders pointed.
      const now = e.dir === order.dir && e.degrees === order.deg && e.strength === order.strength;
      if (now) underOrders.push({ x: e.lastX + 0.5, y: e.lastY + 0.5 });
      if (now && underOrders.length >= 2 && runner < 3) {
        const far = underOrders.reduce((m, h) => (Math.hypot(h.x - eng.x, h.y - eng.y) > Math.hypot(m.x - eng.x, m.y - eng.y) ? h : m));
        const reach = 10 + 30 * order.strength / 100, a = ((order.dir * 45 + order.deg) * Math.PI) / 180;
        const aimedAt = { x: eng.x + 0.5 + Math.sin(a) * reach, y: eng.y + 0.5 - Math.cos(a) * reach };
        const missX = far.x - aimedAt.x, missY = far.y - aimedAt.y;
        order = plan(keep[0] - missX, keep[1] - missY);
        runner++;
        underOrders.length = 0;
        log(`   correction ${runner - 1}: the furthest shot under these orders fell ${missX.toFixed(1)}, ${missY.toFixed(1)} from where they pointed; new orders ${JSON.stringify(order)}`);
        await sendRunner(order, runner);
      }
    }
  }
  log(`   messages: ${await say()}`);
  log(`   guards now: ${await js(`JSON.stringify(__tt.list().filter((w) => w.scroll === 'Guards').map((w) => [w.x, w.y, __tt.world.workers.weapon[w.slot], __tt.world.workers.health[w.slot]]))`)}; workers lost: you ${await js('__tt.endPanel.lost[0]')}, enemy ${await js('__tt.endPanel.lost[1]')}`);
  log(`   stock now ${JSON.stringify(await stock())}; keep health ${await js('(() => { const W = __tt.world, k = W.castles[1].keep; return W.pieces.health[k] + " of " + W.pieces.full[k]; })()')}`);
  await js(`__tt.selectEngine(${eng.slot})`);
  await js(`__tt.setCamera({ x: ${(eng.x + keep[0]) / 2}, y: ${(eng.y + keep[1]) / 2 + 5}, distance: 52, turn: 0, tilt: 55 })`); await js('__tt.frames(10)');
  await shot('play-5-after');
  log(`RESULT ${JSON.stringify(hits)}`);
}
