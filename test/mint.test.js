'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Worker } = require('node:worker_threads');
const { Mint, DEFAULT_BATCH_SIZE, PACK_SIZE } = require('../server/mint.js');
const { openStorage } = require('../server/mint-local.js');
const file = require('../shared/ubu-file.js');
const ubu = require('../shared/ubu.js');
const rarity = require('../shared/rarity.js');
const ability = require('../shared/ability.js');

const mintID = 'A'.repeat(22);
const owner = '123456789012345678';
const request = n => `request_${String(n).padStart(12, '0')}`;

test('edition design constrains finished parts and distinct materials without touching identity, gameplay or reserve', () => {
  const E = require('../shared/editions.js');
  const template = ubu.toCode(new Uint8Array(128).fill(255));
  const materials = { total: [3, 3], distinct: [2, 2], repeat: true,
    allow: [0, 7], parts: [0, 'special', 'matte', 'auto', 'auto'] };
  const design = { values: { 64: 2, 218: -1, 534: 1, 553: 3, 559: 3 }, materials };
  const rule = E.rule({ mode: 'fixed', template, design });
  for (let i = 0; i < 16; i++) {
    const dna = ubu.fromCode(E.roll(rule)), model = ubu.decode(dna);
    for (let bit = 0; bit < 1024; bit++) {
      if (bit < 64 || (bit >= 374 && bit < 534) || bit >= 662) assert.equal(ubu.read(dna, bit, 1), 1);
    }
    const textures = ubu.PARTS.map(key => model.attributes[key].texture);
    assert.equal(textures[0], ubu.TEXTURES[0]);
    assert.ok(textures[1]);
    assert.equal(textures[2], null);
    assert.equal(textures.filter(Boolean).length, 3);
    assert.deepEqual(new Set(textures.filter(Boolean)), new Set([ubu.TEXTURES[0], ubu.TEXTURES[7]]));
    assert.equal(model.voice.notes[0].duration, 3);
    assert.equal(model.voice.tempo, 3);
  }
  for (const changes of [{ repeat: false }, { allow: [7] }, { distinct: [3, 3] }, { total: [5, 5] }]) {
    assert.throws(() => E.design({ ...design, materials: { ...materials, ...changes } }));
  }
  for (const bit of [0, 63, 373, 374, 494, 510, 533, 662, 1014, 1023]) {
    assert.throws(() => E.rule({ mode: 'random', design: { values: { [bit]: 0 } } }), /cosmetic/);
  }
});

