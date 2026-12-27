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
- Layouts are `desktop` (1920 × 1080, DPR 1), `4k` (3840 × 2160, DPR 1), `wide` (3840 × 2029, DPR 1), `phone` (390 × 844, DPR 3), `low` (740 × 280, DPR 2) and `square` (900 × 900, DPR 1). High-DPI layouts enable touch. Timed navigation activates the real controls programmatically.
- `BROWSER` selects a Chromium channel, `firefox` or `webkit`. Chromium also supports `SLOW=4` for synthetic CPU throttling and `PROFILE=1` for CPU profiles. Use separate profiling runs to avoid affecting timings.
- Raw results go to `bench-results/<label>-<suite>-<layout>.json`. Without a label the file uses a timestamp. Reusing a label overwrites that suite and layout. Inspect individual frame gaps, card mounts, final pack position, scroll distance and, on Chromium, main-thread task time, layout time and heap samples.

## What the numbers measure

FPS is the number of animation-frame intervals divided by the actual elapsed time. The p95 gap is the interval exceeded by the slowest 5% of frames. A 60 Hz frame budget is 16.7 ms. The largest gap catches a one-off hitch that the average can hide. These numbers measure browser callbacks. Displayed frames may differ.

The mixed pack starts at Continue with five unseen cards. Each first visit gets 1.3 seconds including the camera pan and reveal. Rapid navigation takes 3.1 seconds with four previous and four next clicks spaced 330 ms apart. Each revisit gets 1.15 seconds. Mount time includes the deliberate pan of 240 ms for a new neighbour or 140 ms for a revisit. Check the number of mounts because a later navigation can cancel a pending one.

The sweep visits all 32 background finishes in order across seven packs. The stress pack combines up to four finishes on one ubu and allows 1.9 seconds per first visit. The crackle pack starts with a matte control and then uses the same finish on four different ubus. Bonus runs the wrapper and first reveal together for 5.2 seconds. Collection scrolls down and back twice, 3.4 seconds per trip, with 150 items. Home runs for five seconds.

## Lava to Starfield at 4K

For a targeted tilt run, pass two to five finishes in the order they should appear. This uses the same fixed DNA, grade, orientation and timing as the full sweep. A single finish still opens as the first card with four matte neighbours. The two-card pack reproduces the last group of the 32-finish sweep.

```powershell
$env:LABEL = 'pair'
$env:MATERIAL = 'lava,starfield'
$env:PRESENT = '1'
node scripts/bench-ui.cjs tilt 4k 3
$env:SLOW = '4'
node scripts/bench-ui.cjs tilt phone 2
node scripts/bench-ui.cjs tilt desktop 2
Remove-Item Env:SLOW,Env:PRESENT,Env:MATERIAL
```

`PRESENT=1` enables a Chromium trace around each sample. Page timing marks bound the interval. The raw `presentGaps` measure consecutive `Display::FrameDisplayed` timestamps from Chromium's compositor inside that window. These include frames where only the floating coin or another compositor animation moved. Use `tiltGaps` alongside them to check whether the pose changed. Headless presentation can run faster than the monitor refresh rate. It does not measure physical scanout or input-to-display latency. Use the same trace setting on both builds.

### Where the time went

In a 4K trace the hidden Daily Bonus Pack clock triggered style work on 1,076 elements once per second. Chromium rasterized the stationary Lava neighbour again, taking up to 28 ms on one tile. Keeping the clock's text node and writing the hidden flag only when it changes stopped the repeated neighbour paints. The countdown and server refresh still run during a reveal.

Starfield now gives the filtered nebula its own transform hint and keeps dust and fine stars together at card resolution. It skips star paths outside the stripes with room for the full diagonal parallax. The original star indices still determine all six twinkle phases. Lava skips whole rock plates only when their bounds, including the widest rounded stroke, cannot touch a visible stripe. Neither change throttles input or changes the coin.

