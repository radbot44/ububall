'use strict';
/* The boards of the play menus, Team and Collection (docs/rink-stage.md, decision 25): where the seams between each one's
   pieces run. ububall-panels.js finds the rink's place and cuts them. Numbers are the design's own pixels: 1910 x 991, and
   390 x 844 on upright screens. Looks are in ububall-cuts.css. */
(() => {
  const $ = id => document.getElementById(id), { H, V, upright } = ububallPanels, { body } = document;
  const through = (...stops) => n => {
    let i = 1;
    while (i < stops.length - 1 && n > stops[i][0]) i++;
    const [a, from] = stops[i - 1], [b, to] = stops[i];
    return from + (n - a) / (b - a) * (to - from);
  };
  // The design's pixels on this window's board, whose side panels and bottom row are more or less wide and tall.
  function wideDesign(f) {
    const X = through([43, f.L], [380, f.vw / 2 - 575 * f.u], [955, f.vw / 2], [1530, f.vw / 2 + 575 * f.u], [1867, f.R]), Y = through([72.6, f.T], [702.9, f.y1], [961, f.B]);
    return { X, Y, at: (x, y) => [X(x), Y(y)], h: (x, y, slope) => H(X(x), Y(y), slope), v: (x, y = 703, lean) => V(X(x), Y(y), lean) };
  }
  // Upright, the ice's foot was drawn at 245 and the floor at 834. `bands` are the rows between them: where each ends, and
  // the least it can do with. A short window takes from each what it has to spare.
  function tallDesign(f, ...bands) {
    const { X, k } = f, tall = f.Y(1) - f.Y(0), short = Math.max(0, 589 * k - tall), scale = short ? k : tall / 589, stops = [[245, f.Y(0)]];
    const drawn = bands.map(([end], i) => end - (bands[i - 1]?.[0] ?? 245)), spare = bands.map(([, least], i) => Math.max(0, drawn[i] - least)), all = spare.reduce((sum, n) => sum + n, 0);
    bands.forEach(([end], i) => stops.push([end, stops[i][1] + drawn[i] * scale - short * spare[i] / all]));
    const Y = through(...stops);
    return { X, Y, at: (x, y) => [X(x), Y(y)], h: (x, y, slope) => H(X(x), Y(y), slope), v: (x, y, lean = .2) => V(X(x), Y(y), lean) };
  }
  // The stretch between two seams, shared out in these proportions at height `y`: each part's seams, and a point in it.
  function share(from, to, y, widths) {
    const a = from.at(y), all = widths.reduce((sum, w) => sum + w, 0), edges = [a];
    for (const w of widths) edges.push(edges.at(-1) + (to.at(y) - a) * w / all);
    const seams = edges.map((x, i) => i === 0 ? from : i === widths.length ? to : V(x, y, from.lean));
    return widths.map((_, i) => ({ right: seams[i], left: seams[i + 1], at: [(edges[i] + edges[i + 1]) / 2, y] }));
  }
  // ---- Match setup. A side panel for each team, or for a tournament's field and the players in it. Under the ice: the
  // size, what it is played to and on, the rules that mix in, and Start. A 1v1 only chooses its rules. ----
  const sheet = $('roster-dialog'), rules = ['pulse', 'blitz', 'classic'].map(rule => $('rule-' + rule).parentElement), wings = [0, 1].map(side => $('wing-' + side).parentElement);
  const kind = () => sheet.dataset.for !== 'cpu' ? 'duel' : sheet.hasAttribute('data-room') ? 'room' : sheet.dataset.game === 'tournament' ? 'tournament' : 'match';
  const custom = () => !$('custom-edit').hidden;
  function setupHosts() {
    const now = kind(), [left, right] = now === 'tournament' ? [$('tournament-field'), $('tournament-teams')] : wings;
    return { left, right, size: $('board-size'), first: custom() ? $('custom-edit') : $('goal-pick'), second: custom() ? $('custom-clear') : $('rink-pick'),
      mods: now === 'room' || now === 'duel' ? rules : [...rules, $('custom-open')], start: now === 'duel' ? $('sheet-next') : now === 'room' && !sheet.hasAttribute('data-host') ? $('room-ready') : $('sheet-start') };
  }
  const named = list => Object.fromEntries(list.map((piece, i) => ['mod' + i, piece]));
  // Start's emblem peeks out from behind the word.
  const startArt = (u, icon = 'player-play') => ({ w, h }) => { const size = Math.min(h, .5 * w); return [icon, (w - .96 * size) / u, (h - 1.02 * size) / u, size / u, -8]; };
  function setupWide(f) {
    const { v, h, at, Y } = wideDesign(f), hosts = setupHosts(), row = f.eaves, duel = kind() === 'duel';
    // Beside a rink that leaves more room than was drawn, the row under it is wider too.
    const more = .3 * Math.max(0, f.x0 - f.L - 337 * f.u) / f.u, size = v(484 - more), start = v(1206 + more), middle = v(842), top = h(840, 836, -.045);
    const mods = share(size, start, Y(duel ? 850 : 890), [1.02, 1, 1.06, 1.1].slice(0, hosts.mods.length));
    return { left: { host: hosts.left, above: row[0], at: at(110, 200) }, right: { host: hosts.right, above: row[1], at: at(1800, 330), not: f.notch, flip: true },
      size: { host: hosts.size, below: row[0], left: size, at: at(250, 860), words: [.36, .86], even: true },
      ...(duel ? {} : { first: { host: hosts.first, below: row[0], right: size, left: middle, above: top, at: at(640, 775), words: [.14, .88] },
        second: { host: hosts.second, right: middle, left: start, above: top, at: at(1000, 765), words: [.14, .86] } }),
      ...named(mods.map((part, i) => ({ host: hosts.mods[i], ...part, below: duel ? !i && row[0] : top, words: [.16, .9] }))),
      start: { host: hosts.start, below: row[1], right: start, at: at(1560, 860), words: [.26, .86], art: startArt(f.u) } };
  }
  function setupTall(f) {
    const duel = kind() === 'duel', { v, h, at, Y } = duel ? tallDesign(f, [452, 188], [668, 130], [834, 96]) : tallDesign(f, [446, 188], [566, 100], [704, 108], [834, 88]), hosts = setupHosts(), centre = v(198, 300, .12), a = h(8, duel ? 452 : 446, -.06), c = h(8, duel ? 668 : 704, -.06), L = V(f.L - 99, 0, 0), R = V(f.R + 99, 0, 0);
    const start = { host: hosts.start, below: c, at: at(195, 760), words: [.14, .9], art: startArt(f.u) };
    const panels = { left: { host: hosts.left, above: a, left: centre, at: at(60, 340) }, right: { host: hosts.right, above: a, right: centre, at: at(330, 340), flip: true }, start };
    if (duel) return { ...panels, ...named(share(v(8 - 99, 560), v(382 + 99, 560), Y(560), [99, 126, 122, 126, 99]).slice(1, 4).map((part, i) => ({ host: hosts.mods[i], ...part, right: i ? part.right : L, left: i < 2 ? part.left : R, below: a, above: c, words: [.2, .85] }))) };
    const b = h(8, 566, -.06), size = v(196, 504), first = h(190, 488, -.045), across = h(8, 635, -.05), down = v(195, 635);
    return { ...panels, size: { host: hosts.size, below: a, above: b, left: size, at: at(90, 504), words: [.16, .9] },
      first: { host: hosts.first, below: a, above: first, right: size, at: at(300, 459), words: [.14, .9] }, second: { host: hosts.second, below: first, above: b, right: size, at: at(290, 519), words: [.14, .9] },
      ...named(hosts.mods.map((host, i) => ({ host, [i % 2 ? 'right' : 'left']: i === 2 && hosts.mods.length === 3 ? null : down, below: i > 1 ? across : b, above: i > 1 ? c : across, at: at(i % 2 ? 290 : 95, i > 1 ? 662 : 596), words: [.14, .9] }))) };
  }
  ububallPanels.add({ name: 'setup', watch: [sheet.querySelector('.mode-step')], ice: 'centre', tall: { most: 640, least: 520 }, shown: () => body.dataset.shot === 'rules' && !('blueprint' in body.dataset), variant: () => kind() + custom() + sheet.hasAttribute('data-host'),
    pieces: f => upright.matches ? setupTall(f) : setupWide(f), also: () => [$('cancel-roster'), $('room-last')],
    all: [...wings, $('tournament-field'), $('tournament-teams'), $('board-size'), $('goal-pick'), $('rink-pick'), $('custom-edit'), $('custom-clear'), ...rules, $('custom-open'), $('sheet-start'), $('sheet-next'), $('room-ready')] });
  new MutationObserver(ububallPanels.refresh).observe(sheet, { attributeFilter: ['data-for', 'data-game', 'data-room', 'data-host'] });

  // ---- A tournament's bracket, on the ice. The match picked in it is on the left and that match's round on the right.
  // Under the ice: what the match leads to beside the keys for looking around, what else to do, and the main thing. ----
  const extras = () => [0, 1, 2, 3].map(i => $('t-act-' + i)).filter(host => !host.hidden), mainIcon = () => $('t-main').dataset.art;
  function bracketWide(f) {
    const { h, at, X, Y } = wideDesign(f), row = f.eaves, acts = extras(), top = acts.length ? h(800, 826, -.045) : null;
    // However small the window, up to three of those keys have room for their words: the big ones beside them give it.
    const less = Math.max(0, Math.min(384, .5 * (f.R - f.L)) - X(1206) + X(400)), first = V(X(400) - .6 * less, Y(703)), start = V(X(1206) + .4 * less, Y(703));
    return { left: { host: $('t-match'), above: row[0], at: at(110, 200) }, right: { host: $('t-round'), above: row[1], at: at(1800, 330), not: f.notch, flip: true },
      trophies: { host: $('t-trophies'), below: row[0], left: first, at: at(200, 860), middle: true },
      note: { host: $('t-note'), below: row[0], right: first, left: start, above: top, at: at(800, 765), words: acts.length ? [.32, .68] : [.3, .8], still: true },
      ...named(share(first, start, Y(890), acts.map(() => 1)).map((part, i) => ({ host: acts[i], ...part, below: top, middle: true }))),
      main: { host: $('t-main'), below: row[1], right: start, at: at(1560, 860), words: [.26, .86], art: startArt(f.u, mainIcon()) } };
  }
  function bracketTall(f) {
    const acts = [$('t-trophies'), ...extras()], rows = Math.ceil(acts.length / 2), tall = 62, foot = 716, over = foot - rows * tall, { v, h, at } = tallDesign(f, [over - 46, 188], [over, 42], [foot, 50 * rows], [834, 88]), a = h(8, over - 46, -.06), centre = v(198, 300, .12), down = v(195, over);
    const line = i => h(8, over + i * tall, -.05);
    return { left: { host: $('t-match'), above: a, left: centre, at: at(60, 330) }, right: { host: $('t-round'), above: a, right: centre, at: at(330, 330), flip: true },
      note: { host: $('t-note'), below: a, above: line(0), at: at(195, over - 24), words: [.12, .9], still: true },
      ...named(acts.map((host, i) => ({ host, [i % 2 ? 'right' : 'left']: i % 2 || i + 1 < acts.length ? down : null, below: line(i >> 1), above: line((i >> 1) + 1), at: at(i % 2 ? 290 : 95, over + ((i >> 1) + .5) * tall - 4), words: [.14, .9] }))),
      main: { host: $('t-main'), below: line(rows), at: at(195, 775), words: [.1, .86], art: startArt(f.u, mainIcon()) } };
  }
  ububallPanels.add({ name: 'bracket', watch: [$('tournament-panel')], ice: 'centre', tall: { most: 640, least: 520 }, shown: () => body.dataset.shot === 'home' && 'tournament' in body.dataset, variant: () => extras().length + mainIcon(),
    pieces: f => upright.matches ? bracketTall(f) : bracketWide(f), also: () => [$('t-leave')], all: document.querySelectorAll('#tournament-panel > .cut') });

  // ---- Online: you, whoever you play, and two ways to find them. A search has two of its own. ----
  const looking = () => !$('online-cancel-queue').hidden;
  // An emblem as big as its piece has room for, a little of it past the edge: how far in from the right, and how much of the height.
  const emblem = (icon, u, from, tall, most, turn = 0) => ({ w, h }) => { const size = Math.min(most * u, h * tall); return [icon, (w - size * from) / u, (h - size) / 2 / u, size / u, turn]; };
  function onlineHosts(u) {
    return looking() ? { side: { host: $('online-cancel-queue'), art: emblem('x', u, 1.1, .8, 230) }, main: { host: $('online-practice'), art: startArt(u) } }
      : { side: { host: $('online-private'), art: emblem('plus', u, 1.1, .9, 250) }, main: { host: $('online-public'), art: emblem('world', u, 1.12, 1.1, 360) } };
  }
  function onlineWide(f) {
    const { v, at } = wideDesign(f), row = f.eaves, { side, main } = onlineHosts(f.u), split = v(looking() ? 640 : 800);
    return { left: { host: $('online-you'), above: row[0], at: at(110, 200) }, right: { host: $('online-them'), above: row[1], at: at(1800, 330), not: f.notch, flip: true },
      side: { ...side, below: row[0], left: split, at: at(200, 860), words: [.3, .8] }, main: { ...main, below: row[1], right: split, at: at(1560, 860), words: [.28, .7] } };
  }
  function onlineTall(f) {
    const { v, h, at } = tallDesign(f, [452, 188], [680, 150], [834, 100]), { side, main } = onlineHosts(f.u), a = h(8, 452, -.06), b = h(8, 680, -.06), centre = v(198, 300, .12);
    return { left: { host: $('online-you'), above: a, left: centre, at: at(60, 340) }, right: { host: $('online-them'), above: a, right: centre, at: at(330, 340), flip: true },
      main: { ...main, below: a, above: b, at: at(195, 560), words: [.06, .86] }, side: { ...side, below: b, at: at(195, 770), words: [.12, .82] } };
  }
  ububallPanels.add({ name: 'online', watch: [$('online-board')], ice: 'centre', tall: { most: 640, least: 520 }, shown: () => body.dataset.shot === 'home' && 'online' in body.dataset, variant: looking,
    pieces: f => upright.matches ? onlineTall(f) : onlineWide(f), after: (f, moving) => window.ububallHome?.onIce(f, moving), also: () => [$('online-close')], all: document.querySelectorAll('#online-board > .cut') });

  // ---- Half a rink, for Team and Collection. Past its centre line is a shelf of ubus, cut around the centre circle, with the
  // main thing to do at its foot. What the half on show is about goes under the ice. Which end it is only swaps the shelf
  // and the ice: whatever is said and done stays in the same order. ----
  const on = (...ids) => ids.map($).filter(host => !host.hidden);
  // Pieces next to each other from one place to another, split at these parts of the way. `ends` are the seams outside them.
  function along(hosts, from, to, parts, y, ends = [], more = {}) {
    const stops = [from, ...parts.map(part => from + (to - from) * part), to], last = hosts.length - 1;
    return hosts.map((host, i) => ({ host, right: i ? V(stops[i], y) : ends[0], left: i < last ? V(stops[i + 1], y) : ends[1], at: [(stops[i] + stops[i + 1]) / 2, y], ...more }));
  }
  const SPLITS = { 0: [], 1: [], 2: [.393], 3: [.24, .47], 4: [.18, .35, .53] }, TALL_SPLITS = { ...SPLITS, 2: [.36], 3: [.25, .49], 4: [.19, .37, .55] }, TABS = [{ 0: [], 1: [], 2: [.42], 3: [.35, .59] }, { 0: [], 1: [], 2: [.52], 3: [.38, .69] }];
  // `tabs` stand on the shelf, and `about` under the ice at `parts`. `acts` end with the main one. `clear` is what else the
  // shelf keeps out of the way of.
  function halfWide(f, { shelf, tabs = [], about, parts, acts, actParts = SPLITS[acts.length], icon, clear = [] }) {
    const { u, side, mid, L, R } = f, Y = through([72.6, f.T], [757, f.y1], [961, f.B]), wall = V(mid, 0, 0), y = Y(875);
    const past = side ? { left: wall } : { right: wall }, low = H(side ? (L + mid) / 2 : (mid + R) / 2, Y(808), -.05), lid = tabs.length ? H(0, f.T + Math.max(87 * u, 42)) : null;
    // Under the ice, the row climbs beside its corner if that is round.
    const climb = f.flat ? H(0, f.y1 + 3 + f.half) : H(side ? f.x1 - 38 * u : f.x0 + 38 * u, f.y1 - 40 * u, -.1), [under, foot] = side ? [low, climb] : [climb, low];
    return { shelf: { host: shelf, ...past, free: true, below: lid, above: low, not: [{ circle: [mid, f.cy, f.reach + 3] }, ...(lid || side ? [] : clear)], at: [side ? L + 90 * u : R - 90 * u, Y(600)] },
      ...pieces('tab', along(tabs, side ? L : mid, side ? mid : R, TABS[side][tabs.length], Y(116), side ? [null, wall] : [wall, V(mid + (R - mid) * .8, Y(116))], { free: true, above: lid, words: [.12, .84] })),
      ...pieces('about', along(about, L, mid, parts, y, [null, wall], { below: under, even: true }).map(piece => ({ ...piece, words: side || piece.host.matches('button') ? [.33, .73] : [.16, .9] }))),
      ...pieces('act', along(acts, mid, R, actParts, y, [wall, null], { below: foot, words: [.24, .8] }).map((piece, i, all) => i < all.length - 1 ? piece : { ...piece, art: startArt(u, icon) })) };
  }
  // Upright, a column beside the ice has four places, two on either side of the centre circle's middle. A tab takes one, and
  // the last thing takes what is left.
  function halfTall(f, { shelf, tabs = [], extra = [], head, acts, icon }) {
    const { side, mid, X, P, T, L, R } = f, wall = V(mid, 0, 0), past = side ? { left: wall } : { right: wall }, foot = H(0, f.y1 + 3 + f.half), low = H(X(195), f.B - P(96), -.04);
    const column = [...tabs, ...extra], end = f.y1 + 3 + f.half, half = Math.max(4, column.length) / 2, x = side ? (L + mid) / 2 - P(14) : (mid + R) / 2 + P(14);
    const steps = column.map((host, i) => i === column.length - 1 ? end : i < half ? T + (f.cy - T) * (i + 1) / half : f.cy + (end - f.cy) * (i + 1 - half) / half);
    // Words go over or under the centre circle, on a piece with room for that. Where there is little beside it either, they are as
    // far from its middle as they get.
    const round = f.reach + 3 + 24 * f.u, little = (side ? mid - L : R - mid) - f.reach < Math.max(90, 130 * f.u);
    const beside = i => {
      const top = steps[i - 1] ?? T, foot = steps[i], tall = foot - top, over = (f.cy - round - top) / tall, under = (foot - f.cy - round) / tall, word = 22 / tall;
      if (Math.max(over, under) >= Math.max(.2, word)) return over > under ? [.18, Math.min(.86, over + .06)] : [Math.max(.14, 1 - under), .92];
      return !little ? [.14, .86] : f.cy - top > foot - f.cy ? [.1, .1 + word] : [.92 - word, .92];
    };
    return { shelf: { host: shelf, free: true, below: foot, above: low, at: [X(195), f.y1 + P(120)] },
      ...pieces('tab', column.map((host, i) => ({ host, ...past, free: true, below: i ? H(0, steps[i - 1]) : null, above: H(0, steps[i]), not: [{ circle: [mid, f.cy, f.reach + 3] }], at: [x, (steps[i] + (steps[i - 1] ?? T)) / 2], words: beside(i) }))),
      ...(head ? { head: { host: head, free: true, box: { L: Math.max(X(118), f.brand + P(8)), R: f.close.x - P(8), T: f.close.y, B: f.close.y + f.close.h }, depth: Math.max(3, 7 * f.u), r: 10, at: [X(220), f.close.y + f.close.h / 2], words: [.08, .92] } } : {}),
      ...pieces('act', along(acts, L, R, TALL_SPLITS[acts.length], f.B - P(44), [], { free: true, below: low, words: [.14, .9] }).map((piece, i, list) => i < list.length - 1 ? piece : { ...piece, art: startArt(f.u, icon) })) };
  }
  const pieces = (name, list) => Object.fromEntries(list.map((piece, i) => [name + i, piece]));
  const visible = hosts => hosts.map(host => +!host.hidden).join('');

  // ---- Your team: who plays on the ice, and who could on the shelf. ----
  const step = sheet.querySelector('.team-step'), teamHosts = [...step.querySelectorAll(':scope > .cut')];
  const tabs = () => on('tab-collection', 'tab-bench', 'tab-supers'), extra = () => on('lobby-panel', 'team-size', 'team-random', 'guest-reroll'), acts = () => on('lobby-leave', 'lobby-rules', 'team-once', 'team-keep', 'start-match');
  function teamWide(f) {
    const lobby = !$('lobby-panel').hidden, bar = $('team-bar'), keys = acts();
    const common = { shelf: $('team-shelf'), tabs: tabs(), icon: 'check', clear: f.notch };
    if (!lobby) return halfWide(f, { ...common, about: [bar, ...extra()], acts: keys,
      parts: extra().length ? [$('team-size').hidden ? .545 : f.u < .55 ? .56 : .58] : [] });
    if (Math.min(f.mid - f.L, f.R - f.mid) >= 310) return halfWide(f, { ...common, about: [...extra(), bar], parts: [.68], acts: keys });
    // Use the longer shelf edge for Leave, Rules and any team controls. A guest needs no team picker.
    const teamKeys = bar.querySelector('.cut-key:not([hidden])'), about = [$('lobby-panel')];
    if (teamKeys) keys.unshift(bar);
    if (!f.side) return halfWide(f, { ...common, about, parts: [], acts: keys,
      actParts: teamKeys ? keys.length === 4 ? [.27, .46, .65] : [.35, .58] : SPLITS[keys.length] });
    const ready = keys.pop();
    about.push(...keys);
    const parts = teamKeys ? keys.length === 3 ? [.42, .68, .84] : [.5, .8]
      : keys.length === 1 ? [.68] : f.mid - f.L < 330 ? [.58, .79] : [.5, .75];
    return halfWide(f, { ...common, about, parts, acts: [ready] });
  }
  ububallPanels.add({ name: 'team', watch: [step], ice: () => sheet.dataset.side === '1' ? 'right' : 'left', shown: () => body.dataset.shot === 'team', variant: () => visible(teamHosts),
    pieces: f => upright.matches ? halfTall(f, { shelf: $('team-shelf'), tabs: tabs(), extra: extra(), head: $('team-bar'), acts: acts(), icon: 'check' })
      : teamWide(f),
    lists: [$('roster-options'), $('team-bench'), $('roster-super-grid')], also: () => [$('cancel-roster')], all: teamHosts });
  new MutationObserver(ububallPanels.refresh).observe(sheet, { attributeFilter: ['data-side'] });

  // ---- Collection: the ubu on the ice in four ways, and the rest of yours. ----
  const main = document.querySelector('main[data-screen="collection"]'), looks = ['ice-card', 'ice-ubu', 'ice-token', 'ice-sound'], shelves = [...main.querySelectorAll('.cut')].filter(host => !host.parentElement.closest('.cut'));
  const go = () => on('play-with-ubus', 'collection-packs', 'collection-signin', 'collection-retry'), views = () => on(...looks), open = () => on('collection-open');
  const goIcon = () => ({ 'collection-packs': 'sparkles', 'collection-retry': 'rotate-clockwise' })[go()[0]?.id] ?? 'player-play';
  ububallPanels.add({ name: 'collection', watch: [main], ice: 'left', shown: () => body.dataset.shot === 'collection', variant: () => visible(shelves) + goIcon(),
    pieces: f => upright.matches ? halfTall(f, { shelf: $('collection'), tabs: views().length ? views() : open(), acts: go(), icon: goIcon() })
      : halfWide(f, { shelf: $('collection'), about: views().length ? views() : open(), parts: views().length ? [.226, .476, .747] : [], acts: go(), icon: goIcon() }),
    lists: [$('ubus')], all: shelves });
})();
