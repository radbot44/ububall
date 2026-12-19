'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const C = require('../shared/ububall-cpu.js');
const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const Rules = require('../shared/ububall-rules.js');
const S = require('../scripts/cpu-simulation.cjs');
const X = require('../scripts/nn-custom.cjs');
const { syncSlidesFromBodies, strikeAccess, coneCover } = require('../shared/ububall-cpu.js');

function hintsFor(state, team) {
  syncSlidesFromBodies(state.bodies);
  const ball = state.bodies[6], ballR = ball.radius || 18;
  return {
    strikeOwn: strikeAccess(state.bodies, team, ball.x, ball.y, ballR),
    strikeOther: strikeAccess(state.bodies, 1 - team, ball.x, ball.y, ballR),
    coneOwn: coneCover(state.bodies, team, ball.x, ball.y, state.fouls),
    coneOther: coneCover(state.bodies, 1 - team, ball.x, ball.y, state.fouls)
  };
}

// A random UBNN weight file: v2 (16-byte header) or v3 (24-byte header with rules defaults and
// capabilities). `bias` sets each slot's [cos, sin, power, spin, super, guard] policy bias.
function buildSyntheticUbnnBuffer(hiddenDim = 32, physVersion = P.VERSION, seed = 77, { format = 2, capabilities = C.NN_CAPS.all, rulesDefaults = Rules.DEFAULTS, bias = [0, 0, 0.8, 0, 0, 0] } = {}) {
  const v3 = format === 3;
  const D = v3 ? C.NN_V3_INPUT_DIM : C.NN_INPUT_DIM, H = hiddenDim, PD = v3 ? C.NN_V3_POLICY_DIM : C.NN_POLICY_DIM;
  const header = v3 ? 24 : 16;
  const totalParams =
    (D * H + H * 3) +
    2 * (H * H + H * 3) +
    (H * C.NN_VALUE_DIM + C.NN_VALUE_DIM) +
    (H * PD + PD);
  const ab = new ArrayBuffer(header + totalParams * 2);
  const dv = new DataView(ab);
  dv.setUint32(0, C.NN_MAGIC, true);
  dv.setUint16(4, format, true);
  dv.setUint16(6, H, true);
  dv.setUint16(8, D, true);
  dv.setUint16(10, 3, true);
  dv.setUint32(12, physVersion, true);
  if (v3) {
    dv.setUint32(16, rulesDefaults, true);
    dv.setUint32(20, capabilities, true);
  }

  const rng = C.randomSource(seed);
  const toF16Bits = val => {
    if (val === 0) return 0;
    const sign = val < 0 ? 0x8000 : 0;
    const av = Math.abs(val);
    const exp = Math.floor(Math.log2(av));
    const e = exp + 15;
    if (e <= 0) return sign;
    if (e >= 31) return sign | 0x7c00;
    const mant = Math.round((av / (2 ** exp) - 1) * 1024);
    return sign | (e << 10) | Math.min(1023, mant);
  };

  let idx = 0;
  const putBlock = (count, fn) => {
    for (let i = 0; i < count; i++) {
      dv.setUint16(header + (idx++) * 2, toF16Bits(fn(i)), true);
    }
  };
  putBlock(D * H, () => (rng() - 0.5) * 0.25);
  putBlock(H, () => 0);
  putBlock(H, () => 1);
  putBlock(H, () => 0);
  for (let b = 0; b < 2; b++) {
    putBlock(H * H, () => (rng() - 0.5) * 0.2);
    putBlock(H, () => 0);
    putBlock(H, () => 1);
    putBlock(H, () => 0);
  }
  putBlock(H * C.NN_VALUE_DIM, () => (rng() - 0.5) * 0.3);
  putBlock(C.NN_VALUE_DIM, i => (i === 0 ? 0.15 : i === 1 ? -0.1 : 0));
  putBlock(H * PD, () => (rng() - 0.5) * 0.3);
  putBlock(PD, i => bias[i % 6]);
  assert.equal(idx, totalParams);
  return ab;
}

test('UBNN v2 preserves team-swap, vertical-reflection, and plan-encoding symmetries', () => {
  const st0 = S.initialState(23, 'pulse');
  const coords = [
    { x: 215, y: 275, vx: 180, vy: -95, omega: 6.5, daze: 0.22, meter: 100 },
    { x: 465, y: 155, vx: 310, vy: 140, omega: -8.0, daze: 0.05, meter: 45 },
    { x: 390, y: 445, vx: -60, vy: -110, omega: 3.2, daze: 0, meter: 82 },
    { x: 845, y: 320, vx: -120, vy: 65, omega: -4.0, daze: 0.18, meter: 60 },
    { x: 610, y: 210, vx: -250, vy: -80, omega: 9.5, daze: 0, meter: 100 },
    { x: 705, y: 455, vx: 90, vy: 130, omega: -2.5, daze: 0.30, meter: 15 }
  ];
  coords.forEach((c, i) => {
    const b = st0.bodies[i];
    Object.assign(b, c, {
      stunned: i === 2, stunnedNext: i === 1, ironGuard: i === 0, superHoldTicks: 80 * (i + 1),
      shockwaveFired: i === 5, usedSuperThisTurn: i % 2 === 0, superBonusRefund: 2 * (i + 1),
      holding: i === 1, personality: { aggression: i, creativity: 23 + i, teamwork: 44 - i, clutch: 63 - i }
    });
    st0.stats[i].efficiency = 255 - 40 * i;
  });
  Object.assign(st0.bodies[1], { equippedSuper: P.SUPERS[2], superActive: 'sticky', superTicks: 360 });
  Object.assign(st0.bodies[6], {
    x: 560, y: 235, vx: 440, vy: -190, omega: 11.0, onFire: true, fireTicks: 30, pace: 860,
    strikerTeam: 0, strikerSynergy: 1.25, openingShot: true, stickOffset: { x: 28, y: -22 }
  });
  st0.scores = [3, 1];
  st0.roundTurns = 6;
  st0.fouls = { crease: [true, false], corner: 1, cornerTurns: 1, cards: [], faceoff: false };

  // Horizontal team-swapped mirror (Team 0 <-> Team 1, x -> 1000 - x, vx -> -vx, omega -> -omega)
  const stMirrorX = structuredClone(st0);
  for (let i = 0; i < 3; i++) {
    const a = stMirrorX.bodies[i], b = stMirrorX.bodies[i + 3];
    for (const body of [a, b]) {
      body.x = 1000 - body.x;
      body.vx = -body.vx;
      body.omega = -body.omega;
    }
    stMirrorX.bodies[i] = b;
    stMirrorX.bodies[i + 3] = a;
    b.team = 0;
    a.team = 1;
    [stMirrorX.stats[i], stMirrorX.stats[i + 3]] = [stMirrorX.stats[i + 3], stMirrorX.stats[i]];
  }
  const mb = stMirrorX.bodies[6];
  mb.x = 1000 - mb.x;
  mb.vx = -mb.vx;
  mb.omega = -mb.omega;
  mb.strikerTeam = 1;
  mb.stickOffset.x *= -1;
  stMirrorX.scores = [st0.scores[1], st0.scores[0]];
  stMirrorX.fouls = { crease: [false, true], corner: 0, cornerTurns: 1, cards: [], faceoff: false };

  const obs0 = new Float32Array(C.NN_INPUT_DIM), perm0 = [0, 1, 2];
  const obs1 = new Float32Array(C.NN_INPUT_DIM), perm1 = [0, 1, 2];
  C.encodeState(st0, 0, hintsFor(st0, 0), obs0, perm0);
  C.encodeState(stMirrorX, 1, hintsFor(stMirrorX, 1), obs1, perm1);

  assert.deepEqual(perm0, perm1);
  for (let k = 0; k < C.NN_INPUT_DIM; k++) {
    assert.ok(obs0[k] === obs1[k], `obs[${k}] horizontal symmetry mismatch: ${obs0[k]} vs ${obs1[k]}`);
  }

  // Vertical reflection (y -> 600 - y, vy -> -vy, omega -> -omega) matches Y_FLIP_OBS_INDICES
  const stMirrorY = structuredClone(st0);
  for (const b of stMirrorY.bodies) {
    b.y = 600 - b.y;
    b.vy = -b.vy;
    b.omega = -b.omega;
  }
  stMirrorY.bodies[6].stickOffset.y *= -1;
  stMirrorY.fouls.corner = 3;
  const obsY = new Float32Array(C.NN_INPUT_DIM), permY = [0, 1, 2];
  C.encodeState(stMirrorY, 0, hintsFor(stMirrorY, 0), obsY, permY);
  assert.deepEqual(perm0, permY);
  const flipSet = new Set(C.Y_FLIP_OBS_INDICES);
  for (let k = 0; k < C.NN_INPUT_DIM; k++) {
    const expected = flipSet.has(k) ? -obs0[k] : obs0[k];
    assert.ok(obsY[k] === expected, `obs[${k}] vertical symmetry mismatch: ${obsY[k]} vs ${expected}`);
  }

  // Plan encoding horizontal symmetry
  const samplePlans = [
    { angle: 0.42, power: 0.88, spin: -0.65, superArm: true, guard: false },
    { angle: 5.75, power: 0.55, spin: 0.40, superArm: false, guard: false },
    { angle: 0, power: 0, spin: 0, superArm: false, guard: true }
  ];
  const mirrorPlans = samplePlans.map(p => (p.guard ? { ...p } : {
    ...p,
    angle: ((Math.PI - p.angle) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI),
    spin: -p.spin
  }));
  const enc0 = C.encodePlans(samplePlans, 0, perm0, new Float32Array(18));
  const enc1 = C.encodePlans(mirrorPlans, 1, perm1, new Float32Array(18));
  for (let k = 0; k < 18; k++) {
    assert.ok(Math.abs(enc0[k] - enc1[k]) < 1e-6, `plan[${k}] horizontal symmetry mismatch: ${enc0[k]} vs ${enc1[k]}`);
  }
});

