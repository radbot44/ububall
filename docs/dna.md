# Ubu DNA specification

DNA is exactly 1024 bits (128 bytes). Previous 256-bit beta and 512-bit ubus are obsolete and rejected, with no conversion or compatibility path. Assigned fields have fixed positions; additions may use only the unassigned reserve bits. All thirty-two assigned materials have distinct rendering patterns.

## Input and representation

- Text: encode the exact string with TextEncoder (UTF-8, no BOM, unpaired surrogates replaced by U+FFFD), then compute two SHA-512 hashes: the first 64 bytes from SHA-512(text), and the second 64 bytes from SHA-512(text + '\x01'). This preserves previous visual traits and uburithm naming while expanding to 128 bytes. Preserve case, leading zeros, whitespace and Unicode code-point sequences; no normalization. Empty text is valid.
- Random: generate all 128 bytes using platform cryptographic randomness. Ordinary minting generates its own random DNA.
- Imported DNA: preserve all 128 bytes directly, including unassigned bits. Never rehash imported DNA.
- Number bits 0–1023, first byte first and most significant bit first in every byte and field. All bit patterns are valid.
- Canonical unpadded base64url is exactly 171 characters, with two unused encoding padding bits. The designer also accepts exactly 256 hexadecimal characters; .ubu files accept only canonical base64url.
- DNA equality compares all 128 bytes. Ownership, mint identity, serials, signatures and timestamps remain outside DNA.

## Block layout

| Inclusive bits | Width | Purpose |
| --- | --- | --- |
| 0–63 | 64 | Ubunym seed |
| 64–81 | 18 | Background attributes |
| 82–99 | 18 | Eye attributes |
| 100–117 | 18 | Iris attributes |
| 118–135 | 18 | Pupil attributes |
| 136–153 | 18 | Mouth attributes |
| 154–157 | 4 | Top mouth-pair roll |
| 158–161 | 4 | Bottom mouth-pair roll |
| 162–165 | 4 | Top-left mouth-corner roll |
| 166–169 | 4 | Top-right mouth-corner roll |
| 170–173 | 4 | Bottom-left mouth-corner roll |
| 174–177 | 4 | Bottom-right mouth-corner roll |
| 178–187 | 10 | Mouth width |
| 188–197 | 10 | Mouth height |
| 198–207 | 10 | Mouth horizontal displacement |
| 208–217 | 10 | Mouth vertical displacement |
| 218–227 | 10 | Iris/pupil horizontal displacement percentage |
| 228–237 | 10 | Iris/pupil vertical displacement percentage |
| 238–247 | 10 | Left-eye horizontal displacement flip roll |
| 248–257 | 10 | Left-eye vertical displacement flip roll |
| 258–261 | 4 | Top eyelid-pair roll |
| 262–265 | 4 | Bottom eyelid-pair roll |
| 266–269 | 4 | Top-left eyelid roll |
| 270–273 | 4 | Top-right eyelid roll |
| 274–277 | 4 | Bottom-left eyelid roll |
| 278–281 | 4 | Bottom-right eyelid roll |
| 282–291 | 10 | Top eyelid angle |
| 292–301 | 10 | Top eyelid depth |
| 302–311 | 10 | Bottom eyelid angle |
| 312–321 | 10 | Bottom eyelid depth |
| 322–331 | 10 | Left-eye eyelid angle flip roll |
| 332–341 | 10 | Left-eye eyelid depth flip roll |
| 342–343 | 2 | Top-left mouth-corner curvature |
| 344–345 | 2 | Top-right mouth-corner curvature |
| 346–347 | 2 | Bottom-left mouth-corner curvature |
| 348–349 | 2 | Bottom-right mouth-corner curvature |
| 350–355 | 6 | Top-center lip-notch roll |
| 356–361 | 6 | Horizontal mouth-cut roll |
| 362–371 | 10 | Horizontal mouth-opening width |
| 372–373 | 2 | Lip-notch curvature roll |
| 374–381 | 8 | Ububall Movement: Impulse |
| 382–389 | 8 | Ububall Movement: Traction |
| 390–397 | 8 | Ububall Movement: Spin |
| 398–405 | 8 | Ububall Movement: Curve |
| 406–413 | 8 | Ububall Physical: Size |
| 414–421 | 8 | Ububall Physical: Mass |
| 422–429 | 8 | Ububall Physical: Bounciness |
| 430–437 | 8 | Ububall Physical: Grip |
| 438–445 | 8 | Ububall Engagement: Power |
| 446–453 | 8 | Ububall Engagement: Reach |
| 454–461 | 8 | Ububall Engagement: Strength |
| 462–469 | 8 | Ububall Engagement: Stability |
| 470–477 | 8 | Ububall Super: Efficiency |
| 478–485 | 8 | Ububall Super: Synergy |
| 486–493 | 8 | Ububall Super: Chemistry |
| 494–497 | 4 | Ububall Super Slot 1 |
| 498–501 | 4 | Ububall Super Slot 2 |
| 502–505 | 4 | Ububall Super Slot 3 |
| 506–509 | 4 | Ububall Super Slot 4 |
| 510–515 | 6 | AI Tactical Brain: Aggression |
| 516–521 | 6 | AI Tactical Brain: Creativity |
| 522–527 | 6 | AI Tactical Brain: Teamwork |
| 528–533 | 6 | AI Tactical Brain: Clutch |
| 534–537 | 4 | Voice Synthesizer: Instrument |
| 538–543 | 6 | Voice Synthesizer: Root pitch |
| 544–547 | 4 | Voice Synthesizer: Decay |
| 548–549 | 2 | Voice Synthesizer: Timbre modulation |
| 550–552 | 3 | Goal Fanfare: Scale / mode |
| 553–555 | 3 | Goal Fanfare: Tempo |
| 556–595 | 40 | Goal Fanfare: Bar A 8-note sequence (8 × 5 bits: 3-bit degree, 2-bit duration) |
| 596–597 | 2 | Goal Fanfare: Groove / swing |
| 598–600 | 3 | Goal Anthem: Phrase form |
| 601–640 | 40 | Goal Anthem: Bar B 8-note answer sequence (8 × 5 bits: 3-bit degree, 2-bit duration) |
| 641–643 | 3 | Goal Anthem: Backing texture |
| 644–647 | 4 | Goal Anthem: Drum & bass groove |
| 648–650 | 3 | Goal Anthem: Harmony progression |
| 651–653 | 3 | Goal Anthem: Lead expression |
| 654–656 | 3 | Goal Anthem: Acoustic stage |
| 657–661 | 5 | Goal Anthem: Signature drop gate (active only for 31) |
| 662–1013 | 352 | Unassigned reserve; preserve in full |
| 1014–1023 | 10 | Ubuquity |

