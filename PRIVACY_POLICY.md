# Privacy Policy

**Effective Date:** December 4, 2026  
**Last Updated:** December 5, 2026

This Privacy Policy explains what information **Ububall** (including the 3v3 physics hockey game, **Ubu Mint**, Collection, online lobbies/matches, and companion tools across `ububall.com`, `ububall.tch.one`, the embedded **Discord Activity** at `*.discordsays.com`, and the **Android application** `one.tch.ububall`, collectively the "**Service**", operated by `@radbot44`) collects, how we use, store, retain, and share it, and how you can control or delete your data.

### Summary at a Glance

- **Minimal Discord Scope:** We request **only** Discord's basic `identify` permission (and Activity instance participation when launched inside Discord). We **never** access your email address, password, private messages, server chat history, voice audio, friend list, or payment details through Discord.
- **No Tracking or Data Sales:** We run **zero** third-party advertising networks, behavioral analytics trackers, or data brokers. We **never** sell or rent personal information or Discord API Data.
- **Instant Self-Service Deletion & Short-Lived Match Storage:** Signed-in players can delete their server account data immediately at any time from **Account → Delete account** inside Ububall. Live online match rooms automatically wipe their entire server state **24 hours** after creation, and local CPU games stay on your device unless you choose to export and share them.

---

## 1. Information We Collect

Depending on whether you launch Ububall inside a Discord Activity, sign in with Discord on web/Android, or play as a guest, we process the following categories of information:

| Category | Exact Data Elements | When & How Collected |
| --- | --- | --- |
| **Discord Account Data ("API Data")** | Discord User ID (snowflake), display name (`global_name` or `username`, up to 32 characters), and avatar hash (`user.avatar`) | When you sign in via Discord OAuth2 (`identify` scope), launch the Discord Activity, or refresh your session profile |
| **Discord Activity Instance Data ("API Data")** | Activity `instance_id` and connected participant Discord User IDs in that instance | When you launch and remain in a Discord Activity (via the Discord Embedded App SDK and server-side Activity instance membership checks) |
| **Guest Session Identifier** | Random pseudonymous ID (`g_<random>`) | When you play online as a guest on web or Android without signing in (linked to your Discord session only if you sign in during an active match) |
| **Ubu Mint & Collection Data** | Issued 12-digit ubu serial numbers, 1024-bit DNA, Ed25519 `.ubu` certificates, issuance timestamps, starter/daily claim status, regular-pack counts, temporary pack request/choice tokens, `favorite` flags, and up to 30 named 3-ubu saved teams | When signed-in Discord users claim starter/daily packs, open regular packs, favorite ubus, or save lineups |
| **Online Match, Lobby & Queue State** | Match rules, turn number, private move drafts (hidden until turn resolution), 30 Hz resolved replay frames, scores, connection/pause timers, lobby readiness status, 30-second challenges, and optional spectator keys | When you join an Activity lobby, enter matchmaking, play an online match, or enable/share spectating |
| **Technical, Anti-Abuse & Update Metadata** | Request IP address (`CF-Connecting-IP`), HTTP `Origin` header, CSRF/session tokens, and (on sideloaded Android APK builds only) periodic HTTPS requests for `/mobile-manifest.json` | Processed transiently on API/WebSocket/asset requests for edge routing, request authenticity, 60-second in-memory rate limiting, and signed app bundle checks |
| **On-Device Preferences & Replays** | Audio/music volume, aiming/layout/haptic preferences, collection sort/filter state, interrupted pack-recovery keys, first-party session cookies/tokens, OTA bundle metadata (`UbuballOta` on sideloaded Android builds), and local match replays (IndexedDB `ububall`, latest 25 plus pinned) | Stored locally in your browser or Android app storage; local CPU games and device replays are never uploaded to our servers, and Android Auto Backup rules exclude WebView session and storage directories |

### What We Do Not Collect

- **No Discord Credentials or Persistent OAuth Tokens:** On standalone web and Android login, your OAuth2 authorization code is exchanged server-side to read `/users/@me` once and the access token is immediately discarded—neither OAuth tokens nor refresh tokens are stored in our database. Inside a Discord Activity, the short-lived access token is returned once to complete Discord's client `authenticate` handshake, and any refresh token is immediately discarded.
- **No Sensitive Personal Data:** We do not request or collect real names, phone numbers, precise geolocation, payment card information, government IDs, or biometric data (if you email `support@ububall.com` for support or a privacy request, we use your email message solely to verify and respond to that request).

