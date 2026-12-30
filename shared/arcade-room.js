'use strict';
// One pair keeps its seats across games. Only the transport knows account IDs.
const arcadeRoom = (() => {
  const Go = typeof module === 'object' && module.exports ? require('./arcade-go.js') : arcadeGo;
  const Checkers = typeof module === 'object' && module.exports ? require('./arcade-checkers.js') : arcadeCheckers;
  const Chess = typeof module === 'object' && module.exports ? require('./arcade-chess.js') : arcadeChess;
  const games = { go: Go, checkers: Checkers, chess: Chess };
  const kinds = Object.keys(games);
  const label = id => id[0].toUpperCase() + id.slice(1);
  const grace = 60000;
  // Original Go rooms have no kind. Keep their stored games and invites valid.
  const kind = settings => settings.kind ?? 'go';
  function rules(settings) {
    if (kinds.includes(kind(settings))) return games[kind(settings)];
    throw new Error('Unknown Arcade game.');
  }
  function create(settings) {
    return { revision: 0, number: 0, settings: rules(settings).options(settings), game: null, ready: [false, false],
      offer: null, since: null, remaining: [0, 0], away: [null, null], history: [], wins: [0, 0] };
  }
  const active = s => Boolean(s.game && s.game.phase !== 'over');
  const seat = (s, side) => side ^ s.settings.first;
  const here = s => s.away.every(t => t === null);
  function start(s, now) {
    s.number++;
    s.game = rules(s.settings).create(s.settings, crypto.randomUUID());
    s.remaining = [0, 1].map(() => s.settings.minutes * 60000);
    s.since = s.settings.minutes ? now : null;
    s.offer = null;
    s.ready = [false, false];
  }
  function record(s) {
    const { winner, reason } = s.game.result;
    const victor = winner === null ? null : seat(s, winner);
    if (victor !== null) s.wins[victor]++;
    const title = label(kind(s.settings));
    s.history.push({ number: s.number, title, size: s.settings.size, firstCapture: !!s.settings.firstCapture, victor, reason });
    if (s.history.length > 25) s.history.shift();
    s.offer = null;
    s.since = null;
  }
  function deadline(s) {
    return s.since === null ? null : s.since + s.remaining[s.game.turn];
  }
  function expire(s, now) {
    if (s.since === null || now < deadline(s)) return false;
    s.remaining[s.game.turn] = 0;
    rules(s.settings).end(s.game, 1 - s.game.turn, 'time');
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
  function changeGame(s, target) {
    const { first, minutes } = s.settings;
    if (kind(s.settings) === 'go') s.goSettings = s.settings;
    const settings = target === 'go' ? s.goSettings ?? Go.defaults : games[target].defaults;
    s.settings = { ...settings, first, minutes };
    s.game = s.offer = s.since = null;
    s.remaining = [0, 0];
    s.ready = [false, false];
  }
  // Go back to the start of the last turn, or of the given side's last one.
  function undo(game, side) {
    const { rewind = games[kind(game.rules)].replay } = games[kind(game.rules)];
    for (let count = game.moves.length - 1; count >= 0; count--) {
      const back = rewind(game, count);
      if (back.forced == null && (side == null || back.turn === side)) return back;
    }
    throw new Error('Nothing to undo.');
  }
  function act(s, i, data, now, local = false, alone = false) {
    const { action } = data;
    if (expire(s, now)) return;
    // Only the server knows whether the second seat has never been taken.
    // An absent opponent still owns their seat. A request never stops a clock.
    if (action === 'cancel' && s.offer) { s.offer = null; return; }
    if (action === 'switch') {
      const target = data.kind;
      if (!kinds.includes(target) || target === kind(s.settings) || s.offer) throw new Error('Switch unavailable.');
      if (local || (alone && i === 0 && !s.number)) return changeGame(s, target);
      if (!here(s)) throw new Error('Wait for your opponent to reconnect.');
      s.offer = { action, kind: target, from: i };
      s.ready = [false, false];
      return;
    }
    if (action === 'acceptSwitch') {
      if (!here(s) || s.offer?.action !== 'switch' || s.offer.from === i) throw new Error('No game switch to accept.');
      return changeGame(s, s.offer.kind);
    }
    if (s.offer?.action === 'switch' && !active(s)) throw new Error('Answer the game switch first.');
    if (!s.game) {
      if (action === 'settings' && i === 0) {
        if (!data.settings || kind(data.settings) !== kind(s.settings)) throw new Error('Use the game switch.');
        s.settings = rules(s.settings).options(data.settings);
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
      rules(s.settings).end(game, seat(s, i), 'disconnect');
    } else if (action === 'undo') {
      if (!local || game.phase !== 'play') throw new Error('Undo unavailable.');
      s.game = undo(game, data.side);
    } else {
      if (!here(s) && action !== 'resign') throw new Error('Waiting for your opponent to reconnect.');
      rules(s.settings).play(game, seat(s, i), data);
      s.offer = null;
    }
    if (s.since !== null) s.remaining[turn] -= now - s.since;
    s.since = game.phase === 'play' && s.settings.minutes ? now : null;
    if (game.result) record(s);
  }
  return { create, kind, kinds, label, rules, active, seat, here, act, expire, presence, deadline, grace };
})();
if (typeof module === 'object' && module.exports) module.exports = arcadeRoom;
