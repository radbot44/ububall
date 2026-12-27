'use strict';
/* The box score: a match as the sports page of a newspaper (docs/rink-stage.md, decision 26). Its picture is the play itself,
   on the real rink. The front page has the goals and everyone's numbers, and the next one every play. The picture stays where
   it is when the page turns. ububall-stats.js says which match it is about. */
const ububallPaper = (() => {
  const { eventKey, keyPlays, ubuPlays, partners, leadIn, clipOf, playName, lineup, headline, inView } = ububallAnalysis;
  const COLUMNS = [['goals', 'Goals'], ['assists', 'Assists'], ['saves', 'Saves'], ['shots', 'Shots'], ['checks', 'Checks']];
  const FILTERS = {
    key: e => ['Goal', 'Save', 'Foul'].includes(e.type) || e.outcome === 'Post',
    scoring: e => ['Goal', 'Assist'].includes(e.type),
    physical: e => ['Check', 'Foul'].includes(e.type),
    all: () => true
  };
  const WITH = { Goal: 'Assist by', Save: 'Shot by', Assist: 'Goal by' };
  const lower = text => text[0].toLowerCase() + text.slice(1);
  const pressed = (button, on) => button.setAttribute('aria-pressed', String(Boolean(on)));
  const el = (tag, className, ...children) => {
    const node = Object.assign(document.createElement(tag), { className });
    node.append(...children.filter(child => child || child === 0));
    return node;
  };
  const press = (className, run, ...children) => Object.assign(el('button', className, ...children), { type: 'button', onclick: run });

  function create({ $, gameUi, theater, getThemeColors, drawRinkSurface, saveClip }) {
    const dialog = $('stats-dialog'), sheet = $('stats-paper'), stage = $('stats-stage'), map = $('stats-map');
    // `story` is the match (ububall-stats.js), and its `view` is where its reader left off: the page, the play, the ubu picked
    // and how the plays are filtered. `plays` are the key ones and `every` all of them, newest first.
    let story = null, view = null, player = null, plays = [], every = [], partner = () => null, strip = [], feed = [], chosen = null, noted = 0;
    const team = i => i < story.counts[0] ? 0 : 1, name = i => story.entries[i].model.parts.fullName;
    const face = i => ubuRender.spriteImg(story.entries[i].model, '', 128);
    const write = (node, value) => { if (node.textContent !== String(value)) node.textContent = value; };
    const numbers = () => story.t || story.stats;

    sheet.print = (g, w, h, u) => ububallMould.tones(g, w, h, Math.max(1.3 * u, .8), '#00000012', (x, y) => .8 * Math.min(1, (x - .665 * w) / (.39 * w) + (y - h + 196 * u) / (420 * u)));

    // ---- The top of the page ----
    function head() {
      const { names, scores, title } = story, t = numbers();
      $('stats-score').querySelectorAll('.cut-slab').forEach((slab, side) => { write(slab.querySelector('span'), names[side]); write(slab.querySelector('b'), scores[side]); });
      const line = title || (t ? headline({ ...story, t, plays }) : names.join(' vs ')), told = / back from /.test(line) ? /comeback$/ : /^.* shuts? /.test(line) ? /^Shutout/ : null;
      write($('stats-headline'), line);
      // What the headline has left out.
      write($('stats-line'), story.status().filter(part => part && !told?.test(part)).join('  ·  '));
    }

    // ---- Everyone's numbers ----
    function order(side) {
      const t = numbers(), from = side ? story.counts[0] : 0, all = Array.from({ length: story.counts[side] }, (_, i) => from + i), { key, up } = view.sort || {};
      return key ? all.sort((a, b) => (up ? 1 : -1) * (t[key][a] - t[key][b]) || a - b) : story.final ? lineup(t, side, story.counts) : all;
    }
    function table() {
      const t = numbers(), rows = $('stats-rows'), { sort = {} } = view, top = rows.scrollTop;
      if (!t) { rows.replaceChildren(); return; }
      const heads = el('div', 'paper-row paper-heads', el('span', ''), ...COLUMNS.map(([key, label]) => {
        const head = el('span', '', press('', () => {
          view.sort = { key, up: sort.key === key && !sort.up };
          table();
          rows.querySelector(`[data-key="${key}"]`).focus();
        }, label));
        head.role = 'columnheader';
        head.ariaSort = sort.key === key ? sort.up ? 'ascending' : 'descending' : 'none';
        head.firstChild.dataset.key = key;
        return head;
      }));
      heads.role = 'row';
      rows.replaceChildren(heads, ...[0, 1].flatMap(side => {
        const bar = el('div', 'paper-side', el('b', '', story.names[side]));
        bar.role = 'row';
        bar.firstChild.role = 'rowheader';
        bar.dataset.team = side;
        return [bar, ...order(side).map(i => {
          const label = press('paper-name', () => pick(view.actor === i ? null : i), name(i)), won = story.won?.get(i);
          pressed(label, view.actor === i);
          const who = el('span', 'paper-ubu', face(i), el('span', 'paper-who fit', label, won && el('small', '', won))), row = el('div', 'paper-row', who, ...COLUMNS.map(([key]) => {
            const n = t[key]?.[i] || 0, cell = el('span', n ? '' : 'none', n);
            cell.role = 'cell';
            return cell;
          }));
          row.role = 'row';
          who.role = 'rowheader';
          row.dataset.team = side;
          return row;
        })];
      }));
      rows.style.setProperty('--rows', story.counts.map(n => `var(--bar) repeat(${n}, var(--lines))`).join(' '));
      rows.scrollTop = top;
    }
    // How the match went from end to end, or how it went for the ubu picked.
    function totals() {
      const { stats, counts } = story, t = numbers(), { actor } = view, box = $('stats-totals');
      box.toggleAttribute('data-one', actor != null);
      if (!t) { box.replaceChildren(); return; }
      if (actor != null) {
        const data = stats || t, rate = data.shots?.[actor] ? Math.round(100 * data.goals[actor] / data.shots[actor]) + '%' : '–';
        const lines = [['Big saves', data.bigSaves?.[actor]], ['Fouls', data.cards?.[actor]], ['Top shot', Math.round((stats ? data.topShot : data.topSpeed)?.[actor] || 0)], ['Scoring', rate]];
        if (stats) lines.push(['Touches', stats.touches[actor]], ['Passes', stats.passes[actor]], ['Rink lengths', (stats.skated[actor] / (stats.rink.right - stats.rink.left)).toFixed(1)]);
        box.replaceChildren(...lines.map(([label, value]) => el('span', 'paper-fact', label, el('b', '', value ?? 0))));
        return;
      }
      const shots = [0, 1].map(side => (t.shots || []).slice(side ? counts[0] : 0, side ? undefined : counts[0]).reduce((a, b) => a + b, 0));
      // A few ticks at centre can otherwise award both teams a misleading 100%.
      const share = pair => {
        const sum = pair[0] + pair[1];
        if (sum * ububallPhysics.DT < 1) return null;
        const a = Math.round(100 * pair[0] / sum);
        return [a, 100 - a];
      };
      box.replaceChildren(...[['Shots', shots, ''], ['Possession', stats && share(stats.control), '%'], ['Time on side', stats && share(stats.side), '%']].map(([label, pair, unit]) => {
        const bar = el('span', 'paper-tug', label, el('span', '', ...(pair || ['', '']).map((n, side) => { const b = el('b', '', pair ? n + unit : '–'); b.dataset.team = side; return b; })));
        const sum = pair ? pair[0] + pair[1] : 0;
        bar.style.setProperty('--split', sum ? pair[0] / sum : .5);
        return bar;
      }));
    }

    // ---- The plays ----
    // What a log calls it: a goal by how it went in, and anything else by how it ended.
    function logged(e) {
      if (e.type === 'Super') return 'Activated ' + (story.entries[e.actor].equippedSuper?.displayName || e.label);
      if (e.knockouts) return e.knockouts === 2 ? 'Double Knockout' : 'Knockout';
      const extra = e.outcome || e.label;
      return e.type === 'Goal' || !extra || extra.toLowerCase() === e.type.toLowerCase() ? e.type : e.type + ', ' + lower(extra).replace(/!$/, '');
    }
    function gather() {
      const { replay, stats } = story;
      plays = every = [];
      partner = () => null;
      if (!stats || !replay) return;
      plays = keyPlays(replay, stats);
      partner = partners(stats);
      const known = new Map(plays.map(p => [eventKey(p.e), p]));
      every = [...stats.events].reverse().sort((a, b) => b.tick - a.tick || b.turnIndex - a.turnIndex || Number(b.type === 'Goal') - Number(a.type === 'Goal')).map(e => {
        const play = known.get(eventKey(e));
        if (play) return play;
        const scores = inView(replay, replay.turns[e.turnIndex].scores);
        if (e.type === 'Assist') scores[e.team]++;
        return { e, title: logged(e), scores };
      });
    }
    // The front page has every goal, or every key play after a quiet match, in the order they came. An ubu picked has its own.
    function front() {
      const { actor } = view, goals = plays.filter(p => p.e.type === 'Goal');
      strip = (actor == null ? goals.length > 3 ? goals : plays : story.stats ? ubuPlays(story.replay, story.stats, plays, actor) : []).slice().reverse();
      $('stats-strip').style.setProperty('--n', Math.max(strip.length, 8));
      $('stats-strip').replaceChildren(...strip.map(play => {
        const { e } = play, button = press('paper-play', () => choose(play, true), el('span', '', e.actor == null ? gameUi.icon(e.type === 'End' ? 'trophy' : 'world') : face(e.actor)), el('b', '', 'T' + e.turn));
        button.ariaLabel = 'Turn ' + e.turn + ', ' + (e.actor == null ? '' : name(e.actor) + ', ') + lower(playName(play));
        if (e.team != null) button.dataset.team = e.team;
        return button;
      }), ...(strip.length || actor == null ? [] : [el('p', '', 'No key plays')]));
    }
    // Keep every touch in the player and map. Fold only quick back-and-forth
    // contacts within one ball radius, without crossing turns or other events.
    function contestRows(rows) {
      const result = [];
      for (let i = 0; i < feed.length;) {
        const first = feed[i].e;
        let j = i + 1;
        if (first.type === 'Touch') {
          for (; j < feed.length; j++) {
            const prev = feed[j - 1].e, e = feed[j].e;
            if (e.type !== 'Touch' || e.turnIndex !== first.turnIndex || e.team === prev.team ||
                prev.tick - e.tick > 12 || Math.hypot(e.x - first.x, e.y - first.y) > 12) break;
          }
        }
        if (j - i >= 4) {
          const title = el('summary', 'paper-contest', 'T' + first.turn, el('b', '', 'Contested ball'), el('span', '', (j - i) + ' touches'), gameUi.icon('chevron-down'));
          result.push(el('details', '', title, ...rows.slice(i, j)));
        } else result.push(...rows.slice(i, j));
        i = j;
      }
      return result;
    }
    function log() {
      const list = $('stats-events'), rounds = $('stats-rounds'), person = $('stats-person');
      if (!view.filter || (!view.sifted && !every.some(p => FILTERS[view.filter](p.e)))) view.filter = every.some(p => FILTERS.key(p.e)) ? 'key' : 'all';
      for (const b of $('stats-filter').children) pressed(b, b.dataset.filter === view.filter);
      person.hidden = view.actor == null;
      if (!person.hidden) person.replaceChildren(face(view.actor), name(view.actor), gameUi.icon('x'));
      const came = story.stats?.rounds || [], score = story.replay ? inView(story.replay, story.replay.turns[0].scores) : [0, 0];
      rounds.hidden = came.length < 2 && came[0]?.team == null;
      rounds.replaceChildren(...rounds.hidden ? [] : [null, ...came].map((round, n) => {
        if (round?.team != null) score[round.team] = round.score;
        const button = press('paper-round', () => { view.round = n - 1; log(); }, !round ? 'All' : round.team == null ? 'After' : score.join('–'));
        if (round?.team != null) { button.dataset.team = round.team; button.ariaLabel = story.names[round.team] + ' scored, ' + score.join(' to '); }
        pressed(button, (view.round ?? -1) === n - 1);
        return button;
      }));
      feed = every.filter(({ e }) => FILTERS[view.filter](e) && ((view.round ?? -1) < 0 || view.round === e.round) && (view.actor == null || e.actor === view.actor || partner(e) === view.actor));
      const rows = feed.map(play => {
        const { e, scores } = play, seconds = e.tick * ububallPhysics.DT;
        const title = playName(play) + (e.knockouts ? (e.knockouts === 2 ? ' with ' : ' on ') + name(e.target) : '');
        const row = press('paper-item', () => choose(play, true), el('i', '', 'T' + e.turn), e.actor == null ? gameUi.icon('world') : face(e.actor),
          el('span', '', el('b', e.knockouts || e.type === 'Super' ? 'paper-super' : '', title), el('small', '', e.actor == null ? story.names[e.team] : name(e.actor))), el('span', 'paper-after', scores.join('–')), el('small', '', Math.floor(seconds / 60) + ':' + String(Math.floor(seconds) % 60).padStart(2, '0')));
        if (e.team != null) row.dataset.team = e.team;
        return row;
      });
      list.replaceChildren(...contestRows(rows), ...(feed.length || !story.stats ? [] : [el('p', '', every.length ? 'No matching plays' : 'No plays yet')]));
    }

    // ---- The picture ----
    const trails = () => ({ ball: view.ball ?? true, ubus: view.ubus ?? false }), speed = () => view.slow ? .35 : 1;
    function picture() {
      if (player || !story.stats || !story.replay || !plays.length) return;
      player = theater.createMomentPlayer(story.replay, { speed: speed(), trails: trails(), onChange: playing => {
        dialog.toggleAttribute('data-playing', playing);
        $('stats-watch').ariaLabel = playing ? 'Pause' : 'Watch';
      } });
      stage.style.setProperty('--aspect', player.aspect);
      stage.prepend(player.canvas);
    }
    function drop() {
      frozen = false;
      player?.dispose();
      player?.canvas.remove();
      player = null;
      dialog.removeAttribute('data-playing');
    }
    // This inspection only reads completed turns in the newspaper's replay.
    // Plans are stored in rink order. The paper can be facing the other way.
    const closest = $('stats-closest');
    let frozen = false;
    function comparison() {
      const e = chosen?.e;
      if (!story.stats || !player || !e || view.map || view.page !== 'log') return null;
      if (e.type === 'Goal' && e.actor != null && e.closest) return { ...e.closest, shooter: e.actor };
      if (e.type === 'Save' && partner(e) != null) return { tick: e.tick, turnIndex: e.turnIndex, shooter: partner(e), defender: e.actor };
      return null;
    }
    closest.onclick = () => {
      const point = comparison();
      if (!point) return;
      if (frozen) { choose(chosen); return; }
      frozen = true;
      const { turnIndex, tick, shooter, defender } = point;
      view.ball = view.ubus = true;
      player.set({ trails: trails() });
      player.show({ ...leadIn(story.replay, story.stats.trails, point), turnIndex, tick, involved: [shooter, defender] });
      tools();
      caption();
    };
    function choose(play, run = false) {
      if (!frozen && run && chosen === play && player && !view.map) { player.toggle(); return; }
      frozen = false;
      chosen = play;
      if (run) view.key = eventKey(play.e);
      mark();
      caption();
      if (!player) return;
      const { e } = play, { turnIndex, tick } = e.type === 'Shot' && e.path ? e.path.to : e;
      player.show({ ...leadIn(story.replay, story.stats.trails, { turnIndex, tick }), turnIndex, tick, goal: e.type === 'Goal',
        involved: view.page === 'log' ? [e.actor, partner(e)].filter(i => i != null) : [] }, run && !view.map);
      if (view.map) chart();
    }
    function mark() {
      const list = view.page === 'log' ? feed : strip, box = $(view.page === 'log' ? 'stats-events' : 'stats-strip'), at = list.indexOf(chosen);
      const rows = $('stats-events').querySelectorAll('.paper-item');
      for (const [buttons, own] of [[$('stats-strip').children, strip], [rows, feed]]) [...buttons].forEach((b, n) => { if (own[n]) pressed(b, own[n] === chosen); });
      // Bring it into view inside its own list only, never by moving the page.
      let button = at < 0 ? null : (view.page === 'log' ? rows : box.children)[at];
      const group = button?.closest('details');
      if (group && !group.open) button = group.firstElementChild;
      if (button) box.scrollTo({ left: button.offsetLeft - (box.clientWidth - button.offsetWidth) / 2, top: Math.min(Math.max(box.scrollTop, button.offsetTop + button.offsetHeight - box.clientHeight), button.offsetTop) });
      $('stats-prev').disabled = at < 0 || at === feed.length - 1;
      $('stats-next').disabled = at <= 0;
    }
    function describe(play) {
      const { e } = play, other = partner(e), who = e.actor == null ? null : name(e.actor), what = playName(play);
      if (e.type === 'Super') return who + ' ' + lower(what);
      if (e.knockouts === 2) return `${who} and ${name(other)} hit each other with Knockout`;
      if (e.knockouts) return `${who}’s Knockout stunned ${name(other)} for ${ububallAnalysis.plural(story.rules.settings.supers.knockout.stunTurns, 'turn')}`;
      const main = who ? who + ', ' + lower(what) : what;
      if (other == null) return main;
      if (e.type === 'Check') return main + ' on ' + name(other);
      return WITH[e.type] ? `${main}. ${WITH[e.type]} ${name(other)}` : main;
    }
    function caption() {
      const e = chosen?.e;
      const point = comparison();
      closest.hidden = !point;
      pressed(closest, frozen);
      closest.textContent = frozen ? 'Back' : e?.type === 'Save' ? 'At save' : 'At closest';
      closest.title = frozen ? 'Return to play' : 'Freeze the play and compare launch power';
      if (point && frozen) {
        const turn = story.replay.turns[point.turnIndex];
        const plans = ububallPlayback.onlineOrder(turn.plans, story.stats.seat, story.stats.simLayout);
        const power = i => plans[i].guard ? 'Guard' : Math.round(plans[i].power * 100) + '%';
        write($('stats-caption'), `T${turn.turn} · ${name(point.shooter)} ${power(point.shooter)} vs ${name(point.defender)} ${power(point.defender)}`);
      } else write($('stats-caption'), e ? `Turn ${e.turn}. ${describe(chosen)}.` : '');
      $('stats-after').replaceChildren(...(e ? chosen.scores : []).map((n, side) => { const b = el('b', '', n); b.dataset.team = side; return b; }));
      for (const id of ['stats-watch', 'stats-save', 'stats-more']) $(id).hidden = !e;
      $('stats-save').hidden ||= !story.keep;
      $('stats-more').hidden ||= !(story.keep || story.seek || story.take);
    }
    // Every listed play at once, over the whole match. The tracks are sampled every eight ticks and kept in the server's order;
    // the plays are already the way round they are shown.
    function chart() {
      const { seat, trails: tracks, rink, simLayout: layout, counts } = story.stats, { crop } = player, g = map.getContext('2d'), stride = layout.total * 2;
      const colors = getThemeColors(), { home, away, text } = colors, side = i => ububallPlayback.viewIndex(i, seat, layout) < counts[0] ? 0 : 1;
      const x = v => seat ? 2 * rink.cx - v : v, y = v => seat ? 2 * rink.cy - v : v, list = view.page === 'log' ? feed : strip;
      map.width = Math.ceil(crop.w * 2); map.height = Math.ceil(crop.h * 2);
      g.scale(2, 2); g.translate(-crop.x, -crop.y);
      drawRinkSurface(g, colors, rink);
      const dot = (a, b, r, fill, outline) => { g.beginPath(); g.arc(a, b, r, 0, 7); g.fillStyle = fill; g.fill(); if (outline) { g.strokeStyle = text; g.lineWidth = 3; g.stroke(); } };
      g.lineCap = g.lineJoin = 'round'; g.globalAlpha = .38;
      for (let i = 0; i <= layout.ball; i++) {
        const ball = i === layout.ball;
        if (ball ? !view.mapBall : !view.mapUbus) continue;
        g.strokeStyle = ball ? text : side(i) ? away : home; g.lineWidth = ball ? 4 : 3; g.beginPath();
        for (const { round, samples } of tracks) {
          if ((view.round ?? -1) >= 0 && view.round !== round) continue;
          for (let j = 2 * i; j < samples.length; j += stride) g[j < stride ? 'moveTo' : 'lineTo'](x(samples[j]), y(samples[j + 1]));
        }
        g.stroke();
      }
      g.globalAlpha = 1;
      const color = e => e.team == null ? text : e.team ? away : home;
      for (const { e } of list) if (e.x != null) { const major = ['Goal', 'Shot', 'Save', 'Foul'].includes(e.type); dot(e.x, e.y, e.type === 'Goal' ? 12 : major ? 9 : 5, color(e), major); }
      if (chosen?.e.x != null) { dot(chosen.e.x, chosen.e.y, 18, color(chosen.e), true); dot(chosen.e.x, chosen.e.y, 7, text); }
    }
    function tools() {
      closest.hidden = !comparison();
      map.hidden = !view.map;
      dialog.toggleAttribute('data-map', Boolean(view.map));
      for (const [id, on] of [['slow', view.slow], ['overview', view.map], ['ball', view.map ? view.mapBall : trails().ball], ['ubus', view.map ? view.mapUbus : trails().ubus]]) pressed($('stats-' + id), on);
    }

    // ---- Turning the page ----
    function page() {
      const second = view.page === 'log';
      if (!second && view.map) view.map = false;
      dialog.dataset.page = second ? 'log' : 'front';
      for (const turn of [$('stats-turn'), $('stats-switch')]) {
        write(turn.querySelector('span'), second ? 'Box score' : 'Every play');
        turn.hidden = !story.stats || !every.length;
      }
      tools();
    }
    function pick(actor) {
      view.actor = actor;
      table(); totals(); front(); log();
      const own = strip.filter(p => p.e.type === 'Goal'), next = actor == null ? opening() : own.find(p => p.title === 'Winning goal') || own.at(-1) || strip.at(-1);
      if (next && next !== chosen) choose(next); else mark();
      const row = $('stats-rows').querySelector('[aria-pressed="true"]');
      row?.focus({ preventScroll: true });
      if (row) {
        const line = row.closest('.paper-row'), paper = dialog.querySelector('.paper-page');
        // An upright page can pin the numbers over the row just picked.
        const covered = paper.scrollHeight > paper.clientHeight && line.getBoundingClientRect().bottom > $('stats-totals').getBoundingClientRect().top;
        line.scrollIntoView({ block: covered ? 'center' : 'nearest' });
      }
    }
    // It opens on the play it was left on, or on the goal that won it.
    const opening = () => every.concat(plays).find(p => eventKey(p.e) === view.key) || plays.find(p => p.title === 'Winning goal') || plays.find(p => p.e.type === 'Goal') || plays[0] || every[0] || null;
    function lay() {
      gather(); head(); table(); totals(); front(); log(); page(); picture();
      dialog.toggleAttribute('data-blank', !player);
      write($('stats-blank'), story.stats || !story.replay ? story.empty || 'No plays yet' : '');
      chosen = opening();
      if (chosen) choose(chosen); else caption();
    }

    function open(next) {
      drop();
      story = next;
      ({ view } = story);
      view.page ||= 'front';
      noted = 0;
      lay();
      if (!dialog.open) dialog.showModal();
      dialog.querySelector('.paper-page').scrollTop = 0;
      ububallScreens.dress(dialog);
      mark();
      if (view.actor != null && story.stats && view.page === 'front') pick(view.actor);
      else $('stats-headline').focus({ preventScroll: true });
    }
    // The match has moved on, or its recording has been read.
    function update(changes) {
      if (!story) return;
      const moved = 'replay' in changes && changes.replay !== story.replay;
      Object.assign(story, changes);
      if (moved) drop();
      if (moved || 'stats' in changes || 'empty' in changes) {
        lay();
        if (view.actor != null && story.stats && view.page === 'front') pick(view.actor);
      } else head();
    }
    function close() { if (dialog.open) dialog.close(); }
    dialog.addEventListener('close', () => { if (!dialog.open) { drop(); story = null; } });
    $('stats-close').onclick = close;

    $('stats-turn').onclick = $('stats-switch').onclick = () => {
      if (frozen) choose(chosen);
      view.page = view.page === 'log' ? 'front' : 'log';
      page();
      dialog.querySelector('.paper-page').scrollTo({ top: 0 });
      // A play that only one of the pages lists.
      if ((view.page === 'log' ? feed : strip).includes(chosen) || !chosen) mark(); else choose((view.page === 'log' ? feed : [opening()])[0] || chosen);
    };
    $('stats-watch').onclick = () => {
      if (frozen) { choose(chosen, true); return; }
      if (view.map) { view.map = false; tools(); }
      player?.toggle();
    };
    stage.onclick = event => {
      if (!player || event.target.closest('button')) return;
      if (event.target !== map) { $('stats-watch').click(); return; }
      const { crop } = player, k = crop.w / map.clientWidth, a = event.offsetX * k + crop.x, b = event.offsetY * k + crop.y, list = view.page === 'log' ? feed : strip;
      const near = list.filter(({ e }) => e.x != null && Math.hypot(a - e.x, b - e.y) < 15 * k), spot = near.sort((p, q) => Math.hypot(a - p.e.x, b - p.e.y) - Math.hypot(a - q.e.x, b - q.e.y))[0];
      if (!spot) return;
      // Plays on the same spot take turns.
      const pile = list.filter(({ e }) => e.x != null && Math.hypot(e.x - spot.e.x, e.y - spot.e.y) < 6);
      choose(pile[(pile.indexOf(chosen) + 1) % pile.length]);
    };
    const step = by => { const list = view.page === 'log' ? [...feed].reverse() : strip, next = list[list.indexOf(chosen) + by]; if (next) { choose(next); view.key = eventKey(next.e); } };
    $('stats-prev').onclick = () => step(-1);
    $('stats-next').onclick = () => step(1);
    dialog.addEventListener('keydown', event => {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (by) { event.preventDefault(); step(by); }
      else if (event.key === ' ' && !event.target.closest('button')) { event.preventDefault(); $('stats-watch').click(); }
    });
    $('stats-slow').onclick = () => { view.slow = !view.slow; player?.set({ speed: speed() }); tools(); };
    $('stats-overview').onclick = () => {
      if (frozen) choose(chosen);
      view.map = !view.map;
      view.mapBall ??= false; view.mapUbus ??= false;
      player?.pause();
      tools();
      if (view.map) chart(); else choose(chosen);
    };
    for (const [id, own, over] of [['ball', 'ball', 'mapBall'], ['ubus', 'ubus', 'mapUbus']]) $('stats-' + id).onclick = () => {
      if (view.map) { view[over] = !view[over]; chart(); } else { view[own] = !trails()[own]; player?.set({ trails: trails() }); }
      tools();
    };
    for (const b of $('stats-filter').children) b.onclick = () => { view.filter = b.dataset.filter; view.sifted = true; refilter(); };
    $('stats-person').onclick = () => { view.actor = null; table(); totals(); front(); refilter(); };
    function refilter() {
      log();
      if (feed.length && !feed.includes(chosen)) choose(feed[0]); else mark();
      if (view.map) chart();
    }

    // ---- What a play can be kept or carried on as ----
    function note(text) {
      write($('stats-caption'), text);
      const mine = ++noted;
      setTimeout(() => { if (story && mine === noted) caption(); }, 2400);
    }
    $('stats-save').onclick = () => { player?.pause(); theater.openExport($('replay-export-video').hidden ? 'replay' : 'video', clipOf(story.replay, story.stats, chosen)); };
    gameUi.dropdown($('stats-more'), $('stats-menu'), { align: 'end', prepare() {
      const item = (icon, text, run) => press('quiet', () => { $('stats-menu').hidePopover(); player?.pause(); run(); }, gameUi.icon(icon), text);
      const { seek, take, keep, replay, stats } = story, play = chosen;
      $('stats-menu').replaceChildren(...[
        take && item('player-play', 'Play from here', () => take(play.e.turnIndex)),
        keep && item('plus', 'Save clip', () => saveClip(clipOf(replay, stats, play)).then(() => note('Clip saved to Replays.'), () => note('Could not save the clip.'))),
        seek && item('movie', 'See it in the replay', () => seek(play.e))
      ].filter(Boolean));
    } });

    return { open, update, close, get story() { return dialog.open ? story : null; }, playing: () => Boolean(player?.state().playing) };
  }
  return { create };
})();
