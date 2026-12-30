'use strict';
// Saffron = 0, Amethyst = 1. The sign identifies the side, the magnitude
// identifies a placement, so even a replayed intersection gets a fresh face.
const arcadeGo = (() => {
  const defaults = { size: 9, firstCapture: false, komi: 7.5, minutes: 0, first: 0 };
  function options(o) {
    if (!o || ![9, 13, 19].includes(o.size) || typeof o.firstCapture !== 'boolean' ||
        ![0, 1].includes(o.first) || ![0, 5, 10, 20, 30].includes(o.minutes) ||
        !Number.isInteger(o.komi * 2) || typeof o.komi !== 'number' || o.komi < 0 || o.komi > 15) {
      throw new Error('Invalid Go settings.');
    }
    return { size: o.size, firstCapture: o.firstCapture, komi: o.komi, minutes: o.minutes, first: o.first };
  }
  const side = stone => stone > 0 ? 0 : 1;
  const pointName = (size, p) => 'ABCDEFGHJKLMNOPQRST'[p % size] + (size - Math.floor(p / size));
  const other = turn => 1 - turn;
  function create(settings, seed) {
    const rules = options(settings);
    return { rules, seed, board: Array(rules.size ** 2).fill(0), moves: [], turn: 0, taken: [0, 0],
      passes: 0, phase: 'play', dead: [], accepted: [false, false], result: null };
  }
  function neighbors(p, n) {
    const out = [];
    if (p >= n) out.push(p - n);
    if (p < n * (n - 1)) out.push(p + n);
    if (p % n) out.push(p - 1);
    if (p % n < n - 1) out.push(p + 1);
    return out;
  }
  // Connected component (also used for empty regions) and its bordering points.
  function group(board, p) {
    const n = Math.sqrt(board.length), color = Math.sign(board[p]);
    const points = new Set([p]), border = new Set(), liberties = new Set();
    for (const at of points) for (const q of neighbors(at, n)) {
      if (Math.sign(board[q]) === color) points.add(q);
      else {
        border.add(q);
        if (!board[q]) liberties.add(q);
      }
    }
    return { points, border, liberties };
  }
  function place(board, p, turn, id) {
    if (!Number.isInteger(p) || p < 0 || p >= board.length || board[p]) throw new Error('Choose an empty intersection.');
    const next = board.slice(), removed = [];
    next[p] = turn ? -id : id;
    for (const q of neighbors(p, Math.sqrt(board.length))) {
      if (!next[q] || side(next[q]) === turn) continue;
      const chain = group(next, q);
      if (!chain.liberties.size) for (const stone of chain.points) {
        removed.push(stone);
        next[stone] = 0;
      }
    }
    if (!removed.length && !group(next, p).liberties.size) throw new Error('That group would have no liberties.');
    return { board: next, removed };
  }
  // Positional superko ignores faces and passes. Keep the index out of
  // snapshots. Rebuild it from the move list after hibernation.
  const positions = new WeakMap();
  const key = board => board.map(v => Math.sign(v) + 1).join('');
  function replay(game, count = game.moves.length, seen) {
    let board = Array(game.board.length).fill(0);
    const taken = [0, 0];
    seen?.add(key(board));
    for (let i = 0; i < count; i++) {
      const p = game.moves[i];
      if (p < 0) continue;
      const move = place(board, p, i % 2, i + 1);
      taken[i % 2] += move.removed.length;
      board = move.board;
      seen?.add(key(board));
    }
    return { board, taken };
  }
  // The game as it stood after `count` moves. Two passes that led back to play no longer count.
  function rewind(game, count) {
    const moves = game.moves.slice(0, count);
    let passes = 0;
    while (moves.at(-1 - passes) === -1) passes++;
    return { ...create(game.rules, game.seed), ...replay(game, count), moves, turn: count % 2, passes: passes % 2 };
  }
  function historyOf(game) {
    if (!positions.has(game)) {
      const history = new Set();
      replay(game, game.moves.length, history);
      positions.set(game, history);
    }
    return positions.get(game);
  }
  // Search branches share the immutable board until play() replaces it. Each
  // variation inherits the full repetition history, including earlier captures.
  function fork(game) {
    const branch = { ...game, moves: game.moves.slice(), taken: game.taken.slice(),
      dead: game.dead.slice(), accepted: game.accepted.slice() };
    positions.set(branch, new Set(historyOf(game)));
    return branch;
  }
  function legal(game, p) {
    const move = place(game.board, p, game.turn, game.moves.length + 1);
    if (historyOf(game).has(key(move.board))) throw new Error('Ko. That would repeat an earlier position.');
    return move;
  }
  function score(game) {
    const board = game.board.slice(), visited = new Set(), stones = [0, 0], territory = [0, 0];
    const areas = Array(board.length).fill(null);
    for (const p of game.dead) board[p] = 0;
    board.forEach((stone, p) => {
      if (stone) { stones[side(stone)]++; return; }
      if (visited.has(p)) return;
      const { points, border } = group(board, p);
      const sides = new Set([...border].map(q => side(board[q])));
      const owner = sides.size === 1 ? [...sides][0] : null;
      for (const q of points) { visited.add(q); areas[q] = owner; }
      if (owner !== null) territory[owner] += points.size;
    });
    const total = stones.map((n, i) => n + territory[i] + (i ? game.rules.komi : 0));
    return { stones, territory, total, areas };
  }
  function end(game, winner, reason) {
    game.phase = 'over';
    game.result = { winner, reason };
  }
  function finishScore(game) {
    const { total } = score(game);
    end(game, total[0] === total[1] ? null : Number(total[1] > total[0]), 'score');
  }
  function play(game, player, { action, point }) {
    if (game.phase === 'over' || ![0, 1].includes(player)) throw new Error('Game over.');
    if (action === 'resign') return end(game, other(player), 'resign');
    if (game.phase === 'score') {
      if (action === 'accept') {
        game.accepted[player] = true;
        if (game.accepted.every(Boolean)) finishScore(game);
        return;
      }
      if (action === 'resume') {
        game.dead = [];
        game.passes = 0;
        game.phase = 'play';
      } else if (action === 'mark' && Number.isInteger(point) && game.board[point]) {
        const { points } = group(game.board, point);
        game.dead = game.dead.includes(point) ? game.dead.filter(p => !points.has(p)) : [...game.dead, ...points];
      } else throw new Error('Select a group to mark it dead or alive.');
      game.accepted = [false, false];
      return;
    }
    if (player !== game.turn) throw new Error('Wait for your turn.');
    if (action === 'pass') {
      game.moves.push(-1);
      if (++game.passes === 2) {
        if (game.rules.firstCapture) end(game, null, 'passes');
        // When a dispute is resumed and both pass immediately, all stones stand.
        else if (game.moves.length >= 4 && game.moves.slice(-4).every(m => m === -1)) finishScore(game);
        else game.phase = 'score';
      }
    } else if (action === 'place') {
      const move = legal(game, point);
      positions.get(game).add(key(move.board));
      game.board = move.board;
      game.taken[player] += move.removed.length;
      game.moves.push(point);
      game.passes = 0;
      if (game.rules.firstCapture && move.removed.length) end(game, player, 'capture');
    } else throw new Error('Invalid Go action.');
    game.turn = other(player);
  }
  return { defaults, options, create, side, pointName, neighbors, group, play, legal, fork, replay, rewind, score, end };
})();
if (typeof module === 'object' && module.exports) module.exports = arcadeGo;