test('UBNN fp16 parser, bitwise half-float fallback, version/NaN guard, nn:"only", and hybrid search work cleanly', t => {
  t.after(() => C.clearWeights());
  const buf = buildSyntheticUbnnBuffer(32, P.VERSION, 99);

  const mNative = C.parseWeights(buf);
  const mBitwise = C.parseWeights(buf, { forceBitwise: true });
  assert.equal(mNative.H, 32);
  assert.deepEqual(Array.from(mNative.sW.slice(0, 64)), Array.from(mBitwise.sW.slice(0, 64)));

  const staleBuf = buildSyntheticUbnnBuffer(32, P.VERSION + 1, 99);
  assert.equal(C.parseWeights(staleBuf), null);
  const legacyBuf = buf.slice(0);
  new DataView(legacyBuf).setUint16(4, 1, true);
  assert.throws(() => C.parseWeights(legacyBuf), /Unsupported UBNN model shape/);
  const invalidBuf = buf.slice(0);
  new DataView(invalidBuf).setUint16(16, 0x7c00, true);
  assert.throws(() => C.parseWeights(invalidBuf), /Non-finite UBNN weights/);

  C.loadWeights(buf);
  assert.equal(C.hasWeights(), true);

  const state = S.initialState(11, 'standard');
  state.bodies[1].stunned = true;
  const only0 = C.plan(state, 0, { level: 'hard', nn: 'only', seed: 5 });
  const only0Repeat = C.plan(state, 0, { level: 'hard', nn: 'only', seed: 5 });
  assert.deepEqual(only0.plans, only0Repeat.plans);
  assert.equal(only0.diagnostics.simulations, 0);
  assert.equal(only0.diagnostics.nn, 'only');
  assert.equal(only0.plans[1].power, 0, 'stunned skater remains stationary in nn:"only" mode');
  M.validatePlans(only0.plans);

  // Non-ballistic presets ignore installed weights unless explicitly requested.
  C.clearWeights();
  const baseline = C.plan(state, 1, { level: 'easy', seed: 8, candidates: 4 });
  C.loadWeights(buf);
  const actual = C.plan(state, 1, { level: 'easy', seed: 8, candidates: 4 });
  assert.deepEqual(actual.plans, baseline.plans);
  assert.equal(actual.diagnostics.score, baseline.diagnostics.score);
  assert.equal(actual.diagnostics.nn, undefined);

  const hybridA = C.plan(state, 1, { level: 'medium', seed: 8, candidates: 6, counterBudget: 0, lookaheadTop: 0, nn: true, nnWeight: 0.5 });
  const hybridB = C.plan(state, 1, { level: 'medium', seed: 8, candidates: 6, counterBudget: 0, lookaheadTop: 0, nn: true, nnWeight: 0.5 });
  assert.deepEqual(hybridA.plans, hybridB.plans);
  assert.equal(hybridA.diagnostics.nn, true);
  M.validatePlans(hybridA.plans);
});

// ---- UBNN v3 (custom games) ----

const W = 1000, H = 600, CX = 60 + W / 2, CY = 60 + H / 2;
// Integer manual formations keep every reflection exact in floating point.
function formation(team, count) {
  return Array.from({ length: count }, (_, k) => ({
    x: team === 0 ? 120 + 60 * (k % 4) : 2 * CX - (120 + 60 * (k % 4)),
    y: 100 + 70 * k
  }));
}
function customRules({ counts = [2, 5], goals = null, extra = {} } = {}) {
  const settings = {
    rink: { width: W, height: H, corner: 80 },
    goals: goals || { left: { width: 120, offset: 60, depth: 40, crease: 90 }, right: { width: 180, offset: -100, depth: 52, crease: 70 } },
    roster: { left: { count: counts[0], formation: formation(0, counts[0]) }, right: { count: counts[1], formation: formation(1, counts[1]) } },
    ...extra
  };
  const rules = Rules.resolve({ defaults: Rules.DEFAULTS, settings });
  assert.deepEqual(Rules.problems(rules.settings), []);
  return rules;
}
// Same rules with every goal offset and formation reflected about the rink's horizontal centre line.
function reflectRulesY(rules) {
  const s = rules.settings;
  const flipF = f => f && f.map(p => ({ x: p.x, y: 2 * CY - p.y }));
  return Rules.resolve({ ...rules, settings: {
    ...s,
    goals: { left: { ...s.goals.left, offset: -s.goals.left.offset }, right: { ...s.goals.right, offset: -s.goals.right.offset } },
    roster: { left: { ...s.roster.left, formation: flipF(s.roster.left.formation) }, right: { ...s.roster.right, formation: flipF(s.roster.right.formation) } }
  } });
}
// The game seen from the other end: goals, rosters and formations swap ends; no vertical change.
function mirrorRulesX(rules) {
  const s = rules.settings;
  const flipF = f => f && f.map(p => ({ x: 2 * CX - p.x, y: p.y }));
  return Rules.resolve({ ...rules, settings: {
    ...s,
    goals: { left: { ...s.goals.right }, right: { ...s.goals.left } },
    roster: { left: { count: s.roster.right.count, formation: flipF(s.roster.right.formation) }, right: { count: s.roster.left.count, formation: flipF(s.roster.left.formation) } }
  } });
}

