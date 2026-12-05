// The sound (src/audio): with a fake audio context, since Node has no Web Audio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, SOUND_NAMES, playRecipe } from '../src/audio/synth.js';
import { createSound, MAX_VOICES, PER_KIND_MAX, WARN_GAP_TICKS } from '../src/audio/sound.js';
import { createEventLog, logEvent } from '../src/sim/events.js';
import { EV_DIED, EV_UNLOAD, EV_PIECE_DAMAGED, WHY_DIED_BLOW } from '../src/sim/constants.js';
import { createFogView } from '../src/render/fog.js';

/** A fake AudioContext: records every node made and every source started and stopped. */
function fakeAudio() {
  const log = { nodes: 0, sources: [], badRamp: 0 };
  class Param {
    constructor() { this.value = 0; }
    setValueAtTime(v) { this.value = v; }
    linearRampToValueAtTime(v) { this.value = v; }
    exponentialRampToValueAtTime(v) { if (!(v > 0)) log.badRamp++; this.value = v; }
    setTargetAtTime(v) { this.value = v; }
  }
  class Node {
    constructor() { log.nodes++; this.outs = []; }
    connect(n) { this.outs.push(n); return n; }
  }
  class Source extends Node {
    constructor() { super(); this.started = null; this.stopped = null; log.sources.push(this); }
    start(t) { this.started = t; }
    stop(t) { this.stopped = t; }
  }
  class Ctx {
    constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = new Node(); }
    createGain() { const n = new Node(); n.gain = new Param(); return n; }
    createStereoPanner() { const n = new Node(); n.pan = new Param(); return n; }
    createBiquadFilter() { const n = new Node(); n.frequency = new Param(); n.Q = new Param(); n.type = ''; return n; }
    createOscillator() { const n = new Source(); n.frequency = new Param(); return n; }
    createBufferSource() { const n = new Source(); n.buffer = null; return n; }
    createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
  }
  return { Ctx, log };
}

const prefsOn = () => ({ on: true, volume: 0.6, onChange() {} });

/** The least of a world that frame() reads. */
function fakeWorld(w = 64) {
  return {
    width: w, height: w, tick: 0, events: createEventLog(), archerShots: null, shots: null, over: null,
    castles: [{ x: 10, y: 10, gateX: 12, gateY: 10, owner: 0 }, { x: 50, y: 50, gateX: 48, gateY: 50, owner: 1 }],
    workers: { count: 0 }, scrolls: [], objects: { count: 0 }, cells: new Uint8Array(0),
    seen: new Uint8Array(w * w), watch: new Uint8Array(w * w),
  };
}
const CAM = { x: 32, y: 32, distance: 40, right: [1, 0, 0] };

test('every named sound builds, and every source it starts is told to stop', () => {
  const { Ctx, log } = fakeAudio();
  const ctx = new Ctx();
  for (const name of SOUND_NAMES) {
    const before = log.sources.length;
    const end = playRecipe(ctx, SOUNDS[name], ctx.createGain(), 1, null);
    assert.ok(end > 1 && end < 4, `${name} ends in a few seconds`);
    const made = log.sources.slice(before);
    assert.ok(made.length > 0, `${name} makes a source`);
    for (const s of made) {
      assert.ok(s.started >= 1, `${name} starts`);
      assert.ok(s.stopped !== null && s.stopped > s.started && s.stopped <= end + 0.1, `${name} stops`);
    }
  }
  assert.equal(log.badRamp, 0, 'no ramp to zero (not allowed for exponential ramps)');
  assert.ok(SOUND_NAMES.length >= 40);
});

test('a storm of events never takes more than MAX_VOICES voices, nor more than a few of one kind', () => {
  const { Ctx } = fakeAudio();
  const snd = createSound({ AudioContext: Ctx, prefs: prefsOn() });
  snd.unlock();
  const world = fakeWorld();
  snd.frame(world, CAM);
  for (let round = 0; round < 5; round++) {
    world.tick++;
    for (let k = 0; k < 300; k++) logEvent(world, k & 1 ? EV_DIED : EV_UNLOAD, WHY_DIED_BLOW, -1, 0, 30 + (k % 5), 30, 0, 5);
    snd.frame(world, CAM);
    assert.ok(snd.voices <= MAX_VOICES);
  }
  // One frame of 300 deaths and unloads: only PER_KIND_MAX of each kind within 100 ms.
  assert.ok(snd.stats.byName.felled <= PER_KIND_MAX);
  assert.ok(snd.stats.byName.unload <= PER_KIND_MAX);
  // Many different sounds at once: still at most MAX_VOICES.
  const all = createSound({ AudioContext: Ctx, prefs: prefsOn() });
  all.unlock();
  for (const n of SOUND_NAMES) all.play(n);
  // (The sixteenth voice is kept for the crowd's footsteps, silent here.)
  assert.equal(all.voices, MAX_VOICES - 1);
});

