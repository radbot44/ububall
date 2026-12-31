#!/usr/bin/env node
'use strict';
/**
 * Multi-threaded binary training shard generator for Ububall Neural CPU.
 *
 * Spawns lock-free worker_threads across all CPU cores to play matches between strong search
 * teachers + exploratory noise, writing little-endian Float32 rows to `personal/nn-shards/`.
 *
 *   --mode unified-v4 (--format 4, default): UBNN v4 rows (1,220 floats/row) over the 40/40/20
 *     ten-family curriculum (40% core 3v3 Standard/Pulse/Classic, 40% structured custom families
 *     including Rules v6 `dribble`, 20% multi-mutation chaos + mid-match scenarios), recording
 *     exact physics `secondsToResolution` (`futureTicks / 240`), `matchOutcome`, and `ruleDistance`.
 *   --mode custom-v3 (--format 3): legacy UBNN v3 rows over the eight-family Custom curriculum.
 *   --format 2 (for built-in 3v3 modes): legacy UBNN v2 rows for 3v3 specialists.
 *   --task-index / --task-count (or BATCH_TASK_INDEX / BATCH_TASK_COUNT, CLOUD_RUN_TASK_*): one task
 *     of a task array writing shard_t000_w00.bin and manifest_t000.json beside its siblings.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

require('./lib/separate-search.cjs');
const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const Rules = require('../shared/ububall-rules.js');
const C = require('../shared/ububall-cpu.js');
const X = require('./nn-custom.cjs');

const RESOLVE_OPTS = Object.freeze({ effects: false, fastSearch: true, fastTick: false });
const VALUE_MASK = -2;
// A clock or turn cap won on score: attenuated win credit for the side that killed the clock.
const CAP_WIN = 0.65;

// Shard row layout of each weight format.
const LAYOUTS = Object.freeze({
  2: Object.freeze({ format: 2, inputDim: C.NN_INPUT_DIM, policyDim: C.NN_POLICY_DIM, rowFloats: C.NN_ROW_FLOATS }),
  3: Object.freeze({ format: 3, inputDim: C.NN_V3_INPUT_DIM, policyDim: C.NN_V3_POLICY_DIM, rowFloats: C.NN_V3_ROW_FLOATS }),
  4: Object.freeze({ format: 4, inputDim: C.NN_V4_OBS_DIM, policyDim: C.NN_V4_POLICY_DIM, rowFloats: C.NN_V4_ROW_FLOATS })
});

const TEACHER_PRESETS = Object.freeze({
  fast: Object.freeze({ level: 'medium', candidates: 36, opponents: 2, searchTicks: 340, wobble: true, nn: false }),
  balanced: Object.freeze({ level: 'hard', candidates: 68, opponents: 3, searchTicks: 460, wobble: true, nn: false }),
  strong: Object.freeze({ level: 'insane', candidates: 120, opponents: 4, searchTicks: 540, wobble: true, nn: false }),
  god: Object.freeze({ level: 'god', candidates: 200, opponents: 4, searchTicks: 680, wobble: true, nn: false }),
  ballistic: Object.freeze({ level: 'ballistic', candidates: 200, opponents: 4, searchTicks: 680, wobble: true, nn: true })
});

// The rules of a job: unified-v4 curriculum, custom-v3 curriculum, or a built-in mode.
function jobRules(job) {
  if (job.mode === 'unified-v4') return X.sampleUnifiedRuleset(job.seed, job.family).rules;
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
  const layout = LAYOUTS[job.format || 4];
  const isV4 = layout.format === 4;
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
  if (layout.format === 2 && !C.modelSupportsRules({ format: 2 }, rules)) {
    throw new Error(`UBNN v2 shards need the standard 3v3 game, not ${job.family || job.mode}.`);
  }
  const classic = !M.supersOn(rules);
  const stallThreshold = M.timedTurns(rules) ? 90 : 30;
  const cpu = C.forRules(rules);
  const ruleDistance = isV4 ? cpu.rulesInfoV4(rules).ruleDistance : 0;
  let state = makeMatchState(seed, rules);
  if (job.mode === 'unified-v4') X.maybeApplyMidMatchScenario(state, seed);

  const history = [];
  const roundBuf = [];
  // Format 4 buffers whole-match rows until the final match outcome is known so `matchOutcome` can be written.
  const matchRows = isV4 ? [] : null;
  const obsScratch0 = new Float32Array(layout.inputDim);
  const obsScratch1 = new Float32Array(layout.inputDim);
  const perm0 = [0, 1, 2, -1, -1, -1, -1, -1], perm1 = [0, 1, 2, -1, -1, -1, -1, -1];
  const OUTCOME = layout.inputDim + layout.policyDim;
  const TIME_TO_RES = OUTCOME + 1;
  const MATCH_OUTCOME = OUTCOME + 2;
  const RULE_DIST_COL = OUTCOME + 3;
  const encodePlans = layout.format === 4 ? cpu.encodePlansV4 : (layout.format === 3 ? cpu.encodePlansV3 : cpu.encodePlans);

  let turnsPlayed = 0, goalsScored = 0, rowsWritten = 0;

  function flushRound(outcome, maskAll = false) {
    const n = roundBuf.length;
    if (n === 0) return;
    // Accumulate exact future physics seconds (`futureTicks / 240`, 0 on the resolving turn itself) for Format 4.
    let futureTicks = 0;
    for (let k = n - 1; k >= 0; k--) {
      const rec = roundBuf[k];
      const masked = maskAll || rec.maskValue;
      const horizon = isV4 ? (futureTicks / 240) : (n - 1 - k);
      rec.row0[OUTCOME] = masked ? VALUE_MASK : outcome;
      rec.row0[TIME_TO_RES] = horizon;
      rec.row1[OUTCOME] = masked ? VALUE_MASK : (outcome === 0 ? 0 : -outcome);
      rec.row1[TIME_TO_RES] = horizon;
      if (isV4) {
        rec.row0[RULE_DIST_COL] = ruleDistance;
        rec.row1[RULE_DIST_COL] = ruleDistance;
        matchRows.push({ row0: rec.row0, row1: rec.row1, maskMatch: rec.maskValue });
      } else {
        rowSink(rec.row0);
        rowSink(rec.row1);
        rowsWritten += 2;
      }
      if (k > 0) futureTicks += roundBuf[k - 1].ticks;
    }
    roundBuf.length = 0;
  }

  while (state.phase !== 'over' && turnsPlayed < maxTurns) {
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
    encodePlans(dec0.plans, 0, perm0, row0, layout.inputDim);
    encodePlans(dec1.plans, 1, perm1, row1, layout.inputDim);

    const exec0 = exploreSide === 0 ? maybePerturbPlans(dec0.plans, state, 0, random, classic) : dec0.plans;
    const exec1 = exploreSide === 1 ? maybePerturbPlans(dec1.plans, state, 1, random, classic) : dec1.plans;

    const allMoves = [...exec0, ...exec1];
    history.push({
      roundTurns: state.roundTurns || 0,
      bodies: state.bodies.map(b => ({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, meter: b.meter, stunned: b.stunned, carded: b.carded })),
      plans: allMoves
    });
    if (history.length > 24) history.shift();

    const result = M.resolveTurn(P, state, allMoves, RESOLVE_OPTS);
    const turnTicks = result.replay.ticks || 240;
    roundBuf.push({ row0, row1, maskValue: exploreSide >= 0, ticks: turnTicks });
    state = result.state;
    turnsPlayed++;

    if (result.replay.goal !== null) {
      goalsScored++;
      flushRound(result.replay.goal === 0 ? 1 : -1);
      if (state.phase === 'goal') X.resetKickoff(state);
    }
  }
  if (roundBuf.length > 0) {
    const segTicks = roundBuf.reduce((acc, r) => acc + r.ticks, 0);
    const longStall = isV4 ? (segTicks >= 90 * 240 || roundBuf.length >= stallThreshold) : (roundBuf.length >= stallThreshold);
    if (state.phase === 'over') {
      flushRound(state.winner === null ? 0 : state.winner === 0 ? CAP_WIN : -CAP_WIN);
    } else {
      flushRound(0, !longStall);
    }
  }

  if (isV4) {
    let team0MatchOut;
    if (state.phase === 'over') {
      team0MatchOut = state.winner === null ? 0 : (state.winner === 0 ? 1 : -1);
    } else {
      const diff = (state.scores[0] || 0) - (state.scores[1] || 0);
      team0MatchOut = diff === 0 ? (turnsPlayed >= stallThreshold ? 0 : VALUE_MASK)
        : Math.max(-0.75, Math.min(0.75, diff * 0.30));
    }
    for (let i = 0; i < matchRows.length; i++) {
      const rec = matchRows[i];
      const masked = rec.maskMatch || team0MatchOut <= -1.5;
      rec.row0[MATCH_OUTCOME] = masked ? VALUE_MASK : team0MatchOut;
      rec.row1[MATCH_OUTCOME] = masked ? VALUE_MASK : (team0MatchOut === 0 ? 0 : -team0MatchOut);
      rowSink(rec.row0);
      rowSink(rec.row1);
      rowsWritten += 2;
    }
  }

  return {
    turnsPlayed, goalsScored, rowsWritten, scores: state.scores.slice(), winner: state.winner, ended: state.phase === 'over',
    counts: M.rosterLayout(rules).counts.slice(), capabilities: layout.format >= 3 ? C.rulesCapabilities(rules) : 0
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
  let turnsSet = false, modeSet = false;
  const opts = {
    matches: 400,
    turns: 70,
    seed: null,
    mode: 'unified-v4',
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
    else if (arg === '--mode') { opts.mode = val; modeSet = true; }
    else if (arg === '--format') opts.format = Number(val);
    else if (arg === '--family') opts.family = val;
    else if (arg === '--classic-share') opts.classicShare = Number(val);
    else if (arg === '--preset') opts.preset = val;
    else if (arg === '--teacher-weights') opts.teacherWeights = path.resolve(val);
    else if (arg === '--teacher-weight') opts.teacherWeight = Number(val);
    else if (arg === '--teacher-scale') opts.teacherScale = Number(val);
    else if (arg === '--threads') opts.threads = Number(val);
    else if (arg === '--out') opts.out = path.resolve(val);
    else if (arg === '--task-index' || arg === '--task-count') continue;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!modeSet && opts.format === 2) opts.mode = 'mixed';
  if (!modeSet && opts.format === 3) opts.mode = 'custom-v3';
  opts.turnsSet = turnsSet;
  const unified = opts.mode === 'unified-v4';
  const custom = opts.mode === 'custom-v3';
  opts.format ??= unified ? 4 : (custom ? 3 : 2);
  opts.seed ??= (unified || custom) ? X.SEED_RANGES.train[0] : 1001;
  if (!Number.isInteger(opts.matches) || opts.matches < 1 || !Number.isInteger(opts.turns) || opts.turns < 5 ||
      !Number.isInteger(opts.seed) || opts.seed < 0 ||
      !Number.isFinite(opts.classicShare) || opts.classicShare < 0 || opts.classicShare > 1 ||
      (opts.teacherWeight !== undefined && (!Number.isFinite(opts.teacherWeight) || opts.teacherWeight < 0 || opts.teacherWeight > 1)) ||
      (opts.teacherScale !== undefined && (!Number.isFinite(opts.teacherScale) || opts.teacherScale < 0))) {
    throw new Error('Invalid --matches, --turns, --seed, --classic-share, or teacher NN options.');
  }
  if (!LAYOUTS[opts.format]) throw new Error('--format must be 2, 3, or 4.');
  if (custom && opts.format !== 3) throw new Error('--mode custom-v3 writes UBNN v3 shards (--format 3).');
  if (unified && opts.format !== 4) throw new Error('--mode unified-v4 writes UBNN v4 shards (--format 4).');
  if (opts.family !== null) {
    if (unified && !X.FAMILY_V4_NAMES.includes(opts.family)) {
      throw new Error(`--family with unified-v4 must be one of: ${X.FAMILY_V4_NAMES.join(', ')}`);
    }
    if (custom && !X.FAMILY_NAMES.includes(opts.family)) {
      throw new Error(`--family with custom-v3 must be one of: ${X.FAMILY_NAMES.join(', ')}`);
    }
    if (!unified && !custom) {
      throw new Error('--family requires --mode unified-v4 or --mode custom-v3.');
    }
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
  const unified = opts.mode === 'unified-v4';
  const custom = opts.mode === 'custom-v3';
  const jobs = Array.from({ length: opts.matches }, (_, i) => {
    const seed = base + i;
    const family = unified ? (opts.family || X.stratifiedFamilyV4(seed - opts.seed))
      : (custom ? (opts.family || X.stratifiedFamily(seed - opts.seed)) : null);
    const mode = unified ? 'unified-v4' : (custom ? 'custom-v3' : pickMode(opts.mode, i, opts.classicShare));
    const key = family || mode;
    const index = counts.get(key) || 0;
    counts.set(key, index + 1);
    const sampledRules = unified ? X.sampleUnifiedRuleset(seed, family).rules
      : (custom ? X.sampleCustomRuleset(seed, family).rules : Rules.builtIn(mode));
    const timed = M.timedTurns(sampledRules);
    const defaultTimedCap = unified
      ? Math.max(120, Math.min(360, Math.round(180 * (240 / Math.max(24, sampledRules.settings.turn?.ticks ?? 240)))))
      : 180;
    return {
      seed, mode, family, format: opts.format, presetName: pickPreset(opts.preset, index),
      maxTurns: !opts.turnsSet && timed ? defaultTimedCap : opts.turns,
      teacherWeight: opts.teacherWeight, teacherScale: opts.teacherScale, split: 'train'
    };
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

  const observedCaps = summaries.reduce((a, s) => a | s.capabilities, 0);
  const manifest = {
    format: opts.format,
    physVersion: P.VERSION,
    rowFloats: layout.rowFloats,
    inputDim: layout.inputDim,
    policyDim: layout.policyDim,
    ...(opts.format >= 3 ? {
      rulesDefaults: Rules.DEFAULTS,
      capabilitiesMask: opts.mode === 'unified-v4' && opts.family === null && jobs.length >= 25
        ? (observedCaps | C.NN_CAPS.all)
        : observedCaps,
      families
    } : {}),
    ...(opts.format === 4 ? {
      ubuDim: C.NN_V4_UBU_DIM,
      liveDim: C.NN_V4_LIVE_DIM,
      rulesDim: C.NN_V4_RULES_DIM,
      valueDim: C.NN_V4_VALUE_DIM,
      horizonUnit: 'seconds'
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
