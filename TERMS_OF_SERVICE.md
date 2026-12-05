# Terms of Service

**Effective Date:** December 4, 2026  
**Last Updated:** December 5, 2026

These Terms of Service ("**Terms**") govern your access to and use of **Ububall**, including the simultaneous-turn 3v3 physics hockey game, **Ubu Mint**, Collection, local design and audio tools, match replay systems, and related online services across our web origins (`ububall.com` and `ububall.tch.one`), the embedded **Discord Activity** (`*.discordsays.com`), and the companion **Android application** (`one.tch.ububall`) (collectively, the "**Service**"), operated by `@radbot44` ("**Operator**," "**we**," "**us**," or "**our**").

By accessing, launching, signing in to, or playing Ububall—whether inside Discord, in a web browser, or on a mobile device—you agree to these Terms and our [Privacy Policy](PRIVACY_POLICY.md). If you do not agree, do not use the Service.

---

## 1. Eligibility and Discord Platform Rules

1. **Minimum Age:** You must be at least **13 years old**—or the higher minimum age required to consent to digital services in your country or jurisdiction (for example, 14 to 16 in applicable European Economic Area, UK, or international jurisdictions)—to use the Service. If you are under 18 (or the age of legal majority where you live), you may use the Service only with the permission of a parent or legal guardian who agrees to these Terms.
2. **Discord Policies:** When you launch Ububall as a Discord Activity or sign in with Discord OAuth2, your use of Discord remains subject to Discord's Terms of Service (`discord.com/terms`), Privacy Policy (`discord.com/privacy`), and Community Guidelines (`discord.com/guidelines`).
3. **Independent Service:** Ububall is an independent application and is **not** affiliated with, endorsed by, or sponsored by Discord Inc. or Google LLC.

---

## 2. Accounts, Guest Play, and Session Security

1. **Discord Sign-In:** Signing in with Discord (via standalone OAuth2 `identify` scope or the Discord Embedded App SDK inside an Activity) links your Discord User ID to your Ubu Mint collection, starter and daily packs, favorites, saved teams, matchmaking status, and online match seats.
2. **Guest Play:** On standalone web and Android, you may play local CPU matches or join online matches as a temporary guest without signing in. Guest sessions expire after **7 days** and use temporary server-generated starter ubus that cannot be kept or minted. If you subsequently sign in with Discord in the same browser or app session, your active match or lobby seat transfers to your Discord session.
3. **Account Security and Sign-Out:** Signed-in sessions use signed cryptographic cookies (`__Host-ubu-session` on web with a rolling **400-day** browser `Max-Age`, or `__Secure-ubu-activity` inside Discord with a **24-hour** lifetime) or a signed device token (`ububall:mobile-token` on Android). Selecting **Sign out** removes the active cookie or mobile token from that browser or device; signed-in web and Android tokens are stateless and do not expire server-side until an operator session-secret rotation. You are responsible for maintaining the security of your Discord account and local devices and for signing out on shared devices.

---

## 3. Online Play, Fair Play, and Acceptable Use

1. **Match Authority and Disconnections:** Online matches are resolved authoritatively on our servers.
   - **Deliberate Activity Exit:** Closing or leaving the Discord Activity during an active match immediately forfeits that match.
   - **Network Interruptions:** Unexpected network drops preserve up to a **60-second** pause budget per player per game on the Blitz planning clock and provide a **60-second** reconnect grace window before a connected opponent may claim a forfeit. When a Blitz timer expires, the server resolves your latest saved move draft.
   - **Spectating:** Inside a Discord Activity, spectating by other participants in the same Activity instance is enabled by default and can be turned off by either player from the pause menu at any time (immediately closing spectator connections). External watch links are created only when a player explicitly shares a link and can be revoked by either player at any time.
2. **Acceptable Use:** You agree **not** to:
   - Use bots, scripts, macros, headless browsers, or unauthorized automation to interact with online matchmaking, lobbies, matches, or Ubu Mint endpoints;
   - Probe, flood, disrupt, bypass rate limits on, or interfere with our Cloudflare Workers, Durable Objects, WebSockets, or API endpoints;
   - Tamper with session cookies, CSRF tokens, mobile handoff tickets, OTA manifests, or network payloads, or attempt to access another player's private move drafts, collection, or session;
   - Forge, alter, or misrepresent unsigned or modified `.ubu` files as official mint-signed issuance certificates;
   - Harass, abuse, impersonate others, or engage in unlawful conduct through saved team names, shared replays, or lobby interactions; or
   - Use the Service in violation of applicable law or Discord's Community Guidelines.

