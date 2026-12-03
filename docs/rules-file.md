# Match rules and the rules file

`shared/ububall-rules.js` holds every match rule setting in one schema (`FIELDS`). The same schema provides the standard values, validation, editor labels and units, and the import/export rules files. Every match plays by a frozen ruleset resolved from it. Each match mode (`standard`, `classic`, `pulse-blitz` and so on) is the built-in ruleset of the same id, and `shared/ububall-match.js` reads turn length, carried motion, planning time, stats, supers and the winning score from that ruleset (`rulesFor`, `turnTicks`, `timedTurns`, `planningMilliseconds`, `equalStats`, `supersOn`, `goalsToWin`).

## Versions

Three versions are kept apart:

- **Physics** (`P.VERSION`) covers how a turn plays out. Replays re-simulate against it.
- **Replay container** (`.ububall` `format`, see [ububall-file.md](ububall-file.md)).
- **Rules**: `FORMAT` is the layout of a rules file. `DEFAULTS` names the standard value of every setting.

Bump `DEFAULTS` when a setting is added or a standard value changes. Each field records its standard value by defaults version (`standard: { 1: 5 }`), so rules written against an older defaults version keep resolving to the game they described. A rules file always carries its complete effective settings, so it plays the same after built-ins or defaults change.

## Settings

