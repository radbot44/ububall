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

test('the online scoreboard follows the replay through the goal tick and final whistle', () => {
  const { onlineScoreboard, createOnlineReplay, startReplayTurn, createPlaybackDriver } = ububallPlayback;
  const noop = () => {};
  const { stepOnlineTurn } = createPlaybackDriver({ ububallMatch, traceGuide: noop, recordTrails: noop, impact: noop });
  const bodies = P.kickoff(), rules = ububallRules.builtIn('classic');
  Object.assign(ububallMatch.ballOf(bodies), { x: P.rink.right + 19, y: P.rink.cy, vx: 400 });
  for (const goals of [1, 4]) {
    const before = { turn: 7, scores: [goals, 1] }, after = { turn: 7, scores: [goals + 1, 1] };
    const result = ububallMatch.resolveTurn(P, { version: ububallMatch.VERSION, rules, bodies, ...before }, ububallMatch.idlePlans(6));
    const room = { game: result.state, replay: { ...result.replay, startedAt: 0 } };
    const replay = createOnlineReplay(P, room);
    startReplayTurn(replay, replay.plans, {});
    assert.deepEqual(onlineScoreboard(room), before);
    let atGoal;
    stepOnlineTurn({ replay, nowMs: 1000, seat: 0, fx: {}, syncSim: noop, onGoalReached: () => { atGoal = onlineScoreboard(room, replay); } });
    assert.deepEqual(atGoal, after);
    assert.deepEqual(onlineScoreboard(room, replay), after);
    assert.deepEqual(onlineScoreboard({ game: room.game }), { ...after, turn: goals === 4 ? 7 : 8 });
    assert.equal(room.game.turn, 8);
  }
});

test('online playback and catch-up match the server mid-turn on every rink', () => {
  const noop = () => {};
  const { stepOnlineTurn } = ububallPlayback.createPlaybackDriver({ ububallMatch, traceGuide: noop, recordTrails: noop });
  const motion = bodies => bodies.map(({ x, y, vx, vy, omega }) => [x, y, vx, vy, omega]);
  // Keep the same roster while changing the rink. Pulse carries a moving ball into the turn.
  for (const [mode, size] of [['classic', 'auto'], ['pulse', 'small'], ['pulse', 'standard'], ['pulse', 'large'], ['pulse', 'huge']]) {
    const rules = ububallRules.sized(mode, { left: 2, right: 2, size });
    const { rink, DT } = ububallMatch.physics(P, rules);
    const bodies = ububallMatch.kickoffBodies(P, rules, Array.from({ length: 4 }, () => ({ stats: {} })));
    const game = { version: ububallMatch.VERSION, rules, bodies, scores: [0, 0], turn: 2 };
    const moves = ububallMatch.idlePlans(4);
    Object.assign(bodies[0], { x: rink.cx - 140, y: rink.bottom - 65 });
    Object.assign(moves[0], { angle: Math.PI / 2, power: 1 });
    if (mode === 'pulse') Object.assign(ububallMatch.ballOf(bodies), { y: rink.bottom - 60, vy: 560 });
    const result = ububallMatch.resolveTurn(P, game, moves);
    // Compare before the final server snapshot can hide a bad bounce.
    const expected = ububallMatch.resolveTurn(P, game, moves, { ticks: 100, preservePartial: true }).state;
    assert.ok(result.replay.ticks > 100 && expected.bodies[0].vy < 0);
    for (const stride of [10, 100]) {
      const replay = ububallPlayback.createOnlineReplay(P, { game: result.state, replay: { ...result.replay, startedAt: 0 } });
      ububallPlayback.startReplayTurn(replay, replay.plans, {});
      for (let tick = stride; tick <= 100; tick += stride) {
        stepOnlineTurn({ replay, nowMs: (tick + 0.5) * DT * 1000, seat: 0, fx: {}, syncSim: noop });
      }
      assert.deepEqual(motion(replay.sim), motion(expected.bodies), `${mode} ${size}, ${stride} ticks per frame`);
    }
  }
});

test('hot-seat planning rotates before skipping unavailable players and keeps private turns for active ones', () => {
  const state = {
    turn: 2, hotseat: true,
    players: ['a', 'b', 'c'].map(id => ({ kind: 'human', id })),
    control: ['a', 'b', 'b', 'c', null],
    simBodies: [{}, { carded: true }, { stunned: true }, {}, {}]
  };
  assert.deepEqual(ububallPlayback.planningOrder(state), ['c', 'a']);
  state.simBodies[2].stunned = false;
  assert.deepEqual(ububallPlayback.planningOrder(state), ['b', 'c', 'a']);
  for (const b of state.simBodies.slice(0, 4)) b.carded = true;
  assert.deepEqual(ububallPlayback.planningOrder(state), []);
  state.hotseat = false;
  assert.deepEqual(ububallPlayback.planningOrder(state), ['b', 'c', 'a']);
});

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

