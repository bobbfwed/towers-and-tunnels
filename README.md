# Towers and Tunnels

A castle siege game for the browser, in the making. Nothing is playable yet.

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

Version 0.0.01: planning is done and building is about to start. The design, the decisions
and the build order are in [PLAN.md](PLAN.md). When there is something to play, it will be at
https://bobbfwed.github.io/towers-and-tunnels/.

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
