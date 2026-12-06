'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ubu = require('../shared/ubu.js');
const ability = require('../shared/ability.js');
const abilityTableJson = require('../shared/ability-table.json');
const abilityModelJson = require('../shared/ability-model.json');

test('Ability Score is deterministic and bounded, and inline TABLE/MODEL stay synchronized and monotonic', async () => {
  for (const dna of [new Uint8Array(128), new Uint8Array(128).fill(255), await ubu.fromText('ububall')]) {
    const m1 = ubu.decode(dna);
    const m2 = ubu.decode(ubu.fromCode(ubu.toCode(dna)));
    const s1 = ability.scoreAbility(m1);
    const s2 = ability.scoreAbility(m2);
    assert.deepEqual(s1, s2);
    assert.deepEqual(s1, ability.scoreAbility(m1.stats));
    assert.ok(Number.isFinite(s1.score) && s1.percentile >= 0 && s1.percentile <= 100);
  }
  const pickExtremumBuild = cmp => Object.fromEntries(ability.STATS.map(stat => {
    const ys = ability.MODEL.knots[stat];
    let idx = 0;
    for (let i = 1; i < ys.length; i++) if (cmp(ys[i], ys[idx])) idx = i;
    return [stat, Math.floor(ability.KNOTS[idx])];
  }));
  assert.equal(ability.scoreAbility(pickExtremumBuild((a, b) => a < b)).percentile, 0);
  assert.equal(ability.scoreAbility(pickExtremumBuild((a, b) => a > b)).percentile, 100);

  assert.equal(ability.TABLE.length, 1001);
  assert.deepEqual([...ability.TABLE], abilityTableJson.table);
  assert.deepEqual(ability.MODEL.knots, abilityModelJson.knots);
  assert.deepEqual(ability.MODEL.interactions, abilityModelJson.interactions);
  for (let i = 1; i < ability.TABLE.length; i++) {
    assert.ok(ability.TABLE[i] >= ability.TABLE[i - 1], `TABLE monotonic at index ${i}`);
  }
});
