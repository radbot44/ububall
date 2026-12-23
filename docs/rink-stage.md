# Rink stage — current design contract

The rink remains the common stage for Play, Ubu Mint, Collection and their menus. This document holds approved decisions, current implementation and invariants, **not** a running plan. The completed seven-phase plan, proposals and chronological log are preserved in [the implementation archive](archive/rink-stage-implementation-2026-11.md).

## Goal

The rink never leaves the screen. Play, Ubu Mint and Collection, and every menu inside them, are
different views of the same rink: it slides, resizes and rotates in plane, and buttons and panels
slide in and out around it, like moving through the menus of a video game. Whatever is on the ice
(demo, CPU match, online match, replay) keeps working through all of it.

## Implemented state

- Action buttons use flush cabinet keys. Major actions such as Start, Resume, Lock moves and Rematch sit in deeper sockets. The face and label descend together, exposing the surrounding panel above the key as its colored underside disappears. The hit area stays fixed. Settings and list entries share a surface with dividers. The current play or selection uses a small pointer and a change in fill. Keyboard focus remains independent of selection. Keep the slanted menu shapes and colored icons, with no colored stripe following a curved edge.

- An owned ubu’s **Ubu Stats** panel offers **Use as avatar** or **Remove avatar**. Collection marks the selected tile. In pack reveals, the name opens the same details and the artwork still dances. Account shows the current face, links to Collection and allows removal. The header uses the same face on every page.
- Avatars identify people in the Activity roster, challenges, online setup, match status row, player list, goal credits and results. Keep them out of lineup art, the rink, spectator views and replay files. Changing teams and changing avatars are independent.
- Online play keeps the current HUD layout. The score and live status row open the same player list. Keep the mobile row compact and reserve space for the reconnect banner and temporary team controls. Spectators see match totals and no planning controls.

All 7 phases (Phases 1–7) are built and complete.

Working now (`web/index.html`, `web/app.js`, `web/site-header.js`, `web/ububall-activity.js`,
`web/site.js`, `web/site.css`, `web/pack-scene.js`, `web/ubu-list.js`,
`web/ububall-presentation.js`, `web/ububall.js`, `web/ububall.css`, `web/effects.html`,
`web/effects.css`, `web/effects.js`, `shared/ubu-audio.js`):

- `.arena-layout` lives in the shared `.ball-page` shell across Play, Ubu Mint and Collection;
  `app.js` routes screen switches through `setUbuScreenTransition` (preserving Discord Activity
  launch query parameters when embedded) so `setShot(name)` (`home`, `lobby`, `rules`, `team`,
  `match`, `replay`, `mint`, `collection`) drives all three screens on one persistent rink stage.
- `#roster-dialog` is a plain docked `.team-sheet` `<section>` (not a `<dialog>`) that slides over
  the away half on wide screens and stacks below the landscape rink on phones, while `#roster-slots`
  (`.roster-slots`) lives permanently inside `.rink-stage` with `.formation-slot` cards over your
  kickoff positions (`Back`, `Top`, `Bottom` in 3v3), art at real size. With other team sizes or
  rinks every card still stands on its real kickoff spot; when cards would overlap, `fitSlots` sheds
  detail for all of them (compact, tight without slot labels, then art only). All legacy modal setup fallbacks (`canDock`,
  `sheetDocked`, `showModal`) and CSS half-rink `.formation` rules are removed.
- `.site-header` places slanted arcade tabs between the ububall logo and the account button.
  Portrait screens keep the logo and account at the top and dock `.site-nav` at the bottom.
  Compact setup hides navigation and keeps a wordmark above the rink or in the mode sheet.
- Phones (portrait and short/narrow landscape, standalone and Discord Activity) use stacked variants
  across every shot on the persistent stage. They cut between shots (`compactPhoneStage()`) except to and
  from Home, where the rink glides so the panels can follow it,
  preserving isolated portrait-play orientation (`match` and `replay`) and full touch aiming/overlay
  geometry.
