'use strict';
/* Replays: a wall of goals (docs/rink-stage.md, decision 26). Each recording on this device is a picture of the goal that won
   it, and pressing one plays it. The pictures are taken from the recordings themselves while the wall is open. */
const ububallReplays = (() => {
  const { inView, endScores, plural } = ububallAnalysis;
  const el = (tag, className, ...children) => {
    const node = Object.assign(document.createElement(tag), { className });
    node.append(...children.filter(child => child || child === 0));
    return node;
  };
  const press = (className, run, ...children) => Object.assign(el('button', className, ...children), { type: 'button', onclick: run });
  // A file name from the replay's name, or the time it was recorded.
  function fileName(recorded, title = null) {
    const d = new Date(recorded), two = n => String(n).padStart(2, '0');
    return title?.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) ||
      `ububall-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
  }
  function ago(time) {
    const minutes = Math.floor((Date.now() - time) / 60000), day = new Date(time), today = new Date().setHours(0, 0, 0, 0), days = Math.ceil((today - time) / 86400000);
    return minutes < 1 ? 'Just now' : minutes < 60 ? minutes + ' min ago' : days <= 0 ? Math.floor(minutes / 60) + ' hr ago' : days === 1 ? 'Yesterday' :
      days < 7 ? day.toLocaleDateString(undefined, { weekday: 'long' }) : day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  // The turn worth a picture: the goal that won it, else the last goal, else the last turn.
  function best({ turns, final }) {
    const won = final?.winner, last = turns.length - 1;
    if (won != null && turns[last].goal?.team !== won) {
      const k = turns.findIndex(t => t.goal?.team === won && t.scores[won] === final.scores[1 - won]);
      if (k >= 0) return k;
    }
    const k = turns.findLastIndex(t => t.goal);
    return k < 0 ? last : k;
  }

  function create({ $, state, gameUi, theater, statsController, replayStore, libraryEntry, actions }) {
    const dialog = $('replays-dialog'), list = $('replays-list'), still = matchMedia('(prefers-reduced-motion: reduce)');
    // `catalog` is every recording there is. Ones that could not be stored last for this visit, under ids below zero.
    let catalog = [], listing = 0, kind = 'all', mode = '', outcome = '', lastSession = 0, noted = 0;
    const session = [], deleted = [], pictures = new Map();
    const forget = id => { URL.revokeObjectURL(pictures.get(id)?.src); pictures.delete(id); };
    // The mode alone: the rink goes with the team size, which a tile already gives.
    const modeName = e => ububallAnalysis.modeLabel(e.rulesName);
    function outcomeOf(e) {
      if (e.clip) return '';
      if (!e.final) return 'Unfinished';
      if (e.draw) return 'Draws';
      if (!e.auto || e.result != null) return e.result ?? '';
      const you = e.names.indexOf('You');
      return you < 0 || e.names.lastIndexOf('You') !== you ? '' : e.scores[you] > e.scores[1 - you] ? 'Wins' : 'Losses';
    }
    const decoded = new Map();
    function read(e) {
      if (!decoded.has(e.file)) decoded.set(e.file, ububallReplay.read(e.file));
      return decoded.get(e.file);
    }

    // ---- Opening one ----
    async function watch(e, resume = true) {
      let replay;
      try { replay = await read(e); } catch (error) { note(error.message); return false; }
      return prepare(replay, e.file, resume && { top: list.scrollTop, kind, mode, outcome });
    }
    async function prepare(replay, file, resume = null) {
      if (state.online?.active) { note('Leave your online match to watch a replay.'); return false; }
      if (actions.matchInProgress() && !state.theater && !await gameUi.confirm({ title: 'Leave match?', message: 'This ends your current match.', confirmLabel: 'Leave match' })) return false;
      if (dialog.open) dialog.close();
      if (state.theater?.replay === replay) return true;
      if (actions.matchInProgress()) actions.finishCpuMatch();
      actions.closeFirstTurnGuide();
      theater.watchReplay(replay, file, resume && { back: { name: 'Back to replays', go() { actions.leaveReplay(); void open(resume); } } });
      return true;
    }

    // ---- The pictures: one recording after another, the ones in view first ----
    const wanted = new Set();
    let developing = false;
    const seen = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) wanted[isIntersecting ? 'add' : 'delete'](target);
      void develop();
    }, { root: list, rootMargin: '30% 0px' });
    async function develop() {
      if (developing) return;
      developing = true;
      for (let tile; dialog.open && (tile = [...list.children].find(li => wanted.has(li)));) {
        wanted.delete(tile);
        seen.unobserve(tile);
        try {
          const picture = await photograph(tile.entry, tile.querySelector('.tile-photo'));
          forget(tile.entry.id);
          pictures.set(tile.entry.id, picture);
          hang(tile, picture);
        } catch { tile.toggleAttribute('data-torn', true); }
        await new Promise(requestAnimationFrame);
      }
      developing = false;
    }
    // The newest is the whole rink with the goal's call up. The others stand closer, by the net it went in.
    async function photograph(e, box) {
      const replay = await read(e), k = best(replay), camera = theater.createPhotographer(replay, 64), first = box.closest('[data-first]');
      try {
        await camera.ready;
        const { w, h, x, y } = camera.crop, aspect = w / h, zoom = first ? 1 : Math.max(1, h / 300);
        camera.size(Math.round(Math.min(1800, Math.max(box.clientWidth, box.clientHeight * aspect) * zoom * Math.min(2, devicePixelRatio || 1))));
        const canvas = camera.take(k, Boolean(first)), { goal } = replay.turns[k], ball = camera.session.bodies[camera.session.layout.ball];
        const blob = await new Promise(done => canvas.toBlob(done, 'image/webp', .86));
        return { src: URL.createObjectURL(blob), first: Boolean(first), aspect, zoom, x: goal ? (goal.team ^ (replay.seat || 0) ? 0 : 1) : (ball.x - x) / w, y: (ball.y - y) / h };
      } finally { camera.dispose(); }
    }
    function hang(tile, { src, ...frame }) {
      const photo = tile.querySelector('.tile-photo');
      for (const key of ['aspect', 'zoom', 'x', 'y']) photo.style.setProperty('--' + key, frame[key]);
      photo.prepend(Object.assign(new Image(), { src, alt: '' }));
      tile.dataset.net = frame.x ? 'right' : 'left';
    }
    // Under the pointer, a picture plays its goal.
    let playing = null;
    function stir(tile) {
      settle();
      if (still.matches || document.documentElement.hasAttribute('data-reduced')) return;
      const mine = playing = { tile, player: null, timer: setTimeout(async () => {
        try {
          const replay = await read(tile.entry), k = best(replay), { starts } = ububallReplay.timeline(replay), end = starts[k] + replay.turns[k].ticks;
          if (playing !== mine || !dialog.open) return;
          const first = Math.max(ububallReplay.roundRange(replay, k)[0], k - 1), player = mine.player = theater.createMomentPlayer(replay, { trails: { ball: true, ubus: false } });
          tile.querySelector('.tile-photo').append(player.canvas);
          player.show({ turnIndex: k, tick: end, goal: Boolean(replay.turns[k].goal), first, start: Math.max(starts[first], end - Math.round(2.2 / ububallPhysics.DT)) }, true);
        } catch { /* The picture stays as it is. */ }
      }, 160) };
    }
    function settle() {
      if (!playing) return;
      clearTimeout(playing.timer);
      playing.player?.dispose();
      playing.player?.canvas.remove();
      playing = null;
    }
    list.addEventListener('pointerover', event => {
      const tile = event.pointerType === 'mouse' && event.target.closest('.tile-watch')?.parentElement;
      if (tile && playing?.tile !== tile) stir(tile); else if (!tile) settle();
    });
    list.addEventListener('pointerleave', settle);
    list.addEventListener('scroll', settle, { passive: true });

    // ---- The wall ----
    function tileOf(e, first) {
      const names = inView(e, e.names), scores = inView(e, e.scores);
      const size = [e.size, modeName(e) !== 'Standard' && modeName(e)].filter(Boolean).join(' ') || 'Standard';
      const details = [e.cpu, size].filter(Boolean).join(' · ');
      const rival = !e.clip && (e.result != null || names[0] === 'You') && names[1] !== 'CPU' ? 'vs ' + names[1] : '', main = e.title || rival || details;
      // A narrow tile shows just the first detail. A clip or unfinished game is not a final score.
      const when = [e.retry && 'Retry T' + e.retry.turn, e.clip ? 'Clip' : !e.final && 'Unfinished',
        (e.title || rival) && details, !e.clip && e.target, e.ephemeral ? 'Not saved' : ago(e.recorded)].filter(Boolean);
      const chips = scores.map((n, side) => { const b = el('b', '', n); b.dataset.team = side; b.toggleAttribute('data-behind', n < scores[1 - side]); return b; });
      const photo = el('span', 'tile-photo'), open = press('tile-watch', () => watch(e), photo, el('span', 'tile-bar', ...chips, el('span', 'tile-name', el('span', '', main), el('small', '', ...when.map(part => el('span', '', part))))));
      open.ariaLabel = `Watch ${main}, ${scores.join('–')}, ${when.join(', ')}`;
      const more = press('tile-more', null, gameUi.icon('dots'));
      more.ariaLabel = 'More for ' + main;
      gameUi.dropdown(more, $('library-menu'), { align: 'end', prepare: () => menu(e) });
      const tile = el('li', 'tile', open, e.pinned && el('span', 'tile-pin', gameUi.icon('pin')), more);
      if (first) photo.append(el('span', 'tile-play cut-slab', gameUi.icon('player-play'), el('b', 'block', 'Watch')));
      tile.toggleAttribute('data-first', first);
      tile.entry = e;
      tile.dataset.id = e.id;
      return tile;
    }
    function draw(top = list.scrollTop) {
      settle();
      wanted.clear();
      seen.disconnect();
      const visible = catalog.filter(e => (kind === 'pins' ? e.pinned : kind === 'clips' ? e.clip : true) && (!mode || modeName(e) === mode) && (!outcome || outcomeOf(e) === outcome));
      for (const b of dialog.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
      $('library-filter').setAttribute('aria-pressed', String(Boolean(mode || outcome)));
      dialog.toggleAttribute('data-blank', !visible.length);
      $('replays-empty').querySelector('b').textContent = catalog.length ? 'Nothing here' : 'No replays yet';
      $('replays-empty').querySelector('span').textContent = catalog.length ? 'Nothing matches that filter.' : 'Play a match, or import a .ububall file.';
      list.replaceChildren(...visible.map((e, n) => tileOf(e, !n)), ...(visible.length ? [el('li', 'wall-foot', `On this device: your last ${ububallReplay.KEEP} matches, and anything you pinned or imported.`)] : []));
      list.scrollTop = top;
      for (const tile of list.querySelectorAll('.tile')) {
        const picture = pictures.get(tile.entry.id);
        if (picture?.first === tile.hasAttribute('data-first')) hang(tile, picture); else seen.observe(tile);
      }
    }
    async function refresh(top) {
      const token = ++listing;
      let entries = [], problem = '';
      try {
        entries = await replayStore.all();
        // Recordings that this version can't play any more.
        const formats = [ububallReplay.DESIGN_FORMAT, ububallReplay.EXPRESSION_FORMAT, ububallReplay.EDITION_FORMAT, ububallReplay.FORMAT, ububallReplay.LEGACY_FORMAT];
        const stale = entries.filter(e => e.physics !== ububallPhysics.VERSION || !formats.includes(e.format));
        await Promise.all(stale.map(e => replayStore.remove(e.id)));
        entries = entries.filter(e => !stale.includes(e));
      } catch { problem = 'This browser won’t store replays, so imports last until you leave.'; }
      if (token !== listing || !dialog.open) return;
      catalog = [...session, ...entries].sort((a, b) => b.recorded - a.recorded || b.id - a.id);
      for (const id of pictures.keys()) if (!catalog.some(e => e.id === id)) forget(id);
      draw(top);
      if (problem) note(problem);
    }
    async function open(resume = null) {
      ({ kind, mode, outcome } = { kind: 'all', mode: '', outcome: '', ...resume });
      if (!dialog.open) dialog.showModal();
      ububallScreens.dress(dialog);
      await refresh(resume?.top ?? 0);
    }
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      settle();
      wanted.clear();
      decoded.clear();
      deleted.length = 0;
      quiet();
    });

    // ---- What else one can do with a recording ----
    function menu(e) {
      const box = $('library-menu'), item = (icon, text, run) => press('quiet', async () => {
        box.hidePopover();
        try { await run(); } catch (error) { note(error.message); }
      }, gameUi.icon(icon), text);
      const change = async next => { if (e.ephemeral) session[session.indexOf(e)] = next; else await replayStore.put(next); await refresh(); };
      const rename = async title => change({ ...e, title, file: await ububallReplay.write({ ...await read(e), title }) });
      const sources = e.retry ? catalog.filter(other => other !== e && !other.clip && other.recorded === e.retry.source) : [];
      box.replaceChildren(...[
        sources.length === 1 && item('movie', 'Watch original', () => watch(sources[0])),
        !e.final && !e.clip && item('player-play', 'Keep playing', async () => theater.askTakeOver({ replay: await read(e), index: e.turns - 1, onward: true, begin: () => watch(e, false) })),
        item('chart-bar', 'Box score', async () => {
          const replay = await read(e);
          statsController.openMatchStats('recording', { replay, watch: async event => {
            $('stats-dialog').close();
            if (!await watch(e)) return;
            state.theater.paused = true;
            theater.seekReplay(event.tick, state.theater, event.turnIndex);
          } });
        }),
        !e.ephemeral && item('pin', e.pinned ? 'Unpin' : 'Pin', () => change({ ...e, pinned: !e.pinned })),
        item('edit', 'Rename', async () => {
          const name = await gameUi.ask({ title: 'Rename replay', input: { value: e.title || '', maxLength: ububallReplay.MAX_TITLE } });
          if (name && name.trim() !== e.title) await rename(name.trim());
        }),
        e.title && !e.clip && item('rotate-clockwise', 'Reset name', () => rename(null)),
        e.final && !e.clip && !$('replay-export-video').hidden && item('movie', 'Save highlights', async () => theater.openExport('video', await read(e), true)),
        item('download', 'Export .ububall', () => download(e.file, e.recorded, e.title)),
        item('trash', 'Delete', async () => {
          if (e.ephemeral) session.splice(session.indexOf(e), 1); else await replayStore.remove(e.id);
          deleted.push(e);
          await refresh();
          note(e.title ? `Deleted “${e.title}”.` : e.clip ? 'Clip deleted.' : 'Replay deleted.', undo);
        })
      ].filter(Boolean));
    }
    async function undo() {
      const e = deleted.pop();
      if (!e) return;
      if (e.ephemeral) session.unshift(e); else await replayStore.put(e);
      quiet();
      await refresh();
    }
    function note(text, back = null) {
      clearTimeout(noted);
      $('replays-note').querySelector('span').textContent = text;
      $('replays-undo').hidden = !back;
      $('replays-undo').onclick = back;
      $('replays-note').hidden = false;
      noted = setTimeout(quiet, back ? 9000 : 5000);
    }
    function quiet() { clearTimeout(noted); $('replays-note').hidden = true; }

    async function save(clip) {
      await replayStore.add(libraryEntry(clip, await ububallReplay.write(clip), false));
      if (dialog.open) await refresh();
    }
    function download(file, recorded, title = null) {
      const blob = new Blob([file], { type: 'application/gzip' }), name = fileName(recorded, title) + '.ububall';
      if (window.ubuPlatform?.isNative && window.ubuPlatform.exportFile) { void window.ubuPlatform.exportFile(blob, name).catch(() => {}); return; }
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    }
    // An import is checked like any other recording, and stays until it is deleted.
    async function take(bytes) {
      if (bytes.byteLength > 8 << 20) throw new Error('This replay is too large.');
      const entry = libraryEntry(await ububallReplay.read(bytes), bytes, false);
      try { await replayStore.add(entry); }
      catch { session.unshift({ ...entry, id: --lastSession, pinned: false, ephemeral: true }); }
    }
    $('replays-import').onchange = async event => {
      const files = [...event.target.files], problems = [];
      event.target.value = '';
      if (!files.length) return;
      if ($('replays-undo').hidden) quiet();
      for (const file of files) try { await take(new Uint8Array(await file.arrayBuffer())); } catch (error) { problems.push(`${file.name}: ${error.message}`); }
      mode = outcome = ''; kind = 'all';
      await refresh(0);
      if (problems.length) note(problems.join(' '));
    };
    window.addEventListener('ubu:import-replay-bytes', async event => {
      const bytes = event.detail?.bytes;
      if (!(bytes instanceof Uint8Array)) return;
      if ($('replays-undo').hidden) quiet();
      let problem = '';
      try { await take(bytes); } catch (error) { problem = error.message; }
      await open();
      if (problem) note(problem);
    });

    for (const b of dialog.querySelectorAll('[data-kind]')) b.onclick = () => { kind = b.dataset.kind; draw(0); };
    gameUi.dropdown($('library-filter'), $('library-options'), { align: 'end', prepare() {
      const box = $('library-options'), group = (title, choices, current, set) => [el('strong', '', title), ...['', ...choices].map(value => {
        const b = press('quiet', () => { set(value); box.hidePopover(); draw(0); }, value || 'All');
        b.prepend(gameUi.icon('check'));
        b.setAttribute('aria-pressed', String(value === current));
        return b;
      })];
      box.replaceChildren(...group('Mode', [...new Set(catalog.map(modeName))], mode, value => { mode = value; }), ...group('Result', ['Wins', 'Losses', 'Draws', 'Unfinished'], outcome, value => { outcome = value; }));
    } });
    $('replays-open').onclick = () => open();
    $('replays-close').onclick = () => dialog.close();

    return { open, save, download };
  }
  return { create, fileName };
})();
