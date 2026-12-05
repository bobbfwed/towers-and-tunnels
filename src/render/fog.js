// The fog of war on the page (milestone 6), the part with no WebGL in it, so it can be tested:
//   - visibleTo: THE one test of whether the player at this screen may see a thing. Every drawing
//     layer and every panel that shows other players' things asks it, so none can forget;
//   - writeFogTexels: the bytes of the small fog texture the shaders read (cloud.js uploads them).
//
// The rules keep what each player has seen and watches now (src/sim/sight.js). This file only
// reads that. With the fog off (?fog=0, the benchmark) everything is visible.
//
// What is hidden where (the brief, decided with the owner): outside the watched area the player
// does not see other players' workers, siege weapons, shots and hits, huts, building sites and
// piles, nor anything read out about them (the enemy keep's health). Castle pieces, trees,
// boulders and crops show wherever the tile has been seen (greyed by the ground's shader where it
// is not watched now), and are hidden under the cloud where it has never been seen. The player's
// own things always show.

/** Kinds of things, for visibleTo. */
export const SEE_WORKER = 0, SEE_WEAPON = 1, SEE_SHOT = 2, SEE_HUT = 3, SEE_PIECE = 4, SEE_NATURE = 5, SEE_INFO = 6;
// What a kind needs when it is not the player's own: 2 the tile watched now, 1 seen at some time.
// SEE_HUT covers huts, sites and piles; SEE_NATURE trees, stumps, boulders, crops and bushes (no
// owner); SEE_INFO what is read out about a thing (a health on a panel, a message).
const NEED = Uint8Array.of(2, 2, 2, 2, 1, 1, 2);

/** The three states of a tile for a player, as fogStateAt gives them. */
export const FOG_NEVER = 0, FOG_SEEN = 1, FOG_WATCHED = 2;

/**
 * What the page looks through: the world, the player at this screen and whether the fog is on.
 * Change `player` or `on` in place; the layers read them every time.
 */
export function createFogView(world, player = 0, on = true) {
  return { world, player, on };
}

/**
 * May the player of fog view `fv` see a thing of kind `kind` (SEE_*) belonging to `owner` (-1 for
 * nobody: trees, piles) on tile (x, y), or, for a thing covering several tiles, anywhere on the
 * tiles from (x, y) to (x1, y1)? Fractions are rounded down (a shot in flight). The player's own
 * things are always visible; so is everything with no fog view or the fog off. Outside the map:
 * not visible.
 */
export function visibleTo(fv, kind, owner, x, y, x1 = x, y1 = y) {
  if (!fv || !fv.on) return true;
  if (owner === fv.player && kind !== SEE_NATURE) return true;
  const world = fv.world, W = world.width, H = world.height;
  let ax = Math.floor(x), ay = Math.floor(y), bx = Math.floor(x1), by = Math.floor(y1);
  if (ax < 0) ax = 0; if (ay < 0) ay = 0;
  if (bx >= W) bx = W - 1; if (by >= H) by = H - 1;
  if (ax > bx || ay > by) return false;
  const bits = NEED[kind] === 2 ? world.watch : world.seen;
  const bit = 1 << (fv.player & 7);
  for (let ty = ay; ty <= by; ty++) {
    const row = ty * W;
    for (let tx = ax; tx <= bx; tx++) if ((bits[row + tx] & bit) !== 0) return true;
  }
  return false;
}

/** The state of tile t (y * width + x) for player p: FOG_NEVER, FOG_SEEN or FOG_WATCHED. */
export function fogStateAt(world, p, t) {
  const bit = 1 << (p & 7);
  return (world.watch[t] & bit) !== 0 ? FOG_WATCHED : (world.seen[t] & bit) !== 0 ? FOG_SEEN : FOG_NEVER;
}

/**
 * The fog texture's bytes for the tiles from (x0, y0) up to but not including (x1, y1), into
 * `rgba` (width * height * 4 bytes, one texel per tile, row by row from the north). A texel holds
 * the state the picture eases from in R (seen) and G (watched), and the state now in B and A (255
 * yes, 0 no); the shaders show mix(RG, BA, t) as t runs from 0 to 1 over a third of a second.
 * `t` is how far the last easing had got: what was on screen becomes the new starting point, so
 * nothing jumps when the sight changes again before an easing is over.
 */
export function writeFogTexels(world, player, rgba, x0, y0, x1, y1, t = 1) {
  const W = world.width, seen = world.seen, watch = world.watch, bit = 1 << (player & 7);
  const k = t <= 0 ? 0 : t >= 1 ? 1 : t;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const tile = y * W + x, o = tile * 4;
      const nowSeen = (seen[tile] & bit) !== 0 ? 255 : 0;
      const nowWatched = (watch[tile] & bit) !== 0 ? 255 : 0;
      rgba[o] = Math.round(rgba[o] + (rgba[o + 2] - rgba[o]) * k);
      rgba[o + 1] = Math.round(rgba[o + 1] + (rgba[o + 3] - rgba[o + 1]) * k);
      rgba[o + 2] = nowSeen;
      rgba[o + 3] = nowWatched;
    }
  }
}
