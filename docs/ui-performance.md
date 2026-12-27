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
node scripts/bench-ui.cjs matte desktop
node scripts/bench-ui.cjs mixed phone 2
node scripts/bench-ui.cjs mixed low 3
node scripts/bench-ui.cjs collection desktop 3
node scripts/bench-ui.cjs home desktop 3
```

- Each command launches a fresh headless browser. Repeats use a fresh page and storage within the same browser process. Compare the first run separately when investigating cold starts. For a comparison across revisions, run the same script with different labels in each tree.
- Layouts are `desktop` (1920 × 1080, DPR 1), `phone` (390 × 844, DPR 3), `low` (740 × 280, DPR 2) and `square` (900 × 900, DPR 1). High-DPI layouts enable touch. Timed navigation activates the real controls programmatically.
- `BROWSER` selects a Chromium channel, `firefox` or `webkit`. Chromium also supports `SLOW=4` for synthetic CPU throttling and `PROFILE=1` for CPU profiles. Use separate profiling runs to avoid affecting timings.
- Raw results go to `bench-results/<label>-<suite>-<layout>.json`. Without a label the file uses a timestamp. Reusing a label overwrites that suite and layout. Inspect individual frame gaps, card mounts, final pack position, scroll distance and, on Chromium, main-thread task time, layout time and heap samples.

## What the numbers measure

FPS is the number of animation-frame intervals divided by the actual elapsed time. The p95 gap is the interval exceeded by the slowest 5% of frames. A 60 Hz frame budget is 16.7 ms. The largest gap catches a one-off hitch that the average can hide. These numbers measure browser callbacks. Displayed frames may differ.

The mixed pack starts at Continue with five unseen cards. Each first visit gets 1.3 seconds including the camera pan and reveal. Rapid navigation takes 3.1 seconds with four previous and four next clicks spaced 330 ms apart. Each revisit gets 1.15 seconds. Mount time includes the deliberate pan of 240 ms for a new neighbour or 140 ms for a revisit. Check the number of mounts because a later navigation can cancel a pending one.

The sweep visits all 32 background finishes in order across seven packs. The stress pack combines up to four finishes on one ubu and allows 1.9 seconds per first visit. Bonus runs the wrapper and first reveal together for 5.2 seconds. Collection scrolls down and back twice, 3.4 seconds per trip, with 150 items. Home runs for five seconds.

## Reference measurements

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
<summary>Individual first visits in sweep order</summary>

Each cell compares the original and optimized measurements. Gaps and layout time are milliseconds. Each group of five starts a new page, so the first card of each group includes the transition from Continue. The final group has two cards.

| Card | FPS | p95 gap | Largest gap | Gaps over 50 ms | Layout time | Card elements |
| --- | --- | --- | --- | --- | --- | --- |
| metallic | 12.5 → 35.9 | 671.5 → 124.6 | 671.5 → 401.5 | 7 → 5 | 11.2 → 9.4 | 503 → 317 |
| glossy | 99.9 → 132.9 | 32.1 → 20.5 | 103.5 → 136.9 | 3 → 2 | 5.3 → 5.5 | 528 → 335 |
| iridescent | 102.3 → 153.8 | 34.9 → 15.5 | 72.5 → 38.8 | 1 → 0 | 6.5 → 6.7 | 525 → 334 |
| crystalline | 89 → 123.5 | 34.3 → 21.4 | 113.1 → 83.4 | 2 → 1 | 3.7 → 4.6 | 983 → 698 |
| pearlescent | 96.6 → 148 | 34.6 → 13.5 | 99 → 49.9 | 1 → 0 | 3.4 → 4.5 | 506 → 320 |
| marble | 71.3 → 109.8 | 53.7 → 21.8 | 118.2 → 126.8 | 5 → 4 | 10.8 → 12.3 | 503 → 317 |
| velvet | 88.2 → 120.4 | 40.1 → 19.9 | 155.1 → 113.3 | 1 → 1 | 5.1 → 5.5 | 521 → 328 |
| frosted | 86.7 → 134.2 | 31 → 16.2 | 61.1 → 34 | 2 → 0 | 6.1 → 6.5 | 647 → 436 |
| terrazzo | 109.7 → 131.4 | 29.1 → 16.6 | 54.1 → 56.9 | 1 → 1 | 4.9 → 5 | 474 → 296 |
| crackle | 62.9 → 81.3 | 35.7 → 32.4 | 106.2 → 69.6 | 2 → 2 | 2.8 → 2.7 | 506 → 320 |
| holographic | 84.4 → 134.6 | 51.3 → 19.6 | 84.3 → 79.6 | 6 → 3 | 13.4 → 13 | 515 → 325 |
| woodgrain | 103.1 → 138.8 | 28.6 → 14.8 | 81 → 71.1 | 1 → 1 | 7.6 → 8.3 | 480 → 303 |
| plush | 100.5 → 137.3 | 32.3 → 17.6 | 125.9 → 85.9 | 1 → 1 | 5.7 → 7 | 517 → 330 |
| lacquered | 116.8 → 158.8 | 22.7 → 13 | 59.7 → 33.1 | 1 → 0 | 4.6 → 5.2 | 504 → 316 |
| damascus | 107.4 → 152.3 | 24.6 → 15.4 | 58 → 42.4 | 2 → 0 | 4.7 → 5.6 | 509 → 322 |
| opalescent | 99.7 → 148.8 | 23.7 → 19.1 | 97.7 → 68.8 | 3 → 2 | 14.5 → 14.4 | 1082 → 703 |
| satin | 98.9 → 146.5 | 42.1 → 12.2 | 64.2 → 59.1 | 2 → 1 | 4.9 → 5.9 | 537 → 341 |
| leather | 108.9 → 149.6 | 29.3 → 14.5 | 46 → 34.6 | 0 → 0 | 4.4 → 5.1 | 529 → 338 |
| denim | 95.1 → 120 | 30.4 → 21.1 | 99.8 → 45.9 | 2 → 0 | 3.8 → 4.2 | 552 → 353 |
| carbon-fiber | 98.2 → 147.3 | 35.9 → 12.4 | 50.9 → 60.7 | 2 → 1 | 4.8 → 5.3 | 524 → 332 |
| hammered-metal | 102.8 → 143.4 | 29 → 19.5 | 76.3 → 64.9 | 3 → 2 | 12.4 → 14.2 | 473 → 297 |
| granite | 108.1 → 141.9 | 21.5 → 16.8 | 66.6 → 41.6 | 1 → 0 | 5.3 → 6.3 | 471 → 297 |
| sandstone | 80.5 → 117.3 | 35.7 → 19.5 | 109.7 → 45.3 | 3 → 0 | 4.6 → 5.2 | 536 → 336 |
| obsidian | 89.9 → 134.2 | 29.5 → 19.8 | 100.3 → 47.8 | 2 → 0 | 4 → 4.4 | 554 → 357 |
| liquid | 98.9 → 143.4 | 28.8 → 15.2 | 40.8 → 36.7 | 0 → 0 | 10 → 11.4 | 485 → 306 |
| bubbled | 69.8 → 132.7 | 38.2 → 15.7 | 92.4 → 88.1 | 4 → 3 | 11.4 → 13.9 | 651 → 443 |
| mosaic | 4.6 → 108.9 | 93.1 → 30 | 6943.6 → 43.8 | 2 → 0 | 5.8 → 7.7 | 943 → 317 |
| circuitry | 65.3 → 119.6 | 38.6 → 24.1 | 122.2 → 37.1 | 4 → 0 | 6.4 → 5.3 | 507 → 322 |
| quartz | 82.1 → 128.8 | 30.6 → 17.3 | 86.1 → 50.3 | 1 → 1 | 4.9 → 7.3 | 661 → 442 |
| kintsugi | 91.3 → 121.2 | 33.6 → 21.2 | 86.3 → 80 | 3 → 1 | 4.6 → 5.8 | 497 → 314 |
| lava | 71.5 → 89 | 46.2 → 29.8 | 152 → 167.8 | 4 → 3 | 11.4 → 12.1 | 527 → 339 |
| starfield | 73.6 → 115 | 35.1 → 21.2 | 54.4 → 50.9 | 1 → 1 | 5.7 → 6.5 | 1233 → 868 |

</details>

## Where time goes

- The Mint fills thousands of disjoint halftone circles during camera movement. Drawing them individually avoids rasterizing one enormous path. Clipping the iteration bounds and skipping flat parts of the spotlight calculation preserves grid spacing, radii and light falloff.
- The moving coin and callouts can now composite separately from the full-resolution material stripes. Lighting uses the existing intersection observer instead of forcing layout on every animated SVG change. The panel measures its controls when needed.
- A card builds the stamped reverse when a dance first needs it. Custom backs still load up front. A first crackle card went from 507 to 321 descendant elements and starfield from 1,236 to 871. Swiping no longer builds hidden viewer details.
- During a fresh wrapper, idle callbacks prepare the actual verified faces for reuse. Strip thumbnails use the existing bounded cache during the pan and stay hidden until progress is saved. A restored pack skips thumbnail work while loading.
- Dense paths reuse fractional suffixes with a fallback for rounding ties. Median cold generation time for 27 generators in eight alternating Node process pairs fell from 193 to 132 ms. Both variants of every generator matched exactly, along with 320,022 numeric formatting checks.

## Quality and remaining limits

The before and after screenshots covered all 32 settled cards with motion frozen and depth held constant. The mean absolute RGB difference was 0.123 on a 0–255 scale, with the highest per-card mean at 0.190. Compositing produced small pixel differences. The animated runs used full effects. Browser interaction checks covered touch, keyboard, interrupted pans, pause and resume, face visibility, the dance back, stat flip, inspection and Collection entry across all four layouts.

Cold starts still hitch. In a fresh Chromium process the longest gaps occurred just after mounting the first card. Tracing showed expensive raster work at that point. The Bonus Pack average includes time spent in the wrapper and understates the disruption to the reveal. Multiple finishes can still exceed a 60 Hz budget.

Portrait and short landscape use the same desktop GPU. With 4× CPU throttling, rapid portrait navigation ran at 12.1 → 10.3 FPS with 4 → 6 completed mounts and a 404 → 230 ms p95. Idle was only 14.1 → 9.8 FPS. Headless Firefox 157 ran the desktop rapid case at 5.8 → 8.3 FPS with seven mounts in both runs. These constrained cases remain slow and cannot predict physical phone or foreground Firefox performance.
