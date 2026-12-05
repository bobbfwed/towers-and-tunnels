// What each player sees on the surface (milestone 6, sight.js): a walker uncovers a band of tiles
// that stays seen behind it while only the tiles near it are watched; castle pieces watch with no
// worker there; players' sight is separate; the per-chunk versions move only when something
// changed; the same run twice gives the same seen tiles; the seen tiles are in the checksum and in
// copies of the world; a generated match starts with each castle's surroundings seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, DIRT, DIR_E, DIR_N, WALK_TICKS, SIGHT_WORKER, SIGHT_PIECE, SIGHT_TICKS, PIECE_KEEP, PIECES,
  CHUNK,
} from '../src/sim/constants.js';
import { createWorld, finishBulk, cloneWorld } from '../src/sim/world.js';
import { spawnWorker, killWorker } from '../src/sim/workers.js';
import { stepWorld, stateChecksum } from '../src/sim/step.js';
import { addPiece } from '../src/sim/pieces.js';
import { isSeen, isWatched, rebuildSight, fullSeenChecksum, sightVersionOf } from '../src/sim/sight.js';
import { createMatch } from '../src/match.js';
import { cloneForPreview } from '../src/sim/roster.js';

const GROUND = 10;

function flatWorld(size = 64) {
  const w = createWorld(size, size);
  for (let t = 0; t < size * size; t++) w.cells.fill(DIRT, t * LEVELS + 1, t * LEVELS + GROUND + 1);
  finishBulk(w);
  return w;
}

function run(w, n) {
  for (let k = 0; k < n; k++) stepWorld(w);
}

function count(w, arr, p) {
  let n = 0;
  for (let t = 0; t < arr.length; t++) n += (arr[t] >> p) & 1;
  return n;
}

const SIDE = 2 * SIGHT_WORKER + 1;

test('a new world has seen nothing; the first tick watches the square around a worker', () => {
  const w = flatWorld();
  assert.equal(count(w, w.seen, 0), 0);
  assert.equal(w.seenSum, 0);
  spawnWorker(w, 0, 30, 30, DIR_N);
  assert.equal(count(w, w.watch, 0), 0, 'nothing until the first rebuild');
  run(w, 1);
  assert.equal(count(w, w.watch, 0), SIDE * SIDE);
  assert.equal(count(w, w.seen, 0), SIDE * SIDE);
  assert.ok(isWatched(w, 0, 30 - SIGHT_WORKER, 30 + SIGHT_WORKER));
  assert.ok(!isWatched(w, 0, 30 - SIGHT_WORKER - 1, 30));
  assert.ok(!isSeen(w, 0, 30, 30 + SIGHT_WORKER + 1));
  assert.ok(!isSeen(w, 0, -1, 30), 'outside the map: no');
  assert.equal(fullSeenChecksum(w), w.seenSum);
  // Cut off at the map's edges.
  const v = flatWorld();
  spawnWorker(v, 2, 0, 0, DIR_N);
  run(v, 1);
  assert.equal(count(v, v.watch, 2), (SIGHT_WORKER + 1) * (SIGHT_WORKER + 1));
});

test('a worker walking east uncovers a band that stays seen behind it; only tiles near it are watched', () => {
  const w = flatWorld(96);
  const i = spawnWorker(w, 0, 12, 40, DIR_E);
  run(w, 1);
  const startX = w.workers.x[i];
  // Walk about 40 tiles east.
  run(w, WALK_TICKS * 40);
  const x = w.workers.x[i];
  assert.ok(x >= startX + 30, `walked to ${x}`);
  // Rebuilt every SIGHT_TICKS ticks: the watched square is centred on where it stood then (at
  // most a tile or two behind).
  let watchedX0 = -1, watchedX1 = -1;
  for (let tx = 0; tx < w.width; tx++) {
    if (isWatched(w, 0, tx, 40)) { if (watchedX0 < 0) watchedX0 = tx; watchedX1 = tx; }
  }
  assert.equal(watchedX1 - watchedX0, 2 * SIGHT_WORKER, 'one square watched');
  assert.ok(Math.abs((watchedX0 + watchedX1) / 2 - x) <= 2, 'around the worker');
  // The band from the start to here is seen, 2 * SIGHT_WORKER + 1 rows high.
  for (let tx = 12 - SIGHT_WORKER; tx <= watchedX1; tx++) {
    assert.ok(isSeen(w, 0, tx, 40 - SIGHT_WORKER) && isSeen(w, 0, tx, 40 + SIGHT_WORKER), `column ${tx} seen`);
    assert.ok(!isSeen(w, 0, tx, 40 - SIGHT_WORKER - 1) && !isSeen(w, 0, tx, 40 + SIGHT_WORKER + 1), `column ${tx} no wider`);
  }
  assert.ok(!isWatched(w, 0, 12, 40), 'where it started is no longer watched');
  assert.ok(isSeen(w, 0, 12, 40), 'but stays seen');
  assert.ok(!isSeen(w, 0, watchedX1 + 1, 40), 'nothing ahead of it yet');
  assert.equal(count(w, w.seen, 1), 0, 'the other player saw nothing');
  assert.equal(fullSeenChecksum(w), w.seenSum);
  // When it dies, nothing is watched any more after the next rebuild; what was seen stays.
  const seenBefore = count(w, w.seen, 0);
  killWorker(w, i);
  run(w, SIGHT_TICKS);
  assert.equal(count(w, w.watch, 0), 0);
  assert.equal(count(w, w.seen, 0), seenBefore);
});

