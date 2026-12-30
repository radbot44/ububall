# Rink stage — current design contract

The rink remains the common stage for Play, Ubu Mint, Collection and their menus. The [Arcade](arcade.md) table sits one screen to its right. This document holds approved decisions, current implementation and invariants, **not** a running plan. The completed seven-phase plan, proposals and chronological log are preserved in [the implementation archive](archive/rink-stage-implementation-2026-11.md).

## Goal

Play, Ubu Mint and Collection, and the menus inside them, are different views of the same rink: it
slides, resizes and rotates in plane, and pieces slide in and out around it, like moving through the
menus of a video game. Whatever is on the ice (demo, CPU match, online match, replay) keeps working
through all of it. A page whose job isn't on the ice, such as a result or the box score, covers the
rink while it is open (decision 26), and the rink is still there when it closes.

## Implemented state

- A key is one solid block: a face on a wall, in its own colour. Pressing it sinks the face and its label into the wall together, and the hit area stays fixed. Settings and long lists are plain rows. Keyboard focus is independent of selection. Keep the slanted menu shapes and colored icons, with no colored stripe following a curved edge.
- An ubu you own has **Use as avatar** or **Remove avatar** under its card in Collection, which marks the selected tile. In pack reveals the artwork still dances. Account shows the current face, links to Collection and allows removal. The header uses the same face on every page.
- Avatars identify people in the Activity roster, challenges, rooms, the player list and results. Keep them out of lineup art, the rink, spectator views and replay files. Changing teams and changing avatars are independent.
- Online matches use the same HUD as any other. Pressing the score opens the player list, and a tick on a team's name means everyone on it has locked in. The reconnect banner sits on the ice. Spectators see match totals and no planning controls.

Working now:

- `.arena-layout` lives in the shared `.ball-page` shell across Play, Ubu Mint, Collection and Arcade;
  `app.js` routes screen switches through `setUbuScreenTransition` (preserving Discord Activity
  launch query parameters when embedded) so `setShot(name)` (`home`, `lobby`, `rules`, `team`,
  `match`, `replay`, `tour`, `arcade`, `mint`, `collection`) drives all four screens on one persistent rink stage.
- Opening Arcade waits for the table assets, then uses the rink camera's 520 ms move. The camera pulls back by 10% halfway across. The rink and its panels travel left together while the Arcade board enters from the right with its controls following. Mint takes its pack and lights with it. Collection keeps the shelf against the half-rink and its preview in place on the ice. Choosing a game flips the table to the wooden Go board, slate Checkers board or green and ivory Chess board. Arcade uses the shared panel renderer for the rim, controls and seats. The keys and the other player's speech bubble travel with the table. Leaving Arcade reverses the move directly into the selected view. The header stays put. A mid-move reversal starts at the current position. Direct loads and reduced motion show the destination immediately.
- `#roster-dialog` is a plain `<section>` with the pieces of the setup and team boards (decisions 13
  and 5), while `#roster-slots` lives permanently inside `.rink-stage` with `.formation-slot` cards
  over your kickoff positions, art at real size. With any team size or rink every card stands on its
  real kickoff spot; when cards would overlap, `fitSlots` sheds detail for all of them.
- `.site-header` places slanted arcade tabs between the ububall logo and the account button.
  Portrait screens keep the logo and account at the top and dock `.site-nav` at the bottom.
  On phones a play menu or Team has the whole window under the wordmark.
