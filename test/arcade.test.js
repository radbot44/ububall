'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Go = require('../shared/arcade-go');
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
