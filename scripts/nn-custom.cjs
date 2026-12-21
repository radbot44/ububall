'use strict';
/**
 * Shared helpers for the offline UBNN scripts (nn-generate, nn-eval and the studies):
 *   - world-safe CPU access through `C.forRules(state.rules)` (the shared/cpu modules are world factories),
 *   - match states for any resolved ruleset with 1..8 ubus a side (`M.kickoff` / `M.resetToKickoff`),
 *   - the stratified eight-family Custom v3 curriculum AND the ten-family Unified v4 (40/40/20) curriculum
 *     covering Rules v6 `mechanics.dribble`, varied timed turns, manual formations, multi-mutation chaos,
 *     and mid-match clock/Deuce/warning starts,
 *   - Cloud Batch / Cloud Run Jobs task-array sharding (`--task-index`, `--task-count`).
 */
const fs = require('node:fs');
const path = require('node:path');

require('./lib/separate-search.cjs');
const P = require('../shared/ububall-physics.js');
const M = require('../shared/ububall-match.js');
const Rules = require('../shared/ububall-rules.js');
const C = require('../shared/ububall-cpu.js');
const U = require('../shared/ubu.js');

const FAMILIES = Object.freeze([
  ['anchor_standard_pulse', 0.18],
  ['small_rosters', 0.12],
  ['large_rosters', 0.14],
  ['uneven_rosters', 0.14],
  ['offset_asymmetric_goals', 0.14],
  ['extreme_physics', 0.10],
  ['tuned_supers_mechanics', 0.10],
  ['clock_turn_deuce', 0.08]
]);
const FAMILY_NAMES = Object.freeze(FAMILIES.map(([name]) => name));

// Unified UBNN v4 40/40/20 curriculum (50-match exact strata: 20 core 3v3 + 20 structured custom + 10 chaos).
const FAMILIES_V4 = Object.freeze([
  ['anchor_standard', 0.20],
  ['anchor_pulse', 0.20],
  ['small_rosters', 0.06],
  ['large_rosters', 0.06],
  ['uneven_rosters', 0.06],
  ['offset_asymmetric_goals', 0.06],
  ['extreme_physics', 0.04],
  ['tuned_supers_dribble', 0.06],
  ['clock_turn_deuce', 0.06],
  ['chaos_kitchen_sink', 0.20]
]);
const FAMILY_V4_NAMES = Object.freeze(FAMILIES_V4.map(([name]) => name));

// Seed ranges kept disjoint so training, sweeps and the final report never share a match.
const SEED_RANGES = Object.freeze({
  train: Object.freeze([100000, 799999]),
  sweep: Object.freeze([800000, 849999]),
  heldOut: Object.freeze([900000, 949999])
});

function pickFamily(u, list = FAMILIES) {
  let acc = 0;
  for (const [name, weight] of list) {
    acc += weight;
    if (u < acc) return name;
  }
  return list[0][0];
}

// Stratified family for match `index`: every 50 consecutive matches follow the family shares exactly.
function buildStrata(list) {
  const out = [];
  for (const [name, weight] of list) for (let i = 0; i < Math.round(weight * 50); i++) out.push(name);
  if (out.length !== 50) throw new Error('Curriculum shares must sum to 1.');
  return Object.freeze(out);
}
const STRATA = buildStrata(FAMILIES);
const STRATA_V4 = buildStrata(FAMILIES_V4);
function stratifiedFamily(index) { return STRATA[((index * 7) % 50 + 50) % 50]; }
function stratifiedFamilyV4(index) { return STRATA_V4[((index * 11) % 50 + 50) % 50]; }