- Phones have an upright and a sideways arrangement of every page, standalone and in the Discord
  Activity. The camera moves there as it does on a desktop, turning the rink on end where a page
  stands it up (`match` and `replay` as the player chose, the tour's map and Ubu Mint when the phone is upright).
- `web/effects.html` (`EFFECT_GROUPS` in `web/effects.js`) includes **`9. Stage & Mint`** covering
  `castTo` scatter & return, the team's `skateLineup` arrival & departure, Pause's frost, and Ubu Mint's
  lights, reveal & scamper. **`10. Material Reveals`** previews all 32 card animations and sounds.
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
2. **Ubu Mint is a lit stage** (updated 2026-12-24). It is centre ice from close up, in the dark, with a
   light on each thing there is to look at. Entering scatters all skaters off the rink and pauses the
   demo. The dark is printed: its dots grow away from each pool of light until they have all of it. What
   you came for is as big as the page allows.
   - Waiting Bonus Packs are a pile, so three packs look like three. Regular packs stand side by side and
     you press the one you want. The ubus of an open pack are silhouettes under lights of their own, and
     the camera goes in on one at a time, with its light, to show its card. **Done** scampers them away
     and brings the next packs.
   - The selected wrapper opens by touch or mouse after the pack has been saved. It reaches its play size on the way
     to center ice. Hovering and pressing leave the toy in place so a stationary finger or mouse stays on the same spot.
     Each wrapper responds to its own gesture.
     Press the orange key to animate one step or hold it to keep going. The wrapper stays playable when the key changes to **Reveal**.
     **Fidget mode** starts off. Normally the pack reveals after 900 ms without contact once ready.
     Switch it on to keep playing until you press **Reveal**. Mint and both practice tabs share the preference on this device.
     Tightening a capsule can close it again. Reduced motion in Mint goes straight to the reveal.
     `web/pack-toys.js` runs the disposable wrapper simulation. `shared/audio/pack-foley.js` synthesizes each contact
     from the material and motion. Shell size sets its pitch, closing speed controls the knock and sideways motion adds a scrape.
     Sound and native impacts respect audio and Haptics separately.
     The same wrappers can be tried with sample colors and no issuance at `/packs.html`.
     In reduced-motion practice, each press shows a settled pose without the intervening animation.
     The alloy button draws out the colors in turn. Cookie halves and the gift lid use their rotated
     outlines at the edges of the play area. The booster folds its print from the lower seal upward.
     Pull down to smooth it until the last fold pops the top seal. Each ubu can be caught and thrown
     as it clears the opening. The idle timer starts once all are out. **Reveal** gathers the loose
     ubus from their current positions into the fan.
     The Bonus Pack tears straight across the top from either serrated side. The strip folds back as you pull
     and keeps its creases when you let go. Finishing the tear frees all three ubus. Flick them around or
     drag the loose foil until **Reveal** gathers the ubus, just as it does for the booster.
     The **Prototypes** tab on that page has 18 wrappers from `web/pack-lab/`.
     The two tabs remember their own wrapper while the page is open. The Mint deals 16 of these
     alongside the eight original regular wrappers. Zipper pouch and Ball of yarn stay in practice.
     Each wrapper uses the five background hints from its offer, or five sample colors in practice.
     Wrapper illustrations travel with their material, including loose lids, torn pieces and rolling gumballs.
     Flicking across the magnetic tin lid near the rim gives it more spin than a flick near the center.
     The lid keeps its orientation when caught or snapped back onto the tin.
     Press the spring tube lid or pull it sideways to pop it open. The coil bends as the lid clears
     the rim, even during a diagonal pull. Let go to bounce it back or press straight down to launch it.
     The cellophane print rolls around the curved candy, then lies flat as the wrapper opens.
     Ice and chocolate use the egg’s polygon contacts. Drag a cube to knock others loose as it melts.
     Drag to push chocolate squares, tap loose pieces to split them
     or hold a loose piece until it lifts to stack it on another.
     The skaters and Super illustrations are decoration. Only the colors come from the pack hints.
     Each sticker sheet draws seven designs without repeats from the Super catalog, the puck, the logo
     and five ubu faces. Keep that draw with the palette until **Again** deals a new sheet.
     Peeling a lower sticker lifts the stickers above it in order when each overlaps by at least
     one sixth of a sticker's diameter. A short tug returns the stack to its starting position.
     Practice uses its own five-color Faceoff print for the booster. Edition artwork stays under the designer's control.
     **Again** picks five distinct background colors from the ubu palette for the selected practice wrapper.
     Keep its thumbnail and sample reveal in sync, including when switching tabs. The Bonus Pack shows
     the first three colors at reveal, matching its three slots.
     Freeing the fifth frozen puck pulls the Mint camera back to show the whole Standard rink.
     The wrapper draws only its five pucks over the shared ice. The camera fits both goals and gives the
     pucks and their pointer target the same frame. Charge moves to the rims so the boards stay clear.
     Only standalone Pack practice draws its own surface. It shows the whole rink immediately with reduced
     motion. Both use the game's board collisions and leave the player's match alone.
     On the scratch-off ticket, rub the puck back and forth to lift silver over all five embossed faces.
     Each circle on the stub tracks one face. With Fidget mode on, you can keep scratching or push
     the shavings into piles after the fifth circle fills.
   - One orange key runs the whole opening and always says what is next: **Open**, the wrapper action (like **Crack it**), **Reveal**, **Next**,
     **Done**, **Continue** for a pack left partway, or **Try again**. `syncMintStage()` in `web/site.js`
     is the one place that decides what is on show and what that key does.
   - The open pack's faces stand in a row, black until seen, and each goes to its ubu. With no pack open
     they are the last pack's. A charged pack turns the lights out and lights the ice itself. Packs from a
     code open on the same stage.
   - Pressing the signup Bonus Pack on Home goes to Ubu Mint and opens it after the transition.
   - `web/ububall-mint.js` says where things stand on a wide page, a phone on its side and an upright one,
     and runs the lights and the camera.
3. **Collection is half a rink** (updated 2026-12-24). The ubu you picked is on one half of the ice, as its
   card, stats, token or sounds; the four are keys under the ice, or beside it on an upright screen. Past
   the centre line is a shelf of the rest, cut around the centre circle, with search, sort and filter over
   it. The main thing to do is at its foot: **Play with my ubus**, or **Open packs** or **Sign in** when
   there are none. **Look closer** shows the ubu by itself.
4. **Live games.** A CPU match can be left for the home screen and returned to, as now. An online
   match still cannot be left without the forfeit confirmation.
5. **Your team** (updated 2026-12-24). Your ubus stand at their kickoff positions on your half of the ice,
   each in a button for that position, and the ubus that were playing (demo or real) scatter away before
   yours arrive. Past the centre line is a shelf of who else could play, under three tabs: **Collection**,
   **Bench** and **Supers**. The position you picked on the ice is the one all three change. Move or drag
   to trade positions. Under the ice are the team's name, which opens the saved teams, the number of
   starters and **Random**. The main key is at the foot of the shelf.
   - A saved team is an ordered list of one to eight ubus: the You slots take from the top, the rest wait on
     the bench, and slots past the team's end keep their own ubus. **Done** keeps the lineup for the match.
     Named teams only change on explicit save, including changes to order.
   - The team panel on Home and **Play with my ubus** in Collection open My teams. **Use team** sets the
     starters for Quick play. **Save & use** also saves the named roster with its ordered bench and supers.
     **Use once** applies the starters to the next Quick play in this session.
   - The shelf names the player and slot a pick would replace. **VS** changes the prompt and opens a comparison when you pick another ubu. On short screens **More stats** scrolls the numbers while both players and the actions stay in place.
   - Guests can only change supers. They keep the same ubus on a device (`ububall-guest-ubus`) until they
     press **New team**, and the shelf has a sign-in key.
6. **Phones.** Agent's call; the site must work on phones, upright and sideways. The camera moves there too (updated 2026-12-24).
7. **Discord Activity** stays level with the site, including working Mint and Collection. It uses
   the same stage and the same pages, with its own lobby. In a wide window the lobby is a panel as tall as
   the page, beside the rink with your team under it. All of it fits, and only the list of players scrolls.
   Upright they are one column. `web/ububall-lobby.css` has the layout.
8. **Navigation** (owner, updated 2026-12-22). The header is a row of slanted moulded keys over the arena background. The current page's key is held down and lit from inside, with dark lettering. On wide windows the keys span the straight top of the home rink and keep that place on every screen. Only the plates slant. Portrait phones keep bottom navigation. Home and the Discord lobby show the wordmark in the header. Matches and replays hide the header and show the wordmark beside the score. The faint centre-ice mark stays in place.
9. **Scatter and lineup arrival** (confirmed 2026-11-12). Cast scatter flies each ubu and the ball straight out radially from centre ice with staggered spin (`castTo`); the team's lineup skates in from its goal into the `.roster-slots` position cards over the real kickoff spots.
10. **Effects catalog** (confirmed 2026-11-12). Stage cast scatter/return, lineup skate-in/out, Pause's frost and Ubu Mint's lights and scamper live in a 9th `EFFECT_GROUPS` section (`9. Stage & Mint`) in `web/effects.html`.
11. **Either side** (owner, 2026-12-09). Saffron is on the left and Amethyst on the right. The team being chosen stands on its own half, with the shelf past the centre line (`data-side` on `#roster-dialog` and `#roster-slots`). In hot-seat, **Next** goes from one player's team to the other's. Between one player's locked plans and the next player's, a full-screen title card in the next team's colour covers everything (`#handoff`, decision 26). Planning highlights use the planning side's colour (`--team-active`). Online, the invitee's lineup stands on the right. Choosing an opponent never moves the board: a panel keeps its place and only its keys change.
12. **Tabletop** (owner, 2026-12-09; updated 2026-12-24). In hot-seat, **Tabletop** in Settings (`ububall-tabletop`) turns the interface to face whoever plans, for a device lying flat between the players. The rink keeps its orientation; **Seats** picks where the players sit (`ububall-tabletop-seats`: at the goals or along the sides), which sets `body[data-tabletop-axis]` (`y` for the top and bottom edges, `x` for left and right). `applyTabletop` takes the scoreboard and dock out of the grid, gives both the taller one's thickness (`--tabletop-band`, also the rink area's margin on those two edges) and places them on the two edges turned to face the planner (`--tabletop-turn`: 0°, 180°, 90° or -90°), the dock on the planner's edge. The band thickness is measured once per layout (screen size, axis, team size) and reused when the facing flips, so the rink area is identical whichever way the bands face and the rink never moves. The score and the bar pick their arrangement from how the players see the screen, not from the viewport alone: `ububall-hud.js` measures along the planner's edge and sets `.stadium[data-bar]` to `row` or `stack`. Event tabs measure the score in layout coordinates, which the bands' rotation does not change. The team columns (hidden for left and right seats), field banner, title card, spin control, foul notes, first-turn prompt, dialogs and popovers turn in place by the same angle; the rink and its canvas never turn, so aiming input is unchanged. Pointer code that reads screen directions (knob drags, two-finger spin, aim loupe placement) works in the planner's frame through `uiTurn()` and `turnPoint`. The facing changes only when a new planner starts, never mid-turn.
13. **Setup board** (updated 2026-12-24). Match and Pulse, a tournament, an invite room and a 1v1's rules share one board cut around the rink (decision 25). Everything is on show at once, with nothing to scroll.
    - Each side of the ice has its team's panel. A side can be You, Friend on this device or CPU, and **Mixed** lets you assign players one by one. A side with CPUs has Brain and Brawn on its panel. The tokens on the rink offer the same player options, including Off and, for human slots, the team board. A tournament has its field on the left and your teams on the right.
    - Under the ice are the size, what it is played to, the rink, the rules that mix in and **Start**. − and + change both sides at once, and pressing the size offers 1v1 to 8v8 and separate counts for uneven teams. A side with human players takes its bench first as it grows, and a CPU side adds CPUs. Each side keeps at least one ubu. Pulse, Blitz and Classic are switches that mix freely. The goal and rink pieces show the effective automatic choice or a pinned value.
    - **Custom** opens the blueprint (decision 26). It stays on only for rules the board's own controls can't show; **Edit rules** and **Use defaults** then replace the goal and rink pieces.
    - **Start** begins at once with the ubus in the slots, going to the team board first only if a You slot has none. Hot-seat requires a person on each side. With only CPUs, Start becomes **Watch**. The board reopens on the rules last chosen there, whether or not a match started.
    - The close key and Escape go back one step: from the team board to this one, then to Home. Implemented in `web/ububall-board.js`.
