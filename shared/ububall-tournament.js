/* Local tournaments: Brawn-banded CPU teams and the instant quick sim. See docs/tournaments.md. */
(function(root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const U = node ? require('./ubu.js') : root.ubu;
  const M = node ? require('./ububall-match.js') : root.ububallMatch;
  const rarity = node ? require('./rarity.js') : root.rarity;
  const ability = node ? require('./ability.js') : root.ability;
  const words = node ? require('./ububall-team-words.js') : root.ububallTeamWords;

  // How good a generated CPU team's ubus are: inclusive Ability percentile bands, overlapping on purpose.
  const BRAWN = Object.freeze({
    random: Object.freeze({ label: 'Random', min: 0, max: 100 }),
    chump: Object.freeze({ label: 'Chump', min: 0, max: 40 }),
    fella: Object.freeze({ label: 'Fella', min: 30, max: 70 }),
    goon: Object.freeze({ label: 'Goon', min: 60, max: 100 }),
    charged: Object.freeze({ label: 'Charged', min: 90, max: 100 })
  });

  // A CPU team of `size` DNA codes: each ubu inside the Brawn band and, as every CPU team, from the three
  // rarest appearance deciles in turn (rarity.starterTeam).
  function brawnTeam(size, brawn = 'random') {
    const band = BRAWN[brawn];
    if (!band) throw new Error('Unknown Brawn.');
    const keep = brawn === 'random' ? null : model => {
      const p = ability.scoreAbility(model).percentile;
      return p >= band.min && p <= band.max;
    };
    const codes = [];
    while (codes.length < size) codes.push(...rarity.starterTeam(U, keep));
    return codes.slice(0, size);
  }

  // A team's strength: the sum of its ubus' Ability Scores (expected goal differential), or 0 when the
  // rules give every ubu the same stats.
  function strength(codes, rules) {
    if (M.equalStats(rules)) return 0;
    return codes.reduce((sum, code) => sum + ability.scoreAbility(U.decode(U.fromCode(code))).score, 0);
  }

  // Quick-sim tuning, fitted on 600 real-engine Standard matches at Medium between teams of random Brawn
  // (scripts/quick-sim-calibrate.cjs, 2026-12-11; slope 0.206 ± 0.048): GOAL_SLOPE turns a strength
  // difference into the chance each goal goes to the stronger side; TURNS_PER_GOAL and TICKS_PER_TURN pace
  // the match for rules with a turn or time cap.
  const GOAL_SLOPE = 0.206, TURNS_PER_GOAL = 5, TICKS_PER_TURN = 668;
  const MAX_GOALS = 1000;

  // A small seeded generator (splitmix32): quick sims are reproducible from their seed.
  function seeded(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x9e3779b9) >>> 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
      return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
    };
  }

  // An instant result: goals arrive one at a time, each to the left side with a chance set by the
  // strength difference, until the rules' own victory check ends the match. Turn and time caps, overtime
  // and tiebreaks follow M.victory. `strengths` is [left, right] (see strength).
  function quickSim({ rules, strengths, seed = 1, slope = GOAL_SLOPE }) {
    const random = seeded(seed);
    const p = 1 / (1 + Math.exp(-slope * (strengths[0] - strengths[1])));
    const v = rules.settings.victory;
    const tickStep = Math.min(M.turnTicks(rules), TICKS_PER_TURN);
    const capTurns = Math.min(v.turns ?? Infinity, v.time != null ? Math.ceil(v.time / tickStep) : Infinity);
    const scores = [0, 0];
    let turns = 0, overtime = null;
    for (let goals = 0; goals < MAX_GOALS; goals++) {
      // Turns until the next goal: geometric, at least one.
      const gap = 1 + Math.floor(Math.log(1 - random()) / Math.log(1 - 1 / TURNS_PER_GOAL));
      if (overtime === null && turns + gap >= capTurns) {
        turns = capTurns;
        const outcome = M.victory(rules, scores, turns * tickStep, turns, null, null);
        if (outcome.ended) return { scores, winner: outcome.winner, turns };
        overtime = outcome.overtime;
        continue;
      }
      turns += gap;
      const team = random() < p ? 0 : 1;
      scores[team]++;
      const outcome = M.victory(rules, scores, turns * tickStep, turns, overtime, team);
      if (outcome.ended) return { scores, winner: outcome.winner, turns };
      overtime = outcome.overtime;
    }
    throw new Error('Quick sim did not finish.');
  }

  const title = word => word[0].toUpperCase() + word.slice(1);
  // `count` team names ("Acidic Zydeco"), fixed by the seed. No word appears twice across the names, nor
  // any word of the `taken` names (to name another team in the same bracket); a word in both lists is
  // used once at most, as either part.
  function teamNames(count, seed = 1, taken = []) {
    const used = new Set(taken.flatMap(name => name.toLowerCase().split(' ')));
    const modifiers = [...words.MODIFIERS], mascots = [...words.MASCOTS];
    const random = seeded(seed);
    const draw = list => {
      while (list.length) {
        const i = Math.floor(random() * list.length), word = list[i];
        list[i] = list[list.length - 1]; list.pop();
        if (!used.has(word)) { used.add(word); return word; }
      }
      throw new Error('Not enough words for that many names.');
    };
    return Array.from({ length: count }, () => `${title(draw(modifiers))} ${title(draw(mascots))}`);
  }

  const api = { BRAWN, GOAL_SLOPE, TURNS_PER_GOAL, TICKS_PER_TURN, brawnTeam, strength, quickSim, teamNames };
  if (node) module.exports = api; else root.ububallTournament = api;
})(globalThis);