test('edition allocation recovers both signatures, enforces shared supply and signs stat provenance', async t => {
  const f = await fixture(t), m = new Mint(f.open(), f.options);
  const E = require('../shared/editions.js'), S = require('../server/editions.js');
  const template = ubu.toCode(new Uint8Array(128).fill(255));
  const items = [];
  for (const rule of [{ mode: 'random', template }, { mode: 'themed', ranges: { power: [4, 4] } }, { mode: 'fixed', template }]) {
    const r = await S.admin(m, { action: 'edition', name: rule.mode, front: null, back: null, supply: 2, rule });
    items.push(r.id);
  }
  const { id: release } = await S.admin(m, { action: 'pack', items, name: 'Winter', wrapper: null, repeat: true, cap: null });
  const code = { action: 'codes', release, sensitive: true, count: 1, target: null, expires: null, cap: null, text: 'Hidden' };
  await S.admin(m, code);
  await assert.rejects(S.admin(m, { ...code, text: 'HIDDEN', sensitive: false }), /overlaps/);
  const open = { open: true, code: code.text };
  await assert.rejects(S.redeem(m, owner, { ...open, code: 'hidden' }), /unavailable/);
  assert.equal((await S.redeem(m, owner, { ...open, open: false })).count, 3);
  assert.equal(m.state().next_serial, 1);
  m.resolveSigningKey = () => { throw Error('signing interrupted'); };
  await assert.rejects(S.redeem(m, owner, open), /interrupted/);
  assert.equal(m.state().next_serial, 4);
  m.resolveSigningKey = f.options.resolveSigningKey;
  await m.finishPending(owner);
  const result = await S.redeem(m, owner, open);
  assert.deepEqual(await S.redeem(m, owner, open), result);
  assert.deepEqual(result.editions.map(e => e.stats), ['random','set','set']);
  const resolveKey = () => f.keys.publicKey;
  const verified = await Promise.all(result.certificates.map(text => file.read(text, { resolveKey })));
  for (const [i, item] of verified.entries()) {
    assert.equal((await E.verify(item, result.editions[i], resolveKey)).number, 1);
  }
  await assert.rejects(E.verify(verified[1], { ...result.editions[1], stats: 'random' }, resolveKey));
  await assert.rejects(E.verify(verified[1], result.editions[0], resolveKey));
  const update = { action: 'revise', id: items[0], base: 1, front: 'a'.repeat(64), back: null, expressions: { goal: 'b'.repeat(64) },
    design: { values: { 64: -1, 72: 0, 553: 3 } }, coat: { material: 7, angle: 180, intensity: 35 },
    clip: { hash: 'c'.repeat(64), loop: true } };
  const storage = { head: async () => ({}) };
  await assert.rejects(S.admin(m, { ...update, name: 'Rename' }, storage), /Only artwork/);
  await assert.rejects(S.admin(m, { ...update, expressions: { goal: 'external' } }, storage));
  const race = await Promise.allSettled([S.admin(m, update, storage), S.admin(m, update, storage)]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
  const serial = verified[0].certificate.serial;
  const [copy] = S.attach(m, [{ serial }]);
  assert.deepEqual(copy.edition, result.editions[0]);
  const change = copy.artwork.revision;
  const art = await E.applyRevision(copy.edition, change, resolveKey);
  assert.deepEqual(art.expressions, update.expressions);
  const original = ubu.decode(ubu.fromCode(verified[0].dna)), revised = E.decorate(original, art);
  assert.equal(ubu.toCode(revised.dna), verified[0].dna);
  assert.deepEqual(revised.stats, original.stats);
  assert.deepEqual(revised.voice.clip, update.clip);
  assert.equal(revised.voice.tempo, 3);
  assert.equal(revised.attributes.background.texture, null);
  assert.deepEqual(rarity.scoreRarity(revised), rarity.scoreRarity(original));
  assert.notEqual(rarity.appearanceRarity(revised).bits, rarity.scoreRarity(original).bits);
  const roster = S.attach(m, [{ serial }], true)[0].edition;
  assert.deepEqual(E.visual(revised).edition, roster);
  assert.ok(roster.design.values[64] >= 0);
  assert.deepEqual(E.decorate(original, roster).attributes, revised.attributes);
  await assert.rejects(E.applyRevision(copy.edition, { ...change, design: { values: { 553: 4 } } }, resolveKey));
  await assert.rejects(E.applyRevision(copy.edition, { ...change, clip: { ...update.clip, loop: false } }, resolveKey));
  await assert.rejects(E.applyRevision(result.editions[1], change, resolveKey));
  await assert.rejects(E.applyRevision(copy.edition, { ...change, version: 4 }, resolveKey));
  await assert.rejects(E.applyRevision(copy.edition, { ...change, expressions: { goal: update.front } }, resolveKey));
  assert.throws(() => S.chooseArt(m, '999', { serial, version: 1 }));
  assert.throws(() => S.chooseArt(m, owner, { serial, version: 3 }));
  S.chooseArt(m, owner, { serial, version: 1 });
  assert.equal(S.attach(m, [{ serial }], true)[0].edition.front, null);
  const dna = ubu.fromCode(verified[0].dna);
  for (let i = 0; i < 662; i++) if (i < 374 || i >= 534) assert.equal(ubu.read(dna, i, 1), 1);
  assert.notDeepEqual(dna.slice(47, 66), new Uint8Array(19).fill(255));
  assert.equal(ubu.decode(ubu.fromCode(verified[1].dna)).stats.power, 4);
  assert.equal(verified[2].dna, template);
  assert.equal(m.exec('SELECT * FROM mint_account_counts').length, 0);
  await S.admin(m, { ...code, text: 'another', sensitive: false });
  const later = await S.redeem(m, owner, { open: true, code: 'ANOTHER' });
  assert.deepEqual(later.artwork[0].revision, change);
  assert.equal(S.attach(m, [{ serial }], true)[0].edition.front, null);
  await assert.rejects(S.redeem(m, '999', open), /fully claimed/);
  assert.equal(m.exec('SELECT SUM(uses) n FROM edition_codes')[0].n, 2);
  const fresh = await S.admin(m, { action: 'edition', name: 'Faces', front: update.front, back: null,
    expressions: update.expressions, supply: null, rule: { mode: 'random' } }, storage);
  const first = await S.admin(m, { action: 'artwork', id: fresh.id });
  assert.equal(first.current, 1);
  assert.deepEqual(first.expressions, update.expressions);
  const firstVersion = await S.admin(m, { action: 'artwork', id: items[0], version: 1 });
  assert.equal(firstVersion.front, null);
  assert.equal(firstVersion.current, 2);
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const targeted = { ...code, text: 'personal', target: owner, recover: true };
  await assert.rejects(S.admin(m, targeted), /recovery key/);
  const locked = await S.admin(m, targeted, storage, key);
  const again = await S.admin(m, { ...targeted, text:'personal2' }, storage, key);
  const recover = { action:'recover', id:locked.codes[0].id, release };
  assert.deepEqual(await S.admin(m, recover, storage, key), locked.codes[0]);
  const rows = m.exec('SELECT sealed FROM edition_recovery');
  assert.equal(rows.length, 2);
  m.exec('UPDATE edition_recovery SET sealed=(SELECT sealed FROM edition_recovery WHERE id=?) WHERE id=?', again.codes[0].id, recover.id);
  await assert.rejects(S.admin(m, recover, storage, key), /recover/);
  await assert.rejects(S.redeem(m, '999', { open: true, code: 'personal' }), /unavailable/);
  m.deleteAccount(owner);
  const scrubbed = m.exec('SELECT disabled,target FROM edition_codes WHERE id=?', locked.codes[0].id)[0];
  assert.equal(m.exec('SELECT * FROM edition_recovery').length, 0);
  assert.equal(scrubbed.disabled, 1);
  assert.equal(scrubbed.target, null);
  assert.equal(m.exec('SELECT * FROM edition_claims').length, 0);
  assert.equal(m.exec('SELECT * FROM edition_pins').length, 0);
  assert.equal(m.exec('SELECT COUNT(*) n FROM edition_copies')[0].n, 6);
});

test('starter packs hold one signed ubu from each rarest decile, once per account and UTC day', async t => {
  const f = await fixture(t), mint = new Mint(f.open(), f.options);
  mint.prepare({ batchSize: 30 });
  const inventory = mint.exec('SELECT COUNT(*) AS n FROM inventory')[0].n, day = 86400000;
  let now = 20000 * day + 3600000;
  t.mock.method(Date, 'now', () => now);
  assert.deepEqual(mint.starterStatus(owner), { signup: true, daily: true, tour: true, seconds: 82800 });

  const signup = await mint.claimStarter({ owner, kind: 'signup' });
  assert.equal(signup.certificates.length, 3);
  const verified = await Promise.all(signup.certificates.map(text => file.read(text, { resolveKey: () => f.keys.publicKey })));
  assert.deepEqual(verified.map(item => Math.min(90, Math.floor(rarity.scoreRarity(ubu.decode(ubu.fromCode(item.dna))).percentile / 10) * 10)), [70, 80, 90]);
  assert.deepEqual(verified.map(item => item.certificate.serial), ['000000000031', '000000000032', '000000000033']);
  assert.deepEqual(await mint.claimStarter({ owner, kind: 'signup' }), signup);
  assert.deepEqual(mint.starterStatus(owner), { signup: false, daily: true, tour: true, seconds: 82800 });

  // Signup and daily are separate packs, and a retry returns the same daily pack.
  const daily = await mint.claimStarter({ owner, kind: 'daily' });
  assert.notDeepEqual(daily, signup);
  assert.deepEqual(await mint.claimStarter({ owner, kind: 'daily' }), daily);
  assert.equal(mint.starterStatus(owner).daily, false);

  // Skipped days leave nothing behind: only today's pack can be opened.
  now += 3 * day;
  assert.equal(mint.starterStatus(owner).daily, true);
  await mint.claimStarter({ owner, kind: 'daily' });
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM issued WHERE owner=?', owner)[0].n, 9);

  // The tour Bonus Pack is once per account, whatever the day.
  const tour = await mint.claimStarter({ owner, kind: 'tour' });
  assert.equal(tour.certificates.length, 3);
  now += day;
  assert.deepEqual(await mint.claimStarter({ owner, kind: 'tour' }), tour);
  assert.equal(mint.starterStatus(owner).tour, false);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM issued WHERE owner=?', owner)[0].n, 12);

  // Starter packs leave regular inventory and the lifetime limit alone.
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM inventory')[0].n, inventory);
  assert.equal(mint.state().remaining, 6);
  const offered = mint.offer({ owner, request: request(1) }, { lifetimeLimit: 1 });
  await mint.issue({ owner, request: offered.request, choice: offered.choices[0].choice }, { lifetimeLimit: 1 });
  assert.throws(() => mint.offer({ owner, request: request(2) }, { lifetimeLimit: 1 }), /Lifetime mint limit reached/);
  await assert.rejects(mint.claimStarter({ owner: 'g_guest', kind: 'daily' }), /Invalid issuance request/);
  await assert.rejects(mint.claimStarter({ owner, kind: 'bonus' }), /Invalid issuance request/);

  // Serials stay unique when the next batch reserves its range.
  mint.prepare({ batchSize: 30, minimumPacks: 3 });
  const serials = mint.exec('SELECT serial FROM issued UNION ALL SELECT serial FROM inventory').map(row => row.serial);
  assert.equal(new Set(serials).size, serials.length);

  // A starter pack interrupted before signing finishes on the next claim, even a day later.
  const f2 = await fixture(t);
  let fail = true;
  const recovering = new Mint(f2.open(), { ...f2.options, resolveSigningKey: async id => {
    if (fail) throw new Error('Signing unavailable.');
    return f2.options.resolveSigningKey(id);
  } });
  await assert.rejects(recovering.claimStarter({ owner, kind: 'daily' }), /Signing unavailable/);
  assert.equal(recovering.starterStatus(owner).daily, false);
  fail = false; now += day;
  await recovering.claimStarter({ owner, kind: 'daily' });
  assert.equal(recovering.exec('SELECT COUNT(*) AS n FROM issued WHERE certificate IS NULL')[0].n, 0);
  assert.equal(recovering.exec('SELECT COUNT(*) AS n FROM issued')[0].n, 6);
});

test('pack hints are stable, private, and exactly match the selected issuance', async t => {
  const f = await fixture(t), mint = new Mint(f.open(), f.options);
  mint.prepare({ batchSize: 30 });
  const offered = mint.offer({ owner, request: request(1) }, { lifetimeLimit: 1 });
  assert.equal(offered.choices.length, 3);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM issued')[0].n, 0);
  assert.equal(mint.state().remaining, 6);
  assert.deepEqual(mint.offer({ owner, request: request(2) }, { lifetimeLimit: 1 }), offered);
  const reopened = new Mint(f.open(), f.options);
  assert.deepEqual(reopened.offer({ owner, request: request(3) }, { lifetimeLimit: 1 }), offered);
  for (const option of offered.choices) {
    assert.deepEqual(Object.keys(option).sort(), ['charge', 'choice', 'hints', 'type']);
    assert.ok(Number.isInteger(option.charge) && option.charge >= 0 && option.charge <= 5);
    assert.equal(option.hints.length, 5);
    for (const hint of option.hints) assert.deepEqual(Object.keys(hint).sort(), ['accents', 'background', 'textured']);
  }
  const chosen = offered.choices[1];
  const issued = await reopened.issue({ owner, request: offered.request, choice: chosen.choice }, { lifetimeLimit: 1 });
  let expectedCharge = 0;
  for (let i = 0; i < 5; i++) {
    const verified = await file.read(issued.certificates[i], { resolveKey: () => f.keys.publicKey });
    const decoded = ubu.decode(ubu.fromCode(verified.dna));
    if (ability.isCharged(decoded)) expectedCharge++;
    const attrs = decoded.attributes;
    assert.deepEqual(chosen.hints[i], { background: attrs.background.hex,
      accents: ['eyes', 'irises', 'pupils', 'mouth'].map(role => attrs[role].hex),
      textured: Object.values(attrs).some(a => Boolean(a.texture)) });
  }
  assert.equal(chosen.charge, expectedCharge);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_choices')[0].n, 0);
  assert.equal(mint.state().remaining, 5);
  assert.deepEqual(await mint.issue({ owner, request: offered.request, choice: chosen.choice }, { lifetimeLimit: 0 }), issued);
  assert.deepEqual(mint.offer({ owner, request: offered.request }, { lifetimeLimit: 0 }), { request: offered.request, completed: true });
  assert.throws(() => mint.offer({ owner, request: request(2) }, { lifetimeLimit: 1 }), /limit reached/);
  await assert.rejects(mint.issue({ owner, request: offered.request, choice: offered.choices[0].choice }), /already selected/);
});

test('reservations exclude other owners, survive slot swaps, expire, and cannot be forged', async t => {
  const f = await fixture(t), mint = new Mint(f.open(), f.options), other = '234567890123456789';
  mint.prepare({ batchSize: 30 });
  const first = mint.offer({ owner, request: request(1) });
  const second = mint.offer({ owner: other, request: request(1) });
  assert.equal(mint.exec('SELECT COUNT(DISTINCT anchor) AS n FROM pack_choices')[0].n, 6);
  await assert.rejects(mint.issue({ owner: other, request: second.request, choice: first.choices[0].choice }), /unavailable/);
  await assert.rejects(mint.issue({ owner, request: request(9), choice: first.choices[0].choice }), /unavailable/);
  assert.throws(() => mint.offer({ owner: '345678901234567890', request: request(1) }), /unavailable/);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_offers')[0].n, 2);
  await mint.issue({ owner, request: first.request, choice: first.choices[0].choice });
  assert.deepEqual(mint.offer({ owner: other, request: request(2) }), second);
  mint.exec('UPDATE pack_offers SET expires=0 WHERE owner=?', other);
  await assert.rejects(mint.issue({ owner: other, request: second.request, choice: second.choices[0].choice }), /expired/);
  const renewed = mint.offer({ owner: other, request: request(2) });
  assert.notEqual(renewed.choices[0].choice, second.choices[0].choice);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM issued')[0].n, 5);
});

test('allocation rolls back atomically, signing failures recover with original key, and request IDs are owner-scoped', async t => {
  const f = await fixture(t), storage = f.open();
  assert.throws(() => new Mint(storage, { ...f.options, key: undefined }), /configuration/);
  let failing = true;
  const mint = new Mint(storage, { ...f.options, resolveSigningKey: () => { if (failing) throw new Error('signing failed'); return f.keys.privateKey; } });
  mint.prepare({ batchSize: 20 });
  const original = storage.exec('SELECT * FROM inventory ORDER BY id');
  const offer = mint.offer({ owner, request: request(1) });
  storage.exec("CREATE TRIGGER fail_choice BEFORE INSERT ON pack_selections BEGIN SELECT RAISE(ABORT, 'selection failure'); END");
  const selection = { owner, request: offer.request, choice: offer.choices[0].choice };
  await assert.rejects(mint.issue(selection), /selection failure/);
  assert.equal(mint.state().remaining, 4);
  assert.deepEqual(storage.exec('SELECT * FROM inventory ORDER BY id'), original);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM issued')[0].n, 0);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM mint_account_counts')[0].n, 0);
  assert.deepEqual(mint.offer({ owner, request: request(2) }), offer);
  storage.exec('DROP TRIGGER fail_choice');
  await assert.rejects(mint.issue(selection), /signing failed/);
  assert.equal(mint.state().remaining, 3);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_choices')[0].n, 0);
  assert.equal(mint.exec('SELECT regular_packs FROM mint_account_counts WHERE owner=?', owner)[0].regular_packs, 1);
  const saved = storage.exec('SELECT * FROM issued WHERE owner=? AND request=?', owner, offer.request);
  assert.ok(saved.every(r => r.certificate === null));

  // Reopen with a rotated default key; retry must recover using the original key and persisted rows.
  let resolved;
  const reopened = new Mint(f.open(), { ...f.options, key: 'test-2', resolveSigningKey: key => { resolved = key; return f.keys.privateKey; } });
  const retry = await reopened.issue(selection, { lifetimeLimit: 0 });
  assert.equal(retry.certificates.length, 5);
  assert.equal(resolved, 'test-1');
  for (let i = 0; i < 5; i++) {
    const cert = JSON.parse(retry.certificates[i]);
    assert.equal(cert.id, saved[i].id);
    assert.equal(cert.issuedAt, saved[i].issued_at);
    assert.equal(cert.key, 'test-1');
  }
  assert.equal(reopened.state().remaining, 3);
  assert.equal(reopened.exec('SELECT regular_packs FROM mint_account_counts WHERE owner=?', owner)[0].regular_packs, 1);

  // Persisted certificates are served without re-signing, and request IDs are scoped per owner.
  const noSign = new Mint(f.open(), { ...f.options, resolveSigningKey: () => { throw new Error('must use persisted certificate'); } });
  assert.deepEqual(await noSign.issue({ owner, request: offer.request }), retry);
  failing = false;
  const otherIssued = await mint.issue({ owner: '234567890123456789', request: offer.request });
  assert.notEqual(JSON.parse(retry.certificates[0]).id, JSON.parse(otherIssued.certificates[0]).id);
});

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ubumint-'));
  const path = join(directory, 'mint.sqlite');
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const stores = [];
  t.after(() => { for (const store of stores) if (store) store.close(); rmSync(directory, { recursive: true, force: true }); });
  const open = () => { const storage = openStorage(path); stores.push(storage); return storage; };
  const options = { mint: mintID, key: 'test-1', resolveSigningKey: () => keys.privateKey };
  return { path, keys, options, open, stores };
}

