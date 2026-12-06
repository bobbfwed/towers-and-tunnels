# Plan

The game is called **Towers and Tunnels**. This file holds the idea, the decisions, the proposed
design, how it is to be built, the risks, the open questions and the build order. It is the
first thing to read and the first thing to update when something is decided.

- **Decisions** are the owner's. They are fixed until he changes them.
- **Proposals** are the maintainer's reading of the idea, written down so there is something
  concrete to agree or disagree with. A proposal becomes a decision when the owner confirms it.
- **Open questions** each carry a recommendation, so work can continue on the recommended
  answer where waiting would hold things up.

## Status

| Date | Version | What |
|---|---|---|
| 2026-11-29 | 0.0.01 | Repository created. Licence, `CLAUDE.md`, this plan. Mockups made for the owner to choose from (in `explore/`, not committed): four side-view looks, three views from above, four directive interfaces. |
| 2026-11-29 | 0.0.01 | The owner chose: a tilted low-poly 3D world (mockup G) with a cutaway and an overhead X-ray for seeing underground; workers as 3D figures, not sprites; the markers around workers from mockup E; the "Order scrolls" directive interface. Saved for later: the dusk look, the block stack. This plan was rewritten around those choices. A combined mockup (`explore/chosen/`) shows them together. |

| 2026-11-29 | 0.0.01 | The owner approved the worker figure and answered the questions that blocked building: higher-end phones only, a freely turning camera, underground views show only what is discovered, no flags, first playable is solo against a bot, first maps small and dense. Accepted ideas: path preview, quick orders, cutaway that follows a worker, day and night, worn paths, replays. Name candidates proposed (section 11). |

