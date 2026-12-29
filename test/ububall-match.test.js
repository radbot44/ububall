'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../shared/ububall-match.js');
const Rules = require('../shared/ububall-rules.js');
const P = require('../shared/ububall-physics.js');
const ubu = require('../shared/ubu.js');
const rarity = require('../shared/rarity.js');
const { MatchRoom, HANDOFF_MS, SIDE_GONE_MS } = require('../server/ububall-room.js');
const { createOnlineSubmission, onlineRetryDelay } = require('../web/ububall-online.js');

const idle = () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false });
const PLAY_KEYS = new Set(Object.keys(M.newPlay()));

function pulseState(mode) {
  const bodies = P.kickoff();
  bodies.slice(0, 6).forEach(b => { M.applyStats(P, b, {}, Rules.builtIn(mode)); b.meter = 0; });
  return { version: M.VERSION, rules: Rules.builtIn(mode), bodies, stats: [], scores: [0, 0], turn: 1, play: M.newPlay() };
}

test('changing rules between turns preserves motion and relocates ownership by team slot', () => {
  const state = pulseState('pulse');
  state.tally = M.newTally();
  state.tally.goals[4] = 2;
  state.scores[1] = 2;
  state.play.last = 4;
  state.play.credit = { 4: 1 };
  state.play.lastPass = { from: 5, to: 4 };
  state.fouls = { ...M.newFouls(), cards: [4] };
  Object.assign(state.bodies[4], { meter: 77, vx: 131 });
  state.bodies[6].vy = -120;
  const original = structuredClone(state);
  const skaters = Array.from({ length: 7 }, () => ({ stats: {} }));
  const rules = Rules.sized('standard', { left: 5, right: 2, size: 'large' });
  const next = M.reconfigure(P, state, rules, skaters);
  assert.deepEqual(state, original);
  assert.equal(next.bodies[6].vx, 131);
  assert.equal(next.bodies[6].meter, 77);
  assert.equal(next.bodies[7].vy, -120);
  assert.equal(next.bodies[7].x, M.physics(P, rules).rink.cx);
  assert.equal(next.play.last, 6);
  assert.equal(next.play.lastPass, null);
  assert.deepEqual(next.play.credit, { 6: 1 });
  assert.deepEqual(next.fouls.cards, [6]);
  assert.equal(next.tally.goals[6], 2);
  assert.deepEqual(next.scores, [0, 2]);
  assert.equal(next.turn, state.turn);
  const again = M.reconfigure(P, next, state.rules, skaters.slice(0, 6));
  assert.equal(again.play.last, 4);
  assert.equal(again.bodies[4].x, state.bodies[4].x);
  const turn = () => M.resolveTurn(P, again, Array.from({ length: 6 }, idle));
  assert.deepEqual(turn(), turn());
});

function shotState(ball, place = {}, extra = {}) {
  const bodies = P.kickoff();
  bodies.slice(0, 6).forEach(b => { P.applyStats(b); b.meter = 0; });
  Object.assign(bodies[6], ball);
  for (const [i, at] of Object.entries(place)) Object.assign(bodies[i], at);
  const playIn = extra.play ? { ...extra.play } : {}, rest = {};
  for (const [k, v] of Object.entries(extra)) {
    if (k === 'play') continue;
    if (PLAY_KEYS.has(k)) playIn[k] = v;
    else rest[k] = v;
  }
  return { version: M.VERSION, rules: Rules.builtIn('standard'), bodies, stats: [], scores: [0, 0], turn: 1, play: M.newPlay(playIn), ...rest };
}

function foulTurn(fouls, place, ball = { x: 500, y: 300 }) {
  const bodies = P.kickoff();
  bodies.slice(0, 6).forEach(b => { P.applyStats(b); b.meter = 100; });
  Object.assign(bodies[6], ball);
  for (const [i, at] of Object.entries(place)) Object.assign(bodies[i], at);
  fouls.deadTurns = null; // each call is a fresh position, not a ball left where it was
  M.finishTurn(P, bodies, [], [0, 0], null, Rules.builtIn('standard'), {}, fouls);
  return bodies;
}

test('network move validation rejects forged state and non-finite or out-of-range moves', () => {
  const moves = () => Array.from({ length: 3 }, () => ({ angle: 0, power: .5, spin: 0, superArm: false, guard: false }));
  assert.equal(M.validatePlans(moves()).length, 3);
  for (const patch of [{ power: 2 }, { spin: NaN }, { angle: Infinity }, { meter: 100 }, { superArm: 1 }, { guard: undefined }]) {
    const input = moves();
    Object.assign(input[0], patch);
    assert.throws(() => M.validatePlans(input));
  }
  assert.throws(() => M.validatePlans([]));
  const guarded = moves();
  Object.assign(guarded[0], { guard: true, spin: .5 });
  assert.deepEqual(M.validatePlans(guarded)[0], { angle: 0, power: .5, spin: .5, superArm: false, guard: true });
});

test('private drafts, turn locking, disconnect pause and latest-draft Blitz expiry', () => {
  const room = new MatchRoom('host', 'blitz', true); room.join('guest', true);
  room.connect('host', 0); room.connect('guest', 0); room.beginPlanning(0);
  const moves = Array.from({ length: 3 }, () => ({ angle: 0, power: .8, spin: 0, superArm: false, guard: false }));
  room.submit('host', 1, moves, false, 1000);
  const guestView = room.view('guest');
  assert.equal(guestView.moves[0].power, 0);
  assert.equal(guestView.physicsVersion, P.VERSION);
  assert.equal(room.watchView().physicsVersion, P.VERSION);
  assert.equal(room.watchView().version, room.state.version);
  assert.throws(() => room.view('stranger'));
  room.disconnect('guest', 2000); assert.equal(room.state.remaining, 3000);
  assert.equal(room.takeTurn(50000), null);
  room.connect('guest', 50000); assert.equal(room.state.deadline, 53000);
  assert.equal(room.takeTurn(52999), null);
  const turn = room.takeTurn(53000); assert.equal(turn[0].power, .8); assert.equal(turn[3].power, 0);
  assert.equal(room.takeTurn(53001), null);
  assert.throws(() => room.submit('host', 1, moves, true, 53001));
});

test('a 1v1 with nobody in it stops its clock and schedules nothing until someone is back', () => {
  const room = new MatchRoom('host', 'blitz', true); room.join('guest', true);
  room.readyPair([null, null]);
  room.connect('host', 0); room.connect('guest', 0); room.advance(0);
  const asleep = () => assert.deepEqual([room.state.phase, room.state.deadline, room.state.pauseEnds], ['plan', null, null]);
  // One leaves after the other, with different pauses left.
  room.disconnect('guest', 1000); room.disconnect('host', 11000); asleep();
  room.advance(500000); asleep(); assert.equal(room.state.turn, 1);
  // The clock takes over for whoever returns, as the other has no pause left, and stops again when they give up too.
  room.connect('host', 600000); assert.equal(room.state.deadline, 604000);
  room.disconnect('host', 601000); asleep(); assert.equal(room.state.remaining, 3000);
  // The same goes for leaving while a turn plays.
  room.connect('host', 700000); room.advance(703000); assert.equal(room.state.phase, 'resolving');
  room.disconnect('host', 703100); room.advance(room.state.playUntil); asleep();
});

test('Blitz disconnect pause budget is capped at 60s per player per game', () => {
  const room = new MatchRoom('host', 'blitz', true); room.join('guest', true);
  room.readyPair([null, null]);
  room.connect('host', 0); room.connect('guest', 0); room.advance(0);
  assert.equal(room.state.deadline, 5000);
  room.disconnect('guest', 1000);
  assert.equal(room.state.remaining, 4000);
  assert.equal(room.state.deadline, null);
  assert.equal(room.state.pauseEnds, 61000);
  assert.equal(room.view('host').planOpen, false);
  room.connect('guest', 41000);
  assert.equal(room.state.deadline, 45000);
  assert.equal(room.state.pauseUsed[1], 40000);
  room.disconnect('guest', 42000);
  assert.equal(room.state.remaining, 3000);
  assert.equal(room.state.pauseEnds, 62000);
  room.advance(61999);
  assert.equal(room.state.deadline, null);
  room.advance(62000);
  assert.equal(room.state.deadline, 65000);
  assert.equal(room.state.remaining, null);
  assert.equal(room.view('host').planOpen, true);
  const moves = Array.from({ length: 3 }, () => ({ angle: 0, power: 0.5, spin: 0, superArm: false, guard: false }));
  room.submit('host', 1, moves, false, 63000);
  room.advance(65000);
  assert.equal(room.state.phase, 'resolving');
  assert.equal(room.state.turn, 2);
});

