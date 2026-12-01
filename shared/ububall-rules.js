/* Versioned match rulesets: one schema for defaults, validation, editor labels and rules files. See docs/rules-file.md. */
(function(root) {
  'use strict';
  // FORMAT is the rules file layout. DEFAULTS names the standard value of every setting: bump it
  // when a setting is added or its standard value changes, recording the new value against the new
  // version so older rules keep resolving to what they meant.
  const FORMAT = 1, DEFAULTS = 1;
  const MAX_FILE_LENGTH = 16384, MAX_NAME = 60;

  // Every setting, in editor order. `standard` maps a defaults version to the value from that
  // version on. `when` names the setting value that makes this one apply. For editors: `show` is
  // the unit and scale a value is shown in, `onValue` the value a nullable setting takes when
  // switched on, and `end` / `team` name the goal a setting belongs to and the team defending it.
  const FIELDS = Object.freeze([
    { key: 'victory.goals', group: 'Clock and victory', label: 'Goals to win', unit: 'goals', kind: 'int', min: 1, max: 25, basic: true,
      standard: { 1: 5 }, help: 'The first team to this many goals wins.' },
    { key: 'planning.milliseconds', group: 'Clock and victory', label: 'Planning clock', unit: 'ms', kind: 'int', min: 1000, max: 600000, step: 500, nullable: true, nullLabel: 'Untimed', onValue: 30000, show: { unit: 's', scale: 1 / 1000 }, basic: true,
      standard: { 1: null }, help: 'Time each player has to plan a turn. CPUs are not timed.' },
    { key: 'turn.end', group: 'Clock and victory', label: 'Turn ends', kind: 'choice', choices: ['settle', 'time'], choiceLabels: { settle: 'When the ice settles', time: 'After a set time' }, basic: true,
      standard: { 1: 'settle' }, help: 'A timed turn stops after its simulation time and carries all motion into the next turn.' },
    { key: 'turn.ticks', group: 'Clock and victory', label: 'Simulation time', unit: 'ticks', kind: 'int', min: 24, max: 2880, step: 24, when: { 'turn.end': 'time' }, show: { unit: 's', scale: 1 / 240 }, basic: true,
      standard: { 1: 240 }, help: 'Simulated time per turn, in 1/240 s ticks.' },
    { key: 'stats.mode', group: 'Collectible stats', label: 'Stats', kind: 'choice', choices: ['dna', 'equal'], choiceLabels: { dna: 'From DNA', equal: 'Equalized' }, basic: true,
      standard: { 1: 'dna' }, help: 'Equalized plays every ubu with standard stats, keeping looks and voices.' },
    { key: 'supers.enabled', group: 'Supers', label: 'Supers', kind: 'bool', basic: true,
      standard: { 1: true }, help: 'Off removes the meter and every super.' },
    { key: 'rink.width', group: 'Rink', label: 'Width', unit: 'px', kind: 'int', min: 440, max: 1760, step: 10, basic: true,
      standard: { 1: 880 }, help: 'Playable length between the end boards. Ubus and the ball keep their size.' },
    { key: 'rink.height', group: 'Rink', label: 'Height', unit: 'px', kind: 'int', min: 240, max: 960, step: 10, basic: true,
      standard: { 1: 480 }, help: 'Playable width between the side boards.' },
    { key: 'rink.corner', group: 'Rink', label: 'Corner radius', unit: 'px', kind: 'int', min: 0, max: 480, step: 5, basic: true,
      standard: { 1: 100 }, help: 'Radius of the rounded corners.' },
    ...['left', 'right'].flatMap((end, team) => {
      const where = `${end[0].toUpperCase()}${end.slice(1)} goal`;
      return [
        { key: `goals.${end}.width`, group: 'Goals', end, team, label: `${where} opening`, unit: 'px', kind: 'int', min: 40, max: 960, step: 2, basic: true,
          standard: { 1: 140 }, help: 'Distance between the posts.' },
        { key: `goals.${end}.offset`, group: 'Goals', end, team, label: `${where} position`, unit: 'px', kind: 'int', min: -480, max: 480, step: 2, basic: true,
          standard: { 1: 0 }, help: 'How far the goal sits from the middle of its end boards; positive is toward the bottom.' },
        { key: `goals.${end}.depth`, group: 'Goals', end, team, label: `${where} depth`, unit: 'px', kind: 'int', min: 20, max: 120, step: 1,
          standard: { 1: 38 }, help: 'Depth of the net behind the goal line.' },
        { key: `goals.${end}.crease`, group: 'Goals', end, team, label: `${where} crease`, unit: 'px', kind: 'int', min: 40, max: 300, step: 2,
          standard: { 1: 80 }, help: 'Radius of the crease in front of the goal, where defenders may not camp.' }
      ];
    }),
    { key: 'ice.ballFriction', group: 'Ball and ice', label: 'Ball friction', unit: 'px/s²', kind: 'int', min: 0, max: 400, step: 5, basic: true,
      standard: { 1: 85 }, help: 'How quickly the ice slows the ball.' },
    { key: 'ice.ubuFriction', group: 'Ball and ice', label: 'Ubu friction', unit: '%', kind: 'int', min: 25, max: 400, step: 5, basic: true,
      standard: { 1: 100 }, help: 'How quickly the ice slows ubus, as a share of the standard game.' }
  ].map(f => Object.freeze({ ...f, path: Object.freeze(f.key.split('.')) })));
  const FIELD = Object.freeze(Object.fromEntries(FIELDS.map(f => [f.key, f])));
  const GROUPS = Object.freeze([...new Set(FIELDS.map(f => f.group))]);
  const BALL_RADIUS = 18;

  // Combinations no single range can refuse, each naming the settings involved, so an editor can
  // explain the problem at those controls.
  function problems(settings) {
    const out = [], r = settings.rink, half = r.height / 2;
    if (r.corner * 2 > r.width || r.corner * 2 > r.height) out.push({ keys: ['rink.corner', 'rink.width', 'rink.height'], message: 'The corners are too big for the rink.' });
    for (const end of ['left', 'right']) {
      const g = settings.goals[end], name = `The ${end} goal`;
      if (Math.abs(g.offset) + g.width / 2 > half - r.corner) {
        out.push({ keys: [`goals.${end}.width`, `goals.${end}.offset`, 'rink.height', 'rink.corner'], message: `${name} must sit on the straight end boards: narrow it, move it toward the middle, or make the corners smaller.` });
      }
      if (g.width < 2 * BALL_RADIUS + 4) out.push({ keys: [`goals.${end}.width`], message: `${name} is too narrow for the ball.` });
      if (g.crease > r.width / 2 - 40) out.push({ keys: [`goals.${end}.crease`, 'rink.width'], message: `${name}'s crease reaches the middle of the rink.` });
    }
    return out;
  }

  function fail(why = 'These rules are not valid.') { throw new Error(why); }
  function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
  function freezeDeep(value) {
    if (value && typeof value === 'object') { for (const k of Object.keys(value)) freezeDeep(value[k]); Object.freeze(value); }
    return value;
  }
  function get(settings, key) { let v = settings; for (const p of FIELD[key].path) v = v?.[p]; return v; }
  function put(settings, path, value) {
    let at = settings;
    for (let i = 0; i < path.length - 1; i++) at = at[path[i]] ??= {};
    at[path[path.length - 1]] = value;
  }
  function standardValue(field, version) {
    let best = null;
    for (const v of Object.keys(field.standard)) if (+v <= version && (best === null || +v > best)) best = +v;
    if (best === null) fail('These rules need a newer version of ububall.');
    return field.standard[best];
  }
  function checkVersion(version) {
    if (!Number.isInteger(version) || version < 1) fail();
    if (version > DEFAULTS) fail('These rules are from a newer version of ububall.');
  }
  // The complete standard settings of a defaults version.
  const defaultsCache = new Map();
  function defaults(version = DEFAULTS) {
    checkVersion(version);
    if (!defaultsCache.has(version)) {
      const settings = {};
      for (const f of FIELDS) put(settings, f.path, standardValue(f, version));
      defaultsCache.set(version, freezeDeep(settings));
    }
    return defaultsCache.get(version);
  }
  function validValue(f, v) {
    if (v === null) return Boolean(f.nullable);
    if (f.kind === 'bool') return typeof v === 'boolean';
    if (f.kind === 'choice') return f.choices.includes(v);
    return Number.isInteger(v) && v >= f.min && v <= f.max;
  }
  // Settings for a defaults version: missing values take that version's standard ones, unknown
  // keys and out-of-range values are refused. Returns frozen effective rules.
  // Every prefix of a field's key is a group of settings; anything else in a rules object is unknown.
  const BRANCHES = new Set(FIELDS.flatMap(f => f.path.slice(0, -1).map((_, i) => f.path.slice(0, i + 1).join('.'))));
  function checkKeys(values, prefix) {
    if (!isRecord(values)) fail();
    for (const k of Object.keys(values)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (BRANCHES.has(key)) checkKeys(values[k], key);
      else if (!FIELD[key]) fail();
    }
  }
  function given(settings, path) {
    let at = settings;
    for (const p of path) { if (!isRecord(at) || !Object.hasOwn(at, p)) return undefined; at = at[p]; }
    return at;
  }
  function resolve({ defaults: version = DEFAULTS, settings = {} } = {}) {
    checkVersion(version);
    checkKeys(settings, '');
    const out = {};
    for (const f of FIELDS) {
      const value = given(settings, f.path);
      const v = value === undefined ? standardValue(f, version) : value;
      if (!validValue(f, v)) fail(`${f.label} is out of range.`);
      put(out, f.path, v);
    }
    const found = problems(out);
    if (found.length) fail(found[0].message);
    return freezeDeep({ defaults: version, settings: out });
  }
  // The physics world the rules play on (ububall-physics.js `forWorld`): left end first.
  function world(rules) {
    const s = rules.settings, end = g => ({ width: g.width, offset: g.offset, depth: g.depth, crease: g.crease });
    return { width: s.rink.width, height: s.rink.height, corner: s.rink.corner, goals: [end(s.goals.left), end(s.goals.right)],
      ballFriction: s.ice.ballFriction, ubuFriction: s.ice.ubuFriction / 100 };
  }

  // Built-in rulesets: stable ids, display names and their changes from the standard game.
  // Classic, Pulse and Blitz combine as the match modes always have.
  const PARTS = Object.freeze({
    classic: { name: 'Classic', settings: { stats: { mode: 'equal' }, supers: { enabled: false } } },
    pulse: { name: 'Pulse', settings: { turn: { end: 'time', ticks: 240 } } },
    blitz: { name: 'Blitz', settings: { planning: { milliseconds: 5000 } } }
  });
  const BUILT_INS = Object.freeze(Array.from({ length: 8 }, (_, n) => {
    const parts = Object.keys(PARTS).filter((p, i) => n >> i & 1);
    const settings = {};
    for (const p of parts) for (const [g, values] of Object.entries(PARTS[p].settings)) Object.assign(settings[g] ??= {}, values);
    return freezeDeep({ id: parts.join('-') || 'standard', name: parts.map(p => PARTS[p].name).join(' + ') || 'Standard ububall', defaults: 1, settings });
  }));
  const builtInCache = new Map();
  function builtIn(id) {
    if (!builtInCache.has(id)) {
      const entry = BUILT_INS.find(b => b.id === id);
      if (!entry) fail('Unknown rules.');
      builtInCache.set(id, resolve(entry));
    }
    return builtInCache.get(id);
  }

  // The settings that differ from the standard game of the rules' own defaults version, by
  // effective value, so a setting changed and reset again is unchanged.
  function changes(rules) {
    const base = defaults(rules.defaults), out = [];
    for (const f of FIELDS) {
      const standard = get(base, f.key), actual = get(rules.settings, f.key);
      if (standard !== actual) out.push({ key: f.key, group: f.group, label: f.label, standard, actual });
    }
    return out;
  }
  // Whether two rulesets play the same game, whatever defaults version each was written against.
  function same(a, b) { return FIELDS.every(f => get(a.settings, f.key) === get(b.settings, f.key)); }

  // Standalone rules file: UTF-8 JSON with the complete effective settings, so it plays the same
  // after built-ins or defaults change.
  function toFile(rules, name = null) {
    const r = resolve(rules);
    return JSON.stringify({ type: 'ububall-rules', format: FORMAT, defaults: r.defaults, name: cleanName(name), settings: r.settings }, null, 2) + '\n';
  }
  function cleanName(name) {
    if (name === null || name === undefined) return null;
    if (typeof name !== 'string') fail();
    const t = name.normalize('NFC').replace(/\s+/g, ' ').trim();
    return t ? [...t].slice(0, MAX_NAME).join('') : null;
  }
  function fromFile(text) {
    if (typeof text !== 'string' || text.length > MAX_FILE_LENGTH) fail('This is not a rules file.');
    let data;
    try { data = JSON.parse(text); } catch { fail('This is not a rules file.'); }
    if (!isRecord(data) || data.type !== 'ububall-rules') fail('This is not a rules file.');
    if (!Number.isInteger(data.format) || data.format > FORMAT) fail('These rules are from a newer version of ububall.');
    if (data.format !== FORMAT) fail();
    for (const k of Object.keys(data)) if (!['type', 'format', 'defaults', 'name', 'settings'].includes(k)) fail();
    return { name: cleanName(data.name), rules: resolve({ defaults: data.defaults, settings: data.settings }) };
  }

  const api = Object.freeze({ FORMAT, DEFAULTS, MAX_FILE_LENGTH, MAX_NAME, FIELDS, FIELD, GROUPS, BUILT_INS, defaults, resolve, problems, world, builtIn, get, changes, same, toFile, fromFile });
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ububallRules = api;
})(globalThis);
