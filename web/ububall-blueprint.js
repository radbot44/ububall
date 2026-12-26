'use strict';
/* Custom rules' blueprint (docs/rink-stage.md, decision 26): the real rink, drawn to scale on squared paper with its
   measurements around it. Drag an edge, a corner, a goal or an ubu and the rink changes with it. The settings beside the
   drawing are ububall-rules-editor.js. Styles are in ububall-blueprint.css. */
globalThis.ububallBlueprint = (() => {
  const { clamp, set, sharpness, still, wide, windowFrame, closeKey } = ububallPanels, { slab, box } = ububallMould;
  const $ = id => document.getElementById(id), sheet = $('blueprint'), tabs = $('rules-tabs'), room = sheet.querySelector('.bp-area'), paper = sheet.querySelector('.bp-paper'), marks = sheet.querySelector('.bp-marks');
  const LINE = '#7fe6cb', INK = '#0b0c10', CREAM = '#fff8ea', PLAIN = { dark: '#0000', bright: '#0000' }, DEGREE = Math.PI / 180;
  // What the ice measures beside its corner radius, where the middle of the corner is.
  const CORNER = 1 - Math.SQRT1_2, SNAP = 8, GLIDE_MS = 260;

  function create({ editor, Rules, draw, busy, close }) {
    let page = null, area = null, u = 1, frame = null, seen = null, grabbed = null, over = null, looked = null, glide = null, gliding = 0;

    // ---- Where the rink goes. At rest a Medium one nearly fills the paper, a smaller one is smaller, and a bigger one is
    // drawn at a smaller scale. One being dragged keeps its scale until it runs out of paper, so its edge stays under the
    // pointer. `k` sizes the drawing's own marks. ----
    function place(now) {
      if (now !== page) {
        page = now;
        const top = page.bar || windowFrame(page).head - 6;
        set(sheet, { 'bp-top': top, 'bp-foot': page.nav });
        u = ububallScreens.unit(sheet);
        const { x, y, width: w, height: h } = room.getBoundingClientRect(), k = Math.max(.42, Math.min(w / 1357, h / 740)), roomy = w > 560, bar = tabs.getBoundingClientRect(), key = closeKey(page.bar, 0, 0, u).close;
        area = { x, y, w, h, k, roomy, top, left: 108 * k, right: (roomy ? 116 : 36) * k, head: 84 * k, foot: 62 * k };
        // The key that closes the page is in line with the tabs, or in the header on a phone.
        area.close = closeKey(page.bar, page.vw - Math.max(wide.matches ? 43 * u : 8, page.safe.side), bar.y + (bar.height - key.h) / 2, u).close;
      }
      const { ice } = ububallPanels, { k, roomy } = area, w = area.w - area.left - area.right, h = area.h - area.head - area.foot, nets = 2 * Math.max(...ice.goals.map(goal => goal.depth));
      const usual = Math.min(w / 956, h / 480), ease = roomy ? .9 : .97, full = Math.min(w / (ice.w + nets), h / ice.h), rest = Math.min(full, usual) * ease;
      const s = grabbed?.scale ? Math.min(grabbed.scale, full) : glide ? rest + (glide.from - rest) * (1 - glide.at) : rest, cx = area.x + area.left + w / 2, cy = area.y + area.head + h / 2;
      return frame = { u, k, close: area.close, lip: 11 * u, foot: 0, cx, cy, across: 880 * usual * ease, rink: { x: cx - ice.w * s / 2, y: cy - ice.h * s / 2, w: ice.w * s, h: ice.h * s, corner: ice.corner * s, s, cy } };
    }
    ububallPanels.add({ name: 'blueprint', shown: () => document.body.dataset.shot === 'rules' && 'blueprint' in document.body.dataset, place, pieces: () => ({}), also: () => [sheet],
      after() { drawPaper(); drawMarks(); } });

    // ---- The paper: a square is 20 of the rink's own units and every fifth line is heavier, all of it to the rink's scale
    // and centred under it. Lines too close together to tell apart fade away. ----
    function drawPaper() {
      const w = page.vw, h = paper.offsetHeight, scale = sharpness(), { s } = frame.rink, key = [w, h, scale, s.toFixed(4), frame.cx, frame.cy].join();
      if (!h || paper.dataset.cut === key) return;
      paper.dataset.cut = key;
      paper.width = Math.ceil(w * scale); paper.height = Math.ceil(h * scale);
      const g = paper.getContext('2d'), cy = frame.cy - area.top;
      g.scale(scale, scale); g.fillStyle = '#0d3a31'; g.fillRect(0, 0, w, h);
      for (const step of [20, 100, 500]) {
        const gap = step * s, seen = clamp(0, (gap - 8) / 60, 1);
        if (!seen) continue;
        g.beginPath();
        for (let x = frame.cx % gap; x < w; x += gap) { g.moveTo(Math.round(x) + .5, 0); g.lineTo(Math.round(x) + .5, h); }
        for (let y = cy % gap; y < h; y += gap) { g.moveTo(0, Math.round(y) + .5); g.lineTo(w, Math.round(y) + .5); }
        g.globalAlpha = .07 + .1 * seen; g.strokeStyle = LINE; g.lineWidth = 1; g.stroke();
      }
      g.globalAlpha = 1; g.fillStyle = INK; g.fillRect(0, 0, w, Math.max(3, 5 * u));
    }

    // ---- What is on the rink, in pixels: its goals, its ubus, and the grips to pull it by. A grip has the setting it
    // changes and how far one unit of the drag moves it. ----
    const linkedGoal = (end, name) => `goals.${editor.linked || !end ? 'left' : 'right'}.${name}`;
    function ubus() {
      const g = Rules.rinkGeometry(editor.settings()), { s } = frame.rink, r = Math.max(12, value('ubu.radius') * 1.55 * s);
      return [0, 1].flatMap(team => editor.spots(team).map((p, slot) => ({ team, slot, spot: p, r, x: frame.cx + (p.x - g.cx) * s, y: frame.cy + (p.y - g.cy) * s })));
    }
    function measure() {
      const { rink: r, k, cx, cy } = frame, { ice } = ububallPanels, x1 = r.x + r.w, y1 = r.y + r.h, co = r.corner;
      const goals = ice.goals.map((goal, end) => { const way = end ? 1 : -1, edge = end ? x1 : r.x; return { end, way, edge, out: edge + way * goal.depth * r.s, top: cy + goal.top * r.s, bottom: cy + goal.bottom * r.s }; });
      // The side's grip is between its goal and its corner, wherever that is. A small drawing only has room for one kind at a time.
      const low = Math.max(goals[1].bottom + 24 * k, Math.min((goals[1].bottom + y1 - co) / 2, y1 - 24 * k)), dip = Math.max(0, low - (y1 - co)), side = Math.min(low, y1 - 2);
      const grips = [...(area.roomy || editor.tab !== 'Goals' ? [{ id: 'side', x: x1 - co + Math.sqrt(Math.max(0, co * co - Math.min(dip, co) ** 2)), y: side, sx: 1 }, { id: 'foot', x: cx, y: y1, sy: 1 }, { id: 'corner', x: x1 - co * CORNER, y: y1 - co * CORNER, sx: 1, sy: 1 }] : []),
        ...goals.filter(goal => (goal.end || !editor.linked) && (area.roomy || editor.tab === 'Goals')).map(goal => ({ id: 'mouth', goal, x: goal.out, y: goal.top }))];
      return { x1, y1, goals, grips };
    }
    const KEYS = { side: 'rink.width', foot: 'rink.height', corner: 'rink.corner' };
    const keyOf = part => !part ? null : part.key ?? KEYS[part.id] ?? (part.ubu ? `roster.${part.ubu.team ? 'right' : 'left'}.formation` : linkedGoal(part.goal.end, part.id === 'mouth' ? 'width' : 'offset'));
    // What is under the pointer: a grip, a measurement, an ubu, a goal, or the ice's own edge.
    function under(x, y, touch) {
      const { grips, goals, x1, y1 } = seen, { rink: r, cx, cy } = frame, near = touch ? 24 : 13;
      const grip = grips.map(part => ({ part, d: Math.hypot(part.x - x, part.y - y) })).filter(({ d }) => d < (touch ? 30 : 24)).sort((a, b) => a.d - b.d)[0];
      if (grip) return grip.part;
      const tag = seen.tags.find(t => Math.abs(x - t.x) < t.w / 2 + 4 && Math.abs(y - t.y) < t.h / 2 + 4);
      if (tag) return { id: 'tag', key: tag.key };
      const ubu = ubus().find(p => Math.hypot(p.x - x, p.y - y) < Math.max(p.r + 4, touch ? 22 : 0));
      if (ubu) return { id: 'ubu', ubu };
      const goal = goals.find(q => (x - q.edge) * q.way > -near && (q.out - x) * q.way > -near && y > q.top - 4 && y < q.bottom + 4);
      if (goal) return { id: 'goal', goal };
      const dx = Math.abs(x - cx) - (r.w / 2 - r.corner), dy = Math.abs(y - cy) - (r.h / 2 - r.corner), sx = Math.sign(x - cx) || 1, sy = Math.sign(y - cy) || 1;
      if (x < r.x - near || x > x1 + near || y < r.y - near || y > y1 + near || Math.abs(Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r.corner) > near) return null;
      return dx > 0 && dy > 0 && r.corner > 6 ? { id: 'corner', sx, sy } : dx - r.corner > dy - r.corner ? { id: 'side', sx } : { id: 'foot', sy };
    }
    const CURSOR = { side: 'ew-resize', foot: 'ns-resize', goal: 'ns-resize', mouth: 'nesw-resize', ubu: 'grab', tag: 'pointer' };
    const cursorOf = part => !part ? '' : part.id === 'corner' ? part.sx * part.sy > 0 ? 'nwse-resize' : 'nesw-resize' : CURSOR[part.id];

    // ---- Dragging. The rink is centred, so moving one side moves the other as well: a size changes by twice the drag. ----
    const at = event => { const b = marks.getBoundingClientRect(); return { x: event.clientX - b.x + area.x, y: event.clientY - b.y + area.y }; };
    const value = key => Rules.get(editor.settings(), key);
    function pull(p) {
      const { part, scale, from } = grabbed, dx = (p.x - grabbed.x) / scale, dy = (p.y - grabbed.y) / scale;
      if (part.id === 'ubu') {
        const { cx, cy } = Rules.rinkGeometry(editor.settings());
        editor.moveUbu(part.ubu.team, part.ubu.slot, cx + (p.x - frame.cx) / scale + grabbed.dx, cy + (p.y - frame.cy) / scale + grabbed.dy, true);
      } else if (part.id === 'side') editor.set('rink.width', from + 2 * dx * part.sx, true);
      else if (part.id === 'foot') editor.set('rink.height', from + 2 * dy * part.sy, true);
      else if (part.id === 'corner') editor.set('rink.corner', from - (dx * part.sx + dy * part.sy) / 2 / CORNER, true);
      else if (part.id === 'goal') { const to = from + dy; editor.set(keyOf(part), Math.abs(to) < SNAP ? 0 : to, true); }
      else {
        // The corner of a goal goes one way at a time: up and down opens it, and out makes it deeper.
        if (!grabbed.way) { if (Math.hypot(dx, dy) * scale < 6) return; grabbed.way = Math.abs(dx) > Math.abs(dy) * 1.4 ? 'depth' : 'width'; }
        const { end, way } = part.goal;
        if (grabbed.way === 'width') editor.set(linkedGoal(end, 'width'), from - 2 * dy, true); else editor.set(linkedGoal(end, 'depth'), grabbed.deep + dx * way, true);
      }
      drawMarks();
    }
    function drop(event) {
      if (!grabbed || event.pointerId !== grabbed.pointer) return;
      const { part, moved } = grabbed, from = frame.rink.s;
      grabbed = null;
      marks.classList.remove('is-dragging');
      if (!moved) { if (part.id === 'tag') editor.edit(part.key); drawMarks(); return; }
      // Let go, and the paper goes back to the scale that suits the rink.
      glide = { from, at: 0 };
      editor.refresh();
      cancelAnimationFrame(gliding);
      const start = performance.now(), step = now => {
        const t = still.matches ? 1 : clamp(0, (now - start) / GLIDE_MS, 1);
        glide = t < 1 ? { from, at: 1 - (1 - t) ** 3 } : null;
        ububallPanels.layout({ moving: t < 1 }); draw();
        if (t < 1) gliding = requestAnimationFrame(step);
      };
      gliding = requestAnimationFrame(step);
    }
    marks.addEventListener('pointerdown', event => {
      if (event.button || grabbed || busy() || !seen) return;
      const p = at(event), part = under(p.x, p.y, event.pointerType === 'touch');
      if (!part) return;
      event.preventDefault();
      document.activeElement?.blur?.();
      marks.setPointerCapture(event.pointerId);
      cancelAnimationFrame(gliding); glide = null;
      const key = keyOf(part), spot = part.ubu?.spot, g = Rules.rinkGeometry(editor.settings()), { s } = frame.rink;
      grabbed = { part, pointer: event.pointerId, x: p.x, y: p.y, scale: s, from: part.ubu || part.id === 'tag' ? 0 : value(key), deep: part.id === 'mouth' ? value(linkedGoal(part.goal.end, 'depth')) : 0,
        ...(spot && { dx: spot.x - g.cx - (p.x - frame.cx) / s, dy: spot.y - g.cy - (p.y - frame.cy) / s }) };
      over = part;
      marks.classList.add('is-dragging');
      editor.reveal(key);
      drawMarks();
    });
    marks.addEventListener('pointermove', event => {
      if (!seen) return;
      const p = at(event);
      if (grabbed) {
        if (event.pointerId !== grabbed.pointer || grabbed.part.id === 'tag') return;
        if (!grabbed.moved && Math.hypot(p.x - grabbed.x, p.y - grabbed.y) < 3) return;
        grabbed.moved = true;
        pull(p);
        return;
      }
      if (event.pointerType === 'touch') return;
      const part = under(p.x, p.y);
      marks.style.cursor = cursorOf(part);
      const was = over; over = part;
      if (was?.id !== part?.id || keyOf(was) !== keyOf(part) || was?.ubu?.slot !== part?.ubu?.slot) drawMarks();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) marks.addEventListener(type, drop);
    marks.addEventListener('pointerleave', () => { if (!grabbed && over) { over = null; drawMarks(); } });
    // The row you are on is lit in the drawing as well.
    const look = key => { if (looked === key) return; looked = key; if (seen && ububallPanels.board?.name === 'blueprint') drawMarks(); }, ruleOf = el => el?.closest?.('[data-setting]')?.dataset.setting ?? null;
    $('rules-list').addEventListener('pointerover', event => { if (event.pointerType !== 'touch') look(ruleOf(event.target)); });
    $('rules-list').addEventListener('pointerleave', () => look(ruleOf(document.activeElement)));
    $('rules-list').addEventListener('focusin', event => look(ruleOf(event.target)));
    $('rules-list').addEventListener('focusout', event => look(ruleOf(event.relatedTarget)));

    // ---- The drawing: dimension lines with their measurements on tags, and the grips. ----
    const stamps = new Map();
    function stamp(g, x, y, w, h, color, r, depth) {
      const key = [w, h, color, r, depth, sharpness()].map(v => typeof v === 'number' ? v.toFixed(1) : v).join();
      if (!stamps.has(key)) {
        if (stamps.size > 60) stamps.clear();
        const canvas = document.createElement('canvas'), scale = sharpness(), c = canvas.getContext('2d');
        canvas.width = Math.ceil((w + 4) * scale); canvas.height = Math.ceil((h + depth + 4) * scale);
        c.scale(scale, scale); c.translate(2, 2);
        slab(c, box(0, 0, w, h), { color, u: Math.max(.6, u), r, depth, dots: PLAIN });
        stamps.set(key, canvas);
      }
      const canvas = stamps.get(key), scale = sharpness();
      g.drawImage(canvas, x - w / 2 - 2, y - h / 2 - 2, canvas.width / scale, canvas.height / scale);
    }
    function drawMarks() {
      if (!frame || !area?.w) return;
      const scale = sharpness(), w = Math.ceil(area.w * scale), h = Math.ceil(area.h * scale), { rink: r, k, cx, cy } = frame, { ice } = ububallPanels, g = marks.getContext('2d');
      if (marks.width !== w || marks.height !== h) { marks.width = w; marks.height = h; }
      g.setTransform(scale, 0, 0, scale, 0, 0); g.clearRect(0, 0, area.w, area.h); g.translate(-area.x, -area.y);
      seen = measure();
      const { x1, y1, goals, grips } = seen, lit = keyOf(grabbed?.part ?? over) ?? looked, type = 34 * k, tab = editor.tab, tags = seen.tags = [];
      const thick = Math.max(1.5, 3 * k), head = Math.max(8, 18 * k);
      g.strokeStyle = g.fillStyle = LINE; g.lineCap = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${type}px "Uburoom Sans", sans-serif`;
      const dashed = (...lines) => { g.save(); g.globalAlpha = .65; g.lineWidth = Math.max(1, 2 * k); g.setLineDash([7 * k, 6 * k]); g.beginPath(); for (const [a, b, c, d] of lines) { g.moveTo(a, b); g.lineTo(c, d); } g.stroke(); g.restore(); };
      function arrow(ax, ay, bx, by) {
        const long = Math.hypot(bx - ax, by - ay), turn = Math.atan2(by - ay, bx - ax);
        if (long < 2 * head) return;
        g.lineWidth = thick; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
        for (const [x, y, a] of [[ax, ay, turn + Math.PI], [bx, by, turn]]) { g.beginPath(); g.moveTo(x, y); for (const way of [-1, 1]) g.lineTo(x - head * Math.cos(a + way * 24 * DEGREE), y - head * Math.sin(a + way * 24 * DEGREE)); g.fill(); }
      }
      function tag(key, x, y) {
        const text = String(value(key)), high = 46 * k, wide = g.measureText(text).width + 32 * k, on = lit === key, edge = area.x + area.w - wide / 2 - 4;
        // Against the edge of a small drawing, a corner's goes under its grip.
        if (x > edge) { x = edge; if (key === 'rink.corner') y += 16 * k; } else x = Math.max(x, area.x + wide / 2 + 4);
        tags.push({ key, x, y, w: wide, h: high });
        stamp(g, x, y, wide, high, on ? '#2fbf9b' : '#0a2a24', 9 * k, 6 * k);
        g.fillStyle = '#fff'; g.fillText(text, x, y + type * .06); g.fillStyle = LINE;
      }
      // Width above the rink and height beside it.
      const top = r.y - 52 * k, left = Math.min(goals[0].out, r.x) - 58 * k, tick = 16 * k;
      dashed([r.x, r.y + r.corner * CORNER, r.x, top - tick], [x1, r.y + r.corner * CORNER, x1, top - tick], [r.x + r.corner * CORNER, r.y, left - tick, r.y], [r.x + r.corner * CORNER, y1, left - tick, y1]);
      arrow(r.x, top, x1, top); arrow(left, r.y, left, y1);
      tag('rink.width', cx, top); tag('rink.height', left, cy);
      // Each goal's opening. Without room outside, it is in the mouth and only up while goals are what you are changing.
      for (const goal of goals) {
        const key = linkedGoal(goal.end, 'width'), out = goal.out + goal.way * 55 * k;
        if (!goal.end && editor.linked) continue;
        if (area.roomy && goal.end) { dashed([goal.out, goal.top, out + goal.way * tick, goal.top], [goal.out, goal.bottom, out + goal.way * tick, goal.bottom]); arrow(out, goal.top, out, goal.bottom); tag(key, out, (goal.top + goal.bottom) / 2); }
        else if (tab === 'Goals' || lit?.startsWith('goals.')) { const x = (goal.edge + goal.out) / 2; arrow(x, goal.top, x, goal.bottom); tag(key, x, goal.bottom + 36 * k); }
      }
      // The corner's own arc.
      if (r.corner > 4) { g.strokeStyle = lit === 'rink.corner' ? '#2fbf9b' : LINE; g.lineWidth = 6 * k; g.beginPath(); g.arc(x1 - r.corner, y1 - r.corner, r.corner, 0, Math.PI / 2); g.stroke(); g.strokeStyle = LINE; }
      if (area.roomy || tab !== 'Goals') tag('rink.corner', x1 - r.corner * CORNER + 66 * k, y1 - r.corner * CORNER + 32 * k);
      // Ubus you can move: marked all together on their own tab, and the one under the pointer.
      const held = (grabbed?.part ?? over)?.ubu;
      if (held || tab === 'Rosters') for (const p of ubus()) {
        const on = held && p.slot === held.slot && p.team === held.team;
        if (!on && tab !== 'Rosters') continue;
        g.save(); g.lineWidth = (on ? 5 : 3) * k; if (!on) g.setLineDash([9 * k, 8 * k]); else g.strokeStyle = CREAM;
        g.beginPath(); g.arc(p.x, p.y, p.r + 9 * k, 0, 2 * Math.PI); g.stroke(); g.restore();
      }
      const live = grabbed?.part ?? over, size = Math.max(19, 36 * k);
      for (const part of grips) { const big = live?.id === part.id && live.goal?.end === part.goal?.end ? 1.18 : 1; stamp(g, part.x, part.y, size * big, size * big, CREAM, 10 * k, Math.max(3, 6 * k)); }
    }

    $('rules-close').onclick = () => close();
    $('rules-done').onclick = () => close(true);
    return { redraw: drawMarks };
  }
  return { create };
})();
