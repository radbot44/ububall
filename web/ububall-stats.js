/* Box Score, Game Log rink event map, MVP scoring, and Replays library dialogs
   extracted from web/ububall.js as a standalone UMD view module. */
(function (root) {
  'use strict';

  const STATS_MAJOR = new Set(['Goal', 'Shot', 'Save', 'Foul']);

  function matchMvp(s) {
    const n = s?.goals?.length || 0;
    if (!n) return null;
    const rating = i => s.goals[i] * 3 + s.assists[i] * 2 + s.saves[i] * 2 + (s.bigSaves?.[i] || 0) + (s.checks?.[i] || 0) * 0.5 + (s.topShot?.[i] || 0) / 10000;
    let mvp = 0, best = rating(0);
    for (let i = 1; i < n; i++) {
      const r = rating(i);
      if (r > best) { best = r; mvp = i; }
    }
    return best > 0 ? mvp : null;
  }

  function statsEventLabel(event) {
    const detail = event.outcome || (event.label?.toLowerCase() !== event.type.toLowerCase() ? event.label : null);
    return detail ? `${event.type} (${detail})` : event.type;
  }

  function statsEventTime(event, dt = 1 / 240) {
    const tenths = Math.floor(event.tick * dt * 10);
    const seconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
    return `${Math.floor(tenths / 600)}:${seconds}.${tenths % 10} · Turn ${event.turn}`;
  }

  // A file name from the replay's name, or the time it was recorded.
  function replayFileName(recorded, title = null) {
    const d = new Date(recorded), two = n => String(n).padStart(2, '0');
    return title?.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) ||
      `ububall-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
  }

  // Reusable lazy worker client for ububallReplay.stats(replay).
  // Keeps one warm idle worker between requests and terminates on cancel, error, or dispose.
  function createStatsClient(makeWorker = () => new Worker('ububall-stats-worker.js')) {
    const noop = () => {};
    let idle = null, active = null, nextId = 0, disposed = false;
    const dropIdle = () => {
      if (!idle) return;
      const w = idle; idle = null;
      w.onmessage = w.onerror = w.onmessageerror = noop;
      w.terminate();
    };
    const cancelActive = () => {
      if (active) active.cancel();
    };
    return {
      cancel() { cancelActive(); },
      dispose() { disposed = true; cancelActive(); dropIdle(); },
      compute(replay) {
        cancelActive();
        const id = ++nextId;
        return new Promise((resolve, reject) => {
          let worker = null, done = false;
          const finish = (ok, value, keep = false) => {
            if (done) return;
            done = true;
            if (active?.id === id) active = null;
            const reuse = keep && !disposed && Boolean(worker);
            if (worker) {
              worker.onmessage = worker.onmessageerror = noop;
              worker.onerror = reuse ? () => { if (idle === worker) dropIdle(); } : noop;
            }
            if (reuse) {
              if (idle && idle !== worker) dropIdle();
              idle = worker;
            } else {
              worker?.terminate?.();
            }
            if (ok) resolve(value);
            else reject(value);
          };
          active = {
            id,
            cancel: () => finish(false, Object.assign(new Error('Cancelled'), { cancelled: true }), false)
          };
          try {
            worker = idle || makeWorker();
            if (worker === idle) idle = null;
            worker.onmessage = ({ data }) => {
              if (data?.id !== id) return;
              if (data.stats) finish(true, data.stats, true);
              else finish(false, new Error(data.error || 'Could not calculate stats.'), false);
            };
            worker.onerror = () => finish(false, new Error('Could not calculate stats in background worker.'), false);
            worker.onmessageerror = () => finish(false, new Error('Could not read stats from background worker.'), false);
            worker.postMessage({ id, replay });
          } catch (error) {
            finish(false, error instanceof Error ? error : new Error(String(error)), false);
          }
        });
      }
    };
  }

  function createStatsController(deps = {}) {
    const s = deps.state || deps.session || null;
    const pres = deps.presenter || null;
    const thCtrl = deps.theater || null;
    const act = deps.actions || deps;

    const document = deps.document ?? root.document;
    const $ = deps.$ ?? act.$ ?? (id => document?.getElementById?.(id));
    const addEventListener = deps.addEventListener ?? root.addEventListener;
    const history = deps.history ?? root.history;

    const P = deps.P ?? act.P ?? root.ububallPhysics;
    const ububallMatch = deps.ububallMatch ?? act.ububallMatch ?? root.ububallMatch;
    const ububallReplay = deps.ububallReplay ?? act.ububallReplay ?? root.ububallReplay;
    const rawUbuRender = deps.ubuRender ?? act.ubuRender ?? root.ubuRender;
    const gameUi = deps.gameUi ?? act.gameUi ?? root.gameUi;
    const pbGlobal = root.ububallPlayback ?? (typeof require === 'function' ? (() => { try { return require('./ububall-playback.js'); } catch { return null; } })() : null);
    const onlineOrder = deps.onlineOrder ?? act.onlineOrder ?? pbGlobal?.onlineOrder;
    const viewIndex = deps.viewIndex ?? act.viewIndex ?? pbGlobal?.viewIndex;

    const getFieldView = deps.getFieldView ?? (s ? () => s.fieldView : act.getFieldView);
    const getThemeColors = deps.getThemeColors ?? (pres ? () => pres.getThemeColors() : act.getThemeColors);
    const drawRinkSurface = deps.drawRinkSurface ?? pres?.drawRinkSurface ?? act.drawRinkSurface;
    const viewTally = deps.viewTally ?? act.viewTally;
    const getScores = deps.getScores ?? (s ? () => s.scores : act.getScores);
    const getPhase = deps.getPhase ?? (s ? () => s.phase : act.getPhase);
    const getOnline = deps.getOnline ?? (s ? () => s.online : act.getOnline);
    const getTheater = deps.getTheater ?? (s ? () => s.theater : act.getTheater);
    const getRecording = deps.getRecording ?? (s ? () => s.recording : act.getRecording);
    const getLastCompletedReplay = deps.getLastCompletedReplay ?? (s ? () => s.lastCompletedReplay : act.getLastCompletedReplay);
    const getShot = deps.getShot ?? (s ? () => s.shot : act.getShot);
    const getCameraMove = deps.getCameraMove ?? (s ? () => s.cameraMove : act.getCameraMove);
    const replayStore = deps.replayStore ?? act.replayStore;
    const libraryEntry = deps.libraryEntry ?? act.libraryEntry;
    const seekReplay = deps.seekReplay ?? (thCtrl ? (at, th, turnIdx) => thCtrl.seekReplay(at, th, turnIdx) : act.seekReplay);
    const updateReplayBar = deps.updateReplayBar ?? (thCtrl ? () => thCtrl.updateReplayBar() : act.updateReplayBar);
    const watchReplay = deps.watchReplay ?? (thCtrl ? (replay, file) => thCtrl.watchReplay(replay, file) : act.watchReplay);
    const matchInProgress = deps.matchInProgress ?? act.matchInProgress;
    const finishCpuMatch = deps.finishCpuMatch ?? act.finishCpuMatch;
    const closeFirstTurnGuide = deps.closeFirstTurnGuide ?? act.closeFirstTurnGuide;
    const closeSummary = deps.closeSummary ?? act.closeSummary;
    const newMatch = deps.newMatch ?? act.newMatch;
    const exitMatchMode = deps.exitMatchMode ?? act.exitMatchMode;
    const WorkerCtor = deps.Worker !== undefined ? deps.Worker : root.Worker;
    const scheduleRaf = deps.requestAnimationFrame ?? root.requestAnimationFrame;
    const scheduleTimeout = deps.setTimeout ?? root.setTimeout;
    const makeStatsWorker = deps.makeStatsWorker ?? (typeof WorkerCtor === 'function' ? () => new WorkerCtor('ububall-stats-worker.js') : null);
    let statsClient = deps.statsClient ?? null;
    const getStatsClient = () => (statsClient ??= (makeStatsWorker ? createStatsClient(makeStatsWorker) : null));
    let activeStatsContext = null;
    let activeReplayJob = null;
    const deletedReplays = [];
    const sessionReplays = [];
    let nextSessionReplayId = -1;
    const isSessionId = id => typeof id === 'number' && id < 0;

    function transformReplayStats(s, seat, rules) {
      s.seat = seat;
      const layout = ububallMatch.rosterLayout(rules);
      s.simLayout = layout;
      s.counts = seat ? [layout.counts[1], layout.counts[0]] : [...layout.counts];
      const rink = ububallMatch.physics(P, ububallMatch.rulesForSeat(rules, seat)).rink;
      s.rink = rink;
      for (const key of ['goals', 'assists', 'shots', 'saves', 'bigSaves', 'checks', 'touches', 'passes', 'topShot', 'skated', 'cards']) {
        s[key] = onlineOrder(s[key], seat, layout);
      }
      if (seat) {
        s.control.reverse();
        s.side.reverse();
        for (const round of s.rounds) if (round.team !== null) round.team = 1 - round.team;
        for (const event of s.events) {
          if (event.actor !== null) event.actor = viewIndex(event.actor, seat, layout);
          if (event.target != null) event.target = viewIndex(event.target, seat, layout);
          if (event.team !== null) event.team = 1 - event.team;
          event.x = 2 * rink.cx - event.x;
          event.y = 2 * rink.cy - event.y;
        }
      }
      return s;
    }

    function replayStats({ replay, seat }) {
      return transformReplayStats(ububallReplay.stats(replay), seat, replay.rules);
    }

    function getStatsForContext(ctx) {
      if (ctx.type === 'replay') {
        const th = ctx.theater;
        th.stats ||= replayStats(th);
        return th.stats;
      }
      if (ctx.stats) return ctx.stats;
      const replay = ctx.replay;
      if (replay) {
        ctx.stats = replayStats({ replay, seat: replay.seat });
        return ctx.stats;
      }
      const { tally: t } = viewTally();
      const layout = ububallMatch.rosterLayout(getFieldView().rules);
      const zeros = () => new Array(t.goals.length).fill(0);
      ctx.stats = {
        simLayout: layout,
        counts: [...layout.counts],
        goals: [...t.goals], assists: [...t.assists], saves: [...t.saves],
        shots: [...(t.shots || zeros())], checks: [...(t.checks || zeros())],
        touches: zeros(), passes: zeros(), topShot: [...t.topSpeed], skated: zeros(),
        cards: [...t.cards], control: [50, 50], side: [50, 50], events: [], rounds: [], trails: [],
        bigSaves: t.bigSaves
      };
      return ctx.stats;
    }

    // Use the same completed-turn boundary in the quick comparison and full analysis.
    function completedTurns() {
      const th = getTheater();
      const recording = th?.replay || (!s.touring && (!s.online?.active || s.recordingOnline) && getRecording());
      const turns = recording?.turns || [];
      const count = th ? th.index + (th.tick >= turns[th.index]?.ticks ? 1 : 0) :
        turns.length - (turns.length && !turns.at(-1).ticks ? 1 : 0);
      return { recording, count };
    }

    const dialog = () => $('stats-dialog');
    let refresh = 0, liveClient;
    function layoutStats() {
      const turned = Math.abs(Number(document.body.dataset.tabletopTurn)) === 90 && document.body.classList.contains('tabletop');
      const w = turned ? innerHeight : innerWidth, h = turned ? innerWidth : innerHeight;
      dialog().dataset.layout = w > h && w >= 535 && h <= 600 ? 'rink' : w < 700 || h > w ? 'quick' : 'split';
      dialog().toggleAttribute('data-short', h < 745);
      dialog().toggleAttribute('data-tight', h < 380);
    }
    function showStatsTab(ctx) {
      const log = ctx.tab === 'log';
      $('stats-box').hidden = log;
      $('stats-log').hidden = !log;
      $('stats-box-tab').setAttribute('aria-pressed', String(!log));
      $('stats-log-tab').setAttribute('aria-pressed', String(log));
      if (!log) ctx.log?.stop();
      else if (!ctx.log) {
        ctx.log = ububallAnalysis.gameLog({ $, ctx, gameUi, getThemeColors, drawRinkSurface, viewIndex,
          createMomentPlayer: thCtrl?.createMomentPlayer });
        $('stats-events').scrollTop = ctx.scroll || 0;
        $('stats-rounds').scrollLeft = ctx.timeline ?? $('stats-rounds').scrollWidth;
      }
    }
    function header(ctx) {
      const { replay, type } = ctx;
      const online = type === 'pause' && getOnline()?.active;
      const final = type === 'game' || (type === 'archive' && replay.final);
      const live = online || ctx.theater?.live || (type === 'pause' && getTheater()?.live);
      const clock = $('blitz-clock');
      const label = live ? 'Live' : final ? 'Final' : type === 'archive' || type === 'replay' ? 'Replay' : 'Paused';
      const time = type === 'pause' && !clock.hidden ? clock.textContent : '';
      const n = replay?.turns.length;
      const turn = (type === 'archive' || final) && n ? n + (n === 1 ? ' turn' : ' turns') : 'Turn ' + $('turn-label').textContent;
      const scores = ctx.scores || [$('home-score').textContent, $('away-score').textContent];
      const write = (node, value) => { if (node.textContent !== String(value)) node.textContent = value; };
      write($('stats-title'), label + (time ? ' · ' + time : ''));
      write($('stats-turn'), turn);
      dialog().toggleAttribute('data-live', !!live);
      $('stats-score').hidden = false;
      [ctx.names[0], ...scores, ctx.names[1]].forEach((v, i) => write($('stats-score').children[i], v));
    }

    function disposeAnalysis() {
      clearInterval(refresh);
      liveClient?.cancel();
      const ctx = activeStatsContext;
      if (ctx?.log && (ctx.type === 'archive' || ctx.type === 'replay')) {
        ctx.scroll = $('stats-events').scrollTop;
        ctx.timeline = $('stats-rounds').scrollLeft;
      }
      ctx?.log?.dispose();
      if (ctx) ctx.log = null;
      activeStatsContext = null;
      $('stats-box').replaceChildren();
    }

    // Online play continues under the dialog. Rebuild only when another turn has
    // completed, and discard any worker result belonging to a previous dialog.
    function refreshMatch(ctx) {
      if (!dialog().open || activeStatsContext !== ctx) return;
      header(ctx);
      if (ctx.log?.playing()) return; // the new turn joins once this play has been watched
      const { recording, count } = completedTurns();
      if (!recording || count <= ctx.count || ctx.computing) return;
      ctx.computing = true;
      const replay = { ...recording, turns: recording.turns.slice(0, count), final: null };
      liveClient ||= createStatsClient();
      liveClient.compute(replay).then(raw => {
        if (activeStatsContext !== ctx || !dialog().open || ctx.log?.playing()) return;
        ctx.count = count;
        ctx.replay = replay;
        ctx.stats = transformReplayStats(raw, replay.seat, replay.rules);
        renderStats(ctx);
      }, err => {
        if (err.cancelled || activeStatsContext !== ctx) return;
        ctx.count = count;
        $('stats-honours').hidden = false;
        $('stats-honours').textContent = 'Could not update plays for this turn.';
      }).finally(() => { ctx.computing = false; });
    }

    const isStatsPending = ctx => Boolean(ctx && ctx.type === 'replay' && !ctx.theater?.stats);

    function afterPaint(fn) {
      if (typeof scheduleRaf === 'function') {
        scheduleRaf(() => scheduleTimeout(fn, 0));
      } else {
        scheduleTimeout(fn, 0);
      }
    }

    function setStatsTabsDisabled(disabled) {
      if ($('stats-box-tab')) $('stats-box-tab').disabled = disabled;
      if ($('stats-log-tab')) $('stats-log-tab').disabled = disabled;
    }

    function clearStatsStatus() {
      $('stats-dialog')?.removeAttribute?.('aria-busy');
      if ($('stats-status')) $('stats-status').hidden = true;
      if ($('stats-spinner')) $('stats-spinner').hidden = true;
      if ($('stats-status-actions')) $('stats-status-actions').hidden = true;
      setStatsTabsDisabled(false);
    }

    function showStatsStatus(ctx, { message, busy = false, canRetry = false, showActions = false }) {
      activeStatsContext = ctx;
      layoutStats();
      $('stats-title').textContent = ctx.theater?.replay?.final?.winner === null ? 'Game stats · Draw' : 'Game stats';
      $('stats-score').hidden = true;
      $('stats-turn').textContent = '';
      $('stats-honours').textContent = '';
      $('stats-honours').hidden = true;
      $('stats-box').hidden = true;
      $('stats-log').hidden = true;
      setStatsTabsDisabled(true);
      const dialog = $('stats-dialog');
      if (busy) dialog?.setAttribute?.('aria-busy', 'true');
      else dialog?.removeAttribute?.('aria-busy');
      if ($('stats-status')) $('stats-status').hidden = false;
      if ($('stats-spinner')) $('stats-spinner').hidden = !busy;
      if ($('stats-status-message')) $('stats-status-message').textContent = message;
      if ($('stats-status-actions')) $('stats-status-actions').hidden = !showActions;
      if ($('stats-retry')) $('stats-retry').hidden = !canRetry;
    }

    function cancelReplayStats(th = null) {
      if (activeReplayJob && (!th || activeReplayJob.theater === th)) {
        activeReplayJob.cancelled = true;
        if (activeReplayJob.theater.statsJob === activeReplayJob) activeReplayJob.theater.statsJob = null;
        activeReplayJob = null;
        statsClient?.cancel();
      } else if (th?.statsJob) {
        th.statsJob.cancelled = true;
        th.statsJob = null;
      }
      if (activeStatsContext?.type === 'replay' && (!th || activeStatsContext.theater === th)) {
        activeStatsContext = null;
        clearStatsStatus();
        if ($('stats-dialog')?.open) $('stats-dialog').close();
      }
    }

    function completeReplayStats(th, job, rawStats) {
      if (job.cancelled || getTheater() !== th || th.statsJob !== job) return;
      th.statsJob = null;
      if (activeReplayJob === job) activeReplayJob = null;
      th.stats = transformReplayStats(rawStats, th.seat, th.replay.rules);
      th.viewer?.ready();
      if (activeStatsContext?.type === 'replay' && activeStatsContext.theater === th && $('stats-dialog')?.open) {
        renderStats(activeStatsContext);
      }
    }

    function failReplayStats(th, job, error) {
      if (job.cancelled || error?.cancelled || getTheater() !== th || th.statsJob !== job) return;
      th.viewer?.failed();
      th.statsJob = null;
      if (activeReplayJob === job) activeReplayJob = null;
      if (activeStatsContext?.type === 'replay' && activeStatsContext.theater === th && $('stats-dialog')?.open) {
        showStatsStatus(activeStatsContext, {
          message: 'Could not calculate replay stats in the background. You can retry or calculate them here.',
          busy: false,
          canRetry: Boolean(getStatsClient()),
          showActions: true
        });
      }
    }

    function startReplayStatsSync(th, ctx) {
      if (activeReplayJob && activeReplayJob.theater !== th) cancelReplayStats(activeReplayJob.theater);
      if (th.statsJob) {
        th.statsJob.cancelled = true;
        if (activeReplayJob === th.statsJob) { activeReplayJob = null; statsClient?.cancel(); }
        th.statsJob = null;
      }
      const job = { theater: th, cancelled: false, mode: 'sync' };
      th.statsJob = job;
      activeReplayJob = job;
      if (ctx) showStatsStatus(ctx, { message: 'Calculating replay stats…', busy: true });
      afterPaint(() => {
        if (job.cancelled || getTheater() !== th || th.statsJob !== job) return;
        try {
          completeReplayStats(th, job, ububallReplay.stats(th.replay));
        } catch (error) {
          failReplayStats(th, job, error);
        }
      });
    }

    function startReplayStatsWorker(th, ctx) {
      if (activeReplayJob && activeReplayJob.theater !== th) cancelReplayStats(activeReplayJob.theater);
      const client = getStatsClient();
      if (!client) {
        startReplayStatsSync(th, ctx);
        return;
      }
      const job = { theater: th, cancelled: false, mode: 'worker' };
      th.statsJob = job;
      activeReplayJob = job;
      if (ctx) showStatsStatus(ctx, { message: 'Calculating replay stats…', busy: true });
      client.compute(th.replay).then(
        rawStats => completeReplayStats(th, job, rawStats),
        error => failReplayStats(th, job, error)
      );
    }

    function renderStats(ctx = activeStatsContext) {
      if (!ctx) return;
      activeStatsContext = ctx;
      clearStatsStatus();
      layoutStats();
      const box = $('stats-box'), boxScroll = box.scrollTop;
      if (ctx.log) {
        ctx.scroll = $('stats-events').scrollTop;
        ctx.timeline = $('stats-rounds').scrollLeft;
        ctx.log.dispose();
        ctx.log = null;
      }
      ctx.fieldView ||= getFieldView();
      ctx.names ||= [$('home-label').textContent, $('opponent-label').textContent];
      ctx.stats = getStatsForContext(ctx);
      ctx.round ??= -1;
      ctx.slow ??= false;
      ctx.alternate ||= {};
      ctx.ballTrail ??= true;
      ctx.ubuTrails ??= false;
      ctx.overview ??= false;
      ctx.expanded ||= new Set();
      ctx.sort ||= {};
      header(ctx);
      const done = ctx.type === 'game' || ctx.type === 'archive' && ctx.replay.final;
      const labels = [];
      const online = getOnline();
      if (ctx.type === 'game' && (!online?.active || online.state.game.winner != null)) {
        const { tally, scores } = viewTally();
        const h = ububallMatch.honours(tally, scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1);
        if (h.comeback) labels.push('Comeback from 3 down!');
        if (h.shutout) labels.push('Shutout!');
      }
      const rules = ctx.fieldView.rules;
      if (ububallMatch.victoryActive(rules) && ctx.type !== 'archive') {
        const th = ctx.theater || getTheater(), turn = th?.replay.turns[th.index];
        const game = online?.active && online.state.game;
        const elapsed = turn ? (turn.progress?.clock ?? 0) + th.tick : game?.clock ?? s.matchTicks ?? 0;
        const count = turn ? turn.turn - (th.tick < turn.ticks ? 1 : 0) : game ? game.turn - 1 : Math.max(0, s.turn - (['over','goal'].includes(s.phase) ? 0 : 1));
        labels.push(...ububallMatch.victoryLabels(rules, getScores(), elapsed, count, turn?.progress?.overtime ?? game?.overtime ?? s.matchOvertime, ctx.replay?.final));
      }
      $('stats-honours').textContent = labels.join(' · ');
      $('stats-honours').hidden = !labels.length;
      const model = { ...ctx, entries: ctx.fieldView.entries, counts: ctx.stats.counts, mvp: done ? matchMvp(ctx.stats) : null };
      const plays = i => {
        ctx.tab = 'log';
        showStatsTab(ctx);
        ctx.log.player(i);
        $('stats-person').focus({ preventScroll: true });
      };
      const details = element('details', 'stats-note');
      details.append(element('summary', '', 'Stat definitions'),
        element('p', '', 'Top shot is ball speed on the fastest touch. Distance is in rink lengths. Shots include goals, saved attempts and hard shots off the post. Checks cause daze or stuns. Fouls are yellow cards.'));
      box.replaceChildren(ububallAnalysis.boxScore(model, gameUi, ctx.stats.events.length ? plays : null), details);
      showStatsTab(ctx);
      box.scrollTop = boxScroll;
    }

    function jumpFromViewer(event) {
      const th = getTheater();
      if (!th || th.live) return;
      dialog().close();
      $('pause-menu').close();
      th.paused = true;
      if (th.viewer) th.viewer.jump(event.tick, event.turnIndex);
      else seekReplay(event.tick, th, event.turnIndex);
    }

    function openMatchStats(type, tab = 'box', stats = null, seek = null, event = null) {
      disposeAnalysis();
      if (type === 'replay') {
        const th = getTheater();
        if (!th || th.exporting) return;
        th.paused = true;
        th.steps = 0;
        updateReplayBar();
        if (event) th.analysis = null;
        const ctx = th.analysis ||= { type, theater: th, replay: th.replay, seek: th.live ? null : jumpFromViewer };
        if (event) Object.assign(ctx, { filter: 'all', selected: ububallAnalysis.eventKey(event) });
        ctx.tab = tab;
        if (th.stats) renderStats(ctx);
        else if (th.statsJob && !th.statsJob.cancelled) showStatsStatus(ctx, { message: 'Calculating replay stats…', busy: true });
        else startReplayStatsWorker(th, ctx);
        dialog().showModal();
        if (event) $('stats-events').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' });
        return;
      }
      const { recording, count } = completedTurns();
      const replay = type === 'pause' ? count ? { ...recording, turns: recording.turns.slice(0, count), final: null } : null : getLastCompletedReplay();
      if (type === 'pause' && getTheater() && !getTheater().live) seek = jumpFromViewer;
      const ctx = { type, tab, replay, stats, count: stats?.trails?.length ?? count, seek };
      if (!stats && !replay) {
        ctx.stats = getStatsForContext({});
        ctx.stats.control = ctx.stats.side = [0, 0];
        if (getTheater()) {
          for (const key of ['goals', 'assists', 'shots', 'saves', 'checks', 'cards', 'bigSaves', 'topShot']) {
            ctx.stats[key] = ctx.stats.goals.map(() => 0);
          }
        }
      }
      if (type === 'pause') ctx.empty = count ? 'No events in these turns' : 'Plays appear after the first completed turn.';
      renderStats(ctx);
      dialog().showModal();
      if (ctx.log) $('stats-rounds').scrollLeft = $('stats-rounds').scrollWidth;
      if (type === 'pause' && (getOnline()?.active || getTheater()?.live)) refresh = setInterval(() => refreshMatch(ctx), 250);
    }

    function openStats() {
      if (getTheater()?.live) openMatchStats('pause');
      else if (getTheater()) openMatchStats('replay');
    }

    function downloadReplay(file, recorded, title = null) {
      const blob = new Blob([file], { type: 'application/gzip' });
      const filename = `${replayFileName(recorded, title)}.ububall`;
      if (root?.ubuPlatform?.isNative && root.ubuPlatform.exportFile) {
        void root.ubuPlatform.exportFile(blob, filename).catch(() => {});
        return;
      }
      const link = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(blob),
        download: filename
      });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }

    const library = () => $('replays-dialog');
    const detail = () => $('library-detail');
    const narrow = () => root.matchMedia('(max-width: 740px), (max-height: 540px)').matches;
    const element = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text ?? '' });
    let catalog = [], selected = null, request = 0, listing = 0, kind = 'all', mode = '', outcome = '';
    const ordered = (e, list) => e.seat ? [...list].reverse() : list;
    const normalMode = e => e.rulesName || ububallMatch.modeName(e.mode);
    const modeName = e => normalMode(e) === 'Standard ububall' ? 'Standard' : normalMode(e);
    function outcomeOf(e) {
      if (e.clip) return '';
      if (!e.final) return 'Unfinished';
      if (e.draw) return 'Draws';
      if (!e.auto) return '';
      if (e.result != null) return e.result;
      const you = e.names.indexOf('You');
      return you < 0 || e.names.lastIndexOf('You') !== you ? '' : e.scores[you] > e.scores[1 - you] ? 'Wins' : 'Losses';
    }
    function replaysNote(problem = '', notice = '') {
      $('replays-note').textContent = problem || notice || [mode, outcome].filter(Boolean).join(' · ') || 'On this device · Latest ' + ububallReplay.KEEP + ' matches plus pins and imports';
      $('replays-note').classList.toggle('problem', Boolean(problem));
    }
    function iconButton(name, label, run, className = 'icon-button') {
      const b = element('button', className);
      b.type = 'button';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.onclick = run;
      if (name) b.append(gameUi.icon(name));
      if (className !== 'icon-button') b.append(label);
      return b;
    }

    async function prepare(replay, file, resume) {
      if (getOnline()?.active) { replaysNote('Leave your online match to watch a replay.'); return false; }
      if (matchInProgress() && !getTheater() && !await gameUi.confirm({ title: 'Leave match?', message: 'This ends your current match.', confirmLabel: 'Continue' })) return false;
      if (library().open) library().close();
      if (getTheater()?.replay === replay) return true;
      if (matchInProgress()) finishCpuMatch();
      closeFirstTurnGuide();
      watchReplay(replay, file);
      if (resume) {
        $('replay-exit').textContent = 'Back to replays';
        getTheater().returnToLibrary = () => {
          exitMatchMode();
          if (history.state?.match) history.back();
          void openReplays(resume);
        };
      }
      return true;
    }

    async function openReplay(id) {
      const e = catalog.find(item => item.id === id) || await replayStore.get(id);
      if (!e) return replaysNote('Replay unavailable.');
      try { await prepare(await ububallReplay.read(e.file), e.file, snapshot()); }
      catch (error) { replaysNote(error.message); }
    }
    function snapshot() {
      return { id: selected, top: $('replays-list').scrollTop, ...act.archive().position() };
    }

    function archiveLog(model) {
      disposeAnalysis();
      const { stats, entries, replay, options } = model;
      const last = replay.turns.at(-1);
      const scores = [...(replay.final?.scores || last.scores)];
      if (!replay.final && last.goal) scores[last.goal.team]++;
      const ctx = { type: 'archive', names: ordered(replay, replay.names), scores: ordered(replay, scores),
        fieldView: { entries, rules: replay.rules }, stats, replay, tab: 'log',
        seek: e => { dialog().close(); void options.seek(e, ctx); } };
      renderStats(ctx);
      dialog().showModal();
      $('stats-rounds').scrollLeft = $('stats-rounds').scrollWidth;
    }

    function preview(e, replay, resume = {}) {
      const scores = ordered(e, e.scores), names = ordered(e, e.names);
      const actions = $('library-actions');
      const meta = [e.clip ? 'Clip' : e.draw ? 'Draw' : e.final ? 'Final' : 'Unfinished', modeName(e),
        ordered(replay, ububallMatch.rosterLayout(replay.rules).counts).join('v'), e.turns + (e.turns === 1 ? ' turn' : ' turns')];
      $('library-title').textContent = e.title || '';
      $('library-title').title = e.title || '';
      $('library-meta').textContent = meta.join('   /   ');
      $('library-score').replaceChildren(...names.map((name, i) => {
        const side = element('div', 'result-side');
        side.dataset.team = i;
        side.append(element('b', '', name), element('strong', '', scores[i]));
        return side;
      }));
      const start = () => prepare(replay, e.file);
      async function watch(event, log) {
        if (!await prepare(replay, e.file, snapshot())) return;
        const th = getTheater();
        if (log) th.analysis = { ...log, type: 'replay', theater: th, log: null, scores: null,
          scroll: $('stats-events').scrollTop, timeline: $('stats-rounds').scrollLeft, seek: jumpFromViewer };
        if (options.stats && !th.stats) {
          th.stats = options.stats;
          th.viewer?.ready();
        }
        if (event) {
          th.paused = true;
          seekReplay(event.tick, th, event.turnIndex);
        }
      }
      const options = {
        ...resume, prepare: start, seek: watch,
        ready(stats, mvp) {
          options.stats = stats;
          if (mvp && !e.mvp) {
            e.mvp = mvp;
            const photo = $('replays-list').querySelector('[data-id="' + e.id + '"] .library-photo');
            if (photo) paintPhoto(photo, e);
            if (!e.ephemeral) void replayStore.rememberMvp(e).catch(() => {});
          }
        }
      };
      detail().classList.remove('loading');
      actions.replaceChildren();
      if (!e.final && !e.clip) {
        actions.append(iconButton('player-play', 'Continue playing', () => act.archive().take(e.turns - 1, true), 'primary'));
      } else if (!e.clip && !$('replay-export-video').hidden && ububallReplay.highlightTurns(replay).indices.length) {
        actions.append(iconButton('movie', 'Export highlights', () => thCtrl.openExport('video', replay, true), 'quiet'));
      }
      actions.append(iconButton('player-play', e.clip ? 'Watch clip' : 'Full replay',
        () => watch(), !e.final && !e.clip ? 'quiet' : 'primary'));
      act.archive().preview(replay, options);
    }

    function clearPreview() {
      request++;
      selected = null;
      act.archive().close();
      library().classList.remove('show-detail');
    }
    async function choose(e, resume) {
      const token = ++request;
      selected = e.id;
      const dlg = library();
      act.archive().close();
      dlg.classList.add('show-detail');
      for (const li of $('replays-list').children) li.setAttribute('aria-current', String(Number(li.dataset.id) === e.id));
      detail().classList.add('loading');
      $('library-content').textContent = 'Reading replay…';
      try {
        const replay = await ububallReplay.read(e.file);
        if (token !== request || !dlg.open) return;
        preview(e, replay, resume);
      } catch (error) {
        if (token === request) $('library-content').textContent = error.message;
      }
    }

    // Decode and analyse just the selection. Older entries acquire a small MVP
    // portrait reference on first view, never a stored rink or frame buffer.
    async function openReplays(resume = null) {
      const dlg = library();
      $('replays-title').textContent = 'Replays';
      if (!resume) {
        deletedReplays.length = 0;
        kind = 'all'; mode = outcome = '';
      }
      clearPreview();
      replaysNote();
      if (!dlg.open) dlg.showModal();
      await listReplays('', resume);
    }
    async function listReplays(problem = '', resume = null) {
      const token = ++listing;
      let entries = [], storageUnavailable = false;
      try {
        entries = await replayStore.all();
        const stale = entries.filter(e => e.physics !== P.VERSION || ![ububallReplay.DESIGN_FORMAT, ububallReplay.EXPRESSION_FORMAT,
          ububallReplay.EDITION_FORMAT, ububallReplay.FORMAT, ububallReplay.LEGACY_FORMAT].includes(e.format));
        if (stale.length) await Promise.all(stale.map(e => replayStore.remove(e.id)));
        entries = entries.filter(e => !stale.includes(e));
      } catch { storageUnavailable = true; }
      if (token !== listing || !library().open) return;
      catalog = [...sessionReplays, ...entries].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.recorded - a.recorded || b.id - a.id);
      replaysNote(problem, storageUnavailable ? 'Storage unavailable. Imports last for this session.' : '');
      const undo = $('replays-undo'), last = deletedReplays.at(-1);
      undo.classList.toggle('idle', !last);
      if (last) undo.querySelector('span').textContent = last.title ? 'Deleted “' + last.title + '”' : last.clip ? 'Clip deleted' : 'Replay deleted';
      drawLibrary(resume);
    }

    function drawLibrary(resume) {
      const list = $('replays-list'), top = resume?.top ?? list.scrollTop;
      const visible = catalog.filter(e => (kind === 'pins' ? e.pinned : kind === 'clips' ? e.clip : true)
        && (!mode || modeName(e) === mode) && (!outcome || outcomeOf(e) === outcome));
      for (const b of library().querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
      $('library-filter').setAttribute('aria-pressed', String(!!(mode || outcome)));
      list.replaceChildren(...visible.map(replayItem));
      list.scrollTop = top;
      library().classList.toggle('blank', !visible.length);
      if (!visible.length) {
        clearPreview();
        list.append(element('li', 'replays-empty', catalog.length ? 'No matching recordings.' : 'No replays yet. Play a match or import a .ububall file.'));
        return;
      }
      const next = visible.find(e => e.id === (resume?.id ?? selected));
      if (next) {
        if (resume || next.id !== selected) void choose(next, resume);
      } else if (!narrow()) void choose(visible[0]);
      else clearPreview();
    }

    function paintPhoto(photo, e) {
      if (e.mvp) {
        const m = thCtrl.replayEntry(e.mvp, 0, e.mvp.anonymous).model;
        const img = rawUbuRender.spriteImg(m, 'result-face', 96);
        img.setAttribute('aria-hidden', 'true');
        photo.dataset.team = e.mvp.team;
        photo.replaceChildren(img);
        photo.title = 'MVP · ' + (e.mvp.anonymous ? 'Hidden name' : m.parts.fullName);
      } else photo.replaceChildren(gameUi.icon(e.clip ? 'movie' : 'player-play'));
    }
    function replayItem(e) {
      const item = element('li', '');
      item.setAttribute('aria-current', String(e.id === selected));
      item.dataset.id = e.id;
      const open = element('button', 'replay-watch');
      open.type = 'button';
      open.onclick = () => choose(e);
      const photo = element('span', 'library-photo');
      paintPhoto(photo, e);
      const names = ordered(e, e.names), score = ordered(e, e.scores).join('–');
      const heading = element('span', 'replay-heading');
      if (e.title) heading.append(element('b', '', e.title));
      const line = element('span', 'library-points');
      line.append(element('span', '', names[0]), element('strong', '', score), element('span', '', names[1]));
      const date = new Date(e.recorded);
      const time = date.toDateString() === new Date().toDateString()
        ? date.toLocaleTimeString(undefined, { timeStyle: 'short' })
        : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      heading.append(line, element('small', '', [e.clip ? 'Clip' : !e.final ? 'Unfinished' : modeName(e),
        e.turns + (e.turns === 1 ? ' turn' : ' turns'), time, e.ephemeral && 'Session only'].filter(Boolean).join(' · ')));
      open.append(photo, heading);
      item.append(open);
      if (!e.ephemeral) {
        const pin = iconButton('pin', e.pinned ? 'Unpin' : 'Pin', async () => {
          pin.disabled = true;
          try {
            await replayStore.put({ ...e, pinned: !e.pinned });
            await listReplays();
            $('replays-list').querySelector('[data-id="' + e.id + '"] [aria-pressed]')?.focus();
          } catch (error) { pin.disabled = false; replaysNote(error.message); }
        });
        pin.setAttribute('aria-pressed', String(e.pinned));
        item.append(pin);
      }
      const more = iconButton('dots', 'Replay actions', null);
      const menu = $('library-menu');
      gameUi.dropdown(more, menu, { align: 'end', prepare() {
        const action = (icon, title, run) => iconButton(icon, title, async () => {
          menu.hidePopover();
          try { await run(); } catch (error) { replaysNote(error.message); }
        }, 'quiet');
        menu.replaceChildren(action('player-play', 'Watch', () => openReplay(e.id)),
          action('edit', 'Rename', async () => {
            const name = await gameUi.ask({ title: 'Rename replay', input: { value: e.title || '', maxLength: ububallReplay.MAX_TITLE } });
            if (name && name.trim() !== e.title) await renameReplay(e, name.trim());
          }),
          action('download', 'Export .ububall', () => downloadReplay(e.file, e.recorded, e.title)),
          action('trash', 'Delete', async () => {
            if (e.ephemeral) sessionReplays.splice(sessionReplays.indexOf(e), 1);
            else await replayStore.remove(e.id);
            deletedReplays.push(e);
            await listReplays();
          }));
        if (e.title) menu.append(action('rotate-clockwise', 'Reset name', () => renameReplay(e, null)));
      } });
      item.append(more);
      return item;
    }
    async function renameReplay(entry, title) {
      const replay = await ububallReplay.read(entry.file);
      const updated = { ...entry, title, file: await ububallReplay.write({ ...replay, title }) };
      if (entry.ephemeral) sessionReplays[sessionReplays.indexOf(entry)] = updated;
      else await replayStore.put(updated);
      if (selected === entry.id) $('library-title').textContent = title || '';
      await listReplays();
    }
    async function saveClip(clip) {
      const file = await ububallReplay.write(clip);
      await replayStore.add(libraryEntry(clip, file, false));
      if (library().open) await listReplays();
    }
    function filterMenu() {
      const menu = $('library-options');
      menu.replaceChildren();
      function options(title, choices, current, set) {
        menu.append(element('strong', '', title));
        for (const value of ['', ...choices]) {
          const b = iconButton(null, value || 'All', () => {
            set(value); menu.hidePopover(); replaysNote(); drawLibrary();
          }, 'quiet');
          b.setAttribute('aria-pressed', String(value === current));
          menu.append(b);
        }
      }
      options('Mode', [...new Set(catalog.map(modeName))], mode, value => { mode = value; });
      options('Result', ['Wins', 'Losses', 'Draws', 'Unfinished'], outcome, value => { outcome = value; });
    }
    function bindLibrary() {
      const dlg = library();
      for (const b of dlg.querySelectorAll('[data-kind]')) b.onclick = () => {
        kind = b.dataset.kind;
        drawLibrary();
      };
      const filter = $('library-filter');
      filter.append(gameUi.icon('filter-2'));
      gameUi.dropdown(filter, $('library-options'), { align: 'end', prepare: filterMenu });
      $('library-back').prepend(gameUi.icon('chevron-left'));
      $('library-back').onclick = () => {
        const row = $('replays-list').querySelector('[aria-current=true] .replay-watch');
        clearPreview();
        row?.focus({ preventScroll: true });
      };
      dlg.addEventListener('cancel', event => {
        if (narrow() && selected != null) { event.preventDefault(); $('library-back').click(); }
      });
      dlg.addEventListener('close', () => {
        if (dlg.open) return;
        clearPreview();
        catalog = [];
        $('replays-list').replaceChildren();
        $('library-actions').replaceChildren();
        $('library-menu').replaceChildren();
      });
      addEventListener('resize', () => {
        if (dlg.open && !narrow() && selected == null && catalog.length) drawLibrary();
      });
    }

    function bindEvents() {
      $('stats-box-tab').onclick = () => { if (activeStatsContext && !isStatsPending(activeStatsContext)) { activeStatsContext.tab = 'box'; showStatsTab(activeStatsContext); } };
      $('stats-log-tab').onclick = () => { if (activeStatsContext && !isStatsPending(activeStatsContext)) { activeStatsContext.tab = 'log'; showStatsTab(activeStatsContext); } };
      $('replay-stats').onclick = openStats;
      $('stats-dialog').addEventListener('close', () => { if (!dialog().open) disposeAnalysis(); });
      $('stats-close').onclick = () => $('stats-dialog').close();
      if ($('stats-retry')) $('stats-retry').onclick = () => {
        const th = getTheater();
        if (!th || activeStatsContext?.type !== 'replay' || activeStatsContext.theater !== th) return;
        if (th.stats) { renderStats(activeStatsContext); return; }
        startReplayStatsWorker(th, activeStatsContext);
      };
      if ($('stats-fallback')) $('stats-fallback').onclick = () => {
        const th = getTheater();
        if (!th || activeStatsContext?.type !== 'replay' || activeStatsContext.theater !== th) return;
        if (th.stats) { renderStats(activeStatsContext); return; }
        startReplayStatsSync(th, activeStatsContext);
      };
      $('match-summary').addEventListener('cancel', event => event.preventDefault());
      $('summary-play-again').onclick = () => {
        closeSummary();
        act.openSetup();
      };
      $('summary-rematch').onclick = () => {
        const online = getOnline();
        if (online?.active) { ububallLive.again(online); return; }
        closeSummary();
        act.rematch();
      };
      $('find-another').onclick = async () => {
        $('next-options').close();
        const online = getOnline();
        if (online?.active && await online.leave()) {
          closeSummary(); exitMatchMode(); online.findAnother();
        }
      };
      $('summary-leave').onclick = async () => {
        const online = getOnline();
        if (online?.active && !await online.leave()) return;
        closeSummary();
        exitMatchMode();
        if (history.state?.match) history.back();
      };
      addEventListener('resize', () => { if (dialog().open) layoutStats(); });
      $('replay-exit').onclick = () => { exitMatchMode(); if (history.state?.match) history.back(); };
      // Space plays and pauses and the arrows step by turn, unless a control has focus.
      document.addEventListener('keydown', event => {
        if (!getTheater() || getTheater().live || getShot() !== 'replay' || getCameraMove() || document.querySelector('dialog[open]') || event.target.closest?.('button, input, select, textarea')) return;
        const button = { ' ': 'replay-play', ArrowLeft: 'replay-prev', ArrowRight: 'replay-next' }[event.key];
        if (button) { event.preventDefault(); $(button).click(); }
      });
      $('replays-undo').append(iconButton('undo', 'Undo delete', async () => {
        const entry = deletedReplays.at(-1);
        if (!entry) return;
        try {
          if (isSessionId(entry.id)) sessionReplays.unshift(entry);
          else await replayStore.put(entry);
          deletedReplays.pop();
          listReplays();
        } catch (error) { replaysNote(error.message); }
      }, 'quiet'));
      // Imported replays are checked like any other and stay until deleted (or for the session when storage is unavailable).
      $('replays-import').onchange = async event => {
        const files = [...event.target.files], problems = [];
        event.target.value = '';
        for (const file of files) {
          try {
            if (file.size > 8 << 20) throw new Error('This replay is too large.');
            const bytes = new Uint8Array(await file.arrayBuffer());
            const entry = libraryEntry(await ububallReplay.read(bytes), bytes, false);
            try {
              await replayStore.add(entry);
            } catch {
              sessionReplays.unshift({ ...entry, id: nextSessionReplayId--, pinned: false, ephemeral: true });
            }
          } catch (error) { problems.push(`${file.name}: ${error.message}`); }
        }
        if (files.length) { mode = outcome = ''; kind = 'all'; }
        await listReplays(problems.join(' '));
      };
      root?.addEventListener?.('ubu:import-replay-bytes', async event => {
        const bytes = event?.detail?.bytes;
        if (!(bytes instanceof Uint8Array)) return;
        try {
          if (bytes.byteLength > 8 << 20) throw new Error('This replay is too large.');
          const entry = libraryEntry(await ububallReplay.read(bytes), bytes, false);
          try {
            await replayStore.add(entry);
          } catch {
            sessionReplays.unshift({ ...entry, id: nextSessionReplayId--, pinned: false, ephemeral: true });
          }
          openReplays();
        } catch (error) {
          openReplays();
          replaysNote(error.message);
        }
      });
      bindLibrary();
      $('replays-open').onclick = () => openReplays();
      $('replays-close').onclick = () => $('replays-dialog').close();
    }

    return {
      replayStats,
      transformReplayStats,
      getStatsClient,
      prepareViewer(th) {
        if (th === getTheater() && !th.stats && !th.statsJob && !th.live) startReplayStatsWorker(th, null);
      },
      cancelReplayStats,
      completedTurns,
      getStatsForContext,
      showStatsTab,
      renderStats,
      openMatchStats,
      openStats,
      downloadReplay, archiveLog, saveClip,
      openReplay,
      openReplays,
      listReplays,
      bindEvents
    };
  }

  const api = {
    STATS_MAJOR,
    matchMvp,
    statsEventLabel,
    statsEventTime,
    replayFileName,
    createStatsClient,
    createStatsController
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallStats = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
