// The game's sounds, made in code with the Web Audio API (no sound files: a small download, a clean
// licence, and one slightly toy-like character that suits the low-poly look).
//
// Every sound is a recipe in SOUNDS: a list of layers, each a tone (an oscillator) or a burst of
// noise, with a pitch that glides from f0 to f1, a short rise and a fall over `dur` seconds, an
// optional filter, and a delay from the start of the sound. A new sound is one more entry here;
// tools/sound.html plays every entry and lets its numbers be changed by ear.
//
// Layer fields:
//   type   'tone' or 'noise'
//   wave   for a tone: 'sine', 'triangle', 'square' or 'sawtooth'
//   f0, f1 the pitch at the start and at the end (Hz); for noise, the filter's frequency instead
//   dur    seconds from the layer's start to silence
//   at     seconds of rise (default 0.004: a click-free start)
//   gain   loudness of the layer (0..1)
//   filter 'lowpass', 'highpass' or 'bandpass' (default none for tones, bandpass for noise)
//   q      the filter's sharpness (default 1)
//   delay  seconds after the sound's start (default 0)

/** The recipes, by name. Keep them short: a sound is one voice for its whole length. */
export const SOUNDS = {
  // --- work ---
  axe: [
    { type: 'noise', f0: 1800, f1: 900, dur: 0.09, gain: 0.55, q: 2 },
    { type: 'tone', wave: 'triangle', f0: 260, f1: 170, dur: 0.12, gain: 0.45 },
  ],
  pickStone: [
    { type: 'tone', wave: 'square', f0: 1900, f1: 1700, dur: 0.07, gain: 0.18, filter: 'bandpass', q: 6 },
    { type: 'noise', f0: 3200, f1: 2400, dur: 0.06, gain: 0.4, q: 3 },
  ],
  pickOre: [
    { type: 'tone', wave: 'triangle', f0: 2600, f1: 2500, dur: 0.18, gain: 0.25 },
    { type: 'noise', f0: 4000, f1: 3000, dur: 0.05, gain: 0.35, q: 3 },
  ],
  cutCrop: [
    { type: 'noise', f0: 5000, f1: 2500, dur: 0.12, gain: 0.35, filter: 'highpass', q: 0.7 },
  ],
  shovel: [
    { type: 'noise', f0: 500, f1: 300, dur: 0.16, gain: 0.6, q: 1.2 },
    { type: 'noise', f0: 1500, f1: 800, dur: 0.1, gain: 0.25, q: 2, delay: 0.05 },
  ],
  hammer: [
    { type: 'tone', wave: 'triangle', f0: 520, f1: 380, dur: 0.08, gain: 0.45 },
    { type: 'noise', f0: 1200, f1: 800, dur: 0.05, gain: 0.35, q: 2 },
  ],
  smelter: [
    { type: 'noise', f0: 260, f1: 180, dur: 0.5, at: 0.15, gain: 0.45, filter: 'lowpass', q: 0.8 },
    { type: 'tone', wave: 'square', f0: 1400, f1: 1350, dur: 0.06, gain: 0.08, delay: 0.1 },
  ],
  unload: [
    { type: 'noise', f0: 220, f1: 120, dur: 0.14, gain: 0.7, filter: 'lowpass' },
    { type: 'tone', wave: 'sine', f0: 140, f1: 70, dur: 0.14, gain: 0.5 },
  ],
  coin: [
    { type: 'tone', wave: 'square', f0: 1320, f1: 1320, dur: 0.06, gain: 0.1 },
    { type: 'tone', wave: 'square', f0: 1760, f1: 1760, dur: 0.12, gain: 0.1, delay: 0.06 },
  ],

  // --- fighting ---
  blowHands: [
    { type: 'noise', f0: 600, f1: 300, dur: 0.08, gain: 0.6, q: 1 },
    { type: 'tone', wave: 'sine', f0: 160, f1: 90, dur: 0.09, gain: 0.4 },
  ],
  blowSpear: [
    { type: 'noise', f0: 2500, f1: 900, dur: 0.1, gain: 0.4, q: 1.5 },
    { type: 'tone', wave: 'triangle', f0: 340, f1: 200, dur: 0.1, gain: 0.35, delay: 0.03 },
  ],
  blowSword: [
    { type: 'tone', wave: 'sawtooth', f0: 2200, f1: 1900, dur: 0.22, gain: 0.12, filter: 'bandpass', q: 8 },
    { type: 'noise', f0: 5000, f1: 3000, dur: 0.07, gain: 0.35, q: 2 },
  ],
  felled: [
    { type: 'tone', wave: 'triangle', f0: 520, f1: 180, dur: 0.35, gain: 0.35 },
    { type: 'noise', f0: 300, f1: 150, dur: 0.18, gain: 0.5, filter: 'lowpass', delay: 0.25 },
  ],
  arrowLoose: [
    { type: 'tone', wave: 'triangle', f0: 180, f1: 120, dur: 0.07, gain: 0.35 },
    { type: 'noise', f0: 3000, f1: 5000, dur: 0.15, gain: 0.2, q: 2, delay: 0.02 },
  ],
  arrowLand: [
    { type: 'noise', f0: 1500, f1: 700, dur: 0.05, gain: 0.45, q: 2 },
    { type: 'tone', wave: 'triangle', f0: 300, f1: 260, dur: 0.1, gain: 0.25 },
  ],
  blowWood: [
    { type: 'tone', wave: 'triangle', f0: 200, f1: 130, dur: 0.14, gain: 0.55 },
    { type: 'noise', f0: 900, f1: 500, dur: 0.08, gain: 0.4, q: 1.5 },
  ],
  blowStone: [
    { type: 'noise', f0: 2800, f1: 1800, dur: 0.06, gain: 0.45, q: 2 },
    { type: 'tone', wave: 'square', f0: 900, f1: 700, dur: 0.05, gain: 0.12 },
  ],

  // --- siege ---
  catapult: [
    { type: 'noise', f0: 400, f1: 200, dur: 0.25, gain: 0.55, filter: 'lowpass' },
    { type: 'tone', wave: 'triangle', f0: 110, f1: 60, dur: 0.3, gain: 0.55 },
  ],
  trebuchet: [
    { type: 'tone', wave: 'sawtooth', f0: 90, f1: 140, dur: 0.5, at: 0.1, gain: 0.2, filter: 'lowpass', q: 2 },
    { type: 'noise', f0: 300, f1: 150, dur: 0.4, gain: 0.6, filter: 'lowpass', delay: 0.35 },
    { type: 'tone', wave: 'sine', f0: 70, f1: 40, dur: 0.4, gain: 0.6, delay: 0.35 },
  ],
  whistle: [
    { type: 'tone', wave: 'sine', f0: 1800, f1: 600, dur: 0.9, at: 0.3, gain: 0.18 },
  ],
  impactGround: [
    { type: 'noise', f0: 260, f1: 90, dur: 0.6, gain: 0.9, filter: 'lowpass', q: 0.7 },
    { type: 'tone', wave: 'sine', f0: 80, f1: 35, dur: 0.5, gain: 0.8 },
  ],
  impactWood: [
    { type: 'noise', f0: 700, f1: 250, dur: 0.45, gain: 0.8, q: 1 },
    { type: 'tone', wave: 'triangle', f0: 150, f1: 70, dur: 0.4, gain: 0.6 },
  ],
  impactStone: [
    { type: 'noise', f0: 2400, f1: 500, dur: 0.5, gain: 0.7, q: 1 },
    { type: 'tone', wave: 'sine', f0: 90, f1: 40, dur: 0.5, gain: 0.7 },
  ],
  firepot: [
    { type: 'noise', f0: 1200, f1: 300, dur: 0.8, at: 0.02, gain: 0.8, filter: 'lowpass', q: 0.6 },
    { type: 'noise', f0: 3000, f1: 1500, dur: 0.6, gain: 0.3, q: 1, delay: 0.1 },
  ],
  engineGone: [
    { type: 'noise', f0: 900, f1: 200, dur: 0.7, gain: 0.8, q: 0.8 },
    { type: 'tone', wave: 'triangle', f0: 180, f1: 50, dur: 0.7, gain: 0.5 },
  ],

  // --- castle ---
  crack: [
    { type: 'noise', f0: 3500, f1: 1200, dur: 0.12, gain: 0.6, q: 1.5 },
    { type: 'noise', f0: 2000, f1: 800, dur: 0.1, gain: 0.4, q: 1.5, delay: 0.08 },
  ],
  rumble: [
    { type: 'noise', f0: 200, f1: 60, dur: 1.4, at: 0.05, gain: 1, filter: 'lowpass', q: 0.7 },
    { type: 'tone', wave: 'sine', f0: 55, f1: 30, dur: 1.2, gain: 0.6 },
  ],
  doorBreak: [
    { type: 'noise', f0: 800, f1: 200, dur: 0.6, gain: 0.9, q: 1 },
    { type: 'tone', wave: 'triangle', f0: 130, f1: 50, dur: 0.6, gain: 0.6 },
  ],
  keepHeld: [
    { type: 'tone', wave: 'sine', f0: 98, f1: 70, dur: 0.35, gain: 0.7 },
    { type: 'tone', wave: 'sine', f0: 98, f1: 70, dur: 0.35, gain: 0.5, delay: 0.5 },
  ],
  keepTaken: [
    { type: 'tone', wave: 'triangle', f0: 392, f1: 392, dur: 0.4, gain: 0.3 },
    { type: 'tone', wave: 'triangle', f0: 311, f1: 311, dur: 0.4, gain: 0.3, delay: 0.35 },
    { type: 'tone', wave: 'triangle', f0: 262, f1: 250, dur: 0.8, gain: 0.3, delay: 0.7 },
  ],

  // --- the crowd ---
  splash: [
    { type: 'noise', f0: 1500, f1: 400, dur: 0.4, gain: 0.6, q: 0.8 },
    { type: 'tone', wave: 'sine', f0: 400, f1: 900, dur: 0.12, gain: 0.15, delay: 0.05 },
  ],
  newWorker: [
    { type: 'tone', wave: 'sine', f0: 1568, f1: 1568, dur: 0.5, gain: 0.18 },
    { type: 'tone', wave: 'sine', f0: 2349, f1: 2349, dur: 0.35, gain: 0.08 },
  ],

  // --- the interface ---
  tap: [{ type: 'tone', wave: 'triangle', f0: 900, f1: 700, dur: 0.04, gain: 0.25 }],
  select: [{ type: 'tone', wave: 'sine', f0: 700, f1: 1000, dur: 0.07, gain: 0.3 }],
  handout: [
    { type: 'tone', wave: 'triangle', f0: 660, f1: 660, dur: 0.07, gain: 0.25 },
    { type: 'tone', wave: 'triangle', f0: 990, f1: 990, dur: 0.1, gain: 0.25, delay: 0.07 },
  ],
  save: [
    { type: 'tone', wave: 'triangle', f0: 523, f1: 523, dur: 0.07, gain: 0.25 },
    { type: 'tone', wave: 'triangle', f0: 659, f1: 659, dur: 0.07, gain: 0.25, delay: 0.07 },
    { type: 'tone', wave: 'triangle', f0: 784, f1: 784, dur: 0.12, gain: 0.25, delay: 0.14 },
  ],
  refuse: [{ type: 'tone', wave: 'square', f0: 180, f1: 150, dur: 0.18, gain: 0.15, filter: 'lowpass', q: 1 }],
  pause: [{ type: 'tone', wave: 'sine', f0: 600, f1: 400, dur: 0.1, gain: 0.25 }],
  won: [
    { type: 'tone', wave: 'square', f0: 523, f1: 523, dur: 0.14, gain: 0.12 },
    { type: 'tone', wave: 'square', f0: 659, f1: 659, dur: 0.14, gain: 0.12, delay: 0.15 },
    { type: 'tone', wave: 'square', f0: 784, f1: 784, dur: 0.14, gain: 0.12, delay: 0.3 },
    { type: 'tone', wave: 'square', f0: 1047, f1: 1047, dur: 0.5, gain: 0.12, delay: 0.45 },
  ],
  lost: [
    { type: 'tone', wave: 'triangle', f0: 392, f1: 392, dur: 0.25, gain: 0.25 },
    { type: 'tone', wave: 'triangle', f0: 349, f1: 349, dur: 0.25, gain: 0.25, delay: 0.27 },
    { type: 'tone', wave: 'triangle', f0: 311, f1: 311, dur: 0.25, gain: 0.25, delay: 0.54 },
    { type: 'tone', wave: 'triangle', f0: 262, f1: 240, dur: 0.7, gain: 0.25, delay: 0.81 },
  ],

  // --- warnings (heard wherever the camera is) ---
  warnAttack: [
    { type: 'tone', wave: 'sawtooth', f0: 330, f1: 330, dur: 0.3, gain: 0.12, filter: 'lowpass', q: 1 },
    { type: 'tone', wave: 'sawtooth', f0: 440, f1: 440, dur: 0.45, gain: 0.12, filter: 'lowpass', q: 1, delay: 0.3 },
  ],
  warnKeep: [
    { type: 'tone', wave: 'sine', f0: 523, f1: 520, dur: 0.9, gain: 0.25 },
    { type: 'tone', wave: 'sine', f0: 1046, f1: 1040, dur: 0.6, gain: 0.08 },
    { type: 'tone', wave: 'sine', f0: 523, f1: 520, dur: 0.9, gain: 0.25, delay: 0.6 },
  ],
  warnEngine: [
    { type: 'tone', wave: 'triangle', f0: 440, f1: 220, dur: 0.5, gain: 0.25 },
    { type: 'noise', f0: 600, f1: 200, dur: 0.4, gain: 0.3, filter: 'lowpass' },
  ],
};