374 + 120 + 16 + 24 + 16 + 48 + 64 + 352 + 10 = 1024.

## Body-part attributes

Each 18-bit slot starts at bit 64 + 18 × slot index (0–4).

| Relative bits | Meaning |
| --- | --- |
| 0–4 | Color index, 0–31 |
| 5–7 | Material angle, 0–7 mapping to 0°, 45°, …, 315° |
| 8–12 | Material gate, active only for 31 (all ones) |
| 13–17 | Material selector, 0–31 |

An inactive gate means default matte regardless of selector. A successful gate selects exactly one material: any special material is 1/32 per part; each particular material is 1/1024. The selector order is:

| Selector | Material |
| --- | --- |
| 0 | Metallic |
| 1 | Glossy |
| 2 | Iridescent |
| 3 | Crystalline |
| 4 | Pearlescent |
| 5 | Marble |
| 6 | Velvet |
| 7 | Frosted |
| 8 | Terrazzo |
| 9 | Crackle |
| 10 | Holographic |
| 11 | Woodgrain |
| 12 | Plush |
| 13 | Lacquered |
| 14 | Damascus |
| 15 | Opalescent |
| 16 | Satin |
| 17 | Leather |
| 18 | Denim |
| 19 | Carbon Fiber |
| 20 | Hammered Metal |
| 21 | Granite |
| 22 | Sandstone |
| 23 | Obsidian |
| 24 | Liquid |
| 25 | Bubbled |
| 26 | Mosaic |
| 27 | Circuitry |
| 28 | Quartz |
| 29 | Kintsugi |
| 30 | Lava |
| 31 | Starfield |

