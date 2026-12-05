// The pictures of the first playable version that tools/plays/pictures.mjs does not take, for
// tools/drive.mjs (each from a fresh page; "-phone" at phone size):
//   node tools/drive.mjs tools/plays/phone-set.mjs "http://127.0.0.1:5174/?seed=1&play=1&dev=1" --touch --out=.claude/shots/m8
// The start of a match, the menu open, the shelf with shares, the editor with a round's preview,
// the roster, a siege weapon of the player's selected, the aiming chooser (Carry orders).

export default async function phoneSet(page) {
  const { js, shot, goto, url, touch, press, log, sleep } = page;
  const sfx = touch ? '-phone' : '';
  const take = async (name, fn) => {
    await goto(url);
    const note = await fn();
    await js('__tt.frames(8)');
    await sleep(1300);
    await shot(`${name}${sfx}`);
    if (note) log(`  ${name}: ${note}`);
  };
  const shares = async () => {
    await js('__tt.setWant("Farmer", 3); __tt.setWant("Woodcutter", 2); __tt.setWant("Stone miner", 1); __tt.setWant("Stone miner 2", 1)');
    await js('(async () => { for (let k = 0; k < 120; k++) { __tt.runTicks(20); await __tt.frames(1); } __tt.pause(true); })()');
  };
  /** A catapult of the player's beside the road, a little out of the door (in seen land). */
  const catapult = () => js(`(async () => {
    const m = await import('/tools/scenes.js'), c = __tt.world.castles[0];
    const e = m.weapon(0, 0, c.gateX + 5, c.gateY + 4, 2, 0, 50, 6, 0);
    __tt.setCamera({ x: c.gateX + 5.5, y: c.gateY + 8, distance: ${touch ? 24 : 30}, turn: 0, tilt: 48 }); await __tt.frames(10);
    return e;
  })()`);

  await take('match-start', async () => { await js('(async () => { __tt.runTicks(60); await __tt.frames(4); __tt.pause(true); })()'); return `tick ${await js('__tt.world.tick')}`; });
  await take('menu-open', async () => { await press('.menu-btn'); return (await js('[...document.querySelectorAll(".menu-pop button")].map((b) => b.textContent).join(", ")')); });
  await take('shelf-shares', async () => { await shares(); return await js('__tt.scrolls.map((s) => s.name + " " + s.followers + "/" + s.want).join(", ")'); });
  await take('editor-preview', async () => {
    await shares();
    await press('.card-new'); await press('.tpl-pop [data-k="0"]'); // the Hut builder template
    await js('(async () => { const c = __tt.world.castles[0]; __tt.setCamera({ x: c.gateX + 6, y: c.gateY - 4, distance: 46, turn: 0, tilt: 52 }); await __tt.frames(40); })()');
    return await js('document.querySelector(".ed-round") ? document.querySelector(".ed-round").textContent : ""');
  });
  await take('roster', async () => { await shares(); await press('.shelf-roster'); return ''; });
  await take('weapon-selected', async () => {
    await shares();
    const e = await catapult();
    const p = await js(`__tt.engineScreen(${e})`);
    if (p) await page.click(p[0], p[1]);
    return `selected ${await js('__tt.siege.selected')}: ${await js('__tt.siege.lineText')}`;
  });
  await take('aiming', async () => {
    await shares();
    const e = await catapult();
    void e;
    // An empty scroll with a Carry orders step, its chooser open (as a player writes a runner).
    await press('.card-new'); await press('.tpl-pop [data-k="-1"]');
    await press('.pal[data-d="22"]');
    await press('.ed-list.main .row:nth-last-child(1 of .row) .chip[data-arg="0"]');
    const has = await js('!!document.querySelector(".ed-options .dial")'), row = 0;
    return `chip ${has}, row ${row}`;
  });
}
