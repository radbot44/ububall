# Special Editions

An **uboid** is a Special Edition character with a custom front or back. A pack can also include Special Edition ubus with ordinary procedural faces. Wrapper art alone does not change a character. Every copy gets its own mint identity, serial and owner, even when two copies have identical DNA.

## Make a release

Sign in with an administrator's Discord account and open **Admin** from Ubu Mint, or visit `/admin`.

1. In **Characters**, enter the name and optional edition size. Blank means unlimited. Choose an image your browser can open, such as a JPEG, PNG or WebP, in any aspect ratio. Drag to position it, zoom or rotate. **Fit** shows the whole image with transparent margins. **Fill** covers the frame. Leave **Output size** on Auto or enter a square side length of 1–1024 pixels. Only **Apply & upload** sends the crop to storage, as PNGs up to 1024, 256 and 64 pixels. **Edit crop** uses the original image until you leave the page. A saved draft keeps the uploaded crop, so after reloading, choose the original file again to recover areas outside it.
2. Choose a generation mode. Preview the character and check the warnings. **Use as fixed DNA** makes the displayed sample the exact template for every copy. Publishing permanently locks the name, stat rules and supply. You can update the artwork later.
3. Under **Packs**, select one to five published characters in reveal order. Crop optional wrapper art in the square frame. Choose a claim limit and permission to redeem different codes for this pack. The smallest remaining supply across the lineup and the pack limit determines availability. An edition shared between packs draws from the same supply.
4. Under **Codes & claims**, choose the pack. Generate up to 100 codes at a time or type a custom code. Copy the results before leaving. The history shows code identifiers, usage and claims. Disable a code to block new openings. This leaves existing copies with their owners.

For a one-off gift use an edition size of 1, a single-use code and optionally a recipient Discord ID. For an Easter egg, leave edition size, maximum claims and uses per code blank and enter a memorable code. For an event, set a shared code's use count and expiration. Expiry is entered in local time and checked against the server clock.

Players sign in and choose **Redeem code** on the Mint. Checking a code shows the sealed pack without reserving inventory. Opening it consumes one use, even for five characters. Each code works once per account. Repeat claims, when enabled, require different codes. The normal offer and Bonus Pack allowances remain independent. An unfinished reveal can be continued after a reload. The collection also recovers interrupted certificate signing.

## Expressions and artwork history

In **Characters**, choose a front image and open **Expressions**. Each optional slot holds one still image. Use **Copy image** to reuse an uploaded face. When cropping, **Show front for alignment** draws a faint guide that stays out of the export. **Match front crop** copies the position, zoom, quarter turns and output setting while the original front crop is still available on this page. Select a reaction beside the preview and choose **Play reaction** to see its duration.

