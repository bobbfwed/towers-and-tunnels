# Towers and Tunnels

A castle siege game for the browser. The first playable version runs at
https://bobbfwed.github.io/towers-and-tunnels/.

Each player has a medieval castle and a crowd of small hooded workers. You do not steer them.
You give each worker, or a whole group, a job: a list of orders ("north-east for two seconds,
follow the road for four, collect wood"). They follow it to the end, whatever happens (off
cliffs, into ponds), walk home the way they came, unload, and start again. With up to a hundred of them you gather wood,
stone, iron, food and sulfur, dig tunnels through ground that can be taken apart anywhere,
build and repair, put siege weapons together and fire them, and try to bring down the other
castle before yours falls.

- A 3D low-poly world seen from a camera you can move, zoom and turn, with a cutaway and an
  X-ray view for what happens underground.
- Runs in the browser with no installation, on desktop and on higher-end phones.
- The first playable version is one player against a computer opponent. Play between people,
  2 to 8 at a time, comes after it.

## Status

Version 0.1 is the first playable version: one player against a computer opponent, on a small
map with two castles. It is published at https://bobbfwed.github.io/towers-and-tunnels/ and
follows the `main` branch. A match can be won and lost, on a desktop and on a higher-end
phone held sideways.

You start with five workers at your castle door. You give them jobs (farmer, woodcutter, stone
miner, iron miner, or lists you write yourself) and set each job's share of your crowd; food
pays for more workers. You arm workers with spears and swords, post guards, send armed parties
down the road, and put catapults and trebuchets together, which you aim by sending a runner
with new orders and watching where the shot lands. Land you have not seen lies under cloud.
The red castle is run by a bot that does the same things: left alone, it takes your keep after
about fifteen minutes. A castle is beaten when its keep is destroyed or taken. "How to play"
on the start screen has the rest in ten points.

Still to come: play between people (with chat), a viewer for recorded matches, day and night,
water that drains into tunnels, sound, and a lot of balancing. The design, the decisions and
the build order are in [PLAN.md](PLAN.md).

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
