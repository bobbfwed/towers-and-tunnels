// The pictures of jobs and rounds (the m5c brief), for tools/drive.mjs, at desktop or phone size:
//   node tools/drive.mjs tools/plays/rounds-pictures.mjs "http://127.0.0.1:5174/?seed=1" --out=.claude/shots/m5c
//   node tools/drive.mjs tools/plays/rounds-pictures.mjs "http://127.0.0.1:5174/?seed=1" --touch --out=.claude/shots/m5c
// The start of a match (four waiting, one farmer walking out); the shelf with wanted numbers; the
// editor on Woodcutter with the preview of the whole round; "New scroll" with its templates; a
// worker walking home that gave up, with its marker and line; the roster; a selected siege weapon
// with its helper jobs. Actions go through the page (shelf, editor, selection, weapon line).

export default async function play(page) {
  const { js, shot, press, log, touch } = page;
  const tag = touch ? 'phone' : 'desktop';
  const run = (ticks, chunk = 10) => js(`(async () => { for (let k = 0; k < ${ticks}; k += ${chunk}) { __tt.runTicks(${chunk}); await __tt.frames(1); } })()`);
  await js('__tt.pause(true)');
  const c = await js('(() => { const c = __tt.world.castles[0]; return { x: c.gateX, y: c.gateY }; })()');
  const dist = touch ? 26 : 30;

  // 1. The start: four waiting at the door, the farmer a few tiles out on its way to the field.
  await run(70, 5);
  await js(`__tt.setCamera({ x: ${c.x + 5}, y: ${c.y + 1}, distance: ${dist}, turn: -20, tilt: 48 })`); await js('__tt.frames(12)');
  log(`1. start: door label "${await js('__tt.doorLabel')}", ${JSON.stringify(await js('__tt.list().map((w) => (w.idle ? "waiting" : w.scroll))'))}`);
  await shot(`rounds-1-start-${tag}`);

  // 2. The shelf with wanted numbers (set with the cards' plus buttons), after a minute.
  const plus = async (name, n) => { const id = await js(`__tt.scrollId(${JSON.stringify(name)})`); for (let k = 0; k < n; k++) await press(`.card[data-id="${id}"] .want-plus`); };
  await plus('Farmer', 2); await plus('Woodcutter', 2); await plus('Stone miner', 1);
  await run(1200, 20);
  await js(`__tt.setCamera({ x: ${c.x + 8}, y: ${c.y - 2}, distance: ${dist + 6}, turn: 0, tilt: 52 })`); await js('__tt.frames(12)');
  log(`2. shelf: ${JSON.stringify(await js('__tt.scrolls.map((s) => [s.name, s.followers, s.want])'))}`);
  await shot(`rounds-2-shelf-${tag}`);

  // 3. The editor on Woodcutter with the preview of the whole round.
  await js('__tt.openEditor("edit", "Woodcutter")');
  await js('(async () => { for (let n = 0; n < 300 && (__tt.editor.previewPending || !__tt.editor.preview); n++) await __tt.frames(1); })()');
  await js(`__tt.setCamera({ x: ${c.x + (touch ? 1 : 7)}, y: ${c.y - 7}, distance: ${touch ? 30 : 34}, turn: 0, tilt: 56 })`); await js('__tt.frames(12)');
  log(`3. preview: ${await js('document.querySelector(".ed-preview-note").textContent')}`);
  await shot(`rounds-3-editor-${tag}`);
  await press('.ed-cancel');

  // 4. "New scroll" with its templates.
  await press('.card-new'); await js('__tt.frames(4)');
  await shot(`rounds-4-templates-${tag}`);
  await press('.tpl-pop [data-k="4"]'); await js('__tt.frames(6)'); // Gate guard, into the editor
  await shot(`rounds-4b-template-editor-${tag}`);
  await press('.ed-cancel');

  // 5. A worker walking home that gave up: a job whose last step cannot be done out there (Build a
  //    storage hut with nothing in its arms), handed to one farmer.
  await js(`(() => { const e = __tt.openEditor('new'); return e; })()`);
  await js(`(() => { const e = __tt.editor; e.setName('Hut by the field'); let k = e.add(0); e.setOption(0, k, 0, 2); e.setOption(0, k, 1, 1); e.setLimit(0, k, 1, 60); k = e.add(0); e.setOption(0, k, 0, 4); e.setLimit(0, k, 1, 40); e.add(8); })()`);
  await press('.ed-save');
  await js('__tt.select(__tt.list().filter((w) => w.scroll === "Farmer" && !w.idle).slice(0, 1).map((w) => w.slot))'); await js('__tt.frames(2)');
  await js('__tt.handOut("Hut by the field")');
  const slot = await js('__tt.selected[0]');
  await js(`(async () => { const ws = __tt.world.workers; let saw = false; for (let k = 0; k < 900; k++) { __tt.runTicks(1); if (ws.homeWhy[${slot}] === 2) { if (saw) break; saw = true; for (let j = 0; j < 4; j++) __tt.runTicks(1); break; } if (k % 10 === 0) await __tt.frames(1); } })()`);
  const at = await js(`(() => { const ws = __tt.world.workers; return [ws.x[${slot}], ws.y[${slot}], ws.homeWhy[${slot}], ws.stuckTimer[${slot}]]; })()`);
  await js(`__tt.select([${slot}])`);
  await js(`__tt.setCamera({ x: ${at[0]} - 2, y: ${at[1]} - 1, distance: ${touch ? 18 : 22}, turn: 0, tilt: 50 })`); await js('__tt.frames(12)');
  log(`5. gave up: at ${at}; line "${await js('document.querySelector(".selection .sel-step").textContent')}"`);
  await shot(`rounds-5-gaveup-${tag}`);
  await js('__tt.select([])');

  // 6. The roster.
  await run(400, 20);
  await press('.shelf-roster'); await js('__tt.frames(8)');
  await shot(`rounds-6-roster-${tag}`);
  await press('.ro-close');

  // 7. A selected siege weapon and its helper jobs (a catapult placed beside the road for the picture).
  await js(`(async () => { const m = await import('/tools/scenes.js'); window.__cat = m.weapon(0, 0, ${c.x + 14}, ${c.y + 4}, 2, 0, 60, 6, 0); })()`);
  await js(`__tt.setCamera({ x: ${c.x + 13}, y: ${c.y + 6}, distance: ${touch ? 22 : 26}, turn: 0, tilt: 50 })`); await js('__tt.frames(10)');
  await js('__tt.selectEngine(window.__cat)'); await js('__tt.frames(8)');
  await shot(`rounds-7-weapon-${tag}`);
  await press('.en-crew-btn'); await js('__tt.frames(10)');
  log(`7. crew job: ${await js('__tt.editor.model.lists[0].map((s) => s.join(",")).join(" ; ")')}`);
  await shot(`rounds-7b-crew-${tag}`);
  await press('.ed-cancel');
  await js('__tt.selectEngine(window.__cat)'); await js('__tt.frames(4)');
  await press('.en-runner'); await js('__tt.frames(10)');
  await shot(`rounds-7c-runner-${tag}`);
  await press('.ed-cancel');
}
