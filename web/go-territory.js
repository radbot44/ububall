'use strict';
// Scored areas on the Go board. Each side's connected area is one slab let into
// the wood. It runs under that side's own stones, so its number of points is its area.
function createGoTerritory(grid) {
  const NS = 'http://www.w3.org/2000/svg', INSET = .035, ROUND = .25;
  const art = document.createElementNS(NS, 'svg'), numbers = document.createElement('div');
  art.setAttribute('class', 'go-slabs');
  art.setAttribute('preserveAspectRatio', 'none');
  art.setAttribute('aria-hidden', 'true');
  numbers.className = 'go-counts';
  numbers.setAttribute('aria-hidden', 'true');
  let slabs = [], shown = '', serial = 0, finish;

  // Walk the outline of some cells, clockwise with the inside on the right. Cells that only touch
  // at a corner stay apart. Holes come out the other way round.
  function outline(cells, n) {
    const inside = new Set(cells), from = new Map(), loops = [];
    const add = (x, y, dx, dy) => { const at = x + ',' + y; from.set(at, [...from.get(at) ?? [], { x, y, dx, dy }]); };
    for (const p of cells) {
      const x = p % n, y = Math.floor(p / n);
      if (!inside.has(p - n)) add(x, y, 1, 0);
      if (x === n - 1 || !inside.has(p + 1)) add(x + 1, y, 0, 1);
      if (!inside.has(p + n)) add(x + 1, y + 1, -1, 0);
      if (!x || !inside.has(p - 1)) add(x, y + 1, 0, -1);
    }
    while (from.size) {
      let edge = from.values().next().value[0];
      const corners = [], first = edge;
      do {
        const here = edge.x + ',' + edge.y, rest = from.get(here).filter(e => e !== edge);
        if (rest.length) from.set(here, rest);
        else from.delete(here);
        const next = from.get((edge.x + edge.dx) + ',' + (edge.y + edge.dy)) ?? [first];
        const turn = next.find(e => e.dx === -edge.dy && e.dy === edge.dx) ?? next[0];
        if (turn.dx !== edge.dx || turn.dy !== edge.dy) corners.push({ x: turn.x, y: turn.y, a: edge, b: turn });
        edge = turn;
      } while (edge !== first);
      loops.push(corners);
    }
    const f = v => +v.toFixed(3);
    return loops.map(corners => corners.map(({ x, y, a, b }, i) => {
      const px = x - .5 - INSET * (a.dy + b.dy), py = y - .5 + INSET * (a.dx + b.dx);
      return (i ? 'L' : 'M') + f(px - a.dx * ROUND) + ' ' + f(py - a.dy * ROUND) + 'A' + ROUND + ' ' + ROUND + ' 0 0 ' +
        Number(b.dx === -a.dy && b.dy === a.dx) + ' ' + f(px + b.dx * ROUND) + ' ' + f(py + b.dy * ROUND);
    }).join('') + 'Z').join('');
  }
  // The roomiest gap between the stones, for the number.
  function room(open, n, digits) {
    const free = new Set(open);
    let best = null;
    for (const p of open) for (let h = 1; h <= 3; h++) for (let w = 1; w <= 4; w++) {
      if (p % n + w > n) continue;
      let clear = true;
      for (let y = 0; y < h && clear; y++) for (let x = 0; x < w && clear; x++) clear = free.has(p + y * n + x);
      const size = Math.min(h * .7, w * (digits > 2 ? .42 : digits > 1 ? .56 : .9));
      // Of two equal gaps, take the tighter fit. It is the one that sits in the middle.
      if (clear && (!best || size > best.size || size === best.size && w * h < best.area)) best = { size, area: w * h, x: p % n + w / 2, y: Math.floor(p / n) + h / 2 };
    }
    return best;
  }
  // Newsprint across the whole board, growing toward the upper right. Every slab cuts its piece from it.
  function dots(n) {
    const step = n / 32, r = [];
    for (let y = step / 2; y < n; y += step) for (let x = step / 2; x < n; x += step) {
      const size = step * (.09 + .2 * ((x - y) / n + 1) / 2);
      r.push('M' + (x - .5 - size).toFixed(3) + ' ' + (y - .5).toFixed(3) + 'a' + size.toFixed(3) + ' ' + size.toFixed(3) + ' 0 1 0 ' + (2 * size).toFixed(3) + ' 0a' + size.toFixed(3) + ' ' + size.toFixed(3) + ' 0 1 0 ' + (-2 * size).toFixed(3) + ' 0');
    }
    return r.join('');
  }
  function clear() {
    finish?.();
    slabs = [];
    shown = '';
    art.replaceChildren();
    numbers.replaceChildren();
  }
  // `areas` has the owner of each empty point. A living stone belongs to its own side.
  function draw(board, dead, areas, n) {
    if (!areas) { if (shown) clear(); return; }
    const owner = board.map((v, p) => areas[p] ?? (v && !dead.includes(p) ? arcadeGo.side(v) : null)), key = owner.join();
    if (!art.isConnected) grid.firstElementChild.after(art, numbers); // Over the lines, under the stones.
    if (key === shown) return;
    clear();
    shown = key;
    art.setAttribute('viewBox', '-.5 -.5 ' + n + ' ' + n);
    const lines = grid.firstElementChild.firstElementChild.getAttribute('d'), print = dots(n), seen = new Set();
    owner.forEach((side, start) => {
      if (side === null || seen.has(start)) return;
      const cells = [start];
      seen.add(start);
      for (const p of cells) for (const q of arcadeGo.neighbors(p, n)) if (owner[q] === side && !seen.has(q)) { seen.add(q); cells.push(q); }
      const open = cells.filter(p => areas[p] === side && !board[p]);
      if (!open.length) return; // Stones with no territory need no slab, but still count.
      const d = outline(cells, n), id = 'go-slab-' + ++serial, slab = document.createElementNS(NS, 'g');
      slab.setAttribute('class', 'go-slab ' + (side ? 'amethyst' : 'saffron'));
      slab.innerHTML = '<clipPath id="' + id + '"><path d="' + d + '"/></clipPath><path class="slab-cast" d="' + d + '"/><path class="slab-wall" d="' + d + '"/><path class="slab-face" d="' + d + '"/>' +
        '<g clip-path="url(#' + id + ')"><path class="slab-dots" d="' + print + '"/><path class="slab-lines" d="' + lines + '"/><path class="slab-shade" d="' + d + '"/><path class="slab-light" d="' + d + '"/></g>';
      art.append(slab);
      const spot = room(open, n, String(cells.length).length);
      let label = null;
      if (cells.length > 3 && spot && spot.size / n > .035) {
        label = document.createElement('span');
        label.className = 'block';
        label.textContent = cells.length;
        Object.assign(label.style, { left: spot.x / n * 100 + '%', top: spot.y / n * 100 + '%', fontSize: spot.size / n * 100 + 'cqw' });
        numbers.append(label);
      }
      slabs.push({ side, size: cells.length, parts: [slab, label].filter(Boolean) });
    });
  }
  // Add the areas up one at a time, the winner's last and its biggest at the very end.
  // tick(totals) follows along and tick(null) says it is over. A tap or a key skips to the end.
  function count({ total }, winner, tick) {
    finish?.();
    const order = slabs.slice().sort((a, b) => (a.side === winner) - (b.side === winner) || a.side - b.side || a.size - b.size);
    const left = total.map((t, side) => t - order.reduce((sum, s) => sum + (s.side === side ? s.size : 0), 0)), so = [0, 0];
    const step = Math.min(190, 1000 / Math.max(1, order.length)), skip = new AbortController();
    let i = 0, timer;
    for (const { parts } of order) for (const el of parts) el.style.visibility = 'hidden';
    finish = () => {
      finish = null;
      clearTimeout(timer);
      skip.abort();
      for (const { parts } of order) for (const el of parts) el.style.visibility = '';
      tick(null);
    };
    function next() {
      if (i === order.length) return finish();
      const { side, size, parts } = order[i++];
      so[side] += size;
      // Komi and stones outside any area join their side's last slab.
      if (!order.slice(i).some(s => s.side === side)) so[side] += left[side];
      for (const el of parts) {
        el.style.visibility = '';
        el.animate([{ scale: .7, opacity: 0 }, { scale: 1.06, opacity: 1, offset: .6 }, { scale: 1 }], { duration: 210, easing: 'ease-out' });
      }
      tick(so);
      timer = setTimeout(next, i === order.length ? 260 : step);
    }
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => finish?.(), { capture: true, signal: skip.signal });
    tick(so);
    timer = setTimeout(next, 160);
  }
  return { draw, count, clear };
}
