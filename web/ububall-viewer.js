'use strict';
// The theater (docs/rink-stage.md, decision 21): one recording on the main rink, with the whole of it along a strip of film
// underneath. A match watched live, a video being made and the newspaper's pictures keep their own clocks.
const ububallViewer = (() => {
  const { keyPlays, leadIn, clipOf, playName } = ububallAnalysis;
  // Every goal has the last frame of its turn to itself. The rest of the film is shared out, so the frames cover about as
  // long as each other.
  function cut({ turns }, starts, total, room) {
    const strips = [], strip = (start, end, goal) => { if (end > start) strips.push({ start, end, goal, frames: 1 }); };
    let from = 0;
    turns.forEach((turn, k) => {
      if (!turn.goal) return;
      strip(from, starts[k]);
      strip(starts[k], from = starts[k] + turn.ticks, k);
    });
    strip(from, total);
    const each = s => (s.end - s.start) / s.frames;
    for (let n = strips.length; n && n < room; n++) strips.reduce((a, b) => each(b) > each(a) ? b : a).frames++;
    return strips.flatMap(s => Array.from({ length: s.frames }, (_, i) =>
      ({ start: s.start + i * each(s), end: s.start + (i + 1) * each(s), goal: i === s.frames - 1 ? s.goal : undefined })));
  }

  function open({ $, session: th, gameUi, statsController, replays, theaterController: theater, P, draw, dress, openSettings }) {
    const { replay, starts, total } = th, { turns } = replay, { seekReplay, updateReplayBar, replayClock } = theater, { body } = document;
    const lifetime = new AbortController(), { signal } = lifetime;
    const on = (el, type, fn) => el.addEventListener(type, fn, { signal }), click = (id, fn) => on($(id), 'click', fn);
    const pressed = (id, value) => $(id).setAttribute('aria-pressed', String(value));
    const stage = document.querySelector('.stadium-stage-area'), finger = matchMedia('(pointer: coarse)'), low = matchMedia('(orientation: landscape) and (max-height: 600px)');
    const at = () => starts[th.index] + th.tick, turnOf = tick => Math.max(0, starts.findLastIndex(start => start <= tick));
    const prefs = { ball: $('replay-trails').getAttribute('aria-pressed') === 'true', clean: false };
    try { Object.assign(prefs, JSON.parse(localStorage.getItem('ububall.viewer'))); } catch {}
    function store() { try { localStorage.setItem('ububall.viewer', JSON.stringify(prefs)); } catch {} }

    // ---- The film. It fills the gate, or runs through it under a playhead that stays put. ----
    const film = $('film'), gate = film.querySelector('.film-gate'), reel = gate.firstElementChild, [holes, veil] = ['.film-holes', '.film-veil'].map(part => film.querySelector(part));
    const head = $('film-head'), tag = head.firstElementChild, peek = $('film-peek');
    const VIEW = 225; // How much of the rink a frame shows, top to bottom.
    let frames = [], wide = 0, long = 0, tall = 0, placed = 0;
    const running = () => long > wide + 1;
    function along(tick) {
      const i = Math.max(0, frames.findLastIndex(f => f.start <= tick)), f = frames[i];
      return f ? (i + Math.min(1, (tick - f.start) / (f.end - f.start))) / frames.length : 0;
    }
    function tickAt(part) {
      const p = Math.max(0, Math.min(1, part)) * frames.length, i = Math.min(frames.length - 1, Math.floor(p)), f = frames[i];
      return Math.round(f.start + (f.end - f.start) * (p - i));
    }
    function lay() {
      const height = gate.clientHeight, step = height * .9;
      wide = gate.clientWidth;
      if (!wide || !height) return;
      // A finger pulls a long film along. A mouse points anywhere on it, so the whole match is in view.
      const fits = Math.floor(wide / step), next = cut(replay, starts, total, finger.matches ? Math.max(fits, Math.min(24, Math.round(total * P.DT / 4))) : fits);
      long = Math.max(wide, next.length * step);
      film.toggleAttribute('data-runs', running());
      reel.style.cssText = `width: ${long}px; padding-inline: ${running() ? wide / 2 : 0}px`;
      if (next.length !== frames.length || Math.abs(height / tall - 1) > .25) {
        [frames, tall] = [next, height];
        reel.replaceChildren(...frames.map(frame => {
          frame.el = document.createElement('div');
          frame.el.className = 'film-frame';
          return frame.el;
        }));
        void develop();
      }
      place(drag ? drag.tick : at());
    }
    // The pictures come from the positions sampled for the stats, a frame at a time while nothing else needs doing.
    const quiet = () => new Promise(done => window.requestIdleCallback ? requestIdleCallback(done, { timeout: 120 }) : setTimeout(done, 16));
    async function develop() {
      if (!loaded || !frames.length) return;
      const roll = frames, sharp = Math.min(2, devicePixelRatio || 1), h = Math.round(tall * sharp), w = Math.round(long / frames.length * sharp), scale = h / VIEW;
      for (const frame of roll) if (frame.goal != null) frame.el.append(faceOf(frame.goal));
      const camera = theater.createPhotographer(replay, 64), { crop, session } = camera;
      try {
        await camera.ready;
        camera.size(Math.round(crop.w * scale));
        for (const { start, end, goal, el } of roll) {
          await quiet();
          if (signal.aborted || roll !== frames) return;
          const rink = camera.glance(goal == null ? (start + end) / 2 : end, th.stats.trails), ball = session.bodies[session.layout.ball];
          const picture = Object.assign(document.createElement('canvas'), { width: w, height: h });
          const [x, y] = [[ball.x - crop.x, w, rink.width], [ball.y - crop.y, h, rink.height]].map(([middle, side, all]) => Math.max(0, Math.min(all - side, middle * scale - side / 2)));
          picture.getContext('2d').drawImage(rink, x, y, w, h, 0, 0, w, h);
          el.prepend(picture);
        }
      } finally { camera.dispose(); }
    }
    // Whoever scored. It plays their goal.
    function faceOf(turn) {
      const p = plays.find(({ e }) => e.type === 'Goal' && e.turnIndex === turn), button = document.createElement('button');
      button.type = 'button';
      button.className = 'film-goal';
      button.dataset.team = p.e.team;
      button.ariaLabel = `Turn ${p.e.turn}, ${playName(p)}, ${name(p.e)}`;
      if (p.e.actor != null) button.append(ubuRender.spriteImg(th.entries[p.e.actor].model, '', 128));
      on(button, 'click', () => watch(p));
      return button;
    }
    // Under the playhead: `tick`. `tagged` is the turn its tag says.
    let tagged = -1;
    function place(tick) {
      const part = along(tick), x = running() ? wide / 2 : part * wide;
      if (running()) {
        placed = part * long;
        if (Math.abs(gate.scrollLeft - placed) > .2) gate.scrollLeft = placed;
        slide(placed);
      } else slide(0);
      veil.style.transform = `scaleX(${1 - x / wide})`;
      head.style.transform = `translateX(${x}px)`;
      const k = turnOf(tick);
      if (k !== tagged) { tagged = k; tag.textContent = 'T' + turns[k].turn; }
    }
    // The holes go along with a film that runs.
    function slide(by) { holes.style.transform = `translateX(${-(by % (tall * 34 / 79))}px)`; }

    // ---- Pulling it by hand. The rink follows, and the recording picks up where it is let go. A mouse lets go when its
    // button is up. A finger scrolls a long film itself, so that is let go once the finger is off it and it has stopped. ----
    let drag = null, asked = 0, settled = 0, touching = false;
    function hold(event) {
      drag = { x: event?.clientX, from: placed, paused: drag ? drag.paused : th.paused, tick: at(), moved: false, mouse: Boolean(event) && event.pointerType !== 'touch' };
      pause();
      peek.hidden = true;
    }
    function pull(tick) {
      drag.moved = true;
      drag.tick = tick;
      place(tick);
      asked ||= requestAnimationFrame(() => {
        asked = 0;
        if (drag && loaded && !signal.aborted) theater.glimpse(drag.tick, th.stats.trails, th);
      });
    }
    function letGo() {
      if (!drag) return;
      const { tick, paused, moved } = drag;
      drag = null;
      if (moved) jump(tick, null, !paused); else if (!paused) $('replay-play').click();
    }
    function settle() {
      clearTimeout(settled);
      if (drag && !drag.mouse && !touching) settled = setTimeout(letGo, 160);
    }
    const partAt = x => { const { left } = gate.getBoundingClientRect(); return running() ? (placed + x - left - wide / 2) / long : (x - left) / wide; };
    on(gate, 'pointerdown', event => {
      if (event.button) return;
      hold(event);
      if (!event.target.closest('.film-goal') && !running()) pull(tickAt(partAt(event.clientX)));
    });
    on(gate, 'pointermove', event => {
      if (!drag) {
        if (event.pointerType !== 'mouse' || !wide) return;
        const { left } = film.getBoundingClientRect(), k = turnOf(tickAt(partAt(event.clientX)));
        peek.hidden = k === tagged;
        peek.textContent = 'T' + turns[k].turn;
        peek.style.transform = `translateX(${event.clientX - left}px)`;
        return;
      }
      if (!drag.moved && Math.abs(event.clientX - drag.x) < 5 || running() && event.pointerType !== 'mouse') return;
      if (!gate.hasPointerCapture(event.pointerId)) gate.setPointerCapture(event.pointerId);
      pull(tickAt(running() ? (drag.from + drag.x - event.clientX) / long : partAt(event.clientX)));
    });
    on(gate, 'pointerup', event => {
      if (drag && !drag.moved && !event.target.closest('.film-goal')) Object.assign(drag, { tick: tickAt(partAt(event.clientX)), moved: true });
      letGo();
    });
    on(gate, 'pointercancel', () => { if (drag?.mouse) letGo(); else settle(); });
    on(gate, 'pointerleave', () => { peek.hidden = true; });
    for (const type of ['touchstart', 'touchend', 'touchcancel']) gate.addEventListener(type, event => { touching = event.targetTouches.length > 0; settle(); }, { signal, passive: true });
    on(gate, 'scroll', () => {
      if (!running() || Math.abs(gate.scrollLeft - placed) < 1.5) return;
      if (!drag) hold();
      placed = gate.scrollLeft;
      pull(tickAt(placed / long));
      settle();
    });
    on(gate, 'scrollend', () => { if (drag?.moved && !drag.mouse && !touching) letGo(); });

    // ---- What happened in it, once the stats have been counted ----
    const byTurn = new Map(), name = e => e.actor == null ? th.names[e.team] : th.entries[e.actor].model.parts.fullName;
    let plays = [], loaded = false;
    function ready() {
      if (loaded || signal.aborted) return;
      loaded = true;
      plays = keyPlays(replay, th.stats).reverse();
      for (const p of plays) byTurn.set(p.e.turnIndex, [...byTurn.get(p.e.turnIndex) || [], p]);
      void develop();
    }

    // ---- Moving through it. `focus` is the play being watched, and `reel` goes on to the next one after it. ----
    let focus = null, inReel = false;
    function pause() { if (!th.paused) $('replay-play').click(); }
    function clearLoop() { th.loop = null; inReel = false; }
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
    const frame = dir => jump(at() + dir * Math.round(1 / (60 * P.DT)));
    function sequence({ e }) {
      const { start, first } = leadIn(replay, th.stats.trails, e), last = e.turnIndex;
      return { start, first, last, end: Math.min(starts[last] + turns[last].ticks, e.tick + Math.round(.65 / P.DT)) };
    }
    function watch(p, loop = false, highlights = false) {
      if (!p) return;
      const span = sequence(p);
      focus = p;
      th.paused = false;
      inReel = highlights;
      th.loop = loop ? span : null;
      seekReplay(span.start, th, span.first);
      wake();
    }
    function current() {
      if (focus) return focus;
      const here = byTurn.get(th.index);
      return here?.find(p => p.e.tick >= at()) || here?.at(-1);
    }
    function again() {
      const p = current();
      if (p) watch(p, Boolean(th.loop)); else jump(starts[th.index], th.index, true);
    }
    function loop() {
      if (th.loop) { clearLoop(); updateReplayBar(); return; }
      const p = current(), k = th.index;
      if (p) { watch(p, true); return; }
      jump(starts[k], k, true);
      th.loop = { first: k, last: k, start: starts[k], end: starts[k] + turns[k].ticks };
      updateReplayBar();
    }
    function move(dir) {
      const next = focus ? plays.indexOf(focus) + dir : dir > 0 ? plays.findIndex(p => p.e.tick > at()) : plays.findLastIndex(p => p.e.tick < at());
      watch(plays[next] || plays.at(dir > 0 ? 0 : -1));
    }

    // ---- Keeping a play ----
    let toast = 0;
    function note(text) {
      clearTimeout(toast);
      $('viewer-note').textContent = text;
      $('viewer-note').hidden = false;
      toast = setTimeout(() => { $('viewer-note').hidden = true; }, 2000);
    }
    function clip() {
      const p = current();
      return p ? clipOf(replay, th.stats, { ...p, title: playName(p) }) : ububallReplay.clip(replay, th.index, th.index, 'Turn ' + turns[th.index].turn);
    }
    async function save() {
      try {
        await replays.save(clip());
        if (!signal.aborted) note('Clip saved to Replays');
      } catch (error) { if (!signal.aborted) note(error.message); }
    }

    // ---- Cinema: the controls leave the rink alone until the pointer moves. A sideways phone is always like that. ----
    let cinema = false, idle = 0;
    function wake() {
      clearTimeout(idle);
      body.removeAttribute('data-viewer-idle');
      if ((!cinema && !low.matches) || th.paused || drag) return;
      idle = setTimeout(() => {
        if (th.paused) return;
        if (document.querySelector('dialog[open], :popover-open, #replay-bar :focus-visible')) wake();
        else body.setAttribute('data-viewer-idle', '');
      }, 2600);
    }
    function setCinema(value) {
      cinema = value;
      body.toggleAttribute('data-cinema', cinema);
      body.toggleAttribute('data-clean-score', cinema && prefs.clean);
      pressed('option-cinema', cinema);
      wake();
    }
    function leaveCinema() {
      if (!cinema) return false;
      setCinema(false);
      return true;
    }

    // ---- The keys ----
    on(low, 'change', wake);
    on(document, 'pointermove', wake);
    on(document, 'pointerdown', wake);
    on(document, 'keydown', event => {
      wake();
      const { key, target } = event;
      if (document.querySelector('dialog[open], :popover-open') || event.ctrlKey || event.metaKey || event.altKey || target.closest('input, select, textarea')) return;
      const act = {
        ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => jump(0, 0, !th.paused), End: () => jump(total),
        ',': () => frame(-1), '.': () => frame(1), '[': () => move(-1), ']': () => move(1), ' ': target.closest('button') ? null : () => $('replay-play').click()
      }[key];
      if (act) { event.preventDefault(); act(); }
    });
    // Two quick taps on one side of the rink go back or on a turn.
    let tapped = null;
    on(stage, 'pointerup', event => {
      if (event.pointerType !== 'touch' || !event.isPrimary || event.target.closest('button')) return;
      const now = performance.now(), { left, width } = stage.getBoundingClientRect(), dir = event.clientX < left + width / 2 ? -1 : 1;
      if (tapped?.dir === dir && now - tapped.now < 320 && Math.hypot(event.clientX - tapped.x, event.clientY - tapped.y) < 52) { step(dir); tapped = null; }
      else tapped = { now, dir, x: event.clientX, y: event.clientY };
    });
    const hideMenu = id => { if ($(id).matches(':popover-open')) $(id).hidePopover(); };
    for (const id of ['replay-more', 'replay-export-open']) click(id, pause);
    click('replay-more', () => { $('option-share').hidden = $('replay-export-open').checkVisibility(); });
    on($('replay-options'), 'click', event => {
      const button = event.target.closest('button');
      if (button && !button.matches('[id^="frame-"], [id^="moment-"], [aria-pressed]:not(#option-loop, #option-cinema)')) hideMenu('replay-options');
    });
    on($('replay-export-menu'), 'click', event => { if (event.target.closest('button')) hideMenu('replay-export-menu'); });
    click('moment-prev', () => move(-1));
    click('moment-next', () => move(1));
    click('frame-prev', () => frame(-1));
    click('frame-next', () => frame(1));
    click('option-again', again);
    click('option-loop', loop);
    click('option-cinema', () => setCinema(!cinema));
    click('option-settings', openSettings);
    click('option-share', () => { $('replay-export-menu').showPopover(); gameUi.place($('replay-export-menu'), $('replay-more'), 'end'); });
    click('replay-take-over', () => theater.askTakeOver({}));
    click('viewer-clean', () => { prefs.clean = !prefs.clean; store(); pressed('viewer-clean', prefs.clean); setCinema(cinema); });
    click('replay-ball', () => { prefs.ball = !prefs.ball; store(); pressed('replay-ball', prefs.ball); th.guide.ballTrail = prefs.ball; draw(); });
    click('viewer-export', () => { pause(); theater.openExport($('replay-export-video').hidden ? 'replay' : 'video', clip()); });
    click('viewer-save', save);
    on($('replay-speed'), 'change', () => { prefs.speed = th.speed; store(); });
    click('finish-moments', () => watch(plays[0], false, true));
    click('finish-stats', () => $('match-stats').click());
    click('finish-back', () => $('replay-exit').click());

    // Every frame the recording shows.
    const play = $('replay-play');
    let shown = '', looped = false;
    function update(tick) {
      if (signal.aborted) return;
      th.guide.ballTrail = prefs.ball;
      if (focus && !th.loop && (th.index > focus.e.turnIndex || tick > focus.e.tick + 1 / P.DT)) {
        const next = inReel && plays[plays.indexOf(focus) + 1];
        focus = null;
        // The frame in progress ends before the next highlight begins.
        if (next) { inReel = false; queueMicrotask(() => { if (!signal.aborted) watch(next, false, true); }); return; }
      }
      if (!drag) place(tick);
      if (Boolean(th.loop) !== looped) { looped = Boolean(th.loop); pressed('option-loop', looped); }
      const ended = tick === total && th.paused && !th.loop && !drag, now = ended ? 'Again' : th.paused && !drag ? 'Play' : 'Pause';
      const turn = turnOf(tick);
      if (now === shown && (!th.paused || head.ariaValueNow === String(tick)) && head.dataset.turn === String(turn)) return;
      head.dataset.turn = turn;
      head.ariaValueNow = tick;
      head.ariaValueText = `Turn ${turns[turn].turn}, ${replayClock(tick)} of ${replayClock(total)}`;
      if (now === shown) return;
      shown = now;
      play.dataset.does = now.toLowerCase();
      play.lastElementChild.textContent = now;
      $('viewer-finish').hidden = !ended || plays.length < 2;
      dress();
      wake();
    }

    const sized = new ResizeObserver(lay);
    sized.observe(gate);
    on(finger, 'change', lay);
    function dispose() {
      lifetime.abort();
      sized.disconnect();
      clearTimeout(idle);
      clearTimeout(toast);
      clearTimeout(settled);
      for (const attr of ['data-viewer-idle', 'data-cinema', 'data-clean-score']) body.removeAttribute(attr);
      for (const el of [peek, $('viewer-note'), $('viewer-finish')]) el.hidden = true;
      for (const id of ['replay-options', 'replay-export-menu']) hideMenu(id);
      reel.replaceChildren();
    }
    if ([.25, .5, 1, 2, 4].includes(prefs.speed)) {
      $('replay-speed').value = prefs.speed;
      $('replay-speed').dispatchEvent(new Event('change'));
    }
    pressed('viewer-clean', prefs.clean);
    pressed('replay-ball', prefs.ball);
    head.ariaValueMax = total;
    $('finish-back').firstElementChild.textContent = th.back.name;
    setCinema(false);
    lay();
    // A recording from the wall has its stats counted already.
    requestAnimationFrame(() => { if (!signal.aborted) statsController.prepareViewer(th); });
    return { ready, dispose, update, jump, leaveCinema };
  }
  return { open };
})();
