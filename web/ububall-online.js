'use strict';
// A reconnect is useful only if it can finish before the other side wins.
// Back off between failures, leaving several attempts inside the live window.
function onlineRetryDelay(attempt, remaining) {
  const backoff = Math.min(15000, 1500 * 2 ** Math.min(attempt, 4));
  if (remaining <= 0) return backoff;
  return Math.min(backoff, 3000, Math.max(500, Math.floor(remaining / 4)));
}

// One outstanding lock per player. The room's lock bit is the acknowledgement.
// A patch reporting somebody else's lock must not reopen this player's draft.
function createOnlineSubmission() {
  let pending = null;
  const open = s => s?.phase === 'plan' && !s.spectator && s.planOpen && s.owned.length > 0 && !s.locked[s.seat];
  const canEdit = s => !pending && open(s);
  function lock(s, moves) {
    if (!canEdit(s)) return false;
    pending = { turn: s.turn, gameNumber: s.gameNumber, owned: s.owned.join(), moves, inFlight: true };
    return true;
  }
  function reconcile(s) {
    if (!pending) return;
    const order = pending;
    if (s.spectator || s.gameNumber !== order.gameNumber || !s.game) { pending = null; return; }
    if (s.turn !== order.turn || s.phase !== 'plan') {
      pending = null;
      if (s.replay?.turn === order.turn) {
        if (!s.locked[s.seat]) return 'Turn ' + order.turn + ' · Lock missed. Last received plan played.';
      } else return 'Turn ' + order.turn + ' ended before lock confirmation.';
    } else if (s.owned.join() !== order.owned) {
      pending = null;
      return 'Control changed · Check your moves.';
    } else if (s.locked[s.seat]) pending = null;
    else if (!s.planOpen) order.inFlight = false;
  }
  return {
    get pending() { return pending; },
    canEdit, lock, reconcile,
    reset() { pending = null; },
    disconnected() { if (pending) pending.inFlight = false; },
    // A replacement socket has its own authoritative snapshot. Only resume
    // that exact order if the same player still owns the same open turn.
    resume(s) {
      if (!pending || pending.inFlight || !open(s)) return null;
      pending.inFlight = true;
      return pending.moves;
    }
  };
}
if (typeof module === 'object' && module.exports) module.exports = { onlineRetryDelay, createOnlineSubmission };