test('default 1000 batch prepares packs across quintiles, resumes after reopen and hides incomplete inventory', async t => {
  const f = await fixture(t);
  let storage = f.open(), mint = new Mint(storage, f.options);
  assert.equal(DEFAULT_BATCH_SIZE, 1000);
  assert.equal(PACK_SIZE, 5);
  const partial = mint.prepare();
  assert.equal(partial.size, 1000); assert.equal(partial.prepared, 100); assert.equal(partial.remaining, 0);
  await assert.rejects(mint.issue({ owner, request: request(1) }), /preparation required/);
  storage.close(); f.stores[0] = null;
  storage = f.open(); mint = new Mint(storage, f.options);
  const complete = mint.prepare({ batchSize: 1000, chunkSize: 1000 });
  assert.equal(complete.size, 1000); assert.equal(complete.prepared, 1000);
  assert.equal(complete.remaining, 200); // 1000 / 5 = 200 packs
  const rows = storage.exec('SELECT * FROM inventory ORDER BY serial');
  assert.equal(rows[0].serial, '000000000001'); assert.equal(rows[999].serial, '000000001000');
  assert.equal(new Set(rows.map(r => r.id)).size, 1000);
  assert.equal(new Set(rows.map(r => r.dna)).size, 1000);
  assert.ok(rows.every(r => r.dna.length === 171));
  assert.ok(rows.every(r => r.pack_slot >= 0 && r.pack_slot < 200));
  assert.ok(rows.every(r => r.quintile >= 1 && r.quintile <= 5));

  const result = await mint.issue({ owner, request: request(1) });
  assert.equal(result.certificates.length, 5);
  for (const cert of result.certificates) {
    const verified = await file.read(cert, { resolveKey: () => f.keys.publicKey });
    assert.equal(verified.type, 'signed');
  }
  // Remaining packs decreased from 200 to 199
  assert.equal(mint.state().remaining, 199);
  const retry = await mint.issue({ owner, request: request(1) });
  assert.deepEqual(retry.certificates, result.certificates);
  assert.equal(mint.state().remaining, 199);
  assert.equal(storage.exec('SELECT COUNT(*) AS count FROM issued WHERE owner=?', owner)[0].count, 5);
  assert.ok(storage.exec('SELECT favorite FROM issued WHERE owner=?', owner).every(row => row.favorite === 0));

  // Check that the issued pack contains one ubu from each quintile (1 through 5)
  const issuedRows = storage.exec('SELECT quintile, dna FROM issued WHERE owner=? AND request=? ORDER BY quintile', owner, request(1));
  assert.deepEqual(issuedRows.map(r => r.quintile), [1, 2, 3, 4, 5]);
});

