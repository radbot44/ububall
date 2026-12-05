# CPU planning and simulation

The local CPU evaluates complete team plans, one move per ubu for rosters of 1 to 8, through `ububallMatch.resolveTurn` (`fastSearch: true`, `fastTick: true`). It uses the match's own rules and physics: the 240 Hz timestep, the ruleset's turn length (at most 12 s when turns run until settled, 1 s in Pulse), explicit guard braking, supers, stun, and meter rules. It never receives the human's planned arrows or super arming choices, and judges every turn fresh without requiring match history so single-turn replays remain self-contained; on `hard` and above, optional resolved-turn `history` adapts opponent predictions to repeated setups (including alternating kickoff patterns) and offensive/defensive tendencies. Browser planning runs in a Web Worker from the public state captured at the start of the turn. Launch waits for that plan; a reset cancels old work. Worker failure or a ten-second timeout falls back to the heuristic planner.

The planner seeds search from the personality heuristic (`cpuPlans`). Goal-bound shot candidates use `goalStrike`, a zero-allocation scalar 2-body forward shot solver that refines launch angles for approach skew, grip spin, point-blank Spin Strike hooks, fireball curve, `0.82` and Meteor board-bank rebounds, and rounded-corner clearance while pruning side-clipping whiffs and irrelevant Super-armed duplicates upfront. `scanGoalAperture` projects defender motion forward before choosing open lanes, and `traceMovingBall` uses loose-ball physics to generate intercept candidates, including after rebounds. Coordinated plays include screen clears, Shockwave crease blasts, goalie knockouts, slot parks, Snap one-timers, Pack Draft breakaways, Rim-Around exits, wing breakouts, Magnet pulls, and Sticky drives and takedowns.

On defense, `assessOpponentThreat` estimates shot and cross-slot pass danger. The planner generates goal-line intercepts for incoming shots, Guard saves, and pocket coverage for a goalie with room under the crease allowance. Crease warnings and nearby teammates can shift coverage outside the crease. Candidate rollouts use match rules to evaluate whether a save or a crease violation occurs. Refinement focuses on skaters involved in the play and includes the goalie when a candidate concedes.

Multi-opponent presets use worst-case-aware screening (`bestMin`), exit early once a wobble-verified goal holds across all scenarios, and defer inline wobble on smooth midfield stepping stones until finalist selection. An early goal earns a tie-break bonus of up to 0.06% of the goal weight. When a Standard or Classic rollout reaches its horizon, `evaluateBodies` projects skater stopping slides and a six-substep, skater-aware ball coast. It scores discounted impending goals, crease warnings and cards, charged Super reserves, and positional features (`strikeAccess`, `coneCover`, `shotChance`). In Pulse, it uses end-of-turn positions and projects the ball’s carry-over velocity.

On Hard and above, the counter-search (`findCounter`) tests ball-path interceptions, goal-mouth blocks, checks on playmakers, and scoring replies such as far-post shots and Snap passes. It can reserve a finalist slot for a Guard or crease-pocket plan during an active threat. Insane and Ububall God reuse settled Turn-1 rollout states (or step canonical `finishTurn` settlement) to search a second turn when the first turn has no locked goal. Ububall God can search up to three turns in Pulse.

## Difficulty presets

Choose a CPU difficulty in **New match**. The initial default is Medium.

| Level | Label | Team candidates | Opponent scenarios | Horizon ticks |
| --- | --- | ---: | ---: | ---: |
| `easy` | Easy | 12 | 1 (Heuristic + live goal-line save) | 240 |
| `medium` | Medium | 36 | 2 (+ Guard brake / active threat shot) | 420 |
| `hard` | Hard | 56 | 3 (+ Open-corner sniper, striker check blitz, scoring-punish counter-search & history learning) | 500 |
| `insane` | Insane | 96 | 4 (+ Snap/curve rush, dual refine, counter-search, multi-pattern learning & 2-turn finalist look-ahead) | 580 |
| `god` | Ububall God | 160 | 4 (+ 720-tick rollout + 1.35s coast, dual wobble/refine, 2-round counter-search, dual-bridge 2-turn look-ahead & 3-turn Pulse chain) | 720 |
| `ballistic` | Ballistic | 160 | God scenarios and a learned response when distinct, with God counter-search and look-ahead | 720 |

Ballistic appears in **New match** once the browser worker loads compatible weights for the selected rules. It uses Ububall God's search budget, including the third Pulse turn, and adds candidate plays from the neural policy and a 55% neural blend for eligible positional evaluations. A saved Ballistic match can continue with Ububall God if the weights become unavailable. The other five presets use heuristic search by default, even when weights are installed.

