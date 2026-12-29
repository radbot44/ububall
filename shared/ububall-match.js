/* Shared match rules; callers supply authenticated, server-derived roster data. */
(function(root) {
  'use strict';
  const Rules = typeof module === 'object' && module.exports ? require('./ububall-rules.js') : root.ububallRules;
  const VERSION = 6;
  // Both the room and the reconnecting player schedule against these same limits.
  const ONLINE = Object.freeze({ HANDOFF_MS: 15000, SIDE_GONE_MS: 20000, CLAIM_MS: 60000 });
  // Classic, Pulse and Blitz are independent rules, joined in this order; 'standard' has none.
  // Each mode is the built-in ruleset of the same id (shared/ububall-rules.js), which the match plays.
  const RULES = ['classic', 'pulse', 'blitz'];
  const MODES = Array.from({ length: 8 }, (_, n) => RULES.filter((r, i) => n >> i & 1).join('-') || 'standard');
  const RULE_BIT = { classic: 1, pulse: 2, blitz: 4 };
  const MODE_MASK = Object.create(null);
  MODES.forEach((m, n) => { MODE_MASK[m] = n; });

  // Longest a turn that ends when the ice settles may simulate.
  const TURN_TICKS = 2880;
  const GOAL_REPLAY_DELAY = 1600, GOAL_REPLAY_HOLD = 1200;
  // Goal replays run in real time, then ease to half speed over the last second before the goal.
  function replaySpeed(ticksLeft) { return .5 + .5 * Math.min(1, Math.max(0, (ticksLeft - 72) / 168)); }
  // Post-goal motion eases from full speed down to half speed over 300 ms (72 ticks).
  function postGoalSpeed(ticksElapsed) { return Math.max(.5, 1 - .5 * Math.min(1, ticksElapsed / 72)); }
  // Wall-clock length of a goal's celebration delay, replay and closing hold.
  function replayMilliseconds(P, ticks) {
    let ms = GOAL_REPLAY_DELAY + GOAL_REPLAY_HOLD;
    for (let left = ticks; left > 0; left--) ms += P.DT * 1000 / replaySpeed(left);
    return Math.ceil(ms);
  }
  const PLAN_KEYS = { angle: 1, power: 1, spin: 1, superArm: 1, guard: 1 };
  function validatePlans(input, expectedCount = 3) {
    if (!Array.isArray(input) || input.length !== expectedCount) {
      throw new Error(expectedCount === 3 ? 'Submit exactly three moves.' : `Submit exactly ${expectedCount} ${expectedCount === 1 ? 'move' : 'moves'}.`);
    }
    const out = new Array(expectedCount);
    for (let i = 0; i < expectedCount; i++) {
      const p = input[i];
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Invalid move.');
      for (const k in p) {
        if (Object.prototype.hasOwnProperty.call(p, k) && !PLAN_KEYS[k]) throw new Error('Invalid move.');
      }
      if (!Number.isFinite(p.angle) || !Number.isFinite(p.power) || !Number.isFinite(p.spin) ||
          p.power < 0 || p.power > 1 || p.spin < -1 || p.spin > 1 || typeof p.superArm !== 'boolean' || typeof p.guard !== 'boolean') throw new Error('Invalid move.');
      out[i] = { angle: ((p.angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), power: p.power, spin: p.spin, superArm: p.superArm, guard: p.guard };
    }
    return out;
  }
  function rule(mode, name) {
    const mask = MODE_MASK[mode];
    if (mask === undefined) throw new Error('Invalid mode.');
    const bit = RULE_BIT[name];
    return bit ? (mask & bit) !== 0 : false;
  }
  // "Standard ububall" with no rules on, otherwise the rules in play: "Pulse + Blitz".
  function modeName(mode) {
    if (MODE_MASK[mode] === undefined) throw new Error('Invalid mode.');
    return Rules.BUILT_INS.find(b => b.id === mode).name;
  }
  // A match carries its complete effective rules (shared/ububall-rules.js) as `state.rules`.
  // The built-in ruleset they equal, if any, names them.
  function rulesName(rules) {
    const match = Rules.BUILT_INS.find(b => Rules.same(Rules.builtIn(b.id), rules));
    if (match) return match.name;
    const sized = Rules.sizedOf(rules);
    return sized ? `${Rules.BUILT_INS.find(b => b.id === sized.mode).name} · ${Rules.RINK_SIZES[sized.size].name} rink` : 'Custom rules';
  }
  function builtInId(rules) {
    return Rules.BUILT_INS.find(b => Rules.same(Rules.builtIn(b.id), rules))?.id ?? null;
  }
  // A seat-1 view rotates the rink 180 degrees, swapping ends, reversing goal offsets,
  // swapping roster counts and rotating any manual kickoff coordinates about the rink centre.
  function rulesForSeat(rules, seat) {
    if (!seat) return rules;
    const s = rules.settings;
    const { left, right } = s.goals;
    const rl = s.roster?.left, rr = s.roster?.right;
    const cx = 60 + s.rink.width / 2, cy = 60 + s.rink.height / 2;
    const rot = formation => formation ? formation.map(p => ({ x: 2 * cx - p.x || 0, y: 2 * cy - p.y || 0 })) : null;
    const nextLeftFormation = rl ? rot(rr.formation) : null;
    const nextRightFormation = rr ? rot(rl.formation) : null;
    const goalsSame = left.offset === -right.offset && left.width === right.width && left.depth === right.depth && left.crease === right.crease;
    const rosterSame = !rl || (rl.count === rr.count && Rules.sameValue(rl.formation, nextLeftFormation) && Rules.sameValue(rr.formation, nextRightFormation));
    if (goalsSame && rosterSame) return rules;
    const nextSettings = {
      ...s,
      goals: { left: { ...right, offset: -right.offset || 0 }, right: { ...left, offset: -left.offset || 0 } }
    };
    if (rl && rr) {
      nextSettings.roster = {
        left: { count: rr.count, formation: nextLeftFormation },
        right: { count: rl.count, formation: nextRightFormation }
      };
    }
    return Rules.resolve({ ...rules, settings: nextSettings });
  }
  function rosterLayout(rules) { return Rules.rosterLayout(rules); }
  function skaterEndOf(bodies) {
    const n = bodies.length;
    return n > 0 && bodies[n - 1].team === -1 ? n - 1 : n;
  }
  function ballOf(bodies) {
    const n = bodies.length;
    return n > 0 && bodies[n - 1].team === -1 ? bodies[n - 1] : bodies.find(b => b.team === -1);
  }
  function bodyRadiiByTeam(bodies) {
    if (!Array.isArray(bodies)) return null;
    const r0 = [], r1 = [];
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.team === 0) r0[b.slot ?? r0.length] = b.baseRadius ?? b.radius ?? Rules.UBU_RADIUS;
      else if (b.team === 1) r1[b.slot ?? r1.length] = b.baseRadius ?? b.radius ?? Rules.UBU_RADIUS;
    }
    return (r0.length || r1.length) ? [r0, r1] : null;
  }
  function radiiForStats(P, stats, rules) {
    const layout = rosterLayout(rules);
    const equal = rules ? equalStats(rules) : false;
    const baseR = P?.option('ubu.radius', Rules.UBU_RADIUS) ?? Rules.UBU_RADIUS;
    const radiusOf = s => equal ? baseR : baseR * (P?.multiplier ? P.multiplier(s?.size ?? 127) : 1);
    const r0 = Array.from({ length: layout.counts[0] }, (_, i) => radiusOf(stats?.[i]));
    const r1 = Array.from({ length: layout.counts[1] }, (_, i) => radiusOf(stats?.[layout.counts[0] + i]));
    return [r0, r1];
  }
  function normalizeRadii(P, rules, radii) {
    if (!radii) return null;
    if (Array.isArray(radii[0]) || Array.isArray(radii[1])) return radii;
    if (Array.isArray(radii) && radii.length && typeof radii[0] === 'object') return radiiForStats(P, radii, rules);
    return null;
  }
  function kickoffSpots(P, rules, radii = null) {
    const W = rules ? physics(P, rules) : P;
    const layout = rosterLayout(rules);
    const r = rules?.settings?.roster;
    const rad = normalizeRadii(W, rules, radii) ?? radiiForStats(W, null, rules);
    const options = { ballRadius: W.option('ball.radius', Rules.BALL_RADIUS) };
    return [
      Rules.formationSpots(W.rink, 0, layout.counts[0], r?.left?.formation ?? null, rad[0], options),
      Rules.formationSpots(W.rink, 1, layout.counts[1], r?.right?.formation ?? null, rad[1], options)
    ];
  }
  function kickoff(P, rules, radii = null) {
    const W = rules ? physics(P, rules) : P;
    const layout = rosterLayout(rules);
    const spots = kickoffSpots(W, rules, radii);
    if (!spots[0] || !spots[1]) throw new Error('Kickoff formation does not fit on this rink.');
    return W.kickoff({ counts: layout.counts, spots });
  }
  // A game's bodies at kickoff, for online rooms and local matches alike. skaters[i] = { stats, superId,
  // supers, rating }: the formation fits their sizes and each gets its stats and equipped super. A new game
  // starts each meter from the rating; a restart after a goal (previous = the bodies before it) carries
  // meters, stuns and penalty turns.
  function kickoffBodies(P, rules, skaters, previous = null) {
    const W = physics(P, rules), classic = !supersOn(rules);
    const bodies = kickoff(P, rules, skaters.map(s => s.stats || {}));
    skaters.forEach((s, i) => {
      const b = bodies[i], before = previous?.[i];
      applyStats(W, b, s.stats, rules);
      const mastery = classic || s.superId == null ? null : W.superMastery(s.supers, s.superId);
      b.equippedSuper = mastery ? { ...W.SUPERS[s.superId], ...mastery } : null;
      b.superBonusTicks = mastery?.bonusTicks || 0;
      b.superBonusRefund = mastery?.bonusRefund || 0;
      b.meter = classic ? 0 : before ? before.meter ?? 0 : startingMeter(rules, s.rating ?? 511);
      b.stunned = Boolean(before?.stunned);
      if (before?.stunTurns) b.stunTurns = before.stunTurns;
      if (before?.penaltyTurns) { b.penaltyTurns = before.penaltyTurns; b.carded = true; }
      b.superArm = false;
      b.superActive = null;
    });
    return bodies;
  }
  function resetToKickoff(P, bodies, rules, radii = null) {
    const W = rules ? physics(P, rules) : P;
    const spots = kickoffSpots(W, rules, radii || bodyRadiiByTeam(bodies));
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.team === -1) {
        b.x = W.rink.cx; b.y = W.rink.cy;
      } else {
        const sp = spots[b.team]?.[b.slot] || W.spawn(b.team, b.slot);
        b.x = sp.x; b.y = sp.y;
      }
      b.vx = 0; b.vy = 0; b.omega = 0;
    }
    return bodies;
  }
  function teamUnavailable(bodies, team) {
    let count = 0;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.team !== team) continue;
      count++;
      if (!b.stunned && !b.carded) return false;
    }
    return count > 0;
  }
  // A plan that does nothing. Its aim still shows as the starting direction when the player aims, so it
  // points at the other side's goal: right for Saffron (team 0), left for Amethyst (team 1).
  function idlePlan(team = 0) {
    return { angle: team === 1 ? Math.PI : 0, power: 0, spin: 0, superArm: false, guard: false };
  }
  function idlePlans(count, team = 0) {
    return Array.from({ length: count }, () => idlePlan(team));
  }
  // Refuses rules that are incomplete, out of range or unplayable; each rules object is checked once.
  const checkedRules = new WeakSet();
  function checkRules(rules) {
    if (rules && typeof rules === 'object' && checkedRules.has(rules)) return rules;
    let resolved;
    try { resolved = Rules.resolve(rules); } catch { throw new Error('Unsupported match rules.'); }
    if (resolved.defaults !== rules.defaults || Rules.FIELDS.some(f => !Rules.sameValue(Rules.get(resolved.settings, f.key), Rules.get(rules.settings, f.key)))) throw new Error('Unsupported match rules.');
    checkedRules.add(rules);
    return rules;
  }
  // The physics of the rules' rink, goals and ice. `P` is any physics instance.
  const worldOf = new WeakMap();
  function physics(P, rules) {
    let world = worldOf.get(rules);
    if (!world) { world = P.forWorld(Rules.world(rules)); worldOf.set(rules, world); }
    return world;
  }
  function planningMilliseconds(rules) { return rules.settings.planning.milliseconds; }
  // Timed turns (Pulse) stop after their simulation time instead of waiting for the field to settle,
  // and carry their motion into the next turn.
  function timedTurns(rules) { return rules.settings.turn.end === 'time'; }
  function turnTicks(rules) { const t = rules.settings.turn; return t.end === 'time' ? t.ticks : TURN_TICKS; }
  function supersOn(rules) { return rules.settings.supers.enabled; }
  function equalStats(rules) { return rules.settings.stats.mode === 'equal'; }
  function goalsToWin(rules) { return rules.settings.victory.goals; }
  function superAvailable(P, body) {
    return !body.stunned && !body.carded && body.meter >= P.option('supers.meter.threshold', 100) && P.superEnabled(body.equippedSuper?.key);
  }
  function startingMeter(rules, rating) {
    return supersOn(rules) ? rules.settings.supers.meter?.starting ?? Math.min(100, Math.max(0, rating / 1020 * 100)) : 0;
  }
  function victoryActive(rules) {
    const v = rules.settings.victory;
    return v.time != null || v.turns != null || v.margin > 1 || (v.goals !== null && v.deuce);
  }
  function liveTurnTicks(rules, clock = 0, overtime = null) {
    const cap = rules.settings.victory.time;
    return cap == null || overtime ? turnTicks(rules) : Math.max(0, Math.min(turnTicks(rules), cap - clock));
  }
  function victory(rules, scores, clock, turns, overtime = null, goal = null) {
    const v = rules.settings.victory;
    const difference = scores[0] - scores[1], lead = Math.abs(difference);
    const leading = difference === 0 ? null : difference > 0 ? 0 : 1;
    const deuce = Boolean(v.deuce && v.goals !== null && Math.min(...scores) >= v.goals - 1);
    const margin = Math.max(v.margin ?? 1, deuce ? 2 : 1);
    const result = { ended: false, winner: null, overtime, deuce, leading, leadNeeded: 0 };
    if (overtime === 'sudden-death') {
      if (goal !== null) Object.assign(result, { ended: true, winner: goal });
    } else if (overtime === 'margin') {
      const required = Math.max(v.margin ?? 1, v.deuce && v.goals !== null ? 2 : 1);
      if (lead >= required) Object.assign(result, { ended: true, winner: leading });
      else result.leadNeeded = required - lead;
    } else if (v.goals !== null && leading !== null && scores[leading] >= v.goals && lead >= margin) {
      Object.assign(result, { ended: true, winner: leading });
    } else if ((v.time != null && clock >= v.time) || (v.turns != null && turns >= v.turns)) {
      if (leading !== null || v.tiebreak === 'draw') Object.assign(result, { ended: true, winner: leading });
      else result.overtime = v.tiebreak;
    } else if ((v.goals !== null && Math.max(...scores) >= v.goals) || deuce) {
      result.leadNeeded = margin - lead;
    }
    return result;
  }
  function victoryLabels(rules, scores, clock, turns, overtime = null, final = null) {
    const v = rules.settings.victory;
    const labels = [];
    // The turn it is stands beside these.
    const counted = v.turns != null && !overtime && !final;
    if (v.time != null && !overtime) {
      const seconds = Math.max(0, Math.ceil((v.time - clock) / 240));
      labels.push(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}${counted ? '' : ' left'}`);
    }
    if (counted) {
      const remaining = Math.max(0, v.turns - turns);
      labels.push(`${remaining} turn${remaining === 1 ? '' : 's'} left`);
    }
    const result = victory(rules, scores, clock, turns, overtime);
    if (final) labels.push(final.winner === null ? 'Draw' : 'Final');
    else if (overtime === 'sudden-death') labels.push('Sudden death');
    else if (overtime === 'margin') labels.push(`Overtime · ${result.leadNeeded} more lead`);
    else if (result.deuce) labels.push(result.leading === null ? 'Deuce' : 'Advantage');
    else if (result.leadNeeded > 0) labels.push(`${result.leadNeeded} more lead`);
    return labels;
  }
  function applyStats(P, body, raw, rules) {
    P.applyStats(body, equalStats(rules) ? {} : raw);
  }
  const METER = Object.freeze({ ball: 8, check: 4, conceded: 6, ace: 10, save: 6, assist: 4, pass: 4, passerShare: .5, teammate: .28, rate: .85, minSpeed: 60, cooldownTicks: 360 });
  const meters = new WeakMap();
  function meterRules(P) {
    if (!Object.keys(P.world.tuning).some(k => k.startsWith('supers.meter.'))) return METER;
    let meter = meters.get(P);
    if (!meter) {
      meter = Object.fromEntries(Object.entries(METER).map(([key, value]) => [key, P.option(`supers.meter.${key}`, value)]));
      meters.set(P, meter);
    }
    return meter;
  }
  const SUPER_STAT_TABLE = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const m = i < 127 ? (2 / 3) ** ((127 - i) / 127) : 1.5 ** ((i - 127) / 128);
    SUPER_STAT_TABLE[i] = m * m;
  }
  const superStat = (P, raw) => {
    const r = raw ?? 127;
    if (P.option('stats.strength', 100) !== 100) return P.multiplier(r) ** 2;
    return (Number.isInteger(r) && r >= 0 && r <= 255) ? SUPER_STAT_TABLE[r] : P.multiplier(r) ** 2;
  };
  function gainMeter(P, bodies, stats, body, amount, classic = false) {
    const METER = meterRules(P);
    const changed = [];
    if (classic || !body || body.team < 0 || body.usedSuperThisTurn) return changed;
    const index = bodies.indexOf(body);
    if (index < 0) return changed;
    const gain = amount * METER.rate * superStat(P, stats[index]?.efficiency);
    body.meter = Math.min(100, Math.max(0, (body.meter || 0) + gain)); changed.push(body);
    const synergy = superStat(P, stats[index]?.synergy);
    const skaterEnd = skaterEndOf(bodies);
    for (let i = 0; i < skaterEnd; i++) {
      const other = bodies[i];
      if (other === body || other.team !== body.team || other.usedSuperThisTurn) continue;
      other.meter = Math.min(100, Math.max(0, (other.meter || 0) + gain * synergy * superStat(P, stats[i]?.chemistry) * METER.teammate));
      changed.push(other);
    }
    return changed;
  }
  function gainMeterSilent(P, bodies, stats, body, index, amount) {
    const METER = meterRules(P);
    if (!body || body.team < 0 || body.usedSuperThisTurn || index < 0) return;
    const gain = amount * METER.rate * superStat(P, stats[index]?.efficiency);
    body.meter = Math.min(100, Math.max(0, (body.meter || 0) + gain));
    const synergy = superStat(P, stats[index]?.synergy);
    const skaterEnd = skaterEndOf(bodies);
    for (let i = 0; i < skaterEnd; i++) {
      const other = bodies[i];
      if (i === index || other.team !== body.team || other.usedSuperThisTurn) continue;
      other.meter = Math.min(100, Math.max(0, (other.meter || 0) + gain * synergy * superStat(P, stats[i]?.chemistry) * METER.teammate));
    }
  }
  function contactMeter(P, bodies, stats, a, b, speed, tick, classic = false, passerSlot = -1) {
    const METER = meterRules(P);
    const ball = a.team === -1 ? a : b.team === -1 ? b : null;
    if (speed < METER.minSpeed || (!ball && (a.team === b.team || !P.option('mechanics.checks.enabled', true)))) return [];
    const changed = [];
    for (const body of ball ? [ball === a ? b : a] : [a, b]) {
      if (tick - (body.meterTick ?? -Infinity) < METER.cooldownTicks) continue;
      body.meterTick = tick;
      changed.push(...gainMeter(P, bodies, stats, body, ball ? METER.ball : METER.check, classic));
      if (!classic && ball && passerSlot >= 0) {
        const recvIdx = bodies.indexOf(body);
        const passerIdx = bodies.findIndex(o => o.team === body.team && o.slot === passerSlot);
        if (recvIdx >= 0 && passerIdx >= 0 && passerIdx !== recvIdx) {
          const passGain = METER.pass * METER.rate * superStat(P, stats?.[passerIdx]?.synergy) * superStat(P, stats?.[recvIdx]?.chemistry);
          if (!body.usedSuperThisTurn) {
            body.meter = Math.min(100, Math.max(0, (body.meter || 0) + passGain));
            if (!changed.includes(body)) changed.push(body);
          }
          const passer = bodies[passerIdx];
          if (passer && !passer.usedSuperThisTurn && !passer.carded) {
            passer.meter = Math.min(100, Math.max(0, (passer.meter || 0) + passGain * METER.passerShare));
            if (!changed.includes(passer)) changed.push(passer);
          }
        }
      }
    }
    return changed;
  }
  function contactMeterSilent(P, bodies, stats, a, b, speed, tick, classic = false, passerSlot = -1) {
    const METER = meterRules(P);
    const ball = a.team === -1 ? a : b.team === -1 ? b : null;
    if (speed < METER.minSpeed || (!ball && (a.team === b.team || !P.option('mechanics.checks.enabled', true)))) return;
    const skaterEnd = skaterEndOf(bodies);
    if (ball) {
      const body = ball === a ? b : a;
      if (tick - (body.meterTick ?? -Infinity) < METER.cooldownTicks) return;
      body.meterTick = tick;
      if (classic) return;
      const recvIdx = bodies.indexOf(body);
      gainMeterSilent(P, bodies, stats, body, recvIdx, METER.ball);
      if (passerSlot >= 0 && recvIdx >= 0) {
        let passerIdx = -1;
        for (let i = 0; i < skaterEnd; i++) {
          const o = bodies[i];
          if (o.team === body.team && o.slot === passerSlot) { passerIdx = i; break; }
        }
        if (passerIdx >= 0 && passerIdx !== recvIdx) {
          const passGain = METER.pass * METER.rate * superStat(P, stats?.[passerIdx]?.synergy) * superStat(P, stats?.[recvIdx]?.chemistry);
          if (!body.usedSuperThisTurn) {
            body.meter = Math.min(100, Math.max(0, (body.meter || 0) + passGain));
          }
          const passer = bodies[passerIdx];
          if (passer && !passer.usedSuperThisTurn && !passer.carded) {
            passer.meter = Math.min(100, Math.max(0, (passer.meter || 0) + passGain * METER.passerShare));
          }
        }
      }
    } else {
      for (let pair = 0; pair < 2; pair++) {
        const body = pair === 0 ? a : b;
        if (tick - (body.meterTick ?? -Infinity) < METER.cooldownTicks) continue;
        body.meterTick = tick;
        if (!classic) gainMeterSilent(P, bodies, stats, body, bodies.indexOf(body), METER.check);
      }
    }
  }
  // The ubu behind a real ball contact, or null.
  const TOUCH_SPEED = 15;
  function toucher(a, b, speed) {
    if (speed < TOUCH_SPEED || (a.team === -1) === (b.team === -1)) return null;
    return a.team === -1 ? b : a;
  }
  const SAVE = Object.freeze({ range: 300, ticks: 240 });
  function saves(P, before, after, touched, credit = {}) {
    const ball = ballOf(before);
    if (touched.size !== 1 || !ball || P.holder(before)) return [];
    const [i] = touched, team = before[i].team, mouth = team ? P.rink.right : P.rink.left;
    if (team < 0 || (team ? ball.vx <= 0 : ball.vx >= 0)) return [];
    const saveTicks = P.option('mechanics.saves.ticks', SAVE.ticks);
    if (Math.hypot(ball.x - mouth, ball.y - P.rink.goals[team].mid) > P.option('mechanics.saves.range', SAVE.range)) return [];
    const speed = Math.hypot(ball.vx, ball.vy), horizon = saveTicks * P.DT;
    const turn = Math.abs(ball.omega || 0) * P.ballCurveFactor(ball, true) * horizon;
    const horizontalReach = horizon * (Math.abs(ball.vx) + speed * Math.min(1, turn));
    if (Math.abs(ball.x - mouth) - ball.radius > horizontalReach) return [];
    let anyMagnet = false;
    const skaterEnd = skaterEndOf(before);
    for (let idx = 0; idx < skaterEnd; idx++) {
      if (idx !== i && before[idx].team >= 0 && before[idx].superActive === 'magnet') { anyMagnet = true; break; }
    }
    if (!anyMagnet && P.ballRun([ball], { ticks: saveTicks }).goal !== 1 - team) return [];
    if (P.wouldScore(before, before[i], saveTicks) !== 1 - team) return [];
    if (P.ballRun(after, { boards: true, ticks: 2 * saveTicks }).goal === 1 - team) return [];
    return [{ index: i, own: responsibleTeam(before, credit) !== 1 - team }];
  }
  const EMPTY_SAVES = Object.freeze([]);
  const SHOT_SURVIVE_TICKS = 120;
  function credit(shares, before, ball, touched, bodiesBefore = null) {
    if (!touched.size) return shares;
    const speed2 = ball.vx * ball.vx + ball.vy * ball.vy;
    let kept = speed2 ? Math.min(1, Math.max(0, (before.vx * ball.vx + before.vy * ball.vy) / speed2)) : 0;
    if ((before.vx > 50 && ball.vx < -50) || (before.vx < -50 && ball.vx > 50)) kept = 0;
    if (bodiesBefore && touched.size === 1) {
      const [i] = touched, b = bodiesBefore[i];
      if (b && b.team >= 0) {
        const ballToOwnBefore = b.team === 0 ? before.vx < -50 : before.vx > 50;
        const ballToOwnAfter = b.team === 0 ? ball.vx < -20 : ball.vx > 20;
        const driveToOwn = b.team === 0 ? -b.vx : b.vx;
        if (ballToOwnBefore && ballToOwnAfter && driveToOwn < 60) kept = Math.max(kept, 0.75);
      }
    }
    const next = {};
    for (const [i, share] of Object.entries(shares)) if (share * kept >= .01) next[i] = share * kept;
    for (const i of touched) next[i] = (next[i] || 0) + (1 - kept) / touched.size;
    return next;
  }
  function responsibleTeam(bodies, shares) {
    const total = [0, 0];
    for (const [i, share] of Object.entries(shares)) total[bodies[i].team] += share;
    return total[0] === total[1] ? null : total[0] > total[1] ? 0 : 1;
  }
  function newPlay(from, skaterCount = 6) {
    from ||= {};
    const checks = from.checks ? from.checks.map(c => (c ? { ...c } : null)) : Array(skaterCount).fill(null);
    while (checks.length < skaterCount) checks.push(null);
    return { age: from.age || 0, last: from.last ?? null, lastTouch: from.lastTouch ? [...from.lastTouch] : [null, null],
      assist: from.assist ? [...from.assist] : [null, null], shotX: from.shotX ? [...from.shotX] : [null, null],
      credit: { ...from.credit }, banked: Boolean(from.banked),
      saved: from.saved ? { ...from.saved } : null, big: Boolean(from.big),
      lastPass: from.lastPass ? { ...from.lastPass } : null,
      passOrigin: from.passOrigin ? { ...from.passOrigin } : null,
      selfSnap: from.selfSnap ? { ...from.selfSnap } : null,
      shot: from.shot ? { ...from.shot } : null,
      checks,
      postCounted: Boolean(from.postCounted) };
  }
  function newTally(skaterCount = 6) {
    const zeros = () => Array(skaterCount).fill(0);
    return { goals: zeros(), assists: zeros(), saves: zeros(), bigSaves: zeros(), shots: zeros(), checks: zeros(), topSpeed: zeros(), cards: zeros(), deficit: [0, 0] };
  }
  const BIG_SHOT = Object.freeze({ share: .8 });
  const HIT_STOP = Object.freeze({ fire: 35, post: 40, hit: 60, snap: 60, long: 100, goal: 150, iron: 150, scoredGoal: 200 });
  const SCREEN_SHAKE = Object.freeze({ default: 1, goal: 2 });
  function bigShot(P, before, touched, ball) {
    if (touched.size !== 1) return false;
    const [i] = touched, b = before[i], dx = ball.x - b.x, dy = ball.y - b.y, d = Math.hypot(dx, dy) || 1;
    return (b.vx * dx + b.vy * dy) / d >= BIG_SHOT.share * P.launchSpeed(b);
  }
  function hitStop(P, bodies, ball, big, struck, save, savedBig) {
    let ms = save || struck || big ? HIT_STOP.hit : 0;
    if ((save && savedBig) || (struck && big)) ms = HIT_STOP.long;
    if (big && P.ballRun(bodies, { boards: true, ticks: 480 }).distance >= P.rink.bottom - P.rink.top) ms = HIT_STOP.long;
    if (big && P.ballRun([ball], { ticks: 960 }).goal !== null) ms = HIT_STOP.goal;
    return ms;
  }
  function applyBallPossession(bodies, play, ball, i, impulse, preBallSpeed, age, fx, deferPasses = null, repeatTouch = false, tickState = null, snapped = false) {
    const team = bodies[i].team, last = play.last;
    let passSender = -1;
    if (last !== null && bodies[last].team !== team) {
      if (impulse >= 35) {
        play.assist[1 - team] = null;
        play.assist[team] = null;
        play.lastPass = null;
        play.selfSnap = null;
        play.last = i;
        play.banked = false;
        play.postCounted = false;
        passSender = i;
      }
      play.lastTouch[team] = i;
      play.shotX[team] = ball.x;
    } else {
      if (last !== null && last !== i) {
        play.selfSnap = null;
        play.assist[team] = last;
        const origin = play.passOrigin?.from === last ? play.passOrigin : null;
        play.lastPass = {
          from: last,
          to: i,
          at: origin ? origin.at : age,
          speed: Math.max(preBallSpeed || 0, origin ? origin.speed : 0),
          touches: 1
        };
        const passKey = (last >= 0 && i >= 0) ? (last * 32 + i) : -1;
        if (!tickState || passKey < 0 || !tickState.passSet.has(passKey)) {
          if (tickState && passKey >= 0) tickState.passSet.add(passKey);
          if (deferPasses) deferPasses.push({ from: last, to: i });
          else fx.pass?.(last, i, ball);
        }
      } else if (last === i && !repeatTouch) {
        if (play.lastPass && play.lastPass.to === i) play.lastPass.touches = (play.lastPass.touches || 1) + 1;
        if (play.assist[team] === i) play.assist[team] = null;
        play.selfSnap = snapped ? { scorer: i, at: age } : null;
      } else if (last === i && snapped) {
        play.selfSnap = { scorer: i, at: age };
      }
      play.last = i;
      play.lastTouch[team] = i;
      play.shotX[team] = ball.x;
      play.banked = false;
      play.postCounted = false;
      passSender = i;
    }
    return passSender;
  }
  let spareTick = null, activeTick = null;
  function findSkaterIdx(bodies, target) {
    const n = skaterEndOf(bodies);
    for (let i = 0; i < n; i++) if (bodies[i] === target) return i;
    return -1;
  }
  function getTickPreBallSpeed(t) {
    if (t.preBallSpeed < 0) {
      t.preBallSpeed = t.ball ? Math.hypot(t.curBvx, t.curBvy) : 0;
    }
    return t.preBallSpeed;
  }
  function tickTouch(contact) {
    const { a, b, speed, impulse, plow, iron, checker, snapped, spinStruck, struck } = contact;
    const t = activeTick, player = toucher(a, b, speed);
    if (snapped) t.snapped = true;
    if (struck || spinStruck) t.struck = true;
    if (spinStruck) t.spinStruck = true;
    if ((a.team === -1 || b.team === -1) && speed >= 15 && (plow || t.preOnFire || (t.ball?.onFire && !t.cannon))) {
      t.fireHit = true;
    }
    if (a.team >= 0 && b.team >= 0) {
      const ai = findSkaterIdx(t.bodies, a), bi = findSkaterIdx(t.bodies, b);
      if (checker !== null) {
        const ci = checker === a ? ai : bi, vi = checker === a ? bi : ai;
        if (ci >= 0 && vi >= 0) {
          let dup = false;
          for (let k = 0; k < t.checked.length; k++) {
            if (t.checked[k].ci === ci && t.checked[k].vi === vi) { dup = true; break; }
          }
          if (!dup) {
            t.checked.push({ ci, vi, team: checker.team });
            if (t.tally) t.tally.checks[ci]++;
          }
        } else if (t.tally && ci >= 0 && !(t.ballCheckMask & (1 << Math.min(30, ci)))) {
          t.ballCheckMask |= (1 << Math.min(30, ci));
          t.tally.checks[ci]++;
        }
      } else {
        if (ai >= 0) t.bumped.add(ai);
        if (bi >= 0) t.bumped.add(bi);
      }
    } else if (checker !== null && t.tally) {
      const ci = findSkaterIdx(t.bodies, checker);
      if (ci >= 0 && !(t.ballCheckMask & (1 << Math.min(30, ci)))) {
        t.ballCheckMask |= (1 << Math.min(30, ci));
        t.tally.checks[ci]++;
      }
    }
    if (player && !plow) {
      const { bodies, play } = t, i = findSkaterIdx(bodies, player);
      const repeatTouch = i >= 0 && t.touched.has(i);
      const ps = applyBallPossession(bodies, play, t.ball, i, impulse, getTickPreBallSpeed(t), play.age, t.fx, play.checks?.[i] ? t.deferredPasses : null, repeatTouch, t, snapped);
      if (ps >= 0) t.passSender = ps;
      t.touched.add(i);
      t.touchMask |= 1 << i;
      if (iron) t.ironSaver = i;
    }
    t.fx.collide?.(contact);
  }
  function tickWall(body, velocity, type, nx, ny, rimmed = false, spinBite = 0, counterScuff = 0) {
    const t = activeTick;
    if (body === t.ball && type === 'wall') {
      t.play.banked = true;
    } else if (body === t.ball && type === 'post') {
      t.postSide = body.x > t.P.rink.cx ? 0 : 1;
      t.postX = body.x; t.postY = body.y;
      if (velocity >= 300) t.postRing = true;
    } else if (body !== t.ball && body.team >= 0) {
      const bi = findSkaterIdx(t.bodies, body);
      if (bi >= 0) t.wallBumped.add(bi);
    }
    t.fx.wall?.(body, velocity, type, nx, ny, rimmed, spinBite, counterScuff);
  }
  function recordSaves(bodies, play, tally, tickSaves, incomingBig, onSave = null) {
    for (const save of tickSaves) {
      if (save.own) continue;
      play.saved = { at: play.age, team: bodies[save.index].team };
      const shooter = play.lastTouch[1 - bodies[save.index].team];
      const big = Boolean(save.iron || incomingBig);
      if (tally) {
        tally.saves[save.index]++;
        if (big) tally.bigSaves[save.index]++;
      }
      let shotType = null;
      if (shooter !== null && !play.postCounted) {
        if (tally) tally.shots[shooter]++;
        play.postCounted = true;
        shotType = 'Saved';
      }
      onSave?.(save, shooter, big, shotType);
    }
  }
  function recordGoal(play, tally, scorer, assist) {
    let hatTrick = false;
    if (scorer !== null && tally) {
      hatTrick = ++tally.goals[scorer] === 3;
      if (!play.postCounted) {
        tally.shots[scorer]++;
        play.postCounted = true;
      }
    }
    if (assist !== null && tally) tally.assists[assist]++;
    return hatTrick;
  }
  function recordCards(tally, cards) {
    if (!tally || !cards) return;
    for (let i = 0; i < cards.length; i++) tally.cards[cards[i]]++;
  }
  function playTick(P, bodies, play, fx = {}, tally = null, effects = true, skipSaves = false) {
    const t = spareTick || {
      motion: new Float64Array(85), daze: new Float64Array(17), iron: new Uint8Array(17), sup: new Array(17),
      touched: new Set(), attrSet: new Set(), passSet: new Set(), checked: [], bumped: new Set(), wallBumped: new Set(), deferredPasses: []
    }, outer = activeTick;
    spareTick = null; activeTick = t;
    if (t.motion.length < bodies.length * 5) t.motion = new Float64Array(bodies.length * 5);
    if (t.daze.length < bodies.length) { t.daze = new Float64Array(bodies.length); t.iron = new Uint8Array(bodies.length); t.sup = new Array(bodies.length); }
    const { motion, touched } = t;
    const skaterEnd = skaterEndOf(bodies);
    const tailBall = bodies.length >= 2 && bodies[bodies.length - 1].team === -1;
    const ball = tailBall ? bodies[skaterEnd] : bodies.find(b => b.team === -1);
    if (play.checks && play.checks.length < skaterEnd) {
      while (play.checks.length < skaterEnd) play.checks.push(null);
    }
    if (touched.size) touched.clear();
    t.touchMask = 0;
    if (t.passSet.size) t.passSet.clear();
    if (t.bumped.size) t.bumped.clear();
    if (t.wallBumped.size) t.wallBumped.clear();
    if (t.checked.length) t.checked.length = 0;
    if (t.deferredPasses.length) t.deferredPasses.length = 0;
    t.P = P; t.bodies = bodies; t.play = play; t.ball = ball; t.fx = fx; t.tally = tally;
    t.cannon = false; t.fireHit = false; t.snapped = false; t.struck = false; t.spinStruck = false; t.postRing = false; t.postSide = -1; t.postX = 0; t.postY = 0;
    t.incomingCredit = null; t.passSender = -1; t.stickyGrab = -1; t.ironSaver = -1; t.magnetTeam = -1; t.ballCheckMask = 0;
    t.preBallX = ball ? ball.x : 0; t.preBallY = ball ? ball.y : 0;
    t.preBallSpeed = -1;
    t.preOnFire = Boolean(ball?.onFire);
    t.curBvx = ball ? ball.vx : 0; t.curBvy = ball ? ball.vy : 0;
    let held = null;
    if (tailBall) {
      for (let i = 0; i < skaterEnd; i++) {
        const b = bodies[i];
        if (b.holding && !held) held = b;
        const base = i * 5;
        motion[base] = b.x; motion[base + 1] = b.y; motion[base + 2] = b.vx; motion[base + 3] = b.vy; motion[base + 4] = b.omega;
        t.daze[i] = b.daze || 0; t.iron[i] = b.ironGuard ? 1 : 0; t.sup[i] = b.superActive || null;
      }
      const bBase = skaterEnd * 5;
      motion[bBase] = ball.x; motion[bBase + 1] = ball.y; motion[bBase + 2] = ball.vx; motion[bBase + 3] = ball.vy; motion[bBase + 4] = ball.omega;
      t.daze[skaterEnd] = 0; t.iron[skaterEnd] = 0; t.sup[skaterEnd] = null;
    } else {
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.team >= 0 && b.holding && !held) held = b;
        motion[i * 5] = b.x; motion[i * 5 + 1] = b.y; motion[i * 5 + 2] = b.vx; motion[i * 5 + 3] = b.vy; motion[i * 5 + 4] = b.omega;
        t.daze[i] = b.team >= 0 ? (b.daze || 0) : 0;
        t.iron[i] = b.team >= 0 && b.ironGuard ? 1 : 0;
        t.sup[i] = b.team >= 0 ? (b.superActive || null) : null;
      }
    }
    const incomingStrikerTeam = ball?.strikerTeam ?? -1;
    const preCurveMult = ball?.curveMult ?? 1, preOnFire = Boolean(ball?.onFire), preFireTicks = ball?.fireTicks || 0, prePace = ball?.pace || 0;
    let anyChecks = false;
    if (play.checks) {
      for (let i = 0; i < play.checks.length; i++) if (play.checks[i]) { anyChecks = true; break; }
    }
    const preCheckPlay = anyChecks ? {
      lt0: play.lastTouch[0], lt1: play.lastTouch[1],
      sx0: play.shotX[0], sx1: play.shotX[1]
    } : null;
    play.age++;
    t.onShockwave ??= (source, radius, type = null) => {
      activeTick?.fx?.shockwave?.(source, radius, type);
    };
    t.onSuper ??= (key, action, body, target) => {
      const at = activeTick;
      if (!at) return;
      if (key === 'cannonball' && action === 'impact') at.cannon = true;
      if (key === 'sticky' && action === 'impact' && body && body.team >= 0 && at.ball) {
        const bi = at.bodies.indexOf(body);
        if (bi >= 0) {
          at.stickyGrab = bi;
          if (at.play.last !== bi) {
            const ps = applyBallPossession(at.bodies, at.play, at.ball, bi, Infinity, getTickPreBallSpeed(at), at.play.age, at.fx, null, at.touched.has(bi), at);
            if (ps >= 0) at.passSender = ps;
          }
        }
      }
      if (key === 'magnet' && action === 'pull' && body && at.ball) {
        at.incomingCredit ??= { ...at.play.credit };
        const bi = at.bodies.indexOf(body);
        if (bi >= 0) {
          const bvx = at.curBvx, bvy = at.curBvy;
          const beforeSpeed2 = bvx * bvx + bvy * bvy, curSpeed2 = at.ball.vx * at.ball.vx + at.ball.vy * at.ball.vy;
          const denom = Math.max(beforeSpeed2, curSpeed2);
          let kept = denom ? Math.min(1, Math.max(0, (bvx * at.ball.vx + bvy * at.ball.vy) / denom)) : 0;
          const strikerTeam = at.ball.strikerTeam ?? -1;
          if (body.team === strikerTeam || strikerTeam < 0) {
            if (at.play.lastTouch[body.team] === null || 1 - kept > 0.05) {
              if (at.play.last !== null && at.play.last !== bi && at.bodies[at.play.last].team === body.team) {
                at.play.assist[body.team] = at.play.last;
              } else if (at.play.assist[body.team] === bi) {
                at.play.assist[body.team] = null;
              }
              at.play.last = bi; at.play.lastTouch[body.team] = bi; at.play.shotX[body.team] = at.ball.x;
            }
            at.magnetTeam = body.team;
            if (strikerTeam < 0) {
              at.play.credit = { [bi]: 1 };
            } else {
              const next = {};
              for (const [idx, share] of Object.entries(at.play.credit)) if (share * kept >= 0.01) next[idx] = share * kept;
              next[bi] = (next[bi] || 0) + (1 - kept);
              at.play.credit = next;
            }
          } else {
            const ballToOwnBefore = body.team === 0 ? bvx < -50 : bvx > 50;
            const ballToOwnAfter = body.team === 0 ? at.ball.vx < -20 : at.ball.vx > 20;
            const driveToOwn = body.team === 0 ? -body.vx : body.vx;
            if (ballToOwnBefore && ballToOwnAfter && driveToOwn < 60) kept = Math.max(kept, 0.75);
            const next = {};
            for (const [idx, share] of Object.entries(at.play.credit)) if (share * kept >= 0.01) next[idx] = share * kept;
            next[bi] = (next[bi] || 0) + (1 - kept);
            at.play.credit = next;
            if (responsibleTeam(at.bodies, next) === body.team) {
              at.play.assist[1 - body.team] = null;
              at.play.lastPass = null;
              at.play.selfSnap = null;
              if (at.play.assist[body.team] === bi) at.play.assist[body.team] = null;
              at.play.last = bi; at.play.lastTouch[body.team] = bi; at.play.shotX[body.team] = at.ball.x;
              at.magnetTeam = body.team;
            }
          }
          at.curBvx = at.ball.vx; at.curBvy = at.ball.vy;
        }
      }
      at.fx?.super?.(key, action, body, target);
    };
    let needSuperCb = Boolean(fx.super);
    if (!needSuperCb) {
      const lim = tailBall ? skaterEnd : bodies.length;
      for (let i = 0; i < lim; i++) {
        const sa = bodies[i].superActive;
        if (sa === 'cannonball' || sa === 'sticky' || sa === 'magnet') { needSuperCb = true; break; }
      }
    }
    const swCb = fx.shockwave ? t.onShockwave : null;
    const supCb = needSuperCb ? t.onSuper : null;
    let goal;
    if (outer === null) {
      goal = P.step(bodies, P.DT, tickTouch, tickWall, swCb, supCb);
      activeTick = null;
    } else {
      try {
        goal = P.step(bodies, P.DT, tickTouch, tickWall, swCb, supCb);
      } finally {
        activeTick = outer;
      }
    }
    const cannon = t.cannon, postRing = t.postRing, postSide = t.postSide;
    if (play.checks && t.bumped.size) {
      for (const bi of t.bumped) play.checks[bi] = null;
    }
    let s1a = null;
    if (ball && touched.size === 1 && t.stickyGrab < 0 && t.ironSaver < 0 && play.checks) {
      const [only] = touched, chk = play.checks[only];
      if (chk && bodies[chk.checker]) {
        const gap = play.age - chk.at;
        if (gap > 0 && gap <= 60 && chk.dvToward >= 60 && chk.postToward >= 60) {
          const vPreVx = motion[only * 5 + 2], vPreVy = motion[only * 5 + 3];
          const dot = vPreVx * chk.postVx + vPreVy * chk.postVy;
          const mag = (Math.hypot(vPreVx, vPreVy) || 1) * (Math.hypot(chk.postVx, chk.postVy) || 1);
          const ballToOwn = chk.team === 0 ? ball.vx < -20 : ball.vx > 20;
          if (dot / mag > 0.35 && !ballToOwn) s1a = chk;
        }
      }
    }
    if (play.checks) {
      if (touched.size) for (const i of touched) play.checks[i] = null;
      for (let ci = 0; ci < t.checked.length; ci++) {
        const c = t.checked[ci];
        const preVx = motion[c.vi * 5 + 2], preVy = motion[c.vi * 5 + 3];
        const dx = t.preBallX - motion[c.vi * 5], dy = t.preBallY - motion[c.vi * 5 + 1];
        const dist = Math.hypot(dx, dy) || 1;
        const preToward = (preVx * dx + preVy * dy) / dist;
        const post = bodies[c.vi];
        const postToward = (post.vx * dx + post.vy * dy) / dist;
        play.checks[c.vi] = {
          checker: c.ci, team: c.team, at: play.age,
          preToward, postToward, dvToward: postToward - preToward,
          postVx: post.vx, postVy: post.vy
        };
      }
      if (t.wallBumped.size) for (const bi of t.wallBumped) play.checks[bi] = null;
    }
    if (s1a && preCheckPlay && ball) {
      play.assist[0] = null; play.assist[1] = null; play.lastPass = null; play.selfSnap = null;
      play.last = s1a.checker;
      play.lastTouch[0] = preCheckPlay.lt0; play.lastTouch[1] = preCheckPlay.lt1;
      play.shotX[0] = preCheckPlay.sx0; play.shotX[1] = preCheckPlay.sx1;
      play.lastTouch[s1a.team] = s1a.checker;
      play.shotX[s1a.team] = ball.x;
      play.banked = false;
      play.postCounted = false;
      t.passSender = s1a.checker;
      t.deferredPasses.length = 0;
    } else if (t.deferredPasses.length && ball) {
      for (let pi = 0; pi < t.deferredPasses.length; pi++) {
        const p = t.deferredPasses[pi];
        fx.pass?.(p.from, p.to, ball);
      }
    }
    if (t.passSender >= 0 && ball) {
      play.passOrigin = { from: t.passSender, at: play.age, speed: Math.hypot(ball.vx, ball.vy) };
    }
    const before = touched.size ? bodies.map((b, i) => {
      if (b.team === -1) {
        return { ...b, x: motion[i * 5], y: motion[i * 5 + 1], vx: motion[i * 5 + 2], vy: motion[i * 5 + 3], omega: motion[i * 5 + 4],
          strikerTeam: incomingStrikerTeam, curveMult: preCurveMult, onFire: preOnFire, fireTicks: preFireTicks, pace: prePace };
      }
      const prevIron = Boolean(t.iron[i]), prevSup = t.sup[i];
      const copy = { ...b, x: motion[i * 5], y: motion[i * 5 + 1], vx: motion[i * 5 + 2], vy: motion[i * 5 + 3], omega: motion[i * 5 + 4],
        holding: b === held, daze: t.daze[i], ironGuard: prevIron, superActive: prevSup };
      if (prevIron !== Boolean(b.ironGuard) || prevSup !== (b.superActive || null)) P.syncEffectiveStats(copy);
      return copy;
    }) : null;
    const needCredit = (!skipSaves && touched.size > 0) || t.ironSaver >= 0;
    const incomingCredit = needCredit ? (t.incomingCredit || { ...play.credit }) : null;
    const ballIdx = tailBall ? skaterEnd : bodies.indexOf(ball);
    const ballBefore = before ? before[ballIdx] : null; let tickSaves = (!skipSaves && touched.size) ? saves(P, before, bodies, touched, incomingCredit) : EMPTY_SAVES;
    const ironIndex = t.ironSaver; t.ironSaver = -1;
    if (!skipSaves && ironIndex >= 0) {
      const existing = tickSaves.find(s => s.index === ironIndex);
      const saverTeam = bodies[ironIndex].team;
      const isOwn = incomingStrikerTeam >= 0 ? saverTeam === incomingStrikerTeam : responsibleTeam(before, incomingCredit) === saverTeam;
      if (existing) {
        existing.iron = true;
        existing.own = Boolean(isOwn);
      } else if (isOwn) {
        if (tickSaves === EMPTY_SAVES) tickSaves = [];
        tickSaves.push({ index: ironIndex, own: true, iron: true });
      }
    }
    if (t.stickyGrab >= 0) {
      play.credit = { [t.stickyGrab]: 1 };
    } else if (s1a) {
      t.attrSet.clear(); t.attrSet.add(s1a.checker);
      play.credit = credit(play.credit, ballBefore, ball, t.attrSet, before);
    } else if (touched.size) {
      play.credit = credit(play.credit, ballBefore, ball, touched, before);
    } else if (ball && t.magnetTeam < 0 && ball.strikerTeam >= 0 && ball.strikerSlot >= 0) {
      const bPreVx = motion[ballIdx * 5 + 2], bPreVy = motion[ballIdx * 5 + 3];
      if (ball.vx !== bPreVx || ball.vy !== bPreVy) {
        let orbiter = -1;
        const lim = tailBall ? skaterEnd : bodies.length;
        for (let i = 0; i < lim; i++) {
          const s = bodies[i];
          if (s.team === ball.strikerTeam && s.slot === ball.strikerSlot && (s.pocketTicks > 0 || incomingStrikerTeam !== s.team)) { orbiter = i; break; }
        }
        if (orbiter >= 0) {
          const team = bodies[orbiter].team;
          const beforeSpeed2 = bPreVx * bPreVx + bPreVy * bPreVy, curSpeed2 = ball.vx * ball.vx + ball.vy * ball.vy;
          const denom = Math.max(beforeSpeed2, curSpeed2);
          const kept = denom ? Math.min(1, Math.max(0, (bPreVx * ball.vx + bPreVy * ball.vy) / denom)) : 0;
          if (play.lastTouch[team] === null || 1 - kept > 0.05) {
            if (play.last !== null && play.last !== orbiter && bodies[play.last].team === team) {
              play.assist[team] = play.last;
            } else if (play.assist[team] === orbiter) {
              play.assist[team] = null;
            }
            play.last = orbiter; play.lastTouch[team] = orbiter; play.shotX[team] = ball.x;
          }
          if (incomingStrikerTeam < 0) {
            play.credit = { [orbiter]: 1 };
          } else {
            const next = {};
            for (const [idx, share] of Object.entries(play.credit)) if (share * kept >= 0.01) next[idx] = share * kept;
            next[orbiter] = (next[orbiter] || 0) + (1 - kept);
            play.credit = next;
          }
        }
      }
    }
    if (ball) {
      if (t.stickyGrab >= 0) {
        const st = bodies[t.stickyGrab].team;
        if (st >= 0 && (st === 0 ? ball.vx > 60 : ball.vx < -60)) play.shot = { team: st, at: play.age };
      } else if (s1a) {
        if (s1a.team === 0 ? ball.vx > 60 : ball.vx < -60) play.shot = { team: s1a.team, at: play.age };
      } else if (touched.size) {
        for (const i of touched) {
          const b = before[i];
          if (b && b.team >= 0 && (b.team === 0 ? ball.vx > 60 : ball.vx < -60)) play.shot = { team: b.team, at: play.age };
        }
      } else if (t.magnetTeam >= 0 && (t.magnetTeam === 0 ? ball.vx > 60 : ball.vx < -60)) {
        play.shot = { team: t.magnetTeam, at: play.age };
      }
    }
    const speed = (tally && touched.size) ? Math.hypot(ball.vx, ball.vy) : 0;
    const incomingBig = play.big;
    const big = cannon || (touched.size ? bigShot(P, before, touched, ball) : false), struck = t.spinStruck;
    const anyStrike = t.struck || t.spinStruck;
    const snapped = t.snapped;
    const hasIron = tickSaves.length > 0 && tickSaves.some(s => s.iron);
    let stop = effects ? Math.max(hasIron ? HIT_STOP.iron : 0, hitStop(P, bodies, ball, big, anyStrike, tickSaves.length > 0 && tickSaves.some(save => !save.own), incomingBig)) : 0;
    if (effects) {
      if (t.fireHit) stop = Math.max(stop, HIT_STOP.fire);
      if (snapped) stop = Math.max(stop, big ? HIT_STOP.long : HIT_STOP.snap);
      if (postRing) stop = Math.max(stop, HIT_STOP.post);
      if (goal !== null) stop = Math.max(stop, HIT_STOP.scoredGoal);
    }
    if (touched.size) play.big = big;
    if (tally && touched.size) {
      const speedBefore = ballBefore ? Math.hypot(ballBefore.vx, ballBefore.vy) : 0;
      for (const i of touched) {
        const b = before ? before[i] : null;
        let striker = true;
        if (b && ballBefore) {
          const dx = ballBefore.x - b.x, dy = ballBefore.y - b.y, d = Math.hypot(dx, dy) || 1;
          const drive = (b.vx * dx + b.vy * dy) / d;
          striker = drive > 10 || speed > speedBefore + 5;
        }
        if (striker && speed > tally.topSpeed[i]) tally.topSpeed[i] = speed;
      }
    }
    if (postSide >= 0 && play.big && !play.postCounted) {
      const shooter = play.lastTouch[postSide];
      if (shooter !== null) {
        if (tally) tally.shots[shooter]++;
        play.postCounted = true;
        fx.shot?.(shooter, 'Post', { x: t.postX, y: t.postY });
      }
    }
    if (tickSaves.length) {
      recordSaves(bodies, play, tally, tickSaves, incomingBig, (_save, shooter, _big, shotType) => {
        if (shotType) fx.shot?.(shooter, shotType);
      });
    }
    t.bodies = t.play = t.ball = t.fx = t.tally = null; spareTick = t;
    return { goal, saves: tickSaves, struck, snapped, stop, big, touchMask: t.touchMask };
  }
  const REBOUND_TICKS = 240;
  function callGoal(P, bodies, play, tally, goal, ace) {
    let own = responsibleTeam(bodies, play.credit) === 1 - goal;
    if (own && play.shot && play.shot.team === goal && play.age - play.shot.at <= SHOT_SURVIVE_TICKS) own = false;
    const scorer = own ? null : play.lastTouch[goal];
    const assist = own || scorer === null || play.assist[goal] === scorer ? null : play.assist[goal];
    const hatTrick = recordGoal(play, tally, scorer, assist);
    const shotX = play.shotX[goal], snipe = shotX !== null && (goal === 0 ? shotX < P.rink.cx : shotX > P.rink.cx);
    const rebound = play.saved?.team === 1 - goal && play.age - play.saved.at <= REBOUND_TICKS;
    const banked = Boolean(play.banked);
    const ball = ballOf(bodies);
    const fireball = Boolean(ball?.onFire);
    const oneTimer = Boolean(
      (assist !== null && play.lastPass && play.lastPass.from === assist &&
        (play.lastPass.to === undefined || play.lastPass.to === scorer) &&
        (play.lastPass.touches ?? 1) === 1 &&
        play.age - play.lastPass.at <= 288 && play.lastPass.speed >= 180) ||
      (scorer !== null && play.selfSnap && play.selfSnap.scorer === scorer &&
        play.age - play.selfSnap.at <= 288)
    );
    const label = own ? 'OWN GOAL' : hatTrick ? 'HAT TRICK!' : fireball ? 'FIREBALL!' : oneTimer ? 'ONE-TIMER!' : banked ? 'BANK SHOT!' : snipe ? 'SNIPE!' : rebound ? 'REBOUND!' : ace ? 'ACE!' : 'GOAL';
    const badges = [!own && hatTrick && 'HAT TRICK!', !own && ace && 'ACE!'].filter(Boolean);
    return { scorer, assist, own, label, badges };
  }
  function noteScore(tally, scores) {
    for (let team = 0; team < 2; team++) tally.deficit[team] = Math.max(tally.deficit[team], scores[1 - team] - scores[team]);
  }
  function honours(tally, scores, winner) {
    return { comeback: winner !== null && tally.deficit[winner] >= 3, shutout: winner !== null && scores[1 - winner] === 0 };
  }
  // Crease radii are per goal, in the rules (P.rink.goals[team].crease).
  const FOULS = Object.freeze({ stallTurns: 2, cornerExit: 45, delayTurns: 3 });
  // deadTurns counts the turns in a row the ball has ended within its own width of where it began; it is null
  // once the ball moves that far during play. spot is where the ball began this turn, from centre ice.
  // After a turn, faceoff means the ball was reset to centre ice, and delayed that delay of game reset it.
  function newFouls() { return { crease: [false, false], corner: null, cornerTurns: 0, deadTurns: 0, spot: { x: 0, y: 0 }, cards: [], faceoff: false, delayed: false }; }
  function delayOn(P) { return P.option('mechanics.delay.enabled', true); }
  // Delay of game is warned once the ball has sat for the allowed turns.
  function delayWarned(P, fouls) {
    return delayOn(P) && fouls.deadTurns != null && fouls.deadTurns >= P.option('mechanics.delay.stallTurns', FOULS.delayTurns);
  }
  function ballMoved(P, ball, fouls) {
    const dx = ball.x - P.rink.cx - fouls.spot.x, dy = ball.y - P.rink.cy - fouls.spot.y, w = 2 * ball.radius;
    return dx * dx + dy * dy > w * w;
  }
  // Credit a real touch (including banks and curves), or a direct attempt even if an opponent
  // blocks it. Judge intent on the starting ice, using the launch's straight braking range to
  // the ordinary touch-speed threshold. A close pass can qualify at much less power than a rush.
  function teamChallenged(P, start, plans, team, touchMask = 0) {
    const ball = ballOf(start);
    if (!ball || !plans) return false;
    const skaterEnd = skaterEndOf(start);
    for (let i = 0; i < skaterEnd; i++) {
      const b = start[i], p = plans[i];
      if (b.team !== team || b.stunned || b.carded || !p?.power || p.guard) continue;
      const launch = (p.superArm || b.superArm) && superAvailable(P, b) ? { ...b, superActive: b.equippedSuper.key } : b;
      const speed = P.launchSpeed(launch) * P.carveDriveBoost(launch, p.spin || 0) * p.power;
      if (speed < TOUCH_SPEED) continue;
      if (touchMask & (1 << i)) return true;
      const dx = ball.x - b.x, dy = ball.y - b.y, ux = Math.cos(p.angle), uy = Math.sin(p.angle);
      const along = dx * ux + dy * uy;
      if (along <= 0) continue;
      const friction = (b.baseFriction ?? b.friction) * (launch.superActive === 'stalwart' ? P.SUPER.stalwartFriction : 1);
      const range = (speed * speed - TOUCH_SPEED * TOUCH_SPEED) / (2 * friction);
      const travel = Math.min(along, range), reach = Math.max(b.radius, b.baseReach || b.radius) + ball.radius;
      if ((dx - travel * ux) ** 2 + (dy - travel * uy) ** 2 <= reach * reach) return true;
    }
    return false;
  }
  // The team's ubu nearest the ball that is not sitting out, or -1.
  function nearestToBall(bodies, team) {
    const ball = ballOf(bodies), skaterEnd = skaterEndOf(bodies);
    let best = -1, bestD = Infinity;
    if (!ball) return best;
    for (let i = 0; i < skaterEnd; i++) {
      const b = bodies[i];
      if (b.team !== team || b.carded) continue;
      const d = (b.x - ball.x) ** 2 + (b.y - ball.y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }
  function inCrease(P, b, team) {
    if (b.carded || b.superActive === 'stalwart') return false;
    const dx = b.x - (team ? P.rink.right : P.rink.left);
    const dy = b.y - P.rink.goals[team].mid;
    const crease = P.rink.goals[team].crease, d2 = dx * dx + dy * dy, r2 = crease * crease;
    if (d2 > r2 + 1e-4) return false;
    if (d2 < r2 - 1e-4) return true;
    return Math.hypot(dx, dy) < crease;
  }
  // A team attacks within 120 of the opposing goal line.
  function attackZoneLine(P, team) { return team ? P.rink.right - P.option('mechanics.crease.attackZone', 120) : P.rink.left + P.option('mechanics.crease.attackZone', 120); }
  function inAttackZone(P, b, team) {
    if (b.carded) return false;
    return team ? b.x > attackZoneLine(P, team) : b.x < attackZoneLine(P, team);
  }
  function camping(P, bodies, team) {
    if (!P.option('mechanics.crease.enabled', true)) return false;
    let inC = 0, curAZ = 0, opp = 1 - team;
    const skaterEnd = skaterEndOf(bodies);
    for (let i = 0; i < skaterEnd; i++) {
      const b = bodies[i];
      if (b.team === team) { if (inCrease(P, b, team)) inC++; }
      else if (b.team === opp && inAttackZone(P, b, team)) curAZ++;
    }
    return inC > Math.max(curAZ, P.option('mechanics.crease.allowance', 1));
  }
  const STANDARD_CORNER_SPAN = 100;
  function cornerBox(P, corner) {
    const k = P.rink;
    const side = corner & 1, end = corner > 1 ? 1 : 0;
    const wallInset = k.corner * (1 - Math.SQRT1_2);
    const rawSpan = Math.max(STANDARD_CORNER_SPAN, wallInset + STANDARD_CORNER_SPAN * Math.SQRT1_2);
    const goal = k.goals[side];
    const goalClearance = Math.max(0, end ? k.bottom - goal.bottom : goal.top - k.top);
    const spanX = Math.max(0, Math.min(rawSpan, (k.right - k.left) * 0.45));
    const spanY = Math.max(0, Math.min(rawSpan, (k.bottom - k.top) * 0.45, goalClearance));
    return {
      x0: side ? k.right - spanX : k.left,
      x1: side ? k.right : k.left + spanX,
      y0: end ? k.bottom - spanY : k.top,
      y1: end ? k.bottom : k.top + spanY,
      spanX,
      spanY
    };
  }
  function inCorner(P, corner, x, y, margin = 0, { sameHalf = false } = {}) {
    if (corner === null || corner === undefined || corner < 0 || corner > 3) return false;
    const k = P.rink, box = cornerBox(P, corner);
    if (box.spanX <= 0 || box.spanY <= 0) return false;
    const side = corner & 1, end = corner > 1 ? 1 : 0;
    if (sameHalf && ((side ? x < k.cx : x > k.cx) || (end ? y < k.cy : y > k.cy))) return false;
    return (side ? x > box.x0 - margin : x < box.x1 + margin) &&
      (end ? y > box.y0 - margin : y < box.y1 + margin);
  }
  function cornerOf(P, x, y, margin = 0) {
    const k = P.rink;
    const side = x < k.cx ? 0 : 1, end = y < k.cy ? 0 : 2, c = side + end;
    return inCorner(P, c, x, y, margin) ? c : null;
  }
  function lapseFouls(P, bodies, fouls) {
    if (fouls.crease[0] && !camping(P, bodies, 0)) fouls.crease[0] = false;
    if (fouls.crease[1] && !camping(P, bodies, 1)) fouls.crease[1] = false;
    if (fouls.corner !== null) {
      const ball = ballOf(bodies);
      if (ball && !inCorner(P, fouls.corner, ball.x, ball.y, P.option('mechanics.corner.exit', FOULS.cornerExit), { sameHalf: true })) { fouls.corner = null; fouls.cornerTurns = 0; }
    }
    if (fouls.deadTurns !== null && delayOn(P)) {
      const ball = ballOf(bodies);
      if (ball && ballMoved(P, ball, fouls)) fouls.deadTurns = null;
    }
  }
  // Faceoff spots below and above the centre, nearest first, kept on the ice.
  const FACEOFF_DYS = [0, -60, 60, -120, 120, -180, 180, -240, 240, -300, 300, -360, 360];
  function callFouls(P, bodies, fouls, rules = null, { start = bodies, plans, touchMask } = {}) {
    const ball = ballOf(bodies), skaterEnd = skaterEndOf(bodies);
    let cardMask = 0, creaseMask = 0, delayMask = 0;
    for (let team = 0; team < 2; team++) {
      const now = camping(P, bodies, team);
      if (now && fouls.crease[team]) {
        for (let i = 0; i < skaterEnd; i++) {
          const b = bodies[i];
          if (b.team === team && inCrease(P, b, team)) cardMask |= (1 << i);
        }
      }
      fouls.crease[team] = now && !fouls.crease[team];
    }
    creaseMask = cardMask;
    const corner = ball && P.option('mechanics.corner.enabled', true) ? cornerOf(P, ball.x, ball.y) : null;
    fouls.cornerTurns = corner === null ? 0 : corner === fouls.corner ? fouls.cornerTurns + 1 : 1;
    fouls.corner = corner;
    fouls.faceoff = fouls.cornerTurns > P.option('mechanics.corner.stallTurns', FOULS.stallTurns);
    if (fouls.faceoff) {
      let insideMask = 0, c0 = 0, c1 = 0;
      for (let i = 0; i < skaterEnd; i++) {
        const b = bodies[i];
        if (b.team >= 0 && !b.carded && inCorner(P, corner, b.x, b.y, b.radius)) {
          insideMask |= (1 << i);
          if (b.team === 0) c0++; else c1++;
        }
      }
      if (c0 !== c1) {
        const targetTeam = c0 > c1 ? 0 : 1;
        for (let i = 0; i < skaterEnd; i++) {
          if ((insideMask & (1 << i)) && bodies[i].team === targetTeam) cardMask |= (1 << i);
        }
      }
      fouls.corner = null; fouls.cornerTurns = 0;
    }
    fouls.delayed = false;
    if (ball && delayOn(P)) {
      const dead = fouls.deadTurns != null && !ballMoved(P, ball, fouls);
      fouls.deadTurns = dead ? fouls.deadTurns + 1 : 0;
      if (fouls.deadTurns > P.option('mechanics.delay.stallTurns', FOULS.delayTurns)) {
        for (let team = 0; team < 2; team++) {
          const i = teamChallenged(P, start, plans, team, touchMask) ? -1 : nearestToBall(bodies, team);
          if (i >= 0) delayMask |= (1 << i);
        }
        cardMask |= delayMask;
        fouls.delayed = fouls.faceoff = true;
        fouls.deadTurns = 0; fouls.corner = null; fouls.cornerTurns = 0;
      }
    } else fouls.deadTurns = 0;
    // A ball reset to centre ice starts its count afresh.
    if (fouls.faceoff) fouls.deadTurns = 0;
    if (cardMask !== 0) {
      const spots = rules ? kickoffSpots(P, rules, bodyRadiiByTeam(bodies)) : null;
      for (let i = 0; i < skaterEnd; i++) {
        if (!(cardMask & (1 << i))) continue;
        const b = bodies[i];
        P.endSuper(b, bodies);
        const sp = spots?.[b.team]?.[b.slot] || P.spawn(b.team, b.slot);
        b.x = sp.x; b.y = sp.y;
        b.vx = 0; b.vy = 0; b.omega = 0; b.launchSpin = 0;
        b.meter = 0; b.daze = 0; b.guarding = false; b.stunned = true; b.carded = true;
        const duration = P.option(creaseMask & (1 << i) ? 'mechanics.crease.penaltyTurns' : delayMask & (1 << i) ? 'mechanics.delay.penaltyTurns' : 'mechanics.corner.penaltyTurns', 1);
        if (duration > 1 || b.penaltyTurns) b.penaltyTurns = Math.max(duration, b.penaltyTurns ?? 0);
        if (b.superArm !== undefined) b.superArm = false;
      }
    }
    if (fouls.faceoff && ball) {
      const holding = P.holder(bodies);
      if (holding) P.endSuper(holding, bodies);
      const k = P.rink;
      let chosenY = k.cy;
      for (let yi = 0; yi < FACEOFF_DYS.length; yi++) {
        const y = k.cy + FACEOFF_DYS[yi];
        if (y < k.top + ball.radius || y > k.bottom - ball.radius) continue;
        let clear = true;
        for (let i = 0; i < skaterEnd; i++) {
          const b = bodies[i];
          if (b.team >= 0 && !b.carded && Math.hypot(b.x - k.cx, b.y - y) < b.radius + ball.radius) { clear = false; break; }
        }
        if (clear) { chosenY = y; break; }
      }
      ball.x = k.cx; ball.y = chosenY;
      ball.vx = 0; ball.vy = 0; ball.omega = 0;
      ball.stickOffset = null; ball.stuckTicks = 0;
      P.clearHeat(ball);
      P.clearStriker(ball);
    }
    if (ball) fouls.spot = { x: ball.x - P.rink.cx, y: ball.y - P.rink.cy };
    if (cardMask === 0) {
      fouls.cards = [];
    } else {
      const cards = [];
      for (let i = 0; i < skaterEnd; i++) if (cardMask & (1 << i)) cards.push(i);
      fouls.cards = cards;
    }
  }
  function finishTurn(P, bodies, stats, scores, goal, rules, bonus = {}, fouls = newFouls(), tally = null) {
    const METER = meterRules(P);
    const classic = !supersOn(rules), skaterEnd = skaterEndOf(bodies);
    P.stop(bodies, (timedTurns(rules) && goal === null) || Boolean(bonus.keepMotion));
    for (let i = 0; i < skaterEnd; i++) {
      const b = bodies[i];
      if (b.team < 0) continue;
      if (b.stunnedNext) {
        if (b.superActive) P.endSuper(b, bodies);
        b.stunned = true;
        b.stunnedNext = false;
      }
      b.carded = false;
      if (b.penaltyTurns > 0) {
        b.penaltyTurns--;
        if (b.penaltyTurns > 0) b.stunned = b.carded = true;
        else delete b.penaltyTurns;
      }
      if (b.stunTurns > 0) {
        b.stunned = true;
        if (--b.stunTurns === 0) delete b.stunTurns;
      }
    }
    if (goal === null) callFouls(P, bodies, fouls, rules, bonus);
    else {
      fouls.crease[0] = false; fouls.crease[1] = false;
      fouls.corner = null; fouls.cornerTurns = 0;
      fouls.deadTurns = 0; fouls.spot = { x: 0, y: 0 };
      fouls.cards = []; fouls.faceoff = false; fouls.delayed = false;
    }
    recordCards(tally, fouls.cards);
    if (goal !== null) {
      scores[goal]++;
      const concededTeam = 1 - goal;
      if (!classic) {
        for (let i = 0; i < skaterEnd; i++) {
          const b = bodies[i];
          if (b.team === concededTeam) gainMeterSilent(P, bodies, stats, b, i, METER.conceded);
        }
        if (bonus.ace != null) gainMeterSilent(P, bodies, stats, bodies[bonus.ace], bonus.ace, METER.ace);
        if (bonus.assist != null) gainMeterSilent(P, bodies, stats, bodies[bonus.assist], bonus.assist, METER.assist);
      }
    }
    return victory(rules, scores, bonus.clock ?? 0, bonus.turns ?? 0, bonus.overtime, goal).winner;
  }
  function cloneTally(t, skaterCount = 6) {
    if (!t) return newTally(skaterCount);
    const pad = a => { const out = [...a]; while (out.length < skaterCount) out.push(0); return out; };
    return {
      goals: pad(t.goals), assists: pad(t.assists), saves: pad(t.saves), bigSaves: pad(t.bigSaves),
      shots: pad(t.shots), checks: pad(t.checks), topSpeed: pad(t.topSpeed), cards: pad(t.cards), deficit: [...t.deficit]
    };
  }
  const TWO_PI = 2 * Math.PI;
  function fastNormalizePlans(moves) {
    const n = moves.length, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = moves[i];
      out[i] = { angle: ((p.angle % TWO_PI) + TWO_PI) % TWO_PI, power: p.power, spin: p.spin, superArm: p.superArm, guard: p.guard };
    }
    return out;
  }
  function cloneFastSkater(P, b) {
    const rad = b.radius ?? 25, mass = b.mass ?? 3, fric = b.friction ?? 150;
    return {
      x: b.x, y: b.y, vx: b.vx || 0, vy: b.vy || 0, omega: b.omega || 0, rotation: b.rotation || 0,
      team: b.team, slot: b.slot,
      sizeMult: b.sizeMult ?? 1,
      radius: rad, mass, friction: fric, reach: b.reach ?? rad, strength: b.strength ?? 1, stability: b.stability ?? 1, bounciness: b.bounciness ?? 1,
      baseRadius: b.baseRadius ?? rad, baseMass: b.baseMass ?? mass, baseFriction: b.baseFriction ?? fric,
      baseReach: b.baseReach ?? b.reach ?? rad, baseStrength: b.baseStrength ?? b.strength ?? 1,
      baseStability: b.baseStability ?? b.stability ?? 1, baseBounciness: b.baseBounciness ?? b.bounciness ?? 1,
      grip: b.grip ?? .3, maxSpin: b.maxSpin ?? 15, impulse: b.impulse ?? P.IMPULSE, curveMult: b.curveMult ?? 1, curveFactor: b.curveFactor ?? P.SKATER_CURVE, power: b.power ?? 1,
      synergyMult: b.synergyMult ?? 1, chemistryMult: b.chemistryMult ?? 1,
      meter: b.meter || 0, meterTick: b.meterTick ?? -Infinity, daze: b.daze || 0, spinStrike: b.spinStrike || 0, launchSpin: b.launchSpin || 0,
      pocketTicks: b.pocketTicks || 0, pocketAngle: b.pocketAngle || 0, pocketHip: b.pocketHip || 0, wristTicks: b.wristTicks || 0, wristAngle: b.wristAngle || 0, wristWeight: b.wristWeight || 0,
      superTicks: b.superTicks || 0, superHoldTicks: b.superHoldTicks || 0, superBonusTicks: b.superBonusTicks || 0, superBonusRefund: b.superBonusRefund || 0, ironCooldownTicks: b.ironCooldownTicks || 0,
      guarding: Boolean(b.guarding), ironGuard: Boolean(b.ironGuard),
      usedSuperThisTurn: Boolean(b.usedSuperThisTurn), superHit: Boolean(b.superHit), superRefunded: Boolean(b.superRefunded), shockwaveFired: Boolean(b.shockwaveFired),
      carded: Boolean(b.carded), stunned: Boolean(b.stunned), stunnedNext: Boolean(b.stunnedNext), holding: Boolean(b.holding),
      superActive: b.superActive || null, equippedSuper: b.equippedSuper || null, personality: b.personality || null
    };
  }
  function cloneFastBall(b) {
    return {
      x: b.x, y: b.y, vx: b.vx || 0, vy: b.vy || 0, omega: b.omega || 0, rotation: b.rotation || 0,
      team: -1,
      radius: b.radius ?? 18, mass: b.mass ?? 1, friction: b.friction ?? 85, grip: b.grip ?? .3, maxSpin: b.maxSpin ?? 8, curveMult: b.curveMult ?? 1,
      fireTicks: b.fireTicks || 0, onFire: Boolean(b.onFire), pace: b.pace || 0,
      strikerPower: b.strikerPower ?? 1, strikerSynergy: b.strikerSynergy ?? 1, strikerTeam: b.strikerTeam ?? -1, strikerSlot: b.strikerSlot ?? -1,
      openingShot: Boolean(b.openingShot), wallBanked: Boolean(b.wallBanked), stuckTicks: b.stuckTicks || 0,
      stickOffset: b.stickOffset ? { x: b.stickOffset.x, y: b.stickOffset.y } : null
    };
  }
  function resolveTurn(P, state, moves, { effects = true, ticks: maxTicks = Infinity, decided = null, watch = null, preservePartial = false, fastSearch = false, fastTick = false } = {}) {
    if (!fastSearch && (state.version !== VERSION || !checkRules(state.rules))) throw new Error('Unsupported match rules.');
    const rules = state.rules;
    P = physics(P, rules);
    const layout = rosterLayout(rules);
    if (!Array.isArray(moves) || moves.length !== layout.skaters) throw new Error('Both teams must submit.');
    if (!fastSearch && (!Array.isArray(state.bodies) || state.bodies.length !== layout.total)) throw new Error('Roster does not match match rules.');
    const plans = fastSearch
      ? fastNormalizePlans(moves)
      : [...validatePlans(moves.slice(0, layout.counts[0]), layout.counts[0]), ...validatePlans(moves.slice(layout.counts[0]), layout.counts[1])];
    const bodies = new Array(state.bodies.length);
    for (let i = 0; i < state.bodies.length; i++) {
      const b = state.bodies[i];
      if (b.team === -1) {
        bodies[i] = fastSearch ? cloneFastBall(b) : { ...b, stickOffset: b.stickOffset ? { x: b.stickOffset.x, y: b.stickOffset.y } : null };
      } else if (fastSearch) {
        bodies[i] = cloneFastSkater(P, b);
      } else {
        const copy = { ...b, equippedSuper: b.equippedSuper ? { ...b.equippedSuper } : null };
        if (copy.personality) copy.personality = { ...copy.personality };
        bodies[i] = copy;
      }
    }
    for (let i = 0; i < layout.skaters; i++) {
      if (state.bodies[i].penaltyTurns) bodies[i].penaltyTurns = state.bodies[i].penaltyTurns;
      if (state.bodies[i].stunTurns) bodies[i].stunTurns = state.bodies[i].stunTurns;
    }
    const foulsCopy = state.fouls
      ? { crease: [state.fouls.crease[0], state.fouls.crease[1]], corner: state.fouls.corner, cornerTurns: state.fouls.cornerTurns,
        deadTurns: state.fouls.deadTurns, spot: { x: state.fouls.spot.x, y: state.fouls.spot.y },
        cards: state.fouls.cards ? [...state.fouls.cards] : [], faceoff: Boolean(state.fouls.faceoff), delayed: Boolean(state.fouls.delayed) }
      : newFouls();
    const next = { ...state, bodies, stats: fastSearch ? (state.stats || []) : (state.stats ? state.stats.map(s => (s ? { ...s } : s)) : []), scores: [state.scores[0], state.scores[1]], fouls: foulsCopy };
    const clock = state.clock || 0;
    const METER = meterRules(P);
    const classic = !supersOn(rules), fullLimit = liveTurnTicks(rules, clock, state.overtime), limit = Math.min(fullLimit, maxTicks);
    for (let i = 0; i < layout.skaters; i++) {
      const b = bodies[i];
      if (plans[i].superArm && (classic || !superAvailable(P, b))) throw new Error('Super unavailable.');
      if (b.superArm !== undefined) b.superArm = false;
    }
    const initialBodies = effects ? structuredClone(bodies) : null;
    const useFastTick = fastSearch && fastTick;
    const play = useFastTick ? null : newPlay(state.play, layout.skaters);
    P.startTurn(bodies, plans);
    let goal = null, ticks = 0, currentTick = 0, hitDecided = false;
    const saved = [], struck = [], stops = [];
    const tally = fastSearch ? null : cloneTally(state.tally, layout.skaters);
    let touchMask = 0;
    const delayLive = delayOn(P);
    let hasFoul = next.fouls.crease[0] || next.fouls.crease[1] || next.fouls.corner !== null || (delayLive && next.fouls.deadTurns !== null);
    if (useFastTick) {
      const warned = delayWarned(P, next.fouls);
      const onCollide = contact => {
        if (warned && !contact.plow) {
          const player = toucher(contact.a, contact.b, contact.speed);
          if (player) touchMask |= 1 << findSkaterIdx(bodies, player);
        }
        if (!contact.plow) contactMeterSilent(P, bodies, next.stats, contact.a, contact.b, contact.speed, clock + currentTick, classic, contact.passerSlot);
        if (watch?.collide) watch.collide(contact);
      };
      const onWall = watch?.wall || null;
      for (let tick = 1; tick <= limit; tick++) {
        currentTick = tick;
        goal = P.step(bodies, P.DT, onCollide, onWall, null, null);
        if (hasFoul) {
          lapseFouls(P, bodies, next.fouls);
          hasFoul = next.fouls.crease[0] || next.fouls.crease[1] || next.fouls.corner !== null || (delayLive && next.fouls.deadTurns !== null);
        }
        ticks = tick;
        if (goal !== null || P.settled(bodies) || tick === limit) break;
        if (decided && decided(bodies)) { hitDecided = true; break; }
      }
    } else {
      const skipSaves = fastSearch && classic;
      const tickFx = {
        collide: contact => {
          if (!contact.plow) contactMeterSilent(P, bodies, next.stats, contact.a, contact.b, contact.speed, clock + currentTick, classic, contact.passerSlot);
          watch?.collide?.(contact);
        },
        wall: watch?.wall
      };
      for (let tick = 1; tick <= limit; tick++) {
        currentTick = tick;
        const result = playTick(P, bodies, play, tickFx, tally, effects, skipSaves);
        goal = result.goal;
        touchMask |= result.touchMask;
        if (hasFoul) {
          lapseFouls(P, bodies, next.fouls);
          hasFoul = next.fouls.crease[0] || next.fouls.crease[1] || next.fouls.corner !== null || (delayLive && next.fouls.deadTurns !== null);
        }
        for (let si = 0; si < result.saves.length; si++) {
          const save = result.saves[si];
          saved.push({ tick, ...save });
          if (!save.own && !classic) gainMeterSilent(P, bodies, next.stats, bodies[save.index], save.index, METER.save);
        }
        if (result.struck) struck.push(tick);
        if (result.stop) stops.push({ tick, ms: result.stop });
        ticks = tick;
        const settled = P.settled(bodies);
        if (goal !== null || settled || tick === limit) break;
        if (decided?.(bodies)) { hitDecided = true; break; }
      }
    }
    const ace = goal !== null && !state.roundTurns;
    const call = (goal === null || useFastTick)
      ? { scorer: null, assist: null, own: false, label: null }
      : callGoal(P, bodies, play, tally, goal, ace);
    const partial = preservePartial && !hitDecided && goal === null && ticks < fullLimit && !P.settled(bodies);
    if (!partial) {
      const turns = state.turn;
      finishTurn(P, bodies, next.stats, next.scores, goal, rules,
        { ace: ace && !call.own ? call.scorer : null, assist: call.assist, clock: clock + ticks, turns, overtime: state.overtime, start: state.bodies, plans, touchMask }, next.fouls, tally);
      const outcome = victory(rules, next.scores, clock + ticks, turns, state.overtime, goal);
      next.winner = outcome.winner;
      if (victoryActive(rules)) next.overtime = outcome.overtime;
      if (goal !== null && tally) noteScore(tally, next.scores);
      next.roundTurns = goal === null ? (state.roundTurns || 0) + 1 : 0;
      next.turn++;
      next.phase = outcome.ended ? 'over' : goal !== null ? 'goal' : 'plan';
    }
    next.clock = clock + ticks;
    next.play = useFastTick ? null : (goal === null && !next.fouls.faceoff ? play : newPlay({}, layout.skaters));
    next.tally = tally;
    return { state: next, touchMask, replay: { version: VERSION, turn: state.turn, plans, ticks, goal, scorer: call.scorer, assist: call.assist,
      label: call.label, saves: saved, struck, stops, initialBodies } };
  }
  // Change a local game's rules between turns. Identity follows (team, slot), never the
  // absolute index: adding a left skater shifts every right skater and the ball.
  // Skaters describe the destination lineup, just as in kickoffBodies.
  function reconfigure(P, state, rules, skaters) {
    if (state.version !== VERSION || (state.phase && state.phase !== 'plan')) throw new Error('Change rules between turns.');
    checkRules(rules);
    const before = rosterLayout(state.rules), after = rosterLayout(rules);
    if (state.bodies.length !== before.total || skaters.length !== after.skaters) throw new Error('Roster does not match rules.');
    const W = physics(P, rules), from = physics(P, state.rules).rink, to = W.rink;
    const x = v => to.left + (v - from.left) * ((to.right - to.left) / (from.right - from.left));
    const y = v => to.top + (v - from.top) * ((to.bottom - to.top) / (from.bottom - from.top));
    const bodies = kickoffBodies(P, rules, skaters);
    const source = bodies.slice(0, -1).map(b => b.slot < before.counts[b.team] ? b.slot + (b.team ? before.counts[0] : 0) : null);
    const destination = new Map();
    source.forEach((j, i) => { if (j != null) destination.set(j, i); });
    const index = i => destination.get(i) ?? null;
    const placed = [], liveBall = structuredClone(state.bodies[before.skaters]);
    for (const key of ['radius', 'mass', 'friction', 'grip', 'maxSpin']) liveBall[key] = bodies[after.skaters][key];
    bodies[after.skaters] = liveBall;
    if (liveBall.strikerSlot >= after.counts[liveBall.strikerTeam]) W.clearStriker(liveBall);
    function constrain(b) {
      // Resize into the rounded boards without bouncing, scoring or imparting speed.
      const r = b.radius, c = Math.max(to.corner, r);
      const cx = Math.max(to.left + c, Math.min(to.right - c, b.x));
      const cy = Math.max(to.top + c, Math.min(to.bottom - c, b.y));
      const dx = b.x - cx, dy = b.y - cy, d = Math.hypot(dx, dy);
      if (d > c - r) { b.x = cx + dx * (c - r) / d; b.y = cy + dy * (c - r) / d; }
    }
    function place(b) {
      if (from !== to) { b.x = x(b.x); b.y = y(b.y); constrain(b); }
      placed.push(b);
    }
    place(liveBall);
    source.forEach((j, i) => {
      const fresh = bodies[i], s = skaters[i];
      fresh.personality = s.personality ?? null;
      if (j === null) return;
      const old = state.bodies[j];
      const b = bodies[i] = { ...old, equippedSuper: fresh.equippedSuper, superBonusTicks: fresh.superBonusTicks,
        superBonusRefund: fresh.superBonusRefund, personality: fresh.personality, superArm: false };
      if (b.superActive && (b.superActive !== b.equippedSuper?.key || !W.superEnabled(b.superActive))) W.endSuper(b, bodies);
      applyStats(W, b, s.stats, rules);
      place(b);
    });
    const holder = W.holder(bodies);
    if (!holder && W.holder(state.bodies)) { liveBall.stickOffset = null; liveBall.stuckTicks = 0; }
    if (holder && liveBall.stickOffset && from !== to) {
      liveBall.x = holder.x + liveBall.stickOffset.x;
      liveBall.y = holder.y + liveBall.stickOffset.y;
      constrain(liveBall);
      liveBall.stickOffset = { x: liveBall.x - holder.x, y: liveBall.y - holder.y };
    }
    // Arrivals have no collision path. Find an unoccupied landing near the formation spot.
    source.forEach((j, i) => {
      if (j !== null) return;
      const b = bodies[i], ox = b.x, oy = b.y;
      for (let n = 1; n <= 512 && placed.some(p => Math.hypot(p.x - b.x, p.y - b.y) < p.radius + b.radius); n++) {
        const d = Math.sqrt(n) * b.radius;
        b.x = ox + Math.cos(n * 2.4) * d; b.y = oy + Math.sin(n * 2.4) * d;
        constrain(b);
      }
      placed.push(b);
    });

    const play = newPlay(state.play, before.skaters);
    play.last = index(play.last);
    play.lastTouch = play.lastTouch.map(index);
    play.assist = play.assist.map(index);
    play.shotX = play.shotX.map(v => v == null ? null : x(v));
    play.credit = Object.fromEntries(Object.entries(play.credit).filter(([i]) => index(+i) != null).map(([i, v]) => [index(+i), v]));
    play.checks = source.map(j => {
      const check = play.checks[j], checker = index(check?.checker);
      return checker == null ? null : { ...check, checker };
    });
    for (const [key, fields] of [['lastPass', ['from', 'to']], ['passOrigin', ['from']], ['selfSnap', ['scorer']]]) {
      for (const field of fields) {
        if (!play[key]) break;
        const next = index(play[key][field]);
        if (next == null) play[key] = null;
        else play[key][field] = next;
      }
    }
    const tally = newTally(after.skaters);
    if (state.tally) {
      for (const key of Object.keys(tally)) tally[key] = key === 'deficit' ? [...state.tally.deficit] : source.map(j => state.tally[key][j] ?? 0);
    }
    const fouls = structuredClone(state.fouls ?? newFouls());
    fouls.cards = fouls.cards.map(index).filter(i => i != null);
    fouls.spot = { x: x(from.cx + fouls.spot.x) - to.cx, y: y(from.cy + fouls.spot.y) - to.cy };
    return { ...state, rules, bodies, stats: skaters.map(s => s.stats), play, fouls, tally, scores: [...state.scores] };
  }

  // Fast-forwards a locked turn into the public state of the next playable turn (or post-goal kickoff),
  // returning null when the turn ends the match.
  function advanceTurnState(P, state, moves, skaters = null) {
    const { state: next } = resolveTurn(P, state, moves, { effects: false });
    if (next.phase === 'over') return null;
    if (next.phase === 'goal') {
      const layout = rosterLayout(next.rules);
      const bodies = Array.isArray(skaters) && skaters.length === layout.skaters
        ? kickoffBodies(P, next.rules, skaters, next.bodies)
        : resetToKickoff(P, next.bodies, next.rules);
      if (Array.isArray(skaters)) {
        for (let i = 0; i < layout.skaters; i++) {
          if (skaters[i]?.personality) bodies[i].personality = skaters[i].personality;
        }
      }
      return {
        ...next,
        bodies,
        roundTurns: 0,
        fouls: newFouls(),
        play: newPlay(null, layout.skaters),
        phase: 'plan'
      };
    }
    return next;
  }
  const api = { VERSION, ONLINE, RULES, MODES, GOAL_REPLAY_DELAY, GOAL_REPLAY_HOLD, SHOT_SURVIVE_TICKS, replaySpeed, postGoalSpeed, replayMilliseconds, validatePlans, rule, modeName, rulesName, builtInId, rulesForSeat, checkRules, physics, rosterLayout, skaterEndOf, ballOf, radiiForStats, kickoffSpots, kickoff, kickoffBodies, resetToKickoff, teamUnavailable, idlePlans, planningMilliseconds, timedTurns, turnTicks, supersOn, equalStats, goalsToWin, superAvailable, startingMeter, victory, victoryActive, victoryLabels, liveTurnTicks, applyStats, METER, meterRules, SAVE, FOULS, newFouls, delayWarned, ballMoved, teamChallenged, nearestToBall, inCrease, attackZoneLine, inAttackZone, camping, cornerBox, inCorner, cornerOf, lapseFouls, callFouls, BIG_SHOT, HIT_STOP, SCREEN_SHAKE, superStat, gainMeter, contactMeter, toucher, saves, credit, responsibleTeam, newPlay, newTally, recordSaves, recordGoal, recordCards, playTick, cloneFastBall, callGoal, noteScore, honours, finishTurn, resolveTurn, reconfigure, advanceTurnState, idlePlan };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ububallMatch = api;
})(globalThis);
