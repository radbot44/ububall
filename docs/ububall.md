# Ububall match rules

Ububall is a simultaneous-turn physics hockey game on a curved-corner rink. Each turn, every player plans a launch, a Guard or nothing for each of their ubus. Then all plans play out at once in a deterministic 240 Hz simulation.

This document covers how a match plays: turns, stats, contact, ball control, fire, supers, fouls and scoring. Other topics live elsewhere:

- [dna.md](dna.md) owns the 1024-bit layout and decoding of every DNA field. This document covers only what the gameplay fields do.
- [rules-file.md](rules-file.md) lists every match setting, its range, and the custom rules format.
- [cpu-simulation.md](cpu-simulation.md) covers CPU planning and how personality affects it.
- [rink-stage.md](rink-stage.md) covers screens, navigation and the persistent rink. [ububall-online.md](ububall-online.md) covers online play.

**Scope of the numbers.** Unless a sentence says otherwise, every value here is the Standard ruleset's default. Most values come from a named tuning group (`DAZE`, `SNAP`, `DRIBBLE`, …) in `shared/physics/constants.js` or `shared/ububall-match.js`, and a custom ruleset can override them through the matching setting in [rules-file.md](rules-file.md). Custom rules can also change team sizes (1–8 per side), victory conditions, and whether Guard, Iron Saves, checks, dazes, fouls, fire, dribbling and each super are enabled. A rule described here as applying "every turn" applies whenever that mechanic is enabled.

## Match structure

### Built-in rulesets

Standard Ububall is 3v3, first to 5 goals, with stats from DNA, supers on, untimed planning, and turns that run until the field settles. Classic, Pulse and Blitz each change one part of that and combine freely, so there are 8 built-in rulesets (`standard`, `classic`, `pulse`, `pulse-blitz`, and so on). They are defined in `shared/ububall-rules.js` and played by `shared/ububall-match.js`.

