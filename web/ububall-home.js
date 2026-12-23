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
  // The board is laid out for a Medium rink, then cut to the one on show: its proportions, corners and goals.
  const RINK = { w: 880, h: 480, frameW: 1000 };
  let ice = { w: 880, h: 480, x: .06, y: .1, frameW: 1000, frameH: 600, corner: 100, goals: [-1, 1].map(() => ({ top: -70, bottom: 70, depth: 38 })) };
  // The largest ice that fits where a Medium rink would be `wide` across, and `s`, pixels per rink unit. The board
  // always leaves room for the Medium rink's height, so it never changes size itself.
  function iceBox(wide) {
    const ratio = ice.h / ice.w, most = wide * RINK.h / RINK.w;
    const w = Math.min(wide, most / ratio), h = w * ratio;
    return { w, h, s: Math.min(w / ice.w, h / ice.h) };
  }

  const { line, around, inset, lift, meet, outline, trace, pushed, smooth, paint, sketch, halftone, DOTS } = ububallMould;

  // ---- Where everything goes for this window. `u` is one pixel of the 1910 x 991 design. ----
  // Phones and small windows keep the site's own header, so the board starts under it: `bar` is where it ends.
  const clamp = (lo, v, hi) => Math.max(lo, Math.min(hi, v));
  function measure(vw, vh, bar, safe) {
    const margin = Math.max(Math.round(vw * .0225), safe.side), W = vw - 2 * margin, foot = bar ? 8 + safe.foot : 30;
    // Wide windows are held by their height. Squarer ones trade a little side panel for a bigger rink.
    const tall = vh - (bar ? bar + 6 + foot : 106), u = Math.min(clamp(W / 1824, tall / 927, W / 1730), tall / 852);
    const nav = { y: 7 * u, h: clamp(38, 47 * u, 52), w: Math.max(888 * u, 480), wall: clamp(4, 6.5 * u, 8) };
    const head = bar ? bar + 6 : nav.y + nav.h + nav.wall + clamp(12, 15 * u, 18);
    const { w: bw, h: ih, s } = iceBox(1150 * u);
    // The side panels end where the ice does, down to the least height they need. Under a thinner rink the bottom row
    // climbs past them to the ice. `thin` is how far past that the rink is.
    const bh = 1150 * u * RINK.h / RINK.w, thin = Math.max(0, 545 * u - ih), sideH = ih + thin + Math.min(18 * u, thin);
    // The bottom row keeps its widescreen height. Squarer windows centre the board under the header instead.
    const room = vh - foot - head - bh, full = 258 * u, row = Math.min(room, full);
    const top = head + (room - row) / 2, bottom = top + bh + row;
    const gap = 14 * u, lip = 11 * u, half = gap / 2;
    const L = margin, R = vw - margin, x0 = vw / 2 - bw / 2, x1 = x0 + bw, y0 = top, y1 = top + bh, iceFoot = top + ih, sideFoot = top + sideH, cy = (y0 + iceFoot) / 2, waist = (y0 + sideFoot) / 2;
    // Panels follow a round corner, and pass a square one in straight lines.
    const co = ice.corner * s, square = co < 40 * u, rr = co + 3 + gap;
    const wallL = x0 - 3 - gap, wallR = x1 + 3 + gap, under = iceFoot + 3 + gap;
    // The bay cut out for each goal, exactly its size unless the goal is too small for the bay's round corners.
    const [bayL, bayR] = ice.goals.map(goal => {
      const middle = cy + (goal.top + goal.bottom) / 2 * s, reach = Math.max((goal.bottom - goal.top + 4) * s / 2, 17 * u);
      return { depth: Math.max((goal.depth + 2) * s, 3 + gap + 5 * u), top: middle - reach, bottom: middle + reach };
    });
    const goalL = x0 - bayL.depth, goalR = x1 + bayR.depth, backL = goalL - gap, backR = goalR + gap;
    const brow = bay => bay.top - gap - lip, sill = bay => bay.bottom + gap;
    // The seam between the two panels beside a goal moves to end inside its bay. A goal too far off centre for that
    // is cut out of one panel alone, and the seam leaves enough of that panel between them.
    const split = (bay, usual, highest, lowest) => {
      const from = Math.max(bay.top + 16 * u, y0 + highest), to = Math.min(bay.bottom - 16 * u, sideFoot - lowest);
      bay.side = from <= to ? 0 : bay.top + bay.bottom < 2 * waist ? -1 : 1;
      return bay.side < 0 ? Math.max(usual, sill(bay) + 54 * u) : bay.side > 0 ? Math.min(usual, brow(bay) - 43 * u) : clamp(from, usual, to);
    };
    const seam = (x, y, slope) => line(x, y, 1, slope), back = e => ({ ...e, dx: -e.dx, dy: -e.dy });
    const upper = e => lift(inset(back(e), half), lip), lower = e => inset(e, half);
    // The seams between neighbours.
    const matchPulse = seam(backL, split(bayL, y0 + .534 * sideH + 1.8 * u, 268 * u, 263 * u), -.1276);
    const tourneyReplays = seam(backR, split(bayR, y0 + .5135 * sideH + 1.8 * u, 223 * u, 253 * u), -.128);
    const cups = end => !square && iceFoot - end >= Math.max(15 * u, co * .2);
    // These two end on the bottom corners, higher on a very round one and lower on a small one or a thin rink. A goal down
    // beside them takes the seam to its own underside.
    const [endL, endR] = [[bayL, .0995], [bayR, .136]].map(([bay, slope]) => {
      const usual = square ? 6 * u : Math.min(Math.max(40 * u, co * .3), co * .62), strip = sideFoot - usual + slope * 55 * u - 18 * u - sill(bay);
      const dip = strip < 28 * u ? Math.min(sideFoot - sill(bay) + half - slope * (38 * u + bay.depth), square ? usual : co * .85) : usual;
      const end = sideFoot - dip + Math.max(0, dip - 10 * u) * Math.min(1, thin / (30 * u));
      // One that doesn't end on the round of a corner passes under the ice, with the same gap as the rest.
      return cups(end) ? end : Math.max(end, iceFoot + (bay === bayR ? 16 : -6) * u);
    });
    const pulseTeam = seam(x0 + 38 * u, endL, -.0995), replaysOnline = seam(x1 - 38 * u, endR, -.136);
    const lean = (x) => line(x, y1, -LEAN, 1);
    const T = line(0, y0 - 3, 1, 0), left = line(L, 0, 0, -1), right = line(R, 0, 0, 1), floor = line(0, bottom - lip, -1, 0);
    const underRink = line(0, under, 1, 0);
    const big = 15 * u, mid = 8 * u, small = 4.5 * u, at = (x, y) => ({ x, y });
    const c1 = around(x0 + co, y0 + co - lip, rr), c2 = around(x1 - co, y0 + co - lip, rr);
    const c3 = around(x0 + co, iceFoot - co, rr), c4 = around(x1 - co, iceFoot - co, rr);
    // Above and below a goal the edge follows the end boards. Where a wide goal leaves no straight board, the bay opens
    // off the corner itself.
    const short = 9 * u;
    const down = (c, wall, y) => square ? [[line(wall, 0, 0, 1), small, at(wall, y)]] : y - c.cy < short ? [[c, small, at(wall, y)]] : [[c, 0, at(wall, c.cy)], [line(wall, 0, 0, 1), small, at(wall, y)]];
    const up = (c, wall, y, end) => c.cy - y < short ? [[line(0, y, 1, 0), small, at(wall, y)], [c, ...end]]
      : [[line(0, y, 1, 0), small, at(wall, y)], [line(wall, 0, 0, 1), 0, at(wall, c.cy)], [c, ...end]];
    // Small corners end below the seam to the bottom row, so there the wall runs straight into it.
    const [tightL, tightR] = [endL, endR].map(end => co < 72 * u || !cups(end));
    const tip = Math.sqrt(rr ** 2 - (c1.cy - T.y) ** 2);
    // The pieces of each bay: over the goal, behind it and under it.
    const overL = [[line(0, brow(bayL), -1, 0), 0, at(goalL, brow(bayL))], [around(goalL, bayL.top - lip, gap), 0, at(backL, bayL.top - lip)]];
    const behindL = [line(backL, 0, 0, 1), 0, at(backL, bayL.bottom)], underL = [around(goalL, bayL.bottom, gap), 0, at(goalL, sill(bayL))];
    const underR = [[line(0, sill(bayR), 1, 0), 0, at(goalR, sill(bayR))], [around(goalR, bayR.bottom, gap), 0, at(backR, bayR.bottom)]];
    const behindR = [line(backR, 0, 0, -1), 0, at(backR, bayR.top - lip)], overR = [[around(goalR, bayR.top - lip, gap), 0, at(goalR, brow(bayR))], [line(0, brow(bayR), -1, 0), small, at(wallR, brow(bayR))]];
    // A strip too thin to read as part of its panel, between a goal and the end of the panel, is left out.
    const noTop = bay => brow(bay) - T.y < 28 * u, noFoot = (bay, seam, x) => seam.y + (x - seam.x) * seam.dy / seam.dx - 18 * u - sill(bay) < 28 * u;
    const downL = (r, near) => [line(wallL, 0, 0, 1), r, near], upR = (r, near) => [line(wallR, 0, 0, -1), r, near];
    const topR = square ? upR(big) : upR(0, at(wallR, c2.cy));
    // A raised row climbs beside Pulse and Replays: along the seam, round a turn, then up the wall to the ice.
    const climb = (seam, x, way) => {
      const e = lower(seam), r = gap + mid, cx = x - way * r, cy = e.y + (cx - e.x) * e.dy / e.dx - r / e.dx;
      return { foot: at(cx - r * e.dy, cy + r * e.dx), turn: around(cx, cy, r), side: at(x, cy), wall: line(x, 0, 0, -way) };
    };
    const climbL = climb(pulseTeam, x0 - 3, 1), climbR = climb(replaysOnline, x1 + 3, -1);
    // The bottom row's top edge, left to right in one line: Pulse's seam, the ice, Replays' seam. Each piece comes with
    // the corner after it. Your team, Tour and Online take it in turns, so their edges follow any rink.
    const arcTop = square ? under : iceFoot - co + Math.sqrt(rr ** 2 - (co + 3) ** 2);
    const kind = end => cups(end) ? 'corner' : end - arcTop > 24 * u ? 'climb' : 'flat', kindL = kind(endL), kindR = kind(endR);
    const seamL = lower(pulseTeam), seamR = lower(replaysOnline), round3 = [c3, 0, at(c3.cx, under)], round4 = [underRink, 0, at(c4.cx, under)];
    const tipL = meet(seamL, c3, at(x0, endL)), tipR = meet(seamR, c4, at(x1, endR));
    const run = [
      ...(kindL === 'climb' ? [[seamL, 0, climbL.foot], [climbL.turn, 0, climbL.side], [climbL.wall, small, at(x0 - 3, arcTop)], ...(square ? [] : [round3])]
        : kindL === 'flat' ? [[seamL, mid]] : [[seamL, mid, tipL], round3]),
      ...(kindR === 'climb' ? [...(square ? [[underRink, small]] : [round4, [c4, small, at(x1 + 3, arcTop)]]), [climbR.wall, 0, climbR.side], [climbR.turn, 0, climbR.foot]]
        : kindR === 'flat' ? [[underRink, 0, meet(underRink, seamR)]] : [round4, [c4, mid, tipR]]), [seamR, big]];
    // Tour's two seams stay clear of the points where the ice's corners meet the side panels. Under a narrow rink they
    // pass outside them, and Tour holds the whole end of the ice.
    const inside = Math.min(vw / 2 - tipL.x, tipR.x - vw / 2) - 45 * u, past = clamp(0, (165 * u - inside) / (30 * u), 1);
    const reach = past ? Math.max(inside + 90 * u * past, 190 * u * Math.floor(past)) : inside, tourR = Math.min(268 * u, reach), tourL = Math.max(tourR - (past ? 2 * reach : 380 * u), -reach);
    const teamTour = lean(vw / 2 + tourL), tourOnline = lean(vw / 2 + tourR);
    // Where a seam meets that line: the piece it lands on, the point, and a corner no bigger than the piece has room for.
    // `way` is 1 for the start of a panel's stretch and -1 for its end: a piece that would be shorter than that corner is
    // left out, and its neighbour runs on in its place.
    const meets = (e, way) => {
      const p = meet(e, underRink), near = p.x + way * 2 * mid, left = near < c3.cx, c = left ? c3 : c4, i = run.findIndex(([edge]) => edge === c);
      if (near >= c3.cx && near <= c4.cx || i < 0) return { i: run.findIndex(([edge]) => edge === underRink), p, r: mid };
      const tip = left ? tipL : tipR, q = meet(e, c, p), off = left ? tip.x - q.x : q.x - tip.x;
      const r = Math.min(mid, Math.abs(off) / 3);
      return off > 0 ? { i: left ? 0 : run.length - 1, p: meet(e, left ? seamL : seamR), r } : { i, p: q, r };
    };
    const stretch = (from, to) => run.slice(from, to.i + 1).map((piece, i, all) => i === all.length - 1 ? [piece[0], to.r, to.p] : piece);
    const teamEdge = inset(teamTour, half), tourLeft = inset(back(teamTour), half), tourRight = inset(tourOnline, half), onlineEdge = inset(back(tourOnline), half);
    const tourFrom = meets(tourLeft, 1), onlineFrom = meets(onlineEdge, 1);
    const faces = {
      match: [[T, big, at(c1.cx - tip, T.y)],
        ...(bayL.side > 0 ? [...(square ? [] : [[c1, 0, at(wallL, c1.cy)]]), downL(mid)] : [...(noTop(bayL) ? [] : [...down(c1, wallL, brow(bayL)), ...overL]),
          ...(bayL.side ? [behindL, underL, [line(0, sill(bayL), 1, 0), small], downL(mid)] : [[line(backL, 0, 0, 1), mid]])]),
        [upper(matchPulse), big], [left, big]],
      pulse: [[lower(matchPulse), mid],
        ...(bayL.side < 0 ? (tightL ? [downL(small)] : [downL(0, at(wallL, c3.cy)), [c3, small, at(x0, endL)]]) : [...(bayL.side ? [downL(small), ...overL] : []), ...(noFoot(bayL, pulseTeam, wallL) ? [[line(backL, 0, 0, 1), mid]] : [behindL, underL,
          ...(tightL ? [[line(0, sill(bayL), 1, 0), small], downL(small)] : up(c3, wallL, sill(bayL), [small, at(x0, endL)]))])]),
        [upper(pulseTeam), big], [left, big]],
      team: [...stretch(0, meets(teamEdge, -1)), [teamEdge, big], [floor, big], [left, big]],
      tour: [...stretch(tourFrom.i, meets(tourRight, -1)), [tourRight, big], [floor, big], [tourLeft, tourFrom.r, tourFrom.p]],
      online: [...run.slice(onlineFrom.i), [right, big], [floor, big], [onlineEdge, onlineFrom.r, onlineFrom.p]],
      replays: [[lower(tourneyReplays), big], [right, big], [upper(replaysOnline), small, at(x1, endR)],
        ...(bayR.side < 0 ? (tightR ? [upR(mid)] : [[c4, 0, at(wallR, c4.cy)], upR(mid)])
          : [...(noFoot(bayR, replaysOnline, wallR) ? [] : [...(tightR ? [upR(small)] : c4.cy - sill(bayR) < short ? [[c4, small, at(wallR, sill(bayR))]] : [[c4, 0, at(wallR, c4.cy)], upR(small)]), ...underR]),
            ...(bayR.side ? [behindR, ...overR, upR(mid)] : [[line(backR, 0, 0, -1), mid]])])],
      tournament: [[T, big], [right, big], [upper(tourneyReplays), mid],
        ...(bayR.side > 0 ? [topR] : [...(bayR.side ? [upR(small), ...underR] : []), ...(noTop(bayR) ? [[line(backR, 0, 0, -1), big]] : [behindR, ...overR, ...(!square && brow(bayR) - c2.cy < short ? [] : [topR])])]),
        ...(square || bayR.side <= 0 && noTop(bayR) ? [] : [[c2, big, at(c2.cx + tip, T.y)]])],
      quick: (() => {
        const base = lift(inset(upper(matchPulse), 15 * u), 7 * u);
        return [[lift(back(base), 66 * u), 9 * u], [line((bayL.side > 0 ? wallL : backL) - 15 * u, 0, 0, 1), 9 * u], [base, 9 * u], [line(L + 15 * u, 0, 0, -1), 9 * u]];
      })()
    };
    const panels = cut(faces, u);
    // Names keep out of a bay that reaches up or down beside them.
    const beside = (panel, bay, side, from, to) => bay.side !== -side && brow(bay) < panel.y + to * u && sill(bay) > panel.y + from * u;
    if (beside(panels.match, bayL, -1, 40, 175)) panels.match.clear = backL - L;
    if (beside(panels.tournament, bayR, -1, 60, 175)) panels.tournament.clear = R - backR;
    if (beside(panels.pulse, bayL, 1, 85, 215)) panels.pulse.clear = backL - L;
    if (beside(panels.replays, bayR, 1, 105, 190)) panels.replays.clear = R - backR;
    // The bottom row grows upward under a thinner rink. `lift` keeps each name in the middle of its panel, `extra` is how
    // much taller the panel is than under a Medium rink, and `slant` how much of its width is only there at the top.
    const raise = y1 - iceFoot, side = y1 - sideFoot, low = (name, lift, base) => ({ lift, extra: panels[name].h - base, slant: LEAN * (raise - lift) });
    const lows = { tour: low('tour', raise / 2, row - 17 * u), online: low('online', side / 2, row + 84 * u), team: low('team', side / 2, 0) };
    return { u, margin, nav, head, panels, lows, rink: { x: x0, y: y0, w: bw, h: ih, corner: ice.corner * s }, grow: Math.max(.85, row / full), lineup: 356 };
  }
  // Upright screens: the rink across the top, and the panels in two columns between it and the tabs. `k` is one
  // pixel of the 390 wide design. Short windows narrow the board, then scroll.
  function measureUpright(vw, bar, floorY) {
    const k = Math.min(vw / 390, Math.max(.8, (floorY - bar) / 540)), P = n => n * k, mid = vw / 2, X = n => mid + P(n - 195);
    const { w: bw, h: bh, s } = iceBox(Math.min(P(342), P(191.5) / (.5 + Math.max(...ice.goals.map(goal => goal.depth)) / ice.w))), tall = P(342) * RINK.h / RINK.w, room = clamp(P(340), floorY - bar - 8 - tall, P(620));
    const u = .56 * k * clamp(.72, room / P(505), 1);
    const x0 = mid - bw / 2, x1 = x0 + bw, y0 = bar + Math.max(4, (floorY - bar - 4 - tall - room) / 2), y1 = y0 + bh, D = y0 + tall + room, Y = f => y1 + (D - y1) * f;
    const gap = 14 * u, lip = 11 * u, half = gap / 2, co = ice.corner * s, rr = co + 3 + gap;
    const at = (x, y) => ({ x, y }), back = e => ({ ...e, dx: -e.dx, dy: -e.dy });
    const upper = e => lift(inset(back(e), half), lip), lower = e => inset(e, half);
    const seam = (f, slope) => line(mid, Y(f), 1, slope), lean = (x, f) => line(X(x), Y(f), -.13, 1);
    const left = line(X(8), 0, 0, -1), right = line(X(382), 0, 0, 1), floor = line(0, D - lip, -1, 0);
    const under = line(0, y1 + 3 + gap, 1, 0), brim = line(0, y1 - Math.min(34 * u, co * .9), 1, 0);
    const c3 = around(x0 + co, y1 - co, rr), c4 = around(x1 - co, y1 - co, rr);
    const middle = lean(222, .3), low = lean(262, .8), middleL = inset(middle, half), middleR = inset(back(middle), half);
    const matchOnline = seam(.36, -.1), onlineTeam = seam(.655, .07), pulseTourney = seam(.235, .09);
    const tourneyReplays = seam(.455, -.07), replaysTour = seam(.655, .07);
    const big = 14 * u, small = 9 * u, tip = 5 * u, base = lift(inset(upper(matchOnline), 13 * u), 7 * u);
    // Square corners leave no room for the panels to climb beside the ice.
    const flat = co < 30 * u;
    const faces = {
      match: [...(flat ? [] : [[brim, tip, at(x0, brim.y)], [c3, 0, at(c3.cx, under.y)]]), [under, small], [middleL, big], [upper(matchOnline), big], [left, small]],
      pulse: [...(flat ? [[under, small]] : [[under, 0, at(c4.cx, under.y)], [c4, tip, at(x1, brim.y)], [brim, small]]), [right, big], [upper(pulseTourney), big], [middleR, small]],
      tournament: [[lower(pulseTourney), big], [right, big], [upper(tourneyReplays), big], [middleR, big]],
      replays: [[lower(tourneyReplays), big], [right, big], [upper(replaysTour), big], [middleR, big]],
      online: [[lower(matchOnline), big], [middleL, big], [upper(onlineTeam), big], [left, big]],
      team: [[lower(onlineTeam), big], [inset(low, half), big], [floor, big], [left, big]],
      tour: [[lower(replaysTour), big], [right, big], [floor, big], [inset(back(low), half), big]],
      quick: [[lift(back(base), 74 * u), 9 * u], [inset(middleL, 13 * u), 9 * u], [base, 9 * u], [line(X(8) + 13 * u, 0, 0, -1), 9 * u]]
    };
    const panels = cut(faces, u);
    // Pulse's name keeps to the seam when its panel reaches further left to follow a round corner.
    panels.pulse.indent = Math.max(0, meet(middleR, upper(pulseTourney)).x - panels.pulse.x);
    return { u, panels, rink: { x: x0, y: y0, w: bw, h: bh, corner: co, brim: flat ? 0 : y1 - brim.y }, foot: D > floorY + 1 ? D : 0, grow: 1, lineup: 62 };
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

  const LEAN = .238; // How far the bottom row's seams slant for each pixel down.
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
  let now = null, stale = true, recut = false;
  const visible = () => $('online-open').getClientRects().length > 0;
  // The board's sizes, for ububall-home.css. They have rules of their own because the game watches the root's style
  // attribute for theme changes, and redraws the whole rink for each one. The rink's go only to what is drawn around it,
  // so a moving rink doesn't restyle the whole page.
  const sheet = new CSSStyleSheet(), rule = on => sheet.cssRules[sheet.insertRule(on + ' {}')];
  const sizes = rule(':root'), rinkSizes = rule('.arena-layout, .home-glow, .lobby-end, .home-pack, .quick-play-status');
  document.adoptedStyleSheets.push(sheet);
  // What a layout needs to know about the page. Asking makes the browser work everything out again, so the frames of a
  // moving rink reuse the last answers: nothing here depends on the rink.
  let page = null;
  function readPage() {
    const header = document.querySelector('.site-header'), safe = getComputedStyle(root), inset = side => parseFloat(safe.getPropertyValue('--safe-' + side)) || 0;
    page = { bar: wide.matches ? 0 : header.offsetTop + header.offsetHeight, nav: header.querySelector('.site-nav').offsetHeight,
      safe: { side: Math.max(inset('left'), inset('right')), foot: inset('bottom') }, top: document.querySelector('.ball-page').offsetTop,
      // Turning a phone can stretch innerHeight until the new layout is in, but never the root's own size.
      vw: root.clientWidth, vh: root.clientHeight, inks: {} };
    for (const name of Object.keys(PANELS)) {
      const style = getComputedStyle(name === 'team' ? $('home-team') : $(specOf(name).id)), read = key => style.getPropertyValue(key).trim();
      page.inks[name] = { ink: read('--pick-ink'), pick: read('--pick') };
    }
  }
  // `moving` is a frame of the rink changing shape: sketched by itself, then painted properly once it lands.
  function layout(moving = false) {
    // Away from Home the header and labels have no size to go by, so measure again on the way back.
    stale = !moving && !visible(); recut = false; land();
    if (stale && !wide.matches) return;
    if (!moving || !page) readPage();
    const { vw, vh, bar, nav, safe } = page, m = now = upright.matches ? measureUpright(vw, bar, vh - nav) : measure(vw, vh, bar, safe);
    const { u, rink } = m, px = v => v.toFixed(2) + 'px';
    const set = (el, vars) => { for (const [key, v] of Object.entries(vars)) el.style.setProperty('--' + key, typeof v === 'number' ? px(v) : v); };
    if (wide.matches && !moving) set(sizes, { 'home-margin': m.margin, 'home-head': m.head, 'nav-y': m.nav.y, 'nav-h': m.nav.h, 'nav-w': m.nav.w, 'nav-wall': m.nav.wall });
    if (!moving || m.foot) set(sizes, { u, 'board-h': m.foot ? m.foot - page.top : 0 });
    set(rinkSizes, { 'rink-u': rink.w / 1150, 'rink-x': rink.x, 'rink-y': rink.y, 'rink-w': rink.w, 'rink-h': rink.h, 'rink-corner': rink.corner });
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
      const cut = trace(panel.face);
      button.querySelector('.home-ring path').setAttribute('d', cut);
      set(host, { x: panel.x, y: panel.y, w: panel.w, h: panel.h, depth: panel.depth, outline: `path("${trace(panel.body)}")` });
      const { lift, extra, slant } = m.lows?.[name] ?? { lift: 0, extra: 0, slant: 0 };
      const grow = spec.low ? m.grow : 1, { ink, pick } = page.inks[name];
      if (spec.label) {
        // Narrow lineups show each super's icon without its name.
        if (name === 'team') host.toggleAttribute('data-narrow', (panel.w - m.lineup * u) / 3 < 104);
        if (name === 'team') set(host, { slant, lift });
        const [from, y, size, wide, drawn] = spec.label, lost = name === 'team' ? 0 : Math.max(0, drawn - panel.w / u);
        const clear = (panel.clear ?? Infinity) / u - 12, x = from < 0 ? Math.max(from + lost, -clear) : from, most = Math.min(wide - lost, clear - (from < 0 ? 22 : from));
        // Pulse's top edge falls to the left, so its name comes down as the panel gets wider.
        set(host, { 'label-w': most * u, 'label-x': (panel.indent ?? 0) + (x < 0 ? panel.w + x * u : x * u) + (name === 'team' ? 0 : LEAN * lift), 'label-y': spec.low ? panel.h - y * u * grow - lift : (y + (name === 'pulse' && m.lows ? .1276 * Math.max(0, panel.w / u - drawn) : 0)) * u, 'label-size': size * u * grow, grow: String(grow) });
      }
      let emblem = null;
      if (spec.icon) {
        const [right, y, size, turn] = spec.art;
        emblem = { icon: spec.icon, ink, turn, x: panel.w - right * u * grow - (name === 'tour' ? slant : 0), y: y * u + extra - lift, size: size * u * grow };
      }
      const color = name === 'team' ? '#363e51' : name === 'quick' ? '#ff9954' : pick;
      const life = alive(name), drawn = canvas.width && canvas.dataset.cut === cut && !life;
      if (moving && drawn) continue;
      canvas.dataset.cut = cut;
      const draw = (moving ? sketch : paint)(canvas, panel, { color, u, life, round: (name === 'quick' ? 5.2 : 7.5) * u, emblem: emblem && ((g, lift) => drawEmblem(g, emblem, lift)), dots: name === 'team'
        ? { dark: '#0000002e', bright: '#ffffff12', flash: '#ffffff3d' } : { ...DOTS, flip: spec.flip, flash: name === 'tour' ? '#ffffffc0' : '#ffffff80' } });
      stir(name, host, draw ?? (() => {}));
    }
    fitLabels(moving); fitRink(moving);
  }
  // ---- Hover. The panel under the pointer comes alive: a ring of dots runs out from where the pointer came in, and
  // the rest keep moving until it leaves. The lettering lifts in ububall-home.css. Only that one panel repaints.
  const RING_MS = 680, REST_MS = 260, lives = new Map();
  // Previewing a panel can change the rink and recut every panel, so the one under the pointer stays alive.
  function alive(name) {
    const life = lives.get(name);
    return life?.frame ? { ...life, lift: smooth(life.lift, 0, 1) } : life?.on ? { ...life, held: 1, front: 1e6, time: 0 } : undefined;
  }
  function stir(name, host, draw) {
    const old = lives.get(name);
    if (old) { old.draw = draw; return; }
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
  let widths = null;
  function fitLabels(moving = false) {
    if (!now) return;
    if (!moving && !visible()) { stale = true; return; } // Hidden words have no width. Measure them when Home is back.
    if (!moving) { printKey(document.querySelector('.demo-cta')); printKey($('home-end-match')); }
    const labels = Object.keys(PANELS).map(name => {
      const spec = specOf(name), host = name === 'team' ? $('home-team') : $(spec.id), text = name === 'team' ? $('home-title') : host.querySelector('strong');
      const most = spec.label ? parseFloat(host.style.getPropertyValue('--label-w')) : now.panels.quick.w - 20 * now.u;
      return { host, text, most, sub: spec.label && name !== 'team' ? host.querySelector('small') : null };
    });
    // Change them all, then measure them all: every switch between the two makes the browser lay the page out again.
    // A moving rink never changes a name's own size, so its frames reuse the last widths.
    if (!moving || !widths) {
      const measureAll = key => labels.forEach((l, i) => { widths[i][key] = (l.sub ?? l.text).offsetWidth; });
      widths = labels.map(() => ({}));
      for (const { host } of labels) { host.classList.remove('tight'); host.style.setProperty('--fit', '1'); host.style.setProperty('--fit-sub', '1'); }
      labels.forEach((l, i) => { widths[i].name = l.text.offsetWidth; });
      measureAll('sub');
      for (const { host } of labels) host.classList.add('tight');
      measureAll('short');
    }
    // A subtitle first drops the words it can spare, then shrinks.
    labels.forEach(({ host, most, sub }, i) => {
      const w = widths[i], tight = Boolean(sub) && w.sub > most, fit = width => Math.min(1, most / width).toFixed(3);
      host.style.setProperty('--fit', fit(w.name));
      host.classList.toggle('tight', tight); host.style.setProperty('--fit-sub', tight ? fit(w.short) : '1');
    });
  }
  // Take the rink on show and recut the panels when its shape changes, or on each frame of the change (`moving`).
  // Panels on the move keep their shape until they are back.
  let rough = false;
  function showRink({ frame, left, right, top, bottom, cy, corner, goals }, moving = false) {
    const next = { w: right - left, h: bottom - top, x: (left - frame.x) / frame.w, y: (top - frame.y) / frame.h, frameW: frame.w, frameH: frame.h, corner,
      goals: goals.map(goal => ({ top: goal.top - cy, bottom: goal.bottom - cy, depth: goal.depth })) };
    if (JSON.stringify(next) === JSON.stringify(ice) && (moving || !rough)) return;
    ice = next; recut = true; rough = moving;
    if (shown() && !trip) layout(moving);
  }
  // Keep the ice on the panels' outline.
  let zoom = 1, keys = null;
  function fitRink(moving = false) {
    if (!now) return;
    const { rink } = now, frame = rink.w * RINK.frameW / RINK.w, s = Math.min(rink.w / ice.w, rink.h / ice.h), pc = v => (v * 100).toFixed(2) + '%', slack = 15;
    const scale = s * ice.frameW / frame;
    if (!moving) zoom = scale;
    // The keys on the ice keep one size, as long as the ice has room for them. Narrow ice shrinks them, or on upright
    // screens, where nothing stands beside it, lifts them clear of the panels. Round corners lift them too.
    const unit = rink.w / 1150, type = Math.max(15, 30 * unit); // As in ububall-home.css.
    if (!moving || !keys) {
      const cta = document.querySelector('.demo-cta'), end = $('home-end-match'), w = cta.offsetWidth / 2;
      const score = document.querySelector('.scoreboard .bug-center'), note = document.querySelector('.demo-hook');
      if (w) keys = { half: end.offsetWidth ? Math.max(100, 235 * unit) + end.offsetWidth : w, type, h: cta.offsetHeight,
        score: score.offsetHeight, wide: Math.max(score.offsetWidth, note.offsetWidth) / 2, note: note.offsetHeight };
    }
    const half = keys ? keys.half * type / keys.type : 0, room = rink.w * .46, fit = rink.brim === undefined && half > room ? room / half : 1;
    const past = Math.min(rink.corner, Math.max(0, half * fit - rink.w / 2 + rink.corner)), arc = rink.corner - Math.sqrt(rink.corner ** 2 - past ** 2);
    const raise = past ? Math.min(rink.h / 2, rink.brim ?? arc) : 0;
    // A waiting match has its score and a note at the top of the ice, or only what fits above those keys.
    const top = Math.max(8, .03 * rink.h), scoreFit = rink.brim === undefined && keys?.wide > room ? room / keys.wide : 1, noteTop = top + (keys?.score ?? 0) * scoreFit + 10;
    const spare = rink.h - Math.max(18, 50 * unit) - raise - (keys?.h ?? 0) * fit / 2;
    const vars = { 'score-top': top.toFixed(2) + 'px', 'score-fit': scoreFit.toFixed(4), 'score-on': noteTop - 10 <= spare ? '1' : '0',
      'note-top': noteTop.toFixed(2) + 'px', 'note-on': noteTop + (keys?.note ?? 0) * scoreFit <= spare ? '1' : '0', 'ice-top': pc(ice.y), 'keys-fit': fit.toFixed(4), 'keys-raise': raise.toFixed(2) + 'px', 'rink-scale': scale.toFixed(4), 'ice-foot': pc(1 - ice.y),
      'ice-inset': `${pc(ice.y - slack / ice.frameH)} ${pc(ice.x - slack / ice.frameW)}`,
      'ice-round': `${pc((ice.corner + slack) / (ice.w + 2 * slack))} / ${pc((ice.corner + slack) / (ice.h + 2 * slack))}` };
    for (const [key, v] of Object.entries(vars)) rinkSizes.style.setProperty('--' + key, v);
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
    moves[0].onfinish = () => { if (trip === mine) { land(); settle(); } };
    rideEnd();
  }

  let frame = 0;
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(layout); };
  addEventListener('resize', later);
  const settle = () => { if ((stale || (recut && shown() && !trip)) && visible()) layout(); };
  new ResizeObserver(settle).observe($('online-open'));
  const watch = new MutationObserver(fitLabels);
  for (const el of [$('home-title'), $('home-play-label'), $('online-open-label'), $('lobby-tournament-sub')]) watch.observe(el, { childList: true, characterData: true, subtree: true });
  // The keys or the score on the ice have changed.
  const fitKeys = () => { fitLabels(); fitRink(); };
  new MutationObserver(() => { fitKeys(); if (!$('home-end-match').hidden) trip?.rideEnd?.(); }).observe($('home-end-match'), { attributeFilter: ['hidden'] });
  document.fonts?.ready.then(fitLabels);
  document.fonts?.addEventListener('loadingdone', fitLabels);
  layout();
  window.ububallHome = { get zoom() { return zoom; }, showRink, fitLabels, fitKeys, settle, shown, turn, travel };
})();