---

## 2. Cookies and Local Device Storage

We use **strictly necessary** first-party cookies and local storage to operate the game and secure sessions. We do **not** use advertising, cross-site tracking, or third-party analytics cookies.

- **`__Host-ubu-session`** (`HttpOnly; Secure; SameSite=Lax`): Signed session cookie for standalone web users with a rolling **400-day** browser `Max-Age` (stores your Discord User ID, display name, and CSRF token—or a 7-day pseudonymous guest ID).
- **`__Host-ubu-oauth`** (`HttpOnly; Secure; SameSite=Lax`): Short-lived (`10-minute`) state cookie used solely to prevent OAuth2 login CSRF attacks, cleared immediately when sign-in completes.
- **`__Secure-ubu-activity`** (`HttpOnly; Secure; SameSite=None; Partitioned`): Partitioned CHIPS cookie scoped strictly to `*.discordsays.com` (`24-hour` lifetime) to authenticate requests inside Discord's embedded Activity iframe.
- **Android Local Storage (`localStorage` & `SharedPreferences`):** Stores a signed `Bearer` session token (`ububall:mobile-token`, persistent until sign-out/app-clear for Discord sign-ins or 7-day expiration for guests), temporary RFC 7636 PKCE login verifier (`10-minute` lifetime during sign-in), haptic/origin settings, and (on sideloaded APK builds only) signed OTA bundle state (`UbuballOta`). Android cloud backup and device-transfer rules exclude WebView storage and OTA metadata so session tokens are not backed up externally.
- **Browser `localStorage`, `sessionStorage`, and `IndexedDB`:** Stores sound/aiming/UI preferences, active queue tab state, pending pack-offer recovery IDs, and local match replays on your device.

---

## 3. How We Use Information (and Legal Bases)

We process the information above solely to provide, maintain, and secure Ububall:

1. **Providing Gameplay, Lobbies, and Ubu Mint (Performance of a Service / Contract):**
   - Authenticating your Discord identity or Activity seat;
   - Issuing cryptographic `.ubu` starter, daily, and regular packs, enforcing per-account allowances, and syncing your owned collection, favorites, and saved teams across devices; and
   - Pairing players in queues or direct challenges, verifying owned ubu lineups, resolving simultaneous turns, and supporting reconnection and opt-in spectating.
2. **Security, Fair Play, and Abuse Prevention (Legitimate Interests):**
   - Verifying HMAC-SHA256 session signatures and expirations, `Origin` headers, CSRF tokens, and Discord Activity membership so unauthorized callers cannot impersonate players or view private move drafts;
   - Delivering ECDSA-signed web bundle updates on sideloaded Android builds; and
   - Enforcing ephemeral 60-second in-memory rate limits (capping guest session and match creation bursts per minute without persisting IP addresses to database tables).
3. **Legal Compliance:** Fulfilling user data access, deletion, or appeal requests and complying with applicable legal obligations.

Consistent with **Discord's Developer Terms of Service (Section 5)** and **Discord Developer Policy**, we never use Discord API Data to contact users outside Discord unsolicited, target advertisements, build marketing profiles, or train external machine-learning models.

---

## 4. How Information Is Shared and Displayed

We do **not** sell, rent, or disclose your personal data or Discord API Data to data brokers, advertisers, or unrelated third parties. Information is shared only in the following limited contexts:

1. **Other Players and Spectators in Your Lobby or Match:**
   - **Discord Activity Lobbies:** Other participants connected to the same Discord Activity instance see your Discord display name, Discord avatar (or initials), lobby status (`Ready`, `Not ready`, `Balling`, or `Spectating`), and paired opponent card.
   - **Online Matches:** Your opponent sees your Discord display name (if signed in) and, once a match kicks off, your fielded ubu characters and selected supers (opponent ubu serial numbers, saved team names, and unlocked move drafts are never sent to opponents).
   - **Spectators:** Within a Discord Activity, spectating is enabled by default for members of that same Activity instance unless either player disables **Allow spectators** in the pause menu. Outside an Activity, spectators can watch only if a player explicitly generates and shares a watch link, and either player can revoke spectating at any time.
   - **Exported Replays and Videos:** If you or your opponent export a match replay (`.ububall`), PNG card, or MP4 video and share it externally, recorded match display names are included unless the exporter enables the privacy option to hide player names.
