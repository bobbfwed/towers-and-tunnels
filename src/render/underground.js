// The drawing half of the two underground views (PLAN 4.9, 5.4), on the graphics card:
//   - the cut face of the cutaway: one small mesh (cutface.js) on the cut plane, rebuilt only
//     when the cut moves or a chunk along it changes (its cells or what the player knows);
//   - the X-ray layer: one small mesh per chunk (xray.js), drawn over the ghosted surface without
//     depth testing, one draw call per chunk in view that has anything known; rebuilt when the
//     chunk's cells or knowledge change, only while the X-ray is on, within a time budget;
//   - the background behind both: a gradient from the haze down to a dark ground colour for the
//     cutaway (the empty space where the land was taken away), plain dark for the X-ray.
// Nothing here runs while both views are off.

import { CHUNK, IRON_ORE, SULFUR, STONE, WATER, WALL_STONE, WALL_WOOD, DOOR } from '../sim/constants.js';
import { createProgram, uniformLocations, quadIndices, LIGHT_GLSL, LIGHT_UNIFORMS, setLightUniforms } from './gl.js';
import { buildCutFace, createCutFaceOutput, CUT_VERTEX_BYTES, KIND_UNKNOWN, KIND_RIM } from './cutface.js';
import { cutFor, createCut } from './cut.js';
import {
  buildXrayChunk, createXrayOutput, XRAY_VERTEX_BYTES, XR_EXPLORED, XR_STONE, XR_ORE, XR_SULFUR, XR_HOLLOW,
} from './xray.js';

// The ghost row in front of the cut face: how much of it covers what is behind, and how much
// paler it is drawn (tuned by eye in pictures at desktop and phone size).
const GHOST_ALPHA = 0.3;
const GHOST_LIFT = 0.05;
const GHOST_GRID = 0.6; // a fainter cell grid of its own: offset from the face's, it reads as a layer in front

const rgb = (c) => `vec3(${(c[0] / 255).toFixed(4)}, ${(c[1] / 255).toFixed(4)}, ${(c[2] / 255).toFixed(4)})`;

// A cheap hash for patterns that must stay put on a cell: same cell, same answer.
const HASH_GLSL = `
float hash2(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}`;

// ---------------------------------------------------------------------------------------------
// The cut face
// ---------------------------------------------------------------------------------------------

const CUT_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColour;   // rgb, and the kind / 255
uniform mat4 uViewProj;
uniform vec2 uShift;   // the face moved along the plane's normal (a cut gliding with a worker)
out vec3 vWorld;
flat out vec3 vColour;
flat out float vKind;
void main() {
  vWorld = aPos + vec3(uShift, 0.0);
  vColour = aColour.rgb;
  vKind = aColour.a * 255.0;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}`;

function cutFragment(look) {
  return `#version 300 es
