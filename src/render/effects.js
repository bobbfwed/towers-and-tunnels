// The siege's passing things, all in ONE instanced draw call of small quads (milestone 5):
//   - shots in flight: a stone (or a dark pot with a small flame) drawn as a shaded ball facing
//     the camera, gliding between ticks along the arch the rules give (shotPosition); a round
//     shadow on the ground straight under it, smaller and darker the lower it is (the shadow is
//     what makes its height readable); a short dotted trail where it was a moment ago;
//   - the hit: a ring of dust spreading, clods of earth and stone thrown up, puffs of dust; a fire
//     pot adds a flash and flames for about a second;
//   - rings lying on the ground that the page sets (setMarks): where each of the player's weapons
//     last landed a shot, fading over about 20 seconds, and the countdown ring round a keep that
//     enemy fighters hold.
//
// Three parts share one buffer: the shots (rewritten every frame, but only while shots fly), the
// hits (written once when a shot lands; they move by themselves in the shader, from their start
// tick, speed and fall), the page's rings (written when they change). Nothing is rebuilt or
// uploaded while nothing changes, and nothing is drawn when there is nothing.
//
// Record (16 floats): x y z size; vx vy vz fall (per tick: a hit's clods fly and fall); r g b a;
// start tick, life in ticks (0: for ever), shape, a free number. The shader's clock is the
// simulation's tick (plus the fraction between ticks), so a paused game holds still.

import { SHOT_FP, AMMO_FIREPOT, LEVELS } from '../sim/constants.js';
import { SHOT_FLYING } from '../sim/engine-store.js';
import { shotPosition } from '../sim/engines.js';
import { createVariants, createBuffer, VIEW_GLSL, setViewUniforms } from './gl.js';
import { surfaceHeight } from './mesher.js';
import { visibleTo, SEE_SHOT } from './fog.js';

const FLOATS = 16;
export const FX_BALL = 0, FX_BLOB = 1, FX_RING = 2, FX_FLAME = 3, FX_FLASH = 4, FX_DOT = 5,
  FX_ARC = 6, FX_CLOD = 7, FX_DUST = 8, FX_LANDING = 9;
const HITS_MAX = 480;       // records of hits kept at most (a fixed budget; the oldest go first)
const TRAIL_DOTS = 6;       // dots behind each shot
const TRAIL_GAP = 1.4;      // ticks between them

