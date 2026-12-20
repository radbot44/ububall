'use strict';
const design = require('../shared/pack-design.js');
const E = require('../shared/editions.js');

function init(m) {
  m.exec(`CREATE TABLE IF NOT EXISTS release_prints (
    release TEXT NOT NULL, version INTEGER NOT NULL, settings TEXT NOT NULL, poster TEXT NOT NULL,
    PRIMARY KEY(release,version)) STRICT`);
  m.exec('CREATE TABLE IF NOT EXISTS edition_recovery (id TEXT PRIMARY KEY, sealed TEXT NOT NULL) STRICT');
}
function version(m, release, n) {
  const row = m.exec('SELECT * FROM release_prints WHERE release=? AND version<=? ORDER BY version DESC LIMIT 1',
    release.id, n ?? Number.MAX_SAFE_INTEGER)[0];
  return row ? { version: row.version, print: JSON.parse(row.settings), poster: row.poster || null }
    : { version: 1, print: null, poster: release.spec.wrapper?.split('.')[0] || null };
}
async function prepare(art, data, check) {
  let print;
  try { print = design.normalize(data.print); E.image(data.poster); }
  catch { check(false, 'Invalid pack design.'); }
  check(data.poster && (print.sound !== 'custom' || print.audio), 'Upload your artwork or sound first.');
  const keys = new Set([data.poster, ...print.layers.map(l => l.image).filter(Boolean)]);
  if (print.audio) keys.add('audio/' + print.audio);
  const items = [...keys];
  for (let i = 0; i < items.length; i += 5) {
    const heads = await Promise.all(items.slice(i,i+5).map(k => art?.head(k)));
    check(heads.every(Boolean), 'A pack asset is missing. Upload it again.');
  }
  return JSON.stringify(print);
}
function save(m, release, n, print, poster) {
  m.exec('INSERT INTO release_prints VALUES(?,?,?,?)', release, n, print, poster);
}

const encode = s => new TextEncoder().encode(s);
const raw = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
const base64 = a => btoa(String.fromCharCode(...new Uint8Array(a)));
function configured(secret) {
  return typeof secret === 'string' && /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(secret);
}
function key(secret) {
  return crypto.subtle.importKey('raw', raw(secret), 'AES-GCM', false, ['encrypt','decrypt']);
}
function params(m, release, id, iv) {
  return { name: 'AES-GCM', iv, additionalData: encode(JSON.stringify(['pack-code-v1',m.mint,release,id])) };
}
async function seal(secret, m, release, id, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(params(m,release,id,iv), await key(secret), encode(text));
  return base64(iv) + '.' + base64(data);
}
async function recover(secret, m, release, id, check) {
  const row = m.exec(`SELECT sealed FROM edition_recovery JOIN edition_codes USING(id) WHERE id=? AND release=?`, id, release)[0];
  check(row && configured(secret), 'Code recovery unavailable.');
  try {
    const [iv, data] = row.sealed.split('.');
    const plain = await crypto.subtle.decrypt(params(m,release,id,raw(iv)), await key(secret), raw(data));
    return { id, text: new TextDecoder().decode(plain) };
  } catch { check(false, 'Could not recover code with the configured key.'); }
}
module.exports = { init, version, prepare, save, configured, seal, recover };
