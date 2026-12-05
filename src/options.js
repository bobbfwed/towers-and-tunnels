// The page's options from its address (no DOM here, so the tests can read them too).
//   seed=N     fixes the map; without it every match gets a new one (random() picks it: the page's
//              own choice, not the rules': the rules only ever see the number)
//   play=1     skips the start screen (the checking tools and the benchmark use it)
//   size, workers, view, known=all, fog=0, debug=1, dev=1: see src/main.js

/** The largest seed a new match picks by itself. */
export const SEED_MAX = 99999;

/**
 * Reads the page's options from a search string ("?seed=3&play=1"). random(): a number 0..1 for
 * a new seed (default Math.random). Returns { seed, seedFixed, play, startHeld, size, workers,
 * debug, dev, allKnown, fogOn, startView }. startHeld: the clock stands still until "Play".
 */
export function readPageOptions(search, random = Math.random) {
  const params = new URLSearchParams(search);
  const asked = Math.floor(Number(params.get('seed')));
  const seedFixed = params.get('seed') !== null && asked >= 1;
  const seed = seedFixed ? asked : 1 + Math.floor(random() * SEED_MAX);
  const play = params.get('play') === '1';
  const workerParam = params.get('workers');
  return {
    seed, seedFixed, play, startHeld: !play,
    size: Math.max(96, Math.min(1024, Math.round((Number(params.get('size')) || 160) / 16) * 16)),
    workers: workerParam === null ? null : Math.max(0, Math.min(5000, Math.round(Number(workerParam)) || 0)),
    debug: params.get('debug') === '1',
    dev: params.get('dev') === '1',
    allKnown: params.get('known') === 'all',
    fogOn: params.get('fog') !== '0',
    startView: params.get('view'),
  };
}

/**
 * The address of a new match from the address of this one: the same options, without play=1 (a
 * new match starts at the start screen). A fixed seed stays fixed (the same map again).
 */
export function newMatchUrl(href) {
  const u = new URL(href);
  u.searchParams.delete('play');
  return u.toString();
}
