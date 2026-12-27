# CPU planning and simulation

This document specifies how the CPU plans a turn, what each difficulty does, and the Ballistic neural model formats. Commands for CPU matches, benchmarks, stat measurement and model training are in [cpu-experiments.md](cpu-experiments.md).

## How the CPU plans

The local CPU evaluates complete team plans, one move per ubu for rosters of 1 to 8, through `ububallMatch.resolveTurn` (`fastSearch: true`, `fastTick: true`). It uses the match's own rules and physics: the 240 Hz timestep, the ruleset's turn length (at most 12 s when turns run until settled, 1 s in Pulse), explicit guard braking, supers, stun, and meter rules. It never receives the human's planned arrows or super arming choices, and judges every turn fresh without requiring match history so single-turn replays remain self-contained; on `hard` and above, optional resolved-turn `history` adapts opponent predictions to repeated setups (including alternating kickoff patterns) and offensive/defensive tendencies. Browser planning runs in a lazy warm Web Worker pool (one worker for single-CPU matches, two workers in parallel when both sides field CPUs, including all-CPU exhibition matches and watched tournament CPU matches on the live Match loop) from the public state captured at the start of the turn, and once a turn launches the pool fast-forwards that locked turn in the background (including any post-goal kickoff reset) to begin searching the next turn while graphics and goal replays play out, holding the result private until the next planning phase begins. Launch waits for the current turn's plan if it is still finishing; cancelling or superseding a search aborts it cooperatively without terminating the warm worker or unloading its Ballistic weights, while leaving match mode releases the idle worker. Worker failure or a ten-second timeout terminates the worker and falls back to the heuristic planner.

Ububall God first runs a smaller God search from the opponent's side (`foresee` in `shared/cpu/constants.js`: 80 candidates, no counter-search or look-ahead), using only the current state and past turns. The move it finds goes first in God's list of opponent replies, so every plan is judged against it and weak plans are dropped by it.

The planner seeds search from the personality heuristic (`cpuPlans`). Goal-bound shot candidates use `goalStrike`, a zero-allocation scalar 2-body forward shot solver that refines launch angles for approach skew, grip spin, point-blank Spin Strike hooks, fireball curve, `0.82` and Meteor board-bank rebounds, and rounded-corner clearance while pruning side-clipping whiffs and irrelevant Super-armed duplicates upfront. `scanGoalAperture` projects defender motion forward before choosing open lanes, and `traceMovingBall` uses loose-ball physics to generate intercept candidates, including after rebounds. Coordinated plays include screen clears, Shockwave crease blasts, goalie knockouts, slot parks, Snap one-timers, Pack Draft breakaways, Rim-Around exits, wing breakouts, Magnet pulls, and Sticky drives and takedowns.

Each search assigns move identifiers locally. Identical commands can share a rollout. A copy with different power gets a new lookup, and locked moves carry no cached identifiers between turns. When Insane, Ububall God or Ballistic starts a counter-search from an already settled, scoreless reply, it rates the opponent from the saved position. That reply still occupies the first counter slot, so the remaining replies keep their order and budget.

Easy tries active options before Coast and Guard for non-defenders with at least five choices when those two would otherwise come first. Medium uses this order when supers are disabled. A lone skater, an incoming shot, a fixed human move or a priority crease exit keeps its usual ordering. The choices remain available for team combinations.

When an attacker has a screened shot and a teammate can check the blocker, the planner can keep the check and cover while trying one distinct straight shot down the middle. For a three-skater opponent facing a stationary ball within 520 units of goal, Easy can anticipate the coordinated play. Medium compares it with Guard when supers are disabled, keeping its armed-shot forecast when supers are enabled. Hard and higher can use the play in the blitz slot. This requires a valid shot, an available support skater and checks enabled. An aligned point-blank drive takes priority.

On defense, `assessOpponentThreat` estimates shot and cross-slot pass danger. The planner generates goal-line intercepts for incoming shots, Guard saves, and pocket coverage for a goalie with room under the crease allowance. Crease warnings and nearby teammates can shift coverage outside the crease. Candidate rollouts use match rules to evaluate whether a save or a crease violation occurs. Refinement focuses on skaters involved in the play and includes the goalie when a candidate concedes.

Multi-opponent presets use worst-case-aware screening (`bestMin`), exit early once a wobble-verified goal holds across all scenarios, and defer inline wobble on smooth midfield stepping stones until finalist selection. An early goal earns a tie-break bonus of up to 0.06% of the goal weight. When a Standard or Classic rollout reaches its horizon, `evaluateBodies` projects skater stopping slides and a six-substep, skater-aware ball coast. It scores discounted impending goals, crease warnings and cards, charged Super reserves, and positional features (`strikeAccess`, `coneCover`, `shotChance`). In Pulse, it uses end-of-turn positions and projects the ball’s carry-over velocity.

