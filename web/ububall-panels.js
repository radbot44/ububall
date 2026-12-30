'use strict';
/* Boards (docs/rink-stage.md, decision 25). Home, the play menus, Team and Collection are pieces cut to fit around the
   rink. This file finds the rink's place in the window, cuts each piece to one even gap from the ice, its goals and its
   neighbours, paints it as a moulded key, and moves a board's pieces with the rink's camera. The cuts follow the rink on show
   as far as that looks good, and what the pieces say stays where it is. A board says where its seams run (ububall-cuts.js, and
   ububall-home.js for Home). Styles are in ububall-panels.css. */
globalThis.ububallPanels = (() => {
  const { smooth, trace, pushed, shape, paint, sketch, halftone, DOTS } = ububallMould;
  const wide = matchMedia('(min-width: 56rem) and (orientation: landscape) and (not ((pointer: coarse) and (max-height: 600px)))');
  const upright = matchMedia('(orientation: portrait)'), still = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement, body = document.body;
  const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));

  // ---- The rink on show, and the sizes people pick from. The boards are drawn for Medium. ----
  const measured = ({ frame, left, right, top, bottom, cy, corner, goals }) => ({ w: right - left, h: bottom - top, x: (left - frame.x) / frame.w, y: (top - frame.y) / frame.h, frameW: frame.w, frameH: frame.h, corner,
    goals: goals.map(goal => ({ top: goal.top - cy, bottom: goal.bottom - cy, depth: goal.depth })) });
  const inSize = size => measured(ububallRules.rinkGeometry(ububallRules.sized('standard', { size }).settings));
  const SIZES = Object.keys(ububallRules.RINK_SIZES).map(inSize), RINK = inSize('standard'), CIRCLE = 71;
  let ice = RINK;

  // ---- Where the rink goes. A board has an opening for it, as big as a Medium rink drawn `across` wide, with its top at `y`
  // and its middle at `x`. Its sides, corners and goals follow the rink on show, as long as that looks good with a menu around
  // it: one that is too narrow, or not as tall, lies in the middle of an opening that is. One whose goals reach out further
  // than `deep` is drawn smaller. For several rinks at once there is room for the goals and the centre circle of each.
  // `u` is one pixel of the 1910 x 991 design. ----
  function opening({ u, across, x, y, deep = 70 * u, narrow = .86, closest = Infinity }, rinks) {
    const high = across * RINK.h / RINK.w, usual = across * RINK.corner / RINK.w, cy = y + high / 2;
    const all = rinks.map(rink => {
      const s = Math.min(across / rink.w, high / rink.h, (across + 2 * deep) / (rink.w + 2 * Math.max(...rink.goals.map(goal => goal.depth))), closest);
      const w = rink.w * s, h = rink.h * s, corner = rink.corner * s, wide = Math.max(w, across * narrow);
      // Where the rink has room in it, the corners are the usual ones.
      const loose = Math.max(wide - w, high - h) / 2, round = corner + clamp(-loose, usual - corner, loose);
      return { open: { x: x - wide / 2, y, w: wide, h: high, corner: round }, rink: { x: x - w / 2, y: cy - h / 2, w, h, corner, s }, reach: CIRCLE * s,
        bays: rink.goals.map(goal => ({ out: w / 2 + (goal.depth + 2) * s, top: cy + (goal.top - 2) * s, bottom: cy + (goal.bottom + 2) * s })) };
    });
    return { ...all[0], across, cy, bays: [0, 1].map(end => all.map(({ bays }) => bays[end])), reach: Math.max(...all.map(({ reach }) => reach)) };
  }

  // The key that closes a board: in the header on a phone, else in the top right corner, where the pieces keep clear of it.
  function closeKey(bar, R, T, u) {
    const w = bar ? 42 : Math.max(44, 60 * u), h = bar ? 36 : Math.max(38, 52 * u), x = R - w, y = bar ? Math.max(4, (bar - h) / 2) : T;
    return { close: { x, y, w, h }, notch: bar ? [] : [{ x, y: y - 60, w: w + 60, h: h + 60 }] };
  }
  // What every landscape board shares: the scale, the header and the board's edges.
  function windowFrame({ vw, vh, bar, safe }) {
    const margin = Math.max(Math.round(vw * .0225), safe.side), W = vw - 2 * margin, foot = bar ? 8 + safe.foot : 30;
    // Wide windows are held by their height. Squarer ones trade a little side panel for a bigger rink.
    const tall = vh - (bar ? bar + 6 + foot : 106), u = Math.min(clamp(W / 1824, tall / 927, W / 1750), tall / 852);
    const nav = { y: 7 * u, h: clamp(38, 47 * u, 52), w: Math.max(888 * u, 480), wall: clamp(4, 6.5 * u, 8) };
    const head = bar ? bar + 6 : nav.y + nav.h + nav.wall + clamp(12, 15 * u, 18);
    const bh = 1150 * u * RINK.h / RINK.w;
    // The bottom row keeps its widescreen height. Squarer windows centre the board under the header instead.
    const room = vh - foot - head - bh, full = 258 * u, row = Math.min(room, full), top = head + (room - row) / 2;
    return { u, margin, nav, head, bar, vw, vh, L: margin, R: vw - margin, y0: top, bottom: top + bh + row, bh, row, full, gap: 14 * u, lip: 11 * u, half: 7 * u, grow: Math.max(.85, row / full), ...closeKey(bar, vw - margin, top - 3, u) };
  }
  // A board's frame is its edges (L, R, T and B) and the marks its seams go by. x0, x1, y0 and y1 are where a Medium rink's ice
  // would be, so they only change with the window. `open`, `bays` and `reach` go with the rink.
  // The rink in the middle of the board, with panels down both sides and a row beneath.
  function centre(page, rinks) {
    const f = windowFrame(page), { u, vw, y0, bh } = f, across = 1150 * u, x0 = vw / 2 - across / 2;
    const x1 = x0 + across, y1 = y0 + bh;
    // The seams between those panels and the row end on the ice's bottom corners.
    return { ...f, T: y0 - 3, B: f.bottom, x0, x1, y1, eaves: [H(x0 + 38 * u, y1 - 40 * u, -.0995), H(x1 - 38 * u, y1 - 40 * u, -.136)], ...opening({ u, across, x: vw / 2, y: y0 }, rinks) };
  }
  // Half a rink, cut at its centre line, so it lies against that however narrow it is.
  function halved(f, side, where, rinks) {
    const o = opening({ narrow: 1, closest: Math.max(...SIZES.map(size => where.across / size.w)), ...where }, rinks);
    return { ...f, ...o, side, mid: where.x, flat: o.open.corner < 40 * f.u, rink: { ...o.rink, half: side, short: f.gap / 2 / o.rink.s } };
  }
  // Half a rink at one side, zoomed in, with room beside it for something long. `side` 1 puts it on the right.
  function half(page, side, rinks) {
    const f = windowFrame(page), { u, y0 } = f, across = 1250 * u, x0 = side ? f.R - 67 * u - across : f.L + 67 * u;
    // The near end's goal sits just inside the board's edge.
    return halved({ ...f, T: y0 - 3, B: f.bottom, x0, x1: x0 + across, y1: y0 + across * RINK.h / RINK.w }, side, { u, across, x: x0 + across / 2, y: y0, deep: 74 * u }, rinks);
  }
  // Upright screens: the rink across the top, and the pieces between it and the bottom of the window. P is so many pixels of
  // the 390 wide design. Short windows narrow the board, then scroll. A board that needs `least` for its pieces takes it from
  // the ice instead, and they fill in the space beside it. On a tablet they are first made flatter than they were drawn: `k`
  // is one pixel of the design going down.
  function tall({ vw, bar, vh, nav, safe }, { most = 620, least } = {}, rinks) {
    const floorY = vh - (nav || safe.foot + 6), wide = Math.min(vw / 390, Math.max(.8, (floorY - bar) / 540)), P = n => n * wide, mid = vw / 2, X = n => mid + P(n - 195);
    const all = floorY - bar - 8, full = P(342) * RINK.h / RINK.w, k = least ? Math.min(wide, Math.max(1, (all - full) / least)) : wide, height = least ? clamp(P(104), all - k * least, full) : full, across = height * RINK.w / RINK.h;
    const room = clamp(340 * k, all - height, P(most)), u = .56 * k * clamp(.72, room / (505 * k), 1), gap = 14 * u;
    const x0 = mid - across / 2, y0 = bar + Math.max(4, (floorY - bar - 4 - height - room) / 2), y1 = y0 + height, D = y1 + room;
    const beside = x0 - X(8) - gap - across * Math.max(...SIZES.map(size => size.goals[0].depth / size.w)) > P(26);
    const o = opening({ u, across, x: mid, y: y0, deep: Math.min(70 * u, P(191.5) - across / 2), ...(!beside && { narrow: 1 }) }, rinks);
    // Without that space they only climb round the ice's bottom corners, if those are round.
    const flat = o.open.corner < 30 * u, climb = beside || flat ? 0 : Math.min(34 * u, o.open.corner * .9), brim = beside ? y0 - 3 : flat ? y1 + 3 + gap : y1 - climb;
    return { u, k, beside, climb, ...closeKey(bar, X(382), 0, u), P, X, Y: at => y1 + (D - y1) * at, bar, vw, vh, L: X(8), R: X(382), T: brim, B: D, bottom: D, x0, x1: x0 + across, y0, y1, mid, gap, lip: 11 * u, half: gap / 2, row: room, grow: 1, foot: D > floorY + 1 ? D : 0, ...o };
  }
  // Upright, half a rink: the ice cropped at its centre line, with a column beside it and the shelf beneath. Short
  // windows keep their room for the shelf.
  function tallHalf(page, side, rinks) {
    const { vw, bar, vh, nav, safe } = page, floorY = vh - (nav || safe.foot + 6), k = Math.min(vw / 390, Math.max(.8, (floorY - bar) / 540)), P = n => n * k, X = n => vw / 2 + P(n - 195);
    const across = Math.min(P(470), (floorY - bar) * .38 * RINK.w / RINK.h), u = .56 * k, y0 = bar + 4, y1 = y0 + across * RINK.h / RINK.w, gap = 14 * u, x0 = side ? X(356) - across : X(34);
    return halved({ u, k, P, X, ...closeKey(bar, X(382), 0, u), bar, brand: page.brand, vw, vh, L: X(8), R: X(382), T: y0 - 3, B: floorY - 4, bottom: floorY - 4, x0, x1: x0 + across, y0, y1, gap, lip: 11 * u, half: gap / 2, row: floorY - 4 - y1, grow: 1, foot: 0 },
      side, { u, across, x: x0 + across / 2, y: y0, deep: P(28) }, rinks);
  }

  // ---- Cutting. A piece is everything on its side of a few seams, less the opening. Distances are in pixels, negative inside
  // the piece, and `down` is how far each seam faces the floor: the wall under a piece needs that much more room. ----
  // H runs left to right and V top to bottom. Both are lines the neighbours share, half a gap each.
  const LEAN = .238; // How far the slanted seams lean for each pixel down.
  const H = (x, y, slope = 0) => { const n = Math.hypot(1, slope); return { d: (px, py) => ((py - y) - slope * (px - x)) / n, down: 1 / n, at: px => y + slope * (px - x) }; };
  const V = (x, y = 0, lean = LEAN) => { const n = Math.hypot(1, lean); return { d: (px, py) => ((px - x) + lean * (py - y)) / n, down: lean / n, at: py => x - lean * (py - y), lean }; };
  const boxed = (px, py, x0, y0, x1, y1, r = 0) => { const qx = Math.abs(px - (x0 + x1) / 2) - (x1 - x0) / 2 + r, qy = Math.abs(py - (y0 + y1) / 2) - (y1 - y0) / 2 + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; };
  const joined = (a, b, r) => Math.max(r, Math.min(a, b)) - Math.hypot(Math.max(r - a, 0), Math.max(r - b, 0));
  // The opening and the goals that reach out of it, a gap away.
  function clearOf({ open: o, bays, u, gap }) {
    const side = o.w / 2, cx = o.x + side, x1 = o.x + o.w, y1 = o.y + o.h, near = 9 * u, out = bays.map(list => list.filter(bay => bay.out > side + 3 - near));
    const far = Math.max(side, ...out.flat().map(bay => bay.out)) + gap + 40 * u, foot = y1 + gap + 40 * u;
    return (x, y) => {
      const off = Math.abs(x - cx);
      if (off > far || y > foot) return 1e3;
      let d = boxed(x, y, o.x, o.y, x1, y1, o.corner) - 3 - gap;
      for (const bay of out[x < cx ? 0 : 1]) d = joined(d, boxed(off, y, side - 20, bay.top, bay.out, bay.bottom, 2) - gap, near);
      return d;
    };
  }
  // piece: { above, below, left, right: the seams it lies on that side of; not: boxes ({x,y,w,h,r}) or circles ({circle:[x,y,r]})
  // cut out of it; box: its own edges, if not the board's; free: ignores the opening; off: keeps this much further from it;
  // r: how round its corners are; depth: its wall; at: a point in it }
  // What is inside both of two edges, with a round corner where they meet. That is a true circle however sharp the corner is,
  // so a tip too thin for it is cut back to where there is room.
  const corner = (a, b, r) => (x, y) => {
    const p = a(x, y), q = b(x, y), most = Math.max(p, q), u = p + r, v = q + r;
    if (most < -r || Math.min(u, v) < -r) return most;
    // Which way the two face: 1 is the same way, 0 is at a right angle and -1 is back to back.
    const c = clamp(-.99, 4 * ((a(x + .5, y) - p) * (b(x + .5, y) - q) + (a(x, y + .5) - p) * (b(x, y + .5) - q)), .99);
    return u > c * v && v > c * u ? Math.sqrt((u * u + v * v - 2 * c * u * v) / (1 - c * c)) - r : most;
  };
  function solid(p, f) {
    const { u, gap } = f, lip = p.depth ?? f.lip, mid = gap / 2, r = (p.r ?? 14) * u, e = { L: f.L, R: f.R, T: f.T, B: f.B, ...p.box }, sides = [];
    const list = v => [v].flat().filter(Boolean);
    sides.push(x => e.L - x, x => x - e.R, (x, y) => e.T - y, (x, y) => y - e.B + lip);
    for (const s of list(p.above)) sides.push((x, y) => s.d(x, y) + lip * s.down + mid);
    for (const s of list(p.below)) sides.push((x, y) => mid - s.d(x, y));
    for (const s of list(p.left)) sides.push((x, y) => s.d(x, y) + mid + lip * Math.max(0, s.down));
    for (const s of list(p.right)) sides.push((x, y) => mid - s.d(x, y) + lip * Math.max(0, -s.down));
    // Both the face and the wall under it keep clear of what is cut out.
    const cut = d => sides.push((x, y) => -Math.min(d(x, y), d(x, y + lip)));
    if (!p.free) { const clear = f.clear ||= clearOf(f); cut(p.off ? (x, y) => clear(x, y) - p.off : clear); }
    for (const b of p.not || []) cut(b.circle ? (x, y) => Math.hypot(x - b.circle[0], y - b.circle[1]) - b.circle[2] - gap : (x, y) => boxed(x, y, b.x, b.y, b.x + b.w, b.y + b.h, b.r ?? 12 * u) - gap);
    return sides.reduce((shape, side) => corner(shape, side, r));
  }
  // Walk the edge of a shape, clockwise on screen: marching squares that only visits the squares the edge runs through.
  const TURN = { 1: { 3: 2 }, 2: { 2: 1 }, 3: { 3: 1 }, 4: { 1: 0 }, 5: { 3: 0, 1: 2 }, 6: { 2: 0 }, 7: { 3: 0 }, 8: { 0: 3 }, 9: { 0: 2 }, 10: { 2: 3, 0: 1 }, 11: { 0: 1 }, 12: { 1: 3 }, 13: { 1: 2 }, 14: { 2: 3 } };
  function walk(fn, [sx, sy], step) {
    const seen = new Map(), v = (i, j) => { const k = j * 16384 + i; let d = seen.get(k); if (d === undefined) seen.set(k, d = fn(i * step, j * step)); return d; };
    let i = Math.round(sx / step), j = Math.round(sy / step);
    // A seed on a neighbour's side of a seam: the nearest ground that is this piece's.
    for (let ring = 1; v(i, j) >= 0; ring++) {
      if (ring > 90) return null;
      const n = 6 + ring * 2, spot = Array.from({ length: n }, (_, q) => [Math.round((sx + Math.cos(q / n * 6.2832) * ring * 5) / step), Math.round((sy + Math.sin(q / n * 6.2832) * ring * 5) / step)]).find(([a, b]) => a > 0 && b > 0 && v(a, b) < 0);
      if (spot) [i, j] = spot;
    }
    while (v(i - 1, j) < 0) i--;
    // Up the left side: out of the square below this edge, into the one above it.
    let ci = i - 1, cj = j - 1, from = 2;
    const points = [], start = ci + ',' + cj + ',' + from;
    const cross = side => {
      const [a, b, x0, y0, x1, y1] = side === 0 ? [v(ci, cj), v(ci + 1, cj), ci, cj, ci + 1, cj] : side === 1 ? [v(ci + 1, cj), v(ci + 1, cj + 1), ci + 1, cj, ci + 1, cj + 1]
        : side === 2 ? [v(ci, cj + 1), v(ci + 1, cj + 1), ci, cj + 1, ci + 1, cj + 1] : [v(ci, cj), v(ci, cj + 1), ci, cj, ci, cj + 1], t = a / (a - b);
      return [(x0 + (x1 - x0) * t) * step, (y0 + (y1 - y0) * t) * step];
    };
    for (let n = 0; n < 20000; n++) {
      const q = (v(ci, cj) < 0 ? 8 : 0) | (v(ci + 1, cj) < 0 ? 4 : 0) | (v(ci + 1, cj + 1) < 0 ? 2 : 0) | (v(ci, cj + 1) < 0 ? 1 : 0), to = TURN[q]?.[from];
      if (to === undefined) return null;
      points.push(cross(to));
      if (to === 0) cj--; else if (to === 1) ci++; else if (to === 2) cj++; else ci--;
      from = (to + 2) % 4;
      if (ci + ',' + cj + ',' + from === start) return points;
    }
    return null;
  }
  // Drop the points a straight line passes through.
  function thin(p, slack) {
    const n = p.length, keep = new Uint8Array(n), stack = [[0, n >> 1], [n >> 1, n]];
    keep[0] = keep[n >> 1] = 1;
    while (stack.length) {
      const [a, b] = stack.pop(), [ax, ay] = p[a], [bx, by] = p[b % n], dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy) || 1;
      let far = 0, at = -1;
      for (let i = a + 1; i < b; i++) { const d = Math.abs((p[i][0] - ax) * dy - (p[i][1] - ay) * dx) / length; if (d > far) { far = d; at = i; } }
      if (far > slack) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
    return p.filter((_, i) => keep[i]);
  }
  function carve(fn, seed, u, moving) {
    let points = walk(fn, seed, moving ? Math.max(3, 5 * u) : Math.max(1.5, 2 * u));
    if (!points || points.length < 8) return null;
    const slope = (x, y) => [(fn(x + .4, y) - fn(x - .4, y)) / .8, (fn(x, y + .4) - fn(x, y - .4)) / .8];
    if (!moving) points = points.map(([x, y]) => { for (let k = 0; k < 2; k++) { const [a, b] = slope(x, y), n = a * a + b * b || 1, d = fn(x, y); x -= d * a / n; y -= d * b / n; } return [x, y]; });
    return thin(points, moving ? .3 : .06).map(([x, y]) => { const [a, b] = slope(x, y), n = Math.hypot(a, b) || 1, ny = b / n; return { x, y, nx: a / n, ny: Math.abs(ny) < .004 ? 0 : ny }; });
  }
  // A piece cut out along that edge: the box it is in, and its face and wall measured from the box's corner.
  function cutOut(piece, fn, f, moving) {
    const edge = carve(fn, piece.at, f.u, moving), depth = piece.depth ?? f.lip;
    if (!edge) return null;
    const xs = edge.map(p => p.x), ys = edge.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys), face = edge.map(p => ({ ...p, x: p.x - x, y: p.y - y }));
    return { edge, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y + depth, depth, face, body: pushed(face, depth) };
  }
  // Points all along an edge, close enough together that no goal fits between two.
  const along = (edge, step) => edge.flatMap((p, i) => { const q = edge[(i + 1) % edge.length], n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / step); return Array.from({ length: n }, (_, k) => [p.x + (q.x - p.x) * k / n, p.y + (q.y - p.y) * k / n]); });

  // ---- The boards. A board has a `name`, `shown()` (is the page on it), `ice` (where its rink goes: centre, left or
  // right) and `pieces(frame)`: its pieces by name, each a `host` and what solid() needs. `variant()` names the set of pieces,
  // when a board has more than one, and `all` is every host it may use. `lists` hold the cards on its shelf. A board that isn't
  // cut around the rink finds the rink's place itself, with `place(page)`.
  // Each piece is cut twice. `usual` is the board as it is with room for the goals of every size there is, and that is what
  // its words are laid out on. `cuts` is what you see, cut around the rink on show. ----
  const activity = root.classList.contains('discord-activity');
  const boards = [];
  let board = null, page = null, ready = false;
  const add = made => { boards.push(Object.assign(made, { frame: null, made: {}, cuts: {}, solids: {}, usual: null, words: null, trip: null, stale: true, key: '' })); for (const list of made.lists ?? []) listed.observe(list); watch(made); if (ready) settle(); return made; };
  const shown = () => boards.find(b => b.shown()) ?? null;
  // Sizes for the stylesheets. They have rules of their own because the game watches the root's style attribute for theme
  // changes, and redraws the whole rink for each one. The rink's go only to what is drawn around it, so a moving rink
  // doesn't restyle the whole page.
  const sheet = new CSSStyleSheet(), rule = on => sheet.cssRules[sheet.insertRule(on + ' {}')];
  const pageSizes = rule(':root'), rinkSizes = rule('.arena-layout, .home-glow, .lobby-end, .home-pack, .on-ice');
  document.adoptedStyleSheets.push(sheet);
  const px = v => v.toFixed(2) + 'px';
  const set = (el, vars) => { for (const [key, v] of Object.entries(vars)) el.style.setProperty('--' + key, typeof v === 'number' ? px(v) : v); };
  // What a layout needs to know about the page. Asking makes the browser work everything out again, so the frames of a
  // moving rink reuse the last answers: nothing here depends on the rink.
  function readPage() {
    const header = document.querySelector('.site-header'), safe = getComputedStyle(root), side = name => parseFloat(safe.getPropertyValue('--safe-' + name)) || 0;
    page = { bar: wide.matches && !activity ? 0 : header.offsetTop + header.offsetHeight, nav: upright.matches ? header.querySelector('.site-nav').offsetHeight : 0,
      safe: { side: Math.max(side('left'), side('right')), foot: side('bottom') }, top: document.querySelector('.ball-page').offsetTop,
      brand: header.querySelector('.site-brand').getBoundingClientRect().right,
      // Turning a phone can stretch innerHeight until the new layout is in, but never the root's own size.
      vw: root.clientWidth, vh: root.clientHeight };
    // The header's keys span the straight top of Home's rink on every page, so they never move.
    if (wide.matches && !activity) {
      const { margin, head, nav } = windowFrame(page);
      set(pageSizes, { 'home-margin': margin, 'home-head': head, 'nav-y': nav.y, 'nav-h': nav.h, 'nav-w': nav.w, 'nav-wall': nav.wall });
    }
  }
  const iceOf = b => typeof b.ice === 'function' ? b.ice() : b.ice;
  const place = (b, rinks) => {
    if (b.place) return b.place(page);
    const at = iceOf(b);
    return at === 'centre' ? upright.matches ? tall(page, b.tall, rinks) : centre(page, rinks) : (upright.matches ? tallHalf : half)(page, at === 'right' ? 1 : 0, rinks);
  };
  // A board for these rinks: its frame, its pieces, and for each piece how far out of it a point is.
  function drawn(b, rinks) {
    const frame = place(b, rinks), made = b.pieces(frame);
    return { frame, made, solids: Object.fromEntries(Object.entries(made).map(([name, piece]) => [name, solid(piece, frame)])) };
  }
  const visible = b => !b.visible || b.visible();
  const swatch = document.createElement('canvas').getContext('2d'), hexes = new Map();
  const hex = color => { if (!hexes.has(color)) { swatch.fillStyle = '#363e51'; swatch.fillStyle = color; hexes.set(color, swatch.fillStyle); } return hexes.get(color); };
  const bright = color => { const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)); return (r * 3 + g * 6 + b) / 2550 > .36; };
  const inkOf = (style, key) => hex(style.getPropertyValue(key).trim());
  function cutUsual(b) {
    const { frame, made, solids, cuts } = b.usual = { ...drawn(b, b.place ? [] : SIZES), cuts: {} }, used = new Set(Object.values(made).map(piece => piece.host));
    for (const host of b.all ?? []) if (!used.has(host)) host.setAttribute('data-uncut', '');
    for (const [name, piece] of Object.entries(made)) {
      const cut = cutOut(piece, solids[name], frame);
      if (cut) cuts[name] = { ...cut, along: along(cut.edge, 12 * frame.u) };
    }
  }
  // Cut it around the rink on show. Most pieces are nowhere near what is different about that.
  function cutAround(b, moving) {
    Object.assign(b, drawn(b, [ice]), { cuts: {} });
    for (const [name, piece] of Object.entries(b.made)) {
      const usual = b.usual.cuts[name], fn = b.solids[name], cut = usual?.along.every(([x, y]) => Math.abs(fn(x, y)) < .5) ? usual : cutOut(piece, fn, b.frame, moving);
      piece.host.toggleAttribute('data-uncut', !cut);
      if (cut) b.cuts[name] = cut;
    }
  }
  // `moving` is a frame of the rink changing shape: sketched by itself, then painted properly once it lands. `calmly` is a
  // change to what the pieces say, or `same` one to the rink alone. Both leave a board that is flying alone.
  function layout({ moving = false, calmly = false, same = false } = {}) {
    const b = board;
    if (!moving || !page) readPage();
    if (!b) return;
    if (!visible(b)) { b.stale = true; return; }
    const calm = calmly || same || moving;
    if (!calm) land(b);
    const key = JSON.stringify([page, iceOf(b), upright.matches, b.variant?.()]), anew = b.key !== key || !calm, cutting = anew || recut || moving;
    b.stale = recut = false;
    if (anew) { b.key = key; b.words = null; cutUsual(b); }
    if (cutting) cutAround(b, moving);
    const { frame: f, made } = b, { u } = f, cuts = Object.entries(b.cuts);
    if (cutting && (!moving || f.foot)) set(pageSizes, { u, 'board-h': f.foot ? f.foot - page.top : 0, 'close-x': f.close.x, 'close-y': f.close.y, 'close-w': f.close.w, 'close-h': f.close.h });
    // Read every colour, then write: each switch between the two makes the browser work the styles out again.
    if (!moving) for (const [name] of cuts) { const { host } = made[name], style = getComputedStyle(host); Object.assign(lookOf(host), { face: inkOf(style, '--piece'), ink: inkOf(style, '--piece-ink') }); }
    if (cutting) { for (const [name, cut] of cuts) sit(made[name].host, cut); b.placed?.(b, moving); }
    // Drawing makes the browser work out any styles changed since the last time, for each canvas in turn. So change the
    // whole page first, canvas sizes included, and draw at the end.
    const paints = cuts.map(([name, cut]) => dress(b, name, made[name], cut, f, moving));
    paints.push(...seat(b, moving, same));
    if (cutting) fitRink(f, moving);
    b.after?.(f, moving);
    if (!moving) for (const list of b.lists ?? []) printCards(list);
    finish(paints);
  }
  function finish(paints) {
    for (const { canvas, w, h } of paints.filter(Boolean)) { canvas.width = Math.ceil(w); canvas.height = Math.ceil(h); }
    for (const each of paints) each?.draw();
  }
  const sharpness = () => Math.min(2, Math.max(1, devicePixelRatio || 1));
  const looks = new WeakMap(), lookOf = el => { if (!looks.has(el)) looks.set(el, {}); return looks.get(el); };
  function sit(host, cut) {
    const look = lookOf(host);
    if (look.cut === cut) return;
    look.cut = cut;
    set(host, { x: cut.x, y: cut.y, w: cut.w, h: cut.h, depth: cut.depth, outline: `path("${trace(cut.body)}")` });
  }
  // A canvas for the face and an outline for the focus ring, first inside the key so its words sit on top.
  function faceOf(host) {
    let canvas = host.querySelector(':scope > .cut-face');
    if (!canvas) {
      canvas = Object.assign(document.createElement('canvas'), { className: 'cut-face' });
      canvas.setAttribute('aria-hidden', 'true');
      const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      ring.setAttribute('class', 'cut-ring'); ring.setAttribute('aria-hidden', 'true');
      ring.append(document.createElementNS(ring.namespaceURI, 'path'));
      host.prepend(canvas, ring);
    }
    return canvas;
  }
  function drawEmblem(g, { icon, ink, x, y, size, turn = 0 }, lift = 0) {
    g.save();
    g.translate(x + size / 2, y + size / 2); g.rotate((turn - 7 * lift) * Math.PI / 180); g.scale(size / 24 * (1 + .07 * lift), size / 24 * (1 + .07 * lift)); g.translate(-12, -12);
    g.globalAlpha = .26; g.fillStyle = g.strokeStyle = ink; g.lineCap = g.lineJoin = 'round';
    for (const el of document.getElementById('icon-' + icon).querySelectorAll('path')) {
      const path = new Path2D(el.getAttribute('d'));
      if (el.getAttribute('stroke')) { g.lineWidth = Number(el.getAttribute('stroke-width')); g.stroke(path); }
      else if (!el.getAttribute('fill')) g.fill(path, 'evenodd');
    }
    g.restore();
  }
  // Paint one piece into its element. piece: { art: [icon, x, y, size, turn] in design pixels, x from the right edge when
  // negative and y from the bottom, or a function of the cut that works them out: the usual one, so an emblem stays put like
  // the words; flip; flash; round; still: true for one that is not itself a key }
  const NIGHT_DOTS = { dark: '#0000002e', bright: '#ffffff12' }, dotsOn = color => bright(color) ? DOTS : NIGHT_DOTS;
  function dress(b, name, piece, cut, f, moving) {
    const { host } = piece, { u } = f, canvas = faceOf(host), { face: color, ink } = lookOf(host), edge = cut.line ??= trace(cut.face), life = alive(host), room = b.usual.cuts[name] ?? cut;
    const from = (v, all) => v < 0 ? all / u + v : v, laid = piece.art, art = typeof laid === 'function' ? laid(room) : laid && [laid[0], from(laid[1], room.w), from(laid[2], room.h), laid[3], laid[4]];
    if (art) { art[1] += (room.x - cut.x) / u; art[2] += (room.y - cut.y) / u; }
    const key = [edge, color, ink, art].join('|');
    canvas.nextElementSibling.firstChild.setAttribute('d', edge);
    if (canvas.width && canvas.dataset.cut === key && !life) return;
    canvas.dataset.cut = key;
    const [icon, ax, ay, size, turn] = art ?? [], lit = bright(color);
    const emblem = icon && { icon, ink, size: size * u, turn, x: ax * u, y: ay * u };
    const dots = { ...dotsOn(color), flip: piece.flip, flash: piece.flash ?? (lit ? '#ffffff80' : '#ffffff3d') };
    const scale = moving ? 1 : sharpness();
    return { canvas, w: cut.w * scale, h: cut.h * scale, draw() {
      const again = (moving ? sketch : paint)(canvas, cut, { color, u, life, round: (piece.round ?? 7.5) * u, dots, emblem: emblem && ((g, lift) => drawEmblem(g, emblem, lift)) });
      if (!piece.still) stir(host, b, name, again ?? (() => {}));
    } };
  }

  // ---- What stands on a piece, in its `.words`: a box that leans by its --slope, across the face between two heights
  // (`words`: two parts of the face where it is measured, down its middle), or in the `middle` of it. `.words.stack` is a
  // column instead, for panels that are wider in some places than others. Each thing in it is as wide as the face is beside
  // it. They stand from the top down, or up from the bottom from the first `.low` one on. The last one before those can be a
  // `.grow`, a list as tall as the room that is left, --ih, which scrolls. It has to show two of its rows, or all of them if
  // it is `.whole`. A `.fill` one takes all of that room, whatever is in it. A `.firm` row can't get narrower than what is in
  // it, so it goes a little lower if it has more room there, and where even that is too narrow it does without its `.spare`
  // words. On upright screens a `.spread` one, with something at either end, does so for as much room as it can get.
  // Without room for them all, the stack is marked `data-tight`, which swaps `.roomy` things for `.compact` ones. If that
  // isn't enough it says `more`, and swaps `.extra` ones for `.least` ones, and then `most` as well. A box too short for the
  // lines in it is marked `data-tight` too, so its styles can put them side by side.
  // Words marked `.fit` shrink until they are no wider than their --most, after dropping any `.spare` ones. Ones in two
  // `.line`s go on two when one would have to be a lot smaller. Under an edge they lean into, they also have a --lid: the
  // room from their foot up to it where they start, which gets less by --fall for every pixel along them. Ones that would get
  // too small to read do without an `.optional` one and their icon, and then end in "…". A list's rows can be one `.fit`
  // together, all as big as lets the longest in.
  // A `.cut-key` is a small key shaped by its own box, whose long edges rise by --slope. Big ones set their own --key-wall
  // and --key-round.
  // All of it is laid out on the piece as it usually is (its `room`), so another rink leaves it where it was. Only when the
  // rink on show runs into something is that piece's laid out again, on what the two have in common. ----
  const hostsOf = b => [...new Set(Object.values(b.made).map(piece => piece.host).concat(b.also?.() ?? []))].filter(el => el?.isConnected);
  const inside = (b, what) => hostsOf(b).flatMap(el => [...el.querySelectorAll(what)].concat(el.matches(what) ? el : []));
  // The widest stretch of an outline that is clear all the way from one height to another. With a `slope` both heights are lines
  // that rise by it, measured at `about`.
  function span(face, from, to, slope = 0, about = 0) {
    let left = -Infinity, right = Infinity;
    const steps = Math.max(2, Math.ceil((to - from) / 7)), level = slope ? face.map(p => ({ x: p.x, y: p.y - slope * (p.x - about) })) : face;
    for (let n = 0; n <= steps; n++) {
      const y = from + (to - from) * n / steps, xs = [];
      for (let i = 0; i < level.length; i++) { const a = level[i], b = level[(i + 1) % level.length]; if (a.y <= y !== b.y <= y) xs.push(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x)); }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      let at = 0;
      for (let i = 2; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > xs[at + 1] - xs[at]) at = i;
      left = Math.max(left, xs[at]); right = Math.min(right, xs[at + 1]);
    }
    return right > left && right < Infinity ? { x: left, w: right - left } : { x: 0, w: 0 };
  }
  // Where an outline crosses a line straight down through it.
  const down = (face, x) => face.flatMap((a, i) => { const b = face[(i + 1) % face.length]; return a.x <= x !== b.x <= x ? [a.y + (x - a.x) / (b.x - a.x) * (b.y - a.y)] : []; });
  const slopeOf = el => parseFloat(getComputedStyle(el).getPropertyValue('--slope')) || 0;
  // Each thing's own height, before its lean adds to it: first at a guess of its width, then at the one it got.
  function measureStacks(stacks, u, guess) {
    const fills = el => el.classList.contains('fill'), firm = el => el.classList.contains('firm');
    const least = el => { const { length, 0: first, 1: second } = (el.querySelector(':scope > .fit') ?? el).children; return length > 2 && !el.classList.contains('whole') ? second.offsetTop + second.offsetHeight - first.offsetTop : el.offsetHeight; };
    for (const { el: box, room } of stacks) for (const el of box.children) if (!fills(el)) set(el, { ...((guess || firm(el)) && { iw: firm(el) ? 0 : Math.max(0, room.w * .58 - 44 * u) }), ir: 0, ih: 'auto' });
    for (const stack of stacks) stack.items = [...stack.el.children].filter(el => fills(el) ? !el.hidden : el.offsetHeight).map(el => ({ el, tall: fills(el) ? Infinity : el.offsetHeight, wide: parseFloat(el.style.getPropertyValue('--iw')), slope: slopeOf(el), fill: fills(el), need: firm(el) ? el.offsetWidth : 0, spread: el.classList.contains('spread'), ...(el.classList.contains('grow') && { grow: true, least: least(el) }) }));
  }
  // Find everything in a column its place. True when there was room.
  function stand({ items, room: cut }, { u, k }) {
    const pad = 22 * u, slim = w => Math.min(pad, .087 * w), gap = 12 * u, enough = k ? .74 : .58, faces = new Map(), first = items.findIndex(({ el }) => el.classList.contains('low')), split = first < 0 ? items.length : first;
    // The face leaned back by a slope, so whatever rises by that much is level on it.
    const level = slope => { if (!faces.has(slope)) faces.set(slope, cut.face.map(p => ({ x: p.x, y: p.y - slope * p.x }))); return faces.get(slope); };
    // `y` is where the top edge would meet the panel's left side.
    const put = (item, y, { x, w }) => { const side = Math.min(slim(w), Math.max(0, w - item.need) / 2); Object.assign(item, { x: x + side, w: Math.max(0, w - 2 * side), top: y, foot: y + item.tall }); };
    const widest = Math.max(...cut.face.map(p => p.x)) - Math.min(...cut.face.map(p => p.x));
    let last = null, floor = Infinity, below = null, fits = true;
    for (const item of items.slice(split).reverse()) {
      const face = level(item.slope);
      if (floor === Infinity) floor = Math.max(...face.map(p => p.y)) - pad;
      // The panel's foot rises beside the ice. Stand on the first line that is most of its width.
      let room = span(face, floor - item.tall, floor);
      for (let turn = 0; turn < 60 && room.w < widest * .58; turn++) { floor -= 3 * u; room = span(face, floor - item.tall, floor); }
      put(item, floor - item.tall, room);
      floor -= item.tall + gap;
      below = item;
    }
    // What is left under a line at `y`, over the first of those or the panel's foot. A `.fill` list runs on under the foot.
    const left = (item, y) => Math.min(...[0, widest].map(x => (below ? below.top + below.slope * x - gap : cut.h - cut.depth - (item.fill ? 0 : pad)) - y - item.slope * x));
    for (const item of items.slice(0, split)) {
      const face = level(item.slope), top = Math.min(...face.map(p => p.y)), step = 3 * u;
      // Under the one before it, which may lean another way, and where the panel is wide enough to be worth starting:
      // some begin as a strip beside the ice, most of all on upright screens.
      let y = last ? Math.max(last.foot + last.slope * last.x - item.slope * last.x, last.foot + last.slope * (last.x + last.w) - item.slope * (last.x + last.w)) + gap : top + pad;
      let room;
      if (item.grow) {
        // A list is as wide as the narrowest part of the panel beside it, so it may do better a little lower.
        // One that runs on under a slanted foot is as wide as the panel is above its round corners.
        const want = item.fill ? Infinity : item.want ??= item.tall, least = item.fill ? 150 * u : item.least, edge = item.fill ? Math.min(...[16 * u, widest - 16 * u].map(x => Math.max(...down(face, x)))) - 14 * u : Infinity;
        const spotAt = at => { const tall = Math.max(0, Math.min(want, left(item, at))); return { at, tall, room: span(face, at, Math.max(at, Math.min(at + tall, edge))) }; };
        let best = spotAt(y);
        if (best.tall < least) fits = false;
        const worth = spot => spot.room.w - .5 * (spot.at - y);
        for (let at = y + step; at < y + 100 * u; at += step) { const spot = spotAt(at); if (spot.tall < least) break; if (worth(spot) > worth(best)) best = spot; }
        ({ at: y, tall: item.tall, room } = best);
      } else {
        const roomAt = at => span(face, at, at + item.tall);
        room = roomAt(y);
        for (let turn = 0; turn < 90 && room.w < widest * enough; turn++) room = roomAt(y += step);
        const holds = ({ w }) => w - 2 * slim(w) >= item.need;
        for (let at = y + step, end = y + 100 * u; !holds(room) && at < end; at += step) { const lower = roomAt(at); if (lower.w > room.w) { y = at; room = lower; } }
        if (k && item.spread) for (let at = y + step, end = y + 40 * u; at < end && left(item, at) + gap >= item.tall; at += step) { const lower = roomAt(at); if (lower.w - room.w > at - y) { y = at; room = lower; } }
        if (room.w < item.need) fits = false;
      }
      put(item, y, room);
      last = item;
    }
    // What a list that runs on is headed by starts where its rows do.
    if (last?.fill) for (const item of items.slice(0, split)) { const in_ = Math.min(last.x - item.x, item.w - item.need); if (in_ > 0) { item.x += in_; item.w = Math.max(0, item.w - in_); } }
    if (!last) return !below || below.top > 0;
    if (!below) return fits && last.foot + last.slope * last.x < cut.h - cut.depth - pad / 2;
    const start = Math.min(last.x, below.x), end = Math.max(last.x + last.w, below.x + below.w);
    return fits && [start, end].every(x => last.foot + last.slope * x <= below.top + below.slope * x + 1);
  }
  // The face of a box leaned back by its words' slope, about its middle.
  const levelled = ({ slope, room: { face, w } }) => face.map(p => ({ x: p.x, y: p.y - slope * (p.x - w / 2) }));
  // A box that isn't a column. One that is shallower than its words, or meant to be in the `middle`, is cut to them instead
  // (`own`: the words, how tall what has to fit is, how much of that hangs under the last line, and the `least` they can be
  // read at): at the biggest `size` that fits across the middle of the face, as near to halfway down as its lean allows. Ones
  // meant to be there would rather be smaller.
  function lie(item) {
    const { own, at = [.2, .8], room: { w } } = item, middle = item.about = w / 2, level = levelled(item), ends = down(level, middle);
    const top = Math.min(...ends), tall = item.tall = Math.max(...ends) - top;
    let [from, to] = at.map(part => top + part * tall), room = span(level, from, to);
    // `even`: in the middle of the piece where the words are, though a side that leans takes some of the room.
    if (item.even) { const y = (from + to) / 2, there = span(level, y, y), mid = there.x + there.w / 2, half = Math.min(mid - room.x, room.x + room.w - mid); room = { x: mid - half, w: 2 * half }; }
    if (own) {
      const side = level.map(({ x, y }) => ({ x: y, y: x })), half = top + tall / 2, there = span(level, half, half), mid = there.x + there.w / 2;
      for (let size = Math.min(1, ...own.words.map(({ wide, beside }) => (.94 * w - beside) / wide)), done = false; !done; size -= .02) {
        const wide = Math.max(...own.words.map(word => word.wide * size + word.beside)), clear = span(side, mid - wide / 2, mid + wide / 2), line = own.line * size, deep = line - own.hang * size, best = half - deep / 2;
        const spare = clear.w - line, y = spare < 0 ? clear.x + spare / 2 : Math.max(clear.x, Math.min(best, clear.x + spare));
        done = spare >= 0 && !(item.middle && Math.abs(y - best) > .07 * tall) || size - .02 < own.least;
        if (done) { own.size = size; from = y; to = y + deep; room = { x: mid - wide / 2, w: wide }; }
      }
    }
    Object.assign(item, { x: room.x, w: room.w, top: from, foot: to });
  }
  // Put it there, on the piece as it is cut now. While the rink moves, things in a column only shift.
  const find = (item, f) => item.items ? stand(item, f) : lie(item);
  function put(b, item, moving) {
    const { room, items } = item, cut = b.cuts[item.name], dx = room.x - cut.x, dy = room.y - cut.y;
    if (!items) set(item.el, { wx: item.x + dx, ww: item.w, wy: item.top + item.slope * (item.x + item.w / 2 - item.about) + dy, wh: item.foot - item.top });
    else for (const { el, x, w, top, tall, slope, grow } of items) set(el, { ix: x + dx, iy: top + slope * (x + w) + dy, ...(!moving && { iw: w, ir: -slope * w }), ...(grow && { ih: tall }) });
  }
  // Does the rink on show run into this, where it is now?
  function bumped(b, item) {
    if (b.cuts[item.name] === b.usual.cuts[item.name]) return false;
    const { u } = b.frame, now = b.solids[item.name], was = b.usual.solids[item.name], { x: ox, y: oy } = item.room;
    const hit = (x, y) => { const d = now(x, y); return d > -8 * u && d > was(x, y) + .5; };
    return (item.items ?? [item]).some(({ x, w, top, foot, slope, about = 0 }) => {
      const rows = Math.max(1, Math.ceil((foot - top) / (14 * u))), at = (px, y) => hit(ox + px, oy + y + slope * (px - about));
      for (let n = 0; n <= rows; n++) for (const part of n % rows ? [0, 1] : [0, .25, .5, .75, 1]) if (at(x + w * part, top + (foot - top) * n / rows)) return true;
      return false;
    });
  }
  // What a piece usually has in common with the way it is cut now.
  const shared = (b, name, moving) => cutOut(b.made[name], (x, y) => Math.max(b.solids[name](x, y), b.usual.solids[name](x, y)), b.frame, moving);
  // The rink has another shape, and the words are as they were. True when some in boxes had to move, or can go back. A board
  // that places its own names has just given each the room it has now.
  function follow(b, moving) {
    let moved = false;
    if (b.placed) shrink(b.words);
    for (const item of b.items) {
      if (!b.cuts[item.name]) continue;
      const usual = b.usual.cuts[item.name] ?? item.room;
      if (item.room !== usual) { item.room = usual; find(item, b.frame); moved = true; }
      if (bumped(b, item)) { item.room = shared(b, item.name, moving) ?? usual; find(item, b.frame); moved = true; }
      put(b, item, moving);
    }
    if (moved) shrink(b.words);
    return moved;
  }
  const linesIn = el => [...el.children].filter(line => line.offsetHeight);
  const heightOf = lines => Math.max(...lines.map(line => line.offsetTop + line.offsetHeight)) - Math.min(...lines.map(line => line.offsetTop));
  const mostOf = el => parseFloat(getComputedStyle(el).getPropertyValue('--most'));
  // A word on a key stands in a row with the ones on the keys beside it, and the names under a poster's ubus are in one too.
  // A column's keys are each as wide as their panel is there.
  const wordOf = el => { const key = el.closest('.cut-key') ?? el.closest('.poster-ubu > .block')?.parentElement; return { el, row: key && !key.closest('.stack') ? key.parentElement : null }; };
  // Every word at its full size, and how wide that is.
  const whole = words => { for (const { el } of words) { el.style.setProperty('--fit', '1'); el.removeAttribute('data-tight'); el.removeAttribute('data-cut'); } };
  function widths(words) {
    for (const word of words) { word.wide = word.el.offsetWidth; word.most = mostOf(word.el); word.size = parseFloat(getComputedStyle(word.el).fontSize); word.least = Math.min(.8, 11 / word.size); }
    const shorter = words.filter(({ el }) => el.querySelector('.spare, .line'));
    for (const { el } of shorter) el.setAttribute('data-tight', '');
    for (const word of shorter) { word.short = word.el.offsetWidth; word.lines = !!word.el.querySelector('.line'); }
  }
  function shrink(words) {
    for (const word of words) {
      const { el, wide: full, short, own, lines } = word, given = name => parseFloat(el.style.getPropertyValue(name)), most = word.room = given('--most') || word.most, lid = given('--lid');
      word.tight = short !== undefined && (lines ? short < full && .8 * full : full) > most;
      const wide = word.tight ? short : full;
      word.fit = full ? Math.min(own?.size ?? 1, most / wide, lid ? lid / (wide * given('--fall') + .95 * word.size) : 1) : 1;
    }
    // Keys in a row are all lettered at one size, the one that fits every one of them.
    for (const word of words) if (word.row) word.even = Math.min(...words.filter(({ row, size, fit }) => row === word.row && size === word.size && fit).map(({ fit, least }) => Math.max(fit, least)));
    for (const { el, room: most, tight, least, ...word } of words) {
      const fit = Math.min(word.fit, word.even ?? 1);
      el.toggleAttribute('data-tight', tight);
      el.toggleAttribute('data-cut', fit < least);
      el.style.setProperty('--fit', Math.max(fit, least).toFixed(3));
      if (fit < least) el.style.setProperty('--cut', Math.max(0, most) + 'px');
    }
  }
  // `same`: nothing says anything new since the last time.
  function seat(b, moving, same) {
    if (b.words && (moving || same) && !follow(b, moving) || moving) return [];
    const words = b.words = inside(b, '.fit').map(wordOf), items = b.items = [];
    for (const [name, cut] of Object.entries(b.cuts)) {
      const { host, words: at, even, middle } = b.usual.made[name], el = host.querySelector(':scope > .words'), room = b.usual.cuts[name] ?? cut;
      if (el) items.push(el.classList.contains('stack') ? { name, el, room, items: [] } : { name, el, room, at, even, middle, slope: slopeOf(el) });
      // Pieces whose names are numbered are a row.
      if (/\d$/.test(name)) for (const word of words) if (host.contains(word.el)) word.row = name.replace(/\d+$/, '');
    }
    fill(b, items, words);
    const hit = items.filter(item => bumped(b, item));
    for (const item of hit) item.room = shared(b, item.name) ?? item.room;
    if (hit.length) { fill(b, hit, words.filter(({ el }) => hit.some(item => item.el.contains(el)))); shrink(words); }
    return keysIn(inside(b, '.cut-key'), b.frame.u);
  }
  // Lay these out with their words. Change them all, then measure them all: every switch between the two makes the browser lay
  // the page out again.
  function fill(b, items, words) {
    const f = b.frame, { u } = f, stacks = items.filter(item => item.items), boxes = items.filter(item => !item.items);
    for (const { el } of items) for (const each of [el, ...el.querySelectorAll(':scope > .firm')]) each.removeAttribute('data-tight');
    for (const each of [...boxes, ...words]) each.own = undefined;
    // What a list scrolls under is the face, not its rounded edge.
    for (const { el, name } of stacks) if (el.querySelector(':scope > .fill')) el.style.setProperty('--edge', `path("${trace(b.cuts[name].face.map(p => ({ x: p.x - 4 * u * p.nx, y: p.y - 4 * u * p.ny })))}")`);
    const columns = words.filter(({ el }) => stacks.some(stack => stack.el.contains(el))), rest = words.filter(word => !columns.includes(word));
    const placeAll = list => { for (const item of list) { find(item, f); put(b, item); } };
    const cutTo = item => {
      // Lines that can all shrink have to fit there together. With anything else among them, it is the tallest word that does.
      const inIt = rest.filter(({ el, wide }) => wide && item.el.contains(el)), lines = linesIn(item.el), tall = heightOf(lines), line = lines.every(el => el.matches('.fit')) ? tall : Math.max(0, ...inIt.map(({ el }) => el.offsetHeight));
      // The tail of a `y` comes out under its line, so there has to be some of the piece left there.
      const last = inIt.find(({ el }) => el === lines.at(-1)), text = last?.el.textContent ?? '', tail = text.search(/[gjpqy]/), hang = tail < 0 ? 0 : .24 * last.size;
      const under = hang && Math.max(...down(levelled(item), item.x + last.el.offsetLeft + last.wide * (tail + .5) / text.length)) - item.top - last.el.offsetTop - last.el.offsetHeight;
      if (!inIt.length || !item.middle && line <= item.el.offsetHeight + 1 && hang <= under) return;
      // Words side by side need the room of all of them.
      const across = inIt.length > 1 && lines.every(({ offsetTop: y }) => y < lines[0].offsetTop + lines[0].offsetHeight), wide = inIt.reduce((sum, word) => sum + word.wide, 0);
      const ends = lines.map(({ offsetLeft: x, offsetWidth: w }) => [x, x + w]).flat(), beside = word => Math.max(0, item.el.offsetWidth - word.most) || 24 * u;
      item.own = { words: across ? [{ wide, beside: Math.max(...ends) - Math.min(...ends) - wide + 24 * u }] : inIt.map(word => ({ wide: word.wide, beside: beside(word) })), line: line + hang + 8 * u, hang, least: Math.max(...inIt.map(({ least }) => least)) };
      for (const word of inIt) word.own = item.own;
    };
    const settleBoxes = (list, theirs) => {
      placeAll(list);
      widths(theirs);
      list.forEach(cutTo);
      if (list.some(item => item.own)) { placeAll(list); for (const word of theirs) word.most = mostOf(word.el); }
      shrink(theirs);
    };
    whole(words);
    placeAll(boxes);
    // Lines that are too tall for their box go side by side, along with the ones in the rest of its row, unless that is what
    // makes them too small to read.
    const rowOf = ({ name }) => /\d$/.test(name) ? name.replace(/\d+$/, '') : name, tight = new Set(boxes.filter(({ el, tall }) => heightOf(linesIn(el)) + 8 * u > tall).map(rowOf));
    const flat = boxes.filter(item => tight.has(rowOf(item)));
    for (const { el } of flat) el.setAttribute('data-tight', '');
    settleBoxes(boxes, rest);
    const back = new Set(flat.filter(({ el }) => el.querySelector('.fit[data-cut]')).map(rowOf)), stacked = flat.filter(item => back.has(rowOf(item)));
    if (stacked.length) {
      const theirs = rest.filter(({ el }) => stacked.some(item => item.el.contains(el)));
      for (const each of [...stacked, ...theirs]) each.own = undefined;
      for (const { el } of stacked) el.removeAttribute('data-tight');
      whole(theirs);
      settleBoxes(stacked, theirs);
    }
    // Stand columns up, then again with their words at the size that goes with the widths they got. Only then can they tell
    // whether there is room for everything. The ones without it come back.
    const settle = (list, guess) => {
      const theirs = columns.filter(({ el }) => list.some(stack => stack.el.contains(el)));
      measureStacks(list, u, guess);
      placeAll(list);
      widths(theirs.filter(({ wide }) => !wide));
      for (const word of theirs) word.most = mostOf(word.el);
      shrink(theirs);
      // A list that ends up narrower than it was measured can be taller too, and a row can be too narrow for its `.spare`
      // words. Measure those again.
      const full = new Set(), bare = ({ el, w, need }) => w < need && !!el.querySelector(':scope > .spare') && !el.hasAttribute('data-tight') && el.toggleAttribute('data-tight');
      for (let turn = 0, late = list; late.length && turn < 3; turn++) {
        measureStacks(late, u);
        for (const stack of late) { full[stand(stack, f) ? 'delete' : 'add'](stack); put(b, stack); }
        late = late.filter(({ items }) => items.filter(item => bare(item) || item.grow && !item.fill && item.w < item.wide - .01).length);
      }
      return [...full];
    };
    let full = settle(stacks, true);
    for (const tight of ['', 'more', 'more most']) {
      if (!full.length) break;
      for (const stack of full) stack.el.setAttribute('data-tight', tight);
      // What a list says can be shorter now.
      const theirs = columns.filter(({ el }) => full.some(stack => stack.el.contains(el)));
      whole(theirs);
      for (const word of theirs) word.wide = 0;
      full = settle(full);
    }
    for (const word of columns) word.most = Math.min(word.most, mostOf(word.el));
    shrink(columns);
  }
  // How deep a key is goes into its padding, so that is settled before any of them is measured.
  function keysIn(els, u, outline) {
    const keys = els.map(el => {
      const style = getComputedStyle(el), read = name => parseFloat(style.getPropertyValue(name)) || 0;
      return { el, slope: read('--slope'), lean: read('--key-lean'), depth: read('--key-wall') || Math.max(3, 7 * u), round: read('--key-round'), color: inkOf(style, '--piece') };
    });
    for (const { el, depth } of keys) set(el, { depth });
    for (const key of keys) Object.assign(key, { w: key.el.offsetWidth, h: key.el.offsetHeight });
    // Read every outline before the first key is cut. Cutting one sets a style, and a read after that lays the page out again.
    const corners = keys.map(key => outline?.(key.el, key.w, key.h - key.depth));
    return keys.map((key, i) => shapeKey(key, u, corners[i]));
  }
  // The same words, small keys and `.cut-slab`s, which are only the face, where there is no board: on a full-screen page
  // (ububall-screens.js) or in the match's bar (ububall-hud.js). For interlocking keys,
  // outline(element, width, faceHeight) can supply the corners in clockwise order.
  function furnish(root, u, outline) {
    const words = [...root.querySelectorAll('.fit')].map(wordOf);
    whole(words); widths(words); shrink(words);
    finish(keysIn([...root.querySelectorAll('.cut-key, .cut-slab')], u, outline));
  }
  // Most small keys on a board share a shape, and a side's are made again whenever it changes, so each shape is painted once.
  const printed = new Map();
  function shapeKey({ el, w, h, slope, lean, depth, round, color }, u, corners) {
    if (!w || !h) return;
    const canvas = faceOf(el), plain = el.classList.contains('plain'), key = [w, h, slope, lean, depth, round, color, u.toFixed(3), plain, corners].join();
    if (canvas.dataset.cut === key) return;
    canvas.dataset.cut = key;
    const rise = Math.abs(slope) * w, top = x => slope < 0 ? rise * (1 - x / w) : rise * x / w, tip = lean * (h - rise - depth);
    const face = shape(corners ?? [[tip, top(0)], [w, top(w)], [w - tip, h - depth - rise + top(w)], [0, h - depth - rise + top(0)]], round || Math.min(10 * Math.max(u, .6), h * .24));
    const cut = { x: 0, y: 0, w, h, depth, face, body: pushed(face, depth) };
    set(el, { outline: `path("${trace(cut.body)}")` });
    canvas.nextElementSibling.firstChild.setAttribute('d', trace(face));
    const scale = sharpness();
    return { canvas, w: w * scale, h: h * scale, draw() {
      if (!printed.has(key)) {
        if (printed.size > 90) printed.clear(); // All three Arcade games fit, so switching back is quick.
        const print = document.createElement('canvas');
        paint(print, cut, { color, u: Math.max(u, .62), round: 5.2 * Math.max(u, .6), dots: plain ? { dark: '#0000', bright: '#0000' } : bright(color) ? DOTS : NIGHT_DOTS });
        printed.set(key, print);
      }
      canvas.getContext('2d').drawImage(printed.get(key), 0, 0);
    } };
  }
  // ---- The cards and rows on a shelf (`.shelf-card`) are moulded too. A list's are all one size, so each colour is painted
  // once, as a picture for its stylesheet: --tile, --tile-team for one on your team, and --tile-on for the one picked. ----
  const listed = new ResizeObserver(entries => { for (const { target } of entries) printCards(target); });
  function printCards(list) {
    const card = list.querySelector('.shelf-card'), w = card?.offsetWidth, h = card?.offsetHeight, u = board?.frame?.u;
    if (!w || !h || !u) return;
    const mix = (a, b, part) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - part) + parseInt(b.slice(i, i + 2), 16) * part).toString(16).padStart(2, '0')).join('');
    const night = '#222630', team = mix(night, inkOf(getComputedStyle(list), '--team-active'), .2), key = [w, h, u.toFixed(3), team, sharpness()].join();
    if (list.dataset.cut === key) return;
    list.dataset.cut = key;
    const size = Math.max(.6, u), depth = 7 * size, face = shape([[0, 0], [w, 0], [w, h - depth], [0, h - depth]], 12 * size), cut = { w, h, depth, face, body: pushed(face, depth) };
    for (const [name, color] of [['tile', night], ['tile-team', team], ['tile-on', '#fff8ea']]) {
      const canvas = document.createElement('canvas');
      paint(canvas, cut, { color, u: size, round: 5 * size, dots: dotsOn(color) });
      list.style.setProperty('--' + name, `url(${canvas.toDataURL()})`);
    }
  }
  // Slanted plates drawn by the stylesheet slant their dots too, so print those leaning back to stay round.
  function printKey(key, u) {
    const w = key.offsetWidth, h = key.offsetHeight, lean = Math.tan(14 * Math.PI / 180);
    if (!w) return;
    const canvas = document.createElement('canvas'), scale = Math.min(2, Math.max(1, devicePixelRatio || 1)), g = canvas.getContext('2d');
    canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
    g.scale(scale, scale); g.transform(1, 0, lean, 1, -lean * h, 0);
    halftone(g, w + lean * h, h, u, DOTS);
    key.style.setProperty('--dots', `url(${canvas.toDataURL()})`);
  }

  // ---- Hover. The piece under the pointer comes alive: a ring of dots runs out from where the pointer came in, and the
  // rest keep moving until it leaves. The lettering lifts in ububall-panels.css. Only that one piece repaints. ----
  const RING_MS = 680, REST_MS = 260, lives = new Map();
  // Previewing a piece can change the rink and recut the whole board, so the one under the pointer stays alive.
  function alive(host) {
    const life = lives.get(host);
    return life?.frame ? { ...life, lift: smooth(life.lift, 0, 1) } : life?.on ? { ...life, held: 1, front: 1e6, time: 0 } : undefined;
  }
  function stir(host, b, name, draw) {
    const old = lives.get(host);
    if (old) { old.draw = draw; return; }
    const life = { draw, frame: 0, on: false, lift: 0, held: 0 };
    lives.set(host, life);
    const step = at => {
      const past = Math.min(50, at - life.last);
      life.last = at; life.time += past / 1000;
      life.lift = clamp(0, life.lift + past / (life.on ? REST_MS / 2 : -REST_MS), 1);
      life.front += life.reach * past / RING_MS;
      if (!life.on && !life.lift) { life.frame = 0; life.draw(); return; }
      life.draw({ ...life, lift: smooth(life.lift, 0, 1) });
      life.frame = requestAnimationFrame(step);
    };
    const wake = (x, y) => {
      const cut = b.cuts[name];
      if (life.on || b.trip || !cut || host.matches(':disabled')) return;
      const { w, h } = cut, edge = 130 * b.frame.u;
      Object.assign(life, { on: true, x, y, held: life.frame ? life.lift : 0, front: -edge / 2, time: life.frame ? life.time : 0,
        reach: edge + Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) });
      if (still.matches) { life.lift = 1; life.draw({ ...life, held: 1, front: 1e6, time: 0 }); return; }
      if (!life.frame) { life.lift = 0; life.last = performance.now(); life.frame = requestAnimationFrame(step); }
    };
    const rest = () => {
      if (!life.on || host.matches(':focus-visible, :has(:focus-visible)')) return;
      life.on = false;
      if (!life.frame) { life.lift = 0; life.draw(); }
    };
    host.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch') return;
      const box = host.getBoundingClientRect();
      wake(event.clientX - box.x, event.clientY - box.y);
    });
    host.addEventListener('pointerleave', rest);
    host.addEventListener('focusin', event => {
      if (event.target.matches(':focus-visible')) wake(0, (b.cuts[name]?.h ?? 0) / 2);
    });
    host.addEventListener('focusout', () => { if (!host.matches(':hover')) requestAnimationFrame(rest); });
  }
  // A page change moves the pieces as pictures, so they hold still for it.
  function calm() {
    for (const life of lives.values()) if (life.on || life.frame) {
      cancelAnimationFrame(life.frame);
      Object.assign(life, { frame: 0, on: false, lift: 0 });
      life.draw();
    }
  }

  // ---- Another rink on show. Take it and recut the board when its shape changes, or on each frame of the change (`moving`).
  // Pieces on the move keep their shape until they are back. ----
  let rough = false, recut = false, zoom = 1;
  function showRink(geometry, moving = false) {
    const next = measured(geometry);
    if (JSON.stringify(next) === JSON.stringify(ice) && (moving || !rough)) return;
    ice = next; recut = true; rough = moving;
    if (board && board === shown() && !flying()) layout({ moving, same: true });
  }
  // The stage is laid out at one size, a Medium rink's, and scaled until the ice on show is as big as its frame says. What
  // stands on the ice goes by the opening (--rink-x, y, w and h, and its top and foot on the stage), so it stays where it is.
  function fitRink({ rink, open = rink, across = rink.w }, moving) {
    const w = across * RINK.frameW / RINK.w, scale = rink.s * ice.frameW / w, part = v => (v * 100).toFixed(2) + '%', slack = 15, reach = open.h / 2 / (w * .6 * scale);
    if (!moving) zoom = scale;
    set(rinkSizes, { 'stage-w': w, 'stage-x': rink.x + rink.w / 2, 'stage-y': rink.y + rink.h / 2, 'rink-scale': scale.toFixed(4), 'rink-u': across / 1150,
      'rink-x': open.x, 'rink-y': open.y, 'rink-w': open.w, 'rink-h': open.h, 'rink-corner': open.corner, 'open-top': part(.5 - reach), 'open-foot': part(.5 + reach),
      'ice-x': rink.x, 'ice-y': rink.y, 'ice-w': rink.w, 'ice-h': rink.h, 'ice-corner': rink.corner,
      'ice-inset': `${part(ice.y - slack / ice.frameH)} ${part(ice.x - slack / ice.frameW)}`,
      'ice-round': `${part((ice.corner + slack) / (ice.w + 2 * slack))} / ${part((ice.corner + slack) / (ice.h + 2 * slack))}` });
    surface.style.clipPath = rink.half === undefined ? '' : crop(rink, 1, w);
  }
  // Half a rink stops short of its centre line, in line with the pieces under it, but keeps its whole centre circle. What
  // stands on the ice is never cropped. `shut` is how far the other half is covered: 1 all of it, 0 none. `w` is the ice's own
  // width.
  const surface = document.querySelector('.rink-wrap');
  function crop({ half: side, short }, shut, w) {
    const unit = w / ice.frameW, h = w * .6, way = side ? -1 : 1, x = w / 2 + way * ((1 - shut) * w - short * unit), r = CIRCLE * unit, reach = Math.sqrt(r * r - (short * unit) ** 2), far = -way * 9999;
    return `path("M${far} -9999H${x}V${h / 2 - reach}A${r} ${r} 0 1 ${side ? 0 : 1} ${x} ${h / 2 + reach}V9999H${far}Z")`;
  }

  // ---- Page changes. The pieces ride the rink's own camera move (camera() in ububall-playback.js). Within it they slide
  // straight out from the rink's centre while the whole board spins around that centre, so neighbours only ever move
  // apart. `away` is how far out they are: 0 in place, 1 off the screen. One board clears the screen before the next
  // one lands. ----
  const SPIN = 38, OWN_SPIN = 22, LEAVE_MS = 420, ALONE_MS = 480, AFTER_MS = 200, STEPS = 32;
  const flying = () => boards.some(b => b.trip);
  // Which boards are on the page (data-boards: the one shown, and one on its way out), and which way they are going.
  function mark() {
    const out = boards.find(b => b.trip?.way === 'out' && b !== board), names = [board?.name, out?.name].filter(Boolean).join(' ');
    if (names) body.dataset.boards = names; else delete body.dataset.boards;
    const way = !flying() ? '' : !out ? 'in' : boards.some(b => b.trip?.way === 'in') ? 'swap' : 'out';
    if (way) body.dataset.panels = way; else delete body.dataset.panels;
  }
  function land(only) {
    for (const b of boards) if (b.trip && (!only || b === only)) {
      const { moves } = b.trip;
      b.trip = null;
      for (const move of moves) move.cancel();
    }
    mark();
  }
  // The page has gone from board `was` to the one on show now. Either can be nothing.
  let slide = null;
  function turn(was, pose) {
    const now = shown();
    if (was === now) return;
    slide?.cancel(); slide = null;
    if (still.matches || root.hasAttribute('data-reduced') || document.hidden || !(was?.frame || now?.frame)) { land(); return; }
    const out = was?.trip?.away() ?? 0, back = now?.trip?.away() ?? 1;
    for (const b of boards) if (b !== was && b !== now) land(b);
    if (was?.frame) fly(was, 'out', out, pose, 0);
    if (now?.frame) fly(now, 'in', back, pose, was?.frame && back === 1 ? AFTER_MS : 0);
    // Cover or uncover the other half of the ice unless the rink is turning upright.
    // On the way to the Arcade table the shelf stays against the centre line.
    const halves = [was, now].map(b => b?.frame?.rink).map(rink => rink?.half === undefined ? null : rink), [from, to] = halves, rink = from ?? to, w = surface.clientWidth;
    if (Boolean(from) !== Boolean(to) && !pose?.turn && w) {
      const clipPath = halves.map(half => crop(rink, half || pose?.pan ? 1 : 0, w));
      slide = surface.animate({ clipPath }, { duration: pose?.ms ?? ALONE_MS, easing: 'cubic-bezier(.3, .8, .2, 1)' });
    }
  }
  function fly(b, way, start, pose, wait) {
    calm();
    for (const move of b.trip?.moves || []) move.cancel();
    const lens = pose?.ms ?? ALONE_MS, ms = Math.max(lens, wait ? wait + 420 : 0), ease = pose?.ease ?? (t => 1 - (1 - t) ** 3), { rink } = b.frame;
    const cx = rink.x + rink.w / 2, cy = rink.y + rink.h / 2, hosts = Object.entries(b.cuts).map(([name, cut]) => ({ host: b.made[name].host, cut, from: b.cuts[b.made[name].with ?? name] ?? cut }));
    // The stage's transform at this point of its move, from its old box to its new one.
    const view = e => pose ? new DOMMatrix().translateSelf(pose.x + pose.dx * (1 - e), pose.y + pose.dy * (1 - e))
      .rotateSelf(pose.turn * (1 - e)).scaleSelf(pose.scale + (1 - pose.scale) * e).translateSelf(-pose.x, -pose.y) : new DOMMatrix();
    const home = !pose?.pan && way === 'out' ? view(0).inverse() : new DOMMatrix();
    const camera = t => {
      const e = ease(Math.min(1, t * ms / lens));
      if (!pose?.pan) return view(e).multiply(home);
      // During a trip to the adjacent table the pieces stay on their side
      // of the screen, pulled back around the same centre as the ice.
      const { shift, zoom } = pose.pan(e);
      return new DOMMatrix().translateSelf(pose.x + shift, pose.y).scaleSelf(zoom).translateSelf(-pose.x, -pose.y);
    };
    const middle = p => ({ x: p.x + p.w / 2, y: p.y + p.h / 2 });
    const thrown = (seen, m, reach, away) => seen.translate(cx, cy).rotateSelf(SPIN * away)
      .translateSelf((m.x - cx) * reach * away + m.x - cx, (m.y - cy) * reach * away + m.y - cy).rotateSelf(OWN_SPIN * away).translateSelf(-m.x, -m.y);
    // Far enough that every piece ends off the screen.
    const far = camera(way === 'out' ? 1 : 0), W = root.clientWidth, height = root.clientHeight;
    const clear = reach => hosts.every(({ cut: p }) => {
      const m = thrown(far, middle(p), reach, 1);
      const at = [[0, 0], [p.w, 0], [0, p.h], [p.w, p.h]].map(([x, y]) => m.transformPoint({ x: p.x + x, y: p.y + y }));
      const xs = at.map(q => q.x), ys = at.map(q => q.y);
      return Math.min(...xs) > W || Math.max(...xs) < 0 || Math.min(...ys) > height || Math.max(...ys) < 0;
    });
    let reach = 1.2;
    while (!pose?.pan && reach < 8 && !clear(reach)) reach += .2;
    const awayAt = t => way === 'out' ? start + (1 - start) * Math.min(1, t * ms / LEAVE_MS) ** 1.5 : start * (1 - ease(clamp(0, (t * ms - wait) / (ms - wait), 1)));
    const moves = [], ride = (el, x, y, matrix) => {
      const keys = [];
      for (let i = 0; i <= STEPS; i++) keys.push({ transform: new DOMMatrix().translateSelf(-x, -y).multiplySelf(matrix(i / STEPS)).translateSelf(x, y).toString() });
      moves.push(el.animate(keys, { duration: ms, fill: 'both' }));
    };
    const began = performance.now();
    // Something that belongs on the ice can show up after the move has begun, and then joins it part way.
    const join = (el, x, y) => { if (way !== 'in') return; ride(el, x, y, camera); moves.at(-1).currentTime = moves[0].currentTime ?? 0; };
    const trip = b.trip = { way, moves, join, away: () => awayAt(Math.min(1, (performance.now() - began) / ms)) };
    mark();
    // Mint has one full-screen sheet in place of individual cut pieces.
    if (pose?.pan && b.panHost) ride(b.panHost, 0, 0, camera);
    for (const { host, cut, from } of hosts) {
      const m = middle(from);
      ride(host, cut.x, cut.y, pose?.pan ? camera : t => thrown(camera(t), m, reach, awayAt(t)));
    }
    if (!moves.length) { land(b); return; }
    moves[0].onfinish = () => { if (b.trip === trip) { land(b); settle(); } };
    b.riding?.(trip);
  }

  // The page may have changed boards, or the one it is on may need cutting again.
  function settle() {
    const next = shown();
    if (next !== board) {
      board = next;
      if (board) { body.dataset.board = board.name; board.stale = true; } else { delete body.dataset.board; surface.style.clipPath = ''; }
      mark();
    }
    if (board && !board.trip && (board.stale || recut)) layout();
  }
  // Something on the board has new words, colours or keys.
  let queued = 0;
  function refresh() {
    if (queued || !board) return;
    queued = requestAnimationFrame(() => { queued = 0; if (board && board === shown()) layout({ calmly: true }); });
  }
  // Watch what is on a board, so whoever changes it needn't know it is cut and painted. A board that isn't on show is cut
  // afresh when it is back. What is on a `.fill` list never changes the board around it, and a long one is always loading
  // pictures.
  const ours = n => n.matches?.('.cut-face, .cut-ring');
  // Much of the page is written again with what it already says. A clock's digits are all as wide as each other, so it only
  // counts when it has more of them. Anything but words counts as new: NaN never equals itself.
  const says = (nodes, clock) => [...nodes].every(n => n.nodeType === Node.TEXT_NODE) ? [...nodes].map(n => clock ? n.data.replace(/\d/g, 0) : n.data).join('') : NaN;
  const rewritten = r => { const clock = r.target.closest('[role="timer"]'); return says(r.addedNodes, clock) === says(r.removedNodes, clock); };
  const changes = r => r.type === 'attributes' ? r.oldValue !== r.target.getAttribute(r.attributeName)
    : r.type !== 'childList' || !r.target.matches('.fill') && [...r.addedNodes, ...r.removedNodes].some(n => !ours(n)) && !rewritten(r);
  function watch(b) {
    const watcher = new MutationObserver(records => { if (b === board && records.some(r => !r.target.parentElement?.closest('.fill') && changes(r))) refresh(); });
    for (const el of b.watch ?? []) watcher.observe(el, { childList: true, characterData: true, subtree: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'disabled', 'aria-pressed', 'aria-selected', 'aria-checked', 'data-side', 'data-kind', 'data-for', 'data-game', 'data-room', 'data-step', 'data-on', 'class'] });
  }
  let resized = 0;
  addEventListener('resize', () => { cancelAnimationFrame(resized); resized = requestAnimationFrame(() => { for (const b of boards) b.stale = true; settle(); if (!board) layout(); }); });
  document.fonts?.ready.then(refresh);
  document.fonts?.addEventListener('loadingdone', refresh);
  readPage();
  // The first cut waits until every board is here, or for just Home on a first visit (ububall-first.js).
  const start = () => { ready = true; settle(); };
  addEventListener('DOMContentLoaded', start);

  return { add, start, shown, settle, refresh, layout, windowFrame, closeKey, turn, showRink, printKey, furnish, dotsOn, inkOf, sharpness, set, rinkSizes, span, H, V, wide, upright, still, clamp,
    get zoom() { return board ? zoom : 1; }, get board() { return board; }, get ice() { return ice; } };
})();
