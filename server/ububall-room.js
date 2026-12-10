'use strict';
const rules = require('../shared/ububall-match.js');
const P = require('../shared/ububall-physics.js');
const Rules = require('../shared/ububall-rules.js');
const ubu = require('../shared/ubu.js');
const { starterTeam } = require('../shared/rarity.js');
const idle = () => ({ angle: 0, power: 0, spin: 0, superArm: false, guard: false });
const hold = (count = 3) => Array.from({ length: count }, idle);
// Each player's disconnects may pause the planning clock for this long per game; after that it runs.
const PAUSE_BUDGET_MS = 60000;
// Every online match has a planning clock, so nobody can hold up the others. Rules with their own (Blitz) keep it.
const PLANNING_MS = 20000;
const MAX_SIDE = Rules.MAX_TEAM_SIZE, MAX_SEATS = MAX_SIDE * 2;
// A 1v1 room seats host and invitee on fixed sides with three ubus each. A team room (team: true) grows as players
// join: each seat is on a side and owns the ubus it brought, so a seat's ubus are not always three.
const SEAT_LISTS = ['names', 'drafts', 'locked', 'connected', 'disconnectedAt', 'rematch', 'ready', 'left', 'rosters', 'guestTeams', 'pauseUsed'];
// Durable storage adapter will persist this object; no client-supplied owner identities.
class MatchRoom {
  constructor(host, mode, guest = false, { team = false, side = 0 } = {}) {
    if (typeof host !== 'string' || !host || !rules.MODES.includes(mode) || ![0, 1].includes(side)) throw new Error('Invalid lobby.');
    const seats = value => Array.from({ length: team ? 1 : 2 }, () => value);
    this.state = { version: rules.VERSION, mode, team, players: team ? [host] : [host, null], sides: team ? [side] : [0, 1],
      owned: team ? null : [[0, 1, 2], [3, 4, 5]], started: false, names: seats(null), phase: 'lobby', turn: 1,
      drafts: team ? [[]] : [hold(), hold()], locked: seats(false), connected: seats(false),
      disconnectedAt: seats(null), deadline: null, remaining: null, winner: null, rematch: seats(false),
      ready: seats(false), left: seats(false), pauseUsed: seats(0) };
    this.state.rosters = seats(null);
    this.state.guestTeams = seats(null);
    this.state.game = null;
    this.state.replay = null;
    this.state.playUntil = null;
    this.state.expires = Date.now() + 86400000;
    if (guest) this.guestTeam(host);
  }
  // A match saved before seats had sides and owned ubus was always 1v1.
  static restore(state) {
    const room = Object.create(MatchRoom.prototype);
    state.sides ??= [0, 1]; state.owned ??= state.team ? null : [[0, 1, 2], [3, 4, 5]];
    room.state = state;
    return room;
  }
  seat(owner) { const i = this.state.players.indexOf(owner); if (i < 0) throw new Error('Not a match player.'); return i; }
  sideSeats(side) { return this.state.sides.flatMap((s, i) => s === side ? [i] : []); }
  // Seats in body order: Saffron's, then Amethyst's.
  seatOrder() { return [...this.sideSeats(0), ...this.sideSeats(1)]; }
  // How many ubus this seat may field: the side's eight, less what the side's other seats take (at least one each).
  capacity(i, side = this.state.sides[i]) {
    const s = this.state;
    return MAX_SIDE - this.sideSeats(side).reduce((sum, j) => j === i ? sum : sum + (s.rosters[j]?.length ?? 1), 0);
  }
  join(owner, guest = false, side = null) {
    const s = this.state;
    if (typeof owner !== 'string' || !owner) throw new Error('Invalid player.');
    if (s.players.includes(owner)) return this.seat(owner);
    if (s.team) {
      if (s.phase !== 'lobby' || s.players.length >= MAX_SEATS) throw new Error('Match is full.');
      const chosen = side ?? (this.sideSeats(0).length <= this.sideSeats(1).length ? 0 : 1);
      if (![0, 1].includes(chosen)) throw new Error('Invalid side.');
      if (this.capacity(-1, chosen) < 1) throw new Error('That side is full.');
      s.players.push(owner); s.sides.push(chosen);
      s.names.push(null); s.drafts.push([]); s.locked.push(false); s.connected.push(false); s.disconnectedAt.push(null);
      s.rematch.push(false); s.ready.push(false); s.left.push(false); s.rosters.push(null); s.guestTeams.push(null); s.pauseUsed.push(0);
      s.watch?.allowed.push(false);
      if (guest) this.guestTeam(owner);
      return s.players.length - 1;
    }
    if (s.phase !== 'lobby' || s.players[1]) throw new Error('Match is full.');
    s.players[1] = owner;
    // Guests have no collection, so they field three server-generated ubus they cannot keep.
    if (guest) this.guestTeam(owner);
    return 1;
  }
  claim(owner, alias) {
    const s = this.state, i = s.players.indexOf(alias);
    if (!alias || i < 0 || s.players.includes(owner)) return false;
    s.players[i] = owner;
    // A former guest who hasn't readied yet may now pick their own ubus.
    if (s.phase === 'lobby' && !s.ready[i]) { s.guestTeams[i] = null; s.rosters[i] = null; }
    return true;
  }
  // Discord display names label each side; guests have none.
  rename(owner, name) {
    this.state.names[this.seat(owner)] = typeof name === 'string' && name.trim() ? name.trim().slice(0, 32) : null;
  }
  guestTeam(owner) {
    const i = this.seat(owner);
    return this.state.guestTeams[i] ||= starterTeam(ubu).map(dna => ({ dna }));
  }
  // Moves a lobby seat to the other side. A team too big for that side has to be chosen again.
  setSide(owner, side) {
    const s = this.state, i = this.seat(owner);
    if (!s.team || s.phase !== 'lobby') throw new Error('Match already started.');
    if (![0, 1].includes(side)) throw new Error('Invalid side.');
    if (side === s.sides[i]) return;
    if (this.capacity(i, side) < 1) throw new Error('That side is full.');
    if ((s.rosters[i]?.length ?? 1) > this.capacity(i, side)) { s.rosters[i] = null; s.ready[i] = false; }
    s.sides[i] = side;
  }
  removeSeat(i) {
    const s = this.state;
    s.players.splice(i, 1); s.sides.splice(i, 1);
    for (const list of SEAT_LISTS) s[list]?.splice(i, 1);
    s.watch?.allowed.splice(i, 1);
  }
  // The host kicks off a team room once each side has someone: whoever isn't here doesn't play, and the rink sizes to who came.
  start(owner) {
    const s = this.state;
    if (s.phase !== 'lobby') throw new Error('Match already started.');
    if (!s.team || s.players[0] !== owner) throw new Error('Only the host can start.');
    const here = s.players.flatMap((_, i) => s.connected[i] ? [i] : []);
    if (!s.connected[0] || ![0, 1].every(side => here.some(i => s.sides[i] === side))) throw new Error('Each side needs a player.');
    if (here.some(i => !s.rosters[i])) throw new Error('Invalid team.');
    for (let i = s.players.length - 1; i > 0; i--) if (!s.connected[i]) this.removeSeat(i);
    s.started = true;
  }
  // A guest who hasn't chosen plays as many of their given ubus as their side has room for, with each one's first super.
  fieldGuest(owner) {
    const entries = this.guestTeam(owner).slice(0, this.capacity(this.seat(owner)));
    this.selectTeam(owner, entries, entries.map(({ dna }) => ubu.decode(ubu.fromCode(dna)).supers[0] % 8));
  }
  selectTeam(owner, entries, supers) {
    const s = this.state, i = this.seat(owner);
    if (s.phase !== 'lobby' || !Array.isArray(entries) || !Array.isArray(supers) || supers.length !== entries.length ||
        (s.team ? entries.length < 1 || entries.length > this.capacity(i) : entries.length !== 3)) throw new Error('Invalid team.');
    // Entries come from the registry or the room's guest team, never the browser.
    const roster = entries.map((entry, index) => {
      const model = ubu.decode(ubu.fromCode(entry.dna)), id = supers[index];
      if (!Number.isInteger(id) || !model.supers.map(n => n % 8).includes(id)) throw new Error('Super not available to this ubu.');
      return { dna: entry.dna, serial: entry.serial || null, superId: id };
    });
    s.rosters[i] = roster; s.ready[i] = true;
  }
  // Both players start at once: each owned team comes from the registry, a null seat is a guest's.
  readyPair(teams) {
    this.state.players.forEach((owner, i) => {
      const entries = teams[i]?.entries || this.state.guestTeams[i];
      this.selectTeam(owner, entries, teams[i]?.supers || entries.map(({ dna }) => ubu.decode(ubu.fromCode(dna)).supers[0] % 8));
    });
    this.state.quickStart = true;
  }
  // Until kickoff a ready player may go back and change their team.
  unready(owner, guest = Boolean(this.state.guestTeams[this.seat(owner)])) {
    const s = this.state, i = this.seat(owner);
    if (s.phase !== 'lobby') throw new Error('Match already started.');
    s.ready[i] = false;
    if (!guest && s.guestTeams[i]) { s.guestTeams[i] = null; s.rosters[i] = null; }
  }
  canChangeRules() {
    const s = this.state;
    return !s.left.some(Boolean) && (s.phase === 'lobby' ||
      Boolean(s.quickStart && s.phase === 'plan' && s.turn === 1 && !s.locked.some(Boolean)));
  }
  // The rules in play: the game's, frozen at kickoff, or the lobby mode's before it.
  currentRules() { return this.state.game?.rules ?? Rules.builtIn(this.state.mode); }
  changeRules(owner, mode, gameNumber) {
    this.seat(owner);
    const s = this.state;
    if (!rules.MODES.includes(mode)) throw new Error('Invalid rules.');
    if (gameNumber !== (s.gameNumber || 0)) throw new Error('The game changed. Reopen the rules to try again.');
    if (!this.canChangeRules()) throw new Error('Rules can only change before the first launch.');
    if (mode === s.mode) return;
    s.mode = mode; s.gameNumber = (s.gameNumber || 0) + 1;
    s.phase = 'lobby'; s.game = null; s.turn = 1; s.replay = null; s.playUntil = null;
    s.deadline = null; s.remaining = null; this.clearSeats(); s.started = false;
    s.ready = s.players.map(() => Boolean(s.quickStart));
  }
  clearSeats() {
    const s = this.state;
    s.drafts = s.team ? s.players.map(() => []) : [hold(), hold()];
    s.locked = s.players.map(() => false);
    if (s.team) s.owned = null;
  }
  // Leaving ends the match for both players: a lobby guest frees their seat, anyone else concedes.
  leave(owner, now) {
    const s = this.state, i = this.seat(owner);
    if (s.team && s.phase === 'lobby' && i > 0) { this.removeSeat(i); return; }
    // A team plays on without someone who leaves. Their ubus keep their last plan; the side concedes when nobody is left.
    if (s.team && s.game && s.phase !== 'over') {
      s.left[i] = true; s.connected[i] = false; s.disconnectedAt[i] ??= now; s.locked[i] = true; s.pauseUsed[i] = PAUSE_BUDGET_MS;
      if (this.sideSeats(s.sides[i]).every(seat => s.left[seat])) {
        s.phase = 'over'; s.winner = 1 - s.sides[i]; s.rematch = s.players.map(() => false);
        s.deadline = null; s.remaining = null; s.playUntil = null; s.replay = null;
      } else if (s.phase === 'plan') this.resumeClock(now);
      return;
    }
    if (s.phase === 'lobby' && i === 1 && !s.paired) {
      s.players[1] = null; s.names[1] = null; s.rosters[1] = null; s.guestTeams[1] = null; s.ready[1] = false;
      s.connected[1] = false; s.disconnectedAt[1] = null;
      if (s.watch) { s.watch.allowed[1] = false; s.watch.key = null; }
      return;
    }
    if (s.phase !== 'over') { s.phase = 'over'; s.winner = s.game ? 1 - s.sides[i] : null; }
    s.left[i] = true; s.rematch = s.players.map(() => false);
    s.deadline = null; s.remaining = null; s.playUntil = null; s.replay = null;
  }
  kickoff(gameRules, previous = null) {
    const skaters = this.seatOrder().flatMap(i => this.state.rosters[i]).map(entry => {
      const model = ubu.decode(ubu.fromCode(entry.dna));
      return { stats: rules.equalStats(gameRules) ? {} : model.stats, superId: entry.superId, supers: model.supers, rating: model.rating };
    });
    const bodies = rules.kickoffBodies(P, gameRules, skaters, previous);
    bodies.forEach((b, i) => { if (i < skaters.length) b.playerIndex = i; });
    return { bodies, stats: skaters.map(s => s.stats) };
  }
  advance(now) {
    const s = this.state;
    if (s.phase === 'lobby' && (s.team ? s.started : s.ready.every(Boolean)) && s.connected.every(Boolean)) {
      // A game plays the built-in rules of the lobby's mode, frozen at kickoff; a team room's rink fits who came.
      const gameRules = s.team ? Rules.sized(s.mode, { left: this.sideSize(0), right: this.sideSize(1) }) : Rules.builtIn(s.mode);
      let next = 0;
      const owned = s.players.map(() => null);
      for (const i of this.seatOrder()) owned[i] = s.rosters[i].map(() => next++);
      s.owned = owned;
      s.game = { version: rules.VERSION, rules: gameRules, ...this.kickoff(gameRules), play: rules.newPlay({}, rules.rosterLayout(gameRules).skaters), scores: [0, 0], turn: 1 };
      s.pauseUsed = s.players.map(() => 0);
      this.beginPlanning(now);
    }
    if (s.phase === 'plan' && s.pausedAt != null && s.pauseEnds != null && now >= s.pauseEnds) this.resumeClock(s.pauseEnds);
    if (s.phase === 'resolving' && s.playUntil !== null && now >= s.playUntil) {
      s.playUntil = null;
      if (s.game.winner !== null) { s.phase = 'over'; s.winner = s.game.winner; return; }
      if (s.game.phase === 'goal') Object.assign(s.game, this.kickoff(s.game.rules, s.game.bodies));
      this.beginPlanning(now);
    }
    const moves = this.takeTurn(now);
    if (moves) {
      const result = rules.resolveTurn(P, s.game, moves);
      s.game = result.state; s.replay = result.replay;
      s.turn = s.game.turn;
      // A play is the unbroken motion since the field last rested; a goal waits for its replay.
      const settled = P.settled(s.replay.initialBodies);
      const stops = s.replay.stops.reduce((ms, stop) => ms + stop.ms, 0);
      s.playTicks = (settled ? 0 : s.playTicks || 0) + s.replay.ticks;
      s.playStops = (settled ? 0 : s.playStops || 0) + stops;
      s.playUntil = s.replay.goal === null ? now + Math.ceil(s.replay.ticks * P.DT * 1000) + stops + 750 : null;
      s.replay.startedAt = now;
    }
  }
  sideSize(side) { return this.sideSeats(side).reduce((sum, i) => sum + this.state.rosters[i].length, 0); }
  planningMs() { return rules.planningMilliseconds(this.currentRules()) ?? PLANNING_MS; }
  skipReplay(owner, startedAt, now) {
    this.seat(owner);
    const s = this.state;
    if (s.phase !== 'resolving' || s.replay?.goal == null || s.replay.startedAt !== startedAt || s.playUntil !== null) return;
    const stops = s.replay.stops.reduce((ms, stop) => ms + stop.ms, 0);
    const firstCycleEnd = startedAt + Math.ceil(s.replay.ticks * P.DT * 1000) + stops + rules.replayMilliseconds(P, s.playTicks) + (s.playStops || 0);
    s.playUntil = Math.max(now, firstCycleEnd);
  }
  connect(owner, now) {
    const s = this.state, i = this.seat(owner);
    this.chargePause(now);
    s.connected[i] = true; s.disconnectedAt[i] = null;
    if (s.phase === 'plan') this.resumeClock(now);
  }
  disconnect(owner, now) {
    const s = this.state, i = this.seat(owner);
    if (!s.connected[i]) return;
    this.chargePause(now);
    s.connected[i] = false; s.disconnectedAt[i] = now;
    if (s.phase !== 'plan') return;
    if (s.deadline !== null && !this.clockRuns()) {
      s.remaining = Math.max(0, s.deadline - now); s.deadline = null; s.pausedAt = now;
    }
    this.planPauseEnd();
  }
  // The clock runs while everyone is connected, or once every absent player has spent their pause budget.
  clockRuns() {
    const s = this.state, used = s.pauseUsed || [];
    return s.connected.every((on, i) => on || (used[i] ?? 0) >= PAUSE_BUDGET_MS);
  }
  // Bills paused time to each absent player.
  chargePause(now) {
    const s = this.state;
    if (s.phase !== 'plan' || s.pausedAt == null) return;
    const elapsed = Math.max(0, now - s.pausedAt);
    s.pauseUsed ||= s.players.map(() => 0);
    s.connected.forEach((on, i) => { if (!on) s.pauseUsed[i] = Math.min(PAUSE_BUDGET_MS, (s.pauseUsed[i] ?? 0) + elapsed); });
    s.pausedAt = Math.max(s.pausedAt, now);
  }
  planPauseEnd() {
    const s = this.state, used = s.pauseUsed || [];
    const left = s.connected.flatMap((on, i) => on ? [] : [PAUSE_BUDGET_MS - (used[i] ?? 0)]);
    s.pauseEnds = s.pausedAt != null && left.length ? s.pausedAt + Math.max(0, Math.min(...left)) : null;
  }
  resumeClock(now) {
    const s = this.state;
    this.chargePause(now);
    if (!this.clockRuns()) { this.planPauseEnd(); return; }
    if (s.remaining !== null) { s.deadline = now + s.remaining; s.remaining = null; }
    s.pausedAt = null; s.pauseEnds = null;
  }
  // Planning is open while everyone is present, or while the clock runs without an absent player.
  planOpen() {
    const s = this.state;
    return s.phase === 'plan' && (s.connected.every(Boolean) || s.deadline !== null);
  }
  beginPlanning(now) {
    const s = this.state;
    if (s.players.some(owner => !owner) || !['lobby', 'resolving'].includes(s.phase)) throw new Error('Cannot begin turn.');
    // Guarding ubus stay on guard into the next turn of the same round; other plans clear.
    const keepGuard = s.game?.phase === 'plan';
    s.phase = 'plan'; s.locked = s.left.map(Boolean);
    s.drafts = keepGuard ? s.drafts.map(draft => draft.map(p => p.guard ? { ...p, superArm: false } : idle())) : s.owned.map(bodies => hold(bodies.length));
    s.replay = null;
    const duration = this.planningMs();
    s.deadline = this.clockRuns() ? now + duration : null;
    s.remaining = s.deadline === null ? duration : null;
    s.pausedAt = s.deadline === null ? now : null;
    this.planPauseEnd();
  }
  submit(owner, turn, moves, lock, now) {
    const s = this.state, i = this.seat(owner);
    if (s.phase !== 'plan' || s.turn !== turn || s.locked[i] || s.left[i] || !this.planOpen() ||
        (s.deadline !== null && now >= s.deadline) || typeof lock !== 'boolean') throw new Error('Turn is not editable.');
    const validated = rules.validatePlans(moves, s.owned[i].length);
    if (!rules.supersOn(this.currentRules()) && validated.some(p => p.superArm)) throw new Error('These rules have no supers.');
    if (s.game) validated.forEach((p, index) => {
      const b = s.game.bodies[s.owned[i][index]];
      if (p.superArm && (b.stunned || b.meter < 100 || !b.equippedSuper)) throw new Error('Super unavailable.');
    });
    s.drafts[i] = validated; s.locked[i] = lock;
  }
  takeTurn(now) {
    const s = this.state;
    if (!this.planOpen() || !(s.locked.every(Boolean) || (s.deadline !== null && now >= s.deadline))) return null;
    s.phase = 'resolving'; s.deadline = null; s.pausedAt = null; s.pauseEnds = null;
    const moves = [];
    s.owned.forEach((bodies, i) => bodies.forEach((body, n) => { moves[body] = s.drafts[i][n]; }));
    return structuredClone(moves);
  }
  // An unlocked draft kept on a player's connection, put back when the room wakes or the connection closes. A draft
  // from an earlier turn or game is stale, and a locked seat's saved plan stands.
  restoreDraft(owner, draft) {
    const s = this.state, i = s.players.indexOf(owner);
    if (i < 0 || !draft || s.phase !== 'plan' || s.locked[i] || draft.turn !== s.turn || draft.gameNumber !== (s.gameNumber || 0)) return;
    s.drafts[i] = draft.moves;
  }
  // Who sees this seat's arrows while planning: the other players on its side, never the opponents.
  teammates(owner) {
    const s = this.state, i = this.seat(owner);
    return s.players.filter((other, seat) => seat !== i && s.sides[seat] === s.sides[i] && !s.left[seat]);
  }
  claimForfeit(owner, now) {
    const s = this.state, i = this.seat(owner), others = this.sideSeats(1 - s.sides[i]);
    if (s.phase === 'over' || !s.connected[i] || !others.length || others.some(other => !s.players[other] || s.connected[other] ||
        s.disconnectedAt[other] === null || now - s.disconnectedAt[other] < 60000)) throw new Error('Forfeit is not available.');
    s.phase = 'over'; s.winner = s.sides[i]; s.deadline = null;
    s.playUntil = null; s.replay = null;
  }
  rematch(owner, now) {
    const s = this.state, i = this.seat(owner);
    if (s.phase !== 'over') throw new Error('Match is not over.');
    if (s.left.some(Boolean)) throw new Error('Your opponent left the match.');
    s.rematch[i] = true;
    // Keep the teams for a rematch. Quick-start players are already ready for kickoff.
    if (s.rematch.every(Boolean)) {
      s.gameNumber = (s.gameNumber || 0) + 1;
      s.rematch = s.players.map(() => false); s.ready = s.players.map(() => Boolean(s.quickStart)); s.started = false; s.winner = null; s.turn = 1; s.phase = 'lobby';
      if (!s.quickStart) {
        for (let seat = 0; seat < s.players.length; seat++) {
          if (s.guestTeams[seat] && s.players[seat] && !s.players[seat].startsWith('guest:')) {
            s.guestTeams[seat] = null;
            s.rosters[seat] = null;
          }
        }
      }
      this.clearSeats(); s.deadline = null; s.remaining = null; s.playTicks = 0; s.playStops = 0;
      s.game = null; s.replay = null; s.playUntil = null; s.expires = now + 86400000;
    }
  }
  allowWatch(owner, allowed) {
    const seat = this.seat(owner);
    if (typeof allowed !== 'boolean') throw new Error('Choose whether to allow spectators.');
    const watch = this.state.watch ||= { allowed: this.state.players.map(() => false), key: null };
    watch.allowed[seat] = allowed;
    watch.key = watch.allowed.every(Boolean) ? this.state.activity ? watch.key : watch.key || crypto.randomUUID() : null;
  }
  shareWatch(owner) {
    this.seat(owner);
    if (!this.state.watch?.allowed.every(Boolean)) throw new Error('Spectating is disabled.');
    this.state.watch.key ||= crypto.randomUUID();
  }
  watchView() {
    const s = this.state;
    return { version: s.version, physicsVersion: P.VERSION, spectator: true, mode: s.mode, phase: s.phase, turn: s.turn,
      names: [...s.names], connected: [...s.connected], winner: s.winner, deadline: s.deadline, remaining: s.remaining,
      rosters: s.game ? s.rosters.map(team => team.map(({ dna, superId }) => ({ dna, superId }))) : s.players.map(() => null),
      sides: [...s.sides], planningMs: this.planningMs(),
      game: structuredClone(s.game), replay: s.phase === 'resolving' ? structuredClone(s.replay) : null,
      playUntil: s.playUntil };
  }
  // A seat sees its own roster and its teammates'; the opponents' stay hidden until kickoff. Others show without serials.
  rosterView(seat) {
    const s = this.state;
    return s.rosters.map((team, i) => i === seat ? structuredClone(team) :
      (s.game || s.sides[i] === s.sides[seat]) && team ? team.map(({ dna, superId }) => ({ dna, superId })) : null);
  }
  view(owner) {
    const s = this.state, seat = this.seat(owner);
    return { version: s.version, physicsVersion: P.VERSION, seat, mode: s.mode, phase: s.phase, turn: s.turn,
      occupied: s.players.map(Boolean), names: [...s.names], connected: [...s.connected], locked: [...s.locked],
      team: Boolean(s.team), sides: [...s.sides], owned: s.owned?.[seat] ?? null, planningMs: this.planningMs(),
      // Teammates' plans so far, for a player arriving or coming back mid-turn. Opponents' never appear here.
      teamMoves: s.team && s.phase === 'plan' ? Object.fromEntries(this.sideSeats(s.sides[seat]).filter(i => i !== seat).map(i => [i, structuredClone(s.drafts[i])])) : {},
      moves: structuredClone(s.drafts[seat]), deadline: s.deadline, remaining: s.remaining, winner: s.winner,
      ready: [...s.ready], left: [...s.left], rosters: this.rosterView(seat), planOpen: this.planOpen(),
      guestTeam: structuredClone(s.guestTeams[seat]),
      game: structuredClone(s.game), replay: s.phase === 'resolving' ? structuredClone(s.replay) : null,
      playUntil: s.playUntil, disconnectedAt: [...s.disconnectedAt], rematch: [...s.rematch],
      paired: Boolean(s.paired), challenge: Boolean(s.challenge), quickStart: Boolean(s.quickStart), gameNumber: s.gameNumber || 0,
      matchKind: s.matchKind || 'friend',
      canChangeRules: this.canChangeRules(), watchAllowed: s.watch?.allowed[seat] ?? false, watchKey: s.watch?.key ?? null };
  }
}
module.exports = { MatchRoom };
