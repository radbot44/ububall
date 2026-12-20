'use strict';
const E = require('../shared/editions.js');
const prints = require('./pack-releases.js');
const { ubunym } = require('../shared/ubu/uburithm.js');
const now = () => Math.floor(Date.now() / 1000);
const id = () => crypto.randomUUID();
const discord = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
class Problem extends Error {}
function requireThat(ok, message = 'Invalid request.') { if (!ok) throw new Problem(message); }
function validate(fn) {
  try { return fn(); } catch (e) { throw new Problem(e.message); }
}
function init(m) {
  prints.init(m);
  m.exec('CREATE TABLE IF NOT EXISTS editions (id TEXT PRIMARY KEY, spec TEXT NOT NULL, digest TEXT NOT NULL, minted INTEGER NOT NULL DEFAULT 0, prepared TEXT) STRICT');
  m.exec('CREATE TABLE IF NOT EXISTS releases (id TEXT PRIMARY KEY, spec TEXT NOT NULL, opened INTEGER NOT NULL DEFAULT 0) STRICT');
  m.exec(`CREATE TABLE IF NOT EXISTS edition_codes (
    id TEXT PRIMARY KEY, release TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, folded TEXT NOT NULL,
    sensitive INTEGER NOT NULL, cap INTEGER, uses INTEGER NOT NULL DEFAULT 0, target TEXT, expires INTEGER,
    disabled INTEGER NOT NULL DEFAULT 0) STRICT`);
  m.exec('CREATE INDEX IF NOT EXISTS edition_folded ON edition_codes(folded)');
  m.exec(`CREATE TABLE IF NOT EXISTS edition_claims (
    code TEXT NOT NULL, release TEXT NOT NULL, owner TEXT NOT NULL, pack TEXT NOT NULL UNIQUE, claimed INTEGER NOT NULL,
    PRIMARY KEY(owner,code)) STRICT`);
  m.exec('CREATE INDEX IF NOT EXISTS edition_claim_owner ON edition_claims(owner,release)');
  m.exec(`CREATE TABLE IF NOT EXISTS edition_copies (
    id TEXT PRIMARY KEY, edition TEXT NOT NULL, number INTEGER NOT NULL, pack TEXT NOT NULL,
    data TEXT NOT NULL, proof TEXT, UNIQUE(edition,number)) STRICT`);
  m.exec('CREATE INDEX IF NOT EXISTS edition_pack ON edition_copies(pack)');
  m.exec('CREATE TABLE IF NOT EXISTS edition_art (edition TEXT NOT NULL, version INTEGER NOT NULL, signed TEXT NOT NULL, PRIMARY KEY(edition,version)) STRICT');
  m.exec('CREATE TABLE IF NOT EXISTS edition_pins (owner TEXT NOT NULL, copy TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(owner,copy)) STRICT');
}
function one(m, sql, ...args) { return m.exec(sql, ...args)[0]; }
function getSpec(m, table, key) {
  requireThat(uuid(key));
  const row = one(m, 'SELECT * FROM ' + table + ' WHERE id=?', key);
  requireThat(row, 'Unknown edition or pack.');
  return { ...row, spec: JSON.parse(row.spec) };
}
function codeText(text) {
  requireThat(typeof text === 'string' && text.trim().length && text.length <= 128 && !/[\x00-\x1f]/.test(text), 'Enter a code.');
  return text.trim();
}
const digest = (m, text) => E.hash(m.mint + '\n' + text);
function generated() {
  // Only the six-letter core, without the optional surrounding words.
  const seeds = crypto.getRandomValues(new BigUint64Array(3));
  return Array.from(seeds, seed => ubunym(seed).nomen.toLowerCase()).join('-');
}
async function validateArt(art, data) {
  const fields = validate(() => E.artworkFields(data));
  const keys = [fields.front, fields.back, ...Object.values(fields.expressions || {})].filter(Boolean).flatMap(side => side.split('.'));
  if (fields.clip) keys.push('audio/' + fields.clip.hash);
  const unique = [...new Set(keys)];
  for (let i = 0; i < unique.length; i += 5) {
    const objects = await Promise.all(unique.slice(i, i + 5).map(key => art?.head(key)));
    requireThat(objects.every(Boolean), 'Upload the artwork first.');
  }
  return fields;
}
function latest(m, edition) {
  return one(m, 'SELECT MAX(version) v FROM edition_art WHERE edition=?', edition).v || 1;
}
async function signedArt(m, edition, definition, version, fields) {
  return JSON.stringify(await E.signRevision({ mint: m.mint, edition, definition },
    { key: m.key, version, ...fields }, await m.resolveSigningKey(m.key)));
}
function chooseArt(m, owner, { serial, version }) {
  requireThat(discord(owner) && typeof serial === 'string' && /^\d{12}$/.test(serial));
  return m.transaction(() => {
    const row = one(m, 'SELECT c.id,c.edition FROM issued i JOIN edition_copies c ON c.id=i.id WHERE i.owner=? AND i.serial=? AND c.proof IS NOT NULL', owner, serial);
    requireThat(row, 'Edition not found in your collection.');
    if (version === null) m.exec('DELETE FROM edition_pins WHERE owner=? AND copy=?', owner, row.id);
    else {
      requireThat(Number.isSafeInteger(version) && version > 0 && version <= latest(m, row.edition), 'Unknown artwork version.');
      m.exec('INSERT OR REPLACE INTO edition_pins(owner,copy,version) VALUES(?,?,?)', owner, row.id, version);
    }
    return { ok: true };
  });
}
async function admin(m, d, art, secret) {
  if (d.action === 'recover') {
    requireThat(uuid(d.release) && uuid(d.id));
    return prints.recover(secret, m, d.release, d.id, requireThat);
  }
  if (d.action === 'restore-print') {
    const release = getSpec(m, 'releases', d.release);
    return m.transaction(() => {
      const current = prints.version(m,release).version;
      requireThat(d.base === current, 'Design changed. Reopen the latest version.');
      requireThat(Number.isSafeInteger(d.version) && d.version >= 1 && d.version < current, 'Select an earlier version.');
      const previous = prints.version(m, release, d.version);
      prints.save(m, release.id, current+1, JSON.stringify(previous.print), previous.poster || '');
      return { version: current+1 };
    });
  }
  if (d.action === 'print' || d.action === 'revise-print') {
    const release = getSpec(m, 'releases', d.release);
    const current = prints.version(m, release).version;
    if (d.action === 'print') {
      requireThat(d.version == null || Number.isSafeInteger(d.version) && d.version >= 1 && d.version <= current);
      return { current, ...prints.version(m, release, d.version) };
    }
    requireThat(Object.keys(d).every(k => ['action','release','base','print','poster'].includes(k)), 'Only the pack design can change.');
    const settings = await prints.prepare(art,d,requireThat);
    return m.transaction(() => {
      requireThat(d.base === current && prints.version(m, release).version === current, 'Design changed. Reopen the latest version.');
      prints.save(m, release.id, current + 1, settings, d.poster);
      return { version: current + 1 };
    });
  }
  if (d.action === 'list') {
    return {
      recovery: prints.configured(secret),
      editions: m.exec(`SELECT e.id,e.spec,e.minted,a.version,a.signed FROM editions e
        LEFT JOIN edition_art a ON a.edition=e.id AND a.version=(SELECT MAX(version) FROM edition_art WHERE edition=e.id)
        ORDER BY e.rowid DESC`).map(({signed,version,id,spec,minted}) => ({
          id, spec: JSON.parse(spec), minted, version: version || 1,
          ...(signed && { artwork: E.artworkFields(JSON.parse(signed)) })
        })),
      releases: m.exec(`SELECT r.id,r.spec,r.opened,p.poster,p.settings,COALESCE(p.version,1) version FROM releases r
        LEFT JOIN release_prints p ON p.release=r.id AND p.version=(SELECT MAX(version) FROM release_prints WHERE release=r.id)
        ORDER BY r.rowid DESC`).map(({settings,...r}) => ({ ...r, spec: JSON.parse(r.spec),
          images: JSON.parse(settings)?.layers.map(l => l.image).filter(Boolean) || [] }))
    };
  }
  if (d.action === 'artwork') {
    const row = getSpec(m, 'editions', d.id);
    const current = latest(m, row.id), version = d.version ?? current;
    requireThat(Number.isSafeInteger(version) && version >= 1 && version <= current);
    const signed = one(m, 'SELECT signed FROM edition_art WHERE edition=? AND version=?', row.id, version)?.signed;
    return { current, version, ...E.artworkFields(signed ? JSON.parse(signed) : row.spec) };
  }
  if (d.action === 'revise') {
    requireThat(Object.keys(d).every(k => ['action', 'id', 'base', 'front', 'back', 'expressions', 'design', 'coat', 'clip'].includes(k)), 'Only artwork and sound can change.');
    const row = getSpec(m, 'editions', d.id);
    const fields = await validateArt(art, d);
    requireThat(Number.isSafeInteger(d.base) && d.base > 0);
    const version = d.base + 1;
    const signed = await signedArt(m, row.id, row.digest, version, fields);
    return m.transaction(() => {
      requireThat(latest(m, row.id) === d.base, 'Artwork changed. Reopen the editor before publishing.');
      m.exec('INSERT INTO edition_art VALUES(?,?,?)', row.id, version, signed);
      return { version };
    });
  }
  if (d.action === 'history') {
    requireThat(uuid(d.release) && Number.isSafeInteger(d.offset) && d.offset >= 0);
    const codes = m.exec('SELECT id,cap,uses,target,expires,disabled,sensitive,EXISTS(SELECT 1 FROM edition_recovery r WHERE r.id=c.id) recoverable FROM edition_codes c WHERE release=? ORDER BY rowid DESC LIMIT 100 OFFSET ?', d.release, d.offset);
    const claims = m.exec('SELECT code,owner,claimed,pack FROM edition_claims WHERE release=? ORDER BY rowid DESC LIMIT 100 OFFSET ?', d.release, d.offset);
    for (const claim of claims) {
      claim.numbers = m.exec('SELECT edition,number FROM edition_copies WHERE pack=? ORDER BY rowid', claim.pack);
      delete claim.pack;
    }
    return { codes, claims };
  }
  if (d.action === 'disable') {
    requireThat(uuid(d.id));
    m.exec('UPDATE edition_codes SET disabled=1 WHERE id=?', d.id);
    return { ok: true };
  }
  if (d.action === 'edition') {
    const fields = await validateArt(art, d);
    const spec = validate(() => ({ name: E.name(d.name), ...fields, supply: E.limit(d.supply), rule: E.rule(d.rule) }));
    const prepared = E.roll(spec.rule, 512);
    requireThat(prepared, 'No matching roll. Check the Ability and trait ranges.');
    const key = id(), text = JSON.stringify(spec);
    const definition = await E.hash(text);
    const signed = (fields.expressions || fields.clip || fields.coat || fields.design) && await signedArt(m, key, definition, 1, fields);
    m.transaction(() => {
      m.exec('INSERT INTO editions(id,spec,digest,prepared) VALUES(?,?,?,?)', key, text, definition, prepared);
      if (signed) m.exec('INSERT INTO edition_art VALUES(?,?,?)', key, 1, signed);
    });
    return { id: key };
  }
  if (d.action === 'pack') {
    requireThat(Array.isArray(d.items) && d.items.length >= 1 && d.items.length <= 5 && new Set(d.items).size === d.items.length &&
      typeof d.repeat === 'boolean', 'Choose one to five editions.');
    for (const item of d.items) getSpec(m, 'editions', item);
    const spec = validate(() => ({ name: E.name(d.name), wrapper: E.image(d.wrapper), items: d.items, cap: E.limit(d.cap), repeat: d.repeat }));
    if (spec.wrapper) requireThat(await art?.head(spec.wrapper), 'Upload the wrapper first.');
    spec.preview = d.preview ?? false;
    spec.social = d.social ?? 'generic';
    requireThat(typeof spec.preview === 'boolean' && ['generic','pack','mystery'].includes(spec.social));
    const settings = d.print ? await prints.prepare(art,d,requireThat) : null;
    const key = id();
    m.transaction(() => {
      m.exec('INSERT INTO releases(id,spec) VALUES(?,?)', key, JSON.stringify(spec));
      if (settings) prints.save(m,key,1,settings,d.poster);
    });
    return { id: key };
  }
  requireThat(d.action === 'codes');
  getSpec(m, 'releases', d.release);
  const cap = validate(() => E.limit(d.cap));
  requireThat((d.target === null || discord(d.target)) && (d.expires === null || (Number.isSafeInteger(d.expires) && d.expires > now())) &&
    typeof d.sensitive === 'boolean' && Number.isInteger(d.count) && d.count > 0 && d.count <= 100 && (!d.text || d.count === 1),
    'Check code count, Discord ID and expiry.');
  requireThat(d.recover == null || typeof d.recover === 'boolean');
  requireThat(!d.recover || prints.configured(secret), 'Set up a code recovery key before enabling recovery.');
  const codes = await Promise.all(Array.from({ length: d.count }, async () => {
    const text = d.text ? codeText(d.text) : generated();
    const folded = await digest(m, text.toLowerCase());
    const key = id(), sealed = d.recover ? await prints.seal(secret,m,d.release,key,text) : null;
    return { id: key, sealed, text, folded, hash: d.sensitive ? await digest(m, text) : folded };
  }));
  m.transaction(() => {
    for (const code of codes) {
      requireThat(!one(m, 'SELECT 1 FROM edition_codes WHERE folded=? AND (sensitive=0 OR ?=0 OR digest=?)', code.folded, +d.sensitive, code.hash),
        'That code already exists or overlaps another code.');
      m.exec('INSERT INTO edition_codes(id,release,digest,folded,sensitive,cap,target,expires) VALUES(?,?,?,?,?,?,?,?)',
        code.id, d.release, code.hash, code.folded, +d.sensitive, cap, d.target, d.expires);
      if (code.sealed) m.exec('INSERT INTO edition_recovery VALUES(?,?)',code.id,code.sealed);
    }
  });
  return { codes: codes.map(({ id, text }) => ({ id, text })) };
}

