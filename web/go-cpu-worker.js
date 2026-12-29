'use strict';
importScripts('arcade-go.js', 'arcade-cpu.js');
self.onmessage = ({ data: { game, id, budget } }) => self.postMessage(arcadeCpu.choose(game, id, budget));
