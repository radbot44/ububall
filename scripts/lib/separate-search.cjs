'use strict';
// Load this before ububall-cpu.js in any script that plans turns and also plays them. It gives the CPU
// search its own copy of the physics and match modules, as the browser's CPU worker does: real turns use
// other body shapes, and sharing V8's compiled code between them makes the search much slower.
const { join, sep } = require('node:path');
const shared = join(__dirname, '..', '..', 'shared');
const cpu = join(shared, 'ububall-cpu.js'), physics = join(shared, 'ububall-physics.js'), match = join(shared, 'ububall-match.js');
if (!require.cache[cpu]) {
  const playPhysics = require(physics);
  require(match);
  const isPlay = id => id === physics || id === match || id.startsWith(join(shared, 'physics') + sep);
  const play = Object.entries(require.cache).filter(([id]) => isPlay(id));
  for (const [id] of play) delete require.cache[id];
  try {
    require(physics); // also sets globalThis.ububallPhysics, which ububall-cpu.js reads
    require(cpu);
  } finally {
    for (const id of Object.keys(require.cache)) if (isPlay(id)) delete require.cache[id];
    for (const [id, module] of play) require.cache[id] = module;
    globalThis.ububallPhysics = playPhysics;
  }
}