14. **Online rooms** (owner, 2026-12-09). An invite room uses the same board: a row is an ubu a player brought, with the owner's name where You/CPU/Off sits, teammates' ubus shown and opponents' as silhouettes until kickoff. A side you aren't on has **Invite** (**Invite a friend** in Discord) at the foot of its panel, and its open places seat you there. The close button leaves the room. Only the host can edit the rules. Custom stays local. In a match, teammates' lighter arrows, name tags and lock checks, and a small banner about drops, sit on the rink. The rules are in [Rooms](ububall-online.md#rooms).
15. **Tour** (owner, 2026-12-11; updated 2026-12-24). The tour is a map across the ice, with a stop for each chapter on a path from your goal to theirs. A lesson is something your ubu says, in a speech bubble beside it. While you watch or play, the bubble folds into a strip in the top bar, which carries its own copy of the Blitz clock. On phones the words are at the foot of the screen with the controls out of the way, and the rink slides so the ubu stays in view. In a window too low for a stop's bubble to stand over the path, the map moves to the left and the bubble stands beside it. A stop's name goes under it, or where another stop is in the way, over or beside it. Tour lessons on rules of their own read **Tour** on the scorebug. The first-turn guide sits near the top centre, moved to wherever it covers the fewest ubus, planned arrows and the ball. After its turn has played, it offers **Take the tour** or **Keep playing**, to anyone who hasn't begun the tour; starting it asks before ending the match. See [tutorial.md](tutorial.md).

