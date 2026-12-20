'use strict';
// The signed-in player's ubus, shared by Collection and the team picker: fetched and verified
// once, then searched, filtered and sorted in memory, so stat orders cover the whole collection.
(function(root) {
  const archetypeApi = typeof module === 'object' && module.exports ? require('../shared/ubu-archetype.js') : root.ubuArchetype;
  const abilityApi = typeof module === 'object' && module.exports ? require('../shared/ability.js') : root.ability;
  function itemAbility(item) {
    if (!item) return null;
    if (item.ability !== undefined) return item.ability;
    if (!item.model?.stats || !abilityApi) return null;
    try { return (item.ability = abilityApi.scoreAbility(item.model)); } catch { return null; }
  }
  function itemArchetype(item) {
    if (!item?.model || !archetypeApi) return null;
    if (item.archetype !== undefined) return item.archetype;
    if (!item.model.stats || !item.model.personality) return null;
    try { return (item.archetype = archetypeApi.describe(item.model)); } catch { return null; }
  }
  function itemNoun(item) {
    const full = itemArchetype(item);
    if (full) return full.noun;
    if (!item?.model?.stats || !archetypeApi) return '';
    try { return archetypeApi.chooseNoun(item.model.stats).noun; } catch { return ''; }
  }
  const STAT_GROUPS = [
    ['Movement', '#76b9ef', ['impulse', 'traction', 'spin', 'curve']],
    ['Physical', '#42c66b', ['size', 'mass', 'bounciness', 'grip']],
    ['Engagement', '#ff9954', ['power', 'reach', 'strength', 'stability']],
    ['Super', '#ff7197', ['efficiency', 'synergy', 'chemistry']]
  ];
  const STATS = STAT_GROUPS.flatMap(([, , keys]) => keys);
  const GRADES = ['C', 'B', 'A', 'S', 'S+', 'U', 'UBU'];
  const TRAITS = ['aggression', 'creativity', 'teamwork', 'clutch'];
  const SUPER_NAMES = ['stalwart', 'knockout', 'sticky', 'cannonball', 'magnet', 'colossus', 'shockwave', 'ghost'];
  const label = key => key[0].toUpperCase() + key.slice(1);
  const average = (item, keys) => keys.reduce((sum, key) => sum + item.model.stats[key], 0) / keys.length;
  const mastery = item => Math.max(...item.model.supers.map(id => item.model.supers.filter(other => other % 8 === id % 8).length));
  // What search terms compare and lists sort by. Orders put the highest value first unless
  // `ascending`; `words` name the natural and reversed directions; `show` formats a tile chip.
  const METRICS = {
    recent: { label: 'Mint date', words: ['Newest', 'Oldest'], value: item => item.issuedAt || 0 },
    favorite: { label: 'Favorites first', words: ['Favorites first', 'Favorites last'], value: item => Number(item.favorite) },
    ability: { label: 'Ability', value: item => itemAbility(item)?.percentile ?? 0, show: item => { const a = itemAbility(item); return a ? rarityScore(a.percentile) : ''; } },
    rarity: { label: 'Rarity', value: item => item.rarity?.percentile ?? 0, show: item => item.rarity ? rarityScore(item.rarity.percentile) : '' },
    ubuquity: { label: 'Ubuquity', color: '#ff7197', value: item => item.model.rating },
    serial: { label: 'Serial number', words: ['Lowest', 'Highest'], ascending: true, value: item => Number(item.serial) },
    name: { label: 'Name', words: ['A–Z', 'Z–A'], ascending: true, compare: (a, b) => a.model.parts.fullName.localeCompare(b.model.parts.fullName) },
    archetype: { label: 'Archetype', words: ['A–Z', 'Z–A'], ascending: true, compare: (a, b) => (itemArchetype(a)?.fullName || '').localeCompare(itemArchetype(b)?.fullName || '') },
    random: { label: 'Random', words: ['Shuffle', 'Shuffle'] },
    all: { label: 'All stats (average)', cacheSortValue: true, value: item => average(item, STATS), show: item => average(item, STATS).toFixed(1) },
    grade: { label: 'Grade', value: item => GRADES.indexOf(item.model.grade), show: item => item.model.grade },
    mastery: { label: 'Mastery', cacheSortValue: true, value: mastery }
  };
  for (const [group, color, keys] of STAT_GROUPS) {
    METRICS[group.toLowerCase()] = { label: group + ' (average)', color, cacheSortValue: true, value: item => average(item, keys), show: item => average(item, keys).toFixed(1) };
    for (const stat of keys) METRICS[stat] = { label: label(stat), color, stat, value: item => item.model.stats[stat] };
  }
  for (const trait of TRAITS) METRICS[trait] = { label: label(trait), value: item => item.model.personality[trait] };
  const ALIASES = { minted: 'recent', date: 'recent', received: 'recent', rating: 'ubuquity', fav: 'favorite', favourite: 'favorite',
    favorites: 'favorite', avg: 'all', average: 'all', stats: 'all', shuffle: 'random' };
  const metricKey = word => { const key = ALIASES[word] || word; return Object.hasOwn(METRICS, key) ? key : null; };
  const DEFAULT_STATE = Object.freeze({ sort: 'recent', reverse: false, seed: 1, query: '', favoritesOnly: false, grades: [], supers: [] });

  const serialLabel = serial => '#' + serial.replace(/^0+(?=[0-9])/, '');
  // A stable pseudo-random order per shuffle seed; it only arranges a list, so it need not be secure.
  function shuffleKey(serial, seed) {
    let h = (seed ^ 2166136261) >>> 0;
    for (let i = 0; i < serial.length; i++) h = Math.imul(h ^ serial.charCodeAt(i), 16777619);
    h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
    return h >>> 0;
  }
  function comparator(key, reverse, seed) {
    const metric = METRICS[key];
    let compare;
    if (key === 'random') compare = (a, b) => shuffleKey(a.serial, seed) - shuffleKey(b.serial, seed);
    else if (metric.compare) compare = metric.compare;
    else {
      let value = metric.value;
      if (metric.cacheSortValue) {
        // One sort owns this cache. Secondary keys are only read when earlier keys tie.
        const values = new WeakMap();
        value = item => {
          const cached = values.get(item);
          if (cached !== undefined) return cached;
          const result = metric.value(item);
          values.set(item, result);
          return result;
        };
      }
      compare = metric.ascending ? (a, b) => value(a) - value(b) : (a, b) => value(b) - value(a);
    }
    return reverse ? (a, b) => -compare(a, b) : compare;
  }
  // YYYY, YYYY-MM or YYYY-MM-DD in local time, as its [start, end) span in seconds.
  function dateSpan(text) {
    const match = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(text);
    if (!match) return null;
    const y = Number(match[1]);
    const hasM = match[2] !== undefined, m = hasM ? Number(match[2]) : 1;
    const hasD = match[3] !== undefined, d = hasD ? Number(match[3]) : 1;
    if ((hasM && (m < 1 || m > 12)) || (hasD && (d < 1 || d > 31))) return null;
    const localDate = (year, monthIndex, day) => {
      const dt = new Date(0);
      dt.setFullYear(year, monthIndex, day);
      dt.setHours(0, 0, 0, 0);
      return dt;
    };
    const start = localDate(y, m - 1, d);
    if (start.getFullYear() !== y || start.getMonth() !== m - 1 || start.getDate() !== d) return null;
    const end = hasD ? localDate(y, m - 1, d + 1) : hasM ? localDate(y, m, 1) : localDate(y + 1, 0, 1);
    return [start / 1000, end / 1000];
  }
  const OPS = { '>': (v, x) => v > x, '>=': (v, x) => v >= x, '<': (v, x) => v < x, '<=': (v, x) => v <= x, '=': (v, x) => v === x, ':': (v, x) => v === x };
  // A date is a span: after it means from the next day (month, year) on, before it means earlier.
  const SPAN_OPS = { '>': (v, [, end]) => v >= end, '>=': (v, [start]) => v >= start, '<': (v, [start]) => v < start, '<=': (v, [, end]) => v < end,
    '=': (v, [start, end]) => v >= start && v < end, ':': (v, [start, end]) => v >= start && v < end };

  // Search text: words match names and numbers match serials; terms filter and sort. See SEARCH_HELP.
  // A leading - excludes a term. Unknown terms are reported, never guessed.
  function parseQuery(query = '') {
    const tests = [], sorts = [], errors = [], compared = [];
    for (const raw of query.match(/-?(?:[A-Za-z]+(?:>=|<=|>|<|=|:))?"[^"]*"?|\S+/g) || []) {
      const negate = raw.length > 1 && raw[0] === '-';
      const body = (negate ? raw.slice(1) : raw).toLowerCase();
      const add = test => tests.push(negate ? item => !test(item) : test);
      const quotedWhole = body.startsWith('"');
      const term = quotedWhole ? null : /^([a-z]+)(>=|<=|>|<|=|:)(.*)$/.exec(body);
      if (!term) {
        const token = body.replace(/^"|"$/g, '');
        if (!token) continue;
        const digits = /^#?[0-9]+$/.test(token) ? token.replace('#', '').replace(/^0+(?=[0-9])/, '') : null;
        add(digits === null ? item => item.model.parts.fullName.toLowerCase().includes(token) || (itemArchetype(item)?.fullName.toLowerCase().includes(token) ?? false)
          : item => item.serial.replace(/^0+(?=[0-9])/, '').includes(digits));
        continue;
      }
      let [, field, op, value] = term;
      value = value.replace(/^"|"$/g, '');
      if (field === 'before' || field === 'after') { op = field === 'before' ? '<' : '>'; field = 'minted'; }
      const key = metricKey(field), fail = () => errors.push(raw);
      if (field === 'sort' && op === ':') {
        if (negate || !value) { fail(); continue; }
        for (const part of value.split(',')) {
          const sortKey = metricKey(part.replace(/^-/, ''));
          if (sortKey) sorts.push({ key: sortKey, reverse: part.startsWith('-') }); else fail();
        }
      } else if (field === 'is' && op === ':') {
        if (metricKey(value) === 'favorite') add(item => item.favorite); else fail();
      } else if (field === 'name' && op === ':') {
        if (!value) fail();
        else add(item => item.model.parts.fullName.toLowerCase().includes(value));
      } else if (field === 'archetype' && (op === ':' || op === '=')) {
        const parts = value.split(',').map(s => s.trim()).filter(Boolean);
        if (!value || !parts.length) fail();
        else add(item => { const full = itemArchetype(item)?.fullName.toLowerCase() || ''; return parts.some(p => full.includes(p)); });
      } else if ((field === 'adj' || field === 'adjective') && (op === ':' || op === '=')) {
        const parts = value.split(',').map(s => s.trim()).filter(Boolean);
        if (!value || !parts.length) fail();
        else add(item => { const adj = itemArchetype(item)?.adjective.toLowerCase() || ''; return parts.some(p => adj.includes(p)); });
      } else if (field === 'noun' && (op === ':' || op === '=')) {
        const parts = value.split(',').map(s => s.trim()).filter(Boolean);
        if (!value || !parts.length) fail();
        else add(item => { const noun = itemNoun(item).toLowerCase(); return Boolean(noun) && parts.some(p => noun.includes(p)); });
      } else if (field === 'super' && op === ':' && value && !/^[0-9.]+$/.test(value)) {
        const ids = value.split(',').map(name => name ? SUPER_NAMES.findIndex(s => s.startsWith(name)) : -1);
        if (ids.includes(-1)) fail(); else add(item => item.model.supers.some(id => ids.includes(id % 8)));
      } else if (field === 'grade') {
        const grades = value.split(',').map(g => GRADES.indexOf(g.toUpperCase()));
        if (!value || grades.includes(-1) || (grades.length > 1 && op !== ':')) fail();
        else add(item => grades.some(g => OPS[op](GRADES.indexOf(item.model.grade), g)));
      } else if (key === 'recent') {
        const span = dateSpan(value);
        if (span) add(item => SPAN_OPS[op](item.issuedAt || 0, span)); else fail();
      } else {
        const number = Number(value);
        if (!key || !METRICS[key].value || key === 'favorite' || value === '' || !Number.isFinite(number)) { fail(); continue; }
        add(item => OPS[op](METRICS[key].value(item), number));
        if (!negate) compared.push(key);
      }
    }
    return { tests, sorts, errors, compared };
  }
  const SEARCH_HELP = [
    ['power>200', 'any stat; >, >=, <, <=, ='],
    ['movement>=150', 'group average: movement, physical, engagement, super; all for every stat'],
    ['ubuquity>800 ability>90 rarity>90', 'also mastery, serial, aggression, creativity, teamwork, clutch'],
    ['grade>=s  grade:a,b', 'grades C B A S S+ U UBU'],
    ['super:magnet,ghost', 'has any of these supers'],
    ['is:fav', 'favorites'],
    ['after:2026-10-20  minted:2026-10', 'mint date: before:, after:, minted>= … by day, month or year'],
    ['sort:power  sort:-size', 'sort, highest first; - reverses; several apply in order'],
    ['sort:random', 'shuffle'],
    ['-super:ghost', 'a leading - excludes'],
    ['archetype:piston  adj:peppy', 'filter by archetype, adj: or noun:'],
    ['ruba  pinball  1084', 'words search names and archetypes, numbers search serials']
  ];

  // Pending ubus (no certificate yet) follow the rest and drop out once anything filters.
  // Query sorts come first, then the chosen order, then newest serial.
  function view(items, state = {}) {
    const s = { ...DEFAULT_STATE, ...state };
    const grades = new Set(s.grades), supers = new Set(s.supers), query = parseQuery(s.query);
    const filtering = Boolean(query.tests.length || grades.size || supers.size || s.favoritesOnly);
    const shown = [], pending = [];
    for (const item of items) {
      if (!item.model) { if (!filtering) pending.push(item); continue; }
      if (s.favoritesOnly && !item.favorite) continue;
      if (grades.size && !grades.has(item.model.grade)) continue;
      if (supers.size && !item.model.supers.some(id => supers.has(id % 8))) continue;
      if (!query.tests.every(test => test(item))) continue;
      shown.push(item);
    }
    const order = [...query.sorts, { key: metricKey(s.sort) || 'recent', reverse: s.reverse }].map(({ key, reverse }) => comparator(key, reverse, s.seed));
    shown.sort((a, b) => { for (const compare of order) { const c = compare(a, b); if (c) return c; } return b.serial.localeCompare(a.serial); });
    pending.sort((a, b) => b.serial.localeCompare(a.serial));
    return shown.concat(pending);
  }

  // Above 99 a run of nines extends the display to the first other digit, so rounding never
  // carries into them; six or more nines may round up.
  function rarityScore(percentile) {
    if (percentile <= 99) return percentile.toFixed(2);
    const nines = percentile.toFixed(12).split('.')[1].match(/^9*/)[0].length;
    return percentile.toFixed(nines >= 6 ? 3 : Math.max(3, nines + 1));
  }

  const api = { STAT_GROUPS, GRADES, METRICS, DEFAULT_STATE, parseQuery, view, rarityScore, serialLabel };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  const items = new Map(), keys = new Map(), favVersions = new Map(), touchedSerials = new Set();
  let configRequest = null, loading = null, loaded = false, generation = 0, accountEpoch = 0, favSeq = 0, owner;
  const changing = new Set();
  async function request(path, options) {
    const f = root.ubuPlatform?.fetch || fetch;
    const response = options === undefined ? await f(path) : await f(path, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load your ubus.');
    return data;
  }
  function config() {
    configRequest ||= request('/api/config').catch(error => { configRequest = null; throw error; });
    return configRequest;
  }
  async function trustedKey(mint, id) {
    const c = await config();
    if (!c.ready || mint !== c.mint || !Object.hasOwn(c.keys, id)) return null;
    const cacheKey = `${c.mint}:${id}`;
    if (!keys.has(cacheKey)) {
      const promise = crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: c.keys[id] }, 'Ed25519', false, ['verify']);
      promise.catch(() => keys.delete(cacheKey));
      keys.set(cacheKey, promise);
    }
    return keys.get(cacheKey);
  }
  const changed = () => root.dispatchEvent(new CustomEvent('ubu-list:change'));
  function reset() {
    generation++;
    accountEpoch++;
    items.clear();
    favVersions.clear();
    touchedSerials.clear();
    changing.clear();
    loading = null;
    loaded = false;
    changed();
  }
  // Another account's ubus never linger; the first session report only records the owner.
  root.addEventListener('ubu:session', event => {
    const next = event.detail?.owner || null;
    if (owner !== undefined && next !== owner) reset();
    owner = next;
  });

  async function verifiedModel(result, proof, artwork) {
    const model = ubu.decode(ubu.fromCode(result.dna));
    if (!proof) return model;
    const edition = await root.ubuEditions.verify(result, proof, trustedKey);
    const selected = artwork?.pin ?? artwork?.latest ?? 1;
    if (selected !== (artwork?.revision?.version ?? 1)) throw Error('Missing artwork revision.');
    return root.ubuEditions.decorate(model, await root.ubuEditions.applyRevision(edition, artwork?.revision, trustedKey));
  }
  function sameCopy(old, row) {
    return old && old.certificate === row.certificate &&
      old.artwork?.latest === row.artwork?.latest && old.artwork?.pin === row.artwork?.pin &&
      old.artwork?.revision?.signature === row.artwork?.revision?.signature;
  }
  async function record(row, pageFavSeq) {
    const override = favVersions.get(row.serial);
    const favorite = override && override.ver > pageFavSeq ? override.favorite : row.favorite;
    const old = items.get(row.serial);
    if (sameCopy(old, row)) return old.favorite === favorite ? old : { ...old, favorite };
    if (!row.certificate) return old?.pending && old.favorite === favorite ? old : { serial: row.serial, favorite, pending: true };
    const result = await ubuFile.read(row.certificate, { allowUnsigned: false, resolveKey: trustedKey });
    if (result.certificate.serial !== row.serial) throw new Error('Certificate serial mismatch.');
    const model = await verifiedModel(result, row.edition, row.artwork);
    return { edition: row.edition, artwork: row.artwork, serial: row.serial, certificate: row.certificate, result, model, rarity: root.rarity.scoreRarity(model),
      ability: abilityApi ? abilityApi.scoreAbility(model) : null,
      archetype: archetypeApi ? archetypeApi.describe(model) : null, issuedAt: result.certificate.issuedAt, favorite };
  }
  // Reads every page; `refresh` refetches a loaded collection, keeping verified entries.
  function load({ refresh = false } = {}) {
    if (loading && !refresh) return loading;
    if (loaded && !refresh) return Promise.resolve();
    const run = ++generation;
    const epoch = accountEpoch;
    loading = (async () => {
      // Only entries present at the start can be stale; ubus added meanwhile (a new pack) stay.
      const before = new Set(items.keys());
      const beforePending = new Set([...items.values()].filter(i => i.pending).map(i => i.serial));
      const seen = new Set();
      touchedSerials.clear();
      let after = '', pages = 0;
      try {
        do {
          const pageFavSeq = favSeq;
          const data = await request('/api/ubus' + (after ? '?after=' + encodeURIComponent(after) : ''));
          pages++;
          const page = await Promise.all(data.ubus.map(row => record(row, pageFavSeq)));
          if (run !== generation) return epoch === accountEpoch && loading ? loading : undefined;
          for (const item of page) {
            const latestOverride = favVersions.get(item.serial);
            const merged = latestOverride && latestOverride.ver > pageFavSeq && item.favorite !== latestOverride.favorite
              ? { ...item, favorite: latestOverride.favorite }
              : item;
            seen.add(merged.serial);
            items.set(merged.serial, merged);
          }
          after = data.next;
          if (!after) {
            for (const serial of before) {
              if (!seen.has(serial) && !touchedSerials.has(serial) && !(pages > 1 && beforePending.has(serial))) {
                items.delete(serial);
              }
            }
          }
          changed();
        } while (after);
        loaded = true;
      } finally { if (run === generation) loading = null; }
    })();
    return loading;
  }
  function add(item) { touchedSerials.add(item.serial); items.set(item.serial, item); changed(); }
  // The point lookup takes exactly three serials. Overlap the last group for a
  // larger side, and complete a short group from the collection. Only the
  // requested starters must be returned and verified, in their original order.
  async function verifyTeam(serials) {
    if (!Array.isArray(serials) || !serials.length || serials.length > 8 || new Set(serials).size !== serials.length ||
        serials.some(serial => typeof serial !== 'string' || !/^[0-9]{12}$/.test(serial))) {
      return { complete: false, items: [], stale: false };
    }
    const epoch = accountEpoch;
    const keys = new Set(serials);
    if (keys.size < 3) {
      await load();
      for (const serial of items.keys()) {
        keys.add(serial);
        if (keys.size === 3) break;
      }
    }
    if (epoch !== accountEpoch) return { complete: false, items: [], stale: true };
    if (keys.size < 3) {
      await load({ refresh: true });
      const owned = serials.map(key => items.get(key)).filter(item => item?.model);
      if (epoch !== accountEpoch) return { complete: false, items: [], stale: true };
      return { complete: owned.length === serials.length, items: owned, stale: false };
    }
    const list = [...keys], groups = [];
    for (let i = 0; i < list.length; i += 3) {
      groups.push(list.slice(Math.min(i, list.length - 3), i + 3));
    }
    const f = root.ubuPlatform?.fetch || fetch;
    const pages = await Promise.all(groups.map(async group => {
      const response = await f('/api/ubus?serials=' + group.join(','));
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(data.error || 'Could not check your ubus.');
        error.status = response.status;
        throw error;
      }
      return Array.isArray(data.ubus) ? data.ubus : [];
    }));
    if (epoch !== accountEpoch) return { complete: false, items: [], stale: true };
    const bySerial = new Map();
    for (const row of pages.flat()) {
      if (row && typeof row.serial === 'string' && typeof row.certificate === 'string' && row.certificate) {
        bySerial.set(row.serial, row);
      }
    }
    if (!serials.every(serial => bySerial.has(serial))) {
      return { complete: false, items: [], stale: false };
    }
    const resolved = await Promise.all(serials.map(async serial => {
      const row = bySerial.get(serial);
      const old = items.get(serial);
      if (old?.model && sameCopy(old, row)) return old;
      const result = await ubuFile.read(row.certificate, { allowUnsigned: false, resolveKey: trustedKey });
      if (result.certificate.serial !== serial) throw new Error('Certificate serial mismatch.');
      const model = await verifiedModel(result, row.edition, row.artwork);
      return { edition: row.edition, artwork: row.artwork, serial, certificate: row.certificate, result, model, issuedAt: result.certificate.issuedAt };
    }));
    if (epoch !== accountEpoch) return { complete: false, items: [], stale: true };
    return { complete: true, items: resolved, stale: false };
  }
  async function post(path, data) {
    const session = root.getUbuSession?.() || await request('/api/session');
    if (!session?.csrf) throw new Error('Sign in with Discord first.');
    return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ubu-CSRF': session.csrf }, body: JSON.stringify(data) });
  }
  // The account's saved ububall teams: { teams: [{ name, slots }], last }, each slot { serial, super }.
  const teams = () => request('/api/teams');
  const saveTeams = data => post('/api/teams', data);
  async function setFavorite(serial, favorite) {
    const item = items.get(serial);
    if (!item || changing.has(serial)) return;
    changing.add(serial);
    const ver = ++favSeq;
    favVersions.set(serial, { ver, favorite });
    try {
      const result = await post('/api/favorites', { serial, favorite });
      favVersions.set(serial, { ver, favorite: result.favorite });
      const current = items.get(serial);
      if (current) {
        if (current.favorite !== result.favorite) items.set(serial, { ...current, favorite: result.favorite });
        changed();
      }
    } catch (error) {
      if (favVersions.get(serial)?.ver === ver) favVersions.delete(serial);
      throw error;
    } finally { changing.delete(serial); }
  }

  // Order, direction, shuffle and filters persist per list; the search box does not.
  function savedState(surface) {
    try {
      const saved = JSON.parse(localStorage.getItem('ububall.list.' + surface) || '{}');
      return {
        ...DEFAULT_STATE,
        sort: SORT_CHOICES.includes(saved.sort) ? saved.sort : DEFAULT_STATE.sort,
        reverse: saved.reverse === true, favoritesOnly: saved.favoritesOnly === true,
        seed: Number.isInteger(saved.seed) ? saved.seed : DEFAULT_STATE.seed,
        grades: Array.isArray(saved.grades) ? saved.grades.filter(g => GRADES.includes(g)) : [],
        supers: Array.isArray(saved.supers) ? saved.supers.filter(id => Number.isInteger(id) && id >= 0 && id < 8) : []
      };
    } catch { return { ...DEFAULT_STATE }; }
  }
  function saveState(surface, { sort, reverse, seed, favoritesOnly, grades, supers }) {
    try { localStorage.setItem('ububall.list.' + surface, JSON.stringify({ sort, reverse, seed, favoritesOnly, grades, supers })); } catch {}
  }

  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
  const icon = name => gameUi.icon(name);
  const heartIcon = () => icon('heart');
  const SORT_CHOICES = ['recent', 'favorite', 'ability', 'rarity', 'ubuquity', 'serial', 'name', 'random', 'all', 'movement', 'physical', 'engagement', 'super', ...STATS];
  const NO_CHIP = ['recent', 'favorite', 'serial', 'name', 'archetype', 'random', 'grade'];
  // The tile chip shows the first value a query sorts or compares by, else the chosen order's.
  function chipKey(state, query) {
    return [...query.sorts.map(sort => sort.key), ...query.compared, state.sort].find(key => !NO_CHIP.includes(key));
  }
  function chipValue(item, key) {
    const metric = METRICS[key];
    const text = metric.show ? metric.show(item) : String(metric.value(item));
    return [text, metric.color || ''];
  }
  const shuffling = (state, query) => state.sort === 'random' || query.sorts.some(sort => sort.key === 'random');

  function toolbar(state, onChange, picker) {
    const search = el('input', { type: 'search', placeholder: 'Search, e.g. power>200 sort:size', className: 'ubu-search' });
    search.setAttribute('aria-label', 'Search ubus');
    const help = el('button', { type: 'button', className: 'ubu-help-toggle' }, icon('help'));
    help.setAttribute('aria-label', 'Search help');
    help.dataset.tip = 'Search help';
    const select = el('select', { className: 'ubu-sort' });
    select.setAttribute('aria-label', 'Sort by');
    const options = keys => keys.map(key => new Option(METRICS[key].label, key));
    select.append(el('optgroup', { label: 'Collection' }, ...options(['recent', 'favorite', 'ability', 'rarity', 'ubuquity', 'serial', 'name', 'random'])),
      el('optgroup', { label: 'Averages' }, ...options(['all', 'movement', 'physical', 'engagement', 'super'])));
    for (const [group, , statKeys] of STAT_GROUPS) select.append(el('optgroup', { label: group }, ...options(statKeys)));
    const direction = el('button', { type: 'button', className: 'ubu-direction' });
    const favorites = el('button', { type: 'button', className: 'card-heart ubu-favorites-only' }, heartIcon());
    favorites.setAttribute('aria-label', 'Favorites only');
    favorites.dataset.tip = 'Favorites only';
    const filters = el('button', { type: 'button', className: 'icon-button ubu-filters-toggle' }, icon('filter-2'));
    const chip = (text, pressed, toggle, image) => {
      const button = el('button', { type: 'button', className: 'ubu-chip' }, ...(image ? [el('img', { src: image, alt: '' })] : []), text);
      button.onclick = toggle;
      button.update = () => button.setAttribute('aria-pressed', String(pressed()));
      return button;
    };
    const toggleIn = (list, value) => list.includes(value) ? list.filter(v => v !== value) : [...list, value];
    const gradeChips = GRADES.map(grade => {
      const button = chip(grade, () => state.grades.includes(grade), () => { state.grades = toggleIn(state.grades, grade); changed(true); });
      button.dataset.grade = grade;
      return button;
    });
    const superChips = (root.ububallPhysics?.SUPERS || []).map(s =>
      chip(s.name, () => state.supers.includes(s.id), () => { state.supers = toggleIn(state.supers, s.id); changed(true); }, s.icon));
    const clear = el('button', { type: 'button', className: 'ubu-chip ubu-clear', textContent: 'Clear' });
    clear.onclick = () => { state.grades = []; state.supers = []; state.favoritesOnly = false; state.query = ''; changed(true); };
    const gradeGroup = el('div', { className: 'ubu-chip-group' }, ...gradeChips), superGroup = el('div', { className: 'ubu-chip-group' }, ...superChips);
    gradeGroup.setAttribute('role', 'group'); gradeGroup.setAttribute('aria-label', 'Grade');
    superGroup.setAttribute('role', 'group'); superGroup.setAttribute('aria-label', 'Supers');
    const sortWrap = el('span', { className: 'ubu-sort-wrap' }, select);
    const sortRow = el('div', { className: 'ubu-sort-row' }, sortWrap, direction, favorites);
    const panel = el('div', { className: 'ubu-chips' }, sortRow, gradeGroup, superGroup, clear);
    // Shortcuts share the search parser, so they compose with names, supers and grades.
    const statChips = picker ? ['impulse', 'power', 'size', 'grip', 'strength'].map(key => {
      const token = key + '>=180';
      const words = () => state.query.split(/\s+/).filter(Boolean);
      return chip(METRICS[key].label + ' 180+', () => words().includes(token), () => {
        clearTimeout(typing);
        state.query = search.value;
        state.query = toggleIn(words(), token).join(' ');
        changed(false);
      });
    }) : [];
    if (picker) panel.insertBefore(el('div', { className: 'ubu-chip-group', ariaLabel: 'Stats' }, ...statChips), clear);
    const wideToolbar = typeof root.matchMedia === 'function'
      ? root.matchMedia('(min-width: 56rem) and (orientation: landscape) and (not ((pointer: coarse) and (max-height: 600px)))')
      : { matches: false };
    // Help examples add themselves to the search.
    const helpPanel = el('dl', { className: 'ubu-help' }, ...SEARCH_HELP.flatMap(([example, text]) => {
      const button = el('button', { type: 'button', className: 'ubu-help-example', textContent: example });
      button.onclick = () => { state.query = (state.query.trim() + ' ' + example.split('  ')[0]).trim(); changed(false); search.focus(); };
      return [el('dt', {}, button), el('dd', { textContent: text })];
    }));
    const note = el('p', { className: 'ubu-query-note', hidden: true });
    note.setAttribute('role', 'status');
    function update() {
      const query = parseQuery(state.query);
      const inlineControls = Boolean(wideToolbar.matches);
      select.value = state.sort; sortUi?.sync();
      if (search.value !== state.query) search.value = state.query;
      if (shuffling(state, query)) {
        direction.replaceChildren(icon('arrows-shuffle'), 'Shuffle');
        direction.setAttribute('aria-label', 'Shuffle again');
      } else {
        const words = METRICS[state.sort].words || ['High–low', 'Low–high'], word = words[state.reverse ? 1 : 0];
        direction.replaceChildren(icon('arrows-sort'), word);
        direction.setAttribute('aria-label', 'Order: ' + word + '. Reverse order');
      }
      for (const button of [...gradeChips, ...superChips, ...statChips]) button.update();
      favorites.setAttribute('aria-pressed', String(state.favoritesOnly));
      const chipCount = state.grades.length + state.supers.length + statChips.filter(b => b.getAttribute('aria-pressed') === 'true').length;
      const fullCount = chipCount + (state.favoritesOnly ? 1 : 0);
      const nonDefaultSort = state.sort !== DEFAULT_STATE.sort || state.reverse;
      filters.classList.toggle('is-active', inlineControls ? chipCount > 0 : (fullCount > 0 || nonDefaultSort));
      const summary = inlineControls
        ? (chipCount ? `Filters (${chipCount})` : 'Filters')
        : `Sort: ${METRICS[state.sort].label}${fullCount ? ` · ${fullCount} filter${fullCount === 1 ? '' : 's'}` : ''}`;
      filters.setAttribute('aria-label', inlineControls ? summary : `Sort and filters (${summary})`);
      filters.dataset.tip = summary;

      note.hidden = !query.errors.length;
      note.textContent = query.errors.length ? 'Not understood: ' + query.errors.join(' ') + ' (see search help)' : '';
    }
    function changed(persist) { update(); onChange(persist); }
    let typing = 0;
    search.oninput = () => { clearTimeout(typing); typing = setTimeout(() => { state.query = search.value; changed(false); }, 150); };
    select.onchange = () => { state.sort = select.value; state.reverse = false; changed(true); };
    direction.onclick = () => {
      if (shuffling(state, parseQuery(state.query))) state.seed = Math.floor(Math.random() * 2 ** 31); else state.reverse = !state.reverse;
      changed(true);
    };
    favorites.onclick = () => { state.favoritesOnly = !state.favoritesOnly; changed(true); };
    // Large screens keep sort, direction and favorites inline beside search; narrow screens tuck them into the filter popover.
    const row = el('div', { className: 'ubu-toolbar-row' }, el('span', { className: 'ubu-search-box' }, search, help), filters);
    const bar = el('div', { className: 'ubu-toolbar' }, row, note, helpPanel, panel);
    let sortUi = null;
    sortUi = gameUi.select(select);
    function syncToolbarLayout() {
      if (wideToolbar.matches) {
        filters.before(sortWrap, direction, favorites);
        sortRow.hidden = true;
      } else {
        sortRow.append(sortWrap, direction, favorites);
        sortRow.hidden = false;
      }
      update();
    }
    syncToolbarLayout();
    wideToolbar.addEventListener?.('change', syncToolbarLayout);
    gameUi.dropdown(filters, panel, { align: 'end' });
    gameUi.dropdown(help, helpPanel);
    return bar;
  }

  // A tile's face: art box (holding any stat-sort value badge on its bottom-right), single-line
  // name and adjective-truncating archetype, grade and serial (wide screens), and distinct supers.
  function tileMain(model, caption) {
    const value = el('span', { className: 'ubu-tile-value', hidden: true });
    const artBox = el('span', { className: 'ubu-tile-art' }, value);
    const supers = el('span', { className: 'ubu-tile-supers' });
    for (const id of new Set(model.supers.map(s => s % 8))) {
      const info = root.ububallPhysics?.SUPERS[id];
      if (!info) continue;
      const mastery = root.ububallPhysics.superMastery(model.supers, id);
      const badge = el('span', {}, el('img', { src: info.icon, alt: mastery.displayName }));
      badge.dataset.tip = mastery.displayName;
      if (mastery.level > 1) badge.append(el('small', { textContent: mastery.level === 4 ? 'M' : 'I'.repeat(mastery.level) }));
      supers.append(badge);
    }
    const grade = el('span', { className: 'ubu-tile-grade', textContent: model.grade });
    grade.dataset.grade = model.grade;
    const archLabel = archetypeApi?.format?.(model) || '';
    let archNode = '';
    if (archLabel) {
      const sp = archLabel.indexOf(' ');
      archNode = sp > 0
        ? el('span', { className: 'ubu-tile-archetype' },
            el('span', { className: 'ubu-tile-adj', textContent: archLabel.slice(0, sp) }),
            el('span', { className: 'ubu-tile-noun', textContent: archLabel.slice(sp) }))
        : el('span', { className: 'ubu-tile-archetype' },
            el('span', { className: 'ubu-tile-noun', textContent: archLabel }));
    }
    const main = el('button', { type: 'button', className: 'ubu-tile-main' }, artBox,
      el('span', { className: 'ubu-tile-name', textContent: model.parts.fullName }),
      archNode,
      el('span', { className: 'ubu-tile-meta' }, grade, el('span', { textContent: caption })), supers);
    main.dataset.tileGrade = model.grade;
    return { main, artBox, value };
  }
  // A picker tile's role: team border + accessible state for an ubu already chosen or available.
  function describeTile(main, name, { badge = '', action = '' } = {}) {
    if (main.dataset.position !== badge) main.dataset.position = badge;
    const pressed = String(Boolean(badge)), label = name + ', ' + (badge ? badge + ' on your team' : action);
    if (main.getAttribute('aria-pressed') !== pressed) main.setAttribute('aria-pressed', pressed);
    if (main.getAttribute('aria-label') !== label) main.setAttribute('aria-label', label);
  }
  // Desktop tiles drag onto team positions; the key is the ubu's serial.
  function draggable(main, key) {
    main.draggable = true;
    main.addEventListener('dragstart', event => { event.dataTransfer.setData('application/x-ubu-key', key); event.dataTransfer.effectAllowed = 'copyMove'; });
  }

  // Art is drawn cooperatively with a frame budget, cancelling tiles scrolled past
  // before draw and prioritizing the current viewport (newest intersections first).
  function lazyArt(scrollRoot) {
    if (!('IntersectionObserver' in root)) return { watch: (node, draw) => draw(), unwatch() {} };
    const draws = new Map(), queue = [], inView = new Set();
    let ticking = false;
    function drain() {
      ticking = false;
      const deadline = performance.now() + 3;
      let count = 0;
      while (queue.length && count < 4 && (count === 0 || performance.now() < deadline)) {
        const target = queue.pop();
        if (!inView.has(target) || !target.isConnected) continue;
        inView.delete(target);
        observer.unobserve(target);
        draws.get(target)?.();
        draws.delete(target);
        count++;
      }
      if (queue.length && inView.size) { ticking = true; requestAnimationFrame(drain); }
      else if (!inView.size) queue.length = 0;
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          if (draws.has(entry.target) && !inView.has(entry.target)) {
            inView.add(entry.target);
            queue.push(entry.target);
          }
        } else {
          inView.delete(entry.target);
        }
      }
      if (inView.size && !ticking) { ticking = true; requestAnimationFrame(drain); }
    }, { root: scrollRoot || null, rootMargin: '400px' });
    return {
      watch(node, draw) { draws.set(node, draw); observer.observe(node); },
      unwatch(node) { inView.delete(node); draws.delete(node); observer.unobserve(node); }
    };
  }

  const BATCH = 120;
  // One list surface: a toolbar over a grid of tiles. `pick` makes a click choose the ubu (the
  // team picker) and adds an inspect button; otherwise a click inspects it.
  function mount({ surface, toolbarHost, grid, scrollRoot, status, inspect, pick, describe, drag, hidden, paused, onEmpty, onToolbarChange }) {
    const state = savedState(surface);
    const tiles = new Map(), art = lazyArt(scrollRoot);
    const sentinel = el('div', { className: 'ubu-sentinel' });
    let visible = [], allView = [], limit = BATCH;
    const sentinelObserver = ('IntersectionObserver' in root) ? new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && limit < allView.length) appendBatch();
    }, { root: scrollRoot || null, rootMargin: '600px' }) : null;

    function tile(item) {
      const cached = tiles.get(item.serial);
      if (cached && Boolean(cached.item.pending) === Boolean(item.pending) && cached.item.certificate === item.certificate && cached.item.model === item.model) {
        cached.item = item;
        return cached;
      }
      if (cached?.artBox) art.unwatch(cached.artBox);
      const wrap = el('div', { className: 'ubu-tile' });
      wrap.dataset.serial = item.serial;
      if (item.pending) {
        wrap.classList.add('is-pending');
        wrap.append(el('p', { textContent: `${serialLabel(item.serial)} · Certificate pending` }));
        const entry = { item, wrap };
        tiles.set(item.serial, entry);
        return entry;
      }
      const name = item.model.parts.fullName;
      const { main, artBox, value } = tileMain(item.model, item.model.edition ? (item.model.edition.front || item.model.edition.back ? 'Uboid ' : 'Edition ') +
        item.model.edition.number + (item.model.edition.supply ? '/' + item.model.edition.supply : '') : serialLabel(item.serial));
      const entry = { item, wrap, main, artBox, heart: null, value };
      main.onclick = () => (pick || inspect)(entry.item);
      if (drag) draggable(main, item.serial);
      wrap.append(main);
      const heart = el('button', { type: 'button', className: 'card-heart ubu-tile-heart', title: 'Favorite' }, heartIcon());
      heart.setAttribute('aria-label', `Favorite ${name}`);
      heart.onclick = () => setFavorite(item.serial, !items.get(item.serial)?.favorite).catch(error => { if (status) status.textContent = 'Could not update favorite: ' + error.message; });
      entry.heart = heart;
      wrap.append(heart);
      if (pick && inspect) {
        const info = el('button', { type: 'button', className: 'ubu-tile-inspect', title: 'Stats and details' }, icon('info-circle'));
        info.setAttribute('aria-label', `Inspect ${name}`);
        info.onclick = () => inspect(entry.item);
        wrap.append(info);
      }
      art.watch(artBox, () => {
        if (artBox.querySelector('.ubu-tile-svg')) return;
        // Share one rasterized PNG Blob sprite per visual DNA across Collection,
        // the team picker and match views, releasing intermediate SVG filter trees.
        if (typeof ubuRender.spriteImg === 'function') {
          artBox.prepend(ubuRender.spriteImg(entry.item.model, 'ubu-tile-svg', 256));
          return;
        }
        const svg = ubuRender(entry.item.model, 'ubu-tile-svg');
        const image = el('img', { className: 'ubu-tile-svg',
          alt: svg.getAttribute('aria-label'), decoding: 'async', draggable: false });
        image.src = 'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(new XMLSerializer().serializeToString(svg));
        artBox.prepend(image);
      });
      tiles.set(item.serial, entry);
      return entry;
    }

    function syncTile(entry, key) {
      const { item, main, heart, value } = entry;
      if (!main) return;
      if (surface === 'collection') entry.wrap.toggleAttribute('data-avatar', root.ubuAvatar?.serial === item.serial);
      const favorite = items.get(item.serial)?.favorite === true;
      heart.setAttribute('aria-pressed', String(favorite)); heart.classList.toggle('is-favorite', favorite);
      if (describe) describeTile(main, item.model.parts.fullName, describe(item));
      if (key) {
        const [text, color] = chipValue(item, key);
        value.hidden = !text;
        value.textContent = text;
        value.style.color = color;
      } else {
        value.hidden = true;
      }
    }

    function appendBatch() {
      const key = chipKey(state, parseQuery(state.query));
      const nextBatch = allView.slice(limit, limit + BATCH).map(tile);
      limit += BATCH;
      for (const entry of nextBatch) syncTile(entry, key);
      visible.push(...nextBatch);
      if (limit < allView.length) {
        sentinel.before(...nextBatch.map(entry => entry.wrap));
      } else {
        sentinelObserver?.unobserve(sentinel);
        sentinel.replaceWith(...nextBatch.map(entry => entry.wrap));
      }
    }

    // True until a render has built the current projection (or after one was skipped while paused).
    let stale = true;
    // A picker-only change (lineup, target position, locks): patch mounted tiles' role state in
    // place, leaving the projection, batch limit, observers and focused nodes untouched.
    function refreshRoles() {
      if (stale || !describe) return render();
      if (paused?.()) { stale = true; return; }
      for (const { item, main } of visible) {
        if (!main) continue;
        describeTile(main, item.model.parts.fullName, describe(item));
      }
    }
    let lastViewSig = '';
    function render() {
      if (paused?.()) { stale = true; return; }
      stale = false;
      const all = [...items.values()].filter(item => !hidden?.(item) && !(pick && item.pending));
      allView = view(all, state);
      const viewSig = `${state.query || ''}\0${state.sort || ''}\0${state.onlyFavorites ? 1 : 0}\0${state.onlyCharged ? 1 : 0}`;
      const sameView = viewSig === lastViewSig;
      lastViewSig = viewSig;
      limit = sentinelObserver ? (sameView ? Math.max(BATCH, Math.min(limit || BATCH, allView.length)) : BATCH) : allView.length;
      const key = chipKey(state, parseQuery(state.query));
      visible = allView.slice(0, limit).map(tile);
      for (const entry of visible) syncTile(entry, key);
      sentinelObserver?.disconnect();
      if (allView.length > limit) {
        grid.replaceChildren(...visible.map(entry => entry.wrap), sentinel);
        sentinelObserver?.observe(sentinel);
      } else {
        grid.replaceChildren(...visible.map(entry => entry.wrap));
      }
      if (!allView.length) onEmpty?.(all.length ? 'filtered' : loading ? 'loading' : 'empty');
      else onEmpty?.(null);
    }
    function ensureVisible(serial) {
      const idx = allView.findIndex(item => item.serial === serial);
      if (idx < 0) return null;
      while (idx >= limit && limit < allView.length) appendBatch();
      return tiles.get(serial)?.wrap || null;
    }
    toolbarHost.append(toolbar(state, persist => { if (persist) saveState(surface, state); onToolbarChange?.(); render(); }, surface === 'picker'));
    root.addEventListener('ubu-list:change', render);
    if (surface === 'collection') {
      let marked = root.ubuAvatar?.serial;
      root.addEventListener('ubu:avatar', () => {
        if (marked === root.ubuAvatar.serial) return;
        tiles.get(marked)?.wrap.removeAttribute('data-avatar');
        marked = root.ubuAvatar.serial;
        tiles.get(marked)?.wrap.setAttribute('data-avatar', '');
      });
    }
    return {
      render,
      refreshRoles,
      clearFilters: () => toolbarHost.querySelector('.ubu-clear').click(),
      shownItems: () => [...allView],
      ensureVisible
    };
  }

  root.ubuList = Object.assign(api, {
    config, trustedKey, verifiedModel, load, verifyTeam, add, setFavorite, teams, saveTeams, heartIcon, tileMain, describeTile, draggable, mount,
    get: serial => items.get(serial), items: () => [...items.values()], loading: () => Boolean(loading)
  });
})(globalThis);
