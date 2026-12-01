# Custom games implementation handoff

Owner-approved scope, December 1, 2026. This document describes work to implement. Read AGENTS.md and the current match, CPU, replay, rink-stage and online specifications before changing their contracts.

## Player experience

From **New match → Custom game**, a player can start with Standard or a built-in preset, change rules, preview the rink and formations, and play locally against any CPU difficulty or issue a private online challenge, including inside a Discord Activity. Support two teams, one ball, opposing ends, and simultaneous moves. Each side independently fields **1 through 8 ubus**. Both CPUs must play either side of an uneven match. Private online games use the same rules as local games. Public matchmaking uses its established rules.

Keep highlights, match stats and replays. Distinguish custom results wherever standard competitive records or balance calibration depend on standard conditions. Support named local presets and standalone rules import/export. Account sync and a public preset gallery are outside the agreed release scope.

## Rules the editor must cover

Basic and Advanced edit the same ruleset. Basic gives players the setup controls they are likely to use for an entire game. Advanced exposes **every meaningful gameplay parameter**, including individual coefficients, thresholds, durations and mechanic switches. For each subsystem, inventory both named constants and gameplay values embedded in calculations. Record each setting's meaning, units, standard value, valid range, dependencies and affected consumers. Internal integration frequency, solver substeps, tolerances, CPU budgets and replay encoding stay implementation details.

| Area | Required controls and behavior |
| --- | --- |
| Rink | Independent playable width and height, corner radius, goal opening, depth, position along the end boards, and crease size. Support linked ends and independent settings per defending team. Move the posts, net, crease, goal detection and CPU target together. Store ends in rink coordinates so switching the viewing seat preserves the actual layout. Start range trials at 0.5×–2× the standard 880 × 480 area dimensions on each axis. Measure usable bounds. Keep body sizes in world units as the rink changes. |
| Rosters and kickoff | Independent counts from 1–8, legal automatic formations for every count, optional drag placement in each team's own half, reset to the chosen formation after a goal. Signed-in players and guests can fill empty places with temporary match-only ubus, including in private online play. Keep owned lineup selection separate from portable rules. |
| Clock and victory | Goals to win, timed matches, turn-limited matches, configurable winning margin and tennis-style deuce/advantage. Planning clock supports untimed play. Simulated turns can run to settlement or stop after an editable duration and carry motion forward. Treat the match clock, planning clock and simulation duration as separate controls. |
| Ball, ice and contact | Ball radius, mass, friction, air drag, curve, spin decay and bounce. Ubu size, mass, launch speed, traction, grip, max spin, spin decay and curve. Expose contact bounce and spin transfer, strike strength, and wall/post/net restitution and grip. Audit effective contact geometry too; a global minimum hit radius can otherwise defeat a small-ball setting. |
| Collectible stats | Equalized, normal DNA-derived, and adjustable strength of stat differences. Apply settings to the bodies created for this match. Keep the DNA interpretation, mint, ownership and saved collection intact. Configure supers independently so equal stats with supers is legal. |
| Supers | Enable/disable supers globally and individually. Configure starting meter, gain sources, gain rates, thresholds, activation, duration and refund behavior. Expose individual gameplay parameters for all eight supers. Examples include Colossus size, mass, growth time and launch effect, Cannonball impulse, Magnet radius/pull, Sticky carry duration/friction, Shockwave trigger radius/force, Stalwart movement modifiers, Knockout stun and Ghost phasing duration. Resolve global settings, per-super settings and mastery effects consistently in preview and simulation. |
| Other mechanics | Expose individual toggles and gameplay tuning for Guard, Iron saves, fire/heat, spin strikes, drafting, daze, passing, checks, and all other named contact, movement and stat-balance mechanics. Include thresholds, strengths, decay, cooldowns and bonuses where applicable. The implementing agent should reconcile the inventory against physics and match code before declaring Advanced complete. |
| Fouls | Independent crease and corner rules, thresholds and penalty durations. A side whose only ubu is penalized submits a forced idle move and resumes control when eligible. Handle a whole team being temporarily unavailable in local, online and CPU planning. |

Use the existing game UI, a live rink preview, numeric entry with sliders where useful, and reset per setting or group. Show units and which team defends each goal. Explain invalid combinations at the controls involved. Validate physical fit, goal opening versus ball diameter, offsets versus corners, and legal spawn spacing using actual body sizes. Exercise interacting extremes, including high speed with a small ball and both teams at maximum size. Final supported numeric ranges require measurements. Eight per side is the approved maximum.

## Scoring decisions to verify during prototyping

The owner approved all victory modes above. The exact interactions below are **proposed defaults**. Show the owner these examples before freezing the rules format. Engine and roster work can proceed independently.