16. **Lobby** (owner, 2026-12-16; Online updated 2026-12-24). Home is an arcade-style select screen. Decision 23 has the layout. Its panels are **Quick play** (**Resume match** with a match going, an **End** tab beside it), **Pulse**, **Match**, **Tournament**, **Online**, **Replays** and **Tour**, each in its own colour, with **Your team** beside them. **Online** opens a board of its own: you on the left of the ice, whoever you play on the right, and **Host a room** and **Find a 1v1** under it. While it looks for someone those become **Cancel** and **Play the CPU**. The rink stays level. Each panel starts what it names in one click: Pulse opens New match with Pulse on, Match opens it as last set, Tournament opens its side of the board (or continues the tournament still going). Hovering or focusing a panel previews it on the rink. After a short dwell, Quick play uses the last CPU setup, Pulse uses one-second turns and Match uses the rink and rules its setup will open on. Leaving the panels returns to Quick play. All three share one demo. Changes take effect during planning or at the next planning phase. The rink resizes around the play and extra skaters glide in or out without collisions. Tournament pauses the demo and scatters the cast for the bracket. Its hover preview draws miniature faces with their original shapes and colours. Opening setup loads the full artwork. Browser Back from local setup returns home, for both Match and Tournament. Online shows connections, Replays rewinds a short history of poses (a sample shot before the first launch) and Tour shows a drag to aim. These previews pause the demo too. With a match in progress the rink identifies a paused match or a live session, including spectating, and clicking it rejoins instead. A static dot marks the Ubu Mint tab while a Bonus Pack is waiting. More holds Settings and How to play (the sheets Pause opens, without a match around them), then Open .ubu file, Designer and Voice Demo under **Tools**, and the legal pages. Both tools keep a way back to Play and a shortcut to the character preview or playback controls. The Discord Activity's lobby shot is unchanged.