test('distance and pan: in front loud and centred, to the right panned right, far away silent', () => {
  const { Ctx } = fakeAudio();
  const snd = createSound({ AudioContext: Ctx, prefs: prefsOn() });
  snd.listen(CAM);
  const [g0, p0] = snd.gainAt(32, 32);
  const [g1, p1] = snd.gainAt(42, 32);
  const [g2] = snd.gainAt(32 + 200, 32);
  assert.ok(g0 > 0.9 && Math.abs(p0) < 1e-6, `centre ${g0} ${p0}`);
  assert.ok(g1 < g0 && g1 > 0.3 && p1 > 0.3, `right ${g1} ${p1}`);
  assert.equal(g2, 0);
  // Zoomed out, everything is quieter.
  snd.listen({ ...CAM, distance: 200 });
  assert.ok(snd.gainAt(32, 32)[0] < 0.5);
});

test('an event the fog hides makes no sound; the same event in sight does', () => {
  const { Ctx } = fakeAudio();
  const world = fakeWorld();
  const fv = createFogView(world, 0, true);
  const snd = createSound({ AudioContext: Ctx, prefs: prefsOn(), fogView: fv });
  snd.unlock();
  snd.frame(world, CAM);
  world.tick++;
  logEvent(world, EV_DIED, WHY_DIED_BLOW, -1, 1, 32, 32, 0, 0); // an enemy worker, not watched
  snd.frame(world, CAM);
  assert.equal(snd.stats.started, 0);
  world.watch[32 * world.width + 32] = 1; // now watched by player 0
  world.tick++;
  logEvent(world, EV_DIED, WHY_DIED_BLOW, -1, 1, 32, 32, 0, 0);
  snd.frame(world, CAM);
  assert.equal(snd.stats.byName.felled, 1);
});

test('the "under attack" warning comes at most once every 20 seconds', () => {
  const { Ctx } = fakeAudio();
  const world = fakeWorld();
  const snd = createSound({ AudioContext: Ctx, prefs: prefsOn() });
  snd.unlock();
  snd.frame(world, CAM);
  const ctxOf = snd.context;
  for (let t = 1; t <= WARN_GAP_TICKS * 2 + 10; t += 5) {
    world.tick = t;
    ctxOf.currentTime = t / 20;
    logEvent(world, EV_PIECE_DAMAGED, 0, -1, 0, 10, 10, 3, 0);
    snd.frame(world, CAM);
  }
  assert.equal(snd.stats.byName.warnAttack, 3); // at the start, after 20 s, after 40 s
});

test('muted, or without Web Audio, nothing happens and nothing fails', () => {
  const { Ctx, log } = fakeAudio();
  const world = fakeWorld();
  const muted = createSound({ AudioContext: Ctx, prefs: { on: false, volume: 0.6, onChange() {} } });
  muted.unlock();
  const nodes = log.nodes;
  world.tick++;
  logEvent(world, EV_DIED, WHY_DIED_BLOW, -1, 0, 32, 32, 0, 0);
  muted.frame(world, CAM);
  assert.equal(muted.play('tap'), false);
  assert.equal(log.nodes, nodes);
  const none = createSound({ AudioContext: null, prefs: prefsOn() });
  assert.equal(none.unlock(), false);
  none.frame(world, CAM);
  assert.equal(none.play('tap'), false);
  // A browser that refuses: the constructor throws.
  const refusing = createSound({ AudioContext: class { constructor() { throw new Error('no'); } }, prefs: prefsOn() });
  assert.equal(refusing.unlock(), false);
  refusing.frame(world, CAM);
});

test('frame() creates no audio nodes while nothing happens', () => {
  const { Ctx, log } = fakeAudio();
  const world = fakeWorld();
  const snd = createSound({ AudioContext: Ctx, prefs: prefsOn() });
  snd.unlock();
  snd.frame(world, CAM);
  const nodes = log.nodes;
  for (let k = 0; k < 100; k++) { world.tick++; snd.frame(world, CAM); }
  assert.equal(log.nodes, nodes);
  assert.equal(snd.stats.started, 0);
});