precision highp float;
in vec3 vWorld;
flat in vec3 vColour;
flat in float vKind;
uniform vec2 uAlong;   // which world axis runs along the cut: (1, 0) for x, (0, 1) for y
uniform float uAlpha;  // 1 for the cut face; the ghost row in front of it is see-through
uniform float uGrid;   // how much of the cell grid shows (the ghost row: none, so lines do not double)
uniform float uLift;   // the ghost row is a little paler, so it reads as in front
out vec4 outColour;
${LIGHT_GLSL}
${HASH_GLSL}
void main() {
  int kind = int(vKind + 0.5);
  vec3 c = vColour;
  vec2 g = vec2(dot(vWorld.xy, uAlong), vWorld.z);
  vec2 cell = floor(g), l = fract(g);
  float e = min(min(l.x, 1.0 - l.x), min(l.y, 1.0 - l.y)); // distance to the cell's edge
  float aa = max(fwidth(g.x), fwidth(g.y));
  float line = (1.0 - smoothstep(0.0, max(0.045, aa * 1.2), e)) * uGrid;
  if (kind == ${KIND_RIM}) {
    c *= 0.98;
  } else if (kind == ${KIND_UNKNOWN}) {
    // Undiscovered: plain dark, with the cell grid just showing, a little lighter.
    c *= 1.0 + 0.05 * (hash2(cell) - 0.5);
    c = mix(c, c * 1.28 + 0.02, line * 0.7);
  } else {
    float h = hash2(cell);
    c *= 0.93 + 0.14 * h;
    vec2 sub = floor(l * 4.0);
    float s = hash2(cell * 4.0 + sub + 17.0);
    if (kind == ${IRON_ORE}) {
      if (s > 0.68) c = ${rgb(look.xray.oreFleck)} * (0.85 + 0.3 * h);
    } else if (kind == ${SULFUR}) {
      if (s > 0.8) c = min(c * 1.18 + 0.05, vec3(1.0));
    } else if (kind == ${STONE}) {
      // A hairline crack across some stones.
      float k = abs(l.x - l.y * (0.6 + 0.6 * h) - 0.2 * h);
      if (h > 0.45 && k < 0.025) c *= 0.78;
    } else if (kind == ${WATER}) {
      c *= 0.95 + 0.08 * step(0.85, fract(l.y * 2.0 + h));
    } else if (kind == ${WALL_STONE}) {
      // The section of a stone wall: courses of blocks, two to a level, the joints staggered.
      vec2 bk = vec2(g.x * 1.5 + 0.5 * floor(g.y * 2.0), g.y * 2.0);
      vec2 bf = fract(bk);
      float joint = min(min(bf.x, 1.0 - bf.x) / 1.5, min(bf.y, 1.0 - bf.y) * 0.5);
      c = vColour * (0.92 + 0.12 * hash2(floor(bk)));
      c *= 1.0 - 0.32 * (1.0 - smoothstep(0.0, max(0.025, aa), joint));
      line = 0.0;
    } else if (kind == ${WALL_WOOD} || kind == ${DOOR}) {
      // Timber: upright planks with dark seams.
      float px = fract(g.x * 3.0);
      c = vColour * (0.9 + 0.12 * hash2(vec2(floor(g.x * 3.0), 7.0)));
      c *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, max(0.05, aa * 3.0), min(px, 1.0 - px)));
      line = 0.0;
    }
    // Deeper is a little darker, as in a real section (not the pieces standing on the ground).
    if (kind != ${WALL_STONE} && kind != ${WALL_WOOD} && kind != ${DOOR}) c *= 0.74 + 0.26 * smoothstep(4.0, 30.0, vWorld.z);
    c = mix(c, c * 0.8, line);
  }
  c = mix(c, vec3(1.0), uLift);
  outColour = vec4(hazed(c, vWorld), uAlpha);
}`;
}

// ---------------------------------------------------------------------------------------------
// The X-ray layer
// ---------------------------------------------------------------------------------------------

const XRAY_VS = `#version 300 es
layout(location = 0) in vec4 aA;   // x y (tile corner in the chunk), z (quarter levels), kind
layout(location = 1) in vec4 aB;   // depth, flags, u, v
uniform mat4 uViewProj;
uniform vec3 uOrigin;
out vec2 vUv;
out vec2 vXY;
flat out int vKind;
flat out int vFlags;
flat out float vDepth;
void main() {
  vec3 world = uOrigin + vec3(aA.x, aA.y, aA.z * 0.25 + 0.05);
  vUv = aB.zw;
  vXY = world.xy;
  vKind = int(aA.w + 0.5);
  vFlags = int(aB.y + 0.5);
  vDepth = aB.x;
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

function xrayFragment(look) {
  const x = look.xray;
  return `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vXY;
flat in int vKind;
flat in int vFlags;
flat in float vDepth;
uniform float uLimit;        // show down to this many levels below the surface
uniform vec4 uRamp[${x.ramp.length}];   // depth, r, g, b
out vec4 outColour;
${HASH_GLSL}
vec3 ramp(float d) {
  vec3 c = uRamp[0].yzw;
  for (int i = 1; i < ${x.ramp.length}; i++) {
    float t = clamp((d - uRamp[i - 1].x) / (uRamp[i].x - uRamp[i - 1].x), 0.0, 1.0);
    if (d > uRamp[i - 1].x) c = mix(uRamp[i - 1].yzw, uRamp[i].yzw, t);
  }
  return c;
}
void main() {
  vec2 uv = vUv;
  float e = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  float aa = max(fwidth(uv.x), fwidth(uv.y));
  vec2 tile = floor(vXY);
  vec4 explored = vec4(${rgb(x.explored)}, ${x.explored[3].toFixed(3)});
  if (vKind == ${XR_HOLLOW}) {
    if (vDepth > uLimit) discard;
    vec3 c = ramp(vDepth);
    if ((vFlags & 32) != 0) c = mix(c, ${rgb(x.water)}, 0.75);
    // The cell grid, faint, so the plan can be counted in tiles.
    c *= 1.0 - 0.1 * (1.0 - smoothstep(0.0, max(0.05, aa), e));
    // The outline on the sides that border something else.
    float w = max(0.07, aa * 1.5);
    float edge = 0.0;
    if ((vFlags & 1) != 0) edge = max(edge, 1.0 - smoothstep(w * 0.5, w, uv.y));
    if ((vFlags & 2) != 0) edge = max(edge, 1.0 - smoothstep(w * 0.5, w, 1.0 - uv.x));
    if ((vFlags & 4) != 0) edge = max(edge, 1.0 - smoothstep(w * 0.5, w, 1.0 - uv.y));
    if ((vFlags & 8) != 0) edge = max(edge, 1.0 - smoothstep(w * 0.5, w, uv.x));
    c = mix(c, ${rgb(x.edge)}, edge * 0.9);
    // More below: a dashed square inside the tile.
    if ((vFlags & 16) != 0) {
      vec2 q = abs(uv - 0.5);
      float r = max(q.x, q.y);
      float dash = step(0.5, fract((uv.x + uv.y) * 3.0));
      if (r > 0.27 && r < 0.27 + max(0.06, aa * 1.5)) c = mix(c, vec3(1.0), 0.75 * dash);
    }
    outColour = vec4(c, 0.93);
    return;
  }
  if (vKind == ${XR_EXPLORED} || vDepth > uLimit) {
    if (vKind != ${XR_EXPLORED} && (vFlags & 64) == 0) discard;
    outColour = explored;
    return;
  }
  float h = hash2(tile);
  vec3 c;
  if (vKind == ${XR_STONE}) {
    c = ${rgb(x.stone)} * (0.92 + 0.12 * h);
    // A soft bevel: lighter toward the north-west corner.
    c *= 1.0 + 0.1 * (0.5 - uv.y) + 0.06 * (0.5 - uv.x);
  } else if (vKind == ${XR_ORE}) {
    c = ${rgb(x.ore)};
    vec2 sub = floor(uv * 3.0);
    if (hash2(tile * 3.0 + sub + 5.0) > 0.62) {
      vec2 f = fract(uv * 3.0);
      if (max(abs(f.x - 0.5), abs(f.y - 0.5)) < 0.26) c = ${rgb(x.oreFleck)};
    }
  } else {
    c = ${rgb(x.sulfur)} * (0.92 + 0.12 * h);
    vec2 f = fract(uv * 2.0 + h);
    if (length(f - 0.5) < 0.12) c *= 1.15;
  }
  c *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, max(0.05, aa), e));
  outColour = vec4(c, 0.86);
}`;
}

// ---------------------------------------------------------------------------------------------
// Background
// ---------------------------------------------------------------------------------------------

const BG_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out float vY;
void main() {
  vec2 p = P[gl_VertexID];
  vY = p.y * 0.5 + 0.5;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

const BG_FS = `#version 300 es
precision mediump float;
in float vY;
uniform vec3 uTop;
uniform vec3 uBottom;
uniform vec2 uBand;     // the gradient runs between these heights of the screen (0 bottom, 1 top)
out vec4 outColour;
void main() {
  outColour = vec4(mix(uBottom, uTop, smoothstep(uBand.x, uBand.y, vY)), 1.0);
}`;

// ---------------------------------------------------------------------------------------------

export function createUnderground(gl, world, look, terrain, fogView = null) {
  // With the fog of war on, columns never seen show nothing in either view (cutface.js, xray.js),
  // so both are also rebuilt when what the player has seen changes (world.sightVersion).
  const fogOn = () => !!(fogView && fogView.on);
  const chunkCount = world.chunksX * world.chunksY;
  const sightOf = (player, c) => world.sightVersion[(player & 7) * chunkCount + c];
  const cutProg = createProgram(gl, CUT_VS, cutFragment(look));
  const cu = uniformLocations(gl, cutProg, ['uViewProj', 'uAlong', 'uShift', 'uAlpha', 'uGrid', 'uLift', ...LIGHT_UNIFORMS]);
  const xrayProg = createProgram(gl, XRAY_VS, xrayFragment(look));
  const xu = uniformLocations(gl, xrayProg, ['uViewProj', 'uOrigin', 'uLimit', 'uRamp']);
  const bgProg = createProgram(gl, BG_VS, BG_FS);
  const bu = uniformLocations(gl, bgProg, ['uTop', 'uBottom', 'uBand']);
  const bgVao = gl.createVertexArray();

  const ramp = new Float32Array(look.xray.ramp.length * 4);
  look.xray.ramp.forEach((r, i) => ramp.set([r[0], r[1] / 255, r[2] / 255, r[3] / 255], i * 4));
  gl.useProgram(xrayProg);
  gl.uniform4fv(xu.uRamp, ramp);
  gl.useProgram(null);

  const stats = { cutQuads: 0, ghostQuads: 0, cutRebuilds: 0, cutMs: 0, cutLastMs: 0, xrayRebuilds: 0, xrayMs: 0, xrayLastMs: 0, xrayQuads: 0 };

  // --- Cut face: one buffer, rebuilt on change. The ghost row (the row in front of the cut,
  // drawn see-through, 0.1.01) is a second face of the same kind, built and rebuilt with it. ---
  const cutIbo = gl.createBuffer();
  let cutIboQuads = 0;
  function makeFace() {
    const face = { out: createCutFaceOutput(), vbo: gl.createBuffer(), vao: gl.createVertexArray(), quads: 0, gpuBytes: 0 };
    gl.bindVertexArray(face.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, face.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, CUT_VERTEX_BYTES, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, CUT_VERTEX_BYTES, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cutIbo);
    gl.bindVertexArray(null);
    return face;
  }
  const cutFace = makeFace(), ghostFace = makeFace();
  const ghostCut = createCut();
  let cutKey = '', cutStamp = -1;
  /** Builds `face` for cut `cut` and sends it to the graphics card. */
  function buildFace(face, cut, view) {
    buildCutFace(world, cut, view.player, face.out, view.allKnown, fogOn());
    const quads = face.out.quads;
    gl.bindVertexArray(null);
    if (quads > cutIboQuads) {
      cutIboQuads = Math.max(quads, cutIboQuads * 2, 2048);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cutIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(cutIboQuads, true), gl.STATIC_DRAW);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, face.vbo);
    const bytes = quads * 4 * CUT_VERTEX_BYTES;
    if (bytes > face.gpuBytes) {
      face.gpuBytes = face.out.capacity * 4 * CUT_VERTEX_BYTES;
      gl.bufferData(gl.ARRAY_BUFFER, face.gpuBytes, gl.DYNAMIC_DRAW);
    }
    if (bytes > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, face.out.u8, 0, bytes);
    face.quads = quads;
  }

  /**
   * Sum of the versions (cells, and knowledge unless everything counts as known) of the chunks
   * the slice runs through. Versions only go up, so the sum changes whenever one of them does.
   */
  function sliceStamp(cut, allKnown, player) {
    const cxs = world.chunksX, cv = world.chunkVersion, kv = world.knownVersion, k = allKnown ? 0 : 1;
    const f = !allKnown && fogOn() ? 1 : 0;
    let sum = 0;
    if (cut.axis === 1) {
      const row = (cut.slice >> 4) * cxs;
      for (let cx = 0; cx < cxs; cx++) sum += cv[row + cx] + k * kv[row + cx] + (f ? sightOf(player, row + cx) : 0);
    } else {
      const col = cut.slice >> 4;
      for (let cy = 0; cy < world.chunksY; cy++) sum += cv[cy * cxs + col] + k * kv[cy * cxs + col] + (f ? sightOf(player, cy * cxs + col) : 0);
    }
    return sum;
  }

  /**
   * The cut for the ghost row of `cut`: the next row toward the camera, its face on that row's
   * outer edge. False when the cut's row is the last one on the camera's side.
   */
  function ghostCutOf(cut) {
    const t = cut.slice + cut.side, rows = cut.axis === 1 ? world.height : world.width;
    if (t < 0 || t >= rows) return false;
    cutFor(cut.quarter, cut.axis === 0 ? t : 0, cut.axis === 1 ? t : 0, world, ghostCut);
    return true;
  }

  function updateCutFace(view) {
    const cut = view.cut;
    const key = `${cut.axis} ${cut.side} ${cut.c} ${view.player} ${view.allKnown ? 1 : 0} ${fogOn() ? 1 : 0}`;
    const hasGhost = ghostCutOf(cut);
    // The two rows are built together, when either one's chunks change (the ghost row may lie in
    // the next row of chunks).
    let stamp = sliceStamp(cut, view.allKnown, view.player);
    if (hasGhost && (ghostCut.slice >> 4) !== (cut.slice >> 4)) stamp += sliceStamp(ghostCut, view.allKnown, view.player);
    if (key === cutKey && stamp === cutStamp) return;
    const t0 = performance.now();
    buildFace(cutFace, cut, view);
    if (hasGhost) buildFace(ghostFace, ghostCut, view); else ghostFace.quads = 0;
    stats.cutQuads = cutFace.quads;
    stats.ghostQuads = ghostFace.quads;
    cutKey = key; cutStamp = stamp;
    const ms = performance.now() - t0;
    stats.cutRebuilds++; stats.cutMs += ms; stats.cutLastMs = ms;
  }

  /** Sets the cut program's uniforms for drawing `face` (alpha 1: the cut face). */
  function faceUniforms(cam, view, alpha) {
    gl.useProgram(cutProg);
    gl.uniformMatrix4fv(cu.uViewProj, false, cam.viewProj);
    setLightUniforms(gl, cu, cam, look);
    gl.uniform2f(cu.uAlong, view.cut.axis === 1 ? 1 : 0, view.cut.axis === 1 ? 0 : 1);
    const sh = view.cutShift || 0;
    gl.uniform2f(cu.uShift, view.cut.axis === 0 ? sh : 0, view.cut.axis === 1 ? sh : 0);
    gl.uniform1f(cu.uAlpha, alpha);
    gl.uniform1f(cu.uGrid, alpha < 1 ? GHOST_GRID : 1);
    gl.uniform1f(cu.uLift, alpha < 1 ? GHOST_LIFT : 0);
  }

  /** The cut face: opaque, after the ground, pulled a hair toward the eye so it wins on the plane. */
  function drawCutFace(cam, rstats, view) {
    updateCutFace(view);
    if (cutFace.quads === 0) return;
    faceUniforms(cam, view, 1);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-1, -2);
    gl.bindVertexArray(cutFace.vao);
    gl.drawElements(gl.TRIANGLES, cutFace.quads * 6, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    rstats.drawCalls++;
    rstats.triangles += cutFace.quads * 2;
  }

  /**
   * The ghost row (the owner: "a row of blocks closer to the camera in a transparent view, so the
   * player can see what's on both sides of the cutaway"): the section of the row in front of the
   * cut, on that row's outer edge, at GHOST_ALPHA over everything behind it. Its tunnels are
   * openings; what the player does not know is dark, as on the cut face. The workers in that row
   * are drawn (figures.js uses the plane one tile nearer), so they show behind this veil. Blended,
   * no depth written, after everything solid; built with the cut face (updateCutFace).
   */
  function drawGhostRow(cam, rstats, view) {
    if (ghostFace.quads === 0) return;
    faceUniforms(cam, view, GHOST_ALPHA);
    gl.bindVertexArray(ghostFace.vao);
    gl.drawElements(gl.TRIANGLES, ghostFace.quads * 6, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    rstats.drawCalls++;
    rstats.triangles += ghostFace.quads * 2;
  }

  // --- X-ray: one buffer per chunk, made when first needed. ---
  const n = world.chunksX * world.chunksY;
  const xVao = new Array(n).fill(null), xVbo = new Array(n).fill(null);
  const xQuads = new Int32Array(n), xStamp = new Float64Array(n).fill(-1);
  const xKey = new Array(n).fill('');
  const xOut = createXrayOutput();
  // Hollows and patches are at most two quads per tile, so one 16-bit index list does.
  const xIbo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, xIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadIndices(2 * CHUNK * CHUNK, false), gl.STATIC_DRAW);

  function chunkStamp(i, allKnown, player) {
    if (allKnown) return world.chunkVersion[i]; // knowledge cannot change what is shown
    const cxs = world.chunksX, cx = i % cxs, cy = (i - cx) / cxs, kv = world.knownVersion;
    const f = fogOn();
    const v = (j) => kv[j] + (f ? sightOf(player, j) : 0);
    let s = world.chunkVersion[i] + v(i);
    // The outline at the chunk's edges depends on the neighbours' hollows.
    if (cx > 0) s += v(i - 1);
    if (cx < cxs - 1) s += v(i + 1);
    if (cy > 0) s += v(i - cxs);
    if (cy < world.chunksY - 1) s += v(i + cxs);
    return s;
  }

  function buildXray(i, view) {
    const t0 = performance.now();
    const cxs = world.chunksX, cx = i % cxs, cy = (i - cx) / cxs;
    buildXrayChunk(world, cx, cy, view.player, xOut, view.allKnown, fogOn());
    if (!xVbo[i]) {
      xVbo[i] = gl.createBuffer();
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, xVbo[i]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.UNSIGNED_BYTE, false, XRAY_VERTEX_BYTES, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, false, XRAY_VERTEX_BYTES, 4);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, xIbo);
      gl.bindVertexArray(null);
      xVao[i] = vao;
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, xVbo[i]);
    gl.bufferData(gl.ARRAY_BUFFER, xOut.data, gl.DYNAMIC_DRAW, 0, Math.max(xOut.quads, 1) * 4 * XRAY_VERTEX_BYTES);
    xQuads[i] = xOut.quads;
    const ms = performance.now() - t0;
    stats.xrayRebuilds++; stats.xrayMs += ms; stats.xrayLastMs = ms;
  }

  /** Rebuilds the X-ray layers of chunks in view that changed, within budgetMs. */
  function updateXray(view, budgetMs) {
    const start = performance.now();
    const key = `${view.player} ${view.allKnown ? 1 : 0} ${fogOn() ? 1 : 0}`;
    const vis = terrain.visible, count = terrain.visibleCount;
    for (let k = 0; k < count; k++) {
      const i = vis[k];
      const s = chunkStamp(i, view.allKnown, view.player);
      if (s === xStamp[i] && xKey[i] === key) continue;
      buildXray(i, view);
      xStamp[i] = s; xKey[i] = key;
      if (performance.now() - start >= budgetMs) break;
    }
  }

  /** The X-ray layer over the ghosted surface: blended, no depth test. */
  function drawXray(cam, rstats, view, budgetMs) {
    updateXray(view, budgetMs);
    gl.useProgram(xrayProg);
    gl.uniformMatrix4fv(xu.uViewProj, false, cam.viewProj);
    gl.uniform1f(xu.uLimit, view.depthLimit);
    const vis = terrain.visible, count = terrain.visibleCount, cxs = world.chunksX;
    let quads = 0;
    for (let k = 0; k < count; k++) {
      const i = vis[k], q = xQuads[i];
      if (q === 0 || !xVao[i]) continue;
      const cx = i % cxs, cy = (i - cx) / cxs;
      gl.uniform3f(xu.uOrigin, cx * CHUNK, cy * CHUNK, 0);
      gl.bindVertexArray(xVao[i]);
      gl.drawElements(gl.TRIANGLES, q * 6, gl.UNSIGNED_SHORT, 0);
      rstats.drawCalls++;
      rstats.triangles += q * 2;
      quads += q;
    }
    gl.bindVertexArray(null);
    stats.xrayQuads = quads;
  }

  /** A full-screen gradient, drawn first, behind everything (no depth written). */
  function drawBackground(top, bottom, bandLow, bandHigh) {
    gl.useProgram(bgProg);
    gl.uniform3f(bu.uTop, top[0] / 255, top[1] / 255, top[2] / 255);
    gl.uniform3f(bu.uBottom, bottom[0] / 255, bottom[1] / 255, bottom[2] / 255);
    gl.uniform2f(bu.uBand, bandLow, bandHigh);
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(bgVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }

  /** Forgets every X-ray layer (the player or the "all known" switch changed). */
  function invalidate() {
    xStamp.fill(-1);
    cutKey = '';
  }

  return { drawCutFace, drawGhostRow, drawXray, drawBackground, invalidate, stats, updateCutFace };
}
