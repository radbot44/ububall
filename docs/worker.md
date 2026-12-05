# Cloudflare application

One Worker serves the website and API. Its `MintRegistry` Durable Object stores the mint inventory and issuance records in SQLite. No separate database service, frontend framework or runtime package is required. Wrangler is a pinned development dependency for bundling and testing the actual Workers runtime.

The application can run locally or deployed to Cloudflare Workers. Transfers/trading, public ownership proofs and key revocation remain separate work.

## Local use

```powershell
npm ci
npm test
npm run test:worker
npm run dev
```

Open http://127.0.0.1:8790/ to play Ububall. Ubu Mint is at `/mint` and the collection at `/collection`, accepting custom .ubu files without configuration. The designer is at /demo.html and uses the same `ubu-render.js`; its DNA and rendering rules are unchanged. The original localhost designer can still run separately.

`scripts/prepare-assets.cjs` copies only the explicit frontend files (and compiles `TERMS_OF_SERVICE.md` and `PRIVACY_POLICY.md` into `terms.html` and `privacy.html`) to ignored `dist/public/`. It refuses unexpected output files. Never change the assets directory to the repository root. Rerun `npm run dev` after changing frontend files to refresh the copied assets. API source changes are watched by Wrangler.

To configure local login/minting, copy `.dev.vars.example` to ignored `.dev.vars` and replace its placeholders. Register the exact `/auth/callback` URL for the configured origin in your Discord application. The default origin is http://127.0.0.1:8790; local secure-cookie handling depends on browser localhost support. Use HTTPS for the deployed site.

| Setting | Meaning |
| --- | --- |
| ORIGIN | Canonical website origin, no trailing slash or path; HTTPS except loopback development |
| LEGACY_ORIGIN | Optional second, exact HTTPS origin for an existing deployment address; login and same-origin requests still work there |
| DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET | Discord OAuth application credentials |
| SESSION_SECRET | Canonical unpadded base64url of 32 random bytes; used for session HMAC, separate from mint signing |
| MINT_ID | Permanent canonical base64url of 16 random bytes; keep it stable |
| RETIRED_MINT_IDS | Optional comma-separated list of retired `MINT_ID` values recorded automatically by `-ResetMint` (up to 32) so account deletion scrubs retired registries |
| MINT_KEY_ID | Active signing-key ID |
| MINT_PUBLIC_KEYS | JSON object mapping retained signing-key IDs to Ed25519 public JWK `x` values |
| MINT_PRIVATE_KEYS | Secret JSON object mapping signing-key IDs to their private Ed25519 JWKs |
| BATCH_SIZE | Default 1000; changes affect subsequent batches |
| LOG_SQL_READS | Optional `1` logs mint SQL query shapes that read at least 100 rows; bound values are never logged |
| LIFETIME_MINT_LIMIT | Configurable lifetime regular pack limit per Discord account (each pack contains 5 ubus; excludes starter packs); defaults to 0, so new issuance is closed |

Secret values belong in ignored local configuration or Cloudflare secrets, never frontend assets, Git or public vars. The example is placeholders only. Tests create ephemeral credentials in memory; there is no automatic production key generation or test-login bypass in the application.

## Moving the web address without moving the mint

1. In Cloudflare, use the **same production Worker**. Activate the new domain in that account, then add it under **Workers & Pages → Worker → Settings → Domains & Routes → Add → Custom Domain**. Cloudflare creates DNS and the certificate; keep the old domain attached. Do not create another Worker.
2. In the same Discord application under **OAuth2 → Redirects**, add `https://ububall.com/auth/callback` and keep the old callback. Do not change the Activity URL mapping during the web cutover; existing Android builds and the Activity may still use the old hostname.
3. Back up the saved production settings privately. In its `vars`, set `ORIGIN` to `https://ububall.com` and `LEGACY_ORIGIN` to `https://ububall.tch.one`. Add `{"pattern":"ububall.com","custom_domain":true}` to the saved `routes` array if it is not present. Keep existing routes, Worker name, Durable Object bindings, mint identity and keys, and session secret. Run the normal deployment, not `-Setup` or `-ResetMint`.
4. Compare both hosts' `/api/config` mint ID and public keys with their pre-deploy values. Open the game and test Discord sign-in, a guest match, and a match invite. The new hostname starts a new browser session and has separate local storage, so local settings and local-only replays do not follow automatically. Signed-in collections and account teams continue to use the same registry.

