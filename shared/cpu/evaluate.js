/* Board position heuristic evaluation, spatial feature extraction, neural value blend, and basin deduplication. */
'use strict';
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const { P, M, WEIGHTS, SUPER_RESERVE_BONUS, COMPLEX, TWO_PI, RINK_LEFT, RINK_RIGHT, RINK_TOP, RINK_BOTTOM, RINK_CX, RINK_CY, RINK_SPAN, GOALS, SKATER_CURVE, SPIN_DECAY, AIR_DRAG, WALL_RESTITUTION, contactRadius, creativityOf, teamRange } = K;
  const { GOAL_APERTURE_DYS, shotConePoint, goalPocketPoint, guardReachRadius } = K;
  const { NN_MAX_INPUT_DIM, encodeObservation, forward } = K;

  const slideX = new Float64Array(16), slideY = new Float64Array(16);
  const evalObsBuf = new Float32Array(NN_MAX_INPUT_DIM);
  const evalPermBuf = [0, 1, 2, -1, -1, -1, -1, -1];
  const FEATURE_NAMES = Object.freeze(['progress', 'access', 'cover', 'chance', 'meter', 'stun', 'daze']);
  const FEATURES = new Float64Array(FEATURE_NAMES.length);
  const FEATURE_CAP = 600, WRONG_SIDE = 60;
  const unavailable = b => b.carded || b.stunned || b.stunnedNext;

  function syncSlidesFromBodies(bodies) {
    const n = M.skaterEndOf(bodies);
    for (let i = 0; i < n; i++) {
      slideX[i] = bodies[i].x;
      slideY[i] = bodies[i].y;
    }
  }

  // Distance from team t's best-placed skater to the spot behind the ball that strikes it at the goal t attacks.
  function strikeAccess(bodies, t, bx, by, ballR) {
    const tr = teamRange(bodies, t);
    const gx = t ? RINK_LEFT : RINK_RIGHT;
    const gdx = gx - bx, gdy = GOALS[1 - t].mid - by, gd = Math.hypot(gdx, gdy) || 1;
    const ux = gdx / gd, uy = gdy / gd;
    let best = FEATURE_CAP;
    for (let i = tr.start; i < tr.start + tr.count; i++) {
      const b = bodies[i];
      if (unavailable(b)) continue;
      const contact = contactRadius(b) + ballR;
      let d = Math.hypot(slideX[i] - (bx - ux * contact), slideY[i] - (by - uy * contact));
      const ahead = (slideX[i] - bx) * ux + (slideY[i] - by) * uy;
      if (ahead > 0) d += Math.min(WRONG_SIDE, ahead * 1.5);
      if (d < best) best = d;
    }
    return best;
  }

  // Distance from team t's nearest skater to its optimal legal goal-anchor segment (44 px pocket out to 88 px cone).
  function coneCover(bodies, t, bx, by, fouls = null) {
    const tr = teamRange(bodies, t);
    const conePt = shotConePoint(bx, by, t, 88);
    const inDefHalf = t ? bx >= RINK_CX + 20 : bx <= RINK_CX - 20;
    if (!inDefHalf) {
      let bestFar = FEATURE_CAP;
      for (let i = tr.start; i < tr.start + tr.count; i++) {
        if (unavailable(bodies[i])) continue;
        const d = Math.hypot(slideX[i] - conePt.x, slideY[i] - conePt.y);
        if (d < bestFar) bestFar = d;
      }
      return bestFar;
    }
    const own = GOALS[t], CREASE_R2 = own.crease * own.crease;
    const gx = t ? RINK_RIGHT : RINK_LEFT;
    let inC = 0, oppAZ = 0;
    const azLine = M.attackZoneLine(P, t);
    for (let k = 0; k < tr.count; k++) {
      const si = tr.start + k, sb = bodies[si];
      if (!sb.carded && sb.superActive !== 'stalwart') {
        const dx = slideX[si] - gx, dy = slideY[si] - own.mid;
        if (dx * dx + dy * dy < CREASE_R2) inC++;
      }
    }
    for (let k = 0; k < tr.oppCount; k++) {
      const oi = tr.oppStart + k, ob = bodies[oi];
      if (!ob.carded && (t ? slideX[oi] > azLine : slideX[oi] < azLine)) oppAZ++;
    }
    const allowPocket = !fouls?.crease?.[t] && inC <= (oppAZ > 1 ? oppAZ : 1);
    const pocketPt = allowPocket ? goalPocketPoint(bx, by, t, true) : conePt;
    const segDx = conePt.x - pocketPt.x, segDy = conePt.y - pocketPt.y;
    const segLen2 = segDx * segDx + segDy * segDy;

    let best = FEATURE_CAP;
    for (let i = tr.start; i < tr.start + tr.count; i++) {
      if (unavailable(bodies[i])) continue;
      let d;
      if (segLen2 > 1e-4) {
        const proj = Math.max(0, Math.min(1, ((slideX[i] - pocketPt.x) * segDx + (slideY[i] - pocketPt.y) * segDy) / segLen2));
        d = Math.hypot(slideX[i] - (pocketPt.x + proj * segDx), slideY[i] - (pocketPt.y + proj * segDy));
      } else {
        d = Math.hypot(slideX[i] - conePt.x, slideY[i] - conePt.y);
      }
      if (d < best) best = d;
    }
    return best;
  }

  // Team t's next-turn shooting chance: open share of the goal mouth x angle it subtends x striker readiness,
  // with moderate amplification when a wide-open net (>= 60% unobstructed) is left to a close uncontested striker.
  function shotChance(bodies, t, bx, by, ballR, strikeDist, oppStrikeDist = FEATURE_CAP) {
    if (strikeDist >= FEATURE_CAP) return 0;
    const tr = teamRange(bodies, t);
    const gx = t ? RINK_LEFT : RINK_RIGHT, adx = Math.max(10, t ? bx - gx : gx - bx);
    const goal = GOALS[1 - t];
    const angle = Math.atan2(goal.bottom - by, adx) - Math.atan2(goal.top - by, adx);
    let open = 0;
    for (let a = 0; a < GOAL_APERTURE_DYS.length; a++) {
      const dx = gx - bx, dy = goal.mid + GOAL_APERTURE_DYS[a] - by, len2 = dx * dx + dy * dy || 1;
      let minClear = 40;
      for (let i = tr.oppStart; i < tr.oppStart + tr.oppCount; i++) {
        const b = bodies[i];
        if (b.carded) continue;
        const s = ((slideX[i] - bx) * dx + (slideY[i] - by) * dy) / len2;
        if (s <= 0.05 || s >= 1) continue;
        const blkR = b.guarding ? guardReachRadius(b) : contactRadius(b);
        const clr = Math.hypot(slideX[i] - (bx + s * dx), slideY[i] - (by + s * dy)) - (blkR + ballR);
        if (clr < minClear) minClear = clr;
      }
      open += minClear <= 0 ? 0 : minClear >= 20 ? 1 : minClear / 20;
    }
    const openFrac = open / GOAL_APERTURE_DYS.length;
    const baseChance = openFrac * angle * Math.exp(-strikeDist / 250);
    if (openFrac < 0.60 || strikeDist >= 260) return baseChance;
    const uncontested = strikeDist < oppStrikeDist
      ? (1.0 + Math.min(0.45, (oppStrikeDist - strikeDist) / 240))
      : 0.60;
    const openDanger = (openFrac - 0.40) * openFrac * Math.min(0.90, angle + 0.15) * Math.exp(-strikeDist / 220) * uncontested * 0.50;
    return baseChance + openDanger;
  }

  // A puck can stop inside the mouth or hit a post. Confirm only potential
  // goals with the world's loose-ball physics, including the depth of the net.
  function coastGoal(ball, horizon) {
    const b = M.cloneFastBall(ball), sim = [b];
    const ticks = Math.round(horizon / P.DT);
    for (let t = 1; t <= ticks; t++) {
      const goal = P.step(sim, P.DT);
      if (goal !== null) return { goal, x: b.x, y: b.y, time: t * P.DT };
      if (!b.vx && !b.vy) break;
    }
    return null;
  }

  function evaluateBodies(bodies, fouls, team, goal, weights, complexity = 0, scorer = null, teamTouches = false, tmw = 0.5, partial = false, isPulse = false, nnCtx = null) {
    if (goal !== null && goal !== undefined && goal >= 0) {
      if (goal !== team) return -weights.goal;
      const scorerCre = scorer ? creativityOf(scorer) : (31.5 / 63);
      const effCre = teamTouches && tmw > scorerCre ? tmw : scorerCre;
      const comp = complexity > 4 ? 4 : complexity;
      return weights.goal * (COMPLEX.simple + COMPLEX.creative * (effCre - 0.35) * comp);
    }

    const tr = teamRange(bodies, team);
    const DAZE_F = P.DAZE.free, DAZE_M = P.DAZE.max;
    const STALL_T = M.FOULS.stallTurns;
    const coastActive = partial && !isPulse;
    const projectMotion = coastActive || isPulse;
    const ball = bodies[tr.ball];
    const ballR = ball.radius || 18;
    // Where the ball fits through each mouth: [left, right].
    const gOpenTop0 = GOALS[0].top + ballR - 2, gOpenBot0 = GOALS[0].bottom - ballR + 2;
    const gOpenTop1 = GOALS[1].top + ballR - 2, gOpenBot1 = GOALS[1].bottom - ballR + 2;

    // 1. Project skater stopping slides on truncated Standard/Classic rollouts
    let carrierIdx = -1;
    for (let i = 0; i < tr.skaters; i++) {
      const b = bodies[i];
      if (b.holding && !b.carded && carrierIdx < 0) carrierIdx = i;
      const vx = b.vx || 0, vy = b.vy || 0;
      const sp2 = vx * vx + vy * vy;
      if (coastActive && !b.carded && sp2 > 4) {
        const sp = Math.sqrt(sp2);
        const fMult = b.holding ? (P.SUPER.carryFriction ?? 1.5)
          : (b.superActive === 'stalwart' ? (P.SUPER.stalwartFriction ?? 3) : 1.0);
        const decel = (b.friction ?? 150) * fMult + AIR_DRAG * sp2 * 0.5;
        const slideD = Math.min(240, sp2 / (2 * decel));
        const tSlide = Math.min(1.0, sp / decel);
        let ux = vx / sp, uy = vy / sp;
        const w = b.omega || 0;
        if (w !== 0 && tSlide > 0.02) {
          const midW = (w > 0 ? 1 : -1) * Math.max(0, Math.abs(w) - SPIN_DECAY * tSlide * 0.25);
          const rot = midW * (b.curveFactor ?? SKATER_CURVE) * tSlide * 0.5;
          const rc = Math.cos(rot), rs = Math.sin(rot);
          const rux = ux * rc - uy * rs, ruy = ux * rs + uy * rc;
          ux = rux; uy = ruy;
        }
        const nx = b.x + ux * slideD;
        const ny = b.y + uy * slideD;
        slideX[i] = nx < RINK_LEFT + 25 ? RINK_LEFT + 25 : (nx > RINK_RIGHT - 25 ? RINK_RIGHT - 25 : nx);
        slideY[i] = ny < RINK_TOP + 25 ? RINK_TOP + 25 : (ny > RINK_BOTTOM - 25 ? RINK_BOTTOM - 25 : ny);
      } else {
        slideX[i] = b.x;
        slideY[i] = b.y;
      }
    }

    // 2. Project skater-aware curved ball coast & impending open-net goal crossings
    const bx = ball.x, by = ball.y;
    const bvx0 = ball.vx || 0, bvy0 = ball.vy || 0;
    let coastDx = 0, pbx = bx, pby = by, impendingGoalBonus = 0;

    if (carrierIdx >= 0) {
      const cdx = slideX[carrierIdx] - bodies[carrierIdx].x;
      const cdy = slideY[carrierIdx] - bodies[carrierIdx].y;
      coastDx = cdx * 0.35;
      pbx = bx + cdx;
      pby = by + cdy;
      if (!isPulse) {
        if (pbx <= RINK_LEFT + 4 && pby > gOpenTop0 && pby < gOpenBot0) impendingGoalBonus = (team === 1 ? 1 : -1) * weights.goal * 0.76;
        else if (pbx >= RINK_RIGHT - 4 && pby > gOpenTop1 && pby < gOpenBot1) impendingGoalBonus = (team === 0 ? 1 : -1) * weights.goal * 0.76;
      }
    } else if (projectMotion && (bvx0 || bvy0)) {
      let cx = bx, cy = by, cvx = bvx0, cvy = bvy0, cw = ball.omega || 0;
      const bFric = ball.friction ?? 85;
      const bSpd0 = Math.sqrt(cvx * cvx + cvy * cvy);
      const maxT = isPulse ? 0.30 : 1.35;
      const steps = isPulse ? 4 : 6;
      const totalT = Math.min(maxT, bSpd0 / (bFric + AIR_DRAG * bSpd0 * bSpd0 * 0.5));
      const dtC = totalT / steps;
      const bCurve = P.ballCurveFactor ? P.ballCurveFactor(ball, Boolean(ball.onFire)) : ((ball.onFire ? 0.08 : 0.06) * (ball.curveMult ?? 1));
      const xMin = RINK_LEFT + ballR, xMax = RINK_RIGHT - ballR;
      const yMin = RINK_TOP + ballR, yMax = RINK_BOTTOM - ballR;
      let crossing;

      for (let s = 0; s < steps && dtC > 1e-4; s++) {
        const bSpd2 = cvx * cvx + cvy * cvy;
        if (!bSpd2) break;
        const bSpd = Math.sqrt(bSpd2);
        const ux0 = cvx / bSpd, uy0 = cvy / bSpd;
        const decel = (bFric + AIR_DRAG * bSpd2) * dtC;
        const nextSpd = bSpd > decel ? bSpd - decel : 0;
        const midSpd = 0.5 * (bSpd + nextSpd);
        const stepT = bSpd > decel ? dtC : bSpd / (bFric + AIR_DRAG * bSpd2);
        let ux = ux0, uy = uy0;
        if (cw !== 0) {
          const hAng = cw * bCurve * stepT * 0.5;
          const hc = Math.cos(hAng), hs = Math.sin(hAng);
          ux = ux0 * hc - uy0 * hs;
          uy = ux0 * hs + uy0 * hc;
          const fAng = cw * bCurve * stepT;
          const fc = Math.cos(fAng), fs = Math.sin(fAng);
          cvx = (ux0 * fc - uy0 * fs) * nextSpd;
          cvy = (ux0 * fs + uy0 * fc) * nextSpd;
          const aw = Math.abs(cw) - SPIN_DECAY * stepT;
          cw = aw > 0 ? (cw > 0 ? aw : -aw) : 0;
        } else {
          cvx = ux0 * nextSpd;
          cvy = uy0 * nextSpd;
        }
        const cx0 = cx, cy0 = cy;
        let nx = cx0 + ux * midSpd * stepT;
        let ny = cy0 + uy * midSpd * stepT;
        // Include coasts already partway into the net. Probe at most once,
        // and still check skaters along each segment up to the scoring tick.
        if (crossing === undefined && (
          (Math.min(cx0, nx) <= xMin && Math.min(cy0, ny) <= GOALS[0].bottom && Math.max(cy0, ny) >= GOALS[0].top) ||
          (Math.max(cx0, nx) >= xMax && Math.min(cy0, ny) <= GOALS[1].bottom && Math.max(cy0, ny) >= GOALS[1].top)
        )) crossing = coastGoal(ball, maxT);
        const scores = crossing && (crossing.time <= (s + 1) * dtC || s === steps - 1 || !nextSpd);
        if (scores) { nx = crossing.x; ny = crossing.y; }
        const segDx = nx - cx0, segDy = ny - cy0, segLen2 = segDx * segDx + segDy * segDy;

        let hitT = 2;
        if (segLen2 > 1e-4) {
          const frac = (s + 0.5) / steps;
          for (let i = 0; i < tr.skaters; i++) {
            const sb = bodies[i];
            if (sb.carded) continue;
            const sx = sb.x + (slideX[i] - sb.x) * frac;
            const sy = sb.y + (slideY[i] - sb.y) * frac;
            if (s === 0 && ((sx - cx0) * segDx + (sy - cy0) * segDy) <= 0) continue;
            const hitR = contactRadius(sb) + ballR;
            const proj = Math.max(0, Math.min(1, ((sx - cx0) * segDx + (sy - cy0) * segDy) / segLen2));
            const px = cx0 + proj * segDx, py = cy0 + proj * segDy;
            const d2 = (sx - px) * (sx - px) + (sy - py) * (sy - py);
            if (d2 <= hitR * hitR && proj < hitT) hitT = proj;
          }
        }
        if (hitT <= 1) {
          cx = cx0 + hitT * segDx;
          cy = cy0 + hitT * segDy;
          break;
        }

        cx = nx;
        cy = ny;

        if (scores) {
          const sign = crossing.goal === team ? 1 : -1;
          const freshness = 1 - crossing.time / maxT;
          const defTeam = 1 - crossing.goal;
          const defTr = teamRange(bodies, defTeam);
          if (!isPulse) {
            let nearBlocker = false;
            for (let di = defTr.start; di < defTr.start + defTr.count; di++) {
              const db = bodies[di];
              if (db.carded) continue;
              const blkR = db.guarding ? guardReachRadius(db) : contactRadius(db);
              if (Math.hypot(slideX[di] - cx, slideY[di] - cy) <= blkR + ballR + 16) { nearBlocker = true; break; }
            }
            if (!nearBlocker) impendingGoalBonus = sign * weights.goal * (0.76 + 0.12 * freshness);
          } else {
            const crossTime = crossing.time;
            let saveable = false;
            for (let di = defTr.start; di < defTr.start + defTr.count; di++) {
              const db = bodies[di];
              if (unavailable(db)) continue;
              const ddx = cx - db.x, ddy = cy - db.y;
              const dRaw = Math.hypot(ddx, ddy);
              const blkR = db.guarding ? guardReachRadius(db) : contactRadius(db);
              const distToLine = Math.max(0, dRaw - blkR - ballR);
              const vToward = dRaw > 1 ? ((db.vx || 0) * ddx + (db.vy || 0) * ddy) / dRaw : 0;
              const effSpeed = Math.max(P.launchSpeed(db) * 0.92, vToward);
              const maxCover = effSpeed * Math.max(0, crossTime - 0.02);
              if (distToLine <= maxCover) { saveable = true; break; }
            }
            if (!saveable) impendingGoalBonus = sign * weights.goal * (0.70 + 0.12 * freshness);
          }
          break;
        }

        if (cy < yMin) { cy = 2 * yMin - cy; cvy = -cvy * WALL_RESTITUTION; cw *= 0.5; }
        else if (cy > yMax) { cy = 2 * yMax - cy; cvy = -cvy * WALL_RESTITUTION; cw *= 0.5; }
        if (cx < xMin && (cy <= gOpenTop0 || cy >= gOpenBot0)) { cx = 2 * xMin - cx; cvx = -cvx * WALL_RESTITUTION; }
        else if (cx > xMax && (cy <= gOpenTop1 || cy >= gOpenBot1)) { cx = 2 * xMax - cx; cvx = -cvx * WALL_RESTITUTION; }
        cx = Math.max(RINK_LEFT - GOALS[0].depth + ballR, Math.min(RINK_RIGHT + GOALS[1].depth - ballR, cx));
      }
      coastDx = (cx - bx) * (isPulse ? 0.20 : 0.25);
      if (!isPulse) {
        pbx = cx;
        pby = cy;
      }
    }

    const ownStart = tr.start, otherStart = tr.oppStart;
    const dir = team ? -1 : 1, ownGoalX = team ? RINK_RIGHT : RINK_LEFT, oppGoalX = RINK_LEFT + RINK_RIGHT - ownGoalX;

    let mDiff = 0, cDiff = 0, sDiff = 0, dDiff = 0, superReadyDiff = 0;
    const fullSuperTicks = P.SUPER?.ticks || 720;
    for (let k = 0; k < tr.count; k++) {
      const ob = bodies[ownStart + k];
      mDiff += ob.meter || 0;
      if (ob.carded) cDiff++;
      else {
        if (ob.stunned || ob.stunnedNext) sDiff--;
        if (ob.equippedSuper) {
          if ((ob.meter || 0) >= 100) superReadyDiff += 1;
          else if (isPulse && ob.superActive && (ob.superTicks || 0) > 45) superReadyDiff += 0.55 * Math.min(1, ob.superTicks / fullSuperTicks);
        }
      }
      const d1 = ob.daze || 0;
      if (d1 > DAZE_F) dDiff -= (d1 - DAZE_F) / (DAZE_M - DAZE_F) * DAZE_M;
    }
    for (let k = 0; k < tr.oppCount; k++) {
      const tb = bodies[otherStart + k];
      mDiff -= tb.meter || 0;
      if (tb.carded) cDiff--;
      else {
        if (tb.stunned || tb.stunnedNext) sDiff++;
        if (tb.equippedSuper) {
          if ((tb.meter || 0) >= 100) superReadyDiff -= 1;
          else if (isPulse && tb.superActive && (tb.superTicks || 0) > 45) superReadyDiff -= 0.55 * Math.min(1, tb.superTicks / fullSuperTicks);
        }
      }
      const d2 = tb.daze || 0;
      if (d2 > DAZE_F) dDiff += (d2 - DAZE_F) / (DAZE_M - DAZE_F) * DAZE_M;
    }

    const strikeOwn = strikeAccess(bodies, team, pbx, pby, ballR);
    const strikeOther = strikeAccess(bodies, 1 - team, pbx, pby, ballR);
    const coneOther = coneCover(bodies, 1 - team, pbx, pby, fouls);
    const coneOwn = coneCover(bodies, team, pbx, pby, fouls);
    FEATURES[0] = dir * (bx + coastDx - RINK_CX);
    FEATURES[1] = strikeOther - strikeOwn;
    FEATURES[2] = coneOther - coneOwn;
    FEATURES[3] = shotChance(bodies, team, pbx, pby, ballR, strikeOwn, strikeOther) - shotChance(bodies, 1 - team, pbx, pby, ballR, strikeOther, strikeOwn);
    FEATURES[4] = mDiff;
    FEATURES[5] = sDiff;
    FEATURES[6] = dDiff / DAZE_M;

    let postFoul = 0;
    if (coastActive) {
      for (let t = 0; t < 2; t++) {
        let inC = 0, oppAZ = 0;
        const trT = teamRange(bodies, t);
        const gx = t ? RINK_RIGHT : RINK_LEFT, own = GOALS[t], creaseSq = own.crease * own.crease;
        const oppAzLine = M.attackZoneLine(P, 1 - t);
        for (let k = 0; k < trT.count; k++) {
          const si = trT.start + k, sb = bodies[si];
          if (!sb.carded && sb.superActive !== 'stalwart') {
            const cdx = slideX[si] - gx, cdy = slideY[si] - own.mid;
            if (cdx * cdx + cdy * cdy < creaseSq) inC++;
          }
        }
        for (let k = 0; k < trT.oppCount; k++) {
          const oi2 = trT.oppStart + k;
          if (!bodies[oi2].carded && (t ? slideX[oi2] > oppAzLine : slideX[oi2] < oppAzLine)) oppAZ++;
        }
        if (inC > (oppAZ > 1 ? oppAZ : 1)) {
          const sign = t === team ? -1 : 0.7;
          postFoul += sign * (fouls?.crease?.[t] ? weights.card * 0.85 : weights.warning * 0.6);
        }
      }
    }

    let stickyBonus = 0;
    if (carrierIdx >= 0) {
      stickyBonus = (carrierIdx >= ownStart && carrierIdx < ownStart + tr.count)
        ? (38 + 24 * (1 - Math.abs(oppGoalX - pbx) / RINK_SPAN))
        : -(42 + 26 * (1 - Math.abs(ownGoalX - pbx) / RINK_SPAN));
    }

    const superReserve = weights.meter > 0
      ? superReadyDiff * SUPER_RESERVE_BONUS * Math.min(1.5, weights.meter / 0.35)
      : 0;

    const crease0 = fouls?.crease?.[0] ? 1 : 0, crease1 = fouls?.crease?.[1] ? 1 : 0;
    const warned = (team ? crease1 - crease0 : crease0 - crease1);
    const corner = fouls && fouls.corner !== null && fouls.corner !== undefined ? fouls.corner : -1;
    let stall = 0;
    if (corner >= 0) {
      let mine = 0, theirs = 0;
      for (let k = 0; k < tr.count; k++) {
        const ob = bodies[ownStart + k];
        if (!ob.carded && M.cornerOf(P, ob.x, ob.y, ob.radius || 25) === corner) mine++;
      }
      for (let k = 0; k < tr.oppCount; k++) {
        const tb = bodies[otherStart + k];
        if (!tb.carded && M.cornerOf(P, tb.x, tb.y, tb.radius || 25) === corner) theirs++;
      }
      if (mine !== theirs) {
        const ratio = (fouls?.cornerTurns || 0) / STALL_T;
        stall = (mine > theirs ? 1 : -1) * (ratio < 1 ? ratio : 1);
      }
    }

    if (nnCtx && nnCtx.model && nnCtx.weight > 0 && Math.abs(impendingGoalBonus) < weights.goal * 0.5) {
      encodeObservation(bodies, fouls, team, {
        format: nnCtx.format,
        rules: nnCtx.rules,
        clock: nnCtx.clock,
        turn: nnCtx.turn,
        overtime: nnCtx.overtime,
        classic: nnCtx.classic,
        pulse: isPulse,
        blitz: nnCtx.blitz,
        stats: nnCtx.stats,
        scores: nnCtx.scores,
        roundTurns: nnCtx.roundTurns,
        slideX: coastActive ? slideX : null,
        slideY: coastActive ? slideY : null,
        pbx: !isPulse ? pbx : bx,
        pby: !isPulse ? pby : by,
        zeroSettledVel: coastActive,
        strikeOwn,
        strikeOther,
        coneOwn,
        coneOther,
        skipRulesCopy: nnCtx.format === 4,
        skipZeroPad: nnCtx.format === 4
      }, evalObsBuf, evalPermBuf);
      const nnRes = forward(evalObsBuf, false, nnCtx.model, nnCtx.rules);
      if (nnRes) {
        (nnCtx.counter || nnCtx).evaluations++;
        const hPositional =
          FEATURES[0] * weights.progress +
          FEATURES[1] * weights.access +
          FEATURES[2] * weights.cover +
          FEATURES[3] * (weights.chance ?? 0) +
          FEATURES[4] * weights.meter +
          FEATURES[5] * (weights.stun ?? 185) +
          FEATURES[6] * (weights.daze ?? 120) +
          stickyBonus + superReserve;
        const hardRules =
          -cDiff * weights.card -
          (warned + stall) * weights.warning +
          postFoul + impendingGoalBonus;
        const w = nnCtx.weight;
        const scale = nnCtx.scale ?? (weights.goal * 0.12);
        return (1 - w) * hPositional + w * (nnRes.value * scale) + hardRules;
      }
    }

    return FEATURES[0] * weights.progress +
      FEATURES[1] * weights.access +
      FEATURES[2] * weights.cover +
      FEATURES[3] * (weights.chance ?? 0) +
      FEATURES[4] * weights.meter +
      FEATURES[5] * (weights.stun ?? 185) +
      FEATURES[6] * (weights.daze ?? 120) -
      cDiff * weights.card -
      (warned + stall) * weights.warning +
      postFoul + stickyBonus + superReserve + impendingGoalBonus;
  }

  function evaluate(state, team, goal, weights, complexity = 0, scorer = null, teamTouches = false, tmw = 0.5, nnCtx = null) {
    const isPulse = state.rules ? M.timedTurns(state.rules) : false;
    return evaluateBodies(state.bodies, state.fouls, team, goal, weights, complexity, scorer, teamTouches, tmw, false, isPulse, nnCtx);
  }

  // Position features of a settled state from team's side (calibration input; see docs/cpu-simulation.md).
  function features(state, team) {
    evaluateBodies(state.bodies, state.fouls, team, null, WEIGHTS);
    return Array.from(FEATURES);
  }

  function planBasinKey(moves) {
    let key = '';
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (m.guard) key += (m.superArm ? 'Gs|' : 'G|');
      else if (!m.power || m.power < 0.02) key += 'H|';
      else {
        const aBin = Math.round((((m.angle % TWO_PI) + TWO_PI) % TWO_PI) * 36); // ~1.6 deg precision
        const pBin = Math.round(m.power * 20);
        const sBin = Math.round((m.spin || 0) * 6);
        key += aBin + ':' + pBin + ':' + sBin + (m.superArm ? 'S|' : '|');
      }
    }
    return key;
  }

  return { FEATURE_NAMES, syncSlidesFromBodies, strikeAccess, coneCover, shotChance, evaluateBodies, evaluate, features, planBasinKey };
};