All thirty-two material patterns are implemented in the shared renderer. Granite (21) adds a dense, multiscale mineral matrix with restrained stone shading; satin (16) adds subtle silky fibers with broad curved drape highlights and a soft directional sheen; sandstone (22) adds dense fine sandy grain with subtle continuous sediment layers and matte shading; starfield (31) adds soft nebula clouds with subtle dust veils, fine distant stars and halos and diffraction spikes on the brighter stars; distant nebula clouds, foreground dust and stars use different parallax depths under interactive lighting; quartz (28) adds irregular overlapping translucent prisms with pointed terminations, internal fractures and pale refractive glints; obsidian (23) adds dark glassy shading with broad curved shell-like fracture surfaces and restrained lip glints; mosaic (26) adds small hand-cut tesserae with glazed faces, beveled edges and recessed grout; hammered metal (20) adds repoussé shallow dimples with localized specular highlights; kintsugi (29) adds connected irregular ceramic fractures repaired with metallic gold seams; moving gold reflections are confined to the repairs; leather (17) adds fine, closely packed irregular pebbled grain with recessed channels and restrained highlights; carbon fiber (19) adds a tight 2x2 twill checker weave with alternating reflective strand bands; denim (18) adds a fine 3/1 diagonal twill weave with pale weft threads peeking through palette-colored warp, inset hems and double stitching along the face-part boundaries (small pupils use a hem only); bubbled (25) adds translucent bubble films with softly graded rims and curved surface reflections; lava (30) adds grainy basalt crust with jagged fissures, variable heat bands and localized molten pockets; circuitry (27) adds dense four-sided motherboard buses, layered processor dies, heatsink banks and selective cyan-lit traces; liquid (24) adds a continuous procedural wave surface with ripple reflections and caustic highlights. Pearlescent (4) adds a soft pastel sheen; marble (5) adds branching stone veins; lacquered (13) adds deep shading and sharp polished reflections; damascus (14) adds contrasting etched alloys with polished steel luster and irregular turbulent bands. Velvet (6) adds continuous textured nap with a soft, low-contrast brushed finish; frosted (7) adds a cool haze with branching ice crystals; holographic (10) adds repeating spectral reflections and fine diffraction grooves; woodgrain (11) adds long fibers bending around fixed knots, retaining the palette color as the stain. Terrazzo (8) adds scattered stone chips; crackle (9) adds a connected jagged glaze-crack network with chipped edges; plush (12) features overlapping soft curls and deep pile; opalescent (15) adds milky depth with scattered soft color patches. These rendering additions do not change any DNA assignments. Rotate designed materials about the global outer-circle center (180, 180), clockwise in SVG coordinates. Default matte has fixed zero orientation. Fixed procedural detail must not consume DNA or uburithm draws. Interactive lighting is presentation only; thumbnails remain static.

### Material presentation refinements

All 32 materials use distinct left and right details on irises and pupils. Each follows the gaze and is clipped to its own circle. Mapping the centres back into pattern coordinates before the global rotation preserves the assigned angle. The two samples use fixed artwork and offsets without additional DNA.

Bubbled varies the lens sizes and positions. Terrazzo places different arrangements of contrasting chips in the central disc and exposed iris ring. Denim offsets the 3/1 twill by half a rib between eyes. It uses broader ribs on irises and pupils, with finer threads on larger areas. Its double stitching remains outside the pupils, which have a hem only.

Satin samples different sections of the curved folds. Woodgrain uses tapered bands and fine fibers in one stain, with a knot on one side and an arch on the other. Kintsugi uses two different gold junctions, each crossing the pupil and reaching the exposed iris in three places. Satin and Kintsugi also centre their detail on the mouth.

Crackle, Marble and Sandstone each use one continuous pattern with separate sections centred on the left eye detail, right eye detail and mouth. Crackle places a junction of fractures in each section. Marble uses tapered branching veins with a soft mineral haze and darker veins on pale colours. Sandstone keeps the fine grain crisp over gently blended layers of the base colour, with stronger shading in irises and pupils.

