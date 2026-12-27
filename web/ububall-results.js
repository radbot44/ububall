'use strict';
/* The result: a poster of the winners, printed in their colour (docs/rink-stage.md, decision 26). It belongs to the finished
   match and only reads it. The box score and every play are in the newspaper (ububall-paper.js). */
const ububallResults = (() => {
  const GLOW = ['#fff3b0', '#ecc9ff'];
  const el = (tag, className, ...children) => {
    const node = Object.assign(document.createElement(tag), { className });
    node.append(...children.filter(child => child || child === 0));
    return node;
  };
  // A key's words have an element of their own: the face it is painted with is in there too.
  const label = (key, text) => { key.querySelector('.block').textContent = text; };

  function create({ $, state, viewTally, sideName, sideWins, updateRematch, statsController, replayStore, tournaments, getThemeColors, watchFinishedMatch, actions }) {
    const { plural, matchMvp, awards, lineup, facts, ending } = ububallAnalysis;
    const dialog = $('match-summary'), sheet = $('summary-sheet'), pin = $('summary-pin');
    // `poster` is the match on it, still there while it leaves, and `previous` a room's last one, for a look back from the lobby.
    let poster = null, previous = null;

    // ---- The sheet: the winner's colour with the rink's lines in it, and a light behind whoever stands in front. After a
    // draw, each side has the ground nearer its own ubu. ----
    function standing(ubu) {
      let x = ubu.offsetWidth / 2, y = x;
      for (let at = ubu; at && at !== dialog; at = at.offsetParent) { x += at.offsetLeft; y += at.offsetTop; }
      return { x, y, r: ubu.offsetWidth / 2 };
    }
    const lit = () => [...dialog.querySelectorAll('.poster-ubu')].slice(0, poster.winner == null ? 2 : 1).map(standing);
    sheet.look = () => [poster.winner, ...lit().flatMap(at => [at.x, at.y, at.r].map(Math.round))].join();
    sheet.print = (g, w, h, u) => {
      const { home, away } = getThemeColors(), { winner } = poster, lights = lit(), [a, b = a] = lights, k = Math.max(w / 1910, h / 991), size = Math.max(1.76 * u, 1);
      const far = (x, y) => Math.min(...lights.map(at => Math.hypot(x - at.x, (y - at.y) * 1.1) / at.r));
      // The line halfway between the two, and everything past it.
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, n = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (b.x - a.x) / n, ny = (b.y - a.y) / n, big = w + h;
      const half = side => { const d = side ? big : -big, p = (s, t) => `${mid.x - ny * s + nx * t} ${mid.y + nx * s + ny * t}`; return new Path2D(`M${p(-big, 0)}L${p(big, 0)}L${p(big, d)}L${p(-big, d)}Z`); };
      g.fillStyle = winner ? away : home; g.fillRect(0, 0, w, h);
      if (winner == null) { g.fillStyle = away; g.fill(half(1)); }
      g.save(); g.translate(w / 2, h * .43); g.scale(k, k);
      g.strokeStyle = '#00000012'; g.lineWidth = 16; g.beginPath(); g.roundRect(-1125, -614, 2250, 1227, 256); g.moveTo(0, -444); g.lineTo(0, 576); g.moveTo(182, 0); g.arc(0, 0, 182, 0, 7); g.stroke();
      g.restore();
      ububallMould.tones(g, w, h, size, '#00000024', (x, y) => far(x, y) / 3 - .06);
      for (const side of winner == null ? [0, 1] : [winner]) {
        g.save();
        if (winner == null) g.clip(half(side));
        ububallMould.tones(g, w, h, size, GLOW[side], (x, y) => .9 * (1 - Math.abs(far(x, y) - 1.35) / .58));
        g.restore();
      }
    };

    // ---- Who is on it: the winners' best three, the match's best in front. Press one for its numbers and plays. ----
    function ubu(i, place) {
      const { entries, counts, t, won } = poster, { model } = entries[i], title = won.get(i), name = model.parts.fullName;
      const chips = [title, ...(place || !title && !Math.max(t.goals[i], t.assists[i], t.saves[i], t.checks?.[i] || 0) ? [] : facts(t, i).slice(0, title ? 2 : 1))].filter(Boolean);
      const button = el('button', 'poster-ubu', ubuRender.spriteImg(model, '', place ? 384 : 640), el('span', 'block fit', name));
      button.type = 'button';
      button.dataset.team = i < counts[0] ? 0 : 1;
      button.dataset.place = place;
      button.style.setProperty('--i', place);
      if (chips.length) button.append(el('span', 'poster-chips', ...chips.map((text, n) => {
        const chip = el('b', 'cut-slab', el('span', 'fit', text));
        chip.style.setProperty('--i', n);
        return chip;
      })));
      button.onclick = () => paper({ actor: i });
      return button;
    }
    function print() {
      const { winner, scores, counts, names, forfeit, t, flags, turns, title } = poster;
      dialog.dataset.team = winner ?? 'draw';
      const matchup = poster.s && !poster.s.room ? names.join(' vs ') : counts.join('v');
      const mode = ububallAnalysis.modeLabel(ububallMatch.rulesName(poster.rules));
      const target = ububallAnalysis.goalLabel(poster.rules);
      $('summary-title').textContent = poster.wonByForfeit ? 'Won by forfeit  ·  ' + matchup :
        [forfeit ? 'Forfeit' : 'Final', matchup, mode, target, poster.cpu, plural(turns, 'turn')].filter(Boolean).join(' · ');
      const cut = title.lastIndexOf(' ');
      $('summary-winner').ariaLabel = title;
      $('summary-winner').replaceChildren(...(cut < 0 ? [title] : [title.slice(0, cut), title.slice(cut + 1)]).map((line, i) => {
        const word = el('span', 'block fit', line);
        word.style.setProperty('--i', i);
        return word;
      }));
      dialog.querySelectorAll('#summary-score > b[data-team]').forEach((digit, side) => { digit.textContent = scores[side]; });
      $('summary-score').style.setProperty('--digits', scores.join('').length);
      $('summary-honours').replaceChildren(...flags.map((flag, i) => {
        const chip = el('b', 'cut-slab', el('span', 'fit', flag));
        chip.style.setProperty('--i', i);
        return chip;
      }));
      const team = winner == null ? [0, 1].filter(side => counts[side]).map(side => lineup(t, side, counts)[0]) : lineup(t, winner, counts).slice(0, 3);
      $('summary-stars').replaceChildren(...team.map(ubu));
      $('summary-stars').dataset.count = team.length;
      const key = $('summary-stats'), mvp = poster.mvp;
      key.querySelector('.poster-award')?.remove();
      key.removeAttribute('aria-label');
      if (winner != null && mvp != null && !team.includes(mvp)) {
        const { model } = poster.entries[mvp];
        key.append(el('span', 'poster-award', ubuRender.spriteImg(model, '', 80), 'MVP'));
        key.ariaLabel = 'Box score · MVP ' + model.parts.fullName;
      }
    }

    // ---- What came of it ----
    function series(s, winner) {
      if (s?.series) {
        const [a, b] = s.series;
        if (a + b < 2) return '';
        const front = a > b ? 0 : 1;
        return (a === b ? 'Series tied' : front === s.seat ? 'You lead' : sideName(front) + ' leads') + ' ' + Math.max(a, b) + '–' + Math.min(a, b);
      }
      const id = s ? state.online.matchId : null;
      let run = state.resultsSeries;
      if (!run || run.id !== id || (s && s.gameNumber !== run.game + 1 && s.gameNumber !== run.game)) run = state.resultsSeries = { id, wins: [0, 0], games: 0 };
      const key = s ? (s.gameNumber ?? 0) : state.tally;
      if (run.game !== key) {
        run.game = key;
        run.games++;
        if (winner != null) run.wins[winner]++;
      }
      if (run.games < 2) return '';
      const [a, b] = run.wins, leader = sideName(a > b ? 0 : 1);
      return (a === b ? 'Series tied' : leader === 'You' ? 'You lead' : leader + ' leads') + ' ' + Math.max(a, b) + '–' + Math.min(a, b);
    }
    function flagsFor({ s, tm, winner, forfeit, t, scores, turns, rules }) {
      if (forfeit) return [winner == null ? 'Both sides left' : sideName(1 - winner) + (s.left[1 - winner] ? ' left' : ' disconnected')];
      const flags = ending({ rules, scores, winner, turns, deficit: winner == null ? 0 : t.deficit[winner], clock: s ? s.game.clock : state.matchTicks, overtime: s ? s.game.overtime : state.matchOvertime });
      if (tm && winner != null) {
        const bracket = tournaments.active();
        flags.unshift(!bracket ? 'Advances' : tm.at.round + 1 === bracket.rounds.length ? 'Champion' : 'On to the ' + tournaments.roundName(bracket, tm.at.round + 1).toLowerCase());
      } else if (!tm && !s?.spectator) flags.unshift(series(s, winner));
      return flags.filter(Boolean).slice(0, 3);
    }
    function open() {
      if (state.demo || dialog.open) return;
      if ($('stats-dialog').open) $('stats-dialog').close();
      const s = state.online?.active ? state.online.state : null, tm = !s && state.tournamentMatch, rules = state.fieldView.rules;
      const { tally: t, scores } = viewTally(), counts = ububallMatch.rosterLayout(rules).counts;
      const winner = s ? s.winner ?? null : scores[0] === scores[1] ? null : Number(scores[1] > scores[0]);
      const forfeit = Boolean(s && s.game.phase !== 'over'), turns = s ? Math.max(0, s.game.turn - 1) : state.turn;
      const mvp = forfeit ? null : matchMvp(t);
      poster = { s, tm, rules, cpu: !s && state.localMatchContext().cpu, t, counts, winner, forfeit, turns, mvp, scores: [...scores], names: [0, 1].map(sideName), entries: state.fieldView.entries,
        won: awards(t, mvp), replay: s?.spectator || forfeit ? null : state.lastCompletedReplay,
        title: winner === null ? 'Draw' : s && !s.spectator && winner === s.seat ? 'You win!' : sideWins(winner) };
      poster.wonByForfeit = forfeit && !s.room && !s.spectator && s.matchKind === 'online' && winner === s.seat;
      poster.flags = poster.wonByForfeit ? [] : flagsFor(poster);
      poster.share = () => ububallShare.match({ entries: poster.entries, counts, winner, t, forfeit }, poster.scores, turns);
      previous = s?.room && !s.spectator ? { poster, id: state.online.matchId } : null;
      const mine = winner != null && !forfeit && (s ? !s.spectator && winner === s.seat : sideName(winner) === 'You');
      offerSignin(!tm && mine);
      show();
      if (!tm && winner != null && !forfeit && !s?.spectator && (!s || winner === s.seat)) ububallArcade.win(dialog, t);
    }
    function show(last = false) {
      const { s, tm, replay } = poster, rematch = $('summary-rematch');
      dialog.removeAttribute('data-online');
      print();
      window.ubuAvatar?.results(s && !s.spectator ? s.room || s : null);
      $('summary-replay').hidden = !replay || Boolean(s) || last;
      $('summary-play-again').hidden = Boolean(s || tm);
      $('summary-bracket').hidden = !tm;
      $('summary-leave').hidden = last;
      $('next-match').hidden = true;
      label($('summary-leave'), s ? 'Leave' : 'Home');
      $('summary-rematch-status').replaceChildren();
      rematch.disabled = false;
      rematch.hidden = Boolean(tm);
      label(rematch, last ? 'Back to room' : 'Rematch');
      if (last) dialog.dataset.online = 'last'; else if (s) updateRematch(s);
      pin.hidden = true;
      if (replay && !tm) void setupPin(poster);
      dialog.showModal();
      ububallScreens.dress(dialog);
      $('summary-winner').focus({ preventScroll: true });
      // The newspaper reads the recording ahead of being asked for.
      if (replay) void statsController.read(replay).catch(() => {});
    }
    function close() {
      if ($('print-dialog').open) $('print-dialog').close();
      if ($('stats-dialog').open) $('stats-dialog').close();
      if (dialog.open) dialog.close();
    }

    // ---- Its keys ----
    function paper(options) { statsController.openMatchStats('game', { ...options, match: poster, watch: poster.replay && !poster.s ? watch : null }); }
    // The replay comes back here, and to the newspaper when it was opened from there.
    function watch(seek = null) {
      watchFinishedMatch(poster.replay, () => { open(); if (seek) paper(); }, seek);
    }
    async function setupPin(match) {
      try {
        const id = await state.lastSaved, entry = id && poster === match && await replayStore.get(id);
        if (!entry || poster !== match) return;
        const mark = () => { pin.setAttribute('aria-pressed', String(entry.pinned)); pin.ariaLabel = pin.dataset.tip = entry.pinned ? 'Unpin replay' : 'Pin replay'; };
        pin.hidden = pin.disabled = false;
        mark();
        pin.onclick = async () => {
          pin.disabled = true;
          try { await replayStore.put({ ...entry, pinned: !entry.pinned }); entry.pinned = !entry.pinned; if (poster === match) mark(); }
          catch { if (poster === match) pin.dataset.tip = 'Could not pin'; }
          finally { if (poster === match) pin.disabled = false; }
        };
      } catch { /* Not saved on this device. Watching it still works. */ }
    }
    // A guest's first win on this device offers sign-in once, for the signup Bonus Pack.
    const signinKey = 'ububall-win-signin', signin = $('summary-signin');
    function offerSignin(won) {
      signin.hidden = true;
      if (!won || window.getUbuSession?.()?.owner || $('login')?.hidden !== false) return;
      try {
        if (localStorage.getItem(signinKey)) return;
        localStorage.setItem(signinKey, 'seen');
      } catch { return; }
      signin.hidden = false;
    }
    $('summary-signin-close').onclick = () => { signin.hidden = true; $('summary-winner').focus({ preventScroll: true }); };
    $('summary-signin-btn').onclick = event => window.openDiscordLogin?.(event);
    window.addEventListener('ubu:session', event => { if (event.detail?.owner) signin.hidden = true; });

    dialog.addEventListener('cancel', event => event.preventDefault());
    $('summary-replay').onclick = () => watch();
    $('summary-stats').onclick = () => paper($('summary-stats').querySelector('.poster-award') ? { actor: poster.mvp } : {});
    $('summary-share').onclick = () => poster.share();
    $('summary-play-again').onclick = () => { close(); actions.openSetup(); };
    $('summary-rematch').onclick = () => {
      if (state.online?.active) { ububallLive.again(state.online); return; }
      close();
      actions.rematch();
    };
    $('find-another').onclick = async () => {
      $('next-options').close();
      const { online } = state;
      if (online?.active && await online.leave()) { close(); actions.exitMatchMode(); online.findAnother(); }
    };
    $('summary-leave').onclick = async () => {
      const { online } = state;
      if (online?.active && !await online.leave()) return;
      close();
      actions.exitMatchMode();
      void actions.dropEntries();
    };

    // A room keeps its last game to look at from the lobby.
    const hasLast = () => Boolean(previous && previous.id === state.online?.matchId && state.online?.state?.gameNumber === (previous.poster.s.gameNumber || 0) + 1);
    function last() {
      if (!hasLast() || dialog.open) return;
      poster = previous.poster;
      signin.hidden = true;
      show(true);
    }
    return { open, close, hasLast, last };
  }
  return { create, label };
})();
