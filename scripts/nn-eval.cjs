#!/usr/bin/env node
'use strict';
/**
 * Multi-threaded side-swapped head-to-head evaluator & hyperparameter sweep for Ububall Neural CPU.
 *
 * Plays side-swapped pairs (Ballistic vs God) with identical DNA rosters across all CPU cores to:
 *   1. Sweep `nnScale` and `nnWeight` on trained `.bin` weights without retraining.
 *   2. Gate new Standard / Pulse specialist weights before promoting them into `web/assets/`.
 *
 * With `--mode custom-v3`, pairs cycle through the eight Custom curriculum families on the sweep seed
 * range (or `--held-out` for the final report range) and the report breaks results down by family,
 * including capped games, fallbacks to God, planning time and how many neural policy proposals and
 * value evaluations actually ran.
 *
 * Examples:
 *   node scripts/nn-eval.cjs --weights web/assets/ububall-net-standard.bin --mode standard-pack --pairs 24
 *   node scripts/nn-eval.cjs --weights web/assets/ububall-net-pulse.bin --mode pulse-pack --scales 900,1200,1600 --nn-weights 0.45,0.55,0.70 --preset balanced --pairs 16
 *   node scripts/nn-eval.cjs --weights web/assets/ububall-net-custom.bin --mode custom-v3 --pairs 64 --preset balanced
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

require('./lib/separate-search.cjs');
const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const Rules = require('../shared/ububall-rules.js');
const C = require('../shared/ububall-cpu.js');
const X = require('./nn-custom.cjs');

// A planning call slower than the browser worker's timeout would have fallen back in play.
const WORKER_TIMEOUT_MS = 10000;
const RESOLVE_OPTS = Object.freeze({ effects: false, fastSearch: true, fastTick: false });

const EVAL_PRESETS = Object.freeze({
  fast: Object.freeze({ level: 'medium', candidates: 36, opponents: 2, searchTicks: 340, wobble: true }),
  balanced: Object.freeze({ level: 'hard', candidates: 68, opponents: 3, searchTicks: 460, wobble: true }),
  strong: Object.freeze({ level: 'insane', candidates: 120, opponents: 4, searchTicks: 540, wobble: true }),
  god: Object.freeze({ level: 'god' })
});

function jobRules({ mode, family, seed }) {
  if (mode === 'unified-v4') return X.sampleUnifiedRuleset(seed, family).rules;
  return family ? X.sampleCustomRuleset(seed, family).rules : Rules.builtIn(mode);
}

function playSingleMatch({ seed, mode, family, maxTurns, nnTeam, nnModel, nnScale, nnWeight, presetName, tracePolicy = false }) {
  const basePreset = EVAL_PRESETS[presetName] || EVAL_PRESETS.god;
  const godCfg = basePreset.level === 'god'
    ? { level: 'god', nn: false }
    : { ...basePreset, nn: false };
  const nnCfg = basePreset.level === 'god'
    ? { level: 'ballistic', nn: true, nnModel, nnScale, nnWeight, nnPolicy: true, nnOpponent: true }
    : { ...basePreset, nn: true, nnModel, nnScale, nnWeight, nnPolicy: true, nnOpponent: true };

  let state = X.makeMatchState(seed, jobRules({ mode, family, seed }));
  const history = [];
  let turns = 0;
  let nnMs = 0, godMs = 0, nnProposals = 0, nnEvaluations = 0, policyChosen = 0, fallbacks = 0, timeouts = 0;

  while (state.phase !== 'over' && turns < maxTurns) {
    const seed0 = (seed * 131 + turns * 17) >>> 0;
    const seed1 = (seed * 131 + turns * 17 + 1) >>> 0;
    const histOpt = history.length ? { history } : {};

    const cfg0 = nnTeam === 0 ? nnCfg : godCfg;
    const cfg1 = nnTeam === 1 ? nnCfg : godCfg;
    const trace = tracePolicy ? { tracePolicy: true } : {};
    const dec0 = C.plan(state, 0, { ...cfg0, seed: seed0, ...histOpt, ...(nnTeam === 0 ? trace : {}) });
    const dec1 = C.plan(state, 1, { ...cfg1, seed: seed1, ...histOpt, ...(nnTeam === 1 ? trace : {}) });

    const nnDiag = (nnTeam === 0 ? dec0 : dec1).diagnostics;
    nnMs += nnDiag.milliseconds || 0;
    godMs += (nnTeam === 0 ? dec1 : dec0).diagnostics.milliseconds || 0;
    if (!nnDiag.nn) fallbacks++;
    if ((nnDiag.milliseconds || 0) > WORKER_TIMEOUT_MS) timeouts++;
    nnProposals += nnDiag.nnProposals || 0;
    nnEvaluations += nnDiag.nnEvaluations || 0;
    if (nnDiag.policy?.selectedFrom) policyChosen++;

    const allMoves = [...dec0.plans, ...dec1.plans];
    history.push({
      roundTurns: state.roundTurns || 0,
      bodies: state.bodies.map(b => ({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, meter: b.meter, stunned: b.stunned, carded: b.carded })),
      plans: allMoves
    });
    if (history.length > 24) history.shift();

    const result = M.resolveTurn(P, state, allMoves, RESOLVE_OPTS);
    state = result.state;
    turns++;
    if (result.replay.goal !== null && state.phase === 'goal') X.resetKickoff(state);
  }

  const nnGoals = state.scores[nnTeam];
  const godGoals = state.scores[1 - nnTeam];
  // A finished match is a win, loss or formal draw; one stopped by the safety cap is "capped".
  const outcome = state.phase !== 'over' ? null : state.winner === null ? 0 : state.winner === nnTeam ? 1 : -1;
  return { outcome, nnGoals, godGoals, turns, nnMs, godMs, nnProposals, nnEvaluations, policyChosen, fallbacks, timeouts };
}

function playPair(job, nnModel) {
  const m0 = playSingleMatch({ ...job, nnTeam: 0, nnModel });
  const m1 = playSingleMatch({ ...job, nnTeam: 1, nnModel });
  return {
    comboKey: job.comboKey,
    mode: job.mode,
    group: job.family || job.mode,
    nnScale: job.nnScale,
    nnWeight: job.nnWeight,
    wins: (m0.outcome === 1 ? 1 : 0) + (m1.outcome === 1 ? 1 : 0),
    draws: (m0.outcome === 0 ? 1 : 0) + (m1.outcome === 0 ? 1 : 0),
    losses: (m0.outcome === -1 ? 1 : 0) + (m1.outcome === -1 ? 1 : 0),
    capped: Number(m0.outcome === null) + Number(m1.outcome === null),
    nnGoals: m0.nnGoals + m1.nnGoals,
    godGoals: m0.godGoals + m1.godGoals,
    turns: m0.turns + m1.turns,
    nnMs: m0.nnMs + m1.nnMs,
    godMs: m0.godMs + m1.godMs,
    nnProposals: m0.nnProposals + m1.nnProposals,
    nnEvaluations: m0.nnEvaluations + m1.nnEvaluations,
    policyChosen: m0.policyChosen + m1.policyChosen,
    fallbacks: m0.fallbacks + m1.fallbacks,
    timeouts: m0.timeouts + m1.timeouts
  };
}

if (!isMainThread && require.main === module && workerData && workerData.sharedCtrl) {
  const { sharedCtrl, jobs, weightsPath } = workerData;
  const nnModel = C.parseWeights(fs.readFileSync(weightsPath));
  if (!nnModel) throw new Error(`Incompatible weights (physics version mismatch): ${weightsPath}`);
  const ctrl = new Int32Array(sharedCtrl);
  const results = [];
  for (;;) {
    const idx = Atomics.add(ctrl, 0, 1);
    if (idx >= jobs.length) break;
    const res = playPair(jobs[idx], nnModel);
    results.push(res);
    Atomics.add(ctrl, 1, 1);
    Atomics.add(ctrl, 2, res.turns);
  }
  parentPort.postMessage(results);
  return;
}

function resolveModes(modeArg) {
  if (modeArg === 'unified-v4') return ['unified-v4'];
  if (modeArg === 'custom-v3') return ['custom-v3'];
  if (modeArg === 'standard-pack') return ['standard', 'classic'];
  if (modeArg === 'pulse-pack') return ['pulse', 'classic-pulse'];
  if (modeArg === 'all') return ['standard', 'classic', 'pulse', 'classic-pulse'];
  if (!Rules.BUILT_INS.some(b => b.id === modeArg)) throw new Error(`Unknown --mode: ${modeArg}`);
  return [modeArg];
}

function parseNumberList(raw, flag) {
  const list = raw.split(',').map(s => Number(s.trim()));
  if (!list.length || list.some(n => !Number.isFinite(n) || n < 0)) {
    throw new Error(`Invalid number list for ${flag}: ${raw}`);
  }
  return list;
}

function parseCli(argv) {
  const root = path.resolve(__dirname, '..');
  const opts = {
    weights: null,
    mode: 'standard',
    pairs: 20,
    turns: null,
    preset: 'god',
    scales: [1200],
    nnWeights: [C.LEVELS.ballistic.nnWeight],
    seed: null,
    heldOut: false,
    family: null,
    tracePolicy: false,
    threads: Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length),
    out: null
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--held-out') { opts.heldOut = true; continue; }
    if (arg === '--trace-policy') { opts.tracePolicy = true; continue; }
    const val = argv[++i];
    if (val === undefined) throw new Error(`Missing value for ${arg}`);
    if (arg === '--weights') opts.weights = path.resolve(val);
    else if (arg === '--family') opts.family = val;
    else if (arg === '--mode') opts.mode = val;
    else if (arg === '--pairs') opts.pairs = Number(val);
    else if (arg === '--turns') opts.turns = Number(val);
    else if (arg === '--preset') opts.preset = val;
    else if (arg === '--scales') opts.scales = parseNumberList(val, '--scales');
    else if (arg === '--nn-weights') opts.nnWeights = parseNumberList(val, '--nn-weights');
    else if (arg === '--seed') opts.seed = Number(val);
    else if (arg === '--threads') opts.threads = Number(val);
    else if (arg === '--out') opts.out = path.resolve(val);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(opts.pairs) || opts.pairs < 1) throw new Error('Invalid --pairs.');
  if (opts.turns !== null && (!Number.isInteger(opts.turns) || opts.turns < 5)) throw new Error('Invalid --turns.');
  if (!Object.hasOwn(EVAL_PRESETS, opts.preset)) throw new Error(`Invalid --preset: ${opts.preset}`);
  if (opts.nnWeights.some(w => w > 1)) throw new Error('--nn-weights values must be in [0, 1].');
  const unified = opts.mode === 'unified-v4';
  const custom = opts.mode === 'custom-v3';
  if (opts.family !== null) {
    if (unified && !X.FAMILY_V4_NAMES.includes(opts.family)) throw new Error(`--family with unified-v4 must be one of: ${X.FAMILY_V4_NAMES.join(', ')}`);
    if (custom && !X.FAMILY_NAMES.includes(opts.family)) throw new Error(`--family with custom-v3 must be one of: ${X.FAMILY_NAMES.join(', ')}`);
    if (!unified && !custom) throw new Error('--family requires --mode unified-v4 or --mode custom-v3.');
  }
  opts.seed ??= (unified || custom) ? (opts.heldOut ? X.SEED_RANGES.heldOut[0] : X.SEED_RANGES.sweep[0]) : 7001;
  if (!Number.isInteger(opts.seed) || opts.seed < 0) throw new Error('Invalid --seed.');

  if (!opts.weights && unified) {
    opts.weights = path.join(root, 'web', 'assets', 'ububall-net.bin');
  } else if (!opts.weights && custom) {
    const custFile = path.join(root, 'web', 'assets', 'ububall-net-custom.bin');
    opts.weights = fs.existsSync(custFile) ? custFile : path.join(root, 'web', 'assets', 'ububall-net.bin');
  } else if (!opts.weights) {
    const isPulse = opts.mode.includes('pulse');
    const specialist = path.join(root, 'web', 'assets', isPulse ? 'ububall-net-pulse.bin' : 'ububall-net-standard.bin');
    const general = path.join(root, 'web', 'assets', 'ububall-net.bin');
    opts.weights = fs.existsSync(specialist) ? specialist : general;
  }
  return opts;
}

function summarizeGroup(rows) {
  let wins = 0, draws = 0, losses = 0, nnGoals = 0, godGoals = 0, turns = 0, nnMs = 0, godMs = 0;
  let nnProposals = 0, nnEvaluations = 0, policyChosen = 0, fallbacks = 0, timeouts = 0;
  for (const r of rows) {
    wins += r.wins; draws += r.draws; losses += r.losses;
    nnGoals += r.nnGoals; godGoals += r.godGoals;
    turns += r.turns; nnMs += r.nnMs; godMs += r.godMs;
    nnProposals += r.nnProposals || 0; nnEvaluations += r.nnEvaluations || 0; policyChosen += r.policyChosen || 0;
    fallbacks += r.fallbacks || 0; timeouts += r.timeouts || 0;
  }
  const capped = rows.reduce((sum, row) => sum + (row.capped ?? 0), 0);
  const finished = wins + draws + losses;
  const matches = finished + capped;
  const score = finished > 0 ? (wins + 0.5 * draws) / finished : 0.5;
  const clamped = Math.max(0.005, Math.min(0.995, score));
  const elo = Math.round(400 * Math.log10(clamped / (1 - clamped)));
  const decided = wins + losses;
  const z = decided > 0 ? (wins - 0.5 * decided) / Math.sqrt(0.25 * decided) : 0;
  return {
    matches, wins, draws, losses, capped,
    scorePct: finished ? Number((score * 100).toFixed(1)) : null,
    elo: finished ? elo : null,
    zScore: Number(z.toFixed(2)),
    nnGoals, godGoals,
    goalDiff: nnGoals - godGoals,
    nnMsPerTurn: Number((nnMs / Math.max(1, turns)).toFixed(2)),
    godMsPerTurn: Number((godMs / Math.max(1, turns)).toFixed(2)),
    // Evidence that the neural paths ran: policy proposals seeded, chosen plans descended from one,
    // learned value evaluations, and turns that fell back to God (incompatible weights) or timed out.
    nnProposals, policyChosen, nnEvaluations, fallbacks, timeouts
  };
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  if (!fs.existsSync(opts.weights)) {
    throw new Error(`Weights file not found: ${opts.weights}`);
  }
  const parsed = C.parseWeights(fs.readFileSync(opts.weights));
  if (!parsed) throw new Error(`Incompatible weights (physics version mismatch): ${opts.weights}`);

  const modes = resolveModes(opts.mode);
  const jobs = [];
  for (const nnScale of opts.scales) {
    for (const nnWeight of opts.nnWeights) {
      const comboKey = `scale=${nnScale},weight=${nnWeight}`;
      for (let p = 0; p < opts.pairs; p++) {
        const mode = modes[p % modes.length];
        const seed = opts.seed + p;
        const family = mode === 'unified-v4' ? (opts.family || X.stratifiedFamilyV4(p)) : (mode === 'custom-v3' ? (opts.family || X.stratifiedFamily(p)) : null);
        const maxTurns = opts.turns ?? (M.timedTurns(jobRules({ mode, family, seed })) ? 180 : 70);
        jobs.push({
          comboKey,
          seed,
          family,
          tracePolicy: opts.tracePolicy,
          mode,
          maxTurns,
          nnScale,
          nnWeight,
          presetName: opts.preset
        });
      }
    }
  }

  const workerCount = Math.min(opts.threads, jobs.length);
  const sharedCtrl = new SharedArrayBuffer(16);
  const ctrl = new Int32Array(sharedCtrl);
  const started = performance.now();

  console.error(
    `[nn-eval] ${jobs.length} side-swapped pairs (${jobs.length * 2} matches) · preset=${opts.preset} · ` +
    `modes=[${modes.join(',')}] · weights=${path.basename(opts.weights)} (H=${parsed.H}) · ${workerCount} threads`
  );

  const progressTimer = setInterval(() => {
    const done = Atomics.load(ctrl, 1);
    const turns = Atomics.load(ctrl, 2);
    const sec = Math.max(0.001, (performance.now() - started) / 1000);
    console.error(`  ${done}/${jobs.length} pairs | ${turns} turns (${(turns / sec).toFixed(0)} turns/s)`);
  }, 2500);
  progressTimer.unref();

  const batches = await Promise.all(Array.from({ length: workerCount }, (_, w) => new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { sharedCtrl, jobs, weightsPath: opts.weights }
    });
    worker.on('message', resolve);
    worker.on('error', reject);
    worker.on('exit', code => { if (code !== 0) reject(new Error(`Worker ${w} exited with ${code}`)); });
  })));
  clearInterval(progressTimer);

  const allResults = batches.flat();
  const elapsedSec = Number(((performance.now() - started) / 1000).toFixed(2));
  const byCombo = new Map();
  for (const r of allResults) {
    if (!byCombo.has(r.comboKey)) byCombo.set(r.comboKey, []);
    byCombo.get(r.comboKey).push(r);
  }

  const table = [];
  for (const [comboKey, rows] of byCombo.entries()) {
    const overall = summarizeGroup(rows);
    const byMode = {};
    for (const g of [...new Set(rows.map(r => r.group))].sort()) byMode[g] = summarizeGroup(rows.filter(r => r.group === g));
    table.push({
      nnScale: rows[0].nnScale,
      nnWeight: rows[0].nnWeight,
      comboKey,
      ...overall,
      byMode
    });
  }
  table.sort((a, b) => (b.scorePct ?? -1) - (a.scorePct ?? -1) || b.goalDiff - a.goalDiff);

  console.error('');
  console.error('nnScale  nnWeight  W-D-L/cap   Score%   Elo    z     Goals(NN-God)  ms/turn(NN vs God)');
  console.error('-------  --------  ----------  ------  ----  -----  -------------  ------------------');
  for (const row of table) {
    const wdl = `${row.wins}-${row.draws}-${row.losses}/${row.capped}`.padEnd(10);
    const goals = `${row.nnGoals}-${row.godGoals} (${row.goalDiff >= 0 ? '+' : ''}${row.goalDiff})`.padEnd(13);
    const eloStr = (row.elo === null ? 'n/a' : `${row.elo >= 0 ? '+' : ''}${row.elo}`).padStart(4);
    const zStr = `${row.zScore >= 0 ? '+' : ''}${row.zScore.toFixed(2)}`.padStart(5);
    console.error(
      `${String(row.nnScale).padStart(7)}  ${row.nnWeight.toFixed(2).padStart(8)}  ${wdl}  ` +
      `${(row.scorePct?.toFixed(1) ?? 'n/a').padStart(5)}%  ${eloStr}  ${zStr}  ${goals}  ` +
      `${row.nnMsPerTurn.toFixed(1)} vs ${row.godMsPerTurn.toFixed(1)}`
    );
  }

  const report = {
    weights: path.basename(opts.weights),
    hiddenDim: parsed.H,
    physVersion: parsed.physVersion,
    preset: opts.preset,
    modes,
    seed: opts.seed,
    heldOut: opts.heldOut,
    pairsPerConfig: opts.pairs,
    elapsedSeconds: elapsedSec,
    results: table
  };
  if (opts.out) {
    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify(report, null, 2));
}

if (isMainThread && require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { playSingleMatch, playPair, summarizeGroup };