---

## 4. Ubu Mint, Digital Collectibles, and Zero Monetary Value

1. **Free Digital Game Items Only:** Characters ("**ubus**"), 1024-bit DNA values, serial numbers, Ed25519 cryptographic `.ubu` issuance certificates, starter packs (signup and daily), regular packs, Charged Packs, favorites, and saved teams are **free digital gameplay items** provided solely for personal entertainment within Ububall.
2. **No Monetary Value or Financial Status:** Ubus, packs, serial numbers, and `.ubu` certificates:
   - Have **no cash, fiat, or real-world monetary value**;
   - Are **not** cryptocurrency, blockchain tokens, non-fungible tokens (NFTs), securities, commodities, investments, or stored-value instruments; and
   - Cannot be redeemed or exchanged for money, goods, or services of monetary value from us.
3. **Limited License; No Commercial Trading:** Subject to your compliance with these Terms, we grant you a personal, non-exclusive, non-transferable, revocable license to collect, view, export, verify, and field your issued ubus in Ububall. You may not sell, rent, auction, or trade accounts, mint allowances, or server-backed ubu ownership for real-world money or commercial consideration without our express written permission.
4. **Allowances, Expiry, Balance Changes, and Mint Resets:**
   - Regular pack issuance is governed by configurable per-account lifetime limits (`LIFETIME_MINT_LIMIT`), which may be set to `0` (closing regular issuance) or adjusted at any time. Unselected pack offers expire automatically after **60 minutes**.
   - Custom `.ubu` files created in the designer or imported locally are unsigned, are not recorded in the mint registry, and confer no official ownership or online team eligibility.
   - We may tune or modify gameplay physics, rulesets, stats, abilities, visual/audio rendering, or pack distribution at any time, and we may perform an explicit **mint reset** (deploying a new mint identity, signing keys, and serial registry starting from serial 1) when evolving or maintaining the Service, without liability or compensation.

---

## 5. Open-Source License, Intellectual Property, Player Inputs, and Exports