| Ruleset | Changes from Standard |
| :--- | :--- |
| Standard | none |
| Classic | every ubu plays with neutral stats (`stats.mode: equal`), and supers are off |
| Pulse | each turn runs a fixed 1 s of simulation (240 ticks) instead of until the field settles; see [Pulse turns](#pulse-turns) |
| Blitz | players get 5 s to plan each turn (CPUs are not timed) |

3v3 and first to five are the built-in defaults, not limits on custom matches.

### Rink sizes

New match plays any built-in ruleset on one of four rinks (`RINK_SIZES`, `sized` in `shared/ububall-rules.js`). Auto picks by the bigger team, and the player can pin any size the teams fit on. The goals grow with the rink because a crowded rink barely scores otherwise: in Easy CPU matches, 8v8 on the medium rink took about 120 turns per goal, against 11-15 at 3v3. The result is ordinary rules, so replays and the CPU need nothing special.

| Size | Auto for | Rink | Goal width | Crease | Default first to |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Small | 1-2 a side | 660 × 360 | 110 | 65 | 5 |
| Medium | 3-4 a side | 880 × 480 | 140 | 80 | 5 |
| Large | 5-6 a side | 1100 × 600 | 300 | 160 | 3 |
| Huge | 7-8 a side | 1320 × 720 | 400 | 210 | 3 |

These sizes are starting points from CPU matches and still need human playtesting.

### Players and sides

Saffron is always the left team and Amethyst the right; every view of a match shows it that way. Each ubu is planned by one player (`setPlayers` in `web/ububall-playback.js`): a human at this device, the CPU, or an online opponent. Only the planner's own ubus take input, and only their plans appear on the rink and in the turn preview, where everyone else holds still.

- **Against the CPU** the player chooses **Play as** Saffron or Amethyst. Quick play keeps that side, the rules, CPU Brain and Brawn, and draws fresh opponents from the saved Brawn band. Rematch keeps both lineups.
- **Hot-seat** (choosing **Friend** for a side on the setup board) is two people on one device, Saffron against Amethyst. Each side's ubus come from the same collection (an ubu plays for one side only; a saved team's ubu already playing for the other side stays there) or a **Random team**. Each player can set a name (up to 20 characters, blank for the side's colour) with the pencil under the team's name; the scoreboard, messages and hand-over screen use it. The device remembers the last hot-seat lineups and names (`ububall-last-hotseat`); owned ubus return only while the signed-in collection still holds them. Each turn the players plan in secret one after the other: the first presses **Lock in**, a hand-over screen covers everything until the next player taps **I'm …**, and the last player's **Launch** starts both teams together. The planning order rotates every turn (Saffron then Amethyst, then Amethyst then Saffron), so the device changes hands once a turn. Blitz gives each player their own 5 s, starting when the hand-over screen closes. An armed super moves into the locked plan, out of sight. A planner with no available human-controlled skater is skipped for that turn. The remaining player can launch directly. With neither planner able to act the turn advances automatically. Normal order resumes by turn number. A reloaded hot-seat match reopens behind the hand-over screen. Because the order alternates, each planning stint opens with a banner naming the planner in their side's colour ("Riley plans…"), and the turn status beside the score reads the same.
  - **Tabletop** (in Settings, shown in hot-seat only, remembered per device) is for a device lying flat between the players, Amethyst's player across from Saffron's. The rink keeps its orientation and place. While tabletop is on, **Seats** in Settings chooses where the players sit, instead of **Rink** turning the rink: **at the goals** (the default, each player behind their own end) or **along the sides**. The scoreboard and controls become two equal bands on the players' two edges; the planner's controls are on their edge and the scoreboard across the rink, both turned to read from where they sit, and everything else that faces a player (team columns, banners, the hand-over card, the spin control, foul notes, dialogs and menus) turns the same way. Knob drags, two-finger spin and the aim loupe read the planner's directions. Aiming on the rink is unchanged. The seating choice is remembered per device (`ububall-tabletop-seats`). On a touch device, turning tabletop on also goes fullscreen where the browser allows it (not iPhone Safari or Discord) and holds the screen's current orientation where supported, because a device lying flat rotates at random; turning it off leaves that fullscreen.
- An idle plan points at the other side's goal (right for Saffron, left for Amethyst). Every do-nothing plan, offline or online, comes from `idlePlan` in `shared/ububall-match.js`; the server keeps a powerless move's angle at 0, and the client shows it with that aim.
- **Mixed lineups**: on the setup board ([rink-stage.md](rink-stage.md)) any slot can be You, CPU or off, on either side, up to eight a side, so one person can play any set of ubus. `boardPlayers` builds the players: `only` lists the places a person plays, and the CPU plans each side's rest. One id on both teams is one person playing both; with a friend on this device, each side's people are a player with their own hand-over. CPUs sharing a side with people plan after every person locks, with those moves fixed (`fixed` in [cpu-simulation.md](cpu-simulation.md)); CPUs on a side with no people plan at the start of the turn and never see anyone's moves. A whole side against a side of CPUs, or two whole sides on one device, is the classic game. A bright ring and a name tag follow the ubus being planned in a mixed lineup. When one player controls at least four ubus on one side and outnumbers the CPU teammates, the rings stay and only the selected ubu and the CPU teammates wear tags. Online play has no CPUs; online rooms for mixed lineups are not built yet.
- **Online** the host (seat 0) plays Saffron on the left and the invitee Amethyst on the right, as spectators and replays see them.

### Turn cycle

1. **Kickoff.** Teams line up at their kickoff spots with the ball at centre ice. A new game seeds each ubu's super meter (see [Super meter](#super-meter)). A kickoff after a goal keeps each ubu's meter, stun and remaining penalty turns.
2. **Plan.** Each ubu gets a launch (direction, power and spin), a Guard, or nothing. It can also arm its super if its meter is full. Neither side sees the other's plans (see [Players and sides](#players-and-sides)).
3. **Resolve.** All plans start together. In a local match (hot-seat or against the CPU, under any rules, Pulse included) a **launch reveal** first counts the turn in over half a second. The side whose moves were on screen locks in on the first beat, the other side's arrows appear at full length alongside guards and armed supers on the second beat a quarter of a second later, and everything launches on "go". Each beat knocks on Sound and pulses centre ice (reduced motion keeps the beats and knocks and shows the arrows at full length). **Reveal moves** in Settings (on by default, `ububall-reveal-moves`) turns it off; it is independent of **Show moves** and **Show trails** beside it. The simulation runs until a goal, until the field settles (Standard), or until the turn's time runs out (Pulse).
4. **End of turn.** If both sides touch the ball on the tick that settles play within the first 100 ms, a short **Pinch!** call marks the contest without delaying the next plan. If a goal was scored, the scoring team gets the point and play returns to kickoff. Otherwise fouls are called (see [Fouls](#fouls)), and the next turn is planned from where everything stopped.

A *round* is the run of turns from one kickoff to the next goal.

At full time a local match's summary offers **Rematch** (the same teams, rules, sides, names and CPU level, from turn 1) and **New match** (back to setup). Online duels require both players to accept a rematch. Invite-room players can [return to the board](ububall-online.md#rooms) independently.

### Launch, Guard or coast

The opening planning HUD shows the goal target for a goals-only game. Custom victory conditions use the progress display. In setup with equal stats, **Shuffle** rerolls the CPU lineup while **Brain** selects how well the CPU plays. The previous Brawn level remains available when stats matter again.

With **Aim by** set to **Drag** on a touch screen, start on a teammate’s face to aim that ubu even when another arrow ends there. A drag from a face follows the finger’s displacement from its first contact, so a straight swipe stays straight even off centre. Pull uses the opposite direction. Drag an exposed arrowhead to adjust it. **Above** shows a small view of the target above the finger. **Magnifier** doubles the view. Both follow the same aim as **Off**. The lens follows the held rink point through rotation and stops inside the first board on an outward drag. While aiming, slide a second finger left or right for spin. On a knob, holding a second finger down instead gives finer steps. When there is little room to drag toward a screen edge, a shorter stroke can reach full power.

After clicking Guard, Undo, Reset or a ready super, press Enter to launch the plan. Tab to a button to operate it with Enter or Space.

Guarding is an explicit choice: tap the selected ubu again (or use Guard) to guard instead of launching. The first tap only selects it. A guarding ubu keeps its arrow, faded, so tapping again brings the launch back. A guard stays planned into the next turn of the same round until the ubu is tapped off or re-aimed. A kickoff clears it.

When the turn starts, a guarding ubu brakes sharply. It keeps 25% of its velocity and spin (`mechanics.guard.brake`), then holds its Guard bonuses for the turn (see [Guard and Iron Guard](#guard-and-iron-guard)). An ubu with no launch and no guard coasts. A stunned (knocked-out) ubu is frozen for its turn and cannot guard or arm a super.

### Changing a local game's rules

Between turns, `ububallMatch.reconfigure(P, state, rules, skaters)` returns the next planning state for the supplied resolved rules and lineup. Pass skaters in the same order and format as `kickoffBodies`. Team and slot identify a returning player. Changing rink size scales positions, keeping velocity, score, clock and turn. Removed slots lose their touch and assist references. New slots start near their formation spots. The home demo uses this operation. Recorded matches and online rooms keep their original rules.

### Pulse turns

The forecast marks the turn boundary with a crossbar and rings the ball’s position there. The fainter paths continue past the point where both sides can change their plans.

A Pulse turn ends after 1 s of simulation, or earlier on a goal or a settled field. Without a goal, everything keeps moving into the next turn. With a goal, play returns to kickoff as usual.

Launches in Pulse steer instead of adding speed. A launch uses the normal impulse, but it moves the ubu's velocity toward the arrow's velocity, and the change is capped at one full launch. An ubu's own launches can turn or brake it but never push it past its full-launch speed; only collisions and supers can. From rest this is an ordinary launch, so turns that start settled play exactly like Standard. A launch with no power leaves the ubu coasting.

When a turn ends without a goal, both modes keep the play going: ball responsibility, last touches, any pending assist and the meter cooldown all carry into the next turn. They reset only on a goal or a centre-ice reset (corner stalling or delay of game). A Standard turn that settles also ends what was in motion: it stops every body, ends active supers, puts out the fire, releases a Sticky hold and clears the ball's striker. A Pulse turn keeps all of those. An active super runs on until its time runs out (see [Arming and duration](#arming-and-duration)), a burning ball stays lit at its pace, and the ball keeps its striker, so a pass in flight can still be Snapped or trapped next turn.

## Stats

Every gameplay stat is an 8-bit value (0–255, neutral 127). Each one is evaluated through an exponential multiplier curve, so every stat point changes the result by the same percentage:

- below neutral: $m = (2/3)^{(127-\text{raw})/127}$
- above neutral: $m = 1.5^{(\text{raw}-127)/128}$

Reference points: 0 → 0.67×, 64 → about 0.82×, 127 → 1.0×, 191 → about 1.22×, 255 → 1.5×. Some stats use a narrower or wider span, as noted in the table. Bit positions are in [dna.md](dna.md).

| Group | Stat | What it does |
| :--- | :--- | :--- |
| Movement | `Impulse` | Launch speed. Full-launch speed scales as `Impulse^0.55 × Grip^0.18` (`Ice Bite`). |
| | `Traction` | Braking deceleration on the ice. Narrower span: `multiplier^0.7`, 0.75–1.33×. |
| | `Spin` | Maximum launch rotation rate (base 20 rad/s × multiplier). Paired with above-neutral `Spin × Curve`, it also adds the `Carve Drive` launch boost. |
| | `Curve` | How much intentional spin bends a launch, and how much it shapes struck-ball curves. It also fuels `Carve Drive` and multiplies spin-strike transfer. `True Glide` damps involuntary spin-outs from checks. |
| Physical | `Size` | Collision radius (base 25 px × multiplier). Trade-offs (`balance.size`), as powers of the Size multiplier: smaller ubus launch faster (^−0.16), curve and re-steer moving launches more sharply (^−0.45), and strike spin harder (^−0.5); bigger ubus lose a little more speed off the boards (^−0.4). Size also sets the Guard reach ceiling (`Wingspan`). |
| | `Mass` | Body weight and collision momentum. Narrower span: the square root of the multiplier, 0.82–1.22×. Mass does not slow the launch, so a heavier ubu shoots and checks harder and is harder to knock away; only Colossus's added weight slows a launch. |
| | `Bounciness` | Rebound off the boards (`Board Spring`). Skaters use a 0.66 board baseline, capped at 0.95. Bounciness also sets the tangential exit spring of a corner `Rim-Around`. Guard and Iron Guard reduce it. Body–body and body–ball contacts use a fixed 0.88 rebound. |
| | `Grip` | Contact friction and spin transfer. It also adds `Ice Bite` push-off: `^0.18` on launch thrust and `^0.35` on agility when cutting while moving. |
| Engagement | `Power` | Velocity transferred to the ball (`Tempered Shot`, `multiplier^0.75`). Fireball overpower uses `√Power` (see [Fireball against an ubu](#fireball-against-an-ubu)). |
| | `Reach` | Radius for intercepting and poke-checking the ball (ball contacts only). `Sweet Spot`: full power inside `max(radius, 25)`, tapering to 86% at the tip of the extended reach. |
| | `Strength` | Check momentum delivered into opponents. It also deepens the dazes it causes. |
| | `Stability` | Resistance to checks, momentum loss, glancing Hip Clip spin-outs (`Wide Stance`), and dazes (it divides them). |
| Super | `Efficiency` | Rate of meter gain from match events. Wider span: the multiplier squared, 0.44–2.25×. |
| | `Synergy` | Meter shared out to teammates, plus the passer's half of `Tape-to-Tape` (pass meter and Snap boost) and `Pack Draft` (as the lead skater). Squared multiplier. |
| | `Chemistry` | Meter received from teammates, plus the receiver's half of `Tape-to-Tape` and `Pack Draft` (as the trailing skater). Squared multiplier. |

The `stats.strength` rules setting scales all stat multipliers, and Classic plays every ubu at neutral.

## Movement and contact

### Collision energy

Ordinary body and ball contacts never increase total kinetic energy. Bounciness scales the rebound coefficient (capped at elastic). Power, Strength and Stability only redistribute the normal response within the incoming energy budget. A few named mechanics are deliberate energy sources and say so where they are described: Cannonball's extra ball impulse, the point-blank strike and Hot shots. Meteor Bank is not an energy source: it only keeps a burning ball's speed through a bounce. Cannonball's impulse is applied once, separately from the ordinary contact, so ordinary ricochets cannot amplify it again.

### Guard and Iron Guard

While guarding, an ubu multiplies its reach, friction, Strength and Stability by 1.25 and scales its Bounciness by 0.75. Each has a cap:

- **Reach:** at most the larger of 37.5 px and its own radius × 1.25 (`Wingspan`).
- **Friction:** at most 225 px/s².
- **Strength and Stability:** at most 1.5×.
- **Bounciness:** at least 0.67×.

Guard also doubles fireball resistance.

After an [Iron contact](#iron-save-and-friendly-trap) (an Iron Save or a friendly trap), the guarding ubu becomes an Iron Guard for the rest of the turn. Its multiplier rises to 1.5 (reach cap the larger of 37.5 px and radius × 1.5, friction cap 270 px/s², Strength/Stability cap 2×), Bounciness scales by 0.5 with a floor of 0.4×, and fireball resistance is 4×.

### Checks and dazes

When a skater carries daze, its portrait panel shows how much slower the next launch will be under the current rules. A small accumulation can still be below the threshold for any speed loss.

**Daze** (`DAZE`): when a check between opponents knocks the ubu that was hit by more than 250 px/s, that ubu is dazed by (knock − 250) / 2850 ÷ its Stability. A single check adds at most 20%; a neutral full-power check adds about 15%. The attacker, whichever ubu drove into the contact faster, is not dazed by its own check. In an even head-on crash, both are.

Dazes stack up to 40%. Up to 15% a daze has no effect. Beyond that, the ubu's next launch speed is cut, rising evenly from 0 to 40% at the cap (for example, 30% daze makes it 24% slower). The daze clears when the ubu's next turn starts, whether it launches, guards or is stunned. Active Stalwarts cannot be dazed.

**Hip clips** (`HIP_CLIP`): a fast, glancing check between opposing skaters (relative speed ≥ 210 px/s and $|v_t| \ge 1.05\,|v_n|$) widens the tangential friction cap toward the rolling-contact zero-slip limit, $+0.55\sqrt{g_a g_b}\,|v_t| / (1/m_a + 1/m_b)$. That imparts heavy spin, which bends a moving skater off its line through skater curve, without increasing the pair's kinetic energy. Stability above 1× divides the spin a clip adds (`Wide Stance`; `mechanics.checks.wideStance` sets the exponent).

### Boards, posts and corners

Restitution off each surface for the ball (skaters use their Bounciness, capped as listed): boards 0.82, posts 0.96, net 0.60. Boards and nets halve spin on a bounce.

**Post English** (`SURFACES.post`): goalposts apply 1.45× contact grip within the rolling-contact bound and keep 100% of spin on a bounce. Inside spin therefore bites into the goal mouth, while outside spin kicks wide.

**Rim-arounds** (`RIM`): a skater skims one of the four curved corner arcs at normal impact speed ≤ 190 px/s and tangential speed ≥ 150 px/s, spinning with its travel ($\omega \cdot v_t < 0$). It keeps its armed spin strike, its normal rebound softens to 0.35×, and it keeps 92% of its spin, so it hugs the corner glass and exits ready to strike. Spinning against the corner ($\omega \cdot v_t > 0$) spends the spin strike, checks tangential slip with 1.25× grip, and halves spin. Flat boards and the ball always spend spin strikes and halve spin.

### Drafting

**Tailgating** (`TAILGATE`): a non-carded skater moving at ≥ 110 px/s in the wake cone behind another non-carded skater moving at ≥ 240 px/s, of either team, gets its ice friction cut by up to 40%. The wake cone requires an edge-to-edge gap below $95 \times \max(1, r_\text{lead}/25)$ px, and position and heading alignment ≥ 0.80. Behind a teammate, `Pack Draft` scales the draft by $(\text{Synergy}_\text{lead} \times \text{Chemistry}_\text{trail})^{0.5}$, up to a 65% cut. The ball neither gives nor gets a draft.

### Point-blank strike and Spin strike

Every launching ubu arms a strike for the turn. If the ball is the first thing it touches, the strike applies:

- **Spin transfer.** The ubu's remaining angular velocity transfers to the ball, multiplied by a gain. The ball spins against the ubu, the way contact friction spins meshing gears, and the result is capped at ±24 rad/s of ball spin. This adds no translational speed. Because spin decays, a long approach transfers less. The gain is 1× from range and rises to 2× at point blank. At launch, take the gap between the ubu's ball-contact hitbox (including Reach) and the ball's hitbox; the gain adds `p²(3−2p)` where `p = clamp(1 − gap / (4 × ball radius), 0, 1)`, so it starts rising within 2 ball diameters.
- **Point-blank strike.** An ubu within 2 ball diameters at launch that strikes the ball first while moving into it at ≥ 180 px/s also drives the ball harder, regardless of spin. It adds `0.5 × (gain − 1) × the ubu's speed at contact` along the ball's new heading, so a strike from touching range adds half the ubu's speed. This is an energy source.
- **Spin strike.** A point-blank strike where the ubu also has $|\omega| \ge 10$ rad/s at contact is a Spin strike.

A strike is spent by a wall bounce (except a co-rotating corner Rim-Around) or by touching another ubu first, teammate or opponent, even a stationary one. Any other ubu touching the ball first cancels it. Simultaneous contacts grant no bonus. Only the opening approach can strike, never a rebound. Held, guarding and stunned ubus get no strike. A Sticky contact consumes the opening strike without a bonus while attached, but its settled position can supply a point-blank strike next turn.

Base maximum spin is 20 rad/s. Every body loses 5 rad/s of spin each second while moving, and 30 rad/s once its linear motion settles (unless a Magnet is active). Preview, CPU search and gameplay share this implementation.

## Ball control

Seven skill-based mechanics (`DRIBBLE`, `mechanics.dribble.*`) let an ubu carry, orbit, shield, bank and snap-release a loose ball with no new inputs. They apply only to a non-burning, uncontested ball, and they do not replace `Sticky` or passing. "Uncontested" means no opponent within poke range + 18 px.

- **Soft Touch.** A non-guarding ubu (not using Cannonball or Sticky) meets a slow ball at a closing speed below $360 \times \text{Grip}^{0.3}$ px/s. The ball's normal rebound blends from 0.88 down toward 0.10, Power blends toward 1.0, and the point-blank strike boost yields, so the skater can walk the ball into space. Full cushion is at or below $280 \times \text{Grip}^{0.3}$ px/s, roughly 40% launch power. Passes and shots at ≥ 50% power are unaffected.
- **Pocket Orbit and Spin Hip-Tuck.** A non-guarding ubu launches softly (< 50% power, no Cannonball) with the ball already in close possession, within 24 px of its ball-contact reach at launch. Close possession is detected geometrically, so settled Standard turns behave like Pulse. Center-of-mass coupling then rolls the ball around the outside of the skater for up to 1 s (240 ticks), toward `heading + spin × 78°`, without adding kinetic energy. Small drags pivot the ball 360° around the body, including pull-back toe-drags behind the skater. Launch spin tucks the ball onto the left or right hip and suppresses opposite gear-spin on head-on pocket touches. Any opponent check, poke contest or separation cancels the orbit.
- **Wrist Snap.** An ubu launches hard (≥ 50% power, or with Cannonball) from close possession (≤ 24 px) with the aim arrow within ±55° of the direction to the ball. That window is widened by up to 1.18× by Grip and Reach and fades out over a further 20°. A brief blade gather before contact redirects the release cleanly along the aim arrow, with no setup turn needed. Aiming beyond about 75° leaves the ball behind, for drop passes or retreats.
- **Cradle Cut.** A skater brushes the flank of a loose ball ($|v_t|/|v_n| \ge 0.20$, $|v_n| \le 420$ px/s, or during a soft or pocket carry) while spinning toward that side ($\omega \cdot v_t > 0$, $|\omega| \ge 4$ rad/s). The normal rebound softens to 0.25×, opposite gear-spin is suppressed, and the skater keeps 92% of its spin. The ball takes same-sign curve spin, $0.78\,\omega \min(1.35, \sqrt{\text{Grip}\cdot\text{Curve}})$, plus 0.62× flank carry, clamped within the pair's kinetic energy, so both bodies curve together along one arc. Spinning the other way on a glancing approach gives the normal crisp gear-kick.
- **Nose Slipstream.** While the ball rolls at ≤ 380 px/s within 54 px (1.5 ball widths) ahead of its own striker, a purely dissipative toe-drag matches the ball's braking to its carrier's Traction and Grip, so the ball does not out-coast a braking ubu.
- **Self-Trap Stop-Up.** A guarding ubu meets its own last-touched ball (ball or closing speed ≥ 40 px/s, outside the Iron cooldown). It cushions itself and the ball to 10% speed and spin, with a "Trap!" callout. This gives no Iron Guard, blast, hit-stop or save meter.
- **Wall Give-and-Go** (`mechanics.dribble.wallSnap`, on by default). Banking your own pass off the boards or a post arms `ball.wallBanked` until the next skater touch or the end of the turn. Driving into that live rebound triggers a solo Snap (below). It scores as "ONE-TIMER!" within 1.2 s, but awards no teammate pass meter and no self-assist.

### Snap one-timers

**Snap** (`SNAP`): a non-guarding ubu drives at ≥ 140 px/s into a loose, non-burning ball carrying a live pass (≥ 180 px/s), with no other ubu overlapping the ball. The pass must come from a different teammate, or from its own Wall Give-and-Go bank. The one-timer redirects $0.35 \times \text{pass speed} \times \text{Power}$ along the ball's post-impact heading. For teammate passes, that is scaled by `Tape-to-Tape` Synergy × Chemistry. The result is clamped within the pair's pre-impact translational and rotational kinetic energy, and the ball gets 30 ticks of pre-heat toward fire. Unbanked self-touches, opponent shots, Sticky grabs and burning balls (which use Hot shot instead) do not Snap.

## Fire

### Heat and pace

Fire follows the ball's **pace**: its speed, ignoring any slowing by its striking team's own ubus.

- Friction and air drag slow the pace as they would a free-rolling ball, even while a teammate has stopped the ball.
- Boards, posts, the net and an opponent's Magnet take their share off it.
- An opponent's touch takes the ball over, resetting the pace to its real speed.
- The pace never falls below the ball's real speed.

With no teammate touches, the pace equals the ball's speed.

The ball glows by its pace: orange from 540 px/s, red (with sparks) from 720, red hot from 800. Heat builds while the pace is above 840 px/s, pauses between 504 and 840, and is lost below 504. After 60 ticks (0.25 s) of heat, the ball catches fire once it is really moving above 840 px/s. Cannonball lights it at once. It burns until its pace drops to 504 px/s. These thresholds are shares of the 720 px/s base launch speed (`mechanics.fire.*`).

A lone hit must send the ball off at about 890 px/s to ignite it. A neutral ubu's full-power shot (about 1000 px/s) does that from about 89% power, and a weak hitter may not manage it at all.

A teammate who stops or slows a fireball keeps it lit at its pace. A 1000 px/s fireball stays lit for about 3 s even at rest. A teammate's Sticky hold also keeps it lit; an opponent's Sticky smothers it.

A Standard turn ends the fire when the field settles. In Pulse the fire carries into the next turn, so, for example, a Cannonball into a teammate's Guard can be fired on by another teammate next turn.

### Hot shots and Meteor Bank

**Hot shot:** a teammate of the striker driving into a burning ball ramps the ball's post-impact speed smoothly toward its pace, reaching full pace at a drive of 140 px/s or more, starting from 60 px/s (`mechanics.fire.driveMin`/`driveMax`). Like Cannonball, this is an energy source, but it only returns speed the ball already had, less friction. A ball slowed this way cannot overpower anyone, because overpower uses its real speed, and any opponent's touch takes it over.

**Meteor Bank:** a burning ball off rink boards or posts rebounds elastically and frictionlessly, without losing speed. Nets do not.

### Fireball against an ubu

When a burning ball strikes an ubu, it tries to overpower it. Striker energy is

$$E = \frac{v}{\text{BASE\_LAUNCH\_SPEED}} \times \sqrt{\text{Power}} \times 2.8$$

where `Power` is the striker's Power multiplier. Defender resistance is

$$R = \frac{\text{Mass}}{3} \times \text{Stability} \times (1 + \delta^2) \times G \times C$$

- $\delta$ measures how squarely the ball meets the ubu at first contact: 1 is head-on, measured from the ball's heading against the line to the ubu's centre. Guard's longer reach does not hide it.
- $G$ is the fireball resistance: 2 while guarding, 4 as an Iron Guard, otherwise 1. Guard counts the ubu's base Stability, not its boosted one.
- $C$ is live mass / base mass for a growing Colossus, reaching 1.5× max mass / base mass once fully grown; otherwise 1.

A squared-up neutral Guard therefore stops a neutral-power fireball, while a glancing hit or a stronger shooter can still beat it.

If $E > R$, the ball's effective mass ramps smoothly from its base mass up to the ubu's mass × $E/R$ over $1 < E/R \le 4/3$. This is continuous at $E = R$, with tangential friction capped by the real-mass normal impulse. The ball deflects and dazes the defender and never passes through it. The ordinary rebound and energy bound still apply. A glancing hit keeps the ball near its line and its fire. A dead-centre hit shoves the ubu ahead and leaves the ball following slowly, below fire speed. The overpowered ubu gets no ball touch or contact meter and does not become the ball's striker.

An active Stalwart stops any flaming shot.

### Iron Save and friendly trap

The physics and the scoring are separate steps.

**Iron contact (physics).** A guarding ubu makes an Iron contact when the ball, moving faster than 50 px/s (`mechanics.fire.minImpactSpeed`), hits it outside its cooldown and while it is not using Cannonball, and either:

- the ball is burning and the ubu resists it ($R \ge E$), whichever team shot it; or
- the ball is a teammate's non-burning pass, not its own, at speed or pace ≥ 175 px/s (`mechanics.iron.friendlySpeed`, with passing on).

On contact, the ball and the Guard each keep only 10% of their speed off the hit, so the ball dies at the Guard's feet. An 85 px blast repels nearby skaters (teammates at 0.4× force), and the ubu becomes an Iron Guard for the rest of the turn. A ball shot by the other team has its fire quenched. A teammate's fireball stays lit at its pace.

**Iron Save (scoring).** An Iron contact against a ball the other team shot counts as an Iron Save only if it also passes the [save check](#saves). It then earns the defensive save stats, save meter, a "Big save!" callout and 150 ms hit-stop. An Iron contact that fails the check still has its physical effect, but none of these.

**Friendly trap (scoring).** An Iron contact against a teammate's ball is a friendly trap: a "Trap!" callout and 150 ms hit-stop, with no save stats or meter.

After any Iron contact, a 48-tick (about 200 ms) cooldown stops the ubu from Iron Saving again, though it stays in Guard.

## Supers and meter

### Unlocking and equipping

Each ubu's DNA has four 4-bit super slots. Each slot unlocks one of the 8 supers by `slot_value % 8`. Before a match, each ubu equips one super from its unlocked slots. Duplicate slots grant [mastery](#mastery).

### Arming and duration

When an ubu's meter reaches the activation threshold (100% by default, `supers.meter.threshold`), it can arm its super while planning. Arming only marks the super for this turn. When the turn starts, the meter is checked again, the cost is deducted (`supers.meter.spent`, by default the whole meter), and the super becomes active. A stunned or carded ubu cannot arm.

Each super lasts 3 s of play (720 ticks, `supers.<key>.ticks`, plus any mastery bonus) or until it is spent.

- **Standard:** a super also ends when its turn settles, so any unused time is lost.
- **Pulse:** a still-active super carries across the 1-second turn boundary until its time runs out. A goal ends it.

A super also ends if its ubu is knocked out or yellow-carded.

### The 8 supers

| ID | Super | Role | What it does |
| :--- | :--- | :--- | :--- |
| `0` | **Stalwart** | Anchor | Slides to an immovable anchor: launches at 0.5× speed with 3× braking friction. Immune to dazes, checks, blasts and goal camping, and stops any flaming shot. It does not use infinite collision mass. Instead, other bodies take 100% of the overlap push, and the anchored Stalwart receives no impulse or spin, so no kinetic energy is added. |
| `1` | **Knockout** | Enforcer | The first opposing skater it touches is stunned for the following turn: frozen and unable to guard or arm a super. |
| `2` | **Sticky** | Carrier | On ball contact, the ball welds to the skater and travels with it. The carrier's team takes over as striker, which enables teammate Snap one-timers and friendly Guard traps after release. It lets go after 2 s (480 ticks plus any mastery bonus), or when an opponent hits the carrier or the held ball. The carrier skates with 1.5× friction meanwhile. |
| `3` | **Cannonball** | Striker | Adds 2× base impulse to the ball on contact (an energy source), ignites it at once, and always counts as a big shot. |
| `4` | **Magnet** | Interceptor | Pulls the ball within 190 px, up to 1000 px/s² close in, fading to nothing at the edge. |
| `5` | **Colossus** | Space control | Grows smoothly over 40 ticks (0.17 s) to a 56.25 px radius and mass 5.5. That is 1.5× the largest Size and Mass stats allow, and an ubu already bigger keeps its own. Launches at 0.75× speed. |
| `6` | **Shockwave** | Scrum breaker | Affects opponents only, never the ball or teammates. The first time an opposing skater comes within 170 px, a radial burst repels every opposing skater in range. A continuous 550 px/s² repulsion aura follows for the rest of its duration. |
| `7` | **Ghost** | Infiltrator | Phases through opposing skaters without collision, while still playing the ball and bouncing off the boards. |

### Mastery

Equipping a super that fills more than one of the ubu's four slots grants Super Mastery:

| Matching slots | Level | Name | Extra duration | Mastery refund |
| :--- | :--- | :--- | :--- | :--- |
| 1 | 1 | `Cannonball` | none (3.0 s) | 0% |
| 2 | II | `Cannonball II` | +0.5 s (3.5 s, 840 ticks) | 5% |
| 3 | III | `Cannonball III` | +1.0 s (4.0 s, 960 ticks) | 10% |
| 4 | Master | `Cannonball Master` | +2.0 s (5.0 s, 1200 ticks) | 20% |

For Sticky, the extra duration also extends the ball-hold limit (480 + bonus ticks).

### Refunds

When a super ends, the ubu gets its mastery refund. If the super *whiffed*, meaning it never connected (`superHit` false), it also gets a 25% whiff refund (`supers.<key>.refund`). Both are paid in `endSuper()`. A yellow card empties the meter, so a carded ubu effectively gets no refund. What counts as connecting:

- **Ball contact:** Cannonball, Sticky, Magnet (including its tractor pull) and Ghost. A touch that a fireball overpowered does not count.
- **Opponent contact:** Knockout (touching an opponent) and Shockwave (its burst triggering on an opposing skater).
- **Either:** Stalwart and Colossus.

### Super meter

- **Capacity:** 0–100% per ubu.
- **Starting meter:** at the first kickoff of a new game, each ubu's meter is set from its DNA Ubuquity: $\min(100, \text{Ubuquity} / 1020 \times 100)\%$. The `supers.meter.starting` setting replaces that with a fixed value. Kickoffs after a goal do not reset it; each ubu keeps the meter it had. Classic, or any ruleset with supers off, keeps every meter at 0.
- **No gain while super-ing:** an ubu that used a super this turn gains no meter that turn, not even teammate shares.
- **No passive gain:** there is no per-turn meter.

Gains (`METER` in `shared/ububall-match.js`). Every gain is multiplied by `rate` (0.85) and by the earner's Efficiency, squared multiplier, 0.44–2.25×:

| Event | Base gain |
| :--- | :--- |
| Ball strike | +8% |
| Check against an opponent (teammate bumps earn nothing) | +4% |
| Conceding a goal (each ubu on the conceding team) | +6% |
| Ace: scoring on the first turn of a round (the scoring team's last toucher; not own goals) | +10% |
| Save (see [Saves](#saves)) | +6% |
| Assist (see [Assists](#assists)) | +4% |

- **Anti-farming:** ball and check contacts count only at impact speed ≥ 60 px/s. Each ubu earns contact meter at most once per 1.5 s of play (360 ticks). Ball strikes and checks share that cooldown, and it carries across turns.
- **Teammate share** (`Tape-to-Tape`): whenever an ubu gains meter, each teammate receives that gain × $\text{Synergy}_\text{earner}^2 \times \text{Chemistry}_\text{teammate}^2 \times 0.28$ (squared multipliers).
- **Pass bonus:** completing a live teammate pass (≥ 140 px/s to a non-guarding receiver) gives the receiver $+4\% \times 0.85 \times \text{Synergy}_\text{passer}^2 \times \text{Chemistry}_\text{receiver}^2$, and the passer half of that.

## Fouls

`callFouls` in `shared/ububall-match.js` calls fouls at the end of every turn without a goal. The crease, corner, delay of game and penalty settings are under `mechanics.crease.*`, `mechanics.corner.*` and `mechanics.delay.*`.

### Goal camping

Each goal has a **crease**, a half-circle of radius 80 px around the centre of the goal mouth that includes the net. Each end also has an **attack zone**, from the end boards to a line across the rink at the rear kickoff spot. On the medium rink that line is at x 180 and x 820, just inside where the corners curve. An ubu is in an area when its centre is.

A team is **camping** when it has more ubus in its own crease than the larger of 1 and the number of opponents in that attack zone (crease included). Each attacker that deep allows one more defender. An active Stalwart never counts as camping.

- When a turn ends with a team camping, that team is warned.
- If the next turn also ends with it camping, every one of its ubus in the crease gets a yellow card.

### Corner stalling

Each corner has a zone anchored to its corner wall, 100 px on the medium rink. That keeps a consistent pocket depth across smaller and larger corner radii while staying clear of the goal mouth.

- When the ball's centre ends 2 turns in a row in the same corner zone, without leaving it by more than the 45 px hysteresis margin in between, that corner is warned.
- If the next turn also ends with the ball there, the team with more ubus overlapping that corner has those ubus yellow-carded. An even count cards nobody. The ball is then reset to rest at centre ice (or the nearest clear spot on the centre line) for a fresh play: responsibility, assists and last touches are cleared, and a Sticky carrier's super ends.

### Delay of game

Delay of game breaks a stalemate where nobody plays the ball. A turn counts as **dead** when it ends without a goal and the ball never got more than its own width (36 px on the medium rink) from where it began the turn. Only the ball counts: a Guard, a coasting ubu or a launch that misses the ball is not play, and creeping the ball a little each turn is still dead.

- When the ball ends 3 dead turns in a row (`mechanics.delay.stallTurns`), delay of game is warned.
- If the next turn is also dead, the ball is reset to centre ice as for corner stalling. Each side that made no challenge has its ubu nearest the ball yellow-carded. A challenge needs a launch with at least the regular ball-touch speed (15 px/s) that either touches the ball or aims directly at it with enough range. A blocked attempt counts. Guard, coast, token movement and firing away from the play do not qualify on their own.

The direct-attempt check uses the starting positions. It projects a straight launch down to touch speed under braking friction and checks whether the ball falls within the skater’s reach along that segment. This gives a close soft push credit at much less power than a rush. A bank or curve can still qualify through a real touch.

The count is kept in `fouls.deadTurns`, with the ball's starting spot for the turn in `fouls.spot` (from centre ice). Any centre-ice reset starts the count afresh. Pulse and Blitz use the same count; a Blitz turn whose planning time runs out is an idle plan and counts like any other. The CPU treats a warned turn like the others: its search adds a scenario where the opponent coasts again and counts the cards a plan would draw, so it prefers to challenge.

### Warnings lapse

A warning lapses as soon as it stops applying during play: a camping team drops to its allowance, the ball leaves the corner past its 45 px margin (which also resets the corner count), or the ball moves more than its own width (which also resets the delay of game count). It stays clear until the turn's end calls fouls again. A team that clears a warning therefore cannot be carded that turn, only warned again. A goal clears every warning.

### Yellow cards

A carded ubu loses any active super, its meter empties, its daze clears, and it returns to its kickoff spot. It sits out the next turn (or `penaltyTurns` turns in custom rules): frozen, unable to guard or arm a super, and touching nothing. Ubus, the ball and blasts pass through it.

## Goals and credit

### Ball responsibility

Responsibility (`credit` in `shared/ububall-match.js`) decides who scored, and whether a goal is an own goal. Each ubu holds a share of responsibility for the ball's current velocity. After a tick in which ubus touch the ball, the part of the new velocity carried over from the old one stays with whoever gave it. That part is the projection, as a fraction, zeroed across meaningful reversals along the goal axis. The rest is split among that tick's touchers. The responsible team is the one with the larger share.

- A glancing deflection leaves a shot with its shooter. Stopping, reversing, Sticky-grabbing or redirecting the ball takes it over. Sticky takes full credit even on soft carries, while keeping any teammate pass assist.
- A shot on goal that deflects off a passive defender, one not actively driving the ball toward its own net, stays with the shooter.
- An ubu that cleanly checks another skater straight into the ball (away from the checker's own net) takes the credit.
- A live attacking shot toward the opponent's goal also survives defender deflections for 0.5 s (120 ticks), so close-range deflected shots credit the attacker instead of becoming own goals.
- Directing the ball with Magnet assigns credit. Shockwave never moves the ball, so it assigns none. Boards do not change credit.

Responsibility carries across turns in both modes, and resets on a goal or a centre-ice reset.

### Goal calls

Every goal turns on the goal light: on Sound, the ball buries in the net, the goal light clunks on and the crowd swells, under the scorer's fanfare on Music. Each replay loop repeats it more quietly at the goal.

A goal is announced with the first matching call in place of "GOAL":

1. "OWN GOAL": the conceding team actively played the ball into its own net.
2. "HAT TRICK!": the scorer's third goal of the match (own goals do not count).
3. "FIREBALL!": scored while the ball is on fire.
4. "ONE-TIMER!": scored on the first touch within 1.2 s (288 ticks) of a teammate's pass (≥ 180 px/s), or of a Wall Give-and-Go self-Snap.
5. "BANK SHOT!": the ball came off the boards after its last attacking touch.
6. "SNIPE!": the scorer's last touch was in its own half.
7. "REBOUND!": within 1 s (240 ticks) of a save by the conceding team.
8. "ACE!": scored on the first turn of a round.

The call appears over centre ice with the scorer's face and name, and the assist on its own line beneath. A goal clears the "Launch!" announcement if it is still showing.

### Assists

The assist goes to the teammate who passed to the scorer, provided no significant opponent interception came between that pass and the scoring shot. Light poke-check grazes (impulse < 35) do not break the pass, and the scorer may touch the ball several times. The assist carries across turns. Own goals have no assist.

### Saves

An ubu makes a **save** when it touches the ball while the ball is heading into its own goal, and all of the following hold (`SAVE`):

- **On target:** from the field as it stood just before that contact, with the saver removed, the ball would have gone in touching nothing but the posts and net (no boards, no other ubu), within 1 s (240 ticks).
- **Close:** the ball is within 300 px of the centre of the goal mouth.
- **Alone:** it is a lone touch. Two ubus meeting the ball in the same tick is a scramble.
- **Kept out:** from the field just after the touch, the ball must not go on into that goal (even off the boards) before another ubu touches it. A deflection that still goes in is no save.

A save earns meter and a "Save!" callout. A save of a ball that the saver's own team was most responsible for still shows, as "Save...", but earns nothing. Opposing Iron Saves use the same on-target check before awarding defensive save stats, shots against, or save meter. Friendly Guard traps stay "Trap!" with no defensive stats.

### Big shots

A **big shot** is a lone touch by an ubu driving into the ball at 80% or more of its own full-launch speed (`BIG_SHOT`). The ball's speed does not count, so a fast ball off a still ubu is not one. Big shots set the hit-stop length below.

### MVP

MVP scoring: 3 per goal, 2 per assist or save, 1 per big or Iron save, and 0.5 per check. Fastest shot breaks ties.

## Presentation

These are the feedback rules tied to match events. Screen layout and navigation are in [rink-stage.md](rink-stage.md).

**Play faces.** Preview the six expressions at `/effects?play=assist`. The material picker changes the featured ubu's mouth finish.

| Play | Expression | Duration |
| --- | --- | ---: |
| Shot | Angled lids, gaze along the outgoing ball velocity | 250 ms |
| Goal | Happy closed eyes and a smile | 1,500 ms |
| Assist | Wink toward the scorer and a smile | 1,200 ms |
| Super activation | Pulsing iris rings and small pupils | 450 ms |
| Credited save | Relaxed lids and a smile | 600 ms |
| Shot saved | Raised inner lids, downward gaze and a frown | 650 ms |

The shot face follows a strike, Snap, wrist shot or a driving touch that sends the ball away at 180 px/s or faster. Soft carries, traps and guards are excluded. A super reacts once when activated. A save pairs the defender with the opposing team's last toucher. Friendly traps and own goals receive no save or goal celebration. Recoil plays first and pauses a play face, except that goals and assists appear immediately.

Smiles activate the lower two mouth corners and frowns the upper two. Each uses the original straight or curved cut for that corner, including normally inactive corners. Both keep the mouth position, size, notch, opening and material. Shots and supers keep the resting mouth. All faces are temporary and respect reduced motion.

**Uboids.** A [custom front](special-editions.md#expressions-and-artwork-history) can use six optional play images and five optional impact images. They follow the same event timing and priority and rotate with the skater. Reduced motion leaves the resting face in place.

**Impact faces.** Each ubu reacts to its own recoil. Skater collisions use each body's normal knockback, ball contacts use the contact impulse divided by the skater's mass, and boards, posts and nets use the change in velocity perpendicular to the surface. Contacts below 60 px/s closing speed and recoil below 280 px/s leave the face alone.

| Minimum recoil (px/s) | Expression | Duration |
| ---: | --- | ---: |
| 280 | Blink, original mouth | 115 ms |
| 450 | Blink, small O | 175 ms |
| 650 | Blink, big O | 235 ms |
| 900 | Blink, wobbling peanut mouth | 330 ms |
| 1,300 | Counter-rotating spiral eyes, wobbling peanut mouth | 500 ms |

During a blink, a line replaces each iris and pupil. Blink lines and spirals use each pupil's own material. The O and peanut mouths keep the ubu's mouth material, straight or curved corner cuts, lip notch and horizontal opening. Both peanut lobes squash and stretch in sync around a centered waist. The opening scales with the full mouth width. Only a stronger stage interrupts a reaction. Hit-stop freezes the expression, and reduced motion disables it. The face has no effect on daze, stun or play. Preview each stage at `/effects?impact=peanut`.

**Callouts:** "Save!" or "Save..." over a saver, "Big save!" on an Iron Save (with a metallic steam hiss and steam ring), "Trap!" on a friendly or self trap, and "Spin strike!" on a Spin strike. A Spin strike also gets a twirling sound, swirl-blade shockwaves and a twirl vortex over the striker, on top of the point-blank strike's impact ring and bullwhip sound.

**Hit-stop** (`HIT_STOP`, `BIG_SHOT`), with a slight rink shake. The longest that applies is used:

| Length | Triggers |
| :--- | :--- |
| 35 ms | a burning ball touches an ubu |
| 40 ms | a hard ball–post ring (≥ 300 px/s) |
| 60 ms | a real save (not "Save..."), a point-blank strike, a Snap one-timer, or a big shot |
| 100 ms | a save of a big shot; a point-blank strike or Snap that is also a big shot; or a big shot that will travel at least a rink height (480 px) untouched (boards allowed) |
| 150 ms | an Iron Save or friendly trap, or a big shot whose own path (ignoring ubus, stopping at the boards) goes into a goal |
| 200 ms | a scored goal |

**Guard preview:** while planning, a Guard badge turns iron when the predicted turn's burning ball would hit that ubu and not beat it. That covers both an opponent's fireball (an Iron contact) and a teammate's, such as a Cannonball sent into a guarded teammate.

**Daze:** an ubu dazed past 15% shows a turning swirl above it and a "Dazed" note on its card with the launch cut.

**Super sounds:** each super has a short, soft sound. Stalwart clanks like steel, Knockout lands a hard hit, Sticky squishes, Cannonball explodes, Magnet hums like a wobbling tractor beam while it pulls, Colossus crashes like thunder, Shockwave zaps, and Ghost wobbles high and fast.

**Fouls:**

- The crease and attack-zone lines are drawn dashed, like the centre line.
- A warning lights a goal-judge lamp on the boards: beside the net for goal camping, on the corner's curve for corner stalling, and at both ends of the centre line for delay of game. The lamp pulses amber and the zone glows amber with it: the crease, the corner pocket, or the circle the ball must leave. Each ubu it would card gets a pulsing amber rim and an `alert-triangle` at its top right.
- While planning, a warning the planned turn is predicted to clear (with opponents held still) turns its lamp and zone green. Each offending ubu predicted to get its centre out of the crease shows a green rim and check instead of its alert, as does every corner offender when the ball is predicted out of the corner. Under delay of game, a side's nearest ubu shows the check when the ball is predicted to move or that side plans a qualifying challenge.
- Tapping a warning's lamp, in a match or the demo, opens a short explanation over the far half of the rink. It names the sides as the scoreboard does (You, CPU, the opponent's or a demo team's name), and gives the count against the allowance, what must happen this turn to clear it, and what happens if it doesn't, closed with Got it. Meanwhile the rink lights the crease and attack zone, the corner, or (for delay of game) the circle the ball must leave, and rings the ubus that count. The explanation updates as the field changes and closes once the warning lapses. While it is open, local play and the demo hold still.
- A new warning switches its lamp on with a relay click and a soft two-note alert. A card sounds a light whistle while the lamps that were lit flash red three times and go dark.
- A carded ubu is drawn faded, without its reach ring, with a yellow card at its top right.
- The scorebug's event tab calls each card, new warning and centre-ice reset ("Corner reset" or, for delay of game, "Centre-ice reset"). It also calls a power play for the side with more ubus on the ice while the other sits out cards. On phones, where the turn status sits in a row under the score, the tab covers that row while it shows rather than the rink or the dock.
- The box score counts each ubu's yellow cards. A goal replay shows an ubu carded during it faded with its card.

**Goal replays and full time:** During play, tap the rink to continue from a goal replay. A prompt appears after one cycle or three seconds, whichever comes first. The final goal plays once with centre ice clear for the winning touch. The result poster then announces the winner. View results opens it early locally. Online the server holds both players through the first cycle.

The result is a poster of the winning side's best three, the MVP in front, each with what they led the match in (saves, goals, assists, checks or shot speed). After a draw it has the best of each side. Up to three awards beside the score say how it was won and where the series or tournament stands. Press an ubu for its numbers and plays. If the other side earned MVP, the **Box score** key shows that ubu and opens on its line. The result names the mode, goal target and CPU level when applicable.

**Box score** opens the match as a newspaper. The front page has the goals, everyone's numbers and a picture that plays each goal, save and shot off the post on the real rink, without sound. The next page is the complete game log. **At save** freezes a credited save. On a goal with a known shooter and opponent, **At closest** freezes the closest approach to the ball after the final touch. Both show the two plans for that turn and the recorded trails. **Save video** exports the play in the picture as an MP4, and its menu saves a clip or plays on from that turn. **Replay** shows the whole match in the theater and comes back to the result. The pin keeps an automatic save in the library. Tournament recordings stay in the bracket. **Play from here** starts with blank plans, including Guard. A saved retry shows its starting turn and links to the original while it remains on the device. The CPU level and retry link are local history details and do not change exported recordings. Consecutive rematches count series wins for this session.

**Share** on the result offers a Team photo, Faceoff or Match ticket as a PNG. The preview uses the match lineups and final score. You can download it, copy it or use the device share sheet where supported.

Under **Audio** in Settings, Interface sets the level for buttons, knobs, switches, lineup changes, replay controls and result cues. Buttons make a soft thock. Deep keys such as Start and Resume sound lower. Hover is silent. The tournament champion's team fanfare uses Music. **Display** lets you turn on Reduced motion for the game. The device's reduced motion preference always takes precedence.

Knobs make a quiet low knock, firmer at full power and when spin reaches or crosses zero. The clicks do not change aiming precision. Tap a switch row or swipe the grip to turn a setting on or off. Each direction has its own snap. Placing or swapping an ubu makes a clack and removing one makes a lighter sound.

On supported native devices, **Haptics** controls vibration independently of audio. Ordinary keys, switches, lineup changes and firm knob stops give a light tap. Deep keys give a medium tap. Ordinary knob clicks have no vibration.

## Other DNA fields

These DNA fields do not affect match physics. Their encoding is in [dna.md](dna.md).

**Personality** (four 6-bit axes, 0–63, neutral 31.5) gives each CPU-controlled team a style. It shapes the initial approach and support lanes, then breaks close ties with a bounded preference. The CPU level sets the search budget and risk (see [cpu-simulation.md](cpu-simulation.md)).

| Axis | Low (0) | High (63) |
| :--- | :--- | :--- |
| `Aggression` | holds back as a crease anchor | forechecks aggressively |
| `Creativity` | direct, straight-line strikes | bank shots and heavy-curve tricks |
| `Teamwork` | solo shooter | dedicated passer |
| `Clutch` | cautious when trailing or tied at match point | surges for the win when trailing or tied at match point |

**Archetype descriptors** (`shared/ubu-archetype.js`): every decoded ubu gets a deterministic `<Adjective> <Noun>` subtitle alongside its ubunym, from 7,290 combinations, with no runtime randomness.

- **Adjective (81 words):** each personality axis maps to Low (0–20), Medium (21–42) or High (43–63). Aggression × Teamwork picks one of 9 families; Creativity × Clutch picks one of its 9 slots.
- **Noun (90 words):** ten 9-slot families, 4 core families (Movement, Physical, Engagement, Super) and all 6 two-family hybrids, are scored against the 15 raw gameplay stats. Scoring uses salience-weighted squared error, `1 + 1.5 × |target − 127.5| / 127.5`, normalized over the profile's specified stats. It adds a worst-stat guard (`0.45 × max squared error`) and soft off-axis neutrality (`0.15 × mean squared distance from 127.5` across unspecified stats), then subtracts fixed optimal-transport dual biases calibrated for near-equal `1/90` rarity. Ties go to the lowest slot.

**Voice and goal anthem** (bits 534–661) drive each ubu's Web Audio voice, goal fanfare and two-bar anthem. [dna.md](dna.md#voice-and-goal-anthem) specifies every field and value list. [Special Editions](special-editions.md) can revise the voice and arrangement or play an uploaded clip once or in a loop during a goal celebration. If a clip is unavailable, playback uses the composed anthem. The owner’s selected version also determines the material overlay on custom images.
