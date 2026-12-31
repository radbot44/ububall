/* Headless matches: two CPU-planned teams play a whole match through the real rules, with no rendering.
   Used by tournaments (background "Real" sims) and the CPU benchmark scripts. See docs/tournaments.md. */
(function(root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const P = node ? require('./ububall-physics.js') : root.ububallPhysics;
  const M = node ? require('./ububall-match.js') : root.ububallMatch;
  const U = node ? require('./ubu.js') : root.ubu;
  const R = node ? require('./ububall-replay.js') : root.ububallReplay;
  const C = node ? require('./ububall-cpu.js') : root.ububallCPU;

  // A safety stop for rules that never end on their own; a capped match has no winner.
  const MAX_TURNS = 600;
  // Turns of history the harder levels learn from, as in a local match.
  const HISTORY = 32;

  // An ubu as a kickoff skater. `entry` is { dna, super } (a DNA code and an equipped super id, as replays
  // store them; super defaults to the ubu's first, as in a local match), or a ready skater
  // { stats, supers, superId, rating, personality } for experiments with made-up stats.
  function skaterOf(entry, rules) {
    if (!entry.dna) return { ...entry, stats: M.equalStats(rules) ? {} : entry.stats || {} };
    const model = U.decode(U.fromCode(entry.dna));
    return {
      stats: M.equalStats(rules) ? {} : model.stats,
      supers: model.supers,
      superId: entry.super ?? model.supers[0] % 8,
      rating: model.rating,
      personality: model.personality
    };
  }

  function kickoff(rules, skaters, previous) {
    const bodies = M.kickoffBodies(P, rules, skaters, previous);
    skaters.forEach((s, i) => { if (s.personality) bodies[i].personality = s.personality; });
    return bodies;
  }

  // Per-turn, per-team planner seed: different every turn and for each side, fixed by the match seed.
  function turnSeed(seed, turn, team) {
    return (seed ^ Math.imul(turn, 2654435761) ^ Math.imul(team + 1, 0x85ebca6b)) >>> 0;
  }

  // A side's planner: a CPU level name, a planner config ({ level, nnModel, ... }), or a function
  // (state, team, seed, history) => plans (or Promise<plans> for stepAsync / playAsync).
  function planner(side) {
    if (typeof side === 'function') return side;
    const config = typeof side === 'string' ? { level: side } : { level: 'medium', ...side };
    return (state, team, seed, history) => C.plan(state, team, { ...config, seed, ...(history.length ? { history } : {}) }).plans;
  }

  // A match ready to play turn by turn, so a worker can stop between turns.
  //   teams:  [left entries, right entries], in kickoff order (see skaterOf)
  //   cpu:    [left, right] planners (see planner)
  //   seed:   32-bit match seed; with the same inputs, the same match is played again
  //   record: { names } to keep a replay (names are [left, right]); omit for none
  //   onTurn: (turn, state) after each turn resolves, before any kickoff; turn is resolveTurn's replay
  function create({ rules, teams, cpu = ['medium', 'medium'], seed = 1, record = null, maxTurns = MAX_TURNS, onTurn = null }) {
    M.checkRules(rules);
    const layout = M.rosterLayout(rules);
    if (teams[0].length !== layout.counts[0] || teams[1].length !== layout.counts[1]) throw new Error('Roster does not match match rules.');
    const skaters = [...teams[0], ...teams[1]].map(entry => skaterOf(entry, rules));
    const plan = cpu.map(planner);
    let state = {
      version: M.VERSION, rules, bodies: kickoff(rules, skaters, null), stats: skaters.map(s => s.stats),
      play: M.newPlay({}, layout.skaters), scores: [0, 0], turn: 1, roundTurns: 0, fouls: M.newFouls(), clock: 0, overtime: null,
      phase: 'plan', winner: null
    };
    const history = [];
    const replay = record ? R.create({
      rules, names: record.names,
      ubus: state.bodies.slice(0, layout.skaters).map((b, i) => {
        const slot = i < layout.counts[0] ? teams[0][i] : teams[1][i - layout.counts[0]];
        return { dna: slot.dna, super: b.equippedSuper?.id ?? null, ...(slot.edition && { edition: slot.edition }) };
      })
    }) : null;
    let turns = 0;
    const over = () => state.phase === 'over' || turns >= maxTurns;

    function applyMoves(moves) {
      const entry = replay && R.addTurn(replay, { turn: state.turn, scores: state.scores, fouls: state.fouls, bodies: state.bodies, plans: moves, clock: state.clock, overtime: state.overtime });
      history.push({ roundTurns: state.roundTurns || 0, bodies: state.bodies.map(b => ({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, meter: b.meter, stunned: b.stunned, carded: b.carded })), plans: moves });
      if (history.length > HISTORY) history.shift();
      const result = M.resolveTurn(P, state, moves, { effects: false });
      const r = result.replay;
      state = result.state;
      turns++;
      // The replay keeps the moves exactly as the turn played them (resolveTurn normalises their angles).
      if (entry) Object.assign(entry, {
        plans: r.plans.map(p => ({ angle: p.angle, power: p.power, spin: p.spin || 0, superArm: Boolean(p.superArm), guard: Boolean(p.guard) })),
        ticks: r.ticks,
        cards: [...(state.fouls.cards || [])],
        saves: r.saves.map(s => ({ tick: s.tick, index: s.index, own: s.own, iron: Boolean(s.iron) })),
        stops: r.stops.map(s => ({ ...s })),
        goal: r.goal === null ? null : { team: r.goal, label: r.label, scorer: r.label === 'OWN GOAL' ? null : r.scorer, assist: r.assist }
      });
      if (onTurn) onTurn(r, state);
      // A goal restarts from kickoff, carrying meters, stuns and penalties (the turn already cleared fouls).
      if (state.phase === 'goal') {
        state.bodies = kickoff(rules, skaters, state.bodies);
        state.phase = 'plan';
      }
      if (replay && over() && state.phase === 'over') replay.final = { scores: [...state.scores], winner: state.winner };
      return !over();
    }

    function step() {
      if (over()) return false;
      const moves = [0, 1].flatMap(team => plan[team](state, team, turnSeed(seed, state.turn, team), history));
      return applyMoves(moves);
    }

    // Plans both teams concurrently (such as across two Web Workers) from the same turn snapshot and seeds.
    async function stepAsync() {
      if (over()) return false;
      const turnState = state, turnHistory = history.slice();
      const [m0, m1] = await Promise.all([0, 1].map(team =>
        plan[team](turnState, team, turnSeed(seed, turnState.turn, team), turnHistory)
      ));
      if (!Array.isArray(m0) || !Array.isArray(m1)) return false;
      return applyMoves([...m0, ...m1]);
    }

    function result() {
      return { scores: [...state.scores], winner: state.phase === 'over' ? state.winner : null, turns, capped: state.phase !== 'over', replay };
    }

    return { step, stepAsync, result, get state() { return state; }, get done() { return over(); } };
  }

  // A whole match at once.
  function play(options) {
    const match = create(options);
    while (match.step());
    return match.result();
  }

  async function playAsync(options) {
    const match = create(options);
    while (await match.stepAsync());
    return match.result();
  }

  const api = { MAX_TURNS, create, play, playAsync, turnSeed };
  if (node) module.exports = api; else root.ububallSim = api;
})(globalThis);
