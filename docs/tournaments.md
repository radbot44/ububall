# Tournaments — design

Local, single-device knockout tournaments in the spirit of a party game's bracket mode: pick a size, add your teams, fill the rest with CPU teams and play through to a champion. It is arcade, not a sporting simulation. Setup stays short, results land fast and the bracket is the show.

The tournament screen lives in `web/ububall-tournament-ui.js`, with match and lineup integration in `web/ububall.js`.

Nothing here is online. A tournament runs on one device, with any number of people passing it around. Nothing is saved to the account yet.

## Decided (owner, 2026-12-11)

1. **Bracket sizes.** 8, 16, 32 or 64 teams, single elimination, no byes. Teams are seeded by team strength (the sum of their ubus' [Ability Scores](ability.md)) so the strongest meet late. Seeding is the only difficulty curve: no per-round difficulty ramp.
2. **Entries.** Any number of entries. Each is a saved team or a generated CPU team, and each is controlled by a **Human** or the **CPU**, chosen per entry. A person can play all their entries, hand some to friends on the same device, or let the CPU play their saved team ("sim it") and watch how far it goes.
3. **Team names.** Every entry gets a generated name, built from the six-letter words the uburithm can produce that are also real English words (see [Team names](#team-names)). Human entries can rename theirs.
4. **CPU matches: Instant or Real.** One setting for the whole tournament.
   - **Instant:** matches with no human in them are decided at once by the quick sim (below). The bracket fills in within seconds.
   - **Real:** every such match runs the full engine with the CPU planner, in the background, while people play their own matches. More human entries means more hidden sim time.
   - Either way, **Finish instantly** quick-sims whatever Real matches are still running, and any match can be **watched** live on the rink instead. A watched match runs on the real engine and its result is the one that counts.
5. **Brain and Brawn.** Two controls, in tournaments and in the normal setup board:
   - **Brain** is the CPU difficulty: Easy, Medium, Hard, Insane, God (Ballistic only where its model is loaded), the existing [CPU levels](cpu-simulation.md).
   - **Brawn** is how good generated CPU ubus are, by ability percentile. The bands overlap on purpose:

     | Brawn | Ability percentile |
     | --- | --- |
     | Random | 0–100 (what CPU teams get today) |
     | Chump | 0–40 |
     | Fella | 30–70 |
     | Goon | 60–100 |
     | Charged | 90–100 |

   - Brawn only shapes generated CPU teams. A saved team always plays with its real ubus, whoever controls it.
   - In a tournament Brawn defaults to **Random**, so the field varies naturally and seeding sorts it out. There is no separate "Mixed" setting.
6. **CPU teams keep their look.** Generated CPU ubus still come one from each of the three rarest appearance deciles (70th, 80th, 90th+), as `rarity.starterTeam` does now, and each ubu is also drawn inside the Brawn band. Appearance rarity and ability are independent (correlation 0.006 over 20,000 random ubus), so combining them skews neither.
7. **Fresh field every time.** CPU teams and their names are generated anew for each tournament. Team DNA comes from platform randomness, like all random DNA, and is kept in the tournament record; names and match seeds come from the tournament's seed.
8. **Same rules every round,** taken from the rule card at setup. A tournament match always has a winner: the rules' **Tied at the cap** (`victory.tiebreak`) hides **Draw** and defaults to **Sudden death**. The quick sim never produces a tie.
9. **Knocked out.** When the last human-controlled entry is out, show the run and offer to follow the team that beat them, **Sim to the end** (a fast cascade of the remaining results, then the champion reveal) or **Keep watching** (round by round, as before).
10. **Device only.** Tournaments in progress and finished ones live on the device. Nothing goes to the account for now.
11. **Full record and replays.** A finished tournament keeps its whole record: date, size, settings (rules, Brain, Brawn, CPU match mode), every entry with its name, ubus and controller, the bracket, every score and how each match was decided (played, watched, real sim, quick sim). Every match that ran on the real engine keeps its replay, CPU-vs-CPU matches included. Tournament replays sit apart from the normal "latest 25" list and don't push out regular replays. Replays already refuse another physics version, so after a physics change a tournament's record stays and its replays show as expired.
12. **Phones.** Real-mode background sims use fewer workers on phones so the match being played stays smooth, at the cost of a slower round.
13. **Where it lives.** Tournament opens from Home and shares the match setup board’s rules and saved-team picker. The two setup screens have separate Home buttons. Quick play resumes the tournament played most recently, if it is still in progress.
14. **Brain and Brawn on the normal board.** They replace each side's difficulty stepper: every side with CPUs gets its own Brain and Brawn, and changing Brawn rerolls that side's CPU slots. In a tournament, one Brain and one Brawn apply to all generated CPU teams.
15. **Team size.** Set once for the whole tournament with a **Team size** stepper in the settings, 1 to 8 a side, default 3 (owner, 2026-12-11). The board takes that size for every side, so Auto picks the rink for it as for a match, a pinned rink too small for it falls back to Auto, and the goal target follows the rink. Custom rules set their own size; the stepper greys out and shows it. A saved team plays its first N ubus; CPU teams are generated at that size; a team short of it is filled at the tournament's Brawn. Bigger teams stack their ubus a little tighter in the bracket.
16. **Name pattern.** Two real words, modifier then mascot ("Acidic Zydeco", "Ablaze Abacus").
17. **Word list.** A hand-picked subset of the real-word list (modifiers and mascots, a few hundred each) is published in ububall's `shared/`. The full list stays private in uburoom.
18. **Trophies.** Open the local archive from tournament setup or the bracket.
19. **Quick sim matches real games.** The quick sim is fitted to real-engine results and is not made to favour stronger teams, so Instant and Real tournaments play out alike, upsets included.
20. **Seeding.** Every entry, human or CPU, is seeded by team strength; human entries are not kept apart, so they can meet in any round.
21. **Several at once.** Any number of tournaments can be in progress on a device, up to a cap of 20 (a 21st asks to delete one).
22. **No abandoned tournaments.** A tournament is in progress until it has a champion, or deleted. Deleting removes it and its replays completely; nothing of it is kept. Finished tournaments can be deleted the same way.
23. **Setup layout.** Desktop shows the team list and format alongside the seeded preview. Phones switch between Teams, Format and Draw. Each entrant has a name, lineup and You or CPU control. Editing the lineup changes the tournament draft without overwriting a saved team. The tournament's Brawn fills any empty slots.
24. **Hand-over by team.** Human teams are played on this device; the hand-over screen says "Pass to *team name*". Players have no names of their own.
25. **Bracket on the ice.** The top and bottom halves meet at center ice. Each stack of ubus moves inward on a win and stays dimmed where it lost. Orange marks the selected path and gold traces the champion's run. A team opens its seed, placement, results and available viewing options. Pan and zoom to inspect a crowded draw or use **Find my team** to recenter. The setup preview keeps its generated teams while the format allows and uses the same field when play starts.
26. **Between matches.** After each match the camera returns to the bracket, the round's other results land one by one with an upset callout, and the next match offers **Play** and **Sim it**. Any undecided CPU match can be tapped to watch it on the regular Match loop: once a match has advanced past Turn 1 (in a Real-mode background worker or a paused rink watch), it offers **Watch live** (dropping in at the turn reached so far with full prior stats and replay history) and **From start** (starting fresh at Turn 1 / opening kickoff); before Turn 1 finishes it shows a single **Watch** button. Any background worker simming the match soft-stops and the rink plays it with the tournament's deterministic match seed, move reveals, 240 Hz skating, instant goal replays, post-match summary, and **Sim it** / **Back to bracket** controls. Leaving early returns to the bracket (resuming background simming in Real mode), and tapping **Watch live** later picks up from whichever turn is further ahead. The other matches keep simming meanwhile; their results wait and land on the bracket when it is back (owner, 2026-12-11). Real mode shows live scores and queue status alongside **Finish instantly**. A match left partway through (the menu's **Back to home**, or a reload) keeps its place: the menu returns to the bracket, **Play** picks the match up where it was, and **Sim it** ends it and sims the result instead; **End match** drops it so it starts over. On the ice a tournament match names no ubus: its sides are each one player's, and name tags only tell apart a side that mixes people and CPUs (owner, 2026-12-11).
27. **Ubus with names.** Wherever a team name shows (setup, bracket, match cards, champion, Trophies), its ubus show beside it, so teams are memorable.

## How it works

### Setup

Tournament setup remembers the last format.

- **Size:** 8 / 16 / 32 / 64.
- **Team size:** the Team size stepper, 1 to 8 a side, default 3 (Custom rules set their own).
- **Entries:** add saved teams (signed in) or the device's current team, each marked Human or CPU, each with its generated name. The rest of the bracket is filled with CPU teams.
- **Brain** and **Brawn** for the generated CPU teams.
- **CPU matches:** Instant / Real.
- **Rules:** the existing rule cards, minus Draw.
- **Start** reveals the seeded bracket with its names.

### Running a round

- Human matches are played one after another on the rink, with the existing hot-seat hand-over (rink-stage decision 11) naming the team whose turn it is ("Pass to Acidic Zydeco").
- When two human entries meet, it is an ordinary hot-seat match.
- In **Real** mode, the round's CPU-only matches are queued to background workers when the round opens and run while people play. The board shows how many games are still simulating and offers **Finish instantly**.
- In **Instant** mode, CPU-only matches resolve when the round opens; results land as a quick cascade with a callout when a lower seed wins.
- The bracket is a board cut around the rink ([decision 25](rink-stage.md)), with the draw over the ice. The picked match is on the left and its round on the right. Under them are what the match leads to, **Trophies**, the keys for looking around, what else you can do and the main thing in orange. On an upright phone the rink is on top and the two panels are side by side under it. Browse completed rounds without losing progress.
- In **Instant**, **Watch the final** is available in an all-CPU field or once the last local team is out. Confirm how many games to skip, then the game saves the draw through the semifinals and opens the championship live. If the finalists are already known, it opens directly. A final watched to completion counts and gets a replay. **Sim to the end** still settles the whole draw immediately.
- **Follow team** reserves the selected CPU team's next game for live viewing, even in Instant mode. Following lasts for this session and stops when the team loses or the viewer leaves the watched match early.
- The round closes when every match has a winner; the next round's matches are drawn from the bracket.

A tournament in progress is saved after every result, so closing the app and coming back resumes it.

### Quick sim

Decides a match in well under a millisecond from the two teams' ubus and a seed derived from the tournament seed and the match's place in the bracket:

- Team strength is the sum of its ubus' Ability Scores, which are expected goal differential per match.
- The strength difference sets each side's goal rate; goals are drawn until one side reaches the goal target, so scores look like real ones.
- The weaker team wins often enough to make upsets real. Its exact spread is tuned against real-engine results at Medium (an offline calibration with the existing simulation scripts, not part of `npm test`).

**Implemented** as `quickSim({ rules, strengths, seed })` and `strength(codes, rules)` in `shared/ububall-tournament.js` (about 1 µs per match). Each goal goes to the left side with chance 1 / (1 + e^(−0.206 d)), where d is the strength difference; goals arrive about every 5 turns of ~668 ticks, and `M.victory` decides when the match ends, so turn and time caps, overtime and tiebreaks behave as in a real match. Rules with equal stats (Classic) make every match a coin flip.

`scripts/quick-sim-calibrate.cjs` refits it. Fitted on 600 real Standard matches at Medium between teams of random Brawn (slope 0.206 ± 0.048):

| Strength gap | Matches | Stronger side wins, real | Quick sim |
| --- | --- | --- | --- |
| 0–0.25 | 78 | 53% | 52% |
| 0.25–0.5 | 87 | 56% | 56% |
| 0.5–1 | 167 | 50% | 61% |
| 1–2 | 195 | 63% | 68% |
| 2+ | 73 | 86% | 78% |

A Charged team against a Chump team is a gap of about 2.5. Ability decides real matches less than one might expect, so upsets are common.

### Real sim

**Implemented** in `shared/ububall-sim.js`, the headless match runner (`create` with `step` / `stepAsync` for turn-by-turn play, `play` / `playAsync` for a whole match; in the browser, `web/ububall-tournament-ui.js` pairs two warm `web/ububall-cpu-worker.js` workers over a direct `MessageChannel` so both sides plan every turn in parallel and reuse loaded Ballistic weights across matches):

- Inputs: both rosters (`{ dna, super }` per ubu, as replays store them), rules, a planner per side (a Brain level or planner config), a 32-bit seed.
- Loop: `ububall-cpu` plans for each side, `ububall-match` resolves the turn, and a goal restarts from `kickoffBodies` (meters, stuns and penalties carried), until the rules end the match. Any roster size the rules allow.
- Each side's planner gets its own seed every turn, derived from the match seed, so the same inputs play the same match.
- Optionally records an ordinary replay, which re-simulates to the same goals.
- `scripts/cpu-simulation.cjs` plays its matches through it, with identical results to its previous loop. `scripts/stat-balance.cjs` keeps its own loop on purpose (owner, 2026-12-11): it fixes meters, turns off opening shots and mirrors loadouts to isolate stats, and its results stay comparable with past runs. The training and other benchmark scripts keep theirs too.

Measured on this desktop, one thread, Standard rules, random rosters: **Easy ~5 s** per match (~86 turns), **Medium ~15 s** (~32 turns; stronger CPUs score sooner). A 64-team Medium bracket is ~16 min of single-thread work, spread across workers and human play time. Hard and up, and phones, are unmeasured. A replay is roughly 0.5 KB per turn (76 KB for a 173-turn match).

### Generating CPU teams

**Implemented** as `brawnTeam(size, brawn)` in `shared/ububall-tournament.js`, with the bands in `BRAWN`. For each CPU slot, draw random DNA until it lands in its appearance decile and the Brawn band (`rarity.starterTeam` with a `keep` filter; slots cycle through the 70th, 80th and 90th+ deciles as CPU teams always have). Measured on a desktop at ~0.02 ms per draw, a 3-ubu team takes about 30 draws at Random, ~75 at Chump/Fella/Goon and ~300 at Charged; a full 64-team Charged field is ~0.4 s, which runs during the bracket reveal. Bigger rosters scale linearly.

In the normal setup board, Brawn rerolls that side's CPU slots.

### Team names

The source is `real_ubumfa_words.txt` (2,836 six-letter words), kept private in uburoom's `personal/` folder. It mixes nouns, adjectives and verbs, so a hand-picked subset goes into `shared/` as two lists, modifiers and mascots (decision 17). A name is one of each, modifier first (decision 16). Names come from the tournament seed, so a bracket always shows the same names, and no two teams in a bracket share one.

**Implemented:** the lists are `MODIFIERS` and `MASCOTS` in `shared/ububall-team-words.js`, and `teamNames(count, seed, taken)` in `shared/ububall-tournament.js` draws names without repeating a word within a bracket (`taken` names a further team, such as a renamed entry's replacement, around the ones already used). A word that works both ways (Orange, Karate, Junior) is in both lists and is still used once at most per bracket. The lists are generous, obscure words included (owner, 2026-12-11). Left out on purpose: words about people groups, cultures and religion, slurs, sex, drugs, violence, medical and gross-out words (Booger excepted, by the owner's request), brands, and anything that reads as a real-world insult rather than arcade silliness. The private working files (picked words, build script and the list of unused words) are in `personal/team-words/`.

### Storage

**Implemented** in `web/ububall-tournament-store.js`: its own IndexedDB database, `ububall-tournaments`, so the replay library and its 25-replay pruning never touch it.

- `tournaments`: one record per tournament, in progress or finished, rewritten after each result (`put`). `add` refuses a 21st tournament in progress (`error.code` `'full'`).
- `replays`: the `.ububall` file of every real-engine match, indexed by tournament. `remove` deletes a tournament and all its replays in one transaction (decision 22).

A tournament record (`create` in `shared/ububall-tournament.js`) is plain JSON, about 55 KB for 64 teams: format and physics version, rules (with Draw made sudden death), Brain, Brawn, CPU match mode, seed, every team (name, control, ubus, strength, seed number) and every round's matches (teams, match seed, result: scores, winner, how it was decided, replay id). `currentRound`, `pending`, `matchSetup`, `record`, `quickRound`, `quickToEnd`, `alive`, `humansAlive` and `placement` run it; the bracket pairs seeds 1 v N, 2 v N−1 and so on, placed so the top seeds meet last.

**Trophies** lists local tournaments in progress and finished cups. Resume a tournament or open **Victory lap** to see the champion, winning run, placements and final score. Replay the final when a compatible recording exists, or browse individual rounds. **Run it back** starts a separate tournament with the same field and rules and fresh match seeds.

On a new championship, the winning ubus enter in order with a gold sweep and confetti. Their fanfares share a key and tempo. Each ubu contributes a phrase in its own voice, then the lineup plays together. Replay the music from Victory lap, including for a saved trophy. Reduced motion skips the entrance effects.

**Share victory** opens a preview of Team photo, Road to the cup or Cup ticket. Save a PNG, copy it where supported or use the device share sheet. The picture uses the tournament lineup and scores. It contains no account details or replay data.

## Out of scope

- Account storage, cross-device history and any rewards (Bonus Packs or otherwise). Results are computed on the device and can be faked; rewards would need server-side checking and touch the [mint](mint.md) rules.
- Online or hosted tournaments, double elimination, round robins, leagues and seasons.
- Recurring CPU teams across tournaments.
