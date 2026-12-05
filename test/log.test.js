// The page's Log and match record (src/ui/log.js, 0.1.01): the record the page saves replays in
// tools/replay.mjs to the same checksum; the log keeps the player's own events and a worker's last
// trouble until its next round; the enemy's jobs never show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/game.js';
import { stepWorld } from '../src/sim/step.js';
import { applyCommand } from '../src/sim/commands.js';
import { workerHandle } from '../src/sim/workers.js';
import { W_NONE, DIR_E, LIMIT_TILES, EV_STEP_END, EV_GAVE_UP, WHY_WALL, WHY_DONE, EV_DIED } from '../src/sim/constants.js';
import { D_MOVE } from '../src/sim/directive-table.js';
import { replayRecord } from '../tools/replay.mjs';
import { createFogView } from '../src/render/fog.js';
import { buildMatchRecord, recordFileName, createLogBook, isTrouble, eventWords, clockText } from '../src/ui/log.js';

test('log: a saved match record replays to the same checksum', () => {
  const match = { seed: 3, size: 96, economy: true };
  const game = createGame({ ...match, bot: false });
  const w = game.world;
  for (let t = 0; t < 400; t++) stepWorld(w);
  // A few orders, as the page would give them.
  const mine = [];
  for (let i = 0; i < w.workers.count; i++) if (w.workers.state[i] !== W_NONE && w.workers.owner[i] === 0) mine.push(workerHandle(w, i));
  assert.ok(w.recording);
  const scroll = { name: 'Walker', colour: 2, main: [[D_MOVE, DIR_E, 1, 0, LIMIT_TILES, 6]] };
  assert.ok(applyCommand(w, { t: 'createScroll', p: 0, scroll }));
  assert.ok(applyCommand(w, { t: 'assign', p: 0, workers: mine.slice(0, 2), id: w.lastScrollId }));
  for (let t = 0; t < 600; t++) stepWorld(w);
  const rec = JSON.parse(JSON.stringify(buildMatchRecord(w, match, '0.1.01', { search: '?seed=3' })));
  assert.equal(rec.format, 'towers-and-tunnels-match');
  assert.equal(rec.ticks, w.tick);
  const res = replayRecord(rec);
  assert.equal(res.matches, true, `replayed ${res.checksum}, saved ${rec.checksum}`);
  assert.equal(recordFileName('0.1.01', 3, 20 * 75), 'towers-and-tunnels-0.1.01-map3-1m15s.json');
});

test('log: own events become lines; a trouble shows until the next round; enemy jobs stay hidden', () => {
  const game = createGame({ seed: 3, size: 96, bot: false });
  const w = game.world;
  const fv = createFogView(w, 0, true);
  const book = createLogBook(w, 0, fv, () => 'Job');
  // Events written by hand, as the rules write them.
  let mine = -1, theirs = -1;
  for (let k = 0; k < w.workers.count; k++) {
    if (w.workers.state[k] === W_NONE) continue;
    if (w.workers.owner[k] === 0 && mine < 0) mine = k;
    if (w.workers.owner[k] === 1 && theirs < 0) theirs = k;
  }
  const log = w.events;
  const put = (kind, why, slot, a = 0) => {
    const e = log.total % log.tick.length;
    log.tick[e] = w.tick; log.kind[e] = kind; log.why[e] = why; log.player[e] = w.workers.owner[slot];
    log.worker[e] = workerHandle(w, slot); log.scroll[e] = -1; log.step[e] = 2; log.x[e] = 5; log.y[e] = 6; log.a[e] = a; log.b[e] = 0;
    log.total++;
  };
  book.read(); const before = book.lines.length;
  put(EV_STEP_END, WHY_WALL, mine, D_MOVE);
  put(EV_STEP_END, WHY_WALL, theirs, D_MOVE);
  put(EV_STEP_END, WHY_DONE, mine, D_MOVE);
  assert.ok(book.read());
  assert.equal(book.lines.length - before, 2, 'the enemy step is never shown');
  assert.match(book.lines[before].text, /^0:00 worker \d+: Move ended: blocked by a castle wall or door at 5, 6$/);
  assert.equal(book.lines[before].trouble, true);
  assert.equal(book.lines[before + 1].trouble, false);
  assert.equal(book.troubleWords(mine), 'step 3 ended: blocked by a castle wall or door');
  // Its next round starts: the trouble is no longer shown.
  w.tick += 5;
  put(1, 0, mine);
  book.read();
  assert.equal(book.troubleWords(mine), '');
  assert.equal(isTrouble({ kind: EV_GAVE_UP, why: 3 }), true);
  assert.equal(isTrouble({ kind: EV_DIED, why: 24 }), true);
  assert.equal(eventWords({ kind: EV_GAVE_UP, step: 0, list: 1, whyText: 'x', kindText: '' }), 'gave its round up at step 1 of "when stuck": x');
  assert.equal(clockText(20 * 61), '1:01');
});
