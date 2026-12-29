'use strict';
// Alpha-beta over whole turns. Forced continuations keep the same player,
// including at the horizon, so a half-finished jump never looks like a trade.
const checkersCpu = (() => {
  const C = typeof module === 'object' && module.exports ? require('./arcade-checkers.js') : arcadeCheckers;
  const styles = {
    rookie: { depth: 1, noise: 145 },
    fella: { depth: 2, noise: 34, follow: 6 },
    scrapper: { depth: 4, noise: 13, rush: 6, trade: 9 },
    builder: { depth: 4, noise: 10, support: 6, guard: 10 },
    tactician: { depth: 10, noise: 2, support: 3, guard: 5, extend: 4 }
  };
  const distance = (a, b) => Math.abs(a % 8 - b % 8) + Math.abs((a >> 3) - (b >> 3));
  function value(g, me, style) {
    const ending = g.taken[0] + g.taken[1] >= 16;
    let score = (style.trade || 0) * (g.taken[me] + g.taken[1 - me]);
    for (let p = 0; p < 64; p++) {
      const v = g.board[p];
      if (!v) continue;
      const side = C.side(v), x = p % 8, y = p >> 3;
      const progress = side ? y : 7 - y;
      const center = 7 - Math.abs(x - 3.5) - Math.abs(y - 3.5);
      let points = C.king(v) ? 180 + center * (ending ? 5 : 3) :
        100 + progress * (style.rush || (ending ? 6 : 3)) + center * 1.5;
      if (!C.king(v) && !progress && !ending) points += style.guard || 0;
      if (style.support) {
        const back = p + (side ? -8 : 8);
        for (const q of [x ? back - 1 : -1, x < 7 ? back + 1 : -1]) {
          if (g.board[q] && C.side(g.board[q]) === side) points += style.support;
        }
      }
      score += side === me ? points : -points;
    }
    return score;
  }
  function choose(game, id, budget = 500) {
    const style = styles[id] ?? styles.rookie, me = game.turn;
    const moves = C.legal(game);
    if (!moves.length) throw new Error('No legal move.');
    const end = performance.now() + Math.min(500, budget), timeout = {};
    const last = game.moves.at(-1)?.[1];
    let nodes = 0;
    function search(g, depth, alpha, beta) {
      if (!(++nodes % 64) && performance.now() >= end) throw timeout;
      if (g.result) return g.result.winner === null ? 0 : (g.result.winner === me ? 1 : -1) * (10000 + depth);
      if (depth <= 0 && g.forced === null && (!style.extend || depth <= -style.extend)) return value(g, me, style);
      const choices = C.legal(g);
      if (depth <= 0 && choices[0].jump === null) return value(g, me, style);
      const max = g.turn === me;
      let best = max ? -Infinity : Infinity;
      for (const move of choices) {
        const next = C.after(g, move);
        const score = search(next, depth - Number(next.turn !== g.turn), alpha, beta);
        best = max ? Math.max(best, score) : Math.min(best, score);
        if (max) alpha = Math.max(alpha, best);
        else beta = Math.min(beta, best);
        if (beta <= alpha) break;
      }
      return best;
    }
    // Reuse root scores for ordering. A timeout keeps the last complete depth.
    const candidates = moves.map(move => ({
      move, next: C.after(game, move), score: 0,
      bias: Math.random() * style.noise - (style.follow && last != null ? style.follow * distance(move.point, last) : 0)
    }));
    let pick = candidates[0].move;
    if (candidates.length > 1) for (let depth = 1; depth <= style.depth; depth++) {
      let best = -Infinity;
      try {
        for (const c of candidates) {
          c.score = c.bias + search(c.next, depth - Number(c.next.turn !== me), best - c.bias, Infinity);
          best = Math.max(c.score, best);
        }
      } catch (error) {
        if (error !== timeout) throw error;
        break;
      }
      candidates.sort((a, b) => b.score - a.score);
      pick = candidates[0].move;
      if (best > 9000 || performance.now() >= end) break;
    }
    return { action: 'move', from: pick.from, point: pick.point };
  }
  return { choose };
})();
if (typeof module === 'object' && module.exports) module.exports = checkersCpu;