- `web/effects.html` (`EFFECT_GROUPS` in `web/effects.js`) includes **`9. Stage & Mint`** covering
  `castTo` scatter & return, Choose Team `skateLineup` arrival & departure, and Ubu Mint spotlight
  reveal & scamper. **`10. Material Reveals`** previews all 32 card animations and sounds.
  Each material card replays its animation and sound when opened, including when revisiting
  a pack card or browsing the collection in Card view. Score callouts appear only on first
  discovery. Open
  `/effects?reveal=kintsugi` to compare placement on the body, eyes, irises, pupils and mouth.
  A single reveal runs for 920 ms, with each additional distinct supported finish starting
  160 ms later. Swiping never waits on an effect. Reduced motion shows the finished artwork.
- **`11. Material Trails`** has six mixed lineups. Open `/effects?trail=mixed` for Lava,
  Circuitry, Liquid, Kintsugi and Starfield. Use `/effects?trail=metallic&mode=mixed` for
  Metallic, Glossy, Iridescent, Crystalline and Pearlescent, or `/effects?trail=marble&mode=mixed`
  for Marble, Velvet, Frosted, Terrazzo and Crackle. Open `/effects?trail=holographic&mode=mixed`
  for Holographic, Woodgrain, Plush, Lacquered and Damascus, or `/effects?trail=opalescent&mode=mixed`
  for Opalescent, Satin, Leather, Denim and Carbon Fiber. Open `/effects?trail=hammered-metal&mode=mixed`
  for Hammered Metal, Granite, Sandstone, Obsidian, Bubbled and a Mosaic skater with
  Quartz pupils. Try `/effects?trail=liquid` for a solo
  run or `/effects?trail=liquid&mode=compare` for matching runs with the original particles
  and the new trail. Use `/effects?trail=liquid&mode=colors` to compare two palette colors
  on the same part with matching movement and trail shapes. The skaters use neutral stats
  in solo and comparison runs. Each trail takes a subtle tint from the part carrying its
  material. If that finish repeats, the tint uses the mean of those parts' RGB colors.
  `web/ububall-material-trails.js` draws the same short paths under players and the ball
  in WebGL and Canvas for all 32 finishes. Different finishes on one ubu share a path.
  Each six-segment section tapers two segments into each neighbour. Spin steers the
  overlapping ends in opposite directions. Compare the same three finishes with
  opposite spins at `/effects?trail=circuitry&mode=weave`.
  Trails fade over 420 ms. Brushes draw at 90% scale, with 80% opacity for trails
  and 85% for impact effects. Both dim further above five active material emitters.
  Reduced motion suppresses material trails and impact effects.

## Decisions (owner, 2026-11-11)

1. **Flat only.** The rink stays top-down. Camera moves are translate, scale and in-plane rotation
   (no 3D perspective tilt). Live rink rendering uses 2D top-down WebGL2 (`web/ububall-webgl.js` +
   `web/ububall-presentation.js`) with automatic Canvas 2D fallback (updated 2026-11-15).
2. **Ubu Mint is a lit stage** (updated 2026-11-12). The header and Mint title stay outside the
   rink. Entering Ubu Mint scatters all skaters off the rink (pausing the demo) as the ice goes
   dark with spotlights picking out each pack. Clicking a pack swipes the other packs away, glides
   the chosen pack and its spotlight to centre ice and opens it; the five ubus inside (three for a
   Bonus Pack or signup pack) appear silhouetted under spotlights, and the camera zooms to the first ubu
   to reveal its card with Prev/Next arrows (the active ubu shows its trading card while neighbours
   appear as ubus off to the side — silhouetted until seen, full colour once seen). Pressing Done
   zooms back out, scampers all the ubus away and fades the next packs into position. Clicking the
   Home screen's Signup bonus pack navigates to Ubu Mint and opens after the transition.
3. **Collection is a stretched portrait rink** (updated 2026-11-12). Opening it rotates the rink
   to portrait at about the same width as the Ubu Mint rink (`min(114rem, calc(100% - 3rem))` on
   desktop) and then grows it in height to hold the collection rows (minimum `3:5` portrait height);
   leaving shrinks it back to `3:5` first, then rotates back. Zone/centre lines and the centre-ice
   face-off circle + logo repeat at regular intervals down the ice as you scroll. The Collection
   header/actions and search/sort/filter toolbar sit outside above the top goal and stay sticky on
   scroll, while the ubu grid lives on the ice. Selecting an ubu scatters the other ubus away and
   grows the chosen ubu into an on-ice viewer panel with the full stats, card, token and sound
   views.
