// Whole-number value noise and an integer square root, for the map generator. Noise values
// sit on a grid of hashed corner values and are blended with a fixed-point smooth curve, so
// the result is a smooth hill shape computed only with integers (the same in every browser).

import { hash2 } from './rng.js';

// Values are 0..NOISE_MAX. Weights are fixed point with 10 bits (0..1024).
export const NOISE_MAX = 1023;
const ONE = 1024;

/** Smooth step 3u^2 - 2u^3 in fixed point: u and the result are 0..1024. */
function smooth(u) {
  return ((((u * u) >> 10) * (3 * ONE - 2 * u)) >> 10);
}

/**
 * 2D value noise at tile (x, y) with grid points every `size` tiles: 0..1023. x and y must not
 * be negative.
 */
export function valueNoise2(seed, x, y, size) {
  const gx = Math.floor(x / size), gy = Math.floor(y / size);
  const wx = smooth(Math.floor(((x - gx * size) * ONE) / size));
  const wy = smooth(Math.floor(((y - gy * size) * ONE) / size));
  const a = hash2(seed, gx, gy) & NOISE_MAX, b = hash2(seed, gx + 1, gy) & NOISE_MAX;
  const c = hash2(seed, gx, gy + 1) & NOISE_MAX, d = hash2(seed, gx + 1, gy + 1) & NOISE_MAX;
  const top = a + (((b - a) * wx) >> 10);
  const bottom = c + (((d - c) * wx) >> 10);
  return top + (((bottom - top) * wy) >> 10);
}

/** 1D value noise along a line, grid points every `size` steps: 0..1023. t must not be negative. */
export function valueNoise1(seed, t, size) {
  const g = Math.floor(t / size);
  const w = smooth(Math.floor(((t - g * size) * ONE) / size));
  const a = hash2(seed, g, 0) & NOISE_MAX, b = hash2(seed, g + 1, 0) & NOISE_MAX;
  return a + (((b - a) * w) >> 10);
}

/** Largest whole number whose square is at most n (n a whole number, 0 <= n < 2^26). */
export function isqrt(n) {
  if (n < 2) return n < 0 ? 0 : n;
  let x = n, y = (x + 1) >> 1;
  while (y < x) {
    x = y;
    y = (x + Math.floor(n / x)) >> 1;
  }
  return x;
}