test('changing rules restarts instant play before launch and rejects stale editors and locked turns', () => {
  const room = new MatchRoom('host', 'standard', true); room.join('guest', true); room.readyPair([null, null]);
  room.connect('host', 1000); room.connect('guest', 1000); room.advance(1000);
  const roster = structuredClone(room.state.rosters);
  room.changeRules('guest', 'classic-pulse-blitz', 0); room.advance(2000);
  assert.deepEqual(room.state.game.rules, Rules.builtIn('classic-pulse-blitz')); assert.equal(room.state.turn, 1);
  assert.equal(room.state.deadline, 7000); assert.deepEqual(room.state.rosters, roster);
  assert.ok(room.state.game.bodies.slice(0, 6).every(body => body.equippedSuper === null));
  assert.throws(() => room.changeRules('stranger', 'standard', 1), /Not a match player/);
  assert.throws(() => room.changeRules('host', 'standard', 0), /game changed/);
  const moves = Array.from({ length: 3 }, () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false }));
  room.submit('host', 1, moves, true, 2100);
  assert.equal(room.view('guest').canChangeRules, false);
  assert.throws(() => room.changeRules('guest', 'standard', 1), /before the first launch/);
  room.submit('guest', 1, moves, true, 2200); room.advance(2200);
  assert.throws(() => room.changeRules('host', 'standard', 1), /before the first launch/);
});

test('room submissions use the same super eligibility as turn resolution', () => {
  const room = new MatchRoom('host', 'standard', true); room.join('guest', true); room.readyPair([null, null]);
  room.connect('host', 0); room.connect('guest', 0); room.advance(0);
  const { game } = room.state, moves = M.idlePlans(3);
  moves[0].superArm = true;
  // Use a different threshold in the game snapshot to distinguish it from the lobby preset.
  game.rules = Rules.resolve({ settings: { supers: { meter: { threshold: 70 } } } });
  game.bodies[0].meter = 100;
  game.bodies[0].carded = true;
  assert.throws(() => room.submit('host', 1, moves, true, 1), /Super unavailable/);
  game.bodies[0].carded = false;
  game.bodies[0].meter = 70;
  room.submit('host', 1, moves, true, 2);
  room.submit('guest', 1, M.idlePlans(3), true, 2);
  room.advance(2);
  assert.equal(room.state.replay.plans[0].superArm, true);
});

test('forfeit requires a seated connected claimant and sixty disconnected seconds', () => {
  const room = new MatchRoom('host', 'classic'); room.join('guest', true); room.connect('host', 0); room.connect('guest', 0);
  room.disconnect('guest', 100);
  assert.throws(() => room.claimForfeit('host', 60099));
  assert.throws(() => room.claimForfeit('stranger', 60100));
  room.claimForfeit('host', 60100);
  assert.equal(room.state.winner, 0);
});

test('MatchRoom advance drives full lifecycle from lobby to resolving and next turn planning', () => {
  const room = new MatchRoom('host', 'standard', true);
  room.join('guest', true);
  room.connect('host', 1000);
  room.connect('guest', 1000);
  assert.equal(room.state.phase, 'lobby');
  const hostSupers = room.state.guestTeams[0].map(e => ubu.decode(ubu.fromCode(e.dna)).supers[0] % 8);
  const guestSupers = room.state.guestTeams[1].map(e => ubu.decode(ubu.fromCode(e.dna)).supers[0] % 8);
  room.selectTeam('host', room.state.guestTeams[0], hostSupers);
  room.advance(1000);
  assert.equal(room.state.phase, 'lobby');
  assert.equal(room.view('guest').rosters[0], null);
  assert.ok(Array.isArray(room.view('host').rosters[0]));
  room.selectTeam('guest', room.state.guestTeams[1], guestSupers);
  room.advance(1000);
  assert.equal(room.state.phase, 'plan');
  assert.equal(room.state.turn, 1);
  assert.ok(room.state.game);
  assert.equal(room.view('guest').rosters[0].length, 3);
  assert.equal('serial' in room.view('guest').rosters[0][0], false);
  const moves = () => Array.from({ length: 3 }, () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false }));
  const launched = moves(); launched[0] = { angle: 1, power: 0.3, spin: 0.2, superArm: false, guard: false };
  room.submit('host', 1, launched, true, 1100);
  room.advance(1100);
  assert.equal(room.state.phase, 'plan');
  assert.equal(room.state.locked[0], true);
  const guarded = moves(); guarded[1] = { angle: 2, power: 0.5, spin: 0, superArm: false, guard: true };
  room.submit('guest', 1, guarded, true, 1200);
  room.advance(1200);
  assert.equal(room.state.phase, 'resolving');
  assert.ok(room.state.replay);
  assert.ok(room.state.playUntil > 1200);
  assert.equal(room.state.turn, 2);
  room.advance(room.state.playUntil - 1);
  assert.equal(room.state.phase, 'resolving');
  room.advance(room.state.playUntil);
  assert.equal(room.state.phase, 'plan');
  assert.equal(room.state.locked[0], false);
  assert.equal(room.state.locked[1], false);
  assert.equal(room.state.replay, null);
  assert.deepEqual(room.state.drafts[1].map(p => p.guard), [false, true, false]);
  assert.equal(room.state.drafts[1][1].power, 0.5);
  assert.deepEqual(room.state.drafts[0].map(p => p.guard), [false, false, false]);
  assert.deepEqual(room.state.drafts[0].map(p => p.power), [0, 0, 0]);
});

test('authoritative resolution is repeatable, immutable, bounded and serializable', () => {
  const bodies = P.kickoff(); bodies.slice(0, 6).forEach(b => { P.applyStats(b); b.meter = 0; });
  const state = { version: M.VERSION, rules: Rules.builtIn('standard'), bodies, stats: Array.from({ length: 6 }, () => ({})), scores: [0, 0], turn: 1 };
  const moves = Array.from({ length: 6 }, (_, i) => ({ angle: i < 3 ? 0 : Math.PI, power: .8, spin: .3, superArm: false, guard: false }));
  const original = structuredClone(state), first = M.resolveTurn(P, state, moves);
  assert.deepEqual(state, original); assert.deepEqual(first, M.resolveTurn(P, state, moves));
  assert.ok(first.replay.ticks <= 2880); assert.equal(first.replay.initialBodies.length, 7);
  assert.equal(first.state.turn, 2); assert.doesNotThrow(() => JSON.stringify(first));
  moves[0].superArm = true; assert.throws(() => M.resolveTurn(P, state, moves));
});

test('online goal replays wait for either player and protect the first cycle', () => {
  const room = new MatchRoom('host', 'classic', true);
  room.join('guest', true);
  room.connect('host', 0);
  room.connect('guest', 0);
  for (const owner of ['host', 'guest']) {
    const team = room.guestTeam(owner);
    room.selectTeam(owner, team, team.map(entry => ubu.decode(ubu.fromCode(entry.dna)).supers[0] % 8));
  }
  for (const [start, scores, afterSkip] of [[1000, [0, 0], 'plan'], [20000, [4, 0], 'over']]) {
    const bodies = P.kickoff();
    Object.assign(bodies[6], { x: 959, y: 300, vx: 400 });
    Object.assign(room.state, {
      phase: 'plan', turn: 1, locked: [true, true],
      game: { version: M.VERSION, rules: Rules.builtIn('classic'), bodies, stats: [], scores, turn: 1 }
    });
    room.advance(start);
    assert.equal(room.state.replay.goal, 0);
    assert.equal(room.state.playUntil, null);
    const requestedAt = start + (afterSkip === 'over' ? 10000 : 2000);
    room.advance(requestedAt);
    assert.equal(room.state.phase, 'resolving');
    assert.throws(() => room.skipReplay('stranger', start, requestedAt));
    room.skipReplay('host', start - 1, requestedAt);
    assert.equal(room.state.playUntil, null);
    room.skipReplay('guest', start, requestedAt);
    const cycleEnd = room.state.playUntil;
    if (afterSkip === 'plan') {
      assert.ok(cycleEnd > requestedAt);
      room.advance(cycleEnd - 1);
      assert.equal(room.state.phase, 'resolving');
    } else {
      assert.equal(cycleEnd, requestedAt);
    }
    room.advance(cycleEnd);
    assert.equal(room.state.phase, afterSkip);
  }
});

