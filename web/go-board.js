'use strict';
// The stone number belongs to a move. Tint only a fresh display model, leaving
// DNA, the palette, and collectible art untouched. Only live stones retain art.
async function goFace(seed, stone) {
  const color = stone > 0 ? 5 : 21;
  const [name, hex] = ubu.PALETTE[color];
  const light = h => {
    const [r, g, b] = h.slice(1).match(/../g).map(v => parseInt(v, 16));
    return .28 * r + .60 * g + .12 * b;
  };
  let best, contrast = -1;
  // Prefer readable features when the assigned team colour would hide the eyes or mouth.
  for (let k = 0; k < 6; k++) {
    const m = ubu.decode(await ubu.fromText('arcade/go/' + seed + '/' + Math.abs(stone) + '/' + k));
    const a = m.attributes;
    const score = Math.min(Math.abs(light(hex) - light(a.eyes.hex)), Math.abs(light(hex) - light(a.mouth.hex)),
      Math.abs(light(a.eyes.hex) - light(a.irises.hex)));
    if (score > contrast) { best = m; contrast = score; }
    if (contrast >= 44) break;
  }
  best.attributes.background = { ...best.attributes.background, name, color, hex, texture: null };
  const face = ubuRender.miniature(best, 'go-face');
  face.setAttribute('aria-hidden', 'true');
  face.querySelector('title')?.remove();
  return { face, voice: best.voice };
}

function goStone(seed, value) {
  const node = document.createElement('span');
  node.className = 'go-stone ' + (value > 0 ? 'saffron' : 'amethyst');
  void goFace(seed, value).then(({ face, voice }) => {
    node.append(face);
    node.goVoice = voice;
  }).catch(() => {}); // Solid stones still work offline without Web Crypto.
  return node;
}