4. **Live games.** A CPU match can be left for the home screen and returned to, as now. An online
   match still cannot be left without the forfeit confirmation.
5. **Choose team.** The rink goes to game size. Your three ubus stand at their kickoff positions,
   each wrapped in a button that labels the position (Back, Top, Bottom) and works as the formation
   slots do now. Collection, search, filters and the game settings are a panel on the right, which
   covers the opponent's half; opponent ubus are hidden behind it. The ubus that were playing
   (demo or real) scatter away before yours arrive.
6. **Phones.** Agent's call; the site must work on phones. Phones may skip the camera moves, but not to and from Home (updated 2026-12-22).
7. **Discord Activity** stays level with the site, including working Mint and Collection. It uses
   the same stage with its own layout (lobby beside the rink, see AGENTS.md).
8. **Navigation** (owner, updated 2026-12-22). The header is a row of slanted moulded keys over the arena background. The current page's key is held down and lit from inside, with dark lettering. On wide windows the keys span the straight top of the home rink and keep that place on every screen. Only the plates slant. Portrait phones keep bottom navigation. Home and the Discord lobby show the wordmark in the header. Matches and replays hide the header and show the wordmark beside the score. The faint centre-ice mark stays in place.
9. **Scatter and lineup arrival** (confirmed 2026-11-12). Cast scatter flies each ubu and the ball straight out radially from centre ice with staggered spin (`castTo`); the Choose Team lineup skates in from the home goal into `.roster-slots` kickoff position cards (`Back`, `Top`, `Bottom`) over the real kickoff spots.
10. **Effects catalog** (confirmed 2026-11-12). Stage cast scatter/return, lineup skate-in/out and Ubu Mint spotlight/scamper choreography live in a 9th `EFFECT_GROUPS` section (`9. Stage & Mint`) in `web/effects.html`.
11. **Either side** (owner, 2026-12-09). The team being chosen stands on its own half: Saffron's on the left with the panel over the right half, Amethyst's on the right with the panel docked over the left half (`data-side` on `#roster-dialog` and `#roster-slots`; phones mirror the lineup cards). New match offers **Opponent** (CPU, or Friend on this device for hot-seat) and, against the CPU, **Play as** Saffron or Amethyst. Hot-seat chooses Saffron's team, then **Next: Amethyst's team**. During a hot-seat match a hand-over screen (`#handoff`) covers the rink and the controls between one player's locked plans and the next player's. Planning highlights use the planning side's colour (`--team-active`). Online, the invitee's lineup stands on the right. The mode step fits without scrolling down to a 650 px tall window (1080p at 125%, the Discord Activity): with room, each option row's label sits beside its buttons, and short screens get a smaller logo, tighter gaps and no intro line. The step centres safely, so an overflowing step scrolls from the logo. The CPU's choices (Play as, CPU level) and the hot-seat note share one space and the footer keeps its height, so choosing an opponent never moves the sheet.
12. **Tabletop** (owner, 2026-12-09). The match toolbar groups match tools on the left (menu, stats) and view tools on the right (orientation, tabletop, sidebars, fullscreen). In hot-seat, the tabletop button (`#btn-tabletop`, Tabler `picnic-table`, `ububall-tabletop`) turns the interface to face whoever plans, for a device lying flat between the players. The rink keeps its orientation; the orientation button instead picks where the players sit (`ububall-tabletop-seats`: at the goals or along the sides), which sets `body[data-tabletop-axis]` (`y` for the top and bottom edges, `x` for left and right). `applyTabletop` takes the scoreboard and dock out of the grid, gives both the taller one's thickness (`--tabletop-band`, also the rink area's margin on those two edges) and places them on the two edges turned to face the planner (`--tabletop-turn`: 0°, 180°, 90° or -90°), the dock on the planner's edge. The band thickness is measured once per layout (screen size, axis, team size) and reused when the facing flips, so the rink area is identical whichever way the bands face and the rink never moves. The scoreboard picks its layout from how the players see the screen, not from the viewport alone: `fitScorebug` sets `data-layout` to `stacked` (tools above the score, as on a portrait phone) when the players see a portrait screen and `row` otherwise, and the scoreboard is a size container whose text scales with its own width (`cqw`). It measures itself in layout coordinates (`boardBox`), which the bands' rotation does not change. The team columns (hidden for left and right seats), field banner, hand-over card, spin control, foul notes, first-turn prompt, dialogs and popovers turn in place by the same angle; the rink and its canvas never turn, so aiming input is unchanged. Pointer code that reads screen directions (knob drags, touch aim lift, two-finger spin, aim loupe placement) works in the planner's frame through `uiTurn()` and `turnPoint`. The facing changes only when a new planner starts, never mid-turn. The hot-seat hand-over (`#handoff`) blurs the whole screen except the scoreboard and its toolbar, which stay usable above it.

