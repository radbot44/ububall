# Match rules and the rules file

`shared/ububall-rules.js` holds every match setting in one schema (`FIELDS`). That schema provides the standard values, validation, editor labels and help, and the import/export rules files. Every match plays by a frozen ruleset resolved from it, and `shared/ububall-match.js` reads the ruleset it was given (`rulesFor`, `turnTicks`, `timedTurns`, `planningMilliseconds`, `equalStats`, `supersOn`, `goalsToWin`).

This document covers the schema, the file format, validation and what each setting controls. What the mechanics themselves do is in [ububall.md](ububall.md).

## Versions

Three versions are kept apart:

- **Physics** (`P.VERSION`, defined in `shared/physics/constants.js`) covers how a turn plays out. Replays re-simulate against it.
- **Replay container**: the `.ububall` `format` (see [ububall-file.md](ububall-file.md)).
- **Rules**: `FORMAT` (currently 1) is the layout of a rules file. `DEFAULTS` (currently 7) names the standard value of every setting.

Bump `DEFAULTS` when a setting is added or a standard value changes. Each field records its standard value by the defaults version it took effect in (`standard: { 3: 0.85 }`), so rules written against an older defaults version keep resolving to the game they described. A setting is available from the first version in its `standard` map. A rules file always carries its complete effective settings, so it plays the same after built-ins or defaults change.

| Defaults | Added |
| --- | --- |
| 1 | The core settings: victory goals, planning clock, turn end and length, stats mode, supers switch, rosters and formations, rink, goals and ice friction |
| 2 | No settings were added or changed. Legacy format 6 replays, which predate embedded rules, resolve their mode against defaults 2. |
| 3 | The full tuning schema: the other victory settings, stat strength, the super meter and each super, ball, ubu, contact, surfaces, Guard and Iron, fire, drafting, daze and checks, passing, rim moves, fouls, saves and stat balance. `victory.goals` can be Off from defaults 3. |
| 4 | Ball control: Soft Touch, Cradle Cut, Nose Slipstream and Self-Trap (`mechanics.dribble.*`) |
| 5 | Pocket Orbit and Wrist Snap (`mechanics.dribble.pocketMaxGap`, `orbit*`, `wrist*`) |
| 6 | Wall Give-and-Go (`mechanics.dribble.wallSnap`) |
| 7 | Delay of game (`mechanics.delay.*`) |

No setting has changed its standard value since it was added.

## Built-in rulesets

| Id | Changes from Standard |
| --- | --- |
| `standard` | none |
| `classic` | `stats.mode` `equal`, `supers.enabled` Off |
| `pulse` | `turn.end` `time` (240 ticks) |
| `blitz` | `planning.milliseconds` 5000 |

Classic, Pulse and Blitz combine freely, always named in that order (`classic-pulse`, `pulse-blitz`, `classic-pulse-blitz`…), for 8 built-ins. Ids are stable; names are display text. `test/ububall-rules.test.js` checks the built-ins against the match modes, and `test/ububall-replay.test.js` locks how every mode plays through to its winner.

## Rules file

A rules file is JSON of at most 16,384 characters. This example is a defaults 2 Pulse file, which shows the core settings. Current exports use defaults 6 and include every setting.

```json
{
  "type": "ububall-rules",
  "format": 1,
  "defaults": 2,
  "name": "Pulse",
  "settings": {
    "victory": { "goals": 5 },
    "planning": { "milliseconds": null },
    "turn": { "end": "time", "ticks": 240 },
    "stats": { "mode": "dna" },
    "supers": { "enabled": true },
    "roster": {
      "left": { "count": 3, "formation": null },
      "right": { "count": 3, "formation": null }
    },
    "rink": { "width": 880, "height": 480, "corner": 100 },
    "goals": {
      "left": { "width": 140, "offset": 0, "depth": 38, "crease": 80 },
      "right": { "width": 140, "offset": 0, "depth": 38, "crease": 80 }
    },
    "ice": { "ballFriction": 85, "ubuFriction": 100 }
  }
}
```

- `toFile(rules, name)` writes every effective setting. `fromFile(text)` returns `{ name, rules }`.
- On import, a missing setting takes the standard value of the file's `defaults` version. The file is refused for any of these: a `type` other than `ububall-rules`, a `format` other than 1, a `defaults` newer than this build, an unknown top-level field or setting key, a value of the wrong type or out of range, or any [problem](#combined-checks).
- `name` is optional display text: at most 60 characters after Unicode normalization (NFC) and whitespace collapsing. It is not an identifier.
- `changes(rules)` lists the settings that differ, by effective value, from the standard game of the rules' own defaults version. A setting edited and then reset counts as unchanged. `same(a, b)` compares two rulesets by effective value.
- `encodeCode(rules, name)` / `decodeCode(code)` pack only the sparse `changes(rules)` diff and `defaults` version into a schema-indexed binary `r2.` base64url string (at most 4,096 characters; `r1.` JSON codes remain accepted) for `/?r=r2....` (or `/?rules=...`) share links, which open directly in the Custom rules editor. `FIELDS` order is append-only so `r2.` field indices stay permanent.

## Validation

### Single settings

