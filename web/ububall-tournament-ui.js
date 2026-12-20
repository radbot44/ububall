'use strict';
// Local tournaments' screens (docs/tournaments.md): the Tournament side of the New match board, the bracket on
// the ice with its panel beside the rink, background Real sims, and Trophies. The bracket itself is
// shared/ububall-tournament.js; records and replays live in web/ububall-tournament-store.js.
(function(root) {
  const SETUP_KEY = 'ububall-tournament-setup', ACTIVE_KEY = 'ububall-tournament-active';
  const MODES = [{ value: 'instant', label: 'Instant' }, { value: 'real', label: 'Real' }];
  const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

  function create({
    $, node, gameUi, T, store, R, ubu, Rules, hooks,
    makeWorker = () => new Worker('ububall-cpu-worker.js'),
    makeChannel = typeof MessageChannel === 'function' ? () => new MessageChannel() : null,
    maxWorkers = null
  }) {
    // ---- Setup: the player's teams and the tournament's settings, remembered on this device. ----
    // Team size: ubus a side, 1 to 8 as on the setup board (Custom rules set their own instead).
    const TEAM_SIZES = [1, 2, 3, 4, 5, 6, 7, 8];
    let setup = { size: 16, teamSize: 3, brain: 'medium', brawn: 'random', mode: 'instant', entries: [] };
    try {
      const saved = JSON.parse(localStorage.getItem(SETUP_KEY));
      if (T.SIZES.includes(saved?.size)) setup.size = saved.size;
      if (TEAM_SIZES.includes(saved?.teamSize)) setup.teamSize = saved.teamSize;
      if (typeof saved?.brain === 'string') setup.brain = saved.brain;
      if (T.BRAWN[saved?.brawn]) setup.brawn = saved.brawn;
      if (T.MODES.includes(saved?.mode)) setup.mode = saved.mode;
      if (Array.isArray(saved?.entries)) setup.entries = saved.entries.filter(e => typeof e?.name === 'string' && typeof e?.source === 'string' && ['human', 'cpu'].includes(e.control));
    } catch {}
    const remember = () => { try { localStorage.setItem(SETUP_KEY, JSON.stringify(setup)); } catch {} };
    // Where an entry's ubus come from: the player's current team, a saved team, or a random team at the
    // tournament's Brawn. `sources` is [{ id, label, team: [{ dna, super, model }] }], from the page.
    let sources = [{ id: 'random', label: 'Random team', team: [] }];
    const sourceOf = entry => sources.find(s => s.id === entry.source) ?? sources[0];
    const models = new Map();
    const modelOf = u => { const dna = u.dna || u; if (u.edition) return ubuEditions.decorate(ubu.decode(ubu.fromCode(dna)), u.edition); if (!models.has(dna)) models.set(dna, ubu.decode(ubu.fromCode(dna))); return models.get(dna); };
    // A row of small ubus: a team is remembered by them as much as by its name.
    const lineup = (dnas, size = 'small') => node('span', { className: `t-ubus t-ubus-${size}` },
      ...dnas.map(dna => hooks.sprite(modelOf(dna), size === 'large' ? 160 : size === 'medium' ? 72 : 48)));
    function addEntry() {
      const taken = setup.entries.map(e => e.name);
      setup.entries.push({ name: T.teamNames(1, randomSeed(), taken)[0], source: sources.find(s => s.id !== 'random')?.id ?? 'random', control: 'human' });
      remember(); renderSetup();
    }
    async function rename(entry) {
      const taken = () => setup.entries.filter(e => e !== entry).map(e => e.name);
      const name = await gameUi.ask({ title: 'Team name', input: { value: entry.name, maxLength: 40, label: 'Team name', random: () => T.teamNames(1, randomSeed(), taken())[0] } });
      if (name?.trim()) { entry.name = name.trim(); remember(); renderSetup(); }
    }
    function stepper(label, list, value, set, { off = false, shown = null } = {}) {
      const at = Math.max(0, list.findIndex(l => l.value === value));
      const button = (icon, by, aria) => Object.assign(node('button', { type: 'button', disabled: off || !list[at + by], onclick: () => set(list[at + by].value) }, gameUi.icon(icon)), { ariaLabel: aria });
      return node('div', { className: 'board-level' }, node('small', { className: 'board-level-name', textContent: label }),
        button('chevron-left', -1, `Less ${label}`), node('span', { textContent: shown ?? list[at].label }), button('chevron-right', 1, `More ${label}`));
    }
    function choices(label, list, value, set) {
      return node('div', { className: 't-choice' }, node('small', { className: 'board-level-name', textContent: label }),
        node('div', { className: 't-choice-row' }, ...list.map(item => {
          const b = node('button', { type: 'button', textContent: item.label, onclick: () => set(item.value) });
          b.setAttribute('aria-pressed', String(item.value === value));
          return b;
        })));
    }
    function entryRow(entry, n) {
      const source = sourceOf(entry), size = hooks.teamSize();
      const dnas = source.team.slice(0, size);
      const at = sources.indexOf(source);
      const picker = node('button', { type: 'button', className: 't-source' },
        node('span', { textContent: source.label + (dnas.length && dnas.length < size ? ` + ${size - dnas.length} CPU` : '') }), gameUi.icon('chevron-down'));
      hooks.teamMenu(picker, $('board-menu'), () => sources.map(s => ({
        label: s.label, team: s.team.slice(0, 3).map(u => ({ model: modelOf(u) })),
        note: !s.team.length ? 'CPU' : s.team.length < size ? s.team.length + ' + ' + (size - s.team.length) + ' CPU' : String(s.team.length)
      })), () => at, i => {
        entry.source = sources[i].id; remember(); renderSetup();
      });
      const control = node('button', { type: 'button', className: 't-control', textContent: entry.control === 'human' ? 'You' : 'CPU',
        onclick: () => { entry.control = entry.control === 'human' ? 'cpu' : 'human'; remember(); renderSetup(); } });
      control.ariaLabel = `Played by ${entry.control === 'human' ? 'a person' : 'the CPU'}; change`;
      const row = node('div', { className: 't-entry' },
        dnas.length ? lineup(dnas) : node('span', { className: 't-ubus t-ubus-small t-ubus-random', textContent: '?' }),
        node('div', { className: 't-entry-text' },
          Object.assign(node('button', { type: 'button', className: 't-name', textContent: entry.name, onclick: () => rename(entry) }), { ariaLabel: `Rename ${entry.name}` }),
          picker),
        control,
        Object.assign(node('button', { type: 'button', className: 't-remove', onclick: () => { setup.entries.splice(n, 1); remember(); renderSetup(); } }, gameUi.icon('x')), { ariaLabel: `Remove ${entry.name}` }));
      row.dataset.control = entry.control;
      return row;
    }
    function renderSetup() {
      const box = $('tournament-setup');
      if (!box) return;
      const set = key => value => { setup[key] = value; remember(); renderSetup(); };
      box.replaceChildren(
        node('div', { className: 't-entries' },
          node('div', { className: 'board-title' }, node('strong', { textContent: 'Your teams' }), node('small', { textContent: `${setup.entries.length} of ${setup.size}` })),
          ...setup.entries.map(entryRow),
          setup.entries.length < setup.size ? node('button', { type: 'button', className: 'board-add', onclick: addEntry }, gameUi.icon('plus'), node('span', { textContent: 'Add a team' })) : '',
          node('p', { className: 't-hint', textContent: `CPU teams fill the other ${setup.size - setup.entries.length} places.` })),
        node('div', { className: 't-settings' },
          node('div', { className: 'board-title' }, node('strong', { textContent: 'Tournament' })),
          choices('Teams', T.SIZES.map(n => ({ value: n, label: String(n) })), setup.size, value => { setup.size = value; setup.entries.length = Math.min(setup.entries.length, value); remember(); renderSetup(); }),
          stepper('Team size', TEAM_SIZES.map(n => ({ value: n, label: `${n} a side` })), setup.teamSize,
            value => { setup.teamSize = value; remember(); hooks.teamSizeChanged(value); renderSetup(); },
            hooks.custom() ? { off: true, shown: `${hooks.teamSize()} a side · Custom` } : {}),
          stepper('Brain', hooks.levels(), setup.brain, set('brain')),
          stepper('Brawn', Object.entries(T.BRAWN).map(([value, b]) => ({ value, label: b.label })), setup.brawn, set('brawn')),
          choices('CPU matches', MODES, setup.mode, set('mode'))));
      preview();
    }
    async function openSetup() {
      try { sources = [...await hooks.sources(), { id: 'random', label: 'Random team', team: [] }]; } catch {}
      if (!setup.entries.length) addEntry();
      renderSetup();
    }
    // The setup draws the bracket it will start: generated ubus are rolled once and kept (per Brawn and team
    // size) until the tournament starts, so changing other settings reseeds the same teams rather than new ones.
    let rolls = new Map(), previewSeed = randomSeed();
    function rolled(key, count) {
      const k = `${setup.brawn}|${count}|${key}`;
      if (!rolls.has(k)) rolls.set(k, T.brawnTeam(count, setup.brawn));
      return rolls.get(k);
    }
    function draw(teams = setup.entries, rules = hooks.rules()) {
      if (!rules) return null;
      const size = Rules.rosterLayout(rules).counts[0];
      const entries = teams.map((entry, n) => {
        const source = sourceOf(entry);
        const own = source.team.slice(0, size).map(u => ({ dna: u.dna, super: u.super ?? null, ...(u.edition && { edition: u.edition }) }));
        const fill = own.length < size ? rolled(`entry-${n}`, size - own.length).map(dna => ({ dna, super: null, filled: true })) : [];
        return { name: entry.name, control: entry.control, team: [...own, ...fill] };
      });
      const cpu = Array.from({ length: setup.size - entries.length }, (_, n) => rolled(`cpu-${n}`, size));
      return T.create({ size: setup.size, rules, entries, brain: setup.brain, brawn: setup.brawn, mode: setup.mode, seed: previewSeed, cpu });
    }
    let previewQueued = false;
    function preview() {
      if (previewQueued) return;
      previewQueued = true;
      requestAnimationFrame(() => {
        previewQueued = false;
        if (current) return;
        let t = null;
        try { t = draw(); } catch {}
        renderBracket(t);
      });
    }
    async function start() {
      let t;
      try {
        t = draw();
        if (!t) return;
        await store.add(t);
      } catch (error) {
        await gameUi.confirm({ title: 'Tournament not started', message: error.message, confirmLabel: error.code === 'full' ? 'Open Trophies' : 'OK', cancelLabel: 'Close' })
          .then(open => { if (open && error.code === 'full') void openTrophies(); });
        return;
      }
      // The next tournament gets fresh teams and names.
      rolls = new Map(); previewSeed = randomSeed();
      const taken = [];
      for (const entry of setup.entries) { entry.name = T.teamNames(1, randomSeed(), taken)[0]; taken.push(entry.name); }
      remember();
      await show(t);
    }

    // ---- A tournament on screen: the bracket on the ice and its panel beside the rink. ----
    let current = null, keepWatching = false, fresh = new Set(), finishing = false, watching = null;
    const key = at => `${at.round}-${at.index}`;
    const roundName = (t, r) => {
      const left = t.rounds.length - r;
      return left === 1 ? 'Final' : left === 2 ? 'Semifinals' : left === 3 ? 'Quarterfinals' : `Round of ${2 ** left}`;
    };
    const teamOf = (t, i) => t.teams[i];
    const hadHumans = t => t.teams.some(team => team.control === 'human');
    async function save() { if (current) { current.updated = Date.now(); await store.put(current); } }
    async function show(t) {
      stopReal();
      current = t; keepWatching = !hadHumans(t); fresh = new Set(); watching = null;
      focusKey = '';
      try { localStorage.setItem(ACTIVE_KEY, String(t.id)); } catch {}
      hooks.showBracket(true);
      await advance();
    }
    function leave() {
      stopReal();
      current = null;
      try { localStorage.removeItem(ACTIVE_KEY); } catch {}
      hooks.showBracket(false);
    }
    // Decides what can be decided now: an Instant round's CPU matches at once, a Real round's in the background.
    async function advance({ step = false } = {}) {
      const t = current;
      if (!t) return;
      // With your teams in, each round starts by itself; after that (or with none), one round per tap.
      if (t.champion === null && (T.humansAlive(t).length || step)) {
        if (t.mode === 'instant') {
          const pendingBefore = T.pending(t);
          const before = new Set(pendingBefore.map(key));
          T.quickRound(t);
          for (const at of pendingBefore) {
            if (!T.pending(t).some(p => key(p) === key(at))) {
              hooks.dropMatch?.(t, at);
              fresh.add(key(at));
            }
          }
          if (before.size) await save();
        } else startReal();
      }
      render();
    }

    // Real mode: whole CPU matches in warm worker pairs (web/ububall-cpu-worker.js, shared/ububall-sim.js),
    // with a lead worker and a MessageChannel-linked partner worker planning both sides in parallel every turn.
    const running = new Map(), idleWorkers = [], liveWorkers = new Set();
    let nextJobId = 0, finishingJobs = 0;
    const workerBudget = () => {
      if (Number.isInteger(maxWorkers) && maxWorkers >= 1) return maxWorkers;
      const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      const cores = (typeof navigator === 'object' && navigator?.hardwareConcurrency) || 4;
      if (coarse) return cores >= 4 ? 2 : 1;
      return cores <= 2 ? 1 : Math.min(6, Math.max(2, (cores - 2) & ~1));
    };
    const dropTournamentWorker = w => {
      if (!w) return;
      if (w._drainTimer) { clearTimeout(w._drainTimer); w._drainTimer = 0; }
      liveWorkers.delete(w);
      const idx = idleWorkers.indexOf(w);
      if (idx >= 0) idleWorkers.splice(idx, 1);
      w.onmessage = w.onerror = w.onmessageerror = null;
      w.terminate();
    };
    const releaseIdleWorkers = () => {
      if (running.size || finishingJobs > 0) return;
      if (current && current.mode === 'real' && current.champion === null) return;
      while (idleWorkers.length) dropTournamentWorker(idleWorkers.pop());
    };
    const returnTournamentWorker = w => {
      if (!w || !liveWorkers.has(w)) return;
      if (w._drainTimer) { clearTimeout(w._drainTimer); w._drainTimer = 0; }
      w.onmessage = null;
      w.onerror = w.onmessageerror = () => dropTournamentWorker(w);
      if (!idleWorkers.includes(w)) idleWorkers.push(w);
      if (running.size) pump();
      else releaseIdleWorkers();
    };
    const drainTournamentWorker = (w, jobId) => {
      if (!w || !liveWorkers.has(w)) return;
      if (w._drainTimer) clearTimeout(w._drainTimer);
      w.onmessage = ({ data }) => {
        if (data?.id === jobId && (data.cancelled || data.partnerDone || data.result || data.error)) {
          returnTournamentWorker(w);
        }
      };
      w.onerror = w.onmessageerror = () => dropTournamentWorker(w);
      w._drainTimer = setTimeout(() => dropTournamentWorker(w), 10000);
    };
    const takeTournamentWorker = () => {
      if (idleWorkers.length) return idleWorkers.pop();
      const w = makeWorker();
      liveWorkers.add(w);
      return w;
    };
    const availableWorkerSlots = budget => idleWorkers.length + Math.max(0, budget - liveWorkers.size);
    const softStopJob = job => {
      job.cancelled = true;
      const lead = job.lead, partner = job.partner;
      job.lead = job.partner = null;
      if (lead) {
        try { lead.postMessage({ cancel: job.id }); drainTournamentWorker(lead, job.id); }
        catch { dropTournamentWorker(lead); }
      }
      if (partner) {
        try { partner.postMessage({ cancel: job.id }); drainTournamentWorker(partner, job.id); }
        catch { dropTournamentWorker(partner); }
      }
    };

    function startReal() {
      for (const at of T.pending(current)) if (!at.human) queue(at, 'real');
    }
    function queue(at, how, watch = false) {
      const k = key(at);
      const job = running.get(k) ?? { id: ++nextJobId, at, how, watch, tournament: current.id, lead: null, partner: null, cancelled: false };
      if (watch) { job.watch = true; job.how = 'watched'; }
      running.set(k, job);
      pump();
      return job;
    }
    function pump() {
      if (!current) return;
      const budget = workerBudget(), pairSize = budget >= 2 && typeof makeChannel === 'function' ? 2 : 1;
      const waiting = [...running.values()].filter(j => !j.lead && !j.cancelled).sort((a, b) => Number(b.watch) - Number(a.watch));
      for (const job of waiting) {
        if (availableWorkerSlots(budget) < pairSize) break;
        const lead = takeTournamentWorker();
        const partner = pairSize === 2 ? takeTournamentWorker() : null;
        const channel = partner ? makeChannel() : null;
        job.lead = lead;
        job.partner = partner;
        if (partner && channel) {
          partner.onmessage = ({ data }) => {
            if (data?.id !== job.id || !data.partnerDone) return;
            if (job.partner === partner) job.partner = null;
            returnTournamentWorker(partner);
          };
          partner.onerror = partner.onmessageerror = () => {
            if (job.partner === partner) job.partner = null;
            dropTournamentWorker(partner);
          };
          partner.postMessage({ id: job.id, partnerPort: channel.port2 }, [channel.port2]);
        }
        lead.onmessage = ({ data }) => {
          if (job.cancelled || (data?.id !== undefined && data.id !== job.id)) return;
          // The match as it sims: its replay grows a turn at a time, and a watched match opens on its first.
          if (data.live) job.live = data.live;
          else if (data.turn) { job.live?.turns.push(data.turn); refreshOpenTeamCard(job.at); if (job.watch && !job.shown) openLive(job); }
          else void finished(job, data, true);
        };
        lead.onerror = lead.onmessageerror = () => void finished(job, { error: 'Worker failed' }, false);
        const setupPayload = T.matchSetup(current, job.at);
        if (channel) lead.postMessage({ id: job.id, match: setupPayload, partnerPort: channel.port1 }, [channel.port1]);
        else lead.postMessage({ id: job.id, match: setupPayload });
      }
    }
    // The watched match on the rink (decision 26): it plays as it sims, from the turn it has reached.
    // Results that land meanwhile wait for the bracket.
    function openLive(job) {
      if (!job.live?.turns.length || !current) return;
      job.shown = true;
      watching = key(job.at);
      hooks.watchLive(job.live);
    }
    async function finished(job, data, keepLead = true) {
      if (job.cancelled) return;
      job.cancelled = true;
      running.delete(key(job.at));
      finishingJobs++;
      try {
        const lead = job.lead, partner = job.partner;
        job.lead = job.partner = null;
        if (partner) {
          if (!keepLead) {
            try { partner.postMessage({ cancel: job.id }); } catch {}
          }
          drainTournamentWorker(partner, job.id);
        }
        if (lead) {
          if (keepLead) returnTournamentWorker(lead);
          else dropTournamentWorker(lead);
        }
        // A live view plays on to the end of what was simmed, then returns to the bracket.
        if (job.live) {
          if (data.result && !data.result.capped) job.live.final = { scores: data.result.scores, winner: data.result.winner };
          job.live.done = true;
        }
        const t = current;
        if (!t || t.id !== job.tournament) return;
        hooks.dropMatch?.(t, job.at);
        if (data.error || !data.result || data.result.capped) {
          T.quick(t, job.at);
        } else {
          const replay = await store.addReplay(t.id, data.file);
          T.record(t, job.at, { scores: data.result.scores, winner: data.result.winner, how: job.how, replay });
        }
        fresh.add(key(job.at));
        refreshOpenTeamCard(job.at);
        await save();
        if (!T.pending(t).length || T.pending(t).every(at => at.human)) await advance(); else { pump(); render(); }
      } finally {
        finishingJobs--;
        releaseIdleWorkers();
      }
    }
    function stopReal() {
      for (const job of running.values()) {
        job.cancelled = true;
        job.lead = job.partner = null;
        if (job.live) job.live.done = true;
      }
      running.clear();
      for (const w of [...liveWorkers]) dropTournamentWorker(w);
    }
    async function finishInstantly() {
      if (!current) return;
      finishingJobs++;
      try {
        const left = [...running.values()].filter(job => !job.watch);
        for (const job of left) {
          running.delete(key(job.at));
          softStopJob(job);
        }
        for (const { at } of left) if (!current.rounds[at.round][at.index].result) { hooks.dropMatch?.(current, at); T.quick(current, at); fresh.add(key(at)); }
        await save();
        await advance();
      } finally {
        finishingJobs--;
        releaseIdleWorkers();
      }
    }
    async function simToEnd() {
      stopReal();
      for (const at of T.pending(current)) hooks.dropMatch?.(current, at);
      T.quickToEnd(current);
      await save();
      render();
    }

    // A person's match: played on the rink. The page calls back with the result when it ends.
    function play(at) { hooks.startMatch(current, at, T.matchSetup(current, at)); }
    async function matchEnded(tournamentId, at, { scores, winner }, recording, how = 'played') {
      const t = current?.id === tournamentId ? current : await store.get(tournamentId);
      if (!t || t.rounds[at.round][at.index].result) return;
      const k = key(at), job = current?.id === t.id ? running.get(k) : null;
      if (job) { running.delete(k); softStopJob(job); }
      let replay = null;
      try { if (recording) replay = await store.addReplay(t.id, await R.write(recording)); } catch {}
      T.record(t, at, { scores, winner, how: how === 'watched' ? 'watched' : 'played', replay });
      fresh.add(k);
      if (current?.id === t.id) await save(); else { t.updated = Date.now(); await store.put(t); }
    }
    async function simIt(at) {
      if (!current) return;
      if (watching === key(at)) watching = null;
      // A match left partway through is over once it is simmed instead.
      hooks.dropMatch?.(current, at);
      hooks.showBracket?.(true);
      if (current.mode === 'real') { queue(at, 'real'); render(); return; }
      if (!current.rounds[at.round]?.[at.index]?.result) {
        T.quick(current, at);
        fresh.add(key(at));
        await save();
      }
      await advance();
    }
    // Watched CPU matches run on the regular Match loop (with move reveals, instant goal replays, and summary),
    // either dropping in live at the turn reached so far or starting fresh from Turn 1 ("From start").
    function watch(at, { mode = 'live' } = {}) {
      if (!current || current.rounds[at.round]?.[at.index]?.result) return;
      const k = key(at), job = running.get(k);
      const liveReplay = mode === 'live' && job?.live?.turns?.length ? structuredClone(job.live) : null;
      if (job) {
        running.delete(k);
        softStopJob(job);
      }
      if (mode === 'start') hooks.dropMatch?.(current, at);
      watching = k;
      hooks.startMatch(current, at, T.matchSetup(current, at), { watched: true, fromStart: mode === 'start', liveReplay });
    }

    async function openReplay(id) {
      const saved = await store.replay(id);
      if (saved?.file) try { hooks.watch(await R.read(saved.file), saved.file); } catch (error) { await gameUi.confirm({ title: 'Replay unavailable', message: error.message, confirmLabel: 'OK', cancelLabel: 'Close' }); }
    }

    // Phones have no room on the rink for a bracket: it sits above the panel there instead.
    const phone = matchMedia('(orientation: portrait) or (width < 56rem) or ((pointer: coarse) and (max-height: 600px))');

    // ---- The bracket: two halves that meet in the middle, each team a stack of its ubus. ----
    // A team stands at the furthest slot it reached: a winner moves inward, a loser stays where it lost.
    // The first half of the draw runs down from the top edge, the second up from the bottom; each
    // finalist stands between its half's semifinalists, and the champion takes the middle row.
    const won = (m, side) => m.result && m.result.winner === side;
    function layout(t) {
      const n = t.teams.length, R = t.rounds.length, nodes = [];
      for (let h = 0; h < 2; h++) {
        for (let k = 0; k < R; k++) {
          const per = n >> (k + 1);
          for (let q = 0; q < per; q++) {
            const g = h * per + q, m = t.rounds[k][g >> 1], side = g & 1;
            // Across, in slots of the first round (n / 2 a half): round k's slots sit 2^k apart.
            const x = k === R - 1 ? .5 : (q + .5) * 2 ** (k + 1) / n;
            nodes.push({ k, g, h, q, x, team: m.teams[side], at: { round: k, index: g >> 1 }, side, out: Boolean(m.result) && !won(m, side), on: won(m, side) });
          }
        }
      }
      return { n, R, cols: n / 2, nodes };
    }
    // Sizes the bracket to its box in pixels. Only the first round sits directly above or below the
    // next; later rounds never share a column, so each steps in by a part of a stack, not a whole one.
    const peekOf = count => count > 3 ? .3 : .4;
    function measure(R, s, count) {
      const h = s * (1 + peekOf(count) * (count - 1)) + 6, gap = Math.max(8, s * .5);
      const y = [h / 2, h / 2 + h + gap];
      for (let k = 2; k <= R - 2; k++) y.push(y[k - 1] + h * .62);
      y.length = R - 1;
      const champ = 1.4 * s + 10, middle = Math.max(10, s * .6);
      return { h, y, champ, middle, half: y[R - 2] + h / 2, total: 2 * (y[R - 2] + h / 2 + middle) + champ };
    }
    function fitBracket(box, tree, parts, R, cols) {
      const count = parts.count;
      // On the ice, the outermost stacks stay clear of its round corners.
      const corner = Math.min(box.clientWidth * (box._ice?.rx ?? 0), box.clientHeight * (box._ice?.ry ?? 0));
      const padX = Math.max(6, corner * .3), padY = Math.max(6, corner * .22);
      let W = Math.max(0, box.clientWidth - padX * 2), H = Math.max(0, box.clientHeight - padY * 2);
      let s;
      if (phone.matches) {
        // A phone's ice is too small for a whole bracket: the ubus stay readable and the bracket scrolls on the ice.
        W = Math.max(W, cols * 28);
        s = Math.min(W / cols * .92 - 6, 22);
        H = Math.max(H, measure(R, s, count).total);
      } else {
        let lo = 4, hi = Math.min(48, W / cols * .92 - 6);
        if (measure(R, hi, count).total <= H) lo = hi;
        else for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (measure(R, mid, count).total <= H) lo = mid; else hi = mid; }
        s = lo;
      }
      const m = measure(R, s, count);
      // Spare height spreads the rounds out rather than leaving a gap in the middle.
      const room = H / 2 - m.champ / 2 - m.middle, spread = m.half > m.h ? Math.max(1, (room - m.h) / (m.half - m.h)) : 1;
      const yTop = k => m.h / 2 + (m.y[Math.min(k, R - 2)] - m.h / 2) * spread;
      const at = n => [padX + n.x * W, padY + (n.h ? H - yTop(n.k) : yTop(n.k))];
      tree.style.width = `${W + padX * 2}px`; tree.style.height = `${H + padY * 2}px`;
      tree.style.setProperty('--s', `${s}px`);
      tree.style.setProperty('--peek', peekOf(count));
      const mid = padY + H / 2;
      for (const { n, el, path } of parts) {
        const [x, y] = at(n);
        if (el) { el.style.left = `${x}px`; el.style.top = `${y}px`; }
        if (!path) continue;
        let d;
        if (n.k === R - 1) d = `M${x} ${y}V${mid}`;
        else if (n.k === R - 2) d = `M${x} ${y}H${padX + W / 2}`;
        else {
          const [px, py] = at({ ...n, k: n.k + 1, x: (Math.floor(n.q / 2) + .5) * 2 ** (n.k + 2) / (cols * 2) });
          d = `M${x} ${y}V${(y + py) / 2}H${px}V${py}`;
        }
        path.setAttribute('d', d);
      }
      parts.centre.style.left = `${padX + W / 2}px`; parts.centre.style.top = `${mid}px`;
      parts.svg.setAttribute('viewBox', `0 0 ${W + padX * 2} ${H + padY * 2}`);
    }
    const teamCardPop = () => {
      let pop = document.getElementById('t-team-pop');
      if (!pop) { pop = node('div', { id: 't-team-pop', className: 't-team-pop' }); document.body.append(pop); }
      return pop;
    };
    function refreshOpenTeamCard(at = null) {
      const pop = typeof document === 'object' ? document?.getElementById?.('t-team-pop') : null;
      if (!current || pop?._team == null || !pop.matches?.(':popover-open')) return;
      if (at && !current.rounds[at.round]?.[at.index]?.teams?.includes(pop._team)) return;
      fillTeamCard(current, pop._team);
    }
    function fillTeamCard(t, team) {
      const info = teamOf(t, team), pop = teamCardPop();
      pop._team = t === current ? team : null;
      const games = [];
      for (let r = 0; r < t.rounds.length; r++) {
        const index = t.rounds[r].findIndex(m => m.teams.includes(team));
        if (index < 0) break;
        const m = t.rounds[r][index], side = m.teams.indexOf(team), other = m.teams[1 - side], at = { round: r, index };
        const them = other === null ? 'to be decided' : teamOf(t, other).name;
        const row = node('li', {}, node('small', { textContent: roundName(t, r) }));
        if (m.result) {
          const win = m.result.winner === side, upset = other !== null && win && info.seed > teamOf(t, other).seed;
          row.append(node('span', { textContent: `${win ? 'Beat' : 'Lost to'} ${them} ${m.result.scores[side]}–${m.result.scores[1 - side]}${upset ? ' · Upset' : ''}` }));
          if (m.result.replay != null) row.append(Object.assign(node('button', { type: 'button', className: 't-pop-play', onclick: () => { pop.hidePopover(); void openReplay(m.result.replay); } }, gameUi.icon('player-play')), { ariaLabel: 'Watch the replay' }));
          row.dataset.outcome = win ? 'win' : 'lose';
        } else {
          row.append(node('span', { textContent: `vs ${them}` }));
          const human = other !== null && (info.control === 'human' || teamOf(t, other).control === 'human');
          // Setup's preview has nothing to watch or play yet.
          const live = t === current, job = live ? running.get(key(at)) : null;
          if (live && other !== null && !human && T.currentRound(t) === r) {
            const liveTurn = job?.live?.turns?.length ? job.live.turns.length + 1 : 0;
            const pausedTurn = hooks.pausedMatchTurn?.(t, at) || 0;
            const atTurn = Math.max(liveTurn, pausedTurn);
            if (atTurn >= 2) {
              row.dataset.inProgress = '';
              row.append(
                node('em', { textContent: `${job ? 'Simming · ' : ''}Turn ${atTurn}` }),
                node('div', { className: 't-pop-actions' },
                  node('button', { type: 'button', className: 't-pop-watch', textContent: 'Watch live', onclick: () => { pop.hidePopover(); watch(at, { mode: 'live' }); } }),
                  node('button', { type: 'button', className: 't-pop-watch t-pop-watch-alt', textContent: 'From start', onclick: () => { pop.hidePopover(); watch(at, { mode: 'start' }); } })));
            } else {
              row.append(node('span', { className: 't-pop-inline' },
                ...(job ? [node('em', { textContent: 'Simming' })] : []),
                node('button', { type: 'button', className: 't-pop-watch', textContent: 'Watch', onclick: () => { pop.hidePopover(); watch(at, { mode: 'live' }); } })));
            }
          } else if (live && other !== null && human) row.append(node('em', { textContent: 'Up next' }));
        }
        games.push(row);
      }
      const place = T.placement(t, team);
      pop.dataset.control = info.control;
      pop.replaceChildren(
        node('div', { className: 't-pop-head' }, lineup(info.team, 'medium'),
          node('div', {}, node('strong', { textContent: info.name }), node('small', { textContent: `Seed ${info.seed} · ${info.control === 'human' ? 'Yours' : 'CPU'}${place ? ` · ${place}` : ''}` }))),
        node('ul', {}, ...games));
    }
    let focusKey = '', sizer = null;
    function renderBracket(t = current, { busy = null, miniature = false } = {}) {
      const box = $('tournament-bracket');
      sizer?.disconnect(); sizer = null;
      box.toggleAttribute('data-preview', t !== null && t !== current);
      if (!t) { box.replaceChildren(); return; }
      // On the rink, the bracket covers exactly the ice, round corners and all.
      {
        const ice = hooks.ice(); box._ice = ice;
        box.style.setProperty('--ice-left', ice.left); box.style.setProperty('--ice-top', ice.top);
        box.style.setProperty('--ice-width', ice.width); box.style.setProperty('--ice-height', ice.height);
        box.style.setProperty('--ice-rx', `${ice.rx * 100}%`); box.style.setProperty('--ice-ry', `${ice.ry * 100}%`);
      }
      const { R, cols, nodes } = layout(t);
      const tree = node('div', { className: 't-tree' });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 't-lines');
      tree.append(svg);
      const parts = [];
      const next = T.pending(t).find(at => at.human);
      let focus = null;
      for (const n of nodes) {
        // The line from this slot to the next one in, lit once this slot's team has won it.
        const path = document.createElementNS(svg.namespaceURI, 'path');
        if (n.on) path.dataset.state = teamOf(t, n.team).control === 'human' ? 'mine' : 'on';
        svg.append(path);
        // An open slot waits as a dot; a slot its team has moved on from keeps a lit dot where its line starts.
        if (n.team === null || n.on) {
          const dot = node('span', { className: 't-open' });
          if (n.on) dot.dataset.state = teamOf(t, n.team).control === 'human' ? 'mine' : 'on';
          tree.append(dot);
          parts.push({ n, el: dot, path });
          continue;
        }
        const info = teamOf(t, n.team), m = t.rounds[n.k][n.at.index];
        const button = node('button', { type: 'button', className: 't-node' },
          ...info.team.map(u => miniature ? hooks.miniature(modelOf(u)) : hooks.sprite(modelOf(u), 48)),
          node('span', { className: 't-node-name', textContent: info.name }));
        button.ariaLabel = `${info.name}, seed ${info.seed}`;
        button.dataset.control = info.control;
        button.dataset.half = String(n.h);
        button.dataset.edge = n.x < .18 ? 'start' : n.x > .82 ? 'end' : '';
        if (n.out) button.dataset.out = '';
        if ((busy ? busy.has(key(n.at)) : running.has(key(n.at))) && !m.result) button.dataset.busy = '';
        if (next && key(next) === key(n.at)) { button.dataset.next = ''; focus ??= button; }
        if (n.k > 0 && fresh.has(key({ round: n.k - 1, index: n.g >> 1 })) || m.result && fresh.has(key(n.at))) button.classList.add('t-fresh');
        gameUi.dropdown(button, teamCardPop(), { prepare: () => fillTeamCard(t, n.team) });
        tree.append(button);
        parts.push({ n, el: button, path });
      }
      // The middle row: the trophy, then the champion's ubus and name once the final is played.
      const centre = node('div', { className: 't-centre' });
      if (t.champion !== null) {
        const info = teamOf(t, t.champion);
        const champ = node('button', { type: 'button', className: 't-champ' }, gameUi.icon('trophy'), lineup(info.team, 'medium'), node('strong', { textContent: info.name }));
        champ.dataset.control = info.control;
        if (fresh.size) champ.classList.add('t-fresh');
        gameUi.dropdown(champ, teamCardPop(), { prepare: () => fillTeamCard(t, t.champion) });
        centre.append(champ);
      } else centre.append(node('span', { className: 't-trophy-slot' }, gameUi.icon('trophy')));
      tree.append(centre);
      parts.centre = centre; parts.svg = svg; parts.count = t.teams[0].team.length;
      box.replaceChildren(tree);
      const fit = () => fitBracket(box, tree, parts, R, cols);
      fit();
      let size = `${box.clientWidth}x${box.clientHeight}`;
      sizer = new ResizeObserver(() => { const now = `${box.clientWidth}x${box.clientHeight}`; if (now !== size) { size = now; fit(); } });
      sizer.observe(box);
      // Where the bracket is wider than the screen (a phone), it opens on your next match.
      const want = focus ? key(next) : '';
      if (want !== focusKey) {
        focusKey = want;
        if (focus) requestAnimationFrame(() => { box.scrollLeft = focus.offsetLeft - box.clientWidth / 2; box.scrollTop = focus.offsetTop - box.clientHeight / 2; });
      }
    }
    phone.addEventListener('change', () => {
      focusKey = '';
      if (current) render();
      else if (peeked) void peek();
      else if ($('tournament-bracket').hasAttribute('data-preview')) preview();
    });
    function teamCard(t, team, size = 'medium') {
      const info = teamOf(t, team);
      return node('div', { className: 't-card-team' }, lineup(info.team, size), node('strong', { textContent: info.name }), node('small', { textContent: `Seed ${info.seed}` }));
    }
    function renderPanel() {
      const t = current, box = $('tournament-panel');
      if (!t) { box.replaceChildren(); return; }
      const r = T.currentRound(t), pending = T.pending(t), next = pending.find(at => at.human);
      const busy = [...running.values()].filter(job => !job.watch).length;
      const mine = t.teams.map((team, i) => team.control === 'human' ? i : -1).filter(i => i >= 0);
      const parts = [node('header', { className: 't-panel-head' },
        node('h2', { textContent: t.champion !== null ? 'Champion' : roundName(t, r) }),
        node('small', { textContent: `${t.size} teams · ${hooks.levels().find(l => l.value === t.brain)?.label ?? t.brain} · ${T.BRAWN[t.brawn].label} · ${t.mode === 'real' ? 'Real' : 'Instant'}` }))];
      const actions = (...buttons) => node('div', { className: 't-actions' }, ...buttons);
      const button = (label, onclick, primary = false) => node('button', { type: 'button', className: primary ? 'primary' : '', textContent: label, onclick });
      if (t.champion !== null) {
        parts.push(node('div', { className: 't-card t-champion' }, teamCard(t, t.champion, 'large'), node('p', { textContent: `${teamOf(t, t.champion).name} win the tournament!` })));
        if (mine.length) parts.push(node('ul', { className: 't-places' }, ...mine.map(i => node('li', {}, node('strong', { textContent: teamOf(t, i).name }), ` · ${T.placement(t, i)}`))));
        parts.push(actions(button('New tournament', () => { leave(); hooks.openSetup(); }, true), button('Trophies', openTrophies), button('Home', leave)));
      } else if (next) {
        const m = t.rounds[next.round][next.index], humans = m.teams.filter(team => teamOf(t, team).control === 'human');
        parts.push(node('div', { className: 't-card' }, node('small', { textContent: 'Up next' }),
          node('div', { className: 't-versus' }, teamCard(t, m.teams[0]), node('span', { className: 't-vs', textContent: 'vs' }), teamCard(t, m.teams[1])),
          node('p', { className: 't-pass', textContent: humans.length > 1 ? `Both teams are played here: pass the device between ${teamOf(t, humans[0]).name} and ${teamOf(t, humans[1]).name}.` : `Pass to ${teamOf(t, humans[0]).name}.` }),
          actions(button('Play', () => play(next), true), button('Sim it', () => simIt(next)))));
      } else if (!T.humansAlive(t).length && hadHumans(t) && !keepWatching) {
        parts.push(node('div', { className: 't-card' }, node('p', { textContent: 'Your teams are out.' }),
          node('ul', { className: 't-places' }, ...mine.map(i => node('li', {}, node('strong', { textContent: teamOf(t, i).name }), ` · ${T.placement(t, i)}`))),
          actions(button('Sim to the end', simToEnd, true), button('Keep watching', () => { keepWatching = true; void advance({ step: true }); }))));
      } else if (busy) {
        parts.push(node('div', { className: 't-card' }, node('p', { textContent: `Simming ${busy} match${busy > 1 ? 'es' : ''} on the real engine…` }), actions(button('Finish instantly', finishInstantly))));
      } else if (pending.length) {
        parts.push(node('div', { className: 't-card' }, node('p', { textContent: 'The next round is ready.' }), actions(button('Play the round', () => advance({ step: true }), true), button('Sim to the end', simToEnd))));
      }
      if (t.champion === null) parts.push(actions(button('Trophies', openTrophies), button('Leave', leave)));
      box.replaceChildren(...parts);
    }
    // While a match is watched live the bracket waits, so its new results land when it is back.
    function render() { if (watching) return; renderBracket(); renderPanel(); setTimeout(() => { fresh.clear(); }, 2000); }

    // ---- Trophies: every tournament on this device. ----
    async function openTrophies() {
      const dialog = $('trophies-dialog'), list = $('trophies-list');
      const all = await store.all().catch(() => []);
      list.replaceChildren(...(all.length ? all.map(t => {
        const mine = t.teams.map((team, i) => team.control === 'human' ? i : -1).filter(i => i >= 0);
        const champ = t.champion !== null ? t.teams[t.champion] : null;
        const status = champ ? `${new Date(t.finished).toLocaleDateString()} · ${t.size} teams` : `In progress · ${roundName(t, T.currentRound(t))} · ${t.size} teams`;
        const row = node('div', { className: 't-trophy' },
          champ ? lineup(champ.team, 'medium') : node('span', { className: 't-ubus t-ubus-medium t-ubus-random', textContent: '…' }),
          node('div', { className: 't-trophy-text' },
            node('strong', { textContent: champ ? `${champ.name} won` : 'Tournament in progress' }),
            node('small', { textContent: status }),
            ...mine.map(i => node('small', { textContent: `${t.teams[i].name}: ${T.placement(t, i) ?? 'still in'}` }))),
          node('div', { className: 't-actions' },
            node('button', { type: 'button', className: 'primary', textContent: 'Open', onclick: () => { dialog.close(); void show(t); } }),
            Object.assign(node('button', { type: 'button', className: 't-remove', onclick: async () => {
              if (!await gameUi.confirm({ title: 'Delete this tournament?', message: 'It and its replays are removed from this device for good.', confirmLabel: 'Delete', cancelLabel: 'Keep', danger: true })) return;
              await store.remove(t.id);
              if (current?.id === t.id) leave();
              void openTrophies();
            } }, gameUi.icon('trash')), { ariaLabel: 'Delete this tournament' })));
        row.dataset.finished = String(Boolean(champ));
        return row;
      }) : [node('p', { className: 't-hint', textContent: 'Finished tournaments land here. Start one from New match.' })]));
      if (!dialog.open) dialog.showModal();
    }

    // Quick play resumes the tournament on screen last, while it's still going.
    async function resume() {
      const id = Number(localStorage.getItem(ACTIVE_KEY));
      if (!id) return false;
      const t = await store.get(id).catch(() => null);
      if (!t || t.champion !== null) { try { localStorage.removeItem(ACTIVE_KEY); } catch {} return false; }
      await show(t);
      return true;
    }

    // The lobby's look at Tournament, drawn on the ice without opening it: the tournament still going, or the
    // one the setup would start. Returns the one going, with its round, or null.
    let peeked = false;
    async function peek() {
      if (current) return null;
      peeked = true;
      const id = Number(localStorage.getItem(ACTIVE_KEY));
      const t = id ? await store.get(id).catch(() => null) : null;
      if (!peeked || current) return null;
      if (t && t.champion === null) { renderBracket(t, { miniature: true }); return { round: roundName(t, T.currentRound(t)) }; }
      // Hover uses the teams already on this device. Only opening setup loads saved teams
      // from the account, creates entries and renders the editable controls.
      const local = await hooks.sources({ cached: true }).catch(() => []);
      if (!peeked || current) return null;
      sources = [...local, { id: 'random', label: 'Random team', team: [] }];
      const entries = setup.entries.length ? setup.entries : [{ name: 'Your team', source: sources[0].id, control: 'human' }];
      // The match board may still hold unequal sides. Size both halves for this bracket.
      const rules = Rules.sized('standard', { left: setup.teamSize, right: setup.teamSize });
      renderBracket(draw(entries, rules), { miniature: true });
      return null;
    }
    function unpeek() {
      if (!peeked) return;
      peeked = false;
      if (!current) renderBracket(null);
    }

    // Back to the bracket after a match, with background sims still running.
    async function back() {
      const wasWatching = watching;
      watching = null;
      for (const job of running.values()) if (job.shown) job.watch = false;
      if (!current) return resume();
      // A Real-mode CPU match left partway through resumes simming in the background (Finish instantly includes it).
      if (wasWatching && current.mode === 'real') {
        const [r, i] = wasWatching.split('-').map(Number);
        const m = current.rounds[r]?.[i];
        if (m && !m.result && !m.teams.some(team => teamOf(current, team).control === 'human')) {
          queue({ round: r, index: i }, 'watched');
        }
      }
      hooks.showBracket(true);
      await advance();
      return true;
    }

    return {
      openSetup, renderSetup, preview, start, simIt,
      teamSize: () => setup.teamSize,
      // The effects catalog (web/effects.js) draws a bracket of its own: resh results land, usy matches pulse.
      drawBracket(t, { fresh: landed = [], busy = [] } = {}) { fresh = new Set(landed); renderBracket(t, { busy: new Set(busy) }); setTimeout(() => { fresh.clear(); }, 2000); }, show, leave, resume, back, openTrophies, matchEnded, peek, unpeek,
      active: () => current,
      refresh: () => (current ? advance() : null)
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { create }; else root.ububallTournamentUi = { create };
})(globalThis);
