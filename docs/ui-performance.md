# UI performance

[The browser benchmark](../scripts/bench-ui.cjs) exercises the real Mint, Collection and Home screens on a loopback server. It supplies synthetic, repeatable DNA and locally signed fixtures to an isolated browser session. Nothing is issued by a live mint. The benchmark and its keys stay outside published assets.

## Repeat a measurement

Use Node 22 with the project's development dependencies and an external Playwright installation with its browsers installed. Set `NODE_PATH` to the directory containing the `playwright` package if Node cannot already resolve it. Run one benchmark at a time, on the same display and power settings, with other heavy jobs stopped.

```powershell
$env:LABEL = 'candidate'
node scripts/bench-ui.cjs mixed desktop 3
node scripts/bench-ui.cjs sweep desktop
node scripts/bench-ui.cjs bonus desktop
node scripts/bench-ui.cjs stress desktop
node scripts/bench-ui.cjs crackle desktop 2
node scripts/bench-ui.cjs matte desktop
node scripts/bench-ui.cjs mixed phone 2
node scripts/bench-ui.cjs mixed low 3
node scripts/bench-ui.cjs collection desktop 3
node scripts/bench-ui.cjs home desktop 3
```

- Each command launches a fresh headless browser. By default, repeats use a fresh page and storage within the same browser process. For a comparison across revisions, run the same script with different labels in each tree.
- Layouts are `desktop` (1920 × 1080, DPR 1), `wide` (3840 × 2029, DPR 1), `phone` (390 × 844, DPR 3), `low` (740 × 280, DPR 2) and `square` (900 × 900, DPR 1). High-DPI layouts enable touch. Timed navigation activates the real controls programmatically.
- `BROWSER` selects a Chromium channel, `firefox` or `webkit`. Chromium also supports `SLOW=4` for synthetic CPU throttling and `PROFILE=1` for CPU profiles. Use separate profiling runs to avoid affecting timings.
- Raw results go to `bench-results/<label>-<suite>-<layout>.json`. Without a label the file uses a timestamp. Reusing a label overwrites that suite and layout. Inspect individual frame gaps, card mounts, final pack position, scroll distance and, on Chromium, main-thread task time, layout time and heap samples.

## What the numbers measure

FPS is the number of animation-frame intervals divided by the actual elapsed time. The p95 gap is the interval exceeded by the slowest 5% of frames. A 60 Hz frame budget is 16.7 ms. The largest gap catches a one-off hitch that the average can hide. These numbers measure browser callbacks. Displayed frames may differ.

The mixed pack starts at Continue with five unseen cards. Each first visit gets 1.3 seconds including the camera pan and reveal. Rapid navigation takes 3.1 seconds with four previous and four next clicks spaced 330 ms apart. Each revisit gets 1.15 seconds. Mount time includes the deliberate pan of 240 ms for a new neighbour or 140 ms for a revisit. Check the number of mounts because a later navigation can cancel a pending one.

The sweep visits all 32 background finishes in order across seven packs. The stress pack combines up to four finishes on one ubu and allows 1.9 seconds per first visit. The crackle pack starts with a matte control and then uses the same finish on four different ubus. Bonus runs the wrapper and first reveal together for 5.2 seconds. Collection scrolls down and back twice, 3.4 seconds per trip, with 150 items. Home runs for five seconds.

## Moving the pointer over an open card

The tilt benchmark opens a grade B card with diagonal Gunmetal Denim. It measures the first 2.2 seconds, then one second at rest, then four seconds of continuous movement. The position follows three horizontal and four vertical cycles over the card. A synthetic mouse event goes directly to the card each animation frame. The phone layout uses the same path on the desktop GPU.

```powershell
$env:LABEL = 'candidate'
node scripts/bench-ui.cjs tilt wide 3
node scripts/bench-ui.cjs tilt desktop 2
$env:MATERIAL = 'starfield'
node scripts/bench-ui.cjs tilt desktop
Remove-Item Env:MATERIAL
```

