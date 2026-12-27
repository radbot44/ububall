'use strict';
/* Counts recorded matches, and opens the newspaper (ububall-paper.js) on one: the match in play, the one just finished, the
   replay on screen, or one off the wall of replays. */
const ububallStats = (() => {
  const { inView, endScores, winnerOf, deficitOf, endingOf, eventKey, matchMvp, awards, plural } = ububallAnalysis;
  const NUMBERS = ['goals', 'assists', 'shots', 'saves', 'bigSaves', 'checks', 'touches', 'passes', 'topShot', 'skated', 'cards'];

  function createStatsController({ $, state, theater, paper, viewTally }) {
    // ---- One worker does the counting, and stays for the next match ----
    let worker = null, lastId = 0;
    const waiting = new Map(), known = new WeakMap(), counted = new WeakMap();
    function ask(replay) {
      return new Promise((resolve, reject) => {
        const id = ++lastId;
        waiting.set(id, { resolve, reject });
        try {
          if (!worker) {
            worker = new Worker('ububall-stats-worker.js');
            worker.onmessage = ({ data }) => {
              const job = waiting.get(data.id);
              waiting.delete(data.id);
              if (data.stats) job?.resolve(data.stats); else job?.reject(new Error(data.error));
            };
            worker.onerror = worker.onmessageerror = () => {
              worker.terminate();
              worker = null;
              for (const job of waiting.values()) job.reject(new Error('The stats worker stopped.'));
              waiting.clear();
            };
          }
          worker.postMessage({ id, replay });
        } catch (error) { waiting.delete(id); reject(error); }
      });
    }
    // A match is counted as the server played it. This puts the numbers in the order, and the way round, that it is shown.
    function shown(s, { seat, rules }) {
      const layout = ububallMatch.rosterLayout(rules), { onlineOrder, viewIndex } = ububallPlayback;
      const { rink } = ububallMatch.physics(ububallPhysics, ububallMatch.rulesForSeat(rules, seat));
      Object.assign(s, { seat, simLayout: layout, rink, counts: seat ? [...layout.counts].reverse() : [...layout.counts] });
      for (const key of NUMBERS) s[key] = onlineOrder(s[key], seat, layout);
      if (!seat) return s;
      s.control.reverse(); s.side.reverse();
      for (const round of s.rounds) if (round.team !== null) round.team = 1 - round.team;
      for (const e of s.events) {
        if (e.actor !== null) e.actor = viewIndex(e.actor, seat, layout);
        if (e.target != null) e.target = viewIndex(e.target, seat, layout);
        if (e.closest) e.closest.defender = viewIndex(e.closest.defender, seat, layout);
        if (e.team !== null) e.team = 1 - e.team;
        e.x = 2 * rink.cx - e.x; e.y = 2 * rink.cy - e.y;
      }
      return s;
    }
    // Everyone who asks about a recording gets the same numbers, counted once. Without a worker it is counted here.
    function read(replay) {
      if (!known.has(replay)) {
        const job = ask(replay).catch(() => ububallReplay.stats(replay)).then(s => shown(s, replay));
        known.set(replay, job);
        job.then(s => counted.set(replay, s), () => known.delete(replay));
      }
      return known.get(replay);
    }

    // ---- The match a page is about, and where its reader left off ----
    const kept = new WeakMap();
    function place(match) {
      if (!match) return {};
      if (!kept.has(match)) kept.set(match, {});
      return kept.get(match);
    }
    function finished(match, watch) {
      const { s, tm, t, winner, forfeit, counts, turns, flags, replay } = match;
      return { ...match, title: '', final: true, view: place(replay || match), deficit: winner == null ? 0 : t.deficit?.[winner] || 0, keep: !s,
        status: () => [forfeit ? 'Forfeit' : 'Final', counts.join('v'), plural(turns, 'turn'), ...flags],
        seek: watch, take: !s && !tm ? index => theater.askTakeOver({ replay, index, begin: () => theater.watchReplay(replay, null) }) : null };
    }
    function recorded(replay, more) {
      const { rules, final, clip, seat } = replay, layout = ububallMatch.rosterLayout(rules), counts = inView(replay, layout.counts), flags = endingOf(replay);
      return { replay, rules, counts, t: null, final: Boolean(final), title: replay.title || '', winner: winnerOf(replay), scores: endScores(replay), names: inView(replay, replay.names), deficit: deficitOf(replay),
        entries: ububallPlayback.onlineOrder(replay.ubus, seat, layout).map((ubu, i) => theater.replayEntry(ubu, i, replay.anonymous, counts[0])), keep: true, view: place(replay),
        status: () => [clip ? 'Clip' : final ? 'Final' : 'Unfinished', counts.join('v'), plural(replay.turns.length, 'turn'), ...flags], ...more };
    }

    // The turns that are over in the match in play.
    function played() {
      const recording = !state.touring && (!state.online?.active || state.recordingOnline) && state.recording, turns = recording?.turns || [];
      return { recording, count: turns.length - (turns.length && !turns.at(-1).ticks ? 1 : 0) };
    }
    const scores = () => ['home-score', 'away-score'].map(id => Number($(id).textContent));
    // The time and turn limits, overtime and how far ahead a side has to be.
    function limits() {
      const { rules } = state.fieldView, game = state.online?.active && state.online.state.game;
      if (!ububallMatch.victoryActive(rules)) return [];
      const clock = game?.clock ?? state.matchTicks ?? 0;
      const turns = game ? game.turn - 1 : Math.max(0, state.turn - (['over', 'goal'].includes(state.phase) ? 0 : 1));
      return ububallMatch.victoryLabels(rules, state.scores, clock, turns, game?.overtime ?? state.matchOvertime);
    }
    let timer = 0;
    function underway() {
      const { rules, entries } = state.fieldView, counts = ububallMatch.rosterLayout(rules).counts, live = Boolean(state.online?.active), now = played(), clock = $('blitz-clock');
      return { live, turnsRead: 0, reading: false, rules, entries, counts, final: false, view: place(now.recording), replay: null, t: viewTally().tally,
        scores: scores(), names: ['home-label', 'opponent-label'].map(id => $(id).textContent), empty: now.count ? '' : 'Plays appear after the first completed turn.',
        status: () => [live ? 'Live' : 'Paused', 'Turn ' + $('turn-label').textContent, !clock.hidden && clock.textContent, ...limits()] };
    }
    // Online play goes on under the page. Another turn joins it once it is over, and once the play on show has been watched.
    function follow(story) {
      if (paper.story !== story) { clearInterval(timer); return; }
      paper.update({ scores: scores() });
      const now = played();
      if (!now.recording || now.count <= story.turnsRead || story.reading || paper.playing()) return;
      const replay = { ...now.recording, turns: now.recording.turns.slice(0, now.count), final: null };
      story.reading = true;
      read(replay).then(stats => {
        if (paper.story !== story || paper.playing()) return;
        story.turnsRead = now.count;
        paper.update({ replay, stats, t: viewTally().tally, empty: '' });
      }, () => { story.turnsRead = now.count; }).finally(() => { story.reading = false; });
    }

    // `kind` is which match: `game`, the one on the poster; `replay`, the one on screen; `pause`, the one in play; or a
    // recording itself. `page`, `event` and `actor` say where to open it.
    function openMatchStats(kind, { match, watch = null, replay = null, page, event, actor } = {}) {
      const th = state.theater;
      let story;
      if (kind === 'replay') {
        if (!th || th.exporting) return;
        th.paused = true;
        th.steps = 0;
        theater.updateReplayBar();
        story = recorded(th.replay, { names: [...th.names], seek: jump, take: index => theater.askTakeOver({ index }) });
      } else if (kind === 'recording') story = recorded(replay, { seek: watch, take: null });
      else story = kind === 'game' ? finished(match, watch) : underway();
      Object.assign(story.view, page && { page }, event && { page: 'log', key: eventKey(event), filter: 'all', sifted: true, round: -1, actor: null }, actor != null && { page: 'front', actor });
      story.stats = story.replay && counted.get(story.replay) || null;
      story.won = story.stats && story.final ? story.won || awards(story.stats, matchMvp(story.stats)) : story.won;
      paper.open(story);
      clearInterval(timer);
      if (kind === 'pause') { follow(story); if (story.live) timer = setInterval(() => follow(story), 250); }
      else if (story.replay && !story.stats) read(story.replay).then(stats => {
        if (paper.story === story) paper.update({ stats, won: story.won || (story.final ? awards(stats, matchMvp(stats)) : null) });
      }, () => { if (paper.story === story) paper.update({ empty: 'This recording could not be read.' }); });
    }
    function jump(event) {
      const th = state.theater;
      paper.close();
      if (!th) return;
      th.paused = true;
      if (th.viewer) th.viewer.jump(event.tick, event.turnIndex); else theater.seekReplay(event.tick, th, event.turnIndex);
    }
    // The viewer marks its film with the plays once they are counted.
    function prepareViewer(th) {
      read(th.replay).then(stats => { if (state.theater === th) { th.stats = stats; th.viewer?.ready(); } }, () => { /* The film goes without its pictures. */ });
    }
    return { read, openMatchStats, openStats: () => openMatchStats(state.theater ? 'replay' : 'pause'), prepareViewer };
  }
  return { createStatsController };
})();
