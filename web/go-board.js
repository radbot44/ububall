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

function createGoBoard(wood, { select, report }) {
  const Go = arcadeGo;
  const grid = document.createElement('div');
  grid.className = 'go-grid';
  grid.tabIndex = 0;
  grid.setAttribute('role', 'grid');
  wood.append(grid);
  const lens = document.createElement('span');
  lens.className = 'go-lens';
  lens.hidden = true;
  wood.append(lens);
  let size, cells, values = [], seed, game, mode, focus = 0, drag, highlighted = [], hover;
  function reset(n) {
    size = n;
    focus = Math.floor(n * n / 2);
    grid.style.setProperty('--n', n);
    grid.setAttribute('aria-label', 'Go, ' + n + ' by ' + n + '. Use arrow keys and Enter.');
    grid.replaceChildren();
    values = [];
    cells = [];
    const lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    lines.setAttribute('viewBox', '-.5 -.5 ' + n + ' ' + n);
    lines.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(lines.namespaceURI, 'path');
    path.setAttribute('d', Array.from({ length: n }, (_, i) => 'M0 ' + i + 'H' + (n - 1) + 'M' + i + ' 0V' + (n - 1)).join(''));
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    lines.append(path);
    grid.append(lines);
    const offset = n === 9 ? 2 : 3, middle = (n - 1) / 2;
    const stars = [offset, middle, n - 1 - offset];
    for (let row = 0; row < n; row++) {
      const line = document.createElement('div');
      line.className = 'go-row';
      line.setAttribute('role', 'row');
      grid.append(line);
      for (let col = 0; col < n; col++) {
        const p = cells.length, cell = document.createElement('div');
        cell.className = 'go-cell';
        cell.setAttribute('role', 'gridcell');
        cell.id = wood.id + '-pt-' + p;
        cell.dataset.point = p;
        if (stars.includes(col) && stars.includes(row) && (n === 19 || (col === middle) === (row === middle))) cell.classList.add('star');
        if (!row) cell.dataset.file = Go.pointName(n, p)[0];
        if (!col) cell.dataset.rank = n - row;
        cells.push(cell);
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
    return Math.min(col, row) < 0 || Math.max(col, row) >= size ? -1 : row * size + col;
  }
  function aim(e) {
    clear();
    const p = hit(e);
    if (p < 0) return;
    if (drag) cursor(p);
    if (values[p] && drag && mode !== 'mark') inspect(p);
    if (mode !== 'place' || values[p]) return;
    hover = cells[p];
    hover.classList.add('ghost');
    if (drag && e.pointerType !== 'mouse') {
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
    drag = { id: e.pointerId, game, mode };
    aim(e);
  };
  grid.onpointermove = e => { if (e.isPrimary && (drag || e.pointerType === 'mouse')) aim(e); };
  grid.onpointerleave = () => { if (!drag) clear(); };
  grid.onpointercancel = () => { drag = null; clear(); };
  grid.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const valid = game === drag.game && mode === drag.mode;
    drag = null;
    clear();
    const p = hit(e);
    if (valid && p >= 0 && (mode === 'mark' || (mode === 'place' && !values[p]))) select(p, e.pointerType !== 'mouse');
  };
  grid.onkeydown = e => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -size, ArrowDown: size }[e.key];
    if (!delta && !['Enter', ' '].includes(e.key)) return;
    e.stopPropagation(); e.preventDefault();
    clear();
    if (delta) {
      const next = focus + delta;
      if (cells[next] && (Math.abs(delta) === size || Math.floor(focus / size) === Math.floor(next / size))) cursor(next);
    } else if (mode === 'mark' || (mode === 'place' && !values[focus])) select(focus, false);
    else if (values[focus]) inspect(focus);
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
  function draw(next, { interaction, atari, pending, animate, celebrate }) {
    clear();
    game = next;
    mode = interaction;
    if (size !== game.rules.size) reset(game.rules.size);
    grid.tabIndex = mode === 'demo' ? -1 : 0;
    grid.dataset.mode = mode;
    grid.style.setProperty('--next', game.turn ? 'var(--team-away)' : 'var(--team-home)');
    const { board, dead } = game;
    const areas = game.phase === 'score' || game.result?.reason === 'score' ? Go.score(game).areas : null;
    const seen = new Set(), danger = new Set();
    if (atari && game.phase === 'play') board.forEach((v, p) => {
      if (!v || seen.has(p)) return;
      const chain = Go.group(board, p);
      for (const q of chain.points) { seen.add(q); if (chain.liberties.size === 1) danger.add(q); }
    });
    const last = game.moves.at(-1);
    let lifted = false, voice;
    cells.forEach((cell, p) => {
      const v = board[p];
      if (seed !== game.seed || values[p] !== v) {
        if (animate && !v && values[p]) {
          voice ??= cell.firstElementChild.goVoice;
          capture(cell.firstElementChild, 1 - Go.side(values[p]));
          lifted = true;
        }
        cell.replaceChildren();
        if (v) {
          const node = goStone(game.seed, v);
          cell.append(node);
          if (animate && p === last && !ububallArcade.motion.matches) node.animate([
            { transform: 'translateY(-26%) scale(1.18)' }, { transform: 'scale(.93)', offset: .7 }, { transform: 'none' }], 215);
        }
      }
      cell.classList.toggle('last', p === last && mode !== 'demo' && !areas);
      cell.classList.toggle('pending', p === pending);
      cell.classList.toggle('atari', danger.has(p));
      cell.classList.toggle('dead', dead.includes(p));
      if (areas?.[p] != null) cell.dataset.area = areas[p];
      else delete cell.dataset.area;
      if (celebrate && v && !dead.includes(p) && Go.side(v) === game.result.winner && !ububallArcade.motion.matches) {
        cell.firstElementChild.animate([{ translate: '0 0' }, { translate: '0 -19%' }, { translate: '0 0' }], { duration: 330, delay: (p % size) * 42 });
      }
      cell.setAttribute('aria-label', Go.pointName(size, p) + ', ' + (v ? team(v) : 'empty') +
        (dead.includes(p) ? ', dead' : danger.has(p) ? ', atari' : p === last ? ', last move' : ''));
    });
    if (animate && last >= 0) ububallArcade.cue('seat');
    if (lifted) ububallArcade.cue('lift', .12);
    if (voice && !document.hidden && !window.__ubuBench?.flags.noAudio) {
      window.ubuAudio?.playVoice(voice, null, { overlap: true, volume: .22 });
    }
    if (celebrate) ububallArcade.cue('win', .24);
    values = board.slice();
    seed = game.seed;
    cursor(focus);
  }
  return { draw };
}
