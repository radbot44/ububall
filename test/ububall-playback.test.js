/* Direct require-based tests for web/ububall-playback.js. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../shared/ububall-physics.js');
const ububallMatch = require('../shared/ububall-match.js');
const ububallRules = require('../shared/ububall-rules.js');
const ubu = require('../shared/ubu.js');
const ububallPlayback = require('../web/ububall-playback.js');

test('ububall-playback: seat transforms, fixed-field body projection, and PROJECTED_STATIC cache', () => {
  const entries = Array.from({ length: 6 }, (_, i) => {
    const dna = ubu.randomDNA();
    const model = ubu.decode(dna);
    return {
      model,
      dna: ubu.toCode(dna),
      equippedSuper: { ...P.SUPERS[i % P.SUPERS.length], bonusTicks: 24, bonusRefund: 10 }
    };
  });

  const sim = P.kickoff();
  sim.slice(0, 6).forEach((b, i) => ububallMatch.applyStats(P, b, entries[i].model.stats, ububallRules.builtIn('standard')));
  sim[0].x = 240; sim[0].y = 190; sim[0].meterTick = 99;
  sim[6].x = 610; sim[6].y = 260; sim[6].strikerTeam = 0; sim[6].pinX = 950;

  const target = P.kickoff();
  const dirty = new Set();
  let anon = false;
  const projector = ububallPlayback.createBodyProjector({
    P,
    getEntries: () => entries,
    getAnonymous: () => anon,
    anonymousName: i => `Anon ${i}`,
    isClassicMode: () => false,
    resolveEquippedSuper: (e, i) => e?.equippedSuper || P.SUPERS[i],
    getShownSim: () => sim,
    getShownSeat: () => 0,
    getTargetBodies: () => target,
    getDirtyMeters: () => dirty
  });

  projector.syncViewBodies(sim, 0, target, false, dirty, entries);
  assert.equal(target[0].x, 240);
  assert.equal('meterTick' in target[0], false, 'internal meterTick excluded from view body');
  assert.equal('pinX' in target[6], false, 'internal pinX excluded from ball view body');
  const cachedPersonality = target[0].personality;
  const cachedSuper = target[0].equippedSuper;

  projector.syncViewBodies(sim, 0, target, false, dirty, entries);
  assert.equal(target[0].personality, cachedPersonality, 'PROJECTED_STATIC reuses personality object');
  assert.equal(target[0].equippedSuper, cachedSuper, 'PROJECTED_STATIC reuses equippedSuper object');

  projector.syncViewBodies(sim, 1, target, false, dirty, entries);
  assert.equal(target[3].x, 1000 - 240);
  assert.equal(target[3].y, 600 - 190);
  assert.equal(target[6].strikerTeam, 1);

  anon = true;
  projector.syncViewBodies(sim, 0, target, true, dirty, entries);
  assert.equal(target[0].name, 'Anon 0');
});

test('restoreEntry restores Stalwart ID 0 and mastery metadata, preserving null for unsaved', () => {
  const restoreEntry = saved => ububallPlayback.restoreEntry(P, ubu, saved);
  const sampleDna = ubu.toCode(ubu.randomDNA());

  const restoredStalwart = restoreEntry({ dna: sampleDna, label: 'Ubu 1', equippedSuper: { id: 0 } });
  assert.ok(restoredStalwart?.equippedSuper);
  assert.equal(restoredStalwart.equippedSuper.id, 0);
  assert.equal(restoredStalwart.equippedSuper.key, 'stalwart');
  assert.equal(typeof restoredStalwart.equippedSuper.bonusTicks, 'number');

  const restoredNull = restoreEntry({ dna: sampleDna, label: 'Ubu 2', equippedSuper: null });
  assert.equal(restoredNull.equippedSuper, null);

  const restoredPractice = restoreEntry({ key: 'guest-0', dna: sampleDna, equippedSuper: { id: 0 } });
  assert.equal(restoredPractice.dna, sampleDna);
  assert.equal(restoredPractice.equippedSuper.id, 0);
  assert.equal(restoredPractice.equippedSuper.key, 'stalwart');
});
