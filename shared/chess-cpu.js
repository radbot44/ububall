'use strict';
// Score in hundredths of a pawn, always from the side to move. Complete
// one depth before trusting it so a slow device still returns a legal move.
const chessCpu = (() => {
  const C = typeof module === 'object' && module.exports ? require('./arcade-chess.js') : arcadeChess;
  const styles = {
    rookie:    { depth: 1, noise: 240 },
    fella:     { depth: 2, noise: 85, follow: 9 },
    scrapper:  { depth: 3, noise: 28, extend: 1, attack: 46, trade: 22 },
    builder:   { depth: 3, noise: 27, extend: 1, shelter: 22, center: 7 },
    tactician: { depth: 4, noise: 50, extend: 3, shelter: 12, center: 5 }
  };
  const points = [0, 100, 320, 335, 505, 925, 0];
  const distance = (a, b) => Math.abs(a % 8 - b % 8) + Math.abs((a >> 3) - (b >> 3));
  function value(g, style) {
    const ending = g.taken[0] + g.taken[1] >= 22;
    let score = g.check ? -(style.attack || 12) : 0;
    for (let p = 0; p < 64; p++) {
      const v = g.board[p];
      if (!v) continue;
      const side = C.side(v), type = C.role(v), file = p % 8, rank = side ? p >> 3 : 7 - (p >> 3);
      const middle = 7 - Math.abs(file - 3.5) - Math.abs(rank - 3.5);
      let worth = points[type];
      if (type === 1) worth += middle * 2 + rank * rank * (ending ? 3 : 1);
      else if (type === 2 || type === 3) worth += middle * (style.center || 4) + (rank ? 9 : 0);
      else if (type === 6) {
        if (ending) worth += middle * 6;
        else {
          worth -= rank * 13;
          if (rank === 0 && (file === 6 || file === 2)) worth += 28;
          if (style.shelter) for (const dx of [-1,0,1]) {
            const guard = g.board[p + dx + (side ? 8 : -8)];
            if (file + dx >= 0 && file + dx < 8 && C.role(guard) === 1 && C.side(guard) === side) worth += style.shelter;
          }
        }
      }
      score += side === g.turn ? worth : -worth;
    }
    return score;
  }
  function choose(game, id, budget = 500) {
    const style = styles[id] ?? styles.rookie;
    const deadline = performance.now() + Math.min(500, budget), timeout = {};
    const last = game.moves.at(-1)?.[1];
    const priority = (g, m) => (m.promote ? points[m.promote] : 0) +
      (m.capture === null ? 0 : points[C.role(g.board[m.capture])] - points[C.role(g.board[m.from])] / 20);
    let nodes = 0;
    function search(g, depth, alpha, beta, ply) {
      if (!(++nodes % 32) && performance.now() >= deadline) throw timeout;
      if (g.result) return g.result.winner === null ? 0 : ply - 50000;
      let best = -Infinity;
      // Play out exchanges, including all replies to a check. Charged follows them furthest.
      if (depth <= 0) {
        if (!style.extend || depth <= -style.extend) return value(g, style);
        if (!g.check) {
          best = value(g, style);
          if (best >= beta) return best;
          alpha = Math.max(alpha, best);
        }
      }
      let moves = C.legal(g);
      if (depth <= 0 && !g.check) moves = moves.filter(m => m.capture !== null || m.promote);
      moves.sort((a, b) => priority(g, b) - priority(g, a));
      for (const move of moves) {
        const score = -search(C.after(g, move), depth - 1, -beta, -alpha, ply + 1);
        best = Math.max(best, score);
        alpha = Math.max(alpha, best);
        if (alpha >= beta) break;
      }
      return best;
    }
    const candidates = C.legal(game).map(move => {
      const next = C.after(game, move);
      const bias = Math.random() * style.noise + (next.check ? style.attack || 0 : 0) +
        (move.capture !== null ? style.trade || 0 : 0) - (style.follow && last != null ? style.follow * distance(move.point, last) : 0);
      return { move, next, bias };
    });
    if (!candidates.length) throw new Error('No legal move.');
    let pick = candidates[0].move;
    for (let depth = 1; depth <= style.depth; depth++) {
      let best = -Infinity;
      try {
        for (const c of candidates) {
          c.score = c.bias - search(c.next, depth - 1, -Infinity, c.bias - best, 1);
          best = Math.max(best, c.score);
        }
      } catch (error) {
        if (error !== timeout) throw error;
        break;
      }
      candidates.sort((a, b) => b.score - a.score);
      pick = candidates[0].move;
      if (best > 49000 || candidates.length === 1 || performance.now() >= deadline) break;
    }
    return { action: 'move', from: pick.from, point: pick.point, promote: pick.promote };
  }
  return { choose };
})();
if (typeof module === 'object' && module.exports) module.exports = chessCpu;
