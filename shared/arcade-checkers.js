'use strict';
// American checkers. One action per hop, including the intermediate landings
// of a forced sequence. A disconnected player rejoins at the exact landing.
const arcadeCheckers = (() => {
  const defaults = { kind: 'checkers', size: 8, minutes: 0, first: 0 };
  function options(o) {
    if (o?.kind !== 'checkers' || o.size !== 8 || ![0, 1].includes(o.first) || ![0, 5, 10, 20, 30].includes(o.minutes)) {
      throw new Error('Invalid Checkers settings.');
    }
    return { ...defaults, first: o.first, minutes: o.minutes };
  }
  // The low bits identify one of 24 faces for its entire trip across the board.
  const crown = 32;
  const king = v => Math.abs(v) >= crown;
  const face = v => v % crown;
  const side = v => v > 0 ? 0 : 1;
  const name = p => 'ABCDEFGH'[p % 8] + (8 - (p >> 3));
  const opening = Array.from({ length: 64 }, (_, p) => {
    const y = p >> 3;
    if (!((p + y) & 1) || y === 3 || y === 4) return 0;
    return y < 3 ? -1 - (p >> 1) : (p >> 1) - 7;
  });
  const key = (board, turn) => turn + board.map(v => v ? (king(v) ? 'KA' : 'sa')[side(v)] : '.').join('');
  function create(settings, seed) {
    return { rules: options(settings), seed, board: opening.slice(), moves: [], turn: 0, forced: null,
      taken: [0, 0], positions: [key(opening, 0)], phase: 'play', result: null };
  }
  function jumps(board, p, captures, steps) {
    const v = board[p], col = p % 8;
    for (const dy of king(v) ? [-8, 8] : v > 0 ? [-8] : [8]) {
      for (const dx of [-1, 1]) {
        const near = p + dy + dx;
        if (col + dx < 0 || col + dx > 7 || near < 0 || near >= 64) continue;
        if (!board[near]) {
          if (steps && !captures.length) steps.push({ from: p, point: near, jump: null });
        } else if (side(v) !== side(board[near]) && col + 2 * dx >= 0 && col + 2 * dx <= 7) {
          const far = near + dy + dx;
          if (board[far] === 0) captures.push({ from: p, point: far, jump: near });
        }
      }
    }
  }
  function legal(g) {
    const captures = [], steps = [];
    if (g.phase !== 'play') return [];
    if (g.forced !== null) jumps(g.board, g.forced, captures);
    else for (let p = 0; p < 64; p++) {
      if (g.board[p] && side(g.board[p]) === g.turn) jumps(g.board, p, captures, steps);
    }
    return captures.length ? captures : steps;
  }
  function end(g, winner, reason) {
    g.phase = 'over';
    g.result = { winner, reason };
  }
  // Apply only a move returned by legal(). Search and live play use the same
  // turn boundaries, wins and draw rules. History records completed turns only.
  function after(g, { from, point, jump }) {
    const board = g.board.slice(), v = board[from], taken = g.taken.slice();
    const promote = !king(v) && (v > 0 ? point < 8 : point >= 56);
    board[point] = promote ? v + Math.sign(v) * crown : v;
    board[from] = 0;
    if (jump !== null) {
      board[jump] = 0;
      taken[g.turn]++;
    }
    const next = { board, taken, turn: 1 - g.turn, forced: null, phase: 'play', result: null, positions: [] };
    if (jump !== null && !promote) {
      const more = [];
      jumps(board, point, more);
      if (more.length) {
        next.turn = g.turn;
        next.forced = point;
        return next;
      }
    }
    // A capture or man moving forward makes every previous position unreachable.
    const position = key(board, next.turn);
    next.positions = jump !== null || !king(v) ? [position] : [...g.positions, position];
    if (!legal(next).length) end(next, g.turn, taken[g.turn] === 12 ? 'sweep' : 'blocked');
    else if (next.positions.filter(p => p === position).length >= 3) end(next, null, 'repetition');
    else if (next.positions.length > 80) end(next, null, 'quiet');
    return next;
  }
  function play(g, player, { action, from, point }) {
    if (g.phase !== 'play' || ![0, 1].includes(player)) throw new Error('Game over.');
    if (action === 'resign') return end(g, 1 - player, 'resign');
    if (player !== g.turn) throw new Error('Wait for your turn.');
    const move = action === 'move' && legal(g).find(m => m.from === from && m.point === point);
    if (!move) throw new Error(g.forced !== null ? 'Keep jumping with the same ubu.' : 'Choose a legal move.');
    Object.assign(g, after(g, move));
    g.moves.push([from, point]);
  }
  function replay(game, count = game.moves.length) {
    const g = create(game.rules, game.seed);
    for (let i = 0; i < count; i++) {
      const [from, point] = game.moves[i];
      play(g, g.turn, { action: 'move', from, point });
    }
    return g;
  }
  return { defaults, options, create, side, king, face, name, legal, after, play, replay, end };
})();
if (typeof module === 'object' && module.exports) module.exports = arcadeCheckers;