// A busy mid-game position with integer coordinates and every per-skater state the encoder reads.
function customState(rules, seed = 5) {
  const st = X.makeMatchState(seed, rules);
  const layout = M.rosterLayout(rules);
  const random = C.randomSource(seed * 7 + 1);
  const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
  for (let i = 0; i < layout.skaters; i++) {
    Object.assign(st.bodies[i], {
      x: int(120, 1000), y: int(110, 610), vx: int(-300, 300), vy: int(-300, 300), omega: int(-12, 12),
      daze: 0.125 * (i % 3), meter: [100, 45, 82, 60][i % 4], holding: false, guarding: i === 1,
      personality: { aggression: i, creativity: 23 + i, teamwork: 44 - i, clutch: 63 - i }
    });
  }
  const ball = st.bodies[layout.ball];
  Object.assign(ball, { x: 575, y: 335, vx: 440, vy: -190, omega: 11, onFire: true, fireTicks: 30, pace: 860, strikerTeam: 0, openingShot: true });
  st.scores = [3, 1];
  st.clock = 2400;
  st.turn = 9;
  st.fouls = { crease: [true, false], corner: 1, cornerTurns: 1, cards: [], faceoff: false };
  return st;
}

// Reflects a state: `swap` exchanges the teams (team 0 bodies first), `fx` / `fy` reflect x and y.
function transformState(st, rules, { swap = false, fx = false, fy = false }) {
  const layout = M.rosterLayout(st.rules), out = structuredClone(st);
  out.rules = rules;
  const order = swap
    ? [...Array.from({ length: layout.counts[1] }, (_, k) => layout.starts[1] + k), ...Array.from({ length: layout.counts[0] }, (_, k) => k), layout.ball]
    : Array.from({ length: layout.total }, (_, k) => k);
  const fixBody = b => {
    const c = structuredClone(b);
    if (fx) { c.x = 2 * CX - c.x; c.vx = -c.vx; }
    if (fy) { c.y = 2 * CY - c.y; c.vy = -c.vy; }
    if (fx !== fy) c.omega = -c.omega;
    if (swap && c.team >= 0) c.team = 1 - c.team;
    if (c.team === -1) {
      if (swap && c.strikerTeam >= 0) c.strikerTeam = 1 - c.strikerTeam;
      if (c.stickOffset) c.stickOffset = { x: fx ? -c.stickOffset.x : c.stickOffset.x, y: fy ? -c.stickOffset.y : c.stickOffset.y };
    }
    return c;
  };
  out.bodies = order.map(i => fixBody(st.bodies[i]));
  out.stats = order.slice(0, -1).map(i => st.stats[i]);
  if (swap) {
    out.scores = [st.scores[1], st.scores[0]];
    out.fouls = { ...st.fouls, crease: [st.fouls.crease[1], st.fouls.crease[0]] };
  }
  if (st.fouls.corner !== null) out.fouls = { ...out.fouls, corner: st.fouls.corner ^ (fx ? 1 : 0) ^ (fy ? 2 : 0) };
  return out;
}

const HINTS = Object.freeze({ strikeOwn: 140, strikeOther: 310, coneOwn: 90, coneOther: 260 });
function encodeV3(state, team) {
  const cpu = C.forRules(state.rules);
  const obs = new Float32Array(C.NN_V3_INPUT_DIM), perm = new Array(8);
  cpu.encodeState(state, team, { ...HINTS, format: 3 }, obs, perm);
  return { obs, perm: Array.from(perm) };
}
function assertObs(actual, expected, flip = null, label = '') {
  const flipSet = new Set(flip || []);
  for (let k = 0; k < C.NN_V3_INPUT_DIM; k++) {
    const want = flipSet.has(k) ? -expected[k] : expected[k];
    assert.ok(Number.isFinite(actual[k]) && actual[k] === want, `${label} obs[${k}]: ${actual[k]} vs ${want}`);
  }
}

test('UBNN v3 layout, reflection lists and the X-mirror, 180-degree seat and vertical reflection identities', () => {
  for (const counts of [[2, 5], [1, 8], [8, 1]]) {
    const rules = customRules({ counts });
    const st = customState(rules, counts[0] * 10 + counts[1]);
    const base0 = encodeV3(st, 0), base1 = encodeV3(st, 1);
    // Every own and opposing slot is filled exactly once; the rest are empty and all-zero.
    for (const [team, enc] of [[0, base0], [1, base1]]) {
      const n = counts[team];
      assert.deepEqual(enc.perm.slice(0, n).sort((a, b) => a - b), Array.from({ length: n }, (_, k) => k), `${counts} perm`);
      assert.ok(enc.perm.slice(n).every(v => v === -1));
      for (let r = 0; r < 16; r++) {
        const filled = r < 8 ? r < n : r - 8 < counts[1 - team];
        assert.equal(enc.obs[r * 52], filled ? 1 : 0);
        if (!filled) assert.ok(enc.obs.slice(r * 52, r * 52 + 52).every(v => v === 0));
      }
    }

    // Horizontal mirror: the teams swap ends, goals keep their offsets. Seat 1 sees what seat 0 saw.
    const mx = transformState(st, mirrorRulesX(rules), { swap: true, fx: true });
    assert.deepEqual(encodeV3(mx, 1).perm, base0.perm);
    assertObs(encodeV3(mx, 1).obs, base0.obs, null, `${counts} X-mirror seat 1`);
    assertObs(encodeV3(mx, 0).obs, base1.obs, null, `${counts} X-mirror seat 0`);

    // A seat-1 view (M.rulesForSeat rotates 180 degrees) is the seat-0 encoding composed with the vertical reflection.
    const rotated = transformState(st, M.rulesForSeat(rules, 1), { swap: true, fx: true, fy: true });
    assert.deepEqual(encodeV3(rotated, 1).perm, base0.perm);
    assertObs(encodeV3(rotated, 1).obs, base0.obs, C.Y_FLIP_OBS_V3, `${counts} seat rotation`);

    // Vertical reflection with the goals and formations reflected too.
    const ry = transformState(st, reflectRulesY(rules), { fy: true });
    assertObs(encodeV3(ry, 0).obs, base0.obs, C.Y_FLIP_OBS_V3, `${counts} Y team 0`);
    assertObs(encodeV3(ry, 1).obs, base1.obs, C.Y_FLIP_OBS_V3, `${counts} Y team 1`);
  }

  // Policy targets: X-mirror (angle -> pi - angle, spin -> -spin) is exact; Y reflection negates Y_FLIP_POL_V3.
  const plans = [
    { angle: 0.42, power: 0.88, spin: -0.65, superArm: true, guard: false },
    { angle: 5.75, power: 0.55, spin: 0.40, superArm: false, guard: false },
    { angle: 0, power: 0, spin: 0, superArm: false, guard: true }
  ];
  const perm = [2, 0, 1, -1, -1, -1, -1, -1];
  const enc0 = C.encodePlansV3(plans, 0, perm, new Float32Array(48));
  const enc1 = C.encodePlansV3(plans.map(p => p.guard ? p : { ...p, angle: Math.PI - p.angle, spin: -p.spin }), 1, perm, new Float32Array(48));
  const encY = C.encodePlansV3(plans.map(p => p.guard ? p : { ...p, angle: -p.angle, spin: -p.spin }), 0, perm, new Float32Array(48));
  const polFlip = new Set(C.Y_FLIP_POL_V3);
  for (let k = 0; k < 48; k++) {
    assert.ok(Math.abs(enc0[k] - enc1[k]) < 1e-6, `plan[${k}] X-mirror`);
    assert.ok(Math.abs((polFlip.has(k) ? -enc0[k] : enc0[k]) - encY[k]) < 1e-6, `plan[${k}] Y reflection`);
    if (k >= 18) assert.equal(enc0[k], 0, `empty policy slot ${k}`);
  }
});