Each candidate blends its average and worst outcome across the active opponent scenarios (`risk` weights in preset order are `.15`, `.35`, `.53`, `.55`, `.55`, `.55`), verifying execution `wobble` across all contenders within the final selection window. Final selection deduplicates quantized tactical basins (`planBasinKey`) before Boltzmann sampling (`temperature` values are `45`, `3.0`, `1.5`, `0.8`, `0.4`, `0.4`) so repeated local tweaks never drown out a sharp pass or bank shot. Team personality traits (`aggression`, `creativity`, `teamwork`, `clutch`) express style at equal strength through a bounded tie-break bias (`±8`) among near-optimal candidates rather than changing evaluation weights or risk tolerance.

## Run comparisons

From the repository root:

```powershell
npm run test:cpu
npm run sim:cpu -- --scenarios --a hard
npm run sim:cpu -- --scenarios --a god
npm run sim:cpu -- --games 5 --seed 1 --mode standard --a hard --b medium --output personal/cpu-standard.json
npm run sim:cpu -- --games 5 --seed 1 --mode standard --a god --b insane --trace --output personal/cpu-god.json
```

`--games` counts **pairs**: each seeded roster matchup runs twice, with sides swapped and each profile retaining its roster. Standard uses seeded DNA stats, personalities, loadouts and starting meters. Classic uses normal stats and no supers, retaining DNA personality. Both opponents plan independently from the same public state. Matches end at five goals or `--turns` (default 80). Capped matches are reported separately and never counted as wins on score alone. `legacy` selects the non-search heuristic planner, and `hold` supplies a stationary team.

Reports contain scores, wins, capped games, turn counts, simulation counts and mean/p95/maximum planning times. `--trace` records each turn's six moves, goal and physics tick count; seed, mode and side-swap flag reconstruct the starting state for replay. Keep experimental reports under ignored `personal/`.

## Compare rule weights and budgets

Pass `--config personal/cpu-experiment.json` with an `a` and/or `b` profile. Each can be a preset name (`easy`, `medium`, `hard`, `insane`, `god`, `ballistic`) or an object:

```json
{
  "a": {
    "level": "insane",
    "candidates": 160,
    "opponents": 4,
    "lookaheadTop": 4,
    "lookaheadBudget": 56,
    "risk": 0.55,
    "weights": { "goal": 10000, "progress": 1, "access": 0.35, "cover": 0.30, "meter": 0.35 }
  },
  "b": "hard"
}
```

Omitted values inherit the preset and default weights in `shared/ububall-cpu.js`. Candidate counts are bounded to 1–1000, opponent scenarios to 1–5, `lookaheadTop` to 0–20, `lookaheadBreadth` to 2–8, `lookaheadTicks` to 60–2880, `lookaheadBudget` to 0–400, `pulseDepth` to 1–3, `screenTop` to 1–1000, risk to 0–1 and weights to nonnegative finite values.

## Measure stat value

`scripts/stat-balance.cjs` and `scripts/ability-benchmark.cjs` play CPU-vs-CPU matches in parallel worker threads to measure stat swings and calibrate Ability Scores:

```powershell
npm run sim:stats -- --experiment sweep --pairs 20 --output personal/stat-sweep.json
npm run sim:stats -- --experiment regression --pairs 600 --seed 1001 --output personal/stat-regression.json
npm run sim:stats -- --experiment sweep --stats spin,curve,synergy,chemistry --pairs 40 --level medium
```

- **sweep:** for each stat, a team with it at 0 and at 255 on all three ubus (others neutral) plays an all-neutral team. Reports goal difference per match with a 95% interval and the win rate of decided matches; the swing (255 minus 0) ranks the stats.
- **regression:** every stat on every ubu is random. A least-squares fit of each pair's goal difference on the teams' average stat differences gives every stat's value at once, as goal difference per +128 team-average edge, with a 95% interval. It also absorbs interactions the sweep holds fixed.

Options: `--pairs`, `--seed`, `--level` (CPU preset, default `easy` for throughput), `--turns` (cap per match, default 60), `--threads`, `--stats` (comma-separated subset), `--output`. Results depend on how well the CPU uses each stat; confirm a ranking with a smaller `--level medium` run before acting on it. Keep reports under ignored `personal/`.

