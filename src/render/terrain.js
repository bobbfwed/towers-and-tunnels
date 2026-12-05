// The ground and the water on the graphics card: one vertex buffer per chunk for each. A chunk
// is rebuilt when world.chunkVersion differs from the version it was built from. Rebuilds are
// spread over frames within a time budget, nearest to the point the camera looks at first.
// Chunks outside the view, or lost in the haze, are not drawn.

import { CHUNK } from '../sim/constants.js';
import { buildChunkMesh, createMeshOutput, VERTEX_BYTES } from './mesher.js';
import {
  createVariants, quadIndices, LIGHT_GLSL, LIGHT_UNIFORMS, setLightUniforms, VIEW_GLSL,
  setViewUniforms, VARIANT_CUT,
} from './gl.js';
import { boxVisible, boxDistance } from './mat.js';
import { groundTop } from './ground.js';

const SMALL_QUADS = 16384; // a chunk with at most this many quads uses 16-bit indices

const GROUND_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aDark;
layout(location = 2) in vec3 aColour;
uniform mat4 uViewProj;
uniform vec3 uOrigin;
out vec3 vWorld;
out float vDark;
flat out vec3 vColour;
void main() {
  vec3 world = uOrigin + aPos * 0.5;
  vWorld = world;
  vDark = aDark;
  vColour = aColour;
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

// In the cutaway, faces under a roof (the walls, floors and ceilings of tunnels and caverns) get
// a soft warm light instead of the sun, strongest near the cut and fading behind it, as if
// lanterns hung in the tunnels: without it the inside of a tunnel is a dark hole. "Under a roof"
// is read from a small texture of every column's top level; the face is looked up in the
// column on its open side (its normal points into the air), so a cliff wall, whose open side is
// the low ground in front of it, stays in sunlight.
const GROUND_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in float vDark;
flat in vec3 vColour;
out vec4 outColour;
${VIEW_GLSL}
${LIGHT_GLSL}
#ifdef CUT
uniform highp sampler2D uTop;  // R8: each column's top level, / 255
uniform vec2 uMapSize;
uniform vec3 uLantern;
#endif
void main() {
  CUT_AWAY(vWorld);
  vec3 n = flatNormal(vWorld);
  vec3 c = lit(vColour, n) * (1.0 - vDark);
#ifdef CUT
  vec2 tile = floor(vWorld.xy + n.xy * 0.05);
  float top = texture(uTop, (tile + 0.5) / uMapSize).r * 255.0;
  if (vWorld.z < top + 0.25) {
    float behind = max(uCut.w - dot(vWorld, uCut.xyz), 0.0);
    float lamp = 1.0 / (1.0 + behind * behind * 0.03);
    float facing = 0.75 + 0.25 * abs(n.z); // floors and ceilings a touch brighter than walls
    c = vColour * (vec3(0.22, 0.2, 0.24) + uLantern * (0.3 + 0.65 * lamp) * facing) * (1.0 - 0.6 * vDark);
  }
#endif
  outColour = vec4(ghost(hazed(fogged(c, vWorld), vWorld)), 1.0);
}`;

const WATER_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aDepth;
layout(location = 2) in vec3 aColour;
uniform mat4 uViewProj;
uniform vec3 uOrigin;
uniform float uTime;
out vec3 vWorld;
out float vDepth;
out vec3 vColour;
void main() {
  vec3 world = uOrigin + aPos * 0.5;
  // Sit a little below the cell top, so the shore does not flicker against the ground, and
  // ripple gently.
  world.z -= 0.12 + 0.05 * sin(uTime * 1.7 + world.x * 1.3 + world.y * 0.9);
  vWorld = world;
  vDepth = aDepth;
  vColour = aColour;
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

const WATER_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in float vDepth;
in vec3 vColour;
uniform float uAlpha;
out vec4 outColour;
${VIEW_GLSL}
${LIGHT_GLSL}
void main() {
  CUT_AWAY(vWorld);
  vec3 n = flatNormal(vWorld);
  vec3 toEye = normalize(uEye - vWorld);
  // A soft highlight where the sun glints toward the eye, and more cover at grazing angles.
  float glint = pow(max(dot(reflect(-uSun, n), toEye), 0.0), 24.0);
  vec3 c = lit(vColour, n) + vec3(0.35) * glint;
  float a = mix(uAlpha, 1.0, (1.0 - abs(dot(n, toEye))) * 0.5 + vDepth * 0.15);
  outColour = vec4(ghost(hazed(fogged(c, vWorld), vWorld)), min(a, 1.0));
}`;

export function createTerrain(gl, world, look) {
  const n = world.chunksX * world.chunksY;
  const grounds = createVariants(gl, GROUND_VS, GROUND_FS,
    ['uViewProj', 'uOrigin', 'uTop', 'uMapSize', 'uLantern', ...LIGHT_UNIFORMS]);
  const waters = createVariants(gl, WATER_VS, WATER_FS, ['uViewProj', 'uOrigin', 'uTime', 'uAlpha', ...LIGHT_UNIFORMS]);
  grounds.get(0); waters.get(0); // the surface view's programs, made now as before

  // Every column's top level, for the cutaway's lantern light. Made and kept up to date only
  // while the cutaway is on (syncTops), a chunk at a time.
  let topTex = null;
  const topVersion = new Uint32Array(n), topScratch = new Uint8Array(CHUNK * CHUNK);
  let topsMade = false;

  // One shared index list for all chunks: 16-bit for ordinary chunks, 32-bit (grown as
  // needed) for the rare chunk blasted into a sponge.
  const idx16 = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx16);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(SMALL_QUADS, false), gl.STATIC_DRAW);
  const idx32 = gl.createBuffer();
  let idx32Quads = 0;

  const groundVao = new Array(n).fill(null), groundVbo = new Array(n).fill(null);
  const waterVao = new Array(n).fill(null), waterVbo = new Array(n).fill(null);
  const groundQuads = new Int32Array(n), waterQuads = new Int32Array(n);
  const groundBig = new Uint8Array(n), waterBig = new Uint8Array(n);
  const builtVersion = new Uint32Array(n), built = new Uint8Array(n);
  const minZ = new Float32Array(n), maxZ = new Float32Array(n);
  const visible = new Int32Array(n);
  let visibleCount = 0, builtCount = 0;
  const out = createMeshOutput();

  function makeVao(vbo, big) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.UNSIGNED_BYTE, false, VERTEX_BYTES, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 3);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 4);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, big ? idx32 : idx16);
    gl.bindVertexArray(null);
    return vao;
  }

  function ensureBigIndices(quads) {
    if (quads <= idx32Quads) return;
    idx32Quads = Math.max(quads, idx32Quads * 2, SMALL_QUADS * 2);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx32);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(idx32Quads, true), gl.STATIC_DRAW);
  }

  /** Uploads one of a chunk's two meshes; returns whether it uses 32-bit indices. */
  function upload(vaos, vbos, bigs, i, data, quads) {
    const big = quads > SMALL_QUADS;
    if (big) ensureBigIndices(quads);
    if (!vbos[i]) {
      vbos[i] = gl.createBuffer();
      vaos[i] = makeVao(vbos[i], big);
    } else if (bigs[i] !== (big ? 1 : 0)) {
      gl.deleteVertexArray(vaos[i]);
      vaos[i] = makeVao(vbos[i], big);
    }
    bigs[i] = big ? 1 : 0;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbos[i]);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW, 0, Math.max(quads, 1) * 4 * VERTEX_BYTES);
  }

  function build(i) {
    const cx = i % world.chunksX, cy = (i - cx) / world.chunksX;
    const version = world.chunkVersion[i];
    buildChunkMesh(world, cx, cy, out);
    upload(groundVao, groundVbo, groundBig, i, out.ground, out.groundQuads);
    groundQuads[i] = out.groundQuads;
    if (out.waterQuads > 0 || waterVbo[i]) {
      upload(waterVao, waterVbo, waterBig, i, out.water, out.waterQuads);
    }
    waterQuads[i] = out.waterQuads;
    minZ[i] = out.minZ;
    maxZ[i] = out.maxZ;
    builtVersion[i] = version;
    if (!built[i]) { built[i] = 1; builtCount++; }
  }

  /**
   * Rebuilds changed chunks, nearest to (fx, fy) first, until budgetMs is used up (at least
   * one per call when any is waiting). Returns the number rebuilt; adds the time to stats.
   */
  function update(fx, fy, budgetMs, stats) {
    const start = performance.now();
    let count = 0;
    const versions = world.chunkVersion, cxs = world.chunksX;
    for (;;) {
      let best = -1, bestD = Infinity;
      for (let i = 0; i < n; i++) {
        if (built[i] && builtVersion[i] === versions[i]) continue;
        const cx = i % cxs, cy = (i - cx) / cxs;
        const dx = (cx + 0.5) * CHUNK - fx, dy = (cy + 0.5) * CHUNK - fy;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best < 0) break;
      build(best);
      count++;
      if (performance.now() - start >= budgetMs) break;
    }
    if (count > 0) {
      stats.rebuilds += count;
      stats.rebuildMs += performance.now() - start;
    }
    return count;
  }

  /**
   * Picks the chunks to draw: inside the view and nearer than the end of the haze. With a cut
   * plane (a Float32Array(4), see cut.js), chunks wholly on the removed side are left out too.
   */
  function cull(cam, plane = null) {
    visibleCount = 0;
    const cxs = world.chunksX, e = cam.eye;
    for (let i = 0; i < n; i++) {
      if (!built[i]) continue;
      const cx = i % cxs, cy = (i - cx) / cxs;
      const x0 = cx * CHUNK, y0 = cy * CHUNK, x1 = x0 + CHUNK, y1 = y0 + CHUNK;
      if (!boxVisible(cam.planes, x0, y0, minZ[i], x1, y1, maxZ[i])) continue;
      if (boxDistance(e[0], e[1], e[2], x0, y0, minZ[i], x1, y1, maxZ[i]) > cam.fogEnd) continue;
      if (plane) {
        // The box corner least on the removed side: if even that is removed, all of it is.
        const a = plane[0], b = plane[1];
        if ((a >= 0 ? a * x0 : a * x1) + (b >= 0 ? b * y0 : b * y1) > plane[3]) continue;
      }
      visible[visibleCount++] = i;
    }
    return visibleCount;
  }

  /** Brings the column-top texture up to date with the built meshes (cutaway only). */
  function syncTops() {
    const W = world.width, cxs = world.chunksX;
    if (!topTex) {
      topTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, topTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, W, world.height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, topTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (let i = 0; i < n; i++) {
      if (topsMade && topVersion[i] === builtVersion[i]) continue;
      const cx = i % cxs, cy = (i - cx) / cxs, x0 = cx * CHUNK, y0 = cy * CHUNK;
      // Ground tops (ground.js): a wall's top is not a roof over the ground beside it.
      for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) topScratch[j * CHUNK + i] = groundTop(world, (y0 + j) * W + x0 + i);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, CHUNK, CHUNK, gl.RED, gl.UNSIGNED_BYTE, topScratch);
      topVersion[i] = builtVersion[i];
    }
    topsMade = true;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  /** view: the frame's view (renderer.js): which variant, the cut plane, the ghost colours. */
  function drawGround(cam, stats, view) {
    const { program, u: gu } = grounds.get(view.variant);
    gl.useProgram(program);
    gl.uniformMatrix4fv(gu.uViewProj, false, cam.viewProj);
    setLightUniforms(gl, gu, cam, look);
    if (view.variant !== 0) setViewUniforms(gl, gu, view);
    if (view.variant === VARIANT_CUT) {
      syncTops();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, topTex);
      gl.uniform1i(gu.uTop, 0);
      gl.uniform2f(gu.uMapSize, world.width, world.height);
      gl.uniform3fv(gu.uLantern, look.cut.lantern);
    }
    const cxs = world.chunksX;
    for (let k = 0; k < visibleCount; k++) {
      const i = visible[k], q = groundQuads[i];
      if (q === 0) continue;
      const cx = i % cxs, cy = (i - cx) / cxs;
      gl.uniform3f(gu.uOrigin, cx * CHUNK, cy * CHUNK, 0);
      gl.bindVertexArray(groundVao[i]);
      gl.drawElements(gl.TRIANGLES, q * 6, groundBig[i] ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
      stats.drawCalls++;
      stats.triangles += q * 2;
    }
    stats.chunksDrawn += visibleCount;
    gl.bindVertexArray(null);
  }

  function drawWater(cam, time, stats, view) {
    const { program, u: wu } = waters.get(view.variant);
    gl.useProgram(program);
    gl.uniformMatrix4fv(wu.uViewProj, false, cam.viewProj);
    gl.uniform1f(wu.uTime, time);
    gl.uniform1f(wu.uAlpha, look.water.alpha);
    setLightUniforms(gl, wu, cam, look);
    if (view.variant !== 0) setViewUniforms(gl, wu, view);
    const cxs = world.chunksX;
    for (let k = 0; k < visibleCount; k++) {
      const i = visible[k], q = waterQuads[i];
      if (q === 0) continue;
      const cx = i % cxs, cy = (i - cx) / cxs;
      gl.uniform3f(wu.uOrigin, cx * CHUNK, cy * CHUNK, 0);
      gl.bindVertexArray(waterVao[i]);
      gl.drawElements(gl.TRIANGLES, q * 6, waterBig[i] ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
      stats.drawCalls++;
      stats.triangles += q * 2;
    }
    gl.bindVertexArray(null);
  }

  return {
    update, cull, drawGround, drawWater,
    get visibleCount() { return visibleCount; },
    visible,
    get ready() { return builtCount === n && !dirtyAny(); },
    get builtCount() { return builtCount; },
    chunkCount: n,
  };

  function dirtyAny() {
    const v = world.chunkVersion;
    for (let i = 0; i < n; i++) if (builtVersion[i] !== v[i]) return true;
    return false;
  }
}