/** Task-array sharding: one task of a Cloud Batch / Cloud Run Jobs array, or the whole run. */
function parseShardTaskArgs(argv, env = process.env) {
  let taskIndex = env.BATCH_TASK_INDEX !== undefined ? Number(env.BATCH_TASK_INDEX)
    : (env.CLOUD_RUN_TASK_INDEX !== undefined ? Number(env.CLOUD_RUN_TASK_INDEX) : null);
  let taskCount = env.BATCH_TASK_COUNT !== undefined ? Number(env.BATCH_TASK_COUNT)
    : (env.CLOUD_RUN_TASK_COUNT !== undefined ? Number(env.CLOUD_RUN_TASK_COUNT) : 1);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--task-index') taskIndex = Number(argv[++i]);
    else if (argv[i] === '--task-count') taskCount = Number(argv[++i]);
  }
  if (taskIndex !== null && (!Number.isInteger(taskIndex) || taskIndex < 0)) throw new Error(`Invalid --task-index: ${taskIndex}`);
  if (!Number.isInteger(taskCount) || taskCount < 1 || (taskIndex !== null && taskIndex >= taskCount)) {
    throw new Error(`Invalid --task-count (${taskCount}) for task index ${taskIndex}`);
  }
  const tag = taskIndex === null ? null : `t${String(taskIndex).padStart(3, '0')}`;
  return {
    taskIndex,
    taskCount,
    isShardedTask: taskIndex !== null,
    shardPrefix: tag ? `shard_${tag}_` : 'shard_',
    shardFileForWorker: w => tag ? `shard_${tag}_w${String(w).padStart(2, '0')}.bin` : `shard_${String(w).padStart(2, '0')}.bin`,
    manifestFile: tag ? `manifest_${tag}.json` : 'manifest.json',
    seedForTask: (baseSeed, matchesPerTask) => baseSeed + (taskIndex || 0) * matchesPerTask
  };
}

/** Removes only this task's earlier shards, so sibling tasks writing to the same folder survive. */
function cleanTaskOutputs(outDir, task) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const existing of fs.readdirSync(outDir)) {
    if (!existing.startsWith(task.shardPrefix) || !(existing.endsWith('.bin') || existing.endsWith('.bin.zst'))) continue;
    if (!task.isShardedTask && /^shard_t\d{3}_/.test(existing)) continue;
    fs.unlinkSync(path.join(outDir, existing));
  }
}

/** Strike access and cone cover hints for `team`, computed by the CPU of the state's own world. */
function geomHintsFor(state, team) {
  const cpu = C.forRules(state.rules);
  const ball = state.bodies[M.rosterLayout(state.rules).ball];
  const ballR = ball.radius || 18;
  cpu.syncSlidesFromBodies(state.bodies);
  return {
    strikeOwn: cpu.strikeAccess(state.bodies, team, ball.x, ball.y, ballR),
    strikeOther: cpu.strikeAccess(state.bodies, 1 - team, ball.x, ball.y, ballR),
    coneOwn: cpu.coneCover(state.bodies, team, ball.x, ball.y, state.fouls),
    coneOther: cpu.coneCover(state.bodies, 1 - team, ball.x, ball.y, state.fouls)
  };
}

function randInt(rng, lo, hi, step = 1) {
  const steps = Math.floor((hi - lo) / step);
  return lo + Math.floor(rng() * (steps + 1)) * step;
}
function randFloat(rng, lo, hi, digits = 3) {
  return Number((lo + rng() * (hi - lo)).toFixed(digits));
}

function baseSettings(rng, timedProb = 0.38) {
  const timed = rng() < timedProb;
  const equal = rng() < 0.20;
  return {
    turn: timed ? { end: 'time', ticks: randInt(rng, 96, 480, 24) } : { end: 'settle', ticks: 240 },
    stats: { mode: equal ? 'equal' : 'dna', ...(equal ? {} : { strength: randInt(rng, 50, 140, 10) }) },
    supers: { enabled: rng() >= 0.15 },
    rink: { width: 880, height: 480, corner: 100 },
    goals: { left: { width: 140, offset: 0, depth: 38, crease: 80 }, right: { width: 140, offset: 0, depth: 38, crease: 80 } },
    roster: { left: { count: 3, formation: null }, right: { count: 3, formation: null } },
    ice: { ballFriction: 85, ubuFriction: 100 },
    victory: { goals: 5, time: null, turns: null, margin: 1, deuce: false, tiebreak: 'sudden-death' }
  };
}

function mutateSmallRosters(s, rng) {
  const [l, r] = [[1, 1], [2, 2], [1, 2], [2, 1]][Math.floor(rng() * 4)];
  s.roster.left.count = l; s.roster.right.count = r;
  s.rink.width = randInt(rng, 600, 1080, 20);
  s.rink.height = randInt(rng, 320, 560, 20);
  s.rink.corner = Math.min(120, Math.floor(Math.min(s.rink.width, s.rink.height) * 0.22 / 5) * 5);
}

