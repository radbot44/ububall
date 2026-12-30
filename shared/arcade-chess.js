'use strict';
// Saffron plays White. Board indices run from a8 to h1. Keep the original
// ubu in the low five bits, including when its pawn changes role.
const arcadeChess = (() => {
  const defaults = { kind: 'chess', size: 8, minutes: 0, first: 0 };
  function options(o) {
    if (o?.kind !== 'chess' || o.size !== 8 || ![0, 1].includes(o.first) || ![0, 5, 10, 20, 30].includes(o.minutes)) {
      throw new Error('Invalid Chess settings.');
    }
    return { ...defaults, first: o.first, minutes: o.minutes };
  }
  const pawn = 1, knight = 2, bishop = 3, rook = 4, queen = 5, king = 6;
  const names = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
  const promotions = [queen, rook, bishop, knight];
  const role = v => Math.abs(v) >> 5;
  const face = v => Math.sign(v) * (1 + (Math.abs(v) & 31));
  const side = v => v > 0 ? 0 : 1;
  const name = p => 'abcdefgh'[p % 8] + (8 - (p >> 3));
  const back = [rook, knight, bishop, queen, king, bishop, knight, rook];
  const opening = Array.from({ length: 64 }, (_, p) => {
    if (p >= 16 && p < 48) return 0;
    const piece = p < 8 || p >= 56 ? back[p % 8] : pawn;
    return (p < 16 ? -1 : 1) * (piece * 32 + (p & 31));
  });
  function create(settings, seed) {
    const g = { rules: options(settings), seed, board: opening.slice(), moves: [], turn: 0, taken: [0, 0],
      rights: 15, ep: -1, quiet: 0, check: false, lastMove: '', phase: 'play', result: null };
    g.positions = [key(g)];
    return g;
  }
  // Rays 0..3 are straight, 4..7 are diagonals, 8..15 are knight jumps.
  // Both attack detection and move generation stop at the first blocker.
  const directions = [[0,1],[0,-1],[1,0],[-1,0],[1,1],[1,-1],[-1,1],[-1,-1],
    [2,1],[2,-1],[-2,1],[-2,-1],[1,2],[1,-2],[-1,2],[-1,-2]];
  const rays = opening.map((_, p) => directions.map(([x,y], d) => {
    const ray = [];
    for (let f = p % 8 + x, r = (p >> 3) + y; f >= 0 && f < 8 && r >= 0 && r < 8; f += x, r += y) {
      ray.push(r * 8 + f);
      if (d >= 8) break;
    }
    return ray;
  }));
  function attacked(board, p, by) {
    for (let d = 0; d < 16; d++) {
      const ray = rays[p][d];
      for (const q of ray) {
        const v = board[q];
        if (!v) continue;
        if (side(v) === by) {
          const type = role(v);
          if (d >= 8) {
            if (type === knight) return true;
          } else {
            if (type === queen || type === (d < 4 ? rook : bishop)) return true;
            if (q === ray[0] && type === king) return true;
            if (q === ray[0] && d >= 4 && type === pawn && (by ? q < p : q > p)) return true;
          }
        }
        break;
      }
    }
    return false;
  }
  function kingAt(board, turn) {
    for (let p = 0; p < 64; p++) if (role(board[p]) === king && side(board[p]) === turn) return p;
    throw new Error('Missing king.');
  }
  // Castling rights belong to the starting squares, not to a rook that
  // happens to return there later. Losing a rook on its home square counts.
  const rightsAt = { 60: 3, 63: 1, 56: 2, 4: 12, 7: 4, 0: 8 };
  function moved(board, { from, point, promote, capture, castle }) {
    const next = board.slice(), v = board[from];
    next[from] = 0;
    if (capture !== null) next[capture] = 0;
    next[point] = promote ? Math.sign(v) * (promote * 32 + (Math.abs(v) & 31)) : v;
    if (castle) {
      next[from + castle] = board[from + (castle > 0 ? 3 : -4)];
      next[from + (castle > 0 ? 3 : -4)] = 0;
    }
    return next;
  }
  function legal(g, firstOnly = false) {
    if (g.phase !== 'play') return [];
    const { board, turn } = g, enemy = 1 - turn, home = kingAt(board, turn), moves = [];
    function add(from, point, capture = board[point] ? point : null, castle = 0) {
      const move = { from, point, capture, castle };
      if (attacked(moved(board, move), from === home ? point : home, enemy)) return;
      if (role(board[from]) === pawn && (point < 8 || point >= 56)) {
        for (const promote of promotions) moves.push({ ...move, promote });
      } else moves.push(move);
    }
    for (let from = 0; from < 64; from++) {
      if (firstOnly && moves.length) break;
      const v = board[from], type = role(v);
      if (!v || side(v) !== turn) continue;
      if (type === pawn) {
        const step = turn ? 8 : -8, front = from + step;
        if (!board[front]) {
          add(from, front);
          if ((from >> 3) === (turn ? 1 : 6) && !board[front + step]) add(from, front + step);
        }
        for (const point of [front - 1, front + 1]) {
          if (Math.abs(point % 8 - from % 8) !== 1) continue;
          if (board[point] && side(board[point]) === enemy) add(from, point);
          else if (point >= 0 && point === g.ep) add(from, point, point - step);
        }
        continue;
      }
      const start = type === knight ? 8 : type === bishop ? 4 : 0;
      const end = type === knight ? 16 : type === rook ? 4 : 8;
      for (let d = start; d < end; d++) {
        for (const point of rays[from][d]) {
          if (board[point] && side(board[point]) === turn) break;
          add(from, point);
          if (board[point] || type === king) break;
        }
      }
      if (type === king && !g.check) {
        for (const dir of [1, -1]) {
          const corner = from + (dir > 0 ? 3 : -4);
          if (!(g.rights & rightsAt[corner]) || board[from + dir] || board[from + 2 * dir] ||
              (dir < 0 && board[from - 3]) || attacked(board, from + dir, enemy)) continue;
          add(from, from + 2 * dir, null, dir);
        }
      }
    }
    return moves;
  }
  // A phantom en passant target cannot distinguish repeated positions.
  function key(g) {
    const ep = g.ep >= 0 && legal(g).some(m => m.point === g.ep && m.capture !== null) ? g.ep : -1;
    return [g.turn, g.rights, ep, g.board.map(v => v ? (v > 0 ? ' PNBRQK' : ' pnbrqk')[role(v)] : '.').join('')].join('/');
  }
  function insufficient(board) {
    let minors = 0, knights = 0, colors = 0;
    for (let p = 0; p < 64; p++) {
      const type = role(board[p]);
      if (!type || type === king) continue;
      if (type === knight) knights++;
      else if (type === bishop) colors |= 1 << ((p + (p >> 3)) & 1);
      else return false;
      minors++;
    }
    return minors < 2 || (!knights && colors !== 3);
  }
  function end(g, winner, reason) {
    g.phase = 'over';
    g.result = { winner, reason };
  }
  // Search and the room advance only legal moves. Never trust a client's
  // capture square, rook displacement, check or result.
  function after(g, move) {
    const { from, point, capture } = move, board = moved(g.board, move), turn = 1 - g.turn;
    const isPawn = role(g.board[from]) === pawn, reset = isPawn || capture !== null;
    const rights = g.rights & ~(rightsAt[from] | rightsAt[point]);
    const next = { board, turn, rights, taken: g.taken.slice(), phase: 'play', result: null,
      ep: isPawn && Math.abs(point - from) === 16 ? (point + from) / 2 : -1,
      quiet: reset ? 0 : g.quiet + 1, check: attacked(board, kingAt(board, turn), g.turn) };
    if (capture !== null) next.taken[g.turn]++;
    const position = key(next);
    next.positions = reset || g.rights !== rights ? [position] : [...g.positions, position];
    if (!legal(next, true).length) end(next, next.check ? g.turn : null, next.check ? 'mate' : 'stalemate');
    else if (insufficient(board)) end(next, null, 'material');
    else if (next.quiet >= 100) end(next, null, 'fifty');
    else if (next.positions.filter(p => p === position).length >= 3) end(next, null, 'repetition');
    return next;
  }
  function notation(board, moves, m, next) {
    const type = role(board[m.from]), square = name(m.from), letters = '  NBRQK';
    const suffix = next.result?.reason === 'mate' ? '#' : next.check ? '+' : '';
    if (m.castle) return (m.castle === 1 ? 'O-O' : 'O-O-O') + suffix;
    let prefix = type === pawn ? (m.capture !== null ? square[0] : '') : letters[type];
    const others = moves.filter(a => a.point === m.point && a.from !== m.from && role(board[a.from]) === type);
    if (type !== pawn && others.length) {
      prefix += !others.some(a => a.from % 8 === m.from % 8) ? square[0] :
        !others.some(a => (a.from >> 3) === (m.from >> 3)) ? square[1] : square;
    }
    return prefix + (m.capture !== null ? 'x' : '') + name(m.point) + (m.promote ? '=' + letters[m.promote] : '') + suffix;
  }
  function play(g, player, { action, from, point, promote }) {
    if (g.phase !== 'play' || ![0, 1].includes(player)) throw new Error('Game over.');
    if (action === 'resign') return end(g, 1 - player, 'resign');
    if (player !== g.turn) throw new Error('Wait for your turn.');
    const moves = legal(g);
    const move = action === 'move' && moves.find(m => m.from === from && m.point === point && m.promote === promote);
    if (!move) throw new Error(g.check ? 'Get your king out of check.' : 'Choose a legal move.');
    const next = after(g, move);
    g.lastMove = notation(g.board, moves, move, next);
    Object.assign(g, next);
    g.moves.push(promote ? [from, point, promote] : [from, point]);
  }
  function replay(game, count = game.moves.length) {
    const g = create(game.rules, game.seed);
    for (let i = 0; i < count; i++) {
      const [from, point, promote] = game.moves[i];
      play(g, g.turn, { action: 'move', from, point, promote });
    }
    return g;
  }
  return { defaults, options, create, role, names, promotions, face, side, name, legal, after, play, replay, end };
})();
if (typeof module === 'object' && module.exports) module.exports = arcadeChess;