The comparison used the UI at `c3437d8` and the updated UI on the same RTX 4090, Windows and Chromium 156 over D3D11. Each run opened both cards in sequence and tilted each for four seconds. There were five 4K runs per version. The other layouts each used two runs per version with 4× CPU throttling on the same desktop GPU. They simulate a constrained main thread and different screen sizes. No physical phone or midrange laptop was attached. Rates and p95 gaps are medians across runs. Long gaps are totals across all runs for each row.

| Layout and material | Tilt updates/s | Tilt p95 (ms) | Worst tilt gap (ms) | Tilt gaps over 50 ms | Presentation gaps over 50 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 4K Lava | 42.7 → 51.9 | 33.7 → 28.9 | 171.3 → 63.0 | 6 → 2 | 7 → 3 |
| 4K Starfield | 71.8 → 81.8 | 32.0 → 27.0 | 97.8 → 49.9 | 26 → 0 | 21 → 0 |
| Throttled desktop Lava | 31.5 → 32.7 | 42.3 → 35.1 | 143.1 → 38.6 | 10 → 0 | 1 → 0 |
| Throttled desktop Starfield | 27.4 → 30.4 | 52.3 → 38.6 | 192.0 → 52.4 | 12 → 1 | 5 → 3 |
| Throttled phone layout Lava | 38.6 → 39.3 | 29.6 → 30.0 | 137.8 → 40.4 | 8 → 0 | 9 → 0 |
| Throttled phone layout Starfield | 31.9 → 33.6 | 38.2 → 36.5 | 163.6 → 46.9 | 9 → 0 | 8 → 2 |

At 4K, Starfield's median compositor rate rose from 74.1 to 82.9 frames/s and the median p95 presentation gap fell from 33.3 to 29.1 ms. Lava went from 43.0 to 52.5 frames/s and from 33.4 to 29.2 ms. Median main-thread task time per tilt update fell from 4.4 to 4.1 ms for Starfield and 4.2 to 3.9 ms for Lava. The median JS heap sample stayed at 10.3 MiB for Starfield and rose from 9.4 to 9.8 MiB for Lava. This excludes GPU memory.

Moving a browser-controlled mouse exposed pauses that the fixed-duration run missed. Two 4K runs of 160 mouse steps over Starfield after a shorter 900 ms Lava tilt saw 10 and three tilt gaps over 50 ms before, one each afterward. The p95 gaps went from 50.2 and 37.2 ms to 28.6 and 28.7 ms. The worst remaining gap measured 87.5 ms.

### Opening the cards

The 2.2-second opening windows include camera motion. In the five 4K runs the number of presentation gaps over 50 ms fell from 22 to 13 for Lava and 30 to 17 for Starfield. The longest pauses got worse. The median of each run's worst presentation gap rose from 116.7 to 150.0 ms on Lava and 129.1 to 187.5 ms on Starfield. Median click-to-mount time went from 271.0 to 272.6 ms and 248.9 to 254.6 ms respectively. The five runs shared browser processes in groups of three and two.

With Starfield first in a fresh browser instead (`COLD=1`, `MATERIAL=starfield`, `PRESENT=1`), the median worst presentation gap fell from 120.8 to 100.0 ms over three runs per version. Total presentation gaps over 50 ms fell from nine to three. The median mount took 270.3 ms before and 270.7 ms after, including the 260 ms pan.

One diagnostic trace found a 119 ms GPU readback while encoding a strip thumbnail. Preparing all the thumbnails on Continue moved that wait out of the pan but did not consistently improve openings, particularly with CPU throttling. A software canvas changed thumbnail pixels. Both experiments were discarded.

### Visual and interaction checks

At rest and at two opposing 4K tilts with the lights matched, mean absolute RGB differences in the card area were at most 0.042/255 for Starfield and 0.00024/255 for Lava. Individual channel differences reached 116 and 12 respectively. Antialiasing on Starfield's small points changed. A separate check of all eight stripe angles at the extremes of tilt averaged below 0.14/255 per sample for both finishes. A prototype that softened the coin was discarded.

