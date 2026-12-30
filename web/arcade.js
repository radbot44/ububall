'use strict';
(() => {
  const Go = arcadeGo, Checkers = arcadeCheckers, Chess = arcadeChess, Room = arcadeRoom, net = window.ubuArcadeSession;
  const root = document.getElementById('arcade');
  const $ = selector => root.querySelector(selector);
  const sides = ['Saffron', 'Amethyst'];
  const opponents = [
    { id: 'rookie', face: 81, name: 'Chump', level: 'Easy', style: 'Spots a catch. Misses a trap.', checkers: 'Jumps right into trouble.', chess: 'Takes the bait.' },
    { id: 'fella', face: 94, name: 'Fella', level: 'Easy–Medium', style: 'Shadows your last move.', chess: 'Chases the last piece you moved.' },
    { id: 'scrapper', face: 107, name: 'Goon', level: 'Medium', style: 'Hunts weak groups.', checkers: 'Trades pieces and races for crowns.', chess: 'Loves a check and a trade.' },
    { id: 'builder', face: 51, name: 'Brick', level: 'Medium', style: 'Walls off territory.', checkers: 'Pairs up and guards the back row.', chess: 'Builds a pawn wall around the king.' },
    { id: 'tactician', face: 78, name: 'Charged', level: 'Hard', style: 'Reads ahead and sets traps.', checkers: 'Sets up long jumping traps.', chess: 'Looks for traps in long exchanges.' }
  ];
  let cpu, worker, job, cpuFailed = false;
  const opponentSeed = opponent => 'opponent/' + opponent.face;
  const uid = () => crypto.randomUUID();
  const previewSeed = uid();
  let bowlSeed, bowlStones;
  let table = Room.create(Go.defaults), online, invite, pending, selected, review, tutorial, busy = false, connecting = false;
  const checkers = () => Room.kind(table.settings) === 'checkers';
  const chess = () => Room.kind(table.settings) === 'chess';
  const go = () => Room.kind(table.settings) === 'go';
  const gameTitle = Room.label;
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
  const title = opt => opt.firstCapture ? 'First Capture' : opt.title ?? gameTitle(Room.kind(opt));
  const sizeLabel = n => n + '×' + n;
  const configs = [0, 5, 10, 20, 30];
  const coords = (n, x, y) => (n - y) * n + 'ABCDEFGHJKLMNOPQRST'.indexOf(x);
  // A legal example. E4 takes the last liberty of the two stones at E5 and F5.
  const examples = new Map();
  function sample(n) {
    const key = n === 8 ? Room.kind(table.settings) : n;
    if (examples.has(key)) return examples.get(key);
    if (n === 8) {
      const rules = Room.rules(table.settings);
      const game = rules.create(rules.defaults, previewSeed + '/' + key);
      examples.set(key, game);
      return game;
    }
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

  root.innerHTML = '<section class="go-table"><div class="go-wood cut-slab" id="arcade-board"></div>' +
    '<div class="go-rail"><div class="arcade-games" role="group" aria-label="Game"></div>' +
    '<div class="go-panel"></div><div class="arcade-tools"></div></div></section><div class="go-notice" role="status" hidden></div>';
  const panel = $('.go-panel'), tools = $('.arcade-tools'), rail = $('.go-rail');
  for (const kind of Room.kinds) {
    const key = button(gameTitle(kind), 'switch:' + kind, 'game-key');
    key.prepend(element('span', 'game-stamp'));
    $('.arcade-games').append(key);
  }
  const displayKey = button('', 'display', 'quiet', false, 'dots');
  displayKey.setAttribute('aria-label', 'Display settings');
  const dress = arcadePanels(root);
  const wood = $('.go-wood');
  const board = createArcadeBoard(wood, { select, report: notice });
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
    const b = element('button', kind);
    b.type = 'button';
    b.dataset.do = action;
    if (action) b.classList.add('cut-key');
    const big = ['game-key', 'primary', 'cabinet', 'play-key', 'friend-key'].includes(kind);
    const words = element('span', big ? 'key-label block' : 'key-label', label);
    if (action) words.classList.add('fit');
    if (icon) words.prepend(gameUi.icon(icon));
    if (label || icon) b.append(words);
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
    return options;
  }
  // Keep the opponents on their key, including their actual picker faces.
  const challengers = element('span', 'arcade-lineup');
  for (const [i, opponent] of opponents.entries()) {
    const face = element('span', 'go-bowl');
    face.append(goStone(opponentSeed(opponent), i % 2 ? 1 : -1));
    challengers.append(face);
  }
  function tableName(seat) {
    return online ? table.seat === seat ? 'You' : table.names[seat] || 'Waiting…' : localName(seat);
  }
  function seriesKey() {
    const key = button('', 'series', 'arcade-series');
    key.setAttribute('aria-label', 'Series · ' + [0, 1].map(side => {
      const seat = Room.seat(table, side);
      return tableName(seat) + ' ' + table.wins[seat];
    }).join(' – '));
    const label = element('span', 'series-label block');
    label.append(gameUi.icon('trophy'), element('span', '', 'Series'));
    key.append(label);
    for (const side of [0, 1]) {
      if (side) key.append(element('span', '', '–'));
      const seat = Room.seat(table, side);
      const count = element('span', 'series-team ' + (side ? 'amethyst' : 'saffron'));
      count.append(element('span', '', tableName(seat)), element('b', 'block', table.wins[seat]));
      key.append(count);
    }
    return key;
  }
  function seats() {
    const names = row();
    names.classList.add('arcade-seats');
    for (const side of [0, 1]) {
      const i = Room.seat(table, side), waiting = !table.names[i];
      const seat = element('div', 'go-player cut-slab ' + (side ? 'amethyst' : 'saffron'));
      const disc = element('div', 'go-bowl');
      if (!waiting) disc.append(goStone(online.id + '/seat', side ? -2 : 1));
      else disc.classList.add('empty-seat');
      const info = element('div', 'go-who');
      const status = element('small', '', table.ready[i] ? 'Ready!' : sides[side]);
      if (table.ready[i]) status.prepend(gameUi.icon('check'));
      info.append(element('strong', '', tableName(i)), status);
      seat.append(disc, info);
      names.append(seat);
    }
    panel.append(names);
  }
  function setup() {
    const o = table.settings;
    if (invite) {
      promptPanel('Ready to play?', goStone(previewSeed, -2), 1);
      const join = row(button('Join room', 'join', 'primary', connecting, 'player-play'));
      join.classList.add('arcade-reply');
      panel.append(join);
      tools.append(button('Back to Arcade', 'back', 'quiet', connecting, 'arrow-left'));
      return;
    }
    if (online) seats();
    const settings = element('div', 'arcade-settings cut-slab');
    if (go()) {
      settings.append(choice('size', [9, 13, 19].map(sizeLabel), [9, 13, 19], o.size),
        choice('rules', ['Area scoring', 'First Capture'], [0, 1], Number(o.firstCapture)));
    }
    const summary = [o.minutes ? o.minutes + ' min each' : 'Untimed'];
    if (!go()) summary.unshift('8×8');
    else if (!o.firstCapture) summary.push(o.komi + ' komi');
    const rules = button(summary.join(' · '), 'options', 'go-detail', busy || connecting || online && (table.seat !== 0 || !online.live || table.closed));
    if (!rules.disabled) rules.firstChild.append(gameUi.icon('chevron-right'));
    settings.append(rules);
    panel.append(settings);
    if (online) {
      if (table.closed) line('The host left the room.');
      else if (table.names[1]) {
        if (!Room.here(table)) line('Waiting for connection…');
        panel.append(button(table.ready[table.seat] ? 'Cancel ready' : 'Ready', 'ready', 'primary', unavailable(), 'check'));
      } else panel.append(button('Invite a friend', 'invite', 'primary', false, 'share'));
      tools.append(button('How to play', 'help', 'quiet', false, 'help'), button('Leave room', 'exit', 'quiet', false, 'arrow-left'));
    } else {
      const versus = button('vs CPU', 'cpu', 'primary', connecting);
      versus.setAttribute('aria-label', 'Play against CPU');
      versus.append(challengers);
      const local = button('Play locally', 'ready', 'play-key', connecting);
      local.prepend(gameUi.icon('arrows-left-right'));
      const inviteKey = button(connecting ? 'Connecting…' : 'Invite a friend', 'host', 'friend-key', connecting);
      inviteKey.prepend(gameUi.icon('share'));
      const join = button('Join room', 'paste', 'friend-key', connecting);
      join.prepend(gameUi.icon('world'));
      const friends = row(inviteKey, join);
      friends.classList.add('arcade-friends');
      panel.append(versus, local, friends);
      tools.append(button('How to play', 'lesson', 'quiet', connecting, 'help'));
    }
  }

  async function pickOpponent() {
    const before = table;
    let picked = cpu || opponents[0], side = cpu ? sideOf() : 0;
    const box = element('div', 'go-dialog go-opponents');
    const choices = opponents.map(opponent => {
      const b = button('', '', 'go-opponent cut-key');
      const face = element('span', 'go-bowl');
      b.append(face, element('strong', 'block', opponent.name), element('span', 'go-level', opponent.level),
        element('small', '', opponent[Room.kind(table.settings)] ?? opponent.style));
      b.onclick = () => { picked = opponent; refresh(); };
      return b;
    });
    const teams = sides.map((label, i) => {
      const b = button(label, '', 'cut-key ' + (i ? 'amethyst' : 'saffron'));
      b.onclick = () => { side = i; refresh(); };
      return b;
    });
    const paint = () => ububallPanels.furnish(box, .72);
    function refresh() {
      choices.forEach((b, i) => {
        b.setAttribute('aria-pressed', picked === opponents[i]);
        if (b.dataset.side !== String(side)) {
          b.dataset.side = side;
          b.querySelector('.go-bowl').replaceChildren(goStone(opponentSeed(opponents[i]), side ? 1 : -1));
        }
      });
      teams.forEach((b, i) => b.setAttribute('aria-pressed', i === side));
      if (box.isConnected) paint();
    }
    refresh();
    const colors = row(...teams);
    colors.classList.add('go-colors');
    const team = element('div', 'go-as');
    team.append(element('strong', '', 'Play as'), colors);
    box.append(...choices, team);
    const answer = gameUi.confirm({ title: 'Choose your opponent', preview: box, confirmLabel: 'Start game' });
    paint();
    const resize = new ResizeObserver(paint);
    resize.observe(box);
    const ok = await answer;
    resize.disconnect();
    if (!ok || before !== table || table.game || online || root.hidden) return;
    const settings = { ...table.settings, first: side };
    if (cpu !== picked) table = Room.create(settings);
    else Room.act(table, 0, { action: 'settings', settings }, now(), true);
    cpu = picked;
    await send({ action: 'ready' });
  }

  function localName(seat) {
    return cpu ? (seat ? cpu.name : 'You') : 'Player ' + (seat + 1);
  }
  function players(g, compact = false) {
    const elements = [];
    if (bowlSeed !== g.seed) {
      bowlSeed = g.seed;
      bowlStones = sides.map((_, i) => goStone(cpu && i !== sideOf() ? opponentSeed(cpu) : g.seed + '/bowl', i ? -1 : 1));
    }
    const score = g.phase === 'score' || g.result?.reason === 'score' ? Go.score(g) : null;
    sides.forEach((side, i) => {
      const seat = Room.seat(table, i), name = online ? table.names[seat] : cpu || table.number > 1 ? localName(seat) : side;
      const el = element('div', 'go-player cut-slab ' + (i === 0 ? 'saffron' : 'amethyst'));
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
    const scorebar = row(...elements);
    scorebar.classList.add('arcade-seats');
    panel.append(scorebar);
    if (score && !compact) {
      const list = element('div', 'go-totals cut-slab');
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
    const cause = { capture: 'First capture', time: 'Time ran out', resign: sides[1 - winner] + (table.closed ? ' left' : ' resigned'), disconnect: 'Opponent disconnected', passes: 'Both players passed',
      mate: 'Checkmate', stalemate: 'Stalemate', material: 'Insufficient material', fifty: '50 moves each without a capture or pawn move',
      sweep: 'All pieces captured', blocked: 'No legal moves left', repetition: 'Same position three times', quiet: '40 king moves each without a capture' }[reason];
    callout(victor, winner, cause, 'trophy').classList.add('arcade-victory');
    if (table.offer) {
      roomQuestion(table.offer.action === 'swap' ? 'Swap sides and play again?' : 'Play again?', 'Accept', table.offer.action);
    } else if (!table.closed) {
      const again = row(button('Rematch', 'rematch', 'primary', unavailable()), button('Swap sides', 'swap', 'cabinet', unavailable()));
      if (!online || !table.seat) again.append(button('Settings', 'settings', 'cabinet', busy));
      panel.append(again);
    } else line('Your opponent left the room.');
    if (g.moves.length) tools.append(button('Review moves', 'review', 'quiet', false, 'rotate'));
    tools.append(button(online ? 'Leave room' : 'Back to Arcade', 'exit', 'quiet', false, 'arrow-left'));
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
      claim.querySelector('.key-label').textContent = delay > 0 ? 'Reconnect grace · ' + delay + 's' : 'Claim win';
    }
  }
  function callout(text, side, hint, icon) {
    const plate = element('div', 'arcade-call cut-slab ' + (side == null ? '' : side ? 'amethyst' : 'saffron'));
    const call = element('strong', 'block go-call fit', text);
    call.setAttribute('role', 'status');
    if (icon) plate.append(gameUi.icon(icon));
    plate.append(call);
    if (hint) plate.append(element('span', 'arcade-hint', hint));
    panel.append(plate);
    return plate;
  }
  // The large piece is the next Go stone, the selected piece or the
  // current side's king. Use the same face and promotions as the board.
  function turnPiece(g) {
    if (go()) return goStone(g.seed, (g.turn ? -1 : 1) * (g.moves.length + 1));
    const rules = Room.rules(g.rules);
    const p = g.forced ?? selected ?? (chess()
      ? g.board.findIndex(v => Chess.role(v) === 6 && Chess.side(v) === g.turn)
      : Checkers.legal(g)[0]?.from);
    const piece = goStone(g.seed, rules.face(g.board[p]));
    if (chess()) chessPieces.dress(piece, Chess.role(g.board[p]));
    else if (Checkers.king(g.board[p])) board.crown(piece, false);
    return piece;
  }
  function reviewLabel(g) {
    const point = g.moves.at(-1);
    if (point == null) return 'Opening board';
    if (chess()) return g.lastMove;
    if (checkers()) return point.map(Checkers.name).join('–');
    return point === -1 ? 'Pass' : Go.pointName(g.rules.size, point);
  }
  function controls(g, switching = false) {
    if (go() && !switching && !g.result && review == null) line(title(g.rules) + ' · ' + sizeLabel(g.rules.size), 'arcade-rules');
    if (!g.result || !table.offer || review != null) players(g, switching);
    if (review != null) {
      const n = g.moves.length, max = table.game.moves.length;
      const step = () => 'Move ' + review + ' of ' + max;
      const card = callout(reviewLabel(g), null, step(), 'rotate');
      const previous = button('Previous', 'prev', 'cabinet', !n, 'chevron-left');
      const next = button('Next', 'next', 'cabinet', n === max, 'chevron-right');
      const slider = element('input', 'go-review');
      slider.type = 'range'; slider.min = 0; slider.max = max; slider.value = n;
      slider.setAttribute('aria-label', 'Move');
      slider.oninput = () => {
        review = Number(slider.value);
        const frame = position();
        drawOnly(frame);
        card.querySelector('.go-call').textContent = reviewLabel(frame);
        card.querySelector('.arcade-hint').textContent = step();
        previous.disabled = !review;
        next.disabled = review === max;
        slider.setAttribute('aria-valuetext', step());
        panel.querySelectorAll('.go-who small').forEach((el, i) => { el.textContent = frame.taken[i] + ' captured'; });
        dress();
      };
      slider.setAttribute('aria-valuetext', step());
      panel.append(slider, row(previous, next));
      tools.append(button('Back to results', 'done', 'quiet', false, 'trophy'));
      return;
    }
    if (g.result) { result(g); return; }
    if (online && table.away[1 - table.seat] !== null) {
      line('Your opponent disconnected.');
      panel.append(button('Waiting…', 'claim', 'primary', true));
      tools.append(button('Leave room', 'exit', 'quiet', false, 'arrow-left'));
      return;
    }
    if (g.phase === 'score') {
      if (!switching) line(cpu ? 'Mark any dead groups. You have the final say.' : 'Tap dead groups to mark them. Tap again to restore.');
      const i = online || cpu ? sideOf() : Number(g.accepted[0]);
      const accept = button(g.accepted[i] ? 'Waiting for agreement…' : (online || cpu ? 'Accept score' : sides[i] + ' accepts'),
        'accept', 'primary', unavailable() || g.accepted[i]);
      const resume = button('Resume play', 'resume', 'cabinet', unavailable());
      panel.append(row(accept, resume));
    } else {
      const can = !unavailable() && sideOf() === g.turn;
      const turn = cpuTurn() ? cpu.name + (cpuFailed ? ' couldn’t move' : ' is thinking…') :
        (online || cpu) && sideOf() === g.turn ? 'Your turn' : sides[g.turn] + ' to play';
      let hint = g.passes === 1 ? sides[1 - g.turn] + ' passed' : '';
      if (checkers() && can && pending == null) hint = g.forced !== null ? 'Keep jumping with the same ubu.' :
        Checkers.legal(g)[0]?.jump != null ? 'You have to jump.' : selected != null ? 'Pick a highlighted square.' : 'Choose a piece to move.';
      if (chess()) {
        const last = g.lastMove ? 'Last move ' + g.lastMove : '';
        hint = g.check ? 'Check! ' + last : selected != null ? 'Move the ' + Chess.names[Chess.role(g.board[selected])] + ' to a marked square.' :
          last || (can ? 'Saffron moves first. Pick a piece.' : 'Saffron moves first.');
      }
      if (pending?.promotion) promotionKeys(g);
      else if (switching) line(turn, 'arcade-turn ' + (g.turn ? 'amethyst' : 'saffron'));
      else {
        const card = callout(turn, g.turn, hint);
        const token = element('span', 'arcade-token');
        token.setAttribute('aria-hidden', 'true');
        token.append(turnPiece(g));
        card.prepend(token);
      }
      if (cpuFailed && cpuTurn()) panel.append(button('Try again', 'retry', 'primary'));
      else if (pending != null && !pending.promotion) {
        const destination = !go() ? Room.rules(g.rules).name(pending.point) : Go.pointName(g.rules.size, pending);
        panel.append(row(button('Play ' + destination, 'commit', 'primary', !can), button('Cancel', 'clear')));
      } else if (go()) panel.append(button('Pass', 'pass', 'cabinet', !can));
    }
    tools.append(button('How to play', 'help', 'quiet', false, 'help'), button('Resign', 'resign', 'quiet', busy));
    if (online) tools.append(button('Leave room', 'exit', 'quiet'));
  }
const lessons = [
    ['Place a stone', 'Play on an empty intersection. Stones of the same color connect along the lines, never diagonally.'],
    ['Liberties', 'Hold a stone to see its group. The empty points right next to it are its liberties.'],
    ['Capture', 'The pair at E5 and F5 has one liberty left. Play Saffron at E4 to take them both.'],
    ['Surround territory', 'That wins First Capture! In regular Go, keep playing. You can’t repeat a board or leave your group without liberties.'],
    ['Count the score', 'Two passes start scoring. Mark dead groups together. Count living stones and surrounded points. Amethyst gets komi.']
  ];
  function lesson() {
    const { step } = tutorial;
    const [heading, text] = lessons[step];
    const token = goStone(previewSeed, 1);
    const card = promptPanel(text, token, 0);
    card.classList.add('arcade-lesson');
    const bubble = card.querySelector('.arcade-question');
    bubble.prepend(element('strong', '', heading));
    const next = step === 2 ? button('Play E4', 'example', 'primary') :
      button(step === lessons.length - 1 ? 'Got it' : 'Next', 'advance', 'primary');
    const actions = row(button('Back', 'rewind', 'cabinet', !step, 'chevron-left'), next);
    actions.classList.add('arcade-reply', 'lesson-keys');
    panel.append(actions);
    tools.append(button('Back to Arcade', 'back', 'quiet', false, 'arrow-left'));
    tools.append(element('span', 'lesson-step', 'Go · ' + (step + 1) + ' / ' + lessons.length));
  }

  // A pocket rules sheet is also available during play, without leaving the table.
  function help() {
    const box = element('div', 'go-dialog arcade-guide');
    box.classList.toggle('go-plain', !preferences.faces);
    const entry = (title, text, stone) => {
      const item = element('div', 'guide-row');
      if (stone) {
        const portrait = element('span', 'go-bowl');
        portrait.append(stone);
        item.append(portrait);
      }
      const copy = element('div');
      copy.append(element('strong', '', title), element('p', '', text));
      item.append(copy);
      box.append(item);
    };
    if (chess()) {
      const moves = [
        ['Pawn', 'Advance one square, or two on your first move. Capture diagonally forward.'],
        ['Knight', 'Jump two squares one way and one across. You can jump over pieces.'],
        ['Bishop', 'Move diagonally any distance.'],
        ['Rook', 'Move any distance along a row or column.'],
        ['Queen', 'Move like a bishop or a rook.'],
        ['King', 'Step one square in any direction. Stay out of check.']
      ];
      entry('Checkmate wins', 'Saffron plays White and starts. Put the other king in check with no escape. Tap a piece for legal moves or drag it. Rings mark captures.');
      moves.forEach(([name, text], i) => {
        const piece = goStone(previewSeed, i % 2 ? -i - 1 : i + 1);
        chessPieces.dress(piece, i + 1);
        entry(name, text, piece);
      });
      entry('Castling', 'Move the king two squares toward a rook. Both must be unmoved, the path empty and the king safe before, during and after the move.');
      entry('En passant', 'When an opposing pawn moves two squares past yours, you can capture it on the skipped square on your very next move.');
      entry('Promotion', 'Reach the far row with a pawn and choose a queen, rook, bishop or knight.');
      entry('Draws', 'Stalemate, insufficient material, threefold repetition and 50 moves each without a pawn move or capture draw automatically.');
    } else if (checkers()) {
      entry('Take every piece or block every move', 'Saffron starts and moves up the board. Amethyst moves down. Tap a piece and a marked square or drag there.');
      entry('Step', 'Move one dark square diagonally forward.', goStone(previewSeed, 1));
      entry('Jump', 'Jump over an opponent into the empty square beyond. If you can jump, you must. Keep going with the same ubu until it runs out of jumps.', goStone(previewSeed, -2));
      const king = goStone(previewSeed, 3);
      board.crown(king, false);
      entry('King', 'Reach the far row to earn a crown and end the turn. Kings can step and jump backwards too.', king);
      entry('Draws', 'Draw if the same position occurs three times or if each side makes 40 king moves without a capture or a regular piece moving.');
    } else {
      const quick = table.settings.firstCapture;
      entry(quick ? 'First Capture' : 'Area scoring', quick ? 'Make the first capture to win. Two passes draw the game.' : 'Surround empty space. Each living stone and each enclosed empty point scores one. Amethyst adds ' + table.settings.komi + ' komi.');
      entry(...lessons[0], goStone(previewSeed, 1));
      entry(...lessons[1], goStone(previewSeed, -2));
      entry('Capture', 'Fill a group’s last liberty to remove it. Don’t repeat a board or leave a group without liberties.');
      if (!quick) entry('Pass', 'Two passes start scoring. Mark dead groups together. Resume play to settle disputes. If both pass again immediately, all remaining stones count as alive.');
    }
    return gameUi.confirm({ title: 'How to play ' + gameTitle(Room.kind(table.settings)), preview: box, confirmLabel: 'Got it', cancelLabel: null });
  }
  function position() {
    if (tutorial) return tutorial.game;
    if (review == null) return table.game || sample(table.settings.size);
    const g = table.game;
    return { ...g, ...Room.rules(g.rules).replay(g, review), phase: 'review', result: null, dead: [], moves: g.moves.slice(0, review) };
  }
  // An invite identifies the room, but we don't know which game is on the table until we join.
  function inviteCover() {
    const cover = element('div', 'arcade-cover');
    const stone = goStone(previewSeed, 1), knight = goStone(previewSeed, -4), king = goStone(previewSeed, 3);
    chessPieces.dress(knight, 2);
    board.crown(king, false);
    cover.append(stone, knight, king, element('span', 'block', 'Arcade'), element('span', 'block', 'Private room'));
    return cover;
  }
  function drawOnly(g = position()) {
    const cover = wood.querySelector('.arcade-cover');
    if (invite) {
      if (!cover) wood.append(inviteCover());
      return;
    }
    cover?.remove();
    let interaction = 'inspect';
    if (tutorial) interaction = tutorial.step === 2 ? 'place' : 'inspect';
    else if (!table.game) interaction = 'demo';
    else if (!unavailable() && review == null) {
      if (g.phase === 'score') interaction = 'mark';
      else if (g.phase === 'play' && sideOf() === g.turn) interaction = go() ? 'place' : 'move';
    }
    const same = rendered?.seed === g.seed && rendered.phase !== 'review' && review == null;
    board.draw(g, { interaction, selected, reversed: chess() && !!(cpu || online) && sideOf() === 1, atari: preferences.atari && interaction !== 'demo', pending: tutorial?.step === 2 ? 49 : pending,
      animate: same && rendered.count + 1 === g.moves.length, celebrate: same && rendered.phase !== 'over' && !!g.result });
    rendered = { seed: g.seed, count: g.moves.length, phase: g.phase };
  }
  function promptPanel(text, face, side) {
    const ask = element('div', 'arcade-ask cut-slab ' + (side ? 'amethyst' : 'saffron'));
    const speaker = element('div', 'arcade-speaker');
    speaker.append(face);
    const request = element('div', 'arcade-question', text);
    request.setAttribute('role', 'status');
    ask.append(speaker, request);
    panel.append(ask);
    return ask;
  }
  function roomQuestion(text, label, action) {
    const own = table.offer.from === table.seat;
    const side = Room.seat(table, table.offer.from);
    promptPanel(text, goStone(online.id + '/seat', side ? -2 : 1), side);
    const reply = row(button(own ? 'Cancel' : 'Decline', 'cancel', 'cabinet', busy));
    reply.classList.add('arcade-reply');
    if (!own) {
      const accept = button(label, action, 'primary', unavailable());
      if (action === 'acceptSwitch') accept.setAttribute('aria-label', 'Switch games');
      accept.prepend(gameUi.icon(action === 'acceptSwitch' ? 'arrows-shuffle' : 'rotate'));
      reply.prepend(accept);
    }
    panel.append(reply);
  }
  function switchOffer() {
    const next = gameTitle(table.offer.kind);
    roomQuestion(table.offer.from === table.seat ? next + ' next?' : 'Switch to ' + next + '?', 'Switch!', 'acceptSwitch');
    if (Room.active(table)) {
      line('Switching ends this game unscored.');
      controls(table.game, true);
    } else tools.append(button('Leave room', 'exit', 'quiet', false, 'arrow-left'));
  }
  function render() {
    if (cpu && !Room.active(table)) stopCpu();
    if (root.hidden) return;
    clearInterval(turnTimer);
    const g = position();
    const focus = rail.contains(document.activeElement) ? document.activeElement.dataset.do : null;
    panel.replaceChildren();
    tools.replaceChildren();
    root.classList.toggle('go-plain', !preferences.faces);
    const switching = table.offer?.action === 'switch';
    $('.arcade-games').hidden = !!(invite || tutorial);
    for (const b of root.querySelectorAll('.arcade-games button')) {
      const current = b.dataset.do === 'switch:' + Room.kind(table.settings);
      b.setAttribute('aria-pressed', current);
      b.disabled = !!(busy || connecting || tutorial || table.offer || online &&
        (!online.live || table.closed || (table.names[1] && !Room.here(table))));
    }
    if (switching) switchOffer();
    else if (tutorial) lesson();
    else if (table.game) controls(g);
    else setup();
    if (online && liveMessage) panel.prepend(element('p', 'go-copy go-connection', liveMessage));
    if (table.history.length && !tutorial && review == null && !Room.active(table)) {
      (table.game || switching ? panel : tools).append(seriesKey());
    }
    tools.append(displayKey);
    const view = switching ? 'switch' : tutorial ? 'lesson' : review != null ? 'review' : g === table.game ? g.phase : 'setup';
    if (root.dataset.view !== view) $('.go-rail').scrollTop = 0;
    root.dataset.view = view;
    root.dataset.kind = Room.kind(table.settings);
    root.classList.toggle('arcade-room', !!online);
    root.classList.toggle('arcade-live', Room.active(table));
    drawOnly(g);
    dress();
    if (focus) rail.querySelector('[data-do="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
    if (Room.active(table) && (table.settings.minutes || online && !Room.here(table))) {
      turnTimer = setInterval(updateClock, 250);
      updateClock();
    }
    if (cpuTurn() && !job && !cpuFailed) think();
  }

  function promotionKeys(g) {
    line('Promote on ' + Chess.name(pending.point), 'go-call');
    const choices = row();
    choices.classList.add('chess-promote');
    for (const role of Chess.promotions) {
      const key = button(Chess.names[role], 'promote:' + role, 'quiet');
      const piece = goStone(g.seed, Chess.face(g.board[pending.from]));
      chessPieces.dress(piece, role);
      key.prepend(piece);
      choices.append(key);
    }
    panel.append(choices, button('Cancel', 'clear', 'quiet'));
  }
  function selectPiece(g, point, touch, start) {
    const moves = Room.rules(g.rules).legal(g);
    const drag = start != null && start !== point && moves.some(m => m.from === start);
    const from = g.forced ?? (drag ? start : selected);
    pending = null;
    if (moves.some(m => m.from === point)) {
      selected = selected === point ? null : point;
    } else if (moves.some(m => m.from === from && m.point === point)) {
      const move = { action: 'move', from, point };
      if (moves.some(m => m.from === from && m.point === point && m.promote)) move.promotion = true;
      else if (touch || !preferences.confirm) return send(move);
      selected = from;
      pending = move;
    } else {
      selected = null;
      notice(chess() ? (g.check ? 'Get your king out of check.' : 'Pick a piece, then a marked square.') :
        g.forced !== null ? 'Keep jumping with the same ubu.' : moves[0]?.jump != null ? 'You have to jump.' : 'Choose a highlighted piece.');
    }
    render();
  }
  function select(point, touch, start) {
    if (busy) return;
    if (tutorial) {
      if (point !== 49) { notice('Try E4, just below E5.'); return; }
      Go.play(tutorial.game, 0, { action: 'place', point });
      tutorial.step++;
      render();
      return;
    }
    const g = table.game;
    if (!go()) return selectPiece(g, point, touch, start);
    if (g.phase === 'score') { void send({ action: 'mark', point }); return; }
    if (touch || preferences.confirm) {
      try { Go.legal(g, point); } catch (error) { notice(error.message); return; }
      pending = point; render();
    } else void send({ action: 'place', point });
  }
  function update(next) {
    if (table.now && next.revision === table.revision) return;
    offset = next.now - Date.now();
    if (next.revision !== table.revision) pending = selected = null;
    if (next.number !== table.number || !next.game || next.offer?.action === 'switch') review = null;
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
        await (chess() ? window.loadChessCPU() : checkers() ? window.loadCheckersCPU() : window.loadGoCPU());
        if (current()) finish((chess() ? chessCpu : checkers() ? checkersCpu : arcadeCpu).choose(game, cpu.id, Math.min(24, budget)));
      } catch { failed(); }
    }
    try {
      worker ||= new Worker('/' + Room.kind(game.rules) + '-cpu-worker.js');
      worker.onmessage = event => finish(event.data);
      worker.onmessageerror = worker.onerror = fallback;
      task.timer = setTimeout(fallback, Math.min(3500, left / 3));
      worker.postMessage({ game, id: cpu.id, budget });
    } catch { void fallback(); }
  }
  async function send(data) {
    if (busy || connecting) return;
    notice('');
    pending = selected = null;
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
        if (!table.game) review = null;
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
    online = invite = pending = selected = review = tutorial = cpu = null;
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
    if (go() && !opts.firstCapture) {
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
      if (key === 'atari' && !go()) continue;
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
    box.append(element('p', '', !go() ? 'Select a piece and a highlighted square, or drag between them.' : 'Hold a stone to see its liberties. Touch moves always ask for confirmation.'));
    void gameUi.confirm({ title: 'Display settings', preview: box, confirmLabel: 'Done', cancelLabel: null });
  }
  function series() {
    const box = element('div', 'go-dialog arcade-history');
    const totals = element('div', 'history-totals');
    for (const side of [0, 1]) {
      const seat = Room.seat(table, side);
      const team = element('div', side ? 'amethyst' : 'saffron');
      team.append(element('span', '', tableName(seat)), element('strong', 'block', table.wins[seat]));
      totals.append(team);
    }
    box.append(totals);
    for (const h of table.history.slice().reverse()) {
      const item = element('div', 'history-game');
      const label = element('span', '', title(h));
      label.append(element('small', '', sizeLabel(h.size)));
      const winner = element('strong', '', h.victor === null ? 'Draw' : tableName(h.victor));
      if (h.victor !== null) winner.prepend(gameUi.icon('trophy'));
      item.append(element('span', '', '#' + h.number), label, winner);
      box.append(item);
    }
    void gameUi.confirm({ title: 'Series', preview: box, confirmLabel: 'Done', cancelLabel: null });
  }
  async function command(id) {
    const [action, value] = id.split(':');
    switch (action) {
      case 'switch': {
        if (value === Room.kind(table.settings) || table.offer || tutorial) return;
        const game = table.game, ask = online && table.names[1];
        if (Room.active(table)) {
          const title = (ask ? 'Ask to switch to ' : 'Switch to ') + gameTitle(value) + '?';
          const message = ask ? 'If both players agree, this game ends without a result.' + (table.since !== null ? ' The clock keeps running while you wait.' : '') :
            'This game will end without a result. The series score stays the same.';
          if (!await gameUi.confirm({ title, message, confirmLabel: ask ? 'Ask to switch' : 'Switch games' }) ||
              table.game !== game || !Room.active(table) || root.hidden) return;
        }
        return send({ action, kind: value });
      }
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
case 'help': return help();
      case 'lesson':
        if (!go()) return command('help');
        tutorial = { step: 0, game: structuredClone(sample(9)) }; break;
      case 'example': return select(49, false);
      case 'rewind':
        if (tutorial.step === 3) tutorial.game = structuredClone(sample(9));
        tutorial.step--;
        break;
      case 'advance': if (++tutorial.step >= lessons.length) tutorial = null; break;
      case 'back': tutorial = invite = null; remember(null); break;
      case 'exit': return exit();
      case 'clear': pending = selected = null; break;
      case 'promote':
        if (pending?.promotion) return send({ action: 'move', from: pending.from, point: pending.point, promote: Number(value) });
        return;
      case 'commit': return send(!go() ? pending : { action: 'place', point: pending });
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
    if (pending != null || selected != null) return command('clear');
    if (review != null) return command('done');
    if (tutorial || invite) return command('back');
    if (online || table.game?.result) return exit();
    return window.navigateUbuScreen('/');
  });
  window.addEventListener('ubu:screen', event => {
    if (event.detail !== 'arcade') clearInterval(turnTimer);
  });
})();
