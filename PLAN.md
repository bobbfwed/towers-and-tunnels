# Plan

The game has no name yet (see "Naming"). This file holds the idea, the decisions, the proposed
design, the open questions and the build order. It is the first thing to read and the first
thing to update when something is decided.

- **Decisions** are the owner's. They are fixed until he changes them.
- **Proposals** are the maintainer's reading of the idea, written down so there is something
  concrete to agree or disagree with. A proposal becomes a decision when the owner confirms it.
- **Open questions** each carry a recommendation, so work can continue on the recommended
  answer where waiting would hold things up.

## Status

| Date | Version | What |
|---|---|---|
| 2026-11-29 | 0.0.01 | Repository created. Licence, `CLAUDE.md`, this plan. Mockups made for the owner to choose from (in `explore/`, not committed): four side-view looks, three views from above (after the owner said the game needs 3D or 2.5D), four directive interfaces. |

Next steps, in order: the owner picks a view, a look and a directive interface; a name is chosen; the
open questions below are answered; the first technical prototype is built (milestone 1).

---

## 1. The idea

Each player has a castle in a medieval world and is given small workers to control. The workers
are mindless drones. Each one follows a list of directives and nothing else. A worker told to
"move left and collect wood" walks left until it can collect wood; if it never finds any, it
walks forever, or until it turns around at a cliff, walks off one, or falls into water or a trap
and is lost. A worker that cannot go on walks back and forth where it is until something changes.

The player's job is management. Resources are generous but limited, workers are limited, and
they do exactly what they were told long after it stopped being useful. A player will find he
has far too much of one resource, none of another, and twenty workers still collecting the wrong
one. Chasing down wayward and stuck workers is expected and is part of the game.

The goal is a castle siege: gather, dig, build, make tools and weapons, assemble siege weapons,
and break the other players' castles, by bombardment, by undermining, or with workers alone.

By the end of a match a player has 50 to 100 workers, all doing things; more if the game can
handle it.

## 2. Decisions (the owner's)

**The game**
- 2 to 8 players at the same time, any mix of people and bots.
- Castle siege in a medieval setting. Workers come out of the castle.
- Workers move mindlessly and only follow directives. They start with default directives when
  they appear. The player can select any worker, or several, and give new directives at any time.
- A stuck worker walks back and forth until it is able to leave.
- The world has barriers and dangers: cliffs that turn workers around, drops they walk off,
  water and traps where they are lost.
- **Deformable terrain is required.** Workers dig; siege ammunition damages the ground, and
  damages buildings less, depending on what they are made of (wood, stone...).
- Wood and sparse stone are on the surface. More resources are underground.
- Digging down or up is at a walkable 45-degree angle.
- Movement uses 8 directions (N, NE, E, SE, S, SW, W, NW), with an option to follow a path when
  one is found. Every castle has paths leading directly to it.
- The map has to be explored. There is fog of war: where a player has no workers, he does not
  see changes to the map or other players' workers passing through.
- Physics, kept basic: workers fall from heights; siege projectiles fly in arcs; buildings
  collapse (each wall is one solid piece that falls when its supports are destroyed).
- A castle can be broken into by workers alone, with a lot of effort at the door, while the
  defenders may be rebuilding and reinforcing that same door. Bodies of workers that fall into a
  moat fill it up and eventually form a bridge others can walk on.
- All tools and weapons wear out with use and eventually break.
- Precision is not critical; a little jank and goofiness in damage and physics is fine.
- The workers must not look like the characters of the older game that inspired the idea.

**Resources and what they are for** (more will be added)
- **Wood:** reinforcing the base, building siege weapons, basic tools (wooden shovels).
- **Stone:** enlarging the castle, siege ammunition, better tools (stone shovels and axes),
  basic hand weapons (spears).
- **Iron ore:** collected, then smelted into iron for advanced tools (iron shovels and axes),
  more reliable siege weapons, and hand weapons (swords).
- **Food:** supplies the castle so it can make more workers.
- **Sulfur:** explosive siege ammunition.

**Directives the owner listed** (more are needed; see the full proposed list in section 4)
- Move in a direction, with the option to follow a path if one is found
- Wait / pause
- Perform any task in the list for a set amount of time
- Collect food / wood / stone / ore
- Dig down / up
- Assemble siege weapon; fire siege weapon
- Fight (with a hand weapon)
- Repeat steps (a loop)
- Smelt iron
- Build wooden defence / stone defence / storage building / moat / ammunition building
- Make siege ammunition / explosive siege ammunition
- Reinforce castle
- Rebuild damaged parts of the castle (with a priority list of what to repair first)
- Take [material]; place or drop [material]
- Special slots: "when stuck" and "when complete", each with its own set of directives
- The interface is pictured as drag and drop.

