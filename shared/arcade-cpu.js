'use strict';
// A local player. Search only sees a snapshot and returns one proposed action.
const arcadeCpu = (() => {
  const Go = typeof module === 'object' && module.exports ? require('./arcade-go.js') : arcadeGo;
  const styles = {
    rookie:    { attack: 0.7, defend: 0.4, space: 0.8, join: 0.4, noise: 12, visits: 0, rescue: 6 },
    fella:     { attack: 0.8, defend: 0.55, space: 0.7, join: 0.7, noise: 10, visits: 0, rescue: 16, follow: 6 },
    scrapper:  { attack: 1.7, defend: 0.8, space: 0.5, join: 0.6, noise: 4, visits: 0 },
    builder:   { attack: 0.7, defend: 1.3, space: 1.5, join: 1.6, noise: 2, visits: 72, depth: 4, ms: 140 },
    tactician: { attack: 1.1, defend: 1.1, space: 1, join: 1, noise: 1, visits: 360, depth: 9, ms: 460 }
  };
  const pass = { action: 'pass' };
  const place = point => ({ action: 'place', point });

  // Distance through open intersections. Close, uncontested points count
  // more than distant influence on an open board.
  function distances(board, links, side) {
    const d = new Uint8Array(board.length).fill(6), queue = [];
    for (let p = 0; p < board.length; p++) if (board[p] && Go.side(board[p]) === side) {
      queue.push(p);
      d[p] = 0;
    }
    for (let i = 0; i < queue.length; i++) {
      const p = queue[i];
      if (d[p] >= 5) continue;
      for (const q of links[p]) if (!board[q] && d[q] === 6) {
        d[q] = d[p] + 1;
        queue.push(q);
      }
    }
    return d;
  }

  function analyze(game, links) {
    const { board, turn, rules } = game;
    const chain = Array(board.length), settled = new Uint8Array(board.length);
    const distance = [distances(board, links, 0), distances(board, links, 1)];
    let lead = 0, danger = 0;
    for (let p = 0; p < board.length; p++) {
      if (chain[p]) continue;
      const group = Go.group(board, p);
      for (const q of group.points) chain[q] = group;
      if (board[p]) {
        const side = Go.side(board[p]), sign = side ? -1 : 1;
        const size = group.points.size, libs = group.liberties.size;
        const risk = libs === 1 ? (turn === side ? 0.4 : 1) : libs === 2 ? 0.15 : 0;
        lead += sign * (size - risk * (size + 1.5));
        danger -= sign * (risk + (libs === 3 ? 0.04 : 0));
      } else if (!rules.firstCapture) {
        let colors = 0;
        for (const q of group.border) colors |= 1 << Go.side(board[q]);
        // An open corner is still playable even if only one side has played.
        const enclosed = (colors === 1 || colors === 2) && (group.points.size <= rules.size ||
          [...group.points].every(q => Math.min(distance[0][q], distance[1][q]) <= 2));
        for (const q of group.points) {
          const a = distance[0][q], b = distance[1][q];
          if (enclosed) settled[q] = 1;
          lead += enclosed ? (colors === 1 ? 1 : -1) :
            Math.sign(b - a) * Math.min(1, Math.abs(b - a) / 2) * (6 - Math.min(a, b)) / 5;
        }
      }
    }
    return { chain, distance, settled, value: rules.firstCapture ? danger : lead };
  }

  // Rank moves cheaply from adjacent groups. Shared liberties count just once
  // when connecting. The rules engine checks every move we actually try.
  function rank(game, shape, links, style) {
    const { board, turn, rules: { size: n, firstCapture } } = game;
    const { chain, distance, settled } = shape;
    const last = game.moves.at(-1);
    const moves = [];
    for (let p = 0; p < board.length; p++) {
      if (board[p]) continue;
      const friends = [], enemies = [];
      let open = 0, capture = 0, save = 0, press = 0, support = 0;
      for (const q of links[p]) {
        if (!board[q]) { open++; continue; }
        const group = chain[q], own = Go.side(board[q]) === turn;
        const seen = own ? friends : enemies;
        if (seen.includes(group)) continue;
        seen.push(group);
        const libs = group.liberties.size, stones = group.points.size;
        if (libs === 1) {
          if (own) save += stones;
          else capture += stones;
        } else if (libs === 2) {
          if (own) support += Math.sqrt(stones);
          else press += Math.sqrt(stones);
        }
      }
      let libs = open;
      if (friends.length && open < 3) {
        const free = new Set(links[p].filter(q => !board[q]));
        for (const group of friends) for (const q of group.liberties) if (q !== p) free.add(q);
        libs = free.size;
      }
      // No prior capture is possible in an unfinished First Capture game.
      if (firstCapture && capture) return [{ point: p, weight: 1 }];
      if (!capture && libs < 2) continue; // Suicide or offering an immediate catch.
      if (!capture && !save && !press && settled[p]) continue;
      const ours = distance[turn][p], theirs = distance[1 - turn][p];
      const x = p % n, y = Math.floor(p / n);
      const dx = Math.min(x, n - 1 - x), dy = Math.min(y, n - 1 - y);
      const low = Math.min(dx, dy), high = Math.max(dx, dy);
      const corner = low >= 2 && high <= (n === 9 ? 2 : 3);
      const edge = low === 0 ? 4 : low === 1 ? 1.6 : 0;
      const cut = enemies.length > 1, join = friends.length > 1;
      let weight = (Math.min(4, libs) - 2) * 1.4 - edge;
      if (firstCapture) {
        // Every atari matters, even against a single stone. The easier
        // opponents can be distracted from a rescue by another fight.
        if (save) weight += style.rescue ?? 80;
        weight += style.attack * ((press ? 12 : 0) + enemies.length * 2 + (cut ? 4 : 0));
        weight += style.defend * support * 3 + style.join * (join ? 4 : friends.length ? 1 : 0);
        if (theirs === 2) weight += style.space * 2;
      } else {
        // Leave eyes and deep interiors alone. Keep cuts, urgent replies,
        // the frontier and neutral points between living groups in play.
        if (!capture && !save && !press) {
          if (!open && !enemies.length) continue;
          if (ours === 1 && theirs > 3 && !support && game.moves.length > n) continue;
          if (theirs === 1 && ours > 3 && game.moves.length > n && open < 3) continue;
        }
        const spread = Math.min(ours, theirs);
        const space = (spread >= 3 ? 4 : spread === 2 ? 2 : 0) +
          (corner && spread >= 3 ? 5 : 0) + (ours === 2 && theirs <= 3 ? 2 : 0);
        weight += style.space * space + style.join * (join ? 3 : 0);
        weight += (capture ? 10 + 7 * Math.sqrt(capture) : 0);
        weight += style.defend * ((save ? 10 + 6 * Math.sqrt(save) : 0) + 2 * support);
        weight += style.attack * (press * 5 + enemies.length * 1.8 + (cut ? 2 : 0));
        if (!capture && libs === 2 && !save) weight -= 3;
      }
      // Fella sticks near the other player's last stone, even if that
      // means following a decoy. A pass leaves no stone to follow.
      if (style.follow && last >= 0) {
        const steps = Math.abs(x - last % n) + Math.abs(y - Math.floor(last / n));
        if (steps <= 2) weight += style.follow / steps;
      }
      weight += Math.random() * style.noise;
      moves.push({ point: p, weight });
    }
    return moves.sort((a, b) => b.weight - a.weight);
  }

  // Each branch owns its position (including superko). Guided Monte Carlo
  // tree search explores alternatives in proportion to their tactical priors.
  // Values are from Saffron's perspective, so Amethyst minimizes them.
  function search(game, shape, moves, links, style, until) {
    const race = game.rules.firstCapture;
    const root = { game, moves, visits: 0, value: 0 };
    const reply = styles.tactician;
    function visit(node, depth) {
      const g = node.game;
      if (g.result) return g.result.winner === 0 ? 1 : -1;
      if (node.value === undefined) {
        const position = analyze(g, links);
        node.value = Math.tanh((position.value - shape.value) / (race ? 1.5 : 6)) * 0.85;
        node.moves = depth < style.depth ? rank(g, position, links, g.turn === game.turn ? style : reply) : [];
        return node.value;
      }
      if (!node.moves.length) return node.value;
      const best = node.moves[0].weight, sign = g.turn ? -1 : 1;
      let chosen, high = -Infinity;
      for (const move of node.moves.slice(0, depth ? 5 : 10)) {
        const prior = Math.exp((move.weight - best) / 4);
        const advantage = move.visits ? sign * move.sum / move.visits : 0;
        const priority = advantage + 1.35 * prior * Math.sqrt(node.visits + 1) / (1 + (move.visits || 0));
        if (priority > high) { high = priority; chosen = move; }
      }
      if (!chosen.game) {
        const branch = Go.fork(g);
        try { Go.play(branch, g.turn, place(chosen.point)); }
        catch { // A ko recapture can look best locally.
          node.moves.splice(node.moves.indexOf(chosen), 1);
          return visit(node, depth);
        }
        chosen.game = branch;
        chosen.sum = chosen.visits = 0;
      }
      const value = visit(chosen, depth + 1);
      chosen.visits++;
      chosen.sum += value;
      return value;
    }
    for (; root.visits < style.visits && performance.now() < until; root.visits++) visit(root, 0);
    moves.sort((a, b) => (b.visits || 0) - (a.visits || 0));
  }

  function choose(game, id, budget = Infinity) {
    // A second pass by the opponent signals they're done. Take a winning
    // score (including komi) instead of continuing to fill an open board.
    if (game.passes && game.moves.at(-3) === -1) {
      const { stones, total } = Go.score(game);
      const other = 1 - game.turn;
      if (game.rules.firstCapture ? !stones[other] : total[game.turn] >= total[other]) return pass;
    }
    const style = styles[id];
    const until = performance.now() + Math.min(budget, style.ms || 0);
    const links = game.board.map((_, p) => Go.neighbors(p, game.rules.size));
    const shape = analyze(game, links);
    const moves = rank(game, shape, links, style);
    if (moves.length > 1 && style.visits) search(game, shape, moves, links, style, until);
    for (const move of moves) {
      try { Go.legal(game, move.point); }
      catch { continue; }
      return place(move.point);
    }
    return pass;
  }
  return { choose };
})();
if (typeof module === 'object' && module.exports) module.exports = arcadeCpu;