test('draws packs without replacement, exhausts before next batch and preserves creation serials', async t => {
  const f = await fixture(t), storage = f.open(), mint = new Mint(storage, f.options);
  mint.prepare({ batchSize: 15 }); // 3 packs of 5
  assert.equal(mint.state().remaining, 3);
  const original = storage.exec('SELECT id, serial, dna FROM inventory');
  const packs = await Promise.all(Array.from({ length: 3 }, (_, i) => mint.issue({ owner, request: request(i) })));
  const allIssuedCerts = packs.flatMap(p => p.certificates);
  assert.equal(allIssuedCerts.length, 15);
  assert.deepEqual(new Set(allIssuedCerts.map(c => JSON.parse(c).id)), new Set(original.map(r => r.id)));
  for (const text of allIssuedCerts) {
    const cert = JSON.parse(text), source = original.find(r => r.id === cert.id);
    assert.equal(cert.serial, source.serial); assert.equal(cert.dna, source.dna);
  }
  assert.equal(storage.exec('SELECT * FROM inventory').length, 0);
  assert.equal(mint.state().remaining, 0);
  await assert.rejects(mint.issue({ owner, request: request(8) }), /preparation required/);
  const retry = await mint.issue({ owner, request: request(0) });
  assert.deepEqual(retry, packs[0]);
  assert.equal(mint.prepare({ batchSize: 10 }).batch, 2);
  const newInventory = storage.exec('SELECT serial FROM inventory ORDER BY serial');
  assert.equal(newInventory.length, 10);
  assert.equal(newInventory[0].serial, '000000000016');
  assert.equal(newInventory[9].serial, '000000000025');
});

