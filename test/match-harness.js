/* Test-only match controller harness for ububall-playback and ububall-theater tests. */
'use strict';

const ububallPlayback = require('../web/ububall-playback.js');
const ububallPresentation = require('../web/ububall-presentation.js');

const {
  PRESENTATION_KEYS,
  matchPhysics,
  stripPresentation,
  onlineOrder,
  viewIndex,
  applySeatTransform,
  transformSimSeat,
  viewFouls,
  wrapSessionState,
  resolveEquippedSuper,
  createBodyProjector,
  createPlaybackDriver,
  createMeterController,
  createGoalReplayController,
  createMatchLifecycleController,
  createOnlineMatchController
} = ububallPlayback;

function bindMatchHarness(context, { withTheater = false, ububallTheater = null, createEffectsState = null, env = null } = {}) {
  const hadLoadReplayTurn = typeof context.loadReplayTurn === 'function';
  const customSetShot = typeof context.setShot === 'function' ? context.setShot : null;
  const state = wrapSessionState(context);
  const stateLoadReplayTurn = state.loadReplayTurn.bind(state);
  const exportMethod = (name, impl) => {
    if (typeof context[name] !== 'function') context[name] = impl;
    return context[name];
  };
  const projector = createBodyProjector({
    P: context.P,
    state,
    anonymousName: i => (context.anonymousName ? context.anonymousName(i) : `Ubu ${i + 1}`),
    isClassicMode: () => Boolean(context.classicMode?.()),
    resolveEquippedSuper: (entry, i) => (typeof context.resolveEquippedSuper === 'function' ? context.resolveEquippedSuper(entry, i) : resolveEquippedSuper(context.P, entry, i)),
    getShownSim: () => state.shownSim(),
    getShownSeat: () => state.shownSeat()
  });
  for (const [k, v] of Object.entries({ ...projector, PRESENTATION_KEYS, stripPresentation, onlineOrder, viewIndex, applySeatTransform, transformSimSeat })) {
    exportMethod(k, v);
  }
  exportMethod('viewFouls', (f, seat, layout) => viewFouls(context.ububallMatch, f, seat, layout));
  exportMethod('resolveEquippedSuper', (entry, i = 0) => resolveEquippedSuper(context.P, entry, i));

  const driver = createPlaybackDriver({
    P: context.P,
    getPhysics: () => matchPhysics(context.P, state.fieldView?.rules),
    ububallMatch: context.ububallMatch,
    clockNow: () => context.clockNow?.() ?? context.performance?.now?.() ?? 0,
    impact: (ms, shake) => context.impact?.(ms, shake),
    creditSave: (body, own, iron) => context.creditSave?.(body, own, iron),
    popup: (body, text) => context.popup?.(body, text),
    getBallView: () => context.ububallMatch.ballOf(state.fieldView.bodies || []),
    traceGuide: (sim, g) => context.traceGuide?.(sim, g),
    recordTrails: () => context.recordTrails?.()
  });
  for (const [k, v] of Object.entries(driver)) exportMethod(k, v);
  context.postGoalState ||= { steps: 0, onTick: null };

  const platformDeps = {};
  for (const key of ['document', 'window', 'performance', 'localStorage', 'requestAnimationFrame', 'setTimeout', 'clearTimeout']) {
    if (context[key] !== undefined) platformDeps[key] = context[key];
  }
  const ctrlDeps = { state, ...platformDeps };

  const meterCtrl = createMeterController(ctrlDeps);
  for (const [k, v] of Object.entries(meterCtrl)) exportMethod(k, v);

  const goalCtrl = createGoalReplayController(ctrlDeps);
  for (const [k, v] of Object.entries(goalCtrl)) {
    if (k !== 'replayFx') exportMethod(k, v);
  }
  if (!('replayFx' in context)) context.replayFx = goalCtrl.replayFx;

  const lifecycleCtrl = createMatchLifecycleController(ctrlDeps);
  for (const [k, v] of Object.entries(lifecycleCtrl)) exportMethod(k, v);

  const onlineCtrl = createOnlineMatchController(ctrlDeps);
  for (const [k, v] of Object.entries(onlineCtrl)) {
    if (k !== 'callbacks') exportMethod(k, v);
  }

  const apiOut = {
    ...projector,
    ...driver,
    ...meterCtrl,
    ...goalCtrl,
    ...lifecycleCtrl,
    ...onlineCtrl,
    onlineCallbacks: onlineCtrl.callbacks,
    PRESENTATION_KEYS,
    stripPresentation,
    onlineOrder,
    viewIndex,
    applySeatTransform,
    transformSimSeat,
    viewFouls: context.viewFouls,
    resolveEquippedSuper: context.resolveEquippedSuper
  };

  if (withTheater) {
    const thMod = ububallTheater ?? require('../web/ububall-theater.js');
    const actionNames = [
      'replayEvents', 'replayHitStop', 'syncReplay', 'makeGuide', 'traceGuide', 'recordTrails',
      'trailPositions', 'clearDiscontinuousTrails', 'emitSkaterEffects', 'updatePopups', 'updateEffects',
      'clearEffects', 'celebrate', 'loopFanfare', 'stopFanfare', 'quench', 'lightNet', 'ballOnFire',
      'popup', 'goalTab', 'replayFileName', 'downloadReplay', 'clockNow', 'gameAudio', 'classicMode',
      'normalStats', 'idlePlan', 'resolveEquippedSuper', 'kickoff', 'buildTeam', 'resetPlans',
      'saveRecording', 'saveActiveMatch', 'stopDemo', 'closeSummary', 'endGoalReplay', 'showMode',
      'enterMatch', 'updateHome', 'say', 'sync', 'draw', 'viewFouls'
    ];
    const actions = {
      getReplayFx: () => context.replayFx ?? goalCtrl.replayFx,
      getThemeColors: () => context.themeColors ?? context.presenter?.getThemeColors?.() ?? {},
      get rinkLogo() { return context.rinkLogo ?? null; },
      setShot: next => {
        if (customSetShot) customSetShot(next);
        else state.setShot(next, context.document ?? null);
      }
    };
    for (const name of actionNames) actions[name] = (...a) => context[name]?.(...a);

    const theaterCtrl = thMod.createReplayTheater({
      $: context.$,
      env: env ?? globalThis,
      window: context.window ?? {},
      document: context.document ?? {},
      localStorage: context.localStorage ?? { getItem: () => null, setItem() {} },
      getComputedStyle: context.getComputedStyle ?? (() => ({ fontFamily: 'sans-serif' })),
      P: context.P,
      ubu: context.ubu,
      ububallMatch: context.ububallMatch,
      ububallReplay: context.ububallReplay,
      gameUi: context.gameUi ?? null,
      GOAL_CALL_SECONDS: context.GOAL_CALL_SECONDS ?? 2.4,
      materialStyles: context.materialStyles ?? {},
      createEffectsState: createEffectsState ?? ububallPresentation.createEffectsState,
      state,
      playback: {
        onlineOrder,
        viewIndex,
        stripPresentation,
        transformSimSeat,
        viewFouls: (...a) => context.viewFouls(...a),
        runPlaybackTicks: (...a) => context.runPlaybackTicks(...a),
        syncViewBodies: (...a) => context.syncViewBodies(...a)
      },
      onLoadReplayTurnState: stateLoadReplayTurn,
      actions
    });
    theaterCtrl.bindEvents();
    for (const [k, v] of Object.entries(theaterCtrl)) {
      if (typeof v === 'function') {
        if (k === 'loadReplayTurn' && !hadLoadReplayTurn) context.loadReplayTurn = v;
        else exportMethod(k, v);
        apiOut[k] = context[k];
      }
    }
  }

  return apiOut;
}

module.exports = { bindMatchHarness };