/** The names, in a fixed order: a sound's number is its place here (used for the counters). */
export const SOUND_NAMES = Object.keys(SOUNDS);

/** How long sound `name` lasts, in seconds (its last layer to fall silent). */
export function soundLength(name) {
  const r = SOUNDS[name];
  let end = 0;
  if (r) for (const l of r) end = Math.max(end, (l.delay || 0) + l.dur);
  return end;
}

/** One second of white noise, shared by every noise layer (made once, at unlock). */
export function makeNoise(ctx) {
  const n = Math.floor(ctx.sampleRate || 44100);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate || 44100);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * Plays the recipe `layers` on context `ctx` into node `out` at time `t` (seconds, the context's
 * clock), with `noise` the shared noise buffer. Every source is told to stop when its layer ends,
 * so nothing is left running. Returns the time the last layer ends.
 */
export function playRecipe(ctx, layers, out, t, noise) {
  let end = t;
  for (let k = 0; k < layers.length; k++) {
    const l = layers[k];
    const t0 = t + (l.delay || 0), dur = l.dur, t1 = t0 + dur;
    const at = Math.min(l.at || 0.004, dur * 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(l.gain, t0 + at);
    g.gain.exponentialRampToValueAtTime(0.001, t1);
    let src, head;
    if (l.type === 'noise') {
      src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = l.filter || 'bandpass';
      f.Q.value = l.q || 1;
      f.frequency.setValueAtTime(l.f0, t0);
      f.frequency.exponentialRampToValueAtTime(Math.max(20, l.f1), t1);
      src.connect(f);
      head = f;
    } else {
      src = ctx.createOscillator();
      src.type = l.wave || 'sine';
      src.frequency.setValueAtTime(l.f0, t0);
      src.frequency.exponentialRampToValueAtTime(Math.max(20, l.f1), t1);
      head = src;
      if (l.filter) {
        const f = ctx.createBiquadFilter();
        f.type = l.filter;
        f.Q.value = l.q || 1;
        f.frequency.value = l.f0 * 1.5;
        src.connect(f);
        head = f;
      }
    }
    head.connect(g);
    g.connect(out);
    src.start(t0);
    src.stop(t1 + 0.02);
    if (t1 > end) end = t1;
  }
  return end;
}
