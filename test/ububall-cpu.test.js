'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../shared/ububall-cpu.js');
const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const S = require('../scripts/cpu-simulation.cjs');
const createClient = require('../web/ububall-cpu-client.js');

test('CPU presets are reproducible and bounded, and missing Ballistic weights fall back to God', () => {
  assert.deepEqual(Object.keys(C.LEVELS), ['easy', 'medium', 'hard', 'insane', 'god', 'ballistic']);

  const state = S.initialState(4), before = structuredClone(state);
  const first = C.plan(state, 1, { level: 'easy', seed: 4 });
  const second = C.plan(state, 1, { level: 'easy', seed: 4 });
  assert.deepEqual(first.plans, second.plans);
  assert.deepEqual(state, before);
  assert.equal(first.diagnostics.candidates, C.LEVELS.easy.candidates);
  assert.ok(first.diagnostics.simulations >= 1 && first.diagnostics.simulations <= C.LEVELS.easy.candidates * 2);
  assert.ok(state.bodies.slice(0, 6).every(b => Number.isFinite(b.meter)));
  M.validatePlans(first.plans);

  for (const level of ['medium', 'hard', 'insane', 'god']) {
    const a = C.plan(state, 1, { level, seed: 12, candidates: 4, counterBudget: 0, lookaheadTop: 0 });
    const b = C.plan(state, 1, { level, seed: 12, candidates: 4, counterBudget: 0, lookaheadTop: 0 });
    assert.deepEqual(a.plans, b.plans, `${level} deterministic`);
    assert.equal(a.diagnostics.candidates, 4);
    M.validatePlans(a.plans);
    if (level === 'god') {
      const fallback = C.plan(state, 1, { level: 'ballistic', seed: 12, candidates: 4, counterBudget: 0, lookaheadTop: 0 });
      assert.deepEqual(fallback.plans, a.plans);
      assert.equal(fallback.diagnostics.level, 'god');
      assert.equal(fallback.diagnostics.score, a.diagnostics.score);
    }
  }
  assert.deepEqual(state, before);

  assert.throws(() => C.plan(state, 1, { candidates: Infinity }));
  assert.throws(() => C.plan(state, 1, { opponents: 6 }));
  assert.throws(() => C.plan(state, 1, { level: 'impossible' }));
  assert.throws(() => C.plan(state, 1, { level: 'ballistic', nn: false }), /hybrid neural search/);
});

test('search ignores private arming flags and handles either team and stunned players', () => {
  const state = S.initialState(9);
  state.bodies[1].stunned = true;
  const first = C.plan(state, 0, { level: 'easy' });
  for (const b of state.bodies.slice(3, 6)) b.superArm = true;
  const second = C.plan(state, 0, { level: 'easy' });
  assert.deepEqual(first.plans, second.plans);
  assert.equal(first.plans[1].power, 0);
  assert.equal(first.plans[1].superArm, false);
});

test('a central blocker reverses the spin choice when the shooting direction flips', () => {
  for (const y of [295, 300, 305]) {
    const obstacle = { x: 500, y, radius: 25 };
    const left = C.segmentBlocked(240, 300, 760, 300, [obstacle], 0);
    const right = C.segmentBlocked(760, 300, 240, 300, [obstacle], 0);
    assert.equal(left.side, -right.side);
  }
});

test('keepers anticipate an aligned point-blank shot from either side without reading a plan', () => {
  for (const team of [0, 1]) {
    const state = S.initialState(17);
    const shooter = state.bodies[team ? 0 : 3], ball = M.ballOf(state.bodies);
    Object.assign(shooter, { x: team ? 240 : 760, y: 300 });
    Object.assign(ball, { x: team ? 285 : 715, y: 300, vx: 0, vy: 0 });
    const [[drive]] = C.buildOpponentResponses(state, team, false, 1);
    assert.equal(drive.power, 1);
    assert.equal(Math.cos(drive.angle), team ? 1 : -1);
  }
});

