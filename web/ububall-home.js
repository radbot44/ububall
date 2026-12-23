'use strict';
/* The home screen (docs/rink-stage.md, decision 23): the rink, and the menu cut to fit around it. Upright screens
   put the rink on top. Every panel outline is straight lines and arcs worked out from the window size. This file
   measures the outlines, paints each one as a solid moulded key, and leaves positions in custom properties for
   ububall-home.css. */
(() => {
  const wide = matchMedia('(min-width: 56rem) and (orientation: landscape) and (not ((pointer: coarse) and (max-height: 600px)))');
  const upright = matchMedia('(orientation: portrait)');
  const root = document.documentElement;
  if (root.classList.contains('discord-activity')) return;
  const $ = id => document.getElementById(id);
  // The ice of a standard rink inside its frame. Every preset keeps these proportions.
  const RINK = { w: 880, h: 480, corner: 100, frameW: 1000, frameH: 600, goalDepth: 40, goalMouth: 144 };

  const { line, around, inset, lift, outline, trace, pushed, smooth, paint, halftone, DOTS } = ububallMould;

  // ---- Where everything goes for this window. `u` is one pixel of the 1910 x 991 design. ----
  // Phones and small windows keep the site's own header, so the board starts under it: `bar` is where it ends.
  const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));
  function measure(vw, vh, bar, safe) {
    const margin = Math.max(Math.round(vw * .0225), safe.side), W = vw - 2 * margin, foot = bar ? 8 + safe.foot : 30;
    // Wide windows are held by their height. Squarer ones trade a little side panel for a bigger rink.
    const tall = vh - (bar ? bar + 6 + foot : 106), u = Math.min(clamp(W / 1824, tall / 927, W / 1730), tall / 852);
    const nav = { y: 7 * u, h: clamp(38, 47 * u, 52), w: Math.max(888 * u, 480), wall: clamp(4, 6.5 * u, 8) };
    const head = bar ? bar + 6 : nav.y + nav.h + nav.wall + clamp(12, 15 * u, 18);
    const bw = 1150 * u, bh = bw * RINK.h / RINK.w, s = bw / RINK.w;
    // The bottom row keeps its widescreen height. Squarer windows centre the board under the header instead.
    const room = vh - foot - head - bh, full = 258 * u, row = Math.min(room, full);
    const top = head + (room - row) / 2, bottom = top + bh + row;
    const gap = 14 * u, lip = 11 * u, half = gap / 2;
    const L = margin, R = vw - margin, x0 = vw / 2 - bw / 2, x1 = x0 + bw, y0 = top, y1 = top + bh, cy = (y0 + y1) / 2;
    const co = RINK.corner * s, gd = RINK.goalDepth * s, gm = RINK.goalMouth * s / 2, rr = co + 3 + gap;
    const wallL = x0 - 3 - gap, wallR = x1 + 3 + gap, under = y1 + 3 + gap;
    const backL = x0 - gd - gap, backR = x1 + gd + gap;
    const seam = (x, y, slope) => line(x, y, 1, slope), back = e => ({ ...e, dx: -e.dx, dy: -e.dy });
    const upper = e => lift(inset(back(e), half), lip), lower = e => inset(e, half);
    // The seams between neighbours.
    const matchPulse = seam(backL + gap, y0 + .534 * bh, -.1276), tourneyReplays = seam(backR - gap, y0 + .5135 * bh, -.128);
    const pulseTeam = seam(x0 + 38 * u, y1 - 40 * u, -.0995), replaysOnline = seam(x1 - 38 * u, y1 - 40 * u, -.136);
    const lean = (x) => line(x, y1, -.238, 1);
    const teamTour = lean(vw / 2 - 112 * u), tourOnline = lean(vw / 2 + 268 * u);
    const T = line(0, y0 - 3, 1, 0), left = line(L, 0, 0, -1), right = line(R, 0, 0, 1), floor = line(0, bottom - lip, -1, 0);
    const underRink = line(0, under, 1, 0);
    const big = 15 * u, mid = 8 * u, small = 4.5 * u, at = (x, y) => ({ x, y });
    const c1 = around(x0 + co, y0 + co - lip, rr), c2 = around(x1 - co, y0 + co - lip, rr);
    const c3 = around(x0 + co, y1 - co, rr), c4 = around(x1 - co, y1 - co, rr);
    const notchTop = cy - gm - gap - lip, notchFoot = cy + gm + gap;
    const tip = Math.sqrt(rr ** 2 - (c1.cy - T.y) ** 2);
    const faces = {
      match: [[T, big, at(c1.cx - tip, T.y)], [c1, 0, at(wallL, c1.cy)], [line(wallL, 0, 0, 1), small, at(wallL, notchTop)],
        [line(0, notchTop, -1, 0), 0, at(x0 - gd, notchTop)], [around(x0 - gd, cy - gm - lip, gap), 0, at(backL, cy - gm - lip)],
        [line(backL, 0, 0, 1), mid], [upper(matchPulse), big], [left, big]],
      pulse: [[lower(matchPulse), mid], [line(backL, 0, 0, 1), 0, at(backL, cy + gm)], [around(x0 - gd, cy + gm, gap), 0, at(x0 - gd, notchFoot)],
        [line(0, notchFoot, 1, 0), small], [line(wallL, 0, 0, 1), 0, at(wallL, c3.cy)], [c3, small, at(x0 + 24 * u, y1 - 50 * u)],
        [upper(pulseTeam), big], [left, big]],
      team: [[lower(pulseTeam), mid, at(x0 + 40 * u, y1 - 32 * u)], [c3, 0, at(c3.cx, under)], [underRink, mid], [inset(teamTour, half), big], [floor, big], [left, big]],
      tour: [[underRink, mid], [inset(tourOnline, half), big], [floor, big], [inset(back(teamTour), half), mid]],
      online: [[underRink, 0, at(c4.cx, under)], [c4, mid, at(x1 - 40 * u, y1 - 32 * u)], [lower(replaysOnline), big], [right, big], [floor, big], [inset(back(tourOnline), half), mid]],
      replays: [[lower(tourneyReplays), big], [right, big], [upper(replaysOnline), small, at(x1 - 24 * u, y1 - 50 * u)], [c4, 0, at(wallR, c4.cy)],
        [line(wallR, 0, 0, -1), small], [line(0, notchFoot, 1, 0), 0, at(x1 + gd, notchFoot)], [around(x1 + gd, cy + gm, gap), 0, at(backR, cy + gm)], [line(backR, 0, 0, -1), mid]],
      tournament: [[T, big], [right, big], [upper(tourneyReplays), mid], [line(backR, 0, 0, -1), 0, at(backR, cy - gm - lip)],
        [around(x1 + gd, cy - gm - lip, gap), 0, at(x1 + gd, notchTop)], [line(0, notchTop, -1, 0), small], [line(wallR, 0, 0, -1), 0, at(wallR, c2.cy)],
        [c2, big, at(c2.cx + tip, T.y)]],
      quick: (() => {
        const base = lift(inset(upper(matchPulse), 15 * u), 7 * u);
        return [[lift(back(base), 66 * u), 9 * u], [line(backL - 15 * u, 0, 0, 1), 9 * u], [base, 9 * u], [line(L + 15 * u, 0, 0, -1), 9 * u]];
      })()
    };
    return { u, margin, nav, head, panels: cut(faces, u), rink: { x: x0, y: y0, w: bw, h: bh }, grow: Math.max(.85, row / full), lineup: 356 };
  }
  // Upright screens: the rink across the top, and the panels in two columns between it and the tabs. `k` is one
  // pixel of the 390 wide design. Short windows narrow the board, then scroll.
  function measureUpright(vw, bar, floorY) {
    const k = Math.min(vw / 390, Math.max(.8, (floorY - bar) / 540)), P = n => n * k, mid = vw / 2, X = n => mid + P(n - 195);
    const bw = P(342), bh = bw * RINK.h / RINK.w, s = bw / RINK.w, room = clamp(P(340), floorY - bar - 8 - bh, P(620));
    const u = .56 * k * clamp(.72, room / P(505), 1);
    const x0 = mid - bw / 2, x1 = x0 + bw, y0 = bar + Math.max(4, (floorY - bar - 4 - bh - room) / 2), y1 = y0 + bh, D = y1 + room, Y = f => y1 + room * f;
    const gap = 14 * u, lip = 11 * u, half = gap / 2, co = RINK.corner * s, rr = co + 3 + gap;
    const at = (x, y) => ({ x, y }), back = e => ({ ...e, dx: -e.dx, dy: -e.dy });
    const upper = e => lift(inset(back(e), half), lip), lower = e => inset(e, half);
    const seam = (f, slope) => line(mid, Y(f), 1, slope), lean = (x, f) => line(X(x), Y(f), -.13, 1);
    const left = line(X(8), 0, 0, -1), right = line(X(382), 0, 0, 1), floor = line(0, D - lip, -1, 0);
    const under = line(0, y1 + 3 + gap, 1, 0), brim = line(0, y1 - 34 * u, 1, 0);
    const c3 = around(x0 + co, y1 - co, rr), c4 = around(x1 - co, y1 - co, rr);
    const middle = lean(222, .3), low = lean(262, .8), middleL = inset(middle, half), middleR = inset(back(middle), half);
    const matchOnline = seam(.36, -.1), onlineTeam = seam(.655, .07), pulseTourney = seam(.235, .09);
    const tourneyReplays = seam(.455, -.07), replaysTour = seam(.655, .07);
    const big = 14 * u, small = 9 * u, tip = 5 * u, base = lift(inset(upper(matchOnline), 13 * u), 7 * u);
    const faces = {
      match: [[brim, tip, at(x0, brim.y)], [c3, 0, at(c3.cx, under.y)], [under, small], [middleL, big], [upper(matchOnline), big], [left, small]],
      pulse: [[under, 0, at(c4.cx, under.y)], [c4, tip, at(x1, brim.y)], [brim, small], [right, big], [upper(pulseTourney), big], [middleR, small]],
      tournament: [[lower(pulseTourney), big], [right, big], [upper(tourneyReplays), big], [middleR, big]],
      replays: [[lower(tourneyReplays), big], [right, big], [upper(replaysTour), big], [middleR, big]],
      online: [[lower(matchOnline), big], [middleL, big], [upper(onlineTeam), big], [left, big]],
      team: [[lower(onlineTeam), big], [inset(low, half), big], [floor, big], [left, big]],
      tour: [[lower(replaysTour), big], [right, big], [floor, big], [inset(back(low), half), big]],
      quick: [[lift(back(base), 74 * u), 9 * u], [inset(middleL, 13 * u), 9 * u], [base, 9 * u], [line(X(8) + 13 * u, 0, 0, -1), 9 * u]]
    };
    return { u, panels: cut(faces, u), rink: { x: x0, y: y0, w: bw, h: bh }, foot: D > floorY + 1 ? D : 0, grow: 1, lineup: 62 };
  }
  // Turn the edges into faces and walls, each measured from its own corner.
  function cut(faces, u) {
    const panels = {};
    for (const [name, edges] of Object.entries(faces)) {
      const face = outline(edges), depth = name === 'quick' ? 7 * u : lipOf(u);
      const xs = face.map(p => p.x), ys = face.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys);
      const local = face.map(p => ({ ...p, x: p.x - x, y: p.y - y }));
      panels[name] = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y + depth, depth, face: local, body: pushed(local, depth) };
    }
    return panels;
  }

  const lipOf = u => 11 * u;
  function drawEmblem(g, { icon, ink, x, y, size, turn }, lift = 0) {
    g.save();
    g.translate(x + size / 2, y + size / 2); g.rotate((turn - 7 * lift) * Math.PI / 180); g.scale(size / 24 * (1 + .07 * lift), size / 24 * (1 + .07 * lift)); g.translate(-12, -12);
    g.globalAlpha = .26; g.fillStyle = g.strokeStyle = ink; g.lineCap = g.lineJoin = 'round';
    for (const el of $('icon-' + icon).querySelectorAll('path')) {
      const path = new Path2D(el.getAttribute('d'));
      if (el.getAttribute('stroke')) { g.lineWidth = Number(el.getAttribute('stroke-width')); g.stroke(path); }
      else if (!el.getAttribute('fill')) g.fill(path, 'evenodd');
    }
    g.restore();
  }

  // ---- The panels themselves. Emblems hang from the right edge; the bottom row's labels hang from the bottom.
  // label: x (negative from the right), y, size, the most width it may take, and the panel width that was drawn for.
  const PANELS = {
    match: { id: 'home-new-match', icon: 'arrows-left-right', art: [250, -70, 225, -8], label: [17, 70, 90, 272, 360] },
    pulse: { id: 'lobby-pulse', icon: 'activity', art: [143, 95, 150, 0], label: [22, 92, 86, 266, 338], flip: true },
    tournament: { id: 'lobby-tournament', icon: 'trophy', art: [194, 75, 205, 8], label: [-308, 95, 52, 286, 359] },
    replays: { id: 'replays-open', icon: 'movie', art: [183, -50, 200, -8], label: [-268, 112, 66, 248, 333] },
    tour: { id: 'tour-open', icon: 'help', art: [195, 5, 230, 8], label: [66, 160, 100, 300, 414], low: true },
    online: { id: 'online-open', icon: 'world', art: [279, 0, 370, 0], label: [84, 212, 146, 560, 692], low: true },
    team: { id: 'new-match', label: [34, 158, 58, 242, 786], low: true },
    quick: { id: 'home-play' }
  };
  const UPRIGHT = {
    match: { art: [190, 34, 190, -8], label: [26, 84, 88, 330, 0] },
    pulse: { art: [150, 104, 140, 0], label: [30, 86, 66, 205, 0] },
    tournament: { art: [150, 10, 160, 8], label: [28, 78, 45, 232, 0] },
    replays: { art: [140, 0, 160, -8], label: [34, 78, 62, 255, 0] },
    online: { art: [230, 0, 300, 0], label: [28, 148, 95, 330, 0] },
    tour: { art: [170, 10, 190, 8], label: [40, 112, 66, 170, 0] },
    team: { label: [28, 288, 56, 330, 0] },
    quick: {}
  };
  const specOf = name => upright.matches ? { ...PANELS[name], ...UPRIGHT[name] } : PANELS[name];
  let now = null, stale = true;
  const visible = () => $('online-open').getClientRects().length > 0;
  function layout() {
    // Away from Home the header and labels have no size to go by, so measure again on the way back.
    stale = !visible(); land();
    if (stale && !wide.matches) return;
    const header = document.querySelector('.site-header'), bar = wide.matches ? 0 : header.offsetTop + header.offsetHeight;
    const safe = getComputedStyle(root), inset = side => parseFloat(safe.getPropertyValue('--safe-' + side)) || 0;
    // Turning a phone can stretch innerHeight until the new layout is in, but never the root's own size.
    const vw = root.clientWidth, vh = root.clientHeight;
    const m = now = upright.matches ? measureUpright(vw, bar, vh - header.querySelector('.site-nav').offsetHeight)
      : measure(vw, vh, bar, { side: Math.max(inset('left'), inset('right')), foot: inset('bottom') });
    const { u, rink } = m, px = v => v.toFixed(2) + 'px';
    const set = (el, vars) => { for (const [key, v] of Object.entries(vars)) el.style.setProperty('--' + key, typeof v === 'number' ? px(v) : v); };
    if (wide.matches) set(root, { 'home-margin': m.margin, 'home-head': m.head, 'nav-y': m.nav.y, 'nav-h': m.nav.h, 'nav-w': m.nav.w, 'nav-wall': m.nav.wall });
    set(root, { u, 'rink-u': rink.w / 1150, 'board-h': m.foot ? m.foot - document.querySelector('.ball-page').offsetTop : 0, 'rink-x': rink.x, 'rink-y': rink.y, 'rink-w': rink.w, 'rink-h': rink.h });
    for (const name of Object.keys(PANELS)) {
      const spec = specOf(name), button = $(spec.id), panel = m.panels[name], host = name === 'team' ? $('home-team') : button;
      let canvas = button.querySelector('.home-key');
      if (!canvas) {
        canvas = Object.assign(document.createElement('canvas'), { className: 'home-key' });
        canvas.setAttribute('aria-hidden', 'true');
        const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        ring.setAttribute('class', 'home-ring'); ring.setAttribute('aria-hidden', 'true');
        ring.append(document.createElementNS(ring.namespaceURI, 'path'));
        button.prepend(canvas, ring);
      }
      button.querySelector('.home-ring path').setAttribute('d', trace(panel.face));
      set(host, { x: panel.x, y: panel.y, w: panel.w, h: panel.h, depth: panel.depth, outline: `path("${trace(panel.body)}")` });
      const grow = spec.low ? m.grow : 1, style = getComputedStyle(host);
      if (spec.label) {
        // Narrow lineups show each super's icon without its name.
        if (name === 'team') host.toggleAttribute('data-narrow', (panel.w - m.lineup * u) / 3 < 104);
        const [x, y, size, most, drawn] = spec.label, lost = name === 'team' ? 0 : Math.max(0, drawn - panel.w / u);
        set(host, { 'label-w': (most - lost) * u, 'label-x': x < 0 ? panel.w + (x + lost) * u : x * u, 'label-y': spec.low ? panel.h - y * u * grow : y * u, 'label-size': size * u * grow, grow: String(grow) });
      }
      const ink = style.getPropertyValue('--pick-ink').trim();
      let emblem = null;
      if (spec.icon) {
        const [right, y, size, turn] = spec.art;
        emblem = { icon: spec.icon, ink, turn, x: panel.w - right * u * grow, y: y * u, size: size * u * grow };
      }
      const color = name === 'team' ? '#363e51' : name === 'quick' ? '#ff9954' : style.getPropertyValue('--pick').trim();
      const draw = paint(canvas, panel, { color, u, round: (name === 'quick' ? 5.2 : 7.5) * u, emblem: emblem && ((g, lift) => drawEmblem(g, emblem, lift)), dots: name === 'team'
        ? { dark: '#0000002e', bright: '#ffffff12', flash: '#ffffff3d' } : { ...DOTS, flip: spec.flip, flash: name === 'tour' ? '#ffffffc0' : '#ffffff80' } });
      stir(name, host, draw);
    }
    fitLabels(); fitRink();
  }
  // ---- Hover. The panel under the pointer comes alive: a ring of dots runs out from where the pointer came in, and
  // the rest keep moving until it leaves. The lettering lifts in ububall-home.css. Only that one panel repaints.
  const RING_MS = 680, REST_MS = 260, lives = new Map();
  function stir(name, host, draw) {
    const old = lives.get(name);
    if (old) { cancelAnimationFrame(old.frame); old.frame = 0; old.on = false; old.draw = draw; return; }
    const life = { draw, frame: 0, on: false, lift: 0, held: 0 };
    lives.set(name, life);
    const step = at => {
      const past = Math.min(50, at - life.last);
      life.last = at; life.time += past / 1000;
      life.lift = Math.max(0, Math.min(1, life.lift + past / (life.on ? REST_MS / 2 : -REST_MS)));
      life.front += life.reach * past / RING_MS;
      if (!life.on && !life.lift) { life.frame = 0; life.draw(); return; }
      life.draw({ ...life, lift: smooth(life.lift, 0, 1) });
      life.frame = requestAnimationFrame(step);
    };
    const wake = (x, y) => {
      if (life.on || trip) return;
      const { w, h } = now.panels[name], edge = 130 * now.u;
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
      if (event.target.matches(':focus-visible')) wake(0, now.panels[name].h / 2);
    });
    host.addEventListener('focusout', () => { if (!host.matches(':hover')) requestAnimationFrame(rest); });
  }
  // A page change moves the panels as pictures, so they hold still for it.
  function calm() {
    for (const life of lives.values()) if (life.on || life.frame) {
      cancelAnimationFrame(life.frame);
      Object.assign(life, { frame: 0, on: false, lift: 0 });
      life.draw();
    }
  }
  // The keys on the ice are as wide as their words. CSS slants their plates, so slant the dots back to keep them round.
  function printKey(key) {
    const w = key.offsetWidth, h = key.offsetHeight, lean = Math.tan(14 * Math.PI / 180);
    if (!w) return;
    const canvas = document.createElement('canvas'), scale = Math.min(2, Math.max(1, devicePixelRatio || 1)), g = canvas.getContext('2d');
    canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
    g.scale(scale, scale); g.transform(1, 0, lean, 1, -lean * h, 0);
    halftone(g, w + lean * h, h, now.u, DOTS);
    key.style.setProperty('--dots', `url(${canvas.toDataURL()})`);
  }
  // Longer labels (a team's name, "Searching…") shrink to stay on their panel.
  function fitLabels() {
    if (!now) return;
    if (!visible()) { stale = true; return; } // Hidden words have no width. Measure them when Home is back.
    printKey(document.querySelector('.demo-cta')); printKey($('home-end-match'));
    for (const name of Object.keys(PANELS)) {
      const spec = specOf(name), host = name === 'team' ? $('home-team') : $(spec.id), text = name === 'team' ? $('home-title') : host.querySelector('strong');
      const most = spec.label ? parseFloat(host.style.getPropertyValue('--label-w')) : now.panels.quick.w - 20 * now.u;
      host.style.setProperty('--fit', '1');
      const width = text.offsetWidth;
      if (width > most) host.style.setProperty('--fit', (most / width).toFixed(3));
      // A subtitle first drops the words it can spare, then shrinks.
      const sub = host.querySelector('small');
      if (!spec.label || name === 'team') continue;
      host.classList.remove('tight'); host.style.setProperty('--fit-sub', '1');
      host.classList.toggle('tight', sub.offsetWidth > most);
      if (sub.offsetWidth > most) host.style.setProperty('--fit-sub', (most / sub.offsetWidth).toFixed(3));
    }
  }
  // Keep the ice on the panels' outline whichever rink the demo is showing.
  let ice = null;
  function fitRink(next = ice) {
    ice = next;
    if (!now || !ice) return;
    const frame = now.rink.w * RINK.frameW / RINK.w, width = ice.width * frame, height = ice.height * frame * ice.ratio;
    const scale = Math.min(now.rink.w / width, now.rink.h / height);
    root.style.setProperty('--rink-scale', scale.toFixed(4));
    root.style.setProperty('--ice-foot', ((ice.top + ice.height) * 100).toFixed(2) + '%');
  }

  // ---- Page changes. The panels ride the rink's own camera move (camera() in ububall-playback.js). Within it they
  // slide straight out from the rink's centre while the whole board spins around that centre, so neighbours only
  // ever move apart. `away` is how far out they are: 0 in place, 1 off the screen.
  const still = matchMedia('(prefers-reduced-motion: reduce)'), body = document.body;
  const SPIN = 38, OWN_SPIN = 22, LEAVE_MS = 420, ALONE_MS = 480, STEPS = 32;
  const shown = () => body.dataset.shot === 'home' && !('tournament' in body.dataset) && !$('online-dialog').matches('.home-ice[open]');
  let trip = null;
  function land() {
    if (!trip) return;
    const { moves, way } = trip;
    trip = null;
    delete body.dataset.panels;
    for (const move of moves) move.cancel();
    // Online keeps your team beside the rink as a plate of its own.
    if (way === 'out' && $('home-team').offsetWidth) $('home-team').animate([{ opacity: 0 }, { opacity: 1 }], 180);
  }
  // Home has just come or gone. `wait` holds the panels back until travel() says the camera is turning.
  function turn(was, pose, wait) {
    const on = shown();
    if (was === on) return;
    if (still.matches || document.hidden || !now) { land(); return; }
    const away = trip ? trip.away() : on ? 1 : 0;
    if (wait && on) {
      for (const move of trip?.moves || []) move.cancel();
      trip = { way: 'in', moves: [], away: () => 1 };
      body.dataset.panels = 'wait';
    } else fly(on ? 'in' : 'out', away, pose);
  }
  const travel = pose => { if (trip) fly(trip.way, trip.away(), pose); };
  function fly(way, start, pose) {
    calm();
    for (const move of trip?.moves || []) move.cancel();
    const ms = pose?.ms ?? ALONE_MS, ease = pose?.ease ?? (t => 1 - (1 - t) ** 3), { rink, panels } = now;
    const cx = rink.x + rink.w / 2, cy = rink.y + rink.h / 2;
    // The stage's transform at this point of its move, from its old box to its new one.
    const stage = e => pose ? new DOMMatrix().translateSelf(pose.x + pose.dx * (1 - e), pose.y + pose.dy * (1 - e))
      .rotateSelf(pose.turn * (1 - e)).scaleSelf(pose.scale + (1 - pose.scale) * e).translateSelf(-pose.x, -pose.y) : new DOMMatrix();
    const home = way === 'out' ? stage(0).inverse() : new DOMMatrix(), camera = e => stage(e).multiply(home);
    const middle = p => ({ x: p.x + p.w / 2, y: p.y + p.h / 2 });
    const thrown = (view, m, reach, away) => view.translate(cx, cy).rotateSelf(SPIN * away)
      .translateSelf((m.x - cx) * reach * away + m.x - cx, (m.y - cy) * reach * away + m.y - cy).rotateSelf(OWN_SPIN * away).translateSelf(-m.x, -m.y);
    // Far enough that every panel ends off the screen.
    const far = camera(way === 'out' ? 1 : 0), W = root.clientWidth, H = root.clientHeight;
    const clear = reach => Object.values(panels).every(p => {
      const m = thrown(far, middle(p), reach, 1);
      const at = [[0, 0], [p.w, 0], [0, p.h], [p.w, p.h]].map(([x, y]) => m.transformPoint({ x: p.x + x, y: p.y + y }));
      const xs = at.map(q => q.x), ys = at.map(q => q.y);
      return Math.min(...xs) > W || Math.max(...xs) < 0 || Math.min(...ys) > H || Math.max(...ys) < 0;
    });
    let reach = 1.2;
    while (reach < 8 && !clear(reach)) reach += .2;
    const awayAt = t => way === 'out' ? start + (1 - start) * Math.min(1, t * ms / LEAVE_MS) ** 1.5 : start * (1 - ease(t));
    const moves = [], ride = (el, x, y, matrix) => {
      const keys = [];
      for (let i = 0; i <= STEPS; i++) keys.push({ transform: new DOMMatrix().translateSelf(-x, -y).multiplySelf(matrix(i / STEPS)).translateSelf(x, y).toString() });
      moves.push(el.animate(keys, { duration: ms, fill: 'both' }));
    };
    body.dataset.panels = way;
    // End sits on the ice. It can show up just after the move has begun, and then joins it part way.
    const rideEnd = () => {
      const end = $('home-end-match'), box = end.getBoundingClientRect();
      if (way !== 'in' || !box.width) return;
      ride(end, box.x, box.y, t => camera(ease(t)));
      moves.at(-1).currentTime = moves[0].currentTime ?? 0;
    };
    for (const [name, p] of Object.entries(panels)) {
      // Quick play is set into Match, so it goes wherever Match goes.
      const m = middle(name === 'quick' ? panels.match : p);
      ride(name === 'team' ? $('home-team') : $(PANELS[name].id), p.x, p.y, t => thrown(camera(ease(t)), m, reach, awayAt(t)));
    }
    const began = performance.now();
    trip = { way, moves, rideEnd, away: () => awayAt(Math.min(1, (performance.now() - began) / ms)) };
    const mine = trip;
    moves[0].onfinish = () => { if (trip === mine) land(); };
    rideEnd();
  }

  let frame = 0;
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(layout); };
  addEventListener('resize', later);
  const settle = () => { if (stale && visible()) layout(); };
  new ResizeObserver(settle).observe($('online-open'));
  const watch = new MutationObserver(fitLabels);
  for (const el of [$('home-title'), $('home-play-label'), $('online-open-label'), $('lobby-tournament-sub')]) watch.observe(el, { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => { fitLabels(); if (!$('home-end-match').hidden) trip?.rideEnd?.(); }).observe($('home-end-match'), { attributeFilter: ['hidden'] });
  document.fonts?.ready.then(fitLabels);
  document.fonts?.addEventListener('loadingdone', fitLabels);
  layout();
  window.ububallHome = { fitRink, fitLabels, settle, shown, turn, travel };
})();