test("a castle's pieces watch around them with no worker there", () => {
  const w = flatWorld(96);
  const s = addPiece(w, PIECE_KEEP, 1, 60, 60, GROUND + 1);
  assert.ok(s >= 0);
  const [sx, sy] = PIECES[PIECE_KEEP].size;
  run(w, 1);
  assert.ok(isWatched(w, 1, 60 - SIGHT_PIECE, 60 - SIGHT_PIECE));
  assert.ok(isWatched(w, 1, 60 + sx - 1 + SIGHT_PIECE, 60 + sy - 1 + SIGHT_PIECE));
  assert.ok(!isWatched(w, 1, 60 - SIGHT_PIECE - 1, 60));
  assert.ok(!isWatched(w, 1, 60 + sx + SIGHT_PIECE, 60));
  assert.equal(count(w, w.watch, 1), (sx + 2 * SIGHT_PIECE) * (sy + 2 * SIGHT_PIECE));
  assert.ok(isSeen(w, 1, 60, 60));
  assert.equal(count(w, w.seen, 0), 0, 'player 0 sees none of it');
  assert.ok(!isWatched(w, 0, 60, 60));
});

test("two players' sight is separate, also on the same tiles", () => {
  const w = flatWorld();
  spawnWorker(w, 0, 20, 20, DIR_N);
  spawnWorker(w, 3, 26, 20, DIR_N);
  run(w, 1);
  assert.ok(isWatched(w, 0, 20 - SIGHT_WORKER, 20) && !isWatched(w, 3, 20 - SIGHT_WORKER, 20));
  assert.ok(isWatched(w, 3, 26 + SIGHT_WORKER, 20) && !isWatched(w, 0, 26 + SIGHT_WORKER, 20));
  assert.ok(isWatched(w, 0, 23, 20) && isWatched(w, 3, 23, 20), 'both watch the tiles between them');
  assert.equal(count(w, w.seen, 0), SIDE * SIDE);
  assert.equal(count(w, w.seen, 3), SIDE * SIDE);
  for (const p of [1, 2, 4, 5, 6, 7]) assert.equal(count(w, w.seen, p), 0);
  assert.equal(fullSeenChecksum(w), w.seenSum);
});

test('the per-chunk version moves only when something changed, and only for that player', () => {
  const w = flatWorld();
  // Halted in the middle of chunk (1, 1): its square stays inside chunks 0..2.
  const i = spawnWorker(w, 0, 24, 24, DIR_N);
  w.workers.halted[i] = 1;
  run(w, 1);
  const chunks = w.chunksX * w.chunksY;
  const v0 = Array.from({ length: chunks }, (_, c) => sightVersionOf(w, 0, c));
  const c11 = 1 * w.chunksX + 1, c33 = 3 * w.chunksX + 3;
  assert.ok(v0[c11] > 0, 'its own chunk changed');
  assert.equal(v0[c33], 0, 'a far chunk did not');
  for (let c = 0; c < chunks; c++) assert.equal(sightVersionOf(w, 1, c), 0, 'nothing changed for player 1');
  // A rebuild with nothing moved changes nothing.
  assert.equal(rebuildSight(w), 0);
  for (let c = 0; c < chunks; c++) assert.equal(sightVersionOf(w, 0, c), v0[c], `chunk ${c} unchanged`);
  // It leaves: the chunks around it change again (watched no more), the far one still does not.
  killWorker(w, i);
  rebuildSight(w);
  assert.ok(sightVersionOf(w, 0, c11) > v0[c11]);
  assert.equal(sightVersionOf(w, 0, c33), 0);
  assert.ok(CHUNK === 16);
});

test('the same run twice gives the same seen tiles; seen is in the checksum and in copies', () => {
  const play = () => {
    const { world } = createMatch({ seed: 3, size: 160, economy: true });
    run(world, 600);
    return world;
  };
  const a = play(), b = play();
  assert.deepEqual(a.seen, b.seen);
  assert.deepEqual(a.watch, b.watch);
  assert.equal(a.seenSum, b.seenSum);
  assert.equal(stateChecksum(a), stateChecksum(b));
  assert.equal(fullSeenChecksum(a), a.seenSum);
  // A copy carries it and goes on the same way.
  const c = cloneWorld(a);
  assert.deepEqual(c.seen, a.seen);
  assert.notEqual(c.seen, a.seen, 'its own array');
  run(a, 50); run(c, 50);
  assert.deepEqual(c.seen, a.seen);
  assert.equal(stateChecksum(c), stateChecksum(a));
  // Changing a seen bit changes the checksum.
  const d = cloneWorld(a);
  let t = 0;
  while (d.seen[t] & 0x80) t++;
  d.seen[t] |= 0x80;
  d.seenSum = fullSeenChecksum(d);
  assert.notEqual(stateChecksum(d), stateChecksum(a));
});

test("a match starts with each castle's surroundings seen, and the enemy's not", () => {
  const { world } = createMatch({ seed: 1, size: 160, economy: true });
  run(world, 1);
  for (const c of world.castles) {
    const p = c.owner, q = 1 - p;
    assert.ok(isSeen(world, p, c.x, c.y) && isWatched(world, p, c.x, c.y), `player ${p} sees his keep`);
    assert.ok(isWatched(world, p, c.gateX + 8, c.gateY), `player ${p} watches in front of his door`);
    assert.ok(!isSeen(world, q, c.x, c.y), `player ${q} has not seen it`);
  }
  // Most of the map is still unseen.
  const tiles = world.width * world.height;
  assert.ok(count(world, world.seen, 0) < tiles / 4);
});

test("the path preview's copy does no sight work", () => {
  const { world } = createMatch({ seed: 1, size: 160, economy: true });
  run(world, 1);
  const copy = cloneForPreview(world);
  const before = copy.watch.slice();
  run(copy, 25);
  assert.deepEqual(copy.watch, before);
});
