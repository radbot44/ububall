# Privacy Policy

**Effective Date:** December 4, 2026  
**Last Updated:** December 4, 2026

This Privacy Policy explains what information **Ububall** (including the 3v3 physics hockey game, **Ubu Mint**, Collection, online lobbies/matches, and companion tools across `ububall.com`, `ububall.tch.one`, the embedded **Discord Activity** at `<application_id>.discordsays.com`, and the **Android application** `one.tch.ububall`, collectively the "**Service**") collects, how we use, store, retain, and share it, and how you can control or delete your data.

### Summary at a Glance

- **Minimal Discord Scope:** We request **only** Discord's basic `identify` permission (and Activity instance participation when launched inside Discord). We **never** access your email address, password, private messages, server chat history, voice audio, friend list, or payment details.
- **No Tracking or Data Sales:** We run **zero** third-party advertising networks, behavioral analytics trackers, or data brokers. We **never** sell or rent personal information or Discord API Data.
- **Short-Lived Match Storage:** Live online match rooms automatically delete their entire server state **24 hours** after creation. Local CPU games and device replays stay on your device unless you choose to export and share them.

---

## 1. Information We Collect

Depending on whether you launch Ububall inside a Discord Activity, sign in with Discord on web/mobile, or play as a guest, we process the following categories of information:

| Category | Exact Data Elements | When & How Collected |
| --- | --- | --- |
| **Discord Account Data ("API Data")** | Discord User ID (snowflake), display name (`global_name` or `username`, up to 32 characters), and avatar hash (`user.avatar`) | When you sign in via Discord OAuth2 (`identify` scope), launch the Discord Activity, or refresh your session profile |
| **Discord Activity Instance Data ("API Data")** | Activity `instance_id` and connected participant Discord User IDs in that instance | When you launch and remain in a Discord Activity (via the Discord Embedded App SDK and server-side Activity instance membership checks) |
| **Guest Session Identifier** | Random pseudonymous ID (`g_<random>`) | When you play online as a guest on web or Android without signing in (linked to your Discord session only if you sign in during an active match) |
| **Ubu Mint & Collection Data** | Issued 12-digit ubu serial numbers, 1024-bit DNA, Ed25519 `.ubu` certificates, issuance timestamps, starter/daily claim status, regular-pack counts, temporary pack request/choice tokens, `favorite` flags, and up to 30 named 3-ubu saved teams | When signed-in Discord users claim starter/daily packs, open regular packs, favorite ubus, or save lineups |
| **Online Match, Lobby & Queue State** | Match rules, turn number, private move drafts (hidden until turn resolution), 30 Hz resolved replay frames, scores, connection/pause timers, lobby readiness status, 30-second challenges, and optional spectator keys | When you join an Activity lobby, enter matchmaking, play an online match, or enable/share spectating |
| **Technical & Anti-Abuse Metadata** | Request IP address (`CF-Connecting-IP`), HTTP `Origin` header, and CSRF/session tokens | Processed transiently on API/WebSocket requests for edge routing, request authenticity, and 60-second sliding-window rate limiting |
| **On-Device Preferences & Replays** | Audio/music volume, aiming/layout preferences, collection sort/filter state, interrupted pack-recovery keys, first-party session cookies/tokens, and local match replays (IndexedDB `ububall`, latest 25 plus pinned) | Stored locally in your browser or Android app storage; local CPU games and device replays are not uploaded to our servers |

### What We Do Not Collect

- **No Discord Credentials or Persistent OAuth Tokens:** On standalone web and mobile login, your OAuth2 authorization code is exchanged server-side to read `/users/@me` once and the access token is immediately discarded—neither OAuth tokens nor refresh tokens are stored in our database. Inside a Discord Activity, the short-lived access token is returned once to complete Discord's client `authenticate` handshake, and any refresh token is immediately discarded.
- **No Sensitive Personal Data:** We do not request or collect real names, email addresses, phone numbers, precise geolocation, payment card information, government IDs, or biometric data.

---

## 2. Cookies and Local Device Storage

We use **strictly necessary** first-party cookies and local storage to operate the game and secure sessions. We do **not** use advertising, cross-site tracking, or third-party analytics cookies.

