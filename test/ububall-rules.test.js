'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Rules = require('../shared/ububall-rules.js');
const M = require('../shared/ububall-match.js');

// How each match mode translates into rules, as the modes played before they became rulesets.
const MODE_FIXTURES = {
  standard: { goals: 5, planning: null, turnTicks: 2880, timed: false, supers: true, equal: false },
  classic: { goals: 5, planning: null, turnTicks: 2880, timed: false, supers: false, equal: true },
  pulse: { goals: 5, planning: null, turnTicks: 240, timed: true, supers: true, equal: false },
  blitz: { goals: 5, planning: 5000, turnTicks: 2880, timed: false, supers: true, equal: false }
};

test('rink sizes fit every team size Auto gives them and name the rules they make', () => {
  assert.equal(Rules.sized('standard'), Rules.builtIn('standard'));
  for (let left = 1; left <= 8; left++) for (let right = 1; right <= 8; right++) {
    const rules = Rules.sized('pulse', { left, right });
    assert.equal(Rules.sizedOf(rules).mode, 'pulse');
    assert.deepEqual(M.rosterLayout(rules).counts, [left, right]);
  }
});

test('every mode is the built-in ruleset of its id, combining Classic, Pulse and Blitz', () => {
  assert.deepEqual(Rules.BUILT_INS.map(b => b.id), M.MODES);
  for (const mode of M.MODES) {
    const want = { ...MODE_FIXTURES.standard };
    for (const part of ['classic', 'pulse', 'blitz']) {
      if (!M.rule(mode, part)) continue;
      for (const [k, v] of Object.entries(MODE_FIXTURES[part])) if (v !== MODE_FIXTURES.standard[k]) want[k] = v;
    }
    const rules = Rules.builtIn(mode);
    assert.deepEqual({ goals: M.goalsToWin(rules), planning: M.planningMilliseconds(rules), turnTicks: M.turnTicks(rules), timed: M.timedTurns(rules),
      supers: M.supersOn(rules), equal: M.equalStats(rules) }, want, mode);
    assert.ok(Object.isFrozen(rules.settings.turn));
    assert.equal(M.rulesName(rules), M.modeName(mode));
  }
  assert.equal(M.modeName('standard'), 'Standard ububall');
  assert.equal(M.modeName('classic-pulse-blitz'), 'Classic + Pulse + Blitz');
  assert.deepEqual(Rules.changes(Rules.builtIn('standard')), []);
  assert.deepEqual(Rules.changes(Rules.builtIn('pulse-blitz')).map(c => [c.key, c.standard, c.actual]), [['planning.milliseconds', null, 5000], ['turn.end', 'settle', 'time']]);
});

test('a rules file reconstructs the same effective rules, including Standard', () => {
  for (const { id, name } of Rules.BUILT_INS) {
    const back = Rules.fromFile(Rules.toFile(Rules.builtIn(id), name));
    assert.equal(back.name, name);
    assert.deepEqual(back.rules, Rules.builtIn(id));
    assert.ok(Rules.same(back.rules, Rules.builtIn(id)));
  }
  // Missing settings take the standard values of the file's defaults version.
  const sparse = Rules.fromFile(JSON.stringify({ type: 'ububall-rules', format: 1, defaults: 1, name: null, settings: { victory: { goals: 3 } } }));
  assert.equal(sparse.rules.settings.victory.goals, 3);
  assert.equal(sparse.rules.settings.turn.end, 'settle');
  // A setting changed and set back is unchanged.
  const reset = Rules.resolve({ settings: { victory: { goals: 5 }, turn: { end: 'settle' } } });
  assert.deepEqual(Rules.changes(reset), []);
  assert.ok(Rules.same(reset, Rules.builtIn('standard')));
});