17. **Home demo** (2026-12-20). Paused and live match labels stay visible. The lobby hand retires on this device after the first-turn guide is completed or skipped, or after a played match with recorded turns. The arrows, first-turn guide and tour demonstrations still work.

18. **Live HUD** (updated 2026-12-24). The score is two plates in the teams' colours that meet over the middle of the rink. The bar under the rink has your ubus, Guard, the aim, power and spin knobs, Undo and Reset, the super and **Launch**, all in one unit (`--m`), so they keep their proportions at any size.
    - `web/ububall-hud.js` picks the arrangement: one line on a desktop, two on an upright phone, or down one side of a sideways phone, on the side the player prefers. **On phones the bar is a plain dock in straight rows, not cut around the rink (owner, 2026-12-24).** What you use every turn stays where you expect it.
    - The turn stands beside the score, or under it on a phone. Whose plan it is and what is left of the match go under the turn in small letters. A long name is cut short before anything touches, and every ubu on the other side stays in view.
    - When aiming by touch, the stroke starts where the finger lands on the ubu. Drag follows the stroke and Pull sends it the opposite way. Mouse aim still starts from the centre of the ubu. Grabbing an arrow tip adjusts its existing aim.
    - During the local launch count-in the opposing arrows appear at full length on the second beat. The final replay keeps the scoring play in view until the results poster announces the winner. The replay prompt stays clear of the dock and the lower net on an upright phone.
    - With only CPUs playing, the bar has both teams' ubus and the way out between them. On a phone each team has half the width and the ways out go underneath. Faces get smaller before any are out of view.
    - Open ice is the default on desktop. **Layout** in Settings stands both teams' ubus beside the rink and is remembered on the device. The other portraits show public charge and stats, and only the planner's own draft moves appear in the bar.
    - An unpowered skater coasts even if a super is armed. The bar keeps its size while the turn plays. The knobs show their exact values underneath: drag anywhere on a knob or its value to adjust it, use the keyboard or wheel, or tap for precise steps. Undo (Ctrl/Cmd+Z) reverses a single adjustment, including an entire drag. Reset clears one skater. Undo history is local to one planner and one turn and is never recorded.
19. **Pause** (updated 2026-12-24). The match stops where it is, the rink moves aside and a list of big words runs in beside it: **Resume**, **Stats**, **Settings**, **How to play** and **Leave**, and **Lobby** in Discord. The local clock stops, and Resume preserves the current draft. Live rooms keep playing with the turn clock in the list's heading. In tabletop the list turns to face whoever paused, the rink stays where it is and only the other player's controls make way.
    - **Leave** lists the ways out when there are several: **Back to home** keeps a local match to come back to, **New match** and **End match** don't. An online match has a single way out, named for the room's handoff or forfeit rules.
    - Settings and How to play are sheets that stand on the other side of the rink. More opens the same two. How to play is written for the current input device and match rules. Touch help distinguishes sliding a second finger horizontally for spin from holding it for finer knob control. Settings is plain rows on purpose.
    - Mute is always on the list's page and restores both previous volume levels when switched off. A replay has no pause menu: its close key, Escape and Back leave it.
    - See `web/ububall-pause.js`, `web/ububall-pause.css` and the sheets in `web/ububall-screens.css`.
