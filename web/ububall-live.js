/* Player presence, temporary controls and postgame choices. The match owns all timers. */
window.ububallLive = (() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
  const players = $('live-players'), tabs = $('cover-tabs'), options = $('next-options');
  const score = document.querySelector('.bug-center'), teams = [...score.querySelectorAll('.bug-team')];
  const status = $('summary-rematch-status'), next = $('next-match'), againBtn = $('summary-rematch');
  const label = (key, text) => ububallResults.label(key, text);
  const seconds = ms => Math.max(0, Math.ceil(ms / 1000));
  const name = (v, i) => !v.spectator && i === v.seat ? 'You' : ububallLobby.label(v, i);
  let stateRoomVersion = 0;
  let last, lastGroup, timer, pending, reconnected = 0, offline = false, note;
  function notice(text) { note = { text, until: Date.now() + 3000 }; }
  function currentNotice() { return note && Date.now() < note.until ? note.text : ''; }
  for (const dialog of [players, options]) dialog.querySelector('header button').onclick = () => dialog.close();
  // The score is the way into the list of players.
  const live = () => Boolean(document.body.dataset.liveGame);
  function open() {
    if (live() && !players.open) players.showModal();
  }
  score.addEventListener('click', open);
  score.addEventListener('keydown', e => {
    if (live() && ['Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
  });
  function clear() {
    last = pending = lastGroup = note = null;
    stateRoomVersion = 0; reconnected = 0; offline = false;
    clearInterval(timer);
    players.close(); options.close();
    tabs.hidden = next.hidden = true;
    tabs.replaceChildren();
    quiet();
    $('room-banner').hidden = true;
    $('match-summary').removeAttribute('data-online');
    for (const pill of $('hud-own').children) pill.classList.remove('off-group');
  }
  function quiet() {
    players.close(); tabs.hidden = true;
    document.body.removeAttribute('data-live-game');
    for (const key of ['role', 'aria-label', 'aria-haspopup', 'tabindex']) score.removeAttribute(key);
    for (const mark of score.querySelectorAll('.live-mark')) mark.remove();
  }
  function presence(v, i) {
    if (v.left[i]) return 'Left';
    if (!v.connected[i]) return 'Offline';
    if (!v.owners?.[i]?.length) return 'Back next turn';
    if (v.phase !== 'plan') return 'In play';
    if (v.spectator) return 'On ice';
    return v.locked[i] ? 'Locked' : 'Planning';
  }
  function roster(v) {
    const list = $('live-roster');
    list.replaceChildren();
    for (const side of [0, 1]) {
      const group = el('section', '');
      group.dataset.side = side;
      group.append(el('h3', side ? 'Amethyst' : 'Saffron'));
      v.sides.forEach((team, i) => {
        if (side !== team) return;
        const row = el('div', '', 'live-seat');
        const who = el('div', '');
        who.append(el('strong', ububallLobby.label(v, i) + (!v.spectator && i === v.seat ? ' · You' : '')));
        const ids = v.owners?.[i] || [], extra = ids.filter(id => v.home && !v.home[i].includes(id)).length;
        who.append(el('small', ids.length + (ids.length === 1 ? ' ubu' : ' ubus') + (extra ? ' · ' + extra + ' covering' : '')));
        const state = presence(v, i);
        row.append(ububallLobby.portrait(v, i), who, el('b', state, state === 'Locked' ? 'is-locked' : ''));
        group.append(row);
      });
      list.append(group);
    }
  }
  function groupControls(room, picked, select) {
    const groups = room?.home && !room.spectator && room.phase === 'plan'
      ? room.home.map(ids => ids.filter(i => room.owned.includes(i))) : [];
    const split = groups.filter(g => g.length).length > 1;
    const active = groups.findIndex(ids => ids.includes(picked));
    const key = split ? groups.map(g => g.join()).join('/') : '';
    if (key !== lastGroup) {
      lastGroup = key; tabs.replaceChildren(); tabs.hidden = !split;
      if (split) groups.forEach((ids, i) => {
        if (!ids.length) return;
        const btn = el('button', (i === room.seat ? 'Yours' : name(room, i)) + ' · ' + ids.length);
        btn.type = 'button'; btn.dataset.seat = i;
        btn.onclick = () => select(ids[0]);
        tabs.append(btn);
      });
    }
    for (const btn of tabs.children) btn.setAttribute('aria-pressed', String(+btn.dataset.seat === active));
    for (const pill of $('hud-own').children) {
      const id = Number(pill.id.split('-').pop());
      pill.classList.toggle('off-group', split && active >= 0 && !groups[active].includes(id));
    }
  }
  function sync(state, select) {
    const s = state.online.state;
    if (!s?.game || s.phase === 'over') {
      if (live()) quiet();
      return;
    }
    const v = s.room || s;
    if (s.room || lastGroup) groupControls(s.room, state.selected, select);
    const key = [v.revision, v.phase, v.locked, state.onlineDisconnected, state.phase].join('|');
    document.body.dataset.liveGame = s.spectator ? 'watch' : 'play';
    score.tabIndex = 0;
    for (const [key, value] of [['role', 'button'], ['aria-label', 'Players'], ['aria-haspopup', 'dialog']]) score.setAttribute(key, value);
    if (state.phase === 'waiting') {
      const phase = state.onlineDisconnected ? 'Rejoining' : v.spectator ? 'Watching' :
        !v.planOpen ? 'Paused' : !v.owners[v.seat]?.length ? 'Returning' :
        v.locked[v.seat] ? 'Locked' : state.online.pendingLock ? 'Sending…' : 'Connecting…';
      $('phase').textContent = phase;
      const waiting = v.sides.flatMap((side, i) => i !== v.seat && v.connected[i] && v.owners?.[i]?.length && !v.locked[i] ? [name(v, i)] : []);
      $('launch-label').textContent = phase === 'Returning' ? 'Back next turn' : phase === 'Locked' ? 'Locked in' : phase;
      if (phase === 'Locked' && waiting.length) {
        const plan = $('launch-plan');
        plan.hidden = false;
        plan.textContent = 'Waiting for ' + (waiting.length === 1 ? waiting[0] : waiting.length + ' players');
      }
    } else if (state.phase === 'plan' && !s.spectator && !tabs.hidden) {
      $('launch-label').textContent = 'Lock in ' + v.owned.length;
    }
    const away = state.onlineDisconnected || !s.room && !v.connected.every(Boolean);
    if (offline && !away) reconnected = Date.now() + 2600;
    offline = away;
    if (last === key) return;
    last = key;
    roster(v);
    const stats = $('watch-totals');
    stats.replaceChildren();
    if (v.spectator) {
      for (const [key, label] of [['shots', 'Shots'], ['saves', 'Saves'], ['checks', 'Checks']]) {
        const data = v.game.tally?.[key];
        const count = side => v.sides.reduce((total, team, i) => team !== side ? total :
          total + v.owners[i].reduce((sum, id) => sum + (data?.[id] || 0), 0), 0);
        const row = el('span', '');
        row.append(el('b', count(0)), label, el('b', count(1)));
        stats.append(row);
      }
    }
    // A side's plate has its player's face, and a tick once everyone on it has locked in.
    for (const side of [0, 1]) {
      for (const mark of teams[side].querySelectorAll('.live-mark')) mark.remove();
      const seats = v.sides.flatMap((team, i) => team === side && !v.left[i] ? [i] : []), called = teams[side].querySelector('span:not(.bug-score)');
      const active = seats.filter(i => v.connected[i] && v.owners?.[i]?.length), locked = active.filter(i => v.locked?.[i]).length;
      if (seats.length === 1) { const face = el('i', '', 'live-mark live-face'); face.append(ububallLobby.portrait(v, seats[0])); if (side) called.after(face); else called.before(face); }
      if (s.spectator || v.phase !== 'plan' || !active.length) continue;
      const done = locked === active.length, mark = el('b', done || active.length < 2 ? '' : locked + '/' + active.length, 'live-mark live-lock');
      if (done) mark.append(gameUi.icon('check')); else if (active.length < 2) continue;
      if (side) called.before(mark); else called.after(mark);
    }
  }
  function clock(state, s) {
    const banner = $('room-banner'), message = $('room-message'), now = state.online.now();
    const other = 1 - s.seat;
    let text = '';
    if (state.onlineDisconnected) text = 'Reconnecting…';
    else if (!s.spectator && !s.connected[other] && s.disconnectedAt[other] != null) {
      const claim = seconds(s.disconnectedAt[other] + ububallMatch.ONLINE.CLAIM_MS - now);
      const resume = s.pauseEnds ? seconds(s.pauseEnds - now) : 0;
      const clock = resume ? 'Clock resumes in ' + resume + 's' : s.deadline ? 'Clock running' : '';
      const win = claim ? 'Claim win in ' + claim + 's' : '';
      text = s.names[other] + ' disconnected\n' + (resume && resume === claim ?
        'Clock resumes and you can claim a win in ' + claim + 's' : [clock, win].filter(Boolean).join(' · '));
    } else if (currentNotice()) text = currentNotice();
    else if (Date.now() < reconnected) text = 'Reconnected · ' + (s.locked[s.seat] ? 'Moves locked' : 'Back in play');
    if (message.textContent !== text) message.textContent = text;
    if (banner.hidden !== !text) banner.hidden = !text;
    if (players.open) {
      const value = text ? text + ($('online-forfeit').hidden ? '' : ' · You can claim a win') : s.deadline ? 'Live · ' + seconds(s.deadline - now) + 's left' : 'Live match';
      if ($('live-clock').textContent !== value) $('live-clock').textContent = value;
    }
  }
  function roomFooter(v) {
    if (stateRoomVersion > (v.revision ?? 0)) return;
    stateRoomVersion = v.revision ?? 0;
    const back = v.connected.filter((on, i) => on && !v.left[i] && v.reviewing && !v.reviewing[i]).length;
    const total = v.left.filter(left => !left).length;
    status.replaceChildren();
    const list = el('span', '', 'returning');
    for (let i = 0; i < v.sides.length; i++) {
      const note = v.left[i] ? 'Left' : !v.connected[i] ? 'Offline' : v.reviewing && !v.reviewing[i] ? 'In room' : 'Results';
      const chip = el('span', '', 'live-side' + (note === 'In room' ? ' is-back' : ''));
      chip.dataset.side = v.sides[i];
      chip.role = 'img';
      chip.ariaLabel = chip.dataset.tip = name(v, i) + ' · ' + note;
      chip.append(ububallLobby.portrait(v, i));
      list.append(chip);
    }
    status.append(list, el('small', back + ' of ' + total + ' back · Host ' + ububallLobby.label(v, v.hostSeat)));
    label(againBtn, 'Return to room');
  }
  // A public opponent who timed out can still return. Keep existing offers actionable.
  function opponentGone(s, i) {
    return s.left[i] || (s.matchKind === 'online' && s.winner === s.seat && s.game.phase !== 'over' &&
      !s.connected[i] && !s.rematch.some(Boolean));
  }
  function again(online) {
    if ($('match-summary').dataset.online === 'last') { $('match-summary').close(); return; }
    const s = online.state;
    if (s.spectator) return;
    if (!s.room && opponentGone(s, 1 - s.seat)) { if (s.matchKind === 'online') $('find-another').click(); return; }
    online.rematch(!s.room && s.rematch[s.seat] ? 'cancel' : s.offer || 'same');
  }
  function footer(state, s) {
    clearInterval(timer);
    pending = state.online;
    const mode = s.spectator ? 'watch' : s.room ? 'room' : 'duel';
    $('match-summary').dataset.online = mode;
    $('online-rematch').hidden = true;
    againBtn.hidden = s.spectator; againBtn.disabled = false;
    next.hidden = true;
    if (s.spectator) {
      label($('summary-leave'), 'Stop watching');
      status.textContent = ''; return;
    }
    if (s.room) { roomFooter(s.room); return; }
    const i = 1 - s.seat, them = s.names[i], mine = s.rematch[s.seat], theirs = s.rematch[i];
    $('find-another').hidden = s.matchKind !== 'online';
    if (opponentGone(s, i)) {
      status.textContent = them + (s.left[i] ? ' left the match.' : ' is offline.');
      againBtn.hidden = $('find-another').hidden; label(againBtn, 'Find another');
      options.close(); return;
    }
    next.hidden = mine || theirs;
    if (next.hidden) options.close();
    const offer = s.offer === 'swap' ? 'Swap sides' : s.offer === 'teams' ? 'Change teams' : 'Same teams and sides';
    label(againBtn, mine ? 'Cancel' : theirs ? 'Accept rematch' : 'Rematch');
    const update = () => {
      const countdown = s.rematchAt ? seconds(s.rematchAt - pending.now()) : 0;
      status.textContent = s.rematchAt ? (countdown ? 'Faceoff in ' + countdown : 'Taking the ice…') :
        mine ? (s.connected[i] ? 'Waiting for ' + them : them + ' is offline') :
        theirs ? them + ' wants a rematch' : 'Another game?';
      status.append(el('small', offer + ' · ' + ububallMatch.rulesName(s.game.rules)));
    };
    update();
    if (s.rematchAt) timer = setInterval(update, 500);
  }
  next.onclick = () => options.showModal();
  for (const btn of options.querySelectorAll('[data-offer]')) btn.onclick = () => {
    options.close(); pending?.rematch(btn.dataset.offer);
  };
  return { sync, clock, footer, roomFooter, again, clear, notice, currentNotice };
})();