test('resolving a turn without presentation effects gives the same match state', () => {
  const moves = Array.from({ length: 6 }, (_, i) => ({ angle: i < 3 ? 0 : Math.PI, power: 1, spin: .6, superArm: false, guard: false }));
  const state = shotState({ x: 343, y: 300 }, { 0: { x: 300, y: 300 } });
  const full = M.resolveTurn(P, state, moves), fast = M.resolveTurn(P, state, moves, { effects: false });
  assert.deepEqual(fast.state, full.state); assert.equal(fast.replay.goal, full.replay.goal);
  assert.ok(full.replay.stops.length > 0); assert.deepEqual(fast.replay.stops, []); assert.equal(fast.replay.initialBodies, null);
});

test('Classic, Pulse, and Blitz combine independently, carry Pulse momentum, and award victory once', () => {
  assert.equal(M.MODES.length, 8);
  assert.ok(['standard', 'classic', 'blitz', 'pulse', 'classic-pulse', 'classic-blitz', 'pulse-blitz', 'classic-pulse-blitz'].every(m => M.MODES.includes(m)));
  assert.throws(() => M.rule('blitz-pulse', 'pulse'));
  assert.equal(M.planningMilliseconds(Rules.builtIn('blitz')), 5000);
  assert.equal(M.planningMilliseconds(Rules.builtIn('classic-pulse')), null);
  assert.equal(M.turnTicks(Rules.builtIn('standard')), 2880);
  assert.equal(M.turnTicks(Rules.builtIn('classic-pulse')), 240);
  const a = {}, b = {};
  M.applyStats(P, a, { impulse: 200 }, Rules.builtIn('blitz'));
  M.applyStats(P, b, { impulse: 200 }, Rules.builtIn('classic-pulse'));
  assert.ok(a.impulse > P.IMPULSE);
  assert.equal(b.impulse, P.IMPULSE);

  // Pulse carries momentum across 1s turns while standard stops
  const moves = Array.from({ length: 6 }, idle); moves[1] = { ...idle(), power: .5 };
  const start = pulseState('pulse'); start.bodies[4].y = 500;
  const pulse = M.resolveTurn(P, start, moves);
  assert.equal(pulse.replay.ticks, 240);
  assert.ok(pulse.state.bodies[1].vx > 100);
  const coast = M.resolveTurn(P, pulse.state, Array.from({ length: 6 }, idle));
  assert.ok(coast.state.bodies[1].x > pulse.state.bodies[1].x + 50);

  // Goal at 4-0 awards victory once
  const bodies = P.kickoff(); bodies.slice(0, 6).forEach(u => { P.applyStats(u); u.meter = 0; });
  Object.assign(bodies[6], { x: 959, y: 300, vx: 400 });
  const win = M.resolveTurn(P, { version: M.VERSION, rules: Rules.builtIn('classic'), bodies, stats: [], scores: [4, 0], turn: 4 }, Array.from({ length: 6 }, idle));
  assert.equal(win.state.winner, 0);
  assert.deepEqual(win.state.scores, [5, 0]);
  assert.equal(win.state.phase, 'over');
  assert.ok(win.state.bodies.slice(0, 6).every(u => u.meter === 0));
});

test('search horizon snapshots preserve partial motion and active supers without issuing end-of-turn fouls', () => {
  const state = pulseState('standard');
  Object.assign(state.bodies[0], { x: 90, y: 255 });
  Object.assign(state.bodies[1], { x: 90, y: 345 });
  const moves = Array.from({ length: 6 }, idle);
  moves[2] = { ...idle(), angle: 0, power: 1 };
  const interim = M.resolveTurn(P, state, moves, { effects: false, ticks: 480, preservePartial: true });
  const forcedEnd = M.resolveTurn(P, state, moves, { effects: false, ticks: 480 });
  assert.equal(interim.replay.ticks, 480);
  assert.equal(interim.state.turn, state.turn);
  assert.ok(Math.hypot(interim.state.bodies[2].vx, interim.state.bodies[2].vy) > 10);
  assert.deepEqual(interim.state.fouls.crease, [false, false]);
  assert.equal(forcedEnd.state.turn, state.turn + 1);
  assert.equal(forcedEnd.state.bodies[2].vx, 0);
  assert.equal(forcedEnd.state.fouls.crease[0], true);

  const pState = pulseState('pulse');
  Object.assign(pState.bodies[2], { equippedSuper: P.SUPERS[5], superActive: 'colossus', superTicks: 600 });
  P.syncEffectiveStats(pState.bodies[2]);
  const pInterim = M.resolveTurn(P, pState, moves, { effects: false, ticks: 120, preservePartial: true });
  assert.equal(pInterim.state.turn, pState.turn);
  assert.equal(pInterim.state.bodies[2].superActive, 'colossus');
  assert.equal(pInterim.state.bodies[2].superTicks, 480);
  const pComplete = M.resolveTurn(P, pState, moves, { effects: false, ticks: 480, preservePartial: true });
  assert.equal(pComplete.replay.ticks, 240);
  assert.equal(pComplete.state.turn, pState.turn + 1);
  assert.equal(pComplete.state.bodies[2].superTicks, 360);
});

test('quick-start friends matches, rematch agreement, and lobby leave/concede rules', () => {
  // Quick-start begins on connect and reuses teams on rematch
  const qRoom = new MatchRoom('host', 'standard', true);
  qRoom.join('friend', true);
  qRoom.readyPair([null, null]);
  qRoom.connect('host', 1000); qRoom.advance(1000);
  assert.equal(qRoom.state.phase, 'lobby');
  qRoom.connect('friend', 1100); qRoom.advance(1100);
  assert.equal(qRoom.state.phase, 'plan');
  const rosters = structuredClone(qRoom.state.rosters);
  qRoom.disconnect('friend', 1200);
  qRoom.claimForfeit('host', 61200);
  qRoom.connect('friend', 61300);
  qRoom.rematch('host', 61300); qRoom.rematch('friend', 61300); qRoom.advance(64299);
  assert.equal(qRoom.state.phase, 'over');
  qRoom.advance(64300);
  assert.equal(qRoom.state.phase, 'plan');
  assert.deepEqual(qRoom.state.rosters, rosters);

  // Lobby unready/leave frees seat; mid-match leave concedes and blocks rematch
  const room = new MatchRoom('host', 'standard', true);
  const supers = i => room.state.guestTeams[i].map(e => ubu.decode(ubu.fromCode(e.dna)).supers[0] % 8);
  room.join('guest', true); room.connect('host', 0); room.connect('guest', 0);
  assert.throws(() => room.rematch('host', 0));
  room.selectTeam('host', room.state.guestTeams[0], supers(0)); room.unready('host');
  room.selectTeam('guest', room.state.guestTeams[1], supers(1)); room.advance(0);
  assert.equal(room.state.phase, 'lobby');
  room.leave('guest', 0);
  assert.deepEqual(room.state.players, ['host', null]);
  room.join('other', true); room.connect('other', 0);
  room.selectTeam('host', room.state.guestTeams[0], supers(0)); room.selectTeam('other', room.state.guestTeams[1], supers(1));
  room.advance(0);
  assert.equal(room.state.phase, 'plan');
  assert.throws(() => room.unready('host'));
  assert.throws(() => room.rematch('host', 100));
  room.leave('other', 1000);
  assert.equal(room.state.phase, 'over'); assert.equal(room.state.winner, 0);
  assert.throws(() => room.rematch('host', 1000), /left/);
});