Quartz and Mosaic also centre separate sections on each iris, pupil and mouth. Quartz places a shaded face beside a bright prism tip. Mosaic places a tile junction in view and increases the contrast between neighbouring tiles in the eyes. Circuitry uses separate layouts on the left and right irises and pupils, with fewer, wider traces connecting chip pins and plated holes. Larger areas retain the full board with gold and silver traces.

Hammered Metal uses a second cached tile with stronger highlights and shadows for the larger dimples on irises and pupils. Glossy varies the shape and position of each eye reflection and scales the mouth reflection to the mouth dimensions. Liquid samples two different curves in the same moving wave field and increases contrast on irises and pupils. The mouth also samples a crest, visible even with motion disabled.

Crystalline places different junctions of light and dark facets within the irises and pupils, retaining the original triangulation on larger surfaces. Frosted adds larger branching ice crystals with cool shadows in the eyes. Velvet overlays fine nap on softly shaded areas of brushed pile, with stronger contrast in irises and pupils.

Plush layers larger tufts over fine curls. Leather uses irregular rounded cells with darker channels and a highlight on one edge. Both use a narrow row of stitches on the pupil. Plush has thicker, shorter stitches than Leather on larger surfaces. Opalescent places neighbouring patches of warm and cool colour inside each eye and limits their movement to keep both colours visible.

Obsidian shades each curved fracture separately and catches light along selected edges. Damascus simplifies the fine etching and increases its contrast on irises and pupils. Lacquered scales a sharp reflected strip and a softer secondary reflection to each iris, pupil and mouth, with a different offset on each side.

Iridescent fits several curved bands of colour and a soft sheen into each iris, pupil and mouth. Granite uses larger, higher-contrast mineral grains on irises and pupils, sampling a different patch in each eye. Metallic fits two reflections into each iris and pupil and strengthens the fine brush marks beneath them.

Pearlescent combines a warm centre with a cool rim and a curved reflection. Holographic fits a rainbow across each iris and pupil, shifting the bands between eyes. Carbon Fiber increases contrast between woven bundles in the eyes and offsets the checks on each side. Lava centres a different three-way fissure on each eye detail and the mouth. Starfield keeps a bright core beneath each twinkle and places stars both inside the pupil and on the exposed iris ring.

Marble includes cloudy mineral structure and varied veins. Frosted, quartz and starfield glints respond both to light movement and idle time. Wood grain retains midtone detail on dark colors; sandstone has stronger sedimentary layers; lava preserves more of the base color. Bubbled reflections follow the light, and liquid uses varied warped waves with gentle idle motion. Only the active visible viewer animates; thumbnails are static and reduced-motion disables idle motion. Token mode retains its metal boundaries. Plush, granite, sandstone, hammered-metal, velvet, leather and lava-crust repeating tiles are rasterized once to cached 2x PNG pattern tiles (192-448 px), and liquid's wave surface is synthesized into a cached 360x360 PNG tile, with light overlays remaining interactive; this is a rendering optimization, not a DNA change.

### Ubu reverse face

Every ubu's back is a hexagon of oomarks on its background colour and material. The marks sit on a true hex grid (two rings around a centre mark, 19 marks, inside a plain margin); each is turned 0°, 90°, 180° or 270° so no touching marks match. Each mark's rings take the eye colour and its bar the mouth colour, with their materials; irises and pupils are not used. It uses no other DNA. `ubuRender.back` draws it with the front's rolled edge; on the card the ubu is a disc with a milled edge between its faces. The enamel token's back (`ubuRender.tokenBack`) sets the same marks in metal like the token front.

## Colors

Each color field is an integer from 0 to 31 indexing the **canonical palette below**. All colors are equally likely and chosen independently, with repetition permitted and no automatic contrast correction. Both eyes share one eye color, both irises share one iris color, and both pupils share one pupil color. Palette order, names and hex values are permanent.

The ordered 32-color palette defines five color roles, each drawing one equally likely color from 5 random bits. Palette order, hex values and field mappings are permanent.