## Requests and ownership

- `GET /api/config` returns configured mint identity/public keys, login availability and the lifetime limit. This is the site's explicit public trust configuration, never a key URL chosen by an imported certificate. If mint configuration is absent, custom viewing remains available.
- `GET /auth/discord` starts Discord's authorization-code flow with the `identify` scope. `GET /auth/callback` verifies a signed, ten-minute state cookie before exchanging a code and fetching the authenticated Discord ID. No Discord credentials or OAuth tokens reach the frontend or registry.
- A signed HttpOnly/Secure/SameSite=Lax cookie (or signed mobile `Bearer` token) carries the authenticated owner and CSRF token. Discord logins last indefinitely (with a rolling 400-day browser `Max-Age` on web), while guest sessions expire after seven days. `GET /api/session` returns only that session's owner and CSRF token (and refreshes active Discord login cookies). `POST /api/session/refresh` updates the session's Discord profile name without requiring re-authentication. `POST /api/logout` clears its cookie. Sessions are stateless: clearing a browser cookie does not revoke a stolen copy; replacing SESSION_SECRET invalidates all sessions.
- `POST /api/packs` accepts exactly `{ "request": "<16–128 character request ID>" }` and returns a stable offer of three packs, its canonical request ID and expiry. Each pack exposes only its pack-level `charge` count (`0`–`5` top-decile Ability ubus) alongside five background/accent color hints and texture-presence flags. The offer lasts 60 minutes without consuming allowance; changing request IDs does not reroll an active offer. If that request was already allocated, the response instead reports `completed: true` for recovery.
- `POST /api/mint` accepts `{ "request": "<canonical offer request ID>", "choice": "<opaque choice token>" }`. It atomically allocates the selected pack and releases the other two. Request-only bodies can recover already allocated packs, including pre-upgrade requests, but cannot create new allocations. Both endpoints derive the owner from the session, require origin/CSRF authorization and enforce the configured lifetime limit in the transaction. Caller-selected DNA/owner fields and unknown fields are rejected; bodies are limited to 512 bytes. Expired or mismatched choices return 409; exhausted allowance returns 403.
- The lifetime allowance counts regular pack allocations (distinct requests excluding starter packs), including allocations whose signing is pending. A transactionally maintained account counter replaces repeated full-history counts; existing owners are backfilled once using an atomic migration marker. Each regular pack contains 5 ubus. Retries return the existing allocation even after the limit is reduced. Starter packs (signup and daily) are exempt and do not count against this limit. Future transfers must preserve original issuance ownership and count, storing current ownership separately; receiving or giving away an ubu must not reset the mint allowance.
- `GET /api/starter` returns `{ "signup", "daily", "seconds" }`: which [starter packs](mint.md#starter-packs) the account may open and the seconds until the next UTC day. `POST /api/starter` accepts `{ "kind": "signup"|"daily" }` and returns that pack's `{ "certificates" }`, idempotently. `POST /api/packs` answers 409 until today's daily pack is opened.
- `GET /api/ubus?after=<12-digit serial>` returns only the authenticated owner's issued collection, **200 ubus per page**, newest first (`issued_at` then serial, descending) with pending certificates last. Indexed keyset pagination avoids scanning preceding pages on each request. The `next` cursor is the final serial on the returned page; omit `after` for the first page. A `sort` parameter from older sites is ignored. The site (`web/ubu-list.js`) reads every page once, verifies each certificate, then searches, filters and sorts the whole collection in the browser, by mint date, favorites, rarity, Ubuquity, serial, name or any of the 15 stats, for both Collection and the team picker. Newly revealed ubus join the list in place. For quick lineup freshness checks without refetching the full collection, `GET /api/ubus?serials=<s1>,<s2>,<s3>` accepts exactly three distinct 12-digit serials (cannot be combined with `after`) and returns `{ "ubus": [{ "serial", "certificate" }, ...], "complete": true|false }` for only the signed ubus owned by the authenticated session, omitting missing, pending or unowned serials without disclosing why. There is no public endpoint exposing Discord IDs or unallocated DNA. No transfer code exists, so issuance owners are also the current owners at this stage.
- `GET /api/teams` returns the account's saved ububall teams as `{ "teams": [{ "name", "slots" }], "last" }`; `POST /api/teams` replaces that whole document (at most 30 teams, names 1–40 characters, 8 KiB body). Each `slots` list holds exactly three different `{ "serial", "super" }` entries in kickoff order (Back, Top, Bottom), with `super` 0–7 or null for the ubu's default; `last` is the team played most recently, or null. Every serial must be a signed ubu the account owns. Guests have no saved teams. The document lives in the mint registry's `saved_teams` table, created automatically on first access.
- `POST /api/favorites` accepts `{ "serial": "000000000001", "favorite": true|false }` for idempotent, owner-checked changes. For one-time migration of legacy browser favorites, it also accepts `{ "serials": ["000000000001", ...] }` with at most 50 serials per request. Both require session, origin and CSRF authorization; unknown/unowned serials cannot be favorited through an account. Favorites persist in the mint registry and are included as booleans with each collection page. The browser imports its old `ubumint:favorites` list after login, in bounded chunks, and only removes it locally after a successful import. On another device, favorites follow the signed-in account.
- `POST /api/account/delete` requires an authenticated Discord session with valid `Origin` and `X-Ubu-CSRF` headers. It atomically deletes the account's `saved_teams`, `pack_offers`, `pack_choices`, `pack_selections` and `mint_account_counts`, permanently dissociates the Discord ID from any `issued` rows (`owner = 'deleted:' || id`, preserving non-identifying serial continuity) across the active `MintRegistry` and any `RETIRED_MINT_IDS`, clears active `UbuballQueue` lobby/queue state, and clears the session cookie.
- A certificate opened locally proves issuance only. The site verifies against its configured public keys before showing verified status; no signed import falls back to custom. Download preserves the original certificate. The browser retains an unfinished mint request ID per mint/account to permit safe retries.

All API/session responses are uncached. Production authentication still needs a live Discord end-to-end check after credentials and the final origin are configured; tests mock Discord responses and never contact real accounts.

## Batch scheduling

The first authorized offer attempt schedules preparation if fewer than three complete packs remain. The Worker keeps a batch buffer ready ahead of time, preparing the next batch whenever available packs drop to or below one batch so a fresh batch is always waiting in advance. Pack choices prioritize the oldest active batch first, seamlessly spilling over into the next batch when the oldest has fewer than three unreserved packs remaining. Requests receive 503 plus Retry-After while an initial batch is preparing. Each alarm prepares at most 100 ubus and schedules recovery before doing the work. Preparation resumes across restarts; new inventory becomes available only as a whole batch, appended to any leftover packs. Reserved contents remain stable through inventory slot changes. If the inventory is held by other active offers, requests report temporary unavailability until selection or expiry releases packs. The visitor can retry using the same request ID.

Ubu Mint shows the daily pack first, or a countdown to the next one, and a dot marks the Ubu Mint tab and home button while it waits. An unopened signup pack replaces the team on the home screen. Once the daily pack is opened, the website deals three packs automatically, with no request button. Each pack's wrapper is independently random (cellophane, foil, blob, gumball capsule, egg, gift box, fortune cookie or wax-sealed envelope; the egg is cracked open with three taps), derived from its choice token so it stays the same while the offer lasts; each is colored from the background colors of its actual five ubus. Texture presence is integrated into each design when a special finish is in the pack: a pearlescent heat-sealed seam in cellophane, an impressed seal in foil, and embedded pearly flecks throughout the blob. Charged Packs (`charge` `1`–`5`, counting top-decile Ability ubus at `percentile >= 90`) leak five escalating stages of Volt (`#0066FF`) energy through each wrapper's seams/cracks alongside electric particles and Volt-tinted stage spotlights, stacking with special-finish cues without disclosing which quintile slot holds them. Accessible descriptions identify the hinted background colors, special finish presence, and charge stage. Selection expands the chosen animation before the existing signed-card reveal. Local storage retains the request and any interrupted selection; the server remains authoritative across refreshes, tabs and devices. Collection browsing remains available while considering an offer.

The choice-system upgrade adds an inventory `batch` column and reservation/selection tables automatically on Durable Object initialization, without modifying existing DNA, serials, certificates or keys. No mint reset or production configuration change is required. **Rollback:** older source with positional inventory inserts cannot run against the added column; deploy a forward fix rather than unmodified older code. See [mint.md](mint.md) for expiry, atomicity and recovery rules. Deployment remains an explicit operator action.

Signing and persistent retry recovery use the existing [mint service](mint.md). Worker key import selects explicit Ed25519 curve/key material to avoid Node/workerd differences in optional JWK algorithm labels. Old signing keys must remain available until pending allocations using them are signed; retain old public keys to verify old certificates. A complete rotation/revocation policy is not implemented.

## Automatic collection schema upgrade

An updated Worker adds `favorite INTEGER NOT NULL DEFAULT 0` to the existing `issued` table on the **first Durable Object access**, with the `issued_recent_sort` index the collection endpoint pages by. Existing issuance rows, serials, owner records, signatures, mint identity, keys and inventory are left unchanged. A transaction-scoped `PRAGMA table_info` check makes the ALTER operations idempotent across restarts and normal deployments. **Do not run `-ResetMint` or create a new mint identity.**

Browser-side collection sorting handles ordering in the client. The initialization drops obsolete server sort indexes, the `issued.rarity_bits` column and the `rarity_revision` table, if present. No data is lost: rarity is recomputed from DNA wherever it is shown. Pack assembly scores inventory separately and is unaffected. **Rollback note:** older source inserts `rarity_bits`, so after this migration it cannot issue packs; roll forward with a fix instead.

To deploy, run `.\install.ps1 -DryRun` to run the test suites before upload. Then run `.\install.ps1` to install and deploy with your existing `%LOCALAPPDATA%\ubumint\settings.json`; first access performs the migration without an operator-run SQL script. Preserve backups of production settings and registry state before changing production code. **Rollback note:** the pre-upgrade source uses positional inserts into `issued`, so simply redeploying an older version after new columns exist would break new mint issuance. Roll forward with a fix rather than deploying unmodified old code; never reset the mint to undo this update.

## First setup and updates

On Windows, use PowerShell with Node 22.13+ and Git installed. From the repository root, run:

```powershell
.\install.ps1                 # install current local source, test, deploy
.\install.ps1 -DryRun         # same checks, no Cloudflare upload
.\install.ps1 -InstallOnly    # copy code only
```

To deploy while developing, leave `npm run dev` running in the source checkout and run `.\install.ps1` from a second terminal there. The installer tests and deploys from the separate deployment copy, which has its own dependencies and built assets. Direct `deploy.ps1` reinstalls dependencies in the directory it runs from, so it requires Wrangler to be idle in that directory.

The source checkout is authoritative, including current tracked working edits. You can also run `.\install.ps1` from `ubumint-cloudflare`: it forwards to the recorded source checkout (or sibling `ububall` / `ubumint` for unmanifested or renamed installations), retaining all switches. This does not pull GitHub or push anything. Update your source checkout first when you want newer code. The installed folder is a deployment copy: do not use `git pull` or stash there. Existing separate code edits stop installation before copying; changes already identical to source are accepted. Replaced files are backed up outside the checkout. Runtime state and ignored files stay in place. The old installation's `.\update.ps1` now invokes this installer; `.\deploy.ps1` tests and redeploys the already installed code without copying updates.

Install and deploy stop before touching the installation when another Wrangler command is using it. Let an existing deployment finish, or close its local dev terminal, before retrying; this avoids Windows executable locks during dependency installation.

On the first run, existing `wrangler.local.jsonc` (or `wrangler.deploy.jsonc`) and `.dev.vars` are recovered into `%LOCALAPPDATA%\ubumint\settings.json`. Production config takes precedence over local development values; missing values and existing secrets come from `.dev.vars`. Recovery validates the matching public/private signing keys. It never generates a replacement mint identity. If credentials were lost everywhere, restore a backup; recovery cannot retrieve deleted secret values from Cloudflare.

**Back up the entire `%LOCALAPPDATA%\ubumint` folder separately.** It contains permanent mint identity, private signing keys, Discord credentials, session secret, deployment settings and automatic backups. Access is restricted to your Windows account and SYSTEM. It survives deleting or recloning either checkout. Keep it private. Edit `settings.json` to change production settings; `vars` contains public settings and `secrets` contains private settings. Saved secrets are uploaded with the code in the same deployment, so missing Worker secrets are restored without rotating keys. Existing unrelated dashboard variables are preserved by `keep_vars`; explicitly saved values take precedence. `wrangler.deploy.jsonc` is generated and ignored. `wrangler.jsonc` stays a generic development template and is never your production settings file.

For a **brand-new mint only**, register a Discord application and its exact HTTPS `/auth/callback` URL, choose your Worker name and final HTTPS origin, then run:

```powershell
.\install.ps1 -Setup
```

Setup prompts for the Worker name, origin and Discord credentials (the secret is hidden). It creates a fresh permanent mint ID, Ed25519 signing key and session secret only when no saved settings exist. Wrangler opens Cloudflare login when needed in an interactive terminal; if authentication fails, run `node node_modules/wrangler/bin/wrangler.js login` from the installation and rerun `deploy.ps1` without Setup. Setup uses workers.dev when the origin ends in `.workers.dev`; otherwise it configures that hostname as a Cloudflare custom domain and disables workers.dev. The custom domain must belong to a zone in your Cloudflare account. The lifetime mint limit starts at **0**; change `vars.LIFETIME_MINT_LIMIT` in saved settings and redeploy when ready to open issuance. Setup refuses to replace existing saved settings. For an existing mint, restore its saved settings instead of running Setup.

`deploy.ps1` stops on dependency, validation, test or upload failures. Both suites use dot output by default; for detailed failures, run the failing file with `node --test --test-reporter=spec <file>`. A successful upload is followed by a public `/api/config` check for login configuration and the saved mint ID. If local DNS cannot resolve the domain, it warns that the upload succeeded and public verification is pending; deleting and recreating a Worker can leave cached missing-domain responses. Run `ipconfig /flushdns`, restart the browser and allow the DNS resolver to refresh. Do not repeat Setup. Other public verification failures remain errors even if Cloudflare accepted the upload. No script deletes production Durable Object storage or migrates local test state into production.

## Fresh mint reset

To keep the installation, domain, Discord credentials, batch size and allowance but start a new mint, run `.\deploy.ps1 -ResetMint` from the deployment folder. To install current source updates and reset in one step, run `.\install.ps1 -ResetMint` from the source repository instead. Reset is an explicit operation, never part of a normal update. It cannot be combined with Setup, DryRun or InstallOnly.

Dependencies and both test suites must pass before reset changes settings. Reset then backs up the previous settings under `%LOCALAPPDATA%\ubumint\backups\reset-*`, appends the retiring `MINT_ID` to `vars.RETIRED_MINT_IDS` (up to 32), generates a new mint ID, signing keys and session secret, and deploys. The different mint ID selects a fresh Durable Object registry: empty collections, unused lifetime allowances and serial allocation starting at 1. Previous sessions expire and previous certificates are no longer trusted by the new mint. This preserves permanent serial uniqueness within each mint identity. The old Cloudflare database is retained separately, not physically deleted, and `POST /api/account/delete` scrubs user Discord IDs across both the active registry and `RETIRED_MINT_IDS`; saved settings backups are not database backups.

If upload or verification fails after reset is prepared, rerun `deploy.ps1` **without** `-ResetMint` to deploy the already generated identity. Do not reset repeatedly to retry an upload. Normal deployments retain the current identity and data.

## Verification

`npm test` covers the 1024-bit DNA schema, files, mint transactions, lifetime limits and OAuth/session checks. `npm run test:worker` uses Wrangler's local test harness with isolated storage and ephemeral keys. It verifies frontend asset boundaries, private API access, CSRF/body validation, public-key-only configuration, signed issuance, concurrent retries, lifetime-limit rejection, collection isolation, real alarm-driven batch rollover and unfinished preparation recovery after object eviction. Browser checks cover custom import and the shared renderer/designer.

`wrangler.jsonc` has no account, domain route or production identity, disables workers.dev/preview URLs, and preserves dashboard variables. Production deployments use the generated config described above. Deployment requires explicit operator action; running tests never deploys.

Official references: [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/), [Durable Object SQLite](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [alarms](https://developers.cloudflare.com/durable-objects/api/alarms/), [Discord OAuth2](https://docs.discord.com/developers/topics/oauth2).