The output filename includes the finish. Compare `tiltFps` (changes to the card's transform per second) and `tiltP95` (95th percentile time between changes in ms). A high callback rate can hide a low tilt rate. Neither measures physical display refresh.

### Why Denim stuttered

The light moves through the weave while the hem and stitches stay fixed. Painting them in one SVG repeatedly rasterized the clipped dashes. With the coin hidden the problem persisted. Isolating the stitches inside a rotated SVG group softened the threads, so the card now draws its original edge paths in a second full-size SVG aligned with the card. This applies to single fabric finishes. Multi-material cards retain their original masks and stacking order. The CSS foil variables stop at the artwork, which has its own light source. Animated finishes still pace their idle effects, but active tilt no longer waits for the 32 ms idle interval.

### Tilt results

Each pair compares `4df0e1b` and the new version on a Windows desktop with a Core i9-14900KF, RTX 4090 and Chromium 156.0.8078.4 using D3D11. The baseline served a snapshot of the committed JS and CSS. Results are medians of three four-second runs per version for wide Denim and two for desktop Denim. Other rows are single runs. Gaps below measure time between changes to the tilt.

| Finish and viewport | Tilt updates/s | p95 gap (ms) | Worst gap (ms) | Gaps over 50 ms |
| --- | ---: | ---: | ---: | ---: |
| Denim, 3840 × 2029 | 18.6 → 58.3 | 83.3 → 27.3 | 139.5 → 85.5 | 41 → 1 |
| Denim, 1920 × 1080 | 42.6 → 77.0 | 29.0 → 18.2 | 53.4 → 47.5 | 0.5 → 0.5 |
| Denim, phone layout | 66.9 → 96.9 | 19.6 → 14.2 | 44.2 → 50.3 | 0 → 1 |
| Leather, 3840 × 2029 | 32.5 → 73.7 | 41.0 → 21.6 | 53.7 → 56.0 | 3 → 1 |
| Plush, 3840 × 2029 | 29.7 → 67.0 | 45.4 → 24.6 | 54.2 → 54.7 | 3 → 1 |
| Starfield, 1920 × 1080 | 28.2 → 44.3 | 39.9 → 28.5 | 46.6 → 45.9 | 0 → 0 |

Separate Playwright mouse runs sent 160 movements through the browser's hit testing. At 3840 × 2029, the committed build updated the tilt 18.2 times per second with 89 pauses over 50 ms. Two runs of the new build reached 59.2 and 65.2, with two and one such pauses respectively. At 1920 × 1080 the rate went from 41.3 to 81.7. The elapsed time of the fixed path varied with browser responsiveness.

Some uneven frames remain. The full-size Denim run used 6.6 ms of main-thread task time per tilt update versus 9.8 ms before. Sampled JS heap at the end rose from 9.4 to 9.7 MiB. The extra surface also uses graphics memory outside this measure. The median worst gap during the preceding 2.2-second opening rose from 117.2 to 149.8 ms at full size and fell from 102.9 to 84.4 ms at 1080p. On Starfield the browser delivered fewer callbacks during active movement (94.7 → 44.6 per second) as more of them updated the entire effect.

### Visual and interaction checks for tilt

Compared full-window captures at rest and two opposing angles with unrelated motion held still. The largest frame-average difference in the card area was 0.026 per RGB channel out of 255 for full-size Chromium Denim and 0.042 across the 1080p Leather and Plush samples. Firefox Denim matched pixel for pixel. WebKit did not restore the signed test pack on either build. A separate WebKit check of just the card's fabric SVGs at three light positions returned identical pixels. The speed measurements above are specific to Chromium.

In Chromium, checked touch tilt and release, swiping, keyboard movement, resuming, rapid direction changes, dance, stats, inspection, switching between single and multiple finishes, the Collection card and reduced motion.

## First material and Bonus Pack openings

The browser can reuse compiled graphics programs across page reloads. To measure the first encounter, restart the browser on every repeat. The cold mixed case opens the matte card and its first material neighbour. The cold Bonus case runs through the wrapper and first reveal. Both default to crackle.

```powershell
$env:LABEL = 'candidate'
$env:COLD = '1'
node scripts/bench-ui.cjs mixed desktop 4
node scripts/bench-ui.cjs bonus desktop 4
node scripts/bench-ui.cjs mixed phone
node scripts/bench-ui.cjs bonus phone
$env:MATERIAL = 'mosaic'
node scripts/bench-ui.cjs bonus desktop
Remove-Item Env:MATERIAL,Env:COLD
```

Cold filenames include `cold-<finish>`. Each run records 1.1 seconds of settling and 600 ms of rest before the click. The `before` column measures the largest frame gap ending before the card enters the stage. The `reveal` column includes the gap containing that insertion and every later gap in the sample. The `frames920` count covers animation callbacks in the first 920 ms after insertion, the duration of a single material effect. A reveal can almost finish during one long frame even when the full opening averages over 150 FPS.

### What changed

In cold Chromium traces several expensive GPU raster operations ran together just after card insertion. Building the SVG in memory alone left those operations for the first visible frame. Painting an entire hidden card in one step caused a 504 ms stall during preparation, so that approach was dropped.

The Mint now prepares one verified card in sections during idle time, prioritizing the first material. A fully transparent, inert layer lets the browser paint the artwork without showing or announcing it. The player can interrupt at any point. Progress is still saved before the card appears. The live animation clock, pointer lighting and sound start on open. Account changes and leaving the Mint clear the pending card. Reduced motion and browsers without idle callbacks use the normal on-demand path.

The wrapper traces each piece's teeth and torn seam as one outline, skips pieces once transparent and reuses the stationary silhouette fan until handoff. The opening still lasts 2.6 seconds before the ubus emerge. Crackle rounds its coordinates once. Both generated geometry variants matched `b756729` exactly.

### Cold results

Each pair compares `b756729` with the changes above on the same Windows PC (Core i9-14900KF, RTX 4090, Chromium 156.0.8078.4, D3D11). Desktop figures are medians of four fresh browser processes per version. Portrait is a single run per version at 390 × 844, DPR 3 on that same GPU. The baseline served a snapshot of the committed assets. Timing starts once the controls appear, so these figures exclude navigation and download time.

| Scenario | Longest reveal gap (ms) | Callbacks in first 920 ms | Full sample FPS | Full sample p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Resume, matte | 404.6 → 71.8 | 77 → 187.5 | 103.3 → 189.1 | 25.6 → 6.4 |
| Next, first crackle | 167.1 → 62.2 | 44.5 → 72.5 | 79.4 → 107.8 | 45.1 → 27.3 |
| Bonus Pack, crackle | 461.3 → 113.9 | 7.5 → 64.5 | 157.8 → 157.4 | 5.7 → 16.4 |
| Portrait resume, matte | 235.6 → 70.8 | 100 → 178 | 105.8 → 169.5 | 26.9 → 17.3 |
| Portrait next, first crackle | 147.5 → 43.9 | 76 → 97 | 106.9 → 131.2 | 26.4 → 18.9 |
| Portrait Bonus Pack, crackle | 336.8 → 81.2 | 33 → 111 | 165.5 → 175.8 | 5.8 → 10.8 |

The desktop Bonus Pack's longest gap before the card appeared fell from 161.8 to 103.1 ms. The card appeared at 3.66 seconds versus 3.62 seconds. Preparing layers while the wrapper is still on screen traded a few very long gaps for more moderately slow frames, visible in the higher p95. Across the full opening including setup, time spent beyond 50 ms per frame fell from 958 to 321 ms. This measure sums the amount by which each gap exceeded 50 ms. Peak sampled JS heap rose from 10.8 to 13.6 MiB. Main-thread task time fell from 1,552 to 1,382 ms.

With a resumed pack, more work now happens while Continue is available. The longest gap there grew from 77.7 to 122.4 ms. Across setup and both cards, the count of gaps over 50 ms rose from 11 to 13 while the total time beyond 50 ms dropped from 704 to 348 ms. Peak sampled JS heap fell from 15.3 to 14.1 MiB and main-thread task time rose from 1,723 to 1,839 ms. Opening immediately can interrupt preparation. First audio setup alone took about 70 ms in separate traces. The remaining hitches are still visible on a 60 Hz display.

### Navigation and other finishes

Each of these additional desktop samples starts a fresh browser with the named material on the first Bonus Pack card. These are single observations per version.

| Finish | Longest reveal gap (ms) | Callbacks in first 920 ms | Full sample FPS | Full sample p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Metallic | 477.6 → 94.9 | 11 → 154 | 163.8 → 178.9 | 4.8 → 9.3 |
| Mosaic | 496.9 → 138.9 | 14 → 102 | 168.2 → 157.2 | 5.3 → 15.7 |
| Starfield | 434.9 → 105.5 | 8 → 119 | 152.5 → 168.7 | 8.3 → 12.6 |
| Lava | 477.8 → 124.9 | 8 → 61 | 156.3 → 154.0 | 7.0 → 16.8 |

Two desktop rapid-navigation runs per version averaged 106.4 → 121.6 FPS. The p95 fell from 29.1 to 24.9 ms and the longest gap averaged 94.3 → 91.7 ms. All eight swaps completed in each run. Use these same-session comparisons for the cold changes. The previous round below used different runs.

Across one sweep of all 32 finishes per version, the median first-visit rate was 168.3 → 173.7 FPS and the median p95 was 12.3 → 11.1 ms. The total count of gaps over 50 ms fell from 37 to 29. The single largest gap fell from 423.8 to 153.0 ms. Some finishes still stalled, including glossy (134.7 → 153.0 ms) and lava (121.2 → 146.8 ms). A single visit per finish cannot establish a trend.

### Visual and interaction checks

Compared 50 card captures at controlled reveal times from 45 ms to 1.5 seconds, with unrelated animation held still, and 34 wrapper frames with matching grain and tear geometry. The largest frame-average absolute channel differences were 0.044/255 for cards (RGB) and 0.0039/255 for wrapping (RGBA, rounded up). Individual pixels can differ, particularly at the antialiased tear. Resolution, foil, lighting, particle counts, audio and animation lengths are unchanged. Separate live checks covered interruption, waiting five seconds, reduced motion, sign-out, reveal timing, keyboard and touch navigation, resuming, inspection and collection entry.

## Mint results after batching the halftone dots

Rapid navigation through a mixed pack reached **126.0 FPS** at 1920 × 1080, up from 58.7 in the first pass and 29.6 in the original UI. Each of the three runs finished all eight swaps. The median count of gaps over 50 ms fell from 14 to 6 to 4. The longest pauses still happen on a fresh browser's first card.

The three numbers in each cell are the original UI (`9488573`), the first pass and the second pass. All runs used the same Windows desktop, Core i9-14900KF, RTX 4090 and Chromium 156.0.8078.4 with D3D11. Timings are medians within each column, including the median of each sample's longest gap. The second pass used three mixed desktop runs, two stress and portrait runs, and one run of each remaining case.

| Scenario | FPS | p95 gap in ms | Longest gap in ms |
| --- | ---: | ---: | ---: |
| Rapid navigation, mixed | 29.6 → 58.7 → 126.0 | 70.2 → 38.5 → 22.2 | 114.0 → 92.9 → 87.4 |
| First visits, mixed | 65.4 → 96.0 → 148.0 | 41.1 → 23.6 → 15.9 | 105.3 → 78.1 → 54.6 |
| Revisits, mixed | 60.0 → 101.2 → 146.9 | 40.4 → 25.9 → 12.8 | 71.2 → 50.0 → 41.8 |
| First matte in a fresh process | 39.1 → 87.7 → 121.5 | 88.1 → 33.0 → 18.5 | 379.7 → 350.9 → 350.4 |
| First crackle after matte | 21.5 → 62.1 → 88.2 | 157.5 → 41.1 → 36.4 | 473.4 → 225.4 → 156.1 |
| Bonus wrapper and first crackle | 126.5 → 156.8 → 174.3 | 17.1 → 7.2 → 5.2 | 620.0 → 512.2 → 444.8 |
| Rapid navigation, stress | 20.9 → 47.0 → 88.1 | 128.4 → 65.9 → 38.0 | 187.3 → 152.5 → 140.2 |
| Rapid navigation, portrait | 72.7 → 93.4 → 161.0 | 36.0 → 26.3 → 19.6 | 62.0 → 56.2 → 62.6 |
| Rapid navigation, short landscape | 69.3 → 70.6 → 174.9 | 33.8 → 26.2 → 15.3 | 90.8 → 56.3 → 64.8 |
| All 32 first visits | 93.2 → 133.6 → 178.9 | 34.0 → 19.3 → 10.2 | 89.3 → 58.0 → 54.0 |

All 32 finishes improved in average FPS compared with the first pass. The p95 gap fell for 31 finishes and rose for bubbled. Eleven materials had a longer single worst gap. The portrait and short landscape cases also saw longer worst frames. Those layouts ran on the desktop GPU with touch enabled. Small differences between single visits are sensitive to browser and GPU state.

The GPU draws the original dot grid in one instanced WebGL2 call. It computes coverage across eight strips of each boundary pixel, then composites the dots at the light canvas's full resolution. The Canvas path uses the same dot generator and handles unsupported or lost contexts. The extra colour buffer holds about 8 MiB of pixels at 1080p, plus browser overhead. It shrinks to one pixel on leaving the Mint. At this refresh rate the browser did more work per second, with median main-thread task time rising from 1.04 to 1.29 seconds per 3.1-second rapid sequence. Task time per frame fell from roughly 5.7 to 3.3 ms.

Crackle keeps all 1,931 distinct face segments and 4,875 card segments. Tracing each shared edge once saves 1,227 and 3,897 duplicate strokes respectively. The renderer also skips off-card stripes, shares their mask paths and groups glints by animation phase. A first starfield card went from 871 to 655 descendants. Only first-open cards create the one-shot bursts and their looping children retire at the end of the fade.

### Second-pass checks and limits

The table uses the original first-pass measurements (`after` and `lowfinal`) and the new `batch` runs. As a control, rerunning the committed first pass (`ebba891`, label `prior`) gave 66.3 FPS for rapid mixed navigation and 45.1 FPS for stress. With four crackle cards, rapid navigation rose from 63.0 to 132.8 FPS, with a p95 gap of 36.8 → 18.6 ms. Both versions completed every swap in two runs apiece.

A final fresh browser (`verified2`) reached 137.2 FPS with a 22.1 ms p95 in rapid mixed navigation. The first matte still stalled for 344.1 ms. The first crackle after matte stalled for 153.3 ms, close to the 155.6 ms in the fresh `prior` control. These cold peaks vary too much to attribute the full reduction in the table to the second pass. Even at the higher average FPS, the slowest frames still interrupt motion.

Card comparisons used four fixed times during each reveal with unrelated animations frozen. Across 60 captures covering crackle in different face regions, starfield, frosted, quartz and overlapping finishes, the mean absolute RGB difference from the first pass was 0.050 out of 255. The highest frame mean was 0.091. Separately, dark and spotlit dot grids in desktop and portrait layouts differed by less than 0.074 per RGB channel on average and 0.131 in alpha. Antialiasing can change individual edge pixels more. The dot positions, sizes, lighting, resolution, motion and effect timings are unchanged.

Browser checks passed with WebGL disabled and with an induced context loss after resizing. Touch and keyboard navigation, interrupted pans, progress and resume, the face strip, dance, stats, inspection and Collection entry passed across the four layouts.

With 4× CPU throttling in portrait, the second pass reached 19.3 FPS with a 149.8 ms p95 and seven completed swaps out of eight. The first pass managed 10.3 FPS with a 229.6 ms p95 and six swaps. These are single runs with different amounts of completed work.

Headless Firefox 157 regressed from 8.3 to 6.9 FPS in the rapid sequence, with seven and eight completed swaps respectively. The p95 gap rose from 224 to 249 ms. Two more Firefox runs compared the second pass with forced Canvas (`ffcanvas`, 6.6 FPS) and verified WebGL2 (`ffinspect`, 6.2 FPS). Both had a 246 ms p95. Neither renderer solved the slowdown in this environment. Foreground Firefox and physical phones remain unmeasured.

## First-pass measurements and controls

Windows, Core i9-14900KF, RTX 4090, D3D11, Chromium 156.0.8078.4. The idle Mint reached roughly 240 callbacks per second. The baseline used the UI at `9488573`. Both builds ran with normal motion, lighting, materials, sounds and drawing resolution. Values are medians of the relevant samples per column. The mixed desktop and short landscape packs ran three times each, the portrait pack twice. Other Mint cases use one pass. The sweep summary is the median across the 32 first visits.

| Scenario | FPS before → after | p95 gap in ms before → after | Longest gap in ms before → after |
| --- | ---: | ---: | ---: |
| Rapid navigation, mixed | 29.6 → 58.7 | 70.2 → 38.5 | 114.0 → 92.9 |
| First visits, mixed | 65.4 → 96.0 | 41.1 → 23.6 | 105.3 → 78.1 |
| Revisits, mixed | 60.0 → 101.2 | 40.4 → 25.9 | 71.2 → 50.0 |
| First crackle in a fresh process, mixed | 21.5 → 62.1 | 157.5 → 41.1 | 473.4 → 225.4 |
| All 32 materials | 93.2 → 133.6 | 34.0 → 19.3 | 89.3 → 58.0 |
| Rapid navigation, stress | 20.9 → 47.0 | 128.4 → 65.9 | 187.3 → 152.5 |
| Rapid navigation, matte | 50.8 → 103.4 | 36.1 → 22.2 | 51.6 → 66.5 |
| Bonus wrapper and first crackle | 126.5 → 156.8 | 17.1 → 7.2 | 620.0 → 512.2 |
| Rapid navigation, portrait | 72.7 → 93.4 | 36.0 → 26.3 | 62.0 → 56.2 |
| Rapid navigation, short landscape | 69.3 → 70.6 | 33.8 → 26.2 | 90.8 → 56.3 |
| Collection, initial scroll | 78.5 → 82.3 | 44.5 → 42.0 | 64.6 → 76.9 |
| Collection, repeated scroll | 198.1 → 207.5 | 9.0 → 8.0 | 34.7 → 34.8 |
| Home | 198.2 → 195.4 | 12.0 → 12.1 | 17.0 → 16.3 |

Home and Collection use three repeats per version. The small changes here varied across runs. On a separate first pass Collection's initial scroll slowed from 64.1 to 58.2 FPS. Its first encounters with dense thumbnails still cost much more than a second trip through the same items.

In the accompanying raw results, `base` and `after` contain the first comparisons. The three-run Home and Collection sets are `repeat` and `final`, and short landscape uses `lowbase` and `lowfinal`. The earlier single landscape run varied from 74.4 to 69.9 FPS. The `ff` prefix marks Firefox and the `4` suffix on a label marks CPU throttling.

All eight rapid swaps completed in each unthrottled Chromium mixed run. On desktop the median count of gaps over 50 ms fell from 14 to 6. The first swap mounted at 145 ms instead of 170 ms. A separate run after tightening strip loading reached 59.0 FPS with a 37.1 ms p95 and a 229.9 ms first crackle hitch.

Every finish in the sweep improved in FPS and p95. Glossy, marble, terrazzo, carbon fiber and lava each had a longer single worst frame. The baseline mosaic sample included an unexplained 6.94-second stall. It stayed in the median calculation. The independent stress pack started with mosaic and saw a 702 ms gap before and 439 ms after.

<details>
<summary>Individual first visits across all three versions in sweep order</summary>

Each cell shows the original UI, first pass and second pass in order. Gaps and layout time are milliseconds. Each group of five starts a new page, so the first card of each group includes the transition from Continue. The final group has two cards.

| Card | FPS | p95 gap | Largest gap | Gaps over 50 ms | Layout time | Card elements |
| --- | --- | --- | --- | --- | --- | --- |
| metallic | 12.5 → 35.9 → 56.7 | 671.5 → 124.6 → 70.9 | 671.5 → 401.5 → 359.7 | 7 → 5 → 7 | 11.2 → 9.4 → 10.4 | 503 → 317 → 317 |
| glossy | 99.9 → 132.9 → 180.4 | 32.1 → 20.5 → 9 | 103.5 → 136.9 → 141.4 | 3 → 2 → 2 | 5.3 → 5.5 → 6 | 528 → 335 → 335 |
| iridescent | 102.3 → 153.8 → 211.7 | 34.9 → 15.5 → 7.1 | 72.5 → 38.8 → 32.8 | 1 → 0 → 0 | 6.5 → 6.7 → 7.2 | 525 → 334 → 334 |
| crystalline | 89 → 123.5 → 168.7 | 34.3 → 21.4 → 12.6 | 113.1 → 83.4 → 57.9 | 2 → 1 → 1 | 3.7 → 4.6 → 4.2 | 983 → 698 → 698 |
| pearlescent | 96.6 → 148 → 206.3 | 34.6 → 13.5 → 5.3 | 99 → 49.9 → 55.1 | 1 → 0 → 1 | 3.4 → 4.5 → 5.3 | 506 → 320 → 320 |
| marble | 71.3 → 109.8 → 147.2 | 53.7 → 21.8 → 15.9 | 118.2 → 126.8 → 133.4 | 5 → 4 → 4 | 10.8 → 12.3 → 11.2 | 503 → 317 → 317 |
| velvet | 88.2 → 120.4 → 143.4 | 40.1 → 19.9 → 18.3 | 155.1 → 113.3 → 80.2 | 1 → 1 → 2 | 5.1 → 5.5 → 7.5 | 521 → 328 → 328 |
| frosted | 86.7 → 134.2 → 176.4 | 31 → 16.2 → 9.3 | 61.1 → 34 → 42 | 2 → 0 → 0 | 6.1 → 6.5 → 7.2 | 647 → 436 → 328 |
| terrazzo | 109.7 → 131.4 → 184.1 | 29.1 → 16.6 → 9.9 | 54.1 → 56.9 → 26 | 1 → 1 → 0 | 4.9 → 5 → 5.7 | 474 → 296 → 296 |
| crackle | 62.9 → 81.3 → 130 | 35.7 → 32.4 → 13.8 | 106.2 → 69.6 → 75.1 | 2 → 2 → 2 | 2.8 → 2.7 → 2.8 | 506 → 320 → 320 |
| holographic | 84.4 → 134.6 → 174.1 | 51.3 → 19.6 → 13.9 | 84.3 → 79.6 → 97.9 | 6 → 3 → 2 | 13.4 → 13 → 13.4 | 515 → 325 → 325 |
| woodgrain | 103.1 → 138.8 → 191.7 | 28.6 → 14.8 → 8.5 | 81 → 71.1 → 43.1 | 1 → 1 → 0 | 7.6 → 8.3 → 9.5 | 480 → 303 → 303 |
| plush | 100.5 → 137.3 → 191.7 | 32.3 → 17.6 → 9.1 | 125.9 → 85.9 → 92.2 | 1 → 1 → 1 | 5.7 → 7 → 8.2 | 517 → 330 → 321 |
| lacquered | 116.8 → 158.8 → 214.7 | 22.7 → 13 → 6.8 | 59.7 → 33.1 → 33.9 | 1 → 0 → 0 | 4.6 → 5.2 → 5.7 | 504 → 316 → 316 |
| damascus | 107.4 → 152.3 → 207.1 | 24.6 → 15.4 → 5.9 | 58 → 42.4 → 40.8 | 2 → 0 → 0 | 4.7 → 5.6 → 8 | 509 → 322 → 322 |
| opalescent | 99.7 → 148.8 → 179.2 | 23.7 → 19.1 → 7.5 | 97.7 → 68.8 → 85.4 | 3 → 2 → 2 | 14.5 → 14.4 → 14.1 | 1082 → 703 → 703 |
| satin | 98.9 → 146.5 → 183.3 | 42.1 → 12.2 → 9.5 | 64.2 → 59.1 → 54.3 | 2 → 1 → 1 | 4.9 → 5.9 → 7 | 537 → 341 → 341 |
| leather | 108.9 → 149.6 → 189.4 | 29.3 → 14.5 → 8.3 | 46 → 34.6 → 71.9 | 0 → 0 → 1 | 4.4 → 5.1 → 6.1 | 529 → 338 → 329 |
| denim | 95.1 → 120 → 146.8 | 30.4 → 21.1 → 16.5 | 99.8 → 45.9 → 35.8 | 2 → 0 → 0 | 3.8 → 4.2 → 4.2 | 552 → 353 → 335 |
| carbon-fiber | 98.2 → 147.3 → 204.8 | 35.9 → 12.4 → 8.5 | 50.9 → 60.7 → 29 | 2 → 1 → 0 | 4.8 → 5.3 → 7.3 | 524 → 332 → 332 |
| hammered-metal | 102.8 → 143.4 → 181.8 | 29 → 19.5 → 13.5 | 76.3 → 64.9 → 53.7 | 3 → 2 → 2 | 12.4 → 14.2 → 14.1 | 473 → 297 → 297 |
| granite | 108.1 → 141.9 → 193.3 | 21.5 → 16.8 → 7.7 | 66.6 → 41.6 → 38.4 | 1 → 0 → 0 | 5.3 → 6.3 → 6.8 | 471 → 297 → 297 |
| sandstone | 80.5 → 117.3 → 150.3 | 35.7 → 19.5 → 15 | 109.7 → 45.3 → 33.2 | 3 → 0 → 0 | 4.6 → 5.2 → 5.8 | 536 → 336 → 336 |
| obsidian | 89.9 → 134.2 → 186.3 | 29.5 → 19.8 → 8.6 | 100.3 → 47.8 → 43.9 | 2 → 0 → 0 | 4 → 4.4 → 5 | 554 → 357 → 357 |
| liquid | 98.9 → 143.4 → 205.5 | 28.8 → 15.2 → 6.4 | 40.8 → 36.7 → 68.5 | 0 → 0 → 1 | 10 → 11.4 → 11.4 | 485 → 306 → 306 |
| bubbled | 69.8 → 132.7 → 152.6 | 38.2 → 15.7 → 18.1 | 92.4 → 88.1 → 79.5 | 4 → 3 → 3 | 11.4 → 13.9 → 13 | 651 → 443 → 443 |
| mosaic | 4.6 → 108.9 → 158 | 93.1 → 30 → 14.2 | 6943.6 → 43.8 → 39.8 | 2 → 0 → 0 | 5.8 → 7.7 → 8.4 | 943 → 317 → 317 |
| circuitry | 65.3 → 119.6 → 161.8 | 38.6 → 24.1 → 10.5 | 122.2 → 37.1 → 24.4 | 4 → 0 → 0 | 6.4 → 5.3 → 5.6 | 507 → 322 → 322 |
| quartz | 82.1 → 128.8 → 178.7 | 30.6 → 17.3 → 13.5 | 86.1 → 50.3 → 34.8 | 1 → 1 → 0 | 4.9 → 7.3 → 8.3 | 661 → 442 → 336 |
| kintsugi | 91.3 → 121.2 → 164.1 | 33.6 → 21.2 → 13.4 | 86.3 → 80 → 67 | 3 → 1 → 2 | 4.6 → 5.8 → 5.4 | 497 → 314 → 314 |
| lava | 71.5 → 89 → 121.2 | 46.2 → 29.8 → 20.7 | 152 → 167.8 → 133.5 | 4 → 3 → 1 | 11.4 → 12.1 → 11.4 | 527 → 339 → 339 |
| starfield | 73.6 → 115 → 169.5 | 35.1 → 21.2 → 13.3 | 54.4 → 50.9 → 36.2 | 1 → 1 → 0 | 5.7 → 6.5 → 7 | 1233 → 868 → 652 |

</details>

## First-pass optimizations

- The Mint fills thousands of disjoint halftone circles during camera movement. Drawing them individually avoids rasterizing one enormous path. Clipping the iteration bounds and skipping flat parts of the spotlight calculation preserves grid spacing, radii and light falloff.
- The moving coin and callouts can now composite separately from the full-resolution material stripes. Lighting uses the existing intersection observer instead of forcing layout on every animated SVG change. The panel measures its controls when needed.
- A card builds the stamped reverse when a dance first needs it. Custom backs still load up front. A first crackle card went from 507 to 321 descendant elements and starfield from 1,236 to 871. Swiping no longer builds hidden viewer details.
- During a fresh wrapper, idle callbacks prepare the actual verified faces for reuse. Strip thumbnails use the existing bounded cache during the pan and stay hidden until progress is saved. A restored pack skips thumbnail work while loading.
- Dense paths reuse fractional suffixes with a fallback for rounding ties. Median cold generation time for 27 generators in eight alternating Node process pairs fell from 193 to 132 ms. Both variants of every generator matched exactly, along with 320,022 numeric formatting checks.

## First-pass quality checks and limits

The before and after screenshots covered all 32 settled cards with motion frozen and depth held constant. The mean absolute RGB difference was 0.123 on a 0–255 scale, with the highest per-card mean at 0.190. Compositing produced small pixel differences. The animated runs used full effects. Browser interaction checks covered touch, keyboard, interrupted pans, pause and resume, face visibility, the dance back, stat flip, inspection and Collection entry across all four layouts.

Cold starts still hitch. In a fresh Chromium process the longest gaps occurred just after mounting the first card. Tracing showed expensive raster work at that point. The Bonus Pack average includes time spent in the wrapper and understates the disruption to the reveal. Multiple finishes can still exceed a 60 Hz budget.

Portrait and short landscape use the same desktop GPU. With 4× CPU throttling, rapid portrait navigation ran at 12.1 → 10.3 FPS with 4 → 6 completed mounts and a 404 → 230 ms p95. Idle was only 14.1 → 9.8 FPS. Headless Firefox 157 ran the desktop rapid case at 5.8 → 8.3 FPS with seven mounts in both runs. These constrained cases remain slow and cannot predict physical phone or foreground Firefox performance.
