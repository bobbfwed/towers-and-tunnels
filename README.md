# Towers and Tunnels

> **This game is not under active development.** Initial testing showed that it did not work
> as well in play as I had hoped it would. The last version, 0.1.01, stays published and can
> be played, and the code stays here as it is.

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

Version 0.1 is the first playable version: one player against a computer opponent. It is
published at https://bobbfwed.github.io/towers-and-tunnels/ and follows the `main` branch.
It runs on a desktop and on a higher-end phone held sideways.

You start with five workers at your castle door. You give them jobs (farmer, woodcutter, stone
miner, iron miner, or lists you write yourself) and set each job's share of your crowd. The
keep makes new workers by itself, and food buys more. Supplies near your castle are small;
the rich places lie further out, along a network of roads with forks and dead ends, and
somewhere on it is the red castle, under cloud until you have found it. Hand weapons are weak
against a castle: you take it with catapults and trebuchets, which you aim by sending a
runner with new orders and watching where the shot lands. Archers in a keep cannot be
attacked and keep it from being taken until siege shots have felled them. "How to play" on
the start screen has the rest in ten points.

**Release 0.1.01 is a step between two versions of the opponent.** The game was changed a
good deal after the first play (a larger map, weaker hand weapons, keep archers), and the
bot is being rewritten for it. In this release the red castle runs its economy and defends
itself with archers, guards and menders, but does not explore or attack yet.

Something odd while playing? Menu, "Save match record", and send the file: a match can be
replayed exactly from it (`node tools/replay.mjs <file>`).

Not built, and not planned while development is stopped: the bot's attack, archers and
arrows drawn at the keep, play between people (with chat), day and night, water that drains
into tunnels, music, and a lot of balancing. The design, the decisions and the build order
as they stood are in [PLAN.md](PLAN.md).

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
