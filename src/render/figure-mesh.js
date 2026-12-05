// Turns the figure table (FIGURE in models.js) into one small mesh for the graphics card. Pure:
// no WebGL, so the model is tested in Node.
//
// Each box has its own eight corners (five for a point), shared by its faces: a box is one
// colour and one part, and the faces are flat-shaded from the world position in the fragment
// shader, so no corner needs to be repeated per face. A vertex is 16 bytes:
//   x y z   float32, the corner, already scaled
//   r g b   bytes, the box's colour (ignored for team-coloured boxes)
//   kind    byte: part | colour role << 3 | band << 5 (decoded in the vertex shader)
// Triangles are wound counter-clockwise seen from outside, like the ground mesh.

export const FIGURE_PARTS = ['body', 'head', 'legL', 'legR', 'armL', 'armR'];
// 'load': the colour of the resource carried (the box in a carrier's arms).
export const COLOUR_ROLES = { fixed: 0, team: 1, hood: 2, load: 3 };
// Bands 4 to 7 mark the parts of what a worker holds (PICK in models.js), so the shader can show
// the right tool head: the bare-handed pick, an axe head, a shovel blade, the handle.
// In the mesh of what a worker holds, 1 and 2 (painted bands only on the figure itself) mark
// the hand weapon instead: the spear's parts and the sword's (milestone 5).
export const BANDS = { none: 0, boot: 1, hand: 2, face: 3, pickHead: 4, axeHead: 5, shovelHead: 6, handle: 7, spear: 1, sword: 2 };
export const FIGURE_VERTEX_BYTES = 16;

const FACE_CORNERS = {
  bottom: [0, 1, 2, 3], top: [4, 5, 6, 7], back: [0, 1, 5, 4],
  left: [1, 2, 6, 5], front: [2, 3, 7, 6], right: [3, 0, 4, 7],
};
const ALL_FACES = 'bottom top back left front right';

/** The eight corners of a box entry, before scale: bottom four, then top four. */
function boxCorners(b) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const hx = b.top ? b.top[0] : (x1 - x0) / 2, hy = b.top ? b.top[1] : (y1 - y0) / 2;
  return [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [cx - hx, cy - hy, z1], [cx + hx, cy - hy, z1], [cx + hx, cy + hy, z1], [cx - hx, cy + hy, z1],
  ];
}

/** A four-sided point: base square around `from`, square to the axis, apex at `to`. */
function spikeCorners(s) {
  const a = s.from, b = s.to;
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  const u = d.map((v) => v / len);
  const ref = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
  const p = norm(cross(u, ref)), q = norm(cross(u, p));
  const w = s.width / 2;
  const at = (i, j) => [a[0] + (p[0] * i + q[0] * j) * w, a[1] + (p[1] * i + q[1] * j) * w, a[2] + (p[2] * i + q[2] * j) * w];
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), b.slice()];
}

function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; }

/**
 * Builds the mesh. Returns { vertices (ArrayBuffer, interleaved), vertexCount, indices
 * (Uint16Array), triangles, boxes, min, max } with min and max the scaled bounds.
 */
export function buildFigureMesh(model) {
  const s = model.scale;
  const solids = [];   // { corners, tris: [[i, j, k]...], colour, kind }
  for (const b of model.boxes) {
    const part = FIGURE_PARTS.indexOf(b.part);
    if (part < 0) throw new Error(`figure box with unknown part ${b.part}`);
    const role = b.colour in COLOUR_ROLES ? COLOUR_ROLES[b.colour] : COLOUR_ROLES.fixed;
    // A load part (0.1.01) carries its own colour and, in the band, the resource it belongs to
    // (0 to 7), so the shader shows only the shape of the resource carried.
    const colour = role === COLOUR_ROLES.fixed ? model.colours[b.colour] : b.loadColour || [255, 255, 255];
    if (!colour) throw new Error(`figure box with unknown colour ${b.colour}`);
    const band = b.load !== undefined ? b.load & 7 : BANDS[b.band || 'none'];
    const kind = part | (role << 3) | (band << 5);
    let corners, tris = [];
    if (b.spike) {
      corners = spikeCorners(b.spike);
      for (let i = 0; i < 4; i++) tris.push([i, (i + 1) % 4, 4]);
    } else {
      corners = boxCorners(b);
      for (const name of (b.faces || ALL_FACES).split(/\s+/)) {
        const f = FACE_CORNERS[name];
        if (!f) throw new Error(`figure box with unknown face ${name}`);
        tris.push([f[0], f[1], f[2]], [f[0], f[2], f[3]]);
      }
    }
    corners = corners.map((c) => [c[0] * s, c[1] * s, c[2] * s]);
    // Wind every triangle outward: away from the middle of its solid. (A flat face, the painted
    // face patch, is wound to look forward.)
    const mid = corners.reduce((m, c) => [m[0] + c[0] / corners.length, m[1] + c[1] / corners.length, m[2] + c[2] / corners.length], [0, 0, 0]);
    tris = tris.map(([i, j, k]) => {
      const A = corners[i], B = corners[j], C = corners[k];
      const n = cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]);
      const out = [(A[0] + B[0] + C[0]) / 3 - mid[0], (A[1] + B[1] + C[1]) / 3 - mid[1], (A[2] + B[2] + C[2]) / 3 - mid[2]];
      let dot = n[0] * out[0] + n[1] * out[1] + n[2] * out[2];
      if (Math.abs(dot) < 1e-9) dot = n[1]; // a flat face: forward is outward
      return dot < 0 ? [i, k, j] : [i, j, k];
    });
    solids.push({ corners, tris, colour, kind });
  }

  const vertexCount = solids.reduce((n, so) => n + so.corners.length, 0);
  const triangles = solids.reduce((n, so) => n + so.tris.length, 0);
  const vertices = new ArrayBuffer(vertexCount * FIGURE_VERTEX_BYTES);
  const f32 = new Float32Array(vertices), u8 = new Uint8Array(vertices);
  const indices = new Uint16Array(triangles * 3);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let v = 0, t = 0;
  for (const so of solids) {
    const base = v;
    for (const c of so.corners) {
      f32[v * 4] = c[0]; f32[v * 4 + 1] = c[1]; f32[v * 4 + 2] = c[2];
      const o = v * FIGURE_VERTEX_BYTES + 12;
      u8[o] = so.colour[0]; u8[o + 1] = so.colour[1]; u8[o + 2] = so.colour[2]; u8[o + 3] = so.kind;
      for (let a = 0; a < 3; a++) { if (c[a] < min[a]) min[a] = c[a]; if (c[a] > max[a]) max[a] = c[a]; }
      v++;
    }
    for (const [i, j, k] of so.tris) { indices[t++] = base + i; indices[t++] = base + j; indices[t++] = base + k; }
  }
  return { vertices, vertexCount, indices, triangles, boxes: model.boxes.length, min, max };
}
