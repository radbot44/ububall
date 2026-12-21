'use strict';
// CPU response time per difficulty on representative positions, single-threaded, in this Node.
// Run with: node scripts/bench-cpu.cjs [--positions 8] [--modes standard,pulse] [--levels easy,...]
// Positions come from seeded rosters after a few Easy-vs-Easy turns, so every run plans the same ones.
const { readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { performance } = require('node:perf_hooks');
require('./lib/separate-search.cjs');
const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const C = require('../shared/ububall-cpu.js');
const { initialState, kickoff } = require('./cpu-simulation.cjs');

const args = Object.fromEntries(process.argv.slice(2).reduce((out, a, i, all) => (a.startsWith('--') ? [...out, [a.slice(2), all[i + 1]]] : out), []));
const POSITIONS = Number(args.positions || 8);
const MODES = (args.modes || 'standard,pulse').split(',');
const LEVELS = (args.levels || 'easy,medium,hard,insane,god,ballistic').split(',');

function positions(mode) {
  const out = [];
  for (let seed = 1; out.length < POSITIONS; seed++) {
    let state = initialState(seed, mode);
    const turns = seed % 4;
    for (let n = 0; n < turns && state.winner === null; n++) {
      if (state.phase === 'goal') kickoff(state);
      const moves = [...C.plan(state, 0, { level: 'easy', seed: seed * 31 + n }).plans, ...C.plan(state, 1, { level: 'easy', seed: seed * 37 + n }).plans];
      state = M.resolveTurn(P, state, moves, { effects: false }).state;
    }
    if (state.phase === 'goal') kickoff(state);
    if (state.winner === null) out.push(state);
  }
  return out;
}
function weightsFor(mode) {
  const file = join(__dirname, '..', 'web', 'assets', M.rule(mode, 'pulse') ? 'ububall-net-pulse.bin' : 'ububall-net-standard.bin');
  return existsSync(file) ? C.parseWeights(readFileSync(file)) : null;
}
const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

console.log(`node ${process.version}, ${POSITIONS} positions per mode, team 1 planning`);
console.log('mode      level      median ms   p90 ms   max ms   simulations (median)');
for (const mode of MODES) {
  const states = positions(mode), nnModel = weightsFor(mode);
  for (const level of LEVELS) {
    if (level === 'ballistic' && !nnModel) { console.log(`${mode.padEnd(9)} ${level.padEnd(10)} (no weights)`); continue; }
    const config = { level, ...(level === 'ballistic' ? { nnModel } : {}) };
    C.plan(states[0], 1, { ...config, seed: 1 }); // warm up
    const times = [], sims = [];
    states.forEach((s, i) => {
      const started = performance.now();
      const { diagnostics } = C.plan(s, 1, { ...config, seed: 100 + i });
      times.push(performance.now() - started); sims.push(diagnostics?.simulations ?? 0);
    });
    times.sort((a, b) => a - b); sims.sort((a, b) => a - b);
    console.log(`${mode.padEnd(9)} ${level.padEnd(10)} ${pct(times, .5).toFixed(0).padStart(9)} ${pct(times, .9).toFixed(0).padStart(8)} ${times[times.length - 1].toFixed(0).padStart(8)}   ${pct(sims, .5)}`);
  }
}