| Index | Color | Hex | Index | Color | Hex |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | Coral | #FF7D69 | 16 | Cobalt | #2659AC |
| 1 | Sienna | #A56C57 | 17 | Cornflower | #477AE7 |
| 2 | Copper | #CD7847 | 18 | Indigo | #4F5FC2 |
| 3 | Tangerine | #FF9954 | 19 | Periwinkle | #9E9EED |
| 4 | Ochre | #B68720 | 20 | Iris | #C5A3FF |
| 5 | Saffron | #E8CA48 | 21 | Amethyst | #AA54D3 |
| 6 | Chartreuse | #B4D858 | 22 | Aubergine | #673C75 |
| 7 | Olive | #758C3D | 23 | Orchid | #DA4DB5 |
| 8 | Emerald | #42C66B | 24 | Mulberry | #9D467A |
| 9 | Mint | #B9ECCD | 25 | Burgundy | #7C3349 |
| 10 | Seafoam | #89D8B5 | 26 | Rose | #FF7197 |
| 11 | Forest | #21845B | 27 | Vermilion | #EE4455 |
| 12 | Teal | #138F99 | 28 | Alabaster | #F8F6F2 |
| 13 | Turquoise | #47C8DE | 29 | Slate | #706D77 |
| 14 | Sky | #76B9EF | 30 | Gunmetal | #292E38 |
| 15 | Volt | #0066FF | 31 | Onyx | #101217 |

## Name seed and the uburithm

The first 64 bits are dedicated to the ubunym via the official uburithm algorithm. The text-seed flow hashes the complete text into DNA first, then directly initializes the name stream from the first 64 bits. See uburithm.md for the permanent SplitMix64 calculation. Existing naming rules are fixed; prototype text-seed mappings are not a compatibility promise for the new SHA-512-to-DNA mapping.

The packed naming stream generates the six-letter nomen and six surrounding letters using four dialect-weighted pre-cased chunk tables (Omo, Aka, Ele, Ixi), blended per chunk from a second SplitMix64 pass shaped by exact integer q^4 quarters. Disjoint flags from the initial SplitMix64 output choose extra length/orientation, independently show praenomen and cognomen (1/2 each), and place a visible cognomen before the nomen (1/8). Empty slots remain empty. Visible names contain six, eight, nine, ten or twelve letters across one to three words, and structural rarity odds remain unchanged. See uburithm.md for exact dialect tables, flags, bounded integer recycling, and draw order.

The exact SplitMix64 calculation, alphabets, patterns, contextual restrictions and draw order are specified in uburithm.md. Never depend on Math.random, locale-sensitive case conversion or a mutable imported generator. A reference file or a reference to SplitMix64 alone is not a complete standard.

The 64-bit seed supplies repeated deterministic rolls, rather than assigning DNA bits to every letter decision. Different seeds may generate the same name. Reachability of every theoretical name is not claimed.

## Pair/individual rolls

Mouth corners and eyelids independently use the same structure. Each four-bit roll succeeds only for 15 (1/16). If either pair roll succeeds, use only the pair results: both top positions and/or both bottom positions. Otherwise apply the four individual rolls. Position order is top-left, top-right, bottom-left, bottom-right. Preserve pair versus individual source information. Inactive rolls never shift parsing.

## Mouth geometry and cuts

The normal mouth center is (179.995, 254.0531) in the reference 360×360 viewBox. Positive X is right and positive Y is down. Use the centered cubic below for sizes/displacements.

| Parameter | Value 0 | Value 511 | Value 1023 |
| --- | --- | --- | --- |
| Width | 61.4252 | 151.915 | 250.99 |
| Height | 26.50305 | 53.0061 | 79.50915 |
| X displacement | -12 | 0 | +12 |
| Y displacement | -12 | 0 | +12 |

Active corners cut equal distances along adjacent edges, with distance min(height/3, width/3). The width cap leaves the middle third available for the independent central cuts. A curvature roll of 3 gives a quadratic curve through the original square corner as control point; 0–2 give a straight diagonal. This is 1/4 curved conditional on that corner appearing, independently per corner.

The top lip-notch and horizontal-cut rolls each succeed only for 63, independently (1/64 each, four times rarer than a corner occurrence roll).