| Key | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `victory.goals` | Score target, subject to the required lead | goals | 5 | 1–25 or Off (defaults 3+) | |
| `planning.milliseconds` | Time each player has to plan; CPUs are not timed | ms | `null` (untimed) | 1,000–600,000 or `null` | |
| `turn.end` | `settle`: the turn runs until the ice settles (at most 2,880 ticks). `time`: it stops after `turn.ticks` and carries all motion into the next turn | | `settle` | `settle`, `time` | |
| `turn.ticks` | Simulated time per timed turn | ticks (1/240 s) | 240 | 24–2,880 | `turn.end` is `time` |
| `stats.mode` | `dna` plays DNA stats; `equal` plays every ubu with standard stats | | `dna` | `dna`, `equal` | |
| `supers.enabled` | Off removes the meter and every super | | on | on, off | |
| `rink.width`, `rink.height` | Playable size between the boards. Ubus and the ball keep their size | px | 880, 480 | 440–1760, 240–960 | |
| `rink.corner` | Corner radius | px | 100 | 0–480 | |
| `goals.left.*`, `goals.right.*` | Each end's goal: `width` (between the posts), `offset` (from the middle of the end boards, down is positive), `depth` (net behind the goal line) and `crease` (radius). Team 0 defends the left goal, team 1 the right | px | 140, 0, 38, 80 | 40–960, −480–480, 20–120, 40–300 | |
| `ice.ballFriction` | How quickly the ice slows the ball | px/s² | 85 | 0–400 | |
| `ice.ubuFriction` | How quickly the ice slows ubus, as a share of standard (also scales Guard's friction caps) | % | 100 | 25–400 | |
| `roster.left.count`, `roster.right.count` | Ubus per team (`DEFAULTS` 2; `defaults: 1` resolves both to 3) | ubus | 3 | 1–8 | |
| `roster.left.formation`, `roster.right.formation` | `null` for legal automatic kickoff formation, or `count` `{x, y}` coordinates in that team's own half (`DEFAULTS` 2) | px | `null` (Automatic) | inside own half, clear of boards, ball and each other | |

`problems(settings, { radii })` lists combinations no single range can refuse, naming the settings involved: corners too big for the rink, a goal off the straight end boards or too narrow for the ball, a crease reaching the middle, an automatic roster that cannot fit legally in its half for the actual collision radii, or a manual formation with wrong length, out-of-bounds/wrong-half placement, ball clearance violation or overlapping ubus. `resolve` refuses rules with any of them.

The defaults 3–6 inventory below adds the expanded victory, physics, ball-control, super, and foul settings.

## Worlds

Rink, goal and ice settings make a physics world (`Rules.world`), and `roster` counts define the team layout (`Rules.rosterLayout`: `counts`, `starts`, `skaters`, `ball`, `total`, `standard`). `ububall-physics.js` builds one physics instance per world (`P.forWorld`, cached; the exported instance is Standard's), and `ububall-cpu.js` builds one CPU per physics instance (`C.forRules`; `C.plan` uses the state's rules). Matches carry their rules as `state.rules`, and `M.physics(P, rules)` gives their physics. Rink coordinates keep the top-left corner of the ice at (60, 60) for every size; automatic kickoff spots adapt to the rink and team count (with 3v3 Standard preserving the canonical positions), and optional manual formations store portable rink coordinates independently of owned lineups. Current Ballistic weights know only the standard 3v3 world, so other worlds or non-3v3 rosters plan as Ububall God.

## Built-in rulesets

| Id | Changes from Standard |
| --- | --- |
| `standard` | none |
| `classic` | `stats.mode` `equal`, `supers.enabled` off |
| `pulse` | `turn.end` `time` (240 ticks) |
| `blitz` | `planning.milliseconds` 5,000 |

Classic, Pulse and Blitz combine freely, in that order (`classic-pulse`, `pulse-blitz`, `classic-pulse-blitz`…), as the match modes always have. Ids are stable; names are display text. `test/ububall-rules.test.js` holds each mode's translation as a fixture. `test/ububall-replay.test.js` locks how every mode plays through to its winner, as recorded before modes became rulesets.

## Rules file

A rules file is UTF-8 JSON of at most 16 KiB. This example shows a defaults 2 Pulse file. Current exports use defaults 6 and include every applicable field.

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
- On import, a missing setting takes the standard value of the file's `defaults` version. An unknown key, a value of the wrong type, a value out of range, or a newer `format` or `defaults` refuses the file.
- `name` is optional display text (at most 60 characters, whitespace collapsed). It is not an identifier.
- `changes(rules)` lists the settings that differ from the standard game of the rules' own defaults version, by effective value. A setting edited and then reset counts as unchanged. `same(a, b)` compares two rulesets by effective value.

## Defaults 3–6 field inventory

The New match editor starts from the Classic, Pulse and Blitz rules turned on beside Custom (standard when none is), and marks, counts and resets each setting against that base. Turning one of those rules on or off while editing moves every setting still at the old base value to the new one and keeps the others. Each group shows its match setup fields first and the rest on request; groups with only fine tuning sit under a Fine tuning toggle. Edits stop at the edge of what `problems` allows: a change that would add a problem is refused, a number moves only as far as stays legal, and a dragged kickoff spot goes to the nearest legal place. Settings involved in a problem (from a loaded file, say) show an alert icon. With "Same setup for both teams" on, the right team takes the left team's count and its formation mirrored across the centre line. Loading a defaults 1 or 2 rules file in the editor fills the new settings from defaults 3. Replay Rules compares against the replay’s own recorded defaults version.

Distances use rink pixels, and tick fields use 240 ticks per second. A multiplier of 1 preserves the input value. Restitution is the share of normal motion returned by a collision. Spin decay uses radians per second squared. The rules engine applies hard bounds before simulation and checks fit against the ball and actual roster radii at match setup.

A match clock counts live simulation ticks, and a turn limit counts completed simultaneous launches across kickoffs. The first expired cap wins on score or invokes the selected tiebreak if tied. A goal on the expiry tick counts. The goals target checks its required lead before cap resolution. Deuce applies once both teams reach one short of the target and raises that lead to at least two. In overtime, the caps lift and the selected overtime victory condition applies.

Supers use the equipped DNA super if its rule is enabled. The meter threshold is the amount required to arm it. A starting override replaces rating-based meter for the initial kickoff. Each super has an active duration and missed-use refund. The selected super’s duration and refund are combined with the applicable mastery bonuses. Sticky has a separate carry timer. Meter stays between 0 and 100. Equalized stats and supers are independent.

Guard and Iron have separate switches. Checks, daze and the Knockout super also have independent switches. Crease counts use the greater of the base allowance and the number of opponents in the attack zone. A corner warning clears when the ball leaves its configured area. Crease and corner penalties each count the specified number of following turns.

### Clock and victory

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `victory.goals` | Goals to win | goals | 5 | 1 to 25 or Off |  |
| `victory.time` | Match clock | ticks | Off | 1 to 864000 or Off |  |
| `victory.turns` | Turn limit | turns | Off | 1 to 5000 or Off |  |
| `victory.margin` | Winning margin | goals | 1 | 1 to 5 |  |
| `victory.deuce` | Deuce / Advantage | — | Off | On, Off | `victory.goals` is enabled |
| `victory.tiebreak` | Tied at the cap | — | sudden-death | sudden-death, draw, margin | a cap expires with tied scores |

### Ubu stats

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `stats.strength` | Stat difference strength | % | 100 | 0 to 150 | `stats.mode` is dna |

### Supers

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.meter.spent` | Meter spent on activation | % | All | 0 to 100 or All | `supers.enabled` is On |
| `supers.meter.starting` | Starting meter override | % | From rating | 0 to 100 or From rating | `supers.enabled` is On, the match starts |
| `supers.meter.threshold` | Activation threshold | % | 100 | 1 to 100 | `supers.enabled` is On |
| `supers.meter.rate` | Meter gain multiplier | × | 0.85 | 0 to 5 | `supers.enabled` is On |
| `supers.meter.ball` | Ball contact gain | % | 8 | 0 to 100 | `supers.enabled` is On |
| `supers.meter.check` | Check gain | % | 4 | 0 to 100 | `supers.enabled` is On |
| `supers.meter.conceded` | Conceding gain | % | 6 | 0 to 100 | `supers.enabled` is On |
| `supers.meter.ace` | Ace gain | % | 10 | 0 to 100 | `supers.enabled` is On |
| `supers.meter.save` | Save gain | % | 6 | 0 to 100 | `supers.enabled` is On |
| `supers.meter.assist` | Assist gain | % | 4 | 0 to 100 | `supers.enabled` is On |
| `supers.meter.pass` | Pass gain | % | 4 | 0 to 100 | `supers.enabled` is On |
| `supers.meter.teammate` | Shared gain | × | 0.28 | 0 to 1 | `supers.enabled` is On |
| `supers.meter.passerShare` | Passer share of pass gain | × | 0.5 | 0 to 1 | `supers.enabled` is On |
| `supers.meter.minSpeed` | Contact minimum speed | px/s | 60 | 0 to 1000 | `supers.enabled` is On |
| `supers.meter.cooldownTicks` | Contact gain cooldown | ticks | 360 | 0 to 2400 | `supers.enabled` is On |
| `supers.meter.durationScale` | Super duration multiplier | × | 1 | 0.1 to 2 | `supers.enabled` is On |
| `supers.meter.refundScale` | Super refund multiplier | × | 1 | 0 to 4 | `supers.enabled` is On |
| `supers.meter.masteryDuration` | Mastery duration multiplier | × | 1 | 0 to 1 | `supers.enabled` is On |
| `supers.meter.masteryRefund` | Mastery refund multiplier | × | 1 | 0 to 4 | `supers.enabled` is On |

### Ball and ice

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `ball.radius` | Ball radius | px | 18 | 4 to 32 |  |
| `ball.mass` | Ball mass | mass | 1 | 0.25 to 6 |  |
| `ball.grip` | Ball grip | × | 0.3 | 0 to 1 |  |
| `ball.bounce` | Ball contact restitution multiplier | × | 1 | 0 to 1.5 |  |
| `ball.drag` | Quadratic ball drag | 1/px | 0.00015 | 0 to 0.001 |  |
| `ball.curve` | Ball curve coefficient | × | 0.06 | 0 to 0.25 |  |
| `ball.spinDecay` | Ball spin deceleration | rad/s² | 5 | 0 to 40 |  |

### Ubu movement

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `ubu.radius` | Base ubu radius | px | 25 | 12 to 39 |  |
| `ubu.mass` | Base ubu mass | mass | 3 | 0.5 to 15 |  |
| `ubu.launch` | Launch speed | px/s | 720 | 120 to 1800 |  |
| `ubu.traction` | Base ice friction | px/s² | 150 | 0 to 400 |  |
| `ubu.tractionExponent` | Traction stat exponent | × | 0.7 | 0 to 2 |  |
| `ubu.grip` | Base grip | × | 0.3 | 0.01 to 1 |  |
| `ubu.maxSpin` | Maximum launch spin | rad/s | 20 | 1 to 60 |  |
| `ubu.spinDecay` | Spin deceleration | rad/s² | 5 | 0 to 40 |  |
| `ubu.settledSpinDecay` | Settled ice spin deceleration | rad/s² | 30 | 0 to 100 |  |
| `ubu.curve` | Ubu curve coefficient | × | 0.06 | 0 to 0.25 |  |

### Contact

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `contact.bounce` | Body restitution | × | 0.88 | 0 to 1 |  |
| `contact.spinTransfer` | Contact spin transfer | × | 1 | 0 to 2 |  |
| `contact.strikePower` | Close strike extra speed | × | 0.5 | 0 to 2 |  |
| `contact.strikeGain` | Launch strike gain | × | 1 | 0 to 4 |  |
| `contact.closeSpinGain` | Point-blank strike gain | × | 2 | 0 to 6 |  |
| `contact.strikeRange` | Close strike range in ball radii | × | 4 | 0.5 to 12 |  |
| `contact.strikeSpeed` | Close strike minimum speed | px/s | 180 | 0 to 1000 |  |
| `contact.spinStrikeOmega` | Spin strike minimum spin | rad/s | 10 | 0 to 60 |  |
| `contact.strikeSpinCap` | Ball spin limit after a strike | rad/s | 24 | 1 to 80 |  |
| `mechanics.spinStrike.enabled` | Enable spin strikes | — | On | On, Off |  |

### Boards, posts and net

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `surfaces.wall.restitution` | wall restitution | × | 0.82 | 0 to 1 |  |
| `surfaces.wall.ubuRestitutionCap` | wall ubu restitution cap | × | 0.95 | 0 to 1 |  |
| `surfaces.wall.gripScale` | wall grip multiplier | × | 1 | 0 to 3 |  |
| `surfaces.wall.spinKeep` | wall spin retention | × | 0.5 | 0 to 1 |  |
| `surfaces.wall.meteorBank` | wall preserves fireball speed | — | On | On, Off |  |
| `surfaces.post.restitution` | post restitution | × | 0.96 | 0 to 1 |  |
| `surfaces.post.ubuRestitutionCap` | post ubu restitution cap | × | 1 | 0 to 1 |  |
| `surfaces.post.gripScale` | post grip multiplier | × | 1.45 | 0 to 3 |  |
| `surfaces.post.spinKeep` | post spin retention | × | 1 | 0 to 1 |  |
| `surfaces.post.meteorBank` | post preserves fireball speed | — | On | On, Off |  |
| `surfaces.net.restitution` | net restitution | × | 0.6 | 0 to 1 |  |
| `surfaces.net.ubuRestitutionCap` | net ubu restitution cap | × | 0.95 | 0 to 1 |  |
| `surfaces.net.gripScale` | net grip multiplier | × | 1 | 0 to 3 |  |
| `surfaces.net.spinKeep` | net spin retention | × | 0.5 | 0 to 1 |  |
| `surfaces.net.meteorBank` | net preserves fireball speed | — | Off | On, Off |  |

### Stalwart

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.stalwart.enabled` | Enable Stalwart | — | On | On, Off | `supers.enabled` is On |
| `supers.stalwart.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.stalwart.enabled` is On |
| `supers.stalwart.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.stalwart.enabled` is On |
| `supers.stalwart.launch` | Launch speed multiplier | × | 0.5 | 0 to 2 | `supers.enabled` is On, `supers.stalwart.enabled` is On |
| `supers.stalwart.friction` | Friction multiplier | × | 3 | 0 to 8 | `supers.enabled` is On, `supers.stalwart.enabled` is On |

### Knockout

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.knockout.enabled` | Enable Knockout | — | On | On, Off | `supers.enabled` is On |
| `supers.knockout.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.knockout.enabled` is On |
| `supers.knockout.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.knockout.enabled` is On |
| `supers.knockout.stunTurns` | Stun duration | turns | 1 | 1 to 12 | `supers.enabled` is On, `supers.knockout.enabled` is On |

### Sticky

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.sticky.enabled` | Enable Sticky | — | On | On, Off | `supers.enabled` is On |
| `supers.sticky.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.sticky.enabled` is On |
| `supers.sticky.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.sticky.enabled` is On |
| `supers.sticky.holdTicks` | Carry duration | ticks | 480 | 1 to 1920 | `supers.enabled` is On, `supers.sticky.enabled` is On |
| `supers.sticky.friction` | Carrier friction multiplier | × | 1.5 | 0 to 8 | `supers.enabled` is On, `supers.sticky.enabled` is On |

### Cannonball

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.cannonball.enabled` | Enable Cannonball | — | On | On, Off | `supers.enabled` is On |
| `supers.cannonball.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.cannonball.enabled` is On |
| `supers.cannonball.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.cannonball.enabled` is On |
| `supers.cannonball.impulse` | Extra collision impulse | × | 1 | 0 to 4 | `supers.enabled` is On, `supers.cannonball.enabled` is On |

### Magnet

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.magnet.enabled` | Enable Magnet | — | On | On, Off | `supers.enabled` is On |
| `supers.magnet.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.magnet.enabled` is On |
| `supers.magnet.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.magnet.enabled` is On |
| `supers.magnet.radius` | Pull radius | px | 190 | 1 to 600 | `supers.enabled` is On, `supers.magnet.enabled` is On |
| `supers.magnet.pull` | Pull acceleration | px/s² | 1000 | 0 to 4000 | `supers.enabled` is On, `supers.magnet.enabled` is On |

### Colossus

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.colossus.enabled` | Enable Colossus | — | On | On, Off | `supers.enabled` is On |
| `supers.colossus.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.colossus.enabled` is On |
| `supers.colossus.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.colossus.enabled` is On |
| `supers.colossus.radius` | Grown radius | px | 56.25 | 1 to 60 | `supers.enabled` is On, `supers.colossus.enabled` is On |
| `supers.colossus.mass` | Grown mass | mass | 5.511351921 | 0.25 to 20 | `supers.enabled` is On, `supers.colossus.enabled` is On |
| `supers.colossus.growTicks` | Growth duration | ticks | 40 | 1 to 240 | `supers.enabled` is On, `supers.colossus.enabled` is On |
| `supers.colossus.launch` | Launch speed multiplier | × | 0.75 | 0 to 2 | `supers.enabled` is On, `supers.colossus.enabled` is On |

### Shockwave

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.shockwave.enabled` | Enable Shockwave | — | On | On, Off | `supers.enabled` is On |
| `supers.shockwave.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.shockwave.enabled` is On |
| `supers.shockwave.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.shockwave.enabled` is On |
| `supers.shockwave.radius` | Trigger and blast radius | px | 170 | 1 to 500 | `supers.enabled` is On, `supers.shockwave.enabled` is On |
| `supers.shockwave.force` | Blast impulse | mass·px/s | 1100 | 0 to 4000 | `supers.enabled` is On, `supers.shockwave.enabled` is On |
| `supers.shockwave.repel` | Repel acceleration | px/s² | 550 | 0 to 3000 | `supers.enabled` is On, `supers.shockwave.enabled` is On |

### Ghost

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `supers.ghost.enabled` | Enable Ghost | — | On | On, Off | `supers.enabled` is On |
| `supers.ghost.ticks` | Active duration | ticks | 720 | 1 to 1920 | `supers.enabled` is On, `supers.ghost.enabled` is On |
| `supers.ghost.refund` | Missed super refund | % | 25 | 0 to 100 | `supers.enabled` is On, `supers.ghost.enabled` is On |

### Guard and Iron saves

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.guard.enabled` | Enable guard | — | On | On, Off |  |
| `mechanics.guard.brake` | Guard motion retained at launch | × | 0.25 | 0 to 1 | `mechanics.guard.enabled` is On |
| `mechanics.guard.boost` | Guard stat multiplier | × | 1.25 | 1 to 2 | `mechanics.guard.enabled` is On |
| `mechanics.guard.reachCap` | Guard reach cap floor | px | 37.5 | 1 to 60 | `mechanics.guard.enabled` is On |
| `mechanics.guard.frictionCap` | Guard friction cap | px/s² | 225 | 1 to 900 | `mechanics.guard.enabled` is On |
| `mechanics.guard.statCap` | Guard strength and stability cap | × | 1.5 | 1 to 4 | `mechanics.guard.enabled` is On |
| `mechanics.guard.bounceFloor` | Guard minimum bounce | × | 0.6666666667 | 0 to 1 | `mechanics.guard.enabled` is On |
| `mechanics.guard.bounce` | Guard bounce scale | × | 0.75 | 0 to 1 | `mechanics.guard.enabled` is On |
| `mechanics.guard.fireResistance` | Guard fire resistance | × | 2 | 0 to 10 | `mechanics.guard.enabled` is On |
| `mechanics.iron.enabled` | Enable Iron saves | — | On | On, Off |  |
| `mechanics.iron.boost` | Iron Guard stat multiplier | × | 1.5 | 1 to 3 | `mechanics.iron.enabled` is On |
| `mechanics.iron.cooldown` | Iron save cooldown | ticks | 48 | 0 to 2400 | `mechanics.iron.enabled` is On |
| `mechanics.iron.frictionCap` | Iron Guard friction cap | px/s² | 270 | 1 to 900 | `mechanics.iron.enabled` is On |
| `mechanics.iron.statCap` | Iron strength and stability cap | × | 2 | 1 to 5 | `mechanics.iron.enabled` is On |
| `mechanics.iron.bounceFloor` | Iron minimum bounce | × | 0.4 | 0 to 1 | `mechanics.iron.enabled` is On |
| `mechanics.iron.bounce` | Iron bounce scale | × | 0.5 | 0 to 1 | `mechanics.iron.enabled` is On |
| `mechanics.iron.ballKeep` | Motion retained after an Iron Save | × | 0.1 | 0 to 1 | `mechanics.iron.enabled` is On |
| `mechanics.iron.fireResistance` | Iron Guard fire resistance | × | 4 | 0 to 10 | `mechanics.iron.enabled` is On |
| `mechanics.iron.blastRadius` | Iron blast radius | px | 85 | 0 to 300 | `mechanics.iron.enabled` is On |
| `mechanics.iron.blastForce` | Iron blast impulse | mass·px/s | 400 | 0 to 2000 | `mechanics.iron.enabled` is On |
| `mechanics.iron.blastTeammate` | Teammate share of Iron blast | × | 0.4 | 0 to 1 | `mechanics.iron.enabled` is On |
| `mechanics.iron.friendlySpeed` | Iron save friendly pass speed | px/s | 175 | 0 to 1500 | `mechanics.iron.enabled` is On |
| `mechanics.saves.range` | Save credit range from goal | px | 300 | 1 to 900 |  |
| `mechanics.saves.ticks` | Save flight horizon | ticks | 240 | 1 to 720 |  |

### Fire and heat

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.fire.enabled` | Enable fire | — | On | On, Off |  |
| `mechanics.fire.orange` | Orange heat speed | × launch | 0.75 | 0 to 3 | `mechanics.fire.enabled` is On |
| `mechanics.fire.red` | Red heat speed | × launch | 1 | 0 to 3 | `mechanics.fire.enabled` is On |
| `mechanics.fire.redHot` | High heat speed | × launch | 1.111111111 | 0 to 3 | `mechanics.fire.enabled` is On |
| `mechanics.fire.threshold` | Fire activation speed | × launch | 1.166666667 | 0.1 to 4 | `mechanics.fire.enabled` is On |
| `mechanics.fire.sustain` | Sustaining fire speed | × launch | 0.7 | 0 to 3 | `mechanics.fire.enabled` is On |
| `mechanics.fire.ticks` | Ignition delay | ticks | 60 | 1 to 480 | `mechanics.fire.enabled` is On |
| `mechanics.fire.curve` | Fireball curve coefficient | × | 0.08 | 0 to 0.25 | `mechanics.fire.enabled` is On |
| `mechanics.fire.driveMin` | Minimum hot drive speed | px/s | 60 | 0 to 1000 | `mechanics.fire.enabled` is On |
| `mechanics.fire.driveMax` | Full hot drive speed | px/s | 140 | 1 to 1500 | `mechanics.fire.enabled` is On |
| `mechanics.fire.strength` | Fireball impact strength | × | 2.8 | 0 to 8 | `mechanics.fire.enabled` is On |
| `mechanics.fire.minImpactSpeed` | Fire and Iron impact speed threshold | px/s | 50 | 0 to 800 | `mechanics.fire.enabled` is On |
| `mechanics.fire.plowBlend` | Plow effective mass blend | × | 4 | 0 to 10 | `mechanics.fire.enabled` is On |

### Drafting

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.drafting.enabled` | Enable drafting | — | On | On, Off |  |
| `mechanics.drafting.minLeadSpeed` | Leader minimum speed | px/s | 240 | 0 to 1500 | `mechanics.drafting.enabled` is On |
| `mechanics.drafting.minSpeed` | Follower minimum speed | px/s | 110 | 0 to 1500 | `mechanics.drafting.enabled` is On |
| `mechanics.drafting.maxGap` | Drafting gap | px | 95 | 1 to 400 | `mechanics.drafting.enabled` is On |
| `mechanics.drafting.minAlign` | Minimum alignment cosine | × | 0.8 | 0 to 0.99 | `mechanics.drafting.enabled` is On |
| `mechanics.drafting.frictionCut` | Friction reduction | × | 0.4 | 0.01 to 0.99 | `mechanics.drafting.enabled` is On |
| `mechanics.drafting.exp` | Pack Draft stat exponent | × | 0.5 | 0 to 2 | `mechanics.drafting.enabled` is On |
| `mechanics.drafting.maxCut` | Maximum Pack Draft reduction | × | 0.65 | 0 to 0.99 | `mechanics.drafting.enabled` is On |

### Daze and checks

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.daze.enabled` | Enable daze | — | On | On, Off |  |
| `mechanics.daze.speed` | Minimum knock speed | px/s | 250 | 0 to 1500 | `mechanics.daze.enabled` is On |
| `mechanics.daze.scale` | Daze per knock speed divisor | px/s | 2850 | 100 to 10000 | `mechanics.daze.enabled` is On |
| `mechanics.daze.hit` | Maximum daze per hit | × | 0.2 | 0 to 0.9 | `mechanics.daze.enabled` is On |
| `mechanics.daze.free` | Daze without speed loss | × | 0.15 | 0 to 0.9 | `mechanics.daze.enabled` is On |
| `mechanics.daze.max` | Maximum daze | × | 0.4 | 0.01 to 0.95 | `mechanics.daze.enabled` is On |
| `mechanics.checks.enabled` | Enable checks | — | On | On, Off |  |
| `mechanics.checks.minRelSpeed` | Hip clip minimum relative speed | px/s | 210 | 0 to 1500 | `mechanics.checks.enabled` is On |
| `mechanics.checks.glanceRatio` | Hip clip tangent to normal speed ratio | × | 1.05 | 0 to 3 | `mechanics.checks.enabled` is On |
| `mechanics.checks.gripBoost` | Hip clip grip bonus | × | 0.55 | 0 to 3 | `mechanics.checks.enabled` is On |
| `mechanics.checks.minKnock` | Check credit minimum knock | px/s | 250 | 0 to 1500 | `mechanics.checks.enabled` is On |
| `mechanics.checks.wideStance` | Wide Stance stat exponent | × | 1 | 0 to 2 | `mechanics.checks.enabled` is On |

### Passing and Snap

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.passing.enabled` | Enable passing | — | On | On, Off |  |
| `mechanics.passing.minPassSpeed` | Snap incoming speed | px/s | 180 | 0 to 1500 | `mechanics.passing.enabled` is On |
| `mechanics.passing.minDrive` | Snap drive speed | px/s | 140 | 0 to 1500 | `mechanics.passing.enabled` is On |
| `mechanics.passing.redirect` | Snap redirect strength | × | 0.35 | 0 to 2 | `mechanics.passing.enabled` is On |
| `mechanics.passing.heatTicks` | Snap heat bonus | ticks | 30 | 0 to 480 | `mechanics.passing.enabled` is On |
| `mechanics.passing.snapExp` | Tape-to-Tape stat exponent | × | 0.75 | 0 to 2 | `mechanics.passing.enabled` is On |
| `mechanics.passing.minCreditSpeed` | Pass credit minimum speed | px/s | 140 | 0 to 1500 | `mechanics.passing.enabled` is On |
| `mechanics.passing.snapEnergy` | Maximum skater energy share transferred on Snap | × | 0.45 | 0 to 1 | `mechanics.passing.enabled` is On |

### Rim moves

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.rim.enabled` | Enable rim | — | On | On, Off |  |
| `mechanics.rim.maxNormal` | Rim maximum normal speed | px/s | 190 | 0 to 1500 | `mechanics.rim.enabled` is On |
| `mechanics.rim.minTangent` | Rim minimum tangent speed | px/s | 150 | 0 to 1500 | `mechanics.rim.enabled` is On |
| `mechanics.rim.bounceScale` | Rim bounce scale | × | 0.35 | 0 to 1 | `mechanics.rim.enabled` is On |
| `mechanics.rim.spinKeep` | Rim spin retention | × | 0.92 | 0 to 1 | `mechanics.rim.enabled` is On |
| `mechanics.rim.checkGrip` | Counter-rim grip multiplier | × | 1.25 | 0 to 3 | `mechanics.rim.enabled` is On |

### Ball control

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.dribble.enabled` | Enable ball control | — | On | On, Off |  |
| `mechanics.dribble.softMaxClosing` | Soft Touch max closing speed | px/s | 360 | 0 to 1500 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.softFullClosing` | Soft Touch full-cushion speed | px/s | 280 | 0 to 1500 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.softBounce` | Soft Touch minimum bounce | × | 0.1 | 0 to 1 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.cradleMinOmega` | Cradle Cut minimum spin | rad/s | 4 | 0 to 24 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.cradleMinGlance` | Cradle Cut minimum glance ratio | × | 0.2 | 0 to 3 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.cradleMaxNormal` | Cradle Cut max normal speed | px/s | 420 | 0 to 1500 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.cradleBounceScale` | Cradle Cut bounce scale | × | 0.25 | 0 to 1 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.cradleSpinShare` | Cradle Cut same-sign spin share | × | 0.78 | 0 to 1.5 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.cradleSpinKeep` | Cradle Cut skater spin retention | × | 0.92 | 0 to 1 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.cradleTangential` | Cradle Cut flank carry match | × | 0.62 | 0 to 1 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.wakeMaxGap` | Nose Slipstream max gap | px | 54 | 0 to 200 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.wakeMaxSpeed` | Nose Slipstream max ball speed | px/s | 380 | 0 to 1500 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.wakeDrag` | Nose Slipstream drag multiplier | × | 1.5 | 0 to 5 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.selfTrapMinSpeed` | Self-Trap minimum speed | px/s | 40 | 0 to 1500 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.selfTrapKeep` | Self-Trap retained motion | × | 0.1 | 0 to 1 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.pocketMaxGap` | Pocket possession max gap | px | 24 | 0 to 96 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.orbitTicks` | Rim Orbit duration | ticks | 240 | 0 to 480 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.orbitRate` | Rim Orbit roll rate | × | 8.5 | 0 to 30 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.orbitHipDeg` | Spin hip-tuck angle | ° | 78 | 0 to 135 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.wristPowerMin` | Wrist Snap minimum power | × | 0.5 | 0.1 to 1 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.wristMaxDeg` | Wrist Snap max steer angle | ° | 55 | 0 to 80 | `mechanics.dribble.enabled` is On |
| `mechanics.dribble.wallSnap` | Wall Give-and-Go self-Snap | — | On | On, Off | `mechanics.dribble.enabled` is On |

### Crease and corner fouls

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `mechanics.crease.enabled` | Enable crease | — | On | On, Off |  |
| `mechanics.crease.allowance` | Defenders allowed in own crease | ubus | 1 | 0 to 8 | `mechanics.crease.enabled` is On |
| `mechanics.crease.penaltyTurns` | Crease penalty duration | turns | 1 | 1 to 12 | `mechanics.crease.enabled` is On |
| `mechanics.crease.attackZone` | Attacker allowance zone depth | px | 120 | 0 to 300 | `mechanics.crease.enabled` is On |
| `mechanics.corner.enabled` | Enable corner | — | On | On, Off |  |
| `mechanics.corner.stallTurns` | Turns allowed in one corner | turns | 2 | 1 to 25 | `mechanics.corner.enabled` is On |
| `mechanics.corner.exit` | Corner escape allowance | px | 45 | 0 to 200 | `mechanics.corner.enabled` is On |
| `mechanics.corner.penaltyTurns` | Corner penalty duration | turns | 1 | 1 to 12 | `mechanics.corner.enabled` is On |

### Stat balance

| Setting | Meaning | Units | Standard | Range | Applies when |
| --- | --- | --- | --- | --- | --- |
| `balance.size.launch` | Size launch exponent | × | -0.16 | -2 to 2 |  |
| `balance.size.agility` | Size agility exponent | × | -0.45 | -2 to 2 |  |
| `balance.size.strike` | Size strike exponent | × | -0.5 | -2 to 2 |  |
| `balance.size.boards` | Size board bounce exponent | × | -0.4 | -2 to 2 |  |
| `balance.iceBite.impulseExp` | Impulse stat exponent | × | 0.55 | 0 to 2 |  |
| `balance.iceBite.gripLaunchExp` | Grip launch exponent | × | 0.18 | 0 to 2 |  |
| `balance.iceBite.gripCutExp` | Grip re-steer exponent | × | 0.35 | 0 to 2 |  |
| `balance.carveDrive.boost` | Carve Drive launch boost | × | 0.2 | 0 to 2 |  |
| `balance.carveDrive.threshold` | Carve Drive stat threshold | × | 1 | 0 to 3 |  |
| `balance.trueGlide.involuntaryCurve` | Involuntary curve share | × | 0.55 | 0 to 1 |  |
| `balance.temperedShot.powerExp` | Shot power exponent | × | 0.75 | 0 to 2 |  |
| `balance.temperedShot.firePowerExp` | Fire shot power exponent | × | 0.5 | 0 to 2 |  |
| `balance.sweetSpot.pokeTipMin` | Tip contact minimum strength | × | 0.86 | 0 to 1 |  |
| `balance.boardSpring.wallUbuRestitution` | Ubu board restitution | × | 0.66 | 0 to 1 |  |
| `balance.boardSpring.rimRedirect` | Rim energy redirect | × | 0.45 | 0 to 1 |  |