async function lookup(m, text) {
  const [exact, folded] = await Promise.all([digest(m, text), digest(m, text.toLowerCase())]);
  return () => one(m, 'SELECT * FROM edition_codes WHERE (digest=? AND sensitive=1) OR (digest=? AND sensitive=0)', exact, folded);
}
// Anonymous scans can only read the published preview, never claim, reserve or inspect a lineup.
async function landing(m, input) {
  const find = await lookup(m, codeText(input));
  const c = find();
  if (!c || c.disabled || (c.expires && c.expires <= now()) || (c.cap && c.uses >= c.cap)) return null;
  const r = getSpec(m, 'releases', c.release), s = r.spec;
  if (!s.preview && s.social !== 'pack' && s.social !== 'mystery') return null;
  if (s.cap && r.opened >= s.cap) return null;
  return { preview: !!s.preview, social: s.social, name: s.name, count: s.items.length, poster: prints.version(m, r).poster };
}

async function redeem(m, owner, input) {
  requireThat(discord(owner) && typeof input.open === 'boolean');
  const find = await lookup(m, codeText(input.code));
  const result = m.transaction(() => {
    const code = find();
    requireThat(code && (!code.target || code.target === owner), 'Code unavailable.');
    const request = 'edition:' + code.id;
    const rows = () => m.exec('SELECT * FROM issued WHERE owner=? AND request=? ORDER BY quintile', owner, request);
    if (one(m, 'SELECT 1 FROM edition_claims WHERE owner=? AND code=?', owner, code.id)) {
      requireThat(input.open, 'You already opened this code. Check your collection.');
      return { records: rows() };
    }
    requireThat(!code.disabled && (!code.expires || code.expires > now()) && (!code.cap || code.uses < code.cap), 'Code unavailable.');
    const release = getSpec(m, 'releases', code.release);
    const { spec, opened } = release;
    requireThat(!spec.cap || opened < spec.cap, 'Pack sold out.');
    requireThat(spec.repeat || !one(m, 'SELECT 1 FROM edition_claims WHERE owner=? AND release=?', owner, code.release), 'You already opened this pack.');
    const items = spec.items.map(key => getSpec(m, 'editions', key));
    requireThat(items.every(r => !r.spec.supply || r.minted < r.spec.supply), 'Edition fully claimed.');
    const design = prints.version(m, release);
    if (!input.open) return { name: spec.name, wrapper: spec.wrapper, count: items.length, ...design };
    requireThat(input.version === undefined || input.version === design.version, 'Pack design changed. Check the code again.');
    const state = m.state(), pack = id(), time = now();
    requireThat(state.next_serial + items.length - 1 <= 999999999999, 'Serial range exhausted.');
    m.exec('INSERT INTO edition_claims VALUES(?,?,?,?,?)', code.id, code.release, owner, pack, time);
    m.exec('UPDATE edition_codes SET uses=uses+1 WHERE id=?', code.id);
    m.exec('UPDATE releases SET opened=opened+1 WHERE id=?', code.release);
    items.forEach((r, i) => {
      const { rule, supply } = r.spec, number = r.minted + 1, key = m.newId();
      const dna = r.prepared || E.roll(rule, 512);
      requireThat(dna, 'No matching roll yet. Retry to finish opening.');
      const next = (!supply || number < supply) && rule.ranges.ability ? E.roll(rule) : null;
      m.exec('UPDATE editions SET minted=?,prepared=? WHERE id=?', number, next, r.id);
      m.exec(`INSERT INTO issued (id,serial,dna,batch,owner,revision,request,pack_id,quintile,issued_at,key,certificate,favorite)
        VALUES(?,?,?,?,?,1,?,?,?,?,?,NULL,0)`, key, String(state.next_serial + i).padStart(12, '0'), dna, state.batch, owner, request, pack, i + 1, time, m.key);
      const data = { edition: r.id, number, supply, stats: rule.mode === 'random' ? 'random' : 'set',
        definition: r.digest, release: spec.name, name: r.spec.name, front: r.spec.front, back: r.spec.back };
      m.exec('INSERT INTO edition_copies(id,edition,number,pack,data) VALUES(?,?,?,?,?)', key, r.id, number, pack, JSON.stringify(data));
    });
    m.exec('UPDATE mint_state SET next_serial=next_serial+? WHERE singleton=1', items.length);
    return { records: rows() };
  });
  if (!result.records) return result;
  const certificates = await m.certify(result.records);
  const copies = attach(m, result.records);
  return { certificates, editions: copies.map(row => row.edition), artwork: copies.map(row => row.artwork) };
}
function attach(m, rows, publicOnly = false) {
  if (!rows.length) return rows;
  if (rows.length > 80) return [...attach(m, rows.slice(0, 80), publicOnly), ...attach(m, rows.slice(80), publicOnly)];
  const serials = rows.map(row => row.serial);
  const records = m.exec(`SELECT i.serial,c.proof,p.version pin,a.signed,
    (SELECT MAX(version) FROM edition_art WHERE edition=c.edition) latest
    FROM issued i JOIN edition_copies c ON c.id=i.id
    LEFT JOIN edition_pins p ON p.owner=i.owner AND p.copy=c.id
    LEFT JOIN edition_art a ON a.edition=c.edition AND a.version=COALESCE(p.version,
      (SELECT MAX(version) FROM edition_art WHERE edition=c.edition))
    WHERE i.serial IN (${serials.map(() => '?').join(',')}) AND c.proof IS NOT NULL`, ...serials);
  const bySerial = new Map(records.map(r => [r.serial, r]));
  return rows.map(row => {
    const record = bySerial.get(row.serial);
    if (!record) return row;
    const edition = JSON.parse(record.proof), revision = JSON.parse(record.signed);
    if (publicOnly) return { ...row, edition: E.appearance({ ...edition, ...revision }) };
    return { ...row, edition, artwork: { latest: record.latest || 1, pin: record.pin, revision } };
  });
}
module.exports = { init, admin, landing, redeem, attach, chooseArt, Problem };
