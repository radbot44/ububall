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
| `victory.goals` | First team to this many goals wins | goals | 5 | 1–25 | |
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

`problems(settings)` lists combinations no single range can refuse, naming the settings involved: corners too big for the rink, a goal off the straight end boards or too narrow for the ball, and a crease reaching the middle. `resolve` refuses rules with any of them.

Later milestones of [custom-games-handoff.md](custom-games-handoff.md) add rosters, physics, super and foul settings here, one field each, with the engine reading them from the resolved rules.

## Worlds

Rink, goal and ice settings make a physics world (`Rules.world`). `ububall-physics.js` builds one physics instance per world (`P.forWorld`, cached; the exported instance is Standard's), and `ububall-cpu.js` builds one CPU per physics instance (`C.forRules`; `C.plan` uses the state's rules). Matches carry their rules as `state.rules`, and `M.physics(P, rules)` gives their physics. Rink coordinates keep the top-left corner of the ice at (60, 60) for every size; kickoff spots scale with the rink, and each team's front ubu lines up with its own goal. Current Ballistic weights know only the standard world, so other worlds plan as Ububall God.

## Built-in rulesets

| Id | Changes from Standard |
| --- | --- |
| `standard` | none |
| `classic` | `stats.mode` `equal`, `supers.enabled` off |
| `pulse` | `turn.end` `time` (240 ticks) |
| `blitz` | `planning.milliseconds` 5,000 |

Classic, Pulse and Blitz combine freely, in that order (`classic-pulse`, `pulse-blitz`, `classic-pulse-blitz`…), as the match modes always have. Ids are stable; names are display text. `test/ububall-rules.test.js` holds each mode's translation as a fixture. `test/ububall-replay.test.js` locks how every mode plays through to its winner, as recorded before modes became rulesets.

## Rules file

A rules file is UTF-8 JSON of at most 16 KiB:

```json
{
  "type": "ububall-rules",
  "format": 1,
  "defaults": 1,
  "name": "Pulse",
  "settings": {
    "victory": { "goals": 5 },
    "planning": { "milliseconds": null },
    "turn": { "end": "time", "ticks": 240 },
    "stats": { "mode": "dna" },
    "supers": { "enabled": true },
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
