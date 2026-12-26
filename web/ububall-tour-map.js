'use strict';
/* The tour's map (docs/tutorial.md): a page of its own on the real rink. The chapters are stops along a path from your goal
   to theirs, and the one you pick says what is in it. An upright screen stands the rink on end. ububall-tour.js keeps the
   progress and runs the lessons. Styles are in ububall-tour.css. */
globalThis.ububallTourMap = (() => {
  const { clamp, set, still, upright, windowFrame, closeKey } = ububallPanels;
  const $ = id => document.getElementById(id), sheet = $('tour-map'), list = $('tour-stops'), bubble = $('tour-bubble'), lane = sheet.querySelector('.tour-lane');
  // The path through every chapter in order, in the rink's own units from its top left corner: on a level rink, and on one
  // standing on end. The level one keeps low, so there is room for the bubble above every stop. `r` is a stop's radius, `on`
  // the picked one's and `name` the size of its name.
  const LEVEL = { w: 880, h: 480, r: 27.3, on: 38, name: 14.6, path: [[0, 240], [60, 176], [78, 304], [164, 398], [280, 352], [388, 412], [498, 352], [608, 412], [716, 388], [800, 304], [822, 176], [882, 240]] };
  const ON_END = { w: 480, h: 880, r: 30.5, on: 42.5, name: 18.5, path: [[240, 880], [240, 772], [384, 700], [322, 562], [166, 546], [96, 410], [236, 360], [386, 312], [326, 174], [172, 220], [110, 82], [240, 0]] };
  const NET = 40, SVG = 'http://www.w3.org/2000/svg', CHECK = 'M5 12.5l5 5l10 -10.5';

  // One smooth line through the points, a piece at a time.
  function curve(points) {
    const at = n => points[clamp(0, n, points.length - 1)];
    return points.slice(1).map((to, i) => { const a = at(i - 1), b = points[i], c = at(i + 2);
      return `C${b[0] + (to[0] - a[0]) / 6} ${b[1] + (to[1] - a[1]) / 6} ${to[0] - (c[0] - b[0]) / 6} ${to[1] - (c[1] - b[1]) / 6} ${to[0]} ${to[1]}`; });
  }

  const around = ({ x, y }, w, h) => ({ left: x - w, right: x + w, top: y - h, bottom: y + h });

  // A dot for each lesson of a chapter: done, the one you are on (`now`), and the rest.
  function fillDots(el, steps, now) {
    el.replaceChildren(...steps.map((done, n) => { const dot = document.createElement('i'); dot.dataset.state = n === now ? 'now' : done ? 'done' : 'later'; return dot; }));
    el.setAttribute('aria-label', `${steps.filter(Boolean).length} of ${steps.length} lessons done`);
  }

  // start(n): go to chapter n. act(name): the key of a finished tour. reset() clears the progress and returns the new state.
  function create({ start, act, reset, leave }) {
    const key = bubble.querySelector('.cut-key'), title = bubble.querySelector('h2'), text = bubble.querySelector('p'), dots = bubble.querySelector('.tour-dots');
    let view = null, picked = 0, news = null, frame = null, said = '', later = 0, tick = null;

    // The rink as big as the page lets it be, with a line for the title under it, or on an upright screen the bubble. A page
    // too low for the bubble to stand over the stops has the rink on the left, and the bubble beside it. The lowest names end
    // over that line too.
    function place(page) {
      const base = windowFrame(page), on = upright.matches, map = on ? ON_END : LEVEL, k = on ? clamp(.86, Math.min(page.vw / 390, page.vh / 844), 1.5) : Math.max(base.u, .56), u = on ? .56 * k : base.u;
      const dock = on ? 172 * k : 121 * u, end = page.vh - (page.bar ? 8 + page.safe.foot : 30), top = on ? page.bar + 2 : base.head + 8 * u, foot = end - dock, side = on ? 24 * k : base.margin;
      const w = map.w + (on ? 0 : 2 * NET), h = map.h + (on ? 2 * NET : 0), s = Math.min((page.vw - 2 * side) / w, (foot - top) / h, on ? Infinity : (foot - top - 36) / 412), x = !on && 314 * s < 334 * k ? side + w * s / 2 : page.vw / 2, y = top + (foot - top) / 2;
      const spots = map.path.map(([px, py]) => ({ x: x + (px - map.w / 2) * s, y: y + (py - map.h / 2) * s })), r = Math.max(15, map.r * s);
      // `area` is where the bubble may stand. Its outline and block come out 22 under it, and the title's line stays clear of them.
      return { u, k, on, spots, r, big: Math.max(20, map.on * s), name: Math.max(11.5, map.name * s), lip: 11 * u, foot: 0, close: on ? closeKey(page.bar, page.vw - 8 * k, 0, u).close : base.close,
        area: { left: on ? 8 * k : base.margin, right: page.vw - (on ? 8 * k : base.margin), top: on ? foot : base.head, bottom: on ? end : foot - 22 * k }, title: { left: base.margin, top: foot, height: dock },
        rink: { x: x - 440 * s, y: y - 240 * s, w: 880 * s, h: 480 * s, corner: 100 * s, s, cy: y } };
    }
    ububallPanels.add({ name: 'tour', watch: [sheet], shown: () => document.body.dataset.shot === 'tour', pieces: () => ({}), also: () => [sheet], after,
      place(page) {
        const f = place(page);
        // At short heights the default paper can span both goals. Fit it between the end
        // stops or in the space beyond the rink, keeping the path and its keys full size.
        const first = f.spots[1], last = f.spots.at(-2);
        const room = Math.max(last.x - first.x - 2 * (f.big + 28), f.area.right - (f.rink.x + f.rink.w) - 40);
        const abovePath = Math.min(...f.spots.slice(3, -3).map(p => p.y)) - f.big - f.area.top;
        sheet.toggleAttribute('data-narrow', !f.on && (room < 540 * f.k || abovePath < 325 * f.k));
        set(sheet, { u: f.u, k: f.k, r: f.r, big: f.big, name: f.name, 'foot-x': f.title.left, 'foot-y': f.title.top, 'foot-h': f.title.height, dock: f.on ? f.area.right - f.area.left : clamp(220, room, 540 * f.k) });
        return f;
      } });

    // Once the keys are painted and the words fitted: put the stops on their path and the bubble by the one picked.
    function after(f, moving) {
      if (moving || !view) return;
      if (frame !== f) {
        frame = f;
        const pieces = curve(f.spots.map(p => [p.x, p.y])), from = `M${f.spots[0].x} ${f.spots[0].y}`, whole = from + pieces.join('');
        for (const path of lane.querySelectorAll('path')) path.setAttribute('d', whole);
        const ruler = document.createElementNS(SVG, 'path'), upTo = n => { ruler.setAttribute('d', from + pieces.slice(0, n).join('')); return ruler.getTotalLength(); };
        frame.reach = f.spots.map((_, n) => n && upTo(n) / upTo(pieces.length));
        // A name stands under its stop, or if too much is in the way there, over it or beside it. The second time round all
        // of them have a place to keep clear of.
        const stops = f.spots.slice(1, -1), out = 1.18 * f.r, names = frame.names = [];
        const shared = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        const plates = [...list.children].map(stop => stop.querySelector('.tour-name')).map(({ offsetWidth: w, offsetHeight: h }) => ({ w, h }));
        for (let turn = 0; turn < 2; turn++) stops.forEach((spot, n) => {
          const { w, h } = plates[n], others = [...stops.map(p => around(p, f.big, f.big)), ...names].filter((_, m) => m % stops.length !== n);
          const sides = [[0, out + h / 2], [0, -out - h / 2], [out + w / 2, 0], [-out - w / 2, 0]].map(([dx, dy]) => ({ dx, dy, ...around({ x: spot.x + dx, y: spot.y + dy }, w / 2, h / 2) }));
          const hidden = sides.map(side => others.reduce((sum, t) => sum + shared(side, t), 0));
          names[n] = sides.find((_, i) => hidden[i] < .12 * w * h) ?? sides[hidden.indexOf(Math.min(...hidden))];
        });
        [...list.children].forEach((stop, n) => set(stop, { x: stops[n].x, y: stops[n].y, 'name-x': names[n].dx, 'name-y': names[n].dy }));
      }
      set(lane, { walked: frame.reach[view.now < 0 ? frame.reach.length - 1 : view.now + 1].toFixed(4) });
      speak();
    }
    function speak() {
      const { on, area, spots, r, big, k, names, close } = frame, u = on ? frame.u : k, at = spots[picked + 1];
      if (!bubble.offsetWidth) return;
      // Wider, if that is what it takes to stay off the title's line.
      let wide = 540;
      do set(bubble, { wide: String(wide) }); while (!on && bubble.offsetHeight > area.bottom - area.top && (wide += 60) < 840);
      const w = bubble.offsetWidth, h = bubble.offsetHeight;
      const things = [{ left: close.x, right: close.x + close.w, top: close.y, bottom: close.y + close.h, weight: 60 }, ...names.flatMap((name, n) => n === picked ? [{ ...around(at, big, big), weight: 60 }] : [{ ...around(spots[n + 1], r, r), weight: 12 }, { ...name, weight: 1 }])];
      const to = { x: at.x, y: at.y, r: big + 10 * u }, how = on ? { most: 27 * k } : { most: 150 * u, things };
      const spot = on ? { x: area.left, y: area.bottom - h } : ububallSpeech.place({ w, h }, area, things, to, u, how);
      set(bubble, { x: spot.x, y: spot.y });
      ububallSpeech.draw(bubble, { w, h }, ububallSpeech.tail({ ...spot, w, h }, to, u, how), u);
      // It comes out of the stop that says it.
      const says = [picked, title.textContent, text.textContent, view.now].join('|');
      if (says === said) return;
      const first = !said;
      said = says;
      if (!still.matches) bubble.animate([{ scale: .2, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 300, delay: first ? 640 : 0, fill: 'backwards', easing: 'cubic-bezier(.2, 1.45, .4, 1)' });
    }

    function stopOf(chapter, n) {
      const li = document.createElement('li'), stop = document.createElement('button');
      stop.type = 'button'; stop.className = 'tour-stop';
      stop.innerHTML = `<span class="cut-key"><b class="block"></b><svg class="tour-check" viewBox="0 0 24 24" aria-hidden="true"><path d="${CHECK}"/><path d="${CHECK}"/></svg></span><span class="tour-name"></span>`;
      stop.querySelector('b').textContent = n + 1;
      stop.querySelector('.tour-name').textContent = chapter.name;
      // The stop you are on starts it, like its bubble's key.
      stop.onclick = () => { if (n === picked) start(n); else pick(n); };
      li.append(stop);
      li.style.setProperty('--n', n);
      return li;
    }
    function render() {
      if (list.childElementCount !== view.chapters.length) list.replaceChildren(...view.chapters.map(stopOf));
      view.chapters.forEach((chapter, n) => {
        const stop = list.children[n].firstChild, done = chapter.steps.every(Boolean);
        stop.dataset.state = n === view.now ? 'now' : done ? 'done' : 'later';
        stop.toggleAttribute('data-on', n === picked);
        stop.setAttribute('aria-pressed', n === picked);
        stop.setAttribute('aria-label', `${n + 1}. ${chapter.title}${done ? ', done' : n === view.now ? ', next' : ''}`);
      });
      const chapter = view.chapters[picked], done = view.chapters.filter(c => c.steps.every(Boolean)).length;
      title.textContent = news?.title ?? chapter.title;
      text.textContent = news?.text ?? chapter.blurb;
      const label = key.querySelector('.block');
      label.textContent = news?.key ?? 'Go';
      key.dataset.size = label.textContent.length > 6 ? 'long' : 'short';
      fillDots(dots, chapter.steps, picked === view.now ? chapter.steps.indexOf(false) : -1);
      dots.hidden = Boolean(news?.key);
      $('tour-count').textContent = `${done} of ${view.chapters.length} done`;
      $('tour-reset').hidden = !view.started;
    }
    function pick(n) {
      tick?.();
      picked = n; news = null;
      render();
      const stop = list.children[n].firstChild;
      if (!still.matches) stop.querySelector('.cut-key').animate([{ scale: .72 }, { scale: 1 }], { duration: 300, easing: 'cubic-bezier(.3, 1.9, .5, 1)' });
    }
    // `state`: { chapters: [{ title, name, blurb, steps: [done] }], now: the chapter to carry on with, started }.
    // `told`: { from: a chapter just finished, at: the stop with something to say, and its title, text, key and act }.
    function show(state, told = null) {
      clearTimeout(later);
      tick = null; said = '';
      view = state;
      if (told && !still.matches && !document.hidden) {
        // The rink lands with that chapter still to do. Then it is ticked off, and the path walks on to the next one.
        view = { ...state, now: told.from }; picked = told.from; news = null;
        sheet.toggleAttribute('data-quiet', true);
        render();
        tick = () => {
          clearTimeout(later);
          tick = null;
          sheet.toggleAttribute('data-quiet', false);
          view = state; picked = told.at; news = told;
          render();
          list.children[told.from].firstChild.querySelector('.cut-key').animate([{ scale: 1 }, { scale: 1.28, offset: .35 }, { scale: 1 }], { duration: 420, easing: 'ease-out' });
        };
        later = setTimeout(tick, 900);
      } else {
        sheet.toggleAttribute('data-quiet', false);
        picked = told?.at ?? Math.max(0, state.now); news = told;
        render();
      }
      if (gameUi.byKeys()) requestAnimationFrame(() => key.focus());
    }

    key.onclick = () => { if (news?.act) act(news.act); else start(picked); };
    $('tour-reset').onclick = async () => { const fresh = await reset(); if (fresh) show(fresh); };
    $('tour-map-close').onclick = leave;
    gameUi.onEscape(() => document.body.dataset.shot === 'tour', leave);
    return { show };
  }

  return { create, fillDots };
})();
