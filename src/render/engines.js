// Draws the siege weapons and their assembly sites (milestone 5), all in ONE instanced draw call
// of boxes from the models in engine-models.js: a site that fills up as its timber comes in, a
// catapult, a trebuchet, each with the owner's colour on it. A weapon is turned to the direction
// and degrees it has been ORDERED to (never anything secret). When it fires, its arm swings over
// and is wound back: the shader works the arm's tilt out from the tick of its last shot, so a
// weapon costs nothing per frame between changes. Wear shows as a lean and, near the end, missing
// boards.
//
// The boxes here can tilt (boxes.js only turns about the vertical), so this layer has its own
// small program. One copy (100 bytes): the weapon's foot and turn; its lean, the part's tilt, the
// tick of the last shot and how the part moves (0 fixed, 1 on the arm, 2 hanging from the arm);
// the arm's axle and how far a part hangs; the part's place and the arm's swing; its size and
// taper; the arm's timing; its colour.
//
// The batch is rebuilt only when something it shows changes (a weapon appears or goes, a site
// gets a delivery, the orders change, a shot is fired, the ground under it changes); a small key
// is worked out every few frames to notice that.

import { ENGINES, RESOURCES } from '../sim/constants.js';
import { ENGINE_NONE, ENGINE_READY } from '../sim/engine-store.js';
import { createVariants, createBuffer, LIGHT_GLSL, LIGHT_UNIFORMS, setLightUniforms, VIEW_GLSL, setViewUniforms } from './gl.js';
import { COLOURS, TEAM_COLOURS } from './models.js';
import { ENGINE_MODELS, SITE_MODELS, siteStage } from './engine-models.js';
import { surfaceCorners } from './mesher.js';
import { visibleTo, SEE_WEAPON } from './fog.js';

const FLOATS = 24;
const BYTES = FLOATS * 4 + 4;
const STRIDE = BYTES / 4;          // a copy, in floats (its colour bytes take the last one)
const CHECK_EVERY = 3;             // frames between looks for changes
const RES_COUNT = RESOURCES.length;
const COST_SUM = ENGINES.map((k) => k.cost.reduce((a, v) => a + v, 0));
const DEG = Math.PI / 180;
const WEAR_LEAN_PCT = 35, WEAR_BOARDS_PCT = 15;

const VS = `#version 300 es
layout(location = 0) in vec3 aCorner;
layout(location = 1) in vec4 iFoot;    // foot x y z, turn
layout(location = 2) in vec4 iMove;    // lean, tilt, tick of the last shot, how it moves
layout(location = 3) in vec4 iPivot;   // the arm's axle (from the foot), how far it hangs
layout(location = 4) in vec4 iAt;      // the part's place, the arm's swing
layout(location = 5) in vec4 iSize;    // size, taper
layout(location = 6) in vec4 iTiming;  // the arm: rise, hold, back (ticks)
layout(location = 7) in vec4 iColour;
uniform mat4 uViewProj;
uniform float uTick;
out vec3 vWorld;
flat out vec3 vColour;
out float vFoot;
vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); }
void main() {
  vec3 l = aCorner;
  l.xy *= 1.0 - iSize.w * l.z;
  l *= iSize.xyz;
  float how = iMove.w;
  float swing = 0.0, age = uTick - iMove.z;
  if (how > 0.5 && age >= 0.0) {
    float rise = iTiming.x, hold = iTiming.y, back = iTiming.z;
    float k = age < rise ? smoothstep(0.0, rise, age) : age < rise + hold ? 1.0 : 1.0 - smoothstep(rise + hold, rise + hold + back, age);
    swing = iAt.w * k;
  }
  vec3 m;
  if (how < 0.5) {
    // Fixed: tilted about its own middle.
    l.z -= iSize.z * 0.5;
    m = rotX(l, iMove.y) + iAt.xyz + vec3(0.0, 0.0, iSize.z * 0.5);
  } else if (how < 1.5) {
    // On the arm: turns with it about the axle.
    m = iPivot.xyz + rotX(l + iAt.xyz, iMove.y + swing);
  } else {
    // Hanging from the arm: its point moves with the arm, the part stays upright below it.
    m = iPivot.xyz + rotX(iAt.xyz, iMove.y + swing) + l - vec3(0.0, 0.0, iSize.z + iPivot.w);
  }
  // Worn: the whole weapon leans to one side about its foot.
  float cl = cos(iMove.x), sl = sin(iMove.x);
  m = vec3(m.x * cl - m.z * sl, m.y, m.x * sl + m.z * cl);
  float c = cos(iFoot.w), s = sin(iFoot.w);
  vec3 world = iFoot.xyz + vec3(c * m.x - s * m.y, s * m.x + c * m.y, m.z);
  vWorld = world;
  vColour = iColour.rgb;
  vFoot = aCorner.z;
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vWorld;
flat in vec3 vColour;
in float vFoot;
out vec4 outColour;
${VIEW_GLSL}
${LIGHT_GLSL}
void main() {
  CUT_AWAY(vWorld);
  vec3 n = flatNormal(vWorld);
  vec3 c = lit(vColour, n) * (0.84 + 0.16 * vFoot);
  outColour = vec4(ghost(hazed(c, vWorld)), 1.0);
}`;

