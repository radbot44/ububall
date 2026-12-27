'use strict';
/* The ububall tour: chapters of short lessons on the live rink. A lesson step is a card (words and a figure), a drill (a
   staged position the game demonstrates, then you try) or a stop on another of the game's screens, and your ubu says it in
   a bubble (ububall-speech.js). The words and positions live in ububall-tour-lessons.js; this file runs them. The map they
   start from is ububall-tour-map.js. Design and workflow: docs/tutorial.md. */
(root => {
  const KEY = 'ububall-tour';
  const sim = root.ububallTourSim;

  // Progress on this device: the steps finished (by id) and the step to resume.
  function loadProgress() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
      // completed: the whole tour has been finished once on this device (it then ends on the Mint, once).
      return { done: Array.isArray(saved.done) ? saved.done : [], at: typeof saved.at === 'string' ? saved.at : null, completed: saved.completed === true };
    } catch { return { done: [], at: null, completed: false }; }
  }
  function saveProgress(progress) {
    try { localStorage.setItem(KEY, JSON.stringify(progress)); } catch {}
  }

  // ---- Figures: the real rink, small. Each panel is a mini rink (ububall-minirink.js) playing a staged turn
  // through the match physics with the game's own renderer; panels sit side by side with their captions. ----
  function mountFigure(container, figure, entries) {
    container.replaceChildren();
    if (!figure?.panels?.length) { container.hidden = true; return () => {}; }
    container.hidden = false;
    container.classList.toggle('stack', figure.layout === 'stack');
    container.style.setProperty('--panels', String(figure.layout === 'stack' ? 1 : figure.columns || figure.panels.length));
    // A panel about a super (`superId`) is marked Yours when one of your team's ubus has that super equipped.
    const yours = new Set((entries?.left || []).filter(e => e?.model && !e.temporary).map(e => e?.equippedSuper?.id ?? (e?.model?.supers ? e.model.supers[0] % 8 : null)).filter(id => id != null));
    const rinks = figure.panels.map(panel => {
      const cell = document.createElement('figure'), caption = document.createElement('figcaption');
      cell.className = 'tour-panel';
      container.append(cell);
      const rink = root.ububallMiniRink.createMiniRink(cell, {
        rink: panel.rink || figure.rink, view: panel.view || figure.view, bodies: panel.bodies, plans: panel.plans, supers: panel.supers ?? figure.supers, stats: panel.stats ?? figure.stats, lead: panel.lead ?? figure.lead,
        show: panel.show, arrows: panel.arrows, moves: panel.moves ?? figure.moves, trails: panel.trails ?? figure.trails, labels: panel.labels
      }, entries);
      if (panel.caption) {
        caption.textContent = panel.caption;
        if (panel.superId != null && yours.has(panel.superId)) {
          const tag = document.createElement('span');
          tag.className = 'tour-yours'; tag.textContent = 'Yours';
          caption.append(' ', tag);
        }
        cell.append(caption);
      }
      return rink;
    });
    if (figure.caption) {
      const note = document.createElement('p');
      note.className = 'tour-figure-note';
      note.textContent = figure.caption;
      container.append(note);
    }
    return () => { rinks.forEach(r => r.dispose()); container.replaceChildren(); };
  }

  // ---- The tour itself. ----
  // Buttons named in the copy are drawn as small copies of the real ones: `[[launch]]`, `[[guard]]`,
  // `[[super:cannonball]]` and so on (CHIPS). Not pressable; just so you know what to look for.
  const MODE_COLOURS = { classic: '#E8CA48', pulse: '#DA4DB5', blitz: '#82baff', custom: '#57ddba' };
  const CHIPS = {
    launch: { label: 'Launch', kind: 'primary' },
    guard: { label: 'Guard', icon: 'shield' },
    spin: { label: 'Spin' },
    friend: { label: 'Friend' },
    add: { icon: 'plus', kind: 'tool', title: 'More players' },
    fewer: { icon: 'minus', kind: 'tool', title: 'Fewer players' },
    close: { icon: 'x', kind: 'tool', title: 'Close' },
    warning: { icon: 'alert-triangle', kind: 'warning', title: 'Warning' },
    'play-online': { label: 'Online' },
    replays: { label: 'Replays' },
    ...Object.fromEntries(Object.entries(MODE_COLOURS).map(([mode, colour]) => [mode, { label: mode[0].toUpperCase() + mode.slice(1), kind: 'mode', colour }]))
  };
  const TOKEN = /\[\[([\w:-]+)\]\]/g;
  function chipOf(name) {
    if (name.startsWith('super:')) {
      const s = root.ububallPhysics?.SUPERS?.find(x => x.key === name.slice(6));
      return s && { label: s.name, img: s.icon, kind: 'super' };
    }
    return CHIPS[name];
  }
  // The copy as plain words (for places that can't draw chips): each chip becomes its label.
  const plainText = (text = '') => text.replace(TOKEN, (_, name) => { const c = chipOf(name); return c ? c.label || c.title : name; });
  function renderCopy(el, text = '') {
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(TOKEN)) {
      parts.push(text.slice(last, m.index));
      const c = chipOf(m[1]);
      if (!c) { parts.push(m[0]); last = m.index + m[0].length; continue; }
      const chip = document.createElement('span');
      chip.className = 'tour-chip';
      if (c.kind) chip.dataset.kind = c.kind;
      if (c.colour) chip.style.setProperty('--mode', c.colour);
      if (c.img) { const img = document.createElement('img'); img.src = c.img; img.alt = ''; chip.append(img); }
      if (c.icon) chip.insertAdjacentHTML('beforeend', `<svg class="icon" aria-hidden="true"><use href="#icon-${c.icon}"/></svg>`);
      if (c.label) chip.append(c.label);
      else { chip.setAttribute('role', 'img'); chip.setAttribute('aria-label', c.title); chip.title = c.title; }
      last = m.index + m[0].length;
      // Brackets stay on the chip's line.
      if (parts.at(-1).endsWith('(') && text[last] === ')') {
        parts.push(parts.pop().slice(0, -1), Object.assign(document.createElement('span'), { className: 'tour-chip-in' }));
        parts.at(-1).append('(', chip, ')');
        last++;
      } else parts.push(chip);
    }
    parts.push(text.slice(last));
    el.replaceChildren(...parts.filter(p => p !== ''));
  }

  // `host` is the game (web/ububall.js): it stages lessons on the live rink, and moves between it, the map and the stops.
  function createTour({ host, lessons = root.ububallTourLessons, $ = id => document.getElementById(id) }) {
    const { upright, still, furnish, set, clamp } = root.ububallPanels, sideways = matchMedia('(orientation: landscape) and (pointer: coarse) and (max-height: 600px)');
    const { body } = document, { chapters } = lessons, steps = chapters.flatMap(c => c.steps.map(s => ({ ...s, chapter: c })));
    // `run` changes whenever a lesson starts or ends, so anything still waiting on the last one knows to stop.
    let progress = loadProgress(), current = null, phase = 'idle', run = 0, misses = 0, stopFigure = () => {};
    const card = $('tour-card'), words = card.querySelector('.tour-words'), strip = $('tour-strip'), ask = $('tour-ask');
    const els = { chapter: $('tour-card-chapter'), title: $('tour-card-title'), text: $('tour-card-text'), figure: $('tour-card-figure'), status: $('tour-card-status') };
    const cardKeys = { back: $('tour-back'), show: $('tour-show'), alt: $('tour-alt'), next: $('tour-next') }, stripKeys = { show: $('tour-strip-show'), skip: $('tour-strip-skip') };
    const examples = $('tour-examples');
    let firstExample = 0;
    function showExamples() {
      const panels = els.figure.querySelectorAll('.tour-panel'), last = Math.min(firstExample + 2, panels.length);
      panels.forEach((panel, i) => { panel.hidden = i < firstExample || i >= last; });
      const range = last === firstExample + 1 ? 'Example ' + last : 'Examples ' + (firstExample + 1) + '–' + last;
      const count = range + ' of ' + panels.length;
      examples.querySelector('span').textContent = count;
      examples.ariaLabel = count + (last === panels.length ? '. Show first examples' : '. Show more examples');
    }
    examples.onclick = () => {
      firstExample = firstExample + 2 < current.figure.panels.length ? firstExample + 2 : 0;
      showExamples();
      furnish(card, unit());
    };

    // ---- Progress ----
    const isDone = step => progress.done.includes(step.id), chapterDone = c => c.steps.every(isDone), tourDone = () => chapters.every(chapterDone);
    const indexOf = step => steps.findIndex(s => s.id === step?.id);
    // The next lesson to do, from the one last open on. Undefined once every one is done.
    const resume = () => steps.slice(Math.max(0, steps.findIndex(s => s.id === progress.at))).find(s => !isDone(s)) ?? steps.find(s => !isDone(s));
    // The first time every chapter is done, the tour ends on the Mint (docs/tutorial.md#reward).
    let justCompleted = false;
    function markDone(step) {
      if (!isDone(step)) progress.done.push(step.id);
      progress.at = steps[indexOf(step) + 1]?.id ?? null;
      const finishing = !progress.completed && tourDone();
      if (finishing) { progress.completed = true; justCompleted = true; }
      saveProgress(progress);
      if (finishing) host.tourComplete();
    }

    // ---- The map (ububall-tour-map.js) ----
    const map = root.ububallTourMap.create({
      // Where you left off in a chapter, or its first lesson once it is done.
      start: n => { const c = chapters[n], at = resume(); void begin((at?.chapter === c ? at : steps.find(s => s.chapter === c && !isDone(s)) ?? steps.find(s => s.chapter === c)).id); },
      act: name => name === 'mint' ? host.toMint() : host.leaveMap(), leave: () => host.leaveMap(),
      // The tour having been finished once stays: its reward comes once.
      async reset() {
        if (!await root.gameUi.confirm({ title: 'Start over?', message: 'Every lesson goes back to not done.', confirmLabel: 'Start over', cancelLabel: 'Keep my progress' })) return null;
        progress = { done: [], at: null, completed: progress.completed };
        saveProgress(progress);
        return mapState();
      }
    });
    const mapState = () => ({ now: chapters.indexOf(resume()?.chapter), started: Boolean(progress.done.length || progress.at),
      chapters: chapters.map(c => ({ title: c.title, name: c.short ?? c.title, blurb: c.blurb, steps: c.steps.map(isDone) })) });
    // What the map says when a chapter ends: its last words, at the next stop.
    function chapterFinished(chapter) {
      const from = chapters.indexOf(chapter), first = justCompleted;
      justCompleted = false;
      const reward = first ? host.tourReward() : null;
      host.toMap(first ? { from, at: from, title: lessons.completeTitle, text: lessons.completeText[reward], ...reward === 'opened' ? { key: 'Play', act: 'play' } : { key: 'Go to the Mint', act: 'mint' } }
        : chapters[from + 1] ? { from, at: from + 1, text: chapter.doneText }
          : tourDone() ? { from, at: from, title: chapter.doneTitle, text: chapter.doneText, key: 'Play', act: 'play' } : { from, at: chapters.indexOf(resume().chapter) });
    }

    // ---- The bubble comes out of your ubu, wherever it hides least of the play. On a phone it is always at the foot of
    // the screen, so its keys stay under your thumb, and the rink moves over until your ubu is clear of it. At a stop it
    // comes out of the control it is about. ----
    const unit = () => { const { clientWidth: w, clientHeight: h } = document.documentElement; return upright.matches ? .56 * clamp(.86, Math.min(w / 390, h / 844), 1.5) : sideways.matches ? .56 * clamp(.9, Math.min(w / 844, h / 390), 1.4) : clamp(.58, Math.min(w / 1910, h / 991), 1.3); };
    let said = '', stood = '';
    function place() {
      if (card.hidden || !current || body.dataset.over) return;
      const k = unit(), { clientWidth: vw, clientHeight: vh } = document.documentElement, edge = Math.max(10, 20 * k), stop = current.kind === 'stop', docked = !stop && (upright.matches || sideways.matches);
      const { top, foot, controls, hand } = host.room(), area = { left: edge, right: vw - edge - 5 * k, top: stop ? edge : top, bottom: vh - Math.max(edge + 10 * k, foot) };
      const points = stop ? [] : host.bodyPoints(), you = points[current.you?.[0] ?? 0], clear = 62 * k;
      set(card, { k, tall: area.bottom - area.top - (docked && upright.matches ? 2.4 * you.r + clear : 0) });
      const how = { most: 230 * k }, look = [0, 0], fits = () => words.scrollHeight <= words.clientHeight + 1, find = () => root.ububallSpeech.place({ w: card.offsetWidth, h: card.offsetHeight }, area, things, to, k, how);
      let things = [], to = null, spot;
      // Measure this lesson without the previous comparison's paging layout.
      examples.hidden = true;
      card.removeAttribute('data-paged');
      card.removeAttribute('data-compact');
      card.style.removeProperty('--beside');
      set(card, { wider: '1' });
      if (stop) {
        // It keeps clear of what it is about, and of the key that closes the page.
        const spots = spotRects(), close = shown(['.board-close']).map(visibleRect).filter(Boolean);
        things = [...spots, ...close].map(r => ({ ...r, weight: 1 }));
        if (spots[0]) to = { x: spots[0].left + spots[0].width / 2, y: spots[0].top + spots[0].height / 2, r: Math.min(spots[0].width, spots[0].height) / 2 + 12 * k };
        // Short of room, it is as wide as hides least of them.
        let wide = 1, least = Infinity;
        for (let wider = 1; wider < 2.05 && least >= 1000; wider += .1) {
          set(card, { wider: String(wider) });
          const { cost } = fits() ? find() : { cost: 1e6 };
          if (cost < least) { least = cost; wide = wider; }
        }
        set(card, { wider: String(wide) });
        // No clear placement. Try a shorter sheet, keeping its keys outside the scrolling words.
        if (least >= 1000 && spots.length && cardKeys.show.hidden) {
          // On Match the CPU key is up the right edge, above the row of rules.
          // A wide bubble can sit beside it and still leave the bottom row free.
          const side = vw > vh && spots.find(r => r.left > vw * .65 && r.top < spots[0].top);
          const above = Math.min(...spots.filter(r => r !== side).map(r => r.top)) - area.top - 24 * k;
          card.dataset.compact = vw > vh ? 'across' : 'stack';
          if (side) set(card, { beside: side.left - area.left - 24 * k });
          if (above >= 150) set(card, { tall: above });
          if (find().cost >= least) {
            card.removeAttribute('data-compact');
            set(card, { tall: area.bottom - area.top });
          }
        }
      }
      // On a short phone keep comparisons in pairs if the whole set would scroll out of sight.
      for (const panel of els.figure.querySelectorAll('.tour-panel[hidden]')) panel.hidden = false;
      set(card, { shrink: '1' });
      if (sideways.matches && !els.figure.hidden && current.figure.panels.length > 2 && !fits()) {
        card.setAttribute('data-paged', '');
        examples.hidden = false;
        showExamples();
      } else {
        for (let shrink = .89; shrink > .45 && !fits(); shrink -= .11) set(card, { shrink: String(shrink) });
      }
      furnish(card, k);
      const w = card.offsetWidth, h = card.offsetHeight, boxOf = (p, dx = 0, dy = 0) => ({ left: p.x + dx - p.r, right: p.x + dx + p.r, top: p.y + dy - p.r, bottom: p.y + dy + p.r, weight: p === you ? 5 : p.weight });
      if (docked) {
        // Your ubu, and the ball when it is beside you.
        const near = points.filter(p => p === you || p.ball && Math.hypot(p.x - you.x, p.y - you.y) < 3.2 * you.r).map(p => boxOf(p)), most = side => Math.max(...near.map(b => b[side])), least = side => Math.min(...near.map(b => b[side]));
        spot = { x: upright.matches ? (vw - w) / 2 - 2 * k : hand === 'right' ? area.right - w : area.left, y: area.bottom - h };
        if (upright.matches) look[1] = Math.min(0, Math.max(top + 1.2 * you.r - you.y, spot.y - clear - most('bottom')));
        else look[0] = hand === 'right' ? Math.min(0, Math.max(1.3 * you.r - you.x, spot.x - clear - most('right'))) : Math.max(0, Math.min(vw - 1.3 * you.r - you.x, spot.x + w + clear - least('left')));
        how.most = 190 * k;
      }
      if (!stop) {
        things = points.map(p => boxOf(p, ...look));
        if (controls && !docked) things.push(controls);
        if (you) to = { x: you.x + look[0], y: you.y + look[1], r: 1.16 * you.r + 14 * k };
      }
      host.look(...look);
      spot ??= find();
      set(card, { x: spot.x, y: spot.y });
      // The tail reaches for the nearest part of a stop's control.
      if (to && stop) { const r = things[0]; to = { x: clamp(r.left, spot.x + w / 2, r.right), y: clamp(r.top, spot.y + h / 2, r.bottom), r: 12 * k }; }
      root.ububallSpeech.draw(card, { w, h }, root.ububallSpeech.tail({ x: spot.x, y: spot.y, w, h }, to, k, { ...how, things }), k);
      // New words pop out of whoever says them. The same ones glide to where they are needed next.
      const now = [run, phase, current.id].join(), at = [spot.x, spot.y].map(v => v + 'px').join(' ');
      if (!still.matches && now !== said) card.animate([{ scale: .2, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.2, 1.4, .4, 1)' });
      else if (!still.matches && at !== stood) card.animate([{ translate: stood }, { translate: at }], { duration: 300, easing: 'cubic-bezier(.3, .8, .2, 1)' });
      said = now; stood = at;
    }
    // In a lesson the game says when the rink has moved.
    addEventListener('resize', () => requestAnimationFrame(() => { if (current?.kind === 'stop') place(); }));
    document.fonts?.ready.then(place);
    // The strip is paper too, in the match's bar.
    new ResizeObserver(() => { if (strip.offsetWidth) root.ububallSpeech.draw(strip, { w: strip.offsetWidth, h: strip.offsetHeight }, null, Math.max(.36, .55 * unit())); }).observe(strip);

    // ---- What is on show. A key is its label and what it does. ----
    function setKeys(buttons, keys) {
      for (const [name, button] of Object.entries(buttons)) {
        const [label, act] = keys[name] ?? [];
        button.hidden = !act; button.onclick = act ?? null;
        if (label) button.querySelector('span').textContent = label;
      }
    }
    function open(keys, status = '', tone = '') {
      strip.hidden = true; card.hidden = false;
      body.toggleAttribute('data-reading', true);
      card.dataset.phase = phase; card.dataset.kind = current.kind;
      card.dataset.panels = els.figure.hidden ? 0 : current.figure.layout === 'stack' ? 'stack' : current.figure.columns || current.figure.panels.length;
      renderCopy(els.status, status);
      els.status.hidden = !status; els.status.dataset.tone = tone;
      setKeys(cardKeys, keys);
      place();
      els.text.scrollTop = words.scrollTop = 0;
      if (root.gameUi.byKeys()) cardKeys.next.focus();
    }
    // The controls and the rink are back where they were.
    function putDown() { body.toggleAttribute('data-reading', false); host.look(); }
    // While you play, the lesson folds into a strip in the match's bar: what to do, and a way back to the words.
    function fold(text, keys = {}) {
      stopFigure();
      els.figure.hidden = true;
      card.hidden = true; strip.hidden = false;
      putDown();
      renderCopy(ask, text);
      $('tour-recall').disabled = !keys.show;
      setKeys(stripKeys, keys);
      host.dressBar();
      if (root.gameUi.byKeys() && keys.show) stripKeys.show.focus();
    }
    const doing = step => fold(step.prompt, { show: ['Show me', demonstrate], ...isDone(step) && { skip: ['Skip', advance] } });
    const previous = step => { const before = steps[indexOf(step) - 1]; return before && { back: [null, () => void show(before.id)] }; };
    // You can pass over a drill you have done before.
    const introKeys = (step, again) => ({ ...previous(step), ...step.kind === 'drill' ? { show: [again ? 'Watch again' : 'Show me', demonstrate], ...isDone(step) ? { alt: ['Try it', tryIt], next: ['Next', advance] } : { next: ['Try it', tryIt] } }
      : { ...step.stop?.open && { show: ['Show me', openStop] }, next: ['Next', () => { markDone(step); advance(); }] } });
    $('tour-recall').onclick = () => { if (phase === 'trying') open({ show: ['Show me', demonstrate], next: ['Got it', () => doing(current)] }); };
    // The strip covers the game's own Blitz clock, so it has a copy.
    const clock = $('tour-clock'), gameClock = $('blitz-clock');
    const copyClock = () => { clock.hidden = gameClock.hidden; clock.textContent = gameClock.textContent; };
    new MutationObserver(copyClock).observe(gameClock, { attributes: true, childList: true, characterData: true, subtree: true });
    copyClock();

    // ---- Stops: rings around the controls a stop is about (step.stop.spots, CSS selectors; hidden ones are skipped),
    // following them as the screen moves. Once they have come to rest somewhere else, so does the bubble. ----
    let spots = [], spotFrame = 0, spotted = '', rest = 0;
    const rings = [], SVG = 'http://www.w3.org/2000/svg';
    const shown = selectors => selectors.flatMap(sel => [...document.querySelectorAll(sel)]).filter(el => el.getClientRects().length && !el.closest('[hidden]')), spotTargets = () => shown(spots);
    // A spot's box, clipped to every scrolling or clipping box around it (a ring never leaks out of a scrolled panel).
    function visibleRect(el) {
      let { left, top, right, bottom } = el.getBoundingClientRect();
      for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
        const style = getComputedStyle(box);
        if (!/(auto|scroll|hidden|clip)/.test(style.overflow + style.overflowX + style.overflowY)) continue;
        const r = box.getBoundingClientRect();
        left = Math.max(left, r.left); top = Math.max(top, r.top); right = Math.min(right, r.right); bottom = Math.min(bottom, r.bottom);
      }
      left = Math.max(left, 0); top = Math.max(top, 0); right = Math.min(right, innerWidth); bottom = Math.min(bottom, innerHeight);
      return right - left > 2 && bottom - top > 2 ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
    }
    const spotRects = () => spotTargets().map(visibleRect).filter(Boolean);
    // A spot off the screen scrolls into view first.
    async function revealSpots() {
      const el = spotTargets()[0], r = el?.getBoundingClientRect();
      if (!r || r.top >= 0 && r.bottom <= innerHeight) return;
      el.scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth', block: 'center' });
      await wait(600);
    }
    // A key cut to a shape has a ring that shape. Anything else gets a box.
    function ringAround(el, r) {
      const whole = el.getBoundingClientRect(), cut = /"(.+)"/.exec(el.style.getPropertyValue('--outline'))?.[1];
      if (cut && Math.abs(whole.width - r.width) + Math.abs(whole.height - r.height) < 2) return [whole.left, whole.top, cut];
      const round = 14;
      return [r.left - 6, r.top - 6, `M${round} 0h${r.width + 12 - 2 * round}a${round} ${round} 0 0 1 ${round} ${round}v${r.height + 12 - 2 * round}a${round} ${round} 0 0 1 ${-round} ${round}h${2 * round - 12 - r.width}a${round} ${round} 0 0 1 ${-round} ${-round}v${2 * round - 12 - r.height}a${round} ${round} 0 0 1 ${round} ${-round}z`];
    }
    function spotlight(selectors = []) {
      spots = selectors; spotted = ''; rest = 0;
      cancelAnimationFrame(spotFrame);
      const frame = () => {
        const targets = spots.length ? spotTargets().map(el => [el, visibleRect(el)]).filter(([, r]) => r) : [], found = targets.map(([, r]) => Math.round(r.left) + ',' + Math.round(r.top)).join(' ');
        while (rings.length < targets.length) {
          const ring = document.createElementNS(SVG, 'svg');
          ring.setAttribute('class', 'tour-spot'); ring.setAttribute('aria-hidden', 'true');
          ring.append(document.createElementNS(SVG, 'path'), document.createElementNS(SVG, 'path'));
          document.body.append(ring); rings.push(ring);
        }
        rings.forEach((ring, i) => {
          ring.toggleAttribute('hidden', !targets[i]);
          if (!targets[i]) return;
          const [x, y, d] = ringAround(...targets[i]);
          ring.style.translate = `${x}px ${y}px`;
          if (ring.dataset.shape !== d) { ring.dataset.shape = d; for (const path of ring.children) path.setAttribute('d', d); }
        });
        if (found !== spotted) { rest = spotted ? 1 : 0; spotted = found; } else if (rest && rest++ > 8) { rest = 0; place(); }
        if (spots.length) spotFrame = requestAnimationFrame(frame); else rings.splice(0).forEach(ring => ring.remove());
      };
      frame();
    }
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    // Show me at a stop opens what it is about. Close a dialog to carry on.
    async function openStop() {
      const mine = run;
      host.openStop(current.stop);
      await wait(600);
      if (mine !== run) return;
      spotlight(current.stop.shownSpots || current.stop.spots);
      if (!document.querySelector('dialog[open]')) cardKeys.show.hidden = true; // It is on show, behind the bubble.
      place();
    }

    // ---- Lessons ----
    async function begin(id = steps[0].id) {
      if (!await host.startTour(container => {
        // A separate miniature runs a real demonstration without advancing the tour or the match.
        const step = steps.find(s => s.id === id);
        const drill = step.demo ? step : step.chapter.steps.find(s => s.demo);
        if (!drill) return;
        return mountFigure(container, { panels: [{ ...drill, plans: root.ububallTourSim.drillPlans(drill, drill.demo),
          caption: 'Preview · ' + drill.title, moves: true }] }, host.entries());
      })) return;
      body.classList.add('touring');
      await show(id);
    }
    // Put the lesson away. The rink and the page are the host's.
    function put() {
      run++;
      stopFigure(); stopFigure = () => {};
      spotlight([]);
      card.hidden = true; strip.hidden = true; els.figure.hidden = true;
      putDown();
      body.classList.remove('tour-stop');
    }
    function leave() {
      if (!current) return;
      put();
      current = null; phase = 'idle';
      body.classList.remove('touring');
      delete body.dataset.lesson;
    }
    // Stages a step on the rink. False when something newer replaced it first (a lead-in was still playing).
    async function stage(step) { const mine = run; return await host.stage(step) !== false && mine === run; }
    async function show(id) {
      const step = steps.find(s => s.id === id), c = step.chapter;
      put();
      current = step; misses = 0; phase = 'intro';
      firstExample = 0;
      progress.at = step.id; saveProgress(progress);
      const mine = run, n = c.steps.findIndex(s => s.id === step.id);
      body.dataset.lesson = step.kind;
      body.classList.toggle('tour-stop', step.kind === 'stop');
      $('tour-chapter').textContent = c.short ?? c.title;
      root.ububallTourMap.fillDots($('tour-bar').querySelector('.tour-dots'), c.steps.map(isDone), n);
      els.chapter.textContent = `${c.title} · ${n + 1} of ${c.steps.length}`;
      els.title.textContent = step.title;
      renderCopy(els.text, step.text);
      if (step.kind === 'stop') {
        if (await host.visit(step.stop) === false || mine !== run) return;
        // Let the screen settle into place before ringing its controls.
        await wait(560);
        if (mine !== run) return;
        spotlight(step.stop.spots);
        await revealSpots();
        if (mine === run) open(introKeys(step));
        return;
      }
      if (!await stage(step)) return;
      stopFigure = mountFigure(els.figure, step.figure, host.entries());
      open(introKeys(step));
      ready(step);
    }
    // A drill's intro already takes input: drag your ubu and you're trying it (the host calls `engage` on your first change).
    const ready = step => { if (step.kind === 'drill') host.letPlayerTry(step, { quiet: true }); };
    function engage() {
      if (phase !== 'intro' || current?.kind !== 'drill') return;
      phase = 'trying';
      doing(current);
    }
    // The words make way when you start to aim, and for the turn.
    function makeWay() { if (phase === 'intro') engage(); else if (phase === 'trying' && strip.hidden) doing(current); }
    async function demonstrate() {
      const step = current, mine = ++run;
      phase = 'watching';
      fold('Watch…');
      if (!await stage(step)) return;
      await host.demonstrate(step);
      if (mine !== run || !await stage(step)) return;
      phase = 'intro';
      open(introKeys(step, true));
      ready(step);
    }
    async function tryIt() {
      const step = current;
      run++;
      phase = 'trying';
      doing(step);
      if (await stage(step)) host.letPlayerTry(step);
    }
    // The host calls this when a turn you planned has played out.
    function turnPlayed(result) {
      if (phase === 'intro') engage(); // launched straight from the intro
      if (!current || phase !== 'trying') return;
      const step = current, last = steps[indexOf(step) + 1]?.chapter !== step.chapter;
      result.you = step.you || [0];
      root.ububallTour.lastResult = result; // For testing in the console: what the last judged turn did.
      phase = 'result';
      if (sim.passes(step, result)) {
        markDone(step);
        root.ububallTourMap.fillDots($('tour-bar').querySelector('.tour-dots'), step.chapter.steps.map(isDone), step.chapter.steps.findIndex(s => s.id === step.id));
        open({ show: ['Again', tryIt], next: [last ? 'Finish chapter' : 'Next', advance] }, step.win, 'win');
      } else {
        misses++;
        open({ show: ['Show me', demonstrate], ...isDone(step) ? { alt: ['Try again', tryIt], next: ['Next', advance] } : { next: ['Try again', tryIt] } }, misses >= 2 && step.hint ? step.hint : step.miss, 'miss');
      }
    }
    function advance() {
      const { chapter } = current, following = steps[indexOf(current) + 1];
      if (following?.chapter === chapter) void show(following.id); else chapterFinished(chapter);
    }
    // One step back from any lesson is the map.
    $('tour-exit').onclick = $('tour-card-exit').onclick = () => host.toMap();
    addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || current?.kind !== 'stop' || document.querySelector('dialog[open], :popover-open')) return;
      event.preventDefault();
      host.toMap();
    });

    return {
      begin, turnPlayed, engage, makeWay, leave, place,
      drawMap: told => map.show(mapState(), told),
      active: () => Boolean(current),
      phase: () => phase,
      progress: () => structuredClone(progress)
    };
  }

  root.ububallTour = { createTour, mountFigure, loadProgress, plainText };
})(globalThis);