test('preparation rollback, validation, mint binding and serial ceiling', async t => {
  const f = await fixture(t), storage = f.open(), mint = new Mint(storage, f.options);
  storage.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON inventory BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.throws(() => mint.prepare({ batchSize: 5 }), /test failure/);
  assert.equal(mint.state().next_serial, 1); assert.equal(mint.state().batch, 0);
  storage.exec('DROP TRIGGER fail_insert');
  for (const batchSize of [0, -1, 1.5, '1000', 1000001, 7, 13]) assert.throws(() => mint.prepare({ batchSize }));
  assert.throws(() => mint.prepare({ chunkSize: 1001 }), /chunk size/);
  await assert.rejects(mint.issue({ owner: '', request: request(1) }), /Invalid issuance/);
  await assert.rejects(mint.issue({ owner, request: 'short' }), /Invalid issuance/);
  assert.throws(() => new Mint(storage, { ...f.options, mint: 'AQEBAQEBAQEBAQEBAQEBAQ' }), /another mint/);
  storage.exec('UPDATE mint_state SET next_serial=999999999995');
  assert.throws(() => mint.prepare({ batchSize: 10 }), /range exhausted/);
  mint.prepare({ batchSize: 5 });
  const result = await mint.issue({ owner, request: request(1) });
  const serials = result.certificates.map(c => JSON.parse(c).serial);
  assert.ok(serials.includes('999999999999'));
  assert.throws(() => mint.prepare({ batchSize: 5 }), /range exhausted/);
});