function mutateLargeRosters(s, rng) {
  const c = randInt(rng, 4, 8);
  s.roster.left.count = c; s.roster.right.count = rng() < 0.65 ? c : randInt(rng, 4, 8);
  s.rink.width = randInt(rng, 920, 1520, 20);
  s.rink.height = randInt(rng, 500, 840, 20);
  s.rink.corner = randInt(rng, 60, 160, 10);
}

function mutateUnevenRosters(s, rng) {
  const a = randInt(rng, 1, 4), b = randInt(rng, Math.max(a + 1, 3), 8);
  const swap = rng() < 0.5;
  s.roster.left.count = swap ? b : a; s.roster.right.count = swap ? a : b;
  s.rink.width = randInt(rng, 840, 1360, 20);
  s.rink.height = randInt(rng, 460, 760, 20);
}

function maybeSampleManualFormations(s, rng) {
  if (rng() >= 0.30) return;
  const cx = 60 + s.rink.width / 2, cy = 60 + s.rink.height / 2;
  const halfW = s.rink.width / 2, halfH = s.rink.height / 2;
  for (const [end, team] of [['left', 0], ['right', 1]]) {
    const cnt = s.roster[end].count;
    const spots = [];
    for (let k = 0; k < cnt; k++) {
      const lx = randInt(rng, 70, Math.max(90, Math.floor(halfW - 75)), 10);
      const ly = randInt(rng, -Math.max(40, Math.floor(halfH - 65)), Math.max(40, Math.floor(halfH - 65)), 10);
      spots.push({ x: team === 0 ? Math.round(cx - halfW + lx) : Math.round(cx + halfW - lx), y: Math.round(cy + ly) });
    }
    s.roster[end].formation = spots;
  }
}

function mutateOffsetGoals(s, rng) {
  s.rink.width = randInt(rng, 760, 1360, 20);
  s.rink.height = randInt(rng, 440, 800, 20);
  s.rink.corner = randInt(rng, 40, Math.min(180, Math.floor(s.rink.height * 0.25 / 5) * 5), 5);
  for (const end of ['left', 'right']) {
    const w = randInt(rng, 84, Math.min(240, Math.floor(s.rink.height * 0.42 / 2) * 2), 4);
    const maxOff = Math.max(0, Math.floor((s.rink.height / 2 - s.rink.corner - w / 2 - 8) / 2) * 2);
    s.goals[end] = {
      width: w,
      offset: maxOff > 0 ? randInt(rng, -maxOff, maxOff, 2) : 0,
      depth: randInt(rng, 28, 72, 2),
      crease: randInt(rng, 56, Math.min(160, Math.floor(s.rink.width / 2 - 60)), 4)
    };
  }
  if (rng() < 0.4) { s.roster.left.count = randInt(rng, 2, 6); s.roster.right.count = randInt(rng, 2, 6); }
}

function mutateExtremePhysics(s, rng, allowZeroFric = false) {
  s.ice.ballFriction = randInt(rng, allowZeroFric ? 0 : 15, 240, 5);
  s.ice.ubuFriction = randInt(rng, 30, 240, 5);
  s.ball = {
    radius: randInt(rng, 8, 28, 2),
    mass: randFloat(rng, 0.4, 3.2, 2),
    bounce: randFloat(rng, 0.60, 1.40, 2),
    drag: randFloat(rng, 0, 0.0006, 5),
    curve: randFloat(rng, 0.01, 0.18, 3)
  };
  s.ubu = {
    radius: randInt(rng, 18, 33),
    mass: randFloat(rng, 1.2, 7.5, 2),
    launch: randInt(rng, 440, 1380, 20),
    traction: randInt(rng, 60, 280, 10),
    maxSpin: randInt(rng, 10, 42, 2),
    curve: randFloat(rng, 0.01, 0.16, 3)
  };
  s.surfaces = {
    wall: { restitution: randFloat(rng, 0.50, 0.98, 2), meteorBank: rng() >= 0.25 },
    post: { restitution: randFloat(rng, 0.70, 1.00, 2) },
    net: { restitution: randFloat(rng, 0.35, 0.85, 2), meteorBank: rng() < 0.15 }
  };
}

