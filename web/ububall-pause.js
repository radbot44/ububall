'use strict';

// The menu owns navigation only. The match, replay viewer and online session keep their own clocks and drafts.
window.ububallPause = (() => {
  function create({ $, state, stadium, gameUi, statsController, sideName, isCpuSpectate, matchInProgress,
                    plannerIndices, aimHelp, uiTurn, setSettingPill, clickedSettingValue }) {
    const menu = $('pause-menu'), body = menu.querySelector('.timeout-body');
    const links = [...menu.querySelectorAll('[data-pane]')];
    const sections = [...body.querySelectorAll('[data-section]')];
    const coarse = matchMedia('(any-pointer: coarse)');
    const titles = { stats: 'Match stats', controls: 'Controls', display: 'Display', audio: 'Audio',
      options: 'Match options', help: 'How to play', lobby: 'Lobby', home: '' };
    const text = (id, value) => {
      const el = $(id);
      if (el.textContent !== value) el.textContent = value;
    };
    const local = () => !state.online?.active && !state.theater;
    const watching = () => Boolean(state.theater || state.online?.spectating || isCpuSpectate());
    const nav = pane => links.find(b => b.dataset.pane === pane);
    const quick = () => menu.dataset.layout === 'quick';
    const desktop = () => menu.dataset.layout === 'timeout';
    // Opened from More, the same panes are the settings: no match, score or match options around them.
    let settings = false;
    const root = () => quick() ? 'home' : settings ? 'controls' : 'stats';
    let page, refreshId, source, count, details, generation = 0;
    const client = ububallStats.createStatsClient();

    function header() {
      if (settings) {
        text('pause-status', 'Settings');
        text('pause-context', '');
        menu.removeAttribute('data-live');
        $('pause-notice').hidden = true;
        return;
      }
      const th = state.theater, online = state.online?.active, s = online && state.online.state;
      const live = Boolean(online || th?.live);
      const timer = $('blitz-clock');
      const clock = timer.hidden ? '' : timer.textContent;
      const stopped = s?.phase === 'plan' && s.deadline === null;
      const kind = th ? th.live ? 'Live match' : 'Replay' : state.touring ? 'Tour' : state.tournamentMatch ? 'Tournament' :
        state.online?.spectating || isCpuSpectate() ? 'Watching' : online ? s?.matchKind === 'online' ? 'Online' : 'Friend match' :
        state.hotseat ? 'Hot-seat' : 'CPU';
      const target = $('match-progress').textContent || 'First to ' + ububallMatch.goalsToWin(state.fieldView.rules);
      const mode = Array.from($('mode-tags').children, tag => tag.title).join(' ');
      menu.toggleAttribute('data-live', live);
      text('pause-status', live ? 'Live' + (clock ? ' · ' + clock : '') : 'Paused' + (clock ? ' · ' + clock : ''));
      text('pause-context', [kind, desktop() && mode !== kind ? mode : '', 'Turn ' + $('turn-label').textContent, target].filter(Boolean).join(' · '));
      text('pause-home', sideName(0));
      text('pause-away', sideName(1));
      text('pause-score-home', $('home-score').textContent);
      text('pause-score-away', $('away-score').textContent);
      $('pause-notice').hidden = !live;
      text('pause-notice', stopped ? 'Clock held for reconnection' : th?.live ? 'The tournament continues while you watch.' :
        state.onlineDisconnected ? 'Reconnecting…' : 'Play continues while this menu is open.');
      const consequence = online && state.online.leaveConsequence();
      const leave = $('pause-leave');
      leave.classList.toggle('timeout-danger', Boolean(consequence));
      text('pause-leave', consequence === 'forfeit' ? 'Forfeit match' : consequence === 'handoff' ? 'Leave match' :
        th?.live ? 'Back to bracket' : th?.returnToResults ? 'Back to results' : th?.returnToLibrary ? 'Back to replays' :
        th ? 'Exit replay' : state.tournamentMatch ? 'Back to bracket' : state.inDiscord ? 'Back to lobby' : 'Back to home');
      const explanation = consequence === 'forfeit' ? 'Leaving gives your opponent the win.' :
        consequence === 'handoff' ? 'A teammate takes over your ubus. You can’t rejoin.' :
        local() && matchInProgress() && !state.inDiscord && !state.touring ? 'You can resume this match later on this device.' : '';
      $('pause-explain').hidden = !explanation;
      text('pause-explain', explanation);
    }

    // Count only completed turns. A replay can be paused before the next save or goal is visible.
    function totals(stats, message) {
      const wrap = $('pause-totals');
      wrap.replaceChildren();
      function compare(name, a, b, percent = false) {
        const total = a + b, left = total ? Math.round(100 * a / total) : 0;
        const row = document.createElement('div');
        row.className = 'timeout-comparison';
        const home = document.createElement('b'), label = document.createElement('span'), away = document.createElement('b');
        label.textContent = name;
        home.textContent = percent ? total ? left + '%' : '–' : a;
        away.textContent = percent ? total ? (100 - left) + '%' : '–' : b;
        row.append(home, label, away);
        if (total) row.style.setProperty('--split', left + '%');
        wrap.append(row);
      }
      for (const [key, label] of [['shots', 'Shots on goal'], ['saves', 'Saves']]) {
        const values = stats[key];
        const add = (n, x) => n + x;
        compare(label, values.slice(0, stats.counts[0]).reduce(add, 0), values.slice(stats.counts[0]).reduce(add, 0));
      }
      compare('Possession', ...stats.control, true);
      if (message) {
        const note = document.createElement('small');
        note.textContent = message;
        wrap.append(note);
      }
    }

    function updateStats() {
      const th = state.theater;
      const { recording, count: n } = statsController.completedTurns();
      const turns = recording?.turns || [];
      if (source === recording && count === n) return;
      source = recording;
      count = n;
      const token = ++generation;
      details = null;
      if (!n) client.cancel();
      const initial = statsController.getStatsForContext({});
      initial.control = initial.side = [0, 0];
      if (th) {
        initial.shots = initial.shots.map(() => 0);
        initial.saves = initial.saves.map(() => 0);
      }
      totals(initial, n ? 'Reading turns…' : '');
      $('pause-box').disabled = Boolean(n) || Boolean(th);
      $('pause-log').disabled = true;
      if (!n) { if (!th) details = initial; return; }
      // Keep this job independent of the library and post-match stats worker.
      const replay = { ...recording, turns: turns.slice(0, n), final: null };
      client.compute(replay).then(raw => {
        if (token !== generation) return;
        details = statsController.transformReplayStats(raw, replay.seat, replay.rules);
        totals(details, th ? 'Through turn ' + turns[n - 1].turn : '');
        $('pause-log').disabled = !details.events.length;
        $('pause-box').disabled = false;
      }).catch(error => {
        if (token !== generation || error.cancelled) return;
        totals(initial, 'Detailed stats unavailable.');
        if (!th) { details = initial; $('pause-box').disabled = false; }
      });
    }
    for (const tab of ['box', 'log']) $('pause-' + tab).onclick = () => {
      if (details) statsController.openMatchStats('pause', tab, details);
    };

    function help() {
      const holder = $('pause-lessons'), rules = state.fieldView.rules;
      holder.replaceChildren();
      function lesson(icon, name, body) {
        const row = document.createElement('div'), copy = document.createElement('div'), title = document.createElement('strong');
        title.textContent = name;
        copy.append(title, body);
        row.append(gameUi.icon(icon), copy);
        holder.append(row);
      }
      const touch = coarse.matches, n = plannerIndices().length;
      const keys = n > 1 ? ' Space cycles skaters. Keys 1–' + n + ' select them.' : '';
      lesson('hand-finger-down', 'Aim and power', aimHelp() + (touch ? '' : ' A/D aim, W/S change power.' + keys));
      lesson('rotate-clockwise', 'Fine adjustments', touch ? 'Drag a knob up or right to increase it. Hold a second finger down for finer control. Tap for ± steps.' :
        'Scroll over the rink or press Q/E for spin. Drag a knob with Shift for finer control.');
      if (rules.settings.mechanics?.guard.enabled !== false) lesson('shield', 'Guard', 'Tap the selected ubu or ' +
        (touch ? 'use Guard' : 'press G') + ' to brake and brace for hits.');
      if (ububallMatch.supersOn(rules)) lesson('sparkles', 'Super', 'At full charge, tap Arm before launch. Tap again to disarm.');
      if (!state.touring) lesson('arrow-back-up', 'Undo', 'Undo reverses your last edit' + (touch ? '' : ' (Ctrl/Cmd+Z)') + '. Reset clears the selected ubu’s plan.');
      const action = state.phase === 'plan' ? $('launch-label').textContent :
        state.online?.active ? 'Lock moves' : n === 1 ? 'Launch' : 'Launch team';
      lesson('player-play', action, 'Plan for ' + (n > 1 ? 'any of your ' + n + ' ubus' : 'your ubu') +
        (touch ? ', then tap ' + action + '.' : ', then press Enter.') + (state.online?.active || ububallMatch.planningMilliseconds(rules) != null ? ' The timer also submits your moves.' : '') + ' Both teams move together.');
    }

    function preview() {
      const aim = menu.querySelector('.aim-example');
      aim.classList.toggle('pull', state.pullBehind);
      const moves = state.guides.moves, trails = state.guides.trails;
      const example = menu.querySelector('.motion-example');
      example.classList.toggle('reveal', !$('setting-reveal').hidden && $('setting-reveal').getAttribute('aria-checked') === 'true');
      example.classList.toggle('moves', moves);
      example.classList.toggle('trails', trails);
      text('pause-preview-label', (example.classList.contains('reveal') ? 'Arrows before launch. ' : '') +
        (moves && trails ? 'Arrows and trails in play.' : moves ? 'Launch arrows in play.' : trails ? 'Trails in play.' : 'Clear ice during play.'));
    }
    function show(next, focus = true) {
      page = next;
      menu.dataset.page = page;
      text('pause-heading', titles[page]);
      for (const link of links) link.setAttribute('aria-pressed', String(link.dataset.pane === (page === 'help' && !settings ? 'controls' : page)));
      for (const section of sections) section.hidden = section.dataset.section !== page;
      $('pause-back').hidden = page === root() || (!quick() && (settings || page !== 'help'));
      body.scrollTop = 0;
      if (page === 'help') help();
      if (page === 'stats') updateStats();
      if (focus && !$('pause-back').hidden) $('pause-back').focus({ preventScroll: true });
    }
    function back() {
      if (page === root()) return false;
      const from = page;
      const nested = from === 'help' && !settings;
      show(nested ? 'controls' : root(), false);
      (nested ? $('pause-help') : nav(quick() ? from : root())).focus({ preventScroll: true });
      return true;
    }
    for (const link of links) link.onclick = () => show(link.dataset.pane);
    $('pause-help').onclick = () => show('help');
    $('pause-back').onclick = back;
    menu.addEventListener('cancel', event => { if (back()) event.preventDefault(); });
    // A tap anywhere on the row toggles. A swipe on the cap chooses a
    // direction, relative to the planner even in rotated tabletop play.
    let swipe;
    menu.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || !event.target.closest('.switch-rail')) return;
      const button = event.target.closest('button');
      if (button.disabled) return;
      button.setPointerCapture(event.pointerId);
      swipe = { button, x: event.clientX, y: event.clientY };
    });
    menu.addEventListener('pointercancel', () => { swipe = null; });
    menu.addEventListener('click', event => {
      const start = swipe;
      swipe = null;
      if (!start || !event.detail || !start.button.contains(event.target)) return;
      const turn = uiTurn() * Math.PI / 180;
      const dx = (event.clientX - start.x) * Math.cos(turn) + (event.clientY - start.y) * Math.sin(turn);
      if (Math.abs(dx) > 15 && (dx > 0) === (start.button.getAttribute('aria-checked') === 'true')) {
        event.stopPropagation();
      }
    }, true);
    menu.addEventListener('click', event => {
      const setting = event.target.closest('.setting');
      if (setting) {
        // Spectator access is confirmed asynchronously by the room.
        if (event.isTrusted && setting.matches('[role=switch]:not(#pause-allow-watch)')) {
          ububallArcade.switchFeedback(setting.getAttribute('aria-checked') === 'true');
        }
        preview();
        menu.dataset.side = stadium.dataset.controlsSide;
      }
    });
    $('setting-hud').onclick = event => {
      const choice = clickedSettingValue(event);
      if (!choice || (choice === 'bench') === document.body.classList.contains('sidebars-hidden')) $('btn-sidebars').click();
      setSettingPill($('setting-hud'), document.body.classList.contains('sidebars-hidden') ? 'open' : 'bench');
    };

    function layout() {
      const turned = Math.abs(uiTurn()) === 90;
      const w = turned ? innerHeight : innerWidth, h = turned ? innerWidth : innerHeight;
      const side = w > h && (coarse.matches || h < 520) && h <= 600 && w >= 520;
      menu.dataset.layout = side ? 'side' : w < 680 || h > w ? 'quick' : 'timeout';
      menu.toggleAttribute('data-tight', side && (h < 380 || w <= 655));
      menu.dataset.side = stadium.dataset.controlsSide;
      $('setting-touch-aim').hidden = !coarse.matches;
      $('setting-sidebar').hidden = !side || !coarse.matches || document.body.classList.contains('tabletop');
      $('setting-hud').hidden = !$('btn-sidebars').getClientRects().length;
      setSettingPill($('setting-hud'), document.body.classList.contains('sidebars-hidden') ? 'open' : 'bench');
      header();
      show(!page || page === 'home' ? root() : page, false);
    }
    const open = () => start(false);
    const openSettings = pane => start(true, pane);
    function start(asSettings, pane = null) {
      settings = asSettings;
      menu.toggleAttribute('data-settings', settings);
      page = pane;
      nav('stats').hidden = settings;
      nav('controls').hidden = !settings && watching();
      nav('lobby').hidden = settings || !state.inDiscord;
      nav('help').hidden = !settings;
      $('pause-help').hidden = settings;
      $('setting-reveal').hidden = Boolean(state.theater);
      $('match-help-tour').hidden = !local() || state.touring || Boolean(state.tournamentMatch);
      $('pause-restart').hidden = !local() || Boolean(state.tournamentMatch) || state.touring;
      $('pause-restart').disabled = $('new-match').disabled;
      $('pause-end-match').hidden = !local() || !matchInProgress() || state.touring;
      menu.querySelector('#pause-resume span').textContent = settings ? 'Done' : state.theater?.live || state.online?.spectating || isCpuSpectate() ? 'Resume watching' :
        state.theater ? 'Resume replay' : state.online?.active ? 'Back to match' : 'Resume';
      layout();
      preview();
      menu.showModal();
      $('pause-resume').focus({ preventScroll: true });
      window.addEventListener('resize', layout);
      if (state.online?.active && !settings) refreshId = setInterval(() => {
        if (!menu.open) return;
        header();
        if (page === 'stats') updateStats();
      }, 200);
    }
    menu.addEventListener('close', () => {
      window.removeEventListener('resize', layout);
      clearInterval(refreshId);
      generation++;
      client.cancel();
      details = source = count = null;
    });
    return { open, openSettings };
  }
  return { create };
})();