function createArcadeBoard(wood, { select, report }) {
  const Go = arcadeGo, C = arcadeCheckers, Chess = arcadeChess;
  const grid = document.createElement('div');
  grid.className = 'go-grid';
  grid.tabIndex = 0;
  grid.setAttribute('role', 'grid');
  // The rim stays put. The sheet with the playing surface zooms inside it.
  const view = document.createElement('div'), sheet = document.createElement('div');
  view.className = 'go-view';
  sheet.className = 'go-sheet';
  sheet.append(grid);
  view.append(sheet);
  wood.append(view);
  const lens = document.createElement('span');
  lens.className = 'go-lens';
  lens.hidden = true;
  wood.append(lens);
  const territory = createGoTerritory(grid);
  let size, cells, values = [], seed, game, mode, focus = 0, drag, highlighted = [], hover;
  let kind, flipped;
  const logical = p => flipped ? 63 - p : p;
  function reset(n, id, reversed) {
    size = n;
    kind = id;
    flipped = reversed;
    const squares = kind !== 'go';
    focus = kind === 'chess' ? (flipped ? 12 : 52) : squares ? 42 : Math.floor(n * n / 2);
    wood.classList.toggle('checkerboard', squares);
    wood.classList.toggle('chessboard', kind === 'chess');
    grid.style.setProperty('--n', n);
    grid.setAttribute('aria-label', arcadeRoom.label(kind) + ', ' + n + ' by ' + n + '. Use arrow keys and Enter.');
    territory.clear();
    grid.replaceChildren();
    values = [];
    cells = [];
    const lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    lines.setAttribute('viewBox', '-.5 -.5 ' + n + ' ' + n);
    lines.setAttribute('preserveAspectRatio', 'none'); // Meet the stones even if the board isn't quite square.
    lines.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(lines.namespaceURI, 'path');
    path.setAttribute('d', Array.from({ length: n }, (_, i) => 'M0 ' + i + 'H' + (n - 1) + 'M' + i + ' 0V' + (n - 1)).join(''));
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    lines.append(path);
    if (!squares) grid.append(lines);
    look(1, 0, 0);
    const offset = n === 9 ? 2 : 3, middle = (n - 1) / 2;
    const stars = [offset, middle, n - 1 - offset];
    for (let row = 0; row < n; row++) {
      const line = document.createElement('div');
      line.className = 'go-row';
      line.setAttribute('role', 'row');
      grid.append(line);
      for (let col = 0; col < n; col++) {
        const p = logical(row * n + col), cell = document.createElement('div');
        cell.className = 'go-cell';
        cell.setAttribute('role', 'gridcell');
        cell.id = wood.id + '-pt-' + p;
        cell.dataset.point = p;
        if (squares) cell.classList.add((col + row) % 2 ? 'dark' : 'light');
        else if (stars.includes(col) && stars.includes(row) && (n === 19 || (col === middle) === (row === middle))) cell.classList.add('star');
        if (!row) cell.dataset.file = kind === 'chess' ? Chess.name(p)[0] : Go.pointName(n, p)[0];
        if (!col) cell.dataset.rank = flipped ? row + 1 : n - row;
        cells[p] = cell;
        line.append(cell);
      }
    }
  }
  const team = v => v > 0 ? 'Saffron' : 'Amethyst';
  function inspect(p) {
    const chain = Go.group(values, p);
    for (const q of chain.points) cells[q].classList.add('chain');
    for (const q of chain.liberties) cells[q].classList.add('liberty');
    highlighted = [...chain.points, ...chain.liberties];
    report(team(values[p]) + ' · ' + chain.points.size + (chain.points.size === 1 ? ' stone' : ' stones') +
      ' · ' + chain.liberties.size + (chain.liberties.size === 1 ? ' liberty' : ' liberties'));
  }
  function clear() {
    for (const p of highlighted) cells[p]?.classList.remove('chain', 'liberty');
    highlighted = [];
    hover?.classList.remove('ghost');
    hover = null;
    lens.hidden = true;
  }
  function cursor(p) {
    cells[focus]?.classList.remove('cursor');
    focus = p;
    cells[p].classList.add('cursor');
    grid.setAttribute('aria-activedescendant', cells[p].id);
  }
  function hit(e) {
    const r = grid.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left) * size / r.width), row = Math.floor((e.clientY - r.top) * size / r.height);
    return Math.min(col, row) < 0 || Math.max(col, row) >= size ? -1 : logical(row * size + col);
  }
  // Zoom is a scale and an offset in board widths, so it survives a resize.
  let zoom = 1, left = 0, top = 0;
  const limit = z => Math.max(1, Math.min(size === 8 ? 2 : 3, z));
  const touches = new Map();
  let gesture;
  function look(z, x, y, ease = false) {
    zoom = limit(z);
    left = Math.max(1 - zoom, Math.min(0, x));
    top = Math.max(1 - zoom, Math.min(0, y));
    view.classList.toggle('zoomed', zoom > 1);
    sheet.style.transition = ease && !ububallArcade.motion.matches ? 'transform .16s ease-out' : 'none';
    sheet.style.transform = zoom > 1 ? 'translate(' + left * 100 + '%,' + top * 100 + '%) scale(' + zoom + ')' : '';
    // Lines grow more slowly than the stones on them.
    if (size !== 8) grid.firstElementChild.style.strokeWidth = 1.25 / Math.sqrt(zoom) + 'px';
  }
  // Keep the board point that was at (x, y) under (toX, toY) at the new scale.
  function anchor(z, x, y, toX = x, toY = y) {
    z = limit(z);
    look(z, toX - (x - left) * z / zoom, toY - (y - top) * z / zoom);
  }
  function at(e) {
    const r = wood.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  // Slide a point that is out of sight, such as the other player's move, into view.
  function reveal(p) {
    if (zoom === 1 || gesture || drag) return;
    const cell = cells[p], w = wood.offsetWidth, half = cell.offsetWidth / 2, edge = half * zoom / w + .04;
    const x = (grid.offsetLeft + cell.offsetLeft + half) / w * zoom, y = (grid.offsetTop + cell.offsetTop + half) / w * zoom;
    const nx = Math.max(edge - x, Math.min(1 - edge - x, left)), ny = Math.max(edge - y, Math.min(1 - edge - y, top));
    if (nx !== left || ny !== top) look(zoom, nx, ny, true);
  }
  function hands() {
    const [a, b = a] = touches.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  }
  // Two fingers zoom and pan. Whichever is left can carry on panning.
  wood.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch' || mode === 'demo') return;
    if (e.isPrimary) { touches.clear(); gesture = null; }
    if (touches.size === 2) return;
    touches.set(e.pointerId, at(e));
    if (touches.size < 2) return;
    grid.setPointerCapture(e.pointerId); // Its piece may be captured meanwhile.
    drag = null;
    clear();
    gesture = hands();
  }, true);
  wood.addEventListener('pointermove', e => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, at(e));
    if (!gesture) return;
    const last = gesture;
    gesture = hands();
    anchor(last.spread && gesture.spread ? zoom * gesture.spread / last.spread : zoom, last.x, last.y, gesture.x, gesture.y);
  }, true);
  for (const type of ['pointerup', 'pointercancel']) wood.addEventListener(type, e => {
    if (!touches.delete(e.pointerId) || !gesture) return;
    gesture = touches.size ? hands() : null;
    if (!gesture && zoom < 1.1) look(1, 0, 0, true);
  }, true);
  // A trackpad pinch arrives as a wheel with Ctrl held.
  wood.addEventListener('wheel', e => {
    if (mode === 'demo' || (!e.ctrlKey && zoom === 1)) return;
    e.preventDefault();
    clear();
    const p = at(e), w = wood.offsetWidth;
    if (e.ctrlKey) anchor(zoom * Math.exp(-Math.max(-30, Math.min(30, e.deltaY)) * .01), p.x, p.y);
    else look(zoom, left - e.deltaX / w, top - e.deltaY / w);
  }, { passive: false });
  function aim(e) {
    clear();
    const p = hit(e);
    if (p < 0) return;
    if (drag) cursor(p);
    if (size === 8) return;
    if (values[p] && drag && mode !== 'mark') inspect(p);
    if (mode !== 'place' || values[p]) return;
    hover = cells[p];
    hover.classList.add('ghost');
    if (drag && e.pointerType !== 'mouse' && zoom === 1) {
      const cell = cells[p];
      lens.style.left = 'clamp(4rem,' + (grid.offsetLeft + cell.offsetLeft + cell.offsetWidth / 2) + 'px,100% - 4rem)';
      lens.style.top = (grid.offsetTop + cell.offsetTop + cell.offsetHeight / 2) + 'px';
      lens.classList.toggle('go-below', Math.floor(p / size) < size / 4);
      lens.replaceChildren();
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const tile = document.createElement('span');
        const q = p + y * size + x;
        if (!x && !y) {
          tile.textContent = Go.pointName(size, p);
          tile.style.background = game.turn ? 'var(--team-away)' : 'var(--team-home)';
        } else if (p % size + x >= 0 && p % size + x < size && cells[q]) {
          tile.classList.add('go-neighbor');
          if (values[q]) tile.classList.add(values[q] > 0 ? 'saffron' : 'amethyst');
        }
        lens.append(tile);
      }
      lens.hidden = false;
    }
  }
  grid.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0 || mode === 'demo') return;
    grid.setPointerCapture(e.pointerId);
    const start = hit(e);
    // Zoomed in, a drag moves the view unless it starts on a piece you can move.
    drag = { id: e.pointerId, game, mode, start, from: at(e), free: zoom > 1 && !cells[start]?.classList.contains('movable') };
    aim(e);
  };
  grid.onpointermove = e => {
    if (!e.isPrimary || !(drag || e.pointerType === 'mouse')) return;
    if (!drag?.free) return aim(e);
    const p = at(e), { from } = drag;
    if (!drag.panning) {
      if (Math.hypot(p.x - from.x, p.y - from.y) * wood.offsetWidth < 9) return;
      drag.panning = true;
      clear();
    } else anchor(zoom, from.x, from.y, p.x, p.y);
    drag.from = p;
  };
  grid.onpointerleave = () => { if (!drag) clear(); };
  grid.onpointercancel = () => { drag = null; clear(); };
  grid.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const valid = !drag.panning && game === drag.game && mode === drag.mode, from = drag.start;
    drag = null;
    clear();
    const p = hit(e);
    if (valid && p >= 0 && (mode === 'move' || mode === 'mark' || (mode === 'place' && !values[p]))) select(p, e.pointerType !== 'mouse', from);
  };
  grid.onkeydown = e => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -size, ArrowDown: size }[e.key];
    if (!delta && !['Enter', ' '].includes(e.key)) return;
    e.stopPropagation(); e.preventDefault();
    clear();
    if (delta) {
      const next = focus + (flipped ? -delta : delta);
      if (cells[next] && (Math.abs(delta) === size || Math.floor(focus / size) === Math.floor(next / size))) { cursor(next); reveal(next); }
    } else if (mode === 'move' || mode === 'mark' || (mode === 'place' && !values[focus])) select(focus, false);
    else if (size !== 8 && values[focus]) inspect(focus);
  };
  grid.onblur = clear;

  function capture(node, side) {
    const bowl = document.querySelector('#arcade .go-bowl[data-side="' + side + '"]');
    if (!bowl || ububallArcade.motion.matches) return;
    const r = node.getBoundingClientRect(), to = bowl.getBoundingClientRect();
    node.classList.add('go-flying');
    const origin = wood.getBoundingClientRect();
    Object.assign(node.style, { left: (r.left - origin.left) + 'px', top: (r.top - origin.top) + 'px', width: r.width + 'px', height: r.height + 'px' });
    wood.append(node);
    const dx = to.left + to.width / 2 - r.left - r.width / 2, dy = to.top + to.height / 2 - r.top - r.height / 2;
    const flight = node.animate([{ transform: 'none' }, { transform: 'translate(' + dx * .3 + 'px,' + (dy * .3 - 30) + 'px) rotate(60deg)' },
      { transform: 'translate(' + dx + 'px,' + dy + 'px) rotate(230deg) scale(.35)', opacity: .2 }], { duration: 390, easing: 'ease-in' });
    flight.onfinish = flight.oncancel = () => node.remove();
  }
  const FLIGHT = 640;
  // The jump that wins sends the last piece spinning off the board, the way the jump was going.
  function launch(node, from, to, delay) {
    const r = node.getBoundingClientRect(), origin = wood.getBoundingClientRect(), w = origin.width;
    const x = Math.sign(cells[to].offsetLeft - cells[from].offsetLeft), y = Math.sign(cells[to].offsetTop - cells[from].offsetTop);
    // Far enough to clear the edge it is heading for.
    const out = x * ((x > 0 ? origin.right - r.left : r.right - origin.left) + r.width * .6);
    node.classList.add('go-thrown');
    const flight = node.animate([{ transform: 'none', zIndex: 1, easing: 'ease-out' }, { zIndex: 4, offset: .01 }, // Under the jump, then over everything.
      { zIndex: 4, transform: 'translate(' + out * .24 + 'px,' + (y * w * .1 - w * .16) + 'px) rotate(' + x * 260 + 'deg) scale(1.9)', offset: .38, easing: 'ease-in' },
      { transform: 'translate(' + out * .94 + 'px,' + (y * w * .5 + w * .12) + 'px) rotate(' + x * 900 + 'deg) scale(1.5)', zIndex: 4, opacity: 1, offset: .92 },
      { transform: 'translate(' + out * 1.05 + 'px,' + (y * w * .6 + w * .2) + 'px) rotate(' + x * 980 + 'deg) scale(1.4)', zIndex: 4, opacity: 0 }],
    { duration: FLIGHT, delay, fill: 'backwards' });
    flight.onfinish = flight.oncancel = () => node.remove();
  }
  // The losing king sways, tips away from the last move and bounces once. It stays down (`.toppled`).
  const FALL = 560;
  function topple(cell, delay) {
    const way = Number(cell.style.getPropertyValue('--fall')), rest = getComputedStyle(cell.firstElementChild).translate;
    const pose = (ms, angle, translate = rest) => ({ offset: ms / (FALL + 250), rotate: way * angle + 'deg', translate });
    cell.firstElementChild.animate([pose(0, 0, '0 0'), pose(80, -8, '0 0'), pose(200, 11, '0 0'), pose(300, 5, '0 0'), pose(FALL, 90),
      pose(FALL + 80, 78), pose(FALL + 160, 90), pose(FALL + 205, 86), pose(FALL + 250, 90)].map((frame, i) => ({ ...frame, easing: i === 3 ? 'cubic-bezier(.6,0,1,.7)' : 'ease-in-out' })),
    { duration: FALL + 250, delay, fill: 'backwards' });
  }
  // Hold the result until the ending has played. A tap or a key skips to it.
  let finish;
  function finale(impact, end, sound, hold, done) {
    const skip = new AbortController();
    hold(true);
    const hit = setTimeout(() => {
      ububallArcade.cue(sound);
      window.ubuPlatform?.haptic('heavy');
      wood.animate([{ translate: '0 0' }, { translate: '0 .55%' }, { translate: '0 -.25%' }, { translate: '0 0' }], 190);
    }, impact);
    const timer = setTimeout(() => finish?.(), end);
    finish = () => {
      finish = null;
      clearTimeout(hit);
      clearTimeout(timer);
      skip.abort();
      for (const node of wood.querySelectorAll('.toppled .chess-piece, .go-thrown')) node.getAnimations().forEach(a => a.finish());
      hold(false);
      done();
    };
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => finish?.(), { capture: true, signal: skip.signal });
  }
  // Turn the board over on the table. Only the live side has controls or IDs.
  let outgoing, flip;
  function turnBoard(forward) {
    outgoing?.remove();
    flip?.cancel();
    if (!size || ububallArcade.motion.matches || !wood.offsetWidth) return;
    const old = outgoing = wood.cloneNode(true);
    const frame = wood.querySelector(':scope > .cut-face');
    if (frame) old.querySelector('.cut-face').getContext('2d').drawImage(frame, 0, 0);
    old.inert = true;
    old.removeAttribute('id');
    old.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    old.setAttribute('aria-hidden', 'true');
    old.classList.add('arcade-departing');
    Object.assign(old.style, { left: wood.offsetLeft + 'px', top: wood.offsetTop + 'px', width: wood.offsetWidth + 'px' });
    wood.after(old);
    const edge = direction => 'perspective(90rem) rotateY(' + direction * (forward ? 90 : -90) + 'deg) scale(.88)';
    const away = old.animate([{ transform: 'none' }, { transform: edge(1) }], { duration: 90, easing: 'ease-in', fill: 'forwards' });
    away.onfinish = away.oncancel = () => old.remove();
    flip = wood.animate([{ transform: edge(-1) }, { transform: 'none' }], { delay: 90, duration: 140, easing: 'ease-out', fill: 'backwards' });
  }
  function crown(node, promote) {
    const mark = document.createElement('span');
    mark.className = 'checker-crown';
    mark.innerHTML = '<svg viewBox="0 0 48 30" aria-hidden="true"><path stroke="#2b1720" stroke-width="3.5" stroke-linejoin="round" fill="#ffba29" d="M7 26 2 6l13 8L24 2l9 12 13-8-5 20Z"/><path fill="#fff2a5" d="m6 11 10 6 8-12 8 12 10-6-2 7H8z"/><path fill="#e53e42" d="m24 11 4 5-4 5-4-5z"/><path stroke="#fff2a5" stroke-width="2" d="M10 22h28"/></svg>';
    node.append(mark);
    if (promote && !ububallArcade.motion.matches) mark.animate([
      { transform: 'translateY(-120%) scale(1.6)', opacity: 0 }, { transform: 'scale(.83)', offset: .72 }, { transform: 'none' }
    ], { duration: 285, delay: 185, fill: 'backwards' });
  }
  // How each game's piece comes to rest: a domed stone rocks, a flat disc chatters and a tall piece
  // teeters on its base. `at` is ms after contact. The taps in shared/audio/interface.js fall on the same beats.
  const landings = {
    go: { sounds: ['shell', 'slate'], at: [0, 85, 150, 200, 238, 266], lean: 30, keep: .72, turn: .55 },
    checkers: { sounds: ['maple', 'walnut'], at: [0, 38, 68, 91, 108, 120, 135], lean: 27, keep: .8, turn: .14 },
    chess: { sounds: ['boxwood', 'ebony'], at: [0, 105, 185, 245], lean: 11, keep: .56 }
  };
  // Follow `path` to the square, touch down after `contact` ms and settle.
  function land(node, path, contact, delay = 0) {
    const { at, lean, keep, turn } = landings[kind], duration = contact + at.at(-1);
    const depth = turn ? 'perspective(' + node.offsetWidth * 2.4 + 'px) ' : '', transformOrigin = turn ? '50% 50%' : '50% 90%';
    const rest = at.map((ms, i) => {
      const a = i === at.length - 1 ? 0 : lean * keep ** i * (i % 2 ? -1 : 1);
      return { offset: (contact + ms) / duration, easing: 'ease-in-out', transformOrigin, transform: depth + 'translate(0px,0px) scale(' + (i ? 1 : .94) + ') ' +
        (turn ? 'rotate3d(' + (1 - i * .22) + ',' + (.35 + i * .2) + ',0,' + a + 'deg) rotate(' + a * turn + 'deg)' : 'rotate(' + a + 'deg)') };
    });
    node.animate([...path.map(([x, y, scale], i) => ({ offset: i * contact / path.length / duration, transformOrigin, zIndex: 3, // Pass over the other pieces.
      transform: depth + 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')', easing: i === path.length - 1 ? 'ease-in' : 'ease-out' })), ...rest], { duration, delay, fill: 'backwards' });
  }
  const DROP = 65, SLIDE = 175, JUMP = 255, SECOND = 110;
  const placePiece = node => land(node, [[0, -node.offsetHeight * .34, 1.24]], DROP);
  function movePiece(node, from, to, jump, delay) {
    const dx = cells[from].offsetLeft - cells[to].offsetLeft, dy = cells[from].offsetTop - cells[to].offsetTop;
    land(node, [[dx, dy, 1], [dx / 2, dy / 2 - node.offsetHeight * (jump ? .42 : .1), jump ? 1.23 : 1.05]], jump ? JUMP : SLIDE, delay);
  }
  function draw(next, { interaction, atari, pending, selected, animate, celebrate, reversed, hold, tally }) {
    clear();
    if (next !== game) finish?.();
    game = next;
    mode = interaction;
    const id = arcadeRoom.kind(game.rules), rules = arcadeRoom.rules(game.rules);
    const chess = id === 'chess', squares = id !== 'go';
    if (size !== game.rules.size || kind !== id || flipped !== reversed) {
      if (kind !== id) turnBoard(arcadeRoom.kinds.indexOf(id) > arcadeRoom.kinds.indexOf(kind));
      reset(game.rules.size, id, reversed);
      animate = false;
    }
    grid.tabIndex = mode === 'demo' ? -1 : 0;
    grid.dataset.mode = mode;
    grid.style.setProperty('--next', game.turn ? 'var(--team-away)' : 'var(--team-home)');
    grid.style.setProperty('--previous', game.turn ? 'var(--team-home)' : 'var(--team-away)');
    const { board, dead = [] } = game;
    const score = game.phase === 'score' || game.result?.reason === 'score' ? Go.score(game) : null, areas = score?.areas;
    territory.draw(board, dead, areas, size);
    const seen = new Set(), danger = new Set();
    if (!squares && atari && game.phase === 'play') board.forEach((v, p) => {
      if (!v || seen.has(p)) return;
      const chain = Go.group(board, p);
      for (const q of chain.points) { seen.add(q); if (chain.liberties.size === 1) danger.add(q); }
    });
    const [from, last] = squares ? game.moves.at(-1) ?? [] : [null, game.moves.at(-1)];
    const choices = mode === 'move' ? rules.legal(game) : [];
    // Save both pieces before drawing either end of a castle. A capture may
    // replace a piece on the destination or remove one next to it en passant.
    const moving = new Map();
    if (animate && squares) {
      const travel = (a, b) => moving.set(b, { node: cells[a].firstElementChild, start: a });
      travel(from, last);
      if (chess && Chess.role(values[from]) === 6 && Math.abs(last - from) === 2) {
        travel(from + (last > from ? 3 : -4), (from + last) / 2);
      }
    }
    const source = game.forced ?? selected;
    const moves = animate && !ububallArcade.motion.matches;
    const winner = game.result?.winner ?? null, ending = celebrate && winner !== null && !ububallArcade.motion.matches && !document.hidden;
    const thrown = ending && moves && id === 'checkers';
    let lifted = false, fallen, loser, contact = DROP, second = 0, voice;
    cells.forEach((cell, p) => {
      const v = board[p];
      if (seed !== game.seed || values[p] !== v) {
        if (animate && values[p] && Go.side(values[p]) !== Go.side(board[last]) && p !== from) {
          voice ??= cell.firstElementChild.goVoice;
          if (thrown) loser = cell.firstElementChild;
          else capture(cell.firstElementChild, 1 - Go.side(values[p]));
          lifted = true;
        }
        cell.replaceChildren();
        if (loser && !loser.isConnected) {
          cell.append(loser); // It waits in its square to be hit.
          launch(loser, from, last, JUMP);
        }
        if (v) {
          const trip = moving.get(p);
          const node = trip?.node ?? goStone(game.seed, squares ? rules.face(v) : v);
          cell.append(node);
          if (chess) chessPieces.dress(node, Chess.role(v));
          if (id === 'checkers' && C.king(v) && !node.querySelector('.checker-crown')) {
            crown(node, animate);
            second = 390; // The crown lands like a second disc on top.
          }
          if (trip) {
            const jump = chess ? Chess.role(values[trip.start]) === 2 : Math.abs(p - from) > 9;
            const rook = p !== last; // Castling sets the king down first.
            if (rook) second = SLIDE + SECOND;
            else contact = jump ? JUMP : SLIDE;
            if (moves) movePiece(node, trip.start, p, jump, rook ? SECOND : 0);
          } else if (moves && p === last) placePiece(node);
        }
      }
      cell.classList.toggle('last', p === last && mode !== 'demo' && !areas);
      cell.classList.toggle('pending', p === (squares ? pending?.point : pending));
      if (squares) {
        const movable = choices.some(m => m.from === p);
        const target = choices.some(m => m.from === source && m.point === p);
        cell.classList.toggle('movable', movable);
        cell.classList.toggle('chosen', movable && p === source);
        cell.classList.toggle('landing', target);
        cell.classList.toggle('departed', p === from && mode !== 'demo');
        if (p === from) cell.style.setProperty('--moved', board[last] > 0 ? 'var(--team-home)' : 'var(--team-away)');
        cell.setAttribute('aria-selected', movable && p === source);
        const check = chess && game.check && Chess.role(v) === 6 && Chess.side(v) === game.turn;
        cell.classList.toggle('in-check', check);
        const down = chess && winner !== null && Chess.role(v) === 6 && Chess.side(v) !== winner;
        cell.classList.toggle('toppled', down);
        if (down) {
          // Fall away from the last move, or to the right if it came straight at the king.
          const dx = last === undefined ? 0 : cell.offsetLeft - cells[last].offsetLeft;
          cell.style.setProperty('--fall', dx < 0 ? -1 : 1);
          fallen = cell;
        }
        const piece = chess ? Chess.names[Chess.role(v)] : C.king(v) ? 'king' : 'piece';
        cell.setAttribute('aria-label', rules.name(p) + ', ' + (v ? team(v) + ' ' + piece : 'empty') + (check ? ', in check' : '') +
          (target ? ', destination' : movable ? ', movable' : ''));
      }
      cell.classList.toggle('atari', danger.has(p));
      cell.classList.toggle('dead', dead.includes(p));
      if (!squares) cell.setAttribute('aria-label', Go.pointName(size, p) + ', ' + (v ? team(v) : 'empty') +
        (dead.includes(p) ? ', dead' : danger.has(p) ? ', atari' : p === last ? ', last move' : ''));
    });
    if (animate) {
      if (last >= 0) {
        const sound = landings[id].sounds[Go.side(board[last])];
        if (!thrown || !lifted) ububallArcade.cue(sound, moves ? contact / 1000 : 0);
        if (second) ububallArcade.cue(sound, (moves ? second : SECOND) / 1000);
      }
      window.ubuPlatform?.haptic(lifted ? 'medium' : 'light');
    }
    if (lifted) ububallArcade.cue('lift', thrown ? JUMP / 1000 + .05 : .12);
    if (voice && !document.hidden && !window.__ubuBench?.flags.noAudio) {
      window.ubuAudio?.playVoice(voice, null, { overlap: true, volume: .22 });
    }
    const cheer = () => {
      ububallArcade.cue('win', .24);
      if (!ububallArcade.motion.matches) cells.forEach((cell, p) => {
        if (board[p] && !dead.includes(p) && Go.side(board[p]) === game.result.winner) cell.firstElementChild?.animate(
          [{ translate: '0 0' }, { translate: '0 -19%' }, { translate: '0 0' }], { duration: 330, delay: (p % size) * 42 });
      });
    };
    if (celebrate) {
      const done = () => { if (game === next) cheer(); };
      if (score && ending) territory.count(score, game.result.winner, totals => {
        hold(!!totals);
        tally(totals);
        if (totals) ububallArcade.cue('seat');
        else done();
      });
      else if (fallen && ending) {
        const start = animate ? contact : 0;
        topple(fallen, start);
        finale(start + FALL, start + FALL + 260, 'topple', hold, done);
      } else if (thrown && lifted) finale(JUMP, JUMP + FLIGHT, 'slam', hold, done);
      else cheer();
    }
    values = board.slice();
    if (celebrate || mode === 'demo' || seed !== game.seed) look(1, 0, 0, true);
    else if (animate && last >= 0) reveal(last);
    seed = game.seed;
    cursor(focus);
  }
  return { draw, crown };
}
