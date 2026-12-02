#!/usr/bin/env node
'use strict';
/**
 * Multi-threaded binary training shard generator for Ububall Neural CPU.
 *
 * Spawns lock-free worker_threads across all CPU cores to play matches between strong search
 * teachers + exploratory noise, writing little-endian Float32 rows to `personal/nn-shards/`.
 * Each row starts with the team-canonical observation, then the teacher policy, the outcome label
 * (+1/-1 next goal, +/-0.65 a clock or turn cap won on score, 0 a draw or stalemate, -2 masked)
 * and turns remaining to that resolution (0 on the scoring turn).
 *
 *   --format 2 (default for the built-in modes): UBNN v2 rows for the standard 3v3 specialists.
 *   --mode custom-v3 (--format 3): UBNN v3 rows over the stratified eight-family Custom curriculum.
 *   --task-index / --task-count (or BATCH_TASK_INDEX / BATCH_TASK_COUNT, CLOUD_RUN_TASK_*): one task
 *     of a task array writing shard_t000_w00.bin and manifest_t000.json beside its siblings.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const Rules = require('../shared/ububall-rules.js');
const C = require('../shared/ububall-cpu.js');
const X = require('./nn-custom.cjs');

const RESOLVE_OPTS = Object.freeze({ effects: false, fastSearch: true, fastTick: false });
const VALUE_MASK = -2;
// A clock or turn cap won on score: attenuated win credit for the side that killed the clock.
const CAP_WIN = 0.65;

// Shard row layout of each weight format: observation, teacher policy, outcome, turns to resolution.
const LAYOUTS = Object.freeze({
  2: Object.freeze({ format: 2, inputDim: C.NN_INPUT_DIM, policyDim: C.NN_POLICY_DIM, rowFloats: C.NN_ROW_FLOATS }),
  3: Object.freeze({ format: 3, inputDim: C.NN_V3_INPUT_DIM, policyDim: C.NN_V3_POLICY_DIM, rowFloats: C.NN_V3_ROW_FLOATS })
});

const TEACHER_PRESETS = Object.freeze({
  fast: Object.freeze({ level: 'medium', candidates: 36, opponents: 2, searchTicks: 340, wobble: true, nn: false }),
  balanced: Object.freeze({ level: 'hard', candidates: 68, opponents: 3, searchTicks: 460, wobble: true, nn: false }),
  strong: Object.freeze({ level: 'insane', candidates: 120, opponents: 4, searchTicks: 540, wobble: true, nn: false }),
  god: Object.freeze({ level: 'god', candidates: 200, opponents: 4, searchTicks: 680, wobble: true, nn: false }),
  ballistic: Object.freeze({ level: 'ballistic', candidates: 200, opponents: 4, searchTicks: 680, wobble: true, nn: true })
});

// The rules of a job: a built-in mode, or a sampled custom ruleset of the job's family.
function jobRules(job) {
  if (job.family) return X.sampleCustomRuleset(job.seed, job.family).rules;
  return Rules.builtIn(job.mode);
}

function makeMatchState(seed, modeOrRules) {
  return X.makeMatchState(seed, typeof modeOrRules === 'string' ? Rules.builtIn(modeOrRules) : modeOrRules);
}
const geomHintsFor = X.geomHintsFor;

function maybePerturbPlans(plans, state, team, random, classic) {
  const out = plans.map(m => ({ ...m }));
  const phys = M.physics(P, state.rules);
  const ownStart = M.rosterLayout(state.rules).starts[team];
  for (let i = 0; i < out.length; i++) {
    const b = state.bodies[ownStart + i];
    if (b.carded || b.stunned || out[i].guard || !out[i].power) continue;
    if (random() < 0.45) {
      out[i].angle = (((out[i].angle + (random() - 0.5) * 0.45) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      out[i].power = Math.max(0.05, Math.min(1, out[i].power + (random() - 0.5) * 0.30));
      out[i].spin = Math.max(-1, Math.min(1, (out[i].spin || 0) + (random() - 0.5) * 0.50));
      if (!classic && b.equippedSuper && M.superAvailable(phys, b) && random() < 0.15) {
        out[i].superArm = !out[i].superArm;
      }
    }
  }
  return out;
}

function playAndRecordMatch(job, rowSink, teacherModel = null) {
  const { seed, presetName, maxTurns, teacherWeight, teacherScale } = job;
  const layout = LAYOUTS[job.format || 2];
  const random = C.randomSource(seed ^ 0x9e3779b9);
  const baseTeacher = TEACHER_PRESETS[presetName] || TEACHER_PRESETS.balanced;
  const teacherCfg = teacherModel
    ? {
      ...baseTeacher,
      nn: true,
      nnModel: teacherModel,
      nnPolicy: true,
      nnOpponent: true,
      ...(teacherWeight !== undefined ? { nnWeight: teacherWeight } : { nnWeight: C.LEVELS.ballistic.nnWeight }),
      ...(teacherScale !== undefined ? { nnScale: teacherScale } : {})
    }
    : (baseTeacher.level === 'ballistic' ? { ...TEACHER_PRESETS.god } : baseTeacher);
  const rules = jobRules(job);
  if (layout.format === 2 && !C.modelSupportsRules({ format: 2 }, rules)) throw new Error(`UBNN v2 shards need the standard 3v3 game, not ${job.family || job.mode}.`);
  const classic = !M.supersOn(rules);
  const stallThreshold = M.timedTurns(rules) ? 90 : 30;
  const cpu = C.forRules(rules);
  let state = makeMatchState(seed, rules);
  const history = [];
  const roundBuf = []; // Rows buffered until a goal, the end of the match or truncation labels them
  const obsScratch0 = new Float32Array(layout.inputDim);
  const obsScratch1 = new Float32Array(layout.inputDim);
  const perm0 = [0, 1, 2, -1, -1, -1, -1, -1], perm1 = [0, 1, 2, -1, -1, -1, -1, -1];
  const OUTCOME = layout.inputDim + layout.policyDim, TURNS_TO_RES = OUTCOME + 1;
  const encodePlans = layout.format === 3 ? cpu.encodePlansV3 : cpu.encodePlans;

  let turnsPlayed = 0, goalsScored = 0, rowsWritten = 0;

  // `outcome` is team 0's signed result: +1/-1 next goal, +/-CAP_WIN a cap won on score, 0 a draw or stalemate.
  function flushRound(outcome, maskAll = false) {
    const n = roundBuf.length;
    for (let k = 0; k < n; k++) {
      const rec = roundBuf[k];
      const masked = maskAll || rec.maskValue;
      rec.row0[OUTCOME] = masked ? VALUE_MASK : outcome;
      rec.row0[TURNS_TO_RES] = n - 1 - k;
      rec.row1[OUTCOME] = masked ? VALUE_MASK : (outcome === 0 ? 0 : -outcome);
      rec.row1[TURNS_TO_RES] = n - 1 - k;
      rowSink(rec.row0); rowSink(rec.row1);
      rowsWritten += 2;
    }
    roundBuf.length = 0;
  }

  while (state.phase !== 'over' && turnsPlayed < maxTurns) {
    // About a fifth of turns inject exploratory noise on one side so the value net sees punished mistakes.
    const exploreSide = random() < 0.22 ? (random() < 0.5 ? 0 : 1) : -1;
    const seed0 = (seed * 131 + turnsPlayed * 17) >>> 0;
    const seed1 = (seed * 131 + turnsPlayed * 17 + 1) >>> 0;

    const dec0 = C.plan(state, 0, { ...teacherCfg, seed: seed0, ...(history.length ? { history } : {}) });
    const dec1 = C.plan(state, 1, { ...teacherCfg, seed: seed1, ...(history.length ? { history } : {}) });

    const format = { format: layout.format };
    cpu.encodeState(state, 0, { ...geomHintsFor(state, 0), ...format }, obsScratch0, perm0);
    cpu.encodeState(state, 1, { ...geomHintsFor(state, 1), ...format }, obsScratch1, perm1);

    const row0 = new Float32Array(layout.rowFloats);
    const row1 = new Float32Array(layout.rowFloats);
    row0.set(obsScratch0, 0);
    row1.set(obsScratch1, 0);
    // Always record the unperturbed teacher plans as policy targets even if execution adds exploration
    encodePlans(dec0.plans, 0, perm0, row0, layout.inputDim);
    encodePlans(dec1.plans, 1, perm1, row1, layout.inputDim);

    const exec0 = exploreSide === 0 ? maybePerturbPlans(dec0.plans, state, 0, random, classic) : dec0.plans;
    const exec1 = exploreSide === 1 ? maybePerturbPlans(dec1.plans, state, 1, random, classic) : dec1.plans;

    // Mask value supervision for both teams on perturbed launch turns while preserving teacher policy targets.
    roundBuf.push({ row0, row1, maskValue: exploreSide >= 0 });

    const allMoves = [...exec0, ...exec1];
    history.push({
      roundTurns: state.roundTurns || 0,
      bodies: state.bodies.map(b => ({ x: b.x, y: b.y, meter: b.meter, stunned: b.stunned, carded: b.carded })),
      plans: allMoves
    });
    if (history.length > 24) history.shift();

    const result = M.resolveTurn(P, state, allMoves, RESOLVE_OPTS);
    state = result.state;
    turnsPlayed++;

    if (result.replay.goal !== null) {
      goalsScored++;
      flushRound(result.replay.goal === 0 ? 1 : -1);
      if (state.phase === 'goal') X.resetKickoff(state);
    }
  }
  if (roundBuf.length > 0) {
    if (state.phase === 'over') {
      // The match ended at a clock or turn cap: a formal draw, or a lead held to the buzzer.
      flushRound(state.winner === null ? 0 : state.winner === 0 ? CAP_WIN : -CAP_WIN);
    } else {
      // Truncated by the safety cap: a long scoreless segment is a stalemate, a short one is censored.
      flushRound(0, roundBuf.length < stallThreshold);
    }
  }
  return {
    turnsPlayed, goalsScored, rowsWritten, scores: state.scores.slice(), winner: state.winner, ended: state.phase === 'over',
    counts: M.rosterLayout(rules).counts.slice(), capabilities: layout.format === 3 ? C.rulesCapabilities(rules) : 0
  };
}

if (!isMainThread && require.main === module && workerData && workerData.sharedCtrl) {
  const { workerId, sharedCtrl, jobs, shardPath, teacherWeightsPath, rowFloats } = workerData;
  const teacherModel = teacherWeightsPath ? C.parseWeights(fs.readFileSync(teacherWeightsPath)) : null;
  if (teacherWeightsPath && !teacherModel) {
    throw new Error(`Incompatible teacher weights (physics version mismatch): ${teacherWeightsPath}`);
  }
  const ctrl = new Int32Array(sharedCtrl);
  const fd = fs.openSync(shardPath, 'w');
  const CHUNK_ROWS = 512;
  const chunkBuf = new Float32Array(CHUNK_ROWS * rowFloats);
  let buffered = 0, totalRows = 0, totalTurns = 0, totalGoals = 0, matchesDone = 0, capabilities = 0;

  const flushDisk = () => {
    if (buffered === 0) return;
    fs.writeSync(fd, Buffer.from(chunkBuf.buffer, 0, buffered * rowFloats * 4));
    buffered = 0;
  };
  const sink = row => {
    chunkBuf.set(row, buffered * rowFloats);
    buffered++;
    totalRows++;
    if (buffered >= CHUNK_ROWS) flushDisk();
  };

  const games = [];
  for (;;) {
    const idx = Atomics.add(ctrl, 0, 1);
    if (idx >= jobs.length) break;
    const job = jobs[idx];
    const stats = playAndRecordMatch(job, sink, teacherModel);
    games.push({
      seed: job.seed, mode: job.mode, family: job.family || null, counts: stats.counts, presetName: job.presetName,
      split: job.split, maxTurns: job.maxTurns, turns: stats.turnsPlayed, goals: stats.goalsScored,
      scores: stats.scores, winner: stats.winner, ended: stats.ended, rows: stats.rowsWritten
    });
    capabilities |= stats.capabilities;
    totalTurns += stats.turnsPlayed;
    totalGoals += stats.goalsScored;
    matchesDone++;
    Atomics.add(ctrl, 1, 1);
    Atomics.add(ctrl, 2, stats.turnsPlayed);
  }
  flushDisk();
  fs.closeSync(fd);
  parentPort.postMessage({ workerId, shardPath, matchesDone, totalTurns, totalGoals, totalRows, games, capabilities });
  return;
}

function parseCli(argv) {
  let turnsSet = false;
  const opts = {
    matches: 400,
    turns: 70,
    seed: null,
    mode: 'mixed',
    format: null,
    family: null,
    classicShare: 0,
    preset: 'balanced',
    teacherWeights: null,
    teacherWeight: undefined,
    teacherScale: undefined,
    threads: Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length),
    out: path.resolve(__dirname, '../personal/nn-shards')
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--quick') { opts.matches = 32; opts.preset = 'fast'; continue; }
    if (arg === '--deep') { opts.matches = 4000; opts.preset = 'strong'; continue; }
    const val = argv[++i];
    if (val === undefined) throw new Error(`Missing value for ${arg}`);
    if (arg === '--matches') opts.matches = Number(val);
    else if (arg === '--turns') { opts.turns = Number(val); turnsSet = true; }
    else if (arg === '--seed') opts.seed = Number(val);
    else if (arg === '--mode') opts.mode = val;
    else if (arg === '--format') opts.format = Number(val);
    else if (arg === '--family') opts.family = val;
    else if (arg === '--classic-share') opts.classicShare = Number(val);
    else if (arg === '--preset') opts.preset = val;
    else if (arg === '--teacher-weights') opts.teacherWeights = path.resolve(val);
    else if (arg === '--teacher-weight') opts.teacherWeight = Number(val);
    else if (arg === '--teacher-scale') opts.teacherScale = Number(val);
    else if (arg === '--threads') opts.threads = Number(val);
    else if (arg === '--out') opts.out = path.resolve(val);
    else if (arg === '--task-index' || arg === '--task-count') continue; // read by X.parseShardTaskArgs
    else throw new Error(`Unknown option: ${arg}`);
  }
  opts.turnsSet = turnsSet;
  const custom = opts.mode === 'custom-v3';
  opts.format ??= custom ? 3 : 2;
  opts.seed ??= custom ? X.SEED_RANGES.train[0] : 1001;
  if (!Number.isInteger(opts.matches) || opts.matches < 1 || !Number.isInteger(opts.turns) || opts.turns < 5 ||
      !Number.isInteger(opts.seed) || opts.seed < 0 ||
      !Number.isFinite(opts.classicShare) || opts.classicShare < 0 || opts.classicShare > 1 ||
      (opts.teacherWeight !== undefined && (!Number.isFinite(opts.teacherWeight) || opts.teacherWeight < 0 || opts.teacherWeight > 1)) ||
      (opts.teacherScale !== undefined && (!Number.isFinite(opts.teacherScale) || opts.teacherScale < 0))) {
    throw new Error('Invalid --matches, --turns, --seed, --classic-share, or teacher NN options.');
  }
  if (!LAYOUTS[opts.format]) throw new Error('--format must be 2 or 3.');
  if (custom && opts.format !== 3) throw new Error('--mode custom-v3 writes UBNN v3 shards (--format 3).');
  if (opts.family !== null && (!custom || !X.FAMILY_NAMES.includes(opts.family))) {
    throw new Error(`--family needs --mode custom-v3 and one of: ${X.FAMILY_NAMES.join(', ')}`);
  }
  return opts;
}

function pickMode(modeArg, idx, classicShare = 0) {
  if (modeArg === 'standard-pack') return (idx % 5 === 0) ? 'classic' : 'standard';
  if (modeArg === 'pulse-pack') return (idx % 5 === 0) ? 'classic-pulse' : 'pulse';
  if (modeArg === 'mixed') {
    const r = idx % 20;
    if (r < 10) return 'standard';
    if (r < 15) return 'pulse';
    if (r < 18) return 'classic';
    return 'classic-pulse';
  }
  if (classicShare > 0 && ((idx % 20) / 20) < classicShare) {
    if (modeArg === 'standard') return 'classic';
    if (modeArg === 'pulse') return 'classic-pulse';
  }
  return modeArg;
}

function pickPreset(presetArg, idx) {
  if (presetArg !== 'mixed') return presetArg;
  const r = idx % 10;
  if (r < 5) return 'balanced';
  if (r < 9) return 'strong';
  return 'god';
}

// `opts.matches` per task; task t plays seeds seed + t * matches .. seed + (t + 1) * matches - 1.
function buildJobs(opts, task = { taskIndex: null, seedForTask: base => base }) {
  const counts = new Map();
  const base = task.seedForTask(opts.seed, opts.matches);
  const custom = opts.mode === 'custom-v3';
  const jobs = Array.from({ length: opts.matches }, (_, i) => {
    const seed = base + i;
    const family = custom ? (opts.family || X.stratifiedFamily(seed - opts.seed)) : null;
    const mode = custom ? 'custom-v3' : pickMode(opts.mode, i, opts.classicShare);
    const key = family || mode;
    const index = counts.get(key) || 0;
    counts.set(key, index + 1);
    const timed = M.timedTurns(custom ? X.sampleCustomRuleset(seed, family).rules : Rules.builtIn(mode));
    return { seed, mode, family, format: opts.format, presetName: pickPreset(opts.preset, index),
      maxTurns: !opts.turnsSet && timed ? 180 : opts.turns,
      teacherWeight: opts.teacherWeight, teacherScale: opts.teacherScale, split: 'train' };
  });
  if (jobs.length > 1) {
    const ranked = jobs.map(job => ({ job, key: createHash('sha256').update(String(job.seed)).digest('hex') }))
      .sort((a, b) => a.key.localeCompare(b.key));
    for (const { job } of ranked.slice(0, Math.max(1, Math.round(jobs.length / 10)))) job.split = 'val';
  }
  return jobs;
}

async function main() {
  const argv = process.argv.slice(2);
  const opts = parseCli(argv);
  const task = X.parseShardTaskArgs(argv);
  const layout = LAYOUTS[opts.format];
  if (opts.teacherWeights) {
    const parsed = C.parseWeights(fs.readFileSync(opts.teacherWeights));
    if (!parsed) throw new Error(`Incompatible teacher weights (physics version mismatch): ${opts.teacherWeights}`);
  }
  X.cleanTaskOutputs(opts.out, task);

  const jobs = buildJobs(opts, task);
  const workerCount = Math.min(opts.threads, jobs.length);
  const sharedCtrl = new SharedArrayBuffer(16);
  const ctrl = new Int32Array(sharedCtrl);
  const started = performance.now();

  const teacherTag = opts.teacherWeights ? ` [Gen-2 teacher=${path.basename(opts.teacherWeights)}]` : '';
  const taskTag = task.isShardedTask ? ` [task ${task.taskIndex + 1}/${task.taskCount}, seeds ${jobs[0].seed}..${jobs[jobs.length - 1].seed}]` : '';
  console.error(`[nn-generate] UBNN v${opts.format}: ${jobs.length} matches across ${workerCount} threads${teacherTag}${taskTag} -> ${opts.out}`);

  const progressTimer = setInterval(() => {
    const done = Atomics.load(ctrl, 1);
    const turns = Atomics.load(ctrl, 2);
    const sec = Math.max(0.001, (performance.now() - started) / 1000);
    console.error(`  ${done}/${jobs.length} matches | ${turns} turns (${(turns / sec).toFixed(0)} turns/s)`);
  }, 2500);
  progressTimer.unref();

  const summaries = await Promise.all(Array.from({ length: workerCount }, (_, w) => new Promise((resolve, reject) => {
    const shardPath = path.join(opts.out, task.shardFileForWorker(w));
    const worker = new Worker(__filename, {
      workerData: { workerId: w, sharedCtrl, jobs, shardPath, teacherWeightsPath: opts.teacherWeights, rowFloats: layout.rowFloats }
    });
    worker.on('message', resolve);
    worker.on('error', reject);
    worker.on('exit', code => { if (code !== 0) reject(new Error(`Worker ${w} exited with ${code}`)); });
  })));
  clearInterval(progressTimer);

  const elapsedSec = (performance.now() - started) / 1000;
  const shards = summaries
    .filter(s => s.totalRows > 0)
    .map(s => ({ file: path.basename(s.shardPath), rows: s.totalRows, matches: s.matchesDone, goals: s.totalGoals, games: s.games }));
  for (const s of summaries) {
    if (s.totalRows === 0 && fs.existsSync(s.shardPath)) fs.unlinkSync(s.shardPath);
  }
  const totalRows = shards.reduce((a, s) => a + s.rows, 0);
  const totalTurns = summaries.reduce((a, s) => a + s.totalTurns, 0);
  const totalGoals = shards.reduce((a, s) => a + s.goals, 0);
  const families = {};
  for (const s of shards) for (const g of s.games) if (g.family) families[g.family] = (families[g.family] || 0) + 1;

  const manifest = {
    format: opts.format,
    physVersion: P.VERSION,
    rowFloats: layout.rowFloats,
    inputDim: layout.inputDim,
    policyDim: layout.policyDim,
    ...(opts.format === 3 ? {
      rulesDefaults: Rules.DEFAULTS,
      // The rules families these games cover; train-nn.py writes their union into the weights.
      capabilitiesMask: summaries.reduce((a, s) => a | s.capabilities, 0),
      families
    } : {}),
    taskIndex: task.taskIndex,
    taskCount: task.taskCount,
    matches: jobs.length,
    totalTurns,
    totalGoals,
    totalRows,
    mode: opts.mode,
    preset: opts.preset,
    teacherWeights: opts.teacherWeights ? path.basename(opts.teacherWeights) : null,
    seed: jobs[0].seed,
    elapsedSeconds: Number(elapsedSec.toFixed(2)),
    turnsPerSecond: Number((totalTurns / Math.max(0.001, elapsedSec)).toFixed(1)),
    shards
  };
  fs.writeFileSync(path.join(opts.out, task.manifestFile), JSON.stringify(manifest, null, 2) + '\n');
  const { shards: _omit, ...summary } = manifest;
  console.log(JSON.stringify(summary, null, 2));
}

if (isMainThread && require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { playAndRecordMatch, makeMatchState, geomHintsFor, buildJobs, LAYOUTS };
