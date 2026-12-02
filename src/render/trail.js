// Marks lying flat on the ground for the scroll editor (PLAN 4.4 and 4.9): the dotted line of the
// path preview with the mark where it ends, and the arrow that shows a step's direction at the
// selected workers (or the gate). All of it is ONE instanced draw call of small quads whose
// shapes are drawn in the fragment shader (round dots, arrows, a ring, a cross, a square), so no
// picture is needed. Drawn after the figures and before the markers, with no depth test: the
// line is meant to be read, also where a hill or a tree is in front of it.
//
// Three parts share one buffer: the preview (uploaded when it changes), the area around one
// selected worker with the line to what it walks toward, and the direction arrows (which follow
// walking workers and are rewritten while shown). The page fills them with setFixed, setArea and
// setMoving, each from a list built with the helpers below.
//
// Record (12 floats): x y z (the middle, on the ground), cos and sin of the heading on the map,
// length (along the heading) and width in tiles, shape, then colour r g b a (0..1).

import { createProgram, createBuffer, uniformLocations } from './gl.js';

export const SHAPE_DOT = 0, SHAPE_ARROW = 1, SHAPE_RING = 2, SHAPE_CROSS = 3, SHAPE_SQUARE = 4;
const FLOATS = 12;

const VS = `#version 300 es
layout(location = 0) in vec2 aCorner;   // -0.5..0.5
layout(location = 1) in vec3 iPos;
layout(location = 2) in vec4 iDir;      // cos, sin, length, width
layout(location = 3) in float iShape;
layout(location = 4) in vec4 iColour;
uniform mat4 uViewProj;
out vec2 vUv;
out float vShape;
out vec4 vColour;
void main() {
  vUv = aCorner;
  vShape = iShape;
  vColour = iColour;
  vec2 l = vec2(aCorner.x * iDir.z, aCorner.y * iDir.w);
  vec2 g = vec2(iDir.x * l.x - iDir.y * l.y, iDir.y * l.x + iDir.x * l.y);
  gl_Position = uViewProj * vec4(iPos + vec3(g, 0.12), 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUv;
in float vShape;
in vec4 vColour;
out vec4 outColour;
// Signed distance (in uv units, negative inside) of each shape.
float arrow(vec2 p) {
  // Shaft from the back to the head, then a head out to the tip at x = 0.5.
  float shaft = max(max(-0.5 - p.x, p.x - 0.12), abs(p.y) - 0.13);
  float head = max(max(0.02 - p.x, p.x - 0.5), abs(p.y) - (0.5 - p.x) * 1.05);
  return min(shaft, head);
}
void main() {
  vec2 p = vUv;
  float d;
  int s = int(vShape + 0.5);
  if (s == 0) d = length(p) - 0.5;
  else if (s == 1) d = arrow(p);
  else if (s == 2) d = abs(length(p) - 0.36) - 0.12;
  else if (s == 3) d = max(abs(abs(p.x) - abs(p.y)) * 0.7071 - 0.09, max(abs(p.x), abs(p.y)) - 0.45);
  else { vec2 q = abs(p) - vec2(0.32); d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.12; }
  float aa = fwidth(d) * 1.2 + 1e-4;
  float alpha = 1.0 - smoothstep(-aa, aa, d);
  if (alpha <= 0.003) discard;
  // A dark rim round every shape, so a light line reads on light ground.
  float rim = smoothstep(-0.11 - aa, -0.11 + aa, d);
  vec3 c = mix(vColour.rgb, vColour.rgb * 0.28, rim * 0.85);
  float a = alpha * vColour.a;
  outColour = vec4(c * a, a);
}`;

const QUAD = new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);