1. **Open-Source Codebase and Reserved Brand/Keys:** The Ububall source code published at [github.com/radbot44/ububall](https://github.com/radbot44/ububall) is made available under the **GNU Affero General Public License v3.0** ([LICENSE](LICENSE)), alongside third-party open-source components licensed under their respective terms (including `@discord/embedded-app-sdk`, Tabler Icons, and `DMSans` and `UburoomSans` fonts under the SIL Open Font License 1.1). Nothing in the open-source code license grants any right to use the **Ububall** or **Ubu Mint** names, wordmarks, logos, official domain identities (`ububall.com` and `ububall.tch.one`), or production mint/session cryptographic keys to misrepresent a modified or self-hosted build as the official Service or to issue forged official certificates.
2. **License to Host and Process Player Inputs:** When you save team names, select ubu lineups, configure match rules, submit move drafts, or play online matches, you retain any rights you hold in your inputs and grant us a worldwide, non-exclusive, royalty-free license to host, validate, process, transmit, and display those inputs and resulting match states to your opponents and authorized spectators solely as needed to operate and secure the Service. This license ends when ephemeral match state expires (within 24 hours) or when you delete your saved account data.
3. **Personal Sharing of Exports and Replays:** You may download, import, export, stream, post, and share `.ubu` files, `.ububall` match replay files, PNG share cards, and MP4 match videos generated by the Service for personal, community, and creator use (such as sharing clips in Discord servers or on video platforms), provided you do not misrepresent custom `.ubu` files as official mint certificates or imply official endorsement. Export tools include an option to hide player display names before generating `.ububall` or MP4 files.

---

## 6. Suspension, Termination, Automatic Updates, and Service Changes

1. **By Us:** We may rate-limit, restrict, suspend, or terminate your access to online play, lobbies, or Ubu Mint—or modify, pause, or discontinue any part of the Service—at any time, with or without notice, including to protect Service stability, enforce these Terms, or comply with Discord policies or legal requirements.
2. **By You (Self-Service Account Deletion):** You may stop using the Service and sign out at any time. Signed-in users can permanently delete their server-stored account data immediately from **Account → Delete account** inside Ububall (on web, Discord Activity, or Android) or by emailing `support@ububall.com`, as detailed in our [Privacy Policy](PRIVACY_POLICY.md).
3. **Automatic Software Updates:** Web and Discord Activity sessions load current Service assets automatically. Standalone sideloaded Android APK builds periodically check our origin for ECDSA-signed web bundle updates (`/mobile-manifest.json`) and stage compatible updates automatically to maintain online parity and security. Android builds distributed through Google Play have self-hosted bundle updates disabled and receive updates exclusively through Google Play.

---

## 7. Disclaimer of Warranties

THE SERVICE (INCLUDING UBUBALL, UBU MINT, ALL UBUS, PACKS, CERTIFICATES, ONLINE MATCHES, AND REPLAY TOOLS) IS PROVIDED **"AS IS"** AND **"AS AVAILABLE"** WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, OR STATUTORY, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, ERROR-FREE, LATENCY-FREE, OR PERMANENTLY AVAILABLE, OR THAT ANY COLLECTION, MINT REGISTRY, OR LOCAL REPLAY DATA WILL BE PRESERVED INDEFINITELY. SOME JURISDICTIONS DO NOT ALLOW CERTAIN WARRANTY DISCLAIMERS, SO SOME OF THE ABOVE MAY NOT APPLY TO YOU TO THE EXTENT PROHIBITED BY APPLICABLE LAW.

---

## 8. Limitation of Liability and Indemnification

TO THE FULLEST EXTENT PERMITTED BY APPLICABLE LAW:

1. **No Indirect Damages:** IN NO EVENT WILL THE OPERATOR BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF DATA, VIRTUAL ITEMS, GOODWILL, OR PROFITS, ARISING OUT OF OR RELATING TO YOUR USE OF OR INABILITY TO USE THE SERVICE.
2. **Liability Cap:** OUR TOTAL AGGREGATE LIABILITY FOR ALL CLAIMS ARISING OUT OF OR RELATING TO THE SERVICE OR THESE TERMS WILL NOT EXCEED THE GREATER OF **(A) FIFTY U.S. DOLLARS ($50.00 USD)** OR **(B) THE TOTAL AMOUNT PAID BY YOU TO US FOR ACCESS TO THE SERVICE IN THE TWELVE (12) MONTHS PRECEDING THE CLAIM** (WHICH IS $0.00 FOR FREE ACCESS).
3. **Indemnification:** To the extent permitted by applicable law, you agree to indemnify and hold harmless the Operator from and against reasonable third-party claims, liabilities, damages, and expenses arising out of your breach of Section 3.2 (Acceptable Use), your unlawful conduct on the Service, or your violation of third-party rights through exported or shared content.

NOTHING IN THESE TERMS EXCLUDES OR LIMITS LIABILITY THAT CANNOT BE EXCLUDED OR LIMITED UNDER APPLICABLE LAW.

---

## 9. Governing Law, Venue, and Dispute Resolution

1. **Governing Law:** Except where mandatory consumer-protection laws of your country of residence require otherwise, these Terms and any dispute arising out of or relating to the Service are governed by the laws of the **Commonwealth of Virginia** and applicable federal laws of the **United States**, without regard to conflict-of-laws principles.
2. **Informal Resolution First:** Before filing any formal legal claim, please contact us at **support@ububall.com** with a brief description of the dispute and your contact information so both sides have a fair opportunity (at least **30 days**) to resolve the issue informally.
3. **Exclusive Forum and Venue:** Except where mandatory consumer-protection laws of your jurisdiction require otherwise, any legal action or proceeding arising out of or relating to these Terms or the Service that is not resolved informally must be brought exclusively in the state courts located in the **City of Virginia Beach or City of Norfolk, Commonwealth of Virginia**, or the **United States District Court for the Eastern District of Virginia (Norfolk Division)**, and you and the Operator consent to personal jurisdiction and venue in those courts.

---

## 10. Changes to These Terms, General Provisions, and Contact

1. **Changes to Terms:** We may update these Terms from time to time as Ububall evolves. When we make material changes, we will update the "Last Updated" date at the top of this document and post a notice in the Service before or when the updated Terms take effect. Continued use of the Service after updated Terms take effect constitutes acceptance of the revised Terms.
2. **Severability and No Waiver:** If any provision of these Terms is held unenforceable, that provision will be enforced to the maximum permissible extent and the remaining provisions will remain in full force and effect. Our failure to enforce any right or provision is not a waiver of future enforcement.
3. **Assignment and Entire Agreement:** You may not assign or transfer your rights or obligations under these Terms without our consent. We may assign these Terms in connection with forming a legal entity, reorganization, or transfer of the Service. These Terms and our [Privacy Policy](PRIVACY_POLICY.md) constitute the entire agreement between you and us regarding the Service.

**Questions or Legal Notices:** Email **support@ububall.com** (or, for general non-personal bug reports and code discussions, open an issue at [github.com/radbot44/ububall/issues](https://github.com/radbot44/ububall/issues)).
