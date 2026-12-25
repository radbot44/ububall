# Design philosophy

Ububall is a game and should look like one on every screen. Read this before changing anything people see: a menu, a dialog, a share image, a video, a link preview. It covers the taste. [rink-stage.md](rink-stage.md) covers where things go and how they move.

## The idea

**An arcade cabinet printed like a comic.** Controls are chunky moulded plastic you want to press. Colour is printed on them in newsprint dots. Names shout in block letters. The rink sits at the heart of it: the menus for playing are cut to fit around it, and every other screen takes the shape of its own job.

When unsure, ask: *would this look at home on an arcade machine, or in a web app?* If it's the web app, try again.

## Principles

1. **The rink is the star.** Home, the play menus, Team and Collection are cut to fit around it and never crowd it. The thing you want to do is often the rink itself: clicking it plays, and dragging it changes its size.
2. **Things are solid.** A button is an object with a face, a rounded shoulder and a wall. Pressing it pushes it in. If it only reads as 3D because of an outline or a shadow, it isn't 3D yet.
3. **One light.** It comes from the upper left, everywhere, on every surface and in every picture.
4. **Different things look different.** Big choices get their own size, shape and colour, and interlock like pieces of one board. A grid of identical cards is a last resort.
5. **Every screen has its own layout.** Start from what the screen is for. A result is a poster, the box score a newspaper, Replays a wall of goals, custom rules a blueprint and the tour a map. The lettering, keys, dots and rink make them one game; one arrangement used everywhere makes them all the same. Cutting pieces around the rink is for choosing what to play and who with.
6. **What you use every turn stays plain.** The match bar and Settings are where you expect them, in straight rows. Save the clever shapes for screens you pass through.
7. **Fewer words.** A big name usually says enough. Drop a subtitle that repeats it, a tip nobody needs and any line that states the obvious. "Sign in to claim it." beats "Sign in to check this pack. You choose when to open it."
8. **Everything lines up.** Gaps are even, edges follow each other and nothing looks accidentally off balance. A heading starts where its list does, and things that come in pairs are the same size. Leave space empty before stretching something to fill it.
9. **Shapes change, labels stay put.** A menu can change shape with the rink it is cut around, but only as far as it still looks like a good menu. An odd rink is fitted into the menu, not the menu bent around it. Words and keys stay where people last saw them unless something would run into them.
10. **Show the real game.** Promotional pictures use real screenshots with real ubus and effects, and a goal on the Replays wall is that goal. Never draw a stand-in rink.
11. **Motion belongs to the world.** Panels fly with the rink's camera, a sheet pushes the rink aside, dots ripple out from the pointer and goals send a wave across the ice. Things don't just fade or light up, and they never overlap on the way.

## The look

**Surfaces.** The face rolls over a soft shoulder into a wall that drops straight down. The wall is a darker shade of the face, so the curve reads as one piece, never a smooth top glued to a sharp side. The rounding shows on every edge, including the left.

**Halftone.** Dots grow and shrink across a surface; they don't fade. Dark ones grow toward the upper right, bright ones toward the lower left.
- Halftone is decoration only. It can dress up a moment, such as a goal or the start of a turn, but it never shows how the game plays: supers, their reach, hits and anything else that moves or stops an ubu keep their own look. A player never has to wonder whether some dots do something.
- At rest they stay subtle, with dots visible even at the strongest corner. They never touch or merge into solid colour. The one exception is a wipe that is meant to close.
- Dots sit on a square grid that stays upright even when the panel slants. The grid never moves; a wave is dots swelling in turn.
- A shape such as the centre circle or a crease cuts the dots with one clean edge.
- On the ice, an effect is sized to the action, not the rink. A shot at a huge goal gets the same patch as a shot at a small one.
- Effects that can share the ice share a grid or keep to their own areas. Two patterns never cross.
- Pages have the same print behind them, larger and very faint.
- No dots inside lettering.

**Lettering.** Big names are white, italic and slightly tilted, with a black outline. The whole outlined shape is pushed down and to the right as one solid black block. The block is always hard-edged. Small calls on the ice wear the same letters in the team's colour, without a plate. Ordinary text stays plain and level.

**Colour.** Saffron and Amethyst mean the two teams, so a purple win is purple. Gold can also mean a cup. Orange is for the main action. Other bright colours give each big choice its own identity, against a near-black background. Home is the only screen with all of them. A play menu has the teams, orange and the colour of the panel you pressed to get there. A page with one job can have one colour: a win is printed in the winner's, the box score on cream.

## Avoid

- Uniform bright borders or outlines used to make something look raised
- Soft drop shadows behind interface panels or lettering
- Underlined tabs, stripes and gradient sunbursts
- Dimming everything else when one thing is hovered
- Glowing text for big moments

Real shadows are fine where a real object casts one, such as a pack in the Ubu Mint.

## Leave these alone

- **QR codes** are plain black on white, with clear space around them.
- **App icons and logos** are flat and simple, so they work small.
- **Trading cards, pack wrappers and ubus** have their own foils and materials. They are the collectibles, not the interface.
- **Icon buttons, long lists and Settings** stay plain so they are easy to scan.

## Before calling it done

- Look at it in a real browser at desktop, squarish, sideways phone and upright phone sizes. A sideways phone with its browser bar showing can be only 280 pixels high. Check hover, press and page changes too. Whatever can be pressed gets a little lighter under the pointer and keeps its own colour. The ring round what the keyboard is on follows its shape, is whole where a list scrolls, and never comes from a click.
- Check that text clears its edges, including while hovered and with the longest name. All the lines on a key have to fit on its face together.
- A list that runs on shows whole rows first and fades where it is cut off, so it is clear there is more.
- Look at it loading, empty, failed, signed in and signed out. A message in place of a list stands in the middle of where the list goes, and the keys around it stay put.
- For a screen cut around the rink, try the smallest, biggest and roundest rinks and the widest goals.
- Check reduced motion: the same look without the movement.
- For a picture that gets shared, look at it thumbnail size.

## Where it lives

Reuse these; don't imitate them. If a surface needs something new, add it here so everything gets it.

| What | Where |
| --- | --- |
| Colours, walls, wells and dots for CSS | the `:root` tokens in `web/site.css` |
| Which surfaces are slabs, blocks or wells | `web/ububall-moulded.css` |
| Buttons that travel when pressed | `web/ububall-arcade.css` |
| The same material, dots and lettering on a canvas | `web/ububall-mould.js` |
| The dot patterns | `scripts/halftone.cjs` |
| Cutting, painting and moving the pieces around the rink | `web/ububall-panels.js`, `web/ububall-panels.css` |
| Where each play menu, Team and Collection is cut | `web/ububall-cuts.js`, `web/ububall-cuts.css` |
| Home's panels | `web/ububall-home.js`, `web/ububall-home.css` |
| Full-screen pages: big words, sheets, settings rows, prints | `web/ububall-screens.js`, `web/ububall-screens.css` |
| Speech bubbles | `web/ububall-speech.js` |
