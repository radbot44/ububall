'use strict';
/* Home (docs/rink-stage.md, decision 23): the rink, and the menu cut to fit around it. Upright screens put the rink on
   top. This has where the seams between its pieces run, and where each name and emblem goes. ububall-panels.js cuts and paints
   them. Numbers are pixels of the design, and positions go to ububall-home.css as custom properties. */
(() => {
  if (document.documentElement.classList.contains('discord-activity')) return;
  const $ = id => document.getElementById(id), { upright, set, span, rinkSizes, printKey, H, V } = ububallPanels;

  // ---- The seams. Quick play is a small key set into Match, this far in from its edges. ----
  const inset = (seam, by, slope) => { const lean = Math.hypot(1, slope), at = dy => H(0, seam.at(0) - dy, slope); return { above: at(11 * by.u + by.in * lean), below: at(18 * by.u + by.tall + (7 * by.u + by.in + 7 * by.u) * lean) }; };
  function wideSeams({ u, vw, L, R, B, T, x0, x1, y0, y1, eaves: [left, right] }) {
    // The two beside a goal end behind a Medium one.
    const high = y1 - y0, back = 66.3 * u, matchPulse = H(x0 - back, y0 + .534 * high + 1.8 * u, -.1276), tourneyReplays = H(x1 + back, y0 + .5135 * high + 1.8 * u, -.128);
    const teamTour = V(vw / 2 - 112 * u, y1), tourOnline = V(vw / 2 + 268 * u, y1), row = B - 90 * u;
    return {
      match: { above: matchPulse, at: [L + 60 * u, T + 100 * u] }, pulse: { below: matchPulse, above: left, at: [L + 60 * u, y0 + 460 * u] },
      tournament: { above: tourneyReplays, at: [R - 60 * u, T + 90 * u] }, replays: { below: tourneyReplays, above: right, at: [R - 60 * u, y0 + 430 * u] },
      team: { below: left, left: teamTour, at: [L + 100 * u, row] }, tour: { right: teamTour, left: tourOnline, at: [vw / 2 + 90 * u, row] }, online: { below: right, right: tourOnline, at: [R - 100 * u, row] },
      quick: { ...inset(matchPulse, { u, in: 15 * u, tall: 66 * u }, -.1276), box: { L: L + 15 * u, R: x0 - 58 * u }, off: 15 * u, at: [L + 120 * u, matchPulse.at(L + 120 * u) - 70 * u] }
    };
  }
  // The rink across the top, and the panels in two columns between it and the tabs.
  function tallSeams({ u, X, Y, L, mid }) {
    const middle = V(X(222), Y(.3), .13), low = V(X(262), Y(.8), .13), seam = (f, slope) => H(mid, Y(f), slope);
    const matchOnline = seam(.36, -.1), onlineTeam = seam(.655, .07), pulseTourney = seam(.235, .09), tourneyReplays = seam(.455, -.07), replaysTour = seam(.655, .07);
    return {
      match: { above: matchOnline, left: middle, at: [X(60), Y(.2)] }, pulse: { above: pulseTourney, right: middle, at: [X(330), Y(.12)] },
      tournament: { below: pulseTourney, above: tourneyReplays, right: middle, at: [X(330), Y(.34)] }, replays: { below: tourneyReplays, above: replaysTour, right: middle, at: [X(330), Y(.56)] },
      online: { below: matchOnline, above: onlineTeam, left: middle, at: [X(100), Y(.5)] }, team: { below: onlineTeam, left: low, at: [X(100), Y(.85)] }, tour: { below: replaysTour, right: low, at: [X(330), Y(.85)] },
      quick: { ...inset(matchOnline, { u, in: 13 * u, tall: 74 * u }, -.1), box: { L: L + 13 * u }, left: V(X(222) - 13 * u, Y(.3), .13), at: [X(60), matchOnline.at(X(60)) - 70 * u] }
    };
  }

  // ---- The panels themselves. Emblems hang from the right edge; the bottom row's labels hang from the bottom.
  // label: x (negative from the right), y, size, the most width it may take, and the panel width that was drawn for.
  const PANELS = {
    match: { id: 'home-new-match', icon: 'arrows-left-right', art: [250, -70, 225, -8], label: [17, 70, 90, 272, 360] },
    pulse: { id: 'lobby-pulse', icon: 'activity', art: [143, 95, 150, 0], label: [22, 92, 86, 266, 338], flip: true },
    tournament: { id: 'lobby-tournament', icon: 'trophy', art: [194, 75, 205, 8], label: [-308, 70, 52, 286, 359] },
    replays: { id: 'replays-open', icon: 'movie', art: [183, -50, 200, -8], label: [-268, 112, 66, 248, 333] },
    tour: { id: 'tour-open', icon: 'help', art: [195, 5, 230, 8], label: [66, 160, 100, 300, 414], flash: '#ffffffc0', low: true },
    online: { id: 'online-open', icon: 'world', art: [279, 0, 370, 0], label: [84, 212, 146, 560, 692], low: true },
    team: { id: 'home-team', label: [34, 158, 58, 242, 786], low: true },
    // Quick play is set into Match, so it goes wherever Match goes.
    quick: { id: 'home-play', round: 5.2, with: 'match' }
  };
  const UPRIGHT = {
    match: { art: [190, 34, 190, -8], label: [26, 84, 88, 330, 0] },
    pulse: { art: [150, 104, 140, 0], label: [30, 86, 66, 205, 0] },
    tournament: { art: [150, 10, 160, 8], label: [28, 78, 45, 232, 0] },
    replays: { art: [140, 0, 160, -8], label: [34, 78, 62, 255, 0] },
    online: { art: [230, 0, 300, 0], label: [28, 148, 95, 330, 0] },
    tour: { art: [170, 10, 190, 8], label: [40, 112, 66, 170, 0] },
    team: { label: [28, 284, 56, 396, 0] }
  };
  const specOf = name => upright.matches ? { ...PANELS[name], ...UPRIGHT[name] } : PANELS[name];
  function pieces(f) {
    const { u, grow } = f, seams = upright.matches ? tallSeams(f) : wideSeams(f);
    return Object.fromEntries(Object.keys(PANELS).map(name => {
      const { id, icon, art, flip, flash, round, with: beside, low } = specOf(name), scale = low ? grow : 1;
      return [name, { host: $(id), ...seams[name], ...(name === 'quick' && { depth: 7 * u, r: 9 }), flip, flash, round, with: beside, art: icon && (cut => {
        const [right, y, size, turn] = art;
        return [icon, cut.w / u - right * scale, y, size * scale, turn];
      }) }];
    }));
  }
  // Names lean by this much. (ububall-home.css has the angles.)
  const RISE = { match: -.128, pulse: -.105, tournament: -.128, replays: -.135 };
  function placed({ frame: { u, grow }, cuts, usual }) {
    for (const [name, cut] of Object.entries(cuts)) {
      const room = usual.cuts[name] ?? cut, { id, label, low } = specOf(name), host = $(id), scale = low ? grow : 1, dx = room.x - cut.x, dy = room.y - cut.y;
      if (name === 'quick') {
        // In the middle of the key as it is beside a Medium goal, unless this one's leaves it less room than any size does.
        const lost = room.w - cut.w > 2;
        set(host, { off: lost || upright.matches ? 0 : cut.w - room.w - 17.4 * u });
        set(host.querySelector('strong'), { most: (lost ? cut.w : room.w) - 20 * u });
        continue;
      }
      const team = name === 'team', [from, y, size, wide, drawn] = label, lost = team ? 0 : Math.max(0, drawn - room.w / u);
      // Pulse's top edge falls to the left, so its name comes down as the panel gets wider.
      const dip = name === 'pulse' && !upright.matches ? .1276 * Math.max(0, room.w / u - drawn) : 0, top = low ? room.h - y * u * scale : (y + dip) * u;
      let x = from < 0 ? room.w + (from + lost) * u : from * u, most = (wide - lost) * u;
      // Names stay where they are as long as they are clear of the goal beside them. Their letters lean and stand out a
      // little past the end.
      if (RISE[name] && !upright.matches) for (const { face, x: ox, y: oy } of [room, cut]) {
        const y = top + room.y - oy, { x: left, w } = span(face, y + .1 * size * u, y + .82 * size * u, RISE[name], x + room.x - ox), from = left + ox - room.x + 10 * u, to = from + w - (16 + .2 * size) * u;
        if (from > x) { most -= from - x; x = from; }
        most = Math.min(most, to - x);
      }
      // Narrow lineups show each super's icon without its name.
      if (team) host.toggleAttribute('data-narrow', (room.w - (upright.matches ? 62 : 356) * u) / 3 < 104);
      set(host, { 'label-x': x + dx, 'label-y': top + dy, 'label-size': size * u * scale, grow: String(scale) });
      // On upright screens your team's name stands on its foot, and rises under an edge that falls.
      const lid = { lid: '', fall: '' };
      if (team && upright.matches) {
        const side = room.face.map(p => ({ x: p.y, y: p.x })), edge = at => span(side, at, at).x, start = edge(x), foot = top + .95 * size * u * scale;
        Object.assign(lid, { lid: foot - start - 12 * u * scale, fall: String(.07 + (edge(x + most) - start) / most) });
      }
      for (const words of host.querySelectorAll('.fit')) set(words, { most, ...lid });
    }
  }

  // What stands on the ice, here and on the Online board: the key into a match, and a waiting match's score and note. They go
  // by the opening, so another rink leaves them be. The keys keep one size as long as there is room for them, and lift clear of
  // panels that climb beside the ice.
  function onIce({ u, across, open, climb }, moving) {
    if (moving) return;
    const unit = across / 1150, cta = document.querySelector('.demo-cta'), end = $('home-end-match'), score = document.querySelector('.scoreboard .bug-center'), note = document.querySelector('.demo-hook');
    printKey(cta, u); printKey(end, u);
    const room = open.w * .46, shrunk = half => !upright.matches && half > room ? room / half : 1; // 235 and 100: as in ububall-home.css.
    // Two keys move over together before they get smaller.
    const own = cta.offsetWidth / 2, past = end.offsetWidth ? Math.max(100, 235 * unit) + end.offsetWidth : own, aside = Math.min(Math.max(0, past - room), Math.max(0, past - own) / 2);
    const half = past - aside, fit = shrunk(half), raise = half > open.w / 2 - open.corner ? climb ?? 0 : 0;
    // A waiting match has its score and a note at the top of the ice, or only what fits above those keys.
    const scoreFit = shrunk(Math.max(score.offsetWidth, note.offsetWidth) / 2), top = Math.max(8, .03 * open.h), noteTop = top + score.offsetHeight * scoreFit + 10;
    const spare = open.h - Math.max(18, 50 * unit) - raise - cta.offsetHeight * fit / 2;
    set(rinkSizes, { 'score-top': top, 'score-fit': scoreFit.toFixed(4), 'score-on': noteTop - 10 <= spare ? '1' : '0',
      'note-top': noteTop, 'note-on': noteTop + note.offsetHeight * scoreFit <= spare ? '1' : '0', 'keys-fit': fit.toFixed(4), 'keys-raise': raise, 'keys-aside': aside });
  }
  function after(f, moving) {
    onIce(f, moving);
    for (const { host } of Object.values(home.made)) { const name = host.querySelector(':scope > strong'); if (name) host.style.setProperty('--name-fit', name.style.getPropertyValue('--fit')); }
  }
  window.ububallHome = { onIce };
  // End sits on the ice, so it rides with the rink.
  const rideEnd = trip => { const box = $('home-end-match').getBoundingClientRect(); if (box.width) trip.join($('home-end-match'), box.x, box.y); };

  const { body } = document;
  const home = ububallPanels.add({ name: 'home', ice: 'centre', pieces, placed, after, riding: rideEnd, watch: [$('lobby-menu'), $('home-team')],
    shown: () => body.dataset.shot === 'home' && !('tournament' in body.dataset) && !('online' in body.dataset),
    visible: () => $('online-open').getClientRects().length > 0 });
  new ResizeObserver(ububallPanels.settle).observe($('online-open'));
  new MutationObserver(() => { if (home.trip && !$('home-end-match').hidden) rideEnd(home.trip); }).observe($('home-end-match'), { attributeFilter: ['hidden'] });
})();
