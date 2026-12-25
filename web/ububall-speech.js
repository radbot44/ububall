'use strict';
/* Speech bubbles (docs/tutorial.md): the tour's lessons, and what a stop on its map says. A bubble is a `.speech` element.
   This finds it a place and draws the paper behind it, with a tail to whoever is talking. `u` is one pixel of the 1910 x 991
   design. */
globalThis.ububallSpeech = (() => {
  const { sharpness, clamp } = ububallPanels, { halftone } = ububallMould;
  const INK = '#0b0c10', CREAM = '#fff8ea', DOTS = { dark: '#00000010', bright: '#0000' };

  // Whether a tail from `a` to `b`, `half` wide at the start on either side, would pass over one of `things`.
  const blocked = (a, b, things, half, u) => things.some(t => {
    for (let n = 1; n <= 10; n++) { const x = a.x + (b.x - a.x) * n / 10, y = a.y + (b.y - a.y) * n / 10, pad = 8 * u + half * .8 * (1 - n / 10); if (x > t.left - pad && x < t.right + pad && y > t.top - pad && y < t.bottom + pad) return true; }
    return false;
  });

  // The tail of a box to `to` ({ x, y, r }), or null where there is no way past `things`. It leaves a side that faces `to`,
  // from a little nearer the middle or as far along as it must to have nothing in its way, and stops `r` short. From
  // further off than `most` it only points the way.
  function tail({ x, y, w, h }, to, u, { most = 120 * u, things = [] } = {}) {
    if (!to) return null;
    const across = Math.max(x - to.x, to.x - x - w, 0), down = Math.max(y - to.y, to.y - y - h, 0), half = 35 * u, keep = 34 * u + half, step = 22 * u;
    const others = things.filter(t => !(to.x >= t.left && to.x <= t.right && to.y >= t.top && to.y <= t.bottom));
    for (const flat of down >= across * .6 ? [true, false] : [false, true]) {
      const away = flat ? down : across, [at, start, size] = flat ? [to.x, x, w] : [to.y, y, h], middle = start + size / 2, near = clamp(start + keep, at, start + size - keep);
      if (away < 14 * u || size < 2 * keep) continue;
      const ideal = near + Math.sign(middle - near) * Math.min(34 * u, Math.abs(middle - near));
      for (let n = 0; n * step < size; n++) for (const from of n ? [ideal + n * step, ideal - n * step] : [ideal]) {
        if (from < start + keep || from > start + size - keep || Math.abs(from - at) > 2.2 * away) continue;
        const base = flat ? { x: from, y: to.y < y ? y : y + h } : { x: to.x < x ? x : x + w, y: from }, far = Math.hypot(to.x - base.x, to.y - base.y), room = far - to.r, reach = room > most ? Math.min(most, 44 * u) : room;
        if (reach < 9 * u) continue;
        const tip = { x: base.x + (to.x - base.x) / far * reach, y: base.y + (to.y - base.y) / far * reach };
        if (blocked(base, room > most ? to : tip, others, half, u)) continue;
        return { flat, half, base: { x: base.x - x, y: base.y - y }, tip: { x: tip.x - x, y: tip.y - y }, bend: n * step, points: room > most };
      }
    }
    return null;
  }

  // Where in `area` a box this size hides least of `things` ({ left, top, right, bottom, weight }) and, of those places, the
  // one beside `to` that leaves room for a tail.
  function place({ w, h }, area, things, to, u, how) {
    const step = Math.max(6, 12 * u), pad = 20 * u, x1 = Math.max(area.left, area.right - w), y1 = Math.max(area.top, area.bottom - h);
    const along = (from, end) => { const out = []; for (let v = from; v < end; v += step) out.push(v); return [...out, end]; };
    let best = { cost: Infinity, x: area.left, y: area.top };
    for (const y of along(area.top, y1)) for (const x of along(area.left, x1)) {
      let cost = 0;
      for (const t of things) {
        const across = Math.min(x + w, t.right + pad) - Math.max(x, t.left - pad), down = Math.min(y + h, t.bottom + pad) - Math.max(y, t.top - pad);
        if (across > 0 && down > 0) cost += 1000 * t.weight * (1 + 2 * across * down / ((t.right - t.left + 2 * pad) * (t.bottom - t.top + 2 * pad)));
      }
      if (to && cost < best.cost) {
        const across = Math.max(x - to.x, to.x - x - w, 0), down = Math.max(y - to.y, to.y - y - h, 0);
        cost += (Math.abs(Math.hypot(across, down) - to.r - 46 * u) + .06 * (across > down ? Math.abs(y + h / 2 - to.y) : Math.abs(x + w / 2 - to.x))) / u;
        if (cost < best.cost) { const way = tail({ x, y, w, h }, to, u, { ...how, things }); cost += !way ? 400 : way.points ? 200 : .4 * way.bend / u; }
      }
      if (cost < best.cost - .5) best = { cost, x, y };
    }
    return best;
  }

  // Paper with the lettering's black edge and block: the whole outline, tail and all, pushed down and to the right.
  function draw(el, { w, h }, tail, u) {
    let canvas = el.querySelector(':scope > .speech-paper');
    if (!canvas) { canvas = Object.assign(document.createElement('canvas'), { className: 'speech-paper' }); canvas.setAttribute('aria-hidden', 'true'); el.prepend(canvas); }
    const edge = 8 * u, deep = { x: 8 * u, y: 14 * u }, scale = sharpness(), tip = tail?.tip ?? { x: 0, y: 0 };
    el.style.transformOrigin = tail ? `${tip.x}px ${tip.y}px` : '50% 50%';
    const key = [w, h, u.toFixed(3), scale, tail && [tail.base.x, tail.base.y, tip.x, tip.y].map(Math.round)].join();
    if (!w || !h || canvas.dataset.cut === key) return;
    canvas.dataset.cut = key;
    const x0 = Math.min(0, tip.x) - edge - 1, y0 = Math.min(0, tip.y) - edge - 1, x1 = Math.max(w, tip.x) + edge + deep.x + 1, y1 = Math.max(h, tip.y) + edge + deep.y + 1;
    Object.assign(canvas.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
    canvas.width = Math.ceil((x1 - x0) * scale); canvas.height = Math.ceil((y1 - y0) * scale);
    const g = canvas.getContext('2d'), sheet = new Path2D(), paths = [sheet];
    sheet.roundRect(0, 0, w, h, Math.min(34 * u, h / 2));
    if (tail) {
      const { base, half, flat } = tail, inward = flat ? { x: 0, y: base.y ? -1 : 1 } : { x: base.x ? -1 : 1, y: 0 }, side = flat ? { x: 1, y: 0 } : { x: 0, y: 1 };
      const at = (along, into) => [base.x + side.x * along + inward.x * into, base.y + side.y * along + inward.y * into];
      const bend = along => { const [bx, by] = at(along, 0); return [bx + (tip.x - bx) * .5, by + (tip.y - by) * .5]; }, lean = (flat ? tip.x - base.x : tip.y - base.y) >= 0 ? 1 : -1;
      const [ax, ay] = bend(-half), [cx, cy] = bend(half), pull = half * .3 * lean, path = new Path2D();
      path.moveTo(...at(-half, 4 * u)); path.lineTo(...at(-half, 0));
      path.quadraticCurveTo(ax + side.x * -pull, ay + side.y * -pull, tip.x, tip.y);
      path.quadraticCurveTo(cx + side.x * -pull, cy + side.y * -pull, ...at(half, 0));
      path.lineTo(...at(half, 4 * u)); path.closePath();
      paths.push(path);
    }
    g.scale(scale, scale); g.translate(-x0, -y0);
    g.fillStyle = g.strokeStyle = INK; g.lineJoin = 'round'; g.lineWidth = 2 * edge;
    for (let n = Math.ceil(deep.y); n >= 0; n--) { const t = n / Math.ceil(deep.y); g.save(); g.translate(deep.x * t, deep.y * t); for (const path of paths) { g.stroke(path); g.fill(path); } g.restore(); }
    g.fillStyle = CREAM; for (const path of paths) g.fill(path);
    g.save(); g.clip(sheet); halftone(g, w, h, Math.max(u, .6), DOTS); g.restore();
  }

  return { place, tail, draw };
})();