**Technology and project**
- Runs in the browser, published on GitHub Pages. Playable against bots and people.
- **Performance is the most important technical goal**: phones, many workers, constant terrain
  damage.
- Fully phone-friendly. In-depth phone testing waits until more of the game exists.
- Network, lobby and similar code may be taken from the owner's earlier game
  (`C:\Apps\No Receipt No Mercy`, read-only), including its relay (TURN) account for players on
  the same network.
- Git: one `main` branch, a commit after every round of changes, the owner pushes. Versions
  start at 0.0.01; the first playable version is 0.1.00. Rules in `CLAUDE.md`.
- Licence: the same as the earlier game (PolyForm Noncommercial 1.0.0 with a required credit
  line). Others may use and change the game for noncommercial purposes and must credit the
  owner; the owner keeps the right to sell it.

## 3. Decisions made on the owner's behalf (say so if any is wrong)

- **The view is not settled** (open question 0). The first mockups assumed a 2D side view
  (a cross-section: sky, surface, underground). The owner believes the game only works in 3D or
  2.5D, seen from above or at an angle, and asked for mockups of that too, keeping the side-view
  ones for comparison. Sections 4 and 5 below were written for the side view; section 5.7 says
  what changes for a 3D world. Both get rewritten around the chosen view.
- **Same stack as the earlier game:** plain JavaScript modules, no build step, no packages,
  canvas for the world, DOM for the interface, Node only for tests and tools.
- **Commits are authored as `bobbfwed <bnimon@gmail.com>`**, as in the earlier game, so the
  work email stays out of the history.
- **Iron** is the ore: it is the period-appropriate metal for tools and swords. It was smelted
  with charcoal, so smelting also uses wood. **Sulfur** fits the late-medieval period, when
  gunpowder reached sieges; explosive ammunition is "fire pots" made from sulfur and wood
  (charcoal). Saltpetre is left out to keep the resource list short.
- **Placeholders until there is a name:** `package.json` says `untitled-siege-game`; the notice
  line in `LICENSE.md` points at the owner's GitHub profile instead of a repository.
- **The relay password is not written in this file.** It will sit in `src/net/relay.js`, as in
  the earlier game, when the network code is brought over. That file is sent to every player's
  browser, so the password is public by nature; the provider's own usage cap is the protection.
- **Selling the game later:** the licence lets only the copyright holder sell. If other people
  ever contribute code or art, the owner needs their written permission to sell their parts
  too. With a single developer this does not arise.

---

## 4. Proposed game design

Everything in this section is a proposal until confirmed. Numbers are starting points for tuning.

### 4.1 The world
- A wide 2D side-view world made of small cells. Every cell is one material: air, topsoil, dirt,
  rock, stone, iron ore, sulfur, water, wood, wall materials, and so on. Any cell can be removed
  or replaced, so the ground is deformable everywhere.
- Each player has a home stretch of land with a castle. Between castles: forests, fields,
  ravines, ponds, hills. Under everything: layers that get harder and richer with depth.
  Surface: trees, bushes and wheat, a few boulders. Shallow: stone. Deeper: iron ore. Deepest
  and rarest: sulfur.
- A packed-dirt path runs along the surface from each castle toward its neighbours. Workers told
  to "follow path" stay on it, including over bridges and through gates.
- Dangers: drops too high to survive, water deeper than a worker, pits too steep to climb out
  of, cliffs too tall to step up (these turn a worker around), and later player-built traps.
- Maps are generated from a seed, so every match differs and all players can build the same map
  from one number.

### 4.2 Workers
- A worker is tiny and simple: a position, a facing, what it carries (one load of one material),
  a tool and a weapon with wear, health, and its directive list with a pointer to the current
  step.
- Walking rules, the same for everyone:
  - walks in the direction its current directive says, at a fixed pace;
  - steps up or down small ledges (which is what makes 45-degree slopes walkable);
  - falls when there is no ground; a short fall is harmless, a long one kills;
  - drowns in deep water; a body that sinks stays as solid filler, which is how moats fill up;
  - a wall or cliff too tall to step up blocks it.