test('CPU supers are legal and full simulations include guard and meter rules', () => {
  const state = S.initialState(17);
  state.bodies.slice(0, 6).forEach((b, i) => { b.meter = 100; b.equippedSuper = P.SUPERS[i]; });
  const a = C.plan(state, 0, { level: 'easy', candidates: 4 }).plans, b = C.plan(state, 1, { level: 'easy', candidates: 4 }).plans;
  const result = M.resolveTurn(P, state, [...a, ...b]);
  assert.ok(result.state.bodies.every(body => Number.isFinite(body.x) && Number.isFinite(body.y)));
  const classic = S.initialState(17, 'classic');
  assert.ok(C.plan(classic, 1, { level: 'easy', candidates: 4 }).plans.every(p => !p.superArm));
  for (const superType of P.SUPERS) {
    state.bodies.slice(0, 6).forEach(body => { body.equippedSuper = superType; });
    const decision = C.plan(state, 1, { level: 'easy', candidates: 4 });
    assert.doesNotThrow(() => M.resolveTurn(P, state, [C.HOLD, C.HOLD, C.HOLD, ...decision.plans]));
  }
});

test('worker client snapshots public state, soft-cancels stale work without killing warm worker, probes neural weights, recovers from errors, and disposes', async () => {
  const workers = [];
  const client = createClient(() => {
    const worker = { messages: [], postMessage(data) { this.data = data; this.messages.push(data); }, terminate() { this.terminated = true; } };
    workers.push(worker);
    return worker;
  });

  // Snapshot isolation & non-destructive superseding cancellation on the same warm worker
  const state = S.initialState();
  state.bodies[0].superArm = true;
  state.bodies[0].superActive = 'magnet';
  state.bodies[0].superTicks = 400;
  const first = client.plan(state, { level: 'god' });
  const firstId = workers[0].data.id;
  state.bodies[0].x = 999;
  assert.notEqual(workers[0].data.state.bodies[0].x, 999);
  assert.equal(workers[0].data.state.bodies[0].superArm, false);
  assert.equal(workers[0].data.state.bodies[0].superActive, 'magnet');
  assert.equal(workers[0].data.state.bodies[0].superTicks, 400);

  const second = client.plan(state, { level: 'easy' });
  const secondId = workers[0].data.id;
  assert.equal(await first, null);
  assert.equal(workers.length, 1, 'superseding a plan reuses the same warm worker');
  assert.equal(workers[0].terminated, undefined);
  // Stale reply or cancellation acknowledgement from `firstId` is ignored while awaiting `secondId`
  workers[0].onmessage({ data: { id: firstId, cancelled: true } });
  workers[0].onmessage({ data: { id: firstId, result: { plans: ['stale'] } } });

  // Concurrent neural-weight probe during active plan uses a separate temporary worker
  const pulseRules = state.rules;
  const probeOk = client.hasNeuralWeights(pulseRules);
  assert.equal(workers.length, 2);
  assert.deepEqual(workers[1].data, { checkNeuralWeights: true, rules: pulseRules });
  workers[1].onmessage({ data: { hasNeuralWeights: true } });
  assert.equal(await probeOk, true);
  assert.equal(workers[1].terminated, true);
  assert.equal(workers[0].terminated, undefined);

  workers[0].onmessage({ data: { id: secondId, result: { plans: ['current'] } } });
  assert.deepEqual(await second, { plans: ['current'] });
  assert.equal(workers[0].terminated, undefined, 'completed worker stays pooled while idle');

  // Standalone cancel() posts { cancel: id } without terminating the warm worker
  const standalone = client.plan(state, { level: 'hard' });
  const standaloneId = workers[0].data.id;
  client.cancel();
  assert.equal(await standalone, null);
  assert.deepEqual(workers[0].data, { cancel: standaloneId });
  assert.equal(workers[0].terminated, undefined, 'standalone cancel keeps warm worker alive');
  workers[0].onmessage({ data: { id: standaloneId, cancelled: true } });

  // Idle probe error, onerror, onmessageerror, and non-cloneable state recovery
  const probeErr = client.hasNeuralWeights(null);
  assert.equal(workers.length, 2, 'idle warm worker reused for probe after draining');
  assert.deepEqual(workers[0].data, { checkNeuralWeights: true, rules: null });
  workers[0].onerror();
  assert.equal(await probeErr, false);
  assert.equal(workers[0].terminated, true);

  const failed = client.plan(state, {});
  assert.equal(workers.length, 3);
  workers[2].onerror();
  assert.deepEqual(await failed, { error: true });
  assert.equal(workers[2].terminated, true);

  const msgErr = client.plan(state, { level: 'easy' });
  assert.equal(workers.length, 4);
  workers[3].onmessageerror();
  assert.deepEqual(await msgErr, { error: true });
  assert.equal(workers[3].terminated, true);

  const badState = { ...state, uncloneable: () => {} };
  assert.deepEqual(await client.plan(badState, {}), { error: true });

  // releaseIdle() terminates the pooled worker without disabling reuse for later matches
  const pBeforeRelease = client.plan(state, { level: 'easy' });
  const beforeReleaseWorker = workers[workers.length - 1];
  beforeReleaseWorker.onmessage({ data: { result: { plans: [{ i: 0, dx: 0, dy: 0 }] } } });
  await pBeforeRelease;
  client.releaseIdle();
  assert.equal(beforeReleaseWorker.terminated, true);

  const pAfter1 = client.plan(state, { level: 'easy' });
  const reusedWorker = workers[workers.length - 1];
  assert.notEqual(reusedWorker, beforeReleaseWorker);
  reusedWorker.onmessage({ data: { result: { plans: [{ i: 0, dx: 0, dy: 0 }] } } });
  await pAfter1;
  const pAfter2 = client.plan(state, { level: 'easy' });
  assert.equal(workers[workers.length - 1], reusedWorker);
  reusedWorker.onmessage({ data: { result: { plans: [{ i: 0, dx: 0, dy: 0 }] } } });
  await pAfter2;

  // dispose() cancels active work and terminates pooled worker
  const pActive = client.plan(state, { level: 'hard' });
  const lastWorker = workers[workers.length - 1];
  client.dispose();
  assert.equal(await pActive, null);
  assert.equal(lastWorker.terminated, true);

  // planAsync matches synchronous plan bit-for-bit when uncancelled and aborts mid-search on shouldCancel
  const syncRes = C.plan(S.initialState(21), 1, { level: 'hard', seed: 21, candidates: 24 });
  const asyncRes = await C.planAsync(S.initialState(21), 1, { level: 'hard', seed: 21, candidates: 24 });
  assert.deepEqual(asyncRes.plans, syncRes.plans);
  assert.equal(asyncRes.diagnostics.simulations, syncRes.diagnostics.simulations);

  let yields = 0, cancelledFlag = false;
  const aborted = await C.planAsync(
    S.initialState(21),
    1,
    { level: 'god', seed: 21, shouldCancel: () => cancelledFlag },
    async () => { if (++yields >= 1) cancelledFlag = true; }
  );
  assert.equal(aborted.cancelled, true);
  assert.ok(aborted.diagnostics.simulations < syncRes.diagnostics.simulations || yields === 1);
  M.validatePlans(aborted.plans);
});

