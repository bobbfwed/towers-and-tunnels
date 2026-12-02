// The pictures of milestone 5 (brief part 7), for tools/drive.mjs:
//   node tools/drive.mjs tools/plays/pictures.mjs "http://127.0.0.1:5174/" [--touch]
// Each picture starts from a fresh page; the scenes are staged with tools/scenes.js. Names end in
// "-phone" at phone size. ONLY=name1,name2 in the environment takes just those.

export default async function pictures(page) {
  const { js, shot, goto, url, touch, press, log } = page;
  const only = (process.env.ONLY || '').split(',').filter(Boolean);
  const sfx = touch ? '-phone' : '';
  const step = (ticks, chunk = 1) => js(`(async () => { for (let k = 0; k < ${ticks}; k += ${chunk}) { __tt.runTicks(${chunk}); await __tt.frames(1); } })()`);
  const scene = (name) => js(`import('/tools/scenes.js').then((m) => m.scene(${JSON.stringify(name)}))`);
  const cam = (o) => js(`(async () => { __tt.setCamera(${JSON.stringify(o)}); await __tt.frames(6); })()`);
  const lookAt = (x, y, z, d, turn, tilt) => js(`import('/tools/scenes.js').then((m) => m.lookAt(${x}, ${y}, ${z}, ${d}, ${turn}, ${tilt}))`);
  const take = async (name, fn) => {
    if (only.length && !only.includes(name)) return;
    await goto(url);
    await js('__tt.pause(true)');
    const note = await fn();
    await js('__tt.frames(8)');
    await page.sleep(1300); // the help line fades out over 1.2 s when something is selected
    await shot(`${name}${sfx}`);
    if (note) log(`  ${name}: ${note}`);
  };
  const near = touch ? 0.7 : 1;
  /** The middle of the armed workers (both sides) now: [x, y, z]. */
  const armedMiddle = () => js('(() => { const ws = __tt.world.workers; let x = 0, y = 0, z = 0, n = 0; for (let i = 0; i < ws.count; i++) if (ws.state[i] && ws.weapon[i]) { x += ws.x[i] + 0.5; y += ws.y[i] + 0.5; z += ws.z[i]; n++; } return n ? [x / n, y / n, z / n + 0.8] : [80, 80, 33]; })()');

  await take('fight', async () => {
    const r = await scene('fight');
    await step(46);
    { const [x, y, z] = await armedMiddle(); await lookAt(x, y, z, touch ? 13 : 15, 15, 34); }
    return `${r}; bars ${await js('__tt.renderer.markers.stats.bars')}`;
  });
  await take('fight-later', async () => {
    await scene('fight');
    await step(160);
    { const [x, y, z] = await armedMiddle(); await lookAt(x, y, z, touch ? 14 : 16, -20, 38); }
    return `dying drawn ${await js('__tt.renderer.figures.dying')}, lost ${await js('JSON.stringify(Array.from(__tt.endPanel.lost.slice(0, 2)))')}`;
  });
  await take('woodcutter', async () => {
    await step(500, 10);
    const r = await scene('woodcutter');
    await step(24);
    const w = await js('__tt.list().find((w) => w.scroll === "Woodcutter" && __tt.world.workers.fight[w.slot])');
    if (w) await cam({ x: w.x + 0.5, y: w.y + 1.5, distance: 13, turn: 0, tilt: 38 });
    return `${r}; defending: ${!!w}`;
  });
  await take('guards', async () => {
    const r = await scene('guards');
    await step(150);
    return r;
  });
  await take('door-before', async () => {
    const r = await scene('door');
    await step(120);
    return `${r}; door now ${await js('(() => { const W = __tt.world, d = W.castles[0].door; return W.pieces.state[d] ? W.pieces.health[d] : "broken"; })()')}; line: ${await js('document.querySelector(".cl-item[data-part=door]").textContent.trim()')}`;
  });
  await take('door-after', async () => {
    await scene('door');
    for (let k = 0; k < 40; k++) { await step(40, 4); if (await js('!__tt.world.pieces.state[__tt.world.castles[0].door]')) break; }
    await step(30);
    return `door ${await js('(() => { const W = __tt.world, d = W.castles[0].door; return W.pieces.state[d] ? W.pieces.health[d] : "broken"; })()')}; messages ${await js('__tt.castlePanels.messages.join(" / ")')}`;
  });
  await take('hold', async () => {
    const r = await scene('hold');
    await step(170, 2);
    return `${r}; ${await js('document.querySelector(".cl-hold[data-part=held]").textContent.trim()')}`;
  });
  await take('catapult', async () => {
    const r = await scene('catapult');
    await step(80, 2);
    await js(`(() => { const e = __tt.world.engines; __tt.setCamera({ x: e.x[0] + 0.5, y: e.y[0] + 0.8, distance: ${touch ? 8 : 9}, turn: 35, tilt: 30 }); })()`);
    return r;
  });
  await take('catapult-firing', async () => {
    await scene('catapult');
    await step(4);
    await js(`(() => { const e = __tt.world.engines; __tt.setCamera({ x: e.x[0] + 0.5, y: e.y[0] + 0.8, distance: ${touch ? 8 : 9}, turn: 80, tilt: 22 }); })()`);
  });
  await take('trebuchet', async () => {
    const r = await scene('trebuchet');
    await step(100, 2);
    await js(`(() => { const e = __tt.world.engines; __tt.setCamera({ x: e.x[0] + 0.5, y: e.y[0] + 0.5, distance: ${touch ? 11 : 13}, turn: 50, tilt: 24 }); })()`);
    return r;
  });
  await take('trebuchet-firing', async () => {
    await scene('trebuchet');
    await step(9);
    await js(`(() => { const e = __tt.world.engines; __tt.setCamera({ x: e.x[0] + 0.5, y: e.y[0] + 0.5, distance: ${touch ? 11 : 13}, turn: 95, tilt: 20 }); })()`);
  });
  await take('shot-flight', async () => {
    await scene('trebuchet');
    await step(34);
    const s = await js('import("/tools/scenes.js").then((m) => m.firstShot())');
    await lookAt(s.x, s.y, s.z - 4, 20, -60, 18);
    return JSON.stringify(s);
  });
  await take('hit-ground', async () => {
    await js('import("/tools/scenes.js").then((m) => { m.scene("catapult"); __tt.world.engines.pots[0] = 0; })');
    await step(3);
    const l = await js('import("/tools/scenes.js").then((m) => m.untilLanded(4))');
    await lookAt(l.x, l.y, l.z, 14, -30, 36);
    return JSON.stringify(l);
  });
  await take('hit-pot', async () => {
    await scene('catapult');
    await step(3);
    const l = await js('import("/tools/scenes.js").then((m) => m.untilLanded(4))');
    await lookAt(l.x, l.y, l.z, 14, -30, 36);
  });
  await take('hit-wall', async () => {
    const r = await scene('wallshot');
    await step(2);
    const l = await js('import("/tools/scenes.js").then((m) => m.untilLanded(3))');
    const dmg = await js('(() => { const W = __tt.world, pc = W.pieces; const out = []; for (let k = 0; k < pc.count; k++) if (pc.state[k] && pc.owner[k] === 1 && pc.health[k] < pc.full[k]) out.push(pc.kind[k] + ":" + pc.health[k] + "/" + pc.full[k]); return out.join(", "); })()');
    await lookAt(l.x - 1, l.y, l.z, 13, 70, 24);
    return `${r}; landed ${JSON.stringify(l)}; damaged ${dmg}`;
  });
  await take('rings', async () => {
    await scene('battery');
    await step(330, 3);
    const l = await js('__tt.siege.list');
    await cam({ x: (l[0].x + l[0].lastX) / 2, y: (l[0].y + l[0].lastY) / 2 + 4, distance: touch ? 62 : 72, turn: 0, tilt: 55 });
    return `numbers shown ${await js('__tt.siege.numbersShown')}`;
  });
  await take('selected', async () => {
    await scene('battery');
    await step(330, 3);
    const l = await js('__tt.siege.list');
    await cam({ x: (l[0].x + l[0].lastX) / 2, y: (l[0].y + l[0].lastY) / 2 + 4, distance: touch ? 55 : 62, turn: 0, tilt: 55 });
    const p = await js(`__tt.engineScreen(${l[0].slot})`);
    await page.click(p[0], p[1]);
    return await js('__tt.siege.lineText');
  });
  await take('chooser', async () => {
    await scene('battery');
    await step(330, 3);
    const l = await js('__tt.siege.list');
    await cam({ x: l[0].x + (touch ? 40 : 30), y: l[0].y + 8, distance: touch ? 70 : 74, turn: 0, tilt: 62 });
    await press('.card-new');
    await js('(() => { const e = __tt.editor; e.add(22); e.setFocus(0, 0, 1); e.setOption(0, 0, 0, 2); e.setOption(0, 0, 1, 4); e.setOption(0, 0, 2, 72); })()');
    await js('__tt.frames(12)');
    return `${await js('document.querySelectorAll(".aim-label:not([hidden])").length')} as-ordered lines`;
  });
  await take('packed', async () => scene('packed'));
  await take('roster-siege', async () => {
    await scene('battery');
    await step(120, 3);
    await press('.shelf-roster');
    await js('(() => { const r = document.querySelector(".roster .ro-blds"); if (r) r.scrollIntoView({ block: "end" }); const e = document.querySelector(".ro-engine"); if (e) e.scrollIntoView({ block: "center" }); })()');
    return `${await js('document.querySelectorAll(".ro-engine").length')} weapons in the roster`;
  });
  await take('end-win', async () => {
    await scene('fight');
    await step(200, 4);
    await js('import("/src/sim/conquest.js").then((c) => c.beatCastle(__tt.world, 1, 2))');
    await js('__tt.frames(4)');
    return await js('document.querySelector(".end-panel").textContent.replace(/\\s+/g, " ")');
  });
  await take('end-loss', async () => {
    await scene('fight');
    await step(200, 4);
    await js('import("/src/sim/conquest.js").then((c) => c.beatCastle(__tt.world, 0, 1))');
    await js('__tt.frames(4)');
    return await js('document.querySelector(".end-panel").textContent.replace(/\\s+/g, " ")');
  });
  await take('cutaway', async () => {
    await scene('battery');
    await scene('fight');
    await step(60, 2);
    await js('__tt.setView("cut")');
    await cam({ x: 78, y: 80, distance: touch ? 48 : 55, turn: 0, tilt: 42 });
    await js('__tt.setCut(78, 82)');
    return await js('JSON.stringify(__tt.view)');
  });
  await take('xray', async () => {
    await scene('battery');
    await scene('fight');
    await step(60, 2);
    await js('__tt.setView("xray")');
    await cam({ x: 80, y: 80, distance: touch ? 55 : 65 });
  });
}
