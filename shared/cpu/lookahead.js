/* Selective Turn-2 / Turn-3 discounted look-ahead for Insane, Ububall God, and Ballistic. */
'use strict';
// Built once per world by ububall-cpu.js; K holds the world's physics, the match rules and every module built before this one.
module.exports = function build(K) {
  const {
    P, M, HOLD, GUARD, RINK_LEFT, RINK_RIGHT, RINK_TOP, RINK_BOTTOM, RINK_CX, RINK_CY,
    goalAt, SHOT_DRIVE, decided, contactRadius,
    behindBall, isPointBlank, teamRange, roles
  } = K;
  const { aim, strike, goalStrike } = K;
  const { shotConePoint, canOccupyCrease, goalPocketPoint, bestBankTargetY, timedGoalieIntercept, traceIncomingShot, scanGoalAperture } = K;
  const { legacy } = K;
  const { jointTeamPlays } = K;
  const { syncSlidesFromBodies, strikeAccess, coneCover, evaluateBodies, planBasinKey } = K;
  const { NN_MAX_INPUT_DIM, encodeState, decodePolicyPlans, forward } = K;

  const t2ObsBuf = new Float32Array(NN_MAX_INPUT_DIM);
  const t2PermBuf = [0, 1, 2, -1, -1, -1, -1, -1];

  function* runMultiTurnLookaheadSteps(ctx) {
    const {
      settings, evaluated, pulse, fullTurnTicks, state, team, classic,
      weights, tmw, maxGoal, ensureWobbled, responses, combineValues, pruneMargin, nnCtx,
      settledStates, planKey, checkCancel
    } = ctx;
    let { finalPool, simulations, ticks } = ctx;

    const lookaheadTop = settings.lookaheadTop || 0;
    if (lookaheadTop > 0 && evaluated > 4 && finalPool.length > 1) {
      const byB = new Map();
      for (let s = 0; s < finalPool.length; s++) {
        const entry = finalPool[s];
        const key = entry.basin || planBasinKey(entry.moves);
        entry.basin = key;
        const prev = byB.get(key);
        if (!prev || entry.value > prev.value) byB.set(key, entry);
      }
      const contenders = Array.from(byB.values()).sort((a, b) => b.value - a.value);
      while (contenders.length && !contenders[0].wobbled) {
        ensureWobbled(contenders[0]);
        contenders.sort((a, b) => b.value - a.value);
      }

      // Skip Turn-2 look-ahead when #1 already locks in a clean forced Turn-1 goal (>= 9,200) across all scenarios
      if (contenders.length > 1 && contenders[0].value < weights.goal * 0.92) {
        const t2Breadth = settings.lookaheadBreadth || 4;
        const t2Horizon = pulse ? fullTurnTicks : (settings.lookaheadTicks || 320);
        const extraPulseDepth = pulse ? Math.max(0, (settings.pulseDepth || 2) - 2) : 0;
        const maxT2Sims = settings.lookaheadBudget ?? (lookaheadTop * t2Breadth * 4);
        let t2SimsUsed = 0;
        const GAMMA_T2 = 0.60;

        function neuralContext(sNode, resolvingTurn) {
          return nnCtx && {
            ...nnCtx, stats: sNode.stats, scores: sNode.scores,
            roundTurns: (sNode.roundTurns || 0) + resolvingTurn,
            rules: sNode.rules, overtime: sNode.overtime || null,
            clock: (sNode.clock || 0) + (resolvingTurn ? fullTurnTicks : 0),
            turn: (sNode.turn || 1) + resolvingTurn,
            // Count this node's evaluations with the search's own context.
            counter: nnCtx.counter || nnCtx
          };
        }

        function buildTurn2Portfolio(sNode, side, cap, nodeNN = null) {
          const tr = teamRange(sNode.bodies, side);
          const sOwn = tr.start, sOwnCount = tr.count, sOpp = tr.oppStart, sOppCount = tr.oppCount;
          const sBall = sNode.bodies[tr.ball];
          const sAtkGoal = side ? RINK_LEFT : RINK_RIGHT;
          const sOwnGoal = RINK_LEFT + RINK_RIGHT - sAtkGoal;
          const sEnemies = sNode.bodies.slice(sOpp, sOpp + sOppCount);
          const sJobs = roles(sNode, side);
          const sAp = scanGoalAperture(sBall, sAtkGoal, sEnemies);
          const sCone = shotConePoint(sBall.x, sBall.y, side, 88);
          const sBallR = sBall.radius || 18;
          const portfolio = [];
          const seenKeys = new Set();

          const addPlay = play => {
            if (!play || portfolio.length >= cap) return;
            const k = planBasinKey(play);
            if (seenKeys.has(k)) return;
            seenKeys.add(k);
            portfolio.push(play);
          };
          const supKeyOf = idx => {
            const b = sNode.bodies[sOwn + idx];
            return (!classic && !b.stunned && (b.meter ?? 0) >= 100 && b.equippedSuper)
              ? b.equippedSuper.key?.toLowerCase()
              : null;
          };

          const base = legacy(sNode, side);
          addPlay(base);

          let defI = sJobs.indexOf('defend');
          if (defI < 0) defI = 0;
          const defB = sNode.bodies[sOwn + defI];
          const defWarned = Boolean(sNode.fouls?.crease?.[side]) && M.inCrease(P, defB, side);
          const lockdown = base.slice();
          if (!defB.stunned && !defB.carded) {
            const dSup = supKeyOf(defI);
            const sAllowPkt = canOccupyCrease(sNode, side, defI) || dSup === 'stalwart';
            const sIncoming = traceIncomingShot(sBall, side);
            if (sIncoming && sIncoming.crosses) {
              const armD = (dSup === 'stalwart' || dSup === 'colossus') ? dSup : null;
              const mvInc = timedGoalieIntercept(defB, sBall, sIncoming, side, sAllowPkt, armD);
              if (armD) mvInc.superArm = true;
              lockdown[defI] = mvInc;
            } else {
              const sAnchor = Math.abs(sBall.x - sOwnGoal) < 520 ? goalPocketPoint(sBall.x, sBall.y, side, sAllowPkt) : sCone;
              if (!defWarned && Math.hypot(defB.x - sAnchor.x, defB.y - sAnchor.y) < 24 && Math.hypot(defB.vx || 0, defB.vy || 0) < 45) {
                lockdown[defI] = { ...GUARD, superArm: Boolean(dSup === 'stalwart') };
              } else {
                const armD = (Math.abs(sBall.x - sOwnGoal) < 400 && (dSup === 'stalwart' || dSup === 'colossus')) ? dSup : null;
                const mvD = aim(defB, sAnchor.x, sAnchor.y, 0, armD, 0);
                if (armD) mvD.superArm = true;
                lockdown[defI] = mvD;
              }
            }
          }
          let enemyStriker = null, bestEnemyD = Infinity;
          for (let ei = 0; ei < sOppCount; ei++) {
            const eb = sEnemies[ei];
            if (eb.carded || eb.stunned) continue;
            const ed = Math.hypot(eb.x - sBall.x, eb.y - sBall.y) - (eb.holding ? 260 : 0) - (behindBall(eb, sBall, 1 - side) ? 70 : 0);
            if (ed < bestEnemyD) { bestEnemyD = ed; enemyStriker = eb; }
          }
          let chkI = -1, bestChkD = Infinity;
          for (let i = 0; i < sOwnCount; i++) {
            if (i === defI || sNode.bodies[sOwn + i].stunned) continue;
            const d = enemyStriker ? Math.hypot(sNode.bodies[sOwn + i].x - enemyStriker.x, sNode.bodies[sOwn + i].y - enemyStriker.y) : 999;
            if (d < bestChkD) { bestChkD = d; chkI = i; }
          }
          if (chkI >= 0 && enemyStriker) {
            const cb = sNode.bodies[sOwn + chkI], cSup = supKeyOf(chkI);
            const armC = (cSup === 'knockout' || cSup === 'shockwave' || cSup === 'colossus') ? cSup : null;
            const mvC = aim(cb, enemyStriker.x + (enemyStriker.vx || 0) * 0.14, enemyStriker.y + (enemyStriker.vy || 0) * 0.14, 220, armC, 0);
            if (armC) mvC.superArm = true;
            lockdown[chkI] = mvC;
          }
          addPlay(lockdown);

          const usePolicy = side === team ? settings.nnPolicy !== false : settings.nnOpponent !== false;
          // v2 specialists know three slots a side; v3/v4 models play any roster their rules cover.
          if (nodeNN?.model && (nodeNN.model.format >= 3 || (sOwnCount === 3 && sOppCount === 3)) && usePolicy && portfolio.length < cap) {
            syncSlidesFromBodies(sNode.bodies);
            encodeState(sNode, side, {
              format: nodeNN.model.format,
              skipRulesCopy: nodeNN.model.format === 4,
              skipZeroPad: nodeNN.model.format === 4,
              strikeOwn: strikeAccess(sNode.bodies, side, sBall.x, sBall.y, sBallR),
              strikeOther: strikeAccess(sNode.bodies, 1 - side, sBall.x, sBall.y, sBallR),
              coneOwn: coneCover(sNode.bodies, side, sBall.x, sBall.y, sNode.fouls),
              coneOther: coneCover(sNode.bodies, 1 - side, sBall.x, sBall.y, sNode.fouls)
            }, t2ObsBuf, t2PermBuf);
            const polRes = forward(t2ObsBuf, true, nodeNN.model, sNode.rules);
            if (polRes) addPlay(decodePolicyPlans(polRes.polOut, sNode, side, t2PermBuf, classic, 0));
          }

          const joint = jointTeamPlays(sNode, side, base, sJobs);
          let bestShooter = -1, bestShootD = Infinity, carrierI = -1;
          for (let i = 0; i < sOwnCount; i++) {
            const b = sNode.bodies[sOwn + i];
            if (b.stunned || b.carded) continue;
            if (b.holding) carrierI = i;
            if (behindBall(b, sBall, side)) {
              const d = Math.hypot(b.x - sBall.x, b.y - sBall.y);
              if (d < bestShootD) { bestShootD = d; bestShooter = i; }
            }
          }
          if (carrierI >= 0 && joint.length > 0) {
            addPlay(joint[0]);
          } else if (bestShooter >= 0) {
            const sb = sNode.bodies[sOwn + bestShooter], sSup = supKeyOf(bestShooter);
            const armS = (sSup === 'cannonball' || sSup === 'sticky' || sSup === 'ghost') ? sSup : null;
            const sG = goalAt(sAtkGoal);
            const snipeTargetY = !sAp.open && sAp.blocker ? (sAp.blocker.body.y >= sG.mid ? sG.top + 21 : sG.bottom - 21) : sAp.y;
            const gap = bestShootD - contactRadius(sb) - sBallR;
            const snipeSpin = !sAp.open && sAp.blocker
              ? -sAp.blocker.side * (side ? 1 : -1)
              : (isPointBlank(sb, sBall) ? ((snipeTargetY <= sG.mid ? -1 : 1) * (gap < 38 ? 1 : -1) * (side ? 1 : -1)) : 0);
            const gs = goalStrike(sb, sBall, sAtkGoal, snipeTargetY, armS, snipeSpin, SHOT_DRIVE, 0);
            const snipeMv = gs.valid
              ? { angle: gs.angle, power: gs.power, spin: gs.spin, superArm: gs.superArm, guard: false }
              : (() => { const fb = strike(sb, sBall, sAtkGoal, snipeTargetY, armS, snipeSpin, SHOT_DRIVE); fb.power = 1; if (armS) fb.superArm = true; return fb; })();
            const snipePlay = lockdown.slice();
            snipePlay[bestShooter] = snipeMv;
            if (!sAp.open && sAp.blocker && sOwnCount >= 2) {
              let brkI = sOwnCount === 3 ? (3 - defI - bestShooter) : -1;
              if (sOwnCount !== 3) {
                let bestBD = Infinity;
                for (let i = 0; i < sOwnCount; i++) {
                  if (i === defI || i === bestShooter || sNode.bodies[sOwn + i].stunned) continue;
                  const bd = Math.hypot(sNode.bodies[sOwn + i].x - sAp.blocker.body.x, sNode.bodies[sOwn + i].y - sAp.blocker.body.y);
                  if (bd < bestBD) { bestBD = bd; brkI = i; }
                }
              }
              if (brkI >= 0 && brkI < sOwnCount && brkI !== bestShooter && !sNode.bodies[sOwn + brkI].stunned) {
                const bb = sNode.bodies[sOwn + brkI], bSup = supKeyOf(brkI);
                const armB = (bSup === 'knockout' || bSup === 'shockwave' || bSup === 'colossus') ? bSup : null;
                const bMv = aim(bb, sAp.blocker.body.x, sAp.blocker.body.y, 230, armB, 0);
                if (armB) bMv.superArm = true;
                snipePlay[brkI] = bMv;
              }
            }
            addPlay(snipePlay);
          } else {
            for (let i = 0; i < sOwnCount; i++) {
              const b = sNode.bodies[sOwn + i];
              if (!b.stunned && supKeyOf(i) === 'magnet' && Math.hypot(b.x - sBall.x, b.y - sBall.y) < 330) {
                const mDrag = lockdown.slice();
                const dm = aim(b, sAtkGoal + (side ? 52 : -52), sAp.y, 310, 'magnet', 0);
                dm.superArm = true;
                mDrag[i] = dm;
                addPlay(mDrag);
                break;
              }
            }
          }

          if (bestShooter >= 0 && portfolio.length < cap) {
            const sb = sNode.bodies[sOwn + bestShooter];
            const oppJobs = roles(sNode, 1 - side);
            const oppDefI = oppJobs.indexOf('defend');
            const sG = goalAt(sAtkGoal);
            const oppGoalieY = sEnemies[oppDefI >= 0 ? oppDefI : 0]?.y ?? sG.mid;
            const bInfo = bestBankTargetY(sBall, sAtkGoal, oppGoalieY, sEnemies);
            const bSide = bInfo ? bInfo.wallSide : (sBall.y < RINK_CY ? -1 : 1);
            const bGoalY = bInfo ? bInfo.goalY : (bSide < 0 ? sG.mid + 24 : sG.mid - 24);
            const bankGs = goalStrike(sb, sBall, sAtkGoal, bGoalY, null, 0, SHOT_DRIVE, bSide);
            if (bankGs.valid) {
              const bankPlay = lockdown.slice();
              bankPlay[bestShooter] = { angle: bankGs.angle, power: bankGs.power, spin: bankGs.spin, superArm: false, guard: false };
              addPlay(bankPlay);
            }
          }
          // Only add all-guard fallback when ball is actually near our defensive half; otherwise prefer coordinated joint plays
          if (portfolio.length < cap && Math.abs(sBall.x - sOwnGoal) < 460) {
            const pureGuard = Array.from({ length: sOwnCount }, (_, i) => {
              const b = sNode.bodies[sOwn + i];
              if (b.stunned) return HOLD;
              if (Boolean(sNode.fouls?.crease?.[side]) && M.inCrease(P, b, side)) return lockdown[i];
              return GUARD;
            });
            addPlay(pureGuard);
          }
          for (let jp = 0; jp < joint.length && portfolio.length < cap; jp++) addPlay(joint[jp]);
          return portfolio;
        }

        function evalMultiTurn(sNode, remPulseDepth, cap) {
          const nodeNN = neuralContext(sNode, 1);
          const ourPlays = buildTurn2Portfolio(sNode, team, cap, nodeNN);
          const oppPlays = buildTurn2Portfolio(sNode, 1 - team, cap, nodeNN);
          const nOur = ourPlays.length, nOpp = oppPlays.length;
          const advancedVictory = M.victoryActive(sNode.rules);
          const nodeTicks = M.liveTurnTicks(sNode.rules, sNode.clock, sNode.overtime);
          const canDecS2 = !advancedVictory && !pulse && !sNode.fouls?.crease?.[0] && !sNode.fouls?.crease?.[1] && sNode.fouls?.corner === null;
          let bestRowVal = -Infinity;
          let bestSaddleState = null;

          for (let a = 0; a < nOur; a++) {
            const ourMv = ourPlays[a];
            let sumB = 0, minB = Infinity, pruned = false;
            let worstStateRow = null;
            for (let b = 0; b < nOpp; b++) {
              const oppMv = oppPlays[b];
              const mAll = team ? [...oppMv, ...ourMv] : [...ourMv, ...oppMv];
              let s2Touches = 0, hitDec2 = false;
              const watch2 = canDecS2 ? { collide({ a: ca, b: cb, speed }) { if (M.toucher(ca, cb, speed)) s2Touches++; } } : null;
              const checkDec2 = canDecS2 ? bodies2 => {
                if (s2Touches > 0 && decided(bodies2)) { hitDec2 = true; return true; }
                return false;
              } : null;
              if (checkCancel) checkCancel();
              const res2 = M.resolveTurn(P, sNode, mAll, {
                effects: false, fastSearch: true, fastTick: true, ticks: pulse ? nodeTicks : t2Horizon,
                decided: checkDec2, watch: watch2, preservePartial: !pulse
              });
              simulations++;
              t2SimsUsed++;
              const tDone2 = res2.replay.ticks;
              ticks += tDone2;
              const eb2 = res2.state.bodies;
              const partial2 = !pulse && !hitDec2 && res2.replay.goal === null && tDone2 < nodeTicks && !P.settled(eb2);
              const v = advancedVictory && res2.state.phase === 'over'
                ? weights.goal * (res2.state.winner === null ? 0 : res2.state.winner === team ? 1 : -1)
                : evaluateBodies(eb2, res2.state.fouls, team, res2.replay.goal, weights, 0, null, false, tmw, partial2, pulse, nodeNN);
              sumB += v;
              if (v < minB) {
                minB = v;
                worstStateRow = res2.state.phase !== 'over' && res2.replay.goal === null ? res2.state : null;
              }

              if (b + 1 < nOpp && bestRowVal > -Infinity) {
                const rem = nOpp - (b + 1);
                const upper = ((sumB + rem * maxGoal) / nOpp) * (1 - settings.risk) + Math.min(minB, maxGoal) * settings.risk;
                if (upper < bestRowVal - 15) {
                  pruned = true;
                  break;
                }
              }
            }
            if (!pruned) {
              const rowVal = (sumB / nOpp) * (1 - settings.risk) + minB * settings.risk;
              if (rowVal > bestRowVal) {
                bestRowVal = rowVal;
                bestSaddleState = worstStateRow;
              }
            }
          }

          if (pulse && remPulseDepth > 0 && t2SimsUsed + 4 <= maxT2Sims && bestSaddleState && Math.abs(bestRowVal) < weights.goal * 0.55) {
            const v3 = evalMultiTurn(bestSaddleState, remPulseDepth - 1, 2);
            const clampedV3 = Math.max(-weights.goal * 0.94, Math.min(weights.goal * 0.94, v3));
            bestRowVal = (1 - GAMMA_T2) * bestRowVal + GAMMA_T2 * clampedV3;
          }
          return bestRowVal;
        }

        function bridgeAndEvalTurn2(moves, oppMoves, rawV1, rIdx = -1) {
          if (t2SimsUsed >= maxT2Sims || rawV1 >= weights.goal * 0.90 || rawV1 <= -weights.goal * 0.85) {
            return { blended: rawV1, delta: 0 };
          }
          // Reuse already-settled Turn-1 state from Stage 1-6 when available (100% of Pulse rollouts & settled Standard rollouts!)
          let s2 = (rIdx >= 0 && settledStates && planKey) ? settledStates.get(planKey(moves, rIdx)) : undefined;
          let bridgeGoal = null;
          if (!s2) {
            const bridgeMoves = team ? [...oppMoves, ...moves] : [...moves, ...oppMoves];
            const bridgeTicks = pulse ? fullTurnTicks : Math.min(fullTurnTicks, 1680);
            if (checkCancel) checkCancel();
            const res1 = M.resolveTurn(P, state, bridgeMoves, {
              effects: false, fastSearch: true, fastTick: true, ticks: bridgeTicks,
              decided: null, preservePartial: false
            });
            simulations++;
            t2SimsUsed++;
            ticks += res1.replay.ticks;
            bridgeGoal = res1.replay.goal;
            s2 = res1.state;
          } else if (s2.phase === 'goal') {
            bridgeGoal = s2.scores[team] > state.scores[team] ? team : (1 - team);
          }

          if (M.victoryActive(s2.rules) && s2.phase === 'over') return { blended: rawV1, delta: 0 };
          if (bridgeGoal !== null) {
            const settledGoalVal = bridgeGoal === team ? weights.goal : -weights.goal;
            return { blended: settledGoalVal, delta: settledGoalVal - rawV1 };
          }
          if (s2.winner !== null) {
            return { blended: rawV1, delta: 0 };
          }
          const v1Settled = evaluateBodies(s2.bodies, s2.fouls, team, null, weights, 0, null, false, tmw, false, pulse, neuralContext(s2, 0));
          const v2 = evalMultiTurn(s2, extraPulseDepth, t2Breadth);
          const clampedV2 = Math.max(-weights.goal * 0.96, Math.min(weights.goal * 0.96, v2));
          const swing = clampedV2 - v1Settled;
          const absSwing = Math.abs(swing);
          const isTactical = Math.abs(clampedV2) >= 2200 || absSwing >= 130;
          const gain = isTactical ? GAMMA_T2 : 0.18;
          const settledShift = pulse ? 0 : (v1Settled - rawV1) * 0.5;
          const delta = settledShift + gain * swing;
          return { blended: rawV1 + delta, delta };
        }

        let bestAfterT2 = -Infinity;
        function applyTurn2ToCandidate(cand, allowPrune, rankIdx = 0) {
          if (!cand || cand.t2Checked || !cand.values || !cand.values.length) return;
          ensureWobbled(cand);
          cand.t2Checked = true;
          if (allowPrune && bestAfterT2 > -Infinity && cand.value + weights.goal * 0.58 < bestAfterT2 - pruneMargin) {
            return;
          }
          let worstIdx = 0;
          for (let r = 1; r < cand.values.length; r++) {
            if (cand.values[r] < cand.values[worstIdx]) worstIdx = r;
          }
          const bWorst = bridgeAndEvalTurn2(cand.moves, responses[worstIdx] || responses[0], cand.values[worstIdx], worstIdx);
          let b0 = null;
          if (worstIdx !== 0 && t2SimsUsed + 6 <= maxT2Sims && ((settings.godBridgeDual && rankIdx < 2) || bWorst.delta > 350 || cand.values[0] >= weights.goal * 0.70)) {
            b0 = bridgeAndEvalTurn2(cand.moves, responses[0], cand.values[0], 0);
          }

          const nextVals = cand.values.slice();
          nextVals[worstIdx] = bWorst.blended;
          if (b0) nextVals[0] = b0.blended;

          const consDelta = b0 ? Math.min(b0.delta, bWorst.delta) : bWorst.delta;
          if (consDelta > 0) {
            for (let r = 0; r < nextVals.length; r++) {
              if (r === worstIdx || (b0 && r === 0)) continue;
              if (Math.abs(nextVals[r]) < weights.goal * 0.70) {
                nextVals[r] += consDelta * 0.85;
              }
            }
          }
          cand.values = nextVals;
          cand.value = combineValues(nextVals, cand.fit);
          if (cand.value > bestAfterT2) bestAfterT2 = cand.value;
        }

        const nInspect = Math.min(contenders.length, lookaheadTop);
        for (let idx = 0; idx < nInspect; idx++) {
          yield;
          applyTurn2ToCandidate(contenders[idx], idx > 0, idx);
        }
        contenders.sort((a, b) => b.value - a.value);

        let extraChecks = 0;
        while (contenders.length && !contenders[0].t2Checked && t2SimsUsed < maxT2Sims && extraChecks < 2) {
          yield;
          extraChecks++;
          applyTurn2ToCandidate(contenders[0], false);
          contenders.sort((a, b) => b.value - a.value);
        }
      }
      finalPool = contenders;
    }

    return { finalPool, simulations, ticks };
  }

  function runMultiTurnLookahead(ctx) {
    const gen = runMultiTurnLookaheadSteps(ctx);
    for (;;) {
      const step = gen.next();
      if (step.done) return step.value;
    }
  }

  return { runMultiTurnLookahead, runMultiTurnLookaheadSteps };
};