test('guest seats, display name limits, registry quick-start, and Discord seat claiming', () => {
  const room = new MatchRoom('g_host', 'classic', true);
  room.rename('g_host', '  Saffron  ');
  room.join('111', false);
  room.rename('111', 'x'.repeat(40));
  assert.equal(room.view('111').names[0], 'Saffron');
  assert.equal(room.view('g_host').names[1].length, 32);
  assert.equal(room.state.guestTeams[0].length, 3);
  assert.equal(room.state.guestTeams[1], null);
  assert.throws(() => room.join('g_guest', true));
  assert.equal(room.claim('222', 'g_unknown'), false);
  assert.equal(room.claim('111', 'g_host'), false);
  assert.equal(room.claim('333', 'g_host'), true);
  assert.deepEqual(room.state.players, ['333', '111']);
  assert.equal(room.state.guestTeams[0], null);
  assert.throws(() => room.seat('g_host'));

  const regRoom = new MatchRoom('111', 'standard');
  regRoom.join('g_guest', true);
  const entries = rarity.starterTeam(ubu).map((dna, i) => ({ dna, serial: String(i + 1).padStart(12, '0') }));
  const supers = entries.map(({ dna }) => ubu.decode(ubu.fromCode(dna)).supers[1] % 8);
  regRoom.readyPair([{ entries, supers }, null]);
  assert.deepEqual(regRoom.state.ready, [true, true]);
  assert.deepEqual(regRoom.state.rosters[0].map(e => e.superId), supers);
});

test('delay of game warns after three dead turns, cards sides making no challenge, and lapses once the ball moves', () => {
  const coast = () => Array.from({ length: 6 }, idle);
  const warned = () => {
    let state = shotState({ x: 300, y: 360 }, {}, { fouls: { ...M.newFouls(), spot: { x: -200, y: 60 } } });
    for (let n = 1; n <= 3; n++) {
      state = M.resolveTurn(P, state, coast(), { effects: false }).state;
      assert.equal(state.fouls.deadTurns, n);
      assert.deepEqual(state.fouls.cards, []);
    }
    assert.ok(M.delayWarned(M.physics(P, state.rules), state.fouls));
    return state;
  };
  // A launch away from the ball and an unreachable 1% tap are both idle challenges.
  const away = coast(); away[1] = { ...idle(), angle: -Math.PI / 2, power: .5 };
  const called = M.resolveTurn(P, warned(), away, { effects: false }).state;
  assert.deepEqual(called.fouls.cards, [2, 5]);
  const tap = coast(); tap[2] = { ...idle(), angle: Math.atan2(-60, -10), power: .01 };
  assert.deepEqual(M.resolveTurn(P, warned(), tap, { effects: false }).state.fouls.cards, [2, 5]);
  assert.ok(called.fouls.delayed && called.fouls.faceoff && called.bodies[5].carded);
  const ball = M.ballOf(called.bodies);
  assert.deepEqual({ x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy }, { x: 500, y: 300, vx: 0, vy: 0 });
  assert.deepEqual({ dead: called.fouls.deadTurns, spot: called.fouls.spot }, { dead: 0, spot: { x: 0, y: 0 } });
  // Both sides coasting card both nearest ubus.
  assert.deepEqual(M.resolveTurn(P, warned(), coast(), { effects: false }).state.fouls.cards, [2, 5]);
  // A genuine soft push from contact still qualifies against Guard, even if the ball stays pinned.
  const pinch = shotState({ x: 500, y: 300 }, { 0: { x: 457, y: 300 }, 3: { x: 543, y: 300 } },
    { fouls: { ...M.newFouls(), deadTurns: 3 } });
  const push = coast(); push[0].power = .11; push[3].guard = true;
  const held = M.resolveTurn(P, pinch, push, { effects: false }).state;
  assert.deepEqual(held.fouls.cards, [3]);
  assert.ok(held.fouls.delayed);
  // Playing the ball clears the warning: no cards, no reset, and the count starts again.
  const shot = coast(); shot[2] = { ...idle(), angle: Math.atan2(360 - 420, 300 - 310), power: .6 };
  const played = M.resolveTurn(P, warned(), shot, { effects: false }).state;
  assert.deepEqual(played.fouls.cards, []);
  assert.equal(played.fouls.delayed, false);
  assert.equal(played.fouls.deadTurns, 0);
});

test('goal camping and corner stalling warn, lapse during play, card offenders, and reset ball cleanly', () => {
  const fouls = M.newFouls(), crowd = { 0: { x: 80, y: 270 }, 1: { x: 80, y: 330 } };
  foulTurn(fouls, { 0: { x: 80, y: 300 } }); assert.deepEqual(fouls.crease, [false, false]);
  foulTurn(fouls, { ...crowd, 3: { x: 160, y: 150 }, 4: { x: 165, y: 450 } }); assert.deepEqual(fouls.crease, [false, false]);
  foulTurn(fouls, crowd); assert.deepEqual(fouls.crease, [true, false]); assert.deepEqual(fouls.cards, []);
  // Leaving during play lapses warning; staying cards defenders and resets them to spawn with 0 meter
  const left = M.resolveTurn(P, shotState({ x: 500, y: 300 }, crowd, { fouls: { ...M.newFouls(), crease: [true, false] } }),
    [idle(), { ...idle(), power: 1 }, idle(), idle(), idle(), idle()]).state;
  assert.deepEqual(left.fouls.crease, [false, false]); assert.deepEqual(left.fouls.cards, []);
  const carded = foulTurn(fouls, { ...crowd, 2: { x: 120, y: 300 } });
  assert.deepEqual(fouls.cards, [0, 1, 2]);
  for (const i of [0, 1, 2]) {
    assert.deepEqual({ x: carded[i].x, y: carded[i].y }, P.spawn(0, i));
    assert.equal(carded[i].meter, 0); assert.ok(carded[i].carded && carded[i].stunned);
  }
  M.finishTurn(P, carded, [], [0, 0], null, Rules.builtIn('standard'), {}, fouls);
  assert.ok(carded.every(b => !b.carded));

  // Corner stalling warns for 2 turns, lapses beyond exit hysteresis, and cards larger team + faceoff on turn 3
  const cFouls = M.newFouls(), corner = { x: 90, y: 90 }, place = { 0: { x: 120, y: 75 }, 3: { x: 75, y: 125 }, 4: { x: 135, y: 130 } };
  for (let n = 1; n <= 2; n++) { foulTurn(cFouls, place, corner); assert.equal(cFouls.cornerTurns, n); }
  const lapsed = structuredClone(cFouls); M.lapseFouls(P, P.kickoff(), lapsed);
  assert.equal(lapsed.corner, null); assert.equal(lapsed.cornerTurns, 0);
  const reset = foulTurn(cFouls, { ...place, 0: { x: 500, y: 300 } }, corner);
  assert.ok(cFouls.faceoff); assert.deepEqual(cFouls.cards, [3, 4]);
  assert.equal(reset[6].x, 500); assert.equal(reset[6].y, 240);

  // Corner stalling adapts to custom corner radii without missing sharp corners or over-warning huge corners
  const checkCornerRules = (settings, runs) => {
    const customRules = Rules.resolve({ settings });
    const W = M.physics(P, customRules);
    runs(W, customRules);
  };
  checkCornerRules({ rink: { width: 880, height: 480, corner: 0 } }, (W, customRules) => {
    const k = W.rink;
    assert.equal(M.cornerOf(W, k.left + 20, k.top + 20), 0);
    assert.equal(M.cornerOf(W, k.left + 120, k.top + 20), null);
    const f = M.newFouls(), bodies = M.kickoff(P, customRules);
    Object.assign(bodies[0], { x: k.left + 25, y: k.top + 25 });
    Object.assign(bodies[6], { x: k.left + 20, y: k.top + 20 });
    for (let n = 1; n <= 3; n++) M.finishTurn(W, bodies, [], [0, 0], null, customRules, {}, f);
    assert.ok(f.faceoff); assert.deepEqual(f.cards, [0]);
  });
  checkCornerRules({ rink: { width: 880, height: 480, corner: 25 } }, W => {
    const k = W.rink;
    assert.equal(M.cornerOf(W, k.left + 20, k.top + 20), 0);
    assert.equal(M.cornerOf(W, k.left + 80, k.top + 80), 0);
    assert.equal(M.cornerOf(W, k.left + 115, k.top + 80), null);
  });
  checkCornerRules({ rink: { width: 880, height: 480, corner: 220 }, goals: { left: { width: 40 }, right: { width: 40 } } }, W => {
    const k = W.rink, wall45 = k.corner * (1 - Math.SQRT1_2);
    assert.equal(M.cornerOf(W, k.left + wall45 + 30, k.top + wall45 + 30), 0);
    assert.equal(M.cornerOf(W, k.left + 160, k.top + 160), null);
  });
  checkCornerRules({ rink: { width: 1760, height: 960, corner: 410 } }, W => {
    const k = W.rink, wall45 = k.corner * (1 - Math.SQRT1_2);
    assert.equal(M.cornerOf(W, k.left + wall45 + 30, k.top + wall45 + 30), 0);
    assert.equal(M.cornerOf(W, k.left + 250, k.top + 250), null);
  });
  checkCornerRules({ rink: { width: 440, height: 240, corner: 0 } }, (W, customRules) => {
    const k = W.rink;
    assert.equal(M.cornerOf(W, k.left + 30, k.goals[0].top + 10), null);
    const f = M.newFouls(), bodies = M.kickoff(P, customRules);
    Object.assign(bodies[6], { x: k.left + 20, y: k.top + 20 });
    M.finishTurn(W, bodies, [], [0, 0], null, customRules, {}, f);
    M.finishTurn(W, bodies, [], [0, 0], null, customRules, {}, f);
    assert.equal(f.corner, 0);
    Object.assign(bodies[6], { x: k.left + 20, y: k.cy + 10 });
    M.lapseFouls(W, bodies, f);
    assert.equal(f.corner, null); assert.equal(f.cornerTurns, 0);
  });

  // Carded skaters are intangible
  const ghosted = P.kickoff(); ghosted.slice(0, 6).forEach(b => P.applyStats(b));
  Object.assign(ghosted[0], { x: 400, y: 300, carded: true }); Object.assign(ghosted[6], { x: 460, y: 300, vx: -600 });
  for (let t = 0; t < 80; t++) P.step(ghosted, P.DT);
  assert.ok(ghosted[6].x < 330); assert.equal(ghosted[0].x, 400);
});

