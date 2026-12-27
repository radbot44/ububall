/* Replay Theater viewer, timeline scrubbing, 1080p60 H.264/AAC/Opus offline MP4
   video exporter, 1080x980 PNG share card renderer, and "Play from here" takeover. */
(function (root) {
  'use strict';

  const SEEK_EFFECTS = 1.2; // A saved shot can follow half a second of recoil.
  const VIDEO = Object.freeze({
    width: 1920, height: 1080, fps: 60, bitrate: 4.5e6, keySeconds: 2, hold: 1, end: 2.6, endWipe: .55, cut: 1.1, bug: 78,
    field: { x: 0, y: 78 - 42 * 1.92, width: 1920, height: 1152 }
  });
  const VIDEO_PROFILES = Object.freeze([
    { width: 1920, height: 1080, fps: 60, bitrate: 4.5e6, codecs: ['avc1.64002A', 'avc1.4D402A', 'avc1.42E02A'] },
    { width: 1280, height: 720,  fps: 60, bitrate: 2.5e6, codecs: ['avc1.640020', 'avc1.4D4020', 'avc1.42E020'] },
    { width: 1920, height: 1080, fps: 30, bitrate: 3.0e6, codecs: ['avc1.640028', 'avc1.4D4028', 'avc1.42E028'] },
    { width: 1280, height: 720,  fps: 30, bitrate: 1.8e6, codecs: ['avc1.64001F', 'avc1.4D401F', 'avc1.42E01F'] }
  ]);
  const CARD = Object.freeze({
    width: 1080, height: 980, field: 146, crop: [42, 550],
    cta: ['Collect', '& Collide'], tagline: '3v3 turn-based hockey'
  });

  const silentAudio = new Proxy({}, { get: () => () => null });
  const ownBytes = d => d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  const winningTurn = (t, target) => Boolean(t.goal) && t.scores[t.goal.team] + 1 >= target;
  const standardFrame = f => f.x === 0 && f.y === 0 && f.w === 1000 && f.h === 600;

  function replayClock(ticks, dt = 1 / 240) {
    const sec = Math.floor(ticks * dt);
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }

  function anonymousName(ububallReplay, i, leftCount = 3) {
    return i < leftCount
      ? `${ububallReplay.ANONYMOUS[0]} ${i + 1}`
      : `${ububallReplay.ANONYMOUS[1]} ${i - leftCount + 1}`;
  }

  // Rounds are numbered by the goals before them.
  function rangeLabel(r, range, from, to) {
    const turns = from === to ? `Turn ${r.turns[from].turn}` : `Turns ${r.turns[from].turn}–${r.turns[to].turn}`;
    return range === 'round' ? `Round ${r.turns[from].scores[0] + r.turns[from].scores[1] + 1} · ${turns}` : turns;
  }

  // The game's sound calls, played into `offline` at `seconds()` on the video's timeline.
  function offlineAudio(A, offline, seconds, rink = null) {
    const ctx = new Proxy(offline, {
      get: (target, key) => key === 'currentTime' ? seconds() : typeof target[key] === 'function' ? target[key].bind(target) : target[key]
    });
    // One compressor for the export's mix: a chain per sound made the render several times slower,
    // and changes loudness by well under a decibel.
    A.shareMasterChain(ctx);
    const into = (options = {}) => ({ ...options, ctx, bounds: options.bounds ?? rink });
    return {
      getAudioContext: () => ctx,
      stop: () => A.stopMotion?.(ctx),
      stopMotion: () => A.stopMotion?.(ctx),
      playCollision: (voice, o) => A.playCollision(voice, into(o)),
      playBallHit: o => A.playBallHit(into(o)),
      playUbuMove: o => A.playUbuMove?.(into(o)),
      playSpin: o => A.playSpin?.(into(o)),
      playPuckSlide: o => A.playPuckSlide?.(into(o)),
      playLaunchPush: o => A.playLaunchPush?.(into(o)),
      playCarve: o => A.playCarve?.(into(o)),
      playSlipstream: o => A.playSlipstream?.(into(o)),
      playSpinStrike: o => A.playSpinStrike?.(into(o)),
      playSpinTwirl: o => A.playSpinTwirl?.(into(o)),
      playFireImpact: o => A.playFireImpact?.(into(o)),
      playSave: o => A.playSave?.(into(o)),
      playFirework: o => A.playFirework?.(into(o)),
      playWallHit: o => A.playWallHit(into(o)),
      playBodyBump: o => A.playBodyBump?.(into(o)),
      playGoalHit: (type, o) => A.playGoalHit(type, into(o)),
      playSuper: (key, phase, o) => A.playSuper(key, phase, into(o)),
      playSizzle: o => A.playSizzle(into(o)),
      playFoul: (kind, o) => A.playFoul(kind, into(o)),
      playGuardHit: o => A.playGuardHit?.(into(o)),
      playIronSave: o => A.playIronSave?.(into(o)),
      playDribbleTouch: o => A.playDribbleTouch?.(into(o)),
      playFanfare: (voice, _customCtx, onNote, o) => A.playFanfare?.(voice, ctx, onNote || null, { ...o, loop: Boolean(voice?.clip && o?.loop) })
    };
  }

  function createReplayTheater(deps = {}) {
    const s = deps.state || deps.session || null;
    const pres = deps.presenter || null;
    const pb = deps.playback || null;
    const act = deps.actions || deps;

    const window = deps.window ?? root;
    const env = deps.env ?? window;
    const document = deps.document ?? env?.document ?? window?.document ?? root.document;
    const $ = deps.$ ?? act.$ ?? (id => document?.getElementById?.(id));
    const navigator = deps.navigator !== undefined ? deps.navigator : (env?.navigator ?? window?.navigator ?? root.navigator);
    const localStorage = deps.localStorage ?? env?.localStorage ?? window?.localStorage ?? root.localStorage;
    const getComputedStyle = deps.getComputedStyle ?? env?.getComputedStyle ?? window?.getComputedStyle ?? root.getComputedStyle;
    const MessageChannel = deps.MessageChannel ?? env?.MessageChannel ?? window?.MessageChannel ?? root.MessageChannel;
    const Blob = deps.Blob ?? env?.Blob ?? window?.Blob ?? root.Blob;
    const File = deps.File ?? env?.File ?? window?.File ?? root.File;
    const Image = deps.Image ?? env?.Image ?? window?.Image ?? root.Image;
    const URL = deps.URL ?? env?.URL ?? window?.URL ?? root.URL;
    const HTMLCanvasElement = deps.HTMLCanvasElement !== undefined ? deps.HTMLCanvasElement : (env?.HTMLCanvasElement ?? window?.HTMLCanvasElement ?? root.HTMLCanvasElement);
    const HTMLImageElement = deps.HTMLImageElement !== undefined ? deps.HTMLImageElement : (env?.HTMLImageElement ?? window?.HTMLImageElement ?? root.HTMLImageElement);
    const VideoEncoder = deps.VideoEncoder !== undefined ? deps.VideoEncoder : (env?.VideoEncoder ?? window?.VideoEncoder ?? root.VideoEncoder);
    const VideoFrame = deps.VideoFrame !== undefined ? deps.VideoFrame : (env?.VideoFrame ?? window?.VideoFrame ?? root.VideoFrame);
    const AudioEncoder = deps.AudioEncoder !== undefined ? deps.AudioEncoder : (env?.AudioEncoder ?? window?.AudioEncoder ?? root.AudioEncoder);
    const AudioData = deps.AudioData !== undefined ? deps.AudioData : (env?.AudioData ?? window?.AudioData ?? root.AudioData);
    const OfflineAudioContext = deps.OfflineAudioContext !== undefined ? deps.OfflineAudioContext : (env?.OfflineAudioContext ?? window?.OfflineAudioContext ?? root.OfflineAudioContext);
    const setTimeout = deps.setTimeout ?? env?.setTimeout ?? window?.setTimeout ?? root.setTimeout;

    const P = deps.P ?? act.P ?? root.ububallPhysics;
    const ubu = deps.ubu ?? act.ubu ?? root.ubu;
    const ububallMatch = deps.ububallMatch ?? act.ububallMatch ?? root.ububallMatch;
    const ububallReplay = deps.ububallReplay ?? act.ububallReplay ?? root.ububallReplay;
    const getMp4 = deps.getMp4 ?? act.getMp4 ?? (() => (typeof ububallMP4 !== 'undefined' ? ububallMP4 : (env?.ububallMP4 ?? window?.ububallMP4)));
    const gameUi = deps.gameUi !== undefined ? deps.gameUi : (act.gameUi ?? root.gameUi);
    const replayFileName = deps.replayFileName ?? act.replayFileName ?? root.ububallReplays?.fileName;

    const presGlobal = window?.ububallPresentation ?? root.ububallPresentation ?? (typeof require === 'function' ? (() => { try { return require('./ububall-presentation.js'); } catch { return null; } })() : null);
    const GOAL_CALL_SECONDS = deps.GOAL_CALL_SECONDS ?? pres?.GOAL_CALL_SECONDS ?? presGlobal?.GOAL_CALL_SECONDS ?? 2.4;
    const materialStyles = deps.materialStyles ?? pres?.MATERIAL_STYLES ?? presGlobal?.MATERIAL_STYLES ?? {};
    const createEffectsState = deps.createEffectsState ?? pres?.createEffectsState ?? presGlobal?.createEffectsState ?? act.createEffectsState;
    const recordTrails = deps.recordTrails ?? (pres ? () => pres.recordTrails() : act.recordTrails);
    const trailPositions = deps.trailPositions ?? (pres ? () => pres.trailPositions() : act.trailPositions);
    const clearDiscontinuousTrails = deps.clearDiscontinuousTrails ?? (pres ? before => pres.clearDiscontinuousTrails(before) : act.clearDiscontinuousTrails);
    const emitSkaterEffects = deps.emitSkaterEffects ?? (pres ? dt => pres.emitSkaterEffects(dt) : act.emitSkaterEffects);
    const updatePopups = deps.updatePopups ?? (pres ? (dt, popups) => pres.updatePopups(dt, popups) : act.updatePopups);
    const updateEffects = deps.updateEffects ?? (pres ? (dt, fx) => pres.updateEffects(dt, fx) : act.updateEffects);
    const clearEffects = deps.clearEffects ?? (pres ? () => pres.clearEffects() : act.clearEffects);
    const celebrate = deps.celebrate ?? (pres ? (...args) => pres.celebrate(...args) : act.celebrate);
    const loopFanfare = deps.loopFanfare ?? (pres ? voice => pres.loopFanfare(voice) : act.loopFanfare);
    const stopFanfare = deps.stopFanfare ?? (pres ? () => pres.stopFanfare() : act.stopFanfare);
    const quench = deps.quench ?? (pres ? () => pres.quench() : act.quench);
    const lightNet = deps.lightNet ?? (pres ? team => pres.lightNet(team) : act.lightNet);
    const ballOnFire = deps.ballOnFire ?? (pres ? () => pres.ballOnFire() : act.ballOnFire);
    const popup = deps.popup ?? (pres ? (body, text) => pres.popup(body, text) : act.popup);
    const rinkLogo = deps.rinkLogo !== undefined ? deps.rinkLogo : (pres?.rinkLogo ?? act.rinkLogo ?? null);
    const getThemeColors = deps.getThemeColors ?? (pres ? () => pres.getThemeColors() : act.getThemeColors);
    const ensureEntrySprites = deps.ensureEntrySprites ?? (pres?.ensureEntrySprites ? e => pres.ensureEntrySprites(e) : (act.ensureEntrySprites ?? null));
    const releaseViewGpu = deps.releaseViewGpu ?? (pres?.releaseViewGpu ? v => pres.releaseViewGpu(v) : (act.releaseViewGpu ?? null));

    const pbGlobal = window?.ububallPlayback ?? root.ububallPlayback ?? (typeof require === 'function' ? (() => { try { return require('./ububall-playback.js'); } catch { return null; } })() : null);
    const onlineOrder = deps.onlineOrder ?? pb?.onlineOrder ?? pbGlobal?.onlineOrder;
    const viewIndex = deps.viewIndex ?? pb?.viewIndex ?? pbGlobal?.viewIndex;
    const stripPresentation = deps.stripPresentation ?? pb?.stripPresentation ?? pbGlobal?.stripPresentation;
    const transformSimSeat = deps.transformSimSeat ?? pb?.transformSimSeat ?? pbGlobal?.transformSimSeat;
    const viewFouls = deps.viewFouls ?? act.viewFouls ?? (pb?.viewFouls
      ? (pb.viewFouls.length >= 3 ? (f, seat, layout) => pb.viewFouls(ububallMatch, f, seat, layout) : pb.viewFouls)
      : (f, seat, layout) => pbGlobal?.viewFouls(ububallMatch, f, seat, layout));
    const runPlaybackTicks = deps.runPlaybackTicks ?? pb?.runPlaybackTicks ?? act.runPlaybackTicks;
    const syncViewBodies = deps.syncViewBodies ?? pb?.syncViewBodies ?? act.syncViewBodies;

    const showTeamLabels = deps.showTeamLabels ?? act.showTeamLabels;
    const getSkaters = deps.getSkaters ?? (s ? () => s.skaters : act.getSkaters);
    const getTheater = deps.getTheater ?? (s ? () => s.theater : act.getTheater);
    const setTheater = deps.setTheater ?? (s ? next => { s.theater = next; } : act.setTheater);
    const getActivePlayback = deps.getActivePlayback ?? (s ? () => s.activePlayback : act.getActivePlayback);
    const setActivePlayback = deps.setActivePlayback ?? (s ? next => { s.activePlayback = next; } : act.setActivePlayback);
    const getFieldView = deps.getFieldView ?? (s ? () => s.fieldView : act.getFieldView);
    const setFieldView = deps.setFieldView ?? (s ? next => { s.fieldView = next; } : act.setFieldView);
    const getFieldEffects = deps.getFieldEffects ?? (s ? () => s.fieldEffects : act.getFieldEffects);
    const setFieldEffects = deps.setFieldEffects ?? (s ? next => { s.fieldEffects = next; } : act.setFieldEffects);
    const getVideoAudio = deps.getVideoAudio ?? (s ? () => s.videoAudio : act.getVideoAudio);
    const setVideoAudio = deps.setVideoAudio ?? (s ? next => { s.videoAudio = next; } : act.setVideoAudio);
    const getVideoClock = deps.getVideoClock ?? (s ? () => s.videoClock : act.getVideoClock);
    const setVideoClock = deps.setVideoClock ?? (s ? next => { s.videoClock = next; } : act.setVideoClock);
    const setCardShot = deps.setCardShot ?? (s ? next => { s.cardShot = next; } : act.setCardShot);
    const markLayoutDirty = deps.markLayoutDirty ?? (s ? () => { s.layoutDirty = true; } : act.markLayoutDirty);
    const setHitStopUntil = deps.setHitStopUntil ?? (s ? next => { s.hitStopUntil = next; } : act.setHitStopUntil);
    const getShot = deps.getShot ?? (s ? () => s.shot : act.getShot);
    const setShot = deps.setShot ?? act.setShot ?? (s?.setShot ? next => s.setShot(next, document) : (next => { if (s) s.shot = next; }));
    const getScores = deps.getScores ?? (s ? () => s.scores : act.getScores);
    const getTurn = deps.getTurn ?? (s ? () => s.turn : act.getTurn);
    const syncShownScores = deps.syncShownScores ?? (s?.syncShownScores ? sc => s.syncShownScores(sc) : act.syncShownScores);
    const setFouls = deps.setFouls ?? (s ? next => { s.fouls = next; } : act.setFouls);
    const bumpCpuGeneration = deps.bumpCpuGeneration ?? act.bumpCpuGeneration ?? (s?.bumpCpuGeneration ? () => s.bumpCpuGeneration() : (() => {
      if (s) { s.cancelPreplan?.(); s.cpuGeneration++; s.cpuClient?.cancel?.(); }
    }));

    const onWatchReplayLoaded = deps.onWatchReplayLoaded ?? (s?.loadWatchReplay ? payload => s.loadWatchReplay(payload) : act.onWatchReplayLoaded);
    const onEndReplayState = deps.onEndReplayState ?? (s?.endReplayState ? () => s.endReplayState() : act.onEndReplayState);
    const onLoadReplayTurnState = deps.onLoadReplayTurnState ?? (s?.loadReplayTurn ? payload => s.loadReplayTurn(payload) : act.onLoadReplayTurnState);
    const onPlayFromHereState = deps.onPlayFromHereState ?? (s?.takeOverFromReplay ? payload => s.takeOverFromReplay(payload, { ububallMatch, syncViewBodies }) : act.onPlayFromHereState);

    const replayEvents = deps.replayEvents ?? act.replayEvents;
    const getReplayFx = deps.getReplayFx ?? act.getReplayFx;
    const replayHitStop = deps.replayHitStop ?? act.replayHitStop;
    const syncReplay = deps.syncReplay ?? act.syncReplay;
    const makeGuide = deps.makeGuide ?? act.makeGuide;
    const traceGuide = deps.traceGuide ?? act.traceGuide;
    const goalTab = deps.goalTab ?? act.goalTab;
    const downloadReplay = deps.downloadReplay ?? act.downloadReplay;
    const clockNow = deps.clockNow ?? act.clockNow;
    const gameAudio = deps.gameAudio ?? act.gameAudio;
    const classicMode = deps.classicMode ?? act.classicMode;
    const normalStats = deps.normalStats ?? act.normalStats;
    const idlePlan = deps.idlePlan ?? act.idlePlan;
    const resolveEquippedSuper = deps.resolveEquippedSuper ?? act.resolveEquippedSuper;
    const kickoff = deps.kickoff ?? act.kickoff;
    const buildTeam = deps.buildTeam ?? act.buildTeam;
    const resetPlans = deps.resetPlans ?? act.resetPlans;
    const saveRecording = deps.saveRecording ?? act.saveRecording;
    const saveActiveMatch = deps.saveActiveMatch ?? act.saveActiveMatch;
    const stopDemo = deps.stopDemo ?? act.stopDemo;
    const closeSummary = deps.closeSummary ?? act.closeSummary;
    const endGoalReplay = deps.endGoalReplay ?? act.endGoalReplay;
    const showMode = deps.showMode ?? act.showMode;
    const enterMatch = deps.enterMatch ?? act.enterMatch;
    const updateHome = deps.updateHome ?? act.updateHome;
    const say = deps.say ?? act.say;
    const sync = deps.sync ?? act.sync;
    const draw = deps.draw ?? act.draw;
    const WIN_SECONDS = GOAL_CALL_SECONDS + .6;
    const currentReplay = () => getActivePlayback() || getTheater();
    const anonName = (i, leftCount = null) => {
      if (leftCount == null) {
        const th = currentReplay();
        if (th?.layout) leftCount = th.seat ? th.layout.counts[1] : th.layout.counts[0];
        else {
          const rules = getFieldView()?.rules;
          leftCount = rules ? ububallMatch.rosterLayout(rules).counts[0] : 3;
        }
      }
      return anonymousName(ububallReplay, i, leftCount);
    };
    const formatClock = ticks => replayClock(ticks, P.DT);
    const yieldTask = () => new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      channel.port2.postMessage(0);
    });

    let videoLogoImage = null;
    let videoCancelled = false, exportingVideo = false, cancelVideo = null;
    let exportKind = 'video';
    let cardImage = null;

    const isExporting = () => exportingVideo || Boolean(getTheater()?.exporting);
    function cancelExport() {
      videoCancelled = true;
      cancelVideo?.();
    }

    function videoLogo() {
      if (!Image) return Promise.resolve();
      videoLogoImage ||= Object.assign(new Image(), { src: 'assets/ububall-logo-com.svg' });
      return videoLogoImage.decode?.().catch(() => {}) ?? Promise.resolve();
    }

    async function ensureDisplayFont() {
      const fonts = document?.fonts;
      if (!fonts) return;
      try {
        await fonts.load?.(`700 38px 'Uburoom Sans'`, '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ·');
        if (fonts.ready) await fonts.ready;
      } catch {}
    }

    function videoField(rink, { width, height }) {
      const k = width / VIDEO.width, f = rink.frame;
      if (standardFrame(f)) {
        return { x: VIDEO.field.x * k, y: VIDEO.field.y * k, width: VIDEO.field.width * k, height: VIDEO.field.height * k };
      }
      const top = VIDEO.bug * k;
      const scale = Math.min(width / f.w, (height - top) / f.h);
      return { x: (width - f.w * scale) / 2, y: top + (height - top - f.h * scale) / 2, width: f.w * scale, height: f.h * scale };
    }

    function replayEntry(u, i, anon = false, leftCount = 3) {
      const model = ubu && u.dna ? (u.edition ? root.ubuEditions.decorate(ubu.decode(ubu.fromCode(u.dna)), u.edition) : ubu.decode(ubu.fromCode(u.dna))) : {
        parts: { fullName: `Ubu ${i + 1}` },
        attributes: {},
        stats: typeof normalStats === 'function' ? normalStats() : {}
      };
      if (anon) model.parts = { ...model.parts, fullName: anonName(i, leftCount) };
      const base = u.super === null || u.super === undefined ? null : P.SUPERS[u.super];
      const equippedSuper = base ? { ...base, ...(P.superMastery ? P.superMastery(model.supers, u.super) : {}) } : null;
      return { key: `replay-${i}`, label: 'Replay ubu', model, dna: u.dna, equippedSuper };
    }

    // `exporting` makes an isolated session: its own bodies, effects, clock, audio and canvases, never the live
    // rink's. Video exports and every recordedRink run on one.
    function createReplaySession(replay, { file = null, speed = 1, paused = false, anonymous = false, exporting = false, clock = null, audio = null, field = null } = {}) {
      const fieldView = getFieldView();
      const physics = ububallMatch.physics(P, replay.rules);
      const layout = ububallMatch.rosterLayout(replay.rules);
      const seat = replay.seat ?? 0, anon = Boolean(anonymous || replay.anonymous);
      const viewLeft = seat ? layout.counts[1] : layout.counts[0];
      const names = anon ? [...ububallReplay.ANONYMOUS] : (seat ? [...replay.names].reverse() : [...replay.names]);
      const orderedUbus = Array.isArray(replay.ubus) ? onlineOrder(replay.ubus, seat, layout) : [];
      const liveEntries = fieldView?.entries ?? null;
      const reuseLive = Array.isArray(liveEntries) && liveEntries.length === orderedUbus.length && orderedUbus.every((u, i) => {
        const entry = liveEntries[i], art = entry?.model?.edition;
        return entry?.dna === u.dna && (entry?.equippedSuper?.id ?? null) === (u.super ?? null) &&
          JSON.stringify(art && root.ubuEditions.appearance(art)) === JSON.stringify(u.edition);
      });
      const entries = reuseLive ? liveEntries.map((entry, i) => {
        const base = entry.key ? entry : { ...entry, key: `replay-${i}`, label: 'Replay ubu' };
        if (!anon) return base;
        return { ...base, model: { ...base.model, parts: { ...base.model.parts, fullName: anonName(i, viewLeft) } } };
      }) : orderedUbus.map((u, i) => replayEntry(u, i, anon, viewLeft));
      const canCanvas = exporting && document && typeof document.createElement === 'function';
      const offscreen = canCanvas ? document.createElement('canvas') : null;
      const offscreenBadges = canCanvas ? document.createElement('canvas') : null;
      const initBodies = () => ububallMatch.kickoff(physics, replay.rules);
      return {
        replay,
        rules: replay.rules,
        layout,
        physics,
        rink: physics.rink,
        file,
        seat,
        ...ububallReplay.timeline(replay),
        speed,
        paused,
        steps: 0,
        holdUntil: 0,
        index: 0,
        tick: 0,
        called: false,
        crowned: false,
        exporting: Boolean(exporting),
        anonymous: anon,
        names,
        entries,
        bodies: exporting ? initBodies() : (fieldView?.bodies ?? initBodies()),
        sim: null,
        fouls: ububallMatch.newFouls(),
        viewFouls: ububallMatch.newFouls(),
        scores: [0, 0],
        turn: replay.turns?.[0]?.turn ?? 1,
        plans: Array.from({ length: viewLeft }, (_, i) => idlePlan(i)),
        guide: null,
        portrait: false,
        clock,
        audio,
        field,
        canvas: offscreen,
        ctx: null,
        badgeCanvas: offscreenBadges,
        badgeCtx: offscreenBadges ? offscreenBadges.getContext('2d') : null,
        fx: exporting ? createEffectsState(entries, materialStyles || {}) : null
      };
    }

    function withPlaybackContext(th, fn) {
      if (!th || getActivePlayback() === th) return fn();
      const previousPlayback = getActivePlayback(), previousView = getFieldView(), previousEffects = getFieldEffects();
      setActivePlayback(th);
      if (th.exporting) {
        setFieldView(th);
        setFieldEffects(th.fx);
      }
      try {
        return fn();
      } finally {
        setActivePlayback(previousPlayback);
        setFieldView(previousView);
        setFieldEffects(previousEffects);
      }
    }

    // One frame of an isolated session, on its own clock.
    function advanceIsolated(session, dt, clock) {
      session.clock = clock;
      withPlaybackContext(session, () => {
        updatePopups(dt, session.fx.popups);
        updateEffects(dt, session.fx);
        advanceReplay(dt, session);
      });
    }

    function disposeIsolated(session) {
      if (!session) return;
      withPlaybackContext(session, stopFanfare);
      session.fx?.sizzle?.stop?.();
      if (session.fx) session.fx.sizzle = null;
      releaseViewGpu?.(session);
      for (const layer of [session.canvas, session.badgeCanvas, session.scorebug?.layer]) {
        if (layer) layer.width = layer.height = 0;
      }
    }

    function updateReplayFouls(th) {
      th.viewFouls = viewFouls(th.fouls, th.seat, th.layout);
      if (!th.exporting) setFouls(th.viewFouls);
    }

    function loadReplayTurn(k, fx, th = currentReplay()) {
      return withPlaybackContext(th, () => {
        const t = th.replay.turns[k];
        const P = th.physics;
        const replayFx = getReplayFx();
        const layout = th.layout || ububallMatch.rosterLayout(th.rules);
        const viewLeft = th.seat ? layout.counts[1] : layout.counts[0];
        th.index = k; th.tick = 0; th.called = th.crowned = false; th.sim = ububallReplay.restore(t.bodies, P);
        th.fouls = { ...ububallMatch.newFouls(), ...structuredClone(t.fouls) };
        th.scores = th.seat ? [...t.scores].reverse() : [...t.scores];
        th.turn = t.turn;
        const led = th.guide;
        th.guide = makeGuide(th.sim, t.plans, th.seat, th.turn, th.scores);
        if (th.trails) {
          // A moment's trails run on from the turns that led up to it.
          if (led && k > th.trails.first) th.guide.paths = led.paths;
          th.guide.ballTrail = th.trails.ball;
          th.guide.ubuTrails = th.trails.ubus;
        }
        // The home cards show the moves this turn was played with.
        th.plans = th.guide.moves.slice(0, viewLeft);
        if (!th.exporting) {
          onLoadReplayTurnState?.({ scores: th.scores, turn: th.turn, plans: th.plans, guide: th.guide });
        }
        replayFx.seedTouch?.(th.sim);
        // A seek rebuilds the face without replaying launch audio or particles.
        const onSuper = fx ? replayFx.super : (key, stage, body) => {
          if (stage === 'activate') replayFx.super?.(key, stage, body);
        };
        presGlobal.startPresentedTurn(P, th.sim, t.plans, onSuper, fx ? replayFx.launch : null);
        updateReplayFouls(th);
      });
    }

    function stepReplay(fx, th = currentReplay()) {
      return withPlaybackContext(th, () => {
        const P = th.physics;
        const sim = th.sim, replayFx = getReplayFx();
        if (fx) P.step(sim, P.DT, replayFx.hit, replayFx.wall, replayFx.shock, replayFx.super);
        else P.step(sim, P.DT, replayFx.trackTouch);
        ububallMatch.lapseFouls(P, sim, th.fouls);
        th.tick++;
        if (fx) replayEvents(th.replay.turns[th.index], th.tick, sim);
        traceGuide(sim, th.guide);
      });
    }

    function updateReplayBar() {
      const th = getTheater();
      th?.viewer?.update(th.starts[th.index] + th.tick);
    }

    const turnAt = (at, th) => Math.max(0, th.starts.findLastIndex(start => start <= at));
    // Where everyone was at `at`, from the positions sampled when the recording was read (`trails`). No turn is played to get there,
    // so the rink keeps up with a film being pulled through. A seek follows once it stops.
    function glimpse(at, trails, th = currentReplay()) {
      return withPlaybackContext(th, () => {
        const k = turnAt(at, th), { samples, startTick } = trails[k], stride = 2 * (th.layout.ball + 1);
        if (th.glimpsed !== k || th.index !== k || th.tick) { stopFanfare(); clearEffects(); loadReplayTurn(k, false, th); th.glimpsed = k; }
        const from = Math.max(0, Math.min(samples.length - stride, Math.round((at - startTick) / 8) * stride));
        th.sim.forEach((body, i) => { if (2 * i < stride) Object.assign(body, { x: samples[from + 2 * i], y: samples[from + 2 * i + 1], vx: 0, vy: 0 }); });
        syncReplay(th);
        if (!th.exporting) { syncShownScores?.(getScores()); sync(); }
        draw();
      });
    }

    function seekReplay(at, th = currentReplay(), turnIndex = null) {
      return withPlaybackContext(th, () => {
        const turns = th.replay.turns;
        at = Math.max(0, Math.min(th.total, Math.round(at)));
        const k = turnIndex ?? turnAt(at, th);
        const target = Math.min(at - th.starts[k], turns[k].ticks), span = Math.min(target, Math.round(SEEK_EFFECTS / P.DT));
        stopFanfare(); clearEffects();
        loadReplayTurn(k, false, th);
        syncReplay(th);
        while (th.tick < target - span) stepReplay(false, th);
        th.holdUntil = 0; th.steps = 0;
        syncReplay(th);
        // The last moment before `at` plays with its effects, silently, so the field shows its motion trails,
        // contact effects and spin as they were then.
        if (span) {
          const prevAudio = getVideoAudio(), prevClock = getVideoClock(), dt = 1 / 60;
          setVideoAudio(silentAudio);
          let curClock = clockNow() - span * P.DT * 1000;
          setVideoClock(curClock);
          try {
            while (th.tick < target) {
              for (let n = 0; n < dt / P.DT && th.tick < target; n++) { stepReplay(true, th); syncReplay(th); recordTrails(); }
              updateReplayFouls(th); emitSkaterEffects(dt);
              curClock += dt * 1000;
              setVideoClock(curClock);
              const fx = getFieldEffects();
              updatePopups(dt, fx.popups); updateEffects(dt);
            }
          } finally { setVideoAudio(prevAudio); setVideoClock(prevClock); }
        }
        // A hit-stop met on the way (or left from play, on another clock) does not hold the new moment.
        if (th.fx) th.fx.hitStopUntil = 0;
        else setHitStopUntil(0);
        updateReplayFouls(th);
        if (!th.exporting) {
          // A seek can land on the exact final goal without going through endReplayTurn.
          const last = turns[k];
          if (k === turns.length - 1 && th.tick === last.ticks && last.goal) {
            th.scores[last.goal.team ^ th.seat]++;
            th.called = true;
          }
          syncShownScores?.(getScores());
          sync(); updateReplayBar();
        }
        draw();
      });
    }

    // At a turn's end its goal is called and held a moment; at the replay's end it pauses. False stops this frame's steps.
    function endReplayTurn(argTh) {
      const th = argTh || currentReplay();
      if (th && getActivePlayback() !== th && (th !== getTheater() || th.exporting)) {
        return withPlaybackContext(th, () => endReplayTurn(th));
      }
      const fieldView = getFieldView(), fieldEffects = getFieldEffects();
      const t = th.replay.turns[th.index];
      if (t.goal && !th.called) {
        th.called = true; th.steps = 0; th.holdUntil = clockNow() + 2500;
        const team = th.seat ? 1 - t.goal.team : t.goal.team;
        const scorer = t.goal.scorer === null ? null : fieldView.bodies[viewIndex(t.goal.scorer, th.seat, th.layout)];
        th.scores[team]++;
        if (!th.exporting) sync();
        const assist = t.goal.assist == null ? null : fieldView.bodies[viewIndex(t.goal.assist, th.seat, th.layout)];
        celebrate(team, ububallMatch.ballOf(fieldView.bodies), t.goal.label, scorer, assist);
        if (typeof loopFanfare === 'function' && scorer?.voice) loopFanfare(scorer.voice);
        if (typeof lightNet === 'function' && (t.goal.fireball || (typeof ballOnFire === 'function' && ballOnFire()))) lightNet(team);
        if (!th.exporting && assist && typeof popup === 'function') popup(assist, 'Assist');
        if (!th.exporting) goalTab(team, t.goal.label, scorer?.name || null);
        return false;
      }
      if (th.loop && th.index === th.loop.last) {
        seekReplay(th.loop.start, th, th.loop.first);
        return false;
      }
      // The match's winning goal: once its call clears, the winner is called before the replay goes on.
      if (th.index === th.replay.turns.length - 1 && th.replay.final?.winner != null && !th.crowned) {
        th.crowned = true; th.steps = 0; th.holdUntil = clockNow() + WIN_SECONDS * 1000;
        const winner = th.replay.final.winner;
        const team = th.seat ? 1 - winner : winner;
        const name = (th.names || [$('home-label').textContent, $('opponent-label').textContent])[team];
        // A comeback from 3 or more down, or a shutout, as at full time.
        const deficit = Math.max(...th.replay.turns.map(r => r.scores[1 - winner] - r.scores[winner]));
        celebrate(team, ububallMatch.ballOf(fieldView.bodies), name === 'You' ? 'YOU WIN!' : `${name.toUpperCase().slice(0, 16)} WINS!`);
        if (fieldEffects.goalCall) {
          fieldEffects.goalCall.name = [`${th.scores[0]}–${th.scores[1]}`, deficit >= 3 && 'Comeback from 3 down!', !th.scores[1 - team] && 'Shutout!'].filter(Boolean).join(' · ');
        }
        return false;
      }
      if (th.index + 1 >= th.replay.turns.length) {
        stopFanfare();
        if (typeof quench === 'function') quench();
        th.paused = true; th.steps = 0;
        return false;
      }
      if (th.outgoingForWipe) {
        if (th.outgoingContinuation) {
          const nextTurn = th.outgoingContinuation;
          th.outgoingContinuation = null;
          // Append the real next turn of the match onto a shallow copy so the right side stays in live motion.
          const nextIdx = th.replay.turns.length;
          th.replay = { ...th.replay, turns: [...th.replay.turns, nextTurn] };
          const before = trailPositions();
          loadReplayTurn(nextIdx, true, th); syncReplay(th);
          clearDiscontinuousTrails(before);
          return true;
        }
        th.paused = true; th.steps = 0;
        return false;
      }
      if (t.goal) { stopFanfare(); clearEffects(); }
      const nextIndex = th.index + 1;
      const cut = th.exporting && th.highlightCuts?.get(nextIndex);
      if (cut) {
        th.pendingCut = { cut, nextIndex };
        th.steps = 0;
        return false;
      }
      const before = trailPositions();
      loadReplayTurn(nextIndex, true, th); syncReplay(th);
      clearDiscontinuousTrails(before);
      if (!th.exporting) sync();
      return true;
    }

    // A slanted front of dots that swell until they close up, as a clip over a video frame. `p` runs 0 to 1.
    function dotFront(width, height, p) {
      const k = width / 1920, step = 34 * k, reach = 620 * k, front = p * (width + reach + height * .3), hole = new Path2D();
      if (p >= 1) { hole.rect(0, 0, width, height); return hole; }
      for (let row = 0, y = 0; y <= height + step; row++, y += step) {
        for (let x = row % 2 ? step : 0; x <= width + step; x += 2 * step) {
          const r = step * 1.05 * Math.min(1, (front - x - y * .3) / reach);
          if (r > 0) { hole.moveTo(x + r, y); hole.arc(x, y, r, 0, Math.PI * 2); }
        }
      }
      return hole;
    }
    function paintCutCard(width, height) {
      const card = Object.assign(document.createElement('canvas'), { width, height }), g = card.getContext('2d'), k = width / 1920;
      root.ububallMould.backdrop(g, width, height, 2 * k, getThemeColors().background);
      const logo = videoLogoImage?.naturalWidth ? videoLogoImage : rinkLogo;
      if (logo?.naturalWidth) {
        const w = 820 * k, h = w * logo.naturalHeight / logo.naturalWidth;
        g.drawImage(logo, (width - w) / 2, (height - h) / 2, w, h);
      }
      return card;
    }
    // Between two highlights: dots close over the outgoing play into the logo's card, and a second front opens the
    // next play behind it. Both games keep moving underneath.
    function composeWipeFrame(g, prevSession, nextSession, p, card, directGpuVideo, prev2d, next2d) {
      const { width, height } = card;
      const play = (session, flat) => {
        if (!directGpuVideo) composeFrame(flat.ctx, session);
        g.drawImage(directGpuVideo ? session.canvas : flat.canvas, 0, 0, width, height);
      };
      const reveal = (at, paint) => {
        if (at <= 0) return;
        g.save(); g.clip(dotFront(width, height, at)); paint(); g.restore();
      };
      g.setTransform(1, 0, 0, 1, 0, 0);
      play(prevSession, prev2d);
      reveal(p / .58, () => g.drawImage(card, 0, 0));
      reveal((p - .42) / .58, () => play(nextSession, next2d));
    }

    function advanceReplay(delta, th = currentReplay()) {
      delta = Math.min(1 / 15, Math.max(0, delta));
      return withPlaybackContext(th, () => {
        if (!th.paused && clockNow() >= th.holdUntil && clockNow() >= replayHitStop(th)) {
          runPlaybackTicks(th, delta, th.speed, 240, () => replayHitStop(th), () => {
            // A stop inside a turn, or at its end once any goal there has been called and celebrated.
            if (th.stopAt != null && th.starts[th.index] + th.tick >= th.stopAt &&
              (th.called || !th.replay.turns[th.index].goal || th.tick < th.replay.turns[th.index].ticks)) {
              th.paused = true;
              return 'reset';
            }
            if (th.loop && th.index === th.loop.last && th.tick < th.replay.turns[th.index].ticks &&
              th.starts[th.index] + th.tick >= th.loop.end) {
              seekReplay(th.loop.start, th, th.loop.first);
              return 'stop';
            }
            if (th.tick >= th.replay.turns[th.index].ticks) return endReplayTurn(th) ? 'continue' : 'stop';
            stepReplay(true, th); syncReplay(th); recordTrails();
          });
          updateReplayFouls(th);
          emitSkaterEffects(delta * th.speed);
        }
        if (!th.exporting) updateReplayBar();
        else if (th.videoFrame) ensureScorebug(th);
        draw();
      });
    }

    // `back` is the way out: what it is called, and `go`.
    function watchReplay(replay, file, { back = null } = {}) {
      saveRecording(); stopDemo(); closeSummary(); endGoalReplay(); stopFanfare(); gameAudio()?.stop?.();
      bumpCpuGeneration(); videoLogo();
      const fieldView = getFieldView();
      const layout = ububallMatch.rosterLayout(replay.rules);
      const seat = replay.seat, names = seat ? [...replay.names].reverse() : replay.names;
      const viewLeft = seat ? layout.counts[1] : layout.counts[0];
      fieldView.rules = replay.rules;
      fieldView.mode = ububallMatch.builtInId(replay.rules);
      window?.ubuAudio?.setFieldBounds?.(ububallMatch?.physics?.(P, replay.rules)?.rink);
      document.body.classList.toggle('classic-match', classicMode());
      showMode(fieldView.rules);
      fieldView.entries = onlineOrder(replay.ubus, seat, layout).map((u, i) => replayEntry(u, i, Boolean(replay.anonymous), viewLeft));
      const equalStats = replay.rules?.settings?.stats?.mode === 'equal';
      const nextStats = fieldView.entries.map(entry => equalStats ? normalStats() : { ...entry.model.stats });
      $('home-label').textContent = names[0];
      $('opponent-label').textContent = names[1];
      const heading = name => name === 'You' ? 'Your team' : name === 'CPU' ? 'CPU team' : `${name}'s team`;
      $('home-heading').textContent = heading(names[0]);
      $('opponent-heading').textContent = heading(names[1]);
      fieldView.bodies = kickoff(true);
      const session = createReplaySession(replay, { file, speed: Number($('replay-speed').value), anonymous: Boolean(replay.anonymous) });
      session.bodies = fieldView.bodies;
      session.back = back || { name: 'Exit replay', go: act.leaveReplay };
      $('replay-exit').ariaLabel = $('replay-exit').dataset.tip = session.back.name;
      setTheater(session);
      onWatchReplayLoaded?.({ stats: nextStats });
      buildTeam();
      say(`Replay · ${names[0]} vs ${names[1]} · ${new Date(replay.recorded).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`);
      enterMatch('replay');
      session.viewer = act.openViewer?.(session);
      seekReplay(0, session);
    }

    function clearReplayViewer(toMatch = true) {
      if (!getTheater()) return false;
      if ($('replay-rules-dialog')?.open) $('replay-rules-dialog').close();
      setTheater(null);
      if (toMatch && getShot() === 'replay') {
        setShot('match');
      }
      stopFanfare(); gameAudio()?.stop?.(); clearEffects();
      return true;
    }

    function endReplay() {
      if (!clearReplayViewer(false)) return;
      showTeamLabels();
      onEndReplayState?.();
      updateHome?.();
    }

    function paintField(v, x, y, width, height, th = currentReplay()) {
      const fieldView = getFieldView(), skaters = getSkaters(), themeColors = getThemeColors();
      const frame = th.rink.frame, scale = width / frame.w;
      const fieldCanvas = th.canvas || fieldView.canvas, fieldBadges = th.badgeCanvas || fieldView.badgeCanvas, view = th.bodies || fieldView.bodies;
      if (fieldCanvas?._webglComposite) {
        v.drawImage(fieldCanvas, x, y, width, height);
        return;
      }
      const src2d = th?._active2dCanvas || (!th || !th.canvas ? fieldView?._active2dCanvas : null) || fieldCanvas;
      v.drawImage(src2d, x, y, width, height);
      const skaterCount = th?.layout?.skaters ?? ububallMatch.skaterEndOf(view);
      const viewLeft = th?.layout ? (th.seat ? th.layout.counts[1] : th.layout.counts[0]) : 3;
      view.slice(0, skaterCount).forEach((b, i) => {
        const entry = th?.entries?.[i], liveEntry = fieldView.entries?.[i];
        const sprite = pres?.impactArt?.(th || fieldView, th?.fx || getFieldEffects(), i)
          || ((!th || !entry || (liveEntry?.dna === entry.dna && root.ubuEditions.spriteKey(liveEntry?.model) === root.ubuEditions.spriteKey(entry.model))) ? skaters?.[i]?.firstChild : null)
          || (entry ? pres?.entrySprite?.(entry) : null);
        const size = 2 * b.radius * scale;
        v.save();
        v.globalAlpha = b.carded ? .3 : b.superActive === 'ghost' ? .45 : 1;
        if ((b.stunned || b.stunnedNext) && !b.carded) v.filter = 'grayscale(0.8) brightness(0.7)';
        v.translate(x + (b.x - frame.x) * scale, y + (b.y - frame.y) * scale); v.rotate(b.rotation);
        const readyCanvas = HTMLCanvasElement && sprite instanceof HTMLCanvasElement && sprite.width > 0;
        const readyImage = HTMLImageElement && sprite instanceof HTMLImageElement && sprite.complete && sprite.naturalWidth > 0;
        if (readyCanvas || readyImage) {
          v.drawImage(sprite, -size / 2, -size / 2, size, size);
        } else {
          v.beginPath();
          v.arc(0, 0, size / 2, 0, Math.PI * 2);
          v.fillStyle = i < viewLeft ? (themeColors?.home || '#00e5ff') : (themeColors?.away || '#ff4d6d');
          v.fill();
        }
        v.restore();
      });
      if (fieldBadges && (!fieldBadges.width || fieldBadges.width > 0)) v.drawImage(fieldBadges, x, y, width, height);
    }

    function progressLabels(session) {
      if (!ububallMatch.victoryActive(session.rules)) return [];
      const t = session.replay.turns[session.index];
      if (!t?.progress) return [];
      const done = session.tick >= t.ticks, final = done && session.index === session.replay.turns.length - 1 ? session.replay.final : null;
      const overtime = done ? ububallReplay.endOfTurn(session.rules, t).outcome.overtime : t.progress.overtime;
      return ububallMatch.victoryLabels(session.rules, session.scores, t.progress.clock + session.tick,
        t.turn - (done ? 0 : 1), overtime, final);
    }
    function ensureScorebug(session) {
      const themeColors = getThemeColors();
      const width = session.videoSpec?.width || VIDEO.width;
      const k = width / 1920;
      const { names, scores: frameScores, turn: frameTurn, scorebug } = session;
      const progress = progressLabels(session).join(' · ');
      const key = `${width}|${names}|${frameScores}|${frameTurn}|${progress}`;
      if (scorebug?.key !== key) {
        const { home, away, text, surface } = themeColors, cx = 960;
        const bodyFont = getComputedStyle(document.body)?.fontFamily || 'sans-serif';
        const font = scorebug?.font || `'Uburoom Sans', ${bodyFont}`;
        const layer = scorebug?.layer || Object.assign(document.createElement('canvas'), { width, height: Math.ceil(VIDEO.bug * k) }), b = layer.getContext('2d');
        b.setTransform(k, 0, 0, k, 0, 0); b.clearRect(0, 0, 1920, VIDEO.bug);
        const mould = root.ububallMould;
        mould.slab(b, mould.box(cx - 566, 5, 1132, 62), { color: '#222630', u: .7, r: 14, depth: 8 });
        const logo = videoLogoImage?.naturalWidth ? videoLogoImage : rinkLogo, logoHeight = logo?.naturalWidth ? 170 * logo.naturalHeight / logo.naturalWidth : 0;
        if (logoHeight) b.drawImage(logo, cx - 548, 38 - logoHeight / 2, 170, logoHeight);
        mould.scoreboard(b, { x: cx - 360, y: 9, w: 720, h: 52, u: .8, names: names.map(name => name.slice(0, 16)), scores: frameScores, colors: [home, away] });
        b.textBaseline = 'middle'; b.fillStyle = text; b.textAlign = 'center'; b.font = `700 23px ${font}`;
        b.fillText(progress || `T${frameTurn}  REPLAY`, cx + 462, 37, 190);
        session.scorebug = { key, font, layer, rev: (scorebug?.rev || 0) + 1 };
      }
      if (session.videoFrame) {
        session.videoFrame.scorebugLayer = session.scorebug.layer;
        session.videoFrame.scorebugRev = session.scorebug.rev;
      }
      return session.scorebug;
    }

    function composeFrame(v, session) {
      const themeColors = getThemeColors();
      const width = session.videoSpec?.width || VIDEO.width, height = session.videoSpec?.height || VIDEO.height;
      const f = session.videoField;
      const scorebug = ensureScorebug(session);
      v.setTransform(1, 0, 0, 1, 0, 0);
      v.fillStyle = themeColors.background; v.fillRect(0, 0, width, height);
      paintField(v, f.x, f.y, f.width, f.height, session);
      v.drawImage(scorebug.layer, 0, 0);
    }

    // The way back to the game, on a panel of its own: `x`, `y`, `w` and `h` in the replay card's units.
    function drawInvitation(g, x, y, w, h) {
      const mould = root.ububallMould, k = h / 278;
      mould.slab(g, [[x, y + 10 * k], [x + w, y], [x + w, y + h], [x, y + h]], { color: '#ff9954', u: 1.7 * k, r: 28 * k, depth: 20 * k });
      const plate = w * .54, inner = x + 26 * k;
      mould.slab(g, [[inner, y + 36 * k], [inner + plate, y + 31 * k], [inner + plate - 16 * k, y + 250 * k], [inner, y + 250 * k]], { color: '#222630', u: 1.2 * k, r: 22 * k, depth: 14 * k });
      const logo = videoLogoImage, wide = plate * .83, tall = logo?.naturalWidth ? wide * logo.naturalHeight / logo.naturalWidth : 0;
      if (tall) g.drawImage(logo, inner + plate / 2 - 8 * k - wide / 2, y + 143 * k - tall / 2, wide, tall);
      const cx = (inner + plate + x + w) / 2, room = x + w - inner - plate - 24 * k;
      mould.lettering(g, CARD.cta[0], cx - 4 * k, y + 72 * k, 68 * k, { width: room, tilt: -3 });
      mould.lettering(g, CARD.cta[1], cx + 4 * k, y + 136 * k, 68 * k, { width: room, tilt: -3 });
      g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = '#2b1608'; g.font = `800 ${25 * k}px 'Uburoom Sans', sans-serif`;
      g.fillText(CARD.tagline, cx - 2 * k, y + 196 * k, room);
    }

    // The video's last seconds: the score, then where to play.
    function paintEndCard(session, width, height) {
      const card = Object.assign(document.createElement('canvas'), { width, height }), g = card.getContext('2d'), mould = root.ububallMould;
      const { home, away, background } = getThemeColors(), { final, turns } = session.replay;
      g.scale(width / 1920, width / 1920);
      mould.backdrop(g, 1920, 1080, 2, background);
      const over = final?.winner != null && session.index === turns.length - 1;
      mould.lettering(g, over ? 'Final score' : `Turn ${session.turn}`, 960, 128, 92, { tilt: -3 });
      mould.slab(g, mould.box(230, 222, 1460, 236), { color: '#222630', u: 2.2, r: 46, depth: 32 });
      mould.scoreboard(g, { x: 254, y: 244, w: 1412, h: 176, u: 2.2, names: session.names.map(name => name.slice(0, 16)), scores: session.scores, colors: [home, away] });
      drawInvitation(g, 230, 540, 1460, 430);
      return card;
    }
    function composeEndFrame(g, last, card, p) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(last, 0, 0);
      g.save(); g.clip(dotFront(card.width, card.height, p)); g.drawImage(card, 0, 0); g.restore();
    }

    // `until` wraps each wait so a cancelled export stops waiting; `onProgress` gets 0..1.
    async function encodeAudio(buffer, length, { until = p => p, onProgress = null } = {}) {
      if (!buffer || !AudioEncoder) return null;
      const mp4 = getMp4();
      const rate = buffer.sampleRate;
      for (const [codec, bitrate, frame] of [['mp4a.40.2', 160000, 1024], ['opus', 128000, 960]]) {
        const config = { codec, bitrate, sampleRate: rate, numberOfChannels: 2 };
        if (!(await until(AudioEncoder.isConfigSupported(config).catch(() => ({})))).supported) continue;
        const samples = [];
        let description = null, failure = null, encoded = 0;
        const encoder = new AudioEncoder({
          error: error => { failure = error; },
          output: (chunk, meta) => {
            if (meta?.decoderConfig?.description) description = ownBytes(meta.decoderConfig.description);
            const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
            samples.push({ data, duration: chunk.duration ? Math.round(chunk.duration * rate / 1e6) : frame });
            encoded = Math.max(encoded, (chunk.timestamp + (chunk.duration || 0)) * rate / 1e6);
          }
        });
        try {
          encoder.configure(config);
          const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
          const chunkBuf = new Float32Array(4800 * 2);
          for (let at = 0; at < length && !failure; at += 4800) {
            const n = Math.min(4800, length - at);
            const data = n === 4800 ? chunkBuf : chunkBuf.subarray(0, n * 2);
            data.set(left.subarray(at, at + n)); data.set(right.subarray(at, at + n), n);
            const audio = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(at * 1e6 / rate), data });
            encoder.encode(audio); audio.close();
            if (encoder.encodeQueueSize > 20) {
              await until(new Promise(resolve => {
                encoder.addEventListener('dequeue', resolve, { once: true });
                setTimeout(resolve, 3000);
              }));
              onProgress?.(Math.min(1, encoded / length));
            }
          }
          if (!failure) await until(encoder.flush());
        } finally {
          if (encoder.state !== 'closed') encoder.close();
        }
        if (failure) throw failure;
        const opus = codec === 'opus';
        return {
          codec: opus ? 'opus' : 'mp4a', channels: 2, sampleRate: rate, timescale: rate, bitrate, samples,
          description: opus ? null : description || Uint8Array.of(0x11, 0x90),
          preSkip: opus ? mp4.opusPreSkip(description) : undefined
        };
      }
      return null;
    }

    async function exportVideo(slice) {
      const dialog = $('export-dialog'), status = $('export-status'), progress = $('export-progress'), close = $('export-close');
      videoCancelled = false; exportingVideo = true; progress.value = 0; progress.hidden = false; status.textContent = 'Preparing…';
      let session = null, out = null, encoder = null, blob = null, stopAudio = null;
      let endCard = null, cutCard = null, lastFrame = null, endOut = null;
      let wipe = null, wipeOut = null, wipeCtx = null, prev2d = null, next2d = null;
      // Cancel ends every wait below, including the sound render and encode, which cannot be aborted.
      let abort = null;
      const aborted = new Promise(resolve => { abort = resolve; });
      const until = promise => Promise.race([promise, aborted.then(() => { throw new Error('cancelled'); })]);
      cancelVideo = () => abort();
      try {
        if (!getMp4() && window?.loadMp4Script) await window.loadMp4Script();
        const mp4 = getMp4();
        let config = null, vid = null;
        search: for (const profile of VIDEO_PROFILES) {
          for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
            for (const codec of profile.codecs) {
              for (const bitrateMode of ['constant', 'variable']) {
                if (videoCancelled) break search;
                const option = {
                  codec, width: profile.width, height: profile.height, bitrate: profile.bitrate,
                  bitrateMode, framerate: profile.fps, latencyMode: 'quality', hardwareAcceleration,
                  avc: { format: 'avc' }
                };
                if ((await until(VideoEncoder.isConfigSupported(option).catch(() => ({})))).supported) {
                  config = option; vid = profile; break search;
                }
              }
            }
          }
        }
        if (!videoCancelled && !config) { status.textContent = 'This browser cannot encode MP4 video.'; progress.hidden = true; close.textContent = 'Close'; return; }
        const skaters = getSkaters() || [];
        if (!videoCancelled) await until(Promise.all([videoLogo(), ensureDisplayFont(), ...skaters.map(node => node?.firstChild?.decode?.().catch(() => {}))]));
        if (!videoCancelled) {
          session = createReplaySession(slice.replay, {
            file: slice.file,
            speed: 1,
            paused: false,
            anonymous: Boolean(slice.hidden || slice.replay.anonymous),
            exporting: true,
            clock: 0
          });
          session.videoSpec = vid;
          session.videoField = videoField(session.rink, vid);
          session.field = { width: Math.round(session.videoField.width), height: Math.round(session.videoField.height) };
          if (ensureEntrySprites) await until(ensureEntrySprites(session.entries));
          const cutList = session.replay.highlights?.cuts || [];
          if (cutList.length) session.highlightCuts = new Map(cutList.map(c => [c.at, c]));
          const holdFrames = Math.ceil(VIDEO.hold * vid.fps), endFrames = Math.ceil(VIDEO.end * vid.fps), rate = 48000;
          const wipeFrames = cutList.length * (Math.ceil(VIDEO.cut * vid.fps) + 1);
          const frameBudget = 1 + holdFrames + endFrames + wipeFrames + session.replay.turns.reduce((frames, t) => frames +
            Math.ceil(t.ticks * P.DT * vid.fps) + 1 +
            t.stops.reduce((extra, stop) => extra + Math.ceil(stop.ms * vid.fps / 1000) + 1, 0) +
            (t.goal ? Math.ceil(2.5 * vid.fps) + 1 : 0) +
            (t === session.replay.turns.at(-1) && session.replay.final?.winner != null ? Math.ceil(WIN_SECONDS * vid.fps) + 1 : 0), 0);
          const maxFrames = 5 * 60 * vid.fps;
          if (frameBudget > maxFrames) {
            status.textContent = 'This replay is too long to export as an MP4 (5 minutes maximum). Export a single round or turn instead.';
            progress.hidden = true; close.textContent = 'Close'; return;
          }
          const offline = new OfflineAudioContext(2, Math.ceil(frameBudget / vid.fps * rate), rate);
          const samples = [];
          let v = null;
          let description = null, failure = null, wakeQueue = null;
          const wake = () => { if (wakeQueue) { const fn = wakeQueue; wakeQueue = null; fn(); } };
          cancelVideo = () => { abort(); wake(); };
          encoder = new VideoEncoder({
            error: error => { failure = error; wake(); },
            output: (chunk, meta) => {
              if (meta?.decoderConfig?.description) description = ownBytes(meta.decoderConfig.description);
              const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
              const duration = 90000 / vid.fps;
              const dts = samples.length * duration;
              const pts = Number.isFinite(chunk.timestamp) ? Math.round(chunk.timestamp * 0.09) : dts;
              samples.push({ data, duration, cto: pts - dts, key: chunk.type === 'key' });
            }
          });
          encoder.addEventListener('dequeue', wake);
          encoder.configure(config);
          let exportClockMs = 0;
          const exportAudio = offlineAudio(window.ubuAudio, offline, () => exportClockMs / 1000, session.rink);
          session.audio = exportAudio;
          let waiting = null, videoDone = false;
          const pump = () => {
            if (waiting !== null && (videoDone || exportClockMs / 1000 >= waiting + 1)) {
              waiting = null;
              try { offline.resume()?.catch?.(() => {}); } catch {}
            }
          };
          stopAudio = () => {
            if (session) session.audio = null;
            if (wipe?.prev) wipe.prev.audio = null;
            if (wipe?.next) wipe.next.audio = null;
            videoDone = true;
            pump();
          };
          const audioSeconds = offline.length / rate;
          for (let mark = 0; mark < audioSeconds; mark++) offline.suspend(mark).then(() => {
            waiting = mark;
            if (videoDone && !videoCancelled) progress.value = .9 + .05 * mark / audioSeconds;
            pump();
          }, () => {});
          const rendering = offline.startRendering();
          rendering?.catch?.(() => {});
          gameAudio()?.stop?.();
          // Configure direct WebGL2 composition (background + cropped field + scorebug quad)
          const frame = session.rink.frame, field = session.videoField;
          const fScale = field.width / frame.w;
          const makeVideoFrame = () => ({
            width: vid.width,
            height: vid.height,
            logW: vid.width / fScale,
            logH: vid.height / fScale,
            offX: frame.x - field.x / fScale,
            offY: frame.y - field.y / fScale,
            scorebugLayer: null,
            scorebugRev: 0
          });
          session.videoFrame = makeVideoFrame();
          seekReplay(0, session);
          ensureScorebug(session);
          withPlaybackContext(session, () => draw());
          const directGpuVideo = Boolean(session.canvas?._webglComposite);
          if (!directGpuVideo) {
            // Canvas 2D fallback: restore scaled field buffer and allocate 2D compositor canvas
            session.videoFrame = null;
            withPlaybackContext(session, () => draw());
            out = document.createElement('canvas'); out.width = vid.width; out.height = vid.height;
            v = out.getContext('2d');
          }
          const spawnIncomingSession = (cut, nextIndex, baseSession) => {
            const next = createReplaySession(baseSession.replay, {
              file: baseSession.file,
              speed: 1,
              paused: false,
              anonymous: baseSession.anonymous,
              exporting: true,
              clock: exportClockMs
            });
            next.entries = baseSession.entries;
            next.videoSpec = vid;
            next.videoField = baseSession.videoField;
            next.field = baseSession.field;
            next.highlightCuts = baseSession.highlightCuts;
            next.videoFrame = directGpuVideo ? makeVideoFrame() : null;
            next.audio = null;
            withPlaybackContext(next, () => {
              loadReplayTurn(nextIndex, true, next);
              const targetTick = Math.min(cut?.startTick || 0, next.replay.turns[nextIndex]?.ticks || 0);
              if (targetTick > 0) {
                const prevAudio = getVideoAudio(), prevClock = getVideoClock();
                setVideoAudio(silentAudio);
                try {
                  const trailSpan = Math.min(targetTick, 24);
                  while (next.tick < targetTick - trailSpan) stepReplay(false, next);
                  while (next.tick < targetTick) { stepReplay(true, next); syncReplay(next); recordTrails(); }
                } finally { setVideoAudio(prevAudio); setVideoClock(prevClock); }
              }
              syncReplay(next);
              ensureScorebug(next);
              draw();
            });
            return next;
          };
          const perfNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : 0);
          let lastYield = perfNow(), lastYieldFrame = 0;
          let frames = 0, endFrame = Infinity, cardFrom = Infinity;
          const dt = 1 / vid.fps;
          for (; frames < endFrame && !videoCancelled && !failure; frames++) {
            const f = frames;
            exportClockMs = f * 1000 / vid.fps;
            let frameSource;
            if (f >= cardFrom) {
              if (!endCard) {
                endCard = paintEndCard(session, vid.width, vid.height);
                lastFrame = Object.assign(document.createElement('canvas'), { width: vid.width, height: vid.height });
                withPlaybackContext(session, () => draw()); // the GPU canvas only holds what was just drawn
                lastFrame.getContext('2d').drawImage(directGpuVideo ? session.canvas : out, 0, 0);
                endOut = Object.assign(document.createElement('canvas'), { width: vid.width, height: vid.height });
              }
              composeEndFrame(endOut.getContext('2d'), lastFrame, endCard, (f - cardFrom + 1) / (VIDEO.endWipe * vid.fps));
              frameSource = endOut;
            } else if (!wipe) {
              if (f) {
                advanceIsolated(session, dt, exportClockMs);
              }
              if (session.pendingCut) {
                const { cut, nextIndex } = session.pendingCut;
                session.pendingCut = null;
                if (!wipeOut) {
                  wipeOut = document.createElement('canvas'); wipeOut.width = vid.width; wipeOut.height = vid.height;
                  wipeCtx = wipeOut.getContext('2d');
                  if (!directGpuVideo) {
                    const c1 = document.createElement('canvas'); c1.width = vid.width; c1.height = vid.height;
                    const c2 = document.createElement('canvas'); c2.width = vid.width; c2.height = vid.height;
                    prev2d = { canvas: c1, ctx: c1.getContext('2d') };
                    next2d = { canvas: c2, ctx: c2.getContext('2d') };
                  }
                }
                const nextSession = spawnIncomingSession(cut, nextIndex, session);
                session.outgoingForWipe = true;
                if (!session.replay.turns[session.index]?.goal && cut.outNextTurn) {
                  session.outgoingContinuation = cut.outNextTurn;
                }
                wipe = { prev: session, next: nextSession, t: 0, duration: VIDEO.cut };
              }
            }
            if (wipe) {
              wipe.t += dt;
              const p = Math.min(1, wipe.t / wipe.duration);
              if (p >= 0.45 && wipe.prev.audio) {
                wipe.prev.audio = null;
                wipe.next.audio = exportAudio;
              }
              // Advance BOTH games live for this frame: outgoing on the right, incoming on the left.
              advanceIsolated(wipe.prev, dt, exportClockMs);
              advanceIsolated(wipe.next, dt, exportClockMs);
              composeWipeFrame(wipeCtx, wipe.prev, wipe.next, p, cutCard ||= paintCutCard(vid.width, vid.height), directGpuVideo, prev2d, next2d);
              frameSource = wipeOut;
              if (wipe.t >= wipe.duration) {
                wipe.next.audio = exportAudio;
                disposeIsolated(wipe.prev);
                session = wipe.next;
                wipe = null;
              }
            } else if (!frameSource) {
              if (!directGpuVideo) composeFrame(v, session);
              frameSource = directGpuVideo ? session.canvas : out;
            }
            if (!wipe && session.paused && endFrame === Infinity) { cardFrom = f + holdFrames; endFrame = cardFrom + endFrames; }
            const frame = new VideoFrame(frameSource, { timestamp: Math.round(f * 1e6 / vid.fps), duration: Math.round(1e6 / vid.fps) });
            encoder.encode(frame, { keyFrame: f % (VIDEO.keySeconds * vid.fps) === 0 }); frame.close();
            pump();
            while (encoder.encodeQueueSize > 10 && !videoCancelled && !failure) {
              await new Promise(resolve => {
                wakeQueue = resolve;
                setTimeout(wake, 3000);
              });
            }
            const nowMs = perfNow();
            if (f === 0 || nowMs - lastYield >= 40 || (nowMs === lastYield && f - lastYieldFrame >= 15)) {
              lastYield = nowMs; lastYieldFrame = f;
              progress.value = .9 * f / Math.min(endFrame, frameBudget);
              status.textContent = `Rendering ${formatClock(f / vid.fps / P.DT)}…`;
              await yieldTask();
            }
          }
          if (!videoCancelled && !failure) await until(encoder.flush());
          if (failure) throw failure;
          if (!videoCancelled) {
            stopAudio();
            status.textContent = 'Mixing sound…';
            const mixed = await until(rendering);
            status.textContent = 'Encoding sound…';
            const audio = await encodeAudio(mixed, Math.round(frames / vid.fps * rate), {
              until, onProgress: done => { progress.value = .95 + .05 * done; }
            });
            if (!videoCancelled) {
              blob = new Blob(mp4.write({ width: vid.width, height: vid.height, timescale: 90000, description, samples }, audio), { type: 'video/mp4' });
              if (!audio) status.textContent = 'This browser cannot encode sound, so the video is silent.';
            }
          }
        }
      } catch (error) {
        if (!videoCancelled) status.textContent = `The video could not be made: ${error.message}`;
      } finally {
        cancelVideo = null;
        stopFanfare();
        stopAudio?.();
        if (encoder && encoder.state !== 'closed') encoder.close();
        if (out) { out.width = 0; out.height = 0; }
        if (wipeOut) { wipeOut.width = 0; wipeOut.height = 0; }
        for (const canvas of [endCard, cutCard, lastFrame, endOut]) if (canvas) canvas.width = canvas.height = 0;
        if (prev2d?.canvas) { prev2d.canvas.width = 0; prev2d.canvas.height = 0; }
        if (next2d?.canvas) { next2d.canvas.width = 0; next2d.canvas.height = 0; }
        if (wipe?.prev && wipe.prev !== session) disposeIsolated(wipe.prev);
        if (wipe?.next && wipe.next !== session) disposeIsolated(wipe.next);
        disposeIsolated(session);
        exportingVideo = false;
      }
      close.textContent = 'Close';
      if (videoCancelled) { dialog.close(); return; }
      if (!blob) return;
      progress.value = 1;
      const name = replayFileName(slice.replay.recorded, slice.replay.title) + '.mp4';
      if (root?.ubuPlatform?.isNative && root.ubuPlatform.exportFile) {
        void root.ubuPlatform.exportFile(blob, name).catch(() => {});
      } else {
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
        link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      status.textContent = `${status.textContent.startsWith('This browser') ? status.textContent + ' ' : ''}Saved ${name} (${(blob.size / 1e6).toFixed(1)} MB).`;
    }

    // A recorded match on a canvas of its own: resimulated and drawn by the game's presenter, silently. The newspaper plays
    // its moments, and the wall of replays and the film strip are stills of it.
    const MOMENT_TAIL = .6, CALL_UP = .4;
    function recordedRink(replay) {
      const session = createReplaySession(replay, { exporting: true, paused: true, clock: 0, audio: silentAudio });
      const { frame, left, right, top, bottom, goals } = session.rink, side = Math.max(...goals.map(goal => goal.depth)) + 8, edge = 8;
      const crop = { x: left - side, y: top - edge, w: right - left + 2 * side, h: bottom - top + 2 * edge };
      const canvas = document.createElement('canvas'), g = canvas.getContext('2d'), end = k => session.starts[k] + replay.turns[k].ticks;
      return {
        session, crop, canvas, end,
        ready: Promise.resolve(ensureEntrySprites?.(session.entries)).catch(() => {}),
        // In pixels across. False when it already was.
        size(width) {
          if (session.field && width === canvas.width) return false;
          const k = width / crop.w;
          canvas.width = width; canvas.height = Math.round(crop.h * k);
          session.field = { width: Math.round(frame.w * k), height: Math.round(frame.h * k) };
          return true;
        },
        // `involved`: the ubus a play is about, ringed.
        paint(involved = []) {
          const k = canvas.width / crop.w;
          g.clearRect(0, 0, canvas.width, canvas.height);
          paintField(g, (frame.x - crop.x) * k, (frame.y - crop.y) * k, frame.w * k, frame.h * k, session);
          for (const i of involved) {
            const b = session.bodies[i];
            if (!b || b.carded) continue;
            g.beginPath(); g.arc((b.x - crop.x) * k, (b.y - crop.y) * k, (b.radius + 7) * k, 0, Math.PI * 2);
            g.strokeStyle = '#fff'; g.lineWidth = 3 * k; g.stroke();
          }
        },
        // As a photo of it would be: a goal has just gone in, and its call is up unless it would be in the way.
        pose(turnIndex, tick, goal, call = true) {
          session.holdUntil = 0;
          if (!goal) { seekReplay(tick, session, turnIndex); return; }
          seekReplay(Math.max(session.starts[turnIndex], end(turnIndex) - 3), session, turnIndex);
          session.stopAt = end(turnIndex);
          session.paused = false;
          for (let t = 0; t < CALL_UP; t += 1 / 30) advanceIsolated(session, 1 / 30, session.clock + 1000 / 30);
          session.paused = true;
          if (call) return;
          session.fx.goalCall = null;
          withPlaybackContext(session, () => draw());
        }
      };
    }

    // Plays a recording's moments, one player for all of them. `onChange(playing)` reports each start and stop. `options` can
    // change at any time through set(): `speed`, and `trails` ({ ball, ubus }) in place of the viewer's guides.
    function createMomentPlayer(replay, { onChange = null, ...options } = {}) {
      const rink = recordedRink(replay), { session, crop, canvas } = rink;
      canvas.className = 'moment-rink';
      let moment = null, playing = false, finished = false, raf = 0, last = 0, ready = false, disposed = false;
      const paint = () => rink.paint(moment?.involved);

      function redraw() {
        withPlaybackContext(session, () => draw());
        paint();
      }
      function resize() {
        if (rink.size(Math.round((canvas.clientWidth || 640) * Math.min(2, window.devicePixelRatio || 1))) && ready && moment) redraw();
      }
      function halt() {
        window.cancelAnimationFrame(raf);
        raf = last = 0;
        if (!playing) return;
        playing = false;
        session.paused = true;
        onChange?.(false);
      }
      function step(now) {
        if (!canvas.isConnected || isExporting()) { halt(); return; }
        const dt = last ? Math.min(1 / 15, Math.max(0, (now - last) / 1000)) * (options.speed || 1) : 0;
        last = now;
        advanceIsolated(session, dt, session.clock + dt * 1000);
        paint();
        // Play has stopped, but fireworks already up still burst and fall.
        const { fireworks, particles } = session.fx;
        if (!session.paused || fireworks.length || particles.some(p => p.celebration)) {
          raf = window.requestAnimationFrame(step);
          return;
        }
        finished = true;
        halt();
      }
      // The turns before this one are replayed first when they leave trails.
      function retrace(turnIndex) {
        session.stopAt = null;
        session.holdUntil = 0;
        session.trails = options.trails && { ...options.trails, first: moment.first };
        for (let k = moment.first; session.trails && k < turnIndex; k++) {
          loadReplayTurn(k, false, session);
          while (session.tick < replay.turns[k].ticks) stepReplay(false, session);
        }
      }
      function still() {
        retrace(moment.turnIndex);
        rink.pose(moment.turnIndex, moment.tick, moment.goal);
        paint();
      }
      function play() {
        if (!moment || playing || disposed) return;
        playing = true;
        onChange?.(true);
        if (ready) start();
      }
      function start() {
        if (finished) { retrace(moment.first); seekReplay(moment.start, session, moment.first); }
        finished = false;
        const end = rink.end(moment.turnIndex);
        session.stopAt = moment.goal ? end : Math.min(end, moment.tick + Math.round(MOMENT_TAIL / P.DT));
        session.paused = false;
        raf = window.requestAnimationFrame(step);
      }
      // Waits at the moment itself, or plays up to it from `start` in turn `first`.
      function show(next, run = false) {
        halt();
        moment = next;
        finished = true;
        if (run) play(); else if (ready) still();
      }
      resize();
      const observer = new window.ResizeObserver(resize);
      observer.observe(canvas);
      void rink.ready.then(() => {
        if (disposed) return;
        ready = true;
        if (!moment) return;
        if (playing) start(); else still();
      });
      return {
        canvas, crop, show, play,
        aspect: crop.w / crop.h,
        state: () => ({ playing, finished }),
        set(changes) {
          Object.assign(options, changes);
          if (!changes.trails || !session.trails || !session.guide) return;
          Object.assign(session.trails, changes.trails);
          session.guide.ballTrail = session.trails.ball;
          session.guide.ubuTrails = session.trails.ubus;
          if (!playing) redraw();
        },
        pause: halt,
        toggle: () => playing ? halt() : play(),
        dispose() {
          halt();
          disposed = true;
          observer.disconnect();
          disposeIsolated(session);
        }
      };
    }

    // Stills of a recording, each on a canvas that the next one draws over. `take(k)` is the rink as turn k ends, and `call` is whether
    // a goal's call is in it. `glance(at, trails)` is a quick one of any moment, without its effects.
    function createPhotographer(replay, width) {
      const rink = recordedRink(replay);
      rink.size(width);
      return {
        crop: rink.crop, ready: rink.ready, session: rink.session, size: rink.size,
        take(k, call = true) { rink.pose(k, rink.end(k), Boolean(replay.turns[k].goal), call); rink.paint(); return rink.canvas; },
        glance(at, trails) { glimpse(at, trails, rink.session); rink.paint(); return rink.canvas; },
        dispose: () => disposeIsolated(rink.session)
      };
    }

    // A moment can be exported from the newspaper without leaving the match.
    let momentSource = null;
    function exportRange(range) {
      const th = momentSource || getTheater(), last = th.replay.turns.length - 1;
      return range === 'match' ? [0, last] : range === 'round' ? ububallReplay.roundRange(th.replay, th.index) : [th.index, th.index];
    }

    function exportSlice(range, hidden) {
      const th = momentSource || getTheater(), r = th.replay;
      hidden &&= !r.anonymous;
      const names = hidden ? ububallReplay.ANONYMOUS : th.seat ? [...r.names].reverse() : r.names;
      if (range === 'highlights') {
        const title = `Highlights · ${names[0]} vs ${names[1]}`.slice(0, ububallReplay.MAX_TITLE).trim();
        const replay = ububallReplay.highlightClip(r, { title }) || r;
        return { replay: hidden ? ububallReplay.anonymize(replay, title) : replay, file: null, hidden };
      }
      const [from, to] = exportRange(range), whole = from === 0 && to === r.turns.length - 1;
      const title = whole ? (hidden ? null : r.title) : `${rangeLabel(r, range, from, to)} · ${names[0]} vs ${names[1]}`.slice(0, ububallReplay.MAX_TITLE).trim();
      const replay = whole ? r : ububallReplay.clip(r, from, to, title);
      return { replay: hidden ? ububallReplay.anonymize(replay, title) : replay, file: whole && !hidden ? th.file : null, hidden };
    }

    function openExport(kind, moment = null, reel = false) {
      const th = moment ? { replay: moment, seat: moment.seat, index: 0 } : getTheater();
      if (!th || isExporting()) return;
      if (kind === 'video' && window?.loadMp4Script) void window.loadMp4Script();
      momentSource = moment ? th : null;
      exportKind = kind;
      $('export-title').textContent = kind === 'video' ? 'Export video' : 'Export replay';
      $('export-note').textContent = kind === 'video' ? 'Saves an MP4 video with sound.' : 'Saves a .ububall file to watch in ububall.';
      const highlights = kind === 'video' && ububallReplay.highlightTurns ? ububallReplay.highlightTurns(th.replay) : null;
      for (const button of $('export-options').querySelectorAll('button')) {
        button.hidden = Boolean(moment && button.dataset.range !== (reel ? 'highlights' : 'match'));
        if (button.hidden) continue;
        if (button.dataset.range === 'match') button.querySelector('strong').textContent = moment ? 'Export moment' : 'Export match';
        if (button.dataset.range === 'highlights') {
          const show = Boolean(highlights && highlights.indices.length >= 1 && (reel || highlights.indices.length < th.replay.turns.length));
          button.hidden = !show;
          if (show) {
            const countLabel = highlights.clips === 1
              ? (highlights.goals === 1 ? '1 goal' : '1 clip')
              : (highlights.goals === highlights.clips ? `${highlights.goals} goals` : `${highlights.clips} clips`);
            button.querySelector('small').textContent = `${countLabel} · ${formatClock(Math.round(highlights.seconds / P.DT))}`;
          }
          continue;
        }
        const [from, to] = exportRange(button.dataset.range);
        button.querySelector('small').textContent = `${rangeLabel(th.replay, button.dataset.range, from, to)} · ${formatClock(th.replay.turns.slice(from, to + 1).reduce((n, t) => n + t.ticks, 0))}`;
      }
      $('export-private').closest('label').hidden = th.replay.anonymous;
      try { $('export-private').checked = localStorage.getItem('ububall-export-private') === 'on'; } catch {}
      $('export-options').hidden = false; $('export-progress').hidden = true; $('export-status').textContent = ''; $('export-close').textContent = 'Cancel';
      $('export-dialog').showModal();
    }

    function drawShareCard(hidden) {
      const th = getTheater();
      if (!th) return;
      const fieldView = getFieldView(), themeColors = getThemeColors();
      const out = $('share-card'), g = out.getContext('2d'), { home, away, text, surface, background } = themeColors;
      const anon = Boolean(hidden || th.replay.anonymous), portrait = fieldView.portrait, prevAnon = fieldView.anonymous;
      const names = anon ? ububallReplay.ANONYMOUS : (th.names || [$('home-label').textContent, $('opponent-label').textContent]);
      const cardScores = th.scores || getScores(), cardTurn = th.turn ?? getTurn();
      const font = getComputedStyle(document.body).fontFamily;
      const k = CARD.width / 1000, [cropTop, cropBottom] = CARD.crop, fieldBottom = CARD.field + (cropBottom - cropTop) * k;
      const frame = th.rink.frame, standard = standardFrame(frame);
      const fieldHeight = standard ? 600 * k : fieldBottom - CARD.field;
      const fieldWidth = standard ? CARD.width : fieldHeight * frame.w / frame.h;
      const mould = root.ububallMould;
      mould.backdrop(g, CARD.width, CARD.height, 1.2, background);
      try {
        fieldView.portrait = false; setCardShot(true); fieldView.anonymous = anon; fieldView.field = { width: Math.round(fieldWidth), height: Math.round(fieldHeight) }; draw();
        g.save(); g.beginPath(); g.rect(0, CARD.field, CARD.width, fieldBottom - CARD.field); g.clip();
        paintField(g, (CARD.width - fieldWidth) / 2, CARD.field - (standard ? cropTop * k : 0), fieldWidth, fieldHeight, th);
        g.restore();
      } finally {
        fieldView.field = null; setCardShot(false); fieldView.anonymous = prevAnon; fieldView.portrait = portrait; markLayoutDirty(); draw();
      }
      const progress = progressLabels(th);
      const middle = progress.length ? 236 : 116, cx = CARD.width / 2, turnFont = size => `800 ${size}px 'Uburoom Sans', ${font}`;
      mould.slab(g, mould.box(40, 26, CARD.width - 80, 96), { color: '#222630', u: 1.1, r: 24, depth: 14 });
      mould.scoreboard(g, { x: 52, y: 36, w: CARD.width - 104, h: 70, u: 1.1, middle, names: names.map(name => name.slice(0, 16)), scores: cardScores, colors: [home, away] });
      g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = text;
      const lines = !progress.length ? [`T${cardTurn}`] : progress.length === 1 ? [`T${cardTurn}`, progress[0]] : [`T${cardTurn} · ${progress[0]}`, progress.slice(1).join(' · ')];
      lines.forEach((line, i) => {
        g.font = turnFont(lines.length === 1 ? 34 : i || progress.length > 1 ? 20 : 28);
        g.fillText(line, cx, lines.length === 1 ? 74 : 59 + i * 29, middle - 24);
      });
      drawInvitation(g, 40, fieldBottom + 22, CARD.width - 80, 916 - fieldBottom);
      const name = `${replayFileName(th.replay.recorded, hidden ? null : th.replay.title)}-turn-${cardTurn}.png`;
      cardImage = new Promise((resolve, reject) => out.toBlob(blob => {
        if (blob) resolve(new File([blob], name, { type: 'image/png' }));
        else reject(new Error('Could not create share card image.'));
      }, 'image/png'));
    }

    async function openShare() {
      const th = getTheater();
      if (!th || isExporting()) return;
      const skaters = getSkaters() || [];
      await Promise.all([
        videoLogo(),
        ensureDisplayFont(),
        ensureEntrySprites ? ensureEntrySprites(th.entries) : Promise.resolve(),
        ...skaters.map(node => node?.firstChild?.decode?.().catch(() => {}))
      ]);
      if (getTheater() !== th || isExporting()) return;
      $('share-private').closest('label').hidden = th.replay.anonymous;
      try { $('share-private').checked = localStorage.getItem('ububall-export-private') === 'on'; } catch {}
      drawShareCard($('share-private').checked);
      $('share-dialog').showModal();
    }

    // Play from here: a match from the start of the turn on screen, against the CPU playing the side shown on
    // the left (side 0, which becomes Saffron) or the right (1, Amethyst), or 'hotseat' for two people here.
    // A recording only stores the start of each turn. Resolve the last complete
    // turn in rink order, then hand its next planning position to the usual takeover.
    function continuation(replay) {
      const { rules, turns } = replay, turn = turns.at(-1);
      const [start] = ububallReplay.roundRange(replay, turns.length - 1);
      const skaters = replay.ubus.map((u, i) => {
        const { model } = replayEntry(u, i);
        return { stats: ububallMatch.equalStats(rules) ? {} : model.stats, supers: model.supers,
          superId: u.super, rating: model.rating };
      });
      const result = ububallMatch.resolveTurn(P, {
        version: ububallMatch.VERSION, rules, bodies: ububallReplay.restore(turn.bodies, ububallMatch.physics(P, rules)),
        stats: skaters.map(s => s.stats), scores: turn.scores, fouls: turn.fouls, turn: turn.turn,
        roundTurns: turns.length - 1 - start, ...turn.progress
      }, turn.plans, { effects: false });
      const next = result.state;
      if (next.phase === 'over' || result.replay.ticks !== turn.ticks || result.replay.goal !== (turn.goal?.team ?? null)) return null;
      const bodies = next.phase === 'goal' ? ububallMatch.kickoffBodies(P, rules, skaters, next.bodies) : next.bodies;
      return { bodies: ububallReplay.snapshot(bodies), turn: next.turn, scores: next.scores, fouls: next.fouls,
        roundTurns: next.roundTurns, progress: { clock: next.clock, overtime: next.overtime } };
    }

    // Playing on from a turn, as either side or as both: from the replay on screen, the newspaper or the wall. `onward` picks
    // up a match that was never finished. `begin` puts the replay on the rink first, when it isn't there yet.
    function askTakeOver({ replay = getTheater()?.replay, index = getTheater()?.index, onward = false, begin = null }) {
      let next = null;
      if (onward) try { next = continuation(replay); } catch { /* The last turn it has will do. */ }
      const turn = next || replay.turns[index], names = replay.seat ? [1, 0] : [0, 1];
      $('take-plan').textContent = 'Plans start blank.' + (replay.rules.settings.mechanics?.guard.enabled === false ? '' : ' Set Guard again to keep defending.');
      $('take-title').textContent = next ? 'Keep playing' : 'Play from here';
      $('take-turn').textContent = `Turn ${turn.turn}  ·  ${names.map(side => turn.scores[side]).join('–')}`;
      $('take-choices').querySelectorAll('button').forEach((button, side) => { button.onclick = async () => {
        $('take-dialog').close();
        if (!begin || await begin() !== false) playFromHere(side === 2 ? 'hotseat' : side, index, next);
      }; });
      $('take-dialog').showModal();
      root.ububallPanels.furnish($('take-dialog'), 1);
    }

    function playFromHere(side = 0, index = null, next = null) {
      const hotseat = side === 'hotseat';
      if (hotseat) side = 0;
      const th = getTheater();
      if (!th || isExporting()) return;
      // Hot-seat keeps the replay's player names where they are people's, else the sides' colours.
      const shownNames = th.seat ? [...th.replay.names].reverse() : th.replay.names;
      const hotseatNames = !th.replay.anonymous && shownNames.every(n => n && !/^(you|cpu)$/i.test(n)) ? shownNames.map(n => n.slice(0, 20)) : ['Saffron', 'Amethyst'];
      const fieldView = getFieldView();
      const layout = th.layout || ububallMatch.rosterLayout(th.replay.rules);
      const viewLeft = th.seat ? layout.counts[1] : layout.counts[0];
      index ??= th.index;
      const t = next || th.replay.turns[index], [roundStart] = ububallReplay.roundRange(th.replay, index), entries = fieldView.entries;
      const physics = ububallMatch.physics(P, th.replay.rules);
      const field = stripPresentation(transformSimSeat(ububallReplay.restore(t.bodies, physics), th.seat, pbGlobal.seatMirror(physics), layout));
      field.forEach((b, i) => {
        delete b.meterTick;
        if (i < layout.skaters) {
          b.personality = entries[i]?.model?.personality;
          if (th.replay.anonymous && entries[i]?.label) b.name = entries[i].label;
          const rawSuper = entries[i]?.equippedSuper;
          const sObj = classicMode() ? null : (rawSuper
            ? (rawSuper.bonusTicks !== undefined ? rawSuper : { ...rawSuper, ...(P.superMastery ? P.superMastery(entries[i]?.model?.supers, rawSuper.id) : {}) })
            : resolveEquippedSuper(entries[i], i));
          b.equippedSuper = sObj ? { id: sObj.id, key: sObj.key, bonusTicks: sObj.bonusTicks || 0, bonusRefund: sObj.bonusRefund || 0 } : null;
          b.superBonusTicks = sObj?.bonusTicks || 0;
          b.superBonusRefund = sObj?.bonusRefund || 0;
        }
      });
      stopFanfare(); gameAudio()?.stop?.();
      setTheater(null); clearEffects(); enterMatch('match');
      const asReplay = (e, i) => e.key ? e : { ...e, key: `replay-${i}`, label: e.label || 'Replay ubu' };
      const left = entries.slice(0, viewLeft).map(asReplay), right = entries.slice(viewLeft, layout.skaters).map((e, i) => asReplay(e, viewLeft + i));
      const nextRoster = side ? right : left;
      const nextScores = th.seat ? [...t.scores].reverse() : [...t.scores];
      const nextFouls = viewFouls({ ...ububallMatch.newFouls(), ...structuredClone(t.fouls) }, th.seat, layout);
      const nextRecording = ububallReplay.create({
        rules: ububallMatch.rulesForSeat(th.replay.rules, th.seat),
        names: hotseat ? hotseatNames : side ? ['CPU', 'You'] : ['You', 'CPU'],
        ubus: field.slice(0, layout.skaters).map((b, i) => ({ dna: entries[i].dna, ...root.ubuEditions.visual(entries[i].model), super: b.equippedSuper?.id ?? null }))
      });
      onPlayFromHereState?.({
        roster: nextRoster,
        otherTeam: side ? left : right,
        side,
        hotseat,
        names: hotseat ? hotseatNames : null,
        leftCount: viewLeft,
        simBodies: field,
        scores: nextScores,
        turn: t.turn,
        fouls: nextFouls,
        roundTurns: next?.roundTurns ?? (index - roundStart),
        progress: t.progress,
        retry: next ? null : { turn: t.turn, source: th.replay.recorded },
        recording: nextRecording
      });
      showTeamLabels(); buildTeam(); resetPlans(); saveActiveMatch?.(); say('Playing from the replay. Plan your launches.'); draw();
    }

    function showReplayRules() {
      const th = getTheater();
      if (!th || isExporting()) return;
      const Rules = window.ububallRules;
      const changes = Rules.changes(th.replay.rules);
      const content = $('replay-rules-changes');
      const element = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
      const value = (field, v) => {
        if (v === null) return field.nullLabel;
        if (field.kind === 'bool') return v ? 'On' : 'Off';
        if (field.kind === 'choice') return field.choiceLabels?.[v] ?? v;
        if (field.kind === 'formation') return Array.isArray(v) ? `Custom (${v.length})` : field.nullLabel;
        const unit = field.show?.unit ?? field.unit;
        if (unit === 'goals') return ububallAnalysis.plural(v, 'goal');
        return `${Math.round(v * (field.show?.scale ?? 1) * 100) / 100}${unit ? ` ${unit}` : ''}`;
      };
      content.replaceChildren();
      const groups = new Map();
      for (const change of changes) {
        let body = groups.get(change.group);
        if (!body) {
          const table = document.createElement('table');
          table.createCaption().textContent = change.group;
          table.createTHead().insertRow().append(...['Setting', 'Standard', 'Replay'].map(label =>
            Object.assign(element('th', label), { scope: 'col' })));
          body = table.createTBody();
          groups.set(change.group, body);
          content.append(table);
        }
        const field = Rules.FIELD[change.key];
        body.insertRow().append(Object.assign(element('th', change.label), { scope: 'row' }),
          element('td', value(field, change.standard)), element('td', value(field, change.actual)));
      }
      if (!changes.length) content.append(element('p', 'Standard rules'));
      const exportButton = $('replay-rules-export');
      exportButton.hidden = !changes.length;
      exportButton.onclick = changes.length ? () => {
        const blob = new Blob([Rules.toFile(th.replay.rules)], { type: 'application/json' });
        const name = 'ububall-rules.json';
        if (root.ubuPlatform?.isNative && root.ubuPlatform.exportFile) {
          void root.ubuPlatform.exportFile(blob, name).catch(() => {});
          return;
        }
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      } : null;
      th.paused = true;
      th.steps = 0;
      stopFanfare();
      updateReplayBar();
      $('replay-rules-dialog').showModal();
    }

    function bindEvents() {
      $('replay-rules').onclick = showReplayRules;
      $('replay-rules-close').onclick = () => $('replay-rules-dialog').close();
      $('replay-play').onclick = () => {
        const th = getTheater();
        if (!th) return;
        if (th.paused && th.index === th.replay.turns.length - 1 && th.tick >= th.replay.turns[th.index].ticks) seekReplay(th.loop?.start || 0);
        th.paused = !th.paused; th.steps = 0;
        if (th.paused) { stopFanfare(); if (typeof quench === 'function') quench(); }
        updateReplayBar();
      };
      gameUi?.select?.($('replay-speed'));
      gameUi?.dropdown?.($('replay-more'), $('replay-options'), { align: 'end' });
      $('replay-speed').onchange = event => { if (getTheater()) getTheater().speed = Number(event.target.value); };

      $('export-private').onchange = event => {
        try { localStorage.setItem('ububall-export-private', event.target.checked ? 'on' : 'off'); } catch {}
      };
      $('export-dialog').addEventListener('close', () => { momentSource = null; });
      $('export-options').onclick = async event => {
        const range = event.target.closest('button')?.dataset.range;
        if (!range || !(momentSource || getTheater())) return;
        $('export-options').hidden = true;
        const slice = exportSlice(range, $('export-private').checked);
        if (exportKind === 'video') { await exportVideo(slice); return; }
        try {
          downloadReplay(slice.file || await ububallReplay.write(slice.replay), slice.replay.recorded, slice.replay.title);
          $('export-status').textContent = `Saved ${replayFileName(slice.replay.recorded, slice.replay.title)}.ububall.`;
        } catch (error) { $('export-status').textContent = error.message; }
        $('export-close').textContent = 'Close';
      };
      const exportMenu = $('replay-export-menu'), exportOpen = $('replay-export-open');
      if (exportOpen && exportMenu && gameUi?.dropdown) gameUi.dropdown(exportOpen, exportMenu, { align: 'end', haspopup: 'menu' });
      const closeExportMenu = () => { if (exportMenu?.matches?.(':popover-open')) try { exportMenu.hidePopover(); } catch {} };
      $('replay-export-video').hidden = !(VideoEncoder && OfflineAudioContext);
      $('replay-export-video').onclick = () => { closeExportMenu(); openExport('video'); };
      $('replay-export-file').onclick = () => { closeExportMenu(); openExport('replay'); };

      const canShareFiles = Boolean(
        (root?.ubuPlatform?.isNative && root.ubuPlatform.canShare?.()) ||
        (navigator?.canShare && File && navigator.canShare({ files: [new File([], 'card.png', { type: 'image/png' })] }))
      );
      $('share-send').hidden = !canShareFiles;
      $('share-save').classList?.toggle?.('primary', !canShareFiles);
      $('replay-card').onclick = () => { closeExportMenu(); openShare(); };
      $('share-private').onchange = event => {
        try { localStorage.setItem('ububall-export-private', event.target.checked ? 'on' : 'off'); } catch {}
        drawShareCard(event.target.checked);
      };
      $('share-send').onclick = async () => {
        try {
          const file = await cardImage;
          if (root?.ubuPlatform?.isNative && root.ubuPlatform.exportFile) {
            await root.ubuPlatform.exportFile(file, file.name || 'ububall-card.png', { text: 'A moment from ububall. Play at https://ububall.com' });
          } else {
            await navigator.share({ files: [file], text: 'A moment from ububall. Play at https://ububall.com' });
          }
        } catch {}
      };
      $('share-save').onclick = async () => {
        try {
          const file = await cardImage;
          if (root?.ubuPlatform?.isNative && root.ubuPlatform.exportFile) {
            await root.ubuPlatform.exportFile(file, file.name || 'ububall-card.png');
          } else {
            const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
            link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
          }
        } catch {}
      };
      $('share-close').onclick = () => $('share-dialog').close();
      $('export-close').onclick = () => { if (isExporting()) cancelExport(); else $('export-dialog').close(); };
      $('export-dialog').addEventListener?.('cancel', event => { if (isExporting()) { event.preventDefault(); cancelExport(); } });
      $('take-cancel').onclick = () => $('take-dialog').close();
    }

    return {
      anonymousName: anonName,
      replayClock: formatClock,
      videoLogo,
      isExporting,
      cancelExport,
      replayEntry,
      createReplaySession,
      createMomentPlayer, createPhotographer,
      withPlaybackContext,
      updateReplayFouls,
      loadReplayTurn,
      stepReplay,
      seekReplay,
      glimpse,
      endReplayTurn,
      advanceReplay,
      updateReplayBar,
      watchReplay,
      clearReplayViewer,
      endReplay,
      composeFrame,
      paintField,
      encodeAudio,
      exportRange,
      exportSlice,
      openExport,
      exportVideo,
      drawShareCard,
      openShare,
      playFromHere, askTakeOver,
      bindEvents
    };
  }

  const api = {
    SEEK_EFFECTS,
    VIDEO,
    CARD,
    replayClock,
    anonymousName,
    rangeLabel,
    winningTurn,
    offlineAudio,
    createReplayTheater
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallTheater = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
