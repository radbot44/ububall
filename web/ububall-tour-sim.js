'use strict';
/* Tour staging: runs a lesson's staged position through the real match physics, headless. Used by the
   tour's side-by-side figures in the browser and by scripts/check-tour.cjs, which checks that every
   drill's demonstrated move still does what its lesson says. See docs/tutorial.md. */
(root => {
  const isNode = typeof module === 'object' && module.exports;
  const P = isNode ? require('../shared/ububall-physics.js') : root.ububallPhysics;
  const M = isNode ? require('../shared/ububall-match.js') : root.ububallMatch;
  const Rules = isNode ? require('../shared/ububall-rules.js') : root.ububallRules;

  // A lesson's rink: a built-in ruleset with these team sizes on this rink (Rules.sized), plus any custom-rules
  // `settings` it changes (for example equalized stats with supers on, as the Supers chapter uses).
  const rulesCache = new Map();
  const merge = (into, from) => { for (const [k, v] of Object.entries(from || {})) { if (v && typeof v === 'object' && !Array.isArray(v)) merge(into[k] ||= {}, v); else into[k] = v; } return into; };
  function rulesFor(rink = {}) {
    const { mode = 'classic', left = 1, right = 1, size = 'small', settings = null } = rink;
    const key = `${mode}:${left}:${right}:${size}:${JSON.stringify(settings)}`;
    if (!rulesCache.has(key)) {
      const base = Rules.sized(mode, { left, right, size, goals: 1 });
      rulesCache.set(key, settings ? Rules.resolve({ defaults: base.defaults, settings: merge(structuredClone(base.settings), settings) }) : base);
    }
    return rulesCache.get(key);
  }
  const layoutOf = rules => Rules.rosterLayout(rules);

  // Every skater neutral (lessons play with equal stats), placed where the lesson puts them. `supers` equips skaters
  // with a super ({ skaterIndex: superId }, ids as in P.SUPERS: 0 Stalwart … 7 Ghost); the rest have none. `stats`
  // gives skaters raw stats ({ skaterIndex: { power: 230, … } }, 0–255, 127 neutral; docs/ububall.md#stats), which
  // only rules with DNA stats (not Classic) use.
  function stageBodies(rules, placed = [], supers = null, stats = null) {
    const L = layoutOf(rules);
    const skaters = Array.from({ length: L.skaters }, (_, i) => ({ stats: stats?.[i] || {}, supers: null, rating: 0, superId: supers?.[i] ?? null }));
    const bodies = M.kickoffBodies(P, rules, skaters, null);
    placed.forEach((spot, i) => {
      if (!spot || !bodies[i]) return;
      const b = bodies[i];
      if (spot.x != null) { b.x = spot.x; b.y = spot.y; } // no x, y: its kickoff spot
      b.vx = spot.vx || 0; b.vy = spot.vy || 0; b.omega = spot.omega || 0;
      if (spot.carded) Object.assign(b, { carded: true, stunned: true }); // sitting out a yellow card
    });
    return bodies;
  }
  // A figure may stage the ball already moving (`vx`, `vy`), even burning (`fire: true`), and last touched by
  // `striker`. Call right after W.startTurn, which stops a settled field and puts the fire out (run() and the
  // mini rinks both do). Drills cannot: the live game starts every lesson at rest.
  function stageMotion(bodies, placed = []) {
    placed.forEach((spot, i) => {
      const b = bodies[i];
      if (!b || !(spot?.fire || spot?.vx || spot?.vy)) return;
      Object.assign(b, { vx: spot.vx || 0, vy: spot.vy || 0 });
      if (spot.fire) Object.assign(b, { onFire: true, fireTicks: 60, pace: Math.hypot(b.vx, b.vy) });
      if (spot.striker != null) { b.striker = spot.striker; b.strikerTeam = bodies[spot.striker].team; b.strikerSlot = bodies[spot.striker].slot ?? spot.striker; }
    });
  }
  const IDLE = Object.freeze({ angle: 0, power: 0, spin: 0, guard: false, superArm: false });
  // Plans in skater order; a missing plan coasts (no launch, no guard).
  function fullPlans(rules, plans = []) {
    const L = layoutOf(rules);
    return Array.from({ length: L.skaters }, (_, i) => ({ ...IDLE, ...(plans[i] || {}) }));
  }

  // What happened in a turn, as the tour's success checks read it. The live game builds the same shape
  // from its own ticks (web/ububall.js, tour host), so a check works on both.
  function newResult() {
    return { goal: null, ticks: 0, saves: [], spinStrikes: 0, snaps: 0, bigShots: 0, ballOnFire: false, ballTouched: [], ballTravel: 0, maxBallSpeed: 0, contacts: [], rims: [], moves: [], pockets: [], ballGaps: [], endX: [], ballEndX: null, goalOnFire: false, maxBallSpin: 0, dazes: [], teams: [], farX: [], supersUsed: [], supersHit: [], stunned: [], bankKept: null, bankBefore: null, endSpeed: [], lastBallSpeed: 0, bankTick: null, cards: [], faceoff: false, warned: [false, false] };
  }
  function observe(result, tick, bodies) {
    const ball = M.ballOf(bodies);
    result.ticks++;
    for (const s of tick.saves || []) result.saves.push({ index: s.index, own: Boolean(s.own), iron: Boolean(s.iron) });
    if (tick.struck) result.spinStrikes++;
    if (tick.snapped) result.snaps++;
    if (tick.big) result.bigShots++;
    if (ball) {
      if (ball.onFire) result.ballOnFire = true;
      const speed = Math.hypot(ball.vx, ball.vy);
      result.maxBallSpeed = Math.max(result.maxBallSpeed, speed);
      result.maxBallSpin = Math.max(result.maxBallSpin, Math.abs(ball.omega || 0));
      // Share of its speed the ball kept through its first bounce off the boards (speed 6 ticks after / just before).
      if (result.bankTick === null && result.contacts.some(c => c.what === 'wall')) { result.bankTick = result.ticks; result.bankBefore = result.lastBallSpeed; }
      if (result.bankTick !== null && result.bankKept === null && result.ticks === result.bankTick + 6) result.bankKept = result.bankBefore ? speed / result.bankBefore : null;
      result.lastBallSpeed = speed;
      result.ballTravel += speed * P.DT;
      if (ball.striker != null && !result.ballTouched.includes(ball.striker)) result.ballTouched.push(ball.striker);
    }
    bodies.forEach((b, i) => {
      if (b.pocketTicks > 0 && !result.pockets.includes(i)) result.pockets.push(i);
      if (b.team >= 0) result.dazes[i] = Math.max(result.dazes[i] || 0, b.daze || 0); // highest daze this turn
      result.teams[i] = b.team;
      result.farX[i] = Math.max(result.farX[i] ?? -Infinity, b.x); // farthest right each body got
      // Supers: which skaters' supers went active (by key), which connected (superHit is cleared when a super ends,
      // so it is caught here tick by tick), and who is knocked out for the next turn.
      if (b.superActive && !result.supersUsed.some(u => u.who === i)) result.supersUsed.push({ who: i, key: b.superActive });
      if (b.superHit && !result.supersHit.includes(i)) result.supersHit.push(i);
      if (b.stunnedNext && !result.stunned.includes(i)) result.stunned.push(i);
    });
    // Where the ball is now, and each skater's gap to it (edge to edge): at the end, where things stopped.
    if (ball) {
      result.endX = bodies.map(b => b.x); result.ballEndX = ball.x; result.endSpeed = bodies.map(b => Math.hypot(b.vx, b.vy));
      result.ballGaps = bodies.map(b => b === ball ? null : Math.hypot(ball.x - b.x, ball.y - b.y) - b.radius - ball.radius);
    }
    if (tick.goal !== null && tick.goal !== undefined) { result.goal = tick.goal; result.goalOnFire = Boolean(ball?.onFire); }
  }

  // Physics hooks (`wall`, `collide`) that note everything the ball touches in `result.contacts`, in order:
  // 'post', 'wall' (the boards), 'net', or a skater's index (a touch lasting several ticks is noted once), and
  // in `result.rims` the skaters that rode a corner in a Rim-Around, and in `result.moves` the ball-control touches
  // ({ what: 'soft' | 'cradle' | 'wrist' | 'trap' | 'snap' | 'iron' | 'plow', who: skater index }, same thresholds the
  // renderer uses), and checks between skaters ({ what: 'check', who: checker, on: the one knocked back }).
  // The live game calls the same hooks from its own (web/ububall.js, tour host).
  function contactRecorder(result, getBodies) {
    const touch = what => { const last = result.contacts.at(-1); if (!last || last.what !== what || result.ticks - last.tick > 3) result.contacts.push({ what, tick: result.ticks }); };
    return {
      wall: (body, velocity, type, nx, ny, rimmed) => {
        if (body.team === -1) touch(type);
        else if (rimmed) { const i = getBodies().indexOf(body); if (!result.rims.includes(i)) result.rims.push(i); }
      },
      collide: contact => {
        const other = contact.a?.team === -1 ? contact.b : contact.b?.team === -1 ? contact.a : null;
        if (!other) {
          // Two skaters: a check (the checker drove into the other harder and knocked it back).
          if (contact.checker && contact.a && contact.b) {
            const bodies = getBodies(), who = bodies.indexOf(contact.checker), on = bodies.indexOf(contact.checker === contact.a ? contact.b : contact.a);
            if (!result.moves.some(m => m.what === 'check' && m.who === who && m.on === on && result.ticks - m.tick <= 3)) result.moves.push({ what: 'check', who, on, tick: result.ticks });
          }
          return;
        }
        const who = getBodies().indexOf(other);
        touch(who);
        const what = contact.selfTrapped ? 'trap' : contact.wristSnapped ? 'wrist' : contact.cradle >= .22 ? 'cradle' : contact.softCarry >= .35 ? 'soft' : null;
        if (what && !result.moves.some(m => m.what === what && m.who === who)) result.moves.push({ what, who, tick: result.ticks });
        if (contact.snapped) result.moves.push({ what: 'snap', who, tick: result.ticks });
        // An Iron contact (a guarding ubu stopping the ball dead: an Iron Save, or a friendly trap of a teammate's
        // ball), or a fireball overpowering (plowing) an ubu that didn't resist it.
        if (contact.iron) result.moves.push({ what: 'iron', who, tick: result.ticks });
        if (contact.plow && !result.moves.some(m => m.what === 'plow' && m.who === who)) result.moves.push({ what: 'plow', who, tick: result.ticks });
      }
    };
  }

  // A lesson may start with a foul warning already given (`fouls`, merged over M.newFouls(): for example
  // { crease: [true, false] } or { corner: 1, cornerTurns: 2 }). Warnings lapse during play as in a match, and
  // the end of the turn calls fouls: `result.cards` (carded skaters), `faceoff` (a corner reset), `warned`.
  const stageFouls = staged => staged ? Object.assign(M.newFouls(), structuredClone(staged)) : null;
  function callFouls(result, W, bodies, fouls, rules) {
    if (!fouls || result.goal !== null) return;
    M.callFouls(W, bodies, fouls, rules);
    result.cards = [...fouls.cards]; result.faceoff = fouls.faceoff; result.warned = [...fouls.crease];
  }

  // A lesson's `lead` is a scripted turn ({ plans: { skaterIndex: plan } }, your ubus included) played before
  // yours: in Pulse, where nothing stops between turns, your turn starts from wherever it froze, still moving.
  // Returns false if the lead scored (a broken lesson).
  function playLead(W, rules, bodies, play, lead) {
    W.startTurn(bodies, fullPlans(rules, Object.assign([], lead.plans)));
    const limit = M.turnTicks(rules);
    for (let t = 1; t <= limit; t++) {
      const tick = M.playTick(W, bodies, play, {}, null, false);
      if (tick.goal !== null) return false;
      if (W.settled(bodies)) break;
    }
    if (!M.timedTurns(rules)) W.stop(bodies);
    return true;
  }

  // Plays one turn from a staged position (after the lesson's `lead`, if any), as long as a turn lasts in its rules
  // (Pulse: one second). `frame` (optional) receives the bodies every `every` ticks.
  function run({ rink, bodies: placed, plans, supers = null, stats = null, fouls: staged = null, lead = null, maxTicks = 2400, frame = null, every = 2 }) {
    const rules = rulesFor(rink), W = M.physics(P, rules), L = layoutOf(rules);
    const bodies = stageBodies(rules, placed, supers, stats), result = newResult(), fx = contactRecorder(result, () => bodies);
    const play = M.newPlay(null, L.skaters), fouls = stageFouls(staged);
    if (lead) {
      if (!playLead(W, rules, bodies, play, lead)) throw new Error('A lesson lead-in scored.');
    }
    W.startTurn(bodies, fullPlans(rules, plans));
    if (!lead) stageMotion(bodies, placed);
    maxTicks = Math.min(maxTicks, M.turnTicks(rules));
    frame?.(bodies, 0);
    for (let t = 1; t <= maxTicks; t++) {
      const tick = M.playTick(W, bodies, play, fx, null, false);
      if (fouls) M.lapseFouls(W, bodies, fouls);
      observe(result, tick, bodies);
      if (frame && (t % every === 0)) frame(bodies, t);
      if (result.goal !== null || W.settled(bodies)) { frame?.(bodies, t); break; }
    }
    callFouls(result, W, bodies, fouls, rules);
    return { result, bodies, rules };
  }

  // Success checks: a drill names one or more of these in `success`, or gives its own function of the result.
  // `result` is newResult() filled in by the turn, plus `plans` (every skater's plan) and `you` (your skaters).
  const CHECKS = {
    goal: r => r.goal === 0,
    'no-goal-against': r => r.goal !== 1,
    save: r => r.saves.some(s => !s.own) && r.goal !== 1,
    'spin-strike': r => r.spinStrikes > 0,
    // One of your ubus Snapped the ball: a one-timer off a teammate's pass, or off its own bank (Wall Give-and-Go).
    snap: r => r.moves.some(m => m.what === 'snap' && r.you.includes(m.who)),
    fire: r => r.ballOnFire,
    guarded: r => r.plans.some((p, i) => r.you.includes(i) && p?.guard),
    // One of your ubus rode a corner in a Rim-Around.
    rim: r => r.rims.some(i => r.you.includes(i)),
    // One of your ubus touched the ball.
    touched: r => r.contacts.some(c => r.you.includes(c.what)),
    // None of your ubus touched the ball.
    untouched: r => !r.contacts.some(c => r.you.includes(c.what)),
    // Ball control (Soft Touch, Cradle Cut, Wrist Snap) by one of your ubus, and a Pocket Orbit launch.
    soft: r => r.moves.some(m => m.what === 'soft' && r.you.includes(m.who)),
    cradle: r => r.moves.some(m => m.what === 'cradle' && r.you.includes(m.who)),
    wrist: r => r.moves.some(m => m.what === 'wrist' && r.you.includes(m.who)),
    pocket: r => r.pockets.some(i => r.you.includes(i)),
    // When play stopped, the ball was still on one of your ubus (within 20 units, edge to edge).
    kept: r => r.you.some(i => r.ballGaps[i] != null && r.ballGaps[i] <= 20),
    // When play stopped, the ball was nearer the right-hand goal than your ubus (lessons put you on the left team).
    'ball-ahead': r => r.ballEndX != null && r.you.every(i => r.ballEndX > r.endX[i]),
    // An Iron Save by one of your ubus (a guarding ubu stopped the other team's ball dead), and an Iron contact of any
    // kind by one of yours (an Iron Save or a friendly trap of a teammate's ball).
    'iron-save': r => r.saves.some(s => s.iron && !s.own && r.you.includes(s.index)),
    iron: r => r.moves.some(m => m.what === 'iron' && r.you.includes(m.who)),
    // A fireball overpowered one of your ubus.
    plowed: r => r.moves.some(m => m.what === 'plow' && r.you.includes(m.who)),
    // One of your ubus checked an opponent, and an opponent ended up dazed enough to slow its next launch (over 15%).
    checked: r => r.moves.some(m => m.what === 'check' && r.you.includes(m.who) && r.teams[m.on] !== r.teams[m.who]),
    dazed: r => r.dazes.some((d, i) => d > .15 && r.teams[i] !== r.teams[r.you[0]]),
    // No opponent touched the ball.
    'opponent-off-ball': r => !r.contacts.some(c => typeof c.what === 'number' && r.teams[c.what] !== r.teams[r.you[0]]),
    // One of your ubus used its super, and its super connected (see docs/ububall.md#refunds for what counts).
    'super-used': r => r.supersUsed.some(u => r.you.includes(u.who)),
    'super-hit': r => r.supersHit.some(i => r.you.includes(i)),
    // An opponent is knocked out (stunned) for the next turn.
    'knocked-out': r => r.stunned.some(i => r.teams[i] !== r.teams[r.you[0]]),
    // Fouls (a lesson staged with a warning): none of your team was yellow-carded, and the ball was not reset
    // from a stalled corner.
    'not-carded': r => !r.cards.some(i => r.teams[i] === r.teams[r.you[0]]),
    'no-corner-reset': r => !r.faceoff,
    // Scored while the ball was burning (a FIREBALL! goal).
    fireball: r => r.goal === 0 && r.goalOnFire,
    // The ball came off the boards (or a post) before it went in.
    banked: r => r.goal === 0 && r.contacts.some(c => c.what === 'wall' || c.what === 'post')
  };
  const passes = (step, result) => [].concat(step.success || 'goal').every(c => {
    const check = typeof c === 'function' ? c : CHECKS[c];
    if (!check) throw new Error(`Unknown tour check: ${c}`);
    return check(result);
  });
  // A drill's plans for one turn: its scripted plans (teammates, opponents) with `yours` for your ubus.
  function drillPlans(step, yours) {
    const plans = [];
    for (const [i, p] of Object.entries(step.plans || {})) plans[i] = p;
    (step.you || [0]).forEach((i, k) => { plans[i] = yours?.[k] ?? null; });
    return plans;
  }
  // Plays a drill's demonstration headlessly: what scripts/check-tour.cjs verifies.
  function demoResult(step) {
    const plans = drillPlans(step, step.demo);
    const { result } = run({ rink: step.rink, bodies: step.bodies, plans, supers: step.supers, fouls: step.fouls, lead: step.lead });
    return { ...result, plans, you: step.you || [0] };
  }

  const api = { playLead, stageFouls, callFouls, stageMotion, CHECKS, passes, drillPlans, demoResult, contactRecorder, rulesFor, layoutOf, stageBodies, fullPlans, newResult, observe, run, IDLE };
  if (isNode) module.exports = api; else root.ububallTourSim = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