- **Stuck:** a worker that cannot do its current step (blocked, nothing to collect, no stock to
  take, nothing to build with) first runs its "when stuck" list if it has one. Otherwise it paces
  back and forth in the space it has, and tries the step again each time it comes round. Stuck
  workers are marked so the player can find them.
- New workers come out of the castle gate at a steady rate while there is food and the castle
  has room (a bigger castle houses more). Each new worker starts with the default list the
  player has set at the gate.

### 4.3 Directives
A directive list is an ordered list of steps. A worker does one step at a time. Each step ends
on its own condition (arrived, load full, nothing left, time up) and the worker moves to the
next. The list has two extra slots, "when stuck" and "when complete", each with its own steps.

Proposed full list. Items marked (new) were added to the owner's list because something else
needs them.

| Category | Directive | Options | Ends when |
|---|---|---|---|
| Move | Move | one of 8 directions; follow path on/off | told otherwise; blocked means stuck |
| Move | Go home (new) | - | reaches own castle gate, following paths |
| Move | Wait | time | time is up |
| Gather | Collect | food / wood / stone / iron ore / sulfur | load is full (walks in its facing direction until it finds some) |
| Dig | Dig | direction: the four 45-degree slopes, level E or W, straight down | time or distance limit, or "until [material] found" |
| Carry | Take | material | has a load from the nearest own store |
| Carry | Drop / place | material | load is put into a store if at one, else on the ground |
| Build | Build | wooden defence / stone defence / storage / moat / ammunition store / smelter (new) / ladder or bridge (new) | the piece is finished |
| Build | Reinforce castle | - | nothing left to reinforce, or out of material |
| Build | Rebuild damage | priority list of what to repair first | nothing left to repair |
| Craft | Smelt iron | - | out of ore or fuel |
| Craft | Make tool (new) | shovel / axe; best material available | made; the worker equips it |
| Craft | Make weapon (new) | spear / sword | made; the worker equips it |
| Craft | Make ammunition | plain / explosive | out of material, or count reached |
| Siege | Assemble siege weapon | type | assembled |
| Siege | Fire siege weapon | aim (direction and strength) | out of ammunition, or count reached |
| Fight | Fight | - | no enemy in reach |
| Fight | Attack door (new) | - | the door is down |
| Fight | Guard here (new) | - | never (fights whoever comes near) |
| Flow | Repeat | steps covered; N times or forever | count reached |
| Flow | Time limit | on any step: "for 30 s" | time is up |

Notes:
- "Perform any task for a set amount of time" is the time limit that can be put on any step.
- Tools and weapons are needed for speed, not permission: a worker can collect wood by hand,
  slowly; an axe makes it fast; a better axe lasts longer. Bare hands against a castle door work
  too, very slowly. This keeps mindless workers from being useless when a tool breaks.
- Directives are data: a table of names, options and end conditions. Adding one must not need
  changes across the code.

### 4.4 Economy
- One shared stock per player (proposal; open question 5). Loads are dropped at the castle or at
  any storage building, and taken from the nearest one. Storage buildings raise how much can be
  kept and shorten walks.
- Food becomes workers at the castle. Stone enlarges the castle, which raises the worker limit.
- Iron ore plus wood becomes iron at a smelter.
- Tools: wood, stone, iron tiers. Each tier works faster and lasts longer. Everything wears out.
- Supply on a map is generous but finite, so late in a match players dig deeper and reach
  further toward each other.

### 4.5 Buildings and collapse
- Buildings are made of pieces (a wall section, a door, a tower floor, a palisade segment, a
  hut). A piece is one solid rectangle with a material and health.
- A piece stays up while enough of the cells under it are solid or belong to another standing
  piece. When too few are left, the whole piece drops straight down as one block, damages what
  it lands on, and breaks into rubble. No rotation, no stress calculation. This also makes
  digging under an enemy wall (undermining) a real tactic.
- The ground itself does not fall (proposal; open question 9). An overhang of dirt stays up.
- Wood burns and breaks easily; stone resists; reinforcing adds health. The castle door is a
  piece like any other, with much more health.
- A moat is a trench dug to a set shape and filled with water.

### 4.6 Siege weapons and combat
- Siege weapons are assembled on site from wood (and iron for reliability): catapult first (cheap,
  short range), trebuchet (long range, heavy stones), later perhaps a ballista (against workers)
  and a ram (against doors).
- A crew fires it; each shot uses ammunition from stock. Aim is a direction and a strength set
  in the directive; every shot scatters a little. Without iron parts a weapon misfires and wears
  out sooner.
