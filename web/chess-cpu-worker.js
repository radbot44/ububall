'use strict';
importScripts('arcade-chess.js', 'chess-cpu.js');
self.onmessage = ({ data: { game, id, budget } }) => self.postMessage(chessCpu.choose(game, id, budget));