Browser checks exercised the timer rolling over during a reveal, the next daily notice, pausing and resuming the pack, interrupted pans, touch tilt and swipe, keyboard navigation, the face strip, dancing, stat flips, inspection, Collection and reduced motion. A desktop Bonus Pack opened through all three cards.

## 4K movement across all 32 finishes

The `4k` layout uses a 3840 × 2160 viewport at DPR 1. `wide` matches the 3840 × 2029 Denim screenshot. The full tilt run changes only the background finish on a grade B Gunmetal card with 135° stripes. It opens 32 cards in seven packs in texture order. Each gets a 2.2-second opening, one second at rest and four seconds of continuous tilt. A single-material tilt run puts the selected finish on the first card of its own pack.

```powershell
$env:LABEL = 'candidate'
$env:MATERIAL = 'all'
node scripts/bench-ui.cjs tilt 4k
$env:MATERIAL = 'starfield'
$env:COLD = '1'
node scripts/bench-ui.cjs tilt 4k 5
$env:MATERIAL = 'denim'
node scripts/bench-ui.cjs tilt wide 5
Remove-Item Env:COLD
Remove-Item Env:MATERIAL
```

Both sweeps ran on Windows with an i9-14900KF, RTX 4090 and Chromium 156.0.8078.4 using D3D11. The first number in each pair uses the JS and CSS at `4eb0082`. The second uses the changes described here. Only Lava and Starfield changed after the first optimized sweep. Their rows use the first rerun of that same two-card pack on the final code. The other 30 rows use the original six packs. The movement columns below count actual changes to the card transform, sampled on the browser's animation clock. They cannot measure frames presented by the display. The comparison excludes the first reveal and the pause at rest.

The median tilt rate rose from **62.5 to 66.5 updates/s**. Of the 32 finishes, 26 updated faster, 21 improved their p95 gap and 21 averaged at least 60 updates/s, up from 19. The number of gaps over 33.3 ms fell from 320 to 217. Gaps over 50 ms fell from 118 to 91, including 14 → 11 over 100 ms. Pooled main-thread task time fell from 6.05 to 4.44 ms per update. The median JS heap sample rose from 10.7 to 11.1 MiB. Extra full-size surfaces also consume graphics memory outside this sample.

Most of the improvement in long gaps was on Marble. Excluding Marble and Starfield, gaps over 33.3 ms fell from 189 to 160 while gaps over 50 ms increased from 49 to 68. On individual finishes the worst frame is sensitive to short bursts of load. The table includes the slower runs.

