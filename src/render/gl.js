// Small WebGL 2 helpers: compiling shaders, linking programs, making buffers and the shared
// index list that turns quads into triangles. Kept tiny on purpose (see PLAN.md 5.4 for why
// there is no 3D library).

/** Compiles and links a program; throws with the driver's message if it fails. */
export function createProgram(gl, vertexSource, fragmentSource) {
  const vs = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`WebGL program did not link: ${gl.getProgramInfoLog(program)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return program;
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    throw new Error(`WebGL shader did not compile: ${gl.getShaderInfoLog(shader)}`);
  }
  return shader;
}

/** The locations of the named uniforms, as an object. */
export function uniformLocations(gl, program, names) {
  const out = {};
  for (const n of names) out[n] = gl.getUniformLocation(program, n);
  return out;
}

/** A buffer filled with data (a typed array) for the given target. */
export function createBuffer(gl, target, data, usage = gl.STATIC_DRAW) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, data, usage);
  return buffer;
}

/** Indices for `quads` quads of 4 vertices each: 0 1 2, 0 2 3, 4 5 6, 4 6 7 ... */
export function quadIndices(quads, big) {
  const idx = big ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
  for (let q = 0, i = 0; q < quads; q++, i += 6) {
    const v = q * 4;
    idx[i] = v; idx[i + 1] = v + 1; idx[i + 2] = v + 2;
    idx[i + 3] = v; idx[i + 4] = v + 2; idx[i + 5] = v + 3;
  }
  return idx;
}

/** Name of the graphics device, where the browser tells it. */
export function deviceName(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return String(name || 'unknown');
}

// The light and haze shared by every shader that draws solid things. Faces are flat-shaded:
// the normal comes from the change of world position across the pixel, turned to face the
// eye (each face is only ever seen from its front).
export const LIGHT_GLSL = `
uniform vec3 uEye;
uniform vec3 uSun;
uniform vec3 uSunColour;
uniform vec3 uSkyLight;
uniform vec3 uGroundLight;
uniform vec3 uHaze;
uniform vec2 uFog; // haze starts at x, is complete at y (distance from the eye)

vec3 flatNormal(vec3 world) {
  vec3 n = normalize(cross(dFdx(world), dFdy(world)));
  return dot(n, uEye - world) < 0.0 ? -n : n;
}

vec3 lit(vec3 colour, vec3 n) {
  float sun = max(dot(n, uSun), 0.0);
  vec3 ambient = mix(uGroundLight, uSkyLight, n.z * 0.5 + 0.5);
  return colour * (ambient + uSunColour * (sun * 0.42));
}

vec3 hazed(vec3 colour, vec3 world) {
  float d = length(uEye - world);
  float f = smoothstep(uFog.x, uFog.y, d);
  return mix(colour, uHaze, f * f * (3.0 - 2.0 * f) * 0.5 + f * 0.5);
}
`;

/** Sets the uniforms of LIGHT_GLSL from the camera and the look. */
export function setLightUniforms(gl, u, camera, look) {
  const s = look.sunDirection, len = Math.hypot(s[0], s[1], s[2]);
  gl.uniform3f(u.uEye, camera.eye[0], camera.eye[1], camera.eye[2]);
  gl.uniform3f(u.uSun, s[0] / len, s[1] / len, s[2] / len);
  gl.uniform3fv(u.uSunColour, look.sunColour);
  gl.uniform3fv(u.uSkyLight, look.skyLight);
  gl.uniform3fv(u.uGroundLight, look.groundLight);
  gl.uniform3f(u.uHaze, look.haze[0] / 255, look.haze[1] / 255, look.haze[2] / 255);
  gl.uniform2f(u.uFog, camera.fogStart, camera.fogEnd);
}

export const LIGHT_UNIFORMS = ['uEye', 'uSun', 'uSunColour', 'uSkyLight', 'uGroundLight', 'uHaze', 'uFog'];