Hard and above can use the last refinement slot to reconsider one distinct plan rejected by a first- or second-reply heuristic. The planner keeps the strongest early estimate that avoided a major loss. It reuses the cached replies, tests the remaining scenarios and still enforces the score bound. The normal schedule of random team proposals stays in place.

On Hard and above, the counter-search (`findCounter`) tests ball-path interceptions, goal-mouth blocks, checks on playmakers, and scoring replies such as far-post shots and Snap passes. It can reserve a finalist slot for a Guard or crease-pocket plan during an active threat. Insane and Ububall God reuse settled Turn-1 rollout states (or step canonical `finishTurn` settlement) to search a second turn when the first turn has no locked goal. Ububall God can search up to three turns in Pulse.

When every opposing skater is stunned or carded, the planner keeps the first match-winning goal it sees in a first-turn rollout, including an aim check. If the usual pick already scored in its primary rollout, it keeps that pick. This uses no extra simulations and leaves normal selection in place whenever an opponent can act.

CPU search calls `resolveTurn` with `effects: false`, which skips presentation-only work (hit-stop look-aheads and the replay's starting snapshot) without changing any rule. In `fastSearch: true`, `cloneFastSkater` and `cloneFastBall` pre-populate a uniform body shape across all turns so V8 monomorphic caches stay intact after Turn 0 dynamic state transitions. Shot and threat previews trace the ball in that same shape. The browser CPU worker loads the physics and match scripts twice, one copy for the search and one for real turns, because real turns use other body shapes and sharing compiled code between them made planning about half as fast.

A side shared with people passes `fixed`: their locked moves by team slot, null for the CPU's own. Every candidate plays those moves as they are, so the search only chooses the rest. The worker pool pre-plans shared sides in the background after human move edits settle (holding those plans private and soft-cancelling superseded drafts), and launch adopts a matching plan or finishes the search around the final locked moves. Opposing CPUs never receive `fixed` and still plan without seeing anyone's moves.

## Difficulty presets

Choose a CPU difficulty in **New match**. The initial default is Medium.

| Level | Label | Team candidates | Opponent scenarios | Horizon ticks |
| --- | --- | ---: | ---: | ---: |
| `easy` | Easy | 17 | 1 (Heuristic, coordinated screen or live goal-line save) | 320 |
| `medium` | Medium | 26 | 2 (+ Guard brake / active threat shot) | 370 |
| `hard` | Hard | 54 | 3 (+ Open-corner sniper, striker check blitz, scoring-punish counter-search & history learning) | 485 |
| `insane` | Insane | 96 | 4 (+ Snap/curve rush, dual refine, counter-search, multi-pattern learning & 2-turn finalist look-ahead) | 580 |
| `god` | Ububall God | 160 | 4 (+ a searched opponent reply, 720-tick rollout + 1.35s coast, dual wobble/refine, 2-round counter-search, dual-bridge 2-turn look-ahead & 3-turn Pulse chain) | 720 |
| `ballistic` | Ballistic | 160 | God scenarios and a learned response when distinct, with God counter-search and look-ahead | 720 |

Ballistic appears in **New match** once the browser worker loads compatible weights for the selected rules. It uses Ububall God's search budget, including the third Pulse turn, and adds candidate plays from the neural policy and a 55% neural blend for eligible positional evaluations. A saved Ballistic match can continue with Ububall God if the weights become unavailable. The other five presets use heuristic search by default, even when weights are installed.

Each candidate blends its average and worst outcome across the active opponent scenarios (`risk` weights in preset order are `.15`, `.32`, `.48`, `.55`, `.55`, `.55`), verifying execution `wobble` across all contenders within the final selection window. Final selection deduplicates quantized tactical basins (`planBasinKey`) before Boltzmann sampling (`temperature` values are `26`, `11`, `3`, `1`, `0.4`, `0.4`) so repeated local tweaks never drown out a sharp pass or bank shot. Personality affects the initial team plan and adds at most ±8 points to contenders within 20 points of the leader. Aggression influences the forecheck and how hard the wing presses. Creativity favours spin and board play. Teamwork opens a lateral outlet and leads a receiver when a shooting lane is blocked. The search rewards consecutive friendly touches, ending the sequence when the opponent touches the ball. Clutch contributes forward drive and super commitment under pressure. The risk setting and search limits come from the difficulty preset.

The CPU compares a ready super on a suitable lane against the normal move within its candidate budget. It considers an armed Stalwart guard under shot danger and anticipates a straight drive from a shooter lined up with a stationary ball at point-blank range. Against a blocker directly on the shot line, lateral adjustments follow the attack direction so swapping ends mirrors the play.

Learned opponent predictions fill the remaining places in the five-response list in descending priority, skipping patterns already present. A delay warning can add a separate coast scenario alongside them. The search uses the match’s challenge rule to project cards when a rollout ends early.

## Ballistic models

### Model selection

In the standard 3v3 game (standard rink, goals, ice and tuning, no clock, turn limit, margin or Deuce), any ruleset with Pulse uses `ububall-net-pulse.bin` and other rulesets use `ububall-net-standard.bin`. If that specialist is missing or incompatible, the browser tries the general `ububall-net.bin`, then the custom model below. Every other ruleset uses `ububall-net-custom.bin` when its declared capabilities cover the rules.

The worker accepts a model only if its physics version matches the current one and its weights are finite.

### Path 1 evaluator and policy (UBNN format 2)

`shared/cpu/nn.js`, `scripts/nn-generate.cjs`, and `scripts/train-nn.py` implement UBNN format 2. The default float16 residual network uses a `315 -> 256 -> 256 -> 256` trunk with LayerNorm and SiLU, a three-way next-goal value head, and an 18-output policy head. The observation includes all 15 skater stats, personality, current and next-turn stun, Super state, and ball striker and Sticky offset fields. Each side is encoded with `+x` as the attack direction, skaters in `[attack, support, defend]` order, and angles as `(cos, sin)`. Training applies vertical reflection to the signed observation and policy channels.

### Custom Ballistic (UBNN format 3)

UBNN format 3 plays custom games with 1 to 8 ubus a side. `shared/cpu/nn.js` keeps format 2 for the shipped Standard and Pulse specialists unchanged and adds format 3 beside it; `C.modelSupportsRules(model, rules)` decides which model may play a ruleset. Weight files, shards and their manifests carry their own format number, independent of the replay format and physics version.

**Weights.** A 24-byte header (`UBNN`, format 3, hidden width, 944 inputs, 3 layers, physics version, rules defaults, capability mask) is followed by the same float16 trunk as format 2 with a 48-output policy head. The capability mask names the rules families the model was trained on: `1` rosters and formations, `2` rink and goal geometry, `4` ball, ubu, ice, contact, surface and stat-balance physics, `8` Supers and mechanics, `16` clock, turn limit, margin, Deuce and tiebreak. A model plays a ruleset only if its physics version matches, the ruleset's defaults version is no newer than the model's, and every changed setting's family is in the mask. Classic, Pulse and Blitz need no bit. Blitz's planning clock is not an input, so Blitz shares weights.

**Observation (944).** Each team has eight ranked slots `[attacker, defender, support_0..support_5]`: the defender is the available ubu nearest its own goal's mouth, the attacker the available ubu nearest the ball, then supports by ball distance. Each slot has 52 channels: occupied and can-act masks, position, motion, card and stun (projected through multi-turn penalties and Knockout stuns when the search evaluates a settled position), daze, meter, Super readiness under the threshold and per-Super switches, all stats and personality, the goal it attacks, its kickoff spot, its role, and whether it may Guard where it stands. Empty slots are all zero. The ball block measures distances to each goal's actual mouth. The context block holds both goals' width, offset, depth and crease, the rink's size and corners, score, goals still needed under the margin and Deuce, overtime, the live clock and turn limit, the tiebreak, crease warnings and corner fouls. The last 60 channels encode the effective movement and mechanic rules relative to Standard. The policy decodes one move per controllable ubu back to its own slot. Disabled Guard and unavailable or disabled Supers are never emitted, and stunned or carded ubus hold.

**Symmetry.** The encoding is a horizontal reflection: the encoded team always attacks `+x` and its own goal keeps its offset sign. A seat-1 view (`M.rulesForSeat`, a 180-degree rotation) therefore equals the seat-0 encoding composed with the vertical reflection. Training reflects the 89 observation and 16 policy channels listed as `Y_FLIP_OBS_V3` and `Y_FLIP_POL_V3`, which include the goal offsets, the kickoff spots and the corner's side. `test/ububall-nn.test.js` checks all three identities exactly on uneven rosters with asymmetric goals and manual formations.

Value targets and the training curriculum are in [cpu-experiments.md](cpu-experiments.md#train-custom-ballistic-ubnn-format-3).

## Validation notes

The CPU suite checks reproducibility, search budgets, tactical fixtures, and planning across all six difficulty levels. The shooting and goaltending fixtures resolve selected plans through the match engine, including Pulse rebounds, Cannonball threats, Guard saves, and screened bank shots. The neural suite also trains a temporary v2 model and uses it to plan a Ballistic turn.
