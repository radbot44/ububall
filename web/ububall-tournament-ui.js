'use strict';
// Local tournaments' screens (docs/tournaments.md): the Tournament side of the setup board, the bracket on the ice
// with its panels cut around it, background Real sims, and Trophies. The bracket itself is
// shared/ububall-tournament.js; records and replays live in web/ububall-tournament-store.js.
(function(root) {
  const SETUP_KEY = 'ububall-tournament-setup', ACTIVE_KEY = 'ububall-tournament-active';
  const MODES = [{ value: 'instant', label: 'Quick results', note: 'No replays' }, { value: 'real', label: 'Full matches', note: 'Watch any of them' }];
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
    const drafts = new WeakMap();
    const teamSource = entry => drafts.has(entry) ? { label: 'Edited lineup', team: drafts.get(entry) } : sourceOf(entry);
    function entrants(entry, n, size) {
      const own = teamSource(entry).team.slice(0, size);
      const fill = own.length < size ? rolled(`entry-${n}`, size - own.length).map(dna => ({ dna, super: null, filled: true })) : [];
      return [...own, ...fill];
    }
    function addEntry() {
      const taken = setup.entries.map(e => e.name);
      setup.entries.push({ name: T.teamNames(1, randomSeed(), taken)[0], source: sources.find(s => s.id !== 'random' && !setup.entries.some(e => e.source === s.id))?.id ?? 'random', control: 'human' });
      remember(); renderSetup();
      $('tournament-teams').querySelector('.t-entry:last-of-type')?.scrollIntoView({ block: 'nearest' });
    }
    async function rename(entry) {
      const taken = () => setup.entries.filter(e => e !== entry).map(e => e.name);
      const name = await gameUi.ask({ title: 'Team name', input: { value: entry.name, maxLength: 40, label: 'Team name', random: () => T.teamNames(1, randomSeed(), taken())[0] } });
      if (name?.trim()) { entry.name = name.trim(); remember(); renderSetup(); }
    }
    // The setup board's side panels (docs/rink-stage.md, decision 13): the field on the left, your teams on the right.
    const change = (key, value) => { setup[key] = value; remember(); renderSetup(); };
    function fieldPanel(box) {
      const { panelKey, brief, block, lowest, cpuGauges, dropdown, heading, item } = hooks.board, at = T.SIZES.indexOf(setup.size);
      const step = (icon, label, by) => {
        const b = node('button', { type: 'button', className: 'cut-key plain', disabled: !T.SIZES[at + by], ariaLabel: label, onclick: () => {
          setup.entries.length = Math.min(setup.entries.length, T.SIZES[at + by]);
          change('size', T.SIZES[at + by]);
        } }, gameUi.icon(icon));
        b.dataset.key = 'size-' + icon;
        return b;
      };
      const mode = MODES.find(m => m.value === setup.mode), results = panelKey('mode', null, brief(mode.label, mode.label.split(' ')[0]));
      results.append(gameUi.icon('chevron-down'));
      results.ariaLabel = 'CPU matches · ' + mode.label;
      const gauges = cpuGauges(box, 'CPU teams', { list: hooks.levels(), value: () => setup.brain, set: value => change('brain', value) }, { list: hooks.brawns(), value: () => setup.brawn, set: value => change('brawn', value) });
      return [node('div', { className: 'wing-field spread' }, block(String(setup.size)), node('div', { className: 'wing-steps' }, step('minus', 'Fewer teams', -1), node('small', { className: 'block sub', textContent: 'teams' }), step('plus', 'More teams', 1))),
        ...lowest(...gauges, dropdown(results, () => [heading('CPU matches'), ...MODES.map(m => {
          const b = item(m.label, () => change('mode', m.value), m.value === setup.mode);
          b.append(node('small', { textContent: m.note }));
          return b;
        })]))];
    }
    // One of your teams: its ubus, name and place in the draw. Everything about it is in its menu.
    function entryRow(entry, n) {
      const { dropdown, heading, item, menu } = hooks.board, size = hooks.teamSize(), source = teamSource(entry), human = entry.control === 'human', team = entrants(entry, n, size);
      const row = node('button', { type: 'button', className: 't-entry', ariaLabel: `${entry.name} · ${human ? 'You' : 'CPU'}` }, lineup(team, 'medium'),
        node('span', { className: 't-entry-text' }, node('strong', { textContent: entry.name }), node('small', {}, human ? 'You' : 'CPU', node('span', { className: 't-seed' }))), gameUi.icon('chevron-down'));
      row.dataset.key = 'entry-' + n;
      row.addEventListener?.('click', () => locateEntry?.(n));
      const set = act => () => { act(); remember(); renderSetup(); };
      return dropdown(row, () => [heading(entry.name),
        item('Edit lineup', () => hooks.editEntrant(team, entry.name, edited => { drafts.set(entry, edited); renderSetup(); })),
        item('Rename', () => rename(entry)),
        item(human ? 'Let the CPU play it' : 'Play it yourself', set(() => { entry.control = human ? 'cpu' : 'human'; })),
        ...(setup.entries.length > 1 ? [item('Remove', set(() => setup.entries.splice(n, 1)))] : []),
        heading('Play with'), ...hooks.teamRows(menu, sources.map(s => ({
          label: s.label, team: s.team.slice(0, 3).map(u => ({ model: modelOf(u) })),
          note: !s.team.length ? 'CPU' : s.team.length < size ? s.team.length + ' + ' + (size - s.team.length) + ' CPU' : String(s.team.length)
        })), sources.indexOf(source), i => set(() => { drafts.delete(entry); entry.source = sources[i].id; })())]);
    }
    function teamsPanel() {
      const { panelKey, brief, block, lowest, dropdown, heading } = hooks.board, rows = () => setup.entries.map(entryRow), several = setup.entries.length > 1;
      const small = panelKey('teams', null, several ? setup.entries.length + ' teams' : setup.entries[0]?.name ?? 'Teams', null, 'compact');
      if (!several) small.addEventListener?.('click', () => locateEntry?.(0));
      small.append(gameUi.icon('chevron-down'));
      const list = several ? [node('div', { className: 't-rows fit' }, ...rows())] : rows();
      const trophies = (label, look) => Object.assign(panelKey('trophies', 'trophy', label, () => openTrophies(), 't-trophies ' + look), { ariaLabel: 'Trophies' }), add = look => panelKey('add', null, brief('Add a team', 'Add'), addEntry, look);
      // With the least room, the trophies are a key beside the other one.
      const low = setup.entries.length === setup.size ? [trophies('Trophies', '')] : [add('extra'), trophies('Trophies', 'extra'), node('div', { className: 't-row least' }, add(''), trophies('', 'plain'))];
      return [node('div', { className: 'wing-who' }, block(several ? 'Your teams' : 'Your team')), node('div', { className: 't-entries fades grow roomy' }, ...list), dropdown(small, () => [heading('Your teams'), ...rows()]), ...lowest(...low)];
    }
    function renderSetup() {
      const field = $('tournament-field').querySelector('.words'), teams = $('tournament-teams').querySelector('.words'), top = teams.querySelector('.t-entries')?.scrollTop || 0;
      hooks.board.fill(field, fieldPanel(field));
      hooks.board.fill(teams, teamsPanel());
      teams.querySelector('.t-entries').scrollTop = top;
      preview();
    }
    function setTeamSize(n) {
      if (!TEAM_SIZES.includes(n)) return;
      setup.teamSize = n;
      hooks.teamSizeChanged(n);
      remember(); renderSetup();
    }
    async function openSetup() {
      zoom = 1;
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
        const team = entrants(entry, n, size).map(({ dna, super: power, edition, filled }) =>
          ({ dna, super: power ?? null, ...(edition && { edition }), ...(filled && { filled }) }));
        return { name: entry.name, control: entry.control, team };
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
        if (t) {
          $('tournament-teams').querySelectorAll('.t-entry').forEach((el, i) => { el.querySelector('.t-seed').textContent = ' · Seed ' + t.teams[i].seed; });
        }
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
    let current = null, keepWatching = false, fresh = new Set(), watching = null;
    let crowned = false, lastCue = '';
    let picked = null, following = null, zoom = 1, resultNote = '', noteTimer, freshTimer;
    const game = (t, at) => t.rounds[at.round][at.index];
    const mine = t => t.teams.flatMap((info, i) => info.control === 'human' ? [i] : []);
    function historyOf(t, team) {
      return t.rounds.flatMap((matches, round) => {
        const index = matches.findIndex(m => m.result && m.teams.includes(team));
        if (index < 0) return [];
        const { teams, result } = matches[index], side = teams.indexOf(team);
        return [{ round, index, opponent: teams[1 - side], win: side === result.winner, goals: result.scores[side], against: result.scores[1 - side], replay: result.replay }];
      });
    }
    const address = (round, index) => ({ round, index });
    function select(at, find = false) {
      fresh.clear(); resultNote = '';
      picked = at;
      if (find) focusKey = '';
      render();
    }
    function target(t) {
      const pending = T.pending(t);
      return pending.find(at => at.human && !running.has(key(at))) ?? pending.find(at => game(t, at).teams.includes(following)) ?? pending[0];
    }
    function highlight(t, at) {
      const m = game(t, at);
      if (!m.result) return;
      const winner = t.teams[m.teams[m.result.winner]], loser = t.teams[m.teams[1 - m.result.winner]];
      if (winner.seed > loser.seed || m.teams.some(i => t.teams[i].control === 'human')) {
        resultNote = winner.seed > loser.seed ? `Upset · Seed ${winner.seed} knocked out seed ${loser.seed}` : `${winner.name} advance · ${m.result.scores.join('–')}`;
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => { resultNote = ''; if (current === t) drawNote(t); }, 3400);
      }
    }
    const key = at => `${at.round}-${at.index}`;
    const roundName = (t, r) => {
      const left = t.rounds.length - r;
      return left === 1 ? 'Final' : left === 2 ? 'Semifinals' : left === 3 ? 'Quarterfinals' : `Round of ${2 ** left}`;
    };
    const teamOf = (t, i) => t.teams[i];
    const hadHumans = t => t.teams.some(team => team.control === 'human');
    async function save() { if (current) { current.updated = Date.now(); await store.put(current); } }
    async function show(t) {
      clearTimeout(freshTimer); clearTimeout(noteTimer);
      stopReal();
      crowned = t.champion !== null;
      lastCue = '';
      hooks.stopCup?.();
      current = t; keepWatching = !hadHumans(t); fresh = new Set(); watching = null;
      focusKey = ''; picked = following = null; zoom = 1; resultNote = '';
      try { localStorage.setItem(ACTIVE_KEY, String(t.id)); } catch {}
      hooks.showBracket(current);
      await advance();
    }
    function leave() {
      hooks.stopCup?.();
      stopReal();
      current = null; following = picked = null;
      sizer?.disconnect();
      try { localStorage.removeItem(ACTIVE_KEY); } catch {}
      hooks.showBracket(null);
    }
    // Decides what can be decided now: an Instant round's CPU matches at once, a Real round's in the background.
    async function advance({ step = false } = {}) {
      const t = current;
      if (!t) return;
      // Reserve the followed team's game for the regular match loop, including in Instant mode.
      if (following !== null && T.placement(t, following)) following = null;
      const tracked = following === null ? null : T.pending(t).find(at => game(t, at).teams.includes(following));
      const follow = tracked && !tracked.human && !watching;
      if (follow && hooks.atBracket?.()) {
        picked = tracked;
        watch(tracked);
      }
      // With your teams in, each round starts by itself; after that (or with none), one round per tap.
      if (t.champion === null && (T.humansAlive(t).length || step || following !== null)) {
        if (t.mode === 'instant') {
          const pendingBefore = T.pending(t);
          let changed = false;
          for (const at of pendingBefore) {
            if (at.human || key(at) === watching || tracked && key(at) === key(tracked)) continue;
            T.quick(t, at);
            hooks.dropMatch?.(t, at);
            changed = true;
            fresh.add(key(at));
          }
          if (changed) await save();
        } else startReal();
      }
      if (t.champion !== null) releaseIdleWorkers();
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
      // A final result can arrive before the partner's last acknowledgement.
      // No job owns a worker now, so release draining partners as well.
      for (const w of liveWorkers) dropTournamentWorker(w);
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
      for (const at of T.pending(current)) if (!at.human && key(at) !== watching && !game(current, at).teams.includes(following)) queue(at, 'real');
    }
    function queue(at, how) {
      const k = key(at);
      const job = running.get(k) ?? { id: ++nextJobId, at, how, tournament: current.id, lead: null, partner: null, cancelled: false };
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
          // The match as it sims: its replay grows a turn at a time.
          if (data.live) job.live = data.live;
          else if (data.turn) { job.live?.turns.push(data.turn); refreshOpenTeamCard(job.at); updateLive(job); }
          else void finished(job, data, true);
        };
        lead.onerror = lead.onmessageerror = () => void finished(job, { error: 'Worker failed' }, false);
        const setupPayload = T.matchSetup(current, job.at);
        if (channel) lead.postMessage({ id: job.id, match: setupPayload, partnerPort: channel.port1 }, [channel.port1]);
        else lead.postMessage({ id: job.id, match: setupPayload });
      }
    }
    async function finished(job, data, keepLead = true) {
      if (job.cancelled) return;
      job.cancelled = true;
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
        const t = current;
        if (!t || t.id !== job.tournament) return;
        hooks.dropMatch?.(t, job.at);
        if (data.error || !data.result || data.result.capped) {
          T.quick(t, job.at);
        } else {
          const replay = await store.addReplay(t.id, data.file).catch(() => null);
          if (current !== t || running.get(key(job.at)) !== job || game(t, job.at).result) return;
          T.record(t, job.at, { scores: data.result.scores, winner: data.result.winner, how: job.how, replay });
        }
        running.delete(key(job.at));
        fresh.add(key(job.at));
        if (!watching && !picked) highlight(t, job.at);
        refreshOpenTeamCard(job.at);
        await save();
        if (current !== t) return;
        if (T.currentRound(t) !== job.at.round || T.pending(t).every(at => at.human)) await advance();
        else { pump(); render(); }
      } finally {
        finishingJobs--;
        releaseIdleWorkers();
      }
    }
    function stopReal() {
      for (const job of running.values()) {
        job.cancelled = true;
        job.lead = job.partner = null;
      }
      running.clear();
      for (const w of [...liveWorkers]) dropTournamentWorker(w);
    }
    async function finishInstantly() {
      const t = current, jobs = [...running.values()];
      if (!t || !jobs.length) return;
      const ok = await gameUi.confirm({
        title: 'Finish instantly?',
        message: `Replace the scores in ${matchCount(jobs.length)} with instant results? Any game that finishes while you decide keeps its result.`,
        confirmLabel: 'Finish instantly', cancelLabel: 'Cancel', danger: true
      });
      if (!ok || current !== t || watching || !hooks.atBracket()) return;
      // Real-mode workers can finish or even start another round while the dialog is open.
      const left = jobs.filter(job => running.get(key(job.at)) === job);
      if (!left.length) return;
      finishingJobs++;
      try {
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
    function replacementWarning(t) {
      const at = T.pending(t).find(at => hooks.pausedMatchTurn?.(t, at));
      if (!at) return '';
      const { scores } = liveInfo(t, at);
      return `This replaces the game in progress${scores ? ' (' + scores.join('–') + ')' : ''}. `;
    }
    const matchCount = n => n === 1 ? '1 match' : n + ' matches';
    async function playRound(t) {
      const warning = replacementWarning(t);
      if (warning) {
        const ok = await gameUi.confirm({
          title: 'Play the round?', message: warning + `Simulate ${matchCount(T.pending(t).length)} to finish this round?`,
          confirmLabel: 'Play the round', cancelLabel: 'Cancel', danger: true
        });
        if (!ok || current !== t || watching || !hooks.atBracket()) return;
      }
      picked = null;
      keepWatching = true;
      return advance({ step: true });
    }
    // An explicit spectator shortcut. Keep the final undecided on disk so leaving the
    // rink or reloading never converts it into an Instant result.
    async function watchFinal(t) {
      if (current !== t || watching || t.mode !== 'instant' || t.champion !== null || T.humansAlive(t).length) return;
      const final = address(t.rounds.length - 1, 0);
      const left = T.alive(t).length - 2;
      if (left) {
        const warning = replacementWarning(t);
        const ok = await gameUi.confirm({
          title: 'Skip to the final?',
          message: warning + `Simulate ${matchCount(left)} instantly, then watch the final live. These results will count.`,
          danger: !!warning,
          confirmLabel: 'Watch the final', cancelLabel: 'Cancel'
        });
        if (!ok || current !== t || watching || !hooks.atBracket()) return;
        const draw = T.quickToEnd(structuredClone(t), { stopBeforeFinal: true });
        const panel = $('tournament-panel');
        panel.inert = true;
        try {
          await store.put(draw);
        } catch (error) {
          await gameUi.confirm({ title: 'Could not save the draw', message: error.message, confirmLabel: 'OK' });
          return;
        } finally { panel.inert = false; }
        if (current !== t) return;
        for (const at of T.pending(t)) hooks.dropMatch?.(t, at);
        current = draw;
      }
      following = picked = null;
      keepWatching = true;
      fresh.clear();
      resultNote = '';
      if (hooks.atBracket() && !watching) watch(final);
    }
    async function simToEnd() {
      const t = current, left = T.alive(t).length - 1;
      const ok = await gameUi.confirm({
        title: 'Sim to the end?',
        message: replacementWarning(t) + `Simulate ${matchCount(left)} instantly to decide the champion. You can’t undo this.`,
        confirmLabel: 'Sim to the end', cancelLabel: 'Cancel', danger: true
      });
      if (!ok || current !== t || watching || !hooks.atBracket() || T.alive(t).length !== left + 1) return;
      following = null;
      stopReal();
      for (const at of T.pending(current)) hooks.dropMatch?.(current, at);
      T.quickToEnd(current);
      await save();
      render();
    }

    // A person's match: played on the rink. The page calls back with the result when it ends.
    function play(at) {
      if (current && !game(current, at).result && !running.has(key(at))) hooks.startMatch(current, at, T.matchSetup(current, at));
    }
    async function matchEnded(tournamentId, at, { scores, winner }, recording, how = 'played') {
      const t = current?.id === tournamentId ? current : await store.get(tournamentId);
      if (!t || t.rounds[at.round][at.index].result) return;
      const k = key(at), job = current?.id === t.id ? running.get(k) : null;
      if (job) { running.delete(k); softStopJob(job); }
      let replay = null;
      try { if (recording) replay = await store.addReplay(t.id, await R.write(recording)); } catch {}
      T.record(t, at, { scores, winner, how: how === 'watched' ? 'watched' : 'played', replay });
      if (t === current) { picked = null; fresh.add(k); }
      if (current?.id === t.id) await save(); else { t.updated = Date.now(); await store.put(t); }
    }
    async function confirmSimIt(at) {
      const t = current;
      if (!t || game(t, at).result) return false;
      const warning = hooks.pausedMatchTurn?.(t, at) ? replacementWarning(t) : '';
      const ok = await gameUi.confirm({
        title: 'Simulate this match?', message: warning + 'The result will count towards the tournament.',
        confirmLabel: 'Sim it', cancelLabel: 'Cancel', danger: !!warning
      });
      return ok && t === current && !game(t, at).result;
    }
    async function simIt(at) {
      if (!current) return;
      if (watching === key(at)) watching = null;
      picked = null;
      // A match left partway through is over once it is simmed instead.
      hooks.dropMatch?.(current, at);
      hooks.showBracket(current);
      if (current.mode === 'real') { queue(at, 'real'); render(); return; }
      if (!current.rounds[at.round]?.[at.index]?.result) {
        T.quick(current, at);
        highlight(current, at);
        fresh.add(key(at));
        await save();
      }
      await advance();
    }
    // Watched CPU matches run on the regular Match loop (with move reveals, instant goal replays, and summary),
    // either dropping in live at the turn reached so far or starting fresh from Turn 1 ("From start").
    function watch(at, { mode = 'live' } = {}) {
      if (!current || current.rounds[at.round]?.[at.index]?.result || T.currentRound(current) !== at.round) return;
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
      try {
        if (!saved?.file) throw new Error('The replay is no longer on this device.');
        hooks.watch(await R.read(saved.file), saved.file);
      } catch (error) {
        await gameUi.confirm({ title: 'Replay unavailable', message: error.message, confirmLabel: 'OK', cancelLabel: 'Close' });
      }
    }

    // Compact views share the same physical rink and bracket.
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
    const peekOf = count => count > 3 ? .27 : .4;
    function measure(R, s, count) {
      const h = s * (1 + peekOf(count) * (count - 1)) + 6, gap = Math.max(8, s * .5);
      const y = [h / 2, h / 2 + h + gap];
      for (let k = 2; k <= R - 2; k++) y.push(y[k - 1] + h * .62);
      y.length = R - 1;
      const champ = 1.4 * s + 10, middle = Math.max(6, s * .55);
      return { h, y, champ, middle, half: y[R - 2] + h / 2, total: 2 * (y[R - 2] + h / 2 + middle) + champ };
    }
    function fitBracket(box, tree, parts, R, cols) {
      const count = parts.count;
      // The outermost stacks stay clear of its round corners.
      const corner = parseFloat(getComputedStyle(box).borderTopLeftRadius);
      const padX = Math.max(6, corner * .3), padY = Math.max(6, corner * .22);
      let W = Math.max(0, box.clientWidth - padX * 2), H = Math.max(0, box.clientHeight - padY * 2);
      let s;
      // Start at a whole-draw view where possible. Larger fields have a readable floor and can pan.
      const scale = box.hasAttribute?.('data-preview') ? 1 : zoom;
      const floor = phone.matches ? (cols > 8 ? 15 : 10) : 7;
      let lo = floor, hi = Math.max(lo, Math.min(48, W / cols * .92 - 6));
      for (let i = 0; i < 18; i++) {
        const mid = (lo + hi) / 2;
        if (measure(R, mid, count).total <= H) lo = mid; else hi = mid;
      }
      s = lo * scale;
      W = Math.max(W * scale, cols * (s + 7));
      H = Math.max(H * scale, measure(R, s, count).total);
      const m = measure(R, s, count);
      // Spare height spreads the rounds out rather than leaving a gap in the middle.
      const room = H / 2 - m.champ / 2 - m.middle, spread = m.half > m.h ? Math.max(1, (room - m.h) / (m.half - m.h)) : 1;
      const yTop = k => m.h / 2 + (m.y[Math.min(k, R - 2)] - m.h / 2) * spread;
      const at = n => [padX + n.x * W, padY + (n.h ? H - yTop(n.k) : yTop(n.k))];
      tree.style.width = `${W + padX * 2}px`; tree.style.height = `${H + padY * 2}px`;
      tree.style.setProperty('--s', `${s}px`);
      // Extend the preview's touch targets into the spare space within each first-round slot.
      tree.style.setProperty('--slot', `${W / cols}px`);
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
      if (t === current && !place && info.control === 'cpu') {
        pop.append(action(following === team ? 'Stop following' : 'Follow team', () => { pop.hidePopover(); follow(team); }, 't-follow', 'heart'));
      }
    }
    let focusKey = '', sizer = null, locateEntry = null;
    function centreOn(box, point) {
      box.scrollLeft = point.offsetLeft - box.clientWidth / 2;
      box.scrollTop = point.offsetTop - box.clientHeight / 2;
    }
    function previewEdges(box, tree, first) {
      const edges = node('div', { className: 't-edges' }, ...['down', 'down', 'left', 'right'].map(dir => gameUi.icon('chevron-' + dir)));
      tree.append(edges);
      // Only flag a missing team centre. A few pixels of cropped padding need no cue over the ubus.
      return () => {
        const x = box.scrollLeft, y = box.scrollTop;
        const dx = first.offsetLeft, dy = first.offsetTop;
        edges.toggleAttribute('data-up', y > dy);
        edges.toggleAttribute('data-down', tree.offsetHeight - box.clientHeight - y > dy);
        edges.toggleAttribute('data-left', x > dx);
        edges.toggleAttribute('data-right', tree.offsetWidth - box.clientWidth - x > dx);
      };
    }
    function enablePan(box, fit) {
      const points = new Map();
      let drag = false;
      const midpoint = () => {
        const [a, b = a] = points.values(), rect = box.getBoundingClientRect();
        return { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top, d: Math.hypot(a.x - b.x, a.y - b.y) };
      };
      box.onpointerdown = e => {
        if (e.button !== 0) return;
        for (const animation of box.getAnimations?.({ subtree: true }) ?? []) {
          if (animation.effect?.getTiming().iterations === 1) animation.finish();
        }
        if (!points.size) drag = false;
        points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      };
      box.onpointermove = e => {
        const p = points.get(e.pointerId);
        if (!p || !e.buttons) return;
        if (!drag && points.size === 1 && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
        drag = true;
        box.setPointerCapture(e.pointerId);
        const old = midpoint(), w = box.scrollWidth, h = box.scrollHeight;
        const x = (box.scrollLeft + old.x) / w, y = (box.scrollTop + old.y) / h;
        p.x = e.clientX; p.y = e.clientY;
        const next = midpoint();
        if (old.d && next.d && current) { zoom = Math.max(1, Math.min(4, zoom * next.d / old.d)); fit(); }
        box.scrollLeft = x * box.scrollWidth - next.x;
        box.scrollTop = y * box.scrollHeight - next.y;
      };
      box.onpointerup = box.onpointercancel = e => points.delete(e.pointerId);
      // Touch starts captured by the stack or line under the finger. Its lost capture bubbles
      // when the bracket takes over, while the drag is still in progress.
      box.onlostpointercapture = e => { if (e.target === box) points.delete(e.pointerId); };
      box.onpointerleave = e => { if (!box.hasPointerCapture(e.pointerId)) points.delete(e.pointerId); };
      box.ondragstart = () => false;
      box.onclick = e => { if (drag && e.detail) e.preventDefault(); };
      box._dragged = () => drag;
    }
    function markRoute(t, at) {
      const tree = $('tournament-bracket');
      const sides = at ? game(t, at).teams : [];
      for (const el of tree.querySelectorAll?.('[data-slot]') ?? []) {
        const [r, i] = el.dataset.slot.split('-').map(Number);
        const team = Number(el.dataset.team);
        const selected = at && (r === at.round && i === at.index || sides.includes(team) && team >= 0 && r < at.round);
        const future = at && !game(t, at).result && r > at.round && (at.index >> (r - at.round - 1)) === Number(el.dataset.g);
        el.toggleAttribute('data-route', !!(selected || future));
        el.toggleAttribute('data-gold', team >= 0 && team === t.champion && !at);
      }
    }
    function renderBracket(t = current, { busy = null, miniature = false } = {}) {
      const box = $('tournament-bracket');
      sizer?.disconnect(); sizer = null;
      locateEntry = null;
      box.onscroll = null;
      // Home's miniature is scenery. Setup and live brackets still take focus.
      box.inert = miniature;
      box.toggleAttribute('data-preview', t !== null && t !== current);
      if (!t) { box.replaceChildren(); return; }
      const { R, cols, nodes } = layout(t);
      const tree = node('div', { className: 't-tree' });
      const settingUp = t !== current && !miniature;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 't-lines');
      tree.append(svg);
      const parts = [];
      const next = t === current ? picked ?? target(t) : miniature ? T.pending(t).find(at => at.human) : null;
      const annotate = (el, n) => {
        el.dataset.slot = key(n.at); el.dataset.g = n.g; el.dataset.team = n.team ?? -1;
      };
      let focus = null;
      for (const n of nodes) {
        // The line from this slot to the next one in, lit once this slot's team has won it.
        const path = document.createElementNS(svg.namespaceURI, 'path');
        if (n.on) path.dataset.state = teamOf(t, n.team).control === 'human' ? 'mine' : 'on';
        annotate(path, n); svg.append(path);
        // An open slot waits as a dot; a slot its team has moved on from keeps a lit dot where its line starts.
        if (n.team === null || n.on) {
          const dot = node('span', { className: 't-open' });
          if (n.on) dot.dataset.state = teamOf(t, n.team).control === 'human' ? 'mine' : 'on';
          annotate(dot, n);
          if (next && key(next) === key(n.at)) focus ??= dot;
          tree.append(dot);
          parts.push({ n, el: dot, path });
          continue;
        }
        const info = teamOf(t, n.team), m = t.rounds[n.k][n.at.index];
        const button = node('button', { type: 'button', className: 't-node' },
          ...info.team.map(u => (miniature || t.size * info.team.length > 48) && hooks.miniature ? hooks.miniature(modelOf(u)) : hooks.sprite(modelOf(u), 48)),
          node('span', { className: 't-node-name', textContent: info.name }));
        button.ariaLabel = `${info.name}, seed ${info.seed}`;
        button.dataset.control = info.control;
        annotate(button, n);
        button.dataset.half = String(n.h);
        button.dataset.edge = n.x < .18 ? 'start' : n.x > .82 ? 'end' : '';
        if (n.out) button.dataset.out = '';
        if ((busy ? busy.has(key(n.at)) : running.has(key(n.at))) && !m.result) button.dataset.busy = '';
        if (next && key(next) === key(n.at)) focus ??= button;
        if (m.result && fresh.has(key(n.at))) button.classList.add('t-fresh');
        button.addEventListener?.('click', e => {
          if (box._dragged?.() && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
        });
        gameUi.dropdown(button, teamCardPop(), { prepare: () => {
          if (t === current) {
            picked = n.k > T.currentRound(t) && t.champion === null ? address(n.k - 1, n.g >> 1) : n.at;
            markRoute(t, picked);
            renderPanel();
          }
          fillTeamCard(t, n.team);
        } });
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
      // Keep the actual entrant in view on rotation. Its menu also locates it after a pan.
      let entrant;
      if (settingUp) {
        focusKey = '';
        entrant = mine(t)[0] ?? 0;
        box.onscroll = previewEdges(box, tree, parts[0].el);
        locateEntry = team => {
          const slot = parts.find(p => p.n.team === team);
          if (!slot) return;
          entrant = team;
          markRoute(t, slot.n.at);
          centreOn(box, slot.el);
        };
      } else markRoute(t, next);
      const fit = () => {
        fitBracket(box, tree, parts, R, cols);
        if (settingUp) {
          locateEntry(entrant);
          box.onscroll();
        }
        for (const [id, end] of [['t-zoom-out', zoom <= 1], ['t-zoom-in', zoom >= 4]]) $(id)?.toggleAttribute('disabled', end);
      };
      fit();
      enablePan(box, fit);
      if (fresh.size && !(hooks.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)')).matches) {
        let delay = 0;
        for (const { n, el } of parts) {
          if (n.k === 0 || n.out || n.on || n.team === null || !fresh.has(key(address(n.k - 1, n.g >> 1)))) continue;
          const from = parts.find(p => p.n.k === n.k - 1 && p.n.team === n.team)?.el;
          if (from) el.animate?.([{ translate: `${from.offsetLeft - el.offsetLeft}px ${from.offsetTop - el.offsetTop}px` }, { translate: '0 0' }], { duration: 480, delay: Math.min(240, delay++ * 50), fill: 'backwards', easing: 'cubic-bezier(.2,.7,.25,1)' });
        }
      }
      let size = `${box.clientWidth}x${box.clientHeight}`;
      sizer = new ResizeObserver(() => { const now = `${box.clientWidth}x${box.clientHeight}`; if (now !== size) { size = now; fit(); } });
      sizer.observe(box);
      // Where the bracket is wider than the screen (a phone), it opens on your next match.
      if (settingUp) return;
      const want = focus ? key(next) : t.champion !== null ? 'cup' : '';
      if (want !== focusKey) {
        focusKey = want;
        if (focus || t.champion !== null) requestAnimationFrame(() => {
          const point = focus ?? centre;
          if (!point.isConnected) return;
          centreOn(box, point);
        });
      }
    }
    phone.addEventListener('change', () => {
      focusKey = '';
      if (current) render();
      else if (peeked) void peek();
      else if ($('tournament-bracket').hasAttribute('data-preview')) preview();
    });
    const action = (label, onclick, className = '', icon = null) => node('button', {
      type: 'button', className, onclick, ...(!icon && { textContent: label })
    }, ...(icon ? [gameUi.icon(icon), node('span', { textContent: label })] : []));
    const strip = (...children) => node('div', { className: 't-actions' }, ...children);
    const heading = text => node('strong', { className: 't-kicker', textContent: text });
    const caption = text => node('small', { textContent: text });
    function follow(team) {
      if (!current || T.placement(current, team)) return;
      if (team === following) { following = null; render(); return; }
      following = team;
      keepWatching = true; picked = null;
      void advance({ step: true });
    }
    function locate() {
      const t = current;
      const team = following ?? mine(t)[0];
      const match = T.pending(t).find(at => following !== null ? game(t, at).teams.includes(team) : at.human);
      const last = team == null ? null : historyOf(t, team).at(-1);
      const at = match ?? last ?? target(t);
      if (at) select(address(at.round, at.index), true);
    }
    function liveInfo(t, at) {
      const job = running.get(key(at)), turn = job?.live?.turns.at(-1);
      const paused = hooks.pausedMatchTurn?.(t, at) || 0, number = turn ? job.live.turns.length + 1 : 0;
      // Match the turn that Watch live will resume, including ties with a Real-mode worker.
      if (paused && paused >= number) return { job, number: paused, scores: hooks.pausedMatchScores?.() };
      const scores = turn?.scores?.map((s, i) => s + Number(turn.goal?.team === i));
      return { job, number, scores };
    }

    // ---- The pieces cut around the bracket (docs/rink-stage.md, decision 25). The picked match, the round it is in, and
    // what to do next: the main thing in orange, with up to four others. ----
    const ACTS = 4;
    const block = (text, className = '') => node('strong', { className: 'block fit ' + className, textContent: text });
    const plain = (icon, label, onclick, disabled = false) => {
      const b = node('button', { type: 'button', className: 'cut-key plain', ariaLabel: label, onclick, disabled }, gameUi.icon(icon));
      b.dataset.key = icon;
      return b;
    };
    // What the match panel shows, beside a key that leaves its words enough room to be read.
    const titled = (title, key) => node('div', { className: key ? 't-head firm' : 't-head' }, title, ...(key ? [key] : []));
    const small = (icon, label, onclick, className = '') => {
      const b = node('button', { type: 'button', className: 'cut-key ' + className, onclick }, node('span', { className: 'block fit' }, ...(icon ? [gameUi.icon(icon)] : []), label));
      b.dataset.key = label;
      return b;
    };
    const fill = (box, items) => (hooks.board ? hooks.board.fill(box, items) : box.replaceChildren(...items));
    // What a piece does, and what it says: a word, and the rest of the sentence under it.
    const act = (label, run, big = label, rest = '', icon = 'player-play') => ({ label, run, big, rest, icon });
    function deal(id, it) {
      const host = $(id);
      host.hidden = !it;
      if (!it) return;
      Object.assign(host, { onclick: it.run, ariaLabel: it.label });
      host.dataset.art = it.icon;
      $(id + '-words').replaceChildren(block(it.big), ...(it.rest ? [node('small', { className: 'block sub fit', textContent: it.rest })] : []));
    }
    const isFinal = (t, at) => at.round === t.rounds.length - 1;
    const watchTheFinal = t => act('Watch the final', () => watchFinal(t), 'Watch', 'the final');
    const simRest = () => act('Sim to the end', simToEnd, 'Sim', 'to the end');
    // The next match to play or watch, after looking at another.
    function backToNext(t) {
      const next = target(t);
      return next ? act(next.human ? 'My match' : 'Up next', () => select(null, true), next.human ? 'My match' : 'Up next', '', 'chevron-right')
        : act('Champion', () => select(null, true), 'Champion', '', 'trophy');
    }
    function matchChoices(t, at, next, busy) {
      const m = game(t, at), result = m.result, human = m.teams.some(i => t.teams[i].control === 'human'), { number, job } = liveInfo(t, at), acts = [];
      let main;
      if (result) {
        main = result.replay != null ? act('Replay', () => openReplay(result.replay)) : backToNext(t);
        if (result.replay != null) acts.push(backToNext(t));
      } else if (human && !job) {
        main = act(number ? 'Resume' : 'Play match', () => play(at), number ? 'Resume' : 'Play', number ? 'Turn ' + number : '');
        acts.push(act('Sim it', async () => {
          if (await confirmSimIt(at)) void simIt(at);
        }));
      } else if (t.mode === 'instant' && isFinal(t, at) && number < 2) main = watchTheFinal(t);
      else {
        main = act(number >= 2 ? 'Watch live' : 'Watch', () => watch(at), 'Watch', number >= 2 ? 'live' : '');
        if (number >= 2) acts.push(act('From start', () => watch(at, { mode: 'start' }), 'Watch', 'from start'));
      }
      if (t.champion !== null) return { main, acts };
      if (busy) acts.push(act('Finish instantly', finishInstantly, 'Finish', busy + ' simulating'));
      else if (next && !T.humansAlive(t).length) {
        const final = t.mode === 'instant' && isFinal(t, next);
        if (t.mode === 'instant' && (!final || at.round !== next.round)) acts.push(watchTheFinal(t));
        if (!final) acts.push(act('Play the round', () => playRound(t), 'Play', 'the round'));
        acts.push(simRest());
      }
      return { main, acts };
    }
    // Your last team is out: follow whoever beat it, or see how it ends.
    const beatenBy = t => historyOf(t, mine(t).sort((a, b) => historyOf(t, b).length - historyOf(t, a).length)[0]).at(-1).opponent;
    function outChoices(t) {
      const opponent = beatenBy(t), final = t.mode === 'instant' && T.currentRound(t) === t.rounds.length - 1;
      const watchOn = act(final ? 'View matchup' : 'Keep watching', () => { keepWatching = true; picked = null; void advance({ step: !final }); }, final ? 'View' : 'Keep', final ? 'the matchup' : 'watching');
      const main = final ? watchTheFinal(t) : T.placement(t, opponent) ? watchOn : act('Follow ' + t.teams[opponent].name, () => follow(opponent), 'Follow', t.teams[opponent].name, 'heart');
      return { main, acts: [...(main === watchOn ? [] : [watchOn]), ...(t.mode === 'instant' && !final ? [watchTheFinal(t)] : []), simRest()] };
    }
    function cupChoices(t) {
      const wins = historyOf(t, t.champion), final = wins.at(-1);
      return { main: act('Run it back', () => rematch(t), 'Run it back', '', 'repeat'), acts: [
        ...(final.replay != null ? [act('Replay final', () => openReplay(final.replay), 'Replay', 'the final')] : []),
        act('Share victory', () => hooks.shareCup(t, wins, modelOf), 'Share', 'the win'),
        act('New tournament', () => { leave(); hooks.openSetup(); }, 'New', 'tournament')] };
    }
    // One of a match's two teams: its ubus, name and seed, and its goals.
    function teamSide(t, m, n, score) {
      const info = t.teams[m.teams[n]], goals = node('b', { className: 'block t-score', textContent: score ?? '' });
      goals.dataset.side = n; goals.dataset.quiet = '';
      return node('div', { className: 't-side' + (m.result && m.result.winner !== n ? ' t-lost' : '') }, lineup(info.team, 'medium'), goals,
        node('strong', { textContent: info.name }), caption(`Seed ${info.seed} · ${info.control === 'human' ? 'You' : 'CPU'}`));
    }
    function matchup(t, at) {
      const m = game(t, at), result = m.result, human = m.teams.some(i => t.teams[i].control === 'human'), { number, scores, job } = liveInfo(t, at);
      const title = result ? result.how === 'quick' ? 'Result' : 'Full time' : number ? 'Turn ' + number : human && !job ? 'Your match' : isFinal(t, at) ? 'The final' : 'CPU match';
      const versus = node('div', { className: 't-versus' }, teamSide(t, m, 0, (result?.scores ?? scores)?.[0]), node('span', { className: 'block t-vs', textContent: 'vs' }), teamSide(t, m, 1, (result?.scores ?? scores)?.[1]));
      if (!result) versus.dataset.live = key(at);
      let follows = null;
      if (following !== null) {
        follows = plain('heart', 'Following ' + t.teams[following].name + ' · Stop', () => follow(following));
        follows.setAttribute('aria-pressed', 'true');
      } else if (!result && !human && !isFinal(t, at)) {
        follows = plain('heart', 'Follow team');
        gameUi.dropdown(follows, teamCardPop(), { prepare: () => {
          const pop = teamCardPop(); pop._team = null;
          pop.replaceChildren(heading('Follow team'), ...m.teams.map(team => node('button', {
            type: 'button', className: 't-follow', ariaLabel: t.teams[team].name, onclick: () => { pop.hidePopover(); follow(team); }
          }, lineup(t.teams[team].team, 'small'), t.teams[team].name)));
        } });
      }
      return [titled(block(title, 't-status'), follows), versus];
    }
    function recap(t, team) {
      const games = historyOf(t, team), wins = games.filter(g => g.win).length;
      const closest = games.reduce((a, b) => Math.abs(a.goals - a.against) <= Math.abs(b.goals - b.against) ? a : b);
      const score = games.reduce((n, g) => n + g.goals, 0);
      return node('div', { className: 't-side t-recap' }, lineup(t.teams[team].team, 'medium'), node('div', { className: 't-said' }, node('strong', { textContent: t.teams[team].name }),
        caption(T.placement(t, team)), caption(`${wins}W ${games.length - wins}L · ${score} goals`), node('small', { className: 't-closest', textContent: `Closest · ${closest.goals}–${closest.against} vs ${t.teams[closest.opponent].name}` })));
    }
    const eliminated = t => [titled(block('You’re out')), node('div', { className: 't-recaps t-out fades grow whole' }, ...mine(t).sort((a, b) => historyOf(t, b).length - historyOf(t, a).length).map(i => recap(t, i)))];
    function champion(t) {
      const info = t.teams[t.champion], final = historyOf(t, t.champion).at(-1);
      return [titled(block('Champion'), plain('music', 'Play team fanfare', () => hooks.celebrate(info.team.map(modelOf), false))),
        node('div', { className: 't-side t-champion' }, lineup(info.team, 'large'), node('div', { className: 't-said' }, node('strong', { textContent: info.name }), caption(`${final.goals}–${final.against} vs ${t.teams[final.opponent].name}`))),
        ...(mine(t).some(i => i !== t.champion) ? [node('div', { className: 't-recaps fades grow whole' }, ...mine(t).filter(i => i !== t.champion).map(i => recap(t, i)))] : [])];
    }
    // In the narrowest lists a team goes by the last word of its name.
    function club(team, name, ...more) {
      const [, first = '', last = name] = name.match(/^(.+ )(\S{3,})$/) ?? [];
      return node('span', { className: 't-club' }, hooks.sprite(modelOf(team[0]), 48), node('span', {}, node('span', { className: 'optional', textContent: first }), last), ...more);
    }
    // The champion's way through the draw, or a round of it.
    function winningRun(t) {
      const rows = historyOf(t, t.champion).map(g => {
        const { name, team } = t.teams[g.opponent], score = `${g.goals}–${g.against}`;
        return node('button', { type: 'button', className: 't-pair t-won', ariaLabel: `${roundName(t, g.round)} · ${score} vs ${name}`, onclick: () => g.replay != null ? openReplay(g.replay) : select(g) },
          caption(roundName(t, g.round)), node('b', { className: 't-score', textContent: score }), club(team, name));
      });
      return [node('div', { className: 'wing-who' }, block('The run')), node('div', { className: 't-games fades grow whole' }, node('div', { className: 't-rows fit' }, ...rows)),
      small(null, 'All rounds', () => select(address(t.rounds.length - 1, 0)), 'low')];
    }
    function matchRow(t, at, selected) {
      const m = game(t, at), res = m.result, { scores, job, number } = liveInfo(t, at), human = m.teams.some(i => t.teams[i].control === 'human');
      const row = node('button', { type: 'button', className: 't-pair', ariaPressed: String(selected), onclick: () => select(at, true) },
        ...m.teams.map((id, side) => {
          const goals = node('b', { className: 't-score', textContent: (res?.scores ?? scores)?.[side] ?? '' });
          goals.dataset.side = side; goals.dataset.quiet = '';
          const row = club(t.teams[id].team, t.teams[id].name, goals);
          row.classList.toggle('t-lost', !!res && res.winner !== side);
          return row;
        }));
      row.ariaLabel = `${t.teams[m.teams[0]].name} vs ${t.teams[m.teams[1]].name} · ` + (res ? res.scores.join('–') + (res.replay != null ? ' · Replay' : '') : human && !job ? 'Your match' : number ? 'Live' : job ? 'Waiting to sim' : 'Not played');
      row.dataset.kind = res ? 'result' : human && !job ? 'human' : 'cpu';
      if (!res) row.dataset.live = key(at);
      return row;
    }
    function roundPanel(t, at) {
      const round = at.round, games = t.rounds[round], selected = picked ?? target(t);
      const done = games.filter(m => m.result).length, title = roundName(t, round);
      const short = games.length === 1 ? title : games.length === 2 ? 'Semis' : games.length === 4 ? 'Quarters' : 'Top ' + games.length * 2;
      const browse = r => select(target(t)?.round === r ? null : address(r, 0), true);
      return [node('div', { className: 'wing-who' }, node('strong', { className: 'block fit' },
        node('span', { className: 'optional', textContent: title }), node('span', { className: 't-short', textContent: short }))),
        node('div', { className: 'wing-steps firm' }, plain('chevron-left', 'Previous round', () => browse(round - 1), round === 0),
          node('small', { className: 'block sub t-progress spare' },
            node('span', { ariaHidden: 'true', textContent: `${done}/${games.length} done` }),
            node('span', { className: 'sr-only', textContent: `${title}, ${done} of ${games.length} ${games.length === 1 ? 'match' : 'matches'} finished` })),
          plain('chevron-right', 'Next round', () => browse(round + 1), round >= (T.currentRound(t) ?? t.rounds.length - 1))),
        node('div', { className: 't-games fades grow' }, node('div', { className: 't-rows fit' }, ...games.map((m, i) => matchRow(t, address(round, i), selected?.index === i))))];
    }
    function updateLive(job) {
      if (!current || watching || hooks.atBracket && !hooks.atBracket()) return;
      const { number, scores } = liveInfo(current, job.at);
      for (const item of $('tournament-panel').querySelectorAll?.('[data-live="' + key(job.at) + '"]') ?? []) {
        // Its second turn is when it can be watched live, which changes what the pieces say.
        if (item.className === 't-versus' && number === 2 && !job.at.human) { renderPanel(); return; }
        for (const el of item.querySelectorAll('.t-score')) el.textContent = scores?.[el.dataset.side] ?? '';
        if (item.className === 't-versus') item.parentElement.querySelector('.t-status').textContent = 'Turn ' + number;
      }
    }
    // What the picked match means for the rest of the draw, or what just happened in it.
    function drawNote(t) {
      const at = picked ?? target(t);
      let text = '';
      if (t.champion !== null && !picked) text = `${t.rounds.length} wins to the cup`;
      else if (at) {
        const m = game(t, at), next = t.rounds[at.round + 1]?.[at.index >> 1];
        const other = next?.teams[1 - (at.index & 1)];
        if (m.result) { const { winner, scores } = m.result; text = `${t.teams[m.teams[winner]].name} won ${scores[winner]}–${scores[1 - winner]}`; }
        else if (other != null) text = 'Winner faces ' + t.teams[other].name;
        else if (next) text = 'Winner faces ' + t.rounds[at.round][at.index ^ 1].teams.map(i => t.teams[i].name).join(' or ');
        else text = 'Winner takes the cup';
      }
      $('t-note-words').textContent = resultNote || text;
    }
    async function rematch(t) {
      const entries = t.teams.filter(team => !team.generated);
      const cpu = t.teams.filter(team => team.generated).map(team => team.team.map(u => u.dna));
      const copy = T.create({ ...t, entries, cpu, seed: randomSeed() });
      copy.teams.forEach((info, i) => { info.name = t.teams[i].name; });
      try { await store.add(copy); }
      catch (error) { await gameUi.confirm({ title: 'Tournament not started', message: error.message, confirmLabel: 'OK' }); return; }
      $('trophies-dialog').close();
      await show(copy);
    }
    function renderPanel() {
      const t = current;
      if (!t) return;
      const next = target(t), complete = t.champion !== null, at = picked ?? next ?? address(t.rounds.length - 1, 0);
      const winner = complete && !picked, out = !complete && hadHumans(t) && !T.humansAlive(t).length && !keepWatching && !picked;
      const { main, acts } = winner ? cupChoices(t) : out ? outChoices(t) : matchChoices(t, at, next, running.size);
      const panel = $('tournament-panel'), side = $('t-round-words'), top = side.querySelector?.('.t-games')?.scrollTop || 0;
      panel.dataset.mode = winner ? 'victory' : out ? 'out' : 'games';
      deal('t-main', main);
      for (let i = 0; i < ACTS; i++) deal('t-act-' + i, acts[i]);
      fill($('t-match-words'), winner ? champion(t) : out ? eliminated(t) : matchup(t, at));
      fill(side, winner ? winningRun(t) : roundPanel(t, at));
      drawNote(t);
      $('t-find-team').hidden = following === null && !hadHumans(t);
      $('t-find-team').ariaLabel = following === null ? 'Find my team' : 'Find ' + t.teams[following].name;
      const list = side.querySelector?.('.t-games');
      if (list) {
        list.scrollTop = top;
        // The list gets its height when the pieces are next laid out.
        if (focusKey === '' || panel._last !== key(at)) requestAnimationFrame(() => requestAnimationFrame(() => {
          const active = list.querySelector('[aria-pressed="true"]');
          if (active) list.scrollTop = active.offsetTop - (list.clientHeight - active.offsetHeight) / 2;
        }));
      }
      panel._last = key(at);
    }
    const scale = by => { zoom = Math.max(1, Math.min(4, zoom + by)); focusKey = ''; render(); };
    // The effects catalog has the bracket without the keys around it.
    for (const [id, act] of Object.entries({ 't-leave': () => leave(), 't-trophies': () => openTrophies(), 't-find-team': () => locate(), 't-zoom-out': () => scale(-.5), 't-zoom-in': () => scale(.5) })) { const key = $(id); if (key) key.onclick = act; }
    gameUi.onEscape(() => current && !watching && hooks.atBracket?.(), leave);
    function render() {
      if (watching || !current || hooks.atBracket && !hooks.atBracket()) return;
      renderPanel(); renderBracket();
      const t = current;
      if (t.champion !== null && !picked && !crowned) {
        crowned = true;
        hooks.celebrate?.(t.teams[t.champion].team.map(modelOf), true);
      } else if (t.champion === null && fresh.size && !picked) {
        const id = [...fresh].at(-1);
        if (lastCue !== id) {
          lastCue = id;
          const m = game(t, address(...id.split('-').map(Number)));
          const upset = t.teams[m.teams[m.result.winner]].seed > t.teams[m.teams[1 - m.result.winner]].seed;
          hooks.roundCue?.(hadHumans(t) && !T.humansAlive(t).length && !keepWatching ? 'out' : upset ? 'upset' : 'advance');
        }
      }
      clearTimeout(freshTimer);
      if (fresh.size) {
        const drawn = [...fresh];
        freshTimer = setTimeout(() => drawn.forEach(k => fresh.delete(k)), 800);
      }
    }

    // Trophies always opens the latest record, even when a background round has just finished.
    async function openTrophies() {
      const dialog = $('trophies-dialog'), list = $('trophies-list');
      const all = await store.all().catch(() => []);
      list.replaceChildren();
      if (!all.length) list.append(node('p', { className: 't-hint', textContent: 'Start a tournament to save it here.' }));
      for (const done of [false, true]) {
        const group = all.filter(t => (t.champion !== null) === done);
        if (!group.length) continue;
        list.append(heading((done ? 'Completed' : 'In progress') + ' · ' + group.length));
        for (const t of group) {
          const champ = done ? t.teams[t.champion] : null;
          const team = champ ?? t.teams[T.humansAlive(t)[0] ?? game(t, T.pending(t)[0]).teams[0]];
          const final = done ? historyOf(t, t.champion).at(-1) : null;
          const title = done ? champ.name : roundName(t, T.currentRound(t));
          const status = done ? `Won ${final.goals}–${final.against} vs ${t.teams[final.opponent].name}` : `${t.rounds.flat().filter(m => m.result).length} of ${t.size - 1} matches complete`;
          const row = node('div', { className: 't-trophy' }, lineup(team.team.slice(0, 3), 'medium'),
            node('div', { className: 't-trophy-text' }, node('strong', { textContent: title }), caption(status),
              caption(`${new Date(t.updated).toLocaleDateString()} · ${t.size} teams · ${t.mode === 'real' ? 'Real' : 'Instant'}`),
              ...mine(t).map(i => caption(`${t.teams[i].name} · ${T.placement(t, i) ?? 'Still in'}`))),
            strip(action(done ? 'Open' : 'Resume', async () => {
              dialog.close();
              if (current?.id === t.id) { picked = null; render(); return; }
              const saved = await store.get(t.id);
              if (saved) await show(saved);
            }, 'primary'), ...(done ? [action('Run it back', () => rematch(t))] : []),
            Object.assign(node('button', { type: 'button', className: 't-tool', onclick: async () => {
              if (!await gameUi.confirm({ title: 'Delete this tournament?', message: 'It and its replays are removed from this device for good.', confirmLabel: 'Delete', cancelLabel: 'Keep', danger: true })) return;
              if (current?.id === t.id) leave();
              await store.remove(t.id);
              void openTrophies();
            } }, gameUi.icon('trash')), { ariaLabel: 'Delete this tournament' })));
          row.dataset.finished = String(done);
          list.append(row);
        }
      }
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

    // The round the saved tournament has reached, or null when none is still going.
    const roundOf = t => t && t.champion === null ? { round: roundName(t, T.currentRound(t)) } : null;
    const saved = async () => { const id = Number(localStorage.getItem(ACTIVE_KEY)); return id ? store.get(id).catch(() => null) : null; };
    const going = async () => roundOf(await saved());

    // The lobby's look at Tournament, drawn on the ice without opening it: the tournament still going, or the
    // one the setup would start. Returns the one going, with its round, or null.
    let peeked = false;
    async function peek() {
      if (current) return null;
      peeked = true;
      const t = await saved();
      if (!peeked || current) return null;
      if (roundOf(t)) { renderBracket(t, { miniature: true }); return roundOf(t); }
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
      if (current && fresh.size) {
        const landed = [...fresh].at(-1).split('-').map(Number);
        highlight(current, address(...landed));
      }
      watching = null;
      if (!current) return resume();
      // A Real-mode CPU match left partway through resumes simming in the background (Finish instantly includes it).
      if (wasWatching && following !== null && T.pending(current).some(at => key(at) === wasWatching && game(current, at).teams.includes(following))) following = null;
      if (wasWatching && current.mode === 'real') {
        const [r, i] = wasWatching.split('-').map(Number);
        const m = current.rounds[r]?.[i];
        if (m && !m.result && !m.teams.some(team => teamOf(current, team).control === 'human')) {
          queue({ round: r, index: i }, 'watched');
        }
      }
      hooks.showBracket(current);
      await advance();
      return true;
    }

    return {
      openSetup, renderSetup, preview, start, confirmSimIt, simIt, setTeamSize,
      teamSize: () => setup.teamSize,
      // The effects catalog (web/effects.js) draws a bracket of its own: resh results land, usy matches pulse.
      drawBracket(t, { fresh: landed = [], busy = [] } = {}) { fresh = new Set(landed); renderBracket(t, { busy: new Set(busy) }); setTimeout(() => { fresh.clear(); }, 2000); }, show, leave, resume, back, openTrophies, matchEnded, going, peek, unpeek,
      roundName, active: () => current, redraw: render,
      refresh: () => (current ? advance() : null)
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { create }; else root.ububallTournamentUi = { create };
})(globalThis);
