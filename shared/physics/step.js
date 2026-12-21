'use strict';
// One 240 Hz tick of one world's physics (constants.js `build`).
module.exports = function build(C, X) {
  const {
    rink, option, DT, SUBSTEPS, BASE_LAUNCH_SPEED, SKATER_CURVE, AIR_DRAG, SPIN_DECAY, BALL_SPIN_DECAY, SETTLED_SPIN_DECAY, TRUE_GLIDE, HEAT, FIRE_TICKS, HOT_DRIVE, TAILGATE, DRIBBLE, TAILGATE_MIN_LEAD2, TAILGATE_MIN_FOLLOW2, bodyKE, scratchV2, scratchSpeed, skaterDraftAt, tailgateFactor, ballOnFire, ballCurveFactor, countSlowing, SUPER, ballHitRadius, syncEffectiveStats, setStriker, clearStriker, emitCollide, getResolved, getBallResolved, holder
  } = C;
  const { walls, triggerShockwave, triggerIronShockwave, endSuper, collide } = X;
  const LG = rink.goals[0], RG = rink.goals[1];

  let spareRadii = new Float64Array(17), spareDrafts = new Float64Array(17);
  let spareFlags = new Uint8Array(17), spareSlow = new Uint8Array(17);
  let islandPeak = new Float64Array(17), islandCannon = new Uint8Array(17);
  let sparePre = {
    x: new Float64Array(17), y: new Float64Array(17),
    vx: new Float64Array(17), vy: new Float64Array(17),
    omega: new Float64Array(17), rot: new Float64Array(17)
  };
  let shockOpp = new Array(16), shockD = new Float64Array(16), shockDx = new Float64Array(16), shockDy = new Float64Array(16);
  const stalwartHitSet = new Set();

  function segMinDist2(dx0, dy0, dx1, dy1) {
    const rx = dx1 - dx0, ry = dy1 - dy0;
    const r2 = rx * rx + ry * ry;
    if (r2 <= 1e-12) return dx1 * dx1 + dy1 * dy1;
    const t = -(dx0 * rx + dy0 * ry) / r2;
    const u = t <= 0 ? 0 : (t >= 1 ? 1 : t);
    const cx = dx0 + rx * u, cy = dy0 + ry * u;
    return cx * cx + cy * cy;
  }

  // Returns 0 when inside clean interior ice, 2 when a wall/post/net impact needs 16x substepping,
  // and 1 when near/overlapping a boundary without inward velocity (needs 1x depenetration check).
  function bodyWallStepMode(b, x0, y0, stdRink) {
    const r = b.radius, x1 = b.x, y1 = b.y;
    if (stdRink && r <= 90 && x0 >= 150 && x1 >= 150 && x0 <= 850 && x1 <= 850 &&
        y0 >= 60 + r && y1 >= 60 + r && y0 <= 540 - r && y1 <= 540 - r) return 0;
    const k = rink;
    if (x1 >= k.left + r && x1 <= k.right - r && y1 >= k.top + r && y1 <= k.bottom - r &&
        ((x1 >= k.left + k.corner && x1 <= k.right - k.corner) || (y1 >= k.top + k.corner && y1 <= k.bottom - k.corner)) &&
        x0 >= k.left + r && x0 <= k.right - r) return 0;
    if (b.vx === 0 && b.vy === 0) return 1;
    const inLeftPocket = (y1 > LG.top && y1 < LG.bottom) || (y0 > LG.top && y0 < LG.bottom) || (x1 < k.left && y1 > LG.top - r && y1 < LG.bottom + r);
    const inRightPocket = (y1 > RG.top && y1 < RG.bottom) || (y0 > RG.top && y0 < RG.bottom) || (x1 > k.right && y1 > RG.top - r && y1 < RG.bottom + r);

    if (inLeftPocket) {
      if (x1 < k.left - LG.depth + r && b.vx < 0) return 2;
      if (x1 < k.left) {
        if ((y1 < LG.top + r && b.vy < 0) || (y1 > LG.bottom - r && b.vy > 0)) return 2;
      } else if (Math.min(x0, x1) < k.left + r) {
        for (let pi = 0; pi < 2; pi++) {
          const py = pi === 0 ? LG.top : LG.bottom;
          const dx0 = k.left - x0, dy0 = py - y0, dx1 = k.left - x1, dy1 = py - y1;
          if (segMinDist2(dx0, dy0, dx1, dy1) < r * r && (dx0 * dx0 + dy0 * dy0 >= r * r || b.vx * dx1 + b.vy * dy1 > 0)) return 2;
        }
      }
    } else if (x1 < k.left + r && b.vx < 0) {
      return 2;
    }

    if (inRightPocket) {
      if (x1 > k.right + RG.depth - r && b.vx > 0) return 2;
      if (x1 > k.right) {
        if ((y1 < RG.top + r && b.vy < 0) || (y1 > RG.bottom - r && b.vy > 0)) return 2;
      } else if (Math.max(x0, x1) > k.right - r) {
        for (let pi = 0; pi < 2; pi++) {
          const py = pi === 0 ? RG.top : RG.bottom;
          const dx0 = k.right - x0, dy0 = py - y0, dx1 = k.right - x1, dy1 = py - y1;
          if (segMinDist2(dx0, dy0, dx1, dy1) < r * r && (dx0 * dx0 + dy0 * dy0 >= r * r || b.vx * dx1 + b.vy * dy1 > 0)) return 2;
        }
      }
    } else if (x1 > k.right - r && b.vx > 0) {
      return 2;
    }

    const insidePocket = (x1 < k.left && inLeftPocket) || (x1 > k.right && inRightPocket);
    if (!insidePocket) {
      if ((y1 < k.top + r && b.vy < 0) || (y1 > k.bottom - r && b.vy > 0)) return 2;
      const cx = x1 < k.left + k.corner ? k.left + k.corner : (x1 > k.right - k.corner ? k.right - k.corner : NaN);
      const cy = y1 < k.top + k.corner ? k.top + k.corner : (y1 > k.bottom - k.corner ? k.bottom - k.corner : NaN);
      if (cx === cx && cy === cy) {
        const dx = x1 - cx, dy = y1 - cy, d2 = dx * dx + dy * dy, limit = k.corner - r;
        if ((limit < 0 || d2 > limit * limit) && (b.vx * dx + b.vy * dy > 0)) return 2;
      }
    }
    return 1;
  }

  // Marks each body in `flags`: 2 when its swept wall or body contact needs 16x substeps, 1 when a
  // passive overlap, boundary or Sticky carrier needs one resolveContacts pass, 0 in clean free flight.
  // Returns the highest mark.
  function classifyContactStep(bodies, count, std7, ball, skaterEnd, ballIdx, stdRink, preX, preY, preVx, preVy, hit, host, flags) {
    let mode = 0;
    for (let i = 0; i < count; i++) {
      const wm = bodyWallStepMode(bodies[i], preX[i], preY[i], stdRink);
      flags[i] = wm;
      if (wm > mode) mode = wm;
    }
    if (host && ball) {
      const hi = bodies.indexOf(host);
      if (flags[hi] < 1) flags[hi] = 1;
      if (flags[ballIdx] < 1) flags[ballIdx] = 1;
      if (mode < 1) mode = 1;
    }
    for (let i = 0; i < skaterEnd; i++) {
      if (!std7 && i === ballIdx) continue;
      const a = bodies[i];
      if (a.carded) continue;
      const ax0 = preX[i], ay0 = preY[i], ax1 = a.x, ay1 = a.y, ar = a.radius;
      const avx0 = preVx[i], avy0 = preVy[i];
      for (let j = i + 1; j < skaterEnd; j++) {
        if (!std7 && j === ballIdx) continue;
        const c = bodies[j];
        if (c.carded) continue;
        if (a.team !== c.team && (a.superActive === 'ghost' || c.superActive === 'ghost')) continue;
        const reach = ar + c.radius;
        const dx0 = c.x - ax1, dy0 = c.y - ay1;
        const sx0 = preX[j] - ax0, sy0 = preY[j] - ay0;
        if ((sx0 > reach && dx0 > reach) || (sx0 < -reach && dx0 < -reach) ||
            (sy0 > reach && dy0 > reach) || (sy0 < -reach && dy0 < -reach)) continue;
        const r2 = reach * reach;
        if (segMinDist2(sx0, sy0, dx0, dy0) <= r2) {
          const m = (sx0 * sx0 + sy0 * sy0 > r2 ||
              (dx0 - sx0) * sx0 + (dy0 - sy0) * sy0 < 0 ||
              (preVx[j] - avx0) * sx0 + (preVy[j] - avy0) * sy0 < 0) ? 2 : 1;
          if (flags[i] < m) flags[i] = m;
          if (flags[j] < m) flags[j] = m;
          if (m > mode) mode = m;
        }
      }
    }
    if (ball) {
      const bh = hit[ballIdx], bx0 = preX[ballIdx], by0 = preY[ballIdx], bx1 = ball.x, by1 = ball.y;
      const bvx0 = preVx[ballIdx], bvy0 = preVy[ballIdx];
      for (let i = 0; i < skaterEnd; i++) {
        if (!std7 && i === ballIdx) continue;
        const s = bodies[i];
        if (s.carded || s.holding) continue;
        const reach = hit[i] + bh;
        const sx0 = bx0 - preX[i], sy0 = by0 - preY[i];
        const dx1 = bx1 - s.x, dy1 = by1 - s.y;
        if ((sx0 > reach && dx1 > reach) || (sx0 < -reach && dx1 < -reach) ||
            (sy0 > reach && dy1 > reach) || (sy0 < -reach && dy1 < -reach)) continue;
        const r2 = reach * reach;
        if (segMinDist2(sx0, sy0, dx1, dy1) <= r2) {
          const m = (sx0 * sx0 + sy0 * sy0 > r2 ||
              (dx1 - sx0) * sx0 + (dy1 - sy0) * sy0 < 0 ||
              (bvx0 - preVx[i]) * sx0 + (bvy0 - preVy[i]) * sy0 < 0) ? 2 : 1;
          if (flags[i] < m) flags[i] = m;
          if (flags[ballIdx] < m) flags[ballIdx] = m;
          if (m > mode) mode = m;
        }
      }
    }
    return mode;
  }

  // Grows each substepped island (flags === 2) to every body whose swept box this tick comes within
  // ISLAND_MARGIN plus its island's transferred-travel bound (so a stationary ball or skater struck
  // early in the tick pulls in defenders behind it, without leaking speed across separate islands),
  // plus the ball and its Sticky carrier together, and any skater inside an active Iron Save blast
  // when a guarding skater and the ball are both in the island.
  const ISLAND_MARGIN = 2;
  const ironBlastRadius = option('mechanics.iron.blastRadius', 85);
  function expandIsland(bodies, count, flags, preX, preY, hit, ballIdx, hostIdx) {
    if (islandPeak.length < count) {
      islandPeak = new Float64Array(count);
      islandCannon = new Uint8Array(count);
    }
    for (let i = 0; i < count; i++) {
      islandPeak[i] = Math.abs(bodies[i].x - preX[i]) + Math.abs(bodies[i].y - preY[i]);
      islandCannon[i] = bodies[i].superActive === 'cannonball' ? 1 : 0;
    }
    for (let grew = true; grew;) {
      grew = false;
      if (hostIdx >= 0 && ballIdx >= 0 && (flags[hostIdx] === 2 || flags[ballIdx] === 2)) {
        if (flags[hostIdx] !== 2 || flags[ballIdx] !== 2) {
          flags[hostIdx] = flags[ballIdx] = 2; grew = true;
        }
        if (islandPeak[hostIdx] > islandPeak[ballIdx]) { islandPeak[ballIdx] = islandPeak[hostIdx]; grew = true; }
        else if (islandPeak[ballIdx] > islandPeak[hostIdx]) { islandPeak[hostIdx] = islandPeak[ballIdx]; grew = true; }
        if (islandCannon[hostIdx] > islandCannon[ballIdx]) { islandCannon[ballIdx] = 1; grew = true; }
        else if (islandCannon[ballIdx] > islandCannon[hostIdx]) { islandCannon[hostIdx] = 1; grew = true; }
      }
      const ballIn = ballIdx >= 0 && flags[ballIdx] === 2;
      for (let i = 0; i < count; i++) {
        if (flags[i] !== 2) continue;
        const a = bodies[i];
        const mult = i === ballIdx ? (islandCannon[i] ? 3.2 : 2.2) : 1.6;
        const baseR = (a.radius > hit[i] ? a.radius : hit[i]) + islandPeak[i] * mult + ISLAND_MARGIN;
        const ar = (ballIn && a.guarding && ironBlastRadius > baseR) ? ironBlastRadius : baseR;
        const ax0 = Math.min(preX[i], a.x) - ar, ax1 = Math.max(preX[i], a.x) + ar;
        const ay0 = Math.min(preY[i], a.y) - ar, ay1 = Math.max(preY[i], a.y) + ar;
        for (let j = 0; j < count; j++) {
          if (j === i) continue;
          const c = bodies[j], cr = c.radius > hit[j] ? c.radius : hit[j];
          if (Math.min(preX[j], c.x) - cr > ax1 || Math.max(preX[j], c.x) + cr < ax0 ||
              Math.min(preY[j], c.y) - cr > ay1 || Math.max(preY[j], c.y) + cr < ay0) continue;
          if (flags[j] !== 2) { flags[j] = 2; grew = true; }
          if (islandPeak[i] > islandPeak[j]) { islandPeak[j] = islandPeak[i]; grew = true; }
          else if (islandPeak[j] > islandPeak[i]) { islandPeak[i] = islandPeak[j]; grew = true; }
          if (islandCannon[i] > islandCannon[j]) { islandCannon[j] = 1; grew = true; }
          else if (islandCannon[j] > islandCannon[i]) { islandCannon[i] = 1; grew = true; }
        }
      }
    }
  }

  // Whether body i takes part in a masked pass: everything without a mask, else the island (inside)
  // or the rest of the rink (!inside).
  function picked(mask, inside, i) {
    return mask === null || (mask[i] === 2) === inside;
  }

  function advanceBallHeatTick(ball, checkSustain = true) {
    if (ball && (ball.vx !== 0 || ball.vy !== 0 || ball.pace || ball.onFire || ball.fireTicks)) {
      const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
      const share = ball.pace / BASE_LAUNCH_SPEED;
      if (ball.onFire) {
        if (checkSustain && share <= HEAT.sustain) { ball.onFire = false; ball.fireTicks = 0; }
      } else {
        if (fireEnabled && share > HEAT.fire) ball.fireTicks = Math.min(FIRE_TICKS, (ball.fireTicks || 0) + 1);
        else if (share <= HEAT.sustain) ball.fireTicks = 0;
        if (fireEnabled && ball.fireTicks >= FIRE_TICKS && speed > HEAT.fire * BASE_LAUNCH_SPEED) ball.onFire = true;
      }
    }
  }

  const fireEnabled = option('mechanics.fire.enabled', true);
  const draftEnabled = option('mechanics.drafting.enabled', true);
  const dribbleEnabled = option('mechanics.dribble.enabled', true);
  const baseUbuGrip = option('ubu.grip', .3) || .3;
  const strikeSpinCap = option('contact.strikeSpinCap', 24);
  // Moves the bodies one dt. `mask` limits it to the substepped island; `slow` marks bodies whose linear
  // motion had settled at the start of the tick, which lose spin at SETTLED_SPIN_DECAY.
  function integrateMotionAndFriction(bodies, dt, std7, ball, skaterEnd, ballIdx, host, slow, drafts, mask = null) {
    const ballOn = ball !== undefined && ball !== null && (mask === null || mask[ballIdx] === 2);
    for (let i = 0; i < skaterEnd; i++) {
      if (mask !== null && mask[i] !== 2) continue;
      const b = bodies[i];
      if (!std7 && b === ball) {
        if (host) continue;
        if (b.vx === 0 && b.vy === 0 && b.omega === 0) continue;
        if (b.omega !== 0) {
          if (b.vx !== 0 || b.vy !== 0) {
            const angle = b.omega * ballCurveFactor(b) * dt, cos = Math.cos(angle), sin = Math.sin(angle), vx = b.vx;
            b.vx = vx * cos - b.vy * sin; b.vy = vx * sin + b.vy * cos;
          }
          b.rotation += b.omega * dt;
          b.omega = Math.sign(b.omega) * Math.max(0, Math.abs(b.omega) - (slow !== null && slow[i] ? SETTLED_SPIN_DECAY : BALL_SPIN_DECAY) * dt);
        }
        if (b.vx !== 0 || b.vy !== 0) { b.x += b.vx * dt; b.y += b.vy * dt; }
        continue;
      }
      if (b.vx === 0 && b.vy === 0 && b.omega === 0) continue;
      if (b.omega !== 0) {
        if (b.vx !== 0 || b.vy !== 0) {
          let curve;
          if (b.launchSpin && b.omega * b.launchSpin > 0) {
            curve = b.curveFactor ?? SKATER_CURVE;
          } else {
            const cm = b.curveMult || 1;
            curve = ((b.curveFactor ?? SKATER_CURVE) / cm) * TRUE_GLIDE.involuntaryCurve / (cm > 1 ? cm : 1);
          }
          const angle = b.omega * curve * dt, cos = Math.cos(angle), sin = Math.sin(angle), vx = b.vx;
          b.vx = vx * cos - b.vy * sin; b.vy = vx * sin + b.vy * cos;
        }
        b.rotation += b.omega * dt;
        b.omega = Math.sign(b.omega) * Math.max(0, Math.abs(b.omega) - (slow !== null && slow[i] ? SETTLED_SPIN_DECAY : SPIN_DECAY) * dt);
      }
      if (b.vx !== 0 || b.vy !== 0) {
        b.x += b.vx * dt; b.y += b.vy * dt;
      }
    }
    if (std7 && ballOn && !host && (ball.vx !== 0 || ball.vy !== 0 || ball.omega !== 0)) {
      if (ball.omega !== 0) {
        if (ball.vx !== 0 || ball.vy !== 0) {
          const angle = ball.omega * ballCurveFactor(ball) * dt, cos = Math.cos(angle), sin = Math.sin(angle), vx = ball.vx;
          ball.vx = vx * cos - ball.vy * sin; ball.vy = vx * sin + ball.vy * cos;
        }
        ball.rotation += ball.omega * dt;
        ball.omega = Math.sign(ball.omega) * Math.max(0, Math.abs(ball.omega) - (slow !== null && slow[ballIdx] ? SETTLED_SPIN_DECAY : BALL_SPIN_DECAY) * dt);
      }
      if (ball.vx !== 0 || ball.vy !== 0) {
        ball.x += ball.vx * dt; ball.y += ball.vy * dt;
      }
    }

    for (let i = 0; i < skaterEnd; i++) {
      if (mask !== null && mask[i] !== 2) continue;
      const b = bodies[i];
      if (!std7 && b === ball) {
        if (host) {
          const off = b.stickOffset || { x: host.radius + b.radius, y: 0 };
          b.x = host.x + off.x; b.y = host.y + off.y;
          b.vx = host.vx; b.vy = host.vy; b.omega = host.omega;
        } else if (b.vx !== 0 || b.vy !== 0) {
          const speed2 = b.vx * b.vx + b.vy * b.vy, decel = (b.friction + AIR_DRAG * speed2) * dt;
          if (speed2 <= decel * decel) { b.vx = b.vy = 0; }
          else { const sp = Math.sqrt(speed2), f = Math.max(0, sp - decel) / sp; b.vx *= f; b.vy *= f; }
        }
        continue;
      }
      if (b.vx !== 0 || b.vy !== 0) {
        const draft = drafts ? drafts[i] : 0;
        const carrying = b.holding ? SUPER.carryFriction : (b.superActive === 'stalwart' ? SUPER.stalwartFriction : 1);
        const effFriction = draft > 0 ? b.friction * carrying * (1 - TAILGATE.frictionCut * draft) : b.friction * carrying;
        const speed2 = b.vx * b.vx + b.vy * b.vy, deceleration = effFriction * dt;
        if (speed2 <= deceleration * deceleration) {
          b.vx = b.vy = 0;
        } else {
          const speed = Math.sqrt(speed2);
          const factor = Math.max(0, speed - deceleration) / speed;
          b.vx *= factor; b.vy *= factor;
        }
      }
    }
    if (std7 && ballOn) {
      if (host) {
        const off = ball.stickOffset || { x: host.radius + ball.radius, y: 0 };
        ball.x = host.x + off.x; ball.y = host.y + off.y;
        ball.vx = host.vx; ball.vy = host.vy; ball.omega = host.omega;
      } else if (ball.vx !== 0 || ball.vy !== 0) {
        const speed2 = ball.vx * ball.vx + ball.vy * ball.vy, deceleration = (ball.friction + AIR_DRAG * speed2) * dt;
        if (speed2 <= deceleration * deceleration) {
          ball.vx = ball.vy = 0;
        } else {
          const speed = Math.sqrt(speed2);
          const factor = Math.max(0, speed - deceleration) / speed;
          ball.vx *= factor; ball.vy *= factor;
        }
      }
    }
    if (dribbleEnabled && ballOn && !host && !ballOnFire(ball) &&
        ball.strikerTeam >= 0 && ball.strikerSlot >= 0 && (ball.vx !== 0 || ball.vy !== 0)) {
      const bSpeed2 = ball.vx * ball.vx + ball.vy * ball.vy;
      const maxW = DRIBBLE.wakeMaxSpeed;
      if (bSpeed2 > 0 && bSpeed2 <= maxW * maxW) {
        let carrier = null;
        for (let i = 0; i < skaterEnd; i++) {
          const s = bodies[i];
          if (!std7 && s === ball) continue;
          if (s.team === ball.strikerTeam && s.slot === ball.strikerSlot) { carrier = s; break; }
        }
        if (carrier && !carrier.carded && !carrier.stunned && !carrier.holding) {
          const dx = ball.x - carrier.x, dy = ball.y - carrier.y;
          const d = Math.hypot(dx, dy);
          const gap = d - ballHitRadius(carrier) - ball.radius;
          if (gap >= -2 && gap < DRIBBLE.wakeMaxGap) {
            let contested = false;
            for (let i = 0; i < skaterEnd; i++) {
              const opp = bodies[i];
              if (!std7 && opp === ball) continue;
              if (opp.team !== carrier.team && !opp.carded) {
                const odx = opp.x - ball.x, ody = opp.y - ball.y;
                const oLim = ballHitRadius(opp) + ball.radius + 18;
                if (odx * odx + ody * ody <= oLim * oLim) { contested = true; break; }
              }
            }
            if (!contested) {
              const bSpeed = Math.sqrt(bSpeed2);
              const uSpeed = Math.hypot(carrier.vx, carrier.vy);
              if (bSpeed > uSpeed) {
                const uAlign = uSpeed > 1 ? (ball.vx * carrier.vx + ball.vy * carrier.vy) / (bSpeed * uSpeed) : 1;
                const aheadAlign = d > 1e-3 ? (dx * ball.vx + dy * ball.vy) / (d * bSpeed) : 1;
                if (uAlign >= .35 && aheadAlign >= 0) {
                  const prox = 1 - Math.max(0, gap) / DRIBBLE.wakeMaxGap;
                  const gripMult = (carrier.grip || baseUbuGrip) / baseUbuGrip;
                  const excessFric = Math.max(0, carrier.friction - ball.friction);
                  const gapBrake = (bSpeed - uSpeed) * 3.5;
                  const extraDecel = (excessFric + gapBrake) * DRIBBLE.wakeDrag * prox * Math.sqrt(gripMult) * dt;
                  const nextSpeed = Math.max(uSpeed, bSpeed - extraDecel);
                  const scale = nextSpeed / bSpeed;
                  ball.vx *= scale; ball.vy *= scale;
                }
              }
            }
          }
        }
      }
    }
    if (ballOn && (ball.vx !== 0 || ball.vy !== 0 || ball.pace)) {
      const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy), pace = ball.pace || 0;
      ball.pace = Math.max(speed, pace - (ball.friction + AIR_DRAG * pace * pace) * dt);
    }
  }

  // `mask`/`inside` limit the pass to the substepped island or to the rest of the rink (see picked).
  function resolveContacts(bodies, std7, ball, skaterEnd, count, ballIdx, stdRink, hit, host, onCollide, onWall, onShockwave, guardedOnSuper, mask = null, inside = true) {
    const ballOn = ball !== undefined && ball !== null && picked(mask, inside, ballIdx);
    for (let pass = 0; pass < 3; pass++) {
      const resolvedBefore = getResolved();
      // 1. Skater-vs-skater contacts.
      for (let i = 0; i < skaterEnd; i++) {
        if (!std7 && i === ballIdx) continue;
        if (!picked(mask, inside, i)) continue;
        const a = bodies[i], ax = a.x, ay = a.y, ar = a.radius;
        for (let j = i + 1; j < skaterEnd; j++) {
          if (!std7 && j === ballIdx) continue;
          if (!picked(mask, inside, j)) continue;
          const c = bodies[j], reach = ar + c.radius;
          const dx = ax - c.x, dy = ay - c.y;
          if (dx * dx + dy * dy > reach * reach) continue;
          collide(a, c, onCollide, bodies, onShockwave, guardedOnSuper);
        }
      }
      // 2. Skater-vs-ball contacts.
      if (ballOn) {
        if (getResolved() !== resolvedBefore) {
          host = holder(bodies);
          if (std7) {
            for (let i = 0; i < skaterEnd; i++) {
              const s = bodies[i], r = s.radius, rc = s.reach || r, m = r >= rc ? r : rc;
              hit[i] = m;
            }
          } else {
            for (let i = 0; i < count; i++) hit[i] = ballHitRadius(bodies[i]);
          }
        }
        const bh = hit[ballIdx];
        let firstIdx = -1, multi = null;
        for (let i = 0; i < skaterEnd; i++) {
          if (!std7 && i === ballIdx) continue;
          const s = bodies[i];
          if (s.carded || s.holding || !picked(mask, inside, i)) continue;
          const reach = hit[i] + bh, dx = s.x - ball.x, dy = s.y - ball.y;
          if (dx * dx + dy * dy > reach * reach) continue;
          if (firstIdx < 0) firstIdx = i;
          else { (multi ??= [firstIdx]).push(i); }
        }
        if (multi && !host) {
          const stickyTeams = new Set();
          for (const idx of multi) if (bodies[idx].superActive === 'sticky') stickyTeams.add(bodies[idx].team);
          if (stickyTeams.size > 1) {
            for (const idx of multi) if (bodies[idx].superActive === 'sticky') { bodies[idx].superHit = true; endSuper(bodies[idx], bodies); }
          }
          const anySticky = multi.some(idx => bodies[idx].superActive === 'sticky');
          if (anySticky) {
            for (const idx of multi) {
              const a = idx < ballIdx ? bodies[idx] : ball, c = idx < ballIdx ? ball : bodies[idx];
              collide(a, c, onCollide, bodies, onShockwave, guardedOnSuper);
            }
          } else {
            let keBudget = bodyKE(ball);
            for (const idx of multi) keBudget += bodyKE(bodies[idx]);
            const ball0 = { ...ball };
            let sumDx = 0, sumDy = 0, sumDvx = 0, sumDvy = 0, sumDomega = 0;
            let energySource = false, anyFireOff = false, anyFireOn = false, maxPace = 0;
            const strikerTeams = new Set(), strikerSlots = new Set();
            let lastStrikerPower = ball0.strikerPower, lastStrikerSynergy = ball0.strikerSynergy ?? 1, lastCurveMult = ball0.curveMult;
            const collideEvents = [], ironSavers = [], superEvents = [];
            for (const idx of multi) {
              const s = bodies[idx], bClone = { ...ball0 };
              const a = idx < ballIdx ? s : bClone, c = idx < ballIdx ? bClone : s;
              const hadCannon = s.superActive === 'cannonball';
              const sDrive = (s.vx * (ball0.x - s.x) + s.vy * (ball0.y - s.y)) / (Math.hypot(ball0.x - s.x, ball0.y - s.y) || 1);
              if (hadCannon || (ballOnFire(ball0) && s.team === ball0.strikerTeam && sDrive > HOT_DRIVE.min)) energySource = true;
              collide(
                a, c,
                ev => {
                  if (ev.iron) ironSavers.push(s);
                  if (onCollide) collideEvents.push([ev.a === bClone ? ball : ev.a, ev.b === bClone ? ball : ev.b, ev.speed, ev.impulse, ev.plow, ev.iron, ev.checker, ev.snapped, ev.spinStruck, ev.tangentImpulse, ev.passerSlot, ev.struck, ev.graze, ev.tangentSign, ev.pokeFrac, ev.knockA, ev.knockB, ev.softCarry, ev.cradle, ev.selfTrapped, ev.wristSnapped]);
                },
                bodies,
                null,
                guardedOnSuper ? (k, act, sa, sb) => superEvents.push([k, act, sa === bClone ? ball : sa, sb === bClone ? ball : sb]) : null,
                true
              );
              sumDx += bClone.x - ball0.x; sumDy += bClone.y - ball0.y;
              sumDvx += bClone.vx - ball0.vx; sumDvy += bClone.vy - ball0.vy;
              sumDomega += bClone.omega - ball0.omega;
              if (ball0.onFire && !bClone.onFire) anyFireOff = true;
              if (!ball0.onFire && bClone.onFire) anyFireOn = true;
              if ((bClone.pace || 0) > maxPace) maxPace = bClone.pace || 0;
              if ((bClone.strikerTeam !== ball0.strikerTeam || bClone.strikerSlot !== (ball0.strikerSlot ?? -1)) && bClone.strikerTeam >= 0) {
                strikerTeams.add(bClone.strikerTeam);
                if (bClone.strikerSlot >= 0) strikerSlots.add(bClone.strikerSlot);
                lastStrikerPower = bClone.strikerPower;
                lastStrikerSynergy = bClone.strikerSynergy ?? 1;
                lastCurveMult = bClone.curveMult;
              }
            }
            ball.openingShot = false;
            ball.wallBanked = false;
            ball.x = ball0.x + sumDx; ball.y = ball0.y + sumDy;
            ball.vx = ball0.vx + sumDvx; ball.vy = ball0.vy + sumDvy;
            // Uncapped, like a single contact: collide caps the spin a strike adds. Capping here would let
            // rounding in who still touches the ball decide how much spin it keeps.
            ball.omega = ball0.omega + sumDomega;
            if (!energySource) {
              let skaterKEAfter = 0;
              for (const idx of multi) skaterKEAfter += bodyKE(bodies[idx]);
              const maxBallKE = Math.max(0, keBudget - skaterKEAfter);
              const curBallKE = bodyKE(ball);
              if (curBallKE > maxBallKE && curBallKE > 0) {
                const scale = Math.sqrt(maxBallKE / curBallKE);
                ball.vx *= scale; ball.vy *= scale; ball.omega *= scale;
              }
            }
            if (anyFireOff && !anyFireOn) { ball.onFire = false; ball.fireTicks = 0; }
            else if (anyFireOn) { ball.onFire = true; ball.fireTicks = FIRE_TICKS; }
            if (strikerTeams.size === 1) {
              [ball.strikerTeam] = strikerTeams;
              ball.strikerSlot = strikerSlots.size === 1 ? [...strikerSlots][0] : -1;
              ball.strikerPower = lastStrikerPower;
              ball.strikerSynergy = lastStrikerSynergy;
              ball.curveMult = lastCurveMult;
            } else if (strikerTeams.size > 1) {
              clearStriker(ball);
            }
            const postSpeed = Math.hypot(ball.vx, ball.vy);
            ball.pace = strikerTeams.size === 1 && ball.strikerTeam === ball0.strikerTeam ? Math.max(postSpeed, maxPace) : postSpeed;
            for (const saver of ironSavers) {
              hit[bodies.indexOf(saver)] = ballHitRadius(saver);
              triggerIronShockwave(saver, bodies, onShockwave);
            }
            for (const args of superEvents) guardedOnSuper(...args);
            for (const args of collideEvents) emitCollide(onCollide, ...args);
          }
        } else if (multi && host) {
          for (const idx of multi) {
            const a = idx < ballIdx ? bodies[idx] : ball, c = idx < ballIdx ? ball : bodies[idx];
            collide(a, c, onCollide, bodies, onShockwave, guardedOnSuper);
          }
        } else if (firstIdx >= 0) {
          const a = firstIdx < ballIdx ? bodies[firstIdx] : ball, c = firstIdx < ballIdx ? ball : bodies[firstIdx];
          collide(a, c, onCollide, bodies, onShockwave, guardedOnSuper);
        }
      }
      if (getResolved() !== resolvedBefore) {
        if (std7) {
          for (let i = 0; i < skaterEnd; i++) {
            const s = bodies[i], r = s.radius, rc = s.reach || r, m = r >= rc ? r : rc;
            hit[i] = m;
          }
        } else {
          for (let i = 0; i < count; i++) hit[i] = ballHitRadius(bodies[i]);
        }
      }
      for (let i = 0; i < skaterEnd; i++) {
        const b = bodies[i];
        if (!std7 && b.team === -1) continue;
        if (!picked(mask, inside, i)) continue;
        const r = b.radius;
        if (!stdRink || r > 90 || b.x < 150 || b.x > 850 || b.y < 60 + r || b.y > 540 - r) walls(b, onWall);
      }
      if (ballOn) {
        if (getResolved() !== resolvedBefore) host = holder(bodies);
        if (host) {
          const off = ball.stickOffset || { x: host.radius + ball.radius, y: 0 };
          const ex = host.x + off.x, ey = host.y + off.y;
          ball.x = ex; ball.y = ey;
          ball.vx = host.vx; ball.vy = host.vy; ball.omega = host.omega;
          walls(ball, onWall, host);
          const dx = ball.x - ex, dy = ball.y - ey;
          if (dx !== 0 || dy !== 0) {
            if (host.superActive !== 'stalwart') {
              host.x += dx; host.y += dy;
              host.vx = ball.vx; host.vy = ball.vy;
              walls(host, onWall);
            }
            const ox = ball.x - host.x, oy = ball.y - host.y, od = Math.hypot(ox, oy) || 1;
            const td = host.radius + ball.radius;
            ball.stickOffset = { x: (ox / od) * td, y: (oy / od) * td };
            ball.x = host.x + ball.stickOffset.x;
            ball.y = host.y + ball.stickOffset.y;
            walls(ball, onWall, host);
          }
        } else {
          const br = ball.radius;
          if (!stdRink || br > 90 || ball.x < 150 || ball.x > 850 || ball.y < 60 + br || ball.y > 540 - br) walls(ball, onWall);
        }
      }
      if (getResolved() === resolvedBefore) break;
    }
    return host;
  }

  // The team that scores: a ball inside the left net (team 0's) is team 1's goal.
  function checkGoal(ball) {
    if (!ball) return null;
    if (ball.y >= LG.top && ball.y <= LG.bottom && (ball.x - ball.radius <= rink.left - LG.depth + 1 || ball.x + ball.radius < rink.left)) return 1;
    if (ball.y >= RG.top && ball.y <= RG.bottom && (ball.x + ball.radius >= rink.right + RG.depth - 1 || ball.x - ball.radius > rink.right)) return 0;
    return null;
  }

  function step(bodies, dt = DT, onCollide = null, onWall = null, onShockwave = null, onSuper = null) {
    const count = bodies.length;
    let std7 = count >= 2 && bodies[count - 1].team === -1;
    if (std7) {
      for (let i = 0; i < count - 1; i++) if (bodies[i].team < 0) { std7 = false; break; }
    }
    const skaterEnd = std7 ? count - 1 : count;
    const ball = std7 ? bodies[skaterEnd] : bodies.find(b => b.team === -1);

    let hasStalwart = false;
    if (onSuper) {
      for (let i = 0; i < skaterEnd; i++) {
        if (bodies[i].team >= 0 && bodies[i].superActive === 'stalwart') { hasStalwart = true; break; }
      }
    }
    if (hasStalwart) stalwartHitSet.clear();
    const guardedOnSuper = !onSuper ? null : (!hasStalwart ? onSuper : (key, action, a, b) => {
      if (key === 'stalwart' && action === 'impact') {
        const pair = bodies.indexOf(a) * count + bodies.indexOf(b);
        if (stalwartHitSet.has(pair)) return;
        stalwartHitSet.add(pair);
      }
      onSuper(key, action, a, b);
    });

    if (ball && ball.openingShot) {
      let touching = 0, b = null;
      const br = ball.radius;
      for (let i = 0; i < skaterEnd; i++) {
        const other = bodies[i];
        if (!std7 && other.team < 0) continue;
        if (!other.carded) {
          const dx = other.x - ball.x, dy = other.y - ball.y, lim = ballHitRadius(other) + br;
          if (dx * dx + dy * dy <= lim * lim) { touching++; b = other; }
        }
      }
      if (touching > 1 || (touching === 1 && !b.spinStrike)) ball.openingShot = false;
      if (touching === 1 && !(b.wristWeight > 0)) {
        if ((ball.vx - b.vx) * (ball.x - b.x) + (ball.vy - b.vy) * (ball.y - b.y) >= 0) ball.openingShot = false;
      }
    }

    let host = null, hasMagnet = false, hasShockwave = false, hasTimedSuper = false;
    for (let i = 0; i < skaterEnd; i++) {
      const b = bodies[i];
      if (!std7 && b.team < 0) continue;
      if (b.holding && !host) host = b;
      if (b.ironCooldownTicks > 0) b.ironCooldownTicks--;
      const sa = b.superActive;
      if (sa) {
        if (sa === 'magnet') hasMagnet = true;
        if (sa === 'shockwave') hasShockwave = true;
        if (b.superTicks > 0) hasTimedSuper = true;
      }
    }
    if (!ball) host = null;

    if (ball && !host && hasMagnet) {
      const magR2 = SUPER.magnetRadius * SUPER.magnetRadius;
      for (let i = 0; i < skaterEnd; i++) {
        const b = bodies[i];
        if (!std7 && b.team < 0) continue;
        if (!b.carded && b.superActive === 'magnet') {
          const dx = b.x - ball.x, dy = b.y - ball.y, d2 = dx * dx + dy * dy;
          const minDist = b.radius + ball.radius;
          if (d2 > minDist * minDist && d2 < magR2) {
            const d = Math.sqrt(d2);
            b.superHit = true;
            const pull = SUPER.magnetPull * (1 - d / SUPER.magnetRadius), before = Math.hypot(ball.vx, ball.vy);
            ball.vx += (dx / d) * pull * dt;
            ball.vy += (dy / d) * pull * dt;
            if (b.team !== ball.strikerTeam) countSlowing(ball, before);
            onSuper?.('magnet', 'pull', b);
          }
        }
      }
    }

    if (hasTimedSuper) {
      hasShockwave = false;
      for (let i = 0; i < skaterEnd; i++) {
        const b = bodies[i];
        if (!std7 && b.team < 0) continue;
        if (!b.superActive || !b.superTicks) continue;
        if (--b.superTicks > 0) {
          if (b.superActive === 'shockwave') hasShockwave = true;
          if (b.superActive === 'colossus' && b.radius < Math.max(b.baseRadius ?? b.radius, SUPER.colossusRadius)) syncEffectiveStats(b);
          continue;
        }
        endSuper(b, bodies);
        if (b === host) host = null;
      }
    }

    if (hasShockwave) {
      if (shockOpp.length < skaterEnd) {
        shockOpp = new Array(skaterEnd);
        shockD = new Float64Array(skaterEnd);
        shockDx = new Float64Array(skaterEnd);
        shockDy = new Float64Array(skaterEnd);
      }
      const shockR2 = SUPER.shockRadius * SUPER.shockRadius;
      for (let i = 0; i < skaterEnd; i++) {
        const b = bodies[i];
        if (!std7 && b.team < 0) continue;
        if (b.superActive === 'shockwave') {
          let nInRange = 0;
          for (let j = 0; j < skaterEnd; j++) {
            const opp = bodies[j];
            if (!std7 && opp.team < 0) continue;
            if (opp.team !== b.team && !opp.carded && opp.superActive !== 'stalwart') {
              const dx = opp.x - b.x, dy = opp.y - b.y, d2 = dx * dx + dy * dy;
              if (d2 > 0 && d2 < shockR2) {
                shockOpp[nInRange] = opp;
                shockD[nInRange] = Math.sqrt(d2);
                shockDx[nInRange] = dx;
                shockDy[nInRange] = dy;
                nInRange++;
              }
            }
          }
          if (!b.shockwaveFired) {
            if (nInRange > 0) {
              b.shockwaveFired = true;
              b.superHit = true;
              const radius = SUPER.shockRadius;
              for (let k = 0; k < nInRange; k++) {
                const opp = shockOpp[k], d = shockD[k];
                const force = (1 - d / radius) * SUPER.shockForce;
                const m = opp.mass || 1;
                opp.vx += (shockDx[k] / d) * force / m;
                opp.vy += (shockDy[k] / d) * force / m;
              }
              if (typeof onShockwave === 'function') onShockwave(b, radius);
            }
          } else {
            for (let k = 0; k < nInRange; k++) {
              const opp = shockOpp[k], d = shockD[k];
              const repel = SUPER.shockRepel * (1 - d / SUPER.shockRadius);
              opp.vx += (shockDx[k] / d) * repel * dt;
              opp.vy += (shockDy[k] / d) * repel * dt;
            }
          }
          for (let k = 0; k < nInRange; k++) shockOpp[k] = null;
        }
      }
    }

    if (host && ++ball.stuckTicks >= (host.superHoldTicks || SUPER.holdTicks)) { endSuper(host, bodies); host = null; }

    if (dribbleEnabled && ball && !host && !ballOnFire(ball) && dt > 0) {
      for (let i = 0; i < skaterEnd; i++) {
        const b = bodies[i];
        if (!std7 && b.team < 0) continue;
        if (b.pocketTicks <= 0 && b.wristTicks <= 0) continue;
        if (b.carded || b.stunned || b.holding || b.guarding || b.superActive === 'stalwart' || b.superActive === 'sticky') {
          b.pocketTicks = 0; b.wristTicks = 0; b.wristWeight = 0;
          continue;
        }
        const dx = ball.x - b.x, dy = ball.y - b.y;
        const d = Math.hypot(dx, dy);
        const reachR = ballHitRadius(b) + ball.radius;
        const gap = d - reachR;
        if (gap > DRIBBLE.pocketMaxGap + 14) {
          b.pocketTicks = 0; b.wristTicks = 0; b.wristWeight = 0;
          continue;
        }
        let contested = false;
        for (let j = 0; j < skaterEnd; j++) {
          if (j === i) continue;
          const o = bodies[j];
          if ((!std7 && o.team < 0) || o.carded) continue;
          const od = Math.hypot(ball.x - o.x, ball.y - o.y) - ballHitRadius(o) - ball.radius;
          if (o.team !== b.team ? od <= Math.max(DRIBBLE.pocketMaxGap, 18) : od <= 2) { contested = true; break; }
        }
        if (contested) {
          b.pocketTicks = 0; b.wristTicks = 0; b.wristWeight = 0;
          continue;
        }
        const pairKEBefore = bodyKE(b) + bodyKE(ball);
        if (pairKEBefore < 1) {
          b.pocketTicks = 0; b.wristTicks = 0;
          continue;
        }
        const nx = d > 1e-6 ? dx / d : Math.cos(b.pocketAngle || b.wristAngle || 0);
        const ny = d > 1e-6 ? dy / d : Math.sin(b.pocketAngle || b.wristAngle || 0);
        const tx = -ny, ty = nx;
        const gripMult = (b.grip || baseUbuGrip) / baseUbuGrip;
        const gripScale = gripMult ** .3;
        const mU = b.mass, mB = ball.mass, mTot = mU + mB, mu = (mU * mB) / mTot;
        const vcmX = (mU * b.vx + mB * ball.vx) / mTot, vcmY = (mU * b.vy + mB * ball.vy) / mTot;
        const curRelVx = ball.vx - b.vx, curRelVy = ball.vy - b.vy;
        if (b.pocketTicks > 0) {
          b.pocketTicks--;
          const rOrbit = reachR + 4;
          const curAng = Math.atan2(ny, nx);
          const cmSpd = Math.hypot(vcmX, vcmY);
          const head = cmSpd > 8 ? Math.atan2(vcmY, vcmX) : b.pocketAngle;
          const targetAng = head + (b.pocketHip || 0);
          const dAng = targetAng - curAng;
          const diff = Math.atan2(Math.sin(dAng), Math.cos(dAng));
          const relTanGoal = Math.max(-340, Math.min(340, diff * rOrbit * DRIBBLE.orbitRate * gripScale));
          const relRadGoal = Math.max(-220, Math.min(220, (rOrbit - d) * 16));
          const goalRelVx = relRadGoal * nx + relTanGoal * tx;
          const goalRelVy = relRadGoal * ny + relTanGoal * ty;
          const blend = Math.min(1, DRIBBLE.orbitRate * 2.2 * gripScale * dt);
          let nextRelVx = curRelVx + (goalRelVx - curRelVx) * blend;
          let nextRelVy = curRelVy + (goalRelVy - curRelVy) * blend;
          if (Math.abs(b.omega) >= DRIBBLE.cradleMinOmega) {
            const curveGain = Math.min(1.35, Math.sqrt(gripMult * (b.curveMult || 1)));
            const targetOmega = Math.max(-strikeSpinCap, Math.min(strikeSpinCap, b.omega * DRIBBLE.cradleSpinShare * curveGain));
            ball.omega += (targetOmega - ball.omega) * Math.min(1, 10 * dt);
          }
          const rotKE = .25 * mU * b.radius * b.radius * b.omega * b.omega + .25 * mB * ball.radius * ball.radius * ball.omega * ball.omega;
          const availTransKE = Math.max(0, pairKEBefore - rotKE);
          let relKE = .5 * mu * (nextRelVx * nextRelVx + nextRelVy * nextRelVy);
          if (relKE > availTransKE && relKE > 0) {
            const rSc = Math.sqrt(availTransKE / relKE) * (1 - 1e-12);
            nextRelVx *= rSc; nextRelVy *= rSc;
            relKE = .5 * mu * (nextRelVx * nextRelVx + nextRelVy * nextRelVy);
          }
          const curCmKE = .5 * mTot * (vcmX * vcmX + vcmY * vcmY);
          const maxCmKE = Math.max(0, availTransKE - relKE);
          const cmSc = curCmKE > maxCmKE && curCmKE > 0 ? Math.sqrt(maxCmKE / curCmKE) : 1;
          const nextCmX = vcmX * cmSc, nextCmY = vcmY * cmSc;
          b.vx = nextCmX - (mB / mTot) * nextRelVx;
          b.vy = nextCmY - (mB / mTot) * nextRelVy;
          ball.vx = nextCmX + (mU / mTot) * nextRelVx;
          ball.vy = nextCmY + (mU / mTot) * nextRelVy;
          const keAfter = bodyKE(b) + bodyKE(ball);
          if (keAfter > pairKEBefore && keAfter > 0) {
            const sc = Math.sqrt(pairKEBefore / keAfter) * (1 - 1e-12);
            b.vx *= sc; b.vy *= sc; b.omega *= sc;
            ball.vx *= sc; ball.vy *= sc; ball.omega *= sc;
          }
          setStriker(ball, b);
        } else if (b.wristTicks > 0 && b.wristWeight > 0) {
          b.wristTicks--;
          if (d > reachR - .5) {
            const rGather = Math.max(b.radius + ball.radius - .5, reachR - 1);
            const curAng = Math.atan2(ny, nx);
            const dAng = b.wristAngle - curAng;
            const diff = Math.atan2(Math.sin(dAng), Math.cos(dAng));
            const relTanGoal = Math.max(-420, Math.min(420, diff * rGather * 16));
            const relRadGoal = Math.max(-360, Math.min(-40, (rGather - d) * 24));
            const goalRelVx = relRadGoal * nx + relTanGoal * tx;
            const goalRelVy = relRadGoal * ny + relTanGoal * ty;
            const blend = Math.min(1, 22 * b.wristWeight * dt);
            let nextRelVx = curRelVx + (goalRelVx - curRelVx) * blend;
            let nextRelVy = curRelVy + (goalRelVy - curRelVy) * blend;
            const rotKE = .25 * mU * b.radius * b.radius * b.omega * b.omega + .25 * mB * ball.radius * ball.radius * ball.omega * ball.omega;
            const availTransKE = Math.max(0, pairKEBefore - rotKE);
            let relKE = .5 * mu * (nextRelVx * nextRelVx + nextRelVy * nextRelVy);
            if (relKE > availTransKE && relKE > 0) {
              const rSc = Math.sqrt(availTransKE / relKE) * (1 - 1e-12);
              nextRelVx *= rSc; nextRelVy *= rSc;
              relKE = .5 * mu * (nextRelVx * nextRelVx + nextRelVy * nextRelVy);
            }
            const curCmKE = .5 * mTot * (vcmX * vcmX + vcmY * vcmY);
            const maxCmKE = Math.max(0, availTransKE - relKE);
            const cmSc = curCmKE > maxCmKE && curCmKE > 0 ? Math.sqrt(maxCmKE / curCmKE) : 1;
            const nextCmX = vcmX * cmSc, nextCmY = vcmY * cmSc;
            b.vx = nextCmX - (mB / mTot) * nextRelVx;
            b.vy = nextCmY - (mB / mTot) * nextRelVy;
            ball.vx = nextCmX + (mU / mTot) * nextRelVx;
            ball.vy = nextCmY + (mU / mTot) * nextRelVy;
            const keAfter = bodyKE(b) + bodyKE(ball);
            if (keAfter > pairKEBefore && keAfter > 0) {
              const sc = Math.sqrt(pairKEBefore / keAfter) * (1 - 1e-12);
              b.vx *= sc; b.vy *= sc; b.omega *= sc;
              ball.vx *= sc; ball.vy *= sc; ball.omega *= sc;
            }
          }
        }
      }
    }

    // A body whose linear motion has settled sheds its remaining spin faster, unless a Magnet is active.
    let slow = null;
    if (!hasMagnet) {
      slow = spareSlow && spareSlow.length >= count ? spareSlow : new Uint8Array(count);
      spareSlow = null;
      for (let j = 0; j < count; j++) {
        const o = bodies[j];
        slow[j] = o.vx * o.vx + o.vy * o.vy < 4 ? 1 : 0;
      }
    }

    let drafts = null;
    if (dt > 0) {
      let leadCount = 0, followCount = 0;
      const pureSkaters = std7 || !ball;
      if (pureSkaters && skaterEnd <= 16) {
        for (let i = 0; i < skaterEnd; i++) {
          const b = bodies[i];
          if (!b.carded) {
            const v2 = b.vx * b.vx + b.vy * b.vy;
            scratchV2[i] = v2;
            scratchSpeed[i] = 0;
            if (v2 >= TAILGATE_MIN_FOLLOW2) {
              followCount++;
              if (v2 >= TAILGATE_MIN_LEAD2) leadCount++;
            }
          } else {
            scratchV2[i] = 0;
          }
        }
        if (leadCount > 0 && followCount >= 2) {
          drafts = spareDrafts && spareDrafts.length >= count ? spareDrafts : new Float64Array(count);
          spareDrafts = null;
          for (let i = 0; i < skaterEnd; i++) {
            drafts[i] = draftEnabled && scratchV2[i] >= TAILGATE_MIN_FOLLOW2 ? skaterDraftAt(bodies, skaterEnd, i, bodies[i]) : 0;
          }
        }
      } else {
        for (let i = 0; i < count; i++) {
          const b = bodies[i];
          if (b.team >= 0 && !b.carded) {
            const v2 = b.vx * b.vx + b.vy * b.vy;
            if (v2 >= TAILGATE_MIN_FOLLOW2) {
              followCount++;
              if (v2 >= TAILGATE_MIN_LEAD2) leadCount++;
            }
          }
        }
        if (leadCount > 0 && followCount >= 2) {
          drafts = spareDrafts && spareDrafts.length >= count ? spareDrafts : new Float64Array(count);
          spareDrafts = null;
          for (let i = 0; i < count; i++) {
            const b = bodies[i];
            drafts[i] = (b.team >= 0 && !b.carded && b.vx * b.vx + b.vy * b.vy >= TAILGATE_MIN_FOLLOW2) ? tailgateFactor(bodies, b) : 0;
          }
        }
      }
    }

    const hit = spareRadii && spareRadii.length >= count ? spareRadii : new Float64Array(count);
    spareRadii = null;
    if (std7) {
      for (let i = 0; i < skaterEnd; i++) {
        const s = bodies[i], r = s.radius, rc = s.reach || r, m = r >= rc ? r : rc;
        hit[i] = m;
      }
      hit[skaterEnd] = ball.radius;
    } else {
      for (let i = 0; i < count; i++) hit[i] = ballHitRadius(bodies[i]);
    }
    const ballIdx = ball ? (std7 ? skaterEnd : bodies.indexOf(ball)) : -1;
    const stdRink = rink.standard;

    const doAdaptive = dt >= DT * 0.99;
    let pre = null, preX = null, preY = null, preVx = null, preVy = null, preOmega = null, preRot = null, preBallPace = 0;
    if (doAdaptive) {
      pre = sparePre && sparePre.x.length >= count ? sparePre : {
        x: new Float64Array(count), y: new Float64Array(count),
        vx: new Float64Array(count), vy: new Float64Array(count),
        omega: new Float64Array(count), rot: new Float64Array(count)
      };
      sparePre = null;
      preX = pre.x; preY = pre.y; preVx = pre.vx; preVy = pre.vy; preOmega = pre.omega; preRot = pre.rot;
      for (let i = 0; i < count; i++) {
        const b = bodies[i];
        preX[i] = b.x; preY[i] = b.y; preVx[i] = b.vx; preVy[i] = b.vy; preOmega[i] = b.omega; preRot[i] = b.rotation;
      }
      if (ball) preBallPace = ball.pace || 0;
    }

    integrateMotionAndFriction(bodies, dt, std7, ball, skaterEnd, ballIdx, host, slow, drafts);

    let goal = null;
    let flags = null;
    if (doAdaptive) {
      flags = spareFlags && spareFlags.length >= count ? spareFlags : new Uint8Array(count);
      spareFlags = null;
    }
    const stepMode = doAdaptive
      ? classifyContactStep(bodies, count, std7, ball, skaterEnd, ballIdx, stdRink, preX, preY, preVx, preVy, hit, host, flags)
      : 1;
    if (stepMode === 2) {
      // Only the island of bodies that can touch a swept contact this tick is re-run in substeps; the
      // rest keep the single step they just took, exactly as on a tick with no swept contact anywhere.
      expandIsland(bodies, count, flags, preX, preY, hit, ballIdx, host ? bodies.indexOf(host) : -1);
      let whole = true, restMode = 0;
      for (let i = 0; i < count; i++) {
        if (flags[i] === 2) {
          const b = bodies[i];
          b.x = preX[i]; b.y = preY[i]; b.vx = preVx[i]; b.vy = preVy[i]; b.omega = preOmega[i]; b.rotation = preRot[i];
        } else {
          whole = false;
          if (flags[i] === 1) restMode = 1;
        }
      }
      const mask = whole ? null : flags;
      const ballIn = !!ball && flags[ballIdx] === 2;
      if (ballIn) ball.pace = preBallPace;
      else advanceBallHeatTick(ball, true);
      const subDt = dt / SUBSTEPS;
      const ballResAtTickStart = getBallResolved();
      for (let sub = 0; sub < SUBSTEPS; sub++) {
        integrateMotionAndFriction(bodies, subDt, std7, ball, skaterEnd, ballIdx, host, slow, drafts, mask);
        if (ballIn) {
          if (ball.onFire && getBallResolved() === ballResAtTickStart && goal === null) {
            if (ball.pace / BASE_LAUNCH_SPEED <= HEAT.sustain) { ball.onFire = false; ball.fireTicks = 0; }
          }
          if (sub === SUBSTEPS - 1 && !ball.onFire) advanceBallHeatTick(ball, false);
        }
        host = resolveContacts(bodies, std7, ball, skaterEnd, count, ballIdx, stdRink, hit, host, onCollide, onWall, onShockwave, guardedOnSuper, mask, true);
        if (goal === null && ballIn) goal = checkGoal(ball);
      }
      if (!whole) {
        if (restMode) resolveContacts(bodies, std7, ball, skaterEnd, count, ballIdx, stdRink, hit, host, onCollide, onWall, onShockwave, guardedOnSuper, flags, false);
        if (ball && !ballIn && (!stdRink || ball.x < 78 || ball.x > 922)) goal = checkGoal(ball);
      }
    } else {
      advanceBallHeatTick(ball, true);
      if (stepMode === 1) {
        resolveContacts(bodies, std7, ball, skaterEnd, count, ballIdx, stdRink, hit, host, onCollide, onWall, onShockwave, guardedOnSuper);
      }
      if (ball && (!stdRink || ball.x < 78 || ball.x > 922)) goal = checkGoal(ball);
    }

    if (pre) sparePre = pre;
    if (flags) spareFlags = flags;
    if (slow) spareSlow = slow;
    if (drafts) spareDrafts = drafts;
    spareRadii = hit;
    return goal;
  }

  return { step };
};
