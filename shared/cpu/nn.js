/* Team-canonical state encoder, policy move decoder, and fp16 inference (UBNN v2, v3, and unified entity v4). */
'use strict';
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const {
    P, M, Rules, HOLD, TWO_PI, RINK_LEFT, RINK_RIGHT, RINK_CX, RINK_CY, teamRange
  } = K;

  const NN_MAGIC = 0x4e4e4255; // ASCII "UBNN" little-endian
  const NN_FORMAT = 2;
  const SKATER_FLOATS = 47;
  const BALL_START = 6 * SKATER_FLOATS;
  const MATCH_START = BALL_START + 17;
  const NN_INPUT_DIM = MATCH_START + 16;
  const NN_HIDDEN_DIM = 256;
  const NN_VALUE_DIM = 3;
  const NN_POLICY_DIM = 18;
  const NN_ROW_FLOATS = NN_INPUT_DIM + NN_POLICY_DIM + 2; // nextGoal, turnsToGoal

  const SUPER_KEYS = Object.freeze({
    stalwart: 0, knockout: 1, sticky: 2, cannonball: 3,
    magnet: 4, colossus: 5, shockwave: 6, ghost: 7
  });

  // Exact signed indices negated under vertical reflection (y -> 600 - y)
  const Y_FLIP_OBS_INDICES = Object.freeze([
    ...Array.from({ length: 6 }, (_, i) => [1, 3, 4].map(k => i * SKATER_FLOATS + k)).flat(),
    BALL_START + 1, BALL_START + 3, BALL_START + 4, BALL_START + 16
  ]);
  const Y_FLIP_POL_INDICES = Object.freeze([1, 3, 7, 9, 13, 15]);

  // Loaded weights are shared by every world's CPU.
  const store = K.nnStore;
  const sharedObs = new Float32Array(NN_INPUT_DIM);
  const sharedPerm = [0, 1, 2];
  const sharedOppPerm = [0, 1, 2];

  // Zero-allocation role ordering ([attack, support, defend] in 0..2) matching constants.roles()
  function roleOrderFromCoords(bodies, team, slideX, slideY, bx, by, outPerm, projectSettled = false) {
    const base = team * 3;
    const goalX = team ? RINK_RIGHT : RINK_LEFT;
    let activeMask = 0;
    for (let i = 0; i < 3; i++) {
      const b = bodies[base + i];
      const active = projectSettled ? !b.stunnedNext : (!b.carded && !b.stunned);
      if (active) activeMask |= (1 << i);
    }
    const defMask = activeMask || 7;
    let def = -1, bestDefD = Infinity;
    for (let i = 0; i < 3; i++) {
      if (!(defMask & (1 << i))) continue;
      const x = slideX ? slideX[base + i] : bodies[base + i].x;
      const y = slideY ? slideY[base + i] : bodies[base + i].y;
      const d = Math.hypot(x - goalX, y - RINK_CY);
      if (d < bestDefD) { bestDefD = d; def = i; }
    }
    let restMask = activeMask & ~(1 << def);
    if (!restMask) restMask = 7 & ~(1 << def);
    let atk = -1, bestAtkD = Infinity;
    for (let i = 0; i < 3; i++) {
      if (!(restMask & (1 << i))) continue;
      const x = slideX ? slideX[base + i] : bodies[base + i].x;
      const y = slideY ? slideY[base + i] : bodies[base + i].y;
      const d = Math.hypot(x - bx, y - by);
      if (d < bestAtkD) { bestAtkD = d; atk = i; }
    }
    const sup = 3 - def - atk;
    outPerm[0] = atk;
    outPerm[1] = sup;
    outPerm[2] = def;
    return outPerm;
  }

  function roleOrderIndices(stateLike, team, outPerm = [0, 1, 2]) {
    const ball = stateLike.bodies[6];
    return roleOrderFromCoords(stateLike.bodies, team, null, null, ball.x, ball.y, outPerm);
  }

  function writeSkaterFeatures(b, raw, dir, classic, sx, sy, projectSettled, out, base) {
    out[base] = dir * (sx - RINK_CX) / 440;
    out[base + 1] = (sy - RINK_CY) / 240;
    out[base + 2] = dir * (projectSettled ? 0 : (b.vx || 0)) / 720;
    out[base + 3] = (projectSettled ? 0 : (b.vy || 0)) / 720;
    out[base + 4] = dir * (projectSettled ? 0 : (b.omega || 0)) / 20;
    const carded = projectSettled ? false : Boolean(b.carded);
    const stunned = projectSettled ? Boolean(b.stunnedNext) : Boolean(b.stunned);
    out[base + 5] = carded ? -1 : stunned ? 0 : 1;
    out[base + 6] = carded ? 1 : 0;
    out[base + 7] = stunned ? 1 : 0;
    out[base + 8] = (b.daze || 0) / 0.4;
    let meter = b.meter || 0;
    if (projectSettled && !classic && (b.superActive || b.usedSuperThisTurn) && !b.superRefunded) {
      const bonusRefund = b.equippedSuper?.bonusRefund ?? b.superBonusRefund ?? 0;
      const whiff = !b.superHit ? (P.SUPER?.whiffRefund ?? 25) : 0;
      meter = Math.min(100, meter + bonusRefund + whiff);
    }
    out[base + 9] = classic ? 0 : meter / 100;
    out[base + 10] = (!projectSettled && b.holding) ? 1 : 0;
    out[base + 11] = (!projectSettled && b.guarding) ? 1 : 0;
    out[base + 12] = projectSettled ? 0 : (b.ironCooldownTicks || 0) / 48;
    out[base + 13] = (!projectSettled && !classic && b.superActive) ? Math.min(1, (b.superTicks || 360) / 720) : 0;

    out[base + 14] = ((b.baseRadius ?? b.radius ?? 25) - 25) / 12.5;
    out[base + 15] = ((b.baseMass ?? b.mass ?? 3) - 3) / 1.5;
    out[base + 16] = (P.launchSpeed(b) - 720) / 360;
    out[base + 17] = ((b.baseReach ?? b.reach ?? 25) - 25) / 12.5;
    out[base + 18] = (b.power ?? 1) - 1;
    out[base + 19] = (b.curveMult ?? 1) - 1;

    for (let s = 0; s < 8; s++) out[base + 20 + s] = 0;
    if (!classic && b.equippedSuper) {
      const rawId = b.equippedSuper.id;
      const sId = Number.isInteger(rawId) && rawId >= 0 && rawId < 8 ? rawId : SUPER_KEYS[b.equippedSuper.key];
      if (Number.isInteger(sId)) {
        const lvl = b.equippedSuper.level || 1;
        const activeBonus = (!projectSettled && SUPER_KEYS[b.superActive] === sId) ? 0.2 : 0;
        out[base + 20 + sId] = 0.6 + 0.1 * lvl + activeBonus;
      }
    }
    out[base + 28] = (b.baseFriction ?? b.friction ?? 150) / 150 - 1;
    out[base + 29] = (b.maxSpin ?? P.BASE_MAX_SPIN) / P.BASE_MAX_SPIN - 1;
    out[base + 30] = (b.grip ?? 0.3) / 0.3 - 1;
    out[base + 31] = (b.baseBounciness ?? b.bounciness ?? 1) - 1;
    out[base + 32] = (b.baseStrength ?? b.strength ?? 1) - 1;
    out[base + 33] = (b.baseStability ?? b.stability ?? 1) - 1;
    out[base + 34] = classic ? 0 : M.superStat(P, raw?.efficiency) - 1;
    out[base + 35] = (b.synergyMult ?? 1) - 1;
    out[base + 36] = (b.chemistryMult ?? 1) - 1;
    const personality = b.personality;
    out[base + 37] = (personality?.aggression ?? 31.5) / 63;
    out[base + 38] = (personality?.creativity ?? 31.5) / 63;
    out[base + 39] = (personality?.teamwork ?? 31.5) / 63;
    out[base + 40] = (personality?.clutch ?? 31.5) / 63;
    out[base + 41] = (!projectSettled && b.stunnedNext) ? 1 : 0;
    out[base + 42] = (!projectSettled && b.ironGuard) ? 1 : 0;
    out[base + 43] = (!projectSettled && !classic) ? (b.superHoldTicks || 0) / 480 : 0;
    out[base + 44] = (!projectSettled && !classic && b.shockwaveFired) ? 1 : 0;
    out[base + 45] = (!projectSettled && !classic && b.usedSuperThisTurn) ? 1 : 0;
    out[base + 46] = classic ? 0 : (b.superBonusRefund || 0) / 20;
  }

  /**
   * Encodes any match state (or rollout projected state) into a canonical observation
   * where `team` always attacks toward +x, with zero heap allocations.
   */
  function encodeObservation(bodies, fouls, team, hints, out = null, permOut = null) {
    if (hints?.format === NN_FORMAT_V4) return encodeObservationV4(bodies, fouls, team, hints, out || sharedObsV4, permOut || sharedPermV4);
    if (hints?.format === NN_FORMAT_V3) return encodeObservationV3(bodies, fouls, team, hints, out || sharedObsV3, permOut || sharedPermV3);
    out ||= sharedObs;
    permOut ||= sharedPerm;
    const dir = team === 0 ? 1 : -1;
    const rules = hints?.rules;
    const classic = hints?.classic !== undefined ? Boolean(hints.classic) : Boolean(rules && !M.supersOn(rules));
    const pulse = hints?.pulse !== undefined ? Boolean(hints.pulse) : Boolean(rules && M.timedTurns(rules));

    const slideX = hints?.slideX || null;
    const slideY = hints?.slideY || null;
    const projectSettled = Boolean(hints?.zeroSettledVel);

    const ball = bodies[6];
    const bx = hints?.pbx !== undefined ? hints.pbx : ball.x;
    const by = hints?.pby !== undefined ? hints.pby : ball.y;

    roleOrderFromCoords(bodies, team, slideX, slideY, bx, by, permOut, projectSettled);
    roleOrderFromCoords(bodies, 1 - team, slideX, slideY, bx, by, sharedOppPerm, projectSettled);

    const ownStart = team * 3, oppStart = (1 - team) * 3;
    const stats = hints?.stats;
    for (let r = 0; r < 6; r++) {
      const idx = r < 3 ? ownStart + permOut[r] : oppStart + sharedOppPerm[r - 3];
      const b = bodies[idx];
      const sx = slideX ? slideX[idx] : b.x;
      const sy = slideY ? slideY[idx] : b.y;
      writeSkaterFeatures(b, stats?.[idx], dir, classic, sx, sy, projectSettled, out, r * SKATER_FLOATS);
    }

    const bvx = projectSettled ? 0 : (ball.vx || 0);
    const bvy = projectSettled ? 0 : (ball.vy || 0);
    const bom = projectSettled ? 0 : (ball.omega || 0);
    const ownGoalX = team ? RINK_RIGHT : RINK_LEFT;
    const oppGoalX = RINK_LEFT + RINK_RIGHT - ownGoalX;

    out[BALL_START] = dir * (bx - RINK_CX) / 440;
    out[BALL_START + 1] = (by - RINK_CY) / 240;
    out[BALL_START + 2] = dir * bvx / 1200;
    out[BALL_START + 3] = bvy / 1200;
    out[BALL_START + 4] = dir * bom / 20;
    out[BALL_START + 5] = (!projectSettled && ball.onFire) ? 1 : 0;
    out[BALL_START + 6] = projectSettled ? 0 : (ball.fireTicks || 0) / 60;
    out[BALL_START + 7] = projectSettled ? 0 : (ball.pace || 0) / 1200;
    out[BALL_START + 8] = projectSettled ? 0 : (ball.curveMult ?? 1) - 1;
    out[BALL_START + 9] = projectSettled ? 0 : (ball.strikerPower ?? 1) - 1;
    out[BALL_START + 10] = Math.hypot(oppGoalX - bx, RINK_CY - by) / 900;
    out[BALL_START + 11] = Math.hypot(ownGoalX - bx, RINK_CY - by) / 900;
    out[BALL_START + 12] = projectSettled ? 0 : (ball.strikerTeam === team ? 1 : ball.strikerTeam === 1 - team ? -1 : 0);
    out[BALL_START + 13] = projectSettled ? 0 : (ball.strikerSynergy ?? 1) - 1;
    out[BALL_START + 14] = (!projectSettled && ball.openingShot) ? 1 : 0;
    const stickOffset = (!projectSettled && ball.stickOffset && P.holder(bodies)) ? ball.stickOffset : null;
    out[BALL_START + 15] = stickOffset ? dir * stickOffset.x / 50 : 0;
    out[BALL_START + 16] = stickOffset ? stickOffset.y / 50 : 0;

    const scores = hints?.scores;
    const ownScore = scores?.[team] || 0, oppScore = scores?.[1 - team] || 0;
    const corner = fouls && fouls.corner !== null && fouls.corner !== undefined ? fouls.corner : M.cornerOf(P, bx, by);
    const inOwnCorner = corner !== null && ((corner & 1) === team) ? 1 : 0;
    const inOppCorner = corner !== null && ((corner & 1) !== team) ? 1 : 0;

    out[MATCH_START] = classic ? 1 : 0;
    out[MATCH_START + 1] = pulse ? 1 : 0;
    // Blitz only sets the human planning timer, not physics or match rules; keep 0 so Blitz shares trained weights.
    out[MATCH_START + 2] = 0;
    out[MATCH_START + 3] = (ownScore - oppScore) / 5;
    out[MATCH_START + 4] = Math.max(0, 4 - ownScore) / 4;
    out[MATCH_START + 5] = Math.max(0, 4 - oppScore) / 4;
    out[MATCH_START + 6] = Math.min(1, (hints?.roundTurns || 0) / (pulse ? 120 : 40));
    out[MATCH_START + 7] = fouls?.crease?.[team] ? 1 : 0;
    out[MATCH_START + 8] = fouls?.crease?.[1 - team] ? 1 : 0;
    out[MATCH_START + 9] = inOwnCorner;
    out[MATCH_START + 10] = inOppCorner;
    out[MATCH_START + 11] = Math.min(1, (fouls?.cornerTurns || 0) / 2);
    out[MATCH_START + 12] = Math.min(1, (hints?.strikeOwn ?? 300) / 600);
    out[MATCH_START + 13] = Math.min(1, (hints?.strikeOther ?? 300) / 600);
    out[MATCH_START + 14] = Math.min(1, (hints?.coneOwn ?? 300) / 600);
    out[MATCH_START + 15] = Math.min(1, (hints?.coneOther ?? 300) / 600);
    return out;
  }

  function encodeState(state, team, geomHints = null, out = null, permOut = null) {
    return encodeObservation(state.bodies, state.fouls, team, {
      rules: state.rules,
      stats: state.stats,
      scores: state.scores,
      roundTurns: state.roundTurns || 0,
      clock: state.clock || 0,
      turn: state.turn || 1,
      overtime: state.overtime || null,
      ...(geomHints || {})
    }, out, permOut);
  }

  function encodePlans(plans, team, perm, out, offset = 0) {
    const dir = team === 0 ? 1 : -1;
    for (let r = 0; r < 3; r++) {
      const m = plans[perm[r]] || HOLD;
      const base = offset + r * 6;
      const moving = !m.guard && (m.power || 0) > 0.01;
      out[base] = moving ? dir * Math.cos(m.angle || 0) : 1;
      out[base + 1] = moving ? Math.sin(m.angle || 0) : 0;
      out[base + 2] = m.guard ? 0 : Math.max(0, Math.min(1, m.power || 0));
      out[base + 3] = moving ? Math.max(-1, Math.min(1, dir * (m.spin || 0))) : 0;
      out[base + 4] = m.superArm ? 1 : 0;
      out[base + 5] = m.guard ? 1 : 0;
    }
    return out;
  }

  function sigmoid(x) {
    if (x >= 0) { const z = Math.exp(-x); return 1 / (1 + z); }
    const z = Math.exp(x);
    return z / (1 + z);
  }

  function decodePolicyPlans(polOut, state, team, perm, classic = false, jitter = 0, random = Math.random) {
    if (polOut.length === NN_V3_POLICY_DIM) return decodePolicyPlansV3(polOut, state, team, perm, classic, jitter, random);
    const dir = team === 0 ? 1 : -1;
    const ownStart = team * 3;
    const creaseWarned = Boolean(state.fouls?.crease?.[team]);
    const out = [HOLD, HOLD, HOLD];
    for (let r = 0; r < 3; r++) {
      const slot = perm[r];
      const b = state.bodies[ownStart + slot];
      if (!b || b.carded || b.stunned) {
        out[slot] = { ...HOLD };
        continue;
      }
      const base = r * 6;
      const cosA = polOut[base];
      const sinA = polOut[base + 1];
      const pwrProb = sigmoid(polOut[base + 2]);
      const spinRaw = Math.tanh(polOut[base + 3]);
      const supProb = sigmoid(polOut[base + 4]);
      const grdProb = sigmoid(polOut[base + 5]);

      const canSuper = !classic && (b.meter ?? 0) >= 100 && Boolean(b.equippedSuper);
      const isStalwart = canSuper && b.equippedSuper?.key?.toLowerCase() === 'stalwart';
      const superArm = canSuper && supProb > (jitter > 0 ? 0.5 + (random() - 0.5) * jitter : 0.5);

      const forbidGuardInCrease = creaseWarned && M.inCrease(P, b, team) && !(superArm && isStalwart);
      if (grdProb > 0.52 && !forbidGuardInCrease) {
        out[slot] = { angle: 0, power: 0, spin: 0, superArm: Boolean(superArm && isStalwart), guard: true };
        continue;
      }
      let power = pwrProb;
      if (jitter > 0) power = Math.max(0, Math.min(1, power + (random() - 0.5) * jitter * 0.6));
      if (power < 0.03 && !forbidGuardInCrease) {
        out[slot] = { ...HOLD };
        continue;
      }
      if (forbidGuardInCrease && power < 0.25) power = 0.35;

      let angle = Math.atan2(sinA, dir * cosA);
      if (!Number.isFinite(angle)) angle = team ? Math.PI : 0;
      if (jitter > 0) angle += (random() - 0.5) * jitter * 0.45;
      angle = ((angle % TWO_PI) + TWO_PI) % TWO_PI;

      let spin = dir * spinRaw;
      if (jitter > 0) spin += (random() - 0.5) * jitter * 0.5;
      spin = Math.max(-1, Math.min(1, spin));

      out[slot] = { angle, power, spin, superArm, guard: false };
    }
    return out;
  }

  function decodeF16Slice(dv, byteOffset, count, forceBitwise = false) {
    const out = new Float32Array(count);
    const useNative = !forceBitwise && typeof dv.getFloat16 === 'function';
    for (let i = 0; i < count; i++) {
      const off = byteOffset + i * 2;
      if (useNative) { out[i] = dv.getFloat16(off, true); continue; }
      const u = dv.getUint16(off, true);
      const s = (u & 0x8000) ? -1 : 1, e = (u >> 10) & 0x1f, m = u & 0x03ff;
      out[i] = e === 0 ? s * 5.960464477539063e-8 * m
        : e === 31 ? (m ? NaN : s * Infinity)
        : s * (2 ** (e - 15)) * (1 + m / 1024);
    }
    return out;
  }

  function parseWeightsV4(dv, ab, opts) {
    if (ab.byteLength < 32) throw new Error('Truncated UBNN v4 header.');
    const U = dv.getUint16(6, true);
    const L = dv.getUint16(8, true);
    const R = dv.getUint16(10, true);
    const He = dv.getUint16(12, true);
    const Ht = dv.getUint16(14, true);
    const heads = dv.getUint8(16);
    const trunkBlocks = dv.getUint8(17);
    const valueDim = dv.getUint8(18);
    const policyPerUbu = dv.getUint8(19);
    const physVersion = dv.getUint32(20, true);
    const rulesDefaults = dv.getUint32(24, true);
    const capabilitiesMask = dv.getUint32(28, true);
    if (U !== NN_V4_UBU_DIM || L !== NN_V4_LIVE_DIM || R !== NN_V4_RULES_DIM ||
        He < 16 || He > 512 || Ht < 16 || Ht > 1024 || heads < 1 || (He % heads) !== 0 ||
        trunkBlocks !== 2 || valueDim !== NN_V4_VALUE_DIM || policyPerUbu !== NN_V4_POLICY_PER_UBU) {
      throw new Error('Unsupported UBNN v4 model shape.');
    }
    if (!opts.ignorePhysVersion && physVersion !== P.VERSION) return null;

    const polDim = MAX_SLOTS * policyPerUbu;
    const expectedParams =
      (U * He + He * 3) +
      (He * He + He * 3) +
      (R * He) +
      (L * He + He * 3) +
      (He * 2 + He * 3 * He + 3 * He + He * He + He) +
      (R * Ht) +
      (5 * He * Ht + Ht * 3) +
      2 * (Ht * Ht + Ht * 3) +
      (Ht * valueDim + valueDim) +
      ((He + Ht) * He + He * 3) +
      (He * policyPerUbu + policyPerUbu);
    if (ab.byteLength < 32 + expectedParams * 2) throw new Error('Truncated UBNN v4 weight file.');

    let off = 32;
    const take = n => {
      const arr = decodeF16Slice(dv, off, n, Boolean(opts.forceBitwise));
      if (!arr.every(Number.isFinite)) throw new Error('Non-finite UBNN weights.');
      off += n * 2;
      return arr;
    };
    const maxTok = 1 + 2 * MAX_SLOTS; // 17
    return {
      format: NN_FORMAT_V4,
      U, L, R, He, Ht, H: Ht, D: NN_V4_OBS_DIM,
      heads, headDim: He / heads, trunkBlocks, valueDim, policyPerUbu, polDim,
      physVersion, rulesDefaults, capabilitiesMask, paramCount: expectedParams,
      u1W: take(U * He), u1b: take(He), u1g: take(He), u1be: take(He),
      u2W: take(He * He), u2b: take(He), u2g: take(He), u2be: take(He),
      rCtxW: take(R * He),
      l1W: take(L * He), l1b: take(He), l1g: take(He), l1be: take(He),
      aLnG: take(He), aLnBe: take(He),
      aQkvW: take(He * 3 * He), aQkvB: take(3 * He),
      aOutW: take(He * He), aOutB: take(He),
      rTrkW: take(R * Ht),
      t0W: take(5 * He * Ht), t0b: take(Ht), t0g: take(Ht), t0be: take(Ht),
      t1W: take(Ht * Ht), t1b: take(Ht), t1g: take(Ht), t1be: take(Ht),
      t2W: take(Ht * Ht), t2b: take(Ht), t2g: take(Ht), t2be: take(Ht),
      vW: take(Ht * valueDim), vb: take(valueDim),
      ...(() => { const p1W = take((He + Ht) * He); return { p1W, p1WTrunk: p1W.subarray(He * He), p1b: take(He), p1g: take(He), p1be: take(He) }; })(),
      p2W: take(He * policyPerUbu), p2b: take(policyPerUbu),
      // Pre-allocated zero-GC working buffers and per-ruleset cached projections.
      rulesProjCache: new WeakMap(),
      rCtxScratch: new Float32Array(He),
      rTrkScratch: new Float32Array(Ht),
      tokPre: new Float32Array(maxTok * He),
      tokMid: new Float32Array(He),
      tokNorm: new Float32Array(He),
      qkvBuf: new Float32Array(maxTok * 3 * He),
      attnScores: new Float64Array(maxTok),
      sumAcc64: new Float64Array(He),
      attnCat: new Float32Array(maxTok * He),
      tokPost: new Float32Array(maxTok * He),
      poolBuf: new Float32Array(5 * He),
      h0: new Float32Array(Ht),
      h1: new Float32Array(Ht),
      valLogits: new Float32Array(valueDim),
      polTrunkBase: new Float32Array(He),
      polHid: new Float32Array(He),
      polOut: new Float32Array(polDim)
    };
  }

  function parseWeights(bufferLike, opts = {}) {
    if (!bufferLike) return null;
    const ab = bufferLike instanceof ArrayBuffer
      ? bufferLike
      : (ArrayBuffer.isView(bufferLike)
        ? bufferLike.buffer.slice(bufferLike.byteOffset, bufferLike.byteOffset + bufferLike.byteLength)
        : null);
    if (!ab || ab.byteLength < 16) throw new Error('Invalid UBNN weight buffer.');
    const dv = new DataView(ab);
    if (dv.getUint32(0, true) !== NN_MAGIC) throw new Error('Bad UBNN magic header.');
    const format = dv.getUint16(4, true);
    if (format === NN_FORMAT_V4) return parseWeightsV4(dv, ab, opts);
    const H = dv.getUint16(6, true);
    const D = dv.getUint16(8, true);
    const layers = dv.getUint16(10, true);
    const physVersion = dv.getUint32(12, true);
    // v2: 16-byte header, standard 3v3 specialists. v3: 24-byte header adding the rules defaults and capabilities.
    const v3 = format === NN_FORMAT_V3;
    if (!(format === NN_FORMAT && D === NN_INPUT_DIM) && !(v3 && D === NN_V3_INPUT_DIM) || layers !== 3 || H < 16 || H > 2048) {
      throw new Error('Unsupported UBNN model shape.');
    }
    const headerBytes = v3 ? 24 : 16;
    if (ab.byteLength < headerBytes) throw new Error('Truncated UBNN weight file.');
    const rulesDefaults = v3 ? dv.getUint32(16, true) : 1;
    const capabilitiesMask = v3 ? dv.getUint32(20, true) : 0;
    if (!opts.ignorePhysVersion && physVersion !== P.VERSION) {
      return null;
    }
    const polDim = v3 ? NN_V3_POLICY_DIM : NN_POLICY_DIM;
    const expectedParams =
      (D * H + H * 3) +
      2 * (H * H + H * 3) +
      (H * NN_VALUE_DIM + NN_VALUE_DIM) +
      (H * polDim + polDim);
    if (ab.byteLength < headerBytes + expectedParams * 2) {
      throw new Error('Truncated UBNN weight file.');
    }

    let off = headerBytes;
    const take = n => {
      const arr = decodeF16Slice(dv, off, n, Boolean(opts.forceBitwise));
      if (!arr.every(Number.isFinite)) throw new Error('Non-finite UBNN weights.');
      off += n * 2;
      return arr;
    };
    return {
      format, D, H, layers, physVersion, rulesDefaults, capabilitiesMask, polDim, paramCount: expectedParams,
      sW: take(D * H), sb: take(H), sg: take(H), sbe: take(H),
      b1W: take(H * H), b1b: take(H), b1g: take(H), b1be: take(H),
      b2W: take(H * H), b2b: take(H), b2g: take(H), b2be: take(H),
      vW: take(H * NN_VALUE_DIM), vb: take(NN_VALUE_DIM),
      pW: take(H * polDim), pb: take(polDim),
      h0: new Float32Array(H),
      h1: new Float32Array(H),
      valLogits: new Float32Array(NN_VALUE_DIM),
      polOut: new Float32Array(polDim)
    };
  }

  function loadWeights(bufferLike, opts = {}) {
    store.model = parseWeights(bufferLike, opts);
    return store.model;
  }

  function clearWeights() {
    store.model = null;
  }

  // The configured or loaded model; search checks it against the match rules (modelSupportsRules).
  function getModel(config = null) {
    if (config && config.nn === false) return null;
    if (config && config.nnModel) return config.nnModel;
    return store.model;
  }

  function hasWeights() {
    return store.model !== null;
  }

  function linearLnSilu(x, inDim, W, b, g, beta, out, residual) {
    const H = b.length;
    out.set(b);
    for (let i = 0; i < inDim; i++) {
      const xi = x[i];
      if (xi === 0) continue;
      const row = i * H;
      for (let j = 0; j < H; j++) out[j] += xi * W[row + j];
    }
    let mean = 0;
    for (let j = 0; j < H; j++) mean += out[j];
    mean /= H;
    let m2 = 0;
    for (let j = 0; j < H; j++) {
      const d = out[j] - mean;
      m2 += d * d;
    }
    const invStd = 1 / Math.sqrt(m2 / H + 1e-5);
    if (residual) {
      for (let j = 0; j < H; j++) {
        const z = (out[j] - mean) * invStd * g[j] + beta[j];
        out[j] = residual[j] + z / (1 + Math.exp(-z));
      }
    } else {
      for (let j = 0; j < H; j++) {
        const z = (out[j] - mean) * invStd * g[j] + beta[j];
        out[j] = z / (1 + Math.exp(-z));
      }
    }
  }

  function forward(obs, needPolicy = false, model = store.model, rules = null) {
    if (!model) return null;
    if (model.format === NN_FORMAT_V4) return forwardV4(obs, needPolicy, model, rules);
    const { D, H, h0, h1, valLogits, polOut } = model;
    linearLnSilu(obs, D, model.sW, model.sb, model.sg, model.sbe, h0, null);
    linearLnSilu(h0, H, model.b1W, model.b1b, model.b1g, model.b1be, h1, h0);
    linearLnSilu(h1, H, model.b2W, model.b2b, model.b2g, model.b2be, h0, h1);

    valLogits[0] = model.vb[0];
    valLogits[1] = model.vb[1];
    valLogits[2] = model.vb[2];
    const vW = model.vW;
    for (let i = 0; i < H; i++) {
      const hi = h0[i], r = i * 3;
      valLogits[0] += hi * vW[r];
      valLogits[1] += hi * vW[r + 1];
      valLogits[2] += hi * vW[r + 2];
    }
    const m = Math.max(valLogits[0], valLogits[1], valLogits[2]);
    const e0 = Math.exp(valLogits[0] - m);
    const e1 = Math.exp(valLogits[1] - m);
    const e2 = Math.exp(valLogits[2] - m);
    const invS = 1 / (e0 + e1 + e2);
    const pScore = e0 * invS, pConcede = e1 * invS, pDraw = e2 * invS;
    const value = pScore - pConcede;

    if (needPolicy) {
      polOut.set(model.pb);
      const pW = model.pW, PD = polOut.length;
      for (let i = 0; i < H; i++) {
        const hi = h0[i], r = i * PD;
        for (let j = 0; j < PD; j++) polOut[j] += hi * pW[r + j];
      }
    }
    return { value, pScore, pConcede, pDraw, polOut };
  }

  // ---------------------------------------------------------------------------------------------
  // UBNN v3 (NN_FORMAT = 3): custom games with 1..8 ubus per side. See docs/cpu-simulation.md.
  // Eight ranked slots per team [attacker, defender, support_0..support_5] with occupied/canAct
  // masks, both goals, effective rules, and live score/clock/turn/deuce/overtime context.
  // ---------------------------------------------------------------------------------------------
  const NN_FORMAT_V3 = 3;
  const MAX_SLOTS = 8;
  const SKATER_V3_FLOATS = 52;
  const BALL_V3_START = 2 * MAX_SLOTS * SKATER_V3_FLOATS; // 832
  const CONTEXT_V3_START = BALL_V3_START + 20; // 852
  const RULES_V3_START = CONTEXT_V3_START + 32; // 884
  const NN_V3_INPUT_DIM = RULES_V3_START + 60; // 944
  const NN_V3_POLICY_DIM = MAX_SLOTS * 6; // 48
  const NN_V3_ROW_FLOATS = NN_V3_INPUT_DIM + NN_V3_POLICY_DIM + 2; // outcome, turnsToResolution

  // ---------------------------------------------------------------------------------------------
  // UBNN v4 (NN_FORMAT = 4): Unified entity + cross-attention + cached-rules network.
  // Processes only active ubus on the ice (1..8 per team) in natural roster order with zero
  // role-slot jumping, caches static Rules v1..v6 + dribble + physics-feel projections once per
  // ruleset, and outputs 4 value logits [scoreNext, concedeNext, drawNext, winMatch] + direct
  // per-ubu moves [cos, sin, power, spin, super, guard].
  // ---------------------------------------------------------------------------------------------
  const NN_FORMAT_V4 = 4;
  const NN_V4_UBU_DIM = 64;
  const NN_V4_LIVE_DIM = 56;
  const NN_V4_RULES_DIM = 88;
  const NN_V4_ENTITY_HIDDEN = 64;
  const NN_V4_TRUNK_HIDDEN = 192;
  const NN_V4_HEADS = 4;
  const NN_V4_TRUNK_BLOCKS = 2;
  const NN_V4_VALUE_DIM = 4;
  const NN_V4_POLICY_PER_UBU = 6;
  const LIVE_V4_START = 2 * MAX_SLOTS * NN_V4_UBU_DIM; // 1024
  const RULES_V4_START = LIVE_V4_START + NN_V4_LIVE_DIM; // 1080
  const NN_V4_OBS_DIM = RULES_V4_START + NN_V4_RULES_DIM; // 1168
  const NN_V4_POLICY_DIM = MAX_SLOTS * NN_V4_POLICY_PER_UBU; // 48
  const NN_V4_ROW_FLOATS = NN_V4_OBS_DIM + NN_V4_POLICY_DIM + 4; // 1220: nextOutcome, secondsToRes, matchOutcome, ruleDistance

  const Y_FLIP_UBU_V4 = Object.freeze([7, 9, 10, 12, 14, 18, 20, 27]);
  const Y_FLIP_LIVE_V4 = Object.freeze([1, 3, 4, 11, 13, 18, 24, 28, 46]);
  const Y_FLIP_OBS_V4 = Object.freeze([
    ...Array.from({ length: 2 * MAX_SLOTS }, (_, s) => Y_FLIP_UBU_V4.map(k => s * NN_V4_UBU_DIM + k)).flat(),
    ...Y_FLIP_LIVE_V4.map(k => LIVE_V4_START + k)
  ]);
  const Y_FLIP_POL_V4 = Object.freeze([1, 3, 7, 9, 13, 15, 19, 21, 25, 27, 31, 33, 37, 39, 43, 45]);

  const NN_MAX_INPUT_DIM = Math.max(NN_INPUT_DIM, NN_V3_INPUT_DIM, NN_V4_OBS_DIM);
  // Capability bits a v3/v4 model declares for the rules families it was trained on.
  const NN_CAPS = Object.freeze({ rosters: 1, rink: 2, physics: 4, supers: 8, victory: 16, all: 31 });
  // Exact signed indices negated under vertical reflection about the rink's centre line (shared with train-nn.py).
  const Y_FLIP_OBS_V3 = Object.freeze([3, 5, 6, 45, 47, 55, 57, 58, 97, 99, 107, 109, 110, 149, 151, 159, 161, 162, 201, 203, 211, 213, 214, 253, 255, 263, 265, 266, 305, 307, 315, 317, 318, 357, 359, 367, 369, 370, 409, 411, 419, 421, 422, 461, 463, 471, 473, 474, 513, 515, 523, 525, 526, 565, 567, 575, 577, 578, 617, 619, 627, 629, 630, 669, 671, 679, 681, 682, 721, 723, 731, 733, 734, 773, 775, 783, 785, 786, 825, 827, 833, 835, 836, 843, 845, 849, 856, 860, 879]);
  const Y_FLIP_POL_V3 = Y_FLIP_POL_V4;

  const RINK_W = RINK_RIGHT - RINK_LEFT, RINK_H = P.rink.bottom - P.rink.top;
  const HALF_W = RINK_W * 0.5, HALF_H = RINK_H * 0.5;
  const RINK_DIAG = Math.hypot(RINK_W, RINK_H);
  const GOALS_V3 = P.rink.goals;
  const sharedPermV3 = new Int8Array(MAX_SLOTS);
  const sharedOppPermV3 = new Int8Array(MAX_SLOTS);
  const sharedPermV4 = new Int8Array(MAX_SLOTS);
  const roleD = new Float64Array(MAX_SLOTS), roleI = new Int8Array(MAX_SLOTS);

  function sitsOutNext(b) {
    return Math.max(0, (b.penaltyTurns || 0) - 1) > 0 || Boolean(b.stunnedNext) || (b.stunTurns || 0) > 0;
  }
  // Next turn's card and stun once the ice settles (finishTurn's multi-turn penalties and Knockout stuns).
  function cardedOf(b, projectSettled) { return projectSettled ? Math.max(0, (b.penaltyTurns || 0) - 1) > 0 : Boolean(b.carded); }
  function stunnedOf(b, projectSettled) {
    return projectSettled ? cardedOf(b, true) || Boolean(b.stunnedNext) || (b.stunTurns || 0) > 0 : Boolean(b.stunned);
  }

  /** Ranked slots for `side`: permOut[r] is a local index 0..count-1, or -1 for an empty slot. */
  function roleOrderV3(bodies, side, start, count, slideX, slideY, bx, by, permOut, projectSettled = false) {
    for (let r = 0; r < MAX_SLOTS; r++) permOut[r] = -1;
    if (count <= 0) return permOut;
    permOut[0] = 0;
    if (count === 1) return permOut;
    const all = (1 << count) - 1;
    let activeMask = 0;
    for (let i = 0; i < count; i++) {
      const b = bodies[start + i];
      if (projectSettled ? !sitsOutNext(b) : (!b.carded && !b.stunned)) activeMask |= 1 << i;
    }
    const pool = activeMask || all;
    const gx = side ? RINK_RIGHT : RINK_LEFT, gy = GOALS_V3[side].mid;
    let def = -1, bestDef = Infinity;
    for (let i = 0; i < count; i++) {
      if (!(pool & (1 << i))) continue;
      const x = slideX ? slideX[start + i] : bodies[start + i].x, y = slideY ? slideY[start + i] : bodies[start + i].y;
      const d = Math.hypot(x - gx, y - gy);
      if (d < bestDef) { bestDef = d; def = i; }
    }
    let rest = pool & ~(1 << def);
    if (!rest) rest = all & ~(1 << def);
    let atk = -1, bestAtk = Infinity;
    for (let i = 0; i < count; i++) {
      if (!(rest & (1 << i))) continue;
      const x = slideX ? slideX[start + i] : bodies[start + i].x, y = slideY ? slideY[start + i] : bodies[start + i].y;
      const d = Math.hypot(x - bx, y - by);
      if (d < bestAtk) { bestAtk = d; atk = i; }
    }
    permOut[0] = atk;
    permOut[1] = def;
    let n = 0;
    for (let i = 0; i < count; i++) {
      if (i === atk || i === def) continue;
      const x = slideX ? slideX[start + i] : bodies[start + i].x, y = slideY ? slideY[start + i] : bodies[start + i].y;
      const d = Math.hypot(x - bx, y - by);
      let k = n++;
      while (k > 0 && roleD[k - 1] > d) { roleD[k] = roleD[k - 1]; roleI[k] = roleI[k - 1]; k--; }
      roleD[k] = d; roleI[k] = i;
    }
    for (let k = 0; k < n; k++) permOut[2 + k] = roleI[k];
    return permOut;
  }

  // Kickoff formation spots for the rules (default radii), computed once per ruleset.
  const kickoffCache = new WeakMap();
  function kickoffSpotsOf(rules) {
    let spots = kickoffCache.get(rules);
    if (spots === undefined) {
      try { spots = M.kickoffSpots(P, rules, null); } catch { spots = null; }
      kickoffCache.set(rules, spots);
    }
    return spots;
  }

  // The 60 effective-rules channels (team-symmetric, reflection invariant; Blitz's planning clock excluded).
  const rulesBlockCache = new WeakMap();
  function rulesBlockOf(rules) {
    let block = rulesBlockCache.get(rules);
    if (block) return block;
    block = new Float32Array(60);
    const s = rules.settings;
    const sp = s.supers || {}, mech = s.mechanics || {};
    const ball = s.ball || {}, ubu = s.ubu || {}, ct = s.contact || {}, sf = s.surfaces || {}, bal = s.balance || {};
    const on = (g, dflt = true) => (g?.enabled ?? dflt);
    const supersOn = sp.enabled !== false;
    let k = 0;
    block[k++] = s.turn?.end === 'time' ? 1 : 0; // 884
    block[k++] = 0; // 885: live turn ticks, written per observation
    const equal = s.stats?.mode === 'equal';
    block[k++] = equal ? 1 : 0;
    block[k++] = equal ? -1 : ((s.stats?.strength ?? 100) - 100) / 100;
    block[k++] = ((s.ice?.ballFriction ?? 85) - 85) / 160;
    block[k++] = ((s.ice?.ubuFriction ?? 100) - 100) / 150;
    block[k++] = ((ball.grip ?? 0.3) - 0.3) / 0.5; // 890
    block[k++] = (ball.bounce ?? 1) - 1;
    block[k++] = ((ball.drag ?? 0.00015) - 0.00015) / 0.0005;
    block[k++] = ((ball.curve ?? 0.06) - 0.06) / 0.12;
    block[k++] = ((ball.spinDecay ?? 5) - 5) / 20;
    block[k++] = ((ubu.launch ?? 720) - 720) / 540; // 895
    block[k++] = ((ubu.traction ?? 150) - 150) / 150;
    block[k++] = ((ubu.grip ?? 0.3) - 0.3) / 0.5;
    block[k++] = ((ubu.maxSpin ?? 20) - 20) / 20;
    block[k++] = ((ubu.spinDecay ?? 5) - 5) / 20;
    block[k++] = ((ubu.settledSpinDecay ?? 30) - 30) / 40;
    block[k++] = ((ubu.curve ?? 0.06) - 0.06) / 0.12;
    block[k++] = ((ct.bounce ?? 0.88) - 0.88) / 0.5; // 902
    block[k++] = (ct.spinTransfer ?? 1) - 1;
    block[k++] = (ct.strikePower ?? 0.5) - 0.5;
    block[k++] = ((ct.strikeGain ?? 1) - 1) / 2;
    block[k++] = ((ct.closeSpinGain ?? 2) - 2) / 3;
    block[k++] = on(mech.spinStrike) ? 0 : -1;
    const wall = sf.wall || {}, post = sf.post || {}, net = sf.net || {};
    block[k++] = (wall.restitution ?? 0.82) - 0.82; // 908
    block[k++] = ((wall.gripScale ?? 1) - 1) / 2;
    block[k++] = (wall.meteorBank ?? true) ? 0 : -1;
    block[k++] = (post.restitution ?? 0.96) - 0.96;
    block[k++] = (net.restitution ?? 0.6) - 0.6;
    block[k++] = (net.meteorBank ?? false) ? 1 : 0;
    const meter = sp.meter || {};
    block[k++] = supersOn ? 0 : -1; // 914
    block[k++] = ((meter.spent ?? 100) - 100) / 100;
    block[k++] = ((meter.threshold ?? 100) - 100) / 100;
    block[k++] = ((meter.rate ?? 0.85) - 0.85) / 1.5;
    block[k++] = (meter.durationScale ?? 1) - 1;
    block[k++] = (meter.refundScale ?? 1) - 1;
    block[k++] = ((meter.cooldownTicks ?? 360) - 360) / 720;
    const superPower = [
      ['stalwart', g => ((g.friction ?? 3) - 3) / 4],
      ['knockout', g => ((g.stunTurns ?? 1) - 1) / 4],
      ['sticky', g => ((g.holdTicks ?? 480) - 480) / 720],
      ['cannonball', g => ((g.impulse ?? 1) - 1) / 2],
      ['magnet', g => ((g.pull ?? 1000) - 1000) / 2000],
      ['colossus', g => ((g.radius ?? 56.25) - 56.25) / 30],
      ['shockwave', g => ((g.force ?? 1100) - 1100) / 2000],
      ['ghost', g => ((g.ticks ?? 720) - 720) / 720]
    ];
    for (const [key, power] of superPower) { // 921..928
      const g = sp[key] || {};
      block[k++] = !supersOn || g.enabled === false ? -1 : power(g);
    }
    const m = key => mech[key] || {};
    block[k++] = on(m('guard')) ? (m('guard').boost ?? 1.25) - 1.25 : -1; // 929
    block[k++] = on(m('iron')) ? (m('iron').boost ?? 1.5) - 1.5 : -1;
    block[k++] = on(m('fire')) ? ((m('fire').strength ?? 2.8) - 2.8) / 4 : -1;
    block[k++] = on(m('fire')) ? (m('fire').threshold ?? 840 / 720) - 840 / 720 : 0;
    block[k++] = on(m('drafting')) ? (m('drafting').frictionCut ?? 0.4) - 0.4 : -1;
    block[k++] = on(m('daze')) ? (m('daze').max ?? 0.4) - 0.4 : -1;
    block[k++] = on(m('passing')) ? (m('passing').redirect ?? 0.35) - 0.35 : -1;
    block[k++] = on(m('checks')) ? (m('checks').gripBoost ?? 0.55) - 0.55 : -1;
    block[k++] = on(m('rim')) ? (m('rim').bounceScale ?? 0.35) - 0.35 : -1;
    block[k++] = on(m('crease')) ? ((m('crease').allowance ?? 1) - 1) / 4 : -1;
    block[k++] = on(m('crease')) ? ((m('crease').penaltyTurns ?? 1) - 1) / 6 : 0; // 939
    block[k++] = on(m('corner')) ? ((m('corner').stallTurns ?? 2) - 2) / 8 : -1;
    block[k++] = (bal.size?.launch ?? -0.16) + 0.16;
    block[k++] = (bal.carveDrive?.boost ?? 0.2) - 0.2;
    block[k++] = (bal.temperedShot?.powerExp ?? 0.75) - 0.75;
    if (k !== 60) throw new Error('UBNN v3 rules block size.');
    rulesBlockCache.set(rules, block);
    return block;
  }

  function writeSkaterV3(b, raw, side, slot, count, rank, dir, classic, sx, sy, projectSettled, fouls, rules, bx, by, out, base) {
    const carded = cardedOf(b, projectSettled);
    const stunned = stunnedOf(b, projectSettled);
    const canAct = !carded && !stunned;
    const halfDaze = Math.max(0.05, P.DAZE?.max || 0.4);
    out[base] = 1;
    out[base + 1] = canAct ? 1 : 0;
    out[base + 2] = dir * (sx - RINK_CX) / HALF_W;
    out[base + 3] = (sy - RINK_CY) / HALF_H;
    out[base + 4] = dir * (projectSettled ? 0 : (b.vx || 0)) / 900;
    out[base + 5] = (projectSettled ? 0 : (b.vy || 0)) / 900;
    out[base + 6] = dir * (projectSettled ? 0 : (b.omega || 0)) / 30;
    out[base + 7] = carded ? 1 : 0;
    out[base + 8] = stunned ? 1 : 0;
    const cardRem = projectSettled ? Math.max(0, (b.penaltyTurns || 0) - 1) : (b.carded ? Math.max(1, b.penaltyTurns || 1) : 0);
    const stunRem = projectSettled ? ((b.stunnedNext || (b.stunTurns || 0) > 0) ? Math.max(1, b.stunTurns || 0) : 0)
      : (b.stunned ? 1 + (b.stunTurns || 0) : 0);
    out[base + 9] = Math.min(1, Math.max(cardRem, stunRem) / 6);
    out[base + 10] = P.option('mechanics.daze.enabled', true) ? (b.daze || 0) / halfDaze : 0;
    let meter = b.meter || 0;
    if (projectSettled && !classic && (b.superActive || b.usedSuperThisTurn) && !b.superRefunded) {
      const bonusRefund = (b.equippedSuper?.bonusRefund ?? b.superBonusRefund ?? 0) * P.option('supers.meter.masteryRefund', 1);
      const whiff = !b.superHit ? (P.SUPER?.whiffRefund ?? 25) * P.option('supers.meter.refundScale', 1) : 0;
      meter = Math.min(100, meter + bonusRefund + whiff);
    }
    const supKey = b.equippedSuper?.key;
    const supEnabled = !classic && Boolean(b.equippedSuper) && P.superEnabled(supKey);
    const superReady = canAct && supEnabled && meter >= P.option('supers.meter.threshold', 100);
    out[base + 11] = classic ? 0 : meter / 100;
    out[base + 12] = superReady ? 1 : 0;
    out[base + 13] = (!projectSettled && b.holding) ? 1 : 0;
    out[base + 14] = (!projectSettled && b.guarding) ? 1 : 0;
    out[base + 15] = projectSettled ? 0 : Math.min(1, (b.ironCooldownTicks || 0) / Math.max(1, P.IRON_COOLDOWN_TICKS || 48));
    out[base + 16] = (!projectSettled && !classic && b.superActive) ? Math.min(1, (b.superTicks || 0) / 720) : 0;
    out[base + 17] = ((b.baseRadius ?? b.radius ?? 25) - 25) / 15;
    out[base + 18] = Math.log2(Math.max(0.25, b.baseMass ?? b.mass ?? 3) / 3);
    out[base + 19] = (P.launchSpeed(b) - 720) / 540;
    out[base + 20] = ((b.baseReach ?? b.reach ?? 25) - 25) / 15;
    out[base + 21] = (b.power ?? 1) - 1;
    out[base + 22] = (b.curveMult ?? 1) - 1;
    for (let s = 0; s < 8; s++) out[base + 23 + s] = 0;
    if (supEnabled) {
      const rawId = b.equippedSuper.id;
      const sId = Number.isInteger(rawId) && rawId >= 0 && rawId < 8 ? rawId : SUPER_KEYS[supKey];
      if (Number.isInteger(sId)) {
        const activeBonus = (!projectSettled && SUPER_KEYS[b.superActive] === sId) ? 0.2 : 0;
        out[base + 23 + sId] = 0.6 + 0.1 * (b.equippedSuper.level || 1) + activeBonus;
      }
    }
    out[base + 31] = ((b.baseFriction ?? b.friction ?? 150) - 150) / 150;
    out[base + 32] = ((b.maxSpin ?? 20) - 20) / 20;
    out[base + 33] = ((b.grip ?? 0.3) - 0.3) / 0.3;
    out[base + 34] = (b.baseBounciness ?? b.bounciness ?? 1) - 1;
    out[base + 35] = (b.baseStrength ?? b.strength ?? 1) - 1;
    out[base + 36] = (b.baseStability ?? b.stability ?? 1) - 1;
    out[base + 37] = classic ? 0 : M.superStat(P, raw?.efficiency) - 1;
    out[base + 38] = (b.synergyMult ?? 1) - 1;
    out[base + 39] = (b.chemistryMult ?? 1) - 1;
    const pers = b.personality;
    out[base + 40] = (pers?.aggression ?? 31.5) / 63;
    out[base + 41] = (pers?.creativity ?? 31.5) / 63;
    out[base + 42] = (pers?.teamwork ?? 31.5) / 63;
    out[base + 43] = (pers?.clutch ?? 31.5) / 63;
    const atkGoalX = side ? RINK_LEFT : RINK_RIGHT;
    out[base + 44] = dir * (atkGoalX - sx) / RINK_W;
    out[base + 45] = (GOALS_V3[1 - side].mid - sy) / RINK_H;
    const spot = kickoffSpotsOf(rules)?.[side]?.[slot];
    out[base + 46] = spot ? dir * (spot.x - RINK_CX) / HALF_W : 0;
    out[base + 47] = spot ? (spot.y - RINK_CY) / HALF_H : 0;
    let atk = 0, def = 0;
    if (count === 1) {
      const ownGoalX = side ? RINK_RIGHT : RINK_LEFT;
      const behind = side === 0 ? sx <= bx + 12 : sx >= bx - 12;
      const danger = Math.abs(bx - ownGoalX) < RINK_W * 0.36 && !behind;
      def = danger ? 1 : 0; atk = danger ? 0 : 1;
    } else {
      atk = rank === 0 ? 1 : 0; def = rank === 1 ? 1 : 0;
    }
    out[base + 48] = atk;
    out[base + 49] = def;
    out[base + 50] = count === 1 ? 1 : 0;
    let inCrease = false;
    if (fouls?.crease?.[side] && !carded && b.superActive !== 'stalwart') {
      const g = GOALS_V3[side];
      inCrease = Math.hypot(sx - (side ? RINK_RIGHT : RINK_LEFT), sy - g.mid) < g.crease;
    }
    const isStalwart = String(supKey || '').toLowerCase() === 'stalwart';
    out[base + 51] = (canAct && P.option('mechanics.guard.enabled', true) && !(inCrease && !(superReady && isStalwart))) ? 1 : 0;
  }

  /** Team-canonical v3 observation (`team` attacks +x), zero allocations once a ruleset is cached. */
  function encodeObservationV3(bodies, fouls, team, hints, out, permOut) {
    const rules = hints.rules;
    const s = rules.settings, v = s.victory;
    const dir = team === 0 ? 1 : -1;
    const classic = hints.classic !== undefined ? Boolean(hints.classic) : !M.supersOn(rules);
    const slideX = hints.slideX || null, slideY = hints.slideY || null;
    const projectSettled = Boolean(hints.zeroSettledVel);
    const tr = teamRange(bodies, team);
    const ball = bodies[tr.ball];
    const bx = hints.pbx !== undefined ? hints.pbx : ball.x;
    const by = hints.pby !== undefined ? hints.pby : ball.y;
    roleOrderV3(bodies, team, tr.start, tr.count, slideX, slideY, bx, by, permOut, projectSettled);
    roleOrderV3(bodies, 1 - team, tr.oppStart, tr.oppCount, slideX, slideY, bx, by, sharedOppPermV3, projectSettled);
    const stats = hints.stats;
    for (let r = 0; r < 2 * MAX_SLOTS; r++) {
      const own = r < MAX_SLOTS, rank = own ? r : r - MAX_SLOTS;
      const local = own ? permOut[rank] : sharedOppPermV3[rank];
      const base = r * SKATER_V3_FLOATS;
      if (local < 0) { out.fill(0, base, base + SKATER_V3_FLOATS); continue; }
      const side = own ? team : 1 - team, count = own ? tr.count : tr.oppCount;
      const idx = (own ? tr.start : tr.oppStart) + local;
      const b = bodies[idx];
      writeSkaterV3(b, stats?.[idx], side, local, count, rank, dir, classic,
        slideX ? slideX[idx] : b.x, slideY ? slideY[idx] : b.y, projectSettled, fouls, rules, bx, by, out, base);
    }

    const B = BALL_V3_START;
    const bvx = projectSettled ? 0 : (ball.vx || 0), bvy = projectSettled ? 0 : (ball.vy || 0), bom = projectSettled ? 0 : (ball.omega || 0);
    const ownG = GOALS_V3[team], oppG = GOALS_V3[1 - team];
    const ownGoalX = team ? RINK_RIGHT : RINK_LEFT, oppGoalX = team ? RINK_LEFT : RINK_RIGHT;
    out[B] = dir * (bx - RINK_CX) / HALF_W;
    out[B + 1] = (by - RINK_CY) / HALF_H;
    out[B + 2] = dir * bvx / 1200;
    out[B + 3] = bvy / 1200;
    out[B + 4] = dir * bom / 25;
    out[B + 5] = (!projectSettled && ball.onFire) ? 1 : 0;
    out[B + 6] = projectSettled ? 0 : Math.min(1, (ball.fireTicks || 0) / Math.max(1, P.FIRE_TICKS || 60));
    out[B + 7] = projectSettled ? 0 : (ball.pace || 0) / 1200;
    out[B + 8] = projectSettled ? 0 : (ball.curveMult ?? 1) - 1;
    out[B + 9] = projectSettled ? 0 : (ball.strikerPower ?? 1) - 1;
    out[B + 10] = Math.hypot(oppGoalX - bx, oppG.mid - by) / RINK_DIAG;
    out[B + 11] = (oppG.mid - by) / RINK_H;
    out[B + 12] = Math.hypot(ownGoalX - bx, ownG.mid - by) / RINK_DIAG;
    out[B + 13] = (ownG.mid - by) / RINK_H;
    out[B + 14] = projectSettled ? 0 : (ball.strikerTeam === team ? 1 : ball.strikerTeam === 1 - team ? -1 : 0);
    out[B + 15] = (!projectSettled && ball.openingShot) ? 1 : 0;
    const stickOffset = (!projectSettled && ball.stickOffset && P.holder(bodies)) ? ball.stickOffset : null;
    out[B + 16] = stickOffset ? dir * stickOffset.x / 50 : 0;
    out[B + 17] = stickOffset ? stickOffset.y / 50 : 0;
    out[B + 18] = ((ball.radius ?? 18) - 18) / 14;
    out[B + 19] = Math.log2(Math.max(0.25, ball.mass ?? 1));

    const C0 = CONTEXT_V3_START;
    const scores = hints.scores || [0, 0];
    const ownScore = scores[team] || 0, oppScore = scores[1 - team] || 0;
    const clock = hints.clock || 0, turn = hints.turn || 1, overtime = hints.overtime || null;
    const ownEnd = team === 0 ? s.goals.left : s.goals.right, oppEnd = team === 0 ? s.goals.right : s.goals.left;
    const vic = M.victory(rules, [scores[0] || 0, scores[1] || 0], clock, Math.max(0, turn - 1), overtime);
    const reqMargin = Math.max(v.margin ?? 1, vic.deuce ? 2 : 1);
    out[C0] = tr.count / 8;
    out[C0 + 1] = tr.oppCount / 8;
    out[C0 + 2] = (tr.count - tr.oppCount) / 7;
    out[C0 + 3] = ownEnd.width / s.rink.height;
    out[C0 + 4] = ownEnd.offset / HALF_H;
    out[C0 + 5] = ownEnd.depth / 120;
    out[C0 + 6] = ownEnd.crease / HALF_W;
    out[C0 + 7] = oppEnd.width / s.rink.height;
    out[C0 + 8] = oppEnd.offset / HALF_H;
    out[C0 + 9] = oppEnd.depth / 120;
    out[C0 + 10] = oppEnd.crease / HALF_W;
    out[C0 + 11] = Math.log2(s.rink.width / 880);
    out[C0 + 12] = Math.log2(s.rink.height / 480);
    out[C0 + 13] = (s.rink.width / s.rink.height) / (880 / 480) - 1;
    out[C0 + 14] = (2 * s.rink.corner) / Math.min(s.rink.width, s.rink.height);
    out[C0 + 15] = Math.max(-1, Math.min(1, (ownScore - oppScore) / 5));
    out[C0 + 16] = v.goals !== null ? 1 : 0;
    out[C0 + 17] = v.goals === null ? 1 : Math.min(1, Math.max(1, Math.max(v.goals - ownScore, oppScore + reqMargin - ownScore)) / 8);
    out[C0 + 18] = v.goals === null ? 1 : Math.min(1, Math.max(1, Math.max(v.goals - oppScore, ownScore + reqMargin - oppScore)) / 8);
    out[C0 + 19] = ((v.margin ?? 1) - 1) / 4;
    out[C0 + 20] = vic.deuce ? 1 : (v.deuce && v.goals !== null ? 0.35 : 0);
    out[C0 + 21] = overtime === 'sudden-death' ? 1 : overtime === 'margin' ? 0.5 : 0;
    out[C0 + 22] = v.time != null && !overtime ? Math.min(1, Math.max(0, v.time - clock) / 14400) : 1;
    out[C0 + 23] = v.turns != null && !overtime ? Math.min(1, Math.max(0, v.turns - (turn - 1)) / 40) : 1;
    out[C0 + 24] = v.tiebreak === 'draw' ? -1 : v.tiebreak === 'margin' ? 0.5 : 0;
    out[C0 + 25] = fouls?.crease?.[team] ? 1 : 0;
    out[C0 + 26] = fouls?.crease?.[1 - team] ? 1 : 0;
    const corner = fouls && fouls.corner !== null && fouls.corner !== undefined ? fouls.corner : M.cornerOf(P, bx, by);
    out[C0 + 27] = corner === null ? 0 : ((corner & 2) ? 1 : -1);
    out[C0 + 28] = corner === null ? 0 : ((corner & 1) === team ? 1 : -1);
    out[C0 + 29] = corner === null ? 0 : Math.min(1, (fouls?.cornerTurns || 0) / Math.max(1, P.option('mechanics.corner.stallTurns', 2)));
    out[C0 + 30] = ((hints.strikeOther ?? 300) - (hints.strikeOwn ?? 300)) / 600;
    out[C0 + 31] = ((hints.coneOther ?? 300) - (hints.coneOwn ?? 300)) / 600;

    out.set(rulesBlockOf(rules), RULES_V3_START);
    out[RULES_V3_START + 1] = (M.liveTurnTicks(rules, clock, overtime) - 240) / 2640;
    return out;
  }

  function encodePlansV3(plans, team, perm, out, offset = 0) {
    const dir = team === 0 ? 1 : -1;
    for (let r = 0; r < MAX_SLOTS; r++) {
      const base = offset + r * 6;
      const slot = perm ? perm[r] : (r < plans.length ? r : -1);
      if (slot === undefined || slot < 0 || slot >= plans.length) { out.fill(0, base, base + 6); continue; }
      const m = plans[slot] || HOLD;
      const moving = !m.guard && (m.power || 0) > 0.01;
      out[base] = moving ? dir * Math.cos(m.angle || 0) : 1;
      out[base + 1] = moving ? Math.sin(m.angle || 0) : 0;
      out[base + 2] = m.guard ? 0 : Math.max(0, Math.min(1, m.power || 0));
      out[base + 3] = moving ? Math.max(-1, Math.min(1, dir * (m.spin || 0))) : 0;
      out[base + 4] = m.superArm ? 1 : 0;
      out[base + 5] = m.guard ? 1 : 0;
    }
    return out;
  }

  // One move per controllable ubu, mapped back to its own slot; disabled Guard and unavailable Supers never emitted.
  function decodePolicyPlansV3(polOut, state, team, perm, classic, jitter, random) {
    const dir = team === 0 ? 1 : -1;
    const tr = teamRange(state.bodies, team);
    const creaseWarned = Boolean(state.fouls?.crease?.[team]);
    const guardEnabled = P.option('mechanics.guard.enabled', true);
    const out = Array.from({ length: tr.count }, () => ({ ...HOLD }));
    for (let r = 0; r < MAX_SLOTS; r++) {
      const slot = perm ? perm[r] : r;
      if (slot === undefined || slot < 0 || slot >= tr.count) continue;
      const b = state.bodies[tr.start + slot];
      if (!b || b.carded || b.stunned) continue;
      const base = r * 6;
      const cosA = polOut[base], sinA = polOut[base + 1];
      const pwrProb = sigmoid(polOut[base + 2]);
      const spinRaw = Math.tanh(polOut[base + 3]);
      const supProb = sigmoid(polOut[base + 4]);
      const grdProb = sigmoid(polOut[base + 5]);
      const canSuper = !classic && Boolean(b.equippedSuper) && M.superAvailable(P, b);
      const isStalwart = canSuper && String(b.equippedSuper.key || '').toLowerCase() === 'stalwart';
      const superArm = canSuper && supProb > (jitter > 0 ? 0.5 + (random() - 0.5) * jitter : 0.5);
      const forbidGuardInCrease = creaseWarned && M.inCrease(P, b, team) && !(superArm && isStalwart);
      if (guardEnabled && grdProb > 0.52 && !forbidGuardInCrease) {
        out[slot] = { angle: 0, power: 0, spin: 0, superArm: Boolean(superArm && isStalwart), guard: true };
        continue;
      }
      let power = pwrProb;
      if (jitter > 0) power = Math.max(0, Math.min(1, power + (random() - 0.5) * jitter * 0.6));
      if (power < 0.03 && !forbidGuardInCrease) continue;
      if (forbidGuardInCrease && power < 0.25) power = 0.35;
      let angle = Math.atan2(sinA, dir * cosA);
      if (!Number.isFinite(angle)) angle = team ? Math.PI : 0;
      if (jitter > 0) angle += (random() - 0.5) * jitter * 0.45;
      angle = ((angle % TWO_PI) + TWO_PI) % TWO_PI;
      let spin = dir * spinRaw;
      if (jitter > 0) spin += (random() - 0.5) * jitter * 0.5;
      spin = Math.max(-1, Math.min(1, spin));
      out[slot] = { angle, power, spin, superArm, guard: false };
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  // UBNN v4 Static Rules + Physics-Feel Cache, Per-Ubu Encoder, and Entity-Attention Forward Pass
  // ---------------------------------------------------------------------------------------------
  const STD_DIAG = Math.hypot(880, 480);
  const STD_UBU_STOP_FRAC = (720 * 720) / (2 * 150) / 880;
  const STD_BALL_DECEL = 85 + 0.00015 * 720 * 720 * 0.5;
  const STD_BALL_STOP_FRAC = (720 * 720) / (2 * STD_BALL_DECEL) / STD_DIAG;

  const rulesV4Cache = new WeakMap();
  function rulesInfoV4(rules) {
    let info = rulesV4Cache.get(rules);
    if (info) return info;
    const block = new Float32Array(NN_V4_RULES_DIM);
    const s = rules.settings;
    const sp = s.supers || {}, mech = s.mechanics || {};
    const ball = s.ball || {}, ubu = s.ubu || {}, ct = s.contact || {}, sf = s.surfaces || {}, bal = s.balance || {};
    const on = (g, dflt = true) => (g?.enabled ?? dflt);
    const supersOn = sp.enabled !== false;
    const timed = s.turn?.end === 'time';
    const equal = s.stats?.mode === 'equal';
    const rW = s.rink?.width ?? 880, rH = s.rink?.height ?? 480, rCorner = s.rink?.corner ?? 100;
    const meter = sp.meter || {};
    let k = 0;

    // 0..8: Turn, stats & symmetric rink geometry (9)
    block[k++] = timed ? 1 : 0;
    block[k++] = timed ? ((s.turn?.ticks ?? 240) - 240) / 1320 : 1;
    block[k++] = equal ? 1 : 0;
    block[k++] = equal ? -1 : ((s.stats?.strength ?? 100) - 100) / 100;
    block[k++] = Math.log2(rW / 880);
    block[k++] = Math.log2(rH / 480);
    block[k++] = (rW / rH) / (880 / 480) - 1;
    block[k++] = (2 * rCorner) / Math.min(rW, rH) - (200 / 480);
    block[k++] = supersOn && meter.starting !== null && meter.starting !== undefined ? meter.starting / 100 : -0.5;

    // 9..25: Ice, ball & base ubu physics (17)
    const iceBallFric = s.ice?.ballFriction ?? 85, iceUbuFric = s.ice?.ubuFriction ?? 100;
    const bRad = ball.radius ?? 18, bMass = Math.max(0.25, ball.mass ?? 1), bDrag = ball.drag ?? 0.00015;
    const uRad = ubu.radius ?? 25, uMass = Math.max(0.25, ubu.mass ?? 3), uLaunch = ubu.launch ?? 720;
    const uTrac = ubu.traction ?? 150, uMaxSpin = ubu.maxSpin ?? 20, uCurve = ubu.curve ?? 0.06;
    block[k++] = (iceBallFric - 85) / 160;
    block[k++] = (iceUbuFric - 100) / 150;
    block[k++] = (bRad - 18) / 14;
    block[k++] = Math.log2(bMass);
    block[k++] = ((ball.grip ?? 0.3) - 0.3) / 0.5;
    block[k++] = (ball.bounce ?? 1) - 1;
    block[k++] = (bDrag - 0.00015) / 0.0005;
    block[k++] = ((ball.curve ?? 0.06) - 0.06) / 0.12;
    block[k++] = ((ball.spinDecay ?? 5) - 5) / 20;
    block[k++] = (uRad - 25) / 14;
    block[k++] = Math.log2(uMass / 3);
    block[k++] = (uLaunch - 720) / 540;
    block[k++] = (uTrac - 150) / 150;
    block[k++] = ((ubu.grip ?? 0.3) - 0.3) / 0.5;
    block[k++] = (uMaxSpin - 20) / 20;
    block[k++] = ((ubu.spinDecay ?? 5) - 5) / 20;
    block[k++] = (uCurve - 0.06) / 0.12;

    // 26..38: Contact & surfaces (13)
    const wall = sf.wall || {}, post = sf.post || {}, net = sf.net || {};
    block[k++] = ((ct.bounce ?? 0.88) - 0.88) / 0.5;
    block[k++] = (ct.spinTransfer ?? 1) - 1;
    block[k++] = (ct.strikePower ?? 0.5) - 0.5;
    block[k++] = ((ct.strikeGain ?? 1) - 1) / 2;
    block[k++] = ((ct.closeSpinGain ?? 2) - 2) / 3;
    block[k++] = ((ct.strikeRange ?? 4) - 4) / 4;
    block[k++] = on(mech.spinStrike) ? 0 : -1;
    block[k++] = (wall.restitution ?? 0.82) - 0.82;
    block[k++] = ((wall.gripScale ?? 1) - 1) / 2;
    block[k++] = (wall.meteorBank ?? true) ? 0 : -1;
    block[k++] = (post.restitution ?? 0.96) - 0.96;
    block[k++] = (net.restitution ?? 0.6) - 0.6;
    block[k++] = (net.meteorBank ?? false) ? 1 : 0;

    // 39..53: Supers & meter rules (15)
    block[k++] = supersOn ? 0 : -1;
    block[k++] = ((meter.spent ?? 100) - 100) / 100;
    block[k++] = ((meter.threshold ?? 100) - 100) / 100;
    block[k++] = ((meter.rate ?? 0.85) - 0.85) / 1.5;
    block[k++] = (meter.durationScale ?? 1) - 1;
    block[k++] = (meter.refundScale ?? 1) - 1;
    block[k++] = ((meter.cooldownTicks ?? 360) - 360) / 720;
    const superPower = [
      ['stalwart', g => ((g.friction ?? 3) - 3) / 4],
      ['knockout', g => ((g.stunTurns ?? 1) - 1) / 4],
      ['sticky', g => ((g.holdTicks ?? 480) - 480) / 720],
      ['cannonball', g => ((g.impulse ?? 1) - 1) / 2],
      ['magnet', g => ((g.pull ?? 1000) - 1000) / 2000],
      ['colossus', g => ((g.radius ?? 56.25) - 56.25) / 30],
      ['shockwave', g => ((g.force ?? 1100) - 1100) / 2000],
      ['ghost', g => ((g.ticks ?? 720) - 720) / 720]
    ];
    for (const [key, power] of superPower) {
      const g = sp[key] || {};
      block[k++] = !supersOn || g.enabled === false ? -1 : power(g);
    }

    // 54..65: Core mechanics (12)
    const m = key => mech[key] || {};
    block[k++] = on(m('guard')) ? (m('guard').boost ?? 1.25) - 1.25 : -1;
    block[k++] = on(m('guard')) ? ((m('guard').brake ?? 0.25) - 0.25) / 0.5 : 0;
    block[k++] = on(m('iron')) ? (m('iron').boost ?? 1.5) - 1.5 : -1;
    block[k++] = on(m('fire')) ? ((m('fire').strength ?? 2.8) - 2.8) / 4 : -1;
    block[k++] = on(m('fire')) ? (m('fire').threshold ?? 840 / 720) - 840 / 720 : 0;
    block[k++] = on(m('drafting')) ? (m('drafting').frictionCut ?? 0.4) - 0.4 : -1;
    block[k++] = on(m('daze')) ? (m('daze').max ?? 0.4) - 0.4 : -1;
    block[k++] = on(m('passing')) ? (m('passing').redirect ?? 0.35) - 0.35 : -1;
    block[k++] = on(m('checks')) ? (m('checks').gripBoost ?? 0.55) - 0.55 : -1;
    block[k++] = on(m('rim')) ? (m('rim').bounceScale ?? 0.35) - 0.35 : -1;
    block[k++] = on(m('crease')) ? ((m('crease').allowance ?? 1) - 1) / 4 : -1;
    block[k++] = on(m('crease')) ? ((m('crease').penaltyTurns ?? 1) - 1) / 6 : 0;

    // 66..77: Rules v4..v6 ball control (`mechanics.dribble.*`) (12)
    const dr = m('dribble');
    const drOn = on(dr);
    block[k++] = drOn ? 0 : -1;
    block[k++] = drOn ? ((dr.softMaxClosing ?? 360) - 360) / 400 : 0;
    block[k++] = drOn ? ((dr.softBounce ?? 0.10) - 0.10) / 0.5 : 0;
    block[k++] = drOn ? ((dr.cradleBounceScale ?? 0.25) - 0.25) / 0.5 : 0;
    block[k++] = drOn ? (dr.cradleSpinShare ?? 0.78) - 0.78 : 0;
    block[k++] = drOn ? ((dr.wakeMaxGap ?? 54) - 54) / 80 : 0;
    block[k++] = drOn ? ((dr.selfTrapKeep ?? 0.10) - 0.10) / 0.5 : 0;
    block[k++] = drOn ? ((dr.pocketMaxGap ?? 24) - 24) / 36 : 0;
    block[k++] = drOn ? ((dr.orbitTicks ?? 240) - 240) / 240 : 0;
    block[k++] = drOn ? ((dr.orbitHipDeg ?? 78) - 78) / 60 : 0;
    block[k++] = drOn ? ((dr.wristPowerMin ?? 0.50) - 0.50) / 0.5 : 0;
    block[k++] = drOn && (dr.wallSnap ?? true) ? 0 : -1;

    // 78..81: Stat balance exponents (4)
    block[k++] = (bal.size?.launch ?? -0.16) + 0.16;
    block[k++] = (bal.carveDrive?.boost ?? 0.2) - 0.2;
    block[k++] = (bal.temperedShot?.powerExp ?? 0.75) - 0.75;
    block[k++] = (bal.boardSpring?.wallUbuRestitution ?? 0.66) - 0.66;

    // 82..87: Dimensionless physics-feel ratios (6)
    const effUbuDecel = Math.max(15, uTrac * (iceUbuFric / 100));
    const ubuStopDist = (uLaunch * uLaunch) / (2 * effUbuDecel);
    const effBallDecel = Math.max(10, iceBallFric + bDrag * uLaunch * uLaunch * 0.5);
    const ballStopDist = (uLaunch * uLaunch) / (2 * effBallDecel);
    const rDiag = Math.hypot(rW, rH);
    const turnSec = (s.turn?.ticks ?? 240) / 240;
    block[k++] = Math.log2(Math.max(0.0625, (ubuStopDist / rW) / STD_UBU_STOP_FRAC));
    block[k++] = Math.log2(Math.max(0.0625, (ballStopDist / rDiag) / STD_BALL_STOP_FRAC));
    block[k++] = timed ? Math.min(2.5, (uLaunch * turnSec) / rW) - (720 / 880) : 1;
    block[k++] = (uMaxSpin * uCurve * 0.5) / 0.60 - 1;
    block[k++] = Math.log2((uRad / bRad) / (25 / 18));
    block[k++] = Math.log2((uMass / bMass) / 3);
    if (k !== NN_V4_RULES_DIM) throw new Error('UBNN v4 rules block size.');

    // Out-of-distribution physics deviation score (0 on Standard/Pulse/Classic/Blitz).
    let sq = 0, n = 0;
    for (let i = 4; i < NN_V4_RULES_DIM; i++) {
      if (i === 8 || i === 39 || i === 84) continue;
      if (!supersOn && i >= 40 && i <= 53) continue;
      sq += block[i] * block[i];
      n++;
    }
    const ruleDistance = Math.sqrt(sq / Math.max(1, n));
    const familiarity = 1 / (1 + Math.max(0, ruleDistance - 0.65) * 1.25);
    info = Object.freeze({ block, ruleDistance, familiarity });
    rulesV4Cache.set(rules, info);
    return info;
  }

  function rulesFamiliarityV4(rules) {
    return rules?.settings ? rulesInfoV4(rules).familiarity : 1;
  }

  const skaterDistBall = new Float64Array(2 * MAX_SLOTS);
  const skaterDistGoal = new Float64Array(2 * MAX_SLOTS);

  // Exact startTurn Pocket Orbit / Wrist Snap uncontested launch eligibility (shared/physics/turn.js).
  function findPocketEligibleSkater(bodies, totalSkaters, slideX, slideY, bx, by, bvx, bvy, ballR, ball, projectSettled) {
    if (!P.option('mechanics.dribble.enabled', true)) return -1;
    if (!projectSettled && (P.ballOnFire(ball) || P.holder(bodies))) return -1;
    const pocketMaxGap = P.DRIBBLE?.pocketMaxGap ?? P.option('mechanics.dribble.pocketMaxGap', 24);
    const contestOppGap = Math.max(pocketMaxGap, 18);
    let ownerIdx = -1;
    for (let i = 0; i < totalSkaters; i++) {
      const b = bodies[i];
      if (cardedOf(b, projectSettled)) continue;
      const sx = slideX ? slideX[i] : b.x, sy = slideY ? slideY[i] : b.y;
      const gap = Math.hypot(bx - sx, by - sy) - P.ballHitRadius(b) - ballR;
      if (gap <= pocketMaxGap && !stunnedOf(b, projectSettled)) {
        if (ownerIdx >= 0) return -1;
        ownerIdx = i;
      }
    }
    if (ownerIdx < 0) return -1;
    const owner = bodies[ownerIdx];
    if (!projectSettled && (owner.guarding || owner.superActive === 'stalwart' || owner.superActive === 'sticky')) return -1;
    for (let i = 0; i < totalSkaters; i++) {
      if (i === ownerIdx) continue;
      const other = bodies[i];
      if (cardedOf(other, projectSettled)) continue;
      const ox = slideX ? slideX[i] : other.x, oy = slideY ? slideY[i] : other.y;
      const oGap = Math.hypot(bx - ox, by - oy) - P.ballHitRadius(other) - ballR;
      const lim = other.team !== owner.team ? contestOppGap : pocketMaxGap;
      if (oGap <= lim) return -1;
    }
    const baseGrip = P.option('ubu.grip', 0.3) || 0.3;
    const gripScale = ((owner.grip || baseGrip) / baseGrip) ** 0.3;
    const softCeiling = (P.DRIBBLE?.softMaxClosing ?? 360) * gripScale;
    const wakeLimit = (P.DRIBBLE?.wakeMaxSpeed ?? 380) * 1.25;
    const ballSpd = projectSettled ? 0 : Math.hypot(bvx, bvy);
    const relSpd = projectSettled ? 0 : Math.hypot(bvx - (owner.vx || 0), bvy - (owner.vy || 0));
    return (Math.min(ballSpd, relSpd) <= softCeiling && ballSpd <= wakeLimit) ? ownerIdx : -1;
  }

  function writeSkaterV4(
    b, raw, isOwn, side, slot, sideCount, dir, classic, sx, sy, projectSettled, fouls, rules,
    bx, by, ballR, ball, dBall, minBallD, dGoal, minGoalD, isPocketOwner, out, base
  ) {
    const carded = cardedOf(b, projectSettled);
    const stunned = stunnedOf(b, projectSettled);
    const canAct = !carded && !stunned;
    const cardRem = projectSettled ? Math.max(0, (b.penaltyTurns || 0) - 1) : (b.carded ? Math.max(1, b.penaltyTurns || 1) : 0);
    const stunRem = projectSettled ? ((b.stunnedNext || (b.stunTurns || 0) > 0) ? Math.max(1, b.stunTurns || 0) : 0)
      : (b.stunned ? 1 + (b.stunTurns || 0) : 0);

    // 0..5: Slot & availability
    out[base] = 1;
    out[base + 1] = isOwn ? 1 : -1;
    out[base + 2] = canAct ? 1 : 0;
    out[base + 3] = carded ? 1 : 0;
    out[base + 4] = stunned ? 1 : 0;
    out[base + 5] = Math.min(1, Math.max(cardRem, stunRem) / 6);

    // 6..12: Kinematics & kickoff spot
    out[base + 6] = dir * (sx - RINK_CX) / HALF_W;
    out[base + 7] = (sy - RINK_CY) / HALF_H;
    out[base + 8] = dir * (projectSettled ? 0 : (b.vx || 0)) / 900;
    out[base + 9] = (projectSettled ? 0 : (b.vy || 0)) / 900;
    out[base + 10] = dir * (projectSettled ? 0 : (b.omega || 0)) / 30;
    const spot = kickoffSpotsOf(rules)?.[side]?.[slot];
    out[base + 11] = spot ? dir * (spot.x - RINK_CX) / HALF_W : 0;
    out[base + 12] = spot ? (spot.y - RINK_CY) / HALF_H : 0;

    // 13..20: Relative geometry to ball, attacked goal, and defended goal
    const surfGap = (dBall - P.ballHitRadius(b) - ballR) / 120;
    const atkGoalX = side ? RINK_LEFT : RINK_RIGHT;
    const defGoalX = side ? RINK_RIGHT : RINK_LEFT;
    out[base + 13] = dir * (bx - sx) / RINK_W;
    out[base + 14] = (by - sy) / RINK_H;
    out[base + 15] = dBall / RINK_DIAG;
    out[base + 16] = surfGap < -0.25 ? -0.25 : (surfGap > 2 ? 2 : surfGap);
    out[base + 17] = dir * (atkGoalX - sx) / RINK_W;
    out[base + 18] = (GOALS_V3[1 - side].mid - sy) / RINK_H;
    out[base + 19] = dir * (defGoalX - sx) / RINK_W;
    out[base + 20] = (GOALS_V3[side].mid - sy) / RINK_H;

    // 21..28: Smooth role closeness, Guard legality, and Rules v5..v6 Pocket / Snap state
    let meter = b.meter || 0;
    if (projectSettled && !classic && (b.superActive || b.usedSuperThisTurn) && !b.superRefunded) {
      const bonusRefund = (b.equippedSuper?.bonusRefund ?? b.superBonusRefund ?? 0) * P.option('supers.meter.masteryRefund', 1);
      const whiff = !b.superHit ? (P.SUPER?.whiffRefund ?? 25) * P.option('supers.meter.refundScale', 1) : 0;
      meter = Math.min(100, meter + bonusRefund + whiff);
    }
    const supKey = b.equippedSuper?.key;
    const supEnabled = !classic && Boolean(b.equippedSuper) && P.superEnabled(supKey);
    const superReady = canAct && supEnabled && meter >= P.option('supers.meter.threshold', 100);
    let inCrease = false;
    if (fouls?.crease?.[side] && !carded && b.superActive !== 'stalwart') {
      const g = GOALS_V3[side];
      inCrease = Math.hypot(sx - defGoalX, sy - g.mid) < g.crease;
    }
    const isStalwart = String(supKey || '').toLowerCase() === 'stalwart';
    const orbitTicks = Math.max(1, P.DRIBBLE?.orbitTicks ?? 240);
    const pTicks = projectSettled ? 0 : (b.pocketTicks || 0);
    const passingOn = P.option('mechanics.passing.enabled', true);
    const wallSnapOn = P.option('mechanics.dribble.enabled', true) && P.option('mechanics.dribble.wallSnap', true);
    const bSlot = b.slot ?? slot;
    const canSnap = !projectSettled && passingOn && ball.strikerTeam === side &&
      ball.strikerSlot !== undefined && ball.strikerSlot >= 0 &&
      (ball.strikerSlot !== bSlot || (wallSnapOn && Boolean(ball.wallBanked)));

    out[base + 21] = canAct ? Math.exp(-Math.max(0, dBall - minBallD) / 120) : 0;
    out[base + 22] = canAct ? Math.exp(-Math.max(0, dGoal - minGoalD) / 120) : 0;
    out[base + 23] = sideCount === 1 ? 1 : 0;
    out[base + 24] = (canAct && P.option('mechanics.guard.enabled', true) && !(inCrease && !(superReady && isStalwart))) ? 1 : 0;
    out[base + 25] = isPocketOwner ? 1 : 0;
    out[base + 26] = pTicks > 0 ? Math.min(1, pTicks / orbitTicks) : 0;
    out[base + 27] = pTicks > 0 ? dir * (b.pocketHip || 0) / (0.75 * Math.PI) : 0;
    out[base + 28] = canSnap ? 1 : 0;

    // 29..44: Combat, Guard & Super status
    const halfDaze = Math.max(0.05, P.DAZE?.max || 0.4);
    out[base + 29] = P.option('mechanics.daze.enabled', true) ? (b.daze || 0) / halfDaze : 0;
    out[base + 30] = (!projectSettled && b.holding) ? 1 : 0;
    out[base + 31] = (!projectSettled && b.guarding) ? 1 : 0;
    out[base + 32] = (!projectSettled && b.ironGuard) ? 1 : 0;
    out[base + 33] = projectSettled ? 0 : Math.min(1, (b.ironCooldownTicks || 0) / Math.max(1, P.IRON_COOLDOWN_TICKS || 48));
    out[base + 34] = classic ? 0 : meter / 100;
    out[base + 35] = superReady ? 1 : 0;
    out[base + 36] = (!projectSettled && !classic && b.superActive) ? Math.min(1, (b.superTicks || 0) / 720) : 0;
    for (let s = 0; s < 8; s++) out[base + 37 + s] = 0;
    if (supEnabled) {
      const rawId = b.equippedSuper.id;
      const sId = Number.isInteger(rawId) && rawId >= 0 && rawId < 8 ? rawId : SUPER_KEYS[supKey];
      if (Number.isInteger(sId)) {
        const activeBonus = (!projectSettled && SUPER_KEYS[b.superActive] === sId) ? 0.2 : 0;
        out[base + 37 + sId] = 0.6 + 0.1 * (b.equippedSuper.level || 1) + activeBonus;
      }
    }

    // 45..63: All 15 effective stats + 4 personality traits
    out[base + 45] = ((b.baseRadius ?? b.radius ?? 25) - 25) / 15;
    out[base + 46] = Math.log2(Math.max(0.25, b.baseMass ?? b.mass ?? 3) / 3);
    out[base + 47] = (P.launchSpeed(b) - 720) / 540;
    out[base + 48] = ((b.baseReach ?? b.reach ?? 25) - 25) / 15;
    out[base + 49] = (b.power ?? 1) - 1;
    out[base + 50] = (b.curveMult ?? 1) - 1;
    out[base + 51] = ((b.baseFriction ?? b.friction ?? 150) - 150) / 150;
    out[base + 52] = ((b.maxSpin ?? 20) - 20) / 20;
    out[base + 53] = ((b.grip ?? 0.3) - 0.3) / 0.3;
    out[base + 54] = (b.baseBounciness ?? b.bounciness ?? 1) - 1;
    out[base + 55] = (b.baseStrength ?? b.strength ?? 1) - 1;
    out[base + 56] = (b.baseStability ?? b.stability ?? 1) - 1;
    out[base + 57] = classic ? 0 : M.superStat(P, raw?.efficiency) - 1;
    out[base + 58] = (b.synergyMult ?? 1) - 1;
    out[base + 59] = (b.chemistryMult ?? 1) - 1;
    const pers = b.personality;
    out[base + 60] = (pers?.aggression ?? 31.5) / 63;
    out[base + 61] = (pers?.creativity ?? 31.5) / 63;
    out[base + 62] = (pers?.teamwork ?? 31.5) / 63;
    out[base + 63] = (pers?.clutch ?? 31.5) / 63;
  }

  function encodeObservationV4(bodies, fouls, team, hints, out, permOut) {
    const rules = hints.rules;
    const s = rules.settings, v = s.victory;
    const dir = team === 0 ? 1 : -1;
    const classic = hints.classic !== undefined ? Boolean(hints.classic) : !M.supersOn(rules);
    const slideX = hints.slideX || null, slideY = hints.slideY || null;
    const projectSettled = Boolean(hints.zeroSettledVel);
    const tr = teamRange(bodies, team);
    const ball = bodies[tr.ball];
    const ballR = ball.radius ?? 18;
    const bx = hints.pbx !== undefined ? hints.pbx : ball.x;
    const by = hints.pby !== undefined ? hints.pby : ball.y;
    const bvx = projectSettled ? 0 : (ball.vx || 0);
    const bvy = projectSettled ? 0 : (ball.vy || 0);
    const bom = projectSettled ? 0 : (ball.omega || 0);

    // Identity slot mapping for natural roster order (0..ownCount-1).
    if (permOut) {
      for (let r = 0; r < MAX_SLOTS; r++) permOut[r] = r < tr.count ? r : -1;
    }

    const pocketOwner = findPocketEligibleSkater(bodies, tr.skaters, slideX, slideY, bx, by, bvx, bvy, ballR, ball, projectSettled);
    const stats = hints.stats;

    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const isOwn = sideIdx === 0;
      const side = isOwn ? team : 1 - team;
      const start = isOwn ? tr.start : tr.oppStart;
      const count = isOwn ? tr.count : tr.oppCount;
      const slotOffset = isOwn ? 0 : MAX_SLOTS;
      const goalX = side ? RINK_RIGHT : RINK_LEFT, goalY = GOALS_V3[side].mid;

      let minBallD = Infinity, minGoalD = Infinity;
      for (let k = 0; k < count; k++) {
        const idx = start + k, b = bodies[idx];
        const sx = slideX ? slideX[idx] : b.x, sy = slideY ? slideY[idx] : b.y;
        const db = Math.hypot(bx - sx, by - sy);
        const dg = Math.hypot(goalX - sx, goalY - sy);
        skaterDistBall[k] = db;
        skaterDistGoal[k] = dg;
        if (!cardedOf(b, projectSettled) && !stunnedOf(b, projectSettled)) {
          if (db < minBallD) minBallD = db;
          if (dg < minGoalD) minGoalD = dg;
        }
      }
      if (!Number.isFinite(minBallD)) minBallD = 0;
      if (!Number.isFinite(minGoalD)) minGoalD = 0;

      for (let k = 0; k < count; k++) {
        const idx = start + k;
        const sx = slideX ? slideX[idx] : bodies[idx].x, sy = slideY ? slideY[idx] : bodies[idx].y;
        writeSkaterV4(
          bodies[idx], stats?.[idx], isOwn, side, k, count, dir, classic, sx, sy, projectSettled, fouls, rules,
          bx, by, ballR, ball, skaterDistBall[k], minBallD, skaterDistGoal[k], minGoalD,
          idx === pocketOwner, out, (slotOffset + k) * NN_V4_UBU_DIM
        );
      }
      if (!hints.skipZeroPad && count < MAX_SLOTS) {
        out.fill(0, (slotOffset + count) * NN_V4_UBU_DIM, (slotOffset + MAX_SLOTS) * NN_V4_UBU_DIM);
      }
    }

    // Live Ball + Match Context (56 floats at LIVE_V4_START = 1024)
    const L0 = LIVE_V4_START;
    const ownG = GOALS_V3[team], oppG = GOALS_V3[1 - team];
    const ownGoalX = team ? RINK_RIGHT : RINK_LEFT, oppGoalX = team ? RINK_LEFT : RINK_RIGHT;
    const stickOffset = (!projectSettled && ball.stickOffset && P.holder(bodies)) ? ball.stickOffset : null;
    out[L0] = dir * (bx - RINK_CX) / HALF_W;
    out[L0 + 1] = (by - RINK_CY) / HALF_H;
    out[L0 + 2] = dir * bvx / 1200;
    out[L0 + 3] = bvy / 1200;
    out[L0 + 4] = dir * bom / 25;
    out[L0 + 5] = (!projectSettled && ball.onFire) ? 1 : 0;
    out[L0 + 6] = projectSettled ? 0 : Math.min(1, (ball.fireTicks || 0) / Math.max(1, P.FIRE_TICKS || 60));
    out[L0 + 7] = projectSettled ? 0 : (ball.pace || 0) / 1200;
    out[L0 + 8] = projectSettled ? 0 : (ball.curveMult ?? 1) - 1;
    out[L0 + 9] = projectSettled ? 0 : (ball.strikerPower ?? 1) - 1;
    out[L0 + 10] = Math.hypot(oppGoalX - bx, oppG.mid - by) / RINK_DIAG;
    out[L0 + 11] = (oppG.mid - by) / RINK_H;
    out[L0 + 12] = Math.hypot(ownGoalX - bx, ownG.mid - by) / RINK_DIAG;
    out[L0 + 13] = (ownG.mid - by) / RINK_H;
    out[L0 + 14] = projectSettled ? 0 : (ball.strikerTeam === team ? 1 : ball.strikerTeam === 1 - team ? -1 : 0);
    out[L0 + 15] = (!projectSettled && ball.openingShot) ? 1 : 0;
    out[L0 + 16] = (!projectSettled && ball.wallBanked) ? 1 : 0;
    out[L0 + 17] = stickOffset ? dir * stickOffset.x / 50 : 0;
    out[L0 + 18] = stickOffset ? stickOffset.y / 50 : 0;
    out[L0 + 19] = projectSettled ? 0 : (ball.strikerSynergy ?? 1) - 1;

    const scores = hints.scores || [0, 0];
    const ownScore = scores[team] || 0, oppScore = scores[1 - team] || 0;
    const clock = hints.clock || 0, turn = hints.turn || 1, overtime = hints.overtime || null;
    const ownEnd = team === 0 ? s.goals.left : s.goals.right, oppEnd = team === 0 ? s.goals.right : s.goals.left;
    const vic = M.victory(rules, [scores[0] || 0, scores[1] || 0], clock, Math.max(0, turn - 1), overtime);
    const reqMargin = Math.max(v.margin ?? 1, vic.deuce ? 2 : 1);
    const liveTicks = M.liveTurnTicks(rules, clock, overtime);
    const timed = M.timedTurns(rules);
    const approxRoundSec = (hints.roundTurns || 0) * (timed ? liveTicks / 240 : 3.5);
    const corner = fouls && fouls.corner !== null && fouls.corner !== undefined ? fouls.corner : M.cornerOf(P, bx, by);
    const stOwn = hints.strikeOwn ?? 300, stOth = hints.strikeOther ?? 300;
    const cnOwn = hints.coneOwn ?? 300, cnOth = hints.coneOther ?? 300;

    out[L0 + 20] = tr.count / 8;
    out[L0 + 21] = tr.oppCount / 8;
    out[L0 + 22] = (tr.count - tr.oppCount) / 7;
    out[L0 + 23] = ownEnd.width / s.rink.height;
    out[L0 + 24] = ownEnd.offset / HALF_H;
    out[L0 + 25] = ownEnd.depth / 120;
    out[L0 + 26] = ownEnd.crease / HALF_W;
    out[L0 + 27] = oppEnd.width / s.rink.height;
    out[L0 + 28] = oppEnd.offset / HALF_H;
    out[L0 + 29] = oppEnd.depth / 120;
    out[L0 + 30] = oppEnd.crease / HALF_W;
    out[L0 + 31] = (liveTicks - 240) / 2640;

    out[L0 + 32] = Math.max(-1, Math.min(1, (ownScore - oppScore) / 5));
    out[L0 + 33] = v.goals !== null ? 1 : 0;
    out[L0 + 34] = v.goals === null ? 1 : Math.min(1, Math.max(1, Math.max(v.goals - ownScore, oppScore + reqMargin - ownScore)) / 8);
    out[L0 + 35] = v.goals === null ? 1 : Math.min(1, Math.max(1, Math.max(v.goals - oppScore, ownScore + reqMargin - oppScore)) / 8);
    out[L0 + 36] = ((v.margin ?? 1) - 1) / 4;
    out[L0 + 37] = vic.deuce ? 1 : (v.deuce && v.goals !== null ? 0.35 : 0);
    out[L0 + 38] = overtime === 'sudden-death' ? 1 : overtime === 'margin' ? 0.5 : 0;
    out[L0 + 39] = v.tiebreak === 'draw' ? -1 : v.tiebreak === 'margin' ? 0.5 : 0;
    out[L0 + 40] = v.time != null ? 1 : 0;
    out[L0 + 41] = v.time != null && !overtime ? Math.min(1, Math.max(0, v.time - clock) / 14400) : 1;
    out[L0 + 42] = v.turns != null ? 1 : 0;
    out[L0 + 43] = v.turns != null && !overtime ? Math.min(1, Math.max(0, v.turns - (turn - 1)) / 40) : 1;
    out[L0 + 44] = fouls?.crease?.[team] ? 1 : 0;
    out[L0 + 45] = fouls?.crease?.[1 - team] ? 1 : 0;
    out[L0 + 46] = corner === null ? 0 : ((corner & 2) ? 1 : -1);
    out[L0 + 47] = corner === null ? 0 : ((corner & 1) === team ? 1 : -1);
    out[L0 + 48] = corner === null ? 0 : Math.min(1, (fouls?.cornerTurns || 0) / Math.max(1, P.option('mechanics.corner.stallTurns', 2)));
    out[L0 + 49] = Math.min(1, approxRoundSec / 45);
    out[L0 + 50] = Math.min(1, stOwn / 600);
    out[L0 + 51] = Math.min(1, stOth / 600);
    out[L0 + 52] = Math.min(1, cnOwn / 600);
    out[L0 + 53] = Math.min(1, cnOth / 600);
    out[L0 + 54] = (stOth - stOwn) / 600;
    out[L0 + 55] = (cnOth - cnOwn) / 600;

    if (!hints.skipRulesCopy) {
      out.set(rulesInfoV4(rules).block, RULES_V4_START);
    }
    return out;
  }

  function encodePlansV4(plans, team, perm, out, offset = 0) {
    return encodePlansV3(plans, team, perm, out, offset);
  }

  function decodePolicyPlansV4(polOut, state, team, perm, classic = false, jitter = 0, random = Math.random) {
    return decodePolicyPlansV3(polOut, state, team, perm, classic, jitter, random);
  }

  function projectRulesSlicesV4(src, srcOff, model, rCtxOut, rTrkOut) {
    const { R, He, Ht, rCtxW, rTrkW } = model;
    rCtxOut.fill(0);
    rTrkOut.fill(0);
    for (let i = 0; i < R; i++) {
      const xi = src[srcOff + i];
      if (xi === 0) continue;
      const rowC = i * He, rowT = i * Ht;
      for (let j = 0; j < He; j++) rCtxOut[j] += xi * rCtxW[rowC + j];
      for (let j = 0; j < Ht; j++) rTrkOut[j] += xi * rTrkW[rowT + j];
    }
  }

  function cachedRulesProjV4(model, rules) {
    let proj = model.rulesProjCache.get(rules);
    if (proj) return proj;
    const info = rulesInfoV4(rules);
    const rCtx = new Float32Array(model.He);
    const rTrk = new Float32Array(model.Ht);
    projectRulesSlicesV4(info.block, 0, model, rCtx, rTrk);
    proj = { rCtx, rTrk, ruleDistance: info.ruleDistance, familiarity: info.familiarity };
    model.rulesProjCache.set(rules, proj);
    return proj;
  }

  // Stride-1, 4x-unrolled zero-allocation V8 kernels (<= 7 args for TurboFan inlining).
  function gemmSparse4(x, xOff, inDim, W, out, outOff, H) {
    const H4 = H & ~3;
    for (let i = 0; i < inDim; i++) {
      const xi = x[xOff + i];
      if (xi === 0) continue;
      const row = i * H;
      let j = 0;
      for (; j < H4; j += 4) {
        const o = outOff + j, r = row + j;
        out[o] += xi * W[r];
        out[o + 1] += xi * W[r + 1];
        out[o + 2] += xi * W[r + 2];
        out[o + 3] += xi * W[r + 3];
      }
      for (; j < H; j++) out[outOff + j] += xi * W[row + j];
    }
  }

  function gemmDense4(x, xOff, inDim, W, out, outOff, H) {
    // Reuse each pair of outputs across four input rows. Round every sum as if it
    // had been stored in the Float32Array, preserving the original accumulation order.
    const grouped = H % 2 === 0 ? inDim - inDim % 4 : 0;
    let i = 0;
    for (; i < grouped; i += 4) {
      const x0 = x[xOff + i], x1 = x[xOff + i + 1], x2 = x[xOff + i + 2], x3 = x[xOff + i + 3];
      const r0 = i * H, r1 = r0 + H, r2 = r1 + H, r3 = r2 + H;
      for (let j = 0; j < H; j += 2) {
        const o = outOff + j;
        let v0 = out[o], v1 = out[o + 1];
        v0 = Math.fround(v0 + x0 * W[r0 + j]);
        v1 = Math.fround(v1 + x0 * W[r0 + j + 1]);
        v0 = Math.fround(v0 + x1 * W[r1 + j]);
        v1 = Math.fround(v1 + x1 * W[r1 + j + 1]);
        v0 = Math.fround(v0 + x2 * W[r2 + j]);
        v1 = Math.fround(v1 + x2 * W[r2 + j + 1]);
        v0 = Math.fround(v0 + x3 * W[r3 + j]);
        v1 = Math.fround(v1 + x3 * W[r3 + j + 1]);
        out[o] = v0;
        out[o + 1] = v1;
      }
    }
    // Remaining rows, or all rows for an odd output width.
    for (; i < inDim; i++) {
      const xi = x[xOff + i], row = i * H;
      for (let j = 0; j < H; j++) out[outOff + j] += xi * W[row + j];
    }
  }

  function lnSiluInPlace(buf, off, H, g, beta, res, resOff) {
    let mean = 0;
    for (let j = 0; j < H; j++) mean += buf[off + j];
    mean /= H;
    let m2 = 0;
    for (let j = 0; j < H; j++) {
      const d = buf[off + j] - mean;
      m2 += d * d;
    }
    const invStd = 1 / Math.sqrt(m2 / H + 1e-5);
    if (res) {
      for (let j = 0; j < H; j++) {
        const z = (buf[off + j] - mean) * invStd * g[j] + beta[j];
        buf[off + j] = res[resOff + j] + z / (1 + Math.exp(-z));
      }
    } else {
      for (let j = 0; j < H; j++) {
        const z = (buf[off + j] - mean) * invStd * g[j] + beta[j];
        buf[off + j] = z / (1 + Math.exp(-z));
      }
    }
  }

  function forwardV4(obs, needPolicy, model, rules = null) {
    const {
      U, L, He, Ht, heads, headDim, policyPerUbu,
      tokPre, tokMid, tokNorm, qkvBuf, attnScores, sumAcc64, attnCat, tokPost, poolBuf,
      h0, h1, valLogits, polTrunkBase, polHid, polOut
    } = model;

    let rCtx, rTrk, ruleDistance = 0;
    if (rules && rules.settings) {
      const cached = cachedRulesProjV4(model, rules);
      rCtx = cached.rCtx;
      rTrk = cached.rTrk;
      ruleDistance = cached.ruleDistance;
    } else {
      rCtx = model.rCtxScratch;
      rTrk = model.rTrkScratch;
      projectRulesSlicesV4(obs, RULES_V4_START, model, rCtx, rTrk);
    }

    const n0 = Math.max(1, Math.min(MAX_SLOTS, Math.round(obs[LIVE_V4_START + 20] * 8)));
    const n1 = Math.max(1, Math.min(MAX_SLOTS, Math.round(obs[LIVE_V4_START + 21] * 8)));
    const T = 1 + n0 + n1;

    // Token 0: Global Ball + Rules + Match Context token.
    const l1b = model.l1b;
    for (let j = 0; j < He; j++) tokPre[j] = l1b[j] + rCtx[j];
    gemmSparse4(obs, LIVE_V4_START, L, model.l1W, tokPre, 0, He);
    lnSiluInPlace(tokPre, 0, He, model.l1g, model.l1be, null, 0);

    // Tokens 1..n0 (friendly) and n0+1..n0+n1 (opponent) through shared 2-layer skater encoder.
    const { u1W, u1b, u1g, u1be, u2W, u2b, u2g, u2be } = model;
    for (let k = 0; k < n0; k++) {
      tokMid.set(u1b);
      gemmSparse4(obs, k * U, U, u1W, tokMid, 0, He);
      lnSiluInPlace(tokMid, 0, He, u1g, u1be, null, 0);
      const tOff = (1 + k) * He;
      for (let j = 0; j < He; j++) tokPre[tOff + j] = u2b[j];
      gemmDense4(tokMid, 0, He, u2W, tokPre, tOff, He);
      lnSiluInPlace(tokPre, tOff, He, u2g, u2be, tokMid, 0);
    }
    for (let k = 0; k < n1; k++) {
      tokMid.set(u1b);
      gemmSparse4(obs, (MAX_SLOTS + k) * U, U, u1W, tokMid, 0, He);
      lnSiluInPlace(tokMid, 0, He, u1g, u1be, null, 0);
      const tOff = (1 + n0 + k) * He;
      for (let j = 0; j < He; j++) tokPre[tOff + j] = u2b[j];
      gemmDense4(tokMid, 0, He, u2W, tokPre, tOff, He);
      lnSiluInPlace(tokPre, tOff, He, u2g, u2be, tokMid, 0);
    }

    // Pre-LayerNorm + QKV projection across all T active tokens.
    const qkvStride = 3 * He;
    const { aLnG, aLnBe, aQkvW, aQkvB, aOutW, aOutB } = model;
    for (let t = 0; t < T; t++) {
      const tOff = t * He;
      let mean = 0;
      for (let j = 0; j < He; j++) mean += tokPre[tOff + j];
      mean /= He;
      let m2 = 0;
      for (let j = 0; j < He; j++) {
        const d = tokPre[tOff + j] - mean;
        m2 += d * d;
      }
      const invStd = 1 / Math.sqrt(m2 / He + 1e-5);
      for (let j = 0; j < He; j++) tokNorm[j] = (tokPre[tOff + j] - mean) * invStd * aLnG[j] + aLnBe[j];

      const qOff = t * qkvStride;
      for (let j = 0; j < qkvStride; j++) qkvBuf[qOff + j] = aQkvB[j];
      gemmDense4(tokNorm, 0, He, aQkvW, qkvBuf, qOff, qkvStride);
    }

    // Multi-Head Scaled Dot-Product Attention (stride-1 over headDim with float64 accumulation).
    const invSqrtDh = 1 / Math.sqrt(headDim);
    for (let qi = 0; qi < T; qi++) {
      const catBase = qi * He;
      const qBase0 = qi * qkvStride;
      for (let h = 0; h < heads; h++) {
        const hOff = h * headDim;
        const qHead = qBase0 + hOff;
        let maxS = -Infinity;
        for (let kj = 0; kj < T; kj++) {
          const kHead = kj * qkvStride + He + hOff;
          let dot = 0;
          for (let d = 0; d < headDim; d++) dot += qkvBuf[qHead + d] * qkvBuf[kHead + d];
          const s = dot * invSqrtDh;
          attnScores[kj] = s;
          if (s > maxS) maxS = s;
        }
        let sumE = 0;
        for (let kj = 0; kj < T; kj++) {
          const e = Math.exp(attnScores[kj] - maxS);
          attnScores[kj] = e;
          sumE += e;
        }
        const invSum = 1 / sumE;
        for (let d = 0; d < headDim; d++) sumAcc64[d] = 0;
        for (let kj = 0; kj < T; kj++) {
          const w = attnScores[kj] * invSum;
          const vHead = kj * qkvStride + 2 * He + hOff;
          for (let d = 0; d < headDim; d++) sumAcc64[d] += w * qkvBuf[vHead + d];
        }
        const outHead = catBase + hOff;
        for (let d = 0; d < headDim; d++) attnCat[outHead + d] = sumAcc64[d];
      }

      const pOff = qi * He;
      for (let j = 0; j < He; j++) tokPost[pOff + j] = tokPre[pOff + j] + aOutB[j];
      gemmDense4(attnCat, catBase, He, aOutW, tokPost, pOff, He);
    }

    // Symmetric pooling: [ctxToken, meanOwn, maxOwn, meanOpp, maxOpp] (stride-1 float64 mean accumulation).
    for (let j = 0; j < He; j++) {
      poolBuf[j] = tokPost[j];
      const v0 = tokPost[He + j];
      sumAcc64[j] = v0;
      poolBuf[2 * He + j] = v0;
    }
    for (let k = 1; k < n0; k++) {
      const base = (1 + k) * He;
      for (let j = 0; j < He; j++) {
        const v = tokPost[base + j];
        sumAcc64[j] += v;
        if (v > poolBuf[2 * He + j]) poolBuf[2 * He + j] = v;
      }
    }
    const invN0 = 1 / n0;
    for (let j = 0; j < He; j++) poolBuf[He + j] = sumAcc64[j] * invN0;

    for (let j = 0; j < He; j++) {
      const v0 = tokPost[(1 + n0) * He + j];
      sumAcc64[j] = v0;
      poolBuf[4 * He + j] = v0;
    }
    for (let k = 1; k < n1; k++) {
      const base = (1 + n0 + k) * He;
      for (let j = 0; j < He; j++) {
        const v = tokPost[base + j];
        sumAcc64[j] += v;
        if (v > poolBuf[4 * He + j]) poolBuf[4 * He + j] = v;
      }
    }
    const invN1 = 1 / n1;
    for (let j = 0; j < He; j++) poolBuf[3 * He + j] = sumAcc64[j] * invN1;

    // Match Trunk: Stem (with cached rules skip) + 2 Residual Blocks.
    const t0b = model.t0b;
    for (let j = 0; j < Ht; j++) h0[j] = t0b[j] + rTrk[j];
    gemmDense4(poolBuf, 0, 5 * He, model.t0W, h0, 0, Ht);
    lnSiluInPlace(h0, 0, Ht, model.t0g, model.t0be, null, 0);

    h1.set(model.t1b);
    gemmDense4(h0, 0, Ht, model.t1W, h1, 0, Ht);
    lnSiluInPlace(h1, 0, Ht, model.t1g, model.t1be, h0, 0);

    h0.set(model.t2b);
    gemmDense4(h1, 0, Ht, model.t2W, h0, 0, Ht);
    lnSiluInPlace(h0, 0, Ht, model.t2g, model.t2be, h1, 0);

    // 4-Output Value Head: [scoreNext, concedeNext, drawNext, winMatch].
    const vW = model.vW, vb = model.vb;
    let vl0 = vb[0], vl1 = vb[1], vl2 = vb[2], vl3 = vb[3];
    for (let i = 0; i < Ht; i++) {
      const hi = h0[i], r = i * 4;
      vl0 += hi * vW[r];
      vl1 += hi * vW[r + 1];
      vl2 += hi * vW[r + 2];
      vl3 += hi * vW[r + 3];
    }
    valLogits[0] = vl0; valLogits[1] = vl1; valLogits[2] = vl2; valLogits[3] = vl3;
    const vm = Math.max(vl0, vl1, vl2);
    const e0 = Math.exp(vl0 - vm);
    const e1 = Math.exp(vl1 - vm);
    const e2 = Math.exp(vl2 - vm);
    const invS = 1 / (e0 + e1 + e2);
    const pScore = e0 * invS, pConcede = e1 * invS, pDraw = e2 * invS;
    const nextValue = pScore - pConcede;
    const pWinMatch = sigmoid(vl3);
    const matchValue = 2 * pWinMatch - 1;

    const hasClock = obs[LIVE_V4_START + 40] > 0.5;
    const clockUrg = hasClock ? Math.max(0, 1 - obs[LIVE_V4_START + 41] * 4) : 0;
    const hasTurns = obs[LIVE_V4_START + 42] > 0.5;
    const turnUrg = hasTurns ? Math.max(0, 1 - obs[LIVE_V4_START + 43] * (40 / 6)) : 0;
    const otUrg = obs[LIVE_V4_START + 38] > 0 ? 0.35 : (obs[LIVE_V4_START + 37] >= 0.99 ? 0.20 : 0);
    const winBlend = Math.min(0.55, 0.15 + 0.40 * Math.max(clockUrg, turnUrg, otUrg));
    const value = (1 - winBlend) * nextValue + winBlend * matchValue;

    if (needPolicy) {
      polOut.fill(0);
      const { p1W, p1WTrunk, p1b, p1g, p1be, p2W, p2b } = model;
      polTrunkBase.set(p1b);
      gemmDense4(h0, 0, Ht, p1WTrunk, polTrunkBase, 0, He);
      for (let k = 0; k < n0; k++) {
        const uOff = (1 + k) * He;
        polHid.set(polTrunkBase);
        gemmDense4(tokPost, uOff, He, p1W, polHid, 0, He);
        lnSiluInPlace(polHid, 0, He, p1g, p1be, null, 0);
        const outBase = k * policyPerUbu;
        for (let p = 0; p < policyPerUbu; p++) polOut[outBase + p] = p2b[p];
        for (let i = 0; i < He; i++) {
          const hi = polHid[i], row = i * policyPerUbu;
          for (let p = 0; p < policyPerUbu; p++) polOut[outBase + p] += hi * p2W[row + p];
        }
      }
    }

    return { value, nextValue, matchValue, pScore, pConcede, pDraw, pWinMatch, ruleDistance, polOut };
  }

  // Capability bit for each rules group a v3/v4 model must have trained on (base settings need none).
  function capabilityOf(key) {
    if (key.startsWith('roster.')) return NN_CAPS.rosters;
    if (key.startsWith('rink.') || key.startsWith('goals.')) return NN_CAPS.rink;
    if (/^(ball|ubu|ice|contact|surfaces|balance)\./.test(key) || key === 'stats.strength') return NN_CAPS.physics;
    if (key === 'supers.enabled') return 0;
    if (key.startsWith('supers.') || key.startsWith('mechanics.')) return NN_CAPS.supers;
    if (key.startsWith('victory.')) return NN_CAPS.victory;
    return 0; // turn.*, planning.*, stats.mode: the built-in Classic, Pulse and Blitz modes
  }
  // The capability bits a ruleset needs from a v3/v4 model.
  function rulesCapabilities(rules) {
    let mask = 0;
    for (const change of Rules.changes(rules)) mask |= capabilityOf(change.key);
    return mask;
  }
  const STANDARD_P = P.forWorld(P.STANDARD_WORLD);
  /** Whether `model` can play `rules`: v2 specialists only the standard 3v3 game, v3/v4 what their capabilities cover. */
  function modelSupportsRules(model, rules) {
    if (!model || !rules?.settings) return false;
    if (model.format === NN_FORMAT) {
      const s = rules.settings;
      const standardGoals = (s.victory?.goals ?? 5) === 5;
      const standardFormations = !s.roster?.left?.formation && !s.roster?.right?.formation;
      const standardTurn = (s.turn?.ticks ?? 240) === 240;
      return M.physics(P, rules) === STANDARD_P && M.rosterLayout(rules).standard && !M.victoryActive(rules) &&
        standardGoals && standardFormations && standardTurn;
    }
    if ((model.format !== NN_FORMAT_V3 && model.format !== NN_FORMAT_V4) || model.physVersion !== P.VERSION) return false;
    if (!Number.isInteger(rules.defaults) || rules.defaults > model.rulesDefaults) return false;
    const need = rulesCapabilities(rules);
    return (need & (model.capabilitiesMask >>> 0)) === need;
  }

  const sharedObsV3 = new Float32Array(NN_V3_INPUT_DIM);
  const sharedObsV4 = new Float32Array(NN_V4_OBS_DIM);

  return {
    NN_MAGIC, NN_FORMAT, NN_INPUT_DIM, NN_HIDDEN_DIM, NN_VALUE_DIM, NN_POLICY_DIM, NN_ROW_FLOATS,
    Y_FLIP_OBS_INDICES, Y_FLIP_POL_INDICES,
    NN_FORMAT_V3, NN_V3_INPUT_DIM, NN_V3_POLICY_DIM, NN_V3_ROW_FLOATS, NN_MAX_INPUT_DIM, NN_CAPS, MAX_SLOTS,
    SKATER_V3_FLOATS, BALL_V3_START, CONTEXT_V3_START, RULES_V3_START, Y_FLIP_OBS_V3, Y_FLIP_POL_V3,
    NN_FORMAT_V4, NN_V4_UBU_DIM, NN_V4_LIVE_DIM, NN_V4_RULES_DIM, NN_V4_ENTITY_HIDDEN, NN_V4_TRUNK_HIDDEN,
    NN_V4_HEADS, NN_V4_TRUNK_BLOCKS, NN_V4_VALUE_DIM, NN_V4_POLICY_PER_UBU,
    LIVE_V4_START, RULES_V4_START, NN_V4_OBS_DIM, NN_V4_POLICY_DIM, NN_V4_ROW_FLOATS,
    Y_FLIP_UBU_V4, Y_FLIP_LIVE_V4, Y_FLIP_OBS_V4, Y_FLIP_POL_V4,
    encodeObservationV4, encodePlansV4, decodePolicyPlansV4, rulesFamiliarityV4, rulesInfoV4,
    roleOrderV3, encodeObservationV3, encodePlansV3, decodePolicyPlansV3, modelSupportsRules, rulesCapabilities,
    roleOrderFromCoords, roleOrderIndices, encodeObservation, encodeState, encodePlans, decodePolicyPlans,
    decodeF16Slice, parseWeights, loadWeights, clearWeights, getModel, hasWeights, forward
  };
};