| Finish | Tilt updates/s | p95 gap (ms) | Worst gap (ms) | Gaps over 50 ms |
| --- | ---: | ---: | ---: | ---: |
| marble | 13.9 → 73.5 | 107.4 → 24.2 | 129.6 → 70.5 | 51 → 2 |
| starfield | 24.2 → 35.5 | 66.3 → 74.2 | 120.2 → 114.9 | 18 → 21 |
| bubbled | 36.5 → 50.5 | 38.2 → 29.9 | 55 → 51 | 2 → 2 |
| lava | 41.4 → 42.7 | 34.4 → 34.5 | 114.3 → 159.8 | 1 → 1 |
| sandstone | 41.6 → 53.4 | 37.5 → 33.1 | 58.8 → 127.8 | 2 → 2 |
| obsidian | 44.7 → 53.5 | 36.3 → 54.2 | 81.3 → 115.1 | 3 → 13 |
| crystalline | 48.9 → 58 | 32.1 → 29.6 | 62.2 → 99.9 | 1 → 2 |
| crackle | 50.5 → 72.6 | 31.6 → 24.7 | 147.5 → 74.1 | 2 → 2 |
| mosaic | 53.7 → 58.4 | 32.8 → 31 | 115.2 → 108.4 | 3 → 4 |
| quartz | 55.4 → 59.6 | 29.8 → 32.3 | 157.8 → 117.9 | 2 → 7 |
| kintsugi | 57.1 → 59.2 | 26.5 → 25.6 | 59.3 → 62.4 | 1 → 1 |
| circuitry | 58.5 → 56.8 | 29.1 → 28.4 | 76.9 → 102.9 | 2 → 4 |
| frosted | 59.1 → 66.2 | 29.1 → 26.9 | 106.1 → 95 | 3 → 3 |
| denim | 60.7 → 64.3 | 28.2 → 27.7 | 53.6 → 94.3 | 1 → 2 |
| damascus | 61.8 → 66.2 | 25.2 → 25.5 | 101 → 54.5 | 2 → 1 |
| woodgrain | 62.4 → 58 | 25 → 26.8 | 39.2 → 113.8 | 0 → 2 |
| leather | 62.6 → 66.5 | 29.1 → 25.6 | 81.4 → 74.3 | 3 → 3 |
| velvet | 62.7 → 68.1 | 29.7 → 25.6 | 69.9 → 56.4 | 4 → 1 |
| plush | 63.5 → 63.4 | 26.8 → 28.7 | 56 → 86.9 | 1 → 4 |
| satin | 63.8 → 66.5 | 25.4 → 25 | 110.2 → 72.8 | 2 → 3 |
| terrazzo | 64.7 → 73.2 | 25.5 → 24.1 | 95.1 → 99.9 | 1 → 2 |
| opalescent | 65.5 → 67.3 | 26.1 → 25.5 | 53 → 55.6 | 1 → 1 |
| glossy | 66.7 → 74.7 | 25.4 → 23.9 | 92.8 → 66.7 | 2 → 2 |
| metallic | 67.6 → 68.7 | 25.1 → 24.9 | 73.9 → 63.7 | 1 → 1 |
| granite | 67.7 → 73.3 | 23.3 → 21 | 72.7 → 66.6 | 3 → 1 |
| liquid | 68.4 → 75.9 | 22 → 20.9 | 50.1 → 29.7 | 1 → 0 |
| carbon-fiber | 69.2 → 70.1 | 25 → 24.6 | 54.8 → 60.6 | 1 → 1 |
| iridescent | 69.3 → 77.4 | 24.7 → 20.5 | 61 → 72.3 | 1 → 1 |
| holographic | 69.7 → 67.5 | 24.1 → 24.9 | 58.9 → 54.1 | 2 → 1 |
| hammered-metal | 71.6 → 72.7 | 21.3 → 24.1 | 51 → 40.6 | 1 → 0 |
| pearlescent | 78.8 → 68.7 | 20 → 22.5 | 32.3 → 49.4 | 0 → 0 |
| lacquered | 119.6 → 74.6 | 20.8 → 21.7 | 48.9 → 63.5 | 0 → 1 |

### Repeat checks

A separate 4K mouse test used 160 browser-delivered events per run with hit testing. In three runs per version, median Starfield tilt rose from **27.1 to 72.1 updates/s**. Its p95 gap fell from **57.2 to 29.0 ms**. The median count over 50 ms fell from 16 to two, though the median worst gap was similar at 78.8 → 80.3 ms. The new runs ranged from 39.5 to 103.3 updates/s. This is a fixed number of mouse steps, so elapsed times differ.

The synthetic test delivers input every animation frame for a fixed duration. The following medians use three 4K runs per version of two short packs, with Starfield immediately after Lava. Starfield reached 64.8 updates/s in a separate single-card test. Its timing after Lava was more uneven. The three new runs had 21, four and 17 pauses over 50 ms. Lacquered's unusually fast 119.6 baseline in the full sweep did not repeat, though its p95 still worsened.

| Finish | Tilt updates/s | p95 gap (ms) | Gaps over 50 ms |
| --- | ---: | ---: | ---: |
| Pearlescent | 78.9 → 75.7 | 20.5 → 20.5 | 1 → 1 |
| Lacquered | 71.5 → 67.3 | 21.5 → 25.3 | 2 → 4 |
| Obsidian | 52.3 → 73.7 | 26.5 → 25.4 | 0 → 1 |
| Lava | 42.0 → 41.0 | 34.7 → 34.5 | 1 → 2 |
| Starfield | 24.2 → 38.1 | 66.7 → 68.9 | 21 → 17 |

### Opening latency

