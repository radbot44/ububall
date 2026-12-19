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
    const ubuRender = (model, cls) => rawUbuRender(model, cls);
    const gameUi = deps.gameUi ?? act.gameUi ?? root.gameUi;
    const pbGlobal = root.ububallPlayback ?? (typeof require === 'function' ? (() => { try { return require('./ububall-playback.js'); } catch { return null; } })() : null);
    const onlineOrder = deps.onlineOrder ?? act.onlineOrder ?? pbGlobal?.onlineOrder;
    const viewIndex = deps.viewIndex ?? act.viewIndex ?? pbGlobal?.viewIndex;

    const getFieldView = deps.getFieldView ?? (s ? () => s.fieldView : act.getFieldView);
    const getSkaters = deps.getSkaters ?? (s ? () => s.skaters : act.getSkaters);
    const getThemeColors = deps.getThemeColors ?? (pres ? () => pres.getThemeColors() : act.getThemeColors);
    const drawRinkSurface = deps.drawRinkSurface ?? pres?.drawRinkSurface ?? act.drawRinkSurface;
    const viewTally = deps.viewTally ?? act.viewTally;
    const getScores = deps.getScores ?? (s ? () => s.scores : act.getScores);
    const getPhase = deps.getPhase ?? (s ? () => s.phase : act.getPhase);
    const getOnline = deps.getOnline ?? (s ? () => s.online : act.getOnline);
    const getTheater = deps.getTheater ?? (s ? () => s.theater : act.getTheater);
    const getRecording = deps.getRecording ?? (s ? () => s.recording : act.getRecording);
    const getLastCompletedReplay = deps.getLastCompletedReplay ?? (s ? () => s.lastCompletedReplay : act.getLastCompletedReplay);
    const getLastSaved = deps.getLastSaved ?? (s ? () => s.lastSaved : act.getLastSaved);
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
    let renderedReplayLog = null;
    const deletedReplays = [];
    const sessionReplays = [];
    let nextSessionReplayId = -1;
    const isSessionId = id => typeof id === 'number' && id < 0;

    function syncStatsTableScroll() {
      const wrap = $('stats-table');
      if (!wrap?.classList) return;
      const overflow = (wrap.scrollWidth || 0) - (wrap.clientWidth || 0);
      wrap.classList.toggle('is-scrolled', (wrap.scrollLeft || 0) > 2);
      wrap.classList.toggle('can-scroll-right', overflow > 2 && (wrap.scrollLeft || 0) < overflow - 2);
    }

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

    function updateStatsRinkWidth() {
      const rw = $('rink')?.getBoundingClientRect().width || 1000;
      $('stats-dialog').style.setProperty('--rink-w', `${rw}px`);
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

    function statsEventText(event, names) {
      const entries = getFieldView().entries;
      const name = i => entries[i]?.model.parts.fullName;
      const actor = event.actor === null ? names[event.team] : name(event.actor);
      const target = event.target == null ? '' : ` to ${name(event.target)}`;
      return `${statsEventLabel(event)} · ${actor}${target}`;
    }

    function showStatsTab(ctx) {
      const log = ctx.tab === 'log';
      $('stats-box').hidden = log;
      $('stats-log').hidden = !log;
      $('stats-box-tab').setAttribute('aria-pressed', String(!log));
      $('stats-log-tab').setAttribute('aria-pressed', String(log));
      if (log) renderGameLog(ctx);
    }

    const REPLAY_PORTRAIT_SIZE = 48;

    function toBlobUrl(dataUrl, mime, objectUrls) {
      if (typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function' || typeof atob !== 'function') return null;
      const comma = dataUrl.indexOf(',');
      if (comma < 0) return null;
      try {
        const bin = atob(dataUrl.slice(comma + 1));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        objectUrls.push(url);
        return url;
      } catch {
        return null;
      }
    }

    function getReplayPortraits(th, fieldView, skaters) {
      if (th.portraits?.urls) return th.portraits.urls;
      const objectUrls = [];
      const skaterCount = th.layout?.skaters ?? fieldView.entries.length;
      const urls = fieldView.entries.slice(0, skaterCount).map((entry, idx) => {
        const sprite = skaters?.[idx]?.querySelector?.('canvas');
        if (sprite && fieldView.entries[idx] === entry) {
          try {
            let dataUrl = null;
            const small = document.createElement?.('canvas');
            const ctx2d = small?.getContext?.('2d');
            if (ctx2d) {
              small.width = small.height = REPLAY_PORTRAIT_SIZE;
              ctx2d.drawImage(sprite, 0, 0, REPLAY_PORTRAIT_SIZE, REPLAY_PORTRAIT_SIZE);
              dataUrl = small.toDataURL('image/png');
            } else {
              dataUrl = sprite.toDataURL('image/png');
            }
            return toBlobUrl(dataUrl, 'image/png', objectUrls) || dataUrl;
          } catch {}
        }
        const svg = new XMLSerializer().serializeToString(ubuRender(entry.model, 'stats-portrait'));
        if (typeof Blob === 'function' && typeof URL?.createObjectURL === 'function') {
          try {
            const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
            objectUrls.push(url);
            return url;
          } catch {}
        }
        return `data:image/svg+xml,${encodeURIComponent(svg)}`;
      });
      th.portraits = { urls, objectUrls };
      return urls;
    }

    function releaseReplayPortraits(th) {
      const cached = th?.portraits;
      if (!cached) return;
      th.portraits = null;
      if (typeof URL?.revokeObjectURL === 'function') {
        for (const url of cached.objectUrls || []) {
          try { URL.revokeObjectURL(url); } catch {}
        }
      }
    }

    function renderGameLog(ctx) {
      const stats = getStatsForContext(ctx);
      const isReplay = ctx.type === 'replay';
      if (isReplay) {
        if (renderedReplayLog && renderedReplayLog.theater === ctx.theater && renderedReplayLog.stats === stats) {
          renderedReplayLog.attach(ctx);
          return;
        }
      } else {
        renderedReplayLog = null;
      }
      let currentCtx = ctx;
      const { events, rounds, trails, seat } = stats;
      const fieldView = getFieldView(), skaters = getSkaters();
      const roundName = round => round.team === null ? 'Unscored' : `${currentCtx.names[round.team]} #${round.score}`;
      const filters = $('stats-rounds');
      filters.replaceChildren();
      for (const [index, label] of ['ALL', ...rounds.map(roundName)].entries()) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        const team = rounds[index - 1]?.team;
        if (team != null) button.dataset.team = team;
        button.onclick = () => { currentCtx.round = index - 1; updateLog(); };
        filters.append(button);
      }
      const map = $('stats-map'), detail = $('stats-map-detail'), log = $('stats-events');
      const rink = stats.rink ?? ububallMatch.physics(P, getFieldView().rules).rink;
      const frame = rink.frame;
      const mapLeft = frame.x, mapTop = Math.max(frame.y, rink.top - 12);
      map.width = Math.ceil(frame.w);
      map.height = Math.ceil(Math.min(frame.y + frame.h, rink.bottom + 12) - mapTop);
      const highlights = $('stats-highlights');
      const g = map.getContext('2d');
      const colors = getThemeColors();
      const { home, away, text } = colors;
      const rows = new Map();
      const layout = stats.simLayout || ububallMatch.rosterLayout(fieldView.rules);
      const viewLeft = stats.counts ? stats.counts[0] : (seat ? layout.counts[1] : layout.counts[0]);
      const skatersCount = layout.skaters, totalBodies = layout.total;
      const stride = totalBodies * 2, ballOffset = skatersCount * 2;
      const portraits = isReplay
        ? getReplayPortraits(currentCtx.theater, fieldView, skaters)
        : (currentCtx.portraits ??= fieldView.entries.slice(0, skatersCount).map((entry, idx) => {
          const sprite = skaters?.[idx]?.querySelector?.('canvas');
          if (sprite && fieldView.entries[idx] === entry) {
            try { return sprite.toDataURL('image/png'); } catch {}
          }
          const svg = new XMLSerializer().serializeToString(ubuRender(entry.model, 'stats-portrait'));
          return `data:image/svg+xml,${encodeURIComponent(svg)}`;
        }));
      function pill(index) {
        const player = document.createElement('span'), image = document.createElement('img');
        player.className = 'stats-player';
        player.dataset.team = index < viewLeft ? 0 : 1;
        image.alt = '';
        image.src = portraits[index];
        const front = fieldView.entries[index].model.edition?.front;
        if (front) root.ubuRender.sprite(fieldView.entries[index].model, 64).then(src => {
          if (src) { image.src = src; image.style.borderRadius = '50%'; }
        });
        player.append(image, fieldView.entries[index].model.parts.fullName);
        return player;
      }
      let visible, shown, hovered = null, preview = [], marked = [];
      let renderedRound = null, renderedHighlights = null, hasRenderedRows = false;
      currentCtx.pinned ??= [];
      const active = event => currentCtx.round == null || currentCtx.round < 0 || event.round === currentCtx.round;
      const radius = event => event.type === 'Goal' ? 11 : STATS_MAJOR.has(event.type) ? 8 : 4;
      function drawMap() {
        const currentColors = getThemeColors();
        g.resetTransform();
        g.clearRect(0, 0, map.width, map.height);
        g.translate(-mapLeft, -mapTop);
        drawRinkSurface(g, currentColors, rink);
        if (marked.length || currentCtx.ballTrail || currentCtx.ubuTrails) {
          g.save();
          if (seat) g.transform(-1, 0, 0, -1, 2 * rink.cx, 2 * rink.cy);
          g.lineCap = g.lineJoin = 'round';
          for (let i = 0; i < totalBodies; i++) {
            const isBall = i === skatersCount;
            if (isBall ? !currentCtx.ballTrail : !currentCtx.ubuTrails) continue;
            g.strokeStyle = isBall ? text : ((i < layout.counts[0]) !== Boolean(seat) ? home : away);
            g.globalAlpha = isBall ? 0.8 : 0.45;
            g.lineWidth = isBall ? 3 : 2;
            g.beginPath();
            for (const trail of trails) {
              if (!active(trail)) continue;
              const { samples } = trail, start = i * 2;
              g.moveTo(samples[start], samples[start + 1]);
              for (let n = start + stride; n < samples.length; n += stride) g.lineTo(samples[n], samples[n + 1]);
            }
            g.stroke();
          }
          for (const event of marked) {
            if (!event.path) continue;
            const { from, to } = event.path;
            g.strokeStyle = event.team === 0 ? home : away;
            g.globalAlpha = 1;
            g.lineWidth = 4;
            g.beginPath();
            for (let i = from.turnIndex; i <= to.turnIndex; i++) {
              const { startTick, endTick, samples } = trails[i];
              if (i === from.turnIndex) g.moveTo(from.x, from.y);
              else g.moveTo(samples[ballOffset], samples[ballOffset + 1]);
              for (let n = ballOffset + stride, k = 1; n < samples.length; n += stride, k++) {
                const tick = Math.min(endTick, startTick + k * 8);
                if (tick > from.tick && tick < to.tick) g.lineTo(samples[n], samples[n + 1]);
              }
              if (i === to.turnIndex) g.lineTo(to.x, to.y);
            }
            g.stroke();
            g.fillStyle = g.strokeStyle;
            g.beginPath();
            g.arc(to.x, to.y, 3, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        }
        for (const layer of [shown.filter(event => !active(event)), visible.filter(event => !STATS_MAJOR.has(event.type)), visible.filter(event => STATS_MAJOR.has(event.type))]) {
          for (const event of layer) {
            g.globalAlpha = !active(event) ? 0.13 : STATS_MAJOR.has(event.type) ? 1 : 0.65;
            g.fillStyle = event.team === 0 ? home : away;
            g.beginPath();
            g.arc(event.x, event.y, radius(event), 0, Math.PI * 2);
            g.fill();
            if (STATS_MAJOR.has(event.type)) {
              g.strokeStyle = text;
              g.lineWidth = event.type === 'Goal' ? 4 : 2;
              g.stroke();
            }
          }
        }
        g.globalAlpha = 1;
        for (const event of marked) {
          g.strokeStyle = text;
          g.lineWidth = 3;
          g.beginPath();
          g.arc(event.x, event.y, radius(event) + 6, 0, Math.PI * 2);
          g.stroke();
        }
      }
      function updateMarks() {
        for (const event of marked) rows.get(event)?.classList.remove('highlighted');
        marked = [...new Set([...currentCtx.pinned, ...preview])];
        for (const event of marked) rows.get(event)?.classList.add('highlighted');
        drawMap();
      }
      function pin(events) {
        const same = events.length === currentCtx.pinned.length && events.every((event, i) => event === currentCtx.pinned[i]);
        currentCtx.pinned = same ? [] : events;
        updateMarks();
      }
      function updateLog() {
        const nextRound = currentCtx.round ?? -1;
        const nextHighlights = Boolean(currentCtx.highlights);
        [...filters.children].forEach((button, i) => button.setAttribute('aria-pressed', String(i - 1 === nextRound)));
        highlights.setAttribute('aria-pressed', String(nextHighlights));
        highlights.textContent = nextHighlights ? 'Highlights only' : 'All events';
        const reuseRows = isReplay && hasRenderedRows && renderedRound === nextRound && renderedHighlights === nextHighlights;
        if (!reuseRows) {
          shown = nextHighlights ? events.filter(event => STATS_MAJOR.has(event.type)) : events;
          visible = shown.filter(active);
        }
        currentCtx.pinned = currentCtx.pinned.filter(event => visible.includes(event));
        preview = [];
        hovered = null;
        detail.textContent = 'Hover to preview. Click to pin or unpin.';
        if (reuseRows) {
          updateMarks();
          return;
        }
        rows.clear();
        const content = document.createDocumentFragment();
        if (!visible.length) {
          const empty = document.createElement('p');
          empty.textContent = currentCtx.type === 'pause' && !events.length ? 'Events appear here after the first completed turn.' : 'No events in this selection.';
          content.append(empty);
        }
        let currentRound = -1, list;
        for (const event of visible) {
          if (event.round !== currentRound) {
            currentRound = event.round;
            const heading = document.createElement('h3');
            heading.textContent = roundName(rounds[currentRound]);
            list = document.createElement('ol');
            list.className = 'stats-events';
            content.append(heading, list);
          }
          const row = document.createElement('li'), time = document.createElement(currentCtx.theater ? 'button' : 'span');
          row.classList.toggle('major', STATS_MAJOR.has(event.type));
          row.tabIndex = 0;
          const markRow = () => { preview = [event]; updateMarks(); };
          const unmarkRow = () => {
            if (preview[0] === event) { preview = []; updateMarks(); }
          };
          row.onpointerenter = markRow;
          row.onpointerleave = () => { if (!row.contains(document.activeElement)) unmarkRow(); };
          row.addEventListener('focusin', markRow);
          row.addEventListener('focusout', focus => {
            if (!row.contains(focus.relatedTarget) && !row.matches(':hover')) unmarkRow();
          });
          row.onclick = click => {
            if (!click.target.closest('button')) pin([event]);
          };
          row.onkeydown = key => {
            if (key.target === row && (key.key === 'Enter' || key.key === ' ')) {
              key.preventDefault();
              pin([event]);
            }
          };
          time.className = 'stats-event-time';
          time.textContent = statsEventTime(event, P.DT);
          if (currentCtx.theater) {
            time.type = 'button';
            time.onclick = () => {
              const th = currentCtx.theater;
              $('stats-dialog').close();
              th.paused = true;
              seekReplay(event.tick, th, event.turnIndex);
            };
          }
          const entry = document.createElement('span');
          entry.className = 'stats-event-entry';
          entry.append(statsEventLabel(event), event.actor === null ? document.createElement('span') : pill(event.actor));
          if (event.actor === null) entry.lastChild.textContent = currentCtx.names[event.team];
          if (event.target != null) entry.append(gameUi.icon('arrow-narrow-right'), pill(event.target));
          row.append(time, entry);
          rows.set(event, row);
          list.append(row);
        }
        if (isReplay) {
          if (log.childElementCount) log.scrollTop = 0;
          log.replaceChildren(content);
        } else {
          log.replaceChildren(content);
          log.scrollTop = 0;
        }
        renderedRound = nextRound;
        renderedHighlights = nextHighlights;
        hasRenderedRows = true;
        updateMarks();
      }
      function inspectMark(pointer) {
        const rect = map.getBoundingClientRect();
        const x = mapLeft + (pointer.clientX - rect.left) * map.width / rect.width;
        const y = mapTop + (pointer.clientY - rect.top) * map.height / rect.height;
        const hitRadius = 12 * map.width / rect.width;
        let closest = null, distance = hitRadius;
        for (const event of visible) {
          const dx = event.x - x;
          if (Math.abs(dx) > distance) continue;
          const gap = Math.hypot(dx, event.y - y);
          if (gap <= distance) { closest = event; distance = gap; }
        }
        if (closest !== hovered || pointer.type === 'click') {
          hovered = closest;
          preview = closest ? visible.filter(event =>
            Math.hypot(event.x - closest.x, event.y - closest.y) <= radius(event) + radius(closest)
          ) : [];
          detail.textContent = preview.length ? preview.map(event => `${statsEventText(event, currentCtx.names)} · ${statsEventTime(event, P.DT)}`).join('\n') : 'Hover to preview. Click to pin or unpin.';
          if (pointer.type === 'click') {
            pin(preview);
            const row = rows.get(preview[0]);
            if (row) {
              const viewport = log.getBoundingClientRect(), bounds = row.getBoundingClientRect();
              log.scrollTo({ top: log.scrollTop + bounds.top - viewport.top - (log.clientHeight - bounds.height) / 2, behavior: 'smooth' });
            }
          } else {
            updateMarks();
          }
        }
      }
      map.onpointermove = inspectMark;
      map.onclick = inspectMark;
      map.onpointerleave = () => {
        hovered = null;
        preview = [];
        updateMarks();
        detail.textContent = 'Hover to preview. Click to pin or unpin.';
      };
      highlights.onclick = () => { currentCtx.highlights = !currentCtx.highlights; updateLog(); };
      const syncTrailControls = [];
      for (const [id, key, label] of [['stats-ball-trail', 'ballTrail', 'ball trail'], ['stats-ubu-trails', 'ubuTrails', 'ubu trails']]) {
        const button = $(id);
        const update = () => {
          button.setAttribute('aria-pressed', String(Boolean(currentCtx[key])));
          button.textContent = `${currentCtx[key] ? 'Hide' : 'Show'} ${label}`;
        };
        syncTrailControls.push(update);
        update();
        button.onclick = () => {
          currentCtx[key] = !currentCtx[key];
          update();
          drawMap();
        };
      }
      updateLog();
      if (isReplay) {
        let lastAttachedCtx = currentCtx;
        renderedReplayLog = {
          theater: currentCtx.theater,
          stats,
          attach(nextCtx) {
            if (nextCtx === lastAttachedCtx) return;
            currentCtx = nextCtx;
            currentCtx.pinned ??= [];
            lastAttachedCtx = nextCtx;
            for (const update of syncTrailControls) update();
            const willReuse = hasRenderedRows && renderedRound === (currentCtx.round ?? -1) && renderedHighlights === Boolean(currentCtx.highlights);
            updateLog();
            if (willReuse) {
              const resetScroll = () => {
                if (activeStatsContext === nextCtx && !$('stats-log')?.hidden) log.scrollTop = 0;
              };
              if (typeof scheduleRaf === 'function') scheduleRaf(resetScroll);
              else resetScroll();
            }
          }
        };
      }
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
      updateStatsRinkWidth();
      $('stats-title').textContent = ctx.theater?.replay?.final?.winner === null ? 'Game stats · Draw' : 'Game stats';
      $('stats-watch-replay').hidden = true;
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
      if (renderedReplayLog && (!th || renderedReplayLog.theater === th)) {
        releaseReplayPortraits(renderedReplayLog.theater);
        renderedReplayLog = null;
        $('stats-events')?.replaceChildren?.();
        $('stats-rounds')?.replaceChildren?.();
      }
      if (th) releaseReplayPortraits(th);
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
      if (activeStatsContext?.type === 'replay' && activeStatsContext.theater === th && $('stats-dialog')?.open) {
        renderStats(activeStatsContext);
        syncStatsTableScroll();
      }
    }

    function failReplayStats(th, job, error) {
      if (job.cancelled || error?.cancelled || getTheater() !== th || th.statsJob !== job) return;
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
      showStatsStatus(ctx, { message: 'Calculating replay stats…', busy: true });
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
      showStatsStatus(ctx, { message: 'Calculating replay stats…', busy: true });
      client.compute(th.replay).then(
        rawStats => completeReplayStats(th, job, rawStats),
        error => failReplayStats(th, job, error)
      );
    }

    function renderStats(ctx = activeStatsContext) {
      if (!ctx) return;
      activeStatsContext = ctx;
      clearStatsStatus();
      updateStatsRinkWidth();

      const s = getStatsForContext(ctx);
      const isGame = ctx.type === 'game';
      const online = getOnline(), scores = getScores(), fieldView = getFieldView();
      const names = [$('home-label').textContent, $('opponent-label').textContent];
      ctx.names = names;
      showStatsTab(ctx);

      const replayFinal = ctx.theater?.replay?.final;
      const matchDraw = replayFinal ? replayFinal.winner === null : isGame &&
        (online?.active ? online.state.game?.phase === 'over' && online.state.winner === null : getPhase() === 'over' && scores[0] === scores[1]);
      $('stats-title').textContent = matchDraw ? 'Game stats · Draw' : 'Game stats';
      $('stats-watch-replay').hidden = !isGame || online?.active;

      const honoursEl = $('stats-honours');
      if (isGame && (!online?.active || online.state.game.winner != null)) {
        const { tally: t, scores: sc } = viewTally();
        const w = sc[0] === sc[1] ? null : sc[0] > sc[1] ? 0 : 1;
        const h = ububallMatch.honours(t, sc, w);
        honoursEl.textContent = [h.comeback && 'Comeback from 3 down!', h.shutout && 'Shutout!'].filter(Boolean).join(' ');
        honoursEl.hidden = !honoursEl.textContent;
      } else {
        honoursEl.textContent = '';
        honoursEl.hidden = true;
      }

      let winner = null;
      if (isGame) {
        winner = online?.active
          ? online.state.winner ?? null
          : (scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1);
      } else if (ctx.theater?.replay?.final) {
        const fin = ctx.theater.replay.final;
        winner = fin.winner == null ? null : (ctx.theater.seat ? 1 - fin.winner : fin.winner);
      } else {
        winner = scores[0] > scores[1] ? 0 : scores[1] > scores[0] ? 1 : null;
      }

      if (ububallMatch.victoryActive(fieldView.rules)) {
        const replay = ctx.theater?.replay, turn = ctx.theater ? replay?.turns[ctx.theater.index] : null;
        const game = online?.active ? online.state.game : null, live = deps.state ?? deps.session;
        const elapsed = turn ? (turn.progress?.clock ?? 0) + ctx.theater.tick : game?.clock ?? live?.matchTicks ?? 0;
        const count = turn ? turn.turn - (ctx.theater.tick < turn.ticks ? 1 : 0) : game ? game.turn - 1 : Math.max(0, (live?.turn ?? 1) - (getPhase() === 'over' || getPhase() === 'goal' ? 0 : 1));
        const status = ububallMatch.victoryLabels(fieldView.rules, scores, elapsed, count,
          turn?.progress?.overtime ?? game?.overtime ?? live?.matchOvertime,
          replayFinal ?? (getPhase() === 'over' ? { winner } : null));
        honoursEl.textContent = [...status, honoursEl.textContent].filter(Boolean).join(' · ');
        honoursEl.hidden = !honoursEl.textContent;
      }
      const mvp = matchMvp(s);

      const table = document.createElement('table'), head = table.createTHead().insertRow();
      const headers = ['', 'Ubu', 'Goals', 'Assists', 'Shots on goal', 'Saves', 'Checks', 'Touches', 'Passes', 'Top shot', 'Distance', 'Fouls'];
      for (const label of headers) {
        const th = document.createElement('th');
        th.textContent = label;
        head.append(th);
      }

      const rows = table.createTBody();
      const viewLeft = s.counts ? s.counts[0] : ububallMatch.rosterLayout(fieldView.rules).counts[0];
      const skaterCount = s.goals.length;
      fieldView.entries.slice(0, skaterCount).forEach((entry, i) => {
        const team = i < viewLeft ? 0 : 1;
        const isWinner = winner !== null && team === winner;
        const row = rows.insertRow();
        row.className = `team-${team}`;

        const trophyCell = row.insertCell();
        trophyCell.className = `col-trophy${isWinner ? ` team-${team}-win` : ''}`;
        if (isWinner) trophyCell.append(gameUi.icon('trophy'));

        const nameCell = row.insertCell();
        nameCell.className = `col-name team-${team}`;
        const nameSpan = document.createElement('span');
        nameSpan.className = 'ubu-name';
        nameSpan.textContent = entry.model.parts.fullName;
        nameCell.append(nameSpan);
        if (i === mvp) {
          const badge = document.createElement('span');
          badge.className = 'mvp-badge';
          badge.textContent = 'MVP';
          nameCell.append(' ', badge);
        }

        const values = [
          s.goals[i],
          s.assists[i],
          s.shots?.[i] || 0,
          s.saves[i],
          s.checks?.[i] || 0,
          s.touches[i],
          s.passes[i],
          s.topShot[i] ? Math.round(s.topShot[i]) : '–',
          (s.skated[i] / (s.rink ? s.rink.right - s.rink.left : getFieldView().rules.settings.rink.width)).toFixed(1),
          s.cards[i]
        ];
        for (const val of values) {
          row.insertCell().textContent = val;
        }
      });
      $('stats-table').replaceChildren(table);
      syncStatsTableScroll();

      const totalControl = s.control[0] + s.control[1] || 1;
      $('stats-control').replaceChildren(...[0, 1].map(team => {
        const part = document.createElement('span');
        part.className = team ? 'away' : 'home';
        part.style.flexGrow = String(s.control[team] || 0.001);
        part.textContent = `${names[team]} ${Math.round(s.control[team] / totalControl * 100)}%`;
        return part;
      }));

      const totalSide = s.side[0] + s.side[1] || 1;
      $('stats-side').replaceChildren(...[0, 1].map(team => {
        const part = document.createElement('span');
        part.className = team ? 'away' : 'home';
        part.style.flexGrow = String(s.side[team] || 0.001);
        part.textContent = `${names[team]} ${Math.round(s.side[team] / totalSide * 100)}%`;
        return part;
      }));

      $('stats-note').textContent = "Top shot is the ball speed off that ubu's fastest touch. Distance is in rink lengths. Shots on goal include goals, saved attempts and high-power strikes off the post. Checks are hard hits inflicting daze or stuns. Fouls are yellow cards.";
    }

    function openMatchStats(type) {
      if (type === 'replay') {
        const th = getTheater();
        if (!th || th.exporting) return;
        th.paused = true;
        th.steps = 0;
        updateReplayBar();
        const ctx = { type: 'replay', theater: th };
        if (th.stats) {
          renderStats(ctx);
          if (!$('stats-dialog').open) $('stats-dialog').showModal();
          syncStatsTableScroll();
          return;
        }
        if (th.statsJob && !th.statsJob.cancelled) {
          showStatsStatus(ctx, { message: 'Calculating replay stats…', busy: true });
        } else {
          startReplayStatsWorker(th, ctx);
        }
        if (!$('stats-dialog').open) $('stats-dialog').showModal();
        return;
      }
      const replay = type === 'pause' && getPhase() !== 'over' ? getRecording() : getLastCompletedReplay();
      renderStats({ type, replay });
      if (!$('stats-dialog').open) $('stats-dialog').showModal();
      syncStatsTableScroll();
    }

    function openStats() {
      openMatchStats('replay');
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

    function replaysNote(problem = '', notice = '') {
      $('replays-note').textContent = problem || notice || `Your latest ${ububallReplay.KEEP} matches are kept automatically. Pinned and imported replays stay for the current version until you delete them.`;
      $('replays-note').classList.toggle('problem', Boolean(problem));
    }

    async function openReplay(id) {
      if (getOnline()?.active) { replaysNote('Leave your online match to watch a replay.'); return; }
      if (matchInProgress() && !getTheater() && !await gameUi.confirm({ title: 'Watch replay?', message: 'Watching a replay ends your current match.', confirmLabel: 'Watch replay' })) return;
      try {
        const entry = isSessionId(id) ? sessionReplays.find(e => e.id === id) : await replayStore.get(id);
        if (!entry?.file) throw new Error('This replay is no longer available.');
        const replay = await ububallReplay.read(entry.file);
        if ($('replays-dialog').open) $('replays-dialog').close();
        if (matchInProgress()) finishCpuMatch();
        closeFirstTurnGuide();
        watchReplay(replay, entry.file);
      } catch (error) { replaysNote(error.message); }
    }

    function iconButton(name, label, run, className = 'icon-button') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.title = label;
      button.setAttribute('aria-label', label);
      button.onclick = run;
      button.append(gameUi.icon(name));
      return button;
    }

    // Renaming rewrites the file too, so an export carries the name.
    async function renameReplay(entry, title) {
      const replay = await ububallReplay.read(entry.file);
      const updated = { ...entry, title, file: await ububallReplay.write({ ...replay, title }) };
      if (isSessionId(entry.id)) {
        const idx = sessionReplays.findIndex(e => e.id === entry.id);
        if (idx >= 0) sessionReplays[idx] = updated;
        return;
      }
      await replayStore.put(updated);
    }

    // The library: pinned first, then newest first. Replays from another physics or file version can
    // never play again (see P.VERSION), so they are removed.
    async function openReplays() {
      deletedReplays.length = 0;
      replaysNote();
      if (!$('replays-dialog').open) $('replays-dialog').showModal();
      await listReplays();
    }

    async function listReplays(problem = '') {
      const list = $('replays-list');
      let entries = [], storageUnavailable = false;
      try {
        entries = await replayStore.all();
        // Saved replays stay while this version can still play them: the same physics, in this format or the one before.
        const stale = entries.filter(e => e.physics !== P.VERSION || (e.format !== ububallReplay.DESIGN_FORMAT && e.format !== ububallReplay.EXPRESSION_FORMAT && e.format !== ububallReplay.EDITION_FORMAT && e.format !== ububallReplay.FORMAT && e.format !== ububallReplay.LEGACY_FORMAT));
        if (stale.length) await Promise.all(stale.map(e => replayStore.remove(e.id)));
        entries = entries.filter(e => !stale.includes(e)).sort((a, b) => b.pinned - a.pinned || b.id - a.id);
      } catch {
        storageUnavailable = true;
        entries = [];
      }
      const allEntries = [...sessionReplays, ...entries];
      replaysNote(
        problem,
        storageUnavailable ? 'Replays cannot be saved in this browser. Imported .ububall files stay available for this session.' : ''
      );
      const undo = $('replays-undo'), last = deletedReplays.at(-1);
      undo.classList.toggle('idle', !last);
      if (last) undo.querySelector('span').textContent = last.title ? `Deleted “${last.title}”.` : `Deleted a ${last.clip ? 'clip' : 'replay'}.`;
      const empty = Object.assign(document.createElement('li'), {
        className: 'replays-empty',
        textContent: storageUnavailable ? 'No imported replays yet. Import a .ububall file to watch it in this session.' : 'No replays yet. Matches are saved here automatically.'
      });
      list.replaceChildren(...(allEntries.length ? allEntries.map(replayItem) : [empty]));
    }

    function replayItem(e) {
      const names = e.seat ? [...e.names].reverse() : e.names;
      const sc = e.seat ? [...e.scores].reverse() : e.scores;
      const score = `${names[0]} ${sc[0]}–${sc[1]} ${names[1]}`;
      const item = document.createElement('li'), heading = document.createElement('div'), name = document.createElement('strong'), meta = document.createElement('small');
      item.classList.toggle('pinned', Boolean(e.pinned));
      heading.className = 'replay-heading';
      name.textContent = e.title || score;
      meta.textContent = [
        e.title && score,
        // Format 6 entries name their rules by match mode.
        e.clip ? 'Clip' : e.rulesName ?? ububallMatch.modeName(e.mode),
        new Date(e.recorded).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
        `${e.turns} turn${e.turns === 1 ? '' : 's'}`,
        e.draw && 'Draw',
        !e.clip && !e.final && 'Unfinished',
        e.ephemeral && 'Session only'
      ].filter(Boolean).join(' · ');
      const pin = isSessionId(e.id) ? null : iconButton('pin', e.pinned ? 'Unpin' : 'Pin', async () => {
        try { await replayStore.put({ ...e, pinned: !e.pinned }); listReplays(); } catch (error) { replaysNote(error.message); }
      });
      if (pin) pin.setAttribute('aria-pressed', String(Boolean(e.pinned)));
      const rename = () => {
        const input = Object.assign(document.createElement('input'), { value: e.title || '', maxLength: ububallReplay.MAX_TITLE, placeholder: score, className: 'replay-name' });
        input.setAttribute('aria-label', 'Replay name');
        heading.replaceWith(input); input.focus(); input.select();
        let done = false;
        const finish = async save => {
          if (done) return;
          done = true;
          const title = input.value.trim() || null;
          let message = '';
          try { if (save && title !== e.title) await renameReplay(e, title); } catch (error) { message = error.message; }
          listReplays(message);
        };
        input.onkeydown = event => {
          if (event.key === 'Enter') finish(true);
          else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
        };
        input.onblur = () => finish(true);
      };
      // Watch leads the row; the name carries its own small rename button.
      heading.append(name, iconButton('edit', 'Rename', rename, 'icon-button replay-rename'));
      const actions = document.createElement('div');
      actions.className = 'replay-actions';
      actions.append(
        ...(pin ? [pin] : []),
        iconButton('download', 'Export .ububall', () => downloadReplay(e.file, e.recorded, e.title)),
        iconButton('trash', 'Delete', async () => {
          try {
            if (isSessionId(e.id)) {
              const idx = sessionReplays.findIndex(itemEntry => itemEntry.id === e.id);
              if (idx >= 0) sessionReplays.splice(idx, 1);
            } else {
              await replayStore.remove(e.id);
            }
            deletedReplays.push(e);
            listReplays();
          } catch (error) { replaysNote(error.message); }
        })
      );
      item.append(iconButton('play', 'Watch', () => openReplay(e.id), 'icon-button primary replay-watch'), heading, meta, actions);
      return item;
    }

    function bindEvents() {
      $('stats-box-tab').onclick = () => { if (activeStatsContext && !isStatsPending(activeStatsContext)) { activeStatsContext.tab = 'box'; showStatsTab(activeStatsContext); } };
      $('stats-log-tab').onclick = () => { if (activeStatsContext && !isStatsPending(activeStatsContext)) { activeStatsContext.tab = 'log'; showStatsTab(activeStatsContext); } };
      $('replay-stats').onclick = openStats;
      $('stats-close').onclick = () => $('stats-dialog').close();
      if ($('stats-retry')) $('stats-retry').onclick = () => {
        const th = getTheater();
        if (!th || activeStatsContext?.type !== 'replay' || activeStatsContext.theater !== th) return;
        if (th.stats) { renderStats(activeStatsContext); syncStatsTableScroll(); return; }
        startReplayStatsWorker(th, activeStatsContext);
      };
      if ($('stats-fallback')) $('stats-fallback').onclick = () => {
        const th = getTheater();
        if (!th || activeStatsContext?.type !== 'replay' || activeStatsContext.theater !== th) return;
        if (th.stats) { renderStats(activeStatsContext); syncStatsTableScroll(); return; }
        startReplayStatsSync(th, activeStatsContext);
      };
      $('stats-watch-replay').onclick = async () => {
        const id = await getLastSaved();
        if (id) {
          closeSummary();
          openReplay(id);
        }
      };
      $('match-summary').addEventListener('cancel', event => event.preventDefault());
      $('summary-stats').onclick = () => openMatchStats('game');
      $('summary-play-again').onclick = () => {
        closeSummary();
        act.openSetup();
      };
      $('summary-rematch').onclick = () => {
        const online = getOnline();
        if (online?.active) { online.rematch(); return; }
        closeSummary();
        act.rematch();
      };
      $('summary-leave').onclick = async () => {
        const online = getOnline();
        if (online?.active && !await online.leave()) return;
        closeSummary();
        exitMatchMode();
        if (history.state?.match) history.back();
      };
      addEventListener('resize', () => { updateStatsRinkWidth(); syncStatsTableScroll(); });
      $('stats-table')?.addEventListener?.('scroll', syncStatsTableScroll, { passive: true });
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
      $('replays-undo').lastChild.append('Undo');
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
      $('replays-open').onclick = openReplays;
      $('replays-close').onclick = () => $('replays-dialog').close();
    }

    return {
      replayStats,
      transformReplayStats,
      cancelReplayStats,
      updateStatsRinkWidth,
      getStatsForContext,
      showStatsTab,
      renderGameLog,
      renderStats,
      openMatchStats,
      openStats,
      downloadReplay,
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