20. **Box score** (updated 2026-12-24). A match as the sports page of a newspaper, opened from the chart key, Pause, a replay or the result. The front page has the headline, the goals, everyone's numbers and a picture, which is the play itself on the real rink (decision 21). Turning the page gives the game log: every play, newest first, sifted by key plays, scoring or physical, by ubu or by turn. Watch and Pause sit outside the picture, which also responds to a tap. A rapid contest at one spot groups the opposing touches under an expandable heading. The individual plays remain available for replay. The game log can freeze a save or the nearest defender on a goal, with the two launch powers and actual trails. Only completed turns supply the plans. Possession and time on side each wait for a second of measured time before showing percentages. The picture stays where it is as the page turns, and on a short page it gives way to what stands under it. Its trails can be switched off, and **Map** draws every listed play at once from the recorded tracks. Pressing an ubu gives its numbers and plays. Live rooms keep counting down and refresh on completed turns. The page faces the active tabletop player. Closing it returns to the originating screen. `web/ububall-paper.js` writes the page, `web/ububall-stats.js` says which match it is about, and `web/ububall-analysis.js` works out the plays.
21. **Replays and the theater** (updated 2026-12-24). **Replays** is a wall of goals: each recording on the device is a picture of the goal that won it, and pressing one plays it. The theater plays it on the main rink over one strip of film with the whole of it. Every goal has a frame of its own. Pulling the film moves the match, and on a touch screen a long film runs under a playhead that stays put. The playhead has the turn on it, so the top bar leaves it out where its keys need the room. In cinema, and always on a sideways phone, the controls hide until the pointer moves.
    - Every picture and moment runs on the real rink: `createMomentPlayer` in `ububall-theater.js` runs the recorded match in its own isolated session, drawn by the match presenter. Never add a second, simplified rink renderer for previews.
    - See `web/ububall-replays.js` and `web/ububall-viewer.js`.

22. **Super info, win sign-in and .ubu files** (owner, 2026-12-22). On the touch docks the whole super tile explains the super: tap it while it charges, or hold it once it can be armed (`data-hold-tip`). A guest's first win on a device offers sign-in for the Bonus Pack once, on the result, and can be dismissed (`ububall-win-signin`). **Open .ubu file** is in More; Collection's shelf shows its own key once the player has ubus.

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
    - The cuts follow the rink on show (owner, 2026-12-23), within the limits in decision 25. When a preview changes the rink, the panels are recut on every frame of the rink's own change, so the two move as one; with reduced motion both switch at once. Names stay where they are, and one a wide goal would reach shrinks first.
    - Phones held sideways and small windows use the same board under the site's own header. Upright screens put the rink on top and the panels in two columns under it: **Match** and **Online** on the left, **Pulse**, **Tournament** and **Replays** on the right, then **Your team** and **Tour**. Names there share one tilt. Panels stay clear of notches, and the board measures itself again when a phone turned during a match comes back to Home.
    - Each panel is one solid moulded key: a face, a rounded shoulder and a wall straight down the screen, all lit from the upper left by the same rule. No bright outlines. Newsprint dots run dark toward the emblem and bright toward the label, and never touch.
    - Names are white with a black outline, and the whole outlined shape is extruded down and to the right in solid black: no soft shadow. Each leans with its panel's edge. Only Match and Pulse carry a subtitle, plus Tournament while one is in progress; the other descriptions stay for screen readers.
    - Both orange starts say **Quick play**. **Match** says **Set up**. The team panel is a single button labelled **Edit team**, or marked with a pencil beside a team name or **Next game**. While the signup Bonus Pack waits, the panel shows and opens that pack instead.
    - Hovering or focusing a panel previews it on the rink. The others stay as they are. A ring of bright dots runs out from the pointer, the panel's dots keep swelling behind it and its emblem tips up, while the name jumps onto a deeper block. Reduced motion gets the lifted look without the movement. The rink and Quick play light the rink's edge in orange. Pressing sinks the face into its wall.
    - Changing pages (owner, 2026-12-22): the panels ride the rink's camera move. They slide straight out from the rink's centre as the whole board spins, and come back the same way, so they never cross each other. `camera()` hands its move to `ububallPanels.turn()`; `data-panels` on the body marks a trip under way. Every board travels this way, and one follows the other when a page leads to the next. Reduced motion skips it. Where the rink itself doesn't move, the panels fly on their own.
    - A match in progress puts its score and **Match paused** on the ice, with **Click or tap to rejoin** and a red **End** key at its foot. On the Online board it looks the same, without **End**; a notice there takes the key's place.
    - `web/ububall-home.js` has Home's seams and places its names, and `web/ububall-home.css` styles them. The Discord Activity keeps its lobby.