- A projectile flies on a simple arc. Where it lands it removes a rough circle of ground, less
  of harder materials, damages building pieces by material, and kills workers in the blast.
  Explosive ammunition makes a larger crater. Your own workers are not spared.
- Hand fighting is automatic and simple: a worker with "Fight" attacks the nearest enemy in
  reach; weapon tier decides the damage; weapons wear out.

### 4.7 Fog of war and exploring
- Three states per area: never seen (hidden), seen before (shown as last seen, dimmed, no
  workers), and watched now (within sight of an own worker or building).
- The minimap shows the same three states across the whole world.

### 4.8 Winning
- Proposal (open question 4): every castle has a keep. A player whose keep is destroyed, or
  entered and held by enemy fighters, is out. The last keep standing wins.

### 4.9 Bots
- A bot is a computer player that sends the same commands a person can: it writes directive
  lists and assigns them. It gets no special powers. Start with one simple, sturdy bot (gather,
  expand, build one siege weapon, bombard the nearest castle) and add difficulty levels later.

---

## 5. Technical design (proposal)

### 5.1 Parts
- `src/sim/` is the whole game as pure, deterministic code: given the same starting seed and the
  same commands at the same steps, it reaches the same state on every device. It runs at a fixed
  rate (20 to 30 steps a second, to be set by measurement). No DOM, no clock, no network.
- `src/render/` draws a state. Drawing is smooth between steps but never changes the state.
- `src/ui/` turns touches and clicks into commands (select, assign a list, edit a list).
- `src/net/` moves commands between browsers. `src/bots/` produces commands for bots.

### 5.2 Terrain
- One byte per cell in a single typed array for the whole world. Estimate: about 16,000 by 768
  cells for 8 players is 12 MB, which a phone can hold.
- A worker is about 8 cells tall. At the usual zoom a cell is 2 to 2.5 screen pixels, so a worker
  is 16 to 20 pixels tall and a phone shows about 420 by 195 cells.
- Changes go through one function that also records the changed rectangle (for drawing) and
  keeps a running checksum (for the network). Nothing else writes cells.
- Drawing: the world is cut into square chunks. Each visible chunk is painted once onto its own
  off-screen canvas and repainted only when cells in it change. Each frame draws a handful of
  chunk images, then the workers. Only chunks near the view are kept in memory.
- Water does not flow in the first version: a pool is a body of water cells that stays where it
  is. Flowing water is a possible later addition if it can be afforded.

### 5.3 Workers and other moving things
- All workers live in parallel typed arrays (position, facing, state, load, step pointer...),
  not one object each, so 800 of them cost little and create no garbage.
- Collision is a few cell look-ups under and ahead of the worker each step.
- Drawing uses one sprite sheet per look, with the team colour pre-tinted per player.
- Directive lists are stored once and shared by the workers that follow them, so giving a list
  to 60 workers is one small command.

### 5.4 Performance targets (to be proven by milestone 1, on a real phone)
- 800 workers, a full-size 8-player world and steady terrain damage at 60 frames a second on a
  mid-range phone, with the simulation step taking well under its time slot.
- If plain canvas drawing cannot reach this, switch the world layer to WebGL. That decision is
  made on measurements from the prototype, not in advance.
- A benchmark page and a Node benchmark are part of milestone 1, and their numbers are recorded
  here after every change to a hot path.

### 5.5 Network
- Star through the host, as in the earlier game: the host's browser steps the simulation, and
  sends each client the step number, the commands applied and a checksum. Clients run the same
  simulation from the same commands a few steps behind, and compare checksums. On a mismatch, or
  when someone joins late, the host sends a full copy of the state.
- A full copy is large here because of the terrain. It is sent compressed (long runs of the same
  material pack very well), and rarely.
- Consequence for fog of war: every browser holds the whole world and only hides what its
  player should not see. This is cheap and robust, and a player who digs in his browser's tools
  could peek. Among friends that is acceptable (open question 6).
- Room codes, PeerJS, public STUN servers and the owner's relay are taken from the earlier game.
- If the host leaves, another player can take over from his own copy, as in the earlier game.

### 5.6 Saving
- A match can be saved and resumed from a full copy of the state (the same data as a network
  copy). Not needed for the first playable version.

### 5.7 If the world is 3D or 2.5D (seen from above or at an angle)
The rules stay the same; the world gains a third axis and the technical design changes like this:
- **World:** a grid of square tiles seen from above. Under each tile is a column of cube-shaped
  cells, about 30 levels deep, one material each. Estimate: 600 by 600 tiles by 32 levels is
  11.5 MB at one byte per cell, about the same as the side-view world.