function ububallOnline(hooks) {
  const $ = id => document.getElementById(id);
  const apiFetch = (path, init) => (window.ubuPlatform?.fetch ? window.ubuPlatform.fetch(path, init) : fetch(path, init));
  const publicOrigin = () => window.ubuPlatform?.publicOrigin?.() || session?.site || location.origin;
  const params = new URL(location.href).searchParams;
  let watchInvite = params.get('watch');
  let queueClock, challengeClock, invite = watchInvite ? null : params.get('match');
  const activity = window.ubuActivity;
  const queueStorageKey = activity ? 'ububall-queue:' + activity.instance : 'ububall-queue';
  let id = null, socket = null, session = null, state = null, retry = null, heartbeat = null;
  let stopped = false, outdated = false, offset = 0, lastDraft = '', sentAt = 0;
  const submission = createOnlineSubmission();
  let watchKey = null, queue = null, queueTimer, queueTask, leaveTask, switching = false;
  let lobby = null, lobbyTimer, lobbyTask, lobbyStarting = false, lobbyBusy = false;
  let disposed = false, connecting = false, lobbyReady, reconcileTimer;
  let pendingMatch = null, offerBusy = false;
  const connection = (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : (() => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  })()), requests = new AbortController();
  const userCards = new Map(), matchCards = new Map();
  const readJson = response => response.json().catch(() => null);
  const showLoading = () => {
    for (const name of ['activity-loading', 'online-loading']) $(name).hidden = disposed || !(lobbyStarting || lobbyBusy || connecting);
  };
  // The lobby shows on the team screen; the dialog only creates, joins and ends matches.
  const status = (text, error = false, targets = ['online-status', 'online-notice', 'lobby-status', 'activity-status']) => {
    if (disposed) return;
    for (const name of targets) {
      $(name).textContent = error ? text : ''; $(name).hidden = !error || !text;
    }
  };
  const playable = () => Boolean(session?.owner || session?.guest);
  function updatePortrait() {
    const art = session?.owner && window.ubuAvatar?.current();
    $('online-face').hidden = !art;
    $('online-face').replaceChildren(...(art ? [art] : []));
  }
  window.addEventListener('ubu:avatar', updatePortrait, { signal: requests.signal });
  function account() {
    updatePortrait();
    const joining = Boolean(invite && !id), owner = Boolean(session?.owner);
    $('online-name').textContent = owner ? session.name || 'Discord' : 'Guest';
    $('online-supers').firstElementChild.textContent = owner ? 'Change team' : 'Change supers';
    $('online-login').hidden = owner || Boolean(searching());
    $('join-login').hidden = owner || !joining || Boolean(activity);
    $('online-guest').hidden = !joining || Boolean(activity);
    $('online-guest').textContent = playable() ? 'Join room' : 'Join as guest';
    $('online-about').textContent = joining ? owner ? 'Join with your team.' : 'Join as a guest now. Sign in later to use your own ubus and keep your seat.'
      : watchKey ? 'Waiting for kickoff.' : '';
  }
  async function joinInvite() {
    if (!invite || id || !playable()) return;
    try {
      const result = await api('/api/ububall/' + encodeURIComponent(invite) + '/join', {});
      $('online-dialog').close();
      await enter(invite, result);
      invite = null;
    }
    catch (error) { open(); status(error.message, true); }
  }
  async function refreshSession() {
    const response = await apiFetch('/api/session', { signal: requests.signal });
    const nextSession = response.ok ? await readJson(response) : null;
    if (!response.ok || !nextSession) throw new Error('Could not check your session. Reopen online settings to retry.');
    if (nextSession.site) window.ubuPlatform?.setSiteOrigin?.(nextSession.site);
    session = nextSession;
    account();
    const returnDest = invite ? '/?match=' + encodeURIComponent(invite) : (id ? '/?match=' + encodeURIComponent(id) : ((location.pathname === '/index.html' ? '/' : location.pathname) + location.search));
    $('online-login').href = $('join-login').href = '/auth/discord?return=' + encodeURIComponent(returnDest);
  }
  window.addEventListener('ubu:session', event => {
    if (!event.detail?.owner) {
      if (session?.owner) { session = null; account(); if (lobby) renderLobby(lobby); }
      return;
    }
    if (session?.owner === event.detail.owner) return;
    const wasGuest = Boolean(session?.guest);
    session = event.detail; account();
    // Reconnecting under the Discord session moves a former guest's seat to their Discord account.
    if (id && wasGuest && !watchKey) { submission.disconnected(); connect(); }
    else joinInvite();
  }, { signal: requests.signal });
  async function api(path, data, signal = requests.signal) {
    if (disposed) throw new DOMException('Activity closed.', 'AbortError');
    if (activity && path.startsWith('/api/ububall') && path !== '/api/ububall/lobby') await lobbyReady;
    if (!playable()) await refreshSession();
    if (!playable()) throw new Error('Sign in with Discord or play as a guest below.');
    const response = await apiFetch(path, { signal, headers: { 'Content-Type': 'application/json', 'X-Ubu-CSRF': session.csrf,
      ...(activity ? { 'X-Ubu-Connection': connection } : {}) }, ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) }) });
    const result = await readJson(response);
    if (disposed) throw new DOMException('Activity closed.', 'AbortError');
    if (activity && (response.status === 401 || response.status === 403 && result?.error === 'Invalid request origin or token.' ||
        response.status === 409 && result?.error === 'This Activity connection has ended.')) {
      dispose(); activity.dispose();
    }
    if (response.status === 401 && !activity) await refreshSession();
    if (!response.ok || !result) {
      const err = new Error(result?.error || (response.status >= 500 ? 'Server unavailable. Try again shortly.' : 'Could not reach the match.'));
      err.status = response.status;
      throw err;
    }
    return result;
  }
  async function watchState(match, key, signal = requests.signal) {
    const encodedMatch = encodeURIComponent(match);
    if (key === 'activity') return api('/api/ububall/' + encodedMatch + '/activity-watch-state', undefined, signal);
    if (activity) await lobbyReady;
    const response = await apiFetch('/api/ububall/' + encodedMatch + '/watch-state?key=' + encodeURIComponent(key), {
      signal, headers: activity ? { 'X-Ubu-Connection': connection } : {} });
    const result = await readJson(response);
    if (!response.ok || !result) {
      const err = new Error(result?.error || (response.status >= 500 ? 'Server unavailable. Try again shortly.' : 'Could not reach the match.'));
      err.status = response.status;
      throw err;
    }
    return result;
  }
  const watchConsent = 'All players must allow spectators.';
  let watchPrompt;
  function updateWatchControls(next, before) {
    $('pause-watch-controls').hidden = !next || Boolean(next.spectator);
    const toggle = $('pause-allow-watch');
    toggle.setAttribute('aria-checked', String(Boolean(next?.watchAllowed)));
    if (!next?.canShareWatch || next.watchKey !== before?.watchKey) watchPrompt?.abort();
    if (!next?.canShareWatch && document.activeElement === $('pause-copy-watch')) toggle.focus({ preventScroll: true });
    // Activity matches only mint a key on explicit sharing, even with unanimous consent.
    $('pause-copy-watch').hidden = !next?.canShareWatch;
    if (!before || before.watchAllowed !== next.watchAllowed || before.canShareWatch !== next.canShareWatch) {
      $('pause-watch-status').textContent = next?.watchAllowed && !next.canShareWatch ? watchConsent : '';
    }
  }
  function isOutdatedState(next) {
    if (!next || typeof next !== 'object') return false;
    const matchVer = typeof ububallMatch !== 'undefined' ? ububallMatch.VERSION : null;
    const physVer = typeof ububallPhysics !== 'undefined' ? ububallPhysics.VERSION : null;
    if (next.version != null && matchVer != null && next.version !== matchVer) return true;
    if (next.physicsVersion != null && physVer != null && next.physicsVersion !== physVer) return true;
    return false;
  }
  function flagOutdated(next) {
    if (outdated) return;
    outdated = true; stopped = true; connecting = false; showLoading();
    watchPrompt?.abort();
    clearInterval(challengeClock); clearInterval(queueClock);
    pendingMatch = null;
    clearTimeout(lobbyTimer); clearTimeout(queueTimer); clearTimeout(reconcileTimer);
    resetLink();
    $('activity-match-offer')?.close?.();
    $('online-dialog')?.close?.();
    if (hooks.onOutdated) hooks.onOutdated(next);
    else if (typeof gameUi !== 'undefined' && gameUi.blocking) {
      gameUi.blocking({ title: 'Game updated', message: 'Ububall has updated. Refresh the page to continue playing.', confirmLabel: 'Refresh' });
    }
  }
  // The match screen thinks in two sides. A room's many seats reach it as those two sides; the seats stay in room.
  function sideView(raw) {
    if (!raw.team) return raw;
    const seatsOf = side => raw.sides.flatMap((s, i) => s === side ? [i] : []);
    const both = read => [0, 1].map(side => read(seatsOf(side), side));
    const seat = raw.spectator ? 0 : raw.sides[raw.seat];
    return { ...raw, room: raw, seat,
      names: both((seats, side) => seats.length === 1 ? raw.names[seats[0]] || 'Guest' : side ? 'Amethyst' : 'Saffron'),
      occupied: both(seats => seats.length > 0),
      connected: both(seats => seats.some(i => raw.connected[i])),
      disconnectedAt: both(seats => seats.some(i => raw.connected[i]) ? null : Math.max(0, ...seats.map(i => raw.disconnectedAt[i] ?? 0))),
      left: both(seats => seats.length > 0 && seats.every(i => raw.left[i])),
      rosters: both(seats => seats.flatMap(i => raw.rosters[i] ?? [])),
      // Your side's lock is your own: you're done when you've locked or have no ubus to plan.
      locked: raw.spectator ? [false, false] : both((seats, side) => side === seat ? Boolean(raw.locked[raw.seat] || (raw.owned && !raw.owned.length)) : seats.every(i => raw.locked[i])),
      rematch: [false, false], ready: both(() => true) };
  }
  function receive(next, reopen = false) {
    if (disposed || outdated) return;
    if (isOutdatedState(next)) { flagOutdated(next); return; }
    if (state && next.revision < state.revision) return;
    if (next.spectator) next.seat = 0; // Fixed rink orientation for viewers.
    // Keep seat numbers stable through a host transfer, a side swap and a reconnect.
    if (next.phase !== 'lobby') next.names = next.names.map((name, i) => name || ububallLobby.label(next, i));
    if (next.spectator && !next.game && state?.phase === 'over') {
      $('summary-rematch-status').textContent = 'Waiting for the next faceoff';
      return;
    }
    if (next.reviewing?.[next.seat] && state?.phase === 'over' && $('match-summary').open) {
      // Keep the previous recording and Moments player until this viewer returns.
      ububallLive.roomFooter(next);
      return;
    }
    next = sideView(next);
    const before = state; state = next; offset = next.now - Date.now();
    const notice = submission.reconcile(next);
    if (notice) ububallLive.notice(notice);
    if (!connecting && socket?.readyState === WebSocket.OPEN) {
      const moves = submission.resume(next);
      if (moves) sendMoves(moves, true);
    }
    $('online-change-rules').hidden = !next.quickStart || !next.canChangeRules || next.spectator;
    if (before && before.gameNumber !== next.gameNumber) { lastDraft = ''; hooks.onNewGame(); }
    updateWatchControls(next, before);
    if (next.spectator) {
      if (next.game) { $('online-dialog').close(); hooks.onState(next); }
      else if (!before) { open(); status(''); }
      else hooks.onState(next);
      return;
    }
    if (!next.room && before?.phase === 'lobby' && next.phase === 'lobby' &&
        next.ready.some((ready, i) => ready && !before.ready[i])) ububallArcade.cue('ready');
    const other = 1 - next.seat, them = next.names[other] || (next.occupied[other] ? 'Your opponent' : 'Opponent'), ready = next.ready[next.seat];
    if (before && !before.occupied[other] && next.occupied[other]) nudge(`${them} joined`);
    if (before && !before.rematch[other] && next.rematch[other]) nudge(`${them} wants a rematch`);
    if (before?.phase === 'lobby' && next.phase === 'plan') nudge('Kickoff');
    if (next.quickStart && next.phase === 'lobby') {
      if (activity) {
        $('online-friends').disabled = true;
        $('activity-cancel').hidden = false;
      }
      status('');
      return;
    }
    if (next.phase === 'lobby') {
      if (next.room) {
        if (next.reviewing?.[next.room.seat] && before?.phase !== 'lobby') {
          // A fresh page has no local result to finish reviewing.
          api('/api/ububall/' + encodeURIComponent(id) + '/rematch', { gameNumber: next.gameNumber }).then(receive).catch(error => hooks.onError(error.message));
        }
        hooks.room(next.room, reopen || !before || before.phase !== 'lobby'); status(''); hooks.onState(next); return; }
      // Entering the lobby (a new match or a rematch) brings up the team screen.
      const note = next.guestTeam ? 'Guests get three ubus. Sign in to use yours and keep your seat.' : '';
      hooks.lobby({ state: next, ready, guestTeam: next.guestTeam, guest: Boolean(session?.guest),
        note: note + (note ? ' ' : '') + 'Disconnects pause planning; after 60 seconds your opponent can claim a forfeit.' }, reopen || !before || before.phase !== 'lobby');
      status('');
    } else if (!next.game) {
      if (activity && next.quickStart) {
        if (!stopped) void leave().then(() => status(''));
        return;
      }
      // The host left before kickoff: nothing to play, so the dialog explains and offers Leave.
      hooks.closeLobby();
      open();
      status('The host left before kickoff.', true);
      return;
    } else {
      hooks.closeLobby();
      $('online-dialog').close();
      if (activity) $('activity-cancel').hidden = true;
      status('');
    }
    hooks.onState(next);
  }
  // A player waiting in another tab sees what changed in this tab's title.
  const title = document.title;
  function nudge(text) { if (document.hidden) document.title = '● ' + text + ' · ' + title; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = title; }, { signal: requests.signal });
  // A connection attempt includes authorization, the upgrade and the first
  // live snapshot. An HTTP check alone does not put a player back in the room.
  let attempt, recoveryUntil = 0, failures = 0;
  function closeLink() {
    clearTimeout(retry); clearInterval(heartbeat);
    attempt?.abort();
    socket?.close(); socket = null;
  }
  function resetLink() {
    closeLink();
    failures = recoveryUntil = sentAt = 0; lastDraft = '';
    submission.reset();
  }
  function reconnect() {
    if (disposed || stopped || outdated || !id) return;
    closeLink();
    if (!failures && !watchKey && state?.game && state.phase !== 'over') {
      const timing = ububallMatch.ONLINE;
      recoveryUntil = Date.now() + (state.room ? timing.SIDE_GONE_MS : timing.CLAIM_MS);
    }
    submission.disconnected();
    connecting = true; showLoading(); hooks.onDisconnect(true);
    retry = setTimeout(connect, onlineRetryDelay(failures++, recoveryUntil - Date.now()));
  }
  window.addEventListener('online', () => {
    if (connecting && failures && attempt?.signal.aborted) connect();
  }, { signal: requests.signal });

  async function connect() {
    if (disposed || stopped || outdated || !id) return;
    closeLink();
    attempt = new AbortController();
    const { signal } = attempt;
    connecting = true; showLoading();
    // Bound hung HTTP requests and upgrades as well as explicit disconnects.
    const remaining = recoveryUntil - Date.now();
    retry = setTimeout(reconnect, remaining > 0 ? Math.max(1500, Math.min(6000, remaining / 2)) : 12000);
    let ticket = '';
    try {
      if (window.ubuPlatform?.isNative && !watchKey && !activity) {
        ticket = (await api('/api/ububall/' + encodeURIComponent(id) + '/socket-ticket', {}, signal)).ticket;
      } else if (failures) {
        // WebSocket upgrade errors have no HTTP status. Check access without
        // rendering the disconnected seat returned by the HTTP endpoint.
        if (watchKey) await watchState(id, watchKey, signal);
        else await api('/api/ububall/' + encodeURIComponent(id) + '/state', undefined, signal);
      }
    } catch (error) {
      if (signal.aborted || disposed || stopped) return;
      if (!(error.status >= 400 && error.status < 500) || error.status === 429 || error.status === 408) {
        reconnect(); return;
      }
      closeLink(); stopped = true; connecting = false; showLoading();
      if (watchKey) void leave().then(() => ububallLobby.notice(error.message));
      else { status(error.message, true); hooks.onError(error.message); }
      return;
    }
    if (signal.aborted || disposed || stopped) return;
    const ticketQuery = ticket ? '?ticket=' + encodeURIComponent(ticket) : '';
    const path = watchKey === 'activity' ? '/activity-watch-socket?connection=' + connection :
      watchKey ? '/watch-socket?key=' + encodeURIComponent(watchKey) + (activity ? '&connection=' + connection : '') :
      '/socket' + (activity ? '?connection=' + connection : ticketQuery);
    const fullPath = '/api/ububall/' + encodeURIComponent(id) + path;
    const wsEndpoint = window.ubuPlatform?.wsUrl
      ? window.ubuPlatform.wsUrl(fullPath)
      : ((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + fullPath);
    const current = new WebSocket(wsEndpoint);
    socket = current;
    function ended(code) {
      if (![4001, 4002, 4003, 4004].includes(code)) return false;
      closeLink(); connecting = false; stopped = true; showLoading();
      if (code === 4004) { clearLeft(); status('The host removed you from the room.', true); hooks.onError('The host removed you from the room.'); return true; }
      hooks.onDisconnect(false);
      const message = code === 4001 ? 'Match opened in another tab.' : code === 4002 ? 'Match expired.' :
        watchKey ? 'Spectating has ended.' : 'You left this match.';
      if (watchKey) void leave().then(() => ububallLobby.notice(message));
      else if (activity && code === 4003) { dispose(); activity.dispose(); }
      else { status(message, true); hooks.onError(message); }
      return true;
    }
    let heardAt;
    current.onmessage = event => {
      if (signal.aborted || socket !== current) return;
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      heardAt = Date.now();
      if (data.type === 'ended') { if (!stopped && !ended(data.code)) reconnect(); return; }
      if (data.type === 'state' && connecting) {
        clearTimeout(retry); failures = recoveryUntil = 0; lastDraft = '';
        connecting = false; showLoading();
        // A silent socket cannot acknowledge a move. Replace it after two
        // missed heartbeats without waiting for a TCP close handshake.
        const interval = 4000;
        heartbeat = setInterval(() => {
          if (Date.now() - heardAt >= 2 * interval) reconnect();
          else if (current.readyState === WebSocket.OPEN) current.send('{"type":"ping"}');
        }, interval);
      }
      if (data.type === 'state') receive(data);
      if (data.type === 'patch' && state) receive({ ...(state.room ?? state), ...data, type: 'state' });
      if (data.type === 'team' && state?.room) hooks.onTeamMoves(data);
      if (data.type === 'error') {
        if (submission.pending) { submission.reset(); hooks.onState(state); }
        lastDraft = ''; status(data.error, true); hooks.onError(data.error);
      }
    };
    current.onclose = event => {
      if (!signal.aborted && !stopped && !ended(event.code)) reconnect();
    };
  }
  async function enter(matchId, initial, key = null) {
    if (disposed || outdated) return;
    if (isOutdatedState(initial)) { flagOutdated(initial); return; }
    hooks.prepareOnline();
    resetLink();
    id = matchId; watchKey = key; watchInvite = null; state = null; stopped = false;
    $('online-dialog').close();
    const url = new URL(location.href); url.pathname = '/';
    url.searchParams.delete(key ? 'match' : 'watch');
    if (activity || key === 'activity') { url.searchParams.delete('match'); url.searchParams.delete('watch'); }
    else url.searchParams.set(key ? 'watch' : 'match', key ? id + '.' + key : id);
    history.replaceState(null, '', url);
    window.showUbuScreen?.(); // A match can start while the Activity shows Ubu Mint or Collection.
    connect(); receive(initial);
  }
  async function takeMatch(match, initial, ack) {
    if (disposed || outdated || pendingMatch?.id === match) return;
    if (isOutdatedState(initial)) { flagOutdated(initial); return; }
    if (initial.phase === 'over') { await ack(); status('Your opponent left before the match started.', true); return; }
    nudge('Match found');
    ububallArcade.cue('matched');
    $('online-dialog').close();
    if (hooks.cpuActive()) {
      pendingMatch = { id: match, ack };
      $('activity-match-offer-error').hidden = true;
      $('activity-match-offer').showModal();
      if (!activity) {
        const timer = setInterval(() => {
          if (disposed || pendingMatch?.id !== match) clearInterval(timer);
          else void checkOffer();
        }, 3000);
      }
      if (lobby) renderLobby(lobby);
      return;
    }
    await enter(match, initial);
    await ack();
  }
  async function checkOffer() {
    const offer = pendingMatch;
    if (!offer || offerBusy) return;
    try {
      const fresh = await api('/api/ububall/' + encodeURIComponent(offer.id) + '/state');
      if (isOutdatedState(fresh)) { flagOutdated(fresh); return; }
      if (offer !== pendingMatch || offerBusy || fresh.phase !== 'over') return;
      pendingMatch = null; $('activity-match-offer').close();
      await offer.ack();
      status('Your opponent left before the match started.', true);
    } catch (error) {
      if (offer !== pendingMatch || offerBusy) return;
      pendingMatch = null; $('activity-match-offer').close();
      status(error.message, true);
    }
  }
  async function decideOffer(join) {
    const offer = pendingMatch;
    if (!offer || offerBusy) return;
    offerBusy = true;
    $('activity-match-join').disabled = $('activity-match-keep-cpu').disabled = true;
    try {
      const encodedOfferId = encodeURIComponent(offer.id);
      if (join) {
        const fresh = await api('/api/ububall/' + encodedOfferId + '/state');
        if (fresh.phase === 'over') throw new Error('Your opponent left before the match started.');
        pendingMatch = null; $('activity-match-offer').close();
        await enter(offer.id, fresh);
      } else {
        await api('/api/ububall/' + encodedOfferId + '/leave', {});
        pendingMatch = null; $('activity-match-offer').close();
        hooks.resumeCpu();
      }
      await offer.ack();
    } catch (error) {
      if (pendingMatch === offer) {
        $('activity-match-offer-error').textContent = error.message;
        $('activity-match-offer-error').hidden = false;
      } else status(error.message, true);
    } finally {
      offerBusy = false;
      $('activity-match-join').disabled = $('activity-match-keep-cpu').disabled = false;
      if (lobby) renderLobby(lobby);
      void lobbyRequest();
    }
  }
  $('activity-match-join').onclick = () => decideOffer(true);
  $('activity-match-keep-cpu').onclick = () => decideOffer(false);
  $('activity-match-offer').addEventListener('cancel', event => { event.preventDefault(); void decideOffer(false); });
  // Leaving tells the server, so the opponent isn't left waiting to claim a forfeit.
  function leave() {
    leaveTask ||= finishLeave().finally(() => { leaveTask = null; });
    return leaveTask;
  }
  // The menu and the confirmation must agree on the consequence of leaving.
  function leaveConsequence() {
    if (watchKey || !state || !['plan', 'resolving'].includes(state.phase)) return null;
    const room = state.room;
    return room?.sides.some((side, i) => i !== room.seat && side === state.seat && !room.left[i]) ? 'handoff' : 'forfeit';
  }
  async function finishLeave() {
    if (!id || outdated) return !outdated;
    const historyState = watchKey ? history.state : null;
    const consequence = leaveConsequence();
    if (consequence && !await gameUi.confirm(consequence === 'handoff' ? { title: 'Leave match?', message: 'A teammate will take over your ubus, and you can\'t come back to this match.',
      confirmLabel: 'Leave match', cancelLabel: 'Keep playing', danger: true } : { title: 'Forfeit match?', message: `Leaving will forfeit this match and give ${state.names[1 - state.seat] || 'your opponent'} the win.`,
      confirmLabel: 'Forfeit match', cancelLabel: 'Keep playing', danger: true })) return false;
    const wasStopped = stopped;
    stopped = true;
    if (!watchKey) {
      try { await api('/api/ububall/' + encodeURIComponent(id) + '/leave', {}); }
      catch (error) { stopped = wasStopped; hooks.onError(error.message); return false; }
    }
    clearLeft(historyState);
    status('');
    return true;
  }
  function clearLeft(historyState = null) {
    stopped = true; connecting = false; showLoading();
    resetLink(); id = null; state = null; watchKey = null;
    hooks.closeLobby();
    const url = new URL(location.href); url.pathname = '/';
    url.searchParams.delete('match'); url.searchParams.delete('watch'); history.replaceState(historyState, '', url);
    updateWatchControls(null);
    if (activity) {
      $('online-friends').disabled = false;
      $('activity-cancel').hidden = true;
    }
    $('online-dialog').close(); layout();
    hooks.onLeave();
    if (activity) void lobbyRequest('poll');
  }
  // Online itself is one of Home's boards (ububall-cuts.js). The dialog is about one match: joining it from an invite,
  // watching it, or leaving it. The board stays up until the match it leads to takes the rink.
  const dialog = $('online-dialog'), boardOpen = () => 'online' in document.body.dataset;
  const searching = () => !activity && (queue === 'public' || id && boardOpen());
  function layout() {
    $('online-title').textContent = id ? watchKey ? 'Watching' : 'Online match' : watchInvite ? 'Watch match' : 'Join room';
    $('online-leave').hidden = !id;
    $('online-leave').textContent = watchKey ? 'Stop watching' : 'Leave online match';
    const busy = Boolean(searching());
    $('online-public').hidden = $('online-private').hidden = busy;
    $('online-cancel-queue').hidden = $('online-practice').hidden = !busy;
    if (!busy) $('online-them-name').textContent = document.body.dataset.online === 'room' ? 'Friends' : 'Anyone';
    else if (id) $('online-them-name').textContent = 'Found!';
    account();
  }
  function open() {
    layout();
    if (!activity && !id && !invite && !watchInvite) showBoard(true);
    else if (!dialog.open) dialog.showModal();
    refreshSession().catch(error => status(error.message, true));
  }
  function showBoard(on) {
    if (on === boardOpen()) return;
    hooks.showOnline(on);
    if (on) status('');
    if (gameUi.byKeys()) (on ? $(queue ? 'online-practice' : 'online-public') : $('online-open')).focus({ preventScroll: true });
  }
  dialog.addEventListener('close', () => {
    if (!id && (invite || watchInvite)) {
      invite = null; watchInvite = null;
      const url = new URL(location.href); url.searchParams.delete('match'); url.searchParams.delete('watch');
      history.replaceState(history.state, '', url);
    }
  });
  // Back goes one step: out of a search, then out of Online.
  const back = () => searching() ? cancelSearch() : showBoard(false);
  gameUi.onEscape(() => ububallPanels.board?.name === 'online', back);
  $('online-close').onclick = back;
  $('online-dismiss').onclick = () => dialog.close();
  // Pointing at either way to play shows it on the ice.
  for (const [button, kind] of [['online-public', 'public'], ['online-private', 'room']]) for (const type of ['pointerenter', 'focus']) $(button).addEventListener(type, () => {
    if (!boardOpen() || document.body.dataset.online === kind) return;
    document.body.dataset.online = kind; layout(); hooks.previewOnline();
  });
  $('online-open').onclick = () => { if (id && !watchKey && state?.phase === 'lobby') receive(state.room ?? state, true); else open(); };
  // An invite opens a room at once: its board has the link, the rules and the seats.
  $('online-private').onclick = async () => {
    $('online-public').disabled = $('online-private').disabled = true;
    try {
      await ensureSession();
      if (!boardOpen() || disposed) return;
      const result = await api('/api/ububall', { mode: 'standard', team: true });
      await enter(result.id, result);
    } catch (error) { status(error.message, true); }
    finally { $('online-public').disabled = $('online-private').disabled = false; }
  };
  $('online-leave').onclick = leave;
  async function guestSession() {
    const response = await apiFetch('/api/guest', { method: 'POST', signal: requests.signal });
    const result = await readJson(response);
    if (!response.ok || !result) throw new Error(result?.error || 'Could not start a guest session.');
    if (result.token) window.ubuPlatform?.setMobileToken?.(result.token);
    if (result.site) window.ubuPlatform?.setSiteOrigin?.(result.site);
    const { token: _unusedToken, ...sessionFields } = result;
    session = sessionFields; account();
  }
  async function ensureSession() {
    await refreshSession();
    if (activity && (!session?.owner || session.instance !== activity.instance || !Object.hasOwn(session, 'avatar'))) session = await activity.signIn();
    else if (!playable()) await guestSession();
  }
  function setQueue(value) {
    queue = value;
    try {
      if (value) sessionStorage.setItem(queueStorageKey, value);
      else sessionStorage.removeItem(queueStorageKey);
    } catch { /* queue can still run */ }
    const waiting = value === 'public' && !activity;
    $('online-friends').disabled = value === 'friends';
    $('activity-cancel').hidden = !value;
    $('pause-cancel-search').hidden = !waiting;
    if (!activity) {
      $('online-open-label').textContent = waiting ? 'Searching…' : 'Online';
      $('online-practice-label').textContent = hooks.cpuActive() ? 'Resume match' : 'Play the CPU';
    }
    clearInterval(queueClock);
    $('online-them-name').role = waiting ? 'timer' : null;
    if (waiting) {
      const key = queueStorageKey + ':since';
      let start = Date.now();
      try { start = Number(sessionStorage.getItem(key)) || start; sessionStorage.setItem(key, String(start)); } catch {}
      const tick = () => {
        const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000));
        $('online-them-name').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      };
      tick(); queueClock = setInterval(tick, 1000);
    } else {
      try { sessionStorage.removeItem(queueStorageKey + ':since'); } catch {}
    }
    if (lobby) renderLobby(lobby);
    layout();
  }
  function queueRequest(action) {
    if (disposed) return;
    if (queueTask || !queue) return queueTask;
    clearTimeout(queueTimer);
    queueTask = runQueue(action).finally(() => { queueTask = null; });
    return queueTask;
  }
  async function runQueue(action) {
    const scope = queue;
    const destination = { queue: scope, ...(scope === 'friends' ? { instance: activity.instance } : {}) };
    try {
      if (action === 'enter') await ensureSession();
      if (disposed || switching && action !== 'cancel') return;
      const result = await api('/api/ububall/queue', { ...destination, action });
      if (disposed || switching && action !== 'cancel') return;
      if (result.status === 'matched') {
        const ack = () => api('/api/ububall/queue', { ...destination, action: 'ack', id: result.id });
        const encodedId = encodeURIComponent(result.id);
        if (action === 'cancel') {
          await api('/api/ububall/' + encodedId + '/leave', {});
          await ack();
          setQueue(null);
          status('');
          return;
        }
        const initial = await api('/api/ububall/' + encodedId + '/join', {});
        if (switching) return;
        setQueue(null);
        await takeMatch(result.id, initial, ack);
      } else if (result.status === 'waiting') {
        status('');
        queueTimer = setTimeout(() => queueRequest('poll'), 2500);
      } else if (scope === 'friends' && action === 'poll' && result.status === 'idle') {
        queueTimer = setTimeout(() => queueRequest('enter'), 0);
      } else {
        setQueue(null);
        if (result.status === 'busy') status('You are already in another queue.', true);
        else if (action !== 'cancel') status('Your queue entry expired.', true);
      }
    } catch (error) {
      if (disposed || switching) return;
      if (action === 'enter' || !playable()) setQueue(null);
      else queueTimer = setTimeout(() => queueRequest('poll'), 4000);
      status(error.message, true);
    }
  }
  function startQueue(scope) {
    if (queue || id) return;
    setQueue(scope);
    status('');
    void queueRequest('enter');
  }
  $('activity-play').hidden = !activity;
  $('online-private').hidden = Boolean(activity);
  async function switchActivity(next) {
    if (disposed || switching || pendingMatch || queue === next) return false;
    if (next === 'cpu' && hooks.cpuActive()) { hooks.resumeCpu(); return true; }
    switching = true;
    try {
      if (id && !await leave()) return false;
      if (next === 'cpu') { await hooks.playCpu(); status(''); return true; }
      if (next === 'watch' && hooks.cpuActive() && !await gameUi.confirm({ title: 'Watch this match?',
        message: 'Watching will end your local match.', confirmLabel: 'Watch match', cancelLabel: 'Keep playing' })) return false;
      if (next === 'room' && hooks.cpuActive() && !await gameUi.confirm({ title: 'Go to the team match?',
        message: 'This will end your local match.', confirmLabel: 'Team match', cancelLabel: 'Keep playing' })) return false;
      clearTimeout(queueTimer);
      if (activity && session?.owner && !await lobbyRequest('unready')) return false;
      await queueTask;
      if (queue && playable()) await queueRequest('cancel');
      setQueue(null);
      status('');
    } finally {
      switching = false;
      if (queue) { clearTimeout(queueTimer); queueTimer = setTimeout(() => queueRequest('poll'), 2500); }
      if (lobby) renderLobby(lobby);
    }
    if (next === 'friends' || next === 'public') startQueue(next);
    if (hooks.cpuActive() && next === 'public') hooks.resumeCpu();
    return true;
  }
  // Rooms open in this Activity, each with a Join button. Everyone here can see them, so there's no link to pass around.
  let roomsKey = '';
  function renderRooms(result) {
    const open = Object.entries(result.matches ?? {}).filter(([match, info]) => info.room?.open && match !== id);
    const key = JSON.stringify(open.map(([match, info]) => [match, info.room])) + Boolean(pendingMatch || lobbyBusy || switching);
    if (key === roomsKey) return;
    roomsKey = key;
    $('activity-rooms').replaceChildren(...open.map(([match, { room }]) => {
      const card = document.createElement('div'), label = document.createElement('span'), count = document.createElement('small');
      const join = Object.assign(document.createElement('button'), { type: 'button', className: 'cabinet', textContent: 'Join', disabled: Boolean(pendingMatch || lobbyBusy || switching), onclick: () => openRoom(match) });
      card.className = 'activity-room';
      label.textContent = `${room.host || 'A player'}'s team match `;
      count.textContent = `· ${room.players} ${room.players === 1 ? 'player' : 'players'}`;
      label.append(count); card.append(label, join);
      return card;
    }));
  }
  // Opens a new room in this Activity, or joins one that's open.
  async function openRoom(match = null) {
    if (!await switchActivity('room')) return;
    try {
      const result = await api(match ? '/api/ububall/' + encodeURIComponent(match) + '/join' : '/api/ububall', match ? {} : { mode: 'standard', team: true });
      await enter(match ?? result.id, result);
      void lobbyRequest();
    } catch (error) { status(error.message, true); }
  }
  const labels = { idle: 'Not ready', ready: 'Ready', balling: 'Balling', spectating: 'Spectating' };
  function renderLobby(result) {
    lobby = result;
    const owner = session?.owner ?? null;
    const me = owner ? result.users.find(user => user.owner === owner) : null;
    const challenge = result.challenges[0];
    const available = !pendingMatch && !lobbyBusy && !switching && !challenge;
    const readyButton = $('online-friends');
    readyButton.disabled = !available;
    readyButton.textContent = id && !watchKey && state?.phase !== 'over' ? 'Find another match' : me?.status === 'ready' ? 'Cancel ready' : 'Ready to play';
    readyButton.setAttribute('aria-pressed', String(me?.status === 'ready'));
    $('activity-cpu').textContent = hooks.cpuActive() ? 'Resume match' : 'Local match';
    $('activity-public').textContent = queue === 'public' ? 'Cancel online search' : 'Public 1v1';
    $('activity-cpu').disabled = $('activity-public').disabled = Boolean(pendingMatch || lobbyBusy || switching);
    $('activity-team').disabled = Boolean(pendingMatch || lobbyBusy || switching || (state?.room && state.phase === 'lobby'));
    renderRooms(result);
    const present = new Set(), pairs = new Set(), placed = new Set(), nodes = [];
    const focused = document.activeElement, list = $('activity-users');
    const users = result.users.filter(user => !activity.participants || activity.participants.has(user.owner));
    $('activity-online-count').textContent = users.length + ' online';
    for (const user of users) {
      present.add(user.owner);
      let card = userCards.get(user.owner);
      if (!card) {
        card = Object.assign(document.createElement('button'), { type: 'button', className: 'activity-user' });
        card.append(Object.assign(document.createElement('span'), { className: 'activity-user-avatar' }),
          Object.assign(document.createElement('span'), { className: 'activity-user-name' }),
          Object.assign(document.createElement('span'), { className: 'activity-user-status' }),
          Object.assign(document.createElement('span'), { className: 'activity-action' }));
        card.onclick = async () => {
          const target = lobby?.users.find(player => player.owner === user.owner);
          if (card.getAttribute('aria-disabled') === 'true' || !target) return;
          if (target.status === 'balling' && !target.cpu) { await watchPlayer(target); return; }
          if (await switchActivity('challenge')) {
            const sent = await lobbyRequest('challenge', { target: target.owner });
            if (sent && hooks.cpuActive()) hooks.resumeCpu();
          }
        };
        userCards.set(user.owner, card);
      }
      const own = Boolean(owner && user.owner === owner), name = user.name || 'Player';
      const initials = name.slice(0, 2).toUpperCase();
      const avatar = card.children[0], avatarKey = user.portrait ? JSON.stringify(user.portrait) : `${user.avatar || 'default'}:${initials}`;
      if (avatar.dataset.avatar !== avatarKey) {
        avatar.dataset.avatar = avatarKey; avatar.textContent = initials;
        avatar.toggleAttribute('data-ubu', Boolean(user.portrait));
        if (user.portrait) avatar.replaceChildren(window.ubuAvatar.image(user.portrait, name));
        else if (user.avatar) {
          const image = Object.assign(document.createElement('img'), { alt: '', referrerPolicy: 'no-referrer',
            src: `https://cdn.discordapp.com/avatars/${encodeURIComponent(user.owner)}/${encodeURIComponent(user.avatar)}.png?size=128` });
          image.onerror = () => { avatar.textContent = initials; }; avatar.replaceChildren(image);
        }
      }
      card.children[1].textContent = name; card.children[2].textContent = labels[user.status];
      card.dataset.status = user.status; card.dataset.self = String(own);
      const watching = user.status === 'balling' && result.matches?.[user.match]?.watchable;
      const disabled = own || !available || (!watching && !user.cpu && !['idle', 'ready'].includes(user.status));
      card.children[3].textContent = own ? 'You' : disabled ? '' : watching ? 'Watch' : 'Challenge';
      card.setAttribute('aria-disabled', String(disabled));
      card.setAttribute('aria-label', `${name}${own ? ', you' : ''}, ${labels[user.status]}${disabled ? '' : watching ? '. Watch match' : '. Challenge player'}`);
      card.title = name + (disabled ? '' : watching ? ' · Watch match' : ' · Challenge');
    }
    for (const user of users) {
      if (placed.has(user.owner)) continue;
      const opponent = user.match && !result.matches?.[user.match]?.room && result.matches?.[user.match]?.players.find(owner => owner !== user.owner);
      const other = users.find(player => player.owner === opponent && player.match === user.match);
      if (other) {
        let pair = matchCards.get(user.match);
        if (!pair) {
          pair = Object.assign(document.createElement('div'), { className: 'activity-match' });
          pair.append(Object.assign(document.createElement('span'), { className: 'activity-versus', textContent: 'VS' }));
          matchCards.set(user.match, pair);
        }
        const first = userCards.get(user.owner), second = userCards.get(other.owner);
        if (pair.children[0] !== first) pair.prepend(first);
        if (pair.children[1] !== second) pair.insertBefore(second, pair.children[1]);
        nodes.push(pair); placed.add(other.owner); pairs.add(user.match);
      } else nodes.push(userCards.get(user.owner));
      placed.add(user.owner);
    }
    for (const [owner, card] of userCards) if (!present.has(owner)) { card.remove(); userCards.delete(owner); }
    for (const [match, pair] of matchCards) if (!pairs.has(match)) { pair.remove(); matchCards.delete(match); }
    for (let index = 0; index < nodes.length; index++) if (list.children[index] !== nodes[index]) list.insertBefore(nodes[index], list.children[index] || null);
    if (focused?.isConnected && document.activeElement !== focused && list.contains(focused)) focused.focus({ preventScroll: true });
    $('activity-challenge').hidden = !challenge;
    clearInterval(challengeClock);
    document.querySelector('.site-nav a[href="/"]')?.classList.toggle('has-notice', Boolean(owner && challenge?.target === owner));
    for (const action of ['accept', 'decline', 'cancel']) $('activity-challenge-' + action).disabled = lobbyBusy;
    if (challenge) {
      const incoming = Boolean(owner && challenge.target === owner);
      const other = result.users.find(user => user.owner === (incoming ? challenge.sender : challenge.target));
      const message = $('activity-challenge-message');
      const label = incoming ? `${other?.name || 'A player'} challenged you!` : `Challenge to ${other?.name || 'your opponent'}`;
      const key = JSON.stringify([challenge.id, label, other?.portrait]);
      if (incoming && message.dataset.id !== challenge.id) {
        nudge(label);
        ububallArcade.cue('challenge');
      }
      message.dataset.id = challenge.id;
      const tick = () => {
        $('challenge-clock').textContent = challenge.expires ? Math.max(0, Math.ceil((challenge.expires - Date.now()) / 1000)) + 's' : '';
      };
      tick(); challengeClock = setInterval(tick, 1000);
      if (message.dataset.challenge !== key) {
        message.dataset.challenge = key;
        message.textContent = label;
        if (other?.portrait) message.prepend(window.ubuAvatar.image(other.portrait, other.name));
      }
      $('activity-challenge-accept').hidden = $('activity-challenge-decline').hidden = !incoming;
      $('activity-challenge-cancel').hidden = incoming;
    }
  }
  async function lobbyRequest(action = 'poll', extra = {}) {
    if (disposed || !activity || !session?.owner) return;
    // Mutations wait for the current heartbeat, so a click cannot get silently discarded.
    if (lobbyTask) {
      if (action === 'poll') return lobbyTask;
      await lobbyTask;
      return lobbyRequest(action, extra);
    }
    clearTimeout(lobbyTimer);
    lobbyBusy = action !== 'poll';
    showLoading();
    if (lobby) renderLobby(lobby);
    lobbyTask = (async () => {
      try {
        const cpu = !id && hooks.cpuActive();
        const reportedMatch = id || pendingMatch?.id;
        const result = await api('/api/ububall/lobby', { action, instance: activity.instance, connection, ...extra,
          ...(reportedMatch ? { match: reportedMatch, ...(watchKey && watchKey !== 'activity' ? { watch: watchKey } : {}) } : {}), ...(cpu ? { cpu: true } : {}) });
        if (disposed) return false;
        renderLobby(result);
        if (result.assignment && (!id || watchKey || state?.phase === 'over') && !pendingMatch && !switching) {
          clearTimeout(queueTimer);
          await queueTask;
          if (switching) return true;
          if (id && (watchKey || state?.phase === 'over')) {
            await leave();
            if (disposed || switching) return true;
          }
          setQueue(null);
          const initial = await api('/api/ububall/' + encodeURIComponent(result.assignment) + '/join', {});
          await takeMatch(result.assignment, initial, () => api('/api/ububall/lobby', {
            action: 'ack', instance: activity.instance, connection, id: result.assignment, match: result.assignment }));
        }
        if (pendingMatch && !offerBusy) await checkOffer();
        if (result.assignment && id === result.assignment && !watchKey) {
          await api('/api/ububall/lobby', { action: 'ack', instance: activity.instance, connection, id: result.assignment, match: result.assignment });
        }
        if (action !== 'poll' && !id) status('');
        return true;
      } catch (error) { status(error.message, true); return false; }
      finally {
        lobbyBusy = false; lobbyTask = null;
        showLoading();
        if (!disposed) {
          if (lobby) renderLobby(lobby);
          lobbyTimer = action === 'join' && !lobby ? setTimeout(startLobby, 4000) : setTimeout(() => lobbyRequest(), 2500);
        }
      }
    })();
    return lobbyTask;
  }
  async function startLobby() {
    if (disposed || lobbyStarting) return;
    lobbyStarting = true; showLoading();
    try { session = await activity.signIn(); account(); status(''); await lobbyRequest('join'); }
    catch (error) { if (!disposed) { status(error.message, true); lobbyTimer = setTimeout(startLobby, 4000); } }
    finally { lobbyStarting = false; showLoading(); }
  }
  async function watchPlayer(user) {
    if (!lobby?.matches?.[user.match]?.watchable || !await switchActivity('watch')) return;
    lobbyBusy = true; showLoading();
    try { await enter(user.match, await watchState(user.match, 'activity'), 'activity'); }
    catch (error) { status(error.message, true); }
    finally { lobbyBusy = false; showLoading(); }
  }
  function dispose() {
    if (disposed) return;
    disposed = true; stopped = true;
    watchPrompt?.abort();
    clearInterval(challengeClock); clearInterval(queueClock);
    pendingMatch = null; $('activity-match-offer').close();
    clearTimeout(lobbyTimer); clearTimeout(queueTimer); clearTimeout(reconcileTimer);
    requests.abort();
    try { if (socket?.readyState === WebSocket.OPEN) socket.send('{"type":"leave"}'); } catch { /* socket may already be closing */ }
    resetLink();
    if (activity && session?.owner) {
      void fetch('/api/ububall/lobby', { method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-Ubu-CSRF': session.csrf },
        body: JSON.stringify({ action: 'leave', instance: activity.instance, connection }) }).catch(() => {});
    }
    showLoading();
  }
  window.addEventListener('ubu:activity-leave', dispose, { signal: requests.signal });
  window.addEventListener('ubu:activity-participants', event => {
    if (disposed || !lobby || !session?.owner) return;
    if (!event.detail.includes(session.owner)) { dispose(); activity.dispose(); return; }
    renderLobby(lobby);
    clearTimeout(reconcileTimer);
    void (async () => {
      for (let attempt = 0; attempt < 3 && !disposed; attempt++) {
        await lobbyRequest('reconcile');
        if (!lobby?.users.some(user => !event.detail.includes(user.owner))) break;
        await new Promise(resolve => { reconcileTimer = setTimeout(resolve, 300); });
      }
    })();
  }, { signal: requests.signal });
  $('online-friends').onclick = async () => {
    const wasReady = !id && lobby?.users.find(user => user.owner === session?.owner)?.status === 'ready';
    if (!await switchActivity('off')) return;
    if (!wasReady) {
      const ready = await lobbyRequest('ready');
      if (ready && hooks.cpuActive() && !pendingMatch) hooks.resumeCpu();
    }
  };
  for (const action of ['accept', 'decline', 'cancel']) $('activity-challenge-' + action).onclick = async () => {
    const challenge = lobby?.challenges[0];
    if (!challenge) return;
    if (action === 'accept' && id && (watchKey || state?.phase === 'over')) {
      await leave();
      if (disposed) return;
    }
    void lobbyRequest(action, { id: challenge.id });
  };
  $('online-change-rules').onclick = () => { if (state?.canChangeRules) hooks.editRules(state.mode); };
  $('activity-public').onclick = () => switchActivity(queue === 'public' ? 'off' : 'public');
  $('activity-cpu').onclick = () => switchActivity('cpu');
  $('activity-team').onclick = () => openRoom();
  $('activity-cancel').onclick = () => switchActivity('off');
  $('online-public').onclick = () => startQueue('public');
  // An opponent can turn up while the board is still open; then this is leaving them.
  async function cancelSearch() {
    if (id) return leave();
    await queueTask;
    if (queue) await queueRequest('cancel');
  }
  $('online-cancel-queue').onclick = $('pause-cancel-search').onclick = cancelSearch;
  $('online-practice').onclick = () => {
    if (!queue) return;
    if (hooks.cpuActive()) hooks.resumeCpu();
    else $('home-play').click();
  };
  $('online-supers').onclick = () => $('new-match').click();
  $('online-invite-friends').onclick = async () => {
    status('');
    try { await activity.invite(); }
    catch (error) { status(error.message, true, ['activity-status']); }
  };
  $('activity-dismiss').onclick = () => {
    status('');
    $('online-invite-friends').focus({ preventScroll: true });
  };
  async function toggleWatch(button) {
    if (!state || watchKey) return;
    button.disabled = true;
    $('pause-watch-status').textContent = '';
    const allowed = !state.watchAllowed;
    try {
      receive(await api('/api/ububall/' + encodeURIComponent(id) + '/allow-watch', { allowed }));
      if (state?.watchAllowed === allowed) ububallArcade.switchFeedback(allowed);
    }
    catch { $('pause-watch-status').textContent = 'Couldn’t update. Retry.'; }
    finally { button.disabled = false; }
  }
  function flashCopied(button, message = 'Copied!') {
    const width = button.getBoundingClientRect().width;
    if (width > 0) {
      button.style.boxSizing = 'border-box';
      button.style.minWidth = `${width}px`;
      button.style.maxWidth = `${width}px`;
      button.style.width = `${width}px`;
    }
    const previous = button.dataset.originalText || button.textContent;
    button.dataset.originalText = previous;
    button.textContent = message;
    clearTimeout(button._copyTimer);
    button._copyTimer = setTimeout(() => {
      button.textContent = button.dataset.originalText || previous;
      delete button.dataset.originalText;
      button.style.minWidth = '';
      button.style.maxWidth = '';
      button.style.width = '';
      button.style.boxSizing = '';
    }, 1500);
  }
  $('pause-allow-watch').onclick = () => toggleWatch($('pause-allow-watch'));
  $('pause-copy-watch').onclick = async () => {
    if (!state?.canShareWatch) return;
    $('pause-watch-status').textContent = '';
    try { receive(await api('/api/ububall/' + encodeURIComponent(id) + '/share-watch', {})); }
    catch {
      $('pause-watch-status').textContent = state?.canShareWatch ? 'Share failed. Retry.' : watchConsent;
      return;
    }
    if (!state?.canShareWatch || !state.watchKey || disposed || outdated) return;
    const link = new URL('/', publicOrigin());
    link.searchParams.set('watch', id + '.' + state.watchKey);
    // Consent can change while clipboard permission is pending or the manual link is open.
    watchPrompt?.abort();
    const prompt = watchPrompt = new AbortController();
    try {
      await navigator.clipboard.writeText(link.href);
      if (!prompt.signal.aborted) flashCopied($('pause-copy-watch'), 'Copied!');
    } catch {
      await gameUi.confirm({ signal: prompt.signal, title: 'Watch link', message: 'Copy this link to share the live match.', confirmLabel: 'Done',
        input: { value: link.href, maxLength: link.href.length, readOnly: true } });
    } finally {
      if (watchPrompt === prompt) watchPrompt = null;
    }
  };
  $('online-forfeit').onclick = async () => {
    try { receive(await api('/api/ububall/' + encodeURIComponent(id) + '/forfeit', {})); }
    catch (error) { hooks.onError(error.message); }
  };
  $('online-guest').onclick = async () => {
    $('online-guest').disabled = true;
    try {
      if (!playable()) await guestSession();
      await joinInvite();
    } catch (error) { status(error.message, true); }
    finally { $('online-guest').disabled = false; }
  };
  // Arcade uses the same authenticated player and Activity connection as Play.
  // Entering a table withdraws any hockey search before reserving a seat.
  window.ubuArcadeSession = {
    async prepare() {
      if (activity) await lobbyReady;
      await ensureSession();
      if (!await switchActivity('arcade') || id || pendingMatch) throw new Error('Finish joining your match first.');
    },
    call: (suffix, data, signal) => api('/api/ububall/arcade' + suffix, data, signal),
    link: room => publicOrigin() + '/arcade?room=' + room,
    async socket(room, signal) {
      const path = '/api/ububall/arcade/' + room;
      let query = activity ? '?connection=' + connection : '';
      if (window.ubuPlatform?.isNative && !activity) {
        const { ticket } = await api(path + '/socket-ticket', {}, signal);
        query = '?ticket=' + encodeURIComponent(ticket);
      }
      return window.ubuPlatform.wsUrl(path + '/socket' + query);
    }
  };
  if (activity) lobbyReady = startLobby();
  if (watchInvite) {
    if (!activity) open();
    const match = /^([0-9a-f-]{36})\.([0-9a-f-]{36})$/.exec(watchInvite);
    if (!match) status('This watch link is invalid.', true);
    else watchState(match[1], match[2]).then(initial => enter(match[1], initial, match[2])).catch(error => status(error.message, true));
  } else if (invite) {
    (activity ? ensureSession() : refreshSession())
      .then(async () => {
        if (playable()) {
          $('online-dialog').close();
          await joinInvite();
        } else {
          open();
          status('');
        }
      }).catch(error => { open(); status(error.message, true); });
  } else {
    let saved;
    try { saved = sessionStorage.getItem(queueStorageKey); } catch { /* storage can be disabled */ }
    if (!activity && saved === 'public') {
      setQueue(saved);
      open();
      void queueRequest('poll');
    }
  }
  return {
    leaveConsequence,
    get matchId() { return id; }, get active() { return Boolean(id) && !outdated; }, get state() { return state; }, get spectating() { return Boolean(watchKey); },
    contextChanged() { if (!disposed && !outdated && lobby) renderLobby(lobby); },
    leave,
    // Locks in a team: owned seats send serials in Back, Top, Bottom order; every seat sends supers.
    async ready(team) { if (outdated) throw new Error('Game updated.'); receive(await api('/api/ububall/' + encodeURIComponent(id) + '/team', { ...team, gameNumber: state.gameNumber })); },
    async unready() { if (outdated) throw new Error('Game updated.'); receive(await api('/api/ububall/' + encodeURIComponent(id) + '/unready', {})); },
    async rules(mode, gameNumber) { if (outdated) throw new Error('Game updated.'); receive(await api('/api/ububall/' + encodeURIComponent(id) + '/rules', { mode, gameNumber })); },
    // A room's own requests: team, rules, side, remove and start.
    async roomCall(action, data) { if (outdated) throw new Error('Game updated.'); receive(await api('/api/ububall/' + encodeURIComponent(id) + '/' + action, { ...data })); },
    inviteLink: () => publicOrigin() + '/invite?match=' + id,
    invite: () => activity.invite(),
    now: () => Date.now() + offset,
    async skipReplay() {
      if (outdated || watchKey || state?.phase !== 'resolving' || state.replay?.goal == null || state.playUntil !== null) return;
      const match = id;
      const next = await api('/api/ububall/' + encodeURIComponent(match) + '/skip-replay', { startedAt: state.replay.startedAt });
      if (id === match) receive(next);
    },
    closeBoard: () => showBoard(false),
    findAnother() { if (activity) return switchActivity('public'); open(); startQueue('public'); },
    rematch(offer = state?.offer || 'same') {
      if (outdated || watchKey || !state || state.phase !== 'over') return;
      const data = { offer, gameNumber: state.gameNumber };
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'rematch', ...data }));
      } else {
        api('/api/ububall/' + encodeURIComponent(id) + '/rematch', data).then(receive).catch(error => hooks.onError(error.message));
      }
    },
    get pendingLock() { return submission.pending; },
    get canPlan() { return !connecting && !stopped && submission.canEdit(state); },
    send(moves, lock = false) {
      if (!this.canPlan || !moves.length || socket?.readyState !== WebSocket.OPEN) return false;
      if (lock && !submission.lock(state, moves)) return false;
      return sendMoves(moves, lock);
    }
  };
  function sendMoves(moves, lock) {
    const text = JSON.stringify({ type: 'moves', turn: state.turn, gameNumber: state.gameNumber, moves, lock });
    // Drafts go out 20 times a second when teammates are watching the arrows, and less often when nobody is.
    const gap = state.room && state.room.sides.filter(side => side === state.seat).length > 1 ? 50 : 120;
    if (!lock && (text === lastDraft || Date.now() - sentAt < gap)) return false;
    socket.send(text); lastDraft = text; sentAt = Date.now(); return true;
  }
}
