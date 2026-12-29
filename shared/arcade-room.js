'use strict';
// One pair keeps its seats across games. Only the transport knows account IDs.
const arcadeRoom = (() => {
  const Go = typeof module === 'object' && module.exports ? require('./arcade-go.js') : arcadeGo;
  const grace = 60000;
  function create(settings) {
    return { revision: 0, number: 0, settings: Go.options(settings), game: null, ready: [false, false],
      offer: null, since: null, remaining: [0, 0], away: [null, null], history: [], wins: [0, 0] };
  }
  const active = s => Boolean(s.game && s.game.phase !== 'over');
  const seat = (s, side) => side ^ s.settings.first;
  const here = s => s.away.every(t => t === null);
  function start(s, now) {
    s.number++;
    s.game = Go.create(s.settings, crypto.randomUUID());
    s.remaining = [0, 1].map(() => s.settings.minutes * 60000);
    s.since = s.settings.minutes ? now : null;
    s.offer = null;
    s.ready = [false, false];
  }
  function record(s) {
    const { winner, reason } = s.game.result;
    const victor = winner === null ? null : seat(s, winner);
    if (victor !== null) s.wins[victor]++;
    s.history.push({ number: s.number, title: 'Go', size: s.settings.size, firstCapture: s.settings.firstCapture, victor, reason });
    if (s.history.length > 25) s.history.shift();
    s.since = null;
  }
  function deadline(s) {
    return s.since === null ? null : s.since + s.remaining[s.game.turn];
  }
  function expire(s, now) {
    if (s.since === null || now < deadline(s)) return false;
    s.remaining[s.game.turn] = 0;
    Go.end(s.game, 1 - s.game.turn, 'time');
    record(s);
    return true;
  }
  function presence(s, i, online, now) {
    if ((s.away[i] === null) === online) return;
    expire(s, now);
    if (s.since !== null) s.remaining[s.game.turn] -= now - s.since;
    s.away[i] = online ? null : now;
    s.since = here(s) && s.game?.phase === 'play' && s.settings.minutes ? now : null;
    if (!online) { s.ready[i] = false; s.offer = null; }
  }
  function act(s, i, data, now, local = false) {
    const { action } = data;
    if (expire(s, now)) return;
    if (!s.game) {
      if (action === 'settings' && i === 0) {
        s.settings = Go.options(data.settings);
        s.ready = [false, false];
      } else if (action === 'ready' && (local || here(s))) {
        s.ready[i] = !s.ready[i];
        if (local || s.ready.every(Boolean)) start(s, now);
      } else throw new Error('Waiting for both players.');
      return;
    }
    if (!active(s)) {
      if (action === 'settings' && i === 0) {
        s.game = null;
        s.offer = null;
        return;
      }
      if (action === 'cancel') { s.offer = null; return; }
      if (!['rematch', 'swap'].includes(action) || !here(s)) throw new Error('Rematch unavailable.');
      if (!local && (!s.offer || s.offer.action !== action || s.offer.from === i)) {
        s.offer = { from: i, action };
        return;
      }
      if (action === 'swap') s.settings.first = 1 - s.settings.first;
      start(s, now);
      return;
    }
    const game = s.game, turn = game.turn;
    if (action === 'claim') {
      const gone = s.away[1 - i];
      if (gone === null || now < gone + grace) throw new Error('Your opponent still has time to reconnect.');
      Go.end(game, seat(s, i), 'disconnect');
    } else {
      if (!here(s) && action !== 'resign') throw new Error('Waiting for your opponent to reconnect.');
      Go.play(game, seat(s, i), data);
    }
    if (s.since !== null) s.remaining[turn] -= now - s.since;
    s.since = game.phase === 'play' && s.settings.minutes ? now : null;
    if (game.result) record(s);
  }
  return { create, active, seat, here, act, expire, presence, deadline, grace };
})();
if (typeof module === 'object' && module.exports) module.exports = arcadeRoom;
