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
    bad(d => { d.defaults = 2; }),
    bad(d => { d.defaults = 0; }),
    bad(d => { d.name = 5; }),
    JSON.stringify(good).replace('"victory":{', '"victory":{"__proto__":{"goals":1},'),
    '[]', 'null', 'not json', ' '.repeat(Rules.MAX_FILE_LENGTH + 1)
  ]) assert.throws(() => Rules.fromFile(text), Error, text.slice(0, 80));
  assert.throws(() => Rules.fromFile(bad(d => { d.format = 2; })), /newer version/);
  assert.equal(Rules.fromFile(bad(d => { d.name = `  ${'x'.repeat(80)} `; })).name.length, Rules.MAX_NAME);
});
