'use strict';
const E = require('../shared/editions.js');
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
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'UBU-' + Array.from(crypto.getRandomValues(new Uint8Array(20)), n => abc[n & 31]).join('').match(/.{5}/g).join('-');
}
async function admin(m, d, art) {
  if (d.action === 'list') {
    return {
      editions: m.exec('SELECT id,spec,minted FROM editions ORDER BY rowid DESC').map(r => ({ ...r, spec: JSON.parse(r.spec) })),
      releases: m.exec('SELECT id,spec,opened FROM releases ORDER BY rowid DESC').map(r => ({ ...r, spec: JSON.parse(r.spec) }))
    };
  }
  if (d.action === 'history') {
    requireThat(uuid(d.release) && Number.isSafeInteger(d.offset) && d.offset >= 0);
    const codes = m.exec('SELECT id,cap,uses,target,expires,disabled,sensitive FROM edition_codes WHERE release=? ORDER BY rowid DESC LIMIT 100 OFFSET ?', d.release, d.offset);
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
    const spec = validate(() => ({ ...E.appearance(d), supply: E.limit(d.supply), rule: E.rule(d.rule) }));
    const keys = [spec.front, spec.back].filter(Boolean).flatMap(side => side.split('.'));
    for (const key of new Set(keys)) requireThat(await art?.head(key), 'Upload the artwork first.');
    const prepared = E.roll(spec.rule, 512);
    requireThat(prepared, 'No matching roll. Check the Ability and trait ranges.');
    const key = id(), text = JSON.stringify(spec);
    m.exec('INSERT INTO editions(id,spec,digest,prepared) VALUES(?,?,?,?)', key, text, await E.hash(text), prepared);
    return { id: key };
  }
  if (d.action === 'pack') {
    requireThat(Array.isArray(d.items) && d.items.length >= 1 && d.items.length <= 5 && new Set(d.items).size === d.items.length &&
      typeof d.repeat === 'boolean', 'Choose one to five editions.');
    for (const item of d.items) getSpec(m, 'editions', item);
    const spec = validate(() => ({ name: E.name(d.name), wrapper: E.image(d.wrapper), items: d.items, cap: E.limit(d.cap), repeat: d.repeat }));
    if (spec.wrapper) requireThat(await art?.head(spec.wrapper), 'Upload the wrapper first.');
    const key = id();
    m.exec('INSERT INTO releases(id,spec) VALUES(?,?)', key, JSON.stringify(spec));
    return { id: key };
  }
  requireThat(d.action === 'codes');
  getSpec(m, 'releases', d.release);
  const cap = validate(() => E.limit(d.cap));
  requireThat((d.target === null || discord(d.target)) && (d.expires === null || (Number.isSafeInteger(d.expires) && d.expires > now())) &&
    typeof d.sensitive === 'boolean' && Number.isInteger(d.count) && d.count > 0 && d.count <= 100 && (!d.text || d.count === 1),
    'Check code count, Discord ID and expiry.');
  const codes = await Promise.all(Array.from({ length: d.count }, async () => {
    const text = d.text ? codeText(d.text) : generated();
    const folded = await digest(m, text.toLowerCase());
    return { id: id(), text, folded, hash: d.sensitive ? await digest(m, text) : folded };
  }));
  m.transaction(() => {
    for (const code of codes) {
      requireThat(!one(m, 'SELECT 1 FROM edition_codes WHERE folded=? AND (sensitive=0 OR ?=0 OR digest=?)', code.folded, +d.sensitive, code.hash),
        'That code already exists or overlaps another code.');
      m.exec('INSERT INTO edition_codes(id,release,digest,folded,sensitive,cap,target,expires) VALUES(?,?,?,?,?,?,?,?)',
        code.id, d.release, code.hash, code.folded, +d.sensitive, cap, d.target, d.expires);
    }
  });
  return { codes: codes.map(({ id, text }) => ({ id, text })) };
}

async function redeem(m, owner, input) {
  requireThat(discord(owner) && typeof input.open === 'boolean');
  const text = codeText(input.code);
  const [exact, folded] = await Promise.all([digest(m, text), digest(m, text.toLowerCase())]);
  const result = m.transaction(() => {
    const code = one(m, 'SELECT * FROM edition_codes WHERE (digest=? AND sensitive=1) OR (digest=? AND sensitive=0)', exact, folded);
    requireThat(code && (!code.target || code.target === owner), 'Code unavailable.');
    const request = 'edition:' + code.id;
    const rows = () => m.exec('SELECT * FROM issued WHERE owner=? AND request=? ORDER BY quintile', owner, request);
    if (one(m, 'SELECT 1 FROM edition_claims WHERE owner=? AND code=?', owner, code.id)) {
      requireThat(input.open, 'You already opened this code. Check your collection.');
      return { records: rows() };
    }
    requireThat(!code.disabled && (!code.expires || code.expires > now()) && (!code.cap || code.uses < code.cap), 'Code unavailable.');
    const { spec, opened } = getSpec(m, 'releases', code.release);
    requireThat(!spec.cap || opened < spec.cap, 'Pack sold out.');
    requireThat(spec.repeat || !one(m, 'SELECT 1 FROM edition_claims WHERE owner=? AND release=?', owner, code.release), 'You already opened this pack.');
    const items = spec.items.map(key => getSpec(m, 'editions', key));
    requireThat(items.every(r => !r.spec.supply || r.minted < r.spec.supply), 'Edition fully claimed.');
    if (!input.open) return { name: spec.name, wrapper: spec.wrapper, count: items.length };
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
        definition: r.digest, release: spec.name, ...E.appearance(r.spec) };
      m.exec('INSERT INTO edition_copies(id,edition,number,pack,data) VALUES(?,?,?,?,?)', key, r.id, number, pack, JSON.stringify(data));
    });
    m.exec('UPDATE mint_state SET next_serial=next_serial+? WHERE singleton=1', items.length);
    return { records: rows() };
  });
  if (!result.records) return result;
  return { certificates: await m.certify(result.records), editions: result.records.map(row => proof(m, row.id)) };
}
function proof(m, key) {
  const text = one(m, 'SELECT proof FROM edition_copies WHERE id=?', key)?.proof;
  return text ? JSON.parse(text) : null;
}
function attach(m, rows, publicOnly = false) {
  if (!rows.length) return rows;
  if (rows.length > 80) return [...attach(m, rows.slice(0, 80), publicOnly), ...attach(m, rows.slice(80), publicOnly)];
  const serials = rows.map(row => row.serial);
  const records = m.exec('SELECT i.serial,c.proof FROM issued i JOIN edition_copies c ON c.id=i.id WHERE i.serial IN (' +
    serials.map(() => '?').join(',') + ') AND c.proof IS NOT NULL', ...serials);
  const bySerial = new Map(records.map(r => [r.serial, JSON.parse(r.proof)]));
  return rows.map(row => {
    const edition = bySerial.get(row.serial);
    return edition ? { ...row, edition: publicOnly ? E.appearance(edition) : edition } : row;
  });
}
module.exports = { init, admin, redeem, attach, Problem };