/** A list of marks to fill: push() one mark, then hand `data` and `n` to the layer. */
export function createMarkList(capacity = 256) {
  const list = {
    n: 0, data: new Float32Array(capacity * FLOATS),
    clear() { list.n = 0; },
    /** One mark at (x, y, z), heading (hx, hy) (need not be unit length), size, shape, colour [r, g, b] 0..255. */
    push(x, y, z, hx, hy, length, width, shape, rgb, alpha = 1) {
      if ((list.n + 1) * FLOATS > list.data.length) {
        const bigger = new Float32Array(list.data.length * 2);
        bigger.set(list.data);
        list.data = bigger;
      }
      const len = Math.hypot(hx, hy) || 1;
      const o = list.n++ * FLOATS, d = list.data;
      d[o] = x; d[o + 1] = y; d[o + 2] = z;
      d[o + 3] = hx / len; d[o + 4] = hy / len; d[o + 5] = length; d[o + 6] = width;
      d[o + 7] = shape;
      d[o + 8] = rgb[0] / 255; d[o + 9] = rgb[1] / 255; d[o + 10] = rgb[2] / 255; d[o + 11] = alpha;
    },
  };
  return list;
}

export function createTrailLayer(gl) {
  const program = createProgram(gl, VS, FS);
  const u = uniformLocations(gl, program, ['uViewProj']);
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
  const attr = (loc, size, offset) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, offset * 4);
    gl.vertexAttribDivisor(loc, 1);
  };
  attr(1, 3, 0); attr(2, 4, 3); attr(3, 1, 7); attr(4, 4, 8);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadIbo);
  gl.bindVertexArray(null);

  // The parts, in buffer order: 0 the preview, 1 the area around a selected worker, 2 the
  // direction arrows (they follow walking workers: rewriting them uploads only their own range),
  // 3 and 4 the "as ordered" lines of siege weapons (the editor's, a selected weapon's: aimview.js;
  // rebuilt only when the orders change). Each keeps its own copy; the buffer holds them one after
  // another.
  const PARTS = 5;
  const partN = new Int32Array(PARTS), partData = [];
  for (let k = 0; k < PARTS; k++) partData.push(new Float32Array(0));
  let gpuFloats = 0, total = 0;
  let cpu = new Float32Array(256 * FLOATS);
  const stats = { marks: 0, uploads: 0 };
  const offset = (k) => { let o = 0; for (let j = 0; j < k; j++) o += partN[j]; return o; };

  /** Sets part k from a mark list (null clears it) and uploads what changed. */
  function setPart(k, list) {
    const n = list ? list.n : 0;
    if (n === 0 && partN[k] === 0) return;
    const sizeChanged = n !== partN[k];
    if (partData[k].length < n * FLOATS) partData[k] = new Float32Array(Math.max(n * FLOATS, partData[k].length * 2));
    if (n) partData[k].set(list.data.subarray(0, n * FLOATS));
    partN[k] = n;
    total = offset(PARTS);
    let first = k;
    if (cpu.length < total * FLOATS) { cpu = new Float32Array(Math.max(total * FLOATS, cpu.length * 2)); first = 0; }
    // Lay out the parts from this one on (the earlier ones have not moved, unless the copy grew).
    for (let j = first; j < PARTS; j++) if (partN[j]) cpu.set(partData[j].subarray(0, partN[j] * FLOATS), offset(j) * FLOATS);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    if (gpuFloats < total * FLOATS) {
      gpuFloats = cpu.length;
      gl.bufferData(gl.ARRAY_BUFFER, gpuFloats * 4, gl.DYNAMIC_DRAW);
      if (total) gl.bufferSubData(gl.ARRAY_BUFFER, 0, cpu, 0, total * FLOATS);
    } else {
      const start = offset(k) * FLOATS, end = (sizeChanged ? total : offset(k + 1)) * FLOATS;
      if (end > start) gl.bufferSubData(gl.ARRAY_BUFFER, start * 4, cpu, start, end - start);
    }
    stats.uploads++;
  }
  /** The preview (part 0). */
  const setFixed = (list) => setPart(0, list);
  /** The direction arrows (part 2). */
  const setMoving = (list) => setPart(2, list);
  /** The area around a selected worker and the line to what it walks toward (part 1). */
  const setArea = (list) => setPart(1, list);

  /** Draws every mark: blended, no depth test, no depth writes. */
  function draw(cam, rstats) {
    const n = total;
    stats.marks = n;
    if (n === 0) return;
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.uViewProj, false, cam.viewProj);
    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, n);
    gl.bindVertexArray(null);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    rstats.drawCalls++;
    rstats.triangles += n * 2;
  }

  return { setFixed, setMoving, setArea, setPart, draw, stats, get count() { return total; } };
}