test('UBNN v3 weights decode one legal move per controllable ubu and never emit disabled actions', t => {
  t.after(() => C.clearWeights());
  const v3 = C.parseWeights(buildSyntheticUbnnBuffer(32, P.VERSION, 11, { format: 3 }));
  assert.equal(v3.format, 3);
  assert.equal(v3.rulesDefaults, Rules.DEFAULTS);
  assert.equal(v3.capabilitiesMask, C.NN_CAPS.all);
  assert.equal(v3.polOut.length, 48);
  assert.equal(C.parseWeights(buildSyntheticUbnnBuffer(32, P.VERSION + 1, 11, { format: 3 })), null);
  assert.throws(() => C.parseWeights(buildSyntheticUbnnBuffer(32, P.VERSION, 11, { format: 3 }).slice(0, 4000)), /Truncated/);

  // Model routing: v2 specialists only the standard 3v3 game; v3 what its capabilities cover.
  const v2 = C.parseWeights(buildSyntheticUbnnBuffer(32));
  const eightAside = customRules({ counts: [8, 8] });
  assert.equal(C.modelSupportsRules(v2, Rules.builtIn('pulse')), true);
  assert.equal(C.modelSupportsRules(v2, eightAside), false);
  assert.equal(C.modelSupportsRules(v3, eightAside), true);
  assert.equal(C.modelSupportsRules(v3, Rules.builtIn('classic-pulse-blitz')), true);
  const noRink = C.parseWeights(buildSyntheticUbnnBuffer(32, P.VERSION, 11, { format: 3, capabilities: C.NN_CAPS.all & ~C.NN_CAPS.rink }));
  assert.equal(C.modelSupportsRules(noRink, eightAside), false);
  const bigTeamsStandardRink = Rules.resolve({ defaults: Rules.DEFAULTS, settings: { roster: { left: { count: 6, formation: null }, right: { count: 6, formation: null } } } });
  assert.equal(C.modelSupportsRules(noRink, bigTeamsStandardRink), true);

  const onlyPlan = (state, team, model = v3) => {
    const res = C.plan(state, team, { level: 'hard', nn: 'only', nnModel: model, seed: 3 });
    assert.equal(res.diagnostics.nn, 'only');
    const count = M.rosterLayout(state.rules).counts[team];
    assert.equal(res.plans.length, count);
    M.validatePlans(res.plans, count);
    return res.plans;
  };

  // The eighth slot of an 8v8 on an asymmetric offset-goal rink gets its own legal neural move, for both seats.
  const st8 = customState(eightAside, 88);
  const mover = C.parseWeights(buildSyntheticUbnnBuffer(32, P.VERSION, 11, { format: 3, bias: [0, 0, 4, 0, 0, -8] }));
  for (const team of [0, 1]) {
    const plans = onlyPlan(st8, team, mover);
    assert.ok(plans[7].power > 0 && plans[7].angle >= 0 && plans[7].angle < 2 * Math.PI, `8v8 team ${team} slot 8`);
  }
  // Each seat of an uneven match.
  for (const counts of [[1, 8], [8, 1]]) {
    const st = customState(customRules({ counts }), 7);
    for (const team of [0, 1]) onlyPlan(st, team);
  }

  // Penalized and Knockout-stunned slots hold, and stay held through a multi-turn sentence.
  const held = customState(eightAside, 9);
  Object.assign(held.bodies[2], { carded: true, stunned: true, penaltyTurns: 3 });
  Object.assign(held.bodies[5], { stunned: true, stunTurns: 2 });
  const heldPlans = onlyPlan(held, 0);
  for (const i of [2, 5]) assert.deepEqual(heldPlans[i], { angle: 0, power: 0, spin: 0, superArm: false, guard: false });
  const obs = encodeV3(held, 0).obs, perm = encodeV3(held, 0).perm;
  for (const i of [2, 5]) assert.equal(obs[perm.indexOf(i) * 52 + 1], 0, 'canAct mask');
  // Settled projection: a three-turn card still sits out next turn.
  const cpu = C.forRules(eightAside), proj = new Float32Array(944), projPerm = new Array(8);
  cpu.encodeState(held, 0, { ...HINTS, format: 3, zeroSettledVel: true }, proj, projPerm);
  assert.equal(proj[projPerm.indexOf(2) * 52 + 7], 1, 'projected card');
  assert.equal(proj[projPerm.indexOf(5) * 52 + 8], 1, 'projected stun');

  // Guard disabled: a policy that always wants Guard never emits it.
  const guardHappy = C.parseWeights(buildSyntheticUbnnBuffer(32, P.VERSION, 11, { format: 3, bias: [0, 0, 0.8, 0, 0, 8] }));
  const noGuard = customRules({ counts: [4, 4], extra: { mechanics: { guard: { enabled: false } } } });
  for (const team of [0, 1]) assert.ok(onlyPlan(customState(noGuard, 4), team, guardHappy).every(p => !p.guard), 'no Guard');
  const withGuard = customRules({ counts: [4, 4] });
  assert.ok(onlyPlan(customState(withGuard, 4), 0, guardHappy).some(p => p.guard), 'Guard when enabled');

  // A disabled individual Super never arms, an enabled one does, and a lowered threshold arms early.
  const superHappy = C.parseWeights(buildSyntheticUbnnBuffer(32, P.VERSION, 11, { format: 3, bias: [0, 0, 0.8, 0, 8, -8] }));
  const supers = customRules({ counts: [2, 2], extra: { supers: { enabled: true, magnet: { enabled: false }, meter: { threshold: 60 } } } });
  const sst = customState(supers, 12);
  const W0 = M.physics(P, supers);
  Object.assign(sst.bodies[0], { equippedSuper: { ...W0.SUPERS[4] }, meter: 100 }); // Magnet: disabled
  Object.assign(sst.bodies[1], { equippedSuper: { ...W0.SUPERS[3] }, meter: 65 }); // Cannonball over the 60% threshold
  const superPlans = onlyPlan(sst, 0, superHappy);
  assert.equal(superPlans[0].superArm, false, 'disabled Magnet');
  assert.equal(superPlans[1].superArm, true, 'Cannonball at a lowered threshold');
  M.resolveTurn(P, sst, [...superPlans, ...M.idlePlans(2)], { effects: false });

  // Hybrid Ballistic search runs both neural paths on a custom game.
  const hybrid = C.plan(st8, 1, { level: 'ballistic', nnModel: v3, seed: 4, candidates: 12, counterBudget: 0, lookaheadTop: 0, tracePolicy: true });
  assert.equal(hybrid.diagnostics.level, 'ballistic');
  assert.equal(hybrid.diagnostics.nnFormat, 3);
  assert.ok(hybrid.diagnostics.policy.proposals.length > 0 && hybrid.diagnostics.nnEvaluations > 0);
  M.validatePlans(hybrid.plans, 8);
  // The v2 specialists never play custom rules: Ballistic falls back to God.
  assert.equal(C.plan(st8, 1, { level: 'ballistic', nnModel: v2, seed: 4, candidates: 6, counterBudget: 0, lookaheadTop: 0 }).diagnostics.level, 'god');
});

