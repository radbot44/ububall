/* CPU difficulty presets, evaluation weights, and shared geometry primitives. */
'use strict';
// P is this world's physics (ububall-physics.js `forWorld`); M the match rules.
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const { P, M } = K;

  const HOLD = Object.freeze({ angle: 0, power: 0, spin: 0, superArm: false, guard: false });
  const GUARD = P.option('mechanics.guard.enabled', true) ? Object.freeze({ ...HOLD, guard: true }) : HOLD;
  const LEVEL_LABELS = Object.freeze({
    easy: 'Easy',
    medium: 'Medium',
    hard: 'Hard',
    insane: 'Insane',
    god: 'Ububall God',
    ballistic: 'Ballistic'
  });
  // `foresee` is the budget for searching the opponent's side first (see createPlanStepper).
  const GOD_LEVEL = Object.freeze({ foresee: Object.freeze({ candidates: 80, counterBudget: 0, lookaheadTop: 0 }), candidates: 160, opponents: 4, searchTicks: 720, wobble: true, godWobble: true, godRefine: true, risk: .55, temperature: .4, counterBudget: 20, counterTop: 6, counterRounds: 2, learn: true, lookaheadTop: 4, lookaheadBreadth: 4, lookaheadTicks: 340, lookaheadBudget: 52, godBridgeDual: true, pulseDepth: 3, nn: false });
  const LEVELS = Object.freeze({
    easy: Object.freeze({ candidates: 17, opponents: 1, searchTicks: 320, wobble: false, risk: .15, temperature: 26, nn: false }),
    medium: Object.freeze({ candidates: 26, opponents: 2, searchTicks: 370, wobble: true, risk: .32, temperature: 11, nn: false }),
    hard: Object.freeze({ candidates: 54, opponents: 3, searchTicks: 485, wobble: true, risk: .48, temperature: 3, counterBudget: 8, counterTop: 4, counterRounds: 1, learn: true, nn: false }),
    insane: Object.freeze({ candidates: 96, opponents: 4, searchTicks: 580, wobble: true, godRefine: true, risk: .55, temperature: 1, counterBudget: 14, counterTop: 5, counterRounds: 1, learn: true, lookaheadTop: 3, lookaheadBreadth: 4, lookaheadTicks: 300, lookaheadBudget: 32, pulseDepth: 2, nn: false }),
    god: GOD_LEVEL,
    ballistic: Object.freeze({ ...GOD_LEVEL, nn: true, nnWeight: .55, nnPolicy: true, nnOpponent: true })
  });
  const WEIGHTS = Object.freeze({
    goal: 10000, progress: 1, access: .7, cover: .6, chance: 200, meter: .35,
    role: 8, card: 400, warning: 150, stun: 185, daze: 120
  });
  const SUPER_RESERVE_BONUS = 28;
  const WOBBLE = Object.freeze({ angle: .035, power: .05 });
  const COMPLEX = Object.freeze({ simple: 1, creative: .002 });
  const ROLE_INTENTS = Object.freeze({
    attack: ['shoot', 'pass', 'carry', 'magnet'],
    support: ['chase', 'clear', 'receive', 'check', 'pass', 'shoot', 'carry', 'rim', 'draft', 'magnet'],
    defend: ['cover', 'guard', 'hold', 'clear', 'rim', 'magnet']
  });
  const SEARCH_TICKS = 420;
  const TWO_PI = 2 * Math.PI;

  const RINK = P.rink;
  const RINK_LEFT = RINK.left, RINK_RIGHT = RINK.right;
  const RINK_TOP = RINK.top, RINK_BOTTOM = RINK.bottom;
  const RINK_CX = (RINK_LEFT + RINK_RIGHT) * 0.5;
  const RINK_CY = (RINK_TOP + RINK_BOTTOM) * 0.5;
  const RINK_SPAN = RINK_RIGHT - RINK_LEFT;
  // Each end's goal: GOALS[t] is the one team t defends (left for team 0), with its mouth, middle and crease.
  const GOALS = RINK.goals;
  // The goal on the end boards at x (a goal line: RINK_LEFT or RINK_RIGHT).
  const goalAt = x => GOALS[x < RINK_CX ? 0 : 1];
  const SKATER_CURVE = P?.SKATER_CURVE ?? .06, SPIN_DECAY = P?.SPIN_DECAY ?? 5;
  const AIR_DRAG = P?.AIR_DRAG ?? 0.00015;
  const WALL_RESTITUTION = P?.SURFACES?.wall?.restitution ?? 0.82;
  const SHOT_DRIVE = 2400;

  function teamRange(bodies, team) {
    const n = bodies.length;
    if (n === 7 && bodies[6].team === -1 && bodies[0].team === 0 && bodies[2].team === 0 && bodies[3].team === 1 && bodies[5].team === 1) {
      return team ? { start: 3, count: 3, oppStart: 0, oppCount: 3, ball: 6, skaters: 6 }
        : { start: 0, count: 3, oppStart: 3, oppCount: 3, ball: 6, skaters: 6 };
    }
    const skaters = n > 0 && bodies[n - 1].team === -1 ? n - 1 : n;
    let n0 = 0;
    while (n0 < skaters && bodies[n0].team === 0) n0++;
    const n1 = skaters - n0;
    return team
      ? { start: n0, count: n1, oppStart: 0, oppCount: n0, ball: skaters, skaters }
      : { start: 0, count: n0, oppStart: n0, oppCount: n1, ball: skaters, skaters };
  }

  function decided(bodies) {
    const tr = teamRange(bodies, 0);
    const ball = bodies[tr.ball];
    if (ball.vx || ball.vy || ball.onFire || P.holder(bodies)) return false;
    if (M.cornerOf(P, ball.x, ball.y) !== null) return false;
    if (M.camping(P, bodies, 0) || M.camping(P, bodies, 1)) return false;
    const az0 = M.attackZoneLine(P, 0), az1 = M.attackZoneLine(P, 1);
    const baseCut = P.TAILGATE?.frictionCut ?? .4;
    const maxPackCut = P.PACK_DRAFT?.maxCut ?? baseCut;
    const packExp = P.PACK_DRAFT?.exp ?? 0.5;
    for (let i = 0; i < tr.skaters; i++) {
      const b = bodies[i];
      if (b.superActive) return false;
      const speed2 = b.vx * b.vx + b.vy * b.vy;
      if (!speed2) continue;
      const speed = Math.sqrt(speed2);
      let maxTeamSyn = 1;
      const tStart = b.team === 0 ? 0 : tr.oppStart;
      const tEnd = b.team === 0 ? tr.count : tr.skaters;
      for (let k = tStart; k < tEnd; k++) {
        if (k !== i && bodies[k] && !bodies[k].carded && (bodies[k].synergyMult ?? 1) > maxTeamSyn) {
          maxTeamSyn = bodies[k].synergyMult ?? 1;
        }
      }
      const packMult = P.PACK_DRAFT ? (maxTeamSyn * (b.chemistryMult ?? 1)) ** packExp : 1;
      const maxCut = Math.min(maxPackCut, Math.max(baseCut, baseCut * packMult));
      const stopDist = speed2 / (2 * b.friction * (1 - maxCut));
      const contact = Math.max(b.radius, b.reach || b.radius, 18) + ball.radius;
      const ballReach = stopDist + contact;
      const dbx = b.x - ball.x, dby = b.y - ball.y, db2 = dbx * dbx + dby * dby;
      if (db2 <= (ballReach + 1e-4) * (ballReach + 1e-4)) {
        if (db2 < (ballReach - 1e-4) * (ballReach - 1e-4) || Math.hypot(dbx, dby) - contact <= stopDist) return false;
      }
      const ownGoalX = b.team ? RINK_RIGHT : RINK_LEFT;
      const own = GOALS[b.team], creaseReach = stopDist + own.crease;
      const dgx = b.x - ownGoalX, dgy = b.y - own.mid, dg2 = dgx * dgx + dgy * dgy;
      if (dg2 <= (creaseReach + 1e-4) * (creaseReach + 1e-4)) {
        if (dg2 < (creaseReach - 1e-4) * (creaseReach - 1e-4) || Math.hypot(dgx, dgy) - own.crease <= stopDist) return false;
      }
      const stopX = b.x + (b.vx / speed) * stopDist;
      const oppAz = b.team ? az0 : az1;
      if ((b.x - oppAz) * (stopX - oppAz) <= 0) return false;
      const oStart = b.team === 0 ? tr.oppStart : 0;
      const oEnd = b.team === 0 ? tr.skaters : tr.count;
      for (let j = oStart; j < oEnd; j++) {
        const o = bodies[j];
        if (o.carded) continue;
        const dx = o.x - b.x, dy = o.y - b.y;
        if (dx * b.vx + dy * b.vy <= 0) continue;
        const oppReach = stopDist + b.radius + o.radius;
        const do2 = dx * dx + dy * dy;
        if (do2 <= (oppReach + 1e-4) * (oppReach + 1e-4)) {
          if (do2 < (oppReach - 1e-4) * (oppReach - 1e-4) || Math.hypot(dx, dy) - b.radius - o.radius <= stopDist) return false;
        }
      }
    }
    return true;
  }

  function randomSource(seed = 1) {
    let value = seed >>> 0;
    return () => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296);
  }
  const contactRadius = b => Math.max(b.radius, b.reach || b.radius, 18);

  function skaterDrive(body, superKey = null, spin = 0) {
    const superScale = superKey === 'colossus' && body.superActive !== 'colossus'
      ? (P.SUPER.colossusLaunch ?? (1 / P.SUPER.colossusMass))
      : (superKey === 'stalwart' && body.superActive !== 'stalwart' ? (P.SUPER.stalwartLaunch ?? 0.5) : 1);
    const carveBoost = spin && P.carveDriveBoost ? P.carveDriveBoost(body, spin) : 1;
    const maxV = P.launchSpeed(body) * superScale * carveBoost;
    const frictionMult = (superKey === 'stalwart' || body.superActive === 'stalwart')
      ? (P.SUPER.stalwartFriction ?? 3)
      : (body.holding ? (P.SUPER.carryFriction ?? 1.5) : 1);
    return { maxV, effFriction: body.friction * frictionMult };
  }

  function segmentBlocked(ax, ay, bx, by, obstacles, clearance = 38) {
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    if (len2 < 1) return null;
    let best = null, bestT = 2;
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      if (ob.carded) continue;
      const t = Math.max(0, Math.min(1, ((ob.x - ax) * dx + (ob.y - ay) * dy) / len2));
      if (t <= 0.05 || t >= 0.98) continue;
      const px = ax + t * dx, py = ay + t * dy;
      const dist = Math.hypot(ob.x - px, ob.y - py);
      if (dist < (ob.radius || 25) + clearance && t < bestT) {
        bestT = t;
        // A blocker exactly on the line (e.g. the keeper at kickoff) still needs a
        // side. Break the tie toward the same rink edge when play is reflected.
        const cross = dx * (ob.y - ay) - dy * (ob.x - ax);
        best = { body: ob, dist, side: (cross || dx) >= 0 ? 1 : -1 };
      }
    }
    return best;
  }

  const creativityOf = body => (body.personality?.creativity ?? 31.5) / 63;
  function behindBall(body, ball, team) {
    return team === 0 ? body.x <= ball.x + 12 : body.x >= ball.x - 12;
  }
  function isPointBlank(body, ball) {
    const reach = Math.max(body.radius, bReach(body), 18);
    return Math.hypot(body.x - ball.x, body.y - ball.y) - reach - ball.radius < 4 * ball.radius;
  }
  function bReach(body) { return body.reach || body.radius; }

  const INTENT = Symbol('intent');
  const MOVE_ID = Symbol('moveId');
  function tag(move, intent) {
    return {
      angle: move.angle, power: move.power, spin: move.spin,
      superArm: move.superArm, guard: move.guard, [INTENT]: intent
    };
  }
  function getIntent(move) { return move ? move[INTENT] : undefined; }
  function copy(move) {
    return {
      angle: move.angle, power: move.power, spin: move.spin,
      superArm: move.superArm, guard: move.guard, [INTENT]: move[INTENT]
    };
  }
  function fitsRole(job, move, body, state) {
    const intent = getIntent(move);
    if (ROLE_INTENTS[job]?.includes(intent)) return true;
    if (job === 'attack' && intent === 'check') {
      const sKey = body?.equippedSuper?.key?.toLowerCase();
      const carrier = state?.bodies && P.holder(state.bodies);
      const opponentHasBall = carrier && carrier.team >= 0 && carrier.team !== body?.team;
      if (opponentHasBall) return true;
      if (move.superArm && (sKey === 'knockout' || sKey === 'shockwave')) return true;
    }
    return false;
  }

  function roles(state, team) {
    const tr = teamRange(state.bodies, team);
    const ball = state.bodies[tr.ball], body = i => state.bodies[tr.start + i];
    const slots = Array.from({ length: tr.count }, (_, i) => i);
    if (tr.count === 1) {
      const b = body(0), ownGoalX = team ? RINK_RIGHT : RINK_LEFT;
      const danger = Math.abs(ball.x - ownGoalX) < RINK_SPAN * 0.36 && !behindBall(b, ball, team);
      return [danger ? 'defend' : 'attack'];
    }
    const active = slots.filter(i => !body(i).carded && !body(i).stunned);
    const defPool = active.length ? active : slots;
    const nearest = (list, x, y) => list.reduce((a, b) => Math.hypot(body(b).x - x, body(b).y - y) < Math.hypot(body(a).x - x, body(a).y - y) ? b : a);
    const defender = nearest(defPool, team ? RINK_RIGHT : RINK_LEFT, GOALS[team].mid);
    const restActive = active.filter(i => i !== defender);
    const rest = restActive.length ? restActive : slots.filter(i => i !== defender);
    const attacker = nearest(rest, ball.x, ball.y);
    return slots.map(i => i === defender ? 'defend' : i === attacker ? 'attack' : 'support');
  }

  return {
    teamRange, roles,
    P, M, HOLD, GUARD, LEVEL_LABELS, LEVELS, WEIGHTS, SUPER_RESERVE_BONUS, WOBBLE, COMPLEX, ROLE_INTENTS, SEARCH_TICKS, TWO_PI, RINK, RINK_LEFT, RINK_RIGHT, RINK_TOP, RINK_BOTTOM, RINK_CX, RINK_CY, RINK_SPAN, GOALS, goalAt, SKATER_CURVE, SPIN_DECAY, AIR_DRAG, WALL_RESTITUTION, SHOT_DRIVE, decided, randomSource, contactRadius, skaterDrive, segmentBlocked, creativityOf, behindBall, isPointBlank, bReach, INTENT, MOVE_ID, tag, getIntent, copy, fitsRole
  };
};