function mutateSupersAndDribble(s, rng, includeDribble = true) {
  s.supers.enabled = rng() >= 0.20;
  if (s.supers.enabled) {
    s.supers.meter = {
      threshold: randInt(rng, 50, 100, 10),
      rate: randFloat(rng, 0.5, 2.2, 2),
      ...(rng() < 0.25 ? { spent: randInt(rng, 40, 100, 10) } : {}),
      ...(rng() < 0.25 ? { starting: randInt(rng, 0, 100, 25) } : {})
    };
    for (const k of ['stalwart', 'knockout', 'sticky', 'cannonball', 'magnet', 'colossus', 'shockwave', 'ghost']) {
      if (rng() < 0.22) s.supers[k] = { enabled: false };
    }
    if (rng() < 0.35 && s.supers.knockout?.enabled !== false) {
      s.supers.knockout = { ...(s.supers.knockout || {}), stunTurns: randInt(rng, 1, 3) };
    }
  }
  s.mechanics = {
    ...(s.mechanics || {}),
    guard: { enabled: rng() >= 0.20, ...(rng() < 0.35 ? { boost: randFloat(rng, 1.05, 1.75, 2), brake: randFloat(rng, 0.05, 0.65, 2) } : {}) },
    iron: { enabled: rng() >= 0.22 },
    fire: { enabled: rng() >= 0.15, ...(rng() < 0.35 ? { strength: randFloat(rng, 1.4, 4.8, 2) } : {}) },
    crease: { enabled: rng() >= 0.15, allowance: randInt(rng, 1, 2), penaltyTurns: randInt(rng, 1, 3) }
  };
  if (includeDribble) {
    const dribbleOn = rng() >= 0.22;
    s.mechanics.dribble = dribbleOn ? {
      enabled: true,
      softMaxClosing: randInt(rng, 220, 560, 20),
      softBounce: randFloat(rng, 0.04, 0.35, 2),
      cradleBounceScale: randFloat(rng, 0.10, 0.55, 2),
      cradleSpinShare: randFloat(rng, 0.45, 1.15, 2),
      wakeMaxGap: randInt(rng, 28, 96, 4),
      selfTrapKeep: randFloat(rng, 0.05, 0.35, 2),
      pocketMaxGap: randInt(rng, 12, 44, 4),
      orbitTicks: randInt(rng, 96, 384, 24),
      orbitHipDeg: randInt(rng, 40, 110, 5),
      wristPowerMin: randFloat(rng, 0.30, 0.75, 2),
      wallSnap: rng() >= 0.25
    } : { enabled: false };
  }
}

function mutateClockTurnDeuce(s, rng, wideTurnTicks = false) {
  if (wideTurnTicks && rng() < 0.55) {
    s.turn = { end: 'time', ticks: randInt(rng, 48, 960, 24) };
  }
  const pick = rng(), tiebreak = () => ['sudden-death', 'draw', 'margin'][Math.floor(rng() * 3)];
  if (pick < 0.40) {
    s.victory = { goals: rng() < 0.7 ? randInt(rng, 3, 6) : null, time: randInt(rng, 20 * 240, 75 * 240, 240), turns: null, margin: rng() < 0.35 ? 2 : 1, deuce: false, tiebreak: tiebreak() };
  } else if (pick < 0.75) {
    s.victory = { goals: rng() < 0.7 ? randInt(rng, 3, 6) : null, time: null, turns: randInt(rng, 10, 32, 2), margin: 1, deuce: false, tiebreak: tiebreak() };
  } else {
    s.victory = { goals: randInt(rng, 3, 5), time: null, turns: null, margin: randInt(rng, 1, 3), deuce: true, tiebreak: 'margin' };
  }
}