- **Workers** are about one tile wide and two cells tall and move tile to tile. The 8 directions
  are simply the 8 compass directions on the map, which is what the directive list was written
  for. A step of one level per tile is the walkable 45-degree slope; a taller step is a cliff, a
  taller drop is a fall.
- **Digging** at 45 degrees cuts a ramp, one level deeper per tile forward: an open trench at
  first, a tunnel once ground is left above it. Craters remove a bowl of cells.
- **Buildings and collapse** work as before: a piece falls when the cells under it are gone.
- **Projectiles** fly a 3D arc; a shadow on the ground shows where they are.
- **Seeing underground** is the new problem, and each view mockup answers it differently:
  slicing off the levels above a chosen depth (isometric), switching between a surface floor and
  an underground floor with the other showing through faintly, as in the earlier game
  (overhead), or cutting the world open along a line to show a cross-section (tilted 3D).
- **Drawing cost,** from cheapest to dearest: overhead (flat tiles in cached chunks, the same
  approach as 5.2), isometric (cached chunks too, but everything must be drawn back to front and
  tall things hide what is behind them), true 3D with a movable camera (needs WebGL and
  rebuilding terrain meshes chunk by chunk as the ground changes; the most work, and the one to
  prove on a phone first).
- **Arrangement of castles** stops being a problem: on a 2D map 2 to 8 castles can be placed
  around the map with roads between them, and open question 2 mostly disappears.
- **Fog of war** becomes the familiar strategy-game kind, on the map.

---

## 6. Reuse from the earlier game

Source: `C:\Apps\No Receipt No Mercy` (read-only). Its networking was reviewed on 2026-11-29.

| Part there | Reusable? | Notes |
|---|---|---|
| `src/net/transports.js` | Almost as is | Room codes, PeerJS host/join, message splitting, same-machine transport for tests, server list. Rename the `returns-dept` identifiers so the two games never share rooms. |
| `src/net/relay.js` | As is | The owner's relay account. |
| `src/net/session.js` | The scheme, not the file | Command stream with checksums, full copies on join and mismatch, adaptive delay, host take-over are all wanted. The file is tied to that game's rules and its checksum, and it caps players at 7. Rewrite around this game's simulation, with a compressed full copy and a running terrain checksum, for up to 8. |
| `src/ui/lobby.js`, `src/ui/menu.js` | As a pattern | Tied to that game's maps and settings. |
| `vendor/peerjs.min.js` | As is | PeerJS 1.5.4, MIT licence. List it in `LICENSE.md` when added. |
| `tools/serve.mjs`, `tools/realshot.mjs` | Copied already | Dev server and screenshot script. |
| `tools/net-check.html`, `tools/perf/netbench.mjs` | Later | Checks which relay servers answer; measures play over a bad connection. |
| `test/net*.test.js` | As a pattern | About 45 tests of the session scheme to adapt. |
| `manifest.webmanifest`, `sw.js`, `icons/`, `play.bat` | Later | Install-to-home-screen support and the double-click launcher. |

---

## 7. Build order

Versions 0.0.x are the road to the first playable version, 0.1.00. Each milestone ends with
something that can be opened in a browser and judged, and with its tests.

0. **Foundations** (now). Repository, licence, plan, look, directive interface, name.
1. **Technical prototype: ground and walkers.** A generated world; pan and zoom with mouse and
   touch; chunked terrain drawing; hundreds of workers walking, falling, turning, drowning,
   pacing when stuck; digging at 45 degrees; craters on click. Benchmarks on desktop and on a
   real phone. This milestone answers "can the game be fast enough" before anything else is built.
2. **Directives.** The directive engine (steps, loops, time limits, when stuck, when complete),
   the chosen interface in its first form, selection of one and many workers, default list at
   the gate. Collect, take, drop, move, wait, dig.
3. **Economy.** Resources in the world, stock, castle making workers from food, storage,
   smelter, tools with wear.
4. **Building and collapse.** Building pieces, supports, falling pieces, reinforce and rebuild,
   moats, bodies filling water.
5. **Siege and fighting.** Catapult and trebuchet, ammunition, arcs, blast damage by material;
   hand weapons, doors, the win condition.