test('core meter, save, and assist rules enforce cooldowns, true saves, and interception clearing', () => {
  // Meter excludes super users, teammates on contact, and enforces cooldown
  const bodies = P.kickoff(); bodies.forEach(b => { b.meter = 0; });
  bodies[1].usedSuperThisTurn = true;
  M.gainMeter(P, bodies, [], bodies[0], 18);
  assert.equal(bodies[0].meter, 18 * M.METER.rate);
  assert.equal(bodies[1].meter, 0);
  assert.equal(bodies[2].meter, 18 * M.METER.rate * M.METER.teammate);
  assert.equal(bodies[3].meter, 0);

  const cb = P.kickoff(); cb.forEach(b => { b.meter = 0; });
  const { minSpeed, cooldownTicks, rate } = M.METER;
  M.contactMeter(P, cb, [], cb[0], cb[6], minSpeed - 1, 0); assert.equal(cb[0].meter, 0);
  M.contactMeter(P, cb, [], cb[0], cb[1], 500, 0); assert.equal(cb[0].meter, 0);
  M.contactMeter(P, cb, [], cb[6], cb[0], minSpeed, 0); assert.equal(cb[0].meter, M.METER.ball * rate);
  M.contactMeter(P, cb, [], cb[0], cb[6], 500, cooldownTicks - 1); assert.equal(cb[0].meter, M.METER.ball * rate);
  M.contactMeter(P, cb, [], cb[0], cb[6], 500, cooldownTicks); assert.equal(cb[0].meter, 2 * M.METER.ball * rate);

  // Conceding awards conceded bonus; plain turns award no meter
  const tb = P.kickoff(); tb.forEach(b => { b.meter = 0; });
  M.finishTurn(P, tb, [], [0, 0], null, Rules.builtIn('standard')); assert.ok(tb.every(b => b.meter === 0));
  M.finishTurn(P, tb, [], [0, 0], 0, Rules.builtIn('standard'));
  assert.ok(tb.slice(0, 3).every(b => b.meter === 0));
  assert.ok(tb[3].meter > 0);

  // Saves require an on-target shot that stays out of goal (not wide, covered, or deflected in)
  const blocked = M.resolveTurn(P, shotState({ x: 260, y: 300, vx: -600 }, { 0: { x: 130, y: 300 } }, { credit: { 3: 1 } }), Array.from({ length: 6 }, idle));
  assert.deepEqual(blocked.replay.saves.map(s => s.index), [0]);
  const wide = M.resolveTurn(P, shotState({ x: 260, y: 150, vx: -600 }, { 0: { x: 130, y: 150 } }), Array.from({ length: 6 }, idle));
  assert.deepEqual(wide.replay.saves, []);
  const deflected = M.resolveTurn(P, shotState({ x: 800, y: 250, vx: 700 }, { 3: { x: 905, y: 300 } }, { credit: { 0: 1 } }), Array.from({ length: 6 }, idle));
  assert.equal(deflected.replay.goal, 0); assert.deepEqual(deflected.replay.saves, []);

  // Assists credit passer, survive scorer self-touch, and clear on opponent touch
  const ab = P.kickoff(); ab.slice(0, 6).forEach((b, i) => { P.applyStats(b); Object.assign(b, { x: 100 + i * 30, y: 100 }); });
  const play = M.newPlay(), touch = i => {
    Object.assign(ab[6], { x: 500, y: 300, vx: 0, vy: 0 });
    Object.assign(ab[i], { x: 457.5, y: 300, vx: 300, vy: 0 });
    M.playTick(P, ab, play);
    Object.assign(ab[i], { x: 100 + i * 30, y: 100, vx: 0, vy: 0 });
  };
  touch(1); touch(2); assert.equal(play.assist[0], 1);
  touch(2); assert.equal(play.assist[0], 1);
  touch(4); touch(2); assert.equal(play.assist[0], null);
  const goalRes = M.resolveTurn(P, shotState({ x: 930, y: 300, vx: 300 }, {}, { lastTouch: [2, null], last: 2, assist: [1, null], credit: { 2: 1 }, roundTurns: 1 }), Array.from({ length: 6 }, idle));
  assert.equal(goalRes.replay.assist, 1);
  assert.deepEqual(goalRes.state.tally.assists, [0, 1, 0, 0, 0, 0]);
});

