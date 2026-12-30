import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness } from 'wrangler';
import { login, callback, activityLogin, session as activitySession, revocationKey } from '../server/auth.mjs';
import file from '../shared/ubu-file.js';
import ubu from '../shared/ubu.js';
import editions from '../shared/editions.js';
import designs from '../shared/pack-design.js';
import rules from '../shared/ububall-rules.js';

test('Cloudflare Worker, assets, OAuth sessions and SQLite Durable Object', { timeout: 60000 }, async t => {
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const privateKey = await crypto.subtle.exportKey('jwk', keys.privateKey);
  const env = {
    ORIGIN: 'http://127.0.0.1', LEGACY_ORIGIN: 'https://localhost:8443', DISCORD_CLIENT_ID: '123', DISCORD_CLIENT_SECRET: 'test-only', DISCORD_ACTIVITY_BOT_TOKEN: 'test-bot',
    SESSION_SECRET: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'),
    MINT_ID: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), MINT_KEY_ID: 'test-1',
    MINT_PUBLIC_KEYS: JSON.stringify({ 'test-1': privateKey.x }), MINT_PRIVATE_KEYS: JSON.stringify({ 'test-1': privateKey }),
    BATCH_SIZE: '10', LIFETIME_MINT_LIMIT: '1'
  };
  const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc', vars: {
    UBU_ADMIN_IDS: '987001,987002', ORIGIN: env.ORIGIN, LEGACY_ORIGIN: env.LEGACY_ORIGIN, MINT_ID: env.MINT_ID, MINT_KEY_ID: env.MINT_KEY_ID, MINT_PUBLIC_KEYS: env.MINT_PUBLIC_KEYS,
    DISCORD_CLIENT_ID: env.DISCORD_CLIENT_ID, BATCH_SIZE: env.BATCH_SIZE, LIFETIME_MINT_LIMIT: env.LIFETIME_MINT_LIMIT
  }, secrets: { PACK_RECOVERY_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
    SESSION_SECRET: env.SESSION_SECRET, MINT_PRIVATE_KEYS: env.MINT_PRIVATE_KEYS, DISCORD_CLIENT_SECRET: env.DISCORD_CLIENT_SECRET,
    DISCORD_ACTIVITY_BOT_TOKEN: env.DISCORD_ACTIVITY_BOT_TOKEN } }] });
  t.after(() => server.close());
  await server.listen();
  const fetch = (path, options) => server.fetch(env.ORIGIN + path, options);
  async function signedIn(owner) {
    const start = await login(new Request(env.ORIGIN + '/auth/discord'), env);
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const response = await callback(new Request(env.ORIGIN + '/auth/callback?code=fixture&state=' + state, {
      headers: { Cookie: start.headers.get('Set-Cookie').split(';')[0] }
    }), env, async url => Response.json(url.endsWith('/token') ? { access_token: 'test-only', token_type: 'Bearer' } : { id: owner }));
    const cookie = response.headers.getSetCookie().find(c => c.startsWith('__Host-ubu-session=')).split(';')[0];
    const sessionRes = await fetch('/api/session', { headers: { Cookie: cookie } });
    assert.match(sessionRes.headers.get('Set-Cookie') || '', /Max-Age=34560000/);
    const session = await sessionRes.json();
    return { cookie, csrf: session.csrf };
  }
  const user = await signedIn('123456789012345678');
  const headers = { Cookie: user.cookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': user.csrf, 'Content-Type': 'application/json' };
  const offer = (request, h = headers) => fetch('/api/packs', { method: 'POST', headers: h, body: JSON.stringify({ request }) });
  const starter = (kind, h = headers) => fetch('/api/starter', { method: 'POST', headers: h, body: JSON.stringify({ kind }) });
  const select = (request, choice, h = headers) => fetch('/api/mint', { method: 'POST', headers: h, body: JSON.stringify({ request, choice }) });
  async function issue(request, h = headers) {
    await starter('daily', h); // The daily pack comes before regular packs.
    const response = await offer(request, h);
    if (!response.ok) return response;
    const data = await response.json();
    return select(data.request, data.completed ? undefined : data.choices[0].choice, h);
  }
  async function readyIssue(request) {
    const deadline = Date.now() + 20000;
    while (true) {
      const response = await issue(request);
      if (response.status !== 503 || Date.now() >= deadline) return response;
      await response.text();
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  await t.test('server-side files are blocked and /api/config exposes only public keys without caching', async () => {
    for (const path of ['/worker.mjs', '/.dev.vars', '/state/mint.sqlite']) assert.equal((await fetch(path)).status, 404);
    const response = await fetch('/api/config'), config = await response.json();
    assert.equal(config.lifetimeLimit, 1); assert.equal(config.keys['test-1'], privateKey.x);
    assert.ok(!JSON.stringify(config).includes(privateKey.d));
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  });
  await t.test('legacy hostname keeps same-origin login and guest sessions without accepting cross-host writes', async () => {
    const legacy = env.LEGACY_ORIGIN;
    const worker = await server.getWorker().getExport();
    const atLegacy = (path, init) => worker.fetch(new Request(legacy + path, init));
    const start = await atLegacy('/auth/discord?return=/collection', { redirect: 'manual' });
    assert.equal(start.status, 302, start.status === 302 ? undefined : await start.text());
    assert.equal(new URL(start.headers.get('Location')).searchParams.get('redirect_uri'), legacy + '/auth/callback');
    const signed = await atLegacy('/api/session', { headers: { Cookie: user.cookie } });
    assert.equal((await signed.json()).owner, '123456789012345678');
    const guest = await atLegacy('/api/guest', { method: 'POST', headers: { Origin: legacy } });
    assert.equal(guest.status, 200, guest.status === 200 ? undefined : await guest.text());
    assert.equal((await guest.json()).guest, true);
    const guestHeaders = { Cookie: guest.headers.get('Set-Cookie').split(';')[0] };
    const session = await (await atLegacy('/api/session', { headers: guestHeaders })).json();
    const logout = (origin) => atLegacy('/api/logout', {
      method: 'POST', headers: { ...guestHeaders, Origin: origin, 'X-Ubu-CSRF': session.csrf }
    });
    assert.equal((await logout(env.ORIGIN)).status, 403);
    assert.equal((await logout(legacy)).status, 200);
  });
  await t.test('public mint endpoint rejects missing auth, CSRF, forged owner and oversized input', async () => {
    const unauthenticated = await fetch('/api/mint', { method: 'POST' });
    assert.equal(unauthenticated.status, 401);
    assert.equal((await fetch('/api/mint', { method: 'POST', headers: { Cookie: user.cookie } })).status, 403);
    assert.equal((await fetch('/api/mint', { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' } })).status, 403);
    for (const body of [JSON.stringify({ request: 'a'.repeat(16), owner: 'attacker' }), ' '.repeat(513), '{']) {
      assert.equal((await fetch('/api/mint', { method: 'POST', headers, body })).status, 400);
    }
    const response = await fetch('/auth/callback?code=x&state=forged');
    assert.equal(response.status, 400);
    assert.equal((await select('unoffered_request_1')).status, 409);
    assert.equal((await fetch('/api/packs', { method: 'POST' })).status, 401);
    assert.equal((await offer('offer_request_0001', { ...headers, 'X-Ubu-CSRF': 'wrong' })).status, 403);
    assert.equal((await fetch('/api/packs', { method: 'POST', headers, body: JSON.stringify({ request: 'offer_request_0001', dna: 'forged' }) })).status, 400);
  });
  let firstCertificates, dailyCertificates;
  await t.test('starter packs are private to the account, exactly-once and come before regular packs', async () => {
    assert.equal((await fetch('/api/starter')).status, 401);
    assert.equal((await starter('daily', { ...headers, 'X-Ubu-CSRF': 'wrong' })).status, 403);
    assert.equal((await starter('bonus')).status, 400);
    const status = await (await fetch('/api/starter', { headers })).json();
    assert.equal(status.signup, true); assert.equal(status.daily, true); assert.equal(status.tour, true);
    assert.ok(status.seconds > 0 && status.seconds <= 86400);
    const blocked = await offer('first_request_0001');
    assert.equal(blocked.status, 409); assert.match((await blocked.json()).error, /Bonus Pack/);
    const attempts = await Promise.all(Array.from({ length: 4 }, () => starter('daily')));
    const packs = await Promise.all(attempts.map(response => response.json()));
    for (const pack of packs) assert.deepEqual(pack, packs[0]);
    dailyCertificates = packs[0].certificates;
    assert.equal(dailyCertificates.length, 3);
    for (const text of dailyCertificates) assert.equal((await file.read(text, { resolveKey: () => keys.publicKey })).type, 'signed');
    const after = await (await fetch('/api/starter', { headers })).json();
    assert.equal(after.signup, true); assert.equal(after.daily, false);
  });
  await t.test('alarms prepare batches and concurrent retries return one verified issuance', async () => {
    const preparing = await issue('first_request_0001');
    assert.equal(preparing.status, 503); assert.equal(preparing.headers.get('Retry-After'), '2');
    let offered;
    const deadline = Date.now() + 20000;
    do {
      const response = await offer('first_request_0001');
      if (response.ok) { offered = await response.json(); break; }
      assert.equal(response.status, 503);
      await response.text(); await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.ok(offered);
    assert.equal(offered.choices.length, 3);
    assert.ok(!JSON.stringify(offered).includes('dna'));
    await server.getWorker().evictDurableObject('MINT', { name: env.MINT_ID });
    assert.deepEqual(await (await offer('different_request_0001')).json(), offered);
    const outsider = await signedIn('345678901234567890');
    assert.equal((await select(offered.request, offered.choices[0].choice, { ...headers, Cookie: outsider.cookie, 'X-Ubu-CSRF': outsider.csrf })).status, 409);
    const ready = await select(offered.request, offered.choices[0].choice);
    assert.equal(ready.status, 200, await ready.clone().text());
    firstCertificates = (await ready.json()).certificates;
    assert.equal(firstCertificates.length, 5);
    for (const text of firstCertificates) assert.equal((await file.read(text, { resolveKey: () => keys.publicKey })).type, 'signed');
    assert.equal((await select(offered.request, offered.choices[1].choice)).status, 409);
    const retries = await Promise.all(Array.from({ length: 8 }, () => issue('first_request_0001')));
    for (const retry of retries) assert.deepEqual((await retry.json()).certificates, firstCertificates);
    const collection = await (await fetch('/api/ubus', { headers })).json();
    assert.equal(collection.ubus.length, 8);
    const storage = await server.getWorker().getDurableObjectStorage('MINT', { name: env.MINT_ID });
    assert.equal((await storage.exec('SELECT remaining FROM mint_state'))[0].remaining, 3);
    assert.equal((await storage.exec('SELECT COUNT(*) AS count FROM issued'))[0].count, 8);
  });
  await t.test('collection pages and owner-backed favorites survive reloads and reject cross-account writes', async () => {
    const readCollection = async (after = '') => {
      const response = await fetch('/api/ubus' + (after ? '?after=' + after : ''), { headers });
      assert.equal(response.status, 200);
      return response.json();
    };
    const serials = [...firstCertificates, ...dailyCertificates].map(text => JSON.parse(text).serial);
    const recent = await readCollection();
    assert.deepEqual(recent.ubus.map(row => row.serial), [...serials].sort().reverse());
    const middle = recent.ubus[2].serial;
    assert.deepEqual((await readCollection(middle)).ubus.map(row => row.serial),
      recent.ubus.slice(3).map(row => row.serial));
    assert.equal((await fetch('/api/ubus?after=000000999999', { headers })).status, 400);
    assert.equal((await fetch('/api/ubus?after=not-a-serial', { headers })).status, 400);

    // Bounded 3-serial lineup check: preserves slot order, verifies signed ownership, and hides unowned/missing/pending rows.
    const requested = [serials[2], serials[0], serials[1]];
    const lineupRes = await fetch('/api/ubus?serials=' + requested.join(','), { headers });
    assert.equal(lineupRes.status, 200);
    assert.equal(lineupRes.headers.get('Cache-Control'), 'no-store');
    const lineup = await lineupRes.json();
    assert.equal(lineup.complete, true);
    assert.deepEqual(lineup.ubus.map(row => row.serial), requested);
    for (const row of lineup.ubus) {
      assert.equal(Object.hasOwn(row, 'favorite'), false);
      const verified = await file.read(row.certificate, { allowUnsigned: false, resolveKey: () => keys.publicKey });
      assert.equal(verified.certificate.serial, row.serial);
    }
    const missingRes = await fetch(`/api/ubus?serials=${requested[0]},000000999999,${requested[2]}`, { headers });
    assert.equal(missingRes.status, 200);
    const missingLineup = await missingRes.json();
    assert.equal(missingLineup.complete, false);
    assert.deepEqual(missingLineup.ubus.map(row => row.serial), [requested[0], requested[2]]);
    assert.equal((await fetch(`/api/ubus?serials=${requested.join(',')}`)).status, 401);
    assert.equal((await fetch(`/api/ubus?serials=${requested.slice(0, 2).join(',')}`, { headers })).status, 400);
    assert.equal((await fetch(`/api/ubus?serials=${requested[0]},${requested[0]},${requested[1]}`, { headers })).status, 400);
    assert.equal((await fetch(`/api/ubus?serials=${requested[0]},not-a-serial,${requested[1]}`, { headers })).status, 400);
    assert.equal((await fetch(`/api/ubus?serials=${requested.join(',')}&after=${middle}`, { headers })).status, 400);
    assert.equal((await fetch(`/api/ubus?serials=${requested.join(',')}&serials=${requested.join(',')}`, { headers })).status, 400);

    const storage = await server.getWorker().getDurableObjectStorage('MINT', { name: env.MINT_ID });
    const setAvatar = (serial, h = headers) => fetch('/api/avatar', { method: 'POST', headers: h, body: JSON.stringify({ serial }) });
    const pendingCert = (await storage.exec('SELECT certificate FROM issued WHERE serial=?', requested[1]))[0].certificate;
    await storage.exec('UPDATE issued SET certificate=NULL WHERE serial=?', requested[1]);
    try {
      assert.equal((await setAvatar(requested[1])).status, 404);
      const pendingRes = await fetch('/api/ubus?serials=' + requested.join(','), { headers });
      assert.equal(pendingRes.status, 200);
      const pendingLineup = await pendingRes.json();
      assert.equal(pendingLineup.complete, false);
      assert.deepEqual(pendingLineup.ubus.map(row => row.serial), [requested[0], requested[2]]);
    } finally {
      await storage.exec('UPDATE issued SET certificate=? WHERE serial=?', pendingCert, requested[1]);
    }

    const favorite = (data, h = headers) => fetch('/api/favorites', {
      method: 'POST', headers: h, body: JSON.stringify(data)
    });
    const target = [...serials].sort()[0];
    assert.equal((await favorite({ serial: target, favorite: true })).status, 200);
    assert.equal((await favorite({ serial: target, favorite: true })).status, 200);
    assert.equal((await favorite({ serial: [target], favorite: true })).status, 400);
    assert.equal((await favorite({ serial: 100000000000, favorite: true })).status, 400);
    let favorites = await readCollection();
    assert.deepEqual(favorites.ubus.filter(row => row.favorite).map(row => row.serial), [target]);
    const another = [...serials].sort()[1];
    assert.equal((await favorite({ serials: [another, '000000999999'] })).status, 200);
    favorites = await readCollection();
    assert.deepEqual(favorites.ubus.filter(row => row.favorite).map(row => row.serial).sort(), [target, another].sort());

    const other = await signedIn('234567890123456789');
    const outsider = { ...headers, Cookie: other.cookie, 'X-Ubu-CSRF': other.csrf };
    assert.equal((await setAvatar(target, outsider)).status, 404);
    assert.equal((await setAvatar(target, { ...headers, 'X-Ubu-CSRF': 'wrong' })).status, 403);
    assert.equal((await setAvatar([target])).status, 400);
    const chosen = (await (await setAvatar(target)).json()).avatar;
    assert.equal(chosen.serial, target);
    assert.deepEqual(Object.keys(chosen.portrait).sort(), ['face', 'grade']);
    assert.equal((await (await fetch('/api/avatar', { headers: outsider })).json()).avatar, null);
    assert.equal((await favorite({ serial: target, favorite: false }, outsider)).status, 404);
    assert.equal((await fetch('/api/ubus', { headers: outsider })).status, 200);
    const outsiderLineup = await (await fetch('/api/ubus?serials=' + requested.join(','), { headers: outsider })).json();
    assert.deepEqual(outsiderLineup, { ubus: [], complete: false });
    assert.equal((await favorite({ serial: target, favorite: false }, { ...headers, 'X-Ubu-CSRF': 'wrong' })).status, 403);
    assert.equal((await favorite({ serials: [target, 'not-a-serial'] })).status, 400);
    const teams = { teams: [{ name: 'First', slots: serials.slice(0, 3).map(serial => ({ serial, super: null })) }], last: null };
    const postTeams = (data, h = headers) => fetch('/api/teams', { method: 'POST', headers: h, body: JSON.stringify(data) });
    assert.deepEqual(await (await fetch('/api/teams', { headers })).json(), { teams: [], last: null });
    assert.equal((await postTeams(teams)).status, 200);
    assert.equal((await postTeams(teams, outsider)).status, 400);
    assert.equal((await postTeams(teams, { ...headers, 'X-Ubu-CSRF': 'wrong' })).status, 403);
    assert.deepEqual(await (await fetch('/api/teams', { headers: outsider })).json(), { teams: [], last: null });
    await server.getWorker().evictDurableObject('MINT', { name: env.MINT_ID });
    assert.deepEqual(await (await fetch('/api/teams', { headers })).json(), teams);
    assert.deepEqual((await (await fetch('/api/avatar', { headers })).json()).avatar, chosen);
    assert.deepEqual(await (await setAvatar(null)).json(), { avatar: null });
    favorites = await readCollection();
    assert.equal(favorites.ubus.filter(row => row.favorite).length, 2);
    assert.equal((await favorite({ serial: target, favorite: false })).status, 200);
    favorites = await readCollection();
    assert.equal(favorites.ubus.find(row => row.serial === target).favorite, false);
  });
  await t.test('concurrent new requests respect lifetime limit and collections are private', async () => {
    const other = await signedIn('234567890123456789');
    const otherHeaders = { ...headers, Cookie: other.cookie, 'X-Ubu-CSRF': other.csrf };
    const empty = await (await fetch('/api/ubus', { headers: otherHeaders })).json(); assert.equal(empty.ubus.length, 0);
    // The first owner's pack issuance already consumes their lifetime allowance.
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => issue('over_limit_request_' + i)));
    assert.ok(results.every(r => r.status === 403));
    const otherResult = await issue('other_owner_request_1', otherHeaders);
    assert.equal(otherResult.status, 200);
    const collection = await (await fetch('/api/ubus', { headers: otherHeaders })).json(); assert.equal(collection.ubus.length, 8);
    const refresh = await fetch('/api/session/refresh', { method: 'POST', headers: otherHeaders });
    assert.equal(refresh.status, 200);
    const refreshed = await refresh.json();
    assert.equal(refreshed.owner, '234567890123456789');
    assert.match(refresh.headers.get('Set-Cookie') || '', /Max-Age=34560000/);
    const logout = await fetch('/api/logout', { method: 'POST', headers });
    assert.equal(logout.status, 200); assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  });
  await t.test('only configured admins can publish art and distribute packs, one account wins the last use', async () => {
    const admin = await signedIn('987002'), other = await signedIn('987003');
    const as = s => ({ ...headers, Cookie: s.cookie, 'X-Ubu-CSRF': s.csrf });
    const call = (body, h = as(admin), path = '/api/admin') => fetch(path, { method: 'POST', headers: h, body: JSON.stringify(body) });
    assert.equal((await fetch('/admin', { headers })).status, 403);
    const page = await fetch('/admin', { headers: as(admin) });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('Cache-Control'), /no-store/);
    assert.equal((await call({ action: 'list' }, headers)).status, 403);
    assert.equal((await call({ action: 'list' }, { ...as(admin), 'X-Ubu-CSRF': 'invalid' })).status, 403);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const upload = h => fetch('/api/admin/art', { method: 'POST', headers: { ...h, 'Content-Type': 'image/png' }, body: png });
    assert.equal((await upload(headers)).status, 403);
    const { hash } = await (await upload(as(admin))).json();
    const wav = Buffer.concat([editions.wavHeader(320), Buffer.alloc(1280)]);
    const audio = (h, body = wav) => fetch('/api/admin/audio', {
      method: 'POST', headers: { ...h, 'Content-Type': 'audio/wav' }, body
    });
    assert.equal((await audio(as(other))).status, 403);
    assert.equal((await audio(as(admin), Buffer.alloc(wav.length))).status, 400);
    const clip = { hash: (await (await audio(as(admin))).json()).hash, loop: false };
    assert.equal(clip.hash, await editions.hash(wav));
    assert.deepEqual(Buffer.from(await (await fetch('/api/audio/' + clip.hash)).arrayBuffer()), wav);
    assert.deepEqual(Buffer.from(await (await fetch('/api/art/' + hash)).arrayBuffer()), png);
    const { id } = await (await call({ action: 'edition', name: 'Frost', rule: { mode: 'random' }, supply: null, front: hash, back: null })).json();
    const print = { ...designs.defaults(), layers: [{ ...designs.layer('image'), image: hash }] };
    const pack = { action: 'pack', name: 'Snow', items: [id], wrapper: null, cap: null, repeat: false,
      print, poster: hash, preview: true, social: 'pack' };
    const { id: release } = await (await call(pack)).json();
    const spec = { action: 'codes', release, count: 1, cap: 1, target: null, expires: null, sensitive: false };
    const issueCode = async () => (await (await call(spec)).json()).codes[0].text;
    const [issued] = (await (await call({ ...spec, recover: true })).json()).codes;
    const code = issued.text;
    assert.match(code, /^[a-z]{6}(-[a-z]{6}){2}$/);
    const recover = { action: 'recover', release, id: issued.id };
    assert.equal((await call(recover, as(other))).status, 403);
    assert.deepEqual(await (await call(recover)).json(), issued);
    const publicPage = await fetch('/redeem/' + code);
    assert.equal(publicPage.headers.get('Referrer-Policy'), 'no-referrer');
    assert.match(publicPage.headers.get('Cache-Control'), /no-store/);
    const html = await publicPage.text();
    assert.ok(html.includes('Snow') && html.includes(hash) && !html.includes(code) && !html.includes(id));
    const revision = { action: 'revise-print', release, base: 1, print: { ...print, shape: 'egg' }, poster: hash };
    assert.equal((await call({ ...revision, items: [] })).status, 400);
    assert.equal((await call({ ...revision, print: { ...print, audio: 'outside' } })).status, 400);
    assert.equal((await call(revision)).status, 200);
    assert.equal((await call(revision)).status, 400);
    assert.deepEqual((await (await call({ action:'print',release,version:1 })).json()).print, print);
    const preview = await (await call({ code, open:false }, as(other), '/api/redeem')).json();
    assert.equal(preview.version,2);
    assert.equal(preview.print.shape,'egg');
    assert.equal((await call({ code, open:true, version:1 }, as(other), '/api/redeem')).status,400);
    const restore = { action:'restore-print', release, base:2, version:1 };
    assert.equal((await call(restore, as(other))).status,403);
    assert.equal((await call(restore)).status,200);
    assert.equal((await call(restore)).status,400);
    const restored = await (await call({action:'print', release})).json();
    assert.equal(restored.current,3);
    assert.deepEqual(restored.print,print);
    const hidden = await (await call({ ...pack, preview:false, social:'mystery' })).json();
    const [secret] = (await (await call({ ...spec, release:hidden.id, text:'Snow / 100%?' })).json()).codes;
    const hiddenPage = await (await fetch(new URL(designs.link(secret.text, env.ORIGIN)).pathname)).text();
    assert.ok(hiddenPage.includes('Mystery pack') && !hiddenPage.includes(hash) && !hiddenPage.includes('Snow'));
    assert.equal((await call({ ...recover, id:secret.id, release:hidden.id })).status,400);
    const claim = (s, text = code) => call({ code: text.toUpperCase(), open: true }, as(s), '/api/redeem');
    const results = await Promise.all([claim(admin), claim(other)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
    const winner = results[0].ok ? admin : other;
    const data = await results.find(r => r.ok).json();
    assert.deepEqual(await (await claim(winner)).json(), data);
    assert.equal((await claim(winner, await issueCode())).status, 400);
    const list = await (await fetch('/api/ubus', { headers: as(winner) })).json();
    assert.deepEqual(list.ubus[0].edition, data.editions[0]);
    assert.equal(data.editions[0].front, hash);
    const opponent = winner === admin ? other : admin;
    const serial = list.ubus[0].serial;
    const choose = (player, version) => call({ serial, version }, as(player), '/api/edition-art');
    const update = { action: 'revise', id, base: 1, front: hash, back: hash, expressions: { shoot: hash }, clip };
    assert.equal((await call(update, headers)).status, 403);
    assert.equal((await call(update)).status, 200);
    assert.equal((await choose(opponent, 1)).status, 400);
    assert.equal((await choose(winner, 1)).status, 200);
    const pinned = await (await fetch('/api/ubus', { headers: as(winner) })).json();
    assert.deepEqual(pinned.ubus[0].artwork, { latest: 2, pin: 1, revision: null });
    const { avatar } = await (await call({ serial }, as(winner), '/api/avatar')).json();
    assert.equal(avatar.portrait.front, hash);
    assert.equal(avatar.name, data.editions[0].name);
    assert.equal((await choose(winner, null)).status, 200);
    const revised = (await (await fetch('/api/avatar', { headers: as(winner) })).json()).avatar;
    assert.equal(revised.portrait.front, hash);
    assert.ok(!('clip' in revised.portrait) && !('expressions' in revised.portrait) && !('back' in revised.portrait));
    const created = await (await call({ mode: 'standard' }, as(winner), '/api/ububall')).json();
    const room = '/api/ububall/' + created.id;
    assert.equal((await call({}, as(opponent), room + '/join')).status, 200);
    for (const player of [winner, opponent]) {
      const h = as(player);
      const { ubus } = await (await fetch('/api/ubus', { headers: h })).json();
      const team = ubus.sort((a, b) => Number(!!b.edition) - Number(!!a.edition)).slice(0, 3);
      const selection = { serials: team.map(u => u.serial), supers: team.map(u => ubu.decode(ubu.fromCode(JSON.parse(u.certificate).dna)).supers[0] % 8) };
      assert.equal((await call({ ...selection, edition: data.editions[0] }, h, room + '/team')).status, 400);
      assert.equal((await call(selection, h, room + '/team')).status, 200);
    }
    const state = async () => (await fetch(room + '/state', { headers: as(opponent) })).json();
    assert.equal((await state()).rosters[0], null);
    for (const player of [winner, opponent]) {
      const { webSocket } = await fetch(room + '/socket', { headers: { ...as(player), Upgrade: 'websocket' } });
      webSocket.accept();
      t.after(() => webSocket.close());
    }
    const view = await state();
    assert.deepEqual(view.rosters[0][0].edition, { name: 'Frost', front: hash, back: hash, expressions: { shoot: hash }, clip });
    assert.equal(view.rosters[0][0].serial, undefined);
  });

  await t.test('multi-chunk alarm preparation resumes after object eviction', async () => {
    const chunkedMint = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    await server.update(options => ({ workers: options.workers.map(worker => ({ ...worker,
      vars: { ...worker.vars, MINT_ID: chunkedMint, BATCH_SIZE: '205' }
    })) }));
    assert.equal((await issue('chunked_request_0001')).status, 503);
    const storage = await server.getWorker().getDurableObjectStorage('MINT', { name: chunkedMint });
    const deadline = Date.now() + 10000;
    let state;
    do {
      state = (await storage.exec('SELECT prepared, size FROM mint_state'))[0];
      if (state.prepared > 0) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (Date.now() < deadline);
    assert.equal(state.prepared, 100); assert.equal(state.size, 205);
    await server.getWorker().evictDurableObject('MINT', { name: chunkedMint });
    const ready = await readyIssue('chunked_request_0001');
    assert.equal(ready.status, 200, await ready.clone().text());
    const record = (await storage.exec('SELECT prepared, remaining, next_serial FROM mint_state'))[0];
    assert.equal(record.prepared, 205); assert.equal(record.remaining, 40); // 205/5 = 41 packs, 1 issued -> 40 packs remaining
    assert.equal(record.next_serial, 209); // The daily pack took three serials ahead of the batch.
  });
  await t.test('online invites enforce identity and ownership, hide drafts and persist authoritative turns', async () => {
    const guest = await signedIn('456789012345678901');
    const guestHeaders = { ...headers, Cookie: guest.cookie, 'X-Ubu-CSRF': guest.csrf };
    const post = (path, data, h = headers) => fetch(path, { method: 'POST', headers: h, body: JSON.stringify(data) });
    assert.equal((await fetch('/api/ububall', { method: 'POST' })).status, 401);
    assert.equal((await post('/api/ububall', { mode: 'standard' }, { ...headers, 'X-Ubu-CSRF': 'wrong' })).status, 403);
    assert.equal((await post('/api/ububall', { mode: 'standard', owner: 'forged' })).status, 400);
    assert.equal((await post('/api/ububall', { mode: 'standard', teams: 'owned' })).status, 400);
    assert.equal((await post('/api/ububall', [], guestHeaders)).status, 400);
    assert.equal((await post('/api/ububall', { mode: 'invalid' }, guestHeaders)).status, 400);
    // Invalid match creation requests must not open the caller's signup starter pack as a side effect.
    assert.equal((await (await fetch('/api/starter', { headers: guestHeaders })).json()).signup, true);
    const created = await post('/api/ububall', { mode: 'blitz' });
    assert.equal(created.status, 200, await created.clone().text());
    const { id } = await created.json(), base = '/api/ububall/' + id;
    assert.equal((await fetch(base + '/state', { headers: guestHeaders })).status, 400);
    assert.equal((await post(base + '/join', {}, guestHeaders)).status, 200);
    // Taking a seat opened the joining player's signup pack in the background.
    assert.equal((await (await fetch('/api/starter', { headers: guestHeaders })).json()).signup, false);
    assert.equal((await (await fetch('/api/ubus', { headers: guestHeaders })).json()).ubus.length, 3);
    const outsider = await signedIn('567890123456789012');
    assert.equal((await post(base + '/join', {}, { ...headers, Cookie: outsider.cookie, 'X-Ubu-CSRF': outsider.csrf })).status, 400);
    assert.equal((await (await fetch('/api/starter', { headers: { ...headers, Cookie: outsider.cookie, 'X-Ubu-CSRF': outsider.csrf } })).json()).signup, true);
    assert.equal((await fetch(base + '/socket', { headers: { ...headers, Upgrade: 'websocket', Origin: 'https://evil.example' } })).status, 403);
    async function connect(h, path = '/socket') {
      const response = await fetch(base + path, { headers: { ...h, Upgrade: 'websocket' } });
      assert.equal(response.status, 101, response.status === 101 ? '' : await response.text());
      const ws = response.webSocket, messages = [];
      ws.addEventListener('message', event => messages.push(JSON.parse(event.data))); ws.accept();
      return { ws, messages, async wait(predicate) {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const found = messages.find(predicate); if (found) return found;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.fail('Timed out waiting for match state: ' + JSON.stringify(messages.map(m => ({ type: m.type, phase: m.phase, error: m.error }))));
      } };
    }
    const hostSocket = await connect(headers), guestSocket = await connect(guestHeaders);
    t.after(() => { for (const s of [hostSocket, guestSocket]) { try { s.ws.close(); } catch {} } });
    hostSocket.ws.send('{"type":"ping"}');
    await hostSocket.wait(m => m.type === 'pong');
    for (const h of [headers, guestHeaders]) {
      const lobby = await (await fetch(base + '/state', { headers: h })).json();
      assert.equal(lobby.guestTeam, null);
      const { ubus } = await (await fetch('/api/ubus', { headers: h })).json(), team = ubus.slice(0, 3);
      const selection = { serials: team.map(e => e.serial), supers: team.map(e => ubu.decode(ubu.fromCode(JSON.parse(e.certificate).dna)).supers[0] % 8) };
      assert.equal((await post(base + '/team', { ...selection, dna: 'forged' }, h)).status, 400);
      assert.equal((await post(base + '/team', { supers: selection.supers }, h)).status, 400);
      assert.equal((await post(base + '/team', selection, h)).status, 200);
    }
    await hostSocket.wait(m => m.phase === 'plan');
    const watchOff = await (await post(base + '/allow-watch', { allowed: true })).json();
    assert.equal(watchOff.watchKey, null);
    assert.equal(watchOff.canShareWatch, false);
    assert.equal((await fetch(base + '/watch-state?key=' + crypto.randomUUID())).status, 404);
    const watchOn = await (await post(base + '/allow-watch', { allowed: true }, guestHeaders)).json();
    assert.ok(watchOn.watchKey);
    assert.equal(watchOn.canShareWatch, true);
    const watchQuery = '?key=' + watchOn.watchKey;
    const viewer = await connect({ Origin: env.ORIGIN }, '/watch-socket' + watchQuery);
    t.after(() => { try { viewer.ws.close(); } catch {} });
    const watching = await viewer.wait(m => m.phase === 'plan');
    assert.deepEqual(watching.connected, [true, true]);
    assert.equal(watching.spectator, true);
    assert.equal(Object.hasOwn(watching, 'moves'), false);
    assert.equal(Object.hasOwn(watching, 'guestTeam'), false);
    assert.equal(Object.hasOwn(watching, 'seat'), false);
    assert.ok(watching.rosters.flat().every(r => !Object.hasOwn(r, 'serial')));
    const moves = Array.from({ length: 3 }, () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false }));
    const hostMoves = structuredClone(moves); hostMoves[0].power = .25;
    hostSocket.ws.send(JSON.stringify({ type: 'moves', turn: 1, moves: hostMoves, lock: true }));
    // A lock-in sends only who has locked, to players only, and nobody's moves.
    const lockUpdate = await guestSocket.wait(m => m.type === 'patch' && m.locked[0]);
    assert.deepEqual(Object.keys(lockUpdate).sort(), ['canChangeRules', 'locked', 'now', 'revision', 'type']);
    // A delayed draft that crossed the lock gets the authoritative seat back.
    hostSocket.ws.send(JSON.stringify({ type: 'moves', turn: 1, moves, lock: false }));
    const settledLock = await hostSocket.wait(m => m.type === 'state' && m.phase === 'plan' && m.locked[0]);
    assert.deepEqual(settledLock.moves, hostMoves);
    const privateView = await (await fetch(base + '/state', { headers: guestHeaders })).json();
    assert.deepEqual(privateView.moves, moves); assert.equal(privateView.replay, null);
    assert.ok(!JSON.stringify(privateView).includes('123456789012345678'));
    viewer.ws.send(JSON.stringify({ type: 'moves', turn: 1, moves, lock: true }));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(viewer.messages.every(m => m.type !== 'patch' && !Object.hasOwn(m, 'moves')));
    guestSocket.ws.send(JSON.stringify({ type: 'moves', turn: 1, moves, lock: true }));
    const result = await hostSocket.wait(m => m.phase === 'resolving');
    assert.equal(result.game.turn, 2); assert.equal(result.replay.plans.length, 6);
    assert.equal(result.replay.initialBodies.length, 7);
    const observed = await viewer.wait(m => m.phase === 'resolving');
    assert.deepEqual(observed.replay.plans, result.replay.plans);
    const nextTurn = await hostSocket.wait(m => m.phase === 'plan' && m.turn === 2);
    assert.equal(nextTurn.locked[0], false);
    // Unlocked drafts persist across Durable Object hibernation/eviction, and missing sockets mark disconnected.
    const unlockedDraft = structuredClone(moves); unlockedDraft[1].power = .4;
    hostSocket.ws.send(JSON.stringify({ type: 'moves', turn: 2, moves: unlockedDraft, lock: false }));
    await new Promise(resolve => setTimeout(resolve, 30));
    const viewerClosed = new Promise(resolve => viewer.ws.addEventListener('close', e => resolve(e.code), { once: true }));
    const revoked = await (await post(base + '/allow-watch', { allowed: false })).json();
    assert.deepEqual(revoked.connected, [true, true]);
    assert.equal(await viewerClosed, 4003);
    assert.equal((await fetch(base + '/watch-state' + watchQuery)).status, 404);
    guestSocket.ws.close();
    const paused = await hostSocket.wait(m => m.turn === 2 && m.connected[1] === false);
    assert.equal(paused.deadline, null); assert.ok(paused.remaining > 0);
    assert.equal((await post(base + '/forfeit', {})).status, 400);
    hostSocket.ws.close();
    await server.getWorker().evictDurableObject('UBUBALL', { name: id });
    const recovered = await (await fetch(base + '/state', { headers })).json();
    assert.equal(recovered.turn, 2); assert.deepEqual(recovered.game.scores, [0, 0]);
    assert.equal(recovered.moves[1].power, .4);
    assert.deepEqual(recovered.connected, [false, false]);

    const owned = await (await post('/api/ububall', { mode: 'classic' })).json();
    const ownedBase = '/api/ububall/' + owned.id;
    await post(ownedBase + '/join', {}, guestHeaders);
    const collection = await (await fetch('/api/ubus', { headers })).json();
    const entries = collection.ubus.slice(0, 3);
    const selection = { serials: entries.map(e => e.serial), supers: entries.map(e => ubu.decode(ubu.fromCode(JSON.parse(e.certificate).dna)).supers[0] % 8) };
    assert.equal((await post(ownedBase + '/team', selection, guestHeaders)).status, 400);
    assert.equal((await post(ownedBase + '/team', { ...selection, serials: [selection.serials[0], selection.serials[0], selection.serials[0]] })).status, 400);
    assert.equal((await post(ownedBase + '/team', selection)).status, 200);
    await post(ownedBase + '/allow-watch', { allowed: true });
    const ownedWatch = await (await post(ownedBase + '/allow-watch', { allowed: true }, guestHeaders)).json();
    assert.ok(ownedWatch.watchKey);
    const ownedWatchQuery = '?key=' + ownedWatch.watchKey;
    // Standalone watch-state works even when DISCORD_ACTIVITY_BOT_TOKEN is unconfigured (null === null regression).
    await server.update(options => ({ workers: options.workers.map(worker => {
      const { DISCORD_ACTIVITY_BOT_TOKEN, ...restSecrets } = worker.secrets;
      return { ...worker, secrets: restSecrets };
    }) }));
    assert.equal((await fetch(ownedBase + '/watch-state' + ownedWatchQuery)).status, 200);
    await server.update(options => ({ workers: options.workers.map(worker => ({
      ...worker, secrets: { ...worker.secrets, DISCORD_ACTIVITY_BOT_TOKEN: env.DISCORD_ACTIVITY_BOT_TOKEN }
    })) }));
  });
  await t.test('public queue pairs Activity and standalone accounts with a persistent reserved match', async () => {
    const owner = '789012345678901234', instance = 'i-test-activity', origin = 'https://123.discordsays.com';
    const connected = await activityLogin(new Request(env.ORIGIN + '/auth/activity', { headers: { Origin: origin } }),
      env, { code: 'fixture', instance }, async url => Response.json(url.endsWith('/token') ?
        { access_token: 'test-only', token_type: 'Bearer' } : url.endsWith('/users/@me') ? { id: owner } :
          { application_id: '123', instance_id: instance, users: [owner] }));
    const cookie = connected.headers.get('Set-Cookie').split(';')[0];
    const session = await (await fetch('/api/session', { headers: { Cookie: cookie } })).json();
    assert.equal(session.instance, instance);
    const connection = crypto.randomUUID();
    const embedded = { ...headers, Cookie: cookie, Origin: origin, 'X-Ubu-CSRF': session.csrf, 'X-Ubu-Connection': connection };
    assert.equal((await fetch('/api/ububall/lobby', { method: 'POST', headers: embedded, body: JSON.stringify({ action: 'join', instance, connection }) })).status, 200);
    const post = (path, data, h) => fetch(path, { method: 'POST', headers: h, body: JSON.stringify(data) });
    const queuePath = '/api/ububall/queue';
    const queue = (action, h = headers, extra = {}) => post(queuePath, { action, queue: 'public', ...extra }, h);
    assert.equal((await queue('enter', headers, { queue: 'friends' })).status, 403);
    assert.equal((await queue('enter', { ...embedded, Origin: env.ORIGIN })).status, 401);
    assert.deepEqual(await (await queue('enter')).json(), { status: 'waiting' });
    assert.deepEqual(await (await queue('enter')).json(), { status: 'waiting' });
    assert.deepEqual(await (await queue('cancel')).json(), { status: 'idle' });
    assert.deepEqual(await (await queue('poll')).json(), { status: 'idle' });
    assert.deepEqual(await (await queue('enter')).json(), { status: 'waiting' });
    const response = await queue('enter', embedded);
    assert.equal(response.status, 200, await response.clone().text());
    const paired = await response.json();
    assert.equal(paired.status, 'matched');
    assert.deepEqual(await (await queue('poll', embedded, { queue: 'friends', instance })).json(), { status: 'busy' });
    await server.getWorker().evictDurableObject('QUEUE', { name: 'ububall' });
    assert.deepEqual(await (await queue('poll')).json(), paired);
    const path = '/api/ububall/' + paired.id;
    const lobby = await (await post(path + '/join', {}, embedded)).json();
    assert.equal(lobby.seat, 1);
    assert.equal(lobby.matchKind, 'online');
    assert.deepEqual(lobby.occupied, [true, true]);
    const embeddedSocket = await fetch(path + '/socket', { headers: { ...embedded, Upgrade: 'websocket' } });
    assert.equal(embeddedSocket.status, 101, embeddedSocket.status === 101 ? '' : await embeddedSocket.text());
    embeddedSocket.webSocket.accept();
    embeddedSocket.webSocket.close();
    const outsider = await signedIn('890123456789012345');
    assert.equal((await post(path + '/join', {}, { ...headers, Cookie: outsider.cookie, 'X-Ubu-CSRF': outsider.csrf })).status, 400);
    assert.deepEqual(await (await queue('ack', embedded, { id: paired.id })).json(), { status: 'idle' });
    assert.deepEqual(await (await queue('poll')).json(), paired);
    assert.deepEqual(await (await queue('ack', headers, { id: paired.id })).json(), { status: 'idle' });
  });
  await t.test('Activity lobbies isolate members and reserve challenges and instant matches without double pairing', async () => {
    const instance = 'lobby-fixture', origin = 'https://123.discordsays.com';
    async function member(owner, lobby = instance, join = true) {
      const response = await activityLogin(new Request(env.ORIGIN + '/auth/activity', { headers: { Origin: origin } }), env,
        { code: 'fixture', instance: lobby }, async url => Response.json(url.endsWith('/token') ?
          { access_token: 'fixture', token_type: 'Bearer' } : url.endsWith('/users/@me') ?
            { id: owner, global_name: 'Player ' + owner, avatar: 'a'.repeat(32) } :
            { application_id: '123', instance_id: lobby, users: [owner] }));
      const Cookie = response.headers.get('Set-Cookie').split(';')[0];
      const session = await (await fetch('/api/session', { headers: { Cookie } })).json();
      const connection = crypto.randomUUID();
      const player = { owner, instance: lobby, connection,
        profile: await activitySession(new Request(env.ORIGIN, { headers: { Cookie, Origin: origin } }), env),
        headers: { Cookie, Origin: origin, 'X-Ubu-CSRF': session.csrf, 'X-Ubu-Connection': connection, 'Content-Type': 'application/json' } };
      if (join) {
        const joined = await fetch('/api/ububall/lobby', { method: 'POST', headers: player.headers,
          body: JSON.stringify({ action: 'join', instance: lobby, connection }) });
        assert.equal(joined.status, 200, await joined.clone().text());
      }
      return player;
    }
    const a = await member('111111111111111111'), b = await member('222222222222222222');
    const c = await member('333333333333333333'), outsider = await member('444444444444444444', 'other-lobby');
    const post = (path, data, player) => fetch(path, { method: 'POST', headers: player.headers, body: JSON.stringify(data) });
    const lobby = (player, action = 'poll', extra = {}) => post('/api/ububall/lobby', { instance: player.instance, connection: player.connection, action, ...extra }, player);
    const checked = async response => { assert.equal(response.status, 200, await response.clone().text()); return response.json(); };
    assert.equal((await post('/api/ububall/lobby', { action: 'poll', instance }, { headers })).status, 400);
    assert.equal((await lobby(outsider, 'poll', { instance })).status, 400);
    assert.equal((await lobby(a, 'poll', { target: a.owner, forged: true })).status, 400);
    assert.equal((await lobby(a, 'challenge', { target: [b.owner] })).status, 400);
    assert.equal((await post('/api/ububall/lobby', { instance: a.instance, connection: [a.connection], action: 'poll' }, a)).status, 400);
    const first = await checked(await lobby(a));
    assert.equal(first.users[0].status, 'idle'); assert.equal(first.assignment, null);
    assert.equal(first.users[0].avatar, 'a'.repeat(32));
    const pack = await checked(await post('/api/starter', { kind: 'signup' }, a));
    const serial = JSON.parse(pack.certificates[0]).serial;
    const { avatar } = await checked(await post('/api/avatar', { serial }, a));
    const peer = (await checked(await lobby(b))).users.find(user => user.owner === a.owner);
    assert.deepEqual(peer.portrait, avatar.portrait);
    assert.deepEqual(Object.keys(peer.portrait).sort(), ['face', 'grade']);
    await checked(await lobby(b)); await checked(await lobby(c));
    assert.equal((await checked(await lobby(outsider))).users.length, 1);
    assert.equal((await lobby(a, 'challenge', { target: outsider.owner })).status, 409);
    let pending = await checked(await lobby(a, 'challenge', { target: b.owner }));
    const expired = pending.challenges[0].id;
    assert.equal((await lobby(c, 'accept', { id: expired })).status, 409);
    assert.equal((await lobby(a, 'accept', { id: expired })).status, 409);
    const queueStorage = await server.getWorker().getDurableObjectStorage('QUEUE', { name: 'ububall' });
    await queueStorage.exec('UPDATE challenges SET expires = 0 WHERE id = ?', expired);
    assert.equal((await lobby(b, 'accept', { id: expired })).status, 409);
    pending = await checked(await lobby(a, 'challenge', { target: b.owner }));
    await checked(await lobby(b, 'decline', { id: pending.challenges[0].id }));
    assert.equal((await lobby(b, 'accept', { id: expired })).status, 409);
    pending = await checked(await lobby(a, 'challenge', { target: b.owner }));
    await checked(await lobby(a, 'cancel', { id: pending.challenges[0].id }));
    await checked(await post('/api/ububall/queue', { queue: 'public', action: 'enter' }, b));
    assert.equal((await checked(await lobby(b))).users.find(user => user.owner === b.owner).status, 'ready');
    pending = await checked(await lobby(a, 'challenge', { target: b.owner }));
    const attempts = await Promise.all([lobby(b, 'accept', { id: pending.challenges[0].id }), lobby(b, 'accept', { id: pending.challenges[0].id })]);
    assert.deepEqual(attempts.map(response => response.status).sort(), [200, 409]);
    const accepted = await checked(attempts.find(response => response.ok));
    assert.ok(accepted.assignment);
    assert.equal((await checked(await lobby(a))).assignment, accepted.assignment);
    const path = '/api/ububall/' + accepted.assignment;
    let setup = await checked(await post(path + '/join', {}, a));
    assert.equal(setup.phase, 'lobby'); assert.equal(setup.quickStart, false); assert.equal(setup.challenge, true);
    assert.deepEqual(setup.avatars[setup.seat], avatar.portrait);
    assert.equal(setup.rosters[1 - setup.seat], null);
    await checked(await post('/api/avatar', { serial: null }, a));
    assert.equal((await checked(await lobby(b))).users.find(user => user.owner === a.owner).portrait, null);
    assert.equal((await lobby(b, 'ready')).status, 409);
    await checked(await lobby(a, 'ack', { id: accepted.assignment, match: accepted.assignment }));
    await checked(await lobby(b, 'ack', { id: accepted.assignment, match: accepted.assignment }));
    assert.equal((await lobby(c, 'challenge', { target: a.owner })).status, 409);
    setup = await checked(await post(path + '/rules', { mode: 'classic-pulse', gameNumber: 0 }, a));
    assert.equal(setup.mode, 'classic-pulse'); assert.equal(setup.gameNumber, 1);
    assert.equal((await post(path + '/rules', { mode: 'blitz', gameNumber: 0 }, b)).status, 400);
    assert.equal((await post(path + '/rules', { mode: 'standard', gameNumber: 1 }, c)).status, 400);
    assert.equal(setup.guestTeam, null);
    assert.equal((await post(path + '/team', { serials: ['000000000001'], supers: [0, 0, 0], gameNumber: 1 }, a)).status, 400);
    await checked(await post(path + '/leave', {}, a));
    await checked(await lobby(a)); await checked(await lobby(b));
    const waiting = await checked(await lobby(a, 'ready'));
    assert.equal(waiting.users.find(user => user.owner === a.owner).status, 'ready');
    const paired = await checked(await lobby(b, 'ready'));
    const quickPath = '/api/ububall/' + paired.assignment;
    assert.ok(paired.assignment); assert.notEqual(paired.assignment, accepted.assignment);
    const quick = await checked(await post(quickPath + '/join', {}, a));
    assert.equal(quick.quickStart, true); assert.deepEqual(quick.ready, [true, true]);
    // Ready to play fields each player's own ubus, opening a signup pack that was left unopened.
    for (const player of [a, b]) {
      assert.equal((await (await fetch('/api/starter', { headers: player.headers })).json()).signup, false);
      assert.ok((await (await fetch('/api/ubus', { headers: player.headers })).json()).ubus.length >= 3);
    }
    const sockets = [];
    for (const player of [a, b]) {
      const socket = await fetch(quickPath + '/socket', { headers: { ...player.headers, Upgrade: 'websocket' } });
      assert.equal(socket.status, 101); socket.webSocket.accept(); sockets.push(socket.webSocket);
    }
    setup = await checked(await post(quickPath + '/rules', { mode: 'classic', gameNumber: 0 }, b));
    assert.equal(setup.phase, 'plan'); assert.deepEqual(setup.game.rules, rules.builtIn('classic'));
    assert.deepEqual(setup.game.scores, [0, 0]); assert.equal(setup.turn, 1);
    assert.equal(setup.canChangeRules, true);
    async function sendAndWait(socket, payload, predicate) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { socket.removeEventListener('message', receive); reject(new Error('Socket response timed out.')); }, 5000);
        function receive(event) {
          const result = JSON.parse(event.data);
          if (predicate(result)) { clearTimeout(timer); socket.removeEventListener('message', receive); resolve(result); }
        }
        socket.addEventListener('message', receive); socket.send(JSON.stringify(payload));
      });
    }
    const moves = Array.from({ length: 3 }, () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false }));
    const stale = await sendAndWait(sockets[0], { type: 'moves', turn: 1, gameNumber: 0, moves, lock: true }, result => result.type === 'error');
    assert.match(stale.error, /game changed/);
    await sendAndWait(sockets[0], { type: 'moves', turn: 1, gameNumber: 1, moves, lock: true }, result => result.type === 'patch' && result.locked[0]);
    assert.equal((await post(quickPath + '/rules', { mode: 'pulse', gameNumber: 1 }, b)).status, 400);
    await checked(await post(quickPath + '/allow-watch', { allowed: true }, a));
    const openWatch = await checked(await post(quickPath + '/allow-watch', { allowed: true }, b));
    assert.equal(openWatch.watchAllowed, true); assert.equal(openWatch.watchKey, null);
    assert.equal(openWatch.canShareWatch, true);
    assert.equal((await fetch(quickPath + '/activity-watch-state', { headers: c.headers })).status, 200);
    assert.equal((await fetch(quickPath + '/activity-watch-state', { headers: outsider.headers })).status, 404);
    assert.equal((await fetch(quickPath + '/watch-state?key=' + crypto.randomUUID())).status, 404);
    const shared = await checked(await post(quickPath + '/share-watch', {}, a));
    assert.ok(shared.watchKey);
    assert.equal((await fetch(quickPath + '/watch-state?key=' + shared.watchKey)).status, 200);
    const viewerResponse = await fetch(quickPath + '/activity-watch-socket', { headers: { ...c.headers, Upgrade: 'websocket' } });
    assert.equal(viewerResponse.status, 101);
    const viewer = viewerResponse.webSocket;
    const viewerClosed = new Promise(resolve => viewer.addEventListener('close', resolve, { once: true }));
    const viewerEnded = new Promise(resolve => viewer.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.type === 'ended') resolve(message);
    }));
    viewer.accept();
    await sendAndWait(viewer, { type: 'ping' }, result => result.type === 'pong');
    const watching = await checked(await lobby(c, 'poll', { match: paired.assignment }));
    assert.equal(watching.users.find(user => user.owner === c.owner).status, 'spectating');
    await checked(await post(quickPath + '/allow-watch', { allowed: false }, a));
    assert.equal((await viewerEnded).code, 4003);
    try { viewer.close(); } catch { /* close handshake may already be complete */ }
    await Promise.race([viewerClosed, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Viewer was not disconnected.')), 3000); timer.unref(); })]);
    assert.equal((await fetch(quickPath + '/activity-watch-state', { headers: c.headers })).status, 404);
    assert.equal((await fetch(quickPath + '/watch-state?key=' + shared.watchKey)).status, 404);
    const revoked = await checked(await lobby(c, 'poll', { match: paired.assignment }));
    assert.equal(revoked.users.find(user => user.owner === c.owner).status, 'idle');
    await queueStorage.exec('UPDATE lobby_members SET expires = 0 WHERE owner = ?', c.owner);
    assert.equal((await checked(await lobby(a))).users.some(user => user.owner === c.owner), false);
    assert.equal((await checked(await lobby(a))).assignment, paired.assignment);
    // Discord's verified membership list drives departure even if the closing client's request is lost.
    await checked(await lobby(c, 'ready'));
    const runtime = await server.getWorker().getEnv();
    const coordinator = runtime.QUEUE.get(runtime.QUEUE.idFromName('ububall'));
    const reconciled = await coordinator.lobby(b.owner, 'activity:' + instance,
      { ...b.profile, name: b.profile.name || 'Player', avatar: b.profile.avatar || null, expires: b.profile.expires * 1000 },
      { action: 'reconcile', connection: b.connection, match: paired.assignment }, { users: [a.owner, b.owner], checkedBefore: Date.now() });
    assert.equal(reconciled.error, undefined);
    assert.equal((await lobby(c)).status, 409);
    assert.equal((await checked(await lobby(b))).users.some(user => user.owner === c.owner), false);
    // A fresh verified Activity replaces the previous connection, forfeiting its game immediately.
    const reopened = await member(a.owner, 'new-activity');
    const ended = await checked(await fetch(quickPath + '/state', { headers: b.headers }));
    assert.equal(ended.phase, 'over'); assert.equal(ended.winner, 1); assert.equal(ended.left[0], true);
    assert.equal((await lobby(a)).status, 409);
    assert.equal((await lobby(a, 'leave')).status, 409);
    const staleQueue = await coordinator.update(a.owner, false, 'activity:' + instance, 'enter', null,
      { instance, launch: a.profile.launch, connection: a.connection });
    assert.equal(await staleQueue.status, 'closed');
    assert.equal((await checked(await lobby(reopened))).users.some(user => user.owner === a.owner), true);
    await checked(await lobby(reopened, 'leave'));
    assert.equal((await lobby(reopened, 'join')).status, 409);
    assert.equal((await fetch(quickPath + '/state', { headers: a.headers })).status, 409);
    const canceledLaunch = await member('555555555555555555', instance, false);
    await checked(await lobby(canceledLaunch, 'leave'));
    assert.equal((await lobby(canceledLaunch, 'join')).status, 409);
    const beforeReconnect = Date.now();
    await new Promise(resolve => setTimeout(resolve, 2));
    const reconnected = await member(c.owner);
    await coordinator.lobby(b.owner, 'activity:' + instance,
      { ...b.profile, name: b.profile.name, avatar: b.profile.avatar, expires: b.profile.expires * 1000 },
      { action: 'reconcile', connection: b.connection }, { users: [b.owner], checkedBefore: beforeReconnect });
    assert.equal((await lobby(reconnected)).status, 200, 'an older membership snapshot cannot evict a newer connection');
    // A room opened in an Activity shows in its lobby for that Activity to join, and only that Activity.
    const roomHost = await member('666666666666666666', 'room-fixture'), roomMate = await member('777777777777777777', 'room-fixture'), elsewhere = await member('888888888888888888', 'other-room-fixture');
    const { id: roomId } = await checked(await post('/api/ububall', { mode: 'standard', team: true }, roomHost));
    await checked(await lobby(roomHost, 'poll', { match: roomId }));
    const listed = await checked(await lobby(roomMate));
    assert.deepEqual({ open: listed.matches[roomId].room.open, players: listed.matches[roomId].room.players, watchable: listed.matches[roomId].watchable }, { open: true, players: 1, watchable: false });
    assert.equal((await post('/api/ububall/' + roomId + '/join', {}, elsewhere)).status, 400);
    const joined = await checked(await post('/api/ububall/' + roomId + '/join', {}, roomMate));
    assert.deepEqual(joined.sides, [0, 1]); assert.ok(joined.rosters[1].length >= 1);
    assert.equal((await checked(await lobby(roomMate, 'poll', { match: roomId }))).matches[roomId].room.players, 2);
    for (const socket of sockets) socket.close();
  });
  await t.test('Arcade holds two seats and validates game switches, turns and revisions across eviction', async () => {
    const guest = async () => {
      const res = await fetch('/api/guest', { method: 'POST', headers: { Origin: env.ORIGIN } });
      return { Cookie: res.headers.get('Set-Cookie').split(';')[0], Origin: env.ORIGIN,
        'Content-Type': 'application/json', 'X-Ubu-CSRF': (await res.json()).csrf };
    };
    const a = await guest(), b = await guest(), third = headers;
    const root = '/api/ububall/arcade';
    const post = (url, h, data = {}) => fetch(url, { method: 'POST', headers: h, body: JSON.stringify(data) });
    const settings = { size: 9, firstCapture: true, komi: 7.5, minutes: 0, first: 0 };
    const { id } = await (await post(root, a, { settings })).json();
    const base = root + '/' + id;
    assert.equal((await post(base + '/join', b)).status, 200);
    assert.equal((await post(base + '/join', third)).status, 409);
    assert.equal((await fetch(base + '/state', { headers: third })).status, 403);
    assert.equal((await fetch(base + '/socket', { headers: { ...a, Origin: 'https://evil.example', Upgrade: 'websocket' } })).status, 403);
    const sockets = [];
    for (const h of [a, b]) {
      const res = await fetch(base + '/socket', { headers: { ...h, Upgrade: 'websocket' } });
      assert.equal(res.status, 101);
      res.webSocket.accept();
      sockets.push(res.webSocket);
    }
    const read = async h => (await fetch(base + '/state', { headers: h })).json();
    let s = await read(a);
    const act = async (h, action, point, status = 200, stale = s) => {
      const move = typeof action === 'string' ? { action, point } : action;
      const res = await post(base + '/action', h, { ...move, number: stale.number, revision: stale.revision });
      assert.equal(res.status, status, await res.clone().text());
      if (res.ok) s = await res.json();
    };
    await act(b, 'settings', null, 400);
    await act(a, 'ready'); await act(b, 'ready');
    const previous = s;
    await act(b, 'place', 1, 400);
    await act(a, 'place', 1); await act(b, 'place', 0);
    await act(a, 'place', 9, 409, previous);
    await server.getWorker().evictDurableObject('ARCADE', { name: id });
    assert.deepEqual((await read(a)).game, s.game);
    await act(a, 'place', 9);
    assert.deepEqual(s.game.result, { winner: 0, reason: 'capture' });
    await act(a, 'rematch'); await act(b, 'rematch');
    assert.equal(s.number, 2);
    await act(a, 'place', 2, 409, { ...s, number: 1 });
    await act(b, { action: 'switch', kind: 'checkers', alone: true });
    assert.equal(s.game.phase, 'play');
    await act(b, 'acceptSwitch', null, 400);
    await act(a, 'acceptSwitch');
    assert.equal(s.settings.kind, 'checkers');
    assert.deepEqual(s.ready, [false, false]);
    await act(a, { action: 'settings', settings }, null, 400);
    await act(a, 'ready'); await act(b, 'ready');
    await act(a, 'place', 0, 400);
    await act(a, { action: 'move', from: 42, point: 35 });
    await act(b, { action: 'move', from: 17, point: 26 });
    await server.getWorker().evictDurableObject('ARCADE', { name: id });
    assert.deepEqual((await read(b)).game, s.game);
    await act(a, { action: 'move', from: 40, point: 33 }, null, 400);
    await act(a, { action: 'move', from: 35, point: 17, jump: 1 });
    assert.equal(s.game.board[26], 0);
    assert.deepEqual(s.game.taken, [1, 0]);
    await act(a, 'resign');
    await act(a, { action: 'switch', kind: 'chess' });
    await act(b, 'acceptSwitch');
    await act(a, 'ready'); await act(b, 'ready');
    await act(a, { action: 'move', from: 60, point: 62, castle: 1 }, null, 400);
    await act(a, { action: 'move', from: 52, point: 36, capture: 4 });
    assert.equal(s.game.lastMove, 'e4');
    assert.deepEqual(s.game.taken, [0, 0]);
    await server.getWorker().evictDurableObject('ARCADE', { name: id });
    await act(b, { action: 'move', from: 12, point: 28 });
    await act(b, 'resign');
    await act(a, { action: 'switch', kind: 'go' });
    await act(b, 'acceptSwitch');
    assert.deepEqual(s.settings, settings);
    assert.deepEqual(s.history.map(h => h.title), ['Go', 'Checkers', 'Chess']);
    assert.deepEqual(s.wins, [2, 1]);
    await act(a, 'ready'); await act(b, 'ready');
    assert.equal(s.number, 5);
    await post(base + '/leave', a);
    assert.equal((await read(b)).game.result.winner, 1);
    for (const socket of sockets) socket.close();
  });

  await t.test('guests play given teams against Discord users, never reach the mint and keep their seat on sign-in', async () => {
    assert.equal((await fetch('/api/guest', { method: 'POST', headers: { Origin: 'https://evil.example' } })).status, 403);
    const start = await fetch('/api/guest', { method: 'POST', headers: { Origin: env.ORIGIN } });
    assert.equal(start.status, 200);
    const guestCookie = start.headers.get('Set-Cookie').split(';')[0], guestSession = await start.json();
    assert.equal(guestSession.owner, null); assert.equal(guestSession.guest, true);
    assert.deepEqual(await (await fetch('/api/session', { headers: { Cookie: guestCookie } })).json(), guestSession);
    const g = { Cookie: guestCookie, Origin: env.ORIGIN, 'Content-Type': 'application/json', 'X-Ubu-CSRF': guestSession.csrf };
    const post = (path, data, h) => fetch(path, { method: 'POST', headers: h, body: JSON.stringify(data) });
    assert.equal((await fetch('/api/ubus', { headers: g })).status, 403);
    assert.equal((await post('/api/favorites', { serials: [] }, g)).status, 403);
    assert.equal((await post('/api/avatar', { serial: null }, g)).status, 403);
    assert.equal((await post('/api/packs', { request: 'guest-request-000001' }, g)).status, 403);
    assert.equal((await post('/api/mint', { request: 'guest-request-000001' }, g)).status, 403);
    assert.equal((await fetch('/api/starter', { headers: g })).status, 403);
    assert.equal((await post('/api/starter', { kind: 'daily' }, g)).status, 403);

    // A guest hosts a match; the Discord opponent picks owned ubus, the guest gets a given team.
    const created = await post('/api/ububall', { mode: 'classic' }, g);
    assert.equal(created.status, 200, await created.clone().text());
    const match = await created.json(), base = '/api/ububall/' + match.id;
    assert.equal(match.guestTeam.length, 3);
    const joined = await (await post(base + '/join', {}, headers)).json();
    assert.equal(joined.guestTeam, null);
    assert.equal((await post(base + '/team', { serials: ['000000000001', '000000000002', '000000000003'], supers: [0, 0, 0] }, g)).status, 400);

    // Discord sign-in from the guest's browser carries the seat over to the Discord account.
    const begin = await login(new Request(env.ORIGIN + '/auth/discord'), env);
    const state = new URL(begin.headers.get('Location')).searchParams.get('state');
    const signed = await callback(new Request(env.ORIGIN + '/auth/callback?code=fixture&state=' + state, {
      headers: { Cookie: begin.headers.get('Set-Cookie').split(';')[0] + '; ' + guestCookie } }), env,
      async url => Response.json(url.endsWith('/token') ? { access_token: 'test-only', token_type: 'Bearer' } : { id: '678901234567890123', username: 'ubufan', global_name: '  Ubu Fan  ' }));
    const discordCookie = signed.headers.getSetCookie().find(c => c.startsWith('__Host-ubu-session=')).split(';')[0];
    const discordSession = await (await fetch('/api/session', { headers: { Cookie: discordCookie } })).json();
    assert.equal(discordSession.name, 'Ubu Fan');
    // Unauthenticated cross-site GET without X-Ubu-CSRF cannot mutate/claim the guest seat.
    assert.equal((await fetch(base + '/state', { headers: { Cookie: discordCookie } })).status, 400);
    const d = { ...g, Cookie: discordCookie, 'X-Ubu-CSRF': discordSession.csrf };
    const claimed = await (await fetch(base + '/state', { headers: d })).json();
    assert.equal(claimed.seat, 0); assert.equal(claimed.guestTeam, null);
    // Repeated read-only /state polls do not bump the persisted revision.
    const polledAgain = await (await fetch(base + '/state', { headers: d })).json();
    assert.equal(polledAgain.revision, claimed.revision);
    // Unknown match watch-state returns 404 without allocating Durable Object tables.
    const strayId = crypto.randomUUID(), strayKey = crypto.randomUUID();
    assert.equal((await fetch(`/api/ububall/${strayId}/watch-state?key=${strayKey}`)).status, 404);
    const strayStorage = await server.getWorker().getDurableObjectStorage('UBUBALL', { name: strayId });
    assert.equal((await strayStorage.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='match_state'")).length, 0);
    assert.equal((await (await fetch('/api/ubus', { headers: d })).json()).ubus.length, 3);
    assert.equal((await fetch(base + '/state', { headers: g })).status, 400);
    const rematch = await post(base + '/rematch', {}, d);
    assert.equal(rematch.status, 400); assert.match((await rematch.json()).error, /not over/);
    const skip = await post(base + '/skip-replay', { startedAt: 1000 }, d);
    assert.equal(skip.status, 200);
    assert.equal((await skip.json()).phase, 'lobby');
    assert.equal((await post(base + '/skip-replay', { startedAt: 1000 }, g)).status, 400);
    assert.deepEqual(claimed.names, ['Ubu Fan', null]);
    // The lobby opponent leaving frees their seat; the host leaving closes the match.
    assert.deepEqual(await (await post(base + '/leave', {}, headers)).json(), { left: true });
    assert.equal((await fetch(base + '/state', { headers })).status, 400);
    assert.equal((await (await fetch(base + '/state', { headers: d })).json()).occupied[1], false);
    assert.equal((await post(base + '/leave', {}, d)).status, 200);
    assert.equal((await (await fetch(base + '/state', { headers: d })).json()).phase, 'over');
  });

  await t.test('team rooms relay arrows to teammates only, and an unlocked draft outlives the object in memory', async () => {
    const seats = await Promise.all(['a', 'b', 'c', 'd'].map(async () => {
      const start = await fetch('/api/guest', { method: 'POST', headers: { Origin: env.ORIGIN } });
      const cookie = start.headers.get('Set-Cookie').split(';')[0], { csrf } = await start.json();
      return { headers: { Cookie: cookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': csrf, 'Content-Type': 'application/json' } };
    }));
    const call = (path, data, seat) => fetch(path, { method: 'POST', headers: seat.headers, body: JSON.stringify(data) });
    const { id } = await (await call('/api/ububall', { mode: 'standard', team: true, side: 0 }, seats[0])).json(), base = '/api/ububall/' + id;
    assert.equal((await call('/api/ububall', { mode: 'standard', hat: true }, seats[0])).status, 400);
    for (const [i, side] of [[1, 0], [2, 1], [3, 1]]) assert.equal((await call(base + '/join', { side }, seats[i])).status, 200);
    for (const seat of seats) {
      const response = await fetch(base + '/socket', { headers: { ...seat.headers, Upgrade: 'websocket' } });
      assert.equal(response.status, 101);
      seat.ws = response.webSocket; seat.got = [];
      seat.ws.addEventListener('message', event => seat.got.push(JSON.parse(event.data))); seat.ws.accept();
      t.after(() => { try { seat.ws.close(); } catch {} });
    }
    const until = async (seat, test) => {
      for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 20))) {
        const found = seat.got.find(test); if (found) return found;
      }
      assert.fail('Timed out: ' + JSON.stringify(seat.got.map(m => m.type + ':' + (m.phase || m.error || ''))));
    };
    assert.equal((await call(base + '/start', {}, seats[1])).status, 400);
    assert.equal((await call(base + '/start', {}, seats[0])).status, 200);
    const kickoff = await until(seats[0], m => m.phase === 'plan');
    assert.ok(kickoff.deadline > kickoff.now && kickoff.deadline <= kickoff.now + 20000);
    assert.deepEqual(kickoff.sides, [0, 0, 1, 1]); assert.equal(kickoff.owned.length, 3);
    const plan = power => Array.from({ length: 3 }, () => ({ angle: 0, power, spin: 0, superArm: false, guard: false }));
    seats[0].ws.send(JSON.stringify({ type: 'moves', turn: 1, moves: plan(.33), lock: false }));
    assert.equal((await until(seats[1], m => m.type === 'team')).moves[0].power, .33);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.ok(seats[2].got.concat(seats[3].got, seats[0].got).every(m => m.type !== 'team'));
    // Moves for the wrong number of ubus aren't taken: their ubus may have just changed hands, so the seat gets the current state.
    seats[1].got.length = 0;
    seats[1].ws.send(JSON.stringify({ type: 'moves', turn: 1, moves: plan(.1).slice(0, 2), lock: false }));
    assert.equal((await until(seats[1], m => m.type === 'state')).moves[0].power, 0);
    // Only the host sets the rules or removes a player.
    assert.equal((await call(base + '/rules', { mode: 'classic', size: 'auto', goals: 3 }, seats[1])).status, 400);
    assert.equal((await call(base + '/remove', { seat: 2 }, seats[1])).status, 400);
    // Aiming writes nothing, and the draft still comes back if the object is evicted from memory.
    const before = await (await fetch(base + '/state', { headers: seats[0].headers })).json();
    assert.equal(before.revision, kickoff.revision);
    await server.getWorker().evictDurableObject('UBUBALL', { name: id });
    const after = await (await fetch(base + '/state', { headers: seats[0].headers })).json();
    assert.equal(after.moves[0].power, .33);
    const mate = await (await fetch(base + '/state', { headers: seats[1].headers })).json(), rival = await (await fetch(base + '/state', { headers: seats[2].headers })).json();
    assert.equal(mate.teamMoves[0][0].power, .33); assert.deepEqual(rival.teamMoves, { 3: plan(0) });
  });

  await t.test('Android Capacitor mobile CORS, PKCE Bearer sessions, and match socket tickets', async () => {
    const preflight = await fetch('/api/session', { method: 'OPTIONS', headers: { Origin: 'https://localhost' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://localhost');

    // Unconfigured assetlinks returns 404 cleanly.
    assert.equal((await fetch('/.well-known/assetlinks.json')).status, 404);

    // Mobile guest session issues Bearer token and can create a match + socket ticket.
    const guestRes = await fetch('/api/guest', { method: 'POST', headers: { Origin: 'https://localhost' } });
    assert.equal(guestRes.status, 200);
    assert.equal(guestRes.headers.get('Access-Control-Allow-Origin'), 'https://localhost');
    const mobGuest = await guestRes.json();
    assert.equal(mobGuest.guest, true);
    assert.ok(mobGuest.token);

    const mobHeaders = {
      Origin: 'https://localhost',
      Authorization: `Bearer ${mobGuest.token}`,
      'X-Ubu-CSRF': mobGuest.csrf,
      'Content-Type': 'application/json'
    };
    const matchRes = await fetch('/api/ububall', { method: 'POST', headers: mobHeaders, body: JSON.stringify({ mode: 'standard' }) });
    assert.equal(matchRes.status, 200);
    const createdMatch = await matchRes.json();
    const ticketRes = await fetch(`/api/ububall/${createdMatch.id}/socket-ticket`, { method: 'POST', headers: mobHeaders, body: '{}' });
    assert.equal(ticketRes.status, 200);
    const { ticket } = await ticketRes.json();
    assert.ok(ticket);

    // Rate limiting caps repeated match creation from the same guest session.
    let lastStatus = 200;
    for (let i = 0; i < 12; i++) {
      const res = await fetch('/api/ububall', { method: 'POST', headers: { ...mobHeaders, 'CF-Connecting-IP': '203.0.113.77' }, body: JSON.stringify({ mode: 'standard' }) });
      lastStatus = res.status;
      if (lastStatus === 429) break;
    }
    assert.equal(lastStatus, 429);
  });

  await t.test('hosted /terms and /privacy routes render legal pages, redirect .html, and guard account deletion', async () => {
    const termsRedirect = await fetch('/terms.html?from=app', { redirect: 'manual' });
    assert.equal(termsRedirect.status, 301);
    const termsLoc = new URL(termsRedirect.headers.get('Location'));
    assert.equal(termsLoc.pathname, '/terms');
    assert.equal(termsLoc.search, '?from=app');

    const privacyRedirect = await fetch('/privacy.html', { redirect: 'manual' });
    assert.equal(privacyRedirect.status, 301);
    assert.equal(new URL(privacyRedirect.headers.get('Location')).pathname, '/privacy');

    const termsRes = await fetch('/terms');
    assert.equal(termsRes.status, 200);

    const privacyRes = await fetch('/privacy');
    assert.equal(privacyRes.status, 200);

    // Unauthenticated, guest, missing-CSRF, and malformed-body deletion requests are rejected.
    assert.equal((await fetch('/api/account/delete', { method: 'POST' })).status, 401);
    const guestStart = await fetch('/api/guest', { method: 'POST', headers: { Origin: env.ORIGIN } });
    const guestCookie = guestStart.headers.get('Set-Cookie').split(';')[0];
    const guestBody = await guestStart.json();
    assert.equal((await fetch('/api/account/delete', {
      method: 'POST',
      headers: { Cookie: guestCookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': guestBody.csrf, 'Content-Type': 'application/json' },
      body: '{}'
    })).status, 403);
    assert.equal((await fetch('/api/account/delete', {
      method: 'POST',
      headers: { Cookie: user.cookie, Origin: env.ORIGIN, 'Content-Type': 'application/json' },
      body: '{}'
    })).status, 403);
    assert.equal((await fetch('/api/account/delete', {
      method: 'POST',
      headers,
      body: JSON.stringify({ extra: true })
    })).status, 400);
  });

  await t.test('account deletion revokes multiple concurrent sessions and tokens server-side, resets account state, and never reuses serials', async () => {
    const doomedId = '777777777777777777';
    // Sign the same disposable Discord account in twice on web, plus once on mobile PKCE and once in an Activity.
    const s1 = await signedIn(doomedId);
    const s2 = await signedIn(doomedId);
    assert.notEqual(s1.cookie, s2.cookie);
    assert.notEqual(s1.csrf, s2.csrf);
    const h1 = { Cookie: s1.cookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': s1.csrf, 'Content-Type': 'application/json' };
    const h2 = { Cookie: s2.cookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': s2.csrf, 'Content-Type': 'application/json' };

    const verifier = Buffer.alloc(32, 11).toString('base64url');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = Buffer.from(digest).toString('base64url');
    const mobStart = await login(new Request(`${env.ORIGIN}/auth/discord?platform=android&challenge=${challenge}`), env);
    const mobState = new URL(mobStart.headers.get('Location')).searchParams.get('state');
    const mobCb = await callback(new Request(`${env.ORIGIN}/auth/callback?code=mob&state=${mobState}`, {
      headers: { Cookie: mobStart.headers.get('Set-Cookie').split(';')[0] }
    }), env, async url => Response.json(url.endsWith('/token') ? { access_token: 'tok', token_type: 'Bearer' } : { id: doomedId, global_name: 'DoomedMobile' }));
    const mobTicket = new URL(mobCb.headers.get('Location')).hash.slice('#ticket='.length);
    const mobExRes = await fetch('/api/auth/mobile', {
      method: 'POST',
      headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: mobTicket, verifier })
    });
    assert.equal(mobExRes.status, 200);
    const mobSession = await mobExRes.json();
    const hMob = {
      Origin: 'https://localhost',
      Authorization: `Bearer ${mobSession.token}`,
      'X-Ubu-CSRF': mobSession.csrf,
      'Content-Type': 'application/json'
    };

    const actOrigin = 'https://123.discordsays.com';
    const actRes = await activityLogin(new Request(env.ORIGIN + '/auth/activity', { headers: { Origin: actOrigin } }), env,
      { code: 'fixture', instance: 'revocation-check' }, async url => Response.json(url.endsWith('/token')
        ? { access_token: 'fixture', token_type: 'Bearer' }
        : url.endsWith('/users/@me')
          ? { id: doomedId, global_name: 'DoomedAct' }
          : { application_id: '123', instance_id: 'revocation-check', users: [doomedId] }));
    const actCookie = actRes.headers.get('Set-Cookie').split(';')[0];
    const actBody = await (await fetch('/api/session', { headers: { Cookie: actCookie } })).json();
    const hAct = { Cookie: actCookie, Origin: actOrigin, 'X-Ubu-CSRF': actBody.csrf, 'Content-Type': 'application/json' };

    for (const checkHeaders of [{ Cookie: s1.cookie }, { Cookie: s2.cookie }, hMob, { Cookie: actCookie }]) {
      const check = await fetch('/api/session', { headers: checkHeaders });
      assert.equal(check.status, 200);
      assert.equal((await check.json()).owner, doomedId);
    }

    // Populate collection (signup + daily starters), favorite, saved team, pending pack offer, and pre-deletion socket ticket.
    assert.equal((await starter('signup', h1)).status, 200);
    assert.equal((await starter('daily', h1)).status, 200);
    const waitOffer = async (reqId, reqHeaders) => {
      const deadline = Date.now() + 20000;
      while (true) {
        const res = await offer(reqId, reqHeaders);
        if (res.status !== 503 || Date.now() >= deadline) return res;
        await res.text();
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    };
    const pendingRes = await waitOffer('doomed_pending_0001', h2);
    assert.equal(pendingRes.status, 200);
    const pendingOffer = await pendingRes.json();
    assert.equal(pendingOffer.choices.length, 3);

    const beforeCol = await (await fetch('/api/ubus', { headers: h2 })).json();
    const serialsBefore = beforeCol.ubus.map(u => u.serial);
    assert.equal(serialsBefore.length, 6);
    assert.equal((await fetch('/api/favorites', {
      method: 'POST', headers: h1, body: JSON.stringify({ serial: serialsBefore[0], favorite: true })
    })).status, 200);
    assert.equal((await fetch('/api/teams', {
      method: 'POST',
      headers: h1,
      body: JSON.stringify({
        teams: [{ name: 'DoomedLineup', slots: serialsBefore.slice(0, 3).map(serial => ({ serial, super: null })) }],
        last: serialsBefore.slice(0, 3).map(serial => ({ serial, super: null }))
      })
    })).status, 200);
    assert.equal((await (await fetch('/api/teams', { headers: h2 })).json()).teams.length, 1);

    const preMatch = await (await fetch('/api/ububall', { method: 'POST', headers: hMob, body: JSON.stringify({ mode: 'standard' }) })).json();
    const preTicketRes = await fetch(`/api/ububall/${preMatch.id}/socket-ticket`, { method: 'POST', headers: hMob, body: '{}' });
    assert.equal(preTicketRes.status, 200);
    const { ticket: preDeleteSocketTicket } = await preTicketRes.json();

    // Delete account from session 1 only.
    const delRes = await fetch('/api/account/delete', { method: 'POST', headers: h1, body: '{}' });
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { ok: true });
    assert.match(delRes.headers.get('Set-Cookie') || '', /__Host-ubu-session=;.*Max-Age=0/);

    // Both old web sessions (session 1 replayed AND session 2 untouched) are rejected server-side across all routes.
    for (const staleHeaders of [h1, h2]) {
      const sesRes = await fetch('/api/session', { headers: { Cookie: staleHeaders.Cookie } });
      assert.equal(sesRes.status, 401);
      assert.match(sesRes.headers.get('Set-Cookie') || '', /__Host-ubu-session=;.*Max-Age=0/);
      assert.equal((await fetch('/api/ubus', { headers: staleHeaders })).status, 401);
      assert.equal((await fetch('/api/teams', { headers: staleHeaders })).status, 401);
      assert.equal((await fetch('/api/starter', { headers: staleHeaders })).status, 401);
      assert.equal((await offer('stale_offer_attempt', staleHeaders)).status, 401);
      assert.equal((await fetch('/api/session/refresh', { method: 'POST', headers: staleHeaders, body: '{}' })).status, 401);
      assert.equal((await fetch('/api/ububall', { method: 'POST', headers: staleHeaders, body: JSON.stringify({ mode: 'standard' }) })).status, 401);
    }
    // Pre-deletion mobile Bearer token, Activity cookie, and match socket ticket are also rejected with 401.
    assert.equal((await fetch('/api/session', { headers: hMob })).status, 401);
    assert.equal((await fetch('/api/ubus', { headers: hMob })).status, 401);
    assert.equal((await fetch('/api/session', { headers: { Cookie: actCookie } })).status, 401);
    assert.equal((await fetch('/api/ububall/lobby', {
      method: 'POST', headers: hAct, body: JSON.stringify({ action: 'join', instance: 'revocation-check', connection: crypto.randomUUID() })
    })).status, 401);
    assert.equal((await fetch(`/api/ububall/${preMatch.id}/socket?ticket=${encodeURIComponent(preDeleteSocketTicket)}`, {
      headers: { Origin: 'https://localhost', Upgrade: 'websocket' }
    })).status, 401);

    // Reloading the Worker restarts Durable Object isolates while preserving SQLite storage; old sessions remain revoked.
    await server.update(options => ({ workers: options.workers.map(w => ({ ...w, vars: { ...w.vars } })) }));
    assert.equal((await fetch('/api/session', { headers: { Cookie: s1.cookie } })).status, 401);
    assert.equal((await fetch('/api/session', { headers: { Cookie: s2.cookie } })).status, 401);

    // Fresh sign-in by the same Discord user works while old sessions stay dead, starts empty, and never reuses serials.
    const s3 = await signedIn(doomedId);
    const h3 = { Cookie: s3.cookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': s3.csrf, 'Content-Type': 'application/json' };
    assert.equal((await (await fetch('/api/session', { headers: { Cookie: s3.cookie } })).json()).owner, doomedId);
    assert.equal((await fetch('/api/session', { headers: { Cookie: s1.cookie } })).status, 401);
    assert.equal((await fetch('/api/session', { headers: { Cookie: s2.cookie } })).status, 401);

    assert.deepEqual(await (await fetch('/api/ubus', { headers: h3 })).json(), { ubus: [], next: null });
    assert.deepEqual(await (await fetch('/api/teams', { headers: h3 })).json(), { teams: [], last: null });
    const freshStarter = await (await fetch('/api/starter', { headers: h3 })).json();
    assert.equal(freshStarter.signup, true);
    assert.equal(freshStarter.daily, true);

    assert.equal((await starter('signup', h3)).status, 200);
    assert.equal((await starter('daily', h3)).status, 200);
    const freshOfferRes = await waitOffer('fresh_offer_after_1', h3);
    assert.equal(freshOfferRes.status, 200);
    const freshOffer = await freshOfferRes.json();
    assert.equal(freshOffer.request, 'fresh_offer_after_1');
    assert.notEqual(freshOffer.request, pendingOffer.request);
    const freshMintRes = await select(freshOffer.request, freshOffer.choices[0].choice, h3);
    assert.equal(freshMintRes.status, 200);

    const afterCol = await (await fetch('/api/ubus', { headers: h3 })).json();
    const serialsAfter = afterCol.ubus.map(u => u.serial);
    assert.equal(serialsAfter.length, 11);
    assert.equal(new Set([...serialsBefore, ...serialsAfter]).size, serialsBefore.length + serialsAfter.length);
    for (const serial of serialsAfter) {
      assert.equal(serialsBefore.includes(serial), false);
    }
  });

  await t.test('deletion scrubs active and prior mint registries, clears queue/lobby/challenges, and leaves only expected match room fields until expiry', async () => {
    const auditId = '888888888888888888';
    const peerId = '999999999999999999';
    const chalId = '878787878787878787';
    const unlistedOldMintId = (await server.getWorker().getEnv()).MINT_ID;
    const priorMintId = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    const activeMintId = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    const emptyRetiredMintId = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    const waitOffer = async (reqId, reqHeaders) => {
      const deadline = Date.now() + 20000;
      while (true) {
        const res = await offer(reqId, reqHeaders);
        if (res.status !== 503 || Date.now() >= deadline) return res;
        await res.text();
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    };

    async function populateOwnerInCurrentMint(reqPrefix, teamName) {
      const ses = await signedIn(auditId);
      const h = { Cookie: ses.cookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': ses.csrf, 'Content-Type': 'application/json' };
      assert.equal((await starter('signup', h)).status, 200);
      assert.equal((await starter('daily', h)).status, 200);
      assert.equal((await waitOffer(reqPrefix + '_pend', h)).status, 200);
      const serials = (await (await fetch('/api/ubus', { headers: h })).json()).ubus.map(u => u.serial).sort();
      assert.equal(serials.length, 6);
      assert.equal((await fetch('/api/favorites', {
        method: 'POST', headers: h, body: JSON.stringify({ serial: serials[0], favorite: true })
      })).status, 200);
      assert.equal((await fetch('/api/teams', {
        method: 'POST', headers: h,
        body: JSON.stringify({
          teams: [{ name: teamName, slots: serials.slice(0, 3).map(serial => ({ serial, super: null })) }],
          last: serials.slice(0, 3).map(serial => ({ serial, super: null }))
        })
      })).status, 200);
      return { h, serials };
    }

    // 1. Populate auditId in an older reset registry NOT listed in RETIRED_MINT_IDS (unlistedOldMintId).
    await populateOwnerInCurrentMint('unlisted_old_01', 'UnlistedTeam');

    // 2. Rotate to priorMintId, populate auditId via real HTTP endpoints, then rotate to activeMintId with RETIRED_MINT_IDS listing priorMintId.
    await server.update(options => ({ workers: options.workers.map(w => ({ ...w,
      vars: { ...w.vars, MINT_ID: priorMintId, BATCH_SIZE: '20' }
    })) }));
    const { serials: priorSerials } = await populateOwnerInCurrentMint('prior_mint_0001', 'PriorMintTeam');

    await server.update(options => ({ workers: options.workers.map(w => ({ ...w,
      vars: { ...w.vars, MINT_ID: activeMintId, RETIRED_MINT_IDS: `${priorMintId},${emptyRetiredMintId}`, BATCH_SIZE: '20' }
    })) }));
    const { h: hActive, serials: activeSerials } = await populateOwnerInCurrentMint('active_mint_001', 'ActiveMintTeam');

    // 3. Create a standalone private invite match, a live paired Activity match, public queue entry, and pending lobby challenge.
    const inviteMatch = await (await fetch('/api/ububall', {
      method: 'POST', headers: hActive, body: JSON.stringify({ mode: 'standard' })
    })).json();
    assert.ok(inviteMatch.id);

    const lobbyName = 'del-audit-lobby', actOrigin = 'https://123.discordsays.com';
    async function joinActivityMember(id, displayName) {
      const res = await activityLogin(new Request(env.ORIGIN + '/auth/activity', { headers: { Origin: actOrigin } }), env,
        { code: 'fixture', instance: lobbyName }, async url => Response.json(url.endsWith('/token')
          ? { access_token: 'fixture', token_type: 'Bearer' }
          : url.endsWith('/users/@me')
            ? { id, global_name: displayName, avatar: 'b'.repeat(32) }
            : { application_id: '123', instance_id: lobbyName, users: [auditId, peerId, chalId] }));
      const Cookie = res.headers.get('Set-Cookie').split(';')[0];
      const ses = await (await fetch('/api/session', { headers: { Cookie } })).json();
      const connection = crypto.randomUUID();
      const memberHeaders = { Cookie, Origin: actOrigin, 'X-Ubu-CSRF': ses.csrf, 'X-Ubu-Connection': connection, 'Content-Type': 'application/json' };
      const joined = await fetch('/api/ububall/lobby', {
        method: 'POST', headers: memberHeaders, body: JSON.stringify({ action: 'join', instance: lobbyName, connection })
      });
      assert.equal(joined.status, 200);
      return { id, connection, headers: memberHeaders };
    }
    const auditAct = await joinActivityMember(auditId, 'Audit Player');
    const peerAct = await joinActivityMember(peerId, 'Peer Player');
    const chalAct = await joinActivityMember(chalId, 'Challenge Player');

    // chalId sends a challenge to peerAct AND enters public queue, then deletes account -> proves challenges + queue cleanup.
    const chalWeb = await signedIn(chalId);
    const hChalWeb = { Cookie: chalWeb.cookie, Origin: env.ORIGIN, 'X-Ubu-CSRF': chalWeb.csrf, 'Content-Type': 'application/json' };
    const sentChal = await (await fetch('/api/ububall/lobby', {
      method: 'POST', headers: chalAct.headers,
      body: JSON.stringify({ action: 'challenge', instance: lobbyName, connection: chalAct.connection, target: peerId })
    })).json();
    assert.equal(sentChal.challenges.length, 1);
    assert.equal((await fetch('/api/ububall/queue', {
      method: 'POST', headers: hChalWeb, body: JSON.stringify({ queue: 'public', action: 'enter' })
    })).status, 200);
    assert.equal((await fetch('/api/account/delete', { method: 'POST', headers: hChalWeb, body: '{}' })).status, 200);

    // Pair auditAct + peerAct into a live match, connect WebSockets on both seats, start 'plan' phase, and place auditId into public queue.
    assert.equal((await fetch('/api/ububall/lobby', {
      method: 'POST', headers: auditAct.headers, body: JSON.stringify({ action: 'ready', instance: lobbyName, connection: auditAct.connection })
    })).status, 200);
    const pairedBody = await (await fetch('/api/ububall/lobby', {
      method: 'POST', headers: peerAct.headers, body: JSON.stringify({ action: 'ready', instance: lobbyName, connection: peerAct.connection })
    })).json();
    const pairedMatchId = pairedBody.assignment;
    assert.ok(pairedMatchId);
    const pairedPath = '/api/ububall/' + pairedMatchId;
    const auditJoin = await (await fetch(pairedPath + '/join', { method: 'POST', headers: auditAct.headers, body: '{}' })).json();
    const auditSeat = auditJoin.seat;
    await fetch(pairedPath + '/join', { method: 'POST', headers: peerAct.headers, body: '{}' });
    const auditWsRes = await fetch(pairedPath + '/socket', { headers: { ...auditAct.headers, Upgrade: 'websocket' } });
    assert.equal(auditWsRes.status, 101);
    const auditWs = auditWsRes.webSocket;
    const auditWsEnded = new Promise(resolve => auditWs.addEventListener('message', event => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'ended') resolve(msg);
    }));
    auditWs.accept();
    const peerWsRes = await fetch(pairedPath + '/socket', { headers: { ...peerAct.headers, Upgrade: 'websocket' } });
    assert.equal(peerWsRes.status, 101);
    const peerWs = peerWsRes.webSocket;
    peerWs.accept();
    const hostAct = auditSeat === 0 ? auditAct : peerAct;
    const startedState = await (await fetch(pairedPath + '/rules', {
      method: 'POST', headers: hostAct.headers, body: JSON.stringify({ mode: 'classic', gameNumber: 0 })
    })).json();
    assert.equal(startedState.phase, 'plan');

    assert.equal((await fetch('/api/ububall/queue', {
      method: 'POST', headers: hActive, body: JSON.stringify({ queue: 'public', action: 'enter' })
    })).status, 200);

    // 4. Delete auditId and inspect everything left behind across active mint, prior mint, empty/unlisted mints, queue, and match rooms.
    const auditDelRes = await fetch('/api/account/delete', { method: 'POST', headers: hActive, body: '{}' });
    assert.equal(auditDelRes.status, 200);
    assert.equal((await auditWsEnded).code, 4003);
    try { auditWs.close(); } catch {}
    try { peerWs.close(); } catch {}

    // Both active mint and configured prior mint (RETIRED_MINT_IDS) have zero owner rows and preserve unlinked serials.
    for (const [mintName, expectedSerials] of [[priorMintId, priorSerials], [activeMintId, activeSerials]]) {
      const mintSql = await server.getWorker().getDurableObjectStorage('MINT', { name: mintName });
      for (const table of ['issued', 'saved_teams', 'pack_offers', 'pack_choices', 'pack_selections', 'mint_account_counts']) {
        assert.equal((await mintSql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE owner = ?`, auditId))[0].n, 0, `${mintName}:${table}`);
      }
      const rows = await mintSql.exec('SELECT id, serial, owner, request, favorite, certificate FROM issued WHERE serial IN (' +
        expectedSerials.map(() => '?').join(',') + ') ORDER BY serial', ...expectedSerials);
      assert.equal(rows.length, expectedSerials.length);
      assert.deepEqual(rows.map(r => r.serial), expectedSerials);
      for (const row of rows) {
        assert.equal(row.owner, 'deleted:' + row.id);
        assert.equal(row.request, 'deleted:' + row.id);
        assert.equal(row.favorite, 0);
        assert.equal(String(row.certificate || '').includes(auditId), false);
      }
    }

    // Empty retired mint ID creates zero tables, while an unlisted pre-tracking mint registry stays untouched until added to RETIRED_MINT_IDS.
    const emptyRetiredSql = await server.getWorker().getDurableObjectStorage('MINT', { name: emptyRetiredMintId });
    assert.equal((await emptyRetiredSql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='mint_state'")).length, 0);
    const unlistedSql = await server.getWorker().getDurableObjectStorage('MINT', { name: unlistedOldMintId });
    assert.equal((await unlistedSql.exec('SELECT COUNT(*) AS n FROM issued WHERE owner = ?', auditId))[0].n, 6);

    const queueSql = await server.getWorker().getDurableObjectStorage('QUEUE', { name: 'ububall' });
    for (const goneId of [auditId, chalId]) {
      assert.equal((await queueSql.exec('SELECT COUNT(*) AS n FROM queue WHERE owner = ?', goneId))[0].n, 0);
      assert.equal((await queueSql.exec('SELECT COUNT(*) AS n FROM lobby_members WHERE owner = ?', goneId))[0].n, 0);
      assert.equal((await queueSql.exec('SELECT COUNT(*) AS n FROM lobby_connections WHERE owner = ?', goneId))[0].n, 0);
      assert.equal((await queueSql.exec('SELECT COUNT(*) AS n FROM challenges WHERE sender = ? OR target = ?', goneId, goneId))[0].n, 0);
    }
    assert.equal((await queueSql.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='rate_limits'"))[0].n, 0);
    const delRows = await queueSql.exec('SELECT key, deleted_at FROM deleted_accounts');
    const expectedAuditKey = await revocationKey(auditId, env);
    assert.equal(delRows.some(r => r.key === expectedAuditKey && Number.isSafeInteger(r.deleted_at)), true);
    assert.equal(JSON.stringify(delRows).includes(auditId), false);

    // Inspect stored UbuballMatch rooms before expiry: tracked paired match forfeited cleanly; player ID, display name, and 3-ubu roster remain until expiry.
    const pairedSql = await server.getWorker().getDurableObjectStorage('UBUBALL', { name: pairedMatchId });
    const pairedStored = JSON.parse((await pairedSql.exec('SELECT data FROM match_state WHERE id = 1'))[0].data);
    assert.equal(pairedStored.phase, 'over');
    assert.equal(pairedStored.left[auditSeat], true);
    assert.equal(pairedStored.replay, null);
    assert.equal(pairedStored.players[auditSeat], auditId);
    assert.equal(pairedStored.names[auditSeat], 'Audit Player');
    assert.equal(pairedStored.rosters[auditSeat].length, 3);
    for (const slot of pairedStored.rosters[auditSeat]) {
      assert.deepEqual(Object.keys(slot).sort(), ['dna', 'serial', 'superId']);
    }
    assert.ok(pairedStored.expires > Date.now() && pairedStored.expires <= Date.now() + 86400000);

    // Standalone unstarted invite match (not registered in UbuballQueue) retains players[0] and names[0] (with rosters[0] === null until team selection) until its 24h expiry while blocking deleted sessions.
    const inviteSql = await server.getWorker().getDurableObjectStorage('UBUBALL', { name: inviteMatch.id });
    const inviteStored = JSON.parse((await inviteSql.exec('SELECT data FROM match_state WHERE id = 1'))[0].data);
    assert.equal(inviteStored.players[0], auditId);
    assert.equal(inviteStored.rosters[0], null);
    assert.equal((await fetch(`/api/ububall/${inviteMatch.id}/state`, { headers: hActive })).status, 401);

    // Fast-forward pairedMatchId expiry and prove UbuballMatch.alarm() drops match_state via deleteAll().
    let leaveRes;
    for (const leadMs of [1500, 4000, 8000]) {
      pairedStored.expires = Date.now() + leadMs;
      await pairedSql.exec('UPDATE match_state SET data = ? WHERE id = 1', JSON.stringify(pairedStored));
      await server.getWorker().evictDurableObject('UBUBALL', { name: pairedMatchId });
      leaveRes = await fetch(pairedPath + '/leave', { method: 'POST', headers: peerAct.headers, body: '{}' });
      if (leaveRes.status === 200) break;
      assert.equal(leaveRes.status, 404, await leaveRes.text());
    }
    assert.equal(leaveRes.status, 200);
    const alarmDeadline = Math.max(pairedStored.expires, Date.now()) + 5000;
    let remainingTables = 1;
    while (Date.now() < alarmDeadline) {
      remainingTables = (await pairedSql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='match_state'")).length;
      if (remainingTables === 0) break;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    assert.equal(remainingTables, 0);
  });
});