- **Match time.** Proposed clock counts live simulation ticks. Planning, pause, reconnect waits, celebrations and replays consume none. A goal on the last eligible tick counts; a later goal does not. For settle-based turns, show how time advances when the ice comes to rest early. Confirm whether a wall-clock match option is wanted.
- **Turn limits.** One simultaneous launch by both teams consumes one turn, including a turn ending in a goal. Track match-wide turns across kickoffs. Show used/remaining turns and restore both elapsed time and turn count on resume.
- **Margins and deuce.** For first to five, win by two, 5–3 ends the match. At 4–4 show Deuce, at 5–4 show Advantage, at 5–5 return to Deuce, and at 6–4 finish. Proposed tennis-style deuce uses a two-goal margin. Other margin values can display the remaining lead needed. Confirm whether deuce should be selectable independently of the margin.
- **Competing end conditions.** Proposed behavior lets an enabled score target end the game early. At a time or turn limit, settle the result from the score at the boundary. Offer an explicit cap resolution for a tie or insufficient winning margin, such as draw, sudden death, or continue until the margin is reached. Confirm which choices ship and the default. Specify terminal results for draws independently of incomplete games, clips and forfeits.

## Engine and rules format

1. Make the **default game representable in the same versioned rules format** as every preset. Supply built-ins and named user rules. JSON is the recommended standalone format. Use one schema for defaults, validation, editor labels/units and import/export. Give built-ins stable identifiers. Preset names are display metadata.
2. Resolve settings once at match creation into immutable rules and derived geometry, formations, team ranges, ball index, timing, scoring and physics values. Pass that context to live play, predictions, CPU workers and rollouts, replay and server resolution. Independent matches and CPU trials must coexist without mutating global tuning.
3. Preserve deterministic ordering for bodies, slots, collision resolution and simultaneous moves. Audit fixed scratch buffers, slot arithmetic, bitmasks, role triples and fast paths. An 8v8 match has 17 bodies. A 1v8 and an 8v1 match have different team boundaries despite having the same total. Derive those boundaries once.
4. Use bounded, finite values, cross-field validation and consistent units at all entry points. Set limits for input size and simulation work using the expensive legal cases. Resolve stable defaults by rules version. An exported game must reconstruct the same effective rules after presets or defaults evolve.
5. Preserve the current Standard behavior and deterministic replay fingerprint as a baseline. Record existing Classic, Pulse and Blitz combinations as fixtures for translating modes into rules, including Pulse carry-over and Blitz's human planning deadline.

## CPU and Ballistic

**Heuristic CPU.** Generalize role assignment, candidates, opponent predictions, saves, bank shots, pass lanes and evaluation to the actual goals, crease, roster, rules and end condition. A lone ubu alternates between attacking and covering. Larger teams need coordinated lanes, support and defense with bounded candidate search. Disabled actions must disappear from candidate generation. Lookahead must understand clock expiry, turns remaining and winning margin. Benchmark response time on desktop and a representative phone at each difficulty, including 8v8. Agree on timing budgets from the baseline.

**Neural CPU.** Current Ballistic combines heuristic search with policy proposals and learned positional evaluation. The current encoder assumes six skaters in three ordered roles per team and the policy emits 18 outputs for three ubus. Update the observation, action decoder, value targets, generator, training pipeline, weight format, worker and evaluation together. A starting design is eight slots per side with presence/action masks, one action per occupied controllable slot, and features for the effective gameplay rules, both goal locations, and score/clock/turn/deuce state. Preserve per-player identity when mapping outputs back to slots. Revisit training symmetry: a vertical reflection must reflect displaced goals and formations too. Team perspective changes must swap the corresponding team-specific rules.

Train using the generalized planner on varied configurations. Evaluate on held-out combinations with side swaps and comparable thinking budgets. Report strength and latency separately for small, large, uneven, offset-goal, extreme-physics, tuned-super and clock/deuce games. Include a check that neural proposals and evaluation actually executed. Keep current models available for compatible standard games. Indicate compatible model availability before kickoff and offer an explicit God fallback when resuming without weights. Finished custom support includes real Ballistic play across the advertised rules range.

## Replay, online and presentation

