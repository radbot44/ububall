'use strict';
// The board belongs to the completed match. Replay analysis and moment playback
// only read the recording, never the active rink or online simulation.
const ububallResults = (() => {
  const teams = ['Saffron', 'Amethyst'];
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  function honours(t, mvp) {
    if (mvp == null) return [];
    const facts = [['goals', 'goal'], ['assists', 'assist'], ['saves', 'save'], ['checks', 'check']];
    const line = facts.filter(([key]) => t[key]?.[mvp]).map(([key, unit]) => plural(t[key][mvp], unit));
    const stars = [{ i: mvp, title: 'MVP', detail: line.join(' · ') || 'Top shot ' + Math.round(t.topSpeed[mvp]) }];
    // Each extra award goes to a unique leader, with at most one award per ubu.
    const awards = [
      ['saves', 'Brick wall', 2, n => plural(n, 'save')],
      ['goals', 'Sharpshooter', 2, (n, i) => n + ' of ' + Math.max(n, t.shots?.[i] || 0) + ' shots scored'],
      ['assists', 'Playmaker', 2, n => plural(n, 'assist')],
      ['checks', 'Enforcer', 3, n => plural(n, 'check')],
      ['topSpeed', 'Cannon', 840, n => 'Top shot ' + Math.round(n)]
    ];
    for (const [key, title, min, format] of awards) {
      const values = t[key] || [], high = Math.max(...values), i = values.indexOf(high);
      if (high < min || i !== values.lastIndexOf(high) || stars.some(star => star.i === i)) continue;
      stars.push({ i, title, detail: format(high, i) });
      if (stars.length === 3) break;
    }
    return stars;
  }

  function keyPlays(replay, stats, winner) {
    const events = stats.events.filter(e => e.type === 'Goal' || e.type === 'Save' || (e.type === 'Shot' && e.outcome === 'Post'));
    const plays = events.map(e => {
      const scores = [...replay.turns[e.turnIndex].scores];
      let title = e.label || e.type;
      if (e.type === 'Goal') {
        scores[e.team]++;
        title = scores[0] === scores[1] ? 'Equalizer' : scores[0] + scores[1] === 1 ? 'Opening goal' : 'Goal';
        if (e.actor == null) title = 'Own goal';
      } else if (e.type === 'Shot') title = 'Off the post';
      return { e, title, scores };
    });
    // Reaching the target ends the match immediately. At a time or turn cap
    // the deciding goal is the one beyond the other side's final total.
    if (winner != null) {
      const ending = replay.turns.at(-1);
      const decisive = ending.goal?.team === winner ? ending : null;
      const winnerPlay = plays.find(({ e }) => e.type === 'Goal' && e.team === winner &&
        (decisive ? e.turnIndex === replay.turns.length - 1 : e.score === replay.final?.scores[1 - winner] + 1));
      if (winnerPlay) winnerPlay.title = 'Winning goal';
    }
    const end = replay.turns.at(-1);
    if (!end.goal && !plays.some(p => p.e.turnIndex === replay.turns.length - 1)) {
      plays.push({ title: 'Final play', scores: end.scores, e: { turn: end.turn, turnIndex: replay.turns.length - 1,
        actor: null, team: null, tick: stats.trails.at(-1).endTick } });
    }
    return plays.reverse();
  }

  function create({ $, node, gameUi, state, viewTally, sideName, sideWins, updateRematch,
    statsController, replayStore, theaterController, tournaments, watchFinishedMatch }) {
    const dialog = $('match-summary'), content = $('summary-content'), pin = $('summary-pin');
    const tabs = [$('summary-stars'), $('summary-stats'), $('summary-moments')];
    const analysis = statsController.getStatsClient();
    const el = (tag, className, ...children) => node(tag, { className }, ...children);
    const button = (label, onclick, icon, className = '') => {
      const b = node('button', { type: 'button', className, onclick });
      if (icon) b.append(gameUi.icon(icon));
      if (label) b.append(label);
      return b;
    };
    const name = i => state.fieldView.entries[i].model.parts.fullName;
    const face = (i, size = 128) => ubuRender.spriteImg(state.fieldView.entries[i].model, 'result-face', size);
    const team = i => i < board.counts[0] ? 0 : 1;
    let board = null, animation = 0;

    function stop() {
      cancelAnimationFrame(animation);
      animation = 0;
    }
    function close() {
      stop();
      if (board?.pending) analysis?.cancel();
      pin.onclick = null;
      if ($('stats-dialog').open) $('stats-dialog').close();
      if (dialog.open) dialog.close();
      content.replaceChildren();
      board = null;
    }
    dialog.addEventListener('close', () => { if (!dialog.open && board) close(); });

    function series(s, winner) {
      const id = s ? state.online.matchId : null;
      let run = state.resultsSeries;
      if (!run || run.id !== id || (s && s.gameNumber !== run.game + 1 && s.gameNumber !== run.game)) {
        run = state.resultsSeries = { id, wins: [0, 0], games: 0 };
      }
      const key = s ? (s.gameNumber ?? 0) : state.tally;
      if (run.game !== key) {
        run.game = key;
        run.games++;
        if (winner != null) run.wins[winner]++;
      }
      if (run.games < 2) return '';
      const [a, b] = run.wins;
      const leader = sideName(a > b ? 0 : 1);
      return (a === b ? 'Series tied' : leader === 'You' ? 'You lead' : leader + ' leads') +
        ' ' + Math.max(a, b) + '–' + Math.min(a, b);
    }

    function open(tab = 0, index = 0) {
      if (state.demo || dialog.open) return;
      const s = state.online?.active ? state.online.state : null;
      const tm = !s && state.tournamentMatch, rules = state.fieldView.rules;
      const { tally: t, scores } = viewTally();
      const winner = s ? s.winner ?? null : scores[0] === scores[1] ? null : Number(scores[1] > scores[0]);
      const forfeit = s && s.game.phase !== 'over';
      const replay = s?.spectator || forfeit ? null : state.lastCompletedReplay;
      const counts = ububallMatch.rosterLayout(rules).counts;
      const mvp = forfeit ? null : ububallStats.matchMvp({ ...t, topShot: t.topSpeed });
      const stars = honours(t, mvp);
      const model = board = { replay, counts, stars, t, mvp, winner, forfeit, tab, index, plays: [], pending: Boolean(replay), s };
      const turns = s ? Math.max(0, s.game.turn - 1) : state.turn;
      const flags = [];
      if (forfeit) flags.push('Won by forfeit');
      else {
        const overtime = s ? s.game.overtime : state.matchOvertime;
        if (overtime === 'sudden-death') flags.push('Sudden death');
        else if (overtime === 'margin') flags.push('Overtime');
        if (winner != null) {
          const h = ububallMatch.honours(t, scores, winner);
          if (h.comeback) flags.push('Comeback from 3 down!');
          if (h.shutout) flags.push('Shutout!');
        }
        if (ububallMatch.victoryActive(rules)) {
          const clock = s ? s.game.clock : state.matchTicks;
          if (rules.settings.victory.time != null && clock >= rules.settings.victory.time) flags.push('Time limit');
          else if (rules.settings.victory.turns != null && turns >= rules.settings.victory.turns) flags.push('Turn limit');
        }
      }
      if (tm && winner != null) {
        const bracket = tournaments.active();
        flags.unshift(!bracket ? sideName(winner) + ' advances' : tm.at.round + 1 === bracket.rounds.length ? 'Tournament champion' :
          'Advances to the ' + tournaments.roundName(bracket, tm.at.round + 1).toLowerCase());
      } else if (!tm && !s?.spectator) flags.push(series(s, winner));
      $('summary-title').textContent = ['Final', counts.join('v'), plural(turns, 'turn')].join('   /   ');
      $('summary-winner').textContent = winner === null ? 'Draw' : s && !s.spectator && winner === s.seat ? 'You win!' : sideWins(winner);
      $('summary-honours').textContent = flags.filter(Boolean).join('   ·   ');
      dialog.classList.toggle('forfeit', Boolean(forfeit));
      dialog.classList.toggle('no-celebration', Boolean(forfeit || winner === null));
      for (const side of dialog.querySelectorAll('.result-side')) {
        const n = Number(side.dataset.team), label = sideName(n);
        side.querySelector('strong').textContent = scores[n];
        side.querySelector('b').textContent = teams[n];
        side.querySelector('small').textContent = label === teams[n] ? '' : label;
      }
      window.ubuAvatar?.results(s && !s.spectator ? s.room || s : null);
      $('summary-play-again').hidden = Boolean(s || tm);
      $('summary-bracket').hidden = !tm;
      $('summary-leave').textContent = s ? 'Leave match' : 'Home';
      $('summary-rematch-status').textContent = '';
      const rematch = $('summary-rematch');
      rematch.disabled = false;
      rematch.hidden = Boolean(tm);
      rematch.replaceChildren(gameUi.icon('rotate-clockwise'), 'Rematch');
      if (s) updateRematch(s);
      tabs[0].textContent = stars.length >= 3 ? 'Three stars' : stars.length > 1 ? 'Stars' : 'Summary';
      tabs[2].hidden = !replay;
      pin.hidden = true;
      if (replay && !tm) void setupPin(model);
      render();
      dialog.showModal();
      $('summary-winner').focus({ preventScroll: true });
      if (replay) void analyse(model);
    }

    async function setupPin(model) {
      try {
        const id = await state.lastSaved;
        if (!id || board !== model) return;
        const entry = await replayStore.get(id);
        if (!entry || board !== model) return;
        function label() {
          pin.setAttribute('aria-pressed', String(entry.pinned));
          pin.replaceChildren(gameUi.icon('pin'), entry.pinned ? 'Pinned' : 'Pin replay');
        }
        pin.hidden = pin.disabled = false;
        label();
        pin.onclick = async () => {
          pin.disabled = true;
          try {
            await replayStore.put({ ...entry, pinned: !entry.pinned });
            entry.pinned = !entry.pinned;
            if (model === board) label();
          } catch {
            if (model === board) pin.textContent = 'Pin failed';
          } finally { if (model === board) pin.disabled = false; }
        };
      } catch { /* Session-only replay. Watching it still works. */ }
    }

    async function analyse(model) {
      try {
        const data = analysis ? await analysis.compute(model.replay) : ububallReplay.stats(model.replay);
        if (model !== board) return;
        model.stats = statsController.transformReplayStats(data, model.replay.seat, model.replay.rules);
        model.plays = keyPlays(model.replay, model.stats, model.winner);
      } catch (error) {
        if (model !== board || error.cancelled) return;
        model.failed = true;
      }
      model.pending = false;
      if (model.tab === 0) {
        const tools = content.querySelector('.result-tools') || el('div', 'result-tools');
        if (!tools.parentNode) content.append(tools);
        highlightButton(tools);
      } else render();
    }

    function watch() {
      const { replay, tab, index } = board;
      watchFinishedMatch(replay, () => open(tab, index));
    }
    function log() {
      if (animation) board.pause();
      statsController.openMatchStats('game', 'log', board.stats);
    }
    function select(tab, index = 0) {
      board.tab = tab;
      board.index = index;
      render();
    }
    tabs.forEach((b, i) => { b.onclick = () => select(i); });

    function render() {
      stop();
      const { tab, plays, replay, s, pending } = board;
      dialog.dataset.tab = tab;
      tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(i === tab)));
      content.replaceChildren();
      content.scrollTop = 0;
      if (tab === 0) renderStars();
      else if (pending) content.append(el('p', 'result-note', 'Reading the replay…'));
      else if (tab === 1) renderBox();
      else if (plays.length) renderMoments();
      else content.append(el('p', 'result-note', board.failed ? 'Could not read highlights.' : 'No goals, saves or shots off the post.'));
      const tools = el('div', 'result-tools');
      if (!tab && plays.length) highlightButton(tools);
      if (tab === 2 && plays.length && !s) tools.append(button('Export moment', board.exportClip, 'share', 'quiet'));
      if (tab && replay && !pending) tools.append(button('Game log', log, 'chart-bar', 'quiet'));
      if (replay && !s) {
        const full = button('Full replay', watch, 'player-play', 'quiet');
        full.id = 'summary-replay';
        tools.append(full);
      }
      if (tools.childElementCount) content.append(tools);
    }

    function highlightButton(tools) {
      const { plays } = board;
      if (!plays.length) return;
      const i = Math.max(0, plays.findIndex(p => p.title === 'Winning goal'));
      const pick = plays[i];
      tools.prepend(button(pick.title + ' · T' + pick.e.turn, () => select(2, i), 'player-play', 'result-highlight'));
    }

    function renderStars() {
      const { stars, forfeit } = board;
      if (!stars.length) {
        if (!forfeit) content.append(el('p', 'result-note', 'No MVP this match'));
        return;
      }
      const podium = el('div', 'result-podium');
      podium.dataset.count = stars.length;
      for (const { i, title, detail } of stars) {
        const label = el('span', 'result-award', title);
        if (title === 'MVP') label.prepend(gameUi.icon('trophy'));
        const card = el('div', 'result-star', label, face(i, 256), el('b', '', name(i)), el('span', 'result-detail', detail));
        card.dataset.team = team(i);
        if (title === 'MVP') card.id = 'summary-mvp';
        podium.append(card);
      }
      content.append(podium);
    }

    function renderBox() {
      const { t, stats, mvp, counts } = board;
      const data = stats || t, box = el('div', 'result-box');
      const sum = (key, n) => data[key].slice(n ? counts[0] : 0, n ? undefined : counts[0]).reduce((a, b) => a + b, 0);
      const comparisons = el('div', 'result-comparisons');
      function compare(label, a, b, unit = '') {
        const meter = el('div', 'result-meter');
        meter.style.setProperty('--split', (a + b ? 100 * a / (a + b) : 50) + '%');
        comparisons.append(el('div', 'result-comparison', el('b', '', a + unit), label, el('b', '', b + unit), meter));
      }
      compare('Shots on goal', sum('shots', 0), sum('shots', 1));
      for (const [key, label] of [['control', 'Possession'], ['side', 'Time on side']]) {
        const values = stats?.[key];
        if (values && values[0] + values[1]) {
          const a = Math.round(100 * values[0] / (values[0] + values[1]));
          compare(label, a, 100 - a, '%');
        }
      }
      const columns = [['Goals', 'goals'], ['Assists', 'assists'], ['Saves', 'saves'], ['Shots', 'shots'], ['Checks', 'checks']];
      box.append(comparisons, el('div', 'result-line result-head', el('span', '', 'Ubu'), ...columns.map(([label]) => el('span', '', label)), ''));
      for (let i = 0; i < t.goals.length; i++) {
        const details = el('div', 'result-detail-grid');
        const extra = [['Big saves', 'bigSaves'], ['Fouls', 'cards'], ['Top shot', stats ? 'topShot' : 'topSpeed']];
        if (stats) extra.push(['Touches', 'touches'], ['Passes', 'passes'], ['Rink lengths', 'skated']);
        for (const [label, key] of [...columns.slice(3), ...extra]) {
          const n = data[key]?.[i] ?? 0;
          details.append(el('span', '', label, el('b', '', key === 'skated' ? (n / (stats.rink.right - stats.rink.left)).toFixed(1) : Math.round(n))));
        }
        const info = el('span', 'result-ubu', face(i, 64), el('span', '', name(i)));
        if (i === mvp) info.append(el('small', '', 'MVP'));
        const row = button('', () => {
          details.hidden = !details.hidden;
          row.setAttribute('aria-expanded', String(!details.hidden));
          if (!details.hidden) details.scrollIntoView({ block: 'nearest' });
        }, null, 'result-line');
        row.dataset.team = team(i);
        row.append(info, ...columns.map(([, key]) => el('span', '', data[key][i])), gameUi.icon('chevron-down'));
        row.setAttribute('aria-expanded', 'false');
        details.hidden = true;
        box.append(row, details);
      }
      content.append(box);
    }

    // The stats worker samples every body at 30 Hz. Animate the actual track up to
    // the chosen event, even across Pulse turns, stopping at kickoff boundaries.
    function renderMoments() {
      const { replay, plays, index, stats } = board;
      const { e, title } = plays[index];
      const { rink, trails, simLayout } = stats;
      const startOfRound = ububallReplay.roundRange(replay, e.turnIndex)[0];
      let first = e.turnIndex;
      const start = Math.max(trails[startOfRound].startTick, e.tick - Math.round(3 / ububallPhysics.DT));
      while (first > startOfRound && trails[first].startTick > start) first--;
      const field = el('div', 'moment-rink', el('div', 'moment-circle'));
      const width = rink.right - rink.left, height = rink.bottom - rink.top;
      field.style.aspectRatio = width + ' / ' + height;
      const dots = Array.from({ length: simLayout.total }, (_, i) => {
        const dot = i < simLayout.skaters ? face(i) : el('i', i === simLayout.ball ? 'moment-ball' : 'moment-post');
        if (i < simLayout.skaters) dot.dataset.team = team(i);
        if (i === e.actor) dot.classList.add('featured');
        return dot;
      });
      const stride = simLayout.total * 2;
      const trail = Array.from({ length: 12 }, () => el('i', 'moment-trace'));
      field.append(...trail, ...dots);
      function paint(tick) {
        let k = first;
        while (k < e.turnIndex && trails[k].endTick < tick) k++;
        const { samples, startTick, endTick } = trails[k];
        const frame = Math.min(Math.ceil((endTick - startTick) / 8), Math.max(0, Math.round((tick - startTick) / 8)));
        function move(dot, offset) {
          dot.style.left = 100 * (samples[offset] - rink.left) / width + '%';
          dot.style.top = 100 * (samples[offset + 1] - rink.top) / height + '%';
        }
        dots.forEach((dot, i) => move(dot, frame * stride + 2 * i));
        trail.forEach((dot, n) => {
          dot.hidden = n >= frame;
          dot.style.opacity = (12 - n) / 14;
          if (!dot.hidden) move(dot, (frame - n - 1) * stride + 2 * simLayout.ball);
        });
      }
      const player = el('div', 'moment-view');
      const play = button('Replay', toggle, 'player-play');
      let tick = e.tick;
      function pause() {
        stop();
        play.replaceChildren(gameUi.icon('player-play'), tick === e.tick ? 'Replay' : 'Play');
      }
      function toggle() {
        if (animation) { pause(); return; }
        if (tick === e.tick) tick = start;
        const begin = performance.now(), from = tick;
        play.replaceChildren(gameUi.icon('player-pause'), 'Pause');
        function step(now) {
          tick = Math.min(e.tick, from + (now - begin) / 1000 / ububallPhysics.DT * .65);
          paint(tick);
          if (tick < e.tick) animation = requestAnimationFrame(step);
          else pause();
        }
        animation = requestAnimationFrame(step);
      }
      const controls = el('div', 'moment-controls');
      for (const dir of [-1, 1]) {
        const prev = dir < 0;
        const b = button('', () => {
          select(2, (index + dir + plays.length) % plays.length);
          content.querySelectorAll('.moment-controls button')[prev ? 0 : 2].focus({ preventScroll: true });
        }, prev ? 'chevron-left' : 'chevron-right');
        b.ariaLabel = prev ? 'Previous moment' : 'Next moment';
        b.hidden = plays.length === 1;
        controls.append(b);
        if (prev) controls.append(play);
      }
      const exportClip = () => {
        pause();
        const clip = ububallReplay.clip(replay, first, e.turnIndex, title + ' · Turn ' + e.turn);
        theaterController.openExport($('replay-export-video').hidden ? 'replay' : 'video', clip);
      };
      const list = el('div', 'moment-list');
      plays.forEach(({ e: event, title: label, scores }, i) => {
        const item = button('', () => {
          if (i === index) { pause(); tick = e.tick; toggle(); }
          else {
            select(2, i);
            content.querySelector('.moment-list [aria-pressed=true]').focus({ preventScroll: true });
          }
        });
        if (event.team != null) item.dataset.team = event.team;
        item.setAttribute('aria-pressed', String(i === index));
        item.append(el('small', '', 'T' + event.turn), el('span', '', el('b', '', label),
          el('small', '', event.team == null ? 'Full time' : event.actor == null ? teams[event.team] : name(event.actor))), el('strong', '', scores.join(' – ')));
        list.append(item);
      });
      player.append(field, controls);
      const layout = el('div', 'result-moments', player, list);
      content.append(layout);
      const chosen = list.children[index];
      list.scrollTop = chosen.offsetTop - list.offsetTop - (list.clientHeight - chosen.clientHeight) / 2;
      board.exportClip = exportClip;
      board.pause = pause;
      paint(tick);
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) toggle();
    }
    return { open, close };
  }
  return { create };
})();
