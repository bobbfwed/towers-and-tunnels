// Draws many copies of one simple solid in one draw call per batch. The solid is a box whose
// top can be shrunk toward its centre ("taper"): taper 0 is a box, 1 a four-sided pyramid, in
// between a cut pyramid. Each copy has its own place, size, turn, colour and taper. Trees,
// boulders and the keep are built from such copies (models.js); workers, buildings and siege
// weapons will be too.
//
// One copy is 32 bytes: x y z (the centre of its foot), size x y z, turn (radians, clockwise
// seen from above as on the map), then r g b and taper as bytes. A negative height turns the
// solid upside down (a pyramid hanging from z); faces are drawn from both sides for that.

import { createVariants, createBuffer, LIGHT_GLSL, LIGHT_UNIFORMS, setLightUniforms, VIEW_GLSL, setViewUniforms } from './gl.js';

export const COPY_BYTES = 32;
const COPY_FLOATS = COPY_BYTES / 4;

const VS = `#version 300 es
layout(location = 0) in vec3 aCorner;
layout(location = 1) in vec3 iPos;
layout(location = 2) in vec3 iSize;
layout(location = 3) in float iTurn;
layout(location = 4) in vec4 iColour; // rgb, and taper in a
uniform mat4 uViewProj;
out vec3 vWorld;
flat out vec3 vColour;
out float vFoot;
void main() {
  vec3 l = aCorner;
  l.xy *= 1.0 - iColour.a * l.z;
  l *= iSize;
  float c = cos(iTurn), s = sin(iTurn);
  vec3 world = iPos + vec3(c * l.x - s * l.y, s * l.x + c * l.y, l.z);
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
  // A little darker toward the foot of each piece: reads as contact shadow.
  vec3 c = lit(vColour, n) * (0.8 + 0.2 * vFoot);
  // Greyed with the ground where the tile is not watched now (the fog of war, gl.js).
  outColour = vec4(ghost(hazed(fogged(c, vWorld), vWorld)), 1.0);
}`;

// The unit solid: x and y from -0.5 to 0.5, z from 0 to 1. 8 corners, 12 triangles.
const CORNERS = new Float32Array([
  -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
  -0.5, -0.5, 1, 0.5, -0.5, 1, 0.5, 0.5, 1, -0.5, 0.5, 1,
]);
const INDICES = new Uint16Array([
  0, 2, 1, 0, 3, 2, // bottom
  4, 5, 6, 4, 6, 7, // top
  0, 1, 5, 0, 5, 4, // north
  1, 2, 6, 1, 6, 5, // east
  2, 3, 7, 2, 7, 6, // south
  3, 0, 4, 3, 4, 7, // west
]);
export const TRIANGLES_PER_COPY = INDICES.length / 3;

export function createBoxes(gl, look) {
  const programs = createVariants(gl, VS, FS, ['uViewProj', ...LIGHT_UNIFORMS]);
  programs.get(0);
  const cornerBuffer = createBuffer(gl, gl.ARRAY_BUFFER, CORNERS);
  const indexBuffer = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, INDICES);

  /** A batch: copies collected on the CPU, then uploaded and drawn together. */
  function createBatch(capacity = 256) {
    const batch = {
      count: 0, capacity: 0, f32: null, u8: null,
      vao: gl.createVertexArray(), buffer: gl.createBuffer(), gpuBytes: 0,
    };
    grow(batch, capacity);
    gl.bindVertexArray(batch.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
    const attr = (loc, size, type, norm, offset) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, norm, COPY_BYTES, offset);
      gl.vertexAttribDivisor(loc, 1);
    };
    attr(1, 3, gl.FLOAT, false, 0);
    attr(2, 3, gl.FLOAT, false, 12);
    attr(3, 1, gl.FLOAT, false, 24);
    attr(4, 4, gl.UNSIGNED_BYTE, true, 28);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bindVertexArray(null);
    return batch;
  }

  function upload(batch) {
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
    const bytes = batch.count * COPY_BYTES;
    if (bytes > batch.gpuBytes) {
      batch.gpuBytes = batch.capacity * COPY_BYTES;
      gl.bufferData(gl.ARRAY_BUFFER, batch.gpuBytes, gl.DYNAMIC_DRAW);
    }
    if (bytes > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.u8, 0, bytes);
  }

  /** Sets up the program for a run of draw() calls this frame (view: see renderer.js). */
  function begin(cam, view) {
    const { program, u } = programs.get(view ? view.variant : 0);
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.uViewProj, false, cam.viewProj);
    setLightUniforms(gl, u, cam, look);
    if (view && view.variant !== 0) setViewUniforms(gl, u, view);
  }

  function draw(batch, stats) {
    if (batch.count === 0) return;
    gl.bindVertexArray(batch.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, INDICES.length, gl.UNSIGNED_SHORT, 0, batch.count);
    gl.bindVertexArray(null);
    stats.drawCalls++;
    stats.triangles += batch.count * TRIANGLES_PER_COPY;
  }

  return { createBatch, upload, begin, draw };
}

function grow(batch, capacity) {
  const buf = new ArrayBuffer(capacity * COPY_BYTES);
  const f32 = new Float32Array(buf), u8 = new Uint8Array(buf);
  if (batch.u8) u8.set(batch.u8.subarray(0, batch.count * COPY_BYTES));
  batch.f32 = f32; batch.u8 = u8; batch.capacity = capacity;
}

/** Adds one copy to a batch (on the CPU; upload() sends the batch to the graphics card). */
export function addCopy(batch, x, y, z, sx, sy, sz, turn, r, g, b, taper) {
  if (batch.count === batch.capacity) grow(batch, batch.capacity * 2);
  const i = batch.count++, f = i * COPY_FLOATS, o = i * COPY_BYTES;
  const f32 = batch.f32, u8 = batch.u8;
  f32[f] = x; f32[f + 1] = y; f32[f + 2] = z;
  f32[f + 3] = sx; f32[f + 4] = sy; f32[f + 5] = sz;
  f32[f + 6] = turn;
  u8[o + 28] = r; u8[o + 29] = g; u8[o + 30] = b; u8[o + 31] = Math.round(taper * 255);
}

/** Empties a batch without freeing its memory. */
export function clearBatch(batch) {
  batch.count = 0;
}
