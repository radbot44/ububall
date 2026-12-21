const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const U = require('../shared/ubu.js');
const R = require('../shared/ububall-replay.js');
const Rules = require('../shared/ububall-rules.js');

function seededRandom(seed = 1) {
  let value = seed >>> 0;
  return () => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Pure deterministic physics/replay move generator (zero dependency on ububall-cpu.js)
// Exercises full [-1, 1] spin, Carve Drive, Spin Strike, guards/Iron Saves, passes, and supers.
function seededPlans(state, seed) {
  const rng = seededRandom(seed);
  const ball = state.bodies[6];
  const plans = new Array(6);
  const imminentGoal = ball.x > 890 || ball.x < 110;
  for (let i = 0; i < 6; i++) {
    const b = state.bodies[i];
    if (b.stunned) {
      plans[i] = { angle: 0, power: 0, spin: 0, superArm: false, guard: false };
      continue;
    }
    const slot = i % 3;
    if (imminentGoal && b.team === 1 && ball.x > 890) {
      plans[i] = { angle: Math.PI, power: 0.4, spin: 0, superArm: false, guard: false };
      continue;
    }
    if (slot === 1 && rng() < 0.28) {
      plans[i] = { angle: 0, power: 0, spin: 0, superArm: false, guard: true };
      continue;
    }
    const tx = slot === 0 ? ball.x : (slot === 1 ? (b.team ? 140 : 860) : ball.x + (rng() - 0.5) * 140);
    const ty = slot === 0 ? ball.y : (slot === 1 ? 300 + (rng() - 0.5) * 120 : 120 + rng() * 360);
    const angle = Math.atan2(ty - b.y, tx - b.x) + (rng() - 0.5) * 0.22;
    const power = 0.45 + rng() * 0.55;
    const spin = Math.max(-1, Math.min(1, (rng() * 2 - 1)));
    plans[i] = { angle, power, spin, superArm: false, guard: false };
  }
  return plans;
}

function setup(seed, mode) {
  const random = seededRandom(seed), bodies = P.kickoff(), stats = [], ubus = [];
  for (const b of bodies.slice(0, 6)) {
    const dna = Uint8Array.from({ length: 128 }, () => Math.floor(random() * 256)), model = U.decode(dna);
    const classic = M.rule(mode, 'classic'), raw = classic ? {} : model.stats;
    stats.push(raw); M.applyStats(P, b, raw, Rules.builtIn(mode));
    const mastery = classic ? null : P.superMastery(model.supers, model.supers[0] % 8);
    b.equippedSuper = classic ? null : { ...P.SUPERS[model.supers[0] % 8], ...mastery };
    b.superBonusTicks = mastery?.bonusTicks || 0;
    b.superBonusRefund = mastery?.bonusRefund || 0;
    // Full meters, so supers are armed and replayed too.
    b.meter = classic ? 0 : 100;
    ubus.push({ dna: U.toCode(dna), super: b.equippedSuper?.id ?? null });
  }
  return { state: { version: M.VERSION, rules: Rules.builtIn(mode), bodies, stats, scores: [0, 0], turn: 1, phase: 'plan', winner: null }, ubus };
}
// Plays CPU turns, recording each as a match does, and returns the replay with each turn's
// end-of-play field as the live loop left it (before the turn's end rules).
function record(seed, mode, turns, each = null) {
  let { state, ubus } = setup(seed, mode);
  const replay = R.create({ rules: Rules.builtIn(mode), names: ['Left', 'Right'], ubus }), ends = [];
  for (let n = 0; n < turns && state.winner === null; n++) {
    if (state.phase === 'goal') {
      const spots = P.kickoff();
      state.bodies.forEach((b, i) => Object.assign(b, { x: spots[i].x, y: spots[i].y, vx: 0, vy: 0, omega: 0 }));
    }
    if (each) each(state, n);
    const moves = seededPlans(state, Math.imul(seed + 1, 2654435761) + n * 97);
    moves.forEach((m, i) => { if (i % 3 === 0 && state.bodies[i].meter >= 100 && !state.bodies[i].stunned) m.superArm = true; });
    // As resolveTurn does, arming comes from the moves alone.
    state.bodies.forEach(b => { if (b.team >= 0) b.superArm = false; });
    // The moves exactly as resolveTurn plays them (it normalises angles again, which can move a launch by a bit).
    const plans = [...M.validatePlans(moves.slice(0, 3)), ...M.validatePlans(moves.slice(3))];
    const entry = R.addTurn(replay, { turn: state.turn, scores: state.scores, fouls: state.fouls || M.newFouls(), bodies: state.bodies, plans });
    const live = structuredClone(state.bodies), play = M.newPlay();
    P.startTurn(live, plans);
    let ticks = 0;
    for (let tick = 1; tick <= M.turnTicks(Rules.builtIn(mode)); tick++) {
      ticks = tick;
      if (M.playTick(P, live, play, {}, null, false).goal !== null || P.settled(live)) break;
    }
    const result = M.resolveTurn(P, state, moves);
    assert.equal(result.replay.ticks, ticks);
    entry.ticks = ticks; ends.push(R.snapshot(live));
    if (result.replay.goal !== null) entry.goal = { team: result.replay.goal, label: result.replay.label, scorer: result.replay.scorer, assist: result.replay.assist };
    entry.cards = [...result.state.fouls.cards];
    entry.saves = result.replay.saves.map(e => ({ tick: e.tick, index: e.index, own: e.own, iron: Boolean(e.iron) }));
    entry.stops = result.replay.stops;
    state = result.state;
  }
  return { replay, ends };
}
function replayTurn(t) {
  const sim = R.restore(t.bodies, P);
  P.startTurn(sim, t.plans);
  for (let tick = 0; tick < t.ticks; tick++) P.step(sim, P.DT);
  return R.snapshot(sim);
}

test('edition replay carries only display data, with strict artwork references and anonymous removal', async () => {
  const { replay } = record(3, 'pulse', 2);
  const edition = { name: 'Frost', front: 'a'.repeat(64), back: null };
  replay.ubus[0].edition = edition;
  const loaded = await R.read(await R.write(replay));
  assert.equal(loaded.format, 8);
  assert.deepEqual(loaded.ubus[0].edition, edition);
  const faces = { goal: 'b'.repeat(64), impact5: 'c'.repeat(64) };
  replay.ubus[0].edition = { ...edition, expressions: faces };
  const revised = await R.read(await R.write(replay));
  assert.equal(revised.format, 9);
  assert.deepEqual(revised.ubus[0].edition.expressions, faces);
  assert.equal((await R.read(await R.write(R.anonymize(revised)))).format, 7);
  const design = { values: { 64: 3, 534: 1 } };
  const custom = { ...replay.ubus[0].edition, design, coat: { material: 12, angle: 35, intensity: 80 },
    clip: { hash: 'd'.repeat(64), loop: true } };
  replay.ubus[0].edition = custom;
  const current = await R.read(await R.write(replay));
  assert.equal(current.format, 10);
  assert.deepEqual(current.ubus[0].edition, custom);
  assert.equal((await R.read(await R.write(R.anonymize(current)))).format, 7);
  for (const values of [{ 374: 255 }, { 553: -1 }, { 64: 32 }]) {
    replay.ubus[0].edition = { ...custom, design: { values } };
    await assert.rejects(R.write(replay));
  }
  replay.ubus[0].edition = { ...edition, expressions: { extra: faces.goal } };
  await assert.rejects(R.write(replay));
  const hidden = await R.read(await R.write(R.anonymize(loaded)));
  assert.equal(hidden.ubus[0].edition, undefined);
  await assert.rejects(R.write({ ...loaded, ubus: loaded.ubus.map(u => ({ ...u, edition: { ...edition, front: 'external' } })) }));
});

test('a saved replay re-simulates every turn exactly, through the .ububall file', async () => {
  for (const mode of ['standard', 'pulse', 'classic']) {
    const { replay, ends } = record(7, mode, mode === 'pulse' ? 40 : 12);
    const file = await R.write(replay), back = await R.read(file);
    assert.equal(back.turns.length, replay.turns.length);
    // JSON keeps every value exactly except the sign of zero, which no position depends on.
    back.turns.forEach((t, i) => assert.equal(JSON.stringify(replayTurn(t)), JSON.stringify(ends[i]), `${mode} turn ${i + 1}`));
    assert.deepEqual(await R.read(await R.write(back)), back);
  }
});

// Scripted turns for what CPU matches may rarely reach: every super armed into a shot and into a
// check, fire hits head-on and glancing, an Iron Save, and a Sticky hold carried across a Pulse turn
// through JSON, as online state is. Returns each turn's end field; `each` also gets the turn's starting
// state as JSON, its moves and its result.
const still = { angle: 0, power: 0, spin: 0, superArm: false, guard: false };
function field(mode, place) {
  const bodies = P.kickoff();
  bodies.slice(0, 6).forEach(b => { M.applyStats(P, b, {}, Rules.builtIn(mode)); b.meter = 0; });
  for (const [i, at] of Object.entries(place)) Object.assign(bodies[i], at);
  return { version: M.VERSION, rules: Rules.builtIn(mode), bodies, stats: [], scores: [0, 0], turn: 1, phase: 'plan', winner: null };
}
const armed = (state, key) => Object.assign(state.bodies[0], { equippedSuper: { ...P.SUPERS.find(s => s.key === key) }, meter: 100 });

function scripted(each = () => {}) {
  const ends = [], play = (state, moves) => {
    const json = JSON.stringify(state), result = M.resolveTurn(P, state, moves, { effects: false });
    each(json, moves, result);
    ends.push(R.snapshot(result.state.bodies));
    return result.state;
  };
  const shoot = [{ ...still, power: 1, superArm: true }, still, still, still, still, still];
  for (const { key } of P.SUPERS) {
    for (const place of [{ 0: { x: 400, y: 300 }, 6: { x: 450, y: 300 }, 3: { x: 600, y: 300 } }, { 0: { x: 400, y: 300 }, 3: { x: 520, y: 300 }, 6: { x: 500, y: 480 } }]) {
      const state = field('standard', place); armed(state, key); play(state, shoot);
    }
  }
  for (const [offset, guard] of [[0, false], [36, false], [0, true], [20, true]]) {
    play(field('standard', { 3: { x: 600, y: 300 + offset }, 6: { x: 450, y: 300, vx: 720, onFire: true, fireTicks: P.FIRE_TICKS, strikerTeam: 0, strikerPower: 1 } }),
      [still, still, still, { ...still, guard }, still, still]);
  }
  const pulse = field('pulse', { 0: { x: 440, y: 300 } }); armed(pulse, 'sticky');
  const held = play(pulse, [{ ...still, power: .5, superArm: true }, still, still, still, still, still]);
  play(JSON.parse(JSON.stringify(held)), [{ ...still, angle: Math.PI / 2, power: .6 }, still, still, still, still, still]);
  // A loaded ball: a Cannonball into a teammate's Guard stays lit at its pace into the next Pulse turn,
  // where another teammate's soft shot fires it off at that pace.
  const loaded = field('pulse', { 0: { x: 300, y: 300 }, 6: { x: 345, y: 300 }, 1: { x: 470, y: 300 }, 2: { x: 370, y: 420 } }); armed(loaded, 'cannonball');
  const lit = play(loaded, [{ ...still, power: 1, superArm: true }, { ...still, guard: true }, still, still, still, still]);
  const [shooter, ball] = [lit.bodies[2], lit.bodies[6]];
  play(JSON.parse(JSON.stringify(lit)), [still, { ...still, guard: true }, { ...still, angle: Math.atan2(ball.y - shooter.y, ball.x - shooter.x), power: .4 }, still, still, still]);
  // A Pulse pass from slot 0 carried across JSON into a Snap one-timer by slot 1, and a corner Rim-Around keeping spinStrike.
  const snapPass = play(field('pulse', { 0: { x: 300, y: 180 }, 6: { x: 344, y: 180 }, 1: { x: 360, y: 320 } }),
    [{ ...still, angle: Math.PI / 2, power: .7 }, still, still, still, still, still]);
  const [oneTimer, liveBall] = [snapPass.bodies[1], snapPass.bodies[6]];
  play(JSON.parse(JSON.stringify(snapPass)),
    [still, { ...still, angle: Math.atan2(liveBall.y - oneTimer.y, liveBall.x - oneTimer.x), power: .85 }, still, still, still, still]);
  const rimStart = field('standard', { 0: { x: 92, y: 210 }, 6: { x: 220, y: 92 } });
  play(JSON.parse(JSON.stringify(rimStart)), [{ ...still, angle: -Math.PI * .44, power: .9, spin: -1 }, still, still, still, still, still]);
  return ends;
}

// The physics this version of the replay format plays back. A change to how turns play out must
// bump P.VERSION, which makes older replays refuse to play; then record the new fingerprint here.
const FINGERPRINTS = { 1: '25fc28df601f6fcd', 2: '010e56666f6547fd', 3: '554a0eeae1fd368f', 4: 'acb65e3b3be77ac8', 5: 'b40578a293ecbf1e', 6: 'e06866ac1d001c31', 7: '37a23456c784360a', 8: '83873175fc525045', 9: '09b47d9873e6c0d2', 10: 'c4a526d87f85f50d', 11: 'c149d32f71adb8f2', 12: 'a685065b99430f89', 13: 'dc91a880c4ee68be', 14: '2ac13b21775f0ea2', 15: '248086ed8e0fd514', 16: '9d8b34db2268210c', 17: '972e69182193ab24', 18: 'ae483586854f6d31', 19: '204a59c696047c0b', 20: '7a6a6fce3eaf5650', 21: '5062c20061903979', 22: '0ee5630f69ba5d66', 23: '5a3b47bd871862e7', 24: '2a3f920af1689fe1', 25: '9da10598a7eb12a9', 26: '9a31e6fbed5fe191', 27: '48448020ef8eeb55', 28: '130fc9e43b8c2555', 29: '19c7029a508d02c0', 30: 'e89fe11b138afa97', 31: 'c3e0dd21cfa0ca80', 32: '130185c50a6f969d', 33: '0cd4ff6a8f46b41d', 34: '55552a8ce0139920', 35: 'ef8fbe54b4c7f1b9', 36: 'ef8fbe54b4c7f1b9' };
test('the physics fingerprint matches P.VERSION', () => {
  const { replay } = record(11, 'pulse', 16), standard = record(12, 'standard', 4).replay;
  const ends = [...[...replay.turns, ...standard.turns].map(replayTurn), ...scripted()];
  const print = createHash('sha256').update(JSON.stringify(ends)).digest('hex').slice(0, 16);
  assert.equal(print, FINGERPRINTS[P.VERSION], `Physics changed: bump VERSION in shared/ububall-physics.js and record ${print} for it.`);
});

test('a custom-rules replay carries its rules and re-simulates exactly on their rink', async () => {
  const rules = Rules.resolve({ settings: { victory: { goals: 2 }, rink: { width: 1100, height: 560, corner: 80 },
    goals: { left: { width: 120, offset: 110, depth: 38, crease: 70 }, right: { width: 180, offset: -40, depth: 50, crease: 90 } },
    ice: { ballFriction: 60, ubuFriction: 80 } } });
  const W = M.physics(P, rules);
  assert.notEqual(W, P);
  let state = { version: M.VERSION, rules, bodies: W.kickoff(), stats: [], scores: [0, 0], turn: 1, phase: 'plan', winner: null };
  state.bodies.slice(0, 6).forEach(b => M.applyStats(W, b, {}, rules));
  const replay = R.create({ rules, names: ['Left', 'Right'], ubus: Array.from({ length: 6 }, () => ({ dna: U.toCode(new Uint8Array(128)), super: 0 })) });
  const ends = [];
  for (let n = 0; n < 6 && state.winner === null; n++) {
    if (state.phase === 'goal') W.kickoff().forEach((s, i) => Object.assign(state.bodies[i], { x: s.x, y: s.y, vx: 0, vy: 0, omega: 0 }));
    const moves = seededPlans(state, 31 + n);
    const entry = R.addTurn(replay, { turn: state.turn, scores: state.scores, fouls: state.fouls || M.newFouls(), bodies: state.bodies, plans: moves });
    const result = M.resolveTurn(P, state, moves, { effects: false });
    const live = R.restore(entry.bodies, W);
    W.startTurn(live, entry.plans);
    for (let t = 0; t < result.replay.ticks; t++) W.step(live, W.DT);
    entry.ticks = result.replay.ticks; ends.push(R.snapshot(live));
    if (result.replay.goal !== null) entry.goal = { team: result.replay.goal, label: result.replay.label, scorer: result.replay.scorer, assist: result.replay.assist };
    entry.cards = [...result.state.fouls.cards];
    state = result.state;
  }
  const back = await R.read(await R.write(replay));
  assert.ok(Rules.same(back.rules, rules));
  back.turns.forEach((t, i) => {
    const sim = R.restore(t.bodies, M.physics(P, back.rules));
    M.physics(P, back.rules).startTurn(sim, t.plans);
    for (let k = 0; k < t.ticks; k++) M.physics(P, back.rules).step(sim, P.DT);
    assert.equal(JSON.stringify(R.snapshot(sim)), JSON.stringify(ends[i]), `custom turn ${i + 1}`);
  });
});

// Online state crosses JSON (the server's storage and every client update), so no turn may play out
// differently from a JSON copy of its state: no references, Sets or other values JSON cannot keep.
test('every scripted turn plays the same from a JSON copy of its state', () => {
  let turns = 0;
  scripted((json, moves, result) => {
    turns++;
    assert.equal(JSON.stringify(M.resolveTurn(P, JSON.parse(json), moves, { effects: false })), JSON.stringify(result), `scripted turn ${turns}`);
  });
  assert.ok(turns > 20);
});

test('replays refuse other versions, invalid bounds, forged finals, leaky anonymization, and any file a writer would not produce', async () => {
  const { replay } = record(3, 'pulse', 2);
  const good = R.canonical({ type: 'ububall-replay', format: R.FORMAT, physics: P.VERSION, ...replay });
  const gzip = async text => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  await assert.rejects(R.read(await gzip(JSON.stringify({ ...good, physics: P.VERSION - 1 }))), /older version/);
  await assert.rejects(R.read(await gzip(JSON.stringify({ ...good, physics: P.VERSION + 1 }))), /newer version/);
  await assert.rejects(R.read(await gzip(JSON.stringify({ ...good, extra: 1 }))), /not a valid/);
  await assert.rejects(R.read(await gzip(JSON.stringify(good, null, 1))), /not a valid/);
  await assert.rejects(R.read(new TextEncoder().encode(JSON.stringify(good))), /not a valid/);
  const forged = structuredClone(good);
  forged.turns[0].bodies[0].__proto__ = 1;
  await assert.rejects(R.read(await gzip(JSON.stringify(forged).replace('"x":', '"__proto__":{"polluted":1},"x":'))), /not a valid/);
  for (const patch of [
    r => { r.turns[0].bodies[0].x = 'a'; },
    r => { r.turns[0].bodies[6].team = 0; },
    r => { r.turns[0].plans[0].power = 2; },
    r => { r.turns[0].ticks = 0; },
    r => { r.turns[0].bodies[1].holding = 1; },
    r => { r.turns[0].stops = [{ tick: 0, ms: 60 }]; },
    r => { r.turns[0].stops = [{ tick: 2, ms: 60 }, { tick: 1, ms: 60 }]; },
    r => { r.turns[0].saves = [{ tick: 1, index: 0, own: false }]; },
    r => { r.turns[0].bodies[0].mass = 0; },
    r => { r.turns[0].bodies[0].radius = -5; },
    r => { r.turns[0].bodies[0].friction = -1; },
    r => { r.turns[0].bodies[6].curveMult = 0; },
    r => { r.turns[0].bodies[0].daze = -0.1; },
    r => { r.turns[0].ticks = M.turnTicks(Rules.builtIn('pulse')) + 1; },
    r => { r.final = { scores: [5, 0], winner: 1 }; },
    r => { r.final = { scores: [2, 2], winner: 0 }; }
  ]) {
    const bad = structuredClone(good);
    patch(bad);
    await assert.rejects(R.read(await gzip(JSON.stringify(bad))), /not a valid/);
  }
  const badDna = structuredClone(good); badDna.ubus[0].dna = badDna.ubus[0].dna.slice(0, 170) + 'B';
  await assert.rejects(R.read(await gzip(JSON.stringify(badDna))), /not a valid/);
  assert.deepEqual(await R.read(await gzip(JSON.stringify(good))), good);

  const anon = R.canonical({ type: 'ububall-replay', format: R.FORMAT, physics: P.VERSION, ...R.anonymize(replay) });
  assert.deepEqual(await R.read(await gzip(JSON.stringify(anon))), JSON.parse(JSON.stringify(anon)));
  const leakyName = structuredClone(anon);
  leakyName.names = ['RealName', 'Saffron'];
  await assert.rejects(R.read(await gzip(JSON.stringify(leakyName))), /not a valid/);
  const leakyDna = structuredClone(anon);
  leakyDna.ubus[0].dna = 'AAAAAAAAAAE' + leakyDna.ubus[0].dna.slice(11);
  await assert.rejects(R.read(await gzip(JSON.stringify(leakyDna))), /not a valid/);
});

test('clips keep a turn or a round as a titled replay of its own', async () => {
  for (const mode of ['standard', 'pulse']) {
    const { replay, ends } = record(1, mode, 4, (s, n) => {
      if (n === 0 || n === 2) Object.assign(s.bodies[6], { x: 920, y: 300, vx: 500, vy: 0 });
    });
    const goals = replay.turns.flatMap((t, i) => t.goal ? [i] : []);
    assert.ok(goals.length >= 2, `${mode} has goals to test rounds against`);
    // A round runs from the turn after a goal through the next goal, whatever the mode.
    const k = goals[0] + 1 + Math.floor((goals[1] - goals[0] - 1) / 2);
    assert.deepEqual(R.roundRange(replay, k), [goals[0] + 1, goals[1]]);
    assert.deepEqual(R.roundRange(replay, 0), [0, goals[0]]);
    const back = await R.read(await R.write(R.clip({ ...replay, final: { scores: [5, 0], winner: 0 } }, goals[0] + 1, goals[1], 'Round 2')));
    assert.equal(back.clip, true); assert.equal(back.title, 'Round 2'); assert.equal(back.final, null);
    back.turns.forEach((t, i) => assert.equal(JSON.stringify(replayTurn(t)), JSON.stringify(ends[goals[0] + 1 + i])));
  }
  const { replay } = record(9, 'standard', 4);
  const good = R.canonical({ type: 'ububall-replay', format: R.FORMAT, physics: P.VERSION, ...R.clip(replay, 0, 1, 'Two turns') });
  for (const patch of [{ final: { scores: [1, 0], winner: 0 } }, { title: ' padded' }, { title: '' }, { title: 'x'.repeat(R.MAX_TITLE + 1) }, { clip: 1 }, { anonymous: true }]) {
    assert.throws(() => R.canonical({ ...good, ...patch }), /not a valid/);
  }
});

test('privacy keeps the play, looks and voices but drops every name', async () => {
  const { replay, ends } = record(4, 'standard', 6);
  const hidden = await R.read(await R.write(R.anonymize({ ...replay, seat: 1, title: 'Me vs Bob' })));
  assert.equal(hidden.anonymous, true); assert.equal(hidden.title, null);
  assert.deepEqual(hidden.names, ['Amethyst', 'Saffron'], 'Saffron is the team shown on the left');
  hidden.ubus.forEach((u, i) => {
    const before = U.fromCode(replay.ubus[i].dna), after = U.fromCode(u.dna);
    assert.deepEqual([...after.subarray(0, 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(after.subarray(8), before.subarray(8));
    const a = U.decode(before), b = U.decode(after);
    assert.notEqual(b.parts.fullName, a.parts.fullName);
    assert.deepEqual([b.attributes, b.voice, b.stats], [a.attributes, a.voice, a.stats]);
  });
  hidden.turns.forEach((t, i) => assert.equal(JSON.stringify(replayTurn(t)), JSON.stringify(ends[i])));
});

test('variable-roster replays (1v8, 8v1, 8v8) round-trip, anonymize, clip, compute stats, and support seat-1 rotation', async () => {
  const PB = require('../web/ububall-playback.js');
  const base = Rules.builtIn('standard');
  const makeDna = seed => {
    const bytes = new Uint8Array(128);
    for (let i = 0; i < 128; i++) bytes[i] = (seed * 37 + i * 13) & 255;
    return U.toCode(bytes);
  };
  for (const [n0, n1] of [[1, 8], [8, 1], [8, 8]]) {
    const rules = Rules.resolve({
      ...base,
      settings: {
        ...base.settings,
        rink: { ...base.settings.rink, width: 960, height: 520 },
        goals: { ...base.settings.goals, right: { ...base.settings.goals.right, offset: 48 } },
        roster: { left: { count: n0, formation: null }, right: { count: n1, formation: null } }
      }
    });
    const PW = M.physics(P, rules);
    const totalSkaters = n0 + n1;
    const ubus = Array.from({ length: totalSkaters }, (_, i) => {
      const dna = makeDna(i + 1 + n0 * 10);
      const model = U.decode(U.fromCode(dna));
      return { dna, super: model.supers[0] % 8 };
    });
    const stats = ubus.map(u => U.decode(U.fromCode(u.dna)).stats);
    const bodies = M.kickoff(PW, rules, stats);
    bodies.slice(0, totalSkaters).forEach((b, i) => M.applyStats(PW, b, stats[i], rules));
    const plans = Array.from({ length: totalSkaters }, (_, i) => ({
      angle: i < n0 ? 0.12 : Math.PI - 0.12,
      power: 0.7,
      spin: 0,
      superArm: false,
      guard: false
    }));
    const state = { version: M.VERSION, rules, bodies: structuredClone(bodies), stats, scores: [0, 0], turn: 1, roundTurns: 0, fouls: M.newFouls() };
    const resolved = M.resolveTurn(PW, state, plans);
    const replay = R.create({ rules, seat: 1, names: ['Alpha', 'Beta'], ubus });
    const t = R.addTurn(replay, { turn: 1, scores: [0, 0], fouls: M.newFouls(), bodies, plans });
    Object.assign(t, {
      ticks: resolved.replay.ticks,
      cards: [...(resolved.state.fouls.cards || [])],
      saves: resolved.replay.saves,
      stops: resolved.replay.stops,
      goal: resolved.replay.goal === null ? null : { team: resolved.replay.goal, label: resolved.replay.label, scorer: resolved.replay.label === 'OWN GOAL' ? null : resolved.replay.scorer, assist: resolved.replay.assist }
    });
    const bytes = await R.write(replay);
    const parsed = await R.read(bytes);
    assert.equal(parsed.ubus.length, totalSkaters);
    assert.equal(parsed.turns[0].bodies.length, totalSkaters + 1);
    assert.equal(parsed.turns[0].plans.length, totalSkaters);

    // Clip + anonymization preserve body count and re-simulate identically
    const clipped = await R.read(await R.write(R.anonymize(R.clip(parsed, 0, 0, { title: 'Test' }))));
    assert.equal(clipped.anonymous, true);
    assert.equal(clipped.ubus.length, totalSkaters);
    assert.deepEqual(clipped.names, ['Amethyst', 'Saffron']);

    // Stats arrays and trail stride follow variable roster layout
    const st = R.stats(parsed);
    assert.equal(st.goals.length, totalSkaters);
    assert.equal(st.trails.length, 1);
    assert.equal(st.trails[0].samples.length % ((totalSkaters + 1) * 2), 0);

    // Seat-1 rotation swaps asymmetric counts and team boundaries cleanly
    const layout = M.rosterLayout(parsed.rules);
    const rotated = PB.transformSimSeat(bodies, 1, PB.seatMirror(PW), layout);
    assert.equal(rotated.length, totalSkaters + 1);
    for (let i = 0; i < n1; i++) {
      assert.equal(rotated[i].team, 0);
      assert.equal(rotated[i].slot, i);
    }
    for (let i = 0; i < n0; i++) {
      assert.equal(rotated[n1 + i].team, 1);
      assert.equal(rotated[n1 + i].slot, i);
    }
    assert.equal(rotated[totalSkaters].team, -1);
    const rotRules = M.rulesForSeat(parsed.rules, 1);
    assert.equal(rotRules.settings.roster.left.count, n1);
    assert.equal(rotRules.settings.roster.right.count, n0);
    assert.equal(rotRules.settings.goals.left.offset, -48);
  }
});

test('victory counts settled ticks, counts the buzzer tick, and resolves capped ties', async () => {
  const settings = { victory: { goals: null, time: 1, tiebreak: 'draw' }, supers: { enabled: false } };
  const rules = Rules.resolve({ settings });
  const make = (x, vx) => {
    const bodies = M.kickoff(P, rules);
    Object.assign(bodies[6], { x, vx });
    return { rules, bodies, scores: [0, 0], version: M.VERSION, turn: 1, fouls: M.newFouls() };
  };
  const moves = M.idlePlans(6);
  const buzzer = M.resolveTurn(P, make(957, 500), moves);
  assert.deepEqual([buzzer.replay.ticks, buzzer.replay.goal, buzzer.state.winner, buzzer.state.phase], [1, 0, 0, 'over']);
  const late = make(956, 400);
  const draw = M.resolveTurn(P, late, moves);
  assert.deepEqual([draw.replay.ticks, draw.replay.goal, draw.state.winner, draw.state.phase], [1, null, null, 'over']);

  const { ubus } = setup(4, 'classic');
  const replay = R.create({ rules, names: ['Left', 'Right'], ubus });
  R.addTurn(replay, { ...late, plans: moves }).ticks = draw.replay.ticks;
  replay.final = { scores: draw.state.scores, winner: draw.state.winner };
  assert.deepEqual((await R.read(await R.write(replay))).final, { scores: [0, 0], winner: null });
  assert.equal((await R.read(await R.write(R.clip(replay, 0, 0)))).final, null);
  assert.equal((await R.read(await R.write({ ...replay, final: null }))).final, null);

  const capped = Rules.resolve({ settings: { victory: { goals: 5, time: 100, turns: 2 } } });
  let state = { ...make(500, 0), rules: capped };
  state = M.resolveTurn(P, state, moves).state;
  assert.deepEqual([state.clock, state.turn, state.phase], [1, 2, 'plan']);
  state = M.resolveTurn(P, state, moves).state;
  assert.deepEqual([state.clock, state.turn, state.phase, state.overtime], [2, 3, 'plan', 'sudden-death']);
  Object.assign(state.bodies[6], { x: 957, vx: 500 });
  state = M.resolveTurn(P, state, moves).state;
  assert.deepEqual([state.winner, state.phase, state.scores], [0, 'over', [1, 0]]);
});

test('score targets enforce a lead, and margin overtime lifts both caps', () => {
  const play = (rules, scores, clock = 0, turns = 0, overtime = null) => {
    const outcome = M.victory(rules, scores, clock, turns, overtime);
    return [outcome.ended, outcome.winner, outcome.overtime, outcome.deuce, outcome.leadNeeded];
  };
  const rules = Rules.resolve({ settings: { victory: { goals: 5, deuce: true, turns: 20, tiebreak: 'margin' } } });
  assert.deepEqual(play(rules, [5, 3]), [true, 0, null, false, 0]);
  assert.deepEqual(play(rules, [4, 4]), [false, null, null, true, 2]);
  assert.deepEqual(play(rules, [5, 4]), [false, null, null, true, 1]);
  assert.deepEqual(play(rules, [5, 5]), [false, null, null, true, 2]);
  assert.deepEqual(play(rules, [6, 4]), [true, 0, null, true, 0]);
  assert.deepEqual(play(rules, [4, 3], 0, 20), [true, 0, null, false, 0]);
  assert.deepEqual(play(rules, [2, 2], 0, 20), [false, null, 'margin', false, 0]);
  assert.deepEqual(play(rules, [3, 2], 0, 21, 'margin'), [false, null, 'margin', false, 1]);
  assert.deepEqual(play(rules, [4, 2], 0, 22, 'margin'), [true, 0, 'margin', false, 0]);
  const lead = Rules.resolve({ settings: { victory: { goals: 5, margin: 3 } } });
  assert.deepEqual(play(lead, [5, 3]), [false, null, null, false, 1]);
  assert.deepEqual(play(lead, [6, 3]), [true, 0, null, false, 0]);
});

test('custom contact geometry and per-world tuning survive an extreme-roster replay', async () => {
  const rules = Rules.resolve({ settings: {
    rink: { width: 1760, height: 960 }, roster: { left: { count: 8 }, right: { count: 8 } },
    ball: { radius: 4, drag: 0 }, ice: { ballFriction: 0 }, ubu: { radius: 39, launch: 1800, traction: 0 },
    contact: { bounce: 1 }, supers: { enabled: false, ghost: { enabled: false } },
    mechanics: { guard: { enabled: false }, corner: { enabled: false } }, turn: { end: 'time', ticks: 48 }
  } });
  const W = M.physics(P, rules), bodies = M.kickoff(P, rules), ball = bodies[16];
  assert.equal(W.ballHitRadius(ball), 4);
  assert.equal(P.ballHitRadius(P.makeBall()), 18);
  assert.equal(bodies[0].radius, 39);
  assert.equal(W.launchSpeed(bodies[0]), 1800);
  assert.equal(W.superEnabled('ghost'), false);
  assert.equal(P.superEnabled('ghost'), true);
  const moves = M.idlePlans(16);
  Object.assign(bodies[0], { x: 400, y: 400 });
  Object.assign(ball, { x: 445, y: 400 });
  Object.assign(moves[0], { power: 1, guard: true });
  let touched = false;
  const state = { version: M.VERSION, rules, bodies, scores: [0, 0], turn: 1, fouls: M.newFouls() };
  const run = M.resolveTurn(P, state, moves, { watch: { collide: e => { touched ||= e.b.team === -1; } } });
  assert.ok(touched);
  const { ubus } = setup(7, 'classic');
  const replay = R.create({ rules, names: ['Left', 'Right'], ubus: [...ubus, ...ubus, ...ubus].slice(0, 16) });
  R.addTurn(replay, { ...state, plans: moves }).ticks = run.replay.ticks;
  const back = await R.read(await R.write(replay));
  const sim = R.restore(back.turns[0].bodies, W);
  W.startTurn(sim, back.turns[0].plans);
  for (let i = 0; i < run.replay.ticks; i++) W.step(sim);
  W.stop(sim, true);
  assert.deepEqual(R.snapshot(sim).map(b => [b.x, b.y, b.vx, b.vy]), R.snapshot(run.state.bodies).map(b => [b.x, b.y, b.vx, b.vy]));
});

test('custom super durations and independent foul penalties use their own world', () => {
  const rules = Rules.resolve({ settings: {
    mechanics: { crease: { enabled: false }, corner: { stallTurns: 1, penaltyTurns: 2 } },
    supers: { meter: { threshold: 40 }, ghost: { ticks: 10 }, magnet: { enabled: false } }
  } });
  const W = M.physics(P, rules);
  const bodies = M.kickoff(P, rules);
  const ghost = bodies[0];
  ghost.equippedSuper = { ...P.SUPERS[7], bonusTicks: 120 };
  ghost.meter = 40;
  const moves = M.idlePlans(6);
  moves[0].superArm = true;
  W.startTurn(bodies, moves);
  assert.equal(ghost.superActive, 'ghost');
  assert.equal(ghost.superTicks, 130);
  assert.equal(ghost.meter, 0);
  bodies[1].equippedSuper = P.SUPERS[4];
  bodies[1].meter = 100;
  assert.equal(M.superAvailable(W, bodies[1]), false);

  const fouls = M.newFouls(), scores = [0, 0];
  Object.assign(bodies[0], { x: 125, y: 125 });
  Object.assign(bodies[1], { x: 115, y: 290 });
  Object.assign(bodies[2], { x: 115, y: 320 });
  Object.assign(bodies[6], { x: 125, y: 125 });
  M.finishTurn(W, bodies, [], scores, null, rules, {}, fouls);
  assert.deepEqual(fouls.crease, [false, false]);
  assert.equal(fouls.cornerTurns, 1);
  M.finishTurn(W, bodies, [], scores, null, rules, {}, fouls);
  assert.deepEqual(fouls.cards, [0]);
  assert.equal(ghost.penaltyTurns, 2);
  M.finishTurn(W, bodies, [], scores, null, rules, {}, fouls);
  assert.equal(ghost.carded, true);
  M.finishTurn(W, bodies, [], scores, null, rules, {}, fouls);
  assert.equal(ghost.carded, false);

  const independent = Rules.resolve({ settings: { mechanics: {
    crease: { allowance: 0 }, corner: { enabled: false }
  } } });
  const other = M.physics(P, independent), otherBodies = M.kickoff(P, independent), otherFouls = M.newFouls();
  Object.assign(otherBodies[0], { x: 115, y: 290 });
  Object.assign(otherBodies[6], { x: 125, y: 125 });
  M.finishTurn(other, otherBodies, [], scores, null, independent, {}, otherFouls);
  assert.deepEqual(otherFouls.crease, [true, false]);
  assert.equal(otherFouls.corner, null);
});

test('highlightTurns uses time-based lead-in, includes standout non-goal plays, merges adjacent windows, and records broadcast cuts', () => {
  const mkTurn = (i, { goal = null, scores = [0, 0], ticks = 240, saves = [], stops = [], plans = [], overtime = null } = {}) => ({
    turn: i + 1, scores, ticks, stops, saves, plans, goal, ...(overtime ? { progress: { clock: 0, overtime } } : {})
  });
  // Pulse-like 1s turns: goal on turn 7 (idx 6) should pull ~4s lead-in (turns 4..7 = idx 3..6),
  // Iron Save on turn 10 (idx 9) gets its own clip + cut, and OT winner on turn 15 (idx 14) gets its own lead-in + cut.
  const pulseReplay = {
    final: { scores: [2, 1], winner: 0 },
    turns: Array.from({ length: 15 }, (_, i) => {
      if (i === 6) return mkTurn(i, { scores: [0, 0], ticks: 90, goal: { team: 0, scorer: 0, assist: 1, label: 'GOAL' } });
      if (i === 9) return mkTurn(i, { scores: [1, 0], ticks: 240, saves: [{ tick: 120, index: 3, iron: true }] });
      if (i === 14) return mkTurn(i, { scores: [1, 1], ticks: 120, goal: { team: 0, scorer: 2, assist: null, label: 'GOAL' }, overtime: 'sudden-death' });
      return mkTurn(i, { scores: i > 6 ? [1, 0] : [0, 0], ticks: 240 });
    })
  };
  const pick = R.highlightTurns(pulseReplay, { maxClips: 4, maxSeconds: 30, leadSeconds: 4 });
  assert.equal(pick.goals, 2);
  // Goal at idx 6 (0.375s) pulls back 4 turns (idx 2..6 = 4.375s) within its round
  assert.ok(pick.indices.includes(3) && pick.indices.includes(6), 'Pulse goal includes multi-turn buildup');
  assert.ok(pick.indices.includes(9), 'includes standalone Iron Save');
  assert.ok(pick.indices.includes(14), 'includes OT winner');
  assert.ok(pick.cuts.length >= 1, 'records non-adjacent broadcast wipe cuts');
  assert.ok(pick.cuts.every(c => c.at > 0 && c.toTurn > c.fromTurn && typeof c.label === 'string'));

  const clip = R.highlightClip(pulseReplay, { maxClips: 4, maxSeconds: 30, title: 'Highlights' });
  assert.equal(clip.clip, true);
  assert.deepEqual(clip.final, pulseReplay.final);
  assert.equal(clip.highlights.cuts.length, pick.cuts.length);

  // Standard-like 4s turns: a single 4s goal turn needs no extra lead-in turns.
  const stdReplay = {
    final: { scores: [2, 0], winner: 0 },
    turns: [
      mkTurn(0, { ticks: 960 }),
      mkTurn(1, { ticks: 960, goal: { team: 0, scorer: 0, assist: null, label: 'GOAL' } }),
      mkTurn(2, { ticks: 960, scores: [1, 0] }),
      mkTurn(3, { ticks: 960, scores: [1, 0] }),
      mkTurn(4, { ticks: 960, scores: [1, 0], goal: { team: 0, scorer: 1, assist: null, label: 'GOAL' } })
    ]
  };
  const stdPick = R.highlightTurns(stdReplay, { leadSeconds: 4 });
  assert.deepEqual(stdPick.indices, [1, 3, 4]);
  assert.equal(stdPick.cuts.length, 1);
  assert.equal(stdPick.cuts[0].fromTurn, 2);
  assert.equal(stdPick.cuts[0].toTurn, 5);
  assert.equal(stdPick.cuts[0].startTick, 960 - 96);
  assert.equal(stdPick.cuts[0].label, 'GAME WINNER');
});
