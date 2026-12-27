'use strict';

// Pause, and the sheets that open from it or from More. They own navigation only: the match, the replay viewer and the
// online session keep their own clocks and drafts.
window.ububallPause = (() => {
  function create({ $, state, gameUi, isCpuSpectate, matchInProgress, plannerIndices, aimHelp, uiTurn, camera, draw,
                    openStats, leaveMatch, showViewSettings }) {
    const menu = $('pause-menu'), sheets = { settings: $('settings-sheet'), help: $('guide-sheet'), lobby: $('lobby-sheet') };
    const page = document.body, reduced = () => ububallArcade.motion.matches;
    const write = (el, value) => { if (el.textContent !== value) el.textContent = value; };
    const word = (id, value) => write($(id).querySelector('.block'), value);
    const local = () => !state.online?.active;

    // The rink moves clear of the list or the sheet, and the score goes along. A device lying flat keeps its rink still.
    function makeRoom(what) {
      const score = document.querySelector('.bug-center'), from = score.getBoundingClientRect();
      camera(() => { if (what) page.dataset.over = what; else delete page.dataset.over; });
      const to = score.getBoundingClientRect(), middle = r => [r.x + r.width / 2, r.y + r.height / 2], [a, b] = [middle(from), middle(to)];
      if (!state.cameraMove || !to.width || page.classList.contains('tabletop')) return;
      score.animate([{ transform: `translate(${a[0] - b[0]}px, ${a[1] - b[1]}px) scale(${from.width / to.width})` }, { transform: 'none' }], state.cameraMove.effect.getTiming());
    }
    // While the match is held its ice frosts over.
    const FROST_MS = 320;
    let frostFrame = 0;
    function frost(on) {
      const fx = state.fieldEffects, from = fx.frost, start = performance.now();
      cancelAnimationFrame(frostFrame);
      const step = now => {
        const t = reduced() ? 1 : Math.min(1, Math.max(0, now - start) / FROST_MS);
        fx.frost = from + (Number(on) - from) * t;
        draw();
        if (t < 1) frostFrame = requestAnimationFrame(step);
      };
      if (from !== Number(on)) step(start);
    }

    // The word for leaving names what it does. With more than one way out it opens them.
    function wayOut() {
      const consequence = state.online?.active && state.online.leaveConsequence();
      return { cost: Boolean(consequence), name: consequence === 'forfeit' ? 'Forfeit match' : consequence === 'handoff' ? 'Leave match' :
        state.tournamentMatch ? 'Back to bracket' : state.inDiscord ? 'Back to lobby' : 'Back to home' };
    }
    const waysOut = () => !$('pause-restart').hidden || !$('pause-end-match').hidden;
    function status() {
      const live = Boolean(state.online?.active), s = live && state.online.state, timer = $('blitz-clock'), { cost, name } = wayOut(), several = waysOut();
      menu.toggleAttribute('data-live', live);
      write($('pause-status'), (live ? 'Live' : 'Paused') + (timer.hidden ? '' : ' · ' + timer.textContent));
      const target = $('match-progress').textContent || 'First to ' + ububallMatch.goalsToWin(state.fieldView.rules);
      // The mode names wrap together below the target on a narrow pause panel.
      const modes = Array.from($('mode-tags').children, tag => tag.title).join('\u00a0+\u00a0');
      const note = !live ? '' : s.phase === 'plan' && s.deadline === null ? 'Clock held for reconnection' :
        state.onlineDisconnected ? 'Reconnecting…' : 'Play continues while this menu is open.';
      write($('pause-context'), `Turn ${$('turn-label').textContent} · ${target}${modes && '\u2003' + modes}${note && '\n' + note}`);
      word('pause-leave', several ? 'Leave' : name);
      word('pause-home', name);
      $('pause-leave').classList.toggle('danger', !several && cost);
    }
    function show(next, focus = true) {
      menu.dataset.page = next;
      $('pause-back').hidden = next === 'root';
      if (focus) $(next === 'root' ? 'pause-leave' : 'pause-home').focus({ preventScroll: true });
    }

    let refresh = 0;
    function open() {
      const joining = state.online?.spectating || isCpuSpectate();
      word('pause-resume', state.online?.active && !joining ? 'Back to match' : 'Resume');
      $('pause-lobby').hidden = !state.inDiscord;
      $('pause-restart').hidden = !local() || Boolean(state.tournamentMatch) || state.touring;
      $('pause-restart').disabled = $('new-match').disabled;
      $('pause-end-match').hidden = !local() || !matchInProgress() || state.touring;
      $('pause-explain').hidden = !local() || !matchInProgress() || state.inDiscord || state.touring;
      if ($('pause-explain').hidden) $('pause-home').removeAttribute('aria-describedby');
      else $('pause-home').setAttribute('aria-describedby', 'pause-explain');
      show('root', false);
      status();
      makeRoom('pause');
      menu.showModal();
      $('pause-resume').focus({ preventScroll: true });
      if (state.online?.active) refresh = setInterval(status, 200);
      else frost(true);
    }
    menu.addEventListener('close', () => {
      clearInterval(refresh);
      for (const sheet of Object.values(sheets)) if (sheet.open) sheet.close();
      if (page.dataset.over) makeRoom('');
      frost(false);
    });
    menu.addEventListener('cancel', event => { if (menu.dataset.page !== 'root') { event.preventDefault(); show('root'); } });
    $('pause-resume').onclick = () => menu.close();
    $('pause-back').onclick = () => show('root');
    $('pause-stats').onclick = openStats;
    $('pause-leave').onclick = () => waysOut() ? show('leave') : leaveMatch($('pause-leave'), false);
    $('pause-home').onclick = () => leaveMatch($('pause-home'), false);
    $('pause-end-match').onclick = () => leaveMatch($('pause-end-match'), true);

    // ---- The sheets. Over a paused match the rink moves to their other side. ----
    function lessons() {
      const rules = state.fieldView.rules, touch = matchMedia('(any-pointer: coarse)').matches, n = plannerIndices().length;
      const rows = [], lesson = (icon, name, words) => {
        const row = Object.assign(document.createElement('div'), { className: 'guide-row' }), copy = document.createElement('div');
        copy.append(Object.assign(document.createElement('strong'), { textContent: name }), words);
        row.append(gameUi.icon(icon), copy);
        rows.push(row);
      };
      const keys = n > 1 ? ' Space cycles skaters. Keys 1–' + n + ' select them.' : '';
      lesson('hand-finger-down', 'Aim and power', aimHelp() + (touch ? '' : ' A/D aim, W/S change power.' + keys));
      if (touch) lesson('arrows-left-right', 'Spin on the ice', 'Hold your aim. Slide a second finger left or right to curve the shot. Undo cancels the drag.');
      lesson('rotate-clockwise', 'Fine adjustments', touch ? 'Drag a knob up or right to increase it. Hold a second finger down for finer control. Tap for ± steps.' :
        'Scroll over the rink or press Q/E for spin. Drag a knob with Shift for finer control.');
      if (rules.settings.mechanics?.guard.enabled !== false) lesson('shield', 'Guard', 'Tap the selected ubu or ' +
        (touch ? 'use Guard' : 'press G') + ' to brake and brace for hits.');
      if (ububallMatch.supersOn(rules)) lesson('sparkles', 'Super', 'At full charge its key turns pink. ' + (touch ? 'Tap' : 'Press') + ' it to arm the super before launch, and again to disarm.');
      if (!state.touring) lesson('arrow-back-up', 'Undo', 'Undo reverses your last edit' + (touch ? '.' : ' (Ctrl/Cmd+Z). Reset clears the selected ubu’s plan.'));
      const action = state.phase === 'plan' ? $('launch-label').textContent : state.online?.active ? 'Lock in' : 'Launch';
      lesson('player-play', action, 'Plan for ' + (n > 1 ? 'any of your ' + n + ' ubus' : 'your ubu') +
        (touch ? ', then tap ' + action + '.' : ', then press Enter.') + (state.online?.active || ububallMatch.planningMilliseconds(rules) != null ? ' The timer also submits your moves.' : '') + ' Both teams move together.');
      $('guide-rows').replaceChildren(...rows);
      $('match-help-tour').hidden = !local() || state.touring || Boolean(state.tournamentMatch);
    }
    function openSheet(name) {
      if (name === 'settings') showViewSettings();
      if (name === 'help') lessons();
      if (menu.open) makeRoom('sheet');
      sheets[name].querySelector('.sheet-body').scrollTop = 0;
      sheets[name].showModal();
    }
    for (const sheet of Object.values(sheets)) {
      sheet.addEventListener('close', () => { if (menu.open) makeRoom('pause'); });
      sheet.addEventListener('click', event => { if (event.target === sheet || event.target.closest('[data-close]')) sheet.close(); });
    }
    for (const name of Object.keys(sheets)) $('pause-' + name).onclick = () => openSheet(name);

    // A tap anywhere on the row toggles. A swipe on the cap chooses a direction, relative to the planner even in rotated
    // tabletop play.
    for (const root of [menu, sheets.settings]) {
      let swipe;
      root.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || !event.target.closest('.switch-rail')) return;
        const button = event.target.closest('button');
        if (button.disabled) return;
        button.setPointerCapture(event.pointerId);
        swipe = { button, x: event.clientX, y: event.clientY };
      });
      root.addEventListener('pointercancel', () => { swipe = null; });
      root.addEventListener('click', event => {
        const start = swipe;
        swipe = null;
        if (!start || !event.detail || !start.button.contains(event.target)) return;
        const turn = uiTurn() * Math.PI / 180;
        const dx = (event.clientX - start.x) * Math.cos(turn) + (event.clientY - start.y) * Math.sin(turn);
        if (Math.abs(dx) > 15 && (dx > 0) === (start.button.getAttribute('aria-checked') === 'true')) event.stopPropagation();
      }, true);
      root.addEventListener('click', event => {
        const setting = event.target.closest('.setting');
        // Spectator access is confirmed asynchronously by the room.
        if (event.isTrusted && setting?.matches('[role=switch]:not(#pause-allow-watch)')) ububallArcade.switchFeedback(setting.getAttribute('aria-checked') === 'true');
      });
    }
    // The rink follows the orientation media query after the window's resize event.
    addEventListener('resize', () => { if (sheets.settings.open) requestAnimationFrame(showViewSettings); });
    return { open, openSheet };
  }
  return { create };
})();
