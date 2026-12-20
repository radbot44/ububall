/* Simulation-to-display body projection, seat coordinate transforms, and unified
   tick / post-goal / online playback driver shared across match and replay views. */
(function (root) {
  'use strict';

  const editions = typeof module === 'object' && module.exports ? require('../shared/editions.js') : root.ubuEditions;
  const PRESENTATION_KEYS = new Set(['playerIndex', 'name', 'voice', '_lastHitSound', '_lastWallSound']);
  const { startPresentedTurn } = typeof module === 'object' && module.exports
    ? require('./ububall-presentation.js') : root.ububallPresentation;
  // Match rulesets (shared/ububall-rules.js), loaded before this script in the page.
  const getRules = () => (typeof module === 'object' && module.exports ? require('../shared/ububall-rules.js') : root.ububallRules);
  // The physics of a match's rules, built on any physics instance `base`; `base` itself without rules.
  const worldCache = new WeakMap();
  function matchPhysics(base, rules) {
    if (!rules || !base?.forWorld) return base;
    let world = worldCache.get(rules);
    if (!world) { world = base.forWorld(getRules().world(rules)); worldCache.set(rules, world); }
    return world;
  }
  // Seat 1 sees the rink turned end for end about its centre: x becomes mirror.x - x.
  const STANDARD_MIRROR = Object.freeze({ x: 1000, y: 600 });
  function seatMirror(P) { const r = P?.rink; return r ? { x: r.left + r.right, y: r.top + r.bottom } : STANDARD_MIRROR; }

  function stripPresentation(sim) {
    if (!Array.isArray(sim)) return sim;
    for (const b of sim) {
      if (!b || typeof b !== 'object') continue;
      for (const k of PRESENTATION_KEYS) delete b[k];
    }
    return sim;
  }

  // Who plans each ubu. `players` are [{ id, kind, team }] with team as shown (0 left, 1 right) and kind
  // 'human' (plans on this device), 'cpu' (planned by the CPU), 'remote' (an online opponent) or 'demo'
  // (acted out by the home-screen demo). `control[i]` is the id of the player planning skater i: each team's
  // ubus go to its first player, or in a mixed lineup to the player whose `only` lists that ubu's place on the team,
  // with the CPU taking the rest. One id on both teams is one person playing both. `planner` is the player at this device's controls: only their ubus take input and
  // only their plans are shown.
  const LOCAL_PLAYERS = Object.freeze([{ id: 'p1', kind: 'human', team: 0 }, { id: 'cpu', kind: 'cpu', team: 1 }]);
  function setPlayers(state, players, leftCount, skaters, planner = players.find(p => p.kind === 'human')?.id ?? null) {
    state.players = players.map(p => ({ ...p }));
    state.control = Array.from({ length: skaters }, (_, i) => {
      const team = i < leftCount ? 0 : 1, place = team ? i - leftCount : i;
      return players.find(p => p.team === team && (!p.only || p.only.includes(place)))?.id ?? null;
    });
    state.planner = planner;
  }
  const ownsUbu = (state, i) => state.planner != null && state.control?.[i] === state.planner;
  function plannerIndices(state) {
    const out = [];
    (state.control || []).forEach((id, i) => { if (id != null && id === state.planner) out.push(i); });
    return out;
  }
  // The plans shown on the rink and in previews: the planner's own; everyone else's stay unseen.
  const visiblePlans = state => (state.plans || []).map((p, i) => ownsUbu(state, i) ? p : undefined);
  const isCpuSpectateState = state => Boolean(
    !state.demo && !state.online?.active && !state.theater && !state.tourTurn &&
    Array.isArray(state.players) && state.players.length > 0 && state.players.every(p => p.kind === 'cpu')
  );
  // A side's scoreboard name: You for the only human here, CPU against a human, or the side's own name.
  function teamLabel(state, team) {
    const p = (state.players || []).find(q => q.team === team);
    // A tournament match shows its teams' names (docs/tournaments.md).
    if (state.tournamentMatch && p?.name) return p.name;
    if (p?.kind === 'cpu') {
      if ((state.players || []).some(q => q.kind === 'human')) return 'CPU';
      return p.name || (team ? 'Amethyst' : 'Saffron');
    }
    if (p?.kind === 'human' && state.players.filter(q => q.kind === 'human').length === 1) return 'You';
    return p?.name || (team ? 'Amethyst' : 'Saffron');
  }
  // The side a local human plays in a match against the CPU, and the players for it.
  const cpuMatchPlayers = side => [{ id: 'p1', kind: 'human', team: side }, { id: 'cpu', kind: 'cpu', team: 1 - side }];
  // A mixed lineup from the setup board: `places` are the ubus people play on each team, the CPU plans each team's
  // rest. With `names`, each team's people are a player of their own on this device.
  const boardPlayers = ({ places, levels, names }) => [0, 1].flatMap(team => [
    ...(places[team].length ? [names
      ? { id: team ? 'amethyst' : 'saffron', kind: 'human', team, name: names[team], only: places[team] }
      : { id: 'p1', kind: 'human', team, only: places[team] }] : []),
    { id: `cpu${team}`, kind: 'cpu', team, level: levels[team] }]);
  // Two people sharing this device (hot-seat), each planning a side in secret.
  const HOTSEAT_PLAYERS = Object.freeze([{ id: 'saffron', kind: 'human', team: 0, name: 'Saffron' }, { id: 'amethyst', kind: 'human', team: 1, name: 'Amethyst' }]);
  const hotseatPlayers = (names = null) => HOTSEAT_PLAYERS.map((p, i) => ({ ...p, name: names?.[i] || p.name }));
  // The humans here in this turn's planning order: it rotates every turn, so with two players the device
  // changes hands once a turn (Saffron then Amethyst, then Amethyst then Saffron, ...).
  function planningOrder(state) {
    const humans = (state.players || []).filter((p, i, all) => p.kind === 'human' && all.findIndex(q => q.id === p.id) === i);
    const k = humans.length ? (Math.max(1, state.turn || 1) - 1) % humans.length : 0;
    return [...humans.slice(k), ...humans.slice(0, k)].map(p => p.id);
  }
  // Indices of the skaters a player plans.
  const playerIndices = (state, id) => (state.control || []).flatMap((c, i) => c === id ? [i] : []);

  function layoutOf(src) {
    const Rules = getRules();
    if (!src) return Rules.LAYOUT_3V3;
    if (Array.isArray(src)) return Rules.layoutFromBodies(src);
    if (src.counts && src.skaters) return src;
    if (src.settings?.roster) return Rules.rosterLayout(src);
    return Rules.LAYOUT_3V3;
  }

  function onlineOrder(items, seat, layout = null) {
    if (!seat) return items;
    const L = layout ? layoutOf(layout)
      : (Array.isArray(items) && items.length > 0 && items[0] && typeof items[0] === 'object' && 'team' in items[0]
        ? layoutOf(items) : getRules().LAYOUT_3V3);
    const [n0, n1] = L.counts;
    return [...items.slice(n0, n0 + n1), ...items.slice(0, n0), ...items.slice(n0 + n1)];
  }

  // Maps simulation bodies (server seat-0 order and coordinates) onto the displayed bodies.
  function viewIndex(i, seat, layout = null) {
    if (!seat) return i;
    const L = layout ? layoutOf(layout) : getRules().LAYOUT_3V3;
    const [n0, n1] = L.counts;
    return i < n0 ? i + n1 : i < n0 + n1 ? i - n0 : i;
  }

  function applySeatTransform(src, dst, i, seat = 0, mirror = STANDARD_MIRROR, layout = null) {
    if (seat) {
      dst.x = mirror.x - src.x; dst.y = mirror.y - src.y;
      dst.vx = -src.vx; dst.vy = -src.vy;
      dst.rotation = (src.rotation || 0) + Math.PI;
    } else {
      dst.x = src.x; dst.y = src.y;
      dst.vx = src.vx; dst.vy = src.vy;
      dst.rotation = src.rotation;
    }
    if (src.stickOffset) {
      const sign = seat ? -1 : 1;
      if (dst.stickOffset && typeof dst.stickOffset === 'object') {
        dst.stickOffset.x = sign * src.stickOffset.x;
        dst.stickOffset.y = sign * src.stickOffset.y;
      } else {
        dst.stickOffset = { x: sign * src.stickOffset.x, y: sign * src.stickOffset.y };
      }
    } else {
      delete dst.stickOffset;
    }
    const L = layout ? layoutOf(layout) : getRules().LAYOUT_3V3;
    const leftN = seat ? L.counts[1] : L.counts[0];
    dst.team = i < leftN ? 0 : i < L.skaters ? 1 : -1;
    if (i < L.skaters) dst.slot = i < leftN ? i : i - leftN;
    else {
      delete dst.slot;
      if (src.strikerTeam !== undefined || dst.strikerTeam !== undefined) {
        dst.strikerTeam = src.strikerTeam === undefined || src.strikerTeam < 0 ? -1 : (seat ? 1 - src.strikerTeam : src.strikerTeam);
      }
    }
    return dst;
  }

  // Pure simulation-to-simulation seat transform (used when taking over a replay from seat 1).
  function transformSimSeat(sim, seat = 0, mirror = STANDARD_MIRROR, layout = null) {
    const L = layout ? layoutOf(layout) : layoutOf(sim);
    return onlineOrder(structuredClone(sim), seat, L).map((b, i) => applySeatTransform(b, b, i, seat, mirror, L));
  }

  // The server's fouls as this seat sees them: teams swapped and the rink turned half round.
  function viewFouls(ububallMatch, f, seat, layout = null) {
    if (!f) return ububallMatch.newFouls();
    if (!seat) return structuredClone(f);
    return {
      ...f,
      crease: [f.crease[1], f.crease[0]],
      corner: f.corner === null ? null : 3 - f.corner,
      cards: f.cards.map(i => viewIndex(i, seat, layout))
    };
  }

  function defineSessionMethod(state, name, fn, { overwrite = false } = {}) {
    if (overwrite || !Object.prototype.hasOwnProperty.call(state, name)) {
      Object.defineProperty(state, name, { value: fn, enumerable: false, configurable: true, writable: true });
    }
  }

  function attachSessionMethods(state) {
    defineSessionMethod(state, '__isMatchSession', true, { overwrite: true });
    defineSessionMethod(state, 'setShot', (next, doc = (typeof document !== 'undefined' ? document : null)) => {
      state.shot = next;
      if (doc?.body?.dataset) doc.body.dataset.shot = next;
    });
    defineSessionMethod(state, 'bumpCpuGeneration', () => {
      state.cancelPreplan?.();
      state.cpuGeneration = (state.cpuGeneration || 0) + 1;
      state.cpuClient?.cancel?.();
    });
    defineSessionMethod(state, 'syncShownScores', sc => {
      if (Array.isArray(state.shownScores) && Array.isArray(sc)) {
        state.shownScores.splice(0, 2, ...sc);
      }
    });
    defineSessionMethod(state, 'loadWatchReplay', ({ stats: nextStats }) => {
      state.stats = nextStats;
      state.phase = 'replay';
      state.selected = 0;
      state.drag = null;
    });
    defineSessionMethod(state, 'endReplayState', () => {
      state.phase = 'over';
      state.recording = null;
    });
    defineSessionMethod(state, 'loadReplayTurn', ({ scores, turn, plans, guide }) => {
      state.scores = scores;
      state.turn = turn;
      state.plans = plans;
      state.guide = guide;
    });
    defineSessionMethod(state, 'takeOverFromReplay', (
      { roster, otherTeam, side = 0, hotseat = false, names = null, leftCount, simBodies, scores, turn, fouls, roundTurns, recording, progress },
      { ububallMatch, syncViewBodies } = {}
    ) => {
      state.roster = roster;
      if (otherTeam) state.otherTeam = otherTeam;
      state.hotseat = Boolean(hotseat);
      state.hotseatNames = hotseat ? names : null;
      state.locked = [];
      setPlayers(state, hotseat ? hotseatPlayers(names) : cpuMatchPlayers(side), leftCount ?? roster.length, layoutOf(recording.rules).skaters);
      state.fieldView.rules = recording.rules;
      state.fieldView.mode = ububallMatch.builtInId(recording.rules);
      (root.window ?? root)?.ubuAudio?.setFieldBounds?.(matchPhysics(state.P, state.fieldView.rules)?.rink);
      state.simBodies = simBodies;
      syncViewBodies?.(simBodies, 0);
      state.scores = scores;
      state.turn = turn;
      state.fouls = fouls;
      if (ububallMatch) {
        const L = layoutOf(recording.rules);
        state.play = ububallMatch.newPlay(null, L.skaters);
        state.tally = ububallMatch.newTally(L.skaters);
      }
      state.roundTurns = roundTurns;
      state.matchTicks = progress?.clock ?? 0;
      state.matchOvertime = progress?.overtime ?? null;
      state.playSegments = [];
      state.selected = plannerIndices(state)[0] ?? 0;
      state.drag = null;
      state.elapsed = 0;
      state.accumulator = 0;
      state.phase = 'plan';
      state.recording = recording;
    });
    defineSessionMethod(state, 'currentReplay', () => state.activePlayback || state.theater || null);
    defineSessionMethod(state, 'activeOnlineSim', () => {
      const pg = state.postGoal || null;
      const onl = state.online || null;
      const onlRep = state.onlineReplay || null;
      if (pg?.sim) return pg.sim;
      if (onlRep) {
        if ((onlRep.currentTick ?? 0) < onlRep.ticks) return onlRep.simBodies;
        if (onlRep.postGoalSim) return onlRep.postGoalSim;
      }
      return onl?.state?.game?.bodies ?? onlRep?.simBodies;
    });
    defineSessionMethod(state, 'shownSim', () => {
      const rep = state.goalReplay || state.currentReplay();
      if (rep) return rep.sim;
      const onl = state.online || null;
      if (onl?.active) return state.activeOnlineSim();
      return state.postGoal?.sim ?? state.simBodies;
    });
    defineSessionMethod(state, 'shownSeat', () => {
      const rep = state.goalReplay || state.currentReplay();
      if (rep) return rep.seat;
      const onl = state.online || null;
      if (onl?.active) return state.postGoal?.seat ?? 0;
      return 0;
    });
    return state;
  }

  function createMatchSession(bindings = {}) {
    const state = {
      fieldView: null,
      fieldEffects: null,
      dirtyMeters: null,
      layoutDirty: true,
      renderWidth: 1,
      renderHeight: 1,
      deviceWidth: 0,
      deviceHeight: 0,
      visibleRinkHeight: 600,
      roster: [],
      draft: [],
      otherTeam: [],
      simBodies: [],
      // One plan per skater in shown order; see setPlayers for who plans which.
      plans: [],
      players: [],
      control: [],
      planner: null,
      // Hot-seat: the players who have locked in this turn's plans, and whether the match is one.
      locked: [],
      hotseat: false,
      selected: 0,
      scores: [0, 0],
      shownScores: [0, 0],
      turn: 1,
      phase: 'plan',
      elapsed: 0,
      accumulator: 0,
      lastTime: 0,
      drag: null,
      dragDirty: false,
      drawingDragFrame: false,
      skaters: [],
      rinkWrap: null,
      // Each turn of the current play (motion since the field last rested), for goal replays.
      playSegments: [],
      goalReplay: null,
      goalReplayAt: 0,
      goalReplayDelayMs: 0,
      postGoal: null,
      authoritativeBodies: null,
      // The replay viewer (see watchReplay), and the match being recorded for the replay library.
      theater: null,
      activePlayback: null,
      recording: null,
      recordingOnline: false,
      lastSaved: Promise.resolve(null),
      lastCompletedReplay: null,
      cast: null,
      shot: 'home',
      returnShot: 'home',
      returnPortrait: false,
      handoffToMatch: false,
      // While a video export renders, effects and sounds run on its clock (ms) instead of the wall clock,
      // sounds go to its offline audio, and the field draws at its size.
      videoClock: null,
      videoAudio: null,
      cardShot: false,
      matchTicks: 0,
      matchOvertime: null,
      online: null,
      onlineReplay: null,
      onlineRoster: '',
      onlineTurn: 0,
      onlineDisconnected: false,
      onlinePhase: '',
      onlinePlanFouls: null,
      cpuClient: null,
      cpuGeneration: 0,
      cpuLevel: 'medium',
      cpuMode: 'standard',
      // The custom rules of the CPU match (New match → Custom), or null for cpuMode's built-in ones.
      cpuRules: null,
      cpuDone: false,
      cpuReady: Promise.resolve(),
      cpuMatchSeed: 0,
      // The home screen demo (CPU against CPU) plays silently.
      demo: false,
      demoLevels: ['medium', 'hard'],
      demoRun: 0,
      DEMO_STOP: null,
      inDiscord: false,
      planDeadline: 0,
      planPausedAt: null,
      firstTurnStep: null,
      firstTurnStarted: null,
      firstTurnSeen: false,
      // The floating spin slider: off by default (can be enabled in settings).
      spinSlider: false,
      // Touch aiming aid on phone screens: 'offset' (above the finger), 'magnifier' or 'off'.
      touchAim: 'offset',
      fieldBox: null,
      pullBehind: false,
      arrowGrab: null,
      dragStart: null,
      dragStartClient: null,
      dragClient: null,
      dragPointerType: '',
      dragMoved: false,
      dragMaxTravel: 0,
      dragLiftPx: 0,
      spinDrag: null,
      dragMode: null,
      tapGuards: false,
      setupFor: 'cpu',
      lineupMove: null,
      stats: [],
      play: null,
      tally: null,
      scoringPlayer: null,
      roundTurns: 0,
      fouls: null,
      hitStopUntil: 0,
      foulInfo: null,
      foulInfoKey: '',
      foulBox: null,
      guide: null,
      cameraMove: null,
      cameraDone: Promise.resolve(),
      resolveCameraDone: null,
      cameraStepRaf: 0,
      rinkMorphRaf: 0,
      pendingRinkOverride: undefined,
      pendingExitCollection: null,
      afterCollectionShrink: null,
      fullscreenRequest: null,
      lobbyGeneration: 0,
      lobbyView: null,
      savedTeams: null,
      teamIndex: -1,
      lastCpuSetup: null,
      knobs: [],
      collectionShownLength: 1000,
      collectionTargetLength: 1000,
      collectionLengthRaf: 0,
      collectionRotateHold: false,
      collectionLengthOverride: null,
      collectionShrinkingBox: null,
      collectionScrollRaf: 0,
      collectionPortrait: null,
      bugMode: 'standard'
    };
    if (bindings && typeof bindings === 'object') {
      Object.defineProperties(state, Object.getOwnPropertyDescriptors(bindings));
    }
    return attachSessionMethods(state);
  }

  function wrapSessionState(raw) {
    if (raw?.__isMatchSession) return raw;
    if (!raw || typeof raw !== 'object') return createMatchSession();
    return attachSessionMethods(raw);
  }

  function createBodyProjector(deps = {}) {
    const state = deps.state || deps.session || null;
    const {
      P,
      getEntries = () => state?.fieldView?.entries || null,
      getAnonymous = () => Boolean(state?.fieldView?.anonymous),
      anonymousName = i => `Ubu ${i + 1}`,
      isClassicMode = () => false,
      resolveEquippedSuper = (entry, i) => entry?.equippedSuper || P.SUPERS[i % P.SUPERS.length],
      getShownSim = () => null,
      getShownSeat = () => 0,
      getTargetBodies = () => state?.fieldView?.bodies || null,
      getDirtyMeters = () => state?.dirtyMeters || null,
      getMirror = () => seatMirror(matchPhysics(P, state?.fieldView?.rules))
    } = deps;
    const PROJECTED_STATIC = new WeakMap();

    function projectBody(cb, vb, i, seat = 0, entries = getEntries(), anonymous = getAnonymous(), layout = null) {
      const L = layout || layoutOf(state?.fieldView?.rules);
      const armed = vb.superArm;
      applySeatTransform(cb, vb, i, seat, getMirror(), L);
      vb.playerIndex = i;
      vb.omega = cb.omega;
      vb.radius = cb.radius;
      vb.mass = cb.mass;
      vb.friction = cb.friction;
      vb.grip = cb.grip;
      vb.maxSpin = cb.maxSpin;
      vb.curveMult = cb.curveMult;
      vb.curveFactor = cb.curveFactor;
      if (i < L.skaters) {
        const entry = entries ? entries[i] : null;
        const hasModel = Boolean(entry?.model);
        const classic = hasModel && isClassicMode();
        const anonLabel = anonymous ? anonymousName(i) : null;
        const cached = hasModel ? PROJECTED_STATIC.get(vb) : null;
        const staticOk = Boolean(cached &&
          cached.index === i && cached.entry === entry && cached.model === entry.model &&
          cached.fullName === entry.model.parts?.fullName && cached.voice === entry.model.voice &&
          cached.entrySuper === entry.equippedSuper && cached.cbSuper === cb.equippedSuper &&
          cached.classic === classic && cached.anonymous === anonymous && cached.anonLabel === anonLabel &&
          'personality' in vb && 'equippedSuper' in vb);
        vb.sizeMult = cb.sizeMult;
        vb.baseRadius = cb.baseRadius;
        vb.baseMass = cb.baseMass;
        vb.baseFriction = cb.baseFriction;
        vb.baseReach = cb.baseReach;
        vb.baseStrength = cb.baseStrength;
        vb.baseStability = cb.baseStability;
        vb.baseBounciness = cb.baseBounciness;
        vb.bounciness = cb.bounciness;
        vb.impulse = cb.impulse;
        vb.power = cb.power;
        vb.reach = cb.reach;
        vb.strength = cb.strength;
        vb.stability = cb.stability;
        vb.synergyMult = cb.synergyMult ?? 1;
        vb.chemistryMult = cb.chemistryMult ?? 1;
        vb.meter = cb.meter ?? 0;
        vb.daze = cb.daze || 0;
        vb.spinStrike = cb.spinStrike || 0;
        vb.launchSpin = cb.launchSpin || 0;
        vb.pocketTicks = cb.pocketTicks || 0;
        vb.pocketAngle = (cb.pocketAngle || 0) + (seat ? Math.PI : 0);
        vb.pocketHip = cb.pocketHip || 0;
        vb.ironCooldownTicks = cb.ironCooldownTicks || 0;
        vb.superTicks = cb.superTicks || 0;
        vb.superHoldTicks = cb.superHoldTicks || 0;
        vb.superBonusTicks = cb.superBonusTicks || 0;
        vb.superBonusRefund = cb.superBonusRefund || 0;
        vb.superActive = cb.superActive || null;
        vb.guarding = Boolean(cb.guarding);
        vb.ironGuard = Boolean(cb.ironGuard);
        vb.superArm = cb.superArm !== undefined ? Boolean(cb.superArm) : Boolean(armed);
        vb.stunned = Boolean(cb.stunned || cb.stunnedNext);
        if ('stunnedNext' in vb) delete vb.stunnedNext;
        vb.carded = Boolean(cb.carded);
        vb.holding = Boolean(cb.holding);
        vb.usedSuperThisTurn = Boolean(cb.usedSuperThisTurn);
        vb.superHit = Boolean(cb.superHit);
        vb.superRefunded = Boolean(cb.superRefunded);
        vb.shockwaveFired = Boolean(cb.shockwaveFired);
        if (hasModel) {
          if (!staticOk) {
            const fullName = entry.model.parts?.fullName;
            vb.name = anonymous ? anonLabel : fullName;
            vb.voice = entry.model.voice;
            vb.personality = entry.model.personality && typeof entry.model.personality === 'object' ? { ...entry.model.personality } : entry.model.personality;
            const sObj = entry.equippedSuper || (cb.equippedSuper ? { ...P.SUPERS[cb.equippedSuper.id], ...cb.equippedSuper } : resolveEquippedSuper(entry, i));
            vb.equippedSuper = classic ? null : (sObj ? { ...sObj } : null);
            PROJECTED_STATIC.set(vb, {
              index: i, entry, model: entry.model, fullName, voice: entry.model.voice,
              entrySuper: entry.equippedSuper, cbSuper: cb.equippedSuper,
              classic, anonymous, anonLabel
            });
          }
        } else {
          PROJECTED_STATIC.delete(vb);
          if (cb.personality && typeof cb.personality === 'object') vb.personality = { ...cb.personality }; else delete vb.personality;
          if (cb.equippedSuper && typeof cb.equippedSuper === 'object') vb.equippedSuper = { ...cb.equippedSuper };
          else if (cb.equippedSuper === null) vb.equippedSuper = null;
          else delete vb.equippedSuper;
          if (anonymous) vb.name = anonLabel;
        }
      } else {
        vb.onFire = Boolean(cb.onFire);
        vb.fireTicks = cb.fireTicks || 0;
        vb.pace = cb.pace || 0;
        vb.stuckTicks = cb.stuckTicks || 0;
        vb.strikerSlot = cb.strikerSlot;
        vb.strikerPower = cb.strikerPower;
        vb.strikerSynergy = cb.strikerSynergy ?? 1;
        vb.strikerTeam = cb.strikerTeam === undefined || cb.strikerTeam < 0 ? -1 : (seat ? 1 - cb.strikerTeam : cb.strikerTeam);
        vb.openingShot = Boolean(cb.openingShot);
      }
      return vb;
    }

    function viewBodies(items, seat = 0, entries = getEntries(), anonymous = getAnonymous()) {
      if (!items) return [];
      const L = layoutOf(items);
      return onlineOrder(items, seat, L).map((cb, i) => projectBody(cb, {}, i, seat, entries, anonymous, L));
    }

    function toViewBody(cb, sim = getShownSim(), seat = getShownSeat(), targetBodies = getTargetBodies()) {
      if (!cb) return null;
      const idx = sim?.indexOf(cb);
      if (idx === undefined || idx < 0) return cb;
      return targetBodies?.[viewIndex(idx, seat, layoutOf(sim))] || cb;
    }

    function syncViewBodies(sim = getShownSim(), seat = getShownSeat(), targetBodies = getTargetBodies(), anonymous = getAnonymous(), meters = getDirtyMeters(), entries = getEntries()) {
      if (!sim || !targetBodies) return targetBodies;
      const L = layoutOf(sim);
      if (targetBodies.length !== sim.length) targetBodies.length = sim.length;
      for (let i = 0; i < sim.length; i++) {
        const vi = viewIndex(i, seat, L);
        const vb = targetBodies[vi] ||= {};
        projectBody(sim[i], vb, vi, seat, entries, anonymous, L);
        if (meters) meters.add(vb);
      }
      return targetBodies;
    }

    // Fast kinematic-only sync for intermediate 240 Hz sub-steps and mid-tick FX callbacks.
    // Preserves exact per-tick positions/velocities/fire state for trails and collision FX
    // while deferring full static trait projection and dirtyMeters updates to once per frame.
    function syncTickBodies(sim = getShownSim(), seat = getShownSeat(), targetBodies = getTargetBodies()) {
      if (!sim || !targetBodies) return targetBodies;
      if (targetBodies.length !== sim.length) return syncViewBodies(sim, seat, targetBodies);
      const mirror = getMirror(), L = layoutOf(sim);
      for (let i = 0; i < sim.length; i++) {
        const vi = viewIndex(i, seat, L);
        const vb = targetBodies[vi];
        if (!vb || vb.playerIndex !== vi) {
          return syncViewBodies(sim, seat, targetBodies);
        }
        const cb = sim[i];
        applySeatTransform(cb, vb, vi, seat, mirror, L);
        vb.omega = cb.omega;
        vb.radius = cb.radius;
        vb.mass = cb.mass;
        if (vi < L.skaters) {
          vb.reach = cb.reach;
          vb.meter = cb.meter ?? 0;
          vb.daze = cb.daze || 0;
          vb.spinStrike = cb.spinStrike || 0;
          vb.launchSpin = cb.launchSpin || 0;
          vb.pocketTicks = cb.pocketTicks || 0;
          vb.pocketAngle = (cb.pocketAngle || 0) + (seat ? Math.PI : 0);
          vb.pocketHip = cb.pocketHip || 0;
          vb.ironCooldownTicks = cb.ironCooldownTicks || 0;
          vb.superTicks = cb.superTicks || 0;
          vb.superActive = cb.superActive || null;
          vb.guarding = Boolean(cb.guarding);
          vb.ironGuard = Boolean(cb.ironGuard);
          vb.stunned = Boolean(cb.stunned || cb.stunnedNext);
          vb.holding = Boolean(cb.holding);
        } else {
          vb.onFire = Boolean(cb.onFire);
          vb.fireTicks = cb.fireTicks || 0;
          vb.pace = cb.pace || 0;
          vb.stuckTicks = cb.stuckTicks || 0;
          vb.strikerSlot = cb.strikerSlot;
          vb.strikerPower = cb.strikerPower;
          vb.strikerSynergy = cb.strikerSynergy ?? 1;
          vb.openingShot = Boolean(cb.openingShot);
        }
      }
      return targetBodies;
    }

    let prevPose = null, prevPoseLen = 0, prevSeat = 0, hasPrevPose = false;

    function capturePose(sim = getShownSim(), seat = getShownSeat()) {
      if (!sim || !sim.length) { hasPrevPose = false; return; }
      const need = sim.length * 3;
      if (!prevPose || prevPose.length < need) prevPose = new Float64Array(need);
      const flip = Boolean(seat), mirror = getMirror();
      for (let i = 0; i < sim.length; i++) {
        const cb = sim[i], o = i * 3;
        prevPose[o] = flip ? mirror.x - cb.x : cb.x;
        prevPose[o + 1] = flip ? mirror.y - cb.y : cb.y;
        prevPose[o + 2] = (cb.rotation || 0) + (flip ? Math.PI : 0);
      }
      prevPoseLen = sim.length;
      prevSeat = seat;
      hasPrevPose = true;
    }

    function clearPose() {
      hasPrevPose = false;
    }

    // Blends view-body render pose (x, y, rotation) between the previous tick and current tick
    // without touching simulation state or trail sampling.
    function syncInterpolatedBodies(alpha = 1, sim = getShownSim(), seat = getShownSeat(), targetBodies = getTargetBodies()) {
      if (!sim || !targetBodies) return targetBodies;
      const t = alpha <= 0 ? 0 : (alpha >= 1 ? 1 : alpha);
      const canBlend = hasPrevPose && prevPoseLen === sim.length && prevSeat === seat && t < 1 - 1e-6;
      const flip = Boolean(seat), mirror = getMirror(), L = layoutOf(sim);
      for (let i = 0; i < sim.length; i++) {
        const vi = viewIndex(i, seat, L), vb = targetBodies[vi];
        if (!vb) continue;
        const cb = sim[i];
        const tx = flip ? mirror.x - cb.x : cb.x;
        const ty = flip ? mirror.y - cb.y : cb.y;
        const tr = (cb.rotation || 0) + (flip ? Math.PI : 0);
        if (canBlend) {
          const o = i * 3, px = prevPose[o], py = prevPose[o + 1], pr = prevPose[o + 2];
          const dx = tx - px, dy = ty - py;
          if (dx * dx + dy * dy <= 6400) {
            vb.x = px + dx * t;
            vb.y = py + dy * t;
            vb.rotation = pr + (tr - pr) * t;
            continue;
          }
        }
        vb.x = tx;
        vb.y = ty;
        vb.rotation = tr;
      }
      return targetBodies;
    }

    return { projectBody, viewBodies, toViewBody, syncViewBodies, syncTickBodies, capturePose, clearPose, syncInterpolatedBodies };
  }

  function createPlaybackDriver({
    P,
    getPhysics = () => P,
    ububallMatch,
    clockNow,
    impact,
    creditSave,
    popup,
    getBallView,
    traceGuide,
    recordTrails
  }) {
    function impactFor(stop, isGoal = stop >= (ububallMatch.HIT_STOP?.scoredGoal ?? 200)) {
      impact(stop, isGoal ? (ububallMatch.SCREEN_SHAKE?.goal ?? 2) : (ububallMatch.SCREEN_SHAKE?.default ?? 1));
    }

    function applyTickEvents(sim, { saves, struck, stop, applyIron = true, syncFn = null, viewFn, isGoal, onStop = null }) {
      if (syncFn && (saves.length || struck)) syncFn();
      for (const s of saves) {
        const iron = Boolean(s.iron);
        if (applyIron && iron && sim[s.index]) sim[s.index].ironGuard = true;
        creditSave(viewFn(sim[s.index], s), s.own, iron);
      }
      if (struck) {
        const ballView = getBallView();
        if (ballView) popup(ballView, 'Spin strike!');
      }
      if (!stop) return false;
      impactFor(stop, isGoal);
      if (onStop) onStop(stop);
      return true;
    }

    function stepPostGoalFrame(sim, fx, syncFn, trace = false) {
      const P = getPhysics();
      P.stepPostGoal(sim, P.DT, fx.hit || fx.collide, fx.wall, fx.shock || fx.shockwave, fx.super);
      syncFn();
      if (trace) traceGuide(sim);
      recordTrails();
      if (!P.settled(sim.slice(0, ububallMatch.skaterEndOf(sim)))) return false;
      P.stop(sim);
      syncFn();
      return true;
    }

    function runPlaybackTicks(state, delta, speed, maxSteps, getHitStop, onStep) {
      state.steps += delta / P.DT * speed;
      for (let n = 0; state.steps >= 1 && n < maxSteps; n++) {
        const result = onStep();
        if (result === 'stop') break;
        if (result === 'reset') { state.steps = 0; break; }
        if (result === 'continue') continue;
        state.steps--;
        if (result === 'hold' || clockNow() < getHitStop()) { state.steps = 0; break; }
      }
    }

    // Shared post-goal slow-motion skater glide used identically by local and online goals.
    function advancePostGoal(postGoal, state, simDelta, fx, syncFn, maxSteps = 48, getHitStop = () => 0, onBeforeStep = null) {
      if (!postGoal || !postGoal.sim) return false;
      if (clockNow() < getHitStop()) { state.steps = 0; return true; }
      state.steps += simDelta / P.DT;
      let steps = 0;
      while (steps++ < maxSteps && state.steps >= 1) {
        state.steps -= 1;
        if (state.onTick) state.onTick();
        postGoal.ticks++;
        onBeforeStep?.();
        if (stepPostGoalFrame(postGoal.sim, fx, syncFn, true)) return false;
      }
      return true;
    }

    // Steps an online resolved turn along the authoritative server clock with per-tick view sync and trails.
    function stepOnlineTurn({
      replay,
      nowMs,
      seat,
      fouls,
      fx,
      syncSim,
      syncTick = syncSim,
      onBeforeStep = null,
      syncInterpolated = null,
      toView,
      onGoalReached,
      onSettledTurnEnd
    }) {
      if (!replay || !replay.simBodies) return { active: false, fouls };
      const elapsedSec = Math.max(0, (nowMs - replay.startedAt - (replay.paused || 0)) / 1000);
      const exactTick = elapsedSec / P.DT;
      const targetTick = Math.min(replay.ticks, Math.floor(exactTick));
      if (replay.currentTick === undefined) replay.currentTick = 0;

      const simFouls = viewFouls(ububallMatch, fouls, seat);
      if (targetTick - replay.currentTick > 60) {
        while (replay.currentTick < targetTick - 8) {
          P.step(replay.simBodies, P.DT, fx.trackTouch);
          traceGuide(replay.simBodies);
          replay.currentTick++;
          ububallMatch.lapseFouls(P, replay.simBodies, simFouls);
        }
      }

      let stepped = false, tickStruck = false, stoppedByEvent = false;
      const onHit = contact => {
        if (contact?.spinStruck) tickStruck = true;
        fx.hit?.(contact);
      };
      while (replay.currentTick < targetTick) {
        tickStruck = false;
        onBeforeStep?.();
        P.step(replay.simBodies, P.DT, onHit, fx.wall, fx.shock, fx.super);
        traceGuide(replay.simBodies);
        replay.currentTick++;
        stepped = true;
        ububallMatch.lapseFouls(P, replay.simBodies, simFouls);
        const struck = tickStruck || Boolean(replay.struck?.includes(replay.currentTick));
        const now = replay.currentTick;
        const saves = (replay.saves || []).filter(s => s.tick === now);
        // Hit-stop holds the replay clock back so the rest of the turn plays on after the pause.
        const stop = replay.stops?.find(s => s.tick === now)?.ms;
        syncTick();
        const stopped = applyTickEvents(replay.simBodies, {
          saves, struck, stop, applyIron: true,
          syncFn: null,
          viewFn: b => toView(b),
          isGoal: replay.goal !== null && now >= replay.ticks,
          onStop: ms => { replay.paused = (replay.paused || 0) + ms; }
        });
        recordTrails();
        if (stopped) { stoppedByEvent = true; break; }
      }

      if (stepped || !syncInterpolated) {
        if (stepped || replay.currentTick < replay.ticks) syncSim();
      }
      if (syncInterpolated && (stepped || replay.currentTick < replay.ticks)) {
        const activeTurn = replay.currentTick < replay.ticks && !stoppedByEvent;
        const alpha = activeTurn && replay.currentTick === targetTick ? Math.max(0, Math.min(1, exactTick - targetTick)) : 1;
        syncInterpolated(alpha);
      }
      const nextFouls = !replay.fouled ? viewFouls(ububallMatch, simFouls, seat) : fouls;

      if (replay.goal !== null && replay.currentTick >= replay.ticks && !replay.goalPlayed) {
        replay.goalPlayed = true;
        onGoalReached?.();
      }
      if (replay.currentTick >= replay.ticks) {
        onSettledTurnEnd?.();
      }

      return { active: replay.currentTick < replay.ticks, fouls: nextFouls };
    }

    return {
      impactFor,
      applyTickEvents,
      stepPostGoalFrame,
      runPlaybackTicks,
      advancePostGoal,
      stepOnlineTurn
    };
  }

  function presFallback() {
    if (root.ububallPresentation) return root.ububallPresentation;
    if (typeof require === 'function') {
      try { return require('./ububall-presentation.js'); } catch { return null; }
    }
    return null;
  }

  function makeLookup(deps = {}) {
    const state = wrapSessionState(deps.state ?? deps.session ?? deps);
    const act = deps.actions || null;
    // Every hook a controller looks up must be wired: a missing one is a wiring bug, so it throws here
    // instead of quietly doing nothing.
    const fn = name => {
      const hook = deps[name] ?? act?.[name] ?? state[name];
      if (hook === undefined) throw new Error(`Playback hook "${name}" is not wired.`);
      return hook;
    };
    const $ = id => fn('$')(id);
    const getDoc = () => deps.document ?? root.document ?? (typeof document !== 'undefined' ? document : null);
    const getWin = () => deps.window ?? root.window ?? root;
    const getPerf = () => deps.performance ?? root.performance ?? (typeof performance !== 'undefined' ? performance : null);
    const getRaf = () => (deps.requestAnimationFrame !== undefined ? deps.requestAnimationFrame : act?.requestAnimationFrame) ?? root.requestAnimationFrame;
    const getSetTimeout = () => deps.setTimeout ?? act?.setTimeout ?? (typeof setTimeout === 'function' ? setTimeout : null);
    const getClearTimeout = () => deps.clearTimeout ?? act?.clearTimeout ?? (typeof clearTimeout === 'function' ? clearTimeout : null);
    return { state, act, fn, $, getDoc, getWin, getPerf, getRaf, getSetTimeout, getClearTimeout };
  }

  function resolveEquippedSuper(P, entry, slotIndex = 0) {
    if (!entry) return P.SUPERS[0];
    const id = entry.equippedSuper?.id ?? ((entry.model?.supers?.[0] ?? slotIndex) % 8);
    const mastery = P.superMastery(entry.model?.supers, id);
    return { ...P.SUPERS[id], ...mastery };
  }

  function restoreEntry(P, ubu, saved, resolveSuper = (entry, i) => resolveEquippedSuper(P, entry, i)) {
    if (!saved || !saved.dna) return null;
    const hasSuper = saved.equippedSuper?.id != null;
    const rawDNA = ubu.fromCode(saved.dna);
    const model = editions.decorate(ubu.decode(rawDNA), saved.edition);
    return {
      key: saved.key || ('custom-' + saved.dna.slice(0, 8)),
      dna: saved.dna,
      label: saved.label || model.parts.fullName,
      model,
      equippedSuper: hasSuper ? resolveSuper({ model, equippedSuper: saved.equippedSuper }) : null
    };
  }

  function formatDrawerSuperStatus(body) {
    const meterVal = Math.max(0, Math.min(100, body?.meter || 0));
    const meterPct = Math.floor(meterVal);
    if (body?.superArm) return `Armed · ${meterPct}%`;
    if (body?.carded) return `${meterPct}% · Carded`;
    if (body?.stunned) return `${meterPct}% · Stunned`;
    if (meterVal >= 100) return '100% · Ready';
    return `${meterPct}%`;
  }

  function createMeterController(deps = {}) {
    const { state, fn, $ } = makeLookup(deps);
    const getP = () => matchPhysics(deps.P ?? state.P, state.fieldView?.rules);
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;

    function creditSave(body, own, iron = false) {
      const P = getP(), ububallMatch = getMatch();
      if (!own && body) {
        const live = !state.online?.active && !state.goalReplay && !state.theater && !state.activePlayback;
        const shooter = live ? state.play?.lastTouch?.[1 - body.team] : undefined;
        state.presenter?.saveFaces?.(body, shooter === undefined ? undefined : state.fieldView.bodies[shooter] || null);
      }
      if (iron && body) body.ironGuard = true;
      fn('popup')(body, iron ? (own ? 'Trap!' : 'Big save!') : own ? 'Save...' : 'Save!');
      if (iron) {
        fn('steamRing')(body.x, body.y, body.radius);
        fn('gameAudio')()?.playIronSave?.();
      } else {
        fn('gameAudio')()?.playSave?.({ own: Boolean(own) });
      }
      if ((state.phase !== undefined && state.phase !== 'play') || own || state.online?.active || state.goalReplay || state.theater || state.activePlayback) return;
      const viewBodies = state.fieldView.bodies || [];
      const simBodies = state.simBodies || [];
      const idx = viewBodies.indexOf(body);
      const simBody = idx >= 0 && simBodies[idx] ? simBodies[idx] : body;
      const classic = Boolean(fn('classicMode')());
      for (const changed of ububallMatch.gainMeter(P, simBodies, state.stats, simBody, ububallMatch.meterRules(P).save, classic)) {
        const cIdx = simBodies.indexOf(changed);
        const vb = cIdx >= 0 && viewBodies[cIdx] ? viewBodies[cIdx] : changed;
        vb.meter = changed.meter;
        state.dirtyMeters?.add(vb);
      }
    }

    function contactMeter(a, b, speed, passerSlot = -1) {
      const P = getP(), ububallMatch = getMatch();
      if ((state.phase !== undefined && state.phase !== 'play') || state.online?.active || state.goalReplay || state.theater || state.activePlayback) return;
      const tick = (state.matchTicks || 0) + Math.round(((state.elapsed || 0) + P.DT) / P.DT);
      const viewBodies = state.fieldView.bodies || [];
      const simBodies = state.simBodies || [];
      const ia = viewBodies.indexOf(a), ib = viewBodies.indexOf(b);
      const sa = ia >= 0 && simBodies[ia] ? simBodies[ia] : a;
      const sb = ib >= 0 && simBodies[ib] ? simBodies[ib] : b;
      const classic = Boolean(fn('classicMode')());
      for (const changed of ububallMatch.contactMeter(P, simBodies, state.stats, sa, sb, speed, tick, classic, passerSlot)) {
        const cIdx = simBodies.indexOf(changed);
        const vb = cIdx >= 0 && viewBodies[cIdx] ? viewBodies[cIdx] : changed;
        vb.meter = changed.meter;
        state.dirtyMeters?.add(vb);
      }
    }

    function flushMeters() {
      const meters = state.dirtyMeters;
      if (!meters) return;
      const setFill = fn('setMeterFill');
      const P = getP();
      const hudSuperText = $('stadium-super-text');
      for (const body of meters) {
        const idx = body.playerIndex;
        const meterVal = Math.max(0, Math.min(100, body.meter || 0));
        const fill = $(`super-fill-${idx}`), pct = $(`super-pct-${idx}`), panel = $(`super-panel-${idx}`);
        if (fill) setFill?.(fill, body.meter);
        panel?.classList?.toggle?.('ready', !body.superArm && getMatch().superAvailable(getP(), body));
        if (pct && !body.carded && !body.stunned && !body.superArm) {
          const pctTxt = getMatch().superAvailable(getP(), body) ? 'Ready' : `${Math.floor(meterVal)}%`;
          if (pct.textContent !== pctTxt) pct.textContent = pctTxt;
        }
        if (hudSuperText && idx === state.selected && !body.carded && !body.stunned && !body.superArm) {
          const s = body.equippedSuper || P?.SUPERS?.[0];
          const sName = s?.name || 'Super';
          const hudTxt = `${sName} ${Math.floor(meterVal)}%`;
          if (hudSuperText.textContent !== hudTxt) hudSuperText.textContent = hudTxt;
        }
        const pill = $(`portrait-pill-${idx}`);
        if (pill) {
          pill.style?.setProperty?.('--meter', `${meterVal.toFixed(1)}%`);
          pill.classList?.toggle?.('ready', !body.superArm && getMatch().superAvailable(getP(), body));
          pill.classList?.toggle?.('armed', Boolean(body.superArm));
        }
        const drawerSuper = $('stat-drawer-super');
        if (drawerSuper?.dataset?.player != null && Number(drawerSuper.dataset.player) === idx) {
          const drawerFill = $('stat-drawer-super-fill');
          const drawerPct = $('stat-drawer-super-pct');
          if (drawerFill) setFill?.(drawerFill, body.meter);
          drawerSuper.classList?.toggle?.('ready', !body.superArm && getMatch().superAvailable(getP(), body));
          drawerSuper.classList?.toggle?.('armed', Boolean(body.superArm));
          if (drawerPct) {
            const drawerTxt = formatDrawerSuperStatus(body);
            if (drawerPct.textContent !== drawerTxt) drawerPct.textContent = drawerTxt;
          }
        }
      }
      meters.clear();
    }

    return { creditSave, contactMeter, flushMeters };
  }

  function createPlanClockController(deps = {}) {
    const { state, fn, $, getDoc, getPerf } = makeLookup(deps);
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;

    function localPlayBlocked() {
      const doc = getDoc();
      const isHome = fn('isHomeShot');
      const rosterDlg = $('roster-dialog');
      return (state.demo && state.demoHeld) || (state.shot !== 'match' && state.shot !== 'replay' && !(state.demo && isHome())) ||
        Boolean(doc?.hidden) ||
        Boolean(rosterDlg?.classList?.contains?.('open') || rosterDlg?.open) ||
        Boolean($('pause-menu')?.open) ||
        Boolean($('match-help')?.open) ||
        Boolean($('stats-dialog')?.open) ||
        Boolean(doc?.querySelector?.('.game-dialog[open]')) ||
        Boolean(state.foulInfo && !state.online?.active);
    }
    // A lesson holds the Blitz clock (only the clock, never play) until your attempt starts (web/ububall.js).
    const clockHeld = () => localPlayBlocked() || Boolean(state.tourClockHeld);

    function startPlanClock() {
      const ububallMatch = getMatch();
      const now = getPerf()?.now?.() ?? 0;
      state.planDeadline = now + (ububallMatch.planningMilliseconds(state.fieldView.rules) ?? Infinity);
      state.planPausedAt = clockHeld() ? now : null;
    }

    function updateLocalPlanClock(blocked = localPlayBlocked()) {
      blocked ||= Boolean(state.tourClockHeld);
      const blitz = Boolean(fn('blitzMode')());
      if (state.online?.active || state.phase !== 'plan' || !blitz) return;
      const now = getPerf()?.now?.() ?? 0;
      if (blocked) state.planPausedAt ??= now;
      else if (state.planPausedAt !== null) {
        state.planDeadline += now - state.planPausedAt;
        state.planPausedAt = null;
      }
    }

    function drainClock(hidden, left, total = getMatch().planningMilliseconds(state.fieldView.rules)) {
      const strip = $('clock-strip');
      if (strip && strip.hidden !== hidden) strip.hidden = hidden;
      if (!hidden && strip?.firstChild) {
        const xf = `scaleX(${Math.min(1, left / total)})`;
        if (strip.firstChild.style.transform !== xf) strip.firstChild.style.transform = xf;
      }
    }

    function updateClock() {
      const setHidden = (el, next) => { if (el && el.hidden !== next) el.hidden = next; };
      const clock = $('blitz-clock');
      const blitz = Boolean(fn('blitzMode')());
      const progress = $('match-progress'), M = getMatch(), rules = state.fieldView.rules;
      if (progress && rules) {
        const th = state.theater, snapshot = th?.replay.turns[th.index];
        const onlineGame = state.online?.active ? state.online.state?.game : null;
        const tick = snapshot ? th.tick : state.phase === 'play' ? Math.round(state.elapsed * 240) : 0;
        const clock = snapshot ? (snapshot.progress?.clock ?? 0) + tick : onlineGame ? onlineGame.clock ?? 0 : (state.matchTicks ?? 0) + tick;
        const final = snapshot ? (th.index === th.replay.turns.length - 1 && tick >= snapshot.ticks ? th.replay.final : null)
          : state.phase === 'over' ? { winner: onlineGame ? onlineGame.winner : state.scores[0] === state.scores[1] ? null : 0 } : null;
        const turnDone = state.phase === 'over' || state.phase === 'goal';
        const turns = snapshot ? snapshot.turn - (tick < snapshot.ticks ? 1 : 0) : onlineGame ? onlineGame.turn - 1 : state.turn - (turnDone ? 0 : 1);
        const overtime = snapshot ? (tick >= snapshot.ticks ? root.ububallReplay?.endOfTurn(rules, snapshot)?.outcome.overtime : snapshot.progress?.overtime) : onlineGame ? onlineGame.overtime : state.matchOvertime;
        const txt = M.victoryActive(rules) ? M.victoryLabels(rules, state.scores, clock, turns, overtime, final).join(' · ') : '';
        progress.hidden = !txt;
        if (progress.textContent !== txt) progress.textContent = txt;
      }
      if (state.online?.active) {
        const s = state.online.state;
        // Every online match has a planning clock, whatever its rules.
        const hideClock = s?.phase !== 'plan';
        setHidden(clock, hideClock);
        const left = hideClock ? 0 : Math.max(0, s.deadline === null ? s.remaining : s.deadline - state.online.now());
        if (!hideClock && clock) {
          const txt = Math.ceil(left / 1000) + 's';
          if (clock.textContent !== txt) clock.textContent = txt;
        }
        drainClock(hideClock, left, s?.planningMs);
        const other = s ? 1 - s.seat : 1;
        fn('updateRoomStatus')(s);
        const hideForfeit = !s || s.room || s.spectator || s.phase === 'over' || !s.connected[s.seat] || s.connected[other] || s.disconnectedAt[other] === null || state.online.now() - s.disconnectedAt[other] < 60000;
        setHidden($('online-forfeit'), hideForfeit);
        return;
      }
      const hideClock = !blitz || state.phase !== 'plan' || isCpuSpectateState(state);
      setHidden(clock, hideClock);
      const left = hideClock ? 0 : Math.max(0, state.planDeadline - (state.planPausedAt ?? getPerf()?.now?.() ?? 0));
      if (!hideClock && clock) {
        const txt = Math.ceil(left / 1000) + 's';
        if (clock.textContent !== txt) clock.textContent = txt;
      }
      drainClock(hideClock, left);
    }

    return { startPlanClock, localPlayBlocked, updateLocalPlanClock, updateClock, drainClock };
  }

  function stepFrameEffects(deps = {}) {
    const { state, fn } = makeLookup(deps);
    const ububallMatch = deps.ububallMatch ?? state.ububallMatch;
    const delta = deps.delta ?? 0;
    const active = deps.active !== undefined ? deps.active : !fn('localPlayBlocked')();
    const phase = state.phase;
    const theater = state.theater;
    const goalReplay = state.goalReplay;
    const postGoal = state.postGoal;
    const pulseFrozen = Boolean(fn('pulseMode')()) && (state.roundTurns || 0) > 0 && (phase === 'plan' || phase === 'cpu-wait' || phase === 'waiting' || phase === 'reveal');
    const exporting = fn('isExporting')();
    const clockNow = fn('clockNow')();
    let speed = 1;
    if (!active || clockNow < (state.hitStopUntil || 0) || pulseFrozen) speed = 0;
    else if (theater) speed = theater.paused || exporting ? 0 : theater.speed;
    else if (goalReplay) speed = goalReplay.played >= goalReplay.total ? 0.5 : ububallMatch.replaySpeed(goalReplay.total - goalReplay.played);
    else if (postGoal) speed = ububallMatch.postGoalSpeed(postGoal.ticks);
    const simDelta = delta * speed;
    if (active && !theater?.paused && !exporting) fn('updatePopups')(delta, state.fieldEffects?.popups);
    if (active && !theater?.paused && !exporting && !pulseFrozen) fn('updateEffects')(simDelta);
    let handledReplay = false;
    if (theater) {
      handledReplay = true;
      if (active && !exporting) fn('advanceReplay')(delta);
    }
    return { simDelta, speed, pulseFrozen, exporting, handledReplay };
  }

  function createFrameLoop(deps = {}) {
    const { state, fn, $, getDoc, getWin, getPerf, getRaf } = makeLookup(deps);
    const getP = () => matchPhysics(deps.P ?? state.P, state.fieldView?.rules);
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;
    const postGoalState = { steps: 0, onTick: null };
    let rafPending = false;
    const scheduleFrame = () => {
      if (rafPending) return;
      const raf = getRaf();
      if (!raf) return;
      rafPending = true;
      raf(frame);
    };
    const wakeFrame = () => {
      if (!rafPending) scheduleFrame();
    };
    const doc = getDoc(), win = getWin();
    doc?.addEventListener?.('visibilitychange', wakeFrame);
    win?.addEventListener?.('ubu:screen', wakeFrame);
    win?.addEventListener?.('pointerdown', wakeFrame, { passive: true });
    win?.addEventListener?.('keydown', wakeFrame, { passive: true });

    function frame(time) {
      rafPending = false;
      const P = getP(), ububallMatch = getMatch();
      const delta = state.lastTime ? Math.min(1 / 15, Math.max(0, (time - state.lastTime) / 1000)) : 0;
      state.lastTime = time;
      const active = !fn('localPlayBlocked')();
      fn('updateLocalPlanClock')(!active);
      fn('updateClock')();
      const perfNow = getPerf()?.now?.() ?? 0;
      if (state.online?.active) {
        if (state.phase === 'plan') state.online.send?.(fn('networkMoves')());
        if (state.goalReplayAt && perfNow >= state.goalReplayAt) {
          state.goalReplayAt = 0;
          fn('startGoalReplay')();
        }
      } else {
        if (active && !state.tourClockHeld && !isCpuSpectateState(state) && fn('blitzMode')() && state.phase === 'plan' && perfNow >= state.planDeadline) $('launch')?.click?.();
        if (state.goalReplayAt) {
          if (active) state.goalReplayDelayMs -= delta * 1000;
          if (active && state.goalReplayDelayMs <= 0) {
            state.goalReplayAt = 0; state.goalReplayDelayMs = 0;
            if (state.phase === 'over' && !state.demo) {
              const lead = state.scores[0] - state.scores[1];
              fn('banner')(lead === 0 ? 'Draw' : fn('sideWins')(lead > 0 ? 0 : 1), 3500, lead === 0 ? undefined : lead > 0 ? 'home' : 'away');
            }
            fn('startGoalReplay')();
          }
        }
      }
      if ((state.goalReplay && !state.demo) || (state.replaySkip && !state.replaySkip.hidden)) fn('updateReplaySkip')(state.goalReplay);
      if (!active) { state.lastTime = 0; state.accumulator = 0; postGoalState.steps = 0; }
      const fx = state.fieldEffects || {};
      const hadEffects = fx.particles?.length || fx.fireworks?.length || fx.trails?.some?.(trail => trail.length) || fx.shockwaves?.length || fx.goalCall || fx.fireWarp || fx.koWarp ||
        fx.materialEmitters?.some(e => e.wake?.points.length || e.wake?.hits.length) ||
        fx.ripples?.length || fx.pings?.length || fx.popups?.length || fx.contactMarks?.length || fx.guardFlexes?.length || fx.launchNicks?.length || fx.ubuRecoils?.length || fx.impactFaces?.length || fx.playFaces?.length || fx.wallSmudges?.length || fx.tapeCatches?.length || fx.ballTapWarp ||
        fx.kickoffGlow || fx.goalSweep || (fx.danger?.[0] > .02) || (fx.danger?.[1] > .02);
      const { simDelta, handledReplay } = stepFrameEffects({ state, actions: deps, ububallMatch, delta, active });
      if (!handledReplay) {
        if ((state.phase === 'play' || state.postGoal) && active && !state.online?.active) {
          const _tSim = state.bench?.rec ? (getPerf()?.now?.() ?? 0) : 0;
          const syncTick = fn('syncTickBodies');
          const syncView = fn('syncViewBodies');
          const stepSync = typeof syncTick === 'function' ? syncTick : syncView;
          const capPose = fn('capturePose');
          const clrPose = fn('clearPose');
          const syncInterp = fn('syncInterpolatedBodies');
          const clockNowFn = fn('clockNow');
          const hitStop = () => state.hitStopUntil || 0;
          const liveFx = deps.liveFx ?? state.liveFx;
          if (state.postGoal) {
            postGoalState.onTick = () => { state.elapsed += P.DT; };
            if (!fn('advancePostGoal')(state.postGoal, postGoalState, simDelta, liveFx, () => stepSync?.(state.postGoal.sim || state.simBodies, 0), 48, hitStop,
              typeof capPose === 'function' ? () => capPose(state.postGoal.sim || state.simBodies, 0) : null)) state.postGoal = null;
            syncView?.(state.postGoal?.sim || state.simBodies, 0);
            if (state.postGoal && typeof syncInterp === 'function') {
              syncInterp((clockNowFn?.() ?? 0) < (state.hitStopUntil || 0) ? 1 : postGoalState.steps, state.postGoal.sim || state.simBodies, 0);
            }
          } else {
            if ((clockNowFn?.() ?? 0) < (state.hitStopUntil || 0)) state.accumulator = 0; else state.accumulator += simDelta;
            let steps = 0, steppedPlay = false;
            while (steps++ < 48 && state.accumulator >= P.DT && state.phase === 'play') {
              steppedPlay = true;
              if (typeof capPose === 'function') capPose(state.simBodies, 0);
              const tick = ububallMatch.playTick(P, state.simBodies, state.play, liveFx, state.tally), { goal } = tick;
              state.elapsed += P.DT; state.accumulator -= P.DT;
              ububallMatch.lapseFouls(P, state.simBodies, state.fouls); fn('traceGuide')(state.simBodies);
              stepSync?.(state.simBodies, 0);
              fn('applyTickEvents')(state.simBodies, {
                saves: tick.saves, struck: tick.struck, stop: tick.stop, applyIron: false,
                viewFn: (_, s) => state.fieldView.bodies[s.index], isGoal: goal !== null,
                onStop: () => { state.accumulator = 0; if (typeof clrPose === 'function') clrPose(); }
              });
              fn('noteEvents')(Math.round(state.elapsed / P.DT), tick.saves, tick.stop);
              state.tourTurn?.observe(tick, state.simBodies);
              fn('recordTrails')();
              if (goal !== null || P.settled(state.simBodies) || Math.round(state.elapsed / P.DT) >= ububallMatch.liveTurnTicks(state.fieldView.rules, state.matchTicks, state.matchOvertime)) {
                postGoalState.steps = 0;
                fn('finishTurn')(goal);
                if (typeof clrPose === 'function') clrPose();
                if (goal !== null) break;
              }
            }
            if (steppedPlay && state.phase === 'play') syncView?.(state.simBodies, 0);
            if (state.phase === 'play' && typeof syncInterp === 'function') {
              syncInterp((clockNowFn?.() ?? 0) < (state.hitStopUntil || 0) ? 1 : state.accumulator / P.DT, state.simBodies, 0);
            }
          }
          if (state.bench?.rec) state.bench.rec.simMs += ((getPerf()?.now?.() ?? 0) - _tSim);
          if (state.phase === 'play' || state.postGoal) fn('emitSkaterEffects')(simDelta);
          fn('draw')();
        } else if (state.goalReplay && active) {
          fn('advanceGoalReplay')(delta);
        } else if (state.online?.active && active && (state.postGoal || (state.onlineReplay && !state.onlineReplay.settledSynced))) {
          const turnRunning = Boolean(state.onlineReplay && (state.onlineReplay.currentTick ?? 0) < state.onlineReplay.ticks);
          if (turnRunning) fn('playOnlineReplay')();
          else if (state.postGoal) {
            postGoalState.onTick = null;
            const seat = state.postGoal.seat ?? state.online.state?.seat ?? 0;
            const replayFx = deps.replayFx ?? state.replayFx;
            const capPose = fn('capturePose');
            const syncView = fn('syncViewBodies');
            const syncInterp = fn('syncInterpolatedBodies');
            const clockNowFn = fn('clockNow');
            if (!fn('advancePostGoal')(state.postGoal, postGoalState, simDelta, replayFx, () => syncView?.(state.postGoal.sim, seat), 48, () => state.hitStopUntil || 0,
              typeof capPose === 'function' ? () => capPose(state.postGoal.sim, seat) : null)) state.postGoal = null;
            if (state.postGoal && typeof syncInterp === 'function') {
              syncInterp((clockNowFn?.() ?? 0) < (state.hitStopUntil || 0) ? 1 : postGoalState.steps, state.postGoal.sim, seat);
            }
          }
          if ((state.onlineReplay && (state.onlineReplay.currentTick ?? 0) < state.onlineReplay.ticks) || state.postGoal) fn('emitSkaterEffects')(simDelta);
          fn('draw')();
        } else if ((active || (state.dragDirty && state.foulInfo && state.shot === 'match' && !getDoc()?.hidden)) && (state.dragDirty || hadEffects || (state.phase === 'plan' && (deps.presenter ?? state.presenter)?.getPredictionCache?.()?.data?.goal !== null) || (!(deps.reducedMotion ?? state.reducedMotion)?.matches && (fn('foulsShowing')() || (state.fieldView.bodies || []).some(b => b.meter >= 100 || b.superArm || b.superActive || (P.dazeSlow && P.dazeSlow(b) > 0)))))) {
          if (state.dragDirty) { state.dragDirty = false; state.drawingDragFrame = true; fn('sync')(); }
          try { fn('draw')(); } finally { state.drawingDragFrame = false; }
        }
      }
      if (state.firstTurnStep !== null) fn('animateFirstTurnGuide')(time, active);
      fn('flushMeters')();
      const canSleep = !active && !state.online?.active && !state.dragDirty && state.firstTurnStep === null &&
        (Boolean(getDoc()?.hidden) || state.shot === 'mint' || state.shot === 'collection');
      if (!canSleep) scheduleFrame();
    }

    return { postGoalState, frame, wakeFrame };
  }

  function createSummaryController(deps = {}) {
    const { state, fn, $ } = makeLookup(deps);
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;

    function closeSummary() {
      if ($('stats-dialog')?.open) $('stats-dialog').close();
      if ($('match-summary')?.open) $('match-summary').close();
    }

    function openSummary() {
      const summary = $('match-summary');
      if (state.demo || summary.open) return;
      const s = state.online?.state;
      const scores = state.scores;
      const winner = s ? s.winner ?? null
        : (scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1);
      const winnerName = winner === null ? null : $(winner ? 'opponent-label' : 'home-label').textContent;
      const { tally: t } = fn('viewTally')();
      const ububallMatch = getMatch();
      const h = winner === null ? { comeback: false, shutout: false } : ububallMatch.honours(t, scores, winner);
      const matchMvpFn = fn('matchMvp');
      const mvp = matchMvpFn({ ...t, topShot: t.topSpeed });
      $('summary-score').textContent = scores.join(' – ');
      root.ubuAvatar?.results(s?.room || s);
      const progress = $('summary-progress'), rules = state.fieldView.rules;
      if (progress && rules) {
        const clock = s?.game?.clock ?? state.matchTicks;
        const turns = s?.game ? s.game.turn - 1 : state.turn;
        const lines = ububallMatch.victoryActive(rules) ? ububallMatch.victoryLabels(rules, scores, clock, turns, state.matchOvertime, { winner }).slice(0, -1) : [];
        progress.hidden = !lines.length;
        progress.textContent = lines.join(' · ');
      }
      $('summary-winner').textContent = winner === null ? 'Draw' : !s ? fn('sideWins')(winner) : winner === s.seat && !s.spectator ? 'You win!' : `${winnerName} wins!`;
      $('summary-honours').textContent = s && s.game.winner == null ? (s.left?.some(Boolean) ? 'Opponent left' : 'Won by forfeit') :
        [h.comeback && 'Comeback from 3 down!', h.shutout && 'Shutout!'].filter(Boolean).join(' ');
      $('summary-mvp').textContent = mvp === null ? 'No MVP awarded' : `MVP · ${state.fieldView.entries[mvp].model.parts.fullName}`;
      // Local matches offer Rematch (same teams, rules, sides and names) beside New match.
      $('summary-play-again').hidden = Boolean(s);
      if (s) fn('updateRematch')(s);
      else $('summary-rematch-status').textContent = '';
      // A tournament match goes back to its bracket instead of a rematch or a new match.
      const tournament = Boolean(state.tournamentMatch) && !s;
      if ($('summary-bracket')) $('summary-bracket').hidden = !tournament;
      if (!s) $('summary-rematch').hidden = tournament;
      if (tournament) $('summary-play-again').hidden = true;
      summary.showModal();
    }

    return { closeSummary, openSummary };
  }

  function createCpuTurnPlanner(deps = {}) {
    const { state, fn } = makeLookup(deps);
    const MATE_PREPLAN_DEBOUNCE_MS = 120;
    const setTimer = deps.setTimeout ?? root.setTimeout ?? setTimeout;
    const clearTimer = deps.clearTimeout ?? root.clearTimeout ?? clearTimeout;
    let preplan = null, mateTimer = 0, launchingGeneration = -1;
    const matePreplans = new Map(), activeMateEntries = new Map();
    const clearMateTimer = () => {
      if (mateTimer) { clearTimer(mateTimer); mateTimer = 0; }
    };
    const cancelTeammatePreplan = ({ cancelWorker = false } = {}) => {
      clearMateTimer();
      for (const [team, entry] of matePreplans) {
        entry.cancelled = true;
        if (cancelWorker && activeMateEntries.get(team) === entry) state.cpuClient?.cancel?.(team);
      }
      matePreplans.clear();
      activeMateEntries.clear();
    };
    const cancelPreplan = () => {
      preplan = null;
      cancelTeammatePreplan();
    };

    // Plans every CPU player's ubus into state.plans: a quick baseline at once (or `initialPlans`, a full
    // saved plan list), then the search's plans when they arrive. state.cpuReady settles when all have.
    const cpuPlayers = () => (state.players || []).filter(p => p.kind === 'cpu').map(p => ({ team: p.team, level: p.level, indices: playerIndices(state, p.id) })).filter(c => c.indices.length);
    // A CPU sharing a side with people plans once they have locked, around their moves; others plan at the turn's start.
    const hasHumanTeammate = cpu => (state.players || []).some(p => p.kind === 'human' && p.team === cpu.team);
    const soloSignature = solo => solo.map(c => `${c.team}:${c.level || ''}:${c.indices.join(',')}`).join('|');
    const seedForTeamTurn = (turn, team) => (
      (((typeof state.cpuMatchSeed === 'number' ? state.cpuMatchSeed : 0) ^ Math.imul(turn, 2654435761)) ^
        Math.imul(team + 1, 0x85ebca6b)) >>> 0
    );
    const teamConfig = (config, team, level, extra = null) => ({
      level: level || config.level,
      seed: seedForTeamTurn(config.turn ?? state.turn, team),
      ...(config.history !== undefined ? { history: config.history } : {}),
      ...(extra || {})
    });
    const activeLevel = () => state.demo ? (state.demoLevels || ['medium', 'hard'])[1] : state.cpuLevel;

    function buildHistory(L, pendingTurn = null) {
      if (state.demo) return undefined;
      const baseTurns = state.recording?.turns;
      const baseLen = baseTurns?.length || 0;
      const totalLen = baseLen + (pendingTurn ? 1 : 0);
      if (!totalLen) return undefined;
      const history = [];
      let rt = 0;
      const startIdx = Math.max(0, totalLen - 32);
      for (let i = 0; i < totalLen; i++) {
        const t = i < baseLen ? baseTurns[i] : pendingTurn;
        const prev = i > 0 ? (i - 1 < baseLen ? baseTurns[i - 1] : pendingTurn) : null;
        const isKick = i === 0 || prev?.goal != null;
        if (isKick) rt = 0;
        const curRt = rt++;
        if (i < startIdx) continue;
        if (!t?.bodies || t.bodies.length < L.total || !t.plans || t.plans.length < L.skaters) continue;
        history.push({
          roundTurns: isKick ? 0 : Math.max(1, curRt),
          bodies: t.bodies.map(b => ({ x: b.x, y: b.y, meter: b.meter, stunned: b.stunned, carded: b.carded })),
          plans: t.plans
        });
      }
      return history;
    }

    function kickoffSkaters(L) {
      const baseP = deps.P ?? state.P ?? root.ububallPhysics;
      const P = matchPhysics(baseP, state.fieldView.rules);
      const entries = state.fieldView?.entries || [];
      return Array.from({ length: L.skaters }, (_, i) => {
        const entry = entries[i];
        return {
          stats: state.stats[i],
          supers: entry?.model?.supers,
          rating: entry?.model?.rating,
          superId: entry?.model ? (entry.equippedSuper || resolveEquippedSuper(P, entry, i)).id : null,
          personality: entry?.model?.personality || null
        };
      });
    }

    // What a search gets: the public state at the start of the turn, plus the recent turns the harder levels learn from.
    function searchInput(turn = state.turn, pendingTurn = null) {
      const ububallMatch = deps.ububallMatch ?? state.ububallMatch, L = layoutOf(state.fieldView.rules);
      return {
        snapshot: {
          version: ububallMatch.VERSION,
          rules: state.fieldView.rules,
          bodies: state.simBodies,
          stats: state.stats,
          scores: state.scores,
          turn: state.turn,
          fouls: state.fouls,
          clock: state.matchTicks,
          overtime: state.matchOvertime,
          roundTurns: state.roundTurns,
          play: ububallMatch.newPlay(state.play, L.skaters)
        },
        config: { level: activeLevel(), turn, seed: seedForTeamTurn(turn, 1), history: buildHistory(L, pendingTurn) }
      };
    }

    // Starts planning `targetTurn` in the worker during turn playback or post-goal celebration, keeping
    // the result private until prepareCPU adopts it once the rink actually reaches `targetTurn`.
    function startPreplan(targetTurn, snapshot, config, advance = null) {
      if (state.online?.active || state.demo || state.tourTurn || !state.cpuClient?.plan) return;
      const solo = cpuPlayers().filter(cpu => !hasHumanTeammate(cpu));
      if (!solo.length) return;
      const entry = {
        sourceGeneration: state.cpuGeneration || 0,
        adoptedGeneration: null,
        turn: targetTurn,
        matchSeed: state.cpuMatchSeed,
        rules: state.fieldView.rules,
        recording: state.recording || null,
        level: config.level,
        soloSig: soloSignature(solo),
        plansByTeam: new Map(),
        searched: 0,
        ended: false,
        cancelled: false,
        done: false,
        promise: null
      };
      preplan = entry;
      entry.promise = Promise.resolve().then(() => Promise.all(solo.map(({ team, level }) => {
        if (entry.ended || entry.cancelled || state.online?.active) return;
        const expectedGen = entry.adoptedGeneration ?? entry.sourceGeneration;
        if ((entry.adoptedGeneration === null && preplan !== entry) || (state.cpuGeneration || 0) !== expectedGen) {
          entry.cancelled = true;
          return;
        }
        return state.cpuClient.plan(snapshot, teamConfig(config, team, level), team, advance).then(result => {
          const curGen = entry.adoptedGeneration ?? entry.sourceGeneration;
          if ((entry.adoptedGeneration === null && preplan !== entry) || (state.cpuGeneration || 0) !== curGen || state.online?.active || !result) {
            entry.cancelled = true;
            return;
          }
          if (result.ended) { entry.ended = true; return; }
          if (result.error) { console.warn('CPU search unavailable; using baseline plan.'); return; }
          entry.plansByTeam.set(team, result.plans);
          entry.searched++;
        });
      }))).then(() => {
        entry.done = true;
      });
    }

    // Called at launch once all moves for the current turn are locked: the worker fast-forwards this turn
    // (and any post-goal kickoff reset) and immediately starts searching the next turn while graphics play.
    function preplanNextTurn(turnPlans) {
      if (state.online?.active || state.demo || state.tourTurn || !state.cpuClient?.plan) return;
      const L = layoutOf(state.fieldView.rules);
      if (!Array.isArray(turnPlans) || turnPlans.length !== L.skaters) return;
      const recorded = state.recording?.turns?.at(-1)?.turn === state.turn;
      const normalizedPlans = turnPlans.map(p => ({ angle: p.angle, power: p.power, spin: p.spin || 0, superArm: Boolean(p.superArm), guard: Boolean(p.guard) }));
      const pendingTurn = !state.demo && state.recording && !recorded ? {
        bodies: state.simBodies.map(b => ({ x: b.x, y: b.y, meter: b.meter, stunned: b.stunned, carded: b.carded })),
        plans: normalizedPlans,
        goal: null
      } : null;
      const nextTurn = (state.turn || 0) + 1;
      const { snapshot, config } = searchInput(nextTurn, pendingTurn);
      startPreplan(nextTurn, snapshot, config, { plans: normalizedPlans, skaters: kickoffSkaters(L) });
    }

    // Ensures the upcoming kickoff is already planning during post-goal celebration and instant replay,
    // covering turns where no launch-time pre-plan is active (such as a turn restored mid-play).
    function preplanKickoff() {
      if (state.online?.active || state.demo || state.tourTurn || state.phase !== 'goal' || !state.cpuClient?.plan) return;
      const solo = cpuPlayers().filter(cpu => !hasHumanTeammate(cpu));
      if (!solo.length) return;
      const nextTurn = (state.turn || 0) + 1;
      const curGen = state.cpuGeneration || 0;
      if (preplan && !preplan.cancelled && !preplan.ended && (!preplan.done || preplan.searched === solo.length) &&
          preplan.sourceGeneration === curGen && preplan.turn === nextTurn &&
          preplan.matchSeed === state.cpuMatchSeed && preplan.rules === state.fieldView.rules &&
          preplan.recording === (state.recording || null) && preplan.level === activeLevel() &&
          preplan.soloSig === soloSignature(solo)) {
        return;
      }
      const baseP = deps.P ?? state.P ?? root.ububallPhysics;
      const ububallMatch = deps.ububallMatch ?? state.ububallMatch;
      const rules = state.fieldView.rules, L = layoutOf(rules);
      const skaters = kickoffSkaters(L);
      const bodies = ububallMatch.kickoffBodies(baseP, rules, skaters, state.authoritativeBodies || state.simBodies);
      for (let i = 0; i < L.skaters; i++) {
        if (skaters[i]?.personality) bodies[i].personality = skaters[i].personality;
      }
      const snapshot = {
        version: ububallMatch.VERSION,
        rules,
        bodies,
        stats: state.stats,
        scores: state.scores,
        turn: nextTurn,
        fouls: ububallMatch.newFouls(),
        clock: state.matchTicks,
        overtime: state.matchOvertime,
        roundTurns: 0,
        play: ububallMatch.newPlay(null, L.skaters)
      };
      const config = { level: activeLevel(), turn: nextTurn, seed: seedForTeamTurn(nextTurn, 1), history: buildHistory(L) };
      startPreplan(nextTurn, snapshot, config, null);
    }

    const inPlanPhase = () => state.phase === 'plan' || state.phase === 'handoff';
    const isDragging = () => state.drag != null || state.spinDrag != null;
    const lockedMove = i => {
      if ((state.players || []).find(p => p.id === state.control?.[i])?.kind !== 'human') return null;
      const plan = state.plans?.[i];
      if (!plan) return null;
      const { angle, power, spin = 0, guard = false, superArm = false } = plan;
      return { angle, power, spin, guard, superArm: Boolean(superArm || (ownsUbu(state, i) && state.fieldView?.bodies?.[i]?.superArm)) };
    };
    const teamFixedMoves = (team, L) => {
      const start = team ? L.counts[0] : 0;
      return Array.from({ length: L.counts[team] }, (_, k) => lockedMove(start + k));
    };
    const numKey = n => Object.is(n, -0) ? '-0' : String(n);
    const fixedKeyOf = fixed => fixed.map(m => m
      ? `${numKey(m.angle)},${numKey(m.power)},${numKey(m.spin)},${m.guard ? 1 : 0},${m.superArm ? 1 : 0}`
      : '_').join(';');
    const matchesMateEntry = (entry, generation, effectiveLevel, fixedKey) => Boolean(
      entry && !entry.cancelled &&
      entry.generation === generation &&
      entry.turn === state.turn &&
      entry.matchSeed === state.cpuMatchSeed &&
      entry.rules === state.fieldView?.rules &&
      entry.level === effectiveLevel &&
      entry.fixedKey === fixedKey
    );

    function pruneStaleMatePreplans(mates, L, generation) {
      const activeTeams = new Set(mates.map(m => m.team));
      for (const [team, entry] of matePreplans) {
        if (!activeTeams.has(team)) {
          entry.cancelled = true;
          matePreplans.delete(team);
          if (activeMateEntries.get(team) === entry) {
            activeMateEntries.delete(team);
            state.cpuClient?.cancel?.(team);
          }
        }
      }
      const baseLevel = activeLevel();
      let needsWork = false;
      for (const { team, level } of mates) {
        const effectiveLevel = level || baseLevel;
        const fixedKey = fixedKeyOf(teamFixedMoves(team, L));
        const existing = matePreplans.get(team);
        if (existing && !matchesMateEntry(existing, generation, effectiveLevel, fixedKey)) {
          existing.cancelled = true;
          matePreplans.delete(team);
          if (activeMateEntries.get(team) === existing) {
            activeMateEntries.delete(team);
            state.cpuClient?.cancel?.(team);
          }
        }
        if (!matePreplans.has(team)) needsWork = true;
      }
      return needsWork;
    }

    function runMatePreplans() {
      if (state.online?.active || state.demo || state.tourTurn || state.theater || !inPlanPhase() ||
          launchingGeneration === state.cpuGeneration || isDragging() || !state.cpuClient?.plan) return;
      const mates = cpuPlayers().filter(hasHumanTeammate);
      if (!mates.length) return;
      const L = layoutOf(state.fieldView.rules), generation = state.cpuGeneration;
      if (!pruneStaleMatePreplans(mates, L, generation)) return;
      const baseLevel = activeLevel();
      const targets = [];
      for (const mate of mates) {
        const effectiveLevel = mate.level || baseLevel;
        const fixed = teamFixedMoves(mate.team, L);
        const fixedKey = fixedKeyOf(fixed);
        if (!matchesMateEntry(matePreplans.get(mate.team), generation, effectiveLevel, fixedKey)) {
          targets.push({ ...mate, effectiveLevel, fixed, fixedKey });
        }
      }
      if (!targets.length) return;
      const { snapshot, config } = searchInput();
      // Both teams have independent worker slots in `cpuClient`, so two mixed sides pre-plan in parallel.
      for (const target of targets) {
        const entry = {
          team: target.team,
          generation,
          turn: state.turn,
          matchSeed: state.cpuMatchSeed,
          rules: state.fieldView.rules,
          level: target.effectiveLevel,
          fixedKey: target.fixedKey,
          plans: null,
          cancelled: false,
          done: false,
          promise: null
        };
        matePreplans.set(entry.team, entry);
        activeMateEntries.set(entry.team, entry);
        entry.promise = state.cpuClient.plan(
          snapshot,
          teamConfig(config, entry.team, target.level, { fixed: target.fixed }),
          entry.team
        ).then(result => {
          if (entry.cancelled || generation !== state.cpuGeneration || state.online?.active || !result || result.error) {
            entry.cancelled = true;
            if (matePreplans.get(entry.team) === entry) matePreplans.delete(entry.team);
            return;
          }
          entry.plans = result.plans;
        }).finally(() => {
          entry.done = true;
          if (activeMateEntries.get(entry.team) === entry) activeMateEntries.delete(entry.team);
        });
      }
    }

    // Speculatively pre-plans CPU teammates on mixed human-CPU sides after human edits settle, keeping results
    // private in `matePreplans` until `planTeammates()` adopts or refreshes them at launch. Because `cpuClient`
    // isolates per-team worker lanes, teammate pre-plans can run concurrently alongside an opposing solo CPU.
    function scheduleTeammatePreplan(delayMs = MATE_PREPLAN_DEBOUNCE_MS) {
      if (state.online?.active || state.demo || state.tourTurn || state.theater || !inPlanPhase() ||
          launchingGeneration === state.cpuGeneration || !state.cpuClient?.plan) return;
      const mates = cpuPlayers().filter(hasHumanTeammate);
      if (!mates.length) { cancelTeammatePreplan(); return; }
      clearMateTimer();
      const L = layoutOf(state.fieldView.rules);
      const needsWork = pruneStaleMatePreplans(mates, L, state.cpuGeneration);
      if (!needsWork || isDragging()) return;
      const wait = Math.max(0, Number(delayMs ?? MATE_PREPLAN_DEBOUNCE_MS) || 0);
      mateTimer = setTimer(() => {
        mateTimer = 0;
        runMatePreplans();
      }, wait);
    }

    // Called at launch, once every person has locked: CPU teammates adopt a matching pre-plan or search now.
    function planTeammates() {
      clearMateTimer();
      const L = layoutOf(state.fieldView.rules), generation = state.cpuGeneration, mates = cpuPlayers().filter(hasHumanTeammate);
      if (!mates.length || !state.cpuClient?.plan) {
        cancelTeammatePreplan();
        return Promise.resolve();
      }
      launchingGeneration = generation;
      const { snapshot, config } = searchInput();
      const baseLevel = config.level;
      return Promise.resolve().then(() => Promise.all(mates.map(async ({ team, level, indices }) => {
        if (generation !== state.cpuGeneration || state.online?.active) return;
        const start = team ? L.counts[0] : 0, fixed = teamFixedMoves(team, L);
        const fixedKey = fixedKeyOf(fixed), effectiveLevel = level || baseLevel;
        const cached = matePreplans.get(team);
        if (matchesMateEntry(cached, generation, effectiveLevel, fixedKey)) {
          if (!cached.done && cached.promise) await cached.promise;
          if (generation !== state.cpuGeneration || state.online?.active) return;
          if (!cached.cancelled && cached.plans) {
            for (const i of indices) state.plans[i] = cached.plans[i - start];
            return;
          }
        }
        const result = await state.cpuClient.plan(snapshot, teamConfig(config, team, level, { fixed }), team);
        if (generation !== state.cpuGeneration || state.online?.active || !result) return;
        if (result.error) { console.warn('CPU search unavailable; using baseline plan.'); return; }
        for (const i of indices) state.plans[i] = result.plans[i - start];
      }))).finally(() => {
        if (launchingGeneration === generation) launchingGeneration = -1;
        if (generation === state.cpuGeneration) cancelTeammatePreplan();
      });
    }
    function prepareCPU(initialPlans = null) {
      const ububallCPU = deps.ububallCPU ?? state.ububallCPU ?? root.ububallCPU;
      const prevGeneration = state.cpuGeneration || 0;
      const generation = (state.cpuGeneration = prevGeneration + 1);
      state.cpuDone = false;
      const candidatePreplan = preplan;
      preplan = null;
      cancelTeammatePreplan();
      if (state.online?.active) { state.cpuClient?.cancel?.(); return; }
      const L = layoutOf(state.fieldView.rules);
      const worldCpu = ububallCPU.forRules ? ububallCPU.forRules(state.fieldView.rules) : ububallCPU;
      const cpus = cpuPlayers();
      const restored = Array.isArray(initialPlans) && initialPlans.length === L.skaters;
      for (const { team, indices } of cpus) {
        const start = team ? L.counts[0] : 0;
        const baseline = restored ? null
          : team === 1 ? worldCpu.cpuPlans(state.simBodies, () => .5, state.scores)
          : worldCpu.legacy({ bodies: state.simBodies, scores: state.scores, rules: state.fieldView.rules }, team, () => .5);
        for (const i of indices) state.plans[i] = restored ? initialPlans[i] : baseline[i - start];
      }
      const solo = cpus.filter(cpu => !hasHumanTeammate(cpu));
      if (!solo.length) {
        state.cpuClient?.cancel?.();
        state.cpuDone = true;
        state.cpuReady = Promise.resolve();
        scheduleTeammatePreplan(0);
        return;
      }
      const canAdopt = !restored && candidatePreplan && !candidatePreplan.cancelled && !candidatePreplan.ended &&
        candidatePreplan.sourceGeneration === prevGeneration && candidatePreplan.turn === state.turn &&
        candidatePreplan.matchSeed === state.cpuMatchSeed && candidatePreplan.rules === state.fieldView.rules &&
        candidatePreplan.recording === (state.recording || null) && candidatePreplan.level === activeLevel() &&
        candidatePreplan.soloSig === soloSignature(solo);
      if (canAdopt) {
        const applyPreplan = () => {
          for (const { team, indices } of solo) {
            const plans = candidatePreplan.plansByTeam.get(team);
            if (!plans) continue;
            const start = team ? L.counts[0] : 0;
            for (const i of indices) state.plans[i] = plans[i - start];
          }
        };
        if (candidatePreplan.done) {
          applyPreplan();
          if (candidatePreplan.searched === solo.length) state.cpuDone = true;
          state.cpuReady = Promise.resolve();
          scheduleTeammatePreplan(0);
          return;
        }
        candidatePreplan.adoptedGeneration = generation;
        applyPreplan();
        scheduleTeammatePreplan(0);
        state.cpuReady = candidatePreplan.promise.then(() => {
          if (generation !== state.cpuGeneration || candidatePreplan.cancelled || candidatePreplan.ended || state.online?.active) return;
          applyPreplan();
          if (candidatePreplan.searched < solo.length) return;
          state.cpuDone = true;
          if (state.phase === 'plan') fn('saveActiveMatch')(null, { fromCpu: true });
        });
        return;
      }
      state.cpuClient?.cancel?.();
      const { snapshot, config } = searchInput();
      // Two-CPU matches run both teams concurrently across `cpuClient`'s two pooled workers.
      let searched = 0;
      state.cpuReady = Promise.resolve().then(() => Promise.all(solo.map(({ team, indices, level }) => {
        if (generation !== state.cpuGeneration || state.online?.active) return;
        return state.cpuClient.plan(snapshot, teamConfig(config, team, level), team).then(result => {
          if (generation !== state.cpuGeneration || !result || state.online?.active) return;
          if (result.error) { console.warn('CPU search unavailable; using baseline plan.'); return; }
          const start = team ? L.counts[0] : 0;
          for (const i of indices) state.plans[i] = result.plans[i - start];
          searched++;
        });
      }))).then(() => {
        if (generation !== state.cpuGeneration || searched < solo.length || state.online?.active) return;
        state.cpuDone = true;
        if (state.phase === 'plan') fn('saveActiveMatch')(null, { fromCpu: true });
      });
      scheduleTeammatePreplan(0);
    }

    return { prepareCPU, planTeammates, preplanNextTurn, preplanKickoff, scheduleTeammatePreplan, cancelPreplan };
  }

  function positionSpinControl(deps = {}) {
    const { state, fn, $ } = makeLookup(deps);
    const control = $('field-spin');
    if (!control) return;
    if (control.hidden) control.hidden = false;
    const visible = state.shot === 'match' && !state.cameraMove && state.phase === 'plan' && !isCpuSpectateState(state) && state.drag === null && Boolean(state.spinSlider);
    const vis = visible ? 'visible' : 'hidden';
    if (control._lastVis !== vis) { control._lastVis = vis; control.style.visibility = vis; }
    const nextInert = !visible;
    if (control.inert !== nextInert) control.inert = nextInert;
    if (!visible) return;
    const viewBodies = state.fieldView.bodies;
    const b = viewBodies[state.selected];
    const stagePoint = fn('stagePoint');
    const center = stagePoint(b), r = state.fieldBox;
    const scale = (deps.gameUi ?? state.gameUi).scale();
    const width = r.controlWidth, height = r.controlHeight;
    const P = matchPhysics(deps.P ?? state.P, state.fieldView?.rules), frameW = () => P?.rink?.frame?.w ?? 1000;
    const impFn = fn('impulseGeometry');
    const arrow = stagePoint(impFn(b, state.plans[state.selected]));
    let y = arrow.y > center.y + 8 * scale ? center.y - height - b.radius * (state.fieldView?.portrait ? r.height : r.width) / frameW() - 24 * scale
      : center.y + b.radius * (state.fieldView?.portrait ? r.height : r.width) / frameW() + 5 * scale;
    const x = Math.max(6 * scale, Math.min(r.stageWidth - width - 6 * scale, center.x - width / 2));
    y = Math.max(6 * scale, Math.min(r.stageHeight - height - 6 * scale, y));
    const xf = `translate3d(${x}px, ${y}px, 0)`;
    if (control._lastXf !== xf) { control._lastXf = xf; control.style.transform = xf; }
  }

  function computeAimLoupeLayout({ pointerX, pointerY, diameter, bounds, fingerGap = 36, margin = 8 } = {}) {
    const d = Math.max(1, Number(diameter) || 108);
    const radius = d / 2;
    const bLeft = Number.isFinite(bounds?.left) ? bounds.left : 0;
    const bTop = Number.isFinite(bounds?.top) ? bounds.top : 0;
    const bRight = Number.isFinite(bounds?.right) ? bounds.right : (bLeft + d + margin * 2);
    const bBottom = Number.isFinite(bounds?.bottom) ? bounds.bottom : (bTop + d + margin * 2);
    const minX = bLeft + margin + radius;
    const maxX = Math.max(minX, bRight - margin - radius);
    const minY = bTop + margin + radius;
    const maxY = Math.max(minY, bBottom - margin - radius);

    let cx = Math.max(minX, Math.min(maxX, pointerX));
    let cy = pointerY - radius - fingerGap;

    if (cy < minY) {
      cy = minY;
      // When pinned against the top edge, glide horizontally away from the finger so it stays clear of the fingertip.
      const clearance = 24;
      const overlap = Math.max(0, (cy + radius + clearance) - pointerY);
      if (overlap > 0) {
        const t = Math.min(1, overlap / 36);
        const sideShift = (radius + 42) * t;
        const midX = (bLeft + bRight) / 2;
        const shiftedX = pointerX >= midX ? pointerX - sideShift : pointerX + sideShift;
        cx = Math.max(minX, Math.min(maxX, shiftedX));
      }
    } else if (cy > maxY) {
      cy = maxY;
    }

    const angle = Math.atan2(pointerY - cy, pointerX - cx);
    return { cx, cy, left: cx - radius, top: cy - radius, radius, diameter: d, angle };
  }

  function computeAimLoupeSample({ pointerX, pointerY, rect, portrait, srcWidth, srcHeight, diameter, zoom = 2 } = {}) {
    if (!rect || !(rect.width > 0) || !(rect.height > 0) || !(srcWidth > 0) || !(srcHeight > 0)) return null;
    const cssW = portrait ? rect.height : rect.width;
    const cssH = portrait ? rect.width : rect.height;
    const focusX = portrait ? (rect.bottom - pointerY) : (pointerX - rect.left);
    const focusY = portrait ? (pointerX - rect.left) : (pointerY - rect.top);
    const radius = diameter / 2;
    const halfSpan = radius / zoom + 2;
    const x0 = Math.max(0, Math.min(cssW, focusX - halfSpan));
    const y0 = Math.max(0, Math.min(cssH, focusY - halfSpan));
    const x1 = Math.max(0, Math.min(cssW, focusX + halfSpan));
    const y1 = Math.max(0, Math.min(cssH, focusY + halfSpan));
    const scaleX = srcWidth / cssW;
    const scaleY = srcHeight / cssH;
    const sx = x0 * scaleX;
    const sy = y0 * scaleY;
    const sw = Math.max(0, (x1 - x0) * scaleX);
    const sh = Math.max(0, (y1 - y0) * scaleY);
    return { cssW, cssH, focusX, focusY, x0, y0, x1, y1, sx, sy, sw, sh, radius, zoom };
  }

  // Turns a screen point or vector by `deg` (exact at quarter turns). Tabletop's turned controls read pointer
  // movement in the planner's frame: turnPoint(dx, dy, -turn) on the way in, turnPoint(x, y, turn) back out.
  function turnPoint(x, y, deg) {
    const r = deg * Math.PI / 180, c = Math.round(Math.cos(r) * 1e9) / 1e9, s = Math.round(Math.sin(r) * 1e9) / 1e9;
    return { x: x * c - y * s, y: x * s + y * c };
  }

  function computeTouchAimLift({ active, dragMode, arrowScreenY, clientY, maxOffsetPx = 52 } = {}) {
    if (!active) return 0;
    const maxOff = Math.max(0, Number(maxOffsetPx) || 0);
    if (dragMode === 'arrow' && Number.isFinite(arrowScreenY) && Number.isFinite(clientY)) {
      const existingBelow = Math.max(0, clientY - arrowScreenY);
      return Math.max(0, maxOff - existingBelow);
    }
    return maxOff;
  }

  function applyTouchAimOffset({ clientX, clientY, liftPx = 0, maxTravel = 0, rampDistance = 36 } = {}) {
    if (!(liftPx > 0)) return { clientX, clientY, lift: 0 };
    const ramp = rampDistance > 0 ? Math.min(1, Math.max(0, maxTravel / rampDistance)) : 1;
    const lift = liftPx * ramp;
    return { clientX, clientY: clientY - lift, lift };
  }

  function computeSecondFingerSpin({ startSpin = 0, startX = 0, clientX = 0, spanPx = 85, zeroSnap = 0.03 } = {}) {
    const span = Math.max(1, Number(spanPx) || 85);
    const raw = Math.max(-1, Math.min(1, (Number(startSpin) || 0) + (clientX - startX) / span));
    if (zeroSnap > 0 && Math.abs(raw) <= zeroSnap) return 0;
    return raw;
  }

  function emitSpinDetent(state, fn, index, prevSpin, nextSpin, nowMs = Date.now()) {
    const p = Number(prevSpin) || 0, n = Number(nextSpin) || 0;
    if (Math.abs(n - p) < 1e-4) return;
    const audio = fn('gameAudio')();
    if (!audio?.playSpinTick) return;
    const b = state.fieldView.bodies?.[index];
    const crossedZero = (Math.abs(p) > 0.005 && Math.abs(n) <= 0.005) || (p * n < 0);
    if (crossedZero) {
      state._lastSpinTickAt = nowMs;
      audio.playSpinTick(b ? { spin: 0, center: true, x: b.x, y: b.y } : { spin: 0, center: true });
      return;
    }
    if (Math.floor(Math.abs(n) / 0.08) !== Math.floor(Math.abs(p) / 0.08) && nowMs - (state._lastSpinTickAt || 0) >= 20) {
      state._lastSpinTickAt = nowMs;
      audio.playSpinTick(b ? { spin: n, center: false, x: b.x, y: b.y } : { spin: n, center: false });
    }
  }

  function createBannerController(deps = {}) {
    const { $, getSetTimeout, getClearTimeout } = makeLookup(deps);
    let bannerTimer = 0, bannerGone = null;

    function restartClassAnimation(el, cls, durationMs = 0) {
      if (!el) return;
      if (!el.classList.contains?.(cls)) {
        el.classList.add(cls);
        return;
      }
      const anims = typeof el.getAnimations === 'function' ? el.getAnimations() : null;
      if (anims && anims.length) {
        for (const a of anims) {
          if (durationMs > 0) a.effect?.updateTiming?.({ duration: durationMs });
          a.cancel?.();
          a.play?.();
        }
      } else {
        el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
      }
    }

    function banner(text, ms = 1200, tone = '') {
      const el = $('field-banner');
      const clearT = getClearTimeout();
      const setT = getSetTimeout();
      clearT?.(bannerTimer); bannerGone?.();
      if (el.textContent !== text) el.textContent = text;
      if (el.dataset.tone !== tone) el.dataset.tone = tone;
      el.style.setProperty('--banner-ms', ms + 'ms');
      restartClassAnimation(el, 'show', ms);
      return new Promise(resolve => {
        bannerGone = resolve;
        bannerTimer = setT ? setT(() => { el.classList.remove('show'); bannerGone = null; resolve(); }, ms) : 0;
      });
    }

    return { restartClassAnimation, banner };
  }

  function bindMatchShortcuts(deps = {}) {
    const { state, fn, $, getDoc, getRaf } = makeLookup(deps);
    const doc = getDoc();
    const isMatchShot = () => fn('isMatchShot')();
    const playableShot = () => fn('playableShot')();

    function onKeydown(e) {
      if (e.key === 'Escape') {
        if (state.foulInfo) fn('closeFoulInfo')();
        else if (isMatchShot() && !fn('ownsFullscreen')() && !doc?.querySelector?.('dialog[open]')) {
          let hasOpenPopover = false;
          try { hasOpenPopover = Boolean(doc?.querySelector?.(':popover-open')); } catch {}
          if (!hasOpenPopover) fn('openPause')();
        }
        return;
      }
      if (!playableShot() || state.theater || e.ctrlKey || e.altKey || e.metaKey) return;
      if (doc?.querySelector?.('dialog[open]') || e.target?.closest?.('button, a, input, select, textarea, [tabindex], [contenteditable]')) return;

      const own = plannerIndices(state);
      if (e.key === ' ') {
        e.preventDefault();
        if (own.length) state.selected = own[(own.indexOf(state.selected) + 1) % own.length];
        fn('sync')(); fn('draw')();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        $('launch')?.click?.();
        return;
      }
      if (e.key >= '1' && e.key <= '8') {
        const idx = Number(e.key) - 1;
        if (idx < own.length) {
          e.preventDefault();
          state.selected = own[idx];
          fn('sync')(); fn('draw')();
          return;
        }
      }
      if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        fn('toggleGuard')(state.selected);
        return;
      }
      const repeatDefer = Boolean(e.repeat && typeof getRaf() === 'function');
      const persistKeyChange = () => {
        if (e.repeat) fn('scheduleSaveActiveMatch')();
        else fn('saveActiveMatch')();
      };
      const knobKeyMap = {
        w: ['power', 10, 5], W: ['power', 10, 5],
        s: ['power', -10, -5], S: ['power', -10, -5],
        a: ['angle', -15, -5], A: ['angle', -15, -5],
        d: ['angle', 15, 5], D: ['angle', 15, 5],
        q: ['spin', -20, -10], Q: ['spin', -20, -10],
        e: ['spin', 20, 10], E: ['spin', 20, 10]
      };
      const spec = knobKeyMap[e.key];
      if (spec && fn('knobEditable')(state.selected)) {
        e.preventDefault();
        const [kind, shiftDelta, baseDelta] = spec;
        fn('setKnob')(kind, state.selected, fn('knobValue')(kind, state.selected) + (e.shiftKey ? shiftDelta : baseDelta), repeatDefer);
        persistKeyChange();
      }
    }

    doc?.addEventListener?.('keydown', onKeydown);
    return onKeydown;
  }

  function bindSpinSlider(deps = {}) {
    const { state, fn, $, getRaf, getSetTimeout, getClearTimeout } = makeLookup(deps);
    let saveActiveMatchTimer = 0;

    function cancelScheduledSave() {
      if (!saveActiveMatchTimer) return;
      const clearT = getClearTimeout();
      if (typeof clearT === 'function') clearT(saveActiveMatchTimer);
      saveActiveMatchTimer = 0;
    }

    function flushScheduledSave() {
      if (!saveActiveMatchTimer) return;
      cancelScheduledSave();
      if (state.phase === 'plan') fn('saveActiveMatch')();
    }

    function scheduleSaveActiveMatch() {
      if (state.phase !== 'plan') return;
      const setT = getSetTimeout();
      if (typeof setT !== 'function') { fn('saveActiveMatch')(); return; }
      cancelScheduledSave();
      saveActiveMatchTimer = setT(() => {
        saveActiveMatchTimer = 0;
        if (state.phase === 'plan') fn('saveActiveMatch')();
      }, 200);
    }

    const spinEl = $('shot-spin');
    if (spinEl) {
      spinEl.oninput = () => {
        if (!fn('knobEditable')(state.selected)) return;
        const prevSpin = state.plans[state.selected].spin || 0;
        const nextSpin = Number(spinEl.value) * 0.01;
        state.plans[state.selected].spin = nextSpin;
        state.plans[state.selected].guard = false;
        emitSpinDetent(state, fn, state.selected, prevSpin, nextSpin, (typeof performance !== 'undefined' ? performance.now() : Date.now()));
        if (typeof getRaf() === 'function') state.dragDirty = true;
        else { fn('sync')(); fn('draw')(); }
      };
      spinEl.onchange = () => {
        if (state.dragDirty) { state.dragDirty = false; fn('sync')(); fn('draw')(); }
        if (state.phase === 'plan') fn('saveActiveMatch')();
      };
    }

    return { cancelScheduledSave, flushScheduledSave, scheduleSaveActiveMatch };
  }

  function createDemoFingerController(deps = {}) {
    const { state, fn, $, getPerf, getRaf, getSetTimeout } = makeLookup(deps);

    function placeFinger(x, y, rects = null) {
      const finger = $('demo-finger');
      const stage = rects?.stage || finger.parentElement.getBoundingClientRect();
      const p = rects?.canvas ? fn('boxPoint')(rects.canvas, { x, y }) : fn('screenPoint')({ x, y });
      finger.style.left = p.x - stage.left + 'px';
      finger.style.top = p.y - stage.top + 'px';
    }

    function hideFinger() {
      const finger = $('demo-finger');
      finger?.toggleAttribute?.('hidden', true);
      finger?.classList?.remove?.('pressed');
    }

    async function demoAim(run, i, target, current) {
      const viewBodies = state.fieldView.bodies;
      const b = viewBodies[i];
      state.selected = i; fn('sync')(); fn('draw')();
      const demoWait = fn('demoWait');
      if (b.stunned || target.guard || !(target.power > 0)) {
        state.plans[i] = { ...target }; fn('sync')(); fn('draw')();
        await demoWait(run, 500);
        return;
      }
      state.plans[i] = { ...target, power: 0 };
      // Keep drawing the plan at the same pace after the lobby hand retires.
      const fingerEl = !state.firstTurnSeen && !state.playedMatch ? $('demo-finger') : null;
      if (fingerEl) {
        placeFinger(b.x, b.y);
        fingerEl.toggleAttribute('hidden', false);
      }
      await demoWait(run, 350);
      if (!current()) { hideFinger(); return; }
      fingerEl?.classList.add('pressed');
      await demoWait(run, 200);
      const perf = getPerf();
      const raf = getRaf();
      const setT = getSetTimeout();
      let previous = perf.now(), elapsed = 0;
      const useRaf = typeof raf === 'function';
      const nextTick = useRaf ? raf : stepFn => setT(stepFn, 16);
      const canvas = state.fieldView?.canvas;
      let rects;
      await new Promise(resolve => {
        const step = () => {
          const now = perf.now();
          if (run !== state.demoRun || !current()) { resolve(); return; }
          const dt = now - previous;
          previous = now;
          if (state.demoHeld) { nextTick(step); return; }
          elapsed += dt;
          const k = Math.min(1, elapsed / 900), eased = 1 - (1 - k) ** 3;
          state.plans[i] = { ...target, power: target.power * eased };
          if (fingerEl) {
            if (state.layoutDirty || !rects) rects = { stage: fingerEl.parentElement.getBoundingClientRect(), canvas: canvas.getBoundingClientRect() };
            const arrow = fn('impulseGeometry')(b, state.plans[i]);
            placeFinger(arrow.x, arrow.y, rects);
          }
          if (useRaf) state.dragDirty = true; else { fn('sync')(); fn('draw')(); }
          if (k < 1) nextTick(step); else resolve();
        };
        nextTick(step);
      });
      if (run !== state.demoRun) throw state.DEMO_STOP;
      if (!current()) { hideFinger(); return; }
      state.plans[i] = { ...target }; fn('sync')(); fn('draw')();
      await demoWait(run, 300);
      hideFinger();
      await demoWait(run, 300);
    }

    return { placeFinger, hideFinger, demoAim };
  }

  function createGoalReplayController(deps = {}) {
    const { state, fn, getPerf } = makeLookup(deps);
    const getP = () => matchPhysics(deps.P ?? state.P, state.fieldView?.rules);
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;
    let replayTickStruck = false;

    // Which bodies and seat the field shows are session rules (attachSessionMethods), shared with the presenter.
    const currentReplay = () => state.currentReplay();
    const activeOnlineSim = () => state.activeOnlineSim();
    const shownSim = () => state.shownSim();
    const shownSeat = () => state.shownSeat();
    const replayHitStop = th => th.fx?.hitStopUntil ?? state.hitStopUntil ?? 0;

    const replayView = (cb, th = currentReplay()) => fn('toViewBody')(
      cb,
      th ? th.sim : shownSim(),
      th ? th.seat : shownSeat(),
      th?.bodies || state.fieldView?.bodies || null
    );

    const syncReplay = (th = currentReplay()) => fn('syncViewBodies')(
      th ? th.sim : shownSim(),
      th ? th.seat : shownSeat(),
      th?.bodies || state.fieldView?.bodies || null,
      th ? th.anonymous : undefined,
      th?.exporting ? null : undefined,
      th?.entries
    );

    function syncReplayTick(th = currentReplay()) {
      const syncTick = fn('syncTickBodies');
      if (typeof syncTick === 'function' && !th) {
        return syncTick(shownSim(), shownSeat(), state.fieldView?.bodies || null);
      }
      return syncReplay(th);
    }

    function replayEvents(turn, tick, sim) {
      const saves = turn.saves.filter(s => s.tick === tick);
      const stop = turn.stops.find(s => s.tick === tick)?.ms;
      const struck = replayTickStruck;
      replayTickStruck = false;
      fn('applyTickEvents')(sim, { saves, struck, stop, applyIron: true, syncFn: syncReplay, viewFn: b => replayView(b) });
    }

    const replayFx = {
      // In Pulse a shot can cross a turn boundary. A clip may begin after
      // the strike, with the shooter's team and slot still on the ball.
      seedTouch: sim => {
        const ball = getMatch().ballOf(sim);
        if (!(ball?.strikerTeam >= 0 && ball.strikerSlot >= 0)) return;
        const skater = sim.find(b => b.team === ball.strikerTeam && b.slot === ball.strikerSlot);
        if (skater && state.fieldEffects?.lastTouch) {
          const team = shownSeat() ? 1 - skater.team : skater.team;
          state.fieldEffects.lastTouch[team] = replayView(skater);
        }
      },
      // Quiet catch-up and seeks can skip the shot but still show its save.
      trackTouch: ({ a, b, speed, plow }) => {
        if (plow || speed < 15 || (a.team === -1) === (b.team === -1)) return;
        const body = replayView(a.team === -1 ? b : a);
        if (body && state.fieldEffects?.lastTouch) state.fieldEffects.lastTouch[body.team] = body;
      },
      hit: contact => {
        if (contact.spinStruck && (state.goalReplay || currentReplay())) replayTickStruck = true;
        syncReplayTick();
        fn('handleCollision')({ ...contact, a: replayView(contact.a), b: replayView(contact.b) });
      },
      wall: (body, velocity, wallType, nx, ny, rimmed = false, spinBite = 0, counterScuff = 0) => {
        syncReplayTick();
        const seat = shownSeat();
        fn('handleWall')(replayView(body), velocity, wallType, seat ? -nx : nx, seat ? -ny : ny, rimmed, spinBite, counterScuff);
      },
      shock: (source, radius, type = null) => {
        syncReplayTick();
        fn('handleShockwave')(replayView(source), radius, type);
      },
      super: (key, stage, body, target = null) => {
        syncReplayTick();
        fn('handleSuper')(key, stage, replayView(body), target ? replayView(target) : null);
      },
      launch: (body, idx, kind, preVx, preVy, postVx, postVy, strength) => {
        syncReplayTick();
        const seat = shownSeat();
        const sSign = seat ? -1 : 1;
        const viewIdx = viewIndex(idx, seat, layoutOf(shownSim()));
        fn('handleLaunch')(replayView(body), viewIdx, kind, preVx * sSign, preVy * sSign, postVx * sSign, postVy * sSign, strength);
      }
    };

    function nextReplaySegment() {
      const P = getP();
      const before = fn('trailPositions')() || [];
      const r = state.goalReplay, segment = r.segments[++r.index];
      r.sim = stripPresentation(structuredClone(segment.bodies)); r.tick = 0;
      replayFx.seedTouch(r.sim);
      startPresentedTurn(P, r.sim, segment.plans, replayFx.super, replayFx.launch);
      syncReplay();
      fn('clearDiscontinuousTrails')(before);
    }

    function restartGoalReplay() {
      Object.assign(state.goalReplay, { index: -1, played: 0, steps: 0, doneAt: 0, doneHoldMs: 0, loops: (state.goalReplay.loops || 0) + 1 });
      fn('clearEffects')();
      nextReplaySegment();
    }

    function endGoalReplay() {
      state.goalReplayAt = 0;
      state.goalReplayDelayMs = 0;
      if (!state.goalReplay) return;
      const viewBodies = state.fieldView.bodies || [];
      state.scoringPlayer = viewBodies[state.goalReplay.scorer] || null;
      state.goalReplay = null;
      fn('clearPose')();
      fn('clearEffects')();
      syncReplay();
      viewBodies.slice(0, getMatch().skaterEndOf(viewBodies)).forEach(b => state.dirtyMeters?.add(b));
      fn('sync')(); fn('draw')();
    }

    function startGoalReplay() {
      const P = getP();
      const viewBodies = state.fieldView.bodies || [];
      if (state.postGoal) {
        if (state.postGoal.sim) P.stop(state.postGoal.sim);
        P.stop(viewBodies);
        state.postGoal = null;
      }
      const segments = (state.playSegments || []).filter(s => s.ticks);
      if (!segments.length || (state.online?.active && state.online.state?.phase !== 'resolving')) {
        if (!state.online?.active && state.phase === 'over') fn('openSummary')();
        else if (!state.online?.active && state.phase === 'goal' && isCpuSpectateState(state) && !$('pause-menu')?.open && state.shot === 'match') $('launch')?.click?.();
        return;
      }
      endGoalReplay();
      const scorer = viewBodies.indexOf(state.scoringPlayer);
      state.goalReplay = {
        segments,
        total: segments.reduce((n, s) => n + s.ticks, 0),
        seat: 0,
        scorer,
        started: getPerf()?.now?.() ?? 0,
        elapsedMs: 0
      };
      state.scoringPlayer = viewBodies[scorer] || null;
      restartGoalReplay();
      fn('draw')();
    }

    function advanceGoalReplay(delta) {
      const P = getP(), ububallMatch = getMatch();
      delta = Math.min(1 / 15, Math.max(0, delta));
      const r = state.goalReplay;
      r.elapsedMs = (r.elapsedMs || 0) + delta * 1000;
      const clockNow = fn('clockNow')() ?? 0;
      if (clockNow < (state.hitStopUntil || 0)) { fn('draw')(); return; }
      const now = getPerf()?.now?.() ?? 0;
      if (state.online?.active ? (r.doneAt && now >= r.doneAt) : (r.doneHoldMs > 0 && (r.doneHoldMs -= delta * 1000) <= 0)) {
        if (!state.online?.active && isCpuSpectateState(state) && !$('pause-menu')?.open && state.shot === 'match') {
          if (state.phase === 'over') {
            endGoalReplay();
            fn('stopFanfare')();
            fn('gameAudio')()?.stop?.();
            fn('openSummary')();
          } else {
            $('launch')?.click?.();
          }
          return;
        }
        restartGoalReplay();
        fn('draw')();
        return;
      }
      const post = r.played >= r.total;
      const speed = post ? 0.5 : ububallMatch.replaySpeed(r.total - r.played);
      let steppedReplay = false;
      fn('runPlaybackTicks')(r, delta, speed, 48, () => state.hitStopUntil || 0, () => {
        steppedReplay = true;
        fn('capturePose')(r.sim, r.seat);
        if (r.played < r.total) {
          if (r.tick >= r.segments[r.index].ticks) {
            nextReplaySegment();
            fn('clearPose')();
          }
          if (P.step(r.sim, P.DT, replayFx.hit, replayFx.wall, replayFx.shock, replayFx.super) !== null && P.ballOnFire(ububallMatch.ballOf(r.sim)) && state.fieldEffects?.netFire) {
            state.fieldEffects.netFire.lit = true;
          }
          r.tick++; r.played++;
          replayEvents(r.segments[r.index], r.tick, r.sim);
          syncReplayTick();
          fn('recordTrails')();
          if (r.played >= r.total) {
            const goal = r.segments[r.index].goal, bodies = state.fieldView.bodies;
            if (goal) state.presenter?.goalFaces?.(bodies[goal.scorer], bodies[goal.assist]);
            r.doneAt = (getPerf()?.now?.() ?? 0) + ububallMatch.GOAL_REPLAY_HOLD;
            r.doneHoldMs = ububallMatch.GOAL_REPLAY_HOLD;
          }
        } else if (fn('stepPostGoalFrame')(r.sim, replayFx, syncReplayTick)) {
          fn('clearPose')();
          return 'reset';
        }
      });
      if (steppedReplay && state.goalReplay) syncReplay();
      if (state.goalReplay && state.goalReplay.sim) {
        fn('syncInterpolatedBodies')((fn('clockNow')() ?? 0) < (state.hitStopUntil || 0) ? 1 : state.goalReplay.steps, state.goalReplay.sim, state.goalReplay.seat);
      }
      fn('emitSkaterEffects')(delta * speed);
      fn('draw')();
    }

    return {
      replayEvents,
      replayHitStop,
      currentReplay,
      activeOnlineSim,
      shownSim,
      shownSeat,
      replayView,
      syncReplay,
      syncReplayTick,
      replayFx,
      restartGoalReplay,
      nextReplaySegment,
      startGoalReplay,
      advanceGoalReplay,
      endGoalReplay
    };
  }

  function createMatchLifecycleController(deps = {}) {
    const { state, fn, $, getDoc, getWin, getPerf } = makeLookup(deps);
    const getP = () => matchPhysics(deps.P ?? state.P, state.fieldView?.rules);
    const getUbu = () => deps.ubu ?? state.ubu;
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;
    const getReplayMod = () => deps.ububallReplay ?? state.ububallReplay;
    const getStorage = () => deps.localStorage ?? root.localStorage;

    function recordSegment(source, turnPlans, ticks = 0, saves = [], stops = []) {
      const P = getP();
      if (P.settled(source)) state.playSegments = [];
      state.playSegments.push({ bodies: structuredClone(source), plans: structuredClone(turnPlans), ticks, saves, stops });
    }

    const saveEvent = (tick, s) => ({ tick, index: s.index, own: s.own, iron: Boolean(s.iron) });

    function noteEvents(tick, saves, stop) {
      for (const turn of [state.playSegments?.at(-1), state.recording?.turns?.at(-1)]) {
        if (!turn) continue;
        for (const s of saves) turn.saves.push(saveEvent(tick, s));
        if (stop) turn.stops.push({ tick, ms: stop });
      }
    }

    function libraryEntry(r, file, auto) {
      const P = getP(), ububallReplay = getReplayMod(), ububallMatch = getMatch();
      const last = r.turns.at(-1);
      return {
        format: ububallReplay.formatOf(r),
        physics: P.VERSION,
        recorded: r.recorded,
        rulesName: ububallMatch.rulesName(r.rules),
        seat: r.seat,
        title: r.title,
        clip: r.clip,
        names: r.names,
        scores: r.final?.scores || last.scores.map((n, team) => n + (last.goal?.team === team ? 1 : 0)),
        final: Boolean(r.final),
        draw: Boolean(r.final && r.final.winner === null),
        turns: r.turns.length,
        auto,
        pinned: false,
        file
      };
    }

    function saveRecording() {
      const ububallReplay = getReplayMod();
      const r = state.recording;
      state.recording = null; state.recordingOnline = false;
      if (!r) return state.lastSaved;
      r.turns = r.turns.filter(t => t.ticks);
      if (!r.turns.length) return state.lastSaved;
      // Hot-seat and online matches can be played without ever seeing the CPU guide.
      if (!state.firstTurnSeen && !state.playedMatch && !state.online?.spectating && !isCpuSpectateState(state)) {
        state.playedMatch = true;
        try { getStorage()?.setItem('ububall-played-match', 'yes'); } catch {}
      }
      state.lastCompletedReplay = r;
      // A tournament match's replay is kept with its tournament (docs/tournaments.md), not in the replay list.
      if (state.tournamentMatch) { if (r.final) state.tournamentMatch.recording = r; return state.lastSaved; }
      const store = deps.replayStore ?? state.replayStore;
      state.lastSaved = ububallReplay.write(r).then(file => store.add(libraryEntry(r, file, true)))
        .catch(error => { console.warn('Replay not saved.', error); return null; });
      return state.lastSaved;
    }

    function noteTurn(ticks, goal, cards) {
      const t = state.recording?.turns?.at(-1);
      if (t && !t.ticks) Object.assign(t, { ticks, goal, cards: [...cards] });
    }

    function makeGuide(sim, plans, seat, guideTurn, guideScores) {
      const L = layoutOf(sim);
      const start = fn('viewBodies')(sim, seat);
      return {
        turn: guideTurn,
        goals: guideScores[0] + guideScores[1],
        seat,
        layout: L,
        ticks: 0,
        start,
        paths: start.map(b => [b.x, b.y]),
        moves: onlineOrder(plans, seat, L).map(p => ({ ...p, angle: p.angle + (seat ? Math.PI : 0) }))
      };
    }

    function beginGuide(sim, plans, seat) {
      state.guide = makeGuide(sim, plans, seat, state.turn, state.scores);
    }

    function traceGuide(sim, pathGuide = state.guide) {
      if (!pathGuide || ++pathGuide.ticks % 3) return;
      const { seat, paths } = pathGuide;
      const mirror = seatMirror(getP());
      const L = pathGuide.layout || layoutOf(sim);
      sim.forEach((b, c) => paths[viewIndex(c, seat, L)].push(seat ? mirror.x - b.x : b.x, seat ? mirror.y - b.y : b.y));
    }

    function guideShown(key, g) {
      if (!state.guides?.[key] || !g) return false;
      if (state.theater || state.activePlayback) return true;
      if (state.demo || state.goalReplay) return false;
      if (state.phase === 'play') return g.turn === state.turn;
      return key === 'trails' && g.turn === state.turn - 1 && g.goals === state.scores[0] + state.scores[1];
    }

    function clearActiveMatch() {
      fn('cancelScheduledSave')();
      try { getStorage()?.removeItem?.('ububall-active-match'); } catch {}
    }

    function saveActiveMatch(launchState = null, options = null) {
      const P = getP(), ububallMatch = getMatch(), ububallReplay = getReplayMod();
      fn('cancelScheduledSave')();
      if (!launchState && !options?.fromCpu && (state.phase === 'plan' || state.phase === 'handoff')) fn('scheduleTeammatePreplan')?.();
      if (state.inDiscord) return;
      if (state.demo || state.online?.active || state.phase === 'over' || !state.recording) {
        clearActiveMatch();
        return;
      }
      try {
        const entryData = e => e ? {
          key: e.key,
          dna: e.dna, ...editions.visual(e.model),
          label: e.label,
          equippedSuper: e.equippedSuper ? { id: e.equippedSuper.id } : null
        } : null;
        const activeSim = launchState ? launchState.bodies : state.simBodies;
        const viewBodies = state.fieldView.bodies || [];
        const data = {
          version: ububallMatch.VERSION,
          physics: P.VERSION,
          mode: state.fieldView.mode,
          rules: state.fieldView.rules,
          level: state.cpuLevel,
          scores: [...state.scores],
          turn: state.turn,
          phase: launchState ? 'play' : state.phase,
          fouls: { crease: [...state.fouls.crease], corner: state.fouls.corner, cornerTurns: state.fouls.cornerTurns, cards: [...(state.fouls.cards || [])] },
          tally: state.tally,
          play: ububallMatch.newPlay(state.play, layoutOf(state.fieldView.rules).skaters),
          roundTurns: state.roundTurns,
          matchTicks: state.matchTicks,
          matchOvertime: state.matchOvertime,
          roster: state.roster.map(entryData),
          teamEntries: (state.fieldView?.entries || []).map(entryData),
          bodies: ububallReplay.snapshot(activeSim),
          turnPlans: launchState ? launchState.turnPlans : null,
          players: state.players,
          mixedHome: state.mixed?.home?.map(entryData) ?? null,
          planner: state.planner,
          locked: state.locked,
          // Every skater's plan; a human's armed super is on its shown body.
          plans: launchState ? null : (Array.isArray(state.plans) ? state.plans.map((p, i) => p ? ({ angle: p.angle, power: p.power, spin: p.spin || 0, superArm: Boolean((ownsUbu(state, i) && viewBodies[i]?.superArm) || p.superArm), guard: Boolean(p.guard) }) : null) : null),
          cpuDone: launchState ? false : Boolean(state.cpuDone),
          cpuMatchSeed: state.cpuMatchSeed,
          recording: state.recording || null,
          // A tournament match finds its bracket again after a reload.
          tournament: state.tournamentMatch && !state.tournamentMatch.done ? { id: state.tournamentMatch.id, at: state.tournamentMatch.at, watched: Boolean(state.tournamentMatch.watched) } : null
        };
        getStorage()?.setItem?.('ububall-active-match', JSON.stringify(data));
      } catch {}
    }

    function kickoff(isNewMatch = false, matchSeed = null) {
      const P = getP(), ububallMatch = getMatch();
      const rules = state.fieldView.rules;
      const L = layoutOf(rules);
      fn('clearEffects')();
      if (state.fieldEffects) {
        state.fieldEffects.kickoffGlow = 1;
        state.fieldEffects.netFire = null;
      }
      state.play = ububallMatch.newPlay(null, L.skaters);
      state.scoringPlayer = null;
      state.roundTurns = 0;
      state.fouls = ububallMatch.newFouls();
      if (isNewMatch) {
        state.matchTicks = 0;
        state.matchOvertime = null;
        state.tally = ububallMatch.newTally(L.skaters);
        fn('closeSummary')();
        state.cpuMatchSeed = (matchSeed != null ? matchSeed : Math.random() * 0x100000000) >>> 0;
      }
      const oldBodies = state.authoritativeBodies || state.simBodies;
      state.authoritativeBodies = null;
      const entries = state.fieldView?.entries || [];
      const skaters = Array.from({ length: L.skaters }, (_, i) => {
        const entry = entries[i];
        return { stats: state.stats[i], supers: entry?.model?.supers, rating: entry?.model?.rating,
          superId: entry?.model ? (entry.equippedSuper || resolveEquippedSuper(P, entry, i)).id : null };
      });
      const result = ububallMatch.kickoffBodies(P, rules, skaters, isNewMatch ? null : oldBodies);
      result.slice(0, L.skaters).forEach((b, i) => { if (entries[i]?.model) b.personality = entries[i].model.personality; });
      state.simBodies = result;
      fn('syncViewBodies')(state.simBodies, 0);
      const viewBodies = state.fieldView.bodies || [];
      viewBodies.slice(0, L.skaters).forEach(b => { b.superArm = false; });
      return viewBodies;
    }

    function restoreActiveMatch() {
      const basePhysics = deps.P ?? state.P, ubu = getUbu(), ububallMatch = getMatch(), ububallReplay = getReplayMod();
      const clearFn = clearActiveMatch;
      try {
        const raw = getStorage()?.getItem?.('ububall-active-match');
        if (!raw) return false;
        const saved = JSON.parse(raw);
        if (!saved || saved.version !== ububallMatch.VERSION || saved.physics !== basePhysics.VERSION || !saved.bodies || !saved.roster || !saved.teamEntries) {
          clearFn();
          return false;
        }
        state.authoritativeBodies = null;
        fn('endGoalReplay')();
        state.playSegments = [];
        state.cpuMode = saved.mode || 'standard';
        let savedRules = null;
        try { savedRules = ububallMatch.checkRules(saved.rules); } catch { clearFn(); return false; }
        const validCpuLevels = deps.VALID_CPU_LEVELS ?? state.VALID_CPU_LEVELS ?? ['easy', 'medium', 'hard', 'insane', 'god', 'ballistic'];
        state.cpuLevel = validCpuLevels.includes(saved.level) ? saved.level : 'medium';
        state.fieldView.mode = state.cpuMode;
        state.fieldView.rules = savedRules;
        getWin()?.ubuAudio?.setFieldBounds?.(matchPhysics(deps.P ?? state.P, state.fieldView.rules)?.rink);
        const P = getP();
        const L = layoutOf(savedRules);
        const players = Array.isArray(saved.players) && saved.players.length ? saved.players : LOCAL_PLAYERS;
        const side = players.find(p => p.kind === 'human')?.team ? 1 : 0;
        if (!Array.isArray(saved.roster) || saved.roster.length !== L.counts[side] ||
            !Array.isArray(saved.teamEntries) || saved.teamEntries.length !== L.skaters ||
            !Array.isArray(saved.bodies) || saved.bodies.length !== L.total) {
          clearFn();
          return false;
        }
        const doc = getDoc();
        doc?.body?.classList?.toggle?.('classic-match', Boolean(fn('classicMode')()));
        fn('showMode')(state.fieldView.rules);

        const resSuper = fn('resolveEquippedSuper');
        const restoreFn = fn('restoreEntry');
        state.roster = saved.roster.map(restoreFn);
        state.draft = [...state.roster];
        state.fieldView.entries = saved.teamEntries.map(restoreFn);
        state.otherTeam = side ? state.fieldView.entries.slice(0, L.counts[0]) : state.fieldView.entries.slice(L.counts[0], L.skaters);
        setPlayers(state, players, L.counts[0], L.skaters, saved.players ? saved.planner ?? null : undefined);
        state.cpuMatchSeed = Number.isInteger(saved.cpuMatchSeed) ? (saved.cpuMatchSeed >>> 0) : ((Math.random() * 0x100000000) >>> 0);
        state.hotseat = new Set(players.filter(p => p.kind === 'human').map(p => p.id)).size > 1;
        state.mixed = (players.some(p => p.only) || Array.isArray(saved.mixedHome)) ? { players,
          home: Array.isArray(saved.mixedHome) ? saved.mixedHome.map(restoreFn) : [] } : null;
        state.hotseatNames = state.hotseat ? [0, 1].map(team => players.find(p => p.team === team && p.kind === 'human')?.name) : null;
        state.locked = Array.isArray(saved.locked) ? saved.locked.filter(id => players.some(p => p.id === id)) : [];
        state.tournamentMatch = Number.isInteger(saved.tournament?.id) && Number.isInteger(saved.tournament.at?.round) && Number.isInteger(saved.tournament.at?.index)
          ? { id: saved.tournament.id, at: { round: saved.tournament.at.round, index: saved.tournament.at.index }, watched: Boolean(saved.tournament.watched), recording: null } : null;
        fn('showTeamLabels')();
        const normalStats = fn('normalStats');
        const classic = Boolean(fn('classicMode')());
        state.stats = state.fieldView.entries.map(entry => classic ? normalStats() : { ...(entry?.model?.stats || normalStats()) });
        fn('stopFanfare')();
        fn('gameAudio')()?.stop?.();

        state.scores = [...saved.scores];
        state.turn = saved.turn;
        state.fouls = { ...ububallMatch.newFouls(), ...saved.fouls };
        state.tally = saved.tally?.goals?.length === L.skaters ? saved.tally : ububallMatch.newTally(L.skaters);
        state.recording = saved.recording || ububallReplay.create({
          rules: state.fieldView.rules,
          names: [teamLabel(state, 0), teamLabel(state, 1)],
          ubus: state.fieldView.entries.map(e => ({ dna: e.dna, ...editions.visual(e.model), super: e.equippedSuper?.id ?? null }))
        });
        state.play = ububallMatch.newPlay(saved.play, L.skaters);
        state.matchTicks = saved.matchTicks ?? 0;
        state.matchOvertime = saved.matchOvertime ?? null;
        state.roundTurns = saved.roundTurns ?? 0;
        if (saved.matchTicks == null || saved.roundTurns == null) {
          let ticks = 0, turns = 0;
          for (const entry of state.recording.turns) {
            if (!entry.ticks) continue;
            ticks += entry.ticks;
            turns = entry.goal ? 0 : turns + 1;
          }
          state.matchTicks = saved.matchTicks ?? ticks;
          state.roundTurns = saved.roundTurns ?? turns;
        }
        const restored = ububallReplay.restore(saved.bodies, P);
        if (saved.matchTicks == null) {
          for (const b of restored) if (b.meterTick > state.matchTicks) delete b.meterTick;
        }
        fn('buildTeam')();
        restored.slice(0, L.skaters).forEach((b, i) => {
          const entry = state.fieldView.entries[i];
          if (entry?.model) {
            b.personality = entry.model.personality;
            const sObj = classic ? null : (entry.equippedSuper || b.equippedSuper || resSuper(entry, i));
            b.equippedSuper = sObj ? { id: sObj.id, key: sObj.key, bonusTicks: sObj.bonusTicks || 0, bonusRefund: sObj.bonusRefund || 0 } : null;
            b.superBonusTicks = sObj?.bonusTicks || 0;
            b.superBonusRefund = sObj?.bonusRefund || 0;
          }
        });
        state.simBodies = stripPresentation(restored);
        fn('syncViewBodies')(state.simBodies, 0);
        // Saves from before players were recorded hold the human's plans in `plans` and the CPU's in `cpu`.
        const savedPlans = Array.isArray(saved.cpu) && Array.isArray(saved.plans) ? [...saved.plans, ...saved.cpu] : saved.plans;
        const fullPlans = Array.isArray(savedPlans) && savedPlans.length === L.skaters ? savedPlans : null;
        state.selected = plannerIndices(state)[0] ?? 0;
        state.drag = null;

        if (saved.phase === 'play' && Array.isArray(saved.turnPlans) && saved.turnPlans.length === L.skaters) {
          state.plans = saved.turnPlans.map(p => ({ ...p }));
          recordSegment(state.simBodies, saved.turnPlans);
          beginGuide(state.simBodies, saved.turnPlans, 0);
          fn('preplanNextTurn')?.(saved.turnPlans);
          const liveFx = deps.liveFx ?? state.liveFx;
          startPresentedTurn(P, state.simBodies, saved.turnPlans, liveFx?.super ?? fn('handleSuper'), liveFx?.launch ?? fn('handleLaunch'));
          fn('syncViewBodies')(state.simBodies, 0);
          state.elapsed = state.accumulator = 0;
          state.phase = 'play';
          fn('say')('Turn in motion…');
        } else {
          state.phase = 'plan';
          fn('dirtyPrediction')();
          state.plans = Array.from({ length: L.skaters }, (_, i) => fullPlans?.[i] ?? fn('idlePlan')(i));
          fn('startPlanClock')();
          if (saved.cpuDone && fullPlans) {
            state.cpuDone = true;
            state.cpuReady = Promise.resolve();
            fn('scheduleTeammatePreplan')?.(0);
          } else {
            fn('prepareCPU')(fullPlans);
          }
          fn('say')(isCpuSpectateState(state) ? `${teamLabel(state, 0)} vs ${teamLabel(state, 1)} · CPU planning…` : plannerIndices(state).length === 1 ? 'Plan your next launch.' : 'Plan your next launches.');
          // Hot-seat reopens behind the hand-over screen, so whoever holds the device now sees no plans.
          if (state.hotseat) fn('beginHandoff')(state.planner);
        }
        fn('sync')();
        fn('draw')();
        return true;
      } catch {
        clearFn();
        return false;
      }
    }

    // A rematch passes the finished match's rules and side; otherwise they come from the match settings.
    // `liveReplay` drops a watched tournament match directly onto the regular Match loop at the turn reached
    // so far in a Real-mode background worker, preserving exact engine state, tally, and prior replay turns.
    function newMatch(playJingle = false, team = state.draft, { standby = false, opponents = null, rules = null, side: keepSide = null, seed = null, liveReplay = null } = {}) {
      const ububallReplay = getReplayMod();
      fn('clearReplayViewer')();
      state.authoritativeBodies = null;
      fn('endGoalReplay')();
      state.playSegments = [];
      saveRecording();
      state.fieldView.mode = rules ? getMatch().builtInId(rules) : state.cpuMode;
      // Custom rules from New match, otherwise the chosen mode's built-in ones.
      state.fieldView.rules = rules ?? state.cpuRules ?? getRules().builtIn(state.cpuMode);
      getWin()?.ubuAudio?.setFieldBounds?.(matchPhysics(deps.P ?? state.P, state.fieldView.rules)?.rink);
      const L = layoutOf(state.fieldView.rules);
      const doc = getDoc();
      doc?.body?.classList?.toggle?.('classic-match', Boolean(fn('classicMode')()));
      fn('showMode')(state.fieldView.rules);
      // The player's team takes their side (Saffron on the left or Amethyst on the right); the CPU the other.
      // otherTeam is the team across from the roster: the CPU's, or Amethyst's in hot-seat.
      if (standby) state.hotseat = false;
      const hotseat = !state.demo && state.hotseat, mixed = !state.demo && !standby ? state.mixed : null;
      const side = state.demo || hotseat ? 0 : (keepSide ?? state.playSide) ? 1 : 0, cpuCount = L.counts[1 - side];
      const homeTeam = fn('fitRoster')(team, L.counts[side]);
      const candidates = opponents ?? ((state.cpuRules || hotseat) && state.otherTeam?.length >= cpuCount ? state.otherTeam : null);
      const makeOpponents = () => fn('starterEntries')('cpu', 'CPU ubu', cpuCount);
      state.otherTeam = candidates ? candidates.slice(0, cpuCount) : makeOpponents();
      fn('stopFanfare')();
      fn('gameAudio')()?.stop?.();
      state.roster = [...homeTeam];
      state.fieldView.entries = side ? [...state.otherTeam, ...state.roster] : [...state.roster, ...state.otherTeam];
      const normalStats = fn('normalStats');
      state.stats = state.fieldView.entries.map(entry => getMatch().equalStats(state.fieldView.rules) ? normalStats() : { ...(entry.model.stats || normalStats()) });
      state.fieldView.bodies = kickoff(true, seed);
      setPlayers(state, state.demo ? [{ id: 'saffron', kind: 'demo', team: 0 }, { id: 'cpu', kind: 'cpu', team: 1 }] : mixed ? mixed.players : hotseat ? hotseatPlayers(state.hotseatNames) : cpuMatchPlayers(side), L.counts[0], L.skaters, state.demo ? 'saffron' : undefined);
      state.locked = [];
      if (!state.demo) fn('showTeamLabels')();
      fn('buildTeam')();
      state.scores = [0, 0]; state.turn = 1; state.selected = plannerIndices(state)[0] ?? 0; state.phase = 'plan'; state.elapsed = state.accumulator = 0; state.drag = null;
      if (Array.isArray(state.shownScores)) { state.shownScores[0] = 0; state.shownScores[1] = 0; }
      const active = !state.demo && !standby;
      if (active) {
        state.recording = ububallReplay.create({
          rules: state.fieldView.rules,
          names: [teamLabel(state, 0), teamLabel(state, 1)],
          ubus: state.fieldView.bodies.slice(0, L.skaters).map((b, i) => ({ dna: state.fieldView.entries[i].dna, ...editions.visual(state.fieldView.entries[i].model), super: b.equippedSuper?.id ?? null }))
        });
      }
      let preloadedPlans = null;
      if (active && Array.isArray(liveReplay?.turns) && liveReplay.turns.length) {
        const baseP = deps.P ?? state.P ?? root.ububallPhysics;
        const P = matchPhysics(baseP, state.fieldView.rules);
        const ububallMatch = getMatch();
        const entries = state.fieldView.entries || [];
        const skaters = Array.from({ length: L.skaters }, (_, i) => {
          const entry = entries[i];
          return {
            stats: state.stats[i],
            supers: entry?.model?.supers,
            rating: entry?.model?.rating,
            superId: entry?.model ? (entry.equippedSuper || resolveEquippedSuper(P, entry, i)).id : null,
            personality: entry?.model?.personality || null
          };
        });
        let simState = {
          version: ububallMatch.VERSION,
          rules: state.fieldView.rules,
          bodies: state.simBodies,
          stats: state.stats,
          scores: [0, 0],
          turn: 1,
          fouls: state.fouls,
          clock: 0,
          overtime: null,
          roundTurns: 0,
          play: state.play,
          tally: state.tally
        };
        let applied = 0;
        for (let idx = 0; idx < liveReplay.turns.length; idx++) {
          const pt = liveReplay.turns[idx];
          if (!Array.isArray(pt?.plans) || pt.plans.length !== L.skaters) break;
          const next = ububallMatch.advanceTurnState(baseP, simState, pt.plans, skaters);
          if (!next) {
            // The final turn in `liveReplay` ends the match: stop right before it and pre-load its plans so
            // the viewer sees the match-winning launch and goal play out live on the rink.
            preloadedPlans = ububallMatch.validatePlans(pt.plans.map(p => ({ ...p })), L.skaters);
            break;
          }
          simState = next;
          applied = idx + 1;
        }
        state.simBodies = stripPresentation(simState.bodies);
        fn('syncViewBodies')(state.simBodies, 0);
        const viewBodies = state.fieldView.bodies || [];
        viewBodies.slice(0, L.skaters).forEach(b => {
          b.superArm = false;
          state.dirtyMeters?.add(b);
        });
        state.scores = [...simState.scores];
        if (Array.isArray(state.shownScores)) {
          state.shownScores[0] = state.scores[0];
          state.shownScores[1] = state.scores[1];
        }
        state.turn = simState.turn;
        state.fouls = simState.fouls;
        state.play = simState.play;
        state.tally = simState.tally;
        state.roundTurns = simState.roundTurns || 0;
        state.matchTicks = simState.clock || 0;
        state.matchOvertime = simState.overtime ?? null;
        state.recording.turns = structuredClone(liveReplay.turns.slice(0, applied));
      }
      if (standby) {
        fn('dirtyPrediction')();
        state.plans = Array.from({ length: L.skaters }, (_, i) => fn('idlePlan')(i));
        fn('sync')();
      } else if (preloadedPlans) {
        fn('cancelAutoIdleTurn')?.();
        fn('cancelAutoCpuTurn')?.();
        fn('cancelPreplan')?.();
        fn('dirtyPrediction')();
        fn('startPlanClock')();
        state.cpuGeneration = (state.cpuGeneration || 0) + 1;
        state.plans = preloadedPlans;
        state.cpuDone = true;
        state.cpuReady = Promise.resolve();
        fn('sync')();
        if (isCpuSpectateState(state)) fn('scheduleAutoCpuTurn')?.(260);
      } else {
        fn('resetPlans')();
      }
      if (active) saveActiveMatch();
      fn('say')(isCpuSpectateState(state)
        ? `${teamLabel(state, 0)} vs ${teamLabel(state, 1)} · ${state.turn > 1 || preloadedPlans ? `Live · Turn ${state.turn}` : 'CPU planning…'}`
        : 'Drag from an ubu toward your target to aim. Drag its arrowhead to adjust power and direction.');
      fn('draw')();
      if (playJingle) fn('gameAudio')()?.playGameStart?.();
    }

    function finishTurn(goal) {
      const P = getP(), ububallMatch = getMatch();
      const ticks = Math.round(state.elapsed / P.DT);
      if (state.playSegments?.length) state.playSegments[state.playSegments.length - 1].ticks = ticks;
      const ace = goal !== null && !state.roundTurns;
      const call = goal === null ? null : ububallMatch.callGoal(P, state.simBodies, state.play, state.tally, goal, ace);
      if (goal !== null && fn('ballOnFire')()) fn('lightNet')(goal); else fn('quench')();
      // A tour drill is one turn on its own: the tour judges it (web/ububall.js, finishTourTurn).
      if (state.tourTurn) { fn('finishTourTurn')(goal, call); return; }
      const before = fn('trailPositions')() || [];
      ububallMatch.finishTurn(
        P, state.simBodies, state.stats, state.scores, goal, state.fieldView.rules,
        { ace: ace && !call.own ? call.scorer : null, assist: call?.assist ?? null, keepMotion: goal !== null },
        state.fouls, state.tally
      );
      const L = layoutOf(state.fieldView.rules);
      fn('syncViewBodies')(state.simBodies, 0);
      fn('clearDiscontinuousTrails')(before);
      if (state.fouls.faceoff) state.play = ububallMatch.newPlay(null, L.skaters);
      noteTurn(ticks, goal === null ? null : { team: goal, label: call.label, scorer: call.own ? null : call.scorer, assist: call.assist }, state.fouls.cards);
      fn('announceFouls')();
      if (goal !== null) ububallMatch.noteScore(state.tally, state.scores);
      state.roundTurns++;
      state.matchTicks += ticks;
      const outcome = ububallMatch.victory(state.fieldView.rules, state.scores, state.matchTicks, state.turn, state.matchOvertime, goal);
      state.matchOvertime = outcome.overtime;
      if (outcome.ended) {
        if (state.recording) {
          state.recording.final = { scores: [...state.scores], winner: outcome.winner };
          saveRecording();
        }
        clearActiveMatch();
        // A tournament match's result goes to its bracket now, however the match is left afterwards.
        void state.tournamentMatch?.onEnd?.();
      }
      const viewBodies = state.fieldView.bodies || [];
      viewBodies.slice(0, L.skaters).forEach(b => state.dirtyMeters?.add(b));
      state.accumulator = 0; state.layoutDirty = true;
      if (goal !== null) {
        const celebSim = structuredClone(state.simBodies);
        P.stop(state.simBodies);
        state.authoritativeBodies = structuredClone(state.simBodies);
        state.phase = outcome.ended ? 'over' : 'goal';
        const segment = state.playSegments?.at(-1);
        if (segment) segment.goal = { scorer: call.scorer, assist: call.assist };
        fn('celebrate')(goal, ububallMatch.ballOf(viewBodies), call.label, call.own ? null : viewBodies[call.scorer] || null, viewBodies[call.assist]);
        if (call.assist !== null) fn('popup')(viewBodies[call.assist], 'Assist');
        const scorer = viewBodies[call.scorer] || viewBodies[goal === 0 ? 0 : L.counts[0]];
        const perfNow = getPerf()?.now?.() ?? 0;
        state.goalReplayAt = perfNow + ububallMatch.GOAL_REPLAY_DELAY + 800;
        state.goalReplayDelayMs = ububallMatch.GOAL_REPLAY_DELAY + 800;
        state.postGoal = { ticks: 0, sim: celebSim, seat: 0 };
        state.scoringPlayer = scorer;
        const scorerName = scorer?.name || (fn('sideName')(goal) === 'You' ? 'Your ubu' : `${fn('sideName')(goal)} ubu`);
        fn('goalTab')(goal, call.label, call.own ? null : scorerName);
        const callText = fn('callText')(call.label, scorerName) || '';
        const honourText = outcome.ended && outcome.winner !== null ? fn('honourText')(outcome.winner) || '' : '';
        fn('say')(state.phase === 'over'
          ? `${outcome.winner === null ? 'Draw.' : fn('sideWins')(outcome.winner, '.') } ${callText}${honourText}${isCpuSpectateState(state) ? '' : ' Tap the replay for results.'}`
          : `${fn('sideScores')(goal)} ${callText} ${isCpuSpectateState(state) ? 'Next kickoff coming up…' : 'Ready for the next kickoff.'}`
        );
        fn('loopFanfare')(scorer?.voice);
        fn('sync')();
        if (state.phase === 'goal') {
          fn('preplanKickoff')?.();
          const launchEl = $('launch'), launchLabel = $('launch-label');
          if (launchEl) launchEl.disabled = false;
          if (launchLabel) launchLabel.textContent = 'Next kickoff';
        }
      } else if (outcome.ended) {
        state.phase = 'over';
        fn('say')(outcome.winner === null ? 'Draw.' : fn('sideWins')(outcome.winner, '.'));
        fn('sync')();
        fn('openSummary')();
      } else {
        state.turn++; state.phase = 'plan'; fn('resetPlans')(true);
        saveActiveMatch();
        const ft = fn('foulText')();
        fn('say')(ft || (isCpuSpectateState(state)
          ? (fn('pulseMode')() && !P.settled(state.simBodies) ? 'Pulse paused · CPU planning…' : 'Field settled · CPU planning…')
          : (fn('pulseMode')() && !P.settled(state.simBodies) ? 'Pulse paused. Adjust your launches or guard to brake.' : 'Field settled. Plan your next three launches.')));
      }
      fn('draw')();
    }

    function onGuestTeam() {
      return Boolean(state.roster?.length > 0 && state.roster.every(entry => Boolean(entry?.key?.startsWith('guest-'))));
    }

    return {
      recordSegment,
      saveEvent,
      noteEvents,
      libraryEntry,
      saveRecording,
      noteTurn,
      makeGuide,
      beginGuide,
      traceGuide,
      guideShown,
      clearActiveMatch,
      saveActiveMatch,
      kickoff,
      restoreActiveMatch,
      newMatch,
      finishTurn,
      onGuestTeam
    };
  }

  function createOnlineMatchController(deps = {}) {
    const { state, fn, $, getDoc, getWin, getPerf } = makeLookup(deps);
    const getP = () => matchPhysics(deps.P ?? state.P, state.fieldView?.rules);
    const getUbu = () => deps.ubu ?? state.ubu;
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;
    const getReplayMod = () => deps.ububallReplay ?? state.ububallReplay;
    const getGameUi = () => deps.gameUi ?? state.gameUi;
    const fallbackPostGoalState = { steps: 0, onTick: null };

    function networkMoves() {
      const viewBodies = state.fieldView.bodies || [];
      return plannerIndices(state).map(i => {
        const p = state.plans[i];
        return { angle: p.angle, power: p.power, spin: p.spin || 0, superArm: Boolean(viewBodies[i].superArm), guard: Boolean(p.guard) };
      });
    }

    function onlineNames(s) {
      if (s.spectator) return s.names.map((name, i) => name || 'Player ' + (i + 1));
      return [s.names[s.seat] || 'Guest', s.occupied[1 - s.seat] ? s.names[1 - s.seat] || 'Guest' : 'Opponent'];
    }
    // The two sides' names in rink order: the host's Saffron on the left, the invitee's Amethyst on the right.
    function sideNames(s) {
      const names = onlineNames(s);
      return s.spectator || !s.seat ? names : [names[1], names[0]];
    }

    function updateRematch(s) {
      if (s.spectator) {
        const r1 = $('online-rematch'), r2 = $('summary-rematch');
        if (r1) r1.hidden = true;
        if (r2) r2.hidden = true;
        const st = $('summary-rematch-status');
        if (st) st.textContent = '';
        return;
      }
      // A room's host takes everyone back to the board.
      if (s.room) {
        for (const button of [$('online-rematch'), $('summary-rematch')]) {
          if (!button) continue;
          button.hidden = s.phase !== 'over' || s.room.hostSeat !== s.room.seat;
          button.disabled = false;
          button.textContent = 'Rematch';
        }
        const note = $('summary-rematch-status');
        if (note) note.textContent = s.phase === 'over' && s.room.hostSeat !== s.room.seat ? `Waiting for ${s.room.names[s.room.hostSeat] || 'the host'} to start a rematch.` : '';
        return;
      }
      const them = onlineNames(s)[1], mine = s.rematch[s.seat], theirs = s.rematch[1 - s.seat];
      for (const button of [$('online-rematch'), $('summary-rematch')]) {
        if (!button) continue;
        button.hidden = s.phase !== 'over' || s.left.some(Boolean);
        button.disabled = mine;
        button.textContent = mine ? 'Rematch requested' : theirs ? 'Accept rematch' : 'Rematch';
      }
      const note = $('summary-rematch-status');
      if (note) {
        note.textContent = s.phase !== 'over' ? '' : s.left[1 - s.seat] ? `${them} left the match.` :
          mine && !s.connected[1 - s.seat] ? `${them} is offline. They can accept when they return.` :
            mine ? `Waiting for ${them} to accept.` : theirs ? `${them} wants a rematch.` : '';
      }
    }

    function recordOnline(s) {
      const ububallMatch = getMatch(), ububallReplay = getReplayMod();
      if (s.phase === 'plan') state.onlinePlanFouls = structuredClone(s.game.fouls);
      if (state.recordingOnline || s.phase === 'over') return;
      fn('saveRecording')();
      state.lastCompletedReplay = null;
      const classic = !ububallMatch.supersOn(s.game.rules);
      state.recording = ububallReplay.create({
        rules: s.game.rules,
        names: sideNames(s),
        ubus: s.rosters.flat().map(entry => ({ dna: entry.dna, ...(entry.edition && { edition: entry.edition }), super: classic ? null : entry.superId }))
      });
      state.recordingOnline = true;
    }

    function recordOnlineTurn(s) {
      const ububallMatch = getMatch(), ububallReplay = getReplayMod();
      if (!state.recordingOnline) return;
      const r = s.replay, sc = s.game.scores.map((n, team) => team === r.goal ? n - 1 : n);
      const t = ububallReplay.addTurn(state.recording, {
        turn: r.turn,
        scores: sc,
        fouls: state.onlinePlanFouls || ububallMatch.newFouls(),
        bodies: r.initialBodies,
        plans: r.plans
      });
      const sv = fn('saveEvent');
      Object.assign(t, {
        ticks: r.ticks,
        cards: [...(s.game.fouls?.cards || [])],
        saves: r.saves.map(e => sv(e.tick, e)),
        stops: structuredClone(r.stops),
        goal: r.goal === null ? null : { team: r.goal, label: r.label, scorer: r.label === 'OWN GOAL' ? null : r.scorer, assist: r.assist }
      });
    }

    function finishOnlineRecording(s) {
      if (!state.recordingOnline || s.phase !== 'over') return;
      if (s.game.phase === 'over') state.recording.final = { scores: [...s.game.scores], winner: s.game.winner };
      fn('saveRecording')();
    }

    function playOnlineReplay() {
      const ububallMatch = getMatch();
      const replay = state.onlineReplay;
      if (!replay || !replay.simBodies || !state.online?.state) return;
      const s = state.online.state, seat = 0; // Every seat sees the rink as it is.
      const syncSim = () => fn('syncViewBodies')(replay.simBodies, seat);
      const syncTick = () => fn('syncTickBodies')(replay.simBodies, seat);
      const pgState = deps.postGoalState ?? state.postGoalState ?? fallbackPostGoalState;
      const replayFx = deps.replayFx ?? state.replayFx;
      const res = fn('stepOnlineTurn')({
        replay,
        nowMs: state.online.now(),
        seat,
        fouls: state.fouls,
        fx: replayFx,
        syncSim,
        syncTick,
        onBeforeStep: () => fn('capturePose')(replay.simBodies, seat),
        syncInterpolated: alpha => fn('syncInterpolatedBodies')(fn('clockNow')() < (state.hitStopUntil || 0) ? 1 : alpha, replay.simBodies, seat),
        toView: b => fn('toViewBody')(b, replay.simBodies, seat),
        onGoalReached: () => {
          const perfNow = getPerf()?.now?.() ?? 0;
          state.goalReplayAt = perfNow + ububallMatch.GOAL_REPLAY_DELAY;
          const celebSim = structuredClone(replay.simBodies);
          replay.postGoalSim = celebSim;
          state.postGoal = { ticks: 0, sim: celebSim, seat };
          pgState.steps = 0;
          fn('syncViewBodies')(celebSim, seat);
          const viewBodies = state.fieldView.bodies || [];
          const L = layoutOf(replay.simBodies);
          const viewGoal = replay.goal, mine = !state.online.spectating && replay.goal === s.seat;
          const toViewIdx = index => index == null ? null : viewIndex(index, seat, L);
          const scorerBody = replay.label === 'OWN GOAL' ? null : viewBodies[toViewIdx(replay.scorer)] || null;
          const segment = state.playSegments?.at(-1);
          if (segment) segment.goal = { scorer: scorerBody ? replay.scorer : null, assist: replay.assist };
          fn('celebrate')(viewGoal, ububallMatch.ballOf(viewBodies), replay.label || 'GOAL', scorerBody, viewBodies[toViewIdx(replay.assist)]);
          if (fn('ballOnFire')()) fn('lightNet')(viewGoal);
          if (toViewIdx(replay.assist) !== null) fn('popup')(viewBodies[toViewIdx(replay.assist)], 'Assist');
          const viewScorerIndex = toViewIdx(replay.scorer);
          const scorer = viewScorerIndex !== null ? viewBodies[viewScorerIndex] : viewBodies[viewGoal === 0 ? 0 : L.counts[0]];
          state.scoringPlayer = scorer;
          const them = onlineNames(s)[1], scoringTeam = sideNames(s)[viewGoal];
          const scorerName = scorer?.name || (mine ? 'Your ubu' : `${scoringTeam}'s ubu`);
          fn('goalTab')(viewGoal, replay.label || 'GOAL', replay.label === 'OWN GOAL' ? null : scorerName);
          const callTxt = fn('callText')(replay.label || 'GOAL', scorerName) || '';
          const honourTxt = fn('honourText')(viewGoal) || '';
          fn('say')(state.online.spectating
            ? `${scoringTeam} ${state.online.state.game.winner !== null ? 'wins' : 'scores'}. ${callTxt}`
            : state.online.state.game.winner !== null
              ? (mine ? `You win! ${callTxt}${honourTxt}` : `${them} wins. ${callTxt}${honourTxt}`)
              : `${mine ? 'You score!' : `${them} scores.`} ${callTxt} Ready for the next kickoff.`
          );
          fn('loopFanfare')(scorer?.voice);
          fn('sync')();
        },
        onSettledTurnEnd: () => {
          if (replay.goal === null && !replay.settledSynced) {
            const before = fn('trailPositions')() || [];
            fn('syncViewBodies')(state.online.state.game.bodies, seat);
            fn('clearDiscontinuousTrails')(before);
            replay.settledSynced = true;
          } else if (replay.goal !== null) {
            replay.settledSynced = true;
          }
          if (!replay.fouled) {
            replay.fouled = true;
            state.fouls = fn('viewFouls')(state.online.state.game.fouls, seat, layoutOf(replay.simBodies));
            fn('announceFouls')();
            const ft = fn('foulText')();
            if (replay.goal === null && ft) fn('say')(ft);
          }
        }
      });
      if (!replay.fouled) state.fouls = res.fouls;
      if (replay.goal !== null) {
        const preScores = [...state.online.state.game.scores];
        if (replay.currentTick < replay.ticks) preScores[replay.goal]--;
        state.scores = preScores;
      } else {
        state.scores = [...state.online.state.game.scores];
      }
    }

    // The page around the rink: online mode, labels, rules, rematch and any sheet the state closes.
    function showOnlineChrome(s) {
      const doc = getDoc();
      fn('clearReplayViewer')();
      if (!doc?.body?.classList?.contains?.('online-match')) {
        fn('stopDemo')(); fn('endGoalReplay')(); fn('stopFanfare')();
      }
      doc?.body?.classList?.add?.('online-match');
      if (state.setupFor === 'rules' && (!s.canChangeRules || s.phase !== 'plan') && fn('sheetOpen')()) fn('closeSheet')();
      if (s.game && s.phase !== 'lobby') fn('enterMatch')('match');
      const openLbl = $('online-open-label'), openNote = $('online-open-note');
      if (openLbl) openLbl.textContent = s.spectator ? 'Watching a match' : 'Online match';
      if (openNote) openNote.hidden = true;
      const names = sideNames(s), heading = team => !s.spectator && team === s.seat ? 'Your team' : `${names[team]}'s team`;
      $('home-label').textContent = names[0];
      $('opponent-label').textContent = names[1];
      $('home-heading').textContent = heading(0);
      $('opponent-heading').textContent = heading(1);
      $('new-match').disabled = true;
      state.fieldView.mode = s.mode;
      state.fieldView.rules = s.game?.rules ?? getRules().builtIn(s.mode);
      getWin()?.ubuAudio?.setFieldBounds?.(matchPhysics(deps.P ?? state.P, state.fieldView.rules)?.rink);
      doc?.body?.classList?.toggle?.('classic-match', Boolean(fn('classicMode')()));
      fn('showMode')(state.fieldView.rules);
      updateRematch(s);
      if (state.onlinePhase === 'over' && s.phase !== 'over') fn('closeSummary')();
    }

    // The two teams' entries, in this seat's view order, rebuilt only when the rosters change.
    function adoptOnlineRoster(s, L) {
      const rosterKey = JSON.stringify(s.rosters);
      if (rosterKey === state.onlineRoster) return;
      const P = getP(), ubu = getUbu(), ubuListObj = deps.ubuList ?? state.ubuList ?? root.ubuList;
      state.onlineRoster = rosterKey;
      state.fieldView.entries = s.rosters.flat().map((entry, idx) => {
        const model = editions.decorate(ubu.decode(ubu.fromCode(entry.dna)), entry.edition);
        const serial = entry.serial || null;
        return {
          key: serial || `online-${idx}`,
          label: serial && ubuListObj?.serialLabel ? ubuListObj.serialLabel(serial) : 'Online ubu',
          model,
          dna: entry.dna,
          equippedSuper: { ...P.SUPERS[entry.superId], ...P.superMastery(model.supers, entry.superId) }
        };
      });
      fn('buildTeam')();
    }

    // A new turn's replay plays the server's initial bodies (equipped supers included) and plans.
    function startOnlineReplay(s) {
      const P = getP(), replay = state.onlineReplay = s.replay;
      replay.currentTick = 0;
      replay.simBodies = stripPresentation(structuredClone(replay.initialBodies));
      const sv = fn('saveEvent');
      fn('recordSegment')(replay.simBodies, replay.plans, replay.ticks, replay.saves.map(e => sv(e.tick, e)), structuredClone(replay.stops));
      if (!s.spectator) recordOnlineTurn(s);
      fn('beginGuide')(replay.simBodies, replay.plans, 0);
      const rfx = deps.replayFx ?? state.replayFx;
      rfx?.seedTouch?.(replay.simBodies);
      startPresentedTurn(P, replay.simBodies, replay.plans, rfx?.super, rfx?.launch);
    }

    // What the field shows: a goal celebration keeps the field; a playing replay shows its simulation;
    // otherwise the server's bodies, with the player's armed supers for planning.
    function showOnlineField(s, fresh, armed) {
      if (state.goalReplay || state.postGoal || state.onlineReplay?.postGoalSim) return;
      const replay = state.onlineReplay;
      if (replay && replay.currentTick < replay.ticks) { fn('syncViewBodies')(replay.simBodies, 0); return; }
      const before = !fresh && !s.replay ? fn('trailPositions')() : null;
      fn('syncViewBodies')(s.game.bodies, 0);
      if (before) fn('clearDiscontinuousTrails')(before);
      if (s.spectator) return;
      const viewBodies = state.fieldView.bodies || [];
      plannerIndices(state).forEach((i, k) => { viewBodies[i].superArm = fresh ? s.moves[k].superArm : armed[k]; });
    }

    const callbacks = {
      // Local match in the Activity: the New match sheet, against the CPU or a friend on this device.
      async playCpu() {
        if (await fn('ownTeamReady')()) fn('openSetup')('mode');
      },
      cpuActive() { return Boolean(state.inDiscord && fn('matchInProgress')()); },
      resumeCpu() { fn('enterMatch')(); $('pause-menu')?.close?.(); },
      prepareOnline() {
        const sheetOpenFn = fn('sheetOpen');
        fn('clearReplayViewer')();
        if (!state.online?.active && fn('matchInProgress')()) fn('finishCpuMatch')();
        if (sheetOpenFn?.() && state.setupFor !== 'lobby') {
          if (fn('isSetupShot')()) state.handoffToMatch = true;
          fn('closeSheet')();
          state.lineupMove?.cancel?.(); state.lineupMove = null; $('roster-slots')?.replaceChildren?.();
        }
        fn('stopDemo')();
        state.cpuClient?.cancel?.(); (state.cpuClient?.releaseIdle || state.cpuClient?.dispose)?.call(state.cpuClient);
        (state.demoClient?.releaseIdle || state.demoClient?.dispose)?.call(state.demoClient);
        fn('closeFirstTurnGuide')();
        fn('closeFoulInfo')();
        $('pause-menu')?.close?.(); fn('closeSummary')();
      },
      editRules(mode) { fn('openSetup')('mode', 'rules', mode); },
      onNewGame() {
        fn('saveRecording')();
        state.onlineRoster = ''; state.onlineTurn = 0; state.onlineReplay = null;
        state.postGoal = null; state.onlinePhase = ''; state.onlinePlanFouls = null;
        fn('closeSummary')(); fn('endGoalReplay')(); fn('stopFanfare')();
      },
      lobby(view, open) { void fn('showLobby')(view, open); },
      room(view, open) { void fn('showRoom')(view, open); },
      onTeamMoves(data) { fn('teamMovesArrived')(data); },
      closeLobby(...args) { fn('closeRoomBoard')(); return fn('closeLobby')(...args); },
      // Each server state is applied in one order: the page around the rink, the teams, the turn, the
      // replay, the scoreboard and plans, then the field. Only showOnlineField moves the field's bodies.
      onState(s) {
        showOnlineChrome(s);
        if (!s.game) { state.phase = 'waiting'; state.onlineReplay = null; fn('sync')(); fn('draw')(); return; }
        const L = layoutOf(state.fieldView.rules);
        // The host (seat 0) plays Saffron on the left and the invitee Amethyst on the right, as everyone sees
        // them; a spectator plans nothing.
        // In a room, this player's ubus are the ones the server says they hold; teammates plan the rest of the side.
        const held = s.room && !s.spectator ? s.room.owned.map(body => s.seat ? body - L.counts[0] : body) : null;
        setPlayers(state, s.spectator ? [{ id: 'left', kind: 'remote', team: 0 }, { id: 'right', kind: 'remote', team: 1 }]
          : held ? [{ id: 'p1', kind: 'human', team: s.seat, only: held }, { id: 'mates', kind: 'remote', team: s.seat }, { id: 'opponent', kind: 'remote', team: 1 - s.seat }]
          : [{ id: 'p1', kind: 'human', team: s.seat }, { id: 'opponent', kind: 'remote', team: 1 - s.seat }], L.counts[0], L.skaters);
        adoptOnlineRoster(s, L);
        if (!s.spectator) recordOnline(s);
        const heldKey = held ? held.join() : '';
        const fresh = state.onlineTurn !== s.turn || state.onlineDisconnected || (s.phase === 'plan' && state.onlinePhase !== 'plan') || heldKey !== (state.onlineHeld ?? '');
        state.onlineHeld = heldKey;
        fn('adoptRoomState')(s);
        const justFinished = s.phase === 'over' && state.onlinePhase !== 'over' && s.winner !== null;
        state.onlinePhase = s.phase;
        state.onlineDisconnected = false;
        const viewBodies = state.fieldView.bodies || [];
        const armed = plannerIndices(state).map(i => Boolean(viewBodies[i]?.superArm));
        if (s.spectator || fresh || !(s.planOpen ?? s.connected.every(Boolean)) || s.locked[s.seat]) state.drag = null;
        if (fresh) {
          const P = getP(), ball = getMatch().ballOf(s.game.bodies);
          fn('dirtyPrediction')();
          state.onlineTurn = s.turn; state.scoringPlayer = null; fn('clearEffects')();
          if (s.phase === 'plan' && ball && ball.x === P.rink.cx && ball.y === P.rink.cy && state.fieldEffects) state.fieldEffects.kickoffGlow = 1;
        }
        // The shown replay is one server turn's. A state without that turn's replay retires it (and any goal
        // celebration) before anything reads it; from here on state.onlineReplay is this state's replay or null.
        const staleReplay = Boolean(state.onlineReplay && state.onlineReplay.turn !== s.replay?.turn);
        if (staleReplay) state.onlineReplay = null;
        if (s.phase !== 'resolving' || fresh || staleReplay) {
          state.postGoal = null; fn('endGoalReplay')(); fn('stopFanfare')();
        }
        if (!s.replay) state.fouls = fn('viewFouls')(s.game.fouls, 0, L);
        state.stats = s.game.stats;
        // The scoreboard holds a goal back until its replay reaches it.
        const goalPending = s.phase === 'resolving' && s.replay?.goal !== null && !state.onlineReplay?.goalPlayed;
        const rawScores = goalPending ? s.game.scores.map((sc, gi) => gi === s.replay.goal ? sc - 1 : sc) : s.game.scores;
        state.scores = [...rawScores];
        state.turn = s.turn;
        if (s.spectator) state.plans = Array.from({ length: L.skaters }, (_, i) => fn('idlePlan')(i));
        else if (fresh) {
          state.plans = Array.from({ length: L.skaters }, (_, i) => fn('idlePlan')(i));
          // The server keeps a powerless move's angle at 0; it shows with the idle plan's aim.
          plannerIndices(state).forEach((i, k) => {
            const p = s.moves[k];
            state.plans[i] = { ...p, angle: p.power === 0 ? fn('idlePlan')(i).angle : p.angle };
          });
        }
        if (s.replay && !state.onlineReplay) startOnlineReplay(s);
        showOnlineField(s, fresh, armed);
        if (!s.spectator) finishOnlineRecording(s);
        state.phase = s.phase === 'over' ? 'over' : s.phase === 'resolving' ? 'play' : !s.spectator && (s.planOpen ?? s.connected.every(Boolean)) && !s.locked[s.seat] ? 'plan' : 'waiting';
        fn('sync')();
        if (state.onlineReplay && !state.goalReplay && state.onlineReplay.currentTick < state.onlineReplay.ticks) playOnlineReplay();
        fn('draw')();
        if (justFinished) fn('openSummary')();
      },
      onDisconnect(reconnecting) {
        state.onlineDisconnected = reconnecting; state.phase = 'waiting'; state.drag = null;
        fn('sync')(); fn('draw')();
      },
      onError(message) { fn('say')(message); fn('banner')(message, 3000); },
      onOutdated() {
        const doc = getDoc();
        fn('stopDemo')();
        state.phase = 'waiting'; state.drag = null; state.postGoal = null;
        fn('endGoalReplay')(); fn('stopFanfare')(); fn('gameAudio')()?.stop?.();
        fn('closeRoomBoard')(); fn('closeLobby')(); fn('closeSummary')();
        fn('closeFoulInfo')();
        if (fn('sheetOpen')()) fn('closeSheet')();
        for (const dlg of doc?.querySelectorAll?.('dialog[open]') || []) {
          if (dlg.dataset.blocking !== 'true') dlg.close();
        }
        for (const pop of doc?.querySelectorAll?.('[popover]:popover-open') || []) {
          try { pop.hidePopover(); } catch {}
        }
        fn('sync')(); fn('draw')();
        getGameUi()?.blocking?.({
          title: 'Game updated',
          message: 'Ububall has updated. Refresh the page to continue playing.',
          confirmLabel: 'Refresh'
        });
      },
      onLeave() {
        const doc = getDoc(), win = getWin();
        const ubuListObj = deps.ubuList ?? state.ubuList ?? root.ubuList;
        fn('saveRecording')();
        state.onlineRoster = ''; state.onlineTurn = 0; state.onlineReplay = null;
        state.postGoal = null; state.onlinePhase = ''; state.scoringPlayer = null; state.onlinePlanFouls = null;
        state.onlineHeld = ''; fn('adoptRoomState')(null);
        doc?.body?.classList?.remove?.('online-match');
        $('online-open-label').textContent = 'Online';
        $('online-open-note').hidden = false;
        $('new-match').disabled = false; $('online-forfeit').hidden = true;
        $('online-rematch').hidden = true; $('launch').hidden = false; fn('closeSummary')();
        $('online-change-rules').hidden = true;
        fn('stopDemo')();
        state.phase = 'over'; state.drag = null;
        fn('endGoalReplay')(); fn('stopFanfare')(); fn('gameAudio')()?.stop?.();
        if (!state.roster.length || state.roster.some(entry => !entry?.model || (!entry.key?.startsWith('guest-') && !ubuListObj?.get?.(entry.key)?.model))) {
          state.roster = [...(state.guestTeam || [])];
        }
        state.draft = [...state.roster];
        fn('exitMatchMode')();
        fn('startDemo')();
        void win?.ubuStarter?.refresh?.().catch(() => {});
        void fn('adoptAccountTeam')().catch(() => {});
      }
    };

    return {
      networkMoves,
      playOnlineReplay,
      onlineNames,
      updateRematch,
      recordOnline,
      recordOnlineTurn,
      finishOnlineRecording,
      callbacks
    };
  }

  function createStageController(deps = {}) {
    const { state, fn, $, getDoc, getWin, getPerf, getRaf } = makeLookup(deps);
    const getP = () => matchPhysics(deps.P ?? state.P, state.fieldView?.rules);
    const getMatch = () => deps.ububallMatch ?? state.ububallMatch;
    const getUbu = () => deps.ubu ?? state.ubu;
    const getGameUi = () => deps.gameUi ?? state.gameUi;
    const getReducedMotion = () => deps.reducedMotion ?? state.reducedMotion ?? { matches: false };
    const getLoc = () => deps.location ?? getWin()?.location ?? root.location;
    const getHistory = () => deps.history ?? getWin()?.history ?? root.history;
    // Tabletop: the controls face the planner (turned 90°, 180° or -90°), so up and right on screen turn with them.
    const uiTurn = () => { const body = getDoc()?.body; return body?.classList?.contains?.('tabletop') ? Number(body.dataset?.tabletopTurn) || 0 : 0; };
    const getMatchMedia = () => deps.matchMedia ?? getWin()?.matchMedia?.bind?.(getWin()) ?? root.matchMedia;
    const getStorage = () => deps.localStorage ?? getWin()?.localStorage ?? root.localStorage;
    const getScrollTo = () => deps.scrollTo ?? getWin()?.scrollTo?.bind?.(getWin()) ?? root.scrollTo;
    const getScrollY = () => (deps.scrollY !== undefined ? deps.scrollY : (getWin()?.scrollY ?? root.scrollY ?? 0));
    const getCancelRaf = () => deps.cancelAnimationFrame ?? getWin()?.cancelAnimationFrame?.bind?.(getWin()) ?? root.cancelAnimationFrame;
    const getCustomEvent = () => deps.CustomEvent ?? getWin()?.CustomEvent ?? root.CustomEvent;
    const getURL = () => deps.URL ?? getWin()?.URL ?? root.URL;
    const getStageArea = () => deps.stageArea ?? state.stageArea ?? getDoc()?.querySelector?.('.stadium-stage-area');
    const getStadium = () => deps.stadium ?? state.stadium ?? $('stadium');
    const getRinkStage = () => deps.rinkStage ?? state.rinkStage ?? $('rink-stage');
    const getRinkWrap = () => deps.rinkWrap ?? state.rinkWrap ?? $('rink-wrap');
    const getBtnFullscreen = () => deps.btnFullscreen ?? state.btnFullscreen ?? $('btn-fullscreen');
    const getBtnRotate = () => deps.btnRotate ?? state.btnRotate ?? $('btn-rotate');
    const getStatDrawer = () => deps.statDrawer ?? state.statDrawer;
    const getAddEvt = () => deps.addEventListener ?? getWin()?.addEventListener?.bind?.(getWin());

    const doc = getDoc();
    const loc = getLoc();
    const homeShot = state.inDiscord ? 'lobby' : 'home';
    if (!('shot' in state)) {
      state.shot = loc?.pathname === '/mint' ? 'mint' : loc?.pathname === '/collection' ? 'collection' : homeShot;
    }
    if (!('returnShot' in state)) state.returnShot = homeShot;
    if (!('returnPortrait' in state)) state.returnPortrait = false;
    if (!('handoffToMatch' in state)) state.handoffToMatch = false;
    if (doc?.body?.dataset) doc.body.dataset.shot = state.shot;

    const isHomeShot = (s = state.shot) => s === 'home' || s === 'lobby';
    const isMatchShot = (s = state.shot) => s === 'match' || s === 'replay';
    const isSetupShot = (s = state.shot) => s === 'team' || s === 'rules';

    const planClock = createPlanClockController({ state, isHomeShot, document: deps.document, performance: deps.performance });
    const localPlayBlocked = () => planClock.localPlayBlocked();

    const CARD_TEXT = deps.CARD_TEXT ?? state.CARD_TEXT ?? 'no meter, back to spawn, out for a turn';
    const ubuCount = n => fn('ubuCount')(n);
    const sideName = team => fn('sideName')(team);
    const sideHas = team => fn('sideHas')(team);

    let foulBoxEl = deps.foulBox ?? state.foulBox ?? null;
    if (!foulBoxEl && doc?.createElement && getStageArea()?.append) {
      foulBoxEl = doc.createElement('section');
      foulBoxEl.className = 'foul-info';
      foulBoxEl.hidden = true;
      foulBoxEl.setAttribute('role', 'dialog');
      foulBoxEl.setAttribute('aria-labelledby', 'foul-info-title');
      foulBoxEl.innerHTML = '<h3 id="foul-info-title"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M10.22 5.4 A2.05 2.05 0 0 1 13.78 5.4 L20.34 16.83 A2.05 2.05 0 0 1 18.56 19.9 H5.44 A2.05 2.05 0 0 1 3.66 16.83 Z M13.18 13.4 V8.7 A1.18 1.18 0 0 0 10.82 8.7 V13.4 A1.18 1.18 0 0 0 13.18 13.4 Z M12 18.1 A1.25 1.25 0 1 0 10.75 16.85 A1.25 1.25 0 0 0 12 18.1 Z"/></svg><span></span></h3>' +
        '<div></div><button type="button">Got it</button>';
      getStageArea().append(foulBoxEl);
      state.foulBox = foulBoxEl;
    }

    function openFoulInfo(info) {
      const fb = state.foulBox ?? foulBoxEl;
      state.foulInfo = info;
      state.foulInfoKey = '';
      if (fb) fb.hidden = false;
      fn('draw')();
    }

    function closeFoulInfo() {
      const fb = state.foulBox ?? foulBoxEl;
      if (!state.foulInfo) return;
      state.foulInfo = null;
      if (fb) fb.hidden = true;
      fn('draw')();
    }
    if (foulBoxEl?.querySelector) {
      const closeBtn = foulBoxEl.querySelector('button');
      if (closeBtn && !closeBtn.onclick) closeBtn.onclick = () => closeFoulInfo();
    }

    function foulInfoLines() {
      const P = getP(), ububallMatch = getMatch();
      const viewBodies = state.fieldView.bodies || [];
      const ubus = viewBodies.slice(0, ububallMatch.skaterEndOf(viewBodies));
      if (state.foulInfo.kind === 'corner') {
        const [home, away] = (fn('cornerTeams')() || [[], []]).map(list => list.length);
        return ['Corner stalling', [
          { text: `The ball has been in this corner for ${state.fouls.cornerTurns} turns.` },
          { text: 'Clear it out this turn.', act: true },
          { text: `Otherwise it resets to centre ice and the side with more ubus here is yellow-carded: ${CARD_TEXT}.` },
          { text: home !== away ? `${sideName(home > away ? 0 : 1)} would be carded (${Math.max(home, away)} to ${Math.min(home, away)}).`
            : home ? `Even at ${home} each, so nobody would be carded.` : 'Nobody is here, so nobody would be carded.' }
        ]];
      }
      const t = state.foulInfo.team;
      const isCreasing = fn('isCreasing');
      const crease = ubus.filter(b => b.team === t && isCreasing?.(b, t)).length;
      const allowed = Math.max(1, ubus.filter(b => b.team === 1 - t && ububallMatch.inAttackZone(P, b, t)).length);
      return ['Goal camping', [
        { text: `${sideHas(t)} ${ubuCount(crease)} in the crease. Only ${allowed} ${allowed === 1 ? 'is' : 'are'} allowed: one per opponent in the attack zone, at least one.` },
        { text: `${sideName(t)} must move ${Math.max(1, crease - allowed)} out this turn.`, act: true },
        { text: `Otherwise every ubu left in the crease is yellow-carded: ${CARD_TEXT}.` }
      ]];
    }

    function updateFoulInfo() {
      if (!state.foulInfo) return;
      const fb = state.foulBox ?? foulBoxEl;
      if (state.foulInfo.kind === 'crease' ? !state.fouls?.crease?.[state.foulInfo.team] : !fn('stalling')()) {
        state.foulInfo = null;
        if (fb) fb.hidden = true;
        return;
      }
      if (state.cameraMove) {
        if (fb) fb.hidden = true;
        return;
      }
      if (fb) fb.hidden = false;
      const [title, lines] = foulInfoLines(), key = title + JSON.stringify(lines);
      if (key !== state.foulInfoKey) {
        state.foulInfoKey = key;
        if (fb) {
          const span = fb.querySelector('span');
          if (span) span.textContent = title;
          const boxDiv = fb.querySelector('div');
          const d = getDoc();
          if (boxDiv && d?.createElement) {
            boxDiv.replaceChildren(...lines.map(line => {
              const p = d.createElement('p');
              p.textContent = line.text;
              if (line.act) p.className = 'act';
              return p;
            }));
          }
        }
      }
      const f = state.fieldBox, far = state.foulInfo.kind === 'crease' ? state.foulInfo.team === 0 : state.fouls.corner % 2 === 0;
      const portrait = Boolean(state.fieldView?.portrait);
      const along = portrait ? (far ? 0.27 : 0.73) : (far ? 0.7 : 0.3);
      const scale = getGameUi()?.scale?.() || 1;
      if (fb && f) {
        fb.style.width = Math.min(340 * scale, portrait ? f.width - 24 * scale : f.width * 0.46) + 'px';
        fb.style.maxHeight = (portrait ? f.height * 0.5 : f.height) - 12 * scale + 'px';
        fb.style.left = f.left + f.width * (portrait ? 0.5 : along) + 'px';
        fb.style.top = f.top + f.height * (portrait ? along : 0.5) + 'px';
      }
    }

    function positionFirstTurnGuide() {
      if (!state.firstTurnStep || !state.fieldBox) return;
      const P = getP(), guide = $('first-turn-guide');
      if (!guide) return;
      const portrait = Boolean(state.fieldView?.portrait);
      const top = stagePoint(portrait ? { x: P.rink.right, y: P.rink.cy } : { x: P.rink.cx, y: P.rink.top });
      guide.style.setProperty('--tip-x', top.x + 'px');
      guide.style.setProperty('--tip-y', Math.max(8, top.y + 10) + 'px');
      guide.style.setProperty('--tip-width', Math.max(130, state.fieldBox.width * 0.8) + 'px');
    }

    // After the guided first turn has played, the guide offers the tour (state.tourOfferTurn, set by the launch
    // in ububall.js) at the next plan: Take the tour, or Keep playing (also any launch).
    function updateFirstTurnGuide() {
      if (state.tourOfferTurn != null && state.firstTurnStep === null && state.phase === 'plan' && state.turn > state.tourOfferTurn) {
        state.tourOfferTurn = null; state.firstTurnStep = 'offer';
      }
      const visible = state.firstTurnStep !== null && state.shot === 'match' && !state.cameraMove && state.phase === 'plan' && !state.online?.active;
      const guideEl = $('first-turn-guide');
      if (guideEl) guideEl.hidden = !visible;
      if (!visible) return;
      const offer = state.firstTurnStep === 'offer';
      const tourEl = $('first-turn-tour'), skipEl = $('skip-first-turn-guide');
      if (tourEl) tourEl.hidden = !offer;
      if (skipEl) skipEl.textContent = offer ? 'Keep playing' : 'Skip guide';
      if (!offer && !state.drag && plannerIndices(state).some(i => state.plans?.[i]?.power > 0)) state.firstTurnStep = 'launch';
      const tip = offer ? 'Nice! Want to learn the moves? The tour has short drills, and finishing it earns a free Bonus Pack.'
        : state.firstTurnStep === 'launch'
        ? plannerIndices(state).length === 1 ? 'Press Launch. Everyone moves together.' : 'Aim any other ubus, then press Launch team. Both teams move together.'
        : state.pullBehind ? 'Pull back from an ubu to aim. Pull farther for more power.'
          : 'Drag from an ubu to aim. Drag farther for more power.';
      const tipEl = $('first-turn-tip');
      if (tipEl && tipEl.textContent !== tip) tipEl.textContent = tip;
      positionFirstTurnGuide();
    }

    function animateFirstTurnGuide(time, active) {
      const arrow = $('first-turn-arrow');
      if (!arrow) return;
      if (!active || state.shot !== 'match' || state.cameraMove || state.firstTurnStep !== 'aim' || state.phase !== 'plan' || state.drag !== null || state.online?.active || !state.fieldBox) {
        if (state.firstTurnStarted !== null) {
          state.firstTurnStarted = null;
          arrow.removeAttribute('d');
          fn('hideFinger')();
        }
        return;
      }
      const viewBodies = state.fieldView.bodies || [];
      const body = viewBodies[state.selected];
      if (!body) return;
      state.firstTurnStarted ??= time;
      const still = Boolean(getReducedMotion()?.matches), age = still ? 1550 : (time - state.firstTurnStarted) % 2500;
      if (age >= 2000) { arrow.removeAttribute('d'); fn('hideFinger')(); return; }
      const progress = Math.max(0, Math.min(1, (age - 450) / 850));
      const eased = 1 - (1 - progress) ** 3;
      // The demonstration aims at the opponent's goal: rightward for Saffron, leftward for Amethyst.
      const dir = body.team === 1 ? -1 : 1, angle = dir < 0 ? Math.PI : 0;
      const impFn = fn('impulseGeometry');
      const sample = impFn(body, { angle, power: 0.65 });
      const distance = (state.pullBehind ? 84 : sample.distance) * eased;
      const impulse = impFn(body, { angle, power: aimPower(distance, sample) });
      fn('placeFinger')(body.x + dir * (state.pullBehind ? -distance : distance), body.y);
      const finger = $('demo-finger');
      if (finger) {
        finger.toggleAttribute('hidden', false);
        finger.classList.toggle('pressed', !still && age >= 300 && age < 1400);
      }
      if (!impulse.visible) { arrow.removeAttribute('d'); return; }
      const from = stagePoint({ x: body.x + dir * impulse.ringR, y: body.y }), to = stagePoint(impulse);
      const top = stagePoint({ x: impulse.x - dir * 13, y: impulse.y - 8 });
      const bottom = stagePoint({ x: impulse.x - dir * 13, y: impulse.y + 8 });
      arrow.setAttribute('d', `M${from.x} ${from.y} L${to.x} ${to.y} M${top.x} ${top.y} L${to.x} ${to.y} L${bottom.x} ${bottom.y}`);
    }

    function closeFirstTurnGuide(remember = false) {
      if (!remember) state.tourOfferTurn = null; // Leaving the match drops a pending tour offer.
      if (remember && state.firstTurnStep !== null) {
        state.firstTurnSeen = true;
        try { getStorage()?.setItem?.(state.firstTurnKey || 'ububall-first-turn-guide', 'seen'); } catch {}
      }
      if (state.firstTurnStep !== null) {
        state.firstTurnStep = null;
        animateFirstTurnGuide(0, false);
      }
      const guideEl = $('first-turn-guide');
      if (guideEl) guideEl.hidden = true;
    }

    const skipFirstTurn = $('skip-first-turn-guide');
    if (skipFirstTurn && !skipFirstTurn.onclick) {
      skipFirstTurn.onclick = () => {
        closeFirstTurnGuide(true);
        $('launch')?.focus?.();
      };
    }

    const KNOB_SWEEP = 150;
    const KNOB_RANGE = { angle: [0, 360], power: [0, 100], spin: [-100, 100] };
    const screenDegrees = angle => ((angle * 180 / Math.PI + 90 - (state.fieldView?.portrait ? 90 : 0)) % 360 + 360) % 360;
    function knobValue(kind, i) {
      const plan = state.plans[i];
      return kind === 'angle' ? screenDegrees(plan.angle) : kind === 'power' ? plan.power * 100 : (plan.spin || 0) * 100;
    }
    const knobEditable = i => state.phase === 'plan' && !state.tourLock && ownsUbu(state, i) && Boolean(state.plans?.[i] && state.fieldView.bodies?.[i] && !state.fieldView.bodies[i].stunned && !state.fieldView.bodies[i].carded);
    function setKnob(kind, i, value, deferDraw = false) {
      if (!knobEditable(i)) return;
      const plan = state.plans[i], [min, max] = KNOB_RANGE[kind];
      const prevSpin = kind === 'spin' ? (plan.spin || 0) : 0;
      if (kind === 'angle') plan.angle = (((value - 90 + (state.fieldView?.portrait ? 90 : 0)) % 360 + 360) % 360) * Math.PI / 180;
      else plan[kind] = Math.max(min, Math.min(max, value)) / 100;
      plan.guard = false;
      if (kind === 'spin') {
        emitSpinDetent(state, fn, i, prevSpin, plan.spin || 0, getPerf()?.now?.() ?? Date.now());
      }
      if (deferDraw) { state.dragDirty = true; return; }
      fn('sync')(); fn('draw')();
    }

    function aimPower(distance, arrow) {
      const power = state.pullBehind ? (distance - 6) / 120 : (distance - arrow.ringR) / arrow.scale;
      return Math.max(0, Math.min(1, power));
    }

    // The canvas shows the rink's frame (`rink.frame`): rink points to screen points and back.
    const frameOf = () => state.fieldView?.rinkOverride?.frame ?? matchPhysics(deps.P ?? state.P, state.fieldView?.rules)?.rink?.frame ?? { x: 0, y: 0, w: 1000, h: 600 };
    function boxPoint(r, p) {
      const f = frameOf(), u = (p.x - f.x) / f.w, v = (p.y - f.y) / f.h;
      return state.fieldView?.portrait
        ? { x: r.left + v * r.width, y: r.top + (1 - u) * r.height }
        : { x: r.left + u * r.width, y: r.top + v * r.height };
    }
    const screenPoint = p => boxPoint(state.fieldView.canvas.getBoundingClientRect(), p);

    function point(event) {
      const r = state.fieldView.canvas.getBoundingClientRect();
      if (state.fieldView.portrait) {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = event.clientX - cx;
        const dy = event.clientY - cy;
        const f = frameOf();
        return {
          x: f.x + (.5 - dy / r.height) * f.w,
          y: f.y + (.5 + dx / r.width) * f.h
        };
      }
      const f = frameOf();
      return {
        x: f.x + (event.clientX - r.left) * f.w / r.width,
        y: f.y + (event.clientY - r.top) * f.h / r.height
      };
    }

    const TOUCH_AIM_OFFSET_PX = 52;
    const usesTouchAimOffset = pointerType => Boolean(
      (state.touchAim ?? 'offset') === 'offset' &&
      !state.pullBehind &&
      pointerType === 'touch' &&
      compactPhoneStage()
    );

    function fieldTarget(event) {
      const scale = getGameUi()?.scale?.() || 1;
      const near = (p, extraY = 0, radius = 22) => {
        const q = screenPoint(p);
        return Math.hypot(q.x - event.clientX, (q.y + extraY) - event.clientY) <= radius * scale;
      };
      const bodies = state.fieldView.bodies || [];
      const own = plannerIndices(state).filter(i => bodies[i] && state.plans[i]);
      const impFn = fn('impulseGeometry');
      const arrow = own.find(i => { const a = impFn(bodies[i], state.plans[i]); return a.visible && near(a); });
      if (arrow !== undefined) return { mode: 'arrow', index: arrow };
      const p = point(event);
      const ubuIndex = own.find(i => { const b = bodies[i]; return !b.stunned && !b.carded && Math.hypot(b.x - p.x, b.y - p.y) < b.radius + 12; });
      if (ubuIndex !== undefined) return { mode: 'aim', index: ubuIndex };
      if (usesTouchAimOffset(event.pointerType)) {
        const offsetPx = TOUCH_AIM_OFFSET_PX * scale;
        const offsetArrow = own.find(i => { const a = impFn(bodies[i], state.plans[i]); return a.visible && near(a, offsetPx, 26); });
        if (offsetArrow !== undefined) return { mode: 'arrow', index: offsetArrow };
      }
      return { mode: 'aim', index: -1 };
    }

    function measureField() {
      const canvas = state.fieldView?.canvas, stageArea = getStageArea(), control = $('field-spin');
      if (!canvas || !stageArea || !control) return;
      const r = canvas.getBoundingClientRect(), stage = stageArea.getBoundingClientRect();
      const fx = state.fieldEffects;
      state.fieldBox = {
        left: r.left - stage.left - (fx?.shakeX || 0),
        top: r.top - stage.top - (fx?.shakeY || 0),
        width: r.width,
        height: r.height,
        stageWidth: stage.width,
        stageHeight: stage.height,
        controlWidth: control.offsetWidth,
        controlHeight: control.offsetHeight
      };
      positionFirstTurnGuide();
    }

    const stagePoint = p => boxPoint(state.fieldBox, p);
    const posSpinCtrl = () => positionSpinControl({ state, stagePoint });

    function stepCollectionLength() {
      state.collectionLengthRaf = 0;
      if (state.shot !== 'collection' || state.collectionLengthOverride !== null || state.collectionRotateHold) return;
      const diff = state.collectionTargetLength - state.collectionShownLength;
      const rs = getRinkStage();
      if (Math.abs(diff) <= 1.5 || getReducedMotion()?.matches) {
        state.collectionShownLength = state.collectionTargetLength;
        rs?.style?.removeProperty?.('--collection-hold-h');
        state.layoutDirty = true;
        fn('draw')();
        return;
      }
      state.collectionShownLength += diff * 0.24;
      if (rs && rs.clientWidth > 0) {
        rs.style?.setProperty?.('--collection-hold-h', Math.round(rs.clientWidth * state.collectionShownLength / 600) + 'px');
      }
      state.layoutDirty = true;
      fn('draw')();
      const raf = getRaf();
      if (typeof raf === 'function') state.collectionLengthRaf = raf(stepCollectionLength);
    }

    const WIDE_STAGE_QUERY = '(min-width: 56rem) and (orientation: landscape) and (not ((pointer: coarse) and (max-height: 600px)))';
    const mm = getMatchMedia();
    const portraitScreen = deps.portraitScreen ?? state.portraitScreen ?? mm?.('(orientation: portrait)') ?? { matches: false };
    const wideScreen = deps.wideScreen ?? state.wideScreen ?? (mm ? mm(WIDE_STAGE_QUERY) : { matches: true });
    const fullscreenDisplay = deps.fullscreenDisplay ?? state.fullscreenDisplay ?? mm?.('(display-mode: fullscreen)') ?? { matches: false };

    const compactPhoneStage = () => Boolean(portraitScreen?.matches) || !wideScreen.matches;

    function cubicBezier(x1, y1, x2, y2, t) {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
      const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
      let u = t;
      for (let i = 0; i < 6; i++) {
        const err = ((ax * u + bx) * u + cx) * u - t;
        if (Math.abs(err) < 1e-6) break;
        const dx = (3 * ax * u + 2 * bx) * u + cx;
        if (Math.abs(dx) < 1e-6) break;
        u = Math.max(0, Math.min(1, u - err / dx));
      }
      return ((ay * u + by) * u + cy) * u;
    }

    function stopRinkMorph() {
      const cancelRaf = getCancelRaf();
      if (state.rinkMorphRaf && typeof cancelRaf === 'function') cancelRaf(state.rinkMorphRaf);
      state.rinkMorphRaf = 0;
    }

    function startRinkMorph(fromRink, toRink, durationMs, finalOverride) {
      stopRinkMorph();
      const fv = state.fieldView, presMod = deps.ububallPresentation ?? state.ububallPresentation ?? presFallback();
      const raf = getRaf();
      state.pendingRinkOverride = finalOverride;
      if (!fv || !fromRink || !toRink || !presMod?.lerpRink || typeof raf !== 'function') {
        if (fv) fv.rinkOverride = finalOverride;
        return;
      }
      fv.rinkOverride = fromRink;
      const t0 = getPerf()?.now?.() ?? 0;
      const step = ts => {
        if (!state.cameraMove) { state.rinkMorphRaf = 0; return; }
        const p = Math.min(1, Math.max(0, (ts - t0) / Math.max(1, durationMs)));
        const eased = cubicBezier(0.3, 0.8, 0.2, 1, p);
        fv.rinkOverride = p >= 1 ? finalOverride : presMod.lerpRink(fromRink, toRink, eased);
        fn('draw')();
        if (p < 1 && state.cameraMove) state.rinkMorphRaf = raf(step);
        else state.rinkMorphRaf = 0;
      };
      state.rinkMorphRaf = raf(step);
    }

    function settleCameraPromise() {
      if (state.resolveCameraDone) {
        const done = state.resolveCameraDone;
        state.resolveCameraDone = null;
        done();
      }
    }

    function clearCameraArtifacts() {
      const cancelRaf = getCancelRaf();
      if (state.cameraStepRaf && typeof cancelRaf === 'function') cancelRaf(state.cameraStepRaf);
      state.cameraStepRaf = 0;
      state.afterCollectionShrink = null;
      state.collectionRotateHold = false;
      state.collectionLengthOverride = null;
      state.collectionShrinkingBox = null;
      const rs = getRinkStage();
      rs?.classList?.remove?.('collection-rotating', 'collection-shrinking');
      rs?.style?.removeProperty?.('--shrink-left');
      rs?.style?.removeProperty?.('--shrink-top');
    }

    function cancelActiveCamera() {
      stopRinkMorph();
      state.pendingRinkOverride = undefined;
      if (state.cameraMove) { state.cameraMove.cancel(); state.cameraMove = null; }
      getStadium()?.classList?.remove?.('camera-moving');
      clearCameraArtifacts();
      settleCameraPromise();
    }

    function finishCameraMove() {
      stopRinkMorph();
      if (state.pendingRinkOverride !== undefined && state.fieldView) {
        state.fieldView.rinkOverride = state.pendingRinkOverride;
      }
      state.pendingRinkOverride = undefined;
      state.cameraMove = null;
      getStadium()?.classList?.remove?.('camera-moving');
      clearCameraArtifacts();
      settleCameraPromise();
      updateFirstTurnGuide();
      state.layoutDirty = true;
      fn('draw')();
    }

    function camera(change, prevShot = state.shot, nextShot = state.shot) {
      const now = getPerf()?.now?.() ?? 0;
      const rs = getRinkStage(), st = getStadium(), fv = state.fieldView, d = getDoc();
      const ububallMatch = getMatch(), win = getWin();
      const pres = deps.presenter ?? state.presenter;
      const presMod = deps.ububallPresentation ?? state.ububallPresentation ?? presFallback();
      const fromRink = pres?.shownRink?.() ?? null;
      const collectionMorphStart = prevShot === 'collection' ? (fv?.rinkOverride ?? presMod?.STANDARD_SHOWN ?? null) : null;
      const targetOverride = fn('targetRinkFor')(nextShot) ?? null;
      let from = rs.getBoundingClientRect(), turned = Boolean(fv?.portrait);
      let fromCollection = prevShot === 'collection' && nextShot !== 'collection';
      let savedExit = null;
      const resumeShrink = state.collectionShrinkingBox ? { ...state.collectionShrinkingBox } : null;
      if (fromCollection && from.width > 0) {
        const curLen = fv?.collectionPortrait?.length ||
          (typeof state.collectionShownLength === 'number' && state.collectionShownLength > 0 ? state.collectionShownLength : 0) ||
          Math.max(1000, 600 * (from.height / Math.max(1, from.width)));
        savedExit = { rect: from, at: now, length: Math.max(1000, curLen) };
        state.pendingExitCollection = savedExit;
      } else if (!fromCollection && nextShot !== 'collection' && state.pendingExitCollection &&
        (resumeShrink || (now - state.pendingExitCollection.at) < 120)) {
        fromCollection = true;
        savedExit = state.pendingExitCollection;
        from = savedExit.rect;
      } else {
        state.pendingExitCollection = null;
      }
      if (fromCollection) {
        const cancelRaf = getCancelRaf();
        if (state.collectionLengthRaf && typeof cancelRaf === 'function') {
          cancelRaf(state.collectionLengthRaf);
          state.collectionLengthRaf = 0;
        }
        if (state.collectionScrollRaf && typeof cancelRaf === 'function') {
          cancelRaf(state.collectionScrollRaf);
          state.collectionScrollRaf = 0;
        }
      }
      const enteringCollection = prevShot !== 'collection' && nextShot === 'collection';
      if (state.cameraMove || state.cameraStepRaf || state.rinkMorphRaf) cancelActiveCamera();
      const raf = getRaf();
      const reduced = Boolean(getReducedMotion()?.matches);

      if (enteringCollection) {
        const canAnim = Boolean(rs.animate) && !compactPhoneStage() && !reduced && !d?.hidden && from.width > 0;
        if (!canAnim) {
          if (fv) fv.rinkOverride = null;
          change();
          state.layoutDirty = true;
          fn('draw')();
          return;
        }
        const standardRink = presMod?.STANDARD_SHOWN ?? null;
        const morphNeeded = Boolean(fromRink && standardRink && presMod?.sameRink && presMod?.lerpRink && !presMod.sameRink(fromRink, standardRink));
        if (fv) fv.rinkOverride = morphNeeded ? fromRink : null;
        state.collectionRotateHold = true;
        state.collectionLengthOverride = 1000;
        rs.classList.add('collection-rotating');
        change();
        state.layoutDirty = true;
        fn('draw')();
        const to1 = rs.getBoundingClientRect();
        if (!(to1.width > 0 && to1.height > 0)) {
          if (fv) fv.rinkOverride = null;
          clearCameraArtifacts();
          state.layoutDirty = true;
          fn('draw')();
          return;
        }
        const dx = from.left + from.width / 2 - (to1.left + to1.width / 2);
        const dy = from.top + from.height / 2 - (to1.top + to1.height / 2);
        const startTransform = turned
          ? `translate(${dx}px, ${dy}px) scale(${from.width / to1.width})`
          : `translate(${dx}px, ${dy}px) rotate(90deg) scale(${from.width / to1.height})`;
        st?.classList?.add?.('camera-moving');
        state.cameraDone = new Promise(resolve => { state.resolveCameraDone = resolve; });
        const move1 = state.cameraMove = rs.animate([{ transform: startTransform }, { transform: 'none' }],
          { duration: 480, easing: 'cubic-bezier(.3, .8, .2, 1)' });
        if (morphNeeded) startRinkMorph(fromRink, standardRink, 480, null);
        posSpinCtrl(); updateFirstTurnGuide(); updateFoulInfo();
        move1.onfinish = () => {
          if (state.cameraMove !== move1) return;
          stopRinkMorph();
          state.pendingRinkOverride = undefined;
          if (fv) fv.rinkOverride = null;
          state.collectionRotateHold = false;
          rs.classList.remove('collection-rotating');
          state.layoutDirty = true;
          fn('draw')();
          const to2 = rs.getBoundingClientRect();
          const minH = to1.height || (to2.width * 5 / 3);
          const fullH = Math.max(minH, to2.height);
          const cw = $('collection-world');
          cw?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
          if (fullH <= minH + 4) {
            finishCameraMove();
            return;
          }
          const targetLen = Math.max(1000, 600 * (fullH / Math.max(1, to2.width)));
          const dur = 360, t0 = getPerf()?.now?.() ?? 0;
          state.collectionLengthOverride = 1000;
          const move2 = state.cameraMove = rs.animate([
            { clipPath: `inset(0 0 ${Math.max(0, fullH - minH)}px 0)` },
            { clipPath: 'inset(0 0 0px 0)' }
          ], { duration: dur, easing: 'cubic-bezier(.25, .85, .25, 1)' });
          if (typeof raf === 'function') {
            const tickStretch = ts => {
              if (state.cameraMove !== move2) return;
              const p = Math.min(1, Math.max(0, (ts - t0) / dur));
              const eased = 1 - (1 - p) ** 3;
              state.collectionLengthOverride = 1000 + (targetLen - 1000) * eased;
              state.layoutDirty = true;
              fn('draw')();
              if (p < 1) state.cameraStepRaf = raf(tickStretch);
            };
            state.cameraStepRaf = raf(tickStretch);
          }
          move2.onfinish = () => {
            if (state.cameraMove !== move2) return;
            state.collectionShownLength = state.collectionTargetLength = targetLen;
            finishCameraMove();
          };
        };
        return;
      }

      if (fromCollection) {
        state.pendingExitCollection = savedExit;
        change();
        const canAnim = Boolean(rs.animate) && !compactPhoneStage() && !reduced && !d?.hidden && from.width > 0;
        if (!canAnim) {
          if (fv) fv.rinkOverride = targetOverride;
          state.pendingExitCollection = null;
          state.layoutDirty = true;
          fn('draw')();
          return;
        }
        const wCol = from.width, pxPerUnit = Math.max(0.01, wCol / 600), hMin = wCol * 5 / 3;
        const vh = (win && win.innerHeight) || d?.documentElement?.clientHeight || 860;
        const rawStartTop = resumeShrink ? resumeShrink.stageTop : from.top;
        const fromBottom = typeof from.bottom === 'number' ? from.bottom : (from.top + from.height);
        const minCoverLen = 600 * (Math.max(0, Math.min(vh, fromBottom) - rawStartTop) / Math.max(1, wCol));
        const rawStartLen = Math.max(1000, minCoverLen, resumeShrink?.length || savedExit?.length || (600 * (from.height / Math.max(1, wCol))));
        const startBottom = rawStartTop + (wCol * rawStartLen / 600);
        const visBottomRef = Math.max(Math.min(vh, hMin), Math.min(vh, Math.max(fromBottom, startBottom)));
        const rotStageTop = Math.max(rawStartTop, visBottomRef - hMin);
        st?.classList?.add?.('camera-moving');
        state.cameraDone = new Promise(resolve => { state.resolveCameraDone = resolve; });

        const startRotateBack = (startRink = presMod?.STANDARD_SHOWN ?? null) => {
          state.pendingExitCollection = null;
          state.collectionShrinkingBox = null;
          rs.classList.remove('collection-shrinking');
          rs.style?.removeProperty?.('--shrink-left');
          rs.style?.removeProperty?.('--shrink-top');
          const toRink = targetOverride ?? pres?.worldRink?.() ?? null;
          const needMorph = Boolean(startRink && toRink && presMod?.sameRink && presMod?.lerpRink && !presMod.sameRink(startRink, toRink));
          if (fv) fv.rinkOverride = needMorph ? startRink : targetOverride;
          state.layoutDirty = true;
          fn('draw')();
          const runDeferred = state.afterCollectionShrink;
          state.afterCollectionShrink = null;
          runDeferred?.();
          const to = rs.getBoundingClientRect();
          if (!(to.width > 0 && to.height > 0)) {
            if (fv) fv.rinkOverride = targetOverride;
            finishCameraMove();
            return;
          }
          const dx = (from.left + wCol / 2) - (to.left + to.width / 2);
          const dy = (rotStageTop + hMin / 2) - (to.top + to.height / 2);
          const startPose = fv?.portrait
            ? `translate(${dx}px, ${dy}px) scale(${wCol / to.width})`
            : `translate(${dx}px, ${dy}px) rotate(-90deg) scale(${wCol / to.height})`;
          const rotMove = state.cameraMove = rs.animate([{ transform: startPose }, { transform: 'none' }],
            { duration: 480, easing: 'cubic-bezier(.3, .8, .2, 1)' });
          if (needMorph) startRinkMorph(startRink, toRink, 480, targetOverride);
          else state.pendingRinkOverride = targetOverride;
          posSpinCtrl(); updateFirstTurnGuide(); updateFoulInfo();
          rotMove.onfinish = () => {
            if (state.cameraMove !== rotMove) return;
            finishCameraMove();
          };
        };

        if (rawStartLen > 1006) {
          if (fv) fv.rinkOverride = null;
          const baseP = deps.P ?? state.P;
          const zoneOffset = ububallMatch.attackZoneLine(baseP, 0) - baseP.rink.left;
          const periodUnits = 2 * Math.max(120, 500 - (60 + zoneOffset));
          let shrinkFromLen = rawStartLen, shrinkFromTop = rawStartTop;
          const periodAdjusted = Boolean(resumeShrink?.periodAdjusted);
          if (!periodAdjusted && shrinkFromLen > 1000 + periodUnits && shrinkFromTop < -300 * pxPerUnit) {
            const maxByLen = Math.floor((shrinkFromLen - (1000 + periodUnits)) / periodUnits);
            const maxByTop = Math.floor((-300 * pxPerUnit - shrinkFromTop) / (periodUnits * pxPerUnit));
            const periods = Math.max(0, Math.min(maxByLen, maxByTop));
            if (periods > 0) {
              shrinkFromLen -= periods * periodUnits;
              shrinkFromTop += periods * periodUnits * pxPerUnit;
            }
          }
          const visStartTop = Math.max(0, shrinkFromTop);
          const visStartBot = Math.max(visStartTop + 1, Math.min(vh, shrinkFromTop + wCol * shrinkFromLen / 600));
          const visEndTop = Math.max(0, rotStageTop);
          const visEndBot = Math.max(visEndTop + 1, Math.min(vh, rotStageTop + hMin));
          const visibleTravelPx = Math.max(Math.abs(rotStageTop - shrinkFromTop), Math.max(0, visStartBot - visEndBot));
          const dur = visibleTravelPx < 4 ? 16 : Math.round(Math.min(260, Math.max(120, visibleTravelPx * 0.45)));
          const canvasH = resumeShrink?.canvasH || Math.max(120, Math.round(Math.min(wCol * rawStartLen / 600, vh)));
          state.collectionShrinkingBox = { left: from.left, stageTop: shrinkFromTop, width: wCol, length: shrinkFromLen, canvasH, periodAdjusted: true };
          rs.classList.add('collection-shrinking');
          rs.style?.setProperty?.('--shrink-left', `${from.left}px`);
          rs.style?.setProperty?.('--shrink-top', `${visStartTop}px`);
          state.layoutDirty = true;
          fn('draw')();
          const t0 = getPerf()?.now?.() ?? 0;
          const shrinkMove = state.cameraMove = rs.animate([{ opacity: 1 }, { opacity: 1 }], { duration: dur, easing: 'cubic-bezier(.35, 0, .25, 1)' });
          posSpinCtrl(); updateFirstTurnGuide(); updateFoulInfo();
          if (typeof raf === 'function') {
            const tickShrink = ts => {
              if (state.cameraMove !== shrinkMove) return;
              const p = Math.min(1, Math.max(0, (ts - t0) / dur));
              const eased = p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2;
              if (state.collectionShrinkingBox) {
                state.collectionShrinkingBox.length = shrinkFromLen + (1000 - shrinkFromLen) * eased;
                state.collectionShrinkingBox.stageTop = shrinkFromTop + (rotStageTop - shrinkFromTop) * eased;
              }
              state.layoutDirty = true;
              fn('draw')();
              if (p < 1) state.cameraStepRaf = raf(tickShrink);
            };
            state.cameraStepRaf = raf(tickShrink);
          }
          shrinkMove.onfinish = () => {
            if (state.cameraMove !== shrinkMove) return;
            const cancelRaf = getCancelRaf();
            if (state.cameraStepRaf && typeof cancelRaf === 'function') cancelRaf(state.cameraStepRaf);
            state.cameraStepRaf = 0;
            startRotateBack(presMod?.STANDARD_SHOWN ?? null);
          };
        } else {
          startRotateBack(collectionMorphStart);
        }
        return;
      }

      change();
      const toRink = targetOverride ?? pres?.worldRink?.() ?? null;
      const morphNeeded = Boolean(fromRink && toRink && presMod?.sameRink && presMod?.lerpRink && !presMod.sameRink(fromRink, toRink));
      if (!rs.animate || compactPhoneStage() || turned || fv?.portrait || reduced || d?.hidden || !from.width) {
        if (fv) fv.rinkOverride = targetOverride;
        state.layoutDirty = true;
        fn('draw')();
        return;
      }
      if (fv) fv.rinkOverride = morphNeeded ? fromRink : targetOverride;
      state.layoutDirty = true;
      fn('draw')();
      const to = rs.getBoundingClientRect();
      if (!to.width) {
        if (fv) fv.rinkOverride = targetOverride;
        state.layoutDirty = true;
        fn('draw')();
        return;
      }
      const dx = from.left + from.width / 2 - to.left - to.width / 2, dy = from.top + from.height / 2 - to.top - to.height / 2;
      const boxMoved = Math.abs(dx) >= 1 || Math.abs(dy) >= 1 || Math.abs(from.width - to.width) >= 1;
      if (!boxMoved && !morphNeeded) {
        if (fv) fv.rinkOverride = targetOverride;
        return;
      }
      st?.classList?.add?.('camera-moving');
      state.cameraDone = new Promise(resolve => { state.resolveCameraDone = resolve; });
      const move = state.cameraMove = rs.animate(
        boxMoved ? [{ transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` }, { transform: 'none' }] : [{ opacity: 1 }, { opacity: 1 }],
        { duration: 520, easing: 'cubic-bezier(.3, .8, .2, 1)' }
      );
      if (morphNeeded) startRinkMorph(fromRink, toRink, 520, targetOverride);
      else state.pendingRinkOverride = targetOverride;
      posSpinCtrl(); updateFirstTurnGuide(); updateFoulInfo();
      move.onfinish = () => {
        if (state.cameraMove !== move) return;
        finishCameraMove();
      };
    }

    const winObj = getWin();
    if (winObj) winObj.ubuStageReady = () => state.cameraDone;

    function updateReplaySkip(replay) {
      const replaySkip = deps.replaySkip ?? state.replaySkip ?? $('skip-goal-replay');
      if (!replaySkip) return;
      const replaySkipHint = deps.replaySkipHint ?? state.replaySkipHint ?? replaySkip.firstElementChild;
      if (!replay || state.shot !== 'match' || state.demo || state.online?.spectating) {
        if (!replaySkip.hidden) replaySkip.hidden = true;
        return;
      }
      if (replaySkip.hidden) replaySkip.hidden = false;
      const requested = state.online?.active && state.online.state?.playUntil !== null;
      const final = state.online?.active ? state.online.state?.game?.winner !== null : state.phase === 'over';
      const label = requested ? 'Continuing after replay…' : final ? 'Tap for results' : 'Tap for next round';
      const now = getPerf()?.now?.() ?? 0;
      const shownMs = state.online?.active ? now - replay.started : (replay.elapsedMs ?? (now - replay.started));
      const hideHint = !requested && replay.loops < 2 && shownMs < 3000;
      if (replaySkipHint && replaySkipHint.hidden !== hideHint) replaySkipHint.hidden = hideHint;
      if (replaySkipHint && replaySkipHint.textContent !== label) replaySkipHint.textContent = label;
    }

    function setShot(next, { keepPortrait = false, beforeLayout = null } = {}) {
      const d = getDoc();
      if (!beforeLayout && state.shot === next && d?.body?.dataset?.shot === next) return;
      if (state.shot === 'home' && next !== 'home') state.leaveLobbyPreview?.();
      if (state.drag !== null && next !== 'match') endCanvasDrag();
      const prevShot = state.shot;
      camera(() => {
        beforeLayout?.();
        state.shot = next;
        if (d?.body?.dataset) d.body.dataset.shot = next;
        if (isSetupShot(next)) {
          getScrollTo()?.(0, 0);
          setPortrait(false);
          fitSetupShot();
        } else if (isMatchShot(next)) {
          if (keepPortrait) setPortrait(state.returnPortrait);
          else fitOrientation();
        } else {
          setPortrait(false);
        }
        syncFullscreenButton();
        fn('fitScorebug')();
      }, prevShot, next);
      updateReplaySkip(state.shot === 'match' ? state.goalReplay : null);
    }

    let aimLoupeEl = deps.aimLoupe ?? state.aimLoupe ?? $('aim-loupe') ?? null;
    if (!aimLoupeEl && doc?.createElement && doc?.body?.append) {
      aimLoupeEl = doc.createElement('div');
      aimLoupeEl.id = 'aim-loupe';
      aimLoupeEl.className = 'aim-loupe';
      aimLoupeEl.hidden = true;
      aimLoupeEl.setAttribute('aria-hidden', 'true');
      aimLoupeEl.innerHTML = '<div class="aim-loupe-pointer"></div><div class="aim-loupe-lens"><canvas></canvas></div>';
      doc.body.append(aimLoupeEl);
      state.aimLoupe = aimLoupeEl;
    }
    let aimLoupeCanvas = aimLoupeEl?.querySelector?.('canvas') ?? null;
    let aimLoupeCtx = null;
    let aimLoupePointer = aimLoupeEl?.querySelector?.('.aim-loupe-pointer') ?? null;
    let aimLoupeDiameter = 0;

    function shouldShowAimLoupe() {
      return Boolean(
        state.touchAim === 'magnifier' &&
        state.drag !== null &&
        state.dragMoved &&
        state.dragClient &&
        state.shot === 'match' &&
        !state.cameraMove &&
        state.phase === 'plan' &&
        !state.pullBehind &&
        state.dragPointerType === 'touch' &&
        compactPhoneStage() &&
        !state.fieldView?.field
      );
    }

    function updateAimLoupe() {
      const loupe = deps.aimLoupe ?? state.aimLoupe ?? aimLoupeEl;
      if (!loupe) return;
      if (!shouldShowAimLoupe()) {
        if (!loupe.hidden) loupe.hidden = true;
        aimLoupeDiameter = 0;
        return;
      }
      const view = state.fieldView;
      const viewCanvas = view?.canvas;
      if (!viewCanvas?.getBoundingClientRect) {
        if (!loupe.hidden) loupe.hidden = true;
        return;
      }
      const srcCanvas = viewCanvas._webglComposite ? viewCanvas : (view._active2dCanvas || viewCanvas);
      if (!srcCanvas || !(srcCanvas.width > 0) || !(srcCanvas.height > 0)) {
        if (!loupe.hidden) loupe.hidden = true;
        return;
      }
      const rect = viewCanvas.getBoundingClientRect();
      if (!(rect.width > 0) || !(rect.height > 0)) {
        if (!loupe.hidden) loupe.hidden = true;
        return;
      }

      if (loupe.hidden) {
        loupe.hidden = false;
        aimLoupeDiameter = 0;
      }
      const d = getDoc(), win = getWin();
      const vw = d?.documentElement?.clientWidth || win?.innerWidth || rect.right || 390;
      const vh = d?.documentElement?.clientHeight || win?.innerHeight || rect.bottom || 844;
      if (!aimLoupeDiameter) {
        aimLoupeDiameter = loupe.offsetWidth || Math.round(Math.max(96, Math.min(124, Math.min(vw, vh) * 0.28)));
      }
      const diameter = aimLoupeDiameter;
      const arenaRect = d?.querySelector?.('.arena-layout')?.getBoundingClientRect?.();
      const bounds = arenaRect && arenaRect.width > 0 && arenaRect.height > 0
        ? arenaRect
        : { left: 0, top: 0, right: vw, bottom: vh };
      // In tabletop the loupe sits above the finger as the planner sees it: lay it out in their frame, then turn back.
      const turn = uiTurn();
      let layout;
      if (turn) {
        const cx = (bounds.left + bounds.right) / 2, cy = (bounds.top + bounds.bottom) / 2;
        const half = turnPoint((bounds.right - bounds.left) / 2, (bounds.bottom - bounds.top) / 2, -turn);
        const hw = Math.abs(half.x), hh = Math.abs(half.y), local = turnPoint(state.dragClient.x - cx, state.dragClient.y - cy, -turn);
        const lv = computeAimLoupeLayout({ pointerX: local.x, pointerY: local.y, diameter, bounds: { left: -hw, right: hw, top: -hh, bottom: hh } });
        const centre = turnPoint(lv.cx, lv.cy, turn);
        layout = { ...lv, cx: centre.x + cx, cy: centre.y + cy, left: centre.x + cx - lv.radius, top: centre.y + cy - lv.radius, angle: lv.angle + turn * Math.PI / 180 };
      } else layout = computeAimLoupeLayout({ pointerX: state.dragClient.x, pointerY: state.dragClient.y, diameter, bounds });

      const xf = `translate3d(${Math.round(layout.left)}px, ${Math.round(layout.top)}px, 0)`;
      if (loupe.style) {
        if (loupe._lastXf !== xf) { loupe._lastXf = xf; loupe.style.transform = xf; }
        const radStr = `${layout.radius}px`;
        if (loupe._lastRad !== radStr) { loupe._lastRad = radStr; loupe.style.setProperty?.('--loupe-radius', radStr); }
      }
      aimLoupePointer ||= loupe.querySelector?.('.aim-loupe-pointer') ?? null;
      if (aimLoupePointer?.style) {
        const ptrXf = `rotate(${(layout.angle - Math.PI / 2).toFixed(3)}rad)`;
        if (aimLoupePointer._lastXf !== ptrXf) { aimLoupePointer._lastXf = ptrXf; aimLoupePointer.style.transform = ptrXf; }
      }

      aimLoupeCanvas ||= loupe.querySelector?.('canvas') ?? null;
      if (!aimLoupeCanvas?.getContext) return;
      aimLoupeCtx ||= aimLoupeCanvas.getContext('2d');
      if (!aimLoupeCtx) return;

      const dpr = Math.min((typeof win?.devicePixelRatio === 'number' && win.devicePixelRatio) || 1, 3);
      const bufSize = Math.max(1, Math.round(diameter * dpr));
      if (aimLoupeCanvas.width !== bufSize || aimLoupeCanvas.height !== bufSize) {
        aimLoupeCanvas.width = bufSize;
        aimLoupeCanvas.height = bufSize;
      }

      const portrait = Boolean(view.portrait);
      const sample = computeAimLoupeSample({
        pointerX: state.dragClient.x,
        pointerY: state.dragClient.y,
        rect,
        portrait,
        srcWidth: srcCanvas.width,
        srcHeight: srcCanvas.height,
        diameter,
        zoom: 2
      });
      if (!sample) return;

      const ctx = aimLoupeCtx;
      const R = sample.radius;
      const bgColor = (deps.presenter ?? state.presenter)?.getThemeColors?.()?.background || '#101217';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, diameter, diameter);
      ctx.save();
      ctx.beginPath();
      ctx.arc(R, R, R, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, diameter, diameter);
      ctx.translate(R, R);
      ctx.scale(sample.zoom, sample.zoom);
      if (portrait) ctx.rotate(-Math.PI / 2);
      ctx.translate(-sample.focusX, -sample.focusY);
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
      if (sample.sw > 0.5 && sample.sh > 0.5) {
        ctx.drawImage(srcCanvas, sample.sx, sample.sy, sample.sw, sample.sh, sample.x0, sample.y0, sample.x1 - sample.x0, sample.y1 - sample.y0);
      }
      if (!viewCanvas._webglComposite) {
        const bodies = view.bodies || [];
        const skaters = state.skaters || [];
        const skaterCount = getMatch()?.skaterEndOf?.(bodies) ?? Math.min(bodies.length, skaters.length);
        for (let i = 0; i < skaterCount; i++) {
          const b = bodies[i], node = skaters[i];
          const art = node?.firstChild || node?.querySelector?.('canvas,img') || null;
          if (!b || !art) continue;
          const isReady = art.tagName === 'CANVAS' ? (art.width > 0 && art.height > 0) : (art.complete && art.naturalWidth > 0);
          if (!isReady) continue;
          const f = frameOf();
          const bx = ((b.x - f.x) / f.w) * sample.cssW;
          const by = ((b.y - f.y) / f.h) * sample.cssH;
          const size = (b.radius * 2 / f.w) * sample.cssW;
          ctx.save();
          ctx.globalAlpha = b.carded ? 0.3 : b.superActive === 'ghost' ? 0.45 : 1;
          ctx.translate(bx, by);
          ctx.rotate((b.rotation || 0) + (portrait ? Math.PI / 2 : 0));
          ctx.drawImage(art, -size / 2, -size / 2, size, size);
          ctx.restore();
        }
        if (view.badgeCanvas && view.badgeCanvas.width > 0 && view.badgeCanvas.height > 0 && sample.sw > 0.5 && sample.sh > 0.5) {
          const bScaleX = view.badgeCanvas.width / sample.cssW;
          const bScaleY = view.badgeCanvas.height / sample.cssH;
          const bsx = sample.x0 * bScaleX, bsy = sample.y0 * bScaleY;
          const bsw = (sample.x1 - sample.x0) * bScaleX, bsh = (sample.y1 - sample.y0) * bScaleY;
          if (bsw > 0.5 && bsh > 0.5) {
            ctx.drawImage(view.badgeCanvas, bsx, bsy, bsw, bsh, sample.x0, sample.y0, sample.x1 - sample.x0, sample.y1 - sample.y0);
          }
        }
      }
      ctx.restore();

      // Subtle open-center reticle ticks around the exact touch coordinate (keeps arrowhead tip unobstructed).
      ctx.save();
      ctx.lineCap = 'round';
      const inner = 8, outer = 13;
      const drawTicks = () => {
        ctx.beginPath();
        ctx.moveTo(R - outer, R); ctx.lineTo(R - inner, R);
        ctx.moveTo(R + inner, R); ctx.lineTo(R + outer, R);
        ctx.moveTo(R, R - outer); ctx.lineTo(R, R - inner);
        ctx.moveTo(R, R + inner); ctx.lineTo(R, R + outer);
        ctx.stroke();
      };
      ctx.strokeStyle = 'rgba(16, 18, 23, 0.55)';
      ctx.lineWidth = 2.5;
      drawTicks();
      ctx.strokeStyle = 'rgba(248, 247, 244, 0.72)';
      ctx.lineWidth = 1.25;
      drawTicks();
      ctx.restore();
    }

    const TOUCH_SPIN_SPAN_PX = 85;
    function endSpinDrag(event) {
      if (!state.spinDrag) return;
      if (event && event.pointerId !== undefined && event.pointerId !== state.spinDrag.id) return;
      const prev = state.spinDrag;
      state.spinDrag = null;
      try { prev.target?.releasePointerCapture?.(prev.id); } catch {}
    }

    function startSpinDrag(event, captureEl) {
      if (state.drag === null || state.spinDrag) return;
      if (event.pointerType !== 'touch' || state.dragPointerType !== 'touch') return;
      if (event.pointerId === state.drag) return;
      if (!playableShot() || state.phase !== 'plan') return;
      const plan = state.plans?.[state.selected];
      if (!plan || !knobEditable(state.selected)) return;
      state.spinDrag = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startSpin: plan.spin || 0,
        target: captureEl || null
      };
      state.dragMoved = true;
      try { captureEl?.setPointerCapture?.(event.pointerId); } catch {}
    }

    function moveSpinDrag(event) {
      if (!state.spinDrag || state.spinDrag.id !== event.pointerId) return;
      if (state.drag === null || !playableShot() || state.phase !== 'plan') {
        endSpinDrag(event);
        return;
      }
      const plan = state.plans?.[state.selected];
      if (!plan) return;
      const scale = getGameUi()?.scale?.() || 1;
      const prevSpin = plan.spin || 0;
      plan.spin = computeSecondFingerSpin({
        startSpin: state.spinDrag.startSpin,
        startX: state.spinDrag.startX,
        clientX: state.spinDrag.startX + turnPoint(event.clientX - state.spinDrag.startX, event.clientY - (state.spinDrag.startY ?? event.clientY), -uiTurn()).x,
        spanPx: TOUCH_SPIN_SPAN_PX * scale,
        zeroSnap: 0.03
      });
      plan.guard = false;
      emitSpinDetent(state, fn, state.selected, prevSpin, plan.spin, getPerf()?.now?.() ?? Date.now());
      state.dragDirty = true;
    }

    function endCanvasDrag() {
      endSpinDrag();
      state.arrowGrab = null;
      state.drag = null;
      state.dragStart = null;
      state.dragStartClient = null;
      state.dragClient = null;
      state.dragPointerType = '';
      state.dragMaxTravel = 0;
      state.dragLiftPx = 0;
      state.dragMode = null;
      state.dragDirty = false;
      updateAimLoupe();
      if (state.phase === 'plan') fn('saveActiveMatch')();
      updateFirstTurnGuide();
      fn('sync')(); fn('draw')();
    }

    const playableShot = () => state.shot === 'match' && !state.cameraMove;

    const canvas = state.fieldView?.canvas;
    if (canvas) {
      canvas.addEventListener?.('wheel', e => {
        if (playableShot() && !state.foulInfo && !e.ctrlKey) {
          fn('wheelKnob')(e, 'spin', state.selected);
        }
      }, { passive: false });
      canvas.onpointerdown = event => {
        if (!isMatchShot() || state.cameraMove) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (state.drag !== null) {
          startSpinDrag(event, canvas);
          return;
        }
        fn('gameAudio')()?.getAudioContext?.();
        const warning = fn('warningAt')(point(event));
        if (warning) { openFoulInfo(warning); return; }
        if (state.foulInfo) { closeFoulInfo(); return; }
        if (!playableShot() || state.phase !== 'plan' || state.tourLock) return;
        const p = point(event);
        const target = fieldTarget(event);
        if (target.index < 0) return;
        const scale = getGameUi()?.scale?.() || 1;
        state.tapGuards = state.selected === target.index;
        state.selected = target.index;
        state.drag = event.pointerId;
        state.dragMode = target.mode;
        state.dragStart = p;
        state.dragStartClient = { x: event.clientX, y: event.clientY };
        state.dragClient = { x: event.clientX, y: event.clientY };
        state.dragPointerType = event.pointerType || '';
        state.dragMoved = false;
        state.dragMaxTravel = 0;
        let arrowScreen = null;
        if (state.dragMode === 'arrow') {
          const viewBodies = state.fieldView.bodies || [];
          const arrow = fn('impulseGeometry')(viewBodies[state.selected], state.plans[state.selected]);
          state.arrowGrab = { x: p.x - arrow.x, y: p.y - arrow.y, distance: arrow.distance, power: state.plans[state.selected].power };
          arrowScreen = screenPoint(arrow);
        }
        // Measured in the planner's frame, so the lift goes up from where they sit.
        const turn = uiTurn();
        state.dragLiftPx = computeTouchAimLift({
          active: usesTouchAimOffset(state.dragPointerType),
          dragMode: state.dragMode,
          arrowScreenY: arrowScreen ? turnPoint(arrowScreen.x, arrowScreen.y, -turn).y : undefined,
          clientY: turnPoint(event.clientX, event.clientY, -turn).y,
          maxOffsetPx: TOUCH_AIM_OFFSET_PX * scale
        });
        canvas.setPointerCapture?.(state.drag);
        fn('sync')(); fn('draw')();
      };
      canvas.onpointermove = event => {
        if (!isMatchShot() || state.cameraMove) { if (canvas.style) canvas.style.cursor = 'default'; return; }
        if (state.spinDrag && event.pointerId === state.spinDrag.id) {
          moveSpinDrag(event);
          return;
        }
        const p = point(event);
        if (state.drag !== event.pointerId || !playableShot() || state.phase !== 'plan') {
          if (fn('warningAt')(p)) { if (canvas.style) canvas.style.cursor = 'pointer'; }
          else if (playableShot() && state.phase === 'plan') {
            const target = fieldTarget(event);
            if (canvas.style) canvas.style.cursor = target.index < 0 ? 'default' : target.mode === 'arrow' ? 'grab' : 'crosshair';
          } else if (canvas.style) canvas.style.cursor = 'default';
          return;
        }
        const viewBodies = state.fieldView.bodies || [];
        const b = viewBodies[state.selected];
        const scale = getGameUi()?.scale?.() || 1;
        const tapRadius = (event.pointerType === 'mouse' ? 5 : 12) * scale;
        const travel = state.dragStartClient ? Math.hypot(event.clientX - state.dragStartClient.x, event.clientY - state.dragStartClient.y) : Infinity;
        if (!state.dragMoved && travel < tapRadius) return;
        state.dragMoved = true;
        state.dragMaxTravel = Math.max(state.dragMaxTravel || 0, travel);
        state.dragClient = { x: event.clientX, y: event.clientY };
        if (!state.dragPointerType && event.pointerType) state.dragPointerType = event.pointerType;
        state.plans[state.selected].guard = false;
        const turn = uiTurn(), seen = turnPoint(event.clientX, event.clientY, -turn);
        const offsetPt = applyTouchAimOffset({
          clientX: seen.x,
          clientY: seen.y,
          liftPx: state.dragLiftPx || 0,
          maxTravel: state.dragMaxTravel,
          rampDistance: 36 * scale
        });
        Object.assign(offsetPt, ((p2) => ({ clientX: p2.x, clientY: p2.y }))(turnPoint(offsetPt.clientX, offsetPt.clientY, turn)));
        const ap = offsetPt.lift > 0 ? point(offsetPt) : p;
        const impFn = fn('impulseGeometry');
        if (state.dragMode === 'arrow') {
          const dx = ap.x - state.arrowGrab.x - b.x, dy = ap.y - state.arrowGrab.y - b.y;
          const arrow = impFn(b, state.plans[state.selected]);
          const rawAngle = Math.atan2(dy, dx);
          state.plans[state.selected].angle = ((rawAngle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
          state.plans[state.selected].power = Math.max(0, Math.min(1, state.arrowGrab.power + (Math.hypot(dx, dy) - state.arrowGrab.distance) / arrow.scale));
        } else if (state.dragMode === 'aim') {
          const dx = ap.x - b.x, dy = ap.y - b.y;
          const arrow = impFn(b, state.plans[state.selected]);
          const rawAngle = Math.atan2(state.pullBehind ? -dy : dy, state.pullBehind ? -dx : dx);
          state.plans[state.selected].angle = ((rawAngle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
          state.plans[state.selected].power = aimPower(Math.hypot(dx, dy), arrow);
        }
        state.dragDirty = true;
      };
      canvas.onpointerup = canvas.onpointercancel = event => {
        if (state.spinDrag && event.pointerId === state.spinDrag.id) {
          endSpinDrag(event);
          return;
        }
        if (state.drag !== event.pointerId) return;
        if (event.type === 'pointerup' && state.dragMode === 'aim' && !state.dragMoved && state.tapGuards) fn('toggleGuard')(state.selected);
        endCanvasDrag();
      };
      canvas.onlostpointercapture = event => {
        if (state.spinDrag && event.pointerId === state.spinDrag.id) {
          endSpinDrag(event);
          return;
        }
        if (state.drag !== event.pointerId) return;
        endCanvasDrag();
      };
    }

    // Catch a second finger dropped on the dark stage gutters around the rink (without hijacking buttons/controls).
    const stageAreaEl = getStageArea();
    if (stageAreaEl?.addEventListener) {
      stageAreaEl.addEventListener('pointerdown', event => {
        if (state.drag === null || state.spinDrag) return;
        if (event.target === canvas) return;
        if (event.target?.closest?.('button, input, a, select, dialog, .foul-info, #field-spin')) return;
        startSpinDrag(event, stageAreaEl);
      });
      stageAreaEl.addEventListener('pointermove', event => {
        if (state.spinDrag && state.spinDrag.id === event.pointerId && state.spinDrag.target === stageAreaEl) {
          moveSpinDrag(event);
        }
      });
      const finishStageSpin = event => {
        if (state.spinDrag && state.spinDrag.id === event.pointerId && state.spinDrag.target === stageAreaEl) {
          endSpinDrag(event);
        }
      };
      stageAreaEl.addEventListener('pointerup', finishStageSpin);
      stageAreaEl.addEventListener('pointercancel', finishStageSpin);
      stageAreaEl.addEventListener('lostpointercapture', finishStageSpin);
    }

    function teamHint(classic) {
      const hint = $('roster-hint');
      if (!hint) return;
      const locked = Boolean(fn('teamLocked')());
      const fixed = Boolean(fn('fixedTeam')());
      const text = locked ? 'Your team is locked in. Choose Change team to edit it.' :
        fixed ? (classic ? 'Guests play with these ubus.' : 'Pick a position to change its super. Sign in to build your own team.') : '';
      hint.textContent = text;
    }

    const sheetOpen = () => Boolean($('roster-dialog')?.classList?.contains?.('open'));

    function fitSetupShot() {
      const d = getDoc();
      if (isSetupShot() && d?.querySelector?.('.ball-page')) {
        d.body.style.setProperty('--setup-top', Math.round(d.querySelector('.ball-page').getBoundingClientRect().top + getScrollY()) + 'px');
      }
    }

    function skateLineup(on) {
      const slots = $('roster-slots');
      if (!slots) return;
      state.lineupMove?.cancel?.(); state.lineupMove = null;
      slots.inert = !on;
      if (getReducedMotion()?.matches || !slots.animate) { if (!on) slots.replaceChildren(); return; }
      // The board stands both teams on the ice, so each skates from its own goal.
      if (slots.querySelector('.board-token')) {
        const moves = [...slots.children].map(ubu => {
          const out = { transform: `translateX(${Number(ubu.dataset.side ?? state.setupSide) ? '' : '-'}45cqw)`, opacity: 0 }, home = { transform: 'none', opacity: 1 };
          return ubu.animate(on ? [out, home] : [home, out], { duration: on ? 480 : 260, delay: on ? 240 : 0, easing: on ? 'cubic-bezier(.2, .8, .2, 1)' : 'ease-in', fill: 'both' });
        });
        const group = state.lineupMove = { cancel: () => moves.forEach(move => move.cancel()) };
        Promise.allSettled(moves.map(move => move.finished)).then(() => {
          if (state.lineupMove !== group) return;
          if (!on) slots.replaceChildren();
          group.cancel(); state.lineupMove = null;
        });
        return;
      }
      const off = { translate: state.setupSide ? '45cqw 0' : '-45cqw 0', opacity: 0 }, at = { translate: '0 0', opacity: 1 };
      const move = state.lineupMove = slots.animate(on ? [off, at] : [at, off], { duration: on ? 480 : 260, delay: on ? 240 : 0, easing: on ? 'cubic-bezier(.2, .8, .2, 1)' : 'ease-in', fill: 'both' });
      move.onfinish = () => {
        if (state.lineupMove !== move) return;
        if (!on) slots.replaceChildren();
        move.cancel(); state.lineupMove = null;
      };
    }

    function resetSetupSlots() {
      if (sheetOpen()) return;
      state.lineupMove?.cancel?.(); state.lineupMove = null;
      const slots = $('roster-slots');
      if (slots) slots.inert = false;
    }

    function setupStep(step) {
      const sheet = $('roster-dialog'), slotsEl = $('roster-slots');
      if (!sheet) return;
      const hadLineup = (slotsEl?.childElementCount || 0) > 0;
      const ububallMatch = getMatch();
      sheet.dataset.step = step; sheet.dataset.for = state.setupFor;
      const hotseat = state.setupFor === 'cpu' && state.setupKind === 'hotseat', sideName = state.setupSide ? 'Amethyst' : 'Saffron';
      const names = state.setupNames || ['Saffron', 'Amethyst'];
      sheet.dataset.kind = hotseat ? 'hotseat' : 'cpu';
      if (state.setupFor === 'cpu') fn('renderBoard')();
      // The team being chosen stands on its own half; the panel covers the other.
      sheet.dataset.side = state.setupSide ? '1' : '0';
      if (slotsEl) slotsEl.dataset.side = sheet.dataset.side;
      const nextBtn = $('sheet-next');
      if (nextBtn) {
        nextBtn.textContent = state.setupFor === 'rules' ? 'Apply rules' : 'Choose team';
        nextBtn.classList.toggle('primary', state.setupFor !== 'cpu');
      }
      const shortcut = step === 'mode' && state.setupFor === 'cpu';
      const startBtn = $('sheet-start');
      if (startBtn) startBtn.hidden = !shortcut;
      const lobbyPanel = $('lobby-panel');
      if (lobbyPanel) lobbyPanel.hidden = state.setupFor !== 'lobby';
      const titleEl = $('team-title');
      if (titleEl) titleEl.textContent = state.setupFor === 'pick' ? 'My teams' : state.setupFor === 'lobby' ? `Online · ${sideName}` : hotseat ? `${names[state.setupSide ? 1 : 0]}'s team` : 'Your team';
      const backBtn = $('team-back');
      if (backBtn) backBtn.hidden = state.setupFor === 'pick' || (state.setupFor === 'lobby' && !state.lobbyView?.state?.canChangeRules);
      if (backBtn?.lastChild?.nodeType === 3) backBtn.lastChild.nodeValue = state.setupFor === 'cpu' ? 'Back' : 'Mode';
      if (step === 'team') {
        const tmEl = $('team-mode');
        if (tmEl) tmEl.textContent = state.setupFor === 'lobby' ? ububallMatch.modeName(state.lobbyView.state.mode) : ububallMatch.rulesName(fn('chosenRules')() ?? getRules().builtIn('standard'));
        if (!fn('fixedTeam')()) { void fn('loadCollection')(); void fn('loadTeams')(); }
        fn('rosterSlots')();
      } else {
        if (state.setupFor === 'cpu') fn('rosterSlots')();
        else if (!sheetOpen()) slotsEl?.replaceChildren?.();
      }
      const startMatchEl = $('start-match');
      if (startMatchEl && (state.setupFor !== 'pick' || fn('fixedTeam')())) {
        startMatchEl.textContent = state.setupFor === 'cpu' ? 'Done' : state.setupFor === 'pick' ? 'Use team' : state.lobbyView?.ready ? 'Change team' : 'Ready to play';
      }
      if (sheetOpen()) {
        setShot(step === 'team' ? 'team' : 'rules');
        const wantsLineup = step === 'team' || state.setupFor === 'cpu';
        if (!hadLineup && wantsLineup && (slotsEl?.childElementCount || 0) > 0) skateLineup(true);
        else if (hadLineup && !wantsLineup) skateLineup(false);
      }
    }

    function openSheet() {
      const sheet = $('roster-dialog');
      if (!sheet) return;
      state.handoffToMatch = false;
      if (sheetOpen()) return;
      if (!isSetupShot()) {
        state.returnShot = state.setupFor === 'lobby' ? homeShot : state.shot;
        state.returnPortrait = state.setupFor === 'lobby' ? false : Boolean(state.fieldView?.portrait);
        // The whole local setup board is one stop between Home and a match.
        const h = getHistory();
        if (state.shot === 'home' && (state.setupFor === 'cpu' || state.setupFor === 'pick') && !state.roomView && !state.tourStop && h && !h.state?.setup) {
          h.pushState({ ...h.state, setup: state.setupFor === 'pick' ? 'pick' : sheet.dataset.step }, '');
        }
      }
      for (const id of ['pause-menu', 'match-help', 'stats-dialog', 'match-summary', 'replays-dialog', 'online-dialog']) {
        if ($(id)?.open) $(id).close();
      }
      const drawer = getStatDrawer();
      if (drawer?.matches?.(':popover-open')) drawer.hidePopover();
      closeFoulInfo();
      sheet.classList.add('open');
      setShot(sheet.dataset.step === 'team' ? 'team' : 'rules');
      fn('castTo')(true);
      const rs = getRinkStage();
      if ($('roster-slots')?.childElementCount) {
        if (rs?.classList?.contains?.('collection-shrinking')) {
          const prevDeferred = state.afterCollectionShrink;
          state.afterCollectionShrink = () => {
            prevDeferred?.();
            if (sheetOpen() && $('roster-slots')?.childElementCount) skateLineup(true);
          };
        } else {
          skateLineup(true);
        }
      }
    }

    function closeSheet() {
      const sheet = $('roster-dialog');
      if (!sheet) return;
      if (!sheetOpen()) { state.handoffToMatch = false; return; }
      if ($('custom-sheet')?.open) $('custom-sheet').close();
      for (const id of ['board-menu', 'board-control']) if ($(id)?.matches(':popover-open')) $(id).hidePopover();
      if ($('team-choices')?.matches?.(':popover-open')) $('team-choices').hidePopover();
      if ($('team-menu')?.matches?.(':popover-open')) $('team-menu').hidePopover();
      sheet.classList.remove('open');
      if (!state.handoffToMatch) {
        leaveSetupShot(false);
        const h = getHistory();
        if (h?.state?.setup) h.back();
      }
    }

    function cancelSheet() {
      if (!sheetOpen()) return;
      if ($('roster-dialog')?.dataset?.step === 'team' && state.setupFor !== 'lobby' && state.setupFor !== 'pick') setupStep('mode');
      else void fn('allowDiscard')().then(ok => { if (ok) closeSheet(); });
    }

    function leaveSetupShot(toMatch = false) {
      state.handoffToMatch = false;
      if (!isSetupShot()) return;
      const rw = getRinkWrap();
      if (toMatch) {
        state.lineupMove?.cancel?.(); state.lineupMove = null; $('roster-slots')?.replaceChildren?.();
        if (state.cast) {
          getCancelRaf()?.(state.cast.frame);
          fn('castHome')();
          state.cast = null;
        }
        if (state.fieldView) state.fieldView.castHidden = false;
        rw?.classList?.remove?.('cast-away');
        return;
      }
      const back = state.returnShot === 'replay' && !state.theater ? homeShot : state.returnShot;
      setShot(back, { keepPortrait: isMatchShot(back) });
      fn('castTo')(false);
      if ($('roster-slots')?.childElementCount) skateLineup(false);
    }

    wideScreen?.addEventListener?.('change', () => {
      if (!isSetupShot()) return;
      getScrollTo()?.(0, 0);
      fitSetupShot();
      state.layoutDirty = true;
      fn('draw')();
    });

    const addEvt = getAddEvt();
    addEvt?.('keydown', event => {
      const d = getDoc();
      if (event.key !== 'Escape' || !isSetupShot() || event.defaultPrevented || d?.querySelector?.('dialog:modal, :popover-open')) return;
      cancelSheet();
    });

    function closeLobby() {
      state.lobbyGeneration = (state.lobbyGeneration || 0) + 1;
      if (state.setupFor !== 'lobby') return;
      const toMatch = Boolean(state.online?.state?.game && state.online.state.phase !== 'lobby');
      if ($('roster-dialog')?.dataset?.for === 'lobby') {
        if (toMatch && isSetupShot()) state.handoffToMatch = true;
        closeSheet();
      }
      state.setupFor = 'cpu'; state.lobbyView = null;
      const scrollEl = $('roster-scroll'), lobbyPanel = $('lobby-panel'), dlg = $('roster-dialog');
      if (scrollEl) scrollEl.hidden = false;
      if (lobbyPanel) lobbyPanel.hidden = true;
      dlg?.removeAttribute?.('data-locked');
    }

    const fullscreenTarget = doc?.documentElement ?? null;
    const ownsFullscreen = () => Boolean(fullscreenTarget && getDoc()?.fullscreenElement === fullscreenTarget);

    function syncFullscreenButton() {
      const d = getDoc(), btn = getBtnFullscreen();
      if (!btn) return;
      const owned = Boolean(ownsFullscreen());
      const active = Boolean(d?.fullscreenElement) || Boolean(fullscreenDisplay?.matches);
      d?.body?.classList?.toggle?.('match-fullscreen', isMatchShot() && active);
      btn.hidden = !isMatchShot() || Boolean(state.inDiscord) || (!owned && (active || !d?.fullscreenEnabled));
      btn.disabled = Boolean(state.fullscreenRequest);
      const label = owned ? 'Exit fullscreen' : 'Enter fullscreen';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(owned));
    }

    function updateFullscreenUI() {
      syncFullscreenButton();
      fn('fitScorebug')();
      state.layoutDirty = true;
      fn('draw')();
    }

    async function exitOwnedFullscreen() {
      if (state.fullscreenRequest) state.fullscreenRequest.leaving = true;
      if (ownsFullscreen()) await getDoc()?.exitFullscreen?.().catch(() => {});
    }

    const btnFullscreenEl = getBtnFullscreen();
    if (btnFullscreenEl) {
      btnFullscreenEl.onclick = async () => {
        if (btnFullscreenEl.hidden || state.fullscreenRequest) return;
        if (ownsFullscreen()) {
          await exitOwnedFullscreen();
          return;
        }
        const request = { leaving: false };
        state.fullscreenRequest = request;
        btnFullscreenEl.disabled = true;
        try {
          await fullscreenTarget.requestFullscreen();
          if (request.leaving) await exitOwnedFullscreen();
        } catch {
        } finally {
          state.fullscreenRequest = null;
          updateFullscreenUI();
        }
      };
    }

    function setPortrait(value) {
      const next = Boolean(value);
      if (Boolean(state.fieldView?.portrait) === next) return;
      state.layoutDirty = true;
      if (state.fieldView) state.fieldView.portrait = next;
      getStadium()?.classList?.toggle?.('portrait-mode', next);
      getWin()?.ubuAudio?.setOrientation?.(next);
      const rot = getBtnRotate();
      if (rot) {
        rot.setAttribute('aria-pressed', String(next));
        rot.title = next ? 'Switch to landscape orientation' : 'Switch to portrait orientation';
        rot.setAttribute('aria-label', next ? 'Switch to landscape orientation' : 'Switch to portrait orientation');
      }
      // Knob arrows show screen directions, so they redraw with the rink's new orientation.
      if (isMatchShot()) fn('sync')();
      fn('draw')();
    }

    function toggleRotate() {
      setPortrait(!state.fieldView?.portrait);
      try {
        const prefix = portraitScreen?.matches ? 'portrait:' : 'landscape:';
        getStorage()?.setItem?.('ububall-orientation', prefix + (state.fieldView?.portrait ? 'portrait' : 'landscape'));
      } catch {}
    }

    const btnRotateEl = getBtnRotate();
    if (btnRotateEl && !btnRotateEl.onclick) btnRotateEl.onclick = toggleRotate;
    doc?.addEventListener?.('fullscreenchange', updateFullscreenUI);
    fullscreenDisplay?.addEventListener?.('change', updateFullscreenUI);

    function fitOrientation() {
      if (!isMatchShot()) return;
      let want = Boolean(portraitScreen?.matches);
      try {
        const saved = getStorage()?.getItem?.('ububall-orientation') ?? null;
        const prefix = portraitScreen?.matches ? 'portrait:' : 'landscape:';
        if (saved === prefix + 'portrait') want = true;
        else if (saved === prefix + 'landscape') want = false;
      } catch {}
      setPortrait(want);
    }

    const matchInProgress = () => !state.demo && state.phase !== 'over' && Boolean(state.recording && !state.online?.active);

    function updateHome() {
      const active = state.online?.active || matchInProgress();
      const ububallMatch = getMatch();
      const playLbl = $('home-play-label');
      if (playLbl) playLbl.textContent = state.online?.active ? 'Online match' : active ? 'Resume match' : 'Quick play';
      const endMatchBtn = $('home-end-match');
      if (endMatchBtn) endMatchBtn.hidden = !active || Boolean(state.online?.spectating);
      const qSetup = $('quick-play-setup');
      if (qSetup) qSetup.hidden = Boolean(active);
      const { mode, level, team, rules } = state.lastCpuSetup || { mode: 'standard', level: 'easy' };
      // The home team panel wears the colour of the side last played against the CPU.
      const homeTeam = $('home-team');
      if (homeTeam) homeTeam.dataset.side = String(state.lastCpuSetup?.side ? 1 : 0);
      if (qSetup) {
        const levelLabel = level === 'ballistic' && !state.ballisticAvailable ? 'Choose CPU' : level[0].toUpperCase() + level.slice(1);
        const name = rules ? ububallMatch.rulesName(rules) : ububallMatch.modeName(mode);
        qSetup.textContent = [name, levelLabel,
          team ? 'Last team' : fn('signedIn')() ? 'Your team' : 'Guest team'].join(' · ');
        const compact = $('quick-play-compact');
        if (compact) {
          const size = ububallMatch.rosterLayout(rules).counts.join('v');
          const shortName = name.split(' · ')[0].replace('Standard ububall', 'Standard').replace('Custom rules', 'Custom');
          compact.textContent = [size, levelLabel, shortName].join(' · ');
        }
      }
      state.refreshLobby?.();
    }

    function enterMatch(next = 'match') {
      // Starting a match or a replay yourself while the tour waits at a stop (on a real screen) ends the tour.
      if (state.tourStop) state.leaveTour?.({ force: true });
      const l = getLoc(), h = getHistory(), UrlCtor = getURL() ?? URL;
      if (l?.pathname !== '/') return;
      if (state.demo) { fn('stopDemo')(); fn('newMatch')(true); }
      if (!h?.state?.match && h && UrlCtor) {
        const url = new UrlCtor(l.href || 'https://ububall.com/');
        if (state.online?.spectating) {
          const home = new UrlCtor(url);
          home.searchParams.delete('watch');
          h.replaceState(null, '', home);
        }
        if (h.state?.setup) h.replaceState({ match: true }, '', url);
        else h.pushState({ match: true }, '', url);
      }
      leaveSetupShot(true);
      if (state.lineupMove) { state.lineupMove.cancel(); state.lineupMove = null; }
      $('roster-slots')?.replaceChildren?.();
      if (state.cast) {
        getCancelRaf()?.(state.cast.frame);
        fn('castHome')();
        state.cast = null;
      }
      if (state.fieldView) state.fieldView.castHidden = false;
      getRinkWrap()?.classList?.remove?.('cast-away');
      setShot(next);
      if (next === 'match') fn('resumeCpuSpectate')?.();
    }

    function exitMatchMode() {
      fn('cancelAutoCpuTurn')?.();
      state.leaveTour?.();
      closeFirstTurnGuide();
      closeFoulInfo();
      fn('closeSummary')();
      fn('stopFanfare')();
      fn('gameAudio')()?.stopMotion?.();
      if (fn('isExporting')()) {
        fn('cancelExport')();
      }
      state.returnShot = homeShot;
      state.returnPortrait = false;
      closeSheet();
      for (const dialogId of ['match-help', 'pause-menu', 'replays-dialog', 'export-dialog', 'share-dialog']) {
        if ($(dialogId)?.open) $(dialogId).close();
      }
      const drawer = getStatDrawer();
      if (drawer?.matches?.(':popover-open')) drawer.hidePopover();
      fn('endReplay')();
      if (!matchInProgress()) (state.cpuClient?.releaseIdle || state.cpuClient?.dispose)?.call(state.cpuClient);
      if (getLoc()?.pathname !== '/') (state.demoClient?.releaseIdle || state.demoClient?.dispose)?.call(state.demoClient);
      if (!isHomeShot()) {
        if (state.lineupMove) { state.lineupMove.cancel(); state.lineupMove = null; }
        $('roster-slots')?.replaceChildren?.();
        if (state.cast) {
          getCancelRaf()?.(state.cast.frame);
          fn('castHome')();
          state.cast = null;
        }
        if (state.fieldView) state.fieldView.castHidden = false;
        getRinkWrap()?.classList?.remove?.('cast-away');
        setShot(homeShot);
        void exitOwnedFullscreen();
      }
      updateHome();
      state.online?.contextChanged?.();
      if (!matchInProgress() && getLoc()?.pathname === '/') fn('startDemo')();
    }

    function openPause() {
      const inReplay = Boolean(state.theater), live = Boolean(state.theater?.live);
      const cpuWatch = !inReplay && isCpuSpectateState(state), tournament = Boolean(state.tournamentMatch);
      const pm = $('pause-menu');
      if (!pm) return;
      // A tournament match (played or watched) leaves for its bracket.
      $('pause-title').textContent = live ? 'Live match' : inReplay ? 'Replay' : (state.online?.spectating || cpuWatch) ? 'Watching' : state.online?.active ? state.online.state.matchKind === 'online' ? 'Online match' : 'Friend match' : state.hotseat ? 'Hot-seat match' : 'CPU match';
      $('pause-resume').textContent = (live || state.online?.spectating || cpuWatch) ? 'Resume watching' : inReplay ? 'Resume replay' : state.online?.active || state.hotseat ? 'Resume match' : 'Resume CPU match';
      $('pause-end-match').hidden = inReplay || state.online?.spectating || !(state.online?.active || matchInProgress());
      $('pause-leave').textContent = (live || tournament) ? 'Back to bracket' : inReplay ? 'Exit replay' : state.inDiscord ? 'Back to lobby' : 'Back to home';
      $('pause-restart').disabled = Boolean($('new-match')?.disabled);
      $('pause-restart').hidden = Boolean(state.online?.active) || live || tournament;
      if (state.inDiscord) {
        pm.classList.add('has-activity-lobby');
        const pl = $('pause-lobby');
        if (pl) {
          pl.hidden = false;
          pl.append($('activity-play'));
        }
        state.online?.contextChanged?.();
      }
      if (!pm.open) pm.showModal();
    }

    const pauseMenuEl = $('pause-menu');
    pauseMenuEl?.addEventListener?.('close', () => {
      if (state.inDiscord && !pauseMenuEl.open) getDoc()?.querySelector?.('.play-home')?.prepend?.($('activity-play'));
      state.online?.contextChanged?.();
      fn('resumeCpuSpectate')?.();
    });

    function finishCpuMatch() {
      fn('saveRecording')();
      fn('clearActiveMatch')();
      fn('cancelPreplan')?.();
      state.cpuGeneration++;
      state.cpuClient?.cancel?.();
      state.draft = [...(state.roster || [])];
      state.phase = 'over';
      state.drag = null;
      closeFirstTurnGuide(); closeFoulInfo(); fn('endGoalReplay')(); fn('stopFanfare')(); fn('gameAudio')()?.stop?.();
    }

    async function leaveForHome(button, endMatch) {
      if (button.disabled) return;
      button.disabled = true;
      try {
        if (state.online?.active) {
          if (!await state.online.leave()) return;
        } else if (endMatch && matchInProgress()) {
          if (!await fn('confirmCpuEnd')()) return;
          finishCpuMatch();
        }
        exitMatchMode();
        const h = getHistory();
        if (h?.state?.match) h.back();
        if (!matchInProgress()) fn('startDemo')();
      } finally {
        button.disabled = false;
      }
    }

    portraitScreen?.addEventListener?.('change', () => {
      try { getStorage()?.removeItem?.('ububall-orientation'); } catch {}
      getGameUi()?.updateScale?.();
      fitOrientation();
      fn('draw')();
    });

    function leavePlayOverlays() {
      state.leaveTour?.();
      closeFirstTurnGuide();
      closeFoulInfo();
      fn('closeSummary')();
      fn('stopFanfare')();
      fn('gameAudio')()?.stopMotion?.();
      if (fn('isExporting')()) {
        fn('cancelExport')();
      }
      state.returnShot = homeShot;
      state.returnPortrait = false;
      state.handoffToMatch = false;
      closeSheet();
      for (const dialogId of ['match-help', 'pause-menu', 'replays-dialog', 'export-dialog', 'share-dialog', 'stats-dialog', 'online-dialog']) {
        if ($(dialogId)?.open) $(dialogId).close();
      }
      const drawer = getStatDrawer();
      if (drawer?.matches?.(':popover-open')) drawer.hidePopover();
      fn('endReplay')();
      fn('hideFinger')();
      $('field-banner')?.classList?.remove?.('show');
      if (!matchInProgress()) (state.cpuClient?.releaseIdle || state.cpuClient?.dispose)?.call(state.cpuClient);
      state.lineupMove?.cancel?.(); state.lineupMove = null;
      $('roster-slots')?.replaceChildren?.();
    }

    function screenTransition(nextScreen, applyDom, prevScreen) {
      if (!prevScreen || prevScreen === nextScreen) {
        applyDom();
        return;
      }
      const win = getWin(), CustomEventCtor = getCustomEvent();
      if (win?.dispatchEvent && CustomEventCtor) {
        win.dispatchEvent(new CustomEventCtor('ubu:before-screen', { detail: nextScreen }));
      }
      if (nextScreen !== 'play') {
        leavePlayOverlays();
        setShot(nextScreen, { beforeLayout: applyDom });
        void exitOwnedFullscreen();
        fn('castTo')(true);
        return;
      }
      setShot(homeShot, { beforeLayout: applyDom });
      const loc = getLoc();
      const openingRoster = Boolean(loc?.search && new URLSearchParams(loc.search).has('roster'));
      const rs = getRinkStage();
      if (openingRoster) return;
      if (rs?.classList?.contains?.('collection-shrinking')) {
        state.afterCollectionShrink = () => { if (isHomeShot()) fn('castTo')(false); };
      } else {
        fn('castTo')(false);
      }
    }

    const screenGuard = async nextScreen => {
      if (nextScreen === 'play') return true;
      if (sheetOpen() && !await fn('allowDiscard')()) return false;
      if (state.online?.active && !(await state.online.leave())) return false;
      return true;
    };

    const demoPaused = () => state.demoHeld || !isHomeShot() || getLoc()?.pathname !== '/' || Boolean(getDoc()?.hidden) || Boolean(state.foulInfo) || Boolean(getDoc()?.querySelector?.('dialog[open]'));

    const ctrl = {
      homeShot,
      isHomeShot,
      isMatchShot,
      isSetupShot,
      playableShot,
      localPlayBlocked,
      demoPaused,
      openFoulInfo,
      closeFoulInfo,
      foulInfoLines,
      updateFoulInfo,
      updateFirstTurnGuide,
      positionFirstTurnGuide,
      animateFirstTurnGuide,
      closeFirstTurnGuide,
      KNOB_SWEEP,
      KNOB_RANGE,
      screenDegrees,
      knobValue,
      knobEditable,
      setKnob,
      aimPower,
      boxPoint,
      screenPoint,
      point,
      fieldTarget,
      measureField,
      stagePoint,
      positionSpinControl: posSpinCtrl,
      stepCollectionLength,
      WIDE_STAGE_QUERY,
      compactPhoneStage,
      settleCameraPromise,
      clearCameraArtifacts,
      cancelActiveCamera,
      finishCameraMove,
      camera,
      setShot,
      endCanvasDrag,
      updateAimLoupe,
      updateReplaySkip,
      teamHint,
      setupStep,
      wideScreen,
      sheetOpen,
      fitSetupShot,
      skateLineup,
      resetSetupSlots,
      openSheet,
      closeSheet,
      cancelSheet,
      leaveSetupShot,
      closeLobby,
      fullscreenTarget,
      fullscreenDisplay,
      ownsFullscreen,
      syncFullscreenButton,
      updateFullscreenUI,
      exitOwnedFullscreen,
      setPortrait,
      toggleRotate,
      portraitScreen,
      fitOrientation,
      matchInProgress,
      updateHome,
      enterMatch,
      exitMatchMode,
      openPause,
      finishCpuMatch,
      leaveForHome,
      leavePlayOverlays,
      screenTransition,
      screenGuard,
      getShot: () => state.shot,
      getReturnShot: () => state.returnShot,
      getReturnPortrait: () => state.returnPortrait,
      getHandoffToMatch: () => state.handoffToMatch,
      getCameraMove: () => state.cameraMove,
      getSetupFor: () => state.setupFor,
      getOwnsFullscreen: () => ownsFullscreen()
    };

    return ctrl;
  }

  const api = {
    PRESENTATION_KEYS,
    matchPhysics,
    seatMirror,
    layoutOf,
    LOCAL_PLAYERS,
    cpuMatchPlayers,
    HOTSEAT_PLAYERS,
    hotseatPlayers,
    boardPlayers,
    planningOrder,
    isCpuSpectateState,
    teamLabel,
    setPlayers,
    ownsUbu,
    plannerIndices,
    playerIndices,
    visiblePlans,
    stripPresentation,
    onlineOrder,
    viewIndex,
    applySeatTransform,
    transformSimSeat,
    viewFouls,
    createMatchSession,
    wrapSessionState,
    resolveEquippedSuper,
    formatDrawerSuperStatus,
    restoreEntry,
    createBodyProjector,
    createPlaybackDriver,
    createMeterController,
    createPlanClockController,
    stepFrameEffects,
    createFrameLoop,
    createSummaryController,
    createCpuTurnPlanner,
    positionSpinControl,
    computeAimLoupeLayout,
    computeAimLoupeSample,
    computeTouchAimLift,
    applyTouchAimOffset,
    computeSecondFingerSpin,
    createBannerController,
    bindMatchShortcuts,
    bindSpinSlider,
    createDemoFingerController,
    createGoalReplayController,
    createMatchLifecycleController,
    createOnlineMatchController,
    createStageController
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallPlayback = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
