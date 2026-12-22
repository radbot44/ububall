'use strict';

// Shared by the pause menu, the HUD, completed matches and archived replays.
// Analysis reads the recording only. No playback command touches the active match.
const ububallAnalysis = (() => {
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    node.className = cls;
    node.append(...children);
    return node;
  }

  function boxScore({ t, stats, mvp, counts, entries, expanded = new Set(), sort = {} }, gameUi, viewPlays) {
    const team = i => i < counts[0] ? 0 : 1;
    const data = stats || t, box = el('div', 'result-box');
    const sum = (key, team) => data[key].slice(team ? counts[0] : 0, team ? undefined : counts[0]).reduce((a, b) => a + b, 0);
    const comparisons = el('div', 'result-comparisons');
    function compare(label, a, b, unit = '') {
      const meter = el('div', 'result-meter');
      if (a + b) meter.style.setProperty('--split', 100 * a / (a + b) + '%');
      else meter.style.background = 'var(--border)';
      comparisons.append(el('div', 'result-comparison', el('b', '', a + unit), label, el('b', '', b + unit), meter));
    }
    compare('Shots on goal', sum('shots', 0), sum('shots', 1));
    for (const [key, label] of [['control', 'Possession'], ['side', 'Time on side']]) {
      const values = stats?.[key];
      if (values && values[0] + values[1]) {
        const a = Math.round(100 * values[0] / (values[0] + values[1]));
        compare(label, a, 100 - a, '%');
      }
    }
    const columns = [['Goals', 'goals'], ['Assists', 'assists'], ['Saves', 'saves'], ['Shots', 'shots'], ['Checks', 'checks']];
    const head = el('div', 'result-line result-head');
    box.append(comparisons, head);
    const rows = data.goals.map((_, i) => {
      const details = el('div', 'result-detail-grid');
      const extra = [['Big saves', 'bigSaves'], ['Fouls', 'cards'], ['Top shot', stats ? 'topShot' : 'topSpeed']];
      if (stats?.rink) extra.push(['Touches', 'touches'], ['Passes', 'passes'], ['Rink lengths', 'skated']);
      for (const [label, key] of [...columns.slice(3), ...extra]) {
        const n = data[key]?.[i] ?? 0;
        details.append(el('span', '', label, el('b', '', key === 'skated' ? (n / (stats.rink.right - stats.rink.left)).toFixed(1) : Math.round(n))));
      }
      if (viewPlays) {
        const plays = el('button', 'quiet', gameUi.icon('player-play'), 'View plays');
        plays.onclick = () => viewPlays(i);
        details.append(plays);
      }
      const model = entries[i].model;
      const info = el('span', 'result-ubu', ubuRender.spriteImg(model, 'result-face', 64), el('span', '', model.parts.fullName));
      if (i === mvp) info.append(el('small', '', 'MVP'));
      const row = el('button', 'result-line', info, ...columns.map(([, key]) => el('span', '', data[key][i])), gameUi.icon('chevron-down'));
      row.dataset.team = team(i);
      details.hidden = !expanded.has(i);
      row.setAttribute('aria-expanded', String(!details.hidden));
      row.onclick = () => {
        details.hidden = !details.hidden;
        row.setAttribute('aria-expanded', String(!details.hidden));
        if (details.hidden) expanded.delete(i);
        else {
          expanded.add(i);
          details.scrollIntoView({ block: 'nearest' });
        }
      };
      return { i, row, details, name: model.parts.fullName };
    });
    // Always keep the teams together, including in matches with unequal lineups.
    function order() {
      for (const button of head.querySelectorAll('button')) {
        const active = button.dataset.key === sort.key;
        button.setAttribute('aria-pressed', String(active));
        button.title = active ? (sort.desc ? 'Descending' : 'Ascending') : 'Sort by ' + button.textContent;
        button.dataset.direction = active ? sort.desc ? 'desc' : 'asc' : '';
      }
      rows.sort((a, b) => {
        const delta = !sort.key ? 0 : sort.key === 'name' ? a.name.localeCompare(b.name) : data[sort.key][a.i] - data[sort.key][b.i];
        return team(a.i) - team(b.i) || (sort.desc ? -delta : delta) || a.i - b.i;
      });
      for (const { row, details } of rows) box.append(row, details);
    }
    for (const [label, key] of [['Ubu', 'name'], ...columns]) {
      const button = el('button', 'stat-sort', label);
      button.dataset.key = key;
      button.onclick = () => {
        sort.desc = sort.key === key ? !sort.desc : key !== 'name';
        sort.key = key;
        order();
      };
      head.append(el('span', '', button));
    }
    order();
    return box;
  }

  // Where to start watching a play: up to three seconds before it, but never before its kickoff.
  function leadIn(replay, trails, e) {
    const round = ububallReplay.roundRange(replay, e.turnIndex)[0];
    let first = e.turnIndex;
    const start = Math.max(trails[round].startTick, e.tick - Math.round(3 / ububallPhysics.DT));
    while (first > round && trails[first].startTick > start) first--;
    return { first, start };
  }

  // One play on the real rink (theater.createMomentPlayer), or an overview of every listed play on a map.
  // Map trails come from tracks sampled every eight simulation ticks, stored in server order. Event
  // coordinates and roster entries are already in the viewer's frame.
  function rinkView({ $, ctx, getThemeColors, drawRinkSurface, viewIndex, createMomentPlayer, onPick }) {
    const canvas = $('stats-map'), stage = $('stats-stage'), g = canvas.getContext('2d'), toggle = $('stats-play');
    const { seat, trails, rink, simLayout: layout } = ctx.stats;
    const colors = getThemeColors(), { home, away, text } = colors;
    const stride = layout.total * 2;
    const side = i => viewIndex(i, seat, layout) < ctx.stats.counts[0] ? 0 : 1;
    const shownTrails = () => ({ ball: ctx.ballTrail, ubus: ctx.ubuTrails });
    const player = createMomentPlayer(ctx.replay, { onChange: label, speed: speed() });
    const { crop } = player;
    canvas.width = Math.ceil(crop.w);
    canvas.height = Math.ceil(crop.h);
    stage.style.setProperty('--map-ratio', player.aspect);
    stage.replaceChildren(player.canvas, canvas);
    const x = v => seat ? 2 * rink.cx - v : v;
    const y = v => seat ? 2 * rink.cy - v : v;
    let visible, event;
    function speed() { return ctx.slow ? .35 : 1; }
    function label(playing) {
      toggle.querySelector('use').setAttribute('href', playing ? '#icon-player-pause' : '#icon-player-play');
      toggle.querySelector('span').textContent = playing ? 'Pause' : player.state().finished ? 'Watch play' : 'Play';
    }
    // Keep overview trails independent from the playback trails.
    function switchMap() {
      for (const [id, key] of [['ball-trail', 'ballTrail'], ['ubu-trails', 'ubuTrails']]) {
        const previous = ctx[key];
        ctx[key] = ctx.alternate[key] ?? false;
        ctx.alternate[key] = previous;
        $('stats-' + id).setAttribute('aria-pressed', String(ctx[key]));
      }
    }
    function drawMap() {
      g.resetTransform();
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.translate(-crop.x, -crop.y);
      drawRinkSurface(g, colors, rink);
      const dot = (a, b, r, fill, outline) => {
        g.beginPath();
        g.arc(a, b, r, 0, Math.PI * 2);
        g.fillStyle = fill;
        g.fill();
        if (outline) { g.strokeStyle = text; g.lineWidth = 3; g.stroke(); }
      };
      g.lineCap = g.lineJoin = 'round';
      g.globalAlpha = .38;
      for (let i = 0; i <= layout.ball; i++) {
        const ball = i === layout.ball;
        if (ball ? !ctx.ballTrail : !ctx.ubuTrails) continue;
        g.strokeStyle = ball ? text : side(i) ? away : home;
        g.lineWidth = ball ? 4 : 3;
        g.beginPath();
        for (const { round, samples } of trails) {
          if (ctx.round >= 0 && ctx.round !== round) continue;
          for (let j = 2 * i; j < samples.length; j += stride) {
            const a = x(samples[j]), b = y(samples[j + 1]);
            if (j < stride) g.moveTo(a, b);
            else g.lineTo(a, b);
          }
        }
        g.stroke();
      }
      g.globalAlpha = 1;
      for (const e of visible) {
        const major = ububallStats.STATS_MAJOR.has(e.type);
        dot(e.x, e.y, e.type === 'Goal' ? 12 : major ? 9 : 5, e.team ? away : home, major);
      }
      dot(event.x, event.y, 18, event.team ? away : home, true);
      dot(event.x, event.y, 7, text);
    }
    function select(e, list, partner) {
      event = e;
      visible = list;
      stage.classList.toggle('overview', ctx.overview);
      player.pause();
      if (ctx.overview) drawMap();
      else {
        const { turnIndex, tick } = e.type === 'Shot' && e.path ? e.path.to : e;
        player.set({ trails: shownTrails() });
        player.show({ ...leadIn(ctx.replay, trails, { turnIndex, tick }), turnIndex, tick, goal: e.type === 'Goal',
          involved: [e.actor, partner].filter(i => i != null) });
      }
      label(false);
    }
    toggle.onclick = () => {
      if (ctx.overview) $('stats-overview').click();
      player.toggle();
    };
    canvas.onclick = ev => {
      // Offsets are in the canvas's own frame even in rotated tabletop mode.
      const a = ev.offsetX * canvas.width / canvas.clientWidth + crop.x;
      const b = ev.offsetY * canvas.height / canvas.clientHeight + crop.y;
      const radius = 15 * canvas.width / canvas.clientWidth;
      let near = null, best = radius;
      for (const e of visible) {
        const dist = Math.hypot(a - e.x, b - e.y);
        if (dist < best) { best = dist; near = e; }
      }
      if (!near) return;
      const cluster = visible.filter(e => Math.hypot(e.x - near.x, e.y - near.y) < 6);
      onPick(cluster[(cluster.indexOf(event) + 1) % cluster.length]);
    };
    return {
      select, switchMap,
      playing: () => player.state().playing,
      stop: () => player.pause(),
      setSpeed: () => player.set({ speed: speed() }),
      setTrails: () => ctx.overview ? drawMap() : player.set({ trails: shownTrails() }),
      dispose: () => player.dispose()
    };
  }
  const eventKey = e => [e.turnIndex, e.tick, e.type, e.actor, e.target].join('/');
  function gameLog(options) {
    const { $, ctx, gameUi } = options;
    const { stats, fieldView } = ctx, { events, rounds } = stats;
    const feed = $('stats-events'), timeline = $('stats-rounds'), filter = $('stats-filter');
    const names = fieldView.entries.map(e => e.model.parts.fullName);
    const filters = {
      key: e => ['Goal', 'Save', 'Foul'].includes(e.type) || e.outcome === 'Post',
      scoring: e => ['Goal', 'Assist'].includes(e.type),
      physical: e => ['Check', 'Foul'].includes(e.type),
      all: () => true
    };
    const ordered = [...events].reverse().sort((a, b) => b.tick - a.tick || Number(b.type === 'Goal') - Number(a.type === 'Goal'));
    const assists = new Map(), shooters = new Map();
    for (const e of events) {
      if (e.type === 'Assist') assists.set(e.tick, e.actor);
      if (e.type === 'Shot' && e.path) shooters.set(e.path.to.tick, e.actor);
    }
    const partner = e => e.type === 'Goal' ? assists.get(e.tick) : e.type === 'Save' ? shooters.get(e.tick) : e.target;
    const name = e => e.actor == null ? ctx.names[e.team] : names[e.actor];
    const title = e => {
      const extra = e.outcome || e.label;
      if (!extra || extra.toLowerCase() === e.type.toLowerCase()) return e.type;
      return e.type + ' · ' + extra[0] + extra.slice(1).toLowerCase().replace(/!$/, '');
    };
    const format = e => ububallStats.statsEventTime(e, ububallPhysics.DT);
    const key = eventKey;
    const view = events.length && ctx.replay && rinkView({ ...options, onPick: e => select(e, true) });
    let chosen, visible = [], rows;
    function select(e, scroll) {
      if (chosen) rows.get(chosen)?.setAttribute('aria-pressed', 'false');
      chosen = e;
      ctx.selected = key(e);
      const row = rows.get(e);
      row.setAttribute('aria-pressed', 'true');
      if (scroll) row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const i = visible.indexOf(e);
      $('stats-prev').disabled = i === visible.length - 1;
      $('stats-next').disabled = i <= 0;
      $('stats-action').textContent = title(e);
      $('stats-action').dataset.team = e.team;
      $('stats-time').textContent = format(e);
      $('stats-actor').textContent = name(e);
      const target = partner(e);
      const relation = { Goal: 'Assist', Save: 'Shot by', Check: 'Checked', Assist: 'Goal by' }[e.type] || 'To';
      $('stats-partner').textContent = target == null ? '' : relation + ' ' + names[target];
      view.select(e, visible, target);
    }
    const active = (b, value) => b.setAttribute('aria-pressed', String(value));
    function fill(reset = true) {
      view?.stop();
      active($('stats-overview'), ctx.overview);
      for (const b of filter.children) active(b, b.dataset.filter === ctx.filter);
      for (const b of timeline.children) active(b, Number(b.dataset.round) === ctx.round);
      const person = $('stats-person');
      person.hidden = ctx.actor == null;
      if (!person.hidden) person.replaceChildren(names[ctx.actor], gameUi.icon('x'));
      visible = ordered.filter(e => filters[ctx.filter](e) && (ctx.round < 0 || ctx.round === e.round) &&
        (ctx.actor == null || e.actor === ctx.actor || partner(e) === ctx.actor));
      const y = reset ? 0 : feed.scrollTop, prior = ctx.selected;
      chosen = null;
      rows = new Map();
      $('stats-film').hidden = !visible.length;
      $('stats-empty').hidden = Boolean(visible.length);
      $('stats-empty').textContent = events.length ? 'No matching plays' : ctx.empty || 'No events recorded';
      feed.replaceChildren();
      if (!visible.length) return;
      const fragment = document.createDocumentFragment();
      for (const e of visible) {
        const face = e.actor == null ? gameUi.icon('world') : ubuRender.spriteImg(fieldView.entries[e.actor].model, 'result-face', 64);
        const row = el('button', 'play-row', el('span', 'play-turn', 'T' + e.turn), face,
          el('span', 'play-copy', el('strong', '', title(e)), el('span', '', name(e))), el('span', 'play-clock', format(e).split(' · ')[0]));
        row.dataset.team = e.team;
        active(row, false);
        row.onclick = () => select(e, false);
        rows.set(e, row);
        fragment.append(row);
      }
      feed.append(fragment);
      select((!reset && visible.find(e => key(e) === prior)) || visible[0], false);
      feed.scrollTop = y;
    }
    const startScores = ctx.replay?.turns[0]?.scores || [0, 0];
    const score = stats.seat ? [...startScores].reverse() : [...startScores];
    timeline.replaceChildren();
    for (let i = -1; i < rounds.length; i++) {
      const r = rounds[i];
      if (r?.team != null) score[r.team] = r.score;
      const b = el('button', '', !r ? 'All' : r.team == null ? 'Unscored' : score.join('–'));
      if (r?.team != null) {
        b.dataset.team = r.team;
        b.ariaLabel = ctx.names[r.team] + ' scored, ' + score.join(' to ');
      }
      b.dataset.round = i;
      b.onclick = () => { ctx.round = i; fill(); };
      timeline.append(b);
    }
    timeline.hidden = rounds.length < 2 && rounds[0]?.team == null;
    for (const b of filter.children) b.onclick = () => { ctx.filter = b.dataset.filter; ctx.manualFilter = true; fill(); };
    $('stats-person').onclick = () => { ctx.actor = null; fill(); };
    $('stats-prev').onclick = () => select(visible[visible.indexOf(chosen) + 1], true);
    $('stats-next').onclick = () => select(visible[visible.indexOf(chosen) - 1], true);
    $('stats-time').disabled = !ctx.seek;
    $('stats-time').onclick = () => $('stats-seek').click();
    $('stats-seek').hidden = !ctx.seek;
    $('stats-seek').onclick = () => { if (chosen && ctx.seek) { view.stop(); ctx.seek(chosen); } };
    for (const [id, prop] of [['overview', 'overview'], ['ball-trail', 'ballTrail'], ['ubu-trails', 'ubuTrails'], ['slow', 'slow']]) {
      const b = $('stats-' + id);
      active(b, ctx[prop]);
      b.onclick = () => {
        ctx[prop] = !ctx[prop];
        active(b, ctx[prop]);
        if (prop === 'overview') {
          view.switchMap();
          select(chosen, false);
        } else if (prop === 'slow') view.setSpeed();
        else view.setTrails();
      };
    }
    if (!ctx.filter || (!ctx.manualFilter && !ctx.selected)) ctx.filter = events.some(filters.key) ? 'key' : 'all';
    fill(false);
    return {
      stop: () => view?.stop(),
      playing: () => Boolean(view?.playing()),
      player(i) {
        ctx.actor = i;
        ctx.round = -1;
        ctx.filter = 'all';
        ctx.manualFilter = true;
        fill();
        timeline.scrollLeft = timeline.scrollWidth;
      },
      dispose() {
        view?.dispose();
        for (const b of $('stats-log').querySelectorAll('button, canvas')) b.onclick = null;
        $('stats-stage').replaceChildren($('stats-map'));
        feed.replaceChildren();
        timeline.replaceChildren();
      }
    };
  }

  return { boxScore, gameLog, eventKey, leadIn };
})();
