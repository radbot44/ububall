# UBNN v3 (`NN_FORMAT = 3`) Technical Specification & `custom-games` Audit

Target branch: `radbot44/ububall` (`custom-games`, commit `c04ec20`, physics `P.VERSION = 31`, replay `FORMAT = 7`, `Rules.DEFAULTS = 3`).

---

## 1. Audit of `custom-games` (`c04ec20`): 12 Concrete Blockers & Seams

| # | File(s) & Lines | Current Behavior on `custom-games` | Required Fix for Milestone 5 & Cloud Batch |
| --- | --- | --- | --- |
| 1 | `scripts/nn-generate.cjs:23-24`, `nn-eval.cjs:22`, `nn-sweep.cjs:14-15`, `nn-policy-study.cjs:13-15`, `nn-pulse-comparison.cjs:11,15` | Directly `require('../shared/cpu/nn.js')`, `evaluate.js`, `opponent.js`, and `constants.js`. Since Milestones 2–3 converted `shared/cpu/*.js` into `function build(K)` factories, running `node scripts/nn-generate.cjs` throws `TypeError: syncSlidesFromBodies is not a function` and `NN.NN_FORMAT === undefined`. | Access all CPU & NN symbols through `const cpu = C.forRules(state.rules)` (and export `buildOpponentResponses` / `planBasinKey` / `roles` on `shared/ububall-cpu.js`'s `build()` return object where needed by study scripts). |
| 2 | `scripts/nn-generate.cjs:26-30,46-81`, `scripts/nn-eval.cjs:25-54` | Hardcodes 3v3 `KICKOFF_POS` (7 bodies), loops `i < 6`, indexes `state.bodies[6]` as ball, and resets to standard coordinates on goal. | Build initial bodies with `M.kickoff(phys, rules, radii)`, loop `i < layout.skaters`, index ball via `state.bodies[layout.ball]`, and reset post-goal via `M.resetToKickoff(phys, state.bodies, state.rules)` while zeroing transient turn fields on `0..layout.skaters-1`. |
| 3 | `shared/ububall-physics.js:66` | `P.forWorld` keeps a 64-entry FIFO `worlds` Map, while `M.physics(P, rules)` (`ububall-match.js:183`) and `C.forRules(rules)` (`ububall-cpu.js:39`) cache via `WeakMap`s keyed by `rules` and `physics`. | Always construct one frozen `rules = Rules.resolve(...)` object per match and obtain `const phys = M.physics(P, rules)` and `const cpu = C.forRules(rules)` so random custom worlds GC cleanly without thrashing within a match. |
| 4 | `shared/cpu/nn.js:91-97,276`, `scripts/train-nn.py:274,570` | Hardcodes `(b.meter ?? 0) >= 100` for Super readiness and ignores `P.superEnabled(key)` and `supers.meter.threshold`. In custom games, arming a disabled individual super throws `Error('Super unavailable.')` inside `M.resolveTurn` (`ububall-match.js:1192`), and `threshold < 100` misses legal Super arms. | Gate arming strictly on `!classic && M.superAvailable(P, b)` (`!b.stunned && !b.carded && b.meter >= P.option('supers.meter.threshold', 100) && P.superEnabled(b.equippedSuper?.key)`), and encode explicit `superReady` (`+12`) in each skater's feature block so `train-nn.py` masks `sup_loss` accurately. |
| 5 | `shared/cpu/nn.js:281-283` | `decodePolicyPlans` emits `guard: true` whenever `grdProb > 0.52 && !forbidGuardInCrease`, ignoring `mechanics.guard.enabled === false`. | Check `const guardEnabled = P.option('mechanics.guard.enabled', true);` before allowing Guard in `decodePolicyPlans`, and encode `canGuardHere` (`+51`) per skater slot for `grd_loss` masking. |
| 6 | `shared/cpu/nn.js:85-89`, `shared/ububall-match.js:1072-1082` | `projectSettled` (`zeroSettledVel: true`) assumes `carded` always clears next turn (`carded = false`) and checks only `b.stunnedNext`. Custom rules support `penaltyTurns` (`1..12`) and Knockout `stunTurns` (`1..12`). | Under `projectSettled`, project `nextPenalty = Math.max(0, (b.penaltyTurns || 0) - 1)`, `carded = nextPenalty > 0`, and `stunned = Boolean(b.stunnedNext) || nextPenalty > 0 || (b.stunTurns || 0) > 0`. |
| 7 | `shared/cpu/nn.js:54,189-190` | Uses `RINK_CY` instead of `GOALS[team].mid` / `GOALS[1 - team].mid` for defender role distance and ball-to-goal distances. | Use `GOALS[team].mid` for defender anchor distance and `GOALS[1 - team].mid` / `GOALS[team].mid` for ball-to-goal distances so offset goals (`-480..+480 px`) are measured to the actual net mouth! |
| 8 | `shared/cpu/nn.js:337,383`, `search.js:105,175,259,617`, `lookahead.js:17-18,140`, `evaluate.js:10-11,428-445` | Hardcodes `NN_FORMAT = 2`, `NN_WORLD`, `layout.standard && !M.victoryActive(rules)`, `bodies[6]`, `perm = [0,1,2]`, `oppT * 3 + k`, `sOwnCount === 3 && sOppCount === 3`, and omits `rules/clock/turn/overtime` from `nnCtx`. | Support **both** `model.format === 2` (standard 3v3 fast path, untouched) and `model.format === 3` (any ruleset covered by `model.capabilitiesMask`). Thread `rules`, `clock`, `turn`, and `overtime` through `nnCtx` in `search.js` and `lookahead.js`, and use `tr.ball`, `tr.oppStart + k`, and 8-slot buffers. |
| 9 | `web/ububall-cpu-worker.js`, `web/ububall-cpu-client.js`, `web/ububall.js:2744-2770`, `scripts/prepare-assets.cjs:22` | `prepare-assets.cjs` deletes any `.bin` not in `optionalAssets`; worker/client only pass `pulse: boolean` to `checkNeuralWeights`, hiding Ballistic whenever custom rules, non-3v3 rosters, or victory rules are active. | Add `'ububall-net-custom.bin'` to `optionalAssets` in `prepare-assets.cjs`. Pass `{ checkNeuralWeights: true, rules }` to the worker so it checks v2 specialists for Standard/Pulse 3v3 and `ububall-net-custom.bin` (`modelSupportsRules`) for custom rulesets; add explicit Ububall God fallback prompt on resume when weights are missing. |
| 10 | `shared/cpu/nn.js:26-30`, `scripts/train-nn.py:40-44` | Vertical reflection (`y -> 600 - y`) assumes centered goals, automatic 3v3 kickoff, and 4 symmetric corners without corner-side sign. | Reflect about `2 * rink.cy - y`: negate all 89 signed channels in `Y_FLIP_OBS_V3` (including `ownGoal.offset`, `oppGoal.offset`, per-slot `relAtkGoalDy` and `kickoffRelY`, ball `dyToOppGoal` / `dyToOwnGoal`, and `cornerSideY`) plus all 16 signed policy channels in `Y_FLIP_POL_V3`. |
| 11 | `test/ububall-nn.test.js:106` vs `shared/ububall-match.js:67` | Horizontal X-mirror (`x -> 2*cx - x`, `y -> y`) swaps left/right ends **without** negating `goal.offset`, whereas `M.rulesForSeat(rules, 1)` rotates 180° (`x -> 2*cx - x` **and** `y -> 2*cy - y`), swapping ends **and** negating `goal.offset`! | Keep `encodeObservation(..., team)` as pure horizontal X-reflection (`dir = team === 0 ? 1 : -1`, `y` unflipped, `ownGoal = goals[team]` with raw `+offset` = down). Consequently, a 180°-rotated seat-1 state (`M.rulesForSeat`) equals `encodeState(state0, 0)` **composed with** `Y_FLIP_OBS_V3`! Test both identities explicitly. |
| 12 | `scripts/nn-generate.cjs:343-345,366`, `scripts/train-nn.py:47-74` | `nn-generate.cjs` deletes all `*.bin` in `--out` on start and writes `shard_00.bin` + single `manifest.json`; `train-nn.py` expects a single `manifest.json`. | Add `--task-index` / `--task-count` (`BATCH_TASK_INDEX` / `CLOUD_RUN_TASK_INDEX`), unlink only the current task's prefix `shard_t000_*.bin`, emit `manifest_t000.json` (or `manifest.json` when single-task), and update `train-nn.py` to merge `manifest_t*.json` and `.bin`/`.bin.zst` shards. |

---

## 2. Binary Weight File Format (`NN_FORMAT = 3`) & Model Routing

### 2.1 Header Layout (24 Bytes Little-Endian)

| Byte Offset | Type | Field | Expected Value (`NN_FORMAT = 3`) |
| ---: | :--- | :--- | :--- |
| `0..3` | `uint32` | `magic` | `0x4e4e4255` (`"UBNN"` ASCII little-endian) |
| `4..5` | `uint16` | `format` | `3` (`NN_FORMAT_V3`; keep `2` supported in `parseWeights`!) |
| `6..7` | `uint16` | `H` | Hidden width (`384` recommended default; `16..2048` valid) |
| `8..9` | `uint16` | `D` | `944` (`NN_V3_INPUT_DIM`) |
| `10..11` | `uint16` | `layers` | `3` (stem Linear+LN+SiLU + 2 residual Linear+LN+SiLU blocks) |
| `12..15` | `uint32` | `physVersion` | `31` (`P.VERSION`) |
| `16..19` | `uint32` | `rulesDefaults` | `3` (`Rules.DEFAULTS`) |
| `20..23` | `uint32` | `capabilitiesMask` | Bitmask of trained families (`0x1f` = full Custom Games support; see below) |

**Capability Bitmask (`capabilitiesMask`)**:
- `1 << 0` (`0x01`): Variable & uneven rosters (`1..8` per side, automatic & manual kickoff formations)
- `1 << 1` (`0x02`): Custom rink dimensions (`width`, `height`, `corner`) & independent goal `width`, `offset`, `depth`, `crease`
- `1 << 2` (`0x04`): Custom ball, ubu, ice, contact, surface, and stat-balance physics (`ball.*`, `ubu.*`, `ice.*`, `contact.*`, `surfaces.*`, `stats.*`, `balance.*`)
- `1 << 3` (`0x08`): Custom Supers & mechanics (`supers.*`, `mechanics.*`, including disabled Guard/Supers)
- `1 << 4` (`0x10`): Custom clock, turn limit, winning margin, Deuce/Advantage, and tiebreak (`sudden-death`, `draw`, `margin`)

`modelSupportsRules(model, rules)` checks:
1. If `model.format === 2`: returns `P.forWorld(Rules.world(rules)) === P && Rules.rosterLayout(rules).standard && !M.victoryActive(rules)`.
2. If `model.format === 3`: checks `model.physVersion === P.VERSION`, `rules.defaults <= model.rulesDefaults`, and verifies every non-standard group in `Rules.changes(rules)` has its corresponding capability bit set in `model.capabilitiesMask` (`0x1f` covers all valid Rules Defaults 1–3 games).

**Parameter Count & Asset Size (`H = 384`, `fp16` tensors starting at byte offset `24`)**:
- Stem: `944 * 384 + 384 * 3 = 363,648`
- Block 1 + Block 2: `2 * (384 * 384 + 384 * 3) = 297,216`
- Value head (`384 -> 3`) + Policy head (`384 -> 48`): `(384 * 3 + 3) + (384 * 48 + 48) = 19,635`
- **Total parameters**: **`680,499` fp16 params = `1,361,022` bytes (~1.30 MiB)** (or at `H = 256`: `387,123` params = `774,270` bytes / ~756 KiB). Forward evaluation in V8 takes ~0.06–0.11 ms per call (because `linearLnSilu` skips `xi === 0`, and unoccupied skater slots are all zeros!).

---

## 3. Exact `NN_FORMAT = 3` Tensor Layout (`D = 944`, `P = 48`, `ROW = 994`)

### 3.1 Deterministic 8-Slot Role Ordering (`roleOrderV3`)

For `side` (`team` at `slots 0..7`, `1 - team` at `slots 8..15`) with `count = tr.count` (`1 <= count <= 8`):
1. Active eligibility for role assignment: `active(i)` is `projectSettled ? (! (Math.max(0, (b.penaltyTurns || 0) - 1) > 0 || b.stunnedNext || (b.stunTurns || 0) > 0)) : (!b.carded && !b.stunned)`.
2. Let `pool` be active local indices `0..count-1` (falling back to all `0..count-1` if every ubu on `side` is unavailable).
3. If `count === 1`:
   - `permOut[0] = 0`, and `permOut[1..7] = -1`.
   - Role flag follows `constants.js:211`: `danger = Math.abs(bx - ownGoalX) < rink.width * 0.36 && !behindBall(b0, ball, side)` (`isPrimaryDef = danger ? 1 : 0`, `isPrimaryAtk = danger ? 0 : 1`, `isLoneUbu = 1`).
4. If `count >= 2`:
   - **Defender (`defSlot`)**: element of `pool` minimizing `Math.hypot(sx[i] - ownGoalX, sy[i] - GOALS[side].mid)` (ties broken by smaller `i`).
   - **Attacker (`atkSlot`)**: element of `pool.filter(i => i !== defSlot)` (or all `i !== defSlot` if `pool` had size 1) minimizing `Math.hypot(sx[i] - bx, sy[i] - by)` (ties broken by smaller `i`).
   - **Supports (`supSlots`)**: all remaining indices `i in 0..count-1` (`i !== atkSlot && i !== defSlot`), sorted by ascending `(Math.hypot(sx[i] - bx, sy[i] - by), i)`.
   - Set `permOut[0] = atkSlot`, `permOut[1] = defSlot`, `permOut[2 .. count - 1] = supSlots[...]`, and `permOut[count .. 7] = -1`.

*(Why `[attacker, defender, support_0..5]` instead of v2's `[attacker, support, defender]`? Because in `2v2`, `count = 2` has an attacker and a defender with zero supports—placing `attacker` at `r = 0` and `defender` at `r = 1` keeps the striker and goalie at fixed slots across every roster size from `2` to `8`!)*

### 3.2 Per-Skater Block (`SKATER_V3_FLOATS = 52` × 16 slots = `832` floats, indices `0..831`)

Slots `s = 0..7` encode `team`'s ranked slots (`permOut[0..7]`); slots `s = 8..15` encode `(1 - team)`'s ranked slots (`oppPerm[0..7]`). For any unoccupied slot (`perm[r] === -1`), write `52` exact zeros (`0.0`). Otherwise let `base = s * 52`, `dir = team === 0 ? 1 : -1`, `halfW = rink.width * 0.5`, `halfH = rink.height * 0.5`:

| Offset | Name | Formula / Normalization | Y-Flip |
| ---: | :--- | :--- | :---: |
| `+0` | `occupied` | `1.0` (`0.0` for padding slots `r >= count`) | — |
| `+1` | `canAct` | `(!carded && !stunned) ? 1.0 : 0.0` (using projected next-turn stun/card when `projectSettled`) | — |
| `+2` | `relX` | `dir * (sx - rink.cx) / halfW` | — |
| `+3` | `relY` | `(sy - rink.cy) / halfH` | **Yes** |
| `+4` | `vxNorm` | `dir * (projectSettled ? 0 : (b.vx || 0)) / 900` | — |
| `+5` | `vyNorm` | `(projectSettled ? 0 : (b.vy || 0)) / 900` | **Yes** |
| `+6` | `omegaNorm` | `dir * (projectSettled ? 0 : (b.omega || 0)) / 30` | **Yes** |
| `+7` | `isCarded` | `carded ? 1.0 : 0.0` (`projectSettled`: `Math.max(0, (b.penaltyTurns || 0) - 1) > 0`) | — |
| `+8` | `isStunned` | `stunned ? 1.0 : 0.0` (`projectSettled`: `carded \|\| Boolean(b.stunnedNext) \|\| (b.stunTurns \|\| 0) > 0`) | — |
| `+9` | `sitOutTurns` | `Math.min(1, Math.max(cardTurnsRem, stunTurnsRem) / 6)` | — |
| `+10` | `dazeNorm` | `P.option('mechanics.daze.enabled', true) ? (b.daze \|\| 0) / Math.max(0.05, P.DAZE.max \|\| 0.4) : 0` | — |
| `+11` | `meterNorm` | `classic ? 0 : projMeter / 100` (with custom `refundScale` / `masteryRefund` applied if `projectSettled`) | — |
| `+12` | `superReady` | `(canAct && !classic && supEnabled && projMeter >= meterThreshold) ? 1.0 : 0.0` | — |
| `+13` | `holding` | `(!projectSettled && b.holding) ? 1.0 : 0.0` | — |
| `+14` | `guarding` | `(!projectSettled && b.guarding) ? 1.0 : 0.0` | — |
| `+15` | `ironCooldown` | `projectSettled ? 0 : Math.min(1, (b.ironCooldownTicks \|\| 0) / Math.max(1, P.IRON_COOLDOWN_TICKS \|\| 48))` | — |
| `+16` | `superActiveFrac` | `(!projectSettled && !classic && b.superActive) ? Math.min(1, (b.superTicks \|\| 0) / 720) : 0` | — |
| `+17` | `radiusDelta` | `((b.baseRadius ?? b.radius ?? 25) - 25) / 15` | — |
| `+18` | `logMassRatio` | `Math.log2(Math.max(0.25, b.baseMass ?? b.mass ?? 3) / 3)` | — |
| `+19` | `launchDelta` | `(P.launchSpeed(b) - 720) / 540` | — |
| `+20` | `reachDelta` | `((b.baseReach ?? b.reach ?? 25) - 25) / 15` | — |
| `+21` | `powerDelta` | `(b.power ?? 1) - 1` | — |
| `+22` | `curveDelta` | `(b.curveMult ?? 1) - 1` | — |
| `+23..30` | `superOneHot[0..7]` | `0` unless `!classic && supEnabled`; else `0.6 + 0.1 * level + (activeThisSuper ? 0.2 : 0)` | — |
| `+31` | `frictionDelta` | `((b.baseFriction ?? b.friction ?? 150) - 150) / 150` | — |
| `+32` | `maxSpinDelta` | `((b.maxSpin ?? 20) - 20) / 20` | — |
| `+33` | `gripDelta` | `((b.grip ?? 0.3) - 0.3) / 0.3` | — |
| `+34` | `bounceDelta` | `(b.baseBounciness ?? b.bounciness ?? 1) - 1` | — |
| `+35` | `strengthDelta` | `(b.baseStrength ?? b.strength ?? 1) - 1` | — |
| `+36` | `stabilityDelta` | `(b.baseStability ?? b.stability ?? 1) - 1` | — |
| `+37` | `efficiencyDelta` | `classic ? 0 : M.superStat(P, rawStats?.efficiency) - 1` | — |
| `+38` | `synergyDelta` | `(b.synergyMult ?? 1) - 1` | — |
| `+39` | `chemistryDelta` | `(b.chemistryMult ?? 1) - 1` | — |
| `+40..43` | `personality[0..3]` | `(aggression, creativity, teamwork, clutch) / 63` (default `0.5`) | — |
| `+44` | `relAtkGoalDx` | `dir * (sideAtkGoalX - sx) / rink.width` (`sideAtkGoalX` is the goal `side` attacks!) | — |
| `+45` | `relAtkGoalDy` | `(sideAtkGoalMidY - sy) / rink.height` | **Yes** |
| `+46` | `kickoffRelX` | `dir * (slotKickoff.x - rink.cx) / halfW` | — |
| `+47` | `kickoffRelY` | `(slotKickoff.y - rink.cy) / halfH` | **Yes** |
| `+48` | `isPrimaryAtk` | `1.0` if primary attacker on `side`, else `0.0` | — |
| `+49` | `isPrimaryDef` | `1.0` if primary defender on `side`, else `0.0` | — |
| `+50` | `isLoneUbu` | `count === 1 ? 1.0 : 0.0` | — |
| `+51` | `canGuardHere` | `(canAct && guardEnabled && !(sideCreaseWarned && M.inCrease(P, b, side) && !(superReady && isStalwart))) ? 1.0 : 0.0` | — |

### 3.3 Ball Block (`BALL_V3_FLOATS = 20`, indices `832..851`)

Let `B = 832`, `ownG = GOALS[team]`, `oppG = GOALS[1 - team]`, `diag = Math.hypot(rink.width, rink.height)`:

| Offset (`B+k`) | Name | Formula / Normalization | Y-Flip |
| ---: | :--- | :--- | :---: |
| `+0` | `ballRelX` | `dir * (bx - rink.cx) / halfW` | — |
| `+1` | `ballRelY` | `(by - rink.cy) / halfH` | **Yes** |
| `+2` | `ballVx` | `dir * bvx / 1200` | — |
| `+3` | `ballVy` | `bvy / 1200` | **Yes** |
| `+4` | `ballOmega` | `dir * bom / 25` | **Yes** |
| `+5` | `ballOnFire` | `(!projectSettled && ball.onFire) ? 1.0 : 0.0` | — |
| `+6` | `fireTicksNorm` | `projectSettled ? 0 : Math.min(1, (ball.fireTicks \|\| 0) / Math.max(1, P.FIRE_TICKS \|\| 60))` | — |
| `+7` | `paceNorm` | `projectSettled ? 0 : (ball.pace \|\| 0) / 1200` | — |
| `+8` | `ballCurveMult` | `projectSettled ? 0 : (ball.curveMult ?? 1) - 1` | — |
| `+9` | `strikerPower` | `projectSettled ? 0 : (ball.strikerPower ?? 1) - 1` | — |
| `+10` | `distOppGoal` | `Math.hypot(oppGoalX - bx, oppG.mid - by) / diag` | — |
| `+11` | `dyOppGoal` | `(oppG.mid - by) / rink.height` | **Yes** |
| `+12` | `distOwnGoal` | `Math.hypot(ownGoalX - bx, ownG.mid - by) / diag` | — |
| `+13` | `dyOwnGoal` | `(ownG.mid - by) / rink.height` | **Yes** |
| `+14` | `strikerSide` | `projectSettled ? 0 : (ball.strikerTeam === team ? 1 : ball.strikerTeam === 1 - team ? -1 : 0)` | — |
| `+15` | `openingShot` | `(!projectSettled && ball.openingShot) ? 1.0 : 0.0` | — |
| `+16` | `stickOffX` | `stickOffset ? dir * stickOffset.x / 50 : 0` | — |
| `+17` | `stickOffY` | `stickOffset ? stickOffset.y / 50 : 0` | **Yes** |
| `+18` | `ballRadiusDelta` | `((ball.radius ?? 18) - 18) / 14` | — |
| `+19` | `ballLogMass` | `Math.log2(Math.max(0.25, ball.mass ?? 1))` | — |

### 3.4 Asymmetric Team, Goal, Rink, Victory & Tactical Context Block (`CONTEXT_V3_FLOATS = 32`, indices `852..883`)

Let `C0 = 852`, `s = rules.settings`, `v = s.victory`, `ownEnd = team === 0 ? s.goals.left : s.goals.right`, `oppEnd = team === 0 ? s.goals.right : s.goals.left`, `vicState = M.victory(rules, scores, clock, Math.max(0, turn - 1), overtime)`:

| Offset (`C0+k`) | Name | Formula / Normalization | Y-Flip |
| ---: | :--- | :--- | :---: |
| `+0` | `ownCountNorm` | `ownCount / 8` | — |
| `+1` | `oppCountNorm` | `oppCount / 8` | — |
| `+2` | `countDiffNorm` | `(ownCount - oppCount) / 7` | — |
| `+3` | `ownGoalWidth` | `ownEnd.width / s.rink.height` | — |
| `+4` | `ownGoalOffset` | `ownEnd.offset / halfH` (`+` is down in world coords; negates on Y-flip!) | **Yes** |
| `+5` | `ownGoalDepth` | `ownEnd.depth / 120` | — |
| `+6` | `ownGoalCrease` | `ownEnd.crease / halfW` | — |
| `+7` | `oppGoalWidth` | `oppEnd.width / s.rink.height` | — |
| `+8` | `oppGoalOffset` | `oppEnd.offset / halfH` | **Yes** |
| `+9` | `oppGoalDepth` | `oppEnd.depth / 120` | — |
| `+10` | `oppGoalCrease` | `oppEnd.crease / halfW` | — |
| `+11` | `rinkLogW` | `Math.log2(s.rink.width / 880)` (spans `[-1, +1]` across `440..1760`) | — |
| `+12` | `rinkLogH` | `Math.log2(s.rink.height / 480)` (spans `[-1, +1]` across `240..960`) | — |
| `+13` | `rinkAspect` | `(s.rink.width / s.rink.height) / (880 / 480) - 1` | — |
| `+14` | `rinkCornerFrac` | `(2 * s.rink.corner) / Math.min(s.rink.width, s.rink.height)` | — |
| `+15` | `scoreDiffNorm` | `Math.max(-1, Math.min(1, (ownScore - oppScore) / 5))` | — |
| `+16` | `goalsTargetOn` | `v.goals !== null ? 1.0 : 0.0` | — |
| `+17` | `ownGoalsNeeded` | `v.goals === null ? 1.0 : Math.min(1, Math.max(1, Math.max(v.goals - ownScore, oppScore + reqMargin - ownScore)) / 8)` | — |
| `+18` | `oppGoalsNeeded` | `v.goals === null ? 1.0 : Math.min(1, Math.max(1, Math.max(v.goals - oppScore, ownScore + reqMargin - oppScore)) / 8)` | — |
| `+19` | `marginNorm` | `((v.margin ?? 1) - 1) / 4` | — |
| `+20` | `deuceState` | `vicState.deuce ? 1.0 : (v.deuce && v.goals !== null ? 0.35 : 0.0)` | — |
| `+21` | `overtimeMode` | `overtime === 'sudden-death' ? 1.0 : overtime === 'margin' ? 0.5 : 0.0` | — |
| `+22` | `clockRemNorm` | `v.time != null && !overtime ? Math.min(1, Math.max(0, v.time - clock) / 14400) : 1.0` (`14400` ticks = 60s) | — |
| `+23` | `turnsRemNorm` | `v.turns != null && !overtime ? Math.min(1, Math.max(0, v.turns - (turn - 1)) / 40) : 1.0` | — |
| `+24` | `tiebreakCode` | `v.tiebreak === 'draw' ? -1.0 : v.tiebreak === 'margin' ? 0.5 : 0.0` (`0` = `sudden-death`) | — |
| `+25` | `ownCreaseWarn` | `fouls?.crease?.[team] ? 1.0 : 0.0` | — |
| `+26` | `oppCreaseWarn` | `fouls?.crease?.[1 - team] ? 1.0 : 0.0` | — |
| `+27` | `cornerSideY` | `corner === null ? 0.0 : ((corner & 2) ? 1.0 : -1.0)` (`-1` top, `+1` bottom) | **Yes** |
| `+28` | `cornerOwnMinusOpp` | `corner === null ? 0.0 : (((corner & 1) === team) ? 1.0 : -1.0)` | — |
| `+29` | `cornerProgress` | `corner === null ? 0.0 : Math.min(1, (fouls?.cornerTurns \|\| 0) / Math.max(1, P.option('mechanics.corner.stallTurns', 2)))` | — |
| `+30` | `strikeAccessDiff` | `((hints?.strikeOther ?? 300) - (hints?.strikeOwn ?? 300)) / 600` (`+` favors `team`) | — |
| `+31` | `coneCoverDiff` | `((hints?.coneOther ?? 300) - (hints?.coneOwn ?? 300)) / 600` (`+` favors `team`) | — |

### 3.5 Effective Gameplay Rules Block (`RULES_V3_FLOATS = 60`, indices `884..943`)

All 60 channels are **team-symmetric and Y-reflection invariant** (so zero entries in `Y_FLIP_OBS_V3`, and standard `Rules.builtIn('standard')` maps almost entirely to `0.0` deltas for sparse stem efficiency! Note `planning.milliseconds` / Blitz is intentionally **excluded** so Blitz shares weights identically):

- `884`: `isTimedTurn` (`s.turn.end === 'time' ? 1.0 : 0.0`)
- `885`: `turnTicksNorm` (`(M.liveTurnTicks(rules, clock, overtime) - 240) / 2640`)
- `886`: `equalStats` (`s.stats.mode === 'equal' ? 1.0 : 0.0`)
- `887`: `statStrengthDelta` (`s.stats.mode === 'equal' ? -1.0 : (s.stats.strength - 100) / 100`)
- `888`: `ballFrictionDelta` (`(s.ice.ballFriction - 85) / 160`)
- `889`: `ubuFrictionDelta` (`(s.ice.ubuFriction - 100) / 150`)
- `890..894`: Ball physics (`(s.ball.grip - 0.3) / 0.5`, `s.ball.bounce - 1`, `(s.ball.drag - 0.00015) / 0.0005`, `(s.ball.curve - 0.06) / 0.12`, `(s.ball.spinDecay - 5) / 20`)
- `895..901`: Ubu movement (`(s.ubu.launch - 720) / 540`, `(s.ubu.traction - 150) / 150`, `(s.ubu.grip - 0.3) / 0.5`, `(s.ubu.maxSpin - 20) / 20`, `(s.ubu.spinDecay - 5) / 20`, `(s.ubu.settledSpinDecay - 30) / 40`, `(s.ubu.curve - 0.06) / 0.12`)
- `902..907`: Contact & spin-strike (`(s.contact.bounce - 0.88) / 0.5`, `s.contact.spinTransfer - 1`, `s.contact.strikePower - 0.5`, `(s.contact.strikeGain - 1) / 2`, `(s.contact.closeSpinGain - 2) / 3`, `s.mechanics.spinStrike.enabled ? 0.0 : -1.0`)
- `908..913`: Surfaces (`s.surfaces.wall.restitution - 0.82`, `(s.surfaces.wall.gripScale - 1) / 2`, `s.surfaces.wall.meteorBank ? 0.0 : -1.0`, `s.surfaces.post.restitution - 0.96`, `s.surfaces.net.restitution - 0.60`, `s.surfaces.net.meteorBank ? 1.0 : 0.0`)
- `914..920`: Global Supers & Meter (`s.supers.enabled ? 0.0 : -1.0`, `((s.supers.meter.spent ?? 100) - 100) / 100`, `(s.supers.meter.threshold - 100) / 100`, `(s.supers.meter.rate - 0.85) / 1.5`, `s.supers.meter.durationScale - 1`, `s.supers.meter.refundScale - 1`, `(s.supers.meter.cooldownTicks - 360) / 720`)
- `921..928`: Per-Super enable & signature power scalars (`stalwart`, `knockout`, `sticky`, `cannonball`, `magnet`, `colossus`, `shockwave`, `ghost`: `-1.0` if disabled or `!s.supers.enabled`, else `0.0 + primaryPowerDelta`, e.g. `(cannonball.impulse - 1) / 2`, `(magnet.pull - 1000) / 2000`, `(colossus.radius - 56.25) / 30`, `(shockwave.force - 1100) / 2000`, `(knockout.stunTurns - 1) / 4`, `(sticky.holdTicks - 480) / 720`, `(stalwart.friction - 3) / 4`, `(ghost.ticks - 720) / 720`)
- `929..938`: Core mechanics (`guard.enabled ? (guard.boost - 1.25) : -1.0`, `iron.enabled ? (iron.boost - 1.5) : -1.0`, `fire.enabled ? (fire.strength - 2.8) / 4 : -1.0`, `fire.enabled ? (fire.threshold - 840/720) : 0.0`, `drafting.enabled ? (drafting.frictionCut - 0.4) : -1.0`, `daze.enabled ? (daze.max - 0.4) : -1.0`, `passing.enabled ? (passing.redirect - 0.35) : -1.0`, `checks.enabled ? (checks.gripBoost - 0.55) : -1.0`, `rim.enabled ? (rim.bounceScale - 0.35) : -1.0`, `crease.enabled ? (crease.allowance - 1) / 4 : -1.0`)
- `939..943`: Foul durations & key stat-balance curves (`crease.enabled ? (crease.penaltyTurns - 1) / 6 : 0.0`, `corner.enabled ? (corner.stallTurns - 2) / 8 : -1.0`, `balance.size.launch + 0.16`, `balance.carveDrive.boost - 0.20`, `balance.temperedShot.powerExp - 0.75`)

### 3.6 Policy Output (`NN_V3_POLICY_DIM = 48`, Shard Columns `944..991`) & Exact Symmetry Lists

For each of the 8 own-team ranked slots `r = 0..7`, `base = r * 6`:
- `+0`: `cosA` (`dir * Math.cos(angle)` when moving, `1.0` when `guard` or idle, `0.0` if `r >= ownCount`)
- `+1`: `sinA` (`Math.sin(angle)` when moving, `0.0` otherwise) — **Y-Flip negated!**
- `+2`: `power` (`[0, 1]`, `0` on `guard` or `r >= ownCount`)
- `+3`: `spin` (`dir * spin` in `[-1, 1]` when moving, `0` otherwise) — **Y-Flip negated!**
- `+4`: `superArm` (`1.0` or `0.0`)
- `+5`: `guard` (`1.0` or `0.0`)

**Exact Constant Arrays (Identical in JS and Python)**:
- `Y_FLIP_OBS_V3` (`89` indices): `[3, 5, 6, 45, 47, 55, 57, 58, 97, 99, 107, 109, 110, 149, 151, 159, 161, 162, 201, 203, 211, 213, 214, 253, 255, 263, 265, 266, 305, 307, 315, 317, 318, 357, 359, 367, 369, 370, 409, 411, 419, 421, 422, 461, 463, 471, 473, 474, 513, 515, 523, 525, 526, 565, 567, 575, 577, 578, 617, 619, 627, 629, 630, 669, 671, 679, 681, 682, 721, 723, 731, 733, 734, 773, 775, 783, 785, 786, 825, 827, 833, 835, 836, 843, 845, 849, 856, 860, 879]`
- `Y_FLIP_POL_V3` (`16` indices): `[1, 3, 7, 9, 13, 15, 19, 21, 25, 27, 31, 33, 37, 39, 43, 45]`

---

## 4. Value Target Semantics & Masked Policy Losses (`train-nn.py`)

### 4.1 Shard Columns `992` (`OUTCOME`) and `993` (`TURNS_TO_RES`)

Custom Games adds time caps, turn limits, winning margins, Deuce, and three tiebreaks (`sudden-death`, `draw`, `margin`). Buffer each round's rows in `roundBuf` until either **a goal is scored** or **the match ends / stalls**:
1. **Goal scored on turn `T` by `goalTeam` (`0` or `1`)**:
   - Every unmasked turn `k` in `roundBuf` receives `OUTCOME = +1` (for `goalTeam`) / `-1` (for `1 - goalTeam`), and `TURNS_TO_RES = (roundBuf.length - 1) - k`.
2. **Scoreless segment ends because the match ended at a Clock or Turn Cap (`state.phase === 'over'`)**:
   - If `state.winner === null` (**formal Draw** under `victory.tiebreak === 'draw'`): `OUTCOME = 0`, `TURNS_TO_RES = (roundBuf.length - 1) - k` (a genuine tactical draw—defending a tie into the buzzer is neutral `0.0`, better than conceding `-1.0` and worse than winning `+1.0`!).
   - If `state.winner !== null` (**clock/turn cap win on score lead**): the leading side successfully killed the clock! Label the final cap-protected segment with attenuated win credit `OUTCOME = +0.65` for `state.winner` and `-0.65` for `1 - state.winner` (`TURNS_TO_RES = (roundBuf.length - 1) - k`), teaching Ballistic both clock-killing defense when ahead and urgency when trailing near expiry!
3. **Unfinished safety-cap truncation (`turnsPlayed === maxTurns && state.phase !== 'over'`)**:
   - If `roundBuf.length < stallThreshold` (`90` timed / `30` settled): mask with `VALUE_MASK = -2.0` (censored tail).
   - Otherwise (`roundBuf.length >= stallThreshold`): `OUTCOME = 0.0` (true positional stalemate).
4. **Exploratory noise turn (`exploreSide >= 0`)**:
   - Always record the **unperturbed teacher's plans** in `944..991` (clean policy target) and set `OUTCOME = -2.0` (`VALUE_MASK`) for both sides on that turn so noisy execution never biases value supervision.

In `build_soft_value_targets(outcome, turns_to_res, gamma)`:
- `valid = (outcome > -1.5) & np.isfinite(outcome)`
- `disc = np.power(gamma, np.clip(turns_to_res, 0.0, 240.0))`
- For any `valid` row with signed `s = np.clip(outcome, -1.0, 1.0)`:
  - `edge = s * (0.5 + 0.5 * disc)` (for `s = +1` at `t = 0`, `edge = +1.0 -> [1, 0, 0]`; for `s = +0.65` clock-kill at `t = 0`, `edge = +0.65 -> [0.65, 0, 0.35]`; for `s = 0` draw, `edge = 0 -> [0, 0, 1]`)
  - `targets[:, 0] = np.maximum(0.0, edge)`
  - `targets[:, 1] = np.maximum(0.0, -edge)`
  - `targets[:, 2] = 1.0 - np.abs(edge)`

### 4.2 Exact Per-Slot Masked Policy Losses (`8` Slots)

Reshape `p_pred` and `p_true` to `(N, 8, 6)` and `own_sk = bx[:, :8 * 52].reshape(N, 8, 52)`:
- `can_act = own_sk[:, :, 1] > 0.5` (automatically `False` for unoccupied slots `r >= ownCount`, stunned slots, and carded slots!)
- `can_guard = own_sk[:, :, 51] > 0.5` (automatically `False` when `mechanics.guard.enabled === false` or crease-warned in crease without Stalwart!)
- `sup_ready = own_sk[:, :, 12] > 0.5` (automatically `False` when `supers.enabled === false`, individual super disabled, or `meter < threshold`!)
- `not_guard = p_true[:, :, 5] < 0.5`
- `grd_mask = can_guard.float()`
- `pwr_mask = (can_act & not_guard).float()`
- `sup_mask = sup_ready.float()`
- `moving_mask = (can_act & not_guard & (p_true[:, :, 2] > 0.02)).float()`

Every denominator uses `.sum().clamp_min(1.0)` so even a `1v8` batch or all-disabled-Supers batch has smooth, well-scaled gradients with zero `NaN`s!

---

## 5. Stratified 8-Family Custom Curriculum & Disjoint Seed Protocol

### 5.1 Training Family Mix (`--mode custom-v3`)

| Family Key | Share | Rules Sampled (all validated via `Rules.resolve` + `Rules.problems(settings, { radii })`) |
| :--- | ---: | :--- |
| `anchor_standard_pulse` | `18%` | Exact built-in `standard`, `pulse`, `classic`, `classic-pulse` (keeps 3v3 tactical sharpness high) |
| `small_rosters` | `12%` | `1v1`, `2v2`, `1v2`, `2v1` on `600..1100 × 320..560` rinks (teaches lone-ubu attack/cover alternation) |
| `large_rosters` | `14%` | `4v4` through `8v8` with automatic & perturbed legal manual formations (`50%` timed, `50%` settle) |
| `uneven_rosters` | `14%` | Asymmetric `1v3`, `2v4`, `3v6`, `1v8`, `4v7`, `5v8` (swapping heavy side 50/50) |
| `offset_asymmetric_goals` | `14%` | Independent `goals.left/right` offsets (`-260..+260 px`), widths (`70..260 px`), creases (`50..160 px`), corners (`0..220 px`) |
| `extreme_physics` | `10%` | Small/large ball (`6..30 px`), fast/slow launch (`360..1500 px/s`), low/high ice friction, bouncy/dead walls, high spin/curve |
| `tuned_supers_mechanics` | `10%` | Individual supers disabled (e.g. no Magnet/Sticky), Guard or Iron disabled, low threshold (`40..80%`), high Cannonball/Shockwave |
| `clock_turn_deuce` | `8%` | Live simulation clock (`15s..90s`), turn caps (`8..35`), `margin = 2..3`, `deuce = true`, tiebreaks (`sudden-death`, `draw`, `margin`) |

### 5.2 Disjoint Seed Ranges (Zero Leakage Guarantee)

- **Training + 10% SHA-256 Seed-Hash Validation**: `seed` in `[100_000, 799_999]` (`task t` of `MatchesPerTask M` uses `100_000 + t * M .. 100_000 + (t + 1) * M - 1`).
- **Hyperparameter / Scale-Weight Sweep (`nn-eval.cjs` dev)**: `seed` in `[800_000, 849_999]`.
- **Final Held-Out Milestone 5 Report (`custom-games-handoff.md` evidence)**: `seed` in `[900_000, 949_999]`, including **reserved held-out compound combinations** never sampled together during training (e.g., `7v4 + asymmetric offset goals + 45s clock + draw tiebreak` and `8v8 + 8px ball + Guard disabled + Deuce`).
