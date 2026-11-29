// Seeded random numbers and coordinate hashes. Every browser must draw the same numbers from
// the same seed, so everything here is 32-bit integer arithmetic (Math.imul, shifts), which is
// exact and identical everywhere.

/** Scrambles one 32-bit number into another (a well-mixed integer finaliser). */
export function hash32(a) {
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d);
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return (a ^ (a >>> 16)) >>> 0;
}

/** Stateless hash of (seed, x, y): the same tile always gives the same number. For noise. */
export function hash2(seed, x, y) {
  return hash32((hash32((hash32(seed) + x) | 0) + y) | 0);
}

/** Stateless hash of (seed, x, y, z). */
export function hash3(seed, x, y, z) {
  return hash32((hash32((hash32((hash32(seed) + x) | 0) + y) | 0) + z) | 0);
}

/**
 * A generator's whole state is one 32-bit number in a typed array, so it can live inside the
 * world and be copied with slice(). The step is "mulberry32".
 */
export function createRng(seed) {
  return Uint32Array.of(hash32((seed ^ 0x5eed1e55) | 0));
}

/** Next unsigned 32-bit number. */
export function rngNext(r) {
  let t = (r[0] = (r[0] + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/**
 * A whole number from 0 to n - 1. n must be below 2^21, so that the product stays exact in a
 * double (2^32 * 2^21 = 2^53) and the result is the same everywhere.
 */
export function rngInt(r, n) {
  return Math.floor((rngNext(r) * n) / 4294967296);
}

/** A whole number from lo to hi, both included. */
export function rngRange(r, lo, hi) {
  return lo + rngInt(r, hi - lo + 1);
}
