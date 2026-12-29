import { DurableObject } from 'cloudflare:workers';
import mintModule from './mint.js';
import editions from './editions.js';
import { redemptionPage } from './redemption.mjs';
import editionData from '../shared/editions.js';
const administrator = (env, owner) => Boolean(owner) && String(env.UBU_ADMIN_IDS || '').split(',').some(id => id.trim() === owner);
import * as auth from './auth.mjs';
export { UbuballQueue } from './ububall-queue.mjs';
export { UbuballMatch } from './ububall-object.mjs';
export { ArcadeRoom } from './arcade-object.mjs';
const { Mint, purgeOwnerStorage } = mintModule;
const ID = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const uuid = new RegExp('^' + UUID + '$');
const arcadeRoute = new RegExp('^/api/ububall/arcade/(' + UUID + ')/(join|state|socket|socket-ticket|action|leave)$');
const watchRoute = new RegExp('^/api/ububall/(' + UUID + ')/(watch-state|watch-socket)$');
const matchRoute = new RegExp('^/api/ububall/(' + UUID + ')/(join|team|side|room-ready|start|remove|rules|unready|state|socket|socket-ticket|forfeit|rematch|skip-replay|leave|allow-watch|share-watch|activity-watch-state|activity-watch-socket)$');
const COLLECTION_PAGE = 200;
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers
} });
function withCors(response, cors) {
  if (!cors['Access-Control-Allow-Origin'] || response.status === 101 || response.webSocket) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
async function refreshLobbyAvatar(env, owner) {
  // The choice is already saved. A temporary Activity outage must not report a failed save.
  try { await env.QUEUE.get(env.QUEUE.idFromName('ububall')).refreshAvatar(owner); }
  catch { console.warn('Could not refresh the Activity avatar.'); }
}

function configuration(env) {
  const keys = JSON.parse(env.MINT_PUBLIC_KEYS || '{}');
  if (!ID.test(env.MINT_ID || '') || !/^[A-Za-z0-9_-]{1,32}$/.test(env.MINT_KEY_ID || '') ||
      !keys || Array.isArray(keys) || typeof keys !== 'object' || Object.keys(keys).length > 16 ||
      !Object.hasOwn(keys, env.MINT_KEY_ID) || Object.entries(keys).some(([id, x]) =>
        !/^[A-Za-z0-9_-]{1,32}$/.test(id) || typeof x !== 'string' || !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(x))) throw new Error('Mint is not configured.');
  const rawLimit = String(env.LIFETIME_MINT_LIMIT ?? '0'), rawBatch = String(env.BATCH_SIZE ?? '1000');
  const limit = /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN;
  const batchSize = /^\d+$/.test(rawBatch) ? Number(rawBatch) : NaN;
  if (!Number.isSafeInteger(limit) || limit < 0 || !Number.isSafeInteger(batchSize) ||
      batchSize < 5 || batchSize > 1000000 || batchSize % 5 !== 0) throw new Error('Invalid mint limits.');
  return { mint: env.MINT_ID, key: env.MINT_KEY_ID, keys, limit, batchSize };
}
function retiredMintIds(env, activeMint = '') {
  return [...new Set(String(env?.RETIRED_MINT_IDS || '').split(',').map(s => s.trim()).filter(id => ID.test(id) && id !== activeMint))].slice(0, 32);
}
async function isDiscordSessionRevoked(session, env) {
  if (!session || session.guest) return false;
  const revKey = await auth.revocationKey(session.owner, env);
  return env.QUEUE.get(env.QUEUE.idFromName('ububall')).sessionRevoked(revKey, session.issued ?? 0);
}
async function body(request, maxBytes = 512) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new Error('Expected JSON.');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing body.');
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.length;
      if (length > maxBytes) { await reader.cancel(); throw new Error('Body too large.'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } finally { reader.releaseLock(); }
}

export class MintRegistry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.config = configuration(env);
    this.signingKeys = new Map();
    this.signingOwners = new Map();
    this.storageAdapter = {
      exec: (sql, ...bindings) => ctx.storage.sql.exec(sql, ...bindings),
      transactionSync: callback => ctx.storage.transactionSync(callback)
    };
    this.mint = null;
  }
  existingMintId() {
    if (!Array.from(this.ctx.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mint_state'")).length) return null;
    return Array.from(this.ctx.storage.sql.exec('SELECT mint FROM mint_state WHERE singleton=1'))[0]?.mint || null;
  }
  activeMint() {
    if (this.mint) return this.mint;
    const existing = this.existingMintId();
    if (existing && existing !== this.config.mint) throw new Error('Database belongs to another mint.');
    this.mint = new Mint(this.storageAdapter, {
      mint: this.config.mint, key: this.config.key, resolveSigningKey: id => this.signingKey(id),
      logSqlReads: this.env.LOG_SQL_READS === '1'
    });
    return this.mint;
  }
  async trackSigning(owner, work) {
    const previous = this.signingOwners.get(owner);
    const task = (async () => {
      if (previous) { try { await previous; } catch {} }
      return await work();
    })();
    const tracked = task.then(() => {}, () => {});
    this.signingOwners.set(owner, tracked);
    try { return await task; }
    finally { if (this.signingOwners.get(owner) === tracked) this.signingOwners.delete(owner); }
  }
  signingKey(id) {
    if (!this.signingKeys.has(id)) {
      const keys = JSON.parse(this.env.MINT_PRIVATE_KEYS || '{}');
      const jwk = keys && typeof keys === 'object' && !Array.isArray(keys) && Object.hasOwn(keys, id) ? keys[id] : null;
      if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || jwk.x !== this.config.keys[id]) throw new Error('Signing key unavailable.');
      // Import only curve/key material: Node and workerd emit different optional JWK alg labels.
      const promise = crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d }, 'Ed25519', false, ['sign']);
      this.signingKeys.set(id, promise);
      promise.catch(() => this.signingKeys.delete(id));
    }
    return this.signingKeys.get(id);
  }
  needsPreparation() {
    if (this.config.limit === 0) return false;
    const existing = this.existingMintId();
    if (existing && existing !== this.config.mint) return false;
    const state = this.activeMint().state();
    const batchPacks = Math.floor(this.config.batchSize / 5);
    const targetBuffer = Math.max(batchPacks, 3);
    return (!state.size || state.prepared < state.size || state.remaining <= targetBuffer) &&
      !(state.prepared === state.size && state.next_serial + this.config.batchSize - 1 > 999999999999);
  }
  async ensureBatch() {
    if (this.needsPreparation() && await this.ctx.storage.getAlarm() === null) {
      await this.ctx.storage.setAlarm(Date.now() + 1000);
    }
  }
  async alarm() {
    if (!this.needsPreparation()) return;
    await this.ctx.storage.setAlarm(Date.now() + 1000);
    const batchPacks = Math.floor(this.config.batchSize / 5);
    try {
      this.activeMint().prepare({ batchSize: this.config.batchSize, minimumPacks: Math.max(batchPacks, 3) + 1 });
    } catch (error) {
      if (/^Invalid |multiple of 5|exhausted/.test(error.message)) await this.ctx.storage.deleteAlarm();
      throw error;
    }
    if (!this.needsPreparation()) await this.ctx.storage.deleteAlarm();
  }
  async offer(owner, request) {
    const mint = this.activeMint();
    try {
      if (mint.exec('SELECT 1 FROM issued WHERE owner=? AND certificate IS NULL LIMIT 1', owner).length) {
        await this.trackSigning(owner, () => mint.finishPending(owner));
      }
      if (mint.starterStatus(owner).daily) return { error: 'Open your Bonus Pack first.', status: 409 };
      return mint.offer({ owner, request }, { lifetimeLimit: this.config.limit });
    } catch (error) {
      if (error.message === 'Lifetime mint limit reached.') return { error: error.message, status: 403 };
      if (error.message === 'Invalid issuance request.') return { error: error.message, status: 400 };
      if (error.message === 'Batch preparation required.') return { error: 'Preparing three packs. Try again shortly.', status: 503 };
      if (error.message === 'Pack choices unavailable.') return { error: 'Available packs are reserved. Try again later.', status: 503 };
      throw error;
    } finally { await this.ensureBatch(); }
  }
  async issue(owner, request, choice) {
    const mint = this.activeMint();
    try {
      return await this.trackSigning(owner, async () => {
        // Request-only calls can recover old allocations, never bypass selection.
        if (choice === undefined && !mint.exec('SELECT 1 FROM issued WHERE owner=? AND request=? LIMIT 1', owner, request).length) {
          return { error: 'Choose a pack first.', status: 409 };
        }
        return await mint.issue({ owner, request, choice }, { lifetimeLimit: this.config.limit });
      });
    } catch (error) {
      if (error.message === 'Lifetime mint limit reached.') return { error: error.message, status: 403 };
      if (error.message === 'Invalid issuance request.') return { error: error.message, status: 400 };
      if (error.message === 'Invalid pack choice.') return { error: error.message, status: 400 };
      if (['Pack choice expired or unavailable.', 'A different pack was already selected.'].includes(error.message)) return { error: error.message, status: 409 };
      if (error.message === 'Batch preparation required.') return { error: 'Preparing the next batch. Try again shortly.', status: 503 };
      throw error;
    } finally { await this.ensureBatch(); }
  }
  starterStatus(owner) { return this.activeMint().starterStatus(owner); }
  async claimStarter(owner, kind) {
    const mint = this.activeMint();
    try { return await this.trackSigning(owner, () => mint.claimStarter({ owner, kind })); }
    catch (error) {
      if (error.message === 'Invalid issuance request.') return { error: 'Choose a starter pack.', status: 400 };
      throw error;
    } finally { await this.ensureBatch(); } // Regular packs come next, so have them ready.
  }
  // Anyone entering a match has a team: an unopened or interrupted starter pack finishes in the background.
  async matchTeam(owner, size = 3, exact = true) {
    const mint = this.activeMint();
    if (mint.starterStatus(owner).signup ||
        mint.exec("SELECT 1 FROM issued WHERE owner=? AND request LIKE 'starter:%' AND certificate IS NULL LIMIT 1", owner).length) {
      const claimed = await this.claimStarter(owner, 'signup');
      if (claimed.error) throw new Error(claimed.error);
    }
    const team = mint.matchTeam(owner, size, exact);
    return team && { ...team, avatar: mint.avatar(owner)?.portrait ?? null };
  }
  // Newest first, pending certificates last. Seek into issued_recent_sort rather than
  // rescanning earlier pages through an OR-combined cursor predicate.
  async collection(owner, cursor = '') {
    const mint = this.activeMint();
    const inflight = this.signingOwners.get(owner);
    if (inflight) await inflight;
    if (cursor && !/^[0-9]{12}$/.test(cursor)) return { error: 'Invalid collection cursor.', status: 400 };
    if (!cursor && mint.exec('SELECT 1 FROM issued WHERE owner=? AND certificate IS NULL LIMIT 1', owner).length) {
      await this.trackSigning(owner, () => mint.finishPending(owner));
    }
    const limit = COLLECTION_PAGE + 1;
    let rows;
    if (!cursor) {
      rows = mint.exec(`SELECT serial, certificate, favorite FROM issued WHERE owner=?
        ORDER BY (certificate IS NULL) ASC, issued_at DESC, serial DESC LIMIT ${limit}`, owner);
    } else {
      const anchor = mint.exec('SELECT serial, issued_at, certificate FROM issued WHERE owner=? AND serial=?', owner, cursor)[0];
      if (!anchor) return { error: 'Invalid collection cursor.', status: 400 };
      const pending = Number(anchor.certificate === null);
      rows = mint.exec(`SELECT serial, certificate, favorite FROM issued
        WHERE owner=? AND (certificate IS NULL)=? AND (issued_at, serial) < (?, ?)
        ORDER BY issued_at DESC, serial DESC LIMIT ${limit}`,
        owner, pending, anchor.issued_at, anchor.serial);
      // Signed pages may run into pending rows; append those without scanning issued history.
      if (!pending && rows.length < limit) {
        rows.push(...mint.exec(`SELECT serial, certificate, favorite FROM issued
          WHERE owner=? AND (certificate IS NULL)=1
          ORDER BY issued_at DESC, serial DESC LIMIT ${limit - rows.length}`, owner));
      }
    }
    return {
      ubus: editions.attach(mint, rows.slice(0, COLLECTION_PAGE).map(row => ({
        serial: row.serial, certificate: row.certificate, favorite: Boolean(row.favorite)
      }))),
      next: rows.length > COLLECTION_PAGE ? rows[COLLECTION_PAGE - 1].serial : null
    };
  }
  async lineup(owner, serials) {
    const mint = this.activeMint();
    const inflight = this.signingOwners.get(owner);
    if (inflight) await inflight;
    if (!Array.isArray(serials) || serials.length !== 3 || new Set(serials).size !== 3 ||
        serials.some(serial => typeof serial !== 'string' || !/^[0-9]{12}$/.test(serial))) {
      return { error: 'Provide three different ubu serials.', status: 400 };
    }
    const ubus = [];
    for (const serial of serials) {
      // Point lookup on the unique serial index stays O(1) per slot instead of scanning issued_owner.
      const row = mint.exec(
        'SELECT serial, certificate FROM issued WHERE serial=? AND owner=? AND certificate IS NOT NULL',
        serial, owner
      )[0];
      if (row) ubus.push({ serial: row.serial, certificate: row.certificate });
    }
    return { ubus: editions.attach(mint, ubus), complete: ubus.length === serials.length };
  }
  favorite(owner, data) {
    const mint = this.activeMint();
    if (data && typeof data === 'object' && !Array.isArray(data) &&
        Object.keys(data).length === 2 && typeof data.serial === 'string' && /^[0-9]{12}$/.test(data.serial) &&
        typeof data.favorite === 'boolean') {
      const updated = mint.exec('UPDATE issued SET favorite=? WHERE owner=? AND serial=? RETURNING serial',
        Number(data.favorite), owner, data.serial);
      return updated.length ? { serial: data.serial, favorite: data.favorite } : { error: 'Ubu not found in your collection.', status: 404 };
    }
    if (data && typeof data === 'object' && !Array.isArray(data) &&
        Object.keys(data).length === 1 && Array.isArray(data.serials) &&
        data.serials.length <= 50 && data.serials.every(serial => typeof serial === 'string' && /^[0-9]{12}$/.test(serial))) {
      if (data.serials.length) mint.exec('UPDATE issued SET favorite=1 WHERE owner=? AND serial IN (' +
        data.serials.map(() => '?').join(',') + ')', owner, ...data.serials);
      return { ok: true };
    }
    return { error: 'Invalid favorite request.', status: 400 };
  }
  avatar(owner) { return this.activeMint().avatar(owner); }
  setAvatar(owner, data) { return this.activeMint().setAvatar(owner, data); }
  teams(owner) { return this.activeMint().teams(owner); }
  saveTeams(owner, data) { return this.activeMint().saveTeams(owner, data); }
  // A 1v1 room fields exactly three; a team room's seat fields up to the room left on its side.
  ububallTeam(owner, serials, most = 3, exact = true) {
    const mint = this.activeMint();
    if (!Array.isArray(serials) || !serials.length || serials.length > most || (exact && serials.length !== 3) || new Set(serials).size !== serials.length ||
        serials.some(s => typeof s !== 'string' || !/^[0-9]{12}$/.test(s))) return { error: exact ? 'Choose three different owned ubus.' : 'Choose different owned ubus.' };
    const entries = serials.map(serial => mint.exec('SELECT serial, dna FROM issued WHERE owner=? AND serial=? AND certificate IS NOT NULL', owner, serial)[0]);
    return entries.every(Boolean) ? { entries: editions.attach(mint, entries, true) } : { error: 'Ubu not found in your collection.' };
  }
  async publicPack(code) {
    try { return await editions.landing(this.activeMint(), code); }
    catch (error) { if (error instanceof editions.Problem) return null; throw error; }
  }
  async editionAction(owner, admin, data, selecting = false) {
    if (admin && !administrator(this.env, owner)) return { error: 'Access denied.', status: 403 };
    try {
      const mint = this.activeMint();
      if (selecting) return editions.chooseArt(mint, owner, data);
      if (admin) return await editions.admin(mint, data, this.env.EDITION_ART, this.env.PACK_RECOVERY_KEY);
      return await this.trackSigning(owner, () => editions.redeem(mint, owner, data));
    } catch (error) {
      if (error instanceof editions.Problem) return { error: error.message, status: 400 };
      throw error;
    }
  }
  async deleteAccount(owner) {
    const mint = this.activeMint();
    return await this.trackSigning(owner, () => mint.deleteAccount(owner));
  }
  purgeRetiredOwner(owner) {
    const existing = this.existingMintId();
    if (!existing || existing === this.config.mint || !retiredMintIds(this.env, this.config.mint).includes(existing)) {
      return { deleted: false, dissociated: 0 };
    }
    return purgeOwnerStorage(this.storageAdapter, owner);
  }
}