const CORNERS = new Float32Array([
  -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
  -0.5, -0.5, 1, 0.5, -0.5, 1, 0.5, 0.5, 1, -0.5, 0.5, 1,
]);
const INDICES = new Uint16Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);

/** fv: the fog view (fog.js), or null: other players' weapons show only where the player watches. */
export function createEngineLayer(gl, world, look, fv = null) {
  const engineVisible = (e) => visibleTo(fv, SEE_WEAPON, world.engines.owner[e], world.engines.x[e], world.engines.y[e]);
  const progs = createVariants(gl, VS, FS, ['uViewProj', 'uTick', ...LIGHT_UNIFORMS]);
  progs.get(0);
  gl.bindVertexArray(null);
  const cornerVbo = createBuffer(gl, gl.ARRAY_BUFFER, CORNERS);
  const ibo = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, INDICES);
  const instances = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, cornerVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  for (let k = 0; k < 6; k++) {
    gl.enableVertexAttribArray(1 + k);
    gl.vertexAttribPointer(1 + k, 4, gl.FLOAT, false, BYTES, k * 16);
    gl.vertexAttribDivisor(1 + k, 1);
  }
  gl.enableVertexAttribArray(7);
  gl.vertexAttribPointer(7, 4, gl.UNSIGNED_BYTE, true, BYTES, FLOATS * 4);
  gl.vertexAttribDivisor(7, 1);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bindVertexArray(null);

  let cap = 256, buf = new ArrayBuffer(cap * BYTES), f32 = new Float32Array(buf), u8 = new Uint8Array(buf);
  let count = 0, gpuBytes = 0, builtKey = -1, frames = 0;
  const corners = [0, 0, 0, 0];
  const stats = { copies: 0, rebuilds: 0 };

  function grow() {
    cap *= 2;
    const nb = new ArrayBuffer(cap * BYTES), n8 = new Uint8Array(nb);
    n8.set(u8.subarray(0, count * BYTES));
    buf = nb; f32 = new Float32Array(nb); u8 = n8;
  }

  /** Delivered units of site e. */
  function siteGot(e) {
    const got = world.engines.got;
    let s = 0;
    for (let r = 0; r < RES_COUNT; r++) s += got[e * RES_COUNT + r];
    return s;
  }

  /** A key that changes when anything drawn changes. */
  function keyNow() {
    const en = world.engines, W = world.width;
    let h = en.count | 0;
    for (let e = 0; e < en.count; e++) {
      const st = en.state[e];
      if (st === ENGINE_NONE) continue;
      const kind = en.kind[e];
      const pct = st === ENGINE_READY ? ((en.shotsLeft[e] * 100) / ENGINES[kind].shots) | 0 : 100;
      const wear = pct < WEAR_LEAN_PCT ? 1 + ((pct / 5) | 0) : 0;
      const stage = st === ENGINE_READY ? 9 : siteStage(siteGot(e), COST_SUM[kind]);
      const v = [e, st, kind, en.owner[e], en.x[e], en.y[e], en.dir[e], en.deg[e], en.fired[e], wear, stage, world.top[en.y[e] * W + en.x[e]], engineVisible(e) ? 1 : 0];
      for (const x of v) h = (Math.imul(h, 31) + x) | 0;
    }
    return h;
  }

  function build() {
    const en = world.engines;
    count = 0;
    for (let e = 0; e < en.count; e++) {
      const st = en.state[e];
      if (st === ENGINE_NONE || !engineVisible(e)) continue;
      const kind = en.kind[e], ready = st === ENGINE_READY, row = ENGINES[kind];
      const model = ready ? ENGINE_MODELS[kind] : SITE_MODELS[kind][siteStage(siteGot(e), COST_SUM[kind])];
      surfaceCorners(world, en.x[e], en.y[e], corners);
      const fz = Math.max(corners[0], corners[1], corners[2], corners[3]);
      // Turned to the ordered direction: its +y (where it throws) along dir * 45 + degrees.
      const yaw = ((ready ? en.dir[e] * 45 + en.deg[e] : en.dir[e] * 45) * DEG) + Math.PI;
      const pct = ready ? (en.shotsLeft[e] * 100) / row.shots : 100;
      const lean = pct < WEAR_LEAN_PCT ? ((WEAR_LEAN_PCT - pct) / WEAR_LEAN_PCT) * 0.14 * (e & 1 ? 1 : -1) : 0;
      const boardsGone = pct < WEAR_BOARDS_PCT;
      // The tick of its last shot, from the reload time still to run (not secret).
      const fired = ready && en.fired[e] > 0 && en.reload[e] > 0 ? world.tick - (row.reload - en.reload[e]) : -1e9;
      const team = TEAM_COLOURS[en.owner[e] % TEAM_COLOURS.length];
      let b = 0;
      const sc = model.scale || 1;
      for (const p of model.parts) {
        if (p.board && boardsGone && (b++ & 1) === 0) continue;
        if (count === cap) grow();
        const o = count * STRIDE, ob = count * BYTES + FLOATS * 4;
        const how = p.arm || 0;
        f32[o] = en.x[e] + 0.5; f32[o + 1] = en.y[e] + 0.5; f32[o + 2] = fz; f32[o + 3] = yaw;
        f32[o + 4] = lean; f32[o + 5] = how ? model.rest : (p.pitch || 0); f32[o + 6] = fired; f32[o + 7] = how;
        f32[o + 8] = model.pivot[0] * sc; f32[o + 9] = model.pivot[1] * sc; f32[o + 10] = model.pivot[2] * sc; f32[o + 11] = (p.hang || 0) * sc;
        f32[o + 12] = p.at[0] * sc; f32[o + 13] = p.at[1] * sc; f32[o + 14] = p.at[2] * sc; f32[o + 15] = model.throw;
        f32[o + 16] = p.size[0] * sc; f32[o + 17] = p.size[1] * sc; f32[o + 18] = p.size[2] * sc; f32[o + 19] = p.taper || 0;
        f32[o + 20] = model.rise; f32[o + 21] = model.hold; f32[o + 22] = model.back; f32[o + 23] = 0;
        const c = p.colour === 'team' ? team : COLOURS[p.colour] || [255, 0, 255];
        // Each weapon's timber a shade different from the next one's.
        const shade = p.colour === 'team' ? 1 : 0.94 + ((e * 7) % 5) * 0.03;
        u8[ob] = Math.min(255, c[0] * shade); u8[ob + 1] = Math.min(255, c[1] * shade); u8[ob + 2] = Math.min(255, c[2] * shade); u8[ob + 3] = 255;
        count++;
      }
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    if (count * BYTES > gpuBytes) { gpuBytes = cap * BYTES; gl.bufferData(gl.ARRAY_BUFFER, gpuBytes, gl.DYNAMIC_DRAW); }
    if (count) gl.bufferSubData(gl.ARRAY_BUFFER, 0, u8, 0, count * BYTES);
    stats.copies = count;
    stats.rebuilds++;
  }

  function update() {
    if (frames++ % CHECK_EVERY !== 0) return;
    const k = keyNow();
    if (k === builtKey) return;
    builtKey = k;
    build();
  }

  function draw(cam, alpha, rstats, view) {
    if (count === 0) return;
    const { program, u } = progs.get(view ? view.variant : 0);
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.uViewProj, false, cam.viewProj);
    gl.uniform1f(u.uTick, world.tick + alpha);
    setLightUniforms(gl, u, cam, look);
    if (view && view.variant !== 0) setViewUniforms(gl, u, view);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, INDICES.length, gl.UNSIGNED_SHORT, 0, count);
    gl.bindVertexArray(null);
    rstats.drawCalls++;
    rstats.triangles += count * 12;
  }

  return { update, draw, stats, get count() { return count; } };
}
