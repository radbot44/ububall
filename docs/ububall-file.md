# Match replays and the .ububall file

Implemented in `shared/ububall-replay.js` for replays of past matches and single turns under any rules, stored locally and exported as `.ububall`. Replays refuse files from another physics version.

## How a replay plays

A replay stores its complete effective rules ([rules-file.md](rules-file.md)), each turn's starting field and every skater's move (length determined by the rules' roster layout, 2–16 skaters), and plays a turn by re-simulating it with `P.startTurn` and `P.step` of the physics those rules give (`M.physics`), as goal replays do. Everything between turns (goals, kickoffs, fouls, meter) is in the next turn's snapshot, so only the in-turn physics has to match. Seeking loads the nearest turn's start and simulates forward without effects.

Re-simulation is exact within one JavaScript engine. JSON keeps every number except the sign of zero, which no position depends on (the replay test checks this). Engines may differ in the last bit of `Math` functions, so a replay watched in another browser can drift within a turn; the next turn's snapshot corrects it.

## Physics version

`VERSION` in `shared/ububall-physics.js` names how turns play out. Any change to `startTurn`, `step` or their tuning must bump it. Readers refuse a file with another physics version ("from an older/newer version of ububall"), and the replay library deletes stored replays it can no longer play (another physics version, or a format other than 7 or 6) when it opens. `test/ububall-replay.test.js` pins a fingerprint of a simulated match per version and fails, naming the new fingerprint, when the physics changes.

## Encoding

- Extension `.ububall`. Content: gzip (RFC 1952) of UTF-8 JSON with the exact field order below, no whitespace. At most 8 MiB compressed and 64 MiB of JSON, 5000 turns.
- Readers decompress, decode UTF-8 with fatal errors, parse, validate every field and type, then require `JSON.stringify` of the validated replay to equal the text. This rejects duplicate, extra or reordered fields and other number spellings.
- Field order: `type` (`"ububall-replay"`), `format` (7), `physics` (the physics version), `rules` (the complete effective rules: `{"defaults","settings"}` with every setting in schema order, as in a rules file), `seat` (0 or 1: the team shown on the left), `title` (the name given to it, 1–80 characters without surrounding spaces, or null), `clip` (true for a clip), `anonymous` (true when exported with names hidden), `names` (two team labels, at most 64 characters, in rink order), `ubus`, `recorded` (milliseconds since 1970), `final`, `turns`.
- Format 6 files, written before rules were embedded, have `mode` (a match mode, e.g. `"pulse-blitz"`) in place of `rules` and otherwise the same fields. Readers still accept them, checked exactly as written, and hold them as format 7 with the built-in rules of that mode.
- `ubus`: `leftCount + rightCount` entries of `{"dna","super"}` in rink order (team 0 slots `0..leftCount-1`, then team 1 slots `leftCount..skaters-1`; six entries for 3v3). `dna` is the 171-character canonical base64url DNA (docs/dna.md); `super` the equipped super id (0–7), or null when the rules have no supers. Only DNA is kept: a replay carries no certificate and proves no ownership.
- `final`: `{"scores":[a,b],"winner":0|1}` for a finished match, or null for one left early and for every clip.
- Each turn: `turn` (the match's turn number), `scores` (as the turn began), `fouls` (`{"crease":[bool,bool],"corner":null|0–3,"cornerTurns":n}` as the turn began), `bodies`, `plans`, `ticks` (1 to the rules' turn length, in ticks of 1/240 s), `goal` (null or `{"team","label","scorer","assist"}`, ubu indexes or null; an own goal has no scorer), `cards` (indexes carded at the turn's end), `saves` and `stops` (below).
- `bodies`: the `skaters + 1` bodies (`leftCount + rightCount` ubus in rink order, then the ball at index `skaters`; seven bodies for 3v3) before `P.startTurn`, each with only the fields the simulation uses, in the order of `BODY` in `shared/ububall-replay.js`. The field holds no references (the ubu holding the ball with Sticky has `holding`), and the equipped super is its id; presentation fields (names, voices) are left out.
- `saves`: each save live play called, `{"tick","index","own","iron"}` in tick order: the tick (1 is the turn's first), the saving ubu's index, whether it was a sheepish own-team save and whether it was an Iron Save. `stops`: each hit-stop, `{"tick","ms"}` in tick order. Playback shows them as play did (the saves' callouts, the hit-stop's freeze); they do not change the simulation.
- `plans`: `skaters` entries of `{"angle","power","spin","superArm","guard"}` as the turn started with them (six entries for 3v3). Angles are kept as given, not normalised, because normalising changes the launch.

## Viewer

Beside playback and the timeline, the viewer provides:
- Effects (motion trails, contact sparks, wall ripples, spin arcs) pause with the viewer. Seeking plays the last 0.4 s before the new moment silently with effects, so a paused or scrubbed field shows its motion as it was.
- **Moves** and **Trails**, remembered on the device: Moves draws each ubu's launch from where the turn started (faded when it guarded), with its guard shield and armed super; Trails draws the path each body has taken so far this turn. Both show in videos and share cards. The same two settings (Show moves, Show trails) are in the pause menu and apply in play too: Moves while a turn plays, Trails until the next launch (not across a goal).
- **Stats**, worked out by playing the replay through once without effects: each ubu's goals, assists, saves, ball touches (a touch counts once until another ubu touches the ball or half a second passes), top shot and distance skated, each team's share of the time it last touched the ball, and a map of where each ubu touched the ball, a star marking each scoring touch.
- **Play from here**: a match against the CPU from the start of the turn on screen, playing the left team, with the score, fouls and round so far; meter cooldowns start afresh. It is recorded as a new match.
- **Share**: the moment on screen as a 1080×980 PNG card: a scorebug as wide as the rink's flat top, the field cropped to the boards and goals (no Pulse timer) with its effects and any moves or trails, then "Collect & Collide at" over the ububall.com logo and "3v3 turn-based hockey" in Uburoom Sans. It shows at once in the dialog and is encoded only when shared (the device's share sheet, where it can share files) or saved. Hide names redraws it.

Videos and share cards carry the ububall.com logo (`web/assets/ububall-logo-com.svg`).

## Clips

A clip is a replay of consecutive turns of another, starting from its first turn's snapshot: one turn, or the round around a turn (`roundRange`): every turn from the kickoff before it (the replay's start, or the turn after a goal) through the turn that scored, in any mode. The viewer exports the whole replay, the round or the turn (Export replay or Export video, then match, round or turn); a part is written as a clip named after its round or turns and teams. Clips are not saved to the library; imported ones are listed there.

## Hidden names

Exporting with Hide names writes an anonymous replay (`anonymize`): the teams become Saffron (the side shown on the left) and Amethyst, and each ubu's 64-bit name seed (the first 8 DNA bytes, docs/dna.md) is zeroed, so its name is gone while its looks, voice and stats stay; any custom title is dropped. Play is unchanged, since turns carry their own fields. Readers require the zeroed seeds when `anonymous` is true, and the viewer calls the ubus Saffron 1–N and Amethyst 1–M for each team's roster size. A video exported with names hidden shows the same names. The rest of the DNA is kept, so a party holding a registry of minted DNA could still match the ubus; hidden names keep them from viewers, not from the mint.

## Storage

Local and online matches are recorded turn by turn (online, from the server's per-turn replay in its seat-0 order) and saved when they end, when a new match replaces them, when an online match is left, or when the page closes; an unfinished match keeps its whole turns. Saved replays live in the browser's IndexedDB (`ububall` database, `replays` store) as the `.ububall` bytes with a summary for the list. The latest 25 automatically saved matches that are not pinned are kept (`KEEP`); the oldest go first. Pinned replays, clips and imported files stay until deleted. Renaming rewrites the stored file, so an export carries the name. A deleted replay can be restored with Undo while the library stays open. Imports are read exactly like any other file.

## Video export

The viewer exports a replay, play or turn as an MP4 (optimized for playback on phones and in sharing apps): 1920×1080 at 60 fps, H.264 at a constant 1.5 Mb/s (about 11 MB a minute; the encoders' variable mode overshot low targets several times over, so constant is asked for first), with AAC sound, or Opus where the browser cannot encode AAC, or no sound where it can encode neither. It renders faster than real time: the replay advances on the export's own clock frame by frame, each frame is drawn (the field filling the width, cropped to the boards, goals and Pulse strip, its ubus and their badges, under a slim scorebug band) and encoded with WebCodecs, and the game's sounds are scheduled into an offline audio context at each frame's time. That context renders alongside the video, pausing a second behind it, and sends every sound through one shared compressor instead of one per sound (the per-sound chains made the render several times slower; the mix differs by well under a decibel). The background and scorebug are drawn once per score or turn, and the page's own field and controls are left alone until the export ends. Turns play at full speed, each goal holds 2.5 s, the match's winning goal is followed by the winner's call (with a comeback or shutout), and the final field holds 1 s, as in the viewer. `web/mp4.js` writes the file with the movie box first; it holds the encoded samples in memory until the end. Browsers without `VideoEncoder` hide the button.