// A room's link opens the game itself, with a preview that says what it is. The page then becomes /?match=<id>.
// The link's preview names the host while the room lasts. Guests have no name, and a failed lookup leaves the plain title.
async function inviteHost(env, id) {
  if (!uuid.test(id)) return null;
  try { return (await (await env.UBUBALL.get(env.UBUBALL.idFromName(id)).fetch('https://match/invite-info')).json()).host; } catch { return null; }
}
async function invitePage(request, env, url) {
  const id = url.searchParams.get('match') || '';
  const [page, host] = await Promise.all([env.ASSETS.fetch(new Request(new URL('/', url), request)), inviteHost(env, id)]);
  const set = (key, content) => [`meta[property="og:${key}"]`, { element: e => { e.setAttribute('content', content); } }];
  return [
    set('title', (host ? host + ' invited you to a match' : "You're invited to a match") + ' | Ububall'),
    set('description', 'Join the room and bring your ubus. Free turn-based 3v3 hockey.'),
    set('url', url.origin + '/invite?match=' + encodeURIComponent(id)),
    set('image', url.origin + '/assets/ububall-invite.png'),
    set('image:alt', "You're invited to a match: ubus chase the puck in front of the gold goal.")
  ].reduce((rewriter, [selector, handler]) => rewriter.on(selector, handler), new HTMLRewriter()).transform(page);
}

