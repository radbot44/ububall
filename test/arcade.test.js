'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Go = require('../shared/arcade-go');
const Checkers = require('../shared/arcade-checkers');
const Chess = require('../shared/arcade-chess');
const Room = require('../shared/arcade-room');

test('Go captures precede suicide checks and positional ko survives storage and changed faces', () => {
  for (const size of [9, 13, 19]) {
    const g = Go.create({ ...Go.defaults, size }, 'fixture');
    const move = p => Go.play(g, g.turn, { action: 'place', point: p });
    // A single Amethyst stone at B2, surrounded except for C2, which is itself surrounded.
    [1, 2, size, size + 1, 2 * size + 1, size + 3, size * 4, 2 * size + 2, size + 2].forEach(move);
    assert.deepEqual(g.taken, [1, 0]);
    assert.equal(g.board[size + 1], 0);
    const restored = structuredClone(g);
    assert.throws(() => Go.play(restored, 1, { action: 'place', point: size + 1 }), /Ko/);
    assert.deepEqual(restored, g);
    assert.throws(() => move(0), /liberties/);
    assert.throws(() => move(size + 2), /empty/);
    move(5 * size);
    move(6 * size);
    move(size + 1);
    assert.deepEqual(g.taken, [1, 1]);
    assert.deepEqual(Go.replay(g).board, g.board);
  }
});

test('area scoring excludes prisoners, resets agreement on edits and lets either side resume a dispute', () => {
  const g = Go.create(Go.defaults, 'fixture');
  const play = (action, point, side = g.turn) => Go.play(g, side, { action, point });
  for (let y = 0; y < 9; y++) { play('place', y * 9 + 2); play('place', y * 9 + 6); }
  play('pass'); play('pass');
  assert.deepEqual(Go.score(g).total, [27, 34.5]);
  play('accept', null, 1);
  play('mark', 2);
  assert.equal(g.dead.length, 9);
  assert.deepEqual(g.accepted, [false, false]);
  play('resume');
  assert.deepEqual(g.dead, []);
  play('place', 0); play('pass'); play('pass');
  play('accept', null, 1); play('accept', null, 0);
  assert.deepEqual(g.result, { winner: 1, reason: 'score' });
  assert.deepEqual(Go.score(g).total, [27, 34.5]);
});

test('room clock freezes on a drop, resumes from remaining time, and a side swap keeps seat scores', () => {
  const s = Room.create({ ...Go.defaults, minutes: 5, first: 1 });
  const act = (i, action, now) => Room.act(s, i, { action }, now);
  act(0, 'ready', 0); act(1, 'ready', 1);
  Room.presence(s, 1, false, 1001);
  assert.equal(Room.deadline(s), null);
  assert.throws(() => act(0, 'claim', 1500), /reconnect/);
  Room.presence(s, 1, true, 25001);
  assert.equal(Room.deadline(s), 324001);
  act(1, 'pass', 324001);
  assert.deepEqual(s.game.result, { winner: 1, reason: 'time' });
  act(0, 'swap', 325000);
  assert.equal(s.number, 1);
  act(1, 'swap', 326000);
  assert.equal(s.settings.first, 0);
  assert.deepEqual(s.wins, [1, 0]);
  assert.equal(s.number, 2);
});

test('Checkers enforces a whole jump sequence across storage and stops at the crown row', () => {
  let g = Checkers.create(Checkers.defaults, 'fixture');
  g.board.fill(0);
  g.board[49] = 13; g.board[56] = 14;
  for (const [i, p] of [42, 26, 10, 12, 5].entries()) g.board[p] = -1 - i;
  g.taken = [7, 10];
  const play = (from, point, side = g.turn) => Checkers.play(g, side, { action: 'move', from, point });
  assert.throws(() => play(49, 40)); // A jump is available elsewhere on this diagonal.
  play(49, 35);
  g = structuredClone(g);
  assert.equal(g.forced, 35);
  assert.throws(() => play(56, 49));
  assert.throws(() => play(35, 17, 1));
  play(35, 17); play(17, 3);
  assert.equal(g.turn, 1); // The newly crowned piece cannot jump backwards yet.
  assert.equal(Checkers.king(g.board[3]), true);
  assert.equal(Checkers.face(g.board[3]), 13);
  play(5, 14); play(3, 21); play(21, 7);
  assert.deepEqual(g.result, { winner: 0, reason: 'sweep' });
});