- Embed the **complete effective rules** in every new .ububall replay, including clips. Record the rules/defaults version, variable rosters and plans, and match state needed to seek or play on, including elapsed match time, turn count, penalties and victory state. A preset rename, deletion or future rebalance must not change playback.
- Add a **Rules** button to replay viewing, including imported games. Compare embedded effective rules with the **default game rules for that recorded version**. Show changed fields grouped by category, including side-specific changes, with default and actual values. If differences exist, offer **Export rules** to download a complete reusable standalone rules file. If none exist, display “Standard rules” for the default ruleset and omit the export action. Determine modification by effective values, including when a player edits a value and resets it. Editing a named preset does not change the comparison baseline.
- Preserve existing replays wherever their physics can still be reproduced. Inspect legacy reader and library cleanup before changing versions; the current library removes replays from other physics versions. Cover legacy Standard and existing mode combinations, seeking, turn clips, anonymous export, stats, MP4 framing and play-on. Keep the physics, replay container and rules schema versions distinct.
- Private online hosts propose settings. Both players can inspect the effective rules before readying. Editing clears readiness. Server validates and freezes rules at kickoff, resolves moves authoritatively and supplies the rules and current match state to reconnecting clients and spectators. Keep private drafts, ownership checks, Activity membership and existing forfeit behavior.
- Verify the rink drawing, goal/crease art, camera fit, seat mirroring, pointer-to-world mapping, shot previews, stats overlays, and replay/export framing on unusual aspect ratios and offset goals. Support phone team selection and move entry for all eight slots using direct rink selection and a selected-ubu control panel.

## Delivery order and evidence

| Milestone | Demonstration required |
| --- | --- |
| 1. Baseline and rules | Record Standard fingerprints, replay import and representative CPU timings. Load Standard through the same rules schema as a custom preset. |
| 2. Complete custom 3v3 | Change geometry, offset one goal, adjust friction and victory target. Aim, play, export, seek and continue. Export rules via the replay Rules button, import them into New match, and reproduce the setup. |
| 3. Full roster range | Play 1v1, 1v8, 8v1 and 8v8; exercise asymmetric automatic and manual formations, penalized players, mobile input, post-goal reset and heuristic performance. Check all counts 1 through 8 for legal plans and formations. |
| 4. Advanced rules and editor | Deliver the inventory of editable gameplay values, individual super tuning, timing and victory cases, presets and validation. Demonstrate different rulesets coexisting and Standard replay compatibility. |
| 5. Custom Ballistic | Deliver compatible weights, reproducible training/evaluation instructions, held-out results by game family and device timings. Demonstrate neural decisions with eight slots and asymmetric goals. |
| 6. Private online | Complete a private challenge with unequal teams, independent goals and custom victory rules. Verify readiness reset, reconnect, spectating, server authority, and replay-to-preset export. |

Use focused regression coverage for core physics, replay determinism, format compatibility and authoritative online rules. Use real browsers/devices for interaction and rendering, and the CPU simulation harness for tactical quality and performance. Follow repository test policy. This handoff covers implementation and verification; deployment is a separate owner decision.

## Progress

- **Milestone 1 (December 1, 2026).** Rules schema, standard values, validation and rules files are in `shared/ububall-rules.js` ([rules-file.md](rules-file.md)). Every mode is a built-in ruleset, and the match engine, replay reader and online room read the mode's turn length, carried motion, planning time, stats, supers and winning score from it. The physics fingerprint (v31), the v31 golden replay and the recorded play of all eight modes are unchanged. CPU response times are recorded in [cpu-simulation.md](cpu-simulation.md#response-time); phone timings are still to measure. Matches still name their rules by `mode`. Since then: matches carry their effective rules as `state.rules`, replays embed them (format 7; format 6 still imports), and online games freeze their lobby mode's built-in rules at kickoff.
- **Milestone 2 (in progress, December 1, 2026).** Done: rink size and corners, per-end goal opening, offset, depth and crease, and ball and ubu friction are rules settings; physics and the CPU are built per world, and Standard stays bit-identical (physics fingerprints, the eight mode fingerprints and CPU plans from Easy to Ububall God). Both CPUs play and score on asymmetric rinks. Left: drawing and camera for other rink sizes and goal positions (the presentation still draws the standard rink), New match → Custom game with the editor and rules import, the replay Rules button and export, then the end-to-end demonstration.

## Repository entry points

| Work | Start here |
| --- | --- |
| Engine and match rules | shared/ububall-physics.js, shared/physics/{constants,turn,step,collide}.js, shared/ububall-match.js, docs/ububall.md |
| CPU and training | shared/ububall-cpu.js, shared/cpu/, web/ububall-cpu-worker.js, scripts/nn-generate.cjs, scripts/train-nn.py, scripts/nn-eval.cjs, docs/cpu-simulation.md |
| Replay and viewing | shared/ububall-replay.js, web/ububall-playback.js, web/ububall-theater.js, docs/ububall-file.md |
| Rink and setup | web/ububall.js, web/ububall-presentation.js, web/ububall-webgl.js, web/game-ui.js, docs/rink-stage.md |
| Online | server/ububall-room.js, server/ububall-object.mjs, web/ububall-online.js, docs/ububall-online.md |