CPU search calls `resolveTurn` with `effects: false`, which skips presentation-only work (hit-stop look-aheads and the replay's starting snapshot) without changing any rule. In `fastSearch: true`, `cloneFastSkater` and `cloneFastBall` pre-populate a uniform body shape across all turns so V8 monomorphic caches stay intact after Turn 0 dynamic state transitions.

## Validation notes

The CPU suite checks reproducibility, search budgets, tactical fixtures, and planning across all six difficulty levels. The shooting and goaltending fixtures resolve selected plans through the match engine, including Pulse rebounds, Cannonball threats, Guard saves, and screened bank shots. The neural suite also trains a temporary v2 model and uses it to plan a Ballistic turn.

## Response time

`node scripts/bench-cpu.cjs` plans eight fixed positions per mode for each difficulty in a single thread and reports the median, 90th percentile and slowest response. Options: `--positions`, `--modes`, `--levels`. Ballistic uses the shipped weights for the mode.

Baseline before custom games (December 1, 2026, physics v31, Node 22.22, Intel i9-14900KF desktop):

| Level | Standard median / p90 ms | Pulse median / p90 ms |
| --- | --- | --- |
| Easy | 21 / 31 | 23 / 28 |
| Medium | 190 / 225 | 128 / 172 |
| Hard | 480 / 571 | 267 / 279 |
| Insane | 1,076 / 1,356 | 597 / 743 |
| Ububall God | 1,841 / 2,182 | 1,102 / 1,476 |
| Ballistic | 2,090 / 2,764 | 1,646 / 1,939 |

Phone timings still need measuring in a phone browser. Custom-game timing budgets, including 8v8, are agreed against this baseline.

## Study policy moves from the same position

```powershell
node scripts/nn-policy-study.cjs --standard web/assets/ububall-net-standard.bin --pulse web/assets/ububall-net-pulse.bin --seeds 2 --out personal/nn-policy-study
```

The study samples seeded God, pure-policy, and Ballistic games and includes tactical fixtures. It tests each plan against the same set of opponent replies and compares goal outcomes. Scoreless Pulse branches get a second turn with the same heuristic continuation for both sides. A position ties when its goal difference summed across replies is equal. The report keeps cards, crease warnings, final ball position and the moves for each case. The ablations compare Ballistic with its own policy, opponent policy, or value head disabled one at a time. Policy lineage tracks direct proposals and refinements in the single-skater sweep and local fine-tuning. The report includes importable `.ububall` clips for the clearest policy gains and losses.

## Train and run the Path 1 neural evaluator and policy

`shared/cpu/nn.js`, `scripts/nn-generate.cjs`, and `scripts/train-nn.py` implement UBNN format 2. The default float16 residual network uses a `315 -> 256 -> 256 -> 256` trunk with LayerNorm and SiLU, a three-way next-goal value head, and an 18-output policy head. The observation includes all 15 skater stats, personality, current and next-turn stun, Super state, and ball striker and Sticky offset fields. Each side is encoded with `+x` as the attack direction, skaters in `[attack, support, defend]` order, and angles as `(cos, sin)`. Training applies vertical reflection to the signed observation and policy channels.

```powershell
# 1. Generate v2 binary training shards across CPU worker threads (335 float32s / 1,340 B per row)
npm run nn:gen:quick
npm run nn:gen -- --matches 1200 --preset mixed --mode mixed --out personal/nn-shards-v2

# 2. Train on RTX 4090 (VRAM-resident CUDA bf16 PyTorch) and export web/assets/ububall-net.bin
python scripts/train-nn.py --shards personal/nn-shards-v2 --epochs 25 --batch-size 4096

# 3. Compare Ballistic or pure policy head-to-head against heuristic presets
npm run sim:cpu -- --games 10 --threads 1 --mode standard --nn-weights web/assets/ububall-net.bin --a ballistic --b god
npm run sim:cpu -- --games 10 --mode pulse --a "{\"level\":\"hard\",\"nn\":\"only\",\"weightsPath\":\"web/assets/ububall-net.bin\"}" --b medium
```

To train separate models, generate one dataset per mode and export each checkpoint to its own asset:

```powershell
foreach ($mode in @('standard', 'pulse')) {
    npm run nn:gen -- --matches 2000 --preset mixed --mode "$mode-pack" --out "personal/nn-$mode-shards"
    if ($LASTEXITCODE -ne 0) { break }
    python scripts/train-nn.py --shards "personal/nn-$mode-shards" --epochs 25 --batch-size 4096 --out "web/assets/ububall-net-$mode.bin" --report "personal/nn-$mode-report.json"
    if ($LASTEXITCODE -ne 0) { break }
}
```

In the standard 3v3 game (standard rink, goals, ice and tuning, no clock, turn limit, margin or Deuce), any ruleset with Pulse uses `ububall-net-pulse.bin` and other rulesets use `ububall-net-standard.bin`. If that specialist is missing or incompatible, the browser tries the general `ububall-net.bin`, then the custom model below. Every other ruleset uses `ububall-net-custom.bin` when its declared capabilities cover the rules. To compare a specialist with parallel simulator workers, set `weightsPath` on the Ballistic profile and pass the matching `--mode`.

Regenerate v1 shards before training v2. The trainer requires the v2 shard manifest, and the worker requires a v2 model with the current physics version and finite weights. After training, restart `npm run dev` to copy the model assets to the public directory, then reload the game.

The optional `--policy-focus pulse` setting emphasizes Pulse examples with an immediate goal for either side, a moving loose-ball race, a defensive Guard, or a charged Super use. It caps the combined policy weight at twice the normal weight. Value targets and validation loss use the same settings as the default `--policy-focus uniform`. Train both variants on the same shards and use separate output paths before comparing them in Ballistic.

## Custom Ballistic (UBNN format 3)

UBNN format 3 plays custom games with 1 to 8 ubus a side. `shared/cpu/nn.js` keeps format 2 for the shipped Standard and Pulse specialists unchanged and adds format 3 beside it; `C.modelSupportsRules(model, rules)` decides which model may play a ruleset. Weight files, shards and their manifests carry their own format number, independent of the replay format and physics version.

**Weights.** A 24-byte header (`UBNN`, format 3, hidden width, 944 inputs, 3 layers, physics version, rules defaults, capability mask) is followed by the same float16 trunk as format 2 with a 48-output policy head. The capability mask names the rules families the model was trained on: `1` rosters and formations, `2` rink and goal geometry, `4` ball, ubu, ice, contact, surface and stat-balance physics, `8` Supers and mechanics, `16` clock, turn limit, margin, Deuce and tiebreak. A model plays a ruleset only if its physics version matches, the ruleset's defaults version is no newer than the model's, and every changed setting's family is in the mask. Classic, Pulse and Blitz need no bit. Blitz's planning clock is not an input, so Blitz shares weights.

**Observation (944).** Each team has eight ranked slots `[attacker, defender, support_0..support_5]`: the defender is the available ubu nearest its own goal's mouth, the attacker the available ubu nearest the ball, then supports by ball distance. Each slot has 52 channels: occupied and can-act masks, position, motion, card and stun (projected through multi-turn penalties and Knockout stuns when the search evaluates a settled position), daze, meter, Super readiness under the threshold and per-Super switches, all stats and personality, the goal it attacks, its kickoff spot, its role, and whether it may Guard where it stands. Empty slots are all zero. The ball block measures distances to each goal's actual mouth. The context block holds both goals' width, offset, depth and crease, the rink's size and corners, score, goals still needed under the margin and Deuce, overtime, the live clock and turn limit, the tiebreak, crease warnings and corner fouls. The last 60 channels encode the effective movement and mechanic rules relative to Standard. The policy decodes one move per controllable ubu back to its own slot. Disabled Guard and unavailable or disabled Supers are never emitted, and stunned or carded ubus hold.

**Symmetry.** The encoding is a horizontal reflection: the encoded team always attacks `+x` and its own goal keeps its offset sign. A seat-1 view (`M.rulesForSeat`, a 180-degree rotation) therefore equals the seat-0 encoding composed with the vertical reflection. Training reflects the 89 observation and 16 policy channels listed as `Y_FLIP_OBS_V3` and `Y_FLIP_POL_V3`, which include the goal offsets, the kickoff spots and the corner's side. `test/ububall-nn.test.js` checks all three identities exactly on uneven rosters with asymmetric goals and manual formations.

**Value targets.** Rows are labeled per scoreless segment: `+1`/`-1` for the side that scores next, `+0.65`/`-0.65` when a clock or turn cap ends the match on a lead, `0` for a formal draw or a stalemate of at least 30 settled or 90 timed turns, and masked (`-2`) for shorter truncated segments and for turns with exploration noise (whose policy target is still the unperturbed teacher plan). The trainer turns a label `s` and its turns to resolution `t` into `[win, loss, draw]` with `edge = s (0.5 + 0.5 gamma^t)`. Policy sub-losses are masked per slot by can-act, may-Guard and Super-ready.

**Curriculum and seeds.** `--mode custom-v3` stratifies matches over eight families: anchor Standard and Pulse games (18%), small rosters (12%), large rosters (14%), uneven rosters (14%), offset and asymmetric goals (14%), extreme physics (10%), tuned or disabled Supers and mechanics (10%), and clock, turn limit and Deuce games (8%). Training seeds start at 100,000 (task `t` of `M` matches per task uses `100000 + tM` onward), hyperparameter sweeps use 800,000 to 849,999 and the final held-out report uses 900,000 to 949,999 (`nn-eval.cjs --held-out`).

```powershell
# One task of a Cloud Batch or Cloud Run Jobs array (or pass --task-index / --task-count):
# writes shard_t003_w00.bin ... and manifest_t003.json beside the other tasks' files.
$env:BATCH_TASK_INDEX = 3; $env:BATCH_TASK_COUNT = 64
node scripts/nn-generate.cjs --mode custom-v3 --matches 500 --preset balanced --out personal/nn-custom-shards

# Train on every task's manifest (.bin or .bin.zst shards); writes web/assets/ububall-net-custom.bin
python scripts/train-nn.py --shards personal/nn-custom-shards --hidden 384 --epochs 25 --batch-size 4096

# Paired, side-swapped Custom Ballistic versus Ububall God by family, with neural-path evidence
node scripts/nn-eval.cjs --weights web/assets/ububall-net-custom.bin --mode custom-v3 --pairs 64 --preset god --trace-policy --held-out
```

`nn-generate.cjs --format 2` (the default outside `custom-v3`) still writes the 3v3 shards for the Standard and Pulse specialists. The evaluation report gives wins, losses, formal draws and safety-capped games by family, planning time per turn, turns over the 10-second worker timeout, turns that fell back to God, policy proposals seeded, chosen plans descended from a proposal, and learned value evaluations.

## Sweep trainer settings on existing Pulse shards

```powershell
npm run nn:sweep -- --shards personal/nn-pulse-shards --incumbent web/assets/ububall-net-pulse.bin --out personal/nn-pulse-sweep
```

The sweep trains uniform, combined, immediate-goal-only, defensive Guard, and shorter value-horizon variants. It uses Python 3.11 on Windows and accepts `--python` for a different executable. The position screen gives every checkpoint the same fresh Pulse positions and opponent replies at the full Ballistic search budget. The two finalists play side-swapped matches against the incumbent with a reduced search budget and a 42-turn cap. Reports keep capped games separate from wins.

Use `--calibration` with an earlier full-budget Pulse `sim:cpu` report whose two profiles specify Ballistic weight paths. The sweep repeats those seeds with the reduced budget. Short matches rank finalists if calibration reproduces the full-budget ranking and at least half the games finish in each comparison. Otherwise the sweep uses the position ranking. Set `--full-pairs 4` to test the selected candidate against the incumbent at full budget on a separate set of seeds. Set `--seed` to change the disjoint benchmark seed ranges for a new experiment. Checkpoints and the incremental report are written to the run directory.

The sweep skips byte-identical weights when screening and selecting finalists. Repeat the same command with `--resume` to reuse completed stages. You can add `--full-pairs 4` on resume after reviewing a sweep that stopped at short matches.

## Train a Pulse policy head from competing plays

```powershell
node scripts/nn-pulse-comparison.cjs --out personal/pulse-comparison-run --seed 43001 --train 32 --holdout 8 --turns 8 --pairs 4
```

Supply a fresh output directory and a seed range disjoint from prior training. The runner snapshots the incumbent and assigns consecutive, separate roster seeds to training, position evaluation, and matches. Each position comes from a full-budget Ballistic versus God trajectory. The collector saves the God move, Ballistic move, policy proposals and distinct finalists against common replies. Each scoreless first turn gets a deterministic legacy continuation. The seed files include the encoded position after that first turn for future value training.

Both challengers start from the incumbent and update only its policy head with the same optimizer and number of steps. The control imitates God's selected plan. The comparison model adds a pairwise loss favoring candidates with higher mean net goals across replies. A seed file keeps every candidate for its root position together. The held-out position metric ranks saved moves by the training loss. The match test uses the actual emitted Ballistic plans.

Each matchup plays both seats on the same rosters, with a 180-turn cap and the default Ballistic search budget. The runner saves checkpoints and raw games in the run directory. The standings include completed wins, losses, caps, latency and a two-sided randomization test that swaps profile labels for whole roster pairs. Use a larger independent seed range to confirm a promising pilot.

The same branches can train a separate three-class value head to predict the following turn's goal under the recorded legacy continuation. The probe freezes the trunk and policy. It checks whether candidate endpoints for the same root and opponent reply are ordered correctly, restricted to branches that survived the first turn. The match command tests the exported head at the default neural blend on a fresh seed range.

```powershell
py -3.11 scripts/probe-pulse-value.py personal/pulse-comparison-run
node scripts/nn-pulse-comparison.cjs --value-from personal/pulse-comparison-run --out personal/pulse-value-matches --seed 43045 --pairs 4
```