test('1v8, 8v1, 8v8 and penalized one-ubu sides preserve team boundaries, fouls, shockwave and kickoff resets', () => {
  for (const [leftCount, rightCount] of [[1, 8], [8, 1], [8, 8]]) {
    const rules = Rules.resolve({ settings: { victory: { goals: 2 }, roster: { left: { count: leftCount }, right: { count: rightCount } } } });
    const layout = M.rosterLayout(rules);
    const bodies = M.kickoff(P, rules);
    assert.equal(bodies.length, layout.total);
    assert.equal(bodies[layout.ball].team, -1);
    for (let i = 0; i < layout.counts[0]; i++) { assert.equal(bodies[i].team, 0); assert.equal(bodies[i].slot, i); }
    for (let i = 0; i < layout.counts[1]; i++) { assert.equal(bodies[layout.starts[1] + i].team, 1); assert.equal(bodies[layout.starts[1] + i].slot, i); }
    const state = { version: M.VERSION, rules, bodies, stats: Array.from({ length: layout.skaters }, () => ({})), scores: [0, 0], turn: 1, phase: 'plan', winner: null };
    // Wrong move count is rejected.
    assert.throws(() => M.resolveTurn(P, state, M.idlePlans(6)), /Both teams must submit/);
    // Shockwave against 8 opponents pushes all 8 without overflowing scratch buffers.
    const swState = structuredClone(state);
    const loneTeam = leftCount === 1 ? 0 : 1;
    const loneIdx = layout.starts[loneTeam];
    const oppStart = layout.starts[1 - loneTeam], oppCount = layout.counts[1 - loneTeam];
    Object.assign(swState.bodies[loneIdx], { x: 500, y: 300, meter: 100, equippedSuper: { ...P.SUPERS[6] } });
    for (let k = 0; k < oppCount; k++) {
      const a = (k / oppCount) * Math.PI * 2;
      Object.assign(swState.bodies[oppStart + k], { x: 500 + Math.cos(a) * 90, y: 300 + Math.sin(a) * 90 });
    }
    swState.bodies[layout.ball].x = 200;
    const swMoves = M.idlePlans(layout.skaters);
    swMoves[loneIdx].superArm = true;
    const swRes = M.resolveTurn(P, swState, swMoves, { effects: false });
    assert.equal(swRes.state.bodies.length, layout.total);
    assert.equal(swRes.state.tally.goals.length, layout.skaters);
    for (let k = 0; k < oppCount; k++) {
      const b = swRes.state.bodies[oppStart + k];
      assert.ok(Math.hypot(b.x - 500, b.y - 300) > 100, `${leftCount}v${rightCount} shockwave pushed opponent ${k}`);
    }
    // Fireball goal detection uses actual ball index (not bodies[6]).
    const goalState = structuredClone(state);
    Object.assign(goalState.bodies[layout.ball], { x: 925, y: 300, vx: 600, vy: 0, onFire: true, fireTicks: P.FIRE_TICKS, pace: 900, strikerTeam: 0, strikerSlot: 0 });
    const goalRes = M.resolveTurn(P, goalState, M.idlePlans(layout.skaters), { effects: false });
    assert.equal(goalRes.replay.goal, 0);
    assert.equal(goalRes.replay.label, 'FIREBALL!');
    M.resetToKickoff(P, goalRes.state.bodies, rules);
    assert.equal(goalRes.state.bodies[layout.ball].x, P.rink.cx);
    assert.equal(goalRes.state.bodies[layout.ball].y, P.rink.cy);
  }

  // Penalized one-ubu side (1v8): lone left ubu gets corner-stalling card, returns to its custom kickoff spot,
  // submits a forced idle turn while carded, and regains control the next turn.
  const oneVsEight = Rules.resolve({ settings: {
    roster: { left: { count: 1, formation: [{ x: 260, y: 240 }] }, right: { count: 8 } }
  } });
  const b18 = M.kickoff(P, oneVsEight);
  Object.assign(b18[0], { x: 110, y: 110 });
  Object.assign(b18[9], { x: 100, y: 100 });
  const penState = {
    version: M.VERSION, rules: oneVsEight, bodies: b18, stats: Array.from({ length: 9 }, () => ({})),
    scores: [0, 0], turn: 3, phase: 'plan', winner: null,
    fouls: { ...M.newFouls(), corner: 0, cornerTurns: 2 }
  };
  const carded = M.resolveTurn(P, penState, M.idlePlans(9), { effects: false });
  assert.deepEqual(carded.state.fouls.cards, [0]);
  assert.equal(carded.state.bodies[0].carded, true);
  assert.equal(carded.state.bodies[0].stunned, true);
  assert.equal(carded.state.bodies[0].x, 260);
  assert.equal(carded.state.bodies[0].y, 240);
  assert.equal(M.teamUnavailable(carded.state.bodies, 0), true);
  assert.equal(M.teamUnavailable(carded.state.bodies, 1), false);
  // Sit-out turn: forced idle move for team 0 resolves and clears penalty.
  const resumed = M.resolveTurn(P, carded.state, M.idlePlans(9), { effects: false });
  assert.equal(resumed.state.bodies[0].carded, false);
  assert.equal(resumed.state.bodies[0].stunned, false);
  assert.equal(M.teamUnavailable(resumed.state.bodies, 0), false);
});

// Team rooms: any set of seats, each owning the ubus it brought.
const plan = power => ({ angle: 0, power, spin: 0, superArm: false, guard: false });
const plans = (count, power = 0) => Array.from({ length: count }, () => plan(power));
function teamRoom(seats) {
  const [host, ...rest] = seats;
  const room = new MatchRoom(host.owner, 'standard', true, { team: true, side: host.side });
  for (const seat of rest) room.join(seat.owner, true, seat.side);
  for (const seat of seats) {
    room.connect(seat.owner, 0);
    const entries = room.guestTeam(seat.owner).slice(0, seat.ubus);
    room.selectTeam(seat.owner, entries, entries.map(({ dna }) => ubu.decode(ubu.fromCode(dna)).supers[0] % 8));
  }
  return room;
}

test('a disconnect leaves a reconnect opportunity before room forfeit and 1v1 claim', () => {
  for (const [grace, outages] of [[SIDE_GONE_MS, [9700, 11300, 12000, 12500]], [M.ONLINE.CLAIM_MS, [55000]]]) {
    for (const outage of outages) {
      let elapsed = 0;
      for (let n = 0; elapsed < outage && n < 100; n++) elapsed += onlineRetryDelay(n, grace - elapsed);
      assert.ok(elapsed >= outage && elapsed + 1000 < grace);
    }
  }
});

test('an opponent lock cannot reopen a pending submission, and reconnect reconciles it with the room', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 2 }, { owner: 'b', side: 1, ubus: 2 }]);
  room.start('a'); room.advance(0);
  const client = createOnlineSubmission(), moves = plans(2, .7);
  assert.ok(client.lock(room.view('b'), moves));
  room.submit('a', 1, plans(2), true, 1);
  const earlier = room.view('b');
  client.reconcile(earlier);
  assert.equal(client.canEdit(earlier), false);
  assert.equal(client.resume(earlier), null);
  room.submit('b', 1, moves, true, 2);
  client.disconnected();
  const confirmed = room.view('b');
  client.reconcile(confirmed);
  assert.equal(client.pending, null);
  assert.equal(client.resume(confirmed), null);
  assert.equal(client.canEdit(confirmed), false);
  room.advance(3);
  assert.equal(room.view('b').replay.plans[2].power, .7);
});

test('an unconfirmed move resumes only on the same open turn with the same control assignment', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 2 }, { owner: 'b', side: 1, ubus: 2 }]);
  room.start('a'); room.advance(0);
  const view = room.view('a'), moves = plans(2, .9);
  for (const next of [view, { ...view, owned: [0, 2] }, { ...view, gameNumber: 1 }, { ...view, turn: 2 }]) {
    const client = createOnlineSubmission();
    assert.ok(client.lock(view, moves));
    client.disconnected();
    client.reconcile(next);
    assert.deepEqual(client.resume(next), next === view ? moves : null);
    assert.equal(client.resume(next), null);
  }
  // An outage can span an entire replay. The most recent lock flags now
  // describe a different turn and cannot confirm the interrupted submission.
  const client = createOnlineSubmission();
  client.lock(view, moves);
  client.disconnected();
  room.advance(room.state.deadline);
  room.advance(room.state.playUntil);
  room.advance(room.state.deadline);
  const later = room.view('a');
  assert.equal(later.replay.turn, 2);
  assert.match(client.reconcile(later), /Turn 1 ended/);
  assert.equal(client.pending, null);
});

test('room readiness follows the seat, resets on changes and never gates kickoff', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 2 }, { owner: 'b', side: 1, ubus: 3 }, { owner: 'c', side: 1, ubus: 1 }]);
  const before = room.view('b').rosters[1];
  room.signalReady('b', true);
  room.advance(0);
  assert.equal(room.state.phase, 'lobby');
  assert.deepEqual(room.view('a').ready, [false, true, false]);
  assert.equal(room.view('a').rosters[1], null);
  room.setSide('b', 0);
  assert.deepEqual(room.view('b').rosters[1], before);
  assert.equal(room.view('a').ready[1], false);
  room.signalReady('c', true);
  room.setRules('a', { mode: 'pulse', size: 'auto', goals: null });
  assert.equal(room.view('a').ready[2], false);
  room.remove('a', 1);
  assert.deepEqual(room.view('a').seatNumbers, [1, 3]);
  room.start('a'); room.advance(1);
  assert.equal(room.state.phase, 'plan');
  assert.throws(() => room.signalReady('c', true), /Invalid lobby/);
});

