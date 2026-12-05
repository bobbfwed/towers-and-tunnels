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

// The fog of war (milestone 6, cloud.js): with FOG defined (the fog is on), fogged(c, p) greys a
// colour where the player does not watch the tile under world point p now, and turns it into the
// cloud's colour where he has never seen it. The texture's linear filtering blends one tile into
// the next, so the edges are soft; uFogInfo.z eases the old state (rg) into the new (ba).
#ifdef FOG
uniform highp sampler2D uFogTex;
uniform vec3 uFogInfo; // map width, height, easing 0..1
vec2 fogAt(vec2 p) {
  // The place read is wobbled by up to most of a tile, so the edges of sight (squares in the
  // rules) wander like the edge of a mist instead of running in straight lines.
  p += vec2(sin(p.y * 0.83 + p.x * 0.31), sin(p.x * 0.77 - p.y * 0.36 + 1.7)) * 0.7;
  vec4 f = texture(uFogTex, p / uFogInfo.xy);
  return mix(f.rg, f.ba, uFogInfo.z);
}
vec3 fogged(vec3 c, vec3 world) {
  vec2 f = fogAt(world.xy);
  float seen = smoothstep(0.3, 0.97, f.x);
  float watched = smoothstep(0.15, 0.85, f.y);
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  vec3 grey = mix(vec3(l), c, FOG_KEEP) * FOG_DIM + FOG_TINT;
  c = mix(grey, c, watched);
  return mix(FOG_CLOUD, c, seen);
}
#else
vec3 fogged(vec3 c, vec3 world) { return c; }
#endif
`;

/**
 * The fog's state for this frame, shared by every program that reads the fog texture (set by
 * cloud.js before drawing, read by setLightUniforms): the texture unit it stays bound to, the
 * map's size and the easing.
 */
export const FOG_FRAME = { unit: 7, width: 1, height: 1, t: 1 };

// Lines added after "#version" in every program made by createVariants (setShaderDefines).
let extraDefines = '';
/**
 * Defines for every program made from now on by createVariants (the fog's switch and colours).
 * Called once by the renderer before it makes its layers.
 */
export function setShaderDefines(text) {
  extraDefines = text;
}

// Variants of one program for the three ways the world is seen. The plain variant is the
// surface view, exactly as before: no cut test in it at all, because a shader that can discard
// fragments may lose the graphics card's early depth test, and surface mode must cost what it
// always cost. The others are made only when first needed.
//   VARIANT_PLAIN  the surface view
//   VARIANT_CUT    the cutaway: fragments on the camera's side of the cut plane are dropped
//   VARIANT_GHOST  the overhead X-ray: the surface is drawn as a faint ghost
export const VARIANT_PLAIN = 0, VARIANT_CUT = 1, VARIANT_GHOST = 2;
const VARIANT_DEFINES = ['', '#define CUT 1\n', '#define GHOST 1\n'];

// Shared by every shader that takes part in the views. CUT_AWAY(p) drops the fragment if world
// point p is on the removed side; ghost(c) turns a colour into its X-ray ghost.
export const VIEW_GLSL = `
#ifdef CUT
uniform vec4 uCut; // (a, b, c, d): removed where dot(p, abc) > d
#define CUT_AWAY(p) if (dot((p), uCut.xyz) > uCut.w) discard
#define IS_CUT_AWAY(p) (dot((p), uCut.xyz) > uCut.w)
#else
#define CUT_AWAY(p)
#define IS_CUT_AWAY(p) false
#endif
#ifdef GHOST
uniform vec3 uGhost;      // the dark the ghost fades into
uniform float uGhostMix;  // how much of the real colour still shows
// Mostly the brightness, with a little of the hue, so roads, water and walls still show as
// shapes but nothing competes with the plan drawn over it.
vec3 ghost(vec3 c) {
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  return mix(uGhost, mix(vec3(l), c, 0.35), uGhostMix);
}
#else
vec3 ghost(vec3 c) { return c; }
#endif
`;
export const VIEW_UNIFORMS = ['uCut', 'uGhost', 'uGhostMix'];

/**
 * A set of lazily compiled variants of one program. get(v) returns { program, u } with u the
 * locations of `names` and of the view uniforms. init(program, u), if given, runs once for each
 * variant when it is made (for uniforms that never change), with the program in use.
 */
export function createVariants(gl, vertexSource, fragmentSource, names, init = null) {
  const made = [null, null, null];
  const inject = (src, d) => (d ? src.replace('#version 300 es\n', `#version 300 es\n${d}`) : src);
  const defines = extraDefines;
  return {
    get(v) {
      if (!made[v]) {
        const d = defines + VARIANT_DEFINES[v];
        const program = createProgram(gl, inject(vertexSource, d), inject(fragmentSource, d));
        made[v] = { program, u: uniformLocations(gl, program, [...names, ...VIEW_UNIFORMS]) };
        if (init) {
          const current = gl.getParameter(gl.CURRENT_PROGRAM);
          gl.useProgram(program);
          init(program, made[v].u);
          gl.useProgram(current);
        }
      }
      return made[v];
    },
  };
}

/**
 * Sets the view uniforms of a variant from the frame's view (see renderer.js): the cut plane for
 * VARIANT_CUT, the ghost colours for VARIANT_GHOST.
 */
export function setViewUniforms(gl, u, view) {
  if (u.uCut) gl.uniform4fv(u.uCut, view.plane);
  if (u.uGhost) { gl.uniform3fv(u.uGhost, view.ghost); gl.uniform1f(u.uGhostMix, view.ghostMix); }
}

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
  if (u.uFogInfo) {
    gl.uniform1i(u.uFogTex, FOG_FRAME.unit);
    gl.uniform3f(u.uFogInfo, FOG_FRAME.width, FOG_FRAME.height, FOG_FRAME.t);
  }
}

export const LIGHT_UNIFORMS = ['uEye', 'uSun', 'uSunColour', 'uSkyLight', 'uGroundLight', 'uHaze', 'uFog', 'uFogTex', 'uFogInfo'];