2. **Infrastructure and Platform Providers:**
   - **Cloudflare, Inc.:** Hosts our Worker application, static assets, WebSocket routing, and SQLite-backed Durable Objects (`MintRegistry`, `UbuballMatch`, and `UbuballQueue`) as our infrastructure service provider (`cloudflare.com/privacypolicy`).
   - **Discord Inc.:** Handles Discord OAuth2 authorization, user/instance verification APIs, Embedded App SDK communication, and direct browser delivery of custom user avatar images (`cdn.discordapp.com`) inside Discord Activity lobbies under Discord's own policies (`discord.com/privacy`).
3. **Legal Requirements and Safety:** We may disclose information if strictly required to do so by applicable law or valid legal process, or to investigate and address unauthorized access or security incidents.

---

## 5. Data Retention Schedule

We keep data only as long as needed for the specific function it serves:

| Data Record | Retention Period |
| --- | --- |
| OAuth2 login state cookie (`__Host-ubu-oauth`) & Android PKCE verifier | **10 minutes** (cleared immediately upon callback) |
| WebSocket match ticket / Android PKCE handoff ticket | **30 to 60 seconds** |
| Rate-limit counters (`CF-Connecting-IP` / owner keys) | **60 seconds in memory** (ephemeral; never written to SQLite storage) |
| Queue waiting presence & direct lobby challenges | **20 to 30 seconds** (match assignments: **2 minutes**) |
| Unselected Ubu Mint pack offers (`pack_offers` / `pack_choices`) | **60 minutes** |
| Discord Activity session cookie (`__Secure-ubu-activity`) | **24 hours** |
| Server match rooms (`UbuballMatch`) & Activity match pointers | **24 hours** (entire match Durable Object storage is automatically wiped via `deleteAll()`) |
| Guest session (`__Host-ubu-session` web cookie or Android `ububall:mobile-token`) | **7 days** |
| Signed-in web session cookie (`__Host-ubu-session`) | Rolling browser `Max-Age` up to **400 days**, or until you click **Sign out** / clear browser cookies (invalidated globally if `SESSION_SECRET` rotates) |
| Signed-in Android token (`ububall:mobile-token`) | Stored locally on device (excluded from OS cloud backups) until you click **Sign out**, delete your account, clear app data, uninstall, or `SESSION_SECRET` rotates |
| Ubu Mint account records (`MintRegistry`: Discord User ID, issued ubus/certificates, pack counts, favorites, saved teams) | Retained while your collection remains active until you delete your account (if an operator mint reset deploys a fresh registry, retired registries are taken out of live service and are also scrubbed of your Discord User ID whenever you delete your account) |
| Support / privacy email correspondence (`support@ububall.com`) | Up to **12 months** after resolution to document compliance with your request, unless earlier deletion is requested and permitted by law |
| Local device preferences & `IndexedDB` replays | Stored on your device until you delete replays, clear browser/app site data, or uninstall the Android app |

---

## 6. Data Security

We protect data in transit and at rest using HTTPS/WSS encryption, `HttpOnly` and `Secure` cookie attributes (`__Host-` and partitioned `__Secure-` prefixes), HMAC-SHA256 stateless session sealing with cryptographic expirations, Ed25519 cryptographic signing for mint certificates, ECDSA P-256 signature verification for sideloaded Android bundle updates, strict `Origin` and `X-Ubu-CSRF` validation on state-changing requests, isolated Cloudflare Durable Object SQLite storage with parameterized queries, and immediate disposal of Discord OAuth tokens.

No internet service can guarantee absolute security. If we become aware of unauthorized access to Discord API Data, we will notify Discord and affected users as required by applicable law and Section 5 of the Discord Developer Terms of Service.

---