6. **Fog of war and maps.** Three-state fog, minimap, map generator for 2 to 8 castles.
7. **A bot.** One sturdy computer opponent.
8. **Network play.** Lobby, room codes, host and join, checksums, full copies, take-over.
9. **First playable: 0.1.00.** A whole match, start to win, against bots and people, on desktop.
   Then the phone pass, sound, a tutorial, balance, more of everything.

The order of 7 and 8 against 9 is the owner's call (open question 8).

---

## 8. Open questions

0. **How is the world seen?** Side view (2D cross-section), isometric blocks, overhead map, or
   tilted true 3D. To be chosen by the owner from the mockups. It decides the terrain model, the
   drawing code and how underground is shown, so nothing technical starts before it is answered.
   The maintainer's view, for what it is worth: the side view is the cheapest to build and to
   run and shows digging and collapse best; a view from above fits the 8 directions, exploring,
   fog of war and 2 to 8 castles far more naturally, at the price of a harder underground and
   more drawing work. Of the views from above, overhead is the safest for phones.
1. **(Side view only) What do the 8 directions mean in a side view?** Recommendation: E and W walk along the
   ground. NE, NW, SE, SW mean "take the way up" or "take the way down" where the route forks
   (a ramp, a tunnel mouth, stairs), and are the four slopes for digging. N and S work only on
   ladders and in shafts; elsewhere the worker is stuck. Or did you picture something else,
   for example a world with depth into the screen?
2. **(Side view only) How are 2 to 8 castles arranged?** In a side view they stand in a row. Recommendation: a
   ring, where the world wraps around, so every player has a neighbour on each side and nobody
   sits safely at an end. The alternative is a straight line that ends in sea or cliffs.
3. **How long should a match last?** Recommendation: 30 to 45 minutes. All the tuning hangs on it.
4. **How does a player lose?** Recommendation: when his keep is destroyed or taken; the last
   keep standing wins. What happens to a beaten player's workers: they vanish, stay as mindless
   neutrals, or go to the winner?
5. **One shared stock per player, or stock held in each building?** Recommendation: shared.
   Per-building stock is more "real" and doubles the hauling to manage.
6. **Is fog of war that only hides things on screen good enough?** Recommendation: yes. Truly
   secret information would need a different, much heavier network design.
7. **Does a directive list belong to one worker, or are lists saved and shared by name** (edit
   the "Woodcutter" list and all 14 woodcutters change)? Recommendation: saved, named lists that
   many workers follow, plus one-off lists for single workers. The interface mockups show both.
8. **What must 0.1.00 contain?** Recommendation: one map type, solo against bots and online play
   with a basic lobby, desktop first. A smaller option: solo against one bot only, with online
   play as 0.2.
9. **Does loose ground fall when it is undercut?** Recommendation: no. Only buildings collapse.
   Floating lumps of dirt are part of the charm and cost nothing.
10. **Where does dug earth go?** Recommendation: it disappears at first. Later, dirt could be a
    carried material used to fill holes and moats.
11. **Pause.** Recommendation: solo games can be paused and directives given while paused;
    online games cannot.
12. **Teams** (2 against 2, and so on)? Recommendation: later, but nothing is built that rules
    them out.
13. **Tone.** The earlier game was crude and insulting on purpose. Is this one for the same
    audience, or cleaner so that it can be shared more widely (and sold)?
14. **More directives worth having?** Candidates: build ladder, build bridge, fill hole, scout
    (walk until something new is seen, then come home), follow another worker, a "do this only
    if" condition (for example "if stock of wood is below 50").

---

## 9. Look and interface

Mockups are in `explore/` on the owner's machine (not committed):
- `explore/looks/`: the same scene as a side view in four styles: cut-paper storybook, chunky
  pixel art, illuminated manuscript, silhouettes at dusk. Each as a desktop and a phone picture.
- `explore/views/`: the same scene seen from above in three ways: isometric blocks, overhead
  map, tilted low-poly 3D. Each as a surface picture and an underground picture, on desktop and
  phone.
- `explore/directives/`: four ways to give directives: a strip of tiles along the bottom, a
  stack of snapping blocks in a side panel, saved "scrolls" handed out to workers, and a
  tap-first wheel for thumbs.

Chosen view: (to be filled in)
Chosen look: (to be filled in)
Chosen directive interface: (to be filled in)

## 10. Naming

No name yet; it is the next step after the look is chosen. The name must be original: it must
not use the name of the older game that inspired the idea, or anything close to it. When chosen, update `package.json`, the page title,
the notice line in `LICENSE.md`, `CLAUDE.md`, this file, and create the GitHub repository.