Each setting has its own range, listed in the [settings reference](#settings-reference). Counts, ticks, turns and settings marked `int` must be whole numbers. A nullable setting accepts `null`, shown as Off, Untimed, All, From rating or Automatic, and `victory.goals` accepts `null` only from defaults 3. A formation is an array of `{x, y}` points, one per ubu.

### Combined checks

`problems(settings, { radii })` lists the combinations no single range can refuse, naming the settings involved. `resolve` refuses rules with any of them. The checks are:

- No way for the match to end: `victory.goals`, `victory.time` and `victory.turns` are all Off.
- The full hot drive speed is not above the minimum (`mechanics.fire.driveMax` ≤ `driveMin`, while fire is on).
- The corners are too big for the rink.
- A goal does not sit on the straight end boards, or is too narrow for the ball (opening < ball diameter + 4 px).
- A crease reaches the middle of the rink (radius > half the rink width − 40 px).
- A manual formation has the wrong number of spots, or a spot outside its own half, too close to the boards or ball, or overlapping another ubu.
- An automatic roster cannot fit legally in its half for the actual collision radii.

The roster checks use the ball and actual ubu radii at match setup.

## Worlds and rosters

Rink, goal and ice settings, together with every tuning setting that differs from standard (`ball`, `ubu`, `contact`, `surfaces`, `mechanics`, `balance`, `supers` and `stats.strength`), make a physics world (`Rules.world`). `ububall-physics.js` builds and caches one physics instance per world (`P.forWorld`); the exported instance is Standard's. `ububall-cpu.js` builds one CPU per physics instance (`C.forRules`), and `C.plan` uses the state's rules. Matches carry their rules as `state.rules`, and `M.physics(P, rules)` gives their physics.

`roster` counts define the team layout (`Rules.rosterLayout`: `counts`, `starts`, `ends`, `skaters`, `ball`, `total`, `standard`). Rink coordinates keep the top-left corner of the ice at (60, 60) for every rink size. Automatic kickoff spots adapt to the rink and team count, and 3v3 keeps the canonical Standard positions. Manual formations store rink coordinates independently of owned lineups.

Ballistic CPUs check whether their model supports a ruleset (`C.modelSupportsRules`). The format 2 Standard and Pulse specialists, and the general format 2 model, play only the standard 3v3 world with goals as the only victory condition. A format 3 Custom Ballistic model plays any ruleset within the rules families it was trained on (see [cpu-simulation.md](cpu-simulation.md#custom-ballistic-ubnn-format-3)). Without a supporting model, a Ballistic CPU plans without neural guidance, as Ububall God does.

## How the settings behave

Distances use rink pixels, and tick settings use 240 ticks per second. A multiplier of 1 keeps the standard behavior. Restitution is the share of normal motion returned by a collision. Spin decay is in radians per second squared. Fire and heat speeds are multiples of the 720 px/s base launch speed.

### Winning

- **Goal target:** a team wins on reaching `victory.goals` with a lead of at least `victory.margin`. With `victory.deuce` on, once both teams are within one goal of the target, the required lead becomes at least 2.
- **Caps:** `victory.time` counts live simulation ticks, and the planning clock does not count. `victory.turns` counts completed turns across kickoffs. When a cap expires, the leading team wins by any margin. A goal on the expiry tick counts, and the goal target is checked first.
- **Tied at a cap:** `victory.tiebreak` decides. `draw` ends the match drawn. `sudden-death` lifts the caps, and the next goal wins. `margin` lifts the caps and plays on until a team leads by `victory.margin`, or by 2 if deuce is on.

### Super meter and durations

Supers use each ubu's equipped DNA super, if that super's own switch is on. The meter threshold is the amount needed to arm a super, and arming spends `supers.meter.spent` (by default the whole meter). A starting override replaces the rating-based meter at the first kickoff only, since later kickoffs keep each ubu's meter. Each super has its own active duration (at most 1920 ticks after `durationScale`) and missed-use refund. The equipped super's duration and refund add the mastery bonuses, scaled by `masteryDuration` and `masteryRefund`. Sticky has a separate carry timer. The meter stays between 0 and 100. Equalized stats and supers are independent settings.

### Guard, contact and fouls

Guard and Iron Saves have separate switches, as do checks, daze, spin strikes, drafting, passing, rim moves and ball control. Turning checks off also removes check meter and check credit. The crease allows the greater of `mechanics.crease.allowance` and the number of opponents in the attack zone. A corner warning clears when the ball leaves the corner by more than `mechanics.corner.exit`. Delay of game is warned after `mechanics.delay.stallTurns` turns in a row in which the ball never moved more than its own width. Crease, corner and delay of game penalties each sit an ubu out for their set number of following turns.

## Rules editor

The New match editor starts from the Classic, Pulse and Blitz rules turned on beside Custom, or Standard when none is on. It marks, counts and resets each setting against that base. Turning one of those rules on or off while editing moves every setting still at the old base value to the new one and keeps the others.

- Each group shows its match setup settings first and the rest on request. Groups with only fine tuning sit under a Fine tuning toggle.
- Edits stop at the edge of what `problems` allows. A change that would add a problem is refused, a number moves only as far as stays legal, and a dragged kickoff spot goes to the nearest legal place.
- Settings involved in a problem, from a loaded file say, show an alert icon.
- With "Same setup for both teams" on, the right team takes the left team's count and its formation mirrored across the centre line.
- Loading an older rules file resolves it at the current defaults, so settings the file predates take today's standard values.
- Replay Rules compares against the replay's own recorded defaults version.

## Settings reference

These tables mirror `FIELDS`, in editor order, and `npm run docs:rules` regenerates them. After adding or changing a setting, run it and commit the result; CI fails while the tables are out of date (`npm run docs:rules -- --check`). "What it does" starts with the editor label, then the editor help, or a spec description from `scripts/rules-doc.cjs` where the help is too thin.

<!-- settings-reference:begin (generated by npm run docs:rules) -->

Standard values are for defaults 7. A tick value also shows its time at 240 ticks per second, and a fire speed shows its px/s. Settings added after defaults 3 note their version.

### Clock and victory

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `victory.goals` | **Goals to win.** Score target. The winner also needs the required lead (`victory.margin`, raised to 2 by deuce). | goals | 5 | 1–25 or Off (defaults 3+) |
| `victory.time` | **Match clock.** How much live play the match gets. The clock pauses while you plan. | ticks | Off | 1–864000 or Off |
| `victory.turns` | **Turn limit.** Ends the match after this many completed turns, counted across kickoffs. | turns | Off | 1–5000 or Off |
| `victory.margin` | **Winning margin.** How many goals ahead a team must be to win by reaching the goal target. | goals | 1 | 1–5 |
| `victory.deuce` | **Deuce / Advantage.** When both teams are one goal short of the target, a team needs at least a two-goal lead to win. Applies when `victory.goals` is not Off. |  | Off | On, Off |
| `victory.tiebreak` | **Tied at the cap.** What happens if the score is tied when time or turns run out. |  | `sudden-death` | `sudden-death`, `draw`, `margin` |
| `planning.milliseconds` | **Planning clock.** Time each player has to plan a turn. CPUs are not timed. | ms | Untimed | 1000–600000 or Untimed |
| `turn.end` | **Turn ends.** `settle`: the turn runs until the ice settles, at most 2880 ticks (12 s). `time`: it stops after `turn.ticks` and carries all motion into the next turn. |  | `settle` | `settle`, `time` |
| `turn.ticks` | **Simulation time.** How long the ball and ubus can move before you plan the next turn. Applies when `turn.end` is `time`. | ticks | 240 (1 s) | 24–2880 |

### Ubu stats

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `stats.mode` | **Stats.** `dna` plays each ubu with its DNA stats. `equal` plays every ubu with neutral stats. |  | `dna` | `dna`, `equal` |
| `stats.strength` | **Stat difference strength.** How much each ubu’s own stats affect play. At zero, they all play with the same stats. Applies when `stats.mode` is `dna`. | % | 100 | 0–150 |

### Supers

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.enabled` | **Supers.** Off removes the meter and every super. |  | On | On, Off |
| `supers.meter.spent` | **Meter spent on activation.** How much of the meter is spent when you use a super. | % | All | 0–100 or All |
| `supers.meter.starting` | **Starting meter override.** How much super meter each ubu starts with. From rating uses its own rating. | % | From rating | 0–100 or From rating |
| `supers.meter.threshold` | **Activation threshold.** How full the meter needs to be before you can use a super. | % | 100 | 1–100 |
| `supers.meter.rate` | **Meter gain multiplier.** How quickly everyone earns super meter. | × | 0.85 | 0–5 |
| `supers.meter.ball` | **Ball contact gain.** How much meter an ubu can earn for hitting the ball. | % | 8 | 0–100 |
| `supers.meter.check` | **Check gain.** How much meter an ubu can earn for hitting an opponent. | % | 4 | 0–100 |
| `supers.meter.conceded` | **Conceding gain.** How much meter the defending team gets after letting in a goal. | % | 6 | 0–100 |
| `supers.meter.ace` | **Ace gain.** How much meter the scorer gets for a goal on the first launch after kickoff. | % | 10 | 0–100 |
| `supers.meter.save` | **Save gain.** How much meter an ubu earns for saving a shot. | % | 6 | 0–100 |
| `supers.meter.assist` | **Assist gain.** How much meter an ubu earns for setting up a goal. | % | 4 | 0–100 |
| `supers.meter.pass` | **Pass gain.** How much meter the receiver earns from a completed pass. | % | 4 | 0–100 |
| `supers.meter.teammate` | **Shared gain.** How much meter teammates pick up when an ubu earns meter. | × | 0.28 | 0–1 |
| `supers.meter.passerShare` | **Passer share of pass gain.** How much of the pass reward also goes to the ubu who sent it. | × | 0.5 | 0–1 |
| `supers.meter.minSpeed` | **Contact minimum speed.** How hard a hit needs to be to earn meter. | px/s | 60 | 0–1000 |
| `supers.meter.cooldownTicks` | **Contact gain cooldown.** How long an ubu waits before another hit can earn meter. | ticks | 360 (1.5 s) | 0–2400 |
| `supers.meter.durationScale` | **Super duration multiplier.** Makes all supers last longer or wear off sooner. | × | 1 | 0.1–2 |
| `supers.meter.refundScale` | **Super refund multiplier.** Changes how much meter supers return when they end. | × | 1 | 0–4 |
| `supers.meter.masteryDuration` | **Mastery duration multiplier.** Changes the extra time a super gets from mastery. | × | 1 | 0–1 |
| `supers.meter.masteryRefund` | **Mastery refund multiplier.** Changes the extra meter a super gives back from mastery. | × | 1 | 0–4 |

### Rosters and kickoff

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `roster.left.count`, `roster.right.count` | **Ubus.** Ubus on each team. Asymmetric counts are allowed. | ubus | 3 | 1–8 |
| `roster.left.formation`, `roster.right.formation` | **Formation.** Kickoff spots: `null` places a legal automatic formation; otherwise an array of `count` `{x, y}` rink coordinates in that team's own half. | px | Automatic | 1–8 spots, or Automatic |

### Rink

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `rink.width`, `rink.height` | **Rink size.** Playable size between the boards. Ubus and the ball keep their size. | px | 880, 480 | 440–1760, 240–960 |
| `rink.corner` | **Corner radius.** Corner radius. | px | 100 | 0–480 |

### Goals

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `goals.left.width`, `goals.right.width` | **Opening.** Goal opening between the posts. | px | 140 | 40–960 |
| `goals.left.offset`, `goals.right.offset` | **Position.** Goal position along the end boards, from the middle; down is positive. | px | 0 | −480–480 |
| `goals.left.depth`, `goals.right.depth` | **Depth.** Net depth behind the goal line. | px | 38 | 20–120 |
| `goals.left.crease`, `goals.right.crease` | **Crease.** Crease radius around the centre of the goal mouth. | px | 80 | 40–300 |

### Ball and ice

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `ice.ballFriction` | **Ball friction.** How quickly the ice slows the ball. | px/s² | 85 | 0–400 |
| `ice.ubuFriction` | **Ubu friction.** How quickly the ice slows ubus, as a share of standard. It also scales the Guard and Iron Guard friction caps. | % | 100 | 25–400 |
| `ball.radius` | **Ball radius.** How big the ball is. A smaller ball fits through tighter gaps. | px | 18 | 4–32 |
| `ball.mass` | **Ball mass.** How heavy the ball is. A heavier ball is harder to knock away. | mass | 1 | 0.25–6 |
| `ball.grip` | **Ball grip.** How much friction the ball has when it rubs against an ubu or the boards. | × | 0.3 | 0–1 |
| `ball.bounce` | **Ball contact restitution multiplier.** How bouncy collisions with the ball are. | × | 1 | 0–1.5 |
| `ball.drag` | **Quadratic ball drag.** How quickly fast shots lose speed as they travel. | 1/px | 0.00015 | 0–0.001 |
| `ball.curve` | **Ball curve coefficient.** How sharply the ball bends when it spins. | × | 0.06 | 0–0.25 |
| `ball.spinDecay` | **Ball spin deceleration.** How quickly the ball stops spinning. | rad/s² | 5 | 0–40 |

### Ubu movement

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `ubu.radius` | **Base ubu radius.** How big an ubu starts out before its own stats are applied. | px | 25 | 12–39 |
| `ubu.mass` | **Base ubu mass.** How heavy an ubu starts out before its own stats are applied. | mass | 3 | 0.5–15 |
| `ubu.launch` | **Launch speed.** How fast an ubu can launch before its own stats are applied. | px/s | 720 | 120–1800 |
| `ubu.traction` | **Base ice friction.** How much the ice slows a sliding ubu. | px/s² | 150 | 0–400 |
| `ubu.tractionExponent` | **Traction stat exponent.** How strongly an ubu’s Traction stat changes how quickly it slows down. | × | 0.7 | 0–2 |
| `ubu.grip` | **Base grip.** How much an ubu grips during contact with the ball, another ubu, or the boards. | × | 0.3 | 0.01–1 |
| `ubu.maxSpin` | **Maximum launch spin.** How fast an ubu can spin when launched. | rad/s | 20 | 1–60 |
| `ubu.spinDecay` | **Spin deceleration.** How quickly an ubu loses spin. | rad/s² | 5 | 0–40 |
| `ubu.settledSpinDecay` | **Settled ice spin deceleration.** Spin deceleration for any body, ubu or ball, whose own linear motion has settled. | rad/s² | 30 | 0–100 |
| `ubu.curve` | **Ubu curve coefficient.** How sharply an ubu curves while sliding and spinning. | × | 0.06 | 0–0.25 |

### Contact

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `contact.bounce` | **Body restitution.** How much two bodies bounce apart when they collide. | × | 0.88 | 0–1 |
| `contact.spinTransfer` | **Contact spin transfer.** How much a collision changes each body’s spin. | × | 1 | 0–2 |
| `contact.strikePower` | **Close strike extra speed.** How much extra ball speed a close-range strike can add. | × | 0.5 | 0–2 |
| `contact.strikeGain` | **Launch strike gain.** How much spin a launched ubu can put on the ball when it hits. | × | 1 | 0–4 |
| `contact.closeSpinGain` | **Point-blank strike gain.** How much stronger the strike can be when the ubu starts right next to the ball. | × | 2 | 0–6 |
| `contact.strikeRange` | **Close strike range in ball radii.** How far from the ball, in ball radii, an ubu can start and still get the close-strike boost (4 = 2 ball diameters). | × | 4 | 0.5–12 |
| `contact.strikeSpeed` | **Close strike minimum speed.** How fast an ubu must be moving to give the ball an extra burst of speed. | px/s | 180 | 0–1000 |
| `contact.spinStrikeOmega` | **Spin strike minimum spin.** How fast the ubu needs to spin for a close hit to count as a Spin Strike. | rad/s | 10 | 0–60 |
| `contact.strikeSpinCap` | **Ball spin limit after a strike.** The fastest a strike can make the ball spin. | rad/s | 24 | 1–80 |
| `mechanics.spinStrike.enabled` | **Enable spin strikes.** Lets a spinning ubu put extra spin or speed on the ball when it strikes. |  | On | On, Off |

### Boards, posts and net

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `surfaces.wall.restitution` | **Wall restitution.** How much speed the ball keeps when it bounces off the wall. | × | 0.82 | 0–1 |
| `surfaces.wall.ubuRestitutionCap` | **Wall ubu restitution cap.** Limits how hard an ubu can bounce off the wall. | × | 0.95 | 0–1 |
| `surfaces.wall.gripScale` | **Wall grip multiplier.** How much the wall grabs a body sliding or spinning against it. | × | 1 | 0–3 |
| `surfaces.wall.spinKeep` | **Wall spin retention.** How much spin stays after a bounce off the wall. | × | 0.5 | 0–1 |
| `surfaces.wall.meteorBank` | **Wall preserves fireball speed.** Lets a fireball keep its speed when it bounces off the wall. |  | On | On, Off |
| `surfaces.post.restitution` | **Post restitution.** How much speed the ball keeps when it bounces off the post. | × | 0.96 | 0–1 |
| `surfaces.post.ubuRestitutionCap` | **Post ubu restitution cap.** Limits how hard an ubu can bounce off the post. | × | 1 | 0–1 |
| `surfaces.post.gripScale` | **Post grip multiplier.** How much the post grabs a body sliding or spinning against it. | × | 1.45 | 0–3 |
| `surfaces.post.spinKeep` | **Post spin retention.** How much spin stays after a bounce off the post. | × | 1 | 0–1 |
| `surfaces.post.meteorBank` | **Post preserves fireball speed.** Lets a fireball keep its speed when it bounces off the post. |  | On | On, Off |
| `surfaces.net.restitution` | **Net restitution.** How much speed the ball keeps when it bounces off the net. | × | 0.6 | 0–1 |
| `surfaces.net.ubuRestitutionCap` | **Net ubu restitution cap.** Limits how hard an ubu can bounce off the net. | × | 0.95 | 0–1 |
| `surfaces.net.gripScale` | **Net grip multiplier.** How much the net grabs a body sliding or spinning against it. | × | 1 | 0–3 |
| `surfaces.net.spinKeep` | **Net spin retention.** How much spin stays after a bounce off the net. | × | 0.5 | 0–1 |
| `surfaces.net.meteorBank` | **Net preserves fireball speed.** Lets a fireball keep its speed when it bounces off the net. |  | Off | On, Off |

### Stalwart

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.stalwart.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.stalwart.enabled` | **Enable Stalwart.** Lets an ubu dig in and resist hits. |  | On | On, Off |
| `supers.stalwart.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.stalwart.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |
| `supers.stalwart.launch` | **Launch speed multiplier.** How fast an ubu can launch while this super is active. | × | 0.5 | 0–2 |
| `supers.stalwart.friction` | **Friction multiplier.** How quickly Stalwart slows down and digs in. | × | 3 | 0–8 |

### Knockout

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.knockout.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.knockout.enabled` | **Enable Knockout.** Lets an ubu stun the next opponent it hits. |  | On | On, Off |
| `supers.knockout.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.knockout.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |
| `supers.knockout.stunTurns` | **Stun duration.** How many turns the hit opponent sits out. | turns | 1 | 1–12 |

### Sticky

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.sticky.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.sticky.enabled` | **Enable Sticky.** Lets an ubu grab and carry the ball. |  | On | On, Off |
| `supers.sticky.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.sticky.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |
| `supers.sticky.holdTicks` | **Carry duration.** How long Sticky can hold the ball after grabbing it. | ticks | 480 (2 s) | 1–1920 |
| `supers.sticky.friction` | **Carrier friction multiplier.** How quickly Sticky slows down while carrying the ball. | × | 1.5 | 0–8 |

### Cannonball

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.cannonball.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.cannonball.enabled` | **Enable Cannonball.** Lets an ubu blast the ball away on contact. |  | On | On, Off |
| `supers.cannonball.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.cannonball.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |
| `supers.cannonball.impulse` | **Extra collision impulse.** How much extra force Cannonball adds when it hits the ball. | × | 1 | 0–4 |

### Magnet

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.magnet.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.magnet.enabled` | **Enable Magnet.** Lets an ubu pull a nearby ball toward itself. |  | On | On, Off |
| `supers.magnet.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.magnet.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |
| `supers.magnet.radius` | **Pull radius.** How close the ball must be before Magnet starts pulling it. | px | 190 | 1–600 |
| `supers.magnet.pull` | **Pull acceleration.** How strongly Magnet pulls the ball. | px/s² | 1000 | 0–4000 |

### Colossus

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.colossus.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.colossus.enabled` | **Enable Colossus.** Lets an ubu grow bigger and heavier. |  | On | On, Off |
| `supers.colossus.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.colossus.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |
| `supers.colossus.radius` | **Grown radius.** How big Colossus can grow. | px | 56.25 | 1–60 |
| `supers.colossus.mass` | **Grown mass.** How heavy Colossus gets once fully grown. | mass | 5.511351921 | 0.25–20 |
| `supers.colossus.growTicks` | **Growth duration.** How long Colossus takes to reach full size. | ticks | 40 (0.17 s) | 1–240 |
| `supers.colossus.launch` | **Launch speed multiplier.** How fast an ubu can launch while this super is active. | × | 0.75 | 0–2 |

### Shockwave

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.shockwave.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.shockwave.enabled` | **Enable Shockwave.** Lets an ubu blast nearby opponents away. |  | On | On, Off |
| `supers.shockwave.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.shockwave.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |
| `supers.shockwave.radius` | **Trigger and blast radius.** How close an opponent needs to get to trigger Shockwave, and how far the blast reaches. | px | 170 | 1–500 |
| `supers.shockwave.force` | **Blast impulse.** How hard the first Shockwave pushes opponents away. | mass·px/s | 1100 | 0–4000 |
| `supers.shockwave.repel` | **Repel acceleration.** How strongly Shockwave keeps pushing nearby opponents after the first blast. | px/s² | 550 | 0–3000 |

### Ghost

Apart from the switches themselves and where noted, these settings apply only when `supers.enabled` is On and `supers.ghost.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `supers.ghost.enabled` | **Enable Ghost.** Lets an ubu pass through opponents. |  | On | On, Off |
| `supers.ghost.ticks` | **Active duration.** How long this super can stay active. | ticks | 720 (3 s) | 1–1920 |
| `supers.ghost.refund` | **Missed super refund.** How much meter you get back when the super ends without connecting. | % | 25 | 0–100 |

### Guard and Iron saves

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.guard.enabled` | **Enable guard.** Lets an ubu brace for a hit instead of launching. |  | On | On, Off |
| `mechanics.guard.brake` | **Guard motion retained at launch.** How much slide and spin an ubu keeps when it switches to Guard. Applies when `mechanics.guard.enabled` is On. | × | 0.25 | 0–1 |
| `mechanics.guard.boost` | **Guard stat multiplier.** How much Guard boosts an ubu’s reach, grip on the ice, and ability to take a hit. Applies when `mechanics.guard.enabled` is On. | × | 1.25 | 1–2 |
| `mechanics.guard.reachCap` | **Guard reach cap floor.** Keeps the reach limit from being too low for small ubus on Guard. Applies when `mechanics.guard.enabled` is On. | px | 37.5 | 1–60 |
| `mechanics.guard.frictionCap` | **Guard friction cap.** Limits how quickly a guarding ubu can slow down on the ice. Applies when `mechanics.guard.enabled` is On. | px/s² | 225 | 1–900 |
| `mechanics.guard.statCap` | **Guard strength and stability cap.** Caps how much Guard can improve hitting power and resistance to hits. Applies when `mechanics.guard.enabled` is On. | × | 1.5 | 1–4 |
| `mechanics.guard.bounceFloor` | **Guard minimum bounce.** Sets the least an ubu can bounce when guarding. Applies when `mechanics.guard.enabled` is On. | × | 0.6666666667 (2/3) | 0–1 |
| `mechanics.guard.bounce` | **Guard bounce scale.** Changes how much an ubu bounces while guarding. Applies when `mechanics.guard.enabled` is On. | × | 0.75 | 0–1 |
| `mechanics.guard.fireResistance` | **Guard fire resistance.** How well a guarding ubu stands up to a fireball. Applies when `mechanics.guard.enabled` is On. | × | 2 | 0–10 |
| `mechanics.iron.enabled` | **Enable Iron saves.** Lets a guarding ubu stop an opponent’s fireball with an Iron Save, and trap a teammate’s fireball or fast pass. |  | On | On, Off |
| `mechanics.iron.boost` | **Iron Guard stat multiplier.** How much stronger an ubu’s Guard gets after an Iron Save. Applies when `mechanics.iron.enabled` is On. | × | 1.5 | 1–3 |
| `mechanics.iron.cooldown` | **Iron save cooldown.** How long an ubu waits before it can make another Iron Save. Applies when `mechanics.iron.enabled` is On. | ticks | 48 (0.2 s) | 0–2400 |
| `mechanics.iron.frictionCap` | **Iron Guard friction cap.** Limits how quickly an ubu in Iron Guard can slow down. Applies when `mechanics.iron.enabled` is On. | px/s² | 270 | 1–900 |
| `mechanics.iron.statCap` | **Iron strength and stability cap.** Caps hitting power and resistance to hits after an Iron Save. Applies when `mechanics.iron.enabled` is On. | × | 2 | 1–5 |
| `mechanics.iron.bounceFloor` | **Iron minimum bounce.** Sets the least an ubu can bounce while in Iron Guard. Applies when `mechanics.iron.enabled` is On. | × | 0.4 | 0–1 |
| `mechanics.iron.bounce` | **Iron bounce scale.** Changes how much an ubu bounces while in Iron Guard. Applies when `mechanics.iron.enabled` is On. | × | 0.5 | 0–1 |
| `mechanics.iron.ballKeep` | **Motion retained after an Iron Save.** How much movement and spin the ball and the saver keep after the stop. Applies when `mechanics.iron.enabled` is On. | × | 0.1 | 0–1 |
| `mechanics.iron.fireResistance` | **Iron Guard fire resistance.** How well an ubu in Iron Guard stands up to another fireball. Applies when `mechanics.iron.enabled` is On. | × | 4 | 0–10 |
| `mechanics.iron.blastRadius` | **Iron blast radius.** How far the burst from an Iron Save reaches. Applies when `mechanics.iron.enabled` is On. | px | 85 | 0–300 |
| `mechanics.iron.blastForce` | **Iron blast impulse.** How hard an Iron Save pushes nearby ubus away. Applies when `mechanics.iron.enabled` is On. | mass·px/s | 400 | 0–2000 |
| `mechanics.iron.blastTeammate` | **Teammate share of Iron blast.** How much of the Iron Save’s push teammates feel. Applies when `mechanics.iron.enabled` is On. | × | 0.4 | 0–1 |
| `mechanics.iron.friendlySpeed` | **Friendly trap pass speed.** How fast a teammate’s pass has to be for a guarding ubu to trap it. Applies when `mechanics.iron.enabled` is On. | px/s | 175 | 0–1500 |
| `mechanics.saves.range` | **Save credit range from goal.** How close a stop needs to be to the goal to count as a save. | px | 300 | 1–900 |
| `mechanics.saves.ticks` | **Save flight horizon.** How far ahead the game looks to decide whether a stopped shot would have gone in. | ticks | 240 (1 s) | 1–720 |

### Fire and heat

Apart from the switches themselves and where noted, these settings apply only when `mechanics.fire.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.fire.enabled` | **Enable fire.** Lets fast shots catch fire and hit harder. |  | On | On, Off |
| `mechanics.fire.orange` | **Orange heat speed.** How fast the ball has to move before it glows orange. | × launch | 0.75 (540 px/s) | 0–3 |
| `mechanics.fire.red` | **Red heat speed.** How fast the ball has to move before it glows red. | × launch | 1 (720 px/s) | 0–3 |
| `mechanics.fire.redHot` | **High heat speed.** How fast the ball has to move to reach the hottest glow before ignition. | × launch | 1.111111111 (800 px/s) | 0–3 |
| `mechanics.fire.threshold` | **Fire activation speed.** How fast the ball needs to move to start catching fire. | × launch | 1.166666667 (840 px/s) | 0.1–4 |
| `mechanics.fire.sustain` | **Sustaining fire speed.** How fast a fireball needs to keep moving to stay lit. | × launch | 0.7 (504 px/s) | 0–3 |
| `mechanics.fire.ticks` | **Ignition delay.** How long a shot must stay fast enough to catch fire. | ticks | 60 (0.25 s) | 1–480 |
| `mechanics.fire.curve` | **Fireball curve coefficient.** How sharply a spinning fireball curves. | × | 0.08 | 0–0.25 |
| `mechanics.fire.driveMin` | **Minimum hot drive speed.** How fast an ubu must move into a fireball to help it keep its speed. | px/s | 60 | 0–1000 |
| `mechanics.fire.driveMax` | **Full hot drive speed.** How fast an ubu must move into a fireball to give it the full drive boost. | px/s | 140 | 1–1500 |
| `mechanics.fire.strength` | **Fireball impact strength.** How easily a fireball can power through an ubu. | × | 2.8 | 0–8 |
| `mechanics.fire.minImpactSpeed` | **Fire and Iron impact speed threshold.** Below this ball speed, contact can’t trigger a fireball plow or an Iron Save. | px/s | 50 | 0–800 |
| `mechanics.fire.plowBlend` | **Plow effective mass blend.** How much a fireball acts like a heavier ball when it barrels through an ubu. | × | 4 | 0–10 |

### Drafting

Apart from the switches themselves and where noted, these settings apply only when `mechanics.drafting.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.drafting.enabled` | **Enable drafting.** Lets an ubu glide farther by following close behind another ubu. |  | On | On, Off |
| `mechanics.drafting.minLeadSpeed` | **Leader minimum speed.** How fast the front ubu has to move for another ubu to draft behind it. | px/s | 240 | 0–1500 |
| `mechanics.drafting.minSpeed` | **Follower minimum speed.** How fast the following ubu has to move to start drafting. | px/s | 110 | 0–1500 |
| `mechanics.drafting.maxGap` | **Drafting gap.** How far behind another ubu you can be and still draft. | px | 95 | 1–400 |
| `mechanics.drafting.minAlign` | **Minimum alignment cosine.** How straight you need to follow the ubu ahead. Higher values demand closer alignment. | × | 0.8 | 0–0.99 |
| `mechanics.drafting.frictionCut` | **Friction reduction.** How much more freely an ubu glides while drafting. | × | 0.4 | 0.01–0.99 |
| `mechanics.drafting.exp` | **Pack Draft stat exponent.** How strongly teammate stats affect the extra glide from drafting together. | × | 0.5 | 0–2 |
| `mechanics.drafting.maxCut` | **Maximum Pack Draft reduction.** Caps how much drafting behind a teammate reduces friction. | × | 0.65 | 0–0.99 |

### Daze and checks

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.daze.enabled` | **Enable daze.** Lets hard hits slow an ubu’s next launch. |  | On | On, Off |
| `mechanics.daze.speed` | **Minimum knock speed.** How hard a hit must be to daze an ubu. Applies when `mechanics.daze.enabled` is On. | px/s | 250 | 0–1500 |
| `mechanics.daze.scale` | **Daze per knock speed divisor.** How quickly daze builds from hard hits. Higher values make each hit daze less. Applies when `mechanics.daze.enabled` is On. | px/s | 2850 | 100–10000 |
| `mechanics.daze.hit` | **Maximum daze per hit.** Caps the daze a single hit can cause. Applies when `mechanics.daze.enabled` is On. | × | 0.2 | 0–0.9 |
| `mechanics.daze.free` | **Daze without speed loss.** How much daze an ubu can take before its next launch slows down. Applies when `mechanics.daze.enabled` is On. | × | 0.15 | 0–0.9 |
| `mechanics.daze.max` | **Maximum daze.** Caps how much daze can build up before an ubu launches again. Applies when `mechanics.daze.enabled` is On. | × | 0.4 | 0.01–0.95 |
| `mechanics.checks.enabled` | **Enable checks.** Turns on check credit and extra grip for glancing hits. |  | On | On, Off |
| `mechanics.checks.minRelSpeed` | **Hip clip minimum relative speed.** How hard two opponents must meet for a glancing hit to count as a Hip Clip. Applies when `mechanics.checks.enabled` is On. | px/s | 210 | 0–1500 |
| `mechanics.checks.glanceRatio` | **Hip clip tangent to normal speed ratio.** How glancing a hit needs to be to count as a Hip Clip. Applies when `mechanics.checks.enabled` is On. | × | 1.05 | 0–3 |
| `mechanics.checks.gripBoost` | **Hip clip grip bonus.** How much extra grip a glancing Hip Clip gets. Applies when `mechanics.checks.enabled` is On. | × | 0.55 | 0–3 |
| `mechanics.checks.minKnock` | **Check credit minimum knock.** How hard an ubu must knock an opponent away to get credit for a check. Applies when `mechanics.checks.enabled` is On. | px/s | 250 | 0–1500 |
| `mechanics.checks.wideStance` | **Wide Stance stat exponent.** How strongly Stability helps an ubu resist spin from a glancing check. Applies when `mechanics.checks.enabled` is On. | × | 1 | 0–2 |

### Passing and Snap

Apart from the switches themselves and where noted, these settings apply only when `mechanics.passing.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.passing.enabled` | **Enable passing.** Lets teammates earn pass credit and turn a quick pass into a Snap shot. |  | On | On, Off |
| `mechanics.passing.minPassSpeed` | **Snap incoming speed.** How fast a pass must be moving to set up a Snap shot. | px/s | 180 | 0–1500 |
| `mechanics.passing.minDrive` | **Snap drive speed.** How fast the receiver must move into the pass to turn it into a Snap shot. | px/s | 140 | 0–1500 |
| `mechanics.passing.redirect` | **Snap redirect strength.** How much extra speed a Snap shot can add to a pass. | × | 0.35 | 0–2 |
| `mechanics.passing.heatTicks` | **Snap heat bonus.** How much a Snap shot speeds up the ball catching fire. | ticks | 30 (0.13 s) | 0–480 |
| `mechanics.passing.snapExp` | **Tape-to-Tape stat exponent.** How strongly the passer’s and receiver’s stats affect a Snap shot. | × | 0.75 | 0–2 |
| `mechanics.passing.minCreditSpeed` | **Pass credit minimum speed.** How fast the ball must be moving for a pass to count. | px/s | 140 | 0–1500 |
| `mechanics.passing.snapEnergy` | **Maximum skater energy share transferred on Snap.** Caps how much speed the receiver can give up to boost a Snap shot. | × | 0.45 | 0–1 |

### Rim moves

Apart from the switches themselves and where noted, these settings apply only when `mechanics.rim.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.rim.enabled` | **Enable rim.** Lets ubus use spin to slide around rounded corners. |  | On | On, Off |
| `mechanics.rim.maxNormal` | **Rim maximum normal speed.** How hard an ubu can hit the corner head-on and still ride along it. | px/s | 190 | 0–1500 |
| `mechanics.rim.minTangent` | **Rim minimum tangent speed.** How fast an ubu must slide along the corner to ride it. | px/s | 150 | 0–1500 |
| `mechanics.rim.bounceScale` | **Rim bounce scale.** How much an ubu bounces away from the boards during a rim move. | × | 0.35 | 0–1 |
| `mechanics.rim.spinKeep` | **Rim spin retention.** How much an ubu keeps spinning as it rides a corner. | × | 0.92 | 0–1 |
| `mechanics.rim.checkGrip` | **Counter-rim grip multiplier.** How much the boards grab an ubu spinning against the direction of its slide. | × | 1.25 | 0–3 |

### Ball control

Apart from the switches themselves and where noted, these settings apply only when `mechanics.dribble.enabled` is On.

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.dribble.enabled` | **Enable ball control.** Lets ubus carry, orbit, shield, and snap-release the ball with Soft Touch, Pocket Orbit, Cradle Cut, Wrist Snap, Nose Slipstream, and Guard Self-Traps. Defaults 4+. |  | On | On, Off |
| `mechanics.dribble.softMaxClosing` | **Soft Touch max closing speed.** Highest closing speed that still blends into a Soft Touch cushion. Defaults 4+. | px/s | 360 | 0–1500 |
| `mechanics.dribble.softFullClosing` | **Soft Touch full-cushion speed.** Closing speed at or below which Soft Touch reaches its softest bounce. Defaults 4+. | px/s | 280 | 0–1500 |
| `mechanics.dribble.softBounce` | **Soft Touch minimum bounce.** Ball rebound coefficient on a full Soft Touch. Defaults 4+. | × | 0.1 | 0–1 |
| `mechanics.dribble.cradleMinOmega` | **Cradle Cut minimum spin.** Minimum skater spin needed to hook the ball with a Cradle Cut. Defaults 4+. | rad/s | 4 | 0–24 |
| `mechanics.dribble.cradleMinGlance` | **Cradle Cut minimum glance ratio.** Minimum tangent-to-normal speed ratio for a glancing Cradle Cut. Defaults 4+. | × | 0.2 | 0–3 |
| `mechanics.dribble.cradleMaxNormal` | **Cradle Cut max normal speed.** Highest head-on impact speed that can still trigger a Cradle Cut. Defaults 4+. | px/s | 420 | 0–1500 |
| `mechanics.dribble.cradleBounceScale` | **Cradle Cut bounce scale.** How much a full Cradle Cut softens the normal bounce off the ball. Defaults 4+. | × | 0.25 | 0–1 |
| `mechanics.dribble.cradleSpinShare` | **Cradle Cut same-sign spin share.** Share of the skater’s spin transferred as same-sign curve on a Cradle Cut. Defaults 4+. | × | 0.78 | 0–1.5 |
| `mechanics.dribble.cradleSpinKeep` | **Cradle Cut skater spin retention.** Share of skater spin kept through a Cradle Cut. Defaults 4+. | × | 0.92 | 0–1 |
| `mechanics.dribble.cradleTangential` | **Cradle Cut flank carry match.** How strongly a Cradle Cut matches the ball’s flank speed to the skater. Defaults 4+. | × | 0.62 | 0–1 |
| `mechanics.dribble.wakeMaxGap` | **Nose Slipstream max gap.** How close the striker must stay behind the ball for Nose Slipstream toe-drag. Defaults 4+. | px | 54 | 0–200 |
| `mechanics.dribble.wakeMaxSpeed` | **Nose Slipstream max ball speed.** Highest ball speed where Nose Slipstream keeps the ball from out-coasting its carrier. Defaults 4+. | px/s | 380 | 0–1500 |
| `mechanics.dribble.wakeDrag` | **Nose Slipstream drag multiplier.** How strongly Nose Slipstream matches the ball’s braking to its carrier. Defaults 4+. | × | 1.5 | 0–5 |
| `mechanics.dribble.selfTrapMinSpeed` | **Self-Trap minimum speed.** Minimum ball or closing speed for Guard to dead-stop your own rolling ball. Defaults 4+. | px/s | 40 | 0–1500 |
| `mechanics.dribble.selfTrapKeep` | **Self-Trap retained motion.** Share of speed and spin kept after a Guard Self-Trap. Defaults 4+. | × | 0.1 | 0–1 |
| `mechanics.dribble.pocketMaxGap` | **Pocket possession max gap.** How close an uncontested slow ball must be at launch for Pocket Orbit or Wrist Snap. Defaults 5+. | px | 24 | 0–96 |
| `mechanics.dribble.orbitTicks` | **Pocket Orbit duration.** How long a soft launch rolls and tethers a pocketed ball around the skater. Defaults 5+. | ticks | 240 (1 s) | 0–480 |
| `mechanics.dribble.orbitRate` | **Pocket Orbit roll rate.** How quickly a pocketed ball rolls around the skater’s circumference toward the target angle. Defaults 5+. | × | 8.5 | 0–30 |
| `mechanics.dribble.orbitHipDeg` | **Spin hip-tuck angle.** How far full launch spin offsets a carried ball onto the skater’s left or right hip. Defaults 5+. | ° | 78 | 0–135 |
| `mechanics.dribble.wristPowerMin` | **Wrist Snap minimum power.** Launch power threshold separating Soft Touch / Pocket Orbit from a crisp Wrist Snap release. Defaults 5+. | × | 0.5 | 0.1–1 |
| `mechanics.dribble.wristMaxDeg` | **Wrist Snap max steer angle.** Base angle cone within which a hard launch from close possession steers the shot along the aim arrow. Defaults 5+. | ° | 55 | 0–80 |
| `mechanics.dribble.wallSnap` | **Wall Give-and-Go self-Snap.** Lets an ubu Snap-redirect its own fast pass after a clean bounce off the boards or goalposts. Defaults 6+. |  | On | On, Off |

### Fouls

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `mechanics.crease.enabled` | **Enable crease.** Penalizes defenders who crowd their own goal for too long. |  | On | On, Off |
| `mechanics.crease.allowance` | **Defenders allowed in own crease.** The usual number of defenders allowed in front of their goal. Nearby attackers can raise it. Applies when `mechanics.crease.enabled` is On. | ubus | 1 | 0–8 |
| `mechanics.crease.penaltyTurns` | **Crease penalty duration.** How many turns a defender sits out after a crease penalty. Applies when `mechanics.crease.enabled` is On. | turns | 1 | 1–12 |
| `mechanics.crease.attackZone` | **Attacker allowance zone depth.** How close attackers must be to the goal to allow extra defenders in the crease. Applies when `mechanics.crease.enabled` is On. | px | 120 | 0–300 |
| `mechanics.corner.enabled` | **Enable corner.** Calls a faceoff when the ball stays in the same corner too long. |  | On | On, Off |
| `mechanics.corner.stallTurns` | **Turns allowed in one corner.** How many turns the ball can stay in one corner before a faceoff is called. Applies when `mechanics.corner.enabled` is On. | turns | 2 | 1–25 |
| `mechanics.corner.exit` | **Corner escape allowance.** How far the ball has to leave the corner before the warning clears. Applies when `mechanics.corner.enabled` is On. | px | 45 | 0–200 |
| `mechanics.corner.penaltyTurns` | **Corner penalty duration.** How many turns an ubu sits out for a corner penalty. Applies when `mechanics.corner.enabled` is On. | turns | 1 | 1–12 |
| `mechanics.delay.enabled` | **Enable delay of game.** Calls delay of game when nobody plays the ball for too many turns. Defaults 7+. |  | On | On, Off |
| `mechanics.delay.stallTurns` | **Turns the ball can sit.** How many turns in a row the ball can end without moving more than its own width before delay of game is called. Applies when `mechanics.delay.enabled` is On. Defaults 7+. | turns | 3 | 1–25 |
| `mechanics.delay.penaltyTurns` | **Delay of game penalty duration.** How many turns an ubu sits out for delay of game. Applies when `mechanics.delay.enabled` is On. Defaults 7+. | turns | 1 | 1–12 |

### Stat balance

| Setting | What it does | Units | Standard | Range |
| --- | --- | --- | --- | --- |
| `balance.size.launch` | **Size launch exponent.** How much size affects launch speed. Lower values favor smaller ubus. | × | −0.16 | −2–2 |
| `balance.size.agility` | **Size agility exponent.** How much size affects steering and turning. Lower values favor smaller ubus. | × | −0.45 | −2–2 |
| `balance.size.strike` | **Size strike exponent.** How much size affects close-range strikes. Lower values favor smaller ubus. | × | −0.5 | −2–2 |
| `balance.size.boards` | **Size board bounce exponent.** How much size affects bounce off the boards. Lower values favor smaller ubus. | × | −0.4 | −2–2 |
| `balance.iceBite.impulseExp` | **Impulse stat exponent.** How strongly the Impulse stat affects launch speed. | × | 0.55 | 0–2 |
| `balance.iceBite.gripLaunchExp` | **Grip launch exponent.** How strongly Grip affects launch speed. | × | 0.18 | 0–2 |
| `balance.iceBite.gripCutExp` | **Grip re-steer exponent.** How much Grip helps an ubu change direction when it launches while already sliding. | × | 0.35 | 0–2 |
| `balance.carveDrive.boost` | **Carve Drive launch boost.** How much extra launch speed an ubu can get from a strong spinning launch. | × | 0.2 | 0–2 |
| `balance.carveDrive.threshold` | **Carve Drive stat threshold.** How good an ubu’s spin and curve stats must be to earn the Carve Drive boost. | × | 1 | 0–3 |
| `balance.trueGlide.involuntaryCurve` | **Involuntary curve share.** How much an ubu curves from spin it picked up without aiming for it. | × | 0.55 | 0–1 |
| `balance.temperedShot.powerExp` | **Shot power exponent.** How strongly the Power stat affects ordinary shots. | × | 0.75 | 0–2 |
| `balance.temperedShot.firePowerExp` | **Fire shot power exponent.** How strongly the shooter’s Power stat affects a fireball’s impact. | × | 0.5 | 0–2 |
| `balance.sweetSpot.pokeTipMin` | **Tip contact minimum strength.** The least power a hit made with the outer tip of an ubu’s reach can have. | × | 0.86 | 0–1 |
| `balance.boardSpring.wallUbuRestitution` | **Ubu board restitution.** How strongly ubus bounce off the side and end boards. | × | 0.66 | 0–1 |
| `balance.boardSpring.rimRedirect` | **Rim energy redirect.** How much speed from a corner bounce is redirected along the boards. | × | 0.45 | 0–1 |

<!-- settings-reference:end -->