test('a team room gives each seat its own ubus, and a seat can plan only those', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 2 }, { owner: 'b', side: 1, ubus: 1 }, { owner: 'c', side: 0, ubus: 3 }, { owner: 'd', side: 1, ubus: 3 }]);
  assert.throws(() => room.start('b'), /Only the host/);
  room.start('a'); room.advance(1000);
  assert.equal(room.state.phase, 'plan');
  // Bodies run Saffron's seats then Amethyst's, whatever order people joined.
  assert.deepEqual(room.state.owned, [[0, 1], [5], [2, 3, 4], [6, 7, 8]]);
  assert.deepEqual(M.rosterLayout(room.state.game.rules).counts, [5, 4]);
  assert.deepEqual(room.state.game.bodies.slice(0, 9).map(b => b.team), [0, 0, 0, 0, 0, 1, 1, 1, 1]);
  assert.equal(room.state.game.rules.settings.rink.width, Rules.RINK_SIZES.large.rink.width);
  // A seat's message says nothing about which ubus it's for: the room applies it to the ones that seat owns.
  assert.throws(() => room.submit('a', 1, plans(3), false, 1100), /Submit exactly 2 moves/);
  assert.throws(() => room.submit('b', 1, plans(3), false, 1100), /Submit exactly 1 move/);
  assert.throws(() => room.submit('stranger', 1, plans(1), false, 1100), /Not a match player/);
  room.submit('a', 1, plans(2, .1), true, 1100); room.submit('b', 1, plans(1, .2), true, 1100); room.submit('c', 1, plans(3, .3), true, 1100);
  assert.equal(room.takeTurn(1100), null);
  room.submit('d', 1, plans(3, .4), true, 1100);
  assert.deepEqual(room.takeTurn(1100).map(move => move.power), [.1, .1, .3, .3, .3, .2, .4, .4, .4]);
});

test('a full 8v8 team room resolves a turn', () => {
  const seats = Array.from({ length: 16 }, (_, i) => ({ owner: 'p' + i, side: i % 2, ubus: 1 }));
  const room = teamRoom(seats);
  room.start('p0'); room.advance(0);
  assert.equal(room.state.game.rules.settings.rink.width, Rules.RINK_SIZES.huge.rink.width);
  for (const { owner } of seats) room.submit(owner, 1, plans(1, .5), true, 10);
  room.advance(10);
  assert.equal(room.state.phase, 'resolving'); assert.equal(room.state.turn, 2);
  assert.throws(() => room.join('late', true), /Match is full/);
});

test('teammates can see each other\'s plans; opponents never can', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 2 }, { owner: 'b', side: 0, ubus: 1 }, { owner: 'c', side: 1, ubus: 3 }]);
  room.start('a'); room.advance(0);
  room.submit('a', 1, plans(2, .7), false, 10);
  assert.deepEqual(room.teammates('a'), ['b']);
  assert.deepEqual(room.teammates('c'), []);
  assert.equal(room.view('b').teamMoves[0][0].power, .7);
  assert.deepEqual(room.view('c').teamMoves, {});
  assert.equal(room.view('c').moves[0].power, 0);
  assert.equal(room.watchView().moves, undefined);
});

test('a lobby keeps opponents\' teams private but shows how many ubus they bring', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 3 }, { owner: 'b', side: 0, ubus: 2 }, { owner: 'c', side: 1, ubus: 3 }]);
  assert.ok(room.view('a').rosters[1]); assert.equal(room.view('a').rosters[2], null);
  assert.deepEqual(room.view('a').counts, [3, 2, 3]);
});

const fullTeam = room => Array.from({ length: 8 }, () => room.guestTeam('a')[0]);
test('a side over eight has its largest team give one up, so nobody is shut out until eight players are on it', () => {
  const room = new MatchRoom('a', 'standard', true, { team: true });
  const team = fullTeam(room), supers = team.map(({ dna }) => ubu.decode(ubu.fromCode(dna)).supers[0] % 8);
  room.fieldTeam('a', team, supers);
  room.join('b', true, 0); room.fieldTeam('b', team.slice(0, 3), supers.slice(0, 3));
  assert.deepEqual([room.state.rosters[0].length, room.state.rosters[1].length], [5, 3]);
  // Equal teams even out, and a team chosen on the board takes only the room that's left.
  room.join('c', true, 0); room.fieldTeam('c', team, supers);
  assert.deepEqual(room.state.rosters.map(r => r.length), [3, 3, 2]);
  room.selectTeam('c', team, supers);
  assert.equal(room.state.rosters[2].length, 2);
  for (const owner of ['d', 'e', 'f', 'g', 'h']) room.join(owner, true, 0);
  assert.deepEqual(room.state.rosters.map(r => r?.length ?? 1), [1, 1, 1, 1, 1, 1, 1, 1]);
  assert.throws(() => room.join('late', true, 0), /side is full/);
  assert.equal(room.join('other', true), 8); assert.equal(room.state.sides[8], 1);
  assert.throws(() => room.setSide('other', 0), /side is full/);
});

test('the host sets a room\'s rules and may remove a player, and leaving passes the room on', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 1 }, { owner: 'b', side: 0, ubus: 1 }, { owner: 'c', side: 1, ubus: 1 }]);
  assert.throws(() => room.setRules('b', { mode: 'blitz', size: 'auto', goals: null }), /Only the host/);
  assert.throws(() => room.setRules('a', { mode: 'blitz', size: 'nope', goals: null }), /Invalid rules/);
  assert.throws(() => room.remove('b', 2), /Only the host/);
  room.setRules('a', { mode: 'classic', size: 'huge', goals: 3 });
  assert.equal(room.remove('a', 2), 'c');
  assert.throws(() => room.join('c', true), /removed you/);
  room.leave('a', 1);
  assert.equal(room.view('b').hostSeat, 0); assert.equal(room.view('b').canChangeRules, true);
  room.join('d', true, 1); room.connect('d', 2); room.fieldGuest('d');
  room.start('b'); room.advance(3);
  assert.equal(room.state.game.rules.settings.rink.width, Rules.RINK_SIZES.huge.rink.width);
  assert.equal(room.state.game.rules.settings.victory.goals, 3);
  room.leave('b', 4); room.leave('d', 4);
  assert.equal(room.state.phase, 'over');
});

test('a host who drops from the lobby stops being host once someone else is here', () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 1 }, { owner: 'b', side: 1, ubus: 1 }]);
  room.disconnect('a', 100);
  room.advance(100 + HANDOFF_MS - 1); assert.equal(room.state.players[0], 'a');
  room.advance(100 + HANDOFF_MS); assert.equal(room.state.players[0], 'b');
  assert.equal(room.view('b').seat, 0); assert.equal(room.view('a').seat, 1);
});

// One Saffron seat with two ubus and another with one, against Amethyst's two.
const droppable = () => {
  const room = teamRoom([{ owner: 'a', side: 0, ubus: 2 }, { owner: 'b', side: 0, ubus: 1 }, { owner: 'c', side: 1, ubus: 2 }]);
  room.start('a'); room.advance(0);
  return room;
};
test('a dropped player\'s ubus go to the teammate with the fewest after the grace, plan and all, and the clock keeps running', () => {
  const room = droppable();
  room.submit('a', 1, plans(2, .4), false, 0);
  room.disconnect('a', 0);
  assert.equal(room.state.deadline, 20000); assert.equal(room.view('b').planOpen, true);
  room.advance(HANDOFF_MS - 1);
  assert.deepEqual(room.state.owned, [[0, 1], [2], [3, 4]]);
  assert.equal(room.view('b').takers[0], 1);
  room.advance(HANDOFF_MS);
  assert.deepEqual(room.state.owned, [[], [0, 1, 2], [3, 4]]);
  assert.deepEqual(room.state.drafts[1].map(move => move.power), [.4, .4, 0]);
  // Moves in flight for the old count are refused, and the new holder steers all three.
  assert.throws(() => room.submit('b', 1, plans(1, .5), false, 16100), /Submit exactly three moves/);
  room.submit('b', 1, plans(3, .5), true, 16100);
  assert.throws(() => room.submit('a', 1, plans(0), false, 16200), /not editable/);
  // Someone holding nobody's ubus isn't waited for.
  room.submit('c', 1, plans(2, .1), true, 16200); room.advance(16200);
  assert.equal(room.state.phase, 'resolving');
  assert.deepEqual(room.state.replay.plans.slice(0, 3).map(move => move.power), [.5, .5, .5]);
});

test('a returning player takes their ubus back at the next turn, not before', () => {
  const room = droppable();
  room.disconnect('a', 0); room.advance(HANDOFF_MS);
  room.connect('a', 17000);
  room.advance(17000);
  assert.deepEqual(room.state.owned[0], []);
  room.submit('b', 1, plans(3), true, 17100); room.submit('c', 1, plans(2), true, 17100); room.advance(17100);
  assert.equal(room.state.phase, 'resolving');
  room.advance(room.state.playUntil);
  assert.equal(room.state.phase, 'plan');
  assert.deepEqual(room.state.owned, [[0, 1], [2], [3, 4]]);
  assert.equal(room.state.drafts[0].length, 2); assert.equal(room.state.drafts[1].length, 1);
});

