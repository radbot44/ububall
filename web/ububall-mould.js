'use strict';
/* The game's moulded 3D material (docs/rink-stage.md, decision 24) on a canvas: outlines with rounded corners, a lit
   face that rolls over its shoulder into a solid wall, halftone dots and extruded lettering. Home paints its panels
   with it, and so does every picture the game makes. */
globalThis.ububallMould = (() => {
  // ---- Outlines. Edges run clockwise on screen, so the inside is always on the right hand. ----
  const line = (x, y, dx, dy) => { const n = Math.hypot(dx, dy); return { x, y, dx: dx / n, dy: dy / n }; };
  // The panel lies outside this circle, and the edge runs counterclockwise around it.
  const around = (cx, cy, r) => ({ cx, cy, r });
  // Move an edge into the panel.
  const inset = (e, d) => e.r === undefined ? { ...e, x: e.x - e.dy * d, y: e.y + e.dx * d } : { ...e, r: e.r + d };
  function meet(a, b, near) {
    if (a.r === undefined && b.r === undefined) {
      const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / (a.dx * b.dy - a.dy * b.dx);
      return { x: a.x + a.dx * t, y: a.y + a.dy * t };
    }
    const l = a.r === undefined ? a : b, c = a.r === undefined ? b : a;
    const along = (c.cx - l.x) * l.dx + (c.cy - l.y) * l.dy, fx = l.x + l.dx * along, fy = l.y + l.dy * along;
    const half = Math.sqrt(Math.max(0, c.r ** 2 - (fx - c.cx) ** 2 - (fy - c.cy) ** 2));
    const [p, q] = [-half, half].map(t => ({ x: fx + l.dx * t, y: fy + l.dy * t }));
    return Math.hypot(p.x - near.x, p.y - near.y) < Math.hypot(q.x - near.x, q.y - near.y) ? p : q;
  }
  const touch = (e, c, r) => {
    if (e.r === undefined) return { x: c.x + e.dy * r, y: c.y - e.dx * r };
    const k = e.r / (e.r + r);
    return { x: e.cx + (c.x - e.cx) * k, y: e.cy + (c.y - e.cy) * k };
  };
  // edges: [edge, radius of the corner after it, roughly where that corner is]. Radius 0 joins edges that already
  // touch smoothly. Returns points with outward normals, close enough together to pass for the curve.
  function outline(edges) {
    const joints = edges.map(([a, r, near], i) => {
      const b = edges[(i + 1) % edges.length][0];
      if (!r) return { from: near, to: near };
      const c = meet(inset(a, r), inset(b, r), near);
      return { c, r, from: touch(a, c, r), to: touch(b, c, r) };
    });
    const points = [];
    const arc = (cx, cy, r, p, q, way) => { // way 1 is clockwise on screen
      const a = Math.atan2(p.y - cy, p.x - cx);
      let turn = (Math.atan2(q.y - cy, q.x - cx) - a) * way;
      turn = ((turn % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (turn > Math.PI * 1.5) turn = 0;
      const steps = Math.max(1, Math.ceil(turn / Math.min(.2, Math.max(.06, Math.sqrt(.32 / r))))); // Tight corners need fewer.
      for (let i = 0; i <= steps; i++) {
        const t = a + way * turn * i / steps;
        points.push({ x: cx + Math.cos(t) * r, y: cy + Math.sin(t) * r, nx: Math.cos(t) * way, ny: Math.sin(t) * way });
      }
    };
    edges.forEach(([e], i) => {
      const start = joints.at(i - 1).to, end = joints[i];
      if (e.r !== undefined) arc(e.cx, e.cy, e.r, start, end.from, -1);
      else for (const p of [start, end.from]) points.push({ ...p, nx: e.dy, ny: -e.dx });
      if (end.r) arc(end.c.x, end.c.y, end.r, end.from, end.to, 1);
    });
    return points;
  }
  const trace = points => 'M' + points.map(p => p.x.toFixed(2) + ' ' + p.y.toFixed(2)).join('L') + 'Z';
  // The face pushed straight down the screen: edges that look down drop, and the sides stretch to follow.
  function pushed(points, depth) {
    const out = [];
    points.forEach((p, i) => {
      const low = p.ny > 1e-6, was = points.at(i - 1).ny > 1e-6;
      if (low !== was) out.push({ x: p.x, y: p.y + (was ? depth : 0) });
      out.push({ x: p.x, y: p.y + (low ? depth : 0) });
    });
    return out;
  }

  // ---- Paint. Light comes from the upper left. The face rolls over a rounded shoulder into the wall, and both
  // are lit by the same rule, so there is no seam where they meet. ----
  const LIGHT = [-.45, -.55, .704];
  const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const lit = (p, tilt) => (LIGHT[0] * p.nx + LIGHT[1] * p.ny) * Math.sin(tilt) + LIGHT[2] * (Math.cos(tilt) - 1);
  const steepest = p => (48 + 42 * smooth(p.ny, .02, .4)) * Math.PI / 180;
  const tint = (rgb, s) => {
    const to = s < 0 ? [8, 10, 24] : [255, 255, 255], a = s < 0 ? Math.min(.6, -s * .36) : Math.min(.3, s * 1.05);
    return 'rgb(' + rgb.map((v, i) => Math.round(v + (to[i] - v) * a)).join() + ')';
  };
  const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const BANDS = 12;
  // `emblem(g, lift)` draws over the dots. Returns a function that prints the dots again, moving if it is given a life.
  function paint(canvas, panel, { color, u, dots, emblem, life, round = 7.5 * u, scale = Math.min(2, Math.max(1, devicePixelRatio || 1)) }) {
    const rgb = rgbOf(color);
    canvas.width = Math.ceil(panel.w * scale); canvas.height = Math.ceil(panel.h * scale);
    const g = canvas.getContext('2d'), { face, depth } = panel, path = new Path2D(trace(face));
    g.scale(scale, scale);
    g.fillStyle = tint(rgb, -.9);
    g.fill(new Path2D(trace(panel.body)));
    const pieces = [];
    face.forEach((p, i) => {
      const q = face[(i + 1) % face.length], dx = q.x - p.x, dy = q.y - p.y, n = Math.hypot(dx, dy);
      if (n > .01) pieces.push({ p, q, dx: dx / n, dy: dy / n, nx: (p.nx + q.nx) / 2, ny: (p.ny + q.ny) / 2 });
    });
    for (const e of pieces) {
      if (e.ny <= 0) continue;
      const y = (e.p.y + e.q.y) / 2, fill = g.createLinearGradient(0, y, 0, y + depth), s = lit(e, steepest(e));
      for (const t of [0, .5, 1]) fill.addColorStop(t, tint(rgb, s - .22 * t ** 1.5));
      g.fillStyle = fill;
      const pad = Math.sign(e.dx) * .4;
      g.beginPath(); g.moveTo(e.p.x - pad, e.p.y - .5); g.lineTo(e.q.x + pad, e.q.y - .5);
      g.lineTo(e.q.x + pad, e.q.y + depth); g.lineTo(e.p.x - pad, e.p.y + depth); g.fill();
    }
    g.fillStyle = color; g.fill(path);
    g.save(); g.clip(path);
    for (let band = BANDS; band > 0; band--) {
      const t = 1 - (band - .5) / BANDS, roll = .35 * smooth(t, 0, 1) + .65 * t;
      g.lineWidth = 2 * round * band / BANDS;
      for (const e of pieces) {
        g.strokeStyle = tint(rgb, lit(e, roll * steepest(e)));
        g.beginPath(); g.moveTo(e.p.x - e.dx * .4, e.p.y - e.dy * .4); g.lineTo(e.q.x + e.dx * .4, e.q.y + e.dy * .4); g.stroke();
      }
    }
    g.restore();
    // The halftone and emblem go on the flat of the face, fading out where it starts to roll. `flat` is where they show.
    const sheet = () => {
      const c = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height }), k = c.getContext('2d');
      k.scale(scale, scale);
      return k;
    };
    const k = sheet();
    k.fill(path);
    k.globalCompositeOperation = 'destination-out';
    let left = 1;
    for (let band = BANDS; band > 0; band--) {
      const keep = 1 - smooth(1 - (band - .5) / BANDS, 0, .85);
      k.globalAlpha = left > .001 ? 1 - keep / left : 1; left = keep;
      k.lineWidth = 2 * round * band / BANDS; k.stroke(path);
    }
    const print = sheet(), bare = sheet(), size = [0, 0, canvas.width / scale, canvas.height / scale];
    bare.drawImage(canvas, ...size);
    const draw = life => {
      print.globalCompositeOperation = 'source-over'; print.clearRect(...size);
      halftone(print, panel.w, panel.h - depth, u, dots, life);
      emblem?.(print, life?.lift);
      print.globalCompositeOperation = 'destination-in'; print.drawImage(k.canvas, ...size);
      g.clearRect(...size); g.drawImage(bare.canvas, ...size); g.drawImage(print.canvas, ...size);
    };
    draw(life);
    return draw;
  }
  // One frame of a panel changing shape: the same light and dots in a single pass, with a coarser shoulder.
  function sketch(canvas, panel, { color, u, dots, emblem, life, round = 7.5 * u }) {
    const rgb = rgbOf(color), { face, depth } = panel, g = canvas.getContext('2d'), path = new Path2D(trace(face)), bands = 4, turns = 24 / Math.PI;
    canvas.width = Math.ceil(panel.w); canvas.height = Math.ceil(panel.h);
    g.fillStyle = tint(rgb, -.9); g.fill(new Path2D(trace(panel.body)));
    // Stretches of the edge that face nearly the same way share their light, and are drawn together.
    const ways = new Map();
    face.forEach((p, i) => {
      const q = face[(i + 1) % face.length], turn = Math.round(Math.atan2(p.ny + q.ny, p.nx + q.nx) * turns);
      if (Math.hypot(q.x - p.x, q.y - p.y) < .01) return;
      if (!ways.has(turn)) ways.set(turn, { nx: Math.cos(turn / turns), ny: Math.sin(turn / turns), edges: [] });
      ways.get(turn).edges.push([p, q]);
    });
    for (const way of ways.values()) {
      if (way.ny <= .01) continue;
      const s = lit(way, steepest(way));
      for (let i = 0; i < bands; i++) {
        g.fillStyle = tint(rgb, s - .22 * ((i + .5) / bands) ** 1.5); g.beginPath();
        for (const [p, q] of way.edges) {
          const pad = Math.sign(q.x - p.x) * .4, a = depth * i / bands - .5, b = depth * (i + 1) / bands;
          g.moveTo(p.x - pad, p.y + a); g.lineTo(q.x + pad, q.y + a); g.lineTo(q.x + pad, q.y + b); g.lineTo(p.x - pad, p.y + b);
        }
        g.fill();
      }
    }
    g.fillStyle = color; g.fill(path);
    g.save(); g.clip(path);
    halftone(g, panel.w, panel.h - depth, u, dots, life); emblem?.(g, life?.lift);
    for (const way of ways.values()) {
      way.path = new Path2D();
      for (const [p, q] of way.edges) { way.path.moveTo(p.x, p.y); way.path.lineTo(q.x, q.y); }
    }
    g.lineCap = 'round';
    // The dots show through more and more toward the flat.
    for (let band = bands; band > 0; band--) {
      const t = 1 - (band - .5) / bands, roll = .35 * smooth(t, 0, 1) + .65 * t;
      g.lineWidth = 2 * round * band / bands; g.globalAlpha = band === bands ? .6 : 1;
      for (const way of ways.values()) { g.strokeStyle = tint(rgb, lit(way, roll * steepest(way))); g.stroke(way.path); }
    }
    g.restore();
  }
  const DOTS = { dark: '#00000026', bright: '#ffffff47' };
  const dotSize = v => .4 * Math.min(1, v) ** .8; // as in scripts/halftone.cjs
  // Newsprint dots: dark ones grow toward the emblem, bright ones toward the label. They never touch.
  function halftone(g, w, h, u, { dark, bright, flip, flash = bright }, life) {
    if (life) { livePrint(g, w, h, u, { dark, bright, flip, flash }, life); return; }
    const dx = .78 * (flip ? -1 : 1), dy = -.62 * (flip ? -1 : 1), span = Math.abs(w * dx) + Math.abs(h * dy), across = (x, y) => ((x - w / 2) * dx + (y - h / 2) * dy) / span * 2;
    tones(g, w, h, u, dark, across);
    tones(g, w, h, u, bright, (x, y) => -across(x, y));
  }
  // Dots of one colour on the same grid, each as big as `tone(x, y)` says, from 0 to 1.
  function tones(g, w, h, u, color, tone, individual = false) {
    const pitch = 12.5 * u, n = Math.ceil((w + h) / pitch);
    // Clip the two diagonals before visiting dots. Keep the same grid, order and edge test.
    const rx = Math.ceil((w / 2 + pitch) / (pitch * Math.SQRT1_2)), ry = Math.ceil((h / 2 + pitch) / (pitch * Math.SQRT1_2));
    g.fillStyle = color;
    g.beginPath();
    for (let i = -n; i <= n; i++) for (let j = Math.max(-n, i - rx, -i - ry), end = Math.min(n, i + rx, -i + ry); j <= end; j++) {
      const x = w / 2 + (i - j) * pitch * Math.SQRT1_2, y = h / 2 + (i + j) * pitch * Math.SQRT1_2;
      if (x < -pitch || y < -pitch || x > w + pitch || y > h + pitch) continue;
      const v = tone(x, y);
      if (v <= .01) continue;
      const r = pitch * dotSize(v);
      // The mint animates thousands of disjoint dots. A circle by itself takes the
      // browser's oval fast path and avoids tessellating a screen-sized path every frame.
      if (individual) g.beginPath(); else g.moveTo(x + r, y);
      g.arc(x, y, r, 0, 7);
      if (individual) g.fill();
    }
    if (!individual) g.fill();
  }
  // The same dots under the pointer. A ring of ink runs out from (x, y), and behind it the dots keep swelling in
  // slow waves. `front` is how far the ring has gone, `held` how much of the panel was already moving.
  function livePrint(g, w, h, u, { dark, bright, flip, flash }, { x: ox, y: oy, front, held, lift, time }) {
    const pitch = 12.5 * u, dx = .78, dy = -.62, span = w * dx - h * dy, n = Math.ceil((w + h) / pitch), wide = 62 * u;
    const paths = [new Path2D(), new Path2D(), new Path2D()];
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const x = w / 2 + (i - j) * pitch * Math.SQRT1_2, y = h / 2 + (i + j) * pitch * Math.SQRT1_2;
      if (x < -pitch || y < -pitch || x > w + pitch || y > h + pitch) continue;
      const across = ((x - w / 2) * dx + (y - h / 2) * dy) / span * 2 * (flip ? -1 : 1), v = Math.min(1, Math.abs(across));
      const far = Math.hypot(x - ox, y - oy), ring = lift * Math.exp(-(((far - front) / wide) ** 2));
      const alive = lift * Math.max(held, smooth(front - far, 0, 2 * wide)), wave = .5 + .5 * Math.sin(time * 4 - far / (46 * u));
      const r = pitch * Math.min(.46, dotSize(v) + alive * wave * (.13 + .12 * v)) * (1 - ring), spark = pitch * .46 * ring;
      if (r > .15) { const path = paths[across > 0 ? 0 : 1]; path.moveTo(x + r, y); path.arc(x, y, r, 0, 7); }
      if (spark > .15) { paths[2].moveTo(x + spark, y); paths[2].arc(x, y, spark, 0, 7); }
    }
    [dark, bright, flash].forEach((tone, i) => { g.fillStyle = tone; g.fill(paths[i]); });
  }

  // ---- Pictures: share images, replay cards, the pack card and the link preview are drawn with these.
  const INK = '#0b0c10', SLATE = '#363e51', SLATE_DOTS = { dark: '#0000002e', bright: '#ffffff12' };
  // A clockwise polygon with one corner radius. A corner given as { x, y, bite } is punched out by a circle instead.
  function shape(points, r) {
    const edges = [], n = points.length, xy = p => Array.isArray(p) ? { x: p[0], y: p[1] } : p;
    points.map(xy).forEach((p, i, all) => {
      const q = all[(i + 1) % n], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
      const end = q.bite ? { x: q.x - dx / d * q.bite, y: q.y - dy / d * q.bite } : q;
      edges.push([line(p.x, p.y, dx, dy), q.bite ? r * .3 : r, end]);
      if (!q.bite) return;
      const s = all[(i + 2) % n], ex = s.x - q.x, ey = s.y - q.y, e = Math.hypot(ex, ey);
      edges.push([around(q.x, q.y, q.bite), r * .3, { x: q.x + ex / e * q.bite, y: q.y + ey / e * q.bite }]);
    });
    return outline(edges);
  }
  // Draw one moulded slab into a picture. `u` sizes its shoulder and dots. Returns the face's path to clip to.
  function slab(c, points, { color, u = 1, r = 14 * u, depth = 11 * u, dots, ...rest }) {
    const face = shape(points, r), x = Math.min(...face.map(p => p.x)), y = Math.min(...face.map(p => p.y));
    const local = face.map(p => ({ ...p, x: p.x - x, y: p.y - y })), m = c.getTransform(), canvas = document.createElement('canvas');
    const w = Math.max(...local.map(p => p.x)), h = Math.max(...local.map(p => p.y)) + depth, scale = Math.hypot(m.a, m.b);
    paint(canvas, { w, h, depth, face: local, body: pushed(local, depth) }, { color, u, scale, dots: dots || (color === SLATE || color === '#222630' ? SLATE_DOTS : DOTS), ...rest });
    c.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
    return new Path2D(trace(face));
  }
  const box = (x, y, w, h, lean = 0) => [[x + lean, y], [x + w + lean, y], [x + w - lean, y + h], [x - lean, y + h]];
  // The same dots the page wears, behind a whole picture.
  function backdrop(c, w, h, u, color = '#101112', dots = { dark: '#0000002e', bright: '#ffffff0a' }) {
    c.fillStyle = color; c.fillRect(0, 0, w, h);
    halftone(c, w, h, u, dots);
  }
  // Home's lettering: white, outlined in black, the whole of it pushed down and to the right as one solid.
  // Text shrinks to `width`. Returns the size it was drawn at.
  function lettering(c, text, x, y, size, { width = Infinity, align = 'center', tilt = 0, fill = '#fff', deep = 1, italic = true, stroke = .19 } = {}) {
    const font = s => (italic ? 'italic ' : '') + '800 ' + s + 'px "Uburoom Sans", sans-serif';
    c.save(); c.translate(x, y); c.rotate(tilt * Math.PI / 180);
    c.textAlign = align; c.textBaseline = 'alphabetic'; c.lineJoin = 'round'; c.letterSpacing = '0px'; c.font = font(size);
    const wide = c.measureText(text).width * 1.02 + size * stroke;
    if (wide > width) { size *= width / wide; c.font = font(size); }
    c.fillStyle = c.strokeStyle = INK; c.lineWidth = size * stroke;
    const steps = Math.ceil(size * .13 * deep * Math.hypot(c.getTransform().a, c.getTransform().b));
    for (let i = steps; i >= 0; i--) c.strokeText(text, size * .075 * deep * i / steps, size * (.35 + .1 * deep * i / steps));
    c.fillStyle = fill; c.fillText(text, 0, size * .35);
    c.restore();
    return size;
  }
  // The scoreboard from the top of a match. `middle` is the width kept between the two teams.
  function scoreboard(c, { x, y, w, h, u, names, scores, colors, middle = 0 }) {
    const side = (w - middle) / 2, cell = h * 1.02;
    for (const team of [0, 1]) {
      const left = team ? x + side + middle : x, face = slab(c, box(left, y, side, h), { color: colors[team], u, r: h * .2, depth: h * .11 });
      const at = team ? left : left + side - cell, bright = team ? '#fff' : '#1b1e26';
      c.save(); c.clip(face); c.fillStyle = '#0000003d'; c.fillRect(at, y, cell, h); c.restore();
      const write = (text, size, tx, align, width, ink) => {
        c.font = '800 ' + size + 'px "Uburoom Sans", sans-serif'; c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillStyle = ink;
        const wide = c.measureText(text).width;
        if (wide > width) c.font = '800 ' + size * width / wide + 'px "Uburoom Sans", sans-serif';
        c.fillText(text, tx, y + h / 2 + Math.min(size, size * width / wide) * .35);
      };
      write(String(scores[team]), h * .62, at + cell / 2, 'center', cell * .8, '#fff');
      write(names[team].toUpperCase(), h * .34, team ? left + cell + (side - cell) / 2 : left + (side - cell) / 2, 'center', side - cell - h * .64, bright);
    }
  }

  return { trace, pushed, smooth, paint, sketch, halftone, tones, DOTS, SLATE, INK, shape, slab, box, backdrop, lettering, scoreboard };
})();
