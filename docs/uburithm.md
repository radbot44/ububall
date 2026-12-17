# The uburithm

The uburithm is the permanent naming algorithm for Ububall, implemented in `shared/ubu/uburithm.js` (and mirrored for room/display words in `uburoom/shared/ubumfa.mjs`). It combines a four-dialect phonetic blend (**Omo**, **Aka**, **Ele**, **Ixi**) with independent surrounding-word visibility rolls and front placement of visible cognomens (1/8 odds).

## Architecture

The generator in `shared/ubu/uburithm.js` exports `NameRandom`, `DIALECT_NAMES`, `dialectWeights`, `dialectMix`, `word6`, `word`, and `ubunym`, backed by four pre-cased weighted syllable and consonant-pair lookup tables (one per dialect).

## Fixed structural rules

* Generate a six-letter nomen, plus six letters split across praenomen/cognomen using the procedure below. After generating every word, independently show each surrounding slot with probability 1/2. Hidden words are omitted, never redistributed; an originally empty slot remains empty. Names contain six, eight, nine, ten, or twelve letters across one to three visible words.

* Generate nomen first, then flag-selected extra and opposite words. The packed flag layout and chunk draw order below are authoritative.

* Title-case the generated ASCII words, retaining named slots even when a surrounding slot is empty. Join nonempty slots with one ASCII space.

* Six-letter pattern order (uniform 1/8): `CVCVCV`, `CVCVVC`, `CVVCCV`, `CVVCVC`, `VCCVCV`, `VCCVVC`, `VCVCCV`, `VCVCVC`.

* For other required lengths (2, 3, 4), choose `CV` or `VC` for each two-letter block. An odd trailing position alternates with its previous position.

* `VV` draws from ordered ordinary-vowel pairs (`AEIOU × AEIOU`) weighted by dialect. `Y` cannot occupy either `VV` position.

* For `CC`, `X` may only follow one of `HLNRSWYXZ`. Immediately after `VV`, a `CC` pair cannot start with `H`, `W`, or `Y`.

* A standalone consonant immediately after `VV` cannot be `Y`.

## Four-dialect blend (`Omo`, `Aka`, `Ele`, `Ixi`)

Every 64-bit DNA seed derives four dialect weights from a second, domain-separated SplitMix64 pass before any name chunks are drawn.

### Second-pass dialect weights

1. Compute `z = splitmix64(state XOR 0x517cc1b727220a95)` using the SplitMix64 mix below.

2. Split `z` into four unsigned 16-bit quarters, MSB-first:

   * `q0` (bits 48–63) → **Omo**

   * `q1` (bits 32–47) → **Aka**

   * `q2` (bits 16–31) → **Ele**

   * `q3` (bits 0–15) → **Ixi**

3. Shape each quarter with exact integer `q^4` math (no floating-point `Math.pow`):

   * `w_i = Number((q_i^4) >> 50n)` (exact integer in `0..16,383`; total `<= 65,532`).

4. If `w0 + w1 + w2 + w3 === 0`, fall back to `[1, 1, 1, 1]`.

During word generation, **every chunk draw** rolls a dialect index from `[w0, w1, w2, w3]` via `NameRandom.int(total)` and then draws from that dialect's pre-cased lookup table. `dialectMix(state)` returns the normalized `{ omo, aka, ele, ixi }` shares summing to 1.

### Dialect phonetic tables

In each dialect, ordinary vowel pool `V5` repeats each `AEIOU` letter by its vowel weight `vW`; `VY` repeats each `AEIOU` letter by `2 × vW` plus `yVowel` copies of `Y`. Consonant pool `C0` repeats each consonant by `cW`; `C1` is `C0` without `Y`.

| Dialect | Vowels (`A E I O U` + `Y`) | Consonants (`cW`) | Boosted `VV` (×3 vs ×0.25) | Boosted `CC` (×4 vs ×0.25) & restrictions | 
| ----- | ----- | ----- | ----- | ----- | 
| **Omo** | `3, 1, 0, 7, 7` (`Y: 0`) | `B:6 M:6 P:5 L:5 W:4 N:4 H:3 F:2 D:1 R:1` | `oo ou uu oa uo ao au` | `bb mm pp ll nn ff mb mp lm mn bl pl fl lp lb nd ld rm`; unboosted `CC` excludes `h, w` in either slot | 
| **Aka** | `7, 1, 1, 5, 4` (`Y: 0`) | `K:6 G:6 R:6 D:5 T:5 Z:4 B:3 V:3 N:3 M:2 S:2 C:1` | `aa au oa oo ou ua ao` | `kr gr dr tr br rk rg rd rt kt gd dk nk ng nd sk st zd zv kk rr gg tt`; unboosted `CC` excludes `v, z` first and `c` second | 
| **Ele** | `4, 7, 7, 1, 0` (`Y: 4`) | `L:6 S:6 N:5 R:5 V:4 F:4 M:3 C:2 H:2 T:2 Y:2` | `ei ia ie ae ea ai ee` | `ll ss nn rr sl ls ln lv rl rn ns sr fl fr sh th ch sm sn lm vr st nt`; unboosted `CC` excludes `h, y, v` first and `y, h` second | 
| **Ixi** | `1, 5, 8, 3, 1` (`Y: 4`) | `Z:6 K:6 T:5 P:5 X:5 J:4 C:4 V:3 S:3 Q:2 N:1 R:1` | `io oi ei ie ii ui` | `tz ck kt pt ks kz xp xt zt zc sp sk st px zz kk tt pp nz nk nt`; unboosted `CC` excludes `q, j, v` first and `q, j` second; `qNeedsU` active | 

