/* Direct require-based tests for web/ububall-playback.js. */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../shared/ububall-physics.js');
const ububallMatch = require('../shared/ububall-match.js');
const ububallRules = require('../shared/ububall-rules.js');
const ububallReplay = require('../shared/ububall-replay.js');
const ububallCPU = require('../shared/ububall-cpu.js');
const ubu = require('../shared/ubu.js');
const ububallPlayback = require('../web/ububall-playback.js');
const createCPUClient = require('../web/ububall-cpu-client.js');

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

test('launch-time fast-forward and kickoff pre-planning match start-of-turn CPU planning exactly without leaking mid-turn state', async () => {
  const rules = ububallRules.builtIn('standard');
  const entries = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
    const dna = await ubu.fromText(`preplan-test-${i}`);
    const model = ubu.decode(dna);
    return { model, dna: ubu.toCode(dna), equippedSuper: ububallPlayback.resolveEquippedSuper(P, { model }, i) };
  }));
  const skaters = entries.map((entry, i) => ({
    stats: entry.model.stats,
    supers: entry.model.supers,
    rating: entry.model.rating,
    superId: entry.equippedSuper.id,
    personality: entry.model.personality
  }));

  function makeHarness({ defer = false } = {}) {
    let calls = 0, searches = 0, pendingReply = null;
    const cpuClient = createCPUClient(() => ({
      terminated: false,
      postMessage(data) {
        calls++;
        const run = () => {
          const target = data.advance
            ? ububallMatch.advanceTurnState(P, data.state, data.advance.plans, data.advance.skaters)
            : data.state;
          if (!target) {
            this.onmessage?.({ data: { result: { ended: true } } });
            return;
          }
          searches++;
          const result = ububallCPU.plan(target, data.team ?? 1, { ...data.config, candidates: 6, counterBudget: 0, lookaheadTop: 0 });
          this.onmessage?.({ data: { result } });
        };
        if (defer) pendingReply = run;
        else queueMicrotask(run);
      },
      terminate() { this.terminated = true; }
    }));
    const bodies = ububallMatch.kickoffBodies(P, rules, skaters, null);
    skaters.forEach((s, i) => { bodies[i].personality = s.personality; });
    const state = ububallPlayback.createMatchSession({
      cpuClient,
      cpuLevel: 'hard',
      cpuMatchSeed: 0x12345678,
      P,
      ububallMatch,
      ububallCPU,
      fieldView: { mode: 'standard', rules, entries, bodies: structuredClone(bodies) },
      simBodies: bodies,
      stats: skaters.map(s => ({ ...s.stats })),
      scores: [0, 0],
      turn: 1,
      roundTurns: 0,
      matchTicks: 0,
      matchOvertime: null,
      fouls: ububallMatch.newFouls(),
      play: ububallMatch.newPlay(null, 6),
      plans: ububallMatch.idlePlans(6),
      saveActiveMatch() {}
    });
    ububallPlayback.setPlayers(state, ububallPlayback.cpuMatchPlayers(0), 3, 6);
    state.recording = ububallReplay.create({
      rules,
      names: ['You', 'CPU'],
      ubus: entries.map(e => ({ dna: e.dna, super: e.equippedSuper.id }))
    });
    const planner = ububallPlayback.createCpuTurnPlanner({ state, P, ububallMatch, ububallCPU });
    state.cancelPreplan = () => planner.cancelPreplan();
    return { state, planner, getCalls: () => calls, getSearches: () => searches, flush: () => { const fn = pendingReply; pendingReply = null; fn?.(); } };
  }

  // 1. Non-goal turn: preplanNextTurn fast-forwards Turn 1 and matches fresh Turn-2 planning bit-for-bit.
  const pre = makeHarness(), fresh = makeHarness();
  pre.planner.prepareCPU(); fresh.planner.prepareCPU();
  await pre.state.cpuReady; await fresh.state.cpuReady;
  assert.deepEqual(pre.state.plans, fresh.state.plans);

  const turn1Plans = ububallMatch.validatePlans([
    { angle: 0.2, power: 0.25, spin: 0, superArm: false, guard: false },
    { angle: -0.2, power: 0.25, spin: 0, superArm: false, guard: false },
    { angle: 0, power: 0, spin: 0, superArm: false, guard: true },
    { angle: Math.PI, power: 0.25, spin: 0, superArm: false, guard: false },
    { angle: Math.PI, power: 0.2, spin: 0, superArm: false, guard: false },
    { angle: 0, power: 0, spin: 0, superArm: false, guard: true }
  ], 6);

  const plansSnapshotBeforePlay = structuredClone(pre.state.plans);
  pre.state.phase = 'reveal';
  pre.planner.preplanNextTurn(turn1Plans);
  ububallReplay.addTurn(pre.state.recording, { turn: 1, scores: pre.state.scores, fouls: pre.state.fouls, bodies: pre.state.simBodies, plans: turn1Plans, clock: 0, overtime: null });
  ububallReplay.addTurn(fresh.state.recording, { turn: 1, scores: fresh.state.scores, fouls: fresh.state.fouls, bodies: fresh.state.simBodies, plans: turn1Plans, clock: 0, overtime: null });

  await new Promise(r => setImmediate(r));
  assert.equal(pre.getCalls(), 2, 'pre-plan ran in background during reveal/play');
  assert.deepEqual(pre.state.plans, plansSnapshotBeforePlay, 'live state.plans untouched before finishTurn');

  for (const h of [pre, fresh]) {
    const res = ububallMatch.resolveTurn(P, {
      version: ububallMatch.VERSION, rules, bodies: h.state.simBodies, stats: h.state.stats,
      scores: h.state.scores, turn: h.state.turn, fouls: h.state.fouls, clock: h.state.matchTicks,
      overtime: h.state.matchOvertime, roundTurns: h.state.roundTurns, play: h.state.play
    }, turn1Plans, { effects: false });
    assert.equal(res.replay.goal, null);
    Object.assign(h.state.recording.turns.at(-1), { ticks: res.replay.ticks, goal: null, cards: [...res.state.fouls.cards] });
    h.state.simBodies = res.state.bodies;
    h.state.fouls = res.state.fouls;
    h.state.play = res.state.play;
    h.state.roundTurns = res.state.roundTurns;
    h.state.matchTicks = res.state.clock;
    h.state.turn = res.state.turn;
    h.state.phase = 'plan';
    h.state.plans = ububallMatch.idlePlans(6);
  }

  pre.planner.prepareCPU();
  assert.equal(pre.state.cpuDone, true, 'completed pre-plan makes Turn 2 ready synchronously');
  assert.equal(pre.getCalls(), 2, 'no duplicate worker call on Turn 2');
  fresh.planner.prepareCPU();
  await fresh.state.cpuReady;
  assert.deepEqual(pre.state.plans.slice(3), fresh.state.plans.slice(3), 'Turn 2 pre-planned moves match fresh search bit-for-bit');

  // 2. Goal turn -> post-goal kickoff pre-planning (both via launch fast-forward and via preplanKickoff fallback).
  const goalViaLaunch = makeHarness(), goalViaCelebration = makeHarness(), goalFresh = makeHarness();
  for (const h of [goalViaLaunch, goalViaCelebration, goalFresh]) {
    h.state.turn = 3;
    h.state.roundTurns = 1;
    h.state.matchTicks = 480;
    // Place ball right at right goal mouth heading in; defenders out of lane.
    Object.assign(h.state.simBodies[6], { x: 928, y: 300, vx: 650, vy: 0, strikerTeam: 0, strikerSlot: 0 });
    for (let i = 0; i < 6; i++) Object.assign(h.state.simBodies[i], { x: 220 + i * 45, y: 140, vx: 0, vy: 0 });
  }
  const idle6 = ububallMatch.idlePlans(6);
  goalViaLaunch.planner.preplanNextTurn(idle6);
  await new Promise(r => setImmediate(r));
  assert.equal(goalViaLaunch.getCalls(), 1);

  for (const h of [goalViaLaunch, goalViaCelebration, goalFresh]) {
    ububallReplay.addTurn(h.state.recording, { turn: 3, scores: h.state.scores, fouls: h.state.fouls, bodies: h.state.simBodies, plans: idle6, clock: h.state.matchTicks, overtime: null });
    const res = ububallMatch.resolveTurn(P, {
      version: ububallMatch.VERSION, rules, bodies: h.state.simBodies, stats: h.state.stats,
      scores: h.state.scores, turn: h.state.turn, fouls: h.state.fouls, clock: h.state.matchTicks,
      overtime: h.state.matchOvertime, roundTurns: h.state.roundTurns, play: h.state.play
    }, idle6, { effects: false });
    assert.equal(res.replay.goal, 0);
    Object.assign(h.state.recording.turns.at(-1), { ticks: res.replay.ticks, goal: { team: 0, label: res.replay.label, scorer: res.replay.scorer, assist: res.replay.assist }, cards: [] });
    h.state.scores = res.state.scores;
    h.state.matchTicks = res.state.clock;
    h.state.authoritativeBodies = structuredClone(res.state.bodies);
    h.state.phase = 'goal';
  }
  goalViaLaunch.planner.preplanKickoff();
  assert.equal(goalViaLaunch.getCalls(), 1, 'preplanKickoff reuses launch-time kickoff pre-plan without re-running');

  goalViaCelebration.planner.preplanKickoff();
  await new Promise(r => setImmediate(r));
  assert.equal(goalViaCelebration.getCalls(), 1, 'preplanKickoff starts kickoff search when none was active');

  for (const h of [goalViaLaunch, goalViaCelebration, goalFresh]) {
    const kBodies = ububallMatch.kickoffBodies(P, rules, skaters, h.state.authoritativeBodies);
    skaters.forEach((s, i) => { kBodies[i].personality = s.personality; });
    h.state.simBodies = kBodies;
    h.state.authoritativeBodies = null;
    h.state.fouls = ububallMatch.newFouls();
    h.state.play = ububallMatch.newPlay(null, 6);
    h.state.roundTurns = 0;
    h.state.turn = 4;
    h.state.phase = 'plan';
    h.state.plans = ububallMatch.idlePlans(6);
    h.planner.prepareCPU();
  }
  assert.equal(goalViaLaunch.state.cpuDone, true);
  assert.equal(goalViaLaunch.getCalls(), 1);
  assert.equal(goalViaCelebration.state.cpuDone, true);
  assert.equal(goalViaCelebration.getCalls(), 1);
  await goalFresh.state.cpuReady;
  assert.deepEqual(goalViaLaunch.state.plans.slice(3), goalFresh.state.plans.slice(3));
  assert.deepEqual(goalViaCelebration.state.plans.slice(3), goalFresh.state.plans.slice(3));

  // 3. In-flight adoption & match-ending short-circuit.
  const inflight = makeHarness({ defer: true });
  inflight.planner.preplanNextTurn(idle6);
  await Promise.resolve();
  assert.equal(inflight.getCalls(), 1);
  const resInflight = ububallMatch.resolveTurn(P, {
    version: ububallMatch.VERSION, rules, bodies: inflight.state.simBodies, stats: inflight.state.stats,
    scores: inflight.state.scores, turn: 1, fouls: inflight.state.fouls, clock: 0, overtime: null, roundTurns: 0, play: inflight.state.play
  }, idle6, { effects: false });
  ububallReplay.addTurn(inflight.state.recording, { turn: 1, scores: [0, 0], fouls: inflight.state.fouls, bodies: inflight.state.simBodies, plans: idle6, clock: 0, overtime: null });
  Object.assign(inflight.state.recording.turns.at(-1), { ticks: resInflight.replay.ticks, goal: null, cards: [] });
  inflight.state.simBodies = resInflight.state.bodies;
  inflight.state.turn = 2;
  inflight.state.roundTurns = 1;
  inflight.state.matchTicks = resInflight.state.clock;
  inflight.state.phase = 'plan';
  inflight.planner.prepareCPU();
  assert.equal(inflight.state.cpuDone, false, 'still waiting on in-flight worker');
  assert.equal(inflight.getCalls(), 1, 'adopted in-flight worker without restarting');
  inflight.flush();
  await inflight.state.cpuReady;
  assert.equal(inflight.state.cpuDone, true);

  const matchEnd = makeHarness();
  matchEnd.state.scores = [4, 0];
  Object.assign(matchEnd.state.simBodies[6], { x: 928, y: 300, vx: 650, vy: 0, strikerTeam: 0, strikerSlot: 0 });
  for (let i = 0; i < 6; i++) Object.assign(matchEnd.state.simBodies[i], { x: 220 + i * 45, y: 140, vx: 0, vy: 0 });
  matchEnd.planner.preplanNextTurn(idle6);
  await new Promise(r => setImmediate(r));
  assert.equal(matchEnd.getCalls(), 1);
  assert.equal(matchEnd.getSearches(), 0, 'match-ending goal skips unnecessary CPU search');
});
