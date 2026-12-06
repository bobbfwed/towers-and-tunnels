# Project: Towers and Tunnels (castle siege game with programmable workers, for the browser)

## What this is
A browser game for 2 to 8 players (people or bots). Each player has a medieval castle and a crowd
of small, mindless workers. The player does not steer them; he gives each worker (or a selected
group) a list of **directives** ("move east along the path, collect wood, come back, drop it,
repeat") and the workers follow it blindly: off cliffs, into water, back and forth in a pit.
Workers gather resources, dig through fully deformable ground, build and repair, assemble and
fire siege weapons, and fight. The game is about managing 50 to 100 such workers with limited
resources and winning a siege against the other castles.

- The full design, the decisions made so far, the open questions and the build order are in
  `PLAN.md`. Read it before changing anything. Keep it up to date when a decision is made.
- **Name:** Towers and Tunnels (chosen by the owner on 2026-11-29). Written with "and", not
  "&". Repository: https://github.com/bobbfwed/towers-and-tunnels. Published game:
  https://bobbfwed.github.io/towers-and-tunnels/ (GitHub Pages, from `main`).
- **The local folder still has its old placeholder name,** which borrows the name of another
  company's game. That name, its characters and its look must never appear in the game, the
  README, the page title, a commit message or any committed file (this one and `PLAN.md`
  included). The characters here are an original design.
- **The world is 3D:** low-poly and flat-shaded, seen from a tilted camera the player can move,
  zoom and turn. Underground is seen through a cutaway (a cross-section) and an overhead X-ray.
  Workers are 3D figures, not sprites. Directives are given as saved, named lists called
  "scrolls". All chosen by the owner; details in `PLAN.md`.
- **No permanent server.** One player hosts a session from his browser; the others join by room
  code. The published game is served as static files by GitHub Pages.
- **Phones matter.** The game must be fully playable on a phone (landscape, touch). It only has
  to run well on higher-end phones (the owner's decision). In-depth phone testing comes at a
  later stage, but nothing may be built in a way that rules phones out.
- **Performance comes first.** Hundreds of workers, constant terrain damage, phones. When a
  feature and the frame rate conflict, the frame rate wins and the feature gets simpler. A bit of
  jank and goofiness in physics and damage is welcome; slowness is not.

## Current stage
**Development is stopped** (the owner, 2026-12-06: "Initial testing proved it did not work as
well as I had hoped in my head"). The README says so at its top; 0.1.01 stays published. Do
not start work on the open points below unless the owner asks for it. What follows describes
where the work stood.

The first playable version (0.1.00, 2026-12-05) was played by the owner, who then changed the
game a good deal: `PLAN.md` section 2, "After the first play of 0.1", lists his points.
Release 0.1.01 carries the first part of them: a 256 map with a road network on which the
enemy has to be found, small supplies at home and rich places further out, hand weapons too
weak to win by, keep archers, free workers from the keep and a cap of 100, tile limits,
animations, an event log with a match record that replays (`tools/replay.mjs`).
- **The bot only defends in 0.1.01.** It was rewritten for the new game (`src/bots/bot.js`,
  small) and is to be completed: it must explore under the fog (through one module,
  `src/bots/view.js`), grow on rich places it found, and win by siege. Brief and state:
  `.claude/briefs/m9-bot.md`, `m9-bot-handover.md`.
- Also open from the owner's points: archers and arrows drawn at the keep, crowds drawn
  apart, the cutaway's ghost row, the rest of the sound effects
  (`.claude/briefs/m9-page2.md`, `m9-sound.md` and their hand-over notes).
- The contracts of the rules and the map as they are now: `.claude/briefs/m2-contract.md`,
  `m9-rules-contract.md`, `m9-map-contract.md`.
- After that: whole matches played again through the page, then network play with chat (0.2).
- `PLAN.md` has the build order and, in its "Status" table, how far it has got.
- Tools for checking by play: `tools/controls.mjs` (every control); `tools/plays/game.mjs`
  driven by `tools/drive.mjs` (`MODE=idle` works; the winning plan is to be rewritten for the
  new map and bot); `tools/botmatch.mjs` (whole matches without the page);
  `tools/replay.mjs <record.json>` (replays a match record saved from the page's menu and
  prints what every worker did and why: the way to reproduce a fault the owner reports).

## Stack and layout
- Plain JavaScript ES modules. No build step, no packages, no framework. The world is drawn
  with WebGL 2 by a small renderer of our own (no 3D library; `PLAN.md` 5.4 says why), the
  interface is plain DOM and CSS. Node 24 for tests and tools only.
- Folders (most do not exist yet; create them as the work reaches them):
  - `src/sim/` - the rules. Pure and deterministic: no DOM, no network, no clock, no
    `Math.random()`, and none of the `Math` functions that may differ between browsers (`sin`,
    `cos`, `pow`, `exp`, `log`...; use tables or plain arithmetic). All tuning numbers in
    `src/sim/constants.js`.
  - `src/net/` - host and client sessions and the transports that link browsers.
  - `src/render/` - WebGL drawing: ground meshes, models, markers, camera. Shaders are text
    inside its modules. It reads the simulation's state and never changes it. Models are made
    in code from boxes and wedges; there are no art files.
  - `src/ui/`, `src/main.js`, `index.html`, `src/style.css` - menus and interface.
    `src/bots/` - computer players.
  - `src/version.js` - the version (see "Versioning").
  - `test/` - tests. `tools/` - dev server, screenshot script, benchmarks.
  - `vendor/` - third-party files (PeerJS when the network code arrives). Never edit them. Each
    one must be listed at the end of `LICENSE.md` with its own licence.
  - `docs/` - documents that are published with the game.
  - `explore/` - mockups, sketches and throwaway screenshots. In `.gitignore`; never committed.
  - `.claude/` - briefs and end-of-task reports. In `.gitignore`.
- `LICENSE.md` - PolyForm Noncommercial License 1.0.0 with a "Required Notice" line crediting
  Brandon Nimon (the owner's choice: others may use and change the game for noncommercial
  purposes and must always credit him; he alone may sell it). Do not change the licence. Do not
  add third-party code or assets whose licence would stop the owner from selling the game.

## The earlier game, for reuse
`C:\Apps\No Receipt No Mercy` is the owner's earlier browser game, with the same stack. **Read
it freely; never write to it.** Network code, lobby, room codes, the relay (TURN) set-up, the
dev tools and the test approach can be copied from it and adapted. `PLAN.md`, "Reuse from the
earlier game", lists what is worth taking. Its relay credentials (`src/net/relay.js` there) are
the owner's and may be used here too.

## Commands
- Test: `node --test`
- Run locally: `node tools/serve.mjs`, then open `http://localhost:5173/` (modules do not load
  from a double-clicked file).
  Add `--lan` to let a phone on the same Wi-Fi open it; the server prints the address.
  Page options: `?seed=N`, `?size=512` (the stress map), `?debug=1` (statistics panel),
  `?workers=N` (workers in all, half per castle), `?dev=1` (a Blast toggle),
  `?view=cut` or `?view=xray`,
  `?known=all` (development: treat every cell as discovered), `?fog=0` (no fog of war),
  `?play=1` (skip the start screen; the checking tools use it), `?sound=0` (start muted). If `localhost:5173` shows
  something else, another program has that address: use `http://127.0.0.1:5173/`.
- Screenshot a page: `node tools/realshot.mjs <url> <out.png> [waitMs] [width] [height] [--touch] [--dpr=N] [--gpu] [--eval=<js>]`
  (drives headless Edge; prints "No page errors." or the errors). Phone, landscape:
  `... 844 390 --touch --dpr=2`. Without `--gpu` WebGL is drawn by a slow software stand-in:
  fine for pictures, useless for frame rates. The page exposes `window.__tt` (`ready`, `stats`,
  `setCamera`, `blastAt`, `runTicks`, `setView`, `setSlider`, `followDiggers`) for `--eval`. Do not start PowerShell with `-ExecutionPolicy Bypass`.
- Benchmarks: `node tools/perf/sim-bench.mjs` (the rules), `node tools/perf/mesh-bench.mjs`
  (building ground meshes), and the page `tools/bench.html?size=160&workers=200` (sizes 160
  or 512, workers up to 800), which also
  works from the published site so it can be run on a phone. Record results in `PLAN.md` 5.5.
- Check every control on the page with real input: serve on a spare port
  (`node tools/serve.mjs 5174`), then `node tools/controls.mjs` and `node tools/controls.mjs
  --touch` (prints PASS or FAIL per control). Run both after any change to the interface, and
  add a line to the tool for every new control.
- See the map as text: `node tools/mapview.mjs [--seed=N] [--shrink=2] [--slice=Y]`.
- Lint/format: none.

## Git
- This folder must stay under git control. There is one branch, `main`, which is development and
  production at once (one developer, the owner). No feature branches, no pull requests: commit
  straight to `main`.
- Commits are authored as `bobbfwed <bnimon@gmail.com>` (set in this repository's git config).
  The owner's work email must not appear in the history.
- **Commit after every round of changes**, with a clear message that says what changed for a
  reader who has not seen the work.
- **Never push or pull unless the owner asks for that specific push.** The owner manages pushes
  himself and will sometimes ask for one. The remote `origin` is
  https://github.com/bobbfwed/towers-and-tunnels. The game is to be served from `main` with
  GitHub Pages (the owner switches Pages on in the repository's settings).
- Never delete or rewrite history. Never move or delete a tag.

## Versioning
- The version lives in `src/version.js`: `VERSION` (for example '0.0'; changed only when the
  owner says so) and `RELEASE` (a counter shown with two digits: 0.0.07). `RELEASE` starts again
  at 0 when `VERSION` changes. The game starts at 0.0.01; the first playable version will be
  0.1.00.
- The first push was release 0.0.01. `RELEASE` goes up by one at most once per push to `main`, and only when
  the game's code changed since the last push (anything under `src/` or `vendor/`, `index.html`,
  `manifest.webmanifest`, `sw.js`).
  - Before a commit that changes game code, compare with the pushed copy:
    `git show origin/main:src/version.js`. If `RELEASE` here is the same as the pushed one, add
    one in that commit. If it is already one higher, leave it alone, however many commits follow.
    Never bump it more than once between two pushes.
  - Commits that change no game code (docs, tests, tools, `CLAUDE.md`, `PLAN.md`) never bump it.
  - Everything done between two pushes belongs to one release: the pushed `RELEASE` plus one.
    Comments, `PLAN.md` and commit messages name that number, not a number per commit.
  - Every commit message ends with that number in brackets, for example `(0.0.04)`. This includes
    commits that change no game code and commits made before the one that bumps `RELEASE`. If a
    push carries no game code, the version does not go up, and later commits keep the same number.
- Each published release gets a git tag, so any earlier version can be found and branched from.
  - Before the first commit of a piece of work, read the pushed `RELEASE` with
    `git show origin/main:src/version.js`. If `git tag -l v0.0.NN` prints nothing, tag the pushed
    commit: `git tag -a v0.0.NN origin/main -m "Release 0.0.NN"`. The tag name is `v` plus the
    version text the game shows.
  - Tags reach GitHub only when the owner pushes them (`git push --follow-tags`).

## Ownership and change scope
You are the long-term maintainer of this codebase, and its technical design is up to you. Game
direction and important decisions belong to the owner (the user): record them in `PLAN.md`
("Decisions"), and put anything undecided under "Open questions" with a recommendation instead of
deciding it silently.

## Danger zones (always ask first)
- `git push` and `git pull`.
- Deleting or rewriting git history; moving or deleting tags.
- Writing anything in `C:\Apps\No Receipt No Mercy`.

## Conventions
- Edit files with the editor tools, not PowerShell `Get-Content`/`Set-Content` (Windows
  PowerShell 5.1 corrupts non-ASCII characters and adds a byte-order mark).
- The simulation must stay deterministic: every player's browser runs the same simulation from
  the same commands and must reach the same state. Anything a player or a bot can do goes through
  one command function, validated on the host.
- Hot paths (terrain, workers, projectiles, drawing) use typed arrays and avoid creating objects
  every tick or frame. Measure before and after any change to them; keep the benchmark numbers in
  `PLAN.md`.
- Directives, materials, buildings, tools and weapons are data (tables), not scattered `if`s, so
  new ones can be added cheaply: the owner expects the lists to grow.
- New rules need a test in `test/`.
- Comments explain why, in plain words.

## TO-DO
- Go on in the build order of `PLAN.md` (see "Current stage").
- After any change to the interface, run a check of every control (keys, drags, taps, boxes,
  panels) against the running page. A control broken by a later change once reached the
  published site (the W A S D freeze of 0.0.02).
- Keep `README.md`'s "Status" true to what the published preview shows.
