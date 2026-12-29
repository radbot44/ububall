'use strict';
// Room mutations are authenticated HTTP requests. WebSockets wake the other
// player only on changes. A reconnect always reads a fresh server snapshot.
function connectArcade(id, receive, status) {
  const session = window.ubuArcadeSession, path = '/' + id;
  const life = new AbortController(), signal = life.signal;
  let socket, heartbeat, timer, lastSeen, attempts = 0, live = false, syncing = false;
  let wanted = 0, revision = -1, generation = 0;
  function update(state) {
    if (signal.aborted || state.revision < revision) return;
    revision = state.revision;
    receive(state);
  }
  function clear() {
    generation++;
    clearTimeout(timer);
    clearInterval(heartbeat);
    socket?.close();
    socket = null;
    live = false;
  }
  function retry(error) {
    if (signal.aborted) return;
    clear();
    if ([401, 403, 404].includes(error?.status)) {
      status(false, error.message);
      return;
    }
    status(false, 'Reconnecting…');
    timer = setTimeout(connect, Math.min(3000, 500 * 2 ** attempts++));
  }
  async function sync() {
    if (syncing || signal.aborted) return;
    syncing = true;
    try {
      do {
        const state = await session.call(path + '/state', undefined, AbortSignal.any([signal, AbortSignal.timeout(9000)]));
        update(state);
        if (socket?.readyState === WebSocket.OPEN && !live && !signal.aborted) {
          attempts = 0;
          live = true;
          status(true, '');
        }
      } while (wanted > revision && !signal.aborted);
    } catch (error) { retry(error); }
    finally { syncing = false; }
  }
  async function connect() {
    if (signal.aborted) return;
    clear();
    const ticket = generation;
    timer = setTimeout(retry, 10000);
    try {
      const attempt = AbortSignal.any([signal, AbortSignal.timeout(9500)]);
      if (attempts) await session.call(path + '/state', undefined, attempt);
      const url = await session.socket(id, attempt);
      if (ticket !== generation) return;
      const ws = socket = new WebSocket(url);
      ws.onopen = () => {
        if (socket !== ws) return;
        clearTimeout(timer);
        lastSeen = Date.now();
        heartbeat = setInterval(() => {
          if (Date.now() - lastSeen > 12000) return retry();
          if (ws.readyState === WebSocket.OPEN) ws.send('ping');
        }, 5000);
      };
      ws.onmessage = event => {
        if (socket !== ws) return;
        lastSeen = Date.now();
        if (event.data === 'pong') return;
        wanted = Math.max(wanted, Number(event.data));
        if (!live || wanted > revision) void sync();
      };
      ws.onclose = event => {
        if (socket !== ws) return;
        if (event.code === 4004 || event.code === 4003) {
          clear(); status(false, 'This connection ended. Reopen the room to try again.');
        } else retry();
      };
    } catch (error) { if (ticket === generation) retry(error); }
  }
  function stop() { life.abort(); clear(); }
  window.addEventListener('online', () => { if (!live) void connect(); }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastSeen > 12000) retry();
  }, { signal });
  window.addEventListener('ubu:activity-leave', () => {
    if (socket?.readyState === WebSocket.OPEN) socket.send('leave');
    stop();
  }, { signal });
  window.addEventListener('ubu:session', async event => {
    if (!event.detail?.owner) return;
    try {
      update(await session.call(path + '/join', {}, signal));
      void connect();
    } catch (error) { retry(error); }
  }, { signal });
  void connect();
  return {
    id, stop, get live() { return live; },
    async act(state, data) {
      if (!live) throw new Error('Waiting for the room to reconnect.');
      try {
        update(await session.call(path + '/action', { ...data, revision: state.revision, number: state.number },
          AbortSignal.any([signal, AbortSignal.timeout(10000)])));
      } catch (error) {
        void sync();
        throw error;
      }
    },
    async leave() {
      try { await session.call(path + '/leave', {}, AbortSignal.timeout(6000)); }
      catch (error) { if (live && ![401, 403, 404].includes(error.status)) throw error; }
      stop();
    }
  };
}
