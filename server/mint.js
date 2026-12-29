'use strict';
const editions = require('./editions.js');
const { sign: signEdition, portrait } = require('../shared/editions.js');
const { sign } = require('../shared/ubu-file.js');
const ubu = require('../shared/ubu.js');
const { scoreRarity, starterTeam } = require('../shared/rarity.js');
const { isCharged } = require('../shared/ability.js');
const { decode, fromCode, PALETTE, read } = ubu;

const MAX_SERIAL = 999999999999;
const DEFAULT_BATCH_SIZE = 1000;
const PACK_SIZE = 5;
const TEAM_LIMIT = 30, TEAM_NAME_LIMIT = 40;

const randomCode = size => {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function integer(value, max, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${label}.`);
}

function identity(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(value);
}

const discordOwner = owner => typeof owner === 'string' && /^[1-9][0-9]{0,19}$/.test(owner);

function issuanceRequest(owner, request, lifetimeLimit) {
  if (!discordOwner(owner) || typeof request !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(request)) throw new Error('Invalid issuance request.');
  if (lifetimeLimit !== undefined && (!Number.isSafeInteger(lifetimeLimit) || lifetimeLimit < 0)) throw new Error('Invalid lifetime limit.');
}

// Removes saved account records and permanently dissociates issued rows from a Discord snowflake
// while preserving non-identifying serial sequence integrity (works on active and retired schemas).
function purgeOwnerStorage(storage, owner) {
  if (!discordOwner(owner)) throw new Error('Invalid account owner.');
  const exec = (sql, ...bindings) => Array.from(storage.exec(sql, ...bindings));
  return storage.transactionSync(() => {
    const tables = new Set(exec("SELECT name FROM sqlite_master WHERE type='table'").map(row => row.name));
    for (const table of ['saved_teams', 'profile_avatars', 'pack_choices', 'pack_offers', 'pack_selections', 'mint_account_counts', 'edition_pins']) {
      if (tables.has(table)) exec(`DELETE FROM ${table} WHERE owner=?`, owner);
    }
    if (tables.has('edition_claims')) exec('DELETE FROM edition_claims WHERE owner=?', owner);
    if (tables.has('edition_recovery')) exec('DELETE FROM edition_recovery WHERE id IN (SELECT id FROM edition_codes WHERE target=?)', owner);
    if (tables.has('edition_codes')) exec('UPDATE edition_codes SET disabled=1,target=NULL WHERE target=?', owner);
    let dissociated = 0;
    if (tables.has('issued')) {
      const cols = new Set(exec('PRAGMA table_info(issued)').map(col => col.name));
      const resetFav = cols.has('favorite') ? ', favorite=0' : '';
      dissociated = exec(
        `UPDATE issued SET owner='deleted:' || id, request='deleted:' || id${resetFav} WHERE owner=? RETURNING id`,
        owner
      ).length;
    }
    return { deleted: true, dissociated };
  });
}

// Starter packs (the signup pack and the Bonus Packs) are recorded as issuance under reserved request
// IDs. The colon keeps them apart from caller request IDs. Signup and tour are exactly-once per account;
// the day number makes each daily Bonus Pack exactly-once per UTC day. Stored IDs never change meaning.
const utcDay = () => Math.floor(Date.now() / 86400000);
const STARTER_KINDS = ['signup', 'daily', 'tour'];
const starterRequest = kind => kind === 'daily' ? 'starter:daily:' + utcDay() : 'starter:' + kind;

// A pack's wrapper comes from its random choice token, so each pack is independently random yet
// stays the same when an offer is shown again. Summing the 6-bit digits keeps the bias negligible.
const PACK_TYPES = [
  'plastic', 'foil', 'blob', 'gumball', 'egg', 'gift', 'cookie', 'envelope',
  'bubblewrap', 'bands', 'ice', 'tin', 'can', 'stickers', 'bag', 'chocolate',
  'vacuum', 'spring', 'orange', 'ferro', 'bubbles', 'pucks', 'peanuts', 'scratch'
];
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const packType = token => PACK_TYPES[[...token].reduce((sum, digit) => sum + BASE64URL.indexOf(digit), 0) % PACK_TYPES.length];

function randomBelow(size) {
  const limit = 4294967296 - (4294967296 % size);
  let roll;
  do { roll = crypto.getRandomValues(new Uint32Array(1))[0]; } while (roll >= limit);
  return roll % size;
}

function packHint(source) {
  const dna = source instanceof Uint8Array ? source : fromCode(source), colors = [];
  let textured = false;
  for (let i = 0; i < 5; i++) {
    const start = 64 + 18 * i;
    colors.push(PALETTE[read(dna, start, 5)][1]);
    if (read(dna, start + 8, 5) === 31) textured = true;
  }
  return { background: colors[0], accents: colors.slice(1), textured };
}

// Internal service only. The caller must authenticate and authorize every issuance.
// storage supplies synchronous exec(sql, ...bindings) and transactionSync(callback).
class Mint {
  constructor(storage, { mint, key, resolveSigningKey, logSqlReads = false }) {
    if (!identity(mint) || typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(key) || typeof resolveSigningKey !== 'function') throw new Error('Invalid mint configuration.');
    this.storage = storage;
    this.mint = mint;
    this.key = key;
    this.resolveSigningKey = resolveSigningKey;
    this.logSqlReads = logSqlReads;
    this.transaction(() => {
      this.exec(`CREATE TABLE IF NOT EXISTS mint_state (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), mint TEXT NOT NULL,
        next_serial INTEGER NOT NULL, batch INTEGER NOT NULL, size INTEGER NOT NULL,
        prepared INTEGER NOT NULL, remaining INTEGER NOT NULL, start_serial INTEGER NOT NULL) STRICT`);

      // Seamless migration from pre-pack single-ubu schema
      const hasInventory = this.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory'").length > 0;
      if (hasInventory) {
        const invCols = this.exec('PRAGMA table_info(inventory)').map(c => c.name);
        if (!invCols.includes('pack_slot')) {
          this.exec('DROP TABLE inventory');
          const state = this.exec('SELECT * FROM mint_state WHERE singleton=1')[0];
          if (state && (state.remaining > 0 || state.prepared < state.size)) {
            this.exec('UPDATE mint_state SET prepared=size, remaining=0 WHERE singleton=1');
          }
        }
      }

      this.exec(`CREATE TABLE IF NOT EXISTS inventory (
        pack_slot INTEGER NOT NULL, quintile INTEGER NOT NULL, id TEXT NOT NULL UNIQUE, serial TEXT NOT NULL UNIQUE, dna TEXT NOT NULL) STRICT`);
      this.exec('CREATE INDEX IF NOT EXISTS inventory_pack ON inventory(pack_slot)');

      const hasIssued = this.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='issued'").length > 0;
      if (hasIssued) {
        const issuedCols = this.exec('PRAGMA table_info(issued)').map(c => c.name);
        if (!issuedCols.includes('pack_id')) {
          this.exec(`CREATE TABLE issued_new (
            id TEXT PRIMARY KEY, serial TEXT NOT NULL UNIQUE, dna TEXT NOT NULL,
            batch INTEGER NOT NULL, owner TEXT NOT NULL, revision INTEGER NOT NULL,
            request TEXT NOT NULL, pack_id TEXT NOT NULL, quintile INTEGER NOT NULL,
            issued_at INTEGER NOT NULL, key TEXT NOT NULL,
            certificate TEXT, UNIQUE(owner, request, id)) STRICT`);
          this.exec(`INSERT INTO issued_new (id, serial, dna, batch, owner, revision, request, pack_id, quintile, issued_at, key, certificate)
            SELECT id, serial, dna, batch, owner, revision, request, request, 0, issued_at, key, certificate FROM issued`);
          this.exec('DROP TABLE issued');
          this.exec('ALTER TABLE issued_new RENAME TO issued');
        }
      } else {
        this.exec(`CREATE TABLE IF NOT EXISTS issued (
          id TEXT PRIMARY KEY, serial TEXT NOT NULL UNIQUE, dna TEXT NOT NULL,
          batch INTEGER NOT NULL, owner TEXT NOT NULL, revision INTEGER NOT NULL,
          request TEXT NOT NULL, pack_id TEXT NOT NULL, quintile INTEGER NOT NULL,
          issued_at INTEGER NOT NULL, key TEXT NOT NULL,
          certificate TEXT, UNIQUE(owner, request, id)) STRICT`);
      }

      // Add account-scoped favorites without touching certificates. ALTER is transactional and
      // safe on an existing Durable Object or local SQLite database.
      const columns = this.exec('PRAGMA table_info(issued)').map(column => column.name);
      if (!columns.includes('favorite')) this.exec('ALTER TABLE issued ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1))');
      // Browsers sort collections themselves; drop the retired server sort keys and their indexes.
      // Also drop issued_owner: issued_recent_sort already leads on owner, and keeping issued_owner
      // causes SQLite to scan the whole collection on serial IN (...) queries instead of seeking serial UNIQUE.
      for (const index of ['issued_old_sort', 'issued_rarity_sort', 'issued_serial_sort', 'issued_favorite_sort', 'issued_rarity_backfill', 'issued_owner']) {
        this.exec('DROP INDEX IF EXISTS ' + index);
      }
      if (columns.includes('rarity_bits')) this.exec('ALTER TABLE issued DROP COLUMN rarity_bits');
      this.exec('DROP TABLE IF EXISTS rarity_revision');
      this.exec('CREATE INDEX IF NOT EXISTS issued_recent_sort ON issued(owner, (certificate IS NULL), issued_at DESC, serial DESC)');
      this.exec('CREATE INDEX IF NOT EXISTS issued_request ON issued(owner, request)');
      this.exec('INSERT OR IGNORE INTO mint_state (singleton, mint, next_serial, batch, size, prepared, remaining, start_serial) VALUES (1, ?, 1, 0, 0, 0, 0, 0)', mint);
      if (this.state().mint !== mint) throw new Error('Database belongs to another mint.');
      if (!this.exec('PRAGMA table_info(inventory)').some(c => c.name === 'batch')) {
        this.exec('ALTER TABLE inventory ADD COLUMN batch INTEGER NOT NULL DEFAULT 0');
        this.exec('UPDATE inventory SET batch=?', this.state().batch);
      }
      // Batch is added above for pre-existing databases before creating this index.
      this.exec('CREATE INDEX IF NOT EXISTS inventory_offer_lookup ON inventory(quintile, batch, pack_slot)');
      this.exec(`CREATE TABLE IF NOT EXISTS pack_offers (
        owner TEXT PRIMARY KEY, request TEXT NOT NULL, expires INTEGER NOT NULL) STRICT`);
      this.exec(`CREATE TABLE IF NOT EXISTS pack_choices (
        token TEXT PRIMARY KEY, owner TEXT NOT NULL, position INTEGER NOT NULL,
        anchor TEXT NOT NULL UNIQUE, UNIQUE(owner, position)) STRICT`);
      this.exec(`CREATE TABLE IF NOT EXISTS pack_selections (
        owner TEXT NOT NULL, request TEXT NOT NULL, choice TEXT NOT NULL, PRIMARY KEY(owner, request)) STRICT`);
      // Each account's saved ububall teams, as one validated JSON document.
      this.exec('CREATE TABLE IF NOT EXISTS saved_teams (owner TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT');
      this.exec('CREATE TABLE IF NOT EXISTS profile_avatars (owner TEXT PRIMARY KEY, serial TEXT NOT NULL) STRICT');
      this.exec(`CREATE TABLE IF NOT EXISTS mint_account_counts (
        owner TEXT PRIMARY KEY, regular_packs INTEGER NOT NULL CHECK(regular_packs >= 0)) STRICT`);
      this.exec('CREATE TABLE IF NOT EXISTS mint_migrations (id TEXT PRIMARY KEY) STRICT');
      editions.init(this);
      // Backfill historical ownership once. The marker and counts are committed atomically.
      if (!this.exec("SELECT 1 FROM mint_migrations WHERE id='regular-pack-counts-v1'").length) {
        this.exec(`INSERT INTO mint_account_counts (owner, regular_packs)
          SELECT owner, COUNT(DISTINCT request) FROM issued
          WHERE request NOT LIKE 'starter:%' AND request NOT LIKE 'edition:%' GROUP BY owner
          ON CONFLICT(owner) DO UPDATE SET regular_packs=excluded.regular_packs`);
        this.exec("INSERT INTO mint_migrations (id) VALUES ('regular-pack-counts-v1')");
      }
    });
  }
  exec(sql, ...bindings) {
    const cursor = this.storage.exec(sql, ...bindings);
    const rows = Array.from(cursor);
    // Opt-in diagnostics: log query shapes, never SQL bindings or account identities.
    if (this.logSqlReads && typeof cursor.rowsRead === 'number' && cursor.rowsRead >= 100) {
      console.info('mint_sql_reads', { rowsRead: cursor.rowsRead, sql: sql.replace(/\s+/g, ' ').trim().slice(0, 240) });
    }
    return rows;
  }
  transaction(callback) { return this.storage.transactionSync(callback); }
  state() { return this.exec('SELECT * FROM mint_state WHERE singleton=1')[0]; }
  newId() {
    let id;
    do { id = randomCode(16); } while (this.exec('SELECT id FROM inventory WHERE id=? UNION ALL SELECT id FROM issued WHERE id=?', id, id).length);
    return id;
  }
  // Each call commits one bounded chunk; an interrupted batch resumes on the next call.
  prepare({ batchSize = DEFAULT_BATCH_SIZE, chunkSize = 100, minimumPacks = 1 } = {}) {
    integer(batchSize, 1000000, 'batch size');
    if (batchSize % PACK_SIZE !== 0) throw new Error('Batch size must be a multiple of 5.');
    integer(chunkSize, 1000, 'chunk size');
    integer(minimumPacks, 200000, 'minimum pack inventory');
    return this.transaction(() => {
      let state = this.state();
      if (state.prepared === state.size) {
        if (state.remaining >= minimumPacks) return state;
        if (state.next_serial + batchSize - 1 > MAX_SERIAL) throw new Error('Serial range exhausted.');
        this.exec(`UPDATE mint_state SET batch=batch+1, size=?, prepared=0,
          start_serial=next_serial, next_serial=next_serial+? WHERE singleton=1`, batchSize, batchSize);
        state = this.state();
      }
      const end = Math.min(state.size, state.prepared + chunkSize);
      for (let slot = state.prepared; slot < end; slot++) {
        this.exec('INSERT INTO inventory (pack_slot, quintile, id, serial, dna, batch) VALUES (-1, 0, ?, ?, ?, ?)', this.newId(),
          String(state.start_serial + slot).padStart(12, '0'), randomCode(128), state.batch);
      }
      if (end === state.size) {
        // Sort entire batch into 5 rarity quintiles and assemble packs
        const rows = this.exec('SELECT id, dna FROM inventory WHERE pack_slot = -1');
        const scored = rows.map(r => ({
          id: r.id,
          bits: scoreRarity(decode(fromCode(r.dna))).bits
        }));
        scored.sort((a, b) => a.bits - b.bits || a.id.localeCompare(b.id));
        const numPacks = state.size / PACK_SIZE;
        const quintiles = [];
        for (let q = 0; q < PACK_SIZE; q++) {
          const slice = scored.slice(q * numPacks, (q + 1) * numPacks);
          for (let i = slice.length - 1; i > 0; i--) {
            const j = randomBelow(i + 1);
            const temp = slice[i]; slice[i] = slice[j]; slice[j] = temp;
          }
          quintiles.push(slice);
        }
        for (let p = 0; p < numPacks; p++) {
          for (let q = 0; q < PACK_SIZE; q++) {
            this.exec('UPDATE inventory SET pack_slot=?, quintile=? WHERE id=?', state.remaining + p, q + 1, quintiles[q][p].id);
          }
        }
        this.exec('UPDATE mint_state SET prepared=?, remaining=remaining+? WHERE singleton=1', state.size, numPacks);
      } else {
        this.exec('UPDATE mint_state SET prepared=? WHERE singleton=1', end);
      }
      return this.state();
    });
  }

  checkAllowance(owner, lifetimeLimit) {
    if (lifetimeLimit !== undefined && (this.exec('SELECT regular_packs FROM mint_account_counts WHERE owner=?', owner)[0]?.regular_packs ?? 0) >= lifetimeLimit) {
      throw new Error('Lifetime mint limit reached.');
    }
  }
  expireOffers() {
    const now = Math.floor(Date.now() / 1000);
    this.exec('DELETE FROM pack_choices WHERE owner IN (SELECT owner FROM pack_offers WHERE expires<=?)', now);
    this.exec('DELETE FROM pack_offers WHERE expires<=?', now);
  }
  availablePack() {
    const oldest = this.exec(`SELECT batch FROM inventory
      WHERE quintile=1 AND pack_slot>=0 AND NOT EXISTS (SELECT 1 FROM pack_choices WHERE anchor=inventory.id)
      ORDER BY batch ASC LIMIT 1`)[0];
    if (!oldest) throw new Error('Pack choices unavailable.');

    const where = 'quintile=1 AND pack_slot>=0 AND batch=? AND NOT EXISTS (SELECT 1 FROM pack_choices WHERE anchor=inventory.id)';
    const size = this.exec('SELECT COUNT(*) AS count FROM inventory WHERE ' + where, oldest.batch)[0].count;
    return this.exec('SELECT id, pack_slot FROM inventory WHERE ' + where + ' ORDER BY pack_slot LIMIT 1 OFFSET ?', oldest.batch, randomBelow(size))[0];
  }
  offer({ owner, request }, { lifetimeLimit } = {}) {
    issuanceRequest(owner, request, lifetimeLimit);
    return this.transaction(() => {
      if (this.exec('SELECT 1 FROM issued WHERE owner=? AND request=? LIMIT 1', owner, request).length) return { request, completed: true };
      this.checkAllowance(owner, lifetimeLimit);
      this.expireOffers();
      let offer = this.exec('SELECT * FROM pack_offers WHERE owner=?', owner)[0];
      if (!offer) {
        if (this.state().remaining < 3) throw new Error('Batch preparation required.');
        offer = { owner, request, expires: Math.floor(Date.now() / 1000) + 3600 };
        this.exec('INSERT INTO pack_offers (owner, request, expires) VALUES (?, ?, ?)', owner, request, offer.expires);
        for (let i = 0; i < 3; i++) {
          const pack = this.availablePack();
          this.exec('INSERT INTO pack_choices (token, owner, position, anchor) VALUES (?, ?, ?, ?)', randomCode(16), owner, i, pack.id);
        }
      }
      const choices = this.exec('SELECT * FROM pack_choices WHERE owner=? ORDER BY position', owner).map(choice => {
        const items = this.exec('SELECT dna FROM inventory WHERE pack_slot=(SELECT pack_slot FROM inventory WHERE id=?) ORDER BY quintile', choice.anchor);
        let charge = 0;
        const hints = items.map(item => {
          const dna = fromCode(item.dna);
          if (isCharged(dna)) charge++;
          return packHint(dna);
        });
        return { choice: choice.token, type: packType(choice.token), charge, hints };
      });
      return { request: offer.request, expires: offer.expires, choices };
    });
  }

  async issue({ owner, request, choice }, { lifetimeLimit } = {}) {
    // owner is an authenticated Discord snowflake supplied by trusted server code.
    issuanceRequest(owner, request, lifetimeLimit);
    if (choice !== undefined && !identity(choice)) throw new Error('Invalid pack choice.');

    const records = this.transaction(() => {
      const previous = this.exec('SELECT * FROM issued WHERE owner=? AND request=? ORDER BY quintile', owner, request);
      if (previous.length > 0) {
        if (choice !== undefined && this.exec('SELECT choice FROM pack_selections WHERE owner=? AND request=?', owner, request)[0]?.choice !== choice) throw new Error('A different pack was already selected.');
        return previous;
      }
      this.checkAllowance(owner, lifetimeLimit);
      this.expireOffers();
      const state = this.state();
      let chosenPack;
      if (choice !== undefined) {
        const selected = this.exec(`SELECT inventory.pack_slot FROM pack_choices
          JOIN pack_offers USING(owner) JOIN inventory ON inventory.id=pack_choices.anchor
          WHERE pack_choices.owner=? AND pack_offers.request=? AND token=?`, owner, request, choice)[0];
        if (!selected) throw new Error('Pack choice expired or unavailable.');
        chosenPack = selected.pack_slot;
      } else {
        if (!state.size || !state.remaining) throw new Error('Batch preparation required.');
        chosenPack = this.availablePack().pack_slot;
      }

      const packItems = this.exec('SELECT * FROM inventory WHERE pack_slot=? ORDER BY quintile', chosenPack);
      const issuedAt = Math.floor(Date.now() / 1000);
      const packId = randomCode(16);

      for (const item of packItems) {
        this.exec(`INSERT INTO issued
          (id, serial, dna, batch, owner, revision, request, pack_id, quintile, issued_at, key, certificate, favorite)
          VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, NULL, 0)`,
          item.id, item.serial, item.dna, item.batch, owner, request, packId, item.quintile, issuedAt, this.key);
      }

      this.exec('DELETE FROM inventory WHERE pack_slot=?', chosenPack);
      if (chosenPack !== state.remaining - 1) {
        this.exec('UPDATE inventory SET pack_slot=? WHERE pack_slot=?', chosenPack, state.remaining - 1);
      }
      this.exec('UPDATE mint_state SET remaining=remaining-1 WHERE singleton=1');
      // Increment exactly once in the allocation transaction; starter packs use claimStarter().
      this.exec(`INSERT INTO mint_account_counts (owner, regular_packs) VALUES (?, 1)
        ON CONFLICT(owner) DO UPDATE SET regular_packs=regular_packs+1`, owner);
      if (choice !== undefined) {
        this.exec('INSERT INTO pack_selections (owner, request, choice) VALUES (?, ?, ?)', owner, request, choice);
        this.exec('DELETE FROM pack_choices WHERE owner=?', owner);
        this.exec('DELETE FROM pack_offers WHERE owner=?', owner);
      }
      return this.exec('SELECT * FROM issued WHERE owner=? AND request=? ORDER BY quintile', owner, request);
    });

    return { certificates: await this.certify(records) };
  }

  async certify(records) {
    const unsigned = [];
    const results = await Promise.all(records.map(async record => {
      if (record.certificate) return record.certificate;
      const privateKey = await this.resolveSigningKey(record.key);
      const cert = await sign({
        mint: this.mint, id: record.id, serial: record.serial,
        dna: record.dna, issuedAt: record.issued_at, key: record.key
      }, privateKey);
      let proof = null;
      if (record.request.startsWith('edition:')) {
        const row = this.exec('SELECT data FROM edition_copies WHERE id=?', record.id)[0];
        proof = JSON.stringify(await signEdition({ mint: this.mint, ...record }, JSON.parse(row.data), privateKey));
      }
      unsigned.push({ id: record.id, cert, proof });
      return cert;
    }));
    if (unsigned.length) {
      this.transaction(() => {
        for (const { id, cert, proof } of unsigned) {
          if (proof) this.exec('UPDATE edition_copies SET proof=? WHERE id=? AND proof IS NULL', proof, id);
          this.exec('UPDATE issued SET certificate=? WHERE id=? AND certificate IS NULL', cert, id);
        }
      });
    }
    return results;
  }

  async finishPending(owner) {
    const pending = this.exec('SELECT * FROM issued WHERE owner=? AND certificate IS NULL ORDER BY issued_at, quintile', owner);
    if (pending.length) await this.certify(pending);
    return pending.length;
  }

  // What this account may open now, and the seconds until the next UTC day's daily Bonus Pack. The
  // tour Bonus Pack is reported as unopened; finishing the tour is judged in the browser (docs/mint.md).
  starterStatus(owner) {
    const open = kind => !this.exec('SELECT 1 FROM issued WHERE owner=? AND request=? LIMIT 1', owner, starterRequest(kind)).length;
    return { signup: open('signup'), daily: open('daily'), tour: open('tour'), seconds: Math.ceil((utcDay() + 1) * 86400 - Date.now() / 1000) };
  }

  // Starter ubus come straight from the rarity deciles, outside the batches: taking them from
  // inventory would leave regular packs without their rare slots. Serials follow the reserved
  // batch ranges. A pack exists only once opened, so a missed day has nothing to carry over.
  async claimStarter({ owner, kind }) {
    if (!discordOwner(owner) || !STARTER_KINDS.includes(kind)) throw new Error('Invalid issuance request.');
    const request = starterRequest(kind);
    this.transaction(() => {
      if (this.exec('SELECT 1 FROM issued WHERE owner=? AND request=? LIMIT 1', owner, request).length) return;
      const state = this.state(), team = starterTeam(ubu), issuedAt = Math.floor(Date.now() / 1000), packId = randomCode(16);
      if (state.next_serial + team.length - 1 > MAX_SERIAL) throw new Error('Serial range exhausted.');
      team.forEach((dna, i) => this.exec(`INSERT INTO issued
        (id, serial, dna, batch, owner, revision, request, pack_id, quintile, issued_at, key, certificate, favorite)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, NULL, 0)`, this.newId(), String(state.next_serial + i).padStart(12, '0'), dna,
        state.batch, owner, request, packId, i + 1, issuedAt, this.key));
      this.exec('UPDATE mint_state SET next_serial=next_serial+? WHERE singleton=1', team.length);
    });
    // Also finishes a pack whose signing was interrupted, even if its day has since ended.
    await this.certify(this.exec("SELECT * FROM issued WHERE owner=? AND request LIKE 'starter:%' AND certificate IS NULL", owner));
    return { certificates: this.exec('SELECT certificate FROM issued WHERE owner=? AND request=? ORDER BY quintile', owner, request).map(row => row.certificate) };
  }

  // The team a player fields when a match skips team selection: their last team, otherwise their
  // favorites and newest ubus. A null super is the ubu's first.
  matchTeam(owner, size = 3, exact = true) {
    const row = serial => this.exec('SELECT serial, dna FROM issued WHERE owner=? AND serial=? AND certificate IS NOT NULL', owner, serial)[0];
    // A 1v1 room fields exactly three, so a saved team plays its first three and a shorter one falls back to favorites.
    // A team room's seat plays as much of it as fits.
    const last = this.teams(owner).last?.slice(0, size), saved = last?.map(slot => row(slot.serial));
    const kept = Boolean(saved?.length) && (!exact || saved.length === size) && saved.every(Boolean);
    const entries = kept ? saved : this.exec(`SELECT serial, dna FROM issued WHERE owner=? AND certificate IS NOT NULL
      ORDER BY favorite DESC, issued_at DESC, serial DESC LIMIT ?`, owner, exact ? size : Math.min(size, 3));
    return {
      entries: editions.attach(this, entries, true),
      supers: entries.map((entry, i) => {
        const available = decode(fromCode(entry.dna)).supers.map(n => n % 8);
        const chosen = kept ? last[i].super : null;
        return chosen !== null && available.includes(chosen) ? chosen : available[0];
      })
    };
  }

  teams(owner) {
    const row = this.exec('SELECT data FROM saved_teams WHERE owner=?', owner)[0];
    return row ? JSON.parse(row.data) : { teams: [], last: null };
  }
  // Replaces the account's saved ububall teams: named, ordered lists of one to eight owned, signed ubus with an
  // optional equipped super each, plus the last team played.
  saveTeams(owner, data) {
    const plain = value => value && typeof value === 'object' && !Array.isArray(value);
    const slots = value => Array.isArray(value) && value.length >= 1 && value.length <= 8 &&
      value.every(slot => plain(slot) && Object.keys(slot).length === 2 && typeof slot.serial === 'string' && /^[0-9]{12}$/.test(slot.serial) &&
        (slot.super === null || (Number.isInteger(slot.super) && slot.super >= 0 && slot.super < 8))) &&
      new Set(value.map(slot => slot.serial)).size === value.length;
    const named = team => plain(team) && Object.keys(team).length === 2 && typeof team.name === 'string' &&
      team.name === team.name.trim() && team.name.length >= 1 && team.name.length <= TEAM_NAME_LIMIT &&
      !/[\u0000-\u001f\u007f]/.test(team.name) && slots(team.slots);
    if (!plain(data) || Object.keys(data).length !== 2 || !Array.isArray(data.teams) || data.teams.length > TEAM_LIMIT ||
        !data.teams.every(named) || !(data.last === null || slots(data.last))) return { error: 'Invalid saved teams.', status: 400 };
    const allSlots = [...data.teams.flatMap(team => team.slots), ...(data.last || [])];
    const serials = [...new Set(allSlots.map(slot => slot.serial))];
    return this.transaction(() => {
      const rows = serials.length ? this.exec('SELECT serial, dna FROM issued WHERE owner=? AND certificate IS NOT NULL AND serial IN (' +
        serials.map(() => '?').join(',') + ')', owner, ...serials) : [];
      if (rows.length !== serials.length) return { error: 'Teams can only use signed ubus in your collection.', status: 400 };
      const availableBySerial = new Map(rows.map(row => [row.serial, decode(fromCode(row.dna)).supers.map(n => n % 8)]));
      if (allSlots.some(slot => slot.super !== null && !availableBySerial.get(slot.serial).includes(slot.super))) {
        return { error: 'Super not available to this ubu.', status: 400 };
      }
      const document = {
        teams: data.teams.map(({ name, slots: s }) => ({ name, slots: s.map(({ serial, super: id }) => ({ serial, super: id })) })),
        last: data.last ? data.last.map(({ serial, super: id }) => ({ serial, super: id })) : null
      };
      this.exec('INSERT INTO saved_teams (owner, data) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET data=excluded.data', owner, JSON.stringify(document));
      return document;
    });
  }

  avatar(owner) {
    const rows = this.exec(`SELECT i.serial, i.dna FROM profile_avatars a
      JOIN issued i ON i.serial=a.serial AND i.owner=a.owner WHERE a.owner=? AND i.certificate IS NOT NULL`, owner);
    if (!rows.length) return null;
    const [{ serial, dna, edition }] = editions.attach(this, rows, true);
    return { serial, name: edition?.name || decode(fromCode(dna)).parts.fullName, portrait: portrait(dna, edition) };
  }

  setAvatar(owner, data) {
    if (!data || Object.keys(data).length !== 1 || !Object.hasOwn(data, 'serial') ||
        !(data.serial === null || (typeof data.serial === 'string' && /^[0-9]{12}$/.test(data.serial)))) {
      return { error: 'Choose an ubu from your collection.', status: 400 };
    }
    if (data.serial === null) {
      this.exec('DELETE FROM profile_avatars WHERE owner=?', owner);
      return { avatar: null };
    }
    return this.transaction(() => {
      const updated = this.exec(`INSERT INTO profile_avatars (owner, serial)
        SELECT owner, serial FROM issued WHERE owner=? AND serial=? AND certificate IS NOT NULL
        ON CONFLICT(owner) DO UPDATE SET serial=excluded.serial RETURNING serial`, owner, data.serial);
      if (!updated.length) return { error: 'Ubu not found in your collection.', status: 404 };
      return { avatar: this.avatar(owner) };
    });
  }

  deleteAccount(owner) {
    return purgeOwnerStorage(this.storage, owner);
  }
}

module.exports = { Mint, purgeOwnerStorage, DEFAULT_BATCH_SIZE, PACK_SIZE, TEAM_LIMIT };
