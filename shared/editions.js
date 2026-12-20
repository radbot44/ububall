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
  // Only these cosmetic fields can be set independently. Never accept a bit
  // width from a request. The name seed, stats and reserve are outside this map.
  const widths = {};
  function group(start, width, count = 1) {
    for (let i = 0; i < count; i++) widths[start + width * i] = width;
  }
  for (let i = 0; i < 5; i++) {
    const start = 64 + 18 * i;
    group(start, 5); group(start + 5, 3); group(start + 8, 5, 2);
  }
  group(154, 4, 6); group(178, 10, 8); group(258, 4, 6); group(282, 10, 6);
  group(342, 2, 4); group(350, 6, 2); group(362, 10); group(372, 2);
  group(534, 4); group(538, 6); group(544, 4); group(548, 2); group(550, 3, 2);
  for (const start of [556, 601]) for (let i = 0; i < 8; i++) {
    group(start + i * 5, 3); group(start + i * 5 + 3, 2);
  }
  group(596, 2); group(598, 3); group(641, 3); group(644, 4); group(648, 3, 3); group(657, 5);
  Object.freeze(widths);
  const integer = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  const object = x => x && typeof x === 'object' && !Array.isArray(x);
  function design(input) {
    check(object(input) && object(input.values) && Object.keys(input).every(k => ['values', 'materials'].includes(k)), 'Invalid design.');
    const values = {};
    for (const [start, n] of Object.entries(input.values)) {
      check(Object.hasOwn(widths, start) && (n === -1 || integer(n, (1 << widths[start]) - 1)), 'Invalid cosmetic field.');
      values[start] = n;
    }
    if (!input.materials) return { values };
    const { parts, allow, total, distinct, repeat } = input.materials;
    const range = pair => Array.isArray(pair) && pair.length === 2 && pair.every(n => integer(n, 5)) && pair[0] <= pair[1];
    check(range(total) && range(distinct), 'Material counts must be ordered between 0 and 5.');
    check(typeof repeat === 'boolean' && Array.isArray(allow) && allow.length <= 32 &&
      allow.every(n => integer(n, 31)) && new Set(allow).size === allow.length, 'Invalid material list.');
    check(Array.isArray(parts) && parts.length === 5 &&
      parts.every(p => ['auto', 'matte', 'special'].includes(p) || allow.includes(p)), 'A selected material is excluded.');
    const materials = { parts, allow, total, distinct, repeat };
    options(materials);
    return { values, materials };
  }
  // Enumerate feasible counts, not millions of assignments. Reserve named
  // finishes first so satisfying a constraint never requires rejection sampling.
  function options({ parts, allow, total, distinct, repeat }) {
    const fixed = parts.filter(Number.isInteger), unique = new Set(fixed).size;
    const required = parts.filter(p => p !== 'auto' && p !== 'matte').length;
    const possible = parts.filter(p => p !== 'matte').length;
    const pairs = [];
    for (let n = Math.max(total[0], required); n <= Math.min(total[1], possible); n++) {
      for (let d = Math.max(distinct[0], unique, n ? 1 : 0); d <= Math.min(distinct[1], allow.length, n - fixed.length + unique); d++) {
        if (repeat || d === n) pairs.push([n, d]);
      }
    }
    check(pairs.length, 'No material combination fits. Check the part choices, allowed materials and counts.');
    return pairs;
  }
  function resolveDesign(spec, random) {
    const pick = list => list[Math.floor(random() * list.length)];
    const take = list => list.splice(Math.floor(random() * list.length), 1)[0];
    const values = {};
    for (const [start, value] of Object.entries(spec.values)) {
      values[start] = value === -1 ? Math.floor(random() * (1 << widths[start])) : value;
    }
    if (!spec.materials) return values;
    const { parts, allow } = spec.materials;
    const [total, distinct] = pick(options(spec.materials));
    const available = [], fill = [], chosen = [...new Set(parts.filter(Number.isInteger))];
    const pool = allow.filter(n => !chosen.includes(n));
    parts.forEach((p, i) => {
      if (p === 'auto') available.push(i);
      if (p === 'special') fill.push(i);
      values[72 + i * 18] = Number.isInteger(p) ? 31 : 0;
      if (Number.isInteger(p)) values[77 + i * 18] = p;
    });
    while (fill.length < total - parts.filter(Number.isInteger).length) fill.push(take(available));
    while (fill.length) {
      const i = take(fill);
      if (chosen.length < distinct) {
        chosen.push(take(pool));
        values[77 + i * 18] = chosen.at(-1);
      } else values[77 + i * 18] = pick(chosen);
      values[72 + i * 18] = 31;
    }
    return values;
  }
  function applyValues(dna, values) {
    for (const [bit, value] of Object.entries(values)) write(dna, Number(bit), widths[bit], value);
    return dna;
  }
  function mintDesign(dna, spec) {
    if (!spec) return dna;
    const draws = root.crypto.getRandomValues(new Uint32Array(Object.keys(spec.values).length + 24));
    let i = 0;
    return applyValues(dna, resolveDesign(spec, () => draws[i++] / 4294967296));
  }
  // Presentation only. Reproduce a revision's choices for each existing copy
  // with the tournament's splitmix32 sequence. Only resolved traits leave
  // the collection for the public roster or a recording.
  function displayValues(spec, copy) {
    let s = 0;
    for (const ch of copy) s = (Math.imul(s, 31) + ch.charCodeAt(0)) >>> 0;
    return resolveDesign(spec, () => {
      s = (s + 0x9e3779b9) >>> 0;
      let z = Math.imul(s ^ (s >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
    });
  }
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
    if (data.design !== undefined) fields.design = design(data.design);
    if (data.coat !== undefined) {
      const { material, angle, intensity } = data.coat || {};
      check(integer(material, 31) && integer(angle, 359) && integer(intensity, 100), 'Invalid artwork finish.');
      fields.coat = { material, angle, intensity };
    }
    if (data.clip !== undefined) {
      const { hash, loop } = data.clip || {};
      check(image(hash) && typeof loop === 'boolean', 'Invalid fanfare.');
      fields.clip = { hash, loop };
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
    const out = { name: name(data.name), ...artworkFields(data) };
    if (out.design) {
      if (data.id) out.design = { values: displayValues(out.design, data.id) };
      else check(!out.design.materials && !Object.values(out.design.values).includes(-1), 'Unresolved appearance.');
    }
    return out;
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
    if (input.design) result.design = design(input.design);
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
  function roll({ mode, template, ranges, design }, attempts = 128) {
    const base = template && U.fromCode(template);
    if (mode === 'fixed') return U.toCode(mintDesign(base, design));
    // Copy only cosmetic fields. In particular never import a single bit of
    // personality, gameplay, Ubuquity or reserved space into a random roll.
    const dna = U.randomDNA();
    if (base) {
      for (const [start, end] of [[0, 374], [534, 662]]) {
        for (let i = start; i < end; i++) write(dna, i, 1, U.read(base, i, 1));
      }
    }
    mintDesign(dna, design);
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
    const visual = appearance(edition);
    const revised = visual.design ? U.decode(applyValues(model.dna.slice(), visual.design.values)) : model;
    const voice = visual.clip ? { ...revised.voice, clip: visual.clip } : revised.voice;
    return { ...revised, dna: model.dna, voice, edition: { ...edition, ...visual },
      ...(visual.design && { originalModel: model }), originalName: model.parts.fullName,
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
  // Canonical stereo PCM. No user metadata or arbitrary media containers in R2.
  const sampleRate = 32000, maxFrames = 30 * sampleRate;
  function wavHeader(frames) {
    check(integer(frames, maxFrames) && frames > 0, 'Select up to 30 seconds of audio.');
    const bytes = new Uint8Array(44), view = new DataView(bytes.buffer);
    bytes.set(encoder.encode('RIFF'));
    bytes.set(encoder.encode('WAVEfmt '), 8);
    bytes.set(encoder.encode('data'), 36);
    for (const [offset, n] of [[4, 36 + frames * 4], [16, 16], [24, sampleRate], [28, sampleRate * 4], [40, frames * 4]]) view.setUint32(offset, n, true);
    for (const [offset, n] of [[20, 1], [22, 2], [32, 4], [34, 16]]) view.setUint16(offset, n, true);
    return bytes;
  }
  // A portrait only needs the rendered face (bits 64–373), enamel grade and front artwork.
  // Apply the selected revision to a copy. Never send the mint record or a playable ubu.
  function portrait(code, edition) {
    const bytes = U.fromCode(code);
    if (edition?.design) applyValues(bytes, edition.design.values);
    const face = bytes.slice(8, 47);
    face[38] &= 0xfc;
    return { face: btoa(String.fromCharCode(...face)), grade: U.grade(U.read(bytes, 1014, 10)),
      ...(edition?.front && { front: edition.front, ...(edition.coat && { coat: edition.coat }) }) };
  }
  function portraitModel(avatar, name = 'Avatar') {
    const bytes = new Uint8Array(128);
    bytes.set(Uint8Array.from(atob(avatar.face), c => c.charCodeAt(0)), 8);
    const model = U.decode(bytes);
    model.grade = avatar.grade;
    model.parts = { fullName: name };
    if (avatar.front) model.edition = { front: avatar.front, coat: avatar.coat };
    return model;
  }
  function spriteKey(model) {
    const e = model?.edition;
    return (e?.front || '') + (e?.coat ? JSON.stringify(e.coat) : '') + (e?.design ? JSON.stringify(e.design) : '');
  }
  const api = { portrait, portraitModel, spriteKey, sampleRate, maxFrames, wavHeader, widths, design, mintDesign, reactions, reaction, artworkFields, signRevision, applyRevision, artwork, fields, name, image, appearance, limit, rule, roll, write, warnings, decorate, visual, hash, sign, verify };
  if (node) module.exports = api;
  else root.ubuEditions = api;
})(globalThis);
