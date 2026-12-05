// The shelf's model of shares (a decision made for the owner, 2026-12-05): a job's wanted number
// is shown as its share, the card counts the workers on it, and the control's minus and plus
// issue the `want` command that the rules divide the crowd by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countWords, shareWords, shareTitle, nextShare, WANT_HELP } from '../src/ui/shelf.js';
import { setWant } from '../src/ui/orders.js';
import { createMatch } from '../src/match.js';
import { applyCommand } from '../src/sim/commands.js';
import { stepWorld } from '../src/sim/step.js';
import { WANT_UNMANAGED, WANT_MAX } from '../src/sim/constants.js';

test('shares in words: the card shows the workers and the share ("none" when not managed); the help says how they divide', () => {
  assert.equal(countWords(11), '11', 'never "11 of 3"');
  assert.equal(shareWords(3), '3');
  assert.equal(shareWords(0), '0');
  assert.equal(shareWords(WANT_UNMANAGED), 'none');
  assert.match(shareTitle(2), /^Share 2: /);
  assert.match(shareTitle(-1), /^No share/);
  assert.equal(WANT_HELP, 'Workers are divided between jobs in proportion to their shares. They change job when they come home.');
});

test('the share control: plus from none starts at the workers it has (at least 1), minus below 0 is none, limits hold', () => {
  assert.equal(nextShare(-1, 0, 1), 1);
  assert.equal(nextShare(-1, 4, 1), 4);
  assert.equal(nextShare(-1, 4, -1), null, 'minus on none does nothing');
  assert.equal(nextShare(2, 5, 1), 3);
  assert.equal(nextShare(2, 5, -1), 1);
  assert.equal(nextShare(0, 5, -1), WANT_UNMANAGED, 'minus below 0: none');
  assert.equal(nextShare(WANT_MAX, 5, 1), null, 'no higher than the most');
});

test('the control\'s commands: a share is a want command; shares divide the crowd in proportion', () => {
  const { world, scrollIds } = createMatch({ seed: 1, economy: true });
  const [farmer, wood] = scrollIds[0];
  const issued = [];
  const ctx = { world, player: 0, issue: (c) => { issued.push(c); return applyCommand(world, c); } };
  assert.ok(setWant(ctx, farmer, nextShare(-1, 1, 1)));
  assert.ok(setWant(ctx, wood, nextShare(-1, 0, 1)));
  assert.ok(setWant(ctx, wood, nextShare(1, 0, 1)));
  assert.deepEqual(issued, [
    { t: 'want', p: 0, id: farmer, n: 1 }, { t: 'want', p: 0, id: wood, n: 1 }, { t: 'want', p: 0, id: wood, n: 2 },
  ]);
  // Shares 1 : 2. The four waiting at the door go out at once: the woodcutters get about twice the
  // farmers (the farmer already on the job counts).
  stepWorld(world); stepWorld(world);
  const on = (id) => world.scrolls.find((s) => s && s.owner === 0 && s.id === id).followers;
  assert.equal(on(farmer) + on(wood), 5, 'nobody waits while a job has a share');
  assert.ok(on(wood) >= 2 * on(farmer) - 1 && on(wood) > on(farmer), `farmers ${on(farmer)}, woodcutters ${on(wood)}`);
});