/** A legal custom-v3 ruleset of the given curriculum family, deterministic in `seed`. */
function sampleCustomRuleset(seed, requestedFamily = null) {
  const rng = C.randomSource((seed ^ 0x517cc1b7) >>> 0);
  const family = requestedFamily || pickFamily(rng(), FAMILIES);
  if (family === 'anchor_standard_pulse') {
    const ids = ['standard', 'pulse', 'classic', 'classic-pulse'];
    return { family, rules: Rules.builtIn(ids[Math.floor(rng() * ids.length)]) };
  }
  for (let attempt = 0; attempt < 24; attempt++) {
    const s = baseSettings(rng, 0.38);
    if (family === 'small_rosters') mutateSmallRosters(s, rng);
    else if (family === 'large_rosters') mutateLargeRosters(s, rng);
    else if (family === 'uneven_rosters') mutateUnevenRosters(s, rng);
    else if (family === 'offset_asymmetric_goals') mutateOffsetGoals(s, rng);
    else if (family === 'extreme_physics') mutateExtremePhysics(s, rng, false);
    else if (family === 'tuned_supers_mechanics') mutateSupersAndDribble(s, rng, false);
    else if (family === 'clock_turn_deuce') mutateClockTurnDeuce(s, rng, false);
    try {
      const rules = Rules.resolve({ defaults: Rules.DEFAULTS, settings: s });
      if (Rules.problems(rules.settings).length === 0) return { family, rules };
    } catch {
      // Geometry or radius combination rejected; draw again.
    }
  }
  return { family: 'anchor_standard_pulse', rules: Rules.builtIn('standard') };
}

/**
 * Unified UBNN v4 ruleset sampler (40% core 3v3 Standard/Pulse/Classic, 40% structured custom
 * families including Rules v6 `dribble`, 20% multi-mutation kitchen-sink chaos).
 */
function sampleUnifiedRuleset(seed, requestedFamily = null) {
  const rng = C.randomSource((seed ^ 0x6a09e667) >>> 0);
  const family = requestedFamily || pickFamily(rng(), FAMILIES_V4);
  if (family === 'anchor_standard') {
    return { family, rules: Rules.builtIn(rng() < 0.20 ? 'classic' : 'standard') };
  }
  if (family === 'anchor_pulse') {
    return { family, rules: Rules.builtIn(rng() < 0.20 ? 'classic-pulse' : 'pulse') };
  }
  for (let attempt = 0; attempt < 32; attempt++) {
    const s = baseSettings(rng, 0.45);
    if (family === 'small_rosters') {
      mutateSmallRosters(s, rng);
      maybeSampleManualFormations(s, rng);
    } else if (family === 'large_rosters') {
      mutateLargeRosters(s, rng);
    } else if (family === 'uneven_rosters') {
      mutateUnevenRosters(s, rng);
      maybeSampleManualFormations(s, rng);
    } else if (family === 'offset_asymmetric_goals') {
      mutateOffsetGoals(s, rng);
      maybeSampleManualFormations(s, rng);
    } else if (family === 'extreme_physics') {
      mutateExtremePhysics(s, rng, true);
    } else if (family === 'tuned_supers_dribble') {
      mutateSupersAndDribble(s, rng, true);
    } else if (family === 'clock_turn_deuce') {
      mutateClockTurnDeuce(s, rng, true);
    } else if (family === 'chaos_kitchen_sink') {
      // Combine 2 to 4 distinct mutations simultaneously so stacked rules stay well-calibrated.
      const rosterPick = rng();
      if (rosterPick < 0.28) mutateSmallRosters(s, rng);
      else if (rosterPick < 0.56) mutateLargeRosters(s, rng);
      else if (rosterPick < 0.84) mutateUnevenRosters(s, rng);
      if (rng() < 0.60) mutateOffsetGoals(s, rng);
      if (rng() < 0.65) mutateExtremePhysics(s, rng, true);
      if (rng() < 0.70) mutateSupersAndDribble(s, rng, true);
      if (rng() < 0.55) mutateClockTurnDeuce(s, rng, true);
      maybeSampleManualFormations(s, rng);
    }
    try {
      const rules = Rules.resolve({ defaults: Rules.DEFAULTS, settings: s });
      if (Rules.problems(rules.settings).length === 0) return { family, rules };
    } catch {
      // Invalid geometry/radius stack; redraw deterministically.
    }
  }
  return { family: 'anchor_standard', rules: Rules.builtIn('standard') };
}