test('CPU plans legal moves for 1v1, 1v8, 8v1, and 8v8 on both sides, handles penalized lone ubu, and falls back from Ballistic off 3v3', () => {
  const Rules = require('../shared/ububall-rules.js');
  const base = Rules.builtIn('standard');
  const makeRules = (left, right) => M.checkRules({
    ...base,
    settings: { ...base.settings, roster: { left: { count: left, formation: null }, right: { count: right, formation: null } } }
  });
  for (const [n0, n1] of [[1, 1], [1, 8], [8, 1], [8, 8]]) {
    const rules = makeRules(n0, n1);
    const PW = M.physics(P, rules);
    const CW = C.forRules(rules);
    const stats = Array.from({ length: n0 + n1 }, () => ({ ...M.NORMAL_STATS }));
    const bodies = M.kickoff(PW, rules, stats);
    const state = { version: M.VERSION, rules, bodies, stats, scores: [0, 0], turn: 1, roundTurns: 0, fouls: M.newFouls() };
    const p0 = CW.plan(state, 0, { level: 'easy', seed: 7 });
    const p1 = CW.plan(state, 1, { level: 'easy', seed: 11 });
    assert.equal(p0.plans.length, n0, `${n0}v${n1} left plan count`);
    assert.equal(p1.plans.length, n1, `${n0}v${n1} right plan count`);
    M.validatePlans(p0.plans, n0);
    M.validatePlans(p1.plans, n1);
    const res = M.resolveTurn(PW, state, [...p0.plans, ...p1.plans]);
    assert.equal(res.state.bodies.length, n0 + n1 + 1);
    assert.ok(res.state.bodies.every(b => Number.isFinite(b.x) && Number.isFinite(b.y)));
  }

  // Penalized 1-ubu side returns immediate idle plan with 0 simulations; Ballistic falls back to God off 3v3.
  const rules1v8 = makeRules(1, 8);
  const PW = M.physics(P, rules1v8);
  const CW = C.forRules(rules1v8);
  const stats = Array.from({ length: 9 }, () => ({ ...M.NORMAL_STATS }));
  const bodies = M.kickoff(PW, rules1v8, stats);
  bodies[0].carded = true;
  const penState = { version: M.VERSION, rules: rules1v8, bodies, stats, scores: [0, 0], turn: 2, roundTurns: 1, fouls: M.newFouls() };
  const idle = CW.plan(penState, 0, { level: 'hard', seed: 3 });
  assert.equal(idle.plans.length, 1);
  assert.equal(idle.plans[0].power, 0);
  assert.equal(idle.plans[0].guard, false);
  assert.equal(idle.diagnostics.simulations, 0);

  bodies[0].carded = false;
  const fallback = CW.plan(penState, 0, { level: 'ballistic', seed: 3, candidates: 6 });
  assert.equal(fallback.diagnostics.level, 'god');
  assert.equal(fallback.plans.length, 1);
});

