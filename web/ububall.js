'use strict';
(() => {
  const $ = id => document.getElementById(id), P = ububallPhysics;
  const inDiscord = Boolean(window.ubuActivity);
  // The live match's field view, set up here before the session exists and then its starting fieldView
  // (a replay swaps in its own).
  const liveField = {};
  liveField.canvas = $('rink');
  liveField.ctx = null;
  const dirtyMeters = new Set();
  // Guests field temporary ubus they cannot keep; the CPU gets a fresh squad each match.
  const starterEntries = (prefix, label, count = 3) => {
    const dnas = [];
    while (dnas.length < count) dnas.push(...rarity.starterTeam(ubu));
    return dnas.slice(0, count).map((dna, i) => ({ model: ubu.decode(ubu.fromCode(dna)), dna, label, key: prefix + '-' + i }));
  };
  // This device keeps its guest ubus until the player asks for new ones.
  const guestKey = 'ububall-guest-ubus';
  const newGuestPool = () => starterEntries('guest', 'Guest ubu', 8);
  function saveGuestPool(pool) {
    try { localStorage.setItem(guestKey, JSON.stringify(pool.map(entry => entry.dna))); } catch {}
    return pool;
  }
  function loadGuestPool() {
    try {
      const saved = JSON.parse(localStorage.getItem(guestKey));
      if (saved?.length === 8) return saved.map((dna, i) => ({ model: ubu.decode(ubu.fromCode(dna)), dna, label: 'Guest ubu', key: 'guest-' + i }));
    } catch {}
    return saveGuestPool(newGuestPool());
  }
  let guestPool = loadGuestPool(), guestTeam = guestPool.slice(0, 3);
  // New guest ubus shown on the team screen, kept once that team is used.
  let nextGuestPool = null;
  // A guest's hot-seat friend fields their own three.
  const amethystPool = starterEntries('guest2', 'Guest ubu', 8);
  function fitRoster(team, count) {
    const out = [];
    let fillers = null;
    for (let i = 0; i < count; i++) {
      const entry = team?.[i];
      if (entry?.model) { out.push(entry); continue; }
      fillers ||= starterEntries('filler', 'Temporary ubu', count);
      out.push({ ...fillers[i], key: `filler-${i}`, temporary: true });
    }
    return out;
  }
  const cpuStarters = starterEntries('cpu', 'CPU ubu');
  let rosterSlot = 0;
  // Skater i's do-nothing plan (see ububallMatch.idlePlan); skaters from leftCountOfView() on are Amethyst's.
  const idlePlan = i => ububallMatch.idlePlan(i >= leftCountOfView() ? 1 : 0);
  liveField.bodies = P.kickoff();
  liveField.portrait = false;
  liveField.mode = 'standard'; liveField.rules = ububallRules.builtIn('standard');
  liveField.anonymous = false;
  let restoredMatch = false;
  // The screen the page opens on.
  const startShot = /^\/(arcade|mint|collection)$/.exec(location.pathname)?.[1] || (inDiscord ? 'lobby' : 'home');
  if (document.body?.dataset) document.body.dataset.shot = startShot;
  liveField.field = null;
  const clockNow = () => state.videoClock ?? state.activePlayback?.clock ?? performance.now();
  const cpuClient = createCPUClient();
  const VALID_CPU_LEVELS = ['easy', 'medium', 'hard', 'insane', 'god', 'ballistic'];
  // Counts demo games, so a demo turn still planning for an earlier game is dropped.
  let demoGame = 0, demoAimed = 0;
  let demoTeams, demoTransition, demoRink = null, previewBodies;
  const demoFrames = [];
  const demoClient = createCPUClient(), DEMO_STOP = Symbol('demo stopped');
  let soundVolume = 80, interfaceVolume = 50;
  let musicVolume = 80;
  let muted = false;
  let audioMode = 'stereo';
  try {
    muted = localStorage.getItem('ububall-muted') === 'on';
    const legacySound = localStorage.getItem('ububall-sound');
    const savedUI = localStorage.getItem('ububall-interface-volume');
    if (savedUI !== null) interfaceVolume = Math.min(100, Math.max(0, Number(savedUI) || 0));
    else if (legacySound === 'off' || localStorage.getItem('ububall-sound-volume') === '0') interfaceVolume = 0;
    const savedSound = localStorage.getItem('ububall-sound-volume');
    const savedMusic = localStorage.getItem('ububall-music-volume');
    const savedMode = localStorage.getItem('ububall-audio-mode');
    if (savedSound !== null) soundVolume = Math.max(0, Math.min(100, Number(savedSound) || 0));
    else if (legacySound === 'off') soundVolume = 0;
    if (savedMusic !== null) musicVolume = Math.max(0, Math.min(100, Number(savedMusic) || 0));
    else if (legacySound === 'off') musicVolume = 0;
    if (savedMode === 'mono' || savedMode === 'stereo') audioMode = savedMode;
  } catch {}
  const bench = typeof window !== 'undefined' && (window.__ubuBench || /[?&]bench(?:=|&|$)/i.test(location.search || ''))
    ? (window.__ubuBench ||= { flags: {}, rec: null }) : null;
  const gameAudio = () => bench?.flags.noAudio ? null : (state.videoAudio || state.activePlayback?.audio || (state.demo ? null : window.ubuAudio));
  // What the match's rules play like: no supers (Classic), a planning clock (Blitz), timed turns (Pulse).
  const classicMode = () => !ububallMatch.supersOn(state.fieldView.rules);
  const blitzMode = () => ububallMatch.planningMilliseconds(state.fieldView.rules) !== null;
  const pulseMode = () => ububallMatch.timedTurns(state.fieldView.rules);
  // Whether a saved setting has this value (false when storage is unavailable).
  const storedIs = (key, value) => { try { return localStorage.getItem(key) === value; } catch { return false; } };
  const firstTurnKey = 'ububall-first-turn-guide';
  let superHintSeen = false, superHintFor = null;
  try { superHintSeen = localStorage.getItem('ububall-super-hint') === 'seen'; } catch {}
  // Touch aiming aid on phone screens (Drag arrow scheme): 'offset' (Above finger, default), 'magnifier', or 'off'.
  const TOUCH_AIM_MODES = ['offset', 'magnifier', 'off'];
  const TOUCH_AIM_LABELS = { offset: 'Above finger', magnifier: 'Magnifier', off: 'Off' };
  function readTouchAim() {
    try {
      const savedTouchAim = localStorage.getItem('ububall-touch-aim');
      if (TOUCH_AIM_MODES.includes(savedTouchAim)) return savedTouchAim;
      if (localStorage.getItem('ububall-aim-magnifier') === 'on') return 'magnifier';
    } catch {}
    return 'offset';
  }
  // Named choices stay segmented. Binary settings use a sliding switch.
  function setSettingPill(el, value) {
    if (!el) return;
    const segs = el.querySelectorAll('.setting-seg');
    if (segs.length) {
      // This is one cycling button. Only its current value belongs in its accessible name.
      for (const seg of segs) {
        const active = seg.dataset.value === value;
        seg.classList.toggle('active', active);
        seg.setAttribute('aria-hidden', String(!active));
      }
      return;
    }
    const badge = el.querySelector('.setting-value');
    if (badge) badge.textContent = value;
  }
  function clickedSettingValue(e) {
    return e?.target?.closest?.('.setting-seg')?.dataset.value || null;
  }
  // Tabletop: the controls face the planner, turned by this many degrees, so screen directions turn with them.
  const uiTurn = () => document.body.classList.contains('tabletop') ? Number(document.body.dataset.tabletopTurn) || 0 : 0;
  function showSetting(id, on) {
    $(id).setAttribute('aria-checked', String(Boolean(on)));
  }
  const stadium = document.querySelector('.stadium');
  const stageArea = document.querySelector('.stadium-stage-area');
  const spinLayer = document.createElement('div'); spinLayer.className = 'spin-layer';
  stageArea.append(spinLayer); spinLayer.append($('field-spin'));
  new ResizeObserver(() => { fitHud(); applyTabletop(); }).observe(stadium);
  const knobRow = stadium.querySelector('.knob-row');
  const rinkStage = document.querySelector('.rink-stage');
  const rinkWrap = document.querySelector('.rink-wrap');
  if (startShot !== 'home' && startShot !== 'lobby') { liveField.castHidden = true; rinkWrap.classList.add('cast-away'); }
  liveField.badgeCanvas = document.createElement('canvas'); liveField.badgeCanvas.className = 'field-badges';
  liveField.badgeCanvas.setAttribute('aria-hidden', 'true'); rinkWrap.append(liveField.badgeCanvas);
  liveField.badgeCtx = liveField.badgeCanvas.getContext('2d');
  const radians = value => value * Math.PI / 180;
  const normalStats = () => ({
    impulse: 127, traction: 127, spin: 127, curve: 127,
    size: 127, mass: 127, bounciness: 127, grip: 127,
    power: 127, reach: 127, strength: 127, stability: 127,
    efficiency: 127, synergy: 127, chemistry: 127
  });
  liveField.entries = [...guestTeam, ...cpuStarters];
  // A goal's tab names the call and its scorer (an own goal names no one).
  let ownGoalHintSeen = storedIs('ububall-own-replay', 'seen');
  function clearReplayCue() {
    const key = $('match-stats');
    if (!key.classList.contains('replay-cue')) return;
    key.classList.remove('replay-cue');
    key.ariaLabel = 'Match stats';
  }
  function goalTab(team, label, scorer) {
    if (label === 'OWN GOAL' && !ownGoalHintSeen && state.phase === 'goal' &&
        !state.demo && !state.touring && !state.theater && !isCpuSpectate()) {
      ownGoalHintSeen = true;
      $('match-stats').classList.add('replay-cue');
      $('match-stats').ariaLabel = 'Match stats · Watch the own goal';
      setTimeout(clearReplayCue, 6500);
      try { localStorage.setItem('ububall-own-replay', 'seen'); } catch {}
    }
    const call = label.replace(/!$/, '').toLowerCase();
    bugTab(scorer ? `${call} · ${scorer}` : call, { team, colour: true });
  }
  // Scores as the scorebug last showed them, to pop a goal and call match point once.
  const shownScores = [0, 0];
  // The status line's wording for each goal call.
  const {
    GOAL_WORDS, callText, MATERIAL_STYLES: materialStyles, GOAL_CALL_SECONDS, GUARD_SHIELD,
    createMaterialEmitters, createEffectsState, setMeterFill, mountSkaterSprites,
    impulseGeometry: calcImpulseGeometry, createRinkPresenter, startPresentedTurn
  } = ububallPresentation;
  const {
    PRESENTATION_KEYS, stripPresentation, onlineOrder, viewIndex, applySeatTransform,
    transformSimSeat, viewFouls: projectFouls, createMatchSession, resolveEquippedSuper: calcEquippedSuper,
    formatDrawerSuperStatus, restoreEntry: decodeSavedEntry, createBodyProjector, createPlaybackDriver,
    createMeterController, createPlanClockController, createFrameLoop,
    createCpuTurnPlanner, createBannerController, bindMatchShortcuts, bindDragMovement, bindSpinSlider, createDemoFingerController,
    createGoalReplayController, createMatchLifecycleController, createOnlineMatchController,
    createStageController, ownsUbu: ownsUbuOf, plannerIndices: plannerIndicesOf, visiblePlans: visiblePlansOf
  } = ububallPlayback;
  const {
    anonymousName: formatAnonymousName, createReplayTheater
  } = ububallTheater;
  const matchLayout = () => ububallMatch.rosterLayout(state.fieldView.rules);
  // How many ubus the shown left team has (a replay or online seat 1 shows its own side on the left).
  const leftCountOfView = () => {
    const L = matchLayout();
    if (state.theater) return state.theater.seat ? L.counts[1] : L.counts[0];
    return L.counts[0];
  };
  // The planner's ubus (see setPlayers in ububall-playback.js) take this device's input.
  const ownsUbu = i => ownsUbuOf(state, i);
  const plannerIndices = () => plannerIndicesOf(state);
  const plannerTeam = () => state.players.find(p => p.id === state.planner)?.team ?? 0;
  const isCpuSpectate = () => ububallPlayback.isCpuSpectateState(state);
  // A replay or a spectated match has no planner; its left team's cards keep their full layout.
  const plansHere = i => state.theater || state.online?.spectating || isCpuSpectate() ? i < leftCountOfView() : ownsUbu(i);
  const keepSelectionOwn = () => { if (!ownsUbu(state.selected)) state.selected = plannerIndices()[0] ?? 0; };
  const anonymousName = i => formatAnonymousName(ububallReplay, i, leftCountOfView());
  const viewFouls = (f, seat, layout) => projectFouls(ububallMatch, f, seat, layout);
  const resolveEquippedSuper = (entry, slotIndex = 0) => calcEquippedSuper(P, entry, slotIndex);
  const restoreEntry = saved => decodeSavedEntry(P, ubu, saved, resolveEquippedSuper);
  let changedSlot = -1, rulesGameNumber = 0;
  const quickPlayKey = 'ububall-last-cpu-setup';
  function readLastCpuSetup() {
    try {
      const saved = JSON.parse(localStorage.getItem(quickPlayKey));
      if (saved && VALID_CPU_LEVELS.includes(saved.level) && ububallMatch.MODES.includes(saved.mode) &&
          Array.isArray(saved.team) && saved.team.length >= 1 && saved.team.length <= 8 &&
          saved.team.every(entry => entry && typeof entry.key === 'string')) {
        saved.rules = saved.rules ? ububallRules.resolve(saved.rules) : null;
        saved.side = saved.side === 1 ? 1 : 0;
        if (typeof saved.brawn !== 'string' || !Object.hasOwn(ububallTournament.BRAWN, saved.brawn)) delete saved.brawn;
        const expectedCount = saved.rules ? ububallMatch.rosterLayout(saved.rules).counts[saved.side] : 3;
        if (saved.team.length === expectedCount) return saved;
      }
    } catch {}
    return null;
  }
  // The last hot-seat lineups and names on this device. Owned ubus are kept by serial and come back only while
  // the signed-in collection still holds them; guest and random ubus keep their DNA, as the last CPU setup does.
  const hotseatKey = 'ububall-last-hotseat';
  const savedEntry = entry => ({ key: entry.key, dna: !isOwnedEntry(entry) ? entry.dna : undefined, ...ubuEditions.visual(entry.model), label: entry.label,
    equippedSuper: entry.equippedSuper ? { id: entry.equippedSuper.id } : null });
  function readLastHotseat() {
    try {
      const saved = JSON.parse(localStorage.getItem(hotseatKey));
      if (saved && Array.isArray(saved.teams) && saved.teams.length === 2 && saved.teams.every(Array.isArray) && Array.isArray(saved.names)) return saved;
    } catch {}
    return null;
  }
  function restoredEntry(saved) {
    try {
      if (saved?.dna) return restoreEntry(saved);
      return signedIn() && saved?.key ? restoreTeam([{ serial: saved.key, super: saved.equippedSuper?.id ?? null }]).team[0] : null;
    } catch { return null; }
  }
  // A player's name: up to 20 characters, never You or CPU (which name other kinds of player); blank is the side's colour.
  const playerName = (name, side) => {
    const text = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
    return text && !/^(you|cpu)$/i.test(text) ? text : side ? 'Amethyst' : 'Saffron';
  };
  // Hot-seat setup starts from the last hot-seat lineups and names, where they are still available.
  function loadHotseatSetup() {
    const saved = readLastHotseat();
    state.setupNames = [playerName(saved?.names?.[0], 0), playerName(saved?.names?.[1], 1)];
    state.setupTeamIndex = [-1, -1];
    if (!saved) return;
    const saffron = saved.teams[0].map(restoredEntry);
    if (saffron.length && saffron.every(Boolean)) state.draft = saffron;
    const taken = new Set(state.draft.map(entry => entry?.key));
    const amethyst = saved.teams[1].map(restoredEntry).map(entry => entry && !taken.has(entry.key) ? entry : null);
    if (amethyst.some(Boolean)) state.setupDrafts[1] = amethyst;
  }
  // The rules a CPU setup plays: its custom rules, or its mode's built-in ones.
  const setupRules = setup => setup?.rules ?? ububallRules.builtIn(setup?.mode ?? 'standard');
  const state = createMatchSession({
    $, P, ubu, ububallMatch, ububallReplay, gameUi, bench, VALID_CPU_LEVELS, ubuRender, ubuList,
    guestTeam, demoClient, starterEntries, idlePlan, normalStats, classicMode,
    setMeterFill, goalTab, callText, resolveEquippedSuper, restoreEntry, viewFouls, anonymousName,
    dirtyMeters,
    localMatchContext() {
      const levels = new Set(state.players.filter(p => p.kind === 'cpu' && state.control.includes(p.id)).map(p => p.level || state.cpuLevel));
      const cpu = CPU_LEVELS.filter(l => levels.has(l.value)).map(l => l.label).join(' / ');
      return { cpu, retry: state.retry };
    },
    shownScores,
    fieldView: liveField,
    shot: startShot,
    returnShot: inDiscord ? 'lobby' : 'home',
    pullBehind: storedIs('ububall-aim-style', 'pull'),
    firstTurnSeen: storedIs(firstTurnKey, 'seen'),
    playedMatch: storedIs('ububall-played-match', 'yes'),
    spinSlider: storedIs('ububall-spin-slider', 'on'),
    touchAim: readTouchAim(),
    cpuMatchSeed: (Math.random() * 0x100000000) >>> 0,
    lastCpuSetup: readLastCpuSetup(),
    // The side the player takes against the CPU (0 Saffron, 1 Amethyst), and the one being set up.
    get playSide() { return this.lastCpuSetup?.side ?? 0; },
    setupSide: 0,
    // New match against the CPU or a friend on this device (hot-seat), and in hot-seat each side's team so far.
    setupKind: 'cpu',
    setupDrafts: [null, null],
    // Hot-seat: each side's player name and selected saved team while setting up, and the names in play.
    setupNames: ['Saffron', 'Amethyst'],
    // A saved team's ubus past the You slots, and the slots' own ubus a shorter team didn't fill, for each side.
    setupBench: [[], []],
    setupFillers: [new Set(), new Set()],
    setupTeamIndex: [-1, -1],
    hotseatNames: null,
    roster: guestTeam,
    draft: [...guestTeam],
    otherTeam: cpuStarters,
    simBodies: P.kickoff(),
    plans: liveField.bodies.slice(0, 6).map(b => ububallMatch.idlePlan(b.team)),
    stats: [...guestTeam, ...cpuStarters].map(p => ({ ...(p.model.stats || normalStats()) })),
    play: ububallMatch.newPlay(),
    tally: ububallMatch.newTally(),
    // Goal camping and corner stalling warnings and cards, as this view sees them (see ububallMatch.FOULS).
    fouls: ububallMatch.newFouls(),
    rinkWrap,
    cpuClient,
    inDiscord,
    DEMO_STOP,
    stageArea,
    stadium,
    rinkStage,
    firstTurnKey,
    CARD_TEXT: 'no meter, back to spawn, out for a turn',
    get ballisticAvailable() { return state.lastCpuSetup?.level === 'ballistic' && hasBallisticWeights(setupRules(state.lastCpuSetup)); },
  });
  const hud = ububallHud.create({ $, state }), { fit: fitHud, showMode, tab: bugTab } = hud;
  ububallPlayback.setPlayers(state, ububallPlayback.LOCAL_PLAYERS, 3, 6);
  setSettingPill($('setting-aim'), state.pullBehind ? 'pull' : 'drag');
  $('setting-aim').onclick = e => {
    const picked = clickedSettingValue(e);
    state.pullBehind = picked ? picked === 'pull' : !state.pullBehind;
    try { localStorage.setItem('ububall-aim-style', state.pullBehind ? 'pull' : 'drag'); } catch {}
    setSettingPill($('setting-aim'), state.pullBehind ? 'pull' : 'drag');
    updateFirstTurnGuide();
    updateAimLoupe();
  };
  const projector = createBodyProjector({
    P,
    state,
    anonymousName: i => anonymousName(i),
    isClassicMode: () => classicMode(),
    resolveEquippedSuper: (entry, i) => resolveEquippedSuper(entry, i),
    getShownSim: () => shownSim(),
    getShownSeat: () => shownSeat()
  });
  const { projectBody, viewBodies, toViewBody, syncViewBodies, syncTickBodies, capturePose, clearPose, syncInterpolatedBodies } = projector;
  state.fieldEffects = createEffectsState([], materialStyles);
  const reducedMotion = ububallArcade.motion;
  state.reducedMotion = reducedMotion;
  let themeColors = null;
  const fieldPhysics = () => ububallMatch.physics(P, state.fieldView.rules);
  const impulseGeometry = (body, plan) => calcImpulseGeometry(fieldPhysics(), body, plan);
  const presenter = createRinkPresenter({
    P,
    ububallMatch,
    ububallReplay,
    state,
    // In the tour your scripted teammates' plans show too (a pass you have to meet), though only yours take input.
    getPhase: () => state.activePlayback?.exporting ? 'replay' : state.cast || previewBodies || state.demoHeld ? 'cast' : state.phase,
    getView: () => previewBodies && !state.activePlayback?.exporting ? { ...state.fieldView, bodies: previewBodies } : state.fieldView,
    getPlans: () => state.phase === 'reveal' && state.reveal ? state.reveal.plans
      : state.touring ? (state.plans || []).map((p, i) => ['you', 'tour-team'].includes(state.control?.[i]) ? p : undefined)
      : visiblePlansOf(state),
    getTeamPlans: () => state.teamPlans,
    guideShown: (key, g) => guideShown(key, g),
    getPredictionTickLimit: () => {
      const rules = state.fieldView.rules, cap = rules.settings.victory.time;
      return cap == null || state.matchOvertime ? undefined : Math.max(0, cap - state.matchTicks);
    },
    isReducedMotion: () => reducedMotion.matches,
    clockNow: () => clockNow(),
    gameAudio: () => gameAudio(),
    uiScale: () => gameUi.scale(),
    anonymousName: i => anonymousName(i),
    contactMeter: (a, b, speed, passerSlot) => contactMeter(a, b, speed, passerSlot),
    onAssetLoad: () => { if (state.skaters.length) draw(); }
  });
  state.presenter = presenter;
  const {
    rinkLogo, clearEffects, updateEffects, emitSkaterEffects,
    ballOnFire, quench, lightNet, burst, steamRing,
    loopFanfare, stopFanfare, celebrate, popup, updatePopups,
    isCreasing, stalling, delaying, cornerTeams, foulsShowing, cornerWarningY, warningAt,
    trailPositions, clearDiscontinuousTrails, recordTrails,
    dirtyPrediction, badgePoint, rounded, line, circle,
    drawImpulse, drawSuperBadge, drawGuides, drawRinkSurface,
    handleCollision, handleWall, handleSuper, handleShockwave, handleLaunch, impact
  } = presenter;
  function getThemeColors() {
    themeColors = presenter.getThemeColors();
    return themeColors;
  }
  getThemeColors();
  const cpuTurnPlanner = createCpuTurnPlanner({ state });
  const { creditSave, contactMeter, flushMeters } = createMeterController({ state });
  const {
    impactFor, applyTickEvents, stepPostGoalFrame, runPlaybackTicks, advancePostGoal, stepOnlineTurn
  } = createPlaybackDriver({
    ububallMatch,
    clockNow: () => clockNow(),
    impact: (ms, shake) => impact(ms, shake),
    creditSave: (body, own, iron) => creditSave(body, own, iron),
    popup,
    getBallView: () => ububallMatch.ballOf(state.fieldView.bodies),
    traceGuide: (sim, g) => traceGuide(sim, g),
    recordTrails: () => recordTrails()
  });
  const goalReplayCtrl = createGoalReplayController({ state });
  const {
    replayEvents, replayHitStop, currentReplay, activeOnlineSim, shownSim, shownSeat,
    replayView, syncReplay, syncReplayTick, replayFx,
    restartGoalReplay, nextReplaySegment, startGoalReplay, advanceGoalReplay, endGoalReplay
  } = goalReplayCtrl;
  state.replayFx = replayFx;
  const matchLifecycle = createMatchLifecycleController({ state });
  const {
    recordSegment, saveEvent, noteEvents, libraryEntry, saveRecording, noteTurn,
    makeGuide, beginGuide, traceGuide, guideShown,
    clearActiveMatch, saveActiveMatch, kickoff, restoreActiveMatch, newMatch, finishTurn, onGuestTeam
  } = matchLifecycle;
  const {
    networkMoves, playOnlineReplay, onlineNames, updateRematch,
    recordOnline, recordOnlineTurn, finishOnlineRecording,
    callbacks: onlineCallbacks
  } = createOnlineMatchController({ state });
  const ubuCount = n => `${n} ubu${n === 1 ? '' : 's'}`;
  // Each side by its scoreboard name (You, CPU, an opponent's or a demo team's), so every view reads
  // right; "You" takes the plural verb.
  const sideName = team => $(team ? 'opponent-label' : 'home-label').textContent;
  const sideHas = team => sideName(team) + (sideName(team) === 'You' ? ' have' : ' has');
  const sideWins = (team, end = '!') => sideName(team) === 'You' ? 'You win!' : `${sideName(team)} wins${end}`;
  const sideScores = team => sideName(team) === 'You' ? 'You score!' : `${sideName(team)} scores.`;
  // The scoreboard names each side by who plays it: You, CPU, or the player's name.
  function showTeamLabels() {
    const heading = name => name === 'You' ? 'Your team' : name === 'CPU' ? 'CPU team' : `${name}'s team`;
    [['home-label', 'home-heading', '.home-column'], ['opponent-label', 'opponent-heading', '.away-column']].forEach(([label, head, column], team) => {
      const name = ububallPlayback.teamLabel(state, team);
      $(label).textContent = name;
      $(head).textContent = heading(name);
      document.querySelector(column)?.setAttribute('aria-label', heading(name));
    });
  }
  const CARD_TEXT = 'no meter, back to spawn, out for a turn';
  const { startPlanClock, localPlayBlocked, updateLocalPlanClock, updateClock, drainClock } = createPlanClockController({ state });
  const stageCtrl = createStageController({ state });
  const {
    homeShot, isHomeShot, isMatchShot, isSetupShot, playableShot, demoPaused,
    openFoulInfo, closeFoulInfo, foulInfoLines, updateFoulInfo,
    updateFirstTurnGuide, positionFirstTurnGuide, animateFirstTurnGuide, closeFirstTurnGuide,
    KNOB_SWEEP, KNOB_RANGE, screenDegrees, knobValue, knobEditable, setKnob,
    aimPower, boxPoint, screenPoint, point, fieldTarget, measureField, stagePoint,
    positionSpinControl, WIDE_STAGE_QUERY, compactPhoneStage,
    settleCameraPromise, cancelActiveCamera, finishCameraMove,
    camera, setShot, endCanvasDrag, updateAimLoupe, updateReplaySkip, setupStep, wideScreen,
    sheetOpen, skateLineup, resetSetupSlots, openSheet, closeSheet,
    cancelSheet, leaveSetupShot, closeLobby, fullscreenTarget, fullscreenDisplay,
    ownsFullscreen, syncFullscreenButton, updateFullscreenUI, exitOwnedFullscreen,
    setPortrait, toggleRotate, portraitScreen, fitOrientation, matchInProgress,
    updateHome, enterMatch, exitMatchMode, openPause, closeScreens, finishCpuMatch,
    leaveForHome, leavePlayOverlays, screenTransition, screenGuard
  } = stageCtrl;
  bindMatchShortcuts({ state });
  // Calls out the cards and the centre-ice reset just given.
  function announceFouls() {
    for (const i of state.fouls.cards) popup(state.fieldView.bodies[i], 'Yellow card');
    for (const team of [0, 1]) {
      const carded = state.fouls.cards.filter(i => state.fieldView.bodies[i].team === team);
      if (carded.length === 1) bugTab(`Yellow card · ${state.fieldView.bodies[carded[0]].name || sideName(team)}`, { team });
      else if (carded.length) bugTab(`${carded.length} yellow cards · ${sideName(team)}`, { team });
    }
    for (const team of [0, 1]) if (state.fouls.crease[team]) bugTab(`Goal camping · ${sideName(team)}`, { team });
    const W = fieldPhysics(), stallTurns = W.option('mechanics.corner.stallTurns', ububallMatch.FOULS.stallTurns);
    if (state.fouls.cornerTurns === stallTurns) bugTab('Corner stalling');
    const delayWarned = ububallMatch.delayWarned(W, state.fouls);
    if (delayWarned) bugTab('Delay of game');
    if (state.fouls.faceoff) bugTab(state.fouls.delayed ? 'Centre-ice reset' : 'Corner reset');
    // The side with more ubus on the ice for the coming turn is on the power play.
    const skatersView = state.fieldView.bodies.slice(0, ububallMatch.skaterEndOf(state.fieldView.bodies));
    const out = [0, 1].map(team => skatersView.filter(b => b.team === team && b.carded).length);
    if (out[0] !== out[1]) { const team = out[0] < out[1] ? 0 : 1; bugTab(`Power play · ${sideName(team)}`, { team, colour: true }); }
    // A card whistles; a warning only just given sounds its alert.
    if (state.fouls.cards.length) {
      gameAudio()?.playFoul('card');
      // The lamps that were lit flash red; a last frame clears them where nothing else is animating.
      presenter.flashFoulLamps();
      setTimeout(draw, 950);
    } else if (state.fouls.crease[0] || state.fouls.crease[1] || state.fouls.cornerTurns === stallTurns || delayWarned) {
      gameAudio()?.playLampOn?.();
      gameAudio()?.playFoul('warning');
    }
  }
  function foulText() {
    const notes = [];
    if (state.fouls.faceoff) notes.push(`${state.fouls.delayed ? 'Delay of game' : 'Corner stalling'}: the ball is reset to centre ice.`);
    for (const team of [0, 1]) {
      const carded = state.fouls.cards.filter(i => state.fieldView.bodies[i].team === team).length;
      if (carded) notes.push(`Yellow card: ${sideHas(team)} ${ubuCount(carded)} out for a turn.`);
    }
    for (const team of [0, 1]) if (state.fouls.crease[team]) notes.push(`Goal camping: ${sideName(team)} must thin out the crease this turn.`);
    if (stalling()) notes.push('Corner stalling: clear the ball from the corner this turn.');
    if (ububallMatch.delayWarned(fieldPhysics(), state.fouls)) notes.push('Delay of game: play the ball this turn.');
    return notes.join(' ');
  }
  // The tally and scores as this view sees them (the home team first).
  function viewTally() {
    if (!state.online?.active) return { tally: state.tally, scores: state.scores };
    const L = matchLayout();
    const t = state.online.state.game?.tally || ububallMatch.newTally(L.skaters);
    return { tally: { ...t, bigSaves: t.bigSaves || Array(L.skaters).fill(0), checks: t.checks || Array(L.skaters).fill(0), shots: t.shots || Array(L.skaters).fill(0) }, scores: state.scores };
  }
  function honourText(winner) {
    const { tally: t, scores: sc } = viewTally(), h = ububallMatch.honours(t, sc, winner);
    return (h.comeback ? ' A comeback from 3 down!' : '') + (h.shutout ? ' A shutout!' : '');
  }
  function closeSummary() { results.close(); }
  function openSummary() { results.open(); }
  function say(message) { $('game-status').textContent = message; }
  function aimHelp() {
    return state.pullBehind
      ? 'Pull back from an ubu to aim in the opposite direction. Pull farther for more power.'
      : 'Drag from an ubu toward your target. Drag farther for more power.';
  }
  function prepareCPU(initialPlans = null) { return cpuTurnPlanner.prepareCPU(initialPlans); }
  const planTeammates = () => cpuTurnPlanner.planTeammates();
  const preplanNextTurn = turnPlans => cpuTurnPlanner.preplanNextTurn(turnPlans);
  const preplanKickoff = () => cpuTurnPlanner.preplanKickoff();
  const scheduleTeammatePreplan = delay => cpuTurnPlanner.scheduleTeammatePreplan(delay);
  const cancelPreplan = () => cpuTurnPlanner.cancelPreplan();
  // Big announcements over the rink. The promise settles once the banner has gone, or as soon as
  // another banner replaces it.
  let planBanner = Promise.resolve();
  const { restartClassAnimation, banner } = createBannerController({ state });
  // Between turns, guarding ubus stay on guard (keeping their faded arrow); otherwise plans clear.
  let idleTurnTimer = 0, autoCpuTimer = 0;
  function cancelAutoIdleTurn() {
    if (idleTurnTimer) { clearTimeout(idleTurnTimer); idleTurnTimer = 0; }
  }
  function cancelAutoCpuTurn() {
    if (autoCpuTimer) { clearTimeout(autoCpuTimer); autoCpuTimer = 0; }
  }
  function scheduleAutoCpuTurn(minDelayMs = 240) {
    cancelAutoCpuTurn();
    if (!isCpuSpectate() || state.phase !== 'plan') return;
    const gen = state.cpuGeneration, turn = state.turn, startedAt = performance.now();
    void Promise.resolve(state.cpuReady).then(() => {
      if (!isCpuSpectate() || gen !== state.cpuGeneration || turn !== state.turn || state.phase !== 'plan') return;
      const wait = Math.max(0, minDelayMs - (performance.now() - startedAt));
      cancelAutoCpuTurn();
      autoCpuTimer = setTimeout(() => {
        autoCpuTimer = 0;
        if (!isCpuSpectate() || gen !== state.cpuGeneration || turn !== state.turn || state.phase !== 'plan') return;
        if (state.shot !== 'match' || $('pause-menu')?.open || sheetOpen()) return;
        $('launch').click();
      }, wait);
    });
  }
  function resumeCpuSpectate() {
    if (!isCpuSpectate() || state.shot !== 'match' || $('pause-menu')?.open || sheetOpen()) return;
    if (state.phase === 'plan') scheduleAutoCpuTurn(160);
    else if (state.phase === 'goal' && !state.goalReplay && !state.goalReplayAt) $('launch').click();
  }
  const plannerOut = () => hotseatPlanner() ? !ububallPlayback.planningOrder(state).length : ububallMatch.teamUnavailable(state.simBodies, plannerTeam());
  function maybeAutoIdleTurn() {
    cancelAutoIdleTurn();
    if (state.online?.active || state.demo || state.theater || state.phase !== 'plan') return;
    if (!plannerOut()) return;
    const gen = state.cpuGeneration;
    planBanner = banner(state.hotseat ? 'Idle turn' : 'All ubus out · idle turn', 1200, 'plan');
    say('All your ubus are out this turn — advancing automatically…');
    idleTurnTimer = setTimeout(() => {
      idleTurnTimer = 0;
      if (gen !== state.cpuGeneration || state.phase !== 'plan' || state.online?.active || state.demo || state.theater) return;
      if (!plannerOut()) return;
      $('launch').click();
    }, 750);
  }
  // Hot-seat names whoever plans now, in their side's colour, because the order alternates (S, A | A, S).
  const hotseatPlanner = () => state.hotseat && !state.online?.active && !state.demo && !state.theater ? state.players.find(p => p.id === state.planner) : null;
  function showPlanBanner() {
    const p = hotseatPlanner();
    planBanner = p ? banner(`${p.name} plans…`, 1300, p.team ? 'plan-away' : 'plan-home') : banner('Plan your shot…', 1300, 'plan');
    if (p) say(`${p.name}, plan your shot.`);
  }
  function resetPlans(keepGuard = false, changingRules = false) {
    cancelAutoIdleTurn();
    cancelAutoCpuTurn();
    if (!changingRules) demoAimed = 0;
    dirtyPrediction();
    startPlanClock();
    // Hot-seat: a new turn starts unlocked, planned first by whoever this turn's order puts first.
    let handTo = null;
    if (state.hotseat && !state.online?.active && !state.demo && !state.theater) {
      state.locked = [];
      const first = ububallPlayback.planningOrder(state)[0] ?? state.planner;
      if (first !== state.planner) { handTo = first; state.planner = first; }
    }
    keepSelectionOwn();
    const allOut = !state.online?.active && !state.demo && !state.theater && plannerOut();
    // Pulse skips the generic prompt between pulses; the hot-seat planner's name always shows, since the
    // same player can plan twice running.
    if (!changingRules && !state.online?.active && !state.demo && !isCpuSpectate() && !allOut && !handTo && (hotseatPlanner() || !(pulseMode() && state.roundTurns > 0))) showPlanBanner();
    state.plans = Array.from({ length: matchLayout().skaters }, (_, i) => keepGuard && !allOut && ownsUbu(i) && state.plans?.[i]?.guard ? { ...state.plans[i] } : idlePlan(i));
    prepareCPU(); // Snapshot before any human planning input.
    sync();
    if (isCpuSpectate()) scheduleAutoCpuTurn(state.turn === 1 ? 360 : 220);
    else if (handTo) beginHandoff(handTo);
    else if (allOut) maybeAutoIdleTurn();
  }
  // Hot-seat: a player locks in their plans (an armed super moves into its plan, out of sight), and the
  // device passes to the next player still to plan, behind the hand-over screen.
  function lockIn() {
    for (const i of plannerIndices()) {
      const b = state.fieldView.bodies[i];
      if (b?.superArm) { state.plans[i] = { ...state.plans[i], superArm: true }; b.superArm = false; }
    }
    state.locked = [...state.locked, state.planner];
    beginHandoff(ububallPlayback.planningOrder(state).find(id => !state.locked.includes(id)));
    saveActiveMatch();
  }
  function beginHandoff(id) {
    cancelAutoIdleTurn();
    closeFoulInfo();
    const p = state.players.find(q => q.id === id);
    if (!p) return;
    state.planner = id; state.phase = 'handoff'; state.drag = null;
    $('handoff').dataset.team = String(p.team);
    const tabletop = document.body.classList.contains('tabletop');
    $('handoff-note').textContent = tabletop ? 'Your turn' : 'Pass to';
    $('handoff-title').textContent = p.name;
    // In a two-player handoff the second planner also opens the next turn.
    $('handoff-next').hidden = state.turn !== 1 || !state.locked.length ||
      ububallPlayback.planningOrder(state).length !== 2 || ububallMatch.planningMilliseconds(state.fieldView.rules) == null;
    $('handoff-ready').firstElementChild.textContent = `I'm ${p.name}`;
    $('handoff').hidden = false;
    buildTeam(); keepSelectionOwn(); dirtyPrediction(); sync(); draw();
  }
  function endHandoff() {
    $('handoff').hidden = true;
    if (state.phase !== 'handoff') return;
    state.phase = 'plan'; startPlanClock(); keepSelectionOwn();
    sync(); draw(); saveActiveMatch();
    if (!ububallMatch.teamUnavailable(state.simBodies, plannerTeam())) showPlanBanner();
    maybeAutoIdleTurn();
  }
  $('handoff-ready').onclick = endHandoff;
  function renderStatsBox(statSource) {
    const wrap = document.createElement('div'); wrap.className = 'ubu-stats-wrap';
    const groups = [
      ['Movement', '#76b9ef', ['impulse', 'traction', 'spin', 'curve']],
      ['Physical', '#42c66b', ['size', 'mass', 'bounciness', 'grip']],
      ['Engagement', '#ff9954', ['power', 'reach', 'strength', 'stability']],
      ['Super', '#ff7197', ['efficiency', 'synergy', 'chemistry']]
    ];
    const makeStatRow = (label, val, color) => {
      const row = document.createElement('div'); row.className = 'stat-row';
      const name = document.createElement('span'); name.className = 'stat-lbl'; name.textContent = label;
      const track = document.createElement('div'); track.className = 'stat-track';
      const fill = document.createElement('i');
      fill.style.width = `${Math.min(100, Math.max(0, Math.round(val / 255 * 100)))}%`;
      fill.style.backgroundColor = color;
      track.append(fill);
      const valSpan = document.createElement('span'); valSpan.className = 'stat-val'; valSpan.textContent = String(val);
      row.append(name, track, valSpan);
      return row;
    };
    const fullBox = document.createElement('div'); fullBox.className = 'ubu-stats full-stats';
    for (const [groupName, color, keys] of groups) {
      const groupHeading = document.createElement('div');
      groupHeading.className = 'stat-group-title';
      groupHeading.textContent = groupName;
      groupHeading.style.color = color;
      fullBox.append(groupHeading);
      for (const k of keys) {
        fullBox.append(makeStatRow(k[0].toUpperCase() + k.slice(1), statSource[k] ?? 127, color));
      }
    }
    wrap.append(fullBox);
    return wrap;
  }
  // An ubu's super: its name, meter and charge. Arming is done from the dock.
  function renderSuperPanel(playerIndex) {
    const wrap = document.createElement('div'); wrap.className = 'super-panel'; wrap.id = `super-panel-${playerIndex}`;
    const topRow = document.createElement('div'); topRow.className = 'super-row';
    const label = document.createElement('span'); label.className = 'super-name-badge'; label.id = `super-name-${playerIndex}`;
    const initialSuper = state.fieldView.bodies?.[playerIndex]?.equippedSuper || state.fieldView.entries[playerIndex]?.equippedSuper || P.SUPERS[0];
    const icon = document.createElement('img');
    icon.className = 'super-icon';
    icon.id = `super-icon-${playerIndex}`;
    icon.src = initialSuper.icon;
    icon.alt = initialSuper.name;
    icon.dataset.tip = `${initialSuper.name}: ${initialSuper.desc}`;
    const nameSpan = document.createElement('span');
    nameSpan.id = `super-name-text-${playerIndex}`;
    nameSpan.textContent = initialSuper.name;
    label.append(icon, nameSpan);
    const pct = document.createElement('span'); pct.className = 'super-pct'; pct.id = `super-pct-${playerIndex}`;
    pct.textContent = `${Math.round(state.fieldView.bodies?.[playerIndex]?.meter ?? 0)}%`;
    const details = document.createElement('button');
    details.type = 'button'; details.className = 'bench-info';
    details.setAttribute('aria-label', 'About ' + initialSuper.name);
    details.append(gameUi.icon('info-circle'));
    details.onclick = () => openStatDrawer(playerIndex);
    topRow.append(label, pct, details);
    const meterTrack = document.createElement('div'); meterTrack.className = 'super-meter-track';
    const meterFill = document.createElement('i'); meterFill.className = 'super-meter-fill'; meterFill.id = `super-fill-${playerIndex}`;
    setMeterFill(meterFill, state.fieldView.bodies?.[playerIndex]?.meter ?? 0);
    meterTrack.append(meterFill);
    wrap.append(topRow, meterTrack);
    return wrap;
  }
  // Draft history belongs to one planner and one turn. Capture before mutation, once per gesture.
  const edits = [];
  let draftPlans, draftPlanner;
  function rememberMove(i, gesture = null) {
    if (state.shot !== 'match' || !knobEditable(i) || state.demo || state.theater || state.touring) return;
    if (gesture && edits.at(-1)?.gesture === gesture && edits.at(-1).i === i) return;
    const b = state.fieldView.bodies[i];
    edits.push({ i, gesture, plan: { ...state.plans[i] }, armed: Boolean(b.superArm) });
    if (edits.length > 80) edits.shift();
  }
  function refreshUndo() {
    if (state.phase !== 'plan' || draftPlans !== state.plans || draftPlanner !== state.planner) {
      edits.length = 0;
      draftPlans = state.plans;
      draftPlanner = state.planner;
    }
    while (edits.length) {
      const { i, plan, armed } = edits.at(-1);
      const cur = state.plans[i];
      if (knobEditable(i) && (armed !== Boolean(state.fieldView.bodies[i].superArm) ||
        ['angle', 'power', 'spin', 'guard'].some(key => cur[key] !== plan[key]))) break;
      edits.pop();
    }
    $('shot-undo').disabled = !edits.length || state.drag != null;
  }
  function undoMove() {
    refreshUndo();
    if ($('shot-undo').disabled) return;
    const { i, plan, armed } = edits.pop();
    state.selected = i;
    state.plans[i] = plan;
    state.fieldView.bodies[i].superArm = armed;
    dirtyPrediction(); sync(); draw(); saveActiveMatch();
  }
  $('shot-undo').onclick = undoMove;
  // Up and right increase each knob. Angle wraps and its arrow follows the launch direction.
  const knobs = [];
  function formatKnobValue(kind, value) {
    const shown = Math.round(value) % (kind === 'angle' ? 360 : Infinity);
    return kind === 'angle' ? `${shown}°` : kind === 'spin' && shown > 0 ? `+${shown}` : kind === 'power' ? `${shown}%` : `${shown}`;
  }
  function placeKnobOverlay(el, anchor) {
    const a = anchor.getBoundingClientRect(), scale = gameUi.scale(), gap = 8 * scale, margin = 8 * scale;
    el.style.inset = 'auto';
    el.style.left = el.style.top = '0px';
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = Math.max(margin, Math.min(a.left + a.width / 2 - w / 2, innerWidth - margin - w));
    let top = a.top - gap - h;
    if (top < margin && a.bottom + gap + h <= innerHeight - margin) top = a.bottom + gap;
    // Keep the portraits available while fine-tuning, even on a short side dock.
    const faces = $('hud-own').getBoundingClientRect();
    if (left < faces.right && left + w > faces.left && top < faces.bottom && top + h > faces.top) {
      const dock = $('plan-bar').getBoundingClientRect();
      top = faces.top - gap - h;
      if (top < document.querySelector('.scoreboard').getBoundingClientRect().bottom) {
        if (dock.right + gap + w <= innerWidth - margin) left = dock.right + gap;
        else if (dock.left - gap - w >= margin) left = dock.left - gap - w;
      }
    }
    el.style.left = left + 'px';
    el.style.top = Math.max(margin, Math.min(top, innerHeight - margin - h)) + 'px';
  }
  const knobDragPill = document.createElement('div');
  knobDragPill.className = 'knob-drag-pill';
  knobDragPill.hidden = true;
  document.body.append(knobDragPill);
  function showKnobDragPill(knob, value, fine) {
    knobDragPill.textContent = `${formatKnobValue(knob.kind, value)}${fine ? ' · ½×' : ''}`;
    knobDragPill.classList.toggle('fine', Boolean(fine));
    knobDragPill.hidden = false;
    placeKnobOverlay(knobDragPill, knob.svg);
  }
  function hideKnobDragPill() {
    knobDragPill.hidden = true;
    knobDragPill.classList.remove('fine');
  }
  const knobPopover = document.createElement('div');
  knobPopover.className = 'knob-popover game-popover';
  knobPopover.setAttribute('popover', 'auto');
  knobPopover.innerHTML =
    '<button type="button" class="knob-step" data-dir="-1" aria-label="Decrease"><svg class="icon" aria-hidden="true"><use href="#icon-minus"/></svg></button>' +
    '<button type="button" class="knob-readout"></button>' +
    '<button type="button" class="knob-step" data-dir="1" aria-label="Increase"><svg class="icon" aria-hidden="true"><use href="#icon-plus"/></svg></button>';
  document.body.append(knobPopover);
  const knobPopoverReadout = knobPopover.querySelector('.knob-readout');
  let activeKnobPopover = null, knobRepeatTimer = 0;
  function stopKnobRepeat() {
    if (knobRepeatTimer) { clearTimeout(knobRepeatTimer); knobRepeatTimer = 0; }
  }
  function closeKnobPopover() {
    stopKnobRepeat();
    activeKnobPopover = null;
    if (knobPopover.matches?.(':popover-open')) knobPopover.hidePopover?.();
  }
  function syncKnobPopover() {
    if (!activeKnobPopover || !knobPopover.matches?.(':popover-open')) return;
    if (!knobEditable(state.selected)) { closeKnobPopover(); return; }
    const kind = activeKnobPopover.kind;
    const text = formatKnobValue(kind, knobValue(kind, state.selected));
    const resettable = kind === 'power' || kind === 'spin';
    knobPopoverReadout.textContent = text;
    knobPopoverReadout.disabled = !resettable;
    knobPopoverReadout.title = resettable ? `Tap to reset ${kind} to 0` : '';
    knobPopoverReadout.setAttribute('aria-label', resettable ? `${text}. Reset ${kind} to 0` : text);
    placeKnobOverlay(knobPopover, activeKnobPopover.svg);
  }
  function openKnobPopover(knob) {
    if (!knobEditable(state.selected)) return;
    stopKnobRepeat();
    activeKnobPopover = knob;
    if (!knobPopover.matches?.(':popover-open')) knobPopover.showPopover?.();
    syncKnobPopover();
  }
  function stepActiveKnob(dir, shiftKey) {
    if (!activeKnobPopover || !knobEditable(state.selected)) { stopKnobRepeat(); return; }
    const kind = activeKnobPopover.kind;
    setKnob(kind, state.selected, knobValue(kind, state.selected) + dir * (shiftKey ? 10 : 1));
    scheduleSaveActiveMatch();
  }
  for (const btn of knobPopover.querySelectorAll('.knob-step')) {
    const dir = Number(btn.dataset.dir);
    btn.onpointerdown = e => {
      if (e.button !== 0 || !activeKnobPopover || !knobEditable(state.selected)) return;
      e.preventDefault();
      btn.setPointerCapture?.(e.pointerId);
      const shift = e.shiftKey;
      stepActiveKnob(dir, shift);
      stopKnobRepeat();
      let count = 0;
      const tick = () => {
        stepActiveKnob(dir, shift);
        if (!activeKnobPopover || !knobEditable(state.selected)) return;
        count++;
        const delay = count < 5 ? 140 : count < 11 ? 75 : 38;
        knobRepeatTimer = setTimeout(tick, delay);
      };
      knobRepeatTimer = setTimeout(tick, 380);
    };
    btn.onpointerup = btn.onpointercancel = btn.onlostpointercapture = stopKnobRepeat;
    btn.onclick = e => { if (e.detail === 0) stepActiveKnob(dir, e.shiftKey); };
  }
  knobPopoverReadout.onclick = () => {
    if (!activeKnobPopover || !knobEditable(state.selected)) return;
    const kind = activeKnobPopover.kind;
    if (kind !== 'power' && kind !== 'spin') return;
    setKnob(kind, state.selected, 0);
    if (state.phase === 'plan') saveActiveMatch();
  };
  knobPopover.addEventListener('toggle', e => {
    if (e.newState === 'closed') { stopKnobRepeat(); activeKnobPopover = null; }
  });
  // The dock can move to a different edge after resize. End a held step with the popup.
  addEventListener('resize', closeKnobPopover);
  addEventListener('scroll', e => {
    if (!activeKnobPopover || !knobPopover.matches?.(':popover-open')) return;
    if (e.target === knobPopover || knobPopover.contains?.(e.target)) return;
    placeKnobOverlay(knobPopover, activeKnobPopover.svg);
  }, true);
  function wheelKnob(e, kind, i) {
    if (!e.deltaY || !knobEditable(i)) return;
    e.preventDefault();
    setKnob(kind, i, knobValue(kind, i) - Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1), typeof requestAnimationFrame === 'function');
    scheduleSaveActiveMatch();
  }
  function makeKnob(kind) {
    const wrap = document.createElement('div'); wrap.className = `knob knob-${kind}`;
    const label = kind[0].toUpperCase() + kind.slice(1);
    wrap.innerHTML = (kind === 'angle'
      ? '<svg viewBox="0 0 100 100" role="slider" tabindex="0"><circle class="knob-track" cx="50" cy="50" r="40"/>' +
        '<circle class="knob-face" cx="50" cy="50" r="29"/>' +
        '<path class="knob-arrow" d="M50 71 L50 28 M39 39 L50 28 L61 39"/></svg>'
      : '<svg viewBox="0 0 100 100" role="slider" tabindex="0"><circle class="knob-track" cx="50" cy="50" r="40"/>' +
        '<path class="knob-value"/>' +
        (kind === 'spin' ? '<path class="knob-arc-arrow"/>' : '') +
        '<circle class="knob-face" cx="50" cy="50" r="29"/>' +
        '<line class="knob-needle" x1="50" y1="50" x2="50" y2="26"/></svg>') +
      `<small>${label}</small>`;
    const svg = wrap.querySelector('svg');
    const [min, max] = KNOB_RANGE[kind];
    svg.setAttribute('aria-valuemin', min); svg.setAttribute('aria-valuemax', max);
    const reading = document.createElement('b');
    reading.className = 'knob-reading'; wrap.append(reading);
    const knob = { kind, wrap, svg, reading };
    let grab = null, tapped = false;
    const onFineTouchDown = ev => {
      if (!grab || ev.pointerType !== 'touch' || ev.pointerId === grab.id) return;
      grab.finePointers.add(ev.pointerId);
      if (!grab.fine) {
        grab.fine = true;
        grab.x = grab.lastX; grab.y = grab.lastY;
        grab.value = knobValue(kind, grab.index);
        if (grab.dragged) showKnobDragPill(knob, grab.value, true);
      }
    };
    const onFineTouchEnd = ev => {
      if (!grab || !grab.finePointers.delete(ev.pointerId)) return;
      if (grab.fine && grab.finePointers.size === 0) {
        grab.fine = false;
        grab.x = grab.lastX; grab.y = grab.lastY;
        grab.value = knobValue(kind, grab.index);
        if (grab.dragged) showKnobDragPill(knob, grab.value, false);
      }
    };
    const detachFineTouch = () => {
      removeEventListener('pointerdown', onFineTouchDown, true);
      removeEventListener('pointerup', onFineTouchEnd, true);
      removeEventListener('pointercancel', onFineTouchEnd, true);
    };
    svg.onpointerdown = e => {
      if (grab || e.button !== 0 || !knobEditable(state.selected)) return;
      tapped = false;
      const wasOpen = activeKnobPopover === knob && Boolean(knobPopover.matches?.(':popover-open'));
      e.preventDefault(); svg.setPointerCapture(e.pointerId);
      grab = {
        id: e.pointerId, pointerType: e.pointerType, index: state.selected,
        gesture: {}, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY,
        value: knobValue(kind, state.selected), dragged: false, fine: false, wasOpen, cancelled: false, finePointers: new Set()
      };
      if (e.pointerType === 'touch') {
        addEventListener('pointerdown', onFineTouchDown, true);
        addEventListener('pointerup', onFineTouchEnd, true);
        addEventListener('pointercancel', onFineTouchEnd, true);
      }
    };
    bindDragMovement(svg, () => grab?.dragged, e => {
      if (grab?.id !== e.pointerId) return;
      grab.lastX = e.clientX; grab.lastY = e.clientY;
      if (!grab.dragged) {
        if (Math.hypot(e.clientX - grab.startX, e.clientY - grab.startY) < 6) return;
        grab.dragged = true;
        grab.x = e.clientX; grab.y = e.clientY;
        grab.value = knobValue(kind, grab.index);
        closeKnobPopover();
      }
      // Right and up as the planner sees them: the screen movement turned back into their frame.
      const r = -uiTurn() * Math.PI / 180, mx = e.clientX - grab.x, my = e.clientY - grab.y;
      const distance = (mx * Math.cos(r) - my * Math.sin(r)) - (mx * Math.sin(r) + my * Math.cos(r));
      const sensitivity = (e.shiftKey ? .25 : 1) * (grab.fine ? .5 : 1);
      setKnob(kind, grab.index, grab.value + distance / (KNOB_SWEEP * gameUi.scale()) * (max - min) * sensitivity, typeof requestAnimationFrame === 'function', grab.gesture);
      showKnobDragPill(knob, knobValue(kind, grab.index), grab.fine);
    });
    svg.onpointercancel = e => { if (grab?.id === e.pointerId) grab.cancelled = true; };
    svg.onlostpointercapture = () => {
      const finished = grab;
      grab = null;
      detachFineTouch();
      hideKnobDragPill();
      if (!finished) return;
      if (finished.dragged) {
        if (state.dragDirty) { state.dragDirty = false; sync(); draw(); }
        if (state.phase === 'plan') saveActiveMatch();
      } else if (!finished.cancelled) {
        // Opening on lostpointercapture lets the same click immediately dismiss the popover.
        tapped = !finished.wasOpen;
        if (finished.wasOpen) closeKnobPopover();
      }
    };
    svg.onclick = e => { if ((tapped || !e.detail) && knobEditable(state.selected)) openKnobPopover(knob); tapped = false; };
    svg.addEventListener('wheel', e => wheelKnob(e, kind, state.selected), { passive: false });
    svg.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault(); if (knobEditable(state.selected)) openKnobPopover(knob); return;
      }
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault(); setKnob(kind, state.selected, knobValue(kind, state.selected) + step * (e.shiftKey ? 10 : 1), Boolean(e.repeat && typeof requestAnimationFrame === 'function'));
      if (state.phase === 'plan') { if (e.repeat) scheduleSaveActiveMatch(); else saveActiveMatch(); }
    };
    knobs.push(knob);
    return wrap;
  }
  function knobArc(from, to) {
    const point = a => [50 + 40 * Math.sin(a * Math.PI / 180), 50 - 40 * Math.cos(a * Math.PI / 180)];
    const [x0, y0] = point(from), [x1, y1] = point(to);
    return `M${x0} ${y0}A40 40 0 ${to - from > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  }
  knobRow.append(...['angle', 'power', 'spin'].map(makeKnob));
  function renderKnobs() {
    for (const knob of knobs) {
      const i = state.selected, b = state.fieldView.bodies[i];
      if (!b || !state.plans[i]) continue;
      const value = knobValue(knob.kind, i);
      // Power sweeps 270° from lower left; spin runs either way from the top with an arrowhead; angle is an arrow.
      const needle = knob.kind === 'angle' ? value : knob.kind === 'power' ? -135 + 2.7 * value : 1.35 * value;
      if (knob.kind === 'angle') {
        knob.wrap.querySelector('.knob-arrow').setAttribute('transform', `rotate(${needle} 50 50)`);
      } else if (knob.kind === 'power') {
        knob.wrap.querySelector('.knob-value').setAttribute('d', needle + 135 > .5 ? knobArc(-135, needle) : '');
        knob.wrap.querySelector('.knob-needle').setAttribute('transform', `rotate(${needle} 50 50)`);
      } else {
        knob.wrap.querySelector('.knob-needle').setAttribute('transform', `rotate(${needle} 50 50)`);
        const arrow = knob.wrap.querySelector('.knob-arc-arrow');
        if (Math.abs(needle) > .5) {
          const dir = Math.sign(needle);
          const [from, to] = [Math.min(0, needle), Math.max(0, needle)];
          knob.wrap.querySelector('.knob-value').setAttribute('d', to - from > .5 ? knobArc(from, to) : '');
          arrow.setAttribute('d', dir > 0 ? 'M43 3.5 L51 10 L43 16.5' : 'M57 3.5 L49 10 L57 16.5');
          arrow.setAttribute('transform', `rotate(${needle} 50 50)`);
        } else {
          knob.wrap.querySelector('.knob-value').setAttribute('d', '');
          arrow.setAttribute('d', '');
        }
      }
      const shown = Math.round(value) % (knob.kind === 'angle' ? 360 : Infinity);
      const text = formatKnobValue(knob.kind, shown) + (knob.kind === 'spin' ? '%' : '');
      if (knob.reading.textContent !== text) knob.reading.textContent = text;
      const editable = knobEditable(i);
      knob.wrap.classList.toggle('disabled', !editable);
      knob.svg.setAttribute('aria-disabled', String(!editable));
      knob.svg.setAttribute('aria-label', `${knob.kind[0].toUpperCase() + knob.kind.slice(1)} for ${state.fieldView.entries[i]?.model?.parts.fullName || 'ubu'}`);
      knob.svg.setAttribute('aria-valuenow', Math.round(value));
      knob.svg.setAttribute('aria-valuetext', knob.kind === 'angle' ? `${shown} degrees` : knob.kind === 'power' ? `${shown}% power` :
        shown === 0 ? 'No spin' : `${Math.abs(shown)}% ${shown < 0 ? 'counterclockwise' : 'clockwise'}`);
    }
    syncKnobPopover();
  }
  // The same portrait buttons serve the score, action dock and replay. Partition by
  // control, not side: one planner can own ubus on both sides, or just one in a room.
  let rosterKey, lastPick, lastPhase;
  const hudOwn = $('hud-own'), hudOthers = $('hud-others');
  // The second line of an upright score fits whole faces. Reserve one place to page through any more.
  const moreSkaters = $('hud-more');
  function fitOthers() {
    const room = hudOthers.parentElement.clientWidth, cell = hudOthers.firstElementChild?.offsetWidth;
    if (!room || !cell) { moreSkaters.hidden = true; return; }
    const count = hudOthers.childElementCount, places = Math.floor(room / cell);
    const shown = count > places ? Math.max(1, places - 1) : count;
    hudOthers.style.setProperty('--shown', shown);
    moreSkaters.hidden = count === shown;
    if (!moreSkaters.hidden) {
      moreSkaters.textContent = '+' + (count - shown);
      moreSkaters.ariaLabel = `Show more skaters, ${count - shown} out of view`;
    }
  }
  new ResizeObserver(fitOthers).observe(hudOthers.parentElement);
  moreSkaters.onclick = () => {
    const end = hudOthers.scrollWidth - hudOthers.clientWidth;
    hudOthers.scrollLeft = hudOthers.scrollLeft >= end - 1 ? 0 : hudOthers.scrollLeft + hudOthers.clientWidth;
  };
  function arrangeHud(own, cpuWatch) {
    const active = !state.demo && !state.theater && !state.online?.spectating && !cpuWatch && own.length > 0;
    const key = active ? own.join(',') : '';
    if (rosterKey === key) return;
    rosterKey = key; lastPick = null; lastPhase = null; readyMask = 0;
    document.body.toggleAttribute('data-hud', active);
    const groups = $('portrait-roster').children;
    state.fieldView.entries.forEach((_, i) => {
      const pill = $(`portrait-pill-${i}`);
      if (!pill) return;
      const dest = active ? (ownsUbu(i) ? hudOwn : hudOthers) : groups[Number(i >= leftCountOfView())];
      dest?.append(pill);
    });
    fitHud();
    fitOthers();
  }
  function markOverflow() {
    const box = $('hud-team');
    let left = false, right = false;
    if (hudOwn.scrollWidth > hudOwn.clientWidth) {
      for (const pill of hudOwn.querySelectorAll('.ready, .armed')) {
        left ||= pill.offsetLeft < hudOwn.scrollLeft - 1;
        right ||= pill.offsetLeft + pill.offsetWidth > hudOwn.scrollLeft + hudOwn.clientWidth + 1;
      }
    }
    box.toggleAttribute('data-ready-left', left);
    box.toggleAttribute('data-ready-right', right);
  }
  function followPick() {
    const pill = $(`portrait-pill-${state.selected}`);
    if (pill?.parentNode !== hudOwn || !hudOwn.clientWidth) return;
    // Snap to the middle if the selected face would sit in either edge fade.
    const width = hudOwn.clientWidth, cell = pill.offsetWidth, left = pill.offsetLeft - hudOwn.scrollLeft;
    if (hudOwn.scrollWidth > width && (left < cell || left + 2 * cell > width)) {
      hudOwn.scrollLeft = pill.offsetLeft + (cell - width) / 2;
    }
    markOverflow();
  }
  hudOwn.addEventListener('scroll', markOverflow);
  new ResizeObserver(followPick).observe(hudOwn);
  for (const strip of [hudOwn, hudOthers]) {
    strip.addEventListener('wheel', e => {
      if (!e.deltaY || e.ctrlKey || strip.scrollWidth <= strip.clientWidth) return;
      e.preventDefault(); strip.scrollLeft += e.deltaY;
    }, { passive: false });
  }
  // Echo a selection or a newly charged super on the live ice only, never on the export canvas.
  function pulseSkater(i, ready) {
    if (!state.fieldBox || state.cameraMove || reducedMotion.matches) return;
    const b = state.fieldView.bodies[i], at = stagePoint(b);
    const size = 2 * b.radius * (state.fieldView.portrait ? state.fieldBox.height : state.fieldBox.width) /
      fieldPhysics().rink.frame.w;
    const ring = document.createElement('i');
    ring.className = 'hud-flash';
    Object.assign(ring.style, { left: at.x + 'px', top: at.y + 'px', width: size + 'px',
      color: ready ? 'var(--hud-pink)' : 'white' });
    $('mate-tags').parentNode.append(ring);
    ring.animate([{ transform: 'scale(1.55)', opacity: 0 }, { opacity: .85, offset: .38 },
      { transform: 'scale(1.1)', opacity: 0 }], { duration: ready ? 520 : 240 }).finished.then(() => ring.remove());
  }
  let readyMask = 0;
  function syncHudPhase(charged) {
    const phase = state.phase;
    const live = rosterKey && state.shot === 'match';
    if (live && phase === 'plan') {
      if (lastPick !== state.selected || phase !== lastPhase) {
        followPick();
        if (lastPhase === 'plan') pulseSkater(state.selected, false);
      }
      if (lastPhase && lastPhase !== phase && !state.touring) {
        restartClassAnimation(document.querySelector('.bug-status'), 'new-plan');
      }
      if (charged !== readyMask) {
        const gained = charged & ~readyMask;
        if (gained && lastPhase && !state.touring && !classicMode()) {
          for (let i = 0; i < state.plans.length; i++) if (gained & (1 << i)) pulseSkater(i, true);
          gameAudio()?.playSpinTick?.({ spin: .82, volume: .36 });
        }
        readyMask = charged;
        markOverflow();
      }
    }
    if (stadium.dataset.phase !== phase) stadium.dataset.phase = phase;
    lastPhase = live ? phase : null; lastPick = state.selected;
  }
  let pulseHintSeen = false;
  try { pulseHintSeen = localStorage.getItem('ububall-pulse-hint') === 'seen'; } catch {}
  function sync() {
    const _tSync = bench?.rec ? performance.now() : 0;
    // A drill's intro takes input: the first change you make to a plan starts your attempt (ububall-tour.js, engage).
    if (state.tourIntro && state.tourIntro !== tourIntroKey()) { state.tourIntro = null; startTourClock(); tourUi.engage(); }
    updateFirstTurnGuide();
    if (state.touring && state.drag !== null) tourUi.makeWay();
    if (state.drag === null) { state.spinDrag = null; updateAimLoupe(); }
    updateClock();
    const planning = state.phase === 'plan';
    const isGoal = state.phase === 'goal';
    if (!isGoal) clearReplayCue();
    const cpuWatch = isCpuSpectate();
    document.body.toggleAttribute('data-cpu-watch', cpuWatch && state.shot === 'match');
    $('phase').textContent = state.phase === 'over' ? 'Final' : planning ? (cpuWatch ? 'CPU' : 'Plan') : isGoal ? 'Goal' : state.phase === 'cpu-wait' ? 'CPU' : state.phase === 'handoff' ? 'Pass' : state.phase === 'reveal' ? 'Reveal' : state.phase === 'tour' ? 'Lesson' :
      state.phase === 'waiting' ? state.onlineDisconnected ? 'Rejoining' : state.online?.state?.connected.includes(false) ? 'Offline' : 'Waiting' : 'In play';
    $('turn-label').textContent = state.turn;
    const planningPlayer = planning || state.phase === 'handoff' ? hotseatPlanner() : null;
    if (planningPlayer && planning) $('phase').replaceChildren(planningPlayer.name, Object.assign(document.createElement('small'), { textContent: ' plans' }));
    if (planningPlayer) $('phase').dataset.team = String(planningPlayer.team); else delete $('phase').dataset.team;
    // Planning, playing and scoring are plain to see. Only a wait, or whose turn it is to plan, needs a word.
    $('phase').hidden = ['plan', 'play', 'goal', 'replay'].includes(state.phase) && !planningPlayer;
    for (const team of [0, 1]) {
      // A goal pops the score; a side reaching 4 goals is on match point.
      if (state.scores[team] > shownScores[team]) {
        const cell = $(team ? 'away-score' : 'home-score').parentElement;
        restartClassAnimation(cell, 'scored');
      }
      if (!ububallMatch.victoryActive(state.fieldView.rules) && state.scores[team] === ububallMatch.goalsToWin(state.fieldView.rules) - 1 && shownScores[team] < state.scores[team] && state.phase !== 'over') bugTab(`Match point · ${sideName(team)}`, { team, colour: true });
      shownScores[team] = state.scores[team];
      $(team ? 'away-score' : 'home-score').textContent = state.scores[team];
    }
    const layout = matchLayout();
    const own = plannerIndices();
    const skaterCount = layout.skaters;
    document.body.dataset.planner = String(plannerTeam());
    if (planning || state.phase === 'handoff') document.body.dataset.facing = String(plannerTeam());
    arrangeHud(own, cpuWatch);
    if (!pulseHintSeen && planning && state.shot === 'match' && !state.demo && !state.touring && !state.theater && !cpuWatch &&
        pulseMode() && state.drag === null && own.some(i => state.plans[i]?.power > 0 && !state.plans[i].guard)) {
      bugTab('Tick marks the next turn');
      pulseHintSeen = true;
      try { localStorage.setItem('ububall-pulse-hint', 'seen'); } catch {}
    }
    applyTabletop();
    keepSelectionOwn();
    if (!state.plans[state.selected]) state.plans[state.selected] = idlePlan(state.selected);
    const curB = state.fieldView.bodies[state.selected];
    const isDisabled = Boolean(curB?.stunned || curB?.carded);
    if (isDisabled) {
      state.plans[state.selected].power = state.plans[state.selected].spin = 0;
    }
    for (const id of ['shot-spin', 'spin-less', 'spin-more']) $(id).disabled = !knobEditable(state.selected);
    $('launch').disabled = ['play', 'cpu-wait', 'handoff', 'reveal', 'tour'].includes(state.phase) || Boolean(state.tourLock || state.tourIntro);
    $('handoff').hidden = state.phase !== 'handoff';
    const lockStep = planning && state.hotseat && ububallPlayback.planningOrder(state).some(id => id !== state.planner && !state.locked.includes(id));
    document.querySelector('.stadium')?.classList.toggle('goal-phase', isGoal);
    $('launch-label').textContent = isGoal ? 'Next kickoff' : state.phase === 'over' ? 'Results' : lockStep ? 'Lock in' : 'Launch';
    const selPlan = state.plans[state.selected];
    refreshUndo();
    const hasResettablePlan = Boolean(selPlan?.angle !== idlePlan(state.selected).angle || selPlan?.power > 0 || selPlan?.spin || selPlan?.guard || curB?.superArm);
    const guardEnabled = state.fieldView.rules.settings.mechanics?.guard.enabled !== false;
    $('shot-guard').disabled = !guardEnabled || !knobEditable(state.selected);
    $('shot-reset').disabled = !knobEditable(state.selected) || !hasResettablePlan;
    $('shot-guard').setAttribute('aria-pressed', String(planning && Boolean(state.plans[state.selected]?.guard)));
    const spinValue = Math.round((state.plans[state.selected].spin || 0) * 100);
    $('shot-spin').value = spinValue;
    $('shot-spin').style.setProperty('--spin-start', Math.min(50, (spinValue + 100) / 2) + '%');
    $('shot-spin').style.setProperty('--spin-end', Math.max(50, (spinValue + 100) / 2) + '%');
    $('shot-spin').setAttribute('aria-valuetext', spinValue === 0 ? 'No spin' : `${Math.abs(spinValue)}% ${spinValue < 0 ? 'counterclockwise' : 'clockwise'}`);
    $('shot-spin').setAttribute('aria-label', `Spin for ${state.fieldView.entries[state.selected]?.model?.parts?.fullName || 'selected ubu'}`);
    const cardState = i => {
      const body = state.fieldView.bodies[i], plan = state.plans[i] || idlePlan(i);
      const canAct = body && !body.carded && !body.stunned;
      const guarded = canAct && (planning ? plan.guard : state.phase === 'play' && body.guarding);
      const aimed = canAct && plan.power > 0;
      return { body, plan, guarded, aimed };
    };
    document.querySelectorAll('.team-card.plan-card').forEach(button => {
      const i = Number(button.dataset.index);
      button.classList.toggle('selected', i === state.selected);
      const select = button.querySelector('.card-select');
      select.setAttribute('aria-pressed', String(i === state.selected)); select.disabled = !planning || !ownsUbu(i);
      const { body, plan, guarded, aimed } = cardState(i);
      const shield = button.querySelector('.card-guard');
      shield.disabled = !guardEnabled || !knobEditable(i);
      shield.setAttribute('aria-pressed', String(Boolean(guarded)));
      const small = button.querySelector('small');
      if (small) {
        const spin = Math.round((plan.spin || 0) * 100);
        const dazeCut = body ? Math.round(fieldPhysics().dazeSlow(body) * 100) : 0;
        if (body?.carded) small.textContent = 'Yellow card · sits out this turn';
        else if (body?.stunned) small.textContent = 'Stunned this turn';
        else if (guarded) small.textContent = dazeCut ? `Guarding · Dazed (-${dazeCut}%)` : 'Guarding';
        else if (!aimed) {
          const idleLabel = planning ? 'Coasting' : archetypeOfModel(state.fieldView.entries[i]?.model) || 'Coast';
          small.textContent = dazeCut ? `${idleLabel} · Dazed (-${dazeCut}%)` : idleLabel;
        }
        else small.textContent = `${Math.round(plan.power * 100)}%${spin ? ' · ' + (spin > 0 ? '+' : '') + spin + ' spin' : ' power'}${dazeCut ? ' · Dazed (-' + dazeCut + '%)' : ''}`;
        button.dataset.move = guarded ? 'guard' : aimed ? 'aim' : 'coast';
      }
    });
    $('launch-plan').hidden = true;
    let charged = 0;
    delete $('launch').dataset.tip;
    state.fieldView.bodies.slice(0, skaterCount).forEach((b, i) => {
      const isHome = plansHere(i);
      const awayCard = $(`player-${i}`)?.classList.contains('cpu-card') ? $(`player-${i}`) : null;
      const shield = awayCard?.querySelector('.card-guard');
      if (shield) shield.hidden = state.phase !== 'play' || !b.guarding;
      if (awayCard) {
        const awaySmall = awayCard.querySelector('small.away');
        if (awaySmall) {
          const dazeCut = b ? Math.round(fieldPhysics().dazeSlow(b) * 100) : 0;
          const baseLabel = archetypeOfModel(state.fieldView.entries[i]?.model) || sideName(i < leftCountOfView() ? 0 : 1);
          awaySmall.textContent = b.carded ? 'Yellow card · sits out this turn'
            : b.stunned ? 'Stunned this turn'
            : dazeCut ? `${baseLabel} · Dazed (-${dazeCut}%)`
            : baseLabel;
        }
      }
      const pctNode = $(`super-pct-${i}`);
      const fillNode = $(`super-fill-${i}`);
      if (fillNode) setMeterFill(fillNode, b.meter);
      const textNode = $(`super-name-text-${i}`);
      const superTitle = b.equippedSuper?.displayName || b.equippedSuper?.name || 'Stalwart';
      if (textNode) textNode.textContent = superTitle;
      const iconNode = $(`super-icon-${i}`);
      if (iconNode && b.equippedSuper?.icon) {
        if (iconNode.getAttribute('src') !== b.equippedSuper.icon) iconNode.src = b.equippedSuper.icon;
        if (iconNode.alt !== superTitle) iconNode.alt = superTitle;
        const masteryBonus = b.equippedSuper?.copies > 1 ? ` (+${(b.equippedSuper.bonusTicks / 240).toFixed(1)}s duration, +${b.equippedSuper.bonusRefund}% refund)` : '';
        iconNode.dataset.tip = `${superTitle}: ${b.equippedSuper.desc}${masteryBonus}`;
      }
      const panel = $(`super-panel-${i}`);
      // An ubu with no super (only in tour lessons, which equip just the ones they teach) shows no super row.
      if (panel && !classicMode()) panel.hidden = !b.equippedSuper;
      panel?.classList.toggle('armed', Boolean(b.superArm));
      const available = ububallMatch.superAvailable(fieldPhysics(), b);
      if (isHome && available) charged |= 1 << i;
      panel?.classList.toggle('ready', !b.superArm && available);
      const statusText = b.carded ? 'Carded' : b.stunned ? 'Stunned' : b.superArm ? 'Armed' : available ? 'Ready' : `${Math.floor(b.meter || 0)}%`;
      if (pctNode) pctNode.textContent = statusText;
      const pill = $(`portrait-pill-${i}`);
      if (pill) {
        const meterVal = Math.max(0, Math.min(100, b.meter || 0));
        pill.style.setProperty('--meter', `${meterVal.toFixed(1)}%`);
        pill.classList.toggle('selected', isHome && i === state.selected);
        pill.classList.toggle('ready', !b.superArm && available);
        pill.classList.toggle('armed', Boolean(b.superArm));
        pill.classList.toggle('carded', Boolean(b.carded));
        pill.classList.toggle('stunned', Boolean(b.stunned));
        if (isHome) pill.setAttribute('aria-pressed', String(i === state.selected));
        const pillSuper = $(`portrait-super-${i}`);
        if (pillSuper && b.equippedSuper?.icon) {
          if (pillSuper.getAttribute('src') !== b.equippedSuper.icon) pillSuper.src = b.equippedSuper.icon;
          if (pillSuper.alt !== superTitle) pillSuper.alt = superTitle;
        }
        const plan = isHome ? state.plans[i] : null;
        const canAct = !b.carded && !b.stunned;
        const pillGuarded = canAct && (isHome ? (planning ? Boolean(plan?.guard) : state.phase === 'play' && Boolean(b.guarding)) : (state.phase === 'play' && Boolean(b.guarding)));
        const pillAimed = canAct && isHome && planning && !pillGuarded && plan?.power > 0;
        const stateKind = b.carded ? 'carded'
          : b.stunned ? 'stunned'
          : pillGuarded ? (b.ironGuard ? 'iron-guard' : 'guard')
          : pillAimed ? 'aimed'
          : '';
        const pillState = $(`portrait-state-${i}`);
        if (pillState) {
          pillState.hidden = !stateKind;
          if (pillState.dataset.state !== stateKind) {
            pillState.dataset.state = stateKind;
            if (stateKind === 'carded') {
              const cardMark = document.createElement('span');
              cardMark.className = 'portrait-state-card';
              pillState.replaceChildren(cardMark);
            } else if (stateKind === 'stunned') {
              pillState.replaceChildren(gameUi.icon('sparkles'));
            } else if (stateKind === 'guard' || stateKind === 'iron-guard') {
              pillState.replaceChildren(gameUi.icon('shield'));
            } else if (stateKind === 'aimed') {
              pillState.replaceChildren(gameUi.icon('check'));
            } else {
              pillState.replaceChildren();
            }
          }
        }
        const stateLabel = stateKind === 'carded' ? 'Yellow card'
          : stateKind === 'stunned' ? 'Stunned'
          : stateKind === 'iron-guard' || stateKind === 'guard' ? 'Guarding'
          : stateKind === 'aimed' ? 'Move planned'
          : '';
        const move = b.carded ? 'Card' : b.stunned ? 'Stun' : pillGuarded ? 'Guard' : pillAimed ? 'Aim' : planning ? 'Coast' : '';
        if (pill.dataset.move !== move) pill.dataset.move = move;
        const ubuName = state.fieldView.entries[i]?.model?.parts?.fullName || `Ubu ${i + 1}`;
        pill.setAttribute('aria-label', [ubuName, !classicMode() && `${superTitle} ${statusText}`, stateLabel || (planning && isHome ? 'Coasting' : '')].filter(Boolean).join(' · '));
      }
    });
    const hudSuperBtn = $('stadium-super-btn');
    syncHudPhase(charged);
    // A lesson gives supers only to the ubus it teaches with: the others show no super button (not a "Stalwart 0%").
    hudSuperBtn?.parentElement.classList.toggle('no-super', Boolean(state.touring && curB && !curB.equippedSuper));
    if (hudSuperBtn && curB) {
      const s = curB.equippedSuper || P.SUPERS[0];
      const sName = s.displayName || s.name;
      if (!superHintSeen && !state.demo && !state.theater && !classicMode() && planning && ububallMatch.superAvailable(fieldPhysics(), curB) && !curB.superArm && knobEditable(state.selected)) {
        superHintSeen = true;
        superHintFor = curB;
        try { localStorage.setItem('ububall-super-hint', 'seen'); } catch {}
      }
      if (!planning || curB.superArm) superHintFor = null;
      const hint = $('super-ready-hint');
      hint.hidden = superHintFor !== curB;
      if (!hint.hidden) hint.textContent = 'Super ready';
      const masteryBonus = s.copies > 1 ? ` (+${(s.bonusTicks / 240).toFixed(1)}s duration, +${s.bonusRefund}% refund)` : '';
      hudSuperBtn.dataset.tip = `${sName}: ${s.desc}${masteryBonus}`;
      const canArm = planning && (ububallMatch.superAvailable(fieldPhysics(), curB)) && knobEditable(state.selected);
      hudSuperBtn.disabled = !canArm;
      hudSuperBtn.setAttribute('aria-pressed', String(Boolean(curB.superArm)));
      hudSuperBtn.classList.toggle('armed', Boolean(curB.superArm));
      const pct = Math.floor(curB.meter || 0) + '%', status = curB.carded ? 'Carded' : curB.stunned ? 'Stunned' : curB.superArm ? 'Armed' : canArm ? 'Arm' : pct;
      // Put the first ready cue in the action slot, clear of Guard, Undo and Reset.
      // Keep long names at their normal size. Their rank shares the meter line.
      const rank = sName.length > 10 ? sName.slice(s.name.length).trim() : '';
      const action = !hint.hidden ? 'Ready' : canArm && !curB.superArm ? '' : status;
      $('super-rank').textContent = rank;
      $('super-status').textContent = action;
      $('super-action').hidden = !rank && !action;
      $('super-title').textContent = rank ? s.name : sName;
      $('super-charge').style.width = canArm ? '0' : pct;
      hudSuperBtn.setAttribute('aria-label', [sName, status].join(' · '));
    }
    renderKnobs();
    if (statDrawer.matches(':popover-open')) updateStatDrawer(Number(statDrawer.dataset.player));
    const watchActive = cpuWatch && state.phase !== 'over';
    if ($('cpu-watch-sim')) $('cpu-watch-sim').hidden = !(watchActive && state.tournamentMatch);
    if ($('cpu-watch-leave')) {
      $('cpu-watch-leave').hidden = !watchActive;
      $('cpu-watch-leave').querySelector('span').textContent = state.tournamentMatch ? 'Back to bracket' : 'Back to home';
    }
    if (state.online?.active) {
      $('launch').disabled = state.phase !== 'plan';
      $('launch-label').textContent = ['plan', 'play'].includes(state.phase) ? 'Lock in' : 'Waiting';
      $('new-match').disabled = true;
      $('launch').hidden = state.online.spectating || state.phase === 'over';
    } else {
      $('launch').hidden = watchActive;
    }
    if (state.online?.active) ububallLive.sync(state, i => { if (ownsUbu(i)) { state.selected = i; sync(); draw(); } });
    hud.dress();
    if (bench?.rec) bench.rec.syncMs += (performance.now() - _tSync);
  }
  // A sidebar card's portrait opens that ubu's stats in a drawer from its team's side of the screen.
  // Light dismiss closes it; tapping the same portrait again leaves it closed.
  const statDrawer = Object.assign(document.createElement('aside'), { className: 'stat-drawer', popover: 'auto' });
  state.statDrawer = statDrawer;
  document.body.append(statDrawer);
  let drawerClosed = { player: -1, at: 0 };
  statDrawer.addEventListener('toggle', event => {
    if (event.newState === 'closed') drawerClosed = { player: Number(statDrawer.dataset.player), at: performance.now() };
  });
  function cardPortrait(entry, i) {
    const portrait = document.createElement('button'); portrait.type = 'button'; portrait.className = 'card-portrait';
    portrait.setAttribute('aria-label', `Stats for ${entry.model.parts.fullName}`);
    portrait.append(ubuRender.spriteImg ? ubuRender.spriteImg(entry.model, 'ball-thumb', 256) : ubuRender(entry.model, 'ball-thumb'));
    portrait.onclick = () => openStatDrawer(i);
    return portrait;
  }
  const archetypeOfModel = model => (typeof ubuArchetype !== 'undefined' && model ? ubuArchetype.format(model) : '');
  function updateStatDrawer(i) {
    const daze = statDrawer.querySelector('.scout-daze'), skater = state.fieldView.bodies?.[i];
    if (daze) {
      daze.hidden = !skater?.daze;
      if (!daze.hidden) {
        const slow = fieldPhysics().dazeSlow(skater);
        daze.textContent = slow ? `Dazed · Next launch ${Math.round(slow * 100) || '<1'}% slower` : 'Daze · No speed loss';
      }
    }
    const card = $('stat-drawer-super');
    if (!card || Number(card.dataset.player) !== i) return;
    const body = state.fieldView.bodies?.[i];
    const meterVal = Math.max(0, Math.min(100, body?.meter || 0));
    card.classList.toggle('armed', Boolean(body?.superArm));
    card.classList.toggle('ready', !body?.superArm && meterVal >= 100);
    const fill = $('stat-drawer-super-fill');
    if (fill) setMeterFill(fill, meterVal);
    const pct = $('stat-drawer-super-pct');
    if (pct) pct.textContent = formatDrawerSuperStatus(body);
  }
  function renderDrawerSuperCard(entry, i) {
    if (classicMode()) return null;
    const body = state.fieldView.bodies?.[i];
    const rawAbility = body?.equippedSuper || entry?.equippedSuper;
    const ability = rawAbility && rawAbility.copies != null
      ? rawAbility
      : resolveEquippedSuper({ ...entry, equippedSuper: rawAbility }, i);
    if (!ability) return null;
    const meterVal = Math.max(0, Math.min(100, body?.meter || 0));
    const card = document.createElement('div');
    card.id = 'stat-drawer-super';
    card.className = 'stat-drawer-super';
    card.dataset.player = i;
    card.classList.toggle('armed', Boolean(body?.superArm));
    card.classList.toggle('ready', !body?.superArm && meterVal >= 100);
    const top = document.createElement('div');
    top.className = 'stat-drawer-super-head';
    const icon = document.createElement('img');
    icon.className = 'stat-drawer-super-icon';
    icon.src = ability.icon || P.SUPERS[0].icon;
    icon.alt = '';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'stat-drawer-super-title';
    const name = document.createElement('strong');
    name.textContent = ability.displayName || ability.name;
    const pct = document.createElement('span');
    pct.id = 'stat-drawer-super-pct';
    pct.className = 'super-pct';
    pct.textContent = formatDrawerSuperStatus(body);
    titleWrap.append(name, pct);
    const track = document.createElement('div');
    track.className = 'super-meter-track';
    const fill = document.createElement('i');
    fill.id = 'stat-drawer-super-fill';
    fill.className = 'super-meter-fill';
    setMeterFill(fill, meterVal);
    track.append(fill);
    const main = document.createElement('div');
    main.className = 'stat-drawer-super-main';
    main.append(titleWrap, track);
    top.append(icon, main);
    const desc = document.createElement('p');
    desc.className = 'stat-drawer-super-desc';
    desc.textContent = ability.desc || '';
    card.append(top, desc);
    if (ability.copies > 1) {
      const mastery = document.createElement('small');
      mastery.className = 'stat-drawer-super-mastery';
      mastery.textContent = `Mastery (${ability.copies}×): +${(ability.bonusTicks / 240).toFixed(1)}s duration · +${ability.bonusRefund}% meter refund`;
      card.append(mastery);
    }
    return card;
  }
  function openStatDrawer(i) {
    if (drawerClosed.player === i && performance.now() - drawerClosed.at < 400) return;
    const entry = state.fieldView.entries[i], close = document.createElement('button');
    close.type = 'button'; close.className = 'icon-button'; close.setAttribute('aria-label', 'Close stats'); close.append(gameUi.icon('x'));
    close.onclick = () => statDrawer.hidePopover();
    const titles = document.createElement('div'); titles.className = 'card-titles';
    const sideText = $(i < leftCountOfView() ? 'home-label' : 'opponent-label').textContent;
    const archText = archetypeOfModel(entry?.model);
    titles.append(Object.assign(document.createElement('strong'), { textContent: entry.model.parts.fullName }),
      Object.assign(document.createElement('small'), { textContent: [archText, sideText].filter(Boolean).join(' · ') }));
    const head = document.createElement('div'); head.className = 'stat-drawer-head';
    head.append(ubuRender.spriteImg ? ubuRender.spriteImg(entry.model, 'stat-drawer-art', 256) : ubuRender(entry.model, 'stat-drawer-art'), titles, close);
    const superCard = renderDrawerSuperCard(entry, i);
    const box = renderStatsBox(state.stats[i] || entry.model.stats || {});
    statDrawer.dataset.player = i; statDrawer.dataset.side = i < leftCountOfView() ? 'home' : 'away';
    const daze = Object.assign(document.createElement('strong'), { className: 'scout-daze' });
    statDrawer.replaceChildren(head, daze, ...(superCard ? [superCard] : []), box);
    updateStatDrawer(i);
    if (!statDrawer.matches(':popover-open')) statDrawer.showPopover();
  }
  // Both teams beside the rink, or open ice. Each device remembers the choice.
  function showSidebars(shown) { document.body.classList.toggle('sidebars-hidden', !shown); }
  // The former sidebar setting was written on every load, even without a user choice.
  if (!inDiscord) showSidebars(storedIs('ububall.hud-layout', 'bench'));
  $('setting-hud').onclick = event => {
    const hidden = document.body.classList.contains('sidebars-hidden'), picked = clickedSettingValue(event), bench = picked ? picked === 'bench' : hidden;
    showSidebars(bench);
    try { localStorage.setItem('ububall.hud-layout', bench ? 'bench' : 'open'); } catch {}
    showViewSettings();
    fitHud();
    state.layoutDirty = true;
    draw();
  };
  // Selects the planner's ubu at `pos` in their own order, wrapping round.
  function selectUbu(pos) {
    const own = plannerIndices(), n = own.length;
    if (!(n > 0)) return;
    state.selected = own[((pos % n) + n) % n];
    sync(); draw();
  }
  // Home names your whole team in full, or where one of them has no room for that, by their first names.
  const lineupFit = new ResizeObserver(([{ target }]) => {
    target.removeAttribute('data-first');
    target.toggleAttribute('data-first', [...target.querySelectorAll('strong')].some(name => name.scrollWidth > name.clientWidth || name.scrollHeight > name.clientHeight + 2));
  });
  function buildTeam() {
    if (statDrawer.matches(':popover-open')) statDrawer.hidePopover();
    const leftCount = leftCountOfView();
    const skaterCount = state.fieldView.entries.length;
    state.fieldEffects.materialEmitters = createMaterialEmitters(state.fieldView.entries, materialStyles);
    $('team').replaceChildren();
    $('home-lineup').replaceChildren();
    if ($('cpu-team')) $('cpu-team').replaceChildren();
    state.fieldView.entries.forEach((entry, i) => {
      if (entry.model && entry.model.stats) state.stats[i] = classicMode() ? normalStats() : { ...entry.model.stats };
    });
    state.skaters = mountSkaterSprites($('skaters'), state.fieldView.entries, ubuRender, () => draw());
    // Each side's column holds its cards: the ubus planned here get the controls, the rest are read-only.
    const column = i => i < leftCount ? $('team') : $('cpu-team');
    state.fieldView.entries.forEach((entry, i) => {
      if (!plansHere(i) || !column(i)) return;
      const button = document.createElement('div'); button.className = 'team-card plan-card'; button.id = `player-${i}`; button.dataset.index = i;
      const select = document.createElement('button'); select.type = 'button'; select.className = 'card-select';
      const titles = document.createElement('div'); titles.className = 'card-titles';
      const strong = document.createElement('strong'); strong.textContent = entry.model.parts.fullName;
      strong.dataset.tip = strong.textContent;
      const small = document.createElement('small'); small.textContent = archetypeOfModel(entry.model) || 'Idle';
      select.append(strong, small);
      const shield = document.createElement('button'); shield.type = 'button'; shield.className = 'card-guard guard-toggle';
      shield.setAttribute('aria-label', 'Guard with ' + entry.model.parts.fullName);
      shield.append(gameUi.icon('shield'));
      shield.onclick = () => toggleGuard(i);
      titles.append(select, shield);
      const header = document.createElement('div'); header.className = 'card-header';
      header.append(cardPortrait(entry, i), titles);
      button.append(header, renderSuperPanel(i));
      select.onclick = () => { if (!ownsUbu(i)) return; state.selected = i; sync(); draw(); };
      column(i).append(button);
    });
    const lineupEntries = state.demo ? demoTeams[state.lastCpuSetup?.side ?? 0].slice(0, state.lastCpuSetup?.team.length ?? 3)
      : state.fieldView.entries.slice(0, leftCount);
    updateTeamTitle(lineupEntries);
    lineupEntries.forEach((entry, i) => {
      const lineup = document.createElement('div'); lineup.className = 'home-ubu';
      const homeArch = archetypeOfModel(entry.model);
      lineup.append(ubuRender.spriteImg ? ubuRender.spriteImg(entry.model, 'home-ubu-art', 256) : ubuRender(entry.model, 'home-ubu-art'),
        node('strong', {}, ...nameParts(entry.model.parts.fullName)),
        ...(homeArch ? [Object.assign(document.createElement('span'), { className: 'home-ubu-archetype', textContent: homeArch })] : []));
      const superInfo = classicMode() ? null : entry.equippedSuper || resolveEquippedSuper(entry, i);
      if (superInfo) {
        const superLabel = document.createElement('small');
        superLabel.append(Object.assign(document.createElement('img'), { src: superInfo.icon, alt: '' }), superInfo.displayName || superInfo.name);
        lineup.append(superLabel);
      }
      $('home-lineup').append(lineup);
    });
    lineupFit.disconnect(); lineupFit.observe($('home-lineup'));
    if ($('cpu-team')) {
      state.fieldView.entries.forEach((entry, i) => {
        if (plansHere(i)) return;
        const card = document.createElement('div'); card.className = 'team-card cpu-card'; card.id = `player-${i}`;
        const header = document.createElement('div'); header.className = 'card-header';
        const titles = document.createElement('div'); titles.className = 'card-titles';
        const strong = document.createElement('strong'); strong.textContent = entry.model.parts.fullName;
        strong.dataset.tip = strong.textContent;
        const small = document.createElement('small'); small.className = 'away'; small.textContent = archetypeOfModel(entry.model) || sideName(i < leftCount ? 0 : 1);
        const name = document.createElement('div'); name.className = 'card-select'; name.append(strong, small);
        const shield = document.createElement('span'); shield.className = 'card-guard'; shield.hidden = true;
        shield.setAttribute('role', 'img'); shield.setAttribute('aria-label', 'Guarding'); shield.append(gameUi.icon('shield'));
        titles.append(name, shield);
        header.append(cardPortrait(entry, i), titles);
        card.append(header, renderSuperPanel(i));
        column(i).append(card);
      });
    }
    const portraitRoster = $('portrait-roster');
    if (portraitRoster) {
      rosterKey = null;
      hudOwn.replaceChildren(); hudOthers.replaceChildren();
      const makeGroup = (side, start, count) => {
        const group = document.createElement('div');
        group.className = `portrait-roster-group ${side}`;
        group.style.setProperty('--count', count);
        state.fieldView.entries.slice(start, start + count).forEach((entry, offset) => {
          const i = start + offset;
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.id = `portrait-pill-${i}`;
          pill.className = 'portrait-pill';
          pill.dataset.team = side;
          pill.dataset.name = entry.model.parts.fullName;
          pill.style.setProperty('--meter', '0%');
          const ring = document.createElement('span');
          ring.className = 'portrait-pill-ring';
          ring.append(ubuRender.spriteImg ? ubuRender.spriteImg(entry.model, 'portrait-pill-art', 96) : ubuRender(entry.model, 'portrait-pill-art'));
          const superImg = document.createElement('img');
          superImg.id = `portrait-super-${i}`;
          superImg.className = 'portrait-pill-super';
          const initialSuper = entry.equippedSuper || resolveEquippedSuper(entry, i);
          superImg.src = initialSuper?.icon || 'assets/00_stalwart.png';
          superImg.alt = initialSuper?.displayName || initialSuper?.name || '';
          const stateBadge = document.createElement('span');
          stateBadge.id = `portrait-state-${i}`;
          stateBadge.className = 'portrait-pill-state';
          stateBadge.setAttribute('aria-hidden', 'true');
          stateBadge.hidden = true;
          pill.append(ring, superImg, stateBadge);
          pill.onclick = () => {
            if (ownsUbu(i) && state.phase === 'plan' && !state.theater && !state.online?.spectating && state.selected !== i) {
              selectUbu(plannerIndices().indexOf(i));
              return;
            }
            openStatDrawer(i);
          };
          group.append(pill);
        });
        return group;
      };
      portraitRoster.replaceChildren(makeGroup('home', 0, leftCount), makeGroup('away', leftCount, Math.max(0, skaterCount - leftCount)));
    }
  }
  function fitStadium() {
    if (!stageArea || !rinkStage || !rinkWrap) return;
    if (!state.fieldView.portrait && !isMatchShot()) {
      state.visibleRinkHeight = 600;
      rinkStage.style.width = '';
      rinkStage.style.height = '';
      rinkWrap.style.width = '';
      rinkWrap.style.height = '';
      rinkWrap.style.top = '';
      rinkWrap.style.left = '';
      rinkWrap.style.transform = '';
      return;
    }

    let availW = stageArea.clientWidth || stadium?.clientWidth || 360;
    let availH = stageArea.clientHeight;

    if (!availH) {
      const vh = window.innerHeight || document.documentElement.clientHeight || 600;
      availH = state.fieldView.portrait ? Math.min(vh * 0.72, 680) : Math.min(vh * 0.8, 600);
    }

    availW = Math.max(120, availW);
    // Only the controls take space. Live notices overlay the stage.
    const stageStyle = getComputedStyle(stageArea);
    if (document.body.dataset.liveGame) availH -= parseFloat(stageStyle.paddingTop) + parseFloat(stageStyle.paddingBottom);
    const visibleH = availH;
    availH = Math.max(120, availH);

    // Fit the playable view and trim only the vertical gutters in compact layouts.
    const cssVisibleH = Number(stageStyle.getPropertyValue('--visible-rink-height')) || 600;
    const rk = presenter?.worldRink?.() ?? presenter?.shownRink?.();
    const minVisibleH = rk?.frame?.h ? Math.min(600, Math.ceil(((rk.bottom - rk.top) + 16) / rk.frame.h * 600)) : 496;
    state.visibleRinkHeight = state.fieldView.portrait ? 600 : Math.max(cssVisibleH, minVisibleH);
    const scale = state.fieldView.portrait ? Math.min(availW / 600, availH / 1000) : Math.min(availW / 1000, availH / state.visibleRinkHeight);
    const stageW = Math.floor(scale * (state.fieldView.portrait ? 600 : 1000));
    const stageH = Math.floor(scale * (state.fieldView.portrait ? 1000 : 600));

    rinkStage.style.width = stageW + 'px';
    rinkStage.style.height = stageH + 'px';
    // Keep the replay prompt inside the visible rink when the dock trims the gutters.
    rinkStage.style.setProperty('--rink-crop', Math.max(0, (stageH - visibleH) / 2) + 'px');

    if (state.fieldView.portrait) {
      rinkWrap.style.width = stageH + 'px';
      rinkWrap.style.height = stageW + 'px';
      rinkWrap.style.top = '50%';
      rinkWrap.style.left = '50%';
      rinkWrap.style.transform = 'translate(-50%, -50%) rotate(-90deg)';
    } else {
      rinkWrap.style.width = '100%';
      rinkWrap.style.height = '100%';
      rinkWrap.style.top = '';
      rinkWrap.style.left = '';
      rinkWrap.style.transform = '';
    }
  }
  // A mixed lineup: a bright ring follows each of the planner's ubus, turn and play alike. With a friend,
  // only the ubus being planned wear them. A side that is all one player's (every tournament match, a hand-over
  // game of whole teams) wears none: there is nothing to tell apart.
  const youMarkers = [];
  function updateYouMarker() {
    const live = state.mixed && state.shot === 'match' && !state.cameraMove && (!state.hotseat || state.phase === 'plan');
    const rink = state.fieldView.bodies;
    const bodies = live ? plannerIndices().map(i => rink[i]).filter(Boolean) : [], owned = bodies.length;
    // On a crowded side, name the few CPU teammates and the skater picked instead of repeating the same name.
    if (owned && bodies.every(b => b.team === bodies[0].team)) {
      const rest = rink.filter(b => b.team === bodies[0].team && !bodies.includes(b));
      if (!rest.length) bodies.length = 0;
      else if (owned >= 4 && rest.length < owned) bodies.push(...rest);
    }
    const name = state.hotseat ? hotseatPlanner()?.name ?? '' : 'You';
    const frame = bodies.length ? fieldPhysics().rink.frame : null, box = state.fieldBox;
    bodies.forEach((body, n) => {
      const marker = youMarkers[n] ||= Object.assign($('you-marker').cloneNode(true), { id: '' });
      if (!marker.isConnected) $('you-marker').after(marker);
      if (marker.hidden) marker.hidden = false;
      const cpu = n >= owned, picked = body === rink[state.selected];
      const label = cpu ? 'CPU' : bodies.length > owned && !picked ? '' : name;
      marker.classList.toggle('cpu', cpu);
      marker.classList.toggle('below', picked && !body.team && state.fieldView.portrait && state.firstTurnStep === 'aim');
      if (marker.textContent !== label) marker.firstElementChild.textContent = label;
      const center = stagePoint(body), radius = body.radius * (state.fieldView.portrait ? box.height : box.width) / frame.w;
      marker.style.transform = `translate(${center.x}px, ${center.y}px)`;
      marker.style.setProperty('--ubu-size', `${radius * 2}px`);
    });
    for (let n = bodies.length; n < youMarkers.length; n++) if (!youMarkers[n].hidden) youMarkers[n].hidden = true;
  }
  function draw() {
    const _tDraw = bench?.rec ? performance.now() : 0;
    // A board stretches a small rink to fill its place, so draw it at the size it is seen.
    state.renderZoom = Math.max(1, window.ububallPanels?.zoom ?? 1);
    if (state.layoutDirty && !state.fieldView.field) {
      const w0 = state.fieldView.canvas.clientWidth, h0 = state.fieldView.canvas.clientHeight;
      fitStadium();
      state.renderWidth = state.fieldView.canvas.clientWidth; state.renderHeight = state.fieldView.canvas.clientHeight;
      if (state.renderWidth !== w0 || state.renderHeight !== h0) { state.deviceWidth = 0; state.deviceHeight = 0; }
      measureField();
      state.layoutDirty = false;
      if (state.touring) tourUi.place(); // Its bubble comes out of an ubu, wherever that is now.
    }
    if (!state.fieldView.field) { positionSpinControl(); updateYouMarker(); }
    themeColors = presenter.getThemeColors();
    if (state.demo && state.phase === 'play' && !state.demoHeld && !state.cast && !state.fieldView.field) {
      const now = performance.now();
      if (!demoFrames.length || now - demoFrames.at(-1).time >= 32) {
        demoFrames.push({ time: now, pose: state.fieldView.bodies.map(({ x, y, rotation }) => ({ x, y, rotation })) });
        if (demoFrames.length > 90) demoFrames.shift();
      }
    }
    presenter.drawScene();
    if (!state.fieldView.field) {
      updateFoulInfo();
      updateAimLoupe();
    }
    if (bench?.rec) bench.rec.drawMs += (performance.now() - _tDraw);
  }
  // The cast: whoever is on the ice (demo, match or replay) can skate off and back without the game
  // knowing. Only displayed positions move, and each is put back exactly; while the cast is away the
  // ice is drawn empty.
  const CAST_SECONDS = .45, CAST_STAGGER = .05;
  function castPose(t) {
    const rk = presenter?.worldRink?.() || presenter?.shownRink?.() || { cx: 500, cy: 300, frame: { w: 1000, h: 600 } };
    const dist = Math.max(820, Math.hypot(rk.frame.w, rk.frame.h) * 0.65);
    const count = state.cast.bodies.length;
    const stagger = Math.min(CAST_STAGGER, 0.45 / Math.max(1, count - 1));
    state.cast.bodies.forEach((b, i) => {
      const home = state.cast.home[i] ??= { x: b.x, y: b.y, rotation: b.rotation }, shown = state.cast.shown[i];
      // The game moved this body (a new match, a simulation step): that is its place now.
      if (shown && (b.x !== shown.x || b.y !== shown.y)) { home.x = b.x; home.y = b.y; home.rotation = b.rotation; }
      const local = Math.max(0, Math.min(1, (t - i * stagger) / (1 - (count - 1) * stagger))), far = local * local * dist;
      const ox = home.x - rk.cx, oy = home.y - rk.cy, length = Math.hypot(ox, oy);
      b.x = home.x + (length > 1 ? ox / length : 0) * far; b.y = home.y + (length > 1 ? oy / length : -1) * far;
      b.rotation = home.rotation + local * local * (i % 2 ? -5 : 5);
      state.cast.shown[i] = { x: b.x, y: b.y };
    });
  }
  function castHome() {
    state.cast.bodies.forEach((b, i) => {
      const home = state.cast.home[i], shown = state.cast.shown[i];
      if (shown && b.x === shown.x && b.y === shown.y) { b.x = home.x; b.y = home.y; b.rotation = home.rotation; }
    });
    state.cast.shown = [];
  }
  function castTo(away) {
    const bodies = state.fieldView.bodies;
    if (state.cast && state.cast.bodies !== bodies) { cancelAnimationFrame(state.cast.frame); castHome(); state.cast = null; }
    if (!state.cast) {
      if (away === !!state.fieldView.castHidden) return;
      state.cast = { bodies, home: bodies.map(b => ({ x: b.x, y: b.y, rotation: b.rotation })), shown: [], t: away ? 0 : 1, frame: 0 };
    }
    cancelAnimationFrame(state.cast.frame);
    state.fieldView.castHidden = false; rinkWrap.classList.remove('cast-away');
    let last = performance.now();
    const step = now => {
      if (!state.cast) return;
      if (state.fieldView.bodies !== state.cast.bodies) { castTo(away); draw(); return; }
      const moved = reducedMotion.matches ? 1 : Math.min(.1, (now - last) / 1000) / CAST_SECONDS;
      last = now;
      state.cast.t = away ? Math.min(1, state.cast.t + moved) : Math.max(0, state.cast.t - moved);
      if (away ? state.cast.t < 1 : state.cast.t > 0) { castPose(state.cast.t); draw(); state.cast.frame = requestAnimationFrame(step); return; }
      castHome(); state.cast = null;
      state.fieldView.castHidden = away; rinkWrap.classList.toggle('cast-away', away);
      if (!away && state.demo && state.shot === 'home') {
        const kind = document.body.dataset.preview;
        if (kind) previewIce(kind);
        else { state.demoHeld = false; applyDemoSetup(); state.restLobby?.(); }
      }
      draw();
    };
    step(last);
  }
  // Replays (shared/ububall-replay.js): every match is recorded turn by turn and saved on this
  // device when it ends or is left. The library keeps the latest ububallReplay.KEEP of these
  // automatic saves that are not pinned; imports stay until deleted. Each entry holds the
  // .ububall file and a summary for the list, with names and scores in rink order.
  const replayStore = (() => {
    let db = null;
    const open = () => {
      if (!db) {
        db = new Promise((resolve, reject) => {
          if (typeof indexedDB === 'undefined' || !indexedDB) {
            reject(new Error('Replays cannot be saved in this browser.'));
            return;
          }
          const request = indexedDB.open('ububall', 1);
          request.onupgradeneeded = () => request.result.createObjectStore('replays', { keyPath: 'id', autoIncrement: true });
          request.onsuccess = () => {
            const handle = request.result;
            handle.onversionchange = () => { handle.close(); db = null; };
            handle.onclose = () => { db = null; };
            resolve(handle);
          };
          request.onerror = () => { db = null; reject(request.error || new Error('Replays cannot be saved in this browser.')); };
          request.onblocked = () => { db = null; reject(new Error('Replay storage is busy in another tab.')); };
        }).catch(error => {
          db = null;
          throw error;
        });
      }
      return db;
    };
    async function run(mode, work) {
      let handle = await open(), tx;
      try { tx = handle.transaction('replays', mode); }
      catch { db = null; handle = await open(); tx = handle.transaction('replays', mode); }
      const request = work(tx.objectStore('replays'));
      return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(request.result); tx.onerror = tx.onabort = () => reject(tx.error); });
    }
    return {
      // Ids rise with age, so adding one drops the oldest automatic saves beyond the limit.
      add: entry => run('readwrite', store => {
        const request = store.add(entry);
        store.getAll().onsuccess = event => event.target.result.filter(e => e.auto && !e.pinned).slice(0, -ububallReplay.KEEP).forEach(e => store.delete(e.id));
        return request;
      }),
      rememberMvp: entry => run('readwrite', store => {
        const read = store.get(entry.id);
        read.onsuccess = () => {
          if (read.result && !read.result.mvp) store.put({ ...read.result, mvp: entry.mvp });
        };
        return read;
      }),
      put: entry => run('readwrite', store => store.put(entry)),
      all: () => run('readonly', store => store.getAll()),
      get: id => run('readonly', store => store.get(id)),
      remove: id => run('readwrite', store => store.delete(id))
    };
  })();
  state.replayStore = replayStore;
  addEventListener('pagehide', () => {
    flushScheduledSave();
    if (state.recording && !state.demo && (state.online?.active || inDiscord)) saveRecording();
    presenter.dispose?.();
  });
  // Guides, remembered on this device and set from the pause menu or the replay viewer: Moves draws each
  // ubu's launch (its guard and armed super) from where the turn started; Trails draws the path each body
  // has taken this turn. In play, Moves shows while the turn plays and Trails until the next launch (not
  // across a goal); in replays, videos and share cards, both show for the turn on screen.
  const guides = { moves: false, trails: false };
  state.guides = guides;
  try { Object.assign(guides, JSON.parse(localStorage.getItem('ububall-guides') || '{}')); } catch {}
  function showGuides() {
    for (const key of ['moves', 'trails']) {
      $(`replay-${key}`).setAttribute('aria-pressed', String(Boolean(guides[key])));
      showSetting(`guide-${key}`, guides[key]);
    }
  }
  for (const key of ['moves', 'trails']) {
    $(`replay-${key}`).onclick = $(`guide-${key}`).onclick = () => {
      guides[key] = !guides[key];
      showGuides();
      try { localStorage.setItem('ububall-guides', JSON.stringify(guides)); } catch {}
      draw();
    };
  }
  showGuides();
  const theaterController = createReplayTheater({
    $,
    showTeamLabels,
    window,
    document,
    P,
    ubu,
    ububallMatch,
    ububallReplay,
    gameUi,
    state,
    presenter,
    // The newspaper about a replay closes with it.
    setTheater: next => {
      const prev = state.theater;
      state.theater = next;
      if (prev && prev !== next) {
        prev.viewer?.dispose();
        paper.close();
      }
    },
    playback: { ...ububallPlayback, runPlaybackTicks, syncViewBodies },
    actions: {
      viewFouls: (f, seat) => viewFouls(f, seat),
      openViewer: session => ububallViewer.open({ $, session, statsController, replays, theaterController, P, draw, dress: hud.dress, openSettings: () => pauseUI.openSheet('settings') }),
      leaveReplay: () => leaveReplay(),
      replayEvents: (turnObj, tick, sim) => replayEvents(turnObj, tick, sim),
      getReplayFx: () => replayFx,
      replayHitStop: th => replayHitStop(th),
      syncReplay: th => syncReplay(th),
      makeGuide: (sim, turnPlans, seat, gTurn, gScores) => makeGuide(sim, turnPlans, seat, gTurn, gScores),
      traceGuide: (sim, g) => traceGuide(sim, g),
      goalTab: (team, label, scorer) => goalTab(team, label, scorer),
      replayFileName: ububallReplays.fileName,
      downloadReplay: (file, recorded, title) => replays.download(file, recorded, title),
      clockNow: () => clockNow(),
      gameAudio: () => gameAudio(),
      classicMode: () => classicMode(),
      normalStats: () => normalStats(),
      idlePlan: i => idlePlan(i),
      resolveEquippedSuper: (entry, i) => resolveEquippedSuper(entry, i),
      kickoff: isNew => kickoff(isNew),
      buildTeam: () => buildTeam(),
      resetPlans: keep => resetPlans(keep),
      saveRecording: () => saveRecording(),
      saveActiveMatch: (st, opts) => saveActiveMatch(st, opts),
      stopDemo: () => stopDemo(),
      closeSummary: () => closeSummary(),
      endGoalReplay: () => endGoalReplay(),
      showMode: m => showMode(m),
      enterMatch: next => enterMatch(next),
      setShot: next => setShot(next),
      updateHome: () => updateHome(),
      say: msg => say(msg),
      sync: () => sync(),
      draw: () => draw()
    }
  });
  theaterController.bindEvents();
  const {
    isExporting, cancelExport, watchReplay, clearReplayViewer, endReplay,
    seekReplay, advanceReplay, updateReplayBar, playFromHere
  } = theaterController;
  const paper = ububallPaper.create({ $, gameUi, theater: theaterController, getThemeColors, drawRinkSurface, saveClip: clip => replays.save(clip) });
  const statsController = ububallStats.createStatsController({ $, state, theater: theaterController, paper, viewTally });
  const replays = ububallReplays.create({
    $, state, gameUi, theater: theaterController, statsController, replayStore, libraryEntry,
    actions: { matchInProgress, finishCpuMatch, closeFirstTurnGuide: () => closeFirstTurnGuide(), leaveReplay }
  });
  // Rematch: the finished match again, with the same teams, rules, sides, names and CPU level.
  function rematch() {
    const human = state.players.find(p => p.kind === 'human');
    const series = state.resultsSeries;
    newMatch(true, state.roster.map(selectedArtwork), { opponents: state.otherTeam.map(selectedArtwork), rules: state.fieldView.rules, side: state.hotseat ? 0 : human?.team ?? 0 });
    state.resultsSeries = series;
  }
  const { openMatchStats, openStats } = statsController;
  // Launch reveal with a count-in: the side already on screen (the planner's) locks in on the first beat,
  // the other side's arrows, guards and armed supers flip in on the second, and the skaters launch on
  // "go", 500 ms after the press, in every rule set including Pulse. Each beat knocks and pulses centre
  // ice. Reduced motion keeps the beats and the sound and shows each side without growing its arrows.
  const REVEAL_MS = 500, REVEAL_BEAT_MS = 250;
  const revealsLaunch = turnPlans => revealMoves && !state.demo && !state.theater && state.shot === 'match' &&
    turnPlans.some(p => p && (p.power > 0 || p.guard || p.superArm));
  function revealPlans(turnPlans) {
    const bodies = state.fieldView.bodies, owned = turnPlans.findIndex((p, i) => bodies[i] && ownsUbu(i));
    const first = owned >= 0 ? bodies[owned].team : 0;
    const arm = second => turnPlans.forEach((p, i) => { const b = bodies[i]; if (b && (b.team !== first) === second) b.superArm = Boolean(p.superArm); });
    arm(false);
    state.reveal = { plans: turnPlans, start: performance.now(), first, steady: owned >= 0 };
    state.phase = 'reveal'; sync(); say('Moves revealed.');
    const audio = gameAudio();
    for (const [beat, ms] of [[0, 0], [1, REVEAL_BEAT_MS], [2, REVEAL_MS]]) audio?.playCountIn?.({ beat, at: ms / 1000 });
    const pulse = beat => { state.fieldEffects.countBeat = { beat, t: 0 }; };
    pulse(0);
    const reveal = state.reveal;
    setTimeout(() => {
      if (state.reveal !== reveal) return;
      arm(true); pulse(1);
      if (reducedMotion.matches || typeof requestAnimationFrame !== 'function') draw();
    }, REVEAL_BEAT_MS);
    return new Promise(resolve => {
      const end = reveal.start + REVEAL_MS;
      const done = () => { if (state.phase === 'reveal') pulse(2); resolve(); };
      if (reducedMotion.matches || typeof requestAnimationFrame !== 'function') { draw(); setTimeout(done, REVEAL_MS); return; }
      const step = now => { draw(); if (state.phase === 'reveal' && now < end) requestAnimationFrame(step); else done(); };
      requestAnimationFrame(step);
    }).finally(() => { state.reveal = null; });
  }
  $('launch').onclick = async () => {
    if (state.online?.active) {
      if (state.phase === 'plan' && state.online.send(networkMoves(), true)) { state.phase = 'waiting'; state.drag = null; sync(); draw(); }
      return;
    }
    if (state.phase === 'over') {
      finishGoalReplay(); return;
    }
    gameAudio()?.getAudioContext();
    if (state.phase === 'goal') {
      if (state.postGoal) {
        const { physics, sim } = state.postGoal;
        physics.stop(sim); physics.stop(state.fieldView.bodies);
        state.postGoal = null;
      }
      stopFanfare(); gameAudio()?.stop();
      endGoalReplay();
      state.fieldView.bodies = kickoff(); state.turn++; state.phase = 'plan'; resetPlans(); say('Kickoff. Plan your next launches.');
      saveActiveMatch();
      draw(); return;
    }
    if (state.phase !== 'plan' || (state.tourLock && !state.tourLaunching)) return;
    cancelAutoIdleTurn();
    cancelAutoCpuTurn();
    // Give the first-time planner a chance to aim. A timed turn always goes on the whistle.
    if (state.firstTurnStep && state.firstTurnStep !== 'offer' && !state.touring) {
      const planned = plannerIndices().some(i => state.plans[i].power > 0 || state.plans[i].guard || state.fieldView.bodies[i].superArm);
      if (!planned && state.firstTurnStep !== 'coast' && !blitzMode()) {
        state.firstTurnStep = 'coast';
        updateFirstTurnGuide();
        return;
      }
      if (!ububallTour.loadProgress().done.length) state.tourOffer = { turn: state.turn, planned };
    }
    closeFirstTurnGuide(true);
    if (state.hotseat && ububallPlayback.planningOrder(state).some(id => id !== state.planner && !state.locked.includes(id))) { lockIn(); return; }
    const generation = state.cpuGeneration;
    stopGuardSettle();
    state.fieldEffects.guardSetTimes?.clear();
    state.drag = null;
    // Wait for any CPU player's search to finish; with none playing there is nothing to wait for.
    if (state.players.some(p => p.kind === 'cpu')) {
      state.phase = 'cpu-wait'; sync();
      say('CPU is finishing its plan…');
      await Promise.all([state.cpuReady, planTeammates()]);
      if (state.demo && state.demoHeld) {
        try { await demoWait(state.demoRun, 0); } catch (error) { if (error === DEMO_STOP) return; throw error; }
      }
      if (generation !== state.cpuGeneration || state.phase !== 'cpu-wait' || state.online?.active) return;
    }
    if ($('field-spin').contains(document.activeElement)) document.activeElement.blur();
    gameAudio()?.stop();
    state.drag = null;
    const layout = matchLayout();
    // Every player's plans, in skater order; a human arms a super on its shown body.
    const turnPlans = ububallMatch.validatePlans(state.plans.slice(0, layout.skaters).map((p, i) => ({ ...p, superArm: Boolean((ownsUbu(i) && state.fieldView.bodies[i]?.superArm) || p.superArm) })), layout.skaters);
    preplanNextTurn(turnPlans);
    if (revealsLaunch(turnPlans)) {
      await revealPlans(turnPlans);
      if (generation !== state.cpuGeneration || state.phase !== 'reveal' || state.online?.active) return;
    }
    state.fieldView.bodies.slice(0, layout.skaters).forEach(b => { b.superArm = false; });
    if (state.tourTurn) { state.tourTurn.plans = turnPlans; if (!state.tourLaunching) tourUi.makeWay(); }
    if (state.demo && !state.roundTurns) demoFrames.length = 0;
    recordSegment(state.simBodies, turnPlans); beginGuide(state.simBodies, turnPlans, 0);
    if (state.recording) ububallReplay.addTurn(state.recording, { turn: state.turn, scores: state.scores, fouls: state.fouls, bodies: state.simBodies, plans: turnPlans, clock: state.matchTicks, overtime: state.matchOvertime });
    saveActiveMatch({ bodies: state.simBodies, turnPlans });
    startPresentedTurn(fieldPhysics(), state.simBodies, turnPlans, liveFx.super, liveFx.launch);
    syncViewBodies(state.simBodies, 0);
    state.elapsed = state.accumulator = 0; state.phase = 'play'; sync(); say('Turn in motion…');
    if (!state.demo && state.shot === 'match' && !(pulseMode() && state.roundTurns > 0)) banner('Launch!', 800, 'launch');
  };
  const { cancelScheduledSave, flushScheduledSave, scheduleSaveActiveMatch } = bindSpinSlider({ state });
  for (const [id, delta] of [['spin-less', -.1], ['spin-more', .1]]) {
    $(id).onclick = () => {
      if (!knobEditable(state.selected)) return;
      const prevSpin = state.plans[state.selected].spin || 0;
      const nextSpin = Math.max(-1, Math.min(1, Math.round((prevSpin + delta) * 10) / 10));
      rememberMove(state.selected);
      state.plans[state.selected].spin = nextSpin; state.plans[state.selected].guard = false;
      if (Math.abs(nextSpin - prevSpin) > 1e-4) {
        const b = state.fieldView.bodies[state.selected];
        const center = (Math.abs(prevSpin) > 0.005 && Math.abs(nextSpin) <= 0.005) || (prevSpin * nextSpin < 0);
        gameAudio()?.playSpinTick?.(b ? { spin: center ? 0 : nextSpin, center, x: b.x, y: b.y } : { spin: center ? 0 : nextSpin, center });
      }
      sync(); draw();
      saveActiveMatch();
    };
  }
  // Guarding replaces the launch and brakes the ubu. The arrow stays (faded), so clearing guard
  // brings the launch back.
  let guardSettleRaf = 0;
  function stopGuardSettle() {
    if (guardSettleRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(guardSettleRaf);
    }
    guardSettleRaf = 0;
  }
  function animateGuardSettle() {
    guardSettleRaf = 0;
    if (document.hidden || state.phase !== 'plan' || reducedMotion.matches) {
      presenter.pruneGuardSetTimes?.();
      return;
    }
    const active = presenter.pruneGuardSetTimes ? presenter.pruneGuardSetTimes() : Boolean(state.fieldEffects.guardSetTimes?.size);
    draw();
    if (active && presenter.pruneGuardSetTimes?.() && typeof requestAnimationFrame === 'function') {
      guardSettleRaf = requestAnimationFrame(animateGuardSettle);
    }
  }
  function toggleGuard(i) {
    if (state.fieldView.rules.settings.mechanics?.guard.enabled === false) return;
    if (!knobEditable(i)) return;
    rememberMove(i);
    const nextGuard = !state.plans[i].guard;
    state.plans[i] = { ...state.plans[i], guard: nextGuard };
    presenter.triggerGuardToggle?.(i, nextGuard);
    sync(); draw();
    if (!guardSettleRaf && !document.hidden && !reducedMotion.matches && presenter.pruneGuardSetTimes?.() && typeof requestAnimationFrame === 'function') {
      guardSettleRaf = requestAnimationFrame(animateGuardSettle);
    }
    saveActiveMatch();
  }
  // A pointer edit returns shortcuts to the rink. Tab and assistive activation
  // keep focus on the button so Enter and Space still operate it.
  $('plan-bar').addEventListener('click', e => {
    const key = e.target.closest('.shot-buttons button, #stadium-super-btn, #hud-own button');
    if (e.detail && key && key === document.activeElement) key.blur();
  });
  $('shot-guard').onclick = () => toggleGuard(state.selected);
  $('shot-reset').onclick = () => {
    if (!knobEditable(state.selected)) return;
    rememberMove(state.selected);
    state.plans[state.selected] = idlePlan(state.selected);
    state.fieldView.bodies[state.selected].superArm = false;
    sync(); draw();
    saveActiveMatch();
  };
  const liveSim = () => state.postGoal?.sim ?? state.simBodies;
  const liveView = cb => toViewBody(cb, liveSim(), 0);
  const syncLive = () => (typeof syncTickBodies === 'function' ? syncTickBodies(liveSim(), 0) : syncViewBodies(liveSim(), 0));
  const liveFx = {
    collide: contact => { state.tourTurn?.contacts.collide(contact); syncLive(); handleCollision({ ...contact, a: liveView(contact.a), b: liveView(contact.b) }); },
    wall: (body, velocity, wallType, nx, ny, rimmed = false, spinBite = 0, counterScuff = 0) => { state.tourTurn?.contacts.wall(body, velocity, wallType, nx, ny, rimmed); syncLive(); handleWall(liveView(body), velocity, wallType, nx, ny, rimmed, spinBite, counterScuff); },
    shockwave: (source, radius, type = null) => { syncLive(); handleShockwave(liveView(source), radius, type); },
    super: (key, stage, body, target = null) => { syncLive(); handleSuper(key, stage, liveView(body), target ? liveView(target) : null); },
    launch: (body, idx, kind, preVx, preVy, postVx, postVy, strength) => { syncLive(); handleLaunch(liveView(body), idx, kind, preVx, preVy, postVx, postVy, strength); }
  };
  state.liveFx = liveFx;
  const replaySkip = $('skip-goal-replay');
  state.replaySkip = replaySkip;
  replaySkip.onclick = async () => {
    if (!state.goalReplay || state.demo) return;
    if (state.online?.active) {
      try { await state.online.skipReplay(); } catch (error) { say(error.message); }
    } else if (state.phase === 'over') finishGoalReplay();
    else $('launch').click();
  };
  function finishGoalReplay() {
    state.postGoal = null;
    endGoalReplay();
    stopFanfare();
    gameAudio()?.stop();
    openSummary();
  }
  const { postGoalState, frame, wakeFrame } = createFrameLoop({ state });
  state.postGoalState = postGoalState;
  // The team screen: positions in kickoff formation (Back/Top/Bottom for 3v3, Slot 1..N for custom counts),
  // each with its ubu and equipped super. Picks fill empty positions in order; once full, a pick replaces
  // the selected position. Empty slots in Custom games can be filled with temporary match-only ubus.
  const POSITIONS = ['Back', 'Top', 'Bottom'];
  function slotLabel(i) {
    let count = state.draft.length;
    if (boardSetup()) {
      const side = setupSideIndex(), lineup = board.lineup(side);
      const n = lineup.findIndex(s => s.i === board.humans(side)[i]?.i);
      if (n >= 0) { i = n; count = lineup.length; }
    }
    return count === 3 ? POSITIONS[i] : count === 1 ? 'Solo' : i === 0 ? 'Back' : 'Slot ' + (i + 1);
  }
  const canDrag = matchMedia('(pointer: fine)').matches;
  const node = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
  const teamLocked = () => state.setupFor === 'lobby' && Boolean(state.lobbyView?.ready);
  const fixedTeam = () => state.setupFor === 'lobby' ? Boolean(state.lobbyView?.guestTeam) : !signedIn();
  const setupClassic = () => state.setupFor === 'lobby' && state.lobbyView
    ? ububallMatch.rule(state.lobbyView.state.mode, 'classic')
    : (customOn() ? !rulesEditor.settings()?.supers?.enabled : !ububallMatch.supersOn(ububallRules.builtIn(chosenMode())));
  const desiredTeamSize = () => {
    if (state.setupFor === 'lobby') return 3;
    if (managing() || state.setupFor === 'tournament') return state.draft.length || 3;
    if (boardSetup()) return board.humans(state.setupSide ? 1 : 0).length;
    const side = state.setupSide ? 1 : 0;
    if (customOn()) return rulesEditor.settings()?.roster?.[side ? 'right' : 'left']?.count ?? 3;
    return ububallMatch.rosterLayout(ububallRules.builtIn(chosenMode())).counts[side];
  };
  const hotseatSetup = () => state.setupFor === 'cpu' && state.setupKind === 'hotseat';
  const boardSetup = () => state.setupFor === 'cpu';
  // A guest in an online room has the ubus the room gave them.
  const roomGuestPool = () => state.roomView?.guestTeam ? lobbyEntries(state.roomView.guestTeam) : null;
  // The team of the side not being chosen right now, whose ubus this side cannot take.
  const otherDraft = () => boardSetup() && board.humans(state.setupSide ? 0 : 1).length ? [...(state.setupDrafts[state.setupSide ? 0 : 1] || []), ...state.setupBench[state.setupSide ? 0 : 1]] : null;
  const sidePool = () => roomGuestPool() ?? (boardSetup() && state.setupSide ? amethystPool : nextGuestPool ?? guestPool);
  function syncDraftSize(count = desiredTeamSize()) {
    if (boardSetup() && count === 0) { state.draft = []; rosterSlot = 0; return; }
    const target = Math.max(1, Math.min(8, Number(count) || 3));
    if (state.draft.length === target && !fixedTeam()) return;
    const next = [];
    const usedKeys = new Set((otherDraft() || []).map(entry => entry?.key).filter(Boolean));
    for (let i = 0; i < Math.min(state.draft.length, target); i++) {
      const entry = state.draft[i];
      if (entry?.model) { next.push(entry); usedKeys.add(entry.key); }
      else next.push(null);
    }
    if (next.length < target) {
      if (fixedTeam()) {
        for (let i = next.length; i < target; i++) next.push(sidePool()[i] || starterEntries('guest', 'Guest ubu', target)[i]);
      } else {
        const ownedPool = signedIn()
          ? ubuList.view(ubuList.items(), { sort: 'favorite' }).filter(item => item.model && !usedKeys.has(item.serial)).map(entryFor)
          : [];
        let oi = 0;
        let fillers = null;
        for (let i = next.length; i < target; i++) {
          if (oi < ownedPool.length) {
            next.push(ownedPool[oi++]);
          } else {
            fillers ||= starterEntries('filler', 'Temporary ubu', target);
            next.push({ ...fillers[i], key: `filler-${i}`, temporary: true });
          }
        }
      }
    }
    if (fixedTeam()) {
      for (let i = 0; i < target; i++) if (!next[i]) next[i] = sidePool()[i] || starterEntries('guest', 'Guest ubu', target)[i];
    }
    state.draft = next;
    if (rosterSlot >= target) rosterSlot = Math.max(0, target - 1);
  }
  function setupRosterProblems(rules, team = state.draft) {
    if (!rules) return [];
    const L = ububallMatch.rosterLayout(rules);
    const equal = ububallMatch.equalStats(rules);
    const W = ububallMatch.physics(P, rules), baseRadius = W.option('ubu.radius', ububallRules.UBU_RADIUS);
    const radiusOf = e => equal ? baseRadius : baseRadius * W.multiplier(e?.model?.stats?.size ?? 127);
    const side = state.setupSide ? 1 : 0;
    if (boardSetup()) return ububallRules.problems(rules.settings, { radii: boardTeams().map(list => list.map(radiusOf)) });
    const mine = Array.from({ length: L.counts[side] }, (_, i) => radiusOf(team?.[i]));
    const cpu = Array.from({ length: L.counts[1 - side] }, () => radiusOf(null));
    return ububallRules.problems(rules.settings, { radii: side ? [cpu, mine] : [mine, cpu] });
  }
  const superBonus = s => s.copies > 1 ? ` (+${(s.bonusTicks / 240).toFixed(1)} s, +${s.bonusRefund}% meter refund)` : '';
  const nextEmpty = from => { const n = Math.max(1, state.draft.length); for (let i = 1; i <= n; i++) if (!state.draft[(from + i) % n]) return (from + i) % n; return from; };
  function changed(slot) {
    changedSlot = slot;
    rosterSlots();
    if (state.draft[slot]) ububallArcade.settle(slot);
  }
  function swapSlots(a, b) {
    if (a === b || teamLocked() || fixedTeam()) return;
    checkpoint();
    [state.draft[a], state.draft[b]] = [state.draft[b], state.draft[a]];
    rosterSlot = b; changed(state.draft[b] ? b : a);
  }
  // A pick for a position: a teammate already elsewhere trades places with what is there.
  function place(entry, slot = rosterSlot) {
    if (teamLocked() || fixedTeam() || !entry) return;
    $('roster-status').textContent = '';
    if (otherDraft()?.some(d => d?.key === entry.key)) {
      $('roster-status').textContent = `${entry.model.parts.fullName} plays for ${state.setupNames[state.setupSide ? 0 : 1]}.`;
      return;
    }
    const bench = state.setupBench[state.setupSide ? 1 : 0], onBench = bench.findIndex(d => d.key === entry.key);
    const other = state.draft.findIndex(d => d?.key === entry.key);
    if (intent === 'add') {
      if (other >= 0 || onBench >= 0 || state.draft.length + bench.length >= 8) return;
      checkpoint(); bench.push(entry); changeTab('bench');
      ububallArcade.lineup('seat');
      return;
    }
    if (other === slot) return;
    checkpoint();
    state.setupFillers[setupSideIndex()].delete(entry.key);
    if (other >= 0) [state.draft[other], state.draft[slot]] = [state.draft[slot], state.draft[other]];
    else if (onBench >= 0) {
      const incoming = bench[onBench], outgoing = state.draft[slot];
      if (outgoing && !state.setupFillers[setupSideIndex()].has(outgoing.key)) bench[onBench] = outgoing;
      else bench.splice(onBench, 1);
      state.draft[slot] = incoming;
    } else state.draft[slot] = entry;
    rosterSlot = state.draft.some(d => !d) ? nextEmpty(slot) : slot;
    changed(slot);
  }
  // A click on a teammate selects its position; any other ubu goes into the selected position.
  function choose(entry) {
    const other = state.draft.findIndex(d => d?.key === entry.key);
    if (teamLocked() || fixedTeam()) return;
    const candidate = state.draft[other] ?? benchOf().find(d => d.key === entry.key) ?? entry;
    if (intent === 'compare') compareWith(candidate);
    else if (other < 0 || intent === 'add') place(entry);
    else if (other !== rosterSlot) selectPosition(other);
  }
  function describe(key) {
    const at = state.draft.findIndex(d => d?.key === key), current = state.draft[rosterSlot];
    const part = (badge, on = false) => ({ badge, on, pressed: true, label: badge + ' on your team' });
    if (at >= 0) return part(slotLabel(at), at === rosterSlot);
    if (state.setupBench[state.setupSide ? 1 : 0].some(d => d.key === key)) return part('Bench');
    if (otherDraft()?.some(d => d?.key === key)) return part(state.setupNames[state.setupSide ? 0 : 1]);
    if (teamLocked() || fixedTeam()) return {};
    if (intent === 'add') return { label: 'Add to bench' };
    if (intent === 'compare') return { label: 'Compare with ' + slotLabel(rosterSlot) };
    return { label: current ? `Swap in for ${current.model.parts.fullName}` : `Put in ${slotLabel(rosterSlot)}` };
  }
  function entryForKey(key) {
    const item = ubuList.get(key);
    return item?.model ? entryFor(item) : null;
  }
  function slotView(entry, i, classic, locked, fixed) {
    const labelText = slotLabel(i), on = i === rosterSlot, movable = on && entry && !locked && !fixed && state.draft.length > 1;
    const slot = node('div', { className: 'formation-slot' });
    slot.classList.toggle('is-selected', on);
    slot.classList.toggle('is-empty', !entry);
    slot.classList.toggle('just-changed', i === changedSlot);
    // On the ice the slot is centred on the ubu's kickoff spot.
    const rules = chosenRules() ?? ububallRules.builtIn(classic ? 'classic' : 'standard');
    const W = ububallMatch.physics(P, rules);
    const side = state.setupSide ? 1 : 0;
    const spots = ububallMatch.kickoffSpots(W, rules)[side];
    const sp = spots?.[boardSetup() ? board.lineup(side).findIndex(s => s.i === board.humans(side)[i]?.i) : i] || P.kickoff()[side * 3 + i % 3];
    const f = W.rink.frame;
    slot.style.setProperty('--x', ((sp.x - f.x) / f.w) * 100 + '%');
    slot.style.setProperty('--y', ((sp.y - f.y) / f.h) * 100 + '%');
    // The selected ubu says where it plays. Pressing it again picks it up to trade places.
    const pick = node('button', { type: 'button', className: 'formation-pick' },
      entry ? ubuRender.spriteImg(entry.model, 'formation-art', 256) : node('span', { className: 'formation-art' }, gameUi.icon('plus')),
      node('strong', { className: 'formation-name' }, ...nameParts(entry?.model.parts.fullName ?? 'Empty')));
    if (on) pick.append(node('span', { className: 'formation-pos' }, intent === 'move' ? 'Swap with…' : labelText, ...(movable && intent !== 'move' ? [gameUi.icon('arrows-left-right')] : [])));
    pick.setAttribute('aria-pressed', String(on));
    pick.setAttribute('aria-label', `${labelText}: ${entry ? entry.model.parts.fullName : 'empty'}${movable ? intent === 'move' ? '. Pick who to swap with' : '. Press again to swap places' : ''}`);
    pick.onclick = () => selectPosition(i);
    slot.append(pick);
    if (entry && !classic) {
      const current = resolveEquippedSuper(entry, i);
      const button = node('button', { type: 'button', className: 'formation-super', disabled: locked },
        node('img', { src: current.icon, alt: '' }), node('span', { textContent: current.displayName }));
      button.dataset.tip = current.displayName + ': ' + current.desc + superBonus(current);
      button.setAttribute('aria-label', `Super for ${entry.model.parts.fullName}: ${current.displayName}. Change super`);
      button.onclick = () => { rosterSlot = i; changeTab('supers'); };
      slot.append(button);
    }
    // Desktop: drag ubus from the list onto a position, or positions onto each other.
    if (canDrag && !locked) {
      if (entry && !fixed) {
        pick.draggable = true;
        pick.addEventListener('dragstart', event => { event.dataTransfer.setData('application/x-ubu-slot', String(i)); event.dataTransfer.effectAllowed = 'move'; });
      }
      slot.addEventListener('dragover', event => {
        const types = event.dataTransfer.types;
        if (!types.includes('application/x-ubu-slot') && (fixed || !types.includes('application/x-ubu-key'))) return;
        event.preventDefault(); slot.classList.add('drop-target');
      });
      slot.addEventListener('dragleave', () => slot.classList.remove('drop-target'));
      slot.addEventListener('drop', event => {
        event.preventDefault(); slot.classList.remove('drop-target');
        const from = event.dataTransfer.getData('application/x-ubu-slot');
        if (from !== '') swapSlots(Number(from), i);
        else place(entryForKey(event.dataTransfer.getData('application/x-ubu-key')), i);
      });
    }
    return slot;
  }
  // A name that goes on two lines where one would make it small, broken as near its middle as its words allow.
  const inTwo = name => {
    const { length } = name, off = at => Math.abs(at - length / 2), [at] = [...name.matchAll(/ /g)].map(({ index }) => index).sort((a, b) => off(a) - off(b));
    return at ? [name.slice(0, at + 1), name.slice(at + 1)].map(textContent => node('span', { className: 'line', textContent })) : [name];
  };
  // A name whose words after the first can be left out.
  const nameParts = name => { const [first, ...rest] = name.split(' '); return [node('span', { textContent: first }), ...(rest.length ? [node('i', { textContent: ' ' + rest.join(' ') })] : [])]; };
  // Teams on the ice are drawn bigger than they play, as big as there is room for around the kickoff spots.
  const standing = (box, coins) => coins.map(coin => ({ x: parseFloat(coin.style.getPropertyValue('--x')) / 100 * box.clientWidth, y: parseFloat(coin.style.getPropertyValue('--y')) / 100 * box.clientHeight }));
  const touching = (at, art) => at.some((a, n) => at.some((b, m) => m > n && Math.hypot(a.x - b.x, a.y - b.y) < art * 1.2 + 6));
  // The plates level with it and the coins under it leave this much room for each one's own plates, which are `text` tall.
  // A coin is round, so plates that only reach its top have more room beside it. It may wear a tag that is `tag` tall there.
  const plateRoom = (at, art, text, tag = 0) => at.map(a => Math.min(...at.map(b => {
    if (a === b) return Infinity;
    const beside = Math.abs(a.x - b.x) - 6, under = b.y - a.y, into = under > 0 ? Math.min(art / 2, art + text + 4 - under) : -Infinity;
    return Math.min(Math.abs(under) < text + 4 ? beside : Infinity, into > -tag ? 2 * (beside - Math.max(tag && art * .3, into > 0 ? Math.sqrt(into * (art - into)) : 0)) : Infinity);
  })));
  // A lineup being picked loses its supers' plates in a crowd, and then its names, before anyone gets smaller than this.
  // [size, plates kept]
  const SLOT_ROOM = [[1, 2], [.86, 2], [.74, 2], [.86, 1], [.72, 1], [.6, 1], [.7, 0], [.58, 0], [.48, 0], [.4, 0]];
  function fitSlots(box) {
    const slots = [...box.querySelectorAll('.formation-slot')], w = box.clientWidth, { ice, zoom } = ububallPanels;
    if (!slots.length || !w) return;
    const at = standing(box, slots), foot = (ice.y + ice.h / ice.frameH) * box.clientHeight, most = Math.max(.107 * w / Math.max(1, zoom), Math.min(72, .14 * w));
    const keyHeight = (matchMedia('(any-pointer: coarse)').matches ? 36 : 24) / zoom;
    const fit = ([size, plates]) => {
      const art = most * size, type = Math.max(11 / zoom, art * .14);
      const text = [0, 1.75 * type, 1.9 * type + Math.max(type * 1.45, keyHeight)][plates];
      const plate = plateRoom(at, art, text, art * .2).map(room => Math.min(type * 10.5, room));
      return { art, type, plates, plate, crowded: touching(at, art) || at.some(a => a.y + art / 2 + text > foot - type * .4) || plates && Math.min(...plate) < type * 6.2 };
    };
    const { art, type, plates, plate } = SLOT_ROOM.map(fit).find(({ crowded }) => !crowded) ?? fit(SLOT_ROOM.at(-1));
    box.dataset.plates = plates;
    // Separate a short lineup's super keys from the faces. Keep them on the open
    // side of each skater, mirrored for the visiting team. In a crowd the small
    // badges only show equipment; the Supers tab edits the selected skater.
    const side = state.setupSide ? -1 : 1, key = (art * zoom < 44 ? 36 : 40) / zoom;
    const offset = (art + key) / 2 + 4 / zoom;
    const beside = at.map(({ x }) => x + (Math.abs(x - w / 2) > w * .27 ? -side : side) * offset);
    const paired = plates < 2 && slots.length <= 3 && beside.every((x, i) =>
      x > key / 2 && x < w - key / 2 && (w / 2 - x) * side >= key / 2 &&
      at.every((p, j) => i === j || (Math.abs(x - p.x) >= offset || Math.abs(at[i].y - p.y) >= offset) &&
        (Math.abs(x - beside[j]) >= key || Math.abs(at[i].y - p.y) >= key)));
    box.toggleAttribute('data-paired', paired);
    ububallPanels.set(box, { art, type, 'super-key': key, 'plate-height': keyHeight });
    slots.forEach((slot, n) => {
      ububallPanels.set(slot, { plate: plate[n] });
      const button = slot.querySelector('.formation-super');
      if (!button) return;
      button.inert = !paired && plates < 2;
      ububallPanels.set(button, { beside: beside[n] - at[n].x });
    });
    // A name wider than its plate gets a little smaller, and past that says only its first word.
    const names = slots.map(slot => slot.querySelector('.formation-name'));
    for (const name of names) { name.style.removeProperty('--fit'); name.removeAttribute('data-short'); }
    const fits = names.map(name => (name.clientWidth - 1) / name.scrollWidth);
    names.forEach((name, n) => { if (name.scrollWidth <= name.clientWidth) return; if (fits[n] >= .88) name.style.setProperty('--fit', fits[n].toFixed(3)); else name.setAttribute('data-short', ''); });
    // The tag over the picked one steps aside for the names next to it, though never off its coin.
    const picked = slots.findIndex(slot => slot.querySelector('.formation-pos')), tag = slots[picked]?.querySelector('.formation-pos');
    if (!tag) return;
    const top = n => at[n].y - art / 2, sits = top(picked) + tag.offsetTop - .62 * tag.offsetHeight, aside = [0, 0];
    names.forEach((name, n) => {
      const over = top(n) + name.offsetTop - sits, away = at[picked].x - at[n].x, need = (tag.offsetWidth + name.offsetWidth) / 2 + 4 - Math.abs(away);
      if (n !== picked && need > 0 && over < tag.offsetHeight + 4 && over + name.offsetHeight > -4) aside[away < 0 ? 0 : 1] = Math.max(aside[away < 0 ? 0 : 1], need);
    });
    tag.style.setProperty('--aside', Math.max(-art / 2, Math.min(art / 2, aside[1] - aside[0])).toFixed(1) + 'px');
  }
  // The two teams on the setup's ice have a plate each, and all of them say as much: the whole name, the first one or only
  // the power. [size, how much]
  const TOKEN_ROOM = [[1, 'name'], [1, 'first'], [.84, 'name'], [.84, 'first'], [1, 'power'], [.84, 'power'], [.7, 'power'], [1, 'none'], [.84, 'none'], [.7, 'none'], [.58, 'none']];
  let tokenArt = 0;
  function fitTokens(box) {
    const tokens = [...box.querySelectorAll('.board-token')], plates = tokens.map(token => token.querySelector('.token-plate')), wide = {};
    box.style.setProperty('--size', '1');
    box.dataset.plates = 'name';
    const most = tokens[0]?.querySelector('.board-token-art').offsetWidth;
    if (!most) return;
    const at = standing(box, tokens), tall = Math.max(0, ...plates.map(plate => plate?.offsetHeight ?? 0));
    // They keep on the ice.
    const { ice } = ububallPanels, { clientWidth: w, clientHeight: h } = box, left = ice.x * w, right = left + ice.w / ice.frameW * w, foot = (ice.y + ice.h / ice.frameH) * h - 2;
    const sides = at.map(({ x }) => 2 * Math.min(x - left, right - x));
    // Asking how wide the plates are makes the browser lay the page out, so only ask about the ones that might be used.
    const widths = says => { if (!wide[says]) { box.dataset.plates = says; wide[says] = plates.map(plate => plate?.offsetWidth ?? 0); } return wide[says]; };
    const [size, says] = TOKEN_ROOM.find(([size, says]) => {
      const art = most * size;
      return !touching(at, art) && (says === 'none' || !tall || at.every(({ y }) => y + art * .6 + tall <= foot) && plateRoom(at, art, art * .1 + tall).every((room, n) => widths(says)[n] <= Math.min(room, sides[n])));
    }) ?? TOKEN_ROOM.at(-1);
    box.style.setProperty('--size', String(size));
    box.dataset.plates = says;
    tokenArt = most * size;
  }
  const fitTeams = () => { fitTokens($('roster-slots')); fitSlots($('roster-slots')); };
  new ResizeObserver(fitTeams).observe($('roster-slots'));
  function superChoices() {
    const entry = state.draft[rosterSlot];
    if (!entry) return;
    const current = resolveEquippedSuper(entry, rosterSlot), ids = [...new Set(entry.model.supers.map(s => s % 8))];
    $('roster-super-grid').replaceChildren(...ids.map(id => {
      const choice = resolveEquippedSuper({ model: entry.model, equippedSuper: P.SUPERS[id] });
      const button = node('button', { type: 'button', className: 'super-choice shelf-card' }, node('img', { src: choice.icon, alt: '' }),
        node('strong', { textContent: choice.displayName }), node('small', { textContent: choice.desc + superBonus(choice) }));
      button.setAttribute('aria-pressed', String(choice.id === current.id));
      button.disabled = teamLocked();
      button.onclick = () => {
        if (choice.id === current.id || teamLocked()) return;
        checkpoint();
        state.draft[rosterSlot] = { ...entry, equippedSuper: choice };
        changedSlot = rosterSlot;
        rosterSlots();
      };
      return button;
    }));
  }
  // Where an ubu stands on the ice, and how big it is there.
  function tokenAt(token, spot, radius, f) {
    token.style.setProperty('--x', ((spot.x - f.x) / f.w) * 100 + '%');
    token.style.setProperty('--y', ((spot.y - f.y) / f.h) * 100 + '%');
    token.style.setProperty('--r', (radius * 200) / f.w);
  }
  // Only the active player's slots are interactive on the team step.
  function boardOnIce(classic, locked, fixed) {
    const rules = chosenRules() ?? ububallRules.builtIn(chosenMode()), W = ububallMatch.physics(P, rules), f = W.rink.frame;
    const spots = ububallMatch.kickoffSpots(W, rules, editorRadii(rules.settings)), onTeamStep = $('roster-dialog').dataset.step === 'team', out = [];
    // A tournament's rules set how many ubus a side has. The board's own lineup is for a match.
    const lineup = side => tournamentSetup() ? (spots[side] ?? []).map((_, n) => ({ kind: 'cpu', i: side * ububallRules.MAX_TEAM_SIZE + n })) : board.lineup(side);
    for (const side of [0, 1]) lineup(side).forEach(({ kind, i }, n) => {
      const mine = kind === 'you', place = board.humans(side).findIndex(s => s.i === i);
      const owner = board.inRoom() ? board.rowOwner(i) : null;
      const entry = mine ? sideDraft(side)[place] : owner ? owner.entry : boardCpuEntry(i), sp = spots[side]?.[n];
      if (!sp) return;
      if (mine && onTeamStep && side === (state.setupSide ? 1 : 0)) { out.push(slotView(entry, place, classic, locked, fixed)); return; }
      const name = owner && !mine ? owner.name : !mine ? 'CPU' : board.friendSide() === side ? 'Friend' : 'You';
      // Who plays an ubu is only worth saying on a pickup side, where people and the CPU share it (or in a room).
      const mixed = owner || new Set(lineup(side).map(s => s.kind)).size > 1;
      const full = entry?.model?.parts.fullName, power = entry?.model && !classic ? resolveEquippedSuper(entry, n) : null;
      const plate = mixed ? [name] : [...(power ? [node('img', { src: power.icon, alt: '' })] : []), ...nameParts(full ?? '')];
      const token = node('button', { type: 'button', className: 'board-token' },
        entry?.model ? ubuRender.spriteImg(entry.model, 'board-token-art', 128) : node('i', { className: 'board-token-art' }),
        ...((mixed || full) && lineup(side).length <= 4 ? [node('span', { className: mixed ? 'token-plate who' : 'token-plate' }, ...plate)] : []));
      token.dataset.slot = String(i);
      token.dataset.kind = kind; token.dataset.side = String(side);
      token.disabled = onTeamStep || editingRules() || Boolean(owner && !mine);
      token.ariaLabel = [name, entry?.model?.parts.fullName, token.disabled ? '' : 'Player options'].filter(Boolean).join(' · ');
      tokenAt(token, sp, W.option('ubu.radius', ububallRules.UBU_RADIUS), f);
      if (!token.disabled) board.wireToken(token, i);
      out.push(token);
    });
    return out;
  }
  function rosterSlots() {
    const classic = setupClassic(), locked = teamLocked(), fixed = fixedTeam();
    const rules = chosenRules();
    const fitProblems = state.setupFor === 'cpu' ? setupRosterProblems(rules, state.draft) : [];
    const allowEmptyFillers = state.setupFor === 'cpu' && customOn();
    $('roster-dialog').toggleAttribute('data-locked', locked);
    $('roster-slots').dataset.count = String(state.draft.length);
    const was = tokenArt, stood = new Map([...$('roster-slots').querySelectorAll('.board-token')].map(token => [token.dataset.slot, ['--x', '--y'].map(at => token.style.getPropertyValue(at))]));
    $('roster-slots').replaceChildren(...(boardSetup() ? boardOnIce(classic, locked, fixed) : state.draft.map((entry, i) => slotView(entry, i, classic, locked, fixed))));
    fitTeams();
    // The teams on the ice skate to where the new size and rink put them, and whoever joins comes on from their own goal.
    if (stood.size && !reducedMotion.matches && !state.cameraMove) for (const token of $('roster-slots').querySelectorAll('.board-token')) {
      const [left, top] = stood.get(token.dataset.slot) ?? [], to = ['--x', '--y'].map(at => token.style.getPropertyValue(at));
      if (left === to[0] && top === to[1] && was === tokenArt) continue;
      token.animate(left ? [{ left, top, scale: String(was / tokenArt) }, { left: to[0], top: to[1], scale: '1' }] : [{ transform: `translateX(${Number(token.dataset.side) ? '' : '-'}45cqw)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: SETUP_MORPH_MS, easing: 'cubic-bezier(.3, 0, .3, 1)' });
    }
    changedSlot = -1;
    sendRoomTeam();
    rosterList.refreshRoles();
    if (fitProblems.length) {
      $('roster-status').textContent = fitProblems.map(p => p.message).join(' ');
    } else if (allowEmptyFillers && state.draft.some(d => !d)) {
      $('roster-status').textContent = 'Empty slots will use temporary match-only ubus.';
    } else if ($('roster-status').textContent.includes('fit') || $('roster-status').textContent.includes('temporary')) {
      $('roster-status').textContent = '';
    }
    $('start-match').disabled = Boolean(fitProblems.length) || (!allowEmptyFillers && state.draft.some(d => !d));
    renderEditor(classic, locked, fixed);
    updateTeamBar();
  }
  // The player's collection, keyed by serial, as team entries; one entry per ubu keeps keys stable.
  const collectionEntries = new Map();
  function entryFor(item) {
    let entry = collectionEntries.get(item.serial);
    if (entry?.dna !== item.result.dna || entry?.model !== item.model) {
      entry = { model: item.model, dna: item.result.dna, label: ubuList.serialLabel(item.serial), key: item.serial };
      collectionEntries.set(item.serial, entry);
    }
    return entry;
  }
  // Resolve a new lineup against the collection without modifying a live
  // match, a recorded roster, or a team just verified for Quick Play.
  function selectedArtwork(entry) {
    if (!entry?.model?.edition || entry.ownedOwner) return entry;
    const item = ubuList.get(entry.key);
    return item?.model?.edition && item.result.dna === entry.dna && item.model !== entry.model
      ? { ...entry, model: item.model } : entry;
  }
  function collectionNote(text, clear = false) {
    const note = $('roster-collection-status');
    note.textContent = text;
    if (clear) {
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: 'Clear filters' });
      button.onclick = () => rosterList.clearFilters();
      note.append(' ', button);
    }
  }
  const rosterList = ubuList.mount({
    surface: 'picker', toolbarHost: $('roster-toolbar'), grid: $('roster-options'), scrollRoot: $('roster-scroll'),
    status: $('roster-collection-status'),
    paused: () => !sheetOpen() || $('roster-dialog').dataset.step !== 'team',
    pick: item => choose(entryFor(item)),
    // The viewer belongs to the Collection screen's script, loaded on first use.
    inspect: async item => {
      try { await window.loadMintScripts(); window.showUbuViewer(item.serial); } catch { collectionNote('Could not open the ubu viewer.'); }
    },
    describe: item => describe(item.serial), drag: canDrag,
    onEmpty: reason => collectionNote(reason === 'filtered' ? 'No ubus match.' : reason === 'loading' ? 'Loading your ubus…' : reason === 'failed' ? 'Could not load your ubus.' :
      reason === 'empty' ? 'No ubus yet. Open packs in Ubu Mint to get some.' : '', reason === 'filtered')
  });
  async function loadCollection() {
    if (!window.getUbuSession?.()?.owner) return;
    try { await ubuList.load(); rosterList.render(); } catch (error) { collectionNote(error.message); }
  }
  $('roster-signin-btn').onclick = () => window.openDiscordLogin?.();

  // Saved teams belong to the signed-in account. A team saves only when every position holds
  // one of the player's own ubus (guest ubus change every visit). A null super means the
  // ubu's default.
  const currentOwner = () => window.getUbuSession?.()?.owner || null;
  const signedIn = () => Boolean(currentOwner());
  const isOwnedEntry = entry => Boolean(entry && (ubuList.get(entry.key)?.model || (entry.ownedOwner && entry.ownedOwner === currentOwner())));
  const teamSlotsOf = team => team.length >= 1 && team.length <= 8 && team.every(isOwnedEntry) ? team.map(e => ({ serial: e.key, super: e.equippedSuper?.id ?? null })) : null;
  const setupSideIndex = () => state.setupSide ? 1 : 0;
  // A side's team in order: its ubus in play, then its bench, without slots the team doesn't fill.
  const teamEntries = (side = setupSideIndex()) => [...sideDraft(side).filter(entry => entry && !state.setupFillers[side].has(entry.key)), ...state.setupBench[side]];
  const teamIndexOf = side => side === setupSideIndex() ? state.teamIndex : state.setupTeamIndex[side] ?? -1;
  function teamStatus(side = setupSideIndex()) {
    const current = state.savedTeams?.teams[teamIndexOf(side)] ?? null;
    const slots = teamSlotsOf(teamEntries(side));
    return { current, slots, edited: !sameSlots(slots, current?.slots) };
  }
  // A side's slots take from the top of its team as their number changes; slots past its end keep their own ubus.
  function refitTeam(side) {
    const members = teamEntries(side), draft = sideDraft(side), want = board.humans(side).length;
    const spare = draft.filter(entry => entry && state.setupFillers[side].has(entry.key));
    state.setupBench[side] = members.slice(want);
    draft.splice(0, draft.length, ...members.slice(0, want));
    const fillers = new Set();
    while (draft.length < want) {
      const entry = spare.shift() ?? spareEntry(side);
      if (entry) fillers.add(entry.key);
      draft.push(entry);
    }
    state.setupFillers[side] = fillers;
  }
  // A single target on the rink drives taps, drag-and-drop, comparisons and supers.
  let teamTab = 'collection', intent = '', undoStack = [];
  const benchOf = () => state.setupBench[setupSideIndex()];
  const inEditor = () => $('roster-dialog').dataset.step === 'team';
  const managing = () => state.setupFor === 'pick';
  function resetEditor() {
    intent = ''; undoStack = [];
    teamTab = fixedTeam() ? 'supers' : benchOf().length ? 'bench' : 'collection';
    $('roster-scroll').scrollTop = 0;
  }
  function checkpoint() {
    undoStack.push({ draft: [...state.draft], bench: [...benchOf()], fillers: new Set(state.setupFillers[setupSideIndex()]),
      index: state.teamIndex, slot: rosterSlot });
    if (undoStack.length > 32) undoStack.shift();
    intent = '';
  }
  $('team-undo').onclick = () => {
    const last = undoStack.pop();
    if (!last || teamLocked()) return;
    const resize = state.draft.length !== last.draft.length;
    state.draft = last.draft;
    state.setupBench[setupSideIndex()] = last.bench;
    state.setupFillers[setupSideIndex()] = last.fillers;
    state.teamIndex = last.index;
    rosterSlot = last.slot; intent = '';
    rosterSlots();
    if (resize) syncSetupLineup();
  };
  function resizeStarters(by) {
    checkpoint();
    if (by < 0) {
      const last = state.draft.pop();
      if (last) {
        benchOf().unshift(last);
        ububallArcade.lineup('lift');
      }
    } else state.draft.push(benchOf().shift() || null);
    rosterSlot = state.draft.length - 1;
    if (!state.draft[rosterSlot] || !benchOf().length) teamTab = 'collection';
    rosterSlots(); syncSetupLineup();
    if (by > 0 && state.draft[rosterSlot]) ububallArcade.settle(rosterSlot);
  }
  $('team-less').onclick = () => resizeStarters(-1);
  $('team-plus').onclick = () => resizeStarters(1);
  function selectPosition(i) {
    if (intent === 'move' && i !== rosterSlot) { swapSlots(rosterSlot, i); return; }
    const again = i === rosterSlot && state.draft[i] && state.draft.length > 1 && !teamLocked() && !fixedTeam();
    intent = again && intent !== 'move' ? 'move' : ''; rosterSlot = i;
    if (!state.draft[i]) teamTab = 'collection';
    rosterSlots();
  }
  function changeTab(tab, action = '') {
    teamTab = tab; intent = action;
    $('roster-scroll').scrollTop = 0;
    rosterSlots();
  }
  for (const tab of ['bench', 'collection', 'supers']) $('tab-' + tab).onclick = () => changeTab(tab);
  $('team-compare').onclick = () => changeTab(teamTab, intent === 'compare' ? '' : 'compare');

  function compareWith(candidate) {
    const current = state.draft[rosterSlot], dialog = $('team-versus');
    if (!current || current.key === candidate.key) return;
    const heading = (entry, label) => node('div', { className: 'versus-player' },
      node('small', { textContent: label }), ubuRender.spriteImg(entry.model, 'bench-art', 128),
      node('strong', { textContent: entry.model.parts.fullName }), node('span', { textContent: archetypeOfModel(entry.model) }),
      node('b', { textContent: resolveEquippedSuper(entry, rosterSlot).displayName }));
    const stats = node('div', { className: 'versus-stats' });
    const tips = {
      impulse: 'A faster launch at the same dial power. Grip helps too.',
      traction: 'Brake sooner and glide less after a launch.',
      spin: 'Spin faster at full twist on the dial.',
      curve: 'Bend your path and the ball’s path more with spin.',
      size: 'Cover more ice. Smaller ubus launch faster and turn tighter.',
      mass: 'Hit harder and hold your ground in collisions.',
      bounciness: 'Keep more speed when you bounce off a board.',
      grip: 'Push off harder, cut tighter and transfer more spin.',
      power: 'Send the ball faster on contact. The dial sets your launch effort.',
      reach: 'Touch the ball farther out. A close hit has more punch.',
      strength: 'Knock opponents farther away and daze them more.',
      stability: 'Resist checks, spin-outs and dazes.',
      efficiency: 'Build super charge faster from plays.',
      synergy: 'Passer’s boost to pass charge and Snap. Share more meter.',
      chemistry: 'Receiver’s boost to pass charge and Snap. Gain more shared meter.'
    };
    const neutral = ububallMatch.equalStats(chosenRules() || state.fieldView.rules);
    const hint = node('div', { className: 'versus-hint', role: 'status',
      textContent: (neutral ? 'Equal stats in this match. ' : '') + 'Pick a stat to see what it does.' });
    const row = (key, a, b, color) => {
      const label = ubuList.METRICS[key].label;
      const line = node('button', { type: 'button', className: 'plain' }, node('b', { textContent: a }), node('span', { textContent: label }), node('b', { textContent: b }));
      line.onfocus = line.onclick = () => {
        stats.querySelector('.selected')?.classList.remove('selected');
        line.classList.add('selected');
        hint.textContent = (neutral ? 'Equal stats here. ' : '') + tips[key];
      };
      line.style.setProperty('--stat', color);
      for (const [value, el] of [[a, line.firstChild], [b, line.lastChild]]) {
        el.style.setProperty('--score', value * 100 / 255 + '%');
      }
      stats.append(line);
    };
    for (const [, color, keys] of ubuList.STAT_GROUPS) for (const key of keys) {
      row(key, current.model.stats[key], candidate.model.stats[key], color);
    }
    const swap = state.draft.includes(candidate) || benchOf().includes(candidate);
    const more = node('button', { type: 'button', className: 'versus-more', hidden: true }, node('span'), gameUi.icon('chevron-down'));
    const atEnd = () => stats.scrollTop + stats.clientHeight >= stats.scrollHeight - 1;
    const updateScroll = () => {
      more.hidden = stats.scrollHeight <= stats.parentElement.clientHeight - hint.offsetHeight + 1;
      more.classList.toggle('at-end', atEnd());
      more.firstChild.textContent = atEnd() ? 'Back to top' : 'More stats';
    };
    more.onclick = () => { stats.scrollTop = atEnd() ? 0 : stats.scrollTop + stats.clientHeight * .85; };
    stats.onscroll = updateScroll;
    dialog.replaceChildren(node('div', { className: 'versus-head' }, heading(current, slotLabel(rosterSlot)), heading(candidate, 'Challenger')),
      node('div', { className: 'versus-table' }, hint, stats, more),
      node('div', { className: 'versus-actions' },
        node('button', { type: 'button', autofocus: true, textContent: 'Cancel', onclick: () => dialog.close() }),
        node('button', { type: 'button', className: 'primary', textContent: (swap ? 'Swap with ' : 'Replace ') + slotLabel(rosterSlot),
          onclick: () => { dialog.close(); place(candidate); } })));
    dialog.showModal();
    const observer = new ResizeObserver(updateScroll);
    observer.observe(stats);
    dialog.addEventListener('close', () => observer.disconnect(), { once: true });
  }
  function renderBench(current) {
    const bench = benchOf(), host = $('team-bench');
    const reorder = (a, b) => {
      if (a === b || !bench[a] || !bench[b] || teamLocked()) return;
      checkpoint();
      [bench[a], bench[b]] = [bench[b], bench[a]];
      rosterSlots();
      ububallArcade.lineup('seat');
    };
    host.replaceChildren(...bench.map((entry, n) => {
      const name = entry.model.parts.fullName, power = resolveEquippedSuper(entry, n);
      const button = node('button', { type: 'button', className: 'bench-pick', ariaLabel: (current ? 'Swap in ' : 'Put in ') + name, onclick: () => { if (intent === 'compare') intent = ''; choose(entry); } },
        ubuRender.spriteImg(entry.model, 'bench-art', 128),
        node('span', {}, node('strong', { textContent: name }), node('small', {}, node('img', { src: power.icon, alt: '' }), power.displayName)));
      const row = node('div', { className: 'bench-row shelf-card' }, button);
      const action = (label, content, onclick, disabled = false) => {
        const key = node('button', { type: 'button', ariaLabel: label + ' ' + name, disabled, onclick }, content);
        key.dataset.tip = label;
        row.append(key);
      };
      if (current) action('Compare', node('b', { textContent: 'VS' }), () => compareWith(entry));
      if (bench.length > 1) action('Move up', gameUi.icon('chevron-down'), () => reorder(n, n - 1), !n);
      action('Remove', gameUi.icon('x'), () => {
        checkpoint(); bench.splice(n, 1); rosterSlots();
        ububallArcade.lineup('lift');
      });
      if (canDrag) {
        button.draggable = true;
        button.ondragstart = e => {
          e.dataTransfer.setData('application/x-ubu-key', entry.key);
          e.dataTransfer.setData('application/x-ubu-bench', String(n));
        };
        row.ondragover = e => { if (e.dataTransfer.types.includes('application/x-ubu-bench')) e.preventDefault(); };
        row.ondrop = e => { e.preventDefault(); reorder(Number(e.dataTransfer.getData('application/x-ubu-bench')), n); };
      }
      return row;
    }));
    if (state.draft.length + bench.length < 8) host.append(node('button', {
      type: 'button', className: 'bench-add shelf-card', onclick: () => changeTab('collection', 'add')
    }, gameUi.icon('plus'), 'Add to bench'));
  }
  // A key or tab on the board says one thing, in block letters.
  const letter = (id, text) => { const el = $(id).querySelector('.block'); if (el.textContent !== text) el.textContent = text; };
  function renderEditor(classic, locked, fixed) {
    if (!inEditor()) return;
    const current = state.draft[rosterSlot], count = state.draft.length, name = current?.model.parts.fullName;
    // A guest's ubus are dealt to them: no bench, and their collection is a sign-in.
    if (fixed && teamTab === 'bench') teamTab = 'supers';
    if (teamTab === 'supers' && (classic || !current)) teamTab = 'collection';
    const picking = teamTab === 'collection' && !locked, away = { bench: fixed, collection: fixed && signedIn() && !classic, supers: classic };
    for (const tab of ['collection', 'bench', 'supers']) {
      $('tab-' + tab).hidden = locked || away[tab];
      $('tab-' + tab).setAttribute('aria-pressed', String(tab === teamTab));
    }
    $('tab-supers').disabled = !current;
    $('tab-supers').ariaLabel = current && !classic ? `Supers for ${name}` : 'Supers';
    $('bench-count').textContent = benchOf().length || '';
    $('team-tools').hidden = !picking || fixed;
    $('team-compare').disabled = !current;
    $('team-compare').setAttribute('aria-pressed', String(intent === 'compare'));
    $('roster-yours').hidden = !picking || fixed;
    $('roster-signin').hidden = !picking || signedIn();
    $('team-bench').hidden = locked || teamTab !== 'bench';
    $('roster-super-grid').hidden = locked || teamTab !== 'supers';
    $('duel-wait').hidden = !locked;
    if (teamTab === 'supers') superChoices();
    if (teamTab === 'bench') renderBench(current);
    $('roster-hint').textContent = locked || $('roster-status').textContent ? '' :
      intent === 'move' ? 'Pick who to swap with.' :
      intent === 'add' ? 'Pick an ubu for the bench.' :
      intent === 'compare' ? `Compare with ${name} · ${slotLabel(rosterSlot)}` :
      teamTab === 'supers' ? `${name}’s supers` :
      state.setupFillers[setupSideIndex()].has(current?.key) ? 'This extra starter is for this match only.' :
      picking && !fixed ? (name ? `Replace ${name} · ${slotLabel(rosterSlot)}` : `Fill ${slotLabel(rosterSlot)}`) : '';
    $('team-action').textContent = picking && !fixed ? $('roster-hint').textContent : '';
    $('roster-picked').textContent = !locked && name ? `${slotLabel(rosterSlot)} · ${name}` : '';
    $('team-size').hidden = !managing() || fixed;
    $('team-less').disabled = count <= 1; $('team-plus').disabled = count >= 8;
    $('team-count').textContent = count;
    $('team-count').nextElementSibling.textContent = count === 1 ? 'starter' : 'starters';
    $('guest-reroll').hidden = !managing() || !fixed;
    $('team-random').hidden = !hotseatSetup();
    $('lobby-panel').hidden = $('lobby-leave').hidden = state.setupFor !== 'lobby';
    $('lobby-rules').hidden = state.setupFor !== 'lobby' || !state.lobbyView.state.canChangeRules;
  }

  // Rows of teams for a menu: their ubus, name and size.
  const teamRows = (menu, choices, selected, onPick) => choices.map(({ label, team, note }, i) => node('button', { type: 'button', className: selected === i ? 'is-on' : '', onclick: () => { menu.hidePopover(); onPick(i); } },
    node('span', { className: 'team-faces' }, ...team.filter(e => e?.model).slice(0, 3).map(e => ubuRender.spriteImg(e.model, 'team-face', 64))),
    node('span', { textContent: label }), node('small', { textContent: note ?? String(team.length) }), ...(selected === i ? [gameUi.icon('check')] : [])));
  function teamMenu(trigger, menu, choices, selected, onPick) {
    gameUi.dropdown(trigger, menu, { prepare: () => { menu.replaceChildren(...teamRows(menu, choices(), selected(), onPick)); } });
  }
  const savedChoices = () => state.savedTeams.teams.map(t => ({ label: t.name, team: restoreTeam(t.slots).team }));
  // A guest's ubus are dealt to them; only their supers can change.
  const editLabel = () => !fixedTeam() ? 'Edit lineup' : setupClassic() ? 'View team' : 'Change supers';
  // A side's keys on the setup board: the saved team it plays, once there are any, and its lineup.
  function teamKeys(side) {
    const { current, edited } = teamStatus(side), { panelKey, brief } = board.parts, does = editLabel(), edit = panelKey('team', null, brief(does, does.split(' ')[1]), () => pickFor(side, 0));
    if (fixedTeam() || !state.savedTeams?.teams.length) return [edit];
    const saved = panelKey('saved', null, current ? current.name + (edited ? ' *' : '') : 'Teams');
    saved.append(gameUi.icon('chevron-down'));
    teamMenu(saved, $('board-menu'), savedChoices, () => teamIndexOf(side), async i => {
      if (side !== setupSideIndex()) swapSetupSide(side);
      await useSavedTeam(i);
    });
    return [saved, edit];
  }
  // A side whose ubus begin a saved team is playing that team; the rest of it is on the bench.
  function matchSavedTeams() {
    if (!state.savedTeams || !boardSetup() || fixedTeam()) return;
    for (const side of [0, 1]) {
      if (teamIndexOf(side) >= 0) continue;
      const draft = sideDraft(side);
      const active = activeIndex(draft);
      const at = active >= 0 ? active : state.savedTeams.teams.findIndex(team => {
        const n = Math.min(team.slots.length, draft.length);
        return n > 0 && sameSlots(teamSlotsOf(draft.slice(0, n)), team.slots.slice(0, n));
      });
      if (at < 0) continue;
      if (side === setupSideIndex()) state.teamIndex = at; else state.setupTeamIndex[side] = at;
      const slots = state.savedTeams.teams[at].slots;
      state.setupBench[side] = restoreTeam(slots.slice(draft.length)).team.filter(entry => entry && !(sideDraft(1 - side).some(d => d?.key === entry.key)));
      state.setupFillers[side] = new Set(draft.slice(slots.length).filter(Boolean).map(entry => entry.key));
    }
  }
  const sameSlots = (a, b) => Boolean(a && b) && a.length === b.length && a.every((s, i) => s.serial === b[i].serial && s.super === b[i].super);
  const defaultUbuLookup = serial => ubuList.get(serial);
  function restoreTeam(slots, lookup = defaultUbuLookup, { ownedOwner = null } = {}) {
    const missing = [];
    const team = slots.map(slot => {
      const item = lookup(slot.serial);
      if (!item?.model) { missing.push(ubuList.serialLabel(slot.serial)); return null; }
      const base = lookup === defaultUbuLookup
        ? entryFor(item)
        : { model: item.model, dna: item.result.dna, label: ubuList.serialLabel(item.serial), key: item.serial };
      const entry = ownedOwner ? { ...base, ownedOwner } : base;
      return slot.super !== null && item.model.supers.some(s => s % 8 === slot.super)
        ? { ...entry, equippedSuper: resolveEquippedSuper({ model: item.model, equippedSuper: P.SUPERS[slot.super] }) } : entry;
    });
    return { team, missing };
  }
  async function loadTeams() {
    if (!signedIn()) { state.savedTeams = null; state.teamIndex = -1; updateTeamBar(); return null; }
    try { state.savedTeams ||= await ubuList.teams(); } catch (error) { $('roster-status').textContent = 'Could not load saved teams: ' + error.message; }
    updateTeamBar();
    return state.savedTeams;
  }
  // The document is replaced whole, so saves go out one at a time and each builds on the last.
  let teamSaves = Promise.resolve();
  // Another device may have saved teams since these were loaded. One saved here meanwhile is newer still.
  async function refreshTeams() {
    const was = state.savedTeams;
    if (!was) return loadTeams();
    const next = await teamSaves.then(() => ubuList.teams()).catch(() => was);
    if (state.savedTeams !== was || JSON.stringify(next) === JSON.stringify(was)) return;
    const at = index => next.teams.findIndex(team => team.name === was.teams[index]?.name);
    state.savedTeams = next; state.teamIndex = at(state.teamIndex); state.setupTeamIndex = state.setupTeamIndex.map(at);
    updateTeamBar();
    if (state.demo) updateTeamTitle();
  }
  function persistTeams(next) {
    const before = state.savedTeams;
    state.savedTeams = next;
    updateTeamBar();
    return teamSaves = teamSaves.then(() => ubuList.saveTeams(next)).then(saved => {
      if (state.savedTeams === next) {
        state.savedTeams = saved;
        if (state.demo) updateTeamTitle();
      }
      $('roster-status').textContent = '';
      return true;
    }, error => {
      if (state.savedTeams === next) state.savedTeams = before;
      $('roster-status').textContent = 'Could not save teams: ' + error.message;
      return false;
    }).finally(updateTeamBar);
  }
  async function useSavedTeam(index) {
    if (!state.savedTeams?.teams[index] || teamLocked()) return;
    if (inEditor() && !await allowDiscard()) return;
    try { await ubuList.load(); } catch (error) { $('roster-status').textContent = error.message; return; }
    if (!state.savedTeams?.teams[index] || teamLocked() || !sheetOpen()) return;
    const { team, missing } = restoreTeam(state.savedTeams.teams[index].slots);
    // An ubu already playing for the other side stays there, and this side's slot keeps what it had.
    const taken = new Set((otherDraft() || []).map(d => d?.key)), clash = team.filter(entry => entry && taken.has(entry.key));
    const members = team.filter(entry => entry && !taken.has(entry.key)), side = setupSideIndex();
    // In a room the team decides how many ubus the player brings, as far as their side has room.
    let want = desiredTeamSize();
    if (board.inRoom()) want = Math.max(1, Math.min(members.length, board.roomSpace()));
    else if (managing()) want = Math.max(1, Math.min(members.length, want));
    if (board.inRoom()) board.setMine(want);
    const kept = state.draft.filter(entry => entry && !members.some(m => m.key === entry.key));
    state.draft = members.slice(0, want);
    state.setupBench[side] = members.slice(want);
    const fillers = new Set();
    while (state.draft.length < want) {
      const entry = boardSetup() ? kept.shift() ?? spareEntry(side) : null;
      if (entry) fillers.add(entry.key);
      state.draft.push(entry);
    }
    state.setupFillers[side] = fillers;
    state.teamIndex = index; rosterSlot = Math.max(0, state.draft.findIndex(d => !d)); resetEditor();
    rosterSlots();
    if (boardSetup()) board.render();
    if (managing()) syncSetupLineup();
    const other = state.setupNames[state.setupSide ? 0 : 1];
    $('roster-status').textContent = [
      missing.length ? `${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} no longer in your collection.` : '',
      clash.length ? `${clash.map(entry => entry.model.parts.fullName).join(', ')} ${clash.length > 1 ? 'play' : 'plays'} for ${other}; pick ${clash.length > 1 ? 'others' : 'another'}.` : ''
    ].filter(Boolean).join(' ');
  }
  // The team played last opens next time, on any device.
  function rememberTeam() {
    const slots = teamSlotsOf(state.draft);
    if (state.savedTeams && slots && !sameSlots(slots, state.savedTeams.last)) void persistTeams({ ...state.savedTeams, last: slots });
  }
  let applying = false, oneGame = null;
  function activeIndex(draft) {
    const slots = teamSlotsOf(draft);
    if (!slots || !state.savedTeams) return -1;
    const matches = t => sameSlots(slots, t.slots.slice(0, slots.length));
    const preferred = state.lastCpuSetup?.teamName;
    const at = state.savedTeams.teams.findIndex(t => t.name === preferred && matches(t));
    return at >= 0 ? at : state.savedTeams.teams.findIndex(matches);
  }
  function matchActiveTeam() {
    state.teamIndex = activeIndex(state.draft);
    const saved = state.savedTeams?.teams[state.teamIndex];
    if (saved) state.setupBench[setupSideIndex()] = restoreTeam(saved.slots.slice(state.draft.length)).team.filter(Boolean);
    resetEditor();
  }
  function updateTeamBar() {
    if (!inEditor()) return;
    const fixed = fixedTeam(), saved = Boolean(state.savedTeams) && !fixed, locked = teamLocked() || applying;
    const owner = tournamentDraft?.name ?? (hotseatSetup() ? state.setupNames[setupSideIndex()] : ''), lobby = state.setupFor === 'lobby';
    const { current, slots, edited } = saved ? teamStatus() : {}, count = state.savedTeams?.teams.length ?? 0;
    const ready = Boolean(slots) && state.draft.every(Boolean);
    const canSave = ready && (current || count < 30);
    const name = current?.name ?? (saved && (count || undoStack.length) ? 'New team' : owner || (fixed ? 'Guest team' : 'Your team'));
    $('team-title').textContent = owner ? owner + '’s team' : fixed ? 'Guest team' : 'Your team';
    $('team-name').textContent = name;
    $('team-note').textContent = [name === owner ? '' : owner, current && edited ? 'Edited' : ''].filter(Boolean).join(' · ');
    $('team-picker').hidden = !count || fixed;
    $('team-picker').disabled = locked;
    $('team-undo').hidden = fixed;
    $('team-undo').disabled = locked || !undoStack.length;
    $('team-more').hidden = !saved;
    $('team-more').disabled = locked;
    $('team-player-name').hidden = !hotseatSetup();
    // What the name leaves room for where they share a line.
    $('team-bar').style.setProperty('--keys', [...$('team-bar').querySelectorAll('.cut-key')].filter(key => !key.hidden).length);
    $('team-once').hidden = !managing() || !saved;
    $('team-once').disabled = locked || !teamSlotsOf(state.draft);
    $('team-keep').hidden = managing() || lobby || locked || !edited;
    $('team-keep').disabled = !canSave;
    letter('team-keep', current ? 'Save changes' : 'Save team');
    letter('start-match', managing() ? edited ? 'Save & use' : 'Use team' : !lobby ? 'Done' : state.lobbyView?.ready ? 'Change team' : 'Ready');
    if (!saved) return;
    $('team-save').textContent = current ? 'Save changes' : 'Save team';
    $('team-save').disabled = !canSave || !edited;
    $('team-save-new').textContent = current && !edited ? 'Duplicate' : 'Save as new team';
    $('team-save-new').disabled = !ready || count >= 30;
    $('team-new').disabled = count >= 30;
    $('team-new').hidden = $('team-clear').hidden = board.inRoom();
    $('team-clear').disabled = !state.draft[rosterSlot];
    $('team-clear').textContent = 'Clear ' + slotLabel(rosterSlot);
    $('team-rename').disabled = $('team-delete').disabled = !current;
    if (managing()) $('start-match').disabled = locked || !canSave;
  }
  async function allowDiscard() {
    if (applying) return false;
    if (!sheetOpen() || fixedTeam() || !undoStack.length || !teamStatus().edited) return true;
    return gameUi.confirm({ title: 'Discard team changes?', message: 'Your saved teams will stay as they were.', confirmLabel: 'Discard', danger: true });
  }
  async function saveTeam(mode, use = false) {
    const { current, slots } = teamStatus();
    const rename = mode === 'rename', create = mode === 'new' || !current;
    if (!state.savedTeams || (!rename && !slots) || applying || teamLocked()) return false;
    if ($('team-menu').matches(':popover-open')) $('team-menu').hidePopover();
    const owner = currentOwner();
    let name = current?.name;
    if (rename || create) {
      const typed = await gameUi.ask({ title: rename ? 'Rename team' : 'Save team', confirmLabel: 'Save',
        input: { label: 'Team name', maxLength: 40, value: rename ? name : 'Team ' + (state.savedTeams.teams.length + 1) } });
      name = typed?.trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!name || owner !== currentOwner() || !sheetOpen()) return false;
    }
    const teams = [...state.savedTeams.teams], index = create ? teams.length : state.teamIndex;
    teams[index] = { name, slots: rename ? current.slots : slots };
    applying = true;
    $('roster-dialog').inert = $('roster-slots').inert = true;
    try {
      const last = use ? teamSlotsOf(state.draft) : state.savedTeams.last;
      if (!await persistTeams({ teams, last }) || owner !== currentOwner()) return false;
      state.teamIndex = index;
      if (!rename) undoStack = [];
      return true;
    } finally {
      applying = false;
      $('roster-dialog').inert = $('roster-slots').inert = false;
      updateTeamBar();
    }
  }
  teamMenu($('team-picker'), $('team-choices'), savedChoices, () => state.teamIndex, useSavedTeam);
  $('team-clear').onclick = () => {
    $('team-menu').hidePopover();
    checkpoint();
    state.draft[rosterSlot] = null;
    changeTab('collection');
  };
  $('team-new').onclick = async () => {
    $('team-menu').hidePopover();
    if (!await allowDiscard()) return;
    state.teamIndex = -1; rosterSlot = 0;
    state.draft = Array(state.draft.length).fill(null);
    state.setupBench[setupSideIndex()] = [];
    state.setupFillers[setupSideIndex()].clear();
    resetEditor(); rosterSlots();
  };
  $('team-keep').onclick = $('team-save').onclick = () => saveTeam('save');
  $('team-save-new').onclick = () => saveTeam('new');
  $('team-rename').onclick = () => saveTeam('rename');
  $('team-delete').onclick = async () => {
    $('team-menu').hidePopover();
    const team = state.savedTeams?.teams[state.teamIndex];
    if (!team || !await gameUi.confirm({ title: 'Delete team?', message: '“' + team.name + '” will be removed from your saved teams. Your ubus stay in your collection.',
      confirmLabel: 'Delete', danger: true })) return;
    const at = state.teamIndex;
    if (await persistTeams({ ...state.savedTeams, teams: state.savedTeams.teams.filter((_, i) => i !== at) })) {
      state.teamIndex = -1;
      state.setupTeamIndex = state.setupTeamIndex.map(i => i === at ? -1 : i > at ? i - 1 : i);
      undoStack = [];
    }
    updateTeamBar();
  };
  gameUi.dropdown($('team-more'), $('team-menu'), { align: 'end' });

  function quickSetup(team, previous) {
    const mode = previous?.mode ?? 'standard', level = previous?.level ?? 'easy';
    const rules = previous?.team.length === team.length ? previous.rules : sizedTeamRules(mode, team.length);
    return { mode, level, rules, side: previous?.side ?? 0, brawn: previous?.brawn, team: team.map(savedEntry) };
  }
  function setQuickSetup(setup) {
    state.lastCpuSetup = setup;
    try { localStorage.setItem(quickPlayKey, JSON.stringify(setup)); } catch {}
  }
  async function activateTeam(once) {
    if (!teamSlotsOf(state.draft) || applying) return;
    if (!once && !await saveTeam('save', true)) return;
    const team = [...state.draft], setup = quickSetup(team, state.lastCpuSetup);
    if (nextGuestPool && !signedIn()) {
      guestPool = saveGuestPool(nextGuestPool);
      state.guestTeam = guestTeam = guestPool.slice(0, 3);
    }
    // Returning home can synchronously resume the demo. Keep its old rules and pool together until then.
    undoStack = [];
    closeSheet();
    if (once) {
      oneGame ||= { previous: state.lastCpuSetup, roster: [...state.roster] };
      state.lastCpuSetup = setup;
    } else {
      oneGame = null;
      setQuickSetup({ ...setup, teamName: teamStatus().current?.name });
    }
    if (state.demo) newDemoGame(team);
    else if (!matchInProgress()) newMatch(false, team, { standby: true, rules: setup.rules });
    updateHome();
  }
  $('team-once').onclick = () => activateTeam(true);
  $('guest-reroll').onclick = () => {
    nextGuestPool = newGuestPool();
    state.draft = nextGuestPool.slice(0, state.draft.length);
    rosterSlots();
  };
  function updateTeamTitle(entries = state.roster) {
    if (!$('home-pack').hidden) return;
    const team = state.savedTeams?.teams[activeIndex(entries)];
    const title = $('home-title');
    const name = oneGame ? 'Next game' : team?.name;
    title.replaceChildren(...inTwo(name || 'Edit team'));
    if (name) (title.firstElementChild ?? title).prepend(gameUi.icon('edit'));
  }
  // Signed-in players start with the team they played last, else their top three favorites.
  async function accountTeam() {
    const [teamsDoc] = await Promise.all([loadTeams(), ubuList.load()]);
    if (teamsDoc?.last) {
      const { team } = restoreTeam(teamsDoc.last);
      if (team.every(Boolean)) { state.teamIndex = teamsDoc.teams.findIndex(t => sameSlots(t.slots.slice(0, team.length), teamsDoc.last)); return team; }
    }
    const favorites = ubuList.view(ubuList.items(), { sort: 'favorite' }).filter(item => item.model).slice(0, 3).map(entryFor);
    return favorites.length === 3 ? favorites : null;
  }
  // The standby lineup and fixed 1v1 matches field three: a team's first three, topped up from favorites.
  function threeOf(team) {
    if (!team) return null;
    const out = team.slice(0, 3);
    for (const item of ubuList.view(ubuList.items(), { sort: 'favorite' })) {
      if (out.length === 3) break;
      if (item.model && !out.some(entry => entry.key === item.serial)) out.push(entryFor(item));
    }
    return out.length === 3 ? out : null;
  }
  async function adoptAccountTeam() {
    if (!signedIn() || state.online?.active || !onGuestTeam()) return;
    const entries = await accountTeam();
    if (!entries || state.online?.active || !onGuestTeam()) return;
    state.draft = entries;
    if (state.demo) {
      const preferred = state.lastCpuSetup?.teamName;
      state.lastCpuSetup = { ...quickSetup(entries, state.lastCpuSetup), teamName: preferred };
      newDemoGame(entries);
    } else if (!matchInProgress()) newMatch(false, state.draft, { standby: true });
    updateHome();
  }
  // A signed-in player always fields their own ubus. Nothing starts until they have them.
  async function ownTeamReady() {
    for (;;) {
      try { await window.ubuStarter.ensureSignup(); await adoptAccountTeam(); return true; }
      catch (error) {
        if (!await gameUi.confirm({ title: 'Could not load your ubus', message: error.message, confirmLabel: 'Retry' })) return false;
      }
    }
  }
  // The session is checked again whenever its player comes back after a while. Only another player starts afresh.
  let player = window.getUbuSession?.()?.owner;
  window.addEventListener('ubu:session', async event => {
    const owner = event.detail?.owner ?? null;
    if (owner === player) { if (owner) void refreshTeams(); return; }
    player = owner;
    cancelQuickPlay();
    if (oneGame) state.lastCpuSetup = oneGame.previous;
    oneGame = null; resetEditor();
    state.savedTeams = null; state.teamIndex = -1; updateTeamBar(); updateHome();
    if (!event.detail?.owner) {
      state.setupBench = [[], []];
      state.setupTeamIndex = [-1, -1];
      if (managing() && sheetOpen()) closeSheet();
    }
    if (event.detail?.owner) try { await adoptAccountTeam(); } catch {}
    if (sheetOpen()) {
      // Signing out takes away owned ubus; a team of guest or random ubus stays as it is.
      if (!event.detail?.owner && state.setupFor !== 'lobby' && state.draft.some(entry => entry && entry.label !== 'Guest ubu' && !entry.temporary)) {
        state.draft = sidePool().slice(0, Math.max(1, state.draft.length));
      }
      void loadCollection();
      void loadTeams();
      const step = $('roster-dialog')?.dataset?.step;
      if (step === 'mode') setupStep('mode');
      else rosterSlots();
    }
  });
  // An unopened signup Bonus Pack takes the place of the home team until it is opened.
  function showSignupPack() {
    const signup = Boolean(window.ubuStarter.status?.signup);
    $('home-pack').hidden = !signup;
    $('home-lineup').hidden = signup;
    updateHome();
    if (signup) $('home-title').replaceChildren(...inTwo('Your Bonus Pack')); else updateTeamTitle();
    if (signup) window.loadMintScripts().catch(() => {}); // Optional preload. Opening the Mint retries and reports failures.
    const adopted = !signup && signedIn() ? ubuList.load({ refresh: true }).then(adoptAccountTeam).catch(() => {}) : null;
    if (window.ubuStarter.known) void Promise.resolve(adopted).then(() => $('home-pack').parentElement.classList.add('settled'));
  }
  window.addEventListener('ubu:starter', showSignupPack);
  document.addEventListener('DOMContentLoaded', showSignupPack); // The status may have come before this script.
  function updateSoundUI() {
    const slider = $('setting-sound-volume');
    const badge = $('setting-sound-val');
    if (slider) {
      slider.value = soundVolume;
      slider.style.setProperty('--fill-pct', `${soundVolume}%`);
    }
    if (badge) badge.textContent = `${soundVolume}%`;
  }
  function updateMusicUI() {
    const slider = $('setting-music-volume');
    const badge = $('setting-music-val');
    if (slider) {
      slider.value = musicVolume;
      slider.style.setProperty('--fill-pct', `${musicVolume}%`);
    }
    if (badge) badge.textContent = `${musicVolume}%`;
  }
  function updateAudioModeUI() {
    setSettingPill($('setting-audio-mode'), audioMode);
  }
  function applyAudioSettings() {
    const mute = $('pause-mute');
    mute.setAttribute('aria-pressed', String(muted));
    mute.title = muted ? 'Unmute audio' : 'Mute all audio';
    mute.setAttribute('aria-label', mute.title);
    showSetting('setting-mute', muted);
    if (window.ubuAudio) {
      window.ubuAudio.setInterfaceVolume(muted ? 0 : interfaceVolume / 100);
      window.ubuAudio.setSoundVolume?.(muted ? 0 : soundVolume / 100);
      window.ubuAudio.setMusicVolume?.(muted ? 0 : musicVolume / 100);
      window.ubuAudio.setAudioMode?.(audioMode);
      window.ubuAudio.setOrientation?.(state.fieldView.portrait);
    }
  }

  updateSoundUI();
  updateMusicUI();
  updateAudioModeUI();
  applyAudioSettings();

  $('pause-mute').onclick = $('setting-mute').onclick = () => {
    muted = !muted;
    try { localStorage.setItem('ububall-muted', muted ? 'on' : 'off'); } catch {}
    applyAudioSettings();
  };
  const uiSlider = $('setting-ui-volume');
  function showInterfaceLevel() {
    uiSlider.value = interfaceVolume;
    uiSlider.style.setProperty('--fill-pct', interfaceVolume + '%');
    $('setting-ui-val').textContent = interfaceVolume + '%';
  }
  showInterfaceLevel();
  uiSlider.oninput = () => {
    interfaceVolume = Number(uiSlider.value);
    showInterfaceLevel();
    window.ubuAudio.setInterfaceVolume(muted ? 0 : interfaceVolume / 100);
    try { localStorage.setItem('ububall-interface-volume', String(interfaceVolume)); } catch {}
  };
  uiSlider.onchange = () => ububallArcade.cue('press');
  const platform = window.ubuPlatform;
  if (platform?.hasHaptics()) {
    const haptics = $('setting-haptics');
    haptics.hidden = false;
    showSetting(haptics.id, platform.hapticsEnabled());
    haptics.onclick = () => {
      platform.setHapticsEnabled(!platform.hapticsEnabled());
      showSetting(haptics.id, platform.hapticsEnabled());
    };
  }
  const motionButton = $('setting-motion');
  function showMotion() {
    setSettingPill(motionButton, reducedMotion.matches ? 'reduced' : 'full');
    motionButton.disabled = reducedMotion.system;
    $('motion-source').hidden = !reducedMotion.system;
    motionButton.title = reducedMotion.system ? 'Reduced motion is enabled on this device' : 'Reduce interface motion';
  }
  motionButton.onclick = e => {
    const value = clickedSettingValue(e);
    reducedMotion.set(value ? value === 'reduced' : !reducedMotion.matches);
  };
  reducedMotion.addEventListener('change', showMotion);
  showMotion();
  const soundSlider = $('setting-sound-volume');
  if (soundSlider) {
    soundSlider.oninput = () => {
      soundVolume = Math.max(0, Math.min(100, Number(soundSlider.value) || 0));
      updateSoundUI();
      window.ubuAudio?.setSoundVolume?.(muted ? 0 : soundVolume / 100);
      try { localStorage.setItem('ububall-sound-volume', String(soundVolume)); } catch {}
      if (soundVolume === 0) window.ubuAudio?.stopMotion?.();
    };
  }

  const musicSlider = $('setting-music-volume');
  if (musicSlider) {
    musicSlider.oninput = () => {
      musicVolume = Math.max(0, Math.min(100, Number(musicSlider.value) || 0));
      updateMusicUI();
      window.ubuAudio?.setMusicVolume?.(muted ? 0 : musicVolume / 100);
      try { localStorage.setItem('ububall-music-volume', String(musicVolume)); } catch {}
      if (musicVolume === 0) stopFanfare();
    };
  }

  const audioModeBtn = $('setting-audio-mode');
  if (audioModeBtn) {
    audioModeBtn.onclick = e => {
      const picked = clickedSettingValue(e);
      audioMode = picked === 'stereo' || picked === 'mono' ? picked : (audioMode === 'stereo' ? 'mono' : 'stereo');
      updateAudioModeUI();
      window.ubuAudio?.setAudioMode?.(audioMode);
      try { localStorage.setItem('ububall-audio-mode', audioMode); } catch {}
    };
  }
  // Tabletop (hot-seat, device flat between the players): the controls turn to face whoever plans and
  // the rink never moves. Both bands take the taller one's height, so the rink sits midway between them.
  let tabletopOn = false;
  try { tabletopOn = localStorage.getItem('ububall-tabletop') === 'on'; } catch {}
  // Where the players sit: at the goals (the rink's ends) or along its sides. The rink keeps its orientation, so in
  // tabletop this setting takes the place of turning it.
  let tabletopSeats = 'goals';
  try { if (localStorage.getItem('ububall-tabletop-seats') === 'sides') tabletopSeats = 'sides'; } catch {}
  let tabletopKey = '', tabletopBand = { key: '', size: 0 };
  const tabletopOffered = () => Boolean(state.hotseat && !state.online?.active && !state.demo && !state.theater);
  const benchFits = matchMedia('(min-width: 68rem) and (min-height: 32.5625rem) and (orientation: landscape) and (not ((pointer: coarse) and (max-height: 600px)))');
  const sideDock = matchMedia('(orientation: landscape) and (pointer: coarse) and (max-height: 600px)');
  // How this match is shown. Settings asks each time it opens and whenever one of them changes.
  function showViewSettings() {
    const inMatch = isMatchShot(), turned = document.body.classList.contains('tabletop');
    // With a player at each goal the bands take the team cards' room.
    $('setting-hud').hidden = !inMatch || inDiscord || !benchFits.matches || document.body.dataset.tabletopAxis === 'x';
    setSettingPill($('setting-hud'), document.body.classList.contains('sidebars-hidden') ? 'open' : 'bench');
    $('setting-rink').hidden = !inMatch || turned;
    setSettingPill($('setting-rink'), state.fieldView.portrait ? 'upright' : 'across');
    $('setting-tabletop').hidden = !inMatch || !tabletopOffered();
    showSetting('setting-tabletop', tabletopOn);
    $('setting-seats').hidden = !turned;
    setSettingPill($('setting-seats'), tabletopSeats);
    $('setting-touch-aim').hidden = !matchMedia('(any-pointer: coarse)').matches;
    $('setting-sidebar').hidden = !sideDock.matches || turned;
    $('setting-reveal').hidden = Boolean(state.theater);
  }
  function applyTabletop(force = false) {
    const on = tabletopOn && tabletopOffered() && document.body.dataset.shot === 'match';
    const portrait = Boolean(state.fieldView?.portrait), facing = document.body.dataset.facing === '1' ? 1 : 0;
    // Players at the goals sit along the rink's length: top and bottom when it stands upright.
    const axis = on ? ((tabletopSeats === 'goals') === portrait ? 'y' : 'x') : '';
    // The bands' size depends on the room they have, the seating axis and the team size, never on who faces them.
    const layoutKey = on ? `${stadium.clientWidth}x${stadium.clientHeight}|${matchLayout().skaters}|${axis}|${portrait}` : '';
    const key = on ? `${layoutKey}|${facing}` : '';
    const body = document.body;
    if (!force && key === tabletopKey) return;
    tabletopKey = key;
    const [score, dock] = [':scope > .scoreboard', ':scope > .stadium-actions'].map(part => stadium.querySelector(part));
    const clear = el => { for (const prop of ['left', 'top', 'width', 'height', 'rotate']) el.style.removeProperty(prop); };
    clear(score); clear(dock);
    body.classList.toggle('tabletop', on);
    if (!on) {
      delete body.dataset.tabletopAxis; delete body.dataset.tabletopTurn;
      body.style.removeProperty('--tabletop-turn'); body.style.removeProperty('--tabletop-band');
      fitHud();
      return;
    }
    // Saffron's player sits at the bottom (y) or the left (x); Amethyst's opposite. The planner's dock is on
    // their side, the scoreboard across the rink, both turned to read from where they sit.
    const turn = axis === 'y' ? (facing ? 180 : 0) : (facing ? -90 : 90);
    body.dataset.tabletopAxis = axis; body.dataset.tabletopTurn = String(turn);
    body.style.setProperty('--tabletop-turn', `${turn}deg`);
    const w = stadium.clientWidth, h = stadium.clientHeight, length = axis === 'y' ? w : h;
    for (const el of [score, dock]) el.style.width = `${length}px`;
    fitHud(); // the scoreboard's layout and size follow the band before it is measured
    // Measured once per layout and reused when the facing flips, so a flip can never move the rink.
    if (tabletopBand.key !== layoutKey) tabletopBand = { key: layoutKey, size: Math.max(score.offsetHeight, dock.offsetHeight) };
    const band = tabletopBand.size;
    body.style.setProperty('--tabletop-band', `${band}px`);
    const near = facing ? 1 : 0;
    const spot = end => axis === 'y' ? [w / 2, end ? band / 2 : h - band / 2] : [end ? w - band / 2 : band / 2, h / 2];
    for (const [el, end] of [[dock, near], [score, 1 - near]]) {
      const [x, y] = spot(end);
      Object.assign(el.style, { left: `${x}px`, top: `${y}px`, height: `${band}px`, rotate: `${turn}deg` });
    }
  }
  // The match can open straight from a saved game, so follow the shot as well as sync().
  new MutationObserver(() => applyTabletop()).observe(document.body, { attributes: true, attributeFilter: ['data-shot'] });
  $('setting-rink').onclick = event => {
    const picked = clickedSettingValue(event);
    if (picked && (picked === 'upright') === Boolean(state.fieldView.portrait)) return;
    camera(toggleRotate);
    showViewSettings();
  };
  $('setting-seats').onclick = event => {
    tabletopSeats = clickedSettingValue(event) ?? (tabletopSeats === 'goals' ? 'sides' : 'goals');
    try { localStorage.setItem('ububall-tabletop-seats', tabletopSeats); } catch {}
    applyTabletop(true); showViewSettings(); draw();
  };
  // On a touch device, turning tabletop on also goes fullscreen (where the browser allows it; not iPhone or
  // Discord) and holds the screen's current orientation, since a device lying flat rotates at random.
  // Turning it off leaves the fullscreen it entered.
  const touchScreen = matchMedia('(pointer: coarse)');
  let tabletopFullscreen = false;
  async function enterTabletopFullscreen() {
    if (!document.fullscreenElement && document.fullscreenEnabled) {
      try { await document.documentElement.requestFullscreen(); tabletopFullscreen = true; } catch { return; }
    }
    try { await screen.orientation?.lock?.(screen.orientation.type); } catch {}
  }
  function leaveTabletopFullscreen() {
    try { screen.orientation?.unlock?.(); } catch {}
    if (tabletopFullscreen) { tabletopFullscreen = false; void exitOwnedFullscreen(); }
  }
  $('setting-tabletop').onclick = () => {
    tabletopOn = !tabletopOn;
    try { localStorage.setItem('ububall-tabletop', tabletopOn ? 'on' : 'off'); } catch {}
    if (tabletopOn && touchScreen.matches && !state.inDiscord) void enterTabletopFullscreen();
    else if (!tabletopOn) leaveTabletopFullscreen();
    applyTabletop(true); showViewSettings(); draw();
  };
  // Reveal moves shows the two teams' plans on successive beats before a local turn plays.
  let revealMoves = true;
  try { revealMoves = localStorage.getItem('ububall-reveal-moves') !== 'off'; } catch {}
  showSetting('setting-reveal', revealMoves);
  $('setting-reveal').onclick = () => {
    revealMoves = !revealMoves;
    showSetting('setting-reveal', revealMoves);
    try { localStorage.setItem('ububall-reveal-moves', revealMoves ? 'on' : 'off'); } catch {}
  };
  // The floating spin slider and touch aim aid are preferences kept per device.
  showSetting('setting-spin', state.spinSlider);
  $('setting-spin').onclick = () => {
    state.spinSlider = !state.spinSlider;
    showSetting('setting-spin', state.spinSlider);
    try { localStorage.setItem('ububall-spin-slider', state.spinSlider ? 'on' : 'off'); } catch {}
    draw();
  };
  const touchAimSetting = $('setting-touch-aim');
  if (touchAimSetting) {
    setSettingPill(touchAimSetting, state.touchAim);
    touchAimSetting.onclick = e => {
      const picked = clickedSettingValue(e);
      state.touchAim = picked && TOUCH_AIM_MODES.includes(picked)
        ? picked
        : TOUCH_AIM_MODES[(TOUCH_AIM_MODES.indexOf(state.touchAim) + 1) % TOUCH_AIM_MODES.length];
      setSettingPill(touchAimSetting, state.touchAim);
      try { localStorage.setItem('ububall-touch-aim', state.touchAim); } catch {}
      updateAimLoupe();
    };
  }
  // Match setup: a mode screen (rules and CPU level), then the team screen where only the ubu list
  // scrolls. Online play borrows the mode screen, and its lobby is the same team screen with the
  // invite on top and Ready in place of Start.
  const chosenMode = () => ububallMatch.RULES.filter(rule => $('rule-' + rule).checked).join('-') || 'standard';
  // Custom layers a local ruleset over the current mode and modifiers.
  const customToggle = $('rule-custom');
  const customOn = () => state.setupFor === 'cpu' && customToggle.checked;
  const editorRadii = s => {
    const equal = s?.stats?.mode === 'equal', baseRadius = s.ubu?.radius ?? ububallRules.UBU_RADIUS;
    const strength = (s.stats.strength ?? 100) / 100;
    const radiusOf = e => equal ? baseRadius : baseRadius * P.multiplier(e?.model?.stats?.size ?? 127) ** strength;
    if (boardSetup()) return boardTeams().map(team => team.map(radiusOf));
    const side = state.setupSide ? 1 : 0;
    const mine = Array.from({ length: s.roster[side ? 'right' : 'left'].count }, (_, i) => radiusOf(state.draft?.[i] ?? (fixedTeam() ? sidePool()[i] : null)));
    const other = Array.from({ length: s.roster[side ? 'left' : 'right'].count }, () => radiusOf(null));
    return side ? [other, mine] : [mine, other];
  };
  // The rink being set up takes its new shape along with the board cut around it.
  const SETUP_MORPH_MS = 380;
  let setupMorph = 0;
  function morphSetupRink(target) {
    const from = state.fieldView.rinkOverride, show = (rink, moving) => { state.fieldView.rinkOverride = rink; window.ububallPanels?.showRink(rink, moving); draw(); };
    if (setupMorph && target === setupMorph.target) return;
    cancelAnimationFrame(setupMorph?.frame); setupMorph = 0;
    if (!from || reducedMotion.matches || ['left', 'right', 'top', 'bottom', 'corner'].every(key => from[key] === target[key]) && JSON.stringify(from.goals) === JSON.stringify(target.goals)) { show(target, false); return; }
    const start = performance.now(), step = now => {
      const u = Math.max(0, (now - start) / SETUP_MORPH_MS);
      // Leaving setup part way hands the rink to the page's own move.
      if (!isSetupShot() || state.cameraMove) { setupMorph = 0; return; }
      if (u >= 1) { setupMorph = 0; show(target, false); return; }
      show(ububallRink.lerpRink(from, target, u * u * (3 - 2 * u)), true);
      setupMorph.frame = requestAnimationFrame(step);
    };
    setupMorph = { target, frame: requestAnimationFrame(step) };
  }
  let syncingSetupLineup = false;
  function syncSetupLineup() {
    if (syncingSetupLineup) return;
    syncingSetupLineup = true;
    try {
      if (state.setupFor === 'cpu' && sheetOpen()) {
        syncDraftSize(desiredTeamSize());
        rosterSlots();
      }
      modeSummary();
      syncBallisticOption();
      if (isSetupShot()) {
        const target = targetRinkFor(state.shot);
        if (state.cameraMove) state.pendingRinkOverride = target;
        else morphSetupRink(target);
      }
    } finally {
      syncingSetupLineup = false;
    }
  }
  let cupRules = null; // The rules of the tournament whose bracket is open.
  function targetRinkFor(nextShot) {
    if (['arcade', 'mint', 'collection', 'tour'].includes(nextShot)) return ububallRink.STANDARD_SHOWN;
    if (nextShot === 'rules' || nextShot === 'team') {
      if (state.setupFor === 'cpu' || managing()) {
        const r = chosenRules();
        if (r) return ububallMatch.physics(P, r).rink;
        if (customOn()) {
          const s = rulesEditor.settings();
          if (s?.rink && s.rink.width > 0 && s.rink.height > 0 && s.rink.corner >= 0 && s.rink.corner * 2 <= Math.min(s.rink.width, s.rink.height)) {
            return ububallRules.rinkGeometry(s);
          }
        }
      }
      return ububallRink.STANDARD_SHOWN;
    }
    // A bracket stands on the rink its matches are played on.
    return nextShot === 'home' && cupRules ? ububallMatch.physics(P, cupRules).rink : null;
  }
  // Custom edits on top of the Classic, Pulse and Blitz rules turned on beside it.
  const CPU_LEVELS = [{ value: 'easy', label: 'Easy' }, { value: 'medium', label: 'Medium' }, { value: 'hard', label: 'Hard' },
    { value: 'insane', label: 'Insane' }, { value: 'god', label: 'Ububall God' }, { value: 'ballistic', label: 'Ballistic' }];
  // Each side draws from its Brawn. The board keeps one ubu per slot until that Brawn changes.
  const boardPools = [null, null];
  let boardRolls = 0;
  function brawnEntries(side, count = ububallRules.MAX_TEAM_SIZE, brawn = board.brawn(side)) {
    const roll = ++boardRolls;
    return ububallTournament.brawnTeam(count, brawn).map((dna, n) =>
      ({ model: ubu.decode(ubu.fromCode(dna)), dna, label: 'CPU ubu', key: `cpu-${side}-${n}-${roll}` }));
  }
  const boardCpuEntry = i => {
    const side = i < ububallRules.MAX_TEAM_SIZE ? 0 : 1;
    return (boardPools[side] ||= brawnEntries(side))[i % ububallRules.MAX_TEAM_SIZE];
  };
  const BRAWN_LEVELS = Object.entries(ububallTournament.BRAWN).map(([value, b]) => ({ value, label: b.label }));
  // The ubus of a side's You slots, in order. The side being chosen is the draft itself.
  const sideDraft = side => side === (state.setupSide ? 1 : 0) ? state.draft : (state.setupDrafts[side] ||= []);
  // An ubu for a new You slot that neither side is using: a guest's next given ubu, the player's favorite, or a temporary one.
  function spareEntry(side) {
    const used = new Set([...sideDraft(0), ...sideDraft(1), ...state.setupBench[0], ...state.setupBench[1]].map(entry => entry?.key));
    const fresh = entry => entry && !used.has(entry.key);
    if (fixedTeam()) return (roomGuestPool() ?? (side ? amethystPool : guestPool)).find(fresh) ?? null;
    const owned = signedIn() ? ubuList.view(ubuList.items(), { sort: 'favorite' }).filter(item => item.model).map(entryFor).find(fresh) : null;
    if (board.inRoom()) return owned ?? null;
    return owned ?? { ...starterEntries(`filler${Date.now().toString(36)}`, 'Temporary ubu', 1)[0], key: `filler-${Math.random().toString(36).slice(2)}`, temporary: true };
  }
  // Every You slot has an entry, on both sides.
  function syncBoardDrafts() {
    for (const side of [0, 1]) {
      const list = sideDraft(side), want = board.humans(side).length;
      list.length = Math.min(list.length, want);
      while (list.length < want) {
        const entry = spareEntry(side);
        if (entry && teamIndexOf(side) >= 0) state.setupFillers[side].add(entry.key);
        list.push(entry);
      }
    }
  }
  // Both teams in kickoff order, with each player's ubus in their slots.
  function boardTeams() {
    return [0, 1].map(side => {
      let place = 0;
      return board.lineup(side).map(({ kind, i }) => kind === 'you' ? sideDraft(side)[place++] : boardCpuEntry(i));
    });
  }
  // The team being chosen moves to the other side, keeping both sides' picks.
  function swapSetupSide(side) {
    resetEditor();
    state.setupDrafts[state.setupSide ? 1 : 0] = state.draft;
    state.setupTeamIndex[state.setupSide ? 1 : 0] = state.teamIndex;
    state.teamIndex = state.setupTeamIndex[side] ?? -1;
    state.setupSide = side;
    state.draft = state.setupDrafts[side] ?? [];
    rosterSlot = 0; $('roster-status').textContent = '';
  }
  // A slot's art opens the collection for that slot.
  function pickFor(side, place) {
    if (side !== (state.setupSide ? 1 : 0)) swapSetupSide(side);
    syncBoardDrafts();
    rosterSlot = place; resetEditor();
    $('roster-slots').replaceChildren();
    setupStep('team');
    updateTeamBar();
    skateLineup(true);
  }
  const board = ububallBoard.create({ $, node, gameUi, Rules: ububallRules, hooks: {
    mode: chosenMode,
    custom: () => customOn(),
    sprite: model => ubuRender.spriteImg(model, 'board-art', 128),
    entry: (side, place) => sideDraft(side)[place],
    cpuEntry: boardCpuEntry,
    teamKeys,
    mateEntry,
    canAdd: side => Boolean(spareEntry(side)),
    roomRules,
    roomSide: side => roomRequest('side', { side }),
    async roomRemove(seat, name) {
      if (await gameUi.confirm({ title: `Remove ${name}?`, message: 'They won\'t be able to rejoin this room.', confirmLabel: 'Remove', cancelLabel: 'Keep', danger: true })) void roomRequest('remove', { seat });
    },
    inviteLabel: () => inDiscord ? 'Invite a friend' : 'Invite',
    async invite() {
      if (inDiscord) { try { await state.online.invite(); } catch (error) { ububallLobby.notice(error.message); } return; }
      ububallLobby.invite(state.online.inviteLink());
    },
    sizeFixed: n => tournaments.setTeamSize(n),
    customSizes: () => ['left', 'right'].map(side => rulesEditor.settings().roster[side].count),
    levels: () => CPU_LEVELS.filter(level => level.value !== 'ballistic' || ballisticOffered),
    brawns: () => BRAWN_LEVELS,
    customStats: () => rulesEditor.settings()?.stats.mode,
    brawnChanged: side => { boardPools[side] = null; },
    pick: pickFor,
    editLabel,
    humanChanged(side, place, added) {
      const list = sideDraft(side);
      if (teamIndexOf(side) >= 0 || state.setupBench[side].length) refitTeam(side);
      else if (added) list.splice(place, 0, spareEntry(side));
      else list.splice(place, 1);
      rosterSlot = 0;
    },
    // Changing control mid-setup keeps the teams already on the board.
    friendChanged() {
      state.setupKind = board.friendSide() == null ? 'cpu' : 'hotseat';
      const names = state.setupKind === 'hotseat' ? readLastHotseat()?.names : null;
      state.setupNames = [0, 1].map(side => playerName(names?.[side], side));
    },
    changed() {
      syncBoardTeams();
      syncSetupLineup();
      void checkBallistic(chosenRules());
    }
  } });
  function syncBoardTeams() {
    if (!board.humans(state.setupSide ? 1 : 0).length) swapSetupSide(board.homeSide());
    syncBoardDrafts();
  }
  // ---- Tournaments (docs/tournaments.md): the Tournament side of this board, the bracket on the ice and its matches. ----
  let setupGame = 'match';
  const tournamentSetup = () => setupGame === 'tournament' && state.setupFor === 'cpu' && !board.inRoom();
  // A tournament's rules: the rule card's mode with the board's rink and goal target at the tournament's team
  // size (the board holds it through `fixCount`), unless Custom sets a size of its own.
  function tournamentRules() {
    if (customOn()) {
      const rules = rulesEditor.rules(), counts = rules ? ububallMatch.rosterLayout(rules).counts : null;
      return rules && counts[0] !== counts[1] ? ububallRules.withRoster(rules, counts[0], counts[0]) : rules;
    }
    return board.rules(chosenMode());
  }
  // Teams a tournament entry can bring: your team now, then your saved teams.
  async function tournamentSources({ cached = false } = {}) {
    const entryTeam = list => list.filter(entry => entry?.dna).map(entry => ({ dna: entry.dna, ...ubuEditions.visual(entry.model), super: entry.equippedSuper?.id ?? null, player: entry }));
    const out = [{ id: 'current', label: 'Your team', team: entryTeam(state.roster.map(selectedArtwork)) }];
    if (signedIn() && (cached || await loadTeams())) {
      if (!cached) try { await ubuList.load(); } catch {}
      (state.savedTeams?.teams || []).forEach((saved, n) => out.push({ id: `saved-${n}-${saved.name}`, label: saved.name || `Team ${n + 1}`, team: entryTeam(restoreTeam(saved.slots).team) }));
    }
    return out.filter(source => source.team.length);
  }
  // The lineup editor works on a separate draft. Done applies it only to this entrant.
  let tournamentDraft = null;
  function editEntrant(team, name, done) {
    const saved = {};
    for (const field of ['setupSide', 'draft', 'setupBench', 'setupFillers', 'teamIndex', 'setupFor']) saved[field] = state[field];
    tournamentDraft = { saved, done, name };
    state.setupFor = 'tournament';
    state.setupSide = 0;
    state.draft = team.map(u => u.player ? { ...u.player } : {
      key: 'cup-' + u.dna, dna: u.dna, model: ubu.decode(ubu.fromCode(u.dna)), temporary: true, label: 'CPU ubu'
    });
    state.setupBench = [[], []];
    state.setupFillers = [new Set(), new Set()];
    state.teamIndex = -1;
    rosterSlot = 0;
    resetEditor();
    $('roster-status').textContent = '';
    setupStep('team');
  }
  function returnEntrant(apply) {
    const { saved, done } = tournamentDraft;
    const players = teamEntries().filter(Boolean).map(entry => ({ player: entry, dna: entry.dna, ...ubuEditions.visual(entry.model), super: entry.equippedSuper?.id ?? null }));
    Object.assign(state, saved);
    tournamentDraft = null;
    rosterSlot = 0;
    resetEditor();
    setupStep('mode');
    if (apply && players.length) done(players);
    syncSetupLineup();
  }
  const tournaments = ububallTournamentUi.create({ $, node, gameUi, T: ububallTournament, store: ububallTournamentStore, R: ububallReplay, ubu, Rules: ububallRules, hooks: {
    sprite(model, size) {
      const image = ubuRender.spriteImg(model, 't-art', size);
      if (image.tagName !== 'IMG' || image.alt) return image;
      // Uncached art initially has a transparent 1px source. Show its own miniature until ready.
      const preview = ubuRender.miniature(model, 't-art');
      image.addEventListener('load', () => { if (image.naturalWidth > 1) preview.replaceWith(image); });
      return preview;
    },
    reducedMotion, shareCup: ububallShare.tournament,
    celebrate: ububallArcade.cup, stopCup: ububallArcade.stopCup, roundCue: ububallArcade.round,
    miniature: model => ubuRender.miniature(model, 't-art'),
    levels: () => CPU_LEVELS.filter(level => level.value !== 'ballistic' || ballisticOffered),
    teamSize: () => tournamentRules() ? ububallMatch.rosterLayout(tournamentRules()).counts[0] : 3,
    rules: tournamentRules,
    sources: tournamentSources, teamRows, editEntrant, board: board.parts, brawns: () => BRAWN_LEVELS,
    atBracket: () => state.shot === 'home' && 'tournament' in document.body.dataset && !$('trophies-dialog').open && !state.theater,
    custom: () => customOn(),
    // The Team size stepper: every side of the board takes that size, so the rink and goal target follow it.
    teamSizeChanged(n) { board.fixCount(n); syncSetupLineup(); },
    openSetup: () => openSetup('mode', 'cpu', state.lastCpuSetup?.mode, state.lastCpuSetup?.level, state.roster, undefined, 'tournament'),
    showBracket(tournament) {
      cupRules = tournament?.rules ?? null;
      if (tournament) {
        if (sheetOpen()) closeSheet();
        $('roster-slots').replaceChildren();
        stopDemo();
        if (matchInProgress() && !state.tournamentMatch) finishCpuMatch();
        if (state.shot !== 'home') exitMatchMode();
        camera(() => { document.body.dataset.tournament = ''; });
        // The bracket is drawn on clear ice: the last match's skaters scatter off first.
        castTo(true);
      } else {
        camera(() => { delete document.body.dataset.tournament; });
        castTo(false);
        if (lobby.shown === 'tournament') lobby.shown = 'quick';
        void findTournament();
        startDemo();
      }
    },
    startMatch: startTournamentMatch,
    pausedMatchTurn(t, at) {
      const left = state.tournamentMatch;
      if (!left || left.done || left.id !== t.id || left.at.round !== at.round || left.at.index !== at.index || !matchInProgress()) return 0;
      return (state.turn || 1) + (state.phase === 'goal' ? 1 : 0);
    },
    pausedMatchScores: () => state.scores,
    dropMatch(t, at) {
      const left = state.tournamentMatch;
      if (!left || left.id !== t.id || left.at.round !== at.round || left.at.index !== at.index) return;
      left.done = true;
      if (matchInProgress()) finishCpuMatch();
      state.tournamentMatch = null;
      leaveMixed();
    },
    watch(replay, file) {
      watchReplay(replay, file, { back: { name: 'Back to bracket', go() { leaveReplay(); castTo(true); tournaments.redraw(); } } });
    }
  } });
  const results = ububallResults.create({
    $, state, viewTally, sideName, sideWins, updateRematch, statsController, replayStore, tournaments, getThemeColors, watchFinishedMatch,
    actions: { openSetup: () => openSetup('mode'), rematch, exitMatchMode, dropEntries: () => dropEntries() }
  });

  // Replay playback uses the same stage as the match. Keep the finished match intact
  // so returning restores its results, rematch lineups and tournament context. `seek` is a play to stop at.
  function watchFinishedMatch(replay, resume, seek = null) {
    if (state.online?.active || state.theater || state.phase !== 'over') return;
    const fields = ['tally', 'scores', 'turn', 'fouls', 'plans', 'guide', 'stats', 'phase', 'selected',
      'matchTicks', 'matchOvertime', 'play', 'roundTurns', 'simBodies', 'scoringPlayer', 'cpuMatchSeed'];
    const finished = Object.fromEntries(fields.map(key => [key, state[key]]));
    const { entries, bodies } = state.fieldView;
    state.fieldView.bodies = [];
    watchReplay(replay, null, { back: { name: 'Back to results', go: toResults } });
    if (seek) { state.theater.paused = true; seekReplay(seek.tick, state.theater, seek.turnIndex); }
    function toResults() {
      clearReplayViewer(false);
      Object.assign(state, finished);
      state.syncShownScores(state.scores);
      Object.assign(state.fieldView, { entries, bodies });
      showTeamLabels();
      buildTeam();
      enterMatch('match');
      sync();
      draw();
      resume();
    }
  }

  function leaveReplay() { exitMatchMode(); void dropEntries(); }
  $('replay-exit').onclick = () => state.theater?.back.go();
  function showSetupGame() {
    const on = tournamentSetup();
    $('roster-dialog').dataset.game = on ? 'tournament' : 'match';
    board.fixCount(on ? tournaments.teamSize() : null);
    if (on) void tournaments.openSetup();
    syncSetupLineup();
    startLabel();
  }
  $('trophies-close').onclick = () => $('trophies-dialog').close();
  $('trophies-dialog').addEventListener('close', () => { if (tournaments.active() && state.shot === 'home') tournaments.redraw(); });
  // A tournament match on the rink: each team's people (or the CPU at the tournament's Brain, including
  // watched CPU-vs-CPU matches) play it on the regular Match loop. The result goes back to the bracket when it ends.
  function startTournamentMatch(t, at, setup, { watched = false, fromStart = false, liveReplay = null } = {}) {
    // Left for the bracket partway through: Play or Watch live picks it up where it was unless From start was
    // chosen or a Real-mode background worker has already advanced past the paused turn.
    const left = state.tournamentMatch;
    if (left && !left.done && left.id === t.id && left.at.round === at.round && left.at.index === at.index && matchInProgress()) {
      const pausedTurn = (state.turn || 1) + (state.phase === 'goal' ? 1 : 0);
      const liveTurn = !fromStart && liveReplay?.turns?.length ? liveReplay.turns.length + 1 : 0;
      if (!fromStart && liveTurn <= pausedTurn) {
        left.watched = Boolean(watched || left.watched);
        enterMatch();
        return;
      }
      left.done = true;
      finishCpuMatch();
      state.tournamentMatch = null;
      leaveMixed();
    }
    clearReplayViewer();
    stopDemo();
    $('roster-slots').replaceChildren();
    const entries = (team, side) => team.map((u, n) => {
      const model = ubuEditions.decorate(ubu.decode(ubu.fromCode(u.dna)), u.edition);
      const entry = { model, dna: u.dna, key: `tournament-${side}-${n}`, label: 'Tournament ubu' };
      return u.super != null && model.supers.some(s => s % 8 === u.super) ? { ...entry, equippedSuper: resolveEquippedSuper({ model, equippedSuper: P.SUPERS[u.super] }) } : entry;
    });
    const players = [0, 1].map(team => setup.human[team]
      ? { id: team ? 'amethyst' : 'saffron', kind: 'human', team, name: setup.names[team] }
      : { id: `cpu${team}`, kind: 'cpu', team, level: setup.cpu[team], name: setup.names[team] });
    const humans = setup.human.filter(Boolean).length;
    state.hotseat = humans === 2;
    state.hotseatNames = [...setup.names];
    state.mixed = { players, home: [...(state.mixed?.home ?? state.roster)] };
    state.cpuMode = ububallMatch.builtInId(t.rules) || 'standard';
    state.cpuRules = ububallMatch.builtInId(t.rules) ? null : t.rules;
    state.cpuLevel = t.brain;
    state.tournamentMatch = { id: t.id, at, watched: Boolean(watched || !humans), recording: null, onEnd: endTournamentMatch };
    newMatch(true, entries(setup.teams[0], 0), {
      opponents: entries(setup.teams[1], 1),
      rules: t.rules,
      side: 0,
      seed: setup.seed,
      liveReplay: fromStart ? null : liveReplay
    });
    enterMatch();
  }
  // The match's end reaches the bracket once, with its replay (kept with the tournament, not in the replay list).
  async function endTournamentMatch() {
    const tm = state.tournamentMatch;
    if (!tm) return;
    if (tm.endPromise) return tm.endPromise;
    tm.done = true;
    const winner = tm.recording?.final?.winner ?? (state.scores[0] === state.scores[1] ? null : state.scores[0] > state.scores[1] ? 0 : 1);
    tm.endPromise = winner !== null
      ? tournaments.matchEnded(tm.id, tm.at, { scores: [...state.scores], winner }, tm.recording, tm.watched ? 'watched' : 'played')
      : Promise.resolve();
    await tm.endPromise;
  }
  $('summary-bracket').onclick = async () => {
    await endTournamentMatch();
    closeSummary();
    state.tournamentMatch = null;
    leaveMixed();
    await tournaments.back();
  };
  if ($('cpu-watch-sim')) {
    $('cpu-watch-sim').onclick = async () => {
      const tm = state.tournamentMatch;
      if (!tm || tm.done) return;
      const ok = await tournaments.confirmSimIt(tm.at);
      if (tm !== state.tournamentMatch || tm.done || state.phase === 'over' || state.shot !== 'match') return;
      if (!ok) { resumeCpuSpectate(); return; }
      cancelAutoCpuTurn();
      exitMatchMode();
      void dropEntries();
      await tournaments.simIt(tm.at);
    };
  }
  if ($('cpu-watch-leave')) {
    $('cpu-watch-leave').onclick = () => leaveMatchMenu($('cpu-watch-leave'), false);
  }
  const baseOf = mode => ({ rules: ububallRules.builtIn(mode), name: mode === 'standard' ? 'Standard' : ububallMatch.modeName(mode) });
  const rulesEditor = ububallRulesEditor.create({ $, Rules: ububallRules, getRadii: editorRadii, getBase: () => baseOf(chosenMode()), onChange: (ok, live) => { if (customOn()) showEditedRules(live); } });
  ububallBlueprint.create({ editor: rulesEditor, Rules: ububallRules, draw, busy: () => Boolean(state.cameraMove), close: closeRules });
  const editingRules = () => 'blueprint' in document.body.dataset;
  // Rules being edited, on the rink and the board. A drag only moves what is there, and the rest catches up when it ends.
  function showEditedRules(live) {
    const settings = rulesEditor.settings(), counts = [settings.roster.left.count, settings.roster.right.count], tokens = $('roster-slots').querySelectorAll('.board-token');
    if (!tournamentSetup() && counts.some((n, side) => n !== board.counts()[side])) { board.fitCounts(counts); syncBoardTeams(); live = false; }
    if (!live || state.cameraMove || tokens.length !== counts[0] + counts[1]) { syncSetupLineup(); return; }
    const rink = ububallRules.rinkGeometry(settings), f = rink.frame;
    cancelAnimationFrame(setupMorph?.frame); setupMorph = 0;
    state.fieldView.rinkOverride = rink;
    window.ububallPanels.showRink(rink, true);
    [0, 1].flatMap(side => rulesEditor.spots(side)).forEach((p, n) => tokenAt(tokens[n], p, settings.ubu.radius, f));
    fitTeams();
    draw();
  }
  // The rules New match would play, or null while custom rules have problems.
  const sizedTeamRules = (mode, n) => ububallRules.sized(mode, { left: n, right: n });
  const chosenRules = () => {
    if (managing()) return sizedTeamRules(chosenMode(), desiredTeamSize());
    if (state.setupFor === 'tournament') return tournamentRules();
    if (state.setupFor !== 'cpu') return ububallRules.builtIn(chosenMode());
    if (!customOn()) return board.rules(chosenMode());
    if (tournamentSetup()) return tournamentRules();
    const rules = rulesEditor.rules();
    if (!rules) return null;
    // A custom rink may not fit a newly enlarged lineup. Keep the editor available to fix it.
    try { return ububallRules.withRoster(rules, ...board.counts()); } catch { return null; }
  };
  function duelInfo(rules) {
    const view = state.setupFor === 'lobby' ? state.lobbyView?.state : state.online?.state;
    const names = [0, 1].map(side => view?.occupied[side] ? ububallLobby.label(view, side) : state.setupFor === 'rules' ? sideName(side) : 'Open');
    // The lobby may still be showing the previous mode while the player edits Blitz.
    return { names, goal: ububallMatch.goalsToWin(rules), seconds: (ububallMatch.planningMilliseconds(rules) ?? 20000) / 1000 };
  }
  const modeSummary = () => {
    const rules = chosenRules();
    const fitBad = rules && state.setupFor === 'cpu' ? setupRosterProblems(rules, state.draft).length > 0 : false;
    const summary = rules && !fitBad ? ububallMatch.rulesName(rules) : 'Fix the highlighted rules to play';
    $('mode-summary').textContent = summary;
    $('custom-edit').querySelector('strong').textContent = rules && !fitBad ? rulesEditor.name || 'Custom rules' : 'Fix the rules';
    $('custom-edit').toggleAttribute('data-broken', !rules || Boolean(fitBad));
    board.renderRules(state.setupFor === 'lobby' || state.setupFor === 'rules' ? duelInfo(rules) : null);
    $('sheet-next').disabled = !rules || fitBad;
    $('sheet-start').disabled = !rules || fitBad;
    startLabel();
    // Which rules are on isn't something the board can see change.
    ububallPanels.refresh();
  };
  function startLabel() {
    if (!boardSetup()) return;
    // A rule change can change the teams' size, their seeding or the rink: the bracket on the ice follows.
    if (tournamentSetup()) { $('sheet-start-label').textContent = 'Start'; tournaments.preview(); return; }
    const room = board.inRoom() ? state.roomView : null;
    const reviewing = room?.reviewing?.filter((v, i) => v && room.connected[i]).length;
    const canStart = !room || (!reviewing && room.hostSeat === room.seat && [0, 1].every(side => room.sides.some((s, i) => s === side && room.connected[i])));
    const watching = !room && !board.humans(0).length && !board.humans(1).length;
    $('sheet-start-label').textContent = canStart ? watching ? 'Watch' : 'Start' : room.hostSeat !== room.seat ? `Waiting for ${room.names[room.hostSeat] || 'the host'}` : reviewing ? reviewing + ' reviewing results' : 'Waiting for players';
    if (!canStart) $('sheet-start').disabled = true;
  }
  // The rules last chosen on the board. It reopens on them, as it does on its sizes, whether or not a match started.
  let setupRulesChoice = null;
  // What Match opens on. Its preview on Home shows the same.
  const matchSetup = () => setupRulesChoice ?? { mode: state.lastCpuSetup?.mode ?? state.cpuMode, rules: state.cpuRules ?? state.lastCpuSetup?.rules ?? null };
  function rememberRules() {
    if (state.setupFor !== 'cpu' || board.inRoom() || tournamentSetup() || state.tourStop) return;
    const rules = customOn() ? chosenRules() : null;
    if (rules || !customOn()) setupRulesChoice = { mode: chosenMode(), rules };
  }
  let ruleVisit = null;
  function editRules() {
    if (board.inRoom() || editingRules()) return;
    // Live roster previews can move skaters between the ice and the bench.
    const custom = customOn(), restoreSlots = board.saveSlots();
    const drafts = [0, 1].map(side => sideDraft(side).slice());
    const bench = state.setupBench.map(list => list.slice()), fillers = state.setupFillers.map(set => new Set(set));
    if (!customOn()) {
      customToggle.checked = true;
      rulesEditor.load(board.rules(chosenMode()));
    }
    if (!tournamentSetup()) {
      const current = chosenRules();
      const { left, right } = rulesEditor.settings().roster;
      if (current && (left.count !== board.counts()[0] || right.count !== board.counts()[1])) {
        rulesEditor.load(current, rulesEditor.name);
      }
    }
    // The setup board makes way for a drawing of the rink (ububall-blueprint.js).
    const visit = rulesEditor.open();
    ruleVisit = {
      changed: visit.changed,
      cancel() {
        visit.restore();
        customToggle.checked = custom;
        restoreSlots();
        state.setupDrafts = drafts;
        state.draft = drafts[setupSideIndex()];
        state.setupBench = bench;
        state.setupFillers = fillers;
      }
    };
    camera(() => { document.body.dataset.blueprint = ''; });
    rulesEditor.show();
    syncSetupLineup();
    if (tournamentSetup()) tournaments.renderSetup();
    if (gameUi.byKeys()) $('rules-tabs').querySelector('[aria-selected="true"]').focus();
  }
  $('custom-open').onclick = $('custom-edit').onclick = editRules;
  $('custom-clear').onclick = () => {
    customToggle.checked = false;
    rememberRules();
    board.render();
    syncSetupLineup();
    if (tournamentSetup()) tournaments.renderSetup();
  };
  // Back to the setup board. True when there was a drawing to put away.
  function closeRules(apply = false) {
    if (!editingRules()) return false;
    const visit = ruleVisit;
    if (apply || !visit?.changed()) finishRules(apply);
    else if (!visit.asking) {
      visit.asking = true;
      void gameUi.confirm({ title: 'Discard rule changes?',
        message: 'Apply uses these rules for this ' + (tournamentSetup() ? 'tournament' : 'match') + '. Saved presets stay on this device.',
        confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true }).then(discard => {
        visit.asking = false;
        if (discard && ruleVisit === visit && editingRules()) finishRules(false);
      });
    }
    return true;
  }
  function finishRules(apply) {
    if (apply) keepRules();
    else {
      ruleVisit?.cancel();
      board.render();
      syncSetupLineup();
      if (tournamentSetup()) tournaments.renderSetup();
    }
    ruleVisit = null;
    camera(() => { delete document.body.dataset.blueprint; });
    // Its ubus are menus again.
    rosterSlots();
    if (gameUi.byKeys()) $(customOn() ? 'custom-edit' : 'custom-open').focus();
  }
  function keepRules() {
    if (!editingRules() || !customOn()) return;
    // Rules left as they were, or that the board's own pickers can show, aren't custom.
    const edited = tournamentSetup() ? rulesEditor.rules() : chosenRules();
    if (edited && ububallRules.same(edited, board.rules(chosenMode()))) customToggle.checked = false;
    else if (edited && !tournamentSetup()) {
      const sized = ububallRules.sizedOf(edited);
      if (sized?.mode === chosenMode()) { customToggle.checked = false; board.pin(sized); }
    }
    rememberRules();
    board.render();
    syncSetupLineup();
    if (tournamentSetup()) tournaments.renderSetup();
  }
  $('team-player-name').onclick = async () => {
    const side = state.setupSide ? 1 : 0, colour = side ? 'Amethyst' : 'Saffron';
    const typed = await gameUi.ask({ title: `${colour} player`, confirmLabel: 'Save',
      input: { label: 'Name', maxLength: 20, value: state.setupNames[side] } });
    if (typed == null) return;
    state.setupNames[side] = playerName(typed, side);
    setupStep('team');
  };
  $('team-random').onclick = () => {
    checkpoint();
    const count = desiredTeamSize();
    state.draft = starterEntries(`random${state.setupSide}x${Date.now().toString(36)}`, 'Guest ubu', count);
    state.setupBench[state.setupSide ? 1 : 0] = [];
    state.setupFillers[state.setupSide ? 1 : 0] = new Set();
    state.teamIndex = -1;
    rosterSlot = 0; changed(0);
  };
  // Ballistic is offered only where a model covers the rules being set up.
  let ballisticOffered = false;
  const checkedModels = new Map(), availableModels = new Map();

  // Ballistic plays the standard 3v3 game with its Standard and Pulse specialists and other rules with the
  // custom model when that model's capabilities cover them. The CPU worker answers for the exact rules.
  const ballisticKey = rules => JSON.stringify([rules.defaults, rules.settings]);
  function hasBallisticWeights(rules) {
    return Boolean(rules) && availableModels.get(ballisticKey(rules)) === true;
  }
  function syncBallisticOption() {
    const rules = chosenRules();
    if (rules && !checkedModels.has(ballisticKey(rules))) void checkBallistic(rules);
    // The last answer stands until new rules have theirs, so the level isn't taken away and put back on every tap.
    const available = rules && !availableModels.has(ballisticKey(rules)) ? ballisticOffered : hasBallisticWeights(rules);
    if (ballisticOffered !== available) {
      ballisticOffered = available;
      if (sheetOpen()) board.render();
    }
    startLabel();
  }
  function checkBallistic(rules) {
    if (!rules) return Promise.resolve(false);
    const key = ballisticKey(rules);
    if (!checkedModels.has(key)) {
      // Custom rules can change on every edit; keep the answers bounded.
      if (checkedModels.size >= 64) { checkedModels.clear(); availableModels.clear(); }
      checkedModels.set(key, cpuClient.hasNeuralWeights(rules).then(available => {
        availableModels.set(key, available);
        if (state.setupFor === 'cpu') syncBallisticOption();
        updateHome();
        return available;
      }));
    }
    return checkedModels.get(key);
  }
  // A resumed Ballistic match whose rules no model here covers asks before playing on against Ububall God.
  async function confirmResumedBallistic() {
    if (state.cpuLevel !== 'ballistic' || await checkBallistic(state.fieldView.rules).catch(() => false) || state.cpuLevel !== 'ballistic') return;
    const dialog = gameUi.blocking({
      title: 'Ballistic unavailable',
      message: 'This match was against Ballistic, but no Ballistic model on this device covers its rules. Continue the match against Ububall God?',
      confirmLabel: 'Continue with Ububall God',
      onConfirm: () => {
        dialog.close();
        dialog.remove();
        state.cpuLevel = 'god';
        if (state.phase === 'plan') saveActiveMatch();
        updateHome();
      }
    });
  }
  for (const rule of ububallMatch.RULES) $('rule-' + rule).addEventListener('change', () => {
    if (customOn()) {
      const before = ububallMatch.RULES.filter(r => r === rule ? !$('rule-' + r).checked : $('rule-' + r).checked).join('-') || 'standard';
      rulesEditor.rebase(ububallRules.builtIn(before));
    }
    rememberRules();
    syncSetupLineup();
    if (state.setupFor === 'cpu') { board.render(); void checkBallistic(chosenRules()); }
    if (board.inRoom()) roomRules({ size: state.roomView.rink.size, goals: state.roomView.rink.goals });
  });
  // Without a match this session, the last CPU setup (kept across reloads) supplies the mode and custom rules.
  function openSetup(step, purpose = 'cpu', mode = state.cpuRules || !state.lastCpuSetup?.rules ? state.cpuMode : state.lastCpuSetup.mode, level = state.cpuLevel,
    team = state.roster, rules = purpose === 'cpu' ? state.cpuRules ?? state.lastCpuSetup?.rules ?? null : null, game = 'match') {
    tournamentDraft = null; nextGuestPool = null;
    setupGame = game;
    setQuickPlayStatus('');
    state.setupFor = purpose; resetSetupSlots();
    state.setupKind = purpose === 'cpu' && board.friendSide() != null ? 'hotseat' : 'cpu';
    state.setupDrafts = [null, null];
    state.setupTeamIndex = [-1, -1];
    state.setupBench = [[], []];
    state.setupFillers = [new Set(), new Set()];
    if (purpose === 'cpu') state.teamIndex = -1;
    resetEditor();
    state.setupNames = ['Saffron', 'Amethyst'];
    state.setupSide = purpose === 'cpu' && state.setupKind === 'cpu' ? board.homeSide() : 0;
    for (const rule of ububallMatch.RULES) $('rule-' + rule).checked = ububallMatch.rule(mode, rule);
    // Rules a board size made reopen on the board; any others are custom rules. The board already holds the last
    // match's choices, so only rules from elsewhere (a replay) set them.
    const sizedRules = rules ? ububallRules.sizedOf(rules) : null;
    if (sizedRules && purpose === 'cpu') {
      for (const rule of ububallMatch.RULES) $('rule-' + rule).checked = ububallMatch.rule(sizedRules.mode, rule);
      if (rules !== state.cpuRules && rules !== state.lastCpuSetup?.rules) {
        board.fitCounts(ububallMatch.rosterLayout(rules).counts);
        board.pin(sizedRules);
      }
    }
    customToggle.checked = Boolean(rules) && !sizedRules && purpose === 'cpu';
    if (customToggle.checked) rulesEditor.load(rules);
    modeSummary();
    $('rules-status').textContent = '';
    $('roster-dialog').toggleAttribute('data-room', board.inRoom());
    if (purpose === 'rules') rulesGameNumber = state.online.state.gameNumber;
    if (purpose === 'cpu') syncBallisticOption();
    state.draft = (purpose === 'cpu' ? team.filter(Boolean) : team).map(selectedArtwork); rosterSlot = 0; $('roster-status').textContent = '';
    if (purpose === 'pick') matchActiveTeam();
    if (state.setupKind === 'hotseat') loadHotseatSetup();
    if (purpose === 'cpu') {
      if (customToggle.checked) board.fitCounts(ububallMatch.rosterLayout(rules).counts);
      // The last mixed lineup's ubus come back with its slots.
      if (boardDrafts && step === 'mode' && !board.inRoom()) {
        state.setupDrafts = [...boardDrafts];
        state.draft = state.setupDrafts[state.setupSide] ?? state.draft;
      }
      syncDraftSize(desiredTeamSize());
      syncBoardDrafts();
      matchSavedTeams();
      board.open(level);
      showSetupGame();
      if (signedIn()) void Promise.all([loadTeams(), ubuList.load()]).then(() => { if (boardSetup() && sheetOpen()) { matchSavedTeams(); board.render(); } }).catch(() => {});
    }
    $('roster-scroll').scrollTop = 0;
    void loadCollection();
    setupStep(step);
    modeSummary();
    openSheet();
    if (purpose === 'cpu') void checkBallistic(chosenRules() ?? ububallRules.builtIn(mode));
  }
  // The online lobby. A guest seat fields the room's own three ubus; otherwise the player
  // picks from their collection, starting from their current, last or favorite team.
  const lobbyEntries = team => team.map((p, i) => {
    const model = ubu.decode(ubu.fromCode(p.dna));
    return { model, dna: p.dna, label: 'Guest ubu', key: 'online-' + i };
  });
  // An online room: the New match board, with the server deciding the seats. The player's own team goes back to the
  // server as they change it, and comes from the server when it changed there (their side made room for someone).
  let roomSent = null, roomTimer = 0, roomBusy = false;
  const roomRosterKey = list => JSON.stringify((list || []).map(entry => [entry.serial ?? entry.dna, entry.superId]));
  const draftRosterKey = () => JSON.stringify(state.draft.map((entry, i) => [entry.key?.startsWith('online-') ? entry.dna : entry.key, resolveEquippedSuper(entry, i).id]));
  function mateEntry(entry) {
    if (!entry) return null;
    const model = ubuEditions.decorate(ubu.decode(ubu.fromCode(entry.dna)), entry.edition);
    return { model, dna: entry.dna, equippedSuper: { ...P.SUPERS[entry.superId], ...P.superMastery(model.supers, entry.superId) } };
  }
  function roomDraft(view) {
    const pool = view.guestTeam ? lobbyEntries(view.guestTeam) : null;
    return (view.rosters[view.seat] || []).flatMap(entry => {
      const own = pool ? pool.find(item => item.dna === entry.dna) : ubuList.get(entry.serial)?.model ? entryFor(ubuList.get(entry.serial)) : null;
      return own ? [{ ...own, equippedSuper: { ...P.SUPERS[entry.superId], ...P.superMastery(own.model.supers, entry.superId) } }] : [];
    });
  }
  async function roomRequest(action, data) {
    roomBusy = true;
    try { await state.online.roomCall(action, data); }
    catch (error) { ububallLobby.notice(error.message); }
    finally { roomBusy = false; }
  }
  function roomRules({ size, goals }) { void roomRequest('rules', { mode: chosenMode(), size, goals }); }
  function sendRoomTeam() {
    if (!board.inRoom() || state.draft.some(entry => !entry?.model)) return;
    clearTimeout(roomTimer); roomTimer = 0;
    const key = draftRosterKey();
    if (key === roomSent) return;
    roomTimer = setTimeout(async () => {
      roomTimer = 0;
      const supers = state.draft.map((entry, i) => resolveEquippedSuper(entry, i).id), guest = state.roomView.guestTeam;
      roomSent = key;
      await roomRequest('team', { ...(guest ? { picks: state.draft.map(entry => guest.findIndex(g => g.dna === entry.dna)) } : { serials: state.draft.map(entry => entry.key) }), supers, gameNumber: state.roomView.gameNumber });
      if (!guest) rememberTeam();
    }, 250);
  }
  // Only a room's host changes its rules. Everyone else reads them.
  const lockRules = on => { for (const el of [$('goal-pick'), $('rink-pick'), ...ububallMatch.RULES.map(rule => $('rule-' + rule).parentElement)]) el.inert = on; };
  async function showRoom(view, open) {
    const gen = ++state.lobbyGeneration, entering = !board.inRoom(), previous = state.roomView;
    state.roomView = view;
    if (entering && !view.guestTeam && signedIn()) {
      try { await Promise.all([ubuList.load(), loadTeams()]); } catch {}
      if (gen !== state.lobbyGeneration) return;
    }
    const side = view.sides[view.seat], key = roomRosterKey(view.rosters[view.seat]);
    if (entering) {
      const draft = roomDraft(view);
      board.setRoom(view, Math.max(1, draft.length));
      state.setupFor = 'cpu';
      openSetup('mode', 'cpu', view.mode, state.cpuLevel, draft, null);
      roomKeyFromServer(key);
    } else {
      // In a room the draft belongs to a player, even if they move to another bench.
      const moved = side !== setupSideIndex();
      if (moved) {
        resetEditor();
        state.setupSide = side;
        state.setupDrafts = [null, null];
        state.setupBench.reverse(); state.setupFillers.reverse(); state.setupTeamIndex.reverse();
      }
      for (const rule of ububallMatch.RULES) $('rule-' + rule).checked = ububallMatch.rule(view.mode, rule);
      // The server's team wins unless this player has just changed theirs.
      if ((moved || (!roomBusy && !roomTimer)) && key !== lastServerKey) {
        state.draft = roomDraft(view);
        state.setupBench[side] = [];
        state.setupFillers[side].clear();
        matchActiveTeam();
        roomKeyFromServer(key);
      }
      board.setRoom(view, Math.max(1, state.draft.length));
      if (!sheetOpen() && open) { openSheet(); setupStep('mode'); }
    }
    $('room-last').hidden = !results.hasLast();
    ububallLobby.updateRoom(previous, view);
    lockRules(!view.canChangeRules);
    if (sheetOpen()) { board.render(); syncSetupLineup(); }
  }
  // What the server last said this player's team is; what's on the board then needs no sending.
  let lastServerKey = null;
  function roomKeyFromServer(key) {
    clearTimeout(roomTimer); roomTimer = 0;
    lastServerKey = key; roomSent = draftRosterKey();
  }
  // Leaving a room or reaching kickoff puts the local board back.
  function closeRoomBoard() {
    if (!board.inRoom()) return;
    clearTimeout(roomTimer); roomTimer = 0; roomBusy = false; roomSent = null; lastServerKey = null;
    if (sheetOpen()) {
      if (state.online?.state?.game && state.online.state.phase !== 'lobby' && isSetupShot()) state.handoffToMatch = true;
      closeSheet();
    }
    board.leaveRoom(); state.roomView = null;
    $('invite-sheet').close(); ububallLobby.notice('');
    $('roster-dialog').removeAttribute('data-host');
    const sheet = $('roster-dialog');
    sheet.removeAttribute('data-room'); lockRules(false);
    $('room-last').hidden = true;
  }
  $('room-last').onclick = () => results.last();
  $('room-ready').onclick = () => {
    const room = state.roomView;
    if (roomBusy || roomTimer) { ububallLobby.notice('Saving your lineup…'); return; }
    void roomRequest('room-ready', { ready: !room.ready[room.seat] });
  };
  // Teammates' arrows, kept by body and eased toward each update, so a 20-a-second relay draws smoothly.
  let mateTargets = [], mateFrame = 0;
  const angleGap = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  function stepMateArrows() {
    mateFrame = 0;
    let moving = false;
    mateTargets.forEach((target, i) => {
      const shown = state.teamPlans[i];
      if (!target || !shown) return;
      const turn = angleGap(shown.angle, target.angle), grow = target.power - shown.power;
      if (Math.abs(turn) < .002 && Math.abs(grow) < .002) { shown.angle = target.angle; shown.power = target.power; return; }
      shown.angle += turn * .4; shown.power += grow * .4; moving = true;
    });
    draw();
    if (moving) mateFrame = requestAnimationFrame(stepMateArrows);
  }
  function setMateMoves(bodies, moves) {
    bodies.forEach((body, n) => {
      const move = moves[n];
      if (!move) return;
      mateTargets[body] = move;
      state.teamPlans[body] = state.teamPlans[body] ? { ...move, angle: state.teamPlans[body].angle, power: state.teamPlans[body].power, mate: true } : { ...move, mate: true };
    });
    if (!mateFrame) mateFrame = requestAnimationFrame(stepMateArrows);
  }
  function teamMovesArrived({ seat, turn, moves }) {
    const s = state.online?.state, bodies = s?.room?.owners?.[seat];
    if (s?.phase === 'plan' && s.turn === turn && bodies?.length === moves.length) setMateMoves(bodies, moves);
  }
  // A room's match state beyond what two sides can say: teammates' arrows and tags, and news about who dropped.
  let roomNote = null, roomBefore = null;
  function adoptRoomState(s) {
    const room = s?.room;
    if (!room?.game) { state.teamPlans = null; mateTargets = []; cancelAnimationFrame(mateFrame); mateFrame = 0; roomBefore = null; roomNote = null; $('mate-tags').replaceChildren(); $('room-banner').hidden = true; return; }
    const before = roomBefore, nameOf = seat => seat === room.seat && !room.spectator ? 'You' : room.names[seat] || 'Guest';
    roomBefore = room;
    if (before?.owners && room.owners && before.gameNumber === room.gameNumber) room.owners.forEach((held, seat) => {
      const was = before.owners[seat] ?? [];
      if (held.length && !was.length && before.connected[seat] === false && room.connected[seat]) roomNote = { text: `${nameOf(seat)} ${seat === room.seat ? 'are' : 'is'} back`, until: state.online.now() + 3000 };
      if (held.length > was.length && !(held.length && !was.length)) {
        const from = before.owners.findIndex((list, other) => other !== seat && list.length && !room.owners[other].length);
        if (from >= 0) roomNote = { text: `${nameOf(seat)} took over ${room.names[from] || 'Guest'}'s ubus`, until: state.online.now() + 3000 };
      }
    });
    // Arrows for teammates' ubus: the server's latest, then whatever is relayed.
    if (room.spectator || s.phase !== 'plan') { state.teamPlans = null; mateTargets = []; }
    else {
      const fresh = !state.teamPlans || state.teamPlansTurn !== s.turn;
      if (fresh) { state.teamPlans = []; mateTargets = []; state.teamPlansTurn = s.turn; }
      const mine = new Set(room.owned ?? []);
      state.teamPlans.forEach((_, body) => { if (mine.has(body)) { delete state.teamPlans[body]; delete mateTargets[body]; } });
      for (const [seat, moves] of Object.entries(room.teamMoves ?? {})) if (room.owners?.[seat]?.length === moves.length && (fresh || before?.owners?.[seat]?.join() !== room.owners[seat].join())) setMateMoves(room.owners[seat], moves);
    }
    renderMateTags(s);
  }
  function renderMateTags(s) {
    const room = s.room, host = $('mate-tags');
    const tags = room.spectator || s.phase !== 'plan' ? [] : room.sides.flatMap((side, seat) => side !== s.seat || seat === room.seat ? [] :
      (room.owners?.[seat] ?? []).map(body => {
        const tag = node('div', { className: 'mate-tag' }, node('span', { textContent: room.names[seat] || 'Guest' }), ...(room.locked[seat] ? [gameUi.icon('check')] : []));
        tag.dataset.body = String(body);
        tag.toggleAttribute('data-away', !room.connected[seat]);
        return tag;
      }));
    if (!room.spectator && s.phase === 'plan') for (const body of room.owned ?? []) {
      if (room.home?.[room.seat]?.includes(body)) continue;
      const ring = node('i', { className: 'cover-ring' });
      ring.dataset.body = String(body);
      tags.push(ring);
    }
    host.replaceChildren(...tags);
  }
  // Runs with the clock: the tags follow their ubus, and the banner counts down.
  function updateRoomStatus(s) {
    const room = s?.room, banner = $('room-banner');
    if (!s?.game || s.phase === 'over') { if (!banner.hidden) banner.hidden = true; return; }
    if (!room || state.onlineDisconnected) { ububallLive.clock(state, s); return; }
    if ($('live-players').open) $('live-clock').textContent = s.deadline ? 'Live · ' + Math.max(0, Math.ceil((s.deadline - state.online.now()) / 1000)) + 's left' : 'Live match';
    for (const tag of $('mate-tags').children) {
      const body = state.fieldView.bodies?.[Number(tag.dataset.body)];
      if (!body) continue;
      const box = state.fieldBox;
      if (!box) continue;
      const at = stagePoint(body), r = body.radius * (state.fieldView.portrait ? box.height : box.width) / fieldPhysics().rink.frame.w;
      const ring = tag.classList.contains('cover-ring');
      if (ring) tag.style.width = (2 * r + 12) + 'px';
      const xf = ring ? `translate3d(${at.x}px, ${at.y}px, 0)` : `translate3d(calc(${at.x}px - 50%), ${at.y - r - 18}px, 0)`;
      if (tag.style.transform !== xf) tag.style.transform = xf;
    }
    const now = state.online.now(), secs = ms => Math.max(1, Math.ceil(ms / 1000));
    const nameOf = seat => seat === room.seat && !room.spectator ? 'You' : room.names[seat] || 'Guest';
    let text = '';
    for (const side of [0, 1]) {
      const seats = room.sides.flatMap((own, i) => own === side ? [i] : []);
      if (seats.every(i => !room.connected[i])) text ||= `${s.names[side]} ${seats.length > 1 ? 'are' : 'is'} offline · forfeit in ${secs(Math.max(...seats.map(i => room.disconnectedAt[i] ?? 0)) + ububallMatch.ONLINE.SIDE_GONE_MS - now)}s`;
    }
    if (!text) room.sides.forEach((_, seat) => {
      if (text || room.connected[seat] || !room.owners?.[seat]?.length) return;
      const taker = room.takers?.[seat];
      const when = room.disconnectedAt[seat] + ububallMatch.ONLINE.HANDOFF_MS;
      const later = now >= when || (when <= room.deadline && room.deadline - when < 5000);
      text = taker >= 0 ? `${nameOf(seat)} dropped · ${nameOf(taker)} ${taker === room.seat && !room.spectator ? 'take' : 'takes'} over ${later ? 'next turn' : 'in ' + secs(when - now) + 's'}` : nameOf(seat) + ' dropped';
    });
    if (!room.spectator && !room.owned?.length) text ||= 'You’re back · Control returns next turn';
    if (!text && !room.spectator) {
      const extra = room.owned.length - (room.home?.[room.seat]?.length ?? room.owned.length);
      const other = room.home?.findIndex((list, i) => i !== room.seat && list.some(id => room.owned.includes(id)));
      if (extra > 0 && other >= 0) text = room.connected[other] ? nameOf(other) + ' is back · Control returns next turn' :
        'Covering ' + nameOf(other) + ' · ' + extra + ' extra ' + (extra === 1 ? 'ubu' : 'ubus');
    }
    text ||= ububallLive.currentNotice();
    if (!text && roomNote && now < roomNote.until) text = roomNote.text;
    const message = $('room-message');
    if (message.textContent !== text) message.textContent = text;
    if (banner.hidden !== !text) banner.hidden = !text;
  }
  async function showOnlineLobby(view, open) {
    const gen = ++state.lobbyGeneration;
    // A socket update can supersede the join response while the collection loads.
    // Only mark the lobby initialized once its team is ready and the sheet can open.
    const before = state.lobbyView, entering = state.setupFor !== 'lobby' || !before;
    const teamChanged = JSON.stringify(before?.guestTeam || null) !== JSON.stringify(view.guestTeam || null);
    if (entering || teamChanged) {
      state.setupFor = 'lobby'; rosterSlot = 0; resetSetupSlots();
      state.setupBench = [[], []]; state.setupFillers = [new Set(), new Set()];
      state.setupSide = view.state.seat ? 1 : 0; // The host plays Saffron, the invitee Amethyst.
      if (view.guestTeam) state.draft = lobbyEntries(view.guestTeam);
      else {
        const readyOk = await ownTeamReady(); // The server opened any signup pack as this seat was taken.
        if (gen !== state.lobbyGeneration || state.setupFor !== 'lobby') return;
        if (!readyOk) { await state.online?.leave(); return; }
        state.draft = state.roster.length === 3 && state.roster.every(entry => ubuList.get(entry.key)?.model) ? state.roster.map(entry => ({ ...entry })) : [null, null, null];
        if (state.draft.some(d => !d) && signedIn()) {
          try {
            const team = threeOf(await accountTeam());
            if (gen !== state.lobbyGeneration || state.setupFor !== 'lobby') return;
            if (team && state.draft.some(d => !d)) state.draft = team;
          } catch {}
        }
      }
    }
    if (gen !== state.lobbyGeneration || state.setupFor !== 'lobby') return;
    state.lobbyView = view;
    // Owned-ubu matches take only the player's collection.
    if (entering || teamChanged) matchActiveTeam();
    if (!view.guestTeam) void loadCollection();
    $('lobby-help').dataset.tip = view.note;
    ububallLobby.duel(view);
    if (entering || before?.state.mode !== view.state.mode) {
      for (const rule of ububallMatch.RULES) $('rule-' + rule).checked = ububallMatch.rule(view.state.mode, rule);
      modeSummary();
    }
    if (entering) setupStep(view.state.challenge ? 'mode' : 'team');
    else setupStep($('roster-dialog').dataset.step);
    if (entering || open) openSheet();
  }
  // In Discord, Ready to play fields the chosen team, so choosing one starts nothing.
  // The team button stands in for the Bonus Pack until it is opened.
  $('new-match').onclick = () => $('home-pack').hidden ? manageTeams() : $('home-pack').querySelector('button').click();
  // Reload, Back and Forward return to the setup screen the history entry names.
  function restoreSetup() {
    if (history.state.setup === 'pick') void manageTeams();
    else openSetup(history.state.setup, 'cpu');
  }
  async function manageTeams() {
    if (!await ownTeamReady()) return;
    if (!signedIn()) { openSetup('team', 'pick', 'standard', 'easy', onGuestTeam() ? state.roster : guestTeam); return; }
    try {
      const account = await accountTeam();
      if (!signedIn() || state.online?.active || sheetOpen()) return;
      const team = state.lastCpuSetup?.team.map(restoredEntry);
      openSetup('team', 'pick', 'standard', 'easy', team?.every(isOwnedEntry) ? team : account ?? [null, null, null]);
    } catch (error) {
      await gameUi.confirm({ title: 'Could not load your team', message: error.message, confirmLabel: 'OK' });
    }
  }
  $('sheet-next').onclick = async () => {
    if (state.setupFor === 'lobby' || state.setupFor === 'rules') {
      const button = $('sheet-next'), purpose = state.setupFor;
      button.disabled = true; $('rules-status').textContent = '';
      try {
        const gameNumber = purpose === 'rules' ? rulesGameNumber : state.lobbyView.state.gameNumber;
        await state.online.rules(chosenMode(), gameNumber);
        if (purpose === 'rules') closeSheet();
        else setupStep('team');
      } catch (error) { $('rules-status').textContent = error.message; }
      finally { button.disabled = false; }
    }
  };
  gameUi.helpTooltip($('lobby-help'), '');
  $('lobby-rules').onclick = async () => {
    if (state.lobbyView.ready) {
      try { await state.online.unready(); }
      catch (error) { $('roster-status').textContent = error.message; return; }
    }
    setupStep('mode');
  };

  $('start-match').onclick = async () => {
    if (state.setupFor === 'tournament') return returnEntrant(true);
    if (boardSetup()) { setupStep('mode'); return; }
    if (state.setupFor === 'lobby') {
      const button = $('start-match');
      button.disabled = true;
      try {
        if (state.lobbyView.ready) await state.online.unready();
        else {
          if (state.draft.some(d => !d)) return;
          const supers = state.draft.map((d, i) => resolveEquippedSuper(d, i).id);
          // The last ready response can close setup synchronously at kickoff.
          const guest = Boolean(state.lobbyView.guestTeam);
          await state.online.ready(guest ? { supers } : { serials: state.draft.map(d => d.key), supers });
          if (!guest) rememberTeam();
        }
      } catch (error) { $('roster-status').textContent = error.message; }
      finally { button.disabled = state.draft.some(d => !d); }
      return;
    }
    if (managing() && signedIn()) await activateTeam(false);
    else if (managing()) {
      closeSheet();
      setQuickSetup(quickSetup(state.draft, state.lastCpuSetup));
      if (state.demo) newDemoGame([...state.draft]);
      updateHome();
    }
  };
  $('sheet-start').onclick = () => startFromSetup($('sheet-start'));
  async function startFromSetup(button) {
    if (button.disabled) return;
    if (board.inRoom()) { await roomRequest('start', {}); return; }
    if (tournamentSetup()) {
      if (matchInProgress() && !await confirmCpuEnd(true)) return;
      button.disabled = true;
      try { await tournaments.start(); } finally { button.disabled = false; }
      return;
    }
    const mode = chosenMode(), rules = chosenRules();
    if (!rules) return;
    rememberRules();
    syncDraftSize(desiredTeamSize());
    syncBoardDrafts();
    // A You slot without an ubu is filled first.
    for (const side of [0, 1]) {
      const empty = sideDraft(side).findIndex(entry => !entry?.model);
      if (empty >= 0) { pickFor(side, empty); return; }
    }
    const fitProblems = setupRosterProblems(rules);
    if (fitProblems.length) {
      $('roster-status').textContent = fitProblems.map(p => p.message).join(' ');
      return;
    }
    const teams = boardTeams(), friend = board.friendSide(), levels = board.levels();
    const whole = side => board.humans(side).length === board.lineup(side).length;
    const home = board.homeSide(), noneAway = !board.humans(1 - home).length;
    const custom = ububallMatch.builtInId(rules) ? null : rules;
    button.disabled = true;
    try {
      if (state.online?.active) {
        if (!await state.online.leave()) return;
      } else if (matchInProgress()) {
        if (!await confirmCpuEnd(true)) return;
        finishCpuMatch();
      }
      if (isSetupShot()) state.handoffToMatch = true;
      closeSheet();
      $('pause-menu').close();
      board.remember();
      // A side commanded whole against a CPU side, or a whole side each on one device, is the classic game.
      if (friend == null && noneAway && whole(home)) startCpuMatch(teams[home], mode, levels[1 - home], custom, { opponents: teams[1 - home], side: home });
      else if (friend != null && whole(0) && whole(1)) startHotseatMatch(teams[0], teams[1], mode, custom);
      else startMixedMatch(teams, mode, rules, friend != null);
    } finally { button.disabled = false; }
  }
  // Any mix of You, friend and CPU slots. The player's own team comes back afterwards.
  let boardDrafts = null;
  function startMixedMatch(teams, mode, rules, withFriend) {
    clearReplayViewer();
    stopDemo();
    const side = board.homeSide(), own = (entry, n) => ({ ...entry, key: entry.key || `custom-${n}`, label: entry.label || 'Custom ubu' });
    const places = [0, 1].map(team => board.lineup(team).flatMap(({ kind }, n) => kind === 'you' ? [n] : []));
    const names = withFriend ? [...state.setupNames] : null;
    boardDrafts = [[...sideDraft(0)], [...sideDraft(1)]];
    const home = state.mixed?.home ?? state.roster;
    state.hotseat = withFriend;
    state.hotseatNames = names;
    state.mixed = { players: ububallPlayback.boardPlayers({ places, levels: board.levels(), names }), home: [...home] };
    state.cpuMode = mode;
    state.cpuRules = ububallMatch.builtInId(rules) ? null : rules;
    state.cpuLevel = board.levels()[1 - side];
    newMatch(true, teams[side].map(own), { opponents: teams[1 - side].map(own), rules, side });
    enterMatch();
    state.online?.contextChanged();
    if (!state.firstTurnSeen && (places[0].length || places[1].length)) {
      state.firstTurnStep = 'aim';
      updateFirstTurnGuide();
    }
  }
  // After a mixed match, the player's own team is theirs again.
  function leaveMixed() {
    if (!matchInProgress()) state.tournamentMatch = null;
    if (!state.mixed || matchInProgress()) return;
    if (state.mixed.home.length) state.roster = state.mixed.home;
    state.draft = [...state.roster];
    state.mixed = null;
    state.hotseat = false;
  }
  // Hot-seat: two people on this device, Saffron's team against Amethyst's. Quick play keeps the last CPU setup.
  function startHotseatMatch(saffron, amethyst, mode, rules = null) {
    clearReplayViewer();
    stopDemo();
    state.mixed = null;
    const own = entry => ({ ...entry, key: entry.key || `custom-${Math.random().toString(36).slice(2)}`, label: entry.label || 'Custom ubu' });
    state.hotseat = true;
    state.hotseatNames = [...state.setupNames];
    state.draft = saffron.map(own);
    state.roster = [...state.draft];
    state.otherTeam = amethyst.map(own);
    try { localStorage.setItem(hotseatKey, JSON.stringify({ names: state.hotseatNames, teams: [state.roster.map(savedEntry), state.otherTeam.map(savedEntry)] })); } catch {}
    state.cpuMode = mode;
    state.cpuRules = rules;
    newMatch(true, state.draft, { opponents: state.otherTeam });
    enterMatch();
    state.online?.contextChanged();
  }
  function startCpuMatch(team, mode, level, rules = null, { opponents, side = state.playSide, once = false, brawn = board.brawn(1 - side) } = {}) {
    clearReplayViewer();
    stopDemo();
    state.mixed = null;
    state.hotseat = false;
    state.draft = team.map((entry, idx) => ({ ...entry, key: entry.key || `custom-${idx}`, label: entry.label || 'Custom ubu' }));
    state.roster = [...state.draft];
    state.cpuMode = mode;
    state.cpuRules = rules;
    state.cpuLevel = level;
    if (!once) {
      rememberTeam();
      oneGame = null;
      setQuickSetup({ mode, level, rules, brawn, side: side ? 1 : 0, team: state.draft.map(savedEntry),
        teamName: state.savedTeams?.teams[activeIndex(state.draft)]?.name });
    } else oneGame.playing = true;
    // Quick play draws a new opponent at the last Brawn, even under custom rules.
    opponents ??= brawnEntries(1 - side, ububallMatch.rosterLayout(setupRules({ mode, rules })).counts[1 - side], brawn);
    newMatch(true, state.draft, { opponents, side });
    enterMatch();
    state.online?.contextChanged();
    if (!state.firstTurnSeen) {
      state.firstTurnStep = 'aim';
      updateFirstTurnGuide();
    }
  }
  // One step back, like Escape. The board's own close leaves an online room.
  $('cancel-roster').onclick = () => {
    if (board.inRoom() && $('roster-dialog').dataset.step === 'mode') void state.online.leave();
    else cancelSheet();
  };
  $('lobby-leave').onclick = () => state.online.leave();
  // A modal pauses the simulation; cancelling preserves the current turn.
  const hudSuperBtn = $('stadium-super-btn');
  gameUi.dropdown($('super-info'), $('super-info-panel'), { align: 'end', prepare: () => {
    const ability = state.fieldView.bodies[state.selected]?.equippedSuper || P.SUPERS[0];
    $('super-info-name').textContent = ability.displayName || ability.name;
    $('super-info-description').textContent = ability.desc;
  } });
  if (hudSuperBtn) {
    hudSuperBtn.onclick = () => {
      const b = state.fieldView.bodies[state.selected];
      if (!classicMode() && b && ububallMatch.superAvailable(fieldPhysics(), b) && knobEditable(state.selected)) {
        rememberMove(state.selected);
        b.superArm = !b.superArm;
        dirtyPrediction();
        sync(); draw();
        saveActiveMatch();
      }
    };
  }
  function confirmCpuEnd(replacing = false) {
    return gameUi.confirm({
      title: replacing ? 'Start a new match?' : 'End match?',
      message: replacing ? `Starting a new match ends your current ${state.hotseat ? 'hot-seat' : 'CPU'} match.` : `You won’t be able to resume this ${state.hotseat ? 'hot-seat' : 'CPU'} match.`,
      confirmLabel: replacing ? 'Start new match' : 'End match', cancelLabel: 'Keep match', danger: true
    });
  }
  $('pause').onclick = openPause;
  const pauseUI = ububallPause.create({
    $, state, gameUi, isCpuSpectate, matchInProgress, plannerIndices, aimHelp, uiTurn, camera, draw,
    openStats, leaveMatch: leaveMatchMenu, showViewSettings
  });
  $('match-stats').onclick = () => { clearReplayCue(); openStats(); };
  for (const name of ['settings', 'help']) $('more-' + name).onclick = () => {
    $('more-menu').hidePopover();
    pauseUI.openSheet(name);
  };
  // The ubu viewer opens over any screen; its scripts load on first use.
  $('more-import').onchange = async event => {
    const file = event.target.files[0];
    $('more-menu').hidePopover();
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.slice(0, 1025).arrayBuffer());
      await window.loadMintScripts();
      window.dispatchEvent(new CustomEvent('ubu:import-ubu-bytes', { detail: { bytes } }));
    } catch (error) {
      void gameUi.confirm({ title: 'Could not open .ubu file', message: error.message, confirmLabel: 'OK', cancelLabel: null });
    } finally { event.target.value = ''; }
  };
  // Leaving a tournament match goes back to its bracket, even after a reload closed the bracket.
  async function leaveMatchMenu(button, end) {
    const tournament = Boolean(state.tournamentMatch);
    await leaveForHome(button, end);
    if (tournament && state.shot === 'home') await tournaments.back();
  }
  $('home-end-match').onclick = () => leaveForHome($('home-end-match'), true);
  async function openNewMatch(event, game = 'match') {
    const button = event.currentTarget;
    button.disabled = true;
    leaveMixed();
    try {
      if (!await ownTeamReady()) return;
      let team = state.roster;
      const tempTeam = onGuestTeam() || state.roster.some(entry => !entry?.key || entry.key.startsWith('replay-'));
      if (state.online?.active || (signedIn() && tempTeam)) team = signedIn() ? await accountTeam() : guestTeam;
      if (location.pathname === '/' && !sheetOpen()) {
        const kept = game === 'match' ? matchSetup() : null;
        openSetup('mode', 'cpu', kept?.mode ?? state.lastCpuSetup?.mode, state.lastCpuSetup?.level, team || [null, null, null], kept?.rules, game);
      }
    } catch (error) {
      await gameUi.confirm({ title: 'Could not load your team', message: error.message, confirmLabel: 'OK' });
    } finally { button.disabled = false; }
  }
  $('pause-restart').onclick = openNewMatch;
  let quickPlayInFlight = false, quickPlayAttempt = 0;
  function setQuickPlayStatus(text) { $('quick-play-status').textContent = text; }
  function cancelQuickPlay() {
    quickPlayAttempt++;
    if (quickPlayInFlight) {
      quickPlayInFlight = false;
      $('home-play').disabled = false;
    }
    setQuickPlayStatus('');
  }
  async function runQuickPlay() {
    if (state.online?.active || matchInProgress()) { cancelQuickPlay(); enterMatch(); return; }
    leaveMixed();
    if (await tournaments.resume()) return;
    if (quickPlayInFlight) return;
    const button = $('home-play');
    const attempt = ++quickPlayAttempt;
    const startOwner = currentOwner();
    const stillValid = () => attempt === quickPlayAttempt && currentOwner() === startOwner &&
      !state.online?.active && !matchInProgress() && location.pathname === '/' && !sheetOpen();
    quickPlayInFlight = true;
    button.disabled = true;
    setQuickPlayStatus('');
    try {
      if (!await ownTeamReady() || !stillValid()) return;
      const saved = state.lastCpuSetup;
      if (!saved) { startCpuMatch(state.roster, 'standard', 'easy'); return; }
      const play = team => startCpuMatch(team, saved.mode, saved.level, saved.rules, { side: saved.side, brawn: saved.brawn, once: Boolean(oneGame) });
      const inlineSetup = saved.team.some(entry => Boolean(entry.dna) || entry.key?.startsWith('guest-') || entry.key?.startsWith('replay-') || entry.key?.startsWith('custom-'));
      const guestSetup = saved.team.every(entry => Boolean(entry.key?.startsWith('guest-')));
      if (!inlineSetup && signedIn()) {
        setQuickPlayStatus('Checking your last team…');
        let verified, canQuickPlay;
        try {
          [verified, canQuickPlay] = await Promise.all([
            ubuList.verifyTeam(saved.team.map(entry => entry.key)),
            saved.level === 'ballistic' ? checkBallistic(setupRules(saved)).catch(() => false) : true
          ]);
        } catch (error) {
          if (!stillValid()) return;
          const message = error?.status === 401
            ? 'Sign in with Discord again to check your last team.'
            : 'Could not check your last team. Check your connection and retry.';
          setQuickPlayStatus(message);
          return;
        }
        if (!stillValid() || verified.stale) return;
        if (!verified.complete) {
          setQuickPlayStatus('');
          openSetup('team', 'cpu', saved.mode, saved.level, state.roster, saved.rules);
          $('roster-status').textContent = 'Your last team is unavailable. Choose a team to start.';
          return;
        }
        const bySerial = new Map(verified.items.map(item => [item.serial, item]));
        const slots = saved.team.map(entry => ({ serial: entry.key, super: entry.equippedSuper?.id ?? null }));
        const { team } = restoreTeam(slots, serial => bySerial.get(serial), { ownedOwner: startOwner });
        if (team.some(entry => !entry)) {
          setQuickPlayStatus('');
          openSetup('team', 'cpu', saved.mode, saved.level, state.roster, saved.rules);
          $('roster-status').textContent = 'Your last team is unavailable. Choose a team to start.';
          return;
        }
        setQuickPlayStatus('');
        if (!canQuickPlay) { openSetup('mode', 'cpu', saved.mode, saved.level, team, saved.rules); return; }
        play(team);
        return;
      }
      const canQuickPlay = saved.level !== 'ballistic' || await checkBallistic(setupRules(saved)).catch(() => false);
      if (!stillValid()) return;
      const team = guestSetup && signedIn() ? state.roster : saved.team.map(entry => entry.dna ? restoreEntry(entry)
        : signedIn() ? restoreTeam([{ serial: entry.key, super: entry.equippedSuper?.id ?? null }]).team[0] : null);
      if (team.some(entry => !entry)) {
        openSetup('team', 'cpu', saved.mode, saved.level, state.roster, saved.rules);
        $('roster-status').textContent = 'Your last team is unavailable. Choose a team to start.';
        return;
      }
      if (!canQuickPlay) { openSetup('mode', 'cpu', saved.mode, saved.level, team, saved.rules); return; }
      play(team);
    } catch {
      if (stillValid()) {
        openSetup('team', 'cpu', state.lastCpuSetup?.mode, state.lastCpuSetup?.level);
        $('roster-status').textContent = 'Your last team is unavailable. Choose a team to start.';
      }
    } finally {
      if (attempt === quickPlayAttempt) {
        quickPlayInFlight = false;
        button.disabled = false;
      }
    }
  }
  $('home-play').onclick = runQuickPlay;
  $('demo-play').onclick = () => $('home-play').click();
  // Matches and the tour are pages of their own in the browser's history: { match }, { tour }, and both for a lesson. This
  // steps back over the ones that are finished with, one call after another, without showing what they stood for.
  let dropping = null;
  function dropEntries(done = entry => entry?.match || entry?.tour) {
    const drop = (dropping ?? Promise.resolve()).then(async () => {
      while (location.pathname === '/' && done(history.state)) {
        const stepped = await new Promise(resolve => { addEventListener('popstate', () => resolve(true), { once: true }); setTimeout(resolve, 600); history.back(); });
        if (!stepped) history.replaceState(null, '', location.href); // Nothing before it.
      }
    }).finally(() => { if (dropping === drop) dropping = null; });
    return dropping = drop;
  }
  window.addEventListener('popstate', () => {
    if (dropping || location.pathname !== '/') return;
    // Back from a lesson or a stop is the map, and so is every entry of the tour's.
    if (state.touring) { void tourToMap(); return; }
    if (history.state?.tour) { if (!state.online?.active) showTourMap(); return; }
    if (state.shot === 'tour') { leaveTourMap(); return; }
    if (history.state?.setup) {
      if (state.shot === 'home' && !tournaments.active() && !state.online?.active) {
        leaveLobbyPreview();
        restoreSetup();
      }
    } else if (editingRules()) {
      history.pushState(isMatchShot(state.returnShot) ? { match: true } : { setup: $('roster-dialog').dataset.step }, '', location.href);
      closeRules();
    } else if (isSetupShot() && state.returnShot === 'home' && (boardSetup() || managing() || state.setupFor === 'tournament') && !board.inRoom()) {
      void allowDiscard().then(ok => {
        if (ok) closeSheet();
        else history.pushState({ setup: managing() ? 'pick' : $('roster-dialog').dataset.step }, '', location.href);
      });
    } else if (history.state?.match) {
      if (state.online?.active || matchInProgress()) enterMatch('match');
      else if (state.theater) enterMatch('replay');
    } else if (state.online?.spectating) void state.online.leave().then(exitMatchMode);
    else if (isSetupShot() && isMatchShot(state.returnShot)) {
      history.pushState({ match: true }, '', location.href);
      cancelSheet();
    } else if (state.theater && !isExporting()) {
      state.theater.back.go();
    } else if (isMatchShot()) {
      history.pushState({ match: true }, '', location.href);
      openPause();
    }
  });
  if (typeof window.setUbuScreenGuard === 'function') window.setUbuScreenGuard(screenGuard);
  else document.addEventListener('DOMContentLoaded', () => window.setUbuScreenGuard?.(screenGuard), { once: true });
  if (typeof window.setUbuScreenTransition === 'function') window.setUbuScreenTransition(screenTransition);
  else document.addEventListener('DOMContentLoaded', () => window.setUbuScreenTransition?.(screenTransition), { once: true });
  document.addEventListener('click', async event => {
    if (typeof window.setUbuScreenGuard === 'function' || !state.online?.active) return;
    const link = event.target.closest('a[href]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
    const url = new URL(link.href, location.origin);
    if (url.origin !== location.origin || url.pathname === '/') return;
    if (!['/arcade', '/mint', '/collection'].includes(url.pathname)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!(await state.online.leave())) return;
    link.click();
  }, true);
  let lastScreen = null;
  window.addEventListener('ubu:screen', event => {
    const stayed = event.detail === lastScreen;
    lastScreen = event.detail;
    // Play, pressed on the tour's map, is Home.
    if (event.detail === 'play' && state.shot === 'tour') { if (stayed) void closeTourMap(); return; }
    // From a stop on another screen, it is the map.
    if (event.detail === 'play' && !stayed && state.tourStop?.screen) { void tourToMap(); return; }
    if (event.detail === 'play') {
      if (!isHomeShot() && !isSetupShot() && !isMatchShot()) { setShot(homeShot); castTo(false); }
      updateHome();
      state.online?.contextChanged?.();
      if (!matchInProgress() && !state.online?.active && isHomeShot()) startDemo();
    } else {
      cancelQuickPlay();
      if (state.shot !== event.detail) {
        leavePlayOverlays();
        setShot(event.detail);
        void exitOwnedFullscreen();
        castTo(true);
      }
    }
  });
  // The pointer's fingertip sits on a field point, through the inverse of the pointer-input mapping.
  const { placeFinger, hideFinger, demoAim } = createDemoFingerController({ state });
  // The session's hooks: ububall.js functions the controllers call by name (fn(name)). Assigned once, after the
  // last of them is defined and before the startup code below calls into the controllers.
  Object.assign(state, {
    viewTally, matchMvp: ububallAnalysis.matchMvp, updateRematch, saveActiveMatch, localPlayBlocked, updateLocalPlanClock, updateClock,
    networkMoves, startGoalReplay, banner, updateReplaySkip, isHomeShot, blitzMode, pulseMode, isExporting, clockNow,
    updatePopups, updateEffects, advanceReplay, advanceGoalReplay, playOnlineReplay, advancePostGoal,
    emitSkaterEffects, syncViewBodies, syncTickBodies, capturePose, clearPose, syncInterpolatedBodies,
    applyTickEvents, noteEvents, recordTrails, traceGuide, finishTurn, foulsShowing, animateFirstTurnGuide,
    flushMeters, knobEditable, boxPoint, screenPoint, impulseGeometry, demoWait, sync, draw, gameAudio, popup,
    steamRing, clearEffects, quench, lightNet, ballOnFire, celebrate, honourText, loopFanfare, stopFanfare,
    announceFouls, foulText, trailPositions, clearDiscontinuousTrails, dirtyPrediction, openSummary, closeSummary,
    resetPlans, buildTeam, say, showMode, openSetup, closeLobby, showLobby: showOnlineLobby, showRoom, closeRoomBoard, adoptRoomState, teamMovesArrived, updateRoomStatus, sheetOpen, closeSheet, isSetupShot,
    enterMatch, exitMatchMode, finishCpuMatch, matchInProgress, ownTeamReady, adoptAccountTeam, startCpuMatch,
    startDemo, stopDemo, showHomeRink, closeFirstTurnGuide, openFoulInfo, closeFoulInfo, beginHandoff, stepPostGoalFrame, runPlaybackTicks,
    stepOnlineTurn, handleCollision, handleWall, handleShockwave, handleSuper, handleLaunch, clearReplayViewer, endReplay,
    prepareCPU, preplanNextTurn, preplanKickoff, scheduleTeammatePreplan, cancelPreplan, startPlanClock, cancelScheduledSave, saveRecording, clearActiveMatch, recordSegment, saveEvent,
    beginGuide, noteTurn, endGoalReplay, toViewBody, replayEvents, newMatch, cancelExport, viewBodies, kickoff,
    setShot, wakeFrame, fitHud, fitRoster, cornerTeams, isCreasing, stalling, delaying, sideName, sideHas, sideWins, sideScores, showTeamLabels, ubuCount, warningAt,
    placeFinger, hideFinger, toggleGuard, rememberMove, undoMove, scheduleSaveActiveMatch, chosenMode, chosenRules, targetRinkFor, customOn,
    signedIn, teamSlotsOf, sameSlots, allowDiscard, keepRules, closeRules, loadCollection, loadTeams, rosterSlots, teamLocked, fixedTeam, rememberTeam, boardSetup,
    // A 1v1 online has both people on the board, by name.
    renderBoard: () => boardSetup() ? board.render() : board.renderDuel(duelInfo(chosenRules())),
    accountTeam, openStats, openMatchStats, confirmCpuEnd, aimHelp, castTo, castHome, wheelKnob, updateReplayBar,
    isMatchShot, playableShot, openPause, showPause: pauseUI.open, ownsFullscreen, knobValue, setKnob, knobFeedback: ububallArcade.knobFeedback, stagePoint, updateFoulInfo,
    updateFirstTurnGuide, fitOrientation, syncFullscreenButton, updateFullscreenUI, exitOwnedFullscreen, setPortrait,
    toggleRotate, point, fieldTarget, aimPower, measureField, setupStep, skateLineup, returnEntrant,
    resetSetupSlots, compactPhoneStage, updateHome, leaveForHome, leavePlayOverlays,
    screenTransition, demoPaused, finishTourTurn, tourToMap, dropEntries, isCpuSpectate, cancelAutoIdleTurn, cancelAutoCpuTurn, scheduleAutoCpuTurn, resumeCpuSpectate,
    showOnlineBoard, previewOnline
  });
  state.online = ububallOnline(onlineCallbacks);
  $('online-rematch').onclick = () => state.online.rematch();
  if (!inDiscord) {
    restoredMatch = restoreActiveMatch();
    // A restored tournament match reports to its bracket when it ends.
    if (restoredMatch && state.tournamentMatch) state.tournamentMatch.onEnd = endTournamentMatch;
    if (!restoredMatch) newMatch(false, state.draft, { standby: true });
    else if (state.phase === 'plan') maybeAutoIdleTurn();
    if (restoredMatch) void confirmResumedBallistic();
    if (!restoredMatch && state.lastCpuSetup?.level === 'ballistic') void checkBallistic(setupRules(state.lastCpuSetup));
    const initRink = targetRinkFor(state.shot);
    if (initRink) { state.fieldView.rinkOverride = initRink; draw(); }
  } else if (history.state?.match) {
    // Discord opens the friends queue. Online matches and watch links resume through their URLs.
    const { match, ...homeState } = history.state;
    history.replaceState(homeState, '');
  }
  fitOrientation(); // A direct visit to the Mint stands the rink up just like a page change.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopGuardSettle();
      flushScheduledSave();
    } else if (state.phase === 'plan' && state.fieldEffects.guardSetTimes?.size) {
      if (!reducedMotion.matches && presenter.pruneGuardSetTimes?.()) {
        if (!guardSettleRaf && typeof requestAnimationFrame === 'function') {
          guardSettleRaf = requestAnimationFrame(animateGuardSettle);
        }
      } else {
        draw();
      }
    }
    updateLocalPlanClock(localPlayBlocked());
    state.lastTime = 0; state.accumulator = 0;
  });
  reducedMotion.addEventListener?.('change', () => {
    if (!reducedMotion.matches) return;
    stopGuardSettle();
    if (state.fieldEffects.guardSetTimes?.size) {
      state.fieldEffects.guardSetTimes.clear();
      if (state.phase === 'plan') draw();
    }
  });
  const ro = new ResizeObserver(entries => {
    gameUi.updateScale?.();
    for (const entry of entries) {
      if (entry.target === state.fieldView.canvas) {
        const box = entry.devicePixelContentBoxSize?.[0];
        state.deviceWidth = box ? box.inlineSize : 0;
        state.deviceHeight = box ? box.blockSize : 0;
      }
    }
    state.layoutDirty = true;
    draw();
  });
  try { ro.observe(state.fieldView.canvas, { box: 'device-pixel-content-box' }); } catch { ro.observe(state.fieldView.canvas); }
  if (stadium) ro.observe(stadium);
  if (stageArea) ro.observe(stageArea);
  ro.observe($('field-spin')); // Its size places it; it has none until first shown.
  const resizeField = () => { gameUi.updateScale?.(); state.layoutDirty = true; draw(); };
  window.addEventListener('resize', resizeField);
  window.visualViewport?.addEventListener('resize', resizeField);
  requestAnimationFrame(frame);
  // "Play with my ubus" arrives as /?roster=1, on load or from the Collection screen.
  function openRosterFromLink() {
    const url = new URL(location.href);
    if (url.pathname !== '/' || !url.searchParams.has('roster')) return;
    url.searchParams.delete('roster');
    history.replaceState(null, '', url);
    $('new-match').click();
  }
  // Shared custom rules arrive as /?r=r2.... (or /?rules=...) and open directly in the Custom rules editor.
  function openRulesFromLink() {
    const url = new URL(location.href);
    const param = url.searchParams.has('r') ? 'r' : url.searchParams.has('rules') ? 'rules' : null;
    if (url.pathname !== '/' || !param) return;
    const code = url.searchParams.get(param);
    url.searchParams.delete('r');
    url.searchParams.delete('rules');
    history.replaceState(null, '', url);
    try {
      const { rules, name } = ububallRules.decodeCode(code);
      openSetup('mode', 'cpu', 'standard', state.cpuLevel, state.roster, rules);
      if (name) rulesEditor.load(rules, name);
    } catch (error) {
      // The session's first answer clears this line, so it waits for that.
      void window.checkUbuSession().catch(() => {}).then(() => setQuickPlayStatus(error.message));
    }
  }
  window.addEventListener('ubu:screen', openRosterFromLink);
  window.addEventListener('ubu:screen', openRulesFromLink);
  // Default to the phone’s top edge in landscape until the player chooses a side.
  let sidebarSide;
  try { sidebarSide = localStorage.getItem('ububall.controls-side'); } catch {}
  const sidebarSetting = $('setting-sidebar');
  function updateTopSide() {
    const angle = screen.orientation?.angle ?? window.orientation;
    const topSide = angle === 270 || angle === -90 ? 'right' : 'left';
    const side = sidebarSide === 'left' || sidebarSide === 'right' ? sidebarSide : topSide;
    stadium.dataset.controlsSide = side;
    state.layoutDirty = true;
    setSettingPill(sidebarSetting, side);
  }
  sidebarSetting.onclick = e => {
    const picked = clickedSettingValue(e);
    sidebarSide = picked === 'left' || picked === 'right' ? picked : (stadium.dataset.controlsSide === 'left' ? 'right' : 'left');
    try { localStorage.setItem('ububall.controls-side', sidebarSide); } catch {}
    updateTopSide();
  };
  updateTopSide(); screen.orientation?.addEventListener('change', updateTopSide);
  // Waits count only while the demo is on screen; a stopped demo ends its walkthrough.
  async function demoWait(run, ms, until = null) {
    let left = ms;
    if (run !== state.demoRun) throw DEMO_STOP;
    while (demoPaused() || (until ? !until() : left > 0)) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (run !== state.demoRun) throw DEMO_STOP;
      if (!demoPaused()) left -= 100;
    }
  }
  function demoRules(kind) {
    if (kind === 'quick') return setupRules(state.lastCpuSetup);
    if (kind !== 'match') return ububallRules.builtIn(kind === 'pulse' ? 'pulse' : 'standard');
    if (!sheetOpen()) board.fixCount(null); // Only an open tournament setup holds the board to its team size.
    const { mode, rules } = matchSetup();
    return rules ?? board.rules(mode);
  }
  function demoSetup(kind) {
    const saved = state.lastCpuSetup, rules = demoRules(kind);
    const { counts } = ububallMatch.rosterLayout(rules);
    // Setup can ask for bigger teams than this demo began with.
    demoTeams = demoTeams.map((pool, side) => pool.length < counts[side] ? fitRoster(pool, counts[side]) : pool);
    const teams = demoTeams.map((pool, side) => pool.slice(0, counts[side]));
    const levels = ['medium', 'hard'];
    if (kind === 'quick') levels[saved?.side ? 0 : 1] = saved?.level ?? 'easy';
    return { rules, teams, levels };
  }
  function newDemoGame(team = state.roster) {
    if (oneGame?.playing) {
      team = oneGame.roster;
      state.lastCpuSetup = oneGame.previous;
      oneGame = null;
    }
    if (state.demoHeld) leaveLobbyPreview();
    const saved = state.lastCpuSetup, side = saved?.side ?? 0;
    const last = team === state.roster ? saved?.team.map(restoredEntry) : null;
    if (last?.every(Boolean) && !(signedIn() && saved.team.every(e => e.key.startsWith('guest-')))) team = last;
    const poolSize = Math.max(3, ...ububallMatch.rosterLayout(setupRules(saved)).counts);
    demoTeams = [fitRoster(team, poolSize), brawnEntries(1 - side, poolSize, saved?.brawn)];
    if (side) demoTeams.reverse();
    const { rules, teams, levels } = demoSetup(lobby.shown);
    state.demoLevels = levels;
    demoFrames.length = 0;
    demoGame++; hideFinger();
    newMatch(false, teams[0], { rules, opponents: teams[1] });
    const quick = demoSetup('quick').teams;
    state.roster = quick[side];
    state.otherTeam = quick[1 - side];
    $('home-label').textContent = 'Saffron'; $('opponent-label').textContent = 'Amethyst';
    showMode(rules);
    refreshRinkAction();
  }
  function demoSnapshot() {
    return { version: ububallMatch.VERSION, phase: state.phase, rules: state.fieldView.rules, bodies: state.simBodies,
      stats: state.stats, scores: state.scores, turn: state.turn, fouls: state.fouls, clock: state.matchTicks,
      overtime: state.matchOvertime, roundTurns: state.roundTurns, play: ububallMatch.newPlay(state.play, matchLayout().skaters), tally: state.tally };
  }
  // A hover during a launch is picked up at the next plan. A hover during planning
  // invalidates both CPU searches, including any hand animation awaiting a result.
  function applyDemoSetup(departed = false) {
    if (!state.demo || state.demoHeld || state.phase !== 'plan' || state.shot !== 'home' || state.cast) return;
    const { rules, teams, levels } = demoSetup(lobby.shown);
    const view = state.fieldView;
    if (rules === view.rules || ububallRules.same(rules, view.rules)) {
      const [left, right] = state.demoLevels;
      state.demoLevels = levels;
      if (left !== levels[0]) { demoGame++; demoClient.cancel(); hideFinger(); }
      if (right !== levels[1]) prepareCPU();
      return;
    }
    const entries = teams.flat(), old = view.bodies, from = ububallMatch.physics(P, view.rules).rink;
    const leaves = b => b.team >= 0 && b.slot >= teams[b.team].length;
    // Keep the old artwork and rink mounted until the outgoing skaters are clear.
    if (!departed && !reducedMotion.matches && old.some(leaves)) {
      animateDemoLineup(240, t => {
        previewBodies = old.map(b => leaves(b) ? { ...b, x: b.x + (b.team ? 1 : -1) * from.frame.w * t * t } : b);
      }, () => applyDemoSetup(true));
      return;
    }
    const skaters = entries.map((entry, i) => ({
      stats: ububallMatch.equalStats(rules) ? normalStats() : entry.model.stats,
      supers: entry.model.supers, rating: entry.model.rating, personality: entry.model.personality,
      superId: resolveEquippedSuper(entry, i).id
    }));
    const next = ububallMatch.reconfigure(P, demoSnapshot(), rules, skaters);
    demoGame++; demoClient.cancel(); hideFinger(); clearPose();
    state.demoLevels = levels;
    state.play = next.play; state.tally = next.tally; state.fouls = next.fouls;
    state.stats = next.stats; state.simBodies = next.bodies;
    // Goal replays cannot simulate an earlier lineup with this world's rules.
    state.playSegments = [];
    view.rules = rules; view.mode = ububallMatch.builtInId(rules); view.entries = entries;
    const layout = matchLayout();
    ububallPlayback.setPlayers(state, state.players, layout.counts[0], layout.skaters, 'saffron');
    state.selected = 0;
    document.body.classList.toggle('classic-match', classicMode());
    view.bodies = [];
    syncViewBodies(next.bodies, 0);
    clearEffects();
    buildTeam(); showMode(rules);
    // Replan against the new world without replaying the start-of-turn announcement.
    resetPlans(false, true);
    const to = ububallMatch.physics(P, rules).rink;
    if (from !== to && !reducedMotion.matches) demoRink = from;
    refreshRinkAction();
    if (from !== to || old.length !== view.bodies.length || old.some((b, i) => b.team !== view.bodies[i]?.team)) {
      demoFrames.length = 0;
      if (!reducedMotion.matches) {
        const sources = view.bodies.map(b => old.find(p => p.team === b.team && (b.team === -1 || p.slot === b.slot)));
        const a = from.frame, z = to.frame;
        animateDemoLineup(460, u => {
          const t = u * u * (3 - 2 * u);
          view.rinkOverride = ububallRink.lerpRink(from, to, t);
          // Home's panels take the same shape on the same frame.
          if (demoRink) { demoRink = view.rinkOverride; showHomeRink(); }
          const frame = view.rinkOverride.frame;
          previewBodies = view.bodies.map((b, i) => {
            const p = sources[i], x0 = p ? (p.x - a.x) / a.w : b.team ? 1.08 : -.08;
            const y0 = p ? (p.y - a.y) / a.h : .5;
            return { ...b, x: frame.x + frame.w * (x0 * (1 - t) + (b.x - z.x) / z.w * t),
              y: frame.y + frame.h * (y0 * (1 - t) + (b.y - z.y) / z.h * t) };
          });
        });
      }
    }
    draw();
  }
  // Only display copies move. Arrivals pass freely through the play.
  function animateDemoLineup(duration, pose, done) {
    const start = performance.now();
    state.demoHeld = true;
    function step(now) {
      const u = Math.max(0, (now - start) / duration);
      if (u >= 1) {
        finishDemoTransition();
        done?.();
      } else {
        pose(u);
        demoTransition = requestAnimationFrame(step);
      }
      draw();
    }
    step(start);
  }
  function finishDemoTransition() {
    if (!demoTransition) return;
    cancelAnimationFrame(demoTransition);
    demoTransition = null; previewBodies = null; state.fieldView.rinkOverride = null;
    if (demoRink) { demoRink = null; showHomeRink(); }
    state.demoHeld = false;
  }
  function startDemo() {
    if (state.demo || !isHomeShot() || matchInProgress() || state.online?.active || 'tournament' in document.body.dataset) return;
    state.demo = true; document.body.classList.add('demo-match'); setPortrait(false);
    newDemoGame(); updateHome();
    void demoLoop(++state.demoRun);
    state.restLobby?.();
  }
  function stopDemo() {
    if (!state.demo) return;
    state.demo = false;
    leaveLobbyPreview();
    demoFrames.length = 0;
    state.demoRun++; demoClient.cancel(); demoClient.releaseIdle?.(); hideFinger();
    document.body.classList.remove('demo-match');
    showTeamLabels();
  }
  // ---- Tour host. The tour (web/ububall-tour.js) runs its lessons on the live rink through these. A drill
  // is a non-recorded, standby match on the lesson's rules with the lesson's positions, your ubus taking
  // input and scripted players for the rest. A tour turn reports what happened instead of carrying on. ----
  let tourRun = 0, tourSaved = null;
  const tourWait = (run, ms) => new Promise(resolve => setTimeout(resolve, ms)).then(() => { if (run !== tourRun) throw DEMO_STOP; });
  const tourPlayers = step => [
    { id: 'you', kind: 'human', team: 0, only: step.you || [0], name: 'You' },
    { id: 'tour-team', kind: 'tour', team: 0, name: 'Saffron' },
    { id: 'tour-cpu', kind: 'tour', team: 1, name: 'CPU' }
  ];
  async function onlineFirst() {
    if (state.online?.active) await gameUi.confirm({ title: 'Finish your online match first', message: 'The tour plays on this rink, so it waits until your online match is over.', confirmLabel: 'OK' });
    return Boolean(state.online?.active);
  }
  async function startTour(showPreview) {
    if (await onlineFirst()) return false;
    if (matchInProgress()) {
      const preview = document.createElement('div');
      preview.className = 'tour-preview';
      const pending = gameUi.confirm({ title: 'Start the tour?', preview, message: `Starting the tour ends your current ${state.hotseat ? 'hot-seat' : 'CPU'} match.`, confirmLabel: 'Start the tour', cancelLabel: 'Keep match', danger: true });
      const dispose = showPreview(preview);
      if (!await pending.finally(dispose)) return false;
      finishCpuMatch();
    }
    clearReplayViewer();
    stopDemo();
    tourSaved ||= { roster: state.roster, otherTeam: state.otherTeam };
    state.touring = true;
    return true;
  }
  // Resolves a lead-in still playing when the lesson is staged again, so its stage call can finish.
  let cancelLead = null;
  // Returns false when a newer stage replaced this one before it finished (a lead-in was still playing).
  async function stageTour(step) {
    const run = ++tourRun;
    cancelLead?.(); cancelLead = null;
    hideFinger();
    if (!await leaveTourStop() || run !== tourRun) return false;
    state.tourTurn = null; state.tourLock = true; state.tourIntro = null; state.postGoal = null;
    endGoalReplay(); stopFanfare(); gameAudio()?.stop?.(); clearEffects();
    const rules = ububallTourSim.rulesFor(step.rink), L = ububallTourSim.layoutOf(rules);
    state.hotseat = false; state.mixed = null;
    newMatch(false, fitRoster(tourSaved?.roster, L.counts[0]), { rules, opponents: fitRoster(cpuStarters, L.counts[1]), side: 0, standby: true });
    ububallPlayback.setPlayers(state, tourPlayers(step), L.counts[0], L.skaters, 'you');
    // A spot without x, y keeps the kickoff spot; `carded` stages an ubu sitting out a yellow card.
    (step.bodies || []).forEach((spot, i) => {
      const b = state.simBodies[i];
      if (!spot || !b) return;
      if (spot.x != null) Object.assign(b, { x: spot.x, y: spot.y, vx: 0, vy: 0, omega: 0 });
      if (spot.carded) Object.assign(b, { carded: true, stunned: true });
    });
    // A lesson may start with a foul warning already given (ububallTourSim.stageFouls).
    state.fouls = ububallTourSim.stageFouls(step.fouls) || ububallMatch.newFouls();
    // A lesson with supers equips exactly the ones it names (mastery level 1), whatever the roster's DNA gives;
    // every other ubu has none, so only the lesson's supers can be armed. The meter comes from the lesson's rules.
    if (ububallMatch.supersOn(rules)) state.simBodies.slice(0, L.skaters).forEach((b, i) => {
      const id = step.supers?.[i];
      b.equippedSuper = id == null ? null : { ...P.SUPERS[id], ...P.superMastery(null, id) };
      b.superBonusTicks = 0; b.superBonusRefund = 0;
      if (id == null) b.meter = 0;
    });
    syncViewBodies(state.simBodies, 0);
    state.fieldView.bodies.slice(0, L.skaters).forEach((vb, i) => { vb.equippedSuper = state.simBodies[i].equippedSuper; vb.superArm = false; });
    const planned = scripted => Array.from({ length: L.skaters }, (_, i) => scripted[i] ? { ...ububallTourSim.IDLE, ...scripted[i] } : idlePlan(i));
    state.selected = (step.you || [0])[0];
    state.phase = 'plan'; state.drag = null;
    if (!isMatchShot()) enterMatch('match');
    // A lead-in (step.lead): its scripted turn plays for real first, then the lesson freezes where it stopped
    // (in Pulse, still moving) and the lesson's own turn is planned from there.
    if (step.lead) {
      state.plans = planned(Object.assign([], step.lead.plans));
      showTeamLabels(); buildTeam(); dirtyPrediction(); sync(); draw();
      await new Promise(resolve => {
        cancelLead = resolve;
        setTimeout(() => { if (run === tourRun) launchTour(step, { lead: true }).then(resolve); }, 500);
      });
      if (run !== tourRun) return false;
      cancelLead = null;
      // The lead-in was a turn of its own: your turn is the second (so a goal now is no ACE!).
      state.postGoal = null; state.phase = 'plan'; state.tourLock = true; state.turn++; state.roundTurns++;
    }
    state.plans = planned(ububallTourSim.drillPlans(step, null));
    // Blitz: the clock shows full and waits for your attempt (startTourClock), so it never fires while you read
    // the card or watch the hand.
    state.tourClockHeld = true; startPlanClock();
    showTeamLabels(); buildTeam(); dirtyPrediction(); sync(); draw();
    await state.cameraDone; // Its words find their place once the rink has landed.
    return run === tourRun;
  }
  function startTourClock() {
    if (!state.tourClockHeld) return;
    state.tourClockHeld = false; startPlanClock();
  }
  function tourTurn(step, done) {
    const result = ububallTourSim.newResult();
    return { step, result, plans: [], done, contacts: ububallTourSim.contactRecorder(result, () => state.simBodies), observe: (tick, bodies) => ububallTourSim.observe(result, tick, bodies) };
  }
  // Plays the turn the tour planned, as if Launch were pressed, and resolves with what happened.
  function launchTour(step, { lead = false } = {}) {
    return new Promise(resolve => {
      state.tourTurn = tourTurn(step, resolve);
      state.tourTurn.lead = lead;
      state.tourLaunching = true;
      Promise.resolve($('launch').onclick()).finally(() => { state.tourLaunching = false; });
    });
  }
  // The hand drags out each of your ubus' demo moves (or taps the selected ubu to guard), then the turn plays.
  async function demonstrateTour(step) {
    const run = tourRun, finger = $('demo-finger');
    try {
      const you = step.you || [0];
      for (let k = 0; k < you.length; k++) {
        const i = you[k], b = state.fieldView.bodies[i], target = { ...ububallTourSim.IDLE, ...(step.demo?.[k] || {}) };
        if (!target.guard && !(target.power > 0) && !target.superArm) continue; // this one stays put: nothing to show
        state.selected = i; sync(); draw();
        if (target.superArm) {
          // Arming: the hand taps the super button (when it is on screen), then plans the move as usual.
          const btn = $('stadium-super-btn'), box = btn?.getBoundingClientRect(), stage = finger.parentElement.getBoundingClientRect();
          if (box?.width) {
            finger.style.left = box.left + box.width / 2 - stage.left + 'px'; finger.style.top = box.top + box.height / 2 - stage.top + 'px';
            finger.toggleAttribute('hidden', false); // an SVG: no .hidden property
            await tourWait(run, 450);
            finger.classList.add('pressed'); await tourWait(run, 220); finger.classList.remove('pressed');
          }
          b.superArm = true; state.plans[i] = { ...state.plans[i], superArm: true };
          dirtyPrediction(); sync(); draw();
          await tourWait(run, 300);
        }
        if (!target.guard && !(target.power > 0) && target.superArm) { hideFinger(); continue; } // armed, staying put
        placeFinger(b.x, b.y); finger.toggleAttribute('hidden', false); // an SVG: no .hidden property
        await tourWait(run, 400);
        if (target.guard || !(target.power > 0)) {
          finger.classList.add('pressed'); await tourWait(run, 220); finger.classList.remove('pressed');
          state.plans[i] = { ...state.plans[i], ...target };
          presenter.triggerGuardToggle?.(i, Boolean(target.guard));
          sync(); draw();
        } else {
          finger.classList.add('pressed');
          await tourWait(run, 200);
          const began = performance.now(), ms = 900;
          for (let k2 = 0; k2 < 1; ) {
            await new Promise(r => requestAnimationFrame(r));
            if (run !== tourRun) throw DEMO_STOP;
            k2 = Math.min(1, (performance.now() - began) / ms);
            state.plans[i] = { ...target, power: target.power * (1 - (1 - k2) ** 3) };
            const tip = impulseGeometry(b, state.plans[i]);
            placeFinger(tip.x, tip.y); sync(); draw();
          }
          finger.classList.remove('pressed');
        }
        await tourWait(run, 350);
        hideFinger();
      }
      await tourWait(run, 300);
      await launchTour(step);
      await tourWait(run, 1600);
    } catch (error) { if (error !== DEMO_STOP) throw error; } finally { hideFinger(); }
  }
  // `quiet`: the drill's intro, with the card still open. Your ubus take input, and the first plan you change
  // (sync, tourIntroKey) tells the tour you've started.
  function letPlayerTry(step, { quiet = false } = {}) {
    state.tourLock = false;
    state.tourTurn = tourTurn(step, result => tourUi.turnPlayed(result));
    state.tourIntro = null;
    if (!quiet) { say(step.prompt ? ububallTour.plainText(step.prompt) : aimHelp()); startTourClock(); }
    sync(); draw();
    if (quiet) { state.tourIntro = tourIntroKey(); sync(); } // Launch waits for a plan.
  }
  const tourIntroKey = () => JSON.stringify([state.plans, state.fieldView.bodies.map(b => Boolean(b.superArm))]);
  // Called from finishTurn in place of the match's own end of turn.
  function finishTourTurn(goal, call) {
    const turn = state.tourTurn;
    state.tourTurn = null; state.tourLock = true; state.tourIntro = null;
    // A lesson that starts with a foul warning ends its turn as a match would: cards, a corner reset.
    if (turn?.step.fouls && !turn.lead) ububallTourSim.callFouls(turn.result, fieldPhysics(), state.simBodies, state.fouls, state.fieldView.rules);
    syncViewBodies(state.simBodies, 0);
    state.phase = 'tour'; state.accumulator = 0; state.layoutDirty = true;
    if (goal !== null) {
      const view = state.fieldView.bodies;
      state.postGoal = { physics: fieldPhysics(), ticks: 0, sim: structuredClone(state.simBodies), seat: 0 };
      state.postGoal.physics.stop(state.simBodies);
      celebrate(goal, ububallMatch.ballOf(view), call.label, call.own ? null : view[call.scorer] || null, view[call.assist]);
    }
    if (turn?.step.fouls && !turn.lead && goal === null) announceFouls();
    sync(); draw();
    turn?.done({ ...turn.result, plans: turn.plans });
  }
  // Tour stops (docs/tutorial.md): the tour leaves the rink for a real screen, and its bubble points at what is there.
  // `stop`: { screen: 'play' | 'mint' | 'collection', board: true for the New match board, open: what Show me
  // opens ('custom', 'online', 'replays') }. Nothing is saved: the board's choices only stick when a match starts.
  const appScreen = () => /^\/(arcade|mint|collection)\b/.exec(location.pathname)?.[1] || 'play';
  function closeTourStop() {
    if ($('replays-dialog').open) $('replays-dialog').close();
    state.online.closeBoard();
    if (sheetOpen()) closeSheet();
  }
  async function visitTour(stop) {
    const run = ++tourRun;
    cancelLead?.(); cancelLead = null;
    hideFinger();
    state.tourTurn = null; state.tourLock = true; state.tourIntro = null; state.tourClockHeld = false; state.postGoal = null;
    endGoalReplay(); stopFanfare(); gameAudio()?.stop?.(); clearEffects();
    state.tourStop = stop;
    if (tourSaved) { state.roster = tourSaved.roster; state.otherTeam = tourSaved.otherTeam; }
    closeTourStop();
    const screen = stop.screen || 'play';
    if (screen === 'play' && appScreen() !== 'play') await window.navigateUbuScreen('/');
    if (isMatchShot()) { exitMatchMode(); await dropEntries(entry => entry?.match); }
    if (run !== tourRun) return false;
    if (screen !== 'play') { if (appScreen() !== screen) await window.navigateUbuScreen('/' + screen); }
    else {
      if (state.shot === 'tour') { setShot(homeShot); castTo(false); }
      if (stop.board) openSetup('mode', 'cpu');
      else { startDemo(); updateHome(); } // home: the demo on the rink, your team beside it
    }
    return run === tourRun;
  }
  function openTourStop(stop) {
    if (stop.open === 'custom') editRules();
    else if (stop.open === 'online') $('online-open').click();
    else if (stop.open === 'replays') $('replays-open').click();
  }
  // Back on the rink from a stop: close what it opened and return to Play.
  async function leaveTourStop() {
    if (!state.tourStop) return true;
    state.tourStop = null;
    closeTourStop();
    if (appScreen() !== 'play') await window.navigateUbuScreen('/');
    stopDemo();
    return true;
  }
  // The game has its own teams and turns back. Where to go from here is for the caller.
  function endTour() {
    if (!state.touring) return;
    tourRun++;
    state.touring = false; state.tourTurn = null; state.tourLock = false; state.tourIntro = null; state.tourClockHeld = false; state.postGoal = null; state.tourStop = null;
    hideFinger(); endGoalReplay(); stopFanfare(); gameAudio()?.stop?.(); clearEffects();
    if (tourSaved) { state.roster = tourSaved.roster; state.otherTeam = tourSaved.otherTeam; tourSaved = null; }
    tourUi.leave();
  }
  // Leaving the rink ends the tour, except while it waits at a stop: there you may look around.
  state.leaveTour = ({ force = false } = {}) => { if (force || !state.tourStop) endTour(); };
  // The tour's map (ububall-tour-map.js) is a page of its own, over Home or over the match it was opened from.
  // `told`: what it has to say about a chapter just finished.
  function showTourMap(told) {
    tourUi.drawMap(told);
    if (state.shot === 'tour') return;
    cancelQuickPlay(); cancelAutoCpuTurn(); leavePlayOverlays();
    setShot('tour'); castTo(true);
    void exitOwnedFullscreen();
  }
  async function openTourMap() {
    if (await onlineFirst()) return;
    showTourMap();
    history.pushState({ tour: true }, '', location.href);
  }
  async function tourToMap(told) {
    endTour();
    closeTourStop();
    showTourMap(told);
    if (appScreen() !== 'play') await window.navigateUbuScreen('/');
    await dropEntries(entry => entry?.match);
    if (state.shot === 'tour' && !history.state?.tour) history.pushState({ tour: true }, '', location.href);
  }
  // From the map to the match it was opened from, if that is still on, or to Home.
  async function closeTourMap() { await dropEntries(entry => entry?.tour); leaveTourMap(); }
  function leaveTourMap() {
    if (history.state?.match && matchInProgress()) { enterMatch('match'); return; }
    setShot(homeShot); castTo(false);
    updateHome(); startDemo();
    if (gameUi.byKeys()) $('tour-open').focus({ preventScroll: true });
    void dropEntries();
  }
  let looking = null;
  const tourUi = ububallTour.createTour({
    host: {
      startTour, stage: stageTour, demonstrate: demonstrateTour, letPlayerTry, visit: visitTour, openStop: openTourStop,
      toMap: told => void tourToMap(told), leaveMap: () => void closeTourMap(), toMint: () => void window.navigateUbuScreen('/mint'),
      dressBar: () => hud.dress(true),
      // Its words go anywhere under the scoreboard's keys, but over the controls only where there is no better place.
      // `hand` is the side the controls are on, on a sideways phone.
      room() {
        const bar = document.querySelector('.stadium-actions'), { left, right, top, bottom } = bar.getBoundingClientRect();
        return { top: $('tour-exit').getBoundingClientRect().bottom + 8, foot: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom')) || 0, hand: left + right > innerWidth ? 'right' : 'left',
          controls: bar.checkVisibility({ visibilityProperty: true }) ? { left, right, top, bottom, weight: .3 } : null };
      },
      // Moves the rink over by this much, out from under the words. Never while you drag: it would move under your finger.
      look(x = 0, y = 0) {
        const asked = looking = {}, go = () => { if (asked !== looking) return; if (state.drag !== null) requestAnimationFrame(go); else { stageArea.style.setProperty('--look-x', x + 'px'); stageArea.style.setProperty('--look-y', y + 'px'); } };
        go();
      },
      // Figures use the player's ubus on the left and the CPU's on the right, whatever the panel's team sizes.
      entries: () => {
        const mine = fitRoster(tourSaved?.roster ?? state.roster, 8), theirs = fitRoster(cpuStarters, 8);
        return { left: mine, right: theirs };
      },
      // Where each body is on screen before look(), for keeping the words off the play: your ubus and the ball count double.
      bodyPoints() {
        const now = getComputedStyle(stageArea), [dx, dy] = ['x', 'y'].map(way => parseFloat(now.getPropertyValue('--look-' + way)) || 0);
        return (state.fieldView.bodies || []).map(b => {
          const c = screenPoint(b), e = screenPoint({ x: b.x + b.radius, y: b.y });
          return { x: c.x - dx, y: c.y - dy, r: Math.hypot(e.x - c.x, e.y - c.y), weight: b.team === 0 || b.team === -1 ? 2 : 1, ball: b.team === -1 };
        });
      },
      // Finishing the whole tour earns a Bonus Pack, once per account (docs/tutorial.md#reward). 'guest' before
      // signing in, 'opened' once this account has opened it, otherwise 'ready' (also while its status is unknown).
      tourReward: () => !signedIn() ? 'guest' : window.ubuStarter?.status?.tour === false ? 'opened' : 'ready',
      // Show the Bonus Pack notice now that this device has finished the tour.
      tourComplete: () => { void window.ubuStarter?.refresh().catch(() => {}); }
    }
  });
  $('tour-open').onclick = openTourMap;
  // ---- Lobby (docs/rink-stage.md, decisions 16 and 23). The rink waits for the pointer to settle before
  // changing its preview. ----
  const lobby = { shown: 'quick', tournament: null, timer: 0, previewFrame: 0 };
  const preview = $('lobby-preview');
  const lobbyActive = () => Boolean(state.online?.active || matchInProgress());
  // A board's pieces are cut around the rink on show.
  function showHomeRink() { window.ububallPanels?.showRink(demoRink ?? targetRinkFor(state.shot) ?? fieldPhysics().rink, Boolean(demoRink)); }
  function refreshRinkAction() {
    showHomeRink();
    const action = $('demo-play'), active = lobbyActive();
    const watching = state.online?.spectating || isCpuSpectate();
    const title = state.online?.active ? (watching ? 'Spectating live' : 'Online match in progress')
      : active ? (watching ? 'Spectating · Paused' : 'Match paused')
      : matchLayout().counts.join('v') + ' turn-based hockey';
    const cta = active ? 'Click or tap to rejoin' : 'Quick play';
    const changed = action.hasAttribute('data-rejoin') !== active;
    action.toggleAttribute('data-rejoin', active);
    action.querySelector('.demo-hook').textContent = title;
    action.querySelector('.demo-cta > span').textContent = cta;
    action.setAttribute('aria-label', active ? title + '. Rejoin' : 'Quick play');
    if (changed) window.ububallPanels?.refresh();
  }
  function refreshLobby() {
    refreshRinkAction();
    document.body.dataset.lobby = lobby.shown;
    for (const bar of $('lobby-menu').querySelectorAll('[data-lobby]')) bar.toggleAttribute('data-shown', bar.dataset.lobby === lobby.shown);
    const progress = $('lobby-tournament-sub'), round = lobby.tournament?.round;
    progress.toggleAttribute('data-live', Boolean(round));
    if (round) progress.replaceChildren(Object.assign(document.createElement('span'), { className: 'spare', textContent: 'In progress · ' }), round);
    else progress.textContent = '8 to 64 teams';
  }
  state.refreshLobby = refreshLobby;
  async function findTournament() {
    lobby.tournament = await tournaments.going();
    refreshLobby();
  }
  // A short pose history is enough to rewind the live demo without seeking the
  // simulation. Before the first launch, show a sample shot with the same lineup.
  function previewReplay() {
    let frames = demoFrames.map(f => f.pose);
    if (frames.length < 3) {
      preview.querySelector('.preview-caption').textContent = 'Sample replay';
      const sim = structuredClone(state.simBodies), W = fieldPhysics();
      const moves = sim.slice(0, -1).map(b => ({ ...idlePlan(0), angle: Math.atan2(W.rink.cy - b.y, W.rink.cx - b.x), power: .75 }));
      W.startTurn(sim, moves);
      frames = [];
      for (let i = 0; i < 480; i++) {
        if (!(i % 8)) frames.push(sim.map(({ x, y, rotation }) => ({ x, y, rotation })));
        if (W.step(sim) != null || W.settled(sim)) break;
      }
    }
    const start = performance.now(), progress = preview.querySelector('.preview-track div');
    function step(now) {
      const ms = (now - start) % 5200;
      const t = reducedMotion.matches ? .6 : ms < 850 ? 1 - ms / 850 : Math.min(1, (ms - 850) / 4000);
      const pos = t * (frames.length - 1), i = Math.floor(pos), u = pos - i;
      const a = frames[i], b = frames[i + 1] || a;
      previewBodies = state.fieldView.bodies.map((body, j) => {
        const mix = key => a[j][key] + (b[j][key] - a[j][key]) * u;
        return { ...body, x: mix('x'), y: mix('y'), rotation: mix('rotation') };
      });
      progress.style.width = t * 100 + '%';
      draw();
      if (!reducedMotion.matches) lobby.previewFrame = requestAnimationFrame(step);
    }
    step(start);
  }
  function previewIce(kind) {
    const svg = preview.querySelector('svg'), { online } = document.body.dataset;
    svg.replaceChildren();
    const add = (tag, attrs, parent = svg) => {
      const el = document.createElementNS(svg.namespaceURI, tag);
      for (const [key, v] of Object.entries(attrs)) el.setAttribute(key, v);
      parent.append(el);
      return el;
    };
    const { frame } = fieldPhysics().rink;
    const scale = 1000 / frame.w;
    const players = state.fieldView.bodies.filter(b => b.team >= 0 && !b.carded).map(b => ({
      x: (b.x - frame.x) * scale, y: (b.y - frame.y) * scale, r: b.radius * scale + 8, team: b.team
    }));
    if (kind === 'online') {
      for (const { x, y, r, team } of players) {
        if (online === 'public' && team === 1) {
          add('circle', { cx: x, cy: y, r, class: 'preview-unknown' });
          add('text', { x, y, 'font-size': r * 1.3, 'text-anchor': 'middle', dy: '.35em', class: 'preview-question' }).textContent = '?';
          continue;
        }
        const dx = 500 - x, dy = 300 - y, d = Math.hypot(dx, dy);
        if (online !== 'public' && d > r + 42) add('line', { x1: x + dx * r / d, y1: y + dy * r / d, x2: 500, y2: 300, class: 'preview-link' });
        add('circle', { cx: x, cy: y, r, class: 'online-ring' });
        add('circle', { cx: x + r * .707, cy: y - r * .707, r: 7, class: 'online-dot' });
      }
      add('circle', { cx: 500, cy: 300, r: 43, class: 'online-hub' });
      add('use', { href: online === 'room' ? '#icon-plus' : '#icon-world', x: 472, y: 272, width: 56, height: 56 });
    } else if (kind === 'tour' && players.length) {
      const { x, y, r } = players.reduce((a, b) => a.x < b.x ? a : b);
      const dx = x < 500 ? 210 : -210, dy = y > 300 ? -80 : 80;
      add('circle', { cx: x, cy: y, r, class: 'tour-ring' });
      const arrow = add('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + Math.atan2(dy, dx) * 180 / Math.PI + ')' });
      add('path', { d: 'M0 0 H225 M200 -18 L225 0 L200 18', class: 'tour-arrow' }, arrow);
      const hand = add('g', { transform: 'translate(' + x + ' ' + y + ')' });
      hand.style.setProperty('--aim-x', dx + 'px');
      hand.style.setProperty('--aim-y', dy + 'px');
      add('use', { href: '#icon-hand-finger-down', x: -28, y: -66, width: 72, height: 72, class: 'tour-hand' }, hand);
    }
    preview.querySelector('.preview-caption').textContent = {
      online: { public: '1v1 · Three ubus each', room: 'Pick sides with friends' }[online] ?? 'Invite friends or find a 1v1', tour: 'Drag from an ubu to aim', replays: 'Instant replay'
    }[kind];
    preview.hidden = false;
    if (kind === 'replays') previewReplay();
    else draw();
  }
  function clearLobbyPreview() {
    finishDemoTransition();
    cancelAnimationFrame(lobby.previewFrame);
    preview.hidden = true;
    previewBodies = null;
    if (document.body.dataset.preview === 'tournament') tournaments.unpeek();
    delete document.body.dataset.preview;
    state.demoHeld = false;
  }
  function leaveLobbyPreview() {
    clearTimeout(lobby.timer);
    const wasBracket = document.body.dataset.preview === 'tournament';
    clearLobbyPreview();
    if (wasBracket) castTo(false);
    lobby.shown = 'quick';
    refreshLobby();
  }
  state.leaveLobbyPreview = leaveLobbyPreview;
  async function showLobbyRink(prev, next) {
    if (!state.demo) return;
    clearLobbyPreview();
    if (prev === 'tournament') castTo(false);
    if (['quick', 'match', 'pulse'].includes(next)) {
      if (state.cast) state.demoHeld = true;
      else applyDemoSetup();
      draw(); return;
    }
    state.demoHeld = true;
    document.body.dataset.preview = next;
    if (next === 'tournament') {
      castTo(true);
      const tournament = await tournaments.peek();
      if (document.body.dataset.preview !== next) return;
      lobby.tournament = tournament;
      refreshLobby();
    } else if (!state.cast) previewIce(next);
  }
  function showLobby(kind, delay) {
    clearTimeout(lobby.timer);
    if (kind === 'end') kind = 'quick';
    lobby.timer = setTimeout(() => {
      if (state.shot !== 'home' || 'tournament' in document.body.dataset || kind === lobby.shown) return;
      const prev = lobby.shown;
      lobby.shown = kind;
      refreshLobby();
      void showLobbyRink(prev, kind);
    }, delay);
  }
  // What the rink shows while nothing on the menu is pointed at.
  const resting = () => 'online' in document.body.dataset ? 'online' : 'quick', menu = $('lobby-menu');
  state.restLobby = () => showLobby(resting(), 0);
  function previewOnline() { if (document.body.dataset.preview === 'online' && !state.cast) previewIce('online'); }
  // Online is one of Home's boards. While the page loads nothing is on show yet, so this only says which comes first.
  function showOnlineBoard(on) {
    const { dataset } = document.body, change = () => { if (on) dataset.online = 'public'; else delete dataset.online; };
    if (state.online && state.shot === 'home') camera(change); else change();
    state.restLobby?.();
    if (on && state.online) previewOnline();
  }
  for (const bar of menu.querySelectorAll('[data-lobby]')) {
    bar.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') showLobby(bar.dataset.lobby, 220); });
    bar.addEventListener('focus', () => { if (bar.matches(':focus-visible')) showLobby(bar.dataset.lobby, 220); });
  }
  menu.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') showLobby(resting(), 450); });
  menu.addEventListener('focusout', event => { if (!menu.contains(event.relatedTarget)) showLobby(resting(), 450); });
  // Leaving the menu by keyboard must restore the rink key before Tab reaches it.
  $('home-team').addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) state.restLobby(); });
  // New match, opened on the board's Match or Tournament side; Pulse turns its rule on.
  async function openLobbySetup(event, game, pulse) {
    const button = event.currentTarget; // Gone from the event once the saved tournament has been looked up.
    leaveLobbyPreview();
    if (game === 'tournament' && await tournaments.resume()) return;
    await openNewMatch({ currentTarget: button }, game);
    if (!sheetOpen()) return;
    const box = $('rule-pulse'), kept = setupRulesChoice;
    if (pulse !== null && box.checked !== pulse) {
      box.checked = pulse; box.dispatchEvent(new Event('change'));
      setupRulesChoice = kept; // The Pulse bar's rule is its own; Match still opens as last set.
    }
  }
  $('lobby-pulse').onclick = event => openLobbySetup(event, 'match', true);
  $('home-new-match').onclick = event => openLobbySetup(event, 'match', null);
  $('lobby-tournament').onclick = event => openLobbySetup(event, 'tournament', null);
  refreshLobby();
  state.restLobby();
  void findTournament();
  $('first-turn-tour').onclick = () => { closeFirstTurnGuide(true); void tourUi.begin(); };
  $('match-help-tour').onclick = () => { closeScreens(); void openTourMap(); };
  async function demoLoop(run) {
    try {
      for (;;) {
        await demoWait(run, 100);
        if (state.phase === 'plan') {
          applyDemoSetup();
          if (!state.demoHeld) await demoPlanTurn(run);
        }
        else if (state.phase === 'goal' || state.phase === 'over') await demoAfterGoal(run);
      }
    } catch (error) { if (error !== DEMO_STOP) throw error; }
  }
  // Each goal replays twice; a win is announced and lingers before the next game.
  async function demoAfterGoal(run) {
    const scored = performance.now();
    await demoWait(run, 0, () => (state.goalReplay?.loops ?? 0) >= 3 || (!state.goalReplay && !state.goalReplayAt && performance.now() - scored > 3000));
    if (state.phase === 'over') {
      const home = state.scores[0] > state.scores[1];
      endGoalReplay();
      await banner(home ? 'Saffron wins!' : 'Amethyst wins!', 4000, home ? 'home' : 'away');
      await demoWait(run, 800);
      newDemoGame();
    } else $('launch').click();
  }
  // A walkthrough belongs to one turn of one game. If the game is replaced underneath it (say,
  // the player's own ubus arrive after sign-in), it stops and the loop starts the new turn's.
  async function demoPlanTurn(run) {
    const game = demoGame, t = state.turn, current = () => run === state.demoRun && game === demoGame && state.phase === 'plan' && state.turn === t;
    const planning = demoClient.plan(demoSnapshot(),
      { level: state.demoLevels[0], seed: state.turn }, 0);
    // Pulse keeps moving: after its first turn, no Launch! call and short pauses.
    const quick = pulseMode() && state.roundTurns > 0;
    await planBanner;
    if (!current()) return;
    await demoWait(run, quick ? 150 : 600);
    const result = await planning;
    if (run !== state.demoRun) throw DEMO_STOP;
    await demoWait(run, 0);
    if (!result || result.error || !current()) return;
    // Refresh the arrows already demonstrated instead of replaying the hand from slot one.
    demoAimed = Math.min(demoAimed, result.plans.length);
    for (let i = 0; i < demoAimed; i++) state.plans[i] = { ...result.plans[i] };
    if (demoAimed) { sync(); draw(); }
    for (let i = demoAimed; i < result.plans.length; i++) {
      await demoAim(run, i, result.plans[i], current);
      if (!current()) return;
      demoAimed = i + 1;
    }
    await demoWait(run, quick ? 100 : 500);
    if (!current()) return;
    if (!quick) {
      await banner('Launch!', 900, 'launch');
      await demoWait(run, 400);
    }
    if (current()) $('launch').click();
  }
  // Standalone reloads can resume a CPU match on Play. Discord starts at the Activity bench.
  if (!inDiscord && location.pathname === '/' && history.state?.setup) {
    startDemo();
    // My teams shows whoever is signed in, so it waits for the session. A session arriving later would close it.
    if (history.state.setup !== 'pick') restoreSetup();
    else void window.checkUbuSession().then(() => { if (state.shot === 'home' && history.state?.setup === 'pick') restoreSetup(); });
  } else if (!inDiscord && location.pathname === '/' && history.state?.tour) showTourMap();
  else if (!inDiscord && location.pathname === '/' && (restoredMatch || history.state?.match) && matchInProgress()) enterMatch();
  else if (location.pathname === '/') startDemo();
  openRosterFromLink();
  openRulesFromLink();
  window.ububallReady = true;
  if (bench) {
    let collectionSeeded = false;
    bench.control = {
      getState: () => ({
        shot: state.shot,
        phase: state.phase,
        canvasW: state.fieldView.canvas.width,
        canvasH: state.fieldView.canvas.height,
        cssW: state.fieldView.canvas.clientWidth,
        cssH: state.fieldView.canvas.clientHeight,
        ...(presenter.getRendererInfo ? presenter.getRendererInfo() : {})
      }),
      markDirty: () => { state.layoutDirty = true; dirtyPrediction(); draw(); },
      prepareRoster() {
        stopDemo();
        cpuClient.cancel(); cpuClient.dispose?.();
        demoClient.cancel(); demoClient.dispose?.();
        let seed = 1337;
        const randByte = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 24) & 0xff; };
        const entries = [];
        for (let i = 0; i < 6; i++) {
          let model, dnaBytes;
          for (let tries = 0; tries < 400; tries++) {
            dnaBytes = Uint8Array.from({ length: 128 }, randByte);
            model = ubu.decode(dnaBytes);
            if (Object.values(model.attributes || {}).some(a => a && a.material && a.material !== 'matte')) break;
          }
          const dna = ubu.toCode(dnaBytes);
          const superId = [4, 5, 6, 2, 1, 7][i];
          const mastery = P.superMastery(model.supers, superId);
          entries.push({
            key: 'bench-' + i,
            dna,
            label: model.parts.fullName,
            model,
            equippedSuper: { ...P.SUPERS[superId], ...mastery }
          });
        }
        state.roster = entries.slice(0, 3);
        state.draft = [...state.roster];
        state.otherTeam = entries.slice(3, 6);
        state.fieldView.entries = [...entries];
        state.fieldView.mode = 'standard'; state.fieldView.rules = ububallRules.builtIn('standard');
        state.stats = entries.map(e => ({ ...e.model.stats }));
        buildTeam();
      },
      async enterMatchBench() {
        if (location.pathname !== '/' && typeof window.navigateUbuScreen === 'function') {
          await window.navigateUbuScreen('/?bench=1');
        }
        stopDemo();
        cancelActiveCamera();
        state.shot = 'match';
        state.fieldView.rinkOverride = null;
        if (document.body?.dataset) document.body.dataset.shot = 'match';
        state.fieldView.castHidden = false;
        rinkWrap.classList.remove('cast-away');
        fitOrientation();
        state.layoutDirty = true;
      },
      async startScenario(kind) {
        if (kind === 'collectionCold' || kind === 'collectionWarm') {
          if (typeof window.loadMintScripts === 'function') await window.loadMintScripts();
          if (kind === 'collectionCold' || !collectionSeeded) {
            let seed = 2026;
            const randByte = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 24) & 0xff; };
            for (let i = 0; i < 60; i++) {
              const dnaBytes = Uint8Array.from({ length: 128 }, randByte);
              const dna = ubu.toCode(dnaBytes);
              const model = ubu.decode(dnaBytes);
              const serial = String(900000 + i + 1).padStart(12, '0');
              ubuList.add({
                serial,
                certificate: 'bench-' + serial,
                result: { dna, certificate: { serial, issuedAt: '2026-11-12T00:00:00Z' } },
                model,
                rarity: rarity.scoreRarity(model),
                ability: typeof ability !== 'undefined' ? ability.scoreAbility(model) : null,
                issuedAt: '2026-11-12T00:00:00Z',
                favorite: i < 4
              });
            }
            collectionSeeded = true;
          }
          if (typeof window.navigateUbuScreen === 'function') await window.navigateUbuScreen('/collection?bench=1');
          cancelActiveCamera();
          const shelf = $('collection-scroll');
          if (kind === 'collectionCold') {
            shelf.scrollTop = 0;
            return f => { if (f % 10 === 0) shelf.scrollTop = (f * 18) % 900; };
          }
          return f => { shelf.scrollTop = (f * 42) % 1400; };
        }

        await this.enterMatchBench();
        endGoalReplay(); state.postGoal = null; clearEffects(); state.recording = null;

        if (kind === 'calm') {
          state.simBodies = P.kickoff();
          state.simBodies.slice(0, 6).forEach((b, i) => {
            ububallMatch.applyStats(P, b, state.stats[i], ububallRules.builtIn('standard'));
            b.meter = 40;
            b.equippedSuper = state.fieldView.entries[i].equippedSuper;
          });
          const turnPlans = [
            { angle: 0.15, power: 0.55, spin: 0, guard: false, superArm: false },
            { angle: -0.2, power: 0.5, spin: 0, guard: false, superArm: false },
            { angle: 0, power: 0.45, spin: 0, guard: false, superArm: false },
            { angle: Math.PI - 0.15, power: 0.55, spin: 0, guard: false, superArm: false },
            { angle: Math.PI + 0.2, power: 0.5, spin: 0, guard: false, superArm: false },
            { angle: Math.PI, power: 0.45, spin: 0, guard: false, superArm: false }
          ];
          state.play = ububallMatch.newPlay(); state.tally = ububallMatch.newTally(); state.fouls = ububallMatch.newFouls();
          startPresentedTurn(P, state.simBodies, turnPlans, liveFx.super);
          syncViewBodies(state.simBodies, 0);
          state.elapsed = state.accumulator = 0; state.phase = 'play';
          sync(); draw();
          return () => { if (state.phase !== 'play') { state.phase = 'play'; state.elapsed = 0.1; } };
        }

        if (kind === 'chaos' || kind === 'celebration') {
          state.simBodies = P.kickoff();
          const coords = [[310, 250], [340, 350], [260, 300], [690, 250], [660, 350], [740, 300]];
          state.simBodies.slice(0, 6).forEach((b, i) => {
            b.x = coords[i][0]; b.y = coords[i][1];
            ububallMatch.applyStats(P, b, state.stats[i], ububallRules.builtIn('standard'));
            b.meter = 100;
            b.equippedSuper = state.fieldView.entries[i].equippedSuper;
          });
          const turnPlans = [
            { angle: 0.12, power: 1.0, spin: 0.95, guard: false, superArm: true },
            { angle: -0.18, power: 1.0, spin: -0.9, guard: false, superArm: true },
            { angle: 0.02, power: 1.0, spin: 0.85, guard: false, superArm: false },
            { angle: Math.PI - 0.12, power: 1.0, spin: -0.95, guard: false, superArm: true },
            { angle: Math.PI + 0.18, power: 1.0, spin: 0.9, guard: false, superArm: false },
            { angle: Math.PI - 0.02, power: 1.0, spin: -0.85, guard: true, superArm: false }
          ];
          state.play = ububallMatch.newPlay(); state.tally = ububallMatch.newTally(); state.fouls = ububallMatch.newFouls();
          startPresentedTurn(P, state.simBodies, turnPlans, liveFx.super);
          const ball = state.simBodies[6];
          ball.onFire = true; ball.fireTicks = 600; ball.pace = 3; ball.strikerTeam = 0;
          ball.vx = 680; ball.vy = 190; ball.omega = 20;
          syncViewBodies(state.simBodies, 0);
          for (let k = 0; k < 16; k++) {
            for (let s = 0; s < 2; s++) ububallMatch.playTick(P, state.simBodies, state.play, liveFx, state.tally);
            syncViewBodies(state.simBodies, 0);
            presenter.recordTrails();
            presenter.emitSkaterEffects(1 / 60);
            presenter.sparkBall(state.fieldView.bodies[6], 1 / 60);
            presenter.burnIce(state.fieldView.bodies[6]);
            presenter.updateEffects(1 / 60);
          }
          state.simBodies[6].onFire = true; state.simBodies[6].fireTicks = 720; state.simBodies[6].pace = 3;
          state.fieldEffects.fireWarp = { x: state.fieldView.bodies[6].x, y: state.fieldView.bodies[6].y, nx: 1, ny: 0, life: 2.5, duration: 2.5, ubuIndex: 0 };
          state.elapsed = 0.2; state.accumulator = 0; state.phase = 'play';
          if (kind === 'celebration') {
            state.playSegments = [{ bodies: structuredClone(state.simBodies), plans: turnPlans, ticks: 200, saves: [], stops: [] }];
            state.scoringPlayer = state.fieldView.bodies[0];
            presenter.celebrate(0, state.fieldView.bodies[6], 'BLAZING GOAL!', state.fieldView.bodies[0]);
            presenter.lightNet(0);
            startGoalReplay();
            return null;
          }
          sync(); draw();
          return () => {
            if (state.phase !== 'play') { state.phase = 'play'; state.elapsed = 0.2; }
            state.simBodies[6].onFire = true; state.simBodies[6].fireTicks = 600; state.simBodies[6].pace = 3;
            if (Math.hypot(state.simBodies[6].vx, state.simBodies[6].vy) < 350) { state.simBodies[6].vx = 620; state.simBodies[6].vy = -210; }
          };
        }

        if (kind === 'aimDrag' || kind === 'spinSlider') {
          state.simBodies = P.kickoff();
          state.simBodies.slice(0, 6).forEach((b, i) => {
            ububallMatch.applyStats(P, b, state.stats[i], ububallRules.builtIn('standard'));
            b.meter = 100; b.superArm = i < 2;
            b.equippedSuper = state.fieldView.entries[i].equippedSuper;
          });
          syncViewBodies(state.simBodies, 0);
          state.fouls = ububallMatch.newFouls();
          state.fouls.crease = [true, false];
          state.fouls.corner = 0; state.fouls.cornerTurns = ububallMatch.FOULS.stallTurns;
          state.phase = 'plan'; state.selected = 0;
          state.plans = [
            { angle: 0.1, power: 0.95, spin: 0.8, guard: false, superArm: true },
            { angle: -0.25, power: 0.9, spin: -0.7, guard: false, superArm: true },
            { angle: 0.05, power: 0.85, spin: 0.4, guard: false, superArm: false }
          ];
          state.recording = ububallReplay.create({
            mode: 'standard', names: ['You', 'CPU'],
            ubus: state.fieldView.entries.map(e => ({ dna: e.dna, ...ubuEditions.visual(e.model), super: e.equippedSuper.id }))
          });
          for (let t = 1; t <= 30; t++) {
            const entry = ububallReplay.addTurn(state.recording, { turn: t, scores: [2, 2], fouls: state.fouls, bodies: state.simBodies, plans: [...state.plans, ...state.plans] });
            entry.ticks = 360; entry.cards = []; entry.saves = []; entry.stops = [];
          }
          state.turn = 30;
          sync(); draw();
          if (kind === 'spinSlider') {
            const spinInput = $('shot-spin');
            return f => { spinInput.value = String(Math.round(Math.sin(f * 0.14) * 90)); spinInput.oninput(); };
          }
          return f => {
            state.plans[0].angle = 0.08 + Math.sin(f * 0.11) * 0.35;
            state.plans[0].power = 0.85 + Math.cos(f * 0.07) * 0.14;
            state.dragDirty = true;
          };
        }
        return null;
      },
      async finishSuite() {
        state.recording = null;
        clearActiveMatch();
        if (location.pathname !== '/' && typeof window.navigateUbuScreen === 'function') {
          await window.navigateUbuScreen('/?bench=1');
          window.scrollTo(0, 0);
        }
        await this.enterMatchBench();
        newMatch(false);
      }
    };
    if (typeof document !== 'undefined' && document.head) {
      const s = document.createElement('script');
      s.src = 'ububall-bench.js';
      s.async = false;
      document.head.append(s);
    }
  }
})();