test('rules files refuse unknown, out-of-range and newer settings', () => {
  const good = JSON.parse(Rules.toFile(Rules.builtIn('standard')));
  const bad = patch => { const d = structuredClone(good); patch(d); return JSON.stringify(d); };
  for (const text of [
    bad(d => { d.settings.victory.goals = 0; }),
    bad(d => { d.settings.victory.goals = 2.5; }),
    bad(d => { d.settings.victory.goals = '5'; }),
    bad(d => { d.settings.victory.goals = null; }),
    bad(d => { d.settings.planning.milliseconds = 999; }),
    bad(d => { d.settings.turn.end = 'never'; }),
    bad(d => { d.settings.turn.ticks = 1e9; }),
    bad(d => { d.settings.supers.enabled = 1; }),
    bad(d => { d.settings.victory.extra = 1; }),
    bad(d => { d.settings.gravity = {}; }),
    bad(d => { d.settings.victory = [5]; }),
    bad(d => { d.extra = 1; }),
    bad(d => { d.type = 'ububall-replay'; }),
    bad(d => { d.format = 2; }),
    bad(d => { d.defaults = Rules.DEFAULTS + 1; }),
    bad(d => { d.defaults = 0; }),
    bad(d => { d.name = 5; }),
    JSON.stringify(good).replace('"victory":{', '"victory":{"__proto__":{"goals":1},'),
    '[]', 'null', 'not json', ' '.repeat(Rules.MAX_FILE_LENGTH + 1)
  ]) assert.throws(() => Rules.fromFile(text), Error, text.slice(0, 80));
  assert.throws(() => Rules.fromFile(bad(d => { d.format = 2; })), /newer version/);
  assert.equal(Rules.fromFile(bad(d => { d.name = `  ${'x'.repeat(80)} `; })).name.length, Rules.MAX_NAME);
});

test('roster counts 1 through 8 produce legal automatic formations, validate manual spots and rotate for seat 1', () => {
  const stdRink = Rules.rinkGeometry(Rules.builtIn('standard').settings);
  for (let count = 1; count <= 8; count++) {
    for (const team of [0, 1]) {
      const spots = Rules.autoFormation(stdRink, team, count);
      assert.ok(spots && spots.length === count, `team ${team} count ${count} auto formation`);
      assert.equal(Rules.validateFormation(stdRink, team, count, spots).ok, true, `team ${team} count ${count} legal`);
    }
    const rules = Rules.resolve({ settings: { roster: { left: { count }, right: { count: 9 - count } } } });
    const layout = Rules.rosterLayout(rules);
    assert.deepEqual(layout.counts, [count, 9 - count]);
    assert.equal(layout.starts[0], 0);
    assert.equal(layout.starts[1], count);
    assert.equal(layout.ball, 9);
    assert.equal(layout.total, 10);
  }
  // Impossible fit: 8 max-size (radius 37.5) ubus cannot fit inside a tiny 440x240 rink with 90px corners.
  const tiny = Rules.resolve({ settings: { rink: { width: 440, height: 240, corner: 90 }, goals: { left: { width: 40, offset: 0, depth: 20, crease: 40 }, right: { width: 40, offset: 0, depth: 20, crease: 40 } }, roster: { left: { count: 8 }, right: { count: 1 } } } });
  const tinyFit = Rules.problems(tiny.settings, { radii: [Array(8).fill(37.5), [25]] });
  assert.ok(tinyFit.some(p => p.keys.includes('roster.left.count')), 'tiny rink refuses 8 max-size ubus');
  // Manual formations validate own half, boards, ball clearance, overlap and count, and rotate 180 deg for seat 1.
  assert.throws(() => Rules.resolve({ settings: { roster: { left: { count: 2, formation: [{ x: 200, y: 300 }] } } } }), /place 2/);
  assert.throws(() => Rules.resolve({ settings: { roster: { left: { count: 1, formation: [{ x: 520, y: 300 }] } } } }), /centre line/);
  assert.throws(() => Rules.resolve({ settings: { roster: { left: { count: 2, formation: [{ x: 250, y: 300 }, { x: 260, y: 300 }] } } } }), /overlap/);
  const asym = Rules.resolve({ settings: {
    goals: { left: { offset: 50 }, right: { offset: -20 } },
    roster: { left: { count: 1, formation: [{ x: 240, y: 210 }] }, right: { count: 8 } }
  } });
  const roundTrip = Rules.fromFile(Rules.toFile(asym, '1v8 Custom'));
  assert.ok(Rules.same(roundTrip.rules, asym));
  const rotated = M.rulesForSeat(asym, 1);
  assert.equal(rotated.settings.roster.left.count, 8);
  assert.equal(rotated.settings.roster.right.count, 1);
  assert.equal(rotated.settings.roster.left.formation, null);
  assert.deepEqual(rotated.settings.roster.right.formation, [{ x: 760, y: 390 }]);
  assert.equal(rotated.settings.goals.left.offset, 20);
  assert.equal(rotated.settings.goals.right.offset, -50);
});