- **`__Host-ubu-session`** (`HttpOnly; Secure; SameSite=Lax`): Signed session cookie for standalone web users (stores your Discord User ID, display name, and CSRF token—or a 7-day pseudonymous guest ID).
- **`__Host-ubu-oauth`** (`HttpOnly; Secure; SameSite=Lax`): Short-lived (`10-minute`) state cookie used solely to prevent OAuth2 login CSRF attacks, cleared immediately when sign-in completes.
- **`__Secure-ubu-activity`** (`HttpOnly; Secure; SameSite=None; Partitioned`): Partitioned CHIPS cookie scoped strictly to `<application_id>.discordsays.com` (`24-hour` lifetime) to authenticate requests inside Discord's embedded Activity iframe.
- **Android Local Storage:** Stores a signed `Bearer` session token (`ububall:mobile-token`), temporary RFC 7636 PKCE login verifier during sign-in, and haptic/origin settings on device.
- **Browser `localStorage`, `sessionStorage`, and `IndexedDB`:** Stores sound/aiming/UI preferences, active queue tab state, pending pack-offer recovery IDs, and local match replays on your device.

---

## 3. How We Use Information (and Legal Bases)

We process the information above solely to provide, maintain, and secure Ububall:

1. **Providing Gameplay, Lobbies, and Ubu Mint (Performance of a Service / Contract):**
   - Authenticating your Discord identity or Activity seat;
   - Issuing cryptographic `.ubu` starter, daily, and regular packs, enforcing per-account allowances, and syncing your owned collection, favorites, and saved teams across devices; and
   - Pairing players in queues or direct challenges, verifying owned ubu lineups, resolving simultaneous turns, and supporting reconnection and opt-in spectating.
2. **Security, Fair Play, and Abuse Prevention (Legitimate Interests):**
   - Verifying HMAC-SHA256 session signatures, `Origin` headers, CSRF tokens, and Discord Activity membership so unauthorized callers cannot impersonate players or view private move drafts; and
   - Enforcing short-lived sliding-window rate limits (such as capping guest session and match creation bursts per minute).
3. **Legal Compliance:** Fulfilling user data access or deletion requests and complying with applicable legal obligations.

Consistent with **Discord's Developer Terms of Service (Section 5)** and **Discord Developer Policy**, we never use Discord API Data to contact users outside Discord unsolicited, target advertisements, build marketing profiles, or train external machine-learning models.

---

## 4. How Information Is Shared and Displayed

We do **not** sell, rent, or disclose your personal data or Discord API Data to data brokers, advertisers, or unrelated third parties. Information is shared only in the following limited contexts:

1. **Other Players and Spectators in Your Lobby or Match:**
   - **Discord Activity Lobbies:** Other participants connected to the same Discord Activity instance see your Discord display name, Discord avatar (or initials), lobby status (`Ready`, `Not ready`, `Balling`, or `Spectating`), and paired opponent card.
   - **Online Matches:** Your opponent sees your Discord display name (if signed in) and, once a match kicks off, your fielded ubu characters and selected supers (opponent ubu serial numbers and unlocked move drafts are never sent to opponents).
   - **Spectators:** Within a Discord Activity, spectating is enabled by default for members of that same Activity instance unless either player disables **Allow spectators** in the pause menu. Outside an Activity, spectators can watch only if a player explicitly generates and shares a watch link, and either player can revoke spectating at any time.
   - **Exported Replays and Videos:** If you or your opponent export a match replay (`.ububall`), PNG card, or MP4 video and share it externally, recorded match display names are included unless the exporter enables the privacy option to hide player names.
2. **Infrastructure and Platform Providers:**
   - **Cloudflare, Inc.:** Hosts our Worker application, static assets, WebSocket routing, and SQLite-backed Durable Objects (`MintRegistry`, `UbuballMatch`, and `UbuballQueue`) as our infrastructure service provider (`cloudflare.com/privacypolicy`).
   - **Discord Inc.:** Handles Discord OAuth2 authorization, user/instance verification APIs, and Embedded App SDK communication under Discord's own policies (`discord.com/privacy`).
3. **Legal Requirements and Safety:** We may disclose information if strictly required to do so by applicable law or valid legal process, or to investigate and address unauthorized access or security incidents.

---

## 5. Data Retention Schedule

We keep data only as long as needed for the specific function it serves:

| Data Record | Retention Period |
| --- | --- |
| OAuth2 login state cookie (`__Host-ubu-oauth`) | **10 minutes** (cleared immediately upon callback) |
| WebSocket match ticket / Android PKCE handoff ticket | **30 to 60 seconds** |
| Rate-limit counters (`CF-Connecting-IP` / owner keys) | **60 seconds** |
| Queue waiting presence & direct lobby challenges | **20 to 30 seconds** (match assignments: **2 minutes**) |
| Unselected Ubu Mint pack offers (`pack_offers` / `pack_choices`) | **60 minutes** |
| Discord Activity session cookie (`__Secure-ubu-activity`) | **24 hours** |
| Server match rooms (`UbuballMatch`) & Activity match pointers | **24 hours** (entire match Durable Object storage is automatically wiped via `deleteAll()`) |
| Guest web session cookie | **7 days** |
| Signed-in web session cookie (`__Host-ubu-session`) | Rolling max-age up to **400 days**, or until you click **Sign out** / clear browser cookies |
| Ubu Mint account records (`MintRegistry`: Discord User ID, issued ubus/certificates, pack counts, favorites, saved teams) | Retained while your collection remains active, until you request account deletion or an explicit operator mint reset replaces the registry |
| Local device preferences & `IndexedDB` replays | Stored on your device until you delete replays, clear browser/app site data, or uninstall the Android app |