24. **Moulded surfaces** (owner, 2026-12-22). The reasoning is in [design.md](design.md). Home's 3D look covers the rest of the game. Light comes from the upper left, the face rolls over a soft shoulder into a solid wall below, and newsprint dots grow toward opposite corners. No outlines, no soft shadows around a surface, and no underlined tabs.
    - The material is in `web/site.css`: `--bevel` and `--panel-shadow` draw a small or thick wall inside a box, `--well` sinks one, and `--print` and `--print-slate` are the dots for bright and dark faces. `scripts/halftone.cjs` draws the dots. A plate that CSS slants uses the print drawn for its angle (`halftone-slate-14.svg`), so its dots stay upright. `halftone-page.svg` is the faint print behind every page.
    - The pieces and keys of the boards and full-screen pages (`.cut`, `.cut-key`) are painted by `web/ububall-panels.js` and `web/ububall-mould.js`. `web/ububall-moulded.css` sorts what is left into slabs (dialogs, popovers), blocks (rows, selects, cards), wells (tracks, fields) and the lit cap that marks the current tab or choice. New surfaces join a list there. Keys that travel when pressed are in `web/ububall-arcade.css`.
    - Pictures use it too: share images, the exported video's scorebug and end card, the pack code card and the link preview. `web/ububall-mould.js` draws the material on a canvas for them and for Home's panels. Goal calls are lettering on a team-colour plate, and the flash after a goal is a wave of dots. The link previews (`ububall-social.png`, `ububall-invite.png`) are a real screenshot of a match with the logo and title panels over it; never draw a rink or ubus for it. QR codes stay plain black on white.
    - Icon keys and long lists stay plain. Ubu tiles keep their rarity's tint and glow.
