'use strict';
(() => {
  const Go = arcadeGo, Room = arcadeRoom, net = window.ubuArcadeSession;
  const root = document.getElementById('arcade');
  const $ = selector => root.querySelector(selector);
  const sides = ['Saffron', 'Amethyst'];
  const opponents = [
    { id: 'rookie', face: 81, name: 'Chump', level: 'Easy', style: 'Spots a catch. Misses a trap.' },
    { id: 'fella', face: 94, name: 'Fella', level: 'Easy–Medium', style: 'Shadows your last move.' },
    { id: 'scrapper', face: 107, name: 'Goon', level: 'Medium', style: 'Hunts weak groups.' },
    { id: 'builder', face: 51, name: 'Brick', level: 'Medium', style: 'Walls off territory.' },
    { id: 'tactician', face: 78, name: 'Charged', level: 'Hard', style: 'Reads ahead and sets traps.' }
  ];
  let cpu, worker, job, cpuFailed = false;
  const opponentSeed = opponent => 'opponent/' + opponent.face;
  const uid = () => crypto.randomUUID();
  const previewSeed = uid();
  let bowlSeed, bowlStones;
  let table = Room.create(Go.defaults), online, invite, pending, review, tutorial, busy = false, connecting = false;
  let liveMessage = '', offset = 0, lastUrl, rendered, turnTimer, noticeTimer;
  const now = () => Date.now() + offset;
  const store = (key, value) => { try { localStorage.setItem('arcade-' + key, String(value)); } catch {} };
  const read = (key, fallback) => { try { return (localStorage.getItem('arcade-' + key) ?? String(fallback)) === 'true'; } catch { return fallback; } };
  const preferences = { faces: read('faces', true), atari: read('atari', false), confirm: read('confirm', false) };
  const sideOf = () => online ? Room.seat(table, table.seat) : cpu ? Room.seat(table, 0) : table.game?.turn ?? 0;
  const cpuTurn = () => cpu && table.game?.phase === 'play' && table.game.turn !== sideOf();
  const joined = () => online && Room.here(table) && online.live;
  const unavailable = () => busy || online && (!joined() || table.closed);
  const str = n => String(n).padStart(2, '0');
  const time = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + str(s % 60); };
  const title = opt => opt.firstCapture ? 'First Capture' : 'Go';
  const sizeLabel = n => n + '×' + n;
  const configs = [0, 5, 10, 20, 30];
  const coords = (n, x, y) => (n - y) * n + 'ABCDEFGHJKLMNOPQRST'.indexOf(x);
  // A legal example. E4 takes the last liberty of the two stones at E5 and F5.
  const examples = new Map();
  function sample(n) {
    if (examples.has(n)) return examples.get(n);
    const g = Go.create({ ...Go.defaults, size: n }, previewSeed);
    const lines = ['B7 C7 C6 D5 E6 F6 G5 F4 C3 C4 B4 G8 G7 H5', 'E5 F5 D6 D7 E7 F7 G6 H6 G4 H4 F3 E3 E2 G3'].map(a => a.split(' '));
    const d = (n - 9) / 2;
    for (let i = 0; i < lines[0].length; i++) for (const line of lines) {
      const [x, y] = line[i];
      Go.play(g, g.turn, { action: 'place', point: coords(n, x, +y) + d - d * n });
    }
    examples.set(n, g);
    return g;
  }

  root.innerHTML = '<section class="go-table"><div class="go-wood" id="arcade-board"></div>' +
    '<div class="go-rail"><div class="go-heading"><h1>Go</h1><span></span><button class="icon-button" aria-label="Display settings" data-do="display"><i data-icon="dots"></i></button></div>' +
    '<div class="go-panel"></div><div class="go-notice" role="status" hidden></div></div></section>';
  gameUi.fillIcons(root);
  const panel = $('.go-panel');
  const board = createGoBoard($('.go-wood'), { select, report: notice });
  function notice(text) {
    const el = $('.go-notice');
    clearTimeout(noticeTimer);
    el.textContent = text;
    el.hidden = !text;
    if (text) noticeTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }
  function element(tag, className, content) {
    const el = document.createElement(tag);
    el.className = className;
    if (content != null) el.textContent = content;
    return el;
  }
  function button(label, action, kind = 'cabinet', disabled = false, icon) {
    const b = element('button', kind, label);
    b.type = 'button';
    b.dataset.do = action;
    if (icon) b.prepend(gameUi.icon(icon));
    b.disabled = !!disabled;
    return b;
  }
  function row(...items) {
    const el = element('div', 'go-options');
    el.append(...items);
    return el;
  }
  function line(text, type = '') {
    const el = element('p', 'go-copy ' + type, text);
    panel.append(el);
    return el;
  }
  function choice(key, labels, values, current) {
    const options = row(...labels.map((label, i) => {
      const b = button(label, key + ':' + values[i], 'go-choice', busy || online && (table.seat !== 0 || table.closed || !online.live));
      b.setAttribute('aria-pressed', current === values[i]);
      return b;
    }));
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', key === 'size' ? 'Board size' : 'Rules');
    panel.append(options);
  }
  function setup() {
    const o = table.settings;
    if (invite) {
      line('Private room', 'go-call');
      panel.append(button('Join room', 'join', 'primary', connecting, 'player-play'), button('Back to Arcade', 'back', 'quiet', connecting));
      return;
    }
    if (online) {
      const label = table.names.map((n, i) => n ? (table.seat === i ? 'You' : n) + (table.ready[i] ? ' · Ready' : '') : 'Waiting…');
      panel.append(row(...label.map((text, i) => element('strong', 'go-name ' + (i === o.first ? 'saffron' : 'amethyst'), text))));
    }
    choice('size', [9, 13, 19].map(sizeLabel), [9, 13, 19], o.size);
    choice('rules', ['Go', 'First Capture'], [0, 1], Number(o.firstCapture));
    const summary = [o.minutes ? o.minutes + ' min each' : 'Untimed'];
    if (!o.firstCapture) summary.push(o.komi + ' komi');
    const rules = button(summary.join(' · '), 'options', 'go-detail', busy || connecting || online && (table.seat !== 0 || !online.live || table.closed));
    if (!rules.disabled) rules.append(gameUi.icon('chevron-right'));
    panel.append(rules);
    if (online) {
      if (table.closed) line('The host left the room.');
      else if (table.names[1]) {
        if (!Room.here(table)) line('Waiting for connection…');
        panel.append(button(table.ready[table.seat] ? 'Cancel ready' : 'Ready', 'ready', 'primary', unavailable(), 'check'));
      } else panel.append(button('Invite a friend', 'invite', 'primary', false, 'share'));
      panel.append(row(button('How to play', 'help', 'quiet'), button('Leave room', 'exit', 'quiet')));
    } else {
      panel.append(button('Play against CPU', 'cpu', 'primary', connecting, 'player-play'),
        row(button('Play locally', 'ready', 'cabinet', connecting),
          button(connecting ? 'Connecting…' : 'Invite a friend', 'host', 'cabinet', connecting)),
        row(button('How to play', 'lesson', 'quiet', connecting, 'help'), button('Join room', 'paste', 'quiet', connecting)));
    }
  }

  async function pickOpponent() {
    const before = table;
    let picked = cpu || opponents[0], side = cpu ? sideOf() : 0;
    const box = element('div', 'go-dialog go-opponents');
    const choices = opponents.map(opponent => {
      const b = button('', '', 'go-opponent');
      const face = element('span', 'go-bowl');
      b.append(face, element('strong', '', opponent.name), element('span', '', opponent.level),
        element('small', '', opponent.style));
      b.onclick = () => { picked = opponent; refresh(); };
      return b;
    });
    const teams = sides.map((label, i) => {
      const b = button(label, '', i ? 'amethyst' : 'saffron');
      b.onclick = () => { side = i; refresh(); };
      return b;
    });
    function refresh() {
      choices.forEach((b, i) => {
        b.setAttribute('aria-pressed', picked === opponents[i]);
        if (b.dataset.side !== String(side)) {
          b.dataset.side = side;
          b.firstChild.replaceChildren(goStone(opponentSeed(opponents[i]), side ? 1 : -1));
        }
      });
      teams.forEach((b, i) => b.setAttribute('aria-pressed', i === side));
    }
    refresh();
    const colors = row(...teams);
    colors.classList.add('go-colors');
    const team = element('div', 'go-as');
    team.append(element('strong', '', 'Play as'), colors);
    box.append(...choices, team);
    if (!await gameUi.confirm({ title: 'Choose your opponent', preview: box, confirmLabel: 'Start game' }) ||
        before !== table || table.game || online || root.hidden) return;
    const settings = { ...table.settings, first: side };
    if (cpu !== picked) table = Room.create(settings);
    else Room.act(table, 0, { action: 'settings', settings }, now(), true);
    cpu = picked;
    await send({ action: 'ready' });
  }

  function localName(seat) {
    return cpu ? (seat ? cpu.name : 'You') : 'Player ' + (seat + 1);
  }
  function players(g) {
    const elements = [];
    if (bowlSeed !== g.seed) {
      bowlSeed = g.seed;
      bowlStones = sides.map((_, i) => goStone(cpu && i !== sideOf() ? opponentSeed(cpu) : g.seed + '/bowl', i ? -1 : 1));
    }
    const score = g.phase === 'score' || g.result?.reason === 'score' ? Go.score(g) : null;
    sides.forEach((side, i) => {
      const seat = Room.seat(table, i), name = online ? table.names[seat] : cpu || table.number > 1 ? localName(seat) : side;
      const el = element('div', 'go-player ' + (i === 0 ? 'saffron' : 'amethyst'));
      el.classList.toggle('go-current', g.phase === 'play' && g.turn === i && review == null);
      const bowl = element('div', 'go-bowl');
      bowl.dataset.side = i;
      bowl.append(bowlStones[i]);
      const info = element('div', 'go-who');
      info.append(element('strong', '', online && table.seat === seat ? 'You' : name),
        element('small', '', score ? score.total[i] + (score.total[i] === 1 ? ' point' : ' points') : g.taken[i] + ' captured'));
      if (g.rules.minutes && g.phase === 'play' && review == null) info.append(element('time', 'go-clock'));
      el.append(bowl, info);
      elements.push(el);
    });
    panel.append(row(...elements));
    if (score) {
      const list = element('div', 'go-totals');
      for (const [label, pair] of [['Stones', score.stones], ['Territory', score.territory], ['Komi', [0, g.rules.komi]], ['Captures', g.taken]]) {
        list.append(element('span', '', pair[0]), element('span', '', label), element('span', '', pair[1]));
      }
      panel.append(list);
    }
  }
  function result(g) {
    const { winner, reason } = g.result;
    const margin = reason === 'score' ? Math.abs(Go.score(g).total[0] - Go.score(g).total[1]) : 0;
    const victor = winner === null ? 'Draw' : sides[winner] + ' wins' + (margin ? ' by ' + margin : '');
    line(victor, 'go-call ' + (winner === null ? '' : winner ? 'amethyst' : 'saffron'));
    if (reason !== 'score') line({ capture: 'First capture', time: 'Time ran out', resign: sides[1 - winner] + (table.closed ? ' left' : ' resigned'), disconnect: 'Opponent disconnected', passes: 'Both players passed' }[reason]);
    if (!table.closed) {
      const offer = table.offer;
      if (offer) {
        const own = offer.from === table.seat;
        line(own ? 'Waiting for your friend…' : offer.action === 'swap' ? 'Rematch with sides swapped?' : 'Play again?');
        if (!own) panel.append(button('Accept', offer.action, 'primary', unavailable()));
        panel.append(button(own ? 'Cancel' : 'Decline', 'cancel', 'cabinet', busy));
      } else {
        panel.append(row(button('Rematch', 'rematch', 'primary', unavailable()), button('Swap sides', 'swap', 'cabinet', unavailable())));
        if (!online || !table.seat) panel.append(button('Change settings', 'settings', 'cabinet', busy));
      }
    } else line('Your opponent left the room.');
    if (g.moves.length) panel.append(button('Review moves', 'review', 'quiet', false, 'rotate'));
    panel.append(button(online ? 'Leave room' : 'Back to Arcade', 'exit', 'quiet'));
  }
  function updateClock() {
    if (root.hidden || !table.game || review != null) return;
    const t = now();
    if (!online && Room.expire(table, t)) { render(); return; }
    panel.querySelectorAll('.go-clock').forEach((el, i) => {
      el.textContent = time(table.remaining[i] - (table.since !== null && table.game.turn === i ? t - table.since : 0));
    });
    const claim = $('[data-do="claim"]');
    if (claim) {
      const delay = Math.ceil((table.away[1 - table.seat] + Room.grace - t) / 1000);
      claim.disabled = busy || !online.live || delay > 0;
      claim.textContent = delay > 0 ? 'Reconnect grace · ' + delay + 's' : 'Claim win';
    }
  }
  function controls(g) {
    players(g);
    if (review != null) {
      const n = g.moves.length, max = table.game.moves.length;
      const point = g.moves.at(-1);
      line(n ? 'Move ' + n + ' of ' + max + ' · ' + (point === -1 ? 'Pass' : Go.pointName(g.rules.size, point)) : 'Opening board', 'go-call');
      const slider = element('input', 'go-review');
      slider.type = 'range'; slider.min = 0; slider.max = max; slider.value = n;
      slider.setAttribute('aria-label', 'Move');
      slider.oninput = () => {
        review = Number(slider.value);
        const frame = position();
        drawOnly(frame);
        $('.go-call').textContent = 'Move ' + review + ' of ' + max;
        panel.querySelectorAll('.go-who small').forEach((el, i) => { el.textContent = frame.taken[i] + ' captured'; });
      };
      slider.onchange = () => render();
      panel.append(slider, row(button('Previous', 'prev', 'cabinet', !n), button('Next', 'next', 'cabinet', n === max)), button('Results', 'done'));
      return;
    }
    if (g.result) { result(g); return; }
    if (online && table.away[1 - table.seat] !== null) {
      line('Your opponent disconnected.');
      panel.append(button('Waiting…', 'claim', 'primary', true), button('Leave room', 'exit', 'quiet'));
      return;
    }
    if (g.phase === 'score') {
      line(cpu ? 'Mark any dead groups. You have the final say.' : 'Tap dead groups to mark them. Tap again to restore.');
      const i = online || cpu ? sideOf() : Number(g.accepted[0]);
      panel.append(button(g.accepted[i] ? 'Waiting for agreement…' : (online || cpu ? 'Accept score' : sides[i] + ' accepts'),
        'accept', 'primary', unavailable() || g.accepted[i]), button('Resume play', 'resume', 'cabinet', unavailable()));
    } else {
      const can = !unavailable() && sideOf() === g.turn;
      const turn = cpuTurn() ? cpu.name + (cpuFailed ? ' couldn’t move' : ' is thinking…') :
        (online || cpu) && sideOf() === g.turn ? 'Your turn' : sides[g.turn] + ' to play';
      line(turn, 'go-call ' + (g.turn ? 'amethyst' : 'saffron')).setAttribute('role', 'status');
      if (g.passes === 1) line(sides[1 - g.turn] + ' passed');
      if (cpuFailed && cpuTurn()) panel.append(button('Try again', 'retry', 'primary'));
      else if (pending != null) {
        panel.append(row(button('Play ' + Go.pointName(g.rules.size, pending), 'commit', 'primary', !can), button('Cancel', 'clear')));
      } else panel.append(button('Pass', 'pass', 'cabinet', !can));
    }
    panel.append(row(button('How to play', 'help', 'quiet'), button('Resign', 'resign', 'quiet', busy)));
    if (online) panel.append(button('Leave room', 'exit', 'quiet'));
  }
  const lessons = [
    'Place one ubu on an empty intersection. Stones connect across lines, never diagonally.',
    'Hold a stone to see its group and the empty points next to it. These are its liberties.',
    'The pair at E5 and F5 has one liberty left. Play Saffron at E4 to capture both.',
    'In Go, keep playing to surround empty space. A move cannot repeat a board position or leave your group without liberties.',
    'Pass when you’re done. Two passes start scoring. Mark dead groups together or resume play to settle a dispute. Living stones and surrounded points count, plus komi for Amethyst.'
  ];
  function lesson() {
    line('How to play · ' + (tutorial.step + 1) + ' / ' + lessons.length, 'go-call');
    line((tutorial.step === 3 ? 'First Capture ends here. ' : '') + lessons[tutorial.step], 'go-instruction');
    if (tutorial.step !== 2) panel.append(button(tutorial.step === lessons.length - 1 ? 'Got it' : 'Next', 'advance', 'primary'));
    else panel.append(button('Play E4', 'example', 'primary'));
    panel.append(button('Back to Arcade', 'back', 'quiet'));
  }
  function position() {
    if (tutorial) return tutorial.game;
    if (review == null) return table.game || sample(table.settings.size);
    const g = table.game;
    return { ...g, ...Go.replay(g, review), phase: 'review', result: null, dead: [], moves: g.moves.slice(0, review) };
  }
  function drawOnly(g = position()) {
    let interaction = 'inspect';
    if (tutorial) interaction = tutorial.step === 2 ? 'place' : 'inspect';
    else if (!table.game) interaction = 'demo';
    else if (!unavailable() && review == null) {
      if (g.phase === 'score') interaction = 'mark';
      else if (g.phase === 'play' && sideOf() === g.turn) interaction = 'place';
    }
    const same = rendered?.seed === g.seed && rendered.phase !== 'review' && review == null;
    board.draw(g, { interaction, atari: preferences.atari && interaction !== 'demo', pending: tutorial?.step === 2 ? 49 : pending,
      animate: same && rendered.count + 1 === g.moves.length, celebrate: same && rendered.phase !== 'over' && !!g.result });
    rendered = { seed: g.seed, count: g.moves.length, phase: g.phase };
  }
  function render() {
    if (cpu && !Room.active(table)) stopCpu();
    if (root.hidden) return;
    clearInterval(turnTimer);
    const g = position();
    const focus = panel.contains(document.activeElement) ? document.activeElement.dataset.do : null;
    panel.replaceChildren();
    root.classList.toggle('go-plain', !preferences.faces);
    $('.go-heading span').textContent = (g.rules.firstCapture ? 'First Capture · ' : '') + sizeLabel(g.rules.size);
    if (tutorial) lesson();
    else if (table.game) controls(g);
    else setup();
    if (online && liveMessage) panel.prepend(element('p', 'go-copy go-connection', liveMessage));
    if (table.history.length && !tutorial && review == null && !Room.active(table)) {
      const [a, b] = table.wins;
      panel.append(button('Series · ' + a + ' – ' + b, 'series', 'quiet', false, 'trophy'));
    }
    drawOnly(g);
    const view = tutorial ? 'lesson' : review != null ? 'review' : g === table.game ? g.phase : 'setup';
    if (root.dataset.view !== view) $('.go-rail').scrollTop = 0;
    root.dataset.view = view;
    if (focus) panel.querySelector('[data-do="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
    if (Room.active(table) && (table.settings.minutes || online && !Room.here(table))) {
      turnTimer = setInterval(updateClock, 250);
      updateClock();
    }
    if (cpuTurn() && !job && !cpuFailed) think();
  }

  function select(point, touch) {
    if (busy) return;
    if (tutorial) {
      if (point !== 49) { notice('Try E4, just below E5.'); return; }
      Go.play(tutorial.game, 0, { action: 'place', point });
      tutorial.step++;
      render();
      return;
    }
    const g = table.game;
    if (g.phase === 'score') { void send({ action: 'mark', point }); return; }
    if (touch || preferences.confirm) {
      try { Go.legal(g, point); } catch (error) { notice(error.message); return; }
      pending = point; render();
    } else void send({ action: 'place', point });
  }
  function update(next) {
    if (table.now && next.revision === table.revision) return;
    offset = next.now - Date.now();
    if (next.revision !== table.revision) pending = null;
    if (next.number !== table.number || !next.game) review = null;
    if (!table.names?.[1] && next.names[1]) {
      document.getElementById('invite-sheet')?.close();
      ububallArcade.cue('join');
    }
    table = next;
    render();
  }
  function stopCpu() {
    clearTimeout(job?.timer);
    worker?.terminate();
    job = worker = null;
    cpuFailed = false;
  }
  function switchToHuman() {
    if (!cpu) return;
    stopCpu();
    cpu = null;
    table = Room.create({ ...table.settings, first: 0 });
  }
  function think() {
    // One outstanding turn. Resigning, timing out or leaving invalidates
    // both a late worker response and a move waiting for its animation.
    const game = table.game, start = performance.now();
    const task = job = {};
    const left = table.since === null ? Infinity : Math.max(0, Room.deadline(table) - now());
    const budget = Math.min(500, left / 8);
    const current = () => job === task && game === table.game && cpuTurn();
    function failed() {
      if (!current()) return;
      stopCpu();
      cpuFailed = true;
      render();
    }
    function finish(move) {
      if (!current()) return;
      clearTimeout(task.timer);
      const delay = Math.min(420, left / 6) - (performance.now() - start);
      task.timer = setTimeout(() => {
        if (!current()) return;
        try {
          Room.act(table, 1, move, now(), true);
          job = null;
          render();
        } catch { failed(); }
      }, Math.max(0, delay));
    }
    async function fallback() {
      if (!current() || task.fallback) return;
      task.fallback = true;
      clearTimeout(task.timer);
      worker?.terminate();
      worker = null;
      try {
        await window.loadGoCPU();
        if (current()) finish(arcadeCpu.choose(game, cpu.id, Math.min(24, budget)));
      } catch { failed(); }
    }
    try {
      worker ||= new Worker('/go-cpu-worker.js');
      worker.onmessage = event => finish(event.data);
      worker.onmessageerror = worker.onerror = fallback;
      task.timer = setTimeout(fallback, Math.min(3500, left / 3));
      worker.postMessage({ game, id: cpu.id, budget });
    } catch { void fallback(); }
  }
  async function send(data) {
    if (busy || connecting) return;
    notice('');
    pending = null;
    try {
      if (online) {
        busy = true;
        const call = online.act(table, data);
        render();
        await call;
      } else {
        let side = table.game?.turn || 0;
        if (data.action === 'accept') side = Number(table.game.accepted[0]);
        const seat = !cpu && Room.active(table) ? Room.seat(table, side) : 0;
        Room.act(table, seat, data, now(), true);
        if (cpu && data.action === 'accept') Room.act(table, 1, data, now(), true);
      }
    } catch (error) { notice(gameUi.errorMessage(error)); }
    finally { busy = false; render(); }
  }
  function urlFor(id) {
    const url = new URL(location.href);
    url.pathname = '/arcade';
    if (id) url.searchParams.set('room', id);
    else url.searchParams.delete('room');
    return url.href;
  }
  function remember(id) {
    lastUrl = urlFor(id);
    history.replaceState(null, '', lastUrl);
    try {
      if (id) sessionStorage.setItem('arcade-room', id);
      else sessionStorage.removeItem('arcade-room');
    } catch {}
  }
  const validRoom = id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
  async function enter(id) {
    if (connecting || online) return;
    if (id && !validRoom(id)) { notice('Invalid room link.'); return; }
    switchToHuman();
    connecting = true;
    render();
    try {
      await net.prepare();
      const initial = await net.call(id ? '/' + id + '/join' : '', id ? {} : { settings: table.settings }, AbortSignal.timeout(12000));
      const room = id || initial.id;
      remember(room);
      invite = null;
      liveMessage = 'Connecting…';
      online = connectArcade(room, update, (_, message) => { liveMessage = message; render(); });
      update(initial);
      if (!id) ububallLobby.invite(net.link(room), true);
    } catch (error) { notice(gameUi.errorMessage(error)); }
    finally { connecting = false; render(); }
  }
  async function exit(changing = false) {
    if (connecting || busy) { notice('Waiting for the room.'); return false; }
    if (online && !table.closed && !await gameUi.confirm({ title: 'Leave room?', confirmLabel: 'Leave room', danger: true,
      message: Room.active(table) ? 'Leaving forfeits this game.' : 'You’ll give up your seat.' })) return false;
    if (online) {
      try { await online.leave(); }
      catch (error) { notice(gameUi.errorMessage(error)); return false; }
    }
    stopCpu();
    online = invite = pending = review = tutorial = cpu = null;
    offset = 0;
    liveMessage = '';
    table = Room.create(table.settings);
    if (!changing) { remember(null); render(); }
    return true;
  }
  function open() {
    const url = new URL(location.href);
    if (url.pathname !== '/arcade') return;
    lastUrl = url.href;
    if (online || connecting) return;
    invite = url.searchParams.get('room');
    if (invite) {
      try { if (sessionStorage.getItem('arcade-room') === invite) { void enter(invite); return; } } catch {}
    }
    render();
    if (invite && !validRoom(invite)) notice('Invalid room link.');
  }
  // Keep the outgoing table in its exact viewport box while Play lays out
  // underneath. Only the camera moves the board. The controls trail it a bit.
  function travel(entering, box, frames, timing) {
    root.inert = true;
    root.classList.add('go-travel');
    if (!entering) {
      for (const key of ['left', 'top', 'width', 'height']) root.style[key] = box[key] + 'px';
    }
    const table = root.animate(frames(({ tableX, zoom }) =>
      `translateX(${tableX}px) scale(${zoom})`), timing);
    const rail = $('.go-rail').animate(frames(({ tableX }) =>
      `translateX(${tableX * .16}px) rotate(${5 * tableX / innerWidth}deg)`), timing);
    return () => {
      table.cancel();
      rail.cancel();
      root.inert = false;
      root.classList.remove('go-travel');
      if (!entering) for (const key of ['left', 'top', 'width', 'height']) root.style[key] = '';
    };
  }
  window.ubuArcade = {
    open, travel, url: () => lastUrl,
    async canLeave(url) {
      if (url.href === lastUrl) return true;
      if (online || connecting) return exit(true);
      if (url.pathname === '/arcade' && url.searchParams.has('room') && table.game) {
        if (Room.active(table) && !await gameUi.confirm({ title: 'End your local game?', confirmLabel: 'Join room' })) return false;
        return exit(true);
      }
      return true;
    }
  };

  function details() {
    const box = element('div', 'go-dialog');
    const opts = { ...table.settings };
    function setting(label, key, choices, format) {
      const el = element('div', 'go-setting');
      const prev = button('', '', 'cabinet', false, 'minus'), next = button('', '', 'cabinet', false, 'plus');
      const value = element('strong', '');
      const refresh = () => {
        const i = choices.indexOf(opts[key]);
        value.textContent = format(opts[key]);
        prev.disabled = !i;
        next.disabled = i === choices.length - 1;
      };
      prev.setAttribute('aria-label', 'Decrease ' + label);
      next.setAttribute('aria-label', 'Increase ' + label);
      prev.onclick = () => { opts[key] = choices[choices.indexOf(opts[key]) - 1]; refresh(); };
      next.onclick = () => { opts[key] = choices[choices.indexOf(opts[key]) + 1]; refresh(); };
      refresh();
      el.append(element('span', '', label), prev, value, next);
      box.append(el);
    }
    setting('Clock', 'minutes', configs, v => v ? v + ' min each' : 'Untimed');
    if (!opts.firstCapture) {
      setting('Komi', 'komi', Array.from({ length: 31 }, (_, i) => i / 2), v => '+' + v);
      box.append(element('p', '', 'Saffron goes first. Amethyst gets komi to balance the first move.'));
    }
    if (online) setting('Saffron', 'first', [0, 1], i => i ? 'Friend' : 'Host');
    const before = table;
    void gameUi.confirm({ title: 'Game settings', preview: box, confirmLabel: 'Apply' }).then(ok => {
      if (ok && before === table && !table.game) void send({ action: 'settings', settings: opts });
    });
  }
  function display() {
    const box = element('div', 'go-dialog');
    for (const [key, label] of [['faces', 'Ubu faces'], ['atari', 'Show groups in atari'], ['confirm', 'Confirm mouse moves']]) {
      const b = button(label, '', 'go-toggle');
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', preferences[key]);
      b.onclick = () => {
        store(key, preferences[key] = !preferences[key]);
        b.setAttribute('aria-checked', preferences[key]);
        ububallArcade.switchFeedback(preferences[key]);
        render();
      };
      box.append(b);
    }
    box.append(element('p', '', 'Hold a stone to see its liberties. Touch moves always ask for confirmation.'));
    void gameUi.confirm({ title: 'Display settings', preview: box, confirmLabel: 'Done', cancelLabel: null });
  }
  function series() {
    const box = element('div', 'go-dialog');
    for (const h of table.history.slice().reverse()) {
      const winner = h.victor === null ? 'Draw' : online ? h.victor === table.seat ? 'You' : table.names[h.victor] : localName(h.victor);
      box.append(element('p', '', h.number + '. ' + title(h) + ' ' + sizeLabel(h.size) + ' · ' + winner));
    }
    void gameUi.confirm({ title: 'Series', preview: box, confirmLabel: 'Done', cancelLabel: null });
  }
  async function command(id) {
    const [action, value] = id.split(':');
    switch (action) {
      case 'cpu': return pickOpponent();
      case 'retry': cpuFailed = false; break;
      case 'ready': switchToHuman(); return send({ action });
      case 'host': return enter();
      case 'invite': return ububallLobby.invite(net.link(online.id), true);
      case 'join': return enter(invite);
      case 'paste': {
        const link = await gameUi.ask({ title: 'Join room', input: { label: 'Room link', maxLength: 512 }, message: 'Paste a private Arcade link.', confirmLabel: 'Join' });
        if (link) {
          let code;
          try { code = new URL(link).searchParams.get('room'); } catch {}
          if (!validRoom(code)) { notice('Invalid room link.'); return; }
          return enter(code);
        }
        break;
      }
      case 'size': return send({ action: 'settings', settings: { ...table.settings, size: +value } });
      case 'rules': return send({ action: 'settings', settings: { ...table.settings, firstCapture: value === '1' } });
      case 'options': return details();
      case 'series': return series();
      case 'display': return display();
      case 'help': {
        const box = element('div', 'go-dialog');
        for (const text of [lessons[0], lessons[1], 'Fill the last liberty of an opposing group to capture it. First Capture ends with the first catch.', lessons[3], lessons[4],
          'If you resume and both pass immediately, all remaining stones count as alive.']) box.append(element('p', '', text));
        return gameUi.confirm({ title: 'How to play', preview: box, confirmLabel: 'Got it', cancelLabel: null });
      }
      case 'lesson': tutorial = { step: 0, game: structuredClone(sample(9)) }; break;
      case 'example': return select(49, false);
      case 'advance': if (++tutorial.step >= lessons.length) tutorial = null; break;
      case 'back': tutorial = invite = null; remember(null); break;
      case 'exit': return exit();
      case 'clear': pending = null; break;
      case 'commit': return send({ action: 'place', point: pending });
      case 'review': review = 0; break;
      case 'prev': review--; break;
      case 'next': review++; break;
      case 'done': review = null; break;
      case 'resign': {
        const game = table.game, turn = game.turn;
        if (await gameUi.confirm({ title: 'Resign as ' + sides[sideOf()] + '?', confirmLabel: 'Resign', danger: true }) &&
            table.game === game && (cpu || game.turn === turn) && Room.active(table)) await send({ action });
        return;
      }
      default: return send({ action });
    }
    render();
  }
  root.addEventListener('click', event => {
    const id = event.target.closest('button')?.dataset.do;
    if (id) void command(id).catch(error => notice(gameUi.errorMessage(error)));
  });
  gameUi.onEscape(() => !root.hidden, () => {
    if (pending != null) return command('clear');
    if (review != null) return command('done');
    if (tutorial || invite) return command('back');
    if (online || table.game?.result) return exit();
    return window.navigateUbuScreen('/');
  });
  window.addEventListener('ubu:screen', event => {
    if (event.detail !== 'arcade') clearInterval(turnTimer);
  });
})();
