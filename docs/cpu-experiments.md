# CPU experiments, benchmarks and training

Commands for measuring and training the CPU described in [cpu-simulation.md](cpu-simulation.md). Run them from the repository root, and keep reports and shards under the ignored `personal/` folder.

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

## Trace the selected play

For a local match, set `localStorage.setItem('ububall-cpu-debug', '1')` in the browser console and reload. The **Ububall CPU request** debug entries include the side, turn, seed, requested and searched level, model, time and failure reason. **Ububall CPU decision** records the level actually adopted or the fallback. These diagnostics omit moves, stay in the local console and do not change replay files. Remove the flag with `localStorage.removeItem('ububall-cpu-debug')` and reload to stop logging.

Pass `traceSearch: true` to `CPU.plan` to read `diagnostics.lineage` for a searched plan. The array starts with the seed, a neural proposal (`policy`), a coordinated play (`joint`) or a fresh team combination (`mix`). Later entries record single-skater changes, super choices, refinement, a second chance after early rejection (`recheck`) and defensive repairs. For example, `['mix', 'refine', 'refine']` credits the team combination that led to the final adjustments. No lineage is returned for idle or cancelled searches. Compare the same seed and public state with tracing off to verify identical plans, simulation counts and physics ticks.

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

## Response time

`node scripts/bench-cpu.cjs` plans eight fixed positions per mode for each difficulty in a single thread and reports the median, 90th percentile and slowest response. Options include `--positions`, `--modes` and `--levels`. The benchmark prints the UBNN format for neural searches. For Ballistic, both the benchmark and `sim:cpu` check the shipped models for compatibility. The simulator passes each selected path to its worker threads. A profile's `weightsPath` takes precedence over `--nn-weights`, followed by the shipped models. The tools stop if a requested Ballistic search would fall back to God.

Baseline before custom games (December 1, 2026, physics v31, Node 22.22, Intel i9-14900KF desktop):

| Level | Standard median / p90 ms | Pulse median / p90 ms |
| --- | --- | --- |
| Easy | 21 / 31 | 23 / 28 |
| Medium | 190 / 225 | 128 / 172 |
| Hard | 480 / 571 | 267 / 279 |
| Insane | 1,076 / 1,356 | 597 / 743 |
| Ububall God | 1,841 / 2,182 | 1,102 / 1,476 |
| Ballistic | 2,090 / 2,764 | 1,646 / 1,939 |

After giving the search its own physics copy (December 21, 2026, same desktop, both modes run at once):

| Level | Standard median / p90 ms | Pulse median / p90 ms |
| --- | --- | --- |
| Easy | 21 / 43 | 17 / 64 |
| Medium | 149 / 218 | 64 / 118 |
| Hard | 286 / 375 | 104 / 129 |
| Insane | 639 / 843 | 369 / 416 |
| Ububall God | 1,097 / 2,306 | 623 / 714 |

With God also searching the opponent's reply first (single thread, about 20 match turns per mode), its median turn went from 997 to 1,513 ms in Standard and from 338 to 533 ms in Pulse. In 60 matches per mode it beat the previous God 53-7 in Standard and 58-2 in Pulse.

A script that both plans and plays turns must load `scripts/lib/separate-search.cjs` before `ububall-cpu.js`; without it the same search runs 1.5 to 2 times slower.

Phone timings still need measuring in a phone browser. Custom-game timing budgets, including 8v8, are agreed against this baseline.

## Study policy moves from the same position

```powershell
node scripts/nn-policy-study.cjs --standard web/assets/ububall-net-standard.bin --pulse web/assets/ububall-net-pulse.bin --seeds 2 --out personal/nn-policy-study
```

The study samples seeded God, pure-policy, and Ballistic games and includes tactical fixtures. It tests each plan against the same set of opponent replies and compares goal outcomes. Scoreless Pulse branches get a second turn with the same heuristic continuation for both sides. A position ties when its goal difference summed across replies is equal. The report keeps cards, crease warnings, final ball position and the moves for each case. The ablations compare Ballistic with its own policy, opponent policy, or value head disabled one at a time. Policy lineage tracks direct proposals and refinements in the single-skater sweep and local fine-tuning. The report includes importable `.ububall` clips for the clearest policy gains and losses.

## Train UBNN format 2 models

The model format is in [cpu-simulation.md](cpu-simulation.md#path-1-evaluator-and-policy-ubnn-format-2).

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

To compare a specialist with parallel simulator workers, set `weightsPath` on the Ballistic profile and pass the matching `--mode`.

Regenerate v1 shards before training v2. The trainer requires the v2 shard manifest, and the worker requires a v2 model with the current physics version and finite weights. After training, restart `npm run dev` to copy the model assets to the public directory, then reload the game.

The optional `--policy-focus pulse` setting emphasizes Pulse examples with an immediate goal for either side, a moving loose-ball race, a defensive Guard, or a charged Super use. It caps the combined policy weight at twice the normal weight. Value targets and validation loss use the same settings as the default `--policy-focus uniform`. Train both variants on the same shards and use separate output paths before comparing them in Ballistic.

## Train Custom Ballistic (UBNN format 3)

The model format is in [cpu-simulation.md](cpu-simulation.md#custom-ballistic-ubnn-format-3).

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