25. **Boards** (owner, 2026-12-24). Home, the play menus (setup, a tournament's bracket, Online), Team and Collection are pieces cut to fit around the rink. The rest of the game isn't, so these stay special: a new screen is cut around the rink only if it is for choosing what to play or who with.
    - `web/ububall-panels.js` is the one builder. It finds the rink's place in the window, cuts every piece to one even gap from the ice, the goals and its neighbours, paints it, fits its words and moves it with the camera. A board is an `ububallPanels.add({ name, shown, pieces, watch })` that says where its seams run and which parts of the page to watch: `web/ububall-cuts.js` has all of them but Home's.
    - A board is laid out again only when something on it changes while it is on show: once for a tap, and never while nobody touches it. Laying one out costs a phone about a tenth of a second.
    - The play menus have the whole rink in the middle, a panel on each side and a row under it that ends in the orange key. Team and Collection have half a rink and a shelf. On an upright screen the rink is on top and the pieces are stacked under it.
    - A menu changes shape with the rink only as far as it still looks good as a menu (owner, 2026-12-24). Every board has an opening for the rink. Its sides, corners and goals follow the rink on show, custom ones included, and its height, the seams between the pieces and the outer edges never change. A rink too narrow or too flat to fill the opening is drawn whole in the middle of it, and one with very deep goals is drawn smaller: `opening()` in `web/ububall-panels.js`.
    - Words and keys don't move when the rink changes. They are laid out where the four usual sizes all leave room, and only what the rink on show really runs into is laid out again.
    - A bracket stands on its own tournament's rink, whatever rink the next match is set to, so nothing changes shape between its setup, the bracket and its matches.
    - What stands on the ice keeps to the opening too: the teams have one size and a bracket fills the opening however narrow or flat the ice is. Names show whole, or only the first word, or only the power, all alike and never over the edge of the ice. Where there is no room for any of that, the power is a badge on its ubu.
    - Home is the only screen with every colour. A play menu has the two teams, orange, and the colour of the panel you pressed to get there.
    - Words shrink to fit their piece, then stand beside each other instead of on top, then drop their extras, then end in "…". A long name never runs over an edge. A person's or team's name takes a second line, or drops to its first word, before it gets too small to read.
    - Keys in a row are lettered at one size, the one that fits all of them, and their words stand in the middle of the key.
    - A list is as wide as its panel is beside it, starts with whole rows and fades where it runs on. What it is headed by starts where its rows do. A message in its place (loading, empty, failed) stands in the middle of its shelf.
    - Upright, the column beside half a rink has four places, two on either side of the centre circle. A tab takes one and the last piece what is left. A tablet keeps the rink at full size and makes the pieces under it flatter.
    - The Collection's four views of an ubu have the same room, so the keys under them stay where they are.
    - A row of a menu that opens more choices changes what the menu shows. The menu stays hung from the key that opened it.
26. **Pages with their own layout** (owner, 2026-12-24). Everywhere else the layout comes from what the page is for. They share the boards' lettering, keys and dots, and `web/ububall-screens.js` paints them.
    - A page is wide or upright by its own shape (container queries), not the window's, so it is also right when tabletop turns it (decision 12).
    - **The result** is a poster of the winners in their own colour, with the match's best ubu in front, at most three awards and what to do next at its foot. After a draw both sides are on it. Names under the ubus share a size, a longer score is lettered smaller, and online the players' avatars stand in a cluster beside it. Everything else is in the box score.
    - **The box score** is a newspaper (decision 20), **Replays** a wall of goals and **the theater** a strip of film (decision 21).
    - **Passing the screen** is a title card in the next team's colour that covers everything.
    - **Pause** is a list of big words and **Settings** a plain sheet (decision 19).
    - **Custom rules** is a blueprint: the real rink, measured, on squared paper. Pulling an edge, a corner, a goal or an ubu changes the rule it stands for. The other settings are rows beside it, with a tab for each part of the game. **Load** and **Save** under them have the presets, files and links. `web/ububall-blueprint.js` draws the paper and `web/ububall-rules-editor.js` has the settings.
    - **The tour** is a map and speech bubbles (decision 15), and **Ubu Mint** a lit stage (decision 2).
    - The result, the box score, the wall and the title card hide the rink. That is allowed when the page has a better picture to show, and never while there is something to aim.

27. **First view** (2026-12-24). A visitor sees Home before the game has arrived. The header shows with the styles, then
    `web/ububall-first.js` cuts Home's panels and paints the ice of the rink Home will have, from nine small scripts at
    the head of `web/index.html`'s list. A key pressed early stays down and is pressed again when the game is ready. After a
    second a ring around centre ice says it is still loading. Pages that open on anything but Home show the header and the
    ring until they know what they are (`html.booting`, `web/site.css`). What isn't needed to show Home or start a match
    comes later: the page's copy of the CPU once everything else is in, and Mint, video and QR code scripts on first use
    (`web/app.js`). On a simulated slow phone (1.6 Mbps, CPU 4x slower) Home went from 8.1 s to 2.7 s.

## Current implementation

- Home can preview the ice and hold a press while deferred scripts load. `web/app.js` releases the press only
  after the game controller has initialized. If startup is still incomplete at `DOMContentLoaded`,
  `web/ububall-first.js` discards the press and offers **Retry** at the same URL.
- `web/app.js` shows one of three `<main data-screen>` blocks by path. The rink is outside them, in the
  shared `.ball-page` (`.arena-layout > .stadium > .stadium-stage-area > .rink-stage > .rink-wrap > #rink`).
- `body[data-shot]` is the view the stage is in (`setShot(name)`), `body[data-board]` the board on show and
  `body[data-over]` what a paused match makes room for. On a board `ububall-panels.js` places the rink
  (`--rink-*`); in a match `fitStadium()` in `web/ububall.js` sizes it. Portrait play is a CSS
  `rotate(-90deg)` on `.rink-wrap`.
- The demo (`startDemo`/`stopDemo`) runs only on `/` in `home` when no match is in progress and is
  disposed on other screens. `theater` is the replay viewer's session.
- Mint packs are DOM buttons with their own canvases (`web/pack-scene.js`); Collection is the
  `#ubus` grid from `web/ubu-list.js` and `web/site.js`, loaded lazily.

## Historical context

Completed phases, superseded proposals, and the implementation log: [November 2026 rink-stage archive](archive/rink-stage-implementation-2026-11.md). The archive is not a source of active instructions.