---

## 6. Data Security

We protect data in transit and at rest using HTTPS/WSS encryption, `HttpOnly` and `Secure` cookie attributes (`__Host-` and partitioned `__Secure-` prefixes), HMAC-SHA256 stateless session sealing, Ed25519 cryptographic signing for mint certificates, strict `Origin` and `X-Ubu-CSRF` validation on state-changing requests, isolated Cloudflare Durable Object SQLite storage with parameterized queries, and immediate disposal of Discord OAuth tokens.

No internet service can guarantee absolute security. If we become aware of unauthorized access to Discord API Data, we will notify Discord and affected users as required by applicable law and Section 5 of the Discord Developer Terms of Service.

---

## 7. Your Privacy Rights and How to Delete Your Data

### Self-Service Controls

- **Sign Out:** Select **Sign out** in Ububall to clear your active session cookie or mobile token.
- **Revoke Discord Access:** In Discord, go to **User Settings → Authorized Apps** and deauthorize Ububall at any time to prevent future sign-ins.
- **Control Spectating & Replay Names:** Turn off **Allow spectators** in the pause menu during any online match to end spectator access immediately, and check the hide-names option when exporting `.ububall` replays or MP4 videos.
- **Clear Local Data:** Delete local replays in-game, clear site data (`localStorage` / `IndexedDB` / cookies) in your browser settings, or clear/uninstall the Android app.

### Requesting Access, Export, or Deletion of Server Data

Regardless of where you live—including under the **EU/UK GDPR**, the **California Consumer Privacy Act (CCPA/CPRA)**, the **Virginia Consumer Data Protection Act (VCDPA)**, Brazil's **LGPD**, and other applicable privacy laws—you may request at any time to:

1. **Access or receive a portable copy** of the account data associated with your Discord User ID in `MintRegistry` (your issued ubu serials/certificates, favorites, saved teams, and pack count);
2. **Delete your account data** from our servers; or
3. **Correct, restrict, or object** to processing where applicable, without discrimination for exercising your privacy rights.

**How to Submit a Request:**  
Open a data request issue at [github.com/radbot44/ububall/issues](https://github.com/radbot44/ububall/issues) (or message `@radbot44` directly via GitHub/Discord) and include your **Discord User ID** (17–20 digit snowflake). To protect your collection against unauthorized deletion by third parties, we will ask you to verify ownership of that Discord account before completing the request.

**What Happens Upon Deletion:**  
Verified deletion requests are processed within **30 days**. We delete your `saved_teams`, active `pack_offers` / `pack_choices` / `pack_selections`, `mint_account_counts`, and remove or permanently dissociate your Discord User ID from any issued ubu rows in `MintRegistry` (preserving non-identifying serial sequence integrity so serial numbers are never reused, while ensuring no record remains linked to your Discord account). Ephemeral lobby or match state, if any, expires automatically within 24 hours.

If you reside in the EEA, UK, Switzerland, or another jurisdiction with a data protection authority, you also have the right to lodge a complaint with your local supervisory authority or appeal a decision regarding your request by contacting us through the channel above.

---

## 8. International Data Transfers

Ububall is operated from the **United States** and runs on **Cloudflare's** global edge network and Durable Objects platform. When you use the Service from outside the United States, your information may be transferred to and processed in the United States or other jurisdictions where Cloudflare operates infrastructure, subject to appropriate technical and contractual safeguards.

---

## 9. Children's Privacy

Ububall is **not** directed to children under **13 years of age** (or the higher minimum age of digital consent in your jurisdiction), and we do not knowingly collect personal information from children under that age. If you believe a child under the applicable minimum age has signed in or provided data to Ububall, please contact us at [github.com/radbot44/ububall/issues](https://github.com/radbot44/ububall/issues) so we can promptly delete the associated records.

---

## 10. Changes to This Privacy Policy and Contact

We may update this Privacy Policy from time to time to reflect changes in Ububall's features or legal requirements. Material updates will be posted at this file path in the repository with an updated "Last Updated" date.

**Contact:** For privacy questions, data access, or deletion requests, open an issue at [github.com/radbot44/ububall/issues](https://github.com/radbot44/ububall/issues) or contact `@radbot44` on GitHub.
