'use strict';
/* The ububall tour: chapters of short lessons over the live rink. A lesson step is a card (words and a
   figure) or a drill (a staged position the game demonstrates, then you try). The words and positions live
   in ububall-tour-lessons.js; this file runs them. The live rink is driven through `host` (web/ububall.js).
   Design and workflow: docs/tutorial.md. */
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
    spin: { label: 'Spin', knob: true },
    tabletop: { icon: 'picnic-table', kind: 'tool', title: 'Tabletop' },
    friend: { label: 'Friend' },
    add: { icon: 'plus', kind: 'tool', title: 'More players' },
    fewer: { icon: 'minus', kind: 'tool', title: 'Fewer players' },
    easier: { icon: 'chevron-left', kind: 'tool', title: 'Easier CPU' },
    harder: { icon: 'chevron-right', kind: 'tool', title: 'Harder CPU' },
    close: { icon: 'x', kind: 'tool', title: 'Close' },
    warning: { icon: 'alert-triangle', kind: 'warning', title: 'Warning' },
    'play-online': { label: 'Play online' },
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
      if (c.knob) { const knob = document.createElement('span'); knob.className = 'tour-chip-knob'; chip.append(knob); }
      if (c.icon) chip.insertAdjacentHTML('beforeend', `<svg class="icon" aria-hidden="true"><use href="#icon-${c.icon}"/></svg>`);
      if (c.label) chip.append(c.label);
      else { chip.setAttribute('role', 'img'); chip.setAttribute('aria-label', c.title); chip.title = c.title; }
      parts.push(chip);
      last = m.index + m[0].length;
    }
    parts.push(text.slice(last));
    el.replaceChildren(...parts.filter(p => p !== ''));
  }

  function createTour({ host, lessons = root.ububallTourLessons, $ = id => document.getElementById(id) }) {
    const chapters = lessons.chapters;
    const ready = chapters.filter(c => c.steps?.length);
    const steps = ready.flatMap(c => c.steps.map(s => ({ ...s, chapter: c })));
    let progress = loadProgress(), current = null, stopFigure = () => {}, misses = 0, phase = 'idle', busy = false, passed = false;
    const card = $('tour-card'), menu = $('tour-menu');
    const els = {
      chapter: $('tour-card-chapter'), title: $('tour-card-title'), text: $('tour-card-text'), figure: $('tour-card-figure'),
      status: $('tour-card-status'), back: $('tour-back'), show: $('tour-show'), next: $('tour-next'), exit: $('tour-exit'), toggle: $('tour-card-toggle')
    };

    const stepIndex = id => steps.findIndex(s => s.id === id);
    const chapterDone = c => c.steps.every(s => progress.done.includes(s.id));
    const tourDone = () => chapters.every(c => c.steps?.length && chapterDone(c));
    // The first time every chapter is done, the tour ends on the Mint (justCompleted; see chapterFinished).
    let justCompleted = false;
    function markDone(step) {
      if (!progress.done.includes(step.id)) progress.done.push(step.id);
      progress.at = steps[stepIndex(step.id) + 1]?.id ?? null;
      const finishing = !progress.completed && tourDone();
      if (finishing) { progress.completed = true; justCompleted = true; }
      saveProgress(progress);
      if (finishing) host.tourComplete?.();
    }
    const isDone = step => progress.done.includes(step.id);

    function renderMenu() {
      const list = $('tour-chapters');
      list.replaceChildren(...chapters.map((c, n) => {
        const li = document.createElement('li'), button = document.createElement('button');
        const built = Boolean(c.steps?.length), done = built && chapterDone(c);
        const count = built ? c.steps.filter(s => progress.done.includes(s.id)).length : 0;
        button.type = 'button';
        button.className = 'tour-chapter' + (done ? ' done' : '');
        button.disabled = !built;
        button.innerHTML = `<span class="tour-chapter-number"></span><span class="tour-chapter-body"><strong></strong><small></small></span><span class="tour-chapter-state"></span>`;
        button.querySelector('.tour-chapter-number').textContent = String(n + 1);
        button.querySelector('strong').textContent = c.title;
        button.querySelector('small').textContent = c.blurb || '';
        button.querySelector('.tour-chapter-state').textContent = !built ? 'Soon' : done ? 'Done' : count ? `${count}/${c.steps.length}` : '';
        button.onclick = () => { menu.close(); void begin(c.steps[0].id); };
        li.append(button);
        return li;
      }));
      const resume = steps[stepIndex(progress.at)] || steps.find(s => !progress.done.includes(s.id));
      const go = $('tour-continue');
      go.hidden = !resume;
      go.textContent = progress.done.length ? 'Continue' : 'Start the tour';
      go.onclick = () => { menu.close(); void begin(resume.id); };
    }
    function openMenu() {
      renderMenu();
      if (!menu.open) menu.showModal();
    }

    // `alt`: a second way to try the drill (Try it / Try again) beside Next, for a drill you've already passed.
    // `advance`: Next moves on instead of trying.
    const alt = document.createElement('button');
    alt.type = 'button'; alt.hidden = true;
    els.show.after(alt);
    alt.onclick = () => { if (!busy && current) void tryIt(); };
    function setButtons({ back = false, show = null, alt: altLabel = null, next = null, advance = false }) {
      els.back.hidden = !back;
      els.show.hidden = !show; if (show) els.show.textContent = show;
      alt.hidden = !altLabel; if (altLabel) alt.textContent = altLabel;
      els.next.hidden = !next; if (next) els.next.textContent = next;
      els.next.dataset.advance = String(advance);
    }
    // A drill's buttons before you try: a drill you've passed can be skipped with Next.
    const drillButtons = (step, show) => isDone(step)
      ? setButtons({ back: stepIndex(step.id) > 0, show, alt: 'Try it', next: 'Next', advance: true })
      : setButtons({ back: stepIndex(step.id) > 0, show, next: 'Try it' });
    function setStatus(text = '', tone = '') {
      renderCopy(els.status, text);
      els.status.hidden = !text;
      els.status.dataset.tone = tone;
    }
    function compact(on) {
      glide(() => {
        card.classList.toggle('compact', on);
        els.toggle.setAttribute('aria-expanded', String(!on));
        placeNow();
      });
    }
    // The card glides to a new place (top, bottom, the slim bar) instead of jumping there.
    function glide(change) {
      const before = card.hidden ? null : card.getBoundingClientRect();
      change();
      if (!before?.width || card.hidden || root.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      const after = card.getBoundingClientRect(), dx = before.left - after.left, dy = before.top - after.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      card.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 380, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
    const place = () => glide(placeNow);
    // The open card sits at the bottom, or at the top when that hides less of the play (host.bodyPoints: where each
    // ubu and the ball are on screen, weighted).
    function placeNow() {
      card.classList.remove('top');
      if (card.hidden || card.classList.contains('compact') || !host.bodyPoints) return;
      // At a stop, keep off the spotlit controls instead.
      const boxes = spots.length ? spotRects().map(r => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, weight: 1 }))
        : host.bodyPoints().map(p => ({ left: p.x - p.r, right: p.x + p.r, top: p.y - p.r, bottom: p.y + p.r, weight: p.weight }));
      const covered = () => {
        const r = card.getBoundingClientRect();
        return boxes.reduce((n, b) => n + (b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom ? b.weight : 0), 0);
      };
      const atBottom = covered();
      if (!atBottom) return;
      card.classList.add('top');
      if (covered() >= atBottom) card.classList.remove('top');
    }
    addEventListener('resize', () => requestAnimationFrame(place));
    // The slim bar sits over the scoreboard's lower edge, so it carries its own copy of the Blitz clock.
    const clock = document.createElement('span'), gameClock = $('blitz-clock');
    clock.className = 'tour-clock';
    els.status.after(clock);
    const copyClock = () => { clock.hidden = !gameClock || gameClock.hidden; clock.textContent = gameClock?.textContent || ''; };
    if (gameClock) new MutationObserver(copyClock).observe(gameClock, { attributes: true, childList: true, characterData: true, subtree: true });
    copyClock();
    // Tour stops: rings around the controls a stop is about (step.stop.spots, CSS selectors; hidden ones skipped),
    // following them as the screen moves.
    let spots = [], spotFrame = 0;
    const rings = [];
    const spotTargets = () => spots.flatMap(sel => [...document.querySelectorAll(sel)]).filter(el => el.getClientRects().length && !el.closest('[hidden]'));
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
    // A spot off screen (a narrow layout pushes Replays below the fold) scrolls smoothly into view, then the card
    // finds its place clear of it.
    function revealSpots() {
      const el = spotTargets()[0];
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top >= 0 && r.bottom <= innerHeight) return;
      el.scrollIntoView({ behavior: root.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      setTimeout(place, 600);
    }
    function spotlight(selectors = []) {
      spots = selectors;
      cancelAnimationFrame(spotFrame);
      const frame = () => {
        const rects = spots.length ? spotRects() : [];
        while (rings.length < rects.length) { const ring = document.createElement('div'); ring.className = 'tour-spot'; document.body.append(ring); rings.push(ring); }
        rings.forEach((ring, i) => {
          const r = rects[i];
          ring.hidden = !r;
          if (r) Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
        });
        if (spots.length) spotFrame = requestAnimationFrame(frame); else rings.splice(0).forEach(ring => ring.remove());
      };
      frame();
      document.body.classList.toggle('tour-stop', spots.length > 0 || current?.kind === 'stop');
    }
    // A drill's intro already takes input: drag your ubu and you're trying it (host calls this on your first change).
    async function readyDrill() {
      if (current?.kind === 'drill' && phase === 'intro') host.letPlayerTry(current, { quiet: true });
    }
    function engage() {
      if (busy || !current || phase !== 'intro' || current.kind !== 'drill') return;
      phase = 'trying';
      stopFigure();
      els.figure.hidden = true;
      compact(true);
      setStatus(current.prompt || 'Your turn. Plan it, then press Launch.');
      setButtons({ show: 'Show me' });
    }

    async function begin(id) {
      if (!await host.startTour()) return;
      document.body.classList.add('touring');
      await show(id);
    }
    // Stages a step on the rink; false when a newer stage replaced it first (a lead-in was still playing).
    const stage = async step => (await host.stage(step)) !== false;
    async function show(id) {
      const step = steps[stepIndex(id)];
      if (!step) { finishTour(); return; }
      current = step; misses = 0; phase = 'intro'; passed = false;
      progress.at = step.id; saveProgress(progress);
      stopFigure();
      const c = step.chapter, n = c.steps.indexOf(c.steps.find(s => s.id === step.id));
      els.chapter.textContent = `${c.title} · ${n + 1} of ${c.steps.length}`;
      els.title.textContent = step.title;
      renderCopy(els.text, step.text);
      setStatus('');
      compact(false);
      card.hidden = false;
      card.dataset.kind = step.kind;
      setButtons({});
      spotlight([]);
      if (step.kind === 'stop') {
        document.body.classList.add('tour-stop');
        if (await host.visit(step.stop) === false || current !== step) return;
        setButtons({ back: stepIndex(step.id) > 0, show: step.stop.open ? 'Show me' : null, next: 'Next' });
        // Let the screen settle into place before ringing its controls.
        setTimeout(() => { if (current === step && phase === 'intro') { spotlight(step.stop.spots); revealSpots(); place(); } }, 450);
        return;
      }
      document.body.classList.remove('tour-stop');
      if (!await stage(step)) return;
      stopFigure = mountFigure(els.figure, step.figure, host.entries());
      const first = stepIndex(step.id) === 0;
      if (step.kind === 'drill') drillButtons(step, 'Show me');
      else setButtons({ back: !first, next: 'Next' });
      place();
      void readyDrill();
    }
    // Show me at a stop opens what it's about (the rules editor, a dialog: close the dialog to carry on).
    function openStop() {
      host.openStop(current.stop);
      setTimeout(() => { if (current?.kind === 'stop') { spotlight(current.stop.shownSpots || current.stop.spots); place(); } }, 350);
    }
    async function demonstrate() {
      if (current?.kind === 'stop') { openStop(); return; }
      if (busy || !current || current.kind !== 'drill') return;
      busy = true; phase = 'watching';
      stopFigure();
      els.figure.hidden = true;
      compact(true);
      setButtons({});
      setStatus('Watch…');
      try {
        if (!await stage(current)) return;
        await host.demonstrate(current);
      } finally { busy = false; }
      if (!current) return;
      phase = 'intro';
      compact(false);
      setStatus(current.watched || '', '');
      if (!await stage(current)) return;
      drillButtons(current, 'Watch again');
      place();
      void readyDrill();
    }
    async function tryIt() {
      if (busy || !current) return;
      phase = 'trying';
      stopFigure();
      els.figure.hidden = true;
      compact(true);
      setStatus(current.prompt || 'Your turn. Plan it, then press Launch.');
      setButtons(isDone(current) ? { show: 'Show me', next: 'Skip', advance: true } : { show: 'Show me' });
      if (!await stage(current)) return;
      host.letPlayerTry(current);
    }
    // The host calls this when a turn you planned has played out.
    function turnPlayed(result) {
      if (phase === 'intro') engage(); // launched straight from the intro
      if (!current || phase !== 'trying') return;
      const step = current;
      result.you = step.you || [0];
      root.ububallTour.lastResult = result; // For testing in the console: what the last judged turn did.
      phase = 'result';
      compact(false);
      passed = sim.passes(step, result);
      if (passed) {
        markDone(step);
        setStatus(step.win || 'Nice!', 'win');
        const last = stepIndex(step.id) === steps.length - 1 || steps[stepIndex(step.id) + 1].chapter !== step.chapter;
        setButtons({ show: 'Again', next: last ? 'Finish chapter' : 'Next', advance: true });
      } else {
        misses++;
        setStatus(misses >= 2 && step.hint ? step.hint : step.miss || 'Not quite. Try again.', 'miss');
        setButtons(isDone(step) ? { show: 'Show me', alt: 'Try again', next: 'Next', advance: true } : { show: 'Show me', next: 'Try again' });
      }
    }
    function next() {
      if (busy || !current) return;
      if (current.kind === 'card' || current.kind === 'stop') { markDone(current); void advance(); return; }
      if (els.next.dataset.advance === 'true') void advance(); else void tryIt();
    }
    async function advance() {
      const i = stepIndex(current.id), following = steps[i + 1];
      if (following && following.chapter === current.chapter) { await show(following.id); return; }
      chapterFinished(current.chapter, following);
    }
    function chapterFinished(chapter, following) {
      stopFigure();
      spotlight([]);
      phase = 'chapter';
      els.chapter.textContent = chapter.title;
      // Finishing the tour the first time ends it on the Mint, for its Bonus Pack (docs/tutorial.md#reward), unless
      // this account has already opened that pack; any other chapter end carries on, or ends with the chapter menu.
      const first = justCompleted;
      justCompleted = false;
      const reward = first ? host.tourReward?.() || 'ready' : null, toMint = first && reward !== 'opened';
      els.title.textContent = first ? lessons.completeTitle : chapter.doneTitle || 'Chapter complete';
      renderCopy(els.text, first ? lessons.completeText[reward] : chapter.doneText || '');
      els.figure.hidden = true;
      setStatus('');
      compact(false);
      setButtons({ next: toMint ? 'Go to the Mint' : following ? 'Next chapter' : 'Done' });
      els.next.onclick = () => {
        els.next.onclick = next;
        if (toMint) finishTour({ toMint: true });
        else if (following) void show(following.id);
        else finishTour({ showMenu: true });
      };
    }
    function finishTour({ showMenu = false, toMint = false } = {}) {
      stopFigure();
      spotlight([]);
      document.body.classList.remove('tour-stop');
      current = null; phase = 'idle';
      card.hidden = true;
      document.body.classList.remove('touring');
      els.next.onclick = next;
      host.endTour({ toMint });
      if (showMenu) openMenu();
    }

    els.next.onclick = next;
    els.show.onclick = () => {
      if (phase === 'result' && passed) { void tryIt(); return; }
      void demonstrate();
    };
    els.back.onclick = () => { const i = stepIndex(current?.id); if (i > 0) void show(steps[i - 1].id); };
    els.exit.onclick = () => finishTour();
    els.toggle.onclick = () => compact(!card.classList.contains('compact'));
    $('tour-menu-close').onclick = () => menu.close();
    // Start over clears every step; the tour having been finished once (completed) stays.
    $('tour-reset').onclick = () => { progress = { done: [], at: null, completed: progress.completed }; saveProgress(progress); renderMenu(); };

    return {
      openMenu, turnPlayed, engage,
      begin: (id = steps[0].id) => begin(id),
      active: () => Boolean(current),
      phase: () => phase,
      leave: () => { if (current) finishTour(); },
      progress: () => structuredClone(progress)
    };
  }

  root.ububallTour = { createTour, mountFigure, loadProgress, plainText };
})(globalThis);
