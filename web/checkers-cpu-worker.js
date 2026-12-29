'use strict';
importScripts('arcade-checkers.js', 'checkers-cpu.js');
self.onmessage = ({ data: { game, id, budget } }) => self.postMessage(checkersCpu.choose(game, id, budget));
