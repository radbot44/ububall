# Special Editions

An **uboid** is a Special Edition character with a custom front or back. A pack can also include Special Edition ubus with ordinary procedural faces. Wrapper art alone does not change a character. Every copy gets its own mint identity, serial and owner, even when two copies have identical DNA.

## Make a release

Sign in with an administrator's Discord account and open **Admin** from Ubu Mint, or visit `/admin`.

1. In **Characters**, enter the name and optional edition size. Blank means unlimited. Upload optional square PNG or WebP artwork for either side. The workbench prepares PNGs up to 1024, 256 and 64 pixels without enlarging smaller originals. A draft saves one character in this browser under your account. Artwork uploads happen when you select the files.
2. Choose a generation mode. Preview the character and check the warnings. **Use as fixed DNA** makes the displayed sample the exact template for every copy. Publishing permanently locks the name, artwork, stat rules and supply.
3. Under **Packs**, select one to five published characters in reveal order. Add an optional square wrapper, claim limit and permission to redeem different codes for this pack. The smallest remaining supply across the lineup and the pack limit determines availability. An edition shared between packs draws from the same supply.
4. Under **Codes & claims**, choose the pack. Generate up to 100 codes at a time or type a custom code. Copy the results before leaving. The history shows code identifiers, usage and claims. Disable a code to block new openings. This leaves existing copies with their owners.

For a one-off gift use an edition size of 1, a single-use code and optionally a recipient Discord ID. For an Easter egg, leave edition size, maximum claims and uses per code blank and enter a memorable code. For an event, set a shared code's use count and expiration. Expiry is entered in local time and checked against the server clock.

Players sign in and choose **Redeem code** on the Mint. Checking a code shows the sealed pack without reserving inventory. Opening it consumes one use, even for five characters. Each code works once per account. Repeat claims, when enabled, require different codes. The normal offer and Bonus Pack allowances remain independent. An unfinished reveal can be continued after a reload. The collection also recovers interrupted certificate signing.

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

`server/editions.js` adds five tables to the existing mint registry. No mint reset is involved. Edition publication does not reserve serials. An opening uses the same global serial sequence as Bonus Packs, starting after reserved batch ranges. The transaction checks the account, code, release and all edition limits, records the claim, writes the issued rows and edition numbers, and increments the counters. The reserved request is `edition:<code UUID>`, scoped to the account. A retry returns the allocated copies, including after exhaustion. The mint stores both signatures together after commit. Account deletion removes claim links, disables and unlinks targeted codes, and preserves historical counts and allocated numbers.

The ordinary [signed .ubu](ubu-file.md) remains byte-compatible. A separate downloadable `.edition.json` proof binds the edition to the verified issuance's mint, id and key. The signed fields in order are `mint, id, key, edition, number, supply, stats, definition, release, name, front, back`. The definition digest covers the immutable serialized character specification. The signature covers the UTF-8 prefix `ubumint:edition\n` followed by that ordered JSON, using the issuance key and Ed25519. The last field is `signature` in padded base64. The reader in `shared/editions.js` takes a previously verified issuance and a trusted key resolver. Neither file grants ownership. Opening a standalone .ubu only provides the underlying character.

Public artwork is served by SHA-256 digest from R2. A side holds a single lowercase hex digest or three dot-separated digests in descending size order. Missing sides use generated visuals. The renderer verifies the bytes and uses the generated appearance if art is unavailable. Replays carry only the name and art references, with no serial, account or certificate. The viewer lets the owner switch to the procedural original and inspect the generated ubunym and DNA appearance rarity.

## Operator configuration

- Set `UBU_ADMIN_IDS` to a comma-separated string of Discord user IDs in the private local `.dev.vars` or the deployed Worker's private settings. An empty or absent list disables administration. The session exposes only the signed-in user's admin flag.
- The Wrangler binding `EDITION_ART` targets `ububall-edition-art`. Local Wrangler uses local storage. Before deployment, provision the production bucket and set the allowlist in the production settings. Keep the bucket and registry together when backing up or migrating the mint. Art is public through the Worker by hash. Do not upload private images.
- `POST /api/admin` handles the catalog, publication, code creation, disabling and paged history. `POST /api/admin/art` accepts normalized PNG uploads. Both require an administrator session and the normal mutation checks. `POST /api/redeem` accepts `code` and boolean `open` from a signed-in Discord account. Attempts are rate limited per account and IP. Codes are trimmed and case-insensitive by default. Sensitive codes compare exact case. Overlapping case-insensitive aliases are rejected. The registry stores mint-scoped hashes, never the plaintext codes.