const VS = `#version 300 es
layout(location = 0) in vec2 aCorner;   // -1..1
layout(location = 1) in vec4 iPos;      // x y z size
layout(location = 2) in vec4 iVel;      // velocity per tick, fall per tick squared
layout(location = 3) in vec4 iColour;
layout(location = 4) in vec4 iTime;     // start tick, life, shape, a free number
uniform mat4 uViewProj;
uniform float uTick;
uniform vec3 uRight;
uniform vec3 uUp;
out vec2 vUv;
out vec4 vColour;
out vec3 vWorld;
flat out int vShape;
out float vK;
flat out float vFree;
void main() {
  int s = int(iTime.z + 0.5);
  float age = uTick - iTime.x, life = iTime.y;
  if (age < 0.0 || (life > 0.0 && age > life)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float k = life > 0.0 ? age / life : 0.0;
  bool flat_ = s == 1 || s == 2 || s == 5 || s == 6 || s == 9;
  vec3 p = iPos.xyz;
  float size = iPos.w, a = iColour.a;
  if (!flat_) p += iVel.xyz * age - vec3(0.0, 0.0, 0.5 * iVel.w * age * age);
  // A clod that has fallen back below where it started has landed: gone.
  if (s == 7 && p.z < iPos.z - 0.35) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (s == 2) { size *= mix(0.3, 1.0, sqrt(k)); a *= (1.0 - k) * (1.0 - k); }
  else if (s == 8) { size *= mix(0.45, 1.25, k); a *= 1.0 - k; }
  else if (s == 4) { size *= mix(0.6, 1.5, k); a *= (1.0 - k) * (1.0 - k); }
  else if (s == 3) { size *= (1.0 - 0.55 * k) * (0.82 + 0.18 * sin(uTick * 1.7 + iTime.w * 9.0)); a *= 1.0 - smoothstep(0.65, 1.0, k); }
  else if (s == 7) { a *= 1.0 - smoothstep(0.8, 1.0, k); }
  else if (s == 9) { a *= pow(1.0 - k, 0.7); }
  vUv = aCorner;
  vColour = vec4(iColour.rgb, a);
  vShape = s;
  vK = k;
  vFree = iTime.w;
  vec3 w = flat_ ? p + vec3(aCorner * size, 0.0) : p + (uRight * aCorner.x + uUp * aCorner.y) * size;
  vWorld = w;
  gl_Position = uViewProj * vec4(w, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vColour;
in vec3 vWorld;
flat in int vShape;
in float vK;
flat in float vFree;
out vec4 outColour;
${VIEW_GLSL}
void main() {
  CUT_AWAY(vWorld);
  float d = length(vUv);
  vec3 c = vColour.rgb;
  float a = vColour.a;
  int s = vShape;
  if (s == 0) {
    // A ball, lit from the upper left, with a dark rim.
    if (d > 1.0) discard;
    vec3 n = vec3(vUv.x, vUv.y, sqrt(max(0.0, 1.0 - d * d)));
    float l = max(dot(n, normalize(vec3(-0.45, 0.55, 0.7))), 0.0);
    c = c * (0.38 + 0.75 * l) + pow(l, 18.0) * 0.35;
    c = mix(c, c * 0.35, smoothstep(0.78, 0.98, d));
    a *= 1.0 - smoothstep(0.92, 1.0, d);
  } else if (s == 1) {
    a *= 1.0 - smoothstep(0.25, 1.0, d);
  } else if (s == 2) {
    a *= 1.0 - smoothstep(0.0, 0.2, abs(d - 0.78));
  } else if (s == 3) {
    // A flame: a teardrop, yellow at the heart, orange to red at the edge.
    vec2 q = vec2(vUv.x * (1.25 + 0.55 * vUv.y), vUv.y + 0.35);
    float f = length(vec2(q.x, q.y * (q.y > 0.0 ? 0.62 : 1.0)));
    if (f > 0.72) discard;
    c = mix(vec3(1.0, 0.95, 0.55), vec3(0.95, 0.28, 0.08), smoothstep(0.1, 0.7, f));
    a *= 1.0 - smoothstep(0.55, 0.72, f);
  } else if (s == 4) {
    a *= pow(max(0.0, 1.0 - d), 1.6);
    c = mix(vec3(1.0, 1.0, 0.85), c, d);
  } else if (s == 5) {
    if (d > 1.0) discard;
    c = mix(c, c * 0.3, smoothstep(0.55, 0.8, d));
    a *= 1.0 - smoothstep(0.85, 1.0, d);
  } else if (s == 6) {
    // The countdown ring round a keep: what is left of the time, clockwise from the north.
    float band = 1.0 - smoothstep(0.06, 0.1, abs(d - 0.86));
    if (band <= 0.0) discard;
    float ang = atan(vUv.x, -vUv.y) / 6.2831853;
    if (ang < 0.0) ang += 1.0;
    float left = ang < 1.0 - vK ? 1.0 : 0.22;
    float tick = step(0.985, fract(ang * 12.0));
    c = mix(c, vec3(1.0), tick * 0.6);
    a *= band * left;
  } else if (s == 7) {
    // A clod: a lumpy dark blob.
    float r = 0.75 + 0.2 * sin(atan(vUv.y, vUv.x) * 3.0 + vFree * 11.0);
    if (d > r) discard;
    c = c * (0.7 + 0.4 * (1.0 - d));
  } else if (s == 8) {
    a *= pow(max(0.0, 1.0 - d), 1.3) * 0.8;
  } else {
    // Where a shot landed: two thin rings and four short ticks pointing in.
    float r1 = 1.0 - smoothstep(0.03, 0.08, abs(d - 0.85));
    float r2 = 1.0 - smoothstep(0.02, 0.06, abs(d - 0.45));
    vec2 q = abs(vUv);
    float ticks = (q.x < 0.05 && q.y > 0.5 && q.y < 0.75) || (q.y < 0.05 && q.x > 0.5 && q.x < 0.75) ? 1.0 : 0.0;
    float m = max(max(r1, r2 * 0.8), ticks);
    if (m <= 0.0) discard;
    float rim = 1.0 - smoothstep(0.0, 0.05, abs(d - 0.85) - 0.07);
    c = mix(c * 0.25, c, m);
    a *= max(m, rim * 0.5);
  }
  if (a < 0.004) discard;
  outColour = vec4(c, a);
}`;

const QUAD = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);

/**
 * fv: the fog view (fog.js), or null: other players' shots and their hits show only where the
 * player watches.
 */