The six play slots are Shot, Goal, Assist, Super, Save and Denied. The five impact slots run from lightest to strongest. An empty Assist or Save uses Goal if present. An empty impact uses the nearest filled level, preferring the lighter one on a tie. Other gaps keep the resting face. All use the [normal reaction timing and priority](ububall.md#presentation), rotate with the skater and respect reduced motion. The game prepares 256 px sprites for the roster and shows the resting face if a reaction is unavailable.

Under **Published characters**, choose **Edit art**. The latest images load into the same editor. Use **Load version** to start from an older set. **Publish artwork** creates another version without overwriting any earlier one. Two admins editing the same version cannot overwrite each other. **Back to draft** leaves revision editing and restores the unsaved character you were working on.

An existing edition starts at v1. New copies and existing owners follow the latest version by default when the collection or online roster loads. Open a copy in **Collection** and choose **Pin older** or **Pin newer** to keep a version on that specific copy across devices. **Follow latest** resumes automatic updates. Active matches and saved replays keep their selected artwork. A revision changes no name, DNA, stats, supply, serial or ownership.

## Stat provenance

| Mode | Signed value | Generation |
| --- | --- | --- |
| Random | `random` | The server rolls fresh DNA for each copy. An optional cosmetic template copies only bits 0–373 and 534–661. |
| Themed | `set` | The server draws gameplay fields within inclusive ranges and applies any Ability percentile filter. |
| Fixed | `set` | Each copy keeps the entire selected 128-byte template, including any manual edits. |

Random Stats protects all 15 core stats, four super slots, CPU personality, Ubuquity and reserve bits from template selection. A preview never chooses the gameplay bytes of a Random Stats issue. To keep only an edited appearance, select Random and enable the cosmetic template. Themed and Fixed always get **Set Stats**, even when the selected DNA happens to look ordinary. The workbench warns about sample Ability above the 90th percentile, Ubuquity U or UBU, and four matching super slots. Warnings do not block publication. A preview is one sample, not a bound on future rolls.

Themed draws have a bounded search. Publishing prepares the first copy and refuses an unmatched sample. Rare combinations may need a retry when opening. A failed search rolls back the entire allocation, including every supply counter. Broader ranges make matches easier to find.

For future competitive modes check the registry's edition record for the authenticated owned serial. Require a valid random classification for special copies, including after signing recovery. A missing or invalid proof on an edition issue must not count as a regular random issue. Replays and client models are display data. No competitive restriction is active today.

## Mint and storage

`server/editions.js` adds seven tables to the existing mint registry. No mint reset is involved. Edition publication does not reserve serials. An opening uses the same global serial sequence as Bonus Packs, starting after reserved batch ranges. The transaction checks the account, code, release and all edition limits, records the claim, writes the issued rows and edition numbers, and increments the counters. The reserved request is `edition:<code UUID>`, scoped to the account. A retry returns the allocated copies, including after exhaustion. The mint stores both signatures together after commit. Account deletion removes artwork pins and claim links, disables and unlinks targeted codes, and preserves historical counts and allocated numbers.

The ordinary [signed .ubu](ubu-file.md) remains byte-compatible. A separate downloadable `.edition.json` proof binds the edition to the verified issuance's mint, id and key. The signed fields in order are `mint, id, key, edition, number, supply, stats, definition, release, name, front, back`. The definition digest covers the immutable serialized character specification. The signature covers the UTF-8 prefix `ubumint:edition\n` followed by that ordered JSON, using the issuance key and Ed25519. The last field is `signature` in padded base64. The reader in `shared/editions.js` takes a previously verified issuance and a trusted key resolver. Neither file grants ownership. Opening a standalone .ubu only provides the underlying character.

The edition certificate always retains the original front and back. The registry stores signed artwork versions in `edition_art` and each owner's optional per-copy choice in `edition_pins`. A v1 without expressions uses the original certificate alone. Other versions use the mint signing key over the UTF-8 prefix `ubumint:artwork-v1\n` and the ordered JSON fields `mint, edition, definition, key, version, front, back`, followed by optional `expressions`. The signed record ends with a base64 signature. The client verifies this against the trusted mint keys and the original verified edition before applying visual fields. `POST /api/edition-art` accepts an owned serial and a version number or null to follow the latest. The admin actions `artwork` and `revise` read and append versions.

Public artwork is served by SHA-256 digest from R2. A side holds a single lowercase hex digest or three dot-separated digests in descending size order. Missing sides use generated visuals. The renderer verifies the bytes and uses the generated appearance if art is unavailable. Replays carry only the name and art references, with no serial, account or certificate. The viewer lets the owner switch to the procedural original and inspect the generated ubunym and DNA appearance rarity.

## Operator configuration

- Set `UBU_ADMIN_IDS` to a comma-separated string of Discord user IDs in the private local `.dev.vars` or the deployed Worker's private settings. An empty or absent list disables administration. The session exposes only the signed-in user's admin flag.
- The Wrangler binding `EDITION_ART` targets `ububall-edition-art`. Local Wrangler uses local storage. Before deployment, provision the production bucket and set the allowlist in the production settings. Keep the bucket and registry together when backing up or migrating the mint. Art is public through the Worker by hash. Do not upload private images.
- `POST /api/admin` handles the catalog, publication, code creation, disabling and paged history. `POST /api/admin/art` accepts normalized PNG uploads. Both require an administrator session and the normal mutation checks. `POST /api/redeem` accepts `code` and boolean `open` from a signed-in Discord account. Attempts are rate limited per account and IP. Codes are trimmed and case-insensitive by default. Sensitive codes compare exact case. Overlapping case-insensitive aliases are rejected. The registry stores mint-scoped hashes, never the plaintext codes.
