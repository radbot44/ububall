'use strict';
// Tunes the tournament quick sim (shared/ububall-tournament.js) against real-engine matches.
//
// Plays CPU-vs-CPU matches through the headless runner (shared/ububall-sim.js) between generated teams of
// random Brawn, then fits GOAL_SLOPE (the chance each goal goes to the stronger side, from the teams'
// strength difference) by maximum likelihood over every goal, and measures TURNS_PER_GOAL and
// TICKS_PER_TURN. Prints the fit with a check of predicted against real win rates.
//
//   node scripts/quick-sim-calibrate.cjs [--matches 400] [--level medium] [--mode standard] [--threads N]
//
// Offline only: not part of npm test.
const os = require('node:os');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
require('./lib/separate-search.cjs');
const Sim = require('../shared/ububall-sim.js');
const T = require('../shared/ububall-tournament.js');
const Rules = require('../shared/ububall-rules.js');

if (!isMainThread) {
  const { jobs, ctrl: buffer, level, mode } = workerData;
  const ctrl = new Int32Array(buffer), rules = Rules.builtIn(mode);
  for (;;) {
    const i = Atomics.add(ctrl, 0, 1);
    if (i >= jobs.length) break;
    let ticks = 0;
    const r = Sim.play({ rules, teams: jobs[i].teams.map(t => t.map(dna => ({ dna }))), cpu: [level, level], seed: jobs[i].seed, onTurn: turn => { ticks += turn.ticks; } });
    parentPort.postMessage({ i, scores: r.scores, winner: r.winner, turns: r.turns, ticks, capped: r.capped });
  }
  parentPort.postMessage({ done: true });
  return;
}

function args() {
  const out = { matches: 400, level: 'medium', mode: 'standard', threads: Math.max(1, os.cpus().length - 2) };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!(key in out)) throw new Error(`Unknown option ${argv[i]}`);
    out[key] = typeof out[key] === 'number' ? Number(argv[i + 1]) : argv[i + 1];
  }
  return out;
}

// Maximum-likelihood slope k for P(goal to left) = 1 / (1 + e^(-k d)), by Newton's method.
function fitSlope(rows) {
  let k = 1;
  for (let it = 0; it < 50; it++) {
    let g = 0, h = 0;
    for (const { d, left, right } of rows) {
      const p = 1 / (1 + Math.exp(-k * d));
      g += d * (left - (left + right) * p);
      h -= d * d * (left + right) * p * (1 - p);
    }
    const step = g / h;
    k -= step;
    if (Math.abs(step) < 1e-9) break;
  }
  let info = 0;
  for (const { d, left, right } of rows) { const p = 1 / (1 + Math.exp(-k * d)); info += d * d * (left + right) * p * (1 - p); }
  return { k, se: 1 / Math.sqrt(info) };
}

(async () => {
  const o = args(), rules = Rules.builtIn(o.mode);
  const bands = Object.keys(T.BRAWN), size = Rules.rosterLayout(rules).counts[0];
  const pick = () => bands[Math.floor(Math.random() * bands.length)];
  const jobs = Array.from({ length: o.matches }, (_, i) => ({ seed: (0x5eed + i * 7919) >>> 0, teams: [T.brawnTeam(size, pick()), T.brawnTeam(size, pick())] }));
  const results = new Array(jobs.length);
  const ctrl = new SharedArrayBuffer(4);
  const started = Date.now();
  let done = 0;
  await new Promise((resolve, reject) => {
    let live = Math.min(o.threads, jobs.length);
    for (let w = 0, n = live; w < n; w++) {
      const worker = new Worker(__filename, { workerData: { jobs, ctrl, level: o.level, mode: o.mode } });
      worker.on('message', m => {
        if (m.done) { if (--live === 0) resolve(); return; }
        results[m.i] = m;
        if (++done % 25 === 0) process.stderr.write(`${done}/${jobs.length} matches, ${((Date.now() - started) / 1000).toFixed(0)} s\n`);
      });
      worker.on('error', reject);
    }
  });

  const rows = results.map((r, i) => ({ d: T.strength(jobs[i].teams[0], rules) - T.strength(jobs[i].teams[1], rules), left: r.scores[0], right: r.scores[1], r }));
  const decided = rows.filter(x => !x.r.capped);
  const { k, se } = fitSlope(decided);
  const goals = decided.reduce((n, x) => n + x.left + x.right, 0);
  const turns = decided.reduce((n, x) => n + x.r.turns, 0), ticks = decided.reduce((n, x) => n + x.r.ticks, 0);
  console.log(`\n${decided.length} decided ${o.level} ${o.mode} matches (${rows.length - decided.length} capped), ${((Date.now() - started) / 1000).toFixed(0)} s`);
  console.log(`GOAL_SLOPE = ${k.toFixed(3)} ± ${(1.96 * se).toFixed(3)} (95%)`);
  console.log(`TURNS_PER_GOAL = ${(turns / goals).toFixed(2)}, TICKS_PER_TURN = ${(ticks / turns).toFixed(0)}`);
  console.log(`strength difference: mean |d| ${(decided.reduce((n, x) => n + Math.abs(x.d), 0) / decided.length).toFixed(2)}, max |d| ${Math.max(...decided.map(x => Math.abs(x.d))).toFixed(2)}`);

  // Check: real win rate of the stronger side against the quick sim's, by strength-difference bucket.
  const sims = 400;
  const buckets = [[0, 0.25], [0.25, 0.5], [0.5, 1], [1, 2], [2, Infinity]];
  console.log('\n|d| bucket     matches  real stronger wins  quick sim  real mean loser goals  quick sim');
  for (const [lo, hi] of buckets) {
    const inB = decided.filter(x => Math.abs(x.d) >= lo && Math.abs(x.d) < hi);
    if (!inB.length) continue;
    const real = inB.filter(x => x.r.winner === (x.d >= 0 ? 0 : 1)).length / inB.length;
    const realLoser = inB.reduce((n, x) => n + Math.min(x.left, x.right), 0) / inB.length;
    let simWins = 0, simLoser = 0;
    for (const x of inB) for (let s = 0; s < sims; s++) {
      const q = T.quickSim({ rules, strengths: [x.d, 0], seed: s * 2654435761 + 1, slope: k });
      if (q.winner === (x.d >= 0 ? 0 : 1)) simWins++;
      simLoser += Math.min(...q.scores);
    }
    const n = inB.length * sims;
    console.log(`${`${lo}-${hi}`.padEnd(14)} ${String(inB.length).padStart(7)}  ${(real * 100).toFixed(0).padStart(17)}%  ${(simWins / n * 100).toFixed(0).padStart(8)}%  ${realLoser.toFixed(2).padStart(21)}  ${(simLoser / n).toFixed(2).padStart(9)}`);
  }
})().catch(e => { console.error(e); process.exit(1); });