export function createEffectsLayer(gl, world, fv = null) {
  const progs = createVariants(gl, VS, FS, ['uViewProj', 'uTick', 'uRight', 'uUp']);
  progs.get(0);
  gl.bindVertexArray(null);
  const quadVbo = createBuffer(gl, gl.ARRAY_BUFFER, QUAD);
  const quadIbo = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, QUAD_INDICES);
  const instances = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  for (let k = 0; k < 4; k++) {
    gl.enableVertexAttribArray(1 + k);
    gl.vertexAttribPointer(1 + k, 4, gl.FLOAT, false, FLOATS * 4, k * 16);
    gl.vertexAttribDivisor(1 + k, 1);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadIbo);
  gl.bindVertexArray(null);

  // CPU copies: the shots (every frame while shots fly), the hits, the page's marks by name.
  let shots = new Float32Array(64 * FLOATS), shotN = 0;
  const hits = new Float32Array(HITS_MAX * FLOATS);
  let hitN = 0, hitsEnd = -1;              // when the last hit is over (tick)
  const marks = new Map();                 // name -> { data, n }
  let all = new Float32Array(256 * FLOATS), gpuFloats = 0, total = 0, fixedN = 0, fixedDirty = false;
  const stats = { shots: 0, hits: 0, marks: 0, uploads: 0 };

  // What was flying last frame, to notice landings: per shot slot, its start and where it was.
  let known = new Int32Array(64).fill(-1), seenX0 = new Int32Array(64), seenDist = new Int32Array(64);
  let seenAmmo = new Uint8Array(64), seenOwner = new Uint8Array(64);
  const P = new Float64Array(3), G = new Float64Array(3);

  /** One record into array `a` at record `i`. */
  function put(a, i, x, y, z, size, vx, vy, vz, fall, r, g, b, alpha, t0, life, shape, free) {
    const o = i * FLOATS;
    a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = size;
    a[o + 4] = vx; a[o + 5] = vy; a[o + 6] = vz; a[o + 7] = fall;
    a[o + 8] = r / 255; a[o + 9] = g / 255; a[o + 10] = b / 255; a[o + 11] = alpha;
    a[o + 12] = t0; a[o + 13] = life; a[o + 14] = shape; a[o + 15] = free;
  }
  function pushShot(...v) {
    if ((shotN + 1) * FLOATS > shots.length) { const b = new Float32Array(shots.length * 2); b.set(shots); shots = b; }
    put(shots, shotN++, ...v);
  }
  function pushHit(...v) {
    if (hitN === HITS_MAX) {
      // The budget is full: the oldest go.
      hits.copyWithin(0, 64 * FLOATS, HITS_MAX * FLOATS);
      hitN -= 64;
    }
    put(hits, hitN++, ...v);
  }

  const ground = (x, y) => surfaceHeight(world, Math.max(0, Math.min(world.width - 0.01, x)), Math.max(0, Math.min(world.height - 0.01, y)), G);

  /**
   * A shot landed at (x, y, z) (tiles, levels): earth and stones thrown up, a ring of dust; a
   * fire pot adds a flash and flames. radius: its blast radius (cells).
   */
  function burst(x, y, z, radius, firepot, tick) {
    const r = Math.max(1, radius);
    pushHit(x, y, z + 0.1, r + 1.2, 0, 0, 0, 0, 214, 196, 160, 0.85, tick, 26, FX_RING, 0);
    pushHit(x, y, z + 0.08, r * 0.9, 0, 0, 0, 0, 52, 40, 30, 0.55, tick, 60, FX_BLOB, 0);
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * Math.PI * 2, sp = 0.05 + Math.random() * 0.09 * r * 0.6;
      const stone = k % 3 === 0;
      pushHit(x, y, z + 0.3, 0.16 + Math.random() * 0.14, Math.cos(a) * sp, Math.sin(a) * sp, 0.22 + Math.random() * 0.2, 0.022,
        stone ? 150 : 112, stone ? 148 : 86, stone ? 144 : 58, 1, tick, 34, FX_CLOD, Math.random());
    }
    for (let k = 0; k < 5; k++) {
      const a = Math.random() * Math.PI * 2, d = Math.random() * r * 0.6;
      pushHit(x + Math.cos(a) * d, y + Math.sin(a) * d, z + 0.5, 0.9 + Math.random() * 0.6 * r, Math.cos(a) * 0.015, Math.sin(a) * 0.015, 0.03, 0,
        196, 180, 150, 0.6, tick + k, 40, FX_DUST, 0);
    }
    if (firepot) {
      pushHit(x, y, z + 0.8, r + 1.5, 0, 0, 0, 0, 255, 196, 90, 1, tick, 8, FX_FLASH, 0);
      for (let k = 0; k < 7; k++) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * r * 0.8;
        const fx = x + Math.cos(a) * d, fy = y + Math.sin(a) * d;
        pushHit(fx, fy, ground(fx, fy) + 0.45, 0.45 + Math.random() * 0.35, 0, 0, 0.004, 0, 255, 160, 60, 1, tick + (k & 3), 20 + (k % 3) * 2, FX_FLAME, Math.random());
      }
    }
    hitsEnd = Math.max(hitsEnd, tick + 64);
    fixedDirty = true;
  }

  /** Where shot s would be at fraction t of a tick count, from its public arch (not secret). */
  function shotAtTime(sh, s, t, out) {
    const span = sh.span[s], dist = sh.dist[s];
    out[0] = (sh.x0[s] + (dist * sh.sin[s] * t) / (1024 * span)) / SHOT_FP;
    out[1] = (sh.y0[s] + (-dist * sh.cos[s] * t) / (1024 * span)) / SHOT_FP;
    out[2] = (sh.z0[s] + (4 * sh.arch[s] * t * (span - t)) / (span * span)) / SHOT_FP;
    return out;
  }

  /**
   * Once a frame: the shots in flight (and the hits of those that landed since the last frame).
   * alpha: how far between this tick and the next.
   */
  function update(alpha) {
    const sh = world.shots, tick = world.tick;
    if (known.length < sh.capacity) {
      const k = new Int32Array(sh.capacity).fill(-1); k.set(known); known = k;
      const a = new Int32Array(sh.capacity); a.set(seenX0); seenX0 = a;
      const b = new Int32Array(sh.capacity); b.set(seenDist); seenDist = b;
      const c = new Uint8Array(sh.capacity); c.set(seenAmmo); seenAmmo = c;
      const o = new Uint8Array(sh.capacity); o.set(seenOwner); seenOwner = o;
    }
    // Landings: a shot seen last frame that is gone (or whose slot holds another shot now).
    for (let s = 0; s < known.length; s++) {
      if (known[s] < 0) continue;
      const same = s < sh.count && sh.state[s] === SHOT_FLYING && sh.x0[s] === seenX0[s] && sh.dist[s] === seenDist[s];
      if (same) continue;
      // Where it went on to: one tick further along its arch, no lower than the ground there.
      if (lastPos[s * 3] >= 0) {
        const x = lastPos[s * 3], y = lastPos[s * 3 + 1];
        if (x > 0 && y > 0 && x < world.width && y < world.height && visibleTo(fv, SEE_SHOT, seenOwner[s], x, y)) {
          const gz = ground(x, y);
          const z = Math.max(Math.min(lastPos[s * 3 + 2], LEVELS), gz);
          burst(x, y, z, lastRadius[s], seenAmmo[s] === AMMO_FIREPOT, tick);
        }
      }
      known[s] = -1;
    }
    shotN = 0;
    for (let s = 0; s < sh.count; s++) {
      if (sh.state[s] !== SHOT_FLYING) continue;
      if (known[s] < 0) { known[s] = 1; seenX0[s] = sh.x0[s]; seenDist[s] = sh.dist[s]; seenAmmo[s] = sh.ammo[s]; seenOwner[s] = sh.owner[s]; }
      shotPosition(world, s, alpha, P);
      const x = P[0], y = P[1], z = P[2];
      // Remember where it goes next (for the hit, if it lands before the next frame).
      const t = sh.t[s];
      shotAtTime(sh, s, t + 1, G);
      growLast(s);
      lastPos[s * 3] = G[0]; lastPos[s * 3 + 1] = G[1]; lastPos[s * 3 + 2] = G[2];
      lastRadius[s] = sh.radius[s];
      // Another player's shot shows only over land the player watches (the fog of war).
      if (!visibleTo(fv, SEE_SHOT, sh.owner[s], x, y)) continue;
      const pot = sh.ammo[s] === AMMO_FIREPOT;
      // Bigger than life, so it reads at the normal zoom; a trebuchet throws two units at once.
      const size = (pot ? 0.44 : 0.4) * (sh.arch[s] * 3 > sh.dist[s] ? 1.25 : 1);
      // The shadow, straight under it on the ground: small and dark close to it, wide and pale high up.
      if (x > 0 && y > 0 && x < world.width && y < world.height) {
        const gz = ground(x, y), h = Math.max(0, z - gz);
        pushShot(x, y, gz + 0.07, 0.32 + h * 0.025, 0, 0, 0, 0, 20, 22, 18, Math.max(0.16, 0.62 / (1 + h * 0.06)), 0, 0, FX_BLOB, 0);
      }
      // The trail: dots where it was a moment ago.
      for (let k = 1; k <= TRAIL_DOTS; k++) {
        const tt = t - 1 + alpha - k * TRAIL_GAP;
        if (tt < 0) break;
        shotAtTime(sh, s, tt, G);
        pushShot(G[0], G[1], G[2], 0.15 - k * 0.014, 0, 0, 0, 0, 255, 250, 238, 0.9 - k * 0.12, 0, 0, FX_BALL, 0);
      }
      pushShot(x, y, z, size, 0, 0, 0, 0, pot ? 70 : 150, pot ? 54 : 146, pot ? 48 : 140, 1, 0, 0, FX_BALL, 0);
      if (pot) pushShot(x, y, z + size * 0.9, size * 0.9, 0, 0, 0, 0, 255, 150, 50, 1, 0, 0, FX_FLAME, s * 0.37);
    }
    // The hits are over: drop them.
    if (hitN && tick > hitsEnd) { hitN = 0; fixedDirty = true; }
    upload();
    stats.shots = shotN; stats.hits = hitN;
  }

  let lastPos = new Float64Array(64 * 3).fill(-1), lastRadius = new Uint8Array(64);
  function growLast(s) {
    if (s * 3 + 2 < lastPos.length) return;
    const a = new Float64Array(Math.max(lastPos.length * 2, (s + 1) * 3)).fill(-1); a.set(lastPos); lastPos = a;
    const b = new Uint8Array(a.length / 3); b.set(lastRadius); lastRadius = b;
  }

  /**
   * Sets the page's marks named `name` (replacing the earlier ones): a list of { x, y, z, size,
   * rgb: [r, g, b], alpha, t0, life, shape } (FX_LANDING, FX_ARC...). An empty list clears them.
   */
  function setMarks(name, list) {
    const n = list ? list.length : 0;
    const old = marks.get(name);
    if (!n && !old) return;
    if (!n) { marks.delete(name); fixedDirty = true; return; }
    const data = new Float32Array(n * FLOATS);
    list.forEach((m, i) => put(data, i, m.x, m.y, m.z, m.size, 0, 0, 0, 0, m.rgb[0], m.rgb[1], m.rgb[2], m.alpha ?? 1, m.t0 ?? 0, m.life ?? 0, m.shape, m.free ?? 0));
    marks.set(name, { data, n });
    fixedDirty = true;
  }

  /** Lays out the buffer: hits and marks first (rarely changed), then the shots (every frame). */
  function upload() {
    let markN = 0;
    for (const m of marks.values()) markN += m.n;
    const fixedWanted = hitN + markN;
    total = fixedWanted + shotN;
    if (all.length < total * FLOATS) { all = new Float32Array(Math.max(total * FLOATS, all.length * 2)); fixedDirty = true; }
    let from = fixedN;
    if (fixedDirty) {
      all.set(hits.subarray(0, hitN * FLOATS), 0);
      let o = hitN;
      for (const m of marks.values()) { all.set(m.data, o * FLOATS); o += m.n; }
      fixedN = fixedWanted;
      from = 0;
    }
    if (shotN) all.set(shots.subarray(0, shotN * FLOATS), fixedN * FLOATS);
    if (!fixedDirty && shotN === 0 && lastShotN === 0) return;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    if (gpuFloats < total * FLOATS) {
      gpuFloats = all.length;
      gl.bufferData(gl.ARRAY_BUFFER, gpuFloats * 4, gl.DYNAMIC_DRAW);
      from = 0;
    }
    if (total > from) gl.bufferSubData(gl.ARRAY_BUFFER, from * FLOATS * 4, all, from * FLOATS, (total - from) * FLOATS);
    fixedDirty = false;
    lastShotN = shotN;
    stats.uploads++;
    stats.marks = markN;
  }
  let lastShotN = 0;

  /** Draws everything: blended, depth-tested, no depth writes. view: see renderer.js. */
  function draw(cam, alpha, rstats, view) {
    if (total === 0) return;
    const { program, u } = progs.get(view ? view.variant : 0);
    gl.useProgram(program);
    if (view && view.variant !== 0) setViewUniforms(gl, u, view);
    gl.uniformMatrix4fv(u.uViewProj, false, cam.viewProj);
    gl.uniform1f(u.uTick, world.tick + alpha);
    gl.uniform3f(u.uRight, cam.right[0], cam.right[1], cam.right[2]);
    gl.uniform3f(u.uUp, cam.up[0], cam.up[1], cam.up[2]);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-2, -8);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, total);
    gl.bindVertexArray(null);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    rstats.drawCalls++;
    rstats.triangles += total * 2;
  }

  return { update, draw, setMarks, burst, stats, get count() { return total; } };
}