| 2026-11-29 | 0.0.01 | The owner named the game Towers and Tunnels and created the repository https://github.com/bobbfwed/towers-and-tunnels. Renamed in `package.json`, `LICENSE.md` and `CLAUDE.md`; a short `README.md` added. |
| 2026-11-29 | 0.0.01 | First push by the owner; tagged `v0.0.01`. |
| 2026-11-29 | 0.0.02 | Chat added as a requirement for online play. **Milestone 1a built:** the world of cells, the map generator, craters; the WebGL ground with slopes and cliffs, trees and a placeholder keep, water, haze; the camera on mouse, touch and keys; a click or tap blasts a crater; the benchmark page. 43 tests. Measured on the development PC only (section 5.5); the phone test waits for a push. |
| 2026-11-29 | 0.0.02 | **Milestone 1b built:** workers in the simulation (walk in 8 directions, step up and down, turn at cliffs, fall, drown and leave bodies, die in craters), stepped 20 times a second; the approved hooded figure drawn for every worker in view in one draw call, with moving limbs, shadows and far-away pins; a page-side feed that keeps a crowd coming out of both gates (`?workers=N`); the benchmark page with workers. 71 tests. Known gaps: workers leave the gate in single file because there are no directives yet, and bodies under water barely show. |
| 2026-11-29 | 0.0.02 | **Milestone 1c built:** digging (sloping down, level, sloping up; time by material) and the per-player record of discovered cells; the cutaway (a cut along the grid that always faces the camera, a cross-section on its face, unknown ground dark, lantern light in tunnels); the overhead X-ray (ghosted surface, known hollows by depth, known stone, ore and sulfur); the Underground switch with its slider and "Follow the diggers"; a digging pose with a pick; a page-side mining crew near each castle. 97 tests. **Milestone 1 is built; its verdict (1d) waits for the owner's phone test.** |
| 2026-11-29 | 0.0.02 | Second push by the owner; tagged `v0.0.02`. **Phone test passed** (Adreno 750: 60 frames a second with 200 and with 800 workers, 0.8 and 1.35 ms of the program's own work per frame). Verdict: go on to milestone 2. |
| 2026-11-29 | 0.0.03 | The owner checked the directive behaviour: Move and Go home as written; Drop may also put a load on the ground; a stuck worker paces between barriers; an empty scroll or an empty "when complete" means go home. **Bug fixed:** in the published 0.0.02 any movement key (and a mouse drag) stopped the game. Milestone 2's rules are being built. |
| 2026-11-29 | 0.0.03 | **Milestone 2 so far.** Built and working: the rules (scrolls, the first directives, stock, commands with a recorded log, replay); the page as a real match with four starter scrolls per player; selecting workers; the markers; the resource bar; the quick orders; pause. **Stopped part way at the end of the day:** the scroll shelf, the editor, the path preview and the roster. Their logic is written and tested (the editor's model, the commands they issue, the preview on a copy of the world), but the on-screen parts have never run in a browser and are switched off by `SCROLL_UI = false` in `src/main.js`. What is missing is listed in `.claude/briefs/m2c-handover.md` (on the owner's machine). Until the shelf is on, the player cannot hand out scrolls. 192 tests. |
| 2026-11-30 | 0.0.03 | Third push by the owner; tagged `v0.0.03`. The published preview is live and tested by the owner; the README says so. |
| 2026-11-30 | 0.0.04 | The owner decided: a worker whose lists have finished starts the gate's scroll (not: waits at home); buildings go where the worker stands; a match lasts 20 to 30 minutes; plain words for now. |
| 2026-11-30 | 0.0.04 | **Milestone 2 built.** The scroll shelf (cards with follower and stuck counts, Hand out, drag onto a worker, the selection or the keep), the gate label, the editor (rows with option chips, a palette built from the directive table, the Repeat bracket, "when stuck" and "when complete", a direction chooser that turns with the camera, checks as you type, "all followers or only the selected"), custom orders, the path preview (the real rules on a copy of the world, under 1 ms), the roster. The player can direct his workers for the first time. 192 tests. Known: sulfur lies too deep to be fetched in a few minutes; workers handed a new scroll while carrying something else get stuck at Collect. |
| 2026-11-30 | 0.0.04 | The owner decided: an area around each worker counts toward finding what its step looks for. **Milestone 3, the rules, built:** that area (6 tiles); a finished worker starts the gate's scroll; a wrong load is put down as a pile; workers cost food; storage huts and a smelter built where the worker stands; smelting; tools in three tiers that wear out; paths worn by walking; ore and sulfur brought within reach of a short ramp. **Milestone 3, the interface, mostly built:** icons, drawings of sites, huts, smelters and tools in the hand, iron on the resource bar, the tool on the selection line, a selected worker's area and target, site labels, the roster's buildings, the new directives in the editor, and the match with food as the price of a worker and six starter scrolls (an untouched match grows from 10 to 20 to 24 workers in five minutes on seeds 1 to 6). Still open in it: the last round of pictures, a check that a worn tile changes colour without a reload, the page's numbers on the graphics card, and the check of every control after the last change (list in `.claude/briefs/m3-ui-handover.md` on the owner's machine). 226 tests. Pushed by the owner's request at the end of the day. |
| 2026-12-01 | 0.0.05 | The owner decided: a full castle at the start; siege weapons aimed by direction, degrees and strength carried to the weapon by a runner, each weapon with its own hidden strength; everyone defends himself; a castle is beaten when its keep is destroyed or taken. |
| 2026-12-01 | 0.0.05 | **Milestone 3 closed.** A check of 102 controls against the running page found and fixed one fault (the roster rewrote itself twice a second, so a tap could be lost). Worn paths change colour without a reload. The untouched match on seeds 1 to 6: 20 to 21 workers after five minutes, 29 after ten, nobody dies, the storage hut is finished in the first minute and used, the first iron tool comes after about six minutes. 226 tests. |
| 2026-12-01 | 0.0.05 | **Milestone 4, the rules, built:** castles made of pieces (keep, wall sections, towers, a door, wall segments closing the ring; a smelter beside the gate); doors only their owner's workers pass; a piece that loses more than half its footing falls as one block and breaks into rubble; blasts damage pieces instead of holing them; Build defence (a palisade or wall segment behind the worker), Reinforce castle (stone to the keep raises the worker cap), Rebuild damage (ruins can be rebuilt), Dig moat. Woods, fields and boulders are placed on the gate's side so no wall stands between them and the gate. 255 tests, one page-side test failing until the drawing package adds four icons. Noted for tuning: craters under a wall bring it down far faster than direct hits do. |
| 2026-12-01 | 0.0.05 | The owner added: reinforcing the castle can include the ground, by packing rocks around the keep so that weapon impacts do nearly nothing to it. To be built with the siege rules. |
| 2026-12-01 | 0.0.05 | **Milestone 4, the drawing, mostly built; paused by the owner.** Working: castles drawn as models (keep, towers, walls, door, palisades) with three damage stages, a reinforced look, gliding falls and debris; wall cells kept out of the ground mesh, the cut face and the X-ray; rubble colours; a tap on a wall no longer selects what is behind it; icons and editor choosers for the four new directives; a castle line with keep and door health; a message when a piece falls; damaged pieces and ruins in the roster; two more starter scrolls (Wall mender, Moat digger). 266 tests pass. **Still open:** most of the pictures (damage, collapse, rubble, ruins, palisades, the moat, phone views), the measurements on the graphics card, the check of every control, two match tests and a test for the new picking rule; list in `.claude/briefs/m4-ui-handover.md` on the owner's machine. Two points for the owner: the starter "Wall mender" carries stone, so it never mends the wooden door; a second moat digger drowns in the first one's ditch. |
| 2026-12-01 | 0.0.05 | **Milestone 4 closed.** A new tool, `tools/controls.mjs`, checks every control with real mouse, key and touch input (desktop 58 of 58, phone 37 of 37); it found the "New scroll" card pushed off the shelf, now fixed. The pictures of damage, collapse, rubble and the cut through a wall were looked at and improved. The Wall mender carries wood for the door and stone for the walls. Untouched matches on seeds 1 to 6: 20 to 24 workers after five minutes, 28 to 30 after ten, tools and a hut everywhere, nobody stuck against a wall; three of the stand-in bot's miners drown on seed 2. 268 tests. Page after five minutes: 95 draw calls, 0.4 ms of its own work per frame, 60 frames a second. |
| 2026-12-01 | 0.0.05 | **Milestone 5a, the rules, built:** health and blows; spears and swords that wear out; every worker defends itself; Make weapon, Fight, Guard here and Attack (door, walls, keep, huts, anything); a keep is taken when enemy fighters hold it for 30 seconds with no defending fighter there; a beaten player's workers stand still and its commands are refused; the match ends when one castle is left. A broken door now leaves rubble one high, so attackers can walk in. 297 tests, one page-side test failing until the drawing package adds icons. Noted for tuning: fighting is lethal and favours whoever stands still. |
| 2026-12-01 | 0.0.05 | **Milestone 5b, the rules, built:** catapults and trebuchets assembled where a worker stands; three settings per weapon and a hidden character per weapon (its own strength and angle error); Make ammunition (plain shot, fire pots), Supply weapon, Carry orders (the runner: the only way settings change), Fire siege weapon (crew, count, ammunition); shots that fly an arch and hit whatever solid is in the way; wear; reinforced ground (packed rock that ordinary shots do not crater) as a choice of Reinforce castle. 324 tests, two page-side tests failing until the drawing package adds icons. Noted for tuning: shots land about a tile long on flat ground; craters on the road strand walkers; in a benchmark with 12 weapons firing for 150 seconds the keeps were down to 440 and 170 of 2000 health. |
| 2026-12-01 | 0.0.05 | **Milestone 5, drawing and interface, mostly built; stopped and pushed at the owner's request.** On screen and working: icons and editor choosers for every new step, with Fight and Siege groups; the Carry orders chooser (compass, degrees dial, strength slider) with an "as ordered" line that shows only what the orders say; spears and swords in the hand, strikes, health bars, deaths; a countdown ring at a keep being held; catapult and trebuchet models, shots with shadow and trail, hits, rings where each weapon's last shot landed; reinforced ground as fitted stones; a selectable weapon with its own line; a Siege part in the roster; messages; the end-of-match panel; two more starter scrolls (Gate guard, Siege crew); a stand-in opponent that posts three gate guards after four minutes and raids with three spearmen after eight (an untouched player 0 ends ten minutes with 28, 18 and 27 workers on seeds 1 to 3, and loses its door on seed 2). 335 tests pass; controls 77 of 77 on desktop, 55 of 56 at phone size (the sword button of the Make weapon chooser was not found by the check; not yet looked into). **Still open:** most of the pictures of the new things (so they are built but not yet judged by eye), a siege played through by the page's own controls, the measurements on the graphics card; list in `.claude/briefs/m5-ui-handover.md` on the owner's machine. |
| 2026-12-02 | 0.0.06 | **Milestone 5 complete.** The pictures of fighting and siege were looked at and improved (deaths, strikes at walls, crews beside their weapon, phone layouts). A fault on phones is fixed: a message lying over the editor took the tap meant for a chooser. A siege was played through the page's own controls (guards, a catapult beside the road, ammunition, a crew, three runners: 12 shots, the first already inside the enemy castle), and two whole matches, one won and one lost, with the end panel right both times. A selected weapon now has a "Crew's scroll" button that writes a scroll leading to that weapon and back. The starter Miner no longer digs its ramp along the road to the enemy. 336 tests; controls 78 of 78 on desktop and 57 of 57 at phone size. What playing showed about balance is under "Open questions" (23 to 27). |
| 2026-12-04 | 0.0.07 | **The owner's vision of play, and corrections:** a scroll is a job done in rounds that start and end at the castle; the worker walks home by retracing its steps, unloads, and repeats by itself; a failed job sends it home; five workers at the start (four waiting, one farmer); a wanted number per job, with workers switching at the castle to the job shortest by percentage; roads end at the castle door; all five balance recommendations accepted. Recorded in section 2; the rework of the rules and the interface follows. |
| 2026-12-04 | 0.0.07 | **The rules and the page reworked to jobs and rounds.** A round starts at the castle door, runs the list, and the worker retraces its remembered steps home, unloads and starts again; a failed step sends it home; Move has a ninth direction, "keep going"; a wanted number per job, with workers changing job as they come home; roads run to the tile outside each door, which is the castle's home tile. Balance: hands and hand weapons do nothing to stone pieces, the door has 1000 health, siege shots do several times more to the piece they hit, each weapon's own character is wider, and the ranges are gone from the aiming chooser. A match starts with five workers (four waiting, one farmer) and four ready-made jobs; the other starter scrolls became templates under "New scroll". The editor previews the whole round, out and home. |
| 2026-12-04 | 0.0.07 | **Milestone 6 built: fog of war and a minimap.** Three states per tile and player (never seen, seen before, watched now), rebuilt every half second from workers, castle pieces, huts and weapons; land never seen lies under a bank of cloud, land seen before is greyed and shows the ground as it is now but none of the enemy's workers, weapons, shots or huts; the enemy keep's health is shown only while it is watched. A minimap at the top right (tap or drag moves the camera; folds away on a phone). `?fog=0` switches the fog off. |
| 2026-12-05 | 0.0.07 | **Milestone 7 built: the bot.** A computer player that sends the same commands a person can: it writes its jobs from where the map put its wood, field, boulders and ore, sets wanted numbers, arms gate guards, mends its door, sends armed parties along the road to take the enemy keep, and assembles a catapult which it aims as a player must, by runners and by where its shots landed (it never reads a weapon's hidden numbers; a test guards that). It may see the whole map for now. `tools/botmatch.mjs` plays whole matches without the page. Replays of recorded commands are tested; a viewer for them is not built. |
| 2026-12-05 | 0.0.07 | **An economy that lasts a match** (decided for the owner, section 3): crops and bushes grow back, boulders hold 120 stone, Collect no longer takes the floor beside the worker, and each further worker costs more food (10 plus 2 per live worker), so a castle reaches 30 workers after about 12 minutes instead of 6. The bot retuned to it: on seeds 1 to 5 it beats a player who does nothing at about minute 15, a scripted early attack beats it four times in five, and bot against bot ends with a winner every time (minute 15 to 33). 406 tests. |
| 2026-12-05 | 0.1.00 | **The first playable version** (the owner asked for it as 0.1.0 while away). The bot plays the red castle in the page in place of the stand-in opponent, its commands recorded like the player's, its thinking kept out of the frames that draw (about 0.04 ms a think). A start screen with "Play" and "How to play" (ten points), and a menu button (pause, how to play, new match); each new match gets a new map unless `?seed=N` fixes it; `?play=1` skips the start screen. Job cards show a job's workers and its share. In land never seen the cutaway and the X-ray show nothing. A fifth ready-made job, "Stone miner 2", goes to other boulders. **Played through the page's own controls:** left alone, the player loses his keep to the bot's armed party after 15 minutes (seed 1); with an economy but no defence, the same; with an economy and then an armed party sent down the road at minute 6.5, the player takes the bot's keep after about 10 minutes (seed 2, won on the first try, so the bot's numbers were not eased); the lost and the won match again at phone size by touch. 59 to 60 frames a second throughout on the development PC, no command of the bot refused. 414 tests; controls 101 of 101 with mouse and keys and 78 of 78 by touch. Noted for balance: stone above ground runs out around minute 12 and ore around minute 9; wood piles up unused; a bot that has lost its party empties its castle onto the gate and is wiped out; in bot against bot the second castle won four of five. |
| 2026-12-05 | 0.1.01 | **The owner played 0.1.00** and gave eighteen points (section 2, "After the first play of 0.1"): animations for every task, sound, a larger map with a road network where the enemy has to be found, small supplies near the castle and richer ones further out, distances in tiles, weaker hand weapons and a stronger door, keep archers, guards that destroy siege weapons, a ghosted row in the cutaway, and several fixes to selection, the roster and the following camera. Being built as 0.1.01. |

| 2026-12-05 | 0.1.01 | **Built from the owner's points and pushed at his request, as a step on the way.** The map: 256 by 256, castles placed by the seed and no longer mirror images, a road network with forks and dead ends, small supplies at home and rich places further out; the ready-made jobs in tiles, tried on a copy of the world before every match. The rules: workers have 40 health, the door 2500, spears wear out before a door falls; guards destroy siege weapons and stay within 6 tiles of their post; keep archers (up to six; a direct siege hit fells one; a keep with archers cannot be taken); the keep makes free workers and the cap is 100; a blocked Move ends its step and the list goes on (this, with rounds starting up to 2 tiles from the door, is what sent the owner's raiders home from the enemy door); Collect fills the load; Go home carries on by itself; orders, edits and shares reach workers on endless steps; a pace per worker; an event log with reasons and `tools/replay.mjs`. The page: a pose for every task, loads drawn per resource and a "+5" at the door, a card tap selects its workers, shares in the roster, a custom list named onto the shelf, tile limits in the editor, "Turn around" removed, "Follow the diggers" follows the selection and glides, the Log panel with "Save match record" and "Copy log", the first view turned with the castle's door, texts and "How to play" for the new rules. **The bot was rewritten and only defends for now** (economy on the ready-made jobs, six archers, gate guards, door menders; it reads nothing beyond its own castle; no command refused). Sound effects made in code: see the commit for whether they are on. Not done yet: the bot's exploring and siege; archers and arrows drawn at the keep; crowds drawn apart; the cutaway's ghost row readable as blocks; the minimap's roads on the larger map. |
| 2026-12-06 | 0.1.01 | **Development stopped by the owner.** "Initial testing proved it did not work as well as I had hoped in my head." The README says so at its top. 0.1.01 stays published. Nothing below is being worked on. |

Next step: none. If the work is ever taken up again, what was open when it stopped: the bot
explores and wins by siege; archers and arrows drawn; crowds drawn apart; the cutaway's
ghost row; sound finished; whole matches played again through the page; then network play
with chat (0.2). The briefs and hand-over notes for these are in `.claude/briefs/` (m9-*)
on the owner's machine.

### After the first play of 0.1 (the owner, 2026-12-05)

The owner played 0.1.00 and decided:

- **Every task is animated.** A worker's motion shows what it is doing.
- **Choosing a scroll on the shelf highlights its workers** at once. A custom scroll joins the
  shelf as soon as it is given a name. The roster shows and changes shares too.
- **The ready-made jobs lead to small supplies.** What lies near the castle is "significantly
  limited compared to what is on the map elsewhere, forcing the player to explore and build
  their own scrolls to gather resources further from their castle". The supplies near the
  castle lie away from the road an attacker comes by, so an attack does not kill the
  defender's economy as a matter of course.
- **The map is larger** (256 by 256 for now) **and the other keep is harder to find.** Roads
  form a network with forks and dead ends; every castle door is still on a road, but which
  branch leads to the enemy has to be explored. **The bot has to explore too:** it may act
  only on what its own workers and pieces have seen.
- **Walking and digging are measured in tiles, not in time.** Other tasks keep their time
  limits.
- **Hand weapons are weaker,** against workers and against the castle, and **the door is
  stronger,** so that a defender has time to respond. "Games should be won more with siege
  weapons than with workers."
- **Guards and fighters can attack and destroy enemy siege weapons.**
- **Keep archers:** a new job. Archers stay in the keep and shoot from its windows; they
  cannot be attacked directly. While archers are in a keep it cannot be taken by standing in
  it: the attacker has to use siege weapons. (Field archers may follow later.)
- **Sound effects** are needed now. **Later:** music that follows what is happening; some
  ready-made maps, though "more value will come from procedurally created maps" (every map is
  already made from a seed; more variety in the generator comes once balance is settled).
- **The cutaway shows the row of blocks nearer the camera as a ghost,** so both sides of the
  cut can be seen.
- **Guards are not stuck with their last orders.** New orders and changed shares reach a
  worker on an endless step (Guard here, Fight, Wait, the keep archers) without the player
  sending it home first. By default Guard here lasts a minute, so a guard patrols from the
  castle to its post and back; with no limit it holds the post for good. **A guard does not
  chase beyond its area** (6 tiles around its post).
- **Collect always fills the load** and has no time limit. When nothing is left around the
  worker, it walks home at once.
- **A carried load is obvious,** and so is its arrival: the load is drawn clearly per
  resource, and a "+5" rises at the castle when a worker unloads. (The owner's stone miners
  walked to the rocks and home and the stone count did not go up: the ready-made jobs must
  work on every map, not only on the seeds they were checked on.)
- **The quick order "Go home" ends the round and nothing more:** the worker walks home,
  unloads, may change job, and starts again by itself. It is not left halted; nobody has to
  press "Resume" afterwards.
- **Workers do not walk in lockstep.** Each worker has its own, slightly different walking
  pace, and workers on the same tile are drawn apart, so ten workers never look like one.
- **A keep always makes workers, for nothing,** so a player whose workers are all dead can
  play on. The wait depends on the crowd: 15 seconds with no workers, 30 seconds with 5, 5
  minutes with 50, 30 minutes with 99, straight lines between. Food still buys workers
  besides. **The worker cap is 100** (was 30, raised by stone). Open: what stone brought to
  the keep should do now (section 9).
- **A log of recent events,** with the reason whenever a worker gives something up, that the
  owner can save and send, so a fault can be replayed and found.
- **A Move that meets a barrier is over, not failed:** the list goes on with the next step
  (decided for the owner after his guards walked to the enemy door, turned around and went
  home instead of attacking; the true cause is being looked for).
- **The quick order "Turn around" is removed:** with rounds it does the same as "Go home".
- Faults to fix: "Follow the diggers" followed the worker clicked earlier instead of the
  selected scroll's workers; the camera following a digger moves in jerks.

---

## 1. The idea

Each player has a castle in a medieval world and is given small workers to control. The workers
are mindless drones. Each one follows a list of directives and nothing else. A worker told to
"move west and collect wood" walks west until it can collect wood; if it never finds any, it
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
- The workers are an original design. The older game that inspired the idea lends nothing but
  the idea: not its name, not its characters, not its look. The folder's working title is a
  placeholder and stays out of every committed file.

**How the game is seen and handled** (chosen from the mockups on 2026-11-29)
- **The world is 3D**, low-poly and flat-shaded, seen from a tilted camera that the player can
  move, zoom and turn (mockup G). The owner does not believe the game works as a 2D side view.
- **Underground is seen in two ways:** a **cutaway**, which slices the world open along a line
  and shows a cross-section with the land behind it still standing (as in mockup G), and an
  **overhead X-ray**, which looks straight down through the ground at the tunnels.
- **Workers are 3D figures** in the same style as the world. Flat cartoon sprites looked out of
  place and are not wanted. The figure in `explore/chosen/` is approved: a small peasant of
  about ten boxes with a pointed hood, hood and tunic in the team colour.
- **The camera turns freely.**
- **Both underground views show only what the player has discovered.**
- **No flags, and nothing else in the world that steers workers.** A worker is steered only by
  its own directives.
- **The first maps are small and dense:** enemy castles close by, plenty of resources
  underground, so that a worker needs at most 4 or 5 steps to get to where its task is.
- **Accepted for the game:** a preview of where a directive list leads, quick orders (Halt,
  Turn around, Go home), a cutaway that can follow the selected worker, a day-and-night cycle,
  paths worn by walking, replays.
- **Water physics, very basic, is wanted later:** a pond drains into a tunnel opened under it.
- **Phones:** it only needs to run well on higher-end phones. The owner tests later.
- **The first playable version is solo against a bot.** Online play comes after it.
- **An area around each worker counts** (decided 2026-11-30, in the owner's words: "there
  should be an area around each character that counts towards finding the thing that was
  instructed; this lowers the precision needed in the commands"). A worker told to collect,
  drop at a store, take, build, smelt or make a tool notices the nearest right thing within
  about 6 tiles and walks straight to it, then carries on the way it was facing. It still
  finds no way round anything. Ore is noticed only where it is known and open to the air.
- **Each castle starts whole** (decided 2026-12-01): a keep, a square ring of stone walls with
  four corner towers, one door facing the enemy, and a smelter beside the gate.
- **Aiming a siege weapon is a central part of the game** (decided 2026-12-01, in the owner's
  words): "Direction (with broad and fine adjustments) and distance. Every siege weapon has a
  random amount of strength. A runner from the castle is who carries orders for how strongly
  to shoot and with N/NE/E/SE directions plus a number of degrees left or right from that
  angle. When a weapon is set up, it will likely take several tries of runners giving
  strength and angle adjustments until the castle starts getting hit. And each siege weapon
  requires different settings to actually make shots land." So: nothing is marked on the map;
  a weapon's settings are a compass direction, degrees left or right of it, and a strength;
  each weapon throws a little differently from every other, in a way the player can only find
  out by watching where its shots land; and new settings reach a weapon only when a worker
  walks them there.
- **The ground around a keep can be reinforced** (decided 2026-12-01, in the owner's words:
  "reinforce parts of the castle can include reinforce ground, by adding rocks around the
  keep, making the impact from weapons do nearly nothing to the ground"). Workers bring stone
  and pack it into the ground at and around their castle; ground reinforced like this hardly
  craters when a shot lands on it, which protects the footing of the keep and walls against
  bombardment. The maintainer's reading, to be confirmed: reinforced ground can still be dug
  by workers, slowly, so undermining stays a way in when bombardment is not.
- **Everyone defends himself** (decided 2026-12-01): a worker hit by an enemy hits back until
  one of them is dead, then goes on with its list. Workers told to fight also seek enemies out.
- **A castle is beaten when its keep is destroyed or taken** (decided 2026-12-01): broken by
  bombardment or undermining, or held by enemy fighters at the keep for 30 seconds with none
  of the defender's fighters there.
- **Buildings go where the worker stands** (decided 2026-11-30). A "Build" step puts the
  building at the place the worker has reached; others arriving near an unfinished one add
  their load to it. Nothing is marked on the map by hand, so a badly counted walk puts the
  hut in the wrong place.
- **A match on the small two-castle map lasts 20 to 30 minutes** (decided 2026-11-30). The
  tuning aims at a first siege weapon after about 10 minutes.
- **Words on screen are plain and neutral for now** (decided 2026-11-30); the humour comes
  from what the workers do. A voice is chosen once the game is playable.
- **The host of an online game may be required to be a PC or a powerful tablet,** so that the
  heavy work, such as ground damage and its checks, can be done there (see 5.6).
- **The markers around workers follow mockup E:** a ring on the ground under selected workers,
  a small square badge above the head showing the current task, "?" over a stuck worker, "!"
  over one in danger, and a count badge where workers are out of sight ("5 in mine").
- **Directives are given with "Order scrolls"** (mockup 3): directive lists are saved under a
  name and handed out to one worker, a selection, or the castle gate; a shelf shows every scroll
  with how many workers follow it and how many of them are stuck.
- **Saved for later, not dropped:** the "silhouettes at dusk" look (mockup D), which the owner
  likes a lot, and the "block stack" way of editing a list (mockup 2).
- **Dropped:** the side view, the isometric and flat overhead views as the main view, the order
  strip, the touch wheel, and the paper, pixel and manuscript looks.

**How a match is played: jobs and rounds** (the owner's vision, 2026-12-04; it replaces the
earlier answers on what a finished or stuck worker does and on how Go home walks)
- In the owner's words: "You start off with only a few workers (5 or so). You instruct each to
  be a miner or a farmer or a woodchopper or whatever. You assign each of those categories what
  to do. Example: I choose move NE for 4 seconds, then N for 6 seconds, then follow the path for
  8 seconds. Then E for 3 seconds. Collect wood until full. Return to base and unload (following
  the opposite directions, accounting for variations from veering slightly off course because
  they will search in an area around them for wood (or whatever they are tasked with doing)).
  Since they are a woodcutter, once back at the castle, they will automatically repeat this
  full sequence (without the instructions being in a loop). All scrolls start and end with
  returning to castle."
- **A scroll is a job, and a job is done in rounds.** A round starts at the castle, follows the
  list, and ends with the worker walking home the way it came, unloading what it carries, and
  starting the list again. The player writes only the way out and the work.
- **Every scroll repeats, always.** There is no "once" setting. Loops inside a list are still
  allowed, including endless ones.
- **Walking home means retracing its own steps,** not a straight line: the worker remembers
  every step it took since it left the castle (including the detour to the tree it noticed)
  and walks them backwards.
- **When part of a job fails, the worker tries to go home** (the owner: "if some part of the
  tasks fails, the worker can attempt to return back home") and starts its round again. Only
  if the way home is closed too does it pace between barriers as before.
- **A match starts with five workers:** four waiting at the castle door for a job, and one
  farmer already collecting food, "to show they can move", so that more workers come without
  the player doing anything.
- **Adjusting for demand:** each job carries a wanted number. A worker changes job only when
  it is back at the castle; it then goes to the job that is shortest of workers by percentage
  of its wanted number, not by absolute number. New workers are placed the same way.
- **Roads end at the castle door,** so that anyone following a road, enemies included, arrives
  at the door. The door is also where workers appear, unload and wait.
- **Balance after the first played siege** (the owner accepted all of open questions 23 to 27):
  each weapon's hidden strength ranges from 70% to 130% and its angle error up to 10 degrees;
  the aiming chooser prints no ranges; hand weapons and bare hands do nothing to stone pieces
  and little to a door; a siege shot does several times more to the piece it hits; a little
  more stone at the start.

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
- **In-game chat** (decided 2026-11-29; for the playable game, not for the engine proof):
  players can write to everyone in the match or whisper to one chosen player, and the chat
  keeps a history of about the last 50 messages.
- Network, lobby and similar code may be taken from the owner's earlier game
  (`C:\Apps\No Receipt No Mercy`, read-only), including its relay (TURN) account for players on
  the same network.
- Git: one `main` branch, a commit after every round of changes, the owner pushes. Versions
  start at 0.0.01; the first playable version is 0.1.00. Rules in `CLAUDE.md`.
- Licence: the same as the earlier game (PolyForm Noncommercial 1.0.0 with a required credit
  line). Others may use and change the game for noncommercial purposes and must credit the
  owner; the owner keeps the right to sell it.

## 3. Decisions made on the owner's behalf (say so if any is wrong)

- **The 3D world is drawn with WebGL 2 and a small renderer of our own, with no 3D library.**
  The reasons are in section 5.4. The rest of the stack stays as in the earlier game: plain
  JavaScript modules, no build step, no packages, plain DOM and CSS for menus and panels, Node
  only for tests and tools.
- **Every model is made in code from a few boxes and wedges** (workers, trees, wall pieces,
  siege weapons). No art files, no modelling program. That keeps the low-poly look consistent,
  keeps the download small, and keeps the licence clean.
- **"Each character has their own directives"** (the owner's reason for refusing flags) was
  read as: nothing placed in the world gives orders. It was not read as a change to scrolls,
  where many workers may follow the same saved list. Say so if that is wrong.
- **"The interface around the characters in E"** was read as the markers listed in section 2
  (rings, task badges, "?" and "!", count badges). If the owner meant something else, say so.
- **Commits are authored as `bobbfwed <bnimon@gmail.com>`**, as in the earlier game, so the
  work email stays out of the history.
- **Iron** is the ore: it is the period-appropriate metal for tools and swords. It was smelted
  with charcoal, so smelting also uses wood. **Sulfur** fits the late-medieval period, when
  gunpowder reached sieges; explosive ammunition is "fire pots" made from sulfur and wood
  (charcoal). Saltpetre is left out to keep the resource list short.
- **The relay password is not written in this file.** It will sit in `src/net/relay.js`, as in
  the earlier game, when the network code is brought over. That file is sent to every player's
  browser, so the password is public by nature; the provider's own usage cap is the protection.
- **Selling the game later:** the licence lets only the copyright holder sell. If other people
  ever contribute code or art, the owner needs their written permission to sell their parts
  too. With a single developer this does not arise.

**Made while the owner was away, for the first playable version (2026-12-04 and 05).** Each
can be changed back cheaply; say so if any is wrong.

- **Wanted numbers work as shares.** A worker with no job joins the job with the smallest
  share even when every job already has its number, so the crowd is always divided in
  proportion to the numbers and nobody idles once any job has one. The page therefore calls
  the number a job's "share". Workers wait at the door only while no job has a share.
- **Spears do 2 and swords 4 against wooden pieces** (the accepted recommendation said 1 and
  2): a spear wears out after 40 blows, so at 1 a party of spearmen could not break a door of
  1000 health before their spears were gone.
- **The owner's example times are shorter on the small map** (north-east 2 seconds, north 3,
  keep going 4, east 1): his own times walk off the edge of a 160-tile map.
- **An economy that lasts 20 to 30 minutes:** crops and bushes grow back; boulders hold three
  times the stone; each further worker costs more food (10 plus 2 per live worker).
- **Collect no longer takes the floor of the tile beside the worker.** It dug pits that
  trapped workers.
- **A start screen** with "Play" and a short "How to play".
- **The underground views respect the fog:** in land never seen the cutaway and the X-ray
  show nothing.
- **The fog's look** follows the mockup's low-poly bank of cloud; land seen before shows the
  ground as it is now, greyed (a true last-seen memory may come later).
- **The bot sees the whole map** for now, but never a siege weapon's hidden numbers.
- Smaller ones: a worker handed a new job in the field walks home first; "home" is within 2
  tiles of the home tile; a runner carries the same orders again each round until its job is
  changed (the page offers "Send runners back to waiting"); the aiming chooser's "as ordered"
  line shows only what the orders say; packed rock can still be dug, slowly; the bot's
  menders mend only the door; food per worker and the start stock (wood 20, stone 20, food
  10) were tuned so one farmer brings a new worker about every 80 seconds at the start.

---

## 4. Proposed game design

Everything in this section is a proposal until confirmed. Numbers are starting points for tuning.

### 4.1 The world
- The world is a square map of tiles. Under and above each tile is a column of cube-shaped
  cells, 48 levels in all. Every cell is one material: air, topsoil, dirt, rock, stone, iron
  ore, sulfur, water, a body, and so on. Any cell can be removed or replaced, so the ground is
  deformable everywhere: workers dig it, siege ammunition blasts bowls out of it.
- Maps start small and dense (the owner's decision): about 160 by 160 tiles for two castles,
  which stand roughly 80 tiles apart, a walk of well under a minute. Wood, food and stone are
  within a few dozen tiles of every gate, and the ground under and between the castles is rich
  in stone, ore and sulfur. The aim is that a list needs at most 4 or 5 steps before the worker
  is at its task. Larger maps for more players (up to 512 by 512 for 8) come later and keep the
  same density.
- Each player has a castle on a low rise. Between castles: forests, fields, ravines, ponds,
  hills. Under everything: layers that get harder and richer with depth. Surface: trees, bushes
  and wheat, a few boulders. Shallow: stone. Deeper: iron ore. Deepest and rarest: sulfur.
- Ground that many workers have walked over wears into a path, which "follow path" then
  follows like any road.
- Trees, crops, boulders and the like are objects standing on tiles, not cells. Each holds an
  amount of its resource and changes its look as it is used up (a tree becomes a stump).
- Packed-dirt roads lead from every castle toward its neighbours. A worker told to "follow
  path" stays on the road, including over bridges and through gates.
- Dangers: drops too high to survive, water deeper than a worker, pits too steep to climb out
  of, cliffs too tall to step up (these turn a worker around), and later player-built traps.
- Maps are generated from a seed, so every match differs and all players can build the same map
  from one number.

### 4.2 Workers
- A worker is tiny and simple: a tile, a level, a facing (one of 8), what it carries (one load
  of one material), a tool and a weapon with wear, health, and the scroll it follows with a
  pointer to the current step.
- It is one tile wide and two cells tall. Any number of workers can share a tile; they do not
  block each other. That is cheaper, and a crowd squeezing through one tunnel is funnier.
- Walking rules, the same for everyone:
  - walks tile to tile in the direction its current step says, at a fixed pace (a diagonal
    move takes a little longer);
  - steps up or down one level per tile, which is what makes a 45-degree slope walkable;
  - a step up of two levels or more is a cliff and blocks it;
  - where there is no ground it falls; a short fall is harmless, a long one kills;
  - drowns in water deeper than itself; the body stays as a solid cell, which is how a moat
    slowly fills up and becomes a bridge;
  - needs two cells of headroom, so it cannot walk under a low overhang.
- **Stuck:** a worker that cannot do its current step (blocked, nothing to collect, no stock to
  take, nothing to build with) first runs its "when stuck" list if it has one. Otherwise it paces
  back and forth in the space it has, and tries the step again each time it comes round. Stuck
  workers get a "?" marker and are counted on their scroll, so the player can find them.
- New workers come out of the castle gate at a steady rate while there is food and the castle
  has room (a bigger castle houses more). Each new worker starts with the scroll the player has
  placed on the gate.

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
| Dig | Dig | one of 8 directions; sloping down, level, or sloping up | time or distance limit, or "until [material] found" |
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
| Siege | Fire siege weapon | a target spot on the map | out of ammunition, or count reached |
| Fight | Fight | - | no enemy in reach |
| Fight | Attack door (new) | - | the door is down |
| Fight | Guard here (new) | - | never (fights whoever comes near) |
| Flow | Repeat | steps covered; N times or forever | count reached |
| Flow | Time limit | on any step: "for 30 s" | time is up |

Notes:
- "Perform any task for a set amount of time" is the time limit that can be put on any step.
- Digging "sloping down" cuts a ramp one level deeper per tile: an open trench at first, a
  tunnel once ground is left above it. A tunnel is one tile wide and two cells high.
- Tools and weapons are needed for speed, not permission: a worker can collect wood by hand,
  slowly; an axe makes it fast; a better axe lasts longer. Bare hands against a castle door work
  too, very slowly. This keeps mindless workers from being useless when a tool breaks.
- Directives are data: a table of names, options and end conditions. Adding one must not need
  changes across the code.

**How the first directives behave** (the maintainer's reading, checked and corrected by the
owner on 2026-11-29; built in milestone 2). Where this list and "How a match is played: jobs
and rounds" in section 2 disagree, section 2 is newer and wins: Go home retraces the worker's
steps, a finished list ends the round at the castle and starts again, and a stuck worker
goes home before it paces.
- **Move** turns the worker to a direction. With a time or a distance it walks that long. With
  neither, the step ends at once and the *next* step does its walking in that direction: "Move
  west, Collect wood" is "walk west until there is wood". A Move with no limit that is the last
  thing in the list never ends: the worker walks that way for ever.
- **Collect** gathers when a source is in reach (a tree, crop, bush or boulder on its tile or
  beside it; stone, ore or sulfur in the wall beside it or above its head) until its load of 5
  is full; with no source in reach it walks on. A cell of stone or ore gives one full load and
  is then gone.
- **Take** and **Drop** walk on until the worker is at one of its stores, then take a load from
  the stock or put the load into it. A store is the castle or a storage building (the owner's
  decision; until storage buildings exist, the castle gate, within 2 tiles). **Drop can also
  put the load on the ground where the worker stands** (the owner's decision): it becomes a
  pile that any worker told to collect that resource picks up.
- **Go home** faces the worker toward its own gate, afresh on every tile, follows roads, and
  ends at the gate. It finds no way round anything: a ravine in between is walked into.
- **Dig** turns the worker and digs in that direction, sloping down, level or sloping up, for a
  time, a distance, or until a chosen material shows in the wall beside it.
- **Follow path:** on a road, the worker takes the road tile ahead that is closest to the way
  it faces, never the one it came from. If the road turns more than a quarter turn away, it
  leaves the road and walks straight on.
- **Stuck:** blocked by a wall, a cliff or the map's edge, or unable to do a step (carrying the
  wrong thing, nothing in stock). With a "when stuck" list, that list runs and the step is then
  tried again. Without one, the worker paces (the owner's decision): it walks in a straight
  line and turns around only when it reaches a barrier, back and forth between the two
  barriers, taking its step up again as soon as that becomes possible. It carries a "?" for
  five seconds after its last trouble.
- **When the list ends,** "when complete" runs once. An empty "when complete" is the same as
  Go home (the owner's decision: an empty scroll means go home). **After that the worker
  starts the scroll that lies on the gate, from the top** (the owner's decision, 2026-11-30):
  the gate's scroll is every worker's default, so nobody waits while there is one. Only when
  the gate has no scroll does the worker go home and wait there.
- **A worker with no scroll** (its scroll was deleted, or it was given none) does the same:
  the gate's scroll if there is one, otherwise home to wait.
- **Quick orders:** Halt (stand still, keep the place in the list), Resume, Turn around, Go
  home (and wait there).

### 4.4 Order scrolls: how directives are given
- A **scroll** is a named, saved directive list ("Woodcutter", "Iron run") with its "when
  stuck" and "when complete" slots. Many workers can follow the same scroll.
- The **shelf** along the bottom of the screen shows every scroll as a card: its steps as small
  coloured squares, how many workers follow it, and an orange badge if any are stuck.
- **Handing out:** drag a card onto a worker, onto the selection, or onto the castle gate (which
  makes it the scroll for new workers). On a phone: select workers, then press the card's "Hand
  out" button.
- **Finding workers:** tap a card's count to select everyone on that scroll. Tap its stuck badge
  to move the camera to the stuck ones. This matters in 3D, where a single distant worker is
  hard to hit with a finger.
- **Editing:** "Edit scroll" opens the list: rows that can be dragged into order, option chips
  on each row, a palette of directives to drag from, a bracket for loops. Changing a scroll
  changes every worker following it. If workers are selected, the editor asks first: change it
  for all followers, or only for the selected ones (which makes a copy).
- **Custom orders** give one worker or a selection a one-off list that is not saved on the shelf.
- **Quick orders** for emergencies, always one tap away for the current selection: Halt, Turn
  around, Go home.
- **Path preview:** while a scroll is being edited, a dotted line on the ground shows where a
  worker starting from here would walk over the next half minute, given the world as it is now.
- The **roster** lists the scrolls with the number of workers on each step, plus how many are
  idle and how many are stuck.
- The block stack from mockup 2 is saved as a possible second form of the editor (open
  question 3).

### 4.5 Markers around workers
- Selected: a double white ring on the ground under the worker.
- Task badge: a small rounded square above the head with an icon for the current step (an arrow
  for a move, an axe, a pick, a basket...), in the team colour.
- "?" bubble: stuck. "!" bubble: in danger (falling, drowning, under attack).
- Count badge: where workers are out of sight (inside a tunnel, behind a wall), one pill with
  their number, such as "5 in mine".
- A worker hidden behind a wall, a tree or a cliff shows through as an outline.
- To keep 100 workers from covering the screen in badges: "?" and "!" always show; rings show on
  the selection; task badges show on the selection, under the pointer, and on everyone once the
  camera is close. Workers standing together share one badge with a count.
- At the far zoom, where a worker is only a few pixels tall, each worker is drawn as a small pin
  in the team colour instead of a figure.

### 4.6 Economy
- One shared stock per player (proposal; open question 9). Loads are dropped at the castle or
  at any storage building, and taken from the nearest one. Storage buildings raise how much can
  be kept and shorten walks.
- Food becomes workers at the castle. Stone enlarges the castle, which raises the worker limit.
- Iron ore plus wood becomes iron at a smelter.
- Tools: wood, stone, iron tiers. Each tier works faster and lasts longer. Everything wears out.
- Supply on a map is generous but finite, so late in a match players dig deeper and reach
  further toward each other.

### 4.7 Buildings and collapse
- Buildings are made of pieces (a wall section, a door, a tower floor, a palisade segment, a
  hut). A piece is one solid box with a material and health, standing on tiles.
- A piece stays up while enough of the cells under it are solid or belong to another standing
  piece. When too few are left, the whole piece drops straight down as one block, damages what
  it lands on, and breaks into rubble. The rules use no rotation and no stress calculation; the
  picture may tumble it for show. This makes digging under an enemy wall a real tactic.
- The ground itself does not fall (proposal; open question 12). An overhang of dirt stays up.
- Wood burns and breaks easily; stone resists; reinforcing adds health. The castle door is a
  piece like any other, with much more health.
- A moat is a trench dug to a set shape and filled with water.

### 4.8 Siege weapons and combat
- Siege weapons are assembled on site from wood (and iron for reliability): catapult first (cheap,
  short range), trebuchet (long range, heavy stones), later perhaps a ballista (against workers)
  and a ram (against doors).
- A crew fires it; each shot uses ammunition from stock. The target is a spot the player marks
  on the map; every shot scatters around it. Without iron parts a weapon misfires and wears out
  sooner.
- A projectile flies a high arc; its shadow on the ground shows where it is. Where it lands it
  removes a bowl of ground, less of harder materials, damages building pieces by material, and
  kills workers in the blast. Explosive ammunition makes a larger crater. Your own workers are
  not spared.
- Hand fighting is automatic and simple: a worker with "Fight" attacks the nearest enemy in
  reach; weapon tier decides the damage; weapons wear out.

### 4.9 Seeing the world: camera, underground, fog
- **Camera:** tilted, with perspective. Drag to move, pinch or wheel to zoom, two-finger twist
  or right-drag to turn freely. A compass shows north; one tap turns north back up.
- **Day and night:** the light moves through a day, with the dusk look the owner saved as its
  evening. Whether night also changes the game is open question 2.
- **Directions and a turned camera:** N, E, S, W are fixed to the map, not to the screen. So
  when a direction is chosen for a step, the chooser is a compass turned to match the camera,
  and an arrow is drawn on the ground at the workers concerned.
- **Cutaway:** a straight cut across the map, north-south or east-west, whichever faces the
  camera. Everything on the camera's side of the cut is left out, and the cut face shows the
  cells of that one slice: layers, ore, tunnels, workers inside. The land behind stays 3D. A
  slider, or dragging the cut edge, moves it. A button puts the cut through the selected worker.
- **Overhead X-ray:** the camera goes straight overhead and the ground turns into a faint ghost.
  Every known hollow shows as a plan (ramps, tunnels, caverns) and every known pocket of stone,
  ore and sulfur as a coloured patch, shaded by depth. Workers underground are bright, workers
  on the surface faint. It answers what the cutaway cannot: where a tunnel goes sideways.
- **What is known underground:** a player sees a cell underground only if his workers have been
  near it: in the spaces they dug or walked through, a couple of cells into the walls around
  those, and whatever a cliff or ravine wall shows on the surface. The rest is plain dark in
  both views. Ore has to be found by digging.
- **Fog of war on the surface:** three states per tile: never seen (covered by a bank of cloud),
  seen before (shown as last seen, greyed, no workers), and watched now (within sight of an own
  worker or building). The minimap shows the same three states.

### 4.10 Winning
- Proposal (open question 8): every castle has a keep. A player whose keep is destroyed, or
  entered and held by enemy fighters, is out. The last keep standing wins.

### 4.11 Bots
- A bot is a computer player that sends the same commands a person can: it writes scrolls and
  hands them out. It gets no special powers. Start with one simple, sturdy bot (gather, expand,
  build one siege weapon, bombard the nearest castle) and add difficulty levels later.

---

## 5. How it is built (technical design)

### 5.1 Parts
- `src/sim/` is the whole game as pure, deterministic code: given the same starting seed and the
  same commands at the same steps, it reaches the same state on every device. It runs at a fixed
  rate, 20 steps a second to start with. No DOM, no clock, no network. It works in whole
  numbers only, in a world of tiles and levels; it knows nothing about cameras or triangles.
- `src/render/` draws a state with WebGL. Drawing is smooth between steps (a worker glides from
  tile to tile) but never changes the state.
- `src/ui/` is the DOM interface (scroll shelf, editor, resource bar, menus) and turns touches
  and clicks into commands (select, hand out a scroll, edit a scroll, mark a target).
- `src/net/` moves commands between browsers. `src/bots/` produces commands for bots.

The 3D choice changes `src/render/` completely and the terrain part of `src/sim/` from two axes
to three. The rules, the network scheme, the scrolls and the bots are the same as they would
have been in 2D.

### 5.2 The world in memory
- One byte per cell in one typed array: 160 by 160 tiles by 48 levels is 1.2 MB for the first
  two-castle map; 512 by 512 would be 12.6 MB for the largest map planned.
- A second small array keeps the level of the top solid cell of every column, updated whenever
  a cell changes. Walking on the surface, fog, the minimap and shadows read this and never
  search a column.
- All changes go through one function that also notes which chunk changed (for drawing) and
  keeps a running checksum (for the network). Nothing else writes cells.
- Building pieces are records in typed arrays (position, size, material, health, owner). The
  cells a piece fills are marked as taken, so walking and blast code only ever look at cells.
- Objects on tiles (trees, crops, boulders, stores of dropped material) are records too.
- Water does not flow in the first version: a pool is water cells that stay where they are.
  Wanted later (the owner's decision): a pond drains into a tunnel opened under it. The cell
  store is written so that a slow, simple spreading rule can be added without changing the rest.
- Each tile keeps a small count of footsteps; past a threshold the tile becomes path.

### 5.3 Workers and other moving things
- All workers live in parallel typed arrays (tile, level, facing, progress to the next tile,
  state, load, scroll, step pointer, counters...), not one object each, so 800 of them cost
  little and create no garbage.
- A worker's step is a few cell look-ups: the floor ahead, the headroom, the drop.
- Scrolls are stored once and shared by their followers, so handing a scroll to 60 workers is
  one small command.
- Projectiles use whole-number positions in fractions of a cell, with a fixed gravity. A shot is
  aimed at a target tile; the launch speed comes from the distance by plain division. No sines,
  no square roots, so every browser gets the same arc.
- Random events (scatter, misfires) use one seeded generator inside the simulation.

### 5.4 Drawing in 3D
**Why our own WebGL 2 renderer and not a 3D library.** What this game has to draw is unusual:
ground that is rebuilt as it is blasted, two see-through views of it, and hundreds of copies of
one small figure. A general library (three.js is the obvious one; its licence would allow it)
would not write any of those parts for us, it would add about 700 KB to the download, and it
would put a layer between the game and the graphics card exactly where speed matters most. A
renderer that draws only what this game needs is a few focused files. If it turns out to be a
mistake, a library can still be brought in behind the same `src/render/` boundary. WebGL 2 runs
in every phone browser from about 2021 on. WebGPU is newer and faster but is not yet on enough
phones.

**Ground.** The map is cut into chunks of 16 by 16 tiles. Each chunk has one mesh holding only
the faces that touch air or water. A chunk's mesh is rebuilt only when a cell in it changes,
and at most a few chunks are rebuilt per frame, nearest the camera first. To get the faceted
look of the mockup from a world of cubes: a height difference of one level between neighbouring
tiles is drawn as a slope, a difference of two or more as a wall, and corners are nudged a
little by a fixed pattern. That gives a useful rule for the eye: what looks like a slope can be
walked, what looks like a wall cannot. Face colours come from the material, with corners in
pits and tunnel mouths darkened when the mesh is built. There is one sun and no real-time
shadows at first.

**Workers.** One model of at most about 12 boxes (under 150 triangles). All workers in view are
drawn in a single call as copies of it, each with its own position, facing, team colour, pose
and step of the walk. The limbs are swung inside the graphics card, so 800 walking workers cost
the main program nothing per limb. Tools and loads are a second such call. A dark blob under
each worker stands in for a shadow. Far away, figures give way to pins.

**Buildings, trees, siege weapons.** Box models too, drawn as copies by type. Pieces have a few
damage states. A falling or tumbling piece is animation only.

**Markers.** Rings, badges, bubbles and count pills are flat pictures from one small sheet of
icons that the game draws for itself at start-up. They are drawn in the same pass as copies
that always face the screen at a fixed size. They are not DOM elements: hundreds of moving DOM
elements would be slow.

**Cutaway.** The graphics card simply skips everything on the camera's side of the cut, which
costs nothing. The cut face is one flat picture of that slice of cells, at most 512 by 48 of
them, repainted when the cut moves or a cell in the slice changes.

**X-ray.** The ground surface is drawn faint; the faces of known hollows and known ore are
drawn on top, shaded by depth. It uses the same chunk data, drawn a second way.

**Fog and the unknown.** One small texture with a value per tile says never seen, seen before,
or watched now. The ground mesh reads it to grey itself out, and a cloud layer covers what was
never seen. Workers and objects in tiles that are not watched are not drawn. A second record
keeps which underground cells are known (4.9).

**Picking.** A tap picks the nearest worker to the finger on screen, within a generous radius.
A tap on the ground is found by walking a ray through the cells.

**Keeping the frame rate.** The 3D picture is drawn at a lower resolution than the screen when
frames get slow, and sharpened back when there is room (panels and text stay sharp, because
they are DOM). View distance, the cloud layer, blob shadows and decorations each have a cheaper
setting. The far edge of the view fades into haze, so the game never draws to the horizon.

**Day and night.** Colours and light live in one table, and the time of day moves through it.
The dusk look the owner saved is, in a 3D world, mostly a matter of that table: a low sun, dark
shapes, glowing team colours, lantern light in tunnels. It becomes the evening of the cycle.

### 5.5 Performance targets (to be proven in milestone 1)
- The game only has to run well on higher-end phones (the owner's decision); he tests on real
  phones later. Older and mid-range phones are not a target.
- First target, matching the first playable version: a two-castle map with 200 workers and
  steady terrain damage at 60 frames a second on a desktop and on a higher-end phone.
- Stretch target, measured from the start so there are no surprises later: 800 workers on a
  512 by 512 map, 60 frames a second on a desktop, never below 30 on a higher-end phone.
- The simulation step for 800 workers well under 5 ms on a phone.
- Starting budgets for one frame on a phone, to be corrected by measurement: under 400,000
  triangles and under 300 draw calls.
- A benchmark page flies a fixed camera route over a full-size world with 800 workers and a
  crater every second, and shows the average and the worst frame time in large type, so the
  result can be read off a phone. A Node benchmark measures the simulation alone. Their numbers
  are recorded here after every change to a hot path.

**Measurements.** Development PC: Node 24, Edge, NVIDIA RTX 3080, 1600 by 900. Browsers cap
frames at the screen's rate, so "60" means "at least 60"; "drawing work" is the time the
program itself spends per frame, which shows how much room is left.

| Date, release | What | Result |
|---|---|---|
| 2026-11-29, 0.0.02 | Generate the 160 map / the 512 map (`tools/perf/sim-bench.mjs`) | 25 ms / 180 to 245 ms |
| 2026-11-29, 0.0.02 | One million cell changes | 21 ms |
| 2026-11-29, 0.0.02 | 1,000 craters of radius 4 | 4 ms |
| 2026-11-29, 0.0.02 | Build the ground mesh of one chunk (`tools/perf/mesh-bench.mjs`) | 0.15 ms average, 0.32 ms worst |
| 2026-11-29, 0.0.02 | Rebuild after one crater (about 2 chunks) | 0.46 ms average, 2.9 ms worst |
| 2026-11-29, 0.0.02 | Whole 160 map: ground triangles / memory | 100,000 / 1.5 MB |
| 2026-11-29, 0.0.02 | Benchmark page, 160 map (`tools/bench.html?size=160`) | 60 frames a second, worst 1% 16.8 ms, 74,000 triangles, 73 draw calls, drawing work 0.14 ms |
| 2026-11-29, 0.0.02 | Benchmark page, 512 map | 60 frames a second, longest frame 18.2 ms, 54,000 triangles in view, 86 draw calls |
| 2026-11-29, 0.0.02 | Whole 160 map in view | 117,000 triangles, 122 draw calls: inside the phone budget |
| 2026-11-29, 0.0.02 | Whole 512 map in view | 712,000 triangles, 1,157 draw calls: about four times the phone budget. To be fixed when maps for more than two castles arrive (draw groups of chunks as one, or a coarser mesh far away). |
| 2026-11-29, 0.0.02 | One tick of the rules with 800 workers, in Node (`tools/perf/sim-bench.mjs`) | 0.012 ms average before workers learned their surroundings; 0.024 ms with it (quiet machine), 0.03 ms with 100 of them digging. These Node timings swing by a factor of two to three with what else the PC is doing. |
| 2026-11-29, 0.0.02 | Benchmark page, 160 map, 200 workers (`tools/bench.html?size=160&workers=200`) | 60 frames a second, worst 1% 16.8 ms, 86,000 triangles, 75 draw calls, drawing work 0.25 ms, figures 0.08 ms, one tick 0.03 ms |
| 2026-11-29, 0.0.02 | Benchmark page, 160 map, 800 workers | 60 frames a second, worst 1% 16.8 to 16.9 ms, 123,000 triangles, 75 draw calls, drawing work 0.4 to 0.6 ms, figures 0.2 to 0.3 ms, one tick 0.08 to 0.13 ms. A single frame of 25 to 33 ms turned up in some runs. |
| 2026-11-29, 0.0.02 | Benchmark page, 512 map, 800 workers | 60 frames a second, 57,000 triangles in view, 87 draw calls. The camera route passes few workers (about 26 in view), so this run says little about crowds. |
| 2026-11-29, 0.0.02 | What 800 figures add | at most 3 draw calls and about 86,000 triangles (the figure is 11 boxes, 104 triangles) |
| 2026-11-29, 0.0.02 | Game page, 160 map, 200 workers, default view: surface / cutaway / X-ray | 89 / 81 / 76 draw calls; 91,000 to 97,000 / 88,000 / 64,000 triangles; drawing work 0.3 to 0.4 ms in each; 60 frames a second in each |
| 2026-11-29, 0.0.02 | Rebuild the cut face / one chunk's X-ray layer | 0.13 ms / 0.14 ms |
| 2026-11-29, 0.0.03 | One tick with workers that follow scrolls, in Node (wood round and mining list, both players) | 0.007 ms with 150 workers, 0.031 ms with 800 (quiet machine) |
| 2026-11-30, 0.0.04 | One tick with the economy rules, in Node (800 workers using every directive, the area around each worker, tools, huts, worn paths) | 0.05 ms average, 2.4 ms worst |
| 2026-12-01, 0.0.05 | One tick with castles of pieces, 800 workers on every directive, a blast on a castle every 100 ticks, in Node | 0.06 to 0.07 ms average, 0.5 ms worst; one support check of all standing pieces 0.002 ms |
| 2026-12-01, 0.0.05 | One tick with fighting: 400 workers a castle, half of them with spears sent at each other, in Node | 0.04 ms average, 0.27 ms worst |
| 2026-12-01, 0.0.05 | One tick with siege: 800 workers, 12 weapons firing, shots in flight, in Node | 0.065 ms average, 1.2 ms worst |
| 2026-12-02, 0.0.06 | Benchmark page, 160 map, 200 workers, seven runs (after castles, fighting and siege were added to the drawing) | the page's own work per frame: median 0.32 ms, range 0.23 to 0.60 (the four quiet runs 0.23 to 0.32; before castles 0.19 to 0.25); one tick: median 0.09 ms; 78 draw calls; 60 frames a second in every run |
| 2026-12-02, 0.0.06 | Game page: a fight of 40 workers with two weapons firing, 600 frames | 47 draw calls in every frame; the page's own work: median 0.20 ms, 0.50 ms at the 95th percentile, 1.3 ms worst; 60 frames a second |
| 2026-11-29, 0.0.02 | Benchmark page (surface mode) after the underground views were added | unchanged: 60 frames a second, 86,000 triangles, 75 draw calls |

**On a phone** (the owner's, 2026-11-29, release 0.0.02 from the published site; graphics chip
Adreno 750, a current higher-end phone; held upright, canvas 768 by 1386):

| What | 200 workers | 800 workers |
|---|---|---|
| Frames a second | 60.0 (the screen's limit) | 60.0 |
| Worst 1% frame / longest frame | 16.8 ms / 16.9 ms | 16.8 ms / 16.8 ms |
| The program's own work per frame | 0.80 ms | 1.35 ms |
| of which figures | 0.29 ms (34 in view) | 0.85 ms (140 in view) |
| One tick of the rules | 0.26 ms, worst 3.1 ms | 0.70 ms, worst 2.7 ms |
| Rebuilding a chunk after a crater | 2.1 ms | 2.7 ms |
| Triangles / draw calls in view | 46,000 / 40 | 57,000 / 40 |
| Drawing resolution | 100% | 100% |

**Verdict of milestone 1 (step 1d): go on, nothing needs simplifying.** On a higher-end phone
the program uses about a twelfth of a frame's time for 800 workers, the rules take under a
millisecond per tick against a budget of 5, no frame was dropped, and the resolution never had
to be lowered. Compared with the development PC the phone is about five times slower at the
program's own work, which leaves plenty of room. What these runs do not show: how much room
the graphics chip itself has left (frames are capped at 60), the game held sideways (the phone
was upright, which shows less of the map), a long session (heat), and weaker phones (not a
target).

### 5.6 Network (after the first playable version)
The first playable version is solo against a bot, so the device that plays also runs the whole
game. Online play is built after it. Two ways to share the work are possible, and the choice
is made on measurements when that milestone starts (open question 1):

- **Everyone computes (the earlier game's scheme, described below).** Every browser runs the
  same simulation from the same commands. The network carries almost nothing. Every device,
  phones included, must keep up with the simulation.
- **The host computes, the others watch (the owner's suggestion).** The host, which must then
  be a PC or a powerful tablet, runs the simulation alone and sends the others what they can
  see: worker positions and changed ground. Phones are spared the simulation, and fog of war
  becomes truly secret, because a browser never receives what its player may not see. The price
  is much more network traffic, all of it uploaded by the host, and more code.

What neither choice changes: every device must still build and draw the ground it shows, and
that, not the damage itself, is the heavy part of ground damage. Removing cells is cheap;
rebuilding the picture of the ground afterwards is what costs, and no host can do that for a
phone. And the simulation stays deterministic either way, because replays and the tests need it.

The "everyone computes" scheme in detail:
- Star through the host, as in the earlier game: the host's browser steps the simulation, and
  sends each client the step number, the commands applied and a checksum. Clients run the same
  simulation from the same commands a few steps behind, and compare checksums. On a mismatch, or
  when someone joins late, the host sends a full copy of the state.
- Only commands travel, never worker positions, so 800 workers cost the network nothing.
- A full copy would be large because of the terrain. The map is generated from the seed on every
  device, so the copy carries only the columns that differ from the generated map, packed with
  the browser's built-in compression.
- Consequence for fog of war: every browser holds the whole world and only hides what its
  player should not see. This is cheap and robust, and a player who digs in his browser's tools
  could peek. Among friends that is acceptable (open question 10).
- Room codes, PeerJS, public STUN servers and the owner's relay are taken from the earlier game.
- If the host leaves, another player can take over from his own copy, as in the earlier game.
- Network play is built late (milestone 9), but its foundation is tested from milestone 1: a
  test runs the same seed and commands twice and compares checksums, and from milestone 2 every
  action a player can take is a recorded command that can be replayed.

### 5.7 Saving and replays
- A match can be saved and resumed from a full copy of the state (the same data as a network
  copy). Not needed for the first playable version.
- **Replays** (accepted by the owner): the game is a seed plus a list of commands, so a replay
  of a whole match is a small file. The command list is recorded from milestone 2 on; watching
  a replay is added with the bot (milestone 7), where it is also the way to see what the bot did.

### 5.8 Testing and tools
- Rules are tested in Node with `node --test`: walking, falling, digging, collapse, scrolls.
- Pictures are checked with the screenshot script, which reports page errors. Whether it can
  capture a WebGL picture in headless Edge is checked at the start of milestone 1; if not, the
  script gets a different way to grab the frame.
- The dev server only answers on the same computer today. It gets an option to answer on the
  home network, so a phone on the same Wi-Fi can open the benchmark and the game before anything
  is pushed.

---

## 6. Risks, and how each is handled

1. **Speed on phones.** A turning 3D camera over ground that keeps changing, with 800 figures,
   is the most demanding of the options that were on the table. Eased by the owner's decisions
   that only higher-end phones count and that the first maps are small. Handled by building
   the engine proof first (milestone 1) and measuring before any game rules are built on it.
   If the numbers are bad, the fall-backs are, in order: lower drawing resolution, shorter view
   distance, fewer workers per player. The game does not have to be rewritten for any of these.
2. **The real ground will look a little blockier than the mockup.** The mockup drew smooth
   triangles over a fixed scene. The game draws cells that can be blasted and tunnelled.
   Slopes soften it, but craters and tunnel walls will show their cells. Milestone 1 shows the
   honest look early.
3. **A turned camera against compass directions.** "Move NE" is fixed to the map. Handled by
   the turned compass chooser and the arrow on the ground (4.9), and one tap to face north.
4. **Small workers and fingers.** At the back of the view a worker is a few millimetres on a
   phone. Handled by the scroll shelf (select by scroll, jump to stuck), a generous tap radius,
   count badges, and pins at the far zoom.
5. **The cutaway shows one slice.** A tunnel running along the cut shows; one running away from
   it shows as a hole. Handled by the X-ray, and by the cut following the selected worker.
6. **More work than a 2D game.** Drawing is roughly twice the work it would have been. The first
   playable version is further off. Handled by keeping the first version small (solo against
   one bot, one small map) and by box models made in code, which cost no art time.
7. **Our own renderer.** More to write and maintain than a library. Handled by drawing only
   what the game needs and keeping it behind one boundary (5.4).
8. **Network play built late.** Mistakes that break "same commands, same result" are cheap to
   make and expensive to find. Handled by the checksum test from milestone 1 (5.6).
9. **Eight directions on an open map.** With only compass directions it is hard to send workers
   to one particular spot that no road leads to. Flags were offered and refused. Handled the
   owner's way: maps are small and dense, so that 4 or 5 steps reach a task; plus the path
   preview, worn paths, and roads from every gate. To be judged by playing milestone 2.

---

## 7. Reuse from the earlier game

Source: `C:\Apps\No Receipt No Mercy` (read-only). Its networking was reviewed on 2026-11-29.

| Part there | Reusable? | Notes |
|---|---|---|
| `src/net/transports.js` | Almost as is | Room codes, PeerJS host/join, message splitting, same-machine transport for tests, server list. Rename the `returns-dept` identifiers so the two games never share rooms. |
| `src/net/relay.js` | As is | The owner's relay account. |
| `src/net/session.js` | The scheme, not the file | Command stream with checksums, full copies on join and mismatch, adaptive delay, host take-over are all wanted. The file is tied to that game's rules and its checksum, and it caps players at 7. Rewrite around this game's simulation, with a compressed full copy and a running terrain checksum, for up to 8. |
| `src/ui/lobby.js`, `src/ui/menu.js` | As a pattern | Tied to that game's maps and settings. |
| `src/ui/chat.js` | Mostly as is | In-game chat: recent messages, a box to type in, handling of a phone's keyboard. It keeps 40 messages and has no whispers; this game needs about 50 and whispers to one player. |
| `vendor/peerjs.min.js` | As is | PeerJS 1.5.4, MIT licence. List it in `LICENSE.md` when added. |
| `tools/serve.mjs`, `tools/realshot.mjs` | Copied already | Dev server and screenshot script. |
| `tools/net-check.html`, `tools/perf/netbench.mjs` | Later | Checks which relay servers answer; measures play over a bad connection. |
| `test/net*.test.js` | As a pattern | About 45 tests of the session scheme to adapt. |
| `manifest.webmanifest`, `sw.js`, `icons/`, `play.bat` | Later | Install-to-home-screen support and the double-click launcher. |

---

## 8. Build order

Versions 0.0.x are the road to the first playable version, 0.1.00. Each step ends with
something that can be opened in a browser and judged, and with its tests.

0. **Foundations** (done, apart from the name). Repository, licence, plan, view, interface.
1. **The engine proof.** The make-or-break milestone: can a 3D world of this size, with this
   many workers and this much damage, run on a phone? Nothing else is built until it is answered.
   - **1a. Ground and camera.** Map generator (hills, a ravine, ponds, roads, layers
     underground). The cell store with its single change function and checksum. Chunk meshes
     and the WebGL renderer. The camera on mouse and touch. Click to blast a crater. The
     benchmark page. *First phone test.*
   - **1b. Workers.** The worker arrays and the walking rules (8 directions, slopes, cliffs,
     falling, drowning, pacing). 800 box figures drawn and animated. Node benchmark and the
     checksum test. *Second phone test, with 800 workers.*
   - **1c. Digging and underground.** Ramps and tunnels dug by workers. The cutaway, which can
     follow a chosen worker. The X-ray. The record of what is known underground.
   - **1d. Verdict.** Numbers written into this file. Go on, or simplify (risk 1).
2. **Selection, markers and scrolls.** Selecting one and many workers by tap, box and scroll.
   The markers. The scroll shelf, handing out, the editor in its first form, quick orders, the
   scroll on the gate. The directive engine (steps, loops, time limits, when stuck, when
   complete) with Move, Go home, Wait, Collect, Take, Drop, Dig. The path preview. Every
   action is a recorded command.
3. **Economy.** Resources in the world, stock, castle making workers from food, storage,
   smelter, tools with wear. Paths worn by walking.
4. **Building and collapse.** Building pieces, supports, falling pieces, reinforce and rebuild,
   moats, bodies filling water.
5. **Siege and fighting.** Catapult and trebuchet, ammunition, arcs, blast damage by material;
   hand weapons, doors, the win condition.
6. **Fog of war and the map.** Three-state fog, minimap, the small dense two-castle map
   generator in its finished form.
7. **A bot, and replays.** One sturdy computer opponent (built). Watching a recorded match
   (not built: recorded commands replay exactly, but nothing shows them yet).
8. **First playable: 0.1.00** (built 2026-12-05). A whole match, start to win, solo against
   the bot, on desktop and on a higher-end phone.
9. **Network play: 0.2.** Chat (to everyone, or a whisper to one player; about 50 messages of
   history; a whisper is sent only to the player it is meant for, so nobody else's browser
   ever holds it). Lobby, room codes, host and join; who computes is decided here
   (5.6). Maps for more than two castles.
10. **After that,** in an order to be agreed: day and night, water that drains, a tutorial,
    balance, more directives, buildings and weapons, field archers, music that follows what
    is happening, some ready-made maps and more variety in the map generator.

---

## 9. Open questions

None of these blocks milestone 1. Each is answered by the milestone it belongs to at the latest.

1. **Online play: who computes?** (milestone 9) Every browser runs the game from the same
   commands, or the host alone runs it and the others watch (5.6). Recommendation: measure the
   simulation on a higher-end phone in milestone 1. If a phone keeps up easily, everyone
   computes: far less network traffic and far less code. If not, the host computes. Either way
   the rule "the host must be a PC or a powerful tablet" can be adopted; it costs nothing.
2. **Does night change the game, or only the look?** (after 0.1.00) Night could shorten how far
   workers and buildings see. Recommendation: the look only at first; try shorter sight once
   the game is playable.
3. **The block stack: where does it come back?** (milestone 2 or later) Recommendation: as the
   second form of the scroll editor, once lists need loops inside loops. The first editor is the
   row list from the scrolls mockup, which is already close to it.
4. **May the cutaway only run north-south or east-west?** (milestone 1c) Recommendation: yes. A
   cut at any angle would show a ragged staircase of cells and costs much more to draw.
5. **Which way does "follow path" go at a fork?** (milestone 2) Recommendation: the branch
   closest to the direction of the Move step, never back the way it came.
6. **Must a phone be able to play alone against the bot,** or may phones only join a game that
   a PC hosts? (milestone 8) Alone, the phone runs the whole game. Recommendation: alone, on
   higher-end phones; milestone 1 measures whether that holds.
7. **How long should a match last?** Answered 2026-11-30: 20 to 30 minutes on the small first
   map.
8. **How does a player lose?** (milestone 5) Recommendation: when his keep is destroyed or
   taken; the last keep standing wins. What happens to a beaten player's workers: they vanish,
   stay as mindless neutrals, or go to the winner?
9. **One shared stock per player, or stock held in each building?** (milestone 3)
   Recommendation: shared. Per-building stock is more "real" and doubles the hauling to manage.
10. **Is fog of war that only hides things on screen good enough?** (milestone 9; tied to
    question 1) Recommendation: yes if everyone computes. If the host computes, fog becomes
    truly secret at no extra cost.
11. **Pause.** (milestone 2) Recommendation: solo games can be paused and directives given while
    paused; online games cannot.
12. **Does loose ground fall when it is undercut?** (milestone 4) Recommendation: no. Only
    buildings collapse. Floating lumps of dirt are part of the charm and cost nothing.
13. **Where does dug earth go?** (milestone 1c) Recommendation: it disappears at first. Later,
    dirt could be a carried material used to fill holes and moats.
14. **Teams** (2 against 2, and so on)? (after milestone 9) Recommendation: later, but nothing
    is built that rules them out.
15. **Tone.** Answered 2026-11-30 for now: plain and neutral while the game is being built.
    Still open for later: the voice of the finished game (the earlier game was crude and
    insulting on purpose; a cleaner one can be shared and sold more widely).
16. **More directives worth having?** Candidates: build ladder, build bridge, fill hole, scout
    (walk until something new is seen, then come home), follow another worker, a "do this only
    if" condition (for example "if stock of wood is below 50").

28. **What should stone brought to the keep do, now that the worker cap is 100 from the
    start?** (asked 2026-12-05) It used to raise the cap. Recommendation: it strengthens the
    keep (more health), which fits a game decided by siege.

**What playing milestone 5 showed** (2026-12-02). The owner accepted all five recommendations
on 2026-12-04; they were built with the rework to jobs and rounds (0.0.07), and the real bot
settled number 26. Kept here as the record of why.

23. **Aiming was too easy in the first played siege.** Orders worked out from the range
    printed in the chooser put the first shot inside the enemy castle, and two corrections
    brought the shots onto the keep. The owner wants several tries before a castle is hit.
    Recommendation: widen each weapon's own character (strength 70% to 130% instead of 80% to
    120%, angle error up to 10 degrees instead of 6), and take the ranges in tiles out of the
    chooser's text, so that the first orders are a guess.
24. **A catapult barely hurts a keep; fists do.** A catapult shot takes about 9 of a keep's
    2000 health (37 shots: 2000 to 1670), while ten workers with bare hands punch a keep down
    in about two and a half minutes. Recommendation: bare hands do nothing to stone pieces
    (keep, towers, stone walls) and little to the door; a shot does several times more to the
    piece it hits; a keep then falls to bombardment or undermining, as the plan says, and to
    being held.
25. **Striking the keep costs the attackers their hold.** Spears wear out after 40 blows, and
    a worker without a weapon does not count toward holding a keep. Recommendation: with 24 in
    place nobody needs to strike a keep; keep the rule.
26. **The stand-in opponent can never win** (its raids break the door and go home), and an
    undefended castle loses up to 9 workers and its door to the first raid. This is for the
    real bot (milestone 7) to settle; until then the raids stay small.
27. **Stone is short early** (only 3 of 6 workers could be given a spear after five minutes),
    and everyone attacking one target stands on one tile. Recommendation: a little more stone
    in the start stock; leave the crowding, it is cheap and reads as a mob.

Answered and removed from this list: how the world is seen (3D); whether lists are saved and
shared by name (yes: scrolls); which phones (higher-end only); how the camera turns (freely);
whether underground views show only what is discovered (yes); flags (no); path preview (yes);
water (still at first, draining later); the dusk look (the evening of a day-and-night cycle);
player-made roads (paths wear in by walking); what 0.1.00 contains (solo against one bot).

---

## 10. Look and interface

Mockups are in `explore/` on the owner's machine (not committed).

- **Chosen view:** tilted low-poly 3D, `explore/views/g-lowpoly/`, with a cutaway and an
  overhead X-ray for underground.
- **Chosen look:** the bright low-poly daytime look of that mockup, with workers as 3D figures.
- **Chosen directive interface:** Order scrolls, `explore/directives/3-scrolls/`.
- **Markers around workers:** as in the isometric mockup, `explore/views/e-iso/`.
- **All of the above in one picture:** `explore/chosen/`.
- **Saved for later:** silhouettes at dusk, `explore/looks/d-dusk/`; the block stack,
  `explore/directives/2-blocks/`.

## 11. Naming

**The game is called Towers and Tunnels** (the owner's choice, 2026-11-29): the two halves of
the game, above ground and below. Written with "and". Repository:
https://github.com/bobbfwed/towers-and-tunnels. The page title is to be set when `index.html`
is created in milestone 1a.

A quick web search found no game of that name. The nearest known title is the old tabletop
role-playing game "Tunnels & Trolls", which is a different name and a different kind of game.
This was not a trademark search; one is worth doing before the game is ever sold.

The rest of this section is the record of how the name was chosen.

Candidates proposed on 2026-11-29. A web search on that day found no game with any of these
exact names. That is a quick check, not a trademark search.

| Name | Why it fits | Repository name |
|---|---|---|
| Dunderhold | A stronghold full of dunderheads. One made-up word, sounds like a place in a bright, silly medieval world, easy to find again. | `dunderhold` |
| Trebuchet & Error | "Trial and error" with a siege weapon: the game is about orders going wrong. The wittiest, but long, and it promises trebuchets above all. | `trebuchet-and-error` |
| Mind the Moat | A friendly warning nobody in the game heeds. Light, and points at the workers walking into water. | `mind-the-moat` |
| Clod War | A clod is a lump of earth and a fool, so it covers the digging and the workers. A pun on "Cold War". | `clod-war` |
| To the Letter | Workers follow their scrolls to the letter. Says the idea exactly, but is not medieval and is hard to search for. | `to-the-letter` |
| Keepfall | The goal: make the other keep fall. Short and serious; says nothing of the humour. | `keepfall` |

The maintainer's pick: Dunderhold, with Trebuchet & Error as a possible subtitle or second choice.
Checked and dropped: "Clodhoppers" (an existing 1 to 8 player brawler has that name).

The owner asked for more names with less play on words. Second round, same day, same quick
check (no game found with any of these exact names):

| Name | Why it fits | Repository name |
|---|---|---|
| Hundred Hoods | What the player sees and commands: a crowd of up to a hundred small hooded workers. | `hundred-hoods` |
| Siegeworks | The real word for what a besieger digs and builds: trenches, tunnels, ramps, engines. | `siegeworks` |
| Standing Orders | The real term for orders that stay in force until changed, which is how the workers behave. | `standing-orders` |
| Hundred Hands | The workforce, named for its size. Plainer than Hundred Hoods. | `hundred-hands` |
| Stone by Stone | How a castle is raised and how it is taken apart. Calm; says nothing of the workers. | `stone-by-stone` |
| Towers and Tunnels | The two halves of the game, above ground and below. | `towers-and-tunnels` |
| Last Keep Standing | The way a match is won. | `last-keep-standing` |
| Orderlings | A made-up word for small creatures that follow orders. | `orderlings` |

The maintainer's pick of this round: Hundred Hoods, then Siegeworks.
Checked and dropped: "Underkeep" (a dungeon role-playing game of that name is due in 2026),
"Hollowkeep" (a visual novel is called "The Hollow Keep").
