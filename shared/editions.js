/* Shared edition rules. Never use a client-supplied classification for issuance. */
(function(root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const U = node ? require('./ubu.js') : root.ubu;
  const A = node ? require('./ability.js') : root.ability;
  const fields = [
    ...A.STATS.map((key, i) => [key, 374 + 8 * i, 8]),
    ...[1, 2, 3, 4].map((n, i) => ['super' + n, 494 + 4 * i, 4]),
    ...['aggression', 'creativity', 'teamwork', 'clutch'].map((k, i) => [k, 510 + 6 * i, 6]),
    ['ubuquity', 1014, 10]
  ];
  function check(valid, message = 'Invalid edition.') {
    if (!valid) throw new Error(message);
  }
  function name(text) {
    check(typeof text === 'string' && text.length > 0 && text.length <= 64 && text.trim() === text &&
      !/[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(text), 'Enter a name of up to 64 characters.');
    return text;
  }
  function image(value) {
    check(value === null || (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)), 'Invalid artwork.');
    return value;
  }
  // A side references one original or the ordered original, rink and thumbnail hashes.
  function side(value) {
    if (value === null) return null;
    check(typeof value === 'string');
    const hashes = value.split('.');
    check(hashes.length === 1 || hashes.length === 3);
    hashes.forEach(image);
    return value;
  }
  const reactions = Object.freeze(['shoot', 'goal', 'assist', 'super', 'save', 'denied',
    'impact1', 'impact2', 'impact3', 'impact4', 'impact5']);
  function artworkFields(data) {
    const fields = { front: side(data.front), back: side(data.back) };
    if (data.expressions !== undefined) {
      const map = data.expressions;
      check(map && typeof map === 'object' && !Array.isArray(map) &&
        Object.keys(map).every(key => reactions.includes(key)), 'Invalid expression.');
      const pairs = reactions.filter(key => Object.hasOwn(map, key)).map(key => [key, side(map[key])]);
      check(pairs.every(([, ref]) => ref), 'Missing expression artwork.');
      if (pairs.length) {
        check(fields.front, 'Choose a front image for these expressions.');
        fields.expressions = Object.fromEntries(pairs);
      }
    }
    return fields;
  }
  function reaction(map, kind) {
    if (!map) return null;
    if (map[kind]) return map[kind];
    if (kind === 'assist' || kind === 'save') return map.goal || null;
    if (kind.startsWith('impact')) {
      const stage = Number(kind.slice(6));
      for (let n = 1; n < 5; n++) {
        const ref = map['impact' + (stage - n)] || map['impact' + (stage + n)];
        if (ref) return ref;
      }
    }
    return null;
  }
  function appearance(data) {
    return { name: name(data.name), ...artworkFields(data) };
  }
  function limit(value) {
    check(value === null || (Number.isSafeInteger(value) && value > 0 && value <= 999999999999), 'Use a positive limit or leave it unlimited.');
    return value;
  }
  function rule(input) {
    const { mode, template, ranges = {} } = input;
    check(['random', 'themed', 'fixed'].includes(mode));
    if (template) U.fromCode(template);
    check(mode !== 'fixed' || template, 'Choose DNA for the fixed edition.');
    const result = { mode, template: template ? U.toCode(U.fromCode(template)) : null, ranges: {} };
    for (const [key, range] of Object.entries(ranges)) {
      const field = fields.find(f => f[0] === key);
      const max = key === 'ability' ? 100 : field ? 2 ** field[2] - 1 : -1;
      check(mode === 'themed' && Array.isArray(range) && range.length === 2 &&
        range.every(n => Number.isInteger(n) && n >= 0 && n <= max) && range[0] <= range[1], 'Invalid stat range for ' + key);
      result.ranges[key] = range;
    }
    return result;
  }
  function write(bytes, start, width, value) {
    for (let i = 0; i < width; i++) {
      const b = start + i, mask = 128 >> (b % 8);
      if (value & (1 << (width - 1 - i))) bytes[b >> 3] |= mask;
      else bytes[b >> 3] &= ~mask;
    }
  }
  function roll({ mode, template, ranges }, attempts = 128) {
    const base = template && U.fromCode(template);
    if (mode === 'fixed') return U.toCode(base);
    // Copy only cosmetic fields. In particular never import a single bit of
    // personality, gameplay, Ubuquity or reserved space into a random roll.
    const dna = U.randomDNA();
    if (base) {
      for (const [start, end] of [[0, 374], [534, 662]]) {
        for (let i = start; i < end; i++) write(dna, i, 1, U.read(base, i, 1));
      }
    }
    if (mode === 'random') return U.toCode(dna);
    const { ability } = ranges;
    const random = new Uint32Array(fields.length);
    for (let n = 0; n < attempts; n++) {
      root.crypto.getRandomValues(random);
      fields.forEach(([key, start, width], i) => {
        const [min, max] = ranges[key] || [0, 2 ** width - 1];
        write(dna, start, width, min + Math.floor(random[i] / 4294967296 * (max - min + 1)));
      });
      if (!ability) return U.toCode(dna);
      const score = A.scoreAbility(dna).percentile;
      if (score >= ability[0] && score <= ability[1]) return U.toCode(dna);
    }
    return null;
  }
  function warnings(model) {
    const flags = [];
    if (A.scoreAbility(model).percentile > 90) flags.push('Ability above the 90th percentile');
    if (model.rating >= 1000) flags.push('Ubuquity U or higher');
    if (model.supers.every(id => id % 8 === model.supers[0] % 8)) flags.push('Maximum mastery');
    return flags;
  }
  function decorate(model, edition) {
    if (!edition) return model;
    return { ...model, edition, originalName: model.parts.fullName,
      parts: { ...model.parts, fullName: edition.name } };
  }
  function visual(model) {
    return model?.edition ? { edition: appearance(model.edition) } : {};
  }
  const encoder = new TextEncoder();
  async function hash(bytes) {
    const digest = await root.crypto.subtle.digest('SHA-256', typeof bytes === 'string' ? encoder.encode(bytes) : bytes);
    return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  }
  function proofData(issued, data) {
    const { mint, id, key } = issued;
    const { edition, number, supply, stats, definition, release } = data;
    check(typeof edition === 'string' && /^[a-f0-9-]{36}$/.test(edition) && limit(number) &&
      (limit(supply) === null || number <= supply) && ['random', 'set'].includes(stats) && image(definition));
    return { mint, id, key, edition, number, supply, stats, definition, release: name(release), ...appearance(data) };
  }
  const bytes = value => encoder.encode('ubumint:edition\n' + JSON.stringify(value));
  async function sign(issued, data, privateKey) {
    const value = proofData(issued, data);
    const signature = new Uint8Array(await root.crypto.subtle.sign('Ed25519', privateKey, bytes(value)));
    return { ...value, signature: btoa(String.fromCharCode(...signature)) };
  }
  async function verify(result, data, resolveKey) {
    check(result.type === 'signed');
    const value = proofData(result.certificate, data);
    const signature = Uint8Array.from(atob(data.signature), c => c.charCodeAt(0));
    const key = await resolveKey(value.mint, value.key);
    check(key && signature.length === 64 &&
      JSON.stringify(data) === JSON.stringify({ ...value, signature: btoa(String.fromCharCode(...signature)) }) &&
      await root.crypto.subtle.verify('Ed25519', key, signature, bytes(value)), 'Invalid edition certificate.');
    return Object.freeze(value);
  }
  // The issuance proof remains immutable. A separate signature authorizes only
  // a visual revision of the same mint, edition and original definition.
  function revisionData(base, data) {
    const { mint, edition, definition } = base;
    const { key, version } = data;
    check(typeof key === 'string' && key && Number.isSafeInteger(version) && version > 0);
    return { mint, edition, definition, key, version, ...artworkFields(data) };
  }
  const revisionBytes = value => encoder.encode('ubumint:artwork-v1\n' + JSON.stringify(value));
  async function signRevision(base, data, privateKey) {
    const value = revisionData(base, data);
    const signature = new Uint8Array(await root.crypto.subtle.sign('Ed25519', privateKey, revisionBytes(value)));
    return { ...value, signature: btoa(String.fromCharCode(...signature)) };
  }
  async function applyRevision(base, revision, resolveKey) {
    if (!revision) return base;
    const value = revisionData(base, revision);
    const signature = Uint8Array.from(atob(revision.signature), c => c.charCodeAt(0));
    const key = await resolveKey(base.mint, value.key);
    check(key && signature.length === 64 &&
      JSON.stringify(revision) === JSON.stringify({ ...value, signature: btoa(String.fromCharCode(...signature)) }) &&
      await root.crypto.subtle.verify('Ed25519', key, signature, revisionBytes(value)), 'Invalid artwork revision.');
    return Object.freeze({ ...base, ...artworkFields(value) });
  }
  // Inline verified pixels so SVG snapshots, canvas and MP4 exports never
  // depend on external SVG resources. Coalesce concurrent loads per design.
  const images = new Map();
  async function artwork(reference, size = 1024) {
    if (!reference) return null;
    const hashes = side(reference).split('.');
    const key = hashes[size <= 64 ? 2 : size <= 256 ? 1 : 0] || hashes[0];
    if (images.has(key)) return images.get(key);
    image(key);
    const task = (async () => {
      const response = await (root.ubuPlatform?.fetch || fetch)('/api/art/' + key);
      if (!response.ok) throw new Error('Artwork unavailable.');
      const buffer = await response.arrayBuffer();
      check(await hash(buffer) === key, 'Artwork mismatch.');
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(new Blob([buffer], { type: 'image/png' }));
      });
    })().catch(() => { images.delete(key); return null; });
    if (images.size >= 24) images.delete(images.keys().next().value);
    images.set(key, task);
    const data = await task;
    return data || (key !== hashes[0] ? artwork(hashes[0]) : null);
  }
  const api = { reactions, reaction, artworkFields, signRevision, applyRevision, artwork, fields, name, image, appearance, limit, rule, roll, write, warnings, decorate, visual, hash, sign, verify };
  if (node) module.exports = api;
  else root.ubuEditions = api;
})(globalThis);