/**
 * Optionally fast-forwards scoreboard, clock/turn counters, or crease warnings (~16% of v4 matches)
 * so late-game clock protection, buzzer pushes, and Deuce/overtime transitions get dense supervision.
 */
function maybeApplyMidMatchScenario(state, seed) {
  const rng = C.randomSource((seed ^ 0xbb67ae85) >>> 0);
  if (rng() >= 0.16) return state;
  const v = state.rules.settings.victory;
  const goalCap = v.goals;
  if (goalCap !== null && goalCap >= 2) {
    const a = randInt(rng, 0, goalCap - 1);
    const b = rng() < 0.45 ? goalCap - 1 : randInt(rng, 0, goalCap - 1);
    state.scores = rng() < 0.5 ? [a, b] : [b, a];
  } else {
    state.scores = [randInt(rng, 0, 3), randInt(rng, 0, 3)];
  }
  if (v.time !== null && v.time > 1200) {
    state.clock = Math.floor(v.time * randFloat(rng, 0.55, 0.88, 3));
  }
  if (v.turns !== null && v.turns > 4) {
    state.turn = Math.max(1, Math.floor(v.turns * randFloat(rng, 0.55, 0.85, 2)));
  }
  if (rng() < 0.30 && P.option('mechanics.crease.enabled', true)) {
    state.fouls.crease[rng() < 0.5 ? 0 : 1] = true;
  }
  return state;
}

/** A fresh match at kickoff for `rules`, with random ubus drawn from `seed`. */
function makeMatchState(seed, rules) {
  const phys = M.physics(P, rules);
  const layout = M.rosterLayout(rules);
  const random = C.randomSource(seed);
  const equal = M.equalStats(rules), supersOn = M.supersOn(rules);
  const models = Array.from({ length: layout.skaters }, () => U.decode(Uint8Array.from({ length: 128 }, () => Math.floor(random() * 256))));
  const stats = models.map(m => (equal ? {} : m.stats));
  const radii = M.radiiForStats(phys, stats, rules);
  if (Rules.problems(rules.settings, { radii }).length > 0) {
    for (let i = 0; i < stats.length; i++) stats[i] = { ...stats[i], size: 127 };
  }
  const bodies = M.kickoff(phys, rules, M.radiiForStats(phys, stats, rules));
  for (let i = 0; i < layout.skaters; i++) {
    const b = bodies[i], model = models[i];
    M.applyStats(phys, b, stats[i], rules);
    b.personality = model.personality;
    const superId = model.supers[0] % 8;
    const baseSup = phys.SUPERS[superId];
    const mastery = supersOn ? phys.superMastery(model.supers, superId) : null;
    b.equippedSuper = supersOn ? { ...baseSup, ...mastery } : null;
    b.superBonusTicks = mastery?.bonusTicks || 0;
    b.superBonusRefund = mastery?.bonusRefund || 0;
    b.meter = supersOn && phys.superEnabled(baseSup?.key) ? M.startingMeter(rules, model.rating) : 0;
  }
  return {
    version: M.VERSION, rules, bodies, stats, scores: [0, 0], turn: 1, roundTurns: 0, clock: 0,
    overtime: null, phase: 'plan', winner: null, fouls: M.newFouls()
  };
}

/** Restarts play after a goal at the ruleset's kickoff formation. */
function resetKickoff(state) {
  const phys = M.physics(P, state.rules);
  const layout = M.rosterLayout(state.rules);
  M.resetToKickoff(phys, state.bodies, state.rules);
  for (let i = 0; i < layout.skaters; i++) {
    const b = state.bodies[i];
    b.daze = 0;
    b.meterTick = -Infinity;
    b.guarding = false;
    b.ironGuard = false;
    b.ironCooldownTicks = 0;
    phys.syncEffectiveStats(b);
  }
  state.phase = 'plan';
}

module.exports = {
  FAMILIES, FAMILY_NAMES, FAMILIES_V4, FAMILY_V4_NAMES, SEED_RANGES,
  pickFamily, stratifiedFamily, stratifiedFamilyV4, parseShardTaskArgs, cleanTaskOutputs,
  geomHintsFor, sampleCustomRuleset, sampleUnifiedRuleset, maybeApplyMidMatchScenario, makeMatchState, resetKickoff
};