test('a local goal keeps Knockout and expires a whiffed Super exactly as the match engine does', () => {
  const rules = ububallRules.builtIn('pulse'), bodies = P.kickoff();
  bodies[1].stunnedNext = true;
  Object.assign(bodies[5], {
    vx: 320, meter: 0, equippedSuper: { ...P.SUPERS[5], bonusRefund: 5 },
    superActive: 'colossus', usedSuperThisTurn: true, superHit: false
  });
  const expected = structuredClone(bodies);
  ububallMatch.finishTurn(P, expected, [], [0, 0], 0, rules);
  ububallMatch.finishTurn(P, bodies, [], [0, 0], 0, rules, { keepMotion: true });
  const celebration = ububallPlayback.splitGoalBodies(P, bodies);
  assert.equal(celebration[5].vx, 320);
  assert.equal(celebration[5].superActive, 'colossus');
  assert.ok(bodies[1].stunned && bodies[5].meter > 0);
  assert.deepEqual(bodies, expected);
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
    let calls = 0, searches = 0, pendingReply = null, projectedBodies;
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
          if (data.advance) projectedBodies = target.bodies;
          searches++;
          const result = ububallCPU.plan(target, data.team ?? 1, { ...data.config, candidates: 6, counterBudget: 0, lookaheadTop: 0 });
          if (data.advance) result.projection = target;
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
    return { state, planner, getCalls: () => calls, getSearches: () => searches, getProjection: () => projectedBodies,
      flush: () => { const fn = pendingReply; pendingReply = null; fn?.(); } };
  }

  // 1. Non-goal turn: preplanNextTurn fast-forwards Turn 1 and matches fresh Turn-2 planning bit-for-bit.
  const pre = makeHarness(), fresh = makeHarness(), retry = makeHarness(), stale = makeHarness();
  pre.planner.prepareCPU(); fresh.planner.prepareCPU();
  await pre.state.cpuReady; await fresh.state.cpuReady;
  assert.deepEqual(pre.state.plans, fresh.state.plans);

  const turn1Plans = ububallMatch.validatePlans([
    { angle: 0.2, power: 0.25, spin: 0.5, superArm: false, guard: false },
    { angle: -0.2, power: 0.25, spin: 0, superArm: false, guard: false },
    { angle: 0, power: 0, spin: 0, superArm: false, guard: true },
    { angle: Math.PI, power: 0.25, spin: 0, superArm: false, guard: false },
    { angle: Math.PI, power: 0.2, spin: 0, superArm: false, guard: false },
    { angle: 0, power: 0, spin: 0, superArm: false, guard: true }
  ], 6);

  const plansSnapshotBeforePlay = structuredClone(pre.state.plans);
  pre.state.phase = 'play';
  pre.planner.preplanNextTurn(turn1Plans);
  const search = retry.state.cpuClient.plan.bind(retry.state.cpuClient);
  retry.state.cpuClient.plan = (s, config, team, advance) => {
    if (advance) throw new Error('Cannot advance this turn');
    return search(s, config, team);
  };
  retry.planner.preplanNextTurn(turn1Plans);
  stale.planner.preplanNextTurn(turn1Plans);
  for (const h of [pre, fresh, retry, stale]) {
    ububallReplay.addTurn(h.state.recording, { turn: 1, scores: h.state.scores, fouls: h.state.fouls, bodies: h.state.simBodies, plans: turn1Plans, clock: 0, overtime: null });
  }

  // With Reveal moves off the rink applies the launch before the next microtask.
  const startingBodies = structuredClone(pre.state.simBodies);
  P.startTurn(pre.state.simBodies, turn1Plans);
  await new Promise(r => setImmediate(r));
  pre.state.simBodies = startingBodies;
  assert.equal(pre.getCalls(), 2, 'pre-plan ran in background during reveal/play');
  assert.deepEqual(pre.state.plans, plansSnapshotBeforePlay, 'live state.plans untouched before finishTurn');

  for (const h of [pre, fresh, retry, stale]) {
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

  const motion = bodies => bodies.map(({ x, y, vx, vy, omega, rotation, meter }) => [x, y, vx, vy, omega, rotation, meter]);
  assert.deepEqual(motion(pre.getProjection()), motion(fresh.state.simBodies));
  pre.planner.prepareCPU();
  assert.equal(pre.state.cpuDone, true, 'completed pre-plan makes Turn 2 ready synchronously');
  assert.equal(pre.getCalls(), 2, 'no duplicate worker call on Turn 2');
  fresh.planner.prepareCPU();
  retry.planner.prepareCPU();
  // A tiny meter difference can change whether an armed launch is legal.
  stale.getProjection()[3].meter = 100;
  stale.state.simBodies[3].meter = 99.999999;
  stale.planner.prepareCPU();
  await Promise.all([fresh.state.cpuReady, retry.state.cpuReady, stale.state.cpuReady]);
  assert.equal(stale.getSearches(), 2, 'a change in Super availability invalidates the projection');
  assert.deepEqual(pre.state.plans.slice(3), fresh.state.plans.slice(3), 'Turn 2 pre-planned moves match fresh search bit-for-bit');
  assert.deepEqual(retry.state.plans.slice(3), fresh.state.plans.slice(3), 'A failed prediction recovers from the real Turn 2 position');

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
test('mixed-team CPU teammate pre-planning debounces edits, soft-cancels stale drafts, preserves hot-seat sides, and matches fresh launch planning', async () => {
  const rules = ububallRules.builtIn('standard');
  const entries = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
    const dna = await ubu.fromText(`mate-preplan-${i}`);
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

  function makeMixedHarness({ players, manualWorker = false, enablePreplan = true } = {}) {
    let workersCreated = 0, workersTerminated = 0, softCancels = 0;
    const jobs = [];
    let nextTimerId = 1;
    const timers = new Map();
    const fakeSetTimeout = (cb, delay) => {
      const id = nextTimerId++;
      timers.set(id, { cb, delay });
      return id;
    };
    const fakeClearTimeout = id => { timers.delete(id); };
    const flushTimers = () => {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, t] of pending) t.cb();
    };

    const cpuClient = createCPUClient(() => {
      workersCreated++;
      return {
        terminated: false,
        postMessage(data) {
          if (data && typeof data.cancel === 'number') {
            softCancels++;
            const idx = jobs.findIndex(j => j.id === data.cancel && !j.settled);
            if (idx >= 0) {
              const cancelledJob = jobs[idx];
              cancelledJob.settled = true;
              queueMicrotask(() => this.onmessage?.({ data: { id: cancelledJob.id, cancelled: true } }));
            }
            return;
          }
          const job = {
            id: data.id,
            team: data.team ?? 1,
            fixed: data.config?.fixed ?? null,
            settled: false,
            complete: () => {
              if (job.settled) return;
              job.settled = true;
              const result = ububallCPU.plan(data.state, data.team ?? 1, {
                ...data.config,
                candidates: 6,
                counterBudget: 0,
                lookaheadTop: 0
              });
              this.onmessage?.({ data: { id: data.id, result } });
            }
          };
          jobs.push(job);
          if (!manualWorker) queueMicrotask(() => job.complete());
        },
        terminate() {
          this.terminated = true;
          workersTerminated++;
        }
      };
    });

    const bodies = ububallMatch.kickoffBodies(P, rules, skaters, null);
    skaters.forEach((s, i) => {
      bodies[i].personality = s.personality;
      bodies[i].meter = 100;
    });
    const state = ububallPlayback.createMatchSession({
      cpuClient,
      cpuLevel: 'hard',
      cpuMatchSeed: 0x51515151,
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
      saveActiveMatch() {
        if (enablePreplan) state.scheduleTeammatePreplan?.();
      }
    });
    ububallPlayback.setPlayers(state, players, 3, 6);
    const planner = ububallPlayback.createCpuTurnPlanner({
      state,
      P,
      ububallMatch,
      ububallCPU,
      setTimeout: fakeSetTimeout,
      clearTimeout: fakeClearTimeout
    });
    state.cancelPreplan = () => planner.cancelPreplan();
    if (enablePreplan) state.scheduleTeammatePreplan = delay => planner.scheduleTeammatePreplan(delay);
    return {
      state,
      planner,
      jobs,
      timers,
      flushTimers,
      getStats: () => ({ workersCreated, workersTerminated, softCancels, jobCount: jobs.length })
    };
  }

  const mixedOneSide = ububallPlayback.boardPlayers({ places: [[0], []], levels: ['hard', 'hard'] });

  // 1. Solo opponent and mixed teammate run concurrently across two workers without interrupting each other.
  const h1 = makeMixedHarness({ players: mixedOneSide, manualWorker: true });
  const ref1 = makeMixedHarness({ players: mixedOneSide, enablePreplan: false });
  h1.planner.prepareCPU();
  await Promise.resolve();
  assert.equal(h1.jobs.length, 1, 'solo opponent starts immediately on worker 1');
  assert.equal(h1.jobs[0].team, 1);

  // Human edits slot 0 while solo opponent (team 1) is still searching: teammate pre-plan runs concurrently on worker 2!
  h1.state.plans[0] = { angle: 0.32, power: 0.85, spin: -0.4, guard: false, superArm: false };
  h1.state.saveActiveMatch();
  assert.equal(h1.getStats().softCancels, 0, 'active solo opponent search is never interrupted by human aiming');
  assert.equal(h1.timers.size, 1, 'teammate pre-plan schedules immediately without waiting for solo opponent');
  const baselineMatePlans = structuredClone(h1.state.plans.slice(1, 3));
  h1.flushTimers();
  assert.equal(h1.jobs.length, 2, 'teammate pre-plan dispatched concurrently on second worker while solo still runs');
  assert.equal(h1.getStats().workersCreated, 2, 'two workers active in parallel');
  assert.equal(h1.jobs[1].team, 0);

  // Both concurrent workers finish cleanly while keeping speculative teammate plans private before launch.
  h1.jobs[1].complete();
  h1.jobs[0].complete();
  await h1.state.cpuReady;
  await new Promise(r => setImmediate(r));
  assert.equal(h1.state.cpuDone, true);
  assert.deepEqual(h1.state.plans.slice(1, 3), baselineMatePlans, 'speculative teammate plans stay private before launch');

  const countBeforeLaunch1 = h1.jobs.length;
  await h1.planner.planTeammates();
  assert.equal(h1.jobs.length, countBeforeLaunch1, 'launch adopts pre-planned teammate moves with zero extra worker calls');

  ref1.planner.prepareCPU();
  await ref1.state.cpuReady;
  ref1.state.plans[0] = { angle: 0.32, power: 0.85, spin: -0.4, guard: false, superArm: false };
  await ref1.planner.planTeammates();
  assert.deepEqual(h1.state.plans.slice(0, 3), ref1.state.plans.slice(0, 3), 'pre-planned teammate moves match fresh launch planning bit-for-bit');

  // 2. Rapid debounced edits + Super arming + mid-flight soft cancellation without terminating warm worker.
  const h2 = makeMixedHarness({ players: mixedOneSide, manualWorker: true });
  const ref2 = makeMixedHarness({ players: mixedOneSide, enablePreplan: false });
  h2.planner.prepareCPU();
  await Promise.resolve();
  h2.jobs[0].complete();
  await h2.state.cpuReady;
  h2.timers.clear();

  // Two rapid edits before debounce fires coalesce into one search.
  h2.state.plans[0] = { angle: 0.15, power: 0.6, spin: 0.1, guard: false, superArm: false };
  h2.state.saveActiveMatch();
  h2.state.plans[0] = { angle: -0.22, power: 0.9, spin: 0.5, guard: false, superArm: false };
  h2.state.saveActiveMatch();
  assert.equal(h2.jobs.length, 1, 'debounce coalesces rapid edits before dispatching');
  h2.flushTimers();
  assert.equal(h2.jobs.length, 2, 'single speculative search dispatched after debounce');

  // Human arms Super while that speculative search is mid-flight -> soft-cancels warm worker immediately.
  h2.state.fieldView.bodies[0].superArm = true;
  h2.state.saveActiveMatch();
  assert.equal(h2.getStats().softCancels, 1, 'stale in-flight teammate pre-plan soft-cancelled');
  assert.equal(h2.getStats().workersTerminated, 0, 'warm worker kept alive across soft cancellation');
  await new Promise(r => setImmediate(r));

  h2.flushTimers();
  assert.equal(h2.jobs.length, 3, 'updated speculative search runs on the same warm worker');
  assert.equal(h2.getStats().workersCreated, 1, 'single worker reused throughout');
  assert.equal(h2.jobs[2].fixed[0].superArm, true, 'armed Super included in fixed move');
  h2.jobs[2].complete();
  await new Promise(r => setImmediate(r));

  await h2.planner.planTeammates();
  assert.equal(h2.jobs.length, 3, 'launch adopts Super-armed teammate pre-plan in zero extra calls');

  ref2.planner.prepareCPU();
  await ref2.state.cpuReady;
  ref2.state.plans[0] = { angle: -0.22, power: 0.9, spin: 0.5, guard: false, superArm: false };
  ref2.state.fieldView.bodies[0].superArm = true;
  await ref2.planner.planTeammates();
  assert.deepEqual(h2.state.plans.slice(1, 3), ref2.state.plans.slice(1, 3), 'Super-armed pre-plan matches fresh launch planning bit-for-bit');

  // 3. In-flight exact-match adoption at Launch vs last-millisecond edit right before Launch.
  const hInflight = makeMixedHarness({ players: mixedOneSide, manualWorker: true });
  hInflight.planner.prepareCPU();
  await Promise.resolve();
  hInflight.jobs[0].complete();
  await hInflight.state.cpuReady;
  hInflight.state.plans[0] = { angle: 0.44, power: 0.77, spin: 0, guard: false, superArm: false };
  hInflight.state.saveActiveMatch();
  hInflight.flushTimers();
  assert.equal(hInflight.jobs.length, 2, 'teammate pre-plan is in-flight when user clicks Launch');
  const launchPromise = hInflight.planner.planTeammates();
  await Promise.resolve();
  assert.equal(hInflight.jobs.length, 2, 'launch awaits matching in-flight pre-plan instead of restarting');
  hInflight.jobs[1].complete();
  await launchPromise;
  assert.equal(hInflight.jobs.length, 2);

  const hMiss = makeMixedHarness({ players: mixedOneSide });
  const refMiss = makeMixedHarness({ players: mixedOneSide, enablePreplan: false });
  hMiss.planner.prepareCPU();
  await hMiss.state.cpuReady;
  hMiss.flushTimers();
  await new Promise(r => setImmediate(r));
  // Last-millisecond tweak right before Launch (timer still pending, not flushed):
  hMiss.state.plans[0] = { angle: -0.51, power: 0.95, spin: -0.8, guard: false, superArm: false };
  hMiss.state.saveActiveMatch();
  await hMiss.planner.planTeammates();

  refMiss.planner.prepareCPU();
  await refMiss.state.cpuReady;
  refMiss.state.plans[0] = { angle: -0.51, power: 0.95, spin: -0.8, guard: false, superArm: false };
  await refMiss.planner.planTeammates();
  assert.deepEqual(hMiss.state.plans.slice(1, 3), refMiss.state.plans.slice(1, 3), 'last-millisecond edit falls back to authoritative launch search');

  // 4. Two-human hot-seat mixed play preserves Team 0's locked pre-plan while Human 2 aims Team 1.
  const hotseatMixed = ububallPlayback.boardPlayers({
    places: [[0], [0]],
    levels: ['hard', 'hard'],
    names: ['Saffron', 'Amethyst']
  });
  const hHot = makeMixedHarness({ players: hotseatMixed });
  const refHot = makeMixedHarness({ players: hotseatMixed, enablePreplan: false });
  hHot.state.hotseat = true;
  refHot.state.hotseat = true;
  hHot.planner.prepareCPU();
  assert.equal(hHot.state.cpuDone, true, 'both CPUs share sides with humans so solo is empty');

  // Saffron aims slot 0 with Super, then locks in -> moves superArm to state.plans[0] and enters handoff.
  hHot.state.plans[0] = { angle: 0.18, power: 0.88, spin: 0.3, guard: false, superArm: false };
  hHot.state.fieldView.bodies[0].superArm = true;
  // Simulate lockIn() + beginHandoff('amethyst')
  hHot.state.plans[0] = { ...hHot.state.plans[0], superArm: true };
  hHot.state.fieldView.bodies[0].superArm = false;
  hHot.state.locked = ['saffron'];
  hHot.state.planner = 'amethyst';
  hHot.state.phase = 'handoff';
  hHot.state.saveActiveMatch();
  hHot.flushTimers();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  const afterHandoffJobs = hHot.jobs.length;
  assert.equal(afterHandoffJobs, 2, 'both mixed teams pre-planned during handoff');

  // Amethyst exits handoff and aims slot 3 on Team 1: Team 0 must NOT be re-searched!
  hHot.state.phase = 'plan';
  hHot.state.plans[3] = { angle: Math.PI - 0.25, power: 0.92, spin: -0.2, guard: false, superArm: false };
  hHot.state.fieldView.bodies[3].superArm = true;
  hHot.state.saveActiveMatch();
  hHot.flushTimers();
  await new Promise(r => setImmediate(r));
  assert.equal(hHot.jobs.length, afterHandoffJobs + 1, 'only Team 1 is re-planned when Amethyst edits Team 1');
  assert.equal(hHot.jobs.at(-1).team, 1);

  const beforeHotLaunch = hHot.jobs.length;
  await hHot.planner.planTeammates();
  assert.equal(hHot.jobs.length, beforeHotLaunch, 'launch adopts both hot-seat mixed teams in zero extra worker calls');

  refHot.planner.prepareCPU();
  refHot.state.plans[0] = { angle: 0.18, power: 0.88, spin: 0.3, guard: false, superArm: true };
  refHot.state.locked = ['saffron'];
  refHot.state.planner = 'amethyst';
  refHot.state.plans[3] = { angle: Math.PI - 0.25, power: 0.92, spin: -0.2, guard: false, superArm: false };
  refHot.state.fieldView.bodies[3].superArm = true;
  await refHot.planner.planTeammates();
  assert.deepEqual(hHot.state.plans.slice(1, 3), refHot.state.plans.slice(1, 3), 'Team 0 hot-seat pre-plan matches fresh launch bit-for-bit');
  assert.deepEqual(hHot.state.plans.slice(4, 6), refHot.state.plans.slice(4, 6), 'Team 1 hot-seat pre-plan matches fresh launch bit-for-bit');
});
test('two-CPU rink games plan both teams in parallel, and Tournament Real-mode pairs two warm workers across rounds with clean release', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const path = require('node:path');
  const ububallSim = require('../shared/ububall-sim.js');
  const ububallTournament = require('../shared/ububall-tournament.js');
  const ububallTournamentUi = require('../web/ububall-tournament-ui.js');

  // Part A: Two-CPU rink match (`solo` has both Team 0 and Team 1) plans and pre-plans both sides in parallel.
  const rules = ububallRules.builtIn('standard');
  const entries = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
    const dna = await ubu.fromText(`two-cpu-${i}`);
    const model = ubu.decode(dna);
    return { model, dna: ubu.toCode(dna), equippedSuper: ububallPlayback.resolveEquippedSuper(P, { model }, i) };
  }));
  const skaters = entries.map(e => ({
    stats: e.model.stats,
    supers: e.model.supers,
    rating: e.model.rating,
    superId: e.equippedSuper.id,
    personality: e.model.personality
  }));

  let twoCpuWorkers = 0;
  const activeJobs = [];
  const cpuClient = createCPUClient(() => {
    twoCpuWorkers++;
    return {
      postMessage(data) {
        if (data?.cancel !== undefined) return;
        const job = {
          data,
          complete: () => {
            const target = data.advance
              ? ububallMatch.advanceTurnState(P, data.state, data.advance.plans, data.advance.skaters)
              : data.state;
            const result = ububallCPU.plan(target, data.team, { ...data.config, candidates: 4, counterBudget: 0, lookaheadTop: 0 });
            this.onmessage?.({ data: { id: data.id, result } });
          }
        };
        activeJobs.push(job);
      },
      terminate() { this.terminated = true; }
    };
  });

  const bodies = ububallMatch.kickoffBodies(P, rules, skaters, null);
  skaters.forEach((s, i) => { bodies[i].personality = s.personality; });
  const state = ububallPlayback.createMatchSession({
    cpuClient,
    cpuLevel: 'hard',
    cpuMatchSeed: 0x10203040,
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
  ububallPlayback.setPlayers(state, ububallPlayback.boardPlayers({ places: [[], []], levels: ['hard', 'hard'] }), 3, 6);
  const planner = ububallPlayback.createCpuTurnPlanner({ state, P, ububallMatch, ububallCPU });

  planner.prepareCPU();
  await Promise.resolve();
  assert.equal(activeJobs.length, 2, 'prepareCPU dispatches both solo CPU teams simultaneously');
  assert.equal(twoCpuWorkers, 2, 'two workers spawned for two-CPU match');
  assert.deepEqual(activeJobs.map(j => j.data.team).sort(), [0, 1]);
  activeJobs.splice(0).forEach(j => j.complete());
  await state.cpuReady;
  assert.equal(state.cpuDone, true);

  planner.preplanNextTurn(ububallMatch.validatePlans(state.plans, 6));
  await Promise.resolve();
  assert.equal(activeJobs.length, 2, 'preplanNextTurn fast-forwards and searches both CPU teams in parallel');
  assert.equal(twoCpuWorkers, 2, 'reuses the same two warm workers during playback pre-plan');
  activeJobs.splice(0).forEach(j => j.complete());
  await new Promise(r => setImmediate(r));
  cpuClient.dispose();

  // Part B: Tournament Real-mode pairs 2 warm workers via MessageChannel across a full 8-team bracket (7 matches).
  const base1v1 = ububallMatch.checkRules({
    ...rules,
    settings: {
      ...rules.settings,
      roster: { left: { count: 1, formation: null }, right: { count: 1, formation: null } },
      victory: { ...rules.settings.victory, goals: 1, tiebreak: 'sudden-death' }
    }
  });
  const savedTournaments = new Map();
  const savedReplays = new Map();
  let nextReplayId = 1;
  const memStore = {
    all: async () => [...savedTournaments.values()],
    get: async id => structuredClone(savedTournaments.get(id) || null),
    add: async t => { t.id = 1; savedTournaments.set(1, structuredClone(t)); return 1; },
    put: async t => { savedTournaments.set(t.id, structuredClone(t)); },
    remove: async id => { savedTournaments.delete(id); },
    addReplay: async (tid, file) => { const id = nextReplayId++; savedReplays.set(id, { tournament: tid, file }); return id; },
    replay: async id => savedReplays.get(id)
  };

  function makeStubEl() {
    return {
      dataset: {},
      style: { setProperty() {} },
      classList: { add() {}, remove() {}, toggle() {} },
      clientWidth: 800,
      clientHeight: 480,
      offsetLeft: 0,
      offsetTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      children: [],
      replaceChildren(...nodes) { this.children = nodes; },
      append(...nodes) { this.children.push(...nodes); },
      setAttribute() {},
      removeAttribute() {},
      toggleAttribute() {},
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ width: 800, height: 480 }),
      showModal() { this.open = true; },
      close() { this.open = false; },
      hidePopover() {}
    };
  }
  function findButton(root, label) {
    if (!root || typeof root !== 'object') return null;
    if (root.tag === 'button' && root.textContent === label) return root;
    for (const child of root.children || []) {
      const hit = findButton(child, label);
      if (hit) return hit;
    }
    return null;
  }
  const els = new Map();
  const $ = id => { if (!els.has(id)) els.set(id, makeStubEl()); return els.get(id); };
  const node = (tag, props = {}, ...kids) => Object.assign(makeStubEl(), { tag, ...props, children: kids });
  const prevMatchMedia = globalThis.matchMedia;
  const prevLocalStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.document = {
    body: makeStubEl(),
    getElementById: () => null,
    createElementNS: (ns, tag) => Object.assign(makeStubEl(), { namespaceURI: ns, tag })
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.getComputedStyle = () => ({ borderTopLeftRadius: '80px' });
  globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);

  try {
    const workerSrc = fs.readFileSync(path.resolve(__dirname, '../web/ububall-cpu-worker.js'), 'utf8');
    let spawnedTournamentWorkers = 0, terminatedTournamentWorkers = 0;
    const makeTournamentWorker = () => {
      spawnedTournamentWorkers++;
      const handle = {
        terminated: false,
        postMessage(msg) { void workerSelf.onmessage({ data: msg }); },
        terminate() {
          if (!this.terminated) {
            this.terminated = true;
            terminatedTournamentWorkers++;
          }
        }
      };
      const workerSelf = {
        postMessage(reply) { queueMicrotask(() => { if (!handle.terminated) handle.onmessage?.({ data: reply }); }); }
      };
      vm.runInNewContext(workerSrc, {
        self: workerSelf,
        importScripts() {},
        ububallPhysics: P,
        ububallMatch,
        ububallSim,
        ububallReplay,
        ububallCPU: {
          ...ububallCPU,
          async planAsync(st, tm, cfg) {
            return ububallCPU.planAsync(st, tm, { ...cfg, candidates: 3, counterBudget: 0, lookaheadTop: 0 });
          }
        },
        async fetch() { return { ok: false, async arrayBuffer() { return null; } }; }
      });
      return handle;
    };

    const ui = ububallTournamentUi.create({
      $,
      node,
      gameUi: { icon: () => makeStubEl(), onEscape() {}, dropdown() {}, confirm: async () => true, ask: async () => null },
      T: ububallTournament,
      store: memStore,
      R: ububallReplay,
      ubu,
      Rules: ububallRules,
      makeWorker: makeTournamentWorker,
      maxWorkers: 2,
      hooks: {
        sprite: () => makeStubEl(),
        teamSize: () => 1,
        teamSizeChanged() {},
        custom: () => true,
        levels: () => [{ value: 'easy', label: 'Easy' }],
        rules: () => base1v1,
        sources: async () => [],
        showBracket() {},
        openSetup() {},
        startMatch() {},
        dropMatch() {},
        watchLive() {},
        watch() {}
      }
    });

    const deterministicCpu = await Promise.all(Array.from({ length: 8 }, async (_, i) => [ubu.toCode(await ubu.fromText(`t-cpu-c-${i}`))]));
    const t = ububallTournament.create({
      size: 8,
      rules: base1v1,
      entries: [],
      brain: 'easy',
      brawn: 'random',
      mode: 'real',
      seed: 0x424242,
      cpu: deterministicCpu
    });
    await memStore.add(t);
    await ui.show(t);

    // Advance all 3 rounds (4 QF -> 2 SF -> 1 Final = 7 matches) using only the 2 pooled workers!
    for (let round = 0; round < 3; round++) {
      const playRoundBtn = [0, 1, 2, 3].map(i => $('t-act-' + i)).find(el => !el.hidden && el.ariaLabel === 'Play the round');
      assert.ok(playRoundBtn, `expected 'Play the round' button on round ${round}`);
      await playRoundBtn.onclick();
      const deadline = Date.now() + 8000;
      while (ububallTournament.currentRound(ui.active()) === round && ui.active().champion === null) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for round ${round}`);
        await new Promise(r => setTimeout(r, 10));
      }
    }

    assert.notEqual(ui.active().champion, null, 'all 7 Real-mode matches finished to a champion');
    assert.equal(savedReplays.size, 7, 'every Real-mode match recorded a valid .ububall replay');
    assert.equal(spawnedTournamentWorkers, 2, 'single warm 2-worker pair reused across all 7 matches');
    assert.equal(terminatedTournamentWorkers, spawnedTournamentWorkers, 'all tournament workers released cleanly when idle');

    // Verify match 0-0 matches single-thread ububallSim.play bit-for-bit.
    const m00Setup = ububallTournament.matchSetup(t, { round: 0, index: 0 });
    const ref00 = ububallSim.play({
      rules: m00Setup.rules,
      teams: m00Setup.teams,
      cpu: [
        { level: 'easy', candidates: 3, counterBudget: 0, lookaheadTop: 0 },
        { level: 'easy', candidates: 3, counterBudget: 0, lookaheadTop: 0 }
      ],
      seed: m00Setup.seed,
      record: { names: m00Setup.names }
    });
    assert.deepEqual(ui.active().rounds[0][0].result.scores, ref00.scores);
    assert.equal(ui.active().rounds[0][0].result.winner, ref00.winner);
    const stored00 = await ububallReplay.read((await memStore.replay(ui.active().rounds[0][0].result.replay)).file);
    const ref00Parsed = await ububallReplay.read(await ububallReplay.write(ref00.replay));
    assert.deepEqual({ ...stored00, recorded: null }, { ...ref00Parsed, recorded: null });
    ui.leave();
  } finally {
    globalThis.matchMedia = prevMatchMedia;
    globalThis.localStorage = prevLocalStorage;
    globalThis.document = prevDocument;
    globalThis.ResizeObserver = prevResizeObserver;
    globalThis.getComputedStyle = prevComputedStyle;
    globalThis.requestAnimationFrame = prevRAF;
  }
});

test('watched tournament CPU matches and all-CPU board matches run on the regular Match loop with bit-exact ububallSim parity', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const ubu = require('../shared/ubu.js');
  const ububallCPU = require('../shared/ububall-cpu.js');
  const ububallSim = require('../shared/ububall-sim.js');
  const ububallReplay = require('../shared/ububall-replay.js');
  const ububallTournament = require('../shared/ububall-tournament.js');
  const ububallTournamentUi = require('../web/ububall-tournament-ui.js');
  const ububallBoard = require('../web/ububall-board.js');
  const createCPUClient = require('../web/ububall-cpu-client.js');

  function makeStubEl() {
    return {
      dataset: {},
      style: { setProperty() {} },
      classList: { add() {}, remove() {}, toggle() {} },
      clientWidth: 800,
      clientHeight: 480,
      offsetLeft: 0,
      offsetTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      children: [],
      replaceChildren(...nodes) { this.children = nodes; },
      append(...nodes) { this.children.push(...nodes); },
      setAttribute() {},
      removeAttribute() {},
      toggleAttribute() {},
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ width: 800, height: 480 }),
      showModal() { this.open = true; },
      close() { this.open = false; },
      hidePopover() {}
    };
  }
  function findButton(root, label) {
    if (!root || typeof root !== 'object') return null;
    if (root.tag === 'button' && root.textContent === label) return root;
    for (const child of root.children || []) {
      const hit = findButton(child, label);
      if (hit) return hit;
    }
    return null;
  }

  const prevMatchMedia = globalThis.matchMedia;
  const prevLocalStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const bodyEl = makeStubEl();
  globalThis.document = {
    body: bodyEl,
    getElementById: id => bodyEl.children.find(c => c.id === id) || null,
    createElementNS: (ns, tag) => Object.assign(makeStubEl(), { namespaceURI: ns, tag })
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.getComputedStyle = () => ({ borderTopLeftRadius: '80px' });
  globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);

  let ui = null, rinkClient = null;
  try {
    // Part A: New match setup board allows assigning all slots on both sides to CPU for exhibition spectating.
    const boardEls = new Map();
    const board$ = id => { if (!boardEls.has(id)) boardEls.set(id, makeStubEl()); return boardEls.get(id); };
    const node = (tag, props = {}, ...kids) => Object.assign(makeStubEl(), { tag, ...props, children: kids });
    const dummyModel = ubu.decode(ubu.randomDNA());
    const board = ububallBoard.create({
      $: board$,
      node,
      gameUi: { icon: () => makeStubEl(), onEscape() {}, dropdown() {} },
      Rules: ububallRules,
      hooks: {
        mode: () => 'standard',
        custom: () => false,
        sprite: () => makeStubEl(),
        entry: () => ({ model: dummyModel }),
        cpuEntry: () => ({ model: dummyModel }),
        teamKeys: () => [makeStubEl()],
        mateEntry: () => null,
        canAdd: () => true,
        roomRules() {},
        roomSide() {},
        roomRemove() {},
        levels: () => [{ value: 'medium', label: 'Medium' }],
        brawns: () => [{ value: 'random', label: 'Random' }],
        brawnChanged() {},
        pick() {},
        humanChanged() {},
        friendChanged() {},
        changed() {}
      }
    });
    for (const slot of [0, 1, 2]) board.assign(slot, 'cpu');
    assert.deepEqual(board.counts(), [3, 3]);
    assert.equal(board.humans(0).length, 0);
    assert.equal(board.humans(1).length, 0);
    assert.equal(board.homeSide(), 0, 'all-CPU exhibition match keeps Saffron on the left');

    const exhibitionPlayers = ububallPlayback.boardPlayers({ places: [[], []], levels: ['medium', 'hard'], names: null });
    const exhibitionState = { players: exhibitionPlayers };
    assert.equal(ububallPlayback.isCpuSpectateState(exhibitionState), true);
    assert.equal(ububallPlayback.teamLabel(exhibitionState, 0), 'Saffron');
    assert.equal(ububallPlayback.teamLabel(exhibitionState, 1), 'Amethyst');
    assert.equal(ububallPlayback.teamLabel({ players: ububallPlayback.cpuMatchPlayers(0) }, 0), 'You');
    assert.equal(ububallPlayback.teamLabel({ players: ububallPlayback.cpuMatchPlayers(0) }, 1), 'CPU');

    // Part B: Tournament Watch routes directly onto hooks.startMatch(..., { watched: true }), never watchLive,
    // soft-stopping any background Real-mode worker job, matching ububallSim.play bit-for-bit on the live Match loop,
    // and resuming background simming if the user steps back to the bracket early.
    const rules = ububallRules.builtIn('standard');
    const base1v1 = ububallMatch.checkRules({
      ...rules,
      settings: {
        ...rules.settings,
        roster: { left: { count: 1, formation: null }, right: { count: 1, formation: null } },
        victory: { ...rules.settings.victory, goals: 1, tiebreak: 'sudden-death' }
      }
    });
    const savedTournaments = new Map();
    const savedReplays = new Map();
    let nextReplayId = 1;
    const memStore = {
      all: async () => [...savedTournaments.values()],
      get: async id => structuredClone(savedTournaments.get(id) || null),
      add: async t => { t.id = 1; savedTournaments.set(1, structuredClone(t)); return 1; },
      put: async t => { savedTournaments.set(t.id, structuredClone(t)); },
      remove: async id => { savedTournaments.delete(id); },
      addReplay: async (tid, file) => { const id = nextReplayId++; savedReplays.set(id, { tournament: tid, file }); return id; },
      replay: async id => savedReplays.get(id)
    };

    const workerSrc = fs.readFileSync(path.resolve(__dirname, '../web/ububall-cpu-worker.js'), 'utf8');
    const makeFastWorker = () => {
      const handle = {
        terminated: false,
        postMessage(msg) { void workerSelf.onmessage({ data: msg }); },
        terminate() { this.terminated = true; }
      };
      const workerSelf = {
        postMessage(reply) { queueMicrotask(() => { if (!handle.terminated) handle.onmessage?.({ data: reply }); }); }
      };
      vm.runInNewContext(workerSrc, {
        self: workerSelf,
        importScripts() {},
        ububallPhysics: P,
        ububallMatch,
        ububallSim,
        ububallReplay,
        ububallCPU: {
          ...ububallCPU,
          async planAsync(st, tm, cfg) {
            return ububallCPU.planAsync(st, tm, { ...cfg, candidates: 8, counterBudget: 0, lookaheadTop: 0 });
          }
        },
        async fetch() { return { ok: false, async arrayBuffer() { return null; } }; }
      });
      return handle;
    };

    const els = new Map();
    const $ = id => { if (!els.has(id)) els.set(id, makeStubEl()); return els.get(id); };
    const startedMatches = [], droppedMatches = [];
    let watchLiveCalls = 0;
    ui = ububallTournamentUi.create({
      $,
      node,
      gameUi: { icon: () => makeStubEl(), onEscape() {}, dropdown(_btn, _pop, opts) { _btn._preparePop = opts?.prepare; }, confirm: async () => true, ask: async () => null },
      T: ububallTournament,
      store: memStore,
      R: ububallReplay,
      ubu,
      Rules: ububallRules,
      makeWorker: makeFastWorker,
      maxWorkers: 2,
      hooks: {
        sprite: () => makeStubEl(),
        teamSize: () => 1,
        teamSizeChanged() {},
        custom: () => true,
        levels: () => [{ value: 'medium', label: 'Medium' }],
        rules: () => base1v1,
        sources: async () => [],
        showBracket() {},
        openSetup() {},
        startMatch(tObj, at, setup, opts) { startedMatches.push({ t: tObj, at, setup, opts }); },
        dropMatch(_tObj, at) { droppedMatches.push(`${at.round}-${at.index}`); },
        watchLive() { watchLiveCalls++; },
        watch() {}
      }
    });

    const deterministicCpu = await Promise.all(Array.from({ length: 8 }, async (_, i) => [ubu.toCode(await ubu.fromText(`t-cpu-c-${i}`))]));
    const t = ububallTournament.create({
      size: 8,
      rules: base1v1,
      entries: [],
      brain: 'medium',
      brawn: 'random',
      mode: 'real',
      seed: 0x424242,
      cpu: deterministicCpu
    });
    await memStore.add(t);
    await ui.show(t);

    // Open team 0's popover and tap Watch on its Round 0 match before pressing 'Play the round'.
    const tree = $('tournament-bracket').children[0];
    const teamNode = tree.children.find(c => c.tag === 'button' && typeof c._preparePop === 'function');
    assert.ok(teamNode, 'expected bracket team button');
    teamNode._preparePop();
    const pop = globalThis.document.body.children[0];
    const watchBtn = findButton(pop, 'Watch');
    assert.ok(watchBtn, 'expected Watch button on undecided CPU tournament match');
    watchBtn.onclick();

    assert.equal(watchLiveCalls, 0, 'Watch no longer opens Replay Theater watchLive');
    assert.equal(startedMatches.length, 1, 'Watch launches the regular Match loop via hooks.startMatch');
    const watched = startedMatches[0];
    assert.equal(watched.opts?.watched, true);

    // Drive that watched match turn-by-turn through the regular Match loop's createCpuTurnPlanner
    // (prepareCPU + preplanNextTurn) using the tournament match's deterministic seed, and compare to ububallSim.play.
    rinkClient = createCPUClient(makeFastWorker);
    const entries = watched.setup.teams.flat().map((u, i) => {
      const model = ubu.decode(ubu.fromCode(u.dna));
      return {
        model,
        dna: u.dna,
        key: `t-${i}`,
        equippedSuper: P.SUPERS[u.super ?? (model.supers[0] % 8)]
      };
    });
    const skaters = entries.map(e => ({
      stats: e.model.stats,
      supers: e.model.supers,
      rating: e.model.rating,
      superId: e.equippedSuper.id,
      personality: e.model.personality
    }));
    const bodies = ububallMatch.kickoffBodies(P, watched.setup.rules, skaters, null);
    skaters.forEach((s, i) => { bodies[i].personality = s.personality; });

    const matchState = {
      P,
      ububallMatch,
      ububallCPU,
      cpuClient: rinkClient,
      cpuLevel: watched.setup.cpu[0],
      cpuMatchSeed: watched.setup.seed,
      cpuGeneration: 0,
      cpuDone: false,
      cpuReady: Promise.resolve(),
      phase: 'plan',
      turn: 1,
      roundTurns: 0,
      matchTicks: 0,
      matchOvertime: null,
      scores: [0, 0],
      fouls: ububallMatch.newFouls(),
      play: ububallMatch.newPlay(null, 2),
      simBodies: bodies,
      stats: skaters.map(s => s.stats),
      fieldView: { rules: watched.setup.rules, entries },
      plans: [
        { angle: 0, power: 0, spin: 0, superArm: false, guard: false },
        { angle: 0, power: 0, spin: 0, superArm: false, guard: false }
      ],
      recording: ububallReplay.create({
        rules: watched.setup.rules,
        names: watched.setup.names,
        ubus: entries.map(e => ({ dna: e.dna, super: e.equippedSuper.id }))
      })
    };
    ububallPlayback.setPlayers(
      matchState,
      [
        { id: 'cpu0', kind: 'cpu', team: 0, level: watched.setup.cpu[0], name: watched.setup.names[0] },
        { id: 'cpu1', kind: 'cpu', team: 1, level: watched.setup.cpu[1], name: watched.setup.names[1] }
      ],
      1,
      2
    );
    assert.equal(ububallPlayback.isCpuSpectateState(matchState), true);
    const planner = ububallPlayback.createCpuTurnPlanner({
      state: matchState,
      P,
      ububallMatch,
      ububallCPU,
      saveActiveMatch() {}
    });

    planner.prepareCPU();
    let playedTurns = 0, winner = null;
    while (playedTurns < 60) {
      await matchState.cpuReady;
      const locked = ububallMatch.validatePlans(matchState.plans, 2);
      matchState.phase = 'play';
      planner.preplanNextTurn(locked);
      const turnEntry = ububallReplay.addTurn(matchState.recording, {
        turn: matchState.turn,
        scores: matchState.scores,
        fouls: matchState.fouls,
        bodies: matchState.simBodies,
        plans: locked,
        clock: matchState.matchTicks,
        overtime: matchState.matchOvertime
      });
      const resolved = ububallMatch.resolveTurn(P, {
        version: ububallMatch.VERSION,
        rules: matchState.fieldView.rules,
        bodies: matchState.simBodies,
        stats: matchState.stats,
        scores: matchState.scores,
        turn: matchState.turn,
        roundTurns: matchState.roundTurns,
        fouls: matchState.fouls,
        clock: matchState.matchTicks,
        overtime: matchState.matchOvertime,
        play: matchState.play
      }, locked, { effects: false });
      const r = resolved.replay;
      playedTurns++;
      Object.assign(turnEntry, {
        plans: r.plans.map(pl => ({ angle: pl.angle, power: pl.power, spin: pl.spin || 0, superArm: Boolean(pl.superArm), guard: Boolean(pl.guard) })),
        ticks: r.ticks,
        cards: [...(resolved.state.fouls.cards || [])],
        saves: r.saves.map(sv => ({ tick: sv.tick, index: sv.index, own: sv.own, iron: Boolean(sv.iron) })),
        stops: r.stops.map(st => ({ ...st })),
        goal: r.goal === null ? null : { team: r.goal, label: r.label, scorer: r.label === 'OWN GOAL' ? null : r.scorer, assist: r.assist }
      });
      matchState.scores = resolved.state.scores;
      matchState.fouls = resolved.state.fouls;
      matchState.play = resolved.state.play;
      matchState.roundTurns = resolved.state.roundTurns;
      matchState.matchTicks = resolved.state.clock;
      matchState.matchOvertime = resolved.state.overtime;
      if (resolved.state.phase === 'over') {
        winner = resolved.state.winner;
        matchState.recording.final = { scores: [...matchState.scores], winner };
        matchState.phase = 'over';
        break;
      }
      if (resolved.state.phase === 'goal') {
        matchState.simBodies = ububallMatch.kickoffBodies(P, matchState.fieldView.rules, skaters, resolved.state.bodies);
        skaters.forEach((s, i) => { matchState.simBodies[i].personality = s.personality; });
      } else {
        matchState.simBodies = resolved.state.bodies;
      }
      matchState.turn = resolved.state.turn;
      matchState.phase = 'plan';
      planner.prepareCPU();
    }
    rinkClient.dispose();

    const refSim = ububallSim.play({
      rules: watched.setup.rules,
      teams: watched.setup.teams,
      cpu: [
        { level: 'medium', candidates: 8, counterBudget: 0, lookaheadTop: 0 },
        { level: 'medium', candidates: 8, counterBudget: 0, lookaheadTop: 0 }
      ],
      seed: watched.setup.seed,
      record: { names: watched.setup.names }
    });
    assert.deepEqual(matchState.scores, refSim.scores, 'live Match loop CPU watch produces identical score to ububallSim');
    assert.equal(winner, refSim.winner, 'live Match loop CPU watch produces identical winner to ububallSim');
    assert.equal(playedTurns, refSim.turns, 'live Match loop CPU watch plays exact same turn count as ububallSim');
    const liveParsed = await ububallReplay.read(await ububallReplay.write(matchState.recording));
    const simParsed = await ububallReplay.read(await ububallReplay.write(refSim.replay));
    assert.deepEqual({ ...liveParsed, recorded: null }, { ...simParsed, recorded: null }, 'watched match replay matches ububallSim replay turn-for-turn');

    // Record the watched match back into the tournament and verify `how: 'watched'` + stored replay.
    await ui.matchEnded(t.id, watched.at, { scores: matchState.scores, winner }, matchState.recording, 'watched');
    const recordedMatch = ui.active().rounds[watched.at.round][watched.at.index];
    assert.equal(recordedMatch.result.how, 'watched');
    assert.ok(recordedMatch.result.replay != null);

    // Also verify tapping Sim it on another watched match drops the paused rink match and finishes it cleanly.
    const otherAt = ububallTournament.pending(ui.active())[0];
    await ui.simIt(otherAt);
    assert.equal(droppedMatches.includes(`${otherAt.round}-${otherAt.index}`), true);
    const deadline = Date.now() + 15000;
    while (!ui.active().rounds[otherAt.round][otherAt.index].result) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for simIt background match');
      await new Promise(r => setTimeout(r, 10));
    }
    assert.ok(ui.active().rounds[otherAt.round][otherAt.index].result);
  } finally {
    rinkClient?.dispose();
    ui?.leave();
    globalThis.matchMedia = prevMatchMedia;
    globalThis.localStorage = prevLocalStorage;
    globalThis.document = prevDocument;
    globalThis.ResizeObserver = prevResizeObserver;
    globalThis.getComputedStyle = prevComputedStyle;
    globalThis.requestAnimationFrame = prevRAF;
  }
});
test('Tournament Watch live vs From start: offers both options once background turns resolve and matches ububallSim bit-for-bit on live drop-in', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const ubu = require('../shared/ubu.js');
  const ububallSim = require('../shared/ububall-sim.js');
  const ububallTournament = require('../shared/ububall-tournament.js');
  const ububallTournamentUi = require('../web/ububall-tournament-ui.js');
  const createCPUClient = require('../web/ububall-cpu-client.js');

  const makeStubEl = (tag = 'div') => ({
    tag,
    id: '',
    className: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    open: false,
    clientWidth: 960,
    clientHeight: 600,
    offsetLeft: 0,
    offsetTop: 0,
    scrollLeft: 0,
    scrollTop: 0,
    dataset: {},
    attributes: {},
    children: [],
    parentElement: null,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    toggleAttribute(k, f) {
      const on = f === undefined ? !this.attributes[k] : Boolean(f);
      if (on) this.attributes[k] = ''; else delete this.attributes[k];
    },
    append(...kids) {
      for (const k of kids) {
        if (k && typeof k === 'object') k.parentElement = this;
        this.children.push(k);
      }
    },
    replaceChildren(...kids) {
      this.children = [];
      this.append(...kids);
    },
    showModal() { this.open = true; },
    close() { this.open = false; },
    showPopover() { this._popOpen = true; },
    hidePopover() { this._popOpen = false; },
    matches(sel) { return sel === ':popover-open' ? Boolean(this._popOpen) : false; }
  });
  const node = (tag, props = {}, ...children) => {
    const el = Object.assign(makeStubEl(tag), props);
    el.append(...children);
    return el;
  };
  const findButton = (el, text) => {
    if (!el || typeof el !== 'object') return null;
    if (el.tag === 'button' && el.textContent === text) return el;
    for (const c of el.children || []) {
      const hit = findButton(c, text);
      if (hit) return hit;
    }
    return null;
  };
  const collectTexts = (el, tag, out = []) => {
    if (!el || typeof el !== 'object') return out;
    if (el.tag === tag && el.textContent) out.push(el.textContent);
    for (const c of el.children || []) collectTexts(c, tag, out);
    return out;
  };

  const prevMatchMedia = globalThis.matchMedia;
  const prevLocalStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;

  const storageMap = new Map();
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.localStorage = {
    getItem: k => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: k => storageMap.delete(k)
  };
  const bodyEl = makeStubEl('body');
  globalThis.document = {
    body: bodyEl,
    getElementById: id => bodyEl.children.find(c => c?.id === id) ?? null,
    createElementNS: (_ns, tag) => makeStubEl(tag)
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.getComputedStyle = () => ({ borderTopLeftRadius: '80px' });
  globalThis.requestAnimationFrame = cb => setTimeout(cb, 0);

  let ui = null, rinkClient = null;
  try {
    const rules = ububallRules.builtIn('standard');
    const rules2Goals = ububallMatch.checkRules({
      ...rules,
      settings: {
        ...rules.settings,
        roster: { left: { count: 1, formation: null }, right: { count: 1, formation: null } },
        victory: { ...rules.settings.victory, goals: 2, tiebreak: 'sudden-death' }
      }
    });

    const savedTournaments = new Map();
    const savedReplays = new Map();
    let nextReplayId = 1;
    const memStore = {
      all: async () => [...savedTournaments.values()],
      get: async id => structuredClone(savedTournaments.get(id) || null),
      add: async tObj => { tObj.id = 1; savedTournaments.set(1, structuredClone(tObj)); return 1; },
      put: async tObj => { savedTournaments.set(tObj.id, structuredClone(tObj)); },
      remove: async id => { savedTournaments.delete(id); },
      addReplay: async (tid, file) => { const id = nextReplayId++; savedReplays.set(id, { tournament: tid, file }); return id; },
      replay: async id => savedReplays.get(id)
    };

    // Pace background workers slightly per turn so we can deterministically catch a match mid-stream after >=2 turns.
    const workerSrc = fs.readFileSync(path.resolve(__dirname, '../web/ububall-cpu-worker.js'), 'utf8');
    const makePacedWorker = (delayMs = 0) => {
      const handle = {
        terminated: false,
        postMessage(msg) { void workerSelf.onmessage({ data: msg }); },
        terminate() { this.terminated = true; }
      };
      const workerSelf = {
        postMessage(reply) { queueMicrotask(() => { if (!handle.terminated) handle.onmessage?.({ data: reply }); }); }
      };
      vm.runInNewContext(workerSrc, {
        self: workerSelf,
        importScripts() {},
        ububallPhysics: P,
        ububallMatch,
        ububallSim,
        ububallReplay,
        ububallCPU: {
          ...ububallCPU,
          async planAsync(st, tm, cfg) {
            if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
            return ububallCPU.planAsync(st, tm, { ...cfg, candidates: 8, counterBudget: 0, lookaheadTop: 0 });
          }
        },
        async fetch() { return { ok: false, async arrayBuffer() { return null; } }; }
      });
      return handle;
    };

    const els = new Map();
    const $ = id => { if (!els.has(id)) els.set(id, makeStubEl()); return els.get(id); };
    const startedMatches = [], droppedMatches = [];
    const pausedTurns = new Map();

    ui = ububallTournamentUi.create({
      $,
      node,
      gameUi: {
        icon: () => makeStubEl(),
        onEscape() {},
        dropdown(_btn, popEl, opts) {
          _btn._openPop = () => {
            opts?.prepare?.();
            popEl.showPopover();
          };
        },
        confirm: async () => true,
        ask: async () => null
      },
      T: ububallTournament,
      store: memStore,
      R: ububallReplay,
      ubu,
      Rules: ububallRules,
      makeWorker: () => makePacedWorker(8),
      maxWorkers: 2,
      hooks: {
        sprite: () => makeStubEl(),
        teamSize: () => 1,
        teamSizeChanged() {},
        custom: () => true,
        levels: () => [{ value: 'medium', label: 'Medium' }],
        rules: () => rules2Goals,
        sources: async () => [],
        showBracket() {},
        openSetup() {},
        pausedMatchTurn(_tObj, at) { return pausedTurns.get(`${at.round}-${at.index}`) || 0; },
        startMatch(tObj, at, setup, opts) { startedMatches.push({ t: tObj, at, setup, opts }); },
        dropMatch(_tObj, at) {
          const k = `${at.round}-${at.index}`;
          pausedTurns.delete(k);
          droppedMatches.push(k);
        },
        watchLive() {},
        watch() {}
      }
    });

    // Include 1 human team so Real mode automatically starts simming all CPU-only Round 0 matches in the background.
    const deterministicPool = await Promise.all(Array.from({ length: 8 }, async (_, i) => [ubu.toCode(await ubu.fromText(`t-cpu-c-${i}`))]));
    const humanUbu = deterministicPool[7][0];
    const t = ububallTournament.create({
      size: 8,
      rules: rules2Goals,
      entries: [{ name: 'Ablaze Abacus', control: 'human', team: [{ dna: humanUbu, super: null }] }],
      brain: 'medium',
      brawn: 'random',
      mode: 'real',
      seed: 0x515051,
      cpu: deterministicPool.slice(0, 7)
    });
    await memStore.add(t);
    await ui.show(t);

    // Find a CPU-only pending match in Round 0 and open one of its teams' popovers immediately (at Turn 1, before turns resolve).
    const cpuMatchAt = ububallTournament.pending(ui.active()).find(p => !p.human);
    assert.ok(cpuMatchAt, 'expected CPU-only match in Round 0');
    const cpuTeamIdx = ui.active().rounds[cpuMatchAt.round][cpuMatchAt.index].teams[0];
    const cpuTeamName = ui.active().teams[cpuTeamIdx].name;

    const findTeamBtn = name => {
      const tree = $('tournament-bracket').children[0];
      return tree.children.find(c => c.tag === 'button' && collectTexts(c, 'span').includes(name));
    };

    const teamBtn = findTeamBtn(cpuTeamName);
    assert.ok(teamBtn, 'expected bracket button for CPU team');
    teamBtn._openPop();
    const pop = globalThis.document.getElementById('t-team-pop');
    assert.ok(pop, 'expected team card popover');

    // Wait until the open popover live-refreshes to show both "Watch live" and "From start" (at least 2 turns resolved).
    const waitDeadline = Date.now() + 5000;
    while (!findButton(pop, 'Watch live') || !collectTexts(pop, 'em').some(s => /Turn ([3-9]|[1-9][0-9])/.test(s))) {
      if (Date.now() > waitDeadline) throw new Error('Timed out waiting for background worker turns to populate Watch live / From start');
      if (ui.active().rounds[cpuMatchAt.round][cpuMatchAt.index].result) break;
      await new Promise(r => setTimeout(r, 10));
    }
    const watchLiveBtn = findButton(pop, 'Watch live');
    const fromStartBtn = findButton(pop, 'From start');
    assert.ok(watchLiveBtn, 'expected Watch live button once background turns have resolved');
    assert.ok(fromStartBtn, 'expected From start button alongside Watch live');
    assert.equal(findButton(pop, 'Watch'), null, 'single Watch button is replaced by Watch live + From start');

    watchLiveBtn.onclick();
    assert.equal(startedMatches.length, 1);
    const liveDrop = startedMatches[0];
    assert.equal(liveDrop.opts?.watched, true);
    assert.equal(liveDrop.opts?.fromStart, false);
    assert.ok(liveDrop.opts?.liveReplay?.turns?.length >= 2, 'Watch live forwards in-progress background turns');
    const droppedInAfterTurns = liveDrop.opts.liveReplay.turns.length;

    // Exercise the real `createMatchLifecycleController.newMatch(..., { liveReplay })` codepath and finish on the regular Match loop!
    const makeEntries = teamList => teamList.map((u, idx) => {
      const model = ubu.decode(ubu.fromCode(u.dna));
      return {
        model,
        dna: u.dna,
        key: `live-${idx}`,
        label: 'Tournament ubu',
        equippedSuper: P.SUPERS[u.super ?? (model.supers[0] % 8)]
      };
    });
    rinkClient = createCPUClient(() => makePacedWorker(0));
    const shownScores = [0, 0];
    const matchState = {
      P,
      ubu,
      ububallMatch,
      ububallReplay,
      ububallCPU,
      cpuClient: rinkClient,
      cpuMode: 'standard',
      cpuRules: liveDrop.setup.rules,
      cpuLevel: liveDrop.setup.cpu[0],
      cpuMatchSeed: 0,
      cpuGeneration: 0,
      cpuDone: false,
      cpuReady: Promise.resolve(),
      demo: false,
      hotseat: false,
      shownScores,
      dirtyMeters: new Set(),
      fieldView: { mode: 'standard', rules: liveDrop.setup.rules, entries: [], bodies: [] },
      mixed: {
        players: [
          { id: 'cpu0', kind: 'cpu', team: 0, level: liveDrop.setup.cpu[0], name: liveDrop.setup.names[0] },
          { id: 'cpu1', kind: 'cpu', team: 1, level: liveDrop.setup.cpu[1], name: liveDrop.setup.names[1] }
        ],
        home: []
      },
      tournamentMatch: { id: t.id, at: liveDrop.at, watched: true, recording: null }
    };
    const planner = ububallPlayback.createCpuTurnPlanner({
      state: matchState,
      P,
      ububallMatch,
      ububallCPU,
      saveActiveMatch() {}
    });
    const lifecycle = ububallPlayback.createMatchLifecycleController({
      state: matchState,
      P,
      ubu,
      ububallMatch,
      ububallReplay,
      clearReplayViewer() {},
      endGoalReplay() {},
      classicMode: () => false,
      showMode() {},
      fitRoster: list => list,
      starterEntries: () => [],
      stopFanfare() {},
      gameAudio: () => null,
      normalStats: () => ({}),
      showTeamLabels() {},
      buildTeam() {},
      clearEffects() {},
      closeSummary() {},
      syncViewBodies(sim) { matchState.fieldView.bodies = sim.map(b => ({ ...b })); },
      dirtyPrediction() {},
      idlePlan: () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false }),
      startPlanClock() {},
      cancelAutoIdleTurn() {},
      cancelAutoCpuTurn() {},
      cancelPreplan: () => planner.cancelPreplan(),
      scheduleTeammatePreplan: delay => planner.scheduleTeammatePreplan(delay),
      scheduleAutoCpuTurn() {},
      cancelScheduledSave() {},
      resetPlans() {
        const L = ububallMatch.rosterLayout(matchState.fieldView.rules);
        matchState.plans = Array.from({ length: L.skaters }, () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false }));
        planner.prepareCPU();
      },
      sync() {},
      say() {},
      draw() {}
    });

    lifecycle.newMatch(false, makeEntries(liveDrop.setup.teams[0]), {
      opponents: makeEntries(liveDrop.setup.teams[1]),
      rules: liveDrop.setup.rules,
      side: 0,
      seed: liveDrop.setup.seed,
      liveReplay: liveDrop.opts.liveReplay
    });

    assert.equal(matchState.recording.turns.length, droppedInAfterTurns, 'prior background turns are preserved in state.recording');
    assert.equal(matchState.turn, droppedInAfterTurns + 1, 'live drop-in starts at the exact next turn after resolved background turns');
    assert.deepEqual(shownScores, matchState.scores, 'shownScores syncs cleanly without false goal pop');

    const skaters = matchState.fieldView.entries.map(e => ({
      stats: e.model.stats,
      supers: e.model.supers,
      rating: e.model.rating,
      superId: e.equippedSuper.id,
      personality: e.model.personality
    }));

    let winner = null, liveTurnsPlayed = 0;
    while (liveTurnsPlayed < 120) {
      await matchState.cpuReady;
      const locked = ububallMatch.validatePlans(matchState.plans, 2);
      matchState.phase = 'play';
      planner.preplanNextTurn(locked);
      const turnEntry = ububallReplay.addTurn(matchState.recording, {
        turn: matchState.turn,
        scores: matchState.scores,
        fouls: matchState.fouls,
        bodies: matchState.simBodies,
        plans: locked,
        clock: matchState.matchTicks,
        overtime: matchState.matchOvertime
      });
      const resolved = ububallMatch.resolveTurn(P, {
        version: ububallMatch.VERSION,
        rules: matchState.fieldView.rules,
        bodies: matchState.simBodies,
        stats: matchState.stats,
        scores: matchState.scores,
        turn: matchState.turn,
        roundTurns: matchState.roundTurns,
        fouls: matchState.fouls,
        clock: matchState.matchTicks,
        overtime: matchState.matchOvertime,
        play: matchState.play,
        tally: matchState.tally
      }, locked, { effects: false });
      const r = resolved.replay;
      liveTurnsPlayed++;
      Object.assign(turnEntry, {
        plans: r.plans.map(pl => ({ angle: pl.angle, power: pl.power, spin: pl.spin || 0, superArm: Boolean(pl.superArm), guard: Boolean(pl.guard) })),
        ticks: r.ticks,
        cards: [...(resolved.state.fouls.cards || [])],
        saves: r.saves.map(sv => ({ tick: sv.tick, index: sv.index, own: sv.own, iron: Boolean(sv.iron) })),
        stops: r.stops.map(st => ({ ...st })),
        goal: r.goal === null ? null : { team: r.goal, label: r.label, scorer: r.label === 'OWN GOAL' ? null : r.scorer, assist: r.assist }
      });
      matchState.scores = resolved.state.scores;
      matchState.fouls = resolved.state.fouls;
      matchState.play = resolved.state.play;
      matchState.tally = resolved.state.tally;
      matchState.roundTurns = resolved.state.roundTurns;
      matchState.matchTicks = resolved.state.clock;
      matchState.matchOvertime = resolved.state.overtime;
      if (resolved.state.phase === 'over') {
        winner = resolved.state.winner;
        matchState.recording.final = { scores: [...matchState.scores], winner };
        matchState.phase = 'over';
        break;
      }
      if (resolved.state.phase === 'goal') {
        matchState.simBodies = ububallMatch.kickoffBodies(P, matchState.fieldView.rules, skaters, resolved.state.bodies);
        skaters.forEach((s, i) => { matchState.simBodies[i].personality = s.personality; });
      } else {
        matchState.simBodies = resolved.state.bodies;
      }
      matchState.turn = resolved.state.turn;
      matchState.phase = 'plan';
      planner.prepareCPU();
    }

    const refSim = ububallSim.play({
      rules: liveDrop.setup.rules,
      teams: liveDrop.setup.teams,
      cpu: [
        { level: 'medium', candidates: 8, counterBudget: 0, lookaheadTop: 0 },
        { level: 'medium', candidates: 8, counterBudget: 0, lookaheadTop: 0 }
      ],
      seed: liveDrop.setup.seed,
      record: { names: liveDrop.setup.names }
    });

    assert.ok(liveTurnsPlayed >= 1, 'played remaining turns live on the Match loop');
    assert.equal(droppedInAfterTurns + liveTurnsPlayed, refSim.turns, 'pre-drop-in turns + live turns equals exact total turns');
    assert.deepEqual(matchState.scores, refSim.scores, 'Watch live produces identical final scores to full headless sim');
    assert.equal(winner, refSim.winner, 'Watch live produces identical winner to full headless sim');
    assert.equal(
      matchState.tally.goals[0] + matchState.tally.goals[1],
      matchState.recording.turns.filter(tr => tr.goal && tr.goal.scorer !== null).length,
      'state.tally includes both pre-drop-in and post-drop-in goals'
    );
    const liveFile = await ububallReplay.write(matchState.recording);
    const liveParsed = await ububallReplay.read(liveFile);
    const simParsed = await ububallReplay.read(await ububallReplay.write(refSim.replay));
    assert.deepEqual({ ...liveParsed, recorded: null }, { ...simParsed, recorded: null }, 'Watch live saves a complete Turn-1-to-end replay identical to ububallSim');

    // Boundary check: if liveReplay already contains the match-ending turn as its last turn, newMatch stops
    // right before that final turn and pre-loads its plans so the viewer watches the winning goal play out live.
    lifecycle.newMatch(false, makeEntries(liveDrop.setup.teams[0]), {
      opponents: makeEntries(liveDrop.setup.teams[1]),
      rules: liveDrop.setup.rules,
      side: 0,
      seed: liveDrop.setup.seed,
      liveReplay: refSim.replay
    });
    assert.equal(matchState.turn, refSim.turns, 'stops at the final winning turn pre-launch');
    assert.equal(matchState.recording.turns.length, refSim.turns - 1, 'keeps turns 1..N-1 in recording');
    assert.equal(matchState.cpuDone, true, 'final turn plans are pre-loaded without re-searching');
    assert.deepEqual(matchState.plans, refSim.replay.turns.at(-1).plans, 'pre-loaded plans match final turn plans');

    // Verify "From start" on a paused/in-progress match drops the paused state and starts fresh at Turn 1 (0-0).
    pausedTurns.set(`${cpuMatchAt.round}-${cpuMatchAt.index}`, 4);
    const teamBtnAgain = findTeamBtn(cpuTeamName);
    teamBtnAgain._openPop();
    const fromStartAgain = findButton(pop, 'From start');
    assert.ok(fromStartAgain, 'paused match at Turn 4 also offers Watch live and From start');
    fromStartAgain.onclick();
    const startDrop = startedMatches.at(-1);
    assert.equal(startDrop.opts?.watched, true);
    assert.equal(startDrop.opts?.fromStart, true);
    assert.equal(startDrop.opts?.liveReplay, null);
    assert.equal(droppedMatches.includes(`${cpuMatchAt.round}-${cpuMatchAt.index}`), true, 'From start drops paused match first');

    lifecycle.newMatch(false, makeEntries(startDrop.setup.teams[0]), {
      opponents: makeEntries(startDrop.setup.teams[1]),
      rules: startDrop.setup.rules,
      side: 0,
      seed: startDrop.setup.seed,
      liveReplay: startDrop.opts.liveReplay
    });
    assert.equal(matchState.turn, 1, 'From start begins at Turn 1');
    assert.deepEqual(matchState.scores, [0, 0], 'From start begins at 0-0');
    assert.equal(matchState.recording.turns.length, 0, 'From start begins with empty recording turns');

  } finally {
    rinkClient?.dispose();
    ui?.leave();
    globalThis.matchMedia = prevMatchMedia;
    globalThis.localStorage = prevLocalStorage;
    globalThis.document = prevDocument;
    globalThis.ResizeObserver = prevResizeObserver;
    globalThis.getComputedStyle = prevComputedStyle;
    globalThis.requestAnimationFrame = prevRAF;
  }
});