test('a CPU sharing a side with people keeps their locked moves', () => {
  const state = S.initialState(5);
  const locked = M.validatePlans([{ angle: 1.25, power: .8, spin: .2, superArm: false, guard: false }], 1)[0];
  const { plans } = C.plan(state, 0, { level: 'easy', seed: 9, fixed: [null, locked, null] });
  assert.equal(JSON.stringify(plans[1]), JSON.stringify(locked));
  assert.equal(plans.length, 3);
});
test('two-worker CPU client plans both sides concurrently with per-team soft-cancel isolation, and ububallSim.playAsync matches play bit-for-bit', async () => {
  const ububallSim = require('../shared/ububall-sim.js');
  const ububallReplay = require('../shared/ububall-replay.js');
  const Rules = require('../shared/ububall-rules.js');
  const ubu = require('../shared/ubu.js');

  const workers = [];
  const client = createClient(() => {
    const worker = {
      messages: [],
      postMessage(data) { this.data = data; this.messages.push(data); },
      terminate() { this.terminated = true; }
    };
    workers.push(worker);
    return worker;
  });

  const state = S.initialState(12);
  // Concurrent Team 0 + Team 1 planning spawns 2 workers and keeps them isolated.
  const pTeam0 = client.plan(state, { level: 'hard' }, 0);
  const pTeam1 = client.plan(state, { level: 'hard' }, 1);
  assert.equal(workers.length, 2, 'second worker lazily spawned for concurrent two-team planning');
  assert.equal(workers[0].data.team, 0);
  assert.equal(workers[1].data.team, 1);
  const id0 = workers[0].data.id, id1 = workers[1].data.id;

  // Per-team soft cancel(0) cancels only Team 0 while Team 1 continues uninterrupted.
  client.cancel(0);
  assert.equal(await pTeam0, null);
  assert.deepEqual(workers[0].data, { cancel: id0 });
  assert.equal(workers[0].terminated, undefined);
  assert.equal(workers[1].terminated, undefined);

  workers[1].onmessage({ data: { id: id1, result: { plans: ['team1-ok'] } } });
  assert.deepEqual(await pTeam1, { plans: ['team1-ok'] });
  workers[0].onmessage({ data: { id: id0, cancelled: true } });

  // Next concurrent turn reuses both warm workers with zero extra spawns.
  const next0 = client.plan(state, { level: 'easy' }, 0);
  const next1 = client.plan(state, { level: 'easy' }, 1);
  assert.equal(workers.length, 2, 'both warm workers reused on subsequent parallel turn');
  workers[0].onmessage({ data: { id: workers[0].data.id, result: { plans: ['t2-0'] } } });
  workers[1].onmessage({ data: { id: workers[1].data.id, result: { plans: ['t2-1'] } } });
  assert.deepEqual(await Promise.all([next0, next1]), [{ plans: ['t2-0'] }, { plans: ['t2-1'] }]);

  client.releaseIdle();
  assert.equal(workers[0].terminated, true);
  assert.equal(workers[1].terminated, true);

  // ububallSim.playAsync runs Team 0 and Team 1 concurrently every turn and matches synchronous play() bit-for-bit.
  const base = Rules.builtIn('standard');
  const fastRules = M.checkRules({
    ...base,
    settings: { ...base.settings, victory: { ...base.settings.victory, goals: 1 } }
  });
  const team0 = Array.from({ length: 3 }, () => ({ dna: ubu.toCode(ubu.randomDNA()), super: null }));
  const team1 = Array.from({ length: 3 }, () => ({ dna: ubu.toCode(ubu.randomDNA()), super: null }));

  const syncMatch = ububallSim.play({
    rules: fastRules,
    teams: [team0, team1],
    cpu: [{ level: 'medium', candidates: 8 }, { level: 'medium', candidates: 8 }],
    seed: 0x2468ace0,
    record: { names: ['Alpha', 'Beta'] }
  });

  let concurrentTurns = 0, inFlight = 0;
  const asyncPlanner = async (st, tm, sd, hist) => {
    inFlight++;
    if (inFlight === 2) concurrentTurns++;
    await new Promise(r => setImmediate(r));
    const res = C.plan(st, tm, { level: 'medium', candidates: 8, seed: sd, ...(hist.length ? { history: hist } : {}) });
    inFlight--;
    return res.plans;
  };
  const asyncMatch = await ububallSim.playAsync({
    rules: fastRules,
    teams: [team0, team1],
    cpu: [asyncPlanner, asyncPlanner],
    seed: 0x2468ace0,
    record: { names: ['Alpha', 'Beta'] }
  });

  assert.equal(concurrentTurns, syncMatch.turns, 'both teams planned concurrently on every turn');
  assert.deepEqual(asyncMatch.scores, syncMatch.scores);
  assert.equal(asyncMatch.winner, syncMatch.winner);
  assert.equal(asyncMatch.turns, syncMatch.turns);
  const syncParsed = await ububallReplay.read(await ububallReplay.write(syncMatch.replay));
  const asyncParsed = await ububallReplay.read(await ububallReplay.write(asyncMatch.replay));
  assert.deepEqual(
    { ...asyncParsed, recorded: null },
    { ...syncParsed, recorded: null },
    'parallel two-worker match produces identical .ububall replay contents'
  );
});