function adminRefusal(status, headers) {
  return new Response(`<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Administrator access required · Ububall</title>
  <link rel="stylesheet" href="/site.css">
</head><body class="admin-refusal">
  <main>
    <img src="/assets/ububall-logo.svg" alt="Ububall" width="128">
    <h1>Administrator access required</h1>
    <p>To open the Special Edition studio, sign in to Ubu Mint with an administrator account.</p>
    <a class="button primary" href="/mint">Back to Ubu Mint</a>
  </main>
</body></html>`, { status, headers: { ...headers, 'Content-Type': 'text/html;charset=UTF-8', 'Cache-Control': 'private,no-store' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), path = url.pathname;
    if (path === '/redeem' || path.startsWith('/redeem/')) return redemptionPage(request, env, url);
    if (path === '/invite') return invitePage(request, env, url);
    // The main tabs share the application shell at /.
    if (path === '/mint.html') return Response.redirect(new URL('/mint' + url.search, url), 301);
    if (path === '/mint' || path === '/collection' || path === '/arcade') return env.ASSETS.fetch(new Request(new URL('/', url), request));
    if (path === '/effects.html' || path === '/terms.html' || path === '/privacy.html') {
      return Response.redirect(new URL(path.slice(0, -5) + url.search, url), 301);
    }
    if (path === '/effects' || path === '/terms' || path === '/privacy') {
      const asset = await env.ASSETS.fetch(request);
      return asset.status === 404 ? env.ASSETS.fetch(new Request(new URL(path + '.html', url), request)) : asset;
    }
    if (path === '/.well-known/assetlinks.json' && request.method === 'GET') {
      const fingerprints = String(env.ANDROID_SHA256_FINGERPRINTS || '').split(',')
        .map(s => s.trim().toUpperCase())
        .filter(s => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
      const pkg = String(env.ANDROID_PACKAGE_NAME || 'one.tch.ububall').trim();
      if (!fingerprints.length || !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg)) {
        return json({ error: 'Android App Links are not configured yet.' }, 404);
      }
      return Response.json([{
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fingerprints }
      }], { headers: { 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
    }
    const adminPage = ['/admin', '/admin.html', '/admin/'].includes(path);
    const page = request.method === 'GET' && (request.headers.get('Accept') || '').includes('text/html');
    if (!adminPage && !path.startsWith('/api/') && !path.startsWith('/auth/')) {
      const asset = await env.ASSETS.fetch(request);
      // A page address that doesn't exist opens Play; a missing file stays a 404.
      return asset.status === 404 && page ? Response.redirect(new URL('/', url), 302) : asset;
    }
    const cors = auth.corsHeaders(request);
    const reply = (data, status = 200, headers = {}) => json(data, status, { ...cors, ...headers });
    if (request.method === 'OPTIONS' && path.startsWith('/api/') && auth.isMobileOrigin(request)) {
      return new Response(null, { status: 204, headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Ubu-CSRF',
        'Access-Control-Max-Age': '86400',
        'Cache-Control': 'no-store'
      } });
    }
    try {
      if (/^\/api\/audio\/[a-f0-9]{64}$/.test(path) && request.method === 'GET') {
        const object = await env.EDITION_ART?.get(path.slice('/api/'.length));
        if (!object) return reply({ error: 'Audio unavailable.' }, 404);
        return new Response(object.body, { headers: { ...cors, 'Content-Type': 'audio/wav',
          'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public,max-age=31536000,immutable' } });
      }
      if (/^\/api\/art\/[a-f0-9]{64}$/.test(path) && request.method === 'GET') {
        const object = await env.EDITION_ART?.get(path.slice('/api/art/'.length));
        if (!object) return reply({ error: 'Artwork unavailable.' }, 404);
        return new Response(object.body, { headers: { ...cors, 'Content-Type': 'image/png',
          'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public,max-age=31536000,immutable' } });
      }
      if (path === '/api/config' && request.method === 'GET') {
        let config;
        try { config = configuration(env); } catch { return reply({ ready: false, login: auth.configured(env) }); }
        return reply({ ready: true, login: auth.configured(env), mint: config.mint, keys: config.keys, lifetimeLimit: config.limit });
      }
      if (!auth.configured(env)) return reply({ error: 'Discord login is not configured yet.' }, 503);
      const site = auth.origin(env), web = auth.webOrigin(request, env), embedded = auth.activityOrigin(env);
      if (!web && url.origin !== embedded) return reply({ error: 'Invalid site origin.' }, 400);
      if (path === '/auth/activity' && request.method === 'POST') {
        let data;
        try { data = await body(request, 1536); } catch { return reply({ error: 'Invalid Activity sign-in request.' }, 400); }
        return auth.activityLogin(request, env, data);
      }
      if (path === '/api/auth/mobile' && request.method === 'POST') {
        let data;
        try { data = await body(request, 1536); } catch { return reply({ error: 'Invalid mobile sign-in request.' }, 400); }
        const res = await auth.mobileExchange(request, env, data);
        if (res.status === 200) {
          const payload = await res.clone().json();
          const verified = await auth.session(new Request(request.url, {
            headers: { Origin: auth.MOBILE_ORIGIN, Authorization: `Bearer ${payload.token}` }
          }), env);
          if (verified && await isDiscordSessionRevoked(verified, env)) {
            return reply({ error: 'Mobile sign-in expired. Please try again.' }, 401);
          }
        }
        return res;
      }
      if (web && request.method === 'GET') {
        if (path === '/auth/discord') return auth.login(request, env);
        if (path === '/auth/callback') return auth.callback(request, env);
      }
      const watch = path.match(watchRoute);
      if (watch && request.method === 'GET') {
        const [, id, action] = watch, key = url.searchParams.get('key');
        const source = request.headers.get('Origin');
        if (action === 'watch-socket' && (!source || source !== (web || site)) && source !== auth.MOBILE_ORIGIN && (!embedded || source !== embedded)) {
          return reply({ error: 'Invalid socket origin.' }, 403);
        }
        if (!uuid.test(key || '')) return reply({ error: 'Invalid watch link.' }, 400);
        const viewer = await auth.session(request, env);
        if (viewer && await isDiscordSessionRevoked(viewer, env)) {
          const cleared = auth.logoutCookie(env, viewer);
          return reply({ error: 'Sign in with Discord or play as a guest first.' }, 401, cleared ? { 'Set-Cookie': cleared } : {});
        }
        let activityHeaders = {};
        if ((embedded && (source === embedded || url.origin === embedded)) || viewer?.instance) {
          const connection = request.headers.get('X-Ubu-Connection') || url.searchParams.get('connection');
          const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
          if (!viewer?.instance || !uuid.test(connection || '') || !await queue.current(viewer.owner, 'activity:' + viewer.instance, viewer.launch || '', connection)) {
            return reply({ error: 'This Activity connection has ended.' }, 409);
          }
          activityHeaders = { 'X-Match-Owner': viewer.owner, 'X-Match-Connection': connection, 'X-Match-Expires': viewer.expires ? String(viewer.expires * 1000) : '' };
        }
        const watchRes = await env.UBUBALL.get(env.UBUBALL.idFromName(id)).fetch(new Request('https://match/' + action, {
          headers: { 'X-Match-Watch': key, ...activityHeaders, ...(action === 'watch-socket' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket' ? { Upgrade: 'websocket' } : {}) }
        }));
        return withCors(watchRes, cors);
      }
      const arcade = path.match(arcadeRoute);
      const match = arcade || path.match(matchRoute);
      let session = await auth.session(request, env);
      if (!session && match && match[2] === 'socket' && request.method === 'GET') {
        session = await auth.verifySocketTicket(url.searchParams.get('ticket') || '', match[1], env, Boolean(arcade));
      }
      if (session && await isDiscordSessionRevoked(session, env)) {
        const cleared = auth.logoutCookie(env, session);
        const headers = cleared ? { 'Set-Cookie': cleared } : {};
        if (adminPage && page) return adminRefusal(401, headers);
        return reply({ error: 'Sign in with Discord or play as a guest first.' }, 401, headers);
      }
      if (adminPage) {
        if (!session || session.guest || !administrator(env, session.owner)) {
          return page ? adminRefusal(403) : reply({ error: 'Administrator access required.' }, 403);
        }
        const asset = await env.ASSETS.fetch(new URL('/admin', url));
        return new Response(asset.body, { status: asset.status, headers: { 'Content-Type': 'text/html;charset=UTF-8', 'Cache-Control': 'private,no-store' } });
      }
      if (path === '/api/session' && request.method === 'GET') {
        const refresh = session && !session.guest && !session.instance && !session.mobile ? auth.refreshCookie(request) : null;
        return reply(!session ? { owner: null, ...(auth.isMobileOrigin(request) ? { site } : {}) } :
          session.guest ? { owner: null, guest: true, csrf: session.csrf, ...(session.mobile ? { site } : {}) } :
            { owner: session.owner, name: session.name ?? null, csrf: session.csrf,
              ...(administrator(env, session.owner) && { admin: true }),
              ...(session.mobile ? { site } : {}),
              ...(session.instance ? { instance: session.instance, site, avatar: session.avatar, launch: session.launch } : {}) },
          200, refresh ? { 'Set-Cookie': refresh } : {});
      }
      if (path === '/api/guest' && request.method === 'POST') {
        const mobileReq = auth.isMobileOrigin(request);
        if ((!web || request.headers.get('Origin') !== web) && !mobileReq) return reply({ error: 'Invalid request origin.' }, 403);
        if (session) return reply(session.guest ? { owner: null, guest: true, csrf: session.csrf, ...(session.mobile ? { site } : {}) } :
          { owner: session.owner, name: session.name ?? null, csrf: session.csrf, ...(session.mobile ? { site } : {}) });
        const clientIp = request.headers.get('CF-Connecting-IP') || 'local';
        const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
        if (!await queue.allow('guest:' + clientIp, 20, 60000)) return reply({ error: 'Too many guest sessions. Try again shortly.' }, 429);
        const created = await auth.guest(env, { mobile: mobileReq });
        return mobileReq
          ? reply({ owner: null, guest: true, csrf: created.value.csrf, token: created.token, site })
          : reply({ owner: null, guest: true, csrf: created.value.csrf }, 200, { 'Set-Cookie': created.cookie });
      }
      if (!session) return reply({ error: 'Sign in with Discord or play as a guest first.' }, 401);
      if (request.method !== 'GET' && !auth.mutationAllowed(request, env, session)) return reply({ error: 'Invalid request origin or token.' }, 403);
      if (path === '/api/logout' && request.method === 'POST') {
        const cleared = auth.logoutCookie(env, session);
        return reply({ ok: true }, 200, cleared ? { 'Set-Cookie': cleared } : {});
      }
      if (path === '/api/session/refresh' && request.method === 'POST') {
        if (session.guest) return reply({ error: 'Sign in with Discord first.' }, 403);
        const { session: updated, cookie: refreshedCookie } = await auth.refreshProfile(session, env);
        return reply(updated, 200, refreshedCookie ? { 'Set-Cookie': refreshedCookie } : {});
      }
      if (path === '/api/account/delete' && request.method === 'POST') {
        if (session.guest) return reply({ error: 'Sign in with Discord first.' }, 403);
        let data;
        try { data = await body(request, 64); } catch { return reply({ error: 'Invalid account deletion request.' }, 400); }
        if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length > 0) {
          return reply({ error: 'Invalid account deletion request.' }, 400);
        }
        const config = configuration(env);
        // Fence revocation in UbuballQueue before deleting MintRegistry state so concurrent
        // tabs with an old session cannot re-insert rows while deletion is in flight.
        const revKey = await auth.revocationKey(session.owner, env);
        const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
        const { deletedAt } = await queue.deleteOwner(session.owner, revKey, Number.isSafeInteger(session.issued) ? session.issued : 0);
        const registry = env.MINT.get(env.MINT.idFromName(config.mint));
        await registry.deleteAccount(session.owner);
        for (const oldMint of retiredMintIds(env, config.mint)) {
          await env.MINT.get(env.MINT.idFromName(oldMint)).purgeRetiredOwner(session.owner);
        }
        while (Date.now() <= deletedAt) {
          await new Promise(resolve => setTimeout(resolve, 2));
        }
        const cleared = auth.logoutCookie(env, session);
        return reply({ ok: true }, 200, cleared ? { 'Set-Cookie': cleared } : {});
      }
      if (path === '/api/ububall/lobby' && request.method === 'POST') {
        let data;
        try { data = await body(request, 1024); } catch { return reply({ error: 'Invalid lobby request.' }, 400); }
        const actions = ['join', 'poll', 'reconcile', 'ready', 'unready', 'challenge', 'accept', 'decline', 'cancel', 'ack', 'leave'];
        if (!data || typeof data !== 'object' || Array.isArray(data) || !actions.includes(data.action) ||
            data.instance !== session.instance || !auth.validInstance(data.instance) ||
            typeof data.connection !== 'string' || !uuid.test(data.connection) ||
            !uuid.test(session.launch || '') || !Number.isSafeInteger(session.issued) ||
            Object.keys(data).some(key => !['action', 'instance', 'connection', 'target', 'id', 'match', 'watch', 'cpu'].includes(key)) ||
            (data.cpu !== undefined && typeof data.cpu !== 'boolean') ||
            (data.action === 'challenge' && (typeof data.target !== 'string' || !/^[1-9][0-9]{0,19}$/.test(data.target))) ||
            (['accept', 'decline', 'cancel', 'ack'].includes(data.action) && (typeof data.id !== 'string' || !uuid.test(data.id))) ||
            (data.match !== undefined && (typeof data.match !== 'string' || !uuid.test(data.match))) ||
            (data.watch !== undefined && (typeof data.watch !== 'string' || !uuid.test(data.watch)))) {
          return reply({ error: 'Invalid lobby request.' }, 400);
        }
        // The signed Activity session was created only after Discord verified membership.
        const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
        let participants;
        if (data.action === 'reconcile') {
          if (!await queue.current(session.owner, 'activity:' + session.instance, session.launch, data.connection)) return reply({ error: 'This Activity connection has ended.' }, 409);
          const checkedBefore = Date.now();
          const users = await auth.activityParticipants(env, session.instance);
          if (!users) return reply({ error: 'Discord could not verify the Activity.' }, 503);
          participants = { users, checkedBefore };
        }
        try {
          const result = await queue.lobby(session.owner, 'activity:' + session.instance,
            { name: session.name || 'Player', avatar: session.avatar || null, launch: session.launch, issued: session.issued, expires: session.expires * 1000 }, data, participants);
          return reply(result, result.error ? 409 : 200);
        }
        catch (error) { return reply({ error: error.message }, 409); }
      }
      const activityConnection = request.headers.get('X-Ubu-Connection') || url.searchParams.get('connection') || '';
      if (path.startsWith('/api/ububall') && session.instance) {
        const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
        if (!uuid.test(activityConnection) || !await queue.current(session.owner, 'activity:' + session.instance, session.launch || '', activityConnection)) {
          return reply({ error: 'This Activity connection has ended.' }, 409);
        }
      }
      if (path === '/api/ububall/queue' && request.method === 'POST') {
        let data;
        try { data = await body(request); } catch { return reply({ error: 'Invalid queue request.' }, 400); }
        if (!data || typeof data !== 'object' || Array.isArray(data) ||
          !['public', 'friends'].includes(data.queue) || !['enter', 'poll', 'cancel', 'ack'].includes(data.action) ||
          (data.action === 'ack' ? typeof data.id !== 'string' || !uuid.test(data.id) : Object.hasOwn(data, 'id')) ||
          Object.keys(data).some(key => !['queue', 'action', 'id', 'instance'].includes(key))) {
          return reply({ error: 'Invalid queue request.' }, 400);
        }
        let scope = 'public';
        if (data.queue === 'friends') {
          if (!session.instance || data.instance !== session.instance || !auth.validInstance(data.instance)) return reply({ error: 'Open this queue inside a Discord Activity.' }, 403);
          if (data.action === 'enter' && !await auth.activityMember(env, data.instance, session.owner)) {
            return reply({ error: 'Join this Activity in Discord first.' }, 403);
          }
          scope = 'activity:' + data.instance;
        }
        const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
        const result = await queue.update(session.owner, Boolean(session.guest), scope, data.action, data.id ?? null,
          session.instance ? { instance: session.instance, launch: session.launch, connection: activityConnection } : null);
        return result.status === 'closed' ? reply({ error: 'This Activity connection has ended.' }, 409) : reply(result);
      }
      if (path === '/api/ububall/activity-watch' && request.method === 'GET') {
        const instance = url.searchParams.get('instance');
        if (!session.instance || instance !== session.instance || !await auth.activityMember(env, instance, session.owner)) {
          return reply({ error: 'Join this Activity in Discord first.' }, 403);
        }
        const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
        return reply(await queue.watch('activity:' + instance));
      }
      const createArcade = path === '/api/ububall/arcade';
      if ((path === '/api/ububall' || createArcade) && request.method === 'POST') {
        let data;
        try { data = await body(request); } catch { return reply({ error: 'Invalid match request.' }, 400); }
        if (!createArcade && (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.mode !== 'string' || Object.keys(data).some(k => !['mode', 'team', 'side'].includes(k)))) return reply({ error: 'Invalid match request.' }, 400);
        const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
        const clientIp = request.headers.get('CF-Connecting-IP') || 'local';
        if (!await queue.allow('match:' + session.owner, 10, 60000) ||
            (session.guest && !await queue.allow('guest-match:' + clientIp, 15, 60000))) {
          return reply({ error: 'Too many matches created. Try again shortly.' }, 429);
        }
        const id = crypto.randomUUID();
        const rooms = createArcade ? env.ARCADE : env.UBUBALL;
        const response = await rooms.get(rooms.idFromName(id)).fetch(new Request('https://match/create', {
          method: 'POST', headers: { 'X-Match-Owner': session.owner, 'X-Match-Guest': session.guest ? '1' : '', 'X-Match-Name': encodeURIComponent(session.name || ''), 'X-Match-Instance': session.instance || '', 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        }));
        const result = await response.json();
        return reply(response.ok ? { id, ...result } : result, response.status);
      }
      if (match) {
        const [, id, action] = match, activityWatch = action.startsWith('activity-watch-');
        if (action === 'socket-ticket') {
          if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
          if (session.instance) return reply({ error: 'Socket tickets are only used outside Discord Activities.' }, 400);
          return reply({ ticket: await auth.issueSocketTicket(session, id, env, Boolean(arcade)) });
        }
        const socket = action === 'socket' || action === 'activity-watch-socket';
        const get = action === 'state' || socket || activityWatch;
        if (activityWatch && !session.instance) return reply({ error: 'Open this match inside its Discord Activity.' }, 403);
        if (request.method !== (get ? 'GET' : 'POST')) return reply({ error: 'Method not allowed.' }, 405);
        // Browser sockets cannot carry custom CSRF headers; enforce the exact Origin instead.
        const socketOrigin = socket ? auth.requestOrigin(env, session, request) : null;
        if (socket && (!socketOrigin || request.headers.get('Origin') !== socketOrigin)) return reply({ error: 'Invalid socket origin.' }, 403);
        let data;
        if (!get) { try { data = await body(request, 2048); } catch { return reply({ error: 'Invalid match request.' }, 400); } }
        const allowAlias = !get || socket || request.headers.get('X-Ubu-CSRF') === session.csrf;
        if (arcade && socket && request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reply({ error: 'Expected WebSocket.' }, 400);
        const rooms = arcade ? env.ARCADE : env.UBUBALL;
        const expires = arcade && session.purpose === 'arcade-socket' ? session.sessionExpires : session.expires;
        const matchRes = await rooms.get(rooms.idFromName(id)).fetch(new Request('https://match/' + (activityWatch ? action.slice(9) : action), {
          method: request.method,
          headers: { 'X-Match-Owner': session.owner, 'X-Match-Guest': session.guest ? '1' : '', 'X-Match-Alias': allowAlias ? (session.alias || '') : '',
            'X-Match-Name': encodeURIComponent(session.name || ''), 'X-Match-Instance': session.instance || '',
            'X-Match-Expires': expires ? String(expires * 1000) : '',
            'X-Match-Connection': activityConnection,
            ...(activityWatch ? { 'X-Match-Activity': session.instance } : {}),
            'Content-Type': 'application/json', ...(socket ? { Upgrade: 'websocket' } : {}) },
          body: get ? undefined : JSON.stringify(data)
        }));
        return withCors(matchRes, cors);
      }
      if (session.guest) return reply({ error: 'Sign in with Discord to use the mint.' }, 403);
      const config = configuration(env);
      const registry = env.MINT.get(env.MINT.idFromName(config.mint));
      if (request.method === 'POST' && ['/api/redeem', '/api/admin', '/api/admin/art', '/api/admin/audio', '/api/edition-art'].includes(path)) {
        const admin = path.startsWith('/api/admin');
        if (admin && !administrator(env, session.owner)) return reply({ error: 'Administrator access required.' }, 403);
        if (path === '/api/admin/audio') {
          if (!env.EDITION_ART) return reply({ error: 'Audio storage is not configured.' }, 503);
          const length = Number(request.headers.get('Content-Length')), frames = (length - 44) / 4;
          if (request.headers.get('Content-Type') !== 'audio/wav' || !Number.isInteger(frames) || frames < 1 || frames > editionData.maxFrames)
            return reply({ error: 'Select up to 30 seconds of audio.' }, 400);
          const bytes = new Uint8Array(await request.arrayBuffer());
          if (bytes.length !== length || !editionData.wavHeader(frames).every((b, i) => bytes[i] === b))
            return reply({ error: 'Invalid audio format.' }, 400);
          const hash = await editionData.hash(bytes);
          await env.EDITION_ART.put('audio/' + hash, bytes, { httpMetadata: { contentType: 'audio/wav' } });
          return reply({ hash });
        }
        if (path === '/api/admin/art') {
          // The workbench decodes and re-encodes every input, stripping metadata.
          if (!env.EDITION_ART) return reply({ error: 'Artwork storage is not configured.' }, 503);
          if (request.headers.get('Content-Type') !== 'image/png' || !(Number(request.headers.get('Content-Length')) <= 5 * 1024 * 1024) ||
              !request.headers.has('Content-Length')) return reply({ error: 'Expected a PNG up to 5 MiB.' }, 400);
          const bytes = new Uint8Array(await request.arrayBuffer());
          const view = new DataView(bytes.buffer);
          if (bytes.length < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
              view.getUint32(12) !== 0x49484452 || !view.getUint32(16) || view.getUint32(16) > 1024 ||
              view.getUint32(20) !== view.getUint32(16)) return reply({ error: 'Expected a square PNG up to 1024 px.' }, 400);
          const hash = await editionData.hash(bytes);
          await env.EDITION_ART.put(hash, bytes, { httpMetadata: { contentType: 'image/png' } });
          return reply({ hash });
        }
        if (!admin) {
          const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
          const scope = path === '/api/redeem' ? 'redeem' : 'edition-art';
          if (!await queue.allow(scope + ':' + session.owner, 30, 60000) ||
              !await queue.allow(scope + '-ip:' + (request.headers.get('CF-Connecting-IP') || 'local'), 180, 60000)) {
            return reply({ error: 'Too many attempts. Try again in a minute.' }, 429);
          }
        }
        let data;
        try { data = await body(request, admin ? 65536 : 1024); } catch {}
        if (!data || typeof data !== 'object' || Array.isArray(data)) return reply({ error: 'Invalid request.' }, 400);
        const result = await registry.editionAction(session.owner, admin, data, path === '/api/edition-art');
        if (path === '/api/edition-art' && !result.error) await refreshLobbyAvatar(env, session.owner);
        return reply(result, result.status || 200);
      }
      if (path === '/api/ubus' && request.method === 'GET') {
        const hasSerials = url.searchParams.has('serials');
        const hasAfter = url.searchParams.has('after');
        if (hasSerials && hasAfter) return reply({ error: 'Cannot combine serials and after parameters.' }, 400);
        if (hasSerials) {
          const allSerials = url.searchParams.getAll('serials');
          if (allSerials.length !== 1) return reply({ error: 'Provide three different ubu serials.' }, 400);
          const raw = allSerials[0] || '';
          const serials = raw ? raw.split(',') : [];
          const result = await registry.lineup(session.owner, serials);
          return reply(result, result.status || 200);
        }
        const result = await registry.collection(session.owner, url.searchParams.get('after') || '');
        return reply(result, result.status || 200);
      }
      if (path === '/api/avatar' && request.method === 'GET') return reply({ avatar: await registry.avatar(session.owner) });
      if (path === '/api/avatar' && request.method === 'POST') {
        let data;
        try { data = await body(request, 64); } catch { return reply({ error: 'Invalid avatar request.' }, 400); }
        const result = await registry.setAvatar(session.owner, data);
        if (!result.error) await refreshLobbyAvatar(env, session.owner);
        return reply(result, result.status || 200);
      }
      if (path === '/api/teams' && request.method === 'GET') return reply(await registry.teams(session.owner));
      if (path === '/api/teams' && request.method === 'POST') {
        let data;
        try { data = await body(request, 16384); } catch { return reply({ error: 'Invalid saved teams body.' }, 400); }
        const result = await registry.saveTeams(session.owner, data);
        return reply(result, result.status || 200);
      }
      if (path === '/api/favorites' && request.method === 'POST') {
        let data;
        try { data = await body(request, 2048); } catch { return reply({ error: 'Invalid favorite request body.' }, 400); }
        const result = await registry.favorite(session.owner, data);
        return reply(result, result.status || 200);
      }
      if (path === '/api/starter' && request.method === 'GET') return reply(await registry.starterStatus(session.owner));
      if (path === '/api/starter' && request.method === 'POST') {
        let data;
        try { data = await body(request); } catch { return reply({ error: 'Choose a starter pack.' }, 400); }
        const result = await registry.claimStarter(session.owner, data?.kind);
        return reply(result, result.status || 200);
      }
      if ((path === '/api/packs' || path === '/api/mint') && request.method === 'POST') {
        let data;
        try { data = await body(request); } catch { return reply({ error: 'Provide a JSON request ID; maximum body size is 512 bytes.' }, 400); }
        const allowed = path === '/api/packs' ? ['request'] : ['request', 'choice'];
        if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => !allowed.includes(key)) ||
            typeof data.request !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(data.request) ||
            (Object.hasOwn(data, 'choice') && (typeof data.choice !== 'string' || !ID.test(data.choice)))) return reply({ error: 'Provide a valid request ID and pack choice.' }, 400);
        const result = path === '/api/packs' ? await registry.offer(session.owner, data.request) : await registry.issue(session.owner, data.request, data.choice);
        return reply(result, result.status || 200, result.status === 503 ? { 'Retry-After': '2' } : {});
      }
      return reply({ error: 'Endpoint not found.' }, 404);
    } catch (error) {
      console.error(error);
      const service = path.startsWith('/api/ububall') ? 'Online play' : 'Mint service';
      return reply({ error: `${service} unavailable. Retry the same request.` }, 503, { 'Retry-After': '2' });
    }
  }
};