function startCpuWorker(assets) {
  const requests = [];
  let message, modelWidth;
  const self = { postMessage(data) { message = data; } };
  const source = fs.readFileSync(path.resolve(__dirname, '../web/ububall-cpu-worker.js'), 'utf8');
  vm.runInNewContext(source, {
    self, importScripts() {}, ububallMatch: M,
    ububallCPU: {
      ...C,
      plan(state, team, config) {
        modelWidth = config.nnModel?.H;
        return C.plan(state, team, config);
      }
    },
    async fetch(url) {
      const name = url.replace(/^assets\//, '');
      requests.push(name);
      return { ok: Object.hasOwn(assets, name), async arrayBuffer() { return assets[name]; } };
    }
  });
  const rulesOf = game => typeof game === 'string' ? Rules.builtIn(game) : game;
  return {
    requests,
    async probe(game) {
      await self.onmessage({ data: { checkNeuralWeights: true, rules: structuredClone(rulesOf(game)) } });
      return message.hasNeuralWeights;
    },
    async plan(game, level) {
      const rules = rulesOf(game);
      const state = typeof game === 'string' ? S.initialState(1, game) : X.makeMatchState(1, rules);
      const data = { state: structuredClone(state), config: { level, candidates: 1, counterBudget: 0, lookaheadTop: 0 } };
      await self.onmessage({ data });
      return { level: message.result.diagnostics.level, modelWidth };
    }
  };
}

test('CPU worker routes specialist and custom weights by rules and falls back cleanly on corrupt, stale or uncovering weights', async () => {
  const standard = 'ububall-net-standard.bin', pulse = 'ububall-net-pulse.bin', general = 'ububall-net.bin', custom = 'ububall-net-custom.bin';
  const v3 = (width, capabilities = C.NN_CAPS.all) => buildSyntheticUbnnBuffer(width, P.VERSION, 77, { format: 3, capabilities });
  const uneven = customRules({ counts: [1, 8] });
  const worker = startCpuWorker({
    [standard]: buildSyntheticUbnnBuffer(32),
    [pulse]: buildSyntheticUbnnBuffer(48),
    [general]: buildSyntheticUbnnBuffer(64),
    [custom]: v3(40)
  });
  await worker.plan('standard', 'god');
  assert.deepEqual(worker.requests, [], 'heuristic requests skip weight loading');
  assert.deepEqual(await worker.plan('standard', 'ballistic'), { level: 'ballistic', modelWidth: 32 });
  assert.deepEqual(await worker.plan('pulse', 'ballistic'), { level: 'ballistic', modelWidth: 48 });
  assert.deepEqual(await worker.plan('classic-pulse-blitz', 'ballistic'), { level: 'ballistic', modelWidth: 48 });
  assert.deepEqual(await worker.plan('classic-blitz', 'ballistic'), { level: 'ballistic', modelWidth: 32 });
  assert.equal(await worker.probe('standard'), true);
  assert.equal(await worker.probe('pulse'), true);
  assert.deepEqual(worker.requests, [standard, pulse]);
  // Custom rules go to the custom model only.
  assert.equal(await worker.probe(uneven), true);
  assert.deepEqual(await worker.plan(uneven, 'ballistic'), { level: 'ballistic', modelWidth: 40 });
  assert.deepEqual(worker.requests, [standard, pulse, custom]);

  const valid = buildSyntheticUbnnBuffer();
  const invalid = valid.slice(0);
  new DataView(invalid).setUint16(16, 0x7e00, true);
  const fallback = startCpuWorker({ [standard]: invalid, [general]: buildSyntheticUbnnBuffer(64) });
  assert.equal(await fallback.probe('standard'), true);
  assert.equal(await fallback.probe('pulse'), true);
  assert.deepEqual(await fallback.plan('standard', 'ballistic'), { level: 'ballistic', modelWidth: 64 });
  assert.deepEqual(await fallback.plan('pulse', 'ballistic'), { level: 'ballistic', modelWidth: 64 });
  assert.equal(await fallback.probe(uneven), false);
  assert.deepEqual(await fallback.plan(uneven, 'ballistic'), { level: 'god', modelWidth: undefined });
  assert.deepEqual(fallback.requests, [standard, general, pulse, custom]);

  const missing = startCpuWorker({ [standard]: valid, [pulse]: buildSyntheticUbnnBuffer(48, P.VERSION + 1), [general]: invalid, [custom]: v3(40, C.NN_CAPS.all & ~C.NN_CAPS.rosters) });
  assert.equal(await missing.probe('standard'), true);
  // The custom model also plays the standard game when it is the only model there.
  assert.equal(await missing.probe('pulse'), true);
  assert.deepEqual(await missing.plan('pulse', 'ballistic'), { level: 'ballistic', modelWidth: 40 });
  // ...but not rules outside its declared capabilities.
  assert.equal(await missing.probe(uneven), false);
  assert.deepEqual(await missing.plan(uneven, 'ballistic'), { level: 'god', modelWidth: undefined });
  assert.deepEqual(missing.requests, [standard, pulse, general, custom]);

  // End-to-end client + worker soft cancellation keeps loaded Ballistic weights cached without re-fetching.
  const createClient = require('../web/ububall-cpu-client.js');
  let spawns = 0;
  const liveClient = createClient(() => {
    spawns++;
    const handle = { postMessage(msg) { void workerSelf.onmessage({ data: msg }); }, terminate() { this.terminated = true; } };
    const workerSelf = { postMessage(reply) { queueMicrotask(() => handle.onmessage?.({ data: reply })); } };
    const src = fs.readFileSync(path.resolve(__dirname, '../web/ububall-cpu-worker.js'), 'utf8');
    vm.runInNewContext(src, {
      self: workerSelf, importScripts() {}, ububallMatch: M, ububallCPU: C,
      async fetch(url) {
        const name = url.replace(/^assets\//, '');
        liveRequests.push(name);
        return { ok: name === standard, async arrayBuffer() { return valid; } };
      }
    });
    return handle;
  });
  const liveRequests = [];
  const p1 = liveClient.plan(S.initialState(3), { level: 'ballistic', seed: 3 });
  await new Promise(r => setTimeout(r, 15));
  const p2 = liveClient.plan(S.initialState(4), { level: 'ballistic', seed: 4, candidates: 4, counterBudget: 0, lookaheadTop: 0 });
  assert.equal(await p1, null);
  const res2 = await p2;
  assert.equal(res2.diagnostics.level, 'ballistic');
  assert.equal(spawns, 1, 'same worker kept alive across soft cancellation');
  assert.deepEqual(liveRequests, [standard], 'Ballistic weights fetched once and retained across cancel');
  liveClient.dispose();
});
test('paired two-worker MessageChannel Real-mode Ballistic match matches single-thread play, caches weights on both workers, and soft-cancels', async () => {
  const ububallSim = require('../shared/ububall-sim.js');
  const ububallReplay = require('../shared/ububall-replay.js');
  const ubu = require('../shared/ubu.js');
  const custom = 'ububall-net-custom.bin';
  const v3Buf = buildSyntheticUbnnBuffer(32, P.VERSION, 91, { format: 3, capabilities: C.NN_CAPS.all });
  const v3Model = C.parseWeights(v3Buf);

  const base = customRules({ counts: [1, 1] });
  const rules1v1 = M.checkRules({
    ...base,
    settings: { ...base.settings, victory: { ...base.settings.victory, goals: 1 } }
  });
  const teams = [
    [{ dna: ubu.toCode(await ubu.fromText('pair-left-0')), super: null }],
    [{ dna: ubu.toCode(await ubu.fromText('pair-right-0')), super: null }]
  ];

  function spawnVmWorker(label) {
    const fetches = [];
    let planCalls = 0;
    const listeners = new Set();
    const handle = {
      fetches,
      getPlanCalls: () => planCalls,
      onReply(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      postMessage(msg) { void workerSelf.onmessage({ data: msg }); }
    };
    const workerSelf = {
      postMessage(reply) {
        queueMicrotask(() => { for (const fn of [...listeners]) fn(reply); });
      }
    };
    const src = fs.readFileSync(path.resolve(__dirname, '../web/ububall-cpu-worker.js'), 'utf8');
    vm.runInNewContext(src, {
      self: workerSelf,
      importScripts() {},
      ububallPhysics: P,
      ububallMatch: M,
      ububallSim,
      ububallReplay,
      ububallCPU: {
        ...C,
        async planAsync(st, tm, cfg) {
          planCalls++;
          return C.planAsync(st, tm, cfg);
        }
      },
      async fetch(url) {
        const name = url.replace(/^assets\//, '');
        fetches.push(`${label}:${name}`);
        return { ok: name === custom, async arrayBuffer() { return v3Buf; } };
      }
    });
    return handle;
  }

  const lead = spawnVmWorker('lead');
  const partner = spawnVmWorker('partner');

  async function runPairedMatch(jobId, seed) {
    const ch = new MessageChannel();
    let liveMsg = null, turnMsgs = 0, finalMsg = null, partnerDone = false;
    return new Promise(resolve => {
      const checkDone = () => {
        if (finalMsg && partnerDone) {
          offLead();
          offPartner();
          resolve({ liveMsg, turnMsgs, finalMsg });
        }
      };
      const offPartner = partner.onReply(msg => {
        if (msg?.id === jobId && msg.partnerDone) { partnerDone = true; checkDone(); }
      });
      const offLead = lead.onReply(msg => {
        if (msg?.id !== jobId) return;
        if (msg.live) liveMsg = msg.live;
        else if (msg.turn) turnMsgs++;
        else { finalMsg = msg; checkDone(); }
      });
      partner.postMessage({ id: jobId, partnerPort: ch.port2 });
      lead.postMessage({
        id: jobId,
        partnerPort: ch.port1,
        match: {
          rules: rules1v1,
          teams,
          names: ['Saffron', 'Amethyst'],
          seed,
          cpu: [
            { level: 'ballistic', candidates: 4, counterBudget: 0, lookaheadTop: 0 },
            { level: 'ballistic', candidates: 4, counterBudget: 0, lookaheadTop: 0 }
          ]
        }
      });
    });
  }

  // Match 1: verify parallel execution across both workers and bit-exact parity with single-thread ububallSim.play.
  const m1 = await runPairedMatch(101, 0x13579bdf);
  const expected1 = ububallSim.play({
    rules: rules1v1,
    teams,
    names: ['Saffron', 'Amethyst'],
    seed: 0x13579bdf,
    record: { names: ['Saffron', 'Amethyst'] },
    cpu: [
      { level: 'ballistic', nnModel: v3Model, candidates: 4, counterBudget: 0, lookaheadTop: 0 },
      { level: 'ballistic', nnModel: v3Model, candidates: 4, counterBudget: 0, lookaheadTop: 0 }
    ]
  });
  assert.ok(m1.liveMsg);
  assert.equal(m1.turnMsgs, expected1.turns);
  assert.deepEqual(m1.finalMsg.result.scores, expected1.scores);
  assert.equal(m1.finalMsg.result.winner, expected1.winner);
  assert.equal(lead.getPlanCalls(), expected1.turns, 'lead worker planned Team 0 on every turn');
  assert.equal(partner.getPlanCalls(), expected1.turns, 'partner worker planned Team 1 on every turn');
  const pairedReplay = await ububallReplay.read(m1.finalMsg.file);
  const expectedReplay = await ububallReplay.read(await ububallReplay.write(expected1.replay));
  assert.deepEqual({ ...pairedReplay, recorded: null }, { ...expectedReplay, recorded: null });

  // Match 2 on the same warm pair: weights stay cached in both workers with zero extra fetches.
  const m2 = await runPairedMatch(102, 0x77771111);
  assert.ok(m2.finalMsg.result);
  assert.deepEqual(lead.fetches, [`lead:${custom}`], 'lead fetched Ballistic weights only once across matches');
  assert.deepEqual(partner.fetches, [`partner:${custom}`], 'partner fetched Ballistic weights only once across matches');

  // Mid-match soft cancel aborts both workers cleanly and keeps them reusable.
  const chCancel = new MessageChannel();
  let leadCancelled = false, partnerReleased = false;
  const cancelDone = new Promise(resolve => {
    const check = () => {
      if (leadCancelled && partnerReleased) { offL(); offP(); resolve(); }
    };
    const offP = partner.onReply(msg => { if (msg?.id === 103 && msg.partnerDone) { partnerReleased = true; check(); } });
    const offL = lead.onReply(msg => { if (msg?.id === 103 && msg.cancelled) { leadCancelled = true; check(); } });
  });
  partner.postMessage({ id: 103, partnerPort: chCancel.port2 });
  lead.postMessage({
    id: 103,
    partnerPort: chCancel.port1,
    match: {
      rules: Rules.builtIn('standard'),
      teams: [
        Array.from({ length: 3 }, () => ({ dna: teams[0][0].dna, super: null })),
        Array.from({ length: 3 }, () => ({ dna: teams[1][0].dna, super: null }))
      ],
      names: ['A', 'B'],
      seed: 99,
      cpu: ['god', 'god']
    }
  });
  await new Promise(r => setTimeout(r, 12));
  lead.postMessage({ cancel: 103 });
  partner.postMessage({ cancel: 103 });
  await cancelDone;
  assert.equal(leadCancelled, true);
  assert.equal(partnerReleased, true);
});

// ---- UBNN v4 (unified entity + cross-attention + cached Rules v6) ----

function buildSyntheticUbnnV4Buffer({
  He = C.NN_V4_ENTITY_HIDDEN,
  Ht = C.NN_V4_TRUNK_HIDDEN,
  heads = C.NN_V4_HEADS,
  physVersion = P.VERSION,
  rulesDefaults = Rules.DEFAULTS,
  capabilities = C.NN_CAPS.all,
  seed = 144,
  bias = [0, 0, 0.8, 0, 0, 0]
} = {}) {
  const U = C.NN_V4_UBU_DIM, L = C.NN_V4_LIVE_DIM, R = C.NN_V4_RULES_DIM;
  const V = C.NN_V4_VALUE_DIM, Pu = C.NN_V4_POLICY_PER_UBU;
  const header = 32;
  const blocks = [
    [U * He, 0.20], [He, 0], [He, 1], [He, 0],
    [He * He, 0.20], [He, 0], [He, 1], [He, 0],
    [R * He, 0.15],
    [L * He, 0.20], [He, 0], [He, 1], [He, 0],
    [He, 1], [He, 0],
    [He * 3 * He, 0.18], [3 * He, 0],
    [He * He, 0.18], [He, 0],
    [R * Ht, 0.15],
    [5 * He * Ht, 0.15], [Ht, 0], [Ht, 1], [Ht, 0],
    [Ht * Ht, 0.15], [Ht, 0], [Ht, 1], [Ht, 0],
    [Ht * Ht, 0.15], [Ht, 0], [Ht, 1], [Ht, 0],
    [Ht * V, 0.25], [V, 'valBias'],
    [(He + Ht) * He, 0.18], [He, 0], [He, 1], [He, 0],
    [He * Pu, 0.25], [Pu, 'polBias']
  ];
  const totalParams = blocks.reduce((acc, [n]) => acc + n, 0);
  const ab = new ArrayBuffer(header + totalParams * 2);
  const dv = new DataView(ab);
  dv.setUint32(0, C.NN_MAGIC, true);
  dv.setUint16(4, C.NN_FORMAT_V4, true);
  dv.setUint16(6, U, true);
  dv.setUint16(8, L, true);
  dv.setUint16(10, R, true);
  dv.setUint16(12, He, true);
  dv.setUint16(14, Ht, true);
  dv.setUint8(16, heads);
  dv.setUint8(17, C.NN_V4_TRUNK_BLOCKS);
  dv.setUint8(18, V);
  dv.setUint8(19, Pu);
  dv.setUint32(20, physVersion, true);
  dv.setUint32(24, rulesDefaults, true);
  dv.setUint32(28, capabilities, true);

  const rng = C.randomSource(seed);
  const toF16Bits = val => {
    if (val === 0) return 0;
    const sign = val < 0 ? 0x8000 : 0;
    const av = Math.abs(val);
    const exp = Math.floor(Math.log2(av));
    const e = exp + 15;
    if (e <= 0) return sign;
    if (e >= 31) return sign | 0x7c00;
    const mant = Math.round((av / (2 ** exp) - 1) * 1024);
    return sign | (e << 10) | Math.min(1023, mant);
  };
  let idx = 0;
  for (const [count, kind] of blocks) {
    for (let i = 0; i < count; i++) {
      const val = kind === 0 ? 0
        : kind === 1 ? 1
        : kind === 'valBias' ? (i === 0 ? 0.15 : i === 1 ? -0.10 : i === 3 ? 0.20 : 0)
        : kind === 'polBias' ? bias[i]
        : (rng() - 0.5) * kind;
      dv.setUint16(header + (idx++) * 2, toF16Bits(val), true);
    }
  }
  assert.equal(idx, totalParams);
  return ab;
}

function encodeV4(state, team) {
  const cpu = C.forRules(state.rules);
  const obs = new Float32Array(C.NN_V4_OBS_DIM), perm = new Array(8);
  cpu.encodeState(state, team, { ...HINTS, format: 4 }, obs, perm);
  return { obs, perm: Array.from(perm) };
}

function assertObsV4(actual, expected, flip = null, label = '') {
  const flipSet = new Set(flip || []);
  for (let k = 0; k < C.NN_V4_OBS_DIM; k++) {
    const want = flipSet.has(k) ? -expected[k] : expected[k];
    assert.ok(Number.isFinite(actual[k]) && actual[k] === want, `${label} obs[${k}]: ${actual[k]} vs ${want}`);
  }
}

test('UBNN v4 binary budget, Rules v6 dribble/physics ratios, and X-mirror, seat-rotation, and Y-reflection symmetries', () => {
  const fullBuf = buildSyntheticUbnnV4Buffer();
  assert.equal(fullBuf.byteLength, 412596, 'exact 402.93 KiB default UBNN v4 binary budget');
  const fullModel = C.parseWeights(fullBuf);
  const bitwiseModel = C.parseWeights(fullBuf, { forceBitwise: true });
  assert.equal(fullModel.paramCount, 206282);
  assert.deepEqual(Array.from(fullModel.u1W.slice(0, 64)), Array.from(bitwiseModel.u1W.slice(0, 64)));
  assert.equal(C.parseWeights(buildSyntheticUbnnV4Buffer({ physVersion: P.VERSION + 1 })), null);
  assert.throws(() => C.parseWeights(fullBuf.slice(0, 8000)), /Truncated UBNN v4/);

  // Built-in Standard rules have 0 physics deviation (familiarity = 1); stacked extreme rules damp smoothly.
  const stdInfo = C.rulesInfoV4(Rules.builtIn('standard'));
  assert.equal(stdInfo.ruleDistance, 0);
  assert.equal(stdInfo.familiarity, 1);
  const wildRules = Rules.resolve({
    defaults: Rules.DEFAULTS,
    settings: {
      ice: { ballFriction: 0, ubuFriction: 25 },
      ball: { radius: 8, mass: 0.25, bounce: 1.5, curve: 0.22 },
      ubu: { radius: 38, launch: 1800, maxSpin: 60, curve: 0.22 },
      mechanics: { dribble: { enabled: false }, guard: { enabled: false } }
    }
  });
  const wildInfo = C.rulesInfoV4(wildRules);
  assert.ok(wildInfo.ruleDistance > 0.8 && wildInfo.familiarity < 0.85, 'extreme physics triggers familiarity damping');

  for (const counts of [[2, 5], [1, 8], [8, 1]]) {
    const rules = customRules({ counts });
    const st = customState(rules, counts[0] * 10 + counts[1]);
    const layout = M.rosterLayout(rules);
    const ball = st.bodies[layout.ball];
    // Exercise Rules v5-v6 Pocket Orbit, active pocketHip, and Wall Give-and-Go (`wallBanked` + `strikerSlot`).
    Object.assign(ball, { x: 420, y: 280, vx: 60, vy: -40, onFire: false, fireTicks: 0, strikerTeam: 0, strikerSlot: 0, wallBanked: true });
    Object.assign(st.bodies[0], { x: 384, y: 280, vx: 50, vy: -30, slot: 0, pocketTicks: 120, pocketHip: -0.75 });
    for (let i = 1; i < layout.skaters; i++) {
      st.bodies[i].x = 700 + (i % 4) * 55;
      st.bodies[i].y = 140 + (i % 5) * 85;
      st.bodies[i].slot = i < counts[0] ? i : i - counts[0];
    }

    const fixV4Body = (stIn, rulesOut, { swap = false, fx = false, fy = false }) => {
      const t = transformState(stIn, rulesOut, { swap, fx, fy });
      for (const b of t.bodies) {
        if (b.team >= 0 && fx !== fy && b.pocketHip) b.pocketHip = -b.pocketHip;
      }
      return t;
    };

    const base0 = encodeV4(st, 0), base1 = encodeV4(st, 1);
    assert.equal(base0.obs[25], 1, `${counts} skater 0 pocketEligible`);
    assert.ok(base0.obs[26] > 0 && base0.obs[27] !== 0, `${counts} active pocketTicks & pocketHip`);
    assert.equal(base0.obs[28], 1, `${counts} Wall Give-and-Go self-Snap ready`);

    const mx = fixV4Body(st, mirrorRulesX(rules), { swap: true, fx: true });
    assertObsV4(encodeV4(mx, 1).obs, base0.obs, null, `${counts} v4 X-mirror seat 1`);
    assertObsV4(encodeV4(mx, 0).obs, base1.obs, null, `${counts} v4 X-mirror seat 0`);

    const rotated = fixV4Body(st, M.rulesForSeat(rules, 1), { swap: true, fx: true, fy: true });
    assertObsV4(encodeV4(rotated, 1).obs, base0.obs, C.Y_FLIP_OBS_V4, `${counts} v4 seat rotation`);

    const ry = fixV4Body(st, reflectRulesY(rules), { fy: true });
    assertObsV4(encodeV4(ry, 0).obs, base0.obs, C.Y_FLIP_OBS_V4, `${counts} v4 Y team 0`);
    assertObsV4(encodeV4(ry, 1).obs, base1.obs, C.Y_FLIP_OBS_V4, `${counts} v4 Y team 1`);
  }
});

test('UBNN v4 preserves skater permutation equivariance, cached-rules bit parity, and single-file universal worker routing', async t => {
  t.after(() => C.clearWeights());
  const v4Buf = buildSyntheticUbnnV4Buffer({ He: 32, Ht: 64, heads: 4, seed: 202, bias: [0, 0, 2.5, 0, 0, -4] });
  const v4 = C.parseWeights(v4Buf);

  // Cached rules projection (`forward(..., rules)`) is bit-for-bit identical to uncached raw-buffer inference.
  const rules4v3 = customRules({ counts: [4, 3] });
  const st = customState(rules4v3, 33);
  const { obs } = encodeV4(st, 0);
  const uncached = C.forward(obs, true, v4, null);
  const uncachedPol = Array.from(uncached.polOut);
  const cached = C.forward(obs, true, v4, rules4v3);
  assert.equal(cached.value, uncached.value);
  assert.equal(cached.nextValue, uncached.nextValue);
  assert.equal(cached.matchValue, uncached.matchValue);
  assert.deepEqual(Array.from(cached.polOut), uncachedPol);

  // Permuting own skaters [2, 0, 3, 1] and opposing skaters [2, 0, 1] (with their kickoff spots and stats)
  // keeps match value invariant and permutes each own skater's policy output 1-to-1 with zero slot-jumping.
  const ownPerm = [2, 0, 3, 1], oppPerm = [2, 0, 1];
  const f0 = rules4v3.settings.roster.left.formation, f1 = rules4v3.settings.roster.right.formation;
  const rulesPerm = Rules.resolve({
    ...rules4v3,
    settings: {
      ...rules4v3.settings,
      roster: {
        left: { count: 4, formation: ownPerm.map(i => f0[i]) },
        right: { count: 3, formation: oppPerm.map(i => f1[i]) }
      }
    }
  });
  const stPerm = structuredClone(st);
  stPerm.rules = rulesPerm;
  stPerm.bodies = [
    ...ownPerm.map((i, slot) => ({ ...structuredClone(st.bodies[i]), slot })),
    ...oppPerm.map((i, slot) => ({ ...structuredClone(st.bodies[4 + i]), slot })),
    structuredClone(st.bodies[7])
  ];
  stPerm.stats = [...ownPerm.map(i => st.stats[i]), ...oppPerm.map(i => st.stats[4 + i])];

  const outOrig = C.forward(encodeV4(st, 0).obs, true, v4, st.rules);
  const plansOrig = C.forRules(st.rules).decodePolicyPlans(outOrig.polOut, st, 0, null, false, 0);
  const valOrig = outOrig.value;
  const outPerm = C.forward(encodeV4(stPerm, 0).obs, true, v4, stPerm.rules);
  const plansPerm = C.forRules(stPerm.rules).decodePolicyPlans(outPerm.polOut, stPerm, 0, null, false, 0);

  assert.ok(Math.abs(outPerm.value - valOrig) < 1e-6, `value permutation invariance: ${outPerm.value} vs ${valOrig}`);
  for (let k = 0; k < 4; k++) {
    const a = plansPerm[k], b = plansOrig[ownPerm[k]];
    assert.ok(Math.abs(a.angle - b.angle) < 1e-5 && Math.abs(a.power - b.power) < 1e-5 && Math.abs(a.spin - b.spin) < 1e-5,
      `skater ${k} move equivariance`);
  }

  // A single universal `ububall-net.bin` (format 4) in the Web Worker serves Standard, Pulse, Classic-Blitz, 1v1, and 8v8.
  const singleWorker = startCpuWorker({ 'ububall-net.bin': v4Buf });
  for (const game of ['standard', 'pulse', 'classic-pulse-blitz', customRules({ counts: [1, 1] }), customRules({ counts: [8, 8] })]) {
    assert.equal(await singleWorker.probe(game), true);
    assert.deepEqual(await singleWorker.plan(game, 'ballistic'), { level: 'ballistic', modelWidth: 64 });
  }
  // Standard tries specialist first (404), Pulse tries specialist first (404), Custom tries custom first (404); ububall-net.bin fetched once!
  assert.equal(singleWorker.requests.filter(r => r === 'ububall-net.bin').length, 1);

  // Unified 40/40/20 curriculum stratifies cleanly across all 10 families and resolves problem-free Rules v6 states.
  const strataCounts = {};
  for (let i = 0; i < 50; i++) {
    const fam = X.stratifiedFamilyV4(i);
    strataCounts[fam] = (strataCounts[fam] || 0) + 1;
    const sampled = X.sampleUnifiedRuleset(100000 + i, fam);
    assert.equal(sampled.family, fam);
    assert.deepEqual(Rules.problems(sampled.rules.settings), []);
  }
  assert.equal(strataCounts.anchor_standard + strataCounts.anchor_pulse, 20, '40% core 3v3 anchor');
  assert.equal(strataCounts.chaos_kitchen_sink, 10, '20% multi-mutation chaos');
});
