// A stand-in for a computer player until the real bot (milestone 7): every so often it turns the
// player's gate scroll to the next of his named scrolls, so the workers coming out are spread
// over all the starter jobs. It acts only through commands, as every player must.

const EVERY_TICKS = 240; // 12 seconds: about six new workers per scroll while the castle fills

/**
 * world: the match; player: whom it plays; issue(command): how it acts (the page's issue, or
 * applyCommand in tests). Call afterTick() after every tick.
 */
export function createDemoBot({ world, player, issue, every = EVERY_TICKS }) {
  return {
    player,
    afterTick() {
      if (world.tick % every !== 0) return;
      const ids = [];
      for (const s of world.scrolls) if (s && s.owner === player && !s.custom) ids.push(s.id);
      if (ids.length === 0) return;
      ids.sort((a, b) => a - b);
      const k = ids.indexOf(world.gateScroll[player]);
      issue({ t: 'gate', p: player, id: ids[(k + 1) % ids.length] });
    },
  };
}
