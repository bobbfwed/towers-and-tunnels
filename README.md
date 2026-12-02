# Towers and Tunnels

A castle siege game for the browser, in the making. An early preview runs at
https://bobbfwed.github.io/towers-and-tunnels/.

Each player has a medieval castle and a crowd of small hooded workers. You do not steer them.
You write each worker, or a whole group, a list of orders ("go east along the road, collect
wood, come home, drop it, repeat"), and they follow it to the end, whatever happens: off
cliffs, into ponds, back and forth in a pit. With up to a hundred of them you gather wood,
stone, iron, food and sulfur, dig tunnels through ground that can be taken apart anywhere,
build and repair, put siege weapons together and fire them, and try to bring down the other
castle before yours falls.

- A 3D low-poly world seen from a camera you can move, zoom and turn, with a cutaway and an
  X-ray view for what happens underground.
- Runs in the browser with no installation, on desktop and on higher-end phones.
- The first version will be one player against a computer opponent. Play between people, 2 to
  8 at a time, comes after it.

## Status

An early preview is published at https://bobbfwed.github.io/towers-and-tunnels/ and follows
the `main` branch. It is not a finished game, but it can be played with: two castles of walls,
towers and a keep in a 3D world, workers following the lists of orders you write, an economy
(food to pay for workers, wood, stone, iron, tools that wear out, storage huts), tunnels that
bring walls down, repairs and moats, spears and swords, guards, and catapults and trebuchets
that you aim by sending a runner with new orders and watching where the shot lands. The red
castle is run by a simple stand-in that posts guards and sends small raids; a real opponent,
fog of war and play between people are still to come. The design, the decisions and the build
order are in [PLAN.md](PLAN.md).

## Running it locally

The game is plain JavaScript with no build step and no packages. With Node 24 installed:

```
node tools/serve.mjs
```

Then open http://localhost:5173/. Tests run with `node --test`.

## Licence

Copyright 2026 Brandon Nimon. Licensed under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md): you may play, study, change and share the
game for any noncommercial purpose, as long as you keep the licence terms and the credit line
with it. Selling it or using it commercially is reserved to the copyright holder.