test('a dropped player back inside the grace keeps their ubus, and a leaver\'s go at once', () => {
  const room = droppable();
  room.disconnect('a', 1000); room.connect('a', 5000); room.advance(1000 + HANDOFF_MS);
  assert.deepEqual(room.state.owned[0], [0, 1]);
  room.leave('b', 6000);
  assert.deepEqual(room.state.owned, [[0, 1, 2], [], [3, 4]]);
});

test('a side with nobody online forfeits after twenty seconds, unless someone comes back', () => {
  const room = droppable();
  room.disconnect('c', 1000);
  room.advance(1000 + SIDE_GONE_MS - 1); assert.notEqual(room.state.phase, 'over');
  room.connect('c', 1000 + SIDE_GONE_MS - 1);
  room.advance(1000 + SIDE_GONE_MS); assert.notEqual(room.state.phase, 'over');
  // The grace runs from the last of them to drop.
  room.disconnect('a', 30000); room.disconnect('b', 31000);
  room.advance(30000 + SIDE_GONE_MS); assert.notEqual(room.state.phase, 'over');
  room.advance(31000 + SIDE_GONE_MS);
  assert.equal(room.state.phase, 'over'); assert.equal(room.state.winner, 1);
});

test('a late handoff preserves the current plan and starts next turn', () => {
  const room = droppable();
  room.submit('a', 1, plans(2, .4), false, 10);
  room.disconnect('a', 1000);
  room.advance(16000);
  assert.deepEqual(room.state.owned[1], [2]);
  room.advance(20000);
  assert.equal(room.state.replay.plans[0].power, .4);
  room.advance(room.state.playUntil);
  assert.deepEqual(room.state.owned[1], [0, 1, 2]);
});

test('a public rematch keeps real guest seats, supports cancellation and swaps only by agreement', () => {
  const room = new MatchRoom('g_first', 'standard', true);
  room.join('g_second', true);
  for (const owner of room.state.players) {
    room.connect(owner, 0);
    const team = room.guestTeam(owner);
    room.selectTeam(owner, team, team.map(e => ubu.decode(ubu.fromCode(e.dna)).supers[0] % 8));
  }
  room.advance(0);
  const before = structuredClone(room.state.rosters);
  room.endMatch(0);
  room.rematch('g_first', 100, { offer: 'swap' });
  assert.throws(() => room.rematch('g_second', 100, { offer: 'same' }));
  room.rematch('g_first', 200, { offer: 'cancel' });
  room.rematch('g_first', 300, { offer: 'swap' });
  room.rematch('g_second', 400, { offer: 'swap' });
  room.advance(3400);
  assert.equal(room.state.phase, 'plan');
  assert.deepEqual(room.view('g_first').series, [0, 1]);
  assert.equal(room.state.turn, 1);
  assert.deepEqual(room.state.rosters, before.reverse());
  room.endMatch(0);
  room.rematch('g_first', 4000, { offer: 'teams' });
  room.rematch('g_second', 4000, { offer: 'teams' });
  assert.equal(room.state.phase, 'lobby');
  assert.equal(room.view('g_first').guestTeam.length, 3);
  assert.deepEqual(room.view('g_first').series, [1, 1]);
});

test('a guest can return first without starting a game while others review', () => {
  const room = droppable();
  room.endMatch(0);
  room.rematch('b', 2);
  assert.deepEqual(room.state.reviewing, [true, false, true]);
  assert.throws(() => room.start('a'), /reviewing/);
  room.rematch('a', 3);
  room.rematch('c', 4);
  room.start('a'); room.advance(5);
  assert.equal(room.state.phase, 'plan');
  assert.deepEqual(room.view('c').series, [1, 0]);
});

test('host succession during results preserves the played seats until the board opens', () => {
  const room = droppable();
  room.endMatch(1);
  room.disconnect('a', 10);
  assert.equal(room.nextDropCheck(10), 10 + HANDOFF_MS);
  room.advance(10 + HANDOFF_MS);
  assert.equal(room.view('b').hostSeat, 1);
  assert.deepEqual(room.state.players, ['a', 'b', 'c']);
  room.rematch('c', 16000);
  assert.equal(room.view('b').hostSeat, 0);
  assert.deepEqual(room.state.players, ['b', 'a', 'c']);
});

test('returning to the board keeps seats and teams', () => {
  const room = droppable();
  room.leave('c', 1);
  assert.equal(room.state.winner, 0);
  room.rematch('a', 2);
  assert.equal(room.state.phase, 'lobby');
  assert.deepEqual(room.state.players, ['a', 'b']);
  assert.deepEqual(room.state.rosters.map(team => team.length), [2, 1]);
  assert.equal(room.state.game, null); assert.equal(room.state.owned, null);
  assert.throws(() => room.start('a'), /Each side needs a player/);
});

test('kickoff needs someone on each side and drops whoever is not here', () => {
  const room = new MatchRoom('a', 'standard', true, { team: true }); room.join('b', true, 0); room.join('c', true, 1);
  room.connect('a', 0); room.connect('b', 0);
  for (const owner of ['a', 'b']) room.fieldGuest(owner);
  assert.throws(() => room.start('a'), /Each side needs a player/);
  room.connect('c', 0); room.fieldGuest('c'); room.join('gone', true, 1);
  room.start('a'); room.advance(0);
  assert.deepEqual(room.state.players, ['a', 'b', 'c']);
  assert.equal(room.state.phase, 'plan');
  // The turn doesn't wait for a leaver; a side with nobody left concedes.
  room.leave('b', 1); assert.equal(room.state.phase, 'plan'); assert.equal(room.state.locked[1], true);
  room.leave('a', 2); assert.equal(room.state.phase, 'over'); assert.equal(room.state.winner, 1);
});

test('every online match has a planning clock, and running out launches the latest moves', () => {
  const room = new MatchRoom('host', 'standard', true); room.join('guest', true); room.readyPair([null, null]);
  room.connect('host', 0); room.connect('guest', 0); room.advance(0);
  assert.equal(room.state.deadline, 20000);
  assert.equal(room.view('host').planningMs, 20000);
  room.submit('host', 1, plans(3, .6), false, 1000);
  room.advance(19999); assert.equal(room.state.phase, 'plan');
  room.advance(20000); assert.equal(room.state.phase, 'resolving');
  assert.equal(room.state.replay.plans[0].power, .6);
  const blitz = new MatchRoom('host', 'blitz', true); blitz.join('guest', true); blitz.readyPair([null, null]);
  blitz.connect('host', 0); blitz.connect('guest', 0); blitz.advance(0);
  assert.equal(blitz.state.deadline, 5000);
});

test('a draft kept on a connection comes back only for the turn and game it belongs to', () => {
  const room = new MatchRoom('host', 'standard', true); room.join('guest', true); room.readyPair([null, null]);
  room.connect('host', 0); room.connect('guest', 0); room.advance(0);
  const moves = plans(3, .9);
  room.restoreDraft('host', { turn: 2, gameNumber: 0, moves }); assert.equal(room.state.drafts[0][0].power, 0);
  room.restoreDraft('host', { turn: 1, gameNumber: 1, moves }); assert.equal(room.state.drafts[0][0].power, 0);
  room.restoreDraft('stranger', { turn: 1, gameNumber: 0, moves });
  room.restoreDraft('host', { turn: 1, gameNumber: 0, moves }); assert.equal(room.state.drafts[0][0].power, .9);
  room.submit('guest', 1, plans(3, .2), true, 1);
  room.restoreDraft('guest', { turn: 1, gameNumber: 0, moves }); assert.equal(room.state.drafts[1][0].power, .2);
});

test('a match saved before seats had sides restores as 1v1', () => {
  const room = new MatchRoom('host', 'standard', true); room.join('guest', true); room.readyPair([null, null]);
  room.connect('host', 0); room.connect('guest', 0); room.advance(0);
  const saved = JSON.parse(JSON.stringify(room.state));
  delete saved.sides; delete saved.owned; delete saved.team; delete saved.started;
  const restored = MatchRoom.restore(saved);
  restored.submit('host', 1, plans(3, .5), true, 1); restored.submit('guest', 1, plans(3, .5), true, 1);
  restored.advance(1);
  assert.equal(restored.state.phase, 'resolving');
});
