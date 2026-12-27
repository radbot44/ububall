/* Fast personality-weighted baseline heuristic (cpuPlans & legacy). */
'use strict';
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const { P, M, RINK_LEFT, RINK_RIGHT, RINK_TOP, RINK_BOTTOM, RINK_CX, RINK_CY, GOALS, SKATER_CURVE, SPIN_DECAY, contactRadius, skaterDrive, segmentBlocked, copy, teamRange } = K;
  const { matchBallIntercept } = K;
  const { traceIncomingShot } = K;

  // Plans for team 1, which defends the right goal (OWN) and attacks the left one (ATK). Team 0 plays
  // through `legacy`, mirrored onto the world with its ends swapped.
  const OWN = GOALS[1], ATK = GOALS[0];
  function cpuPlans(bodies, random = Math.random, scores = [0, 0]) {
    const tr = teamRange(bodies, 1);
    const ball = bodies[tr.ball];
    const humans = bodies.slice(tr.oppStart, tr.oppStart + tr.oppCount);
    const players = bodies.slice(tr.start, tr.start + tr.count);
    const nPlayers = players.length, nHumans = humans.length;
    const homeScore = scores?.[0] ?? 0, cpuScore = scores?.[1] ?? 0;
    const deficit = Math.max(0, homeScore - cpuScore);
    const matchPt = (homeScore >= 4 && cpuScore >= 4) ? 1 : (homeScore >= 4 || cpuScore >= 4) ? 0.85 : 0;
    const pressure = Math.min(1, Math.max(deficit === 1 ? 0.45 : deficit === 2 ? 0.75 : deficit >= 3 ? 1 : 0, matchPt));

    const traits = new Array(nPlayers);
    for (let i = 0; i < nPlayers; i++) {
      const p = players[i].personality || {};
      const agg = Math.max(0, Math.min(1, (p.aggression ?? 31.5) / 63));
      const cre = Math.max(0, Math.min(1, (p.creativity ?? 31.5) / 63));
      const tmw = Math.max(0, Math.min(1, (p.teamwork ?? 31.5) / 63));
      const clu = Math.max(0, Math.min(1, (p.clutch ?? 31.5) / 63));
      const surge = pressure * (clu - 0.5) * 2;
      traits[i] = { agg, cre, tmw, clu, surge };
    }

    const strikeScore = i => {
      const b = players[i], { agg, surge } = traits[i];
      const d = Math.hypot(b.x - ball.x, b.y - ball.y);
      return -d + (b.x >= ball.x - 10 ? 75 : -45) + (agg - 0.5) * 110 + Math.max(0, surge) * 35 - ((b.stunned || b.carded) ? 10000 : 0);
    };
    const anchorScore = i => {
      const b = players[i], { agg, surge } = traits[i];
      const sKey = b.equippedSuper?.key || b.superKey;
      const dGoal = Math.hypot(b.x - (RINK_RIGHT - 90), b.y - OWN.mid);
      return (1 - agg) * 170 - dGoal * 0.45 - surge * 40 + (sKey === 'stalwart' ? 60 : 0) + (b.slot === 0 ? 8 : 0) - ((b.stunned || b.carded) ? 10000 : 0);
    };

    let strikerIdx = 0, anchorIdx = -1, wingIdx = -1;
    if (nPlayers === 1) {
      const inc = traceIncomingShot(ball, 1);
      const loneB = players[0];
      const defendNow = Boolean(inc && inc.crosses) || (ball.x > RINK_RIGHT - 220 && loneB.x < ball.x - 14);
      strikerIdx = defendNow ? -1 : 0;
      anchorIdx = defendNow ? 0 : -1;
    } else if (nPlayers === 3) {
      const s0 = strikeScore(0), s1 = strikeScore(1), s2 = strikeScore(2);
      strikerIdx = s1 > s0 ? (s2 > s1 ? 2 : 1) : (s2 > s0 ? 2 : 0);
      const r0 = strikerIdx === 0 ? 1 : 0;
      const r1 = strikerIdx === 2 ? 1 : 2;
      anchorIdx = anchorScore(r0) >= anchorScore(r1) ? r0 : r1;
      wingIdx = anchorIdx === r0 ? r1 : r0;
    } else {
      let bestS = -Infinity;
      for (let i = 0; i < nPlayers; i++) {
        const sc = strikeScore(i);
        if (sc > bestS) { bestS = sc; strikerIdx = i; }
      }
      let bestA = -Infinity;
      for (let i = 0; i < nPlayers; i++) {
        if (i === strikerIdx) continue;
        const ac = anchorScore(i);
        if (ac > bestA) { bestA = ac; anchorIdx = i; }
      }
      let bestW = -Infinity;
      for (let i = 0; i < nPlayers; i++) {
        if (i === strikerIdx || i === anchorIdx) continue;
        const wc = strikeScore(i);
        if (wc > bestW) { bestW = wc; wingIdx = i; }
      }
    }
    const wing = wingIdx >= 0 ? players[wingIdx] : null, wTrait = wingIdx >= 0 ? traits[wingIdx] : null;
    // A cooperative wing gives the passer a lateral outlet clear of the central rush.
    const spacing = 90 + ((wTrait?.tmw ?? .5) - .5) * 100;
    const wingOpenY = Math.max(RINK_TOP + 40, Math.min(RINK_BOTTOM - 40, RINK_CY + (ball.y < RINK_CY ? spacing : -spacing)));
    const wingOpenX = wTrait ? Math.max(RINK_LEFT + 140, Math.min(RINK_RIGHT - 180, ball.x + (0.5 - wTrait.agg) * 260 - Math.max(0, wTrait.surge) * 100)) : RINK_CX;

    const out = new Array(nPlayers);
    let supportLane = 0;
    for (let idx = 0; idx < nPlayers; idx++) {
      const b = players[idx];
      if (b.stunned) { out[idx] = { angle: 0, power: 0, spin: 0, superArm: false, guard: false }; continue; }
      const { agg, cre, tmw, surge } = traits[idx];
      const sKey = b.equippedSuper?.key || b.superKey;
      const canSuper = P.superEnabled(sKey) && (b.meter ?? 0) >= P.option('supers.meter.threshold', 100) && !b.stunned;
      const reachR = contactRadius(b);
      const contactDist = reachR + ball.radius - 2;
      const dBall = Math.hypot(b.x - ball.x, b.y - ball.y);

      let tx = b.x, ty = b.y, spin = 0, superArm = false, extraDrive = 0;

      if (idx === strikerIdx) {
        if (b.x < ball.x - 14) {
          if (canSuper && sKey === 'magnet' && dBall < 180) {
            superArm = true;
            tx = RINK_LEFT; ty = ATK.mid + (b.y >= ball.y ? 45 : -45);
            extraDrive = 160;
          } else {
            const sideY = b.y < ball.y ? -48 : 48;
            tx = Math.min(RINK_RIGHT - 50, ball.x + 68);
            ty = Math.max(RINK_TOP + 35, Math.min(RINK_BOTTOM - 35, ball.y + sideY * (1 - Math.abs(b.x - ball.x) / 400)));
            if (cre > 0.3) spin = (sideY < 0 ? 0.55 : -0.55) * cre;
          }
        } else {
          let humanGoalie = humans[0], bestGDist = (humans[0].x - (RINK_LEFT + 60)) ** 2 + (humans[0].y - ATK.mid) ** 2;
          for (let hi = 1; hi < nHumans; hi++) {
            const gd = (humans[hi].x - (RINK_LEFT + 60)) ** 2 + (humans[hi].y - ATK.mid) ** 2;
            if (gd < bestGDist) { bestGDist = gd; humanGoalie = humans[hi]; }
          }
          const cornerY = humanGoalie && humanGoalie.y >= ATK.mid ? ATK.mid - 48 : ATK.mid + 48;
          const baseGoalY = ATK.mid + Math.max(-34, Math.min(34, (ball.y - ATK.mid) * 0.22));
          const goalY = baseGoalY + (cornerY - baseGoalY) * Math.max(0, Math.min(1, surge * 0.75 + cre * 0.25));
          const goalX = RINK_LEFT;

          const shotBlock = segmentBlocked(ball.x, ball.y, goalX, goalY, humans, 24);
          const approachBlock = segmentBlocked(b.x, b.y, ball.x, ball.y, humans, 20);

          let aimBallX = goalX, aimBallY = goalY;
          if (wing && !wing.stunned && !wing.carded && tmw >= 0.58 && (shotBlock || ball.x > RINK_RIGHT - 300) && wing.x < ball.x + 40) {
            // Lead a receiver opening out into space, without passing across the entire rink.
            const lead = Math.min(.65, 150 / (Math.hypot(wingOpenX - wing.x, wingOpenY - wing.y) || 1));
            aimBallX = wing.x + (wingOpenX - wing.x) * lead;
            aimBallY = wing.y + (wingOpenY - wing.y) * lead;
          } else if (cre >= 0.55 && shotBlock && !(canSuper && (sKey === 'cannonball' || sKey === 'shockwave'))) {
            if (cre >= 0.72 && Math.abs(ball.y - RINK_CY) > 45) {
              aimBallX = (ball.x + goalX) * 0.5;
              aimBallY = ball.y < RINK_CY ? RINK_TOP + 18 : RINK_BOTTOM - 18;
            } else {
              spin = shotBlock.side * Math.min(1, 0.45 + cre * 0.55);
            }
          }
          if (spin === 0 && cre > 0.35) {
            spin = Math.max(-1, Math.min(1, ((b.y - ball.y) / 180) * cre * 0.75));
          }

          let sBallX = ball.x, sBallY = ball.y;
          const rawBallSpd = Math.hypot(ball.vx || 0, ball.vy || 0);
          if (!ball.stickOffset && rawBallSpd > 25) {
            const leadPt = matchBallIntercept(b, ball, contactDist, 900, null, spin, aimBallX, aimBallY);
            if (leadPt) { sBallX = leadPt.x; sBallY = leadPt.y; }
          }
          const bdx = aimBallX - sBallX, bdy = aimBallY - sBallY, bd = Math.hypot(bdx, bdy) || 1;
          const jitterScale = Math.max(0.15, 1 - Math.max(0, -surge) * 0.75);
          const jitter = (random() - 0.5) * 10 * jitterScale;
          tx = sBallX - (bdx / bd) * contactDist;
          ty = sBallY - (bdy / bd) * contactDist + jitter;
          const isDirectGoalShot = aimBallX === goalX;
          extraDrive = isDirectGoalShot
            ? (480 + agg * 400 + Math.max(0, surge) * 380)
            : (240 + agg * 60 + surge * 75);

          if (canSuper) {
            if (sKey === 'cannonball' && dBall < 340) superArm = true;
            else if (sKey === 'sticky' && dBall < 300) superArm = true;
            else if (sKey === 'ghost' && (approachBlock || dBall < 280)) superArm = true;
            else if (sKey === 'magnet' && dBall < 230) superArm = true;
            else if (sKey === 'shockwave' && dBall < 260 && (shotBlock || approachBlock)) superArm = true;
            else if (sKey === 'knockout' && approachBlock && dBall < 280) superArm = true;
            else if (sKey === 'colossus' && dBall < 220 && (agg > 0.55 || surge > 0.3)) superArm = true;
          }
        }
      } else if (idx === anchorIdx) {
        const baseX = Math.max(RINK_RIGHT - 180, Math.min(RINK_RIGHT - 65, RINK_RIGHT - 75 - agg * 85 - Math.max(0, surge) * 80 + Math.max(0, -surge) * 18));
        const anchorDist = RINK_RIGHT - baseX;
        const spanX = Math.max(anchorDist, Math.abs(RINK_RIGHT - ball.x));
        const tLine = Math.min(0.75, (anchorDist / spanX) * 1.1);
        const anchorY = Math.max(OWN.mid - 40, Math.min(OWN.mid + 40, OWN.mid + (ball.y - OWN.mid) * tLine));

        let minOppBallT = Infinity;
        for (let hi = 0; hi < nHumans; hi++) {
          const hb = humans[hi];
          if (hb.carded || hb.stunned) continue;
          const hd = Math.max(0, Math.hypot(hb.x - ball.x, hb.y - ball.y) - contactRadius(hb) - (ball.radius || 18));
          const ht = hd / Math.max(200, P.launchSpeed(hb));
          if (ht < minOppBallT) minOppBallT = ht;
        }
        const ownAnchorT = Math.max(0, dBall - reachR - (ball.radius || 18)) / Math.max(200, P.launchSpeed(b));

        const inc = traceIncomingShot(ball, 1);
        if (inc && inc.crosses) {
          tx = RINK_RIGHT - 32;
          ty = Math.max(OWN.top + 20, Math.min(OWN.bottom - 20, inc.y));
          const incDist = Math.hypot(tx - b.x, ty - b.y);
          extraDrive = incDist > 42 ? 130 : 0;
        } else if (ball.x > RINK_RIGHT - 200 && b.x >= ball.x - 8 && dBall < 165 && ownAnchorT + 0.07 < minOppBallT && (agg > 0.25 || ball.x > RINK_RIGHT - 120)) {
          const clearY = ball.y < RINK_CY ? RINK_TOP + 80 : RINK_BOTTOM - 80;
          const bdx = RINK_LEFT + 140 - ball.x, bdy = clearY - ball.y, bd = Math.hypot(bdx, bdy) || 1;
          tx = ball.x - (bdx / bd) * contactDist;
          ty = ball.y - (bdy / bd) * contactDist;
          extraDrive = 190;
        } else if (b.guarding && b.x >= RINK_RIGHT - 170 && Math.abs(b.y - anchorY) < 28) {
          tx = b.x; ty = b.y;
        } else {
          tx = baseX; ty = anchorY;
        }

        if (canSuper) {
          const inCrease = b.x >= RINK_RIGHT - 170 && b.y >= OWN.mid - OWN.crease && b.y <= OWN.mid + OWN.crease;
          const threat = ball.x > RINK_CX - 40 || pressure >= 0.45;
          if (sKey === 'stalwart' && inCrease && threat && Math.hypot(tx - b.x, ty - b.y) < 45) superArm = true;
          else if (sKey === 'colossus' && (inCrease || ball.x > RINK_CX + 60)) superArm = true;
          else if ((sKey === 'shockwave' || sKey === 'sticky') && ball.x > RINK_CX + 180 && dBall < 220) superArm = true;
          else if (sKey === 'magnet' && ball.x > RINK_CX + 150 && dBall < 190) superArm = true;
        }
      } else {
        const lane = supportLane++;
        let nearestThreat = humans[0], bestTDist = (humans[0].x - ball.x) ** 2 + (humans[0].y - ball.y) ** 2;
        for (let hi = 1; hi < nHumans; hi++) {
          const td = (humans[hi].x - ball.x) ** 2 + (humans[hi].y - ball.y) ** 2;
          if (td < bestTDist) { bestTDist = td; nearestThreat = humans[hi]; }
        }
        const dThreat = nearestThreat ? Math.hypot(b.x - nearestThreat.x, b.y - nearestThreat.y) : 999;

        if (lane === 0 && nearestThreat && (agg > tmw + 0.18 || (canSuper && (sKey === 'knockout' || sKey === 'shockwave'))) && dThreat < 280 && nearestThreat.x > RINK_LEFT + 220) {
          tx = nearestThreat.x; ty = nearestThreat.y;
          extraDrive = 150 + agg * 70;
          if (canSuper && (sKey === 'knockout' || sKey === 'shockwave' || sKey === 'colossus')) superArm = true;
        } else if (lane === 0) {
          tx = wingOpenX; ty = wingOpenY;
          // Press harder when chasing the game, but keep a low-clutch wing
          // available for a short outlet instead of sending everyone forward.
          extraDrive = 70 * agg + 85 * Math.max(0, surge);
          if (cre > 0.5) spin = (ty < RINK_CY ? 0.45 : -0.45) * cre;
          if (canSuper) {
            if (sKey === 'magnet' && dBall < 190) superArm = true;
            else if (sKey === 'ghost' && segmentBlocked(b.x, b.y, tx, ty, humans, 18)) superArm = true;
            else if (sKey === 'colossus' && (dBall < 220 || surge > 0.4)) superArm = true;
          }
        } else {
          // Spread extra support skaters across attacking, midfield and weak-side defensive lanes.
          const totalExtra = Math.max(1, nPlayers - 3);
          const frac = totalExtra === 1 ? 0.5 : (lane - 1) / (totalExtra - 1);
          const laneSign = lane % 2 === 1 ? -1 : 1;
          const hh = (RINK_BOTTOM - RINK_TOP) * 0.5;
          const depth = lane % 3 === 1 ? -120 : (lane % 3 === 2 ? 95 : 190);
          tx = Math.max(RINK_LEFT + 110, Math.min(RINK_RIGHT - 135, ball.x + depth + (0.5 - frac) * 80));
          ty = Math.max(RINK_TOP + 55, Math.min(RINK_BOTTOM - 55, RINK_CY + laneSign * (0.28 + 0.42 * frac) * hh));
          if (canSuper && sKey === 'magnet' && dBall < 190) superArm = true;
        }
      }

      const dx = tx - b.x, dy = ty - b.y, distance = Math.hypot(dx, dy);
      const { maxV, effFriction } = skaterDrive(b, superArm ? sKey : null, spin);
      let angle = Math.atan2(dy, dx);
      const stopThresh = idx === anchorIdx && extraDrive === 0 ? 18 : 10;
      const power = distance < stopThresh ? 0 : Math.min(1, Math.sqrt(2 * effFriction * Math.max(0, distance + extraDrive)) / maxV);

      if (Math.abs(spin) > 0.01 && power > 0.05) {
        const omega0 = spin * (b.maxSpin || P.BASE_MAX_SPIN || 20);
        const curveF = b.curveFactor ?? SKATER_CURVE;
        const v0 = Math.max(60, power * maxV);
        const estT = Math.min(1.2, distance / (v0 * 0.72));
        const avgOmega = Math.sign(omega0) * Math.max(0, Math.abs(omega0) - SPIN_DECAY / 2 * estT);
        angle -= avgOmega * curveF * estT * 0.5;
      }

      if (!power) out[idx] = { angle: 0, power: 0, spin: 0, superArm: Boolean(superArm), guard: P.option('mechanics.guard.enabled', true) };
      else out[idx] = { angle, power, spin: Math.max(-1, Math.min(1, spin)), superArm: Boolean(superArm), guard: false };
    }
    return out;
  }

  function legacy(state, team, random = () => .5) {
    const classic = state.rules ? !M.supersOn(state.rules) : false;
    const src = state.bodies, tr = teamRange(src, team);
    let bodies;
    if (team === 0) {
      bodies = new Array(tr.ball + 1);
      // Place team 1 (opponent) at 0..oppCount-1 as team 0, and team 0 (us) at oppCount..skaters-1 as team 1.
      for (let i = 0; i < tr.oppCount; i++) {
        const s = src[tr.oppStart + i];
        const copyB = {
          ...s,
          x: RINK_LEFT + RINK_RIGHT - s.x,
          vx: -s.vx,
          omega: -s.omega,
          launchSpin: s.launchSpin ? -s.launchSpin : s.launchSpin,
          team: 0,
          meter: classic ? 0 : s.meter,
          equippedSuper: classic ? null : s.equippedSuper
        };
        if (classic && 'superKey' in copyB) copyB.superKey = null;
        if (copyB.stickOffset) copyB.stickOffset = { x: -copyB.stickOffset.x, y: copyB.stickOffset.y };
        bodies[i] = copyB;
      }
      for (let i = 0; i < tr.count; i++) {
        const s = src[tr.start + i];
        const copyB = {
          ...s,
          x: RINK_LEFT + RINK_RIGHT - s.x,
          vx: -s.vx,
          omega: -s.omega,
          launchSpin: s.launchSpin ? -s.launchSpin : s.launchSpin,
          team: 1,
          meter: classic ? 0 : s.meter,
          equippedSuper: classic ? null : s.equippedSuper
        };
        if (classic && 'superKey' in copyB) copyB.superKey = null;
        if (copyB.stickOffset) copyB.stickOffset = { x: -copyB.stickOffset.x, y: copyB.stickOffset.y };
        bodies[tr.oppCount + i] = copyB;
      }
      const sb = src[tr.ball];
      bodies[tr.ball] = {
        ...sb,
        x: RINK_LEFT + RINK_RIGHT - sb.x,
        vx: -sb.vx,
        omega: -sb.omega,
        stickOffset: sb.stickOffset ? { x: -sb.stickOffset.x, y: sb.stickOffset.y } : sb.stickOffset
      };
    } else if (classic) {
      bodies = new Array(tr.ball + 1);
      for (let i = 0; i < tr.skaters; i++) {
        const s = src[i];
        const copyB = { ...s, meter: 0, equippedSuper: null };
        if ('superKey' in copyB) copyB.superKey = null;
        bodies[i] = copyB;
      }
      bodies[tr.ball] = src[tr.ball];
    } else {
      bodies = src;
    }
    const sc = team ? state.scores : [state.scores[1], state.scores[0]];
    // Team 0 plans as team 1 on the mirrored world, where its own goal is on the right.
    const rawPlans = (team ? cpuPlans : K.mirror().cpuPlans)(bodies, random, sc);
    const out = new Array(tr.count);
    for (let i = 0; i < tr.count; i++) {
      const p = rawPlans[i];
      out[i] = {
        angle: team ? p.angle : Math.PI - p.angle,
        power: p.power,
        spin: (p.spin || 0) * (team ? 1 : -1),
        superArm: Boolean(p.superArm),
        guard: Boolean(p.guard)
      };
    }
    return out;
  }

  // Integrates curved skater deceleration trajectory over `arcDist` in 8 quadrature substeps
  // so high-Curve / high-Spin launches compensate both chord angle deflection and arc-to-chord shortening.

  return { cpuPlans, legacy };
};
