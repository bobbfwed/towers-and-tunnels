// The fog of war on the graphics card (milestone 6): the fog texture, and the bank of cloud over
// the land the player has never seen.
//
// The fog texture has one texel per tile (fog.js writes the bytes): the state a tile eases from
// and the state it has now, each as "seen" and "watched". It stays bound to its own texture unit
// (FOG_FRAME.unit in gl.js), so the ground, the water and the box models read it with no binding
// per draw: they grey what is not watched and turn what was never seen the cloud's colour. It is
// written only when the rules' sight changed (world.sightVersion of the player, per chunk), and
// only for the chunks that changed (and those still easing from the change before). The easing is
// a single number per frame: nothing else is done per frame.
//
// The cloud is one mesh over the whole map, one draw call: a grid of vertices a couple of tiles
// apart, nudged off the grid and given a height each (lumps of two sizes), drawn flat-shaded like
// the rest of the world. Its vertex shader reads the fog texture: where the land was never seen
// the vertex stands a few levels above the highest ground near it, where it was seen it sinks
// below the lowest, under the ground, where the depth test hides it. The bank therefore rises out
// of the ground at the edge of what was seen, with a lumpy edge, and settles into the ground as
// tiles are seen (over the same third of a second as the texture). The heights near the ground
// follow the ground: they are worked out again for a chunk whose ground changed.

import { CHUNK } from '../sim/constants.js';
import { createVariants, LIGHT_GLSL, LIGHT_UNIFORMS, setLightUniforms, VIEW_GLSL, setViewUniforms, FOG_FRAME } from './gl.js';
import { writeFogTexels } from './fog.js';
import { groundTop } from './ground.js';
import { sightVersionOf } from '../sim/sight.js';

const EASE_MS = 333;          // a change in sight eases in over this long
const HEIGHT_EVERY_MS = 200;  // the cloud's heights are sent again at most this often

const VS = `#version 300 es
layout(location = 0) in vec4 aPos;     // x, y, seed (0..1), lump height
layout(location = 1) in vec2 aHeight;  // highest ground near the vertex + 1, lowest - 2.5
uniform mat4 uViewProj;
uniform highp sampler2D uFogTex;
uniform vec3 uFogInfo;
uniform float uTime;
out vec3 vWorld;
out float vFoot;
flat out float vSeed;
void main() {
  vec4 f = texture(uFogTex, aPos.xy / uFogInfo.xy);
  float cover = 1.0 - mix(f.r, f.b, uFogInfo.z);
  // A ragged edge: each vertex rises at its own point of the change.
  float s = smoothstep(0.42, 0.86, cover + (aPos.z - 0.5) * 0.2);
  // A slow swell, so the bank is not quite still.
  float top = aHeight.x + aPos.w + 0.25 * sin(uTime * 0.5 + aPos.z * 6.2832);
  vec3 world = vec3(aPos.xy, mix(aHeight.y, top, s));
  vWorld = world;
  vFoot = aHeight.y + 2.5; // the lowest ground near it
  vSeed = aPos.z;
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

// Blended only at its foot: the last level or two above the ground fade out, so the bank rises
// out of a haze instead of standing on the grass with a hard line.
const FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in float vFoot;
flat in float vSeed;
out vec4 outColour;
${VIEW_GLSL}
${LIGHT_GLSL}
void main() {
  CUT_AWAY(vWorld);
  vec3 n = flatNormal(vWorld);
  float sun = max(dot(n, uSun), 0.0);
  // Tops bright, flanks blue-grey in their own shade, each facet a shade apart.
  float k = clamp(0.3 + 0.38 * n.z + 0.4 * sun, 0.0, 1.0);
  vec3 c = mix(CLOUD_SHADE, CLOUD_LIGHT, k) * (0.98 + 0.04 * vSeed);
  float a = smoothstep(vFoot - 0.6, vFoot + 3.2, vWorld.z);
  // Where it thins out at the foot it is a pale mist, not a shadowed flank.
  c = mix(FOG_CLOUD, c, a);
  outColour = vec4(ghost(hazed(c, vWorld)), a);
}`;

function hash(a, b, c) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Smooth value noise 0..1 at (x, y), lattice of 1: for the lumps. */
function noise(x, y, salt) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, salt), b = hash(ix + 1, iy, salt), c = hash(ix, iy + 1, salt), d = hash(ix + 1, iy + 1, salt);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** The colour as GLSL, from 0..255 values. */
export const glslColour = (c) => `vec3(${(c[0] / 255).toFixed(4)}, ${(c[1] / 255).toFixed(4)}, ${(c[2] / 255).toFixed(4)})`;

/**
 * The defines the fog adds to every program (gl.js setShaderDefines), from the palette's fog
 * section: FOG on, the cloud's colours, and how a tile not watched now is greyed.
 */