13. **Setup board** (updated 2026-12-22). Match opens one board with Saffron on the left and Amethyst on the right. Faceoff on desktop puts both lineups beside the live rink. On phones the sides become compact team controls above the rink, with rules below in portrait and beside it in landscape. The match size buttons change both sides at once. The size picker offers 1v1 to 8v8 and separate counts for uneven teams. A side with human players takes its bench first as it grows. A guest keeps the same ubus on a device (`ububall-guest-ubus`) until they use a **New guest team** from the team screen. A CPU side adds CPUs. A side can be You, Friend on this device or CPU. Mixed lets you assign players individually. The rink tokens and desktop rows offer the same player options including Off and, for human slots, the lineup editor. Each side with CPUs has a Brain and Brawn menu, both labelled on its button. A saved team is an ordered list of one to eight ubus: the You slots take from the top, the rest wait on the bench, and slots past the team's end keep their own ubus. One selected position drives Bench, Collection and Supers. Move or drag to trade positions. Done keeps the lineup for the match. Named teams only change on explicit save, including changes to order. The Your team panel on Home (Change team on phones) and Play with my ubus in Collection open My teams. Guests can only change supers, so theirs opens Guest team, with a sign-in button under the supers. The close button and Escape go back one step: from the lineup editor to the board, then from the board to Home. Use team sets the starters for Quick play. Save & use also saves the named roster with its ordered bench and supers. Use once applies the starters to the next Quick play in this session. On phones the starter strip expands to show the formation. Start begins at once with the ubus in the slots, going to the collection first only if a You slot has none. Each side keeps at least one ubu. Hot-seat requires a person on each side. With only CPUs, Start becomes Watch. Choose Standard or Pulse, then independently toggle Classic and Blitz. The rink and goal selectors show the effective automatic choices (Auto · Medium) or a pinned value. Custom opens its own editor with a draggable preview, presets, import, export and sharing. Custom stays on only for rules the board's own controls can't show; Edit rules and Use defaults then replace the rink and goal selectors. The board reopens on the rules last chosen there, whether or not a match started. Match and Tournament have separate entrances from Home and share the rules strip. Implemented in `web/ububall-board.js`.
14. **Online rooms** (owner, 2026-12-09). An invite room uses the same board: a row is an ubu a player brought, with the owner's name where You/CPU/Off sits, teammates' ubus shown and opponents' as silhouettes until kickoff. **Copy invite** (**Invite a friend** in Discord) sits in the board header. An empty side offers an invite. Phone team menus show the players. The close button leaves the room. Only the host can edit the rules. Custom stays local. In a match, teammates' lighter arrows, name tags and lock checks, and a small banner about drops, sit on the rink. The rules are in [Rooms](ububall-online.md#rooms).
15. **Tour** (owner, 2026-12-11). The Tour button is the last home action. The lesson card sits at the bottom of the rink while you read, or the top when the bottom would hide the play, and becomes a bar over the scoreboard while you watch or play; the bar carries its own copy of the Blitz clock. The card fades to 40% while you drag. Tour lessons on rules of their own read **Tour** on the scorebug. The first-turn guide sits near the top centre, moved to wherever it covers the fewest ubus, planned arrows and the ball. After its turn has played, it offers **Take the tour** or **Keep playing**, to anyone who hasn't begun the tour; starting it asks before ending the match. See [tutorial.md](tutorial.md).

16. **Lobby** (owner, 2026-12-16; mockups on the owner's design canvas, direction C, then revised: level rink, no action dock). Home is an arcade-style select screen. Decision 23 has the layout. Its panels are **Quick play** (**Resume match** with a match going, an **End** tab beside it), **Pulse**, **Match**, **Tournament**, **Online**, **Replays** and **Tour**, each in its own colour, with **Your team** beside them. The Online view keeps slanted bars beside its rink. The rink stays level. Each panel starts what it names in one click: Pulse opens New match with Pulse on, Match opens it as last set, Tournament opens its side of the board (or continues the tournament still going). Hovering or focusing a panel previews it on the rink. After a short dwell, Quick play uses the last CPU setup, Pulse uses one-second turns and Match uses the rink and rules its setup will open on. Leaving the panels returns to Quick play. All three share one demo. Changes take effect during planning or at the next planning phase. The rink resizes around the play and extra skaters glide in or out without collisions. Tournament pauses the demo and scatters the cast for the bracket. Its hover preview draws miniature faces with their original shapes and colours. Opening setup loads the full artwork. Browser Back from local setup returns home, for both Match and Tournament. Online shows connections, Replays rewinds a short history of poses (a sample shot before the first launch) and Tour shows a drag to aim. These previews pause the demo too. With a match in progress the rink identifies a paused match or a live session, including spectating, and clicking it rejoins instead. An Online bar's slant is drawn by its backing, so the bar itself never skews. On the board, the **Standard | Pulse** switch drives the Pulse checkbox. Classic, Blitz and Custom still mix in. A static dot marks the Ubu Mint tab while a Bonus Pack is waiting. More holds Settings and How to play (the pause menu's panes, without a match around them), then Designer and Voice Demo, then the legal pages. The Discord Activity's lobby shot is unchanged.

17. **Home demo** (2026-12-20). Paused and live match labels stay visible. The lobby hand retires on this device after the first-turn guide is completed or skipped, or after a played match with recorded turns. The arrows, first-turn guide and tour demonstrations still work.

18. **Live HUD**. Open ice is the default on desktop. The Bench button restores both team columns and remembers the choice on the device. Compact puts the active planner’s ubus next to the controls. Phones in landscape use the preferred side for the dock. The other portraits show public charge and stats. Only the planner’s own draft moves appear in the dock. An unpowered skater coasts even if a super is armed. The dock keeps its size while the turn plays. Angle, power and spin knobs show their exact values underneath. Drag anywhere on a knob or its value to adjust it, use the keyboard or wheel, or tap for precise steps. Undo (Ctrl/Cmd+Z) reverses a single adjustment, including an entire drag. Reset clears one skater. Undo history is local to one planner and one turn and is never recorded. See `web/ububall-hud.css`.
19. **Pause menu**. Timeout puts the score, Resume and navigation beside team stats on desktop. Quick pause opens with thumb controls in portrait. Landscape phones put the navigation on the preferred dock side. The local clock and replay stop, and Resume preserves the current draft. Live rooms keep playing with the turn clock visible. Match options distinguish returning home with a local match saved from ending it, and show a single online exit reflecting the room’s handoff or forfeit rules. Controls includes How to play for the current input device and match rules. Display previews moves and trails. More opens the same panes as Settings, with Done in place of Resume. Mute restores both previous volume levels when switched off. See `web/ububall-pause.js` and `web/ububall-pause.css`.
20. **Match stats**. The chart button opens the box score directly. Pause also offers the game log. The score, turn and clock stay visible above the tabs. Quick stats stacks the preview above the feed in portrait. Desktop Split view and Rink first in landscape put them side by side. The header and controls face the active tabletop player. Box score rows sort within each team and expand to show the remaining stats. View plays filters the in-game log by participation. Key plays shows goals, saves, posts and cards, newest first. The score timeline isolates the sequence that produced each score. Watch play runs the recorded match through completed turns on the real rink (decision 21). Overview is a map drawn from recorded body tracks. Overview has separate trail settings. Live rooms keep counting down and refresh on completed turns. Closing stats returns to the originating screen. See `web/ububall-analysis.js` and `web/ububall-analysis.css`.
21. **Results boards** (2026-12-21). The match wrap-up and the Replays dialog share one board with a fixed height that every view fits. A view has at most one scrolling part (moment list, key plays or box score). Its actions sit in `.result-tools`, outside that part, so they are always visible. A moment, or a play in the game log, runs on the real rink: `createMomentPlayer` in `ububall-theater.js` runs the recorded match in its own isolated session, drawn by the match presenter. Never add a second, simplified rink renderer for previews.

22. **Super info, win sign-in and .ubu files** (owner, 2026-12-22). On the touch docks the whole super tile explains the super: tap it while it charges, or hold it once it can be armed (`data-hold-tip`). A guest's first win on a device offers sign-in for the Bonus Pack once, on the results board, and can be dismissed (`ububall-win-signin`). **Open .ubu file** is in More; the Collection header shows its own button only once the player has ubus.

## Invariants

- Physics, match rules, recordings, replay files and the online protocol do not change. Scatter,
  arrival, lighting and camera moves are presentation only and never touch simulation bodies.
- The rink accepts aiming input only when the camera is at rest in a playable shot. Aiming, the
  spin control, the first-turn guide and foul boxes all measure the rink's on-screen box
  (`measureField`, `stagePoint` in `web/ububall.js`); re-measure when a move ends.
- Video export, share cards and the stats map draw through their own view (`fieldView` swap,
  `view.field`) and must stay independent of the on-screen camera.
- AGENTS.md still applies: custom game UI only, overlays never push content, four choices per row
  (ubu grids exempt), plain JavaScript, no new dependency. New visual effects are added to
  `web/effects.html` and `EFFECT_GROUPS`.
- Prerelease: replace the old layouts outright. No compatibility paths or duplicate old/new menus.

23. **Home panels** (owner, 2026-12-22). Home is one interlocking board that never scrolls, except on screens too short for its smallest size. It keeps its widescreen shape: squarer windows centre it under the header, which stays put, rather than stretching the bottom row. The rink is the centrepiece and is itself the Quick play button. The menu is cut to fit around its rounded outline and goals with an even gap: **Match** (with a small **Quick play** key set into it) and **Pulse** on the left, **Tournament** and **Replays** on the right, and **Your team**, **Tour** and **Online** along the bottom. No tips, scoreboard or headline sit on this layout.
    - The cuts follow the rink on show (owner, 2026-12-23): its proportions, corner radius, and each goal's width, depth and position, custom rinks included. `showRink()` in `web/ububall-home.js` recuts the board when that rink changes. Names shrink before a wide goal can reach them. Under a long, thin rink **Your team**, **Tour** and **Online** rise to the ice. When a preview changes the rink, the panels are recut on every frame of the rink's own change, so the two move as one; with reduced motion both switch at once. The menu's outer edges never move, whatever the rink: only the cuts inside them do. A tall or round rink is followed as exactly as a wide one, and **Tour** cradles the foot of a narrow rink.
    - Phones held sideways and small windows use the same board under the site's own header. Upright screens put the rink on top and the panels in two columns under it: **Match** and **Online** on the left, **Pulse**, **Tournament** and **Replays** on the right, then **Your team** and **Tour**. Names there share one tilt. Panels stay clear of notches, and the board measures itself again when a phone turned during a match comes back to Home.
    - Each panel is one solid moulded key: a face, a rounded shoulder and a wall straight down the screen, all lit from the upper left by the same rule. No bright outlines. Newsprint dots run dark toward the emblem and bright toward the label, and never touch.
    - Names are white with a black outline, and the whole outlined shape is extruded down and to the right in solid black: no soft shadow. Each leans with its panel's edge. Only Match and Pulse carry a subtitle, plus Tournament while one is in progress; the other descriptions stay for screen readers.
    - **Your team** is a single button. It opens the team dialog, or the signup Bonus Pack while that waits.
    - Hovering or focusing a panel previews it on the rink. The others stay as they are. A ring of bright dots runs out from the pointer, the panel's dots keep swelling behind it and its emblem tips up, while the name jumps onto a deeper block. Reduced motion gets the lifted look without the movement. The rink and Quick play light the rink's edge in orange. Pressing sinks the face into its wall.
    - Changing pages (owner, 2026-12-22): the panels ride the rink's camera move. They slide straight out from the rink's centre as the whole board spins, and come back the same way, so they never cross each other. `camera()` hands its move to `ububallHome.turn()`; `data-panels` on the body marks a trip under way. Reduced motion skips it. Where the rink cuts, as in Collection on a phone, the panels fly on their own.
    - A match in progress puts its score and **Match paused** on the ice, with **Click or tap to rejoin** and a red **End** key at its foot.
    - `web/ububall-home.js` works the outlines out from the window size and paints them; `web/ububall-home.css` places everything. The outline is always a standard rink's, and other rink sizes are scaled to fill it. The Discord Activity keeps its lobby.
24. **Moulded surfaces** (owner, 2026-12-22). The reasoning is in [design.md](design.md). Home's 3D look covers the rest of the game. Light comes from the upper left, the face rolls over a soft shoulder into a solid wall below, and newsprint dots grow toward opposite corners. No outlines, no soft shadows around a surface, and no underlined tabs.
    - The material is in `web/site.css`: `--bevel` and `--panel-shadow` draw a small or thick wall inside a box, `--well` sinks one, and `--print` and `--print-slate` are the dots for bright and dark faces. `scripts/halftone.cjs` draws the dots. A plate that CSS slants uses the print drawn for its angle (`halftone-slate-14.svg`), so its dots stay upright. `halftone-page.svg` is the faint print behind every page.
    - `web/ububall-moulded.css` sorts surfaces into slabs (dialogs, sheets, boards), blocks (rows, selects, cards), wells (tracks, fields) and the lit cap that marks the current tab or choice. New surfaces join a list there. Keys that travel when pressed are in `web/ububall-arcade.css`.
    - Pictures use it too: share images, replay cards, the exported video's scorebug and end card, the pack code card and the link preview. `web/ububall-mould.js` draws the material on a canvas for them and for Home's panels. Goal calls are lettering on a team-colour plate, and the flash after a goal is a wave of dots. The link previews (`ububall-social.png`, `ububall-invite.png`) are a real screenshot of a match with the logo and title panels over it; never draw a rink or ubus for it. QR codes stay plain black on white.
    - Icon keys and long lists stay plain. Ubu tiles keep their rarity's tint and glow.

## Current implementation

- `web/app.js` shows one of three `<main data-screen>` blocks by path. The rink exists only inside
  the Play block (`.arena-layout > .stadium > .rink-stage > .rink-wrap > #rink`).
- `fitStadium()` in `web/ububall.js` sizes the rink; `body[data-shot]` switches between the `home`,
  `rules`, `team`, `match` and `replay` layouts in `web/ububall.css` via `setShot(name)`. Portrait
  play is a CSS `rotate(-90deg)` on `.rink-wrap`.
- On wide desktop screens, `#roster-dialog` docks over the away half in `rules` and `team` shots
  with `.formation.on-ice`; on phones and in the Discord Activity it remains a modal with the CSS
  `.formation` drawing until phases 5–7.
- The demo (`startDemo`/`stopDemo`) runs only on `/` in `home` when no match is in progress and is
  disposed on other screens. `theater` is the replay viewer's session.
- Mint packs are DOM buttons with their own canvases (`web/pack-scene.js`); Collection is the
  `#ubus` grid from `web/ubu-list.js` and `web/site.js`, loaded lazily.


## Historical context

Completed phases, superseded proposals, and the implementation log: [November 2026 rink-stage archive](archive/rink-stage-implementation-2026-11.md). The archive is not a source of active instructions.
