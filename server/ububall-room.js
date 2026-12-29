'use strict';
const rules = require('../shared/ububall-match.js');
const basePhysics = require('../shared/ububall-physics.js');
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
// A dropped player's ubus go to a teammate after this long offline, and a side with nobody online forfeits after this long.
const { HANDOFF_MS, SIDE_GONE_MS, CLAIM_MS } = rules.ONLINE;
const ROOM_GOALS = [1, 3, 5, 7, 10];
// An edit can cross a lock, a pause or a deadline while in flight. The
// sender needs the current turn in that case, not a move validation error.
class TurnClosed extends Error {}
// Matchmaking and Discord's Ready and Challenge seat two players on fixed sides with three ubus each. An invite room
// (team: true) grows as players join: each seat is on a side and owns the ubus it brought, so a seat's ubus are not
// always three. The first seat still in the room is its host.
const SEAT_LISTS = ['claimed', 'reviewing', 'seatNumbers', 'names', 'avatars', 'drafts', 'locked', 'connected', 'disconnectedAt', 'rematch', 'ready', 'left', 'rosters', 'guestTeams', 'pauseUsed'];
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
    this.state.avatars = seats(null);
    this.state.rosters = seats(null);
    this.state.guestTeams = seats(null);
    this.state.game = null;
    this.state.replay = null;
    this.state.playUntil = null;
    this.state.expires = Date.now() + 86400000;
    if (team) Object.assign(this.state, { seatNumbers: [1], nextSeat: 2, rink: { size: 'auto', goals: null }, removed: [], home: null, handoffs: 0 });
    if (guest) this.guestTeam(host);
  }
  // A match saved before seats had sides and owned ubus was always 1v1.
  static restore(state) {
    const room = Object.create(MatchRoom.prototype);
    state.sides ??= [0, 1]; state.owned ??= state.team ? null : [[0, 1, 2], [3, 4, 5]];
    state.avatars ??= state.players.map(() => null);
    room.state = state;
    return room;
  }
  seat(owner) { const i = this.state.players.indexOf(owner); if (i < 0) throw new Error('Not a match player.'); return i; }
  sideSeats(side) { return this.state.sides.flatMap((s, i) => s === side ? [i] : []); }
  // Seats in body order: Saffron's, then Amethyst's.
  seatOrder() { return [...this.sideSeats(0), ...this.sideSeats(1)]; }
  hostSeat() {
    const s = this.state;
    return s.resultsHost != null && !s.left[s.resultsHost] ? s.resultsHost : s.left.indexOf(false);
  }
  promote(i) {
    const s = this.state;
    for (const list of [s.players, s.sides, ...SEAT_LISTS.map(name => s[name]), s.watch?.allowed]) {
      if (list) list.unshift(list.splice(i, 1)[0]);
    }
  }
  isHost(owner) { return this.state.players[this.hostSeat()] === owner; }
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
      if (s.removed.includes(owner)) throw new Error('The host removed you from this room.');
      if (s.phase !== 'lobby' || s.players.length >= MAX_SEATS) throw new Error('Match is full.');
      const chosen = side ?? (this.sideSeats(0).length <= this.sideSeats(1).length ? 0 : 1);
      if (![0, 1].includes(chosen)) throw new Error('Invalid side.');
      if (this.sideSeats(chosen).length >= MAX_SIDE) throw new Error('That side is full.');
      s.seatNumbers ??= s.players.map((_, index) => index + 1);
      s.nextSeat ??= s.players.length + 1;
      s.seatNumbers.push(s.nextSeat++);
      s.reviewing?.push(false); s.claimed?.push(false);
      s.players.push(owner); s.sides.push(chosen); s.avatars.push(null);
      s.names.push(null); s.drafts.push([]); s.locked.push(false); s.connected.push(false); s.disconnectedAt.push(null);
      s.rematch.push(false); s.ready.push(false); s.left.push(false); s.rosters.push(null); s.guestTeams.push(null); s.pauseUsed.push(0);
      s.watch?.allowed.push(Boolean(s.activity)); // In an Activity, watching is on until someone turns it off.
      if (guest) this.guestTeam(owner);
      this.fitSide(chosen);
      return s.players.length - 1;
    }
    if (s.phase !== 'lobby' || s.players[1]) throw new Error('Match is full.');
    s.players[1] = owner;
    if (s.claimed) s.claimed[1] = false;
    // Guests have no collection, so they field three server-generated ubus they cannot keep.
    if (guest) this.guestTeam(owner);
    return 1;
  }
  claim(owner, alias) {
    const s = this.state, i = s.players.indexOf(alias);
    if (!alias || i < 0 || s.players.includes(owner)) return false;
    s.players[i] = owner;
    if (s.guestTeams[i]) (s.claimed ??= s.players.map(() => false))[i] = true;
    // A former guest who hasn't readied yet may now pick their own ubus.
    if (s.phase === 'lobby' && (s.team || !s.ready[i])) { s.guestTeams[i] = null; s.rosters[i] = null; s.ready[i] = false; }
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
  // A side holds eight ubus: over that, the largest team gives up its last one (the newest player's, in a tie) until it fits.
  fitSide(side) {
    const s = this.state, seats = this.sideSeats(side), size = i => s.rosters[i]?.length ?? 1;
    while (seats.reduce((sum, i) => sum + size(i), 0) > MAX_SIDE) {
      const seat = seats.reduce((big, i) => size(i) >= size(big) ? i : big);
      s.rosters[seat].pop();
      s.ready[seat] = false;
    }
  }
  // Moves a lobby seat to the other side.
  setSide(owner, side) {
    const s = this.state, i = this.seat(owner);
    if (!s.team || s.phase !== 'lobby') throw new Error('Match already started.');
    if (![0, 1].includes(side)) throw new Error('Invalid side.');
    if (side === s.sides[i]) return;
    if (this.sideSeats(side).length >= MAX_SIDE) throw new Error('That side is full.');
    s.sides[i] = side;
    s.ready[i] = false;
    this.fitSide(side);
  }
  // The host sets a room's rules, and may remove a player, who can't come back in on the same link.
  setRules(owner, { mode, size, goals }) {
    const s = this.state;
    if (!s.team || !this.isHost(owner)) throw new Error('Only the host can change the rules.');
    if (s.phase !== 'lobby') throw new Error('Match already started.');
    if (!rules.MODES.includes(mode) || (size !== 'auto' && !Object.hasOwn(Rules.RINK_SIZES, size)) || (goals !== null && !ROOM_GOALS.includes(goals))) throw new Error('Invalid rules.');
    if (s.mode !== mode || s.rink.size !== size || s.rink.goals !== goals) s.ready.fill(false);
    s.mode = mode; s.rink = { size, goals };
  }
  // In a team room this is a signal to the host. Only start() can open the match.
  signalReady(owner, ready) {
    const s = this.state, i = this.seat(owner);
    if (!s.team || s.phase !== 'lobby') throw new Error('Invalid lobby.');
    if (typeof ready !== 'boolean' || !s.rosters[i] || !s.connected[i]) throw new Error('Invalid team.');
    s.ready[i] = ready;
  }
  remove(owner, seat) {
    const s = this.state;
    if (!s.team || !this.isHost(owner)) throw new Error('Only the host can remove players.');
    if (s.phase !== 'lobby') throw new Error('Match already started.');
    if (!Number.isInteger(seat) || !s.players[seat] || s.players[seat] === owner) throw new Error('Invalid player.');
    const removed = s.players[seat];
    s.removed.push(removed);
    this.removeSeat(seat);
    return removed;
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
    if (!s.team || !this.isHost(owner)) throw new Error('Only the host can start.');
    const here = s.players.flatMap((_, i) => s.connected[i] ? [i] : []);
    if (!s.connected[0] || ![0, 1].every(side => here.some(i => s.sides[i] === side))) throw new Error('Each side needs a player.');
    if (here.some(i => s.reviewing?.[i])) throw new Error('Players are still reviewing results.');
    if (here.some(i => !s.rosters[i])) throw new Error('Invalid team.');
    for (let i = s.players.length - 1; i > 0; i--) if (!s.connected[i]) this.removeSeat(i);
    s.started = true;
  }
  // A guest who hasn't chosen plays their given ubus, each with its first super.
  fieldGuest(owner) {
    const entries = this.guestTeam(owner);
    this.fieldTeam(owner, entries, entries.map(({ dna }) => ubu.decode(ubu.fromCode(dna)).supers[0] % 8));
  }
  // Entries come from the registry or the room's guest team, never the browser.
  makeRoster(entries, supers) {
    return entries.map((entry, index) => {
      const model = ubu.decode(ubu.fromCode(entry.dna)), id = supers[index];
      if (!Number.isInteger(id) || !model.supers.map(n => n % 8).includes(id)) throw new Error('Super not available to this ubu.');
      return { dna: entry.dna, ...(entry.edition && { edition: entry.edition }), serial: entry.serial || null, superId: id };
    });
  }
  // Someone arriving with the team they saved: their side makes room for them.
  fieldTeam(owner, entries, supers) {
    const s = this.state, i = this.seat(owner);
    s.rosters[i] = this.makeRoster(entries, supers); s.ready[i] = false;
    this.fitSide(s.sides[i]);
  }
  // A team chosen on the board: it takes the room its side has left, so another player keeps theirs.
  selectTeam(owner, entries, supers) {
    const s = this.state, i = this.seat(owner);
    if (s.phase !== 'lobby' || !Array.isArray(entries) || !Array.isArray(supers) || supers.length !== entries.length ||
        (s.team ? entries.length < 1 : entries.length !== 3)) throw new Error('Invalid team.');
    s.rosters[i] = this.makeRoster(entries, supers);
    if (s.team) s.rosters[i].length = Math.min(s.rosters[i].length, this.capacity(i));
    s.ready[i] = !s.team;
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
  currentRules() { return this.state.game ? this.state.game.rules : Rules.builtIn(this.state.mode); }
  gamePhysics() { return rules.physics(basePhysics, this.state.game.rules); }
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
    if (s.team) { s.owned = null; s.home = null; }
  }
  // Leaving ends the match for both players: a lobby guest frees their seat, anyone else concedes.
  leave(owner, now) {
    const s = this.state, i = this.seat(owner);
    if (s.team) {
      // Before kickoff the seat just frees up, and the next player becomes host if it was the host's. Once a match has
      // begun the ubus go to a teammate at once, and a side with nobody left concedes.
      if (s.phase === 'lobby') this.removeSeat(i);
      else {
        s.left[i] = true; s.connected[i] = false; s.disconnectedAt[i] ??= now; s.locked[i] = true;
        if (s.phase !== 'over' && this.sideSeats(s.sides[i]).every(seat => s.left[seat])) this.endMatch(1 - s.sides[i]);
        else if (s.phase !== 'over') this.handOver(now);
      }
      if (this.hostSeat() < 0) { s.phase = 'over'; s.expires = now + 1000; }
      return;
    }
    if (s.phase === 'lobby' && i === 1 && !s.paired) {
      s.avatars[1] = null;
      s.players[1] = null; s.names[1] = null; s.rosters[1] = null; s.guestTeams[1] = null; s.ready[1] = false;
      s.connected[1] = false; s.disconnectedAt[1] = null;
      if (s.watch) { s.watch.allowed[1] = false; s.watch.key = null; }
      return;
    }
    if (s.phase !== 'over') { s.phase = 'over'; s.winner = s.game ? 1 - s.sides[i] : null; }
    s.left[i] = true; s.rematchAt = null; s.rematch = s.players.map(() => false);
    s.deadline = null; s.remaining = null; s.playUntil = null; s.replay = null;
  }
  kickoff(gameRules, previous = null) {
    const skaters = this.seatOrder().flatMap(i => this.state.rosters[i]).map(entry => {
      const model = ubu.decode(ubu.fromCode(entry.dna));
      return { stats: rules.equalStats(gameRules) ? {} : model.stats, superId: entry.superId, supers: model.supers, rating: model.rating };
    });
    const bodies = rules.kickoffBodies(basePhysics, gameRules, skaters, previous);
    bodies.forEach((b, i) => { if (i < skaters.length) b.playerIndex = i; });
    return { bodies, stats: skaters.map(s => s.stats) };
  }
  endMatch(winner) {
    const s = this.state;
    s.phase = 'over'; s.winner = winner; s.rematch = s.players.map(() => false);
    s.deadline = null; s.remaining = null; s.playUntil = null; s.replay = null;
  }
  // The rink the host chose, or the one that fits who came if theirs is too small.
  roomRules() {
    const s = this.state, teams = { left: this.sideSize(0), right: this.sideSize(1) };
    try { return Rules.sized(s.mode, { ...teams, ...s.rink }); }
    catch { return Rules.sized(s.mode, { ...teams, goals: s.rink.goals }); }
  }
  // Who takes a dropped player's ubus: the teammate online with the fewest.
  taker(i) {
    const s = this.state;
    return this.sideSeats(s.sides[i]).filter(j => j !== i && s.connected[j] && !s.left[j])
      .reduce((best, j) => best < 0 || s.owned[j].length < s.owned[best].length ? j : best, -1);
  }
  // Moves an ubu and its plan between seats. A seat's ubus stay in body order, which its moves follow.
  moveBody(from, to, body) {
    const s = this.state, at = s.owned[from].indexOf(body), plan = s.drafts[from].splice(at, 1)[0];
    s.owned[from].splice(at, 1);
    const place = s.owned[to].findIndex(b => b > body), into = place < 0 ? s.owned[to].length : place;
    s.owned[to].splice(into, 0, body); s.drafts[to].splice(into, 0, plan);
  }
  handOver(now, opening = false) {
    const s = this.state;
    s.players.forEach((_, i) => {
      if (s.connected[i] || !s.owned[i].length || (!s.left[i] && now - s.disconnectedAt[i] < HANDOFF_MS)) return;
      // Don't interrupt a short final aim window. An explicit exit still transfers immediately.
      if (!s.left[i] && !opening && (s.phase !== 'plan' || s.deadline - now < 5000)) return;
      const to = this.taker(i);
      if (to < 0) return;
      for (const body of [...s.owned[i]]) this.moveBody(i, to, body);
      s.handoffs++;
    });
  }
  // A player who came back takes their own ubus again as the next turn starts.
  takeBack() {
    const s = this.state;
    s.players.forEach((_, i) => {
      if (!s.connected[i] || s.left[i]) return;
      for (const body of s.home[i]) if (!s.owned[i].includes(body)) this.moveBody(s.owned.findIndex(list => list.includes(body)), i, body);
    });
  }
  // A side with nobody online forfeits soon, so dropping out can't stall a match; if both sides are gone, nobody wins.
  endGoneSides(now) {
    const s = this.state, gone = [0, 1].map(side => {
      const seats = this.sideSeats(side);
      return !seats.some(i => s.connected[i]) && now - Math.max(...seats.map(i => s.disconnectedAt[i] ?? 0)) >= SIDE_GONE_MS;
    });
    if (gone[0] || gone[1]) this.endMatch(gone[0] && gone[1] ? null : gone[0] ? 1 : 0);
  }
  // A host gone from the lobby stops being host once someone else is here, so the room can still start.
  replaceAbsentHost(now) {
    const s = this.state, host = this.hostSeat();
    const next = s.connected.findIndex((on, i) => on && !s.left[i]);
    if (host < 0 || s.connected[host] || next < 0 || s.disconnectedAt[host] == null || now - s.disconnectedAt[host] < HANDOFF_MS) return;
    // A finished game still references the original seats. Reorder only when the board opens.
    if (s.phase === 'over') s.resultsHost = next;
    else this.promote(next);
    s.handoffs++;
  }
  // When the server next has to look again for a room's drops.
  nextDropCheck(now) {
    const s = this.state;
    if (!s.team) return null;
    if (s.phase === 'over') {
      const dropped = s.disconnectedAt[this.hostSeat()];
      return dropped != null && dropped + HANDOFF_MS > now ? dropped + HANDOFF_MS : null;
    }
    const seats = s.players.flatMap((_, i) => !s.connected[i] && s.disconnectedAt[i] !== null ? [i] : []);
    const times = seats.flatMap(i => s.phase === 'lobby' ? [s.disconnectedAt[i] + HANDOFF_MS] : [s.disconnectedAt[i] + HANDOFF_MS, s.disconnectedAt[i] + SIDE_GONE_MS]);
    return times.filter(t => t > now).reduce((soonest, t) => soonest === null || t < soonest ? t : soonest, null);
  }
  advance(now) {
    const s = this.state;
    if (s.rematchAt && now >= s.rematchAt) this.restartDuel(now);
    if (s.team && (s.phase === 'lobby' || s.phase === 'over')) this.replaceAbsentHost(now);
    if (s.team && s.game && s.phase !== 'over') {
      this.endGoneSides(now);
      if (s.phase === 'over') return;
      this.handOver(now);
    }
    if (s.phase === 'lobby' && (s.team ? s.started : s.ready.every(Boolean) && s.connected.every(Boolean))) {
      // A game plays the built-in rules of the lobby's mode, frozen at kickoff; a team room's rink fits who came.
      const gameRules = s.team ? this.roomRules() : Rules.builtIn(s.mode);
      // Series follow the people playing together, including when both benches switch ends.
      const groups = [0, 1].map(side => JSON.stringify(this.sideSeats(side).map(i => s.players[i]).sort()));
      if (s.groups?.[0] === groups[1] && s.groups[1] === groups[0]) s.series.reverse();
      else if (s.groups?.some((g, side) => g !== groups[side])) s.series = [0, 0];
      s.groups = groups;
      s.reviewing = null;
      let next = 0;
      const owned = s.players.map(() => null);
      for (const i of this.seatOrder()) owned[i] = s.rosters[i].map(() => next++);
      s.owned = owned;
      if (s.team) s.home = structuredClone(owned);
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
      const P = this.gamePhysics();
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
    const P = this.gamePhysics();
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
    if (s.rematchAt) { s.rematchAt = null; s.rematch.fill(false); }
    if (s.phase !== 'plan') return;
    if (s.deadline !== null && !this.clockRuns()) {
      s.remaining = Math.max(0, s.deadline - now); s.deadline = null; s.pausedAt = now;
    }
    this.planPauseEnd();
  }
  // The clock runs while everyone is connected, or once every absent player has spent their pause budget. With nobody
  // left it stays stopped, so the match sleeps until someone is back or it expires.
  clockRuns() {
    const s = this.state, used = s.pauseUsed || [];
    if (s.team) return true; // A room's clock never pauses: a teammate takes over, or the side forfeits.
    return s.connected.some(Boolean) && s.connected.every((on, i) => on || (used[i] ?? 0) >= PAUSE_BUDGET_MS);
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
    s.pauseEnds = s.pausedAt != null && s.connected.some(Boolean) ? s.pausedAt + Math.max(0, ...left) : null;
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
    if (s.team && s.phase === 'resolving') this.takeBack();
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
    if (s.team) this.handOver(now, true);
  }
  submit(owner, turn, moves, lock, now) {
    const s = this.state, i = this.seat(owner);
    if (typeof lock !== 'boolean') throw new Error('Invalid message.');
    if (s.phase !== 'plan' || s.turn !== turn || s.locked[i] || s.left[i] || !s.owned[i].length || !this.planOpen() ||
        (s.deadline !== null && now >= s.deadline)) throw new TurnClosed('Turn is not editable.');
    const validated = rules.validatePlans(moves, s.owned[i].length);
    if (validated.some(p => p.superArm)) {
      if (!rules.supersOn(s.game.rules)) throw new Error('These rules have no supers.');
      const P = this.gamePhysics();
      if (validated.some((p, index) => p.superArm && !rules.superAvailable(P, s.game.bodies[s.owned[i][index]]))) throw new Error('Super unavailable.');
    }
    s.drafts[i] = validated; s.locked[i] = lock;
  }
  takeTurn(now) {
    const s = this.state;
    if (!this.planOpen()) return null;
    // A room doesn't wait for a player offline or with no ubus; their last plan stands.
    const allIn = s.team ? s.connected.some(Boolean) && s.players.every((_, i) => s.locked[i] || !s.connected[i] || !s.owned[i].length) : s.locked.every(Boolean);
    if (!(allIn || (s.deadline !== null && now >= s.deadline))) return null;
    s.phase = 'resolving'; s.deadline = null; s.pausedAt = null; s.pauseEnds = null;
    const moves = [];
    s.owned.forEach((bodies, i) => bodies.forEach((body, n) => { moves[body] = s.drafts[i][n]; }));
    return structuredClone(moves);
  }
  // An unlocked draft kept on a player's connection, put back when the room wakes or the connection closes. A draft
  // from an earlier turn or game is stale, and a locked seat's saved plan stands.
  restoreDraft(owner, draft) {
    const s = this.state, i = s.players.indexOf(owner);
    if (i < 0 || !draft || s.phase !== 'plan' || s.locked[i] || draft.turn !== s.turn || draft.gameNumber !== (s.gameNumber || 0) || draft.moves.length !== s.owned[i].length) return;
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
        s.disconnectedAt[other] === null || now - s.disconnectedAt[other] < CLAIM_MS)) throw new Error('Forfeit is not available.');
    s.phase = 'over'; s.winner = s.sides[i]; s.deadline = null;
    s.playUntil = null; s.replay = null;
  }
  seriesScore() {
    const s = this.state, score = [...(s.series ?? [0, 0])];
    if (s.phase === 'over' && s.winner != null && s.game) score[s.winner]++;
    return score;
  }
  // The first return opens the board. Everyone else can keep reviewing their own final.
  backToBoard(owner, now) {
    const s = this.state;
    if (s.phase === 'lobby' && s.reviewing) { s.reviewing[this.seat(owner)] = false; return; }
    if (s.phase !== 'over') throw new Error('Match is not over.');
    s.series = this.seriesScore();
    if (this.hostSeat() > 0) this.promote(this.hostSeat());
    s.resultsHost = null;
    for (let i = s.players.length - 1; i >= 0; i--) if (s.left[i]) this.removeSeat(i);
    s.reviewing = s.players.map(player => player !== owner);
    this.resetGame(now);
  }
  resetGame(now) {
    const s = this.state;
    s.gameNumber = (s.gameNumber || 0) + 1;
    s.started = false; s.winner = null; s.turn = 1; s.phase = 'lobby'; s.handoffs = 0;
    s.rematch.fill(false); s.rematchAt = null; s.offer = null; s.ready.fill(false); s.pauseUsed.fill(0);
    this.clearSeats(); s.deadline = null; s.remaining = null; s.playTicks = 0; s.playStops = 0;
    s.game = null; s.replay = null; s.playUntil = null; s.expires = now + 86400000;
  }
  restartDuel(now) {
    const s = this.state, offer = s.offer;
    s.series = this.seriesScore();
    if (offer === 'swap') {
      s.seatNumbers ??= [1, 2];
      for (const list of [s.players, ...SEAT_LISTS.map(name => s[name]), s.watch?.allowed]) list?.reverse();
    }
    // A guest who signed in during play gets a fresh team choice. Never infer this from a name prefix.
    let choose = offer === 'teams';
    for (let i = 0; i < 2; i++) {
      if (s.guestTeams[i] && s.claimed?.[i]) {
        s.guestTeams[i] = null; s.rosters[i] = null; choose = true;
      }
    }
    this.resetGame(now);
    if (choose) s.quickStart = false;
    else s.ready.fill(true);
  }
  rematch(owner, now, data = {}) {
    const s = this.state, i = this.seat(owner);
    if (s.left[i]) throw new Error('Not a match player.');
    if (s.team) {
      if (data.gameNumber != null && data.gameNumber !== (s.gameNumber || 0) &&
          !(s.reviewing && data.gameNumber === s.gameNumber - 1)) throw new Error('Match is not over.');
      return this.backToBoard(owner, now);
    }
    if (s.phase !== 'over' || (data.gameNumber != null && data.gameNumber !== (s.gameNumber || 0))) throw new Error('Match is not over.');
    if (s.left.some(Boolean)) throw new Error('Your opponent left the match.');
    if (data.offer === 'cancel') {
      if (s.rematch[i]) { s.rematch.fill(false); s.offer = null; s.rematchAt = null; }
      return;
    }
    const offer = data.offer ?? 'same';
    if (!['same', 'teams', 'swap'].includes(offer) || (s.rematch.some(Boolean) && s.offer !== offer)) throw new Error('Invalid message.');
    if (s.rematchAt) return;
    s.offer = offer;
    s.rematch[i] = true;
    if (s.rematch.every(Boolean) && !s.connected.every(Boolean)) s.rematch[1 - i] = false;
    if (s.rematch.every(Boolean)) {
      if (offer === 'teams') this.restartDuel(now);
      else s.rematchAt = now + 3000;
    }
  }
  canShareWatch() {
    return this.state.watch?.allowed.every(Boolean) ?? false;
  }
  allowWatch(owner, allowed) {
    const seat = this.seat(owner);
    if (typeof allowed !== 'boolean') throw new Error('Choose whether to allow spectators.');
    const watch = this.state.watch ||= { allowed: this.state.players.map(() => false), key: null };
    watch.allowed[seat] = allowed;
    watch.key = this.canShareWatch() ? this.state.activity ? watch.key : watch.key || crypto.randomUUID() : null;
  }
  shareWatch(owner) {
    this.seat(owner);
    if (!this.canShareWatch()) throw new Error('Spectating is disabled.');
    this.state.watch.key ||= crypto.randomUUID();
  }
  watchView() {
    const s = this.state;
    return { version: s.version, physicsVersion: basePhysics.VERSION, spectator: true, mode: s.mode, phase: s.phase, turn: s.turn,
      names: [...s.names], seatNumbers: s.seatNumbers, gameNumber: s.gameNumber || 0, connected: [...s.connected], winner: s.winner, deadline: s.deadline, remaining: s.remaining,
      rosters: s.game ? s.rosters.map(team => team.map(({ dna, superId, edition }) => ({ dna, superId, ...(edition && { edition }) }))) : s.players.map(() => null),
      sides: [...s.sides], planningMs: this.planningMs(), team: Boolean(s.team), owners: s.owned ?? null, left: [...s.left],
      disconnectedAt: [...s.disconnectedAt], takers: this.takers(),
      game: structuredClone(s.game), replay: s.phase === 'resolving' ? structuredClone(s.replay) : null,
      playUntil: s.playUntil };
  }
  // A seat sees its own roster and its teammates'; the opponents' stay hidden until kickoff. Others show without serials.
  rosterView(seat) {
    const s = this.state;
    return s.rosters.map((team, i) => i === seat ? structuredClone(team) :
      (s.game || s.sides[i] === s.sides[seat]) && team ? team.map(({ dna, superId, edition }) => ({ dna, superId, ...(edition && { edition }) })) : null);
  }
  // For a banner: who would take each offline player's ubus.
  takers() {
    const s = this.state;
    return s.team && s.owned ? s.players.map((_, i) => !s.connected[i] && s.owned[i].length ? this.taker(i) : -1) : null;
  }
  view(owner) {
    const s = this.state, seat = this.seat(owner);
    return { version: s.version, physicsVersion: basePhysics.VERSION, seat, mode: s.mode, phase: s.phase, turn: s.turn,
      occupied: s.players.map(Boolean), names: [...s.names], connected: [...s.connected], locked: [...s.locked],
      ...(s.avatars.some(Boolean) && { avatars: [...s.avatars] }),
      seatNumbers: s.seatNumbers, series: this.seriesScore(), offer: s.offer, rematchAt: s.rematchAt,
      pauseEnds: s.pauseEnds, reviewing: s.reviewing, home: s.home,
      team: Boolean(s.team), sides: [...s.sides], owned: s.owned?.[seat] ?? null, owners: s.owned ?? null, planningMs: this.planningMs(),
      ...(s.team ? { hostSeat: this.hostSeat(), rink: { ...s.rink }, counts: s.rosters.map(team => team?.length ?? 0), takers: this.takers() } : {}),
      // Teammates' plans so far, for a player arriving or coming back mid-turn. Opponents' never appear here.
      teamMoves: s.team && s.phase === 'plan' ? Object.fromEntries(this.sideSeats(s.sides[seat]).filter(i => i !== seat).map(i => [i, structuredClone(s.drafts[i])])) : {},
      moves: structuredClone(s.drafts[seat]), deadline: s.deadline, remaining: s.remaining, winner: s.winner,
      ready: [...s.ready], left: [...s.left], rosters: this.rosterView(seat), planOpen: this.planOpen(),
      guestTeam: structuredClone(s.guestTeams[seat]),
      game: structuredClone(s.game), replay: s.phase === 'resolving' ? structuredClone(s.replay) : null,
      playUntil: s.playUntil, disconnectedAt: [...s.disconnectedAt], rematch: [...s.rematch],
      paired: Boolean(s.paired), challenge: Boolean(s.challenge), quickStart: Boolean(s.quickStart), gameNumber: s.gameNumber || 0,
      matchKind: s.matchKind || 'friend',
      canChangeRules: s.team ? s.phase === 'lobby' && this.isHost(owner) : this.canChangeRules(), watchAllowed: s.watch?.allowed[seat] ?? false,
      canShareWatch: this.canShareWatch(), watchKey: s.watch?.key ?? null };
  }
}
module.exports = { MatchRoom, HANDOFF_MS, SIDE_GONE_MS, TurnClosed };
