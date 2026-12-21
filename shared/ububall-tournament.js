/* Local tournaments: Brawn-banded CPU teams, the instant quick sim, team names and the bracket.
   See docs/tournaments.md. */
(function(root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const U = node ? require('./ubu.js') : root.ubu;
  const M = node ? require('./ububall-match.js') : root.ububallMatch;
  const Rules = node ? require('./ububall-rules.js') : root.ububallRules;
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

  // --- The bracket. A tournament is a plain, JSON-safe record: stored as is, changed only through these. ---

  const FORMAT = 1;
  const SIZES = Object.freeze([8, 16, 32, 64]);
  const CONTROLS = Object.freeze(['human', 'cpu']);
  const MODES = Object.freeze(['instant', 'real']);

  // The rules a tournament plays: a match that could end level goes to sudden death instead.
  function tournamentRules(rules) {
    const resolved = Rules.resolve(rules);
    if (resolved.settings.victory.tiebreak !== 'draw') return resolved;
    return Rules.resolve({ ...resolved, settings: { ...resolved.settings, victory: { ...resolved.settings.victory, tiebreak: 'sudden-death' } } });
  }

  // Bracket order of seeds for `size` (1 v size, 2 v size-1, ..., placed so the top seeds meet last).
  function seedOrder(size) {
    let order = [1];
    while (order.length < size) {
      const n = order.length * 2 + 1;
      order = order.flatMap(s => [s, n - s]);
    }
    return order;
  }

  // A seed for match `index` in round `round`, fixed by the tournament seed.
  function matchSeed(seed, round, index) {
    return (seed ^ Math.imul(round + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0;
  }

  // A new tournament.
  //   size:    8, 16, 32 or 64
  //   rules:   the rule card's rules (a draw tiebreak becomes sudden death)
  //   entries: [{ team: [{ dna, super }], control: 'human' | 'cpu', name? }] — the player's teams; a team plays
  //            its first N ubus, N from the rules
  //   brain, brawn: for the generated CPU teams that fill the bracket
  //   mode:    'instant' or 'real', how matches with no human in them are decided
  //   seed:    32-bit, from platform randomness (names and match seeds come from it)
  //   cpu:     optional CPU teams already rolled (lists of DNA), used before rolling more: setup's preview
  //            draws the bracket it will start
  function create({ size, rules, entries = [], brain = 'medium', brawn = 'random', mode = 'instant', seed, cpu = [], now = Date.now() }) {
    if (!SIZES.includes(size)) throw new Error('A tournament has 8, 16, 32 or 64 teams.');
    if (entries.length > size) throw new Error('More entries than the bracket holds.');
    if (!BRAWN[brawn]) throw new Error('Unknown Brawn.');
    if (!MODES.includes(mode)) throw new Error('Unknown CPU match mode.');
    if (!Number.isInteger(seed)) throw new Error('A tournament needs a seed.');
    rules = tournamentRules(rules);
    const layout = M.rosterLayout(rules), teamSize = layout.counts[0];
    if (layout.counts[1] !== teamSize) throw new Error('Tournament teams are all one size.');
    const teams = entries.map(entry => {
      if (!CONTROLS.includes(entry.control)) throw new Error('An entry is human or CPU controlled.');
      if (!Array.isArray(entry.team) || !entry.team.length) throw new Error('An entry needs at least one ubu.');
      // A team plays its first N ubus; a shorter one is filled with generated ubus at the tournament's Brawn.
      const own = entry.team.slice(0, teamSize).map(u => ({ dna: u.dna, super: u.super ?? null, ...(u.edition && { edition: u.edition }), ...(u.filled ? { filled: true } : {}) }));
      const fill = own.length < teamSize ? brawnTeam(teamSize - own.length, brawn).map(dna => ({ dna, super: null, filled: true })) : [];
      return { name: entry.name || null, control: entry.control, generated: false, team: [...own, ...fill] };
    });
    while (teams.length < size) {
      const rolled = cpu[teams.length - entries.length];
      const dnas = rolled?.length === teamSize ? rolled : brawnTeam(teamSize, brawn);
      teams.push({ name: null, control: 'cpu', generated: true, team: dnas.map(dna => ({ dna, super: null })) });
    }
    const unnamed = teams.filter(t => !t.name);
    teamNames(unnamed.length, seed, teams.filter(t => t.name).map(t => t.name)).forEach((name, i) => { unnamed[i].name = name; });
    teams.forEach(t => { t.strength = strength(t.team.map(u => u.dna), rules); });
    // Seed 1 is the strongest; ties keep entry order.
    const ranked = teams.map((t, i) => i).sort((a, b) => teams[b].strength - teams[a].strength || a - b);
    ranked.forEach((teamIndex, i) => { teams[teamIndex].seed = i + 1; });
    const bySeed = n => ranked[n - 1];
    const order = seedOrder(size), rounds = [];
    for (let n = size / 2, r = 0; n >= 1; n /= 2, r++) {
      rounds.push(Array.from({ length: n }, (_, i) => ({
        teams: r === 0 ? [bySeed(order[2 * i]), bySeed(order[2 * i + 1])] : [null, null],
        seed: matchSeed(seed, r, i), result: null
      })));
    }
    return { format: FORMAT, physics: M.VERSION, created: now, updated: now, finished: null, seed, size, rules, brain, brawn, mode,
      teams, rounds, champion: null };
  }

  // The round being played: the first with an undecided match, or null once there is a champion.
  function currentRound(t) {
    const r = t.rounds.findIndex(round => round.some(m => !m.result));
    return r < 0 ? null : r;
  }
  // Is a team played by a person (rather than the CPU)?
  const human = (t, team) => t.teams[team].control === 'human';
  // A match ready to decide: both teams known and no result yet. `{ round, index }` addresses a match.
  function pending(t) {
    const r = currentRound(t);
    if (r === null) return [];
    return t.rounds[r].flatMap((m, index) => m.result || m.teams.includes(null) ? [] : [{ round: r, index, human: m.teams.some(team => human(t, team)) }]);
  }
  // Teams still in, in team order.
  function alive(t) {
    const out = new Set(t.rounds.flat().flatMap(m => m.result ? [m.teams[1 - m.result.winner]] : []));
    return t.teams.map((_, i) => i).filter(i => !out.has(i));
  }
  const humansAlive = t => alive(t).filter(i => human(t, i));

  // How a match is set up for the match runner (shared/ububall-sim.js) or a live match: the higher seed on
  // the left. Human-controlled teams have no planner here; a CPU or simmed side plays at the tournament's Brain.
  function matchSetup(t, { round, index }) {
    const m = t.rounds[round][index];
    return { rules: t.rules, seed: m.seed, teams: m.teams.map(team => t.teams[team].team),
      names: m.teams.map(team => t.teams[team].name), cpu: [t.brain, t.brain], human: m.teams.map(team => human(t, team)) };
  }

  // Records a match's result and moves the winner on. `winner` is 0 (left) or 1 (right); `how` is 'played'
  // (by people), 'watched' (CPU teams, live on the rink), 'real' (run in the background) or 'quick'; `replay`
  // is the stored replay's id for a real-engine match.
  const HOW = ['played', 'watched', 'real', 'quick'];
  function record(t, { round, index }, { scores, winner, how, replay = null }, now = Date.now()) {
    const m = t.rounds[round]?.[index];
    if (!m || m.result || m.teams.includes(null)) throw new Error('That match is not waiting for a result.');
    if (winner !== 0 && winner !== 1 || !HOW.includes(how)) throw new Error('Not a match result.');
    m.result = { scores: [...scores], winner, how, replay };
    const team = m.teams[winner];
    if (round + 1 < t.rounds.length) t.rounds[round + 1][index >> 1].teams[index & 1] = team;
    else { t.champion = team; t.finished = now; }
    t.updated = now;
    return t;
  }

  // Decides a match at once with the quick sim.
  function quick(t, at, now) {
    const m = t.rounds[at.round][at.index];
    const q = quickSim({ rules: t.rules, strengths: m.teams.map(team => t.teams[team].strength), seed: m.seed });
    return record(t, at, { scores: q.scores, winner: q.winner, how: 'quick' }, now);
  }
  // Quick-sims every match in the current round with no human team: what an Instant round does as it opens.
  function quickRound(t, now) {
    for (const at of pending(t)) if (!at.human) quick(t, at, now);
    return t;
  }
  // Sim to the end: quick-sims everything left, round by round. Offered once no human team is left;
  // `all` also decides matches with human teams in them.
  function quickToEnd(t, { all = false, stopBeforeFinal = false } = {}, now) {
    const end = t.rounds.length - (stopBeforeFinal ? 1 : 0);
    for (let r = currentRound(t); r !== null && r < end; r = currentRound(t)) {
      const left = pending(t).filter(at => all || !at.human);
      if (!left.length) break;
      for (const at of left) quick(t, at, now);
    }
    return t;
  }

  // How far a team got: 'Champion', 'Runner-up', 'Semifinal', 'Quarterfinal', 'Round of N', or null while still in.
  function placement(t, team) {
    if (t.champion === team) return 'Champion';
    const lost = t.rounds.findIndex(round => round.some(m => m.result && m.teams[1 - m.result.winner] === team));
    if (lost < 0) return null;
    const left = t.rounds.length - lost;
    return left === 1 ? 'Runner-up' : left === 2 ? 'Semifinal' : left === 3 ? 'Quarterfinal' : `Round of ${2 ** left}`;
  }

  // Every replay a tournament holds, to delete with it.
  const replays = t => t.rounds.flat().flatMap(m => m.result?.replay != null ? [m.result.replay] : []);

  const api = { BRAWN, GOAL_SLOPE, TURNS_PER_GOAL, TICKS_PER_TURN, brawnTeam, strength, quickSim, teamNames,
    FORMAT, SIZES, MODES, tournamentRules, seedOrder, create, currentRound, pending, alive, humansAlive, matchSetup,
    record, quick, quickRound, quickToEnd, placement, replays };
  if (node) module.exports = api; else root.ububallTournament = api;
})(globalThis);
