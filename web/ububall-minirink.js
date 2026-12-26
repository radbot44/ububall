'use strict';
/* A small, self-contained ububall rink: the game's own rink presenter (createRinkPresenter, with its
   skater sprites, effects, guides and callouts) playing a staged turn through the real match physics, muted,
   on its own canvas. Used by the tour's figures; hosted the way the effects catalog and the WebGL rink lab
   host the presenter. A crop shows part of the rink by scaling the whole stage inside a clipping box, so the
   presenter draws exactly as it does in a match. See docs/tutorial.md. */
(root => {
  const { createEffectsState, MATERIAL_STYLES, mountSkaterSprites, createRinkPresenter } = root.ububallPresentation;
  const P = root.ububallPhysics, M = root.ububallMatch, sim = root.ububallTourSim;
  const reducedMotion = () => root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const PLAN_MS = 1100, HOLD_MS = 1500, POST_GOAL_MS = 1400, MAX_TICKS = 2400;

  // `scene`: { rink, bodies, plans, lead, show: 'play' | 'start' | 'end', moves, trails, arrows, view, labels }.
  //   lead: a scripted turn played first ({ plans }, as a lesson's); it freezes at the turn's end (Pulse: still
  //   moving), shows `plans`' arrows, then launches them and plays on.
  //   view: { x, y, w, h } crop in rink coordinates (default: the whole rink and its goals).
  //   arrows: which skaters' planned arrows show before the launch (default: every planned launch).
  //   moves / trails: the game's Moves and Trails guides while it plays (default: trails on, moves off).
  //   labels: [{ x, y, text, align }] notes pinned to rink coordinates.
  // `entries`: { left, right }: team entries ({ model, label }, as the game's own) for each side, at least as
  //   many as the scene's team sizes.
  function createMiniRink(container, scene, entries) {
    const doc = container.ownerDocument || document;
    const rules = sim.rulesFor(scene.rink), W = M.physics(P, rules), L = sim.layoutOf(rules);
    const rink = W.rink, frame = rink.frame;
    const crop = scene.view || { x: rink.left - 46, y: rink.top - 8, w: rink.right - rink.left + 92, h: rink.bottom - rink.top + 16 };

    const box = doc.createElement('div'), stage = doc.createElement('div');
    const canvas = doc.createElement('canvas'), badgeCanvas = doc.createElement('canvas'), skatersLayer = doc.createElement('div');
    box.className = 'minirink';
    box.style.aspectRatio = `${crop.w} / ${crop.h}`;
    box.style.setProperty('--aspect', String(crop.w / crop.h)); // the CSS caps the height by narrowing the box
    stage.className = 'minirink-stage';
    canvas.className = 'minirink-canvas';
    badgeCanvas.className = 'field-badges';
    skatersLayer.className = 'minirink-skaters';
    skatersLayer.setAttribute('aria-hidden', 'true');
    stage.append(canvas, skatersLayer, badgeCanvas);
    box.append(stage);
    for (const label of scene.labels || []) {
      const note = doc.createElement('span');
      note.className = 'minirink-label';
      note.dataset.align = label.align || 'start';
      note.textContent = label.text;
      note.style.left = `${(label.x - crop.x) / crop.w * 100}%`;
      note.style.top = `${(label.y - crop.y) / crop.h * 100}%`;
      box.append(note);
    }
    container.append(box);

    const teamEntries = [...(entries.left || []).slice(0, L.counts[0]), ...(entries.right || []).slice(0, L.counts[1])];
    const view = {
      canvas, ctx: canvas.getContext('2d'), badgeCanvas, badgeCtx: badgeCanvas.getContext('2d'),
      bodies: [], entries: teamEntries, mode: M.builtInId?.(rules) ?? 'classic', rules,
      portrait: false, anonymous: false, castHidden: false, field: null
    };
    const plans = sim.fullPlans(rules, scene.plans);
    const shown = list => list.map((p, i) => (scene.arrows ? scene.arrows.includes(i) : p.power > 0 || p.guard) ? p : undefined);
    const shownPlans = shown(plans);
    const leadPlans = scene.lead ? sim.fullPlans(rules, Object.assign([], scene.lead.plans)) : null, shownLead = leadPlans && shown(leadPlans);
    let leading = false, turnTicks = 0;
    const guides = { moves: Boolean(scene.moves), trails: scene.trails !== false };
    let fx = createEffectsState(teamEntries, MATERIAL_STYLES), skaters = [];
    let phase = 'plan', elapsed = 0, acc = 0, clock = 0, phaseAt = 0;
    let play = null, tally = null, guide = null, postGoal = 0, raf = 0, stopped = false, size = { w: 0, h: 0 };

    const presenter = createRinkPresenter({
      P, ububallMatch: M, ububallReplay: root.ububallReplay, forceCanvas2D: true,
      getView: () => view,
      getEffects: () => fx,
      getPhase: () => phase,
      getPlans: () => phase === 'plan' ? (leading ? shownLead : shownPlans) : [],
      getSelected: () => -1,
      getTurn: () => 1,
      getElapsed: () => elapsed,
      getFouls: () => M.newFouls(),
      getGuide: () => guide,
      guideShown: (key, g) => Boolean(g) && guides[key] && phase !== 'plan',
      isMoving: () => phase === 'play' || postGoal > 0,
      getSkaters: () => skaters,
      getRinkWrap: () => stage,
      getRenderSize: () => {
        const dpr = Math.min(1.5, root.devicePixelRatio || 1);
        return { renderWidth: size.w, renderHeight: size.h, deviceWidth: Math.round(size.w * dpr), deviceHeight: Math.round(size.h * dpr), visibleRinkHeight: 600 };
      },
      isReducedMotion: reducedMotion,
      clockNow: () => clock,
      gameAudio: () => null,
      setHitStopUntil: until => { fx.hitStopUntil = until; },
      onClearPostGoal: () => { postGoal = 0; },
      onAssetLoad: () => draw()
    });
    skaters = mountSkaterSprites(skatersLayer, teamEntries, root.ubuRender, () => draw());

    // The stage is the whole rink frame, scaled so the crop fills the box.
    function layout() {
      const boxW = box.clientWidth || 240, k = boxW / crop.w;
      const w = frame.w * k, h = frame.h * k;
      if (w === size.w && h === size.h) return;
      size = { w, h };
      stage.style.width = `${w}px`; stage.style.height = `${h}px`;
      stage.style.left = `${(frame.x - crop.x) * k}px`; stage.style.top = `${(frame.y - crop.y) * k}px`;
    }
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { layout(); draw(); }) : null;
    resize?.observe(box);

    const liveFx = {
      collide: contact => presenter.handleCollision(contact),
      wall: (body, velocity, wallType, nx, ny, rimmed = false, spinBite = 0, counterScuff = 0) => presenter.handleWall(body, velocity, wallType, nx, ny, rimmed, spinBite, counterScuff),
      shockwave: (source, radius, type = null) => presenter.handleShockwave(source, radius, type),
      super: (key, stage, body, target = null) => presenter.handleSuper(key, stage, body, target),
      launch: (body, idx, kind, preVx, preVy, postVx, postVy, strength) => presenter.handleLaunch?.(body, idx, kind, preVx, preVy, postVx, postVy, strength)
    };

    function reset() {
      view.bodies = sim.stageBodies(rules, scene.bodies, scene.supers, scene.stats);
      view.bodies.forEach((b, i) => { if (b.team >= 0) b.name = teamEntries[i]?.label || ''; });
      play = M.newPlay(null, L.skaters); tally = M.newTally(L.skaters);
      guide = null; postGoal = 0; elapsed = acc = 0; leading = Boolean(leadPlans); turnTicks = 0;
      presenter.clearEffects();
      fx = createEffectsState(teamEntries, MATERIAL_STYLES);
      phase = 'plan'; phaseAt = clock;
    }
    function launch() {
      const now = leading ? leadPlans : plans;
      if (!guide) {
        const start = structuredClone(view.bodies);
        guide = { turn: 1, goals: 0, seat: 0, layout: L, ticks: 0, start, paths: start.map(b => [b.x, b.y]), moves: now };
      } else guide.moves = now;
      root.ububallPresentation.startPresentedTurn(W, view.bodies, now, liveFx.super, liveFx.launch);
      if (!leadPlans) sim.stageMotion(view.bodies, scene.bodies); // a ball staged already moving or burning
      turnTicks = 0;
      phase = 'play'; phaseAt = clock;
    }
    // The lead-in turn has run its time (or settled): freeze, still moving, and show the next plans.
    function endLead() {
      if (!leading || (++turnTicks < M.turnTicks(rules) && !W.settled(view.bodies))) return false;
      leading = false;
      if (!M.timedTurns(rules)) W.stop(view.bodies);
      phase = 'plan'; phaseAt = clock;
      return true;
    }
    function tick() {
      if (postGoal) {
        W.stepPostGoal(view.bodies, P.DT, liveFx.collide, liveFx.wall, liveFx.shockwave, liveFx.super);
        presenter.recordTrails();
        if (++postGoal * P.DT * 1000 > POST_GOAL_MS) { W.stop(view.bodies); postGoal = 0; phase = 'done'; phaseAt = clock; }
        return;
      }
      const t = M.playTick(W, view.bodies, play, liveFx, tally);
      elapsed += P.DT;
      if (guide && ++guide.ticks % 3 === 0) view.bodies.forEach((b, i) => guide.paths[i].push(b.x, b.y));
      for (const s of t.saves) {
        const body = view.bodies[s.index];
        if (!s.own) presenter.saveFaces(body, view.bodies[play.lastTouch[1 - body.team]] || null);
        presenter.popup(body, s.iron ? (s.own ? 'Trap!' : 'Big save!') : s.own ? 'Save...' : 'Save!');
      }
      if (t.struck) presenter.popup(M.ballOf(view.bodies), 'Spin strike!');
      if (t.stop) { presenter.impact?.(t.stop, t.goal !== null ? 2 : 1); acc = 0; }
      presenter.recordTrails();
      if (t.goal === null && endLead()) return;
      if (t.goal !== null) {
        const call = M.callGoal(W, view.bodies, play, tally, t.goal, false);
        presenter.celebrate(t.goal, M.ballOf(view.bodies), call.label, view.bodies[call.scorer], view.bodies[call.assist]);
        postGoal = 1;
      } else if (W.settled(view.bodies) || elapsed / P.DT >= MAX_TICKS) {
        W.stop(view.bodies); phase = 'done'; phaseAt = clock;
      }
    }
    // A still scene: the start (arrows, no motion) or the end (the guides of the whole turn).
    function settleInstantly() {
      launch();
      const quiet = {};
      while (phase === 'play' && elapsed / P.DT < MAX_TICKS) {
        const t = M.playTick(W, view.bodies, play, quiet, tally, false);
        elapsed += P.DT;
        if (++guide.ticks % 3 === 0) view.bodies.forEach((b, i) => guide.paths[i].push(b.x, b.y));
        if (t.goal === null && endLead()) { launch(); continue; }
        if (t.goal !== null || W.settled(view.bodies)) { W.stop(view.bodies); phase = 'done'; }
      }
    }

    function draw() {
      if (stopped || container.hidden) return; // Off-page examples keep time with the visible pair.
      layout();
      presenter.drawScene();
    }
    function frameStep(now) {
      if (stopped) return;
      const dt = Math.min(.05, (now - (frameStep.last || now)) / 1000);
      frameStep.last = now;
      clock += dt * 1000;
      if (phase === 'plan' && clock - phaseAt > PLAN_MS) launch();
      if (phase === 'play') {
        if (clock >= fx.hitStopUntil) acc += dt; else acc = 0;
        let steps = 0;
        while (acc >= P.DT && phase === 'play' && steps++ < 48) { acc -= P.DT; tick(); }
      }
      if (phase === 'done' && clock - phaseAt > HOLD_MS) reset();
      presenter.emitSkaterEffects(dt);
      presenter.updatePopups(dt);
      presenter.updateEffects(dt);
      draw();
      raf = requestAnimationFrame(frameStep);
    }

    reset();
    layout();
    if (scene.show === 'start') { draw(); requestAnimationFrame(draw); }
    else if (scene.show === 'end' || reducedMotion()) { settleInstantly(); draw(); requestAnimationFrame(draw); }
    else raf = requestAnimationFrame(frameStep);

    return {
      element: box,
      dispose() {
        stopped = true;
        cancelAnimationFrame(raf);
        resize?.disconnect();
        presenter.dispose?.();
        box.remove();
      }
    };
  }

  root.ububallMiniRink = { createMiniRink };
})(globalThis);
