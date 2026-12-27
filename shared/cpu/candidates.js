/* Single-skater tactical options, coordinated 3-player plays, role assignment, and wobble. */
'use strict';
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const {
    P, M, HOLD, GUARD, WOBBLE, TWO_PI, RINK_LEFT, RINK_RIGHT, RINK_TOP, RINK_BOTTOM,
    RINK_CX, RINK_CY, GOALS, SHOT_DRIVE, contactRadius, segmentBlocked,
    behindBall, isPointBlank, tag, getIntent, teamRange
  } = K;
  const { aim, strike, goalStrike } = K;
  const { shotConePoint, canOccupyCrease, goalPocketPoint, bestBankTargetY, timedGoalieIntercept, guardCoversSegment, assessOpponentThreat, scanGoalAperture, stickyCarryMove, rimAroundMove } = K;

  const checks = P.option('mechanics.checks.enabled', true);
  const passing = P.option('mechanics.passing.enabled', true);
  const drafting = P.option('mechanics.drafting.enabled', true);
  const guardEnabled = P.option('mechanics.guard.enabled', true);
  const dribbleEnabled = P.option('mechanics.dribble.enabled', true);
  const wallSnapEnabled = dribbleEnabled && P.option('mechanics.dribble.wallSnap', true);
  const pocketMaxGap = P.DRIBBLE?.pocketMaxGap ?? P.option('mechanics.dribble.pocketMaxGap', 24);
  const wristPowerMin = P.DRIBBLE?.wristPowerMin ?? P.option('mechanics.dribble.wristPowerMin', 0.50);
  const allowed = move => {
    const intent = getIntent(move);
    return (checks || intent !== 'check' || move.superArm) &&
      (passing || (intent !== 'pass' && intent !== 'receive')) &&
      (drafting || intent !== 'draft') && (guardEnabled || intent !== 'guard' || move.superArm);
  };

  function singleMoveBasin(m) {
    if (m.guard) return m.superArm ? 'Gs' : 'G';
    if (!m.power || m.power < 0.02) return 'H';
    const aBin = Math.round((((m.angle % TWO_PI) + TWO_PI) % TWO_PI) * 36);
    const pBin = Math.round(m.power * 20);
    const sBin = Math.round((m.spin || 0) * 6);
    return aBin + ':' + pBin + ':' + sBin + (m.superArm ? 'S' : '');
  }

  // Only arm a Super on intents where that Super meaningfully changes the skater's physics or impact.
  function superHelpsMove(sKey, m, dBall) {
    if (!sKey || !m) return false;
    const intent = getIntent(m);
    if (m.guard) return sKey === 'stalwart';
    if (intent === 'magnet') return sKey === 'magnet';
    if (intent === 'shoot') return sKey === 'cannonball' || sKey === 'ghost' || sKey === 'sticky' || (sKey === 'colossus' && dBall < 210);
    if (intent === 'carry') return sKey === 'ghost' || sKey === 'colossus' || sKey === 'shockwave';
    if (intent === 'check') return sKey === 'knockout' || sKey === 'shockwave' || sKey === 'colossus' || sKey === 'stalwart';
    if (intent === 'cover') return sKey === 'stalwart' || sKey === 'colossus' || (sKey === 'shockwave' && dBall < 240);
    if (intent === 'chase' || intent === 'clear' || intent === 'rim') return sKey === 'ghost' || sKey === 'sticky' || (sKey === 'magnet' && dBall < 260);
    return false;
  }

  function options(state, team, index, base) {
    const tr = teamRange(state.bodies, team);
    const body = state.bodies[tr.start + index], ball = state.bodies[tr.ball];
    if (body.stunned || body.carded) return [HOLD];
    const goal = team ? RINK_LEFT : RINK_RIGHT, ownGoal = RINK_LEFT + RINK_RIGHT - goal;
    // The goal this team attacks and the one it defends.
    const AG = GOALS[1 - team], OG = GOALS[team];
    const isBehind = behindBall(body, ball, team);
    const pointBlank = isPointBlank(body, ball);
    const dBall = Math.hypot(body.x - ball.x, body.y - ball.y);
    const strike = (b, bl, x, y, sk = null, sp = 0, dr = null) => K.strike(b, bl, x, y, sk, sp, dr, state.bodies);
    const launchGap = dBall - contactRadius(body) - (ball.radius || 18);
    const hasSuper = M.supersOn(state.rules) && M.superAvailable(P, body) && Boolean(body.equippedSuper);
    const sKey = body.equippedSuper?.key?.toLowerCase() || null;
    const opponents = state.bodies.slice(tr.oppStart, tr.oppStart + tr.oppCount);
    const nOpp = opponents.length;
    const aperture = scanGoalAperture(ball, goal, opponents);
    const cone = shotConePoint(ball.x, ball.y, team, 88);
    const allowPocket = canOccupyCrease(state, team, index);
    const threatInfo = assessOpponentThreat(state, team, !M.supersOn(state.rules));
    const incoming = threatInfo.incoming;
    let minDefD = Infinity;
    for (let k = 0; k < tr.count; k++) {
      const tb = state.bodies[tr.start + k];
      if (!tb.carded && !tb.stunned) {
        const dk = Math.abs(tb.x - ownGoal);
        if (dk < minDefD) minDefD = dk;
      }
    }
    const isDefSkater = Math.abs(body.x - ownGoal) <= minDefD + 35;
    const creaseWarned = Boolean(state.fouls?.crease?.[team]) && M.inCrease(P, body, team);
    const defPriority = isDefSkater && (threatInfo.shotDanger || Math.abs(ball.x - ownGoal) < 440);
    const skipGoalieOffense = tr.count > 1 && isDefSkater && !body.holding && threatInfo.shotDanger && (threatInfo.oppFirstToBall || dBall > 115);

    function generateMoves(superArmKey) {
      const arm = Boolean(superArmKey);
      const moves = [];
      const extraShots = [];
      const specialSupers = [];
      const defMoves = [];
      if (creaseWarned) {
        const creaseExitDist = Math.max(102, (OG.crease ?? 80) + (body.radius || 25) + 8);
        const exitX = ownGoal + (team ? -creaseExitDist : creaseExitDist);
        if (threatInfo.shotDanger) {
          moves.push(tag({ ...GUARD, superArm: arm && superArmKey === 'stalwart' }, 'guard'));
        }
        for (const exitY of [OG.mid, OG.mid - 55, OG.mid + 55]) {
          moves.push(tag({ ...aim(body, exitX, exitY, 35, superArmKey, 0), superArm: arm }, 'cover'));
        }
        if (!threatInfo.shotDanger && arm && superArmKey === 'stalwart') {
          moves.push(tag({ ...GUARD, superArm: true }, 'guard'));
        }
      } else {
        moves.push(tag({ ...HOLD, superArm: false }, 'hold'));
        moves.push(tag({ ...GUARD, superArm: arm && superArmKey === 'stalwart' }, 'guard'));
      }

      const canPocketNow = allowPocket || (arm && superArmKey === 'stalwart');
      if (incoming && incoming.crosses) {
        const tReach = Math.hypot(body.x - incoming.lineX, body.y - incoming.lineY) / Math.max(180, P.launchSpeed(body));
        if (tReach <= incoming.time + 0.30 || isDefSkater) {
          const timedMv = timedGoalieIntercept(body, ball, incoming, team, canPocketNow || !creaseWarned, superArmKey);
          defMoves.push(tag({ ...timedMv, superArm: arm }, 'cover'));
          const lineX = (canPocketNow || threatInfo.shotDanger) ? incoming.lineX : cone.x;
          const lineDist = Math.hypot(body.x - lineX, body.y - incoming.lineY);
          const lineDrive = lineDist > 52 ? 160 : 0;
          defMoves.push(tag({ ...aim(body, lineX, incoming.lineY, lineDrive, superArmKey, 0), superArm: arm }, 'cover'));
          defMoves.push(tag({ ...aim(body, incoming.midX, incoming.midY, 90, superArmKey, 0), superArm: arm }, 'cover'));
        }
      }

      if (isDefSkater && (threatInfo.shotDanger || defPriority)) {
        const saveX = (canPocketNow || (creaseWarned && threatInfo.shotDanger)) ? (ownGoal + (team ? -44 : 44)) : cone.x;
        if (canPocketNow || (creaseWarned && threatInfo.shotDanger)) {
          const pkt = goalPocketPoint(ball.x, ball.y, team, true);
          defMoves.push(tag({ ...aim(body, pkt.x, pkt.y, threatInfo.shotDanger ? 120 : 0, superArmKey, 0), superArm: arm }, 'cover'));
          if (threatInfo.shotDanger) {
            if (Math.abs(pkt.y - OG.mid) > 8) {
              defMoves.push(tag({ ...aim(body, saveX, OG.mid, 120, superArmKey, 0), superArm: arm }, 'cover'));
            }
            if (Math.abs(ball.y - OG.mid) > 45) {
              const bankSealY = ball.y < OG.mid ? OG.top + 22 : OG.bottom - 22;
              defMoves.push(tag({ ...aim(body, saveX, bankSealY, 95, superArmKey, 0), superArm: arm }, 'cover'));
            }
          }
          if (Math.hypot(body.x - saveX, body.y - OG.mid) > 22) {
            defMoves.push(tag({ ...aim(body, saveX, OG.mid, 0, superArmKey, 0), superArm: arm }, 'cover'));
          }
        }
        defMoves.push(tag({ ...aim(body, cone.x, cone.y, threatInfo.shotDanger ? 120 : 0, superArmKey, 0), superArm: arm }, 'cover'));
        if (threatInfo.shotDanger) {
          const farCornerY = body.y >= OG.mid ? OG.top + 26 : OG.bottom - 26;
          const farDist = Math.hypot(body.x - saveX, body.y - farCornerY);
          defMoves.push(tag({ ...aim(body, saveX, farCornerY, 150, superArmKey, 0), superArm: arm }, 'cover'));
          if (farDist > 58) {
            const farDive = aim(body, saveX, farCornerY, 260, superArmKey, 0);
            farDive.power = Math.max(farDive.power, 0.90);
            defMoves.push(tag({ ...farDive, superArm: arm }, 'cover'));
          }
          if (creaseWarned) {
            const creaseExitDist = Math.max(98, (OG.crease ?? 80) + (body.radius || 25) + 8);
            const exitX = ownGoal + (team ? -creaseExitDist : creaseExitDist);
            const slideY = Math.max(OG.top + 16, Math.min(OG.bottom - 16, OG.mid + (ball.y - OG.mid) * 0.25));
            defMoves.push(tag({ ...aim(body, exitX, slideY, 90, superArmKey, 0), superArm: arm }, 'cover'));
          }
        }
      } else {
        defMoves.push(tag({ ...aim(body, cone.x, cone.y, 0, superArmKey, 0), superArm: arm }, 'cover'));
      }

      if (defPriority) {
        for (let di = 0; di < defMoves.length; di++) moves.push(defMoves[di]);
      }

      let carrier = null, bestEligible = null, bestEDist = Infinity;
      for (let oi = 0; oi < nOpp; oi++) {
        const op = opponents[oi];
        if (op.holding && !carrier) carrier = op;
        if (!op.stunned && !op.carded) {
          const ed = Math.hypot(op.x - ball.x, op.y - ball.y);
          if (ed < bestEDist) { bestEDist = ed; bestEligible = op; }
        }
      }
      const threat = carrier || bestEligible;

      // Non-contact Magnet fly-bys
      if (arm && superArmKey === 'magnet' && !body.holding) {
        const inDefZone = team ? ball.x > RINK_CX - 25 : ball.x < RINK_CX + 25;
        if (dBall < 340) {
          const openSide = aperture.blocker ? aperture.blocker.side : (ball.y < RINK_CY ? 1 : -1);
          const pullX = Math.max(RINK_LEFT + 48, Math.min(RINK_RIGHT - 48, ball.x + (team ? -145 : 145)));
          const pullY = Math.max(RINK_TOP + 52, Math.min(RINK_BOTTOM - 52, ball.y + openSide * 92));
          specialSupers.push(tag({ ...aim(body, pullX, pullY, 270, 'magnet', 0), superArm: true }, 'magnet'));
          if (!isBehind || !aperture.open) {
            const dragGoalX = goal + (team ? 52 : -52);
            specialSupers.push(tag({ ...aim(body, dragGoalX, aperture.y, 310, 'magnet', 0), superArm: true }, 'magnet'));
          }
        }
        if (inDefZone && dBall < 360) {
          const yankX = Math.max(RINK_LEFT + 120, Math.min(RINK_RIGHT - 120, ownGoal + (team ? -270 : 270)));
          const yankY = ball.y < RINK_CY ? RINK_TOP + 58 : RINK_BOTTOM - 58;
          specialSupers.push(tag({ ...aim(body, yankX, yankY, 250, 'magnet', 0), superArm: true }, 'magnet'));
        }
      }

      // Non-contact Shockwave multi-defender wedge & goal-crease forcefield dive
      if (arm && superArmKey === 'shockwave') {
        let bestPairD = 290, midX = 0, midY = 0, foundCluster = false;
        for (let a = 0; a < nOpp; a++) {
          const oa = opponents[a];
          if (oa.carded || oa.superActive === 'stalwart') continue;
          for (let b = a + 1; b < nOpp; b++) {
            const ob = opponents[b];
            if (ob.carded || ob.superActive === 'stalwart') continue;
            const pd = Math.hypot(oa.x - ob.x, oa.y - ob.y);
            if (pd < bestPairD) {
              bestPairD = pd;
              midX = (oa.x + ob.x) * 0.5 + ((oa.vx || 0) + (ob.vx || 0)) * 0.08;
              midY = (oa.y + ob.y) * 0.5 + ((oa.vy || 0) + (ob.vy || 0)) * 0.08;
              foundCluster = true;
            }
          }
        }
        if (foundCluster && Math.hypot(body.x - midX, body.y - midY) < 420) {
          const safeMx = Math.max(RINK_LEFT + 95, Math.min(RINK_RIGHT - 95, midX));
          const safeMy = Math.max(RINK_TOP + 45, Math.min(RINK_BOTTOM - 45, midY));
          specialSupers.push(tag({ ...aim(body, safeMx, safeMy, 215, 'shockwave', 0), superArm: true }, 'check'));
        }
        for (let oi = 0; oi < nOpp; oi++) {
          const op = opponents[oi];
          if (!op.carded && op.superActive !== 'stalwart' && Math.abs(op.x - goal) < 210 && Math.abs(op.y - AG.mid) < 115) {
            const creaseClearX = goal + (team ? 112 : -112);
            specialSupers.push(tag({ ...aim(body, creaseClearX, op.y, 205, 'shockwave', 0), superArm: true }, 'check'));
            break;
          }
        }
      }

      if (body.holding) {
        moves.push(tag(stickyCarryMove(body, ball, goal, aperture.y, superArmKey, 0), 'carry'));
        moves.push(tag(stickyCarryMove(body, ball, goal, AG.mid - 48, superArmKey, 0.75), 'carry'));
        moves.push(tag(stickyCarryMove(body, ball, goal, AG.mid + 48, superArmKey, -0.75), 'carry'));
      } else if (isBehind && !skipGoalieOffense && (!arm || superArmKey === "cannonball" || superArmKey === "ghost" || superArmKey === "sticky" || (superArmKey === "colossus" && dBall < 210))) {
        let oppGoalie = opponents[0], bestGoalieD = Math.abs(opponents[0].x - goal);
        for (let oi = 1; oi < nOpp; oi++) {
          const gd = Math.abs(opponents[oi].x - goal);
          if (gd < bestGoalieD) { bestGoalieD = gd; oppGoalie = opponents[oi]; }
        }
        const goalieY = oppGoalie ? oppGoalie.y + (oppGoalie.vy || 0) * 0.14 : AG.mid;
        const farCornerY = goalieY >= AG.mid ? AG.top + 21 : AG.bottom - 21;
        const nearCornerY = goalieY >= AG.mid ? AG.bottom - 21 : AG.top + 21;
        const yOrder = aperture.open && aperture.y !== AG.mid
          ? [aperture.y, Math.abs(farCornerY - aperture.y) < 12 ? AG.mid : farCornerY, nearCornerY]
          : [farCornerY, AG.mid, nearCornerY];
        const onWing = Math.abs(ball.y - AG.mid) > 75;
        const benderSpin = sideSign => -sideSign * (team ? 1 : -1);
        let validShotCount = 0;

        const pushValidShot = (list, shot) => {
          if (shot && shot.valid) {
            list.push(tag({ ...shot, superArm: arm }, 'shoot'));
            validShotCount++;
            return true;
          }
          return false;
        };

        const ballMovingFast = !ball.stickOffset && ((ball.vx || 0) ** 2 + (ball.vy || 0) ** 2) > 900;
        const pushOrFallback = (list, targetY, spinVal, driveVal = SHOT_DRIVE) => {
          const gs = goalStrike(body, ball, goal, targetY, superArmKey, spinVal, driveVal, 0);
          if (gs.valid) {
            list.push(tag({ ...gs, superArm: arm }, 'shoot'));
            validShotCount++;
            return true;
          }
          // On fast-moving rebounds or Pulse carries where scalar trace hits horizon early, fall back to analytical strike()
          if (ballMovingFast || Math.hypot(body.vx || 0, body.vy || 0) > 80) {
            const fb = strike(body, ball, goal, targetY, superArmKey, spinVal, driveVal);
            if (driveVal >= 2000) fb.power = 1;
            list.push(tag({ ...fb, superArm: arm }, 'shoot'));
            validShotCount++;
            return true;
          }
          return false;
        };

        // Point-blank Spin Strike (+50% bonus ball speed within 4 * ball.radius = 72 px): offer both bow-around & corner-hook spins!
        if (pointBlank) {
          const pbTargetY = aperture.open ? aperture.y : farCornerY;
          const pbSide = pbTargetY <= AG.mid ? -1 : 1;
          const bowSpin = -pbSide * (team ? 1 : -1);
          pushOrFallback(moves, pbTargetY, bowSpin);
          if (launchGap < 42) pushOrFallback(moves, pbTargetY, -bowSpin);
        }

        // Calibrated full-force fireball lasers across primary open/center/corner lanes
        for (let yi = 0; yi < 3; yi++) {
          const y = yOrder[yi];
          const ok = pushOrFallback(moves, y, 0);
          if (yi === 0 && ok) {
            const controlled = strike(body, ball, goal, y, superArmKey, 0, 280);
            extraShots.push(tag({ ...controlled, superArm: arm }, 'shoot'));
          }
        }

        // Calibrated goalie-bypassing curved benders + wide post-in benders around screened blockers
        const bendOff = onWing ? 20 : 23;
        const benderScale = Math.min(1, 22 / (body.maxSpin || P.BASE_MAX_SPIN || 20));
        const topSpin = benderSpin(-1) * benderScale, botSpin = benderSpin(1) * benderScale;
        if (!aperture.open && aperture.blocker && !onWing) {
          const openSideSign = aperture.blocker.body.y >= AG.mid ? -1 : 1;
          const widePostY = openSideSign < 0 ? AG.top - 65 : AG.bottom + 65;
          const wideBend = strike(body, ball, goal, widePostY, superArmKey, -openSideSign * (team ? 1 : -1), SHOT_DRIVE);
          wideBend.power = 1;
          moves.push(tag({ ...wideBend, superArm: arm }, 'shoot'));
          validShotCount++;
        }
        const wideTop = strike(body, ball, goal, AG.top + 15, superArmKey, benderSpin(-1), SHOT_DRIVE);
        wideTop.power = 1;
        const wideBot = strike(body, ball, goal, AG.bottom - 15, superArmKey, benderSpin(1), SHOT_DRIVE);
        wideBot.power = 1;
        if (goalieY >= AG.mid) {
          pushOrFallback(moves, AG.top + bendOff, topSpin);
          if (!onWing) { moves.push(tag({ ...wideTop, superArm: arm }, "shoot")); validShotCount++; }
          pushOrFallback(moves, AG.bottom - bendOff, botSpin);
          if (!onWing) { moves.push(tag({ ...wideBot, superArm: arm }, "shoot")); validShotCount++; }
        } else {
          pushOrFallback(moves, AG.bottom - bendOff, botSpin);
          if (!onWing) { moves.push(tag({ ...wideBot, superArm: arm }, "shoot")); validShotCount++; }
          pushOrFallback(moves, AG.top + bendOff, topSpin);
          if (!onWing) { moves.push(tag({ ...wideTop, superArm: arm }, "shoot")); validShotCount++; }
        }

        // Calibrated Board-Bank lasers (exact 0.82 bounce + wall-grip spin + 100px corner clearance!)
        const topGoalRefY = goalieY <= AG.mid + 8 ? AG.bottom - 26 : AG.mid + 18;
        const botGoalRefY = goalieY >= AG.mid - 8 ? AG.top + 26 : AG.mid - 18;
        if (ball.y <= RINK_CY) {
          pushValidShot(moves, goalStrike(body, ball, goal, topGoalRefY, superArmKey, 0, SHOT_DRIVE, -1));
          pushValidShot(extraShots, goalStrike(body, ball, goal, botGoalRefY, superArmKey, 0, SHOT_DRIVE, 1));
        } else {
          pushValidShot(moves, goalStrike(body, ball, goal, botGoalRefY, superArmKey, 0, SHOT_DRIVE, 1));
          pushValidShot(extraShots, goalStrike(body, ball, goal, topGoalRefY, superArmKey, 0, SHOT_DRIVE, -1));
        }

        // Tight-wing Post English (inside-spin corner snipe)
        if (onWing) {
          const topWing = ball.y < AG.mid;
          const nearPostY = topWing ? AG.top + 20 : AG.bottom - 20;
          const postSpin = (topWing ? -1 : 1) * (team ? 1 : -1);
          pushValidShot(moves, goalStrike(body, ball, goal, nearPostY, superArmKey, postSpin, SHOT_DRIVE, 0));
        }

        // Glancing shoulder fireball overpower against un-guarded blockers when screened
        if (!aperture.open && aperture.blocker) {
          const blkBody = aperture.blocker.body;
          const canOverpower = (arm && superArmKey === 'cannonball') || (body.power || 1) >= 1.16 || Boolean(ball.onFire);
          if (canOverpower && !blkBody.guarding) {
            for (const offY of [-28, 28]) {
              const shY = Math.max(AG.top + 20, Math.min(AG.bottom - 20, blkBody.y + offY));
              pushValidShot(moves, goalStrike(body, ball, goal, shY, superArmKey, 0, SHOT_DRIVE, 0));
            }
          }
        }

        // When steep lateral offset makes direct shots clip the ball's side (validShotCount === 0),
        // pivot immediately into a spin-carve wrap behind the ball or slot pass instead of wasting rollouts on whiffs!
        if (validShotCount === 0) {
          const backX = Math.max(RINK_LEFT + 40, Math.min(RINK_RIGHT - 40, ball.x + (team ? 64 : -64)));
          const wrapSide = body.y < ball.y ? -48 : 48;
          const wrapY = Math.max(RINK_TOP + 36, Math.min(RINK_BOTTOM - 36, ball.y + wrapSide * 0.45));
          const wrapSpin = (wrapSide < 0 ? 0.72 : -0.72) * (team ? 1 : -1);
          moves.push(tag({ ...aim(body, backX, wrapY, 135, superArmKey, wrapSpin), superArm: arm }, 'chase'));
        }
        extraShots.push(tag({ ...aim(body, ball.x, ball.y, 150, superArmKey, 0), superArm: arm }, 'chase'));
      } else if (!skipGoalieOffense) {
        const backX = Math.max(RINK_LEFT + 40, Math.min(RINK_RIGHT - 40, ball.x + (team ? 68 : -68)));
        const dyBall = body.y - ball.y;
        const sides = Math.abs(dyBall) > 28 ? [dyBall < 0 ? -55 : 55] : [-54, 54];
        for (const side of sides) {
          const arcY = Math.max(RINK_TOP + 35, Math.min(RINK_BOTTOM - 35, ball.y + side));
          moves.push(tag({ ...aim(body, backX, arcY, 140, superArmKey, 0), superArm: arm }, 'chase'));
          const wrapSpin = (side < 0 ? 0.65 : -0.65) * (team ? 1 : -1);
          moves.push(tag({ ...aim(body, backX, arcY, 140, superArmKey, wrapSpin), superArm: arm }, 'chase'));
        }
      }

      if (!skipGoalieOffense && dribbleEnabled && !body.holding && !P.ballOnFire?.(ball)) {
        const ballSpd = Math.hypot(ball.vx || 0, ball.vy || 0);
        let oppNearGap = Infinity;
        for (let oi = 0; oi < nOpp; oi++) {
          const op = opponents[oi];
          if (op.carded) continue;
          const og = Math.hypot(op.x - ball.x, op.y - ball.y) - contactRadius(op) - (ball.radius || 18);
          if (og < oppNearGap) oppNearGap = og;
        }
        let mateInPocket = false;
        for (let k = 0; k < tr.count; k++) {
          if (k === index) continue;
          const mb = state.bodies[tr.start + k];
          if (!mb.carded && !mb.stunned && Math.hypot(mb.x - ball.x, mb.y - ball.y) - contactRadius(mb) - (ball.radius || 18) <= pocketMaxGap) {
            mateInPocket = true;
            break;
          }
        }
        const canCarrySuper = !arm || superArmKey === 'ghost' || superArmKey === 'colossus' || superArmKey === 'shockwave';
        const inUncontestedPocket = launchGap <= pocketMaxGap && !mateInPocket && oppNearGap > Math.max(pocketMaxGap, 18) && ballSpd <= 320;
        if (inUncontestedPocket && canCarrySuper) {
          const carryTx = Math.max(RINK_LEFT + 70, Math.min(RINK_RIGHT - 70, goal + (team ? 155 : -155)));
          const carryTy = Math.max(RINK_TOP + 55, Math.min(RINK_BOTTOM - 55, aperture.open ? aperture.y : AG.mid));
          const moveAng = Math.atan2(carryTy - body.y, carryTx - body.x);
          let shieldSpin = 0;
          if (threat) {
            const threatAng = Math.atan2(threat.y - body.y, threat.x - body.x);
            const cross = Math.sin(threatAng - moveAng);
            if (Math.abs(cross) > 1e-4) shieldSpin = cross > 0 ? -0.85 : 0.85;
            else if (Math.abs(body.y - RINK_CY) > 1) shieldSpin = (body.y < RINK_CY ? 1 : -1) * (team ? -0.85 : 0.85);
          }
          const orbitCarry = { angle: moveAng, power: Math.min(wristPowerMin - 0.08, 0.34), spin: shieldSpin, superArm: arm, guard: false };
          moves.push(tag(orbitCarry, 'carry'));

          if (!aperture.open || bestEDist < 190) {
            let latSign = 0;
            if (threat && Math.abs(threat.y - body.y) > 4) latSign = threat.y > body.y ? -1 : 1;
            else if (Math.abs(body.y - AG.mid) > 4) latSign = body.y > AG.mid ? -1 : 1;
            if (latSign !== 0) {
              const pivotX = Math.max(RINK_LEFT + 60, Math.min(RINK_RIGHT - 60, body.x + (team ? -42 : 42)));
              const pivotY = Math.max(RINK_TOP + 52, Math.min(RINK_BOTTOM - 52, body.y + latSign * 78));
              const pivotMv = { angle: Math.atan2(pivotY - body.y, pivotX - body.x), power: Math.min(wristPowerMin - 0.14, 0.28), spin: 0, superArm: arm, guard: false };
              extraShots.push(tag(pivotMv, 'carry'));
            }
          }
        } else if (canCarrySuper && isBehind && launchGap > pocketMaxGap && launchGap < 165 && oppNearGap > launchGap + 55 && ballSpd < 220 && Math.abs(ball.x - goal) > 250) {
          const walkMv = strike(body, ball, goal, aperture.open ? aperture.y : AG.mid, superArmKey, 0, 45);
          walkMv.power = Math.min(walkMv.power, wristPowerMin - 0.06, 0.42);
          if (walkMv.power >= 0.14) extraShots.push(tag({ ...walkMv, superArm: arm }, 'carry'));

          let cutSide = 0;
          if (aperture.blocker && Math.abs(aperture.blocker.body.y - ball.y) > 4) cutSide = aperture.blocker.body.y >= ball.y ? -1 : 1;
          else if (Math.abs(ball.y - RINK_CY) > 4) cutSide = ball.y > RINK_CY ? -1 : 1;
          if (cutSide !== 0) {
            const flankY = Math.max(RINK_TOP + 48, Math.min(RINK_BOTTOM - 48, ball.y - cutSide * 16));
            const cradleSpin = cutSide * (team ? -0.78 : 0.78);
            const cradleMv = aim(body, ball.x, flankY, 130, superArmKey, cradleSpin);
            cradleMv.power = Math.min(cradleMv.power, 0.44);
            if (cradleMv.power >= 0.18) extraShots.push(tag({ ...cradleMv, superArm: arm }, 'carry'));
          }
        }

        if (wallSnapEnabled && passing && (tr.count === 1 || (!aperture.open && Math.abs(ball.x - goal) < 620)) &&
            isBehind && launchGap <= 95 && ballSpd < 220 && (!arm || superArmKey === 'ghost')) {
          let bankSide = 0;
          if (threat && Math.abs(threat.y - ball.y) > 6) bankSide = threat.y >= ball.y ? -1 : 1;
          else if (Math.abs(ball.y - RINK_CY) > 6) bankSide = ball.y <= RINK_CY ? -1 : 1;
          if (bankSide !== 0) {
            const wallY = bankSide < 0 ? RINK_TOP + (ball.radius || 18) : RINK_BOTTOM - (ball.radius || 18);
            const bankAimX = Math.max(RINK_LEFT + 140, Math.min(RINK_RIGHT - 140, ball.x + (goal - ball.x) * 0.55));
            const bankMv = strike(body, ball, bankAimX, wallY, superArmKey, 0, 520);
            bankMv.power = Math.max(0.62, Math.min(0.78, bankMv.power));
            extraShots.push(tag({ ...bankMv, superArm: arm }, 'pass'));
          }
        }
      }

      if (!defPriority) {
        if (incoming && incoming.crosses && defMoves.length) {
          moves.unshift(defMoves[0]);
          for (let di = 1; di < defMoves.length; di++) moves.push(defMoves[di]);
        } else {
          for (let di = 0; di < defMoves.length; di++) moves.push(defMoves[di]);
        }
      }

      if (threat) {
        const check = aim(body, threat.x + (threat.vx || 0) * 0.15, threat.y + (threat.vy || 0) * 0.15, 180, superArmKey);
        moves.push(tag({ ...check, superArm: arm }, 'check'));
      }

      for (let si = 0; si < specialSupers.length; si++) moves.push(specialSupers[si]);
      for (let ei = 0; ei < extraShots.length; ei++) moves.push(extraShots[ei]);

      const nearPerimeter = Math.abs(ball.y - RINK_CY) > 160 || ball.x < RINK_LEFT + 130 || ball.x > RINK_RIGHT - 130;
      if (isBehind && !body.holding) {
        for (const y of [RINK_TOP + 70, RINK_BOTTOM - 70]) {
          moves.push(tag({ ...strike(body, ball, RINK_CX, y, superArmKey, 0), superArm: arm }, 'clear'));
          if (pointBlank || nearPerimeter) {
            moves.push(tag({ ...strike(body, ball, RINK_CX, y, superArmKey, 1), superArm: arm }, 'clear'));
            moves.push(tag({ ...strike(body, ball, RINK_CX, y, superArmKey, -1), superArm: arm }, 'clear'));
          }
        }
      }
      if (nearPerimeter || state.fouls?.corner !== null) {
        moves.push(tag(rimAroundMove(body, ball, team, superArmKey), 'rim'));
      }

      moves.specialSupers = specialSupers;
      return moves;
    }

    const unarmedMoves = generateMoves(null);
    const boostBase = !creaseWarned && isBehind && !skipGoalieOffense && !body.holding && aperture.open && Math.abs(ball.x - goal) < 560 && base && !base.guard && base.power > 0.35
      ? { ...base, power: Math.max(base.power, 0.96) }
      : base;
    const cleanBase = creaseWarned && !threatInfo.shotDanger && base && (!base.power || base.guard) ? unarmedMoves[0] : boostBase;

    // Deduplicate single-skater basins past the mandatory [HOLD, GUARD, cleanBase] head slots
    const out = [unarmedMoves[0], unarmedMoves[1], cleanBase];
    const seenBasins = new Set();
    for (let h = 0; h < 3; h++) {
      if (out[h]) seenBasins.add(singleMoveBasin(out[h]));
    }
    const pushUnique = mv => {
      if (!mv || !allowed(mv)) return;
      const bk = singleMoveBasin(mv);
      if (seenBasins.has(bk)) return;
      seenBasins.add(bk);
      out.push(mv);
    };

    if (!hasSuper) {
      for (let k = 2; k < unarmedMoves.length; k++) pushUnique(unarmedMoves[k]);
      return out;
    }

    const armedMoves = generateMoves(sKey);
    if (armedMoves[1]?.superArm) pushUnique(armedMoves[1]);
    const prioSet = new Set();
    if (armedMoves.specialSupers?.length) {
      const sp = armedMoves.specialSupers[0];
      prioSet.add(sp);
      pushUnique(sp);
    }
    const prioCheck = (sKey === 'knockout' || sKey === 'shockwave')
      ? armedMoves.find(m => !prioSet.has(m) && getIntent(m) === 'check')
      : null;
    if (prioCheck) {
      prioSet.add(prioCheck);
      pushUnique(prioCheck);
    }
    const maxLen = Math.max(unarmedMoves.length, armedMoves.length);
    for (let k = 2; k < maxLen; k++) {
      if (unarmedMoves[k]) pushUnique(unarmedMoves[k]);
      const am = armedMoves[k];
      if (am && !prioSet.has(am) && superHelpsMove(sKey, am, dBall)) pushUnique(am);
    }
    return out;
  }

  function place3(i0, m0, i1, m1, i2, m2) {
    const out = new Array(3);
    out[i0] = m0; out[i1] = m1; out[i2] = m2;
    return out;
  }
  function patchMoves(base, edits) {
    const out = base.slice();
    for (let i = 0; i < edits.length; i += 2) {
      const idx = edits[i];
      if (idx >= 0 && idx < out.length) out[idx] = edits[i + 1];
    }
    return out;
  }

  // Coordinated multi-skater plays (Sticky escort drive, Defensive Fire Drill, Screen-breaker check+shot, Snap one-timers, Pack-Draft breakaways)
  function jointTeamPlays(state, team, currentBest, jobs, screenOnly = false) {
    const tr = teamRange(state.bodies, team);
    const ownStart = tr.start, nOwn = tr.count, nOpp = tr.oppCount;
    if (nOwn <= 1) return [];
    const ball = state.bodies[tr.ball];
    const classic = !M.supersOn(state.rules);
    const atkGoal = team ? RINK_LEFT : RINK_RIGHT, ownGoal = RINK_LEFT + RINK_RIGHT - atkGoal;
    const AG = GOALS[1 - team], OG = GOALS[team];
    const opponents = state.bodies.slice(tr.oppStart, tr.oppStart + nOpp);
    const ownBodies = state.bodies.slice(ownStart, ownStart + nOwn);
    const aperture = scanGoalAperture(ball, atkGoal, opponents);
    const oppAperture = scanGoalAperture(ball, ownGoal, ownBodies);
    const cone = shotConePoint(ball.x, ball.y, team, 88);
    const plays = [];

    const superOf = idx => {
      const b = ownBodies[idx];
      return (!classic && !b.stunned && M.superAvailable(P, b) && b.equippedSuper) ? b.equippedSuper.key?.toLowerCase() : null;
    };
    const otherActive = (a, b) => {
      let best = -1, bestD = Infinity;
      for (let i = 0; i < nOwn; i++) {
        if (i === a || i === b) continue;
        const sb = ownBodies[i];
        const d = Math.hypot(sb.x - ball.x, sb.y - ball.y) + ((sb.stunned || sb.carded) ? 1e5 : 0);
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    };

    let defIdx = jobs.indexOf('defend');
    if (defIdx < 0) defIdx = 0;
    let atkIdx = jobs.indexOf('attack');
    if (atkIdx < 0 || atkIdx === defIdx) atkIdx = (defIdx + 1) % nOwn;
    const supIdx = nOwn === 3 ? (3 - defIdx - atkIdx) : otherActive(defIdx, atkIdx);
    const defBody = ownBodies[defIdx];
    const atkBody = ownBodies[atkIdx];
    const supBody = supIdx >= 0 ? ownBodies[supIdx] : null;

    const threatInfo = assessOpponentThreat(state, team, classic);
    const defAllowPocket = threatInfo.shotDanger && canOccupyCrease(state, team, defIdx);
    const defPocket = goalPocketPoint(ball.x, ball.y, team, defAllowPocket);
    const smartCover = (defBody.stunned || defBody.carded) ? HOLD
      : (state.fouls?.crease?.[team] && M.inCrease(P, defBody, team) && !threatInfo.shotDanger)
        ? tag(aim(defBody, ownGoal + (team ? -102 : 102), defBody.y < OG.mid ? OG.mid - 55 : OG.mid + 55, 35, null, 0), 'cover')
        : (defAllowPocket && Math.hypot(defBody.x - defPocket.x, defBody.y - defPocket.y) < 18 && Math.hypot(defBody.vx || 0, defBody.vy || 0) < 35)
          ? tag({ ...GUARD, superArm: false }, 'guard')
          : tag(aim(defBody, defPocket.x, defPocket.y, 0, null, 0), 'cover');

    const screenBlk = aperture.blocker || segmentBlocked(ball.x, ball.y, atkGoal, AG.mid, opponents, 26);
    function addScreen(allowDefender) {
      if (!screenBlk || atkBody.stunned || atkBody.carded || atkBody.holding || !behindBall(atkBody, ball, team)) return;
      const breakerIdx = supBody && !supBody.stunned && !supBody.carded ? supIdx
        : allowDefender && !defBody.stunned && !defBody.carded ? defIdx : -1;
      if (breakerIdx < 0) return;
      const breakerB = ownBodies[breakerIdx], brkS = superOf(breakerIdx), atkS = superOf(atkIdx);
      const target = screenBlk.body;
      const armBreak = (brkS === 'knockout' || brkS === 'shockwave' || brkS === 'colossus') ? brkS : null;
      if (!checks && !armBreak) return;
      const armShot = (atkS === 'cannonball' || atkS === 'ghost' || atkS === 'sticky') ? atkS : null;
      const laneY = target.y >= AG.mid ? AG.mid - 46 : AG.mid + 46;
      const shot = goalStrike(atkBody, ball, atkGoal, laneY, armShot, screenBlk.side * 0.6, SHOT_DRIVE, 0);
      if (!shot.valid) return;
      const check = aim(breakerB, target.x + (target.vx || 0) * 0.12, target.y + (target.vy || 0) * 0.12, 240, armBreak, 0);
      if (armBreak) check.superArm = true;
      const plan = currentBest.slice();
      plan[breakerIdx] = tag(check, 'check');
      plan[atkIdx] = tag(shot, 'shoot');
      if (defIdx !== breakerIdx) plan[defIdx] = smartCover;
      plays.push(plan);

      // Keep the check and cover intact. Test just one straight alternative
      // when the blocker closes the middle, without crowding out the passes.
      if (screenOnly || !checks || breakerIdx === defIdx) return;
      const direct = goalStrike(atkBody, ball, atkGoal, AG.mid, armShot, 0, SHOT_DRIVE, 0);
      if (!direct.valid || singleMoveBasin(direct) === singleMoveBasin(shot)) return;
      const alternative = plan.slice();
      alternative[atkIdx] = tag(direct, 'shoot');
      plays.push(alternative);
    }

    // Opponent prediction needs only this combination, never the full playbook.
    if (screenOnly) {
      addScreen(false);
      return plays.filter(play => play.every(allowed));
    }

    // 1. Active Sticky Carrier Escort Drive
    for (let cIdx = 0; cIdx < nOwn; cIdx++) {
      const carrier = ownBodies[cIdx];
      if (!carrier.stunned && carrier.holding) {
        let nearestOpp = null, bestOD = Infinity;
        for (let oi = 0; oi < nOpp; oi++) {
          const op = opponents[oi];
          if (!op.carded && !op.stunned) {
            const d = Math.hypot(op.x - carrier.x, op.y - carrier.y);
            if (d < bestOD) { bestOD = d; nearestOpp = op; }
          }
        }
        const escIdx = (supIdx >= 0 && cIdx !== supIdx) ? supIdx : (cIdx !== atkIdx ? atkIdx : defIdx);
        const escort = ownBodies[escIdx], escS = superOf(escIdx);
        const p1 = currentBest.slice();
        if (defIdx !== cIdx && defIdx !== escIdx) p1[defIdx] = smartCover;
        p1[cIdx] = tag(stickyCarryMove(carrier, ball, atkGoal, aperture.y, null, 0), 'carry');
        if (escIdx !== cIdx && !escort.stunned && nearestOpp) {
          const armE = (escS === 'knockout' || escS === 'shockwave' || escS === 'colossus') ? escS : null;
          const blk = aim(escort, nearestOpp.x + (nearestOpp.vx || 0) * 0.14, nearestOpp.y + (nearestOpp.vy || 0) * 0.14, 220, armE, 0);
          if (armE) blk.superArm = true;
          p1[escIdx] = tag(blk, 'check');
        }
        plays.push(p1);
      }
    }

    let oppCarrier = threatInfo.oppCarrier, oppStriker = threatInfo.oppStriker, bestOppScore = Infinity;
    if (!oppStriker) {
      for (let oi = 0; oi < nOpp; oi++) {
        const op = opponents[oi];
        if (op.carded || op.stunned) continue;
        const d = Math.hypot(op.x - ball.x, op.y - ball.y) - (behindBall(op, ball, 1 - team) ? 80 : 0);
        if (d < bestOppScore) { bestOppScore = d; oppStriker = op; }
      }
    }
    const oppThreat = oppCarrier || oppStriker;
    const incoming = threatInfo.incoming;
    const ballInOwnZone = team ? ball.x > RINK_CX + 45 : ball.x < RINK_CX - 45;
    const highDanger = Boolean(incoming || oppCarrier) || Math.abs(ball.x - ownGoal) < 225 ||
      (ballInOwnZone && defBody.stunned) || threatInfo.shotDanger;
    const defensivePlays = [];
    if (ballInOwnZone || oppCarrier || threatInfo.shotDanger) {
      let saverIdx = -1, bestSaveT = Infinity;
      const useDeepPocket = threatInfo.shotDanger;
      const blockDist = useDeepPocket ? 52 : Math.max(90, Math.min(185, Math.abs(ball.x - ownGoal) * 0.55));
      const refGoalPt = incoming ? { x: incoming.lineX, y: incoming.lineY } : shotConePoint(ball.x, ball.y, team, blockDist);
      for (let i = 0; i < nOwn; i++) {
        const b = ownBodies[i];
        if (b.stunned || b.carded) continue;
        const tSave = Math.hypot(b.x - refGoalPt.x, b.y - refGoalPt.y) / Math.max(180, P.launchSpeed(b));
        if (tSave < bestSaveT) { bestSaveT = tSave; saverIdx = i; }
      }
      if (saverIdx >= 0) {
        const saverB = ownBodies[saverIdx], saverS = superOf(saverIdx);
        const saverAllowPocket = useDeepPocket && (canOccupyCrease(state, team, saverIdx) || saverS === 'stalwart');
        const pocketTarget = incoming
          ? { x: saverAllowPocket ? incoming.lineX : cone.x, y: incoming.lineY }
          : (useDeepPocket ? goalPocketPoint(ball.x, ball.y, team, saverAllowPocket) : refGoalPt);

        let disruptIdx = -1, bestDisD = Infinity;
        for (let i = 0; i < nOwn; i++) {
          if (i === saverIdx || ownBodies[i].stunned || ownBodies[i].carded) continue;
          const refX = oppThreat ? oppThreat.x : ball.x, refY = oppThreat ? oppThreat.y : ball.y;
          const d = Math.hypot(ownBodies[i].x - refX, ownBodies[i].y - refY);
          if (d < bestDisD) { bestDisD = d; disruptIdx = i; }
        }

        const closeGoalThreat = Math.abs(ball.x - ownGoal) < 420 || Boolean(oppCarrier || incoming || threatInfo.fireballThreat);
        const saverWarned = Boolean(state.fouls?.crease?.[team]) && M.inCrease(P, saverB, team);
        const ballR = ball.radius || 18;
        const coversShotInGuard = (!saverWarned || threatInfo.shotDanger) && Math.hypot(saverB.vx || 0, saverB.vy || 0) < 55 && (
          (Math.hypot(saverB.x - pocketTarget.x, saverB.y - pocketTarget.y) < 22) ||
          (Math.hypot(saverB.x - cone.x, saverB.y - cone.y) < 22) ||
          (threatInfo.fireballThreat && (
            guardCoversSegment(saverB, ball.x, ball.y, ownGoal, OG.mid, ballR, 0) ||
            guardCoversSegment(saverB, ball.x, ball.y, ownGoal, oppAperture.y, ballR, 0)
          ))
        );

        let saveMv;
        if (incoming && incoming.crosses) {
          const armSave = closeGoalThreat && (saverS === 'stalwart' || saverS === 'colossus') ? saverS : null;
          const rawInc = timedGoalieIntercept(saverB, ball, incoming, team, saverAllowPocket || threatInfo.shotDanger, armSave);
          if (armSave) rawInc.superArm = true;
          saveMv = tag(rawInc, 'cover');
        } else if (coversShotInGuard) {
          saveMv = tag({ ...GUARD, superArm: Boolean(closeGoalThreat && saverS === 'stalwart') }, 'guard');
        } else {
          const armSave = closeGoalThreat && (saverS === 'stalwart' || saverS === 'colossus') ? saverS : null;
          const rawSave = aim(saverB, pocketTarget.x, pocketTarget.y, threatInfo.shotDanger ? 120 : 0, armSave, 0);
          if (armSave) rawSave.superArm = true;
          saveMv = tag(rawSave, 'cover');
        }

        const fireDrill = currentBest.slice();
        fireDrill[saverIdx] = saveMv;
        if (disruptIdx >= 0 && oppThreat) {
          const disB = ownBodies[disruptIdx], disS = superOf(disruptIdx);
          const armDis = closeGoalThreat && (disS === 'knockout' || disS === 'shockwave' || disS === 'colossus') ? disS : null;
          const chkMv = aim(disB, oppThreat.x + (oppThreat.vx || 0) * 0.15, oppThreat.y + (oppThreat.vy || 0) * 0.15, 225, armDis, 0);
          if (armDis) chkMv.superArm = true;
          fireDrill[disruptIdx] = tag(chkMv, 'check');

          const thirdIdx = nOwn === 3 ? (3 - saverIdx - disruptIdx) : otherActive(saverIdx, disruptIdx);
          const thirdB = thirdIdx >= 0 ? ownBodies[thirdIdx] : null, thirdS = thirdIdx >= 0 ? superOf(thirdIdx) : null;
          if (thirdB && !thirdB.stunned && !thirdB.carded) {
            const safeWingY = ball.y < RINK_CY ? RINK_TOP + 68 : RINK_BOTTOM - 68;
            if (behindBall(thirdB, ball, team) && !thirdB.holding) {
              fireDrill[thirdIdx] = tag(strike(thirdB, ball, RINK_CX, safeWingY, null, 0), 'clear');
            } else if (closeGoalThreat && thirdS === 'magnet' && Math.hypot(thirdB.x - ball.x, thirdB.y - ball.y) < 320) {
              const yk = aim(thirdB, ownGoal + (team ? -260 : 260), safeWingY, 250, 'magnet', 0);
              yk.superArm = true;
              fireDrill[thirdIdx] = tag(yk, 'magnet');
            } else if (threatInfo.oppReceiver) {
              const rx = threatInfo.oppReceiver.x, ry = threatInfo.oppReceiver.y;
              const jamX = Math.max(RINK_LEFT + 92, Math.min(RINK_RIGHT - 92, rx + (team ? 26 : -26)));
              fireDrill[thirdIdx] = tag(aim(thirdB, jamX, ry, 210, null, 0), 'check');
            } else {
              const backDoorX = ownGoal + (team ? -135 : 135);
              const backDoorY = ball.y < OG.mid ? OG.mid + 56 : OG.mid - 56;
              fireDrill[thirdIdx] = tag(aim(thirdB, backDoorX, backDoorY, 50, null, 0), 'cover');
            }
          }
        }
        defensivePlays.push(fireDrill);

        if (threatInfo.shotDanger && threatInfo.oppReceiver && disruptIdx >= 0) {
          const slotLock = fireDrill.slice();
          const recv = threatInfo.oppReceiver;
          const postX = saverAllowPocket ? (ownGoal + (team ? -40 : 40)) : cone.x;
          const postY = Math.max(OG.top + 24, Math.min(OG.bottom - 24, OG.mid + (recv.y - OG.mid) * 0.52));
          const slideMv = aim(saverB, postX, postY, 260, null, 0);
          slideMv.power = Math.max(slideMv.power, 0.88);
          slotLock[saverIdx] = tag(slideMv, 'cover');
          const disB = ownBodies[disruptIdx], disS = superOf(disruptIdx);
          const armSlot = (disS === 'knockout' || disS === 'shockwave' || disS === 'colossus') ? disS : null;
          const passMidX = Math.max(RINK_LEFT + 92, Math.min(RINK_RIGHT - 92, ball.x * 0.42 + recv.x * 0.58));
          const passMidY = ball.y * 0.35 + recv.y * 0.65;
          const lockMv = aim(disB, passMidX, passMidY, 260, armSlot, 0);
          lockMv.power = Math.max(lockMv.power, 0.92);
          if (armSlot) lockMv.superArm = true;
          slotLock[disruptIdx] = tag(lockMv, 'cover');
          defensivePlays.push(slotLock);
        }

        if (threatInfo.shotDanger && !incoming && disruptIdx >= 0) {
          const disB = ownBodies[disruptIdx], disS = superOf(disruptIdx);
          const armSplit = closeGoalThreat && (disS === 'stalwart' || disS === 'colossus') ? disS : null;
          const laneSplit = fireDrill.slice();
          const centerX = saverAllowPocket ? (ownGoal + (team ? -44 : 44)) : cone.x;
          const anchorDist = Math.hypot(saverB.x - centerX, saverB.y - OG.mid);
          laneSplit[saverIdx] = (!saverWarned && anchorDist < 20 && Math.hypot(saverB.vx || 0, saverB.vy || 0) < 45)
            ? tag({ ...GUARD, superArm: Boolean(closeGoalThreat && saverS === 'stalwart') }, 'guard')
            : tag(aim(saverB, centerX, OG.mid, 120, null, 0), 'cover');
          const bankBlock = Math.abs(ball.y - OG.mid) > 45 ? bestBankTargetY(ball, ownGoal, saverB.y, ownBodies) : null;
          let blockX, blockY;
          if (bankBlock) {
            blockX = Math.max(RINK_LEFT + 95, Math.min(RINK_RIGHT - 95, bankBlock.bounceX * 0.35 + ownGoal * 0.65));
            blockY = Math.max(RINK_TOP + 36, Math.min(RINK_BOTTOM - 36, bankBlock.wallY * 0.45 + OG.mid * 0.55));
          } else {
            const highCone = shotConePoint(ball.x, ball.y, team, 132);
            blockX = highCone.x;
            blockY = Math.max(OG.top + 12, Math.min(OG.bottom - 12, saverB.y >= OG.mid ? OG.mid - 28 : OG.mid + 28));
          }
          const splitMv = aim(disB, blockX, blockY, 150, armSplit, 0);
          if (armSplit) splitMv.superArm = true;
          laneSplit[disruptIdx] = tag(splitMv, 'cover');
          defensivePlays.push(laneSplit);
        }

        for (let clrIdx = 0; clrIdx < nOwn; clrIdx++) {
          if (clrIdx === saverIdx) continue;
          const clrB = ownBodies[clrIdx];
          if (clrB.stunned || clrB.carded || clrB.holding || !behindBall(clrB, ball, team)) continue;
          const wingY = ball.y < RINK_CY ? RINK_TOP + 72 : RINK_BOTTOM - 72;
          const outIdx = nOwn === 3 ? (3 - saverIdx - clrIdx) : otherActive(saverIdx, clrIdx);
          const outB = outIdx >= 0 ? ownBodies[outIdx] : null;
          const breakout = currentBest.slice();
          breakout[saverIdx] = smartCover;
          breakout[clrIdx] = M.cornerOf(P, ball.x, ball.y) !== null
            ? tag(rimAroundMove(clrB, ball, team, null), 'rim')
            : tag(strike(clrB, ball, RINK_CX + (team ? -135 : 135), wingY, null, 0), 'clear');
          if (outB && !outB.stunned && !outB.carded) {
            breakout[outIdx] = tag(aim(outB, RINK_CX + (team ? -175 : 175), wingY, 60, null, 0), 'receive');
          }
          defensivePlays.push(breakout);
          break;
        }
      }
    }
    let pushedDef = 0;
    if (highDanger && defensivePlays.length > 0) {
      plays.push(defensivePlays[0]);
      pushedDef = 1;
      if (threatInfo.shotDanger && defensivePlays.length > 1) {
        plays.push(defensivePlays[1]);
        pushedDef = 2;
      }
    }

    // 2. Screen-breaker check and shot, after urgent defensive plays.
    addScreen(!highDanger);

    // 3. Synchronized Tape-to-Tape Snap One-Timers + Open-Wing Lead Passes
    // On large rosters (>3), bound sender/receiver pairs to top 2 closest to ball & top 2 closest to attack goal.
    let senderIndices, receiverIndices;
    if (nOwn <= 3) {
      senderIndices = Array.from({ length: nOwn }, (_, i) => i);
      receiverIndices = senderIndices;
    } else {
      const byBall = Array.from({ length: nOwn }, (_, i) => i)
        .filter(i => !ownBodies[i].stunned && !ownBodies[i].holding && behindBall(ownBodies[i], ball, team))
        .sort((a, b) => Math.hypot(ownBodies[a].x - ball.x, ownBodies[a].y - ball.y) - Math.hypot(ownBodies[b].x - ball.x, ownBodies[b].y - ball.y));
      const byGoal = Array.from({ length: nOwn }, (_, i) => i)
        .filter(i => !ownBodies[i].stunned)
        .sort((a, b) => Math.hypot(ownBodies[a].x - atkGoal, ownBodies[a].y - AG.mid) - Math.hypot(ownBodies[b].x - atkGoal, ownBodies[b].y - AG.mid));
      senderIndices = byBall.slice(0, 2);
      receiverIndices = byGoal.slice(0, 3);
    }
    for (let si = 0; si < senderIndices.length; si++) {
      const i = senderIndices[si], sender = ownBodies[i];
      if (sender.stunned || sender.holding) continue;
      for (let ri = 0; ri < receiverIndices.length; ri++) {
        const j = receiverIndices[ri];
        if (i === j) continue;
        const receiver = ownBodies[j];
        if (receiver.stunned) continue;
        if (behindBall(sender, ball, team)) {
          const snapX = Math.max(RINK_LEFT + 100, Math.min(RINK_RIGHT - 100, receiver.x * 0.62 + atkGoal * 0.38));
          const snapY = Math.max(RINK_TOP + 50, Math.min(RINK_BOTTOM - 50, receiver.y * 0.8 + AG.mid * 0.2));
          const passMove = strike(sender, ball, snapX, snapY, null, 0, 560);
          const vSend0 = Math.max(120, passMove.power * P.launchSpeed(sender));
          const dSend = Math.max(0, Math.hypot(ball.x - sender.x, ball.y - sender.y) - sender.radius - ball.radius + 1);
          const vImp = Math.sqrt(Math.max(6400, vSend0 * vSend0 - 2 * sender.friction * dSend));
          const tSend = sender.friction > 0 ? Math.max(0, (vSend0 - vImp) / sender.friction) : dSend / vSend0;
          const mP = sender.mass || 3, mB = ball.mass || 1;
          const sHitR = P.ballHitRadius ? P.ballHitRadius(sender) : Math.max(sender.radius, sender.reach || sender.radius, 18);
          const sGap = Math.max(0, Math.hypot(ball.x - sender.x, ball.y - sender.y) - sHitR - ball.radius);
          const sProx = sGap < 4 * ball.radius ? Math.max(0, 1 - sGap / (4 * ball.radius)) : 0;
          const sBoost = (sProx > 0 && vImp >= (P.STRIKE_MIN_SPEED ?? 180))
            ? (sender.sizeMult || 1) ** (P.SIZE?.strike ?? -0.5) * (P.STRIKE_POWER ?? 0.5) * ((P.CLOSE_SPIN_GAIN ?? 2) - (P.STRIKE_GAIN ?? 1)) * sProx * sProx * (3 - 2 * sProx) * vImp
            : 0;
          const vPass0 = Math.max(180, Math.min((2 * mP / (mP + mB)) * vImp, (1.88 / (1 / mP + 1 / mB)) * (sender.power || 1) * vImp) + sBoost);
          const dPass = Math.hypot(snapX - ball.x, snapY - ball.y) || 1;
          const tPass = dPass / Math.max(140, vPass0 - 0.5 * (ball.friction ?? 85) * (dPass / vPass0));
          const vPassEnd = Math.max(100, vPass0 - (ball.friction ?? 85) * tPass);
          const pvx = ((snapX - ball.x) / dPass) * vPassEnd;
          const pvy = ((snapY - ball.y) / dPass) * vPassEnd;
          const tBall = Math.max(0.18, Math.min(1.6, tSend + tPass));
          const rContact = Math.max(receiver.radius, receiver.reach || receiver.radius, 18) + ball.radius - 2;
          const rGoalD = Math.hypot(atkGoal - snapX, aperture.y - snapY) || 1;
          const outSpeed = Math.max(420, vPassEnd * 1.45);
          const dvx = ((atkGoal - snapX) / rGoalD) * outSpeed - pvx * 0.85;
          const dvy = ((aperture.y - snapY) / rGoalD) * outSpeed - pvy * 0.85;
          const dvLen = Math.hypot(dvx, dvy) || 1;
          const rTargetX = snapX - (dvx / dvLen) * rContact;
          const rTargetY = snapY - (dvy / dvLen) * rContact;
          const virtBall = { ...ball, x: snapX, y: snapY, vx: pvx, vy: pvy, omega: 0, stickOffset: null };
          const recvMove = strike(receiver, virtBall, atkGoal, aperture.y, null, 0);
          const dRecv = Math.hypot(rTargetX - receiver.x, rTargetY - receiver.y);
          const maxVRecv = P.launchSpeed(receiver);
          if (maxVRecv > 0 && Math.hypot(receiver.vx || 0, receiver.vy || 0) <= 10) {
            const vSync = (dRecv + 14) / tBall + 0.5 * receiver.friction * tBall;
            recvMove.power = Math.max(0.25, Math.min(1, vSync / maxVRecv));
            recvMove.angle = Math.atan2(rTargetY - receiver.y, rTargetX - receiver.x);
          }
          const nextSnap = currentBest.slice();
          nextSnap[i] = tag(passMove, 'pass');
          nextSnap[j] = tag(recvMove, 'shoot');
          plays.push(nextSnap);

          const wx = Math.max(RINK_LEFT + 120, Math.min(RINK_RIGHT - 120, ball.x + (team ? -130 : 130)));
          const wy = ball.y < RINK_CY ? RINK_CY + 90 : RINK_CY - 90;
          const nextLead = currentBest.slice();
          nextLead[i] = tag(strike(sender, ball, wx, wy, null, 0), 'pass');
          nextLead[j] = tag(aim(receiver, wx, wy, 0, null, 0), 'receive');
          plays.push(nextLead);
        }
      }
    }

    for (let dp = pushedDef; dp < defensivePlays.length; dp++) {
      plays.push(defensivePlays[dp]);
    }

    // 4. Pack-Draft 2-Skater Breakaway
    let draftPlays = 0;
    for (let lIdx = 0; lIdx < nOwn && draftPlays < 4; lIdx++) {
      if (lIdx === defIdx) continue;
      const lead = ownBodies[lIdx], lMv = currentBest[lIdx];
      if (lead.stunned || !lMv || lMv.guard || lMv.power < 0.6) continue;
      const hCos = Math.cos(lMv.angle), hSin = Math.sin(lMv.angle);
      for (let tIdx = 0; tIdx < nOwn && draftPlays < 4; tIdx++) {
        if (tIdx === lIdx || tIdx === defIdx) continue;
        const trB = ownBodies[tIdx];
        if (trB.stunned) continue;
        const dx = lead.x - trB.x, dy = lead.y - trB.y, dist = Math.hypot(dx, dy);
        const gap = dist - lead.radius - trB.radius;
        if (gap > -5 && gap < 140 && (dx * hCos + dy * hSin) > dist * 0.5) {
          const draftMv = aim(trB, Math.max(RINK_LEFT + 35, Math.min(RINK_RIGHT - 35, lead.x + hCos * 210)), Math.max(RINK_TOP + 35, Math.min(RINK_BOTTOM - 35, lead.y + hSin * 210)), 250, null, 0);
          draftMv.power = Math.max(0.82, draftMv.power);
          const nextD = currentBest.slice();
          nextD[tIdx] = tag(draftMv, 'draft');
          plays.push(nextD);
          draftPlays++;
        }
      }
    }

    // 5. Two-Turn Setup Plays
    if (!aperture.open && screenBlk && !atkBody.stunned && !atkBody.holding && behindBall(atkBody, ball, team)) {
      const hitIdx = (supBody && !supBody.stunned) ? supIdx : (!defBody.stunned && !highDanger ? defIdx : -1);
      if (hitIdx >= 0) {
        const hitB = ownBodies[hitIdx], hitS = superOf(hitIdx);
        const blockerOp = screenBlk.body;
        const armHit = (hitS === 'knockout' || hitS === 'shockwave' || hitS === 'colossus') ? hitS : null;
        const hitMv = aim(hitB, blockerOp.x + (blockerOp.vx || 0) * 0.12, blockerOp.y + (blockerOp.vy || 0) * 0.12, 260, armHit, 0);
        if (armHit) hitMv.superArm = true;
        const slotX = atkGoal + (team ? 180 : -180);
        const slotY = blockerOp.y >= AG.mid ? AG.mid - 58 : AG.mid + 58;
        const chipMv = strike(atkBody, ball, slotX, slotY, null, 0);
        chipMv.power = Math.max(0.22, chipMv.power * 0.52);
        if (nOwn === 3) {
          const remIdx = 3 - atkIdx - hitIdx;
          const remMv = remIdx === defIdx ? smartCover : tag(aim(ownBodies[remIdx], slotX + (team ? 55 : -55), slotY, 40, null, 0), 'receive');
          plays.push(place3(remIdx, remMv, atkIdx, tag(chipMv, 'pass'), hitIdx, tag(hitMv, 'check')));
        } else {
          const edits = [atkIdx, tag(chipMv, 'pass'), hitIdx, tag(hitMv, 'check')];
          if (defIdx !== atkIdx && defIdx !== hitIdx) edits.push(defIdx, smartCover);
          plays.push(patchMoves(currentBest, edits));
        }
      }
    }

    if (supBody && Math.abs(ball.x - atkGoal) > 400 && !atkBody.stunned && !atkBody.holding && behindBall(atkBody, ball, team) && !supBody.stunned) {
      const spaceX = atkGoal + (team ? 215 : -215);
      const spaceY = supBody.y < AG.mid ? AG.mid - 78 : AG.mid + 78;
      const dumpMv = strike(atkBody, ball, spaceX, spaceY, null, 0);
      dumpMv.power = Math.max(0.28, dumpMv.power * 0.64);
      const runMv = aim(supBody, spaceX + (team ? 58 : -58), spaceY, 75, null, 0);
      if (nOwn === 3) {
        plays.push(place3(defIdx, smartCover, atkIdx, tag(dumpMv, 'pass'), supIdx, tag(runMv, 'receive')));
      } else {
        plays.push(patchMoves(currentBest, [defIdx, smartCover, atkIdx, tag(dumpMv, 'pass'), supIdx, tag(runMv, 'receive')]));
      }
    }

    return plays.filter(play => play.every(allowed));
  }

  function wobble(moves, sign) {
    const n = moves.length, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = moves[i];
      if (!p.power || p.guard) {
        out[i] = p;
      } else {
        const s = (i % 2 === 1) ? -sign : sign;
        out[i] = {
          angle: p.angle + s * WOBBLE.angle,
          power: Math.max(0, Math.min(1, p.power * (1 - s * WOBBLE.power))),
          spin: p.spin,
          superArm: p.superArm,
          guard: p.guard
        };
      }
    }
    return out;
  }

  return { options, place3, jointTeamPlays, superHelpsMove, wobble };
};