export function fogDefines(look) {
  const f = look.fog;
  return '#define FOG 1\n'
    + `#define FOG_CLOUD ${glslColour(f.ground)}\n`
    + `#define CLOUD_LIGHT ${glslColour(f.cloudLight)}\n`
    + `#define CLOUD_SHADE ${glslColour(f.cloudShade)}\n`
    + `#define FOG_KEEP ${f.keep.toFixed(3)}\n`
    + `#define FOG_DIM ${f.dim.toFixed(3)}\n`
    + `#define FOG_TINT ${glslColour(f.tint)}\n`;
}

/** fv: the fog view (fog.js) whose player is drawn. */
export function createCloudLayer(gl, world, fv, look) {
  const W = world.width, H = world.height;
  const chunks = world.chunksX * world.chunksY;
  FOG_FRAME.width = W; FOG_FRAME.height = H; FOG_FRAME.t = 1;

  // --- the fog texture ---
  const bytes = new Uint8Array(W * H * 4);
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + FOG_FRAME.unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  gl.activeTexture(gl.TEXTURE0);

  const sentVersion = new Uint32Array(chunks), easing = new Uint8Array(chunks), sendNow = new Uint8Array(chunks);
  const unseen = new Int32Array(chunks).fill(CHUNK * CHUNK);
  let unseenTotal = chunks * CHUNK * CHUNK, easeStart = -1e9, player = -1;
  const stats = { uploads: 0, chunksSent: 0 };

  /** Sends chunk c's texels (already written into `bytes`) to the graphics card. */
  function sendChunk(c) {
    const cx = c % world.chunksX, cy = (c - cx) / world.chunksX;
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, W);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, cx * CHUNK);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, cy * CHUNK);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, cx * CHUNK, cy * CHUNK, CHUNK, CHUNK, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    stats.chunksSent++;
  }

  /** Never-seen tiles of chunk c now (from the texels just written: B is "seen now"). */
  function countUnseen(c) {
    const cx = c % world.chunksX, cy = (c - cx) / world.chunksX;
    let n = 0;
    for (let y = cy * CHUNK; y < cy * CHUNK + CHUNK; y++) {
      for (let x = cx * CHUNK, o = (y * W + x) * 4 + 2; x < cx * CHUNK + CHUNK; x++, o += 4) if (bytes[o] === 0) n++;
    }
    unseenTotal += n - unseen[c];
    unseen[c] = n;
  }

  /**
   * Once a frame, before drawing: if the rules' sight changed for the player, writes and sends
   * the chunks concerned and starts an easing; then sets this frame's easing for the shaders.
   * now: milliseconds.
   */
  function updateTexture(now) {
    const p = fv.player;
    const t = Math.min(1, (now - easeStart) / EASE_MS);
    let any = false, fresh = false;
    if (p !== player) {
      // Another player looks (or the first frame): everything afresh, with no easing.
      player = p;
      for (let c = 0; c < chunks; c++) sendNow[c] = 1;
      any = true;
      fresh = true;
    } else {
      for (let c = 0; c < chunks; c++) {
        const v = sightVersionOf(world, p, c);
        sendNow[c] = v !== sentVersion[c] || easing[c] ? 1 : 0;
        if (v !== sentVersion[c]) any = true;
      }
    }
    if (any) {
      gl.activeTexture(gl.TEXTURE0 + FOG_FRAME.unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      for (let c = 0; c < chunks; c++) {
        if (!sendNow[c]) continue;
        const v = sightVersionOf(world, p, c);
        const cx = c % world.chunksX, cy = (c - cx) / world.chunksX;
        writeFogTexels(world, p, bytes, cx * CHUNK, cy * CHUNK, cx * CHUNK + CHUNK, cy * CHUNK + CHUNK, t);
        // Afresh, the picture starts where it is (no easing from nothing).
        if (fresh) for (let y = cy * CHUNK; y < cy * CHUNK + CHUNK; y++) {
          for (let x = cx * CHUNK, o = (y * W + x) * 4; x < cx * CHUNK + CHUNK; x++, o += 4) { bytes[o] = bytes[o + 2]; bytes[o + 1] = bytes[o + 3]; }
        }
        sendChunk(c);
        countUnseen(c);
        easing[c] = v !== sentVersion[c] ? 1 : 0;
        sentVersion[c] = v;
      }
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.activeTexture(gl.TEXTURE0);
      easeStart = fresh ? -1e9 : now;
      stats.uploads++;
    }
    FOG_FRAME.t = Math.min(1, (now - easeStart) / EASE_MS);
    return FOG_FRAME.t;
  }

  // --- the cloud mesh ---
  const G = W <= 256 ? 3 : W <= 512 ? 6 : 8;   // tiles between two vertices
  const E = 1;                                 // a ring of vertices outside the map
  const nx = Math.ceil(W / G) + 1 + 2 * E, ny = Math.ceil(H / G) + 1 + 2 * E;
  const verts = nx * ny;
  const stat = new Float32Array(verts * 4), heights = new Float32Array(verts * 2);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = j * nx + i, gx = (i - E) * G, gy = (j - E) * G;
      const jx = (hash(i, j, 11) - 0.5) * 0.45 * G, jy = (hash(i, j, 12) - 0.5) * 0.45 * G;
      stat[v * 4] = gx + jx; stat[v * 4 + 1] = gy + jy;
      stat[v * 4 + 2] = hash(i, j, 13);
      // Lumps: big rounded billows and smaller ones on them, 2.4 to about 10 levels.
      const b = noise(gx / 15, gy / 15, 21), r = b * b * (3 - 2 * b);
      stat[v * 4 + 3] = 2.6 + 5.8 * r + 1.2 * noise(gx / 5.5, gy / 5.5, 22);
    }
  }
  const quads = (nx - 1) * (ny - 1);
  const big = verts > 65535;
  const idx = big ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
  for (let j = 0, k = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++, k += 6) {
      const a = j * nx + i, b = a + 1, c = a + nx + 1, d = a + nx;
      // The diagonal turns by a hash, so the facets do not line up in rows.
      if (hash(i, j, 14) < 0.5) { idx[k] = a; idx[k + 1] = b; idx[k + 2] = c; idx[k + 3] = a; idx[k + 4] = c; idx[k + 5] = d; }
      else { idx[k] = a; idx[k + 1] = b; idx[k + 2] = d; idx[k + 3] = b; idx[k + 4] = c; idx[k + 5] = d; }
    }
  }
  const progs = createVariants(gl, VS, FS, ['uViewProj', 'uTime', ...LIGHT_UNIFORMS]);
  progs.get(0);
  gl.bindVertexArray(null);
  const statVbo = gl.createBuffer(), heightVbo = gl.createBuffer(), ibo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, statVbo);
  gl.bufferData(gl.ARRAY_BUFFER, stat, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, heightVbo);
  gl.bufferData(gl.ARRAY_BUFFER, heights, gl.DYNAMIC_DRAW);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, statVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, heightVbo);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 8, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  // The heights near each vertex, from the ground (not the pieces: a castle never seen must not
  // show as a bump in the cloud). Worked out again for the vertices around a chunk whose ground
  // changed.
  const heightVersion = new Uint32Array(chunks);
  let heightsMade = false, heightsDirty = false, heightsSent = -1e9;
  const R = G + 1;
  function vertexHeights(i0, j0, i1, j1) {
    for (let j = Math.max(0, j0); j <= Math.min(ny - 1, j1); j++) {
      for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) {
        const v = j * nx + i, cx = Math.round(stat[v * 4]), cy = Math.round(stat[v * 4 + 1]);
        let hi = 0, lo = 255;
        for (let y = cy - R; y <= cy + R; y++) {
          const ty = y < 0 ? 0 : y >= H ? H - 1 : y;
          for (let x = cx - R; x <= cx + R; x++) {
            const tx = x < 0 ? 0 : x >= W ? W - 1 : x;
            const g = groundTop(world, ty * W + tx);
            if (g > hi) hi = g;
            if (g < lo) lo = g;
          }
        }
        heights[v * 2] = hi + 1;
        heights[v * 2 + 1] = lo - 2.5;
      }
    }
  }
  function updateHeights(now) {
    const cxs = world.chunksX, versions = world.chunkVersion;
    for (let c = 0; c < chunks; c++) {
      if (heightsMade && heightVersion[c] === versions[c]) continue;
      heightVersion[c] = versions[c];
      if (!heightsMade) continue;
      const cx = c % cxs, cy = (c - cx) / cxs;
      // Vertices whose square of tiles reaches into the chunk.
      vertexHeights(Math.floor((cx * CHUNK - R) / G) + E - 1, Math.floor((cy * CHUNK - R) / G) + E - 1,
        Math.ceil((cx * CHUNK + CHUNK + R) / G) + E + 1, Math.ceil((cy * CHUNK + CHUNK + R) / G) + E + 1);
      heightsDirty = true;
    }
    if (!heightsMade) { vertexHeights(0, 0, nx - 1, ny - 1); heightsMade = true; heightsDirty = true; }
    if (heightsDirty && now - heightsSent >= HEIGHT_EVERY_MS) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, heightVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, heights);
      heightsDirty = false;
      heightsSent = now;
    }
  }

  /** Once a frame, before anything is drawn. now: milliseconds. */
  function update(now) {
    updateTexture(now);
    updateHeights(now);
  }

  /** The cloud: opaque, after the ground and everything standing on it. Skipped when nothing is unseen. */
  function draw(cam, time, rstats, view) {
    if (unseenTotal === 0 && FOG_FRAME.t >= 1) return;
    const { program, u } = progs.get(view ? view.variant : 0);
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.uViewProj, false, cam.viewProj);
    gl.uniform1f(u.uTime, time);
    setLightUniforms(gl, u, cam, look);
    if (view && view.variant !== 0) setViewUniforms(gl, u, view);
    // Blended (for its foot), still writing depth like a solid, so what comes after is hidden.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(vao);
    gl.drawElements(gl.TRIANGLES, idx.length, big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    rstats.drawCalls++;
    rstats.triangles += quads * 2;
  }

  return {
    update, draw, stats,
    /** Tiles the player has never seen (as last sent). */
    get unseen() { return unseenTotal; },
    /** The texture's bytes (read only), for checks. */
    bytes,
  };
}