test('Checkers counts repeated positions including side and crowns and wins by blockade', () => {
  const g = Checkers.create(Checkers.defaults, 'fixture');
  g.board.fill(0);
  g.board[56] = 45; g.board[7] = -35;
  const play = (from, point) => Checkers.play(g, g.turn, { action: 'move', from, point });
  for (let i = 0; i < 2; i++) {
    play(56, 49); play(7, 14); play(49, 56); play(14, 7);
  }
  assert.equal(g.result, null);
  play(56, 49);
  assert.deepEqual(g.result, { winner: null, reason: 'repetition' });
  const stuck = Checkers.create(Checkers.defaults, 'fixture');
  stuck.board.fill(0);
  stuck.board[40] = -1; stuck.board[58] = 13; stuck.board[56] = 14;
  Checkers.play(stuck, 0, { action: 'move', from: 56, point: 49 });
  assert.deepEqual(stuck.result, { winner: 0, reason: 'blocked' });
});

test('Chess preserves castling rights, en passant and check across storage and replay', () => {
  let g = Chess.create(Chess.defaults, 'fixture');
  const play = (from, point) => Chess.play(g, g.turn, { action: 'move', from, point });
  play(52, 36); play(8, 16); play(36, 28); play(11, 27);
  g = JSON.parse(JSON.stringify(g));
  play(28, 19);
  assert.equal(g.board[27], 0);
  assert.equal(g.lastMove, 'exd6');
  play(12, 19); play(62, 45); play(1, 18); play(61, 52); play(6, 21);
  const rook = g.board[63];
  play(60, 62);
  assert.equal(g.board[61], rook);
  assert.equal(g.rights, 12);
  assert.deepEqual(Chess.replay(g), g);
  g = Chess.create(Chess.defaults, 'fixture');
  play(53, 45); play(12, 28); play(54, 38); play(3, 39);
  assert.deepEqual(g.result, { winner: 1, reason: 'mate' });
  assert.equal(g.lastMove, 'Qh4#');
  assert.deepEqual(Chess.replay(g), g);
});

test('Chess validates promotion and keeps the original ubu when a pawn takes a rook', () => {
  const g = Chess.create(Chess.defaults, 'fixture'), face = Chess.face(g.board[48]);
  const play = (from, point, promote) => Chess.play(g, g.turn, { action: 'move', from, point, promote });
  play(48, 32); play(15, 31); play(32, 24); play(31, 39);
  play(24, 16); play(39, 47); play(16, 9); play(47, 54);
  assert.throws(() => play(9, 0));
  assert.throws(() => play(9, 0, 6));
  play(9, 0, 2);
  assert.equal(Chess.names[Chess.role(g.board[0])], 'knight');
  assert.equal(Chess.face(g.board[0]), face);
  assert.equal(g.rights, 7);
  assert.deepEqual(Chess.replay(g), g);
});

test('switch requests cannot stop a running clock, persist through a drop or bypass consent', () => {
  const s = Room.create({ ...Checkers.defaults, minutes: 5 });
  const offer = { action: 'switch', kind: 'go', alone: true };
  Room.act(s, 0, { action: 'ready' }, 0);
  Room.act(s, 1, { action: 'ready' }, 10);
  Room.act(s, 1, offer, 50);
  assert.equal(Room.deadline(s), 300010);
  assert.throws(() => Room.act(s, 1, { action: 'acceptSwitch' }, 55));
  Room.act(s, 0, { action: 'move', from: 42, point: 35 }, 100);
  assert.equal(s.offer, null);
  Room.act(s, 0, offer, 110);
  Room.presence(s, 1, false, 120);
  assert.equal(s.offer, null);
  assert.throws(() => Room.act(s, 0, offer, 130));
  Room.presence(s, 1, true, 150);
  Room.act(s, 0, offer, 200);
  Room.act(s, 1, { action: 'acceptSwitch' }, 300130);
  assert.equal(s.game.result.reason, 'time');
  assert.equal(s.offer, null);
  assert.deepEqual(s.wins, [1, 0]);
});