test('compact rules URL codes round-trip sparse diffs in binary r2 (and legacy r1) and reject invalid codes', () => {
  const std = Rules.builtIn('standard');
  const stdCode = Rules.encodeCode(std);
  assert.ok(stdCode.startsWith('r2.') && stdCode.length <= 10, `expected tiny standard code, got ${stdCode}`);
  assert.ok(Rules.same(Rules.decodeCode(stdCode).rules, std));

  const custom = Rules.resolve({ settings: {
    turn: { end: 'time', ticks: 240 },
    planning: { milliseconds: 5000 },
    victory: { goals: 3, deuce: true },
    stats: { mode: 'equal' },
    supers: { enabled: false },
    ball: { mass: 0.75, drag: 0.000123 },
    roster: { left: { count: 1, formation: [{ x: 240, y: 210 }] }, right: { count: 1, formation: null } }
  } });
  const code = Rules.encodeCode(custom, '1v1 Pulse');
  assert.ok(code.startsWith('r2.') && /^[A-Za-z0-9._-]+$/.test(code) && code.length < 90, `expected compact r2 code, got ${code.length} chars`);
  const decoded = Rules.decodeCode(code);
  assert.equal(decoded.name, '1v1 Pulse');
  assert.ok(Rules.same(decoded.rules, custom));
  assert.deepEqual(decoded.rules.settings.roster.left.formation, [{ x: 240, y: 210 }]);
  assert.equal(decoded.rules.settings.ball.mass, 0.75);
  assert.equal(decoded.rules.settings.ball.drag, 0.000123);

  // Backwards-compatible r1. JSON code still decodes cleanly.
  const v1 = 'r1.' + Buffer.from(JSON.stringify({ d: Rules.DEFAULTS, n: 'Legacy', s: { 'victory.goals': 3 } })).toString('base64url');
  const decV1 = Rules.decodeCode(v1);
  assert.equal(decV1.name, 'Legacy');
  assert.equal(decV1.rules.settings.victory.goals, 3);

  assert.throws(() => Rules.decodeCode('bad'), /valid rules code/);
  assert.throws(() => Rules.decodeCode('r2.' + 'a'.repeat(5000)), /valid rules code/);
  assert.throws(() => Rules.decodeCode('r2.AAAA'), /valid rules code/); // defaults = 0
  assert.throws(() => Rules.decodeCode(code + 'AA'), /valid rules code/); // trailing bytes
  assert.throws(() => Rules.decodeCode(code.slice(0, -4)), /valid rules code/); // truncated
  assert.throws(() => Rules.decodeCode('r1.' + Buffer.from(JSON.stringify({ d: Rules.DEFAULTS + 1 })).toString('base64url')), /newer version/);
  assert.throws(() => Rules.decodeCode('r1.' + Buffer.from(JSON.stringify({ d: Rules.DEFAULTS, s: { '__proto__.polluted': true } })).toString('base64url')), /valid rules code/);
  assert.throws(() => Rules.decodeCode('r1.' + Buffer.from(JSON.stringify({ d: Rules.DEFAULTS, s: { 'victory.goals': null } })).toString('base64url')), /invalid settings|valid rules|at least one/i);
});