test('independent concurrent SQLite connections cannot allocate twice', async t => {
  const f = await fixture(t), storage = f.open(), mint = new Mint(storage, f.options);
  mint.prepare({ batchSize: 40 }); // 8 packs
  const privateJwk = await crypto.subtle.exportKey('jwk', f.keys.privateKey);
  const source = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { Mint } = require(workerData.modulePath);
    const { openStorage } = require(workerData.storagePath);
    (async () => {
      const storage = openStorage(workerData.path);
      try {
        const privateKey = await crypto.subtle.importKey('jwk', workerData.privateJwk, 'Ed25519', false, ['sign']);
        const mint = new Mint(storage, { mint: workerData.mint, key: 'test-1', resolveSigningKey: () => privateKey });
        const results = await Promise.all(workerData.requests.map(request => mint.issue({ owner: workerData.owner, request })));
        parentPort.postMessage(results);
      } finally { storage.close(); }
    })().catch(error => { throw error; });`;
  const outputs = await Promise.all(Array.from({ length: 2 }, (_, group) => new Promise((resolve, reject) => {
    const worker = new Worker(source, { eval: true, workerData: {
      modulePath: require.resolve('../server/mint.js'), storagePath: require.resolve('../server/mint-local.js'),
      path: f.path, privateJwk, mint: mintID, owner,
      requests: [request(999), ...Array.from({ length: 3 }, (_, i) => request(group * 10 + i))]
    } });
    let result;
    worker.on('message', value => { result = value; });
    worker.on('error', reject);
    worker.on('exit', code => code ? reject(new Error(`Worker exit ${code}`)) : resolve(result));
  })));
  assert.deepEqual(outputs[0][0], outputs[1][0]);
  const allCerts = outputs.flatMap(group => group.flatMap(res => res.certificates.map(text => JSON.parse(text))));
  // 1 shared request (5 ubus) + 3 from group 0 (15 ubus) + 3 from group 1 (15 ubus) = 7 unique packs = 35 unique ubus
  assert.equal(new Set(allCerts.map(c => c.id)).size, 35);
  assert.equal(mint.state().remaining, 1); // 8 - 7 = 1 pack remaining
  assert.equal(storage.exec('SELECT * FROM issued').length, 35);
});

test('lifetime allowance counts packs atomically across concurrent choices and retries do not consume it twice', async t => {
  const f = await fixture(t), storage = f.open(), mint = new Mint(storage, f.options);
  mint.prepare({ batchSize: 30 }); // 6 packs
  await assert.rejects(mint.issue({ owner, request: request(0) }, { lifetimeLimit: 0 }), /limit reached/);
  assert.equal(mint.state().remaining, 6);
  const outcomes = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => mint.issue({ owner, request: request(i) }, { lifetimeLimit: 2 })));
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 2);
  assert.ok(outcomes.filter(r => r.status === 'rejected').every(r => /limit reached/.test(r.reason.message)));
  assert.equal(mint.state().remaining, 4);
  const first = outcomes[0].value;
  assert.deepEqual(await mint.issue({ owner, request: request(0) }, { lifetimeLimit: 0 }), first);
  for (const lifetimeLimit of [-1, NaN, '3', 1.5]) await assert.rejects(mint.issue({ owner, request: request(9) }, { lifetimeLimit }), /Invalid lifetime/);

  // Concurrent different choices for one offer grant only one pack and enforce the allowance.
  const other = '234567890123456789';
  const offer = mint.offer({ owner: other, request: request(10) }, { lifetimeLimit: 1 });
  const results = await Promise.allSettled(offer.choices.map(option => new Mint(f.open(), f.options).issue({ owner: other, request: offer.request, choice: option.choice }, { lifetimeLimit: 1 })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM issued WHERE owner=?', other)[0].n, 5);
  assert.throws(() => mint.offer({ owner: other, request: request(11) }, { lifetimeLimit: 1 }), /limit reached/);
});

test('saved teams accept only owned signed ubus with DNA-granted supers, reject coercion, and drive matchTeam fallback', async t => {
  const f = await fixture(t), mint = new Mint(f.open(), f.options);
  mint.prepare({ batchSize: 15 });
  const offer = mint.offer({ owner, request: request(1) });
  await mint.issue({ owner, request: offer.request, choice: offer.choices[0].choice });
  const issuedRows = mint.exec('SELECT serial, dna FROM issued WHERE owner=? ORDER BY serial', owner);
  const serials = issuedRows.map(row => row.serial);
  const firstSuper = row => ubu.decode(ubu.fromCode(row.dna)).supers[0] % 8;
  const missingSuper = row => {
    const allowed = new Set(ubu.decode(ubu.fromCode(row.dna)).supers.map(n => n % 8));
    return [0, 1, 2, 3, 4, 5, 6, 7].find(id => !allowed.has(id));
  };
  const slots = (a, b, c, s = null) => [a, b, c].map(serial => ({ serial, super: s }));
  const validEquippedSlots = issuedRows.slice(0, 3).map(row => ({ serial: row.serial, super: firstSuper(row) }));
  assert.deepEqual(mint.teams(owner), { teams: [], last: null });

  // Before saving a last team, matchTeam picks newest, then prioritizes favorites.
  assert.deepEqual(mint.matchTeam(owner).entries.map(row => row.serial), serials.slice(2).reverse());
  mint.exec('UPDATE issued SET favorite=1 WHERE serial=?', serials[0]);
  assert.equal(mint.matchTeam(owner).entries[0].serial, serials[0]);

  const chosen = ubu.decode(ubu.fromCode(issuedRows[1].dna)).supers[1] % 8;
  const last = [{ serial: serials[1], super: chosen }, { serial: serials[3], super: null }, { serial: serials[2], super: null }];
  const saved = { teams: [{ name: 'Wall', slots: validEquippedSlots }], last };
  assert.deepEqual(mint.saveTeams(owner, saved), saved);
  assert.deepEqual(mint.teams(owner), saved);
  assert.deepEqual(mint.teams('someone-else'), { teams: [], last: null });
  const team = mint.matchTeam(owner);
  assert.deepEqual(team.entries.map(row => row.serial), last.map(slot => slot.serial));
  assert.deepEqual(team.supers, [chosen, firstSuper(issuedRows[3]), firstSuper(issuedRows[2])]);
  assert.deepEqual(mint.matchTeam('987654321098765432'), { entries: [], supers: [] });
  // Teams hold one to eight in order; online rooms take the first three, and a shorter last team falls back to favorites.
  const pair = { teams: [{ name: 'Pair', slots: last.slice(0, 2) }], last: last.slice(0, 2) };
  assert.deepEqual(mint.saveTeams(owner, pair), pair);
  assert.equal(mint.matchTeam(owner).entries.length, 3);
  assert.equal(mint.matchTeam(owner).entries[0].serial, serials[0]);
  const four = serials.slice(0, 4).map(serial => ({ serial, super: null }));
  assert.deepEqual(mint.saveTeams(owner, { teams: [{ name: 'Four', slots: four }], last: four }), { teams: [{ name: 'Four', slots: four }], last: four });
  assert.deepEqual(mint.matchTeam(owner).entries.map(row => row.serial), serials.slice(0, 3));
  mint.saveTeams(owner, saved);

  const invalid = [
    null, [], { teams: [] }, { teams: [], last: null, extra: 1 },
    { teams: [{ name: 'Dup', slots: slots(serials[0], serials[0], serials[1]) }], last: null },
    { teams: [{ name: 'ArrDup', slots: [{ serial: [serials[0]], super: null }, { serial: [serials[0]], super: null }, { serial: [serials[0]], super: null }] }], last: null },
    { teams: [{ name: 'NumSerial', slots: [{ serial: 100000000000, super: null }, { serial: serials[1], super: null }, { serial: serials[2], super: null }] }], last: null },
    { teams: [{ name: 'Empty', slots: [] }], last: null },
    { teams: [{ name: 'Nine', slots: Array.from({ length: 9 }, (_, i) => ({ serial: String(i).padStart(12, '0'), super: null })) }], last: null },
    { teams: [{ name: 'Super', slots: slots(serials[0], serials[1], serials[2], 8) }], last: null },
    { teams: [{ name: 'UnavailableSuper', slots: [{ serial: issuedRows[0].serial, super: missingSuper(issuedRows[0]) }, validEquippedSlots[1], validEquippedSlots[2]] }], last: null },
    { teams: Array.from({ length: 31 }, (_, i) => ({ name: 'T' + i, slots: saved.teams[0].slots })), last: null }
  ];
  for (const data of invalid) assert.equal(mint.saveTeams(owner, data).status, 400, JSON.stringify(data));
  const foreign = mint.saveTeams('someone-else', saved);
  assert.equal(foreign.status, 400);
  assert.match(foreign.error, /your collection/);
  assert.deepEqual(mint.teams(owner), saved);
  assert.deepEqual(mint.saveTeams(owner, { teams: [], last: null }), { teams: [], last: null });
  assert.deepEqual(new Mint(f.open(), f.options).teams(owner), { teams: [], last: null });
});

test('approach B refills without replacing leftovers, dispenses oldest batch first, and spills over below three packs', async t => {
  const f = await fixture(t), storage = f.open(), mint = new Mint(storage, f.options);
  mint.prepare({ batchSize: 15 });
  const offer1 = mint.offer({ owner, request: request(1) });
  const batchOfChoice = token => mint.exec('SELECT batch FROM inventory WHERE id=(SELECT anchor FROM pack_choices WHERE token=?)', token)[0].batch;
  assert.ok(offer1.choices.every(c => batchOfChoice(c.choice) === 1));

  await mint.issue({ owner, request: offer1.request, choice: offer1.choices[0].choice });
  assert.ok(mint.exec('SELECT batch FROM issued WHERE request=?', offer1.request).every(r => r.batch === 1));
  const leftovers = mint.exec('SELECT * FROM inventory ORDER BY id');

  // Chunked refill preserves leftover batch-1 packs while preparing batch 2.
  mint.prepare({ batchSize: 10, chunkSize: 3, minimumPacks: 3 });
  assert.equal(mint.state().remaining, 2);
  mint.prepare({ batchSize: 10, minimumPacks: 3 });
  assert.equal(mint.state().remaining, 4);
  for (const item of leftovers) assert.deepEqual(mint.exec('SELECT * FROM inventory WHERE id=?', item.id)[0], item);

  const otherOwner = '234567890123456789';
  const offer2 = mint.offer({ owner: otherOwner, request: request(2) });
  assert.equal(offer2.choices.length, 3);
  const batches = offer2.choices.map(c => batchOfChoice(c.choice));
  assert.deepEqual(batches, [1, 1, 2]);

  const now = Math.floor(Date.now() / 1000);
  assert.ok(offer2.expires >= now + 3590 && offer2.expires <= now + 3610);

  mint.exec('UPDATE pack_offers SET expires=0 WHERE owner=?', otherOwner);
  mint.expireOffers();
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_choices WHERE owner=?', otherOwner)[0].n, 0);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_offers WHERE owner=?', otherOwner)[0].n, 0);
});

test('deleteAccount wipes saved teams, offers, and counters while permanently dissociating issued serials without reuse', async t => {
  const f = await fixture(t), storage = f.open(), mint = new Mint(storage, f.options);
  mint.prepare({ batchSize: 20 });
  await mint.claimStarter({ owner, kind: 'signup' });
  const offer = mint.offer({ owner, request: request(1) }, { lifetimeLimit: 2 });
  await mint.issue({ owner, request: offer.request, choice: offer.choices[0].choice }, { lifetimeLimit: 2 });
  const pendingOffer = mint.offer({ owner, request: request(2) }, { lifetimeLimit: 2 });
  assert.equal(pendingOffer.choices.length, 3);
  const serialsBefore = mint.exec('SELECT serial FROM issued WHERE owner=? ORDER BY serial', owner).map(r => r.serial);
  assert.equal(serialsBefore.length, 8);
  mint.exec('UPDATE issued SET favorite=1 WHERE owner=? AND serial=?', owner, serialsBefore[0]);
  assert.ok(!mint.saveTeams(owner, { teams: [{ name: 'ToDelete', slots: serialsBefore.slice(0, 3).map(serial => ({ serial, super: null })) }], last: null }).error);

  assert.equal(mint.setAvatar(owner, { serial: serialsBefore[0] }).avatar.serial, serialsBefore[0]);
  const deleted = mint.deleteAccount(owner);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM profile_avatars WHERE owner=?', owner)[0].n, 0);
  assert.deepEqual(deleted, { deleted: true, dissociated: 8 });
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM issued WHERE owner=?', owner)[0].n, 0);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM saved_teams WHERE owner=?', owner)[0].n, 0);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_offers WHERE owner=?', owner)[0].n, 0);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_choices WHERE owner=?', owner)[0].n, 0);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM pack_selections WHERE owner=?', owner)[0].n, 0);
  assert.equal(mint.exec('SELECT COUNT(*) AS n FROM mint_account_counts WHERE owner=?', owner)[0].n, 0);

  // Tombstoned rows retain unique serials without Discord owner or favorite links.
  const tombstoned = mint.exec('SELECT id, serial, owner, request, favorite FROM issued ORDER BY serial');
  assert.equal(tombstoned.length, 8);
  assert.deepEqual(tombstoned.map(r => r.serial), serialsBefore);
  for (const row of tombstoned) {
    assert.equal(row.owner, 'deleted:' + row.id);
    assert.equal(row.request, 'deleted:' + row.id);
    assert.equal(row.favorite, 0);
  }

  // Subsequent signup by the same Discord ID starts empty and allocates strictly higher serials.
  assert.deepEqual(mint.teams(owner), { teams: [], last: null });
  assert.equal(mint.starterStatus(owner).signup, true);
  await mint.claimStarter({ owner, kind: 'signup' });
  const freshSerials = mint.exec('SELECT serial FROM issued WHERE owner=? ORDER BY serial', owner).map(r => r.serial);
  assert.equal(freshSerials.length, 3);
  for (const s of freshSerials) assert.ok(!serialsBefore.includes(s));
});
