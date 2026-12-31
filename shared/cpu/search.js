/* Two-stage gated rollout search, lazy wobble, guided shot bracketing, and adversarial counter-search. */
'use strict';
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const {
    P, M, HOLD, GUARD, LEVELS, WEIGHTS, SEARCH_TICKS,
    RINK_LEFT, RINK_RIGHT, RINK_TOP, RINK_BOTTOM, RINK_CY, GOALS,
    SHOT_DRIVE, decided, randomSource,
    creativityOf, behindBall, getIntent, copy, fitsRole, teamRange, roles
  } = K;
  const { aim, strike, goalStrike } = K;
  const { canOccupyCrease, goalPocketPoint, bestBankTargetY, assessOpponentThreat, scanGoalAperture, goalieDives } = K;
  const { legacy } = K;
  const { options, jointTeamPlays, superHelpsMove, wobble } = K;
  const { syncSlidesFromBodies, strikeAccess, coneCover, evaluateBodies, planBasinKey } = K;
  const { NN_MAX_INPUT_DIM, encodeState, decodePolicyPlans, getModel, forward, modelSupportsRules, rulesFamiliarityV4 } = K;
  const rootObsBuf = new Float32Array(NN_MAX_INPUT_DIM);
  // Role-ranked slot buffers for v2 (three slots) and v3 (eight slots) observations.
  const newPerm = () => [0, 1, 2, -1, -1, -1, -1, -1];
  const { buildOpponentResponses, sanitizePredictedMove, learnedOpponentResponses } = K;
  const { runMultiTurnLookaheadSteps } = K;
  const CANCEL_ABORT = Symbol('cpu-cancelled');
  const defaultYield = (() => {
    if (typeof setImmediate === 'function') return () => new Promise(resolve => setImmediate(resolve));
    if (typeof MessageChannel === 'function') {
      // Searches for both teams can be waiting at once on one worker; each message wakes the oldest.
      const ch = new MessageChannel(), waiting = [];
      ch.port1.onmessage = () => waiting.shift()?.();
      return () => new Promise(resolve => {
        waiting.push(resolve);
        ch.port2.postMessage(0);
      });
    }
    return () => new Promise(resolve => setTimeout(resolve, 0));
  })();

  function prepareSearchState(input, classic) {
    let maxMeterTick = -Infinity;
    let needCopy = classic;
    const skaterCount = M.skaterEndOf(input.bodies);
    for (let i = 0; i < skaterCount; i++) {
      const b = input.bodies[i];
      if (b.superArm || (b.equippedSuper && !P.superEnabled(b.equippedSuper.key))) needCopy = true;
      if (Number.isFinite(b.meterTick) && b.meterTick > maxMeterTick) maxMeterTick = b.meterTick;
    }
    let bodies = input.bodies;
    if (needCopy) {
      bodies = new Array(input.bodies.length);
      for (let i = 0; i < skaterCount; i++) {
        const s = input.bodies[i];
        const copyB = { ...s };
        if ('superArm' in copyB) copyB.superArm = false;
        if (classic || (s.equippedSuper && !P.superEnabled(s.equippedSuper.key))) {
          copyB.meter = 0;
          copyB.equippedSuper = null;
          if ('superKey' in copyB) copyB.superKey = null;
        }
        bodies[i] = copyB;
      }
      if (input.bodies.length > skaterCount) bodies[skaterCount] = input.bodies[skaterCount];
    }
    const clock = input.clock !== undefined
      ? input.clock
      : (maxMeterTick > -Infinity ? maxMeterTick + M.METER.cooldownTicks : undefined);
    return {
      version: input.version,
      rules: input.rules,
      bodies,
      stats: input.stats || [],
      scores: input.scores ? [input.scores[0], input.scores[1]] : [0, 0],
      turn: input.turn,
      roundTurns: input.roundTurns || 0,
      clock,
      overtime: input.overtime,
      fouls: input.fouls
    };
  }

  function cleanGoalMove(body, ball, goalX, targetY, superKey, spin, bankSide = 0) {
    const gs = goalStrike(body, ball, goalX, targetY, superKey, spin, SHOT_DRIVE, bankSide);
    if (gs.valid) return { angle: gs.angle, power: gs.power, spin: gs.spin, superArm: gs.superArm, guard: false };
    const fb = strike(body, ball, goalX, targetY, superKey, spin, SHOT_DRIVE);
    fb.power = 1;
    if (superKey) fb.superArm = true;
    return fb;
  }

  function createPlanStepper(input, team = 1, config = {}) {
    if (team !== 0 && team !== 1) throw new Error('Invalid CPU team.');
    const level = config.level || 'medium';
    if (!Object.hasOwn(LEVELS, level)) throw new Error('Invalid CPU level.');
    const settings = { ...LEVELS[level], ...config };
    const rawWeights = { ...WEIGHTS, ...config.weights };
    if (!Number.isInteger(settings.candidates) || settings.candidates < 1 || settings.candidates > 1000 ||
        !Number.isInteger(settings.opponents) || settings.opponents < 1 || settings.opponents > 5 ||
        !Number.isFinite(settings.risk) || settings.risk < 0 || settings.risk > 1 ||
        !Number.isFinite(settings.temperature) || settings.temperature <= 0 ||
        (settings.wobble !== undefined && typeof settings.wobble !== 'boolean') ||
        (settings.fastTick !== undefined && typeof settings.fastTick !== 'boolean') ||
        (settings.learn !== undefined && typeof settings.learn !== 'boolean') ||
        (settings.counterBudget !== undefined && (!Number.isInteger(settings.counterBudget) || settings.counterBudget < 0 || settings.counterBudget > 200)) ||
        (settings.counterTop !== undefined && (!Number.isInteger(settings.counterTop) || settings.counterTop < 1 || settings.counterTop > 40)) ||
        (settings.counterRounds !== undefined && (!Number.isInteger(settings.counterRounds) || settings.counterRounds < 0 || settings.counterRounds > 4)) ||
        (settings.searchTicks !== undefined && (!Number.isInteger(settings.searchTicks) || settings.searchTicks < 30 || settings.searchTicks > 2880)) ||
        (settings.lookaheadTop !== undefined && (!Number.isInteger(settings.lookaheadTop) || settings.lookaheadTop < 0 || settings.lookaheadTop > 20)) ||
        (settings.lookaheadBreadth !== undefined && (!Number.isInteger(settings.lookaheadBreadth) || settings.lookaheadBreadth < 2 || settings.lookaheadBreadth > 8)) ||
        (settings.lookaheadTicks !== undefined && (!Number.isInteger(settings.lookaheadTicks) || settings.lookaheadTicks < 60 || settings.lookaheadTicks > 2880)) ||
        (settings.lookaheadBudget !== undefined && (!Number.isInteger(settings.lookaheadBudget) || settings.lookaheadBudget < 0 || settings.lookaheadBudget > 400)) ||
        (settings.pulseDepth !== undefined && (!Number.isInteger(settings.pulseDepth) || settings.pulseDepth < 1 || settings.pulseDepth > 3)) ||
        (settings.foresee != null && (!Number.isInteger(settings.foresee.candidates) || settings.foresee.candidates < 1 || settings.foresee.candidates > 1000)) ||
        (settings.godBridgeDual !== undefined && typeof settings.godBridgeDual !== 'boolean') ||
        (settings.screenTop !== undefined && (!Number.isInteger(settings.screenTop) || settings.screenTop < 1 || settings.screenTop > 1000)) ||
        (settings.wobbleTop !== undefined && (!Number.isInteger(settings.wobbleTop) || settings.wobbleTop < 0 || settings.wobbleTop > 1000)) ||
        (settings.nn !== undefined && settings.nn !== true && settings.nn !== false && settings.nn !== 'only') ||
        (settings.nnWeight !== undefined && (!Number.isFinite(settings.nnWeight) || settings.nnWeight < 0 || settings.nnWeight > 1)) ||
        (settings.nnScale !== undefined && (!Number.isFinite(settings.nnScale) || settings.nnScale < 0)) ||
        (settings.nnPolicy !== undefined && typeof settings.nnPolicy !== 'boolean') ||
        (settings.nnOpponent !== undefined && typeof settings.nnOpponent !== 'boolean') ||
        Object.values(rawWeights).some(v => !Number.isFinite(v) || v < 0)) throw new Error('Invalid CPU search settings.');

    if (level === 'ballistic' && settings.nn !== true) throw new Error('Ballistic requires hybrid neural search.');
    const layout = M.rosterLayout(input.rules);
    // v2 specialists play only the standard 3v3 game; a v3 model plays the rules its capabilities cover.
    const configuredModel = getModel(settings);
    const nnModel = configuredModel && modelSupportsRules(configuredModel, input.rules) ? configuredModel : null;
    if (level === 'ballistic' && !nnModel) return createPlanStepper(input, team, { ...config, level: 'god', nn: false });

    const started = performance.now(), random = randomSource(config.seed ?? 1);
    const classic = !M.supersOn(input.rules);
    const state = prepareSearchState(input, classic);

    const tr = teamRange(state.bodies, team);
    const ownStart = tr.start, ownCount = tr.count;
    if (M.teamUnavailable(state.bodies, team)) {
      return (function*() {
        return {
          plans: M.idlePlans(ownCount),
          diagnostics: { level, candidates: 0, simulations: 0, ticks: 0, lookaheadSimulations: 0, score: 0, milliseconds: performance.now() - started }
        };
      })();
    }
    // Scale preset search budgets for rosters larger than 3v3 so pairwise collision cost stays bounded
    // within the browser worker timeout while preserving 3v3 presets bit-identically.
    if (tr.skaters > 6) {
      const pairScale = Math.max(0.22, 21 / ((tr.skaters + 1) * tr.skaters * 0.5));
      if (config.candidates === undefined) settings.candidates = Math.max(6, Math.round(settings.candidates * pairScale));
      if (config.opponents === undefined && tr.skaters >= 12) settings.opponents = Math.min(settings.opponents, 3);
      if (config.counterBudget === undefined && settings.counterBudget) {
        settings.counterBudget = Math.max(4, Math.round(settings.counterBudget * pairScale));
      }
      if (config.counterTop === undefined && settings.counterTop && tr.skaters >= 12) {
        settings.counterTop = Math.min(settings.counterTop, 4);
      }
      if (config.counterRounds === undefined && settings.counterRounds && tr.skaters >= 12) {
        settings.counterRounds = 1;
      }
      if (config.lookaheadBudget === undefined && settings.lookaheadBudget) {
        settings.lookaheadBudget = Math.max(8, Math.round(settings.lookaheadBudget * pairScale));
      }
      if (config.lookaheadTop === undefined && settings.lookaheadTop && tr.skaters >= 12) {
        settings.lookaheadTop = Math.min(settings.lookaheadTop, 2);
      }
    }
    // God first searches the turn from the opponent's side, with a smaller budget, and plans against the move it finds.
    if (settings.foresee && !config.foreseen) {
      const { foresee } = settings;
      const cap = key => Math.min(foresee[key] ?? settings[key] ?? 0, settings[key] ?? 0);
      return (function*() {
        const rival = yield* createPlanStepper(input, 1 - team, {
          level: 'god', nn: false, foresee: null, seed: ((config.seed ?? 1) ^ 0x5f3759df) >>> 0,
          candidates: cap('candidates'), counterBudget: cap('counterBudget'), lookaheadTop: cap('lookaheadTop'),
          ...(config.history ? { history: config.history } : {}), ...(config.shouldCancel ? { shouldCancel: config.shouldCancel } : {})
        });
        const result = yield* createPlanStepper(input, team, { ...config, foreseen: rival.plans });
        const d = result.diagnostics;
        d.simulations += rival.diagnostics.simulations;
        d.ticks += rival.diagnostics.ticks;
        d.lookaheadSimulations += rival.diagnostics.lookaheadSimulations;
        d.milliseconds = performance.now() - started;
        return result;
      })();
    }
    const avgTrait = key => {
      let sum = 0;
      for (let i = 0; i < ownCount; i++) sum += state.bodies[ownStart + i].personality?.[key] ?? 31.5;
      return sum / (ownCount * 63);
    };
    const agg = avgTrait('aggression'), cre = avgTrait('creativity'), tmw = avgTrait('teamwork'), clu = avgTrait('clutch');
    const deficit = Math.max(0, (state.scores?.[1 - team] ?? 0) - (state.scores?.[team] ?? 0));
    const advancedVictory = M.victoryActive(state.rules);
    const goals = M.goalsToWin(state.rules);
    const matchPt = !advancedVictory && goals === 5 ? state.scores[1 - team] >= 4 : state.overtime || (goals !== null &&
      M.victory(state.rules, team ? [state.scores[0] + 1, state.scores[1]] : [state.scores[0], state.scores[1] + 1], 0, 0).winner === 1 - team) ||
      (advancedVictory && state.rules.settings.victory.turns === state.turn);
    const pressure = Math.min(1, deficit * 0.25 + (matchPt ? 0.4 : 0));
    const surge = pressure * (clu - 0.5) * 2;
    const style = { agg, cre, tmw, surge, dir: team ? -1 : 1 };

    const weights = { ...rawWeights };

    // A side shared with people: `fixed` holds their locked moves by team slot (null for the CPU's own), so every
    // candidate plays them as they are and the search only chooses the rest.
    const pin = config.fixed ? moves => moves.map((move, k) => config.fixed[k] ?? move) : moves => moves;
    let best = pin(legacy(state, team)), evaluated = 0;
    // Lookahead calls back into first-turn aim checks. Count every rollout at
    // the same boundary, including work done before a cooperative cancellation.
    const work = { simulations: 0, ticks: 0, lookaheadSimulations: 0 };
    function resolveRollout(start, moves, options) {
      const result = M.resolveTurn(P, start, moves, options);
      work.simulations++;
      work.ticks += result.replay.ticks;
      return result;
    }
    const startCreaseWarned = Boolean(state.fouls?.crease?.[team]);
    const jobs = roles(state, team);
    const primaryAtkIdx = jobs.indexOf('attack');
    const defRoleIdx = jobs.indexOf('defend');
    const ownGoalX = team ? RINK_RIGHT : RINK_LEFT;
    const atkGoalX = team ? RINK_LEFT : RINK_RIGHT;
    // The goal this team defends (OG) and the one it attacks (AG).
    const OG = GOALS[team], AG = GOALS[1 - team];
    const step4Threat = assessOpponentThreat(state, team, classic);
    const pulse = M.timedTurns(state.rules);
    const fullTurnTicks = M.liveTurnTicks(state.rules, state.clock, state.overtime);
    if (settings.nn === 'only') {
      if (!nnModel) throw new Error('Neural weights are required for nn: "only" mode.');
      syncSlidesFromBodies(state.bodies);
      const ball0 = state.bodies[tr.ball], ballR0 = ball0.radius || 18;
      const permOnly = newPerm();
      const obsOnly = encodeState(state, team, {
        format: nnModel.format,
        skipRulesCopy: nnModel.format === 4,
        skipZeroPad: nnModel.format === 4,
        strikeOwn: strikeAccess(state.bodies, team, ball0.x, ball0.y, ballR0),
        strikeOther: strikeAccess(state.bodies, 1 - team, ball0.x, ball0.y, ballR0),
        coneOwn: coneCover(state.bodies, team, ball0.x, ball0.y, state.fouls),
        coneOther: coneCover(state.bodies, 1 - team, ball0.x, ball0.y, state.fouls)
      }, rootObsBuf, permOnly);
      const nnOut = forward(obsOnly, true, nnModel, state.rules);
      const onlyPlans = M.validatePlans(decodePolicyPlans(nnOut.polOut, state, team, permOnly, classic, 0, random), ownCount);
      return (function*() {
        return {
          plans: onlyPlans,
          diagnostics: {
            level,
            nn: 'only',
            candidates: 1,
            simulations: 0,
            ticks: 0,
            lookaheadSimulations: 0,
            score: nnOut.value * weights.goal * 0.75,
            milliseconds: performance.now() - started
          }
        };
      })();
    }
    const shouldCancel = typeof config.shouldCancel === 'function' ? config.shouldCancel : null;
    const checkCancel = shouldCancel ? () => { if (shouldCancel()) throw CANCEL_ABORT; } : null;
    const baseNnWeight = nnModel ? (settings.nnWeight ?? 0.50) : 0;
    const nnWeight = (nnModel && nnModel.format === 4 && config.nnWeight === undefined) ? baseNnWeight * rulesFamiliarityV4(state.rules) : baseNnWeight;
    const nnCtx = nnModel ? {
      model: nnModel,
      weight: nnWeight,
      scale: settings.nnScale ?? (weights.goal * 0.12),
      classic,
      stats: state.stats,
      blitz: M.planningMilliseconds(state.rules) !== null,
      scores: state.scores,
      roundTurns: (state.roundTurns || 0) + 1,
      // v3 match context for positions after this turn resolves.
      format: nnModel.format,
      rules: state.rules,
      clock: (state.clock || 0) + fullTurnTicks,
      turn: (state.turn || 1) + 1,
      overtime: state.overtime || null,
      evaluations: 0
    } : null;
    let nnProposals = 0;
    const baseHorizon = settings.searchTicks || SEARCH_TICKS;
    const searchTicks = startCreaseWarned ? fullTurnTicks : baseHorizon;
    const needSettledCache = (settings.lookaheadTop || 0) > 0;

    const reuseGoals = level === 'hard' && settings.counterBudget;
    const results = new Map();
    const activeMasks = new Map();
    const rolloutMeta = new Map();
    const settledStates = needSettledCache ? new Map() : null;
    // IDs belong to this search. Copies with edited power and locked moves reused
    // on another turn must never inherit a previous candidate's cache key.
    const moveIds = new WeakMap();
    const movePool = new Map();
    let nextMoveId = 4;
    const number = n => Object.is(n, -0) ? '-0' : n;
    function getMoveId(p) {
      if (p.guard || !p.power) return 1 + (p.superArm ? 2 : 0) + (p.guard ? 1 : 0);
      let id = moveIds.get(p);
      if (id !== undefined) return id;
      const sig = `${number(p.angle)},${number(p.power)},${number(p.spin)},${p.superArm}`;
      id = movePool.get(sig);
      if (id === undefined) {
        id = ++nextMoveId;
        movePool.set(sig, id);
      }
      moveIds.set(p, id);
      return id;
    }

    function planKey(moves, r) {
      if (moves.length === 3) {
        const id0 = getMoveId(moves[0]), id1 = getMoveId(moves[1]), id2 = getMoveId(moves[2]);
        return r + 16 * (id0 + 4096 * (id1 + 4096 * id2));
      }
      let key = String(r);
      for (let i = 0; i < moves.length; i++) key += ':' + getMoveId(moves[i]);
      return key;
    }

    const responses = buildOpponentResponses(state, team, classic, settings.opponents);
    if (settings.learn && config.history) {
      const maxLearn = (state.roundTurns || 0) === 0 || settings.opponents >= 4 ? 2 : 1;
      // A repeated shape alone is a weak predictor of the exact shot. Give it
      // a screening slot only if it beats our provisional defense on this rink.
      let soloThreat;
      const learnedList = learnedOpponentResponses(state, team, classic, config.history, maxLearn, solo => {
        if (!settings.counterBudget || shouldCancel?.()) return false;
        const turn = resolveRollout(state, team ? [...solo, ...best] : [...best, ...solo], {
          effects: false, fastSearch: true, fastTick: true, ticks: searchTicks
        });
        if (turn.replay.goal !== 1 - team) return false;
        soloThreat = solo;
        return true;
      });
      // Keep the learner's strongest distinct patterns first. Compare the same
      // basins used to rank them, so mirrored zero spin or a wrapped heading
      // doesn't spend two slots on one predicted play.
      for (const learned of learnedList) {
        const lKey = planBasinKey(learned);
        if (!responses.some(r => planBasinKey(r) === lKey)) {
          // The second reply participates in early screening. Keep the searched
          // reply first, but test a recurring solo rush before pruning the rest.
          if (learned === soloThreat && config.foreseen) {
            if (responses.length >= 5) responses.pop();
            responses.unshift(learned);
          } else if (responses.length >= 5) responses[responses.length - 1] = learned;
          else responses.push(learned);
        }
        if (responses.length >= 5) break;
      }
    }
    if (config.foreseen) {
      // First in the list: every plan is tried against it, and it decides which plans are dropped early.
      const key = planKey(config.foreseen, 0), same = responses.findIndex(r => planKey(r, 0) === key);
      if (same >= 0) responses.splice(same, 1);
      responses.unshift(config.foreseen);
    }
    if (nnModel && settings.nnOpponent !== false && settings.opponents >= 3 && (level === 'ballistic' || responses.length < 5)) {
      syncSlidesFromBodies(state.bodies);
      const ball0 = state.bodies[tr.ball], ballR0 = ball0.radius || 18, oppT = 1 - team;
      const oppPerm = newPerm();
      const oppObs = encodeState(state, oppT, {
        format: nnModel.format,
        skipRulesCopy: nnModel.format === 4,
        skipZeroPad: nnModel.format === 4,
        strikeOwn: strikeAccess(state.bodies, oppT, ball0.x, ball0.y, ballR0),
        strikeOther: strikeAccess(state.bodies, team, ball0.x, ball0.y, ballR0),
        coneOwn: coneCover(state.bodies, oppT, ball0.x, ball0.y, state.fouls),
        coneOther: coneCover(state.bodies, team, ball0.x, ball0.y, state.fouls)
      }, rootObsBuf, oppPerm);
      const oppOut = forward(oppObs, true, nnModel, state.rules);
      if (oppOut) {
        const oppPred = decodePolicyPlans(oppOut.polOut, state, oppT, oppPerm, classic, 0, random)
          .map((mv, k) => sanitizePredictedMove(state.bodies[tr.oppStart + k], mv, classic));
        const pKey = planKey(oppPred, 0);
        if (!responses.some(r => planKey(r, 0) === pKey)) responses.push(oppPred);
      }
    }
    // Delay of game is warned: the opponent may coast again, and a side that makes no challenge while the ball
    // stays put is carded. A rollout cut off before the turn ends counts those cards here.
    const delayWarned = Boolean(state.fouls) && M.delayWarned(P, state.fouls);
    const launches = list => list.some(m => m.power > 0 && !m.guard);
    if (delayWarned && responses.every(launches)) {
      // The warning adds a rule-specific case alongside the tactical predictions.
      responses.push(Array.from({ length: tr.oppCount }, () => HOLD));
    }
    const respCount = responses.length;

    const canDecide = !advancedVictory && !pulse && !state.fouls?.crease?.[team] && !state.fouls?.crease?.[1 - team] && state.fouls?.corner === null;

    // An unavailable team cannot change the outcome of a first-turn shot.
    // Aim checks can find wins that never enter the finalist pool.
    const unopposed = M.teamUnavailable(state.bodies, 1 - team);
    let winningMoves = null;
    function runRollout(unpinned, response, evalOpp = false) {
      const moves = pin(unpinned);
      let toucher = null, touches = 0, boards = 0;
      let multiTeamTouch = false;
      let aMask = 0;
      for (let k = 0; k < ownCount; k++) if (state.bodies[ownStart + k].holding) aMask |= (1 << k);
      const watch = {
        collide({ a, b, speed }) {
          if (a.team === team && a.slot >= 0) aMask |= (1 << a.slot);
          if (b.team === team && b.slot >= 0) aMask |= (1 << b.slot);
          const player = M.toucher(a, b, speed);
          if (player && player !== toucher) {
            // A turnover between two friendly touches is not a pass.
            if (player.team === team && toucher?.team === team) multiTeamTouch = true;
            toucher = player;
            touches++;
          }
        },
        wall(body, _velocity, type) { if (body.team === -1 && touches && type !== 'net') boards++; }
      };
      let hitDec = false;
      const checkDecided = canDecide ? bodies => {
        if (touches > 0 && decided(bodies)) { hitDec = true; return true; }
        return false;
      } : null;
      if (checkCancel) checkCancel();
      const allMoves = team ? [...response, ...moves] : [...moves, ...response];
      const result = resolveRollout(state, allMoves, {
        effects: false, fastSearch: true, fastTick: true, ticks: searchTicks,
        decided: checkDecided, watch, preservePartial: true
      });
      const ticksDone = result.replay.ticks;
      const endBodies = result.state.bodies;
      const partial = !hitDec && result.replay.goal === null && ticksDone < fullTurnTicks && !P.settled(endBodies);
      const comp = boards + Math.max(0, touches - 1);
      const endBall = endBodies[tr.ball];
      const goal = result.replay.goal;
      if (unopposed && !winningMoves && goal === team && result.state.winner === team) winningMoves = unpinned;
      const speedShare = goal === null ? 0 : Math.max(0, 1 - ticksDone / fullTurnTicks);
      const terminal = advancedVictory && result.state.phase === 'over';
      const outcome = side => result.state.winner === null ? 0 : result.state.winner === side ? 1 : -1;
      const val = terminal ? weights.goal * outcome(team) : evaluateBodies(endBodies, result.state.fouls, team, goal, weights, comp, toucher, multiTeamTouch, tmw, partial, pulse, nnCtx)
        + (goal === team ? weights.goal * 0.0006 * speedShare : 0);
      const needOpponent = evalOpp || (reuseGoals && goal === team);
      const valOpp = needOpponent
        ? terminal ? rawWeights.goal * outcome(1 - team) : evaluateBodies(endBodies, result.state.fouls, 1 - team, goal, rawWeights, comp, toucher, false, 0.5, partial, pulse, nnCtx)
          + (goal === 1 - team ? rawWeights.goal * 0.0006 * speedShare : 0)
        : 0;
      let delayCards = 0;
      if (delayWarned && partial && result.state.fouls.deadTurns !== null) {
        const challenged = side => M.teamChallenged(P, state.bodies, allMoves, side, result.touchMask);
        delayCards = Number(challenged(team)) - Number(challenged(1 - team));
      }
      return {
        val: val + delayCards * weights.card, valOpp: needOpponent ? valOpp - delayCards * rawWeights.card : 0, ticksDone, activeMask: aMask, boards, multiTeamTouch,
        endBallX: endBall.x, endBallY: endBall.y, goalScored: goal,
        settledState: (needSettledCache && !partial && !hitDec) ? result.state : null
      };
    }

    function simulate(moves, response, r) {
      const key = planKey(moves, r);
      let cached = results.get(key);
      if (cached === undefined) {
        const out = runRollout(moves, response);
        cached = out.val;
        results.set(key, cached);
        activeMasks.set(key, out.activeMask);
        if (settledStates && out.settledState) settledStates.set(key, out.settledState);
        if (reuseGoals && out.goalScored === team) {
          rolloutMeta.set(key, out);
        } else if (r === 0) {
          rolloutMeta.set(key, {
            boards: out.boards,
            multiTeamTouch: out.multiTeamTouch,
            endBallX: out.endBallX,
            endBallY: out.endBallY,
            goalScored: out.goalScored
          });
        }
      }
      return cached;
    }

    function activeMaskOf(moves) {
      return activeMasks.get(planKey(moves, 0)) || 0;
    }

    function roleFit(moves) {
      let n = 0;
      for (let i = 0; i < ownCount; i++) {
        const p = moves[i], b = state.bodies[ownStart + i];
        if (startCreaseWarned && M.inCrease(P, b, team)) {
          if (!p.power || p.guard) {
            const isStalwart = p.superArm && b.equippedSuper?.key?.toLowerCase() === 'stalwart';
            if (!isStalwart) { n -= 20; continue; }
          }
        }
        if (ownCount === 1 ? (fitsRole('attack', p, b, state) || fitsRole('defend', p, b, state)) : fitsRole(jobs[i], p, b, state)) n++;
      }
      return n;
    }

    function combineValues(vals, fit) {
      let minV = Infinity;
      for (let r = 0; r < vals.length; r++) {
        if (vals[r] < minV) minV = vals[r];
      }
      const concedesAny = minV <= -weights.goal * 0.85;
      let sum = 0;
      for (let r = 0; r < vals.length; r++) {
        const vr = vals[r];
        sum += (concedesAny && vr > weights.goal * 0.5) ? vr * 0.35 : vr;
      }
      let combined = (sum / vals.length) * (1 - settings.risk) + minV * settings.risk + fit * weights.role;
      if (vals[0] <= -weights.goal * 0.85) {
        combined = Math.min(combined, -weights.goal * 0.65 + fit * weights.role);
      }
      return combined;
    }

    function wobbleReply(entry, r) {
      const exact = entry.values[r];
      const plus = simulate(wobble(entry.moves, 1), responses[r], r);
      const minus = simulate(wobble(entry.moves, -1), responses[r], r);
      const unsafe = exact > -weights.goal * 0.5 && Math.min(plus, minus) <= -weights.goal * 0.85;
      const average = (exact + plus + minus) / 3;
      entry.values[r] = unsafe ? Math.min(average, -3500) : average;
      if (needSettledCache) (entry.aimChecks ??= [])[r] = { exact, unsafe };
    }

    function ensureWobbled(entry, fastInline = false) {
      if (!entry || entry.wobbled || settings.wobble === false) return entry ? entry.value : -Infinity;
      wobbleReply(entry, 0);
      if (!fastInline && settings.godWobble && respCount >= 3 && entry.values.length >= 3) {
        let gwIdx = 2;
        if (step4Threat.shotDanger) {
          let worstV = Infinity;
          for (let r = 1; r < entry.values.length; r++) {
            if (entry.values[r] < worstV) { worstV = entry.values[r]; gwIdx = r; }
          }
        }
        wobbleReply(entry, gwIdx);
        entry.threatWobbled = true;
      }
      entry.value = combineValues(entry.values, entry.fit);
      entry.wobbled = true;
      return entry.value;
    }

    function ensureThreatWobbled(entry) {
      if (!entry || entry.threatWobbled || settings.wobble === false || !step4Threat.shotDanger) return;
      if (!entry.values || entry.values.length < 2) return;
      let worstR = 1;
      for (let r = 2; r < entry.values.length; r++) {
        if (entry.values[r] < entry.values[worstR]) worstR = r;
      }
      if (entry.values[worstR] <= -weights.goal * 0.5 || !responses[worstR]) {
        entry.threatWobbled = true;
        return;
      }
      wobbleReply(entry, worstR);
      entry.value = combineValues(entry.values, entry.fit);
      entry.threatWobbled = true;
    }

    const scored = [], finalists = [];
    const useScreenTop = Number.isInteger(settings.screenTop) && respCount > 1;
    const maxGoal = weights.goal * 1.0066;
    const pruneMargin = Math.max(8, 1.8 * settings.temperature);
    let bestScore = -Infinity;
    let bestEntry = null;
    let bestR0 = -Infinity;
    let bestMin = -Infinity;
    let bestAvg01 = -Infinity;
    let postGoalChecks = 0;
    // Keep one close miss from the heuristic gates. A lost goal or a failed
    // mathematical bound is never a reason to spend the last refinement.
    let retry = null;
    function saveAlternative(moves, value, minimum) {
      if (respCount < 3 || !settings.counterBudget || minimum <= -weights.goal * 0.5 ||
          (retry && value <= retry.value) || planBasinKey(moves) === planBasinKey(best)) return;
      retry = { moves, value };
    }

    // Two-Stage Inline Gate with Lazy Wobble:
    // Only run inline wobble during Stages 1-4 when a candidate scores (>= 0.70 goal) or escapes conceding;
    // smooth positional stepping stones defer wobble until finalist ranking, saving ~18-22% of total simulations.
    function score(moves, primaryStrike, keepDefSafe = false, recheck = false) {
      const fit = roleFit(moves);
      if (useScreenTop) {
        const v0 = simulate(moves, responses[0], 0);
        let quickVal = v0 + fit * weights.role;
        if (respCount > 1 && v0 >= bestScore - 30) {
          const vCheck = simulate(moves, responses[respCount - 1], respCount - 1);
          quickVal = 0.5 * (v0 + vCheck) * (1 - settings.risk) + Math.min(v0, vCheck) * settings.risk + fit * weights.role;
        }
        evaluated++;
        finalists.push({ moves, fit, v0, preVal: quickVal });
        return { value: quickVal, r0: v0 + fit * weights.role, avg01: quickVal, entry: null };
      }

      const v0 = simulate(moves, responses[0], 0);
      const r0WithFit = v0 + fit * weights.role;
      const meta0 = rolloutMeta.get(planKey(moves, 0));
      if (respCount === 1) {
        evaluated++;
        const e1 = { moves, value: r0WithFit, fit, values: [v0], meta: meta0, wobbled: settings.wobble === false };
        if (!e1.wobbled && (r0WithFit >= weights.goal * 0.70 || (bestScore <= -weights.goal * 0.5 && r0WithFit > -weights.goal * 0.5))) {
          wobbleReply(e1, 0);
          e1.value = e1.values[0] + fit * weights.role;
          e1.wobbled = true;
        }
        const val1 = e1.value;
        scored.push(e1);
        return { value: val1, r0: r0WithFit, avg01: val1, entry: e1 };
      }

      if (v0 <= -weights.goal * 0.85 && bestScore > -weights.goal * 0.5) {
        evaluated++;
        return { value: r0WithFit, r0: r0WithFit, avg01: r0WithFit, entry: null };
      }
      const cleanGoalLocked = bestScore >= weights.goal * 0.995 && Boolean(bestEntry?.wobbled);
      if (cleanGoalLocked && !(primaryStrike && (settings.counterBudget || 0) >= 16) && r0WithFit <= bestScore + 0.25) {
        evaluated++;
        return { value: r0WithFit, r0: r0WithFit, avg01: r0WithFit, entry: null };
      }
      if (bestScore > -Infinity && v0 < 5000 && !(keepDefSafe && !cleanGoalLocked && v0 > -weights.goal * 0.5)) {
        const minCap = bestMin < 4000 ? bestMin + 30 : bestScore;
        const r0Ref = Math.min(bestScore, bestR0, minCap);
        const r0Gate = (primaryStrike && bestMin < 2000) ? 340 : 110;
        if (!recheck && r0WithFit < r0Ref - r0Gate) {
          saveAlternative(moves, r0WithFit, v0);
          evaluated++;
          return { value: Math.min(r0WithFit, bestScore - 22), r0: r0WithFit, avg01: r0WithFit, entry: null };
        }
      }

      const values = new Array(respCount);
      values[0] = v0;
      let sumSoFar = v0, minSoFar = v0;
      let candAvg01 = r0WithFit;
      for (let r = 1; r < respCount; r++) {
        const v = simulate(moves, responses[r], r);
        values[r] = v;
        sumSoFar += v;
        if (v < minSoFar) minSoFar = v;
        if (r === 1) {
          candAvg01 = 0.5 * (v0 + v) * (1 - settings.risk) + minSoFar * settings.risk + fit * weights.role;
        }

        if (r + 1 < respCount && bestScore > -Infinity && !(keepDefSafe && !cleanGoalLocked && minSoFar > -weights.goal * 0.5)) {
          const rem = respCount - (r + 1);
          const exactUpper = ((sumSoFar + rem * maxGoal) / respCount) * (1 - settings.risk) +
            Math.min(minSoFar, maxGoal) * settings.risk + fit * weights.role;
          if (exactUpper < bestScore - pruneMargin) {
            evaluated++;
            return { value: exactUpper, r0: r0WithFit, avg01: candAvg01, entry: null };
          }
          if (r === 1 && v0 < 1800 && v < 1800) {
            const avg01Ref = Math.min(bestScore, bestAvg01);
            if (!recheck && candAvg01 < avg01Ref - 75) {
              saveAlternative(moves, candAvg01, minSoFar);
              evaluated++;
              return { value: candAvg01, r0: r0WithFit, avg01: candAvg01, entry: null };
            }
          }
        }
      }
      evaluated++;
      const preVal = combineValues(values, fit);
      const entry = { moves, value: preVal, fit, values, meta: meta0, wobbled: settings.wobble === false };

      let maxScenarioVal = values[0];
      for (let r = 1; r < values.length; r++) if (values[r] > maxScenarioVal) maxScenarioVal = values[r];
      // Wobble inline BEFORE updating bestScore whenever any scenario scores/threatens (>= 5000), rescues conceding, or jumps > 25 pts;
      // skip inline wobble on smooth midfield micro-nudges and defer 2nd-scenario godWobble to finalists!
      const isChallenger = bestScore === -Infinity || preVal > bestScore + 0.1;
      const needsInlineWobble = settings.wobble !== false && isChallenger && (
        maxScenarioVal >= weights.goal * 0.50 ||
        (bestScore <= -weights.goal * 0.5 && preVal > -weights.goal * 0.5) ||
        preVal > bestScore + 25
      );

      if (needsInlineWobble) {
        ensureWobbled(entry, true);
        const wAvg01 = 0.5 * (values[0] + values[1]) * (1 - settings.risk) + Math.min(values[0], values[1]) * settings.risk + fit * weights.role;
        scored.push(entry);
        let minW = Infinity;
        for (let r = 0; r < values.length; r++) if (values[r] < minW) minW = values[r];
        return { value: entry.value, r0: values[0] + fit * weights.role, minVal: minW + fit * weights.role, avg01: wAvg01, entry };
      }
      scored.push(entry);
      return { value: preVal, r0: r0WithFit, minVal: minSoFar + fit * weights.role, avg01: candAvg01, entry };
    }

    const seenPlans = new Set();
    // Optional diagnostics follow the winning plan back through each edit.
    const lineage = config.traceSearch ? new WeakMap([[best, ['seed']]]) : null;
    const policyTrace = config.tracePolicy === true ? { proposals: [], lineage: new WeakMap() } : null;

    const isGoalLockedExit = () => bestScore >= weights.goal * 0.995 && Boolean(bestEntry?.wobbled) && postGoalChecks >= 8;

    function consider(unpinned, stage, parent, primaryStrike = false, keepDefSafe = false, source = null) {
      if (evaluated >= settings.candidates || isGoalLockedExit()) return false;
      const moves = pin(unpinned);
      const pk = planKey(moves, 0);
      if (seenPlans.has(pk)) return false;
      seenPlans.add(pk);
      if (lineage) lineage.set(moves, parent ? [...lineage.get(parent), stage] : [stage]);
      if (policyTrace && source) policyTrace.lineage.set(moves, source);
      if (bestScore >= weights.goal * 0.995 && Boolean(bestEntry?.wobbled)) postGoalChecks++;
      const res = score(moves, primaryStrike, keepDefSafe);
      if (res.value > bestScore + 1e-8) {
        best = moves;
        bestScore = res.value;
        bestEntry = res.entry;
        bestR0 = res.r0;
        bestMin = res.minVal ?? res.value;
        bestAvg01 = res.avg01;
      }
      return true;
    }

    function considerPolicy(moves, primaryStrike) {
      const source = policyTrace ? { proposal: policyTrace.proposals.length, refined: false } : null;
      const submitted = consider(moves, 'policy', null, primaryStrike, false, source);
      if (source) policyTrace.proposals.push({ plans: M.validatePlans(moves, ownCount), submitted });
    }

    function policyRefinement(base) {
      const source = policyTrace?.lineage.get(base);
      return source && { proposal: source.proposal, refined: true };
    }

    function* driveSearch() {
    try {
    // 1. Score the seed inside the cancellation boundary so even a partial
    // first candidate reports the rollouts it actually completed.
    seenPlans.add(planKey(best, 0));
    const seedRes = score(best, true);
    bestScore = seedRes.value;
    bestEntry = seedRes.entry;
    bestR0 = seedRes.r0;
    bestMin = seedRes.minVal ?? seedRes.value;
    bestAvg01 = seedRes.avg01;
    if (checkCancel) checkCancel();
    // 1.5 Neural Policy Candidate Seeding
    if (nnModel && settings.nnPolicy !== false && evaluated < settings.candidates && !isGoalLockedExit()) {
      syncSlidesFromBodies(state.bodies);
      const ball0 = state.bodies[tr.ball], ballR0 = ball0.radius || 18;
      const ownPerm = newPerm();
      const ownObs = encodeState(state, team, {
        format: nnModel.format,
        skipRulesCopy: nnModel.format === 4,
        skipZeroPad: nnModel.format === 4,
        strikeOwn: strikeAccess(state.bodies, team, ball0.x, ball0.y, ballR0),
        strikeOther: strikeAccess(state.bodies, 1 - team, ball0.x, ball0.y, ballR0),
        coneOwn: coneCover(state.bodies, team, ball0.x, ball0.y, state.fouls),
        coneOther: coneCover(state.bodies, 1 - team, ball0.x, ball0.y, state.fouls)
      }, rootObsBuf, ownPerm);
      const polRes = forward(ownObs, true, nnModel, state.rules);
      if (polRes) {
        nnProposals += settings.candidates >= 36 ? 2 : 1;
        considerPolicy(decodePolicyPlans(polRes.polOut, state, team, ownPerm, classic, 0, random), true);
        if (settings.candidates >= 36) {
          considerPolicy(decodePolicyPlans(polRes.polOut, state, team, ownPerm, classic, 0.20, random), false);
        }
      }
    }

    // 2. Single-skater interleaved option sweep
    const ballBody = state.bodies[tr.ball];
    const choices = Array.from({ length: ownCount }, (_, i) => options(state, team, i, best[i]));
    const keeper = ownCount === 1 ? 0 : defRoleIdx;
    if (pulse && settings.counterBudget && keeper >= 0 && !config.fixed?.[keeper] && step4Threat.incoming?.crosses) {
      const dives = goalieDives(state.bodies[ownStart + keeper], ballBody, step4Threat.incoming, team, fullTurnTicks);
      choices[keeper].splice(2, 0, ...dives);
    }
    // Short sweeps can end before the attacker tries a shot. Medium also
    // prioritizes active moves when it has no armed alternatives to compare.
    const activeFirst = level === 'easy' || (level === 'medium' && classic);
    if (activeFirst && ownCount > 1 && !step4Threat.incoming) {
      for (let i = 0; i < ownCount; i++) {
        const list = choices[i];
        if (i === defRoleIdx || config.fixed?.[i] || list.length < 5) continue;
        if (getIntent(list[0]) === 'hold' && list[1].guard) list.push(...list.splice(0, 2));
      }
    }
    let maxChoiceLen = 0;
    for (let i = 0; i < ownCount; i++) if (choices[i].length > maxChoiceLen) maxChoiceLen = choices[i].length;
    const sweepOrder = ownCount === 3 ? [0, 1, 2] : Array.from({ length: ownCount }, (_, i) => i).sort((a, b) => {
      const rank = i => (i === primaryAtkIdx ? 0 : i === defRoleIdx ? 1 : 2);
      const ra = rank(a), rb = rank(b);
      if (ra !== rb) return ra - rb;
      return Math.hypot(state.bodies[ownStart + a].x - ballBody.x, state.bodies[ownStart + a].y - ballBody.y) -
        Math.hypot(state.bodies[ownStart + b].x - ballBody.x, state.bodies[ownStart + b].y - ballBody.y);
    });
    for (let j = 0; j < maxChoiceLen && evaluated < settings.candidates * 0.45 && !isGoalLockedExit(); j++) {
      yield;
      for (let si = 0; si < ownCount; si++) {
        const i = sweepOrder[si];
        const opt = choices[i][j];
        if (opt) {
          const next = best.slice();
          next[i] = opt;
          const intent = getIntent(opt);
          const keepDef = step4Threat.shotDanger && i === defRoleIdx && j <= 8 && (intent === 'cover' || intent === 'guard');
          consider(next, 'single', best, keepDef || (i === primaryAtkIdx && j <= 6 && (intent === 'shoot' || intent === 'carry' || intent === 'magnet')), keepDef, policyRefinement(best));
        }
      }
    }

    // Compare the same lane with and without the relevant super. Even the
    // shortest search should be able to brace a keeper against an incoming
    // shot. Let the rollout price the charge and the cost of moving slower.
    if (!classic) {
      for (const i of sweepOrder) {
        if (evaluated >= settings.candidates || isGoalLockedExit()) break;
        const body = state.bodies[ownStart + i], move = best[i];
        if (config.fixed?.[i] || !M.superAvailable(P, body)) continue;
        const key = body.equippedSuper?.key;
        const protect = key === 'stalwart' && (i === defRoleIdx || ownCount === 1) && step4Threat.shotDanger;
        if (protect && GUARD.guard) {
          const brace = best.slice();
          brace[i] = K.tag({ ...GUARD, superArm: true }, 'guard');
          consider(brace, 'super', best, true, true);
        }
        if (move.superArm || !superHelpsMove(key, move, Math.hypot(ballBody.x - body.x, ballBody.y - body.y))) continue;
        const armed = best.slice();
        armed[i] = copy(move);
        armed[i].superArm = true;
        consider(armed, 'super', best, true, protect);
      }
    }

    // 3. Coordinated multi-player plays
    if (evaluated < Math.max(settings.candidates * 0.70, Math.min(settings.candidates, 24)) && !isGoalLockedExit()) {
      const joint = jointTeamPlays(state, team, best, jobs);
      for (let jp = 0; jp < joint.length && evaluated < Math.max(settings.candidates * 0.70, Math.min(settings.candidates, 24)) && !isGoalLockedExit(); jp++) {
        if ((jp & 3) === 0) yield;
        consider(joint[jp], 'joint', null, jp < 5, step4Threat.shotDanger && jp < 2);
      }
    }

    // 4. Outcome-Guided Shot Bracketing & Active-Toucher Two-Gear Fine-Tuning
    const shuffles = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    function teamPlan() {
      let order;
      if (ownCount === 3) {
        order = evaluated % 3 ? shuffles[0] : shuffles[Math.floor(random() * 6)];
      } else {
        order = Array.from({ length: ownCount }, (_, i) => i);
        if (evaluated % 3 === 0) {
          for (let i = ownCount - 1; i > 0; i--) {
            const k = Math.floor(random() * (i + 1));
            const tmp = order[i]; order[i] = order[k]; order[k] = tmp;
          }
        }
      }
      const out = new Array(ownCount);
      for (let i = 0; i < ownCount; i++) {
        const fitting = choices[i].filter(p => fitsRole(jobs[order[i]], p, state.bodies[ownStart + i], state));
        const pool = fitting.length ? fitting : choices[i];
        out[i] = pool[Math.floor(random() * pool.length)];
      }
      return out;
    }

    let anyUnstunned = false;
    for (let i = 0; i < ownCount; i++) if (!state.bodies[ownStart + i].stunned) { anyUnstunned = true; break; }
    const activeBuf = new Array(ownCount), fallbackBuf = new Array(ownCount);
    const refineStart = evaluated;
    const refineSpan = Math.max(1, settings.candidates - refineStart);

    let loopGuard = 0;
    const maxLoopSteps = settings.candidates * 3;
    while (evaluated < settings.candidates && anyUnstunned && !isGoalLockedExit() && ++loopGuard <= maxLoopSteps) {
      if ((loopGuard & 3) === 1) yield;
      const frac = (evaluated - refineStart) / refineSpan;
      if (evaluated % 4 === 0 && frac < 0.85) {
        if (consider(teamPlan(), 'mix', null)) continue;
      }
      // Reuse the cached first replies, then score the remaining scenarios.
      // This spends a refinement slot, never a random team proposal or extra budget.
      if (evaluated === settings.candidates - 1 && retry && bestScore < weights.goal * 0.995 &&
          planBasinKey(retry.moves) !== planBasinKey(best)) {
        if (lineage) lineage.get(retry.moves).push('recheck');
        score(retry.moves, false, false, true);
        break;
      }
      const next = best.map(copy);
      const bestKey0 = planKey(best, 0);
      const mask = activeMasks.get(bestKey0) || 0;
      const bestMeta = rolloutMeta.get(bestKey0);
      const concedingCrisis = bestMin <= -weights.goal * 0.5;
      let actLen = 0, fbLen = 0;
      for (let idx = 0; idx < ownCount; idx++) {
        const skB = state.bodies[ownStart + idx];
        if (skB.stunned) continue;
        if (!next[idx].guard || concedingCrisis) {
          fallbackBuf[fbLen++] = idx;
          const isDef = idx === defRoleIdx || Math.abs(skB.x - ownGoalX) < 190;
          if (((mask & (1 << idx)) && next[idx].power > 0) || (concedingCrisis && isDef)) {
            activeBuf[actLen++] = idx;
          }
        }
      }
      const useActive = actLen > 0 && random() < 0.78;
      const pool = useActive ? activeBuf : fallbackBuf;
      const poolLen = useActive ? actLen : fbLen;
      if (!poolLen) {
        consider(teamPlan(), 'mix', null);
        continue;
      }
      const fineGear = frac >= 0.60;
      const angSpan = fineGear ? 0.08 : 0.24;
      const pwrSpan = fineGear ? 0.08 : 0.22;
      const dualEdit = settings.godRefine && poolLen >= 2 && random() < 0.30;
      const nEdits = dualEdit ? 2 : 1;
      const pick0 = Math.floor(random() * poolLen);
      for (let e = 0; e < nEdits; e++) {
        const i = e === 0 ? pool[pick0] : pool[(pick0 + 1) % poolLen];
        const sk = state.bodies[ownStart + i];
        if (step4Threat.shotDanger && !startCreaseWarned && i === defRoleIdx && !next[i].guard && Math.hypot(sk.x - ownGoalX, sk.y - OG.mid) < OG.crease + 25 && random() < 0.08) {
          next[i].angle = 0;
          next[i].power = 0;
          next[i].spin = 0;
          next[i].guard = GUARD.guard;
          next[i].superArm = Boolean(!classic && M.superAvailable(P, sk) && sk.equippedSuper?.key?.toLowerCase() === 'stalwart');
          continue;
        }
        if (next[i].guard) {
          next[i].guard = false;
          const pPt = goalPocketPoint(ballBody.x, ballBody.y, team, canOccupyCrease(state, team, i));
          const rescue = aim(sk, pPt.x, pPt.y, 40, null, 0);
          next[i].angle = rescue.angle;
          next[i].power = Math.max(0.25, rescue.power);
        }

        // Outcome-Guided Shot Bracketing: when editing an active shooter behind the ball who hasn't scored yet,
        // sample clean calibrated goal-mouth lanes & spin curves (keeping fireball power=1 pinned) instead of spraying wide!
        const isActiveShooter = !concedingCrisis && !sk.holding && behindBall(sk, ballBody, team) &&
          Math.abs(ballBody.x - atkGoalX) < 620 &&
          (getIntent(best[i]) === 'shoot' || (i === primaryAtkIdx && next[i].power >= 0.88));
        // Only re-seed shooter with a fresh calibrated lane when current best hasn't found a dangerous shot yet (bestScore < 950)
        if (isActiveShooter && !fineGear && bestScore < 950 && random() < 0.28) {
          const blockedY = bestMeta ? bestMeta.endBallY : AG.mid;
          const preferTop = blockedY > AG.mid + 8 ? true : (blockedY < AG.mid - 8 ? false : random() < 0.5);
          const targetY = preferTop ? AG.top + 18 + random() * 32 : AG.bottom - 18 - random() * 32;
          const spinChoice = random() < 0.30 ? 0 : (random() < 0.5 ? 1 : -1) * (0.65 + random() * 0.35);
          const hasS = !classic && M.superAvailable(P, sk) && sk.equippedSuper;
          const sKey = hasS ? sk.equippedSuper.key?.toLowerCase() : null;
          const useArm = hasS && (sKey === 'cannonball' || sKey === 'ghost' || sKey === 'sticky') ? sKey : null;
          const gs = goalStrike(sk, ballBody, atkGoalX, targetY, useArm, spinChoice, SHOT_DRIVE, random() < 0.22 ? (ballBody.y <= RINK_CY ? -1 : 1) : 0);
          if (gs.valid) {
            next[i].angle = gs.angle;
            next[i].power = 1;
            next[i].spin = gs.spin;
            next[i].superArm = gs.superArm;
            continue;
          }
        }

        next[i].angle += (random() - 0.5) * angSpan;
        const keepFullShot = isActiveShooter && next[i].power >= 0.90 && random() < 0.68;
        next[i].power = keepFullShot ? 1 : Math.max(0, Math.min(1, (next[i].power || 0.45) + (random() - 0.5) * pwrSpan));
        if (next[i].power > 0) {
          const spinSpan = fineGear ? 0.20 : (0.35 + 0.35 * creativityOf(sk));
          next[i].spin = Math.max(-1, Math.min(1, next[i].spin + (random() - 0.5) * spinSpan));
          if (!classic && M.superAvailable(P, sk) && sk.equippedSuper && random() < 0.16) {
            next[i].superArm = !next[i].superArm;
          }
        } else {
          next[i].angle = 0;
          next[i].spin = 0;
        }
      }
      consider(next, 'refine', best, false, false, policyRefinement(best));
    }

    // 5. Optional screenTop path when caller explicitly specifies settings.screenTop
    if (useScreenTop && finalists.length) {
      const byBasin = new Map();
      for (let k = 0; k < finalists.length; k++) {
        const f = finalists[k];
        const bKey = planBasinKey(f.moves);
        f.basin = bKey;
        const prev = byBasin.get(bKey);
        if (!prev || f.preVal > prev.preVal) byBasin.set(bKey, f);
      }
      const distinct = Array.from(byBasin.values());
      distinct.sort((a, b) => b.preVal - a.preVal);
      const topK = Math.min(distinct.length, settings.screenTop);
      for (let idx = 0; idx < topK; idx++) {
        yield;
        const cand = distinct[idx];
        const values = new Array(respCount);
        values[0] = cand.v0;
        for (let r = 1; r < respCount; r++) {
          values[r] = simulate(cand.moves, responses[r], r);
        }
        const entry = {
          moves: cand.moves,
          value: combineValues(values, cand.fit),
          basin: cand.basin,
          fit: cand.fit,
          values,
          meta: rolloutMeta.get(planKey(cand.moves, 0)),
          wobbled: settings.wobble === false
        };
        ensureWobbled(entry);
        scored.push(entry);
      }
    }

    // 6. Trajectory-Aware Adversarial Counter-Search (Hard+) + Runner-Up Wobble Verification
    let finalPool = scored;
    if (settings.counterBudget > 0 && evaluated > 4 && scored.length > 1) {
      const oppTeam = 1 - team, oppStart = tr.oppStart, oppCount = tr.oppCount;
      const oppJobs = roles(state, oppTeam);
      const oppOwnGoal = oppTeam ? RINK_RIGHT : RINK_LEFT;
      const ball = state.bodies[tr.ball];
      const byBasin = new Map();
      for (let s = 0; s < scored.length; s++) {
        const entry = scored[s];
        const key = entry.basin || planBasinKey(entry.moves);
        entry.basin = key;
        const prev = byBasin.get(key);
        if (!prev || entry.value > prev.value) byBasin.set(key, entry);
      }
      const ranked = Array.from(byBasin.values()).sort((a, b) => b.value - a.value);
      const topLimit = settings.counterTop || 8;
      const topBasins = ranked.slice(0, topLimit);
      const counterThreat = assessOpponentThreat(state, team, classic);
      if (counterThreat.shotDanger && ranked.length > topLimit && topBasins[0].value < weights.goal * 0.9) {
        const dIdx = jobs.indexOf('defend') >= 0 ? jobs.indexOf('defend') : 0;
        const ourGoalX = team ? RINK_RIGHT : RINK_LEFT;
        const staysInPocket = entry => {
          const b = state.bodies[ownStart + dIdx], m = entry.moves[dIdx];
          if (!m) return false;
          if (m.guard || !m.power) return Math.abs(b.x - ourGoalX) < 105;
          const endX = b.x + Math.cos(m.angle) * m.power * P.launchSpeed(b) * 0.28;
          return Math.abs(endX - ourGoalX) < 75;
        };
        if (!topBasins.some(e => e.moves[dIdx]?.guard)) {
          const bestGuard = ranked.slice(topLimit).find(e => e.moves[dIdx]?.guard);
          if (bestGuard && topBasins.length >= 3) topBasins[topBasins.length - 1] = bestGuard;
        }
        if (topLimit >= 5 && !topBasins.some(staysInPocket)) {
          const bestPocket = ranked.slice(topLimit).find(e => staysInPocket(e) && !topBasins.includes(e));
          if (bestPocket) topBasins[topBasins.length - 2] = bestPocket;
        }
        const zeroConcedePocket = e => staysInPocket(e) && e.values && e.values.every(v => v > -weights.goal * 0.5);
        if (topLimit >= 5 && !topBasins.some(zeroConcedePocket)) {
          const safePkt = ranked.slice(topLimit).find(e => zeroConcedePocket(e) && !topBasins.includes(e));
          if (safePkt) topBasins[topBasins.length - 1] = safePkt;
        }
      }
      const usedRespKeys = new Map();
      for (let r = 0; r < responses.length; r++) usedRespKeys.set(planKey(responses[r], 0), r);

      const oppSuperOf = idx => {
        const ob = state.bodies[oppStart + idx];
        return (!classic && !ob.stunned && (ob.meter ?? 0) >= 100 && ob.equippedSuper)
          ? ob.equippedSuper.key?.toLowerCase()
          : null;
      };

      // A settled, scoreless sample already has the exact position, our
      // score and the active skaters. Only the opponent's rating is missing.
      // Keep the seed's place in the budget so the reply order stays intact.
      function settledCounterSeed(moves, r) {
        if (!settledStates) return null;
        const key = planKey(moves, r);
        const end = settledStates.get(key);
        if (end?.phase !== 'plan') return null;
        const endBall = end.bodies[tr.ball];
        return {
          val: results.get(key), activeMask: activeMasks.get(key),
          valOpp: evaluateBodies(end.bodies, end.fouls, 1 - team, null, rawWeights, 0, null, false, 0.5, false, pulse, nnCtx),
          endBallX: endBall.x, endBallY: endBall.y, goalScored: null
        };
      }

      function findCounter(targetMoves, seedIdx, budget, scoringOnly = false) {
        const seedOpp = responses[seedIdx] || responses[0];
        const seenOpp = new Set([planKey(seedOpp, 0)]);
        const cached = reuseGoals && rolloutMeta.get(planKey(targetMoves, seedIdx));
        const savedGoal = cached?.goalScored === team;
        const seedOut = savedGoal ? cached : settledCounterSeed(targetMoves, seedIdx) || runRollout(targetMoves, seedOpp, true);
        let oppBest = seedOpp, oppBestScore = seedOut.valOpp, targetValUs = seedOut.val, oppBestEndY = seedOut.endBallY;
        let oppEval = 1;
        let race = null;

        function considerReply(candOpp, out) {
          if (out.valOpp > oppBestScore + 1e-8) {
            oppBest = candOpp;
            oppBestScore = out.valOpp;
            targetValUs = out.val;
            oppBestEndY = out.endBallY;
          }
        }

        function tryOpp(candOpp, direct = false) {
          if (oppEval >= budget) return false;
          const k = planKey(candOpp, 0);
          if (seenOpp.has(k)) return false;
          seenOpp.add(k);
          const out = runRollout(targetMoves, candOpp, true);
          if (!direct || !savedGoal) oppEval++;
          // Hard reuses the scoring rollout to pay for the race. Develop a
          // dangerous counterattack immediately. Otherwise let the usual
          // blocks and checks develop independently before comparing them.
          if (direct && savedGoal && !(counterThreat.shotDanger && out.valOpp > 0)) {
            race = { moves: candOpp, out };
          } else {
            considerReply(candOpp, out);
          }
          return true;
        }

        function runScoringPunish() {
          if (seedOut.goalScored === team || oppEval >= budget || !counterThreat.shotDanger) return;
          const ourGoalX = team ? RINK_RIGHT : RINK_LEFT;
          const oppStr = counterThreat.oppStrikerIdx;
          if (oppStr < 0 || Math.abs(ball.x - ourGoalX) >= 720) return;
          const sb = state.bodies[oppStart + oppStr], sSup = oppSuperOf(oppStr);
          const armShot = (sSup === 'cannonball' || sSup === 'sticky' || sSup === 'ghost') ? sSup : null;
          const tArr = Math.min(0.68, Math.max(0.18, Math.abs(ball.x - ourGoalX) / 860 + Math.min(0.35, counterThreat.bestOppT || 0)));
          const projOur = Array.from({ length: ownCount }, (_, k) => {
            const uk = state.bodies[ownStart + k], mvk = targetMoves[k];
            if (uk.carded) return uk;
            if (!mvk || mvk.guard || !mvk.power) return uk;
            const spd = mvk.power * P.launchSpeed(uk);
            const fric = uk.friction || 150;
            const tMove = Math.min(tArr, spd / fric);
            const dMove = spd * tMove - 0.5 * fric * tMove * tMove;
            return {
              ...uk,
              x: uk.x + Math.cos(mvk.angle) * dMove,
              y: uk.y + Math.sin(mvk.angle) * dMove,
              radius: uk.radius
            };
          });

          const dIdx = jobs.indexOf('defend') >= 0 ? jobs.indexOf('defend') : 0;
          const punishAp = scanGoalAperture(ball, ourGoalX, projOur);
          const goalieProj = projOur[dIdx];
          const farCornerY = goalieProj.y <= OG.mid ? OG.mid + 38 : OG.mid - 38;
          const nearCornerY = goalieProj.y <= OG.mid ? OG.mid - 38 : OG.mid + 38;
          const shotYs = [];
          if (punishAp.y !== OG.mid) shotYs.push(punishAp.y);
          if (Math.abs(goalieProj.y - OG.mid) > 18 && !shotYs.includes(OG.mid)) shotYs.push(OG.mid);
          if (!shotYs.includes(farCornerY)) shotYs.push(farCornerY);
          if (shotYs.length < 2 && !shotYs.includes(nearCornerY)) shotYs.push(nearCornerY);

          for (const shotY of shotYs) {
            if (oppEval >= budget || oppBestScore >= rawWeights.goal * 0.95) break;
            const cSnipe = oppBest.slice();
            cSnipe[oppStr] = cleanGoalMove(sb, ball, ourGoalX, shotY, armShot, 0, 0);
            tryOpp(cSnipe);
          }

          if (oppEval < budget && oppBestScore < rawWeights.goal * 0.95) {
            const bInfo = bestBankTargetY(ball, ourGoalX, goalieProj.y, projOur);
            if (bInfo) {
              const gsB = goalStrike(sb, ball, ourGoalX, bInfo.goalY, armShot, 0, SHOT_DRIVE, bInfo.wallSide);
              if (gsB.valid) {
                const cBank = oppBest.slice();
                cBank[oppStr] = { angle: gsB.angle, power: gsB.power, spin: gsB.spin, superArm: gsB.superArm, guard: false };
                tryOpp(cBank);
              }
            }
            if (oppEval < budget && oppBestScore < rawWeights.goal * 0.95) {
              const altSide = (bInfo && bInfo.wallSide < 0) ? 1 : -1;
              const altGoalY = altSide > 0 ? (OG.mid - 24) : (OG.mid + 24);
              const gsB2 = goalStrike(sb, ball, ourGoalX, altGoalY, armShot, 0, SHOT_DRIVE, altSide);
              if (gsB2.valid) {
                const cBank2 = oppBest.slice();
                cBank2[oppStr] = { angle: gsB2.angle, power: gsB2.power, spin: gsB2.spin, superArm: gsB2.superArm, guard: false };
                tryOpp(cBank2);
              }
            }
          }

          if (oppEval < budget && oppBestScore < rawWeights.goal * 0.95) {
            let gChecker = -1, bestGD = 260;
            for (let i = 0; i < oppCount; i++) {
              if (i === oppStr) continue;
              const ob = state.bodies[oppStart + i];
              if (ob.stunned || ob.carded) continue;
              const gd = Math.hypot(ob.x - goalieProj.x, ob.y - goalieProj.y);
              if (gd < bestGD) { bestGD = gd; gChecker = i; }
            }
            if (gChecker >= 0) {
              const cb = state.bodies[oppStart + gChecker], cSup = oppSuperOf(gChecker);
              const armC = (cSup === 'knockout' || cSup === 'shockwave' || cSup === 'colossus') ? cSup : null;
              const chkMv = aim(cb, goalieProj.x, goalieProj.y, 240, armC, 0);
              if (armC) chkMv.superArm = true;
              const cScreen = oppBest.slice();
              cScreen[oppStr] = cleanGoalMove(sb, ball, ourGoalX, OG.mid, armShot, 0, 0);
              cScreen[gChecker] = chkMv;
              tryOpp(cScreen);
            }
          }

          if (oppEval < budget && oppBestScore < rawWeights.goal * 0.95 && counterThreat.oppReceiverIdx >= 0 && counterThreat.oppReceiverIdx !== oppStr) {
            const oppJoint = jointTeamPlays(state, oppTeam, oppBest, oppJobs);
            const snapJ = oppJoint.find(jp => getIntent(jp[oppStr]) === 'pass' && getIntent(jp[counterThreat.oppReceiverIdx]) === 'shoot');
            if (snapJ) {
              tryOpp(snapJ);
              if (oppEval < budget && oppBestScore < rawWeights.goal * 0.95) {
                const crispSnap = snapJ.slice();
                crispSnap[oppStr] = { ...snapJ[oppStr], power: Math.min(1, snapJ[oppStr].power * 1.14) };
                tryOpp(crispSnap);
              }
            }
          }

          if (oppEval < budget && oppBestScore < rawWeights.goal * 0.95) {
            if (sSup === 'cannonball') {
              const gy = goalieProj.y;
              for (const offY of [-32, 32]) {
                if (oppEval >= budget || oppBestScore >= rawWeights.goal * 0.95) break;
                const cGlance = oppBest.slice();
                cGlance[oppStr] = cleanGoalMove(sb, ball, ourGoalX, Math.max(OG.top + 20, Math.min(OG.bottom - 20, gy + offY)), armShot, 0, 0);
                tryOpp(cGlance);
              }
            } else {
              const spinDir = oppTeam ? 1 : -1;
              for (const sideSign of [-1, 1]) {
                if (oppEval >= budget || oppBestScore >= rawWeights.goal * 0.95) break;
                const bGoalY = sideSign < 0 ? OG.top + 24 : OG.bottom - 24;
                const gsCurve = goalStrike(sb, ball, ourGoalX, bGoalY, null, -sideSign * spinDir, SHOT_DRIVE, 0);
                if (gsCurve.valid) {
                  const cBender = oppBest.slice();
                  cBender[oppStr] = { angle: gsCurve.angle, power: gsCurve.power, spin: gsCurve.spin, superArm: false, guard: false };
                  tryOpp(cBender);
                }
              }
            }
          }
        }

        if (seedOut.goalScored === team && oppEval < budget) {
          // A race straight to the ball can beat an apparently certain goal.
          const i = counterThreat.oppStrikerIdx;
          if (i >= 0) {
            const challenge = seedOpp.slice();
            challenge[i] = aim(state.bodies[oppStart + i], ball.x, ball.y, SHOT_DRIVE);
            if (!usedRespKeys.has(planKey(challenge, 0))) tryOpp(challenge, true);
          }
        }
        if (counterThreat.shotDanger && seedOut.goalScored !== team) {
          runScoringPunish();
          if (scoringOnly || oppBestScore >= rawWeights.goal * 0.95) {
            return { moves: oppBest, valForUs: targetValUs, endBallY: oppBestEndY };
          }
        }

        const endBx = seedOut.endBallX, endBy = seedOut.endBallY;
        const midX = Math.max(RINK_LEFT + 42, Math.min(RINK_RIGHT - 42, (ball.x + endBx) * 0.5));
        const midY = Math.max(RINK_TOP + 42, Math.min(RINK_BOTTOM - 42, (ball.y + endBy) * 0.5));
        const plugX = oppOwnGoal + (oppTeam ? -88 : 88);
        const plugY = Math.max(AG.mid - 48, Math.min(AG.mid + 48, seedOut.goalScored === team ? AG.mid + (endBy - AG.mid) * 0.85 : endBy));

        let iPlug = -1, bestPlugD = Infinity, iMid = -1, bestMidD = Infinity;
        for (let i = 0; i < oppCount; i++) {
          const ob = state.bodies[oppStart + i];
          if (ob.stunned || ob.carded) continue;
          const dp = Math.hypot(ob.x - plugX, ob.y - plugY);
          if (dp < bestPlugD) { bestPlugD = dp; iPlug = i; }
          const dm = Math.hypot(ob.x - midX, ob.y - midY);
          if (dm < bestMidD) { bestMidD = dm; iMid = i; }
        }
        if (iPlug >= 0) {
          const ob = state.bodies[oppStart + iPlug], oSup = oppSuperOf(iPlug);
          const armP = (oSup === 'stalwart' || oSup === 'colossus' || oSup === 'magnet') ? oSup : null;
          const plugMv = aim(ob, plugX, plugY, 115, armP, 0);
          if (armP) plugMv.superArm = true;
          const cPlug = oppBest.slice();
          cPlug[iPlug] = plugMv;
          tryOpp(cPlug);
          if (iMid >= 0 && iMid !== iPlug && seedOut.goalScored === team) {
            const mb = state.bodies[oppStart + iMid], mSup = oppSuperOf(iMid);
            const armM = (mSup === 'sticky' || mSup === 'magnet' || mSup === 'colossus' || mSup === 'shockwave') ? mSup : null;
            const midMv = aim(mb, midX, midY, 195, armM, 0);
            if (armM) midMv.superArm = true;
            const cDouble = cPlug.slice();
            cDouble[iMid] = midMv;
            tryOpp(cDouble);
          }
        }
        if (iMid >= 0) {
          const mb = state.bodies[oppStart + iMid], mSup = oppSuperOf(iMid);
          const armM = (mSup === 'sticky' || mSup === 'magnet' || mSup === 'colossus' || mSup === 'shockwave') ? mSup : null;
          const midMv = aim(mb, midX, midY, 195, armM, 0);
          if (armM) midMv.superArm = true;
          const cMid = oppBest.slice();
          cMid[iMid] = midMv;
          tryOpp(cMid);
        }

        const aMask = seedOut.activeMask;
        for (let k = 0; k < ownCount && oppEval < budget; k++) {
          if (!(aMask & (1 << k))) continue;
          const uk = state.bodies[ownStart + k], mvk = targetMoves[k];
          const ukX = uk.x + (mvk.power > 0 && !mvk.guard ? Math.cos(mvk.angle) * 75 : 0);
          const ukY = uk.y + (mvk.power > 0 && !mvk.guard ? Math.sin(mvk.angle) * 75 : 0);
          let bestChecker = -1, bestChkD = Infinity;
          for (let i = 0; i < oppCount; i++) {
            const ob = state.bodies[oppStart + i];
            if (ob.stunned || ob.carded) continue;
            const d = Math.hypot(ob.x - ukX, ob.y - ukY);
            if (d < bestChkD) { bestChkD = d; bestChecker = i; }
          }
          if (bestChecker >= 0) {
            const cb = state.bodies[oppStart + bestChecker], cSup = oppSuperOf(bestChecker);
            const armC = (cSup === 'knockout' || cSup === 'shockwave' || cSup === 'colossus') ? cSup : null;
            const chkMv = aim(cb, ukX, ukY, 225, armC, 0);
            if (armC) chkMv.superArm = true;
            const cChk = oppBest.slice();
            cChk[bestChecker] = chkMv;
            tryOpp(cChk);
          }
        }

        const jointCap = Math.min(budget, oppEval + Math.max(2, Math.floor(budget * 0.25)));
        if (oppEval < jointCap) {
          const oppJoint = jointTeamPlays(state, oppTeam, oppBest, oppJobs);
          for (let jp = 0; jp < oppJoint.length && oppEval < jointCap; jp++) tryOpp(oppJoint[jp]);
        }

        if (oppEval < budget) {
          const oppChoices = Array.from({ length: oppCount }, (_, i) => options(state, oppTeam, i, oppBest[i]));
          let maxLen = 0;
          for (let i = 0; i < oppCount; i++) if (oppChoices[i].length > maxLen) maxLen = oppChoices[i].length;
          for (let j = 3; j < maxLen && oppEval < budget; j++) {
            for (let i = 0; i < oppCount && oppEval < budget; i++) {
              const opt = oppChoices[i][j];
              if (opt) {
                const nextOpp = oppBest.slice();
                nextOpp[i] = opt;
                tryOpp(nextOpp);
              }
            }
          }
        }
        if (race) considerReply(race.moves, race.out);
        return { moves: oppBest, valForUs: targetValUs, endBallY: oppBestEndY };
      }

      while (topBasins.length && !topBasins[0].wobbled) {
        ensureWobbled(topBasins[0]);
        topBasins.sort((a, b) => b.value - a.value);
      }

      let prevTarget = null;
      const baseRounds = settings.counterRounds || 1;
      let maxRounds = baseRounds;
      for (let round = 0; round < maxRounds; round++) {
        yield;
        const target = topBasins[0];
        if (!target || target === prevTarget || !target.values) break;
        prevTarget = target;
        let worstIdx = 0;
        for (let r = 1; r < target.values.length; r++) {
          if (target.values[r] < target.values[worstIdx]) worstIdx = r;
        }
        const cleanGoalLeader = target.value >= weights.goal * 0.995 && target.wobbled;
        const isExtraDefRound = round >= baseRounds;
        const rBudget = cleanGoalLeader
          ? Math.min(7, settings.counterBudget)
          : (isExtraDefRound ? Math.min(8, settings.counterBudget) : settings.counterBudget);
        const counter = findCounter(target.moves, worstIdx, rBudget, isExtraDefRound);
        if (cleanGoalLeader && counter.valForUs >= weights.goal * 0.95) {
          // Even targeted plugs, mid-lane intercepts & checks failed to stop the goal — exit counter-search immediately!
          break;
        }
        const cKey = planKey(counter.moves, 0);
        if (usedRespKeys.has(cKey)) break;
        const rNew = responses.length;
        usedRespKeys.set(cKey, rNew);
        responses.push(counter.moves);
        results.set(planKey(target.moves, rNew), counter.valForUs);

        yield;
        for (let k = 0; k < topBasins.length; k++) {
          const cand = topBasins[k];
          const vNew = k === 0 ? counter.valForUs : simulate(cand.moves, counter.moves, rNew);
          cand.values.push(vNew);
          cand.value = combineValues(cand.values, cand.fit);
        }
        topBasins.sort((a, b) => b.value - a.value);

        if (counterThreat.shotDanger && counter.valForUs <= -weights.goal * 0.5 &&
            topBasins[0]?.values?.some(v => v <= -weights.goal * 0.85)) {
          const dIdx = defRoleIdx >= 0 ? defRoleIdx : 0;
          const defB = state.bodies[ownStart + dIdx];
          if (!defB.stunned && !defB.carded) {
            const repairOpts = [];
            const seenRep = new Set([getMoveId(target.moves[dIdx])]);
            const addRep = mv => {
              if (!mv || repairOpts.length >= 5) return;
              const id = getMoveId(mv);
              if (seenRep.has(id)) return;
              seenRep.add(id);
              repairOpts.push(mv);
            };
            if (Number.isFinite(counter.endBallY) && counter.endBallY >= OG.top - 20 && counter.endBallY <= OG.bottom + 20) {
              const allowP = canOccupyCrease(state, team, dIdx);
              const saveX = allowP ? (ownGoalX + (team ? -44 : 44)) : (ownGoalX + (team ? -88 : 88));
              const clampY = Math.max(OG.top + 22, Math.min(OG.bottom - 22, counter.endBallY));
              addRep(aim(defB, saveX, clampY, 120, null, 0));
            }
            const defChoices = choices[dIdx] || [];
            for (let ci = 0; ci < Math.min(8, defChoices.length) && repairOpts.length < 5; ci++) {
              const c = defChoices[ci];
              const it = getIntent(c);
              if (c.guard || it === 'cover') addRep(c);
            }
            for (let ri = 0; ri < repairOpts.length; ri++) {
              const repMoves = target.moves.slice();
              repMoves[dIdx] = repairOpts[ri];
              const vCounter = simulate(repMoves, counter.moves, rNew);
              if (vCounter <= -weights.goal * 0.5) continue;
              const repVals = new Array(responses.length);
              repVals[rNew] = vCounter;
              let concedesOld = false;
              for (let r = 0; r < rNew; r++) {
                const vr = simulate(repMoves, responses[r], r);
                repVals[r] = vr;
                if (vr <= -weights.goal * 0.85) { concedesOld = true; break; }
              }
              if (!concedesOld) {
                const repFit = roleFit(repMoves);
                const repEntry = {
                  moves: repMoves,
                  value: combineValues(repVals, repFit),
                  basin: planBasinKey(repMoves),
                  fit: repFit,
                  values: repVals,
                  meta: rolloutMeta.get(planKey(repMoves, 0)),
                  wobbled: settings.wobble === false
                };
                if (lineage) lineage.set(repMoves, [...lineage.get(target.moves), 'repair']);
                topBasins.push(repEntry);
                topBasins.sort((a, b) => b.value - a.value);
                if (topBasins.length > topLimit) topBasins.length = topLimit;
                break;
              }
            }
          }
        }

        if (round === baseRounds - 1 && counterThreat.shotDanger && counter.valForUs <= -weights.goal * 0.5 && topBasins[0] !== prevTarget) {
          maxRounds = baseRounds + 1;
        }

        while (topBasins.length && !topBasins[0].wobbled) {
          ensureWobbled(topBasins[0]);
          topBasins.sort((a, b) => b.value - a.value);
        }
      }
      finalPool = topBasins;
    }

    finalPool = yield* runMultiTurnLookaheadSteps({
      settings, evaluated, finalPool, pulse, fullTurnTicks, state, team, classic,
      weights, tmw, maxGoal, ensureWobbled, responses, combineValues, pruneMargin,
      work, resolveRollout, pin, nnCtx, settledStates, planKey, checkCancel
    });

    // Before final selection, guarantee that the leader and any contender within the style/Boltzmann window is wobble-verified
    if (settings.wobble !== false && finalPool.length > 0) {
      const byBasin = new Map();
      for (let s = 0; s < finalPool.length; s++) {
        const entry = finalPool[s];
        const key = entry.basin || planBasinKey(entry.moves);
        entry.basin = key;
        const prev = byBasin.get(key);
        if (!prev || entry.value > prev.value) byBasin.set(key, entry);
      }
      const distinctPool = Array.from(byBasin.values()).sort((a, b) => b.value - a.value);
      while (distinctPool.length && !distinctPool[0].wobbled) {
        ensureWobbled(distinctPool[0]);
        distinctPool.sort((a, b) => b.value - a.value);
      }
      const leaderVal = distinctPool[0]?.value ?? -Infinity;
      const contendMargin = Math.min(24, 16 + 3 * settings.temperature);
      const maxContendWobble = Math.min(distinctPool.length, 5);
      for (let i = 1; i < maxContendWobble; i++) {
        if (!distinctPool[i].wobbled && distinctPool[i].value >= leaderVal - contendMargin) {
          ensureWobbled(distinctPool[i]);
        }
      }
      if (step4Threat.shotDanger && responses.length >= 2) {
        distinctPool.sort((a, b) => b.value - a.value);
        const nTW = Math.min(2, distinctPool.length);
        for (let i = 0; i < nTW; i++) ensureThreatWobbled(distinctPool[i]);
        distinctPool.sort((a, b) => b.value - a.value);
      }
      finalPool = distinctPool;
    }

    let chosen = choose(finalPool, settings.temperature, random, style);
    if (winningMoves && rolloutMeta.get(planKey(chosen.moves, 0))?.goalScored !== team) {
      chosen = { moves: winningMoves, value: weights.goal };
      if (lineage && !lineage.has(winningMoves)) lineage.set(winningMoves, ['finish']);
    }
    const policy = policyTrace && { proposals: policyTrace.proposals, selectedFrom: policyTrace.lineage.get(chosen.moves) ?? null };
    if (policy && config.traceFinalists) {
      if (!finalPool.some(entry => entry.moves === chosen.moves)) finalPool.push(chosen);
      policy.finalists = finalPool.map(entry => ({
        plans: M.validatePlans(entry.moves, ownCount), lineage: policyTrace.lineage.get(entry.moves) ?? null
      }));
    }
    return {
      plans: M.validatePlans(pin(chosen.moves), ownCount),
      diagnostics: { level, ...(nnModel ? { nn: true, nnFormat: nnModel.format, nnProposals, nnEvaluations: nnCtx?.evaluations ?? 0 } : {}), ...(policyTrace ? { policy } : {}), ...(lineage ? { lineage: lineage.get(chosen.moves) } : {}), candidates: evaluated, ...work, score: chosen.value, milliseconds: performance.now() - started }
    };
    } catch (err) {
      if (err === CANCEL_ABORT) {
        return {
          plans: M.validatePlans(best, ownCount),
          cancelled: true,
          diagnostics: { level, cancelled: true, candidates: evaluated, ...work, score: 0, milliseconds: performance.now() - started }
        };
      }
      throw err;
    }
    }
    return driveSearch();
  }

  function plan(input, team = 1, config = {}) {
    const gen = createPlanStepper(input, team, config);
    for (;;) {
      const step = gen.next();
      if (step.done) return step.value;
    }
  }

  async function planAsync(input, team = 1, config = {}, yieldTurn = defaultYield) {
    const gen = createPlanStepper(input, team, config);
    let sliceStart = performance.now();
    for (;;) {
      const step = gen.next();
      if (step.done) return step.value;
      if (performance.now() - sliceStart >= 10) {
        await yieldTurn();
        sliceStart = performance.now();
      }
    }
  }

  function styleBias(entry, style) {
    if (!style) return 0;
    const moves = entry.moves, n = moves.length || 1;
    let pwrSum = 0, spinSum = 0, fwdSum = 0, passScore = 0, checkScore = 0, rimScore = 0, guardCount = 0, armCount = 0;
    for (let i = 0; i < n; i++) {
      const m = moves[i], intent = getIntent(m);
      if (m.guard || !m.power) { guardCount++; continue; }
      pwrSum += m.power;
      spinSum += Math.abs(m.spin || 0);
      fwdSum += m.power * Math.cos(m.angle) * style.dir;
      if (m.superArm) armCount++;
      if (intent === 'pass' || intent === 'receive' || intent === 'draft') passScore += 0.5;
      else if (intent === 'check') checkScore += 0.5;
      else if (intent === 'rim' || intent === 'magnet') rimScore += 0.5;
    }
    const aggTerm = (style.agg - 0.5) * ((pwrSum / n - 0.45) * 4 + (fwdSum / n) * 3 + checkScore * 2 - guardCount * 0.5);
    const tmwTerm = n > 1 ? (style.tmw - 0.5) * ((entry.meta?.multiTeamTouch ? 4 : 0) + passScore * 2) : 0;
    const creTerm = (style.cre - 0.5) * ((spinSum / n) * 4 + Math.min(2, entry.meta?.boards || 0) * 0.75 + rimScore);
    let spreadTerm = style.surge * ((fwdSum / n) + armCount * 0.4);
    if (style.surge && entry.values && entry.values.length > 1) {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < entry.values.length; i++) {
        if (entry.values[i] < lo) lo = entry.values[i];
        if (entry.values[i] > hi) hi = entry.values[i];
      }
      spreadTerm += style.surge * Math.min(1.5, (hi - lo) / 400);
    }
    const raw = (aggTerm + tmwTerm + creTerm + spreadTerm) * 4;
    return raw > 8 ? 8 : (raw < -8 ? -8 : raw);
  }

  function choose(scored, temperature, random, style = null) {
    const byBasin = new Map();
    for (let s = 0; s < scored.length; s++) {
      const entry = scored[s];
      const key = entry.basin || planBasinKey(entry.moves);
      const prev = byBasin.get(key);
      if (!prev || entry.value > prev.value) byBasin.set(key, entry);
    }
    const pool = byBasin.size > 0 ? Array.from(byBasin.values()) : scored;
    const nPool = pool.length;
    if (nPool === 1) return pool[0];

    let topObj = -Infinity;
    for (let s = 0; s < nPool; s++) {
      if (pool[s].value > topObj) topObj = pool[s].value;
    }

    const eff = new Float64Array(nPool);
    let effTop = -Infinity, topIdx = 0;
    for (let s = 0; s < nPool; s++) {
      const v = pool[s].value;
      const ev = v + (v >= topObj - 20 ? styleBias(pool[s], style) : 0);
      eff[s] = ev;
      if (ev > effTop) { effTop = ev; topIdx = s; }
    }

    const wArr = new Float64Array(nPool);
    let wSum = 0;
    for (let s = 0; s < nPool; s++) {
      const diff = (eff[s] - effTop) / temperature;
      const w = diff < -40 ? 0 : Math.exp(diff);
      wArr[s] = w;
      wSum += w;
    }
    if (wSum <= 0) return pool[topIdx];
    let pick = random() * wSum;
    for (let i = 0; i < nPool; i++) if ((pick -= wArr[i]) <= 0) return pool[i];
    return pool[topIdx];
  }

  return { prepareSearchState, plan, planAsync, styleBias, choose };
};
