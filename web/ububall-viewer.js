'use strict';
// The viewer controls one non-live theater session. It never drives export or tournament clocks.
const ububallViewer = (() => {
  function open({ $, session: th, gameUi, statsController, theaterController: theater, P, draw }) {
    const { replay, starts, total, seat } = th, { turns } = replay;
    const { seekReplay, updateReplayBar, replayClock } = theater;
    const lifetime = new AbortController(), { signal } = lifetime;
    const on = (el, type, fn) => el.addEventListener(type, fn, { signal });
    const click = (id, fn) => on($(id), 'click', fn);
    const pressed = (id, value) => $(id).setAttribute('aria-pressed', String(value));
    const body = document.body, stage = document.querySelector('.stadium-stage-area');
    const range = $('replay-seek'), marks = $('replay-marks'), room = $('film-room');
    const nearby = $('viewer-nearby'), preview = $('viewer-preview'), list = $('film-list');
    const compact = matchMedia('(max-width: 900px), (max-height: 540px)');
    const low = matchMedia('(orientation: landscape) and (max-height: 600px)');
    const at = () => starts[th.index] + th.tick;
    const prefs = { ball: $('replay-trails').getAttribute('aria-pressed') === 'true', clean: false, film: false };
    try { Object.assign(prefs, JSON.parse(localStorage.getItem('ububall.viewer'))); } catch {}
    function store() {
      try { localStorage.setItem('ububall.viewer', JSON.stringify(prefs)); } catch {}
    }
    let plays = [], rows = [], focus = null, selected = null, caption = null;
    let drag = null, idle, toast, lastTap, reel = false, loaded = false;
    let finished = false, cinema = false;
    const name = e => e.actor == null ? th.names[e.team] || 'Full time' : th.entries[e.actor].model.parts.fullName;
    const title = p => p.e.type === 'Goal' && p.title === 'Goal' && p.e.label && p.e.label !== 'GOAL'
      ? p.e.label.toLowerCase().replace(/^./, s => s.toUpperCase()).replace(/!$/, '') : p.title;
    const hideMenu = id => { if ($(id).matches(':popover-open')) $(id).hidePopover(); };
    const note = text => {
      clearTimeout(toast);
      $('viewer-note').textContent = text;
      $('viewer-note').hidden = false;
      toast = setTimeout(() => { $('viewer-note').hidden = true; }, 2000);
    };
    function pause() {
      if (!th.paused) $('replay-play').click();
    }
    function clearLoop() {
      th.loop = null;
      reel = false;
    }
    function jump(tick, index = null, play = false) {
      clearLoop();
      focus = null;
      th.paused = !play;
      seekReplay(tick, th, index);
      wake();
    }
    function step(dir) {
      const k = Math.max(0, Math.min(turns.length - 1, th.index + dir));
      jump(starts[k], k, !th.paused);
    }
    function loopTurn() {
      if (th.loop) { clearLoop(); updateReplayBar(); return; }
      const i = th.index;
      jump(starts[i], i, true);
      th.loop = { first: i, last: i, start: starts[i], end: starts[i] + turns[i].ticks };
      updateReplayBar();
    }
    function sequence(p) {
      const { e } = p;
      const { start, first } = ububallAnalysis.leadIn(replay, th.stats.trails, e);
      const last = e.turnIndex;
      return { start, first, last, end: Math.min(starts[last] + turns[last].ticks, e.tick + Math.round(.65 / P.DT)), play: p };
    }
    function watch(p, loop = false, highlights = false) {
      if (!p) return;
      const span = sequence(p);
      focus = p;
      th.paused = false;
      reel = highlights;
      th.loop = loop ? span : null;
      if (compact.matches && !room.hidden) showRoom(false);
      seekReplay(span.start, th, span.first);
      wake();
    }
    function again() {
      const p = current();
      if (p) watch(p, !!th.loop?.play);
      else jump(starts[th.index], th.index, true);
    }
    function toggleSequence() {
      const p = current() || selected;
      if (th.loop?.play) { clearLoop(); updateReplayBar(); }
      else if (p) watch(p, true);
    }
    function move(dir) {
      const idx = focus ? plays.indexOf(focus) + dir : dir > 0
        ? plays.findIndex(p => p.e.tick > at()) : plays.findLastIndex(p => p.e.tick < at());
      watch(plays[idx] || plays[dir > 0 ? 0 : plays.length - 1]);
    }
    function current() {
      if (focus) return focus;
      const group = byTurn.get(th.index);
      return group?.find(p => p.e.tick >= at()) || group?.at(-1);
    }
    function choose(p, scroll = true) {
      if (p === selected) return;
      if (selected) rows[plays.indexOf(selected)]?.setAttribute('aria-pressed', 'false');
      selected = p;
      if (!p) return;
      const row = rows[plays.indexOf(p)];
      row.setAttribute('aria-pressed', 'true');
      if (scroll && !room.hidden) list.scrollTop = row.offsetTop - (list.clientHeight - row.clientHeight) / 2;
    }
    function showRoom(open) {
      room.hidden = !open;
      body.toggleAttribute('data-film', open);
      $('replay-moments').setAttribute('aria-expanded', String(open));
      if (!compact.matches) { prefs.film = open; store(); }
      if (open) {
        if (compact.matches) pause();
        const p = selected;
        if (p) {
          const row = rows[plays.indexOf(p)];
          list.scrollTop = row.offsetTop - (list.clientHeight - row.clientHeight) / 2;
        }
      }
      wake();
    }
    function rowFor(p, mini = false) {
      const b = document.createElement('button'), e = p.e;
      b.className = 'film-row';
      b.type = 'button';
      b.dataset.team = e.team;
      const label = document.createElement('span'), turn = document.createElement('small'), clock = document.createElement('span');
      const action = document.createElement('b'), actor = document.createElement('span');
      action.textContent = title(p);
      actor.textContent = name(e);
      label.append(action, actor);
      turn.textContent = 'T' + e.turn;
      clock.textContent = replayClock(e.tick);
      if (!mini) {
        const score = document.createElement('b');
        score.textContent = p.scores.join(' – ');
        clock.prepend(score);
      }
      b.append(turn);
      if (e.actor != null) b.append(ubuRender.spriteImg(th.entries[e.actor].model, 'film-face', 64));
      else b.append(gameUi.icon('world'));
      b.append(label, clock);
      b.onclick = () => { hideMenu('viewer-nearby'); watch(p); };
      return b;
    }
    const byTurn = new Map(), assists = new Map();
    function ready() {
      if (loaded || signal.aborted) return;
      loaded = true;
      const winner = replay.final?.winner == null ? null : replay.final.winner ^ seat;
      plays = ububallResults.keyPlays(replay, th.stats, winner).reverse();
      for (const e of th.stats.events) {
        if (e.type === 'Assist') assists.set(e.tick, name(e));
        if (e.type === 'Foul') plays.push({ e, title: 'Yellow card', scores: seat ? [...turns[e.turnIndex].scores].reverse() : turns[e.turnIndex].scores });
      }
      plays.sort((a, b) => a.e.tick - b.e.tick);
      for (const p of plays) {
        if (!byTurn.has(p.e.turnIndex)) byTurn.set(p.e.turnIndex, []);
        byTurn.get(p.e.turnIndex).push(p);
      }
      rows = plays.map(p => rowFor(p));
      list.replaceChildren(...rows);
      room.querySelector('.film-tools').hidden = !plays.length;
      drawMarks();
      updateReplayBar();
    }
    function drawMarks() {
      const width = marks.clientWidth;
      if (!width || !loaded) return;
      const fragment = document.createDocumentFragment(), groups = [];
      let last = 0;
      for (const tick of starts) {
        const x = tick * width / total;
        if (x - last < 6 || x > width - 5) continue;
        const line = document.createElement('span');
        line.style.left = x + 'px';
        fragment.append(line);
        last = x;
      }
      const space = matchMedia('(pointer:coarse)').matches ? 44 : 26;
      for (const p of plays) {
        const x = Math.max(space / 2, Math.min(width - space / 2, p.e.tick / total * width));
        if (groups.length && x - groups.at(-1).x < space) groups.at(-1).items.push(p);
        else groups.push({ x, items: [p] });
      }
      for (const { x, items } of groups) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'viewer-mark';
        b.style.left = x + 'px';
        b.style.width = space + 'px';
        const desc = items.map(p => 'T' + p.e.turn + ' · ' + title(p) + ' · ' + name(p)).join(', ');
        b.title = desc;
        b.setAttribute('aria-label', desc);
        for (const { e } of items.slice(0, 3)) {
          const dot = document.createElement('i');
          dot.dataset.type = e.type;
          dot.dataset.team = e.team;
          b.append(dot);
        }
        b.onclick = () => {
          if (items.length === 1) return watch(items[0]);
          pause();
          nearby.replaceChildren(...items.map(p => rowFor(p, true)));
          nearby.showPopover();
          gameUi.place(nearby, b, x > width / 2 ? 'end' : 'start');
        };
        fragment.append(b);
      }
      marks.replaceChildren(fragment);
    }
    const resize = new ResizeObserver(drawMarks);
    resize.observe(marks);
    function failed() {
      list.textContent = 'Moments unavailable. Open Stats to retry.';
    }
    function clip(p) {
      const i = p?.e.turnIndex ?? th.index;
      // A .ububall clip contains complete turns, even when playback starts partway through one.
      return ububallReplay.clip(replay, p ? sequence(p).first : i, i, (p ? title(p) + ' · ' : '') + 'Turn ' + turns[i].turn);
    }
    async function save(p) {
      hideMenu('replay-export-menu');
      try {
        await statsController.saveClip(clip(p));
        if (!signal.aborted) note('Clip saved to Replays');
      } catch (error) { if (!signal.aborted) note(error.message); }
    }
    function exportClip(p) {
      hideMenu('replay-export-menu');
      pause();
      theater.openExport($('replay-export-video').hidden ? 'replay' : 'video', clip(p));
    }
    function gameLog(p) {
      pause();
      statsController.openMatchStats('replay', 'log', null, null, p?.e.type ? p.e : null);
    }

    // The preview reads the worker's 30 Hz samples. Only releasing a drag seeks the simulation.
    function previewAt(tick) {
      const { trails, simLayout, rink } = th.stats || {};
      const k = Math.max(0, starts.findLastIndex(s => s <= tick));
      preview.hidden = false;
      preview.style.setProperty('--position', (100 * tick / total) + '%');
      preview.lastElementChild.textContent = 'Turn ' + turns[k].turn + '  ·  ' + replayClock(tick);
      const canvas = preview.firstElementChild, trail = trails?.[k];
      canvas.hidden = !trail;
      if (!trail) return;
      const ctx = canvas.getContext('2d'), { samples, startTick } = trail;
      const stride = simLayout.total * 2;
      const offset = Math.min(samples.length - stride, Math.round((tick - startTick) / 8) * stride);
      const w = rink.right - rink.left, h = rink.bottom - rink.top;
      const scale = Math.min(328 / w, 196 / h);
      ctx.resetTransform();
      ctx.clearRect(0, 0, 360, 216);
      ctx.translate(180, 108);
      ctx.scale(seat ? -scale : scale, seat ? -scale : scale);
      ctx.translate(-rink.cx, -rink.cy);
      ctx.fillStyle = '#2b303a'; ctx.strokeStyle = '#505868'; ctx.lineWidth = 4 / scale;
      ctx.beginPath(); ctx.roundRect(rink.left, rink.top, w, h, rink.corner); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(rink.cx, rink.cy, h / 7, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < simLayout.total; i++) {
        ctx.fillStyle = i === simLayout.ball ? '#fff' : i >= simLayout.skaters ? '#999' :
          (Number(i >= simLayout.counts[0]) ^ seat) ? '#c678ea' : '#f2d353';
        ctx.beginPath();
        ctx.arc(samples[offset + 2 * i], samples[offset + 2 * i + 1], (i === simLayout.ball ? 6 : 10) / scale, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    function scrub(e) {
      const r = range.getBoundingClientRect();
      previewAt(drag ? +range.value : Math.round(total * Math.max(0, Math.min(1, (e.clientX - r.left - 9) / (r.width - 18)))));
    }
    on(range, 'pointerdown', e => {
      drag = { paused: th.paused };
      pause();
      range.setPointerCapture(e.pointerId);
      scrub(e);
    });
    on(range, 'pointermove', scrub);
    on(range, 'pointerleave', () => { if (!drag) preview.hidden = true; });
    on(range, 'input', () => {
      if (!drag) return jump(+range.value, null, !th.paused);
      previewAt(+range.value);
      progress(+range.value);
    });
    on(range, 'lostpointercapture', () => {
      if (!drag) return;
      const { paused } = drag;
      drag = null;
      preview.hidden = true;
      jump(+range.value, null, !paused);
    });
    function wake() {
      clearTimeout(idle);
      body.removeAttribute('data-viewer-idle');
      if ((!cinema && !low.matches) || th.paused || !room.hidden) return;
      idle = setTimeout(() => {
        if (!th.paused && room.hidden && !document.querySelector('dialog[open], :popover-open') &&
          !document.querySelector('.replay-bar :focus-visible')) body.setAttribute('data-viewer-idle', '');
        else if (!th.paused) wake();
      }, 2600);
    }
    function setCinema(value) {
      cinema = value;
      if (cinema && !room.hidden) {
        room.hidden = true;
        body.removeAttribute('data-film');
        $('replay-moments').setAttribute('aria-expanded', 'false');
      }
      body.toggleAttribute('data-cinema', value);
      body.toggleAttribute('data-clean-score', value && !!prefs.clean);
      pressed('viewer-cinema', value);
      $('option-cinema').textContent = value ? 'Leave cinema' : 'Cinema';
      wake();
    }
    function layout() {
      showRoom(!compact.matches && !cinema && !!prefs.film);
      drawMarks();
    }
    on(low, 'change', wake);
    on(compact, 'change', layout);
    on(document, 'pointermove', wake);
    on(document, 'pointerdown', wake);
    on(document, 'keydown', e => {
      wake();
      if (document.querySelector('dialog[open], :popover-open')) return;
      if (e.key === 'Escape' && (cinema || !room.hidden)) {
        e.preventDefault();
        if (cinema) setCinema(false);
        else showRoom(false);
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, textarea')) return;
      if (e.key === ',' || e.key === '.') frame(e.key === ',' ? -1 : 1);
      if (e.key === '[' || e.key === ']') move(e.key === '[' ? -1 : 1);
    });
    on(stage, 'pointerup', e => {
      if (e.pointerType !== 'touch' || !e.isPrimary || e.target.closest('button')) return;
      const now = performance.now(), r = stage.getBoundingClientRect();
      const dir = e.clientX < r.left + r.width / 2 ? -1 : 1;
      if (lastTap && now - lastTap.time < 320 && lastTap.dir === dir && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 52) {
        step(dir);
        lastTap = null;
      } else lastTap = { time: now, dir, x: e.clientX, y: e.clientY };
    });
    const frame = dir => jump(at() + dir * Math.round(1 / (60 * P.DT)));
    function openTools(id, anchor) {
      pause();
      const menu = $(id);
      menu.showPopover();
      gameUi.place(menu, anchor, 'end');
    }
    function labelTake() { $('take-turn').textContent = 'Start of turn ' + turns[th.index].turn; }
    click('film-take', () => {
      if (!selected) return;
      const k = selected.e.turnIndex;
      jump(starts[k], k);
      labelTake();
      openTools('replay-take-over-menu', $('film-take'));
    });
    click('replay-take-over', () => {
      hideMenu('replay-options');
      labelTake();
      openTools('replay-take-over-menu', $('replay-more'));
    });
    click('viewer-back', () => $('replay-exit').click());
    click('replay-moments', () => { setCinema(false); showRoom(room.hidden); });
    click('film-close', () => showRoom(false));
    click('film-save', () => save(selected));
    click('film-export', () => exportClip(selected));
    click('film-log', () => {
      if (compact.matches) showRoom(false);
      gameLog(selected);
    });
    click('viewer-log', () => gameLog());
    click('viewer-save', () => save(current()));
    click('viewer-export', () => exportClip(current()));
    click('replay-more', pause);
    click('replay-export-open', pause);
    click('option-share', () => {
      hideMenu('replay-options');
      openTools('replay-export-menu', $('replay-more'));
    });
    click('viewer-cinema', () => setCinema(!cinema));
    click('option-cinema', () => setCinema(!cinema));
    click('viewer-clean', () => {
      prefs.clean = !prefs.clean;
      store(); pressed('viewer-clean', prefs.clean);
      setCinema(cinema);
    });
    click('replay-ball', () => {
      prefs.ball = !prefs.ball;
      pressed('replay-ball', prefs.ball);
      th.guide.ballTrail = prefs.ball;
      store(); draw();
    });
    click('viewer-loop', loopTurn);
    click('option-turn', loopTurn);
    for (const id of ['viewer-earlier', 'moment-prev']) click(id, () => move(-1));
    for (const id of ['viewer-later', 'moment-next']) click(id, () => move(1));
    for (const id of ['viewer-again', 'option-again']) click(id, again);
    for (const id of ['film-loop', 'option-loop']) click(id, toggleSequence);
    click('frame-prev', () => frame(-1));
    click('frame-next', () => frame(1));
    on($('replay-options'), 'click', e => {
      const b = e.target.closest('button');
      if (b && !b.matches('.replay-toggle, #viewer-clean, #replay-take-over, #frame-prev, #frame-next')) hideMenu('replay-options');
    });
    on($('replay-speed'), 'change', () => { prefs.speed = th.speed; store(); });
    click('finish-again', () => jump(0, 0, true));
    click('finish-moments', () => watch(plays[0], false, true));
    click('finish-stats', () => $('replay-stats').click());
    click('finish-back', () => $('replay-exit').click());
    function progress(value) {
      range.parentElement.style.setProperty('--played', 100 * value / total + '%');
    }
    let wasPaused, lastIndex = -1, lastLoop, lastTick = -1;
    function update(tick) {
      if (signal.aborted) return;
      th.guide.ballTrail = prefs.ball;
      if (th.paused !== wasPaused) { wasPaused = th.paused; wake(); }
      if (lastLoop !== th.loop || lastTick < 0) {
        lastLoop = th.loop;
        pressed('viewer-loop', !!th.loop);
        pressed('option-turn', !!th.loop);
        pressed('film-loop', !!th.loop?.play);
        pressed('option-loop', !!th.loop?.play);
        $('viewer-loop').querySelector('span').textContent = th.loop?.play ? 'Loop sequence' : 'Loop turn';
      }
      if (lastTick !== tick) {
        lastTick = tick;
        if (!drag) progress(tick);
        range.setAttribute('aria-valuetext', replayClock(tick) + ', turn ' + turns[th.index].turn);
      }
      const moved = lastIndex !== th.index;
      if (moved) {
        lastIndex = th.index;
        $('viewer-turn').textContent = 'Turn ' + turns[th.index].turn + ' / ' + turns.at(-1).turn;
      }
      if (focus && !th.loop && (th.index > focus.e.turnIndex || tick > focus.e.tick + 1 / P.DT)) {
        if (reel && focus !== plays.at(-1)) {
          const next = plays[plays.indexOf(focus) + 1];
          // Let the current simulation frame finish before seeking to the next highlight.
          reel = false;
          queueMicrotask(() => { if (!signal.aborted) watch(next, false, true); });
          return;
        }
        focus = null;
      }
      const p = current();
      const changed = p !== caption;
      if (changed) {
        caption = p;
        const label = $('viewer-event');
        label.dataset.team = p?.e.team;
        const assist = p?.e.type === 'Goal' && assists.get(p.e.tick);
        label.textContent = p ? title(p) + ' · ' + name(p.e) : '';
        if (assist) {
          const text = document.createElement('span');
          text.textContent = ' · Assist by ' + assist;
          label.append(text);
        }
      }
      if (p || !selected || changed || moved) {
        choose(p || plays.find(item => item.e.tick >= tick) || plays.at(-1));
      }
      const end = tick === total && th.paused && !th.loop;
      if (finished !== end) {
        finished = end;
        if (end) {
          $('viewer-note').hidden = true;
          $('finish-title').textContent = (replay.final ? 'Final' : 'End of replay') + '  ·  ' + th.scores.join(' – ');
          $('finish-back').textContent = $('replay-exit').textContent;
        }
        $('viewer-finish').hidden = !end;
      }
    }
    function dispose() {
      lifetime.abort();
      resize.disconnect();
      clearTimeout(idle);
      clearTimeout(toast);
      for (const attr of ['data-film', 'data-viewer-idle', 'data-cinema', 'data-clean-score']) body.removeAttribute(attr);
      for (const el of [room, preview, $('viewer-note'), $('viewer-finish')]) el.hidden = true;
      for (const id of ['viewer-nearby', 'replay-options', 'replay-export-menu', 'replay-take-over-menu']) hideMenu(id);
      for (const el of [nearby, marks, list, $('viewer-event')]) el.replaceChildren();
      range.parentElement.style.removeProperty('--played');
    }
    if ([.25, .5, 1, 2, 4].includes(prefs.speed)) {
      $('replay-speed').value = prefs.speed;
      $('replay-speed').dispatchEvent(new Event('change'));
    }
    pressed('viewer-clean', prefs.clean);
    pressed('replay-ball', prefs.ball);
    list.textContent = 'Reading plays…';
    room.querySelector('.film-tools').hidden = true;
    setCinema(false);
    layout();
    // The archive hands us its precomputed stats before the next paint.
    requestAnimationFrame(() => { if (!signal.aborted) statsController.prepareViewer(th); });
    return { ready, failed, dispose, update, jump, step, get scrubbing() { return !!drag; } };
  }
  return { open };
})();