For `VV` and `CC` pools, each permitted pair `(a, b)` is repeated `Math.max(0, Math.round(w(a) * w(b) * mult * 0.25))` times in alphabet order.

When `qNeedsU` is active (**Ixi**):

* In `CV` tables, `Q` followed by `u` is repeated 4×, `Q` followed by `i` or `e` is kept 1×, and all other `Q+V` pairs are omitted.

* `Q` is omitted from `VC` tables and from word-ending consonant pools (`C0_END_LO`, `C1_END_LO`).

## Packed naming stream

No DNA or certificate bytes change. Future optimizations must preserve this exact four-dialect packed mapping.

### SplitMix64 and initial flags

Read DNA bits 0–63 as an unsigned, MSB-first 64-bit seed. For every mix:

1. Increment state by `0x9e3779b97f4a7c15` modulo 2^64.

2. Set `z = ((state XOR (state >> 30)) * 0xbf58476d1ce4e5b9)` modulo 2^64.

3. Set `z = ((z XOR (z >> 27)) * 0x94d049bb133111eb)` modulo 2^64.

4. Set `z = z XOR (z >> 31)`. Shifts are unsigned logical shifts.

Mix once at initialization of `NameRandom(state)`. Let `lo` and `hi` be its low and high unsigned 32-bit halves. Reserve the low eight bits of `lo` as flags:

| Flag bits (least significant first) | Meaning | 
| ----- | ----- | 
| 0–1 | Extra length index into `[2, 3, 4, 6]` | 
| 2 | Extra word before nomen when zero | 
| 3 | Show praenomen when zero | 
| 4 | Show cognomen when zero | 
| 5–7 | Put visible cognomen immediately before nomen when all zero | 

Initialize the quotient pool with `value = lo >>> 8`, `range = 2^24`. Queue `hi` as the first 32-bit refill. Later mixes supply high then low 32-bit halves, preserving unused halves between requests.

### Bounded integer draws

To draw `int(n)` in `[0, n)`, repeat:

1. If `range < n`, append one queued 32-bit chunk: `value = value * 2^32 + chunk`, `range *= 2^32`.

2. Compute `limit = range - range % n`.

3. If `value < limit`, return `result = value % n`, retaining `value = (value - result) / n` and `range = limit / n`.

4. Otherwise subtract `limit` from both `value` and `range`, and retry, refilling if needed.

Use exact integer values in IEEE-754 binary64. The largest bound is the dialect weight total (`<= 65,532`; all chunk tables are `<= 3,508`), so refills keep values below `2^48`, safely below the `2^53` exact-integer limit. Do not truncate the quotient to 32 bits. Rejection avoids modulo bias and quotient recycling retains unused randomness.

### Chunk draw order

For every six-letter word, draw `int(8)` then follow this table left to right. Each token performs two bounded draws: first `pickDialect(random, weights)`, then an index into that dialect's corresponding pre-cased table.

| Pattern draw | Pattern | Chunk draws / assembly | 
| ----- | ----- | ----- | 
| 0 | `CVCVCV` | `CAP_CV + LOW_CV + LOW_CV` | 
| 1 | `CVCVVC` | `CAP_CV + C0_LO + VV_LO + C1_END_LO` | 
| 2 | `CVVCCV` | `C0_UP + VV_LO + CC1_LO + VY_LO` | 
| 3 | `CVVCVC` | `C0_UP + VV_LO + C1_LO + VY_LO + C0_END_LO` | 
| 4 | `VCCVCV` | `VY_UP + CC0_LO + V5_LO + C0_LO + VY_LO` | 
| 5 | `VCCVVC` | `VY_UP + CC0_LO + VV_LO + C1_END_LO` | 
| 6 | `VCVCCV` | `CAP_VC + V5_LO + CC0_LO + VY_LO` | 
| 7 | `VCVCVC` | `CAP_VC + LOW_VC + LOW_VC` | 

* A **two-letter** word draws once from `WORD_2` (`CAP_CV` concatenated with `CAP_VC`).

* A **three-letter** word draws `int(2)`: zero selects `CAP_CV + C0_END_LO`; one selects `CAP_VC + VY_LO`.

* A **four-letter** word draws `int(4)`: zero selects `CAP_CV + LOW_CV`; one selects `VY_UP + CC0_LO + VY_LO`; two selects `C0_UP + VV_LO + C1_END_LO`; three selects `CAP_VC + LOW_VC`.

Generate the six-letter nomen first, then the extra word of the flag-selected length, then an opposite word of length `6 - extraLength` unless zero. Assign slots using the orientation flag; apply visibility flags without redistributing letters. For a visible front cognomen, order slots `P-C-N`; otherwise `P-N-C`. Omit empty slots and join with one ASCII space. Set `cognomenBeforeNomen` true only when the cognomen is visible and its front flag succeeds.

## Verification and rarity

* `test/packed-name-vectors.json` stores the authoritative golden outputs verified by `test/ubu.test.js`. `test/name-vectors.json` records historical pre-packed outputs and is not rewritten.

* **Rarity is unchanged.** `shared/rarity.js` scores only the structural word-count, length, and front-cognomen categories derived from `random.flags`, which are unaffected by the four-dialect weights. No stored rarity scores or percentile tables need recalibration.