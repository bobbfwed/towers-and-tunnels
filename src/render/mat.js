// The few matrix and vector functions the renderer needs. Matrices are 4 by 4, column-major
// (as WebGL wants them), in Float32Arrays. Every function writes into an array passed in, so
// nothing is allocated per frame.

/** out = perspective projection; fovy in radians. */
export function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

/**
 * out = view matrix for an eye at e with right s, up u and forward f (unit vectors). Rows are
 * s, u and -f, so the eye looks down its -z axis as WebGL expects.
 */
export function viewFromBasis(out, e, s, u, f) {
  out[0] = s[0]; out[4] = s[1]; out[8] = s[2]; out[12] = -(s[0] * e[0] + s[1] * e[1] + s[2] * e[2]);
  out[1] = u[0]; out[5] = u[1]; out[9] = u[2]; out[13] = -(u[0] * e[0] + u[1] * e[1] + u[2] * e[2]);
  out[2] = -f[0]; out[6] = -f[1]; out[10] = -f[2]; out[14] = f[0] * e[0] + f[1] * e[1] + f[2] * e[2];
  out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
  return out;
}

/** out = a * b. out may not be a or b. */
export function multiply(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

/**
 * The six planes of the view volume of a view-projection matrix m, as (a, b, c, d) with the
 * normal pointing inward: a point p is inside when a*x + b*y + c*z + d >= 0 for all six.
 */
export function frustumPlanes(out, m) {
  for (let i = 0; i < 6; i++) {
    const row = i >> 1, sign = i & 1 ? -1 : 1;
    const a = m[3] + sign * m[row], b = m[7] + sign * m[4 + row];
    const c = m[11] + sign * m[8 + row], d = m[15] + sign * m[12 + row];
    const len = Math.hypot(a, b, c) || 1;
    out[i * 4] = a / len; out[i * 4 + 1] = b / len; out[i * 4 + 2] = c / len; out[i * 4 + 3] = d / len;
  }
  return out;
}

/** True if the box touches the view volume (it may be a little generous at the corners). */
export function boxVisible(planes, x0, y0, z0, x1, y1, z1) {
  for (let i = 0; i < 24; i += 4) {
    const a = planes[i], b = planes[i + 1], c = planes[i + 2];
    // The box corner farthest along the plane's normal.
    const x = a >= 0 ? x1 : x0, y = b >= 0 ? y1 : y0, z = c >= 0 ? z1 : z0;
    if (a * x + b * y + c * z + planes[i + 3] < 0) return false;
  }
  return true;
}

/** Distance from point (px, py, pz) to the nearest point of a box (0 inside). */
export function boxDistance(px, py, pz, x0, y0, z0, x1, y1, z1) {
  const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
  const dy = py < y0 ? y0 - py : py > y1 ? py - y1 : 0;
  const dz = pz < z0 ? z0 - pz : pz > z1 ? pz - z1 : 0;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
