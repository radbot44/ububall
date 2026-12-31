/* Opponent response portfolio generation and online tendency learning. */
'use strict';
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const { P, M, HOLD, GUARD, RINK_LEFT, RINK_RIGHT, RINK_TOP, RINK_BOTTOM, RINK_CX, RINK_CY, GOALS, SHOT_DRIVE, behindBall, getIntent, teamRange, roles
  } = K;
  const { aim, strike, goalStrike } = K;
  const { shotConePoint, bestBankTargetY, assessOpponentThreat, scanGoalAperture, stickyCarryMove } = K;
  const { legacy } = K;
  const { jointTeamPlays } = K;
  const { planBasinKey } = K;

  function cleanOppShot(body, ball, goalX, targetY, superKey, spin, drive = SHOT_DRIVE, bankSide = 0) {
    const gs = goalStrike(body, ball, goalX, targetY, superKey, spin, drive, bankSide);
    if (gs.valid) {
      return { angle: gs.angle, power: gs.power, spin: gs.spin, superArm: gs.superArm, guard: false };
    }
    const fb = strike(body, ball, goalX, targetY, superKey, spin, drive);
    if (drive >= 2000) fb.power = 1;
    if (superKey) fb.superArm = true;
    return fb;
  }

  function buildOpponentResponses(state, team, classic, count) {
    const tr = teamRange(state.bodies, team);
    const oppTeam = 1 - team, oppStart = tr.oppStart, oppCount = tr.oppCount, ownStart = tr.start, ownCount = tr.count;
    const ball = state.bodies[tr.ball];
    const opponent = legacy(state, oppTeam);
    let directDrive = false;
    const oppGoal = team ? RINK_RIGHT : RINK_LEFT;
    // A stationary ball lined up for a point-blank drive can blow through
    // a keeper. Include that threat even if the usual shooter aims wide.
    if (!classic && !ball.stickOffset && !ball.vx && !ball.vy) {
      for (let i = 0; i < oppCount; i++) {
        const shooter = state.bodies[oppStart + i];
        if (shooter.carded || shooter.stunned || !K.isPointBlank(shooter, ball)) continue;
        const dx = ball.x - shooter.x, dy = ball.y - shooter.y;
        if (dx * (oppGoal - ball.x) <= 0) continue;
        const lineY = ball.y + (oppGoal - ball.x) * dy / dx;
        if (lineY < GOALS[team].top + ball.radius || lineY > GOALS[team].bottom - ball.radius) continue;
        opponent[i] = { ...HOLD, angle: Math.atan2(dy, dx), power: 1 };
        directDrive = true;
        break;
      }
    }
    // A stationary ball in shooting range with a screened net and an available
    // wing makes a coordinated check credible. Preserve the point-blank read.
    let screen = null;
    // With two replies and supers available, retain the existing armed-shot
    // prediction. Without supers, contrast the coordinated rush with Guard.
    if ((count !== 2 || classic) && oppCount === 3 && !directDrive && !ball.vx && !ball.vy && !ball.stickOffset &&
        Math.abs(ball.x - oppGoal) < 520 && P.option('mechanics.checks.enabled', true)) {
      screen = jointTeamPlays(state, oppTeam, opponent, roles(state, oppTeam), true)[0];
    }
    if (count <= 1) return [screen || opponent];

    const oppOwnGoal = team ? RINK_LEFT : RINK_RIGHT;
    // The goal the opponent shoots at (ours) and the one it defends.
    const TG = GOALS[team], OOG = GOALS[oppTeam];
    const ownBodies = state.bodies.slice(ownStart, ownStart + ownCount);
    const ownJobs = roles(state, team);
    const ownDefIdx = ownJobs.indexOf('defend');
    const ownGoalie = ownBodies[ownDefIdx >= 0 ? ownDefIdx : 0];
    const oppAp = scanGoalAperture(ball, oppGoal, ownBodies);
    const threatInfo = assessOpponentThreat(state, team, classic);
    const bankInfo = threatInfo.shotDanger ? bestBankTargetY(ball, oppGoal, ownGoalie.y, ownBodies) : null;

    const guardOpponents = Array.from({ length: oppCount }, (_, k) => (state.bodies[oppStart + k].stunned ? HOLD : GUARD));
    if (count === 2) {
      if (screen) return [screen, guardOpponents];
      if (threatInfo.shotDanger && threatInfo.oppStrikerIdx >= 0 && !threatInfo.incoming) {
        const si = threatInfo.oppStrikerIdx;
        const sb = state.bodies[oppStart + si];
        const sSup = !classic && M.superAvailable(P, sb) && sb.equippedSuper ? sb.equippedSuper.key?.toLowerCase() : null;
        const armS = (sSup === 'cannonball' || sSup === 'sticky' || sSup === 'ghost') ? sSup : null;
        let shotMv;
        if (!oppAp.open && bankInfo && bankInfo.clear && (!armS || armS === 'cannonball')) {
          shotMv = cleanOppShot(sb, ball, oppGoal, bankInfo.goalY, armS, 0, SHOT_DRIVE, bankInfo.wallSide);
        } else {
          const targetY = (sSup === 'cannonball' && oppAp.y === TG.mid) ? (ownGoalie.y >= TG.mid ? TG.mid - 30 : TG.mid + 30) : oppAp.y;
          const spinS = !oppAp.open && oppAp.blocker ? oppAp.blocker.side * 0.85 : 0;
          shotMv = cleanOppShot(sb, ball, oppGoal, targetY, armS, spinS, SHOT_DRIVE, 0);
        }
        const activeThreat2 = guardOpponents.slice();
        activeThreat2[si] = shotMv;
        return [opponent, activeThreat2];
      }
      return [opponent, guardOpponents];
    }

    const guardOrBank = guardOpponents.slice();
    if (threatInfo.shotDanger && threatInfo.oppStrikerIdx >= 0 && !threatInfo.incoming &&
        threatInfo.distToOwnGoal < 580 && (threatInfo.oppFirstToBall || threatInfo.distToOwnGoal < 440)) {
      const si = threatInfo.oppStrikerIdx;
      const sb = state.bodies[oppStart + si];
      const sSup = !classic && M.superAvailable(P, sb) && sb.equippedSuper ? sb.equippedSuper.key?.toLowerCase() : null;
      const armS = (sSup === 'cannonball' || sSup === 'ghost') ? sSup : null;
      let altShot;
      if (bankInfo && (!oppAp.open || (bankInfo.clear && Math.abs(ball.y - TG.mid) > 48))) {
        altShot = cleanOppShot(sb, ball, oppGoal, bankInfo.goalY, armS, 0, SHOT_DRIVE, bankInfo.wallSide);
      } else {
        const oppAltY = oppAp.y !== TG.mid ? TG.mid : (ownGoalie.y >= TG.mid ? TG.top + 26 : TG.bottom - 26);
        altShot = cleanOppShot(sb, ball, oppGoal, oppAltY, armS, 0, SHOT_DRIVE, 0);
      }
      guardOrBank[si] = altShot;
    }

    const oppCone = shotConePoint(ball.x, ball.y, oppTeam, 88);
    const oppJobs = roles(state, oppTeam);
    let primaryOwn = ownBodies[0], bestOD = Infinity;
    for (let i = 0; i < ownCount; i++) {
      const ob = ownBodies[i];
      if (!ob.carded && !ob.stunned) {
        const d = Math.hypot(ob.x - ball.x, ob.y - ball.y) - (ob.holding ? 300 : 0);
        if (d < bestOD) { bestOD = d; primaryOwn = ob; }
      }
    }
    const blitz = screen || new Array(oppCount);
    for (let k = 0; !screen && k < oppCount; k++) {
      const b = state.bodies[oppStart + k];
      if (b.stunned) { blitz[k] = HOLD; continue; }
      const oppSup = !classic && M.superAvailable(P, b) && b.equippedSuper ? b.equippedSuper.key?.toLowerCase() : null;
      if (oppJobs[k] === 'defend') {
        const armD = (oppSup === 'stalwart' || oppSup === 'colossus') ? oppSup : null;
        const mv = aim(b, oppCone.x, oppCone.y, 0, armD, 0);
        if (armD) mv.superArm = true;
        blitz[k] = mv;
      } else if ((oppJobs[k] === 'attack' || k === threatInfo.oppStrikerIdx) && behindBall(b, ball, oppTeam)) {
        const armA = (oppSup === 'cannonball' || oppSup === 'sticky' || oppSup === 'ghost' || oppSup === 'magnet') ? oppSup : null;
        const spinB = oppAp.blocker ? oppAp.blocker.side * 0.7 : 0;
        if (threatInfo.shotDanger) {
          blitz[k] = cleanOppShot(b, ball, oppGoal, oppAp.y, armA, spinB, SHOT_DRIVE, 0);
        } else {
          const mv = strike(b, ball, oppGoal, oppAp.y, armA, spinB);
          if (armA) mv.superArm = true;
          blitz[k] = mv;
        }
      } else {
        const armK = (oppSup === 'knockout' || oppSup === 'shockwave' || oppSup === 'colossus') ? oppSup : null;
        const mv = aim(b, primaryOwn.x + (primaryOwn.vx || 0) * 0.14, primaryOwn.y + (primaryOwn.vy || 0) * 0.14, 225, armK, 0);
        if (armK) mv.superArm = true;
        blitz[k] = mv;
      }
    }
    if (count === 3) return [opponent, guardOrBank, blitz];

    const oppCoverX = oppOwnGoal + (oppTeam ? -88 : 88);
    let attack = null;
    if (threatInfo.shotDanger && threatInfo.oppStrikerIdx >= 0 && threatInfo.oppReceiverIdx >= 0 && threatInfo.distToOwnGoal < 480) {
      const oppJoints = jointTeamPlays(state, oppTeam, opponent, oppJobs);
      const snapPlay = oppJoints.find(jp => getIntent(jp[threatInfo.oppStrikerIdx]) === 'pass' && getIntent(jp[threatInfo.oppReceiverIdx]) === 'shoot');
      if (snapPlay) attack = snapPlay;
    }
    if (!attack) {
      attack = new Array(oppCount);
      for (let k = 0; k < oppCount; k++) {
        const b = state.bodies[oppStart + k];
        if (b.stunned) {
          attack[k] = HOLD;
        } else {
          const oppSuper = !classic && M.superAvailable(P, b) && b.equippedSuper ? b.equippedSuper.key?.toLowerCase() : null;
          const armAtk = oppSuper === 'cannonball' || oppSuper === 'colossus' || oppSuper === 'sticky' || oppSuper === 'ghost' || oppSuper === 'magnet';
          if (b.holding) {
            attack[k] = stickyCarryMove(b, ball, oppGoal, threatInfo.shotDanger ? oppAp.y : TG.mid, null, 0);
          } else if (behindBall(b, ball, oppTeam) && !(oppJobs[k] === 'defend' && oppCount > 1 && Math.abs(b.x - oppOwnGoal) < 165)) {
            if (threatInfo.shotDanger && k === threatInfo.oppStrikerIdx) {
              const altY = oppSuper === 'cannonball'
                ? (ownGoalie.y >= TG.mid ? TG.mid - 30 : TG.mid + 30)
                : (ownGoalie.y >= TG.mid ? TG.top + 26 : TG.bottom - 26);
              const curveSpin = armAtk ? 0 : ((altY < TG.mid ? 0.92 : -0.92) * (oppTeam ? -1 : 1));
              attack[k] = cleanOppShot(b, ball, oppGoal, altY, armAtk ? oppSuper : null, curveSpin, SHOT_DRIVE, 0);
            } else {
              const mv = strike(b, ball, oppGoal, TG.mid, armAtk ? oppSuper : null, 0);
              if (threatInfo.shotDanger) mv.power = 1;
              if (armAtk) mv.superArm = true;
              attack[k] = mv;
            }
          } else {
            const armDef = oppSuper === 'stalwart' || oppSuper === 'colossus' || oppSuper === 'shockwave';
            const mv = aim(b, oppCoverX, OOG.mid, 0, armDef ? oppSuper : null, 0);
            if (armDef) mv.superArm = true;
            attack[k] = mv;
          }
        }
      }
    }
    if (count === 4) return [opponent, guardOrBank, blitz, attack];

    const bSide = ball.y < RINK_CY ? -1 : 1;
    const bTargetY = bSide < 0 ? TG.mid + 22 : TG.mid - 22;
    const bankResp = attack.map((mv, k) => {
      const b = state.bodies[oppStart + k];
      if (!b.stunned && oppJobs[k] === 'attack' && behindBall(b, ball, oppTeam)) {
        return cleanOppShot(b, ball, oppGoal, bTargetY, null, 0, SHOT_DRIVE, bSide);
      }
      return mv;
    });
    return [opponent, guardOrBank, blitz, attack, bankResp];
  }

  function sanitizePredictedMove(body, mv, classic) {
    if (!body || body.stunned || body.carded) return HOLD;
    if (!mv) return HOLD;
    const guard = P.option('mechanics.guard.enabled', true) && Boolean(mv.guard);
    const power = guard ? 0 : Math.max(0, Math.min(1, Number(mv.power) || 0));
    const hasSuper = !classic && M.superAvailable(P, body);
    return {
      angle: Number.isFinite(mv.angle) ? mv.angle : 0,
      power,
      spin: power > 0 ? Math.max(-1, Math.min(1, Number(mv.spin) || 0)) : 0,
      superArm: Boolean(mv.superArm && hasSuper),
      guard
    };
  }

  // In Pulse a familiar position can be a very different race. Convert relative
  // velocity into separation over a short lead. Older histories only have x/y.
  function historyGap(previous, current, lead) {
    const distance = Math.hypot(previous.x - current.x, previous.y - current.y);
    if (!lead) return distance;
    const dvx = previous.vx - current.vx, dvy = previous.vy - current.vy;
    return Number.isFinite(dvx) && Number.isFinite(dvy) ? distance + lead * Math.hypot(dvx, dvy) : distance;
  }

  function learnedOpponentResponses(state, team, classic, history, maxLearned = 2, testSolo = null) {
    if (!Array.isArray(history) || history.length === 0 || maxLearned <= 0) return [];
    const tr = teamRange(state.bodies, team);
    const oppTeam = 1 - team, oppStart = tr.oppStart, oppCount = tr.oppCount, ownStart = tr.start, ownCount = tr.count;
    const ball = state.bodies[tr.ball];
    const isKickoff = (state.roundTurns || 0) === 0;
    const lead = !isKickoff && state.rules?.settings?.turn && M.timedTurns(state.rules)
      ? Math.min(0.18, M.turnTicks(state.rules) * P.DT) : 0;
    const out = [];

    const patternMap = new Map();
    const maxScan = Math.min(history.length, 32);
    let matchOrdinal = 0;
    for (let age = 0; age < maxScan; age++) {
      const h = history[history.length - 1 - age];
      if (!h || !Array.isArray(h.bodies) || h.bodies.length !== state.bodies.length || !Array.isArray(h.plans) || h.plans.length !== tr.skaters) continue;
      if (isKickoff) {
        if (h.roundTurns !== undefined && h.roundTurns !== 0) continue;
      } else if (h.roundTurns === 0) {
        continue;
      }
      const hb = h.bodies[tr.ball];
      const ballDist = historyGap(hb, ball, lead);
      let skaterDist = 0;
      for (let k = 0; k < oppCount; k++) {
        const ho = h.bodies[oppStart + k], co = state.bodies[oppStart + k];
        skaterDist += historyGap(ho, co, lead);
      }
      skaterDist /= oppCount;
      const totalDist = ballDist + skaterDist;
      const thresh = isKickoff ? 35 : 85;
      if (totalDist <= thresh) {
        const moves = Array.from({ length: oppCount }, (_, k) => sanitizePredictedMove(state.bodies[oppStart + k], h.plans[oppStart + k], classic));
        const bKey = planBasinKey(moves);
        const proxWeight = 1 - totalDist / (thresh * 2);
        const recWeight = (0.86 ** matchOrdinal) * proxWeight;
        matchOrdinal++;
        const prev = patternMap.get(bKey);
        if (prev) {
          prev.weight += recWeight + 0.35;
          prev.count++;
        } else {
          patternMap.set(bKey, { moves, weight: recWeight, count: 1, minAge: age });
        }
      }
    }
    if (patternMap.size > 0) {
      const patterns = Array.from(patternMap.values()).sort((a, b) => {
        if (Math.abs(b.weight - a.weight) > 0.14) return b.weight - a.weight;
        return a.minAge - b.minAge;
      });
      const take = Math.min(maxLearned, patterns.length);
      for (let p = 0; p < take; p++) out.push(patterns[p].moves);
      if (out.length >= maxLearned) return out;
    }

    let moveW = 0, anchorTotalW = 0, anchorGuardW = 0, anchorCoastW = 0;
    let openW = 0, soloW = 0, soloTurns = 0;
    let launchW = 0, checkW = 0, spinAbsSum = 0;
    let superAvailW = 0, superArmW = 0;
    let topCornerW = 0, botCornerW = 0, midGoalW = 0, bankTopW = 0, bankBotW = 0, passW = 0, shotSampleW = 0;
    let validTurns = 0;
    const oppOwnGoal = oppTeam ? RINK_RIGHT : RINK_LEFT;
    const oppAtkGoal = oppTeam ? RINK_LEFT : RINK_RIGHT;
    const OOG = GOALS[oppTeam], OAG = GOALS[1 - oppTeam];
    const habitScan = Math.min(history.length, 16);
    const threshold = P.option('supers.meter.threshold', 100);
    for (let age = 0; age < habitScan; age++) {
      const h = history[history.length - 1 - age];
      if (!h || !Array.isArray(h.bodies) || h.bodies.length !== state.bodies.length || !Array.isArray(h.plans) || h.plans.length !== tr.skaters) continue;
      validTurns++;
      const w = 0.85 ** age;
      const hb = h.bodies[tr.ball];
      const hbx = hb.x ?? RINK_CX, hby = hb.y ?? RINK_CY;
      let anchorK = 0, bestAnchorD = Infinity, launches = 0, coasts = 0;
      for (let k = 0; k < oppCount; k++) {
        const ob = h.bodies[oppStart + k];
        const d = Math.hypot((ob.x ?? RINK_CX) - oppOwnGoal, (ob.y ?? RINK_CY) - OOG.mid);
        if (d < bestAnchorD) { bestAnchorD = d; anchorK = k; }
      }
      for (let k = 0; k < oppCount; k++) {
        const ob = h.bodies[oppStart + k], mv = h.plans[oppStart + k];
        if (!mv || ob.stunned || ob.carded) continue;
        const obx = ob.x ?? RINK_CX, oby = ob.y ?? RINK_CY;
        moveW += w;
        const isPassive = mv.guard || !mv.power;
        if (!isPassive) launches++;
        else if (!mv.guard) coasts++;
        if (k === anchorK) {
          anchorTotalW += w;
          if (mv.guard) anchorGuardW += w;
          else if (isPassive) anchorCoastW += w;
        }
        if (!classic && (ob.meter ?? 0) >= threshold) {
          superAvailW += w;
          if (mv.superArm) superArmW += w;
        }
        if (!isPassive) {
          launchW += w;
          spinAbsSum += Math.abs(mv.spin || 0) * w;
          const toBallAng = Math.atan2(hby - oby, hbx - obx);
          const ballAngDiff = Math.abs(Math.atan2(Math.sin(mv.angle - toBallAng), Math.cos(mv.angle - toBallAng)));
          const dToBall = Math.hypot(hbx - obx, hby - oby);
          const oppBehind = oppTeam === 0 ? obx <= hbx + 15 : obx >= hbx - 15;

          const uxL = Math.cos(mv.angle), uyL = Math.sin(mv.angle);
          const dxB = hbx - obx, dyB = hby - oby;
          const tProj = dxB * uxL + dyB * uyL;
          const perp = dxB * uyL - dyB * uxL;
          const hitsBall = tProj > 0 && dToBall < 440 && Math.abs(perp) < 46 && mv.power > 0.18;
          if (!hitsBall && ballAngDiff > 0.42) {
            for (let ek = 0; ek < ownCount; ek++) {
              const eb = h.bodies[ownStart + ek];
              const toEnemyAng = Math.atan2((eb.y ?? RINK_CY) - oby, (eb.x ?? RINK_CX) - obx);
              const eDiff = Math.abs(Math.atan2(Math.sin(mv.angle - toEnemyAng), Math.cos(mv.angle - toEnemyAng)));
              if (eDiff < 0.36) { checkW += w; break; }
            }
          } else if (hitsBall && oppBehind) {
            const contactR = 44;
            const tImp = Math.max(0, tProj - Math.sqrt(Math.max(0, contactR * contactR - perp * perp)));
            const impX = obx + uxL * tImp, impY = oby + uyL * tImp;
            const puckAng = Math.atan2(hby - impY, hbx - impX) - (mv.spin || 0) * 0.16;
            let matchedPass = false;
            for (let tk = 0; tk < oppCount; tk++) {
              if (tk === k) continue;
              const mate = h.bodies[oppStart + tk];
              if (mate.stunned || mate.carded) continue;
              const mx = mate.x ?? RINK_CX, my = mate.y ?? RINK_CY;
              const dMate = Math.hypot(mx - hbx, my - hby);
              if (dMate > 90 && Math.abs(my - hby) > 55) {
                const toMateAng = Math.atan2(my - hby, mx - hbx);
                const mDiff = Math.abs(Math.atan2(Math.sin(puckAng - toMateAng), Math.cos(puckAng - toMateAng)));
                const goalAng = Math.atan2(OAG.mid - hby, oppAtkGoal - hbx);
                const gDiff = Math.abs(Math.atan2(Math.sin(puckAng - goalAng), Math.cos(puckAng - goalAng)));
                if (mDiff < 0.32 && gDiff > 0.30) { matchedPass = true; break; }
              }
            }
            if (matchedPass) {
              passW += w;
            } else {
              const dxG = oppAtkGoal - hbx;
              const cosP = Math.cos(puckAng);
              if (dxG * cosP > 35 && Math.abs(cosP) > 0.15) {
                const projY = hby + (Math.sin(puckAng) / cosP) * dxG;
                if (projY < RINK_TOP + 10) { bankTopW += w; shotSampleW += w; }
                else if (projY > RINK_BOTTOM - 10) { bankBotW += w; shotSampleW += w; }
                else if (projY >= OAG.top - 45 && projY <= OAG.bottom + 45) {
                  shotSampleW += w;
                  if (projY < OAG.mid - 16) topCornerW += w;
                  else if (projY > OAG.mid + 16) botCornerW += w;
                  else midGoalW += w;
                }
              }
            }
          }
        }
      }
      // A forced hold (card/stun) is not evidence that the other skaters
      // deliberately coast while one teammate plays the ball.
      if (!isKickoff && h.roundTurns > 0 && oppCount > 1) {
        openW += w;
        if (launches === 1 && coasts === oppCount - 1) {
          soloW += w;
          soloTurns++;
        }
      }
    }
    if (validTurns < 2 || moveW <= 0) return out;

    const checkRate = launchW > 0 ? checkW / launchW : 0;
    const superEagerness = superAvailW > 0 ? superArmW / superAvailW : 0.5;
    const avgAbsSpin = launchW > 0 ? spinAbsSum / launchW : 0;
    const totalOffW = shotSampleW + passW;
    const bankW = bankTopW + bankBotW;

    // For repeated solo play, let the carrier or closest available skater
    // take a fresh shot while the others keep their momentum.
    if (lead && soloTurns >= 2 && soloW >= openW * 0.5) {
      let slot = -1, nearest = Infinity;
      for (let k = 0; k < oppCount; k++) {
        const b = state.bodies[oppStart + k];
        if (b.carded || b.stunned) continue;
        const d = b.holding ? -1 : Math.hypot(b.x - ball.x, b.y - ball.y);
        if (d < nearest) { slot = k; nearest = d; }
      }
      if (slot >= 0) {
        const b = state.bodies[oppStart + slot];
        const y = scanGoalAperture(ball, oppAtkGoal, state.bodies.slice(ownStart, ownStart + ownCount)).y;
        const solo = new Array(oppCount).fill(HOLD);
        solo[slot] = b.holding ? stickyCarryMove(b, ball, oppAtkGoal, y) : cleanOppShot(b, ball, oppAtkGoal, y, null, 0);
        if (!testSolo || testSolo(solo)) {
          out.push(solo);
          if (out.length >= maxLearned) return out;
        }
      }
    }

    const base = legacy(state, oppTeam);
    const oppJobs = roles(state, oppTeam);
    const atkK = oppJobs.indexOf('attack');
    const supK = oppJobs.indexOf('support');
    const defK = oppJobs.indexOf('defend');

    const atkB = atkK >= 0 ? state.bodies[oppStart + atkK] : null;
    if (atkB && !atkB.stunned && !atkB.holding && behindBall(atkB, ball, oppTeam) && totalOffW >= 0.75) {
      const aKey = !classic && M.superAvailable(P, atkB) && superEagerness >= 0.4 ? atkB.equippedSuper?.key?.toLowerCase() : null;
      const armAtk = (aKey === 'cannonball' || aKey === 'sticky' || aKey === 'ghost') ? aKey : null;
      if (bankW / totalOffW >= 0.28) {
        const wSide = bankTopW >= bankBotW ? -1 : 1;
        const bGoalY = wSide < 0 ? OAG.mid + 24 : OAG.mid - 24;
        base[atkK] = cleanOppShot(atkB, ball, oppAtkGoal, bGoalY, armAtk, 0, SHOT_DRIVE, wSide);
      } else if (passW / totalOffW >= 0.26 && supK >= 0 && !state.bodies[oppStart + supK].stunned) {
        const supB = state.bodies[oppStart + supK];
        const passX = Math.max(RINK_LEFT + 110, Math.min(RINK_RIGHT - 110, supB.x * 0.64 + oppAtkGoal * 0.36));
        const passY = Math.max(RINK_TOP + 55, Math.min(RINK_BOTTOM - 55, supB.y * 0.82 + OAG.mid * 0.18));
        base[atkK] = strike(atkB, ball, passX, passY, null, 0);
        const virtBall = { ...ball, x: passX, y: passY, vx: 0, vy: 0, omega: 0, stickOffset: null };
        base[supK] = strike(supB, virtBall, oppAtkGoal, OAG.mid, null, 0);
      } else if (shotSampleW >= 0.75 && (topCornerW + botCornerW) / shotSampleW >= 0.32) {
        const favY = topCornerW >= botCornerW ? OAG.top + 22 : OAG.bottom - 22;
        const favSpin = avgAbsSpin > 0.22 ? (favY < OAG.mid ? -avgAbsSpin : avgAbsSpin) * (oppTeam ? 1 : -1) : 0;
        base[atkK] = cleanOppShot(atkB, ball, oppAtkGoal, favY, armAtk, favSpin, SHOT_DRIVE, 0);
      }
    }

    if (defK >= 0 && Math.max(anchorGuardW, anchorCoastW) > anchorTotalW * 0.45) {
      base[defK] = { ...(anchorGuardW > anchorCoastW ? GUARD : HOLD) };
    }
    if (checkRate > 0.28 && supK >= 0) {
      const supB = state.bodies[oppStart + supK];
      if (supB && !supB.stunned) {
        let targetOwn = state.bodies[ownStart], bestD = Infinity;
        for (let ek = 0; ek < ownCount; ek++) {
          const eb = state.bodies[ownStart + ek];
          if (eb.carded || eb.stunned) continue;
          const d = Math.hypot(eb.x - ball.x, eb.y - ball.y) - (eb.holding ? 300 : 0);
          if (d < bestD) { bestD = d; targetOwn = eb; }
        }
        const sKey = !classic && M.superAvailable(P, supB) ? supB.equippedSuper?.key?.toLowerCase() : null;
        const armS = (sKey === 'knockout' || sKey === 'shockwave' || sKey === 'colossus') ? sKey : null;
        const mv = aim(supB, targetOwn.x + (targetOwn.vx || 0) * 0.14, targetOwn.y + (targetOwn.vy || 0) * 0.14, 210, armS, 0);
        if (armS) mv.superArm = true;
        base[supK] = mv;
      }
    }
    for (let k = 0; k < oppCount; k++) {
      const ob = state.bodies[oppStart + k];
      if (ob.stunned || ob.carded) { base[k] = HOLD; continue; }
      const hasSuper = !classic && M.superAvailable(P, ob);
      if (hasSuper && superAvailW > 0) {
        if (superEagerness < 0.25) base[k].superArm = false;
        else if (superEagerness > 0.65 && (base[k].power > 0.2 || ob.equippedSuper?.key?.toLowerCase() === 'stalwart')) {
          base[k].superArm = true;
        }
      }
      if (avgAbsSpin > 0.45 && base[k].power > 0.15 && Math.abs(base[k].spin) > 0.05) {
        base[k].spin = Math.sign(base[k].spin) * Math.min(1, Math.max(Math.abs(base[k].spin), avgAbsSpin));
      }
    }
    out.push(base);
    return out;
  }

  function learnedOpponentResponse(state, team, classic, history) {
    const list = learnedOpponentResponses(state, team, classic, history, 1);
    return list.length ? list[0] : null;
  }

  return { buildOpponentResponses, sanitizePredictedMove, learnedOpponentResponses, learnedOpponentResponse };
};
