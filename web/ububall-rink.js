/* The rink itself, seen from above: its ice, lines and goals, its colours, and one rink turning into another. The match draws
   on it (ububall-presentation.js), and a first visit starts from it (ububall-first.js). */
(function (root) {
  'use strict';

  // The theme's colours, as every drawing uses them.
  const THEME = { primary: ['primary', '#ff7197'], secondary: ['secondary', '#ff9954'], home: ['team-home', '#E8CA48'], away: ['team-away', '#AA54D3'],
    text: ['text', '#f2efe9'], border: ['border', '#333539'], surface: ['elevated', '#1b1d21'], background: ['background', '#101112'] };
  function themeColors(doc = typeof document !== 'undefined' ? document : null) {
    const theme = typeof getComputedStyle === 'function' && doc?.documentElement ? getComputedStyle(doc.documentElement) : null;
    return Object.fromEntries(Object.entries(THEME).map(([name, [key, usual]]) => [name, theme?.getPropertyValue('--' + key).trim() || usual]));
  }

  // The ice, lines, creases and goal pockets of a shown rink (`shownRink`): home on the left.
  function drawRinkSurface(g, k, colors, rinkLogo = null) {
    const { surface, border, background, home, away } = colors;
    g.beginPath();
    g.roundRect(k.left, k.top, k.right - k.left, k.bottom - k.top, k.corner);
    g.fillStyle = surface;
    g.fill();
    g.strokeStyle = border;
    g.lineWidth = 4;
    g.stroke();

    g.save();
    g.clip();
    g.setLineDash([6, 10]);
    g.beginPath();
    g.moveTo(k.cx, k.top);
    g.lineTo(k.cx, k.bottom);
    g.strokeStyle = border;
    g.lineWidth = 2;
    g.stroke();
    g.setLineDash([]);

    // Centre ice: face-off circle and faint logo.
    g.fillStyle = surface;
    g.beginPath();
    g.arc(k.cx, k.cy, 70, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(k.cx, k.cy, 70, 0, Math.PI * 2);
    g.strokeStyle = border;
    g.lineWidth = 2;
    g.stroke();
    if (rinkLogo?.complete && rinkLogo.naturalWidth) {
      const w = 110, h = w * rinkLogo.naturalHeight / rinkLogo.naturalWidth;
      g.save();
      g.globalAlpha = .08;
      g.drawImage(rinkLogo, k.cx - w / 2, k.cy - h / 2, w, h);
      g.restore();
    }

    // Each goal's crease and attack zone line.
    g.setLineDash([6, 10]);
    for (const team of [0, 1]) {
      const x = team ? k.right : k.left, goal = k.goals[team], from = team ? Math.PI / 2 : -Math.PI / 2, zone = team ? k.right - 120 : k.left + 120;
      g.beginPath();
      g.arc(x, goal.mid, goal.crease, from, from + Math.PI);
      g.strokeStyle = border;
      g.lineWidth = 2;
      g.stroke();

      g.beginPath();
      g.moveTo(zone, k.top);
      g.lineTo(zone, k.bottom);
      g.strokeStyle = border;
      g.lineWidth = 2;
      g.stroke();
    }
    g.restore();
    // Goal pockets: board cutout with open mouth, 3-sided net frame.
    for (const team of [0, 1]) {
      const goal = k.goals[team], depth = goal.depth, accent = team ? away : home;
      const x = team ? k.right : k.left - depth, top = goal.top, bottom = goal.bottom;
      g.fillStyle = background;
      g.fillRect(x, top, depth, bottom - top);
      g.beginPath();
      g.moveTo(x, top);
      g.lineTo(x + depth, top);
      g.strokeStyle = accent;
      g.lineWidth = 4;
      g.stroke();

      g.beginPath();
      g.moveTo(x, bottom);
      g.lineTo(x + depth, bottom);
      g.strokeStyle = accent;
      g.lineWidth = 4;
      g.stroke();

      const backX = team ? x + depth : x;
      g.beginPath();
      g.moveTo(backX, top);
      g.lineTo(backX, bottom);
      g.strokeStyle = accent;
      g.lineWidth = 4;
      g.stroke();
    }
  }

  // Sets a 2D context to draw a rink's logical frame onto a `width` x `height` canvas.
  function setFrameTransform(ctx, width, height, frame) {
    ctx.setTransform(width / frame.w, 0, 0, height / frame.h, -frame.x * width / frame.w, -frame.y * height / frame.h);
  }
  function drawRinkLayer(ctx, width, height, k, colors, rinkLogo, cache, doc = typeof document !== 'undefined' ? document : null) {
    const f = k.frame, key = width + ',' + height + rinkKey(k) + JSON.stringify(colors);
    if (cache?.key !== key) {
      const layer = cache?.layer || doc.createElement('canvas');
      if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height; }
      const layerCtx = layer.getContext('2d');
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.clearRect(0, 0, width, height);
      setFrameTransform(layerCtx, width, height, f);
      drawRinkSurface(layerCtx, k, colors, rinkLogo);
      cache = { key, layer };
    }
    ctx.drawImage(cache.layer, f.x, f.y, f.w, f.h);
    return cache;
  }
  // Identifies a shown rink's drawing, for caches.
  function rinkKey(k) {
    return [k.left, k.right, k.top, k.bottom, k.corner, ...k.goals.flatMap(g => [g.top, g.bottom, g.depth, g.crease])].join();
  }
  function sameRink(a, b) {
    if (a === b) return true;
    if (!a || !b || !a.frame || !b.frame || !a.goals || !b.goals) return false;
    const eq = (x, y) => Math.abs(x - y) < 0.05;
    if (!eq(a.left, b.left) || !eq(a.right, b.right) || !eq(a.top, b.top) || !eq(a.bottom, b.bottom) || !eq(a.corner, b.corner)) return false;
    if (!eq(a.frame.x, b.frame.x) || !eq(a.frame.y, b.frame.y) || !eq(a.frame.w, b.frame.w) || !eq(a.frame.h, b.frame.h)) return false;
    for (let i = 0; i < 2; i++) {
      const ga = a.goals[i], gb = b.goals[i];
      if (!ga || !gb || !eq(ga.top, gb.top) || !eq(ga.bottom, gb.bottom) || !eq(ga.depth, gb.depth) || !eq(ga.crease, gb.crease)) return false;
    }
    return true;
  }
  function lerpRink(from, to, t) {
    if (!from) return to;
    if (!to || t <= 0) return from;
    if (t >= 1) return to;
    const mix = (a, b) => a + (b - a) * t;
    const ff = from.frame, tf = to.frame;
    const fw = 1 / ((1 - t) / ff.w + t / tf.w), fh = fw * 3 / 5;
    const frame = { x: 0, y: 0, w: fw, h: fh };
    const mixX = (fx, tx) => mix((fx - ff.x) / ff.w, (tx - tf.x) / tf.w) * fw;
    const mixY = (fy, ty) => mix((fy - ff.y) / ff.h, (ty - tf.y) / tf.h) * fh;
    const left = mixX(from.left, to.left), right = mixX(from.right, to.right);
    const top = mixY(from.top, to.top), bottom = mixY(from.bottom, to.bottom);
    const maxCorner = Math.max(0, Math.min((right - left) / 2, (bottom - top) / 2));
    const corner = Math.max(0, Math.min(maxCorner, mix(from.corner / ff.w, to.corner / tf.w) * fw));
    const goals = [0, 1].map(i => {
      const fg = from.goals[i], tg = to.goals[i];
      const gt = mixY(fg.top, tg.top), gb = mixY(fg.bottom, tg.bottom);
      return { top: gt, bottom: gb, mid: (gt + gb) / 2, depth: Math.max(0, mix(fg.depth / ff.w, tg.depth / tf.w) * fw), crease: Math.max(0, mix(fg.crease / ff.w, tg.crease / tf.w) * fw) };
    });
    return { left, right, top, bottom, corner, cx: (left + right) / 2, cy: (top + bottom) / 2, goals, seat: to.seat ?? 0, frame };
  }
  // The standard rink as shown, for drawings with no match (the stats map's fallback, the effects page).
  const STANDARD_SHOWN = (() => {
    const goal = { top: 230, bottom: 370, mid: 300, depth: 38, crease: 80 };
    return Object.freeze({ left: 60, right: 940, top: 60, bottom: 540, corner: 100, cx: 500, cy: 300, goals: [goal, goal], seat: 0,
      frame: { x: 0, y: 0, w: 1000, h: 600 }, standard: true });
  })();

  const api = { themeColors, drawRinkSurface, drawRinkLayer, setFrameTransform, rinkKey, sameRink, lerpRink, STANDARD_SHOWN };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallRink = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