The previous Denim comparison used three new pages sharing one browser at 3840 × 2029. Repeating that test took the median click-to-mount from 298.0 to **269.8 ms**, including the 260 ms camera pan. The median worst gap in the 2.2-second opening fell from 149.8 to **98.0 ms**. The individual gaps were 244.7, 149.8 and 130.0 ms before, then 215.1, 98.0 and 79.4 ms. The fresh process still had the longest pause.

These are separate medians of five fresh browser launches per version and finish. Each starts on Continue with 1.1 seconds for the page to settle. Times in the first four columns after the finish are milliseconds. The first callback is the first sampled animation frame after DOM insertion. A display can present it later. The reveal gap includes the interval crossing the mount. More callbacks in the first 920 ms means more opportunities to show the effect.

| Finish | Click to mount | Click to first callback | Worst gap before mount | Worst reveal gap | Callbacks in first 920 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Denim, wide | 339.4 → 274.5 | 340.3 → 301.7 | 33.2 → 68.2 | 199.3 → 163.5 | 65 → 70 |
| Starfield, 4K | 333.9 → 278.8 | 335.1 → 297.6 | 47.9 → 93.8 | 130.3 → 121.3 | 48 → 85 |
| Marble, 4K | 338.9 → 273.6 | 339.8 → 278.5 | 77.0 → 83.0 | 141.9 → 167.6 | 62 → 70 |

The mount and first callback arrived earlier in all three cold cases. Some work moved into the pan. A cold audio context can still block even when started during idle time. Marble's biggest post-mount pause grew and generally began 58–86 ms after it mounted. Across all 32 openings, including subsequent cards, the median worst reveal gap fell from 75.6 to 63.1 ms. These results do not imply smooth cold starts or a locked 60 FPS.

### Rendering changes and limits

- Starfield draws the moving sky directly through a clip in card coordinates. Its dense background, filtered nebula, foreground dust, parallax distances, star cores, halos and six twinkle phases still use the original artwork and timing. No tilt throttling was added.
- On single-finish Marble, Obsidian, Sandstone and Crackle cards, the browser can retain the fixed detail between the moving light and edge passes. Each pass uses the full card viewport. Compositing individual rotated groups softened small details in a prototype, so that approach was discarded. Cards with overlapping materials keep their shared masks and drawing order. Lava kept its original pattern after a split version changed the contrast of the grit.
- The renderer checks conservative bounds before constructing off-card crystal facets, bubbles and halos. Halo bounds include diagonal travel. The complete sparkle list preserves phase assignments. Denim clips one set of dashes to both thread rows. Hidden ends of sewn stripes are trimmed in whole dash periods. The coin's animated stitching stays separate.
- CSS light variables stop at the surfaces that consume them. Idle preparation starts with the foil centered and samples a translucent arrival before the later pop-out. When available, an idle callback starts the gesture-gated audio context during the camera pan. Sound and visible animation still begin with the saved reveal.

### Fidelity and controls

Compared 3840 × 2160 captures at rest and two opposing tilts with light positions matched and unrelated animation held still. Across those three poses the largest mean absolute RGB channel differences in the card area were 0.18/255 on Starfield, 0.16/255 on Marble and under 0.001/255 on Denim. Individual pixels can differ more, up to 109/255 on Starfield. The moving sky now uses a direct vector clip, which changes antialiasing.

A separate check compared the printed layer of 12 finishes at each of the eight stripe orientations, with the pointer at its extremes. With pattern tiles loaded, all 96 comparisons averaged under 0.31/255 per RGB channel. The Lava, Velvet and Crystalline prints matched exactly. The check used 480 × 320 samples arranged in a 4K viewport.

Chromium checks covered keyboard navigation, touch tilt and swipe, canceling a pan, resuming, saved progress, the face strip, dancing, stat flips, inspection, Collection and reduced motion. A 1080p Bonus Pack check reached all three cards. These tests used synthetic packs on desktop hardware. They do not predict mobile GPU or in-game display performance.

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

### Earlier tilt results through `4eb0082`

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