- Lip notch: one centered cut with depth `d = min(height/4, width/6)` and half-width d. Straight sides run at exactly 45° from (centerX-d, topY) through (centerX, topY+d) to (centerX+d, topY). The width cap keeps the notch clear of corner cuts even on narrow, tall mouths. Bits 372–373 independently select curvature: 3 means curved (1/4), 0–2 mean straight (3/4), conditional on the notch appearing. The curved variant replaces the two straight sides with a single quadratic between the same endpoints, using the triangular apex (centerX, topY+d) as control point; its endpoint tangents are 45° and its midpoint depth is d/2. Inactive curvature bits remain preserved.
- Horizontal opening: rectangular cut centered in the mouth, height/4 high. Bits 362–371 encode a linear width ratio `0.1 + raw/1023`, spanning 10%–110% of mouth width. Values 921–1023 give a fully open horizontal band. Rendering caps the removed width at the silhouette edges, so oversized cuts cannot add fill outside the mouth. The stored ratio retains the complete 110% endpoint. The width field has no visible effect unless the horizontal-cut occurrence roll succeeds. Its top is 3height/8 below the mouth's top edge, leaving height/8 of material below the deepest lip-notch points. Both variants may occur together.
- Openings reveal the underlying layers; do not paint them with a substitute background color.

## Eyes and eyelids

Solid eye discs have radius 66.05, centered at (120.55, 145.5) and (239.44, 145.5). Iris radius is 30.7126; pupil radius is 17. Iris/pupil share a center and move together. All face layers are clipped to the radius-176 outer circle centered at (180, 180).

Eyelid angle is 30° × centered cubic(raw), spanning -30° to +30°, neutral at 511. Depth is linear: (66.05 - 30.7126) × raw/1023, from a tangent at depth zero to a line tangent to the centered iris at maximum depth. These limits keep a full iris feasible even with both lids at maximum depth.

For angle a and side s (-1 top, +1 bottom), the visible half-plane in eye-local coordinates is:

`(-s sin(a)) x + (s cos(a)) y <= 66.05 - depth`.

Intersect the active half-planes with the solid eye disc. Both eyes normally share top/bottom depths, but their eyelid angles are mirrored: the left eye uses the negated right-eye angle for each lid. A left-eye angle flip negates those default mirrored angles, making them match the right eye; a left-eye depth flip swaps the top/bottom depths, preserving which lids are active. Each flip succeeds only for ten-bit value 1023 (1/1024), independently.

Displacement fields decode through the centered cubic into percentages px, py in [-1, +1]. Left-eye displacement flips negate the respective signed percentage, each only for roll 1023. Neutral zero stays zero. For each eye separately:

1. Let length = hypot(px, py), direction = (px, py)/length. Zero length gives zero displacement.
2. Begin with maximum center travel 35.3374 (eye radius minus iris radius).
3. For each active lid with outward unit normal n and distance d, if n·direction > 0, limit travel to (d - iris radius)/(n·direction).
4. Offset = direction × travel × min(1, length).

This uses the available opening after lids/flips and contains the entire iris (and therefore the smaller pupil), including diagonal extremes. No lids reproduces the previous radial bounds.

## Voice and goal anthem

Bits 534–661 (128 bits) define each ubu's deterministic Web Audio voice synthesizer and two-bar goal anthem:

- **Voice synthesizer (bits 534–549, 16 bits):** 4-bit instrument selector (`0–15`), 6-bit root pitch (`0–63`, mapping to MIDI `36–99` / `C2–D#7`), 4-bit decay (`0–15`, `0.12 + 0.06 × raw` seconds), and 2-bit timbre modulation (`0–3`).
- **Bar A call fanfare (bits 550–597, 48 bits):** 3-bit scale (`0–7`), 3-bit tempo (`0–7`, `84–168` BPM in 12-BPM steps), eight 5-bit notes (`bits 556 + 5i`, high 3 bits scale degree `0–7`, low 2 bits duration: `0` = 16th, `1` = 8th, `2` = quarter, `3` = 8th rest), and 2-bit groove (`0–3`). Trading card staff engraving renders Bar A.
- **Anthem expansion (bits 598–661, 64 bits):**
  - `phraseForm` (bits 598–600, `0–7`): combines Bar A and Bar B (`Call & Response`, `Resolved Answer`, `Rhythmic Rhyme`, `Hook & Turnaround`, `Rising Sequence`, `Octave Chorus`, `Mirror Answer`, `Double Finale`).
  - `answerNotes` (bits 601–640, `8 × 5` bits): Bar B sequence using the same 3-bit degree + 2-bit duration encoding as Bar A.
  - `backingTexture` (bits 641–643, `0–7`): `Warm Strings`, `Rink Organ`, `Chip Arp`, `Brass Section`, `Power Fifths`, `Glassy Choir`, `Electric Comp`, `FM Pluck Grid`.
  - `drumBass` (bits 644–647, `0–15`): selects one of 16 deterministic bassline and percussion kit arrangements (`Beat Pulse` through `Drumless Anthem`).
  - `harmonyProg` (bits 648–650, `0–7`): selects chord-root preference, tonic pedal, or quartal voicing (`Heroic`, `Anthemic`, `Dark Drive`, `Rink Pedal`, `Quartal Synth`, `Blues Turn`, `Modal Float`, `Stepwise Lift`).
  - `leadExpr` (bits 651–653, `0–7`): `Clean`, `Portamento Glide`, `Twin-Lead 3rds`, `Octave Stack`, `Brass Scoop`, `Dotted Echo`, `Held Trill`, `Vibrato Swell`.
  - `acousticStage` (bits 654–656, `0–7`): selects one of 8 deterministic stereo stage impulses (`Studio Room`, `Ice Rink PA`, `Arcade Cab`, `Stadium Hall`, `Gated 80s`, `Jumbotron`, `Shimmer Hall`, `Wide Ping-Pong`).
  - `signatureGate` (bits 657–661, `0–31`): active only for `31` (`1/32`), triggering a pre-downbeat signature intro drop (`Goal Horn`, `Air Siren`, `Crowd Chant`, or `Synth Riser` indexed by `phraseForm & 3`) and displaying a card drop badge. Appearance rarity and gameplay ability remain independent of audio fields.

## Ubuquity

Read the final ten bits (bits 1014–1023) as an unsigned integer, independently of appearance rarity. In Ububall, this determines the starting special meter percentage (grades 1021–1023 = 100% full meter).

| Values | Grade | Label |
| --- | --- | --- |
| 0–299 | C | Blue (#477AE7) |
| 300–599 | B | Green (#42C66B) |
| 600–749 | A | Red (#EE4455) |
| 750–899 | S | Orange (#FF9954) |
| 900–999 | S+ | Orange with pink trim |
| 1000–1020 | U | Pink (#FF7197) |
| 1021–1023 | UBU | Pink with orange trim |

Grade population counts are 300, 300, 150, 150, 100, 21, 3 out of 1024.

## Centered curve

For a ten-bit value v, normalize to a signed t:

- v <= 511: t = (v - 511) / 511.
- v > 511: t = (v - 511) / 512.

Then use c = t * t * t. This is a cheap cubic curve with exact endpoints -1 and +1 and exact zero at 511. The unequal denominators accommodate the neutral code 511 in an even-sized 1024-value range; this is not perfectly symmetric sampling.

For a displacement with range [-D, +D], offset = D * c. For size with minimum a, normal b and maximum d, use b + c * (b - a) for c <= 0, or b + c * (d - b) for c > 0. Thus dimensions concentrate around their normal values without losing endpoints. The curve and numeric ranges are permanent. Use IEEE-754 binary64 for geometry. Conformance checks allow 1e-10 units of floating-point rounding tolerance without changing the specified mapping.

## Verification and scope

Tests cover exact SHA-512 text conversion, all material gate/selector outcomes, all 1024 ratings, pair precedence, corner curvature, independent mouth cuts, eyelid flips, iris containment at extremes, byte preservation and rejection of obsolete beta DNA. Accepted raw-seed uburithm names remain in test/name-vectors.json; text-to-name mappings change because whole-DNA hashing changed.

The .ubu profile, mint storage and signed issuance use the same complete 128-byte DNA. Previous beta and 512-bit files are rejected, never padded or reinterpreted. Existing production state is not automatically migrated or reset by this code change; installation/deployment and mint resets remain separately authorized operations.