## 7. Your Privacy Rights and How to Delete Your Data

### Instant Self-Service Controls (In-App and Web)

- **Delete Your Account Immediately:** Sign in on `ububall.com` (or `ububall.tch.one`), inside the Discord Activity, or in the Android app, open **Account** (the top-right profile button), and select **Delete account**. Confirming deletion **immediately**:
  1. Deletes your `saved_teams`, active `pack_offers` / `pack_choices` / `pack_selections`, and `mint_account_counts`;
  2. Clears any active matchmaking queue, challenge, or Activity lobby presence (`UbuballQueue`);
  3. Permanently replaces your Discord User ID and pack-request metadata on any issued ubu rows (`owner = 'deleted:<id>'`, `request = 'deleted:<id>'`, `favorite = 0`) across both the active `MintRegistry` and any retired registries—preserving non-identifying serial sequence integrity (since `.ubu` certificates never contain Discord User IDs) while ensuring **zero** server records remain linked to your Discord account; and
  4. Clears your active session cookie or mobile token.
- **Sign Out:** Select **Sign out** in the **Account** menu to clear the active session cookie or mobile token on your current browser or device without deleting your collection.
- **Revoke Discord Access:** In Discord, go to **User Settings → Authorized Apps** and deauthorize Ububall at any time to prevent future sign-ins.
- **Control Spectating & Replay Names:** Turn off **Allow spectators** in the pause menu during any online match to end spectator access immediately, and check the hide-names option when exporting `.ububall` replays, PNG cards, or MP4 videos.
- **Clear Local Data:** Delete local replays in-game, clear site data (`localStorage` / `IndexedDB` / cookies) in your browser settings, or clear/uninstall the Android app.

### Privacy Rights, Exports, Offline Deletion, and Appeals

Regardless of where you live—including under the **EU/UK GDPR**, the **California Consumer Privacy Act (CCPA/CPRA)**, the **Virginia Consumer Data Protection Act (VCDPA)**, Brazil's **LGPD**, and other applicable privacy laws—you may request at any time to:

1. **Access or receive a portable copy** of the account data associated with your Discord User ID in `MintRegistry` (your issued ubu serials/certificates, favorites, saved teams, and pack count);
2. **Delete your account data** (either instantly in-app via **Account → Delete account**, or by email if you no longer use the app); or
3. **Correct, restrict, or object** to processing where applicable, without discrimination for exercising your privacy rights.

**How to Submit an Email Request (No GitHub Account Required):**  
Email **support@ububall.com** with your request and your **Discord User ID** (17–20 digit snowflake). Please do **not** post personal account identifiers in public GitHub issues. For logged-out deletion or export requests, we will verify ownership of that Discord account before completing the request and process verified requests within **30 days**.

**Appeals and Supervisory Authorities:**  
If we decline to take action on a privacy request, you may appeal by emailing **support@ububall.com** with `"Privacy Appeal"` in the subject line. We will review and respond in writing within **45 days** explaining our decision. If an appeal is denied, Virginia residents may submit a complaint to the Office of the Virginia Attorney General (`oag.state.va.us/consumer-protection`), and residents of the EEA, UK, Switzerland, or other jurisdictions with a data protection authority may lodge a complaint with their local supervisory authority.

---

## 8. International Data Transfers

Ububall is operated from the **United States** and runs on **Cloudflare's** global edge network and Durable Objects platform. When you use the Service from outside the United States, your information may be transferred to and processed in the United States or other jurisdictions where Cloudflare operates infrastructure, subject to appropriate technical and contractual safeguards.

---

## 9. Children's Privacy

Ububall is **not** directed to children under **13 years of age** (or the higher minimum age of digital consent in your jurisdiction), and we do not knowingly collect personal information from children under that age. If you believe a child under the applicable minimum age has signed in or provided data to Ububall, please email **support@ububall.com** privately so we can promptly delete and dissociate the associated records.

---

## 10. Changes to This Privacy Policy and Contact

We may update this Privacy Policy from time to time to reflect changes in Ububall's features or legal requirements. Material updates will be posted with an updated "Last Updated" date and announced via a notice on the Service.

**Privacy & Data Controller Contact:** `@radbot44` — email **support@ububall.com**.
